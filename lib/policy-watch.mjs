// 작업별로 다른 파일에 저장한다. 별개 도구가 동시에 등록해도 다른 작업의 기준을 덮지 않는다.
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { digest, scanDocuments, mapFiles, readText } from './documents.mjs';
import { validPath } from './rule-path.mjs';
import { safeSession, readTurn } from './trail.mjs';

const folders = ['shared/conventions', 'shared/decisions'];
const retry = { status: 'unknown', message: '적용 규칙을 다시 확인하세요. policy --watch로 기준을 갱신하세요.' };
const taskId = t => digest(JSON.stringify([t.scope, t.target, t.action, t.type ?? null]));

export function policySession(cfg) {
  return safeSession(process.env.CODEX_THREAD_ID) || safeSession(process.env.CLAUDE_SESSION_ID) ||
    safeSession(readTurn(cfg)?.session);
}

function prefix(cfg, session, create = false) {
  if (!safeSession(session)) throw new Error('세션을 확인할 수 없습니다.');
  for (const dir of [path.dirname(cfg.stateDir), cfg.stateDir]) {
    if (create && !fs.existsSync(dir)) fs.mkdirSync(dir);
    const info = fs.lstatSync(dir, { throwIfNoEntry: false });
    if (info && !info.isDirectory()) throw new Error('상태 폴더를 확인하세요.');
  }
  return 'policy-' + digest(session);
}

function load(file) {
  if (!fs.lstatSync(file).isFile()) throw new Error('추적 파일을 확인하세요.');
  const { entry, checksum } = JSON.parse(fs.readFileSync(file, 'utf8'));
  const t = entry.task;
  if (entry.version !== 1 || digest(JSON.stringify(entry)) !== checksum ||
      !validPath(t.target) || !['shared', 'workspace'].includes(t.scope) ||
      (t.scope === 'shared' && t.target.startsWith('private/'))) throw new Error('규칙 추적 기록이 손상되었습니다.');
  return { entry, checksum, file };
}

// 직전 버전의 세션당 한 파일도 읽는다. 같은 대상이 다시 등록되면 새 파일이 우선한다.
function records(cfg, session, expected, includeDuplicates = false) {
  const key = prefix(cfg, session);
  if (!fs.existsSync(cfg.stateDir)) return [];
  const tasks = new Map();
  const pattern = new RegExp('^' + key + '(?:-([a-f0-9]{64}))?-private\\.json$');
  const broken = [];
  for (const name of fs.readdirSync(cfg.stateDir)) {
    const match = pattern.exec(name);
    if (!match || (expected && match[1] && match[1] !== taskId(expected))) continue;
    const file = path.join(cfg.stateDir, name);
    try {
      const value = load(file);
      const id = taskId(value.entry.task);
      if (match[1] && id !== match[1]) throw new Error('작업 식별자가 다릅니다.');
      if (expected && id !== taskId(expected)) continue;
      if (includeDuplicates) tasks.set(file, value);
      else if (match[1] || !tasks.has(id)) tasks.set(id, value);
    } catch { broken.push({ file, broken: true }); }
  }
  return [...tasks.values(), ...broken];
}

function save(file, entry) {
  const tmp = file + '.' + randomUUID() + '.tmp';
  try {
    fs.writeFileSync(tmp, JSON.stringify({ entry, checksum: digest(JSON.stringify(entry)) }),
      { mode: 0o600, flag: 'wx' });
    fs.renameSync(tmp, file);
  } finally {
    try { fs.unlinkSync(tmp); } catch { /* 교체 완료 */ }
  }
}

export function stopWatch(cfg, session, task) {
  const key = prefix(cfg, session);
  const matches = records(cfg, session, task, true);
  const exact = task && key + '-' + taskId(task) + '-private.json';
  for (const { file, broken } of matches) {
    if (task && broken && path.basename(file) !== exact) continue;
    fs.unlinkSync(file);
  }
}

export function listWatches(cfg, session, scope) {
  const rows = records(cfg, session);
  return { tasks: rows.filter(r => !r.broken && (scope === 'workspace' || r.entry.task.scope === scope)).map(r => r.entry.task),
    damaged: rows.filter(r => r.broken).length };
}

function signature(docs, target) {
  const inputs = [];
  for (const doc of docs) {
    if (doc.path === target || folders.some(p => doc.path.startsWith(p + '/'))) {
      inputs.push([doc.path, doc.hash]);
    }
  }
  inputs.sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0);
  return digest(JSON.stringify(inputs));
}

async function hashes(cfg, request) {
  const { files, skipped } = await scanDocuments(cfg, request);
  if (skipped.length) throw new Error('일부 문서를 읽지 못했습니다.');
  return mapFiles(files, async file => ({ path: file.path, hash: digest(await readText(file)) }));
}

// 같은 메시지 안에서 규칙 원문은 한 번만 읽고 전체 재판정도 영역별 한 번만 한다.
function batch(cfg) {
  const cache = new Map();
  function once(key, fn) {
    if (!cache.has(key)) cache.set(key, fn());
    return cache.get(key);
  }
  return {
    async signature({ scope, target }) {
      const rules = await once('rules', async () =>
        (await Promise.all(folders.map(folder => hashes(cfg, { scope: 'shared', folder })))).flat());
      const extra = /\.(md|markdown)$/i.test(target) && !folders.some(p => target.startsWith(p + '/'))
        ? await once(scope + ':' + target, () => hashes(cfg, { scope, exactPath: target })) : [];
      return signature([...rules, ...extra], target);
    },
    inspect: scope => once(scope, async () => {
      const { inspectWorkspace } = await import('./task-context.mjs');
      return inspectWorkspace(cfg, { scope });
    }),
  };
}

function snapshot(index, task, policy) {
  return {
    version: 1, task, signature: signature(index.byPath.values(), task.target),
    required: policy.required.map(r => [r.path, r.hash, r.reason]),
    reference: digest(JSON.stringify(policy.reference)),
  };
}

export function startWatch(cfg, session, task, index, policy) {
  const key = prefix(cfg, session, true);
  const legacy = path.join(cfg.stateDir, key + '-private.json');
  const file = path.join(cfg.stateDir, key + '-' + taskId(task) + '-private.json');
  save(file, snapshot(index, task, policy));
  try {
    if (taskId(load(legacy).entry.task) === taskId(task)) fs.unlinkSync(legacy);
  } catch { /* 옛 파일이 없거나 손상된 경우 다른 작업 기록을 지우지 않는다. */ }
}

export function withText(index, rule) {
  const text = index.byPath.get(rule.path).text;
  return { ...rule, text: text.slice(0, 1600), truncated: text.length > 1600 };
}

async function compare(source, row) {
  const { task, signature: oldSig, required, reference } = row.entry;
  const sig = await source.signature(task);
  if (sig === oldSig) return null;
  const { index, skipped } = await source.inspect(task.scope);
  const policy = index.policy(task);
  if (skipped.length || policy.unresolved.length || index.issuesFor(task.target, task.action).length) return { ...retry, ...task };
  const next = snapshot(index, task, policy);
  if (next.signature !== sig) return { ...retry, ...task };
  const old = new Map(required.map(([p, hash, reason]) => [p, { hash, reason }]));
  const changed = [];
  for (const rule of policy.required) {
    const prev = old.get(rule.path);
    if (!prev || prev.hash !== rule.hash || prev.reason !== rule.reason) {
      changed.push({ change: prev ? 'changed' : 'added', ...withText(index, rule) });
    }
    old.delete(rule.path);
  }
  const removed = [...old.keys()];
  const referenceChanged = reference !== next.reference;
  row.next = next;
  return changed.length || removed.length || referenceChanged
    ? { status: 'changed', ...task, changed, removed, referenceChanged } : null;
}

function combine(results) {
  if (!results.length) return { status: 'unchanged' };
  if (results.length === 1) return results[0];
  // 여러 작업이 같은 규칙을 받으면 본문은 한 번만 보낸다.
  const seen = new Set();
  const updates = results.map(r => !r.changed ? r : { ...r, changed: r.changed.map(rule => {
    if (seen.has(rule.path)) return { path: rule.path, change: rule.change, reason: rule.reason };
    seen.add(rule.path);
    return rule;
  }) });
  return { status: results.some(r => r.status === 'unknown') ? 'unknown' : 'changed', updates };
}

// 소비자가 출력을 마치기 전에 훅이 종료되면 다음 조회에서 다시 전달한다.
export async function prepareWatch(cfg, session, expected, scope = 'workspace') {
  try {
    const rows = records(cfg, session, expected).filter(r =>
      scope === 'workspace' || r.broken || r.entry.task.scope === scope);
    if (!rows.length) return { changes: expected ? retry : null };
    if (cfg.mode === 'home' || cfg.schema < 3) return { changes: retry };
    const source = batch(cfg), updates = [];
    for (const row of rows) {
      try {
        const result = row.broken ? retry : await compare(source, row);
        if (result) updates.push(result);
      } catch { updates.push({ ...retry, ...row.entry?.task }); }
    }
    const result = combine(updates);
    if (!expected && JSON.stringify(result).length > 2550) {
      return { changes: { ...retry, message: '여러 규칙이 바뀌었습니다. policy --list로 대상을 보고 각 작업에 --check를 실행하세요.' } };
    }
    function commit() {
      for (const row of rows) {
        if (!row.next) continue;
        try {
          if (load(row.file).checksum === row.checksum) save(row.file, row.next);
        } catch { /* 동시 해제나 쓰기 실패 시 기존 기준을 유지한다. */ }
      }
    }
    return { changes: result, commit };
  } catch { return { changes: retry }; }
}

export function changedPaths(changes) {
  return [...new Set((changes.updates ?? [changes]).flatMap(u => (u.changed ?? []).map(r => r.path)))];
}

export function sendJson(value) {
  return new Promise((resolve, reject) => {
    process.stdout.write(JSON.stringify(value) + '\n', error => error ? reject(error) : resolve());
  });
}
