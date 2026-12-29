import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { loadConfig, writeConfig } from '../lib/config.mjs';
import { searchWorkspace } from '../lib/search-index.mjs';
import { makeProject, write } from './fixtures.mjs';

const report = fileURLToPath(new URL('./search-quality.mjs', import.meta.url));
test('전달량 보고서는 실제 두 응답의 UTF-8 합계와 같고 공유 범위 누락만 셈', async () => {
  const cwd = makeProject();
  writeConfig(cwd, { layout: 'wrapped', mode: 'project', schema: 4, port: 4180 });
  const cfg = loadConfig(cwd), query = '가나다';
  const sheet = '| 가나다 | `shared/design/a.md` | 1 |\n'.repeat(40);
  write(cfg.docsRoot, 'shared/decisions/document-search-expansion.md', sheet);
  write(cfg.docsRoot, 'shared/design/a.md', '# 시작\n## 근거\n가나다와 한글😀\n[연결](b.md)');
  write(cfg.docsRoot, 'shared/design/b.md', '# 참고');
  write(cfg.docsRoot, 'private/secret.md', '# 가나다');
  write(cfg.docsRoot, 'private/big.md', 'x'.repeat(2097153));
  const run = () => spawnSync(process.execPath, [report, '--cost'], { cwd, encoding: 'utf8' });
  const r = run();
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout.trim().split('\n').length, 1);
  // 시험지 자체는 측정 대상에서 제외한다. 같은 후보와 같은 길이의 판 식별자를 사용한다.
  const sizes = [];
  for (const compact of [false, true]) {
    const { result } = await searchWorkspace(cfg, { scope: 'shared', folder: 'shared/design', query, compact });
    assert.equal(result.related[0].path, 'shared/design/b.md');
    sizes.push(40 * Buffer.byteLength(JSON.stringify(result)));
  }
  const [fullBytes, compactBytes] = sizes;
  assert.deepEqual(JSON.parse(r.stdout), { version: 3, queries: 40, fullBytes, compactBytes,
    savedBytes: fullBytes - compactBytes, skipped: 0 });
  write(cfg.docsRoot, 'shared/large.md', 'x'.repeat(2097153));
  const partial = run();
  assert.equal(partial.status, 3);
  assert.equal(JSON.parse(partial.stdout).skipped, 1);
});
