#!/usr/bin/env node
// SiloRoot 작업 공간을 설치된 플러그인 버전에 맞춘다. 스킬 둘이 실행한다.
// /siloroot:update(가벼움, 버전이 오를 때마다): 새 버전 확인, 관리 블록 맞추기, 뷰어 서버 바꾸기, 바뀐 것 보이기. 마이그레이션은 돌리지 않는다.
//   node scripts/update.mjs <프로젝트 폴더> --versions          설치 목록과 마켓플레이스 목록(state/의 plugin-list.json, plugin-markets.json)으로 이 프로젝트의 설치 버전과 최신 버전
//   node scripts/update.mjs <프로젝트 폴더> --versions --from-files  claude 명령이 없을 때. Claude Code의 installed_plugins.json, known_marketplaces.json을 직접 읽는다
//   node scripts/update.mjs <폴더> --refresh-plan               맞출 것을 미리 본다. 옮길 모양이 있으면 migration에 적는다
//   node scripts/update.mjs <폴더> --refresh [--answers <파일>] 마이그레이션 없이 맞춘다. 그 폴더가 더 새 플러그인으로 맞춰져 있으면 건너뛴다
//   node scripts/update.mjs <프로젝트 폴더> --servers           프로젝트와 홈의 뷰어 서버를 이 플러그인 버전으로 바꾼다(옛 버전일 때만)
//   node scripts/update.mjs <폴더> --changes <옛 버전>          CHANGELOG.md에서 옛 버전 다음부터 이 버전까지의 항목
// /siloroot:migrate(무거움, 모양이 바뀔 때만): 작업 공간 모양(schema)이 플러그인(SCHEMA)보다 낮으면 마이그레이션(lib/migrations/)을 돌리고,
// 그 뒤 관리 블록, 빠진 파일, 빠진 줄을 맞춘다(lib/workspace-sync.mjs). 이미 있는 안내 문서는 덮어쓰지 않는다.
// 파일을 바꾸기 전에 백업하고(lib/backup.mjs), 되돌릴 수 있다.
//   node scripts/update.mjs <프로젝트 폴더> --plan                         바뀔 것을 미리 본다. 파일을 바꾸지 않는다
//   node scripts/update.mjs <프로젝트 폴더> --apply [--answers <json 파일>]  적용한다
//   node scripts/update.mjs <프로젝트 폴더> --restore <백업 이름> [--force]  최신 백업을 되돌린다
//   node scripts/update.mjs <프로젝트 폴더> --backups                      백업 목록
// 출력은 모두 표준 출력의 JSON이다.
// answers: { migrations: { <id>: 'apply'|'hold' }, decisions: { <id>: 값 }, placements: { <옛 경로>: <갈 곳> }, declined: { <파일>: [표 항목] } }
// 모양은 한 번에 한 칸씩 오른다. 다음 마이그레이션 하나만 미리 보고 적용한다. 더 남았으면 more가 true이고, 적용한 뒤 다시 미리 본다.
// 뒤 마이그레이션은 앞 것이 옮긴 뒤의 모양을 보고 계획해야 해서다.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { loadConfig, updateConfig, pluginVersion, SCHEMA, SUPPORTED_SCHEMAS } from '../lib/config.mjs';
import { pendingMigrations } from '../lib/migrations/index.mjs';
import { planRefresh, applyRefresh } from '../lib/workspace-sync.mjs';
import { createBackup, sealBackup, listBackups, restoreBackup, pruneBackups } from '../lib/backup.mjs';
import { forgetRestored } from '../lib/import-docs.mjs';
import { forgetAdopted } from '../lib/adopt-docs.mjs';
import { timeScript } from '../lib/metrics.mjs';
import { isOlder, ensureServer } from '../lib/servers.mjs';
import { readUser } from '../lib/user.mjs';
import { planCodex, applyCodex } from '../lib/codex.mjs';
import { UPDATE_FROM } from '../lib/update-check.mjs';
import { teamOverview } from '../lib/team-checks.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const BUILD = path.join(here, '..', 'viewer', 'build.mjs');
const SERVE = path.join(here, '..', 'viewer', 'serve.mjs');
const CHANGELOG = path.join(here, '..', 'CHANGELOG.md');
const DECLINED = 'update-declined.json';

// 사용자가 더하지 않겠다고 한 안내 문서 표 항목. 다음 업데이트에서 다시 묻지 않는다.
function readDeclined(cfg) {
  try { return JSON.parse(fs.readFileSync(path.join(cfg.stateDir, DECLINED), 'utf8')); } catch { return {}; }
}
function saveDeclined(cfg, add) {
  const cur = readDeclined(cfg);
  for (const [file, items] of Object.entries(add || {})) cur[file] = [...new Set((cur[file] || []).concat(items))];
  fs.mkdirSync(cfg.stateDir, { recursive: true });
  fs.writeFileSync(path.join(cfg.stateDir, DECLINED), JSON.stringify(cur, null, 2) + '\n');
  return cur;
}

// 맞추기가 바꿀 파일(관리 블록을 넣거나 바꿀 파일, 새로 만들 파일, 줄을 더할 파일)
const refreshChanges = (r) => r.blocks.filter((b) => b.state === 'created' || b.state === 'updated').map((b) => b.file)
  .concat(r.missingFiles, r.missingLines.map((l) => l.file));
const refreshClean = (r) => r.blocks.every((b) => b.state === 'skipped' || b.state === 'conflict') && !r.missingFiles.length && !r.missingLines.length;
// 머물기: hold는 사용자가 올리지 않기로 한 모양까지다. 남은 마이그레이션이 모두 그 안이면 머무는 중이다.
// 그보다 새 모양이 나오면 머물기가 풀려 다시 묻는다(세션 알림 lib/update-check.mjs와 같은 규칙). 하나만 보므로 m은 받지 않는다
const heldBy = (cfg) => cfg.hold != null && nextOf(cfg).every((x) => x.to <= cfg.hold);
// 답이 고를 값에 맞는가. free인 질문(홈 위치 같은 경로)은 빈 글자가 아니면 된다
export const validAnswer = (d, a) => (d.free ? typeof a === 'string' && a.trim() !== '' : d.options.includes(a));
// 이번에 볼 마이그레이션은 다음 하나뿐이다
const nextOf = (cfg) => pendingMigrations(cfg.schema, SCHEMA);
// 마이그레이션 뒤 맞추기가 볼 설정(백업 범위를 정할 때)
const afterCfg = (cfg, m) => ({ ...cfg, layout: 'wrapped', schema: m.to });

function open(rootArg) {
  const root = path.resolve(rootArg);
  const cfg = loadConfig(root);
  if (!cfg) return { error: 'not-siloroot' };
  if (!SUPPORTED_SCHEMAS.includes(cfg.schema)) return { error: 'unsupported-schema', schema: cfg.schema };
  return { root, cfg };
}

export function planUpdate(rootArg) {
  const o = open(rootArg);
  if (o.error) return o;
  const { root, cfg } = o;
  const declined = readDeclined(cfg);
  const pending = nextOf(cfg);
  const migrations = pending.slice(0, 1).map((m) => ({
    id: m.id, title: m.title, from: m.from, to: m.to, held: heldBy(cfg), plan: m.plan({ root, cfg }),
  }));
  const refresh = planRefresh(root, cfg, { declined });
  const upToDate = migrations.every((m) => m.held) && refreshClean(refresh) && !refresh.guideGaps.length;
  // to: 마이그레이션으로 갈 수 있는 모양. 새 모양의 마이그레이션이 아직 없으면 지금 모양 그대로다
  const to = migrations.length ? migrations[migrations.length - 1].to : cfg.schema;
  const team=cfg.mode==='project'&&cfg.schema>=3&&!cfg.solo ? teamOverview(root) : undefined;
  return { from: cfg.schema, to, pluginFrom: cfg.plugin, pluginTo: pluginVersion(), hold: cfg.hold, migrations, more: pending.length > 1, refresh, upToDate, ...(team&&{team}) };
}

// viewer/build.mjs를 다시 돌려 속성 경고 수와 끊어진 related를 모은다
function check(root) {
  try {
    const out = execFileSync(process.execPath, [BUILD, root], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
    const m = out.match(/속성 점검: 경고 (\d+)개/);
    return { warnings: m ? Number(m[1]) : 0, broken: out.split(/\r?\n/).filter((l) => /related의 ".*" 문서를 찾지 못함/.test(l)).map((l) => l.trim().replace(/^- /, '')) };
  } catch (e) {
    return { warnings: 0, broken: [], error: '뷰어를 다시 만들지 못했습니다: ' + (e.stderr || e.message) };
  }
}

export function applyUpdate(rootArg, answersArg = {}) {
  const o = open(rootArg);
  if (o.error) return o;
  const { root, cfg } = o;
  const answers = { migrations: {}, decisions: {}, placements: {}, declined: {}, ...answersArg };

  // 돌릴 마이그레이션. 하나를 머물기로 하면 그 뒤도 모두 머문다(모양은 한 칸씩만 오른다)
  const pending = nextOf(cfg).slice(0, 1);
  const missing = [];
  const run = [];
  let holding = false;
  for (const m of pending) {
    // 전에 머물기로 한(hold) 마이그레이션은 답이 없으면 계속 머문다
    const a = answers.migrations[m.id] ?? (heldBy(cfg) ? 'hold' : undefined);
    if (a !== 'apply' && a !== 'hold') { missing.push('migration:' + m.id); continue; }
    if (a === 'hold') holding = true;
    run.push({ m, hold: holding });
  }
  // 사람이 고를 것에 답이 없으면 기본값을 쓰지 않고 멈춘다
  const plans = new Map();
  for (const { m, hold } of run) {
    if (hold) continue;
    // 답(홈 위치, 갈 곳)에 따라 묻는 것이 늘 수 있어 답을 넣어 다시 계획한다
    const p = m.plan({ root, cfg }, answers);
    plans.set(m.id, p);
    if (p.error) return { error: p.error, migration: m.id, detail: p.detail ?? null };
    for (const d of p.decisions) if (!validAnswer(d, answers.decisions[d.id])) missing.push(d.id);
  }
  if (missing.length) return { error: 'missing-decisions', ids: missing };

  const declined = saveDeclined(cfg, answers.declined);
  const applying = run.filter((x) => !x.hold).map((x) => x.m);
  const touchesFiles = applying.length || !refreshClean(planRefresh(root, cfg, { declined }));

  let backup = null;
  if (touchesFiles) {
    const files = ['.siloroot/config.json'], creates = [];
    for (const m of applying) { const t = plans.get(m.id).touches; files.push(...t.files); creates.push(...t.creates); }
    // 맞추기가 실제로 바꿀 파일만 담는다. 작업 기록처럼 계속 쓰는 문서를 담으면 되돌릴 때 그 뒤 쓴 내용까지 돌아간다.
    // 마이그레이션이 있으면 맞추기는 옮긴 뒤 배치로 돌기 때문에 감싼 배치의 계획도 더한다
    files.push(...refreshChanges(planRefresh(root, cfg, { declined })));
    for (const m of applying) files.push(...refreshChanges(planRefresh(root, afterCfg(cfg, m), { declined })));
    const to = applying.length ? applying[applying.length - 1].to : cfg.schema;
    backup = createBackup(root, { from: cfg.schema, to, files, creates }).name;
  }

  const results = [];
  let stoppedAt = null;
  let heldTo = null;
  for (const { m, hold } of run) {
    // 머물면 지금 플러그인이 아는 모양 전부를 거절한 것으로 적는다. 다음에 새 모양이 나오면 다시 묻는다
    if (hold) { results.push({ id: m.id, status: 'held' }); heldTo = Math.max(heldTo ?? 0, SCHEMA); continue; }
    try {
      m.apply({ root, cfg: loadConfig(root) }, answers.decisions, answers);
      updateConfig(root, { schema: m.to, hold: null });
      results.push({ id: m.id, status: 'applied' });
    } catch (e) {
      results.push({ id: m.id, status: 'failed', error: e.message });
      stoppedAt = m.id;
      break;
    }
  }

  let refresh = null;
  let refreshError = null;
  let codex = null;
  try {
    if (!stoppedAt) {
      if (heldTo != null) updateConfig(root, { hold: heldTo });
      try {
        refresh = applyRefresh(root, loadConfig(root), { declined });
        codex = applyCodex();
        updateConfig(root, { plugin: pluginVersion() });
      } catch (e) {
        // 맞추기에서 실패하면 plugin을 적지 않고 멈춘다. 마이그레이션은 이미 적용됐다
        refreshError = e.message;
        stoppedAt = 'refresh';
      }
    }
  } finally {
    // 실패해도 봉해 둔다. 봉하지 않으면 되돌릴 때 모든 파일이 충돌로 보인다
    if (backup) { sealBackup(root, backup); pruneBackups(root); }
  }
  const after = loadConfig(root);
  const out = { backup, migrations: results, refresh, codex, check: check(root), schema: after.schema, plugin: after.plugin, stoppedAt };
  if (refreshError) out.refreshError = refreshError;
  return out;
}

// ---------- /siloroot:update(가벼운 길) ----------

const norm = (p) => path.resolve(String(p || '')).split(path.sep).join('/').toLowerCase();
// 설치한 호스트만 갱신한다. 다른 호스트용 CLI나 개발 사본을 설치본으로 취급하지 않는다.
export function installHost(dir = here) {
  const p = norm(dir.replaceAll('\\', '/'));
  for (const [host, base] of [['codex', process.env.CODEX_HOME], ['claude', process.env.CLAUDE_CONFIG_DIR]]) {
    if (p.includes('/.' + host + '/plugins/cache/') ||
        (base && p.startsWith(norm(base.replaceAll('\\', '/')) + '/plugins/cache/'))) return host;
  }
  return null;
}
export const isDevCopy = (dir = here) => process.env.SILOROOT_DEV_COPY !== '0' && !installHost(dir);

// 바뀐 것을 보일 옛 버전: 받은 값, 없으면 세션 시작 훅이 번호를 조용히 올리며 남긴 기록(state/update-from.json). 보인 뒤 기록을 지운다
export function changesFor(rootArg, from) {
  const o = open(rootArg);
  if (o.error) return o;
  const f = path.join(o.cfg.stateDir, UPDATE_FROM);
  let rec = null;
  try { rec = JSON.parse(fs.readFileSync(f, 'utf8')).from || null; } catch { /* 없음 */ }
  // 기록이 받은 값보다 옛것이면 기록부터 보인다(사이에 훅이 조용히 올린 버전이 있었다)
  const base = from && rec ? (isOlder(rec, from) ? rec : from) : from || rec;
  try { fs.rmSync(f, { force: true }); } catch { /* 못 지워도 보인다 */ }
  if (!base) return { from: null, to: pluginVersion(), changes: [], note: '옛 버전을 알 수 없어 바뀐 것을 보이지 않습니다.' };
  return { from: base, to: pluginVersion(), changes: changesBetween(base) };
}

// claude plugin list --json 결과에서 이 프로젝트에 깔린 siloroot. 프로젝트 범위 설치가 먼저, 없으면 사용자 범위
export function pickInstall(list, root) {
  const all = (Array.isArray(list) ? list : (list && list.plugins) || []).filter((p) => p && typeof p.id === 'string' && p.id.split('@')[0] === 'siloroot');
  return all.find((p) => p.projectPath && norm(p.projectPath) === norm(root)) || all.find((p) => p.scope === 'user') || null;
}

const marketOf = (markets, name) => (Array.isArray(markets) ? markets : (markets && markets.marketplaces) || []).find((x) => x && x.name === name) || null;

// claude plugin marketplace list --json 결과와 마켓플레이스 이름으로, 그 마켓플레이스가 받아 둔 siloroot의 버전. 모르면 null
export function latestIn(markets, name) {
  const m = marketOf(markets, name);
  if (!m || !m.installLocation) return null;
  try {
    const cat = JSON.parse(fs.readFileSync(path.join(m.installLocation, '.claude-plugin', 'marketplace.json'), 'utf8').replace(/^﻿/, ''));
    const entry = (cat.plugins || []).find((p) => p.name === 'siloroot');
    if (!entry) return null;
    if (typeof entry.source !== 'string') return entry.version || null;
    const pj = JSON.parse(fs.readFileSync(path.join(m.installLocation, entry.source, '.claude-plugin', 'plugin.json'), 'utf8').replace(/^﻿/, ''));
    return pj.version || null;
  } catch { return null; }
}

// claude 명령이 없는 셸(데스크톱 앱만 깐 PC)에서는 Claude Code가 남긴 파일을 직접 읽는다.
// 문서가 보장하는 API가 아니라 경로 약속에 기댄다: <설정 폴더>/plugins/installed_plugins.json, known_marketplaces.json
export const claudePluginsDir = () => path.join(process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude'), 'plugins');
// installed_plugins.json({ plugins: { "<이름>@<마켓>": [설치, …] } }) → claude plugin list --json 모양([{ id, scope, projectPath, installPath, version }])
export function installsFromFile(data) {
  const map = (data && typeof data.plugins === 'object' && data.plugins) || {};
  return Object.entries(map).flatMap(([id, arr]) => (Array.isArray(arr) ? arr : []).filter((x) => x && typeof x === 'object').map((x) => ({ ...x, id })));
}
// known_marketplaces.json({ "<이름>": { installLocation, lastUpdated, autoUpdate? } }) → claude plugin marketplace list --json 모양([{ name, installLocation, … }])
export function marketsFromFile(data) {
  return Object.entries(data && typeof data === 'object' ? data : {}).filter(([, m]) => m && typeof m === 'object').map(([name, m]) => ({ ...m, name }));
}
// claude plugin marketplace list --json에는 autoUpdate, lastUpdated가 없고 source가 글자다({ source: 'github', repo }).
// 같은 이름의 known_marketplaces.json 항목으로 빈 값을 채우고, source는 설정에 적는 객체 모양으로 묶는다.
export function withKnownMarkets(markets, known) {
  const byName = new Map(marketsFromFile(known).map((k) => [k.name, k]));
  return (Array.isArray(markets) ? markets : []).map((m) => {
    if (!m || typeof m !== 'object') return m;
    const k = byName.get(m.name) || {};
    const own = typeof m.source === 'string'
      ? Object.fromEntries([['source', m.source], ...['repo', 'url', 'path', 'ref'].filter((f) => typeof m[f] === 'string').map((f) => [f, m[f]])])
      : (m.source && typeof m.source === 'object' ? m.source : null);
    return {
      ...m,
      lastUpdated: m.lastUpdated || k.lastUpdated,
      autoUpdate: typeof m.autoUpdate === 'boolean' ? m.autoUpdate : k.autoUpdate,
      source: (k.source && typeof k.source === 'object' ? k.source : null) || own,
    };
  });
}

// fromFiles: claude 명령 결과(state/의 plugin-list.json, plugin-markets.json) 대신 Claude Code의 파일을 읽는다.
// 이때 latest는 마켓플레이스 사본을 마지막으로 받은 때(marketUpdated)의 버전이다. 그 뒤 나온 버전은 모른다
export function versionsOf(rootArg, { fromFiles = false } = {}) {
  const o = open(rootArg);
  if (o.error) return o;
  const { root, cfg } = o;
  const readAbs = (f) => { try { return JSON.parse(fs.readFileSync(f, 'utf8').replace(/^﻿/, '')); } catch { return null; } };
  const read = (f) => readAbs(path.join(cfg.stateDir, f));
  const running = pluginVersion();
  if (isDevCopy()) return { dev: true, running, note: '저장소에서 불러온 개발 플러그인이라 플러그인을 올리지 않습니다.' };
  if (installHost() === 'codex') return { host: 'codex', running, note: 'Codex에서 플러그인을 관리하고 현재 설치본으로 작업 공간을 맞춥니다.' };
  const source = fromFiles ? 'files' : 'cli';
  let list, markets;
  if (fromFiles) {
    const dir = claudePluginsDir();
    list = installsFromFile(readAbs(path.join(dir, 'installed_plugins.json')));
    markets = marketsFromFile(readAbs(path.join(dir, 'known_marketplaces.json')));
  } else {
    list = read('plugin-list.json'); markets = read('plugin-markets.json');
    if (markets) markets = withKnownMarkets(markets, readAbs(path.join(claudePluginsDir(), 'known_marketplaces.json')));
    if (!list) return { error: 'no-plugin-list', detail: 'claude plugin list --json 결과를 ' + path.join(cfg.stateDir, 'plugin-list.json') + '에 먼저 저장하세요.' };
  }
  const inst = pickInstall(list, root);
  if (!inst) return { error: 'not-installed', running, source };
  const market = inst.id.split('@')[1] || null;
  const latest = markets ? latestIn(markets, market) : null;
  const m = markets ? marketOf(markets, market) : null;
  return {
    running, installed: inst.version, id: inst.id, scope: inst.scope, installPath: inst.installPath, market, latest,
    newer: !!(latest && isOlder(inst.version, latest)),
    source,
    // 마켓플레이스 사본을 마지막으로 받은 때와 자동 업데이트. 값이 없으면 null(autoUpdate가 없으면 기본값을 따르므로 꺼짐이 아니라 모름)
    marketUpdated: (m && m.lastUpdated) || null,
    autoUpdate: m && typeof m.autoUpdate === 'boolean' ? m.autoUpdate : null,
    // 마켓플레이스를 어디서 받는지. 설정의 extraKnownMarketplaces에 자동 업데이트를 켜 둘 때 쓴다
    marketSource: (m && m.source && typeof m.source === 'object' && m.source) || null,
  };
}

// 다음에 옮길 모양(있으면). 머물기로 한 모양이면 held
function nextMigration(cfg) {
  const m = nextOf(cfg)[0];
  return m ? { id: m.id, title: m.title, from: m.from, to: m.to, held: heldBy(cfg) } : null;
}
// 그 폴더가 이 플러그인보다 새 버전으로 맞춰져 있으면 맞추지 않는다(홈은 여러 프로젝트가 같이 쓰고 프로젝트마다 버전이 다를 수 있다)
const newerThanMe = (cfg) => !!(cfg.plugin && isOlder(pluginVersion(), cfg.plugin));

export function planRefreshOnly(rootArg) {
  const o = open(rootArg);
  if (o.error) return o;
  const { root, cfg } = o;
  if (newerThanMe(cfg)) return { skipped: 'newer', plugin: cfg.plugin, pluginTo: pluginVersion() };
  const refresh = planRefresh(root, cfg, { declined: readDeclined(cfg) });
  // Codex 전역 지침 블록(lib/codex.mjs). Codex를 쓰지 않으면 null. 표시가 짝이 안 맞으면(conflict) 맞추지 못하므로 맞출 것으로 세지 않는다
  const codex = planCodex();
  const codexClean = !codex || codex.state === 'skipped' || codex.state === 'conflict';
  return { schema: cfg.schema, pluginFrom: cfg.plugin, pluginTo: pluginVersion(), refresh, codex, upToDate: refreshClean(refresh) && !refresh.guideGaps.length && codexClean, migration: nextMigration(cfg) };
}

// 마이그레이션 없이 맞추기만 한다. hold를 적지 않는다(옮길지는 /siloroot:migrate에서 정한다)
export function applyRefreshOnly(rootArg, answersArg = {}) {
  const o = open(rootArg);
  if (o.error) return o;
  const { root, cfg } = o;
  if (newerThanMe(cfg)) return { skipped: 'newer', plugin: cfg.plugin, pluginTo: pluginVersion() };
  const declined = saveDeclined(cfg, (answersArg && answersArg.declined) || {});
  const plan = planRefresh(root, cfg, { declined });
  let backup = null;
  if (!refreshClean(plan)) backup = createBackup(root, { from: cfg.schema, to: cfg.schema, files: ['.siloroot/config.json', ...refreshChanges(plan)], creates: [] }).name;
  let refresh = null, refreshError = null, codex = null;
  try {
    refresh = applyRefresh(root, cfg, { declined });
    codex = applyCodex();
    updateConfig(root, { plugin: pluginVersion() });
  } catch (e) {
    refreshError = e.message;
  } finally {
    if (backup) { sealBackup(root, backup); pruneBackups(root); }
  }
  const out = { backup, refresh, codex, check: check(root), plugin: loadConfig(root).plugin, migration: nextMigration(loadConfig(root)) };
  if (refreshError) out.refreshError = refreshError;
  return out;
}

// 프로젝트(와 모양 3 이상이면 홈)의 뷰어 서버를 이 플러그인 버전으로. 옛 버전일 때만 바꾸고 브라우저는 열지 않는다
export async function swapServers(rootArg) {
  const o = open(rootArg);
  if (o.error) return o;
  const { cfg } = o;
  const version = pluginVersion();
  const one = async (c, label) => {
    const h = await ensureServer(c, { serve: SERVE, version });
    return { label, port: c.port, state: h.state, version: h.version || null, was: h.was, replaced: h.replaced, started: h.wasDown && !h.replaced, stopFailed: h.stopFailed };
  };
  const out = [await one(cfg, 'project')];
  // 개발 플러그인(--plugin-dir)은 홈 서버를 건드리지 않는다. 홈 서버는 다른 프로젝트도 같이 쓴다
  if (isDevCopy()) return { version, servers: out, homeSkipped: 'dev' };
  if ((cfg.schema ?? 0) >= 3 && cfg.mode !== 'home') {
    try {
      const u = readUser();
      const hc = !u.invalid && u.home ? loadConfig(u.home) : null;
      if (hc && hc.mode === 'home') out.push(await one(hc, 'home'));
    } catch { /* 홈을 못 찾으면 프로젝트만 */ }
  }
  return { version, servers: out };
}

// CHANGELOG.md의 "## <버전>" 절 가운데 from보다 새것이고 to(기본: 이 플러그인)보다 새것이 아닌 것. 새것이 앞
export function changesBetween(from, to = pluginVersion(), file = CHANGELOG) {
  let text;
  try { text = fs.readFileSync(file, 'utf8').replace(/^﻿/, '').replace(/\r\n/g, '\n'); } catch { return []; }
  const out = [];
  for (const part of text.split(/^## /m).slice(1)) {
    const nl = part.indexOf('\n'), head = (nl < 0 ? part : part.slice(0, nl)).trim(), body = nl < 0 ? '' : part.slice(nl + 1).trim();
    const v = (head.match(/^(\d+\.\d+\.\d+)/) || [])[1];
    if (!v) continue;
    if ((from && !isOlder(from, v)) || isOlder(to, v)) continue;
    out.push({ version: v, body });
  }
  return out;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const [target = process.cwd(), ...args] = process.argv.slice(2);
  const flag = (name) => { const i = args.indexOf(name); return i < 0 ? undefined : args[i + 1]; };
  timeScript(target, 'script', 'script:update');
  let res;
  try {
    if (args.includes('--versions')) res = versionsOf(target, { fromFiles: args.includes('--from-files') });
    else if (args.includes('--refresh-plan')) res = planRefreshOnly(target);
    else if (args.includes('--refresh')) {
      const file = flag('--answers');
      res = applyRefreshOnly(target, file ? JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '')) : {});
    } else if (args.includes('--servers')) res = await swapServers(target);
    else if (args.includes('--changes')) { const v = flag('--changes'); res = changesFor(target, v && !v.startsWith('--') ? v : null); }
    else if (args.includes('--plan')) res = planUpdate(target);
    else if (args.includes('--apply')) {
      const file = flag('--answers');
      res = applyUpdate(target, file ? JSON.parse(fs.readFileSync(file, 'utf8').replace(/^﻿/, '')) : {});
    } else if (args.includes('--restore')) {
      try {
        const name = flag('--restore');
        // 백업의 종류는 되돌리기 전에 manifest에서 읽는다(되돌리면 폴더 이름이 바뀐다)
        const kind = (listBackups(target).find((b) => b.name === name) || {}).kind;
        res = restoreBackup(target, name, { force: args.includes('--force') });
        const done = res.restored.length || res.removed.length;
        // 기존 문서 가져오기 백업이면 지운 문서를 가져온 기록에서 빼서 다음 init이 다시 묻게 한다
        if (kind === 'import' && res.removed.length) res.forgot = forgetRestored(target, res.removed);
        // 팀에 들이기 백업이면 되살아난 원본과 지운 안내를 기록에서 뺀다
        if (kind === 'adopt' && done) res.forgot = forgetAdopted(target, res);
      } catch (e) {
        if (e.message !== 'not-latest') throw e;
        res = { error: 'not-latest', latest: (listBackups(target)[0] || {}).name || null };
      }
    } else if (args.includes('--backups')) res = listBackups(target);
    else res = { error: 'usage', usage: 'update.mjs <폴더> --versions [--from-files] | --refresh-plan | --refresh [--answers <파일>] | --servers | --changes <옛 버전> | --plan | --apply [--answers <파일>] | --restore <이름> [--force] | --backups' };
  } catch (e) {
    console.error('업데이트하지 못했습니다: ' + e.message);
    process.exit(1);
  }
  console.log(JSON.stringify(res, null, 2));
}
