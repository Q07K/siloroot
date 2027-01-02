import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { createSearch } from '../lib/search.mjs';

const query = '기억의 정의';
const sentence = '> 기억은 사건과 근거를 바탕으로 구성한 지식이다.';
const note = '- 확정 범위는 위 정의 한 문장임';
function decision(body, status='확정', title=query) {
  return {path:'shared/decisions/example.md',title,fm:{type:'decision',status},
    text:['---','type: decision','---','# '+title,'## 정한 것 (2027-01-01)',...body,note].join('\n')};
}
const search = (engine, doc, options={}) => engine.search([doc],{query,proof:true,...options});

test('정의 문장과 안내 행을 구분해 CLI와 단일 HTML에서 같은 원문을 우선한다',()=>{
  const web = vm.runInNewContext('(' + createSearch.toString() + ')()', {atob,TextEncoder});
  for (const engine of [createSearch(),web]) {
    const doc = decision([sentence],'확정','SiloRoot에서 기억의 정의');
    const plain = search(engine,doc);
    assert.equal(plain.hits[0].line,4);
    assert.equal(plain.hits[0].evidence.line,6);
    assert.equal(plain.sources[0][2],sentence);
    const answer = search(engine,doc,{answer:true,question:'SiloRoot에서 기억이란 무엇인가?'});
    assert.equal(answer.sources[0][2],sentence);
    const next = search(engine,decision(['공유 범위란 공개할 대상을 뜻한다.'],'확정','공유 범위의 정의'),
      {query:'공유 범위의 정의'});
    assert.equal(next.sources[0][1],6);
  }
});

test('코드, 주석, 버린 대안과 다른 대상을 피하고 모호한 정의는 기존 발췌를 유지한다',()=>{
  const engine = createSearch();
  for (const lines of [['~~~',sentence,'~~~'],['<!--',sentence,'-->'],
    ['## 버린 것',sentence,'### 정의',sentence],['기억력은 또 다른 개념이다.'],
    [sentence,'기억은 오래된 사건이다.'],['> 기억은 '+ '가'.repeat(4000)+'이다.']]) {
    assert.equal(search(engine,decision(lines)).sources[0][2],note);
  }
  assert.equal(search(engine,decision([sentence],'제안')).sources[0][2],note);
  assert.equal(search(engine,decision([sentence]),{query:'기억은'}).sources[0][2],sentence);
});

test('WebAssembly를 쓸 수 없을 때도 제목 검색과 기존 발췌는 동작한다',()=>{
  const web = vm.runInNewContext('(' + createSearch.toString() + ')()', {atob,TextEncoder,WebAssembly:undefined});
  assert.equal(search(web,decision([sentence])).sources[0][2],note);
});
