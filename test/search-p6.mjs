// 문서 수만 바꿔도 앞부분은 같은 자료가 되도록 고정한 규모별 평가.
import { createHash } from 'node:crypto';
import { parseFrontmatter, titleOf } from '../lib/documents.mjs';
import { make, filename, stamp } from './fixtures/search-experiments.mjs';

export const scaleCases = {
  start:269, size:32,
  real:[
    ...[
      ['저장 색인 재열기 결정 기록','decisions/graph-reopen'],
      ['기존 문서 가져오기 2단계 설계안','design/existing-docs-adoption'],
      ['홈 그래프 작업 공간 오가기 작업 순서','plans/home-graph-and-workspace-jump'],
      ['문서 자리 다시 짜기 기능 명세','requirements/doc-slots'],
    ].map(([query,file])=>({query,question:query,path:'shared/'+file+'.md',kind:'document'})),
    ...[
      ['저장 색인 재열기','첫 변경 확인에서 경로와 파일 지문은 최대 몇 초간 보관해?','graph-reopen',20],
      ['저장 색인 재열기','10만 개에서 첫 응답 중앙값이 몇 ms에서 몇 ms로 바뀌었어?','graph-reopen',41],
      ['연결 색인','표시 대상이 2천 개를 넘을 때 몇 퍼센트 미만으로 축소하면 원에 집계해?','graph-index-validation',20],
      ['연결 색인','설치본 측정에서 확대·축소와 노드 드래그는 각각 몇 초씩 측정했어?','graph-index-validation',32],
    ].map(([query,question,file,line])=>({query,question,path:'shared/decisions/'+file+'.md',line,kind:'fact'})),
  ],
  fixtures:[
    ['해오름 창고','해오름 창고의 보관 온도는?','운반은 10도, 보관 온도는 3도다.','3도'],
    ['오색 서점','오색 서점의 반품 기한은?','반품 기한은 21일이다.',null,'반품 기한은 28일이다.'],
    ['기린 강당','기린 강당의 야간 정원은?','주간 정원은 80명이다. 야간 개방은 사전 문의한다.'],
    ['송이 체육관','송이 체육관의 입장료는?','입장료는 6천원이다.','6천원'],
    ['산들 서가','산들 서가의 대출 한도는 몇 권이야?','반납은 제한이 없다. 대출 한도는 7권이다.','7권'],
    ['오월 학교','오월 학교의 등록비는 얼마야?','등록 절차는 온라인으로 안내한다. 교재비는 5천원이다.'],
    ['동쪽 공방','동쪽 공방의 평일 재료비는?','평일 재료비는 8천원이다.',null,'평일 재료비는 7천원이다.'],
    ['갈매기 학원','갈매기 학원의 환불 마감일은?','환불 마감일은 토요일이다.','토요일'],
    ['달무리 백업','달무리 백업의 보관 기간은?','보관 기간은 45일이다.','45일'],
    ['새잎 색인','새잎 색인의 갱신 주기는?','하루에 확인 가능한 문서는 800개다.'],
    ['금빛 연결','금빛 연결의 재시도 횟수는?','재시도 횟수는 4회다.',null,'재시도 횟수는 6회다.'],
    ['바다 검색','바다 검색의 대기 시간은?','대기 시간은 23초다.','23초'],
    ['하늬 전송','하늬 전송의 최대 파일 크기는?','최대 파일 크기는 28MB다.','28MB'],
    ['솔잎 배포','솔잎 배포의 실패 알림 담당자는?','검토 담당자는 산호다. 실패 알림을 게시한다.'],
    ['모란 분석','모란 분석의 처리 한도는?','처리 한도는 750건이다.',null,'처리 한도는 900건이다.'],
    ['다홍 보관','다홍 보관의 백업 주기는?','백업 주기는 18시간이다.','18시간'],
    ['다래 문고','다래 문고의 연체료는?','분실 보상금은 9천원이다. 연체 시 전화한다.'],
    ['단풍 공원','단풍 공원의 우천 시 폐장 시각은?','맑으면 21시, 우천 시에는 16시에 폐장한다.','16시'],
    ['초록 버스','초록 버스의 막차 시간은?','막차 시간은 23시다.',null,'막차 시간은 22시다.'],
    ['포도 도서실','포도 도서실의 반납 기한은?','반납 기한은 15일이다.','15일'],
    ['별똥별 극장','별똥별 극장의 환불 비율은?','예약 수수료는 7%다. 환불은 현장으로 문의한다.'],
    ['진달래 교육원','진달래 교육원의 휴무일은?','휴무일은 목요일이다.','목요일'],
    ['제비 물류','제비 물류의 배송비는?','배송비는 5천원이다.',null,'배송비는 4천원이다.'],
    ['청솔 연수원','청솔 연수원의 수강 정원은?','수강 정원은 48명이다.','48명'],
  ],
};

const topics = ['연결 그래프','화면 반응','검색 색인','자료 이관','설치 기록','문서 뷰','클러스터','읽는 문서 흔적',
  '사용 기록','저장 색인 재열기','자동 업데이트','연결 탭','가이드 사이트','문서 자리','변경 확인','브라우저'];
const attributes = ['대기 시간','반품 기한','등록비','막차 시간','보관 온도','정원','입장료','환불 기한','갱신 주기','재시도 횟수','대출 한도','배송비'];
const units = ['초','일','원','시','도','명','원','일','시간','회','권','원'];
export function fillScale(docs,size,fixtures) {
  const titles = [...new Set(fixtures.map(d=>d.title))];
  for (let i=0;docs.length<size;i++) {
    const path=filename(i), n=Math.floor(i/4), tag=stamp(i);
    let text;
    if (i%4===0) text=make(i);
    else if (i%4===1) {
      const a=topics[n%topics.length], b=topics[(Math.floor(n/topics.length)+3)%topics.length];
      text=['---','type: issue','status: 해결','---','# '+a+' 점검 '+tag,
        '## 재현 환경','별도 제품 '+tag+'의 '+b+' 실험. 버전 3.'+(n%19)+'.'+(n%37),
        '## 결과','- '+a+' 변경 뒤 '+b+' 점검에 '+(25+n%350)+'ms 소요. 대상 '+(500+n%5000)+'개.'].join('\n');
    } else {
      const name=titles[n%titles.length], branch=i%4===2, j=(Math.floor(n/titles.length)+n)%attributes.length;
      const title=branch ? name+' '+tag+' 지점' : name;
      const amount=1+n%19;
      text=['---','type: decision','status: '+(branch?'확정':'폐기'),'---','# '+title,
        branch?'## 지점 전용':'## 이전 규정 '+tag,
        '- '+title+'의 '+attributes[j]+' 기준은 '+amount+units[j]+'이다.',
        '- '+(branch?'이 지점에만 적용함.':'대체 규정이 나와 폐기함.')].join('\n');
    }
    const fm=parseFrontmatter(text);
    docs.push({path,text,title:titleOf(text,path,fm),fm,refs:[],hash:createHash('sha256').update(text).digest('hex')});
  }
}
