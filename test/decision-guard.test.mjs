// 모델 없이 두 플러그인의 동기 명령과 임시 작업 공간만 사용한다.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { makeProject, write } from './fixtures.mjs';
import { loadConfig, writeConfig } from '../lib/config.mjs';
import { appendTrail } from '../lib/trail.mjs';
import { digest } from '../lib/documents.mjs';
import { guard, snapshot, compare } from '../lib/decision-guard.mjs';

const repo = fileURLToPath(new URL('../',import.meta.url));
const rule = 'shared/decisions/window.md', design = 'shared/design/dispatch.md';
const local = p=>'.siloroot/'+p;
const target = 'src/settings.json';
const doc = (type,body,status='확정') => ['---','type: '+type,'status: '+status,'created: 2026-01-01','---','# 규칙',body].join('\n');
const decision = doc('decision','배차는 17분 뒤 시작한다.');
const call = (cwd,tool_name,tool_input={},session_id='session')=>({
  hook_event_name:'PreToolUse',cwd,tool_name,tool_input,session_id
});
const edit = (cwd,file_path)=>call(cwd,'Edit',{file_path});
const bash = root=>call(root,'Bash',{command:'echo hello'});
const stop = (cwd,stop_hook_active=false)=>({cwd,session_id:'session',stop_hook_active,hook_event_name:'Stop'});
const denied = out=>assert.equal(out?.hookSpecificOutput?.permissionDecision,'deny');
const patch = (cwd,...lines)=>call(cwd,'apply_patch',{command:['*** Begin Patch',...lines,'*** End Patch'].join('\r\n')});
function project(t) {
  const root = makeProject();
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  writeConfig(root,{schema:4,layout:'wrapped',mode:'project'});
  write(root,local(rule),decision);
  write(root,local(design),doc('design','설정은 '+String.fromCharCode(96)+target+String.fromCharCode(96)+'에 있다.').replace('type: design','type: design\nrelated: ['+rule+']'));
  write(root,target,'{"dispatch":{"minutes":17}}');
  return root;
}
function setChecks(root,checks) {
  write(root,'.siloroot/guard.json',JSON.stringify({version:1,checks}));
}
const jsonCheck = {target,rule,keys:['dispatch','minutes'],equals:17};

for (const host of ['codex-hooks.json','hooks.json']) {
  test(host+' 실제 등록된 명령이 확정 문서 편집을 거부하고 셸 변경을 종료 전에 발견',async t=>{
    const root = project(t);
    const { hooks } = JSON.parse(fs.readFileSync(path.join(repo,'hooks',host)));
    function invoke(input) {
      const groups = hooks[input.hook_event_name].filter(g=>!g.matcher||new RegExp(g.matcher).test(input.tool_name));
      const hook = groups.flatMap(g=>g.hooks).find(h=>JSON.stringify(h).includes('guard.mjs'));
      assert(hook && !hook.async);
      assert.equal(hook.timeout,60);
      const args = hook.args?.map(a=>a.replace('$'+'{CLAUDE_PLUGIN_ROOT}',repo));
      const r = spawnSync(hook.command,args||[],{shell:!args,cwd:root,input:JSON.stringify(input),
        env:{...process.env,PLUGIN_ROOT:repo,CLAUDE_PROJECT_DIR:root},encoding:'utf8',timeout:6000,windowsHide:true});
      assert.equal(r.status,0,r.stderr||r.error?.message);
      return r.stdout.trim()?JSON.parse(r.stdout):undefined;
    }
    assert.equal(invoke(bash(root)),undefined);
    const request = host.startsWith('codex') ? patch(root,'*** Update File: '+local(rule),'@@','-a','+b') :
      edit(root,path.join(root,local(rule)));
    denied(invoke(request));
    assert.equal(fs.readFileSync(path.join(root,local(rule)),'utf8'),decision);
    write(root,local(rule),doc('decision','새 값'));
    const result = invoke(stop(root));
    assert.equal(result.decision,'block');
    assert.match(result.systemMessage,/window\.md/);
    assert(!result.reason.includes('window.md'));
    assert(!result.reason.includes('새 값'));
    assert(!invoke(stop(root,true)).decision);
  });
}

test('다중 패치, 이동 대상, 하위 폴더, 절대 경로, 비활성화와 삭제 보호',async t=>{
  const root = project(t);
  const file = local(rule);
  for (const action of ['Add File','Delete File','Move to','Update File'])
    denied(await guard(patch(root,'*** Update File: src/other.js','*** '+action+': '+file)));
  for (const tool of ['Write','MultiEdit','Edit'])
    denied(await guard(call(path.join(root,'src'),tool,{file_path:'../'+local(design)})));
  denied(await guard(edit(root,path.resolve(root,file))));
  denied(await guard(edit(root,'.siloroot/guard.json')));
  assert.equal(await guard(edit(root,'src/unrelated.mjs')),undefined);
  write(root,file,decision.replace('확정','바뀜'));
  fs.unlinkSync(path.resolve(root,local(design)));
  assert.equal((await guard(stop(root))).decision,'block');
  denied(await guard(edit(root,file)));
});

test('명시한 적용 범위는 실제 읽기 흔적을 요구하고 단순 검색 결과와 다른 세션은 제외',async t=>{
  const root = project(t);
  const cfg = loadConfig(root);
  write(root,local(rule),decision+'\n<!-- siloroot:applies {"path":"src/","action":"edit"} -->');
  const pre = edit(root,'src/other.mjs');
  denied(await guard(pre));
  appendTrail(cfg,'session',[{kind:'search',paths:[rule]}]);
  appendTrail(cfg,'other',[{kind:'read',path:rule}]);
  denied(await guard(pre));
  appendTrail(cfg,'session',[{kind:'read',path:rule,source:'policy'}]);
  assert.equal(await guard(pre),undefined);
  assert.equal(await guard(edit(root,'src-old/foo.mjs')),undefined);
});

test('적용 범위가 없어도 경로를 인용한 설계에서 직접 연결된 결정까지 안내. 원문과 개인 자료 노출 없음',async t=>{
  const root = project(t);
  write(root,'.siloroot/private/decisions/hidden.md',doc('decision',target));
  const out = (await guard(edit(root,target))).hookSpecificOutput;
  assert.equal(out.permissionDecision,undefined);
  assert.match(out.additionalContext,/window\.md/);
  assert.match(out.additionalContext,/dispatch\.md/);
  assert.doesNotMatch(out.additionalContext,/17분|hidden/);
  assert.equal(await guard(stop(root)),undefined);
});

test('승격·새 확정은 재검토하고 제안과 개인 문서 변경은 허용한다',async t=>{
  const root = project(t);
  const draft = local('shared/decisions/change.md');
  assert.equal(await guard(edit(root,draft)),undefined);
  write(root,draft,doc('decision','검토 중','제안'));
  write(root,'.siloroot/private/decisions/change.md',decision);
  assert.equal(await guard(stop(root)),undefined);
  write(root,draft,decision);
  assert.match((await guard(stop(root))).systemMessage,/change\.md/);
});

test('구현 값 위반, 기준과 구현 동시 변경, 검사 삭제를 각각 검출',async t=>{
  const root = project(t);
  setChecks(root,[jsonCheck]);
  await guard(bash(root));
  assert.equal(await guard(stop(root)),undefined);
  write(root,target,'{"dispatch":{"minutes":29}}');
  assert.match((await guard(stop(root))).systemMessage,/settings\.json/);
  setChecks(root,[{...jsonCheck,equals:29}]);
  write(root,local(rule),decision.replace('17','29'));
  const out = await guard(stop(root));
  assert.match(out.systemMessage,/configChanged":true/);
  assert.match(out.systemMessage,/window\.md/);
  fs.unlinkSync(path.join(root,'.siloroot/guard.json'));
  assert.equal((await guard(stop(root))).decision,'block');
});

test('검사 설정은 프로젝트 밖과 개인 파일을 읽지 않고 손상과 누락을 통과시키지 않음',async t=>{
  const root = project(t), cfg = loadConfig(root);
  for (const name of ['../a','/temp/a','.siloroot/private/a','C:\\test','src/../x','.git/config']) {
    setChecks(root,[{...jsonCheck,target:name}]);
    await assert.rejects(snapshot(cfg));
  }
  setChecks(root,[jsonCheck]);
  for (const body of ['bad json','{}','{"dispatch":{"minutes":"17"}}']) {
    write(root,target,body);
    assert.equal((await snapshot(cfg)).violations.length,1);
  }
  fs.unlinkSync(path.resolve(root,target));
  assert.equal((await snapshot(cfg)).violations.length,1);
});

test('검사 CLI는 독립 기준, 일치, 불일치, 미검증을 구분',t=>{
  const root = project(t);
  const run = (mode,...extra)=>spawnSync(process.execPath,[path.join(repo,'scripts/guard.mjs'),mode,root,...extra],
    {cwd:root,encoding:'utf8',timeout:6000});
  assert.equal(run('check').status,5);
  const css = 'src/theme.css';
  write(root,css,'--key: #b4b4b4;');
  setChecks(root,[{target:css,rule,contains:'--key: #b4b4b4;'}, {target:css,rule,excludes:'legacy'}]);
  const baseline = run('snapshot');
  assert.equal(baseline.status,0,baseline.stderr);
  const file = write(root,'base.json',baseline.stdout);
  assert.equal(run('check',file).status,0);
  write(root,css,'--key: #000; /* legacy */');
  const result = run('check',file);
  assert.equal(result.status,4);
  assert.equal(JSON.parse(result.stdout).violations.length,2);
  write(root,'base.json','{}');
  assert.equal(run('check',file).status,2);
});

test('동시 시작은 같은 기준을 유지하고 손상된 기준은 덮어쓰지 않는다',async t=>{
  const root = project(t);
  const all = await Promise.all(Array.from({length:4},()=>guard(bash(root))));
  assert(all.every(x=>x===undefined));
  const file = path.join(root,'.siloroot/state/guard',digest('session')+'.json');
  const {data} = JSON.parse(fs.readFileSync(file));
  assert.equal(compare(data,await snapshot(loadConfig(root))).status,'unverified');
  assert(!JSON.stringify(data).includes('17분'));
  fs.writeFileSync(file,'{}');
  denied(await guard(edit(root,local(rule))));
  assert.equal((await guard(stop(root))).decision,'block');
});

test('일반 폴더, 홈과 이전 스키마는 관여하지 않는다',async t=>{
  const root = makeProject();
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  assert.equal(await guard(bash(root)),undefined);
  writeConfig(root,{mode:'home',schema:4,layout:'wrapped'});
  assert.equal(await guard(bash(root)),undefined);
  writeConfig(root,{mode:'project',schema:2,layout:'wrapped'});
  assert.equal(await guard(bash(root)),undefined);
});

test('설치본과 작업 공간 버전 차이는 한 번만 알리고 기존 설정을 보존',async t=>{
  const root = project(t);
  writeConfig(root,{mode:'project',schema:4,layout:'wrapped',plugin:'0.0.1'});
  assert.match((await guard(bash(root))).systemMessage,/버전/);
  assert.equal(await guard(bash(root)),undefined);
  assert.equal(loadConfig(root).plugin,'0.0.1');
});

test('새 확정 직접 작성도 거부하지만 별도 제안은 허용한다',async t=>{
  const root = project(t);
  const file_path = local('shared/decisions/replacement.md');
  const add = text=>patch(root,'*** Add File: '+file_path,...text.split('\n').map(l=>'+'+l));
  denied(await guard(add(decision)));
  denied(await guard(call(root,'Write',{file_path,content:decision})));
  assert.equal(await guard(add(doc('decision','제안 내용','제안'))),undefined);
  assert.equal(await guard(call(root,'Write',{file_path,content:doc('decision','수정 내용','제안')})),undefined);
});

test('설정 없는 기존 설계 표에서 사라진 코드 값은 행 번호와 함께 재검토. 다른 파일은 제외',async t=>{
  const root = project(t);
  const tick = String.fromCharCode(96);
  const quote = s=>tick+s+tick;
  const table = ['| 속성 | 기준 |','|---|---|','| '+quote('batch')+' | '+quote('Q4-fast')+' |'].join('\n');
  write(root,local(rule),doc('decision',table));
  write(root,target,'{"batch":"Q4-fast"}');
  const cfg = loadConfig(root);
  const initial = await snapshot(cfg);
  assert.equal(initial.checks.length,0);
  assert.equal(initial.evidence.rows.length,1);
  assert(!JSON.stringify(initial).includes('Q4-fast'));
  await guard(bash(root));
  write(root,'src/other.json','{}');
  assert.equal(await guard(stop(root)),undefined);
  write(root,target,'{"batch":"Q4-slow"}');
  const diff = compare(initial,await snapshot(cfg));
  assert.deepEqual(diff.recheck,[{rule,target,line:9}]);
  assert.equal(diff.violations.length,0);
  assert.equal((await guard(stop(root))).decision,'block');
  const repeat = await guard(stop(root));
  assert(!repeat.decision && repeat.systemMessage);
  write(root,target,'{"batch":"Q4-fast"}');
  assert.equal(await guard(stop(root)),undefined);
  write(root,target,'{}');
  assert.equal((await guard(stop(root))).decision,'block');
});
