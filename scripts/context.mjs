#!/usr/bin/env node
import { recordLookup } from '../lib/trail.mjs';
import { prepareWatch, listWatches, startWatch, stopWatch, policySession, policyDelivery, withText, sendJson } from '../lib/policy-watch.mjs';
import { parseArgs } from 'node:util';
import { loadConfig } from '../lib/config.mjs';
import {projectAt,teamFor,impactAreas,relative,ancestors} from '../lib/workspace-policy.mjs';
import path from 'node:path';
import { VOCAB } from '../lib/vocab.mjs';
import { inspectWorkspace, validPath } from '../lib/task-context.mjs';
import { impact, readReviews, recordReview, reviewStatus } from '../lib/review.mjs';
import { decisionChecks, validAudience, validDay } from '../lib/decision-review.mjs';
import { inspectShare, sharedOutput } from '../lib/share-check.mjs';
import {collaboration} from '../lib/team-work.mjs';
import {teamStatus} from '../lib/team-sync.mjs';

const usage = 'node scripts/context.mjs <작업 공간> policy|validate|impact [--scope shared|private|workspace] [--target 경로] [--action edit] [--type 종류] [--changed 경로] [--record] [--watch|--check|--list|--unwatch] [--compact --target 경로 ...]';
const str = { type: 'string' }, flag = { type: 'boolean' };
function invalid(message) { throw new RangeError(message); }

async function main() {
  const { positionals, values } = parseArgs({ allowPositionals: true, options: {
    scope: str, target: { ...str, multiple: true }, compact: flag, action: str, type: str, changed: str, record: flag, watch: flag, check: flag, list: flag, unwatch: flag, help: flag, draft:flag,
    audience:str, 'as-of':str, full:flag, feature:str, module:{...str,multiple:true}, contract:{...str,multiple:true},
  } });
  if (values.help) return console.log(usage+'\npolicy --compact는 같은 메시지에서 이미 전달한 코드 규칙을 reused로 표시합니다. --full을 추가하면 다시 출력합니다.\npolicy --scope shared --target shared/decisions/example.md --type decision --draft  (표준 입력으로 공유 전 초안 점검, 검토 필요 시 종료 코드 4)\npolicy [--audience 대상] [--as-of YYYY-MM-DD]로 적용 대상과 효력 기준일을 확인합니다. 기본 기준일은 UTC 오늘입니다.\n선택 속성 policy_id는 같은 정책에 유지하고 supersedes에는 대체할 결정의 문서 뿌리 기준 경로 하나를 적습니다.');
  const [root, mode] = positionals;
  if (positionals.length !== 2 || !['policy', 'validate', 'impact'].includes(mode)) invalid(usage);
  const cfg = loadConfig(root) ?? projectAt(root);
  if (!cfg) invalid('작업 공간을 찾지 못했습니다.');
  const { scope = 'workspace', action = 'edit', type, record = false } = values;
  const normalize = s => s?.replaceAll('\\', '/').replace(/^\.siloroot\//, '');
  const targets = [...new Set((values.target ?? []).map(normalize).map(p=>
    mode==='policy' && validPath(p) && !/^(shared|private)\//.test(p) ? relative(cfg.root,path.resolve(root,p)) : p))];
  const [target] = targets, changed = normalize(values.changed);
  if (values.full && !values.compact) invalid(usage);
  if ((targets.length > 1 && !values.compact) || (values.compact &&
      (mode !== 'policy' || !target || values.list || values.check || values.unwatch))) invalid(usage);
  if (!['private', 'shared', 'workspace'].includes(scope) ||
      (scope !== 'workspace' && (cfg.schema < 3 || cfg.mode === 'home'))) invalid('지원하지 않는 범위입니다.');
  for (const p of [...targets, changed]) {
    if (p === undefined) continue;
    if (!validPath(p) || (scope !== 'workspace' && !p.startsWith(scope + '/') &&
        !(mode === 'policy' && !/^(shared|private)\//.test(p)))) invalid('선택한 범위의 상대 경로를 지정하세요.');
  }
  if (!/^[\p{L}\d_-]+$/u.test(action) || (type !== undefined && (!Object.hasOwn(VOCAB, type) || mode !== 'policy'))) invalid(usage);
  if ((record && (mode !== 'validate' || !target)) || (changed !== undefined && mode !== 'impact') ||
      (target && mode === 'impact')) invalid(usage);
  const tracking = [values.watch, values.check, values.list, values.unwatch].filter(Boolean).length;
  let draft;
  if (values.draft) {
    if (mode !== 'policy' || tracking || targets.length !== 1 || !type ||
        (!target.startsWith('shared/') && type !== 'decision') ||
        !/\.(md|markdown)$/i.test(target)) invalid('policy --target 경로 --type 종류 --draft를 사용하세요.');
    const bytes = [];
    let size = 0;
    for await (const chunk of process.stdin) {
      size += chunk.length;
      if (size > 2*1024*1024) invalid('초안은 2MB 이하여야 합니다.');
      bytes.push(chunk);
    }
    draft = Buffer.concat(bytes).toString('utf8').replace(/^\uFEFF/,'').replace(/\r\n/g,'\n');
  }
  const {audience,'as-of':asOf} = values;
  if ((audience !== undefined && (mode !== 'policy' || !validAudience(audience))) ||
      (asOf !== undefined && (mode !== 'policy' || !validDay(asOf)))) invalid('policy의 적용 대상과 기준일(YYYY-MM-DD)을 확인하세요.');
  const task = { target, action, scope, type, audience, asOf };
  const session = tracking ? policySession(cfg) : null;
  if (tracking) {
    if (mode !== 'policy' || tracking !== 1 || !session) invalid('규칙 추적에는 활성 세션과 policy 명령이 필요합니다.');
    if (values.list) {
      if (target || values.action || type || scope === 'private') invalid(usage);
      return console.log(JSON.stringify(listWatches(cfg, session, scope)));
    }
    if (values.unwatch) {
      if ((!target && Object.keys(values).length !== 1) || scope === 'private') invalid(usage);
      stopWatch(cfg, session, target ? task : undefined);
      return console.log(JSON.stringify({ watching: false }));
    }
    if (!target || cfg.mode === 'home' || cfg.schema < 3 || scope === 'private') invalid('프로젝트의 공유 규칙과 작업 대상을 지정하세요.');
    if (values.check) {
      const { changes: result, commit } = await prepareWatch(cfg, session, task);
      await sendJson(scope==='shared' ? sharedOutput(result) : result);
      commit?.();
      if (result.status === 'unknown') process.exitCode = 4;
      if (result.changed) recordLookup(cfg, result.changed.map(r =>
        ({ kind: 'read', path: r.path, source: 'policy',hash:r.hash })));
      return;
    }
  }
  const policyTargets = mode === 'policy' && !type && !values.draft ? targets : [];
  const { index, skipped, codeOnly } = await inspectWorkspace(cfg, { scope, policyTargets });
  async function attachTeam(output) {
    if(!policyTargets.length || scope==='private'||cfg.mode!=='project'||cfg.schema<3) return;
    const work=collaboration(cfg,policyTargets,{feature:values.feature,modules:values.module,contracts:values.contract});
    if(work.modules.affected.length || work.overlaps.length || work.incomplete)
      output.collaboration=sharedOutput(work);
    const sync=await teamStatus(ancestors(cfg.root)[0]??cfg,session&&values.watch?{
      scope:cfg.root,session,paths:policyTargets,features:values.feature?[values.feature]:[],
      modules:values.module,contracts:values.contract}:undefined);
    if(sync.kind!=='local') output.sync=sync;
  }
  const decisionCheck = decisionChecks(index);
  function checkDocument(output,path) {
    if (!path) return;
    const text = draft ?? index.byPath.get(path)?.text;
    if (path.startsWith('shared/') && text !== undefined && (values.draft || mode === 'validate')) {
      output.shareCheck = inspectShare(text).report;
      if (skipped.length) output.shareCheck.state = 'incomplete';
      if (output.shareCheck.count) output.issues.push({doc:path,msg:'공유 전에 shareCheck의 표시 행을 검토하세요.'});
    }
    const kind = index.byPath.get(path)?.fm.type || type;
    if (kind === 'decision' || (!kind && /^shared\/decisions\/.+\.(md|markdown)$/i.test(path))) {
      const check = decisionCheck(path,draft);
      output.decisionCheck = path.startsWith('shared/') ? sharedOutput(check) : check;
    }
    if (output.decisionCheck?.applicability?.state === 'invalid')
      output.issues.push({doc:path,msg:'audience와 effective_from, effective_until 날짜 범위를 확인하세요.'});
  }
  if (values.compact) {
    const delivery = codeOnly && !tracking && !values.full && !skipped.length
      ? policyDelivery(cfg,index,task) : undefined;
    // 본문을 경로별로 한 번 싣고 각 작업에는 적용 경로와 이유만 둔다.
    const rules = new Map();
    const tasks = targets.map(path => {
      const doc = index.byPath.get(path);
      if (doc && type && doc.fm.type !== type) invalid('지정한 종류가 문서의 종류와 다릅니다.');
      const item = { ...task, target: path };
      if (delivery?.hasTask(item)) return { item, reused:true };
      const policy = index.policy(item);
      const issues = index.issuesFor(path, action);
      const required = policy.required.map(rule => {
        if (!rules.has(rule.path)) {
          if (delivery?.hasRule(rule)) rules.set(rule.path, { path:rule.path, reused:true });
          else {
            const { text, truncated } = withText(index, rule);
            rules.set(rule.path, { path: rule.path, text, ...(truncated && { truncated }) });
          }
        }
        return { path: rule.path, reason: rule.reason,origin:rule.origin };
      });
      return { item, policy, issues, required };
    });
    const output = { scope, action, partial: !!skipped.length, skipped: skipped.length,
      rules: [...rules.values()], tasks: tasks.map(({ item, policy, issues, required, reused }) => {
        if (reused) return { target:item.target, reused:true };
        const row = { target: item.target, required, reference: policy.reference, unresolved: policy.unresolved, issues };
        checkDocument(row,item.target);
        if (values.watch) {
          row.watching = !skipped.length && !issues.length && !policy.unresolved.length;
          if (row.watching) startWatch(cfg, session, item, index, policy);
          else stopWatch(cfg, session, item);
        }
        return row;
      }) };
    await attachTeam(output);
    const sent = scope==='shared' ? sharedOutput(output) : output;
    await sendJson(sent);
    const delivered = output.rules.filter(r => !r.reused).map(r => r.path);
    recordLookup(cfg, delivered.map(path => ({ kind: 'read', path, source: 'policy',
      hash:index.byPath.get(path)?.hash })));
    if (skipped.length) process.exitCode = 3;
    else if (output.tasks.some(t => !t.reused && (t.issues.length || t.unresolved.length))) process.exitCode = 4;
    else if (delivery && !sent.redacted && !output.rules.some(r => r.truncated) && tasks.some(t => !t.reused))
      delivery.commit(tasks.map(t => t.item), delivered);
    return;
  }
  const doc = index.byPath.get(target);
  if (mode === 'validate' && target && !doc) invalid('검사할 문서를 현재 범위에서 찾지 못했습니다.');
  if (doc && type && doc.fm.type !== type) invalid('지정한 종류가 문서의 종류와 다릅니다.');
  const output = { scope, action, partial: !!skipped.length, skipped: skipped.length };
  const reviews = mode === 'policy' ? null : readReviews(cfg, scope, action);
  if (mode === 'impact') {
    const team = cfg.mode==='project' && scope!=='private' && teamFor(cfg);
    if (team && changed?.startsWith('shared/'))
      output.team=impactAreas(team,relative(team.root,path.join(cfg.docsRoot,changed)));
    output.changed = changed;
    output.affected = impact(index, reviews, { action, changed });
    output.unverified = [...index.byPath.keys()].filter(p => !reviews.has(p)).length;
  } else {
    const policy = index.policy(task);
    output.issues = index.issuesFor(target, action);
    checkDocument(output,target);
    if (mode === 'policy') {
      Object.assign(output, policy);
      output.required = policy.required.map(rule => withText(index, rule));
      if (values.watch) {
        output.watching = !output.partial && !output.issues.length && !policy.unresolved.length;
        if (output.watching) startWatch(cfg, session, task, index, policy);
        else stopWatch(cfg, session, task);
      }
    } else {
      output.checked = target ? 1 : index.byPath.size;
      if (target) {
        output.target = target;
        output.required = policy.required.map(r => r.path);
        output.unresolved = policy.unresolved;
        if (record) {
          output.recorded = !output.partial && !output.issues.length && !policy.unresolved.length;
          if (output.recorded) recordReview(cfg, index, { scope, action, target });
        }
        const current = output.recorded ? readReviews(cfg, scope, action) : reviews;
        output.review = reviewStatus(index, target, action, current.get(target));
      }
    }
  }
  await attachTeam(output);
  console.log(JSON.stringify(scope==='shared' ? sharedOutput(output) : output));
  if (mode === 'policy') recordLookup(cfg, output.required.map(r =>
    ({ kind: 'read', path: r.path, source: 'policy',hash:r.hash })));
  if (output.partial) process.exitCode = 3;
  else if (output.issues?.length || output.unresolved?.length || output.recorded === false) process.exitCode = 4;
}
try { await main(); }
catch (error) {
  console.error(JSON.stringify({ error: error.message }));
  process.exitCode = error instanceof RangeError || error.code?.startsWith('ERR_PARSE_ARGS') ? 2 : 1;
}
