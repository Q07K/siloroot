import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { loadConfig, writeConfig } from '../lib/config.mjs';
import { parseFrontmatter, titleOf } from '../lib/documents.mjs';
import { createSearch } from '../lib/search.mjs';
import { answerPayload } from '../lib/search-answer.mjs';
import { searchWorkspace, createResidentSearch } from '../lib/search-index.mjs';
import { review } from '../lib/search-review.mjs';
import { sharedOutput } from '../lib/share-check.mjs';
import { makeProject, write } from './fixtures.mjs';
import { workflowTask } from './fixtures/search-workflow.mjs';

const query = '주문 재고 선점 해제';
const question = '현재 확정된 주문 재고 선점 해제 기준은?';
const original = {query, question};
const request = { ...original, scope:'shared', answer:true, proof:true, focused:true, compact:true, related:0 };
const file = 'shared/decisions/allocation.md';
const files = workflowTask('policy').files;
const text = files['.siloroot/' + file];
function project() {
  const root = makeProject();
  writeConfig(root, { layout:'wrapped', schema:4, mode:'project', port:4180 });
  for (const [path, body] of Object.entries(files)) write(root, path, body);
  return loadConfig(root);
}
function doc(body = text, path = file) {
  const fm = parseFrontmatter(body);
  return {path, text:body, fm, title:titleOf(body,path,fm), refs:[]};
}
const ask = (docs, options = {}, info) => answerPayload(createSearch().search(docs, {...request,...options},info));

test('첫 응답에서 확정 행과 온전한 본문 범위를 알리고 명시적인 원문 조회는 유지한다', () => {
  const cfg = project();
  const cli = fileURLToPath(new URL('../scripts/search.mjs', import.meta.url));
  const run = (...args) => JSON.parse(execFileSync(process.execPath,[cli,cfg.root,'--scope','shared',...args],
    {encoding:'utf8',env:{...process.env,CODEX_THREAD_ID:'coverage-test',SILOROOT_PROMPT_AT:''}}));
  const r = run('--query',query,'--question',question,'--proof','--answer');
  assert.equal(r.hits[r.coverage.source-1],file);
  assert.equal(r.coverage.title,'주문 재고 선점 해제 기준');
  assert.equal(r.coverage.statusLine,3);
  assert.deepEqual(r.coverage.body,[9,11]);
  assert.match(r.coverage.reuse,/본문 전체/);
  assert.equal(r.direct,undefined);
  const opened = run('--open',file);
  assert.equal(opened.text,text);
  const lines = opened.text.split('\n');
  assert.equal(lines[r.coverage.statusLine-1],'status: 확정');
  assert.deepEqual(r.sources, [9,10,11].map(n=>[1,n,lines[n-1]]));

  const context = fileURLToPath(new URL('../scripts/context.mjs', import.meta.url));
  execFileSync(process.execPath,[context,cfg.root,'policy','--scope','shared','--target','src/stock.mjs','--watch'],
    {env:{...process.env,CODEX_THREAD_ID:'coverage-test'}});
  write(cfg.docsRoot,'shared/conventions/project.md','---\ntype: convention\nstatus: 사용 중\n---\n# 코드 규칙\n수정 후 검사한다.');
  const pending = run('--query',query,'--question',question,'--proof','--answer');
  assert.equal(pending.policyUpdate.status,'changed');
  assert.equal(pending.coverage,undefined);
  assert.deepEqual(pending.sources,r.sources);
});

test('원문과 다른 발췌, 별도 절, 경쟁 결정, 불완전한 범위에는 재사용 표시가 없다', () => {
  assert.ok(ask([doc()]).coverage);
  for (const tail of ['\n## 다른 조건\n휴일에는 보류한다.', '\n<!-- 별도 제약 -->', '\n추가 조건'.repeat(8)])
    assert.equal(ask([doc(text+tail)]).coverage,undefined);
  assert.equal(ask([doc(text.replace('status: 확정','status: 제안'))]).coverage,undefined);
  assert.equal(ask([doc(text.replace('status: 확정','status : 제안\nstatus: 확정'))]).coverage,undefined);
  assert.equal(ask([doc(text.replace('status: 확정','status: 확정\naudience: 외부'))]).coverage,undefined);
  assert.equal(ask([doc(text.replace('결제 대기','가'.repeat(1100)+'결제 대기'))]).coverage,undefined);
  assert.equal(ask([doc()], {}, {partial:true,skipped:1}).coverage,undefined);
  assert.equal(ask([doc()], {must:['누락된 대상']}).coverage,undefined);
  const peer = doc(text.replace('45분','50분'),'shared/decisions/peer.md');
  assert.equal(ask([doc(),peer],{limit:1}).coverage,undefined);
  assert.equal(sharedOutput({...ask([doc()]),redacted:true}).coverage,undefined);
  assert.equal(sharedOutput({...ask([doc()]),sources:[[1,9,'private/notes/example.md']]}).coverage,undefined);
});

test('다른 분야, 행 이동, 무캐시·저장 색인·상주 검색에서도 실제 본문 행만 표시한다', async t => {
  const cfg = project();
  const body = '---\ntype: decision\ncreated: 2026-01-01\nstatus: 확정\n---\n# 연구 장비 반출 정책\n외부 기관은 이틀 전에 신청한다.\n책임자가 서명한 뒤 전달한다.\n';
  write(cfg.docsRoot, 'shared/decisions/lab.md',body);
  const options = {...request,query:'연구 장비 반출',question:'현행 연구 장비 반출 정책은?'};
  const resident = createResidentSearch(cfg);
  t.after(()=>resident.close());
  for (const read of [()=>searchWorkspace(cfg,options,{cache:false}),()=>searchWorkspace(cfg,options),()=>resident.search(options)]) {
    const answer = answerPayload((await read()).result);
    assert.deepEqual(answer.coverage.body,[7,8]);
    assert.equal(answer.coverage.statusLine,4);
    assert.equal(answer.hits[0],'shared/decisions/lab.md');
  }
});

test('재검색이 본문 전체를 대조하면 추가로 열지 않고, 변경된 행만 보내며 명시한 열기는 실행한다', async t => {
  const cfg = project();
  const known = [9,10,11].map(n=>[file,n,text.split('\n')[n-1]]);
  let input;
  t.mock.method(process.stdin, Symbol.asyncIterator, async function*(){yield Buffer.from(JSON.stringify(input))});
  const open = t.mock.fn(async () => ({doc:file, lines:text.split('\n'), title:doc().title}));
  input = [{id:1,query,original,known}];
  const same = await review(cfg,'shared',open);
  assert.equal(open.mock.callCount(),0);
  assert.deepEqual(same.result.items[0].known,[9,10,11]);
  assert.deepEqual(same.result.items[0].rows,[]);
  assert.equal(same.trail.filter(e=>e.kind==='read').length,0);
  write(cfg.docsRoot,file,text.replace('45분','46분'));
  const changed = await review(cfg,'shared',open);
  assert.equal(open.mock.callCount(),0);
  assert.deepEqual(changed.result.items[0].known,[9,11]);
  assert.match(changed.result.items[0].rows[0][1],/46분/);
  assert.deepEqual(changed.trail.filter(e=>e.kind==='read').map(e=>e.line),[10]);
  input = [{id:2,open:file,line:10,original,known}];
  await review(cfg,'shared',open);
  assert.equal(open.mock.callCount(),1);

  // 본문에 다른 절이 생기면, 기존 세 행을 알고 있어도 재확인은 생략할 수 없다.
  const longer = text+'\n## 추가 조건\n공휴일은 보류한다.';
  write(cfg.docsRoot,file,longer);
  input = [{id:3,query,original,known}];
  const fallback = t.mock.fn(async () => ({doc:file,lines:longer.split('\n'),title:doc().title}));
  await review(cfg,'shared',fallback);
  assert.equal(fallback.mock.callCount(),1);
});
