// node test/search-concurrent.mjs <설치본> <search-scale.mjs의 disk 결과>
// 각각 독립 실행한다. 프로파일용 래퍼는 이 자식 프로세스에서만 유효하다.
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { inflateRawSync } from 'node:zlib';
import assert from 'node:assert/strict';
const [root, dir, worker] = process.argv.slice(2);
if (!root || !dir) throw Error('설치본과 10만 개 시험 경로를 지정하세요.');
const load = file => import(pathToFileURL(path.resolve(root, 'lib', file)));
const { loadConfig } = await load('config.mjs');
const cfg = loadConfig(dir);
const names = fs.readdirSync(cfg.stateDir).filter(s => /^search-shared-[a-f0-9]{2}-private\.json$/.test(s));
if (!names.length) names.push('search-shared-private.json');
const indexFiles = new Set(names.map(name => path.join(cfg.stateDir,name)));
const key='run0099995';
const time = () => performance.now();
const elapsed = t => +(time()-t).toFixed(2);
const peak = () => Math.round(process.resourceUsage().maxRSS/1024);
if (worker) {
  const { searchWorkspace }=await load('search-index.mjs');
  const read=fs.readFileSync, parse=JSON.parse;
  let scanMs, fileMs = 0, jsonMs = 0;
  const t=time();
  fs.readFileSync=function(file,...args){
    if(!indexFiles.has(file))return read(file,...args);
    scanMs??=elapsed(t);
    const start=time(), raw=read(file,...args);
    fileMs+=elapsed(start);
    return raw;
  };
  JSON.parse=function(value,...args){
    if(value.length<64)return parse(value,...args);
    const start=time(), obj=parse(value,...args);
    jsonMs+=elapsed(start);
    return obj;
  };
  const r=await searchWorkspace(cfg,{scope:'shared',query:key,related:0,proof:true,answer:true,question:'이 실험의 최종 채택 기준값은?'});
  assert.equal(r.stats.scanned, 100000);
  assert.ok(r.result.hits[0]?.path.endsWith('/'+key+'.md'));
  assert.ok([scanMs, fileMs, jsonMs].every(Number.isFinite), '색인 읽기 계측 누락');
  console.log(JSON.stringify({kind:worker,ms:elapsed(t),scanMs,fileMs,jsonMs,peakMiB:peak(),stats:r.stats,first:r.result.hits[0]?.path}));
} else {
  const {createSearch}=await load('search.mjs');
  async function ai(name){
    const child=spawn(process.execPath,[fileURLToPath(import.meta.url),root,dir,name],{stdio:['ignore','inherit','inherit'],windowsHide:true});
    assert.equal((await once(child,'exit'))[0],0);
  }
  await ai('solo');
  const t=time(), finder=createSearch(), index=new Map();
  const docs=[...indexFiles].flatMap(file => JSON.parse(fs.readFileSync(file).subarray(64)).rows).map(r=>({
    path:r.path,hash:r.hash,title:r.title,refs:r.refs,fm:r.fm,
    text:inflateRawSync(Buffer.from(r.packed,'base64')).toString('utf8')
  }));
  const unpackMs=elapsed(t);
  const byPath=new Map(docs.map(d=>[d.path,d]));
  const version=finder.version(docs,[],{});
  const ti=time();
  for(const doc of docs)finder.indexDocument(index,doc.path,doc);
  console.log(JSON.stringify({kind:'viewer',count:docs.length,unpackMs,indexMs:elapsed(ti),peakMiB:peak()}));
  const select=query=>[...finder.candidates(index,{query})].map(p=>byPath.get(p));
  async function queries(kind){
    const times=[];
    let ok=0;
    for(let i=0;i<24;i++){
      const query='run'+String(99995-i*3437).padStart(7,'0');
      const st=time();
      const res=finder.search(docs,{query,limit:30,match:'auto',rank:'field'},version,select);
      times.push(elapsed(st));
      if(res.hits[0]?.path.endsWith('/'+query+'.md'))ok++;
      if(kind==='overlap')await new Promise(resolve=>setTimeout(resolve,180));
    }
    console.log(JSON.stringify({kind,ok,times,peakMiB:peak()}));
    assert.equal(ok, times.length);
  }
  await queries('ready');
  await Promise.all([ai('concurrent'),queries('overlap')]);
}
