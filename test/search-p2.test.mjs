import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createSearch } from '../lib/search.mjs';
import { answerPayload } from '../lib/search-answer.mjs';
import { latestTrail, resetTrail } from '../lib/trail.mjs';
import { makeProject, write } from './fixtures.mjs';
import { loadConfig, writeConfig } from '../lib/config.mjs';

const query = '새길 센터';
const question = query + '의 현재 정비 비용은 얼마야?';
function rule(id, body, title = query, status = '확정') {
  return { path: 'shared/' + id + '.md', title, text: '# ' + title + '\n' + body,
    hash: id, refs: [], fm: { type: 'decision', status } };
}
const run = (docs, extra = {}, info) => createSearch().search(docs, {
  scope: 'shared', query, question, answer: true, proof: true, focused: true,
  compact: true, related: 0, ...extra,
}, info);
const cost = rule('right', '정비 비용은 3천원이다.');
const wrong = rule('wrong', '정비 신청은 온라인이다. 점검 비용은 5천원이다.');

test('대상·속성이 맞지 않으면 첫 전달에 다른 값 대신 원문을 대조할 위치만 남긴다', () => {
  for (const d of [wrong,rule('date','정비 비용은 미정이다. 등록비는 5천원이다.'),
    rule('unit','정비 비용은 5일이다.'),rule('part','재정비 비용은 5천원이다.')]) {
    const r = run([d]);
    const payload = answerPayload(r);
    assert.equal(payload.warning, 'weak');
    assert.deepEqual(payload.check, [[1,2]]);
    assert.deepEqual(payload.sources, []);
    assert.doesNotMatch(JSON.stringify(payload), /5천원|5일/);
    assert.deepEqual(answerPayload(run([d], {focused:false})).sources, r.sources);
  }
  assert.equal(run([wrong], {}, {partial:true,skipped:1}).deferred, undefined);
  assert.equal(run([wrong], {must:['없는문구']}).sources.length, 0);
});

test('정확한 속성이 있는 뒷문서를 복구하고 접근 범위·폐기·주석·코드 경계를 지킨다', () => {
  const docs = Array.from({length:6},(_,i)=>rule('early'+i, '점검 비용은 '+(i+4)+'만원이다.'));
  docs.push({...cost,path:'private/hidden.md'},rule('old','정비 비용은 4천원이다.',query,'바뀜'),
    rule('sample','~~~\n정비 비용은 6천원이다.\n~~~\n<!-- 정비 비용은 8천원이다. -->\n확인 필요'),
    rule('z','등록 비용은 9천원이다.\n정비 비용은 3천원이다.', query + ' 정비 비용'));
  const r = run(docs);
  assert.equal(r.hits[0].path, 'shared/z.md');
  assert.deepEqual(r.sources[0], [1,3,'정비 비용은 3천원이다.']);
  assert.equal(r.warning, undefined);
  assert.ok(!r.hits.some(h => h.path.startsWith('private/')));
  assert.ok(!r.sources.some(row => /(?:4|6|8)천원/.test(row[2])));
  const next = run(docs, {offset:r.nextOffset,revision:r.revision,limit:20});
  assert.deepEqual([...r.hits,...next.hits].map(h=>h.path),
    run(docs, {focused:false,limit:20}).hits.map(h=>h.path));
});

test('같은 값의 재진술과 다른 값의 충돌을 구별하고 비교할 원문을 함께 준다', () => {
  const same = rule('same','정비 비용은 3,000원으로 정한다.');
  assert.equal(run([cost,same]).warning, undefined);
  const other = rule('second','정비 비용은 5천원이다.');
  const r = run([cost,same,other]);
  assert.equal(r.warning,'conflict');
  assert.equal(r.disputed,true);
  assert.match(answerPayload(r).caution,/충돌/);
  assert.deepEqual(r.conflict,[1,2,3]);
  assert.equal(r.sources.length,3);
  assert.equal(run([cost,rule('cond','주말 정비 비용은 4천원이다.')]).disputed, undefined);
  assert.equal(run([cost,rule('bound','정비 비용은 최대 4천원이다.')]).disputed, undefined);
});

test('다른 대상에서 두 규칙이 충돌해도 질문한 대상의 근거 부족을 가리지 않는다', () => {
  const docs = [wrong,rule('a','정비 비용은 1만원이다.', '너울 센터'),
    rule('b','정비 비용은 2만원이다.', '너울 센터')];
  const r = run(docs);
  assert.equal(r.warning, 'weak');
  assert.equal(r.conflict, undefined);
  assert.deepEqual(answerPayload(r).sources, []);
});

test('시간을 풀어 쓴 원문과 조건이 있는 시각 표현을 무조건 가리지 않는다', () => {
  const r = run([rule('meal','휴식은 13시부터 14시까지다.')],{question:query+'의 휴식시간은?'});
  assert.ok(answerPayload(r).sources.some(row=>row[2].includes('13시')));
});

test('금액을 풀어 쓴 문장은 경고와 함께 남기고 다른 항목의 가격은 유보한다', () => {
  const ask = body => answerPayload(run([rule('money',body)],{question:query+'의 사용료는 얼마야?'}));
  const amount = ask('새길 센터 안내. 한 번 빌릴 때마다 2천원을 내야 한다.');
  assert.equal(amount.warning,'weak');
  assert.ok(amount.sources.some(row => row[2].includes('2천원')));
  assert.deepEqual(ask('새길 센터 안내. 분실 배상금은 2천원으로 정한다.').sources,[]);
});

test('단위가 달라도 같은 길이의 시간은 충돌로 보지 않는다', () => {
  const r = run([rule('a','정비 시간은 120분이다.'),rule('b','정비 시간은 2시간이다.')],
    {question:query+'의 정비 시간은?'});
  assert.equal(r.conflict,undefined);
  assert.equal(r.disputed,undefined);
});

test('단위를 묻는 질문에서 일반적인 설명보다 해당 수치가 있는 원문을 고른다', () => {
  const r = run([rule('limit','새길 센터 교육은 반별로 나눈다.\n교육은 최대 14명으로 운영한다.')],
    {question:'교육은 최대 몇 명으로 운영해?'});
  assert.ok(r.sources.some(row=>row[1]===3));
});

test('CLI에서 보류한 본문은 읽음 흔적에 남기지 않고 명시적으로 확인한 행만 남긴다', () => {
  const root = makeProject(), session = 'field-budget';
  writeConfig(root,{layout:'wrapped',mode:'project',schema:4,port:4180});
  const cfg = loadConfig(root);
  write(cfg.docsRoot,wrong.path,'---\ntype: decision\nstatus: 확정\n---\n'+wrong.text);
  const cli = fileURLToPath(new URL('../scripts/search.mjs',import.meta.url));
  const call = args => JSON.parse(execFileSync(process.execPath,[cli,root,'--scope','shared',...args],
    {encoding:'utf8',env:{...process.env,CODEX_THREAD_ID:session}}));
  const flags = ['--query',query,'--question',question,'--proof','--answer'];
  resetTrail(cfg,session);
  const first = call(flags);
  assert.deepEqual(first,call([...flags,'--no-cache']));
  assert.deepEqual(first.check,[[1,6]]);
  assert.deepEqual(latestTrail(cfg).items,[]);
  assert.deepEqual(latestTrail(cfg).matches,first.hits);
  assert.equal(call([...flags,'--limit','5']).sources[0][1],6);
  assert.ok(latestTrail(cfg).items.some(r => r.line === 6));
});
