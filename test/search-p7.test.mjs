import test from 'node:test';
import assert from 'node:assert/strict';
import { createSearch } from '../lib/search.mjs';
import { answerPayload } from '../lib/search-answer.mjs';
import { redact, pluginCases } from './search-p7.mjs';

const title='바위 학교';
function doc(id,body,name=title,type='decision',status='확정') {
  return {path:'shared/'+id+'.md',title:name,text:'# '+name+'\n'+body,fm:{type,status},refs:[]};
}
const docs=[doc('a','야간 정원은 12명이다.'),doc('b','야간  정원은 15명이다.'),
  doc('c','야간 정원은 17명이다.',title+' 북쪽 지점'),doc('d','야간 정원은 5명이다.',title,'decision','폐기')];
function run(options={},list=docs) {
  return createSearch().search(list,{scope:'shared',query:title+' 야간 정원',question:title+'의 야간 정원은?',
    focused:true,answer:true,proof:true,related:0,...options});
}
test('이름 뒤에 속성을 붙여 검색해도 같은 이름의 상충하는 원문 두 행을 대조함',()=>{
  const r=run();
  assert.equal(r.disputed,true);
  assert.deepEqual(r.conflict,[1,2]);
  assert.deepEqual(r.sources.map(row=>row[2]).sort(),docs.slice(0,2).map(d=>d.text.split('\n')[1]).sort());
  assert.equal(r.nextOffset,2);
  const next=run({revision:r.revision,offset:r.nextOffset});
  assert.equal(new Set([...r.hits,...next.hits].map(h=>h.path)).size,4);
});
test('속성이 다른 값은 채택하지 않고 확인 위치만 남김',()=>{
  const r=answerPayload(run({},[doc('a','주간 정원은 19명이다. 야간에는 전화로 신청한다.'),docs[2]]));
  assert.equal(r.warning,'weak');
  assert.deepEqual(r.sources,[]);
  assert.doesNotMatch(JSON.stringify(r),/19명|17명/);
});
test('비교와 조건을 따로 준 검색에는 이름 복원을 적용하지 않음',()=>{
  for(const options of [{question:title+'의 야간 정원을 비교해 줘'},{types:['decision']},{statuses:['확정']},
    {rewrite:false},{retry:['다른 표현']},{originalQuery:title+' 야간 정원'},{match:'phrase'}]){
    assert.equal(run(options).disputed,undefined);
  }
  assert.equal(run({must:['17명']}).hits.some(h=>h.path===docs[0].path),false);
});
test('검색어에서 생략한 문서 종류를 질문으로 확인하고 제목을 전달함',()=>{
  const list=[doc('q','정한 일','기록 편집','decision'),doc('p','구현 순서','기록 편집','plan')];
  const r=run({query:'기록 편집',question:'기록 편집 구현 계획'},list);
  assert.equal(r.hits[0].type,'plan');
  assert.deepEqual(r.titles,['기록 편집','기록 편집']);
  assert.equal(run({query:'기록 편집',question:'다른 주제 구현 계획'},list).titles,undefined);
});
test('시험용 공유 문서의 개인 경로와 발언, 평가표를 가리고 행 번호를 유지함',()=>{
  const before='제목\n사용자가 말함\nprivate/a.md ~/a https://example.com\n| 질문 | `shared/answer.md` | 답 |\n본문';
  assert.equal(redact(before),'제목\n\n[생략] [생략] [생략]\n\n본문');
  assert.equal(pluginCases.real.length+pluginCases.fixtures.length,pluginCases.size);
});
