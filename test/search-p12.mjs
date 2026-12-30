import assert from 'node:assert/strict';

// 기존 444문항 뒤에 원문 선택과 실험 범위 문항을 붙인다.
export function retryCases() {
  const key=[];
  const added=new Map();
  const newDoc=(file,type,status,title,body,ref='')=>{
    const p='shared/'+type+'s/checks/'+file+'.md';
    assert.ok(!added.has(p));
    added.set(p,['---','type: '+type,'status: '+status,...(ref?['related: ['+ref+']']:[]),'---','# '+title,body].join('\n'));
    return p;
  };
  const add=(query,question,path,kind,value)=>key.push({query,question,path,kind,value,id:key.length+445,prompt:question});

  const put=(i,j,...args)=>newDoc('source-'+((i*3+j)*41%101),...args);
  const topics=[
   ['노루창','권한 확인 누락','권한을 확인하지 않는다'],
   ['다홍판','메모 중복 저장','메모가 두 번 저장된다'],
   ['해송표','첨부 파일 유실','첨부 파일이 사라진다'],
   ['금빛탭','갱신 감지 실패','갱신을 알아채지 못한다'],
   ['별솔함','받은 편지 누락','받은 편지가 일부 보이지 않는다'],
   ['은향대','연결 수 중복 집계','연결 하나를 여러 번 센다'],
   ['보름판','알림 전송 실패','알림을 보내지 못한다'],
   ['여우창','인쇄 범위 오류','인쇄할 범위가 잘못 나온다'],
   ['산들숲','날짜 표기','날짜를 연월일 순으로 적는다'],
   ['가람대','백업 주기','매주 백업한다'],
   ['단비함','전송 방식','전송에 전용선을 쓴다'],
   ['모래탑','읽기 권한','회원에게만 읽기를 허용한다']
  ];
  for(const [i,[topic,subject,action]] of topics.entries()){
    const issue=i<8,q=topic+' '+subject;
    const p=put(i,0,issue?'issue':'decision',issue?'열림':'확정',topic+'에서 '+action,
      (issue?'## 겪은 일':'## 결정')+'\n\n'+q+(issue?' 현상을 재현했다.':' 방침을 채택했다.')+'\n'+action+'.');
    put(i,1,'requirement','진행 중',q,'## 목표\n\n'+q+' 관련 화면의 접근성을 개선한다.\n문제와 결정을 따로 기록한다.',p);
    add(q,q+(issue?' 이슈 원문':' 결정 원문'),p,'document');
  }
  const trials=[
   ['새벽 인쇄','간격 조정','종이 교체','16%','28%'],
   ['방울 수집','색인 분리','전송 압축','23%','17%'],
   ['별빛 지도','경계 계산','타일 결합','14%','31%'],
   ['해월 전송','중복 제거','직렬화 변경','36%','12%'],
   ['노송 비교','묶음 검사','자동 복원','26%','33%'],
   ['들녘 처리','우선순위 변경','대기열 분리','18%','21%'],
   ['금강 저장','부분 갱신','벡터 병합','43%','15%'],
   ['파랑 관측','시계 보정','모듈 교체','27%','19%'],
   ['들판 암실','램프 전환','필터 조정',null,'13%'],
   ['단풍 분석','후보 정렬','업로드 개선',null,'42%'],
   ['설원 송신','경로 전환','요청 통합','19%','24%','29%'],
   ['버들 렌더링','그림자 제거','경계 보정','25%','46%','37%']
  ];
  for(const [i,[topic,target,other,value,decoy,conflict]] of trials.entries()){
    const q=topic+' '+target, question=q+' 실험에서 재시작 뒤 총 소요 시간은 얼마나 줄었어?';
    const make=(j,title,n)=>put(i+12,j,'decision','확정',title+' 실험','## 측정 결과\n\n'+
      (n?'재시작 뒤 총 소요 시간은 '+n+' 감소했다.':'재시작 뒤 총 소요 시간은 측정하지 않았다.'));
    const p=make(0,q,value);
    make(1,topic+' '+other,decoy);
    if(conflict)make(2,q,conflict);
    add(q,question,p,conflict?'conflict':value?'value':'absent',conflict?null:value);
  }
  return {key,docs:[...added].map(([path,text])=>({path,text}))};
}
