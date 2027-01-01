import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createSearch } from '../lib/search.mjs';
import { answerPayload } from '../lib/search-answer.mjs';
import { makeProject, write } from './fixtures.mjs';
import { loadConfig, writeConfig } from '../lib/config.mjs';

const query = 'CSV 내보내기';
const question = '현재 CSV 내보내기 최대 행 수는?';
const ask = (docs, options = {}, info) => answerPayload(createSearch().search(docs, {
  query, question, scope:'shared', proof:true, answer:true, focused:true, related:0, ...options,
}, info));
function rule(i, value, title = query, status = '확정') {
  const body = typeof value === 'string' ? value : query + ' 최대 행 수는 ' + value + '행이다.';
  const text = ['---','type: decision','status: '+status,'created: 2026-12-'+String(i%28+1).padStart(2,'0'),
    '---','# '+title,body].join('\n');
  return { path:'shared/decisions/'+String(i).padStart(3,'0')+'.md', title, text, fm:{ type:'decision', status }, refs:[] };
}
const copies = (n, at = n) => Array.from({length:n+1}, (_,i) => rule(i,i === at ? 5000 : 3000));
// 사본은 하나로 대조하므로 검사 상한은 서로 다른 원문으로 확인한다.
const distinct = n => copies(n).map((d,i)=>({...d,text:d.text+'\n별도 수량은 '+(i+1)+'개이다.'}));

test('선별 전에 작성일만 다른 1·3·12개와 다른 값의 위치를 바꾸어 대조한다', () => {
  for (const n of [1,3,12]) for (const at of [0,n]) {
    const docs = copies(n,at);
    for (const opts of [{},{focused:false,limit:20}]) {
      const r = ask(docs,opts);
      assert.equal(r.warning,'conflict');
      assert.equal(r.verification.state,'conflict');
      assert.equal(r.direct,undefined);
      assert.equal(r.sources.length,2);
      assert.deepEqual(new Set(r.sources.map(s=>s[2])),new Set(docs.map(d=>d.text.split('\n')[6])));
      for (const [index,line,text] of r.sources)
        assert.equal(docs.find(d=>d.path===r.hits[index-1]).text.split('\n')[line-1],text);
    }
  }
});

test('한 건씩 넘겨도 충돌을 숨기거나 쪽 밖의 번호를 인용하지 않는다', () => {
  const docs = copies(4);
  const paths = [];
  let offset = 0, revision;
  do {
    const r = ask(docs,{limit:1,offset,revision});
    assert.equal(r.warning,'conflict');
    assert.equal(r.conflict,undefined);
    assert.equal(r.direct,undefined);
    paths.push(...r.hits);
    offset = r.nextOffset;
    revision = r.revision;
  } while (offset);
  assert.deepEqual(paths,ask(docs,{focused:false,limit:20}).hits);
  assert.equal(new Set(paths).size,docs.length);
});

test('제목이 달라도 같은 정책을 비교하고 숫자 표기·범위·효력이 다른 기록을 구분한다', () => {
  const a = rule(0,3000,query+' 기준');
  const b = rule(1,5000,query+' 정책');
  assert.equal(ask([a,b]).warning,'conflict');
  const equal = ask([a,rule(1,query+' 최대 행 수는 3,000행이다.')]);
  assert.equal(equal.verification.state,'consistent');
  assert.equal(equal.conflict,undefined);
  for (const other of [rule(1,5000,query,'폐기'),rule(1,5000,query,'바뀜'),
    {...b,path:'private/hidden.md'},rule(1,'관리자 '+query+' 최대 행 수는 5000행이다.'),
    rule(1,'2027년부터 '+query+' 최대 행 수는 5000행이다.')]) {
    const r = ask([rule(0,3000),other]);
    assert.equal(r.conflict,undefined);
    assert.notEqual(r.warning,'conflict');
  }
});

test('기존 단위 환산과 조건을 유지하고 확인 한도를 넘기면 단정하지 않는다', () => {
  const opts = {query:'장비 보관',question:'장비 보관의 대여 시간은?'};
  const docs = Array.from({length:13},(_,i)=>rule(i,'대여 시간은 1시간이다.',opts.query));
  const extra = value => rule(20,'대여 시간은 '+value+'이다.',opts.query);
  assert.equal(ask([...docs,extra('60분')],opts).verification.state,'consistent');
  assert.equal(ask([...docs,extra('61분')],opts).warning,'conflict');
  for (const r of [ask(distinct(100)),ask([docs[0]],opts,{partial:true,skipped:1})]) {
    assert.equal(r.verification.state,'incomplete');
    assert.equal(r.direct,undefined);
    assert.ok(r.warning);
  }
});

test('검색어에 속성을 합치거나 처음 질문을 다시 조회해도 같은 반대 근거를 찾는다', () => {
  const docs = copies(12);
  for (const opts of [{query:query+' 최대 행 수'}, {originalQuery:query},
    {query:query+' 최대 행 수',question:query+' 최대 행 수'}]) {
    const r = ask(docs,opts);
    assert.equal(r.warning,'conflict');
    assert.deepEqual(r.sources.slice(0,2).map(row=>row[2]),[docs[0],docs.at(-1)].map(d=>d.text.split('\n')[6]));
  }
});

test('처음 보는 속성과 단위도 날짜가 아닌 값별로 대표 근거를 고른다', () => {
  const opts = {query:'구름 항구',question:'현재 구름 항구의 접안 기준선은?'};
  const docs = [15,15,15,30,45].map((v,i)=>rule(i,'접안 기준선은 '+v+'미터이다.',opts.query));
  const r = ask(docs,opts);
  assert.equal(r.warning,'conflict');
  assert.equal(new Set(r.sources.map(row=>row[2])).size,3);
  assert.equal(ask(docs.map(d=>({...d,hash:d.text.split('\n').at(-1)})),opts).warning,'conflict');
});

test('조건·유효 시점·본문 해석이 불분명하면 일치나 단일 값으로 확정하지 않는다', () => {
  const opts = {query:'구름 항구',question:'현재 구름 항구의 정원은?'};
  const main = rule(0,'정원은 30명이다.',opts.query);
  for (const text of ['주말 정원은 40명이다.', '2027년부터 정원은 20명이다.', '정원은 미정이다.',
    '정원은 2회이다.', '정원은 20명이다.\n다만 평일에는 10명이다.']) {
    const r = ask([main,rule(1,text,opts.query)],opts);
    assert.equal(r.verification.state,'incomplete',text);
    assert.equal(r.direct,undefined);
    assert.equal(r.conflict,undefined);
  }
  const conditional = ask([rule(2,'주말 정원은 40명이다.',opts.query)],opts);
  assert.equal(conditional.direct,undefined);
  assert.equal(conditional.verification.state,'incomplete');
  const ambiguous = ask([rule(1,3000,'파일 정책'),rule(2,5000,'자료 전송 규약')]);
  assert.equal(ambiguous.verification.state,'incomplete');
  const complex = ask(copies(3).map((d,i)=>({...d,text:d.text+'\n참고 기록 '+i})));
  assert.equal(complex.warning,'incomplete');
  for (const alt of ['내보낼 수 있는 상한은 오천 줄이다.', '허용 한도는 5000행이다.']) {
    const paraphrase = ask([rule(0,3000),rule(1,alt)]);
    assert.equal(paraphrase.verification.state,'incomplete');
    assert.equal(paraphrase.direct,undefined);
  }
});

test('검사 한도와 상태 필터가 답변 범위를 넘어가지 않는다', () => {
  const docs = distinct(100);
  const limited = ask(docs);
  assert.equal(limited.verification.limited,true);
  assert.ok(limited.verification.checked < docs.length);
  assert.equal(limited.warning,'incomplete');
  assert.match(limited.caution,/단정 금지/);
  const large = {...docs.at(-1),text:docs.at(-1).text+'\n'+'x'.repeat(270000)};
  assert.equal(ask([docs[0],large]).verification.limited,true);
  const local = ask([docs[0],{...docs.at(-1),path:'private/hidden.md'}]);
  assert.equal(local.verification.checked,1);
  assert.doesNotMatch(JSON.stringify(local),/hidden|5000행/);
});

test('실제 CLI의 색인과 무캐시 검색 모두 전달 제한보다 뒤의 반대 근거를 보존한다', () => {
  const root = makeProject();
  writeConfig(root,{layout:'wrapped',mode:'project',schema:4,port:4180});
  const cfg = loadConfig(root);
  for (const doc of copies(12)) write(cfg.docsRoot,doc.path,doc.text);
  const cli = fileURLToPath(new URL('../scripts/search.mjs',import.meta.url));
  const run = (...args) => JSON.parse(execFileSync(process.execPath,[cli,root,'--scope','shared',
    '--query',query,'--question',question,'--answer','--proof',...args],{encoding:'utf8'}));
  const first = run();
  assert.equal(first.warning,'conflict');
  assert.deepEqual(first,run('--no-cache'));
  assert.deepEqual(first.sources,run('--limit','10').sources);
  const input = JSON.stringify([{id:1,query,original:{query,question}}]);
  const review = JSON.parse(execFileSync(process.execPath,[cli,root,'--scope','shared','--review'],
    {encoding:'utf8',input})).items[0];
  assert.deepEqual(review.verification,first.verification);
  assert.deepEqual(review.conflict,first.conflict.map(n=>first.hits[n-1]));
});
