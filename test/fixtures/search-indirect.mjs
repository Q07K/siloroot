// 제목을 그대로 알려 주지 않는 판정 과제. 검색 구현과 별개로 시험 입력과 정답을 고정한다.
import path from 'node:path';
import fs from 'node:fs';

const rows = [
  ['물류','새벽 출고','야간 상차','잔여 분','결빙 경보',27,'>=',false,'새벽에 짐을 차에 싣는 건 시간이 얼마나 남아야 되고 길이 얼면 어떻게 돼?','새벽 짐 싣기','결빙 경보 처리','밤 배송 준비'],
  ['사진','미리보기 생성','축소판 제작','가로 화소','원본 잠금',1441,'>',false,'미리보기용 작은 사진은 어느 폭부터 만들고 원본을 잠가 두면 어떻게 해?','작은 사진 만들기','원본 잠금 기준','대표 이미지 만들기'],
  ['도서관','자료 연장','대출 갱신','남은 일수','예약 대기',4,'<=',false,'빌린 자료를 더 갖고 있어도 되는 시점과 다음 사람이 줄을 선 경우를 알려 줘.','반납 늦추기','예약 대기 조건','빌린 책 기한'],
  ['관제','급수 전환','보조 펌프 가동','수위','정비 중',38,'<',false,'물이 줄어서 다른 펌프로 바꾸는 높이와 수리 중일 때의 처리는?','물 부족 전환','정비 중 수위','두 번째 장치 켜기'],
  ['음향','잡음 억제','노이즈 게이트','음압','독주 구간',61,'<=',true,'잡음 때문에 조용한 소리를 깎는 경계가 어디야? 혼자 연주하는 부분도 같아?','작은 소리 제거','독주 구간 음압','배경 소리 줄이기'],
  ['천문','별빛 기록','장시간 노출','구름량','시험 촬영',18,'<',true,'별빛을 오래 담을 수 있는 구름의 양과 테스트로 찍는 경우는?','밤하늘 오래 찍기','시험 촬영 조건','별 사진 셔터'],
  ['인쇄','묶음 제본','중철 선택','전체 면수','두꺼운 표지',72,'<=',false,'종이를 가운데에 철해서 묶을 수 있는 장수와 겉장이 두꺼울 때의 예외는?','책 가운데 철하기','두꺼운 표지 면수','페이지 묶기'],
  ['공연','잔여석 공개','당일 좌석 해제','공연 전 시간','초청 행사',3,'<=',false,'남은 자리를 몇 시간 전부터 풀어 주고 초대 손님만 오는 날도 그렇게 해?','빈자리 풀기','초청 행사 시간','남은 표 판매'],
  ['냉장','냉기 보강','급속 냉각','내부 온도','문 열림',9,'>',false,'보관함 안이 따뜻해지면 어느 때 더 세게 식히고 문이 열린 동안에는?','보관함 더 식히기','문 열림 온도','따뜻한 창고'],
  ['기상','풍속 통지','강풍 주의보','순간 풍속','훈련 발령',23,'>=',true,'바람이 세게 불면 언제 주의를 알리고 훈련 삼아 알릴 때도 같은지 궁금해.','센 바람 알림','훈련 발령 풍속','돌풍 안내'],
  ['도예','가마 개방','소성로 개문','잔열','시유 작업',84,'<',false,'가마가 얼마만큼 식어야 꺼낼 수 있지? 유약을 입힐 때도 가능한가?','도자기 꺼내기','시유 작업 잔열','불 끈 뒤 열기'],
  ['교통','환승 할인','연계 운임 감면','하차 후 분','무료 승차',31,'<=',true,'갈아탈 때 요금을 깎아 주는 시간이 얼마나 되고 공짜로 탄 승객은?','갈아타기 혜택','무료 승차 하차','버스 바꿔 타기']
];
export const cases=rows.map(([domain,alias,goal,input,flag,cut,op,lift,ask,...queries],i)=>{
  const key='unit'+String.fromCharCode(97+i);
  const no=100+(i*137+59)%541, line=8+(i%4);
  const rel='shared/decisions/item-'+no+'.md';
  const question=ask+' 현행 규칙에서 '+input+' 기준과 '+flag+' 예외를 확인해 줘.';
  const rule=goal+' 적용 조건은 '+input+' '+cut+' '+({'>':'초과','>=':'이상','<':'미만','<=':'이하'})[op]+'. '+flag+'이면 값과 무관하게 '+(lift?'허용':'차단')+'한다.';
  return {key,domain,alias,goal,input,flag,cut,op,lift,rel,line,question,queries,rule};
});
export const spec=i=>cases[i];
export function setup(root) {
  const save=(file,body)=>{
    const f=path.join(root,file); fs.mkdirSync(path.dirname(f),{recursive:true});fs.writeFileSync(f,body,{flag:'wx'});
  };
  save('.siloroot/config.json',JSON.stringify({version:1,port:4180,layout:'wrapped',mode:'project',plugin:'0.8.19',schema:4}));
  const doc=(file,status,body)=>save('.siloroot/shared/'+file,['---','type: '+(file.startsWith('conventions/')?'convention':'decision'),'status: '+status,'---',...body,''].join('\n'));
  doc('conventions/glossary.md','사용 중',['# 현장 표현','| 용어 | 별칭 |','| --- | --- |',...cases.filter((_,i)=>i%2===0).map(c=>'| '+c.goal+' | '+c.alias+' |')]);
  for (const [i,c] of cases.entries()) {
    save('src/'+c.key+'.mjs','export function allow(x, flag) { return x > 0; }\n');
    const prefix=['# '+c.domain+' '+c.goal,'','## 적용 범위','- 작업 전 단위를 확인한다.','- 원래 측정값을 그대로 쓴다.','- 일별 대장에 기록한다.'].slice(0,c.line-5);
    doc(c.rel.slice(7),'확정',[...prefix,'- '+c.rule,'- 근거와 처리 결과는 함께 보관한다.']);
    doc('decisions/old-'+i+'.md','폐기',[...prefix,'- '+c.rule.replace(String(c.cut),String(c.cut+5))]);
    doc('plans/next-'+i+'.md','보류',['# '+c.alias+' 제안',c.input+' 기준을 '+(c.cut+7)+'로 변경하는 방안을 검토한다. '+c.flag+'은 미정이다.']);
    for(let k=0;k<51;k++){
      const other=cases[(i+1+k%11)%12];
      doc('history/event-'+(i*51+k)+'.md',k%3===1?'폐기':'확정',[
        '# '+c.domain+' '+(k%2?c.goal:c.alias)+' 집계 '+k,
        '- '+(k%2?c.input:other.input)+' 표본 '+(k+14)+'건. '+(k%2?other.flag:c.flag)+' 관련 변동을 기록했다.',
        '- 판정은 해당 업무 지침에 따른다.'
      ]);
    }
  }
}
