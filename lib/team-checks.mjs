import {spawnSync} from 'node:child_process';
import {pluginVersion,SCHEMA} from './config.mjs';
import {snapshot} from './decision-guard.mjs';
import {requireTeam,localTeam,localBundle,teamPin,verifyBundle} from './team-trust.mjs';
import {relative,family,ancestors,teamAuthority,resolveTeam} from './workspace-policy.mjs';
import {sameRules,fingerprint} from './decision-approval.mjs';
import {readLocal,manifest} from './guard-checks.mjs';
import {inspectWorkspace} from './task-context.mjs';
import {teamStatus} from './team-sync.mjs';

export function template(id,repo) {
  return {id,version:1,plugin:pluginVersion(),
    areas:[{id:'service',repo,paths:[''],dependsOn:[]}],
    rules:[],delegates:[],workspaces:[]};
}

// No remote calls, keys or document bodies in discovery.
export function teamOverview(root) {
  const result={skill:'/siloroot:team'};
  try {
    const chain=ancestors(root),cfg=chain[0];
    if(!cfg)return {...result,action:'init'};
    result.root=cfg.root;
    result.nested=chain.length>1;
    if(cfg.solo)return {...result,action:'solo'};
    const pin=teamPin(cfg.root),bundle=localBundle(cfg);
    if(!pin)return {...result,action:bundle?'accept':'start'};
    requireTeam(bundle,'missing-team');
    const state=verifyBundle(bundle,pin);
    return {...result,action:pin.head===state.head?'doctor':'review',
      team:pin.id,repo:pin.repo,installed:pin.version,available:state.version};
  }catch(e){
    return {...result,action:'blocked',reason:e.teamCode??'invalid-workspace'};
  }
}

// 기존 문서 본문, 개인 설정 및 절대 경로가 공유 파일에 들어가지 않도록 허용된 값만 수집한다.
export async function preparePolicy(cfg,repo,draft,{includeChecks=false}={}) {
  requireTeam(ancestors(cfg.root).length===1,'use-outer-workspace');
  const workspaces=draft.workspaces.filter(w=>w.repo!==repo);
  for (const sub of family(cfg)) {
    const dir=relative(cfg.root,sub.root);
    const old=draft.workspaces.find(w=>w.repo===repo && w.path===dir);
    const raw=readLocal(sub.root,manifest);
    const config=raw && JSON.parse(raw);
    if (config) requireTeam(config.version===1 && Array.isArray(config.checks),'invalid-check');
    const data=await snapshot(sub,{inventory:true});
    const documents=Object.entries(data.rules).map(([p,hash])=>({path:p,hash,
      area:old?.documents.find(d=>d.path===p)?.area??'*'}));
    workspaces.push({repo,path:dir,documents,checks:includeChecks?(config?.checks??old?.checks??[]):old?.checks??[]});
  }
  workspaces.sort((a,b)=>a.repo.localeCompare(b.repo)||a.path.localeCompare(b.path));
  return {...draft,workspaces};
}

function git(cwd,args) {
  const res=spawnSync('git',args,{cwd,encoding:'utf8',windowsHide:true,timeout:5000,stdio:['ignore','pipe','ignore']});
  return {exit:res.status,text:res.stdout?.trim()};
}

// 검사 결과에 로컬 경로나 개인 파일 이름을 노출하지 않는다.
function visibility(cfg,issue,workspace,primary) {
  if (git(cfg.root,['rev-parse','--is-inside-work-tree']).text!=='true') return issue('not-git');
  const docs=relative(cfg.root,cfg.docsRoot);
  const prefix=docs?docs+'/':'';
  for (const name of ['.siloroot/config.json','.siloroot/state/probe',prefix+'private/probe.md',manifest]) {
    if (git(cfg.root,['check-ignore','-q','--no-index','--',name]).exit!==0) issue('private-not-ignored');
  }
  const tracked=git(cfg.root,['ls-files','--','.siloroot/config.json','.siloroot/state/',prefix+'private/',manifest]);
  if (tracked.exit!==0||tracked.text) issue('private-tracked');
  if (git(cfg.root,['check-ignore','-q','--no-index','--',prefix+'shared/probe.md']).exit!==1) issue('shared-hidden');
  if (workspace) {
    const files=workspace.documents.map(d=>prefix+d.path);
    if (primary) files.push(prefix+'shared/team.json');
    const tracked=git(cfg.root,['-c','core.quotePath=false','ls-files','-z','--',prefix+'shared/']);
    const paths=new Set(tracked.text?.split('\0'));
    if (tracked.exit!==0 || files.some(f=>!paths.has(f))) issue('shared-not-tracked');
    const diff=git(cfg.root,['diff','--no-ext-diff','--no-textconv','--name-only','-z','--',prefix+'shared/']);
    if (diff.exit!==0 || diff.text?.split('\0').some(f=>files.includes(f))) issue('index-mismatch');
    if (git(cfg.root,['rev-parse','--verify','--quiet','HEAD']).exit===0) {
      const staged=git(cfg.root,['diff','--cached','--relative','--no-ext-diff','--no-textconv','--name-only','-z','HEAD','--',prefix+'shared/']);
      if(staged.exit!==0 || staged.text?.split('\0').some(f=>files.includes(f))) issue('uncommitted-release');
    }
  }
}

export async function diagnose(cfg,member) {
  cfg=ancestors(cfg.root)[0]??cfg;
  const issues=[],workspaces=[];
  const issue=(code,workspace='')=>{if (!issues.some(i=>i.code===code&&i.workspace===workspace)) issues.push({code,workspace});};
  let team;
  try {team=localTeam(cfg);}
  catch (e) {issue(e.teamCode??'invalid-team');}
  if (!team && !issues.length) issue('not-enrolled');
  const sync=team?await teamStatus(cfg):undefined;
  if(sync && !['current','local','verified'].includes(sync.status)) issue('sync-'+sync.status);
  const installed=pluginVersion();
  if (team && installed!==team.policy.plugin) issue('plugin-version');
  const expected=team?.policy.workspaces.filter(w=>w.repo===team.repo)??[];
  const all=family(cfg,dir=>issue('missing-workspace-config',dir));
  for (const w of expected) if (!all.some(c=>relative(cfg.root,c.root)===w.path)) issue('missing-workspace',w.path);
  for (const sub of all) {
    const dir=relative(cfg.root,sub.root);
    const warn=code=>issue(code,dir);
    if (sub.plugin!==installed) warn('workspace-version');
    if (sub.schema!==SCHEMA) warn('workspace-schema');
    if (sub.solo) warn('solo');
    const workspace=expected.find(w=>w.path===dir);
    if (!['folder','relay'].includes(sync?.kind)||git(sub.root,['rev-parse','--is-inside-work-tree']).text==='true')
      visibility(sub,warn,workspace,!dir);
    if (team&&!workspace) warn('unlisted-workspace');
    try {
      const now=await snapshot(sub);
      if (workspace && !sameRules(teamAuthority({workspace,version:team.version,head:team.head}),now)) warn('unapproved-documents');
      if (now.violations.length) warn('implementation');
      if (now.limited) warn('limited');
      workspaces.push({path:dir,schema:sub.schema,version:sub.plugin,checks:now.checks.length,
        digest:fingerprint([now.rules,now.config])});
      const probes=['__check__',...now.checks.map(c=>c.target)];
      const actions=new Set(['edit']);
      const catalog=await inspectWorkspace(sub,{scope:'shared',policyTargets:['__check__']});
      for(const {meta} of catalog.index.rules.values()) for (const r of meta.applies) {
        if(r.action) actions.add(r.action);
        if (r.path) probes.push(r.path.endsWith('/')?r.path+'__check__':r.path);
      }
      if (team) for (const a of team.policy.areas.filter(a=>a.repo===team.repo)) for (const p of a.paths) {
        if (resolveTeam(team,p).unresolved.length) warn('policy-conflict');
        if (p && (!dir||p.startsWith(dir+'/'))) probes.push(dir?p.slice(dir.length+1):p);
      }
      const targets=[...new Set(probes.filter(p=>!p.startsWith('/')))];
      const {index,skipped}=await inspectWorkspace(sub,{scope:'shared',policyTargets:targets});
      if (skipped.length || targets.some(target=>[...actions].some(action=>index.policy({target,action}).unresolved.length))) warn('unresolved');
    } catch(e) {warn(e.teamCode??'invalid-workspace');}
  }
  const expectedRepos=team?.policy.workspaces.filter(w=>!w.path).map(w=>w.repo);
  const expectedMembers=team?.policy.members??[];
  if(member && !expectedMembers.some(m=>m.id===member && m.repo===team?.repo)) issue('unknown-member');
  const gitHead=git(cfg.root,['rev-parse','--verify','--quiet','HEAD']);
  const committed=gitHead.exit===0 && /^[0-9a-f]{40,64}$/.test(gitHead.text);
  return {team:team?.policy.id,repo:team?.repo,version:team?.version,head:team?.head,installed,
    commit:committed?gitHead.text:null,distribution:sync?.kind==='relay'?'relay-'+sync.status:sync?.kind==='folder'?sync.status:
      (committed?'local-commit-only':'unverified'),checkedAt:new Date().toISOString(),
    expectedRepos,expectedMembers,member,sync,implementation:workspaces.some(w=>w.checks)?'configured':'unverified',
    workspaces,issues,ok:issues.length===0};
}

export function consistency(reports) {
  requireTeam(reports.length>0,'no-reports');
  const expected=reports[0], perRepo=new Map(), issues=[];
  for(const repo of expected.expectedRepos??[]) if(!reports.some(r=>r.repo===repo))
    issues.push({repo,mismatches:['missing-repository']});
  for(const {repo,id} of expected.expectedMembers??[]) if(!reports.some(r=>r.repo===repo&&r.member===id))
    issues.push({repo,member:id,mismatches:['missing-member']});
  reports.forEach((r,i)=>{
    const mismatches=['team','version','head','installed'].filter(k=>!r[k]||r[k]!==expected[k]);
    if(r.sync?.kind==='relay'||expected.sync?.kind==='relay'){
      if(r.sync?.kind!==expected.sync?.kind||r.sync?.status!=='verified'||r.sync?.seq!==expected.sync?.seq)
        mismatches.push('relay');
      const age=Date.now()-Date.parse(r.sync?.checkedAt);
      if(!(age>=0&&age<=30000))mismatches.push('expired');
    }
    if(r.sync?.status==='current') {
      const from=Date.parse(r.sync.freshness?.confirmedAt),until=Date.parse(r.sync.freshness?.expiresAt);
      const now=Date.now();
      if(!(from<=now && now<until)) mismatches.push('expired');
    }
    if (!r.ok||!r.repo||!Array.isArray(r.workspaces)||!Array.isArray(r.issues)||r.issues.length) mismatches.push('diagnostics');
    if(!r.expectedRepos?.includes(r.repo) || fingerprint(r.expectedRepos)!==fingerprint(expected.expectedRepos) ||
      fingerprint(r.expectedMembers)!==fingerprint(expected.expectedMembers)) mismatches.push('roster');
    const value=fingerprint(r.workspaces??null);
    if (perRepo.has(r.repo)&&perRepo.get(r.repo)!==value) mismatches.push('workspaces');
    else perRepo.set(r.repo,value);
    if (mismatches.length) issues.push({index:i,mismatches});
  });
  return {ok:!issues.length,count:reports.length,issues};
}
