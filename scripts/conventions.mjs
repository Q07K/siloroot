#!/usr/bin/env node
// 세션을 시작할 때 작업 공간의 컨벤션 내용을 맥락에 넣는 플러그인 훅 (SessionStart, hooks/hooks.json, hooks/codex-hooks.json).
// 글은 lib/conventions.mjs가 만든다. 대화를 압축한 뒤(source: compact)에도 다시 돌아 같은 내용을 다시 넣는다.
// 할 일 알림(viewer/notify.mjs)과 따로 둔 까닭: 훅 출력 길이 제한은 훅 출력마다 따로 잰다. 컨벤션이 할 일 알림의 몫을 먹지 않게 한다.
//   --max-chars N : 이 글자 수를 넘으면 본문 대신 문서 목록을 넣는다(기본 lib/conventions.mjs의 DEFAULT_MAX_CHARS)
//   --project-guidance : 규칙 파일을 직접 읽는 Claude Code에 관리 블록의 적용 범위도 알린다.

import { loadConfig } from '../lib/config.mjs';
import { timeScript } from '../lib/metrics.mjs';
import { conventionsContext, DEFAULT_MAX_CHARS } from '../lib/conventions.mjs';
import { projectGuidance } from '../lib/rules.mjs';
import {projectAt,ancestors,teamFor,relative} from '../lib/workspace-policy.mjs';
import {inspectShare} from '../lib/share-check.mjs';

async function startup(cfg,limit) {
  if (cfg.mode!=='project'||cfg.schema<3) return conventionsContext(cfg,{maxChars:limit});
  const chain=ancestors(cfg.root),team=teamFor(cfg);
  const parts=[];
  if(team) {
    const {teamStatus}=await import('../lib/team-sync.mjs');
    const state=await teamStatus(chain[0]);
    if(state.kind==='relay' && state.status!=='verified')
      return '[SiloRoot] 팀 정책 상태 '+state.status+'. 기존 기준의 최신성을 확인할 때까지 변경을 보류하고 team.mjs status를 확인하세요.';
  }
  if (team) parts.push('[SiloRoot] '+team.policy.id+' v'+team.version+' 공통 규칙. 담당 영역과 예외는 /siloroot:context로 확인하세요.',
    ...team.policy.rules.filter(r=>r.area==='*').map(r=>r.id+' ('+r.mode+') '+r.text));
  for (const layer of chain) {
    const ws=team?.policy.workspaces.find(w=>w.repo===team.repo && w.path===relative(team.root,layer.root));
    const approved=team && new Map(ws?.documents.filter(d=>d.area==='*').map(d=>[d.path,d.hash]));
    const text=conventionsContext(layer,{maxChars:Math.floor(limit/chain.length),globalOnly:true,approved});
    if (text) parts.push(chain.length===1 ? text :
      inspectShare('['+(relative(chain[0].root,layer.root)||'.')+'] '+text).text);
  }
  const combined=parts.join('\n\n');
  return combined.length<=limit ? combined :
    '[SiloRoot] 공통·담당 규칙을 모두 표시할 수 없습니다. 편집 전에 /siloroot:context로 대상별 규칙을 확인하세요.';
}

function maxChars() {
  const i = process.argv.indexOf('--max-chars');
  const n = i >= 0 ? Number(process.argv[i + 1]) : NaN;
  return Number.isInteger(n) && n > 0 ? n : DEFAULT_MAX_CHARS;
}

try {
  const root=process.env.CLAUDE_PROJECT_DIR || process.cwd();
  const cfg = loadConfig(root) ?? projectAt(root);
  if (cfg) {
    // 걸린 시간과 넣은 글자 수(세션마다 한 번 드는 토큰 비용)를 남긴다 (lib/metrics.mjs)
    const timer = timeScript(cfg.root, 'hook', 'hook:conventions');
    const limit = maxChars();
    const guide = process.argv.includes('--project-guidance') ? projectGuidance(cfg) : '';
    const conventions = await startup(cfg,limit);
    const combined = [guide, conventions].filter(Boolean).join('\n\n');
    const text = combined.length <= limit ? combined : conventions;
    timer.set({ chars: text.length });
    if (text) console.log(JSON.stringify({ hookSpecificOutput: { hookEventName: 'SessionStart', additionalContext: text } }));
  }
} catch { /* 컨벤션을 못 넣어도 세션은 시작한다 */ }
