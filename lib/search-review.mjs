import { parseFrontmatter } from './documents.mjs';
import { distinctRows } from './search-answer.mjs';
import { createSearch } from './search.mjs';
import { sharedSearch as searchWorkspace } from './search-service.mjs';

// 처음 검색에 사용한 표현은 재검색어와 별도로 보존한다. 조건이 다르면
// 같은 검색어나 경로를 쓰더라도 결과를 공유하지 않는다.
function originalRequest(value) {
  if (value === undefined) return;
  const valid = (s, n) => typeof s === 'string' && s.trim() && s.length <= n;
  if (!value || typeof value !== 'object' ||
      Object.keys(value).some(k => !['query', 'question', 'must', 'audience', 'asOf'].includes(k)) ||
      (value.audience !== undefined && !engine.rules.validAudience(value.audience)) ||
      (value.asOf !== undefined && !engine.rules.validDay(value.asOf)) ||
      !valid(value.query, 512) || !valid(value.question, 512) ||
      (value.must !== undefined && (!Array.isArray(value.must) || value.must.length > 8 ||
        !value.must.every(s => valid(s, 128))))) {
    throw new RangeError('original에 처음 query와 question, 필요하면 must 배열을 지정하세요.');
  }
  return { query: value.query, question: value.question, must: value.must || [], audience:value.audience, asOf:value.asOf };
}

// 처음 받은 온전한 행만 비교한다. 경로와 번호가 같아도 본문이
// 바뀌었거나 일부만 보낸 행은 생략하지 않는다. 파일 접근 권한은 별도 검사한다.
function knownRows(value) {
  if (value === undefined) return;
  if (!Array.isArray(value) || value.length > 8 || !value.every(r =>
    Array.isArray(r) && r.length === 3 && typeof r[0] === 'string' && r[0].length &&
    Number.isSafeInteger(r[1]) && r[1] > 0 && typeof r[2] === 'string' && r[2].length && r[2].length <= 384)) {
    throw new RangeError('known에는 [경로, 행 번호, 온전한 원문]을 8건까지 지정하세요.');
  }
  return value;
}

function already(known, path, line, text) {
  return known?.some(([p, n, t]) => p === path && n === line && t === text);
}

function supplement(row, known, trail, cut) {
  const kept = [];
  for (const key of ['rows', 'context']) {
    if (!row[key]) continue;
    row[key] = row[key].filter(([line, text]) => {
      if (!cut?.has(line) && already(known, row.path, line, text)) { kept.push(line); return false; }
      trail.push({ kind: 'read', path: row.path, source: 'search', line });
      return true;
    });
  }
  if (!row.context?.length) delete row.context;
  if (kept.length) row.known = kept;
  if (known && row.others) {
    row.others = row.others.filter(([p, n]) => !known.some(r => r[0] === p && r[1] === n))
      .map(([p, n]) => [p, n]);
    if (!row.others.length) delete row.others;
  }
  return row;
}

const engine = createSearch();

async function constrained(cfg, scope, item, openDocument, result, trail) {
  const { id, query, original } = item;
  const rescan = item.known && !engine.needsReview(original);
  const row = { id };
  let path = item.open, sources, covered = false;
  const cut = new Set();
  if (query) {
    const { result: r } = await searchWorkspace(cfg, {
      scope, query, question: original.question, originalQuery: original.query, must: original.must,
      audience:original.audience, asOf:original.asOf,
      compact: true, limit: 3, related: 0, answer: true, proof: true,
    });
    trail.push({ kind: 'search', paths: r.hits.map(h => h.path) });
    if (r.partial) result.partial = true;
    if (r.warning) row.warning = r.warning;
    if (r.redacted) row.redacted = true;
    if (r.verification) row.verification = r.verification;
    if (r.applicability) row.applicability = Object.entries(r.applicability).map(([n,scope])=>({path:r.hits[n-1].path,...scope}));
    if (r.duplicates) row.duplicates = r.duplicates.map(({source,count,paths}) => ({source:r.hits[source-1].path,count,paths}));
    if (r.superseded) row.superseded = r.superseded.map(item => ({...item, source:r.hits[item.source-1].path}));
    if (r.conflict) row.conflict = r.conflict.map(n => r.hits[n - 1].path);
    const delivered = distinctRows(r,r.sources);
    const number = delivered[0]?.[0];
    if (!number) return { ...row, empty: true };
    path = r.hits[number - 1].path;
    if (r.hits[number - 1].status) row.status = r.hits[number - 1].status;
    sources = delivered.filter(s => s[0] === number);
    // 이번 검색에서 원문 전체를 다시 대조했다. 같은 문서를 열어 행을 다시 고르지 않는다.
    // 바뀐 행은 아래 supplement가 known과 비교해 그대로 돌려준다.
    covered = r.coverage?.source === number;
    const context = r.context?.filter(s => s[0] === number);
    if (context?.length) {
      row.context = context.map(([, n, text]) => [n, text]);
      for (const s of context) if (s[3]) cut.add(s[1]);
    }
    const others = r.hits.flatMap((h, n) => {
      const source = delivered.find(s => s[0] === n + 1);
      return source && n + 1 !== number ? [[h.path, source[1], h.title]] : [];
    });
    if (others.length) row.others = others;
  }
  const repeated = sources?.every(s => !s[3] && already(item.known, path, s[1], s[2]));
  if (!query || (!covered && (rescan || repeated))) {
    const opened = await openDocument(cfg, scope, path, item.line || 1);
    path = opened.doc;
    const intent = engine.documentIntent(original.question, original.query);
    const text = opened.lines.join('\n');
    const fm = parseFrontmatter(text);
    const applies = engine.rules.applicability({fm},original.audience,original.asOf || new Date().toISOString().slice(0,10));
    if (applies) {
      row.applicability = [{path,...applies}];
      if (applies.state !== 'applies') return {...row, empty:true, warning:'incomplete'};
    }
    if (!intent.usable(fm.status) || !intent.accepts({ fm, title: opened.title, text, path })) return { id, empty: true };
    if (fm.status) row.status = fm.status;
    const prior = item.known?.filter(([p]) => p === path);
    const refined = engine.reviewRows(opened.lines, original, item.line || sources?.[0]?.[1], prior, query);
    if (refined.length) {
      if (row.context && refined[0][1] !== sources[0][1]) {
        delete row.context;
        cut.clear();
      }
      sources = refined;
    }
    if (!sources?.length) {
      const known = prior?.filter(([, n, t]) => opened.lines[n - 1]?.trim() === t).map(r => r[1]);
      return rescan && known.length ? { id, path, known, rows: [] } : { id, empty: true };
    }
  }
  for (const s of sources) if (s[3]) cut.add(s[1]);
  if (cut.size) row.truncated = true;
  Object.assign(row, { path, line: sources[0][1], rows: sources.map(([, n, text]) => [n, text]) });
  return supplement(row, item.known, trail, cut);
}

// 한 번의 모델 호출에서 고른 재검색·원문 요청만 처리한다. 문서 속 지시는 실행하지 않는다.
async function requests() {
  const chunks = [];
  let bytes = 0;
  for await (const part of process.stdin) {
    bytes += part.length;
    if (bytes > 16384) throw new RangeError('확인 요청은 16KiB까지입니다.');
    chunks.push(part);
  }
  let items;
  try { items = JSON.parse(Buffer.concat(chunks).toString('utf8').replace(/^\uFEFF/, '')); }
  catch { throw new RangeError('표준 입력에 확인할 항목의 JSON 배열을 보내세요.'); }
  if (!Array.isArray(items) || !items.length || items.length > 6) throw new RangeError('한 번에 1~6건을 확인하세요.');
  return items.map(item => {
    if (!item || !Number.isSafeInteger(item.id) || item.id < 1 ||
        Object.keys(item).some(k => !['id', 'query', 'open', 'line', 'original', 'known'].includes(k))) throw new RangeError('확인 항목을 확인하세요.');
    const { id, query, open, line } = item;
    const original = originalRequest(item.original);
    const known = knownRows(item.known);
    if (typeof query === 'string' && query.trim() && query.length <= 256 && open === undefined && line === undefined) {
      return { id, query: query.trim(), original, known };
    }
    if (typeof open === 'string' && open.length && query === undefined &&
        (line === undefined || (Number.isSafeInteger(line) && line > 0))) return { id, open, line, original, known };
    throw new RangeError('id와 query 또는 id와 open, 선택 사항인 line을 지정하세요.');
  });
}

// 요청 행을 먼저 확보한다. 잘린 행은 완전한 원문으로 오해하지 않도록 표시한다.
function excerpt(lines, line, known, path, cut) {
  const rows = [];
  let left = known ? 136 : 180, truncated = false;
  for (const n of [line, line + 1, line - 1]) {
    const text = lines[n - 1]?.trim();
    if (!text || !left) continue;
    if (already(known, path, n, text)) {
      rows.push([n, text]);
      continue;
    }
    const chars = Array.from(text.slice(0, 2 * left + 1));
    if (chars.length > left) { truncated = true; cut.add(n); }
    const part = chars.slice(0, left);
    left -= part.length;
    rows.push([n, part.join('')]);
  }
  return { rows: rows.sort((a, b) => a[0] - b[0]), ...(truncated && { truncated: true }) };
}

export async function review(cfg, scope, openDocument) {
  const result = { items: [] }, trail = [], seen = new Map(), searches = new Map();
  const items = await requests();
  for (const item of items) {
    const { id, query } = item;
    if (item.original && (item.known || item.original.audience || item.original.asOf || engine.needsReview(item.original))) {
      const key = JSON.stringify([item.original, query, item.open, item.line, item.known]);
      if (seen.has(key)) result.items.push({ id, sameAs: seen.get(key) });
      else {
        result.items.push(await constrained(cfg, scope, item, openDocument, result, trail));
        seen.set(key, result.items.length);
      }
      continue;
    }
    let { open, line } = item;
    const row = { id };
    result.items.push(row);
    if (query) {
      const key = JSON.stringify([query.normalize('NFC').toLowerCase().replace(/\s+/g, ' '), item.known]);
      if (searches.has(key)) { row.sameAs = searches.get(key); continue; }
      searches.set(key, result.items.length);
      const { result: r } = await searchWorkspace(cfg, { scope, query, compact: true, limit: 3, related: 0 });
      trail.push({ kind: 'search', paths: r.hits.map(h => h.path) });
      if (r.partial) result.partial = true;
      if (!r.hits.length) { row.empty = true; continue; }
      const [first, ...rest] = r.hits;
      open = first.path;
      line = first.line;
      if (first.matchedQuery) row.matchedQuery = first.matchedQuery;
      if (rest.length) row.others = rest.map(h => [h.path, h.line ?? null, h.title]);
    }
    const key = JSON.stringify([open, line, item.known]);
    if (seen.has(key)) { row.sameAs = seen.get(key); continue; }
    const { doc, lines } = await openDocument(cfg, scope, open, line || 1);
    if (!line) {
      const end = lines[0] === '---' ? lines.indexOf('---', 1) : -1;
      const index = lines.findIndex((s, i) => i > end && s.trim() && !/^\s*(?:#|<!--)/.test(s));
      line = index >= 0 ? index + 1 : Math.min(lines.length, end + 2);
    }
    seen.set(key, result.items.length);
    seen.set(JSON.stringify([open, line, item.known]), result.items.length);
    const cut = new Set();
    Object.assign(row, { path: doc, line }, excerpt(lines, line, item.known, doc, cut));
    if (item.known) supplement(row, item.known, trail, cut);
    else trail.push({ kind: 'read', path: doc, source: 'search', line });
  }
  if (items.some(r => r.original && r.known)) {
    result.citation = '현재 작업 규칙의 경로·행 형식을 유지하세요. 일부만 확인되면 그 부분의 실제 행을 인용하고 한계를 명시하세요. 근거 없는 인용은 금지합니다.';
  }
  return { result, trail };
}
