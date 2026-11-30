// 기존 마크다운을 SiloRoot 자리로 복사해 온다(가져오기 1단계: 혼자 써 보기). /siloroot:init이 scripts/init.mjs로 부른다.
// 설계: 저장소 작업 공간의 shared/design/existing-docs-import.md
// - 원본과 팀 파일은 건드리지 않는다. 새 자리(.siloroot/shared/<자리>/)에 쓰기만 한다.
// - 문서는 정해진 폴더가 아니라 프로젝트 곳곳에 흩어져 있다고 본다. git 저장소면 git이 보는 파일(무시된 것은 뺌)만 찾는다.
// - 가져온 것과 남기기로 한 것은 .siloroot/state/import.json에 적는다. init을 다시 돌리면 그 밖의 문서만 다시 묻는다.
// - 쓰기 전에 백업(kind: import)하고, 되돌리기는 /siloroot:migrate의 되돌리기(scripts/update.mjs --restore)로 한다.
// 경로는 프로젝트 폴더 기준이고 '/'로 잇는다. SiloRoot 경로(shared/...)는 문서 뿌리(.siloroot/) 기준이다.

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { loadConfig } from './config.mjs';
import { folderRules } from './layout.mjs';
import { VOCAB } from './vocab.mjs';
import { linkTokens, makeIndex, resolveTarget } from './links.mjs';
import { createBackup, sealBackup } from './backup.mjs';

const DOCS = '.siloroot';
const KEEP = 'keep';
export const isMd = (f) => /\.(md|markdown)$/i.test(f);
const dirOf = (rel) => (rel.includes('/') ? rel.slice(0, rel.lastIndexOf('/')) : '');
const baseOf = (rel) => rel.split('/').pop();
const today = () => new Date().toISOString().slice(0, 10);
export const hashOf = (buf) => crypto.createHash('sha256').update(buf).digest('hex');

// 문서 자리가 아니라 저장소나 도구의 파일이라 가져오지 않는 이름. 언어 표시가 붙은 것(README.ko.md)도 같다
// 어느 깊이에 있어도 뺀다: 바뀐 기록, 라이선스, AI 지침, 스킬 정의
const ANY_SKIP = /^(changelog|changes|license|licence|copying|code_of_conduct|security|agents|claude|claude\.local|gemini|skill)(\.[\w-]+)*\.(md|markdown)$/i;
// 맨 위에 있을 때만 뺀다: 저장소 안내
const ROOT_SKIP = /^(readme|history|contributing|support|authors)(\.[\w-]+)*\.(md|markdown)$/i;
// 돌지 않을 폴더(git이 추적해도 뺀다)
export const WALK_SKIP = new Set(['node_modules', 'dist', 'build', 'out', 'vendor', 'target', 'coverage', 'bower_components', '__pycache__', 'venv']);
// 틀, 테스트, 예시 폴더의 문서는 이 프로젝트의 지식이 아니라 기본으로 남긴다
const KEEP_DIRS = new Set(['template', 'templates', 'test', 'tests', '__tests__', 'fixtures', '__fixtures__', 'example', 'examples', 'sample', 'samples']);

// 경로 조각의 낱말 → 갈 곳. 앞에서부터 처음 맞는 것. 'keep'은 개인 문서라 가져오지 않는다
const WORDS = [
  ['shared/decisions', ['adr', 'adrs', 'decision', 'decisions', '결정']],
  ['shared/design', ['design', 'designs', 'architecture', 'arch', '설계']],
  ['shared/requirements', ['requirement', 'requirements', 'prd', 'prds', 'spec', 'specs', 'rfc', 'rfcs', '요구사항', '요구']],
  ['shared/plans', ['plan', 'plans', 'roadmap', 'todo', '계획']],
  ['shared/issues', ['issue', 'issues', 'bug', 'bugs', 'incident', 'incidents', 'postmortem', 'postmortems', 'troubleshoot', 'troubleshooting', '이슈', '장애']],
  ['shared/ideas', ['idea', 'ideas', '아이디어']],
  ['shared/conventions', ['convention', 'conventions', 'guideline', 'guidelines', 'style', 'styleguide', '컨벤션', '규칙']],
  [KEEP, ['note', 'notes', 'meeting', 'meetings', 'memo', 'memos', 'draft', 'drafts', 'journal', 'scratch', 'daily', '회의', '메모']],
];

// 가져올 수 있는 자리 → { type, statuses, status(기본) }. 자리와 type은 뷰어 속성 점검과 같은 표(folderRules)에서 온다
const DEFAULT_STATUS = { decision: '확정', design: '확정', requirement: '진행 중', plan: '확정', issue: '열림', idea: '아이디어', convention: '사용 중' };
export function slotsOf(cfg) {
  const out = {};
  for (const { prefix, types } of folderRules(cfg)) {
    if (!prefix.startsWith('shared/') || !prefix.endsWith('/')) continue;
    const type = types[0];
    if (!DEFAULT_STATUS[type]) continue;
    out[prefix.slice(0, -1)] = { type, statuses: VOCAB[type], status: DEFAULT_STATUS[type] };
  }
  return out;
}

// ---------- 머리말 ----------
// 맨 위의 --- 머리말. { bom, eol, fm: [[키, 값 글자]] | null, body }. 값은 손대지 않고 글자 그대로 둔다
export function splitDoc(raw) {
  const bom = raw.startsWith('﻿') ? '﻿' : '';
  const text = bom ? raw.slice(1) : raw;
  const eol = text.includes('\r\n') ? '\r\n' : '\n';
  const m = text.match(/^---\r?\n([\s\S]*?)\r?\n---[ \t]*(\r?\n|$)/);
  if (!m) return { bom, eol, fm: null, body: text };
  const fm = [];
  for (const line of m[1].split(/\r?\n/)) {
    const kv = line.match(/^([A-Za-z_][\w-]*)\s*:\s?(.*)$/);
    if (kv) fm.push([kv[1], kv[2]]);
    else if (fm.length) fm[fm.length - 1][1] += '\n' + line; // 여러 줄 값은 앞 키에 붙여 그대로 둔다
  }
  return { bom, eol, fm, body: text.slice(m[0].length) };
}
const unquote = (v) => String(v).trim().replace(/^["']|["']$/g, '');
const fmGet = (fm, k) => { const hit = fm && fm.find(([key]) => key === k); return hit ? unquote(hit[1]) : null; };

// 머리말을 다시 붙인다. 원래 줄바꿈(eol)을 따른다. 머리말이 없던 문서는 머리말 다음에 빈 줄을 하나 둔다
function joinDoc({ bom, eol, fm, body }, hadFm) {
  const head = ['---', ...fm.map(([k, v]) => (v === '' ? k + ':' : k + ': ' + v)), '---'].join('\n').replace(/\r?\n/g, eol);
  return bom + head + eol + (hadFm ? '' : eol) + body;
}

// ---------- 찾기 ----------
export function gitRoot(root) {
  try {
    return execFileSync('git', ['rev-parse', '--show-toplevel'], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true }).trim();
  } catch { return null; }
}

// 프로젝트 폴더 안의 마크다운(프로젝트 기준 경로)
export function listMarkdown(root) {
  if (gitRoot(root)) {
    const out = execFileSync('git', ['-c', 'core.quotepath=false', 'ls-files', '-z', '--cached', '--others', '--exclude-standard', '--', '.'],
      { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true, maxBuffer: 64 * 1024 * 1024 });
    return [...new Set(out.split('\0').filter(Boolean).map((p) => p.replace(/\\/g, '/')))].filter((p) => isMd(p) && fs.existsSync(path.join(root, p)));
  }
  const out = [];
  const walk = (dir, rel) => {
    let names;
    try { names = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const e of names) {
      const r = rel ? rel + '/' + e.name : e.name;
      if (e.isDirectory()) { if (!e.name.startsWith('.') && !WALK_SKIP.has(e.name)) walk(path.join(dir, e.name), r); }
      else if (e.isFile() && isMd(e.name)) out.push(r);
    }
  };
  walk(root, '');
  return out;
}

const statePath = (root) => path.join(root, DOCS, 'state', 'import.json');
export function readImportState(root) {
  try {
    const s = JSON.parse(fs.readFileSync(statePath(root), 'utf8'));
    const obj = (v) => (v && typeof v === 'object' && !Array.isArray(v) ? v : {});
    return { copied: obj(s.copied), kept: Array.isArray(s.kept) ? s.kept : [], moved: obj(s.moved), notices: Array.isArray(s.notices) ? s.notices : [] };
  } catch { return { copied: {}, kept: [], moved: {}, notices: [] }; }
}
// moved: 팀에 들이기(lib/adopt-docs.mjs)로 원본을 지운 문서 { <원래 경로>: { to, at } }. notices: 그때 만들거나 절을 더한 폴더 안내
export function writeImportState(root, s) {
  fs.mkdirSync(path.dirname(statePath(root)), { recursive: true });
  const out = { copied: s.copied, kept: [...new Set(s.kept)].sort() };
  if (s.moved && Object.keys(s.moved).length) out.moved = s.moved;
  if (s.notices && s.notices.length) out.notices = [...new Set(s.notices)].sort();
  fs.writeFileSync(statePath(root), JSON.stringify(out, null, 2) + '\n');
}
// 팀에 들이기가 남긴 폴더 안내의 표시. 이것으로 시작하는 파일은 가져오지 않는다
export const NOTICE_START = '<!-- siloroot:moved';
export const NOTICE_END = '<!-- /siloroot:moved -->';

export function skipped(rel) {
  if (rel === DOCS || rel.startsWith(DOCS + '/')) return true;
  const parts = rel.split('/');
  const base = parts.pop();
  if (ANY_SKIP.test(base)) return true;
  if (!parts.length && ROOT_SKIP.test(base)) return true;
  return parts.some((s) => (s.startsWith('.') && s !== '.') || WALK_SKIP.has(s.toLowerCase())); // .github/ 같은 점 폴더, node_modules 등
}

// ---------- 갈 곳 ----------
const wordsOf = (rel) => rel.toLowerCase().replace(/\.(md|markdown)$/, '').split(/[\/\-_. ]+/).filter(Boolean);

// 문서 하나의 기본 갈 곳. { to: <자리>|'keep', why, review }
function guess(rel, raw, slots) {
  const { fm } = splitDoc(raw);
  const t = fmGet(fm, 'type');
  const byType = Object.entries(slots).find(([, s]) => s.type === t);
  if (byType) return { to: byType[0], why: `속성 type: ${t}` };
  if (rel.includes('/') && /^readme(\.[\w-]+)*\.(md|markdown)$/i.test(baseOf(rel))) return { to: KEEP, why: '폴더 안내(README)' };
  const keepDir = dirOf(rel).split('/').find((s) => KEEP_DIRS.has(s.toLowerCase()));
  if (keepDir) return { to: KEEP, why: `틀·테스트·예시 폴더("${keepDir}")` };
  const words = wordsOf(rel);
  for (const [to, list] of WORDS) {
    const hit = words.find((w) => list.includes(w));
    if (hit && (to === KEEP || slots[to])) return { to, why: to === KEEP ? `개인 문서로 보임("${hit}")` : `경로의 "${hit}"` };
  }
  return { to: KEEP, why: '자리를 가를 근거가 없음', review: true };
}

// 원래 status가 그 자리 종류에 맞으면 그대로, 아니면 기본값
function statusFor(raw, slot) {
  const s = fmGet(splitDoc(raw).fm, 'status');
  return s && slot.statuses.includes(s) ? s : slot.status;
}

// ---------- 계획 ----------
// 남은(아직 가져오지도 남기지도 않은) 문서와 기본 갈 곳. 파일을 바꾸지 않는다
export function planImport(rootArg, { includeKept = false } = {}) {
  const root = path.resolve(rootArg);
  const cfg = loadConfig(root);
  if (!cfg || cfg.mode !== 'project') return { error: 'not-project' };
  const slots = slotsOf(cfg);
  const state = readImportState(root);
  const kept = new Set(state.kept);
  const notices = new Set(state.notices);
  const all = listMarkdown(root).filter((r) => !skipped(r)).sort();
  const docs = [];
  const changed = [];
  for (const rel of all) {
    // 팀에 들이며 옮긴 원본 자리에 새로 생긴 폴더 안내
    if (state.moved[rel] || notices.has(rel)) continue;
    const c = state.copied[rel];
    if (c) {
      if (c.hash && c.hash !== hashOf(fs.readFileSync(path.join(root, rel)))) changed.push({ from: rel, to: c.to });
      continue;
    }
    if (kept.has(rel) && !includeKept) continue;
    const raw = fs.readFileSync(path.join(root, rel), 'utf8');
    if (raw.replace(/^﻿/, '').startsWith(NOTICE_START)) continue;
    const g = guess(rel, raw, slots);
    const doc = { from: rel, to: g.to, why: g.why };
    if (g.review) doc.review = true;
    if (kept.has(rel)) doc.keptBefore = true;
    if (g.to !== KEEP) { doc.type = slots[g.to].type; doc.status = statusFor(raw, slots[g.to]); }
    docs.push(doc);
  }
  // 폴더별 묶음: 가장 많은 갈 곳을 폴더의 기본값으로 보인다
  const byDir = new Map();
  for (const d of docs) {
    const dir = dirOf(d.from) || '.';
    if (!byDir.has(dir)) byDir.set(dir, []);
    byDir.get(dir).push(d);
  }
  const folders = [...byDir].map(([folder, list]) => {
    const tally = {};
    for (const d of list) tally[d.to] = (tally[d.to] || 0) + 1;
    const to = Object.entries(tally).sort((a, b) => b[1] - a[1])[0][0];
    return { folder, count: list.length, to, mixed: Object.keys(tally).length > 1 };
  });
  const take = docs.filter((d) => d.to !== KEEP).length;
  return { solo: !!cfg.solo, slots: Object.keys(slots), docs, folders, count: docs.length, take, keep: docs.length - take, changed };
}

// ---------- 답 ----------
// 답: { folders: { <폴더>: <자리>|'keep' }, files: { <경로>: <자리>|'keep'|{ to, status } } }. 문서 줄이 폴더 줄보다 먼저
function decide(root, plan, answers, slots) {
  const folders = (answers && answers.folders) || {};
  const files = (answers && answers.files) || {};
  const bad = [];
  const out = [];
  for (const d of plan.docs) {
    let to = d.to;
    let status = null;
    const dir = dirOf(d.from) || '.';
    if (folders[dir] != null) to = folders[dir];
    const f = files[d.from];
    if (f != null) {
      if (typeof f === 'string') to = f;
      else { if (f.to != null) to = f.to; if (f.status != null) status = f.status; }
    }
    to = String(to).replace(/\/+$/, '');
    if (to !== KEEP && !slots[to]) { bad.push({ from: d.from, to, why: '가져올 수 있는 자리가 아님' }); continue; }
    if (to !== KEEP) {
      const slot = slots[to];
      if (status == null) status = statusFor(fs.readFileSync(path.join(root, d.from), 'utf8'), slot);
      if (!slot.statuses.includes(status)) { bad.push({ from: d.from, to, why: `${slot.type}에 쓸 수 없는 status: ${status}` }); continue; }
    }
    out.push({ from: d.from, to, status });
  }
  for (const k of Object.keys(files)) if (!plan.docs.some((d) => d.from === k)) bad.push({ from: k, why: '계획에 없는 문서' });
  return { picks: out, bad };
}

// 새 파일 이름. 원래 이름, 겹치면 <부모 폴더>-<이름>, 그래도 겹치면 -2, -3
// taken은 소문자 경로. Windows와 macOS는 대소문자만 다른 이름을 같은 파일로 본다
function nameFor(from, slotDir, taken) {
  const base = baseOf(from).replace(/\.markdown$/i, '.md');
  const parent = baseOf(dirOf(from) || '') || 'root';
  const stem = base.replace(/\.md$/i, '');
  const tries = [base, /^(readme|index)\.md$/i.test(base) ? parent + '.md' : parent + '-' + base];
  const free = (t) => !taken.has(t.toLowerCase());
  for (const t of tries) if (free(slotDir + '/' + t)) return slotDir + '/' + t;
  for (let i = 2; ; i++) { const t = `${slotDir}/${parent}-${stem}-${i}.md`; if (free(t)) return t; }
}

// 처음 커밋한 날. 모르면 파일 수정 날짜
export function createdOf(root, rel) {
  try {
    const out = execFileSync('git', ['log', '--diff-filter=A', '--follow', '--format=%as', '--', rel], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true }).trim().split('\n').filter(Boolean);
    if (out.length) return out[out.length - 1];
  } catch { /* git이 아니거나 커밋 전 */ }
  try { return fs.statSync(path.join(root, rel)).mtime.toISOString().slice(0, 10); } catch { return today(); }
}

// ---------- 링크 ----------
// 가져온 문서 안의 경로를 새 자리에 맞게. 찾은 자리만 바꾸고 나머지 글자(BOM, 줄바꿈)는 그대로 둔다
// map: 프로젝트 기준 원래 경로 → 문서 뿌리 기준 새 경로. index: 프로젝트 마크다운의 찾기 표
// 마크다운이 아닌 파일(그림 등)을 가리키는 링크는 원래 문서 기준 경로에 파일이 있을 때만 새 자리에서 그 파일로 다시 잇는다
function rewriteLinks(root, body, from, to, map, index) {
  const toks = linkTokens(body);
  let out = body;
  let count = 0;
  const newDir = path.posix.dirname(DOCS + '/' + to);
  for (let i = toks.length - 1; i >= 0; i--) {
    const t = toks[i];
    const suffix = (t.raw.match(/(#.*)$/) || [''])[0];
    let next = null;
    if (t.kind === 'link') {
      if (/^[a-z][a-z0-9+.-]*:/i.test(t.raw) || t.raw.startsWith('#') || t.raw.startsWith('/')) continue;
      let target = resolveTarget(index, t.raw, from, 'link', { byName: false });
      if (!target) {
        let bare = t.raw.slice(0, t.raw.length - suffix.length);
        try { bare = decodeURIComponent(bare); } catch { /* 그대로 */ }
        const rel = path.posix.normalize(path.posix.join(dirOf(from) || '.', bare.replace(/\\/g, '/')));
        if (rel.startsWith('..') || rel.startsWith(DOCS + '/') || !fs.existsSync(path.join(root, rel))) continue;
        target = rel;
      }
      const dest = map.has(target) ? DOCS + '/' + map.get(target) : target;
      const rel = path.posix.relative(newDir, dest);
      // 원래 링크가 %로 적혀 있었으면 다시 %로, 아니면 링크를 끊는 공백만 %20으로
      next = (/%[0-9A-Fa-f]{2}/.test(t.raw) ? encodeURI(rel) : rel.replace(/ /g, '%20')) + suffix;
    } else {
      const target = resolveTarget(index, t.raw, from, 'code', { byName: false });
      if (!target || !map.has(target)) continue;
      next = map.get(target) + suffix;
    }
    if (next == null || next === t.raw) continue;
    out = out.slice(0, t.start) + next + out.slice(t.end);
    count++;
  }
  return { body: out, count };
}

// ---------- 적용 ----------
export function applyImport(rootArg, answers = {}) {
  const root = path.resolve(rootArg);
  const cfg = loadConfig(root);
  if (!cfg || cfg.mode !== 'project') return { error: 'not-project' };
  const slots = slotsOf(cfg);
  // 전에 남긴 문서를 답의 files에 적었으면 그것도 계획에 넣는다
  const keptBefore = new Set(readImportState(root).kept);
  const wantsKept = Object.keys((answers && answers.files) || {}).some((k) => keptBefore.has(k));
  const plan = planImport(root, { includeKept: !!(answers && answers.includeKept) || wantsKept });
  if (plan.error) return plan;
  const { picks, bad } = decide(root, plan, answers, slots);
  if (bad.length) return { error: 'bad-answers', bad };

  const docsRoot = path.join(root, DOCS);
  const taken = new Set();
  for (const s of Object.keys(slots)) {
    try { for (const n of fs.readdirSync(path.join(docsRoot, ...s.split('/')))) taken.add((s + '/' + n).toLowerCase()); } catch { /* 자리가 아직 없음 */ }
  }
  const map = new Map();
  const moves = [];
  for (const p of picks) {
    if (p.to === KEEP) continue;
    const to = nameFor(p.from, p.to, taken);
    taken.add(to.toLowerCase());
    map.set(p.from, to);
    moves.push({ ...p, dest: to });
  }
  const kept = picks.filter((p) => p.to === KEEP).map((p) => p.from);
  const state = readImportState(root);
  if (!moves.length) {
    if (kept.length) { state.kept.push(...kept); writeImportState(root, state); }
    return { copied: [], kept, backup: null, links: 0 };
  }

  // 링크를 풀 찾기 표: 프로젝트의 마크다운(.siloroot/ 밖)
  const index = makeIndex(listMarkdown(root).filter((f) => !f.startsWith(DOCS + '/')));

  const creates = moves.map((m) => DOCS + '/' + m.dest);
  const backup = createBackup(root, { from: cfg.schema, to: cfg.schema, files: [], creates, kind: 'import' }).name;
  const copied = [];
  let links = 0;
  for (const m of moves) {
    const buf = fs.readFileSync(path.join(root, m.from));
    const doc = splitDoc(buf.toString('utf8'));
    const slot = slots[m.to];
    const fm = doc.fm ? doc.fm.slice() : [];
    const set = (k, v) => {
      const i = fm.findIndex(([key]) => key === k);
      if (i >= 0) fm[i] = [k, v]; else fm.push([k, v]);
    };
    set('type', slot.type);
    set('status', m.status);
    // created는 원래 값이 날짜 꼴이면 그대로 둔다
    if (!/^\d{4}-\d{2}-\d{2}$/.test(fmGet(fm, 'created') || '')) set('created', createdOf(root, m.from));
    set('origin', m.from);
    // type, status를 맨 앞으로
    const order = ['type', 'status'];
    const head = order.map((k) => fm.find(([key]) => key === k)).filter(Boolean);
    const rest = fm.filter(([k]) => !order.includes(k));
    const r = rewriteLinks(root, doc.body, m.from, m.dest, map, index);
    links += r.count;
    const outText = joinDoc({ ...doc, fm: [...head, ...rest], body: r.body }, !!doc.fm);
    const dest = path.join(docsRoot, ...m.dest.split('/'));
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.writeFileSync(dest, outText);
    state.copied[m.from] = { to: m.dest, hash: hashOf(buf) };
    copied.push({ from: m.from, to: m.dest, type: slot.type, status: m.status, links: r.count });
  }
  state.kept = state.kept.filter((k) => !state.copied[k]).concat(kept);
  writeImportState(root, state);
  sealBackup(root, backup);
  return { copied, kept, backup, links };
}

// 가져오기 백업을 되돌린 뒤: 되살아난(지워진) 자리를 copied에서 빼서 다음 init이 다시 묻게 한다
export function forgetRestored(rootArg, removed = []) {
  const root = path.resolve(rootArg);
  const gone = new Set(removed.filter((r) => r.startsWith(DOCS + '/')).map((r) => r.slice(DOCS.length + 1)));
  if (!gone.size) return [];
  const state = readImportState(root);
  const forgot = [];
  for (const [from, c] of Object.entries(state.copied)) if (gone.has(c.to)) { delete state.copied[from]; forgot.push(from); }
  if (forgot.length) writeImportState(root, state);
  return forgot;
}

// init 결과에 붙일 요약. 남은 문서가 없으면 null
export function importableOf(root) {
  try {
    const p = planImport(root);
    if (p.error || !p.count) return p.changed && p.changed.length ? { count: 0, take: 0, folders: 0, changed: p.changed.length } : null;
    return { solo: p.solo, count: p.count, take: p.take, folders: p.folders.length, changed: p.changed.length };
  } catch { return null; }
}

