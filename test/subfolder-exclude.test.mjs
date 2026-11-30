import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { initProject } from '../scripts/init.mjs';
import { excludeLines, gitPrefix } from '../lib/workspace-sync.mjs';
import { userDir } from '../lib/user.mjs';
import { makeProject, write } from './fixtures.mjs';

// git 저장소의 하위 폴더를 작업 공간으로 쓸 때 git 제외 목록(.git/info/exclude). 이슈: 저장소 작업 공간의 shared/issues/subfolder-git-exclude.md
const HOME = () => path.join(userDir(), 'siloroot-home');
const read = (root, rel) => fs.readFileSync(path.join(root, rel), 'utf8');
const git = (root, args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
// -z로 받아 경로를 따옴표 없이 본다
const status = (root) => git(root, ['status', '--porcelain', '-uall', '-z']).split('\0').filter(Boolean).map((l) => l.slice(3)).sort();

function repoWithSub(sub) {
  const repo = makeProject('상위 저장소');
  git(repo, ['init', '-q']);
  write(repo, path.posix.join(sub, 'app.js'), 'x\n');
  git(repo, ['add', '-A']);
  git(repo, ['commit', '-q', '-m', 'init']);
  return { repo, root: path.join(repo, ...sub.split('/')) };
}

test('excludeLines: 가운데에 /가 있는 줄만 작업 공간 자리로 고정한다', () => {
  assert.deepEqual(excludeLines('', ['.siloroot/*', '!.siloroot/shared/']), ['.siloroot/*', '!.siloroot/shared/']);
  assert.deepEqual(excludeLines('a b/[x]/', ['.siloroot/*', '!.siloroot/shared/', '.siloroot/', '.ignore', 'CLAUDE.local.md', '.claude/settings.local.json']),
    ['/a b/\\[x\\]/.siloroot/*', '!/a b/\\[x\\]/.siloroot/shared/', '.siloroot/', '.ignore', 'CLAUDE.local.md', '/a b/\\[x\\]/.claude/settings.local.json']);
});

test('하위 폴더 작업 공간: shared/만 git에 보이고 개인 영역과 설정은 빠진다', async () => {
  const { repo, root } = repoWithSub('sub 폴더/앱');
  assert.equal(gitPrefix(root), 'sub 폴더/앱/');
  await initProject(root, { home: HOME(), homeAccess: 'add' });
  const st = status(repo);
  assert.ok(st.length > 0);
  for (const p of st) assert.match(p, /^sub 폴더\/앱\/\.siloroot\/shared\//, p);
  const exclude = read(repo, '.git/info/exclude');
  assert.match(exclude, /^\/sub 폴더\/앱\/\.siloroot\/\*$/m);
  assert.match(exclude, /^!\/sub 폴더\/앱\/\.siloroot\/shared\/$/m);
  assert.match(exclude, /^\/sub 폴더\/앱\/\.claude\/settings\.local\.json$/m);
  assert.doesNotMatch(exclude, /^\.siloroot\/\*$/m);
});

test('이미 설치한 하위 폴더 작업 공간은 다시 맞추면 바로잡힌다', async () => {
  const { repo, root } = repoWithSub('app');
  await initProject(root, { home: HOME(), homeAccess: 'add' });
  // 고치기 전 버전이 넣던 줄로 되돌린다
  const file = path.join(repo, '.git', 'info', 'exclude');
  fs.writeFileSync(file, '# SiloRoot (커밋하지 않는 개인 작업 공간)\n.siloroot/*\n!.siloroot/shared/\n.ignore\nCLAUDE.local.md\n.claude/settings.local.json\n');
  assert.ok(status(repo).some((p) => p.startsWith('app/.siloroot/private/')));
  const res = await initProject(root, {});
  assert.ok(res.updated.some((f) => f.endsWith('info/exclude')));
  const exclude = read(repo, '.git/info/exclude');
  assert.doesNotMatch(exclude, /^\.siloroot\/\*$/m);
  assert.doesNotMatch(exclude, /^!\.siloroot\/shared\/$/m);
  assert.doesNotMatch(exclude, /^\.claude\/settings\.local\.json$/m);
  assert.match(exclude, /^\/app\/\.claude\/settings\.local\.json$/m);
  for (const p of status(repo)) assert.match(p, /^app\/\.siloroot\/shared\//, p);
  // 두 번 돌려도 같다
  await initProject(root, {});
  assert.equal(read(repo, '.git/info/exclude'), exclude);
});

test('저장소 맨 위에도 작업 공간이 있으면 맨 위의 줄은 남긴다', async () => {
  const { repo, root } = repoWithSub('app');
  await initProject(repo, { home: HOME() });
  await initProject(root, {});
  const exclude = read(repo, '.git/info/exclude');
  assert.match(exclude, /^\.siloroot\/\*$/m);
  assert.match(exclude, /^!\.siloroot\/shared\/$/m);
  assert.match(exclude, /^\/app\/\.siloroot\/\*$/m);
  for (const p of status(repo)) assert.match(p, /^(app\/)?\.siloroot\/shared\//, p);
});
