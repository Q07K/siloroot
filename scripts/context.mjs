#!/usr/bin/env node
import { recordLookup } from '../lib/trail.mjs';
import { prepareWatch, listWatches, startWatch, stopWatch, policySession, withText, sendJson } from '../lib/policy-watch.mjs';
import { parseArgs } from 'node:util';
import { loadConfig } from '../lib/config.mjs';
import { VOCAB } from '../lib/vocab.mjs';
import { inspectWorkspace, validPath } from '../lib/task-context.mjs';
import { impact, readReviews, recordReview, reviewStatus } from '../lib/review.mjs';

const usage = 'node scripts/context.mjs <작업 공간> policy|validate|impact [--scope shared|private|workspace] [--target 경로] [--action edit] [--type 종류] [--changed 경로] [--record] [--watch|--check|--list|--unwatch] [--compact --target 경로 ...]';
const str = { type: 'string' }, flag = { type: 'boolean' };
function invalid(message) { throw new RangeError(message); }

async function main() {
  const { positionals, values } = parseArgs({ allowPositionals: true, options: {
    scope: str, target: { ...str, multiple: true }, compact: flag, action: str, type: str, changed: str, record: flag, watch: flag, check: flag, list: flag, unwatch: flag, help: flag,
  } });
  if (values.help) return console.log(usage);
  const [root, mode] = positionals;
  if (positionals.length !== 2 || !['policy', 'validate', 'impact'].includes(mode)) invalid(usage);
  const cfg = loadConfig(root);
  if (!cfg) invalid('작업 공간을 찾지 못했습니다.');
  const { scope = 'workspace', action = 'edit', type, record = false } = values;
  const normalize = s => s?.replaceAll('\\', '/').replace(/^\.siloroot\//, '');
  const targets = [...new Set((values.target ?? []).map(normalize))];
  const [target] = targets, changed = normalize(values.changed);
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
  const task = { target, action, scope, type };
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
      await sendJson(result);
      commit?.();
      if (result.status === 'unknown') process.exitCode = 4;
      if (result.changed) recordLookup(cfg, result.changed.map(r =>
        ({ kind: 'read', path: r.path, source: 'policy' })));
      return;
    }
  }
  const { index, skipped } = await inspectWorkspace(cfg, { scope });
  if (values.compact) {
    // 본문을 경로별로 한 번 싣고 각 작업에는 적용 경로와 이유만 둔다.
    const rules = new Map();
    const tasks = targets.map(path => {
      const doc = index.byPath.get(path);
      if (doc && type && doc.fm.type !== type) invalid('지정한 종류가 문서의 종류와 다릅니다.');
      const item = { ...task, target: path };
      const policy = index.policy(item);
      const issues = index.issuesFor(path, action);
      const required = policy.required.map(rule => {
        if (!rules.has(rule.path)) {
          const { text, truncated } = withText(index, rule);
          rules.set(rule.path, { path: rule.path, text, ...(truncated && { truncated }) });
        }
        return { path: rule.path, reason: rule.reason };
      });
      return { item, policy, issues, required };
    });
    const output = { scope, action, partial: !!skipped.length, skipped: skipped.length,
      rules: [...rules.values()], tasks: tasks.map(({ item, policy, issues, required }) => {
        const row = { target: item.target, required, reference: policy.reference, unresolved: policy.unresolved, issues };
        if (values.watch) {
          row.watching = !skipped.length && !issues.length && !policy.unresolved.length;
          if (row.watching) startWatch(cfg, session, item, index, policy);
          else stopWatch(cfg, session, item);
        }
        return row;
      }) };
    await sendJson(output);
    recordLookup(cfg, [...rules.keys()].map(path => ({ kind: 'read', path, source: 'policy' })));
    if (skipped.length) process.exitCode = 3;
    else if (output.tasks.some(t => t.issues.length || t.unresolved.length)) process.exitCode = 4;
    return;
  }
  const doc = index.byPath.get(target);
  if (mode === 'validate' && target && !doc) invalid('검사할 문서를 현재 범위에서 찾지 못했습니다.');
  if (doc && type && doc.fm.type !== type) invalid('지정한 종류가 문서의 종류와 다릅니다.');
  const output = { scope, action, partial: !!skipped.length, skipped: skipped.length };
  const reviews = mode === 'policy' ? null : readReviews(cfg, scope, action);
  if (mode === 'impact') {
    output.changed = changed;
    output.affected = impact(index, reviews, { action, changed });
    output.unverified = [...index.byPath.keys()].filter(p => !reviews.has(p)).length;
  } else {
    const policy = index.policy({ target, action, type });
    output.issues = index.issuesFor(target, action);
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
  console.log(JSON.stringify(output));
  if (mode === 'policy') recordLookup(cfg, output.required.map(r =>
    ({ kind: 'read', path: r.path, source: 'policy' })));
  if (output.partial) process.exitCode = 3;
  else if (output.issues?.length || output.unresolved?.length || output.recorded === false) process.exitCode = 4;
}
try { await main(); }
catch (error) {
  console.error(JSON.stringify({ error: error.message }));
  process.exitCode = error instanceof RangeError || error.code?.startsWith('ERR_PARSE_ARGS') ? 2 : 1;
}
