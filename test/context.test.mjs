import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync, execFileSync, execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { writeConfig, loadConfig } from '../lib/config.mjs';
import { inspectWorkspace } from '../lib/task-context.mjs';
import { impact, recordReview, readReviews, reviewStatus } from '../lib/review.mjs';
import { createSearch } from '../lib/search.mjs';
import { makeProject, write } from './fixtures.mjs';

const cli = fileURLToPath(new URL('../scripts/context.mjs', import.meta.url));
const build = fileURLToPath(new URL('../viewer/build.mjs', import.meta.url));
const target = 'shared/design/a.md', base = 'shared/design/b.md', rule = 'shared/conventions/ui.md';
const apply = obj => '<!-- siloroot:applies ' + JSON.stringify(obj) + ' -->';
const depend = p => '<!-- siloroot:depends ' + p + ' -->';
const govern = p => '<!-- siloroot:governed-by ' + p + ' -->';
const task = { target, scope: 'workspace', action: 'edit' };
function fixture() {
  const root = makeProject();
  writeConfig(root, { layout: 'wrapped', mode: 'project', schema: 4, port: 4180 });
  const cfg = loadConfig(root);
  const run = (...args) => {
    const p = spawnSync(process.execPath, [cli, root, ...args], { encoding: 'utf8', env: { ...process.env, CODEX_THREAD_ID: 'case-a' } });
    return { code: p.status, ...JSON.parse(p.stdout || p.stderr) };
  };
  const doc = (p, type, status, body, attrs = '') => write(cfg.docsRoot, p,
    '---\ntype: ' + type + '\nstatus: ' + status + '\n' + attrs + '---\n# 제목\n' + body);
  const inspect = async () => (await inspectWorkspace(cfg)).index;
  return { cfg, doc, run, inspect };
}

test('근거 줄의 가장 가까운 절을 찾고 코드 울타리와 제목을 구분함', () => {
  const d = { title: '근거', path: 'a.md', fm: {}, text:
    '# 근거\n## 설계\n~~~js\n## 무시\n근거 절\n~~~\n### 예외\n근거 절을 확인함' };
  const [h] = createSearch().search([d], { query: '근거' }).hits;
  assert.equal(h.line, 1);
  assert.deepEqual(h.evidence, { section: ['설계', '예외'], line: 8, snippet: '근거 절을 확인함' });
});

test('공통과 경로·종류·행동 범위, 명시 지정, 제안·폐기 구분', async () => {
  const { doc, inspect } = fixture();
  doc(rule, 'convention', '사용 중', apply({ path: 'viewer/', action: 'edit' }) + '\n' + apply({ action: 'mockup' }));
  doc('shared/conventions/all.md', 'convention', '사용 중', '공통');
  doc('shared/conventions/d.md', 'convention', '제안', '제안');
  doc('shared/conventions/x.md', 'convention', '폐기', '옛 규칙');
  doc('shared/decisions/old.md', 'decision', '바뀜', apply({ action: 'edit' }));
  doc('shared/decisions/typed.md', 'decision', '확정', apply({ type: 'design' }));
  const decision = 'shared/decisions/specific.md';
  doc(decision, 'decision', '확정', '정한 것');
  doc(target, 'design', '확정', govern(decision));
  const { policy } = await inspect();
  const forFile = policy({ target: 'viewer/a.js', action: 'edit' });
  assert.equal(forFile.required.length, 2);
  assert.equal(forFile.reference.length, 1);
  assert.equal(forFile.unresolved.length, 1);
  assert.equal(policy({ target: 'viewer-old/a.js', action: 'edit' }).required.length, 1);
  assert.equal(policy({ action: 'mockup' }).required.length, 2);
  assert.equal(policy(task).required.length, 3);
  assert.ok(policy(task).required.some(x => x.path === decision));
});

test('예시와 잘못된 선언은 적용하지 않고 잘못된 지정은 기록하지 않음', () => {
  const { doc, run } = fixture();
  doc(rule, 'convention', '사용 중', '~~~~md\n' + apply({ type: 'idea' }) + '\n~~~\n[예시](lost.md)\n~~~~');
  doc(target, 'design', '확정', '본문');
  assert.deepEqual(run('validate').issues, []);
  assert.equal(run('policy', '--target', target).required.length, 1);
  doc(rule, 'convention', '사용 중', apply({ path: '../' }));
  assert.equal(run('policy', '--target', target).unresolved.length, 1);
  doc(rule, 'convention', '폐기', '과거');
  doc(target, 'design', '확정', govern(rule));
  const bad = run('validate', '--target', target, '--record');
  assert.equal(bad.code, 4);
  assert.equal(bad.recorded, false);
});

test('대상 점검은 적용되는 규칙의 결함을 확인하고 무관한 결정은 전체 점검에서만 알림', () => {
  const { doc, run } = fixture();
  const decision = 'shared/decisions/other.md';
  doc(target, 'design', '확정', '본문');
  doc(decision, 'decision', '확정', '[끊김](lost.md)');
  assert.equal(run('validate').issues[0].doc, decision);
  assert.equal(run('validate', '--target', target, '--record').recorded, true);
  doc(target, 'design', '확정', govern(decision));
  const result = run('validate', '--target', target, '--record');
  assert.equal(result.issues[0].doc, decision);
  assert.equal(result.recorded, false);
});

test('공유 범위에서 개인 문서를 열지 않고 경로와 인자를 검사함', () => {
  const { cfg, run, doc } = fixture();
  doc(target, 'design', '확정', '본문');
  write(cfg.docsRoot, 'private/secret.md', 'x'.repeat(2097153));
  assert.equal(run('validate', '--scope', 'shared').code, 0);
  assert.equal(run('validate').code, 3);
  for (const args of [['validate', '--record'], ['policy', '--target', '../a.md'],
    ['validate', '--target', 'private/secret.md', '--scope', 'shared'], ['impact', '--record'],
    ['policy', '--type', 'foo'], ['policy', '--target', target, '--type', 'idea']]) {
    assert.equal(run(...args).code, 2);
  }
  doc(target, 'design', '확정', depend('private/secret.md'));
  const r = run('validate', '--scope', 'shared');
  assert.equal(r.code, 4);
  assert.doesNotMatch(JSON.stringify(r), /secret/);
});

test('명시 의존의 전파와 순환, 단순 링크 제외, 삭제와 손상, 검토 기록 격리', async () => {
  const { cfg, doc, inspect } = fixture();
  const last = 'shared/design/c.md';
  doc(target, 'design', '확정', depend(base));
  doc(base, 'design', '확정', depend(target) + '\n' + depend(last));
  const file = doc(last, 'design', '확정', '변경 전');
  doc('shared/design/other.md', 'design', '확정', '[참고](c.md)', 'related: [' + last + ']\n');
  const index = await inspect();
  const reviews = () => readReviews(cfg, 'workspace', 'edit');
  assert.equal(reviewStatus(index, target, 'edit').status, 'unverified');
  recordReview(cfg, index, task);
  assert.equal(readReviews(cfg, 'shared', 'edit').size, 0);
  assert.equal(readReviews(cfg, 'workspace', 'read').size, 0);
  assert.equal(impact(index, reviews(), task).length, 0);
  doc(last, 'design', '확정', '변경 후');
  const after = await inspect();
  assert.deepEqual(impact(after, reviews(), task)[0].changes, [{ path: last, reason: 'changed' }]);
  assert.deepEqual(impact(after, reviews(), { ...task, changed: last }).map(d => d.target), [target, base]);
  fs.unlinkSync(file);
  assert.equal(impact(await inspect(), reviews(), task)[0].changes[0].reason, 'missing');
  write(cfg.stateDir, fs.readdirSync(cfg.stateDir).find(f => f.startsWith('review-')), 'incomplete');
  assert.equal(reviews().size, 0);
});

test('새 규칙·범위 변경·폐기와 본문 수정을 감지하고 명시한 검토만 갱신함', () => {
  const { doc, run } = fixture();
  doc(target, 'design', '확정', '첫 판');
  const validate = (...args) => run('validate', '--target', target, ...args);
  assert.equal(validate('--record').review.status, 'unchanged');
  doc(rule, 'convention', '사용 중', apply({ type: 'design' }));
  assert.equal(validate().review.changes[0].reason, 'added');
  validate('--record');
  doc(rule, 'convention', '사용 중', apply({ type: 'idea' }));
  assert.equal(run('impact', '--changed', rule).affected[0].changes[0].reason, 'removed');
  doc(rule, 'convention', '폐기', '옛 규칙');
  assert.equal(validate().review.status, 'review');
  validate('--record');
  doc(target, 'design', '확정', '두 번째 판');
  assert.equal(validate().review.changes[0].reason, 'document');
});

test('뷰어와 CLI는 같은 속성·끊긴 참조·잘못된 규칙을 점검함', () => {
  const { cfg, run, doc } = fixture();
  doc(target, 'idea', '미정', '[본문](lost.md)\n' + govern(rule), 'created: 2025-02-29\nrelated: [other.md]\n');
  const r = run('validate');
  assert.equal(r.issues.length, 6);
  execFileSync(process.execPath, [build, cfg.root, '--data-only']);
  const data = JSON.parse(fs.readFileSync(path.join(cfg.stateDir, 'data-private.json'), 'utf8'));
  assert.deepEqual(data.objects.issues, r.issues);
  assert.deepEqual(data.docs[0].context.unresolved, [rule]);
});

const hookFile = fileURLToPath(new URL('../scripts/trail.mjs', import.meta.url));
function prompt(cfg, session = 'case-a') {
  const proc = spawnSync(process.execPath, [hookFile, '--reset'], {
    env: { ...process.env, CLAUDE_PROJECT_DIR: cfg.root }, encoding: 'utf8',
    input: JSON.stringify({ session_id: session, cwd: cfg.root, hook_event_name: 'UserPromptSubmit' }),
  });
  assert.equal(proc.status, 0, proc.stderr);
  if (!proc.stdout) return null;
  const { hookSpecificOutput: o } = JSON.parse(proc.stdout);
  assert.equal(o.hookEventName, 'UserPromptSubmit');
  return JSON.parse(o.additionalContext.split('\n').at(-1));
}

test('규칙 추적은 무변경과 다른 작업에서 조용하고 바뀐 필수 규칙만 한 번 전달함', () => {
  const { cfg, doc, run } = fixture();
  const a = 'shared/conventions/common.md';
  doc(a, 'convention', '사용 중', '항상 적용');
  doc(rule, 'convention', '사용 중', apply({ path: 'viewer/' }) + '\n이전');
  const args = ['policy', '--target', 'viewer/main.js', '--scope', 'shared'];
  const first = run(...args, '--watch');
  assert.equal(first.watching, true);
  assert.equal(first.required.length, 2);
  assert.equal(prompt(cfg), null);
  const dir = path.join(cfg.stateDir, 'trail');
  const trail = () => fs.readFileSync(path.join(dir, 'case-a.jsonl'), 'utf8');
  assert.equal(trail(), '');
  doc(target, 'design', '확정', '관련 없는 변경');
  doc('shared/decisions/other.md', 'decision', '확정', apply({ path: 'lib/' }));
  assert.equal(prompt(cfg), null);
  doc(rule, 'convention', '사용 중', apply({ path: 'viewer/' }) + '\n이후');
  assert.equal(prompt(cfg, 'case-b'), null);
  const notice = prompt(cfg);
  assert.deepEqual(notice.changed.map(x => [x.path, x.change]), [[rule, 'changed']]);
  assert.match(notice.changed[0].text, /이후/);
  assert.doesNotMatch(JSON.stringify(notice), /항상 적용/);
  assert.equal(JSON.parse(trail()).path, rule);
  assert.equal(prompt(cfg), null);
  assert.equal(trail(), '');
  assert.equal(run(...args, '--check').status, 'unchanged');
  assert.equal(run('policy', '--target', 'lib/file.js', '--scope', 'shared', '--check').code, 4);
  assert.equal(run('policy', '--unwatch').watching, false);
  assert.equal(prompt(cfg), null);
  assert.equal(run(...args, '--check').status, 'unknown');
});

test('적용 선언 추가와 해제·폐기·삭제·제안 변경을 구분하고 원문은 추적 파일에 남기지 않음', () => {
  const { cfg, doc, run } = fixture();
  const decision = 'shared/decisions/one.md';
  doc(decision, 'decision', '확정', '규칙 내용');
  doc(target, 'design', '확정', '설계');
  const args = ['policy', '--target', target, '--scope', 'shared'];
  assert.equal(run(...args, '--watch').watching, true);
  doc(target, 'design', '확정', govern(decision));
  const added = run(...args, '--check');
  assert.deepEqual(added.changed.map(r => [r.path, r.change]), [[decision, 'added']]);
  const state = fs.readdirSync(cfg.stateDir).find(n => n.startsWith('policy-'));
  assert.doesNotMatch(fs.readFileSync(path.join(cfg.stateDir, state), 'utf8'), /규칙 내용|설계/);
  doc(target, 'design', '확정', '해제');
  assert.deepEqual(prompt(cfg).removed, [decision]);
  doc(rule, 'convention', '제안', '나중');
  const ref = prompt(cfg);
  assert.equal(ref.referenceChanged, true);
  assert.deepEqual(ref.changed, []);
  const f = doc(rule, 'convention', '사용 중', '필수');
  assert.equal(prompt(cfg).changed[0].change, 'added');
  doc(rule, 'convention', '폐기', '과거');
  assert.deepEqual(prompt(cfg).removed, [rule]);
  doc(rule, 'convention', '사용 중', '복원');
  assert.equal(prompt(cfg).changed[0].change, 'added');
  fs.unlinkSync(f);
  assert.deepEqual(prompt(cfg).removed, [rule]);
});

test('범위, 손상, 누락, 적용 불명확과 긴 알림을 변경 없음으로 오인하지 않음', () => {
  const { cfg, run, doc } = fixture();
  const args = ['policy', '--scope', 'shared', '--target', target];
  for (const invalid of [['validate', '--watch'], ['policy', '--watch'], [...args, '--watch', '--check'],
    ['policy', '--scope', 'private', '--target', 'private/d.md', '--watch']]) assert.equal(run(...invalid).code, 2);
  doc(target, 'design', '확정', '본문');
  write(cfg.docsRoot, 'private/secret.md', 'x'.repeat(2097153));
  assert.equal(run(...args, '--watch').watching, true);
  doc(rule, 'convention', '사용 중', apply({ path: '../' }));
  assert.equal(prompt(cfg).status, 'unknown');
  doc(rule, 'convention', '사용 중', 'x'.repeat(2097153));
  assert.equal(prompt(cfg).status, 'unknown');
  doc(rule, 'convention', '사용 중', 'y'.repeat(1700));
  doc('shared/conventions/more.md', 'convention', '사용 중', 'z'.repeat(1700));
  assert.equal(prompt(cfg).status, 'unknown');
  const detail = run(...args, '--check');
  assert.equal(detail.changed.length, 2);
  assert.ok(detail.changed.every(r => r.truncated));
  const state = fs.readdirSync(cfg.stateDir).find(n => n.startsWith('policy-'));
  fs.writeFileSync(path.join(cfg.stateDir, state), 'broken');
  assert.equal(prompt(cfg).status, 'unknown');
  assert.equal(run(...args, '--check').code, 4);
  assert.equal(run(...args, '--watch').watching, true);
  assert.equal(prompt(cfg), null);
});

test('여러 작업의 변경과 해제를 구분하고 공통 본문과 뷰어 흔적은 한 번씩만 남김', () => {
  const { cfg, doc, run } = fixture();
  const a = ['policy', '--target', 'a.js', '--scope', 'shared'];
  const b = ['policy', '--target', 'private/b.md'];
  const other = 'shared/decisions/b.md';
  doc(other, 'decision', '확정', apply({ path: 'private/b.md' }));
  for (const args of [a, b, a]) assert.equal(run(...args, '--watch').watching, true);
  assert.equal(run('policy', '--list').tasks.length, 2);
  assert.deepEqual(run('policy', '--list', '--scope', 'shared').tasks.map(t => t.target), ['a.js']);
  doc(rule, 'convention', '사용 중', '공통 본문');
  doc(other, 'decision', '폐기', '종료');
  const result = prompt(cfg);
  assert.equal(result.updates.length, 2);
  assert.equal(JSON.stringify(result).split('공통 본문').length, 2);
  assert.deepEqual(result.updates.find(t => t.target === 'private/b.md').removed, [other]);
  assert.equal(JSON.parse(fs.readFileSync(path.join(cfg.stateDir, 'trail/case-a.jsonl'), 'utf8')).path, rule);
  assert.equal(prompt(cfg), null);
  run(...a, '--unwatch');
  assert.equal(run(...a, '--check').status, 'unknown');
  assert.equal(run(...b, '--check').status, 'unchanged');
  run('policy', '--unwatch');
  assert.deepEqual(run('policy', '--list').tasks, []);
});

test('독립 프로세스에서 동시에 등록한 작업과 이전 단일 기록이 모두 유지됨', async () => {
  const { cfg, doc, run } = fixture();
  const args = ['policy', '--target', 'old.js'];
  run(...args, '--watch');
  const record = fs.readdirSync(cfg.stateDir).find(n => n.startsWith('policy-'));
  fs.renameSync(path.join(cfg.stateDir, record), path.join(cfg.stateDir, record.replace(/-[a-f0-9]{64}-private/, '-private')));
  await Promise.all(Array.from({ length: 8 }, (_, i) => promisify(execFile)(process.execPath,
    [cli, cfg.root, 'policy', '--target', 'file' + (i >> 1) + '.js', '--action', i % 2 ? 'edit' : 'read', '--watch'],
    { env: { ...process.env, CODEX_THREAD_ID: 'case-a' } })));
  assert.equal(run('policy', '--list').tasks.length, 9);
  doc(rule, 'convention', '사용 중', apply({ path: 'old.js' }));
  assert.equal(prompt(cfg).target, 'old.js');
  run(...args, '--watch');
  run(...args, '--unwatch');
  assert.equal(run('policy', '--list').tasks.length, 8);
  assert.equal(run(...args, '--check').status, 'unknown');
});

test('합산 한도를 넘겨도 개별 조회로 복구하고 등록 실패는 다른 작업을 해제하지 않음', () => {
  const { cfg, doc, run } = fixture();
  const tasks = ['a.js', 'b.js'].map(t => ['policy', '--target', t]);
  for (const args of tasks) run(...args, '--watch');
  for (const t of ['a.js', 'b.js']) doc('shared/decisions/' + t + '.md', 'decision', '확정', apply({ path: t }) + '\n' + 'x'.repeat(1400));
  assert.equal(prompt(cfg).status, 'unknown');
  for (const args of tasks) assert.equal(run(...args, '--check').status, 'changed');
  assert.equal(prompt(cfg), null);
  doc(rule, 'convention', '사용 중', apply({ path: '../' }));
  assert.equal(run(...tasks[0], '--watch').watching, false);
  assert.deepEqual(run('policy', '--list').tasks.map(t => t.target), ['b.js']);
});

const searchCli = fileURLToPath(new URL('../scripts/search.mjs', import.meta.url));
function lookup(cfg, scope, at, session = 'case-a', args = ['--query', '문서']) {
  const env = { ...process.env, CODEX_THREAD_ID: session, SILOROOT_PROMPT_AT: String(at ?? '') };
  return JSON.parse(execFileSync(process.execPath, [searchCli, cfg.root, '--scope', scope, ...args],
    { env, encoding: 'utf8' }));
}

test('훅이 건너뛴 메시지에서 검색이 두 규칙과 흔적을 한 번 복구하고 세션과 범위를 분리함', () => {
  const { cfg, run, doc } = fixture();
  const args = ['policy', '--target', 'a.js', '--target', 'b.js', '--scope', 'shared', '--compact', '--watch'];
  doc(rule, 'convention', '사용 중', '공통 본문');
  const batch = run(...args);
  assert.equal(batch.rules.length, 1);
  assert.equal(batch.tasks.length, 2);
  assert.ok(batch.tasks.every(t => t.watching && t.required[0].path === rule));
  assert.equal(run(...args, '--target', 'private/b.md').code, 2);
  assert.equal(run(...args, '--check').code, 2);
  for (const t of ['a', 'b']) doc('shared/decisions/' + t + '.md', 'decision', '확정', apply({ path: t + '.js' }) + '\n새 기준');
  assert.equal(lookup(cfg, 'private').policyUpdate, undefined);
  assert.equal(lookup(cfg, 'shared', undefined, 'case-b').policyUpdate, undefined);
  const at = Date.now();
  const r = lookup(cfg, 'shared', at);
  assert.equal(r.recovery.trail, 'restored');
  assert.deepEqual(r.policyUpdate.updates.map(x => x.target).sort(), ['a.js', 'b.js']);
  const trace = fs.readFileSync(path.join(cfg.stateDir, 'trail/case-a.jsonl'), 'utf8');
  assert.doesNotMatch(trace, /conventions/);
  assert.equal(trace.match(/"source":"policy"/g).length, 2);
  const next = lookup(cfg, 'shared', at);
  assert.equal(next.policyUpdate, undefined);
  assert.equal(next.recovery, undefined);
  assert.equal(prompt(cfg), null);
});

test('알림 전송 전 종료돼도 기준을 소비하지 않고 짧은 원문 조회에서 복구함', async () => {
  const { cfg, run, doc } = fixture();
  const { prepareWatch } = await import('../lib/policy-watch.mjs');
  const args = ['policy', '--target', 'a.js', '--scope', 'shared', '--watch'];
  run(...args);
  doc(rule, 'convention', '사용 중', '규칙\n'.repeat(25));
  const pending = await prepareWatch(cfg, 'case-a');
  assert.equal(pending.changes.status, 'changed');
  const r = lookup(cfg, 'shared', undefined, 'case-a', ['--lean', '--open', rule, '--line', '15']);
  assert.equal(r.end - r.start + 1, 9);
  assert.equal(r.policyUpdate.changed[0].path, rule);
  assert.equal(prompt(cfg), null);
  run('policy', '--unwatch');
  pending.commit();
  assert.deepEqual(run('policy', '--list').tasks, []);
});

test('공유 검색에서 작업 공간 전용 규칙 알림을 노출하거나 소비하지 않음', () => {
  const { cfg, run, doc } = fixture();
  run('policy', '--target', 'private/hidden.md', '--watch');
  doc(rule, 'convention', '사용 중', '규칙');
  assert.equal(lookup(cfg, 'shared').policyUpdate, undefined);
  assert.equal(lookup(cfg, 'workspace').policyUpdate.target, 'private/hidden.md');
});

test('묶음 조회는 공통 본문과 개별 근거를 보존하고 개별 응답의 합보다 작음', () => {
  const { doc, run } = fixture();
  doc(rule, 'convention', '사용 중', '공유 문장\n'.repeat(400));
  doc('shared/decisions/special.md', 'decision', '확정', apply({ path: 'one.js' }) + '\n개별 근거');
  const args = ['policy', '--scope', 'shared'];
  const single = ['one.js', 'two.js'].map(t => run(...args, '--target', t));
  const bundle = run(...args, '--compact', '--target', 'one.js', '--target', 'two.js');
  assert.equal(bundle.code, 0);
  assert.equal(bundle.rules.length, 2);
  const bodies = new Map(bundle.rules.map(r => [r.path, r]));
  assert.equal(bodies.get(rule).truncated, true);
  for (const [i, item] of bundle.tasks.entries()) {
    assert.deepEqual(item.required.map(r => [r.path, r.reason, bodies.get(r.path).text]),
      single[i].required.map(r => [r.path, r.reason, r.text]));
    assert.deepEqual(item.issues, single[i].issues);
    assert.deepEqual(item.unresolved, single[i].unresolved);
  }
  assert.ok(Buffer.byteLength(JSON.stringify(bundle)) < Buffer.byteLength(JSON.stringify(single)));
});

test('간략 검색의 순서와 행은 유지되고 세션을 모를 때 뷰어의 마지막 추적을 소비하지 않음', () => {
  const { cfg, doc, run } = fixture();
  doc(target, 'design', '확정', '세부 근거 내용');
  doc(base, 'design', '확정', '세부 근거 내용 2');
  const args = ['--query', '세부 근거'];
  run('policy', '--scope', 'shared', '--target', 'a.js', '--watch');
  assert.equal(prompt(cfg), null);
  doc(rule, 'convention', '사용 중', '바뀐 규칙');
  const lean = JSON.parse(execFileSync(process.execPath, [searchCli, cfg.root, '--scope', 'shared', ...args, '--lean'], {
    encoding: 'utf8', env: { ...process.env, CODEX_THREAD_ID: '', CLAUDE_SESSION_ID: '' },
  }));
  assert.equal(lean.policyUpdate, undefined);
  const normal = lookup(cfg, 'shared', undefined, 'case-a', [...args, '--compact']);
  assert.equal(normal.policyUpdate.changed[0].path, rule);
  const ids = r => r.hits.map(h => [h.path, h.line, h.type, h.status]);
  const unpacked = lean.hits.map(row => Object.fromEntries(lean.columns.map((key, i) => [key, row[i]])));
  assert.deepEqual(ids({ hits: unpacked }), ids(normal));
  assert.deepEqual(lean.related, normal.related);
  assert.ok(unpacked.every(h => h.evidence && Array.from(h.evidence).length <= 36));
  assert.ok(!lean.compact);
  assert.equal(ids(normal).length, 2);
});

test('짧은 근거는 긴 줄의 검색어, 연결 출처, 후보 순서와 원문 행을 유지함', () => {
  const { cfg, doc } = fixture();
  const query = '중간검색어';
  const body = '앞줄\n'.repeat(7) + '가😀'.repeat(40) + query + ' 뒤의 내용'.repeat(14) +
    '\n[맥락](b.md)\n' + '뒷줄\n'.repeat(7);
  doc(target, 'design', '확정', body);
  doc(base, 'design', '확정', '별도 연결');
  const get = (...args) => lookup(cfg, 'shared', undefined, 'case-a', args);
  const lean = get('--query', query, '--lean');
  const brief = get('--query', query, '--brief');
  assert.deepEqual(brief.columns, lean.columns);
  assert.deepEqual(brief.hits[0].slice(0, 5), lean.hits[0].slice(0, 5));
  assert.ok(brief.hits[0][5].includes(query));
  assert.ok(Array.from(brief.hits[0][5]).length <= 24);
  assert.doesNotMatch(brief.hits[0][5], /[\uD800-\uDFFF]/u);
  const [p, title, type, status, from] = brief.related[0];
  assert.deepEqual({ path: p, title, type, status, from: brief.hits[from][0] }, lean.related[0]);
  const line = brief.hits[0][4];
  const opened = get('--open', target, '--brief', '--line', String(line));
  assert.equal(opened.end - opened.start + 1, 5);
  assert.ok(opened.text.split('\n')[line - opened.start].includes(query));
  assert.equal(get('--query', '없는표현', '--brief').hits.length, 0);
});

function promptCommand(cfg, turn, backup = false, session = 'case-a') {
  const flag = backup ? '--recover' : '--reset';
  return new Promise((resolve, reject) => {
    const proc = execFile(process.execPath, [hookFile, flag], {
      env: { ...process.env, CLAUDE_PROJECT_DIR: cfg.root }, encoding: 'utf8', windowsHide: true,
    }, (error, stdout) => {
      if (error) return reject(error);
      resolve(stdout ? JSON.parse(stdout).hookSpecificOutput : null);
    });
    proc.stdin.end(JSON.stringify({ session_id: session, turn_id: turn, cwd: cfg.root,
      hook_event_name: 'UserPromptSubmit' }));
  });
}

test('정상 예비 훅은 문서 모듈을 건너뛰고 변경 복구 때만 전체 판정기를 읽음', () => {
  const { cfg, doc, run } = fixture();
  run('policy', '--target', 'a.js', '--watch');
  function modules(turn, flag) {
    const dir = fs.mkdtempSync(path.join(cfg.root, 'coverage-'));
    const input = JSON.stringify({ cwd: cfg.root, session_id: 'case-a', turn_id: turn });
    const stdout = execFileSync(process.execPath, [hookFile, flag], {
      env: { ...process.env, CLAUDE_PROJECT_DIR: cfg.root, NODE_V8_COVERAGE: dir },
      input, encoding: 'utf8', windowsHide: true,
    });
    const urls = fs.readdirSync(dir).flatMap(name =>
      JSON.parse(fs.readFileSync(path.join(dir, name), 'utf8')).result.map(s => s.url));
    return { stdout, loaded: name => urls.some(url => url.endsWith('/lib/' + name + '.mjs')) };
  }
  const main = modules('normal', '--reset');
  assert.equal(main.stdout, '');
  assert.ok(main.loaded('policy-watch'));
  assert.ok(!main.loaded('task-context'));
  const standby = modules('normal', '--recover');
  assert.equal(standby.stdout, '');
  assert.ok(standby.loaded('prompt-guard'));
  for (const name of ['trail', 'user', 'documents', 'policy-watch', 'task-context']) {
    assert.ok(!standby.loaded(name), name);
  }
  doc(rule, 'convention', '사용 중', '독립 복구');
  const recovered = modules('missed', '--recover');
  assert.ok(recovered.loaded('task-context'));
  assert.match(recovered.stdout, /독립 복구/);
});

test('Codex 기본 훅이 누락되어도 예비 훅만으로 해당 메시지에 규칙과 읽기 흔적이 전달됨', async () => {
  const { cfg, doc, run } = fixture();
  const { promptMarker } = await import('../lib/prompt-guard.mjs');
  run('policy', '--target', 'a.js', '--target', 'b.js', '--compact', '--watch');
  doc(rule, 'convention', '사용 중', '함께 바뀐 규칙');
  const output = await promptCommand(cfg, 'turn-1', true);
  assert.equal(output.hookEventName, 'UserPromptSubmit');
  const updates = JSON.parse(output.additionalContext.split('\n').at(-1)).updates;
  assert.deepEqual(updates.map(u => u.target).sort(), ['a.js', 'b.js']);
  const marker = promptMarker(cfg, 'case-a', 'turn-1');
  assert.equal(fs.readFileSync(marker, 'utf8'), 'recovered');
  assert.equal(await promptCommand(cfg, 'turn-1'), null);
  const trace = path.join(cfg.stateDir, 'trail/case-a.jsonl');
  assert.equal(JSON.parse(fs.readFileSync(trace, 'utf8')).path, rule);
  assert.equal(await promptCommand(cfg, 'turn-2'), null);
  assert.equal(fs.readFileSync(trace, 'utf8'), '');
});

test('설정이 잠시 사라져 기본 훅이 놓친 변경을 같은 메시지의 예비 훅이 전달함', async () => {
  const { cfg, doc, run } = fixture();
  run('policy', '--target', 'a.js', '--watch');
  doc(rule, 'convention', '사용 중', '설정 복원 뒤 전달');
  const config = path.join(cfg.root, '.siloroot', 'config.json');
  fs.renameSync(config, config + '.hold');
  let pending;
  try {
    assert.equal(await promptCommand(cfg, 'transient'), null);
    pending = promptCommand(cfg, 'transient', true);
    await new Promise(resolve => setTimeout(resolve, 350));
  } finally {
    fs.renameSync(config + '.hold', config);
  }
  assert.match((await pending).additionalContext, /설정 복원 뒤 전달/);
  assert.equal(await promptCommand(cfg, 'next'), null);
});

test('동시 시작한 두 알림 중 하나만 출력하고 다음 메시지의 변경은 따로 처리함', async () => {
  const { cfg, doc, run } = fixture();
  run('policy', '--target', 'a.js', '--watch');
  doc(rule, 'convention', '사용 중', '첫 변경');
  const out = await Promise.all([promptCommand(cfg, 'same'), promptCommand(cfg, 'same', true)]);
  assert.equal(out.filter(Boolean).length, 1);
  assert.match(out.find(Boolean).additionalContext, /첫 변경/);
  doc(rule, 'convention', '사용 중', '다음 변경');
  assert.equal(await promptCommand(cfg, 'same', true), null);
  assert.equal(await promptCommand(cfg, 'same', true, 'case-b'), null);
  assert.match((await promptCommand(cfg, 'next')).additionalContext, /다음 변경/);
  assert.equal(await promptCommand(cfg, 'next', true), null);
});

test('이전 형식이나 잘못된 메시지 식별자에서는 예비 훅이 기준을 바꾸지 않음', async () => {
  const { cfg, doc, run } = fixture();
  run('policy', '--target', 'a.js', '--watch');
  doc(rule, 'convention', '사용 중', '유지');
  for (const id of [undefined, '../bad']) assert.equal(await promptCommand(cfg, id, true), null);
  assert.match((await promptCommand(cfg, undefined)).additionalContext, /유지/);
});

test('출력을 끝내지 못한 빈 표를 예비 훅이 회수하고 오래된 표만 정리함', async () => {
  const { cfg, doc, run } = fixture();
  const { promptMarker, deliverOnce } = await import('../lib/prompt-guard.mjs');
  run('policy', '--target', 'a.js', '--watch');
  doc(rule, 'convention', '사용 중', '재시도');
  const pending = promptMarker(cfg, 'case-a', 'crash');
  await assert.rejects(deliverOnce(pending, false, async () => { throw Error('중단'); }), /중단/);
  assert.equal(fs.statSync(pending).size, 0);
  const old = promptMarker(cfg, 'case-a', 'old');
  fs.writeFileSync(old, 'ok');
  fs.utimesSync(old, 100, 100);
  assert.match((await promptCommand(cfg, 'crash', true)).additionalContext, /재시도/);
  assert.equal(fs.readFileSync(pending, 'utf8'), 'recovered');
  assert.equal(fs.existsSync(old), false);
});

test('Codex의 메시지 훅은 셸과 사용자 프롬프트 없이 별도의 세 연결을 사용함', () => {
  const config = JSON.parse(fs.readFileSync(new URL('../hooks/codex-hooks.json', import.meta.url)));
  const manifest = JSON.parse(fs.readFileSync(new URL('../.codex-plugin/plugin.json', import.meta.url)));
  const { mcpServers } = JSON.parse(fs.readFileSync(new URL('../' + manifest.mcpServers, import.meta.url)));
  const all = config.hooks.UserPromptSubmit.flatMap(g => g.hooks);
  const hooks = all.filter(h => h.type === 'mcp_tool');
  assert.equal(all.length, 3);
  assert.equal(new Set(hooks.map(h => h.server)).size, 3);
  for (const [i, hook] of hooks.entries()) {
    assert.equal(hook.type, 'mcp_tool');
    assert.ok(!hook.async);
    assert.deepEqual(hook.input, { cwd: '${cwd}', session_id: '${session_id}', turn_id: '${turn_id}' });
    assert.deepEqual(mcpServers[hook.server], {
      command: 'node', args: i === 2 ? ['scripts/prompt-standby.mjs'] :
        ['scripts/prompt-server.mjs', i ? '--recover' : '--reset'], cwd: '.',
    });
  }
});

test('예비 훅은 같은 메시지의 완료만 받아들이고 파일 감시를 닫음', async () => {
  const { cfg } = fixture();
  const { promptMarker, waitForDelivery } = await import('../lib/prompt-guard.mjs');
  const file = promptMarker(cfg, 'case-a', 'one');
  let notify, closed = false;
  const waiting = waitForDelivery(file, (dir, onChange) => {
    assert.equal(dir, path.dirname(file));
    notify = onChange;
    return { on() {}, close() { closed = true; } };
  });
  fs.writeFileSync(file, '');
  notify('rename', path.basename(file));
  await Promise.resolve();
  assert.equal(closed, false);
  fs.writeFileSync(file, 'ok');
  notify('change', 'another.done');
  await Promise.resolve();
  assert.equal(closed, false);
  notify('change', path.basename(file));
  await Promise.resolve();
  assert.equal(closed, true);
  assert.equal(await waiting, true);
});

test('완료 확인과 감시 등록 사이에 끝난 기본 훅도 즉시 확인함', async () => {
  const { cfg } = fixture();
  const { promptMarker, waitForDelivery } = await import('../lib/prompt-guard.mjs');
  const file = promptMarker(cfg, 'case-a', 'gap');
  let closed = false;
  const waiting = waitForDelivery(file, () => {
    fs.writeFileSync(file, 'ok');
    return { on() {}, close() { closed = true; } };
  });
  await Promise.resolve();
  assert.equal(closed, true);
  assert.equal(await waiting, true);
});

test('파일 감시가 실패하거나 알림이 없어도 완료를 확인하고 미처리 메시지를 넘김', async () => {
  const { cfg } = fixture();
  const { promptMarker, waitForDelivery } = await import('../lib/prompt-guard.mjs');
  const file = promptMarker(cfg, 'case-a', 'fallback');
  const waiting = waitForDelivery(file, () => { throw new Error('감시 불가'); });
  fs.writeFileSync(file, 'ok');
  assert.equal(await waiting, true);
  const other = promptMarker(cfg, 'case-a', 'timeout');
  assert.equal(await waitForDelivery(other, () => ({ on() {}, close() {} })), false);
});

// 대화가 이어져도 같은 서버를 재사용한다. 실제로 기본 프로세스를 끝낸 뒤 예비만으로 확인한다.
test('Codex 연결 재사용, 세션 격리, 기본·예비 종료 뒤 별도 연결에서 단독 복구', { timeout: 15000 }, async t => {
  const { cfg, run, doc } = fixture();
  const { spawn } = await import('node:child_process');
  const { createInterface } = await import('node:readline');
  const server = fileURLToPath(new URL('../scripts/prompt-server.mjs', import.meta.url));
  function start(flag) {
    const args = flag ? [server, flag] : [fileURLToPath(new URL('../scripts/prompt-standby.mjs', import.meta.url))];
    const child = spawn(process.execPath, args, { windowsHide: true });
    t.after(() => { if (child.exitCode === null && !child.killed) child.kill(); });
    const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
    let id = 0;
    async function rpc(method, params) {
      child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: ++id, method, params }) + '\n');
      const reply = JSON.parse((await lines.next()).value);
      assert.equal(reply.id, id);
      return reply;
    }
    const notify = (turn, root = cfg.root, session = 'case-a', threadId = 'case-a') => rpc('tools/call', {
      name: 'siloroot_turn', _meta: { threadId },
      arguments: { cwd: root, session_id: session, turn_id: turn },
    });
    return { child, rpc, notify };
  }
  const main = start('--reset'), backup = start('--recover'), standby = start();
  for (const c of [main, backup, standby]) {
    const init = await c.rpc('initialize', { protocolVersion: '2025-06-18' });
    assert.ok(init.result.capabilities.tools);
    assert.equal((await c.rpc('tools/list', {})).result.tools[0].name, 'siloroot_turn');
    assert.equal((await c.notify('bad', cfg.root, 'other')).error.code, -32602);
    assert.equal((await c.notify('../bad')).error.code, -32602);
  }
  assert.equal(new Set([main.child.pid, backup.child.pid, standby.child.pid]).size, 3);
  run('policy', '--target', 'a.js', '--watch');
  doc(rule, 'convention', '사용 중', '첫 변경');
  const ask = async (worker, turn) => JSON.parse((await worker.notify(turn)).result.content[0].text);
  const out = await Promise.all([ask(main, 'first'), ask(backup, 'first'), ask(standby, 'first')]);
  assert.equal(out.filter(x => x.hookSpecificOutput).length, 1);
  assert.match(JSON.stringify(out), /첫 변경/);
  const other = makeProject();
  assert.equal((await backup.notify('x', other)).error.code, -32602);
  assert.equal((await backup.notify('x', cfg.root, 'case-b', 'case-b')).error.code, -32602);
  const exited = new Promise(resolve => main.child.once('exit', resolve));
  main.child.kill();
  await exited;
  doc(rule, 'convention', '사용 중', '단독으로 전달');
  const next = await ask(backup, 'second');
  assert.match(next.hookSpecificOutput.additionalContext, /단독으로 전달/);
  assert.deepEqual(await ask(backup, 'second'), {});
  assert.deepEqual(await ask(backup, 'third'), {});
  const ended = new Promise(resolve => backup.child.once('exit', resolve));
  backup.child.stdin.end();
  assert.equal(await ended, 0);
  doc(rule, 'convention', '사용 중', '두 서버 모두 종료');
  assert.match((await ask(standby, 'fourth')).hookSpecificOutput.additionalContext, /두 서버 모두 종료/);
  assert.deepEqual(await ask(standby, 'fourth'), {});
  assert.equal((await standby.notify('x', other)).error.code, -32602);
});

test('압축한 알림은 본문, 적용 대상, 해제와 재확인 신호를 보존함', async () => {
  const { compactNotice } = await import('../lib/trail-handler.mjs');
  const changed = [{ path: rule, change: 'added', text: '접근성 기준', hash: '지문', truncated: true }];
  const full = { status: 'unknown', updates: [
    { target: 'x.js', changed, removed: ['old.md'], referenceChanged: true },
    { target: 'y.js', changed: [{ path: rule, change: 'changed' }], removed: [] },
    { status: 'unknown', target: 'z.js', message: '다시 확인' },
  ] };
  const lean = JSON.parse(JSON.stringify(compactNotice(full)));
  assert.deepEqual(lean.updates[0], { target: 'x.js', removed: ['old.md'], referenceChanged: true,
    changed: [{ path: rule, change: 'added', text: '접근성 기준', truncated: true }] });
  assert.deepEqual(lean.updates[1], { target: 'y.js', changed: [{ path: rule, change: 'changed' }] });
  assert.deepEqual(lean.updates[2], full.updates[2]);
  assert.equal(changed[0].hash, '지문');
  assert.ok(JSON.stringify(lean).length < JSON.stringify(full).length);
});

test('자동 알림은 확정된 표준 속성과 동일 대상 선언만 줄이고 다른 조건과 코드 예시는 보존함', async () => {
  const { compactNotice } = await import('../lib/trail-handler.mjs');
  const header = '---\ntype: decision\nstatus: 확정\ncreated: 2026-12-29\n---\n';
  const same = apply({ path: target }), different = apply({ path: 'shared/' });
  const body = '# 규칙\n' + same + '\n줄 번호를 보존함\n~~~\n' + same + '\n~~~';
  const pack = text => compactNotice({ target, changed: [{ path: rule, text }] }).changed[0].text;
  assert.equal(pack(header + body), body.replace(same + '\n', ''));
  assert.equal(pack(header + different + '\n예외'), different + '\n예외');
  assert.equal(pack(header + apply({ path: target, action: 'edit' }) + '\n본문'),
    apply({ path: target, action: 'edit' }) + '\n본문');
  const custom = header.replace('created:', 'owner: 팀\ncreated:') + body;
  assert.equal(pack(custom), custom);
  assert.equal(pack(header), header);
});

test('Windows 명령은 같은 메시지의 정상 완료만 생략하고 확인할 수 없으면 원래 입력으로 실행함',
  { skip: process.platform !== 'win32' }, async () => {
    const { cfg } = fixture();
    const { promptMarker } = await import('../lib/prompt-guard.mjs');
    const config = JSON.parse(fs.readFileSync(new URL('../hooks/codex-command-fallback.json', import.meta.url)));
    const { commandWindows } = config.hooks.UserPromptSubmit[0].hooks.find(h => h.type === 'command');
    const plugin = path.join(cfg.root, '설치 폴더 [1]');
    const scripts = path.join(plugin, 'scripts');
    fs.mkdirSync(scripts, { recursive: true });
    const helper = path.join(scripts, 'prompt-done.ps1');
    fs.copyFileSync(new URL('../scripts/prompt-done.ps1', import.meta.url), helper);
    // Node가 시작되면 입력을 그대로 반환해 빠른 종료와 구별한다.
    fs.writeFileSync(path.join(scripts, 'trail.mjs'), 'process.stdin.pipe(process.stdout);');
    const input = JSON.stringify({ cwd: cfg.root, session_id: 'case-A', turn_id: 'turn_2', prompt: '한글 $() " |' });
    const run = () => execFileSync('pwsh.exe', ['-NoProfile', '-Command', commandWindows], {
      input, encoding: 'utf8', env: { ...process.env, PLUGIN_ROOT: plugin }, windowsHide: true,
    }).trim();
    fs.writeFileSync(promptMarker(cfg, 'case-A', 'turn_1'), 'ok');
    assert.equal(run(), input);
    const marker = promptMarker(cfg, 'case-A', 'turn_2');
    for (const value of ['', 'no', 'ok', 'recovered']) {
      fs.writeFileSync(marker, value);
      assert.equal(run(), ['ok', 'recovered'].includes(value) ? '' : input);
    }
    fs.unlinkSync(helper);
    assert.equal(run(), input);
  });

test('두 서버가 시작하지 않아도 명령 훅만으로 같은 요청의 규칙을 전달하고 흔적을 남김', async () => {
  const { cfg, doc, run } = fixture();
  const { promptMarker } = await import('../lib/prompt-guard.mjs');
  run('policy', '--target', 'a.js', '--watch');
  doc(rule, 'convention', '사용 중', '서버 연결 없이 복구');
  const fallback = turn => execFileSync(process.execPath, [hookFile, '--fallback'], {
    input: JSON.stringify({ cwd: cfg.root, session_id: 'case-a', turn_id: turn }), encoding: 'utf8',
  });
  const result = JSON.parse(fallback('one'));
  assert.match(result.hookSpecificOutput.additionalContext, /서버 연결 없이 복구/);
  assert.equal(fs.readFileSync(promptMarker(cfg, 'case-a', 'one'), 'utf8'), 'recovered');
  assert.equal(fallback('one'), '');
  assert.equal(await promptCommand(cfg, 'one'), null);
  const trace = path.join(cfg.stateDir, 'trail/case-a.jsonl');
  assert.equal(JSON.parse(fs.readFileSync(trace, 'utf8')).path, rule);
  assert.equal(fallback('two'), '');
  doc(rule, 'convention', '사용 중', '재연결 뒤 변경');
  assert.match((await promptCommand(cfg, 'three')).additionalContext, /재연결 뒤 변경/);
  assert.equal(fallback('three'), '');
});

test('예비 서버와 명령 훅이 미완료 표를 동시에 회수해도 한 번만 전달함', async () => {
  const { cfg } = fixture();
  const { promptMarker, deliverOnce } = await import('../lib/prompt-guard.mjs');
  const file = promptMarker(cfg, 'case-a', 'incomplete');
  fs.writeFileSync(file, '');
  let count = 0;
  const send = async () => {
    count++;
    await new Promise(resolve => setTimeout(resolve, 60));
  };
  await Promise.all([deliverOnce(file, true, send), deliverOnce(file, true, send)]);
  assert.equal(count, 1);
  assert.equal(fs.readFileSync(file, 'utf8'), 'recovered');
  assert.ok(!fs.existsSync(file + '.retry'));
});
