import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {generateKeyPairSync} from 'node:crypto';
import {loadConfig, writeConfig, pluginVersion} from '../lib/config.mjs';
import {preparePolicy,template} from '../lib/team-checks.mjs';
import {installTeam,extendBundle,verifyBundle,publicId} from '../lib/team-trust.mjs';
import {fingerprint} from '../lib/decision-approval.mjs';
import {connect,publish} from '../lib/team-sync.mjs';
import {collaboration,updateTask} from '../lib/team-work.mjs';
import {workBrief} from '../lib/work-brief.mjs';
import {nativeAvailable} from '../lib/native.mjs';

const pair = () => generateKeyPairSync('ed25519').privateKey;
const feature = 'withdrawal', target = 'ui/withdraw.json';
const requirement = 'shared/requirements/withdraw.md';
const rule = 'shared/conventions/confirm.md';
const deadline = 'shared/decisions/withdraw-window.md';
const request = {target,feature,requirement};
const ticket = {id:'exit-1',owner:'backend',paths:['api/withdraw.json'],feature,status:'review'};

function write(root,name,content) {
  const file = path.join(root,name);
  fs.mkdirSync(path.dirname(file),{recursive:true});
  fs.writeFileSync(file,content);
}

function setup(t) {
  const base = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(),'siloroot-brief-')));
  t.after(()=>fs.rmSync(base,{recursive:true,force:true}));
  t.mock.method(os,'userInfo',()=>({homedir:path.join(base,'home')}));
  function project(name) {
    const root=path.join(base,name);
    writeConfig(root,{layout:'wrapped',mode:'project',schema:4,plugin:pluginVersion()});
    fs.mkdirSync(path.join(root,'.siloroot/shared'));
    return loadConfig(root);
  }
  const web=project('web'), api=project('api');
  const exchange=path.join(base,'exchange');
  fs.mkdirSync(exchange);
  write(web.docsRoot,requirement,'---\ntype: requirement\nstatus: 진행 중\ncreated: 2026-10-01\n---\n# 회원 탈퇴\n');
  write(web.docsRoot,'shared/roadmap.md','# 로드맵\n\n| 회원 탈퇴 | '+requirement+' | 진행 중 |\n');
  write(web.docsRoot,rule,'---\ntype: convention\nstatus: 사용 중\ncreated: 2026-10-01\n---\n# 탈퇴 확인창은 DangerDialog 사용\n<!-- siloroot:applies {"path":"ui/"} -->\n');
  write(web.root,'.siloroot/guard.json',JSON.stringify({version:1,checks:[
    {target,rule,keys:['dialog'],equals:'DangerDialog'}
  ]}));
  write(web.docsRoot,deadline,'---\ntype: decision\nstatus: 확정\ncreated: 2026-10-01\n---\n# 확인창에 팀 정책의 취소 기한 표시\n<!-- siloroot:applies {"path":"ui/"} -->\n');
  write(web.root,target,'{"dialog":"SimpleDialog","cancelDays":7}');
  return {web,api,exchange};
}

test('CSV | 버튼 검사를 통과해도 고객에게 행 제한 구현을 확인했다고 설명하지 않는다',{skip:!nativeAvailable()},async t=>{
  const {web}=setup(t);
  write(web.root,target,JSON.stringify({dialog:'DangerDialog',rows:3000}));
  const key=pair(),pin={id:'example',repo:'web',version:0,key:publicId(key)};
  const policy=await preparePolicy(web,'web',template('example','web'),{includeChecks:true});
  policy.rules=[{id:'csv.rows',area:'*',mode:'locked',text:'CSV 최대 5000행'}];
  const bundle=extendBundle(null,policy,key,pin);
  const {head}=verifyBundle(bundle,pin);
  installTeam(web,bundle,pin,fingerprint([pin.id,pin.key,pin.repo,head]));
  const report=await workBrief(web,{target});
  assert.equal(report.verification.checked,1);
  assert.equal(report.required.find(r=>r.kind==='policy').checked,0);
  const draft=await workBrief(web,{target,audience:'customer',policy:'csv.rows'});
  assert.equal(draft.facts.policy,'CSV 최대 5000행');
  assert.equal(draft.facts.checked,0);
  assert.equal(draft.facts.implementation,'unverified');
  assert.doesNotMatch(JSON.stringify(draft),/통과|DangerDialog|checked-target-only/);
});

test('회원 탈퇴 | 두 저장소에서 승인, 디자인 검사, 인계와 정책 변경을 대조한다',async t=>{
  const {web,api,exchange}=setup(t);
  const approved=fs.readFileSync(path.join(web.docsRoot,deadline),'utf8').replace('type: decision','type: decision\nrelated: ['+requirement+']')+[
    '## 결정',
    '<!-- siloroot:claim {"id":"display","version":2,"state":"adopted"} -->',
    '- 승인된 취소 기한을 표시함',
    '<!-- siloroot:claim {"id":"channel","version":1,"state":"proposed"} -->',
    '- SMS로 취소 기한을 알림',
  ].join('\n');
  write(web.docsRoot,deadline,approved);
  const design='shared/design/dialog.md';
  write(web.docsRoot,design,'---\ntype: design\nstatus: 확정\ncreated: 2026-10-01\n---\n# 위험 작업 확인창\n');
  const owner=pair(),designer=pair();
  const pin=repo=>({id:'example',repo,key:publicId(owner),version:0});
  const policy=await preparePolicy(web,'web',await preparePolicy(api,'api',template('example','api')),{includeChecks:true});
  policy.areas.push({id:'screen',repo:'web',paths:['ui'],dependsOn:['service']});
  policy.modules=[
    {id:'account',repo:'api',paths:['api'],owners:['backend'],features:[feature]},
    {id:'form',repo:'web',paths:['ui'],owners:['frontend'],dependsOn:['account']}
  ];
  policy.delegates.push({key:publicId(designer),areas:['screen']});
  function setWindow(source,days) {
    const p=structuredClone(source);
    p.rules=[{id:'window',area:'*',mode:'locked',text:'탈퇴 요청 후 '+days+'일간 취소 가능'}];
    const ui=p.workspaces.find(w=>w.repo==='web');
    ui.checks=ui.checks.filter(c=>c.rule!==deadline);
    ui.checks.push({target,rule:deadline,keys:['cancelDays'],equals:days});
    ui.checks.push({target,rule:design,keys:['dialog'],equals:'DangerDialog'});
    return p;
  }
  const first=extendBundle(null,setWindow(policy,7),owner,pin('api'));
  function install(cfg,repo,bundle) {
    const p=pin(repo),{head}=verifyBundle(bundle,p);
    installTeam(cfg,bundle,p,fingerprint([p.id,p.key,p.repo,head]));
  }
  for(const [cfg,repo] of [[web,'web'],[api,'api']]) {
    install(cfg,repo,first);
    connect(cfg,'folder',exchange,true);
  }
  publish(api);
  const updated=setWindow({...policy,version:2},14);
  assert.throws(()=>extendBundle(first,updated,designer,pin('web')),/not-authorized/);
  t.diagnostic('디자인 영역 담당자의 전사 정책 변경을 거부함');
  const before=await workBrief(web,{target,feature});
  if(before.engine==='rust'){
    assert.equal(before.plan.path,requirement);
    assert.equal(before.plan.roadmap.line,3);
    assert.equal(before.authority.matches,true);
    assert.equal(before.verification.state,'mismatch');
    const verdict=Object.fromEntries(before.required.map(r=>[r.kind,[r.approval,r.implementation]]));
    assert.deepEqual(verdict,{
      policy:['verified','unverified'],decision:['verified','checked-target-only'],
      convention:['verified','mismatch'],design:['verified','mismatch']
    });
    assert.equal(before.required.find(r=>r.path===design).failed,1);
    assert.deepEqual(before.claims.map(c=>[c.id,c.version,c.state]),[['display',2,'adopted'],['channel',1,'proposed']]);
    assert(!JSON.stringify(before.appliedEvidence).includes('SMS'));
  }
  assert.equal((await workBrief(web,request)).plan.roadmap.line,3);
  assert.ok(before.required.some(r=>r.text?.includes('7일')));
  assert.ok(before.required.some(r=>r.path===rule));
  assert.ok(before.blockers.includes('implementation-mismatch'));
  assert.ok(before.review.includes('feature-not-tracked'));
  assert.deepEqual(before.affected.map(m=>m.id),['account','form']);
  write(web.root,target,'{"dialog":"DangerDialog","cancelDays":7}');
  t.diagnostic('로드맵에서 회원 탈퇴를 찾고 확인창이 디자인 규칙과 다른 것을 발견함');

  updateTask(api,{...ticket,id:'internal',handoff:{next:'local-only'}});
  const initial=updateTask(api,ticket,[],true);
  const missing=await workBrief(web,request);
  assert.deepEqual(missing.blockers,[]);
  assert.equal(missing.work.length,1);
  assert.ok(missing.review.includes('missing-next-step'));
  assert.ok(!JSON.stringify(missing).includes('local-only'));
  const handoff={done:'탈퇴 접수',failed:'취소 기한 경계값',next:'마지막 날 취소 재현'};
  const retry=updateTask(api,{...ticket,handoff},[initial.revision],true);
  const seen=await workBrief(web,request);
  assert.equal(seen.work[0].handoff.next,handoff.next);
  assert.ok(seen.review.includes('reported-failure'));
  assert.ok(!seen.review.includes('missing-next-step'));
  assert.throws(()=>updateTask(web,ticket,[initial.revision],true),/stale-task/);
  t.diagnostic('프론트에서 누락된 다음 단계와 백엔드의 실패 기록을 확인함. 로컬 업무는 전달되지 않음');

  const second=extendBundle(first,updated,owner,pin('api'));
  install(api,'api',second);
  publish(api);
  const pending=await workBrief(web,request);
  assert.equal(pending.team.sync,'pending');
  assert.ok(pending.blockers.includes('check-policy-sync'));
  if(pending.engine==='rust') {
    const draft=await workBrief(web,{...request,audience:'customer',policy:'window'});
    assert.equal(draft.facts.policy,null);
    assert.ok(draft.blockers.includes('policy-not-confirmed'));
    assert.doesNotMatch(JSON.stringify(draft),/7일|14일|ui\/|local-only/);
    assert.ok(pending.required.every(r=>r.approval==='unverified'));
    assert.ok(!pending.claims.some(c=>c.state==='adopted'));
  }
  assert.ok(!JSON.stringify(pending).includes('14일'));
  install(web,'web',second);
  const stale=await workBrief(web,request);
  assert.ok(stale.required.some(r=>r.text?.includes('14일')));
  assert.ok(stale.blockers.includes('handoff-before-policy-change'));
  assert.deepEqual(stale.checks.filter(c=>!c.passed).map(c=>c.rule),[deadline]);
  t.diagnostic('7일에서 14일로 변경. 설치 전에는 동기화 필요, 설치 후에는 이전 정책 기준의 인계를 표시함');
  updateTask(web,{...ticket,owner:'frontend',paths:[target],status:'done',
    handoff:{done:'14일 기준 반영',checks:'확인창 설정 검사'}},[retry.revision],true);
  const claimed=await workBrief(web,request);
  if(claimed.engine==='rust') {
    const lead=await workBrief(web,{...request,audience:'lead',policy:'window'});
    assert.equal(lead.workState.state,'mismatch');
    assert.equal(lead.workState.reportedDone,1);
    assert.equal(lead.targetVerification.failed,1);
    assert.equal(lead.facts.failed,0);
    assert.match(lead.summary.join(' '),/기준과 다릅니다/);
  }
  assert.equal(claimed.work[0].status,'done');
  assert.deepEqual(claimed.blockers,['implementation-mismatch']);
  t.diagnostic('14일 반영 완료로 인계해도 실제 설정은 7일이라 검사 실패. 14일로 수정한 뒤 다시 확인함');
  write(web.root,target,'{"dialog":"DangerDialog","cancelDays":14}');
  const after=await workBrief(web,request);
  assert.deepEqual(collaboration(web,[target]).overlaps,[]);
  if(after.engine==='rust'){
    assert.equal(after.authority.matches,true);
    assert.equal(after.authority.revision,2);
    assert.equal(after.verification.state,'checked-target-only');
    assert.equal(after.verification.deployment,'unverified');
    assert.equal(after.required.find(r=>r.path===design).implementation,'checked-target-only');
    updateTask(web,{...ticket,id:'private-review',paths:[target],handoff:{failed:'internal note'}});
    const summaries=[];
    for(const audience of ['developer','lead','customer']) {
      const draft=await workBrief(web,{...request,audience,policy:'window'});
      assert.deepEqual(draft.blockers,[]);
      assert.equal(draft.facts.policy,'탈퇴 요청 후 14일간 취소 가능');
      assert.equal(draft.facts.version,2);
      assert.equal(draft.facts.implementation,'unverified');
      assert.equal(draft.facts.checked,0);
      assert.doesNotMatch(draft.summary.join(' '),/통과했습니다/);
      assert.equal(draft.facts.deployment,'unverified');
      assert.doesNotMatch(JSON.stringify(draft),/shared\/|ui\/|frontend|internal note|private-review|14일 기준 반영|DangerDialog/);
      summaries.push(draft);
    }
    const [developer,lead,customer]=summaries;
    assert.deepEqual(developer.facts,lead.facts);
    assert.deepEqual(lead.facts,customer.facts);
    assert.equal(developer.checks.length,3);
    assert.equal(lead.workState.reports,1);
    assert.ok(!customer.workState && !customer.checks);
    const unnamed=await workBrief(web,{...request,audience:'customer'});
    assert.equal(unnamed.facts.policy,null);
    await assert.rejects(workBrief(web,{target,audience:'customer',memory:true}),RangeError);
    await assert.rejects(workBrief(web,{target,audience:'manager'}),RangeError);
    await assert.rejects(workBrief(web,{target,policy:'window'}),RangeError);
    assert.ok(collaboration(web,[target]).overlaps.some(r=>r.id==='private-review'));
  }
  assert.deepEqual(after.blockers,[]);
  // Both bullets are typed claims, so the free-text evidence list is empty.
  // Completing a handoff must not clear the instruction to consult the source.
  if(after.engine==='rust'){
    const evidence=after.appliedEvidence.find(d=>d.path===deadline);
    assert.deepEqual(evidence.evidence,[]);
    assert.equal(evidence.partial,true);
    assert.deepEqual(after.review,['partial-evidence']);
  } else assert.deepEqual(after.review,[]);
  assert.equal(after.work[0].owner,'frontend');
  assert.equal(after.checks[0].passed,true);
  write(web.root,target,'{"dialog":"SimpleDialog","cancelDays":14}');
  assert.ok((await workBrief(web,request)).blockers.includes('implementation-mismatch'));
  if(after.engine==='rust'){
    write(web.docsRoot,deadline,approved.replace('"version":2','"version":3'));
    const altered=await workBrief(web,request);
    assert.equal(altered.authority.matches,false);
    assert.ok(altered.blockers.includes('unapproved-changes'));
    assert.ok(!altered.claims?.some(c=>c.state==='adopted'));
  }
  t.diagnostic('업무를 완료로 등록한 뒤에도 설정이 다시 어긋나면 검사 실패를 표시함');
});

test('역할별 설명에 내부 경로가 들어간 정책 원문을 노출하지 않는다',async t=>{
  const {web}=setup(t),owner=pair();
  const pin={id:'example',repo:'web',key:publicId(owner),version:0};
  const p=await preparePolicy(web,'web',template('example','web'));
  p.rules.push({area:'*',mode:'locked',id:'internal',text:'See src/orders/index.ts'});
  const bundle=extendBundle(null,p,owner,pin);
  const {head}=verifyBundle(bundle,pin);
  installTeam(web,bundle,pin,fingerprint([pin.id,pin.key,pin.repo,head]));
  const before=await workBrief(web,request);
  if(before.engine==='rust'){
    const draft=await workBrief(web,{target,audience:'customer',policy:'internal'});
    assert.ok(draft.blockers.includes('policy-not-confirmed'));
    assert.equal(draft.facts.policy,null);
    assert.doesNotMatch(JSON.stringify(draft),/orders|src\/|shared\//);
  }
});

test('로컬 디자인 기준은 직접 연결한 파일에서만 검사하고 승인 여부와 구분한다',async t=>{
  const {web}=setup(t);
  const design='shared/design/dialog.md';
  write(web.docsRoot,design,'---\ntype: design\nstatus: 확정\ncreated: 2026-10-01\n---\n# 확인창\n');
  write(web.root,'.siloroot/guard.json',JSON.stringify({version:1,checks:[
    {rule:design,target,keys:['dialog'],equals:'SimpleDialog'},
    {rule:design,target,keys:['cancelDays'],equals:14}
  ]}));
  const report=await workBrief(web,request);
  assert.ok(report.blockers.includes('implementation-mismatch'));
  if(report.engine==='rust') {
    const rows=report.required.filter(r=>r.kind==='design');
    assert.deepEqual(rows.map(r=>[r.path,r.approval,r.implementation,r.checked,r.failed]),
      [[design,'unverified','mismatch',2,1]]);
    const other=await workBrief(web,{target:'ui/other.json'});
    assert.ok(!other.required.some(r=>r.path===design));
  }
});

test('명시적 규칙과 같은 파일을 언급한 결정 후보를 구분하고 개인 문서를 제외한다',async t=>{
  const {web}=setup(t);
  const note='---\ntype: decision\nstatus: 확정\ncreated: 2026-10-01\n---\n# 설명\n';
  write(web.docsRoot,'shared/decisions/ref.md',note+target);
  write(web.docsRoot,'shared/decisions/other.md',note+target+'.old');
  write(web.docsRoot,'private/notes/internal.md',note+'secret '+target);
  const report=await workBrief(web,request);
  assert.deepEqual(report.candidates.map(c=>c.path),['shared/decisions/ref.md']);
  assert.ok(!report.required.some(r=>r.path.endsWith('ref.md')));
  assert.ok(report.review.includes('no-team-policy'));
  await assert.rejects(workBrief(web,{...request,requirement:'private/notes/internal.md'}),RangeError);
  await assert.rejects(workBrief(web,{target:'../ui/withdraw.json'}),RangeError);
});
