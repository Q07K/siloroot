// SiloRoot 작업 트리에서 node <이 파일> 로 실행. 실제 모델과 설치본은 실행하지 않는다.
import fs from 'node:fs';
import assert from 'node:assert/strict';
import test from 'node:test';
import path from 'node:path';
import os from 'node:os';
import {pathToFileURL} from 'node:url';
import {execFile,execFileSync,spawnSync} from 'node:child_process';
import {generateKeyPairSync} from 'node:crypto';

const repo=process.cwd(), join=path.join;
const lib=name=>import(pathToFileURL(join(repo,'lib',name+'.mjs')));
const {writeConfig,loadConfig,pluginVersion}=await lib('config');
const {guard}=await lib('decision-guard');
const {inspectWorkspace}=await lib('task-context');
const {EXCLUDE_LINES_V3}=await lib('workspace-sync');
const {fingerprint}=await lib('decision-approval');
const {template,preparePolicy,diagnose,consistency}=await lib('team-checks');
const {impactAreas,teamFor}=await lib('workspace-policy');
const {publicId,extendBundle,verifyBundle,installTeam,localTeam}=await lib('team-trust');
const {resetTrail,readTrail,trailDir}=await lib('trail');
const base=fs.mkdtempSync(join(os.tmpdir(),'sra-')), original=os.userInfo;
const home=join(base,'dummy');
os.userInfo=()=>({homedir:home});
const data=[];
const check=(label,ok,observed)=>data.push({label,ok:!!ok,observed});
const write=(file,text)=>{fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,text);return file};
const git=(c,...args)=>execFileSync('git',['-c','core.autocrlf=false',...args],{cwd:c.root,encoding:'utf8',windowsHide:true});
function space(name,init=false){
 const root=join(base,name);
 writeConfig(root,{layout:'wrapped',mode:'project',schema:4,plugin:pluginVersion()});
 const c=loadConfig(root);fs.mkdirSync(join(c.docsRoot,'shared'));
 if(init){git(c,'init','--quiet');write(join(root,'.git/info/exclude'),EXCLUDE_LINES_V3.join('\n')+'\n')}
 return c;
}
const rule=(cfg,title,scope,id='',name='rule')=>write(join(cfg.docsRoot,'shared/decisions',name+'.md'),
 ['---','type: decision','status: 확정','created: 2026-01-01',...(id?['policy_id: '+id]:[]),'---','# '+title,
 '<!-- siloroot:applies '+JSON.stringify({path:scope,action:'edit'})+' -->',''].join('\n'));
const teamFile=c=>join(c.docsRoot,'shared/team.json');
const pair=()=>generateKeyPairSync('ed25519').privateKey;
const key=pair(),pin=(repo='origin')=>({id:'test',repo,key:publicId(key),version:0});
const sign=(policy,prev=null,signer=key)=>extendBundle(prev,policy,signer,pin());
function install(c,b,id=pin()){
 const {head}=verifyBundle(b,id);
 return installTeam(c,b,id,fingerprint([id.id,id.key,id.repo,head]));
}
const prepare=(cfg,seed=template('test','origin'))=>preparePolicy(cfg,'origin',seed);
const query=async(c,target)=>{
 const {index}=await inspectWorkspace(c,{scope:'shared',policyTargets:[target]});
 const r=index.policy({target,scope:'shared',action:'edit'});
 return {titles:r.required.map(d=>d.title),errors:r.unresolved.map(d=>d.reason)};
};
const hook=(c,s,tool,file)=>({cwd:c.root,session_id:s,hook_event_name:tool?'PreToolUse':'Stop',tool_name:tool,
 tool_input:tool==='apply_patch'?{command:'*** Begin Patch\n*** Update File: '+file+'\n@@\n-a\n+b\n*** End Patch'}:
 tool==='Bash'?{command:'build-project'}:{file_path:file}});
const verdict=x=>x?.hookSpecificOutput?.permissionDecision??x?.decision??(x?.systemMessage?'notice':'silent');
const cli=(cfg,script,args,s,stdin)=>{
 const env={...process.env}; for(const k of ['CODEX_THREAD_ID','CLAUDE_SESSION_ID','CLAUDE_PROJECT_DIR']) delete env[k];
 if(s) env[s.startsWith('cx')?'CODEX_THREAD_ID':'CLAUDE_SESSION_ID']=s;
 const r=spawnSync(process.execPath,[join(repo,'scripts',script+'.mjs'),...args],{cwd:cfg.root,input:JSON.stringify(stdin??{}),encoding:'utf8',env,windowsHide:true,timeout:15000});
 if(![0,4].includes(r.status))throw Error(script+': '+(r.error||r.stderr));
 return r.stdout.trim()?JSON.parse(r.stdout):null;
};
const context=(cfg,target,s,...extra)=>cli(cfg,'context',['.','policy','--scope','shared','--target',target,...extra],s);
const invoke=(cfg,s,tool,file)=>verdict(cli(cfg,'guard',[],s,hook(cfg,s,tool,file)));
const denied=async(...args)=>verdict(await guard(hook(...args)))==='deny';
try{
 // 동일한 작업 공간에서 독립된 Codex 및 Claude 세션의 훅을 교대로 실행한다.
 const a=space('mixed'),sub=space('mixed/pkg'), file=write(join(sub.root,'src/x.ts'),'a');
 const common=rule(a,'global','pkg/'),local=rule(sub,'local','src/');
 const rootCtx=context(a,'pkg/src/x.ts','cx-1','--watch'),subCtx=context(sub,'src/x.ts','cc-1','--watch');
 const titles=[rootCtx,subCtx].map(r=>r.required.map(d=>d.title));
 check('01 same layered rules',titles.every(t=>t.join()==='global,local'),titles);
 const normal=[invoke(a,'cx-1','apply_patch',file),invoke(sub,'cc-1','Edit',file)];
 check('02 same-session reads',normal.every(v=>v==='silent'),normal);
 const cold=[invoke(a,'cx-2','apply_patch',file),invoke(sub,'cc-2','Edit',file)];
 check('03 separate sessions need their own reads',cold.every(v=>v==='deny'),cold);
 const cross=[invoke(sub,'cx-1','apply_patch',file),invoke(a,'cc-1','Edit',file)];
 check('04 same user same target after cwd change',cross.every(v=>v==='silent'),cross);
 fs.appendFileSync(common,'updated\n');
 const watches=[context(a,'pkg/src/x.ts','cx-1','--check').status,context(sub,'src/x.ts','cc-1','--check').status];
 check('05 parent change notification in both watches',watches.every(x=>x==='changed'),watches);
 const protectedFiles=[invoke(a,'cx-1','apply_patch',local),invoke(sub,'cc-1','Edit',common)];
 check('06 protected edits rejected both ways',protectedFiles.every(x=>x==='deny'),protectedFiles);
 const tr=space('turn'),f=write(join(tr.root,'src/x.ts'),'a');
 rule(tr,'scope','src/');
 resetTrail(tr,'cx-old');resetTrail(tr,'cc-new');
 context(tr,'src/x.ts',undefined);
 const receipts=['cx-old','cc-new'].map(s=>readTrail(join(trailDir(tr),s+'.jsonl')).length);
 const other=invoke(tr,'cc-new','Edit',f);
 check('07 unattributed lookup must not clear a different session',other==='deny',{receipts,other});
 const stale=space('stale'),sd=rule(stale,'old','src/'),sf=write(join(stale.root,'src/y.ts'),'a');
 context(stale,'src/y.ts','cx-stale');
 fs.appendFileSync(sd,'changed requirement\n');
 const staleResult=invoke(stale,'cx-stale','apply_patch',sf);
 check('08 changed single-workspace rule requires another read',staleResult==='deny',staleResult);
 const signed=space('signed',true),sc=write(join(signed.root,'src/conflict.ts'),'a');
 const p=await prepare(signed);
 p.areas[0].paths=['src'];
 p.rules=[{area:'*',mode:'locked',id:'format',text:'Use format A'},{area:'service',mode:'local',id:'format',text:'Use format B'}];
 const b=sign(p);install(signed,b);
 const editResults=[await denied(signed,'cx-3','apply_patch',sc),await denied(signed,'cc-3','Edit',sc)];
 check('09 conflicting edits rejected',editResults.every(Boolean),editResults);
 const before=verdict(await guard(hook(signed,'cx-4','Bash')));
 write(sc,'b'); // 외부 빌드 결과를 격리 사본에만 반영한다.
 const after=verdict(await guard(hook(signed,'cx-4')));
 check('10 stop detects shell changes to conflicted file',after==='block',{before,after});
 const policyDoc=(await query(signed,'src/instructions.md')).titles;
 const policyCode=(await query(signed,'src/normal.ts')).titles;
 const mdDenied=await denied(signed,'cc-4','Edit',join(signed.root,'src/instructions.md'));
 check('11 same global rule on markdown and code',policyDoc.includes('format')&&mdDenied,{policyDoc,policyCode,mdDenied});
 const hidden=await denied(signed,'cx-hidden','apply_patch',join(signed.root,'.github/workflows/build.yml'));
 check('12 global read required in hidden code directories',hidden,{hidden});
 const clone=space('clone');write(teamFile(clone),JSON.stringify(b));
 check('13 untrusted clone refuses edits',await denied(clone,'cc-5','Edit',join(clone.root,'src/x.ts')),'before install');
 install(clone,b);
 const left=sign({...p,version:2,rules:[]},b),right=sign({...p,version:2,rules:[p.rules[0]]},b);
 install(signed,left);install(clone,right);
 let fork,rollback;
 try{install(clone,left)}catch(e){fork=e.teamCode}
 try{install(clone,b)}catch(e){rollback=e.teamCode}
 check('14 two independent release histories and rollback rejected',fork==='forked-history'&&rollback==='rollback',{fork,rollback});
 const staleFile=space('changed');
 const d=rule(staleFile,'approved','src/'),ver=await prepare(staleFile);
 install(staleFile,sign(ver));
 fs.unlinkSync(d);
 const missing=await query(staleFile,'src/a.ts'),missingDenied=await denied(staleFile,'cc-6','Edit',join(staleFile.root,'src/a.ts'));
 check('15 policy reports missing signed document',missing.errors.length>0,{missing,missingDenied});
 check('16 guard still detects missing signed document',missingDenied,missingDenied);

 const checked=space('diagnosis',true);
 rule(checked,'Limit 10','src/only.ts','limit','one');rule(checked,'Limit 20','src/only.ts','limit','two');
 const cp=await prepare(checked);install(checked,sign(cp));git(checked,'add','--','.siloroot/shared');
 const report=await diagnose(checked),exact=await query(checked,'src/only.ts');
 const refused=await denied(checked,'cx-7','apply_patch',join(checked.root,'src/only.ts'));
 check('17 doctor notices file-specific conflicts',!report.ok && exact.errors.length>0,{doctor:report.ok,issues:report.issues,exact,refused});
 const producer=space('producer',true),consumer=space('consumer',true);
 const multi=await preparePolicy(consumer,'consumer',await prepare(producer));
 multi.areas=[{id:'producer',repo:'origin',paths:['api'],dependsOn:[]},{id:'consumer',repo:'consumer',paths:['src'],dependsOn:['producer']}];
 multi.rules=[{area:'*',id:'common',mode:'locked',text:'Standard'}];
 const first=sign(multi);install(producer,first);install(consumer,first,pin('consumer'));
 for(const c of [producer,consumer])git(c,'add','--','.siloroot/shared');
 const state=teamFor(producer),direct=impactAreas(state,'api/schema.json'),explicit=impactAreas(state,'policy:common'),byPath=impactAreas(state,'.siloroot/shared/team.json');
 check('18 code dependency impact across repositories',direct.affected.length===2,direct.affected.map(x=>x.repo));
 check('19 explicit policy id impact',explicit.affected.length===2,explicit.affected.map(x=>x.repo));
 check('20 shared policy file impact',byPath.affected.length===2,byPath.affected.map(x=>x.repo));
 const producer1=await diagnose(producer),consumer1=await diagnose(consumer);
 check('21 two enrolled repos pass when synchronized',consistency([producer1,consumer1]).ok,[producer1.issues,consumer1.issues]);
 check('22 detect missing second repository in submitted reports',!consistency([producer1]).ok,{singleReport:consistency([producer1])});
 const next=sign({...multi,version:2,rules:[{...multi.rules[0],text:'Updated standard'}]},first);
 install(producer,next);
 const producer2=await diagnose(producer);
 const gitVersion=JSON.parse(git(producer,'show',':.siloroot/shared/team.json')).releases.length;
 check('23 local installation differs from Git index',!producer2.ok,{doctor:producer2.ok,localVersion:producer2.version,gitVersion});
 const compareOld=consistency([producer2,consumer1]);
 check('24 detect two submitted versions',compareOld.issues.some(x=>x.mismatches.includes('version')),compareOld);
 write(teamFile(consumer),JSON.stringify(next));
 let pending;
 try{localTeam(consumer)}catch(e){pending=e.teamCode}
 const blocked=await denied(consumer,'cc-b','Edit',join(consumer.root,'src/app.ts'));
 check('25 policy update without local acceptance stops edit',pending==='pending-release'&&blocked,{pending,blocked});
 install(consumer,next,pin('consumer'));
 const consumer2=await diagnose(consumer),unpublished=consistency([producer2,consumer2]);
 check('26 unpublished matching copies do not prove distribution',!unpublished.ok,{compare:unpublished.ok,gitVersions:[gitVersion,JSON.parse(git(consumer,'show',':.siloroot/shared/team.json')).releases.length]});
 const own=space('owner'),member=pair();
 const orig=await prepare(own);
 orig.delegates=[{key:publicId(member),areas:['service']}];
 const genesis=sign(orig);
 let rejected;
 try{sign({...orig,version:2,rules:[{area:'*',mode:'locked',text:'Altered rule',id:'global'}]},genesis,member)}catch(e){rejected=e.teamCode}
 check('27 delegate cannot approve global changes',rejected==='not-authorized',rejected);
 const okLocal=sign({...orig,version:2,rules:[{area:'service',mode:'local',text:'Local rule',id:'own'}]},genesis,member);
 check('28 delegate can approve local changes',verifyBundle(okLocal,pin()).version===2,okLocal.releases.length);
 const plan=space('private-settings',true);
 rule(plan,'config','src/');
 write(join(plan.docsRoot,'guard.json'),JSON.stringify({version:1,checks:[{rule:'shared/decisions/rule.md',target:'src/settings.json',keys:['endpoint'],equals:'LOCAL_SETTING_FIXTURE'}]}));
 const prepared=await prepare(plan);
 const inDraft=JSON.stringify(prepared).includes('LOCAL_SETTING_FIXTURE');
 check('29 local-only check values stay out of initial share draft without explicit selection',!inDraft,{gitIgnored:!!git(plan,'check-ignore','.siloroot/guard.json').trim(),inDraft});
 const fresh=space('onboarding',true);
 write(teamFile(fresh),JSON.stringify(first));fs.unlinkSync(join(fresh.docsRoot,'config.json'));
 const onboarding=cli(fresh,'guard',[], 'cx-new',hook(fresh,'cx-new','Bash'));
 const readOnly=cli(fresh,'guard',[], 'cx-new',{...hook(fresh,'cx-new','Bash'),tool_input:{command:'git status'}});
 check('30 read-only diagnostics available on first checkout',verdict(readOnly)!=='deny',{first:verdict(onboarding),readOnly:verdict(readOnly),reason:readOnly?.hookSpecificOutput?.permissionDecisionReason});

 const conc=space('parallel');
 const fa=write(join(conc.root,'one/x.ts'),'a'),fb=write(join(conc.root,'two/x.ts'),'b');
 const da=rule(conc,'first','one/','','a');rule(conc,'second','two/','','b');
 const runAtOnce=(s,target,mode)=>new Promise((resolve,reject)=>{
   const env={...process.env};delete env.CODEX_THREAD_ID;delete env.CLAUDE_SESSION_ID;delete env.CLAUDE_PROJECT_DIR;
   env[s.startsWith('cx')?'CODEX_THREAD_ID':'CLAUDE_SESSION_ID']=s;
   execFile(process.execPath,[join(repo,'scripts/context.mjs'),'.','policy','--scope','shared','--target',target,mode],
    {cwd:conc.root,windowsHide:true,env,timeout:15000},(e,stdout)=>{if(e)reject(e);else resolve(JSON.parse(stdout))});
 });
 const both=mode=>Promise.all([runAtOnce('cx-a','one/x.ts',mode),runAtOnce('cc-b','two/x.ts',mode)]);
 const reads=await both('--watch');
 const allowA=invoke(conc,'cx-a','apply_patch',fa),allowB=invoke(conc,'cc-b','Edit',fb);
 const denyB=invoke(conc,'cx-a','apply_patch',fb),denyA=invoke(conc,'cc-b','Edit',fa);
 check('31 concurrent sessions with explicit IDs keep reads separate',
  allowA==='silent'&&allowB==='silent'&&denyA==='deny'&&denyB==='deny'&&reads.every(x=>x.watching),{allowA,allowB,denyA,denyB});
 fs.appendFileSync(da,'v2\n');
 const watchOut=(await both('--check')).map(x=>x.status);
 check('32 concurrent watches only update the affected session',watchOut.join()==='changed,unchanged',watchOut);
 const alt=join(conc.root,'TWO/x.ts');
 if(fs.existsSync(alt)&&fs.realpathSync.native(alt).toLowerCase()===fs.realpathSync.native(fb).toLowerCase()){
   const normal=invoke(conc,'cc-case','Edit',fb),other=invoke(conc,'cc-case','Edit',alt);
   check('33 same physical file with different directory case',normal===other&&other==='deny',{normal,other});
 }
 const dual=space('dual');
 rule(dual,'Use CSV','src/','format');
 const dualP=await prepare(dual);
 dualP.rules=[{area:'*',id:'format',mode:'locked',text:'Use CSV'}];
 install(dual,sign(dualP));
 const duplicate=await query(dual,'src/export.ts');
 check('34 same policy ID with matching document title and team rule',!duplicate.errors.length,duplicate);
 const workspace=space('multiple-clones',true);
 const ownerA=pair(),ownerB=pair();
 const v1=await prepare(workspace);v1.delegates=[ownerA,ownerB].map(k=>({key:publicId(k),areas:['service']}));
 const shared1=sign(v1);
 const second=space('peer',true);
 install(workspace,shared1);install(second,shared1);
 const branch=(k,id)=>sign({...v1,version:2,rules:[{id,text:'reviewed',mode:'local',area:'service'}]},shared1,k);
 const releaseA=branch(ownerA,'logging'),releaseB=branch(ownerB,'timing');
 install(workspace,releaseA);install(second,releaseB);
 for(const c of [workspace,second])git(c,'add','--','.siloroot/shared');
 const repA=await diagnose(workspace),repB=await diagnose(second);
 const discrepancy=consistency([repA,repB]);
 check('35 two v2 releases with different histories are distinguished',repA.ok&&repB.ok&&!discrepancy.ok&&discrepancy.issues[0].mismatches.includes('head'),discrepancy);
 const proposal={...v1,version:3,rules:[...releaseA.releases[1].body.policy.rules,...releaseB.releases[1].body.policy.rules]};
 const linear=sign(proposal,releaseA);
 assert.throws(()=>install(second,linear),/forked-history/);
 assert.throws(()=>extendBundle(releaseA,proposal,ownerA,pin(),releaseB),/not-authorized/);
 const merged=extendBundle(releaseA,proposal,key,pin(),releaseB);
 install(workspace,merged);
 let mergeError;
 try{install(second,merged)}catch(e){mergeError=e.teamCode}
 check('36 independently pinned branches can converge on a reviewed combined release',!mergeError,{first:localTeam(workspace).version,second:localTeam(second).version,mergeError});

}finally{
 os.userInfo=original;
 fs.rmSync(base,{recursive:true,force:true});
}
for (const row of data) test(row.label,()=>assert.ok(row.ok,JSON.stringify(row.observed)));
