import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {generateKeyPairSync} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {loadConfig,writeConfig,pluginVersion} from '../lib/config.mjs';
import {guard,snapshot} from '../lib/decision-guard.mjs';
import {workBrief} from '../lib/work-brief.mjs';
import {nativeAvailable} from '../lib/native.mjs';
import {inspectWorkspace} from '../lib/task-context.mjs';
import {startWatch,prepareWatch,withText} from '../lib/policy-watch.mjs';
import {fingerprint,approvalDir,readTrusted} from '../lib/decision-approval.mjs';
import {enroll,enrollment} from '../lib/decision-reviewer.mjs';
import {EXCLUDE_LINES_V3} from '../lib/workspace-sync.mjs';
import {ancestors,family,impactAreas,resolveTeam,teamFor} from '../lib/workspace-policy.mjs';
import {template,preparePolicy,diagnose,consistency,teamOverview} from '../lib/team-checks.mjs';
import {publicId,extendBundle,verifyBundle,installTeam,localTeam,validatePolicy,signRelease} from '../lib/team-trust.mjs';

const join=path.join;
const script=name=>fileURLToPath(new URL('../scripts/'+name+'.mjs',import.meta.url));
const write=(file,content)=>{
  fs.mkdirSync(path.dirname(file),{recursive:true});
  fs.writeFileSync(file,content);
  return file;
};
function setup(t) {
  const base=fs.realpathSync.native(fs.mkdtempSync(join(os.tmpdir(),'srt-')));
  t.after(()=>fs.rmSync(base,{recursive:true,force:true}));
  t.mock.method(os,'userInfo',()=>({homedir:join(base,'user')}));
  return (name,git=false)=>{
    const root=join(base,name);
    writeConfig(root,{layout:'wrapped',mode:'project',schema:4,plugin:pluginVersion()});
    fs.mkdirSync(join(root,'.siloroot/shared'));
    if (git) {
      execFileSync('git',['init','--quiet'],{cwd:root,windowsHide:true});
      write(join(root,'.git/info/exclude'),EXCLUDE_LINES_V3.join('\n')+'\n');
    }
    return loadConfig(root);
  };
}
const rule=(cfg,title,scope='',id='',type='decision')=>write(join(cfg.docsRoot,'shared',type+'s','same.md'),
  ['---','type: '+type,'status: '+(type==='decision'?'확정':'사용 중'),'created: 2026-10-01',
    ...(id?['policy_id: '+id]:[]),'---','# '+title,scope?'<!-- siloroot:applies '+JSON.stringify({path:scope,action:'edit'})+' -->':'',''].join('\n'));
const task=target=>({target,action:'edit',scope:'shared'});
async function lookup(cfg,target) {
  const {index}=await inspectWorkspace(cfg,{scope:'shared',policyTargets:[target]});
  return {index,policy:index.policy(task(target))};
}
const hook=(cfg,file,tool_name='Edit')=>guard({cwd:cfg.root,session_id:'one',hook_event_name:'PreToolUse',tool_name,
  tool_input:{file_path:file,command:'*** Begin Patch\n*** Update File: '+file+'\n@@\n-a\n+b\n*** End Patch'}});
const denied=out=>assert.equal(out?.hookSpecificOutput?.permissionDecision,'deny');
const pair=()=>generateKeyPairSync('ed25519').privateKey;
const pinFor=(key,repo='origin')=>({id:'test',key:publicId(key),version:0,repo});
const claim=rows=>'<!-- siloroot:claim {"id":"csv.rows","version":1,"state":"adopted"} -->\n- '+rows+'행\n';
async function signCsv(cfg) {
  const key=pair(),pin=pinFor(key);
  const policy=await preparePolicy(cfg,'origin',template('test','origin'));
  install(cfg,extendBundle(null,policy,key,pin),pin);
}
test('CSV | 상하위의 같은 명제는 조회 위치와 무관하게 충돌한다',{skip:!nativeAvailable()},async t=>{
  const make=setup(t),top=make('root'),web=make('root/web');
  const file=write(join(web.root,'src/settings.json'),'{}');
  fs.appendFileSync(rule(top,'상위','web/src/'),'## 결정\n'+claim(3000));
  fs.appendFileSync(rule(web,'하위','src/'),'## 결정\n'+claim(5000));
  await signCsv(top);
  for(const [cfg,target] of [[top,'web/src/settings.json'],[web,'src/settings.json']]) {
    const report=await workBrief(cfg,{target,hops:2});
    assert.deepEqual(report.claims.map(c=>c.state),['conflict','conflict']);
    assert.ok(report.blockers.includes('claim-conflict'));
    assert.equal(report.workState.state,'blocked');
    assert.match((await hook(cfg,file)).hookSpecificOutput.permissionDecisionReason,/claim-conflict/);
  }
});
test('CSV | 두 채택 문장을 읽은 뒤에도 편집을 차단한다',{skip:!nativeAvailable()},async t=>{
  const cfg=setup(t)('same'),target='src/settings.json';
  fs.appendFileSync(rule(cfg,'한도','src/'),'## 결정\n'+claim(3000)+claim(5000));
  const file=write(join(cfg.root,target),'{}');
  await signCsv(cfg);
  const {index,policy}=await lookup(cfg,target);
  startWatch(cfg,'one',task(target),index,policy);
  appendTrail(cfg,'one',[{kind:'read',path:'shared/decisions/same.md',source:'policy'}]);
  for(const tool of ['Edit','apply_patch']) {
    const decision=await hook(cfg,file,tool);
    denied(decision);
    assert.match(decision.hookSpecificOutput.permissionDecisionReason,/claim-conflict/);
  }
});
test('CSV | 깨진 참조를 읽어도 충돌하거나 검증할 수 없는 편집은 거부한다',{skip:!nativeAvailable()},async t=>{
  const cfg=setup(t)('broken'),target='src/settings.json';
  fs.appendFileSync(rule(cfg,'한도','src/'),'## 결정\n'+claim(3000)+claim(5000)+'\n<!-- siloroot:depends shared/decisions/missing.md -->\n');
  const file=write(join(cfg.root,target),'{}');
  await signCsv(cfg);
  const {index,policy}=await lookup(cfg,target);
  assert.ok(index.issuesFor(target,'edit').length);
  startWatch(cfg,'one',task(target),index,policy);
  appendTrail(cfg,'one',[{kind:'read',path:'shared/decisions/same.md',source:'policy'}]);
  for(const tool of ['Edit','apply_patch']) denied(await hook(cfg,file,tool));
});
function install(cfg,bundle,pin) {
  const {head}=verifyBundle(bundle,pin);
  return installTeam(cfg,bundle,pin,fingerprint([pin.id,pin.key,pin.repo,head]));
}

test('같은 이름의 상하위 규칙, 경로 기준 선택, 형제와 별도 Git 경계, 추적',async t=>{
  const make=setup(t), root=make('a'), sub=make('a/suite/mod'), sibling=make('a/other'), separate=make('a/suite/independent',true);
  const file=rule(root,'common','suite/'); rule(sub,'local','lib/'); rule(sibling,'other','lib/'); rule(separate,'another','lib/');
  write(join(root.docsRoot,'private/conventions/secret.md'),'private');
  assert.equal(family(root).length,3);
  assert.equal(ancestors(join(separate.root,'a/b')).length,1);
  await assert.rejects(lookup(root,'suite/independent/lib/a.ts'),/repository-boundary/);
  for (const [cfg,target] of [[root,'suite/mod/lib/a.ts'],[sub,'lib/a.ts']]) {
    const {index,policy}=await lookup(cfg,target);
    assert.deepEqual(policy.required.map(r=>r.title),['common','local']);
    assert.equal(new Set(policy.required.map(r=>r.path)).size,2);
    assert.deepEqual(policy.required.map(r=>withText(index,r).text.split('# ')[1].split('\n')[0]),['common','local']);
    assert.ok(![...index.byPath.keys()].some(p=>p.includes('secret')));
  }
  const q=task('lib/a.ts'), {index,policy}=await lookup(sub,q.target);
  startWatch(sub,'one',q,index,policy);
  assert.equal((await prepareWatch(sub,'one',q)).changes.status,'unchanged');
  fs.appendFileSync(file,'changed');
  const update=await prepareWatch(sub,'one',q);
  assert.equal(update.changes.status,'changed');
  assert.match(update.changes.changed[0].text,/changed/);
  update.commit();
  assert.equal((await prepareWatch(sub,'one',q)).changes.status,'unchanged');
});

test('두 편집 도구의 교차 편집 및 종료 시 하위 문서 검사',async t=>{
  const make=setup(t), root=make('a'), sub=make('a/suite');
  const top=rule(root,'global','suite/'),child=rule(sub,'component','lib/');
  for (const tool of ['Edit','apply_patch']) {
    denied(await hook(root,child,tool));
    denied(await hook(sub,top,tool));
    denied(await hook({root:path.dirname(root.root)},child,tool));
  }
  fs.appendFileSync(child,'changed');
  assert.equal((await guard({cwd:root.root,session_id:'one',hook_event_name:'Stop'})).decision,'block');
});

test('시작 훅과 실제 context 명령은 공통 규칙과 대상 경로에 맞는 담당 규칙을 구분한다',async t=>{
  const make=setup(t), root=make('a'), sub=make('a/package'), dir=join(sub.root,'src');
  // 이 미등록 작업 공간은 실제 CLI 자식 프로세스와 같은 OS 사용자의 읽기 기록을 검사한다.
  t.mock.restoreAll();
  rule(root,'top-guide','','','convention');
  const scoped=rule(sub,'scoped-guide','src/','','convention');
  rule(root,'package-rule','package/');
  const file=write(join(dir,'lib.js'),'');
  const env={...process.env,CODEX_THREAD_ID:'one',CLAUDE_PROJECT_DIR:dir};
  const run=(name,...args)=>JSON.parse(execFileSync(process.execPath,[script(name),...args],{cwd:dir,env,encoding:'utf8',windowsHide:true}));
  const startup=run('conventions').hookSpecificOutput.additionalContext;
  assert.match(startup,/top-guide/);
  assert.doesNotMatch(startup,/scoped-guide/);
  denied(await hook(sub,file));
  const result=run('context','.','policy','--compact','--scope','shared','--target','lib.js');
  assert.equal(result.tasks[0].target,'src/lib.js');
  assert.equal(result.rules.length,3);
  assert.equal(await hook(sub,file),undefined);
  const mixed=run('context',root.root,'policy','--compact','--scope','shared','--target','package/src/lib.js',
    '--target','shared/decisions/same.md');
  assert.equal(mixed.tasks[0].required.length,3);
  assert.equal(await hook(root,file),undefined);
  fs.appendFileSync(scoped,'changed');
  denied(await hook(root,file));
});

test('기존 승인자 키로 서명하고 담당 문서가 영역 밖으로 적용되지 않도록 한다',async t=>{
  const cfg=setup(t)('a');
  rule(cfg,'local-only','','','convention');
  const password=Buffer.from('isolated-test-signer');
  await enroll(cfg,(await enrollment(cfg)).confirmation,password);
  const key=publicId(readTrusted(approvalDir(cfg.root),'public.pem'));
  const pin={id:'test',repo:'origin',key,version:0};
  const p=await preparePolicy(cfg,'origin',template('test','origin'));
  p.areas[0].paths=['area'];
  p.workspaces[0].documents[0].area='service';
  assert.throws(()=>signRelease(cfg,null,p,pin,Buffer.from('wrong')));
  const signed=signRelease(cfg,null,p,pin,password);
  install(cfg,signed,pin);
  assert.equal((await lookup(cfg,'area/a')).policy.required.length,1);
  assert.equal((await lookup(cfg,'other/x')).policy.required.length,0);
  assert.throws(()=>installTeam(cfg,signed,pin,'incorrect'),/review-changed/);
  fs.unlinkSync(join(cfg.docsRoot,'shared/team.json'));
  assert.throws(()=>localTeam(cfg),/missing-team/);
  denied(await hook(cfg,join(cfg.root,'area/a')));
});

test('공유 폴더만 복제한 상태와 서명 후 사라진 하위 작업 공간을 진단한다',async t=>{
  const make=setup(t), cfg=make('a',true), child=make('a/components/module'), key=pair(), pin=pinFor(key);
  rule(child,'child','src/');
  const p=await preparePolicy(cfg,'origin',template('test','origin'));
  install(cfg,extendBundle(null,p,key,pin),pin);
  assert.equal(teamFor(child).workspace.path,'components/module');
  fs.unlinkSync(join(child.docsRoot,'config.json'));
  const report=await diagnose(cfg);
  assert.ok(report.issues.some(r=>r.code==='missing-workspace-config'&&r.workspace==='components/module'));
  denied(await hook(cfg,join(child.root,'src/y')));
  fs.renameSync(child.docsRoot,join(child.root,'detached'));
  await assert.rejects(lookup(cfg,'components/module/src/y'),/missing-workspace/);
});

test('정책 식별자가 같은 상하위 문서가 다르면 명시적으로 검토 요청',async t=>{
  const make=setup(t), root=make('a'), sub=make('a/mod');
  rule(root,'first','mod/','rule-a'); rule(sub,'second','lib/','rule-a');
  const {policy}=await lookup(root,'mod/lib/x');
  assert.equal(policy.unresolved[0].reason,'policy-id-conflict');
  assert.match((await hook(sub,join(sub.root,'lib/x'))).hookSpecificOutput.permissionDecisionReason,/충돌/);
});

test('공통 고정 규칙과 담당 규칙의 충돌, 만료일이 있는 기본값 예외',async t=>{
  const cfg=setup(t)('a'), key=pair(), pin=pinFor(key);
  const p=await preparePolicy(cfg,'origin',template('test','origin'));
  p.areas[0].paths=['pkg'];
  p.rules=[
    {area:'*',id:'format',mode:'locked',text:'original'},
    {area:'service',id:'format',mode:'local',text:'other'},
    {area:'*',id:'limit',mode:'default',text:'10'},
    {area:'service',id:'limit',mode:'exception',text:'20',reason:'compatibility',until:'2026-03-01'}];
  install(cfg,extendBundle(null,p,key,pin),pin);
  const team=teamFor(cfg);
  assert.equal(resolveTeam(team,'pkg2/a').unresolved.length,0);
  assert.equal(resolveTeam(team,'pkg/a','2026-03-01').rules[1].text,'20');
  assert.equal(resolveTeam(team,'pkg/a','2026-03-02').rules[1].text,'10');
  const {policy}=await lookup(cfg,'pkg/a');
  assert.equal(policy.unresolved[0].reason,'team-policy-conflict');
  assert.match((await hook(cfg,join(cfg.root,'pkg/a'))).hookSpecificOutput.permissionDecisionReason,/충돌/);
  delete p.rules[3].reason;
  assert.throws(()=>validatePolicy(p),/invalid-exception/);
});

test('승인 이력 병합은 같은 시작점과 최상위 권한을 요구하고 양쪽 순서를 보존한다',()=>{
  const owner=pair(), member=pair(), pin=pinFor(owner);
  const p=template('test','origin');
  p.workspaces.push({repo:'origin',path:'',documents:[],checks:[]});
  p.delegates.push({key:publicId(member),areas:['service']});
  const first=extendBundle(null,p,owner,pin);
  const left=extendBundle(first,{...p,version:2},owner,pin);
  const reordered=Object.fromEntries(Object.entries({...p,version:2}).reverse());
  assert.throws(()=>extendBundle(first,reordered,member,pin),/not-authorized/);
  const right=extendBundle(first,{...p,version:2},member,pin);
  const next={...p,version:3};
  assert.throws(()=>extendBundle(left,next,member,pin,right),/not-authorized/);
  const unrelated=extendBundle(null,{...p,delegates:[]},owner,pin);
  assert.throws(()=>extendBundle(left,next,owner,pin,unrelated),/invalid-merge/);
  const merged=extendBundle(left,next,owner,pin,right);
  const head=b=>fingerprint(b.releases.at(-1).body);
  const state=verifyBundle(merged,{...pin,version:2,head:head(right)});
  assert.deepEqual([...state.history],[first,left,right,merged].map(head));
  assert.throws(()=>verifyBundle(merged,{...pin,version:2,head:head(unrelated)}),/forked-history/);
});

test('팀 승인 이력은 복제본 간 이동 가능하고 위임 범위, 변조, 분기 및 롤백을 검사한다',async t=>{
  const make=setup(t), cfg=make('a'), clone=make('b'), owner=pair(), member=pair(), pin=pinFor(owner);
  rule(cfg,'policy');const file=rule(clone,'policy');
  const p=await preparePolicy(cfg,'origin',template('test','origin'));
  p.workspaces[0].documents[0].area='service';
  p.delegates.push({key:publicId(member),areas:['service']});
  const first=extendBundle(null,p,owner,pin);
  install(cfg,first,pin);install(clone,first,pin);
  fs.appendFileSync(file,'amendment');
  denied(await hook(clone,join(clone.root,'x')));
  const changed=await preparePolicy(clone,'origin',{...p,version:2});
  changed.rules.push({id:'quota',area:'service',mode:'local',text:'20'});
  const next=extendBundle(first,changed,member,pin);
  assert.throws(()=>extendBundle(first,{...changed,delegates:[]},member,pin),/not-authorized/);
  assert.throws(()=>extendBundle(first,{...changed,rules:[{id:'quota',area:'*',mode:'locked',text:'30'}]},member,pin),/not-authorized/);
  assert.throws(()=>extendBundle(first,changed,pair(),pin),/not-authorized/);
  const fake=structuredClone(next);
  fake.releases[1].body.policy.rules[0].text='100';
  assert.throws(()=>verifyBundle(fake,pin),/invalid-signature/);
  write(join(clone.docsRoot,'shared/team.json'),JSON.stringify(next));
  assert.throws(()=>localTeam(clone),/pending-release/);
  install(clone,next,pin);
  assert.equal(localTeam(clone).version,2);
  assert.throws(()=>install(clone,first,pin),/rollback/);
  assert.throws(()=>install(clone,extendBundle(first,changed,owner,pin),pin),/forked-history/);
  assert.equal(localTeam(cfg).version,1);
  assert.equal(await hook(clone,join(clone.root,'x'),'Bash'),undefined);
  denied(await hook(clone,join(clone.docsRoot,'shared/team.json')));
});

test('다중 저장소 전이 영향과 팀별 진단, 공유 검사와 개인 설정 분리',async t=>{
  const make=setup(t), cfg=make('a',true), other=make('b',true), key=pair(), pin=pinFor(key);
  rule(cfg,'spec');
  write(join(cfg.docsRoot,'private/notes/my.md'),'local-only');
  const impl=write(join(cfg.root,'env.json'),'{"count":1}');
  const local=write(join(cfg.docsRoot,'guard.json'),JSON.stringify({version:1,checks:[
    {rule:'shared/decisions/same.md',target:'env.json',keys:['count'],equals:1}]}));
  let p=await preparePolicy(cfg,'origin',template('test','origin'),{includeChecks:true});
  p=await preparePolicy(other,'consumer',p);
  p.areas=[
    {id:'producer',repo:'origin',paths:['contracts'],dependsOn:['third']},
    {id:'second',repo:'consumer',paths:['api'],dependsOn:['producer']},
    {id:'third',repo:'consumer',paths:['tools'],dependsOn:['second']}];
  p.rules.push({id:'common',area:'*',mode:'locked',text:'standard'});
  assert.ok(!JSON.stringify(p).includes('local-only'));
  const bundle=extendBundle(null,p,key,pin);
  install(cfg,bundle,pin);install(other,bundle,pinFor(key,'consumer'));
  assert.ok((await diagnose(other)).issues.some(i=>i.code==='shared-not-tracked'));
  for (const c of [cfg,other]) execFileSync('git',['-c','core.autocrlf=false','add','--','.siloroot/shared'],{cwd:c.root,windowsHide:true});
  fs.unlinkSync(local);
  assert.equal((await snapshot(cfg)).checks.length,1);
  assert.deepEqual((await lookup(cfg,'env.json')).policy.required.map(r=>r.title),['spec','common']);
  const impact=impactAreas(teamFor(cfg),'contracts/a');
  assert.deepEqual(impact.direct,['producer']);
  assert.deepEqual(impact.affected.map(a=>a.id),['producer','second','third']);
  assert.equal(impactAreas(teamFor(other),'policy:common').direct.length,3);
  const a=await diagnose(cfg), b=await diagnose(other);
  assert.deepEqual(a.issues,[]);assert.deepEqual(b.issues,[]);
  assert.ok(consistency([a,b]).ok);
  assert.equal(consistency([a,{...b,version:99}]).ok,false);
  assert.equal(consistency([a,{...a,workspaces:[]}]).ok,false);
  write(impl,'{"count":0}');
  assert.ok((await diagnose(cfg)).issues.some(i=>i.code==='implementation'));
  write(local,'{"version":1,"checks":[]}');
  await assert.rejects(snapshot(cfg),/shadows/);
  write(join(other.root,'.git/info/exclude'),'');
  assert.ok((await diagnose(other)).issues.some(i=>i.code==='private-not-ignored'));
});

import {connect,publish,synchronization,exchange,confirmFreshness} from '../lib/team-sync.mjs';
import {tasks,updateTask,collaboration,findImplementations,editActivity} from '../lib/team-work.mjs';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {handleTrail} from '../lib/trail-handler.mjs';
import {appendTrail} from '../lib/trail.mjs';

test('분리된 작업 폴더에 서명 정책 발행, 관련 편집만 보류, 오프라인 및 변조 감지',async t=>{
  const make=setup(t),a=make('a'),b=make('b'),share=join(path.dirname(a.root),'shared');
  const key=pair(),pin=pinFor(key);
  fs.mkdirSync(share);
  const p=await preparePolicy(a,'origin',template('test','origin'));
  p.areas[0].paths=['src'];
  p.members=[{repo:'origin',id:'alpha'},{repo:'origin',id:'beta'}];
  const v1=extendBundle(null,p,key,pin);
  for (const cfg of [a,b]) {
    install(cfg,v1,pin);
    connect(cfg,'folder',share,true);
    assert.equal(synchronization(cfg).status,'unpublished');
  }
  publish(a);
  assert.equal(synchronization(b).status,'current');
  const alpha=await diagnose(a,'alpha'),beta=await diagnose(b,'beta');
  assert.deepEqual(alpha.issues,[]);
  assert.ok(consistency([alpha,beta]).ok);
  assert.ok(!consistency([alpha]).ok);
  const next={...p,version:2,rules:[{id:'quota',area:'service',mode:'local',text:'Limit 3'}]};
  install(a,extendBundle(v1,next,key,pin),pin);
  publish(a);
  const update=synchronization(b);
  assert.equal(update.status,'pending');
  let prompt;
  await handleTrail({session_id:'session-b'},{root:b.root,reset:true,publish:async v=>{prompt=v;}});
  assert.match(prompt.hookSpecificOutput.additionalContext,/pending/);
  assert.doesNotMatch(prompt.hookSpecificOutput.additionalContext,/Limit 3/);
  assert.ok(!JSON.stringify(update).includes('Limit 3'));
  const out=await hook(b,join(b.root,'src/item'));
  assert.match(out.hookSpecificOutput.permissionDecisionReason,/동기화/);
  assert.ok(!(await hook(b,join(b.root,'docs/x')))?.hookSpecificOutput?.permissionDecision);
  assert.equal(localTeam(b).version,1);
  install(b,update.bundle,pin);
  assert.equal(synchronization(b).status,'current');
  const dir=exchange(b,'releases');
  const file=join(dir,update.head+'.json');
  write(file,'{}');
  assert.equal(synchronization(b).status,'unavailable');
  denied(await hook(b,join(b.root,'docs/x')));
  fs.renameSync(share,share+'-offline');
  assert.equal(synchronization(b).status,'unavailable');
  connect(b,'local');
  assert.equal(synchronization(b).status,'local');
});

test('긴 발행 경로에서도 같은 버전은 재시도할 수 있고 다른 내용은 덮어쓰지 않는다',async t=>{
  const cfg=setup(t)('work'), key=pair(), pin=pinFor(key);
  const folder=join(path.dirname(cfg.root),'long-'.repeat(24));
  fs.mkdirSync(folder);
  const policy=await preparePolicy(cfg,'origin',template('test','origin'));
  const v1=extendBundle(null,policy,key,pin);
  const {head}=install(cfg,v1,pin);
  connect(cfg,'folder',folder,true);
  assert.deepEqual(publish(cfg),{published:head,version:1});
  const file=join(exchange(cfg,'releases'),head+'.json');
  assert.equal(fs.readFileSync(file,'utf8'),JSON.stringify(v1));
  assert.equal(publish(cfg).published,head);
  write(file,'{}');
  assert.throws(()=>publish(cfg),/publication-conflict/);
  assert.equal(fs.readFileSync(file,'utf8'),'{}');
});

test('기한은 조회나 같은 버전 재설치로 연장되지 않고 원본 지문 확인 후에만 갱신한다',async t=>{
  const make=setup(t),a=make('a'),key=pair(),pin=pinFor(key);
  const share=join(path.dirname(a.root),'share');
  fs.mkdirSync(share);
  const p=await preparePolicy(a,'origin',template('test','origin'));
  const b=extendBundle(null,p,key,pin);
  let time=Date.now();
  t.mock.method(Date,'now',()=>time);
  const {head}=install(a,b,pin);
  connect(a,'folder',share,true,{maxAge:60});
  publish(a);
  const report=await diagnose(a);
  assert.equal(consistency([report]).ok,true);
  time+=59999;
  assert.equal(synchronization(a).status,'current');
  install(a,b,pin);
  time++;
  assert.equal(synchronization(a).status,'expired');
  assert.equal(consistency([report]).ok,false);
  denied(await hook(a,join(a.root,'src/file')));
  assert.throws(()=>confirmFreshness(a,'0'.repeat(64)),/source-changed/);
  assert.equal(confirmFreshness(a,head).status,'current');
  time--;
  assert.equal(synchronization(a).status,'expired');
});

test('주 복제 경로가 정지해도 보조 경로로 도착한 발행은 기한 내 두 훅을 즉시 보류한다',async t=>{
  const make=setup(t),a=make('a'),b=make('b'),key=pair(),pin=pinFor(key);
  const base=path.dirname(a.root),coordination=join(base,'coordination');
  fs.mkdirSync(coordination);
  const p=await preparePolicy(a,'origin',template('test','origin'));
  const first=extendBundle(null,p,key,pin);
  for(const c of [a,b]){
    const share=c.root+'-mirror';
    fs.mkdirSync(share);
    install(c,first,pin);
    connect(c,'folder',share,true,{coordination});
    publish(c);
  }
  assert.equal(synchronization(b).status,'current');
  const second=extendBundle(first,{...p,version:2,rules:[{id:'limit',area:'service',mode:'local',text:'Limit 20'}]},key,pin);
  install(a,second,pin);
  publish(a);
  assert.equal(fs.readdirSync(exchange(b,'releases')).length,1);
  assert.equal(synchronization(b).status,'pending');
  for(const tool of ['Edit','apply_patch']) denied(await hook(b,join(b.root,'arbitrary/file'),tool));
  fs.renameSync(coordination,coordination+'-offline');
  assert.equal(synchronization(b).status,'missing');
  denied(await hook(b,join(b.root,'arbitrary/file')));
});

test('자동 작업 신호는 같은 경로만 감지하며 파일명·세션 원문을 남기지 않고 종료·만료 시 해제한다',async t=>{
  const make=setup(t),a=make('a'),b=make('b'),key=pair(),pin=pinFor(key);
  const share=join(path.dirname(a.root),'share');
  fs.mkdirSync(share);
  const p=await preparePolicy(a,'origin',template('test','origin'));
  const bundle=extendBundle(null,p,key,pin);
  let time=Date.now();
  t.mock.method(Date,'now',()=>time);
  for(const c of [a,b]){install(c,bundle,pin);connect(c,'folder',share);}
  const signal=(c,paths,stop=false)=>editActivity(c,teamFor(c),paths,'same-session',stop);
  const target=['package/confidential.ts'];
  assert.equal(signal(a,target).count,0);
  assert.equal(signal(b,['package/other.ts']).count,0);
  assert.equal(signal(b,target).count,1);
  const dir=exchange(a,'activity');
  for(const f of fs.readdirSync(dir))
    assert.doesNotMatch(fs.readFileSync(join(dir,f),'utf8'),/package|same-session|confidential/);
  signal(a,[],true);
  assert.equal(signal(b,target).count,0);
  time+=15*60*1000;
  assert.equal(signal(a,target).count,0);
  connect(b,'folder',share,true,{activity:false});
  assert.equal(signal(b,target).shared,false);
  assert.equal(signal(a,target).count,0);
});

test('Git 참조는 네트워크 없이 확인하고 작업 사본과 기준을 바꾸지 않는다',async t=>{
  const make=setup(t),cfg=make('g',true),key=pair(),pin=pinFor(key);
  const p=await preparePolicy(cfg,'origin',template('test','origin'));
  const bundle=extendBundle(null,p,key,pin);
  install(cfg,bundle,pin);
  const git=(...args)=>execFileSync('git',['-c','core.autocrlf=false',...args],{cwd:cfg.root,windowsHide:true,encoding:'utf8'});
  git('add','--','.siloroot/shared');
  const tree=git('write-tree').trim();
  const commit=git('-c','user.name=Fixture','-c','user.email=fixture@example.invalid','-c','commit.gpgSign=false',
    'commit-tree',tree,'-m','local fixture').trim();
  git('update-ref','HEAD',commit);
  connect(cfg,'git',tree);
  assert.equal(synchronization(cfg).status,'current');
  install(cfg,extendBundle(bundle,{...p,version:2},key,pin),pin);
  assert.equal(synchronization(cfg).status,'behind');
  assert.equal(localTeam(cfg).version,2);
  git('add','--','.siloroot/shared');
  assert.ok((await diagnose(cfg)).issues.some(i=>i.code==='uncommitted-release'));
  assert.throws(()=>connect(cfg,'git','--invalid'),/invalid-ref/);
});

test('명시한 대체 결정만 적용하고 이전 결정과 순환 이력을 검토한다',async t=>{
  const cfg=setup(t)('superseded');
  const first=rule(cfg,'before','src/','test');
  const original=fs.readFileSync(first,'utf8');
  const later=original.replace('# before','# after').replace('policy_id: test','policy_id: test\nsupersedes: shared/decisions/same.md');
  write(join(cfg.docsRoot,'shared/decisions/new.md'),later);
  assert.deepEqual((await lookup(cfg,'src/x')).policy.required.map(r=>r.title),['after']);
  assert.equal(fs.readFileSync(first,'utf8'),original);
  write(first,original.replace('policy_id: test','policy_id: test\nsupersedes: shared/decisions/new.md'));
  assert.ok((await lookup(cfg,'src/x')).policy.unresolved.some(u=>u.reason==='cyclicSupersedes'));
});

test('저장소 간 모듈과 계약, 구현 후보, 업무 인계와 개인·팀 기록 분리',async t=>{
  const make=setup(t),a=make('a'),b=make('b'),key=pair(),pin=pinFor(key);
  const share=join(path.dirname(a.root),'exchange');
  fs.mkdirSync(share);
  const p=await preparePolicy(b,'second',await preparePolicy(a,'origin',template('test','origin')));
  p.modules=[
    {id:'module1',repo:'origin',paths:['lib'],features:['feature1'],contracts:['send'],owners:['dev1']},
    {id:'module2',repo:'second',paths:['pkg'],dependsOn:['module1']}];
  const bundle=extendBundle(null,p,key,pin);
  install(a,bundle,pin);install(b,bundle,pinFor(key,'second'));
  for(const cfg of [a,b]) connect(cfg,'folder',share);
  publish(a);
  write(join(a.root,'lib/a.py'),'def send_now(value):\n  pass');
  write(join(a.docsRoot,'private/secret.py'),'def send_copy(): pass');
  const candidates=findImplementations(a,'send');
  assert.deepEqual(candidates.matches.map(m=>m.symbol),['send_now']);
  assert.equal(candidates.modules[0].id,'module1');
  const task={id:'ticket',feature:'feature1',owner:'dev1',paths:['lib/a.py'],status:'active',contracts:['send']};
  updateTask(a,task);
  assert.equal(tasks(b,{shared:true}).length,0);
  const initial=updateTask(a,task,[],true);
  const result=collaboration(b,['pkg/x.ts'],{contracts:['send']});
  assert.deepEqual(result.overlaps[0].reasons,['contract','module']);
  assert.match((await hook(b,join(b.root,'pkg/x.ts'))).hookSpecificOutput.additionalContext,/ticket/);
  assert.throws(()=>updateTask(b,task,[],true),/stale-task/);
  assert.throws(()=>updateTask(a,{...task,handoff:{next:'private/notes/example.md'}},[initial.revision],true),/invalid/);
  const next=updateTask(a,{...task,status:'review',handoff:{done:'validation',failed:'test1',next:'review'}},[initial.revision],true);
  assert.equal(tasks(b,{shared:true})[0].task.handoff.failed,'test1');
  updateTask(b,{...task,owner:'dev2',status:'done'},[next.revision],true);
  assert.equal(tasks(a,{shared:true}).length,0);
  assert.equal(tasks(a).length,1);
});

test('독립 Node 프로세스 6개, 사용자 30명, 서로 다른 설치·동시 발행·인계 기록',async t=>{
  const make=setup(t),first=make('a'),key=pair(),pin=pinFor(key);
  const base=path.dirname(first.root),share=join(base,'exchange');
  fs.mkdirSync(share);
  const p=await preparePolicy(first,'origin',template('test','origin'));
  const bundle=extendBundle(null,p,key,pin);
  install(first,bundle,pin);connect(first,'folder',share);
  const configs=Array.from({length:30},(_,i)=>make('client'+i).root);
  const file=write(join(base,'fixture.json'),JSON.stringify({configs,share,pin,bundle}));
  const worker=String.raw`
    import fs from 'node:fs';
    import path from 'node:path';
    import os from 'node:os';
    import {loadConfig} from './lib/config.mjs';
    import {verifyBundle,installTeam} from './lib/team-trust.mjs';
    import {connect,publish} from './lib/team-sync.mjs';
    import {updateTask} from './lib/team-work.mjs';
    import {fingerprint} from './lib/decision-approval.mjs';
    import {setTimeout as wait} from 'node:timers/promises';
    const {configs,share,pin,bundle}=JSON.parse(fs.readFileSync(process.argv[1],'utf8'));
    const n=Number(process.argv[2]);
    fs.writeFileSync(path.join(share,'ready'+n),'');
    for(let i=0;fs.readdirSync(share).filter(x=>x.startsWith('ready')).length<6;i++){
      if(i>600)throw Error('barrier');await wait(50);
    }
    for(let i=n;i<configs.length;i+=6) {
      const cfg=loadConfig(configs[i]);
      os.userInfo=()=>({homedir:path.join(path.dirname(cfg.root),'user'+i)});
      const {head}=verifyBundle(bundle,pin);
      installTeam(cfg,bundle,pin,fingerprint([pin.id,pin.key,pin.repo,head]));
      connect(cfg,'folder',share);publish(cfg);
      updateTask(cfg,{id:'t'+i,owner:'u'+i,feature:'f'+i,paths:['shared-source/impl.ts'],status:'active'},[],true);
      try {updateTask(cfg,{id:'same',owner:'u'+i,feature:'same',paths:['same'],status:'active'},[],true);}
      catch(e){if(e.teamCode!=='stale-task')throw e;}
    }
  `;
  const children=await Promise.allSettled(Array.from({length:6},(_,i)=>promisify(execFile)(process.execPath,
    ['--input-type=module','-e',worker,file,String(i)],{windowsHide:true,timeout:60000})));
  for(const c of children) if(c.status==='rejected') throw c.reason;
  const rows=tasks(first,{shared:true});
  assert.equal(new Set(rows.filter(r=>r.task.id!=='same').map(r=>r.task.owner)).size,30);
  assert.equal(synchronization(first).status,'current');
  const competing=rows.filter(r=>r.task.id==='same');
  assert.ok(competing.length>=1);
  if(competing.length>1) assert.ok(competing.every(r=>r.conflict));
  updateTask(first,{...competing[0].task,status:'done'},competing.map(r=>r.revision),true);
  assert.equal(tasks(first,{shared:true}).length,30);
});

test('작업 브랜치 전환과 OS 사용자가 바뀌면 같은 세션 ID로도 읽기 증명을 재사용하지 않는다',async t=>{
  const cfg=setup(t)('branch',true);
  rule(cfg,'global','src/');
  const file=join(cfg.root,'src/item.ts');
  appendTrail(cfg,'one',[{kind:'read',path:'shared/decisions/same.md',source:'policy'}]);
  assert.equal(await hook(cfg,file),undefined);
  const account=os.userInfo();
  os.userInfo.mock.mockImplementation(()=>({homedir:join(account.homedir,'another')}));
  denied(await hook(cfg,file));
  os.userInfo.mock.mockImplementation(()=>account);
  execFileSync('git',['symbolic-ref','HEAD','refs/heads/new-ticket'],{cwd:cfg.root,windowsHide:true});
  denied(await hook(cfg,file));
});

test('동시 공유가 끊긴 두 폴더를 다시 연결하면 같은 작업의 변경을 모두 확인한 뒤에만 인계한다',async t=>{
  const make=setup(t),a=make('localA'),b=make('localB'),key=pair(),pin=pinFor(key);
  const p=await preparePolicy(a,'origin',template('test','origin'));
  const bundle=extendBundle(null,p,key,pin);
  const row={id:'case',feature:'feature',status:'active',paths:['pkg/app.ts']};
  for(const [owner,cfg] of [['userA',a],['userB',b]]) {
    const folder=join(path.dirname(cfg.root),owner+'-shared');
    fs.mkdirSync(folder);
    install(cfg,bundle,pin);connect(cfg,'folder',folder);
    updateTask(cfg,{...row,owner},[],true);
  }
  const da=exchange(a,'work'),db=exchange(b,'work');
  for(const file of fs.readdirSync(da)) fs.copyFileSync(join(da,file),join(db,file));
  const heads=tasks(b,{shared:true});
  assert.equal(heads.length,2);
  assert.ok(heads.every(h=>h.conflict));
  const next={...row,owner:'reviewer',status:'review'};
  assert.throws(()=>updateTask(b,next,[heads[0].revision],true),/stale-task/);
  updateTask(b,next,heads.map(h=>h.revision),true);
  assert.equal(tasks(b,{shared:true}).length,1);
  assert.equal(tasks(b,{shared:true})[0].conflict,false);
});

test('팀 시작과 참여, 하위 공간, 재검토와 신뢰 실패를 구분하고 받은 파일을 다시 쓰지 않는다',async t=>{
  const make=setup(t),cfg=make('app',true),child=make('app/sub');
  const file=join(cfg.docsRoot,'shared/team.json');
  assert.equal(teamOverview(child.root).action,'start');
  assert.equal(teamOverview(child.root).root,cfg.root);
  const key=pair(),pin=pinFor(key);
  const policy=await preparePolicy(cfg,'origin',template('test','origin'));
  const one=extendBundle(null,policy,key,pin),text=JSON.stringify(one);
  write(file,text);
  assert.equal(teamOverview(child.root).action,'accept');
  const save=(b,source,trust=pin)=>installTeam(cfg,b,trust,fingerprint([trust.id,trust.key,trust.repo,verifyBundle(b,trust).head]),{source});
  assert.throws(()=>save(one,'new'),/EEXIST/);
  assert.equal(fs.readFileSync(file,'utf8'),text);
  save(one,'workspace');
  assert.equal(fs.readFileSync(file,'utf8'),text);
  assert.equal(teamOverview(child.root).action,'doctor');
  const two=extendBundle(one,{...policy,version:2},key,pin);
  write(file,JSON.stringify(two));
  assert.equal(teamOverview(child.root).action,'review');
  assert.throws(()=>save(one,'workspace'),/review-changed/);
  save(two,'workspace');
  assert.equal(teamOverview(child.root).installed,2);
  write(file,text);
  assert.equal(teamOverview(child.root).action,'blocked');
  assert.equal(teamOverview(child.root).reason,'rollback');
});

test('개인 모드와 최초 설정을 구분하고 에이전트의 자동 팀 등록을 거부한다',t=>{
  const make=setup(t),cfg=make('app',true);
  assert.equal(teamOverview(join(cfg.root,'..')).action,'init');
  assert.throws(()=>execFileSync(process.execPath,[script('team'),'start',cfg.root,'repo','team'],
    {env:{...process.env,CODEX_THREAD_ID:'agent'},stdio:'pipe',windowsHide:true}));
  assert.equal(fs.existsSync(join(cfg.docsRoot,'shared/team.json')),false);
  const file=join(cfg.root,'.siloroot/config.json');
  write(file,JSON.stringify({...JSON.parse(fs.readFileSync(file,'utf8')),solo:true}));
  assert.equal(teamOverview(cfg.root).action,'solo');
});
