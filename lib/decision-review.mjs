import { digest, parseFrontmatter, titleOf } from './documents.mjs';
import { createSearch } from './search.mjs';

// 검색·진단·작성 전 점검에서 같은 식별자와 지문을 사용한다. 원문은 보관하지 않는다.
const { rules } = createSearch();
export const {applicability, validAudience, validDay, decisionIndex} = rules;
export function ruleRecord(doc) {
  const {type,status,policy_id,supersedes,audience,effective_from,effective_until} = doc.fm;
  const hash = rules.ruleType(type) ? digest(rules.ruleKey(doc)) : null;
  return {path:doc.path, title:doc.title, fm:{type,status,policy_id,supersedes,audience,effective_from,effective_until}, hash};
}

function keys(doc) {
  const prefix = rules.area(doc.path)+'/'+doc.fm.type+'/';
  const id = rules.policyId(doc);
  const title = rules.subject(doc.title);
  return [id && prefix+'id/'+id, title && prefix+'title/'+title].filter(Boolean);
}

// 같은 제목이나 식별자는 대조 후보일 뿐이다. 내용이 다르다고 충돌을 확정하지 않는다.
export function auditRules(records, flag) {
  const today = new Date().toISOString().slice(0,10);
  const {invalid,next} = rules.decisionIndex(records,undefined,today);
  const first = new Map(), seen = new Set();
  for (const doc of records) {
    if (invalid.has(doc.path)) flag(invalid.get(doc.path),doc.path);
    if (next.has(doc.path)) {
      flag('superseded',doc.path,next.get(doc.path));
      continue;
    }
    if (!rules.ruleType(doc.fm.type) || !rules.adopted(doc)) continue;
    const scope = rules.applicability(doc,undefined,today);
    if (scope && scope.state !== 'applies' && scope.state !== 'needsAudience') continue;
    if (seen.has(doc.hash)) continue;
    seen.add(doc.hash);
    let other;
    for (let key of keys(doc)) {
      if (scope?.audience) key += '\0'+JSON.stringify([...scope.audience].sort());
      const previous = first.get(key);
      if (!previous) first.set(key,doc);
      else if (previous.hash !== doc.hash) other ??= previous;
    }
    if (other) flag('reviewConflict',doc.path,other.path);
  }
  return next;
}

const words = value => new Set(rules.subject(value).split(/[^\p{L}\d]+/u).filter(Boolean));
function similar(left,right) {
  if (left.size < 2 || right.size < 2) return false;
  let common = 0;
  for (const word of left) if (right.has(word)) common++;
  return common >= 2 && common * 3 >= 2 * Math.max(left.size,right.size);
}

// 새 경로만 주어지면 파일명으로 먼저 점검한다. 초안은 표준 입력으로만 받아
// 현재 문서와 메모리에서 교체한다. 점검 결과로 파일을 생성하거나 수정하지 않는다.
export function decisionChecks(index) {
  const areas = new Map();
  return (target, draft) => {
    const area = rules.area(target);
    if (!areas.has(area)) {
      const rows = [];
      for (const doc of index.byPath.values()) {
        if (doc.fm.type === 'decision' && rules.area(doc.path) === area) rows.push(ruleRecord(doc));
      }
      areas.set(area,rows);
    }
    return decisionCheck(index,areas.get(area).filter(r=>r.path!==target),target,draft);
  };
}

function decisionCheck(index, records, target, draft) {
  const slug = path => path.split('/').at(-1).replace(/\.(md|markdown)$/i,'');
  const fm = draft === undefined ? null : parseFrontmatter(draft);
  if (fm && fm.type !== 'decision') throw new RangeError('초안에 type: decision을 지정하세요.');
  const doc = fm ? {path:target, fm, text:draft, title:titleOf(draft,target,fm)} : index.byPath.get(target);
  const candidate = doc && ruleRecord(doc);
  const proposed = candidate || {path:target, title:slug(target), fm:{type:'decision'}};
  const {invalid,next} = rules.decisionIndex([...records,proposed]);
  const applicability = rules.applicability(proposed,undefined,new Date().toISOString().slice(0,10));
  const titles = new Set(keys(proposed)), tokens = words(proposed.title), name = words(slug(target));
  const matches = [], seen = new Map();
  for (const record of records) {
    if (!rules.adopted(record) || next.has(record.path)) continue;
    const kind = candidate?.hash === record.hash ? 'duplicate' :
      keys(record).some(key=>titles.has(key)) ? 'reviewConflict' :
      similar(tokens,words(record.title)) || similar(name,words(slug(record.path))) ? 'similarDecision' : null;
    if (!kind) continue;
    const previous = seen.get(record.hash);
    if (previous) previous.copies = (previous.copies || 0) + 1;
    else {
      const match = {kind,path:record.path};
      matches.push(match);
      seen.set(record.hash, match);
    }
  }
  const order = {duplicate:0,reviewConflict:1,similarDecision:2};
  matches.sort((a,b)=>order[a.kind]-order[b.kind]);
  return { source:fm?'draft':doc?'document':'filename', matches:matches.slice(0,5), count:matches.length,
    ...(applicability && {applicability}),
    ...(invalid.has(target) && {warning:invalid.get(target)}),
    ...(next.has(target) && {replacedBy:next.get(target)}),
    ...(proposed.fm.supersedes && next.get(proposed.fm.supersedes)===target && {supersedes:proposed.fm.supersedes}),
    ...(matches.length ? {advice:'기존 결정에 보완할 수 있는지 먼저 확인하세요.'} :
      !doc ? {advice:'저장 전 --draft로 결정 원문을 표준 입력에 보내 대조하세요.'} : {}) };
}
