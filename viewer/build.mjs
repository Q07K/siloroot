#!/usr/bin/env node
// SiloRoot 프로젝트 폴더의 마크다운을 읽어 읽기 전용 뷰어 HTML 한 장을 만든다.
// Node 표준 라이브러리만 쓴다. 결과물에는 비공개 문서 내용이 들어가므로 이름에 -private를 붙여 밖에 올리지 않는다.
//
// 실행: node viewer/build.mjs <프로젝트 폴더> [--seen]
// 폴더 이름은 .siloroot/config.json에서 읽고, 없으면 기본 이름(01-log, 02-study, 03-ideas, 04-feedback)을 쓴다.
// 결과: .siloroot/state/viewer-private.html (뷰어), .siloroot/state/snapshot-private.json (다음 실행 때 바뀐 줄을 찾기 위한 이전 상태)

import fs from 'node:fs';
import path from 'node:path';
import { scanDocuments, readDocument, mapFiles, parseFrontmatter, titleOf, digest as hash } from '../lib/documents.mjs';
import { renderPage } from './render.mjs';
import { watchRefs, saveIndex, webJSON } from './graph-index.mjs';
import { diffLines, compact } from './diff.mjs';
import { loadConfig, DEFAULT_DIRS } from '../lib/config.mjs';
import { AI_COMMENT_FILE, AI_COMMENT_HOUR } from '../lib/me-schedule.mjs';
import { timeScript } from '../lib/metrics.mjs';
import { tagsOf, workspaceRefs } from '../lib/document-check.mjs';
import { contextIndex } from '../lib/task-context.mjs';
import { readReviews, reviewStatus } from '../lib/review.mjs';
import { TYPE_LABEL } from '../lib/vocab.mjs';
import { placesOf, localPlace, groupOf, slotFolders } from '../lib/layout.mjs';
import { readUser, workspaceRoot } from '../lib/user.mjs';
import { extractLinks, kinds, webData } from './web-data.mjs';
import { makeIndex } from '../lib/links.mjs';
import { readTurn, turnNew } from '../lib/trail.mjs';

const args = process.argv.slice(2);
// 비교 기준(이전 상태)은 사용자가 "다 확인했어요"를 눌렀을 때(--seen)만 새로 잡는다.
// 그래야 AI가 점검하려고 실행해도 "최근 바뀐 것"이 지워지지 않는다. --keep-snapshot은 예전 이름이라 그냥 받아 둔다.
const KEEP_SNAPSHOT = !args.includes('--seen');
// --data-only: 뷰어 HTML 대신 데이터만 data-private.json에 쓴다. 서버가 그래프를 실시간으로 고칠 때 쓴다(serve.mjs의 /data).
const web = args.includes('--web') ? args[args.indexOf('--web') + 1] : null;
const DATA_ONLY = args.includes('--data-only');
// 폴더는 인자, VIEWER_ROOT 환경 변수, 지금 폴더 순으로 정한다.
const ROOT = path.resolve(args.find((a, i) => !a.startsWith('--') && args[i - 1] !== '--seen-path') || process.env.VIEWER_ROOT || process.cwd());
// 실행 시간을 사용 기록에 남긴다. 서버가 자주 부르는 --data-only, --seen, --seen-path는 따로 센다 (lib/metrics.mjs)
const VARIANT = ['--data-only', '--seen-path', '--seen'].find((f) => args.includes(f));
const timer = timeScript(ROOT, 'script', 'script:build' + (VARIANT ? ':' + VARIANT.slice(2) : ''));
const CFG = loadConfig(ROOT) || { docsRoot: ROOT, dirs: { ...DEFAULT_DIRS }, stateDir: path.join(ROOT, '.siloroot', 'state') };
// 문서를 찾고 경로를 셀 기준. 감싼 배치(wrapped)면 프로젝트의 .siloroot/, 예전 배치면 프로젝트 맨 위다.
const DOCS = CFG.docsRoot;
// 역할마다 문서 자리(lib/layout.mjs). 이 작업 공간에 없는 자리(홈에 있는 것 등)는 null이고, 그 객체는 빈 목록이다
const PLACES = placesOf(CFG);
const L = (role) => localPlace(PLACES[role]);
const V3_PROJECT = (CFG.schema ?? 0) >= 3 && CFG.mode !== 'home';
const STUDY = L('study'), LOG = L('log'), CAND = L('candidates');
// 확인할 것과 작업 일지: 모양 4는 자리표에 따로 있고, 모양 3까지는 작업 기록 폴더 안이다
const OPEN_Q = L('openQuestions') || (LOG ? LOG + '/open-questions.md' : null), WORKLOG = L('worklog');
const IDEAS = L('ideas') || L('personalIdeas');
const PROFILE_FILE = L('profile'), WRITING = L('writingGuide'), AI_COMMENT = L('aiComment');
const EDIT_LOG = path.join(CFG.stateDir, 'web-edits.jsonl');
const OUT_DIR = CFG.stateDir;
const OUT_HTML = path.join(OUT_DIR, web ? 'viewer-web-private.html' : 'viewer-private.html');
const SNAP = path.join(OUT_DIR, 'snapshot-private.json');
const { files, skipped } = await scanDocuments(CFG);
const originals = (await mapFiles(files, async file => {
  try { return await readDocument(file, { refs: !web }); }
  catch { skipped.push(file.path); }
})).filter(Boolean);
const LINK_INDEX = makeIndex(originals.map(d => d.path));
const { mdSet } = LINK_INDEX;

// ---------- 2. 링크 해석 ----------
// 다른 작업 공간을 가리키는 경로: home:study/a.md, <프로젝트 이름>:shared/issues/x.md (이름은 user.json)
// 이름 규칙은 lib/user.mjs의 WS_REF. C:/x.md는 걸리지 않고, https://...는 이름 https가 등록되지 않아 버려진다
const USER = readUser();
const wsRootOf = (name) => (name === 'home' ? USER.home : workspaceRoot(name));
// { name, rel, known } | null. known: 홈이거나 user.json에 있는 이름
// 모양 1·2 작업 공간은 다른 작업 공간 경로를 읽지 않는다
const wsRef = workspaceRefs(CFG, USER);

// ---------- 3. 문서 정보 ----------
const aliases = new Map();
const docs = originals.map(d => {
  const refs = web ? watchRefs(d, LINK_INDEX, wsRef) : null;
  const { links, exts, linkMap } = extractLinks(d.text, d.path, LINK_INDEX, wsRef, refs?.watch);
  if (refs) aliases.set(d.path, [...refs.aliases]);
  return Object.assign(d, { folder: groupOf(d.path, CFG), linkMap, _links: links, _exts: exts });
}).sort((a, b) => a.path.localeCompare(b.path));

const edges = [];
// 웹은 정렬된 문서 순번으로 바로 기록한다. 경로 쌍 객체는 오프라인 파일에서만 쓴다.
const ids = web && new Map(docs.map((d, i) => [d.path, i]));
let edgeCount = 0, codeCount = 0, propCount = 0;
function addEdge(d, to, kind) {
  if (web) d.arcs.push(ids.get(to) * kinds.length + kinds.indexOf(kind));
  else edges.push({ from: d.path, to, kind });
  edgeCount++;
  if (kind === 'code') codeCount++;
  if (kind === 'prop') propCount++;
}
// 다른 작업 공간으로 가는 연결은 edges와 따로 둔다. 문서 화면의 앞뒤 연결 목록에 섞이지 않게 한다. 그 작업 공간 문서는 읽지 않는다
const extEdges = [];
const externals = new Map();
function addExt(from, name, target, kind) {
  if (!externals.has(name)) {
    const r = wsRootOf(name);
    const c = r ? loadConfig(r) : null;
    externals.set(name, { id: '@' + name, name, label: name === 'home' ? '홈' : name, url: c ? 'http://127.0.0.1:' + c.port : null });
  }
  if (!extEdges.some((e) => e.from === from && e.target === target && e.kind === kind)) extEdges.push({ from, to: '@' + name, kind, target });
}
for (const d of docs) {
  if (web) d.arcs = [];
  const seen = new Set();
  for (const l of d._links) {
    const key = l.to + '|' + l.kind;
    if (seen.has(key)) continue;
    seen.add(key);
    addEdge(d, l.to, l.kind);
  }
  for (const x of d._exts) addExt(d.path, x.name, x.target, x.kind);
  d._links = d._exts = undefined;
}

// ---------- 3-1. 속성 점검과 related 연결 ----------
const context = contextIndex(CFG, docs, { index: LINK_INDEX, wsRef });
const { issues, related } = context;
const reviews = readReviews(CFG, 'workspace', 'edit');
const sharedReviews = V3_PROJECT ? readReviews(CFG, 'shared', 'edit') : new Map();
for (const d of docs) {
  const policy = context.policy({ target: d.path, action: 'edit' });
  const before = reviews.get(d.path) || sharedReviews.get(d.path);
  const review = before && reviewStatus(context, d.path, 'edit', before);
  const declared = context.declarationsByPath.get(d.path);
  d.context = { required: policy.required.map(r => r.path), dependentOn: [...declared.depends],
    unresolved: policy.unresolved.map(r => r.path), review: review?.status || 'unverified',
    changed: review?.changes.map(c => c.path) || [] };
  d.related = [];
  for (const ref of related.get(d.path)) {
    if (ref.name) addExt(d.path, ref.name, ref.target, 'prop');
    else {
      d.related.push(ref.to);
      if (ref.to !== d.path) addEdge(d, ref.to, 'prop');
    }
  }
  related.delete(d.path);
}

// 바깥 문서 제목과 본문: 가리킨 문서만 읽는다(그 작업 공간의 다른 문서는 읽지 않는다). 못 읽으면 null.
// 본문(extTexts)은 연결 그래프의 옆 패널이 상대 뷰어 없이 보이는 데 쓴다
const extTitles = {}, extTexts = {}, extFms = {};
for (const e of extEdges) {
  if (e.target in extTitles) continue;
  extTitles[e.target] = null; extTexts[e.target] = null; extFms[e.target] = null;
  const i = e.target.indexOf(':'), name = e.target.slice(0, i), rel = e.target.slice(i + 1).split('#')[0];
  const r = wsRootOf(name), c = r ? loadConfig(r) : null;
  if (!c || !/\.(md|markdown)$/i.test(rel)) continue;
  const full = path.resolve(c.docsRoot, rel);
  if (path.relative(c.docsRoot, full).startsWith('..')) continue;
  try {
    const text = fs.readFileSync(full, 'utf8').replace(/^﻿/, '').replace(/\r\n/g, '\n');
    const fm = parseFrontmatter(text);
    extTitles[e.target] = titleOf(text, rel, fm);
    extFms[e.target] = fm && Object.keys(fm).length ? fm : null;
    extTexts[e.target] = text;
  } catch { /* 없는 문서는 파일 이름으로 보인다 */ }
}

// ---------- 4. 객체 모으기 ----------
// 문서 안에 흩어진 질문, 주장, 아이디어를 종류별로 꺼낸다. 객체는 문서와 1:1이 아니다.
const get = (p) => docs.find((d) => d.path === p);
const cut = (s, n) => (s.length > n ? s.slice(0, n - 1) + '…' : s);

function parseQuestions(d) {
  if (!d) return [];
  const out = [];
  let section = '';
  for (const line of d.text.split('\n')) {
    const h = line.match(/^##\s+(.+)$/);
    if (h) { section = h[1].trim(); continue; }
    const m = line.match(/^- \[( |x|X)\]\s+(.*)$/);
    if (!m) continue;
    const body = m[2];
    const t = body.match(/^\*\*(.+?)\*\*:?\s*(.*)$/);
    out.push({
      title: t ? t[1] : cut(body, 60),
      detail: cut(t ? t[2] : body, 220),
      done: m[1] !== ' ',
      section,
      doc: d.path,
    });
  }
  return out;
}

function parseStudy() {
  if (!STUDY) return [];
  const readme = get(STUDY + '/README.md');
  const level = {};
  if (readme) {
    for (const m of readme.text.matchAll(/^\|\s*\[([^\]]+)\]\(([^)]+)\)\s*\|\s*([^|]*)\|\s*([^|]*)\|/gm)) {
      level[STUDY + '/' + m[2].trim()] = { first: m[3].trim(), level: m[4].trim() };
    }
  }
  return docs
    .filter((d) => d.path.startsWith(STUDY + '/') && !/README\.md$/i.test(d.path))
    .map((d) => {
      const row = level[d.path] || {};
      const fmStatus = d.fm && d.fm.status ? String(d.fm.status) : '';
      if (fmStatus && row.level && fmStatus !== row.level) issues.push({ doc: d.path, msg: 'status "' + fmStatus + '"와 ' + STUDY + '/README.md의 이해도 "' + row.level + '"가 다름' });
      return { title: d.title, doc: d.path, level: fmStatus || row.level || '', first: (d.fm && d.fm.created) || row.first || '' };
    });
}

// 마크다운 표를 읽는다. 각 행은 { section(바로 위 ## 제목), header(그 표의 첫 행), cells }.
function tableRows(text) {
  const out = [];
  let section = '';
  let header = null;
  for (const line of text.split('\n')) {
    const h = line.match(/^##\s+(.+)$/);
    if (h) { section = h[1].trim(); header = null; continue; }
    if (!line.trim().startsWith('|')) { header = null; continue; }
    if (/^\s*\|\s*:?-{2,}/.test(line)) continue;
    const cells = line.trim().replace(/^\|/, '').replace(/\|$/, '').split(/(?<!\\)\|/).map((c) => c.trim().replace(/\\\|/g, '|'));
    if (!header) { header = cells; continue; }
    out.push({ section, header, cells });
  }
  return out;
}
// "## 근거" 같은 절의 본문(다음 ## 전까지)
function sectionBody(text, name) {
  const m = text.match(new RegExp('^##\\s+' + name + '\\s*\\n([\\s\\S]*?)(?=^##\\s|(?![\\s\\S]))', 'm'));
  return m ? m[1].trim() : '';
}
const bullets = (s) => s.split('\n').filter((l) => /^-\s+/.test(l)).map((l) => l.replace(/^-\s+/, '').trim());

// "나" 화면: AI가 쓰는 사용자 정보(승인된 profile, trait 후보, 글쓰기 규칙). 점수나 평가는 만들지 않고 원본 문장과 근거만 모은다.
function parseMe() {
  const PROFILE = PROFILE_FILE;
  const fmStatus = (d) => (d.fm && d.fm.status ? String(d.fm.status) : '');
  const traitOf = (d) => {
    const row = tableRows(sectionBody(d.text, '제안하는 항목'))[0];
    return {
      doc: d.path, title: d.title.replace(/^사용자 정보 후보:\s*/, ''), status: fmStatus(d), created: (d.fm && d.fm.created) || '',
      group: row ? row.cells[0] : '', item: row ? row.cells[1] : '', content: row ? row.cells[2] || '' : '',
      evidence: bullets(sectionBody(d.text, '근거')), memo: bullets(sectionBody(d.text, '메모')),
    };
  };
  const traits = docs.filter((d) => d.path.startsWith(CAND + '/') && d.fm && d.fm.type === 'trait').map(traitOf);
  const byPath = Object.fromEntries(traits.map((t) => [t.doc, t]));

  const profileDoc = get(PROFILE);
  const approved = [];
  if (profileDoc) {
    for (const r of tableRows(profileDoc.text)) {
      if (r.header[0] !== '항목' || !r.cells[0]) continue;
      const src = (r.cells[2] || '').replace(/`/g, '').trim();
      const t = byPath[src];
      if (!t) issues.push({ doc: PROFILE, msg: '"' + r.cells[0] + '"의 근거 "' + src + '" 후보 파일을 찾지 못함' });
      else if (t.status !== '반영') issues.push({ doc: PROFILE, msg: '"' + r.cells[0] + '"의 근거 ' + src + '의 status가 "반영"이 아님 ("' + t.status + '")' });
      approved.push({ group: r.section, item: r.cells[0], content: r.cells[1] || '', source: src, approvedAt: r.cells[3] || '', evidence: t ? t.evidence : [] });
    }
  }
  const groups = profileDoc ? [...profileDoc.text.matchAll(/^##\s+(.+)$/gm)].map((m) => m[1].trim()) : [];

  const wg = WRITING && get(WRITING);
  const writing = { doc: WRITING, principles: [], banned: [] };
  if (wg) {
    for (const r of tableRows(wg.text)) {
      if (r.header[0] === '원칙') writing.principles.push({ name: r.cells[0], content: r.cells[1] || '', source: r.cells[2] || '' });
      else if (r.header[0] === '쓰지 않는 것') writing.banned.push({ name: r.cells[0], content: r.cells[1] || '', source: r.cells[2] || '' });
    }
  }

  const rejected = [
    ...traits.filter((t) => t.status === '거절').map((t) => ({ kind: '사용자 정보', doc: t.doc, title: t.title, content: t.content, evidence: t.evidence, memo: t.memo })),
    ...docs.filter((d) => d.path.startsWith(CAND + '/') && d.fm && d.fm.type === 'rule' && fmStatus(d) === '거절').map((d) => {
      const row = tableRows(sectionBody(d.text, '제안하는 규칙'))[0];
      return { kind: '글쓰기 규칙', doc: d.path, title: d.title.replace(/^규칙 후보:\s*/, ''), content: row ? row.cells[0] + ' → ' + (row.cells[1] || '') : '', evidence: bullets(sectionBody(d.text, '근거가 된 수정')), memo: bullets(sectionBody(d.text, '메모')) };
    }),
  ];

  return {
    profile: PROFILE, groups, approved,
    pending: traits.filter((t) => t.status === '제안' || t.status === '승인'),
    rejected, writing,
  };
}

const objects = {
  // "나"는 사용자 정보가 있는 작업 공간(모양 1·2, 홈)에만 있다. 모양 3 프로젝트는 홈 뷰어로 가는 링크를 보인다(data.home)
  me: PROFILE_FILE ? parseMe() : null,
  questions: OPEN_Q ? parseQuestions(get(OPEN_Q)) : [],
  claims: [],
  ideas: docs
    .filter((d) => IDEAS && d.path.startsWith(IDEAS + '/') && !/README\.md$/i.test(d.path) && !(d.fm && ['decision', 'design', 'roadmap'].includes(d.fm.type)))
    .map((d) => ({ title: d.title, doc: d.path, status: (d.fm && d.fm.status ? String(d.fm.status) : ((d.text.match(/^-\s*상태:\s*(.+)$/m) || [])[1] || '')).trim() })),
  study: parseStudy(),
  typed: docs.filter((d) => d.fm && d.fm.type).map((d) => ({ title: d.title, doc: d.path, type: String(d.fm.type), status: d.fm.status ? String(d.fm.status) : '' })),
  issues,
};

// ---------- 4-1. "나" 대시보드: 사용 방법 레이더 ----------
// 축 다섯 개를 폴더 기록으로 계산한다. 목표치를 바꾸려면 ME_TARGETS만 고친다.
const ME_TARGETS = { breadth: 6, taming: 10, steadyDays: 14, tamingDays: 30 };
const pad2 = (n) => String(n).padStart(2, '0');
const ymd = (dt) => dt.getFullYear() + '-' + pad2(dt.getMonth() + 1) + '-' + pad2(dt.getDate()); // 로컬 날짜
const daysBack = (n) => { const out = []; const t = new Date(); for (let i = 0; i < n; i++) { const d = new Date(t.getFullYear(), t.getMonth(), t.getDate() - i); out.push(ymd(d)); } return out; };
const pct = (x) => Math.max(0, Math.min(100, Math.round(x * 100)));

function buildRadar(o) {
  const today = ymd(new Date());
  const axes = [];

  // 공부 깊이
  const study = o.study;
  const pass = study.filter((s) => s.level === '통과').length, part = study.filter((s) => s.level === '부분').length;
  axes.push({
    key: 'depth', name: '공부 깊이', value: study.length ? pct((pass + 0.5 * part) / study.length) : 0,
    formula: '(통과 + 0.5 × 부분) ÷ 공부 노트 수 = (' + pass + ' + 0.5 × ' + part + ') ÷ ' + study.length,
    target: '모든 노트가 통과', note: '이해도는 노트의 status(검증 기록의 판정)에서 가져온다.',
    evidence: study.map((s) => ({ text: s.title + ' · ' + (s.level || '이해도 없음'), doc: s.doc })),
  });

  // 공부 넓이: 공부 노트 tags의 첫 낱말이 분야
  const fields = {};
  for (const s of study) { const f = tagsOf(get(s.doc))[0]; if (f) (fields[f] = fields[f] || []).push(s); }
  const fieldNames = Object.keys(fields).sort((a, b) => fields[b].length - fields[a].length || a.localeCompare(b));
  axes.push({
    key: 'breadth', name: '공부 넓이', value: pct(fieldNames.length / ME_TARGETS.breadth),
    formula: '서로 다른 분야 수 ÷ 목표 ' + ME_TARGETS.breadth + ' = ' + fieldNames.length + ' ÷ ' + ME_TARGETS.breadth,
    target: '분야 ' + ME_TARGETS.breadth + '개', note: '분야는 공부 노트 tags의 첫 낱말이다 (' + STUDY + '/README.md).',
    evidence: fieldNames.map((f) => ({ text: f + ' ' + fields[f].length + '개: ' + fields[f].map((s) => s.title).join(', ') })),
  });

  // 마무리
  const q = o.questions, qDone = q.filter((x) => x.done).length;
  const ideas = docs.filter((d) => d.path.startsWith(IDEAS + '/') && d.fm && d.fm.type === 'idea');
  const started = ideas.filter((d) => String(d.fm.status) !== '아이디어');
  const finished = started.filter((d) => ['완료', '접음'].includes(String(d.fm.status)));
  const qr = q.length ? qDone / q.length : 0, ir = started.length ? finished.length / started.length : 0;
  axes.push({
    key: 'finish', name: '마무리', value: pct((qr + ir) / 2),
    formula: '(끝낸 질문 비율 + 끝낸 아이디어 비율) ÷ 2 = (' + qDone + '/' + q.length + ' + ' + finished.length + '/' + started.length + ') ÷ 2',
    target: '둘 다 100%',
    note: '아이디어는 "아이디어" 상태를 빼고 완료, 접음을 끝낸 것으로 센다. 끝낸 질문을 [x]로 두지 않고 줄째 지우면 여기서 세지 못한다.',
    evidence: [{ text: '미해결 질문: 끝냄 ' + qDone + ' / 전체 ' + q.length, doc: OPEN_Q },
      ...started.map((d) => ({ text: d.title + ' · ' + d.fm.status, doc: d.path }))],
  });

  // 꾸준함: 작업 일지(모양 4는 worklog/의 날짜 문서, 그 전은 changelog의 날짜 제목)와 문서 created
  const window14 = daysBack(ME_TARGETS.steadyDays);
  const byDay = {};
  if (WORKLOG) for (const d of docs) {
    const m = d.path.startsWith(WORKLOG + '/') && d.path.slice(WORKLOG.length + 1).match(/^(\d{4}-\d{2}-\d{2})\.md$/);
    if (m) (byDay[m[1]] = byDay[m[1]] || new Set()).add('changelog');
  }
  const log = LOG ? get(LOG + '/changelog.md') : null;
  if (log) for (const m of log.text.matchAll(/^##\s+(\d{4}-\d{2}-\d{2})\s*$/gm)) (byDay[m[1]] = byDay[m[1]] || new Set()).add('changelog');
  for (const d of docs) { const c = d.fm && d.fm.created ? String(d.fm.created) : ''; if (c) (byDay[c] = byDay[c] || new Set()).add('새 문서'); }
  const active = window14.filter((day) => byDay[day]);
  const newDocs = (day) => docs.filter((d) => d.fm && String(d.fm.created) === day).length;
  axes.push({
    key: 'steady', name: '꾸준함', value: pct(active.length / ME_TARGETS.steadyDays),
    formula: '최근 ' + ME_TARGETS.steadyDays + '일 중 기록이 있는 날 ÷ ' + ME_TARGETS.steadyDays + ' = ' + active.length + ' ÷ ' + ME_TARGETS.steadyDays,
    target: ME_TARGETS.steadyDays + '일 모두', note: '기록은 작업 일지(날짜별 문서나 changelog의 날짜 제목)와 문서의 created다. 기간은 ' + window14[window14.length - 1] + '부터 ' + today + '까지.',
    evidence: active.map((day) => ({ text: day + ': ' + [byDay[day].has('changelog') ? '작업 일지' : '', newDocs(day) ? '새 문서 ' + newDocs(day) + '개' : ''].filter(Boolean).join(', ') })),
  });

  // AI 길들이기
  const window30 = new Set(daysBack(ME_TARGETS.tamingDays));
  const fb = docs.filter((d) => d.path.startsWith(CAND + '/') && d.fm && window30.has(String(d.fm.created || '')) && (
    (['rule', 'trait'].includes(d.fm.type) && ['반영', '거절'].includes(String(d.fm.status))) || (d.fm.type === 'feedback' && String(d.fm.status) === '완료')));
  const kind = { rule: '글쓰기 규칙', trait: '사용자 정보', feedback: '댓글' };
  axes.push({
    key: 'taming', name: 'AI 길들이기', value: pct(fb.length / ME_TARGETS.taming),
    formula: '최근 ' + ME_TARGETS.tamingDays + '일에 결정한 후보(반영, 거절)와 완료한 댓글 ÷ 목표 ' + ME_TARGETS.taming + ' = ' + fb.length + ' ÷ ' + ME_TARGETS.taming,
    target: ME_TARGETS.tamingDays + '일에 ' + ME_TARGETS.taming + '건', note: '결정한 날이 따로 적혀 있지 않아 후보와 댓글의 created로 기간을 본다.',
    evidence: fb.map((d) => ({ text: kind[d.fm.type] + ' · ' + d.fm.status + ' · ' + d.title.replace(/^(규칙 후보|사용자 정보 후보):\s*/, ''), doc: d.path })),
  });

  return { today, targets: ME_TARGETS, axes };
}

// 축별 추이: 하루 한 줄. 같은 날 다시 만들면 그날 줄을 바꾼다.
function meHistory(radar) {
  const f = path.join(OUT_DIR, 'me-history.jsonl');
  let rows = [];
  try { rows = fs.readFileSync(f, 'utf8').split('\n').filter(Boolean).map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter((r) => r && r.date && r.v); } catch { rows = []; }
  const v = Object.fromEntries(radar.axes.map((a) => [a.key, a.value]));
  rows = rows.filter((r) => r.date !== radar.today).concat([{ date: radar.today, v }]).sort((a, b) => a.date.localeCompare(b.date));
  fs.mkdirSync(OUT_DIR, { recursive: true });
  fs.writeFileSync(f, rows.map((r) => JSON.stringify(r)).join('\n') + '\n');
  return rows;
}

if (objects.me) {
  objects.me.radar = buildRadar(objects);
  objects.me.history = meHistory(objects.me.radar);
// AI 코멘트와 갱신 시각(매일 hour시 이후 첫 세션에서 훅이 알린다. lib/me-schedule.mjs)
  objects.me.comment = { doc: AI_COMMENT, hour: AI_COMMENT_HOUR, mtime: get(AI_COMMENT) ? get(AI_COMMENT).mtime : 0 };
}

// ---------- 5. 지난번과 비교 ----------
let prev = null;
try { prev = JSON.parse(fs.readFileSync(SNAP, 'utf8')); } catch { prev = null; }
// --seen-path <문서>: 그 문서 하나만 "확인함"으로 비교 기준을 새로 잡는다 (뷰어의 개별 확인 버튼)
const SEEN_PATH = args.includes('--seen-path') ? args[args.indexOf('--seen-path') + 1] : null;
if (SEEN_PATH && prev) {
  const cur = docs.find((d) => d.path === SEEN_PATH);
  if (cur) prev.files[SEEN_PATH] = { hash: hash(cur.text), text: cur.text };
  else delete prev.files[SEEN_PATH];
  fs.writeFileSync(SNAP, JSON.stringify(prev));
}

const changes = { first: !prev, added: [], modified: [], removed: [] };
if (prev) {
  for (const d of docs) {
    const old = prev.files[d.path];
    if (!old) { changes.added.push(d.path); continue; }
    if (old.hash === d.hash) continue;
    const ops = diffLines(old.text.split('\n'), d.text.split('\n'));
    changes.modified.push({
      path: d.path,
      plus: ops ? ops.filter((o) => o[0] === '+').length : 0,
      minus: ops ? ops.filter((o) => o[0] === '-').length : 0,
      diff: ops ? compact(ops) : null,
    });
  }
  for (const p of Object.keys(prev.files)) if (!mdSet.has(p)) changes.removed.push(p);
}

// ---------- 5-1. 이번 메시지에 새로 생긴 점과 선 ----------
// 연결 그래프가 다음 메시지까지 표시한다(viewer/template.html의 D.turn). 점과 선 이름은 그래프와 같게 짓는다:
// 점은 문서 경로, 바깥 문서는 '@' + 대상. 선은 두 끝을 정렬해 '|'로 잇는다. 필터와 상관없이 원래 데이터로 견준다
const turnKey = (a, b) => [a, b].sort().join('|');
const turnIds = new Set(docs.map((d) => d.path));
for (const e of extEdges) turnIds.add('@' + e.target);
const turnKeys = new Set();
// 큰 작업 공간의 서버는 원문 경로 쌍 전체를 별도 프로세스에 복사하지 않는다.
const cacheLinks = args.includes('--graph-json') && !args.includes('--persist-graph') && edgeCount + extEdges.length < 250000;
if (cacheLinks || readTurn(CFG)) {
  if (web) {
    for (const d of docs) for (const c of d.arcs) turnKeys.add(turnKey(d.path, docs[Math.floor(c / kinds.length)].path));
  } else for (const e of edges) turnKeys.add(turnKey(e.from, e.to));
  for (const e of extEdges) turnKeys.add(turnKey(e.from, '@' + e.target));
}
const turn = turnNew(CFG, turnIds, turnKeys);

// ---------- 6. 쓰기 ----------
const builtAt = Date.now();
// 웹에서 고친 기록 (serve.mjs가 쓴다). 최근 50건만 싣는다.
let edits = [];
try {
  edits = fs.readFileSync(EDIT_LOG, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)).reverse().slice(0, 50);
} catch { edits = []; }
// 홈 뷰어 주소: 모양 3 프로젝트의 "나" 자리에 링크로 보인다. 홈 설정을 못 읽으면 url은 null
const homeCfg = V3_PROJECT && USER.home ? loadConfig(USER.home) : null;
const homeLink = V3_PROJECT ? { label: '홈', url: homeCfg ? 'http://127.0.0.1:' + homeCfg.port : null } : null;
// 모양 4 자리 폴더(lib/layout.mjs slotFolders): 그래프가 문서가 없는 자리도 빈 클러스터로 그린다. README.md는 세지 않는다
const slots = slotFolders(CFG).filter((f) => fs.existsSync(path.join(DOCS, ...f.split('/'))))
  .map((f) => ({ folder: f, count: docs.filter((d) => d.path.startsWith(f + '/') && !/(^|\/)README\.md$/i.test(d.path)).length }));

const data = {
  slots, skipped,
  builtAt, prevBuiltAt: prev ? prev.builtAt : null, root: path.basename(ROOT), docs, edges, objects, changes, edits, turn,
  mode: CFG.mode || 'project', schema: CFG.schema ?? null, home: homeLink, externals: [...externals.values()], extEdges, extTitles, extTexts, extFms, typeLabel: TYPE_LABEL,
};
const output = web ? webData(data, web, edgeCount) : data;
const json = web ? webJSON(output) : JSON.stringify(output).replace(/</g, '\\u003c');
fs.mkdirSync(OUT_DIR, { recursive: true });
if (DATA_ONLY) fs.writeFileSync(path.join(OUT_DIR, web ? 'data-web-private.json' : 'data-private.json'), json);
else fs.writeFileSync(OUT_HTML, renderPage(data, json));
if (!KEEP_SNAPSHOT || !prev) {
  const snapFiles = {};
  for (const d of docs) snapFiles[d.path] = { hash: d.hash, text: d.text };
  fs.writeFileSync(SNAP, JSON.stringify({ builtAt, files: snapFiles }));
}

if (web && args.includes('--persist-graph')) {
  const stamps = new Map(files.map(f => [f.path, f.stamp]));
  saveIndex(CFG, { data: output, stamps: docs.map(d => stamps.get(d.path)), aliases: docs.map(d => aliases.get(d.path)) }, json);
}

timer.set({ docs: docs.length });
// 서버에서 새 메시지마다 같은 파일을 모두 읽지 않도록 직전 빌드의 점과 선을 전달한다.
if (args.includes('--persist-graph')) {
  // 서버는 새 메시지가 시작될 때만 저장한 숫자 선에서 경로 쌍을 만든다.
  process.stdout.write('{}');
} else if (args.includes('--graph-json')) {
  const nodes = [...turnIds];
  const graph = cacheLinks && JSON.stringify({ nodes, links: [...turnKeys] });
  process.stdout.write(graph && Buffer.byteLength(graph) < 30 * 1024 * 1024 ? graph : JSON.stringify({ nodes }));
} else {
const changed = changes.added.length + changes.modified.length + changes.removed.length;
console.log(`문서 ${docs.length}개, 연결 ${edgeCount}개 (경로 글자 ${codeCount}개, related ${propCount}개)`);
console.log(`객체: 질문 ${objects.questions.length}, 주장 ${objects.claims.length}, 아이디어 ${objects.ideas.length}, 공부 노트 ${objects.study.length}, 속성 분류 ${objects.typed.length}`);
console.log(changes.first ? '처음 생성이라 비교 기준이 없습니다.' : `지난 생성 뒤 바뀐 문서 ${changed}개`);
console.log(`속성 점검: 경고 ${issues.length}개`);
for (const x of issues) console.log(`  - ${x.doc}: ${x.msg}`);
console.log(DATA_ONLY ? '데이터: ' + path.join(OUT_DIR, 'data-private.json') : '뷰어: ' + OUT_HTML);
}
