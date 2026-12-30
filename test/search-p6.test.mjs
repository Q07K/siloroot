import test from 'node:test';
import assert from 'node:assert/strict';
import { createSearch } from '../lib/search.mjs';
import { fillScale } from './search-p6.mjs';

function rule(id,title,body,status='확정') {
  return {path:'shared/decisions/'+id+'.md', title, fm:{type:'decision',status},
    text:'# '+title+'\n'+body, refs:[]};
}
const query='여울 서점';
const main=rule('z',query,'반품 기한은 14일이다.');
const old=rule('old',query,'반품 기한은 90일이다.','폐기');
const branches=Array.from({length:150},(_,i)=>rule('b'+i,query+' 북쪽'+i+' 지점','반품 기한은 7일이다.'));
const request={scope:'shared',query,question:query+'의 반품 기한은?',answer:true,proof:true,related:0,focused:true};
function ask(docs,options={},info) {
  return createSearch().search(docs,{...request,...options},info);
}

test('지점이 많아도 질문한 대상의 확정 규칙을 먼저 주고 후속 쪽에 모든 후보를 보존함',()=>{
  const docs=[...branches,old,main];
  const first=ask(docs);
  assert.equal(first.nextOffset,1);
  assert.equal(first.hits[0].path,main.path);
  assert.deepEqual(first.sources,[[1,2,'반품 기한은 14일이다.']]);
  assert.deepEqual(first.subjects,{1:query});
  const next=ask(docs,{revision:first.revision,offset:first.nextOffset,limit:200});
  const full=ask(docs,{focused:false,limit:200});
  assert.equal(full.hits.length,docs.length);
  assert.deepEqual([...first.hits,...next.hits],full.hits);
});

test('조건과 동작 사이에 적힌 시각만 근거로 남기고 다른 조건의 시간은 쓰지 않음',()=>{
  const options={question:query+'의 폭설 시 폐점 시각은?'};
  const clock=body=>ask([rule('z',query,body)],options);
  assert.equal(clock('평소에는 21시, 폭설 시에는 15시에 폐점한다.').warning,undefined);
  assert.equal(clock('폭설 시에는 문의한다. 우천 시에는 18시에 폐점한다.').warning,'weak');
  assert.equal(clock('폭설 시에는 10시에 개점한다.').warning,'weak');
});

test('동명 확정 규칙이 상충하면 두 원문과 경고를 유지함',()=>{
  const second=rule('y',query,'반품 기한은 21일이다.');
  const result=ask([main,second,...branches,old]);
  assert.deepEqual(result.conflict,[1,2]);
  assert.equal(result.sources.length,2);
  assert.equal(result.disputed,true);
});

test('비교·명시한 지점·별도 속성과 필수 조건은 첫 후보를 강제로 줄이지 않음',()=>{
  const docs=[main,...branches.slice(0,3)];
  for (const question of ['여울 서점의 지점별 반품 기한은?', '여울 서점의 반품 기한을 비교해 줘']) {
    assert.ok(ask(docs,{question}).hits.length>1);
  }
  assert.equal(ask(docs,{must:['7일']}).hits.some(h=>h.path===main.path),false);
  assert.equal(ask(docs,{focused:false,limit:4}).hits.length,4);
  assert.equal(ask(docs,{}, {partial:true,skipped:1}).hits.length,4);
  const related=rule('policy',query+' 반품 기한','반품 기한은 28일이다.');
  assert.ok(ask([main,related,...branches]).hits.some(h=>h.path===related.path));
});

test('버전 질문은 문서 전체의 제품명과 같은 행의 기록 이름·번호를 함께 확인함',()=>{
  const product='공유 모듈';
  const original=rule('z1','배포 점검','공유 모듈을 조사함.\n- 승인 기록에 v2.7.1을 기재함');
  const noise=Array.from({length:50},(_,i)=>rule('a'+i,product+' 갱신 '+i,'공유 모듈의 승인 버전 기록 안내'));
  const other=rule('other','타 제품','승인 기록에 v3.7.2를 기재함');
  const options={query:product,question:'승인 기록에 적혀 있던 버전은 뭐야?'};
  const result=ask([original,other,...noise],options);
  assert.equal(result.hits[0].path,original.path);
  assert.ok(result.sources.some(([n,l,t])=>n===1 && l===3 && t.includes('v2.7.1')));
  const hidden={...original,path:'private/test.md'};
  assert.ok(!ask([hidden,other,...noise],options).hits.some(h=>h.path===hidden.path));
});

test('규모를 키운 자료의 앞부분은 같은 문서와 상태를 유지함',()=>{
  const a=[main], b=[main];
  fillScale(a,1000,[main]);
  fillScale(b,1200,[main]);
  assert.deepEqual(a,b.slice(0,1000));
  assert.equal(new Set(b.map(d=>d.path)).size,1200);
  assert.ok(a.some(d=>d.fm.status==='폐기'));
});
