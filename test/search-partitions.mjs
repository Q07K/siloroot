// node test/search-partitions.mjs <설치본> <새 시험 경로> build
// 종료된 뒤 같은 경로에 대해 read로 실행한다. 연구용 저장 형식으로 제품 색인과 분리한다.
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
import { filename, make, stamp } from './fixtures/search-experiments.mjs';

const [plugin, dest, mode] = process.argv.slice(2);
if (!plugin || !dest || !['build', 'read'].includes(mode)) throw Error('설치본과 경로, build 또는 read를 지정하세요.');
const load = file => import(pathToFileURL(path.resolve(plugin, 'lib', file)));
const { createSearch } = await load('search.mjs');
const { parseFrontmatter, titleOf, digest } = await load('documents.mjs');
const dir = path.resolve(dest);
const engine = createSearch();
const size = 10000, blocks = 100;
const start = performance.now();
const name = n => path.join(dir, 'part-' + n + '.json');
const report = extra => console.log(JSON.stringify({
  mode, ms: Math.round(performance.now() - start), peakMiB: Math.round(process.resourceUsage().maxRSS / 1024), ...extra
}));

if (mode === 'build') {
  fs.mkdirSync(dir);
  let bytes = 0;
  const hashes = [];
  for (let n = 0; n < blocks; n++) {
    const docs = [], index = new Map();
    for (let i = 0; i < size; i++) {
      const id = n * size + i;
      const text = make(id), file = filename(id), fm = parseFrontmatter(text);
      const doc = { path: file, title: titleOf(text, file, fm), text, fm, refs: [] };
      docs.push(doc);
      engine.indexDocument(index, i, doc);
    }
    const data = Buffer.from(JSON.stringify({ docs, index: [...index] }));
    hashes.push(digest(data));
    fs.writeFileSync(name(n), data, { flag: 'wx' });
    bytes += data.length;
    if ((n + 1) % 20 === 0) report({ blocks: n + 1, bytes });
  }
  fs.writeFileSync(path.join(dir, 'manifest.json'), JSON.stringify(hashes), { flag: 'wx' });
} else {
  const hashes = JSON.parse(fs.readFileSync(path.join(dir, 'manifest.json'), 'utf8'));
  assert.equal(hashes.length, blocks);
  const jobs = [995, 99995, 499995, 999995].map(id => ({ query: stamp(id), id }));
  // 부분 일치이므로 model249980~model249989도 일치한다. 모두 점수가 같아 경로로 정렬된다.
  const models = [24998, ...Array.from({ length: 10 }, (_, i) => 249980 + i)];
  jobs.push({ query: 'model24998 최종 채택', models }, { query: '재현 확인' });
  const found = jobs.map(() => ({ total: 0, docs: [] }));
  const search = (docs, query) => engine.search(docs, {
    query, match: 'all', rank: 'field', limit: 5, related: 0
  });
  let readMs = 0;
  for (let n = 0; n < blocks; n++) {
    const t = performance.now();
    const raw = fs.readFileSync(name(n));
    assert.equal(digest(raw), hashes[n]);
    const part = JSON.parse(raw);
    assert.equal(part.docs.length, size);
    const index = new Map(part.index);
    readMs += performance.now() - t;
    for (const [j, { query }] of jobs.entries()) {
      const ids = engine.candidates(index, { query, sorted: true });
      const pool = ids ? [...ids].map(i => part.docs[i]) : part.docs;
      if (!pool.length) continue;
      const result = search(pool, query);
      found[j].total += result.total;
      const selected = new Set(result.hits.map(h => h.path));
      found[j].docs.push(...pool.filter(d => selected.has(d.path)));
    }
    if ((n + 1) % 20 === 0) report({ blocks: n + 1, readMs: Math.round(readMs) });
  }
  // 고정 점수와 경로순 동률 처리에만 적용한다. BM25나 자동 확장은 이 방식으로 합치지 않는다.
  const results = jobs.map(({ query, id, models }, j) => {
    const { docs, total } = found[j];
    const top = search(docs, query).hits.map(h => h.path);
    if (id !== undefined) {
      assert.equal(total, 1);
      assert.deepEqual(top, [filename(id)]);
    } else if (models) {
      assert.equal(total, models.length);
      assert.deepEqual(top, models.map(m => filename(4 * m + 3)).sort().slice(0, 5));
    } else {
      assert.equal(total, 666666);
      assert.deepEqual(top, [1, 2, 4, 5, 7].map(filename));
    }
    return { query, total, merged: docs.length, top };
  });
  report({ readMs: Math.round(readMs), results });
}
