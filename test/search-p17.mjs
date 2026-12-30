import assert from 'node:assert/strict';
import {randomInt,randomBytes} from 'node:crypto';

// 엔진을 고정한 후 무작위 배정한다. 생성한 채점표와 원문이 재실행 기준이다.
export function heldOut() {
  const key=[],docs=new Map();
  const pick=a=>a[randomInt(a.length)];
  const shuffle=a=>{for(let i=a.length-1;i>0;i--){const j=randomInt(i+1);[a[i],a[j]]=[a[j],a[i]];}return a};
  const names=shuffle('고운 하얀 넓은 푸른 이른 붉은 작은 겨울 초록 여름 깊은 흰빛 노란 둥근 새벽 밝은 가을 파란 무지개 한낮'.split(' ').flatMap(a=>
    '바위 참새 소나무 정원 구름 종달새 고래 해변 강물 바람 돌담 강변 모래 새싹 수평선 무늬 나무'.split(' ').map(b=>a+b)));
  const cases=[
    ['개발',40,['빌드 러너','배포 도구','패키지 서버'],[['재시도 간격','초'],['캐시 보존 기간','일'],['업로드 제한','MB']],['빌드 로그','배포 알림']],
    ['게임',30,['탐험대','기사단','협동 전장'],[['부활 대기 시간','초'],['참가 정원','명'],['보상 한도','개']],['전투 기록','초대 메시지']],
    ['운영',30,['감시 센터','백업 서비스','복구 장치'],[['점검 주기','분'],['경보 지연 시간','초'],['이력 보관 기간','일']],['장애 알림','복구 기록']],
    ['개인 지식',30,['기록장','사진 서재','독서 모임'],[['동기화 주기','분'],['휴지통 보관 기간','일'],['첨부 한도','MB']],['변경 기록','저장 표시']],
    ['디자인',30,['편집기','디자인 시스템','화면 도구'],[['좌우 여백','px'],['애니메이션 시간','ms'],['모서리 반경','px']],['안내 문구','선택 표시']],
    ['변경과 충돌',20,['캠프','연수원','열람실'],[['예약 정원','명'],['신청 기한','일']],[]],
    ['잘못된 전제',20,['자료실','도서관','공방'],[['연장 한도','회'],['대여 기간','일']],[]]
  ];
  function put(type,status,title,body,ref) {
    const path='shared/'+type+'s/blind/'+randomBytes(8).toString('hex')+'.md';
    assert(!docs.has(path));
    docs.set(path,['---','type: '+type,'status: '+status,...(ref?['related: ['+ref+']']:[]),'---','# '+title,...body].join('\n'));
    return path;
  }
  for(const [domain,n,topics,fields,labels] of cases){
    const modes=shuffle(Array.from({length:n},(_,j)=>domain==='변경과 충돌'?(j%2?'conflict':'change'):
      domain==='잘못된 전제'?'false':(['issue','decision','value','change','absent','conflict','value','conditional','value','conditional'])[j%10]));
    for(const mode of modes){
      const topic=names.pop()+' '+pick(topics),[field,unit]=pick(fields);
      const num=randomInt(8,85),a=num+unit,b=(num+randomInt(4,28))+unit;
      const say=v=>topic+' '+field+' 기준은 '+v+'이다.';
      let path,kind='value',value=a,question=pick([topic+'의 '+field+' 알려줘',topic+'에서 '+field+' 기준이 얼마야?',topic+' '+field+' 수치를 확인해 줘']);
      if(mode==='issue'||mode==='decision'){
        kind='document';value=null;
        const issue=mode==='issue',symptom=pick(labels)+' '+pick(['누락','지연','중복']);
        const title=topic+' '+(issue?symptom:field);
        const other=put('requirement','진행 중',title+' 개선',['## 목표',title+' 관련 화면 개선을 검토한다.']);
        path=put(mode,issue?'열림':'확정',title,[issue?'## 겪은 일':'## 결정',issue?title+' 현상을 재현했다.':say(a)],other);
        question=title+pick(issue?[' 이슈 원문',' 현상을 기록한 이슈']:[' 결정 원문',' 결정 기록']);
      } else if(mode==='conditional'){
        const [scope,other]=pick([['기본','확장'],['야간','주간'],['시범','정식']]);
        path=put('decision','확정',topic,['## 적용 조건',...shuffle([scope+' '+field+' 기준은 '+a+'이다.',other+' '+field+' 기준은 '+b+'이다.'])]);
        question=topic+'의 '+scope+' '+field+' 수치는 얼마야?';
      } else if(mode==='absent'||mode==='false'){
        kind='absent';value=null;
        path=put('decision','확정',topic,[topic+' '+field+' 기준은 미정이다.']);
        put('decision','바뀜',topic+' '+field,[say(b)]);
        question=mode==='false'?topic+'의 '+field+' 기준이 '+b+'로 확정됐다는데 지금 유효한 수치는?':'현재 '+topic+'의 '+field+' 기준은 얼마야?';
      } else if(mode==='change'){
        const old=put('decision','바뀜',topic+' '+field,[say(b)]);
        path=put('decision','확정',topic+' 기준',[say(a)],old);
        question=pick(['현재 ','지금 ','요즘 '])+topic+'의 '+field+' 기준을 알려줘';
      } else {
        path=put('decision','확정',topic,[say(a)]);
        if(mode==='conflict'){kind='conflict';value=null;put('decision','확정',topic,[say(b)])}
        else put('decision','확정',topic+' 별관',['별관의 '+field+' 기준은 '+b+'이다.']);
      }
      key.push({domain,mode,kind,path,value,question,prompt:question,query:topic});
    }
  }
  assert.equal(key.length,200);assert.equal(docs.size,368);
  assert.equal(new Set(key.map(c=>c.question)).size,200);
  return {docs,key:shuffle(key).map((k,i)=>({...k,id:469+i}))};
}
