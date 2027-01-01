#!/usr/bin/env node
// Local synthetic data only. Each measurement runs in a fresh Node process.
// npm install --prefix target/benchmark --ignore-scripts --no-save js-tiktoken@1.0.21
import {execFileSync} from 'node:child_process';
import {createRequire} from 'node:module';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {createSearch} from '../lib/search.mjs';

const mode=process.argv[2];
if(!mode) {
  const {getEncoding}=createRequire(import.meta.url)('../target/benchmark/node_modules/js-tiktoken');
  const codec=getEncoding('o200k_base');
  for(const size of [200,2000]) {
    let reference;
    for(const engine of ['js','rust']) {
      const {results,...stats}=JSON.parse(execFileSync(process.execPath,[process.argv[1],engine,String(size)],{encoding:'utf8'}));
      reference??=results;
      assert.equal(results,reference);
      console.log({size,engine,...stats,bytes:Buffer.byteLength(results),tokens:codec.encode(results).length});
    }
  }
} else {
  let active=false;
  const wasm={Module:WebAssembly.Module,Instance:class {
    constructor(mod){
      this.exports=new WebAssembly.Instance(mod).exports;
      active=true;
    }
  }};
  const engine=vm.runInNewContext('('+createSearch.toString()+')()',
    {WebAssembly:mode==='rust'?wasm:undefined,atob,TextEncoder});
  const docs=Array.from({length:Number(process.argv[3])},(_,i)=>({
    path:'shared/decisions/order-'+i+'.md',title:'주문 취소 '+i,hash:String(i),refs:[],
    fm:{type:'decision',status:'확정',tags:[]},text:'# 주문 취소 '+i+'\n## 결제\n배송 시작 후 취소 금지. 환불은 결제 모듈이 담당합니다.'
  }));
  const search=()=>engine.search(docs,{query:'주문 취소',rank:'bm25',related:0,limit:5});
  const results=JSON.stringify(search());
  assert.equal(active,mode==='rust');
  const times=Array.from({length:7},()=>{
    const start=performance.now();
    search();
    return performance.now()-start;
  }).sort((a,b)=>a-b);
  console.log(JSON.stringify({medianMs:+times[3].toFixed(2),peakMiB:+(process.resourceUsage().maxRSS/1024).toFixed(1),results}));
}
