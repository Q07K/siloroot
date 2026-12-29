// /siloroot:update의 가벼운 길(scripts/update.mjs --versions, --refresh-plan, --refresh, --changes)과 세션 시작 알림(lib/update-check.mjs)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { loadConfig, writeConfig, updateConfig, pluginVersion } from '../lib/config.mjs';
import { checkUpdate } from '../lib/update-check.mjs';
import { isOlder } from '../lib/servers.mjs';
import { initProject } from '../scripts/init.mjs';
import { pickInstall, latestIn, changesBetween, planRefreshOnly, applyRefreshOnly, isDevCopy, planUpdate, installsFromFile, marketsFromFile } from '../scripts/update.mjs';
import { userDir } from '../lib/user.mjs';
import { makeProject, write } from './fixtures.mjs';

const REPO = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'sr-light-'));
const HOME = () => path.join(userDir(), 'siloroot-home');
const v4Project = async () => {
  fs.rmSync(path.join(userDir(), '.siloroot'), { recursive: true, force: true });
  fs.rmSync(HOME(), { recursive: true, force: true });
  const root = makeProject();
  await initProject(root, { home: HOME() });
  return root;
};

test('isOlder는 점으로 나눈 숫자를 견주고, 모르는 버전은 옛것으로 본다', () => {
  assert.equal(isOlder('0.8.1', '0.8.2'), true);
  assert.equal(isOlder('0.8.10', '0.8.2'), false);
  assert.equal(isOlder('0.9.0', '0.8.9'), false);
  assert.equal(isOlder(null, '0.1.0'), true);
  assert.equal(isOlder('0.8.1', '0.8.1'), false);
});

test('pickInstall은 이 프로젝트의 설치를 대소문자와 구분자에 상관없이 고르고, 없으면 사용자 범위', () => {
  const list = [
    { id: 'siloroot@siloroot', version: '0.2.0', scope: 'project', projectPath: 'C:\\other\\demo' },
    { id: 'siloroot@siloroot', version: '0.8.1', scope: 'project', projectPath: 'C:\\Users\\Me\\Proj' },
    { id: 'other@x', version: '1.0.0', scope: 'project', projectPath: 'C:\\Users\\Me\\Proj' },
  ];
  const root = process.platform === 'win32' ? 'c:/users/me/proj' : 'C:\\Users\\Me\\Proj';
  if (process.platform === 'win32') assert.equal(pickInstall(list, root).version, '0.8.1');
  assert.equal(pickInstall(list, '/nowhere'), null);
  assert.equal(pickInstall([...list, { id: 'siloroot@siloroot', version: '0.7.0', scope: 'user' }], '/nowhere').version, '0.7.0');
  assert.equal(pickInstall({ plugins: list }, '/nowhere'), null);
});

test('latestIn은 마켓플레이스가 받아 둔 plugin.json의 버전을 읽는다', () => {
  const loc = tmp();
  write(loc, '.claude-plugin/marketplace.json', JSON.stringify({ name: 'siloroot', plugins: [{ name: 'siloroot', source: './' }] }));
  write(loc, '.claude-plugin/plugin.json', JSON.stringify({ name: 'siloroot', version: '0.9.3' }));
  const markets = [{ name: 'other', installLocation: tmp() }, { name: 'siloroot', installLocation: loc }];
  assert.equal(latestIn(markets, 'siloroot'), '0.9.3');
  assert.equal(latestIn(markets, 'other'), null);
  assert.equal(latestIn(markets, 'missing'), null);
});

test('changesBetween은 옛 버전보다 새것이고 지금 버전보다 새것이 아닌 절만, "다음" 절은 빼고', () => {
  const f = path.join(tmp(), 'CHANGELOG.md');
  fs.writeFileSync(f, '# 바뀐 것\n\n## 다음\n\n- 아직\n\n## 0.8.2\n\n- 둘\n\n## 0.8.1\n\n- 하나\n\n## 0.8.0\n\n- 영\n');
  assert.deepEqual(changesBetween('0.8.0', '0.8.2', f).map((c) => c.version), ['0.8.2', '0.8.1']);
  assert.deepEqual(changesBetween('0.8.1', '0.8.1', f), []);
  assert.deepEqual(changesBetween(null, '0.8.1', f).map((c) => c.version), ['0.8.1', '0.8.0']);
  assert.equal(changesBetween('0.8.0', '0.8.1', f)[0].body, '- 하나');
  assert.deepEqual(changesBetween('0.1.0', '0.8.1', path.join(tmp(), 'none.md')), []);
});

test('저장소의 CHANGELOG.md는 지금 버전 절을 갖는다', () => {
  assert.ok(changesBetween(null, pluginVersion(), path.join(REPO, 'CHANGELOG.md')).some((c) => c.version === pluginVersion()));
});

test('저장소에서 도는 스크립트는 개발 플러그인으로 본다', () => {
  assert.equal(isDevCopy(path.join(REPO, 'scripts')), true);
  assert.equal(isDevCopy('C:\\Users\\me\\.claude\\plugins\\cache\\siloroot\\siloroot\\0.8.1\\scripts'), false);
});

test('맞추기만 하는 길은 옮길 모양을 알리기만 하고 마이그레이션과 hold를 적지 않는다', async () => {
  const root = makeProject(); writeConfig(root, { port: 4180 }); // flat, 모양 1
  const p = planRefreshOnly(root);
  assert.equal(p.migration.id, '001-wrap-siloroot-folder'); assert.equal(p.migration.held, false);
  const r = applyRefreshOnly(root, {});
  const cfg = loadConfig(root);
  assert.equal(cfg.schema ?? 1, 1); assert.equal(cfg.hold ?? null, null);
  assert.equal(cfg.plugin, pluginVersion());
  assert.equal(r.migration.id, '001-wrap-siloroot-folder');
  // migrate의 미리 보기는 여전히 001을 묻는다
  assert.deepEqual(planUpdate(root).migrations.map((m) => m.id), ['001-wrap-siloroot-folder']);
});

test('맞출 것 없는 작업 공간: refresh-plan은 upToDate이고 refresh는 백업 없이 plugin만 적는다', async () => {
  const root = await v4Project();
  updateConfig(root, { plugin: '0.0.1' });
  assert.equal(planRefreshOnly(root).upToDate, true);
  const r = applyRefreshOnly(root, {});
  assert.equal(r.backup, null); assert.equal(loadConfig(root).plugin, pluginVersion()); assert.equal(r.migration, null);
});

test('관리 블록이 옛것이면 백업하고 맞춘다', async () => {
  const root = await v4Project();
  const f = path.join(root, '.siloroot', 'CLAUDE.md');
  fs.writeFileSync(f, fs.readFileSync(f, 'utf8').replace('### 경로와 검색', '### 경로와 검색(옛)'));
  const p = planRefreshOnly(root);
  assert.equal(p.upToDate, false);
  const r = applyRefreshOnly(root, {});
  assert.ok(r.backup); assert.ok(!fs.readFileSync(f, 'utf8').includes('경로와 검색(옛)'));
});

test('더 새 플러그인으로 맞춘 폴더는 건너뛴다', async () => {
  const root = await v4Project();
  updateConfig(root, { plugin: '99.0.0' });
  assert.equal(planRefreshOnly(root).skipped, 'newer');
  assert.equal(applyRefreshOnly(root, {}).skipped, 'newer');
  assert.equal(loadConfig(root).plugin, '99.0.0');
});

test('알림: 맞출 것 없이 번호만 옛것이면 알리지 않고 stamp에 넣는다', async () => {
  const root = await v4Project();
  updateConfig(root, { plugin: '0.0.1' }); updateConfig(HOME(), { plugin: '0.0.1' });
  const u = checkUpdate(loadConfig(root));
  assert.deepEqual(u.lines, []);
  assert.deepEqual(u.stamp.map((r) => path.resolve(r)).sort(), [path.resolve(root), path.resolve(HOME())].sort());
});

test('알림: 홈이 더 새 플러그인이면 알리지도 적지도 않는다', async () => {
  const root = await v4Project();
  updateConfig(HOME(), { plugin: '99.0.0' });
  const u = checkUpdate(loadConfig(root));
  assert.ok(!u.lines.some((l) => l.startsWith('홈(')));
  assert.ok(!u.stamp.some((r) => path.resolve(r) === path.resolve(HOME())));
});

test('알림: 옮길 모양은 migrate를, 맞출 것은 update를 가리킨다', () => {
  const root = makeProject(); writeConfig(root, { port: 4180 }); // flat, 모양 1, plugin 없음
  const u = checkUpdate(loadConfig(root));
  assert.ok(u.lines.some((l) => l.includes('작업 공간 모양 1 →') && l.endsWith('(/siloroot:migrate)')), u.lines.join('\n'));
  assert.ok(u.lines.some((l) => l.includes('규칙 블록과 안내 문서를') && l.endsWith('(/siloroot:update)')), u.lines.join('\n'));
});

test('세션 시작 알림은 번호만 옛것인 작업 공간의 plugin을 조용히 올린다', async () => {
  const root = await v4Project();
  updateConfig(root, { plugin: '0.0.1' });
  const out = execFileSync(process.execPath, [path.join(REPO, 'viewer', 'notify.mjs'), '--session'], { cwd: root, env: { ...process.env, CLAUDE_PROJECT_DIR: root }, encoding: 'utf8' });
  assert.ok(!out.includes('업데이트할 것'), out);
  assert.equal(loadConfig(root).plugin, pluginVersion());
});

test('훅이 번호를 조용히 올리면 옛 번호를 남기고, --changes는 값이 없을 때 그 기록을 쓰고 지운다', async () => {
  const { stampPlugin } = await import('../lib/update-check.mjs');
  const { changesFor } = await import('../scripts/update.mjs');
  const root = await v4Project();
  updateConfig(root, { plugin: '0.7.0' });
  stampPlugin(root);
  updateConfig(root, { plugin: '0.8.0' }); stampPlugin(root); // 다시 올려도 가장 옛 번호를 둔다
  const rec = path.join(loadConfig(root).stateDir, 'update-from.json');
  assert.equal(JSON.parse(fs.readFileSync(rec, 'utf8')).from, '0.7.0');
  const c = changesFor(root);
  assert.equal(c.from, '0.7.0'); assert.ok(c.changes.some((x) => x.version === pluginVersion()));
  assert.equal(fs.existsSync(rec), false);
  assert.deepEqual(changesFor(root).changes, []);
  // 받은 값이 있으면 그 값(기록이 더 옛것이면 기록)
  assert.equal(changesFor(root, '0.8.0').from, '0.8.0');
});

test('설치된 플러그인처럼 돌면 --versions가 설치 버전과 최신 버전을 견준다', async () => {
  const root = await v4Project();
  const loc = tmp();
  write(loc, '.claude-plugin/marketplace.json', JSON.stringify({ name: 'siloroot', plugins: [{ name: 'siloroot', source: './' }] }));
  write(loc, '.claude-plugin/plugin.json', JSON.stringify({ name: 'siloroot', version: '99.0.0' }));
  const st = loadConfig(root).stateDir;
  fs.mkdirSync(st, { recursive: true });
  fs.writeFileSync(path.join(st, 'plugin-list.json'), JSON.stringify([{ id: 'siloroot@siloroot', version: '0.8.1', scope: 'project', projectPath: root, installPath: '/x/0.8.1' }]));
  fs.writeFileSync(path.join(st, 'plugin-markets.json'), JSON.stringify([{ name: 'siloroot', installLocation: loc }]));
  const out = execFileSync(process.execPath, [path.join(REPO, 'scripts', 'update.mjs'), root, '--versions'], { encoding: 'utf8', env: { ...process.env, SILOROOT_DEV_COPY: '0' } });
  const v = JSON.parse(out);
  assert.equal(v.installed, '0.8.1'); assert.equal(v.latest, '99.0.0'); assert.equal(v.newer, true);
  assert.equal(v.id, 'siloroot@siloroot'); assert.equal(v.scope, 'project'); assert.equal(v.market, 'siloroot');
});

test('--versions는 claude 명령 결과에 없는 자동 업데이트, 받은 때, source를 Claude Code 파일에서 채운다', async () => {
  const root = await v4Project();
  const conf = tmp();
  const loc = tmp();
  write(loc, '.claude-plugin/marketplace.json', JSON.stringify({ name: 'siloroot', plugins: [{ name: 'siloroot', source: './' }] }));
  write(loc, '.claude-plugin/plugin.json', JSON.stringify({ name: 'siloroot', version: '0.8.18' }));
  const st = loadConfig(root).stateDir;
  fs.mkdirSync(st, { recursive: true });
  fs.writeFileSync(path.join(st, 'plugin-list.json'), JSON.stringify([{ id: 'siloroot@siloroot', version: '0.8.18', scope: 'project', projectPath: root, installPath: '/x/0.8.18' }]));
  // claude plugin marketplace list --json의 실제 모양: source는 글자, repo나 url이 따로 있고 autoUpdate, lastUpdated는 없다
  fs.writeFileSync(path.join(st, 'plugin-markets.json'), JSON.stringify([
    { name: 'other', source: 'git', url: 'https://example.com/other.git', installLocation: tmp() },
    { name: 'siloroot', source: 'github', repo: 'o/r', installLocation: loc },
  ]));
  const run = () => JSON.parse(execFileSync(process.execPath, [path.join(REPO, 'scripts', 'update.mjs'), root, '--versions'], { encoding: 'utf8', env: { ...process.env, SILOROOT_DEV_COPY: '0', CLAUDE_CONFIG_DIR: conf } }));
  // Claude Code 파일이 없으면 자동 업데이트와 받은 때는 모르고, source는 claude 명령 결과로 묶는다
  const a = run();
  assert.equal(a.source, 'cli');
  assert.equal(a.autoUpdate, null); assert.equal(a.marketUpdated, null);
  assert.deepEqual(a.marketSource, { source: 'github', repo: 'o/r' });
  // 자동 업데이트를 켜 둔 마켓플레이스
  write(conf, 'plugins/known_marketplaces.json', JSON.stringify({
    other: { source: { source: 'git', url: 'https://example.com/other.git' }, installLocation: '/o', autoUpdate: false },
    siloroot: { source: { source: 'github', repo: 'o/r' }, installLocation: loc, lastUpdated: '2026-12-01T04:58:30.926Z', autoUpdate: true },
  }));
  const b = run();
  assert.equal(b.autoUpdate, true);
  assert.equal(b.marketUpdated, '2026-12-01T04:58:30.926Z');
  assert.deepEqual(b.marketSource, { source: 'github', repo: 'o/r' });
  assert.equal(b.latest, '0.8.18'); assert.equal(b.newer, false);
});

test('installsFromFile, marketsFromFile은 Claude Code 파일을 claude 명령 결과 모양으로 바꾼다', () => {
  const installs = installsFromFile({ version: 2, plugins: {
    'siloroot@siloroot': [{ scope: 'user', installPath: '/x/0.8.6', version: '0.8.6' }, null],
    'other@x': [{ scope: 'project', projectPath: '/p', version: '1.0.0' }],
    'broken@x': 'not-an-array',
  } });
  assert.deepEqual(installs.map((p) => [p.id, p.version]), [['siloroot@siloroot', '0.8.6'], ['other@x', '1.0.0']]);
  assert.equal(pickInstall(installs, '/nowhere').version, '0.8.6');
  assert.deepEqual(installsFromFile(null), []);
  const markets = marketsFromFile({ siloroot: { installLocation: '/m', lastUpdated: '2026-11-26T00:00:00.000Z' }, bad: null });
  assert.deepEqual(markets, [{ name: 'siloroot', installLocation: '/m', lastUpdated: '2026-11-26T00:00:00.000Z' }]);
  assert.deepEqual(marketsFromFile(undefined), []);
});

test('--versions --from-files는 claude 명령 없이 Claude Code 파일을 읽고, state/의 옛 결과는 보지 않는다', async () => {
  const root = await v4Project();
  const conf = tmp();
  const loc = tmp();
  write(loc, '.claude-plugin/marketplace.json', JSON.stringify({ name: 'siloroot', plugins: [{ name: 'siloroot', source: './' }] }));
  write(loc, '.claude-plugin/plugin.json', JSON.stringify({ name: 'siloroot', version: '0.8.6' }));
  write(conf, 'plugins/installed_plugins.json', JSON.stringify({ version: 2, plugins: { 'siloroot@siloroot': [{ scope: 'user', installPath: '/x/0.8.6', version: '0.8.6' }] } }));
  write(conf, 'plugins/known_marketplaces.json', JSON.stringify({ siloroot: { source: { source: 'github', repo: 'o/r' }, installLocation: loc, lastUpdated: '2026-11-26T00:00:00.000Z' } }));
  // 예전에 claude 명령으로 남긴 결과가 있어도 읽지 않는다
  const st = loadConfig(root).stateDir;
  fs.mkdirSync(st, { recursive: true });
  fs.writeFileSync(path.join(st, 'plugin-list.json'), JSON.stringify([{ id: 'siloroot@siloroot', version: '0.1.0', scope: 'user' }]));
  const run = (env) => JSON.parse(execFileSync(process.execPath, [path.join(REPO, 'scripts', 'update.mjs'), root, '--versions', '--from-files'], { encoding: 'utf8', env: { ...process.env, SILOROOT_DEV_COPY: '0', CLAUDE_CONFIG_DIR: conf, ...env } }));
  const v = run();
  assert.equal(v.source, 'files');
  assert.equal(v.installed, '0.8.6'); assert.equal(v.scope, 'user'); assert.equal(v.market, 'siloroot');
  assert.equal(v.latest, '0.8.6'); assert.equal(v.newer, false);
  assert.equal(v.marketUpdated, '2026-11-26T00:00:00.000Z');
  assert.equal(v.autoUpdate, null);
  assert.deepEqual(v.marketSource, { source: 'github', repo: 'o/r' });
  // 자동 업데이트를 켠 마켓플레이스, 받아 둔 사본이 더 새것
  write(loc, '.claude-plugin/plugin.json', JSON.stringify({ name: 'siloroot', version: '0.8.13' }));
  write(conf, 'plugins/known_marketplaces.json', JSON.stringify({ siloroot: { installLocation: loc, lastUpdated: '2026-11-29T00:00:00.000Z', autoUpdate: true } }));
  const w = run();
  assert.equal(w.latest, '0.8.13'); assert.equal(w.newer, true); assert.equal(w.autoUpdate, true);
  // 설치 기록이 없으면 not-installed
  fs.rmSync(path.join(conf, 'plugins', 'installed_plugins.json'));
  const n = run();
  assert.equal(n.error, 'not-installed'); assert.equal(n.source, 'files');
});

test('Codex 및 별도 설치 경로의 플러그인을 개발 사본과 구분한다', () => {
  const prior = process.env.CLAUDE_CONFIG_DIR;
  try {
    process.env.CLAUDE_CONFIG_DIR = path.join(REPO, 'test-config');
    assert.equal(isDevCopy('/home/user/.codex/plugins/cache/test/siloroot/0.8.20/scripts'), false);
    assert.equal(isDevCopy(path.join(process.env.CLAUDE_CONFIG_DIR, 'plugins/cache/test/siloroot/0.8.20/scripts')), false);
    assert.equal(isDevCopy(path.join(REPO, 'scripts')), true);
  } finally {
    if (prior === undefined) delete process.env.CLAUDE_CONFIG_DIR;
    else process.env.CLAUDE_CONFIG_DIR = prior;
  }
});
