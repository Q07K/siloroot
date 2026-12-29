// node test/search-service-integration.mjs <설치본> <새 시험 경로>
// 시험용 뷰어와 색인 서비스만 열고 종료한다. 실제 CLI가 쓴 흔적을 뷰어에서 읽는다.
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { fork, spawn, execFile } from 'node:child_process';
import { once } from 'node:events';
import { promisify } from 'node:util';
import { pathToFileURL } from 'node:url';
import assert from 'node:assert/strict';
import { make } from './fixtures/search-experiments.mjs';

const [plugin, folder] = process.argv.slice(2);
if (!plugin || !folder) throw Error('설치본과 새 경로를 지정하세요.');
const entry = name => path.resolve(plugin, name);
const root = path.resolve(folder);
const { writeConfig } = await import(pathToFileURL(entry('lib/config.mjs')));
fs.mkdirSync(root);
writeConfig(root, { layout: 'wrapped', mode: 'project', schema: 4, port: 4180 });
const docs = path.join(root, '.siloroot', 'shared');
fs.mkdirSync(docs);
for (const id of [99992,99993,99994,99995,999923]) fs.writeFileSync(path.join(docs,id+'.md'), make(id));

const query = 'model24998', expected = 'shared/99995.md';
const api = { query, folder: 'shared', types: [], statuses: [], tags: [], offset: 0, match: 'auto', rank: 'field' };
const cli = async (...args) => {
  const r = await promisify(execFile)(process.execPath, [entry('scripts/search.mjs'),root,'--scope','shared',...args], {
    windowsHide: true, timeout: 60000, env: { ...process.env, CODEX_THREAD_ID:'search-integration', CLAUDE_SESSION_ID:'' }
  });
  return JSON.parse(r.stdout);
};
const server = net.createServer();
server.listen(0,'127.0.0.1');
await once(server,'listening');
const port = server.address().port;
await new Promise(resolve => server.close(resolve));
const origin = 'http://127.0.0.1:' + port;
const host = fork(entry('scripts/search-host.mjs'),[root],{ silent:true,windowsHide:true });
const viewer = spawn(process.execPath,[entry('viewer/serve.mjs'),root,'--port',String(port)],
  { stdio:['ignore','pipe','inherit'], windowsHide:true });
function post(data,from=origin) {
  return fetch(origin+'/api/search',{method:'POST',headers:{origin:from,'content-type':'application/json'},body:JSON.stringify(data)});
}
try {
  const signal = AbortSignal.timeout(60000);
  await Promise.all([once(viewer.stdout,'data',{signal}), once(host,'message',{signal})]);
  assert.equal((await post(api,'https://example.invalid')).status,403);
  const response = await post(api);
  assert.equal(response.status, 200);
  const view = await response.json();
  const ai = await cli('--query',query,'--stats','--limit','30');
  assert.equal(ai.stats.resident,true);
  assert.equal(ai.stats.scanned,0);
  delete ai.stats;
  assert.deepEqual(view,ai);
  const proof = await cli('--query',query,'--proof','--answer','--question',
    'model24998의 폐기된 안을 제외한 최종 채택 실험의 seed와 기준값을 찾아 줘.');
  assert.deepEqual(proof.hits,[expected]);
  assert.deepEqual(proof.sources.map(row=>row[1]),[8,10]);
  await cli('--open',expected,'--line','10');
  const trail = await (await fetch(origin+'/trail')).json();
  assert.equal(trail.session,'search-integration');
  for (const line of [8,10]) assert.ok(trail.items.some(x=>x.kind==='read' && x.path===expected && x.line===line));
  fs.appendFileSync(path.join(docs,'99995.md'),'\n새로운확인단서\n');
  const updated = await (await post({...api, query:'새로운확인단서'})).json();
  assert.equal(updated.hits[0].path,expected);
  assert.notEqual(updated.revision,view.revision);
  const ended = once(host,'exit');
  host.kill();
  await ended;
  const recovered = await cli('--query','새로운확인단서','--stats');
  assert.equal(recovered.stats.recovered,true);
  assert.equal(recovered.hits[0].path,expected);
  const after = await (await post({...api,query:'새로운확인단서'})).json();
  assert.equal(after.revision,updated.revision);
  console.log(JSON.stringify({same:true,trail:trail.items,proof:proof.sources,updated:updated.revision,recovered:recovered.stats}));
} finally {
  if (!host.killed) host.kill();
  viewer.kill();
}
