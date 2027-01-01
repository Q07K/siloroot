import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {spawnSync} from 'node:child_process';
import {makeProject,write} from './fixtures.mjs';
import {loadConfig,writeConfig,pluginVersion} from '../lib/config.mjs';
import {binary,nativeAvailable,execute} from '../lib/engine.mjs';
import {workBrief} from '../lib/work-brief.mjs';
import {guard} from '../lib/decision-guard.mjs';
import {projectAt} from '../lib/workspace-policy.mjs';
import {workflowTask} from './fixtures/search-workflow.mjs';

const rootDir=fileURLToPath(new URL('..',import.meta.url));
const target='viewer/graph-gl.mjs', rule='shared/decisions/full.md';
const req='shared/requirements/graph.md';
const run=(cwd,name,argv,data)=>spawnSync(process.execPath,[path.join(cwd,'scripts',name+'.mjs'),...argv],{
  input:data===undefined?'':JSON.stringify(data),encoding:'utf8',windowsHide:true,timeout:6000
});
const native=(title,fn)=>test(title,{skip:!nativeAvailable() && 'npm run test:engine'},fn);
native('재고 | 경로가 없어도 검색으로만 찾은 참고 근거와 예외를 제공한다',async t=>{
  const cfg=setup(t);
  for(const [file,text] of Object.entries(workflowTask('policy').files)) write(cfg.root,file,text);
  const result=await workBrief(cfg,{target:'src/stock.mjs',query:'선점 해제 기준'});
  const hit=result.candidates[0];
  assert.equal(hit.path,'shared/decisions/allocation.md');
  assert.equal(hit.source,'search');
  assert.equal(hit.approval,'unverified');
  assert.equal(result.appliedEvidence.length,0);
  assert.equal(result.claims,undefined);
  assert.equal(result.plan,undefined);
  for(const phrase of ['45분','12분','수동 잠금']) assert.ok(JSON.stringify(hit.evidence).includes(phrase));
});
native('CSV | 예외 제목 깊이나 표기가 달라도 두 조건을 보존한다',async t=>{
  const cfg=setup(t);
  for(const heading of ['## 예외','### 예외','## 예외 사항']) {
    write(cfg.root,'.siloroot/'+rule,doc('행 제한','- '+target+' 일반 3000행\n'+heading+'\n- 관리자 5000행'));
    const row=(await workBrief(cfg,{target})).candidates[0];
    assert.match(JSON.stringify(row.evidence),/3000행.*5000행/);
    assert.equal(row.partial,false);
  }
  write(cfg.root,'.siloroot/'+rule,doc('행 제한','- '+target+' 일반 3000행\n### 별도 취급\n관리자 5000행'));
  const incomplete=await workBrief(cfg,{target});
  assert.equal(incomplete.candidates[0].partial,true);
  assert.ok(incomplete.review.includes('partial-evidence'));
});
const doc=(path,body,meta='')=>'---\ntype: decision\nstatus: 확정\ncreated: 2025-01-01\n'+meta+'---\n# '+path+'\n## 결정\n'+body;
const render='- 2,000개 초과 시 모든 문서와 연결 표시\n- 가속 실패 시 500개로 복귀';
function setup(t) {
  const root=fs.realpathSync.native(makeProject());
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  writeConfig(root,{layout:'wrapped',mode:'project',schema:4,plugin:pluginVersion()});
  write(root,target,'// existing');
  write(root,'.siloroot/'+rule,doc('전체 표시',render+'\n## 근거\n'+String.fromCharCode(96)+target+String.fromCharCode(96),'related: ['+req+']\n'));
  write(root,'.siloroot/'+req,'---\ntype: requirement\nstatus: 진행 중\n---\n# 연결\n');
  write(root,'.siloroot/shared/roadmap.md','| 연결 | '+req+' |\n');
  return loadConfig(root);
}

native('Rust가 현재 폴더와 Git 경계, 미생성 하위 경로, 설정 변경과 손상을 구분한다',t=>{
  const cfg=setup(t);
  const sub=path.join(cfg.root,'하위 프로젝트');
  const nested=path.join(sub,'src','새 폴더');
  assert.deepEqual(projectAt(nested),cfg);
  write(sub,'.git','gitdir: relative');
  assert.equal(projectAt(nested),undefined);
  writeConfig(sub,{layout:'wrapped',mode:'project',schema:4,port:4181});
  assert.equal(projectAt(nested).root,sub);
  const file=path.join(sub,'.siloroot/config.json');
  const text=fs.readFileSync(file,'utf8');
  const first=loadConfig(sub);
  first.dirs.log='altered';
  assert.notEqual(loadConfig(sub).dirs.log,first.dirs.log);
  fs.writeFileSync(file,text.replace('4181','4281'));
  assert.equal(loadConfig(sub).port,4281);
  fs.writeFileSync(file,'{');
  assert.throws(()=>projectAt(nested));
  assert.throws(()=>writeConfig(sub,{port:4100}));
  assert.equal(fs.readFileSync(file,'utf8'),'{');
});

native('편집 전 두 호스트에 원문 위치만 알리고 결정과 예외를 한 번에 조회한다',async t=>{
  const cfg=setup(t);
  const result=await workBrief(cfg,{target,query:'500개'});
  assert.equal(result.engine,'rust');
  assert.deepEqual(result.required,[]);
  assert.deepEqual(result.candidates[0].evidence.map(e=>e.text),render.split('\n'));
  assert.equal(result.plan.roadmap.line,1);
  assert.equal(result.plan.via,'decision');
  assert.equal(result.verification.state,'unverified');
  assert.equal((await workBrief(cfg,{target:'lib/search.mjs'})).candidates.length,0);
  for(const tool_name of ['Edit','apply_patch']){
    const tool_input=tool_name==='Edit'?{file_path:target}:{command:'*** Begin Patch\n*** Update File: '+target+'\n@@\n-a\n+b\n*** End Patch'};
    const result=await guard({hook_event_name:'PreToolUse',tool_name,tool_input,cwd:cfg.root,session_id:'engine'});
    const notice=result.hookSpecificOutput.additionalContext;
    assert.match(notice,/"lines":\[9,10\]/);
    assert.doesNotMatch(notice,/500개|2,000/);
  }
});

native('종료 때 변경과 검사 실패를 자동 수집하고 재개할 때 현재 상태와 구분한다',async t=>{
  const cfg=setup(t);
  write(cfg.root,'.siloroot/guard.json',JSON.stringify({version:1,checks:[{rule,target,contains:'existing'}]}));
  const input={cwd:cfg.root,session_id:'observation-local',tool_name:'Edit',tool_input:{file_path:target}};
  const stop=()=>guard({...input,hook_event_name:'Stop'});
  await guard({...input,hook_event_name:'PreToolUse'});
  await stop();
  assert.equal((await workBrief(cfg,{target})).localObservation,undefined);
  write(cfg.root,target,'// internal body');
  write(cfg.root,'.env.local','hidden');
  write(cfg.root,'private/file.rs','private');
  await stop();
  const failed=await workBrief(cfg,{target});
  assert.equal(failed.localObservation.failed,1);
  assert.equal(failed.localObservation.attribution,'unknown');
  assert.equal(failed.localObservation.change,'modified');
  assert.equal(failed.workState.state,'mismatch');
  assert.equal(failed.workState.reportedDone,0);
  await stop();
  const dir=path.join(cfg.stateDir,'work','observations');
  assert.equal(fs.readdirSync(dir).length,1);
  const file=path.join(dir,fs.readdirSync(dir)[0]);
  assert.doesNotMatch(fs.readFileSync(file,'utf8'),/internal body|observation-local|graph-gl|private/);
  write(cfg.root,target,'// existing again');
  const resumed=await workBrief(cfg,{target});
  assert.deepEqual(resumed.localObservation,failed.localObservation);
  assert.equal(resumed.verification.failed,0);
  assert.equal(resumed.workState.state,'checked-target-only');
  fs.writeFileSync(file,'{}');
  const damaged=await workBrief(cfg,{target});
  assert.ok(damaged.review.includes('observation-unavailable'));
  assert.equal(damaged.localObservation,undefined);
  await stop();
  assert.equal((await workBrief(cfg,{target})).localObservation.failed,0);
});

native('먼 의존 경로를 가까운 참고 경로보다 우선하고 순환·공유 범위·탐색 예산을 지킨다',async t=>{
  const cfg=setup(t), design='shared/design/index.md',plan='shared/plans/test.md';
  const put=(p,type,related,body)=>write(cfg.docsRoot,p,'---\ntype: '+type+'\nstatus: '+
    (type==='design'?'확정':'진행 중')+'\nrelated: ['+related+']\n---\n# 제목\n'+body);
  put(design,'design',plan,'<!-- siloroot:governed-by '+rule+' -->');
  put(plan,'plan',rule+', private/notes/hidden.md','<!-- siloroot:depends '+design+' -->');
  write(cfg.docsRoot,'private/notes/hidden.md','secret');
  const normal=await workBrief(cfg,{target});
  assert.equal(normal.trace,undefined);
  const redacted=await workBrief(cfg,{target,hops:1});
  assert.ok(!redacted.trace.paths.some(p=>p.path===plan));
  put(plan,'plan',rule,'<!-- siloroot:depends '+design+' -->');
  const first=await workBrief(cfg,{target,hops:1});
  assert.equal(first.trace.paths.find(p=>p.path===plan).reason,'reference');
  const second=await workBrief(cfg,{target,hops:2});
  assert.equal(second.trace.authority,'none');
  assert.deepEqual(second.required,normal.required);
  assert.equal(second.trace.paths.find(p=>p.path===design).reason,'check-dependent');
  const impact=second.trace.paths.find(p=>p.path===plan);
  assert.equal(impact.hop,2);
  assert.equal(impact.from,design);
  assert.equal(impact.reason,'check-dependent');
  assert.equal(new Set(second.trace.paths.map(p=>p.path)).size,second.trace.paths.length);
  assert.doesNotMatch(JSON.stringify(second.trace),/private|hidden|secret/);
  await assert.rejects(workBrief(cfg,{target,hops:5}),RangeError);
  for(let i=0;i<22;i++) put('shared/plans/item-'+i+'.md','plan',rule,'');
  const large=await workBrief(cfg,{target,hops:4});
  assert.ok(large.trace.stops.includes('response-limit'));
  assert.ok(large.trace.paths.length<=16 && large.trace.checkedEdges<=256);
  assert.ok(large.trace.paths.some(p=>p.path===plan && p.reason==='check-dependent'));
});

native('옛 결정·미래 결정·개인 사례를 제거하고 여러 정의를 확정하지 않는다',async t=>{
  const cfg=setup(t);
  const put=(name,body,meta)=>write(cfg.docsRoot,'shared/decisions/'+name+'.md',doc('전체 표시',body,meta));
  put('new','- 새 결정\n'+target,'supersedes: '+rule+'\n');
  put('future','- 미래\n'+target,'effective_from: 2999-01-01\n');
  put('hidden','- 비공개\n'+target,'audience: admin\n');
  put('a','> 기억은 당시 배운 것이다.');
  put('b','기억이란 확인된 지식이다.');
  put('other','~~~\n기억은 코드이다.\n~~~\n## 근거\n기억은 가정이다.');
  write(cfg.docsRoot,'private/notes/hidden.md',doc('개인',target+'\n기억은 비밀이다.'));
  const report=await workBrief(cfg,{target,query:'기억의 정의'});
  assert.deepEqual(report.candidates.map(c=>c.path),['shared/decisions/new.md']);
  assert.equal(report.definitions.length,2);
  assert(report.review.includes('ambiguous-definition'));
  assert.doesNotMatch(JSON.stringify(report),/비밀|비공개|미래|코드이다|가정이다/);
});

const peak={phase:'index',metric:'peak-memory',unit:'MiB',environment:'small'};
const recovery={phase:'restart',metric:'recovery',unit:'seconds',environment:'small'};
const base={target,claim:'index-B',version:1,actor:'ai',occurredAt:'2025-01-01T00:00:00Z',source:'issue-1',text:'보류 사유'};
const deferred={...base,kind:'deferred',conditions:[{key:peak,max:400},{key:recovery,max:20}]};
const observe=(key,value,source)=>({...base,actor:'system',kind:'observation',source,
  occurredAt:'2025-01-02T00:00:00Z',measurement:{key,value}});
native('공통 실행부는 조회 결과를 구분하고 잘못된 호출에서 입력과 중간 결과를 노출하지 않는다',t=>{
  const cfg=setup(t);
  const invoke=(cmd,input)=>spawnSync(binary,[cmd],{encoding:'utf8',windowsHide:true,input:JSON.stringify(input)});
  const commands=JSON.parse(invoke('--help',{}).stdout).commands;
  assert.ok(commands.includes('context'));
  for (const cmd of ['verify-project','verify-team','team-rules']) assert.ok(commands.includes(cmd));
  const brief={protocol:1,target,asOf:'2026-01-01',decisions:[]};
  const verdict=execute('brief',{...brief,decisions:[{path:'shared/decisions/dialog.md',
    title:'dialog',hash:'v1',signed:true,required:true,
    text:'<!-- siloroot:claim {"id":"dialog","version":1,"state":"adopted"} -->\n- DangerDialog'}]});
  assert.equal(verdict.claims[0].state,'unverified');
  const recall={protocol:1,root:cfg.root,target};
  const input={protocol:1,brief,recall};
  execute('record',{...recall,event:deferred});
  const result=execute('context',input);
  assert.equal(result.localMemory.reviews[0].claim,base.claim);
  assert.deepEqual(result.brief,execute('brief',brief));
  assert.equal(result.localReference,undefined);
  for(const [cmd,bad] of [['unknown',input],['context',{...input,protocol:2}],
    ['context',{...input,recall:{...recall,target:'elsewhere.rs'}}],
    ['context',{...input,recall:{...recall,event:observe(peak,100,'private-input')}}],
    ['context',{...input,reference:{...recall,claim:''}}]]) {
    const r=invoke(cmd,bad);
    assert.equal(r.status,2);
    assert.equal(r.stdout,'');
    assert.match(r.stderr.trim(),/^\{"error":"(invalid-request|invalid-json)"\}$/);
  }
  assert.equal(execute('recall',recall).observationSources,0);
});

native('보류 근거와 비교 가능한 관찰만 재검토에 쓰며 상충하는 결과를 보존한다',async t=>{
  const cfg=setup(t), opts={root:cfg.root,target};
  const record=event=>execute('record',{...opts,event});
  const recall=()=>execute('recall',opts);
  assert(record(deferred).created);
  assert(!record(deferred).created);
  for(const kind of ['approval','adopted','revoked']) assert.throws(()=>record({...base,kind}));
  for(const kind of ['question','example','inference','proposal','explanation']) record({...base,kind});
  assert.equal(recall().observationSources,0);
  assert.throws(()=>record({...observe(peak,120,'fiction'),kind:'example'}));
  assert.equal(execute('recall',{...opts,asOf:'2025-01-05T00:00:00Z'}).recent.length,0);
  record(observe({...peak,metric:'file-size'},140,'disk'));
  record(observe({...peak,phase:'query'},150,'query'));
  record({...observe(peak,120,'other-version'),version:2});
  assert.equal(recall().reviews[0].next,'keep-deferred');
  record(observe(peak,330,'bench-1'));
  record({...observe(peak,330,'bench-1'),text:'동일한 측정의 재서술'});
  const partial=recall();
  assert.equal(partial.observationSources,4);
  assert.equal(partial.reviews[0].next,'check-remaining');
  assert.deepEqual(partial.reviews[0].pending.map(p=>p.condition.key),[recovery]);
  record(observe(recovery,15,'bench-2'));
  assert.equal(recall().reviews[0].next,'review-with-owner');
  record(observe(recovery,25,'bench-3'));
  assert.equal(recall().reviews[0].pending[0].state,'conflict');
  assert.equal(recall().authority,'none');
  assert.equal(execute('recall',{...opts,target:'other.mjs'}).recent.length,0);
  assert.doesNotMatch(JSON.stringify(await workBrief(cfg,{target})),/index-B|bench-1|localMemory/);
  assert.equal((await workBrief(cfg,{target,memory:true})).localMemory.reviews[0].claim,'index-B');
});

native('환경별로 보류 조건을 다시 비교하고 실패나 상충이 있는 대안은 제안하지 않는다',async t=>{
  const cfg=setup(t), opts={root:cfg.root,target};
  const put=event=>execute('record',{...opts,event});
  const read=()=>execute('recall',opts);
  put(deferred);
  for(let i=0;i<5;i++) put({...deferred,claim:'unrelated-'+i});
  put(observe({...peak,environment:'A',unit:'MB'},150,'wrong-unit'));
  put(observe({...peak,environment:'A',phase:'query'},150,'wrong-phase'));
  assert.deepEqual(read().alternatives,[]);
  put(observe({...peak,environment:'A'},330,'bench-a'));
  put(observe({...recovery,environment:'B'},12,'bench-b'));
  const report=await workBrief(cfg,{target,memory:true});
  assert.ok(report.review.includes('reconsider-alternative'));
  const {reviews,alternatives}=report.localMemory;
  assert.equal(reviews[0].claim,base.claim);
  assert.equal(reviews[0].pending.length,2);
  assert.equal(alternatives.length,2);
  const a=alternatives.find(c=>c.environment==='A');
  assert.equal(a.previousEnvironment,'small');
  assert.equal(a.next,'check-remaining');
  assert.deepEqual(a.met[0].metSources,['bench-a']);
  assert.deepEqual(a.pending[0].condition.key,{...recovery,environment:'A'});
  put(observe({...recovery,environment:'A'},12,'restart-a'));
  const ready=read().alternatives.find(c=>c.environment==='A');
  assert.equal(ready.next,'review-with-owner');
  assert.equal(ready.status,'deferred');
  put(observe({...recovery,environment:'A'},25,'failed-a'));
  assert.deepEqual(read().alternatives.map(c=>c.environment),['B']);
  assert.equal(read().reviews[0].next,'keep-deferred');
});

native('정정 시점, 오프라인 분기 병합, 철회와 재복원을 원본 손실 없이 처리한다',t=>{
  const a=setup(t),b=setup(t);
  const run=(cfg,cmd,args={})=>execute(cmd,{root:cfg.root,target,...args});
  const put=(cfg,event)=>run(cfg,'record',{event}).id;
  const row=observe(peak,500,'bench-1');
  const id=put(a,row);
  const initial=run(a,'export');
  run(b,'restore',{archive:initial});
  const fix=(value,replaces)=>({...observe(peak,value,'recheck'),replaces});
  const left=put(a,fix(350,[id])),right=put(b,fix(520,[id]));
  assert.equal(run(a,'recall',{asOf:initial.entries[0].recordedAt}).recent[0].id,id);
  const archive=run(b,'export');
  archive.entries.reverse();
  assert.equal(run(a,'restore',{archive}).added,1);
  const split=run(a,'recall');
  assert.deepEqual(split.conflicts[0].heads,[left,right].sort());
  assert.equal(split.observationSources,0);
  const merged=put(a,fix(380,[left,right].sort()));
  assert.equal(run(a,'recall').recent[0].id,merged);
  assert.throws(()=>put(a,{...fix(0,[merged]),version:2}));
  assert.throws(()=>put(a,{...fix(0,[merged]),claim:'other'}));
  assert.throws(()=>put(a,fix(0,['0'.repeat(64)])));
  const withdrawal=put(a,{...base,kind:'withdrawal',replaces:[merged],text:'측정 조건 오류'});
  const all=run(a,'export');
  assert.equal(all.entries.length,5);
  all.entries.reverse();
  assert.equal(run(b,'restore',{archive:all}).added,3);
  assert.equal(run(b,'restore',{archive:all}).added,0);
  const result=run(b,'recall');
  assert.equal(result.recent.length,0);
  assert.equal(result.withdrawn[0].id,withdrawal);
  assert.equal(result.observationSources,0);
});

native('다른 프로젝트의 지정한 경험은 명시적 개인 조회에서만 참고하며 현재 검사를 바꾸지 않는다',async t=>{
  const a=setup(t),b=setup(t);
  const record=(cfg,event)=>execute('record',{root:cfg.root,target,event});
  record(a,deferred);
  record(b,observe(peak,320,'other-project-experiment'));
  record(b,{...observe(peak,100,'private-unrelated'),claim:'index-A'});
  const options={target,'from-project':b.root,'from-target':target,claim:'index-B'};
  await assert.rejects(workBrief(a,options),RangeError);
  await assert.rejects(workBrief(a,{...options,memory:true,'from-project':path.join(b.root,'missing')}),RangeError);
  const brief=await workBrief(a,{...options,memory:true});
  assert.equal(brief.localReference.role,'analogy');
  assert.equal(brief.localReference.examples[0].source,'other-project-experiment');
  assert.equal(brief.localMemory.reviews[0].next,'keep-deferred');
  assert.doesNotMatch(JSON.stringify(brief),/private-unrelated/);
  assert.doesNotMatch(JSON.stringify(await workBrief(a,{target,memory:true})),/other-project-experiment/);
});

native('개인 기록 CLI의 백업·재시도·복구는 추가분을 보존하고 훼손된 원본은 거부한다',t=>{
  const a=setup(t),b=setup(t);
  function invoke(root,cmd,data,status=0){
    const result=run(rootDir,'memory',[root,cmd,'--target',target],data);
    assert.equal(result.status,status,result.stderr);
    if(status===0) return JSON.parse(result.stdout);
    assert(!result.stdout);
  }
  invoke(a.root,'record',deferred);
  const archive=invoke(a.root,'export');
  invoke(b.root,'record',{...base,kind:'question'});
  assert.equal(invoke(b.root,'restore',archive).added,1);
  assert.equal(invoke(b.root,'restore',archive).added,0);
  assert.equal(invoke(b.root,'export').entries.length,2);
  archive.entries[0].event.text='overwrite';
  invoke(b.root,'restore',archive,2);
  const dir=path.join(a.stateDir,'memory-v1');
  const sub=path.join(dir,fs.readdirSync(dir)[0]);
  fs.writeFileSync(path.join(sub,'.tmp-partial'),'partial');
  assert.equal(invoke(a.root,'recall').recent.length,1);
  fs.writeFileSync(path.join(sub,archive.entries[0].id+'.json'),'{');
  invoke(a.root,'record',deferred,2);
  invoke(a.root,'recall',undefined,2);
});

native('프로젝트 밖으로 연결한 상태 폴더에 기록하지 않는다',t=>{
  const cfg=setup(t),other=setup(t);
  fs.mkdirSync(cfg.stateDir,{recursive:true});
  try {
    fs.symlinkSync(other.root,path.join(cfg.stateDir,'memory-v1'),process.platform==='win32'?'junction':'dir');
  } catch(error) {
    if(error.code==='EPERM') return t.skip('연결점 생성 권한 없음');
    throw error;
  }
  const before=fs.readdirSync(other.root);
  assert.throws(()=>execute('record',{root:cfg.root,target,event:deferred}));
  assert.deepEqual(fs.readdirSync(other.root),before);
});

native('두 등록 파일을 담은 설치 사본은 Rust를 호출하고 실행 파일 손실 시 조용히 전환하지 않는다',t=>{
  const cfg=setup(t);
  const build=run(rootDir,'package-engine',[]);
  assert.equal(build.status,0,build.stderr);
  const dir=path.join(cfg.root,'installed');
  const read=name=>JSON.parse(fs.readFileSync(path.join(build.stdout.trim(),name),'utf8'));
  const {hashes}=read('siloroot-build.json');
  assert(!Object.keys(hashes).some(name=>/^(?:\.siloroot|test|target|relay)\//.test(name)));
  for(const name of [...Object.keys(hashes),'siloroot-build.json']){
    const from=path.join(build.stdout.trim(),name);
    const file=write(dir,name,fs.readFileSync(from));
    if(name.startsWith('bin/')) fs.chmodSync(file,0o755);
  }
  for(const config of ['hooks/hooks.json','hooks/codex-hooks.json','hooks/codex-command-fallback.json']){
    const hook=read(config).hooks.PreToolUse.flatMap(group=>group.hooks).find(h=>JSON.stringify(h).includes('guard.mjs'));
    const args=hook.args?.map(arg=>arg.replace('$'+'{CLAUDE_PLUGIN_ROOT}',dir));
    const request=config.includes('codex')?
      {tool_name:'apply_patch',tool_input:{command:'*** Begin Patch\n*** Update File: '+target+'\n@@\n-a\n+b\n*** End Patch'}}:
      {tool_name:'Edit',tool_input:{file_path:target}};
    const child=spawnSync(hook.command,args||[],{cwd:cfg.root,shell:!args,encoding:'utf8',timeout:6000,windowsHide:true,
      env:{...process.env,PLUGIN_ROOT:dir},input:JSON.stringify({...request,hook_event_name:'PreToolUse',cwd:cfg.root,session_id:'package'})});
    assert.equal(child.status,0,child.stderr);
    assert.match(JSON.parse(child.stdout).hookSpecificOutput.additionalContext,/"lines":\[9,10\]/);
  }
  const brief=()=>run(dir,'brief',[cfg.root,'--target',target]);
  assert.equal(JSON.parse(brief().stdout).engine,'rust');
  const explain=()=>run(dir,'brief',[cfg.root,'--target',target,'--audience','customer']);
  const customer=JSON.parse(explain().stdout);
  assert.equal(customer.audience,'customer');
  assert.equal(customer.facts.deployment,'unverified');
  assert.ok(!JSON.stringify(customer).includes(target));
  const exe=Object.keys(hashes).find(name=>name.startsWith('bin/'));
  fs.renameSync(path.join(dir,exe),path.join(dir,'disabled'));
  assert.equal(brief().status,2);
  assert.equal(explain().status,2);
  fs.renameSync(path.join(dir,'siloroot-build.json'),path.join(dir,'unpacked.json'));
  assert.equal(brief().status,2);
  fs.renameSync(path.join(dir,'disabled'),path.join(dir,exe));
  assert.equal(brief().status,2);
  fs.renameSync(path.join(dir,'unpacked.json'),path.join(dir,'siloroot-build.json'));
  assert.equal(JSON.parse(brief().stdout).engine,'rust');
  // Only an unbuilt source tree contains the compatibility implementation.
  fs.renameSync(path.join(dir,exe),path.join(dir,'disabled'));
  fs.renameSync(path.join(dir,'siloroot-build.json'),path.join(dir,'unpacked.json'));
  fs.copyFileSync(path.join(rootDir,'lib/source-only.cjs'),path.join(dir,'lib/source-only.cjs'));
  const legacy=JSON.parse(brief().stdout);
  assert.equal(explain().status,2);
  assert.equal(legacy.engine,'legacy');
  assert.deepEqual(legacy.candidates.map(c=>c.path),[rule]);
});
