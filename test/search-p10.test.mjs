import test from 'node:test';
import assert from 'node:assert/strict';
import {createSearch} from '../lib/search.mjs';
import {answerPayload} from '../lib/search-answer.mjs';
import {batches} from './search-p7.mjs';
import {targetCases} from './search-p10.mjs';

const title='가람 실험실', question=title+'의 반복 실행에서 처리 시간은 얼마야?';
function doc(id,body,name=title,type='decision') {
  return {title:name,path:'shared/'+type+'s/'+id+'.md',fm:{type,status:'확정'},refs:[],text:'# '+name+'\n'+body};
}
function ask(docs,q=question,query=title,opts={}) {
  return answerPayload(createSearch().search(docs,{query,question:q,answer:true,proof:true,scope:'shared',
    focused:true,related:0,...opts}));
}
const first='## 최초 실행\n### 결과\n- 처리 시간 713ms';
const second='## 반복 실행\n### 결과\n- 처리 시간 128ms';
test('소제목이 같아도 질문한 상위 절의 본문과 제목을 보존함',()=>{
  for (const body of [first+'\n'+second,second+'\n'+first]) {
    const d=doc('one',body), a=ask([d]);
    assert.equal(a.warning,undefined);
    assert.deepEqual(a.sources.map(r=>r[2]),['- 처리 시간 128ms']);
    assert.equal(a.context[0][2],'## 반복 실행');
    for (const [,line,text] of [...a.sources,...a.context]) assert.equal(d.text.split('\n')[line-1],text);
  }
});
test('질문한 절이 비었을 때 이웃 절이나 코드 예시의 값을 쓰지 않음',()=>{
  const a=ask([doc('one','## 반복 실행\n~~~\n- 처리 시간 27ms\n~~~\n<!-- 처리 시간 38ms -->\n검토 중\n'+first)]);
  assert.equal(a.warning,'weak');
  assert.deepEqual(a.sources.map(r=>r[2]),['검토 중']);
});
test('같은 조건의 다른 두 값은 함께 표시함',()=>{
  const docs=[doc('a',first+'\n'+second),doc('b',second.replace('128','640'))];
  assert.deepEqual(ask(docs).conflict,[1,2]);
  assert.equal(ask(docs,question,title,{types:['issue']}).hits.length,0);
});
test('제목이 중복되거나 비교를 요청하면 한 절로 한정하지 않음',()=>{
  const both=second+'\n'+second.replace('128','640');
  for(const a of [ask([doc('a',both)]),ask([doc('a',first+'\n'+second)],question+' 비교해 줘')])
    assert.ok(!a.context?.some(r=>r[2]==='## 반복 실행'));
});
test('비목표 검색에서 해당 기능의 요구사항과 사용 통계를 구분함',()=>{
  const a=doc('a','- 비목표: 업로드 작업 통계와 업로드 작업 시간','업로드 작업 집계','decision');
  const b=doc('b','- 비목표: 영상 파일 전송','업로드 작업 관리','requirement');
  const q='업로드 작업 관리에서 제외한 비목표는?';
  assert.equal(ask([a,b],q,'업로드 작업 관리').hits[0],b.path);
  assert.deepEqual(ask([a,b],q,'업로드 작업 관리',{types:['decision']}).hits,[a.path]);
});
test('증가와 감소를 물으면 수치가 나온 실험의 제목도 함께 제공함',()=>{
  const docs=[doc('a','- 이미지 변환 비용은 25% 증가함','이미지 변환 병행 시험'),
    doc('b','- 이미지 변환 비용은 12% 감소함','이미지 변환 순차 시험')];
  for (const [verb,i] of [['줄었어',1],['늘었어',0]]) {
    const r=ask(docs,'이미지 변환 비용은 얼마나 '+verb+'?','이미지 변환');
    assert.equal(r.subjects[1],docs[i].title);
  }
});
test('기존 372문항의 묶음과 신규 24개 절 구분 문항을 분리함',()=>{
  const key=Array.from({length:396},(_,i)=>({id:i+1,kind:i<70?'document':'value',prompt:'문항'}));
  const b=batches(key);
  assert.equal(targetCases.size,24);
  assert.equal(b.length,24);
  assert.deepEqual(b.slice(0,22),batches(key.slice(0,372)));
  assert.deepEqual(b.flatMap(p=>p.ids).sort((a,b)=>a-b),key.map(c=>c.id));
});
test('현재 목표에서는 바뀜 문서의 수치를 근거로 내지 않고 상태를 보여 줌',()=>{
  const old=doc('old','응답 시간 목표는 500ms 이내','응답 시간 목표: 100ms는 고집하지 않고 500ms 이내');
  old.fm.status='바뀜';
  const live=doc('live','응답 시간은 100ms 이내','응답은 100ms 안에 주는 것이 최종 목표다');
  live.refs=[[old.path]];
  for(const now of ['지금','지금 적용하는','현행 기준으로','최종 채택한','현재','요즘']){
    const a=ask([old,live],now+' 응답 시간 목표가 얼마야?','응답 시간 목표');
    assert.equal(a.hits[0],live.path);
    assert.deepEqual(a.statuses,['확정','바뀜']);
    assert.ok(a.sources.length && a.sources.every(([n])=>n===1));
  }
  for (const phrase of ['바뀐 문서를 제외하고','바뀜 상태의 문서를 제외하고','폐기된 문서와 바뀐 문서를 빼고','바뀐 설계를 제외한']){
    const a=ask([old,live],phrase+' 응답 시간 목표를 알려줘','응답 시간 목표');
    assert.deepEqual(a.hits,[live.path],phrase);
  }
  const quote={...old,text:old.text+'\n응답 시간 목표에서 바뀐 문서를 제외하고 다시 계산함'};
  assert.ok(ask([quote,live],'“바뀐 문서를 제외하고”라는 문구의 뜻은?','응답 시간 목표').hits.includes(old.path));
});
test('일반 자동 검색에서 명사형이 없을 때만 활용형과 어간을 찾음',()=>{
  for(const [q,sentence] of [['화면 떨림','화면이 떨린다'],['글자 겹침','글자가 겹친다'],
    ['서버 느려짐','서버가 느려진다'],['버튼 깨짐','버튼이 깨진다'],['사진 흐림','사진이 흐리다']]){
    const d=doc('body',sentence,'증상');
    const run=(docs,opts={})=>createSearch().search(docs,{query:q,...opts}).hits.map(t=>t.path);
    assert.deepEqual(run([d]),[d.path]);
    assert.deepEqual(run([d],{match:'phrase'}),[]);
    assert.deepEqual(run([d],{match:'all'}),[]);
    assert.deepEqual(run([d],{rewrite:false}),[]);
    assert.deepEqual(run([d],{types:['issue']}),[]);
    const exact=doc('exact',q);
    assert.deepEqual(run([d,exact]),[exact.path]);
  }
});
test('그림과 이름의 기존 결과를 비슷한 동사로 넓히지 않음',()=>{
  for(const [query,verb] of [['작가 그림','작가가 그린다'],['서버 이름','서버가 이른다']]){
    const a=doc('one',query), b=doc('two',verb);
    assert.deepEqual(createSearch().search([a,b],{query}).hits.map(h=>h.path),[a.path]);
  }
});
test('기존 보충 검색이 원본을 찾았으면 명사형을 바꿔 앞순위를 차지하지 않음',()=>{
  const original=doc('orig','성능을 기록함','검색 평가 결과');
  const other=doc('other','검색 평가에서 순위가 밀린 일이 있음','다른 작업');
  const docs=[original,other], query='검색 평가 밀림';
  assert.deepEqual(createSearch().search(docs,{query}).hits.map(h=>h.path),[original.path]);
  assert.equal(ask(docs,query,query).hits[0],original.path);
});
