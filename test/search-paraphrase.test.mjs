import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createSearch } from '../lib/search.mjs';
import { searchWorkspace } from '../lib/search-index.mjs';
import { writeConfig, loadConfig } from '../lib/config.mjs';
import { makeProject, write } from './fixtures.mjs';

const query = {query:'바깥 창',question:'일몰에 바깥 창을 닫아도 되는 때는?',scope:'shared',
  proof:true,answer:true,compact:true,focused:true,related:0};
const source = (refs=[['shared/b.md']]) => ({path:'shared/a.md',title:'바깥 창 문의',
  text:'# 바깥 창 문의\n이전 안내 오류를 정정함.',fm:{status:'해결',type:'issue'},refs,hash:'a'});
const target = (path='shared/b.md',status='확정') => ({path,title:'외부 차양',hash:path,
  text:'# 외부 차양\n~~~\n외부 차양은 53분 이상 무조건 허용한다.\n~~~\n<!-- 외부 차양 33분 허용 -->\n외부 차양은 8분 이상이면 허용한다.',
  fm:{type:'decision',status},refs:[]});
const run=(docs,extra={})=>createSearch().search(docs,{...query,...extra});
test('현장 표현을 쓴 문서에서 연결된 확정 규칙의 실제 행을 찾고 다음 쪽을 유지한다',()=>{
  const docs=[source(),target()];
  const r=run(docs);
  assert.equal(r.status,'확정');
  assert.deepEqual(r.sources,[[1,6,'외부 차양은 8분 이상이면 허용한다.']]);
  assert.equal(r.nextOffset,1);
  assert.equal(run(docs,{offset:1,revision:r.revision}).hits[0].path,'shared/a.md');
});
test('폴더와 영역, 상태, 명시 조건을 우회하지 않으며 재귀로 연결을 따라가지 않는다',()=>{
  const indirect=target('shared/b.md','해결'); indirect.refs=[['shared/c.md']];
  for(const [docs,opts] of [
    [[source([['private/b.md']]),target('private/b.md')],{}],
    [[source([['shared/rules/b.md']]),target('shared/rules/b.md')],{folder:'shared/notes'}],
    [[source(),target('shared/b.md','보류')],{}],
    [[source(),target()],{must:['안전 승인']}],
    [[source(),target()],{question:query.question+' 88분 이상'}],
    [[source(),target()],{question:query.question+' 폐쇄 금지'}],
    [[source(),target()],{expand:false}],
    [[source(),indirect,target('shared/c.md')],{}]
  ]) assert(!run(docs,opts).hits.some(h=>h.status==='확정'));
});
test('경쟁하는 두 규칙 중 하나를 단독 근거로 확정하지 않는다',()=>{
  const r=run([source([['shared/b.md'],['shared/c.md']]),target(),target('shared/c.md')]);
  assert.equal(r.status,undefined);
});
test('디스크 색인의 related와 경로 참조 모두 직접 검색과 같은 근거 행을 돌려준다',async()=>{
  const root=makeProject();
  writeConfig(root,{layout:'wrapped',mode:'project',schema:4,port:4180});
  const cfg=loadConfig(root);
  for (const link of ['related: [shared/b.md]','']) {
    write(cfg.docsRoot,'shared/a.md',['---','type: issue','status: 해결',link,'---','# 바깥 창 문의',
      link?'안내를 수정함.':'근거는 `shared/b.md`에 있음.'].join('\n'));
    write(cfg.docsRoot,'shared/b.md','---\ntype: decision\nstatus: 확정\n---\n'+target().text);
    const r=await searchWorkspace(cfg,query);
    assert.deepEqual(r.result.sources,[[1,10,'외부 차양은 8분 이상이면 허용한다.']]);
    assert.deepEqual(r.result,(await searchWorkspace(cfg,query,{cache:false})).result);
  }
});

test('입장 시간 질문에는 같은 절의 동행인보다 시각을 밝힌 행을 고른다', () => {
  const docs = [{ ...target(), title: '동쪽 회관', text: '# 동쪽 회관\n## 이용 시간\n- 입장 시 이름을 남긴다.\n- 동쪽 회관은 오전 10시부터 이용한다. 공휴일은 쉰다.' }];
  const res = run(docs, {query:'동쪽 회관',question:'동쪽 회관에 입장 가능한 시간과 예외는?'});
  assert.equal(res.sources[0][1], 4);
  assert.equal(run(docs, {query:'동쪽 회관',question:'입장 때 이름을 어떻게 하나?', must:['이름']}).sources[0][1], 3);
});

test('표에 설명만 제시해도 열과 설명이 함께 맞는 행을 우선한다', () => {
  const docs = [{ ...target(), title:'물품 분류', text:'# 물품 분류\n물품 분류의 목적과 보관 위치\n| 구분 | 설명 | 보관 위치 |\n| --- | --- | --- |\n| A | 반납 대기 | 창고 |\n| B | 포장 완료 | 운송장 옆 |' }];
  const res = run(docs, {query:'물품 분류',question:'반납 대기 중인 물품 분류와 보관 위치는?'});
  assert.ok(res.sources.some(r=>r[1]===5));
});
