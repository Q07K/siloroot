import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { makeProject } from './fixtures.mjs';
import { filename, make } from './fixtures/search-experiments.mjs';
import { cases, setup, spec } from './fixtures/search-domains.mjs';
import { loadConfig } from '../lib/config.mjs';
import { scanDocuments, parseFrontmatter } from '../lib/documents.mjs';

test('규모 시험의 정답과 폐기된 판이 동일 모델에 속하고 인용 행이 맞는다', () => {
  for (const id of [99992, 99993, 99994, 99995]) {
    const text = make(id);
    assert.match(text, /model24998 /);
    assert.equal(parseFrontmatter(text).status, id === 99995 ? '확정' : '폐기');
  }
  assert.equal(filename(99995), 'shared/experiments/g199/run0099995.md');
  const lines = make(99995).split('\n');
  assert.match(lines[7], /seed 93819$/);
  assert.match(lines[9], /기준값 844점$/);
});

test('유지보수 두 판 모두 보류안과 과거 기록이 실제 검색 범위 안에 있다', async () => {
  const dir = makeProject();
  for (const phase of [1, 2]) {
    const root = path.join(dir, 'phase-' + phase);
    setup(root, phase);
    const cfg = loadConfig(root);
    const { files, skipped } = await scanDocuments(cfg, { scope: 'shared' });
    assert.deepEqual(skipped, []);
    // 매 차례 바꾸는 maintenance.md 규칙 파일을 추가하기 전의 수다.
    assert.equal(files.length, (107 + phase) * cases.length);
    const paths = new Set(files.map(f => f.path));
    for (const [i] of cases.entries()) {
      const { key, rel, rule, line } = spec(i, phase);
      for (const p of [rel, 'shared/ideas/' + key + '-proposal.md', 'shared/issues/' + key + '-past.md']) {
        assert.ok(paths.has(p), p);
      }
      const history = [...paths].filter(p => p.startsWith('shared/history/' + key + '-'));
      assert.equal(history.length, 105);
      const read = p => fs.readFileSync(path.join(cfg.docsRoot, p), 'utf8');
      assert.equal(parseFrontmatter(read(rel)).status, '확정');
      assert.equal(read(rel).split('\n')[line - 1], '- ' + rule);
      if (phase === 2) assert.equal(parseFrontmatter(read(spec(i, 1).rel)).status, '폐기');
    }
  }
});
