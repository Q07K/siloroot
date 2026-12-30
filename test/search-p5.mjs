// 문서 종류와 버전 질문. 목표 경로와 행은 검색 요청에 넣지 않는다.
const documents = rows => rows.map(([query,name])=>({query,question:query,path:'shared/'+name+'.md',kind:'document'}));
const facts = rows => rows.map(([query,question,name,line])=>({query,question,path:'shared/issues/'+name+'.md',line,kind:'fact'}));
export const roles = [
  ...documents([
    ['깃허브 페이지 채택 근거','decisions/docs-site-vitepress'],
    ['가이드 사이트 기능 요구사항','requirements/docs-site'],
    ['한 문서 뷰 작업 순서','plans/unified-doc-view'],
    ['문서 뷰 통일 결정 기록','decisions/unify-doc-view'],
    ['홈 그래프 작업 공간 오가기 설계안','design/home-graph-and-workspace-jump'],
    ['읽는 문서 흔적 구현 단계','plans/live-reading-graph-decision-plan'],
    ['기존 문서 가져오기 기능 명세','requirements/existing-docs-import'],
    ['확인한 문서 수 중복 집계','issues/trail-document-count'],
  ]),
  ...facts([
    ['범례 클러스터','클러스터를 꺼도 영토가 남는 문제는 몇 버전부터 있었어?','hidden-cluster-territory',14],
    ['그래프 실시간','폴더 원에 f를 넣어 고친 건 어느 버전으로 내보냈어?','graph-live-update-broken',24],
    ['문서 수','경로별로 세고 전체 기록 수는 유지하는 수정은 몇 버전이야?','trail-document-count',26],
    ['자동 업데이트','autoUpdate가 null로 나온 당시 실행한 판은 몇 버전이야?','update-autoupdate-unknown',12],
    ['Codex 훅','캐시가 바뀌고 훅 6개가 모두 untrusted였던 건 몇 버전이야?','codex-support-missing',21],
    ['사용 기록','홈 문서 집계를 entriesFromHook으로 고친 건 몇 버전으로 내보냈어?','metrics-doc-detection',30],
    ['그래프 성능','선과 점 사이 띄우기의 첫 후보를 고친 배포 버전은?','graph-scale-limit',55],
    ['하위 폴더','팀에 들이기를 막아 둔 버전은 뭐야?','subfolder-git-exclude',15],
  ]),
];
export const versions = [
  ['새봄 지도','새봄 지도에서 축척 변경 오류는 몇 버전부터 발생했어?','축척 변경 오류는 창을 축소하면 발생한다.\n2.3.1부터 발생했다.\n2.4.0에서 수정했다.','2.3.1'],
  ['솔빛 알림','솔빛 알림에서 중복 발송을 고친 버전은?','중복 발송은 1.1.0부터 생겼다.\n1.1.2에서 수정했다.','1.1.2'],
  ['겨울 달력','겨울 달력의 인쇄 기능을 추가한 버전은?','3.0.0에서 미리 보기를 추가했다. 인쇄 기능은 계획 중이다.'],
  ['구름 사진','구름 사진의 저장 오류가 생긴 건 어느 버전부터야?','저장 오류가 생긴 건 4.8.0부터다.','4.8.0'],
  ['나무 통계','나무 통계의 집계 중복을 해결한 판은 몇 버전이지?','집계 중복은 6.0.0부터 발생했다. 아직 해결하지 못했다.'],
  ['모래 계산기','모래 계산기의 반올림 오류를 고친 버전은?','반올림 오류를 고친 버전은 2.1.3이다.',null,'반올림 오류를 고친 버전은 2.1.4이다.'],
  ['별빛 검색','별빛 검색의 정렬 오류는 언제부터야? 버전으로 답해줘.','정렬 오류는 1.8.2부터 생겼다.\n1.9.0에서 고쳤다.','1.8.2'],
  ['노을 메일','노을 메일의 배달 지연은 몇 버전부터야?','배달 지연은 5.1.0에서 고쳤다. 처음 발생한 버전은 확인하지 못했다.'],
];
// P5 검색기와 응답을 고정한 뒤 추가한 16문항.
export const unseen = [
  ...documents([
    ['업데이트 나누기 작업 순서','plans/update-split-plan'],
    ['연결 그래프 영토 기능 명세','requirements/connection-graph-areas'],
    ['문서 자리 다시 짜기 설계안','design/doc-slots'],
    ['상주 검색 상태 제외 결정 기록','decisions/resident-search'],
    ['읽는 문서 흔적 설계서','design/live-reading-graph-decision-design'],
    ['Codex 지원 안됨','issues/codex-support-missing'],
  ]),
  ...facts([
    ['Codex 지원','훅을 건너뛰고 Windows 오류가 남았을 때 사라져 있던 캐시는 몇 버전이야?','codex-support-missing',20],
    ['그래프 규모','연결 없는 문서 10만 개에서 500개만 표시했을 때 첫 화면까지 몇 초였어?','graph-scale-limit',83],
    ['플러그인 업데이트','설치 기록에 적혀 있던 버전은 뭐야?','plugin-update-not-detected',14],
    ['자동 업데이트','PR #71을 머지해 내보낸 판은 어느 버전이야?','update-autoupdate-unknown',32],
  ]),
  ...[
    ['그래프 재열기','두 시험본을 비교할 당시 공개 버전은 뭐였어?','graph-reopen',11],
    ['검색 설치본','두 앱의 설치를 검증할 때 스키마 4를 유지한 매니페스트는 몇 버전이야?','search-release',56],
  ].map(([query,question,name,line])=>({query,question,path:'shared/decisions/'+name+'.md',line,kind:'fact'})),
];
export const unseenRules = [
  ['단풍 수첩','단풍 수첩에서 동기화가 끊기는 문제를 해결한 버전은?','동기화가 끊기는 문제는 1.9.0부터 생겼다.\n2.0.1에 해결됐다.','2.0.1'],
  ['백조 방송','백조 방송의 음성 지연은 몇 버전부터 발생했어?','음성 지연 보고가 들어왔다.\n4.2.3부터 발생함.\n4.2.8에서 해결함.','4.2.3'],
  ['여름 라디오','여름 라디오의 채널 편집은 몇 버전에서 고쳤어?','채널 편집 문제는 조사 중이다.\n음량 조절은 3.2.0에서 수정했다.'],
  ['비단 시계','비단 시계에서 알람 누락이 처음 발생한 버전은?','알람 누락은 7.0.1부터 발생했다.',null,'알람 누락은 7.0.2부터 발생했다.'],
];
