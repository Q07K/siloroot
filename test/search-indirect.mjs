// node test/search-indirect.mjs <기존 설치본> <개선 설치본> <빈 시험 경로>
// 각 문항마다 같은 원래 질문에 검색어만 바꾼다. 마지막에는 질문 뒤의 구체적인 조건도 빼 본다.
import { cases, setup } from './fixtures/search-indirect.mjs';
import { execFileSync } from 'node:child_process';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
const [before,after,base]=process.argv.slice(2);
if(!before||!after||!base)throw Error('설치본 두 곳과 새 경로가 필요합니다.');
fs.mkdirSync(base);
const roots=[before,after].map((plugin,k)=>{
  const root=path.resolve(base,'case'+k);
  setup(root);
  return {root,cli:path.resolve(plugin,'scripts/search.mjs')};
});
function ask(k,query,question) {
  const {root,cli}=roots[k],t=performance.now();
  const raw=execFileSync(process.execPath,[cli,root,'--query',query,'--question',question,
    '--scope','shared','--proof','--answer','--stats','--resident'],{
    encoding:'utf8',windowsHide:true,timeout:90000,env:{...process.env,CLAUDE_SESSION_ID:'',CODEX_THREAD_ID:''}
  });
  const ms=+(performance.now()-t).toFixed(2);
  const {stats,...data}=JSON.parse(raw);
  return {ms,stats,data,bytes:Buffer.byteLength(JSON.stringify(data))};
}
for(const k of [0,1])ask(k,'목차','목차는 어디에 있나?');
for(const [i,c] of cases.entries()){
  const line=fs.readFileSync(path.join(roots[0].root,'.siloroot',c.rel),'utf8').split('\n')[c.line-1];
  assert.equal(line,'- '+c.rule);
  for(const [j,query] of [...c.queries,c.queries[0]].entries()){
    const question=j===3?c.question.split(' 현행 규칙')[0]:c.question;
    for(const k of ((i+j)%2?[1,0]:[0,1])){
      const {ms,stats,bytes,data}=ask(k,query,question);
      const rank=data.hits.indexOf(c.rel)+1;
      const exact=data.sources.some(([n,l,s,cut])=>n===rank&&l===c.line&&!cut&&s===line);
      console.log(JSON.stringify({i,j,k,query,question,expected:c.rel,line:c.line,rank,exact,ms,bytes,stats,data}));
    }
  }
}
