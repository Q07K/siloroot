import test from 'node:test';
import assert from 'node:assert/strict';
import {createSearch} from '../lib/search.mjs';
import {answerPayload} from '../lib/search-answer.mjs';
import {scopeCases} from './search-p8.mjs';
import {batches} from './search-p7.mjs';

function make(id,title,body) {
  return {path:'shared/decisions/'+id+'.md',title,fm:{type:'decision',status:'확정'},
    text:'# '+title+'\n'+body,refs:[]};
}
const query='창고 목록';
const question='창고 목록에서 파일 2,500개로 측정한 개선 후 크기는 몇 MB였어?';
const header='| 파일 | 첫 응답 ms | 변경 확인까지 ms | 목록을 열기 위해 읽은 크기 MB |';
const data='| 2,500 | 340 → 201 | 500 → 310 | 20 → 12 |';
const table=(head=header,row=data)=>make('one',query,[head,'| --- | --- | --- | --- |',row].join('\n'));
function ask(docs,patch={}) {
  return answerPayload(createSearch().search(docs,{query,question,scope:'shared',answer:true,proof:true,
    focused:true,compact:true,related:0,...patch}));
}

test('개수가 첫 열의 숫자로만 적힌 표에서는 단위에 해당하는 열과 원본 행을 함께 보냄',()=>{
  const r=ask([table()]);
  assert.deepEqual(r.sources,[[1,4,data]]);
  assert.deepEqual(r.context,[[1,2,header]]);
});
test('다른 열 이름·단위·비슷한 숫자와 필수 문구 누락은 표의 수량 조건을 만족하지 못함',()=>{
  for (const doc of [table(header.replace('파일','노드')),table(header.replace('파일','파일 용량 MB')),
    table(header,data.replace('2,500','12,500')),table(header,data.replace('2,500','2,500.1'))])
    assert.deepEqual(ask([doc]).sources,[]);
  for (const patch of [{must:['확인하지 못한 표현']},{question:question.replace('개','개월')},{question:question.replace('2,500개','"2,500개"')},
    {types:['issue']},{scope:'private',folder:'private/notes'}])
    assert.deepEqual(ask([table()],patch).sources,[]);
});
test('같은 규모의 표가 여럿이면 자료 행과 머리글의 후보 번호가 일치함',()=>{
  const other=make('two',query+' 추가 시험',table().text.split('\n').slice(1).join('\n').replace('20 → 12','28 → 17'));
  const r=ask([table(),other]);
  assert.equal(r.sources.length,2);
  for (const [n] of r.sources) assert.ok(r.context.some(([k,line,text])=>k===n&&line===2&&text===header));
});
test('같은 단위가 나오는 다른 사건의 직전 수치를 앞세우지 않음',()=>{
  const other=make('a',query+' 설계','설계를 쓰기 직전 시험한 파일은 310개다.');
  const right=make('z',query+' 배포','배포 전 파일 215개를 확인했다.');
  const r=ask([other,right],{question:'창고 목록에서 배포하기 직전 시험한 파일은 몇 개였어?'});
  assert.equal(r.hits[0],right.path);
  assert.equal(r.subjects[1],right.title);
  assert.ok(r.sources.some(([n,,text])=>n===1&&text.includes('215개')));
});
test('수량 복원은 코드 블록·주석에 든 표를 인용하지 않음',()=>{
  const text=table().text.split('\n').slice(1).join('\n');
  for(const body of ['~~~\n'+text+'\n~~~','<!--\n'+text+'\n-->'])
    assert.deepEqual(ask([make('z',query,body)]).sources,[]);
});
test('기존 324문항과 새 문항의 세션을 분리하고 번호와 표본 수를 보존함',()=>{
  assert.equal(scopeCases.real.length+scopeCases.fixtures.length,scopeCases.size);
  const list=Array.from({length:348},(_,i)=>({id:i+1,prompt:'문항',kind:i<70?'document':'value'}));
  const b=batches(list);
  assert.deepEqual(b.slice(0,18),batches(list.slice(0,324)));
  assert.deepEqual(b.flatMap(z=>z.ids).sort((a,b)=>a-b),list.map(c=>c.id));
});
