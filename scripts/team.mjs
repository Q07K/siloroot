#!/usr/bin/env node
import fs from 'node:fs';
import {projectAt,ancestors,relative,teamFor,impactAreas} from '../lib/workspace-policy.mjs';
import {approvedState,approvalDir,fingerprint,readTrusted} from '../lib/decision-approval.mjs';
import {publicId,teamPin,localBundle,localTeam,signRelease,installTeam,verifyBundle,requireTeam,validatePolicy} from '../lib/team-trust.mjs';
import {operator,confirmReview,show} from '../lib/approval-terminal.mjs';
import {preparePolicy,template,diagnose,consistency,teamOverview} from '../lib/team-checks.mjs';
import {enroll,enrollment} from '../lib/decision-reviewer.mjs';
import {pluginVersion} from '../lib/config.mjs';
import {validPath} from '../lib/rule-path.mjs';
import {sharedOutput} from '../lib/share-check.mjs';
import {connect,publish,teamStatus,confirmFreshness,channel} from '../lib/team-sync.mjs';
import {connection,createRelay,invite,joinRelay,members,revoke,publishRelay,retryRelay,follow,disconnect,relayMetrics,setRelayRole} from '../lib/relay-client.mjs';
import {createPrivateKey} from 'node:crypto';
import {tasks,updateTask,collaboration,findImplementations} from '../lib/team-work.mjs';
import {setTimeout as delay} from 'node:timers/promises';

const help=[
  'node scripts/team.mjs overview <프로젝트>  (읽기 전용, 상위 팀과 다음 단계 확인)',
  'node scripts/team.mjs start <프로젝트> <저장소ID> <팀ID>  (첫 기준 검토와 서명)',
  'node scripts/team.mjs accept <프로젝트> <저장소ID> [최초공개키]  (이미 받은 정책 검토)',
  '등록과 승인은 별도 사용자 터미널에서만 진행합니다. 최초 공개키는 관리자에게 별도로 확인하세요.',
  '분산 중계는 create 또는 join의 URL 대신 @설정.json 사용 (cluster 지문, urls 신뢰 주소 배열)',
  '중계 연결에는 별도로 준비한 호환 서버가 필요합니다. Git 또는 공유 폴더만으로도 사용할 수 있습니다.',
  'node scripts/team.mjs metrics <프로젝트>  (해당 팀의 복구 상태, 대기열, 처리 지연 및 오류)',
  'node scripts/team.mjs create <프로젝트> <중계 URL> [--no-activity]  (이미 신뢰한 팀의 최상위 승인자)',
  'node scripts/team.mjs invite <프로젝트> <구성원 ID> [member|publisher]  (일회용, 10분)',
  'node scripts/team.mjs join <프로젝트> <중계 URL> [--no-activity]  (초대 코드는 터미널에서 입력)',
  'node scripts/team.mjs members|retry|disconnect <프로젝트>  (기기 진단, 발행 재시도, 중계 해제)',
  'node scripts/team.mjs revoke <프로젝트> <기기 ID>',
  'node scripts/team.mjs role <프로젝트> <기기 ID> member|publisher',
  '중계 사용 시 편집 직전에 승인 지문을 대조합니다. 연결 장애 시 변경을 보류합니다.',
  '외부 주소는 HTTPS만 허용합니다. 직접 운영 시 TLS 프록시 뒤에 서버를 두세요.',
  'node scripts/team.mjs connect <프로젝트> folder <공유 폴더 절대 경로> [--strict]',
  'node scripts/team.mjs connect <프로젝트> git <로컬 Git 참조> [--strict]',
  '연결 옵션 [--max-age <초>] [--coordination <독립 공유 폴더 절대 경로>] [--no-activity]',
  '새 연결은 15분간 유효한 파일·세션 지문을 교환합니다. --no-activity는 자동 신호를 로컬에만 둡니다.',
  '보조 폴더를 지정하면 발행한 서명 묶음과 작업 신호도 이 경로를 통해 전달합니다.',
  'node scripts/team.mjs confirm <프로젝트> <원본에서 직접 확인한 64자리 지문>',
  'current는 확인 기한 내 설치본과 관측 자료의 일치를 뜻합니다. 기본 기한은 900초이며 조회로 연장되지 않습니다.',
  'node scripts/team.mjs connect <프로젝트> local  (외부 연결 해제)',
  'node scripts/team.mjs publish <프로젝트>  (승인한 정책 묶음만 공유 폴더에 발행)',
  'node scripts/team.mjs status|watch|sync <프로젝트>  (동기화 확인, 변경 감시, 검토 후 설치)',
  '연결은 별도 터미널에서 확인합니다. git은 이미 받은 참조만 읽으며 fetch와 push를 수행하지 않습니다.',
  '공유 폴더는 팀 전용 권한을 설정하세요. strict는 원본을 확인할 수 없을 때 편집을 보류합니다.',
  'node scripts/team.mjs work <프로젝트> <작업.json> [--share]  (공유는 명시한 경우만)',
  '예시 {"task":{"id":"T1","owner":"dev","feature":"orders","paths":["src"],"status":"active","handoff":{"done":"설계","remaining":"구현","failed":"","checks":"","decisions":"","next":"테스트"}},"parents":[]}',
  '인계·변경은 목록의 revision을 parents에 넣습니다. 분기 시 양쪽 지문을 포함합니다. 상태 active, paused, review, done.',
  'node scripts/team.mjs tasks <프로젝트> [--share] [--history]',
  'node scripts/team.mjs overlaps <프로젝트> <작업.json>',
  'node scripts/team.mjs find <프로젝트> <이름 또는 목적>',
  '정책 modules 예시 [{"id":"orders","repo":"app","paths":["src"],"features":["checkout"],"contracts":["createOrder"],"dependsOn":[],"owners":["dev"]}]',
  '작업과 인계는 확인용 자료입니다. 개인 정보나 비밀값을 넣지 마세요. 공유 참여자가 읽고 쓸 수 있습니다.',
  'node scripts/team.mjs prepare <프로젝트> <저장소ID> <팀ID> [기존 초안.json] [--include-checks]',
  '기본 초안은 개인 검사 설정을 제외합니다. --include-checks는 로컬 검사값을 공유 초안에 복사합니다.',
  'node scripts/team.mjs key <프로젝트>',
  'node scripts/team.mjs sign <프로젝트> <저장소ID> <검토할 초안.json> [병합할 다른 승인 이력.json]',
  '분기 병합은 더 긴 이력에서 두 변경을 반영한 초안을 작성하고 최상위 승인자가 양쪽 이력을 확인한 뒤 서명합니다.',
  'node scripts/team.mjs export <프로젝트>',
  'node scripts/team.mjs install <프로젝트> <저장소ID> <묶음.json> [신뢰하는 최초 공개키]',
  'node scripts/team.mjs impact <프로젝트> <변경 경로 또는 policy:ID>',
  'node scripts/team.mjs doctor <프로젝트> [구성원ID]  (정책 members에 {id,repo} 목록 지정 가능)',
  'node scripts/team.mjs compare <팀원별 doctor 결과.json> ...',
  '',
  'prepare 결과를 JSON으로 저장하고 areas에 id, repo, paths, dependsOn을 지정합니다.',
  'paths는 저장소 기준 폴더·파일이며 빈 문자열은 전체입니다. 다른 저장소는 같은 초안을 prepare에 전달해 추가합니다.',
  'rules 예시  {"id":"retention","area":"*","mode":"locked","text":"기본 보존 기간은 30일"}',
  '공통 locked는 변경 금지, default는 기본값입니다. 담당 영역은 local 또는 default에 대한 exception을 사용합니다.',
  'exception에는 until(UTC 종료일 포함)과 reason이 필요합니다. 문서의 area로 담당자를 배정합니다.',
  'delegates 예시  {"key":"담당자 공개키","areas":["service"]}. 권한 및 예외 변경은 최상위 승인자만 가능합니다.',
  '서명자는 신뢰하는 설치본에서 decision.mjs enroll로 키를 만들고 key로 공개키를 전달합니다.',
  'sign은 현재 초안을 서명하고 설치합니다. 다음 버전은 기존 묶음을 설치한 뒤 prepare로 갱신합니다.',
  'export JSON 또는 shared/team.json을 공유합니다. 최초 install 공개키는 반드시 별도 신뢰 경로에서 확인하세요.',
  '각 저장소와 팀원은 install로 검토한 버전을 고정합니다. 저장소에 들어온 변경은 자동 승인되지 않습니다.',
  '개인 설정·승인 키는 공유하지 마세요. doctor와 compare는 점검 실패 시 종료 코드 4를 반환합니다.',
].join('\n');
const json=f=>JSON.parse(fs.readFileSync(f,'utf8').replace(/^\uFEFF/,''));
const print=v=>console.log(JSON.stringify(v,null,2));
const report=v=>{ print(v); if (!v.ok) process.exitCode=4; };
const identity=(pin,id,repo,key)=>{
  requireTeam(!pin || (pin.repo===repo && pin.id===id && (!key||pin.key===key)),'pin-mismatch');
  return pin??{repo,id,key,version:0};
};
function ownKey(cfg) {
  requireTeam(approvedState(cfg),'missing-signer');
  return publicId(readTrusted(approvalDir(cfg.root),'public.pem'));
}
async function main([mode,root,...args]) {
  if (!mode||mode==='--help') return console.log(help);
  requireTeam(root,'arguments');
  if(mode==='overview')return print(teamOverview(root));
  if (mode==='compare') return report(consistency([root,...args].map(json)));
  let cfg;
  try {cfg=projectAt(root);}
  catch(e) {
    if(mode==='doctor' && e.teamCode) return report({ok:false,issues:[{code:e.teamCode}]});
    throw e;
  }
  requireTeam(cfg,'no-project');
  if (mode==='doctor') return report(await diagnose(cfg,args[0]));
  if (mode==='find') return print(sharedOutput(findImplementations(cfg,args[0])));
  if (mode==='overlaps') {
    const {task}=json(args[0]);
    requireTeam(Array.isArray(task?.paths)&&task.paths.every(p=>validPath(p)),'invalid-task');
    return print(sharedOutput(collaboration(cfg,task.paths,{...task,exclude:task.id})));
  }
  if (mode==='tasks') return print(sharedOutput(tasks(cfg,{shared:args.includes('--share'),history:args.includes('--history')})));
  if (mode==='key') return console.log(ownKey(cfg));
  if (mode==='impact') {
    const team=teamFor(cfg);
    requireTeam(team && args.length===1 && (validPath(args[0])||/^policy:[\w.-]+$/.test(args[0])),'arguments');
    const changed=args[0].startsWith('policy:')?args[0]:[relative(team.root,cfg.root),args[0]].filter(Boolean).join('/');
    return print(sharedOutput(impactAreas(team,changed)));
  }
  const includeChecks=mode==='prepare' && args.at(-1)==='--include-checks';
  if(includeChecks) args.pop();
  const [repo,filename,extra]=args;
  requireTeam(ancestors(cfg.root).length===1,'use-outer-workspace');
  const signingKey=password=>createPrivateKey({key:readTrusted(approvalDir(cfg.root),'private.pem'),passphrase:password});
  if(['create','join','invite','members','metrics','revoke','role','disconnect','retry'].includes(mode)){
    operator();
    if(mode==='members')return print(await members(cfg));
    if(mode==='metrics')return print(await relayMetrics(cfg));
    const options={activity:!args.includes('--no-activity')};
    let url=args[0];
    if(['create','join'].includes(mode)&&url?.startsWith('@')){
      const {cluster,urls}=json(url.slice(1));
      requireTeam(typeof cluster==='string'&&Array.isArray(urls)&&urls.length,'invalid-cluster');
      Object.assign(options,{cluster,urls});url=urls[0];
      console.log('신뢰할 중계 서버',cluster,urls);
    }
    console.log('중계 연결 및 관리',show([cfg.root,mode,...args]));
    if(['create','join'].includes(mode)) {
      requireTeam(args.length===1||(args.length===2&&!options.activity),'arguments');
      console.log('이전 중계 연결을 대체합니다. 팀 승인 지문과 기기 상태를 전송합니다.',
        options.activity?'작업 경로·모듈은 팀별 지문으로 전송합니다.':'작업 신호 전송은 끕니다.');
    }
    return print(await confirmReview(mode.toUpperCase()+' '+fingerprint([cfg.root,args]).slice(0,16),false,(_,password)=>{
      if(mode==='create')return createRelay(cfg,url,signingKey(password),options);
      if(mode==='join')return joinRelay(cfg,url,password.toString().trim(),options);
      if(mode==='invite')return invite(cfg,args[0],args[1]);
      if(mode==='revoke')return revoke(cfg,args[0]);
      if(mode==='role')return setRelayRole(cfg,args[0],args[1]);
      if(mode==='retry')return retryRelay(cfg);
      disconnect(cfg);return {disconnected:true};
    },['create','join'].includes(mode),mode==='join'?'일회용 초대 코드 > ':undefined));
  }
  if (mode==='work') {
    requireTeam(args.length===1 || (args.length===2 && args[1]==='--share'),'arguments');
    const {task,parents}=json(args[0]);
    return print(updateTask(cfg,task,parents,args.includes('--share')));
  }
  if (mode==='connect') {
    const settings={};
    for(let i=2;i<args.length;i++) {
      const flag=args[i];
      if(flag==='--max-age') settings.maxAge=Number(args[++i]);
      else if(flag==='--coordination') {
        requireTeam(args[i+1],'arguments');
        settings.coordination=args[++i];
      } else if(flag==='--no-activity') settings.activity=false;
      else requireTeam(flag==='--strict','arguments');
    }
    operator();
    console.log('정책 원본과 공유 대상',show([cfg.root,...args]));
    if(args[0]!=='local'&&settings.activity!==false)
      console.log('연결된 작업 공유 폴더에 편집 경로와 세션의 지문을 자동 기록합니다. 로컬에만 두려면 --no-activity를 사용하세요.');
    return print(await confirmReview('CONNECT '+fingerprint([cfg.root,args]).slice(0,16),false,
      ()=>connect(cfg,args[0],args[1],args.includes('--strict'),settings),false));
  }
  if(mode==='confirm') {
    operator();
    requireTeam(args.length===1&&/^[a-f0-9]{64}$/.test(args[0])&&teamPin(cfg.root)?.head===args[0],'head-mismatch');
    console.log('팀 원본의 최신 지문과 직접 대조한 경우만 갱신하세요.',show([cfg.root,args[0]]));
    return print(await confirmReview('CONFIRM '+args[0].slice(0,16),false,
      ()=>confirmFreshness(cfg,args[0]),false));
  }
  if (mode==='publish') {
    operator();
    const current=localTeam(cfg);
    requireTeam(current,'not-enrolled');
    console.log('공유할 정책과 이력',show([cfg.root,current.head,current.version]));
    const live=connection(cfg),source=channel(cfg);
    return print(await confirmReview('PUBLISH '+current.head.slice(0,16),false,async (_,password)=>{
      requireTeam(localTeam(cfg).head===current.head,'stale-pin');
      if(!live)return publish(cfg);
      const receipt=await publishRelay(cfg,signingKey(password));
      if(source?.kind==='folder'||source?.coordination){
        try{publish(cfg);}catch{return {...receipt,source:'delivery-pending'};}
      }
      return receipt;
    },!!live));
  }
  if (mode==='watch'||mode==='status') {
    if(mode==='watch'&&connection(cfg))return follow(cfg,print);
    let previous;
    do {
      const state=await teamStatus(cfg);
      const signature=fingerprint({...state,checkedAt:null});
      if(signature!==previous) print(state);
      previous=signature;
      if(mode==='status') return;
      await delay(2500);
    }while(true);
  }
  const pin=teamPin(cfg.root);
  if (mode==='sync') {
    const state=await teamStatus(cfg);
    if(state.status!=='pending'||!state.bundle) return report({...state,ok:['current','verified'].includes(state.status)});
    operator();
    console.log('설치할 서명 정책',show([cfg.root,pin.repo,state.head,state.policy]));
    const review=fingerprint([pin.id,pin.key,pin.repo,state.head]);
    return print(await confirmReview('APPROVE '+review.slice(0,16),false,async ()=>{
      const latest=await teamStatus(cfg);
      requireTeam(latest.bundle&&latest.head===state.head,'stale-pin');
      return installTeam(cfg,state.bundle,pin,review);
    },false));
  }
  if (mode==='prepare') {
    requireTeam(repo&&filename&&args.length<=3,'arguments');
    const current=pin?localTeam(cfg):null;
    const draft=extra?json(extra):current?.policy??template(filename,repo);
    requireTeam(draft.id===filename,'team-id');
    const proposed=await preparePolicy(cfg,repo,{...draft,plugin:pluginVersion(),version:current?current.version+1:draft.version},{includeChecks});
    validatePolicy(proposed);
    return print(proposed);
  }
  if (mode==='export') { localTeam(cfg);requireTeam(pin,'not-enrolled');return print(localBundle(cfg)); }
  const start=mode==='start',accept=mode==='accept';
  requireTeam(['install','sign','start','accept'].includes(mode)&&repo&&
    (accept?args.length<=2:filename&&(start?args.length===2:args.length<=3)),'arguments');
  operator();
  let input;
  if(start){
    requireTeam(teamOverview(root).action==='start','existing-or-private-team');
    input=await preparePolicy(cfg,repo,template(filename,repo));
    validatePolicy(input);
    if(!approvedState(cfg)){
      const review=await enrollment(cfg);
      console.log('이 기기에 등록할 기준과 승인 위치',show([review.record,approvalDir(cfg.root)]));
      await confirmReview(review.confirmation,true,(answer,password)=>enroll(cfg,answer,password));
    }
    mode='sign';
  }else if(accept){
    requireTeam(!cfg.solo,'solo-workspace');
    input=localBundle(cfg);
    requireTeam(input,'missing-team');
    mode='install';
  }else input=json(filename);
  let trust,bundle,policy,head,merge;
  if (mode==='install') {
    const key=accept?filename:extra;
    requireTeam(pin||key,'trusted-key-required');
    trust=identity(pin,input.releases[0].body.policy.id,repo,key);
    bundle=input;
    ({policy,head}=verifyBundle(bundle,trust));
  } else {
    if(extra) {
      requireTeam(pin && ownKey(cfg)===pin.key,'not-authorized');
      merge=json(extra);
      const side=verifyBundle(merge,{...pin,version:0});
      console.log('병합할 서명 이력과 정책',show([side.head,side.policy]));
    }
    policy=input;
    validatePolicy(policy);
    const signer=ownKey(cfg);
    trust=identity(pin,policy.id,repo,pin?.key??signer);
    if (pin) {localTeam(cfg);bundle=localBundle(cfg);}
    requireTeam(policy.version===trust.version+1,'version');
    requireTeam(fingerprint(await preparePolicy(cfg,repo,policy))===fingerprint(policy),'stale-draft');
    head=fingerprint(policy);
  }
  console.log('검토할 프로젝트와 신뢰 기준',show([cfg.root,trust.id,trust.repo,trust.key,head]));
  console.log('적용할 영역, 정책, 문서 지문과 위임 범위',show(policy));
  const review=fingerprint([trust.id,trust.key,repo,head,trust.head,merge]);
  const result=await confirmReview('APPROVE '+review.slice(0,16),false,async (_,password)=>{
    if (mode==='sign') {
      requireTeam(fingerprint(await preparePolicy(cfg,repo,policy))===head,'stale-draft');
      bundle=signRelease(cfg,bundle,policy,trust,password,merge);
    }
    const signed=verifyBundle(bundle,trust);
    const imprint=fingerprint([trust.id,trust.key,repo,signed.head]);
    return installTeam(cfg,bundle,trust,imprint,{source:start?'new':accept?'workspace':'import'});
  },mode==='sign');
  print(start?{...result,team:trust.id,repo,publicKey:trust.key}:result);
}
try { await main(process.argv.slice(2)); }
catch(e) { console.error(JSON.stringify({error:e.teamCode??'team-command-failed',help:'node scripts/team.mjs --help'})); process.exitCode=2; }
