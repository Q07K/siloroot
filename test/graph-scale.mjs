// node test/graph-scale.mjs <설치본> <새 시험 폴더> [문서 수] [문서당 연결 수] [조작 중 CPU 감속 배수]
// Chrome 경로는 CHROME_PATH, 선택적 playwright-core의 index.mjs는 PLAYWRIGHT_CORE로 지정한다.
// 생성물은 결과와 함께 남긴다. 같은 폴더를 두 번 쓰지 않는다.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import { setTimeout as sleep } from 'node:timers/promises';
import assert from 'node:assert/strict';
import { findFreePort } from '../lib/config.mjs';

const [plugin, dest, count = '650', degree = '5', throttle = '1'] = process.argv.slice(2);
const n = Number(count), k = Number(degree), cpu = Number(throttle);
assert(Number.isFinite(cpu) && cpu >= 1, '감속 배수는 1 이상이어야 함');
if (!plugin || !dest || !Number.isSafeInteger(n) || n < 650 || n > 100000 ||
    !Number.isSafeInteger(k) || k < 1 || k > 10) throw Error('설치본, 새 폴더, 문서 수 650~100000, 연결 수 1~10을 지정하세요.');
const { chromium } = await import(process.env.PLAYWRIGHT_CORE ?
  pathToFileURL(path.resolve(process.env.PLAYWRIGHT_CORE)).href : 'playwright-core');
const root = path.resolve(dest), docs = path.join(root, '.siloroot');
const viewer = path.resolve(plugin, 'viewer', 'serve.mjs'), search = path.resolve(plugin, 'scripts', 'search.mjs');
assert(fs.existsSync(viewer) && fs.existsSync(search));
const folders = ['issues', 'decisions', 'design', 'requirements', 'ideas', 'plans', 'conventions'];
const name = i => 'run' + String(i).padStart(6, '0');
const file = i => 'shared/' + folders[i % folders.length] + '/' + name(i) + '.md';
const port = await findFreePort(29740, 29840);
fs.mkdirSync(root);
for (const f of folders) fs.mkdirSync(path.join(docs, 'shared', f), { recursive: true });
fs.writeFileSync(path.join(docs, 'config.json'), JSON.stringify({ version: 1, port, layout: 'wrapped', schema: 4, mode: 'project' }));
for (let i = 0; i < n; i++) {
  const links = Array.from({ length: k }, (_, j) => file((i + n - 1 - 7 * j) % n));
  const text = ['---', 'type: issue', 'status: 해결', 'related: [' + links.join(', ') + ']', '---',
    '# 현장 기록 ' + name(i), '', '## 처리 시간', '- 작업 ' + name(i) + '은 매일 오전 9시부터 시작한다. 점검일은 제외한다.', '',
    '작업 조건과 변경 이력을 비교해 재현 여부를 확인한다. 이전 버전과 입력이 다르면 결과와 근거를 따로 기록한다.\n'.repeat(3)];
  fs.writeFileSync(path.join(docs, file(i)), text.join('\n'));
}


// 시험용 브라우저가 만든 프로세스만 센다. 전용·공유 할당은 작업 집합과 더하지 않는다.
async function memory() {
  const cdp = await browser.newBrowserCDPSession();
  const { processInfo } = await cdp.send('SystemInfo.getProcessInfo');
  const { gpu } = await cdp.send('SystemInfo.getInfo');
  await cdp.detach();
  const renderer = gpu.auxAttributes.glRenderer;
  if (process.platform !== 'win32') return { renderer };
  const ids = processInfo.map(p => p.id).filter(Number.isSafeInteger);
  const command = [
    "$ErrorActionPreference='Stop'",
    '$ids=@(' + ids.join(',') + ')',
    "$g=@(Get-CimInstance Win32_PerfRawData_GPUPerformanceCounters_GPUProcessMemory | Where-Object { $_.Name -match '^pid_(\\d+)_' -and $ids -contains [int]$Matches[1] })",
    '$p=Get-Process -Id $ids -ErrorAction SilentlyContinue',
    '$s=Get-Process -Id ' + child.pid,
    '[pscustomobject]@{gpuInstances=$g.Count',
    'dedicated=($g|Measure-Object -Sum DedicatedUsage).Sum',
    'shared=($g|Measure-Object -Sum SharedUsage).Sum',
    'browserWS=($p|Measure-Object -Sum WorkingSet64).Sum',
    'browserPrivate=($p|Measure-Object -Sum PrivateMemorySize64).Sum',
    'serverWS=$s.WorkingSet64',
    'serverPrivate=$s.PrivateMemorySize64',
    'serverPeak=$s.PeakWorkingSet64} | ConvertTo-Json -Compress',
  ].join('; ');
  const { stdout } = await promisify(execFile)('pwsh.exe', ['-NoProfile', '-NonInteractive', '-Command', command], { windowsHide: true });
  return { renderer, ...JSON.parse(stdout) };
}

function cpuTimes() {
  let total = 0, idle = 0;
  for (const { times } of os.cpus()) {
    idle += times.idle;
    total += Object.values(times).reduce((a, b) => a + b);
  }
  return { total, idle };
}
function cpuUsage(before) {
  const now = cpuTimes();
  return now.total > before.total ? +(100 * (1 - (now.idle - before.idle) / (now.total - before.total))).toFixed(2) : null;
}

async function drag(p, retry = 0) {
  const start = await p.evaluate(async () => {
    const svg = document.querySelector('#gsvg');
    if (svg.dataset.renderer === 'webgl2') {
      const r = svg.getBoundingClientRect();
      for (let dx = 0; dx < 90; dx += 3) {
        const x = r.left + r.width / 2 + dx, y = r.top + r.height / 2;
        if (document.elementFromPoint(x, y) !== svg) continue;
        svg.dispatchEvent(new PointerEvent('pointermove', { clientX: x, clientY: y, pointerId: 1 }));
        await new Promise(requestAnimationFrame);
        const dot = svg.querySelector('#gn .nd');
        if (dot) return { x, y, key: dot.dataset.k };
      }
    }
    for (const dot of document.querySelectorAll('#gn .nd .dot')) {
      const r = dot.getBoundingClientRect(), x = r.left + r.width / 2, y = r.top + r.height / 2;
      if (x > 300 && x < 1100 && y > 220 && y < 760 && document.elementFromPoint(x, y) === dot)
        return { x, y, key: dot.parentNode.dataset.k };
    }
  });
  assert(start, '끌 수 있는 점이 없음');
  await p.mouse.move(start.x, start.y);
  // 이전 점이 아직 움직일 수 있으므로 실제로 잡은 점의 좌표를 추적한다.
  await p.evaluate(() => {
    window.grabbed = null;
    document.addEventListener('pointerdown', e => {
      if (document.querySelector('#gsvg').dataset.renderer === 'webgl2') { window.grabbed = 'gpu'; return; }
      window.grabbed = e.target.closest('.nd')?.dataset.k;
      if (window.grabbed == null) e.stopImmediatePropagation();
    }, { capture: true, once: true });
  });
  await p.mouse.down();
  const hit = await p.evaluate(() => window.grabbed);
  if (hit == null) {
    await p.mouse.up();
    assert(retry < 4, '움직이는 점을 잡지 못함');
    return drag(p, retry + 1);
  }
  if (hit !== 'gpu') start.key = hit;
  const before = cpuTimes();
  let sample;
  try {
    sample = await p.evaluate(({ x, y, key }) => new Promise(resolve => {
      const svg = document.querySelector('#gsvg'), selector = '.nd[data-k="' + key + '"]';
      const frames = [], moves = new Set();
      let first, prev;
      function step() {
        const t = performance.now();
        if (first === undefined) first = t;
        else frames.push(t - prev);
        prev = t;
        if (t - first >= 1800) {
          frames.sort((a, b) => a - b);
          return resolve({ rate: +(frames.length * 1000 / (t - first)).toFixed(1),
            p95: +frames[Math.floor(frames.length * .95)].toFixed(1), moves: moves.size,
            worst: +frames.at(-1).toFixed(1), gaps: frames.filter(ms => ms >= 50).length });
        }
        svg.dispatchEvent(new PointerEvent('pointermove', { pointerId: 1, buttons: 1, bubbles: true,
          clientX: x + 75 * Math.sin((t - first) / 250), clientY: y + 50 * Math.sin((t - first) / 150) }));
        moves.add(svg.querySelector(selector)?.getAttribute('transform'));
        requestAnimationFrame(step);
      }
      requestAnimationFrame(step);
    }), start);
  } finally {
    await p.mouse.up();
  }
  sample.release = await p.evaluate(() => new Promise(resolve => {
    const first = performance.now();
    let last = first, worst = 0;
    function frame() {
      const now = performance.now();
      worst = Math.max(worst, now - last);
      last = now;
      if (now - first >= 600) resolve(Math.round(worst));
      else requestAnimationFrame(frame);
    }
    requestAnimationFrame(frame);
  }));
  return { ...sample, retry, cpu: cpuUsage(before) };
}

async function checkChanges(p) {
  const a = path.join(docs, file(124)), b = path.join(docs, file(125));
  const moved = path.join(docs, 'shared/issues/moved.md'), added = path.join(docs, 'shared/issues/added.md');
  const sa = fs.statSync(a), sb = fs.statSync(b), original = fs.readFileSync(b);
  result.events = [];
  p.on('response', r => {
    if (/data\?web|graph-delta/.test(r.url())) result.events.push([r.url().split('/').pop(), r.status()]);
  });
  assert(!fs.existsSync(moved) && !fs.existsSync(added));
  const start = Date.now();
  fs.renameSync(a, moved);
  try {
    fs.utimesSync(moved, new Date(), new Date());
    fs.unlinkSync(b);
    fs.writeFileSync(added, '---\ntype: issue\nrelated: [shared/issues/moved.md]\n---\n# GraphAdded\n', { flag: 'wx' });
    await p.locator('.nd .dot[data-tip*="GraphAdded"], #gn [data-path$="/added.md"]').first().waitFor({ state: 'attached', timeout: 180000 });
    result.change = Date.now() - start;
    result.meta2 = await p.locator('#meta').textContent();
    assert(result.meta2.includes('문서 ' + n + '개, 연결 ' + (n * k - 3 * k + 2) + '개'));
    assert.equal(await p.locator('.nd .dot[data-tip*="shared/issues/moved.md"], #gn [data-path$="/moved.md"]').count(), 1);
    assert.equal(await p.locator('.nd .dot[data-tip*="run000125"]').count(), 0);
    if (result.canvas === 'webgl2') {
      const stats = await p.evaluate(() => window.calls);
      assert.equal(stats.nodes, n);
      assert.equal(stats.links, n * k - 3 * k + 2);
      assert.equal(stats.bad, 0);
    }
    result.mutationOK = true;
  } finally {
    fs.renameSync(moved, a);
    fs.utimesSync(a, sa.atime, sa.mtime);
    if (!fs.existsSync(b)) fs.writeFileSync(b, original, { flag: 'wx' });
    fs.utimesSync(b, sb.atime, sb.mtime);
    if (fs.existsSync(added)) fs.unlinkSync(added);
  }
}

const url = 'http://127.0.0.1:' + port, session = 'graph10-' + n + '-' + k;
const env = { ...process.env, SILOROOT_USER_DIR: path.join(root, '.user'), CODEX_THREAD_ID: session, CLAUDE_SESSION_ID: '' };
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, headless: true, chromiumSandbox: true,
  args: process.platform === 'win32' ? ['--enable-gpu', '--use-angle=d3d11'] : [] });
const serve = () => spawn(process.execPath, [viewer, root], { env, cwd: root, windowsHide: true, stdio: 'inherit' });
let child = serve();
const result = { browser: browser.version(), n, k, returns: [], fps: [], errors: [] };
const median = values => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)];
async function ready() {
  let health;
  for (let i = 0; i < 50 && !health; i++) {
    await sleep(150);
    health = await fetch(url + '/health').then(r => r.json()).catch(() => null);
  }
  assert.equal(health?.pid, child.pid);
  result.version = health.version;
}
try {
  await ready();
  const p = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  p.on('pageerror', e => result.errors.push(e.message));
  await p.addInitScript(() => {
    if (!window.WebGL2RenderingContext) return;
    const proto = WebGL2RenderingContext.prototype;
    const stats = window.calls = { frames: 0, moves: 0, bad: 0 };
    for (const method of ['drawArrays', 'drawArraysInstanced', 'texSubImage2D']) {
      const draw = proto[method];
      proto[method] = function(...args) {
        if (method === 'texSubImage2D') stats.moves++;
        if (method === 'drawArraysInstanced') {
          const board = document.querySelector('#gsvg');
          if (this.lastBoard !== board) { this.lastBoard = board; stats.links = -1; }
          if (args[3] === +board.dataset.links) {
            stats.links = args[3];
            stats.full = (stats.full || 0) + 1;
          } else if (args[3] > 0) stats.partial = (stats.partial || 0) + 1;
        }
        if (method === 'drawArrays' && args[0] === this.POINTS) {
          const g = document.querySelector('#gsvg').dataset;
          stats.nodes = args[2];
          stats.frames++;
          if (+g.nodes !== stats.nodes || +g.links !== stats.links) stats.bad++;
        }
        return draw.apply(this, args);
      };
    }
  });
  const cdp = await p.context().newCDPSession(p);
  const heap = async () => {
    await cdp.send('HeapProfiler.collectGarbage');
    return +((await cdp.send('Runtime.getHeapUsage')).usedSize / 1048576).toFixed(1);
  };
  const start = Date.now();
  const page = await p.goto(url + '/#graph', { waitUntil: 'domcontentloaded', timeout: 240000 });
  result.dom = Date.now() - start;
  assert(page.ok());
  await p.waitForFunction(() => !!document.querySelector('#gsvg'));
  await p.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  result.load = Date.now() - start;
  Object.assign(result, await p.evaluate(() => {
    const svg = document.querySelector('#gsvg');
    return { meta: document.querySelector('#meta').textContent, nodes: Number(svg.dataset.nodes ?? svg.querySelectorAll('#gn .nd').length),
      links: Number(svg.dataset.links || svg.querySelectorAll('#gl path').length), worker: svg.dataset.worker,
      canvas: svg.dataset.renderer, bytes: performance.getEntriesByType('navigation')[0].encodedBodySize };
  }));
  assert(result.meta.includes('연결 ' + n * k + '개'));
  await sleep(1200);
  result.heap = await heap();
  for (let i = 0; i < 3; i++) {
    await p.locator('a[data-r=recent]').click();
    await p.locator('#gsvg').waitFor({ state: 'hidden' });
    await sleep(160);
    result.returns.push(await p.evaluate(async () => {
      const start = performance.now();
      document.querySelector('a[data-r=graph]').click();
      return new Promise((resolve, reject) => {
        function frame() {
          if (performance.now() - start > 30000) return reject(Error('탭 복귀 시간 초과'));
          if (!document.querySelector('#gsvg')) return requestAnimationFrame(frame);
          requestAnimationFrame(() => resolve(Math.round(performance.now() - start)));
        }
        requestAnimationFrame(frame);
      });
    }));
    await sleep(220);
  }
  result.back = median(result.returns);
  result.cpu = cpu;
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: cpu });
  for (let i = 0; i < 3; i++) {
    result.fps.push(await p.evaluate(() => new Promise(resolve => {
      const svg = document.querySelector('#gsvg'), rect = svg.getBoundingClientRect();
      const vp = document.querySelector('#vp'), frames = [], moves = new Set();
      let start, prev, amount = 0;
      const full = window.calls?.full || 0;
      function step(t) {
        if (start === undefined) start = t;
        else frames.push(t - prev);
        prev = t;
        // 프레임 수와 무관하게 1~5배 확대와 축소를 두 번 반복한다.
        const elapsed = Math.min(2400, t - start);
        const next = Math.log(5) * (.5 - .5 * Math.cos(elapsed * Math.PI / 600));
        svg.dispatchEvent(new WheelEvent('wheel', { clientX: rect.left + rect.width / 2, clientY: rect.top + rect.height / 2,
          deltaY: (amount - next) / .0016, cancelable: true, bubbles: true }));
        amount = next;
        moves.add(svg.style.transform || vp.getAttribute('transform'));
        if (elapsed >= 2400) {
          frames.sort((a, b) => a - b);
          return resolve({ rate: +(frames.length * 1000 / (t - start)).toFixed(1),
            p95: +frames[Math.floor(frames.length * .95)].toFixed(1), moves: moves.size,
            full: (window.calls?.full || 0) - full });
        }
        requestAnimationFrame(step);
      }
      requestAnimationFrame(step);
    })));
    await sleep(650);
  }
  assert(result.fps.every(f => f.moves > 1));
  result.rate = median(result.fps.map(f => f.rate));
  result.heap2 = await heap();
  result.drag = [];
  for (let i = 0; i < 3; i++) result.drag.push(await drag(p));
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 });
  assert(result.drag.every(f => f.moves > 1));
  result.dragFPS = median(result.drag.map(f => f.rate));
  await sleep(800);
  if (result.canvas === 'webgl2') {
    result.draws = await p.evaluate(() => ({ ...window.calls, error: document.querySelector('#glc').getContext('webgl2').getError() }));
    assert.equal(result.draws.nodes, n);
    assert.equal(result.draws.bad, 0);
    assert.equal(result.draws.error, 0);
    assert(result.draws.full > 0 && result.draws.frames > 6);
    result.uploads = result.draws.moves;
    assert(result.uploads >= result.drag.length);
    assert.equal(result.links, n * k);
  }
  result.memory = await memory();
  await p.goto('about:blank');
  child.kill();
  await sleep(500);
  child = serve();
  await ready();
  const warm = Date.now(), before = cpuTimes();
  const reload = await p.goto(url + '/#graph', { waitUntil: 'domcontentloaded', timeout: 240000 });
  assert(reload.ok());
  await p.waitForFunction(() => !!document.querySelector('#gsvg'));
  await p.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  result.warm = Date.now() - warm;
  result.cache = reload.headers()['x-siloroot-graph'];
  if (result.cache) {
    await p.waitForFunction(() => performance.getEntriesByType('resource').some(e => e.name.endsWith('/api/graph-sync')), null, { timeout: 120000 });
    await p.waitForFunction(() => !document.querySelector('#meta').textContent.includes('확인 중'), null, { timeout: 120000 });
    result.checked = Date.now() - warm;
    result.checkCPU = cpuUsage(before);
    result.syncWall = await p.evaluate(() => Math.round(performance.getEntriesByType('resource').find(e => e.name.endsWith('/api/graph-sync')).duration));
    assert.equal(await p.locator('#gall,#gfolders,#gscope').count(), 0);
    if (result.canvas === 'canvas' && n <= 2000) {
      // 중앙이 아닌 지점에서 확대해도 배경·문서·포인터가 같은 자리를 가리켜야 한다.
      await sleep(500);
      result.zoomCheck = await p.evaluate(async () => {
        const svg = document.querySelector('#gsvg'), cv = document.querySelector('#glc');
        const point = svg.querySelector('.nd .dot'), pos = () => {
          const m = point.getScreenCTM();
          return [m.e, m.f];
        };
        const r = svg.getBoundingClientRect(), x = Math.round(r.left + r.width * .4), y = Math.round(r.top + r.height * .6);
        const wheel = deltaY => svg.dispatchEvent(new WheelEvent('wheel', { clientX: x, clientY: y, deltaY, cancelable: true }));
        const pause = () => new Promise(resolve => setTimeout(resolve, 500));
        const start = pos(), dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
        wheel(-300);
        const during = pos(), both = !!svg.style.transform && cv.style.transform === svg.style.transform;
        await pause();
        const drift = dist(during, pos());
        wheel(300);
        await pause();
        return { both, drift, restored: dist(start, pos()), settled: !svg.style.transform };
      });
      assert(result.zoomCheck.drift < 2 && result.zoomCheck.restored < 2 && result.zoomCheck.settled);
    }
    if (n > 2000 && result.canvas !== 'webgl2') {
      const wheel = deltaY => p.evaluate(deltaY => {
        const svg = document.querySelector('#gsvg'), r = svg.getBoundingClientRect();
        svg.dispatchEvent(new WheelEvent('wheel', { deltaY, bubbles: true, cancelable: true,
          clientX: r.x + r.width / 2, clientY: r.y + r.height / 2 }));
      }, deltaY);
      await wheel(425);
      await p.locator('#gsvg.summary').waitFor();
      result.folderTotals = await p.locator('#gsvg .hull[data-total]').evaluateAll(els => els.map(e => Number(e.dataset.total)));
      result.folderLinks = Number(await p.locator('#gsvg').getAttribute('data-total-links'));
      assert.equal(result.folderTotals.reduce((s, v) => s + v, 0), n);
      assert.equal(result.folderLinks, n * k);
      await wheel(-425);
    }
  }
  await sleep(950);
  const t = Date.now();
  const { stdout } = await promisify(execFile)(process.execPath, [search, root, '--query', name(123), '--proof',
    '--answer', '--question', name(123) + ' 시작 시간은?', '--stats'], { env, windowsHide: true, timeout: 360000 });
  result.cli = Date.now() - t;
  assert.equal(JSON.parse(stdout).hits[0], file(123));
  const row = p.locator('#gtrailbox button[data-p$="/run000123.md"]').filter({ hasText: '9행 읽음' }).first();
  await row.waitFor();
  result.trace = Date.now() - t;
  assert.equal((await (await fetch(url + '/trail')).json()).session, session);
  await p.locator('#gn .nd.trail, #gtrail [data-path]').first().waitFor({ state: 'attached' });
  assert(await p.locator('#gtrailbox .trail-search li').count());
  await row.click();
  result.line = await p.locator('#xbody .trail-source mark').innerText();
  assert(result.line.includes(name(123)) && result.line.includes('9시'));
  await p.keyboard.press('Escape');
  await sleep(450);
  await checkChanges(p);
  assert.deepEqual(result.errors, []);
  result.ok = true;
} finally {
  child.kill();
  await browser.close();
  fs.writeFileSync(path.join(root, 'result.json'), JSON.stringify(result, null, 2));
  console.log(result);
}
