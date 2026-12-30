// 평가용 stdio 어댑터. 셸 없이 설치본의 shared 검색과 원문 열기만 노출한다.
import { readFileSync } from 'node:fs';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { createInterface } from 'node:readline';
import path from 'node:path';

const [plugin,workspace]=process.argv.slice(2);
const script=path.resolve(plugin,'scripts/search.mjs');
const str={type:'string',minLength:1,maxLength:512};
const tools=[
  {name:'guide',description:'설치한 siloroot:search SKILL.md 읽기',inputSchema:{type:'object',properties:{}}},
  {name:'lookup',description:'설치한 SiloRoot search.mjs를 요청별로 독립 실행. 검색은 id,query,question (--proof --answer), 원문은 id,open,line (--brief). shared 한정.',
    inputSchema:{type:'object',properties:{requests:{type:'array',minItems:1,maxItems:12,items:{type:'object',
      properties:{id:{type:'integer'},query:str,question:str,open:str,line:{type:'integer',minimum:1}},
      required:['id'],additionalProperties:false}}},required:['requests'],additionalProperties:false}},
];
for (const t of tools) t.annotations={readOnlyHint:true,openWorldHint:false,destructiveHint:false};
function valid(v) { return typeof v==='string' && v.trim() && v.length<=512 && !/[\r\n\0]/.test(v); }
async function invoke({id,query,question,open,line}) {
  if (!Number.isSafeInteger(id)) throw Error();
  const args=[script,'.','--scope','shared'];
  if (open!==undefined) {
    if (!valid(open)||!/^shared\/[\w가-힣/-]+\.md$/u.test(open)||!Number.isSafeInteger(line)||line<1) throw Error();
    args.push('--open='+open,'--line='+line,'--brief');
  } else {
    if (!valid(query)||!valid(question)) throw Error();
    args.push('--query='+query,'--proof','--question='+question,'--answer');
  }
  const {stdout}=await promisify(execFile)(process.execPath,args,{cwd:workspace,windowsHide:true,timeout:300000});
  const data=JSON.parse(stdout);
  if (data.partial || data.policyUpdate || data.hits?.some(p=>!p.startsWith('shared/'))) throw Error();
  return [id,data];
}
async function call({name,arguments:a}) {
  if (name==='guide') return readFileSync(path.resolve(plugin,'skills/search/SKILL.md'),'utf8');
  if (name!=='lookup'||!Array.isArray(a.requests)||!a.requests.length||a.requests.length>12) throw Error();
  const rows=[];
  for (const req of a.requests) rows.push(await invoke(req));
  return rows.map(r=>JSON.stringify(r)).join('\n');
}
for await (const line of createInterface({input:process.stdin})) {
  const {method,params,id}=JSON.parse(line);
  if (id===undefined) continue;
  const send=data=>console.log(JSON.stringify({jsonrpc:'2.0',id,...data}));
  if (method==='initialize') send({result:{protocolVersion:params.protocolVersion,capabilities:{tools:{}},serverInfo:{name:'lab',version:'1'}}});
  else if (method==='tools/list') send({result:{tools}});
  else if (method==='tools/call') {
    try { send({result:{content:[{type:'text',text:await call(params)}]}}); }
    catch { send({result:{isError:true,content:[{type:'text',text:'검색 실행 실패. 인자를 확인하세요.'}]}}); }
  } else if (method==='ping') send({result:{}});
  else send({error:{code:-32601,message:'Unknown method'}});
}
