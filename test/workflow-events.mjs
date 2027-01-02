// 모델을 실행하지 않는다. 실시간 계측과 저장된 P2 기록에 같은 기준을 적용한다.
import path from 'node:path';

export const credits = u =>
  (200*(u.inputTokens-u.cachedInputTokens) + 10*u.cachedInputTokens + 1000*u.outputTokens)/1e6;

export function budgetStop(u, previousTokens = 0, previousCredits = 0, finalAnswer = false) {
  const total = u?.totalTokens;
  if (!u || ![total,u.inputTokens,u.cachedInputTokens,u.outputTokens].every(n=>Number.isSafeInteger(n) && n>=0) ||
      u.cachedInputTokens > u.inputTokens || total !== u.inputTokens+u.outputTokens) return 'meter';
  const cost = credits(u) + previousCredits;
  if (total+previousTokens >= 600000 || total >= 150000 || cost >= 49.35) return 'limit';
  // 최종 답변을 이미 받았으면 다음 호출 예상치만 제외한다. 실제 한도와 계측은 계속 검사한다.
  if (finalAnswer) return;
  const next = Number.isSafeInteger(u.next) && u.next > 0 ? u.next : total;
  if (total+Math.max(26000,Math.ceil(next*1.25)+6500) >= 150000 ||
      total+previousTokens+50000 > 600000 || cost > 44) return 'reserve';
}

export const isFinal = item => item.type === 'agentMessage' && item.phase === 'final_answer' &&
  (!item.status || item.status === 'completed') &&
  typeof item.text === 'string' && !!item.text.trim();

// 원래 종료 상태와 산출물 판정을 따로 보존한다. 예약분 중단 이후에 나온 답변은 인정하지 않는다.
export function classifyTrial(record, grade, previousTokens = 0, previousCredits = 0) {
  const {status, stop, items, calls, usage} = record;
  const final = items?.at(-1);
  const meter = calls?.at(-1);
  const measured = !!meter && !!usage && ['totalTokens','inputTokens','cachedInputTokens','outputTokens']
    .every(k=>meter[k] === usage[k]) && !budgetStop(usage,previousTokens,previousCredits,true);
  const afterAnswer = stop === 'reserve' && status === 'interrupted' && final && measured &&
    final.ms < meter.ms && budgetStop({...meter,next:meter.totalTokens-(calls.at(-2)?.totalTokens ?? 0)},
      previousTokens,previousCredits) === 'reserve';
  const completed = !!final && isFinal(final) && !record.error && measured &&
    ((!stop && status === 'completed') || !!afterAnswer);
  return {status, stop, completed, success:completed && !!grade?.fixed && grade.public &&
    grade.regression && grade.checks > 0 && grade.pass === grade.checks};
}

// PowerShell이 기록한 -Command 래퍼만 벗긴다. 명령은 실행하지 않고 같은 셸에서 앞서
// 지정한 리터럴 경로만 해석한다. 다른 명령의 종료 코드를 각 호출에 일괄 적용하지 않는다.
export function toolCalls(command, root) {
  const script = command.replace(/^.*?\s-Command\s+/i,'').replace(/^["']|["']$/g,'')
    .replace(/\\+["']/g,'"').replace(/["']{2,}/g,'"').replaceAll('\\','/');
  const calls = [], variables = new Map();
  const parts = script.split(/[;\r\n|]+/).map(s=>s.trim()).filter(Boolean);
  for (const part of parts) {
    const assignment = /^\$(\w+)\s*=\s*(.*)$/.exec(part);
    if (assignment) {
      const key = assignment[1].toLowerCase();
      variables.delete(key);
      const value = /^["']([^"'$]+)["']$/.exec(assignment[2]);
      if (value) variables.set(key,value[1]);
      continue;
    }
    const node = /^(?:&\s*)?node(?:\.exe)?\s+(?:["']([^"']+)["']|(\S+))\s+(.*)$/i.exec(part);
    if (!node) continue;
    const file = (node[1] ?? node[2]).replace(/^\$(?:\{(\w+)\}|(\w+))(?=\/)/,
      (raw,a,b)=>variables.get((a||b).toLowerCase()) ?? raw);
    const name = /\/(search|context)\.mjs$/i.exec(file)?.[1]?.toLowerCase();
    if (!name) continue;
    const operation = name === 'context' ? 'context' :
      /(?:^|\s)--open(?:[=\s]|$)/.test(node[3]) ? 'open' :
      /(?:^|\s)--query(?:[=\s]|$)/.test(node[3]) ? 'search' : 'other';
    const installed = path.relative(path.join(root,'scripts',name+'.mjs'),file) === '';
    calls.push({operation,installed,compound:parts.length>1});
  }
  return calls;
}
