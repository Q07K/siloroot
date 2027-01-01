// 진행 상태와 인계는 검토 자료다. 정책이나 승인 근거로 사용하지 않는다.
import fs from 'node:fs';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {teamFor,moduleImpact,comparePath,ancestors,relative} from './workspace-policy.mjs';
import {readLocal} from './guard-checks.mjs';
import {requireTeam} from './team-trust.mjs';
import {editable} from './workspace-files.mjs';
import {inspectShare} from './share-check.mjs';
import {channel,exchange,put} from './team-sync.mjs';
import {fingerprint} from './decision-approval.mjs';

const id=v=>typeof v==='string' && /^[\p{L}\d][\p{L}\d_.-]{0,79}$/u.test(v);
const validPath=p=>editable(p) && !p.split('/').some(x=>['private','.env'].includes(x.toLowerCase()));
const clean=(o,keys)=>o && typeof o==='object' && !Array.isArray(o) && Object.keys(o).every(k=>keys.includes(k));
const strings=(v,check)=>Array.isArray(v) && v.length<=128 && v.every(check);
const line=v=>typeof v==='string' && v.length<=1000 && !/[\x00-\x1f]/.test(v) && !inspectShare(v,0).report.count;

function validate(task) {
  requireTeam(clean(task,['id','owner','feature','modules','paths','contracts','status','handoff']) &&
    id(task.id) && id(task.owner) && id(task.feature) && strings(task.paths,validPath) &&
    strings(task.modules??[],id) && strings(task.contracts??[],id) &&
    ['active','paused','review','done'].includes(task.status) &&
    !inspectShare(JSON.stringify(task)).report.count,'invalid-task');
  if(task.handoff!==undefined) {
    requireTeam(clean(task.handoff,['done','remaining','failed','checks','next','decisions']) &&
      Object.values(task.handoff).every(line),'invalid-handoff');
  }
}

function localDir(cfg,create) {
  let dir=cfg.root;
  for(const name of ['.siloroot','state','work']) {
    dir=path.join(dir,name);
    if(create) {
      try {fs.mkdirSync(dir,{mode:0o700});} catch(e){if(e.code!=='EEXIST')throw e;}
    }
    const st=fs.lstatSync(dir,{throwIfNoEntry:false});
    if (!st) return;
    requireTeam(st.isDirectory(),'unsafe-work-state');
  }
  return dir;
}
const localRoot=cfg=>ancestors(cfg.root)[0]??cfg;
function events(cfg,shared,team) {
  const dir=shared?exchange(cfg,'work'):localDir(cfg,false);
  const records=new Map();
  if(!dir) return records;
  const files=fs.readdirSync(dir).filter(f=>!f.startsWith('.') && f.endsWith('.json'));
  requireTeam(files.length<=10000,'work-history-limit');
  for(const f of files) {
    const raw=readLocal(dir,f);
    requireTeam(raw && raw.length<=65536,'invalid-record');
    const record=JSON.parse(raw);
    const hash=fingerprint(record);
    requireTeam(f===hash+'.json' && clean(record,['task','repo','team','head','parents','nonce','at']) &&
      id(record.repo) && record.team===(team?.policy.id??'local') &&
      (record.head===null||/^[a-f0-9]{64}$/.test(record.head)) && id(record.nonce) && Number.isSafeInteger(record.at) &&
      strings(record.parents,h=>typeof h==='string' && /^[a-f0-9]{64}$/.test(h)),'invalid-record');
    validate(record.task);
    records.set(hash,record);
  }
  return records;
}

function current(records) {
  const tips=new Map(records);
  for(const r of records.values()) for(const parent of r.parents) {
    requireTeam(records.get(parent)?.task.id===r.task.id,'incomplete-task-history');
    tips.delete(parent);
  }
  const rows=[];
  for(const [revision,r] of tips) rows.push({...r,revision});
  return rows;
}

export function tasks(cfg,{shared=false,history=false}={}) {
  cfg=localRoot(cfg);
  const team=teamFor(cfg);
  const records=events(cfg,shared,team);
  const rows=current(records),counts=new Map();
  for(const r of rows) counts.set(r.task.id,(counts.get(r.task.id)??0)+1);
  return rows.filter(r=>history||r.task.status!=='done'||counts.get(r.task.id)>1)
    .map(r=>({...r,conflict:counts.get(r.task.id)>1,stale:r.head!==(team?.head??null)}));
}

// 인계 또는 담당자 변경 시 호출자가 확인한 모든 직전 지문을 요구한다.
// 동시 기록은 둘 다 보존하며 다음 조회에서 분기 상태를 표시한다.
export function updateTask(cfg,task,parents=[],shared=false) {
  cfg=localRoot(cfg);
  validate(task);
  const team=teamFor(cfg);
  const dir=shared?exchange(cfg,'work',true):localDir(cfg,true);
  requireTeam(dir && (!shared||team),'folder-required');
  requireTeam((task.modules??[]).every(id=>team?.policy.modules?.some(m=>m.id===id)),'unknown-module');
  const known=tasks(cfg,{shared,history:true}).filter(r=>r.task.id===task.id).map(r=>r.revision);
  requireTeam(Array.isArray(parents)&&fingerprint(known.sort())===fingerprint([...parents].sort()),'stale-task');
  const row={repo:team?.repo??'local',team:team?.policy.id??'local',head:team?.head??null,
    nonce:randomUUID(),parents,task,at:Date.now()};
  requireTeam(JSON.stringify(row).length<=65536,'work-size');
  const revision=fingerprint(row);
  put(dir,revision+'.json',row);
  return {revision,shared,conflict:tasks(cfg,{shared,history:true}).some(r=>r.task.id===task.id&&r.conflict)};
}

// 인계 이력과 별도로 단기 편집 신호만 교환한다. 원문, 파일명, 사용자명, 세션 ID는 전송하지 않는다.
const lifetime=15*60*1000;
const digest=s=>typeof s==='string' && /^[a-f0-9]{64}$/.test(s);
export function editActivity(cfg,team,paths,session,stopping=false) {
  const top=localRoot(cfg),now=Date.now();
  const conflicts=new Set();
  let partial=false;
  try {
    const state=channel(top);
    const shared=state?.activity && (state.kind==='folder'||state.coordination);
    let dir;
    if(shared) dir=exchange(top,'activity',true);
    else {
      dir=path.join(localDir(top,true),'activity');
      try {fs.mkdirSync(dir);}catch(e){if(e.code!=='EEXIST')throw e;}
      requireTeam(fs.lstatSync(dir).isDirectory(),'unsafe-work-state');
    }
    const owner=fingerprint([state?.instance,top.root,session]);
    const scope=fingerprint([owner,cfg.root]);
    const targets=new Set(paths.filter(validPath).map(p=>{
      const rel=relative(top.root,path.join(cfg.root,p));
      return fingerprint([team.policy.id,team.repo,rel.normalize('NFC').toLowerCase()]);
    }));
    // 먼저 등록하고 상대의 신호를 조회한다. 동시에 진입해도 마지막 등록자는 겹침을 본다.
    if(!stopping&&targets.size) {
      const row={owner,scope,targets:[...targets],at:now};
      put(dir,fingerprint(row)+'.json',row);
    }
    const files=fs.readdirSync(dir).filter(f=>!f.startsWith('.')&&f.endsWith('.json'));
    requireTeam(files.length<=10000,'activity-limit');
    for(const f of files) {
      try {
        const text=readLocal(dir,f);
        if(text===null) continue;
        const row=JSON.parse(text);
        requireTeam(f===fingerprint(row)+'.json'&&digest(row.owner)&&digest(row.scope)&&
          Array.isArray(row.targets)&&row.targets.every(digest)&&Number.isSafeInteger(row.at),'invalid-activity');
        if(now-row.at>=lifetime || (stopping&&row.owner===owner&&row.scope===scope)) {
          fs.unlinkSync(path.join(dir,f));
        } else if(row.at>now+60000) partial=true;
        else if(row.owner!==owner&&row.targets.some(t=>targets.has(t))) conflicts.add(row.owner);
      } catch(e){if(e.code!=='ENOENT')partial=true;}
    }
    return {count:conflicts.size,partial,shared:!!shared};
  } catch {return {count:conflicts.size,partial:true,shared:false};}
}

// One disposable local observation per target. Never append to the task log,
// publish a handoff, or attribute a working-tree change to the hook caller.
function observationDir(cfg,create) {
  const base=localDir(cfg,create);
  if(!base) return;
  const dir=path.join(base,'observations');
  if(create) {
    try {fs.mkdirSync(dir,{mode:0o700});} catch(e){if(e.code!=='EEXIST') throw e;}
  }
  const stat=fs.lstatSync(dir,{throwIfNoEntry:false});
  if(!stat) return;
  requireTeam(stat.isDirectory(),'unsafe-work-state');
  return dir;
}

const observable=p=>validPath(p) && !/^(shared|private)\//i.test(p) &&
  !/(^|\/)\.env(\.|$)|\.(md|markdown|pem|key|p12|pfx)$/i.test(p);
const observationName=target=>fingerprint(comparePath(target))+'.json';

export function observeChanges(cfg,paths,before,delta,current,head,limited) {
  const selected=paths.filter(observable);
  if(!selected.length) return;
  const dir=observationDir(cfg,true), at=Date.now(), totals=new Map();
  const failed=new Set(current.violations);
  for(const check of current.checks) {
    const key=comparePath(check.target);
    const row=totals.get(key)??{checked:0,failed:0};
    row.checked++;
    if(failed.has(check)) row.failed++;
    totals.set(key,row);
  }
  for(const target of selected) {
    const change=!Object.hasOwn(delta.files,target)?'deleted':Object.hasOwn(before.files,target)?'modified':'created';
    const counts=totals.get(comparePath(target))??{checked:0,failed:0};
    const name=observationName(target);
    const stamp=fingerprint([before.files[target],delta.files[target],head,counts,limited]);
    const existing=readLocal(dir,name);
    if(existing) {
      try {if(JSON.parse(existing).stamp===stamp) continue;}
      catch { /* A fresh observation can replace an unreadable cache entry. */ }
    }
    const tmp=path.join(dir,'.'+randomUUID()+'.tmp');
    fs.writeFileSync(tmp,JSON.stringify({at,stamp,change,head,...counts,limited}),{flag:'wx',mode:0o600});
    try {fs.renameSync(tmp,path.join(dir,name));}
    finally {if(fs.existsSync(tmp)) fs.unlinkSync(tmp);}
  }
}

export function lastObservation(cfg,target,head) {
  if(!observable(target)) return;
  const dir=observationDir(cfg,false);
  const raw=dir && readLocal(dir,observationName(target));
  if(!raw) return;
  const row=JSON.parse(raw);
  const {at,change,checked,failed,limited}=row;
  requireTeam(Number.isSafeInteger(at) && at>=0 && at<=Date.now() && digest(row.stamp) &&
    ['created','modified','deleted'].includes(change) && (row.head===null || digest(row.head)) &&
    [checked,failed].every(n=>Number.isSafeInteger(n)&&n>=0) && failed<=checked &&
    typeof limited==='boolean','invalid-observation');
  return {observedAt:new Date(at).toISOString(),change,checked,failed,limited,
    stale:row.head!==head,attribution:'unknown'};
}

export function collaboration(cfg,paths,{feature,modules=[],contracts=[],exclude,includeHandoff=false,sharedOnly=false}={}) {
  const top=localRoot(cfg),team=teamFor(top);
  const targets=paths.map(p=>relative(top.root,path.join(cfg.root,p)));
  const impact=moduleImpact(team,targets,feature?[feature]:[],contracts,modules);
  const affected=impact.affected.map(m=>m.id);
  const overlaps=[];
  let incomplete=false;
  for(const shared of sharedOnly?[true]:[false,true]) {
    try {
      for(const {repo,task,conflict,stale,revision} of tasks(top,{shared,history:includeHandoff})) {
        if(task.id===exclude) continue;
        // 다른 기능의 과거 완료 기록이 모듈 하나를 공유한다는 이유로 새 업무를 막지 않게 한다.
        if(task.status==='done' && !conflict && task.feature!==feature) continue;
        const reasons=[];
        if(task.feature===feature) reasons.push('feature');
        if(repo===(team?.repo??'local') && task.paths.some(p=>targets.some(t=>{
          const a=comparePath(p),b=comparePath(t);
          return a===b || b.startsWith(a+'/') || a.startsWith(b+'/');
        }))) reasons.push('path');
        if(task.contracts?.some(c=>contracts.includes(c))) reasons.push('contract');
        const other=moduleImpact(team&&{...team,repo},task.paths,[task.feature],task.contracts,task.modules);
        if(other.affected.some(m=>affected.includes(m.id))) reasons.push('module');
        if(reasons.length) overlaps.push({id:task.id,owner:task.owner,repo,reasons,conflict,stale,shared,
          ...(includeHandoff ? {revision,status:task.status,handoff:task.handoff} : {})});
      }
    } catch {incomplete=true;}
  }
  return {modules:impact,overlaps,incomplete};
}

// 이름과 경로 탐색을 돕는 후보 목록이다. 언어 서버가 없는 경우에도 명시적 모듈 선언은 사용한다.
export function findImplementations(cfg,query) {
  requireTeam(typeof query==='string' && query.trim() && query.length<=120,'invalid-query');
  const needle=query.toLowerCase(),team=teamFor(cfg);
  const modules=(team?.policy.modules??[]).filter(m=>JSON.stringify(m).toLowerCase().includes(needle));
  const pending=[''],matches=[];
  let scanned=0,bytes=0,limited=false,dirs=0;
  scan:while(pending.length) {
    const dir=pending.pop();
    if(++dirs>10000) {limited=true;break;}
    const entries=fs.readdirSync(path.join(cfg.root,dir),{withFileTypes:true});
    if(dir && entries.some(e=>e.name==='.git')) continue;
    for(const item of entries) {
      const p=[dir,item.name].filter(Boolean).join('/');
      if(item.name.startsWith('.')||item.isSymbolicLink()||!validPath(p)) continue;
      if(item.isDirectory()) {pending.push(p);continue;}
      if(!item.isFile()||!/\.(?:[cm]?[jt]sx?|py|go|rs|rb|java|kt|php|cs|swift|cpp|c|h)$/i.test(p)) continue;
      if(scanned++>=5000||bytes>32*1024*1024||matches.length>=100){limited=true;break scan;}
      try {
        const body=readLocal(cfg.root,p);
        bytes+=Buffer.byteLength(body);
        if(p.toLowerCase().includes(needle))matches.push({path:p});
        const names=/\b(?:class|function|const|interface|type|def|fn|func|struct|enum|trait|fun)\s+([\p{L}_$][\p{L}\d_$]*)/gu;
        for(const m of body.matchAll(names)) if(m[1].toLowerCase().includes(needle)){
          matches.push({path:p,symbol:m[1],line:body.slice(0,m.index).split('\n').length});
          if(matches.length>=100){limited=true;break scan;}
        }
      } catch {limited=true;}
    }
  }
  return {modules,matches,limited,scanned};
}
