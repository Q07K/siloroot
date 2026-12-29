// Codex는 같은 이벤트의 명령들을 함께 실행한다. 메시지별로 하나만 출력하고
// 처리 중 종료된 명령의 빈 표는 예비 훅이 회수한다. 사용자 입력은 보관하지 않는다.
import fs from 'node:fs';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { createHash } from 'node:crypto';

export const trailDir = (cfg) => path.join(cfg.stateDir, 'trail');

// 세션 id를 파일 이름으로 쓰므로 경로 글자가 든 값은 받지 않는다.
export function safeSession(id) {
  return typeof id === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(id) ? id : null;
}

export function promptMarker(cfg, session, turn) {
  if (!safeSession(session) || !safeSession(turn)) return null;
  for (const part of [path.dirname(cfg.stateDir), cfg.stateDir, trailDir(cfg)]) {
    let stat = fs.lstatSync(part, { throwIfNoEntry: false });
    if (!stat) {
      try { fs.mkdirSync(part); } catch (error) {
        if (error.code !== 'EEXIST') throw error;
      }
      stat = fs.lstatSync(part);
    }
    if (!stat.isDirectory()) throw new Error('메시지 상태 폴더를 확인하세요.');
  }
  return path.join(trailDir(cfg), 'prompt-' + createHash('sha256').update(JSON.stringify([session, turn])).digest('hex') + '.done');
}

export function delivered(file) {
  const stat = fs.lstatSync(file, { throwIfNoEntry: false });
  if (stat && !stat.isFile()) throw new Error('메시지 처리 표를 확인하세요.');
  return !!stat?.size;
}

// 파일 생성만으로는 전달이 끝나지 않는다. 완료 내용이 쓰이면 즉시 깨우고,
// 감시를 지원하지 않거나 알림을 놓친 파일 시스템에서도 기존 재확인 기한을 지킨다.
export async function waitForDelivery(file, watch = fs.watch) {
  if (delivered(file)) return true;
  const name = path.basename(file);
  let watcher, poll, timeout;
  try {
    return await new Promise((resolve, reject) => {
      function check() {
        try { if (delivered(file)) resolve(true); }
        catch (error) { reject(error); }
      }
      poll = setInterval(check, 30);
      timeout = setTimeout(() => { check(); resolve(false); }, 150);
      try {
        watcher = watch(path.dirname(file), (_event, changed) => {
          if (!changed || changed === name) check();
        });
        watcher.on('error', () => watcher.close());
      } catch { /* 감시가 불가능하면 주기적으로 확인한다. */ }
      check(); // 첫 확인과 감시 등록 사이의 쓰기도 놓치지 않는다.
    });
  } finally {
    clearInterval(poll);
    clearTimeout(timeout);
    watcher?.close();
  }
}

// 느린 규칙 판정은 선점 전에 끝낸다. 한쪽이 멈춰도 다른 쪽이 먼저 전달할 수 있다.
export async function deliverOnce(file, backup, publish) {
  if (!file) return publish();
  const abandonedAfter = 1600;
  const deadline = Date.now() + abandonedAfter;
  for (;;) {
    let fd;
    try {
      fd = fs.openSync(file, 'wx', 0o600);
    } catch (error) {
      // 읽기 전용 공간에서도 기본 훅의 기존 확인 경로는 유지한다.
      if (error.code !== 'EEXIST') {
        if (!backup) return publish();
        return;
      }
      if (delivered(file) || !backup) return;
      if (Date.now() >= deadline) {
        // 예비 서버와 명령 훅이 동시에 빈 표를 회수해 서로의 새 표를 지우지 않게 한다.
        const lock = file + '.retry';
        try { fs.closeSync(fs.openSync(lock, 'wx', 0o600)); }
        catch (err) { if (err.code === 'EEXIST') return; throw err; }
        try {
          if (delivered(file)) return;
          const pending = fs.lstatSync(file, { throwIfNoEntry: false });
          if (pending && Date.now() - pending.mtimeMs < abandonedAfter) return;
          if (pending) fs.unlinkSync(file);
        } finally {
          fs.unlinkSync(lock);
        }
      } else await delay(40);
      continue;
    }
    try {
      await publish();
      fs.writeFileSync(fd, backup ? 'recovered' : 'ok');
    } finally {
      fs.closeSync(fd);
    }
    return;
  }
}
