import test from 'node:test';
import assert from 'node:assert/strict';
import { createSearch } from '../lib/search.mjs';
import { answerPayload } from '../lib/search-answer.mjs';
import { loadConfig, writeConfig } from '../lib/config.mjs';
import { searchWorkspace } from '../lib/search-index.mjs';
import { parseFrontmatter, titleOf } from '../lib/documents.mjs';
import { workflowTask } from './fixtures/search-workflow.mjs';
import { makeProject, write } from './fixtures.mjs';

const request = { scope:'shared', proof:true, answer:true, focused:true, related:0 };
const ask = (docs, query, question, extra = {}) =>
  answerPayload(createSearch().search(docs, { ...request, query, question, ...extra }));
const files = Object.entries(workflowTask('policy').files).filter(([k])=>k.includes('/shared/'))
  .map(([k,text])=>[k.slice('.siloroot/'.length),text]);
const original = 'shared/decisions/allocation.md';
const questions = [
  ['주문 재고 선점 해제', '현재 확정된 주문 재고 선점 해제 기준은?'],
  ['재고 선점', '현재 확정된 주문 재고 선점 해제 기준과 예외는?'],
  ['주문 재고 선점 해제', '주문 재고 선점 해제 기준은?'],
  ['주문 재고 선점 해제 기준', '최신 주문 재고 선점 해제 기준은?'],
  ['주문 재고 선점 해제', '요즘 주문 재고 선점 해제 기준은?'],
  ['재고 선점', '현행 주문 재고 선점 해제 기준과 예외는?'],
  ['재고 선점', '현재 재고 선점 해제 기준은?'],
];
function check(result) {
  assert.equal(result.hits[0], original);
  assert.deepEqual(result.sources.map(([n,line])=>[n,line]), [[1,9],[1,10],[1,11]]);
  for (const [n,line,text] of result.sources)
    assert.equal(text, files.find(([p])=>p===result.hits[n-1])[1].split('\n')[line-1]);
  assert.equal(result.direct, undefined);
  assert.equal(result.warning, undefined);
}

test('같은 정책의 주체, 경계값, 예외를 질문 표현과 쪽 크기에 관계없이 함께 전달한다', () => {
  const docs = files.map(([path,text])=>{
    const fm = parseFrontmatter(text);
    return {path,text,title:titleOf(text,path,fm),fm,refs:[]};
  });
  for (const [query,question] of questions) {
    const first = ask(docs,query,question,{limit:1});
    check(first);
    check(ask(docs,query,question,{statuses:['확정']}));
    check(ask(docs,query,question,{originalQuery:query}));
    const full = ask([...docs].reverse(),query,question,{focused:false,limit:20});
    check(full);
    const next = ask(docs,query,question,{offset:1,revision:first.revision,limit:20});
    assert.deepEqual(first.hits.concat(next.hits),full.hits);
  }
  const time = ask(docs,'재고 선점','현재 재고 선점 해제 시간은?');
  assert.equal(time.hits[0],original);
  assert.ok(time.sources.some(([n,line])=>n===1 && line===10));
  assert.equal(time.direct,undefined);
});

test('디스크 색인과 무캐시에서도 최초 검색과 재검색의 확정 원문이 일치한다', async () => {
  const root = makeProject();
  writeConfig(root,{layout:'wrapped',schema:4,mode:'project',port:4180});
  const cfg = loadConfig(root);
  for (const [path,text] of files) write(cfg.docsRoot,path,text);
  for (const [query,question] of questions.slice(0,2)) for (const cache of [false,true,true]) {
    const {result} = await searchWorkspace(cfg,{...request,query,question},{cache});
    check(answerPayload(result));
  }
});

function policy(id,title,body,meta={}) {
  return {path:'shared/'+id+'.md',title,text:'# '+title+'\n'+body,
    fm:{type:'decision',status:'확정',...meta},refs:[]};
}

test('다른 분야에서도 제목이 대상을 밝히면 짧은 본문이 이름을 반복할 필요가 없다', () => {
  const name = '연구 장비 반출';
  const rule = policy('export',name+' 정책','외부 기관은 이틀 전에 신청한다.\n책임자가 서명한 뒤 전달한다.');
  const other = policy('lab','연구 시설 출입','연구 시설은 장비 착용을 필수로 한다.');
  for (const query of [name, '장비 반출']) {
    const r = ask([other,rule],query,'현행 연구 장비 반출 정책은?');
    assert.equal(r.hits[0],rule.path);
    assert.deepEqual(r.sources,[[1,2,'외부 기관은 이틀 전에 신청한다.'],[1,3,'책임자가 서명한 뒤 전달한다.']]);
    assert.equal(r.direct,undefined);
  }
  for (const extra of [{must:['사전 승인']},{folder:'shared/other'}])
    assert.deepEqual(ask([rule],name,'현행 연구 장비 반출 정책은?',extra).sources,[]);
  assert.deepEqual(ask([rule],name,'현행 연구 장비 반출 8일 예외는?').sources,[]);
});

test('다른 절, 주석, 예시 코드를 한 문단으로 묶지 않는다', () => {
  const name = '공연 입장';
  for (const extra of ['\n\n다른 내용','\n## 배경\n다른 내용','\n<!-- 다른 내용 -->','\n~~~\n다른 내용\n~~~']) {
    const rule = policy('stage',name+' 규칙','공연 입장은 3시부터 가능하다.'+extra);
    const r = ask([rule],name,'지금 공연 입장 규칙은?');
    assert.ok(r.sources.some(row => row[2].includes('3시')));
    assert.ok(!r.sources.some(row => row[2].includes('다른 내용')));
  }
});

test('제목만 같은 비활성 규칙을 되살리지 않고 동명 현행 규칙끼리 충돌을 유지한다', () => {
  const name = '공연 입장';
  const a = policy('one',name+' 규칙','공연 입장은 3시부터 가능하다.');
  const b = policy('two',name+' 규칙','공연 입장은 4시부터 가능하다.');
  const question = '지금 공연 입장 규칙은?';
  const conflict = ask([a,b],name,question);
  assert.equal(conflict.warning,'conflict');
  assert.deepEqual(conflict.conflict,[1,2]);
  for (const meta of [{status:'폐기'}, {effective_from:'2099-01-01'}]) {
    const r = ask([a,{...b,fm:{...b.fm,...meta}}],name,question,{asOf:'2026-12-31'});
    assert.equal(r.sources.length,1);
    assert.match(r.sources[0][2],/3시/);
  }
});
