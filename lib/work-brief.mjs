// 한 파일을 편집하기 전 읽는 자료. 추정한 연결과 인계 메모는 승인 근거가 아니다.
import path from 'node:path';
import { scanDocuments, readDocument } from './documents.mjs';
import { inspectWorkspace } from './task-context.mjs';
import { sourcePath, readLocal, manifest } from './guard-checks.mjs';
import { snapshot, authorityFor } from './decision-guard.mjs';
import { sameRules } from './decision-approval.mjs';
import { nativeAvailable, decisionInput, decisionScope, planningInput, graphInput, projectContext } from './engine.mjs';
import { ancestors, comparePath, teamFor, projectAt } from './workspace-policy.mjs';
import { collaboration, lastObservation } from './team-work.mjs';
import { synchronization } from './team-sync.mjs';
import { inspectShare, sharedOutput } from './share-check.mjs';
import { ontologyFor } from './ontology.mjs';

async function documentAt(cfg, name) {
  const {files} = await scanDocuments(cfg, {scope:'shared', exactPath:name});
  const file = files.find(f => f.path === name);
  return file && readDocument(file, {refs:false});
}

// 명시한 파일 경로만 대조한다. 파일 이름이나 느슨한 유사도로 정책을 선택하지 않는다.
function mentions(text, target) {
  const escaped = target.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const pattern = new RegExp('(?:^|[\\s`(,])' + escaped + '(?=$|[\\s`),;]|\\.(?:\\s|$))',
    process.platform === 'win32' ? 'i' : '');
  return text.split('\n').findIndex(line => pattern.test(line)) + 1;
}

// Build a separate projection. Never spread a raw brief, a handoff, a file
// name, or a private observation into a message intended for another person.
function explain(report,audience,policyId,blockers) {
  const {asOf,verification,workState,team,required}=report;
  const selected=required.filter(r=>r.kind==='policy' && r.approval==='verified' &&
    r.path.split('/').at(-1)===policyId);
  const text=selected.length===1 ? selected[0].text : undefined;
  // Explicitly selected, short, signed plain text only. A team rule is not
  // automatically public, and a pending policy is never a current promise.
  const safe=text && text.length<=240 && /^[\p{L}\p{N} ,.!?%()·-]+$/u.test(text) &&
    !/\.[a-z]/i.test(text) && !inspectShare(text,0).report.count;
  const approved=safe && !report.redacted && report.authority?.matches &&
    !blockers.has('claim-conflict') && !blockers.has('invalid-claim');
  if(policyId && !approved) blockers.add('policy-not-confirmed');
  // A target-level test is not evidence for a selected policy. Never attach a
  // different rule's passing check to the customer-facing claim.
  const evidence=approved?selected[0]:undefined;
  const scoped=policyId || audience==='customer';
  const {checked,failed,state}=scoped ? {checked:evidence?.checked??0,failed:evidence?.failed??0,
    state:evidence?.implementation??'unverified'} : verification;
  const facts={asOf,version:team.version??null,sync:team.sync,policy:approved?text:null,
    implementation:state,checked,failed,deployment:'unverified'};
  const summary=[
    approved?(team.sync==='local'?'로컬 승인 정책':'승인된 정책')+'('+team.version+'판) — '+text:
      blockers.has('check-policy-sync')?'최신 정책을 동기화한 뒤 다시 확인해야 합니다.':
      '이 설명에서 확정해 전달할 정책 문구가 없습니다.',
    failed?'검사 '+checked+'건 중 '+failed+'건이 기준과 다릅니다.':
      state==='checked-target-only'?'대상에 등록한 검사 '+checked+'건을 통과했습니다.':
      scoped?'이 정책의 구현을 직접 확인한 검사가 없습니다.':'현재 구현이 기준을 충족하는지 확인하지 못했습니다.',
    '실제 서비스에 배포됐는지는 확인하지 못했습니다.'
  ];
  const result={audience,facts,summary,blockers:[...blockers]};
  if(audience==='customer') return result;
  if(scoped) {
    result.targetVerification=verification;
    if(verification.failed) summary.push('별도의 파일 검사 '+verification.failed+'건이 기준과 다릅니다.');
  }
  result.workState=workState;
  if(audience==='lead') {
    summary.push('공유 업무 '+workState.reports+'건 중 완료 보고는 '+workState.reportedDone+'건입니다.');
    if(workState.stale) summary.push('이전 정책으로 인계한 업무 '+workState.stale+'건을 다시 확인하세요.');
    if(workState.followUp || workState.conflicts) summary.push('인계에 남은 문제와 후속 작업을 확인하세요.');
  } else {
    result.checks=required.filter(r=>r.checked).map(({kind,checked,failed})=>({kind,checked,failed}));
    const actions={'resolve-blockers':'차단 사유를 먼저 해소하세요.','fix-checks':'불일치한 구현을 수정하고 다시 검사하세요.',
      'review-handoff':'공유 인계에서 실패한 검사와 다음 작업을 확인하세요.',
      'review-decisions':'관련 결정의 적용 범위를 확인하세요.','verify-target':'대상에 구현 검사를 추가하세요.',
      'verify-outside-target':'다른 구성 요소와 실제 배포 환경을 별도로 확인하세요.'};
    summary.push(actions[workState.next]);
  }
  return result;
}

export async function workBrief(cfg, {target,feature,requirement,query,memory=false,audience,policy:policyId,sharedOnly=false,
    'from-project':from,'from-target':other,claim,hops=0}) {
  if(audience!==undefined && (!['developer','lead','customer'].includes(audience) || memory) ||
      policyId!==undefined && (!audience || typeof policyId!=='string' ||
        !/^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,79}$/.test(policyId))) throw new RangeError('invalid-audience');
  if(!Number.isInteger(hops) || hops<0 || hops>4) throw new RangeError('invalid-hops');
  const reference=[from,other,claim].some(s=>s!==undefined);
  if(reference && (memory!==true || !from?.trim() || !sourcePath(other) || !claim?.trim() ||
      /^(shared|private)\//i.test(other) || /\.(md|markdown)$/i.test(other))) throw new RangeError('invalid-reference');
  if (cfg?.mode !== 'project' || cfg.schema < 3 || !sourcePath(target) ||
      /^(shared|private)\//i.test(target) || /\.(md|markdown)$/i.test(target) ||
      (query!==undefined && (typeof query!=='string' || query.length>2000)) ||
      (feature !== undefined && !/^[\p{L}\d][\p{L}\d_.-]{0,79}$/u.test(feature)) ||
      (requirement !== undefined && (!sourcePath(requirement) ||
        !/^shared\/requirements\/.+\.md$/.test(requirement)))) throw new RangeError('invalid-target');

  const {index,skipped} = await inspectWorkspace(cfg,{scope:'shared',policyTargets:[target]});
  const asOf=new Date().toISOString().slice(0,10);
  const policy = index.policy({target,action:'edit',asOf});
  const team = teamFor(cfg);
  const root = ancestors(cfg.root)[0] ?? cfg;
  const sync = synchronization(root);
  const {modules:impact,overlaps:work,incomplete} = collaboration(cfg,[target],{
    feature,includeHandoff:true,sharedOnly:sharedOnly || !!audience});
  const blockers = new Set(), review = new Set();
  if (skipped.length || index.issuesFor(target,'edit').length) blockers.add('policy-incomplete');
  if (policy.unresolved.length) blockers.add('policy-unresolved');
  if (!['local','current'].includes(sync.status)) blockers.add('check-policy-sync');
  if (!team) review.add('no-team-policy');
  else if (sync.kind === 'local') review.add('no-shared-channel');

  const required = policy.required.map(({path,title,reason,hash,applicability,origin}) => ({
    path,title,reason,hash,applicability,origin,...(path.startsWith('@team/') ? {text:index.byPath.get(path).text} : {})
  }));
  const known = new Set(required.map(r=>r.path));
  const decisions=decisionInput(index,target,known,asOf,query);

  let plan;
  if (requirement) {
    const req = await documentAt(cfg,requirement);
    const roadmap = await documentAt(cfg,'shared/roadmap.md');
    const line = roadmap?.text.split('\n').findIndex(s => s.trimStart().startsWith('|') && s.includes(requirement));
    plan = {path:requirement,title:req?.title,status:req?.fm.status};
    if (req?.fm.type !== 'requirement') blockers.add('missing-requirement');
    if (line >= 0) plan.roadmap = {path:roadmap.path,line:line+1};
    else review.add('roadmap-entry-not-found');
  }

  const checks = [];
  const native=nativeAvailable();
  let current;
  const authority=authorityFor(cfg);
  try {
    // 승인 검사와 동일한 원본 목록을 쓴다. 검사 설정이 없는 프로젝트는 원문을 재탐색하지 않는다.
    const result = authority || team?.workspace.checks.length || readLocal(cfg.root,manifest) !== null
      ? await snapshot(cfg) : {checks:[],violations:[]};
    if(authority) {
      current={rules:result.rules,config:result.config};
      if(!native && (!sameRules(authority,result) ||
          decisions.some(d=>d.required && authority.rules[d.path]!==d.hash))) blockers.add('unapproved-changes');
    }
    for (const item of result.checks) {
      if (comparePath(item.target)!==comparePath(target)) continue;
      const passed = !result.violations.includes(item);
      checks.push({...item,passed});
      if (!passed) blockers.add('implementation-mismatch');
      // Only an explicit target check can introduce a local design rule.
      // Team documents are already resolved with their signed area restrictions.
      if(native && !team && item.rule.startsWith('shared/design/') && !known.has(item.rule)) {
        const doc=await documentAt(cfg,item.rule);
        if(!doc || doc.hash!==result.rules[item.rule] || doc.fm.type!=='design' ||
            doc.fm.status!=='확정' || inspectShare(doc.text,0).report.count) {
          blockers.add('policy-incomplete');
          continue;
        }
        known.add(item.rule);
        required.push({path:item.rule,title:doc.title,hash:doc.hash,reason:'구현 검사'});
      }
    }
    if (!checks.length) review.add('no-target-check');
  } catch { blockers.add('checks-unavailable'); }

  if (incomplete) blockers.add('work-unavailable');
  if (feature && !work.some(t=>t.reasons.includes('feature'))) review.add('feature-not-tracked');
  for (const t of work) {
    if (t.conflict) blockers.add('conflicting-handoff');
    if (t.stale) {
      if (t.status==='done') review.add('completed-under-other-policy');
      else blockers.add('handoff-before-policy-change');
    }
    if (['review','paused'].includes(t.status) && !t.handoff?.next?.trim()) review.add('missing-next-step');
    if (t.handoff?.failed?.trim()) review.add('reported-failure');
    if (t.status==='done' && t.handoff?.remaining?.trim()) review.add('reported-remaining');
  }
  let engine, candidates=[], extra={}, context;
  if(native){
    const scope=decisionScope(required,authority,current,team,
      ['policy-incomplete','policy-unresolved','checks-unavailable','check-policy-sync'].some(b=>blockers.has(b)));
    let planning={};
    if(!requirement) {
      try { planning=await planningInput(cfg); }
      catch { review.add('planning-unavailable'); }
    }
    const selected=new Set(required.filter(r=>r.reason!=='공통 컨벤션').map(r=>r.path));
    const graph=hops ? await graphInput(cfg,index,selected,requirement,hops,asOf) : undefined;
    let source;
    if(reference) {
      const origin=projectAt(from);
      if(!origin || comparePath(origin.root)!==comparePath(path.resolve(from)) ||
          comparePath(origin.root)===comparePath(cfg.root)) throw new RangeError('invalid-reference');
      source={root:origin.root,target:other,claim};
    }
    context=projectContext({target,feature,query,asOf,decisions,...planning,checks,graph,policy:scope,
      blocked:[...blockers].some(b=>b!=='implementation-mismatch'),
      work:work.map(t=>({status:t.status,conflict:!!t.conflict,stale:!!t.stale,
        missingNext:['review','paused'].includes(t.status) && !t.handoff?.next?.trim(),
        failed:!!t.handoff?.failed?.trim(),remaining:!!t.handoff?.remaining?.trim()}))},
      memory===true ? cfg.root : undefined, source);
    const result=context.brief;
    if(result.rules?.length!==required.length) throw Error('incompatible-engine');
    for(const reason of result.decisionBlockers) blockers.add(reason);
    for(const [i,row] of result.rules.entries()) Object.assign(required[i],row);
    engine='rust';
    candidates=result.candidates;
    extra={appliedEvidence:result.appliedEvidence,verification:result.verification,truncated:result.truncated,
      workState:result.workState};
    if(result.definitions.length) extra.definitions=result.definitions;
    if(result.trace) {
      extra.trace=result.trace;
      if(result.trace.stops.length) review.add('partial-trace');
      if(result.trace.paths.some(p=>p.reason==='check-dependent')) review.add('check-dependents');
    }
    if(result.definitions.length>1) review.add('ambiguous-definition');
    if(result.claims.length) extra.claims=result.claims;
    if([...result.candidates,...result.appliedEvidence].some(d=>d.partial)) review.add('partial-evidence');
    if(result.truncated) review.add('partial-context');
    if(result.plans.length===1) {
      plan=result.plans[0];
      if(!plan.roadmap) review.add('roadmap-entry-not-found');
    } else if(result.plans.length>1) {
      extra.planCandidates=result.plans;
      review.add('multiple-requirements');
    }
  } else {
    if(memory===true || audience) throw Error('engine-not-installed');
    engine='legacy';
    for (const d of decisions) {
      if(d.required) continue;
      const line=mentions(d.text,target);
      if(line) candidates.push({path:d.path,title:d.title,line});
    }
    if(query || hops) review.add('engine-not-installed');
  }
  if (candidates.length) review.add('check-referenced-decisions');
  if(native && !audience) {
    try {
      const graph=await ontologyFor(cfg,{target,query,asOf,anchors:[...candidates,...required].map(r=>r.path)});
      if(graph) extra.ontology=graph;
    } catch {review.add('ontology-unavailable');}
  }
  const report = sharedOutput({engine,asOf,target,feature,plan,...extra,
    team: {repo:team?.repo, version:team?.version, sync:sync.status},
    authority:authority ? {revision:authority.revision,head:authority.head,
      matches:!blockers.has('unapproved-changes') && !blockers.has('checks-unavailable')} : undefined,
    required,unresolved:policy.unresolved,candidates,checks,
    affected:impact.affected.map(({repo,id,owners})=>({repo,id,owners})), work});
  if (report.redacted) review.add('redacted');
  if(audience) return explain(report,audience,policyId,blockers);
  if(native && !sharedOnly) {
    try {
      const previous=lastObservation(cfg,target,authority?.head??null);
      if(previous) report.localObservation=previous;
    } catch {review.add('observation-unavailable');}
  }
  if(memory===true) {
    if(!sharedOnly){
      try {
        const local=await ontologyFor(cfg,{scope:'private',target,query,asOf});
        if(local)report.localOntology=local;
      } catch {review.add('local-ontology-unavailable');}
    }
    report.localMemory=context.localMemory;
    if(report.localMemory.conflicts.length) review.add('conflicting-memory');
    if(report.localMemory.alternatives.length) review.add('reconsider-alternative');
    if(reference) report.localReference={claim,target:other,...context.localReference};
  }
  return {blockers:[...blockers],review:[...review],...report};
}
