// 뷰어와 CLI가 같은 문서와 같은 원문 줄을 보도록 한다.
import fs from 'node:fs';
import path from 'node:path';
import { searchLinks } from './links.mjs';
import crypto from 'node:crypto';

const MAX_FILE = 2 * 1024 * 1024;
export const digest = text => crypto.createHash('sha256').update(text).digest('hex');

// 폴더를 내려가기 전에 범위를 확인한다. Git 제외 규칙과 무관하다.
function listDocuments(cfg, { scope = 'workspace', folder = '', exactPath, listings } = {}) {
  const pending = [], skipped = [];
  const includes = p => (!exactPath || p === exactPath || exactPath.startsWith(p + '/')) &&
    (!folder || p.startsWith(folder + '/') || folder === p || folder.startsWith(p + '/')) &&
    (scope === 'workspace' || p === scope || p.startsWith(scope + '/'));
  function walk(dir, prefix) {
    let entries;
    try {
      // 한 묶음의 변경 경로를 대조하는 동안만 디렉터리 조회를 공유한다.
      if (exactPath && listings) {
        if (!listings.has(dir)) listings.set(dir, new Map(fs.readdirSync(dir, { withFileTypes: true }).map(e => [e.name, e])));
        const entry = listings.get(dir).get(exactPath.slice(prefix.length).split('/')[0]);
        entries = entry ? [entry] : [];
      } else entries = fs.readdirSync(dir, { withFileTypes: true });
    }
    catch (e) { if (!prefix) throw e; skipped.push(prefix); return; }
    for (const ent of entries) {
      if (/^[._]/.test(ent.name) || ent.name === 'node_modules' || ent.isSymbolicLink()) continue;
      const rel = prefix + ent.name, full = path.join(dir, ent.name);
      if (full === cfg.stateDir || !includes(rel)) continue;
      if (ent.isDirectory()) { walk(full, rel + '/'); continue; }
      if (!ent.isFile() || !/\.(md|markdown)$/i.test(rel) || (folder && !rel.startsWith(folder + '/'))) continue;
      pending.push({ path: rel, full });
    }
  }
  walk(cfg.docsRoot, '');
  return { pending, skipped };
}

const fileStamp = st => [st.size, st.mtimeMs, st.ctimeMs, st.ino].join(':');

export async function scanDocuments(cfg, options) {
  const { pending, skipped } = listDocuments(cfg, options);
  const files = await mapFiles(pending, async file => {
    try {
      const st = await fs.promises.lstat(file.full);
      if (st.isFile() && st.size <= MAX_FILE) return { ...file, size: st.size, mtime: Math.round(st.mtimeMs),
        stamp: fileStamp(st) };
    } catch { /* 읽지 못한 문서는 누락 건수에 넣음 */ }
    skipped.push(file.path);
  });
  return { files: files.filter(Boolean), skipped };
}

// 웹 색인 대조는 기존 순번에 바로 표시한다. 파일 정보 객체와 경로별 지문 표를 다시 만들지 않는다.
export async function compareDocuments(cfg, docs, stamps) {
  const { pending, skipped } = listDocuments(cfg);
  if (skipped.length) return null;
  const ord = new Map();
  docs.forEach((doc, i) => ord.set(doc.path, i));
  const same = new Uint8Array(docs.length), added = [];
  let next = 0, failed = false;
  // 한 번에 여는 파일 수는 mapFiles와 같다. 파일마다 Promise를 만들지 않는다.
  function worker(done) {
    function more() {
      if (failed || next >= pending.length) return done();
      const file = pending[next++];
      fs.lstat(file.full, (err, st) => {
        if (err || !st.isFile() || st.size > MAX_FILE) failed = true;
        else {
          const i = ord.get(file.path);
          if (i === undefined) added.push(file.path);
          else if (stamps[i] === fileStamp(st)) same[i] = 1;
        }
        more();
      });
    }
    more();
  }
  await Promise.all(Array.from({ length: Math.min(64, pending.length) }, () => new Promise(worker)));
  if (failed) return null;
  const changed = [];
  docs.forEach((doc, i) => { if (!same[i]) changed.push(doc.path); });
  return changed.concat(added.sort());
}

// 파일 핸들을 한꺼번에 열지 않도록 동시 작업 수를 제한한다. 반환 순서는 입력과 같다.
export async function mapFiles(items, run) {
  const results = new Array(items.length);
  let next = 0;
  async function worker() {
    while (next < items.length) {
      const i = next++;
      results[i] = await run(items[i]);
    }
  }
  await Promise.all(Array.from({ length: Math.min(64, items.length) }, worker));
  return results;
}

export async function readText(file) {
  return (await fs.promises.readFile(file.full, 'utf8')).replace(/^\uFEFF/, '').replace(/\r\n/g, '\n');
}

export async function readDocument(file, { refs = true } = {}) {
  const text = await readText(file);
  const fm = parseFrontmatter(text);
  const doc = { path: file.path, mtime: file.mtime, size: file.size, title: titleOf(text, file.path, fm),
    fm, text, hash: digest(text) };
  if (refs) doc.refs = searchLinks(doc);
  return doc;
}

export function parseFrontmatter(text) {
  if (!text.startsWith('---\n')) return {};
  const end = text.indexOf('\n---', 4);
  if (end < 0) return {};
  const fm = {};
  for (const line of text.slice(4, end).split('\n')) {
    const m = line.match(/^([A-Za-z0-9_가-힣-]+)\s*:\s*(.*)$/);
    if (!m) continue;
    let v = m[2].trim().replace(/^["']|["']$/g, '');
    if (/^\[.*\]$/.test(v)) v = v.slice(1, -1).split(',').map((s) => s.trim().replace(/^["']|["']$/g, '')).filter(Boolean);
    fm[m[1]] = v;
  }
  return fm;
}

export function titleOf(text, rel, fm) {
  if (fm.title) return String(fm.title);
  const noFence = text.replace(/^\s*```[\s\S]*?^\s*```/gm, '');
  const h1 = noFence.match(/^#\s+(.+)$/m);
  if (h1) return h1[1].replace(/\*\*/g, '').trim();
  const prop = text.match(/프로젝트=([^/\n]+?)\s*(?:\/|\n)/);
  if (prop) return prop[1].trim();
  const parts = rel.split('/');
  const base = parts[parts.length - 1].replace(/\.(md|markdown)$/i, '');
  if (parts.length > 1 && /^readme$/i.test(base)) return parts[parts.length - 2];
  return parts.length > 1 ? parts[parts.length - 2] + ' / ' + base : base;
}
