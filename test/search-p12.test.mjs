import test from 'node:test';
import assert from 'node:assert/strict';
import {createSearch} from '../lib/search.mjs';
import {answerPayload} from '../lib/search-answer.mjs';
import {batches} from './search-p7.mjs';
import {retryCases} from './search-p12.mjs';

function doc(id,title,body,type='decision',tags=[]) {
  return {path:'shared/'+type+'s/'+id+'.md',title,text:'# '+title+'\n'+body,
    fm:{type,status:type==='issue'?'열림':'확정',tags},refs:[]};
}
function ask(docs,query,question=query,opts={}) {
  return answerPayload(createSearch().search(docs,{query,question,answer:true,proof:true,scope:'shared',
    focused:true,related:0,...opts}));
}
test('원문 요청은 다른 종류의 제목 일치보다 요청한 종류의 직접 근거를 우선한다',()=>{
  const q='느티창 미리보기 오류', question=q+' 이슈 원문';
  const a=doc('a',q,'화면을 정리한다.','requirement');
  const b=doc('b','느티창에서 그림을 표시하지 못함',q+' 재현 방법','issue');
  for(const query of [q,question,q+' 이슈']){
    const r=ask([a,b],query,question);
    assert.equal(r.primary,1);
    assert.equal(r.hits[0],b.path);
    // 전체 문구로 찾으면 종류를 제외한 검색어에만 맞는 다른 종류가 없을 수 있다.
    if (query===question && !r.nextOffset) continue;
    assert.equal(r.nextOffset,1);
    const next=ask([a,b],query,question,{offset:r.nextOffset,revision:r.revision});
    assert.equal(next.hits[0],a.path);
    assert.equal(next.primary,undefined);
  }
  assert.deepEqual(ask([a,b],q,question,{types:['requirement']}).hits,[a.path]);
});
test('다른 문서의 본문과 링크에 나온 주제어를 원문 표시로 쓰지 않는다',()=>{
  const topic='문서 화면 통일';
  const list=[doc('a','검색 평가',topic+' 결정 기록을 참조한다.'),
    doc('b','문서 검색 변경','관련 자료 '+topic+' shared/decisions/c.md')];
  for(const suffix of [' 결정 기록',' 결정 원문']){
    const r=ask(list,topic,topic+suffix);
    assert.equal(r.primary,undefined);
  }
});
test('같은 종류와 주제를 가진 원문이 여럿이면 하나로 정하지 않는다',()=>{
  const topic='연구실 수집 간격';
  const r=ask([doc('a',topic,'2분'),doc('b',topic,'3분')],topic,topic+' 결정 원본');
  assert.equal(r.primary,undefined);
  assert.equal(r.hits.length,2);
});
test('실험명을 지정하면 같은 제목의 서로 다른 값은 남기고 다른 시험은 다음 쪽에서 확인한다',()=>{
  const q='나루 동기화 병렬 처리',title=q+' 실험';
  const question=title+'에서 총 소요 시간은 얼마나 줄었어?';
  const a=doc('a',title,'총 소요 시간은 31% 감소했다.');
  const b=doc('b',title,'총 소요 시간은 32% 감소했다.');
  const c=doc('c','나루 동기화 순차 처리 실험','총 소요 시간은 77% 감소했다.');
  const r=ask([a,b,c],q,question);
  assert.deepEqual(new Set(r.hits),new Set([a.path,b.path]));
  assert.equal(r.warning,'conflict');
  assert.deepEqual(ask([a,b,c],q,question,{offset:r.nextOffset,revision:r.revision}).hits,[c.path]);
  assert.ok(ask([a,b,c],q,question.replace('총','각각 총')).hits.includes(c.path));
  assert.equal(ask([a,c],q,question,{limit:1}).hits.length,1);
});
test('붙임말이 있는 제목 및 측정하지 않은 실험에서 다른 실험의 값을 끌어오지 않는다',()=>{
  const title='나루 동기화 재시작 시험';
  const missing=doc('a',title,'총 시간은 측정하지 않았다.');
  const other=doc('b',title+' 예비 결과','총 시간은 71% 감소했다.');
  const r=ask([other,missing],'나루 동기화',title+'에서 총 시간은 얼마나 줄었어?');
  assert.deepEqual(r.hits,[missing.path]);
  assert.ok(!r.sources.some(row=>row[2].includes('71%')));
});
test('제목·태그로 대상과 증감 방향이 맞는 단일 후보에만 측정 범위를 표시한다',()=>{
  const a=doc('a','전송 지연 분석','총 시간은 6% 감소했다.','decision',['압축 해제']);
  const q='전송 압축 해제',question=q+' 이후 총 시간은 얼마나 줄었어?';
  assert.deepEqual(ask([a],q,question).measurement,{candidate:1,tags:['압축 해제']});
  assert.equal(ask([a],q,question.replace('줄었어','늘었어')).measurement,undefined);
  const b=doc('b','전송 지연 검토','총 시간은 7% 감소했다.','decision',['압축 해제']);
  assert.equal(ask([a,b],q,question).measurement,undefined);
});
test('기존 444문항과 28개 묶음을 유지하고 신규 원문과 수치 문제를 두 묶음으로 분리한다',()=>{
  const {docs,key}=retryCases();
  const paths=new Set(docs.map(d=>d.path));
  assert.equal(paths.size,50);
  assert.equal(key.length,24);
  assert.ok(key.every(k=>paths.has(k.path)));
  const old=Array.from({length:444},(_,i)=>({id:i+1,kind:i<70?'document':'value',prompt:'질문'}));
  const all=batches(old.concat(key));
  assert.equal(all.length,30);
  assert.deepEqual(all.slice(0,28),batches(old));
  assert.deepEqual(all.slice(28).flatMap(g=>g.ids).sort((a,b)=>a-b),key.map(k=>k.id));
});
