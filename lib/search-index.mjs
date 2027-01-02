// 영역별 색인. 파일 검사는 요청마다 수행하거나, 감시 중인 프로세스에서 변경한 경로만 수행한다.
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { deflateRawSync, inflateRawSync } from 'node:zlib';
import { digest, readDocument, scanDocuments, mapFiles } from './documents.mjs';
import { createSearch } from './search.mjs';
import { sharedDocument } from './share-check.mjs';

const FORMAT = 8;
const DAY = 86400000;
const SPLIT = 2048;
const suffix = '-private.json';
const engine = createSearch();
const areaNames = ['root','shared','private'];

export function cacheDirectory(cfg) {
  try {
    for (const dir of [path.dirname(cfg.stateDir), cfg.stateDir]) {
      if (!fs.existsSync(dir)) fs.mkdirSync(dir);
      if (!fs.lstatSync(dir).isDirectory()) return null;
    }
    return cfg.stateDir;
  } catch { return null; }
}

function load(file) {
  try {
    if (!fs.lstatSync(file).isFile()) return null;
    const data = fs.readFileSync(file), payload = data.subarray(64);
    if (digest(payload) !== data.toString('latin1', 0, 64)) return null;
    const parsed = JSON.parse(payload);
    if ((parsed.format>>>0)!==parsed.format || !Number.isFinite(parsed.checked)) return null;
    const now = Date.now();
    const valid = engine.cache.valid(parsed.format,parsed.checked,now,Array.isArray(parsed.rows) && Array.isArray(parsed.index));
    if (!(valid ?? (parsed.format===FORMAT && parsed.checked>0 && parsed.checked<=now &&
        now-parsed.checked<DAY && Array.isArray(parsed.rows) && Array.isArray(parsed.index)))) return null;
    return { ...parsed, index: new Map(parsed.index) };
  } catch { return null; }
}

function save(file, rows, index, checked) {
  const temp = file + '.' + randomUUID() + '.tmp';
  try {
    const data = JSON.stringify({ format: FORMAT, checked, rows, index: [...index] });
    fs.writeFileSync(temp, digest(data) + data, { mode: 0o600, flag: 'wx' });
    fs.renameSync(temp, file);
    return true;
  } catch {
    try { fs.unlinkSync(temp); } catch { /* 쓰기 권한이 없는 경우도 원문으로 검색한다. */ }
    return false;
  }
}

function bucket(rel) {
  // 경로순 순번을 쓰면 맨 앞에 문서를 넣을 때 모든 조각이 바뀐다.
  let h = 2166136261;
  for (let i = 0; i < rel.length; i++) h = Math.imul(h ^ rel.charCodeAt(i), 16777619);
  return (h >>> 24).toString(16).padStart(2, '0');
}

function areaOf(cfg, rel) {
  return cfg.mode !== 'home' && cfg.schema >= 3 ? /^(shared|private)\//.exec(rel)?.[1] || 'root' : 'root';
}
function cacheKey(code) {
  const area = areaNames[code>>>9], shard = code & 511;
  return shard ? area+'-'+(shard-1).toString(16).padStart(2,'0') : area;
}
function layout(cfg,split,files) {
  const mask = areaNames.reduce((bits,area,i)=>split.has(area)?bits|(1<<i):bits,0);
  return engine.cache.layout(files,cfg.mode!=='home' && cfg.schema>=3,mask);
}
function keyOf(cfg, split, rel) {
  if (split.size) {
    const single=layout(cfg,split,[{path:rel}]);
    if (single) return cacheKey(single[1]);
  }
  const area = areaOf(cfg, rel);
  return split.has(area) ? area + '-' + bucket(rel) : area;
}
const statsFor = scanned => ({ scanned, indexed: 0, read: 0, saved: 0, candidates: 0 });

const rowProto = {
  get text() {
    // 여러 줄의 키에서 빈 줄도 자리 표시자로 바뀌면 공유본 바이트 수가 늘어날 수 있다.
    return inflateRawSync(Buffer.from(this.packed, 'base64'), { maxOutputLength: (this.redacted ? 18 : 2) * 1024 * 1024 }).toString('utf8');
  }
};

// 일반 조회와 공유 전용 조회가 색인 조각을 재사용한다. 가림이 필요한 문서만
// 범위 전환 때 다시 읽어 원문과 공유용 발췌가 서로 섞이지 않게 한다.
async function readForSearch(file,scope) {
  const doc = await readDocument(file);
  if (!doc.path.startsWith('shared/')) return doc;
  const safe = sharedDocument(doc);
  if (safe === doc) return doc;
  return scope === 'shared' ? safe : {...doc,redacted:false};
}

function legacyPlan(old, files, scope, index) {
  const previous = new Map(old?.rows.map(r => [r.path, r]));
  const rows = [], pending = [], live = new Set();
  let next = 0;
  for (const f of files) {
    const row = previous.get(f.path);
    if (row && row.stamp === f.stamp && (row.redacted === undefined || row.redacted === (scope === 'shared'))) {
      rows.push(row);
      live.add(row.id);
      next = Math.max(next, row.id + 1);
    } else pending.push(f);
  }
  const dirty = !old || live.size !== previous.size || pending.length > 0;
  if (live.size !== previous.size) engine.prune(index, live);
  // 거듭 편집한 조각만 번호를 다시 붙인다. 게시 목록은 오름차순이다.
  if (next > 4 * rows.length + 1024) {
    const ids = new Map();
    rows.sort((a,b) => a.id - b.id);
    rows.forEach((r,i) => { ids.set(r.id, i); r.id = i; });
    for (const [key, list] of index) index.set(key, list.map(id => ids.get(id)));
    next = rows.length;
  }
  return { rows, pending, next, dirty };
}

function reuseRows(old, files, scope, index) {
  if (!old) return { rows:[], pending:files, next:0, dirty:true };
  const plan=engine.cachePlan(old.rows,files,scope==='shared');
  if (plan===null) return legacyPlan(old,files,scope,index);
  if (!plan) {
    index.clear();
    return { rows:[], pending:files, next:0, dirty:true };
  }
  const [next,compact]=plan, rows=[], pending=[], live=new Map();
  for(let i=0;i<files.length;i++) {
    const pos=plan[2+i*2];
    if(!pos) { pending.push(files[i]); continue; }
    const row=old.rows[pos-1], id=plan[3+i*2];
    live.set(row.id,id);
    row.id=id;
    rows.push(row);
  }
  if(rows.length!==old.rows.length) engine.prune(index,live);
  if(compact) {
    rows.sort((a,b)=>a.id-b.id);
    for(const [key,ids] of index) index.set(key,ids.map(id=>live.get(id)));
  }
  return {rows,pending,next,dirty:!!compact || rows.length!==old.rows.length || !!pending.length};
}

async function updateGroup(file, files, refresh, skipped, stats, scope) {
  const old = refresh ? null : load(file);
  const index = old?.index || new Map();
  const plan = reuseRows(old, files, scope, index);
  const { rows, pending, dirty } = plan;
  let next = plan.next;
  // 한 번에 전체 원문을 메모리에 펼치지 않는다.
  for (let at = 0; at < pending.length; at += 128) {
    const batch = pending.slice(at, at + 128);
    const docs = await mapFiles(batch, async f => {
      stats.read++;
      try { return await readForSearch(f,scope); } catch { skipped.push(f.path); }
    });
    for (const [i, doc] of docs.entries()) {
      if (!doc) continue;
      const id = next++;
      engine.indexDocument(index, id, doc);
      const packed = deflateRawSync(doc.text, { level: 1 }).toString('base64');
      const { type, status, tags, policy_id, supersedes, audience, effective_from, effective_until } = doc.fm;
      const ruleKey = engine.rules.ruleType(type) ? digest(engine.rules.ruleKey(doc)) : undefined;
      rows.push({ id, stamp: batch[i].stamp, path: doc.path, hash: doc.hash, title: doc.title,
        refs: doc.refs, fm: { type, status, tags, policy_id, supersedes, audience, effective_from, effective_until },
        redacted:doc.redacted, ruleKey, packed });
      stats.indexed++;
    }
  }
  if (dirty && save(file, rows, index, old?.checked ?? Date.now())) stats.saved++;
  const byId = [];
  for (const r of rows) byId[r.id] = Object.setPrototypeOf(r, rowProto);
  for (const [key, list] of index) if (list.length >= 64) index.set(key, Uint32Array.from(list));
  return { rows, byId, index };
}

function snapshot(cfg, split, groups, skipped, scope) {
  const docs = [], dictionaries = [];
  for (const { rows } of groups.values()) for (const doc of rows) {
    docs.push(doc);
    if (/^(?:(?:shared|private)\/)?conventions\/glossary\.md$/i.test(doc.path)) dictionaries.push(doc);
  }
  const info = engine.version(docs, skipped, { scope });
  return { cfg, scope, split, groups, docs, dictionaries, skipped, info };
}

async function rebuild(cfg, request, options, stats) {
  const { files, skipped } = await scanDocuments(cfg, request);
  stats.scanned = files.length;
  const scope = request.scope || 'workspace';
  const dir = options.cache !== false && !request.folder && cacheDirectory(cfg);
  if (!dir) {
    const loaded = await mapFiles(files, async f => {
      stats.read++;
      try { return await readForSearch(f,scope); } catch { skipped.push(f.path); }
    });
    const docs = loaded.filter(Boolean);
    stats.candidates = docs.length;
    return { docs, info: engine.version(docs, skipped, request) };
  }
  const split = new Set(), pending = new Map(), groups = new Map();
  const areas = cfg.mode !== 'home' && cfg.schema >= 3 ?
    (scope === 'workspace' ? ['shared','private','root'] : [scope]) : ['root'];
  // 이미 분할한 영역은 문서 수가 경계에서 오르내려도 그대로 둔다.
  const entries = fs.readdirSync(dir);
  for (const area of areas) {
    const pattern = new RegExp('^search-' + area + '-([0-9a-f]{2})-private\\.json$');
    for (const entry of entries) {
      const id = pattern.exec(entry)?.[1];
      if (id) { split.add(area); pending.set(area + '-' + id, []); }
    }
  }
  const routes=layout(cfg,split,files);
  if (routes) {
    areaNames.forEach((area,i)=>{if (routes[0] & (1<<i)) split.add(area);});
  } else {
    const counts = new Map();
    for (const f of files) {
      const area = areaOf(cfg, f.path);
      counts.set(area, (counts.get(area) || 0) + 1);
      if (counts.get(area)>SPLIT) split.add(area);
    }
  }
  for (const area of areas) if (!split.has(area)) pending.set(area, []);
  for (const [i,f] of files.entries()) {
    const key = routes ? cacheKey(routes[i+1]) : keyOf(cfg, split, f.path);
    if (!pending.has(key)) pending.set(key, []);
    pending.get(key).push(f);
  }
  files.length = 0;
  for (const [key, list] of pending) {
    const file = path.join(dir, 'search-' + key + suffix);
    groups.set(key, await updateGroup(file, list, options.refresh, skipped, stats, scope));
    pending.delete(key);
  }
  stats.shards = groups.size;
  return snapshot(cfg, split, groups, skipped, scope);
}

// 감시 알림이 늦게 들어온 경우에도 응답에 인용하는 경로는 다시 확인한다.
function checkResults(state, result, changes) {
  const { cfg, groups, split } = state;
  for (const hit of [...result.hits, ...(result.related || []),
    ...(result.linkedDecisions || []).map(path=>({path})),
    ...(result.duplicates || []).flatMap(group=>group.paths.map(path=>({path}))),
    ...(result.superseded || []).map(item=>({path:item.by}))]) {
    if (state.scope !== 'workspace' && !hit.path.startsWith(state.scope+'/')) return false;
    const group = groups.get(keyOf(cfg, split, hit.path));
    const row = group?.rows.find(r => r.path === hit.path);
    try {
      let dir = cfg.docsRoot;
      const segments = hit.path.split('/');
      for (const name of segments.slice(0, -1)) {
        dir = path.join(dir, name);
        if (!fs.lstatSync(dir).isDirectory()) return false;
      }
      const st = fs.lstatSync(path.join(cfg.docsRoot, hit.path));
      if (!st.isFile() || row?.stamp !== [st.size, st.mtimeMs, st.ctimeMs, st.ino].join(':')) changes.add(hit.path);
    } catch { changes.add(hit.path); }
  }
  return true;
}

async function amend(state, changes, stats) {
  const { cfg, split, scope, groups } = state;
  const dir = cacheDirectory(cfg);
  if (!dir || state.skipped.length) return null;
  const pending = new Map(), skipped = [];
  for (const rel of changes) {
    const key = keyOf(cfg, split, rel);
    const group = groups.get(key);
    if (!split.has(key.split('-')[0]) && group?.rows.length >= SPLIT) return null;
    if (!pending.has(key)) pending.set(key, new Map(group?.rows.map(r => [r.path, r])));
    const docs = pending.get(key);
    const { files, skipped: missing } = await scanDocuments(cfg, { scope, exactPath: rel });
    stats.scanned++;
    if (missing.length) return null;
    if (files.length) docs.set(rel, files[0]);
    else docs.delete(rel);
  }
  for (const [key, docs] of pending) {
    const file = path.join(dir, 'search-' + key + suffix);
    // 조각 자체가 손상된 경우 온전한 원문 경로와 지문으로 전체를 복원한다.
    const files = Array.from(docs.values(), f => f.full ? f : {
      path: f.path, stamp: f.stamp, full: path.join(cfg.docsRoot, f.path)
    });
    groups.set(key, await updateGroup(file, files, false, skipped, stats, scope));
  }
  return snapshot(cfg, split, groups, skipped, scope);
}

function execute(state, request, stats) {
  const { docs, info, groups, dictionaries } = state;
  if (!groups) return engine.search(docs, request, info);
  const seen = new Set();
  function select(query) {
    const result = [];
    // 같은 요청의 조각들에서만 키를 공유한다. 검색어는 캐시에 쓰지 않는다.
    const keys = engine.queryKeys(query);
    for (const { index, byId, rows } of groups.values()) {
      const ids = engine.candidates(index, { query, sorted: true }, keys);
      if (ids) {
        for (const id of ids) result.push(byId[id]);
      } else for (const doc of rows) result.push(doc);
    }
    for (const doc of result) seen.add(doc);
    stats.candidates = seen.size;
    return result;
  }
  select.dictionaries = dictionaries;
  select.decisions = (audience,asOf) => {
    if (!state.decisions || state.audience !== audience || state.asOf !== asOf) {
      state.decisions = engine.rules.decisionIndex(docs,audience,asOf);
      state.audience = audience;
      state.asOf = asOf;
    }
    return state.decisions;
  };
  select.estimate = word => {
    let size = 0;
    const keys = engine.wordKeys(word);
    for (const { index } of groups.values()) size += engine.estimate(index, word, keys);
    return size;
  };
  const revision = request.folder ? engine.version(docs, state.skipped, request) : info;
  return engine.search(docs, request, revision, select);
}

function checkedScope(request) {
  const scope = request.scope ?? 'workspace';
  const folder = request.folder || '';
  if (!['shared','private','workspace'].includes(scope) ||
      (folder && (typeof folder!=='string' || /[\\:\0]/.test(folder) ||
        folder.split('/').some(p=>!p || p==='.' || p==='..') ||
        (scope !== 'workspace' && folder.split('/')[0] !== scope))))
    throw new RangeError('검색 범위와 폴더가 맞지 않습니다.');
  return scope;
}

export async function searchWorkspace(cfg, request, options = {}) {
  checkedScope(request);
  const stats = statsFor(0);
  try {
    const state = await rebuild(cfg, request, options, stats);
    return { result: execute(state, request, stats), stats };
  } catch (e) {
    if (options.cache === false || e instanceof RangeError) throw e;
    const fallback = await searchWorkspace(cfg, request, { cache: false });
    fallback.stats.fallback = true;
    return fallback;
  }
}

// 감시 이벤트가 유실될 수 있으므로 만료 시 전체 재대조한다. 불명확한 이벤트는 즉시 무효화한다.
export function createResidentSearch(cfg, { watch = fs.watch, maxAge = 300000 } = {}) {
  const views = new Map();
  let watcher, closed = false, queue = Promise.resolve();
  function invalidate() {
    for (const view of views.values()) view.invalid = true;
  }
  function changed(event, filename) {
    if (!filename) { invalidate(); return; }
    const rel = String(filename).split(path.sep).join('/');
    if (path.join(cfg.docsRoot, rel).startsWith(cfg.stateDir + path.sep)) return;
    if (path.join(cfg.docsRoot,rel)===cfg.stateDir) return;
    for (const [scope, view] of views) {
      const change = engine.cache.change(rel,event==='rename',scope==='workspace'?0:areaNames.indexOf(scope),view.changes.size);
      if (change!==undefined) {
        if (change===2) view.invalid=true;
        else if (change===1) view.changes.add(rel);
        continue;
      }
      if (rel.split('/').some(p => /^[._]/.test(p) || p === 'node_modules')) return;
      if (!/\.(md|markdown)$/i.test(rel)) {
        if (event === 'rename') invalidate();
        return;
      }
      if (scope !== 'workspace' && !rel.startsWith(scope + '/')) continue;
      if (view.changes.size >= 256) view.invalid = true;
      else view.changes.add(rel);
    }
  }
  function lost() {
    watcher?.close();
    watcher = undefined;
    invalidate();
  }
  async function query(request, options = {}) {
    const scope = checkedScope(request);
    if (closed || options.cache === false || request.folder) return searchWorkspace(cfg, request, options);
    if (!watcher) {
      try {
        watcher = watch(cfg.docsRoot, { recursive: true }, changed);
        watcher.on('error', lost);
        watcher.unref();
      } catch { lost(); return searchWorkspace(cfg, request, options); }
    }
    let view = views.get(scope);
    if (!view) {
      view = { invalid: true, changes: new Set() };
      views.set(scope, view);
    }
    await new Promise(resolve => setImmediate(resolve));
    const stats = { ...statsFor(0), resident: true };
    if (options.refresh) invalidate();
    try {
      for (let i = 0; i < 3; i++) {
        const changes = view.changes;
        view.changes = new Set();
        const now=Date.now();
        const fresh=engine.cache.fresh(view.checked,now,maxAge,view.invalid);
        if (!(fresh ?? (!view.invalid && view.checked<=now && now-view.checked<maxAge))) view.state = null;
        view.invalid = false;
        if (view.state && changes.size) view.state = await amend(view.state, changes, stats);
        if (!view.state) {
          view.state = await rebuild(cfg, request, options, stats);
          view.checked = Date.now();
        }
        if (!view.state.groups || !watcher) break;
        stats.shards = view.state.groups.size;
        const result = execute(view.state, request, stats);
        await new Promise(resolve => setImmediate(resolve));
        if (!checkResults(view.state, result, view.changes)) view.invalid = true;
        if (!view.invalid && !view.changes.size) return { result, stats };
      }
    } catch (error) {
      view.invalid = true;
      if (error instanceof RangeError) throw error;
    }
    views.delete(scope);
    return searchWorkspace(cfg, request, options);
  }
  return {
    search(request, options) {
      const pending = queue.then(() => query(request, options));
      queue = pending.catch(() => {});
      return pending;
    },
    invalidate,
    close() { closed = true; lost(); views.clear(); }
  };
}
