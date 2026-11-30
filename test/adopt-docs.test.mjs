import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { initProject } from '../scripts/init.mjs';
import { planImport, applyImport, readImportState } from '../lib/import-docs.mjs';
import { planAdopt, applyAdopt } from '../lib/adopt-docs.mjs';
import { listBackups } from '../lib/backup.mjs';
import { loadConfig } from '../lib/config.mjs';
import { userDir } from '../lib/user.mjs';
import { makeProject, write } from './fixtures.mjs';

const REPO = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const UPDATE = path.join(REPO, 'scripts', 'update.mjs');
const INIT = path.join(REPO, 'scripts', 'init.mjs');
const HOME = () => path.join(userDir(), 'siloroot-home');
const read = (root, rel) => fs.readFileSync(path.join(root, rel), 'utf8');
const exists = (root, rel) => fs.existsSync(path.join(root, rel));
const git = (root, args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
const status = (root) => git(root, ['status', '--porcelain', '-uall']).split('\n').filter(Boolean).sort();
const node = (args) => JSON.parse(execFileSync(process.execPath, args, { encoding: 'utf8' }));

// 흩어진 마크다운이 있는 팀 저장소
function teamRepo() {
  const root = makeProject('팀 저장소');
  git(root, ['init', '-q']);
  write(root, 'README.md', '# 앱\n\n결정은 [여기](docs/adr/0001-use-db.md#왜), 설계는 `docs/design/overview.md`.\n');
  write(root, 'AGENTS.md', '# 규칙\n\n- 결정 기록은 `docs/adr/`에 둔다.\n');
  write(root, 'docs/adr/0001-use-db.md', '# DB를 쓴다\n\n[다음 결정](0002-cache.md)\n');
  write(root, 'docs/adr/0002-cache.md', '# 캐시\n\n앞 결정은 [DB](0001-use-db.md)\n');
  write(root, 'docs/design/overview.md', '# 개요\r\n\r\n[결정](../adr/0001-use-db.md)\r\n');
  write(root, 'misc/thoughts.md', '# 이것저것\n\n버그는 [로그인](bug-login.md), 이름만 bug-login.md\n');
  write(root, 'misc/bug-login.md', '# 로그인 버그\n');
  write(root, 'src/app.js', '// see docs/adr/0001-use-db.md and ./docs/design/overview.md\nconst url = "https://example.com/x/docs/adr/0001-use-db.md";\n');
  write(root, 'src/img.bin', Buffer.from([0, 1, 2, 0x64, 0x6f, 0x63, 0x73]).toString('latin1'));
  git(root, ['add', '-A']);
  git(root, ['commit', '-q', '-m', 'init']);
  return root;
}

const IMPORT = { folders: { 'docs/adr': 'shared/decisions', 'docs/design': 'shared/design' }, files: { 'misc/bug-login.md': 'shared/issues', 'misc/thoughts.md': 'keep' } };

async function soloImported() {
  const root = teamRepo();
  await initProject(root, { home: HOME(), solo: true });
  const r = applyImport(root, IMPORT);
  assert.equal(r.copied.length, 4);
  return root;
}

test('계획: 옮길 문서, 폴더 안내, 고칠 링크를 보이고 파일은 바꾸지 않는다', async () => {
  const root = await soloImported();
  const before = status(root);
  const p = planAdopt(root);
  assert.equal(p.solo, true);
  assert.equal(p.move, 4);
  assert.equal(p.conflicts, 0);
  assert.ok(p.shared > 4);
  assert.deepEqual(p.notices.map((n) => [n.file, n.mode, n.count, n.remaining]),
    [['docs/adr/README.md', 'create', 2, 0], ['docs/design/README.md', 'create', 1, 0], ['misc/README.md', 'create', 1, 1]]);
  const e = (file) => p.edits.filter((x) => x.file === file).map((x) => [x.kind, x.from, x.to]);
  assert.deepEqual(e('README.md'), [
    ['link', 'docs/adr/0001-use-db.md#왜', '.siloroot/shared/decisions/0001-use-db.md#왜'],
    ['code', 'docs/design/overview.md', '.siloroot/shared/design/overview.md'],
  ]);
  assert.deepEqual(e('src/app.js'), [
    ['path', 'docs/adr/0001-use-db.md', '.siloroot/shared/decisions/0001-use-db.md'],
    ['path', './docs/design/overview.md', './.siloroot/shared/design/overview.md'],
  ]);
  assert.deepEqual(e('misc/thoughts.md'), [['link', 'bug-login.md', '../.siloroot/shared/issues/bug-login.md']]);
  assert.ok(p.mentions.some((m) => m.file === 'misc/thoughts.md' && m.name === 'bug-login.md'));
  assert.ok(p.rules.some((r) => r.file === 'AGENTS.md' && r.line === 3));
  assert.ok(!p.edits.some((x) => x.file === 'src/img.bin'));
  assert.equal(typeof p.token, 'string');
  assert.deepEqual(status(root), before);
});

test('적용: 원본을 지우고 안내를 남기고 링크를 고치고 혼자 쓰기를 푼다', async () => {
  const root = await soloImported();
  const p = planAdopt(root);
  const r = applyAdopt(root, { token: p.token });
  assert.equal(r.moved.length, 4);
  assert.equal(r.leftSolo, true);
  assert.match(r.backup, /-adopt$/);
  for (const f of ['docs/adr/0001-use-db.md', 'docs/adr/0002-cache.md', 'docs/design/overview.md', 'misc/bug-login.md']) assert.ok(!exists(root, f), f);
  assert.ok(exists(root, 'misc/thoughts.md'));
  // 폴더 안내
  const adr = read(root, 'docs/adr/README.md');
  assert.ok(adr.startsWith('<!-- siloroot:moved'));
  assert.match(adr, /\| `0001-use-db\.md` \| \d{4}-\d{2}-\d{2} \| \[\.siloroot\/shared\/decisions\/0001-use-db\.md\]\(\.\.\/\.\.\/\.siloroot\/shared\/decisions\/0001-use-db\.md\) \|/);
  assert.doesNotMatch(adr, /남은 문서/);
  assert.match(read(root, 'misc/README.md'), /남은 문서는 이 폴더에 그대로/);
  // 링크
  assert.match(read(root, 'README.md'), /\[여기\]\(\.siloroot\/shared\/decisions\/0001-use-db\.md#왜\)/);
  assert.match(read(root, 'src/app.js'), /^\/\/ see \.siloroot\/shared\/decisions\/0001-use-db\.md and \.\/\.siloroot\/shared\/design\/overview\.md$/m);
  assert.match(read(root, 'src/app.js'), /https:\/\/example\.com\/x\/docs\/adr\/0001-use-db\.md/);
  assert.match(read(root, 'misc/thoughts.md'), /\(\.\.\/\.siloroot\/shared\/issues\/bug-login\.md\)/);
  // 고친 링크가 모두 실제 파일을 가리킨다
  for (const [file, re] of [['README.md', /\]\(([^)#]+)/g], ['misc/thoughts.md', /\]\(([^)#]+)/g]]) {
    for (const m of read(root, file).matchAll(re)) assert.ok(fs.existsSync(path.join(root, path.dirname(file), m[1])), m[1]);
  }
  // 혼자 쓰기를 풀었다
  assert.equal(loadConfig(root).solo, false);
  const exclude = read(root, '.git/info/exclude');
  assert.doesNotMatch(exclude, /^\.siloroot\/$/m);
  assert.match(exclude, /^!\.siloroot\/shared\/$/m);
  assert.match(read(root, '.siloroot/CLAUDE.md'), /바깥 코드 저장소의 git에 보인다/);
  // git에는 원본 지움, 팀 파일 고침, 안내, shared/만 보인다
  const st = status(root);
  assert.ok(st.includes(' D docs/adr/0001-use-db.md'));
  assert.ok(st.includes(' M README.md'));
  assert.ok(st.includes('?? docs/adr/README.md'));
  assert.ok(st.includes('?? .siloroot/shared/decisions/0001-use-db.md'));
  assert.ok(!st.some((l) => l.includes('.siloroot/private/') || l.includes('.siloroot/config.json')));
  // 기록, 다음 가져오기 계획에 안내가 나오지 않는다
  const s = readImportState(root);
  assert.equal(Object.keys(s.moved).length, 4);
  assert.ok(s.notices.includes('docs/adr/README.md'));
  assert.ok(!planImport(root).docs.some((d) => d.from.endsWith('README.md')));
  assert.equal(planAdopt(root).move, 0);
});

test('되돌리면 git status와 제외 목록이 팀에 들이기 전과 똑같다', async () => {
  const root = await soloImported();
  const before = status(root);
  const excludeBefore = read(root, '.git/info/exclude');
  const blockBefore = read(root, '.siloroot/CLAUDE.md');
  const p = planAdopt(root);
  const r = applyAdopt(root, { token: p.token });
  const res = node([UPDATE, root, '--restore', r.backup]);
  assert.deepEqual(res.conflicts, []);
  assert.deepEqual(res.forgot.sort(), ['docs/adr/0001-use-db.md', 'docs/adr/0002-cache.md', 'docs/design/overview.md', 'misc/bug-login.md']);
  assert.deepEqual(status(root), before);
  assert.equal(read(root, '.git/info/exclude'), excludeBefore);
  assert.equal(read(root, '.siloroot/CLAUDE.md'), blockBefore);
  assert.equal(loadConfig(root).solo, true);
  const s = readImportState(root);
  assert.deepEqual(s.moved, {});
  assert.deepEqual(s.notices, []);
  assert.equal(planAdopt(root).move, 4);
});

test('가져온 뒤 원본이 바뀌면 기본으로 남기고, 답에서 move로 옮길 수 있다', async () => {
  const root = await soloImported();
  write(root, 'docs/adr/0002-cache.md', '# 캐시\n\n팀원이 고침. 앞 결정은 [DB](0001-use-db.md)\n');
  const p = planAdopt(root);
  assert.equal(p.conflicts, 1);
  assert.equal(p.docs.find((d) => d.from === 'docs/adr/0002-cache.md').action, 'skip');
  assert.equal(p.move, 3);
  // 남긴 원본 안의 링크도 옮긴 문서로 고친다
  const r = applyAdopt(root, { token: p.token });
  assert.ok(exists(root, 'docs/adr/0002-cache.md'));
  assert.match(read(root, 'docs/adr/0002-cache.md'), /\[DB\]\(\.\.\/\.\.\/\.siloroot\/shared\/decisions\/0001-use-db\.md\)/);
  assert.ok(r.skipped.some((s) => s.from === 'docs/adr/0002-cache.md' && s.state === 'changed'));
  assert.match(read(root, 'docs/adr/README.md'), /남은 문서는 이 폴더에 그대로/);
  // 다음에 move로 고르면 옮기고, 안내 표를 다시 쓴다(표시는 한 쌍)
  const p2 = planAdopt(root);
  assert.deepEqual(p2.docs.map((d) => [d.from, d.state, d.action]), [['docs/adr/0002-cache.md', 'changed', 'skip']]);
  const r2 = applyAdopt(root, { token: p2.token, files: { 'docs/adr/0002-cache.md': 'move' } });
  assert.deepEqual(r2.notices, [{ file: 'docs/adr/README.md', mode: 'replace', count: 2 }]);
  assert.ok(!exists(root, 'docs/adr/0002-cache.md'));
  const adr = read(root, 'docs/adr/README.md');
  assert.equal(adr.split('<!-- siloroot:moved').length, 2);
  assert.match(adr, /0001-use-db\.md/);
  assert.match(adr, /0002-cache\.md/);
  assert.doesNotMatch(adr, /남은 문서/);
});

test('token이 다르거나 답이 틀리면 아무것도 쓰지 않는다', async () => {
  const root = await soloImported();
  const before = status(root);
  assert.equal(applyAdopt(root, {}).error, 'plan-changed');
  const p = planAdopt(root);
  write(root, 'notes.md', '[x](docs/adr/0001-use-db.md)\n');
  assert.equal(applyAdopt(root, { token: p.token }).error, 'plan-changed');
  const p2 = planAdopt(root);
  const bad = applyAdopt(root, { token: p2.token, files: { 'docs/adr/0001-use-db.md': 'delete', 'nope.md': 'move' } });
  assert.equal(bad.error, 'bad-answers');
  assert.equal(bad.bad.length, 2);
  assert.deepEqual(status(root), [...before, '?? notes.md'].sort());
  assert.equal(listBackups(root).filter((b) => b.kind === 'adopt').length, 0);
});

test('폴더 README가 있으면 맨 위에 안내 절을 더하고, README를 옮겼으면 그 자리에 안내를 쓴다', async () => {
  const root = teamRepo();
  write(root, 'docs/adr/README.md', '---\ntitle: 결정\n---\n\n# 결정 목록\n');
  write(root, 'docs/design/README.md', '# 설계 안내\n');
  git(root, ['add', '-A']);
  git(root, ['commit', '-q', '-m', 'readme']);
  await initProject(root, { home: HOME(), solo: true });
  applyImport(root, { ...IMPORT, files: { ...IMPORT.files, 'docs/adr/README.md': 'keep', 'docs/design/README.md': 'shared/design' } });
  const p = planAdopt(root);
  assert.equal(p.notices.find((n) => n.folder === 'docs/adr').mode, 'section');
  assert.equal(p.notices.find((n) => n.folder === 'docs/design').mode, 'create');
  applyAdopt(root, { token: p.token });
  const adr = read(root, 'docs/adr/README.md');
  assert.ok(adr.startsWith('---\ntitle: 결정\n---\n<!-- siloroot:moved'));
  assert.match(adr, /## SiloRoot로 옮긴 문서/);
  assert.match(adr, /<!-- \/siloroot:moved -->\n\n# 결정 목록\n$/);
  assert.match(read(root, 'docs/design/README.md'), /^<!-- siloroot:moved[\s\S]*`README\.md`/);
  assert.ok(exists(root, '.siloroot/shared/design/design.md'));
});

test('팀과 나누는 작업 공간: 혼자 쓰기는 그대로 두고 옮긴다', async () => {
  const root = teamRepo();
  await initProject(root, { home: HOME() });
  applyImport(root, IMPORT);
  const p = planAdopt(root);
  assert.equal(p.solo, false);
  const r = applyAdopt(root, { token: p.token });
  assert.equal(r.leftSolo, false);
  assert.equal(r.moved.length, 4);
});

test('--team은 옮기지 않고 혼자 쓰기만 푼다', async () => {
  const root = await soloImported();
  const res = await initProject(root, { team: true });
  assert.ok(!res.solo);
  assert.equal(loadConfig(root).solo, false);
  assert.doesNotMatch(read(root, '.git/info/exclude'), /^\.siloroot\/$/m);
  assert.ok(!res.warnings.some((w) => w.includes('예전 줄')));
  assert.ok(exists(root, 'docs/adr/0001-use-db.md'));
  assert.ok(status(root).some((l) => l.includes('.siloroot/shared/')));
});

test('init 스크립트: --adopt-plan과 --adopt 답 파일', async () => {
  const root = await soloImported();
  const p = node([INIT, root, '--adopt-plan']);
  assert.equal(p.move, 4);
  const file = path.join(root, '.siloroot', 'state', 'adopt-answers.json');
  fs.writeFileSync(file, JSON.stringify({ token: p.token, files: { 'misc/bug-login.md': 'skip' } }));
  const r = node([INIT, root, '--adopt', file]);
  assert.equal(r.moved.length, 3);
  assert.ok(exists(root, 'misc/bug-login.md'));
  assert.ok(!exists(root, 'misc/README.md'));
});

test('나중에 따로 가져온 문서를 가리키던 SiloRoot 문서의 링크도 새 자리로 고친다', async () => {
  const root = teamRepo();
  await initProject(root, { home: HOME(), solo: true });
  applyImport(root, { folders: { 'docs/adr': 'keep', 'docs/design': 'keep', misc: 'keep' }, files: { 'docs/adr/0001-use-db.md': 'shared/decisions' } });
  assert.match(read(root, '.siloroot/shared/decisions/0001-use-db.md'), /\(\.\.\/\.\.\/\.\.\/docs\/adr\/0002-cache\.md\)/);
  applyImport(root, { files: { 'docs/adr/0002-cache.md': 'shared/decisions' } });
  const p = planAdopt(root);
  assert.ok(p.edits.some((e) => e.file === '.siloroot/shared/decisions/0001-use-db.md' && e.to === '0002-cache.md'));
  applyAdopt(root, { token: p.token });
  assert.match(read(root, '.siloroot/shared/decisions/0001-use-db.md'), /\[다음 결정\]\(0002-cache\.md\)/);
});

test('참조식 링크 정의, HTML href, 본문과 코드 펜스의 프로젝트 경로도 고친다', async () => {
  const root = teamRepo();
  write(root, 'CONTRIBUTING.md', '[adr]: docs/adr/0001-use-db.md\n\n<a href="docs/adr/0002-cache.md">캐시</a>\n\n본문의 docs/design/overview.md 경로\n\n```sh\ncat docs/adr/0001-use-db.md\n```\n');
  git(root, ['add', '-A']);
  git(root, ['commit', '-q', '-m', 'contrib']);
  await initProject(root, { home: HOME(), solo: true });
  applyImport(root, IMPORT);
  const p = planAdopt(root);
  assert.deepEqual(p.edits.filter((e) => e.file === 'CONTRIBUTING.md').map((e) => [e.kind, e.line]), [['link', 1], ['link', 3], ['path', 5], ['path', 8]]);
  applyAdopt(root, { token: p.token });
  const c = read(root, 'CONTRIBUTING.md');
  assert.match(c, /^\[adr\]: \.siloroot\/shared\/decisions\/0001-use-db\.md$/m);
  assert.match(c, /href="\.siloroot\/shared\/decisions\/0002-cache\.md"/);
  assert.match(c, /본문의 \.siloroot\/shared\/design\/overview\.md 경로/);
  assert.match(c, /cat \.siloroot\/shared\/decisions\/0001-use-db\.md/);
});

test('UTF-8이 아닌 폴더 README는 건드리지 않고 알린다', async () => {
  const root = teamRepo();
  const cp949 = Buffer.from([0xb0, 0xe1, 0xc1, 0xa4, 0x0a]); // "결정" (CP949)
  fs.writeFileSync(path.join(root, 'docs/adr/README.md'), cp949);
  git(root, ['add', '-A']);
  git(root, ['commit', '-q', '-m', 'cp949']);
  await initProject(root, { home: HOME(), solo: true });
  applyImport(root, { ...IMPORT, files: { ...IMPORT.files, 'docs/adr/README.md': 'keep' } });
  const p = planAdopt(root);
  assert.equal(p.notices.find((n) => n.folder === 'docs/adr').mode, 'unreadable');
  const r = applyAdopt(root, { token: p.token });
  assert.deepEqual(r.unreadable, ['docs/adr/README.md']);
  assert.ok(fs.readFileSync(path.join(root, 'docs/adr/README.md')).equals(cp949));
  assert.ok(!readImportState(root).notices.includes('docs/adr/README.md'));
});

test('남기기로 고른 원본의 링크를 고쳐도 다음 계획에서 바뀐 것으로 보지 않는다', async () => {
  const root = await soloImported();
  const p = planAdopt(root);
  applyAdopt(root, { token: p.token, files: { 'docs/adr/0002-cache.md': 'skip' } });
  assert.match(read(root, 'docs/adr/0002-cache.md'), /\.siloroot\/shared\/decisions\/0001-use-db\.md/);
  assert.deepEqual(planAdopt(root).docs.map((d) => [d.from, d.state]), [['docs/adr/0002-cache.md', 'same']]);
});

test('git 저장소의 하위 폴더 작업 공간도 팀에 들이면 shared/만 git에 보인다', async () => {
  const repo = makeProject('상위 저장소');
  git(repo, ['init', '-q']);
  write(repo, 'app 폴더/docs/adr/0001-use-db.md', '# DB\n');
  write(repo, 'app 폴더/README.md', '[DB](docs/adr/0001-use-db.md)\n');
  git(repo, ['add', '-A']);
  git(repo, ['commit', '-q', '-m', 'init']);
  const root = path.join(repo, 'app 폴더');
  await initProject(root, { home: HOME(), solo: true });
  applyImport(root, { folders: { 'docs/adr': 'shared/decisions' } });
  const p = planAdopt(root);
  const r = applyAdopt(root, { token: p.token });
  assert.equal(r.leftSolo, true);
  const st = status(repo);
  assert.ok(st.some((l) => l.includes('.siloroot/shared/decisions/0001-use-db.md')));
  assert.ok(!st.some((l) => l.includes('.siloroot/') && !l.includes('.siloroot/shared/')), st.join('\n'));
  assert.ok(st.some((l) => l.startsWith(' D ') && l.includes('docs/adr/0001-use-db.md')));
});
