// 신뢰 기준은 호스트 계정의 보호 폴더에 둔다. 프로젝트 설정, 훅 입력, 환경 변수로
// 승인 키를 지정하지 않는다. 플러그인 코드와 이 폴더는 에이전트 쓰기 범위 밖에 있어야 한다.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createPublicKey, verify } from 'node:crypto';
import { digest } from './documents.mjs';
import { execute, nativeAvailable } from './native.mjs';

export const fingerprint = value => digest(JSON.stringify(value));
export const signedBytes = record => Buffer.from('SiloRoot decision approval v1\n'+JSON.stringify(record));
export const authorityRoot = () => path.join(os.userInfo().homedir,'.siloroot','decision-approvals');
export const projectId = root => {
  const real = fs.realpathSync.native(root);
  return digest(process.platform === 'win32' ? real.toLowerCase() : real);
};
export const approvalDir = root => path.join(authorityRoot(),projectId(root));

export function inside(root, file) {
  const rel = path.relative(root,file);
  return !path.isAbsolute(rel) && rel !== '..' && !rel.startsWith('..'+path.sep);
}

export function registered(root) {
  const dir = approvalDir(root);
  for (const p of [path.dirname(authorityRoot()),authorityRoot(),dir]) {
    const stat = fs.lstatSync(p,{throwIfNoEntry:false});
    if (!stat) return false;
    if (!stat.isDirectory()) throw Error('잘못된 승인 저장소');
  }
  if (inside(fs.realpathSync.native(root),fs.realpathSync.native(dir))) throw Error('프로젝트 내부 승인 저장소');
  return true;
}

export function readTrusted(dir,name) {
  const file = path.join(dir,name);
  const stat = fs.lstatSync(file);
  if (!stat.isFile() || stat.nlink !== 1 || stat.size > 16*1024*1024) throw Error('잘못된 승인 파일');
  return fs.readFileSync(file,'utf8');
}

// 승인마다 하나의 경로와 전후 지문만 연결한다. 세션의 체크섬은 승인 증거가 아니다.
export function approvedState(cfg) {
  if (!registered(cfg.root)) return;
  const dir = approvalDir(cfg.root);
  const key = createPublicKey(readTrusted(dir,'public.pem'));
  if (key.asymmetricKeyType !== 'ed25519') throw Error('잘못된 공개 키');
  const project = projectId(cfg.root);
  const count = fs.readdirSync(dir).filter(name=>/^\d+\.json$/.test(name)).length;
  if (!count) throw Error('최초 승인 기준 누락');
  if (nativeAvailable()) {
    const receipts=Array.from({length:count},(_,i)=>JSON.parse(readTrusted(dir,i+'.json')));
    const result=execute('verify-project',{project,mode:cfg.mode,schema:cfg.schema,layout:cfg.layout,
      key:key.export({type:'spki',format:'der'}).toString('base64'),receipts});
    if (result.protocol!==1 || result.verified!==true) throw Error('승인 기록 검증 실패');
    return {...result.state,updated:new Map(Object.entries(result.state.updated))};
  }
  let state;
  for (let i=0;i<count;i++) {
    const {record,signature} = JSON.parse(readTrusted(dir,i+'.json'));
    if (!verify(null,signedBytes(record),key,Buffer.from(signature,'base64')) ||
        record.project !== project || record.revision !== i ||
        record.previous !== (state?.head ?? null)) throw Error('승인 기록 검증 실패');
    if (!i) {
      if (record.schema !== cfg.schema || record.layout !== cfg.layout || cfg.mode !== 'project')
        throw Error('승인한 작업 공간과 다름');
      state = {rules:{...record.rules},config:record.config,updated:new Map()};
    } else {
      if (!Object.hasOwn(state.rules,record.target) || state.rules[record.target] !== record.before)
        throw Error('승인 전 기준 불일치');
      state.rules[record.target] = record.after;
      state.updated.set(record.target,record.approvedAt);
    }
    state.head = fingerprint(record);
    state.revision = i;
  }
  return state;
}

export function sameRules(a,b) {
  return a.config === b.config && Object.keys(a.rules).length === Object.keys(b.rules).length &&
    Object.entries(a.rules).every(([p,v])=>b.rules[p] === v);
}

// 문서가 재승인되면 이전 원본의 행 번호만 무효화한다. 다른 문서와 구현 검사는 그대로 비교한다.
export function policyBase(session,authority,current=session) {
  if (!authority) return session;
  const rows = session.evidence.rows.filter(r=>session.rules[r.rule]===authority.rules[r.rule]);
  return {...session,rules:authority.rules,config:authority.config,checks:current.checks,
    evidence:{...session.evidence,rows}};
}
