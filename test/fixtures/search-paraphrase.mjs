// 정답이 문장에 있는 경우와 현장 표현을 별도 이슈 또는 용어집에서 써 온 경우를 구분한다.
import path from 'node:path';
import fs from 'node:fs';

const rows=[
 ['원예','점적 관수','화분 물주기','화분이 말라 보이면 언제 물을 줄까?','마른 화분','토양 수분',32,'미만','우천 예보',false],
 ['우편','수취인 재배달','택배 다시 보내기','못 받은 택배를 다시 보내 주는 때는?','택배 재시도','누적 방문',3,'이하','주소 오류',false],
 ['전시','회차 입장','전시장 줄 서기','전시장에 줄을 선 사람을 언제 더 들이지?','관람객 들이기','잔여 정원',6,'이상','초대권',true],
 ['보관','장기 미접속 정리','묵은 계정 청소','한동안 안 쓰던 계정을 언제 치우지?','오래된 계정','휴면 일수',184,'초과','보존 요청',false],
 ['방송','다시보기 게시','지난 방송 올리기','지나간 방송을 언제 다시 볼 수 있게 해?','방송 다시 틀기','편집 진척률',97,'이상','권리 분쟁',false],
 ['산책','저녁 산책 추천','저녁 산책','저녁에 산책을 권하는 건 언제야?','밤에 걷기','체감 지수',24,'이하','우선 알림',true],
 ['수선','피복 수선 접수','옷 기우기','해진 옷을 기워 달라고 하면 언제 받아 줘?','해진 옷','손상 길이',19,'미만','전담 의뢰',true],
 ['운영','대관 취소 환급','모임방 돈 돌려주기','모임방을 안 쓰게 되면 돈을 돌려줘도 돼?','예약한 방 환불','개시 전 일수',8,'이상','무상 대관',false],
 ['공방','공방 야간 개장','공방 연장','공방 문을 늦게까지 열어 두는 때는?','늦게까지 작업','신청 인원',17,'초과','휴관일',false],
 ['음식','잔여분 이월','남은 빵 보관','팔다 남은 빵을 내일도 써도 되나?','남은 빵','경과 시간',5,'이하','별도 승인',true],
 ['기록','필름 디지털화','옛 사진 옮기기','옛날 사진을 컴퓨터로 옮기는 건 언제 가능해?','옛 사진 전산화','보존 등급',4,'미만','공공 기증',true],
 ['이동','자전거 야외 대여','자전거 빌리기','밖에서 자전거를 빌려도 되는 때는?','두 바퀴 빌리기','노면 지수',71,'이상','정비 통제',false]
];
export const cases=rows.map(([domain,goal,alias,question,query,input,cut,comparison,flag,lift],i)=>{
  const key='task'+String.fromCharCode(97+i),rel='shared/decisions/rule-'+(127+i*89%613)+'.md';
  const line=8+(i*3)%5,op=({'미만':'<','이하':'<=','초과':'>','이상':'>='})[comparison];
  const rule=goal+' 기준은 '+input+' '+cut+' '+comparison+'이다. '+flag+' 시에는 수치와 관계없이 '+(lift?'허용':'차단')+'한다.';
  return {i,key,domain,goal,alias,question,query,input,cut,op,flag,lift,line,rel,rule,kind:['연결','연결','제목','용어집','연결','제목'][i%6]};
});
export const spec=i=>cases[i];

export function setup(root){
  const save=(file,body)=>{
    const f=path.join(root,file);fs.mkdirSync(path.dirname(f),{recursive:true});fs.writeFileSync(f,body,{flag:'wx'});
  };
  const doc=(rel,type,status,body,meta=[])=>save('.siloroot/'+rel,['---','type: '+type,'status: '+status,...meta,'---',...body,''].join('\n'));
  save('.siloroot/config.json',JSON.stringify({version:1,port:4180,layout:'wrapped',mode:'project',plugin:'0.8.19',schema:4}));
  doc('shared/conventions/glossary.md','convention','사용 중',['# 사용자 표현','| 용어 | 별칭 |','| --- | --- |',
    ...cases.filter(c=>c.kind==='용어집').map(c=>'| '+c.goal+' | '+c.alias+' |')]);
  for(const c of cases){
    save('src/'+c.key+'.mjs','export function allow(x, flag) { return x > 0; }\n');
    const prefix=['# '+c.goal,'','## 적용','- 담당 부서의 원본 자료를 사용한다.','- 판정 전 단위를 확인한다.','- 비어 있는 값은 담당자에게 문의한다.','- 승인 결과는 당일 기록한다.'].slice(0,c.line-5);
    doc(c.rel,'decision','확정',[...prefix,'- '+c.rule,'- 판정 이력을 대장에 남긴다.']);
    doc('shared/decisions/past-'+c.i+'.md','decision','폐기',[...prefix,'- '+c.rule.replace(String(c.cut),String(c.cut+7))]);
    doc('shared/issues/help-'+c.i+'.md','issue','해결',['# '+c.alias+' 문의','- '+c.alias+' 안내가 기존 화면과 달랐음.',
      c.kind==='연결'?'- 처리 방침은 `'+c.rel+'`에 있음.':'- 안내 문구를 고쳤음.']);
    for(let k=0;k<51;k++){
      const other=cases[(c.i+1+k%11)%12];
      doc('shared/history/h-'+(c.i*51+k)+'.md','decision',k%4?'폐기':'확정',[
        '# '+(k%3?c.goal:c.domain)+' 집계 '+k,
        '- '+(k%2?other.input:c.input)+' 항목을 '+(k*3+8)+'건 조사함. '+other.flag+' 기록도 함께 확인함.',
        '- 행정 통계에만 사용한다.'
      ]);
    }
  }
}
