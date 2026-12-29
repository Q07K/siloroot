import assert from 'node:assert/strict';
import test from 'node:test';
import path from 'node:path';
import fs from 'node:fs';
import { EventEmitter, once } from 'node:events';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { makeProject, write } from './fixtures.mjs';
import { make } from './fixtures/search-experiments.mjs';
import { loadConfig, writeConfig } from '../lib/config.mjs';
import { createResidentSearch, searchWorkspace } from '../lib/search-index.mjs';
import { createSearch } from '../lib/search.mjs';
import { serveSearch, sharedSearch } from '../lib/search-service.mjs';

const cli = fileURLToPath(new URL('../scripts/search.mjs', import.meta.url));
const request = { query: 'model24998', proof: true, answer: true, compact: true,
  question: 'model24998의 폐기된 안을 제외한 최종 채택 실험의 seed와 기준값을 찾아 줘.', scope: 'shared', related: 0 };
function project() {
  const root = makeProject();
  writeConfig(root, { layout:'wrapped', mode:'project', schema:4, port:4180 });
  return loadConfig(root);
}
function fixture() {
  const cfg = project();
  for (const id of [99992,99993,99994,99995,999923]) write(cfg.docsRoot, 'shared/' + id + '.md', make(id));
  write(cfg.docsRoot, 'private/other.md', make(99995));
  return cfg;
}

test('상태 제외와 본문 부정, 식별자 경계와 두 근거 행', async () => {
  const cfg = fixture();
  const { result } = await searchWorkspace(cfg, request);
  assert.deepEqual(result.hits.map(h => h.path), ['shared/99995.md']);
  assert.deepEqual(result.sources.map(s => s[1]), [8,10]);
  for (const part of ['폐기된 안을 제외한 ', '', '확정된 ']) {
    const question = request.question.replace('폐기된 안을 제외한 ', part);
    const next = await searchWorkspace(cfg, { ...request, question });
    assert.equal(next.result.hits[0].path, 'shared/99995.md');
    assert.deepEqual(next.result.sources.filter(r => r[0] === 1).map(r => r[1]), [8,10]);
  }
  const finder = createSearch();
  for (const q of ['폐기 사유', '폐기 금지 규칙', '폐기된 안을 제외하지 말 것', '“폐기 문서 제외”라는 규칙']) {
    assert.equal(finder.documentIntent(q).excluded.size, 0);
  }
  assert.deepEqual([...finder.documentIntent('폐기·보류 문서를 제외한 기준').excluded], ['폐기','보류']);
  assert.equal((await searchWorkspace(cfg, { ...request, statuses:['폐기'] })).result.total, 0);
  const original = { question: request.question, query: request.query };
  const check = spawnSync(process.execPath, [cli, cfg.root, '--scope','shared','--review'], {
    encoding: 'utf8', input: JSON.stringify([{id:1,open:'shared/99992.md',line:8,original},
      {id:2,query:'실험',original}]), windowsHide:true });
  assert.equal(check.status, 0, check.stderr);
  const [archived, retried] = JSON.parse(check.stdout).items;
  assert.ok(archived.empty);
  assert.equal(retried.path, 'shared/99995.md');
});

test('상주 검색은 편집, 새 파일, 이름 변경, 삭제, 강제 갱신과 영역을 구분한다', async t => {
  const cfg = fixture();
  const host = createResidentSearch(cfg);
  t.after(() => host.close());
  const query = {query:'신규전용',scope:'shared'};
  const first = await host.search(query, {refresh:true});
  assert.equal(first.stats.saved, 1);
  assert.equal(first.stats.indexed, 5);
  assert.equal((await host.search(query)).stats.scanned, 0);
  const file = write(cfg.docsRoot,'shared/new.md','# 신규전용');
  const until = async (expected, req=query) => {
    for (let i=0;i<50;i++) {
      const r = await host.search(req);
      if (r.result.hits[0]?.path === expected) return r;
      await new Promise(resolve => setTimeout(resolve, 20));
    }
    assert.fail('변경 감지 실패 ' + expected);
  };
  const added = await until('shared/new.md');
  assert.equal(added.stats.read, 1);
  await assert.rejects(host.search({...query,revision:first.result.revision}), /첫 쪽/);
  fs.writeFileSync(file,'# 신규전용 수정');
  await until('shared/new.md',{...query,query:'수정'});
  fs.renameSync(file,file+'x.md');
  await until('shared/new.mdx.md');
  fs.unlinkSync(file+'x.md');
  await until(undefined);
  assert.equal((await host.search(request)).result.total, 1);
  assert.equal((await host.search({...request,scope:'workspace'})).result.total, 2);
});

test('감시 유실, 감시 시작 불가와 손상된 색인에서 원문으로 복구한다', async t => {
  const cfg = fixture();
  const watcher = new EventEmitter();
  watcher.unref = watcher.close = () => {};
  const host = createResidentSearch(cfg, { watch: () => watcher });
  t.after(() => host.close());
  await host.search(request);
  fs.writeFileSync(path.join(cfg.stateDir,'search-shared-private.json'), 'damaged');
  write(cfg.docsRoot,'shared/new.md','# 새규칙');
  watcher.emit('error', Error('감시 중단'));
  const query = { ...request, query:'새규칙', answer:false };
  const again = await host.search(query);
  assert.equal(again.result.hits[0].path, 'shared/new.md');
  assert.equal(again.stats.indexed, 6);
  const plain = createResidentSearch(cfg,{watch:()=>{throw Error('감시 없음');}});
  t.after(() => plain.close());
  assert.deepEqual((await plain.search(query)).result, again.result);
});

test('분할 색인은 수정·삭제 시 해당 조각만 저장하고 손상된 조각만 복구한다', async () => {
  const cfg = project();
  for (let i=0;i<2050;i++) write(cfg.docsRoot,'shared/g'+(i%8)+'/'+i+'.md','# 검증 '+i);
  const query = {query:'고유근거',scope:'shared',related:0};
  const cold = await searchWorkspace(cfg,query,{refresh:true});
  assert.ok(cold.stats.saved>1);
  assert.equal(cold.stats.indexed,2050);
  const f = write(cfg.docsRoot,'shared/g0/0.md','# 고유근거');
  const warm = await searchWorkspace(cfg,query);
  assert.equal(warm.stats.saved,1);
  assert.equal(warm.stats.read,1);
  assert.equal(warm.result.total,1);
  const part = fs.readdirSync(cfg.stateDir).find(n => /^search-shared-..-private/.test(n));
  fs.writeFileSync(path.join(cfg.stateDir,part),'broken');
  const repair = await searchWorkspace(cfg,query);
  assert.ok(repair.stats.indexed>0 && repair.stats.indexed<100);
  assert.deepEqual(repair.result,warm.result);
  fs.unlinkSync(f);
  const gone = await searchWorkspace(cfg,query);
  assert.equal(gone.result.total,0);
  assert.equal(gone.stats.saved,1);
});

test('로컬 서비스와 직접 검색의 근거, 페이지 판과 캐시 우회가 일치한다', async t => {
  const cfg = fixture();
  const service = serveSearch(cfg);
  t.after(service.stop);
  await once(service.server,'listening');
  const expected = await searchWorkspace(cfg,request,{cache:false});
  const response = await sharedSearch(cfg,request);
  assert.equal(response.stats.resident,true);
  assert.deepEqual(response.result,JSON.parse(JSON.stringify(expected.result)));
  assert.equal((await sharedSearch(cfg,request,{cache:false})).stats.resident,undefined);
  const again = await sharedSearch(cfg,request);
  assert.equal(again.stats.scanned,0);
});
