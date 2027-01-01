// 공유 파일은 검증 자료다. 신뢰할 최상위 공개 키와 저장소 식별자는 작업 공간 밖에서 고정한다.
import fs from 'node:fs';
import path from 'node:path';
import {createPrivateKey,createPublicKey,sign,verify,randomUUID} from 'node:crypto';
import {approvalDir,authorityRoot,fingerprint,projectId,readTrusted,inside} from './decision-approval.mjs';
import {readLocal,validCheck} from './guard-checks.mjs';
import {validPath} from './rule-path.mjs';
import {inspectShare} from './share-check.mjs';
import {execute,nativeAvailable} from './native.mjs';

export const teamFile = 'shared/team.json';
const pinRoot = () => path.join(path.dirname(authorityRoot()),'team-trust');
export const pinFile = root => path.join(pinRoot(),projectId(root)+'.json');
const file = cfg => path.join(cfg.docsRoot,teamFile);
export const publicId = key => createPublicKey(key).export({type:'spki',format:'der'}).toString('base64');
const keyOf = id => createPublicKey({key:Buffer.from(id,'base64'),type:'spki',format:'der'});
const bytes = body=>Buffer.from('SiloRoot team policy v1\n'+JSON.stringify(body));
const id = s=>typeof s==='string' && /^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,79}$/.test(s);
const hash = s=>typeof s==='string' && /^[a-f0-9]{64}$/.test(s);
const location = p=>p==='' || (validPath(p) && p.split('/').every(s=>!['.git','.siloroot','node_modules'].includes(s.toLowerCase()) && !/[. ]$/.test(s)));
const fields = (v,names)=>v && typeof v==='object' && !Array.isArray(v) && Object.keys(v).every(k=>names.includes(k));
const unique = (rows,key)=>new Set(rows.map(key)).size===rows.length;
export function requireTeam(ok,code='invalid-team-policy') {
  if (!ok) throw Object.assign(Error(code),{teamCode:code});
}

export function validatePolicy(p) {
  requireTeam(fields(p,['id','version','plugin','areas','rules','workspaces','delegates','members','modules']) &&
    id(p.id) && Number.isSafeInteger(p.version) && p.version>0 && id(p.plugin) &&
    [p.areas,p.rules,p.workspaces,p.delegates].every(Array.isArray) && p.workspaces.length);
  const areas = new Set(p.areas.map(a=>a.id));
  const repos = new Set(p.workspaces.filter(w=>w.path==='').map(w=>w.repo));
  if(p.members!==undefined) requireTeam(Array.isArray(p.members)&&unique(p.members,m=>m.repo+':'+m.id)&&
    p.members.every(m=>fields(m,['repo','id']) && repos.has(m.repo) && id(m.id)),'invalid-members');
  if(p.modules!==undefined) requireTeam(Array.isArray(p.modules)&&unique(p.modules,m=>m.id)&&
    p.modules.every(m=>fields(m,['repo','id','paths','features','contracts','dependsOn','owners','purpose']) &&
      repos.has(m.repo) && id(m.id) && Array.isArray(m.paths) && m.paths.length && m.paths.every(location) &&
      [m.features,m.contracts,m.owners,m.dependsOn].every(a=>a===undefined || (Array.isArray(a)&&a.every(id))) &&
      (m.purpose===undefined || (typeof m.purpose==='string' && m.purpose.length<=256)) &&
      (m.dependsOn??[]).every(d=>d!==m.id && p.modules.some(o=>o.id===d))),'invalid-modules');
  requireTeam(areas.size===p.areas.length && unique(p.workspaces,w=>w.repo+':'+w.path));
  for (const a of p.areas) {
    requireTeam(fields(a,['id','repo','paths','dependsOn']) && id(a.id) && repos.has(a.repo) &&
      Array.isArray(a.paths) && a.paths.length && a.paths.every(location) &&
      Array.isArray(a.dependsOn) && a.dependsOn.every(d=>areas.has(d) && d!==a.id));
  }
  for (const w of p.workspaces) {
    requireTeam(fields(w,['repo','path','documents','checks']) && id(w.repo) && repos.has(w.repo) &&
      location(w.path) && Array.isArray(w.documents) && unique(w.documents,d=>d.path) && Array.isArray(w.checks));
    for (const d of w.documents) requireTeam(fields(d,['path','hash','area']) &&
      validPath(d.path) && /^shared\/(conventions|decisions|design)\/.+\.(md|markdown)$/i.test(d.path) &&
      hash(d.hash) && (d.area==='*' || p.areas.some(a=>a.id===d.area && a.repo===w.repo)));
    const docs=new Set(w.documents.map(d=>d.path));
    requireTeam(w.checks.every(c=>{
      if (!validCheck(c,docs)) return false;
      const area=w.documents.find(d=>d.path===c.rule).area;
      const file=[w.path,c.target].filter(Boolean).join('/');
      return area==='*' || p.areas.find(a=>a.id===area).paths.some(dir=>!dir || file===dir || file.startsWith(dir+'/'));
    }),'invalid-check');
  }
  requireTeam(unique(p.delegates,d=>d.key));
  for (const d of p.delegates) requireTeam(fields(d,['key','areas']) && keyOf(d.key).asymmetricKeyType==='ed25519' &&
    Array.isArray(d.areas) && d.areas.every(a=>areas.has(a)));
  requireTeam(unique(p.rules,r=>r.area+':'+r.id));
  for (const r of p.rules) {
    requireTeam(fields(r,['id','area','mode','text','until','reason']) && id(r.id) &&
      typeof r.text==='string' && r.text.trim() && r.text.length<=1500 && !inspectShare(r.text).report.count &&
      (r.area==='*' ? ['locked','default'].includes(r.mode) : areas.has(r.area) && ['local','exception'].includes(r.mode)));
    if (r.mode==='exception') requireTeam(typeof r.reason==='string' && r.reason.trim() &&
      /^\d{4}-\d\d-\d\d$/.test(r.until) && new Date(r.until).toISOString().slice(0,10)===r.until &&
      p.rules.some(g=>g.area==='*' && g.id===r.id && g.mode==='default'),'invalid-exception');
  }
  requireTeam(!inspectShare(JSON.stringify(p)).report.count,'unsafe-team-policy');
}

// 위임된 키는 이미 배정된 문서 지문과 담당 영역의 local 규칙만 갱신한다.
// 적용 경로, 배정, 예외, 검사와 위임 변경에는 최상위 키가 필요하다.
function reserved(p,areas) {
  return {...p,version:0,rules:p.rules.filter(r=>r.mode!=='local'||!areas.includes(r.area)),
    workspaces:p.workspaces.map(w=>({...w,documents:w.documents.map(d=>areas.includes(d.area)?{...d,hash:null}:d)}))};
}

// The host still checks policy schema, share safety and check definitions.
// Cache only a successful verdict for identical signed bytes AND the same pin.
let verified;
function validateReleases(bundle,depth=0) {
  requireTeam(depth<16,'history-depth');
  requireTeam(fields(bundle,['releases']) && Array.isArray(bundle.releases) && bundle.releases.length,'empty-bundle');
  for (const {body} of bundle.releases) {
    validatePolicy(body.policy);
    if (body.merge!==undefined) validateReleases(body.merge,depth+1);
  }
}

export function verifyBundle(bundle,pin) {
  if (!nativeAvailable()) return verifyLegacy(bundle,pin);
  const input={bundle,pin:{id:pin.id,key:pin.key,repo:pin.repo,version:pin.version,head:pin.head}};
  const id=fingerprint(input);
  if (verified?.id!==id) {
    const result=execute('verify-team',input);
    requireTeam(result.protocol===1 && result.verified===true,result.error??'invalid-release');
    validateReleases(bundle);
    verified={id,...result.state};
  }
  return {policy:bundle.releases.at(-1).body.policy,head:verified.head,version:verified.version,
    repo:pin.repo,history:new Set(verified.history)};
}

function verifyLegacy(bundle,pin,depth=0) {
  requireTeam(depth<16,'history-depth');
  const history=new Set();
  requireTeam(fields(bundle,['releases']) && Array.isArray(bundle.releases) && bundle.releases.length,'empty-bundle');
  let policy,first,head=null,version=0;
  for (const row of bundle.releases) {
    const {body,signature} = row;
    requireTeam(fields(row,['body','signature']) && fields(body,['key','policy','previous','merge']) &&
      typeof signature==='string' && typeof body.key==='string','invalid-release');
    const key = keyOf(body.key);
    requireTeam(key.asymmetricKeyType==='ed25519' && verify(null,bytes(body),key,Buffer.from(signature,'base64')),'invalid-signature');
    const next = body.policy;
    validatePolicy(next);
    requireTeam(next.id===pin.id && next.version===++version && body.previous===head,'invalid-history');
    if (body.key!==pin.key) {
      const allowed = policy?.delegates.find(d=>d.key===body.key)?.areas;
      requireTeam(allowed && fingerprint(reserved(policy,allowed))===fingerprint(reserved(next,allowed)),'not-authorized');
    }
    if (body.merge!==undefined) {
      requireTeam(body.key===pin.key && version>1,'not-authorized');
      const side=verifyLegacy(body.merge,{...pin,version:0},depth+1);
      requireTeam(side.version<version && side.history.has(first) && !history.has(side.head),'invalid-merge');
      for(const h of side.history) history.add(h);
    }
    head=fingerprint(body);
    first??=head;
    history.add(head);
    policy=next;
  }
  requireTeam(version>=pin.version,'rollback');
  requireTeam(!pin.version || history.has(pin.head),'forked-history');
  requireTeam(policy.workspaces.some(w=>w.repo===pin.repo && w.path===''),'unknown-repository');
  return {policy,head,version,repo:pin.repo,history};
}

export function extendBundle(bundle,policy,key,pin,merge) {
  const previous=bundle ? verifyBundle(bundle,pin).head : null;
  const body={previous,policy:structuredClone(policy),key:publicId(key)};
  if(merge) body.merge=structuredClone(merge);
  const result={releases:[...(bundle?.releases??[]),{body,signature:sign(null,bytes(body),key).toString('base64')}]};
  verifyBundle(result,pin);
  return result;
}

export function teamPin(root) {
  const name=pinFile(root);
  for (const p of [path.dirname(pinRoot()),pinRoot()]) {
    const stat=fs.lstatSync(p,{throwIfNoEntry:false});
    if (!stat) return;
    requireTeam(stat.isDirectory(),'invalid-trust-directory');
  }
  if (!fs.lstatSync(name,{throwIfNoEntry:false})) return;
  requireTeam(!inside(fs.realpathSync.native(root),fs.realpathSync.native(pinRoot())),'unsafe-trust-directory');
  const pin=JSON.parse(readTrusted(pinRoot(),path.basename(name)));
  requireTeam(id(pin.id)&&id(pin.repo)&&hash(pin.head)&&Number.isSafeInteger(pin.version)&&pin.version>0,'invalid-pin');
  return pin;
}

export function localBundle(cfg) {
  const raw=readLocal(cfg.root,cfg.layout==='wrapped'?'.siloroot/'+teamFile:teamFile);
  return raw===null ? null : JSON.parse(raw);
}

export function localTeam(cfg) {
  const pin=teamPin(cfg.root);
  const bundle=localBundle(cfg);
  if (!pin && !bundle) return;
  requireTeam(pin,'untrusted-team');
  requireTeam(bundle,'missing-team');
  const state=verifyBundle(bundle,pin);
  requireTeam(state.head===pin.head,'pending-release');
  return state;
}

function atomic(file,text) {
  const tmp=file+'.'+randomUUID();
  fs.writeFileSync(tmp,text,{flag:'wx',mode:0o600});
  try { fs.renameSync(tmp,file); }
  finally { if(fs.existsSync(tmp)) fs.unlinkSync(tmp); }
}

// 별도 터미널에서 검토한 키와 내용만 고정한다.
export function installTeam(cfg,bundle,identity,expected,{source='import'}={}) {
  const prior=teamPin(cfg.root);
  const pin=prior??{...identity,version:0};
  requireTeam(id(pin.repo)&&id(pin.id)&&pin.key && (!prior || !identity ||
    (identity.key===pin.key && identity.repo===pin.repo && identity.id===pin.id)),'pin-mismatch');
  const {head,version}=verifyBundle(bundle,pin);
  requireTeam(expected===fingerprint([pin.id,pin.key,pin.repo,head]),'review-changed');
  requireTeam(!inside(fs.realpathSync.native(cfg.root),pinRoot()),'unsafe-trust-directory');
  fs.mkdirSync(pinRoot(),{recursive:true,mode:0o700});
  requireTeam(fs.lstatSync(pinRoot()).isDirectory() && fs.lstatSync(path.join(cfg.docsRoot,'shared')).isDirectory());
  requireTeam(!fs.lstatSync(cfg.docsRoot).isSymbolicLink());
  const text=JSON.stringify(bundle,null,2)+'\n';
  requireTeam(Buffer.byteLength(text)<=2*1024*1024,'bundle-size');
  const lock=pinFile(cfg.root)+'.lock';
  fs.writeFileSync(lock,'',{flag:'wx',mode:0o600});
  try {
    requireTeam(fingerprint(teamPin(cfg.root)??null)===fingerprint(prior??null),'stale-pin');
    if(source==='workspace'){
      // Pin only what the user reviewed. Joining never rewrites a checkout.
      requireTeam(fingerprint(localBundle(cfg)??null)===fingerprint(bundle),'review-changed');
    }else if(source==='new'){
      requireTeam(!prior,'already-enrolled');
      fs.writeFileSync(file(cfg),text,{flag:'wx',mode:0o600});
    }else{
      requireTeam(source==='import','invalid-source');
      atomic(file(cfg),text);
    }
    // 같은 묶음을 다시 설치해도 마지막 승인 시각을 새로 만들지 않는다.
    const approvedAt=prior?.head===head ? prior.approvedAt : Date.now();
    atomic(pinFile(cfg.root),JSON.stringify({...pin,version,head,approvedAt}));
  } finally { fs.unlinkSync(lock); }
  return {version,head};
}

export function signRelease(cfg,bundle,policy,pin,password,merge) {
  const key=createPrivateKey({key:readTrusted(approvalDir(cfg.root),'private.pem'),passphrase:password});
  requireTeam(publicId(key)===publicId(readTrusted(approvalDir(cfg.root),'public.pem')),'signer-mismatch');
  return extendBundle(bundle,policy,key,pin,merge);
}
