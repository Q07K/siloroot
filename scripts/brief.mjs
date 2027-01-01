#!/usr/bin/env node
import {parseArgs} from 'node:util';
import {projectAt} from '../lib/workspace-policy.mjs';
import {workBrief} from '../lib/work-brief.mjs';

const usage = 'node scripts/brief.mjs <프로젝트> --target <코드 경로> [--query <작업 설명>] [--feature <업무 기능 ID>] [--requirement shared/requirements/<이름>.md] [--memory [--from-project <참고 프로젝트> --from-target <코드 경로> --claim <명제 ID>]]';
try {
  const str = {type:'string'};
  const {positionals,values} = parseArgs({allowPositionals:true, options:{
    target:str,feature:str,requirement:str,query:str,memory:{type:'boolean'},help:{type:'boolean'},
    'from-project':str,'from-target':str,claim:str,hops:str,audience:str,policy:str
  }});
  if (values.help) {
    console.log(usage+' [--hops 0~4] [--audience developer|lead|customer [--policy <팀 규칙 ID>]]\n편집 전 로컬 점검. 0은 차단 사유 없음, 4는 차단 사유 확인 필요, 2는 조회 실패. 역할별 설명은 공유 업무만 사용하며 --memory와 함께 쓸 수 없습니다.');
  } else {
    if (positionals.length!==1 || !values.target) throw new RangeError();
    if(values.hops!==undefined) {
      if(!/^[0-4]$/.test(values.hops)) throw new RangeError();
      values.hops=Number(values.hops);
    }
    const cfg = projectAt(positionals[0]);
    const report = await workBrief(cfg,values);
    console.log(JSON.stringify(report));
    if (report.blockers.length) process.exitCode = 4;
  }
} catch (error) {
  console.error(JSON.stringify({error:error.teamCode ?? (error instanceof RangeError ? 'arguments':'brief-unavailable'),usage}));
  process.exitCode = 2;
}
