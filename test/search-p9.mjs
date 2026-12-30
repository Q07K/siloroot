// 같은 제목의 제안과 요구사항 등 문서 종류를 명시한 질문을 포함한다.
export const primaryCases = {
  start:349, size:24,
  real:[
    ...[
      ['세션 시작 컨벤션 초기 구상','ideas/conventions-on-session-start'],
      ['세션 시작 컨벤션 기능 명세','requirements/conventions-on-session-start'],
      ['새 점과 새 선을 다음 메시지까지 남기기 아이디어','ideas/persistent-new-marks'],
      ['작업 규칙과 답의 근거를 구분하는 제안','ideas/task-context'],
      ['문서 화면과 옆 패널을 한 문서 뷰로 쓰는 설계서','design/unified-doc-view'],
      ['업데이트를 update와 migrate로 나누는 설계안','design/update-split-design'],
      ['AI와 뷰어 문서 검색 설계서','design/document-search'],
      ['AI와 뷰어 문서 검색 통일 결정 기록','decisions/document-search'],
      ['업데이트 장치 1단계 작업 계획','plans/update-migration-decision-plan'],
      ['문서 뷰 머리의 속성과 연결 개수 단추 결정문','decisions/doc-view-header-links'],
      ['Claude Code 검색 도구가 문서를 못 찾는 이슈','issues/grep-misses-siloroot'],
      ['폐기된 안을 제외할 때 확정 문서 누락 이슈','issues/search-excluded-status'],
    ].map(([query,file])=>({query,question:query,path:'shared/'+file+'.md',kind:'document'})),
    ...[
      ['문서 1,820개로 입력 한 번을 시험했을 때 본문 재사용 방식은 몇 ms였어?',24,'9.0ms'],
      ['문서 4,550개에서 그래프 검색 결과는 몇 개였어?',25,'2100개'],
      ['입력 시간을 비교할 때 각 방식의 예열 횟수와 중앙값을 낸 횟수는?',29,'3회, 13회'],
      ['본문을 재사용한 실험에서 문서 4,550개의 최초 변환에 따로 든 시간은?',31,'201ms'],
    ].map(([question,line,value])=>({query:'뷰어 검색',question,path:'shared/issues/viewer-search-scale.md',line,value,kind:'fact'})),
  ],
  fixtures:[
    ['산매화 서점','산매화 서점에서 새로 빌릴 수 있는 책은 몇 권이야?','반납은 한 번에 12권까지, 대출 한도는 5권이다.','5권'],
    ['초록달 창고','초록달 창고의 여름 운송 온도는?','여름 운송 온도는 6도다.',null,'여름 운송 온도는 4도다.'],
    ['아람 전시관','아람 전시관의 일요일 단체 입장료는?','일요일 개인 입장료는 8천원이다. 단체 입장은 미리 예약한다.'],
    ['송림 전송','송림 전송의 재시도 간격은?','재시도 한도는 6회, 간격은 35초다.','35초'],
    ['홍매 도서실','홍매 도서실의 주말 반납 마감 시각은?','평일 반납은 17시까지다. 주말에는 창구에 반납한다.'],
    ['비늘 분석기','비늘 분석기의 정식 시험에서 파일 수는?','예비 시험 파일 수는 167개, 정식 시험 파일 수는 371개다.','371개'],
    ['파란별 극장','파란별 극장의 평일 환불 비율은?','평일 환불 비율은 60%다.',null,'평일 환불 비율은 80%다.'],
    ['남새 캠프','남새 캠프의 여름 학기 수강 정원은?','겨울 학기 수강 정원은 22명, 여름 학기 수강 정원은 18명이다.','18명'],
  ],
};
