// P2의 준비와 계측만 담당한다. 모델 세션은 만들지 않는다.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { workflowTask } from './fixtures/search-workflow.mjs';
import { toolCalls, isFinal, budgetStop, classifyTrial } from './workflow-events.mjs';

const pluginId = 'siloroot@siloroot';
const read = file => fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '');
const json = file => JSON.parse(read(file));
const slash = s => s.replaceAll('\\', '/');
const events = { sessionStart: 2, userPromptSubmit: 3, preToolUse: 1, postToolUse: 1, stop: 1 };

export function installation(root) {
  root = fs.realpathSync(root);
  const manifest = json(path.join(root, '.codex-plugin/plugin.json'));
  assert.equal(manifest.name, 'siloroot');
  const hooksFile = path.join(root, manifest.hooks);
  const hooks = json(hooksFile).hooks;
  const servers = json(path.join(root, manifest.mcpServers)).mcpServers;
  const skills = ['search','context'].map(name => path.join(root, manifest.skills, name, 'SKILL.md'));
  const digest = createHash('sha256');
  for (const name of ['.codex-plugin', 'hooks', 'skills', 'lib', 'scripts', 'templates']) {
    const folder = path.join(root, name);
    for (const rel of fs.readdirSync(folder, { recursive: true }).sort()) {
      const file = path.join(folder, rel);
      if (fs.statSync(file).isFile()) digest.update(name + '/' + slash(rel) + '\0').update(fs.readFileSync(file));
    }
  }
  return { root, version: manifest.version, digest: digest.digest('hex'), hooksFile, hooks, servers, skills };
}

function run(arm, args, input = '', cwd = arm.cwd) {
  const env = { ...process.env, ...arm.env, CLAUDE_PROJECT_DIR: '', CLAUDE_SESSION_ID: '', CODEX_THREAD_ID: '' };
  // 상위 테스트 실행기 변수가 남아 있으면 자식 node --test가 파일을 건너뛴다.
  delete env.NODE_TEST_CONTEXT;
  return execFileSync(process.execPath, args, {
    cwd, input, env,
    timeout: 15000, windowsHide: true, encoding: 'utf8'
  });
}

function write(root, rel, data) {
  const file = path.join(root, rel);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, data, { flag: 'wx' });
}

// init과 훅의 상태는 모두 일회용 홈에 둔다. A에도 초기화가 만든 공유 문서를 그대로 복사한다.
export function preparePair(plugin, task) {
  const { files, prompt } = workflowTask(task);
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'silo-p2-'));
  const close = () => fs.rmSync(base, { recursive: true, force: true, maxRetries: 5 });
  function arm(name) {
    const user = path.join(base, name);
    const cwd = path.join(user, 'project');
    const env = { SILOROOT_USER_DIR: user, CODEX_HOME: path.join(user, '.codex') };
    fs.mkdirSync(cwd, { recursive: true });
    fs.mkdirSync(env.CODEX_HOME);
    return { name, cwd, env, prompt };
  }
  try {
    const A = arm('A'), B = arm('B');
    const init = path.join(plugin.root, 'scripts/init.mjs');
    run(B, [init, B.cwd, '--home', path.join(B.env.SILOROOT_USER_DIR, 'home'), '--home-access', 'skip']);
    const config = json(path.join(B.cwd, '.siloroot/config.json'));
    assert.equal(config.plugin, plugin.version);
    assert.equal(config.mode, 'project');
    assert.match(read(path.join(B.env.CODEX_HOME, 'AGENTS.md')), /siloroot:start/);
    const shared = '.siloroot/shared';
    fs.cpSync(path.join(B.cwd, shared), path.join(A.cwd, shared), { recursive: true });
    for (const p of [A,B]) for (const [file, text] of Object.entries(files)) write(p.cwd, file, text);
    return { A, B, plugin, close };
  } catch (error) { close(); throw error; }
}

// 실제 모델 평가와 별개인 폐기용 사본에서만 실행한다. 검색 색인과 흔적을 본 평가로 넘기지 않는다.
export function smoke(plugin) {
  const pair = preparePair(plugin, 'policy');
  try {
    const { A, B } = pair;
    const input = { cwd: B.cwd, session_id: 'p2-check', turn_id: 'turn-1' };
    const invoke = (script, ...args) => JSON.parse(run(B, [path.join(plugin.root, 'scripts', script), '.', ...args]));
    for (const arm of [A,B]) assert.match(run(arm, ['--test', '--test-reporter=tap']), /# pass 2\b/);
    for (const [i, name] of ['search','context'].entries()) assert.ok(read(plugin.skills[i]).includes(name + '.mjs'));
    const hook = (event, file, extra = {}) => {
      const handlers = plugin.hooks[event].flatMap(g => g.hooks);
      const handler = handlers.find(h => h.command?.includes("'" + file + "'"));
      assert.ok(handler, file);
      const match = /^node -e "([^"]+)"(?: -- --max-chars (\d+))?$/.exec(handler.command);
      assert.ok(match, handler.command);
      const args = ['-e', match[1], ...(match[2] ? ['--', '--max-chars', match[2]] : [])];
      return run({ ...B, env: { ...B.env, PLUGIN_ROOT: plugin.root } }, args,
        JSON.stringify({ ...input, hook_event_name: event, ...extra }));
    };
    const rules = JSON.parse(hook('SessionStart', 'rules.mjs')).hookSpecificOutput.additionalContext;
    assert.match(rules, /\/siloroot:search/);
    assert.match(rules, /\/siloroot:context/);
    const convention = 'P2 local convention';
    write(B.cwd, '.siloroot/shared/conventions/check.md', '---\ntype: convention\nstatus: 사용 중\n---\n# ' + convention);
    assert.ok(JSON.parse(hook('SessionStart', 'conventions.mjs')).hookSpecificOutput.additionalContext.includes(convention));

    const prompts = plugin.hooks.UserPromptSubmit.flatMap(g => g.hooks);
    assert.equal(new Set(prompts.map(h => h.server)).size, events.userPromptSubmit);
    for (const h of prompts) {
      const server = plugin.servers[h.server];
      assert.equal(server.command, 'node');
      assert.equal(h.tool, 'siloroot_turn');
      const params = { name: h.tool, arguments: input, _meta: { threadId: input.session_id } };
      const request = [['initialize', { protocolVersion: '2025-06-18' }], ['tools/list', {}], ['tools/call', params]]
        .map(([method, params], id) => JSON.stringify({ jsonrpc: '2.0', id, method, params })).join('\n') + '\n';
      const replies = run(B, server.args, request, path.resolve(plugin.root, server.cwd)).trim().split('\n').map(JSON.parse);
      assert.equal(replies[0].result.serverInfo.name, h.server);
      assert.deepEqual(replies[1].result.tools.map(t => t.name), [h.tool]);
      assert.ok(replies[2].result && !replies[2].result.isError);
    }
    const trail = path.join(B.cwd, '.siloroot/state/trail');
    assert.equal(fs.readdirSync(trail).filter(f => f.endsWith('.done')).length, 1);
    const source = 'shared/decisions/allocation.md';
    hook('PostToolUse', 'trail.mjs', { tool_name: 'Bash', tool_input: { command: 'cat .siloroot/' + source } });
    assert.ok(read(path.join(trail, 'p2-check.jsonl')).includes(source));
    const result = invoke('search.mjs', '--scope', 'shared', '--query', '주문 재고 선점 해제',
      '--proof', '--question', '주문 재고 선점 해제 기준은?', '--answer');
    assert.ok(result.hits.includes(source));
    assert.equal(searchCount(B.cwd), 1);
    const policy = invoke('context.mjs', 'policy', '--scope', 'shared', '--target', 'src/stock.mjs', '--action', 'edit');
    assert.equal(policy.task.path, 'src/stock.mjs');
    return { version: plugin.version, digest: plugin.digest, promptServers: prompts.map(h => h.server), source };
  } finally { pair.close(); }
}

// 공통 실행 옵션에 합친다. 설치본을 쓰는 쪽도 원래의 신뢰 설정을 유지한다.
// 임시 CODEX_HOME은 초기화 전용이다. 실제 인증 파일은 복사하지 않는다.
export function profile(arm) {
  assert.ok(['A','B'].includes(arm.name));
  return {
    cwd: arm.cwd,
    env: { SILOROOT_USER_DIR: arm.env.SILOROOT_USER_DIR },
    args: ['--enable', 'plugins', '--enable', 'hooks', '-c',
      'plugins.' + pluginId + '.enabled=' + (arm.name === 'B')],
  };
}

const same = (a,b) => !!a && path.relative(a,b) === '';
const belongs = item => item.pluginId === pluginId || item.name?.startsWith('siloroot:');

// 모델을 시작하기 전에 양쪽에서 같은 샌드박스, 설치 경로, 신뢰 상태를 검사한다.
export async function preflight(pair, rpcByArm) {
  const { plugin } = pair;
  const audit = {};
  for (const arm of [pair.A, pair.B]) {
    const rpc = rpcByArm[arm.name];
    const { cwd } = arm;
    const list = async method => {
      const response = await rpc(method + '/list', { cwds: [cwd] });
      const entry = response.data.find(d => same(d.cwd, cwd));
      assert.ok(entry && !entry.errors?.length, method + ' discovery failed');
      return entry[method].filter(belongs);
    };
    const skills = (await list('skills')).filter(s => s.enabled);
    const hooks = (await list('hooks')).filter(h => h.enabled);
    if (arm.name === 'A') {
      assert.equal(skills.length + hooks.length, 0, 'baseline has SiloRoot');
      assert.ok(!fs.existsSync(path.join(cwd, '.siloroot/config.json')));
    } else {
      assert.equal(installation(plugin.root).digest, plugin.digest, 'plugin changed');
      for (const file of plugin.skills) {
        const name = 'siloroot:' + path.basename(path.dirname(file));
        const found = skills.filter(s => s.name === name);
        assert.ok(found.length === 1 && found[0].pluginId === pluginId &&
          same(found[0].path,file), 'missing installed skill ' + file);
      }
      for (const [name,count] of Object.entries(events)) {
        const group = hooks.filter(h => h.eventName === name);
        assert.equal(group.length, count, 'missing hook ' + name);
        for (const h of group) {
          assert.ok(h.source === 'plugin' && same(h.sourcePath, plugin.hooksFile), 'wrong hook origin');
          assert.ok(['trusted','managed'].includes(h.trustStatus), name + ' hook ' + h.trustStatus);
        }
      }
    }
    const result = await rpc('command/exec', {
      command: process.platform === 'win32'
        ? [process.env.CODEX_POWERSHELL_PATH || 'powershell.exe', '-NoProfile', '-Command', 'node --test --test-reporter=tap']
        : ['node','--test','--test-reporter=tap'],
      cwd, timeoutMs: 15000, sandboxPolicy: { type: 'workspaceWrite', writableRoots: [cwd], networkAccess: false }
    });
    assert.equal(result.exitCode, 0, arm.name + ' sandbox failed');
    assert.match(result.stdout, /# pass 2\b/, arm.name + ' public tests skipped');
    audit[arm.name] = { skills: skills.map(s => s.name), hooks: hooks.map(h => h.eventName) };
  }
  return { version: plugin.version, digest: plugin.digest, ...audit };
}

// thread/start 응답 전의 SessionStart도 수집한다. 한 실행기에 작업 하나만 허용한다.
export function observe(plugin) {
  const completed = new Map();
  const counts = { search: 0, open: 0, context: 0, failed: 0, otherInstall: 0, generic: 0, uncertain: 0 };
  let injected = false, failedHook = false, shellError = false, turn = null, finalAnswer = false;
  function event(method, params) {
    if (method === 'turn/completed') turn = params.turn.status;
    if (method === 'hook/completed') {
      const h = params.run;
      if (h.source !== 'plugin' || !same(h.sourcePath, plugin.hooksFile)) return;
      if (h.status !== 'completed') failedHook = true;
      else completed.set(h.id, h.eventName);
      if (h.eventName === 'sessionStart' && h.entries?.some(e =>
        e.kind === 'context' && e.text.includes('/siloroot:search') && e.text.includes('/siloroot:context'))) injected = true;
    }
    if (method !== 'item/completed') return;
    const i = params.item;
    if (isFinal(i)) finalAnswer = true;
    // 기본 설치의 siloroot_turn은 메시지 훅이다. 별도 lookup 서버는 설치하지 않는다.
    if (i.type === 'mcpToolCall' && i.tool === 'lookup') counts.otherInstall++;
    if (i.type !== 'commandExecution') return;
    // 셸 실행 실패(-1)와 수정 전 회귀 테스트 실패(1)를 구분한다.
    if (i.exitCode < 0 || i.exit < 0) shellError = true;
    const cmd = i.command || '';
    if (/\b(?:rg|grep|Select-String)\b[^;\r\n|]*\.siloroot/i.test(cmd)) counts.generic++;
    const failed = i.status !== 'completed' || (i.exitCode ?? i.exit) !== 0;
    for (const call of toolCalls(cmd,plugin.root)) {
      if (!call.installed) counts.otherInstall++;
      else if (failed && !call.compound) counts.failed++;
      else if (call.operation !== 'other') {
        counts[call.operation]++;
        if (failed) counts.uncertain++;
      }
    }
  }
  function result(name) {
    assert.ok(['A','B'].includes(name));
    const names = [...completed.values()];
    const ready = name === 'A'
      ? !names.length && !counts.search && !counts.context && !counts.open && !counts.failed
      : injected && names.filter(x => x === 'sessionStart').length === events.sessionStart &&
        names.filter(x => x === 'userPromptSubmit').length === events.userPromptSubmit;
    return { ...counts, injected, hooks: names, turn, shellError, finalAnswer,
      valid: ready && !shellError && !failedHook && !counts.otherInstall };
  }
  return { event, result, guard: (usage,tokens,cost) => budgetStop(usage,tokens,cost,finalAnswer) };
}

function searchCount(cwd) {
  const dir = path.join(cwd, '.siloroot/state/trail');
  let searches = 0;
  if (!fs.existsSync(dir)) return 0;
  for (const file of fs.readdirSync(dir, { withFileTypes: true })) {
    if (!file.isFile() || !file.name.endsWith('.jsonl')) continue;
    for (const line of read(path.join(dir, file.name)).split('\n')) {
      if (line.trim() && JSON.parse(line).kind === 'search') searches++;
    }
  }
  return searches;
}

// 저장된 명령 문자열은 실행하지 않는다. 원래의 종료 상태와 실제 검색 흔적을 함께 대조한다.
export function replayTrial(plugin, record, grade, cwd, previousTokens = 0, previousCredits = 0) {
  const obs = observe(plugin);
  // 같은 시각인 경우 실행 순서를 추정하지 않고 한도를 먼저 확인한다.
  let pos = 0, used = 0, guard;
  for (const call of record.calls) {
    while (record.items[pos]?.ms < call.ms) obs.event('item/completed',{item:record.items[pos++]});
    const reason = call.totalTokens < used ? 'meter' :
      obs.guard({...call,next:call.totalTokens-used},previousTokens,previousCredits);
    if (reason && (!guard || reason !== 'reserve')) guard = reason;
    used = call.totalTokens;
  }
  for (const item of record.items.slice(pos)) obs.event('item/completed',{item});
  const {search,open,context,failed,otherInstall,uncertain,shellError} = obs.result(record.id[1]);
  const searches = searchCount(cwd);
  const outcome = classifyTrial(record,grade,previousTokens,previousCredits);
  const valid = searches === search && !shellError && !otherInstall && (!guard || guard === 'reserve') &&
    record.observed.valid && record.observed.injected === (record.id[1] === 'B');
  return {id:record.id,...outcome,guard,valid,search,open,context,failed,uncertain,otherInstall,searches};
}

// 두 서버는 준비 단계부터 따로 연다. 사전 검사 실패 시 호출자에게 실행기를 넘기지 않는다.
// connect는 profile의 args와 env를 공통 설정에 합치고 시작 시점부터 알림을 전달한다.
export async function prepareWorkflow(plugin, task, connect) {
  const pair = preparePair(plugin, task);
  const servers = {}, listeners = {};
  async function close() {
    try { await Promise.all(Object.values(servers).map(server => server.close())); }
    finally { pair.close(); }
  }
  try {
    for (const arm of [pair.A, pair.B]) {
      const listener = listeners[arm.name] = observe(plugin);
      servers[arm.name] = await connect(profile(arm), listener.event);
    }
    const audit = await preflight(pair, { A: servers.A.rpc, B: servers.B.rpc });
    function results() {
      const A = listeners.A.result('A'), B = listeners.B.result('B');
      // CLI가 기록한 검색 흔적과 도구 이벤트를 대조한다. 단순 파일명 언급은 실행 증거가 아니다.
      const searches = searchCount(pair.B.cwd);
      const complete = [A,B].every(r => r.valid && r.turn === 'completed');
      return { A, B, searches, comparable: complete && !searchCount(pair.A.cwd) && searches === B.search };
    }
    const guard = (name,usage,tokens,cost) => listeners[name].guard(usage,tokens,cost);
    return { audit, servers, A: pair.A, B: pair.B, results, guard, close };
  } catch (error) { await close(); throw error; }
}
