#!/usr/bin/env node
// SiloRoot 뷰어를 이 PC 안에서만 열어 보는 작은 서버. 127.0.0.1에만 붙는다.
// - 기존 연결 색인을 먼저 표시하고 파일 변경을 대조한다. 이전 상태는 그대로 두어서 "최근 바뀐 것"이 쌓인다.
// - 화면의 "다 확인했어요"를 누르면 지금 상태를 이전 상태로 저장한다.
// - 화면에서 댓글(피드백)을 남기고, 문서를 고치고, 규칙 후보를 승인할 수 있다. 쓰는 곳은 아래 safePath가 정한다.
// 실행: node viewer/serve.mjs <프로젝트 폴더>  →  http://127.0.0.1:<설정의 port>
// GET /health 는 { siloroot: true, root, viewers, version, pid } 를 돌려준다. 훅이 이 포트가 내 폴더의 서버인지,
// 뷰어 화면이 이미 열려 있는지(viewers: /events에 붙은 화면 수), 플러그인보다 옛 버전 서버인지(version, pid) 확인할 때 쓴다.
// 화면을 찍으려고 띄운 headless 브라우저는 사람이 보는 화면이 아니므로 viewers에 세지 않는다.
// GET /trail 은 읽는 문서 흔적({ session, items, turn }, lib/trail.mjs)을 돌려준다. 흔적이 바뀌면 /events로 event: trail 알림도 보낸다.
// turn은 마지막 새 메시지 시각이다. 바뀌면 그 자리에서 빌드해 새 점과 새 선의 기준을 잡는다.

import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { scanDocuments, readDocument } from '../lib/documents.mjs';
import { loadIndex, syncIndex, graphTurn, preparePatch, commitPatch, changedPaths } from './graph-index.mjs';
import { sendCachedPage } from './render.mjs';
import { summarize } from './diff.mjs';
import { inspectWorkspace } from '../lib/task-context.mjs';
import { workBrief } from '../lib/work-brief.mjs';
import { nativeAvailable } from '../lib/native.mjs';
import { loadConfig, pluginVersion, DEFAULT_DIRS } from '../lib/config.mjs';
import { placesOf, localPlace } from '../lib/layout.mjs';
import { trailDir, latestTrail, readTurn, safeSession, turnNew } from '../lib/trail.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const VERSION = (() => { try { return pluginVersion(); } catch { return null; } })();
const argOf = (name) => { const i = process.argv.indexOf(name); return i > 0 ? process.argv[i + 1] : undefined; };
const posArg = process.argv.slice(2).find((a, i, all) => !a.startsWith('--') && !(i > 0 && all[i - 1].startsWith('--')));
if (argOf('--root') || posArg) process.env.VIEWER_ROOT = argOf('--root') || posArg;
if (argOf('--port')) process.env.PORT = argOf('--port');
const ROOT = fs.realpathSync.native(process.env.VIEWER_ROOT || process.cwd());
const CFG = loadConfig(ROOT) || { port: 4180, docsRoot: ROOT, dirs: { ...DEFAULT_DIRS }, stateDir: path.join(ROOT, '.siloroot', 'state') };
// ROOT는 프로젝트 폴더(빌드 인자, /health). 문서를 읽고 쓰는 기준은 DOCS다. 감싼 배치면 프로젝트의 .siloroot/.
const DOCS = CFG.docsRoot;
const HTML = path.join(CFG.stateDir, 'viewer-web-private.html');
const EDIT_LOG = path.join(CFG.stateDir, 'web-edits.jsonl');
// 뷰어 댓글 자리(lib/layout.mjs). 모양 3 프로젝트는 private/feedback
// 서버가 켜져 있는 동안 /siloroot:migrate가 모양을 바꿀 수 있어 쓸 때마다 설정을 다시 읽는다(옛 폴더를 되살리지 않게)
const fbRel = () => localPlace(placesOf(loadConfig(ROOT) || CFG).feedback);
const inDocs = (full) => full.startsWith(DOCS + path.sep) && !(full + path.sep).startsWith(CFG.stateDir + path.sep);
const PORT = Number(argOf('--port') || (loadConfig(ROOT) ? CFG.port : process.env.PORT) || 4180);
const STATUS = {
  feedback: ['대기', '진행 중', '완료', '안 함'],
  rule: ['제안', '승인', '거절', '반영'],
};
const KINDS = ['표현', '내용', '구조', '기타'];

let graphIndex, generation, lastPatch, pendingSync, syncTimer;
function currentIndex(page) {
  const record = loadIndex(CFG, page);
  return record && (!generation || record.data.generation === generation) ? record : null;
}

function buildWeb(dataOnly = false) {
  const id = crypto.randomUUID();
  build(['--keep-snapshot', '--web', id, '--persist-graph', ...(dataOnly ? ['--data-only'] : [])]);
  generation = id;

}
function build(extra) {
  graphIndex = null;
  // 작은 파일이 많은 최초 색인에서 디스크 대기를 겹친다. 서버와 사용자 지정 풀은 건드리지 않는다.
  const env = { ...process.env, VIEWER_ROOT: ROOT };
  if (extra.includes('--persist-graph')) env.UV_THREADPOOL_SIZE ??= '12';
  const output = execFileSync(process.execPath, [path.join(here, 'build.mjs'), ROOT, ...extra, '--graph-json'], {
    cwd: ROOT, stdio: ['ignore', 'pipe', 'ignore'], encoding: 'utf8', maxBuffer: 32 * 1024 * 1024,
    windowsHide: true, env,
  });
  try { graphIndex = JSON.parse(output); } catch { /* 큰 그래프는 새 메시지에서 다시 빌드한다 */ }
}
const today = () => { const d = new Date(), p = (n) => String(n).padStart(2, '0'); return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()); };
const norm = (t) => t.replace(/^﻿/, '').replace(/\r\n/g, '\n');
const sha = (t) => crypto.createHash('sha256').update(t).digest('hex');

// 웹에서 쓸 수 있는 파일: 폴더 안의 .md, 원본 자료와 설정, 생성물은 제외
function safePath(rel) {
  if (typeof rel !== 'string' || !rel || rel.length > 400) return null;
  const clean = path.posix.normalize(rel.replace(/\\/g, '/'));
  if (clean.startsWith('..') || clean.startsWith('/') || !/\.md$/i.test(clean)) return null;
  if (clean.split('/').some((seg) => seg.startsWith('.') || seg.startsWith('_'))) return null;
  const full = path.resolve(DOCS, clean);
  if (!inDocs(full)) return null;
  return { rel: clean, full };
}

// 문서에 넣은 그림만 내준다: 폴더 안의 그림 파일, 원본 자료와 설정 폴더는 제외
const IMAGE_TYPES = { '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp' };
function safeImage(rel) {
  if (typeof rel !== 'string' || !rel || rel.length > 400) return null;
  const clean = path.posix.normalize(rel.replace(/\\/g, '/'));
  const type = IMAGE_TYPES[path.posix.extname(clean).toLowerCase()];
  if (!type || clean.startsWith('..') || clean.startsWith('/')) return null;
  if (clean.split('/').some((seg) => seg.startsWith('.') || seg.startsWith('_'))) return null;
  const full = path.resolve(DOCS, clean);
  if (!inDocs(full) || !fs.existsSync(full)) return null;
  return { full, type };
}

// 문서가 바뀌면 열려 있는 화면에 알린다 (Server-Sent Events). 여러 번 연달아 저장해도 한 번에 묶어 보낸다.
// 연결 그래프는 알림을 받으면 /data로 최신 데이터를 받아 점과 선만 고친다.
const clients = new Set();
let pending = new Set(), timer = null;
let revision = 0, watching = false;
function onChange(rel) {
  if (!rel) { revision++; return; }
  const p = rel.split(path.sep).join('/');
  if (p.split('/').some((seg) => seg.startsWith('.') || seg.startsWith('_') || seg === 'node_modules')) return;
  if (!inDocs(path.join(DOCS, rel))) return; // 뷰어 생성물(state)은 알리지 않는다
  revision++; // 폴더 이름 변경도 미리 시작한 대조를 무효화한다.
  if (!/\.(md|markdown|svg|png|jpe?g|gif|webp)$/i.test(p)) return;
  graphIndex = null;
  lastPatch = null;
  pending.add(p);
  clearTimeout(timer);
  timer = setTimeout(() => {
    const msg = 'data: ' + JSON.stringify({ paths: [...pending] }) + '\n\n';
    pending = new Set();
    for (const res of clients) res.write(msg);
  }, 400);
}
try {
  const watcher = fs.watch(DOCS, { recursive: true }, (_e, f) => onChange(f));
  watching = true;
  watcher.on('error', () => { watching = false; revision++; });
  watcher.on('close', () => { watching = false; });
} catch (e) { console.error('파일 감시를 시작하지 못했습니다:', e.message); }

// 브라우저가 화면을 만드는 동안 지문을 비교한다. 같은 색인의 동시 요청은 한 번만 읽는다.
let checking;
function startCheck(record) {
  if (checking && checking.revision === revision && checking.stamp === record.stamp &&
      checking.key === record.key && checking.generation === record.data.generation) return checking;
  const task = { revision, stamp: record.stamp, key: record.key, generation: record.data.generation };
  checking = task;
  task.result = new Promise(resolve => setImmediate(resolve))
    .then(() => changedPaths(CFG, record)).catch(() => null)
    .finally(() => { if (checking === task) checking = null; });
  return task;
}

// 읽는 문서 흔적(.siloroot/state/trail/)이 바뀌면 가장 최근 세션의 흔적을 이름 단 알림(event: trail)으로 보낸다.
// 훅이 연달아 붙여도 150ms 모아 한 번 보낸다. 흔적 파일이 생기기 전에 연 화면도 받도록 폴더를 먼저 만든다.
// 새 메시지 표(trail/turn.json)가 바뀌었으면 알리기 전에 빌드해, 새 점과 새 선의 기준을 Claude가 고치기 전 모습으로 잡는다.
// 붙은 화면이 없으면 빌드하지 않는다(메시지마다 빌드하지 않게). 그때는 화면을 연 뒤 첫 빌드가 기준을 잡는다(lib/trail.mjs turnNew).
let trailTimer = null, turnAt = (readTurn(CFG) || {}).at ?? null;
const trailNow = (selected = null) => {
  const sessions = [];
  const trail = latestTrail(CFG, selected, sessions);
  return { ...trail, turn: turnAt, ...(sessions.length && { sessions }) };
};
function onTrail() {
  clearTimeout(trailTimer);
  trailTimer = setTimeout(() => {
    const at = (readTurn(CFG) || {}).at ?? null;
    if (at !== turnAt) {
      turnAt = at;
      if (clients.size) try {
        if (graphIndex?.links) turnNew(CFG, graphIndex.nodes, graphIndex.links);
        else {
          const record = currentIndex();
          if (record) graphTurn(CFG, record.data);
          else build(['--keep-snapshot', '--data-only', '--web', generation || 'turn']);
        }
      } catch (e) { console.error('새 메시지 기준을 잡지 못했습니다:', e.message); }
    }
    const msg = 'event: trail\ndata: ' + JSON.stringify(trailNow()) + '\n\n';
    for (const res of clients) res.write(msg);
  }, 150);
}
try {
  fs.mkdirSync(trailDir(CFG), { recursive: true });
  fs.watch(trailDir(CFG), onTrail);
} catch (e) { console.error('흔적 감시를 시작하지 못했습니다:', e.message); }
setInterval(() => { for (const res of clients) res.write(': keep-alive\n\n'); }, 25000);

// 다른 사이트가 이 서버로 요청을 보내지 못하게: 같은 주소에서 온 JSON 요청만 받는다
function trusted(req) {
  const origin = req.headers.origin || '';
  const okOrigin = origin === `http://127.0.0.1:${PORT}` || origin === `http://localhost:${PORT}`;
  const okType = (req.headers['content-type'] || '').startsWith('application/json');
  return okOrigin && okType;
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0; const chunks = [];
    req.on('data', (c) => { size += c.length; if (size > 2 * 1024 * 1024) { reject(new Error('too large')); req.destroy(); } else chunks.push(c); });
    req.on('end', () => { try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}')); } catch (e) { reject(e); } });
    req.on('error', reject);
  });
}

function send(res, code, obj) {
  res.writeHead(code, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
  res.end(JSON.stringify(obj));
}

function setStatus(text, status, note) {
  let out = text.replace(/^(---\n[\s\S]*?^)status:.*$/m, `$1status: ${status}`);
  if (note) {
    const line = `- ${today()} ${status}: ${note.replace(/\s+/g, ' ').trim()}`;
    out = /^## 메모\s*$/m.test(out) ? out.replace(/(^## 메모\s*\n)/m, `$1${line}\n`) : out.replace(/\s*$/, '\n\n## 메모\n\n' + line + '\n');
  }
  return out;
}

function nextFeedbackPath() {
  const rel = fbRel();
  const dir = path.join(DOCS, rel);
  fs.mkdirSync(dir, { recursive: true });
  const day = today();
  const used = fs.readdirSync(dir).filter((f) => f.startsWith(day + '-')).length;
  for (let n = used + 1; ; n++) {
    const name = `${day}-${String(n).padStart(3, '0')}.md`;
    if (!fs.existsSync(path.join(dir, name))) return { rel: rel + '/' + name, full: path.join(dir, name) };
  }
}

import { sharedSearch } from '../lib/search-service.mjs';

async function api(req, res) {
  if (!trusted(req)) return send(res, 403, { error: '이 화면에서 보낸 요청만 받습니다.' });
  const body = await readBody(req);

  if (req.url === '/api/work') {
    if (!nativeAvailable() || CFG.mode!=='project' || CFG.schema<3)
      return send(res,409,{error:'Rust 엔진이 연결된 프로젝트에서 사용할 수 있습니다.'});
    if (!body || typeof body.target!=='string' || body.target.length>1024 ||
        Object.keys(body).some(k=>!['target','feature','memory'].includes(k)) ||
        (body.memory!==undefined && typeof body.memory!=='boolean') ||
        (body.feature!==undefined && typeof body.feature!=='string'))
      return send(res,400,{error:'대상 파일과 기능 ID를 확인하세요.'});
    try {
      const result=await workBrief(CFG,{...body,hops:2,sharedOnly:!body.memory});
      return send(res,200,result);
    } catch(e) {
      return send(res,e instanceof RangeError?400:409,{error:e instanceof RangeError?
        '프로젝트 안의 코드 파일 경로를 입력하세요.':'승인 기준과 작업 공간을 확인하세요.'});
    }
  }

  if (req.url === '/api/graph-sync') {
    if (body.generation !== generation) return send(res, 409, { reload: true });
    const record = (pendingSync?.data.generation === generation && syncIndex(CFG, pendingSync)) || currentIndex();
    pendingSync = null;
    if (!record) return send(res, 409, { reload: true });
    const task = record.check;
    let paths = task && await task.result;
    // 사전 대조 중 변경됐거나 감시가 끊겼으면 요청 시점의 실제 파일로 다시 확인한다.
    if (!task || !watching || task.revision !== revision || !paths) paths = await changedPaths(CFG, record);
    if (!paths || paths.length > 32 || body.generation !== generation) return send(res, 409, { reload: true });
    return send(res, 200, { paths });
  }
  if (req.url === '/api/document' || req.url === '/api/graph-delta') {
    const patch = req.url === '/api/graph-delta';
    const paths = patch ? body.paths : [body.path];
    if (!Array.isArray(paths) || !paths.length || paths.length > 32 ||
        paths.some(p => typeof p !== 'string' || !p || p.length > 2048 || !/\.(md|markdown)$/i.test(p))) {
      return send(res, 400, { error: '문서 경로를 확인하세요.' });
    }
    if (!patch) {
      const { files } = await scanDocuments(CFG, { exactPath: body.path });
      if (files.length !== 1 || files[0].path !== body.path) return send(res, 404, { reload: true });
      return send(res, 200, await readDocument(files[0]));
    }
    // 같은 변경을 받은 다른 탭도 직전 패치를 쓸 수 있다.
    if (clients.size > 1 && lastPatch && generation === lastPatch.delta.next && body.generation === lastPatch.delta.generation &&
        paths.length === lastPatch.paths.length && paths.every(p => lastPatch.paths.includes(p)))
      return send(res, 200, lastPatch.delta);
    const record = currentIndex();
    if (record && generation === body.generation) {
      const update = await preparePatch(CFG, record, paths);
      if (update && generation === body.generation && commitPatch(CFG, record, update)) {
        lastPatch = { paths, delta: update.delta };
        generation = update.delta.next;
        graphIndex = null;
        return send(res, 200, update.delta);
      }
    }
    return send(res, 409, { reload: true });
  }
  if (req.url === '/api/search') {
    const { query, folder, types, statuses, tags, offset, match, rank } = body;
    if (typeof query !== 'string' || query.length > 512 || typeof folder !== 'string' ||
        folder.length > 512 || folder.split('/').some(p => p && (/^[._]/.test(p) || p === 'node_modules')) ||
        ![types, statuses, tags].every(v => Array.isArray(v) && v.length <= 1 &&
          v.every(s => typeof s === 'string' && s.length < 256)) ||
        !Number.isSafeInteger(offset) || offset < 0 || !['auto','all','phrase'].includes(match) ||
        !['field','bm25'].includes(rank)) return send(res, 400, { error: '검색 조건을 확인하세요.' });
    const area = CFG.schema >= 3 && CFG.mode !== 'home' && ['shared','private'].includes(folder);
    const { result } = await sharedSearch(CFG, { query, folder: area ? '' : folder,
      scope: area ? folder : 'workspace', types, statuses, tags, offset, match, rank, limit: 30 },
      { resident: true });
    return send(res, 200, result);
  }
  if (req.url === '/api/feedback') {
    const target = safePath(body.target);
    const text = String(body.body || '').trim();
    if (!target || !fs.existsSync(target.full)) return send(res, 400, { error: '대상 문서를 찾지 못했습니다.' });
    if (!text) return send(res, 400, { error: '댓글을 적어 주세요.' });
    const quote = String(body.quote || '').trim().slice(0, 600);
    const out = nextFeedbackPath();
    const md = [
      '---', 'type: feedback', 'status: 대기', `created: ${today()}`, `related: [${target.rel}]`, '---', '',
      `# 피드백: ${target.rel}`, '',
      ...(quote ? ['## 고른 부분', '', ...quote.split('\n').map((l) => '> ' + l), ''] : []),
      '## 댓글', '', text, '',
      '## 처리', '', '(AI가 처리하면 무엇을 왜 어떻게 바꿨는지 여기에 적는다)', '',
    ].join('\n');
    fs.writeFileSync(out.full, md);
    return send(res, 200, { ok: true, path: out.rel });
  }

  if (req.url === '/api/status') {
    const p = safePath(body.path);
    if (!p || !p.rel.startsWith(fbRel() + '/') || !fs.existsSync(p.full)) return send(res, 400, { error: '피드백 파일만 상태를 바꿀 수 있습니다.' });
    const text = norm(fs.readFileSync(p.full, 'utf8'));
    const type = (text.match(/^type:\s*(\S+)/m) || [])[1];
    if (!STATUS[type] || !STATUS[type].includes(body.status)) return send(res, 400, { error: '쓸 수 없는 상태입니다.' });
    fs.writeFileSync(p.full, setStatus(text, body.status, body.note ? String(body.note).slice(0, 500) : ''));
    return send(res, 200, { ok: true });
  }

  if (req.url === '/api/check') {
    const p = safePath(body.path);
    if (!p || typeof body.text !== 'string') return send(res, 400, { error: '점검할 문서를 확인하세요.' });
    const { index, skipped } = await inspectWorkspace(CFG, { draft: { path: p.rel, text: norm(body.text) } });
    if (!index.byPath.has(p.rel)) return send(res, 400, { error: '점검할 문서를 읽을 수 없습니다.' });
    const { required, unresolved } = index.policy({ target: p.rel, action: 'edit' });
    return send(res, 200, { issues: index.issuesFor(p.rel, 'edit'), skipped: skipped.length,
      required: required.map(r => r.title), unresolved: unresolved.map(r => r.path) });
  }
  if (req.url === '/api/save') {
    const p = safePath(body.path);
    if (!p || !fs.existsSync(p.full)) return send(res, 400, { error: '고칠 수 없는 문서입니다.' });
    if (typeof body.text !== 'string') return send(res, 400, { error: '내용이 없습니다.' });
    const raw = fs.readFileSync(p.full, 'utf8');
    const before = norm(raw);
    if (body.hash && body.hash !== sha(before)) return send(res, 409, { error: '그 사이 이 문서가 바뀌었습니다. 새로 고친 뒤 다시 고쳐 주세요.' });
    const after = norm(body.text);
    if (after === before) return send(res, 200, { ok: true, unchanged: true });
    const crlf = raw.includes('\r\n'), bom = raw.startsWith('﻿');
    fs.writeFileSync(p.full, (bom ? '﻿' : '') + (crlf ? after.replace(/\n/g, '\r\n') : after));
    const s = summarize(before, after);
    const entry = {
      id: 'e-' + new Date().toISOString().replace(/[-:TZ.]/g, '').slice(0, 14) + '-' + crypto.randomBytes(2).toString('hex'),
      at: new Date().toISOString(),
      path: p.rel,
      kind: KINDS.includes(body.kind) ? body.kind : '기타',
      reason: String(body.reason || '').trim().slice(0, 500),
      plus: s.plus, minus: s.minus, diff: s.diff,
    };
    fs.mkdirSync(path.dirname(EDIT_LOG), { recursive: true });
    fs.appendFileSync(EDIT_LOG, JSON.stringify(entry) + '\n');
    return send(res, 200, { ok: true, id: entry.id });
  }

  if (req.url === '/api/seen') {
    if (body.path === undefined) { build(['--seen']); return send(res, 200, { ok: true }); }
    // 문서 하나만 확인: 지운 문서도 받으므로 파일이 있는지는 보지 않고 경로 모양만 확인한다
    const p = safePath(body.path);
    if (!p) return send(res, 400, { error: '확인할 수 없는 경로입니다.' });
    build(['--seen-path', p.rel]);
    return send(res, 200, { ok: true });
  }
  return send(res, 404, { error: '없는 요청입니다.' });
}

// 다른 도메인 이름을 127.0.0.1로 돌려 문서를 읽어 가지 못하게(DNS 리바인딩): 이 주소로 온 요청만 받는다
const HOSTS = new Set([`127.0.0.1:${PORT}`, `localhost:${PORT}`]);

http.createServer(async (req, res) => {
  try {
    if (!HOSTS.has(String(req.headers.host || '').toLowerCase())) { res.writeHead(403); res.end(); return; }
    if (req.method === 'POST' && req.url.startsWith('/api/')) return await api(req, res);
    if (req.method === 'GET' && req.url === '/fonts/PretendardVariable.woff2') {
      const font = fs.readFileSync(path.join(here, 'fonts', 'PretendardVariable.woff2'));
      res.writeHead(200, { 'content-type': 'font/woff2', 'cache-control': 'private, max-age=86400' });
      res.end(font); return;
    }
    if (req.method === 'GET' && req.url.startsWith('/file?')) {
      const img = safeImage(new URL(req.url, 'http://x').searchParams.get('path'));
      if (!img) { res.writeHead(404); res.end(); return; }
      res.writeHead(200, { 'content-type': img.type, 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', 'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'" });
      res.end(fs.readFileSync(img.full)); return;
    }
    // 연결 그래프가 새로 고침 없이 새 문서를 넣고 뺄 때 쓰는 최신 데이터. 비교 기준은 건드리지 않는다.
    if (req.method === 'GET' && req.url === '/data?web') {
      buildWeb(true);
      res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
      res.end(fs.readFileSync(path.join(CFG.stateDir, 'data-web-private.json'))); return;
    }
    if (req.method === 'GET' && req.url === '/data') {
      build(['--keep-snapshot', '--data-only']);
      res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
      res.end(fs.readFileSync(path.join(CFG.stateDir, 'data-private.json'))); return;
    }
    if (req.method === 'GET' && req.url === '/events') {
      res.writeHead(200, { 'content-type': 'text/event-stream; charset=utf-8', 'cache-control': 'no-store', connection: 'keep-alive' });
      res.write(': connected\n\n');
      res.headless = /Headless/i.test(req.headers['user-agent'] || '');
      clients.add(res);
      req.on('close', () => clients.delete(res));
      return;
    }
    if (req.method === 'GET' && (req.url === '/trail' || req.url.startsWith('/trail?'))) {
      const selected = new URL(req.url, 'http://localhost').searchParams.get('session');
      if (selected !== null && !safeSession(selected)) return send(res, 400, { error: '잘못된 세션' });
      res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
      res.end(JSON.stringify(trailNow(selected))); return;
    }
    if (req.method === 'GET' && req.url === '/health') {
      const viewers = [...clients].filter((c) => !c.headless).length;
      return send(res, 200, { siloroot: true, root: ROOT, viewers, version: VERSION, pid: process.pid });
    }
    if (req.method === 'GET' && (req.url === '/' || req.url.startsWith('/?'))) {
      const page = {};
      const cached = new URL(req.url, 'http://localhost').searchParams.has('fresh') ? null : currentIndex(page);
      if (cached) {
        const { data } = cached;
        generation = data.generation;
        pendingSync = page.sync;
        clearTimeout(syncTimer);
        syncTimer = setTimeout(() => { pendingSync = null; }, 15000).unref();
        if ((data.turn?.at ?? null) !== (readTurn(CFG)?.at ?? null)) data.turn = graphTurn(CFG, data);
        res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'x-siloroot-graph': 'cached' });
        sendCachedPage(res, data, page.docs);
        if (watching) pendingSync.check = startCheck(pendingSync);
        return;
      }
      buildWeb();
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
      res.end(fs.readFileSync(HTML)); return;
    }
    res.writeHead(404); res.end();
  } catch (e) {
    if (!res.headersSent) send(res, 500, { error: '처리하지 못했습니다: ' + e.message });
  }
}).listen(PORT, '127.0.0.1', () => console.log('SiloRoot 뷰어: http://127.0.0.1:' + PORT + ' (폴더: ' + ROOT + ')'));
