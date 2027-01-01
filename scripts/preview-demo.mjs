#!/usr/bin/env node
// One disposable project. No host registration, installation or real team data.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {findFreePort,writeConfig,pluginVersion} from '../lib/config.mjs';
import {execute} from '../lib/native.mjs';

if(process.argv.length>2) throw Error('Run without arguments');
const temp=fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(),'sr-demo-')));
process.on('exit',()=>fs.rmSync(temp,{recursive:true,force:true,maxRetries:3}));
for(const signal of ['SIGINT','SIGTERM']) process.once(signal,()=>process.exit());
const root=path.join(temp,'orders'),target='src/orders.rs';
Object.assign(process.env,{VIEWER_ROOT:root,SILOROOT_USER_DIR:path.join(temp,'user'),
  CODEX_HOME:path.join(temp,'codex'),SILOROOT_METRICS:'0'});
function write(rel,text){
  const file=path.join(root,rel);
  fs.mkdirSync(path.dirname(file),{recursive:true});
  fs.writeFileSync(file,text);
}
const port=await findFreePort(4280,4399);
write(target,'// Order cancellation example\n');
writeConfig(root,{layout:'wrapped',mode:'project',schema:4,plugin:pluginVersion(),port});
const applies='<!-- siloroot:applies {"path":"src/","action":"edit"} -->\n';
write('.siloroot/shared/requirements/orders.md',
  '---\ntype: requirement\nstatus: 진행 중\ncreated: 2026-01-01\n---\n# 주문 취소 API\n배송을 시작한 주문은 취소할 수 없습니다.\n');
write('.siloroot/shared/decisions/refund.md',
  '---\ntype: decision\nstatus: 확정\ncreated: 2026-01-01\nrelated: [shared/requirements/orders.md]\n---\n# 환불 처리 책임\n'+applies+
  '## 결정\n- src/orders.rs에서 배송 시작 여부를 확인하고 환불은 기존 결제 모듈에 맡깁니다.\n## 이유\n중복 환불을 막기 위해 결제 처리를 한 곳에서 관리합니다.\n');
write('.siloroot/shared/conventions/errors.md',
  '---\ntype: convention\nstatus: 사용 중\ncreated: 2026-01-01\n---\n# API 오류 응답에는 code와 message를 포함합니다\n'+applies+
  '## 규칙\n- 모든 API 오류는 code와 message를 포함합니다.\n');
write('.siloroot/shared/roadmap.md','| 주문 취소 API | shared/requirements/orders.md |\n');
execute('record',{root,target,event:{target,claim:'refund-test',version:1,actor:'ai',kind:'proposal',
  source:'demo',occurredAt:'2026-01-02T00:00:00Z',text:'요청이 두 번 들어오는 경우를 테스트해 보면 어떨까요?'}});
console.log('임시 예시 · http://127.0.0.1:'+port+'/#work · 파일에 '+target+' 입력 · Ctrl+C로 종료');
await import('../viewer/serve.mjs');
