// 명령 훅과 Codex의 두 독립 프로세스가 공유하는 메시지 처리. 요청마다 설정과 추적 상태를 새로 읽는다.
import { loadConfig } from './config.mjs';
import fs from 'node:fs';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { safeSession, promptMarker, delivered, waitForDelivery, deliverOnce } from './prompt-guard.mjs';

// 이미 적용이 확정된 규칙에서 표준 속성과 현재 대상만 반복하는 선언을 뺀다.
// 다른 조건, 코드 예시, 사용자 속성, 해석이 불확실한 본문은 보존한다.
function noticeText(text, target) {
  if (!text) return text;
  const body = text.replace(/^---\r?\ntype: (?:decision|convention)\r?\nstatus: (?:확정|사용 중)\r?\ncreated: \d{4}-\d{2}-\d{2}\r?\n---\r?\n/, '');
  const directive = '<!-- siloroot:applies ' + JSON.stringify({ path: target }) + ' -->';
  const compact = body.replace(/^(# [^\r\n]+\r?\n)?(<!-- siloroot:applies [^\r\n]+ -->)\r?\n/,
    (full, title, line) => target && line === directive ? title || '' : full);
  return compact.trim() ? compact : text;
}

// 모델에는 대상과 변경된 본문을 보낸다. 지문과 전체 메타데이터는 CLI 판정에 남긴다.
export function compactNotice(notice) {
  function pack({ changed, removed, referenceChanged, ...task }) {
    if (!changed) return task;
    return {
      ...task,
      changed: changed.map(({ path, change, text, truncated }) =>
        ({ path, change, text: noticeText(text, task.target), ...(truncated && { truncated: true }) })),
      ...(removed?.length && { removed }),
      ...(referenceChanged && { referenceChanged: true }),
    };
  }
  return notice.updates ? { ...notice, updates: notice.updates.map(pack) } : pack(notice);
}

function promptNotice(notice) {
  const packed = compactNotice(notice);
  const tasks = packed.updates ?? [packed];
  const hints = ['[SiloRoot] target별 규칙 변경.'];
  if (tasks.some(t => t.changed?.some(r => r.text === undefined))) hints.push('같은 path는 본문 공유.');
  if (tasks.some(t => t.removed?.length)) hints.push('removed는 해제.');
  if (tasks.some(t => t.changed?.some(r => r.truncated))) hints.push('truncated는 원문 확인.');
  return hints.join(' ') + '\n' + JSON.stringify(packed);
}

export async function handleTrail(input, { root, backup = false, reset = false, compact = false, publish }) {
  const session = safeSession(input.session_id);
  if (!session) return;
  const turn = safeSession(input.turn_id);
  if (backup && !turn) return;
  let cfg = loadConfig(root);
  if (!cfg && backup && fs.existsSync(path.join(root, '.siloroot', 'state'))) {
    for (let n = 0; !cfg && n < 35; n++) {
      await delay(100);
      cfg = loadConfig(root);
    }
  }
  if (!cfg) {
    const {projectAt}=await import('./workspace-policy.mjs');
    cfg=projectAt(root);
    if (!cfg) return;
  }
  if (!backup && !reset) {
    const { appendTrail, entriesFromHook } = await import('./trail.mjs');
    return appendTrail(cfg, session, entriesFromHook(cfg, input));
  }
  let file;
  if (turn) {
    try { file = promptMarker(cfg, session, turn); }
    catch { if (backup) return; }
  }
  if (file && (backup ? await waitForDelivery(file) : delivered(file))) return;
  // 정상 종료한 예비 훅에서는 문서·규칙·사용자 모듈을 로드하지 않는다.
  const [{ prepareWatch, changedPaths }, { appendTrail, resetTrail }] = await Promise.all([
    import('./policy-watch.mjs'), import('./trail.mjs'),
  ]);
  const { changes, commit } = await prepareWatch(cfg, session);
  let update;
  if(cfg.mode==='project' && cfg.schema>=3) {
    try {
      const {ancestors}=await import('./workspace-policy.mjs');
      const {teamStatus}=await import('./team-sync.mjs');
      const sync=await teamStatus(ancestors(cfg.root)[0]??cfg);
      if(!['local','current','verified'].includes(sync.status)) update={status:sync.status,version:sync.version};
    } catch { update={status:'unavailable'}; }
  }
  await deliverOnce(file, backup, async () => {
    const ready = resetTrail(cfg, session);
    if (ready && !update && (!changes || changes.status === 'unchanged')) return commit?.();
    const notice = {...changes,...(update && {teamSync:update}),
      ...(!ready && {trail:'failed',message:'메시지 흔적 초기화 실패. 인계 전 규칙을 직접 확인하세요.'})};
    const additionalContext = compact
      ? promptNotice(notice)
      : '[SiloRoot] 작업별 규칙 갱신입니다. 각 target에만 반영하세요. 같은 경로의 본문은 한 번만 표시합니다. removed는 적용 종료, truncated는 원문 확인이 필요합니다.\n' + JSON.stringify(notice);
    await publish({ hookSpecificOutput: { hookEventName: 'UserPromptSubmit', additionalContext } });
    commit?.();
    if (ready && changes) {
      const changed=(changes.updates??[changes]).flatMap(r=>r.changed??[]);
      appendTrail(cfg,session,changedPaths(changes).map(path=>({kind:'read',path,source:'policy',
        hash:changed.find(r=>r.path===path)?.hash})));
    }
  });
}
