import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createSearch } from '../lib/search.mjs';

const rule = (name, status='확정', body='잔여 전력 17 이상이면 절전 모드에서 전송을 허용한다.') => ({
  path: 'shared/'+name+'.md', fm:{ type:'decision',status },title:'무선 송신',
  text:'# 무선 송신\n'+body,refs:[],hash:name
});
const options={scope:'shared',answer:true,proof:true,compact:true,related:0,focused:true,
  query:'전파 보내기',question:'현행 규칙에서 잔여 전력 기준과 절전 모드 예외는?'};
const run=(docs,extra={})=>createSearch().search(docs,{...options,...extra});
test('우회 표현과 짧은 검색어는 질문 뒤 단서로 복구하고 확정 근거를 한 번만 보낸다',()=>{
  const docs=[rule('a','폐기'),rule('b','보류'),rule('z')];
  const r=run(docs);
  assert.equal(r.status,'확정');
  assert.deepEqual(r.hits.map(h=>h.path),['shared/z.md']);
  assert.deepEqual(r.sources,[[1,2,docs[2].text.split('\n')[1]]]);
  assert.equal(r.nextOffset,1);
  const next=run(docs,{revision:r.revision,offset:r.nextOffset});
  const all=run(docs,{focused:false});
  assert.deepEqual([...r.hits,...next.hits].map(h=>h.path),all.hits.map(h=>h.path));
  assert.equal(all.status,undefined);
});
test('확정 후보가 경쟁하거나 문서가 누락됐을 때는 첫 쪽을 축소하지 않는다',()=>{
  const docs=[rule('one'),rule('two')];
  assert.equal(run(docs).hits.length,2);
  const partial=createSearch().search([rule('one'),rule('old','폐기')],options,{partial:true,skipped:1});
  assert.equal(partial.hits.length,2);
  assert.equal(partial.status,undefined);
});
test('복구 때 숫자, 필수 문구, 상태 제외와 영역 제한을 유지한다',()=>{
  const docs=[rule('one'),rule('two','폐기'),{...rule('other'),path:'private/other.md'}];
  assert.equal(run(docs,{must:['야외']}).total,0);
  assert.equal(run(docs,{question:options.question+' 71 이상'}).total,0);
  const r=run(docs,{question:'폐기된 문서를 빼고 '+options.question});
  assert.equal(r.total,1);
  assert.equal(r.hits[0].path,docs[0].path);
});
test('공유 검색에 비공개 용어집 별칭을 적용하지 않는다',()=>{
  const dictionary={...rule('terms','사용 중','| 용어 | 별칭 |\n| --- | --- |\n| 저전압 중지 | 전기 부족 |'),
    title:'업무 표현',path:'private/conventions/glossary.md'};
  const doc=rule('action','확정','저전압 중지 신호이면 재가동을 차단한다.');
  const req={question:'전기 부족을 알릴 때 재가동이 가능한가?',query:'에너지 경고'};
  const find=()=>run([doc,dictionary],req).hits.some(h=>h.path===doc.path);
  assert.equal(find(),false);
  dictionary.path='shared/conventions/glossary.md';
  assert.equal(find(),true);
});
