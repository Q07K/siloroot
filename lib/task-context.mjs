// 별도 스키마 없이 본문에 명시한 적용 범위와 의존 관계를 해석한다.
import { VOCAB } from './vocab.mjs';
import { checkDocuments } from './document-check.mjs';
import { scanDocuments, readDocument, mapFiles, parseFrontmatter, digest } from './documents.mjs';

import { makeIndex } from './links.mjs';
import { validPath, ruleFolder, inRuleFolder } from './rule-path.mjs';
import { applicability,decisionIndex } from './decision-review.mjs';
import { inspectShare } from './share-check.mjs';
import {composeIndex,conflicts} from './workspace-policy.mjs';
export { validPath };

export function declarations(d, warn) {
  const applies = [], depends = new Set(), governed = new Set();
  let fence, invalid = false;
  if (!d.text.includes('siloroot:')) return { applies, depends, governed, invalid };
  for (const [i, line] of d.text.split('\n').entries()) {
    const marker = line.match(/^ {0,3}(\x60{3,}|~{3,})(.*)$/);
    if (marker) {
      if (!fence) fence = marker[1];
      else if (marker[1][0] === fence[0] && marker[1].length >= fence.length && !marker[2].trim()) fence = null;
      continue;
    }
    if (fence || !/^ {0,3}<!--\s*siloroot:(?:applies|depends|governed-by)\b/.test(line)) continue;
    const match = line.match(/^ {0,3}<!--\s*siloroot:(applies|depends|governed-by)\s+(.+?)\s*-->\s*$/);
    const [, kind, arg] = match || [];
    if (kind === 'applies') {
      let rule;
      try { rule = JSON.parse(arg); } catch { /* 아래에서 경고 */ }
      if (rule && typeof rule === 'object' && !Array.isArray(rule) && Object.keys(rule).length &&
          Object.entries(rule).every(([key, value]) =>
            key === 'path' ? validPath(value, true) :
            key === 'type' ? typeof value === 'string' && Object.hasOwn(VOCAB, value) :
            key === 'action' && typeof value === 'string' && /^[\p{L}\d_-]+$/u.test(value))) {
        applies.push(rule);
        continue;
      }
    } else if (kind && validPath(arg) && /\.(md|markdown)$/i.test(arg) && arg !== d.path) {
      (kind === 'depends' ? depends : governed).add(arg);
      continue;
    }
    invalid = true;
    warn(d.path, (i + 1) + '행의 적용 범위 또는 의존 경로를 확인하세요.');
  }
  return { applies, depends, governed, invalid };
}

// 단일 선언 안의 조건은 모두 충족해야 한다. 여러 선언 중 하나가 맞으면 적용한다.
function matchRule(rule, task) {
  let missing = false;
  for (const [key, value] of Object.entries(rule)) {
    if (!task[key]) missing = true;
    else {
      const norm=s=>key==='path' && process.platform==='win32'?s.toLowerCase():s;
      if (key==='path' && value.endsWith('/') ? !norm(task[key]).startsWith(norm(value)) : norm(task[key])!==norm(value)) return 'no';
    }
  }
  return missing ? 'unknown' : 'yes';
}

export function contextIndex(cfg, docs, options = {}) {
  const today = new Date().toISOString().slice(0,10);
  const { issues, related } = checkDocuments(cfg, docs, options);
  const byPath = new Map(docs.map(d => [d.path, d]));
  const warn = (doc, msg) => issues.push({ doc, msg });
  const rules = new Map(), declarationsByPath = new Map();
  for (const doc of docs) {
    const meta = declarations(doc, warn);
    declarationsByPath.set(doc.path, meta);
    const { type, status } = doc.fm;
    const convention = type === 'convention', decision = type === 'decision';
    const trusted = cfg.schema >= 3 && cfg.mode !== 'home' && (convention || decision) &&
      doc.path.startsWith(ruleFolder[type] + '/') && !/\/README\.md$/i.test(doc.path);
    if (meta.applies.length && !trusted) warn(doc.path, '적용 범위는 공유 컨벤션과 결정에서만 선언할 수 있음');
    if (!trusted) continue;
    const active = status === (convention ? '사용 중' : '확정');
    rules.set(doc.path, { doc, active, convention, meta });
  }
  for (const [source, meta] of declarationsByPath) {
    for (const p of [...meta.depends, ...meta.governed]) {
      if (source.startsWith('shared/') && p.startsWith('private/')) {
        warn(source, '공유 문서가 개인 영역에 의존함');
        meta.depends.delete(p);
        meta.governed.delete(p);
      } else if (!byPath.has(p)) warn(source, '의존 문서를 현재 범위에서 찾지 못함 (' + p + ')');
      else if (meta.governed.has(p) && !rules.get(p)?.active) warn(source, '지정한 규칙이 적용 상태가 아님 (' + p + ')');
    }
  }

  // 범위가 없는 확정 결정은 직접 지정한 문서에만 적용된다.
  // 매 문서마다 전체 결정 목록을 순회하지 말고 필요한 규칙만 원래 순서대로 합친다.
  const order = new Map(), general = [];
  for (const [p, rule] of rules) {
    order.set(p, order.size);
    if (rule.convention || !rule.active || rule.meta.invalid || rule.meta.applies.length) general.push(p);
  }
  const timelines=new Map();
  const history=[...rules.values()].map(r=>r.doc).filter(d=>d.fm.type==='decision');
  function policy({ target, action, type, audience, asOf = today } = {}) {
    const timeline=JSON.stringify([audience,asOf]);
    if (!timelines.has(timeline)) timelines.set(timeline,decisionIndex(history,audience,asOf));
    const {invalid,next}=timelines.get(timeline);
    const task = { path: target, action, type: byPath.get(target)?.fm.type || type };
    const required = [], reference = [], unresolved = [];
    const bound = declarationsByPath.get(target)?.governed || new Set();
    const direct = [...bound].filter(p => rules.has(p));
    const candidates = direct.length ? [...new Set([...general, ...direct])].sort((a,b) => order.get(a) - order.get(b)) : general;
    for (const p of candidates) {
      const { doc, active, convention, meta } = rules.get(p);
      if (target === p || ['바뀜', '폐기'].includes(doc.fm.status)) continue;
      const tests = meta.applies.map(rule => matchRule(rule, task));
      const rule = { path: p, title: doc.title, type: doc.fm.type, status: doc.fm.status, hash: doc.hash };
      if (meta.invalid || !VOCAB[doc.fm.type].includes(doc.fm.status)) {
        unresolved.push({ ...rule, reason: '선언 또는 상태 확인' });
        continue;
      }
      if (tests.length && !tests.includes('yes') && !bound.has(p)) {
        if (tests.includes('unknown') && active) unresolved.push({ ...rule, reason: '작업 범위 정보 부족' });
        continue;
      }
      const reason = bound.has(p) ? '직접 지정' : tests.length ? '범위 일치' : '공통 컨벤션';
      if (active && (convention || bound.has(p) || tests.length)) {
        const applies = applicability(doc,audience,asOf);
        if (applies && applies.state !== 'applies') {
          if (bound.has(p) || ['needsAudience','invalid'].includes(applies.state))
            unresolved.push({...rule,reason:'결정의 적용 대상과 효력 확인',applicability:applies});
          continue;
        }
        // 신뢰 폴더에 있어도 위험한 본문은 자동으로 필수 규칙에 넣지 않는다.
        // 전체 작업 공간에서는 개인 경로를 대상으로 하는 정상적인 적용 선언도 허용한다.
        const check = rules.get(p).shareCheck ??= inspectShare(doc.text,20,{checkPaths:options.scope==='shared'}).report;
        if (check.count) {
          unresolved.push({...rule,reason:'공유 규칙 원문 검토 필요',shareCheck:check});
          continue;
        }
        required.push({ ...rule, reason, ...(applies && {applicability:applies}) });
      }
      else if (!active) reference.push({ ...rule, reason: '제안' });
    }
    for (const p of bound) if (!rules.get(p)?.active) unresolved.push({ path: p, reason: '지정한 규칙이 없거나 비활성' });
    const selected=new Set(required.map(r=>r.path));
    for (let i=required.length-1;i>=0;i--) {
      const r=required[i];
      if (invalid.has(r.path)) {
        unresolved.push({...r,reason:invalid.get(r.path)});
      } else if (next.has(r.path)) {
        let successor=next.get(r.path);
        while (next.has(successor) && !invalid.has(successor)) successor=next.get(successor);
        if (!selected.has(successor)) unresolved.push({...r,reason:'대체 결정 적용 범위 확인',successor});
        required.splice(i,1);
      }
    }
    unresolved.push(...conflicts(required,byPath));
    return { task, required, reference, unresolved };
  }

  // 일반 링크는 따라가지 않는다. 명시한 의존만 순회하고 순환은 한 번만 센다.
  function inputs(target, action) {
    const { required } = policy({ target, action });
    const queue = required.map(r => r.path);
    const seen = new Set([target]);
    const add = p => {
      const meta = declarationsByPath.get(p);
      if (meta) queue.push(...meta.depends, ...meta.governed);
    };
    add(target);
    const sources = new Map();
    for (const p of queue) {
      if (seen.has(p)) continue;
      seen.add(p);
      sources.set(p, byPath.get(p)?.hash ?? null);
      add(p);
    }
    return sources;
  }
  function issuesFor(target, action) {
    if (!target) return issues;
    const involved = new Set([target, ...inputs(target, action).keys()]);
    for (const rule of policy({ target, action }).unresolved) involved.add(rule.path);
    // 종류가 빠진 컨벤션은 공통 규칙일 수 있다. 무관한 결정의 경고는 전체 점검에 남긴다.
    return issues.filter(x => involved.has(x.doc) || (!rules.has(x.doc) &&
      /^shared\/conventions\//.test(x.doc) && !/\/README\.md$/i.test(x.doc)));
  }
  return { issues, issuesFor, related, policy, inputs, byPath, rules, declarationsByPath };
}

// 코드에는 문서 속성이나 직접 지정이 없다. 규칙을 선언할 수 있는 두 폴더에서
// 출발해 명시한 의존만 따라간다. 일반 링크는 범위 안의 경로 목록으로 검사한다.
async function codePolicyIndex(cfg, scope, files, skipped) {
  const remaining = new Map(files.map(file => [file.path, file]));
  const docs = [];
  let batch = files.filter(file => inRuleFolder(file.path));
  while (batch.length) {
    for (const file of batch) remaining.delete(file.path);
    const loaded = await mapFiles(batch, async file => {
      try { return await readDocument(file, { refs: false }); }
      catch { skipped.push(file.path); }
    });
    const next = new Set();
    for (const doc of loaded) {
      if (!doc) continue;
      docs.push(doc);
      // 경고와 공유 경계는 아래의 공통 판정기가 처리한다. 공유 문서의 개인 의존은 열지 않는다.
      const { depends, governed } = declarations(doc, () => {});
      for (const p of [...depends, ...governed]) {
        if (doc.path.startsWith('shared/') && p.startsWith('private/')) continue;
        if (remaining.has(p)) next.add(remaining.get(p));
      }
    }
    batch = [...next];
  }
  const index = makeIndex(files.map(file => file.path));
  return contextIndex(cfg, docs.sort(byPath), { scope, index });
}

const byPath = (a, b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0;

// 저장 전 초안은 메모리에서만 바꿔 본다. 검토 기준과 검색 색인은 건드리지 않는다.
export async function inspectWorkspace(cfg, options = {}) {
  const result=await inspectLocal(cfg,options);
  const targets=options.policyTargets?.filter(p=>validPath(p));
  if (targets?.length && cfg.mode==='project' && cfg.schema>=3 && options.scope!=='private' && !options.draft) {
    result.index=await composeIndex(cfg,result.index,targets,async (layer,target)=>{
      const other=await inspectLocal(layer,{scope:'shared',policyTargets:[target]});
      result.skipped.push(...other.skipped);
      return other.index;
    });
  }
  return result;
}

async function inspectLocal(cfg, { scope = 'workspace', draft, policyTargets = [] } = {}) {
  const { files, skipped } = await scanDocuments(cfg, { scope });
  if (!draft && cfg.mode === 'project' && cfg.schema >= 3 && scope !== 'private' &&
      policyTargets.length && policyTargets.every(p => validPath(p) && !/\.(md|markdown)$/i.test(p))) {
    return { index: await codePolicyIndex(cfg, scope, files, skipped), skipped, codeOnly:true };
  }
  const docs = (await mapFiles(files, async file => {
    try {
      const d = await readDocument(file);
      if (draft?.path === d.path) {
        d.text = draft.text;
        d.fm = parseFrontmatter(d.text);
        d.hash = digest(d.text);
      }
      return d;
    } catch { skipped.push(file.path); }
  })).filter(Boolean).sort(byPath);
  return { index: contextIndex(cfg, docs, { scope }), skipped };
}
