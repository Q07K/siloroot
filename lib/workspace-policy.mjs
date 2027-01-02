// 저장소 안에서만 암묵적으로 상속한다. 별도 저장소는 서명된 팀 묶음으로 연결한다.
import fs from 'node:fs';
import path from 'node:path';
import {loadConfig} from './config.mjs';
import {execute,nativeAvailable} from './native.mjs';
import {digest,parseFrontmatter,titleOf} from './documents.mjs';
import {readLocal} from './guard-checks.mjs';
import {inspectShare} from './share-check.mjs';
import {registered,inside,fingerprint} from './decision-approval.mjs';
import {teamPin,localTeam,requireTeam} from './team-trust.mjs';

export const relative = (root,file)=>path.relative(root,file).split(path.sep).join('/');
const exists = p=>fs.lstatSync(p,{throwIfNoEntry:false});
export const comparePath = s=>process.platform==='win32' ? s.toLowerCase():s;
const compare=comparePath;
const within = (p,prefix)=>!prefix || compare(p)===compare(prefix) || compare(p).startsWith(compare(prefix)+'/');

export function ancestors(start) {
  let dir=path.resolve(start);
  while (!exists(dir) && dir!==path.dirname(dir)) dir=path.dirname(dir);
  const chain=[];
  for (;;dir=path.dirname(dir)) {
    const control=path.join(dir,'.siloroot');
    if (exists(path.join(control,'config.json'))) {
      requireTeam(exists(control).isDirectory() && exists(path.join(control,'config.json')).isFile(),'unsafe-workspace');
      const cfg=loadConfig(dir);
      requireTeam(cfg,'invalid-workspace');
      if (cfg.mode!=='project'||cfg.schema<3) {
        requireTeam(!registered(dir)&&!teamPin(dir),'changed-project');
        break;
      }
      chain.unshift(cfg);
    } else if (registered(dir)||teamPin(dir)||exists(path.join(control,'shared'))) {
      requireTeam(false,'missing-workspace-config');
    }
    if (dir===path.dirname(dir)||exists(path.join(dir,'.git'))) break;
  }
  return chain;
}

export function projectAt(dir) {
  // Use the same filesystem identity as composeIndex (macOS /var, Windows 8.3).
  dir=physical(dir);
  if(!nativeAvailable()) return ancestors(dir).at(-1);
  const {levels}=execute('workspace',{action:'chain',root:path.resolve(dir)});
  let nearest;
  for (const {root,config,shared} of levels) {
    if(!config) {
      requireTeam(!shared && !registered(root) && !teamPin(root),'missing-workspace-config');
    } else if(config.mode!=='project' || config.schema<3) {
      requireTeam(!registered(root)&&!teamPin(root),'changed-project');
      break;
    } else nearest??=config;
  }
  return nearest;
}

export function family(cfg,missing,{enforce=false,listings}={}) {
  const top=ancestors(cfg.root)[0]??cfg, all=[top];
  const pending=[top.root];
  let visited=0,remaining=50000;
  while (pending.length) {
    const dir=pending.pop();
    requireTeam(++visited<=50000,'workspace-scan-limit');
    const entries=fs.readdirSync(dir,{withFileTypes:true});
    // 한 훅 안에서 작업 공간 탐색과 지문 검사에만 공유한다. 한도를 넘는
    // 목록은 보관하지 않으며 지문 검사에서 직접 읽는다.
    if (listings && entries.length<remaining) {
      listings.set(dir,entries);
      remaining-=entries.length+1;
    }
    if (dir!==top.root && entries.some(e=>compare(e.name)==='.git')) continue;
    if (dir!==top.root && entries.some(e=>compare(e.name)==='.siloroot')) {
      const control=path.join(dir,'.siloroot');
      if (exists(path.join(control,'config.json'))) {
        requireTeam(exists(control).isDirectory() && exists(path.join(control,'config.json')).isFile(),'unsafe-workspace');
        const sub=loadConfig(dir);
        requireTeam(sub,'invalid-workspace');
        if (sub.mode!=='project'||sub.schema<3) continue;
        all.push(sub);
      } else if (exists(path.join(control,'shared'))) {
        requireTeam(missing,'missing-workspace-config');
        missing(relative(top.root,dir));
      }
    }
    for (const item of entries) {
      if (!item.isDirectory() || item.isSymbolicLink() || item.name.startsWith('.') || item.name==='node_modules') continue;
      pending.push(path.join(dir,item.name));
    }
  }
  if (enforce) {
    const team=localTeam(top);
    if (team) for (const w of team.policy.workspaces) if (w.repo===team.repo)
      requireTeam(all.some(c=>relative(top.root,c.root)===w.path),'missing-workspace');
  }
  return all.sort((a,b)=>a.root.length-b.root.length || a.root.localeCompare(b.root));
}

// 존재하지 않는 새 파일도 가장 가까운 실제 상위 디렉터리를 기준으로 해석한다.
export function physical(file) {
  let dir=path.resolve(file);
  while (!exists(dir)) {
    if (dir===path.dirname(dir)) throw Error('unknown root');
    dir=path.dirname(dir);
  }
  const resolved=path.resolve(fs.realpathSync.native(dir),path.relative(dir,file));
  return path.relative(resolved,file)==='' ? path.resolve(file) : resolved;
}

export function teamFor(cfg) {
  let result;
  const chain=ancestors(cfg.root);
  for (const layer of chain) {
    const team=localTeam(layer);
    if (!team) continue;
    requireTeam(!result,'multiple-team-roots');
    result={...team,root:layer.root};
  }
  if (!result) return;
  requireTeam(result.root===chain[0].root,'nested-team-root');
  const workspace=result.policy.workspaces.find(w=>w.repo===result.repo && compare(w.path)===compare(relative(result.root,cfg.root)));
  requireTeam(workspace,'unlisted-workspace');
  return {...result,workspace};
}

export function teamAuthority(team) {
  if (!team) return;
  return {rules:Object.fromEntries(team.workspace.documents.map(d=>[d.path,d.hash])),
    config:team.workspace.checks.length ? fingerprint(team.workspace.checks) : null,
    revision:team.version,head:team.head,updated:new Map()};
}

export function areasFor(team,target) {
  return team.policy.areas.filter(a=>a.repo===team.repo && a.paths.some(p=>within(target,p)));
}

export function moduleImpact(team,paths,features=[],contracts=[],ids=[]) {
  const catalog=team?.policy.modules??[];
  const direct=catalog.filter(m=>ids.includes(m.id) || m.features?.some(f=>features.includes(f)) ||
    m.contracts?.some(c=>contracts.includes(c)) || (team.repo===m.repo && paths.some(t=>m.paths.some(p=>within(t,p)))));
  const affected=new Set(direct.map(m=>m.id));
  for(const id of affected) for (const m of catalog) if(m.dependsOn?.includes(id)) affected.add(m.id);
  return {direct,affected:catalog.filter(m=>affected.has(m.id))};
}

export function resolveTeam(team,target,today=new Date().toISOString().slice(0,10)) {
  const areas=new Set(areasFor(team,target).map(a=>a.id));
  if (nativeAvailable() && team.policy.rules.length) {
    const rules=team.policy.rules;
    const result=execute('team-rules',{rules,areas:[...areas],today});
    requireTeam(result.protocol===1 && Array.isArray(result.selected),'invalid-resolution');
    return {rules:result.selected.map(i=>rules[i]),unresolved:result.unresolved};
  }
  const selected=new Map(), unresolved=[];
  for (const r of team.policy.rules) if (r.area==='*') selected.set(r.id,r);
  for (const r of team.policy.rules) {
    if (!areas.has(r.area) || (r.mode==='exception' && r.until<today)) continue;
    const parent=selected.get(r.id);
    if (!parent || (parent.mode==='default' && r.mode==='exception')) selected.set(r.id,r);
    else if (parent.text!==r.text) unresolved.push({policy_id:r.id,reason:'team-policy-conflict',areas:[parent.area,r.area]});
  }
  return {rules:[...selected.values()],unresolved};
}

// 역방향으로 의존 팀까지 순회한다. 순환과 다중 경로는 한 번만 센다.
export function impactAreas(team,changed) {
  const {areas,rules,workspaces}=team.policy;
  const affected=new Set();
  if (['.siloroot/shared/team.json','shared/team.json'].includes(compare(changed))) {
    for(const area of areas) affected.add(area.id);
  } else if (changed.startsWith('policy:')) {
    for (const r of rules.filter(r=>r.id===changed.slice(7))) {
      for (const a of areas) if (r.area==='*'||r.area===a.id) affected.add(a.id);
    }
  } else {
    for (const a of areasFor(team,changed)) affected.add(a.id);
    for (const w of workspaces.filter(w=>w.repo===team.repo)) for (const d of w.documents) {
      if (compare(changed)!==compare([w.path,'.siloroot',d.path].filter(Boolean).join('/'))) continue;
      for (const a of areas) if (d.area==='*'||a.id===d.area) affected.add(a.id);
    }
  }
  const direct=[...affected];
  for (const id of affected) for (const a of areas) if (a.dependsOn.includes(id)) affected.add(a.id);
  return {direct,affected:areas.filter(a=>affected.has(a.id)).map(({id,repo,paths})=>({id,repo,paths})),
    ...(team.policy.modules && {modules:moduleImpact(team,[changed])})};
}

export function conflicts(required,byPath) {
  const seen=new Map(),out=[];
  // 문서의 속성과 적용 선언은 정책 본문이 아니다. 본문이 다르면 검토 대상으로 둔다.
  const content=r=>{
    const doc=byPath.get(r.path);
    if (!doc?.text) return r.hash;
    if (r.path.startsWith('@team/')) return doc.text.trim();
    return doc.text.replace(/^---\n[\s\S]*?\n---(?:\n|$)/,'')
      .replace(/^ {0,3}<!--\s*siloroot:applies\s+.*?-->\s*$/gm,'').trim().replace(/^#\s+/,'');
  };
  for (const rule of required) {
    const d=byPath.get(rule.path);
    const id=d?.fm?.policy_id;
    if (!id || typeof id!=='string') continue;
    const old=seen.get(id);
    if (old && old.hash!==rule.hash && content(old)!==content(rule)) out.push({path:rule.path,other:old.path,policy_id:id,reason:'policy-id-conflict'});
    else seen.set(id,rule);
  }
  return out;
}

// 동일한 문서 상대 경로가 겹쳐도 다른 작업 공간의 근거로 오인하지 않는다.
export async function composeIndex(cfg,index,targets,load) {
  const resolutions=new Map(), cache=new Map([[cfg.root,index]]);
  const teams=new Map(),merged=new Set();
  const byPath=new Map(index.byPath);
  let layered=false;
  for (const target of targets) {
    const file=physical(path.join(cfg.root,target));
    requireTeam(inside(fs.realpathSync.native(cfg.root),file),'target-escape');
    const chain=ancestors(path.dirname(file));
    requireTeam(chain.some(c=>path.relative(c.root,cfg.root)===''),'repository-boundary');
    const owner=chain.at(-1);
    if (!teams.has(owner.root)) teams.set(owner.root,teamFor(owner));
    const team=teams.get(owner.root);
    if (chain.length===1&&!team) continue;
    layered=true;
    const layers=[];
    for (const layer of chain) {
      const rel=relative(layer.root,file);
      if (!cache.has(layer.root)) cache.set(layer.root,await load(layer,rel));
      const source=cache.get(layer.root);
      const prefix=path.relative(layer.root,cfg.root)===''?'':'@workspace/'+digest(compare(relative(chain[0].root,layer.root))).slice(0,16)+'/';
      const origin=relative(chain[0].root,layer.root)||'.';
      const ws=team?.policy.workspaces.find(w=>w.repo===team.repo && compare(w.path||'.')===compare(origin));
      if (!merged.has(prefix)) {
        if (prefix) for (const [p,doc] of source.byPath) if (p.startsWith('shared/')) byPath.set(prefix+p,doc);
        for (const {path:rule} of ws?.documents??[]) {
          if (byPath.has(prefix+rule) || !rule.startsWith('shared/design/')) continue;
          const text=readLocal(layer.docsRoot,rule);
          if (text===null || inspectShare(text,0).report.count) continue;
          const fm=parseFrontmatter(text);
          byPath.set(prefix+rule,{path:rule,text,hash:digest(text),fm,title:titleOf(text,rule,fm)});
        }
        merged.add(prefix);
      }
      layers.push({source,rel,prefix,origin,ws});
    }
    if (team) {
      const targetPath=relative(team.root,file);
      for (const w of team.policy.workspaces) if (w.repo===team.repo && within(targetPath,w.path))
        requireTeam(layers.some(l=>compare(l.origin)===compare(w.path||'.')),'missing-workspace');
    }
    resolutions.set(target,{layers,team,file});
  }
  if (!layered) return index;
  const policy=task=>{
    const row=resolutions.get(task.target);
    if (!row) return index.policy(task);
    const out={task:{path:task.target,action:task.action,type:task.type},required:[],unresolved:[],reference:[]};
    const team=row.team;
    const target=team && relative(team.root,row.file);
    const areas=team && new Set(areasFor(team,target).map(a=>a.id));
    for (const {source,rel,prefix,origin,ws} of row.layers) {
      const result=source.policy({...task,target:rel});
      for (const d of ws?.documents??[]) {
        if (d.area!=='*' && !areas.has(d.area)) continue;
        const current=byPath.get(prefix+d.path);
        if (current?.hash!==d.hash) out.unresolved.push({path:prefix+d.path,origin,
          reason:current?'unapproved-document':'missing-approved-document'});
      }
      for (const check of ws?.checks??[]) {
        if (compare(check.target)!==compare(rel) || result.required.some(r=>r.path===check.rule)) continue;
        const doc=byPath.get(prefix+check.rule);
        if (doc && !inspectShare(doc.text,0).report.count) result.required.push({path:check.rule,title:doc.title,hash:doc.hash,
          type:doc.fm.type,status:doc.fm.status,reason:'구현 검사'});
        else result.unresolved.push({path:check.rule,reason:'검사 기준 문서 확인'});
      }
      for (const k of ['required','unresolved','reference']) for (const r of result[k]) {
        if (r.reason==='policy-id-conflict') continue;
        const doc=ws?.documents.find(d=>d.path===r.path);
        if (doc && doc.area!=='*' && !areas.has(doc.area)) continue;
        if (ws && k==='required' && (!doc || doc.hash!==r.hash)) {
          out.unresolved.push({path:prefix+r.path,origin,reason:'unapproved-document'});
          continue;
        }
        out[k].push({...r,path:prefix+r.path,origin});
      }
    }
    if (team) {
      const resolved=resolveTeam(team,target,task.asOf);
      out.unresolved.push(...resolved.unresolved);
      for (const r of resolved.rules) {
        const p='@team/'+team.policy.id+'/'+team.version+'/'+r.area+'/'+r.id;
        const hash=fingerprint(r);
        byPath.set(p,{path:p,hash,text:r.text,fm:{policy_id:r.id}});
        out.required.push({path:p,hash,title:r.id,origin:r.area,type:'decision',status:'확정',reason:r.mode});
      }
    }
    out.unresolved.push(...conflicts(out.required,byPath));
    return out;
  };
  const layerSignature = task=>{
    const p=policy(task);
    return fingerprint([p.required,p.reference,p.unresolved]);
  };
  const issuesFor=(target,action)=>{
    const row=resolutions.get(target);
    if (!row) return index.issuesFor(target,action);
    return row.layers.flatMap(({source,rel,prefix})=>source.issuesFor(rel,action)
      .map(issue=>({...issue,doc:prefix+issue.doc})));
  };
  return {...index,byPath,policy,layerSignature,issuesFor};
}
