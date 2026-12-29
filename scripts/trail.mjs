#!/usr/bin/env node
// 읽는 문서 흔적을 남기는 플러그인 훅 (PostToolUse 및 명령 방식 호환용).
// - 인자 없음: PostToolUse. 읽기·편집 도구가 문서를 다루면
//   .siloroot/state/trail/<세션 id>.jsonl에 한 줄을 붙인다 (lib/trail.mjs).
// - --reset: UserPromptSubmit. 사용자가 새 메시지를 보내면 그 세션 흔적을 비운다.
// - --recover: Codex의 같은 메시지에서 기본 훅이 미처리한 경우 대신 전달한다.
// - --fallback: 두 MCP 서버가 모두 응답하지 못한 경우 같은 요청에서 대신 처리한다.
// SiloRoot 폴더가 아니면 아무것도 하지 않고, 무엇이 실패해도 출력 없이 0으로 끝난다.

import { handleTrail } from '../lib/trail-handler.mjs';

async function readStdin() {
  if (process.stdin.isTTY) return {};
  const chunks = [];
  const done = new Promise((resolve) => {
    process.stdin.on('data', (c) => chunks.push(c));
    process.stdin.on('end', resolve);
    process.stdin.on('error', resolve);
  });
  let timeout;
  await Promise.race([done, new Promise(resolve => { timeout = setTimeout(resolve, 1000); })]);
  clearTimeout(timeout);
  process.stdin.pause();
  process.stdin.unref?.();
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8')) || {}; } catch { return {}; }
}

try {
  const input = await readStdin();
  const fallback = process.argv.includes('--fallback');
  await handleTrail(input, {
    root: fallback ? input.cwd : process.env.CLAUDE_PROJECT_DIR || input.cwd || process.cwd(),
    backup: fallback || process.argv.includes('--recover'),
    compact: fallback,
    reset: process.argv.includes('--reset'),
    publish: async value => (await import('../lib/policy-watch.mjs')).sendJson(value),
  });
} catch { /* 흔적 실패는 원래 작업을 막지 않는다 */ }
process.exitCode = 0;
