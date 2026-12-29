// 문서 안의 경로를 찾고 푼다. 뷰어(viewer/build.mjs)와 마이그레이션 002(경로 고치기)가 같이 쓴다.
// 경로는 문서 뿌리 기준이고 '/'로 잇는다.
// - 마크다운 링크 [글](경로): 문서 기준 상대 경로를 먼저 본다.
// - 백틱 `경로`: 폴더 맨 위 기준을 먼저 본다(SiloRoot 문서가 그렇게 쓴다).
// 코드 펜스(```, ~~~)와 HTML 주석 안은 읽지 않는다.

import path from 'node:path';

// 문서 경로 목록으로 찾기 표를 만든다
export function makeIndex(rels) {
  const mdSet = new Set(rels);
  const dirSet = new Set();
  const byBase = new Map();
  for (const rel of mdSet) {
    const parts = rel.split('/');
    for (let k = 1; k < parts.length; k++) dirSet.add(parts.slice(0, k).join('/'));
    const base = parts[parts.length - 1].toLowerCase();
    if (!byBase.has(base)) byBase.set(base, []);
    byBase.get(base).push(rel);
  }
  return { mdSet, dirSet, byBase };
}

// 경로 글자를 문서 경로로 푼다. 못 찾으면 null. 폴더를 가리키면 그 폴더의 README.md
// mode 'link': 마크다운 링크, 'code': 백틱 안의 글자
// byName: false면 경로로 못 찾았을 때 파일 이름 하나만 맞는 문서로 풀지 않는다(가져오기가 경로를 고칠 때)
export function resolveTarget(index, raw, fromRel, mode, { byName = true } = {}) {
  const { mdSet, dirSet, byBase } = index;
  // related와 백틱의 정규 경로는 뿌리 기준이 먼저다. 별도 해석이 필요한 표기는 기존 순서를 따른다.
  if (mode === 'code' && typeof raw === 'string' && mdSet.has(raw) &&
      /^[^%#:\s\\]+\.(md|markdown)$/i.test(raw) && !raw.startsWith('..')) return raw;
  const paths = targetPaths(raw, fromRel, mode);
  if (!paths) return null;
  const { t, candidates } = paths;
  for (const c of candidates) {
    if (mdSet.has(c)) return c;
    if (dirSet.has(c)) {
      for (const name of ['README.md', 'readme.md', 'index.md']) if (mdSet.has(c + '/' + name)) return c + '/' + name;
      return null;
    }
  }
  if (byName && !t.includes('/') && /\.(md|markdown)$/i.test(t)) {
    const list = byBase.get(t.toLowerCase());
    if (list && list.length === 1) return list[0];
  }
  return null;
}

function targetPaths(raw, fromRel, mode) {
  let t = String(raw).trim();
  if (!t || /^[a-z][a-z0-9+.-]*:/i.test(t) || t.startsWith('#')) return null;
  t = t.replace(/#.*$/, '').replace(/:\d+(-\d+)?$/, '');
  try { t = decodeURIComponent(t); } catch { /* 그대로 둔다 */ }
  t = t.replace(/\\/g, '/').replace(/^\.\//, '');
  if (!t || /\s{2,}/.test(t)) return null;
  if (mode === 'code' && !t.includes('/') && !/\.(md|markdown)$/i.test(t)) return null;
  if (t.startsWith('/')) t = t.slice(1);
  const fromDir = path.posix.dirname(fromRel);
  const docRel = path.posix.normalize(path.posix.join(fromDir === '.' ? '' : fromDir, t));
  const rootRel = path.posix.normalize(t);
  const order = mode === 'code' ? [rootRel, docRel] : [docRel, rootRel];
  return { t, candidates: order.map(c => c.replace(/\/+$/, '')).filter(c => c && !c.startsWith('..')) };
}

// 목적지가 나중에 생기거나 사라져도 출발 문서를 다시 읽지 않도록 경로 후보만 저장한다.
export function searchLinks(doc) {
  const refs = [], seen = new Set();
  function add(raw, kind) {
    const paths = targetPaths(raw, doc.path, kind)?.candidates;
    if (!paths?.length || !/\.(md|markdown)$/i.test(paths[0])) return;
    const key = paths.join('\0');
    if (seen.has(key)) return;
    seen.add(key);
    refs.push(paths);
  }
  for (const raw of [doc.fm.related].flat()) if (raw) add(raw, 'code');
  for (const { raw, kind } of linkTokens(doc.text)) add(raw, kind);
  return refs;
}

// 코드 펜스와 HTML 주석을 같은 길이의 공백으로 가린다. 위치가 그대로라 찾은 자리를 원문에서 바꿀 수 있다
function mask(text) {
  const blank = (s) => s.replace(/[^\n]/g, ' ');
  let fence;
  const body = text.replace(/^[^\n]+/gm, line => {
    const marker = line.match(/^[ \t]*(\x60{3,}|~{3,})(.*)$/);
    if (!fence && !marker) return line;
    if (!fence) fence = marker[1];
    else if (marker && marker[1][0] === fence[0] && marker[1].length >= fence.length && !marker[2].trim()) fence = null;
    return blank(line);
  });
  return body.replace(/<!--[\s\S]*?-->/g, blank);
}

// 본문의 경로 글자 자리. [{ start, end, raw, kind }]. start~end는 원문에서 raw가 있는 자리다
export function linkTokens(text) {
  const body = mask(text);
  const out = [];
  for (const m of body.matchAll(/\[[^\]]*\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g)) {
    const start = m.index + m[0].indexOf('(') + 1;
    out.push({ start, end: start + m[1].length, raw: m[1], kind: 'link' });
  }
  for (const m of body.matchAll(/`([^`\n]+)`/g)) {
    // 링크 안의 백틱([`a.md`](a.md))은 위에서 잡은 링크와 겹치지 않는다
    out.push({ start: m.index + 1, end: m.index + 1 + m[1].length, raw: m[1], kind: 'code' });
  }
  return out.sort((a, b) => a.start - b.start);
}
