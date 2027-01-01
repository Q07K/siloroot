import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const html = fs.readFileSync(new URL('../viewer/template.html',import.meta.url),'utf8');
const stages = vm.runInNewContext(html.slice(html.indexOf('const planStates ='),html.indexOf('function wirePlan(')) + '\nplanStages');
const main = [['단계','작업','상태'],['0','조사','완료'],['12','화면','진행 중']];
const tasks = [['단계','세부 작업','상태'],['12','요구사항 조회','차단'],['0','기준 확인','완료'],['12','표시','대기']];

test('단계 번호로 작업을 연결하고 각 단계와 세부 작업의 상태를 독립적으로 유지한다',()=>{
  const result=stages(main,tasks);
  assert.equal(result.length,2);
  assert.equal(result[0].items[0].title,'기준 확인');
  assert.equal(result[1].state,'진행 중');
  assert.deepEqual(Array.from(result[1].items,t=>t.state),['차단','대기']);
});

test('일반 표와 중복 번호, 누락, 미등록 상태가 있는 계획은 원본으로 남긴다',()=>{
  assert.equal(stages(tasks,main),undefined);
  assert.equal(stages([...main,main[1]],tasks),undefined);
  assert.equal(stages(main,tasks.slice(0,2)),undefined);
  assert.equal(stages(main,[...tasks,['4','다른 단계','진행 중']]),undefined);
  assert.equal(stages(main,[...tasks,['0','질문','미확정']]),undefined);
  assert.equal(stages(main,[...tasks,['0','기타','완료','추가']]),undefined);
});
