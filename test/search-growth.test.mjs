import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {makeProject,write} from './fixtures.mjs';
import {loadConfig,writeConfig} from '../lib/config.mjs';
import {auditDocuments} from '../lib/search-trust.mjs';
import {searchWorkspace,createResidentSearch} from '../lib/search-index.mjs';
import {answerPayload} from '../lib/search-answer.mjs';

const dir = 'shared/decisions/';
const query = '강가 센터';
const ask = {query,question:'현재 강가 센터의 정원은?',scope:'shared',proof:true,answer:true,focused:true,related:0};
const old = dir+'capacity-limit.md', fresh = dir+'new.md', id = 'policy_id: center.capacity';
const cli = fileURLToPath(new URL('../scripts/context.mjs',import.meta.url));
function decision(value,meta='',title=query,status='확정') {
  return ['---','type: decision','status: '+status,meta,'---','# '+title,'정원은 '+value+'명이다.'].join('\n');
}
function project() {
  const root=makeProject();
  writeConfig(root,{layout:'wrapped',mode:'project',schema:4,port:4180});
  const cfg=loadConfig(root);
  const put=(name,body)=>write(cfg.docsRoot,name,body);
  const search=async (opts={},cache=true)=>answerPayload((await searchWorkspace(cfg,{...ask,...opts},{cache})).result);
  const audit=()=>auditDocuments(cfg,'shared');
  const policy=(target,input,extra=[])=>JSON.parse(execFileSync(process.execPath,[cli,root,'policy','--scope','shared',
    '--target',target,'--type','decision',...(input ? ['--draft'] : []),...extra],{input,encoding:'utf8'}));
  return {cfg,put,search,audit,policy};
}

test('작성일만 다른 결정 100건은 한 번만 대조하고 경로와 반대 원문을 보존한다',async()=>{
  const {put,search,audit}=project();
  for (let i=0;i<100;i++) put(dir+String(i).padStart(3,'0')+'.md',decision(10,'created: '+(1900+i)+'-01-01'));
  put(dir+'z.md',decision(20));
  const first=await search();
  assert.equal(first.verification.checked,2);
  assert.equal(first.warning,'conflict');
  assert.deepEqual(first.sources.map(s=>s[2]),['정원은 10명이다.','정원은 20명이다.']);
  assert.equal(first.duplicates[0].count,99);
  assert.equal(first.duplicates[0].paths.length,3);
  assert.deepEqual(first,await search({},false));
  const next=await search({offset:first.nextOffset,revision:first.revision,limit:100});
  assert.equal(new Set([...first.hits,...next.hits]).size,101);
  assert.equal(next.sources.length,1);
  assert.equal(next.duplicates[0].paths[0],first.hits[0]);
  const report=await audit();
  assert.equal(report.counts.duplicate,99);
  assert.equal(report.counts.reviewConflict,1);
  assert.equal(report.findings[0].kind,'reviewConflict');
});

test('별도 저장 없이 파일명·초안·저장 후 점검이 같은 결정을 안내한다',async()=>{
  const {cfg,put,policy}=project();
  put(old,decision(10,id));
  const original=path.join(cfg.docsRoot,old);
  const time=fs.statSync(original).mtimeMs;
  const target=dir+'capacity-limit-next.md';
  assert.equal(policy(target).decisionCheck.matches[0].kind,'similarDecision');
  const copy=policy(target,decision(10,id+'\ncreated: 2026-12-31'),['--compact']).tasks[0].decisionCheck;
  assert.deepEqual(copy.matches,[{kind:'duplicate',path:old}]);
  const body=decision(20,id,'신규 명칭');
  const review=policy(target,body).decisionCheck;
  assert.deepEqual(review.matches,[{kind:'reviewConflict',path:old}]);
  assert.equal(fs.existsSync(path.join(cfg.docsRoot,target)),false);
  put(target,body);
  const validation=JSON.parse(execFileSync(process.execPath,[cli,cfg.root,'validate','--scope','shared',
    '--target',target],{encoding:'utf8'}));
  assert.deepEqual(validation.decisionCheck.matches,review.matches);
  assert.equal(fs.readFileSync(original,'utf8'),decision(10,id));
  assert.equal(fs.statSync(original).mtimeMs,time);
});

test('제목이 바뀌어도 정책 식별자를 따라 대조하며 범위 밖 원문은 보충하지 않는다',async()=>{
  const {put,search,audit,policy}=project();
  put(old,decision(10,id));
  put(fresh,decision(20,id,'새 명칭'));
  put('private/hidden.md',decision(77,id,'별도 정책'));
  const r=await search();
  assert.equal(r.warning,'conflict');
  assert.deepEqual(new Set(r.hits),new Set([old,fresh]));
  assert.deepEqual(r,await search({},false));
  assert.equal((await audit()).counts.reviewConflict,1);
  assert.doesNotMatch(JSON.stringify(policy(dir+'third.md',decision(30,id))),/hidden\.md|77명/);
  assert.equal((await search({scope:'workspace'})).hits.includes('private/hidden.md'),false);
});

test('같은 정책의 단일 확정 승계만 현행 검색에 반영하며 이력과 경로를 유지한다',async()=>{
  const {cfg,put,search,audit,policy}=project();
  put(old,decision(10,id));
  const body=decision(20,id+'\nsupersedes: '+old,'새 명칭');
  assert.equal(policy(fresh,body).decisionCheck.supersedes,old);
  put(fresh,body);
  const r=await search({focused:false});
  assert.deepEqual(r.sources.map(row=>row[2]),['정원은 20명이다.']);
  assert.equal(r.hits[0],fresh);
  assert.equal(r.hits[r.superseded[0].source-1],old);
  assert.deepEqual(r,await search({focused:false},false));
  const report=await audit();
  assert.equal(report.counts.superseded,1);
  assert.equal(report.counts.reviewConflict,undefined);
  assert.ok((await search({question:'과거 강가 센터의 정원은?'})).sources.some(row=>row[2].includes('10명')));
  const resident=createResidentSearch(cfg);
  try {
    assert.deepEqual(answerPayload((await resident.search({...ask,focused:false})).result),r);
  } finally {resident.close();}
});

test('잘못된 경로·정책·순환·분기에서는 후보를 지우지 않고 승계 경고를 남긴다',async()=>{
  for (const mode of ['outside','cycle','fork','different','missing']) {
    const {put,search,audit,policy}=project();
    put(old,decision(10,id+(mode==='cycle'?'\nsupersedes: '+fresh:'')));
    const target=mode==='outside'?'private/hidden.md':mode==='missing'?dir+'gone.md':old;
    const body=decision(20,(mode==='different'?'policy_id: other':id)+'\nsupersedes: '+target);
    put(fresh,body);
    if (mode==='fork') put(dir+'other.md',decision(40,id+'\nsupersedes: '+old));
    const report=await audit(), r=await search();
    assert.equal(report.counts.superseded,undefined,mode);
    assert.ok(policy(fresh).decisionCheck.warning,mode);
    assert.doesNotMatch(JSON.stringify(report),/hidden\.md/);
    assert.equal(r.direct,undefined);
    assert.ok(r.hits.includes(old)&&r.hits.includes(fresh),mode);
  }
});

test('식별자가 없는 기존 결정도 제목과 상태로 대조하고 제안·관련 링크로는 대체하지 않는다',async()=>{
  const {put,search,audit,policy}=project();
  put(old,decision(10,'',query+' 기준'));
  const newText=decision(20,'related: ['+old+']',query+' 정책');
  assert.equal(policy(fresh,newText).decisionCheck.matches[0].path,old);
  put(fresh,newText);
  assert.equal((await audit()).counts.reviewConflict,1);
  assert.equal((await search()).warning,'conflict');
  put(fresh,decision(20,'supersedes: '+old,query,'제안'));
  assert.equal((await audit()).counts.superseded,undefined);
  assert.ok((await search()).sources.some(row=>row[2].includes('10명')));
});

test('유효한 승계가 이어지면 마지막 결정만 사용하고 관계 변경 시 색인을 갱신한다',async()=>{
  const {put,search,audit}=project();
  const last=dir+'latest.md';
  put(old,decision(10,id));
  put(fresh,decision(20,id+'\nsupersedes: '+old,'개정'));
  put(last,decision(30,id+'\nsupersedes: '+fresh,'최종'));
  const r=await search({focused:false});
  assert.equal(r.hits[0],last);
  assert.deepEqual(r.sources.map(s=>s[2]),['정원은 30명이다.']);
  assert.equal((await audit()).counts.superseded,2);
  put(last,decision(30,id,'최종'));
  assert.equal((await search()).warning,'conflict');
  assert.equal((await audit()).counts.reviewConflict,1);
});

test('판단에 필요한 속성이 다르면 문장이 같아도 사본으로 합치지 않는다',async()=>{
  const {put,search,audit}=project();
  put(old,decision(10,'audience: general'));
  put(fresh,decision(10,'audience: manager'));
  assert.equal((await search()).duplicates,undefined);
  assert.equal((await audit()).counts.duplicate,undefined);
});

test('답변에서만 사본을 압축하고 원본의 각 행 번호와 파일 경로는 유지한다',async()=>{
  const {cfg,put}=project();
  put(old,decision(10,'created: 2026-10-01'));
  put(fresh,decision(10,'created: 2026-12-01\nrelated: ['+old+']'));
  const {result}=await searchWorkspace(cfg,{...ask,focused:false});
  const payload=answerPayload(result);
  assert.deepEqual(result.sources.map(row=>row[1]),[7,8]);
  assert.equal(payload.sources.length,1);
  assert.deepEqual(payload.duplicates,[{source:1,count:1,paths:[fresh],also:[2]}]);
  assert.deepEqual(payload.hits,[old,fresh]);
});

test('초안의 잘못된 식별자와 누락된 대체 경로를 기록 없이 알린다',()=>{
  const {policy,cfg}=project();
  assert.equal(policy(fresh,decision(10,'policy_id: [a,b]')).decisionCheck.warning,'invalidPolicyId');
  assert.equal(policy(fresh,decision(10,'supersedes: '+old)).decisionCheck.warning,'invalidSupersedes');
  assert.equal(fs.existsSync(path.join(cfg.docsRoot,fresh)),false);
});
