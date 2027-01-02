// 보호할 원본은 첫 도구 호출 전에 고정한다. 변경된 설계로 이전 결정을 대체하지 않는다.
import fs from 'node:fs';
import path from 'node:path';
import { pluginVersion } from './config.mjs';
import { digest, mapFiles, parseFrontmatter, readDocument, scanDocuments } from './documents.mjs';
import { linkTokens } from './links.mjs';
import { inspectWorkspace } from './task-context.mjs';
import { ruleFolder, validPath } from './rule-path.mjs';
import { checkImplementation, manifest, tableEvidence } from './guard-checks.mjs';
import { patchFiles, readTrail, safeSession, trailDir,receiptScope } from './trail.mjs';
import {editable,inventory,changes} from './workspace-files.mjs';
import {teamStatus,affects} from './team-sync.mjs';
import {collaboration,editActivity,observeChanges} from './team-work.mjs';
import { sharedOutput } from './share-check.mjs';
import { decisionInput, decisionScope, nativeAvailable, project } from './engine.mjs';
import { approvedState, authorityRoot, inside, policyBase, sameRules } from './decision-approval.mjs';

const folders = {...ruleFolder, design:'shared/design'};
const slash = p => p.split(path.sep).join('/');
const key = p => process.platform === 'win32' ? p.toLowerCase() : p;
const hash = obj => digest(JSON.stringify(obj));
const active = d => Object.hasOwn(folders,d.fm.type) && d.path.startsWith(folders[d.fm.type] + '/') &&
  d.fm.status === (d.fm.type === 'convention' ? '사용 중' : '확정');
const prefix = '[SiloRoot] ';
const review = '원본과 구현을 함께 바꿔 기준을 맞추지 마세요. 변경안은 별도 제안으로 남기고 사용자에게 검토를 요청하세요.';

import {ancestors,projectAt,physical,family,teamAuthority,teamFor,relative} from './workspace-policy.mjs';
import {pinFile,teamFile} from './team-trust.mjs';
export {projectAt};

export function authorityFor(cfg) {
  return teamAuthority(teamFor(cfg)) ?? approvedState(cfg);
}

async function documents(cfg) {
  const docs = [];
  for (const folder of Object.values(folders)) {
    const {files,skipped} = await scanDocuments(cfg,{scope:'shared',folder});
    if (skipped.length) throw Error('partial');
    const loaded = await mapFiles(files, file => readDocument(file));
    for (const doc of loaded) if (active(doc)) docs.push(doc);
  }
  return docs.sort((a,b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0);
}

export async function snapshot(cfg,{inventory=false}={}) {
  const docs = await documents(cfg);
  const rules = new Map(docs.map(d => [d.path,d.hash]));
  const { hash:config, checks, violations } = checkImplementation(cfg,rules,inventory?undefined:teamFor(cfg)?.workspace.checks);
  return {version:1, rules:Object.fromEntries(rules), config, checks, violations, evidence:tableEvidence(cfg,docs)};
}

export function compare(base, current) {
  if (base?.version !== 1 || !base.rules || typeof base.rules !== 'object' || Array.isArray(base.rules) ||
      !Object.hasOwn(base,'config')) throw Error('invalid snapshot');
  const before = base.rules, after = current.rules;
  const changed = Object.keys(before).filter(p => before[p] !== after[p]);
  const added = Object.keys(after).filter(p => !Object.hasOwn(before,p));
  const configChanged = base.config !== current.config;
  const { violations } = current;
  const rowKey = r => JSON.stringify([r.rule,r.target,r.line]);
  const currentRows = new Map(current.evidence.rows.map(r=>[rowKey(r),r.positions]));
  const recheck = base.evidence.rows.filter(r=>before[r.rule]===after[r.rule] &&
    r.positions.some(p=>!currentRows.get(rowKey(r))?.includes(p))).map(({rule,target,line})=>({rule,target,line}));
  return {changed,added,configChanged,violations,recheck,checked:current.checks.length,
    limited:current.evidence.limited || base.evidence.limited,
    status: changed.length || added.length || configChanged || violations.length || recheck.length ? 'review' :
      current.checks.length ? 'checksPassed' : 'unverified'};
}

function statePath(cfg,session) {
  const dir = path.join(cfg.stateDir,'guard');
  for (const part of [path.dirname(cfg.stateDir),cfg.stateDir,dir]) {
    try { fs.mkdirSync(part,{mode:0o700}); }
    catch (e) { if (e.code !== 'EEXIST') throw e; }
    if (!fs.lstatSync(part).isDirectory()) throw Error('invalid state directory');
  }
  return path.join(dir,digest(session)+'.json');
}

// 동시에 도착한 훅은 먼저 완성된 기준 하나만 공유한다. 메시지 전환·압축으로 갱신하지 않는다.
async function baseline(cfg,session,start,listings) {
  const file = statePath(cfg,session);
  let created = false;
  if (!fs.existsSync(file)) {
    if (!start) return;
    const data = await snapshot(cfg);
    data.workingTree=inventory(cfg,{listings});
    try {
      fs.writeFileSync(file,JSON.stringify({data,checksum:hash(data)}),{flag:'wx',mode:0o600});
      created = true;
    }
    catch (e) { if (e.code !== 'EEXIST') throw e; }
  }
  if (!fs.lstatSync(file).isFile()) throw Error('invalid state');
  const {data,checksum} = JSON.parse(fs.readFileSync(file,'utf8'));
  if (data?.version !== 1 || checksum !== hash(data)) throw Error('invalid baseline');
  return {data,created};
}

function targets(input) {
  const tool = input.tool_name, data = input.tool_input ?? {};
  if (tool === 'apply_patch') {
    const files = patchFiles(data.command ?? data.patch,input.cwd);
    if (!files.length) throw Error('unknown patch');
    return files;
  }
  if (!['Edit','Write','MultiEdit','NotebookEdit'].includes(tool)) return [];
  const file = data.file_path ?? data.notebook_path;
  if (!file || typeof file !== 'string') throw Error('unknown file');
  return [path.resolve(input.cwd,file)];
}

// 문서 전체를 쓰는 호출은 새 확정도 미리 검사한다. 조각 편집과 임의 셸 쓰기는 종료 시 다시 확인한다.
function publishes(input,rel) {
  if (!Object.values(folders).some(dir=>rel.startsWith(dir+'/')) || !/\.markdown$|\.md$/i.test(rel)) return false;
  const data = input.tool_input;
  let text;
  if (input.tool_name === 'Write') text = data.content;
  if (input.tool_name === 'apply_patch') {
    const patch = data.command ?? data.patch;
    for (const part of patch.split(/^\*\*\* /m)) {
      if (!part.startsWith('Add File: ')) continue;
      const [head,...lines] = part.split(/\r?\n/);
      const file = path.resolve(input.cwd,head.slice(10).trim());
      if (!key(slash(file)).endsWith('/'+key(rel))) continue;
      text = lines.filter(l=>l.startsWith('+')).map(l=>l.slice(1)).join('\n');
    }
  }
  return typeof text === 'string' && active({path:rel,fm:parseFrontmatter(text.replace(/^\uFEFF/,'').replace(/\r\n/g,'\n'))});
}

// 정확히 명시한 규칙만 필수다. 코드 경로 인용과 직접 연결은 검토 후보로만 쓴다.
async function relevant(cfg,base,paths,session,authority,current,team) {
  const {index,skipped}=await inspectWorkspace(cfg,{scope:'shared',policyTargets:paths});
  if (skipped.length) return deny(prefix+'규칙 일부를 읽지 못해 편집을 보류합니다.');
  const docs=await documents(cfg);
  const byPath=new Map(docs.map(d=>[d.path,d]));
  const blocked = new Set();
  const required = new Set(), candidates = new Set(), unknown = new Set();
  const targets = new Set(paths.map(key));
  const asOf=new Date().toISOString().slice(0,10);
  let judgment;
  for (const target of paths) {
    const policy = index.policy({target,action:'edit',asOf});
    // A read receipt cannot repair missing dependencies or conflicting decisions.
    if (index.issuesFor(target,'edit').length)
      return deny(prefix+'필수 규칙 또는 연결된 근거를 확인하지 못했습니다. policy-incomplete');
    if(nativeAvailable()) {
      const decisions=decisionInput(index,target,new Set(policy.required.map(r=>r.path)),asOf);
      if(decisions.length) {
        const scope=decisionScope(policy.required,authority,current,team,
          !!policy.unresolved.length);
        judgment=project({target,asOf,decisions,policy:scope});
        if(judgment.decisionBlockers.length)
          return deny(prefix+'결정의 충돌 또는 승인 상태를 먼저 확인하세요. '+
            judgment.decisionBlockers.join(', '));
      }
    }
    for (const r of policy.required) if (r.reason !== '공통 컨벤션'||r.origin!==undefined) required.add(r.path);
    for (const r of policy.unresolved) {
      if (r.reason?.endsWith('conflict')) blocked.add(r.policy_id);
      else unknown.add(r.path);
    }
  }
  if (blocked.size) return deny(prefix+'정책이 충돌합니다. 사용자 또는 담당자의 검토가 필요합니다. '+JSON.stringify(sharedOutput([...blocked].slice(0,8))));
  if (unknown.size && authority) return deny(prefix+'확인하지 못한 정책이 있습니다. 적용 조건과 서명된 기준을 검토하세요.');
  for (const check of base.checks) if (targets.has(key(check.target))) required.add(check.rule);
  for (const d of docs) {
    if (!linkTokens(d.text).some(t => targets.has(key(t.raw.replace(/^\.\//,''))))) continue;
    candidates.add(d.path);
    for (const refs of d.refs) for (const ref of refs) {
      if (byPath.get(ref)?.fm.type === 'decision') candidates.add(ref);
    }
  }
  const {token}=receiptScope(cfg),proofs=new Set(),seen=new Set();
  const roots=new Map();
  for (const p of paths) for (const c of ancestors(path.dirname(path.join(cfg.root,p)))) roots.set(key(c.root),c);
  for (const c of roots.values()) {
    const trail=path.join(trailDir(c),session+'.jsonl');
    if (!fs.lstatSync(trailDir(c),{throwIfNoEntry:false})?.isDirectory() ||
        !fs.lstatSync(trail,{throwIfNoEntry:false})?.isFile()) continue;
    for (const e of readTrail(trail)) if(e.kind==='read' && e.proof &&
      (!authority?.updated.has(e.path)||e.ts>authority.updated.get(e.path))) proofs.add(e.proof);
  }
  for (const p of [...required,...candidates]) {
    const hash=index.byPath.get(p)?.hash??byPath.get(p)?.hash;
    if(hash && proofs.has(token(cfg,p,hash))) seen.add(p);
  }
  for (const p of required) candidates.delete(p);
  const missing = [...required].filter(p=>!seen.has(p));
  const suggested = [...candidates].filter(p=>!seen.has(p));
  if (!missing.length && !suggested.length && !unknown.size) return;
  // Hook output is visible to the host. Give locations, never document text,
  // handoffs or private events. Evidence is advisory and cannot relax a denial.
  let evidence;
  if(paths.length===1 && judgment) {
    const pending=new Set([...missing,...suggested]);
    evidence=[...judgment.appliedEvidence,...judgment.candidates].filter(d=>pending.has(d.path)&&d.evidence.length)
      .slice(0,4).map(d=>({path:d.path,lines:d.evidence.map(e=>e.line),partial:d.partial}));
  }
  const details = sharedOutput({required:missing.slice(0,8), candidates:suggested.slice(0,8),
    evidence,unresolved:[...unknown].slice(0,5), total:missing.length+suggested.length+unknown.size});
  const msg = prefix+'편집 대상의 필수 규칙과 관련 후보를 확인하세요. 후보는 참고용입니다. '+
    '/siloroot:context 또는 /siloroot:search로 확인하고 상충하면 사용자에게 알려 주세요. '+JSON.stringify(details);
  return missing.length ? deny(msg) : {hookSpecificOutput:{hookEventName:'PreToolUse',additionalContext:msg}};
}

function deny(reason) {
  return {hookSpecificOutput:{hookEventName:'PreToolUse',permissionDecision:'deny',permissionDecisionReason:reason}};
}

function stop(input,message,details,repeat=false) {
  // Codex가 reason을 새 사용자 요청으로 사용한다. 경로와 문서 데이터는 사용자 알림에만 둔다.
  const systemMessage = details ? message+' '+JSON.stringify(details) : message;
  return input.stop_hook_active || repeat ? {systemMessage} : {decision:'block',reason:message,systemMessage};
}

// 같은 미해결 항목을 다음 대화마다 모델에 다시 보내지 않는다. 기준 자체는 유지한다.
function repeated(cfg,session,diff) {
  const file = statePath(cfg,session)+'.notice';
  const st = fs.lstatSync(file,{throwIfNoEntry:false});
  if (st && (!st.isFile() || st.nlink !== 1)) throw Error('invalid notice');
  if (diff.status !== 'review') {
    if (st) fs.unlinkSync(file);
    return false;
  }
  const mark = hash(diff);
  if (st && st.size === mark.length && fs.readFileSync(file,'utf8') === mark) return true;
  fs.writeFileSync(file,mark,{mode:0o600});
  return false;
}

function coordinationNotices(cfg,team,paths,session,stopping=false) {
  const notice=[];
  if(team) {
    const active=editActivity(cfg,team,paths,session,stopping);
    if(active.count) notice.push('동시 편집 충돌 가능성이 있습니다. 같은 파일을 편집 중인 다른 세션 '+active.count+'개를 확인하세요.');
    if(active.partial) notice.push('동시 편집 신호 일부를 확인하지 못했습니다.');
  }
  if(paths.length) {
    const {overlaps,incomplete}=collaboration(cfg,paths);
    if(overlaps.length) notice.push('관련 작업이 진행 중입니다. '+JSON.stringify(sharedOutput(overlaps.slice(0,5))));
    if(incomplete) notice.push('공유 작업 목록을 확인하지 못했습니다.');
  }
  return notice;
}

async function guardWorkspace(input,cfg,files,code,listings) {
    const stopping=input.hook_event_name==='Stop';
    const session = safeSession(input.session_id);
    if (!session) throw Error('no session');
    const authority = authorityFor(cfg);
    const team=authority && teamFor(cfg);
    const top=team&&ancestors(cfg.root)[0];
    const work={scope:cfg.root,paths:code,session,stopping};
    const sync=team&&!stopping&&await teamStatus(top,work);
    if (!stopping && team && affects(team,sync,files))
      return deny(prefix+'관련 팀 정책을 동기화해야 합니다. team.mjs status로 확인하세요. '+sync.status);
    const state = await baseline(cfg,session,!stopping,listings);
    if(!stopping&&sync?.kind==='relay'&&sync.status==='pending'&&!files.length)
      return deny(prefix+'동기화 상태 pending. 대상을 알 수 없는 간접 변경은 정책을 확인한 뒤 진행하세요.');
    if (!state && !authority) return;
    const current = stopping || authority ? await snapshot(cfg) : null;
    const base = policyBase(state?.data ?? current,authority,current);
    if (stopping) {
      const diff = compare(base,current);
      if (state?.data.workingTree) {
        const delta=changes(cfg,state.data.workingTree,listings);
        if(delta.paths.length>1000 || delta.limited) diff.limited=true;
        const observed=delta.paths.slice(0,1000);
        const sync=team&&await teamStatus(top,{...work,paths:observed});
        const notice=team?coordinationNotices(cfg,team,observed,session,true):[];
        if(observed.length && nativeAvailable()) {
          try {
            observeChanges(cfg,observed,state.data.workingTree,delta,current,authority?.head??null,
              !!diff.limited || !!(team && !['current','local','verified'].includes(sync.status)));
          } catch {notice.push('로컬 변경 관찰을 저장하지 못했습니다. 다음 작업에서 다시 검사하세요.');}
        }
        if(sync?.overlaps)notice.push('다른 세션의 작업과 충돌할 수 있습니다. '+sync.overlaps+'개 작업을 확인하세요.');
        if(delta.paths.length) {
          if(team && affects(team,sync,delta.paths.map(p=>path.join(cfg.root,p))))
            return stop(input,prefix+'작업 중 팀 정책이 변경됐거나 최신성을 확인하지 못했습니다.',{status:sync.status});
          const outcome=await relevant(cfg,base,observed,session,authority,current,team);
          if (outcome?.hookSpecificOutput?.permissionDecision==='deny') {
            diff.status='review';
            diff.policy={reason:outcome.hookSpecificOutput.permissionDecisionReason,
              observed:delta.paths.length,attribution:'unknown'};
          }
          const unchecked=delta.paths.filter(p=>!current.checks.some(c=>key(c.target)===key(p)));
          if(team && unchecked.length && diff.status!=='review' && !diff.limited)
            notice.push('관측된 변경 중 '+unchecked.length+'개 파일에 구현 검사가 없습니다. 미검증으로 표시하세요.');
        }
        if(diff.limited) notice.push('변경 검사 범위가 제한되어 일부 파일은 미검증입니다.');
        if(notice.length && diff.status!=='review') return {systemMessage:prefix+notice.join(' ')};
        if(notice.length) diff.coordination=notice;
      }
      const repeat = repeated(cfg,session,diff);
      if (diff.status !== 'review') return;
      const info = sharedOutput({policy:diff.policy,coordination:diff.coordination,changed:diff.changed.slice(0,6),added:diff.added.slice(0,6),
        configChanged:diff.configChanged,violations:diff.violations.slice(0,6),recheck:diff.recheck.slice(0,6)});
      const counts = [diff.changed.length,diff.added.length,diff.violations.length,diff.recheck.length];
      const msg = prefix+'기준 변경·새 확정·구현 검사 실패·표의 값 재검토 건수는 각각 '+counts.join(', ')+
        '입니다. '+(diff.configChanged?'검사 설정도 변경됐습니다. ':'')+review;
      return stop(input,diff.policy?prefix+'작업 공간에서 정책 재확인이 필요한 변경을 감지했습니다. 변경 주체는 미확인입니다.':msg,info,repeat);
    }
    if (authority && !sameRules(authority,current))
      return deny(prefix+'서명된 기준과 다른 변경이 있습니다. 원본과 설정을 확인하고 사용자에게 알려 주세요.');

    const pinned = new Set(Object.keys(base.rules).map(p=>key(path.resolve(cfg.docsRoot,p))));

    for (const file of files) {
      if (inside(authorityRoot(),file) || inside(path.dirname(pinFile(cfg.root)),file)) return deny(prefix+'승인 저장소는 직접 편집할 수 없습니다.');
      const rel = slash(path.relative(cfg.root,file));
      if (!validPath(rel)) continue;
      const doc = slash(path.relative(cfg.docsRoot,file));
      if (key(doc)===key(teamFile) || key(rel) === key(manifest) || key(rel).startsWith('.siloroot/state/guard/') ||
          (authority && key(rel) === '.siloroot/config.json') ||
          pinned.has(key(file)) || publishes(input,doc)) {
        return deny(prefix+'보호 중인 기준은 직접 편집하거나 이동·삭제할 수 없습니다. '+review+
          ' 승인자는 별도 터미널에서 scripts/decision.mjs --help를 확인하세요.');
      }

    }
    let output = code.length ? await relevant(cfg,base,code,session,authority,current,team) : undefined;
    if((code.length || (team && !files.length)) && !output?.hookSpecificOutput?.permissionDecision) {
      const notice=coordinationNotices(cfg,team,code,session);
      if(sync?.overlaps) notice.push('다른 세션의 작업과 충돌할 수 있습니다. '+sync.overlaps+'개 작업을 확인하세요.');
      if(sync && !['current','local','verified'].includes(sync.status)) notice.push('동기화 상태 '+sync.status);
      if(!files.length && sync?.status==='pending')
        notice.push('간접 변경 대상을 확인할 수 없습니다. 관련 변경은 정책 확인 후 진행하세요. 종료 시 변경 경로를 다시 검사합니다.');
      if(notice.length) output={...output,hookSpecificOutput:{hookEventName:'PreToolUse',additionalContext:
        [output?.hookSpecificOutput?.additionalContext,prefix+notice.join(' ')].filter(Boolean).join('\n')}};
    }
    if (state.created && cfg.plugin && cfg.plugin !== pluginVersion()) {
      return {...output,systemMessage:prefix+'설치본과 작업 공간에 반영된 버전이 다릅니다. /siloroot:update로 차이를 확인하세요.'};
    }
    return output;
}

export async function guard(input) {
  const stopping=input.hook_event_name==='Stop';
  if (!stopping && input.hook_event_name!=='PreToolUse') return;
  try {
    const start=projectAt(input.cwd);
    if (!start && (stopping || !['Edit','Write','MultiEdit','NotebookEdit','apply_patch'].includes(input.tool_name))) return;
    const files=stopping ? [] : targets(input).map(physical);
    const layers=new Map(), code=new Map(), listings=new Map();
    const add=c=>layers.set(key(c.root),c);
    if (!files.length) {
      for (const c of family(start,undefined,{enforce:true,listings})) add(c);
    } else {
      if (start) add(start);
      for (const file of files) {
        const chain=ancestors(path.dirname(file));
        for (const c of chain) add(c);
        const owner=chain.find(c=>start&&key(c.root)===key(start.root))??chain.at(-1);
        if (!owner) continue;
        const rel=relative(owner.root,file);
        if (editable(rel)) {
          if (!code.has(key(owner.root))) code.set(key(owner.root),[]);
          code.get(key(owner.root)).push(rel);
        }
      }
    }
    const results=[];
    for (const cfg of layers.values()) {
      const out=await guardWorkspace(input,cfg,files,code.get(key(cfg.root))??[],listings);
      if (out?.hookSpecificOutput?.permissionDecision==='deny') return out;
      if (out) results.push(out);
    }
    if (results.length<=1) return results[0];
    const messages=results.map(r=>r.systemMessage).filter(Boolean).join('\n');
    if (stopping) {
      const block=results.find(r=>r.decision==='block');
      return {...block,systemMessage:messages};
    }
    const context=results.map(r=>r.hookSpecificOutput?.additionalContext).filter(Boolean).join('\n');
    return {...(messages && {systemMessage:messages}),...(context && {hookSpecificOutput:{hookEventName:'PreToolUse',additionalContext:context}})};
  } catch (error) {
    if (!stopping && error.teamCode==='missing-workspace-config' && ['Bash','PowerShell'].includes(input.tool_name) &&
        /^git (status|rev-parse --show-toplevel)( --short)?$/.test(input.tool_input?.command?.trim()))
      return {hookSpecificOutput:{hookEventName:'PreToolUse',additionalContext:prefix+'공유 폴더의 로컬 설정이 누락되었습니다. 작업 공간을 초기화하세요.'}};
    const hint={
      'missing-workspace-config':'팀 문서가 있지만 로컬 설정이 없습니다. 새로 받은 저장소면 /siloroot:init으로 준비하고 기존 기기라면 설정을 복구하세요.',
      'untrusted-team':'받은 팀 정책을 아직 신뢰하지 않았습니다. /siloroot:team에서 관리자가 별도로 제공한 공개키로 참여하세요.',
      'pending-release':'팀 정책이 변경됐습니다. /siloroot:team에서 새 버전을 검토하세요.',
      'missing-team':'승인한 팀 정책 파일이 없습니다. 기존 정책을 복구한 뒤 /siloroot:team에서 점검하세요.',
    }[error.teamCode];
    const msg = prefix+(hint||'기준을 확인하지 못했습니다. 설정과 보호 상태를 검토하고 미검증으로 보고하세요.');
    return stopping ? stop(input,msg) : deny(msg);
  }
}
