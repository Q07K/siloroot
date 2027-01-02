#!/usr/bin/env node
// 선택 설치하는 공유 전용 stdio 연결. 검색 로직, 정책 갱신과 가림은 CLI에서 처리한다.
import { readFileSync } from 'node:fs';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { lookup, lookupTool } from '../lib/search-delivery.mjs';
import { loadConfig } from '../lib/config.mjs';
import { host,nativeAvailable } from '../lib/native.mjs';

const workspace = process.argv[2];
if (!workspace || !path.isAbsolute(workspace)) throw new Error('프로젝트 절대 경로가 필요합니다.');
const cfg = loadConfig(workspace);
if (cfg.mode !== 'project' || cfg.schema < 3) throw new Error('공유 영역이 있는 프로젝트가 필요합니다.');
const script = fileURLToPath(new URL('./search.mjs',import.meta.url));
const tool = lookupTool(readFileSync(new URL('../skills/search/SKILL.md',import.meta.url),'utf8').replaceAll('\r',''));
const run = promisify(execFile);
async function execute(args) {
  const opts = { cwd:workspace, windowsHide:true, timeout:300000 };
  try {
    const {stdout} = await run(process.execPath,[script,'.',...args],opts);
    return JSON.parse(stdout);
  } catch (e) {
    if (e.code === 3 && e.stdout) return JSON.parse(e.stdout);
    throw e;
  }
}

for await (const line of createInterface({input:process.stdin})) {
  let message;
  const send = payload => console.log(JSON.stringify({jsonrpc:'2.0',id:message?.id??null,...payload}));
  try { message = JSON.parse(line); }
  catch { send({error:{code:-32700,message:'Parse error'}}); continue; }
  if (message?.id === undefined) continue;
  const {params} = message;
  const route=nativeAvailable()?host('rpc',{server:'search',
    method:typeof message.method==='string'?message.method:'',
    tool:typeof params?.name==='string'?params.name:undefined}):message.method;
  const method=route==='lookup'?'tools/call':route;
  if (method === 'initialize') {
    send({result:{protocolVersion:params?.protocolVersion,capabilities:{tools:{}},
      serverInfo:{name:'siloroot-search',version:'1'}}});
  } else if (method === 'tools/list') send({result:{tools:[tool]}});
  else if (method === 'tools/call' && params?.name === 'lookup') {
    try {
      const text = await lookup(params.arguments.requests, execute);
      send({result:{content:[{type:'text',text}]}});
    } catch {
      send({result:{isError:true,content:[{type:'text',text:'검색 요청 형식을 확인하세요.'}]}});
    }
  } else if (method === 'ping') send({result:{}});
  else send({error:{code:-32601,message:'Method not found'}});
}
