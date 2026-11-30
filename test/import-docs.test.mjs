import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { initProject } from '../scripts/init.mjs';
import { planImport, applyImport, readImportState, forgetRestored } from '../lib/import-docs.mjs';
import { listBackups, restoreBackup, pruneBackups, createBackup } from '../lib/backup.mjs';
import { makeIndex, resolveTarget } from '../lib/links.mjs';
import { loadConfig } from '../lib/config.mjs';
import { userDir } from '../lib/user.mjs';
import { makeProject, write } from './fixtures.mjs';

const REPO = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const UPDATE = path.join(REPO, 'scripts', 'update.mjs');
const INIT = path.join(REPO, 'scripts', 'init.mjs');
const HOME = () => path.join(userDir(), 'siloroot-home');
const read = (root, rel) => fs.readFileSync(path.join(root, rel), 'utf8');
const git = (root, args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
const status = (root) => git(root, ['status', '--porcelain', '-uall']).split('\n').filter(Boolean).sort();

// 흩어진 마크다운이 있는 팀 저장소를 흉내 낸다
function teamRepo() {
  const root = makeProject('팀 저장소');
  git(root, ['init', '-q']);
  write(root, 'README.md', '# 앱\n\n결정은 [여기](docs/adr/0001-use-db.md).\n');
  write(root, 'AGENTS.md', '# 규칙\n');
  write(root, 'docs/adr/0001-use-db.md', '# DB를 쓴다\n\n이어서 [다음 결정](0002-cache.md), 설계는 [설계](../design/overview.md), 그림 ![](img/a.png)\n\n`docs/adr/0002-cache.md`와 `0002-cache.md`, 코드 `src/app.js`\n');
  write(root, 'docs/adr/0002-cache.md', '---\ntitle: 캐시\nstatus: 바뀜\ncreated: 2024-01-02\n---\n\n# 캐시\n');
  write(root, 'docs/adr/img/a.png', 'png');
  write(root, 'docs/design/overview.md', '﻿# 개요\r\n\r\n[결정](../adr/0001-use-db.md)\r\n');
  write(root, 'notes/meeting-2024.md', '# 회의\n');
  write(root, 'src/pkg/README.md', '# 패키지\n');
  write(root, 'misc/thoughts.md', '# 이것저것\n');
  write(root, 'misc/bug-login.md', '# 로그인 버그\n');
  write(root, '.github/pull_request_template.md', '# PR\n');
  write(root, 'node_modules/x/readme.md', '# x\n');
  write(root, 'ignored/a.md', '# 무시\n');
  write(root, '.gitignore', 'node_modules/\nignored/\n');
  write(root, 'src/app.js', '// see docs/adr/0001-use-db.md\n');
  git(root, ['add', '-A']);
  git(root, ['commit', '-q', '-m', 'init']);
  return root;
}

test('resolveTarget의 byName: false는 파일 이름만 맞는 문서로 풀지 않는다', () => {
  const index = makeIndex(['docs/a/x.md']);
  assert.equal(resolveTarget(index, 'x.md', 'notes/b.md', 'link'), 'docs/a/x.md');
  assert.equal(resolveTarget(index, 'x.md', 'notes/b.md', 'link', { byName: false }), null);
});

test('혼자 쓰기: .siloroot/ 전체를 git에서 빼고, init 전후로 git status가 같다', async () => {
  const root = teamRepo();
  const before = status(root);
  const res = await initProject(root, { home: HOME(), solo: true });
  assert.equal(res.solo, true);
  assert.equal(loadConfig(root).solo, true);
  assert.deepEqual(status(root), before);
  const exclude = read(root, '.git/info/exclude');
  assert.match(exclude, /^\.siloroot\/$/m);
  const block = read(root, '.siloroot/CLAUDE.md');
  assert.match(block, /혼자 쓰기다/);
  assert.doesNotMatch(block, /바깥 코드 저장소의 git에 보인다/);
  assert.ok(!res.warnings.some((w) => w.includes('예전 줄')));
  // 가져올 수 있는 문서를 알린다
  assert.ok(res.importable && res.importable.count > 0);
});

test('혼자 쓰기가 아니면 규칙 블록과 제외 목록이 전과 같다', async () => {
  const root = teamRepo();
  const res = await initProject(root, { home: HOME() });
  assert.ok(!res.solo);
  assert.match(read(root, '.siloroot/CLAUDE.md'), /바깥 코드 저장소의 git에 보인다/);
  assert.match(read(root, '.git/info/exclude'), /^!\.siloroot\/shared\/$/m);
});

test('이미 있는 프로젝트에 --solo를 붙이면 혼자 쓰기로 바뀐다', async () => {
  const root = teamRepo();
  await initProject(root, { home: HOME() });
  assert.ok(status(root).some((l) => l.includes('.siloroot/shared/')));
  await initProject(root, { home: HOME(), solo: true });
  assert.equal(loadConfig(root).solo, true);
  assert.ok(!status(root).some((l) => l.includes('.siloroot/')));
});

test('계획: 흩어진 마크다운을 찾고, 안내 파일·점 폴더·무시된 파일은 뺀다', async () => {
  const root = teamRepo();
  await initProject(root, { home: HOME(), solo: true });
  const plan = planImport(root);
  const froms = plan.docs.map((d) => d.from).sort();
  assert.deepEqual(froms, ['docs/adr/0001-use-db.md', 'docs/adr/0002-cache.md', 'docs/design/overview.md', 'misc/bug-login.md', 'misc/thoughts.md', 'notes/meeting-2024.md', 'src/pkg/README.md']);
  const by = Object.fromEntries(plan.docs.map((d) => [d.from, d]));
  assert.equal(by['docs/adr/0001-use-db.md'].to, 'shared/decisions');
  assert.equal(by['docs/adr/0001-use-db.md'].status, '확정');
  assert.equal(by['docs/adr/0002-cache.md'].status, '바뀜'); // 원래 status가 결정에 맞으면 그대로
  assert.equal(by['docs/design/overview.md'].to, 'shared/design');
  assert.equal(by['misc/bug-login.md'].to, 'shared/issues');
  assert.equal(by['notes/meeting-2024.md'].to, 'keep');
  assert.equal(by['src/pkg/README.md'].to, 'keep');
  assert.equal(by['misc/thoughts.md'].to, 'keep');
  assert.equal(by['misc/thoughts.md'].review, true);
  assert.equal(plan.take, 4);
  assert.ok(plan.folders.some((f) => f.folder === 'misc' && f.mixed));
});

test('가져오기: 복사만 하고 원본과 팀 파일은 그대로, 속성과 링크를 맞춘다', async () => {
  const root = teamRepo();
  await initProject(root, { home: HOME(), solo: true });
  const before = status(root);
  const originals = Object.fromEntries(['README.md', 'docs/adr/0001-use-db.md', 'docs/design/overview.md', 'src/app.js'].map((r) => [r, read(root, r)]));
  const res = applyImport(root, {});
  assert.ok(!res.error, JSON.stringify(res));
  assert.equal(res.copied.length, 4);
  assert.ok(res.backup.endsWith('-import'));
  for (const [r, t] of Object.entries(originals)) assert.equal(read(root, r), t, r + ' 원본이 바뀜');
  assert.deepEqual(status(root), before);

  const d1 = read(root, '.siloroot/shared/decisions/0001-use-db.md');
  assert.match(d1, /^---\ntype: decision\nstatus: 확정\ncreated: \d{4}-\d{2}-\d{2}\norigin: docs\/adr\/0001-use-db.md\n---\n\n# DB를 쓴다/);
  assert.match(d1, /\[다음 결정\]\(0002-cache\.md\)/); // 같이 가져온 문서끼리는 새 자리 기준
  assert.match(d1, /\[설계\]\(\.\.\/design\/overview\.md\)/);
  assert.match(d1, /!\[\]\(\.\.\/\.\.\/\.\.\/docs\/adr\/img\/a\.png\)/); // 그림은 원래 자리를 가리킨다
  assert.match(d1, /`shared\/decisions\/0002-cache\.md`/); // 백틱 경로는 SiloRoot 경로로
  assert.match(d1, /`src\/app\.js`/); // 문서가 아닌 백틱은 그대로

  const d2 = read(root, '.siloroot/shared/decisions/0002-cache.md');
  assert.match(d2, /^---\ntype: decision\nstatus: 바뀜\ntitle: 캐시\ncreated: 2024-01-02\norigin: docs\/adr\/0002-cache.md\n---\n/);

  // BOM과 CRLF를 지킨다
  const ov = read(root, '.siloroot/shared/design/overview.md');
  assert.ok(ov.startsWith('﻿---\r\ntype: design\r\n'));
  assert.match(ov, /\[결정\]\(\.\.\/decisions\/0001-use-db\.md\)\r\n/);
  assert.ok(!/[^\r]\n/.test(ov), 'LF만 있는 줄이 생김');

  const st = readImportState(root);
  assert.equal(st.copied['docs/adr/0001-use-db.md'].to, 'shared/decisions/0001-use-db.md');
  assert.deepEqual(st.kept.sort(), ['misc/thoughts.md', 'notes/meeting-2024.md', 'src/pkg/README.md']);
});

test('답: 폴더 줄과 문서 줄로 갈 곳을 고치고, 문서 줄이 먼저다', async () => {
  const root = teamRepo();
  await initProject(root, { home: HOME(), solo: true });
  const res = applyImport(root, {
    folders: { misc: 'shared/ideas', 'docs/adr': 'keep' },
    files: { 'misc/bug-login.md': 'shared/issues', 'docs/adr/0002-cache.md': { to: 'shared/decisions', status: '제안' } },
  });
  assert.ok(!res.error, JSON.stringify(res));
  const by = Object.fromEntries(res.copied.map((c) => [c.from, c]));
  assert.equal(by['misc/thoughts.md'].to, 'shared/ideas/thoughts.md');
  assert.equal(by['misc/thoughts.md'].status, '아이디어');
  assert.equal(by['misc/bug-login.md'].to, 'shared/issues/bug-login.md');
  assert.equal(by['docs/adr/0002-cache.md'].status, '제안');
  assert.ok(!by['docs/adr/0001-use-db.md']);
  assert.ok(res.kept.includes('docs/adr/0001-use-db.md'));
});

test('답이 틀리면 아무것도 쓰지 않는다', async () => {
  const root = teamRepo();
  await initProject(root, { home: HOME(), solo: true });
  const r1 = applyImport(root, { files: { 'misc/thoughts.md': 'private/notes' } });
  assert.equal(r1.error, 'bad-answers');
  const r2 = applyImport(root, { files: { 'docs/adr/0002-cache.md': { to: 'shared/issues', status: '확정' } } });
  assert.equal(r2.error, 'bad-answers');
  assert.equal(listBackups(root).filter((b) => b.kind === 'import').length, 0);
  assert.ok(!fs.existsSync(path.join(root, '.siloroot', 'state', 'import.json')));
});

test('이름이 겹치면 부모 폴더 이름을 붙인다', async () => {
  const root = makeProject('겹침');
  write(root, 'a/adr/decision.md', '# A\n');
  write(root, 'b/adr/decision.md', '# B\n');
  await initProject(root, { home: HOME(), solo: true });
  const res = applyImport(root, {});
  const tos = res.copied.map((c) => c.to).sort();
  assert.deepEqual(tos, ['shared/decisions/adr-decision.md', 'shared/decisions/decision.md']);
});

test('다시 돌리면 가져오거나 남긴 문서는 묻지 않고, 원본이 바뀐 것은 알린다', async () => {
  const root = teamRepo();
  await initProject(root, { home: HOME(), solo: true });
  applyImport(root, {});
  assert.equal(planImport(root).count, 0);
  const again = await initProject(root, { home: HOME() });
  assert.ok(!again.importable);
  write(root, 'docs/adr/0003-queue.md', '# 큐\n');
  fs.appendFileSync(path.join(root, 'docs/adr/0001-use-db.md'), '\n더함\n');
  const plan = planImport(root);
  assert.deepEqual(plan.docs.map((d) => d.from), ['docs/adr/0003-queue.md']);
  assert.deepEqual(plan.changed.map((c) => c.from), ['docs/adr/0001-use-db.md']);
  const third = await initProject(root, { home: HOME() });
  assert.equal(third.importable.count, 1);
  // 전에 남긴 문서도 보기
  assert.ok(planImport(root, { includeKept: true }).docs.some((d) => d.from === 'misc/thoughts.md' && d.keptBefore));
});

test('되돌리면 가져온 문서가 지워지고 다음 계획에 다시 나온다', async () => {
  const root = teamRepo();
  await initProject(root, { home: HOME(), solo: true });
  const res = applyImport(root, {});
  const out = JSON.parse(execFileSync(process.execPath, [UPDATE, root, '--restore', res.backup], { encoding: 'utf8' }));
  assert.equal(out.conflicts.length, 0);
  assert.ok(!fs.existsSync(path.join(root, '.siloroot', 'shared', 'decisions', '0001-use-db.md')));
  assert.ok(fs.existsSync(path.join(root, '.siloroot', 'shared', 'decisions', 'README.md')));
  assert.equal(out.forgot.length, 4);
  assert.ok(planImport(root).docs.some((d) => d.from === 'docs/adr/0001-use-db.md'));
});

test('가져오기 백업은 맞추기 백업처럼 저절로 지우지 않는다', () => {
  const root = makeProject('백업');
  write(root, '.siloroot/config.json', '{"version":1,"port":4199,"layout":"wrapped","schema":4}');
  createBackup(root, { from: 4, to: 4, files: [], creates: [], kind: 'import' });
  for (let i = 0; i < 7; i++) createBackup(root, { from: 4, to: 4, files: ['.siloroot/config.json'] });
  pruneBackups(root);
  assert.equal(listBackups(root).filter((b) => b.kind === 'import').length, 1);
  assert.equal(listBackups(root).filter((b) => !b.kind).length, 5);
});

test('init 스크립트: --import-plan과 --import 답 파일', async () => {
  const root = teamRepo();
  await initProject(root, { home: HOME(), solo: true });
  const plan = JSON.parse(execFileSync(process.execPath, [INIT, root, '--import-plan'], { encoding: 'utf8' }));
  assert.equal(plan.take, 4);
  const answers = path.join(root, '..', 'answers.json');
  fs.writeFileSync(answers, JSON.stringify({ folders: { misc: 'keep' } }));
  const res = JSON.parse(execFileSync(process.execPath, [INIT, root, '--import', answers], { encoding: 'utf8' }));
  assert.equal(res.copied.length, 3);
});

test('git이 아닌 폴더도 찾는다(점 폴더와 node_modules는 뺀다)', async () => {
  const root = makeProject('깃 없음');
  write(root, 'design/a.md', '# A\n');
  write(root, 'node_modules/b/design.md', '# B\n');
  write(root, '.cache/design.md', '# C\n');
  await initProject(root, { home: HOME(), solo: true });
  assert.deepEqual(planImport(root).docs.map((d) => d.from), ['design/a.md']);
});

test('저장소·도구 파일(README.ko.md, 어디의 CHANGELOG, SKILL.md, 추적되는 vendor)은 찾지 않고, 틀·테스트 폴더는 남긴다', async () => {
  const root = makeProject('건너뛰기');
  git(root, ['init', '-q']);
  write(root, 'README.ko.md', '# 안내\n');
  write(root, 'pkg/CHANGELOG.md', '# 바뀐 것\n');
  write(root, 'skills/a/SKILL.md', '# 스킬\n');
  write(root, 'vendor/lib/design.md', '# 남의 설계\n');
  write(root, 'templates/design.md', '# 설계 틀\n');
  write(root, 'test/fixtures/adr.md', '# 시험\n');
  write(root, 'docs/design.md', '# 설계\n');
  git(root, ['add', '-A']);
  await initProject(root, { home: HOME(), solo: true });
  const plan = planImport(root);
  const by = Object.fromEntries(plan.docs.map((d) => [d.from, d]));
  assert.deepEqual(Object.keys(by).sort(), ['docs/design.md', 'templates/design.md', 'test/fixtures/adr.md']);
  assert.equal(by['templates/design.md'].to, 'keep');
  assert.equal(by['test/fixtures/adr.md'].to, 'keep');
  assert.ok(!by['templates/design.md'].review);
  assert.equal(by['docs/design.md'].to, 'shared/design');
});

test('대소문자만 다른 이름도 겹침으로 보고, 자리의 README.md를 덮어쓰지 않는다', async () => {
  const root = makeProject('대소문자');
  write(root, 'a/design/Overview.md', '# A\n');
  write(root, 'b/design/overview.md', '# B\n');
  write(root, 'adr/readme.md', '---\ntype: decision\n---\n# 결정 목록\n');
  await initProject(root, { home: HOME(), solo: true });
  const guide = read(root, '.siloroot/shared/decisions/README.md');
  const res = applyImport(root, { files: { 'adr/readme.md': 'shared/decisions' } });
  assert.ok(!res.error, JSON.stringify(res));
  const tos = res.copied.map((c) => c.to.toLowerCase());
  assert.equal(new Set(tos).size, tos.length);
  assert.ok(!tos.includes('shared/decisions/readme.md'));
  assert.equal(read(root, '.siloroot/shared/decisions/README.md'), guide);
});

test('%로 적은 링크는 다시 %로, 공백 이름도 링크가 끊기지 않는다', async () => {
  const root = makeProject('인코딩');
  write(root, 'docs/adr/my doc.md', '# 공백 이름\n');
  write(root, 'docs/adr/a.md', '# A\n\n[하나](my%20doc.md) [둘](<my doc.md>) [그림](../img/a%20b.png)\n');
  write(root, 'docs/img/a b.png', 'png');
  await initProject(root, { home: HOME(), solo: true });
  applyImport(root, {});
  const a = read(root, '.siloroot/shared/decisions/a.md');
  assert.match(a, /\[하나\]\(my%20doc\.md\)/);
  assert.match(a, /\[그림\]\(\.\.\/\.\.\/\.\.\/docs\/img\/a%20b\.png\)/);
});

test('혼자 쓰기는 /siloroot:update의 맞추기 뒤에도 남는다', async () => {
  const root = teamRepo();
  await initProject(root, { home: HOME(), solo: true });
  const exclude = read(root, '.git/info/exclude');
  const block = read(root, '.siloroot/CLAUDE.md');
  execFileSync(process.execPath, [UPDATE, root, '--refresh'], { encoding: 'utf8' });
  assert.equal(loadConfig(root).solo, true);
  assert.equal(read(root, '.git/info/exclude'), exclude);
  assert.equal(read(root, '.siloroot/CLAUDE.md'), block);
  assert.ok(!status(root).some((l) => l.includes('.siloroot/')));
});

test('저장소의 하위 폴더 작업 공간도 혼자 쓰기면 git status가 그대로다', async () => {
  const repo = makeProject('큰 저장소');
  git(repo, ['init', '-q']);
  write(repo, 'apps/web/docs/adr-1.md', '# 결정\n');
  write(repo, 'apps/api/notes.md', '# 다른 앱\n');
  git(repo, ['add', '-A']);
  git(repo, ['commit', '-q', '-m', 'init']);
  const root = path.join(repo, 'apps', 'web');
  const before = status(repo);
  await initProject(root, { home: HOME(), solo: true });
  assert.deepEqual(planImport(root).docs.map((d) => d.from), ['docs/adr-1.md']);
  applyImport(root, {});
  assert.deepEqual(status(repo), before);
});

test('전에 남긴 문서를 답의 files에 적으면 가져온다', async () => {
  const root = teamRepo();
  await initProject(root, { home: HOME(), solo: true });
  applyImport(root, {});
  assert.ok(readImportState(root).kept.includes('misc/thoughts.md'));
  const res = applyImport(root, { files: { 'misc/thoughts.md': 'shared/ideas' } });
  assert.ok(!res.error, JSON.stringify(res));
  assert.equal(res.copied[0].to, 'shared/ideas/thoughts.md');
  assert.ok(!readImportState(root).kept.includes('misc/thoughts.md'));
  // 다른 남긴 문서는 그대로 남는다
  assert.ok(readImportState(root).kept.includes('notes/meeting-2024.md'));
});
