import test from 'node:test';
import assert from 'node:assert/strict';
import { createSearch } from '../lib/search.mjs';
import { answerPayload } from '../lib/search-answer.mjs';

function doc(type, file, title, body, refs = []) {
  return {path:'shared/'+type+'s/'+file+'.md', title, text:'# '+title+'\n'+body,
    fm:{type,status:type === 'issue' ? '해결' : '확정'}, refs};
}
const ask = (docs,query,opts={}) => answerPayload(createSearch().search(docs, {
  query,question:query,scope:'shared',proof:true,answer:true,related:0,focused:true,...opts,
}));

test('종류를 나타내는 말까지 본문에 있는 문서보다 요청한 종류의 제목을 먼저 보낸다', () => {
  for (const [type,suffix] of [['plan','작업 순서'],['plan','구현 단계'],['decision','채택 근거'],
    ['decision','결정 기록'],['requirement','기능 명세'],['design','설계안']]) {
    const query = '자료 복원 '+suffix;
    const other = doc(type,'other','자료 백업',query);
    const original = doc(type,'original','자료 복원 절차','자료 복원은 디스크에서 시작함');
    const docs = [other,original];
    const first = ask(docs,query,{limit:1});
    assert.equal(first.hits[0],original.path,suffix);
    assert.equal(ask(docs,query,{revision:first.revision,offset:1}).hits[0],other.path);
    assert.equal(ask(docs,query,{match:'all'}).hits[0],other.path);
  }
});

test('주제가 같은 요구사항의 목표와 결정의 채택 내용을 구분한다', () => {
  const req = doc('requirement','screen','자료 복원 화면','## 결과\n자료 복원 배포\n## 목표\n자료 복원 절차 단축');
  const decision = doc('decision','screen','자료 복원 방식','## 맥락\n자료 복원 논의\n## 정한 것\n자료 복원 자동화');
  const {sources} = ask([decision,req],'자료 복원');
  for (const text of ['자료 복원 절차 단축','자료 복원 자동화']) assert.ok(sources.some(r=>r[2]===text));
});

test('번호가 붙은 평가 문항은 원본을 밀지 않고 이력 조회에는 남는다', () => {
  const report = doc('decision','a','측정 결과','12번 파일 복제 문항은 오답', [['x'],['y']]);
  const original = doc('decision','z','백업 방식','파일 복제 규칙');
  assert.deepEqual(ask([report,original],'파일 복제').hits,[original.path,report.path]);
  assert.equal(ask([report,original],'파일 복제',{types:['decision']}).hits[0],report.path);
});

test('집계 중복 질문은 제목의 대상과 파일명의 count가 일치해야 보충한다', () => {
  const original = doc('issue','item-count','상품이 두 번 잡힌다','같은 상품이 두 개로 잡힘');
  const other = doc('issue','view-count','조회 통계','열람 기록');
  const query = '판매 기록 상품 수 중복';
  const docs = [original,other,...Array.from({length:6},(_,i)=>doc('decision','r'+i,'절차 '+i,query))];
  const result = ask(docs,query);
  assert.equal(result.hits[0],original.path);
  assert.ok(!result.hits.includes(other.path));
  assert.ok(!ask(docs,query,{rewrite:false}).hits.includes(original.path));
});

test('발생 버전 바로 다음 수정 버전과 원문 행 번호를 보존한다', () => {
  const issue = doc('issue','file','파일 변환','변환 오류는 1.0.0부터 발생했다.\n1.1.0에서 수정했다.');
  const query = issue.title;
  assert.deepEqual(ask([issue],query,{question:'파일 변환 오류를 고친 버전은?'}).sources.map(r=>r[1]),[2,3]);
  assert.deepEqual(ask([issue],query,{question:'파일 변환 오류는 몇 버전부터 발생했어?'}).sources.map(r=>r[1]),[2]);
});

test('부정 조건이 담긴 근거와 바로 옆의 버전을 함께 보낸다', () => {
  const issue = doc('issue','pack','저장 오류','- 묶음에 파일이 없어 저장 오류가 난다.\n- 2.1.0부터 묶음에 파일이 없었다.');
  const result = ask([issue],issue.title,{question:'묶음에 파일이 없어 오류가 난 건 몇 버전부터야?'});
  assert.ok(result.sources.some(r=>r[2].includes('2.1.0')));
  assert.ok(result.sources.some(r=>r[2].includes('없')));
});

test('다른 절과 별도 항목의 버전, 주석은 보충하지 않는다', () => {
  for (const next of ['## 2.0.1 수정','- 2.0.1에서 수정했다.','<!-- 2.0.1에서 수정했다. -->','다른 장치는 2.0.1에서 수정했다.']) {
    const issue = doc('issue','file','파일 변환','파일 변환은 1.0.0부터 중단됐다.\n'+next);
    assert.ok(!ask([issue],issue.title,{question:'파일 변환을 고친 버전은?'}).sources.some(r=>r[2].includes('2.0.1')),next);
  }
});
