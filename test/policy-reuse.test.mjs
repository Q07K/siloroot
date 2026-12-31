import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { writeConfig, loadConfig } from '../lib/config.mjs';
import { resetTrail } from '../lib/trail.mjs';
import { makeProject, write } from './fixtures.mjs';

const cli = fileURLToPath(new URL('../scripts/context.mjs', import.meta.url));
const common = 'shared/conventions/common.md';
const a = 'src/a.js', b = 'test/b.js';
const session = 'dispatch';
const convention = body => '---\ntype: convention\nstatus: 사용 중\n---\n# 규칙\n' + body;
function setup() {
  const root = makeProject();
  writeConfig(root,{layout:'wrapped', schema:4,mode:'project',port:4180});
  const cfg = loadConfig(root);
  const put = (p,body) => write(cfg.docsRoot,p,body);
  const run = (targets=[a],args=[],id=session,scope='shared',expected=0) => {
    const child = spawnSync(process.execPath,[cli,root,'policy','--compact','--scope',scope,
      ...targets.flatMap(target=>['--target',target]),...args],{
        encoding:'utf8', env:{...process.env,CODEX_THREAD_ID:id,CLAUDE_SESSION_ID:''}
      });
    assert.equal(child.status,expected,child.stderr+child.stdout.slice(0,200));
    return JSON.parse(child.stdout);
  };
  put(common,convention('같은 규칙을 한 번만 전달한다.'));
  assert.ok(resetTrail(cfg,session));
  return {cfg,put,run,dir:path.join(cfg.stateDir,'trail')};
}

test('동일 메시지의 반복은 생략하고 추가 대상에는 새 규칙과 기존 규칙 경로를 전달한다',()=>{
  const {run,put,dir} = setup();
  const other = 'shared/conventions/tests.md';
  put(other,convention('<!-- siloroot:applies {"path":"test/"} -->\n회귀 검사'));
  const first = run();
  assert.match(first.rules[0].text,/한 번만/);
  const again = run();
  assert.deepEqual(again.tasks,[{target:a,reused:true}]);
  assert.deepEqual(again.rules,[]);
  const next = run([a,b]);
  assert.equal(next.tasks[0].reused,true);
  assert.equal(next.tasks[1].required.length,2);
  assert.deepEqual(next.rules[0],{path:common,reused:true});
  assert.match(next.rules[1].text,/회귀 검사/);
  const trail = fs.readFileSync(path.join(dir,session+'.jsonl'),'utf8').trim().split('\n').map(JSON.parse);
  assert.deepEqual(trail.map(e=>e.path),[common,other]);
  const state = path.join(dir,fs.readdirSync(dir).find(p=>p.startsWith('delivered-')));
  assert.doesNotMatch(fs.readFileSync(state,'utf8'),/src\/|회귀 검사|conventions/);
  assert.deepEqual(run([a],['--full']),first);
  fs.writeFileSync(state,'broken');
  assert.deepEqual(run(),first);
});

test('세션·메시지·범위·행동·대상 독자·기준일이 다르면 재사용하지 않는다',()=>{
  const {cfg,run} = setup();
  const full = r => assert.ok(r.rules[0]?.text);
  full(run());
  full(run([a],[],''));
  full(run([a],[],'another'));
  full(run([a],[],session,'workspace'));
  full(run([a],['--action','read']));
  full(run([a],['--audience','개발']));
  full(run([a],['--as-of','2025-01-02']));
  full(run());
  assert.equal(run().tasks[0].reused,true);
  assert.ok(resetTrail(cfg,session,Date.now()+1));
  full(run());
  assert.equal(run([a],['--watch']).tasks[0].watching,true);
});

test('규칙과 의존의 변경, 누락, 잘림, 불확실한 적용은 이전 결과에 가려지지 않는다',()=>{
  const {put,run} = setup();
  const dependency = 'shared/design/input.md';
  const design = '---\ntype: design\nstatus: 확정\n---\n# 입력\n';
  put(dependency,design+'1');
  put(common,convention('<!-- siloroot:depends '+dependency+' -->\n이전 규칙'));
  run();
  assert.equal(run().tasks[0].reused,true);
  put(dependency,design+'2');
  assert.ok(run().rules[0].text);
  put(common,convention('변경 규칙'));
  assert.match(run().rules[0].text,/변경 규칙/);
  put(common,convention('가'.repeat(1800)));
  for(let i=0;i<2;i++) assert.equal(run().rules[0].truncated,true);
  put(common,convention('<!-- siloroot:applies {"path":"../"} -->'));
  for(let i=0;i<2;i++) assert.ok(run([a],[],session,'shared',4).tasks[0].unresolved.length);
  put(common,'x'.repeat(2097153));
  assert.equal(run([a],[],session,'shared',3).partial,true);
});
