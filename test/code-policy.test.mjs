import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { loadConfig, writeConfig } from '../lib/config.mjs';
import { inspectWorkspace } from '../lib/task-context.mjs';
import { prepareWatch } from '../lib/policy-watch.mjs';
import { rulesContext, projectGuidance } from '../lib/rules.mjs';
import { makeProject, write } from './fixtures.mjs';
import { installation, preparePair } from './search-workflow.mjs';

const repo = fileURLToPath(new URL('../', import.meta.url));
const plugin = installation(repo);
const target = 'src/stock.mjs';
const targets = [target, 'test/stock.test.mjs'];
const policy = ['policy', '--scope', 'shared', '--compact', ...targets.flatMap(p => ['--target', p])];
const doc = (type, status, text) => '---\ntype: ' + type + '\nstatus: ' + status + '\n---\n# 규칙\n' + text;
const applies = '<!-- siloroot:applies {"path":"src/","action":"edit"} -->';
const depends = p => '<!-- siloroot:depends ' + p + ' -->';

function project(t, task) {
  const { B, close } = preparePair(plugin, task);
  t.after(close);
  const cfg = loadConfig(B.cwd);
  const run = (script, ...args) => JSON.parse(execFileSync(process.execPath,
    [path.join(repo, 'scripts', script + '.mjs'), ...args], {
      cwd: B.cwd, encoding: 'utf8', input: '',
      env: { ...process.env, ...B.env, CLAUDE_PROJECT_DIR: '', CODEX_THREAD_ID: 'local-edit' }
    }));
  const searches = () => {
    const dir = path.join(cfg.stateDir, 'trail');
    return fs.existsSync(dir) ? fs.readdirSync(dir).filter(p => p.endsWith('.jsonl'))
      .flatMap(p => fs.readFileSync(path.join(dir, p), 'utf8').split('\n').filter(Boolean).map(JSON.parse))
      .filter(x => x.kind === 'search') : [];
  };
  return { cfg, run, searches };
}

test('단순 수정 세션에 전달한 범위와 대상별 규칙만으로 준비할 수 있고 기존 문서는 보존된다', async t => {
  const { cfg, run, searches } = project(t, 'bug');
  const rules = path.join(cfg.docsRoot, 'CLAUDE.md');
  const before = fs.readFileSync(rules);
  const claude = JSON.parse(fs.readFileSync(path.join(repo, 'hooks/hooks.json'), 'utf8'))
    .hooks.SessionStart[0].hooks.find(h => h.args[0].endsWith('/conventions.mjs'));
  const codex = run('rules').hookSpecificOutput.additionalContext;
  assert.doesNotMatch(codex, /코드나 다른 파일을 열기 전에 로드맵/);
  for (const text of [codex, run('conventions', ...claude.args.slice(1)).hookSpecificOutput.additionalContext]) {
    assert.match(text, /코드와 테스트부터/);
    assert.match(text, /대상별 필수 규칙/);
    assert.match(text, /기대 동작이 불명확.*siloroot:search/);
    assert.doesNotMatch(text, /bySku|stock\.mjs/);
  }
  const result = run('context', '.', ...policy, '--watch');
  assert.equal(result.partial, false);
  assert.deepEqual(result.rules, []);
  assert.deepEqual(result.tasks.map(row => row.target), targets);
  assert.ok(result.tasks.every(row => row.watching));
  assert.deepEqual(searches(), []);
  assert.deepEqual(fs.readFileSync(rules), before);

  // 추적 중 규칙이 생겨도 코드에 적용되는 변경만 전달하고 일반 문서를 다시 읽지 않는다.
  const added = 'shared/decisions/source.md';
  write(cfg.docsRoot, added, doc('decision', '확정', applies));
  const read = t.mock.method(fs.promises, 'readFile');
  const { changes } = await prepareWatch(cfg, 'local-edit', undefined, 'shared');
  assert.equal(changes.status, 'changed');
  assert.deepEqual(changes.changed.map(r => r.path), [added]);
  assert.ok(read.mock.calls.some(c => c.arguments[0] === path.join(cfg.docsRoot, added)));
  assert.ok(!read.mock.calls.some(c => c.arguments[0] === path.join(cfg.docsRoot, 'shared/roadmap.md')));
  assert.deepEqual(searches(), []);
});

test('같은 코드 대상에서도 명시한 정책과 식별자 검색은 생략하지 않는다', t => {
  const { run, searches } = project(t, 'policy');
  const search = query => run('search', '.', '--scope', 'shared', '--query', query, '--no-cache');
  assert.ok(search('주문 재고 선점 해제').hits.some(h => h.path.endsWith('/allocation.md')));
  search('bySku');
  assert.equal(searches().length, 2);
  assert.equal(run('context', '.', ...policy).tasks.length, 2);
});

test('기본 관리 문장만 바꾸고 사용자 문장, 손상된 블록과 홈은 유지한다', () => {
  const root = makeProject();
  const cfg = { docsRoot: root, mode: 'project', schema: 4 };
  const line = '- 코드나 다른 파일을 열기 전에 로드맵과 결정 기록부터 본다. 이미 정했거나 끝난 일인지 문서로 먼저 안다.';
  const start = '<!-- siloroot:start -->\r\n', end = '\r\n<!-- siloroot:end -->';
  const set = body => write(root, 'CLAUDE.md', body);
  set(start + line + end + '\r\n' + line);
  assert.ok(rulesContext(cfg).endsWith(line));
  assert.match(rulesContext(cfg), /코드와 테스트부터/);
  assert.equal(projectGuidance({ ...cfg, mode: 'home' }), '');
  set(start + line + end + '\r\n' + 'x'.repeat(3000));
  assert.match(rulesContext(cfg, { maxChars: 1000 }), /코드와 테스트부터/);
  for (const content of [line, start + line, start + line + ' 별도 기준' + end, start + line + end + start + end]) {
    set(content);
    assert.equal(projectGuidance(cfg), '');
    assert.ok(rulesContext(cfg).includes(line));
  }
});

test('코드 규칙은 일반 링크의 본문을 열지 않고 명시 의존, 순환, 누락, 범위와 전체 판정 결과를 보존한다', async t => {
  const root = makeProject();
  writeConfig(root, { layout: 'wrapped', mode: 'project', schema: 4, port: 4180 });
  const cfg = loadConfig(root);
  const save = (p, ...args) => write(cfg.docsRoot, p, doc(...args));
  const rule = 'shared/decisions/deep/rule.markdown', a = 'shared/design/a.md', b = 'shared/design/b.md';
  const other = 'shared/ideas/other.md', secret = 'private/notes/p.md';
  save('shared/conventions/all.md', 'convention', '사용 중', '[아이디어](../ideas/other.md)');
  save(rule, 'decision', '확정', applies + '\n' + depends(a));
  save(a, 'design', '확정', depends(b));
  save(b, 'design', '확정', [depends(a), depends(secret), depends('shared/design/missing.md')].join('\n'));
  save(other, 'idea', '진행 중', '일반 링크');
  save(secret, 'note', '사용 중', '비공개');
  const { index: full } = await inspectWorkspace(cfg);
  const read = t.mock.method(fs.promises, 'readFile');
  const { index, skipped } = await inspectWorkspace(cfg, { policyTargets: targets });
  const opened = read.mock.calls.map(c => path.relative(cfg.docsRoot, c.arguments[0]).replaceAll('\\', '/'));
  assert.deepEqual(opened.sort(), ['shared/conventions/all.md', rule, a, b].sort());
  assert.deepEqual(skipped, []);
  assert.deepEqual(index.policy({ target, action: 'edit' }).required.map(r => r.path), ['shared/conventions/all.md', rule]);
  assert.ok(index.issuesFor(target, 'edit').some(x => x.msg.includes('missing.md')));
  for (const p of targets) {
    const task = { target: p, action: 'edit' };
    assert.deepEqual(index.policy(task), full.policy(task));
    assert.deepEqual(index.issuesFor(p, 'edit'), full.issuesFor(p, 'edit'));
  }
  const mixed = await inspectWorkspace(cfg, { policyTargets: [target, other], scope: 'shared' });
  assert.ok(mixed.index.byPath.has(other));
  assert.ok(!mixed.index.byPath.has(secret));
  write(cfg.docsRoot, rule, 'x'.repeat(2097153));
  assert.deepEqual((await inspectWorkspace(cfg, { policyTargets: targets })).skipped, [rule]);
});
