import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { makeProject, write } from './fixtures.mjs';
import { loadConfig, writeConfig } from '../lib/config.mjs';
import { preparePatch, commitPatch, loadIndex, changedPaths, mergeGraph } from '../viewer/graph-index.mjs';
import { renderPage } from '../viewer/render.mjs';

test('축소한 그래프는 현재 500개 밖의 폴더, 폴더 내부 연결과 필터를 함께 집계함', () => {
  const template = fs.readFileSync(new URL('../viewer/template.html', import.meta.url), 'utf8');
  const start = template.indexOf('function folderOverview()'), end = template.indexOf('function graphData(', start);
  assert(start >= 0 && end > start);
  const docs = Array.from({ length: 2200 }, (_, i) => ({
    path: i + '.md', folder: i < 500 ? 'a' : 'b', arcs: [],
  }));
  docs[0].arcs = [3, 2199 * 3 + 1];
  docs[2100].arcs = [2];
  const kinds = ['link', 'code', 'prop'];
  const GS = { showCommon: true, showArch: true, kinds: {}, hidden: new Set() };
  for (const D of [{ docs, kinds }, { docs, edges: docs.flatMap(d => d.arcs.map(c =>
    ({ from: d.path, to: docs[Math.floor(c / 3)].path, kind: kinds[c % 3] }))) }]) {
    GS.kinds = {}; GS.hidden.clear(); GS.hideIso = false;
    const summary = vm.runInNewContext(template.slice(start, end) + '\nfolderOverview', { D, GS });
    const { groups, pairs } = summary();
    assert.equal(groups.get('a').inside, 1);
    assert.equal(groups.get('b').count, 1700);
    assert.equal([...pairs.values()][0].count, 2);
    GS.kinds.prop = false;
    GS.hideIso = true;
    assert.equal(summary().groups.get('b').count, 1);
    GS.hidden.add('a');
    assert.equal(summary().pairs.size, 0);
    assert.equal(summary().groups.get('b').count, 0);
  }
});

const builder = fileURLToPath(new URL('../viewer/build.mjs', import.meta.url));
function build(cfg, persist = false) {
  execFileSync(process.execPath, [builder, cfg.root, '--web', 'test', '--data-only', ...(persist ? ['--persist-graph'] : [])]);
  return JSON.parse(fs.readFileSync(path.join(cfg.stateDir, 'data-web-private.json'), 'utf8'));
}
function graph(data) {
  return data.docs.map(d => [d.path, d.title, d.folder, d.hash, d.linkMap || {},
    d.arcs.map(c => [data.docs[Math.floor(c / 3)].path, c % 3]).sort()]).sort();
}

test('폴더 이동, 파일명 중복, 미해결 링크와 삭제 뒤 부분 갱신이 전체 빌드와 일치함', async () => {
  const root = makeProject();
  writeConfig(root, { port: 4202 });
  const cfg = loadConfig(root);
  const a = '02-study/a.md', b = '03-ideas/b.md', c = '02-study/b.md', x = '03-ideas/x.md';
  write(root, a, '---\nrelated: [' + b + ', ' + x + ']\n---\n# 본문\n[문서](b.md) [폴더](../03-ideas)\n');
  write(root, b, '# 대상');
  const client = build(cfg, true);
  const patch = async paths => {
    const record = loadIndex(cfg);
    assert.deepEqual((await changedPaths(cfg, record)).sort(), [...paths].sort());
    const change = await preparePatch(cfg, record, paths);
    assert(change);
    assert(commitPatch(cfg, record, change));
    mergeGraph(client, change.delta);
    const full = build(cfg);
    assert.deepEqual(graph(client), graph(full));
    assert.deepEqual(graph(loadIndex(cfg).data), graph(full));
    assert.equal(client.edgeCount, full.edgeCount);
    assert.deepEqual(await changedPaths(cfg, loadIndex(cfg)), []);
  };
  write(root, x, '# 추가');
  write(root, c, '# 같은 이름');
  write(root, '03-ideas/README.md', '# 폴더');
  await patch([x, c, '03-ideas/README.md']);
  fs.renameSync(path.join(root, b), path.join(root, '02-study/new.md'));
  fs.unlinkSync(path.join(root, c));
  await patch([b, c, '02-study/new.md']);
  write(root, b, '# 복구');
  await patch([b]);
  write(root, a, '# 변경\n<!-- siloroot:depends 03-ideas/b.md -->');
  assert.equal(await preparePatch(cfg, loadIndex(cfg), [a]), null);
});

test('손상된 색인과 비교 기준 변경은 전체 빌드로 넘기고 원문 안의 태그는 실행하지 않음', () => {
  const root = makeProject();
  writeConfig(root, { port: 4203 });
  const cfg = loadConfig(root);
  write(root, '02-study/a.md', '# </script><script>throw 7348</script>\n');
  const data = build(cfg, true);
  assert(!renderPage(data).includes('<script>throw 7348'));
  const file = path.join(cfg.stateDir, 'graph-index-private.json');
  const record = loadIndex(cfg);
  record.data.docs[0].arcs.push(99999999);
  fs.writeFileSync(file, JSON.stringify(record));
  assert.equal(loadIndex(cfg), null);
  fs.writeFileSync(file, '{');
  assert.equal(loadIndex(cfg), null);
  build(cfg, true);
  assert(loadIndex(cfg));
  fs.writeFileSync(path.join(cfg.stateDir, 'web-edits.jsonl'), '{}\n');
  assert.equal(loadIndex(cfg), null);
});
