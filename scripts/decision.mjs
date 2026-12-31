#!/usr/bin/env node
// 이 명령은 훅에 등록하지 않는다. 신뢰하는 설치본을 별도 사용자 터미널에서 실행한다.
import {operator,confirmReview,show,display} from '../lib/approval-terminal.mjs';
import { projectAt } from '../lib/decision-guard.mjs';
import { approvalDir, approvedState } from '../lib/decision-approval.mjs';
import { approve, enroll, enrollment, reviewChange } from '../lib/decision-reviewer.mjs';

const help = [
  'node scripts/decision.mjs status <프로젝트>',
  'node scripts/decision.mjs enroll <프로젝트>',
  'node scripts/decision.mjs approve <프로젝트> <문서 경로> <초안 경로>',
  '예시  node scripts/decision.mjs approve . shared/decisions/limit.md proposals/limit.md',
  '',
  '에이전트가 수정할 수 없는 설치본과 별도 사용자 터미널을 사용하세요.',
  '처음에는 status로 저장 위치를 확인하세요. 그 폴더를 에이전트가 쓸 수 없도록 분리한 뒤',
  '기존 원본과 검사 설정을 검토하고 enroll로 등록하세요. 승인 암호는 복구할 수 없습니다.',
  '등록한 기준은 이 컴퓨터의 사용자 계정과 프로젝트에만 적용됩니다.',
  'approve는 기존 확정 문서 한 건을 같은 종류와 상태의 전체 초안으로 교체합니다.',
  '문서 경로는 문서 뿌리 기준이며 초안은 프로젝트 기준의 별도 마크다운 파일입니다.',
  '변경 전후를 직접 비교하고 화면의 확인 문구와 등록한 암호를 입력하세요.',
  '대화, 도구 인자, 환경 변수 또는 프로젝트 파일에 승인 암호를 넣지 마세요.',
  '검사 설정 변경, 삭제, 이동, 새 확정은 이 절차로 허용하지 않습니다.',
].join('\n');

async function main() {
  const [mode,root,target,draft,...extra] = process.argv.slice(2);
  if (!mode || mode === '--help') return console.log(help);
  if (!root || !['status','enroll','approve'].includes(mode) || extra.length ||
      (mode==='approve' ? !target || !draft : target !== undefined)) throw Error('arguments');
  const cfg = projectAt(root);
  if (!cfg) throw Error('project');
  if (mode==='status') {
    const state = approvedState(cfg);
    return console.log(JSON.stringify({project:cfg.root,store:approvalDir(cfg.root),
      registered:!!state,revision:state?.revision,head:state?.head}));
  }
  operator();
  const first = mode==='enroll';
  const review = first ? await enrollment(cfg) : await reviewChange(cfg,target,draft);
  console.log('프로젝트',show(cfg.root));
  if (first) {
    console.log('최초 등록할 기준과 검사 설정 지문',show(review.record));
  } else {
    console.log('교체 대상',show(target),'초안',show(draft));
    console.log('--- 기존 원본 ---');
    display(review.original);
    console.log('--- 변경 후 전체 내용 ---');
    display(review.proposed);
    console.log('--- 검토 끝 ---');
    console.log('교체 대상',show(target));
  }
  const result=await confirmReview(review.confirmation,first,(answer,password)=>
    first ? enroll(cfg,answer,password) : approve(cfg,target,draft,answer,password));
  console.log(JSON.stringify(result));
}

try { await main(); }
catch {
  console.error('[SiloRoot] 승인 확인 실패. 별도 사용자 터미널, 등록 상태, 원본과 초안을 확인하세요. --help로 사용법을 볼 수 있습니다.');
  process.exitCode = 2;
}
