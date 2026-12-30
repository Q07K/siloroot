// 저장소 루트에서 node test/search-quality.mjs 로 실행한다. 현재 문서가 바뀌면 순위도 달라진다.
import fs from 'node:fs';
import assert from 'node:assert/strict';
import { loadConfig } from '../lib/config.mjs';
import { scanDocuments, mapFiles, readDocument } from '../lib/documents.mjs';
import { createSearch } from '../lib/search.mjs';

const report = 'shared/decisions/document-search-expansion.md';
const source = fs.readFileSync('.siloroot/' + report, 'utf8');
const cases = [...source.matchAll(/^\| ([^|]+?) \| `(shared\/[^|]+\.md)` \| [^\n]+$/gm)];
assert.equal(cases.length, 40, '결정 기록의 검색어와 목표 문서 표를 확인하세요.');
const excluded = new Set([report, 'shared/design/document-search.md', 'shared/decisions/document-search.md',
  'shared/requirements/document-search.md', 'private/discussions/2026-12-27-document-search.md',
  'shared/decisions/document-search-retry.md', 'private/sources/2026-12-27-document-search-retry.md',
  'shared/decisions/document-search-fresh-sessions.md', 'private/sources/2026-12-27-document-search-fresh-sessions.md',
  'shared/ideas/task-context.md', 'shared/requirements/task-context.md',
  'shared/decisions/task-context.md', 'private/sources/2026-12-27-task-context.md',
  'shared/decisions/search-cost.md', 'private/sources/2026-12-27-search-cost.md',
  'shared/decisions/search-token-usage.md', 'private/sources/2026-12-27-search-token-usage.md',
  'shared/decisions/policy-watch.md', 'private/sources/2026-12-28-policy-watch.md',
  'shared/decisions/multi-policy-watch.md', 'private/sources/2026-12-28-multi-policy-watch.md',
  'shared/decisions/installed-auto-compact.md', 'private/sources/2026-12-28-installed-auto-compact.md',
  'private/sources/2026-12-28-installed-answers.md',
  'shared/decisions/hook-recovery.md', 'private/sources/2026-12-28-hook-recovery.md',
  'private/sources/2026-12-28-recovery-answers.md',
  'shared/decisions/prompt-recovery.md', 'private/sources/2026-12-28-prompt-recovery.md',
  'private/sources/2026-12-28-prompt-answers.md',
  'shared/decisions/prompt-speed.md', 'private/sources/2026-12-28-prompt-speed.md',
  'private/sources/2026-12-28-prompt-speed-answers.md',
  'shared/decisions/prompt-startup.md', 'private/sources/2026-12-28-prompt-startup.md',
  'private/sources/2026-12-28-prompt-startup-answers.md',
  'shared/decisions/prompt-workers.md', 'private/sources/2026-12-29-prompt-workers.md',
  'private/sources/2026-12-29-prompt-workers-answers.md',
  'shared/decisions/prompt-fallback.md', 'private/sources/2026-12-29-prompt-fallback.md',
  'private/sources/2026-12-29-prompt-fallback-answers.md',
  'shared/decisions/prompt-shortcut.md', 'private/sources/2026-12-29-prompt-shortcut.md',
  'private/sources/2026-12-29-prompt-shortcut-answers.md',
  'shared/decisions/prompt-standby.md', 'private/sources/2026-12-29-prompt-standby.md',
  'private/sources/2026-12-29-prompt-standby-answers.md',
  'shared/decisions/query-recovery.md', 'private/sources/2026-12-29-query-recovery.md',
  'private/sources/2026-12-29-query-recovery-answers.md',
  'shared/decisions/evidence-review.md', 'private/sources/2026-12-29-evidence-review.md',
  'private/sources/2026-12-29-evidence-review-answers.md',
  'shared/decisions/first-search-proof.md', 'private/sources/2026-12-29-first-search-proof.md',
  'private/sources/2026-12-29-first-search-proof-answers.md',
  'shared/decisions/search-intent.md', 'private/sources/2026-12-29-search-intent.md',
  'private/sources/2026-12-29-search-intent-answers.md',
  'shared/decisions/candidate-evidence.md', 'private/sources/2026-12-29-candidate-evidence.md',
  'private/sources/2026-12-29-candidate-evidence-answers.md',
  'shared/decisions/question-recovery.md', 'private/sources/2026-12-29-question-recovery.md',
  'private/sources/2026-12-29-question-recovery-answers.md',
  'shared/decisions/search-constraints.md', 'private/sources/2026-12-29-search-constraints.md',
  'private/sources/2026-12-29-search-constraints-answers.md',
  'shared/decisions/scoped-evidence.md', 'private/sources/2026-12-29-scoped-evidence.md',
  'private/sources/2026-12-29-scoped-evidence-answers.md',
  'shared/decisions/context-recovery.md', 'private/sources/2026-12-29-context-recovery.md',
  'private/sources/2026-12-29-context-recovery-answers.md',
  'shared/decisions/evidence-delivery.md', 'private/sources/2026-12-29-evidence-delivery.md',
  'private/sources/2026-12-29-evidence-delivery-answers.md',
  'shared/decisions/full-evidence.md', 'private/sources/2026-12-29-full-evidence.md',
  'private/sources/2026-12-29-full-evidence-answers.md',
  'shared/decisions/search-capacity.md', 'shared/issues/search-index-capacity.md',
  'shared/issues/search-excluded-status.md', 'private/sources/2026-12-30-search-capacity.md',
  'private/sources/2026-12-30-search-capacity-answers.md',
  'shared/decisions/resident-search.md', 'private/sources/2026-12-30-resident-search.md',
  'private/sources/2026-12-30-resident-search-answers.md',
  'shared/decisions/indirect-search.md', 'shared/issues/search-indirect-limits.md',
  'private/sources/2026-12-30-indirect-search.md', 'private/sources/2026-12-30-indirect-search-answers.md',
  'shared/decisions/paraphrase-search.md', 'private/sources/2026-12-30-paraphrase-search.md',
  'private/sources/2026-12-30-paraphrase-search-answers.md']);
const cost = process.argv.includes('--cost');
const priority = process.argv.includes('--p0');
assert.ok(!(cost && priority), '전달량과 검색 우선순위는 따로 측정하세요.');
const range = cost ? { scope: 'shared' } : {};
const { files, skipped } = await scanDocuments(loadConfig('.'), range);
const docs = (await mapFiles(files.filter(f => priority || !excluded.has(f.path)), async file => {
  try { return await readDocument(file); }
  catch (err) {
    if (!cost) throw err;
    skipped.push(file.path);
    return null;
  }
})).filter(Boolean);
const engine = createSearch(), index = new Map();
const version = engine.version(docs, skipped, range);
for (const doc of docs) engine.indexDocument(index, doc, doc);
const select = q => engine.candidates(index, { query: q }) || docs;
if (priority) {
  assert.equal(skipped.length, 0);
  const { evaluate } = await import('./search-p0.mjs');
  await evaluate(engine, docs, cases, excluded);
} else if (cost) {
  let fullBytes = 0, compactBytes = 0;
  for (const [, query] of cases) {
    const req = { ...range, query };
    const full = engine.search(docs, req, version, select);
    const compact = engine.search(docs, { ...req, compact: true }, version, select);
    for (const key of ['hits', 'related']) {
      const before = full[key] || [], after = compact[key] || [];
      assert.ok(before.length === after.length && before.every((h, i) =>
        h.path === after[i].path && h.from === after[i].from), '간략 출력의 후보 순서가 다릅니다.');
    }
    fullBytes += Buffer.byteLength(JSON.stringify(full));
    compactBytes += Buffer.byteLength(JSON.stringify(compact));
  }
  console.log(JSON.stringify({ version: 3, queries: cases.length, fullBytes, compactBytes,
    savedBytes: fullBytes - compactBytes, skipped: skipped.length }));
  if (skipped.length) process.exitCode = 3;
} else {
  printQuality();
}

function printQuality() {
  const variants = {
    '기존': { match: 'all', related: 0 },
    A: { expand: false, related: 0 },
    B: { match: 'all', rank: 'bm25', related: 0 },
    C: { match: 'all' },
    D: { rewrite: false, related: 0 },
    '기본': {},
    '기본+B': { rank: 'bm25' },
  };
  console.log('문서', docs.length, version);
  const totals = {};
  for (const name of Object.keys(variants)) totals[name] = { '1위': 0, '상위5': 0, '연결추가': 0, '0건': 0 };
  const rows = [];
  for (const [, query, path] of cases) {
    assert.ok(docs.some(d => d.path === path), '목표 문서가 없습니다. ' + path);
    const row = { '검색어': query };
    for (const [name, options] of Object.entries(variants)) {
      const req = { query, ...options };
      const result = engine.search(docs, req, version, select);
      assert.deepEqual(result, engine.search(docs, req, version), query);
      const rank = result.hits.findIndex(d => d.path === path) + 1;
      const linked = result.related?.some(d => d.path === path);
      row[name] = rank || (linked ? '연결' : '—');
      const counts = totals[name];
      if (rank === 1) counts['1위']++;
      if (rank) counts['상위5']++;
      if (linked) counts['연결추가']++;
      if (!result.total) counts['0건']++;
    }
    rows.push(row);
  }
  console.table(rows);
  console.table(totals);
}
