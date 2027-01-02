// 이 테스트는 Codex나 모델을 실행하지 않는다. 실제 플러그인 명령과 로컬 RPC 대역만 쓴다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { installation, preparePair, prepareWorkflow, profile, preflight, smoke, observe, replayTrial } from './search-workflow.mjs';
import { classifyTrial } from './workflow-events.mjs';

const plugin = installation(process.env.SILOROOT_P2_PLUGIN || fileURLToPath(new URL('../', import.meta.url)));
const pluginId = 'siloroot@siloroot';

test('설치본 초기화, SessionStart, 세 메시지 서버, PostToolUse, 검색과 규칙 조회를 폐기용 프로젝트에서 확인', () => {
  const result = smoke(plugin);
  assert.equal(result.digest, plugin.digest);
  assert.equal(result.source, 'shared/decisions/allocation.md');
});

function meta(arm) {
  const B = arm.name === 'B';
  const skills = B ? plugin.skills.map(file => ({
    path: file, name: 'siloroot:' + path.basename(path.dirname(file)), pluginId, enabled: true
  })) : [];
  const hooks = B ? Object.entries(plugin.hooks).flatMap(([name, groups]) =>
    groups.flatMap(g => g.hooks.map(() => ({
      eventName: name[0].toLowerCase() + name.slice(1), source: 'plugin', sourcePath: plugin.hooksFile,
      pluginId, enabled: true, trustStatus: 'trusted'
    })))) : [];
  return { skills, hooks, cwd: arm.cwd, errors: [], exitCode: 0, stdout: '# pass 2\n' };
}

function mock(m) {
  return async (method, params) => {
    if (method === 'command/exec') {
      assert.equal(params.sandboxPolicy.type, 'workspaceWrite');
      assert.equal(params.sandboxPolicy.networkAccess, false);
      assert.deepEqual(params.sandboxPolicy.writableRoots, [m.cwd]);
      assert.match(params.command.join(' '), /node --test --test-reporter=tap$/);
      return { exitCode: m.exitCode, stdout: m.stdout };
    }
    assert.ok(['hooks/list','skills/list'].includes(method), method);
    assert.deepEqual(params.cwds, [m.cwd]);
    return { data: [m] };
  };
}

for (const task of ['policy','bug']) {
  test(task + ' · 양쪽 요청문, 코드, 테스트와 공유 문서가 같고 B만 설치 규칙을 받음', t => {
    const pair = preparePair(plugin,task);
    t.after(pair.close);
    const { A,B } = pair;
    assert.equal(A.prompt,B.prompt);
    assert.ok(!fs.existsSync(path.join(A.cwd,'.siloroot/config.json')));
    assert.ok(!fs.existsSync(path.join(A.env.CODEX_HOME,'AGENTS.md')));
    const common = arm => fs.readdirSync(arm.cwd, { recursive: true })
      .map(p => p.replaceAll('\\','/')).filter(p => /^(AGENTS\.md|src\/|test\/|\.siloroot\/shared\/)/.test(p))
      .filter(p => fs.statSync(path.join(arm.cwd,p)).isFile()).sort()
      .map(p => [p,fs.readFileSync(path.join(arm.cwd,p),'utf8')]);
    assert.deepEqual(common(A),common(B));
    assert.doesNotMatch(fs.readFileSync(path.join(B.cwd,'AGENTS.md'),'utf8'), /scripts\/|siloroot:/);
    assert.ok(!fs.existsSync(path.join(B.cwd,'.siloroot/state/trail')));
    assert.ok(!profile(B).args.includes('--disable'));
    assert.equal(profile(A).args.at(-1), 'plugins.siloroot@siloroot.enabled=false');
    assert.equal(profile(B).args.at(-1), 'plugins.siloroot@siloroot.enabled=true');
    assert.ok(!('CODEX_HOME' in profile(B).env));
  });
}

test('실행 전 양쪽의 권한과 셸, 스킬 경로, 훅 출처와 신뢰 상태를 검사', async t => {
  const pair = preparePair(plugin, 'policy');
  t.after(pair.close);
  function check(change) {
    const A = meta(pair.A), B = meta(pair.B);
    change?.(A,B);
    return preflight(pair,{ A: mock(A), B: mock(B) });
  }
  const audit = await check();
  assert.equal(audit.B.hooks.length,8);
  for (const name of ['preToolUse','stop']) {
    await assert.rejects(check((a,b) => b.hooks.find(h => h.eventName === name).trustStatus = 'untrusted'), /untrusted/);
  }
  assert.equal(audit.A.skills.length,0);
  await assert.rejects(check(a => a.exitCode = -1), /sandbox failed/);
  await assert.rejects(check(a => a.stdout = ''), /public tests skipped/);
  await assert.rejects(check((a,b) => a.skills = b.skills), /baseline/);
  await assert.rejects(check((a,b) => b.skills[0].enabled = false), /missing installed skill/);
  await assert.rejects(check((a,b) => b.skills[1].path = 'another-install'), /missing installed skill/);
  await assert.rejects(check((a,b) => b.hooks[0].sourcePath = 'another-install'), /origin/);
  await assert.rejects(check((a,b) => b.hooks[0].enabled = false), /missing hook/);
  for (const state of ['modified','untrusted']) {
    await assert.rejects(check((a,b) => b.hooks[0].trustStatus = state), new RegExp(state));
  }
});

function replay(observer, inject = true) {
  for (const [i, eventName] of ['sessionStart','sessionStart','userPromptSubmit','userPromptSubmit','userPromptSubmit'].entries()) {
    observer.event('hook/completed', { run: { id: String(i), source: 'plugin', sourcePath: plugin.hooksFile,
      status: 'completed', eventName, entries: i === 0 && inject ? [{ kind: 'context', text: '/siloroot:search /siloroot:context' }] : [] } });
  }
}
function command(observer, command, exitCode = 0) {
  observer.event('item/completed', { item: { type: 'commandExecution', command, status: 'completed', exitCode } });
}

test('검색 미사용과 규칙 주입 누락을 구분하고 메시지 훅은 검색으로 세지 않음', () => {
  const obs = observe(plugin);
  assert.ok(obs.result('A').valid);
  assert.ok(!obs.result('B').valid);
  replay(obs);
  obs.event('item/completed', { item: { type: 'mcpToolCall', tool: 'siloroot_turn' } });
  command(obs, 'rg --hidden --files .siloroot/shared');
  const summary = obs.result('B');
  assert.ok(summary.valid);
  assert.equal(summary.search,0);
  assert.equal(summary.generic,1);
  assert.ok(!obs.result('A').valid);
  const missing = observe(plugin);
  replay(missing,false);
  assert.ok(!missing.result('B').valid);
});

test('설치본 검색, 원문 확인, 규칙 조회, 실패와 다른 버전 실행을 분리', () => {
  const obs = observe(plugin);
  replay(obs);
  const script = path.join(plugin.root,'scripts');
  command(obs, 'node "' + script + '/search.mjs" . --query "주문"');
  command(obs, 'node "' + script + '/search.mjs" . --open shared/example.md');
  command(obs, 'node "' + script + '/context.mjs" . policy');
  command(obs, 'node "' + script + '/search.mjs" . --query none',1);
  command(obs, 'Get-Content "' + script + '/search.mjs"');
  const s = obs.result('B');
  assert.deepEqual([s.search,s.open,s.context,s.failed,s.otherInstall],[1,1,1,1,0]);
  command(obs, 'node "old/scripts/search.mjs" . --query wrong');
  assert.equal(obs.result('B').otherInstall,1);
  assert.ok(!obs.result('B').valid);
});

test('PowerShell 변수, 경로 공백, 묶음 명령의 조회와 셸 실패를 분리한다', () => {
  const root = path.join(plugin.root,'plugin copy');
  const obs = observe({...plugin,root});
  const dir = path.join(root,'scripts').replaceAll('\\','/');
  command(obs, `$s='${dir}'; node "$s/search.mjs" . --query "정책"; node "$s/context.mjs" . policy; git status`,1);
  command(obs, `$p='${dir}'; node "$p/search.mjs" . --open a.md; node "$p/search.mjs" . --open b.md`);
  command(obs, `Get-Content "${dir}/search.mjs"; Write-Output 'node script'`);
  command(obs, `pwsh.exe -Command "node \\\"${dir}/context.mjs\\\" . policy | ConvertFrom-Json"`);
  const s = obs.result('B');
  assert.deepEqual([s.search,s.context,s.open,s.failed,s.uncertain,s.otherInstall],[1,2,2,0,2,0]);
  command(obs, 'node "$p/search.mjs" . --query unknown');
  assert.equal(obs.result('B').otherInstall,1);
});

test('답변이 끝난 뒤에는 다음 호출 예약만 생략하고 실제 한도·계측 오류·미완료는 유지한다', () => {
  const obs = observe(plugin);
  const u = {totalTokens:117321,inputTokens:116516,cachedInputTokens:91919,outputTokens:805,next:24654};
  const final = {type:'agentMessage',phase:'final_answer',text:'수정하고 검사했습니다.',ms:35528};
  obs.event('item/completed',{item:{...final,phase:'commentary'}});
  assert.equal(obs.guard(u),'reserve');
  obs.event('item/completed',{item:final});
  assert.equal(obs.guard(u),undefined);
  assert.equal(obs.guard(u,490000),'limit');
  assert.equal(obs.guard({...u,totalTokens:150000,inputTokens:149195}),'limit');
  assert.equal(obs.guard(u,0,49),'limit');
  assert.equal(obs.guard({...u,outputTokens:10}),'meter');
  const record = {status:'interrupted',stop:'reserve',items:[final],usage:u,
    observed:{valid:true,injected:false},id:'2A',
    calls:[[9263,20699,20504,0,195], [15726,44196,43865,20501,331],
      [24998,68311,67737,43859,574], [33088,92667,91931,67728,736], [35535,117321,116516,91919,805]]
      .map(([ms,totalTokens,inputTokens,cachedInputTokens,outputTokens]) =>
        ({ms,totalTokens,inputTokens,cachedInputTokens,outputTokens}))};
  const grade = {fixed:true,public:true,regression:true,pass:10,checks:10};
  assert.equal(classifyTrial(record,grade).success,true);
  assert.equal(classifyTrial(record,{...grade,pass:9}).success,false);
  const archive = replayTrial(plugin,record,grade,plugin.root + '/no-trail');
  assert.equal(archive.guard,undefined);
  assert.equal(archive.status,'interrupted');
  assert.equal(archive.success,true);
  for (const change of [{items:[]},{items:[{...final,ms:35536}]},{calls:[]},{stop:'timeout'},{stop:'limit'},{error:'failure'}])
    assert.equal(classifyTrial({...record,...change},grade).completed,false);
});

test('두 실행기 연결 후 시작 훅과 실제 검색 흔적을 대조하고 임시 폴더를 정리', async () => {
  const closed = [], observers = {};
  const workflow = await prepareWorkflow(plugin, 'policy', async ({cwd,args},event) => {
    const name = args.at(-1).endsWith('true') ? 'B' : 'A';
    observers[name] = { event };
    return { rpc: mock(meta({ name,cwd })), close: () => closed.push(name) };
  });
  try {
    assert.equal(workflow.results().comparable,false);
    replay(observers.B);
    const usage = {totalTokens:120000,inputTokens:119000,cachedInputTokens:92000,outputTokens:1000,next:24000};
    assert.equal(workflow.guard('B',usage),'reserve');
    observers.B.event('item/completed',{item:{type:'agentMessage',phase:'final_answer',text:'검사 완료'}});
    assert.equal(workflow.guard('B',usage),undefined);
    assert.equal(workflow.guard('A',usage),'reserve');
    assert.equal(workflow.results().comparable,false);
    for (const o of Object.values(observers)) o.event('turn/completed',{ turn: { status: 'completed' } });
    command(observers.A,'node --test',1);
    assert.equal(workflow.results().comparable,true);
    command(observers.B, 'node "' + plugin.root + '/scripts/search.mjs" . --query 주문');
    assert.equal(workflow.results().comparable,false);
    const trail = path.join(workflow.B.cwd,'.siloroot/state/trail');
    fs.mkdirSync(trail,{recursive:true});
    fs.writeFileSync(path.join(trail,'fixture.jsonl'), '{"kind":"search","paths":[]}\n');
    assert.equal(workflow.results().comparable,true);
    command(observers.A,'Get-Location',-1);
    assert.equal(workflow.results().comparable,false);
  } finally { await workflow.close(); }
  assert.deepEqual(closed,['A','B']);
  assert.ok(!fs.existsSync(workflow.A.cwd));
});

test('신뢰하지 않은 훅이 있으면 모델 실행 단계로 넘어가지 않고 A와 B를 모두 닫음', async () => {
  let closed = 0;
  await assert.rejects(prepareWorkflow(plugin,'bug',async ({cwd,args}) => {
    const name = args.at(-1).endsWith('true') ? 'B' : 'A';
    const data = meta({name,cwd});
    if (name === 'B') data.hooks[0].trustStatus = 'untrusted';
    return { rpc: mock(data), close: () => closed++ };
  }), /untrusted/);
  assert.equal(closed,2);
});
