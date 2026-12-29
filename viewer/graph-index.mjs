// 웹 연결 색인. 상태 폴더의 JSON만 재사용하고 실행 코드는 항상 설치본에서 읽는다.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { scanDocuments, readDocument } from '../lib/documents.mjs';
import { makeIndex } from '../lib/links.mjs';
import { checkDocuments, workspaceRefs } from '../lib/document-check.mjs';
import { groupOf } from '../lib/layout.mjs';
import { readUser, workspaceRoot } from '../lib/user.mjs';
import { pluginVersion, loadConfig } from '../lib/config.mjs';
import { readTurn, turnNew } from '../lib/trail.mjs';
import { extractLinks } from './web-data.mjs';

const fileOf = cfg => path.join(cfg.stateDir, 'graph-index-private.json');
function signature(cfg, data) {
  const external = Object.keys(data.extTitles || {}).map(target => {
    const i = target.indexOf(':'), name = target.slice(0, i), rel = target.slice(i + 1).split('#')[0];
    const root = name === 'home' ? readUser().home : workspaceRoot(name);
    const other = root && loadConfig(root);
    if (!other || !/\.(md|markdown)$/i.test(rel)) return null;
    const full = path.resolve(other.docsRoot, rel);
    if (path.relative(other.docsRoot, full).startsWith('..')) return null;
    const stat = fs.statSync(full, { throwIfNoEntry: false });
    return [target, other.port, stat?.ctimeMs, stat?.mtimeMs, stat?.size];
  });
  const files = fs.readdirSync(cfg.stateDir).filter(p =>
    /^(?:snapshot-private\.json|web-edits\.jsonl|review-.*\.json)$/.test(p)).sort();
  const states = files.map(p => [p, fs.statSync(path.join(cfg.stateDir, p)).ctimeMs]);
  return crypto.createHash('sha256').update(JSON.stringify([1, pluginVersion(), cfg, readUser(), states, external])).digest('hex');
}

// 정확히 일치한 related 경로는 숫자 선으로 역추적한다. 상대 경로, 이름만 쓴 참조,
// 아직 없는 문서와 폴더 링크는 후보 이름도 기억해야 추가와 이동 때 다시 풀 수 있다.
export function watchRefs(doc, index, wsRef) {
  const aliases = new Set();
  function watch(raw) {
    let t = String(wsRef(raw)?.rel || raw).trim().replace(/#.*$/, '').replace(/:\d+(-\d+)?$/, '');
    try { t = decodeURIComponent(t); } catch { /* 원래 표기 */ }
    t = t.replaceAll('\\', '/').replace(/\/+$/, '');
    if (t && !/^[a-z][a-z0-9+.-]*:/i.test(t)) aliases.add(path.posix.basename(t).toLowerCase());
  }
  for (const raw of [doc.fm.related || []].flat()) {
    if (!index.mdSet.has(raw) || !/^[^%#:\s\\]+\.(md|markdown)$/i.test(raw)) watch(raw);
  }
  return { watch, aliases };
}

export function saveIndex(cfg, record) {
  const file = fileOf(cfg), temp = file + '.' + crypto.randomUUID() + '.tmp';
  try {
    record.key = signature(cfg, record.data);
    fs.writeFileSync(temp, JSON.stringify(record), { flag: 'wx', mode: 0o600 });
    fs.renameSync(temp, file);
    return true;
  } catch {
    try { fs.unlinkSync(temp); } catch { /* 이미 없거나 쓰기 금지 */ }
    return false;
  }
}

export function loadIndex(cfg) {
  try {
    const record = JSON.parse(fs.readFileSync(fileOf(cfg), 'utf8'));
    const { data, stamps, aliases } = record;
    if (record.key !== signature(cfg, data) || !data.generation || data.skipped.length ||
        !Array.isArray(data.docs) || data.docs.length !== stamps.length ||
        data.docs.length !== aliases.length || data.kinds.join() !== 'link,code,prop') return null;
    let count = 0;
    for (let i = 0; i < data.docs.length; i++) {
      const d = data.docs[i];
      if (!d.path || !stamps[i] || !Array.isArray(aliases[i]) || !Array.isArray(d.arcs) ||
          d.arcs.some(c => !Number.isSafeInteger(c) || c < 0 || c >= 3 * stamps.length)) return null;
      count += d.arcs.length;
    }
    if (count !== data.edgeCount) return null;
    if (data.changes.first) { data.changes.first = false; data.prevBuiltAt = data.builtAt; }
    return record;
  } catch { return null; }
}

export async function changedPaths(cfg, record) {
  const { files, skipped } = await scanDocuments(cfg);
  if (skipped.length) return null;
  const current = new Map(files.map(f => [f.path, f.stamp])), changed = [];
  record.data.docs.forEach((d, i) => {
    if (current.get(d.path) !== record.stamps[i]) changed.push(d.path);
    current.delete(d.path);
  });
  return changed.concat([...current.keys()]);
}

export function graphTurn(cfg, data) {
  if (!readTurn(cfg)) return null;
  const links = new Set();
  for (const d of data.docs) for (const c of d.arcs)
    links.add([d.path, data.docs[Math.floor(c / 3)].path].sort().join('|'));
  const ids = new Set(data.docs.map(d => d.path));
  for (const e of data.extEdges) {
    ids.add('@' + e.target);
    links.add([e.from, '@' + e.target].sort().join('|'));
  }
  return turnNew(cfg, ids, links);
}

async function exact(cfg, p, listings) {
  const { files, skipped } = await scanDocuments(cfg, { exactPath: p, listings });
  if (skipped.length) throw Error('unreadable');
  return files[0];
}

const special = d => d && (d.hasDirectives || d.context?.review && d.context.review !== 'unverified' ||
  ['convention', 'decision', 'rule', 'feedback'].includes(d.fm.type));

export async function preparePatch(cfg, record, paths) {
  const { data, aliases } = record, before = new Map(data.docs.map((d, i) => [d.path, i]));
  const listings = new Map();
  const names = new Set(before.keys()), touched = new Map(), added = [], removed = [];
  for (const p of new Set(paths)) {
    const file = await exact(cfg, p, listings);
    if (file) {
      if (!names.has(p)) { names.add(p); added.push(p); }
      touched.set(p, file);
    } else if (names.delete(p)) removed.push(p);
    else return null;
  }
  const keys = new Set(), gone = new Set(removed.map(p => before.get(p)));
  for (const p of [...added, ...removed]) {
    for (const segment of p.split('/')) keys.add(segment.toLowerCase());
  }
  if (keys.size) {
    for (let i = 0; i < data.docs.length; i++) {
      const d = data.docs[i];
      if (gone.has(i) || touched.has(d.path)) continue;
      if (aliases[i].some(a => keys.has(a) || a === '.' || a === '..') ||
          (gone.size && d.arcs.some(c => gone.has(Math.floor(c / 3))))) {
        if (touched.size >= 128) return null;
        const file = await exact(cfg, d.path, listings);
        if (!file) return null;
        touched.set(d.path, file);
      }
    }
  }
  const index = makeIndex(names), wsRef = workspaceRefs(cfg), docs = [], metadata = new Map();
  if (data.extEdges.some(e => touched.has(e.from) || removed.includes(e.from))) return null;
  if (removed.some(p => special(data.docs[before.get(p)]))) return null;
  for (const [p, file] of touched) {
    const prev = data.docs[before.get(p)], d = await readDocument(file, { refs: false });
    if ((prev?.context && prev.fm.type !== d.fm.type) || special(prev) || special(d) || d.text.includes('siloroot:')) return null;
    const refs = watchRefs(d, index, wsRef);
    const { links, exts, linkMap } = extractLinks(d.text, p, index, wsRef, refs.watch);
    const related = checkDocuments(cfg, [d], { index, wsRef }).related.get(p);
    if (exts.length || related.some(e => e.name)) return null;
    const unique = new Map(links.map(e => [e.to + '|' + e.kind, e]));
    const { title, mtime, hash, fm } = d;
    delete fm.related;
    docs.push({ path: p, title, mtime, hash, fm, folder: groupOf(p, cfg), linkMap, context: prev?.context,
      links: [...unique.values(), ...related.filter(e => e.to !== p).map(e => ({ to: e.to, kind: 'prop' }))] });
    metadata.set(p, [file.stamp, [...refs.aliases]]);
  }
  const delta = { generation: data.generation, next: crypto.randomUUID(), builtAt: Date.now(), docs, removed, added };
  return { delta, metadata, before };
}

export function commitPatch(cfg, record, { delta, metadata, before }) {
  const { data, stamps, aliases } = record;
  mergeGraph(data, delta);
  record.stamps = data.docs.map(d => metadata.get(d.path)?.[0] ?? stamps[before.get(d.path)]);
  record.aliases = data.docs.map(d => metadata.get(d.path)?.[1] ?? aliases[before.get(d.path)]);
  data.turn = delta.turn = graphTurn(cfg, data);
  return saveIndex(cfg, record);
}

// 빌더가 같은 함수를 웹에도 넣는다. 사라진 순번을 제거한 뒤 선의 목적지도 함께 옮긴다.
export function mergeGraph(data, delta) {
  const removed = new Set(delta.removed), updates = new Map(delta.docs.map(d => [d.path, d]));
  const old = data.docs, docs = old.filter(d => !removed.has(d.path));
  for (const p of delta.added) docs.push(updates.get(p));
  const ord = new Map(docs.map((d, i) => [d.path, i]));
  const move = removed.size && old.map(d => ord.get(d.path));
  let edgeCount = 0;
  for (let i = 0; i < docs.length; i++) {
    const d = docs[i], update = updates.get(d.path);
    if (update) {
      const { links, ...summary } = update;
      docs[i] = { ...summary, arcs: links.map(e => ord.get(e.to) * 3 + data.kinds.indexOf(e.kind)) };
    } else if (move) {
      d.arcs = d.arcs.map(c => move[Math.floor(c / 3)] * 3 + c % 3);
    }
    edgeCount += docs[i].arcs.length;
  }
  for (const slot of data.slots || []) {
    const inSlot = p => p.startsWith(slot.folder + '/') && !/(^|\/)README\.md$/i.test(p);
    slot.count += delta.added.filter(inSlot).length - delta.removed.filter(inSlot).length;
  }
  Object.assign(data, { docs, edgeCount, patched: true, builtAt: delta.builtAt, generation: delta.next, turn: delta.turn });
}
