// 저장소에서 가져온 설정으로 외부 폴더를 열지 않는다. 연결은 사용자가 고정한 로컬 설정만 사용한다.
import fs from 'node:fs';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {inside,readTrusted,fingerprint} from './decision-approval.mjs';
import {teamPin,pinFile,localTeam,localBundle,verifyBundle,requireTeam} from './team-trust.mjs';
import {readLocal} from './guard-checks.mjs';
import {areasFor,relative,resolveTeam,comparePath} from './workspace-policy.mjs';
import {liveStatus} from './relay-client.mjs';
import {execute,nativeAvailable} from './native.mjs';

export function channel(cfg) {
  const file=pinFile(cfg.root)+'.sync';
  if(!fs.lstatSync(file,{throwIfNoEntry:false})) return;
  const pin=teamPin(cfg.root);
  requireTeam(pin,'not-enrolled');
  const state=JSON.parse(readTrusted(path.dirname(file),path.basename(file)));
  requireTeam(state.id===pin.id && state.key===pin.key && state.repo===pin.repo,'pin-mismatch');
  return state;
}

function sharedFolder(cfg,source) {
  requireTeam(typeof source==='string' && path.isAbsolute(source),'absolute-folder-required');
  const dir=fs.realpathSync.native(source);
  requireTeam(fs.lstatSync(dir).isDirectory() && !inside(path.dirname(pinFile(cfg.root)),dir) &&
    !inside(fs.realpathSync.native(cfg.root),dir),'unsafe-folder');
  return dir;
}

function saveConnection(cfg,state) {
  const file=pinFile(cfg.root)+'.sync',tmp=file+'.'+randomUUID();
  fs.writeFileSync(tmp,JSON.stringify(state),{flag:'wx',mode:0o600});
  try {fs.renameSync(tmp,file);} finally {if(fs.existsSync(tmp))fs.unlinkSync(tmp);}
}

// 보조 경로는 발행한 서명 묶음과 작업 신호를 전송한다. 프로젝트 파일에서 읽지 않는다.
export function connect(cfg,kind,source,strict=false,{maxAge=900,coordination,activity=true}={}) {
  const pin=teamPin(cfg.root);
  requireTeam(pin,'not-enrolled');
  requireTeam(['local','folder','git'].includes(kind),'unknown-source');
  const file=pinFile(cfg.root)+'.sync';
  if(kind==='local') {
    if(fs.existsSync(file)) fs.unlinkSync(file);
    return {kind};
  }
  requireTeam(Number.isInteger(maxAge)&&maxAge>0&&maxAge<=86400,'invalid-max-age');
  if(coordination!==undefined) coordination=sharedFolder(cfg,coordination);
  if(kind==='folder') source=sharedFolder(cfg,source);
  else requireTeam(typeof source==='string' && /^[a-zA-Z0-9][\w./-]*$/.test(source) &&
    !source.includes('..'),'invalid-ref');
  const {id,key,repo}=pin;
  const state={id,key,repo,source,kind,strict,maxAge,coordination,activity,instance:randomUUID()};
  saveConnection(cfg,state);
  return {kind,strict,maxAge,activity};
}

export function exchange(cfg,part,create=false,secondary=false) {
  const connection=channel(cfg);
  if(!connection) return;
  const {id,key,coordination}=connection;
  const source=secondary || (part!=='releases'&&coordination) ? coordination :
    (connection.kind==='folder'?connection.source:undefined);
  if(!source) return;
  requireTeam(fs.lstatSync(source).isDirectory() && fs.realpathSync.native(source)===source,'offline');
  let dir=source;
  for(const p of ['siloroot-'+fingerprint([id,key]).slice(0,32),part]) {
    dir=path.join(dir,p);
    if(create) {
      try {fs.mkdirSync(dir);}catch(e){if(e.code!=='EEXIST')throw e;}
    }
    const st=fs.lstatSync(dir,{throwIfNoEntry:false});
    if(!st) return;
    requireTeam(st.isDirectory(),'unsafe-folder');
  }
  return dir;
}

// 서로 다른 발행은 서로 다른 파일에 쓴다. 복제 중인 불완전한 파일은 최신으로 인정하지 않는다.
export function put(dir,name,data) {
  const file=path.join(dir,name);
  const text=JSON.stringify(data);
  requireTeam(Buffer.byteLength(text)<=2*1024*1024,'bundle-size');
  const temp=path.join(dir,'.'+randomUUID()+'.tmp');
  fs.writeFileSync(temp,text,{flag:'wx',mode:0o600});
  try {
    try {
      // 같은 이름이 이미 있으면 덮어쓰지 않는다. 링크를 지원하지 않는 공유 볼륨에서는
      // 같은 디렉터리의 임시 파일을 이동한 뒤에도 발행 내용을 다시 비교한다.
      fs.linkSync(temp,file);
    } catch(e) {
      if(!fs.existsSync(file)) {
        if(!['EINVAL','ENOTSUP','EOPNOTSUPP','EPERM','EACCES','ENOSYS'].includes(e.code)) throw e;
        try {fs.renameSync(temp,file);}
        catch(other) {if(!fs.existsSync(file)) throw other;}
      }
    }
    requireTeam(readLocal(dir,name)===text,'publication-conflict');
  } finally {if(fs.existsSync(temp))fs.unlinkSync(temp);}
}

export function publish(cfg) {
  const team=localTeam(cfg),bundle=localBundle(cfg);
  requireTeam(team,'not-enrolled');
  const pin=teamPin(cfg.root);
  requireTeam(verifyBundle(bundle,pin).head===team.head && pin.head===team.head,'stale-pin');
  const dirs=new Set([exchange(cfg,'releases',true),exchange(cfg,'releases',true,true)]);
  dirs.delete(undefined);
  requireTeam(dirs.size,'folder-required');
  if(nativeAvailable()) {
    const out=execute('publish-team',{pin,bundle,dirs:[...dirs]});
    requireTeam(out.protocol===1 && out.published===team.head && out.version===team.version,
      out.error??'publication-failed');
    return {published:out.published,version:out.version};
  }
  for(const dir of dirs) put(dir,team.head+'.json',bundle);
  return {published:team.head,version:team.version};
}

// 각 전송 경로와 파일을 따로 검증한다. 한 건의 오류가 유효한 후속 정책을 지울 수 없다.
function remote(cfg,state,pin) {
  const releases=new Map(),issues=new Set();
  const attempt=fn=>{try{fn();}catch(e){issues.add(e.teamCode??'unreadable');}};
  function add(bundle,name) {
    const entry=verifyBundle(bundle,{...pin,version:0});
    if(name) requireTeam(name===entry.head+'.json','invalid-publication');
    releases.set(entry.head,{...entry,bundle});
  }
  if(state.kind==='git') attempt(()=>{
    const result=spawnSync('git',['show','--no-ext-diff','--no-textconv',state.source+':./.siloroot/shared/team.json'],
      {cwd:cfg.root,encoding:'utf8',timeout:3500,maxBuffer:2*1024*1024,windowsHide:true,stdio:['ignore','pipe','ignore'],
       env:{...process.env,GIT_NO_LAZY_FETCH:'1',GIT_TERMINAL_PROMPT:'0'}});
    requireTeam(result.status===0,'ref-unavailable');
    add(JSON.parse(result.stdout));
  });
  for(const secondary of [false,true]) attempt(()=>{
    const dir=exchange(cfg,'releases',false,secondary);
    if(!dir) return;
    const files=fs.readdirSync(dir).filter(f=>!f.startsWith('.') && f.endsWith('.json'));
    requireTeam(files.length<=512,'history-limit');
    for(const f of files) attempt(()=>{
      requireTeam(/^[a-f0-9]{64}\.json$/.test(f),'publication-conflict');
      add(JSON.parse(readLocal(dir,f)),f);
    });
  });
  return {releases:[...releases.values()],issues:[...issues]};
}

// 아직 설치로 확인하지 않은 서명 지문을 독립적으로 보존한다. 동시 훅끼리
// 단일 캐시를 덮어쓰지 않는다. 사라진 분기는 승인된 병합으로만 해소된다.
function observations(cfg,installed,tips) {
  const dir=pinFile(cfg.root)+'.observed';
  try {fs.mkdirSync(dir,{mode:0o700});}catch(e){if(e.code!=='EEXIST')throw e;}
  requireTeam(fs.lstatSync(dir).isDirectory(),'invalid-observations');
  for(const {head} of tips) if(!installed.history.has(head)) {
    try {fs.mkdirSync(path.join(dir,head),{mode:0o700});}catch(e){if(e.code!=='EEXIST')throw e;}
  }
  const missing=[];
  for(const entry of fs.readdirSync(dir,{withFileTypes:true})) {
    const h=entry.name;
    requireTeam(entry.isDirectory()&&/^[a-f0-9]{64}$/.test(h),'invalid-observations');
    if(installed.history.has(h)) {
      try {fs.rmdirSync(path.join(dir,h));}catch(e){if(e.code!=='ENOENT')throw e;}
    } else if(!tips.some(t=>t.history.has(h))) missing.push(h);
  }
  return missing;
}

function clockSource(state,pin) {
  const receipt=state.confirmed?.head===pin.head ? state.confirmed.at : undefined;
  // Git의 이동하는 참조는 로컬 파일만으로 마지막 fetch 시각을 증명할 수 없다.
  const approval=state.kind==='folder' || /^[a-f0-9]{40,64}$/.test(state.source) ? pin.approvedAt : undefined;
  return {confirmedAt:receipt,approvedAt:approval,maxAge:state.maxAge??900};
}

function freshness(state,pin,now) {
  const {confirmedAt:receipt,approvedAt:approval,maxAge:age}=clockSource(state,pin);
  const at=receipt??approval;
  if(!Number.isSafeInteger(at)) return {basis:'unverified',valid:false};
  const until=at+age*1000;
  return {basis:receipt?'operator':'approval',confirmedAt:new Date(at).toISOString(),
    expiresAt:new Date(until).toISOString(),valid:at<=now && now<until};
}

// 명시적인 외부 원본 대조를 마친 운영자만 갱신한다. status/watch는 유효기간을 늘리지 않는다.
export function confirmFreshness(cfg,head) {
  const state=channel(cfg), result=synchronization(cfg);
  requireTeam(state&&result.head===head&&['cached','expired','current'].includes(result.status),'source-changed');
  saveConnection(cfg,{...state,confirmed:{head,at:Date.now()}});
  return synchronization(cfg);
}

export function synchronization(cfg) {
  const connection=channel(cfg);
  if(!connection) return {kind:'local',status:'local'};
  const {kind,strict}=connection,now=Date.now();
  const result={kind,strict,checkedAt:new Date(now).toISOString()};
  try {
    const pin=teamPin(cfg.root),installed=localTeam(cfg);
    requireTeam(installed?.head===pin.head,'stale-pin');
    const {releases,issues}=remote(cfg,connection,pin);
    if(issues.length) Object.assign(result,{issues,reason:issues[0]});
    let verdict,tips;
    if(nativeAvailable()) {
      // Only the visible release IDs matter when selecting tips. Never send
      // copies of entire remote policies to a status projection.
      const visible=new Set([pin.head,...releases.map(r=>r.head)]);
      const summary=({head,version,history})=>({head,version,history:[...history].filter(h=>visible.has(h))});
      const {protocol,tips:heads,freshness:age,...decision}=execute('sync-team',{
        now,...clockSource(connection,pin),installed:summary(installed),
        releases:releases.map(summary),issues:issues.length>0});
      requireTeam(protocol===1 && Array.isArray(heads) && decision.status,'invalid-status');
      result.freshness=age;
      const selected=new Set(heads);
      tips=releases.filter(r=>selected.has(r.head));
      verdict=decision;
    } else {
      result.freshness=freshness(connection,pin,now);
      tips=releases.filter(r=>!releases.some(t=>t!==r && t.history.has(r.head)));
    }
    const missing=observations(cfg,installed,tips);
    if(missing.length) return {...result,status:!tips.length&&issues.length?'unavailable':'missing',heads:missing,hold:true};
    if(verdict) {
      const row={...result,...verdict};
      if(row.status==='pending') {
        requireTeam(tips.length===1 && tips[0].head===row.head,'invalid-status');
        Object.defineProperties(row,{bundle:{value:tips[0].bundle},policy:{value:tips[0].policy}});
      }
      return row;
    }
    if(!tips.length) return {...result,status:issues.length?'unavailable':'unpublished'};
    if(tips.length!==1) return {...result,status:'diverged',heads:tips.map(t=>t.head).sort()};
    const {policy,head,version,history,bundle}=tips[0];
    let status;
    if(history.has(pin.head)&&head!==pin.head) status='pending';
    else if(!installed.history.has(head)) status='diverged';
    else if(issues.length) status='unavailable';
    else if(head!==pin.head) status='behind';
    else if(!result.freshness.valid) status=result.freshness.basis==='unverified'?'cached':'expired';
    else status='current';
    const row={...result,status,head,version};
    if(status==='pending') Object.defineProperties(row,{bundle:{value:bundle},policy:{value:policy}});
    return row;
  } catch(e) {return {...result,status:'unavailable',reason:e.teamCode??'invalid-observations',hold:true};}
}

export async function teamStatus(cfg,work) {
  return liveStatus(cfg,synchronization(cfg),work);
}

export function affects(team,update,paths) {
  if(['local','current','verified'].includes(update.status)) return false;
  if(update.hold || ['diverged','missing'].includes(update.status)) return true;
  if(update.status!=='pending') return update.strict;
  if(update.strict && update.issues?.length) return true;
  if(!paths.length) return false;
  const other={...team,policy:update.policy};
  const relevant=(state,target)=>{
    const ws=state.policy.workspaces.filter(w=>w.repo===state.repo && (!w.path ||
      comparePath(target).startsWith(comparePath(w.path)+'/')));
    return fingerprint([state.policy.plugin,ws,areasFor(state,target),resolveTeam(state,target),state.policy.modules??[]]);
  };
  return paths.some(p=>{
    const target=relative(team.root,path.resolve(p));
    return relevant(team,target)!==relevant(other,target);
  });
}
