#!/usr/bin/env node
import fs from 'node:fs';
import { compare, guard, projectAt, snapshot, authorityFor } from '../lib/decision-guard.mjs';
import { sharedOutput } from '../lib/share-check.mjs';
import { policyBase, sameRules } from '../lib/decision-approval.mjs';

const help = [
  'node scripts/guard.mjs snapshot <프로젝트>  (작업 전 기준 JSON을 표준 출력으로 보냅니다)',
  'node scripts/guard.mjs check <프로젝트> [신뢰하는 기준 JSON 파일]',
  '작업 밖에 보관한 기준으로 원본 변경과 새 확정을 확인합니다. 기준을 생략하면 현재 구현만 검사합니다.',
  '두 플러그인은 세션의 첫 편집·셸 호출 등에서 기준을 고정합니다. 이후 메시지와 압축으로 초기화하지 않습니다.',
  '승인자는 에이전트 밖에서 신뢰하는 설치본의 node scripts/decision.mjs --help를 확인하세요.',
  '등록 후에는 새 세션에서도 서명한 기준을 확인합니다. 별도 기준 파일을 주면 그 차이도 함께 검사합니다.',
  'recheck는 연결된 문서 표의 값이 코드에서 사라진 행입니다. 의미상 충돌은 직접 대조하세요.',
  '공유 문서에 선언한 적용 범위는 그대로 둡니다. 선택 설정 .siloroot/guard.json 예시',
  JSON.stringify({version:1,checks:[
    {rule:'shared/decisions/limit.md',target:'src/config.json',keys:['limits','rows'],equals:3000},
    {rule:'shared/decisions/theme.md',target:'src/theme.css',contains:'--accent: #475569;'},
    {rule:'shared/decisions/deps.md',target:'src/main.js',excludes:'legacy-library'},
  ]},null,2),
  '문자열은 대소문자를 구분합니다. keys는 JSON 경로입니다. 명령이나 정규식은 실행하지 않습니다.',
  '종료 코드 0 검사 통과, 2 검사 불가, 4 검토 필요, 5 구현 검사 없음',
].join('\n');

async function main() {
  const [mode,root,file,...extra] = process.argv.slice(2);
  if (!mode) {
    const chunks = [];
    for await (const chunk of process.stdin) chunks.push(chunk);
    const input = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    const result = await guard(input);
    if (result) console.log(JSON.stringify(result));
    return;
  }
  if (mode === '--help') return console.log(help);
  if (!root || !['snapshot','check'].includes(mode) || extra.length || (mode === 'snapshot' && file))
    throw Error('arguments');
  const cfg = projectAt(root);
  if (!cfg) throw Error('no project');
  const authority = authorityFor(cfg);
  const now = await snapshot(cfg);
  if (mode === 'snapshot') {
    if (authority && !sameRules(authority,now)) throw Error('unapproved changes');
    return console.log(JSON.stringify(now));
  }
  const base = file ? JSON.parse(fs.readFileSync(file,'utf8').replace(/^\uFEFF/,'')) : policyBase(now,authority);
  const result = compare(base,now);
  if (authority) {
    result.approval = {revision:authority.revision, matches:sameRules(authority,now)};
    if (!result.approval.matches) result.status = 'review';
  }
  console.log(JSON.stringify(sharedOutput({...result,baseline:!!file || !!authority})));
  if (result.status === 'review') process.exitCode = 4;
  else if (!result.checked) process.exitCode = 5;
}

try { await main(); }
catch {
  console.error('[SiloRoot] 검사 불가. 프로젝트, 기준 파일과 .siloroot/guard.json을 확인하세요. --help로 사용법을 볼 수 있습니다.');
  process.exitCode = 2;
}
