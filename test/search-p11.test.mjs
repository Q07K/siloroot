import test from 'node:test';
import assert from 'node:assert/strict';
import {createSearch} from '../lib/search.mjs';
import {answerPayload} from '../lib/search-answer.mjs';
import {batches} from './search-p7.mjs';
import {topicCases} from './search-p11.mjs';

function doc(id,title,body,type='decision',status='확정') {
  return {path:'shared/'+type+'s/'+id+'.md',title,text:'# '+title+'\n'+body,fm:{type,status},refs:[]};
}
function ask(docs,query,question=query,opts={}) {
  return answerPayload(createSearch().search(docs,{query,question,answer:true,proof:true,scope:'shared',
    focused:true,related:0,...opts}));
}
const weak=doc('notes','기기 정비','문패 색을 고른다.\n\n다른 건물에 금속 휘어짐 발생.','idea','제안');
const symptom=doc('bent','문패가 휘어진다','문패가 휘어진다.','issue','열림');
const q='문패 휘어짐';
test('다른 행에 흩어진 두 낱말은 활용형 제목을 보충하고 다음 쪽의 기존 근거를 보존한다',()=>{
  const docs=[weak,symptom,doc('other','다른 기기가 휘어진다','문패')];
  assert.deepEqual(ask(docs,q).hits,[symptom.path,weak.path]);
  const search=createSearch(), req={query:q,limit:1};
  const first=search.search(docs,req);
  assert.equal(first.hits[0].path,symptom.path);
  const next=search.search(docs,{...req,offset:first.nextOffset,revision:first.revision});
  assert.equal(next.hits[0].path,weak.path);
  assert.equal(next.nextOffset,null);
});
test('같은 행의 원래 표현, 필터, 명시적 검색 방식과 옛 문서 상태를 존중한다',()=>{
  const same=doc('direct','현장','문패 설치 직후 휘어짐 발견');
  assert.deepEqual(ask([same,symptom],q).hits,[same.path]);
  for(const opts of [{rewrite:false},{types:['idea']},{statuses:['제안']},{match:'all'}])
    assert.deepEqual(ask([weak,symptom],q,q,opts).hits,[weak.path]);
  assert.deepEqual(ask([weak,symptom],q,q,{match:'phrase'}).hits,[]);
  assert.deepEqual(ask([weak,{...symptom,fm:{type:'decision',status:'바뀜'}}],q).hits,[weak.path]);
});
test('주제가 없는 현행 표현이나 지점명보다 대상과 속성이 맞는 기준을 우선한다',()=>{
  const live=doc('live','산호 창고 정책','산호 창고 배송 한도 기준은 7건이다.');
  const docs=[doc('other','설치','지금 배송 기능을 적용해야 한다.'),
    doc('past','산호 창고 배송 한도','산호 창고 배송 한도 기준은 9건이다.','decision','바뀜'),
    doc('branch','산호 창고 남부 지점','남부 지점 배송 한도는 6건이다.'),live];
  for (const now of ['지금','현재','요즘']) for (const query of ['산호 창고','산호 창고 배송 한도']) {
    const r=ask(docs,query,now+' 산호 창고의 배송 한도는 얼마야?');
    assert.equal(r.hits[0],live.path);
    assert.match(r.sources[0][2],/7건/);
    assert.ok(!r.sources.some(row=>row[2].includes('9건')));
  }
});
test('일반 기준과 속성별 제목의 같은 범위·단위만 충돌로 대조한다',()=>{
  const a=doc('a','산호 창고 기준','산호 창고 배송 한도 기준은 7건이다.');
  // 기본 한도 자체가 다르면 별도의 주말 값이 있어도 대조한다.
  for(const [value,conflict] of [['8건',true],['7건',false],['8회',false],
    ['8건이며 주말은 3건',true],['주말에 한해 3건',false],['7건이며 주말은 3건',false]]){
    const b=doc('b','산호 창고 배송 한도','산호 창고 배송 한도는 '+value+'이다.');
    const r=ask([a,b],'산호 창고','현재 산호 창고의 배송 한도는 얼마야?');
    assert.equal(Boolean(r.conflict),conflict,value);
    if(conflict) assert.equal(r.sources.length,2);
  }
});
test('기존 420개 질문 묶음은 유지하고 24개만 분리한다',()=>{
  const extra=topicCases();
  const paths=new Set(extra.docs.map(d=>d.path));
  assert.equal(paths.size,86);
  assert.ok(extra.key.every(k=>paths.has(k.path)));
  const key=Array.from({length:396},(_,i)=>({id:i+1,kind:i<70?'document':'value',prompt:'질문'})).concat(extra.key);
  const b=batches(key);
  assert.equal(b.length,28);
  assert.deepEqual(b.slice(0,26),batches(key.slice(0,420)));
  assert.deepEqual(b.flatMap(p=>p.ids).sort((a,b)=>a-b),key.map(c=>c.id));
});
