import test from 'node:test';
import assert from 'node:assert/strict';
import { createSearch } from '../lib/search.mjs';
import { answerPayload } from '../lib/search-answer.mjs';

function doc(path,title,text,type='issue',status='해결') {
  return {path:'shared/'+path+'.md', title, text:'# '+title+'\n'+text,
    fm:{type,status}, refs:[]};
}
const ask = (docs,query,opts={}) => createSearch().search(docs, {
  query,question:query,scope:'shared',proof:true,answer:true,compact:true,related:0,focused:true,...opts,
});
const request = '드래그 지연';
const original = doc('issues/drag-release-lag','물체를 놓으면 화면이 늦게 멈춘다','화면이 늦게 멈추는 원인을 조사했다.');
const repeats = Array.from({length:10},(_,i)=>doc('issues/log-'+i,'작업 '+i,'드래그 지연을 별도 측정했다.'));

test('본문 일치가 많아도 영문 파일명으로 찾은 원본과 그 본문을 함께 보낸다', () => {
  const docs = [...repeats,original];
  const first = ask(docs,request);
  const payload = answerPayload(first);
  assert.equal(payload.hits[0],original.path);
  assert.equal(payload.titles[0],original.title);
  assert.ok(payload.sources.some(([n,line]) => n===1 && line===2));
  const next = ask(docs,request,{revision:first.revision,offset:first.nextOffset,limit:20});
  const paths = [...first.hits,...next.hits].map(h=>h.path);
  assert.equal(new Set(paths).size,docs.length);
  assert.deepEqual(paths,ask(docs,request,{focused:false,limit:20}).hits.map(h=>h.path));
});

test('정확한 제목과 필터·원래 질의·명시적인 검색 방식을 지킨다', () => {
  const exact = doc('issues/exact',request,'직접 일치');
  const docs = [...repeats,original];
  assert.equal(ask([...docs,exact],request).hits[0].path,exact.path);
  for (const opts of [{match:'all'}, {match:'phrase'}, {rank:'bm25'}, {expand:false},
    {rewrite:false}, {types:['issue']}, {statuses:['해결']}, {must:['측정했다']},
    {originalQuery:'화면 지연'}, {folder:'issues'}]) {
    assert.ok(!ask(docs,request,opts).hits.some(h=>h.path===original.path),JSON.stringify(opts));
  }
  const hidden = {...original,path:'private/drag-lag.md'};
  const replaced = {...original,fm:{type:'decision',status:'바뀜'}};
  assert.ok(!ask([...repeats,hidden,replaced],request).hits.some(h => h.path===hidden.path || h.path===original.path));
});

test('상호 참조와 제목·파일명이 일치하는 요구사항만 아이디어에서 복구한다', () => {
  const idea=doc('ideas/sample','현장 확인','실제 지식 기록','idea','진행 중');
  const req=doc('requirements/sample',idea.title,'현장 확인 절차','requirement','진행 중');
  idea.fm.tags=['검증'];
  idea.refs=[[req.path]];
  req.refs=[[idea.path]];
  const rows = [...repeats.map(r=>({...r,text:'지식 검증 자료'})),idea];
  const first = r=>ask([...rows,r],'지식 검증').hits[0].path;
  assert.equal(first(req),req.path);
  assert.notEqual(first({...req,refs:[]}),req.path);
  assert.notEqual(first({...req,title:'다른 요구'}),req.path);
});

test('후보가 흔한 단어만으로는 별도 검색을 펼치지 않는다', () => {
  const calls=[];
  const select = q=>{calls.push(q);return repeats;};
  select.estimate=()=>10000;
  createSearch().search(repeats,{query:request,question:request,answer:true,proof:true,related:0},undefined,select);
  assert.ok(calls.every(q=>q.includes(' ')));
});

const subject = '북쪽 회관';
function lookup(lines,question,opts={}) {
  return answerPayload(ask(lines.map((body,i)=>doc('decisions/'+i,subject,body,'decision','확정')),subject,
    {question:subject+question,...opts}));
}
test('나란히 선언한 독립 속성 외의 규칙·예외·절·반복은 자동 충돌을 확정하지 않는다', () => {
  const pair=['야간 정원은 10명이다.\n주간 정원은 20명이다.','주간 정원은 20명이다.\n야간 정원은 12명이다.'];
  const conflict=lookup(pair,'의 야간 정원은?');
  assert.equal(conflict.warning,'conflict');
  assert.match(conflict.caution,/충돌/);
  assert.deepEqual(conflict.sources.map(r=>r[1]).sort(),[2,3]);
  for(const line of ['## 1층','다만 주간 정원은 7명이다.','야간 정원은 5명이다.','운영 방침을 따름']) {
    const r=lookup([pair[0],line+'\n야간 정원은 12명이다.'],'의 야간 정원은?');
    assert.equal(r.caution,undefined,line);
  }
  assert.equal(lookup(['대여 시간은 2시간이다.\n정원은 6명이다.',
    '대여 시간은 120분이다.\n정원은 5명이다.'],'의 대여 시간은?').conflict,undefined);
});

test('반대 동작의 수량과 창구 위치를 질문 대상의 수량으로 전달하지 않는다', () => {
  const q='에서 몇 권을 빌릴 수 있어?';
  const line=subject+' 안내. 반납은 최대 8권이다. 대출은 3층에서 한다.';
  assert.deepEqual(lookup([line],q).check,[[1,2]]);
  assert.deepEqual(lookup([line],q,{focused:false}).sources,[[1,2,line]]);
  for(const part of ['대출은 6권이다.','대출도 같은 한도다.','대출은 무제한이다.']) {
    const r=lookup([line.split('대출')[0]+part],q);
    assert.ok(r.sources.some(x=>x[2].includes(part)),part);
  }
});

test('조사와 요청 어미가 있어도 다른 기한과 혼동하지 않는다', () => {
  const line = subject+' 안내. 접수 마감일은 3일이다. 환불은 창구에서 한다.';
  for(const tail of ['을 찾아줘.','을 알려주세요.',' 좀 알려줘']) {
    assert.deepEqual(lookup([line],'의 환불 마감일'+tail).check,[[1,2]]);
  }
});

test('버전과 개수를 명시한 옵션은 해당 값이 있는 원문으로 확인한다', () => {
  const d=doc('issues/install','모듈 설치','모듈 설치 비교 자료는 1.0.0이다.\n그때 최신은 2.1.4다.');
  assert.ok(ask([d],'모듈 설치',{question:'당시 최신판은 몇 버전이었어?'}).sources.some(r=>r[1]===3));
  const e=doc('decisions/config','후보 검색','후보 검색은 --view를 쓴다.\n후보를 넓히려면 --limit 7을 쓴다.','decision','확정');
  assert.ok(ask([e],'후보 검색',{question:'후보를 일곱 개로 넓히는 옵션은?'}).sources.some(r=>r[1]===3));
});
