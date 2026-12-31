// 사용자별 로컬 파이프만 쓴다. 원문, 질의, 세션 식별자를 상태 파일이나 명령행에 남기지 않는다.
import fs from 'node:fs';
import path from 'node:path';
import net from 'node:net';
import os from 'node:os';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { randomBytes } from 'node:crypto';
import { digest } from './documents.mjs';
import { cacheDirectory, createResidentSearch, searchWorkspace } from './search-index.mjs';

const worker = fileURLToPath(new URL('../scripts/search-host.mjs', import.meta.url));
const executable = digest([import.meta.url, ...['search.mjs', 'search-index.mjs', 'search-service.mjs','documents.mjs','links.mjs','share-check.mjs']
  .map(f => fs.readFileSync(new URL(f, import.meta.url)))].join('\n')).slice(0, 16);

function location(cfg) {
  const key = digest(JSON.stringify([cfg.root, cfg.layout, cfg.schema, cfg.mode, executable])).slice(0,24);
  return path.join(cfg.stateDir, 'resident-' + key + '.json');
}
function endpoint(token) {
  const name = 'siloroot-' + digest(token).slice(0,32);
  return process.platform === 'win32' ? '\\\\.\\pipe\\' + name : path.join(os.tmpdir(), name + '.sock');
}
function readToken(file) {
  try {
    const st = fs.lstatSync(file);
    if (!st.isFile() || st.size > 256 || (process.getuid && (st.uid !== process.getuid() || st.mode & 0o077))) return;
    const { token } = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (/^[0-9a-f]{64}$/.test(token)) return token;
  } catch { /* 설치본이 처음 실행되거나 저장 권한이 없음 */ }
}

// 메시지 한 개, 응답 한 개. 네트워크 포트는 열지 않는다.
export function serveSearch(cfg, idle = 300000) {
  if (!cacheDirectory(cfg)) throw Error('색인 상태 폴더를 열 수 없습니다.');
  const file = location(cfg), token = randomBytes(32).toString('hex');
  const resident = createResidentSearch(cfg);
  let timer, active = 0;
  const schedule = () => {
    clearTimeout(timer);
    if (!active) timer = setTimeout(stop, idle);
  };
  function stop() {
    clearTimeout(timer);
    resident.close();
    try { if (readToken(file) === token) fs.unlinkSync(file); } catch {}
    server.close();
  }
  const server = net.createServer(socket => {
    let input = '', done = false;
    socket.setTimeout(5000, () => socket.destroy());
    socket.on('error', () => socket.destroy());
    socket.setEncoding('utf8');
    socket.on('data', async chunk => {
      if (done || (input += chunk).length > 65536) return socket.destroy();
      if (!input.endsWith('\n')) return;
      done = true;
      let packet;
      try { packet = JSON.parse(input); } catch { return socket.destroy(); }
      if (packet?.token !== token) return socket.destroy();
      const { request, refresh } = packet;
      if (!request || !['shared','workspace','private'].includes(request.scope || 'workspace')) return socket.destroy();
      socket.setTimeout(0);
      active++;
      schedule();
      // 대규모 최초 색인 중 연결이 살아 있음을 알린다. JSON 앞의 공백은 결과를 바꾸지 않는다.
      const heartbeat = setInterval(() => { if (!socket.destroyed) socket.write(' '); }, 30000);
      heartbeat.unref();
      try {
        const reply = await resident.search(request, { refresh: !!refresh });
        socket.end(JSON.stringify(reply));
      } catch (error) {
        socket.end(JSON.stringify({ error: error.message, invalid: error instanceof RangeError }));
      } finally { clearInterval(heartbeat); active--; schedule(); }
    });
  });
  server.listen(endpoint(token), () => {
    const tmp = file + '.' + process.pid;
    fs.writeFileSync(tmp, JSON.stringify({ token, pid: process.pid }), { mode: 0o600, flag: 'wx' });
    fs.renameSync(tmp, file);
    schedule();

  });
  return { server, stop };
}

function send(token, request, refresh) {
  return new Promise((resolve, reject) => {
    const socket = net.createConnection(endpoint(token));
    let data = '';
    socket.setEncoding('utf8');
    socket.setTimeout(1500, () => socket.destroy(Error('색인 연결 시간 초과')));
    socket.on('error', reject);
    socket.on('connect', () => {
      socket.setTimeout(1200000);
      socket.write(JSON.stringify({ token, request, refresh }) + '\n');
    });
    socket.on('data', chunk => {
      if ((data += chunk).length > 16777216) socket.destroy(Error('검색 응답 한도 초과'));
    });
    socket.on('end', () => {
      try {
        const reply = JSON.parse(data);
        if (reply.invalid) return reject(new RangeError(reply.error));
        if (!reply.result || !reply.stats) throw Error('색인 응답 오류');
        resolve(reply);
      } catch (error) { reject(error); }
    });
    socket.on('close', () => reject(Error('색인 연결 종료')));
  });
}

// 첫 실행에서도 큰 작업 공간을 두 번 읽지 않도록 파일 이름만 제한적으로 센다.
function needsHost(cfg, scope) {
  let count = 0;
  function walk(dir, root) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (root && scope && scope !== 'workspace' && entry.name !== scope) continue;
      if (/^[._]/.test(entry.name) || entry.name === 'node_modules' || entry.isSymbolicLink()) continue;
      if (entry.isDirectory()) {
        const child = path.join(dir, entry.name);
        if (child !== cfg.stateDir && walk(child, false)) return true;
      } else if (/\.(md|markdown)$/i.test(entry.name) && ++count > 2048) return true;
    }
    return false;
  }
  return walk(cfg.docsRoot, true);
}

const starting = new Map();
async function start(cfg, file) {
  if (starting.has(file)) return starting.get(file);
  const ready = new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [worker, cfg.root], {
      stdio: ['ignore', 'ignore', 'ignore', 'ipc'], detached: true, windowsHide: true
    });
    const timer = setTimeout(() => {
      child.kill();
      reject(Error('색인 프로세스 시작 시간 초과'));
    }, 10000);
    child.once('error', err => { clearTimeout(timer); reject(err); });
    child.once('exit', () => { clearTimeout(timer); reject(Error('색인 프로세스 종료')); });
    child.once('message', () => {
      clearTimeout(timer);
      child.unref();
      resolve(readToken(file));
    });
  });
  starting.set(file, ready);
  try { return await ready; } finally { starting.delete(file); }
}

// 작은 작업 공간에서는 요청이 있을 때만 상주한다. 직접 조회와 동일한 순위·근거 함수를 사용한다.
export async function sharedSearch(cfg, request, options = {}) {
  if (options.cache === false || request.folder || !cacheDirectory(cfg)) return searchWorkspace(cfg, request, options);
  const file = location(cfg), token = readToken(file);
  if (token) {
    try { return await send(token, request, options.refresh); }
    catch (error) { if (error instanceof RangeError) throw error; }
  }
  let large = false;
  try {
    large = !token && !options.resident && needsHost(cfg, request.scope);
  } catch {}
  if (token || options.resident || large) {
    try {
      const fresh = await start(cfg, file);
      if (fresh) {
        const reply = await send(fresh, request, options.refresh);
        if (token) reply.stats.recovered = true;
        return reply;
      }
    } catch (error) { if (error instanceof RangeError) throw error; }
  }
  const result = await searchWorkspace(cfg, request, options);
  if (token || options.resident || large) result.stats.fallback = true;
  return result;
}
