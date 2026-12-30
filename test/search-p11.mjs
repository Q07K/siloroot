import assert from 'node:assert/strict';

// 이전 396문항 뒤에 붙인다. 상태와 관련 문서를 보존하기 위해 앞부분까지 완성한 원문을 반환한다.
export function topicCases() {
  const key=[];
  const added=new Map();
  const newDoc=(file,type,status,title,body,ref='')=>{
    const p='shared/'+type+'s/checks/'+file+'.md';
    assert.ok(!added.has(p));
    added.set(p,['---','type: '+type,'status: '+status,...(ref?['related: ['+ref+']']:[]),'---','# '+title,body].join('\n'));
    return p;
  };
  const add=(query,question,path,kind,value)=>key.push({query,question,path,kind,value,id:key.length+397,prompt:question});
  const practices=[
    ['응답 시간 목표','바뀐 문서를 제외하고 응답 시간 목표를 알려줘','500ms','100ms'],
    ['여명 수집기','지금 여명 수집기의 재시도 한도는?','7회','3회'],
    ['봄비 전송','바뀐 결정을 빼고 봄비 전송의 대기 시간을 알려줘','19초','42초'],
    ['해담 열람실','현재 해담 열람실의 예약 정원은?','24명','16명'],
    ['수리 정산','바뀐 문서를 제외하고 수리 정산의 보관 기간을 알려줘','75일','28일'],
    ['오동 압축기','요즘 오동 압축기의 최대 용량은 얼마야?','38MB','96MB'],
    ['유채 배선','바뀐 설계를 제외하고 유채 배선의 길이를 알려줘','24m','17m'],
    ['들꽃 검수','바뀜 상태의 문서를 제외하고 들꽃 검수의 표본 수는?','180개','315개'],
    ['대숲 워커','바뀐 문서를 제외하고 대숲 워커의 대기 시간을 알려줘','48초'],
    ['모과 분류','지금 모과 분류의 처리 한도는?','618건'],
    ['가온 셔틀','바뀐 문서를 빼고 가온 셔틀의 출발 시각을 알려줘','5시','7시','9시'],
    ['마루 회관','현재 마루 회관의 수강 정원은?','26명','33명','17명']
  ];
  for(const [i,[topic,q,prior,value,conflict]] of practices.entries()){
    const label=['응답 시간 목표','재시도 한도','대기 시간','예약 정원','보관 기간','최대 용량','길이','표본 수','대기 시간','처리 한도','출발 시각','수강 정원'][i];
    const type=i===6?'design':'decision',text=v=>i===0?'응답 시간 목표는 '+v+' 이내로 정한다.':topic+' '+label+' 기준은 '+v+'이다.';
    const prev=newDoc('rule-'+(53+i*3),type,'바뀜',i===0?'응답 시간 목표: 100ms는 고집하지 않고 500ms 이내':topic+' '+label, text(prior));
    const current=value?newDoc('rule-'+(i%2?52:54+i*3)+(i%2?'-'+i:''),type,'확정',i===0?'응답은 100ms 안에 주는 것이 최종 목표다':topic+' 기준',text(value),prev):prev;
    if(conflict)newDoc('rule-'+(101+i),type,'확정',topic+' 기준',text(conflict),prev);
    add(topic,q,current,!value?'absent':conflict?'conflict':'value',conflict?null:value);
  }
  const symptoms=[
    ['화면 떨림','화면이 떨린다'],['글자 겹침','글자가 겹친다'],['서버 느려짐','서버가 느려진다'],['버튼 깨짐','버튼이 깨진다'],
    ['등대판 끊김','등대판이 끊긴다'],['은하창 밀림','은하창이 밀린다'],['밤별표 지워짐','밤별표가 지워진다'],['파도등 흔들림','파도등이 흔들린다'],
    ['누리핀 풀림','누리핀이 풀리기 시작한다'],['하늘띠 가림','하늘띠가 가리고 있다'],['가람판 그림','가람판 그림'],['솔빛탭 이름','솔빛탭 이름']
  ];
  for(const [i,[query,body]] of symptoms.entries()){
    const p=newDoc('case-'+((i*17+31)%47),'issue','열림',body,'## 겪은 일\n\n'+body+'.');
    if(i>=10)newDoc('case-'+(80+i),'issue','열림',i===10?'가람판이 그린다':'솔빛탭에 이른다','별도 현상.');
    add(query,query,p,'document');
  }
  assert.equal(added.size,38);

  // P11 신규 24문항. 문항별 두 파일의 조합을 고정한다.
  const make=(i,j,...args)=>newDoc('sample-'+((i*7+j*2+13)%190),...args);
  for(const [i,[q,title]] of [
    ['바람판 갈라짐','바람판이 갈라진다'],['조약돌창 튕김','조약돌창이 튕긴다'],['새싹표 흐려짐','새싹표가 흐려진다'],['수풀칸 뒤집힘','수풀칸이 뒤집힌다'],
    ['안개띠 엉킴','안개띠가 엉킨다'],['푸른종 울림','푸른종이 울리고 있다'],['달무리창 닫힘','달무리창이 닫힌다'],['노을등 꺼짐','노을등이 꺼진다'],
    ['한솔판 그림','한솔판이 그린다'],['여울탭 이름','여울탭에 이른다']
  ].entries()){
    const [subject,noun]=q.split(' ');
    const actual=make(i,0,'issue','열림',title,'## 겪은 일\n\n'+title+'.');
    const near=i<8?make(i,1,'idea','제안','환경 점검 메모','대상 목록에 '+subject+' 추가.\n\n다른 장비에서 '+noun+' 현상도 점검한다.'):make(i,1,'issue','열림',q,q+' 관련 문제를 기록한다.');
    add(q,q,i<8?actual:near,'document');
  }
  for(const [i,[topic,label,a,b]] of [
    ['설빛 계수기','재시도 한도','5회','8회'],['은목 분배기','처리 용량','84MB','32MB'],['비단 전시관','입장 정원','37명','40명'],
    ['자작 서고','대출 기간','16일','21일'],['하늬 분류기','대기 시간','13초','45초'],['다래 열차','출발 시각','11시','6시'],
    ['보리 대여소','반납 기한','12일','30일'],['소나무 필터','교체 주기','25일','14일'],['초롱 반송기','동시 처리량','88건','45건'],['초록 독서실','예약 정원','32명','27명']
  ].entries()){
    const text=v=>topic+' '+label+' 기준은 '+v+'이다.',kind=i<6?'value':i<8?'absent':'conflict';
    const prior=make(i+10,1,'decision',i<8?'바뀜':'확정',topic+' '+label,text(b));
    const path=make(i+10,0,'decision',kind==='absent'?'바뀜':'확정',topic+' 기준',text(a),i<8?prior:'');
    add(topic,['지금','현재','요즘'][i%3]+' '+topic+'의 '+label+(/[량간원각한]$/.test(label)?'은':'는')+' 얼마야?',path,kind,i<6?a:null);
  }
  for(const [i,[q,t,d]] of [
    ['참새판 로그인 지연','issue','권한 동기화가 끝나야 로그인이 된다.'],['산호창 이중 저장','issue','두 창에서 저장하면 항목이 두 번 추가된다.'],
    ['단풍 지도 좌표계','decision','기존 측량 자료와 호환되는 방식을 채택한다.'],['미루 파일 보관','decision','매월 첫째 날에 오래된 파일을 정리하기로 했다.']
  ].entries()){
    const p=make(i+20,0,t,i<2?'열림':'확정',q,d);
    make(i+20,1,'idea','제안',q+' 개선안',q+' 관련 화면을 바꾸자는 제안이다.');
    add(q,q+(i<2?' 현상을 기록한 이슈 원문':' 방침을 채택한 결정 원문'),p,'document');
  }
  return {key,docs:[...added].map(([path,text])=>({path,text}))};
}
