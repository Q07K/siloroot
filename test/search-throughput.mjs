// node test/search-throughput.mjs <설치본> <이미 생성한 disk 작업 공간>
// 같은 파일을 대상으로 매번 새 CLI를 실행한 뒤 상주 연결의 요청 시간을 따로 잰다.
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { spawnSync } from 'node:child_process';
import assert from 'node:assert/strict';
import { filename, stamp } from './fixtures/search-experiments.mjs';

const [plugin, root] = process.argv.slice(2);
const load = name => import(pathToFileURL(path.resolve(plugin, 'lib', name)));
const { loadConfig } = await load('config.mjs');
const { sharedSearch } = await load('search-service.mjs');
const cfg = loadConfig(root);
const key = 99995;
assert.ok(fs.existsSync(path.join(cfg.docsRoot, filename(key))));
function invoke(id) {
  const r = spawnSync(process.execPath, [path.resolve(plugin, 'scripts/search.mjs'),root,
    '--scope','shared','--query',stamp(id),'--related','0','--stats'], {
    encoding:'utf8', windowsHide:true, env:{ ...process.env, CODEX_THREAD_ID:'', CLAUDE_SESSION_ID:'' }
  });
  assert.equal(r.status,0,r.stderr);
  return JSON.parse(r.stdout);
}
async function measure(kind,id) {
  const start = performance.now();
  const result = kind === 'service'
    ? await sharedSearch(cfg,{query:stamp(id),scope:'shared',related:0})
    : invoke(id);
  const { stats } = result;
  const ms = +(performance.now() - start).toFixed(2);
  assert.equal((result.result || result).hits[0]?.path,filename(id));
  assert.ok(stats.resident);
  console.log(JSON.stringify({kind,id,ms,stats}));
}
await measure('start',key);
for (let i=0;i<40;i++) {
  for (const kind of (i%2 ? ['service','cli'] : ['cli','service'])) await measure(kind,key-i*181);
}
