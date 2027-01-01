// 읽는 문서 흔적: AI가 한 번 답하는 동안 읽고 고친 문서를 순서대로 남기고 읽는다.
// 훅(scripts/trail.mjs)이 .siloroot/state/trail/<세션 id>.jsonl에 한 줄씩 붙이고,
// 뷰어 서버(viewer/serve.mjs)가 가장 최근에 바뀐 세션 파일을 연결 그래프로 보낸다.
// read/edit는 경로와 선택적인 출처·행·에이전트를, search는 최근 후보 경로만 담는다.
import fs from 'node:fs';
import path from 'node:path';
import { readUser } from './user.mjs';
import { host,nativeAvailable } from './native.mjs';
import os from 'node:os';
import {digest} from './documents.mjs';
import {ancestors,comparePath,relative} from './workspace-policy.mjs';
import {readLocal} from './guard-checks.mjs';
import { safeSession, trailDir } from './prompt-guard.mjs';
export { safeSession, trailDir };

const KEEP_MS = 7 * 24 * 3600 * 1000;
const READ_TOOLS = new Set(['Read']);
const EDIT_TOOLS = new Set(['Edit', 'Write', 'MultiEdit', 'NotebookEdit']);


// 새 메시지 표: 사용자가 메시지를 보낼 때마다(resetTrail) { session, at }으로 바뀐다. 세션 흔적 파일이 없어도 쓴다.
// 뷰어 서버가 이것이 바뀐 것을 보고 그 자리에서 빌드해 "이번 메시지에 새로 생긴 점과 선"의 기준을 잡는다(viewer/build.mjs).
// 흔적 폴더 안에 두어 서버의 흔적 감시가 함께 받는다. 이름이 .jsonl이 아니라 latestTrail과 지우기에서 빠진다.
const turnFile = (cfg) => path.join(trailDir(cfg), 'turn.json');
export function readTurn(cfg) {
  try {
    const t = JSON.parse(fs.readFileSync(turnFile(cfg), 'utf8'));
    return t && typeof t.at === 'number' ? t : null;
  } catch { return null; }
}

// 이번 메시지에 새로 생긴 점과 선. ids는 지금 점(문서 경로, 바깥 문서는 '@' + 대상), keys는 지금 선(두 끝을 정렬해 '|'로 이은 것)이다.
// 새 메시지 표가 바뀐 뒤 처음 불리면 지금 것을 기준(state/turn-base.json)으로 잡는다. 그 뒤로는 기준에 없는 것을 돌려준다.
// 표가 없으면(옛 훅, 흔적을 쓰지 않는 곳) null. 기준 파일을 못 쓰면 이번 것만 기준으로 삼아 아무것도 새로 치지 않는다.
export function turnNew(cfg, ids, keys) {
  const turn = readTurn(cfg);
  if (!turn) return null;
  const file = path.join(cfg.stateDir, 'turn-base.json');
  let base = null;
  try { base = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { base = null; }
  if (!base || base.at !== turn.at || !Array.isArray(base.nodes) || !Array.isArray(base.links)) {
    base = { at: turn.at, nodes: [...ids], links: [...keys] };
    try { fs.mkdirSync(cfg.stateDir, { recursive: true }); fs.writeFileSync(file, JSON.stringify(base)); } catch { /* 다음 빌드가 다시 잡는다 */ }
  }
  const bn = new Set(base.nodes), bl = new Set(base.links);
  return { at: turn.at, nodes: [...ids].filter((x) => !bn.has(x)), links: [...keys].filter((x) => !bl.has(x)) };
}

// 절대 경로나 프로젝트 맨 위 기준 경로를 문서 위치 기준 '/' 경로로 바꾼다. 문서가 아니면 null.
// 뷰어의 파일 감시(viewer/serve.mjs onChange)와 같이 '.'이나 '_'로 시작하는 폴더, node_modules, 상태 폴더는 뺀다.
// 모양 3 프로젝트는 홈 문서도 'home:<홈 기준 경로>'로 남긴다. 뷰어가 그 문서의 바깥 점에 잇는다.
export function toDocPath(cfg, file) {
  if (typeof file !== 'string' || !file) return null;
  const abs = path.resolve(cfg.root, file);
  const local = docRel(cfg.docsRoot, abs, cfg.layout === 'wrapped');
  if (local || (cfg.schema ?? 0) < 3 || cfg.mode === 'home') return local;
  const home = readUser().home;
  const inHome = home ? docRel(home, abs, false) : null;
  return inHome ? 'home:' + inHome : null;
}

function docRel(root, abs, skipState) {
  const rel = path.relative(root, abs);
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) return null;
  const segs = rel.split(path.sep).join('/').split('/');
  if (!/\.md$/i.test(segs[segs.length - 1])) return null;
  if (skipState && segs[0] === 'state') return null;
  if (segs.some((s) => s.startsWith('.') || s.startsWith('_') || s === 'node_modules')) return null;
  return segs.join('/');
}

// MSYS(Git Bash) 꼴 '/c/Users/…'를 'C:/Users/…'로.
const fromMsys = (p) => (process.platform === 'win32' ? p.replace(/^\/([A-Za-z])\//, (_, d) => `${d.toUpperCase()}:/`) : p);

function isFile(p) {
  try { return fs.statSync(p).isFile(); } catch { return false; }
}

// Bash 명령 문자열에서 실제로 있는 문서 경로를 처음 나온 순서로 찾는다.
// 덩어리마다 cwd, 프로젝트 맨 위, 문서 위치 순서로 붙여 보아 처음 맞는 것을 쓴다.
export function docPathsInCommand(cfg, command, cwd) {
  if (typeof command !== 'string') return [];
  const out = [];
  // 검색 CLI가 성공한 뒤 직접 남긴다. 조회 인자와 실패한 열기를 읽음으로 세지 않는다.
  command = command.replace(/(?:^|[;&|\n])[^;&|\n]*?\bscripts[\\/](?:search|context)\.mjs\b[^;&|\n]*/gi, '');
  // 따옴표 안은 공백이 있어도 한 덩어리로 본다.
  const tokens = [...command.matchAll(/"([^"]*)"|'([^']*)'|([^\s"'`;&|()<>]+)/g)]
    .map((m) => m[1] ?? m[2] ?? m[3])
    .filter((t) => /\.md$/i.test(t));
  const bases = [cwd, cfg.root, cfg.docsRoot].filter((b) => typeof b === 'string' && b);
  for (const raw of tokens) {
    const tok = fromMsys(raw);
    // 실제로 있는 첫 파일에서 멈춘다. 그 파일이 문서가 아니면(예: 프로젝트 맨 위의 CLAUDE.md) 문서 위치의 같은 이름 파일로 넘어가지 않는다
    for (const base of path.isAbsolute(tok) ? [cfg.root] : bases) {
      const abs = path.resolve(base, tok);
      if (!isFile(abs)) continue;
      const doc = toDocPath(cfg, abs);
      if (doc && !out.includes(doc)) out.push(doc);
      break;
    }
  }
  return out;
}

// Codex는 패치 전체를 command에 넣는다. 추가와 삭제 경로는 디스크에 없을 수도 있다.
export function patchFiles(patch, cwd) {
  if (typeof patch !== 'string' || !patch.trimStart().startsWith('*** Begin Patch')) return [];
  const headers = patch.matchAll(/^\*\*\* (?:Add File|Update File|Delete File|Move to): (.+)$/gm);
  return [...new Set(Array.from(headers, m => path.resolve(cwd, fromMsys(m[1].trim()))))];
}

function docPathsInPatch(cfg, patch, cwd) {
  const base = typeof cwd === 'string' && cwd ? cwd : cfg.root;
  return [...new Set(patchFiles(patch, base).map(file => toDocPath(cfg, file)).filter(Boolean))];
}

// 훅 입력 하나를 흔적 줄로 바꾼다.
export function entriesFromHook(cfg, input) {
  if (!input || typeof input !== 'object') return [];
  const tool = input.tool_name;
  const ti = input.tool_input || {};
  let list = [];
  if (READ_TOOLS.has(tool) || EDIT_TOOLS.has(tool)) {
    const doc = toDocPath(cfg, ti.file_path || ti.notebook_path);
    if (doc) list = [{ kind: READ_TOOLS.has(tool) ? 'read' : 'edit', path: doc }];
  } else if (tool === 'Bash') {
    list = docPathsInCommand(cfg, ti.command, input.cwd).map((p) => ({ kind: 'read', path: p }));
  } else if (tool === 'apply_patch') {
    list = docPathsInPatch(cfg, ti.command, input.cwd).map((p) => ({ kind: 'edit', path: p }));
  }
  if (input.agent_id) list = list.map((e) => ({ ...e, agent: String(input.agent_id) }));
  return list;
}


const fileFor = (cfg, session) => path.join(trailDir(cfg), `${session}.jsonl`);

// 한 호출의 줄들을 쓰기 한 번으로 붙인다. 여러 훅이 함께 붙여도 줄이 섞이지 않게 한다.
export function receiptScope(cfg) {
  const top=ancestors(cfg.root)[0]??cfg;
  let dir=cfg.root,branch='';
  for (;;) {
    const git=path.join(dir,'.git');
    const st=fs.lstatSync(git,{throwIfNoEntry:false});
    if (st) {
      const actual=st.isFile()?path.resolve(dir,fs.readFileSync(git,'utf8').trim().replace(/^gitdir:\s*/,'')):git;
      try {branch=fs.readFileSync(path.join(actual,'HEAD'),'utf8').trim();} catch {branch='unknown';}
      break;
    }
    if(dir===path.dirname(dir)) break;
    dir=path.dirname(dir);
  }
  const scope=digest(JSON.stringify([os.userInfo().homedir,comparePath(top.root),branch]));
  const token=(workspace,p,hash)=>{
    const local=p.startsWith('@')?p:'@workspace/'+digest(comparePath(relative(top.root,workspace.root))).slice(0,16)+'/'+p;
    return digest(JSON.stringify([scope,local,hash]));
  };
  return {top,token};
}

export function appendTrail(cfg, session, entries, now = Date.now()) {
  if (!entries.length) return true;
  fs.mkdirSync(trailDir(cfg), { recursive: true });
  let scope;
  const text = entries.map(e=>{
    if(e.kind==='read' && (e.source==='policy'||/^shared\/(decisions|conventions|design)\//.test(e.path))) {
      try {
        let hash=e.hash;
        if(!hash && !e.path.startsWith('@') && !e.path.includes('..') && !e.path.includes('\\')) {
          const body=readLocal(cfg.docsRoot,e.path);
          if(body!==null) hash=digest(body);
        }
        if(hash) {
          scope??=receiptScope(cfg);
          e={...e,hash,proof:scope.token(cfg,e.path,hash)};
        }
      } catch { /* 확인 불가한 흔적은 편집 근거가 될 수 없다. */ }
    }
    return JSON.stringify({ts:now,...e})+'\n';
  }).join('');
  fs.appendFileSync(fileFor(cfg, session), text);
}

// 검색어와 본문은 저장하지 않는다. 훅과 같은 세션으로 보내되 쓰기 실패는 검색을 막지 않는다.
export function ensureStateDirectory(dir) {
  if (!fs.existsSync(dir)) {
    try { fs.mkdirSync(dir); }
    catch (error) { if (error.code !== 'EEXIST') throw error; }
  }
  // 다른 세션이 먼저 만들었더라도 링크나 파일은 허용하지 않는다.
  if (!fs.lstatSync(dir).isDirectory()) throw Error('상태 폴더를 확인하세요.');
}

export function recordLookup(cfg, entries) {
  if (!entries.length) return;
  try {
    const session = safeSession(process.env.CODEX_THREAD_ID) || safeSession(process.env.CLAUDE_SESSION_ID) ||
      'search-cli';
    for (const dir of [path.dirname(cfg.stateDir), cfg.stateDir, trailDir(cfg)]) {
      ensureStateDirectory(dir);
    }
    const file = fileFor(cfg, session);
    const existing = fs.lstatSync(file, { throwIfNoEntry: false });
    if (existing && !existing.isFile()) return false;
    appendTrail(cfg, session, entries);
    return true;
  } catch { return false; }
}

// 새 메시지 표(turn.json)를 바꾸고, 그 세션 흔적을 비우고(파일이 없으면 만들지 않는다), 7일 넘게 안 바뀐 다른 세션 파일을 지운다.
export function resetTrail(cfg, session, now = Date.now()) {
  const dir = trailDir(cfg);
  try {
    if (!safeSession(session)) return false;
    for (const part of [path.dirname(cfg.stateDir), cfg.stateDir, dir]) {
      ensureStateDirectory(part);
    }
    const marker = fs.lstatSync(turnFile(cfg), { throwIfNoEntry: false });
    if (marker && !marker.isFile()) return false;
    const file = fileFor(cfg, session);
    const existing = fs.lstatSync(file, { throwIfNoEntry: false });
    if (existing && !existing.isFile()) return false;
    if (existing) fs.truncateSync(file, 0);
    fs.writeFileSync(turnFile(cfg), JSON.stringify({ session, at: now }));
  } catch { return false; }
  let names;
  try { names = fs.readdirSync(dir); } catch { return true; }
  for (const name of names) {
    if (name === session + '.jsonl') continue;
    if (!name.endsWith('.jsonl') && !/^prompt-[a-f0-9]{64}\.done(?:\.retry)?$/.test(name) &&
        !/^delivered-[a-f0-9]{64}\.json$/.test(name)) continue;
    const file = path.join(dir, name);
    try {
      if (now - fs.lstatSync(file).mtimeMs > KEEP_MS) fs.unlinkSync(file);
    } catch { /* 다른 훅이 먼저 지웠으면 그만 */ }
  }
  return true;
}

export function readTrail(file, detail) {
  let text;
  try { text = fs.readFileSync(file, 'utf8'); } catch { return []; }
  if(nativeAvailable() && Buffer.byteLength(text)<4*1024*1024) {
    const {items,matches}=host('trail',{text});
    if(detail && matches) detail.matches=matches;
    return items;
  }
  const items = [];
  for (const line of text.split('\n')) {
    if (!line.trim()) continue;
    try {
      const e = JSON.parse(line);
      if (detail && e?.kind === 'search' && Array.isArray(e.paths)) {
        detail.matches = e.paths.filter(p => typeof p === 'string').slice(0, 5);
      }
      if (e && typeof e.path === 'string' && (e.kind === 'read' || e.kind === 'edit')) items.push(e);
    } catch { /* 반쯤 쓰인 줄이나 깨진 줄은 건너뛴다 */ }
  }
  return items;
}

// 목록에 실제로 있는 일반 파일만 조회한다. 요청값으로 경로를 조합하지 않는다.
export function latestTrail(cfg, selected = null, sessions = null) {
  const dir = trailDir(cfg);
  const files = [];
  try {
    if (!fs.lstatSync(dir).isDirectory()) return { session: null, items: [] };
    for (const name of fs.readdirSync(dir)) {
      if (!name.endsWith('.jsonl')) continue;
      const id = safeSession(name.slice(0, -6));
      if (!id) continue;
      try {
        const file = path.join(dir, name), stat = fs.lstatSync(file);
        if (stat.isFile()) files.push({ id, file, m: stat.mtimeMs });
      } catch { /* 갱신 중 정리된 파일 */ }
    }
  } catch { return { session: null, items: [] }; }
  files.sort((a, b) => b.m - a.m);
  if (sessions) for (const entry of files) sessions.push(entry.id);
  const best = selected ? files.find(f => f.id === selected) : files[0];
  const turn = readTurn(cfg);
  if (!best || (!selected && turn && best.m < turn.at && best.id !== turn.session)) {
    return { session: null, items: [] };
  }
  const result = { session: best.id };
  result.items = readTrail(best.file, result);
  return result;
}
