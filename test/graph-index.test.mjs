import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { makeProject, write } from './fixtures.mjs';
import { loadConfig, writeConfig } from '../lib/config.mjs';
import { preparePatch, commitPatch, loadIndex, syncIndex, changedPaths, mergeGraph } from '../viewer/graph-index.mjs';
import { renderPage, sendCachedPage } from '../viewer/render.mjs';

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

test('첫 웹 색인의 본문·코드·속성 선과 원문이 오프라인 및 저장 결과와 일치함', () => {
  const root = makeProject();
  writeConfig(root, { port: 4202 });
  const cfg = loadConfig(root);
  const a = '03-ideas/a.md', b = '02-study/b.md';
  write(root, a, '---\ntype: rule\nrelated: [' + b + ', ' + a + ']\n---\n# </script>\n[대상](../02-study/b.md) [중복](../02-study/b.md) `02-study/b.md`');
  write(root, b, '# 대상');
  const web = build(cfg, true);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(cfg.stateDir, 'graph-index-private.json'))).data, web);
  const reopened = loadIndex(cfg).data;
  assert.equal(reopened.changes.first, false);
  assert.equal(reopened.prevBuiltAt, web.builtAt);
  assert.deepEqual(reopened.docs, web.docs);
  execFileSync(process.execPath, [builder, root, '--data-only']);
  const offline = JSON.parse(fs.readFileSync(path.join(cfg.stateDir, 'data-private.json')));
  const restored = web.docs.flatMap(d => d.arcs.map(c => ({
    from: d.path, to: web.docs[Math.floor(c / 3)].path, kind: web.kinds[c % 3],
  })));
  assert.equal(web.edgeCount, 3);
  assert.deepEqual(restored, offline.edges);
  assert.deepEqual(web.docs.find(d => d.path === a).related, [b, a]);
  assert.equal(web.docs.find(d => d.path === a).title, '</script>');
  assert.equal(web.docs.find(d => d.path === b).text, undefined);
});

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

test('저장 색인은 검증한 문서만 보내며 변경 확인에는 해당 색인의 경로와 지문만 재사용함', async () => {
  const root = makeProject('한글 __VIEWER_DATA__');
  writeConfig(root, { port: 4203 });
  const cfg = loadConfig(root), file = path.join(cfg.stateDir, 'graph-index-private.json');
  const a = '02-study/a.md';
  write(root, a, '# </script><script>throw 7348</script>\n');
  build(cfg, true);
  function check(fast) {
    const page = {}, { data } = loadIndex(cfg, page);
    assert.equal(Buffer.isBuffer(page.docs), fast);
    const parts = [];
    sendCachedPage({ write: s => parts.push(s), end: s => parts.push(s) }, data, page.docs);
    const html = parts.join('');
    assert(!html.includes('<script>throw 7348'));
    const body = html.match(/<script id="data" type="application\/json">([\s\S]*?)<\/script>/)[1];
    assert.deepEqual(JSON.parse(body), { ...data, checking: true });
    assert.deepEqual(page.sync.data.docs, [{ path: a }]);
    return page.sync;
  }
  const sync = check(true);
  assert.deepEqual(await changedPaths(cfg, syncIndex(cfg, sync)), []);
  write(root, a, '# 더 긴 내용으로 바뀜');
  assert.deepEqual(await changedPaths(cfg, syncIndex(cfg, sync)), [a]);
  const saved = fs.readFileSync(file, 'utf8');
  fs.writeFileSync(file, JSON.stringify(JSON.parse(saved)));
  assert.equal(syncIndex(cfg, sync), null);
  check(false);
  fs.writeFileSync(file, saved.replaceAll('\\u003c', '<'));
  const snapshot = check(false);
  fs.writeFileSync(path.join(cfg.stateDir, 'web-edits.jsonl'), '{}\n');
  assert.equal(syncIndex(cfg, snapshot), null);
  assert.equal(loadIndex(cfg, {}), null);
});

test('파일 대조는 폴더 이동, 같은 크기의 수정, 제외 경로와 너무 큰 파일을 구분함', async () => {
  const root = makeProject();
  writeConfig(root, { port: 4203 });
  const cfg = loadConfig(root);
  const a = '02-study/a.md', b = '02-study/set/b.md';
  write(root, a, '원본');
  write(root, b, '문서');
  const file = path.join(root, a), fixed = new Date(1700000000000);
  fs.utimesSync(file, fixed, fixed);
  build(cfg, true);
  const record = loadIndex(cfg);
  write(root, '.tmp/hidden.md', '# 숨김');
  write(root, 'node_modules/a.md', '# 제외');
  assert.deepEqual(await changedPaths(cfg, record), []);
  fs.renameSync(path.join(root, '02-study/set'), path.join(root, '02-study/moved'));
  fs.renameSync(file, file + '.old');
  write(root, a, '수정');
  fs.utimesSync(file, fixed, fixed);
  assert.deepEqual((await changedPaths(cfg, record)).sort(), [a, '02-study/moved/b.md', b]);
  write(root, 'big.md', 'x'.repeat(2 * 1024 * 1024 + 1));
  assert.equal(await changedPaths(cfg, record), null);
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
