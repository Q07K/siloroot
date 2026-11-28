// 문서 속성(type, status)에 쓸 수 있는 값. 뷰어의 속성 점검과 마이그레이션이 같이 쓴다.
// 약속은 metadata-guide.md에 있다. 값을 바꾸면 두 곳을 같이 고친다.
export const VOCAB = {
  // 객체 종류
  idea: ['아이디어', '진행 중', '보류', '접음', '완료'],
  study: ['검증 전', '부분', '통과'],
  decision: ['제안', '확정', '바뀜'],
  project: ['진행 중', '보류', '완료'],
  // 모양 3 프로젝트의 공유 영역과 개인 영역(lib/layout.mjs)
  issue: ['열림', '보류', '해결', '안 고침'],
  design: ['제안', '확정', '바뀜'],
  roadmap: ['사용 중', '제안', '확정', '진행 중', '완료', '접음'],
  // 모양 4
  requirement: ['시작 전', '진행 중', '완료', '접음'],
  plan: ['제안', '확정', '진행 중', '완료', '접음'],
  architecture: ['사용 중'],
  convention: ['제안', '사용 중', '바뀜', '폐기'],
  source: ['사용 중', '보관'],
  // 문서 종류
  guide: ['사용 중', '보관'],
  index: ['사용 중', '보관'],
  ledger: ['사용 중', '보관'],
  log: ['사용 중', '끝남'],
  note: ['사용 중', '보관'],
  // 뷰어에서 생기는 객체
  feedback: ['대기', '진행 중', '완료', '안 함'],
  rule: ['제안', '승인', '거절', '반영'],
  trait: ['제안', '승인', '거절', '반영'],
};

// 뷰어 문서 머리에 보일 type 이름. 값을 더하면 VOCAB와 같이 더한다(test/build.test.mjs가 빠진 것을 잡는다)
export const TYPE_LABEL = {
  idea: '아이디어', study: '공부 노트', decision: '결정', project: '프로젝트', issue: '이슈', design: '설계', roadmap: '로드맵',
  requirement: '요구사항', plan: '구현 계획', architecture: '시스템 개요', convention: '컨벤션', source: '원자료',
  guide: '안내', index: '목록', ledger: '장부', log: '기록', note: '메모', feedback: '피드백', rule: '규칙 후보', trait: '정보 후보',
};
