import test from 'node:test';
import assert from 'node:assert/strict';
import {createSearch} from '../lib/search.mjs';
import {answerPayload} from '../lib/search-answer.mjs';
import {primaryCases} from './search-p9.mjs';
import {batches} from './search-p7.mjs';

function doc(type,name,title,status='진행 중',body=title) {
  return {path:'shared/'+type+'s/'+name+'.md',title,text:'# '+title+'\n'+body,fm:{type,status},refs:[]};
}
function pair(a,b) {
  return [{...a,refs:[[b.path]]},{...b,refs:[[a.path]]}];
}
const title='동기화 목록';
const proposal=doc('idea','list',title);
const req=doc('requirement','list',title);
function ask(docs,query=title,opts={}) {
  return answerPayload(createSearch().search(docs,{query,question:query,proof:true,focused:true,
    scope:'shared',answer:true,related:0,...opts}));
}
test('제목이 같고 양방향으로 연결된 제안과 요구사항은 기능의 진입점을 알림',()=>{
  const docs=pair(proposal,req);
  const first=ask(docs,title,{limit:1});
  assert.equal(first.entry,1);
  assert.equal(first.hits[0],req.path);
  const next=ask(docs,title,{limit:1,revision:first.revision,offset:1});
  assert.deepEqual(next.hits,[proposal.path]);
  assert.equal(next.entry,undefined);
});
test('연결이 없거나 단방향 또는 폐기 상태면 진입점을 추정하지 않음',()=>{
  const [a,b]=pair(proposal,req);
  for(const docs of [[a,req],[proposal,b],[a,{...b,fm:{type:'requirement',status:'폐기'}}],
    [a,{...b,title:'다른 동기화 목록'}]])assert.equal(ask(docs).entry,undefined);
});
test('명시한 종류와 별도 조건을 유지하고 기능 기본값을 적용하지 않음',()=>{
  const docs=pair(proposal,req);
  for (const [q,expect] of [['동기화 목록 초기 구상',proposal],['동기화 목록 기능 명세',req]]){
    const r=ask(docs,q);
    assert.equal(r.hits[0],expect.path);
    assert.equal(r.entry,undefined);
  }
  for (const patch of [{types:['idea']},{match:'all'},{rank:'bm25'},{statuses:['진행 중']},{retry:['대체']}])
    assert.equal(ask(docs,title,patch).entry,undefined);
});
test('서로 연결된 결정과 요구사항은 같은 주제의 단어를 모두 확인함',()=>{
  const a=doc('decision','refresh','목록 갱신 방식을 정함','확정');
  const b=doc('requirement','refresh','목록 갱신 기능의 범위');
  assert.equal(ask(pair(a,b),'목록 갱신').entry,1);
  assert.equal(ask(pair(a,b),'목록 갱신 결정 기록').hits[0],a.path);
  assert.equal(ask(pair(a,b),'목록 갱신 결정 기록').entry,undefined);
});
test('제목 단어 여섯 개가 구분자 양쪽에 나뉘어도 명시한 종류의 문서를 복구함',()=>{
  const q='목록 동기화 확인과 팀별 규칙 점검 기능 명세';
  const source=doc('requirement','checks','목록 동기화 확인과 팀별 규칙·자료 점검');
  const log=doc('decision','note','문서 이관', '확정',q);
  assert.equal(ask([log,source],q).hits[0],source.path);
  assert.ok(!ask([log,source],q,{types:['decision']}).hits.includes(source.path));
});
test('기존 348문항과 신규 24문항의 세션을 분리함',()=>{
  assert.equal(primaryCases.real.length+primaryCases.fixtures.length,primaryCases.size);
  const list=Array.from({length:372},(_,i)=>({id:i+1,prompt:'문항',kind:i<70?'document':'value'}));
  const b=batches(list);
  assert.equal(b.length,22);
  assert.deepEqual(b.slice(0,20),batches(list.slice(0,348)));
  assert.deepEqual(b.flatMap(z=>z.ids).sort((a,b)=>a-b),list.map(c=>c.id));
});
