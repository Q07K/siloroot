// 가져온 문서를 팀에 들인다(가져오기 2단계). /siloroot:init이 scripts/init.mjs --adopt-plan, --adopt로 부른다.
// 설계: 저장소 작업 공간의 shared/design/existing-docs-adoption.md
// - 1단계(lib/import-docs.mjs)가 복사해 온 문서의 원본을 지운다. SiloRoot 쪽 복사본이 이제 원본이다.
// - 원본이 있던 폴더마다 안내 한 장을 남기고, 저장소 안에서 원본을 가리키던 경로를 새 자리로 고친다.
// - 혼자 쓰기면 함께 푼다. 혼자 쓰기인 채로 원본을 지우면 팀원에게서 문서가 사라지기 때문이다.
// - 계획(planAdopt)은 파일을 바꾸지 않는다. 적용(applyAdopt)은 계획을 다시 계산해 token이 다르면 쓰지 않는다.
// - 쓰기 전에 백업(kind: adopt)하고, 되돌리기는 /siloroot:migrate의 되돌리기(scripts/update.mjs --restore)로 한다.
// 경로는 프로젝트 폴더 기준이고 '/'로 잇는다. 복사본 자리(to)는 문서 뿌리(.siloroot/) 기준이다.

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { loadConfig, updateConfig } from './config.mjs';
import { applyRefresh, removeLines, gitExcludeFile } from './workspace-sync.mjs';
import { linkTokens, makeIndex, resolveTarget } from './links.mjs';
import { createBackup, sealBackup } from './backup.mjs';
import { readImportState, writeImportState, hashOf, gitRoot, isMd, WALK_SKIP, NOTICE_START, NOTICE_END, importableOf } from './import-docs.mjs';

const DOCS = '.siloroot';
const MAX_SIZE = 1024 * 1024;
const MAX_MENTIONS = 100;
const dirOf = (rel) => (rel.includes('/') ? rel.slice(0, rel.lastIndexOf('/')) : '');
const baseOf = (rel) => rel.split('/').pop();
const today = () => new Date().toISOString().slice(0, 10);
const relTo = (root, full) => path.relative(root, full).split(path.sep).join('/');
// 규칙 파일: 경로는 고치지만 "문서는 docs/에" 같은 규칙 문장은 사용자에게 묻는다
const RULE_FILE = /^((agents|claude|claude\.local|gemini|copilot-instructions)(\.[\w-]+)*\.md|\.cursorrules)$/i;
// 경로 글자(코드, 설정). 한글 이름도 받는다
const PATH_CHAR = '\\p{L}\\p{N}_.\\-\\/';
const PATH_RE = new RegExp(`(?<![${PATH_CHAR}\\\\])((?:\\.\\/|\\/)?[${PATH_CHAR}]+\\.(?:md|markdown))(?![\\p{L}\\p{N}_\\-\\/])`, 'gu');

// ---------- 혼자 쓰기 풀기 ----------
// 설정의 solo를 지우고 git 제외 목록의 '.siloroot/' 줄을 뺀다. 팀 줄과 규칙 블록은 이어서 맞추기(applyRefresh)가 넣는다
export function leaveSolo(root) {
  updateConfig(root, { solo: null });
  const exclude = gitExcludeFile(root);
  if (exclude) removeLines(exclude, ['.siloroot/']);
}

// 혼자 쓰기를 풀 수 있는지. git 저장소의 하위 폴더 작업 공간은 못 푼다:
// 팀 줄('.siloroot/*', '!.siloroot/shared/')은 가운데 '/'가 있어 저장소 맨 위에만 맞고, 혼자 쓰기 줄('.siloroot/')은 어느 깊이에나 맞는다.
// 풀면 하위 폴더의 private/와 설정이 git에 보인다
export function canLeaveSolo(root) {
  const top = gitRoot(root);
  return !top || path.relative(path.resolve(top), path.resolve(root)) === '';
}
export const SUBFOLDER_SOLO = '이 작업 공간은 git 저장소의 하위 폴더라 혼자 쓰기를 풀면 private/와 설정까지 git에 보입니다. 혼자 쓰기를 그대로 두었습니다. 저장소 맨 위에서 SiloRoot를 쓰거나, 하위 폴더 git 제외 목록 문제가 고쳐진 뒤 다시 하세요.';

// ---------- 찾기 ----------
// 링크를 고칠 텍스트 파일 후보(프로젝트 기준). git이 보는 파일, 무시된 것은 뺀다. .siloroot/는 따로 본다
function listFiles(root) {
  let list;
  if (gitRoot(root)) {
    const out = execFileSync('git', ['-c', 'core.quotepath=false', 'ls-files', '-z', '--cached', '--others', '--exclude-standard', '--', '.'],
      { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true, maxBuffer: 64 * 1024 * 1024 });
    list = [...new Set(out.split('\0').filter(Boolean).map((p) => p.replace(/\\/g, '/')))];
  } else {
    list = [];
    const walk = (dir, rel) => {
      let names;
      try { names = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
      for (const e of names) {
        const r = rel ? rel + '/' + e.name : e.name;
        if (e.isDirectory()) { if (e.name !== '.git' && e.name !== DOCS && !WALK_SKIP.has(e.name.toLowerCase())) walk(path.join(dir, e.name), r); }
        else if (e.isFile()) list.push(r);
      }
    };
    walk(root, '');
  }
  return list.filter((r) => !(r === DOCS || r.startsWith(DOCS + '/')) && !r.split('/').slice(0, -1).some((s) => WALK_SKIP.has(s.toLowerCase())));
}

// .siloroot/ 안의 SiloRoot 문서(state/ 밖)
function listDocs(root) {
  const out = [];
  const walk = (dir, rel) => {
    let names;
    try { names = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const e of names) {
      const r = rel + '/' + e.name;
      if (e.isDirectory()) { if (r !== DOCS + '/state' && !e.name.startsWith('.')) walk(path.join(dir, e.name), r); }
      else if (e.isFile() && isMd(e.name)) out.push(r);
    }
  };
  walk(path.join(root, DOCS), DOCS);
  return out;
}

// UTF-8 텍스트로 읽는다. 크거나 이진이거나 UTF-8이 아니면 null
function readText(root, rel) {
  const full = path.join(root, ...rel.split('/'));
  try {
    if (fs.statSync(full).size > MAX_SIZE) return null;
    const buf = fs.readFileSync(full);
    if (buf.subarray(0, 8000).includes(0)) return null;
    const text = buf.toString('utf8');
    return Buffer.from(text, 'utf8').equals(buf) ? text : null;
  } catch { return null; }
}

// ---------- 옮길 문서 ----------
// copied의 문서마다 상태와 기본 할 일. state: same(원본 그대로) | changed(가져온 뒤 원본이 바뀜) | gone(원본 없음) | no-copy(복사본 없음)
function docsOf(root, state) {
  const out = [];
  for (const [from, c] of Object.entries(state.copied).sort(([a], [b]) => (a < b ? -1 : 1))) {
    if (state.moved[from]) continue;
    const orig = path.join(root, ...from.split('/'));
    let st;
    if (!fs.existsSync(path.join(root, DOCS, ...c.to.split('/')))) st = 'no-copy';
    else if (!fs.existsSync(orig)) st = 'gone';
    else if (c.hash && c.hash !== hashOf(fs.readFileSync(orig))) st = 'changed';
    else st = 'same';
    out.push({ from, to: c.to, state: st, action: st === 'same' ? 'move' : 'skip' });
  }
  return out;
}

// ---------- 링크 ----------
const lineAt = (text, i) => text.slice(0, i).split('\n').length;
const decode = (s) => { try { return decodeURIComponent(s); } catch { return s; } };
const sameBase = (raw, target) => baseOf(decode(raw.replace(/[#?].*$/, '')).replace(/\\/g, '/').replace(/\/+$/, '')).toLowerCase() === baseOf(target).toLowerCase();

// linkTokens(인라인 링크, 백틱)가 보지 않는 링크: 참조식 링크 정의([이름]: 경로), HTML href·src. 마크다운 링크처럼 문서 기준으로 푼다
function extraLinkTokens(text) {
  const out = [];
  for (const m of text.matchAll(/^[ \t]{0,3}\[[^\]\n]+\]:[ \t]*<?([^\s>]+)>?/gm)) {
    const start = m.index + m[0].indexOf(m[1], m[0].indexOf(']:') + 2);
    out.push({ start, end: start + m[1].length, raw: m[1], kind: 'link' });
  }
  for (const m of text.matchAll(/\b(?:href|src)[ \t]*=[ \t]*(["'])([^"'\n]+)\1/gi)) {
    const start = m.index + m[0].indexOf(m[2], m[0].indexOf('='));
    out.push({ start, end: start + m[2].length, raw: m[2], kind: 'link' });
  }
  return out;
}

// 원본(movable: 원래 경로 → 복사본 자리)을 가리키는 자리를 찾는다
// 반환: edits [{ file, start, end, line, kind, from, to, doc }], mentions [{ file, line, name }], rules [{ file, line, text }]
function findEdits(root, movable) {
  const index = makeIndex([...movable.keys()]);
  const edits = [];
  const mentions = [];
  const rules = [];
  const bases = [...new Set([...movable.keys()].map(baseOf))].filter((b) => !/^(readme|index)(\.[\w-]+)*\.(md|markdown)$/i.test(b));
  const folders = [...new Set([...movable.keys()].map(dirOf).filter(Boolean))];
  const files = listFiles(root).concat(listDocs(root));
  for (const file of files) {
    // 옮길 수 있는 원본 안도 본다. 충돌로 남긴 원본이 옮긴 문서를 가리킬 수 있다. 지우는 원본의 고침은 적용할 때 뺀다
    const text = readText(root, file);
    if (text == null) continue;
    const inDocs = file.startsWith(DOCS + '/');
    const fileDir = dirOf(file) || '.';
    const found = [];
    const push = (start, raw, next, kind, doc) => { if (next !== raw) found.push({ file, start, end: start + raw.length, line: lineAt(text, start), kind, from: raw, to: next, doc }); };
    const pathHits = (skip) => {
      for (const m of text.matchAll(PATH_RE)) {
        const raw = m[1];
        if (skip.some((t) => m.index < t.end && m.index + raw.length > t.start)) continue;
        const prefix = (raw.match(/^(\.\/|\/)/) || [''])[0];
        const target = raw.slice(prefix.length);
        if (!movable.has(target)) continue;
        push(m.index, raw, prefix + DOCS + '/' + movable.get(target), 'path', target);
      }
    };
    if (isMd(file)) {
      const seen = new Set();
      const toks = linkTokens(text).concat(extraLinkTokens(text)).filter((t) => !seen.has(t.start) && seen.add(t.start));
      for (const t of toks) {
        if (t.kind === 'code' && inDocs) continue; // SiloRoot 문서의 백틱은 문서 뿌리 기준이라 원본 경로가 아니다
        const suffix = (t.raw.match(/(#.*)$/) || [''])[0];
        if (t.kind === 'link') {
          if (/^[a-z][a-z0-9+.-]*:/i.test(t.raw) || t.raw.startsWith('#')) continue;
          const target = resolveTarget(index, t.raw, file, 'link', { byName: false });
          if (!target || !sameBase(t.raw, target)) continue;
          const dest = DOCS + '/' + movable.get(target);
          const rel = t.raw.startsWith('/') ? '/' + dest : path.posix.relative(fileDir, dest);
          const next = (/%[0-9A-Fa-f]{2}/.test(t.raw) ? encodeURI(rel) : rel.replace(/ /g, '%20')) + suffix;
          push(t.start, t.raw, next, 'link', target);
        } else {
          const target = resolveTarget(index, t.raw, file, 'code', { byName: false });
          if (!target || !sameBase(t.raw, target)) continue;
          const bare = t.raw.slice(0, t.raw.length - suffix.length).replace(/\\/g, '/');
          const prefix = (bare.match(/^(\.\/|\/)/) || [''])[0];
          const rootStyle = path.posix.normalize(bare.slice(prefix.length)) === target;
          const dest = DOCS + '/' + movable.get(target);
          push(t.start, t.raw, (rootStyle ? prefix + dest : path.posix.relative(fileDir, dest)) + suffix, 'code', target);
        }
      }
      // 링크·백틱 밖(본문, 코드 펜스)의 프로젝트 기준 경로 전체. SiloRoot 문서는 경로가 문서 뿌리 기준이라 보지 않는다
      if (!inDocs) pathHits(toks);
    } else {
      pathHits([]);
    }
    edits.push(...found);
    if (inDocs) continue;
    // 파일 이름만 맞는 글자: 고치지 않고 보인다
    if (mentions.length < MAX_MENTIONS) {
      for (const b of bases) {
        const re = new RegExp(`(?<![${PATH_CHAR}])${b.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\p{L}\\p{N}_\\-])`, 'gu');
        for (const m of text.matchAll(re)) {
          if (found.some((e) => m.index >= e.start && m.index < e.end)) continue;
          if (mentions.length >= MAX_MENTIONS) break;
          mentions.push({ file, line: lineAt(text, m.index), name: b });
        }
      }
    }
    // 규칙 파일에서 옮긴 폴더를 말하는 줄
    if (RULE_FILE.test(baseOf(file)) && folders.length) {
      text.split(/\r?\n/).forEach((l, i) => {
        if (folders.some((d) => l.includes(d + '/') || l.includes('`' + d + '`'))) rules.push({ file, line: i + 1, text: l.trim().slice(0, 200) });
      });
    }
  }
  return { edits, mentions, rules };
}

// 찾은 자리를 뒤에서부터 바꾼다
function applySpans(text, spans) {
  let out = text;
  for (const s of [...spans].sort((a, b) => b.start - a.start)) out = out.slice(0, s.start) + s.to + out.slice(s.end);
  return out;
}

// ---------- 폴더 안내 ----------
// moving: 이번에 옮길 [{ from, to }]. 앞서 옮긴 것(state.moved)과 합쳐, 이번에 건드리는 폴더의 안내를 새로 쓴다. 맨 위 폴더는 안내를 남기지 않는다
function noticesOf(root, state, moving) {
  const all = new Map(Object.entries(state.moved).map(([from, m]) => [from, { to: m.to, at: m.at }]));
  for (const m of moving) all.set(m.from, { to: m.to, at: today() });
  const movingSet = new Set(moving.map((m) => m.from));
  const touched = [...new Set(moving.map((m) => dirOf(m.from)).filter(Boolean))].sort();
  return touched.map((folder) => {
    let names = [];
    try { names = fs.readdirSync(path.join(root, ...folder.split('/'))); } catch { /* 없음 */ }
    const readme = names.find((n) => /^readme\.(md|markdown)$/i.test(n));
    const file = folder + '/' + (readme || 'README.md');
    const rows = [...all].filter(([from]) => dirOf(from) === folder).sort(([a], [b]) => (a < b ? -1 : 1));
    const remaining = names.filter((n) => /\.(md|markdown)$/i.test(n) && n !== readme && !movingSet.has(folder + '/' + n) && !all.has(folder + '/' + n)).length;
    let mode;
    if (!readme || movingSet.has(file)) mode = 'create';
    else {
      // UTF-8이 아니거나 너무 큰 README는 읽고 다시 쓰면 내용을 잃는다. 건드리지 않고 알린다
      const cur = readText(root, file);
      mode = cur == null ? 'unreadable' : cur.includes(NOTICE_START) ? 'replace' : 'section';
    }
    return { folder, file, mode, rows: rows.map(([from, m]) => ({ name: baseOf(from), to: m.to, at: m.at })), remaining };
  });
}

function noticeBlock(n, heading) {
  const lines = [
    `${NOTICE_START}: SiloRoot가 만든 안내입니다. 문서를 다시 옮기면 이 표시 사이를 새로 씁니다 -->`,
    `${heading} SiloRoot로 옮긴 문서`,
    '',
    '이 폴더의 문서를 SiloRoot 작업 공간(`.siloroot/`)으로 옮겼습니다. 새 자리는 아래 표에 있습니다.',
    '',
    '| 원래 문서 | 옮긴 날 | 새 자리 |',
    '| --- | --- | --- |',
    ...n.rows.map((r) => {
      const dest = DOCS + '/' + r.to;
      return `| \`${r.name}\` | ${r.at} | [${dest}](${path.posix.relative(n.folder, dest).replace(/ /g, '%20')}) |`;
    }),
  ];
  if (n.remaining) lines.push('', '남은 문서는 이 폴더에 그대로 있습니다.');
  lines.push(NOTICE_END);
  return lines.join('\n');
}

// 안내를 쓴 글. text: 지금 파일 글(링크를 고친 뒤). create면 무시한다
function noticeText(n, text) {
  if (n.mode === 'create') return noticeBlock(n, '#') + '\n';
  const bom = text.startsWith('﻿') ? '﻿' : '';
  const body = bom ? text.slice(1) : text;
  const eol = body.includes('\r\n') ? '\r\n' : '\n';
  const block = noticeBlock(n, '##').replace(/\n/g, eol);
  if (n.mode === 'replace') {
    const s = body.indexOf(NOTICE_START);
    const e = body.indexOf(NOTICE_END, s);
    if (s >= 0 && e > s) return bom + body.slice(0, s) + block + body.slice(e + NOTICE_END.length);
  }
  // 머리말이 있으면 그 다음, 없으면 맨 위
  const fm = body.match(/^---\r?\n[\s\S]*?\r?\n---[ \t]*(\r?\n|$)/);
  const head = fm ? fm[0] : '';
  const rest = body.slice(head.length);
  return bom + head + block + eol + (/^\r?\n/.test(rest) ? '' : eol) + rest;
}

// ---------- 계획 ----------
function build(root, cfg) {
  const state = readImportState(root);
  const docs = docsOf(root, state);
  // 링크는 옮길 수 있는 문서(same, changed) 모두에 대해 찾는다. 적용할 때 실제로 옮기는 문서만 고른다
  const movable = new Map(docs.filter((d) => d.state === 'same' || d.state === 'changed').map((d) => [d.from, d.to]));
  const { edits, mentions, rules } = movable.size ? findEdits(root, movable) : { edits: [], mentions: [], rules: [] };
  const token = crypto.createHash('sha256').update(JSON.stringify({
    solo: !!cfg.solo,
    docs: docs.map((d) => [d.from, d.to, d.state]),
    edits: edits.map((e) => [e.file, e.start, e.from, e.to]),
  })).digest('hex').slice(0, 16);
  return { state, docs, edits, mentions, rules, token };
}

const sharedCount = (root) => {
  let n = 0;
  const walk = (dir) => { let es; try { es = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; } for (const e of es) e.isDirectory() ? walk(path.join(dir, e.name)) : n++; };
  walk(path.join(root, DOCS, 'shared'));
  return n;
};

const publicEdit = ({ file, line, kind, from, to, doc }) => ({ file, line, kind, from, to, doc });

// 팀에 들일 계획. 파일을 바꾸지 않는다
export function planAdopt(rootArg) {
  const root = path.resolve(rootArg);
  const cfg = loadConfig(root);
  if (!cfg || cfg.mode !== 'project') return { error: 'not-project' };
  const b = build(root, cfg);
  const moving = b.docs.filter((d) => d.action === 'move');
  const notices = noticesOf(root, b.state, moving).map(({ folder, file, mode, rows, remaining }) => ({ folder, file, mode, count: rows.length, remaining }));
  const imp = importableOf(root);
  return {
    solo: !!cfg.solo,
    shared: sharedCount(root),
    docs: b.docs,
    move: moving.length,
    conflicts: b.docs.filter((d) => d.state === 'changed').length,
    rootDocs: moving.filter((d) => !dirOf(d.from)).map((d) => d.from),
    notices,
    edits: b.edits.map(publicEdit),
    mentions: b.mentions,
    rules: b.rules,
    importable: imp && imp.count ? imp.count : 0,
    ...(cfg.solo && !canLeaveSolo(root) ? { blocked: 'subfolder-solo', message: SUBFOLDER_SOLO } : {}),
    token: b.token,
  };
}

// ---------- 적용 ----------
// 답: { token, files: { <원래 경로>: 'move' | 'skip' } }
export function applyAdopt(rootArg, answers = {}) {
  const root = path.resolve(rootArg);
  const cfg = loadConfig(root);
  if (!cfg || cfg.mode !== 'project') return { error: 'not-project' };
  const b = build(root, cfg);
  if (!answers || answers.token !== b.token) return { error: 'plan-changed', token: b.token };
  // 혼자 쓰기를 못 풀면 옮기지도 않는다. 혼자 쓰기인 채로 원본을 지우면 팀원에게서 문서가 사라진다
  if (cfg.solo && !canLeaveSolo(root)) return { error: 'subfolder-solo', message: SUBFOLDER_SOLO };
  const files = (answers && answers.files) || {};
  const bad = [];
  const pick = new Map(b.docs.map((d) => [d.from, d.action]));
  for (const [from, a] of Object.entries(files)) {
    const d = b.docs.find((x) => x.from === from);
    if (!d) bad.push({ from, why: '계획에 없는 문서' });
    else if (a !== 'move' && a !== 'skip') bad.push({ from, why: `move나 skip이 아님: ${a}` });
    else if (a === 'move' && d.state !== 'same' && d.state !== 'changed') bad.push({ from, why: d.state === 'gone' ? '원본이 없음' : '복사본이 없음' });
    else pick.set(from, a);
  }
  if (bad.length) return { error: 'bad-answers', bad };

  const moving = b.docs.filter((d) => pick.get(d.from) === 'move').map((d) => ({ from: d.from, to: d.to }));
  const movingSet = new Set(moving.map((m) => m.from));
  const edits = b.edits.filter((e) => movingSet.has(e.doc) && !movingSet.has(e.file));
  const byFile = new Map();
  for (const e of edits) { if (!byFile.has(e.file)) byFile.set(e.file, []); byFile.get(e.file).push(e); }
  const allNotices = noticesOf(root, b.state, moving);
  const notices = allNotices.filter((n) => n.mode !== 'unreadable');
  const unreadable = allNotices.filter((n) => n.mode === 'unreadable').map((n) => n.file);
  const solo = !!cfg.solo;
  if (!moving.length && !solo) return { moved: [], skipped: b.docs.map((d) => d.from), notices: [], edits: 0, files: 0, leftSolo: false, backup: null, rules: b.rules, mentions: b.mentions };

  // 백업: 파일 단위로만 담는다
  const backupFiles = new Set([...movingSet, ...byFile.keys()]);
  const creates = [];
  for (const n of notices) {
    if (fs.existsSync(path.join(root, ...n.file.split('/')))) backupFiles.add(n.file);
    else creates.push(n.file);
  }
  const exclude = solo ? gitExcludeFile(root) : null;
  if (solo) {
    for (const f of [DOCS + '/config.json', DOCS + '/CLAUDE.md']) if (fs.existsSync(path.join(root, f))) backupFiles.add(f);
    if (exclude && fs.existsSync(exclude)) backupFiles.add(relTo(root, exclude));
  }
  const backup = createBackup(root, { from: cfg.schema, to: cfg.schema, files: [...backupFiles], creates, kind: 'adopt' }).name;

  // 링크를 고친 글(지울 원본은 빼고)
  const texts = new Map();
  for (const [file, spans] of byFile) texts.set(file, applySpans(readText(root, file), spans));
  for (const m of moving) fs.rmSync(path.join(root, ...m.from.split('/')));
  for (const n of notices) {
    const cur = texts.has(n.file) ? texts.get(n.file) : n.mode === 'create' ? '' : readText(root, n.file) || '';
    texts.set(n.file, noticeText(n, cur));
  }
  for (const [file, text] of texts) {
    const full = path.join(root, ...file.split('/'));
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, text);
  }

  let refresh = null;
  if (solo) {
    leaveSolo(root);
    refresh = applyRefresh(root, loadConfig(root));
  }

  const state = readImportState(root);
  for (const m of moving) state.moved[m.from] = { to: m.to, at: today() };
  state.notices.push(...notices.map((n) => n.file));
  // 남긴 원본의 링크를 고쳤으면 가져올 때 해시를 지금 글로 바꾼다. 안 바꾸면 다음 계획이 팀원이 고친 것(changed)으로 본다
  // 이미 changed였던 것은 그대로 둔다(팀원이 고친 내용이 아직 복사본에 없다)
  for (const d of b.docs) {
    if (d.state === 'same' && !movingSet.has(d.from) && byFile.has(d.from) && state.copied[d.from]) state.copied[d.from].hash = hashOf(fs.readFileSync(path.join(root, ...d.from.split('/'))));
  }
  writeImportState(root, state);
  sealBackup(root, backup);
  return {
    moved: moving,
    skipped: b.docs.filter((d) => !movingSet.has(d.from)).map((d) => ({ from: d.from, state: d.state })),
    notices: notices.map((n) => ({ file: n.file, mode: n.mode, count: n.rows.length })),
    ...(unreadable.length ? { unreadable } : {}),
    edits: edits.length,
    files: byFile.size,
    leftSolo: solo,
    backup,
    rules: b.rules,
    mentions: b.mentions,
    ...(refresh && refresh.warnings.length ? { warnings: refresh.warnings } : {}),
  };
}

// 팀에 들이기 백업을 되돌린 뒤: 되살아난 원본을 moved에서, 지우거나 되돌린 안내를 notices에서 뺀다
export function forgetAdopted(rootArg, { restored = [], removed = [] } = {}) {
  const root = path.resolve(rootArg);
  const back = new Set(restored.concat(removed));
  const state = readImportState(root);
  const forgot = Object.keys(state.moved).filter((from) => back.has(from));
  for (const f of forgot) delete state.moved[f];
  const before = state.notices.length;
  state.notices = state.notices.filter((n) => !back.has(n));
  if (forgot.length || state.notices.length !== before) writeImportState(root, state);
  return forgot;
}
