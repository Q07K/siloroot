// P4 구현 전 선정. 검색 대상과 질문만 엔진으로 넘기고 목표 파일과 행은 채점에 쓴다.
const documents = rows => rows.map(([query,name])=>({query,question:query,path:'shared/'+name+'.md',kind:'document'}));
const facts = rows => rows.map(([query,question,name,line])=>({query,question,path:'shared/'+name+'.md',line,kind:'fact'}));
export const originals = documents([
  ['홈 문서 집계 누락','issues/metrics-doc-detection'],
  ['드래그 후 화면 멈춤','issues/drag-release-lag'],
  ['검색 평가 밀림','issues/search-evaluation-crowding'],
  ['한글 제목 링크 오류','issues/docs-site-korean-anchor'],
  ['연결 탭 성능','decisions/graph-tab-performance'],
  ['컨벤션 읽기 누락','issues/ai-skips-reading-knowledge'],
  ['빈 클러스터 표시','decisions/slot-readme-and-empty-clusters'],
  ['색인 저장 용량','issues/search-index-capacity'],
]);

export const realQuestions = facts([
  ['플러그인 버전 감지','설치된 판과 비교했을 때 당시 최신판은 몇 버전이었어?','issues/plugin-update-not-detected',15],
  ['드래그 지연','노드를 피하도록 곡선을 다듬는 작업은 한 번에 몇 ms 이하로 나눠?','issues/drag-release-lag',23],
  ['검색 색인','문서 10만 개 중 하나를 찾을 때 원문을 다시 읽지 않아도 중앙값이 몇 초였어?','issues/search-index-capacity',15],
  ['연결 탭 성능','노드가 400개 이상일 때 초기 배치 반복은 몇 회에서 몇 회로 줄었어?','decisions/graph-tab-performance',19],
  ['뷰어 검색','기록하기 직전 시험한 문서 수는 몇 개였어?','issues/viewer-search-scale',15],
  ['우회 표현','수치 이름과 예외 대상을 빼면 12개 중 몇 개를 찾았어?','issues/search-indirect-limits',13],
  ['검색 응답','기본 첫 쪽보다 넓게 다섯 후보를 대조하는 옵션은?','decisions/search-evidence-budget',17],
  ['검색 단위','같은 제목을 가진 채택 문서를 최대 몇 개 다시 검사해?','decisions/search-field-verification',15],
]);

export const rules = [
  ['푸른 도서관','푸른 도서관의 대출 한도는?','반납 한도는 9권이다. 대출은 창구에서 신청한다.'],
  ['구름 체육관','구름 체육관의 야간 정원은?','야간 정원은 20명이다.\n주간 정원은 40명이다.',null,'야간 정원은 25명이다.\n주간 정원은 40명이다.'],
  ['마루 공연장','마루 공연장의 환불 기한은?','예매 기한은 3일이다. 환불 기한은 7일이다.','7일'],
  ['동백 학원','동백 학원의 평일 등록비는?','평일 등록비는 1만원이다.\n주말 등록비는 2만원이다.','1만원','평일 등록비는 10,000원이다.\n주말 등록비는 3만원이다.'],
  ['단비 도서실','단비 도서실에서 한 번에 빌릴 수 있는 최대 권수는?','반납은 한 번에 최대 20권이다. 대출은 신분증을 지참한다.'],
  ['시내 미술관','시내 미술관의 폐장 시각은?','개장 시각은 10시다.\n폐장 시각은 17시다.',null,'개장 시각은 10시다.\n폐장 시각은 19시다.'],
  ['산호 강당','산호 강당의 환불 마감일을 알려줘.','접수 마감일은 금요일이다. 환불 신청은 온라인으로 한다.'],
  ['연꽃 문화원','연꽃 문화원의 환불 마감일은?','접수 마감일은 목요일이다. 환불 마감일은 일요일이다.','일요일'],
];

// 엔진과 답변 형식을 고정한 뒤 선정함. 첫 실행 결과를 그대로 집계한다.
export const additional = [
  ...documents([
    ['영토 겹침 브라우저 멈춤','issues/territory-overlap-freeze'],
    ['사용 기록 문서 수 중복','issues/trail-document-count'],
    ['한글 줄바꿈 오류','issues/docs-site-korean-wrap'],
    ['고친 문서 흔적 누락','issues/trail-misses-scripts'],
  ]),
  ...facts([
    ['그래프 실시간 반영','영토가 들어오면서 폴더 원에 f가 없어 오류가 생긴 건 몇 버전부터야?','issues/graph-live-update-broken',20],
    ['메시지 훅','셸 생성에서 Node.js 호출 직전까지 중앙값이 몇 ms였어?','decisions/prompt-workers',24],
    ['연결 화면 문서 수','같은 문서를 두 개로 센 사례에서 본문과 제목은 각각 몇 행이야?','issues/trail-document-count',15],
    ['색인 갱신','약 150.6MB를 다시 저장하던 시험에서 삭제 시 몇 초가 걸렸어?','issues/search-index-capacity',16],
  ]),
];
export const additionalRules = [
  ['오동 서가','오동 서가에서는 한 번에 몇 권을 반납할 수 있어?','대출은 4권까지 된다. 반납은 무인함에서 한다.'],
  ['가람 공방','가람 공방의 재료비를 알려주세요.','등록비는 2만원이다. 재료비는 7천원이다.','7천원'],
  ['봄날 미술관','봄날 미술관의 휴관일은?','휴관일은 화요일이다.\n입장료는 5천원이다.',null,'휴관일은 토요일이다.\n입장료는 5천원이다.'],
  ['한별 창고','한별 창고의 보관 기간은?','보관 기간은 2시간이다.\n운반 시간은 15분이다.','2시간','보관 기간은 120분이다.\n운반 시간은 20분이다.'],
];
