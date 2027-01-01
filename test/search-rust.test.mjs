import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {createSearch} from '../lib/search.mjs';

// Run the exact self-contained viewer source. Count actual calls so that a
// broken embedded module cannot silently pass these tests via JS fallback.
function viewer(calls) {
  const wasm=calls && {Module:WebAssembly.Module,Instance:class {
    constructor(module){
      const {exports}=new WebAssembly.Instance(module);
      this.exports=Object.fromEntries(Object.entries(exports).map(([key,value])=>
        [key,typeof value!=='function' ? value : (...args)=>{calls.add(key);return value(...args)}]));
    }
  }};
  return vm.runInNewContext('('+createSearch.toString()+')()', {WebAssembly:wasm,atob,TextEncoder});
}

const doc=(type,name,title,body,tags=[])=>({
  path:'shared/'+type+'s/'+name+'.md', title,hash:name,refs:[],
  fm:{type,tags,status:'확정'}, text:'# '+title+'\n'+body
});

test('Rust 검색과 오프라인 호환 검색의 한국어 질의·후보·점수·근거가 일치한다',()=>{
  const calls=new Set(), rust=viewer(calls), js=viewer();
  const docs=[
    doc('decision','cancel','주문 취소','## 배송 시작\n배송 시작 후 취소 금지',['거절','환불']),
    doc('design','cancel','취소 가능한 주문','## 결제 모듈\n배송 🚚 취소 환불'),
    doc('plan','work','주문 취소','## Task 3\n환불 오류\n주문 취소'),
    doc('issue','first','화면 떨리는 현상','## 오류\n배송 취소 주문'),
    doc('convention','glossary','용어집','| 용어 | 별칭 |\n| --- | --- |\n| 주문 | order |'),
    doc('requirement','policy','order','## 배송 정책\n취소 처리 🚚 주문'),
    {...doc('plan','list','문서 목록','| 주문 취소 | 2 |\n문항 1번 주문 취소'),refs:[['a'],['b']]}
  ];
  const a=new Map(),b=new Map();
  docs.forEach((d,i)=>{rust.indexDocument(a,i,d); js.indexDocument(b,i,d)});
  assert.equal(JSON.stringify([...a]),JSON.stringify([...b]));
  const queries=['주문 취소','취소 주문','주문을 취소하는지 알려줘？','배송 🚚','주문 취소 결정 이유',
    '주문 취소 3단계','취소 설계서','화면 떨림','환불','주문 주문','결제 모듈','order 취소',
    '배송'.normalize('NFD'),'주문 취소 원본','주문 취소 취소','없는 말','🚚','취',''];
  for (const query of queries) {
    const candidates=(e,index)=>[...(e.candidates(index,{query,sorted:true})??[])];
    assert.deepEqual(candidates(rust,a),candidates(js,b));
    for(const option of [{},{match:'phrase'},{rank:'bm25'},{limit:1,offset:1},
      {proof:true,answer:true,question:query+' 현재 규칙은?',scope:'shared'}]){
      const run=e=>JSON.parse(JSON.stringify(e.search(docs,{query,related:0,...option})));
      assert.deepEqual(run(rust),run(js),query+' '+JSON.stringify(option));
    }
  }
  for(const key of ['index_keys','score','frequencies','bm_term','compare','reformulate','purpose','expand','nominal'])
    assert.ok(calls.has(key),key);
});

test('제외 상태와 부정, 과거 기록과 현재 조건, 숫자의 단위를 구분한다',()=>{
  const calls=new Set(), rust=viewer(calls), legacy=viewer();
  const docs=[
    doc('decision','current','주문 취소','## 기준\n손님은 주문 취소를 5분 이내에 할 수 있음.\n관리자는 주문 취소 금지.'),
    {...doc('decision','old','주문 취소','## 기준\n손님은 주문 취소를 15분 이내에 할 수 있음.'),
      fm:{type:'decision',status:'폐기'}},
    doc('issue','units','주문 취소','주문 취소 5개월 후 5건 처리. 주문 취소 2,500ms 이상 지연.'),
  ];
  const questions=[
    '폐기·보류 상태의 문서를 제외한 현재 주문 취소 기준은?',
    '폐기 결정 제외 금지 이유', '주문 취소 제외하지 말고 알려줘',
    '초안과 보류 및 바뀐 문서 빼고 주문 취소 규칙', '「폐기 문서 제외」의 뜻은?',
    '“취소 제외” 조건은?', '현재 규칙과 이전 결정 비교', '과거 주문 취소 기준은?',
    '5분 후 오류가 났을 때 관리자는 어떤 조건에서 취소 금지인가요?',
    '5초 지연된 상황에서 2,500ms 이상 지연되는 이유는?',
    '관리자는 주문 취소 금지인가요?', '취소를 금지하지 않는 경우는?',
    '5개 조건', '5개월 조건', '배송 실패한 뒤 손님에게는 어떤 예외가 있나요?',
  ];
  for (const question of questions) {
    const request={query:'주문 취소',question,answer:true,proof:true,scope:'shared',related:0};
    function snapshot(engine) {
      const {query,text,current,excluded}=engine.documentIntent(question,request.query);
      return JSON.parse(JSON.stringify([query,text,current,[...excluded],
        engine.needsReview(request),engine.search(docs,request)]));
    }
    assert.deepEqual(snapshot(rust),snapshot(legacy),question);
  }
  assert.deepEqual([...rust.documentIntent(questions[0]).excluded],['폐기','보류']);
  assert.equal(rust.documentIntent(questions[4]).excluded.size,0);
  assert.equal(rust.documentIntent(questions[6]).current,false);
  // Removing a status filter between terms must not create an empty BM25 term.
  const middle = {query:'주문 폐기 문서 제외 취소',question:'현재 주문 취소',proof:true,answer:true,rank:'bm25'};
  const result = rust.search(docs,middle);
  assert.equal(result.total,2);
  assert.equal(JSON.stringify(result),JSON.stringify(legacy.search(docs,middle)));
  for(const name of ['conditions','document_intent']) assert.ok(calls.has(name));
});

test('캐시 만료, 분할 경로 호환과 변경 알림의 영향 범위를 Rust에서 판정한다',()=>{
  const calls=new Set(),{cache}=viewer(calls);
  const files=['shared/주문🚚/배송.md','private/비밀.md','CLAUDE.md'].map(path=>({path}));
  const bucket=({path})=>{
    let hash=2166136261;
    for(let i=0;i<path.length;i++) hash=Math.imul(hash^path.charCodeAt(i),16777619);
    return (hash>>>24)+1;
  };
  assert.deepEqual([...cache.layout(files,true,7)],[7,512+bucket(files[0]),1024+bucket(files[1]),bucket(files[2])]);
  assert.deepEqual([...cache.layout(files,false,0)],[0,0,0,0]);
  assert.equal(cache.valid(8,10,10,true),1);
  assert.equal(cache.valid(8,10,10+86400000,true),0);
  assert.equal(cache.valid(8,11,10,true),0);
  assert.equal(cache.valid(8,10,10,false),0);
  assert.equal(cache.fresh(10,15,10,false),1);
  assert.equal(cache.fresh(10,15,10,true),0);
  assert.equal(cache.change('private/project.md',true,1,0),0);
  assert.equal(cache.change('shared/sub/주문.md',true,1,0),1);
  assert.equal(cache.change('shared/sub',true,1,0),2);
  assert.equal(cache.change('shared/.tmp/주문.md',true,1,0),0);
  for(const name of ['cache_change','cache_layout','cache_valid','resident_valid']) assert.ok(calls.has(name));
});

test('공유용 캐시와 원본의 재사용을 구분하고 긴 문서 처리 후 정의를 찾는다',()=>{
  const calls=new Set(),engine=viewer(calls);
  const rows=[{path:'shared/a.md',id:4000,stamp:'v1'},{path:'shared/b.md',id:5,stamp:'v2',redacted:true}];
  const files=[...rows,{path:'shared/c.md',stamp:'v1'}];
  assert.deepEqual([...engine.cachePlan(rows,files,true)],[2,1,1,1,2,0,0,0]);
  assert.deepEqual([...engine.cachePlan(rows,files,false)],[1,1,1,0,0,0,0,0]);
  assert.equal(engine.cachePlan([...rows,rows[0]],files,false),false);
  assert.ok(calls.has('cache_plan'));
  const definition=doc('decision','def','기억의 정의','## 정의\n> 기억은 기록으로 구성한 지식이다.\n- 확정 범위는 한 줄임');
  const lookup=()=>engine.search([definition],{query:'기억의 정의',proof:true}).sources[0][2];
  const before=lookup();
  engine.indexDocument(new Map(),1,doc('idea','long','긴 문서','가🚚나'.repeat(80000)));
  assert.equal(lookup(),before);
  assert.match(before,/지식이다/);
  assert.ok(calls.has('defines'));
});
