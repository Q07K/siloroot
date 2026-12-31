// 승인자 쪽에서만 실행한다. 훅의 일반 쓰기 권한을 열지 않고 검토한 바이트를 직접 반영한다.
import fs from 'node:fs';
import path from 'node:path';
import { createPrivateKey, createPublicKey, generateKeyPairSync, randomUUID, sign } from 'node:crypto';
import { digest, parseFrontmatter } from './documents.mjs';
import { validPath, ruleFolder } from './rule-path.mjs';
import { snapshot } from './decision-guard.mjs';
import { approvedState, approvalDir, authorityRoot, fingerprint, inside, projectId, readTrusted,
  registered, sameRules, signedBytes } from './decision-approval.mjs';

const exclusive = {flag:'wx',mode:0o600};
const canonical = text => text.replace(/^\uFEFF/,'').replace(/\r\n/g,'\n');
const roles = {...ruleFolder,design:'shared/design'};
const confirmation = record => 'APPROVE '+fingerprint(record).slice(0,16);

function checkProject(cfg) {
  if (!cfg || cfg.mode !== 'project' || cfg.schema < 3 ||
      inside(fs.realpathSync.native(cfg.root),authorityRoot())) throw Error('신뢰 폴더와 분리된 프로젝트만 지원합니다.');
}

function readFile(root,rel) {
  if (!validPath(rel) || !/\.(md|markdown)$/i.test(rel) ||
      rel.split('/').some(s=>/[. ]$|[\x00-\x1f]/.test(s))) throw Error('잘못된 문서 경로');
  let file = root;
  for (const part of rel.split('/')) {
    file = path.join(file,part);
    if (fs.lstatSync(file).isSymbolicLink()) throw Error('링크 문서는 승인할 수 없습니다.');
  }
  const st = fs.lstatSync(file);
  if (!st.isFile() || st.nlink !== 1 || st.size > 2*1024*1024 ||
      !inside(fs.realpathSync.native(root),fs.realpathSync.native(file))) throw Error('일반 문서 파일만 지원합니다.');
  const bytes = fs.readFileSync(file);
  const text = new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(bytes);
  if (text.includes('\0')) throw Error('잘못된 문서');
  return {text,mode:st.mode & 0o777};
}

function seal(key,proposal) {
  const record = {...proposal,approvedAt:Date.now()};
  return JSON.stringify({record,signature:sign(null,signedBytes(record),key).toString('base64')});
}

export async function enrollment(cfg) {
  checkProject(cfg);
  if (registered(cfg.root)) throw Error('이미 등록된 기준은 덮어쓸 수 없습니다.');
  const {rules,config} = await snapshot(cfg);
  const record = {project:projectId(cfg.root),revision:0,previous:null,schema:cfg.schema,layout:cfg.layout,rules,config};
  return {record,confirmation:confirmation(record)};
}

export async function enroll(cfg,answer,password) {
  const {record,confirmation:expected} = await enrollment(cfg);
  if (answer !== expected || !Buffer.isBuffer(password) || password.length < 12) throw Error('최초 등록 확인 실패');
  const {publicKey,privateKey} = generateKeyPairSync('ed25519');
  const pem = privateKey.export({type:'pkcs8',format:'pem',cipher:'aes-256-cbc',passphrase:password});
  const dir = approvalDir(cfg.root);
  fs.mkdirSync(authorityRoot(),{recursive:true,mode:0o700});
  if (registered(cfg.root) || inside(fs.realpathSync.native(cfg.root),fs.realpathSync.native(authorityRoot())))
    throw Error('잘못된 승인 위치');
  const temp = fs.mkdtempSync(path.join(authorityRoot(),'.init-'));
  try {
    fs.writeFileSync(path.join(temp,'public.pem'),publicKey.export({type:'spki',format:'pem'}),exclusive);
    fs.writeFileSync(path.join(temp,'private.pem'),pem,exclusive);
    fs.writeFileSync(path.join(temp,'0.json'),seal(privateKey,record),exclusive);
    fs.renameSync(temp,dir);
  } catch (error) {
    for (const name of ['public.pem','private.pem','0.json']) fs.rmSync(path.join(temp,name),{force:true});
    fs.rmdirSync(temp);
    throw error;
  }
  return {registered:true,documents:Object.keys(record.rules).length};
}

// 초안은 보호 문서와 별개인 프로젝트 상대 경로다. 입력 파일 이름을 승인 대상으로 쓰지 않는다.
export async function reviewChange(cfg,target,draft) {
  checkProject(cfg);
  const state = approvedState(cfg);
  if (!state || !Object.hasOwn(state.rules,target)) throw Error('등록한 확정 문서를 선택하세요.');
  if (!sameRules(state,await snapshot(cfg))) throw Error('이미 변경된 기준이 있습니다. 원래 기준을 먼저 확인하세요.');
  const doc = path.relative(cfg.root,path.join(cfg.docsRoot,target)).split(path.sep).join('/');
  const original = readFile(cfg.root,doc);
  const proposed = readFile(cfg.root,draft);
  const before = digest(canonical(original.text)), after = digest(canonical(proposed.text));
  if (before !== state.rules[target] || before === after) throw Error('기존 기준 불일치 또는 변경 없음');
  const old = parseFrontmatter(canonical(original.text)), next = parseFrontmatter(canonical(proposed.text));
  if (!Object.hasOwn(roles,old.type) || !target.startsWith(roles[old.type]+'/') ||
      old.type !== next.type || old.status !== next.status) throw Error('종류와 확정 상태를 유지해야 합니다.');
  const record = {project:projectId(cfg.root),revision:state.revision+1,previous:state.head,
    target,before,after,originalBytes:digest(original.text),proposedBytes:digest(proposed.text)};
  return {record,confirmation:confirmation(record),original:original.text,proposed:proposed.text,mode:original.mode};
}

export async function approve(cfg,target,draft,answer,password) {
  const dir = approvalDir(cfg.root);
  if (!registered(cfg.root) || !Buffer.isBuffer(password) || !password.length) throw Error('승인 키가 필요합니다.');
  const privateKey = createPrivateKey({key:readTrusted(dir,'private.pem'),passphrase:password});
  const publicPem = createPublicKey(privateKey).export({type:'spki',format:'pem'});
  if (publicPem !== readTrusted(dir,'public.pem')) throw Error('승인 키 불일치');
  // 비밀번호를 입력하는 동안 바뀐 원본, 초안, 다른 승인과 검사 설정도 다시 검사한다.
  const {record,confirmation:expected,proposed,mode} = await reviewChange(cfg,target,draft);
  if (answer !== expected) throw Error('검토한 내용과 다릅니다.');
  const file = path.join(cfg.docsRoot,target);
  const tmp = path.join(path.dirname(file),'.siloroot-'+randomUUID()+'.tmp');
  const receipt = path.join(dir,record.revision+'.json');
  const signed = seal(privateKey,record);
  fs.writeFileSync(tmp,proposed,{flag:'wx',mode});
  try {
    // 동일한 직전 기준에 대해 두 승인이 경합하면 하나만 자리를 얻는다.
    fs.writeFileSync(receipt,signed,exclusive);
    try {
      const rel = path.relative(cfg.root,file).split(path.sep).join('/');
      if (digest(readFile(cfg.root,rel).text) !== record.originalBytes ||
          digest(readFile(cfg.root,draft).text) !== record.proposedBytes ||
          digest(fs.readFileSync(tmp)) !== record.proposedBytes) throw Error('검토 후 변경됨');
      fs.renameSync(tmp,file);
    } catch (error) {
      fs.unlinkSync(receipt);
      throw error;
    }
  } finally {
    if (fs.existsSync(tmp)) fs.unlinkSync(tmp);
  }
  return {approved:true,target,revision:record.revision,before:record.before,after:record.after};
}
