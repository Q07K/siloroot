import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { makeProject, write } from './fixtures.mjs';
import { loadConfig, writeConfig } from '../lib/config.mjs';
import { createSearch } from '../lib/search.mjs';
import { answerPayload } from '../lib/search-answer.mjs';

const engine = createSearch();
function rule(id, title, body, status = '확정') {
  return {path:'shared/' + id + '.md', title, text:'# ' + title + '\n' + body,
    fm:{type:'decision', status}, refs:[]};
}
const query = '동문 보관소';
const request = {query, question: query + '의 현재 보관 온도는?', proof:true, answer:true,
  compact:true, related:0, focused:true, limit:5};
const run = (docs, extra, info) => engine.search(docs,{...request,...extra},info);
const correct = rule('z', query, '동문 보관소 안내. 보관 온도는 8도다.');
const other = rule('a', '서문 연구실', '서문 연구실 안내. 보관 온도는 11도다.');

test('이름이 정확한 규칙을 먼저 보이고 다른 대상의 수치만 근거에서 덜어낸다', () => {
  for (const question of [request.question, '현재 동문 보관소 보관 온도는 몇 도야?', '동문 보관소의 보관 온도는?']) {
    const r = run([other,correct],{question});
    assert.equal(r.hits[0].path,correct.path);
    assert.equal(r.warning,undefined);
    assert.deepEqual(r.sources,[[1,2,'동문 보관소 안내. 보관 온도는 8도다.']]);
    assert.equal(answerPayload(r).caution,undefined);
  }
  const r = run([other,correct],{must:['기록에없는필수조건']});
  assert.deepEqual(r.sources,[]);
  assert.equal(r.warning,'insufficient');
});

test('흩어진 단어나 다른 대상의 값은 약한 근거로 표시하고 확인할 원문을 보존한다', () => {
  const d = rule('west',query,'동문 보관소 안내. 바깥 온도가 25도 이상이면 보관 용기를 바꾼다.');
  const r = run([d,other]);
  assert.equal(r.hits[0].path,d.path);
  assert.equal(r.warning,'weak');
  assert.match(answerPayload(r).caution,/추정/);
  assert.ok(r.sources.some(([n,,s]) => n === 1 && s.includes('25도')));
  assert.equal(run([d],{question:query+'의 첫 점검 시각은?'}).warning,'weak');
  assert.equal(run([d],{question:'왜 보관 용기를 바꾸지?'}).warning,undefined);
});

test('빈 근거, 제목만 있는 근거, 일부 검색, 잘린 문장과 충돌 후보를 구별한다', () => {
  assert.equal(run([]).warning,'insufficient');
  assert.equal(run([rule('head',query,'')]).warning,'insufficient');
  assert.equal(run([correct],{}, {partial:true,skipped:2}).warning,'partial');
  const long = rule('long',query,'보관 온도는 8도다. ' + '가'.repeat(1800));
  assert.equal(run([long]).warning,'partial');
  const r = run([correct,rule('c',query,'보관 온도는 3도다.')]);
  assert.equal(r.warning,'conflict');
  assert.deepEqual(r.conflict,[1,2]);
  assert.deepEqual(r.sources.map(s=>s[0]),[1,2]);
  assert.equal(run([correct,rule('old',query,'보관 온도는 3도다.','바뀜')]).warning,undefined);
});

test('짧은 첫 쪽, 직접 지정한 쪽 크기, 판 번호 재요청의 후보가 유실되거나 중복되지 않는다', () => {
  const docs = Array.from({length:8},(_,i)=>rule('d'+i,query+' '+i,'동문 보관소 '+i+' 지점 안내'));
  const opts = {question:query};
  const first = run(docs,opts);
  assert.equal(first.nextOffset,3);
  const next = run(docs,{...opts,offset:first.nextOffset,revision:first.revision});
  const full = run(docs,{...opts,focused:false,limit:10});
  const paths = hits => hits.map(h=>h.path);
  assert.deepEqual(paths(first.hits.concat(next.hits)),paths(full.hits));
  assert.equal(run(docs,{...opts,focused:false}).hits.length,5);
  assert.equal(run(docs,{...opts,revision:first.revision}).hits.length,5);
  assert.equal(run(docs,{question:'이전 결정과 현재 동문 보관소 비교'}).hits.length,5);
  assert.equal(run(docs,opts,{partial:true,skipped:1}).hits.length,5);
});

test('질문을 다르게 표현해도 검색어 전체가 일치하는 후순위 원문은 보존한다', () => {
  const docs = [
    rule('a','평가 안내서','평가 안내서의 규칙은 한 해에 한 번 고친다.'),
    rule('b','시작 전 검토','평가 안내서에 시작 전 모든 항목을 읽도록 적혀 있어도 일부만 확인하고 시작함.'),
  ];
  const r = run(docs,{query:'평가 안내서',question:'규칙을 안내서에 적었는데도 어떤 문제가 있었어?'});
  assert.equal(r.hits[1].path, docs[1].path);
  assert.ok(r.sources.some(([n,,text]) => n === 2 && text.includes('일부만')));
});

test('검색 CLI와 최초 조건을 쓴 재확인 모두 약한 근거와 빈 근거를 전달한다', () => {
  const root = makeProject();
  writeConfig(root,{layout:'wrapped',mode:'project',schema:4,port:4180});
  const cfg = loadConfig(root);
  write(cfg.docsRoot,correct.path,'---\ntype: decision\nstatus: 확정\n---\n'+correct.text);
  const cli = fileURLToPath(new URL('../scripts/search.mjs',import.meta.url));
  const call = (args,input) => JSON.parse(execFileSync(process.execPath,[cli,root,'--scope','shared',...args],{encoding:'utf8',input}));
  const question = query+'의 현재 보관 비용은?';
  const flags = ['--query',query,'--question',question,'--proof','--answer'];
  const r = call(flags);
  assert.equal(r.warning,'weak');
  assert.deepEqual(r,call([...flags,'--no-cache']));
  assert.ok(call([...flags,'--stats']).stats);
  const {items} = call(['--review'],JSON.stringify([
    {id:1,query,original:{query,question}},
    {id:2,query,original:{query,question,must:['절대없는조건']}},
  ]));
  assert.equal(items[0].warning,'weak');
  assert.equal(items[1].warning,'insufficient');
  assert.equal(items[1].empty,true);
});
