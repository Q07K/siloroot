#!/usr/bin/env node
import fs from 'node:fs';
import {parseArgs} from 'node:util';
import {projectAt} from '../lib/workspace-policy.mjs';
import {sourcePath} from '../lib/guard-checks.mjs';
import {execute,nativeAvailable} from '../lib/engine.mjs';

const usage='node scripts/memory.mjs <프로젝트> record|recall|export|restore --target <코드 경로> [--as-of <RFC3339>]';
try {
  const {positionals,values}=parseArgs({allowPositionals:true,options:{
    target:{type:'string'},'as-of':{type:'string'},help:{type:'boolean'}
  }});
  if(values.help) {
    console.log(usage+'\n개인 기록 전용. record와 restore는 표준 입력에서 JSON 한 건을 받습니다. recall만 --as-of를 받습니다. export 결과에는 개인 원문이 포함됩니다.');
  } else {
    const [root,command]=positionals;
    const {target,'as-of':asOf}=values;
    if(positionals.length!==2 || !['record','recall','export','restore'].includes(command)
       || !sourcePath(target) || /^(shared|private)\//i.test(target) || /\.(md|markdown)$/i.test(target)
       || (asOf!==undefined && command!=='recall')) throw Error();
    const cfg=projectAt(root);
    if(!cfg) throw Error();
    if(!nativeAvailable()) throw Error('engine-not-installed');
    const input={root:cfg.root,target,asOf};
    if(command==='record'||command==='restore'){
      const data=JSON.parse(fs.readFileSync(0,'utf8').replace(/^\uFEFF/,''));
      if(command==='restore') input.archive=data;
      else input.event={target,...data};
    }
    console.log(JSON.stringify(execute(command,input)));
  }
} catch(error) {
  console.error(JSON.stringify({error:error.message==='engine-not-installed'?error.message:'memory-unavailable',usage}));
  process.exitCode=2;
}
