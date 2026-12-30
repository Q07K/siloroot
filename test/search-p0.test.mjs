import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createSearch } from '../lib/search.mjs';
import { makeProject, write } from './fixtures.mjs';
import { loadConfig, writeConfig } from '../lib/config.mjs';

const query = '배치 간격';
const request = { query, question:'지금 배치 간격은?', proof:true, answer:true, related:0, focused:true };
function doc(id, status, minutes, type = 'decision', title = query) {
  const text = '# ' + title + '\n배치 간격은 ' + minutes + '분으로 둔다.';
  return { path:'shared/' + id + '.md', title, text, hash:status + text, fm:{ type, status }, refs:[] };
}
const find = (docs, extra = {}) => createSearch().search(docs, { ...request, ...extra });
const live = doc('z', '확정', 30);
const old = doc('a', '바뀜', 90);

test('바뀐 결정에서 연결한 현행 후보는 영역과 역참조를 확인하고 근거와 구분한다', () => {
  const target = { ...live, title: '작업 주기', text: '# 작업 주기\n4시간마다 실행', refs: [[old.path]] };
  const source = { ...old, refs: [[target.path], ['private/x.md']] };
  const hidden = { ...target, path: 'private/x.md' };
  const r = find([source, target, hidden], { scope: 'shared' });
  assert.deepEqual(r.linkedDecisions, [target.path]);
  assert.deepEqual(r.sources, []);
  assert.equal(find([source, { ...target, refs: [] }]).linkedDecisions, undefined);
  assert.equal(find([source, target], { expand: false }).linkedDecisions, undefined);
  assert.equal(find([source, target], { must: ['90분'] }).linkedDecisions, undefined);
});

test('현행 질문의 표현, 바뀐 문서 수, 페이지 순서에 상관없이 구버전은 근거로 쓰지 않는다', () => {
  const docs = [live, ...Array.from({length:40}, (_,i)=>doc('a'+i,'바뀜',i+1))];
  for (const phrase of ['현재','지금','요즘','최신','현행 규칙']) {
    const r = find(docs, {question:phrase + ' 배치 간격은?'});
    assert.equal(r.hits[0].path,live.path);
    assert.deepEqual(r.sources,[[1,2,'배치 간격은 30분으로 둔다.']]);
    assert.deepEqual(find(docs, {offset:r.nextOffset,revision:r.revision}).sources,[]);
  }
  assert.deepEqual(find([old]).sources,[]);
  assert.deepEqual(find([doc('b','제안',15)]).sources,[]);
  assert.deepEqual(find([old,live],{question:'바뀜 상태의 문서를 제외하고 배치 간격은?'}).hits.map(h=>h.path),[live.path]);
  assert.equal(find([old,live],{question:'이전 규칙과 현재 값을 비교해 줘'}).sources.length,2);
  assert.equal(find([old,live],{statuses:['바뀜']}).sources[0][2],'배치 간격은 90분으로 둔다.');
});

test('같은 제목의 다른 확정 근거를 함께 표시하고 동일 근거와 다른 주제는 구분한다', () => {
  const other = doc('b','확정',45);
  assert.deepEqual(find([live,other]).conflict,[1,2]);
  assert.equal(find([live,doc('b','확정',30)]).conflict,undefined);
  assert.equal(find([live,doc('b','확정',45,'decision','주말 배치 간격')]).conflict,undefined);
  assert.equal(find([live,old]).conflict,undefined);
  assert.equal(find([live,{...other,path:'private/b.md'}],{scope:'shared'}).conflict,undefined);
});

test('중복 사본과 반복 기록을 뒤로 보내되 페이지를 합치면 모든 경로가 남는다', () => {
  const repeated = Array.from({length:8},(_,i)=>doc('a'+i,'사용 중',i,'source','처리 일지'));
  const copy = doc('b','확정',30);
  const docs = [...repeated,copy,live,doc('c','확정',10,'decision','야간 배치 간격')];
  const run = opts => createSearch().search(docs,{query,...opts});
  const first = run({limit:2}), second = run({limit:100,offset:first.nextOffset,revision:first.revision});
  assert.deepEqual(first.hits.map(h=>h.path),[copy.path,'shared/c.md']);
  const all = first.hits.concat(second.hits).map(h=>h.path);
  assert.deepEqual(all,run({limit:100}).hits.map(h=>h.path));
  assert.equal(new Set(all).size,docs.length);
  assert.equal(run({types:['source']}).total,8);
  assert.equal(run({query:'처리 일지'}).hits[0].type,'source');
});

test('과거 기록만 반복 일치해도 검색어를 줄여 제목을 찾고 정확한 구절 검색은 유지한다', () => {
  const docs = Array.from({length:10},(_,i)=>({...doc('a'+i,'보관',i,'source','보고서 '+i),
    text:'# 보고서 '+i+'\n## 배치 간격을 찾아줘'}));
  const run = extra => createSearch().search([...docs,live],{query:'배치 간격을 찾아줘', ...extra});
  assert.equal(run().hits[0].path,live.path);
  assert.equal(run({match:'phrase'}).total,10);
  assert.equal(run({statuses:['보관']}).total,10);
});

test('CLI는 상태와 충돌 후보를 전달하며 재검색과 직접 재확인도 같은 상태 기준을 쓴다', () => {
  const root = makeProject();
  writeConfig(root,{layout:'wrapped',mode:'project',schema:4,port:4180});
  const cfg = loadConfig(root);
  for (const d of [live,old,doc('b','확정',45)]) {
    write(cfg.docsRoot,d.path,'---\ntype: decision\nstatus: '+d.fm.status+'\n---\n'+d.text);
  }
  const cli = fileURLToPath(new URL('../scripts/search.mjs',import.meta.url));
  const run = (args,input) => JSON.parse(execFileSync(process.execPath,[cli,root,'--scope','shared',...args],{encoding:'utf8',input}));
  const original = {query,question:request.question};
  const args = ['--query',query,'--proof','--answer','--question',request.question];
  const r = run(args);
  assert.deepEqual(r,run([...args,'--no-cache']));
  assert.deepEqual(r.statuses,['확정','확정','바뀜']);
  assert.deepEqual(r.conflict,[1,2]);
  const review = run(['--review'],JSON.stringify([{id:1,query,original},{id:2,open:old.path,line:6,original}]));
  assert.deepEqual(review.items[0].conflict,r.hits.slice(0,2));
  assert.equal(review.items[1].empty,true);
});
