// 명시적으로 검토를 마친 문서만 기준을 저장한다. 자동 조회로는 기준이 바뀌지 않는다.
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { digest } from './documents.mjs';

function fileOf(cfg, scope, action, target) {
  const id = digest(JSON.stringify([scope, action, target]));
  return path.join(cfg.stateDir, 'review-' + scope + '-' + id + '-private.json');
}

function safeDirectory(cfg, create = false) {
  for (const dir of [path.dirname(cfg.stateDir), cfg.stateDir]) {
    if (create && !fs.existsSync(dir)) fs.mkdirSync(dir);
    if (!fs.lstatSync(dir).isDirectory()) throw new Error('검토 기록 경로를 확인하세요.');
  }
}

// 개별 문서마다 파일 존재를 묻지 않게 디렉터리를 한 번 읽는다.
export function readReviews(cfg, scope, action) {
  const result = new Map();
  try {
    safeDirectory(cfg);
    for (const file of fs.readdirSync(cfg.stateDir, { withFileTypes: true })) {
      if (!file.isFile() || !file.name.startsWith('review-' + scope + '-') || !/^review-(shared|private|workspace)-[a-f0-9]{64}-private\.json$/.test(file.name)) continue;
      try {
        const full = path.join(cfg.stateDir, file.name);
        const data = JSON.parse(fs.readFileSync(full, 'utf8'));
        const { entry } = data;
        if (entry.scope === scope && entry.action === action && entry.version === 1 &&
            fileOf(cfg, scope, action, entry.target) === full && digest(JSON.stringify(entry)) === data.checksum) {
          result.set(entry.target, { ...entry, sources: new Map(entry.sources) });
        }
      } catch { /* 불완전한 기록은 미확인으로 둔다 */ }
    }
  } catch { /* 아직 기록이 없음 */ }
  return result;
}

export function recordReview(cfg, index, { scope, action, target }) {
  safeDirectory(cfg, true);
  const file = fileOf(cfg, scope, action, target);
  const entry = { version: 1, scope, action, target, hash: index.byPath.get(target).hash,
    sources: [...index.inputs(target, action)], recordedAt: new Date().toISOString() };
  const temp = file + '.' + randomUUID() + '.tmp';
  try {
    fs.writeFileSync(temp, JSON.stringify({ entry, checksum: digest(JSON.stringify(entry)) }), { flag: 'wx', mode: 0o600 });
    fs.renameSync(temp, file);
  } finally {
    try { fs.unlinkSync(temp); } catch { /* 교체 완료 */ }
  }
}

export function reviewStatus(index, target, action, previous, inputs = index.inputs(target, action)) {
  if (!previous) return { status: 'unverified', changes: [] };
  const changes = [];
  if (index.byPath.get(target)?.hash !== previous.hash) changes.push({ path: target, reason: 'document' });
  for (const [p, hash] of inputs) {
    if (!hash) changes.push({ path: p, reason: 'missing' });
    else if (!previous.sources.has(p)) changes.push({ path: p, reason: 'added' });
    else if (previous.sources.get(p) !== hash) changes.push({ path: p, reason: 'changed' });
  }
  for (const p of previous.sources.keys()) {
    if (!inputs.has(p)) changes.push({ path: p, reason: index.byPath.has(p) ? 'removed' : 'missing' });
  }
  return { status: changes.length ? 'review' : 'unchanged', changes, recordedAt: previous.recordedAt };
}

export function impact(index, reviews, { changed, action }) {
  const affected = [];
  for (const target of index.byPath.keys()) {
    const before = reviews.get(target);
    if (!changed && !before) continue;
    const inputs = index.inputs(target, action);
    if (changed && !(inputs.has(changed) || before?.sources.has(changed))) continue;
    const result = reviewStatus(index, target, action, before, inputs);
    if (changed || result.status === 'review') affected.push({ target, ...result });
  }
  return affected;
}
