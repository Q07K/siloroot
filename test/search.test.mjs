import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { execFileSync, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { loadConfig, writeConfig } from '../lib/config.mjs';
import { latestTrail, resetTrail, entriesFromHook } from '../lib/trail.mjs';
import { createSearch } from '../lib/search.mjs';
import { searchWorkspace } from '../lib/search-index.mjs';
import { makeProject, write } from './fixtures.mjs';

const cli = fileURLToPath(new URL('../scripts/search.mjs', import.meta.url));
const build = fileURLToPath(new URL('../viewer/build.mjs', import.meta.url));
function project(schema = 4, mode = 'project') {
  const root = makeProject();
  writeConfig(root, { layout: mode === 'home' || schema === 1 ? 'flat' : 'wrapped', mode, schema, port: 4180 });
  return loadConfig(root);
}
const first = '---\ntype: decision\nstatus: 확정\ntags: [측정, UI]\n---\n# 그래프 성능은 어떻게\n## 도형 이동\n본문';
function fixture() {
  const cfg = project();
  write(cfg.docsRoot, 'shared/decisions/one.md', first);
  write(cfg.docsRoot, 'shared/decisions-old/a.markdown', '# Other\n그래프와 성능을');
  write(cfg.docsRoot, 'private/b.md', '# 개인 기록\n성능 그래프\n자물쇠');
  write(cfg.docsRoot, 'CLAUDE.md', '# 기본 규칙\n자물쇠');
  for (const dir of ['state', '.git', '_backup', 'node_modules']) write(cfg.docsRoot, dir + '/hidden.md', '자물쇠');
  return cfg;
}

test('범위와 필터, 구절, 순위, 원문 줄, 한 글자, 태그, 경로', async () => {
  const cfg = fixture();
  const find = async (query, filters) => (await searchWorkspace(cfg, { query, ...filters })).result;
  const r = await find('성능 그래프');
  assert.equal(r.total, 3);
  assert.equal(r.hits[0].line, 6);
  assert.deepEqual(r.hits[0].matchedIn, ['title']);
  assert.equal((await find('성능 그래프', { match: 'phrase' })).total, 1);
  assert.equal((await find('자물쇠')).total, 2);
  assert.equal((await find('자물쇠', { scope: 'shared' })).total, 0);
  assert.equal((await find('자물쇠', { scope: 'private' })).total, 1);
  assert.equal((await find('그래프', { folder: 'shared/decisions' })).total, 1);
  assert.equal((await find('그래프', { scope: 'shared' })).total, 2);
  assert.equal((await find('이동')).hits[0].line, 7);
  assert.equal((await find('개')).total, 1);
  assert.equal((await find('측정'.normalize('NFD'))).hits[0].line, 4);
  assert.equal((await find('ONE.md')).hits[0].line, null);
  assert.equal((await find('', { types: ['issue', 'decision'], tags: ['UI'], statuses: ['확정'] })).total, 1);
  assert.equal((await find('측정', { statuses: ['완료'] })).total, 0);
  assert.equal((await find('자물쇠', { limit: 1 })).nextOffset, 1);
  assert.equal((await find('자물쇠', { offset: 1 })).nextOffset, null);
});

test('간략 출력은 경로와 순서를 보존하고 같은 판에서 필요한 근거만 다시 펼칠 수 있음', async () => {
  const cfg = fixture();
  for (const name of ['a', 'b', 'c']) write(cfg.docsRoot, 'shared/' + name + '.md',
    '# 요약 ' + name + '\n## 소제목\n### 가장 가까운 절\n검색 ' + '😀'.repeat(100) + ' [참고](other.md)');
  write(cfg.docsRoot, 'shared/other.md', '# 참고');
  const run = (...args) => JSON.parse(execFileSync(process.execPath,
    [cli, cfg.root, '--scope', 'shared', '--query', '검색', ...args]));
  const full = run(), small = run('--compact');
  assert.equal(full.compact, undefined);
  assert.equal(small.compact, true);
  assert.equal(small.revision, full.revision);
  assert.deepEqual(small.related, full.related);
  assert.equal(small.related[0].from, full.hits[0].path);
  assert.deepEqual(small.hits.map(h => h.path), full.hits.map(h => h.path));
  assert.equal(small.hits[0].section, '가장 가까운 절');
  assert.equal(small.hits[0].line, 4);
  assert.equal([...small.hits[0].snippet].length, 56);
  assert.doesNotMatch(small.hits[0].snippet, /[\uD800-\uDFFF]/u);
  assert.equal(small.hits[2].snippet, small.hits[0].snippet);
  assert.ok(Buffer.byteLength(JSON.stringify(small)) < Buffer.byteLength(JSON.stringify(full)));
  const opened = run('--revision', small.revision, '--offset', '2', '--limit', '1', '--related', '0');
  assert.deepEqual(opened.hits, [full.hits[2]]);
  assert.equal(opened.hits[0].evidence.line, small.hits[2].line);
});

test('간략 출력에서도 부분 결과, 재검색어, 다음 쪽, 본문 근거가 없는 경우를 유지함', async () => {
  const cfg = fixture();
  write(cfg.docsRoot, 'private/large.md', 'x'.repeat(2097153));
  const { result } = await searchWorkspace(cfg, { query: '없는말', retry: ['성능'], compact: true, limit: 1 });
  assert.equal(result.partial, true);
  assert.equal(result.skipped, 1);
  assert.equal(result.nextOffset, 1);
  assert.equal(result.hits[0].matchedQuery, '성능');
  const { result: paths } = await searchWorkspace(cfg, { query: 'decisions/one.md', compact: true });
  assert.equal(paths.hits[0].line, undefined);
  assert.equal(paths.hits[0].snippet, undefined);
});

test('색인 갱신과 삭제, 이름 변경, 손상 복구, 페이지 버전 확인', async () => {
  const cfg = fixture(), query = '그래프';
  const find = () => searchWorkspace(cfg, { query });
  const original = await find();
  assert.equal(original.stats.indexed, 4);
  const warm = await find();
  assert.equal(warm.stats.indexed, 0);
  assert.equal(warm.stats.read, 0);
  assert.deepEqual(original.result, warm.result);
  const f = write(cfg.docsRoot, 'private/b.md', '다른 내용');
  const updated = await find();
  assert.equal(updated.stats.indexed, 1);
  assert.equal(updated.stats.read, 1);
  assert.equal(updated.stats.saved, 1);
  assert.equal(updated.result.total, 2);
  await assert.rejects(() => searchWorkspace(cfg, { query, revision: original.result.revision }), /첫 쪽/);
  fs.renameSync(f, path.join(cfg.docsRoot, 'private/그래프.md'));
  assert.equal((await find()).result.total, 3);
  fs.unlinkSync(path.join(cfg.docsRoot, 'private/그래프.md'));
  assert.equal((await find()).result.total, 2);
  write(cfg.stateDir, 'search-shared-private.json', 'incomplete');
  assert.equal((await find()).stats.indexed, 2);
  const result = (await find()).result;
  assert.deepEqual(result, (await searchWorkspace(cfg, { query }, { refresh: true })).result);
  assert.deepEqual(result, (await searchWorkspace(cfg, { query }, { cache: false })).result);
});

test('후보 교집합이 전체 탐색과 같고 떨어진 글자는 최종 검사에서 제외함', async () => {
  const cfg = fixture();
  write(cfg.docsRoot, 'shared/c.md', '그래 와 래프 사이\n# <표시>\n😀미소');
  for (const query of ['그래프', '한', 'UI', '성능 그', '성능 그래프', '그래프 그래프', '😀미', '이동', '<표시>', '없는 말']) {
    assert.deepEqual((await searchWorkspace(cfg, { query })).result, (await searchWorkspace(cfg, { query }, { cache: false })).result, query);
  }
});

test('설정 모양과 홈, 저장할 수 없는 캐시에서도 검색함', async () => {
  for (const [n, mode] of [[1], [2], [3], [4], [4, 'home']]) {
    const cfg = project(n, mode);
    write(cfg.docsRoot, 'study/doc.md', '# 문서');
    write(cfg.root, '.siloroot/state', 'not a folder');
    assert.equal((await searchWorkspace(cfg, { query: '문서' })).result.total, 1);
  }
});

test('CLI 범위 오류, 부분 결과와 캐시 격리', async () => {
  const cfg = fixture();
  write(cfg.docsRoot, 'private/large.md', 'x'.repeat(2097153));
  const run = (...args) => spawnSync(process.execPath, [cli, cfg.root, '--query', '성능', ...args], { encoding: 'utf8' });
  for (const args of [['--scope', 'outside'], ['--folder', '../'], ['--folder', 'C:\\x'], ['--limit', '200'], ['--bad']]) {
    assert.equal(run(...args).status, 2);
  }
  const ok = run('--scope', 'shared');
  assert.equal(ok.status, 0);
  assert.equal(JSON.parse(ok.stdout).total, 2);
  assert.deepEqual(fs.readdirSync(cfg.stateDir).filter(f => f.startsWith('search-')), ['search-shared-private.json']);
  const partial = run();
  assert.equal(partial.status, 3);
  assert.equal(JSON.parse(partial.stdout).skipped, 1);
});

test('단일 HTML에 들어간 함수와 CLI의 순서, 발췌문, 버전이 같음', async () => {
  const cfg = fixture();
  execFileSync(process.execPath, [build, cfg.root]);
  const html = fs.readFileSync(path.join(cfg.stateDir, 'viewer-private.html'), 'utf8');
  const docs = JSON.parse(html.match(/<script id="data" type="application\/json">([\s\S]*?)<\/script>/)[1]).docs;
  const script = html.split('<script>').at(-1).split('</script>')[0];
  new vm.Script(script);
  assert.ok(script.includes(createSearch.toString()));
  const web = vm.runInNewContext('(' + createSearch.toString() + ')()');
  const expected = JSON.parse(execFileSync(process.execPath, [cli, cfg.root, '--query', '성능 그래프']));
  assert.deepEqual(JSON.parse(JSON.stringify(web.search(docs, { query: '성능 그래프' }))), expected);
});

test('자동 검색은 질문을 줄이고 표기를 바꾼 근거를 보여 주며 원래 결과를 우선함', async () => {
  const cfg = project();
  write(cfg.docsRoot, 'shared/a.md', '# Codex 규칙');
  write(cfg.docsRoot, 'shared/b.md', '# 다른 문서\n코덱스 규칙');
  const find = async req => {
    const cached = await searchWorkspace(cfg, req);
    assert.deepEqual(cached.result, (await searchWorkspace(cfg, req, { cache: false })).result);
    return cached.result;
  };
  const r = await find({ query: '코덱스 규칙' });
  assert.deepEqual(r.hits.map(d => d.path), ['shared/b.md', 'shared/a.md']);
  assert.equal(r.hits[1].matchedQuery, 'codex 규칙');
  assert.equal(r.hits[1].line, 1);
  const query = '코덱스에서 규칙을 찾아줘?';
  const auto = await find({ query, limit: 1 });
  assert.deepEqual(auto.retries, ['코덱스 규칙', 'codex 규칙']);
  assert.equal(auto.total, 2);
  assert.equal((await find({ query, offset: 1, revision: auto.revision })).hits[0].path, 'shared/a.md');
  for (const match of ['all', 'phrase']) assert.equal((await find({ query, match })).total, 0);
  assert.equal((await find({ query: '찾아줘' })).total, 0);
  assert.equal((await find({ query: '코덱스 규칙', match: 'all' })).total, 1);
  assert.equal((await find({ query: '코덱스 규칙', related: 0 })).related, undefined);
});

test('약한 본문 일치가 있어도 대체 표현과 핵심어로 제목 후보를 보충하고 페이지 순서를 유지함', async () => {
  const cfg = project();
  write(cfg.docsRoot, 'shared/a.md', '# 참고\n동기화 구성 설정 지침');
  write(cfg.docsRoot, 'shared/b.md', '# 동기화 설정\n옵션을 확인한다.');
  write(cfg.docsRoot, 'shared/c.md', '# sync 구성 config\n동작');
  write(cfg.docsRoot, 'shared/d.md', '# 무관\n동기화와 설정도 있다.');
  write(cfg.docsRoot, 'private/e.md', '# 동기화 설정');
  const query = '동기화 설정 지침', req = { query, scope: 'shared' };
  const get = async more => (await searchWorkspace(cfg, { ...req, ...more })).result;
  const all = await get();
  assert.deepEqual(all.hits.map(h => h.path), ['shared/a.md', 'shared/b.md']);
  assert.equal(all.hits[1].matchedQuery, '동기화 설정');
  assert.equal(all.hits[1].line, 1);
  assert.deepEqual(all, (await searchWorkspace(cfg, req, { cache: false })).result);
  const first = await get({ limit: 1 });
  const next = await get({ limit: 1, revision: first.revision, offset: first.nextOffset });
  assert.deepEqual([...first.hits, ...next.hits], all.hits);
  assert.equal((await get({ match: 'all' })).total, 1);
  assert.equal((await get({ match: 'phrase' })).total, 0);
  assert.equal((await get({ query: '동기화 설정 제외' })).total, 0);
  assert.equal((await get({ query: '동기화 설정 42' })).total, 0);
  assert.equal((await get({ query: '동기화 설정 file.js' })).total, 0);
  assert.equal((await get({ query: '동기화 설정 지침', rewrite: false })).total, 1);
});

test('다단어 보충은 제목 일치와 범위 필터를 지키며 재귀 확장하지 않음', async () => {
  const cfg = project();
  write(cfg.docsRoot, 'shared/a.md', '---\ntype: issue\n---\n# import config');
  write(cfg.docsRoot, 'shared/b.md', '---\ntype: plan\n---\n# 가져오기 설정');
  write(cfg.docsRoot, 'private/c.md', '# import config');
  const query = '가져오기 설정';
  const get = async more => (await searchWorkspace(cfg, { query, scope: 'shared', ...more })).result;
  assert.deepEqual((await get()).hits.map(h => h.path), ['shared/b.md']);
  const issue = await get({ types: ['issue'] });
  assert.equal(issue.total, 1);
  assert.equal(issue.hits[0].matchedQuery, 'import config');
  assert.equal((await get({ types: ['issue'], expand: false })).total, 0);
  const miss = await get({ query: '기존 자료 설정 동기화 감지 이관' });
  assert.equal(miss.total, 0);
  assert.ok(miss.retries.length <= 8);
  assert.equal(new Set(miss.retries).size, miss.retries.length);
});

test('AI가 제시한 대체 검색어는 빈 결과에서만 순서대로 실행하고 조건을 유지함', () => {
  const cfg = fixture();
  const run = (...args) => spawnSync(process.execPath, [cli, cfg.root, '--scope', 'shared', '--type', 'decision', ...args], { encoding: 'utf8' });
  const found = JSON.parse(run('--query', '도식', '--retry', '자물쇠', '--retry', '성능').stdout);
  assert.deepEqual(found.retries, ['자물쇠', '성능']);
  assert.equal(found.total, 1);
  assert.equal(found.hits[0].matchedQuery, '성능');
  assert.equal(JSON.parse(run('--query', '성능', '--retry', '도식').stdout).retries, undefined);
  for (const args of [['--rank', 'random'], ['--related', '11'], ['--retry', 'a', '--match', 'phrase'],
    ['--retry', 'a', '--retry', 'b', '--retry', 'c']]) assert.equal(run('--query', '도식', ...args).status, 2);
});

test('용어집의 지정 열만 읽고 범위 밖의 별칭과 삭제된 별칭은 쓰지 않음', async () => {
  const cfg = project();
  const path = 'shared/conventions/glossary.md';
  write(cfg.docsRoot, path, '| 용어 | 별칭 |\n| --- | --- |\n| 호수 | lake, 연못 |\n\n| 화면에서 | 부르는 말 | 코드 |\n| --- | --- | --- |\n| 작은 원 | 노드 | secret |');
  write(cfg.docsRoot, 'private/conventions/glossary.md', '| 용어 | 별칭 |\n| --- | --- |\n| 호수 | 비공개어 |');
  write(cfg.docsRoot, 'shared/a.md', '---\ntype: issue\n---\n# 호수 노드');
  const find = async (query, opts = {}) => (await searchWorkspace(cfg, { query, scope: 'shared', types: ['issue'], ...opts })).result;
  assert.equal((await find('lake')).hits[0].matchedQuery, '호수');
  assert.equal((await find('작은 원')).hits[0].matchedQuery, '노드');
  assert.equal((await find('secret')).total, 0);
  assert.equal((await find('비공개어')).retries, undefined);
  assert.equal((await find('비공개어', { scope: 'workspace' })).total, 1);
  write(cfg.docsRoot, path, '# 새 용어집');
  assert.equal((await find('lake')).total, 0);
});

test('연결은 속성과 본문에서 한 단계만 따라가고 필터와 직접 일치를 우선함', async () => {
  const cfg = project();
  write(cfg.docsRoot, 'shared/start.md', '---\ntype: issue\nrelated: [shared/next.md, private/hidden.md, shared/start.md]\n---\n# 출발\n[다음](next.md) [또](sub/doc.md#top) [외부](https://example.com/doc.md)\n\x60\x60\x60\n[무시](ignore.md)\n\x60\x60\x60');
  write(cfg.docsRoot, 'shared/sub/doc.md', '---\ntype: note\n---\n# 둘째');
  write(cfg.docsRoot, 'shared/ignore.md', '# 무시');
  write(cfg.docsRoot, 'private/hidden.md', '# 비밀');
  const query = '출발', scope = 'shared';
  const find = async opts => (await searchWorkspace(cfg, { query, scope, ...opts })).result;
  assert.deepEqual((await find()).related.map(d => d.path), ['shared/sub/doc.md']);
  const file = write(cfg.docsRoot, 'shared/next.md', '---\ntype: issue\n---\n# 첫째\n[간접](ignore.md)');
  const r = await find();
  assert.equal(r.total, 1);
  assert.deepEqual(r.related.map(d => d.path), ['shared/next.md', 'shared/sub/doc.md']);
  assert.equal(r.related[0].from, 'shared/start.md');
  assert.deepEqual((await find({ types: ['issue'] })).related, r.related.slice(0, 1));
  assert.deepEqual(r, (await searchWorkspace(cfg, { query, scope }, { cache: false })).result);
  assert.equal((await find({ scope: 'workspace' })).related.length, 3);
  assert.doesNotMatch(JSON.stringify(r), /비밀|hidden/);
  write(cfg.docsRoot, 'shared/next.md', '# 출발 후');
  assert.deepEqual((await find({ limit: 1 })).related.map(d => d.path), ['shared/sub/doc.md']);
  fs.unlinkSync(file);
  assert.equal((await find()).related.length, 1);
});

test('BM25는 같은 등급의 짧고 집중된 문서를 올리고 구절과 필터를 보존함', async () => {
  const cfg = project();
  write(cfg.docsRoot, 'shared/a.md', '# 첫 글\n성능 그래프 ' + '기타 '.repeat(200));
  write(cfg.docsRoot, 'shared/b.md', '# 둘째\n그래프와 성능 성능 성능');
  write(cfg.docsRoot, 'private/c.md', '# 성능 그래프');
  const req = { query: '성능 그래프', scope: 'shared', rank: 'bm25' };
  const get = async opts => (await searchWorkspace(cfg, { ...req, ...opts })).result;
  assert.equal((await get({ rank: 'field' })).hits[0].path, 'shared/a.md');
  assert.equal((await get()).hits[0].path, 'shared/b.md');
  assert.equal((await get({ match: 'phrase' })).total, 1);
  assert.deepEqual(await get(), (await searchWorkspace(cfg, req, { cache: false })).result);
});

test('문서 종류를 묻는 자동 검색은 목적에 따라 주제를 찾고 명시한 검색 제약을 보존한다', async () => {
  const cfg = project();
  const cases = [
    ['결정 근거', 'decision'], ['구현 순서', 'plan'], ['요구사항', 'requirement'], ['설계', 'design'],
    ['재현 방법', 'issue'], ['작성 규칙', 'convention'], ['초기 구상', 'idea'], ['배포 일정', 'roadmap'],
  ];
  for (const [, type] of cases) {
    write(cfg.docsRoot, 'shared/' + type + '.md', '---\ntype: ' + type + '\n---\n# 정산\n월별 정산');
  }
  write(cfg.docsRoot, 'private/other.md', '---\ntype: decision\n---\n# 정산 결정 근거');
  const find = async (query, args) => (await searchWorkspace(cfg, { scope: 'shared', query, ...args })).result;
  for (const [suffix, type] of cases) {
    const query = '정산 ' + suffix;
    const first = await find(query);
    assert.equal(first.hits[0]?.type, type, query);
    assert.equal(first.hits[0].matchedQuery, '정산');
    assert.ok(first.hits.every(h => h.path.startsWith('shared/')));
    for (const match of ['all', 'phrase']) assert.equal((await find(query, { match })).total, 0);
  }
  for (const args of [{ types: ['idea'] }, { statuses: ['보류'] }, { tags: ['보고'] },
    { folder: 'shared/other' }, { rewrite: false }]) {
    assert.equal((await find('정산 설계', args)).total, 0);
  }
  write(cfg.docsRoot, 'shared/explicit.md', '# 정산 설계\n관련 자료');
  assert.equal((await find('정산 설계')).hits[0].path, 'shared/explicit.md');
});

test('단계 보충은 주제와 같은 계획의 정확한 Task 번호만 고르고 원문 행을 유지한다', async () => {
  const cfg = project();
  const add = (name, title, body) => write(cfg.docsRoot, 'shared/' + name + '.md',
    '---\ntype: plan\n---\n# ' + title + '\n' + body);
  add('a', '검수 계획', '### Task 10: 제외\n### Task 1: 초안');
  add('b', '검수 계획', '### Task 10: 제외');
  add('c', '다른 계획', '### Task 1: 검수');
  add('d', '검수 계획', '~~~md\n### Task 1: 예시\n~~~');
  const find = async args => (await searchWorkspace(cfg, { query: '검수 1단계', proof: true, ...args })).result;
  const r = await find();
  assert.deepEqual(r.hits.map(h => h.path), ['shared/a.md']);
  assert.deepEqual(r.sources, [[1, 6, '### Task 1: 초안']]);
  assert.equal(r.hits[0].matchedQuery, '검수 task 1');
  for (const args of [{ expand: false }, { match: 'phrase' }, { match: 'all' }]) {
    assert.equal((await find(args)).total, 0);
  }
});

test('자동 검색은 제목에서 빠진 질문 조건을 보여 주고 페이지 크기에 따라 순위를 바꾸지 않는다', async () => {
  const cfg = project();
  for (const type of ['plan', 'design', 'requirement']) {
    write(cfg.docsRoot, 'shared/' + type + '/flow.md',
      '---\ntype: ' + type + '\n---\n# 청구 시스템 개편\n청구 시스템 소개\n명세서 저장');
  }
  const find = async args => (await searchWorkspace(cfg, { query: '청구 시스템', proof: true, ...args })).result;
  const full = await find();
  assert.equal(full.hits[0].type, 'requirement');
  const next = await find({ limit: 1, offset: 1, revision: full.revision });
  assert.equal(next.hits[0].path, full.hits[1].path);
  const result = await find({ query: '청구 시스템 명세서' });
  assert.equal(result.sources[0][2], '명세서 저장');
});

test('답변 검색은 질문 단서가 본문에 모인 후보만 두 건까지 복구하고 쪽과 범위를 지킨다', async () => {
  const cfg = project();
  const body = '---\ntype: decision\nstatus: 확정\ntags: [회계]\n---\n# 처리 절차\n송장 재발급 전에 승인을 받는다.';
  for (const name of ['shared/a', 'shared/b', 'shared/c', 'private/pay']) write(cfg.docsRoot, name + '.md', body);
  write(cfg.docsRoot, 'shared/fence.md', '# 예외\n~~~\n송장 승인 재발급\n~~~');
  write(cfg.docsRoot, 'shared/other.md', '# 일반\n승인을 받는다.');
  const req = { scope: 'shared', proof: true, query: '송장 분실물', question: '송장 재발급 전에 승인을 받아야 하나요?', related: 0 };
  const find = async (args, options) => (await searchWorkspace(cfg, { ...req, answer: true, ...args }, options)).result;
  assert.equal((await find({ answer: false })).total, 0);
  const r = await find();
  assert.deepEqual(r.hits.map(h => h.path), ['shared/a.md', 'shared/b.md']);
  assert.deepEqual(r.sources, [[1, 7, body.split('\n')[6]], [2, 7, body.split('\n')[6]]]);
  assert.deepEqual(await find({}, { cache: false }), r);
  assert.deepEqual(await find({ types: ['issue'] }).then(a => a.hits), []);
  for (const arg of [{ tags: ['영업'] }, { statuses: ['임시'] }, { folder: 'shared/missing' },
    { match: 'phrase' }, { match: 'all' }, { rank: 'bm25' }, { question: '송장' }]) assert.equal((await find(arg)).total, 0);
  const first = await find({ limit: 1 });
  const next = await find({ limit: 1, offset: first.nextOffset, revision: first.revision });
  assert.equal(next.hits[0].path, r.hits[1].path);
  assert.equal(next.sources[0][0], 1);
  assert.equal(next.nextOffset, null);
});

test('답변용 검색은 직접 일치와 보충 후보에서 숫자·금지·필수 문구를 한 행에 요구한다', async () => {
  const cfg = project();
  const samples = [
    '11단계 송금은 공동 계좌에서 금지한다.', '1단계 송금은 공동 계좌에서 허용한다.',
    '1단계 송금은 금지한다.\n공동 계좌에서 송금한다.', '1단계 송금은 공동 계좌에서 금지한다.',
    '~~~\n1단계 송금은 공동 계좌에서 금지한다.\n~~~',
    '1단계 송금은 개인 계좌에서 금지한다.',
  ];
  samples.forEach((s, i) => write(cfg.docsRoot, 'shared/' + i + '.md', '# 송금\n' + s));
  write(cfg.docsRoot, 'private/pay.md', '# 송금\n' + samples[3]);
  const req = { query: '송금', question: '1단계에서 "공동 계좌" 송금이 금지되나요?', scope: 'shared',
    answer: true, proof: true, compact: true, related: 0 };
  const get = async (args, options) => (await searchWorkspace(cfg, { ...req, ...args }, options)).result;
  const r = await get();
  assert.deepEqual(r.hits.map(h => h.path), ['shared/3.md']);
  assert.deepEqual(r.sources, [[1, 2, samples[3]]]);
  assert.deepEqual(await get({}, { cache: false }), r);
  assert.deepEqual((await get({ query: '결제 오류' })).sources, r.sources);
  assert.equal((await get({ must: ['승인'] })).total, 0);
  assert.equal((await get({ answer: false })).total, samples.length);
});

test('정확한 숫자와 단위, 여러 필수 표현, --must의 사용 범위를 지킨다', () => {
  const cfg = project();
  for (const [i, n] of ['11px', '1.1px', '1초', '1 px', '10px'].entries()) {
    write(cfg.docsRoot, 'shared/' + i + '.md', '# 이동\n간격을 ' + n + ' 이동하고 정렬을 유지한다.');
  }
  const run = (...args) => spawnSync(process.execPath, [cli, cfg.root, '--query', '이동',
    '--proof', '--question', '1px 이동 기준은?', ...args], { encoding: 'utf8' });
  const r = run('--answer', '--must', '간격', '--must', '정렬');
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(JSON.parse(r.stdout).hits, ['shared/3.md']);
  assert.equal(run('--must', '이동').status, 2);
  assert.equal(run('--answer', '--must', ' ').status, 2);
  assert.equal(run('--answer', '--must', '가'.repeat(129)).status, 2);
});

test('정렬된 색인의 짧은 교집합은 긴 목록을 복사하지 않아도 기존 결과와 같다', () => {
  const engine = createSearch(), idx = new Map([['ab', [0, 20, 59, 91, 100, 300]],
    ['bc', Array.from({ length: 200 }, (_, i) => i * 2)]]);
  const plain = engine.candidates(idx, { query: 'abc' });
  assert.deepEqual([...plain], [0, 20, 100, 300]);
  assert.deepEqual(engine.candidates(idx, { query: 'abc', sorted: true }), plain);
  assert.equal(engine.estimate(idx, 'abc'), 6);
  assert.equal(engine.estimate(idx, 'xyz'), 0);
});

test('부정 조건의 대상과 반대 의미, 예외 행을 구별한다', async () => {
  const cfg = project();
  const body = ['손님은 저장 허용, 관리자는 저장 금지.', '손님은 저장을 금지하지 않는다.',
    '손님은 저장 금지.\n다만 임시 보관함은 저장을 허용한다.', '관리자는 저장 금지.'];
  body.forEach((text, i) => write(cfg.docsRoot, 'shared/' + i + '.md', '# 저장\n' + text));
  const find = async question => (await searchWorkspace(cfg, { query: '손님 저장', question, answer: true,
    scope: 'shared', proof: true, compact: true, related: 0 })).result;
  const r = await find('손님은 저장이 금지되나요? 예외는 어떤 경우인가요?');
  const review = createSearch().reviewRows(['# 저장 정책', ...body[2].split('\n')], {
    query: '손님 저장', question: '손님은 저장이 금지되나요? 예외는 어떤 경우인가요?',
  }, 2);
  assert.deepEqual(review.map(v => v[1]), [2, 3]);
  assert.deepEqual(r.hits.map(h => h.path), ['shared/2.md']);
  assert.deepEqual(r.sources.map(v => v[1]), [2, 3]);
  assert.deepEqual((await find('손님은 저장을 금지하지 않나요?')).hits.map(h => h.path), ['shared/1.md']);
  write(cfg.docsRoot, 'shared/4.md', '# 저장\n손님은 신청서를 제출한다. 승인 전 저장 금지.');
  const other = await searchWorkspace(cfg, { query: '저장', question: '손님은 저장이 금지되나요?',
    scope: 'shared', proof: true, answer: true, related: 0 });
  assert.deepEqual(other.result.hits.map(h => h.path).sort(), ['shared/2.md', 'shared/4.md']);
});

test('한 절의 여러 근거로 조건을 충족하되 다른 절과 주석·코드 경계를 넘지 않는다', async () => {
  const cfg = project(), session = 'joined';
  for (const [i, sep] of ['', '## 다른 절\n', '~~~\n~~~\n', '<!-- 숨김 -->\n', '\n'.repeat(5)].entries()) {
    write(cfg.docsRoot, 'shared/' + i + '.md', '# 검수\n## 정산 승인\n' + sep + '검수는 영수증을 확인하고 2일 뒤 완료한다.');
  }
  const query = '영수증 검수', question = '정산 승인 후 영수증 검수는 2일 뒤 끝나나요?';
  const run = spawnSync(process.execPath, [cli, cfg.root, '--scope','shared','--query',query,'--proof','--answer',
    '--question',question,'--must','정산 승인','--must','영수증'],{encoding:'utf8',env:{...process.env,CODEX_THREAD_ID:session}});
  assert.equal(run.status, 0, run.stderr);
  const r = JSON.parse(run.stdout);
  assert.deepEqual(r.hits, ['shared/0.md']);
  assert.deepEqual(r.sources.map(v => v[1]).sort(), [2, 3]);
  assert.deepEqual(latestTrail(cfg).items.map(r => r.line).sort(), [2, 3]);
});

test('같은 재검색어·경로라도 최초 조건을 섞지 않고 미충족 원문은 반환하지 않는다', () => {
  const cfg = project(), session = 'kept';
  write(cfg.docsRoot, 'shared/p.md', '# 지급\n## 청구서\n지급 대기 시간은 3일이다.');
  write(cfg.docsRoot, 'shared/q.md', '# 지급\n## 원장\n지급 대기 시간은 30일이다.');
  const call = items => {
    resetTrail(cfg, session);
    return spawnSync(process.execPath, [cli, cfg.root, '--scope', 'shared', '--review'], {
      encoding: 'utf8', input: JSON.stringify(items), env: { ...process.env, CODEX_THREAD_ID: session } });
  };
  const original = { query: '3일', question: '지급 대기 시간은?', must: ['청구서'] };
  const a = { id: 1, query: '지급 대기', original };
  const r = call([a, { ...a, id: 2, original: { ...original, query: '30일', must: ['원장'] } },
    { id: 3, open: 'shared/q.md', original }, { id: 4, open: 'shared/p.md', line: 3, original },
    { ...a, id: 5 }, { ...a, id: 6, original: { ...original, must: ['미지정'] } }]);
  assert.equal(r.status, 0, r.stderr);
  const items = JSON.parse(r.stdout).items;
  assert.equal(items[0].path, 'shared/p.md');
  assert.equal(items[1].path, 'shared/q.md');
  assert.equal(items[2].empty, true);
  assert.deepEqual(items[3].rows.map(v => v[0]).sort(), [2, 3]);
  assert.equal(items[4].sameAs, 1);
  assert.equal(items[5].empty, true);
  assert.equal(latestTrail(cfg).items.length, 6);
  const plain = { id: 7, open: 'shared/q.md', line: 2 };
  const withQuestion = { ...plain, original: { query: '지급', question: '어디에서 지급하나요?' } };
  assert.deepEqual(JSON.parse(call([withQuestion]).stdout), JSON.parse(call([plain]).stdout));
  for (const bad of [null, {}, { ...original, must: '문구' }, { ...original, scope: 'private' }]) {
    assert.equal(call([{ ...a, original: bad }]).status, 2);
  }
});

test('질문의 앞 절은 감점만 하고 직접 요구한 수치와 인용, must는 보존한다', () => {
  const engine = createSearch();
  const docs = ['메일 도착은 초록이다.', '오류 42건 발생. 메일 도착은 초록이다.']
    .map((text, i) => ({ path: 'shared/' + i + '.md', title: '수신', text: '# 수신\n' + text, fm: {} }));
  const search = (question, must) => engine.search(docs, { query: '메일 도착', question, must,
    proof: true, answer: true, related: 0 }).hits.map(h => h.path);
  assert.deepEqual(search('42건을 놓친 사례에서 메일 도착은 어떤 색인가요?'), ['shared/1.md', 'shared/0.md']);
  assert.deepEqual(search('42건을 놓친 사례에서 메일 도착은 어떤 색인가요?', ['오류']), ['shared/1.md']);
  assert.deepEqual(search('"42건"을 놓친 사례에서 메일 도착은 어떤 색인가요?'), ['shared/1.md']);
  assert.deepEqual(search('메일 도착 오류가 42건인가요?'), ['shared/1.md']);
  assert.deepEqual(search('42건을 처리할 때 메일 도착은 어떤 색인가요?'), ['shared/1.md']);
  assert.deepEqual(search('감지하지 못한 사례에서 메일 도착은 어떤 색인가요?').sort(), ['shared/0.md', 'shared/1.md']);
  assert.deepEqual(search('감지하지 못한 사례에서 메일 도착은 왜 금지했나요?'), []);
});

test('제목과 목록에서 실제 하위 행만 상속하고 비목표 표지 자체는 답으로 쓰지 않는다', () => {
  const engine = createSearch();
  const query = '송장 출력', question = '송장 출력에서 무엇을 하지 않기로 했어?';
  const search = text => engine.search([{ path: 'shared/a.md', title: '청구', text: '# 청구\n' + text, fm: {} }],
    { query, question, proof: true, answer: true, related: 0 });
  for (const body of ['## 비목표\n- 송장 출력 자동화', '- 비목표\n  - 송장 출력 자동화',
    '1. 비목표\n   1. 송장 출력 자동화']) {
    assert.deepEqual(search(body).sources.map(s => s[1]), [3, 2]);
  }
  for (const body of ['- 비목표\n- 송장 출력 자동화', '- 비목표\n  - 삭제\n- 목표\n  - 송장 출력 자동화',
    '## 비목표\n## 목표\n- 송장 출력 자동화', '## 비목표\n~~~\n~~~\n- 송장 출력 자동화',
    '## 비목표\n- 송장 출력 허용']) assert.deepEqual(search(body).hits, [], body);
});

test('실제 부모와 하위 행을 재검색에도 쓰고 빠진 검색어가 있어도 필수 조건은 남긴다', () => {
  const engine = createSearch();
  const original = { query: '원장 비교', question: '원장 비교는 2일 뒤 시작하나?', must: ['장애 접수'] };
  const lines = ['# 안내', '- 장애 접수 업무', '  - 원장 비교는 2일 뒤 시작한다.'];
  assert.deepEqual(engine.reviewRows(lines, original, 3).map(r => r[1]), [3, 2]);
  assert.deepEqual(engine.reviewRows(lines.map(l => l.trim()), original, 3), []);
  const doc = { path: 'shared/a.md', title: '결제', text: '# 결제\n청구 금액을 대조한다.', fm: {} };
  const req = { query: '청구 금액 불명', question: '청구 금액은?', proof: true, answer: true, related: 0 };
  assert.deepEqual(engine.search([doc], req).sources.map(r => r[1]), [2]);
  assert.equal(engine.search([doc], { ...req, must: ['송장'] }).total, 0);
});

test('혼합된 제목에서는 실제 목록을 따르고 표에서는 머리글만 보충한다', () => {
  const engine = createSearch();
  const search = (text, query, question, must) => {
    const result = engine.search([{
      path: 'shared/a.md', fm: {}, title: '업무', text: '# 업무\n' + text,
    }], { query, question, proof: true, answer: true, related: 0, must });
    return [...result.sources, ...(result.context || [])].map(row => row[1]);
  };
  const policy = '## 목표와 비목표\n- 목표\n  - 고객 가입 방식의 불편을 없앤다\n- 비목표\n  - 고객 가입 환불 절차를 바꾸기';
  assert.deepEqual(search(policy, '고객 가입 비목표', '고객 가입에서 어떤 절차를 바꾸지 않기로 했어?'), [6, 5]);
  const table = '| 항목 | 값 |\n| --- | --- |\n| 보관 | 연말 |\n| 결제 | 계좌 |';
  assert.deepEqual(search(table, '결제', '결제는 어떤 수단을 사용하나요?'), [5, 2]);
  assert.deepEqual(search(table, '결제', '결제는 어떤 수단을 사용하나요?', ['연말', '결제']), []);
  assert.deepEqual(search('## 대응\n- 장애 공지\n  - 관리자 연락처를 먼저 찾는다.', '관리자 연락처', '관리자 연락처를 어떻게 처리해?'), [4, 3]);
});

test('표에서 행 이름과 열을 맞추고 같은 문서의 직접 근거와 상위 문맥을 구분한다', async () => {
  const cfg = project(), session = 'table-source';
  const text = ['# 저장소', '## 정산', '| 구분 | 출력 | 보관 기간 |', '| --- | --- | --- |',
    '| 원장 A | 원장 B로 복사 | 일주일 |', '| 원장 B | 이전 \\| 이후 | 한 달 |'];
  write(cfg.docsRoot, 'shared/list.md', text.join('\n'));
  const query = '원장 보관', question = '원장 B의 보관 기간은 얼마야?';
  const r = (await searchWorkspace(cfg, { query, question, answer: true, proof: true, related: 0 })).result;
  assert.deepEqual(r.sources, [[1, 6, text[5]]]);
  assert.deepEqual(r.context, [[1, 3, text[2]]]);
  const call = spawnSync(process.execPath, [cli,cfg.root,'--query',query,'--proof','--question',question,'--answer'],
    { encoding: 'utf8', env: { ...process.env, CODEX_THREAD_ID: session } });
  assert.equal(call.status, 0, call.stderr);
  assert.deepEqual(JSON.parse(call.stdout).context, r.context);
  assert.deepEqual(latestTrail(cfg).items.map(x => x.line).sort(), [3, 6]);
  const engine = createSearch();
  const check = (body, q) => engine.search([{ path: 'shared/a.md', title: '승인', fm: {}, text: body }],
    { query: '결제', question: q, proof: true, answer: true, related: 0 });
  const rows = ['# 승인', '| 대상 | 담당자 |', '| --- | --- |', '| 결제 | 경리 |',
    '| 대상 | 연락처 |', '| --- | --- |', '| 결제 | 내선 |'];
  const chosen = check(rows.join('\n'), '결제 연락처는?');
  assert.equal(chosen.sources[0][1], 7);
  assert.equal(chosen.context[0][1], 5);
  const fenced = check('~~~\n' + rows.join('\n') + '\n~~~\n결제 접수', '결제 연락처는?');
  assert.equal(fenced.sources[0][1], 10);
  assert.equal(fenced.context, undefined);
});

test('상위 목록에 검색어가 모여도 답이 있는 하위 행을 근거로 남긴다', () => {
  const doc = { path: 'shared/p.md', title: '업무', fm: {},
    text: '# 업무\n- 정산 내역 확인\n  - 담당자는 회계 부서에서 지정' };
  const r = createSearch().search([doc], { query: '정산 내역 확인',
    question: '정산 내역 확인은 어느 부서가 해?', answer: true, proof: true, related: 0 });
  assert.deepEqual(r.sources, [[1, 3, '- 담당자는 회계 부서에서 지정']]);
  assert.deepEqual(r.context, [[1, 2, '- 정산 내역 확인']]);
});

test('답변용 첫 행은 후반 조건과 문자를 보존하고 과도하게 긴 행만 잘림을 표시한다', () => {
  const engine = createSearch();
  const answer = text => engine.search([{ path: 'shared/payment.md', title: '정산', text, fm: {} }],
    { query: '원장', question: '원장의 확인 절차는?', proof: true, related: 0, answer: true }).sources[0];
  const row = '- 원장 확인 ' + '😀'.repeat(220) + ' 회계 책임자가 승인한다.';
  assert.deepEqual(answer('# 정산\n' + row), [1, 2, row]);
  const cut = answer('# 정산\n' + row + '😀'.repeat(1200));
  assert.equal(cut[3], true);
  assert.equal(Array.from(cut[2]).length, 1024);
  assert.ok(cut[2].isWellFormed());
});

test('원문 재확인에서 최초 질문의 누락 단서를 먼 행까지 찾고 주석과 코드 예시를 건너뛴다', () => {
  const cfg = project(), doc = 'shared/payment.md', session = 'scan-line';
  const lines = ['# 원장', '원장 정산 절차', '<!-- 원장 정산 담당 부서 -->', '~~~', '원장 정산 담당 부서', '~~~',
    '중간 설명', '## 담당', '정산 담당 부서는 회계팀이다.'];
  write(cfg.docsRoot, doc, lines.join('\n'));
  const original = { query: '원장 정산', question: '원장 정산 담당 부서는 어디야?' };
  const known = [[doc, 2, lines[1]]];
  const items = [{ id: 1, open: doc, line: 2, original, known }, { id: 2, query: '정산 담당', original, known }];
  const call = spawnSync(process.execPath, [cli, cfg.root, '--scope', 'shared', '--review'], {
    input: JSON.stringify(items), encoding: 'utf8', env: { ...process.env, CODEX_THREAD_ID: session } });
  assert.equal(call.status, 0, call.stderr);
  const result = JSON.parse(call.stdout);
  assert.deepEqual(result.items[0].known, [2]);
  for (const item of result.items) assert.deepEqual(item.rows, [[9, lines[8]]]);
  assert.match(result.citation, /한계/);
  assert.ok(latestTrail(cfg).items.some(r => r.line === 9));
});

test('이미 확인한 필수 조건은 다른 절의 비슷한 숫자로 대체하지 않는다', () => {
  const lines = ['# 지급', '지급 대기 3일', '## 참고', '지급 대기 30일', '## 별도', '지급 신청 후 3일 대기'];
  const original = { query: '지급', question: '지급 대기가 3일인 경우는?', must: ['지급'] };
  const rows = createSearch().reviewRows(lines, original, 2, [['shared/p.md', 2, lines[1]]]);
  assert.equal(rows[0][1], 6);
  assert.ok(rows.every(r => r[1] !== 4));
});

test('재확인은 온전히 전달한 동일 본문만 생략하고 변경·잘림·다른 경로는 보낸다', () => {
  const cfg = project(), session = 'known-review';
  const doc = 'shared/p.md', body = '거래 금액을 확인한다.';
  write(cfg.docsRoot, doc, '# 거래\n' + body + '\n회계 부서에 보낸다.');
  const call = items => {
    resetTrail(cfg, session);
    return spawnSync(process.execPath, [cli, cfg.root, '--scope', 'shared', '--review'], {
      input: JSON.stringify(items), encoding: 'utf8', env: { ...process.env, CODEX_THREAD_ID: session } });
  };
  const item = { id: 1, open: doc, line: 2, known: [[doc, 2, body]] };
  const first = JSON.parse(call([item]).stdout).items[0];
  assert.deepEqual(first.known, [2]);
  assert.deepEqual(first.rows.map(r => r[0]), [1, 3]);
  assert.deepEqual(latestTrail(cfg).items.map(r => r.line).sort(), [1, 3]);
  const second = JSON.parse(call([item, { ...item, id: 2, known: [['shared/q.md', 2, body]] }]).stdout);
  assert.ok(second.items[1].rows.some(r => r[1] === body));
  const guarded = { id: 3, query: '거래 금액', original: { query: '거래', question: '거래 금액 확인', must: ['금액'] }, known: item.known };
  assert.deepEqual(JSON.parse(call([guarded]).stdout).items[0].known, [2]);
  write(cfg.docsRoot, doc, '# 거래\n' + body + ' 변경됨');
  assert.ok(JSON.parse(call([item]).stdout).items[0].rows.some(r => r[1].endsWith('변경됨')));
  write(cfg.docsRoot, doc, '# 거래\n' + '가'.repeat(150));
  assert.equal(JSON.parse(call([{ ...item, known: [[doc, 2, '가'.repeat(136)]] }]).stdout).items[0].truncated, true);
  for (const known of [null, [1], [[doc,0,body]], Array(9).fill([doc,2,body])]) {
    assert.equal(call([{ ...item, known }]).status, 2);
  }
});

test('흔한 질문 단서가 많아도 보충용 본문은 32개까지만 확인하고 드문 단서를 먼저 본다', () => {
  const engine = createSearch(), index = new Map(), opened = new Set();
  const docs = Array.from({ length: 100 }, (_, i) => {
    const text = '# 공지\n지급 승인을 확인한다.' + (i === 99 ? ' 원장 대조와 잔액 인증이 필요하다.' : '');
    const doc = { path: 'shared/' + i + '.md', title: '공지', fm: {}, hash: String(i), text };
    engine.indexDocument(index, i, doc);
    return { ...doc, get text() { opened.add(i); return text; } };
  });
  const select = query => [...(engine.candidates(index, { query }) ?? docs.keys())].map(i => docs[i]);
  select.estimate = word => engine.estimate(index, word);
  const req = { query: '지급 회수불명', question: '지급 승인 후 원장 대조와 잔액 인증은 언제 하나요?',
    answer: true, scope: 'shared', proof: true, compact: true, related: 0 };
  const result = engine.search(docs, req, undefined, select);
  assert.equal(result.hits[0].path, 'shared/99.md');
  assert.ok(opened.size <= 32);
});

test('답변용 CLI는 경로와 행만 묶어 보내며 자동 복구용 원문과 페이지 위치를 기록한다', () => {
  const cfg = project(), session = 'answer-test';
  for (const name of ['a', 'b']) write(cfg.docsRoot, 'shared/' + name + '.md', '# 순서\n대금 지급 전에 영수증을 확인한다.');
  const invoke = (...args) => {
    resetTrail(cfg, session);
    return spawnSync(process.execPath, [cli, cfg.root, '--scope', 'shared', '--query', '대금 보류', '--proof', '--answer', ...args],
      { encoding: 'utf8', env: { ...process.env, CODEX_THREAD_ID: session } });
  };
  const q = ['--question', '대금 지급 전에 영수증을 확인하나요?'];
  const p = invoke(...q, '--limit', '1');
  assert.equal(p.status, 0, p.stderr);
  const r = JSON.parse(p.stdout);
  assert.equal(r.nextOffset, 1);
  assert.ok(r.revision);
  assert.deepEqual(r.hits, ['shared/a.md']);
  assert.deepEqual(r.sources, [[1, 2, '대금 지급 전에 영수증을 확인한다.']]);
  const trail = latestTrail(cfg);
  assert.deepEqual(trail.matches, r.hits);
  assert.deepEqual(trail.items.map(x => [x.path, x.line]), [[r.hits[0], 2]]);
  assert.deepEqual(Object.keys(JSON.parse(invoke(...q).stdout)), ['hits', 'sources']);
  for (const args of [[], [...q, '--match', 'all'], [...q, '--related', '2'], [...q, '--rank', 'bm25']]) {
    assert.equal(invoke(...args).status, 2);
  }
});

test('질문에만 있는 단서로 원문을 고르되 후보·검색 범위와 뷰어용 번호를 유지한다', () => {
  const cfg = fixture(), session = 'question-test';
  const writeOne = (name, line) => write(cfg.docsRoot, name, '# 정산 내역\n정산 내역을 검사한다.\n' + line);
  writeOne('shared/a.md', '11단계에 청구 계정을 만든다.');
  writeOne('shared/b.md', '결과를 보관한다.');
  writeOne('shared/c.md', '1단계에 청구 계정을 삭제한다.');
  writeOne('shared/d.md', '고객 동의를 확인한다.');
  writeOne('shared/e.md', '~~~\n1단계 청구 계정 삭제\n~~~');
  writeOne('shared/f.md', '1단계 정산 내역 청구 계정 삭제');
  writeOne('private/a.md', '1단계 정산 내역 청구 계정 삭제');
  const invoke = (...args) => {
    resetTrail(cfg, session);
    return spawnSync(process.execPath, [cli, cfg.root, '--scope', 'shared', '--query', '정산 내역', ...args], {
      encoding: 'utf8', env: { ...process.env, CODEX_THREAD_ID: session },
    });
  };
  function get(...args) {
    const p = invoke('--proof', ...args);
    assert.equal(p.status, 0, p.stderr);
    return JSON.parse(p.stdout);
  }
  const first = get();
  const answer = get('--question', '1단계에 청구 계정을 삭제하나요?');
  assert.deepEqual(answer.hits.map(r => r.slice(0, 4)), first.hits.map(r => r.slice(0, 4)));
  assert.equal(answer.revision, first.revision);
  assert.equal(answer.nextOffset, first.nextOffset);
  assert.deepEqual(answer.sources[0], [3, 3, '1단계에 청구 계정을 삭제한다.']);
  assert.equal(answer.hits[2][4], 3);
  assert.equal(answer.hits[2][5], null);
  assert.deepEqual(answer.sources.slice(1), first.sources);
  assert.ok(answer.sources.length <= 3);
  assert.ok(!JSON.stringify(answer).includes('private/'));
  const trail = latestTrail(cfg);
  assert.deepEqual(trail.matches, first.hits.map(h => h[0]));
  assert.deepEqual(trail.items.map(r => r.path).sort(), answer.sources.map(([n]) => first.hits[n - 1][0]).sort());
  assert.deepEqual(get('--question', '1단계').sources[0].slice(0, 2), [3, 3]);
  const same = get('--question', '11단계에서 무엇을 만드나요?');
  assert.deepEqual(same.sources.slice(1), first.sources);
  assert.deepEqual(same.sources[0].slice(0, 2), [1, 3]);
  assert.equal(same.hits[0][4], 3);
  const lines = latestTrail(cfg).items.filter(r => r.path === 'shared/a.md').map(r => r.line);
  assert.deepEqual(lines.sort(), [first.sources[0][1], 3].sort());
  assert.deepEqual(get('--question', '정산 내역'), first);
  assert.deepEqual(get('--question', '모르는주제'), first);
  assert.deepEqual(get('--question', '청구', '--match', 'phrase'), get('--match', 'phrase'));
  assert.deepEqual(get('--question', '청구', '--match', 'all'), get('--match', 'all'));
  assert.equal(invoke('--question', '청구').status, 2);
  assert.equal(invoke('--proof', '--question', '  ').status, 2);
  assert.equal(invoke('--proof', '--question', '가'.repeat(513)).status, 2);
});

test('질문의 단서는 검색되지 않은 문서를 추가하지 않고 현재 쪽의 긴 행에서도 근거를 보존한다', async () => {
  const cfg = fixture();
  const raw = '원장 ' + '🌳'.repeat(150) + '특별승인' + '후'.repeat(150);
  write(cfg.docsRoot, 'shared/a.md', '# 원장\n원장 발행');
  write(cfg.docsRoot, 'shared/b.md', '# 원장\n원장 발행\n' + raw);
  write(cfg.docsRoot, 'shared/z.md', '# 특별승인');
  const find = async args => (await searchWorkspace(cfg, { query: '원장', limit: 1, proof: true,
    scope: 'shared', question: '특별승인은 언제?', ...args })).result;
  const a = await find();
  const b = await find({ offset: 1, revision: a.revision });
  assert.equal(a.total, 2);
  assert.equal(b.hits[0].path, 'shared/b.md');
  const [number, line, part, cut] = b.sources[0];
  assert.deepEqual([number, line, cut], [1, 3, true]);
  assert.ok(raw.includes(part) && part.includes('특별승인') && part.isWellFormed());
  assert.equal(Array.from(part).length, 96);
  assert.deepEqual(b.sources.slice(1), (await find({ offset: 1, question: undefined })).sources);
  assert.deepEqual((await find({ query: '무관한표현' })).sources, []);
});

test('첫 검색 원문은 강한 한 건과 경합하는 두 건을 구별하고 웹뷰에 전달한 행만 남긴다', () => {
  const cfg = fixture(), session = 'first-proof';
  const find = (query, ...args) => {
    resetTrail(cfg, session);
    return spawnSync(process.execPath, [cli, cfg.root, '--scope', 'shared', '--query', query, '--proof', ...args], {
      encoding: 'utf8', env: { ...process.env, CODEX_THREAD_ID: session },
    });
  };
  const doc = 'shared/decisions/one.md';
  const main = JSON.parse(find('그래프').stdout);
  assert.deepEqual(main.sources, [[1, 6, '# 그래프 성능은 어떻게']]);
  assert.equal(main.hits[0][5], null);
  assert.equal(main.related, undefined);
  assert.deepEqual(latestTrail(cfg).matches, main.hits.map(h => h[0]));
  assert.deepEqual(latestTrail(cfg).items.map(r => r.path), [doc]);
  const fallback = JSON.parse(find('one.md').stdout);
  assert.deepEqual(fallback.sources, [[1, 8, '본문']]);
  const empty = JSON.parse(find('자물쇠').stdout);
  assert.deepEqual(empty.sources, []);
  assert.deepEqual(latestTrail(cfg).items, []);
  for (const flag of ['--brief', '--lean', '--compact', '--review']) assert.equal(find('본문', flag).status, 2);
  assert.equal(find('', '--type', 'decision').status, 2);

  const raw = '😀'.repeat(150) + '검증문장' + '끝'.repeat(180);
  for (const x of ['a', 'b', 'c']) write(cfg.docsRoot, 'shared/' + x + '.md', '# 제목\n' + raw);
  const matched = JSON.parse(find('검증문장', '--match', 'phrase').stdout);
  assert.equal(matched.hits.length, 3);
  assert.equal(matched.sources.length, 2);
  for (const [index, line, text, cut] of matched.sources) {
    assert.equal(line, 2);
    assert.ok(cut && raw.includes(text) && text.includes('검증문장'));
    assert.equal(Array.from(text).length, index === 1 ? 96 : 72);
    assert.ok(text.isWellFormed());
  }
  assert.equal(latestTrail(cfg).items.length, 2);
  assert.ok(matched.hits[2][5].includes('검증문장'));
  const page = JSON.parse(find('검증문장', '--match', 'phrase', '--offset', '2', '--revision', matched.revision).stdout);
  assert.deepEqual(page.sources, [matched.sources[0]]);
  assert.deepEqual(latestTrail(cfg).items.map(r => r.path), [matched.hits[2][0]]);
  assert.deepEqual(JSON.parse(find('검증문장', '--folder', 'shared/decisions').stdout).sources, []);
  write(cfg.docsRoot, doc, '# 바뀜\n검증문장');
  assert.equal(find('검증문장', '--revision', matched.revision).status, 2);
  assert.deepEqual(latestTrail(cfg).items, []);
});

test('근거 재확인은 원문과 후보를 구분하고 중복을 줄이며 검색 범위를 지킨다', () => {
  const cfg = fixture(), session = 'review-test';
  resetTrail(cfg, session);
  const call = items => spawnSync(process.execPath, [cli, cfg.root, '--scope', 'shared', '--review'], {
    input: JSON.stringify(items), encoding: 'utf8', env: { ...process.env, CODEX_THREAD_ID: session },
  });
  const doc = 'shared/decisions/one.md';
  const r = call([{ id: 1, query: '그래프' }, { id: 2, query: '그래프' }, { id: 3, open: doc, line: 8 }]);
  assert.equal(r.status, 0, r.stderr);
  const [a, b, c] = JSON.parse(r.stdout).items;
  assert.equal(a.path, doc);
  assert.equal(b.sameAs, 1);
  assert.equal(a.others[0][0], 'shared/decisions-old/a.markdown');
  assert.ok(c.rows.some(([n, text]) => n === 8 && text === '본문'));
  assert.ok(latestTrail(cfg).items.every(e => e.path === doc));
  assert.equal(latestTrail(cfg).matches.length, 2);
  assert.equal(JSON.parse(call([{ id: 1, query: '자물쇠' }]).stdout).items[0].empty, true);
  for (const open of ['private/b.md', '../README.md', 'shared/../private/b.md', 'shared/lost.md']) {
    assert.equal(call([{ id: 1, open }]).status, 2);
  }
  for (const input of [[], Array(7).fill({ id: 1, query: '그래프' }), [{ id: 1, open: doc, line: 99 }],
    [{ id: 1, query: 'x', open: doc }], [{ id: 1, query: 'x', scope: 'private' }]]) {
    assert.equal(call(input).status, 2);
  }
  write(cfg.docsRoot, 'shared/long.md', '# 제목\n' + '😀'.repeat(200));
  const item = JSON.parse(call([{ id: 1, open: 'shared/long.md' }]).stdout).items[0];
  assert.equal(item.truncated, true);
  assert.deepEqual(item.rows, [[2, '😀'.repeat(180)]]);
});

test('재확인 묶음은 요청 크기와 조건을 검사하고 실패한 요청을 읽음으로 남기지 않는다', () => {
  const cfg = fixture(), session = 'review-bounds';
  resetTrail(cfg, session);
  const invoke = (input, ...args) => spawnSync(process.execPath, [cli, cfg.root, '--scope', 'shared', '--review', ...args], {
    input, encoding: 'utf8', env: { ...process.env, CODEX_THREAD_ID: session },
  });
  const open = 'shared/decisions/one.md';
  const request = JSON.stringify([{ id: 1, open }, { id: 2, open, line: 8 }]);
  for (const args of [['--type', 'decision'], ['--query', '그래프'], ['--open', open], ['--match', 'all']]) {
    assert.equal(invoke(request, ...args).status, 2);
  }
  for (const input of ['{', ' '.repeat(16384) + request,
    JSON.stringify([{ id: 1, open }, { id: 2, open: 'private/b.md' }])]) {
    const result = invoke(input);
    assert.equal(result.status, 2);
    assert.equal(result.stdout, '');
  }
  assert.deepEqual(latestTrail(cfg).items, []);
  const result = invoke('\uFEFF' + request);
  assert.equal(result.status, 0, result.stderr);
  const [first, second] = JSON.parse(result.stdout).items;
  assert.equal(first.line, 8);
  assert.deepEqual(second, { id: 2, sameAs: 1 });
  assert.equal(latestTrail(cfg).items.length, 1);
});

test('간략 검색·본문 열기·규칙 확인은 웹뷰에서 구분하고 후보나 실패를 읽음으로 세지 않음', () => {
  const cfg = fixture(), session = 'search-ui';
  resetTrail(cfg, session);
  const invoke = (script, ...args) => spawnSync(process.execPath, [script, cfg.root, ...args], {
    encoding: 'utf8', env: { ...process.env, CODEX_THREAD_ID: session },
  });
  const search = (...args) => invoke(cli, '--scope', 'shared', ...args);
  const result = JSON.parse(search('--query', '그래프', '--compact').stdout);
  const trail = () => latestTrail(cfg);
  assert.deepEqual(trail().items, []);
  assert.deepEqual(trail().matches, result.hits.map(h => h.path));
  const brief = JSON.parse(search('--query', '그래프', '--brief').stdout);
  assert.deepEqual(trail().matches, brief.hits.map(row => row[0]));
  assert.deepEqual(trail().items, []);
  assert.equal(search('--query', '그래프', '--brief', '--lean').status, 2);
  for (const p of ['private/b.md', '../README.md', 'shared/lost.md', 'shared/../../private/b.md']) {
    assert.equal(search('--open', p).status, 2);
  }
  const target = 'shared/decisions/one.md';
  assert.equal(search('--open', target, '--line', '9999').status, 2);
  assert.deepEqual(trail().items, []);
  const doc = JSON.parse(search('--open', target, '--line', '8', '--brief').stdout);
  assert.equal(doc.path, target);
  assert.match(doc.text, /본문/);
  assert.deepEqual(trail().items.map(e => [e.source, e.path, e.line]), [['search', target, 8]]);
  assert.deepEqual(entriesFromHook(cfg, { tool_name: 'Bash', tool_input: {
    command: 'node scripts/search.mjs . --open ' + target + ' --line 8',
  } }), []);
  const rule = 'shared/conventions/common.md';
  write(cfg.docsRoot, rule, '---\ntype: convention\nstatus: 사용 중\n---\n# 규칙');
  const context = fileURLToPath(new URL('../scripts/context.mjs', import.meta.url));
  invoke(context, 'policy', '--scope', 'shared', '--target', 'foo.js');
  assert.deepEqual(trail().items.map(e => [e.source, e.path]), [['search', target], ['policy', rule]]);
  search('--query', '결과가없는검색어');
  assert.deepEqual(trail().matches, []);
  assert.equal(trail().items.length, 2);
  resetTrail(cfg, session);
  assert.deepEqual(trail().items, []);
  assert.equal(trail().matches, undefined);
});
