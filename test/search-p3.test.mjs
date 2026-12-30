import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createSearch } from '../lib/search.mjs';
import { answerPayload } from '../lib/search-answer.mjs';
import { makeProject, write } from './fixtures.mjs';
import { loadConfig, writeConfig } from '../lib/config.mjs';

const query = '솔잎 센터';
const question = query + '의 야간 정원은?';
function run(bodies, options = {}, info) {
  const docs = bodies.map((body,i) => ({
    path:'shared/' + i + '.md', title:query, fm:{type:'decision',status:'확정'},
    text:'# ' + query + '\n' + body, refs:[],
  }));
  return answerPayload(createSearch().search(docs, {
    query, question, scope:'shared', answer:true, proof:true, focused:true,
    compact:true, related:0, ...options,
  }, info));
}
const mixed = '주간 정원은 12명이고 야간 정원은 7명이다.';

test('한 행의 분리 가능한 조건만 발췌하고 원래 행과 잘림 표시를 보존한다', () => {
  for (const prefix of ['주간 정원은 12명이다. ', '주간 정원은 12명이고 ', '주간 정원은 12명, ']) {
    const body = prefix + '야간  정원은 7명이다.';
    assert.deepEqual(run([body]).sources, [[1,2,'야간  정원은 7명이다.',true]]);
    assert.deepEqual(run([body]).subjects, {1:query});
    assert.deepEqual(run([body], {focused:false}).sources, [[1,2,body]]);
  }
  const body = '갱신 비용은 6천원이며 신규 발급 비용은 무료다.';
  assert.deepEqual(run([body],{question:query+'의 발급 비용은?'}).sources,[[1,2,'신규 발급 비용은 무료다.',true]]);
});

test('영하 부호와 천 단위 쉼표가 포함된 값도 원문 그대로 인용한다', () => {
  for (const [field,body,expected] of [
    ['야간 온도','주간 온도는 1도, 야간 온도는 -12도다.', '야간 온도는 -12도다.'],
    ['운송 비용','운송 비용은 4,500원이다. 포장 비용은 2천원이다.', '운송 비용은 4,500원이다.'],
  ]) assert.deepEqual(run([body],{question:query+'의 '+field+'는?'}).sources, [[1,2,expected,true]]);
});

test('예외·비교·반복 속성·일부 검색·필수 조건은 단일 발췌로 줄이지 않는다', () => {
  for (const body of [
    '야간 정원은 7명이다. 다만 금요일은 5명이다.',
    '야간 정원은 7명이다. 토요일 야간 정원은 5명이다.',
    '야간 정원은 7명이다. 주간 정원은 3~8명이다.',
    '야간 정원은 7명이다. 이전 정원은 5명이다.',
  ]) assert.deepEqual(run([body]).sources, [[1,2,body]]);
  assert.deepEqual(run([mixed], {}, {partial:true,skipped:1}).sources, [[1,2,mixed]]);
  assert.deepEqual(run([mixed], {must:['주간']}).sources, [[1,2,mixed]]);
  assert.deepEqual(run([mixed], {question:query+'의 주간과 야간 정원은?'}).sources, [[1,2,mixed]]);
});

test('한 행에 다른 속성이 있어도 같은 값의 두 표현을 구분하지 않는다', () => {
  const r = run(['대여료는 3천원이다. 보증금은 9천원이다.', '보증금은 9,000원이다.'],
    {question:query+'의 보증금은?'});
  assert.equal(r.conflict,undefined);
  assert.equal(r.caution,undefined);
});

test('충돌 확정 시 두 원문을 남기고 조건·절·예외가 다르면 자동 확정을 피한다', () => {
  const pair = [mixed, '주간 정원은 12명이고 야간 정원은 8명이다.'];
  const r = run(pair);
  assert.match(r.caution,/충돌/);
  assert.deepEqual(r.conflict,[1,2]);
  assert.deepEqual(r.sources.map(s=>s[2]).sort(),pair.sort());
  for (const other of ['휴일 야간 정원은 8명이다.', '## 동절기\n야간 정원은 8명이다.',
    '야간 정원은 8명이다.\n다만 평일에는 7명까지 받는다.']) {
    const alt = run(['야간 정원은 7명이다.',other]);
    assert.equal(alt.caution,undefined);
    assert.ok(alt.sources.length>=2);
  }
  assert.equal(run(pair,{}, {partial:true,skipped:1}).caution,undefined);
});

test('다른 사유의 지급액을 숨기고 물어본 조건에 금액이 있으면 그 구절만 남긴다', () => {
  const opts = {question:query+'는 비가 오면 얼마를 환불해?'};
  const prefix = '행사장 사정으로 취소하면 전액 환불한다. ';
  const missing = prefix+'우천 시에는 연기한다.';
  assert.deepEqual(run([missing],opts).check,[[1,2]]);
  assert.deepEqual(run([missing],opts).sources,[]);
  assert.deepEqual(run([missing],{...opts,focused:false}).sources,[[1,2,missing]]);
  const price = '비가 오면 2만원을 환불한다.';
  assert.deepEqual(run([prefix+price],opts).sources,[[1,2,price,true]]);
  for (const tail of ['비가 오면 동일한 금액을 환불한다.', '비가 오면 환불하지 않는다.', '우천 시 비용은 별도 문의.']) {
    assert.deepEqual(run([prefix+tail],opts).sources,[[1,2,prefix+tail]]);
  }
});

test('CLI 기본 발췌와 명시적 원문 조회는 동일한 파일과 행을 가리킨다', () => {
  const root = makeProject();
  writeConfig(root,{layout:'wrapped',mode:'project',schema:4,port:4180});
  write(loadConfig(root).docsRoot,'shared/a.md','---\ntype: decision\nstatus: 확정\n---\n# '+query+'\n'+mixed);
  const cli = fileURLToPath(new URL('../scripts/search.mjs',import.meta.url));
  const args = ['--query',query,'--question',question,'--proof','--answer'];
  const call = extra => JSON.parse(execFileSync(process.execPath,[cli,root,'--scope','shared',...args,...extra],{encoding:'utf8'}));
  const first = call([]);
  assert.deepEqual(first,call(['--no-cache']));
  assert.deepEqual(first.sources,[[1,6,'야간 정원은 7명이다.',true]]);
  assert.deepEqual(call(['--limit','5']).sources,[[1,6,mixed]]);
});
