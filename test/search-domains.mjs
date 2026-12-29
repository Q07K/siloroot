// node test/search-domains.mjs <초기 설치본> <현재 설치본> <새 시험 경로>
// 원본 회사 문서가 없는 합성 시험. 같은 규칙의 첫판과 변경판을 각각 검사한다.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { cases, spec, setup } from './fixtures/search-domains.mjs';

const [old,current,dir]=process.argv.slice(2);
if(!old||!current||!dir) throw Error('설치본 두 곳과 새 시험 경로를 지정하세요.');
fs.mkdirSync(dir);
const phrases=['여백 자동 확장','혼잡할 때 다시 받기','방어막 자원','밀린 카드 알림','release cutoff','회원 혜택 갱신'];
for(const [i] of cases.entries())for(const phase of [1,2]){
  const c=spec(i,phase),folder=path.join(dir,c.key+phase);
  setup(folder,phase,i);
  const count=fs.readdirSync(path.join(folder,'.siloroot','shared'),{recursive:true}).filter(p=>p.endsWith('.md')).length;
  if (count!==107+phase) throw Error('검색 범위의 문서 수가 다릅니다.');
  const questions=[c.name+' '+c.goal,c.topic+' '+c.flag,c.name+' '+phrases[i],phrases[i]];
  for(const [j,query] of questions.entries())for(const [k,base] of [old,current].entries()){
    const question=c.name+'의 '+c.goal+' 현행 판정 기준과 '+c.flag+' 예외는 무엇인가?';
    const args=k?['--proof','--answer','--question',question]:['--compact'];
    const raw=execFileSync(process.execPath,[path.resolve(base,'scripts/search.mjs'),folder,
      '--scope','shared','--refresh','--related','0','--query',query,...args],{
      env:{...process.env,CODEX_THREAD_ID:'',CLAUDE_SESSION_ID:''},encoding:'utf8',windowsHide:true
    });
    const r=JSON.parse(raw),rank=r.hits.findIndex(h=>(h.path||h)===c.rel)+1;
    const line=k?r.sources.some(s=>rank===s[0]&&s[1]===c.line):!!rank&&r.hits[rank-1].line===c.line;
    console.log(JSON.stringify({i,phase,j,k,count,domain:c.domain,query,question,rank,line,first:r.hits[0]?.path||r.hits[0]}));
  }
}
