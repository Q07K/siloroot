// node test/search-scale.mjs <설치본 경로> <새 시험 폴더> [disk|stream|million]
// disk는 10만 개, million은 100만 개의 독립 파일을 만든다. stream은 파일 없이 나눠 검사한다.
// 7-E의 100만 개 시험과 같은 힙 상한을 쓰려면 NODE_OPTIONS=--max-old-space-size=5600을 지정한다.
import { filename, make, stamp } from './fixtures/search-experiments.mjs';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { constants } from 'node:buffer';
import { spawnSync } from 'node:child_process';
import assert from 'node:assert/strict';

const [plugin, dest, mode = 'disk'] = process.argv.slice(2);
if (!plugin || !dest || !['disk','stream','million'].includes(mode)) throw Error('설치본과 빈 시험 경로를 지정하세요.');
const load = file => import(pathToFileURL(path.resolve(plugin, 'lib', file)));
const { createSearch } = await load('search.mjs');
const { parseFrontmatter, titleOf } = await load('documents.mjs');
const dir = path.resolve(dest), docs = path.join(dir, '.siloroot');
fs.mkdirSync(dir);
const log = record => {
  const s = JSON.stringify(record);
  fs.appendFileSync(path.join(dir, 'measure.jsonl'), s + '\n');
  console.log(s);
};
const peak = () => Math.round(process.resourceUsage().maxRSS / 1024);
const ms = start => +(performance.now() - start).toFixed(2);
if (mode === 'stream') {
  // 단일 JSON의 index 부분만 계산한다. 행 메타데이터와 압축 원문 크기는 제외한다.
  const started = performance.now();
  const queries = [995, 99995, 499995, 999995].map(id => ({ id, query:stamp(id), hits:[], candidates:0 }));
  let digits = 0, postings = 0, ok = 0, bytes = 0, selected = 0;
  for (let from = 0; from < 1000000; from += 10000) {
    const engine = createSearch(), index = new Map(), block = new Map();
    for (let id = from; id < from+10000; id++) {
      const text = make(id), file = filename(id), fm = parseFrontmatter(text);
      const doc = { path:file, text, title:titleOf(text,file,fm), fm, refs:[] };
      bytes += Buffer.byteLength(text);
      block.set(id,doc);
      engine.indexDocument(index,id,doc);
    }
    for (const ids of index.values()) {
      postings += ids.length;
      for (const n of ids) digits += n < 10 ? 1 : n < 100 ? 2 : n < 1000 ? 3 : n < 10000 ? 4 : n < 100000 ? 5 : 6;
    }
    // 어느 묶음에 답이 있는지 모르는 요청도 전체 묶음에 같은 질의를 적용한다.
    for (const job of queries) {
      const pool = [...engine.candidates(index,{query:job.query,sorted:true})].map(id=>block.get(id));
      job.candidates += pool.length;
      if (pool.length) {
        const {hits}=engine.search(pool,{query:job.query,related:0,limit:5,match:'all'});
        job.hits.push(...hits.map(h=>h.path));
      }
    }
    const target = from+7331, query = stamp(target);
    const pool = [...engine.candidates(index,{query,sorted:true})].map(id=>block.get(id));
    selected += pool.length;
    const { hits } = engine.search(pool,{query,related:0,limit:1});
    if (hits[0]?.path === filename(target)) ok++;
    const count = from+10000;
    if (count % 100000 === 0) log({count,ms:ms(started),peakMiB:peak(),bytes,postings,digits,
      maxString:constants.MAX_STRING_LENGTH,selected,ok,blocks:count/10000});
  }
  for (const q of queries) assert.deepEqual(q.hits,[filename(q.id)]);
  log({queries,ms:ms(started),peakMiB:peak()});
} else {
  const { writeConfig, loadConfig } = await load('config.mjs');
  writeConfig(dir,{layout:'wrapped',mode:'project',schema:4,port:4180});
  const cfg = loadConfig(dir);
  const bytesOfIndex = () => {
    if (!fs.existsSync(cfg.stateDir)) return 0;
    const files = fs.readdirSync(cfg.stateDir).filter(s => /^search-shared-[a-f0-9]{2}-private\.json$/.test(s));
    if (!files.length) files.push('search-shared-private.json');
    return files.reduce((sum,n) => sum + (fs.statSync(path.join(cfg.stateDir,n),{throwIfNoEntry:false})?.size || 0), 0);
  };
  const entry = path.resolve(plugin,'scripts/search.mjs');
  let count = 0, bytes = 0;
  function run(kind,query,args=[],expected) {
    const t = performance.now();
    const start = "data:text/javascript,process.on('exit',()=>console.error('RSS='+process.resourceUsage().maxRSS))";
    const r = spawnSync(process.execPath,['--import',start,entry,dir,'--scope','shared','--stats','--query',query,'--related','0',...args],
      {encoding:'utf8',windowsHide:true,timeout:mode === 'million' ? 3600000 : 600000,env:{...process.env,CODEX_THREAD_ID:'',CLAUDE_SESSION_ID:''}});
    const elapsed = ms(t), rss = Math.round(Number(r.stderr?.match(/RSS=(\d+)/)?.[1])/1024);
    const data = r.status===0 ? JSON.parse(r.stdout) : null;
    const paths = data?.hits.map(h=>h.path||h)||[];
    log({count,kind,query,ms:elapsed,peakMiB:rss,bytes,index:bytesOfIndex(),
      ...(kind === 'exclude' ? {sources:data?.sources} : {}),
      ...data?.stats,first:paths[0],ok:expected===undefined?null:expected===null?!paths.length:expected===paths[0],
      ...(data?{}:{failure:r.error?.message||r.stderr?.slice(-450)})});
    if (kind === 'cold' && data) assert.equal(data.stats.indexed, count);
    if (!data) throw Error('검색 실패 '+kind);
    if (kind === 'exclude') assert.deepEqual(data.sources.filter(s=>s[0]===1).map(s=>s[1]), [8,10]);
    if (expected !== undefined) assert.equal(paths[0] ?? null, expected, kind + ' ' + query);
  }
  for (const n of mode === 'million' ? [1000000] : [1000,5000,10000,50000,100000]) {
    const t = performance.now();
    for (; count < n; count+=100) {
      if (count%500===0) fs.mkdirSync(path.dirname(path.join(docs,filename(count))),{recursive:true});
      await Promise.all(Array.from({length:100},(_,i)=>{
        const body=make(count+i);
        bytes+=Buffer.byteLength(body);
        return fs.promises.writeFile(path.join(docs,filename(count+i)),body,{flag:'wx'});
      }));
    }
    log({kind:'files',count,ms:ms(t),bytes});
    const target=n-5, key=stamp(target), rel=filename(target), file=path.join(docs,rel);
    if (mode === 'million') {
      run('cold',key,['--resident'],rel);
      for (const id of [995,99995,499995,999995,51375,88999,287955,987671,1095,37795]) {
        run('warm',stamp(id),[],filename(id));
      }
      const question = 'model24998의 폐기된 안을 제외한 최종 채택 실험의 seed와 기준값을 찾아 줘.';
      run('exclude','model24998',['--proof','--answer','--question',question],filename(99995));
      const before = fs.readFileSync(file);
      try {
        fs.appendFileSync(file,'특별유일행\n');
        run('edit','특별유일행',[],rel);
      } finally {
        fs.writeFileSync(file,before);
      }
      run('restore','특별유일행',[],null);
      continue;
    }
    run('cold',key,['--refresh'],rel);
    for(let j=0;j<5;j++) run('warm',stamp(target-j*181),[],filename(target-j*181));
    run('answer',key,['--proof','--question','이 실험의 최종 채택 기준값은?','--answer'],rel);
    run('similar','model'+Math.floor(target/4)+' 최종 채택',[],rel);
    run('common','재현 확인',[]);
    fs.appendFileSync(file,'새변경식별자\n');
    run('edit','새변경식별자',[],rel);
    const moved = rel.replace('.md','-moved.md');
    fs.renameSync(file,path.join(docs,moved));
    run('move','새변경식별자',[],moved);
    fs.unlinkSync(path.join(docs,moved));
    run('delete','새변경식별자',[],null);
    fs.writeFileSync(file,make(target),{flag:'wx'});
    run('restore',key,[],rel);
    assert.equal(fs.existsSync(file),true);
  }
  // 10만 개에서 같은 식별자에 질문만 바꾼다. 기존 설치본의 누락도 관측값으로 남긴다.
  for (const qualifier of mode === 'disk' ? ['폐기된 안을 제외한 ', '', '확정된 '] : []) {
    const query = 'model24998';
    const question = query + '의 ' + qualifier + '최종 채택 실험의 seed와 기준값을 찾아 줘.';
    const r = spawnSync(process.execPath, [entry, dir, '--scope', 'shared', '--query', query,
      '--related', '0', '--answer', '--proof', '--question', question], {
      encoding: 'utf8', windowsHide: true, timeout: 240000,
      env: { ...process.env, CODEX_THREAD_ID: '', CLAUDE_SESSION_ID: '' }
    });
    assert.equal(r.status, 0, r.error?.message || r.stderr);
    const { hits, sources } = JSON.parse(r.stdout);
    log({ kind: 'exclusion', query, question, hits, sources, rank: hits.indexOf(filename(99995)) + 1 });
  }
}
