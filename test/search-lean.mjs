import assert from 'node:assert/strict';
import {heldOut} from './search-p17.mjs';

// 같은 분야별 비중으로 다시 추첨한다. 어휘와 질문 형태는 이전 차수와 분리한다.
export function freshCases(){
  const {key,docs}=heldOut();
  const terms=new Map([
    ['빌드 러너','컴파일러'],['배포 도구','이관 도구'],['패키지 서버','미러 서버'],
    ['탐험대','원정대'],['기사단','수비대'],['협동 전장','훈련장'],
    ['감시 센터','관제실'],['백업 서비스','알림 서비스'],['복구 장치','예비 장비'],
    ['기록장','연구 노트'],['사진 서재','그림 보관함'],['독서 모임','낭독회'],
    ['편집기','캔버스'],['디자인 시스템','색상 도구'],['화면 도구','미리보기 창'],
    ['캠프','강습소'],['연수원','체험관'],['열람실','상영관'],
    ['자료실','대여점'],['도서관','문고'],['공방','작업실'],
    ['재시도 간격','재연결 대기 시간'],['업로드 제한','전송 용량'],['참가 정원','참여 인원'],
    ['점검 주기','검사 간격'],['좌우 여백','문단 간격'],['부활 대기 시간','대기 시간'],
    ['야간','오후'],['주간','오전'],['시범','일반'],['정식','특별'],
    ['별관','분점'],['미정이다','아직 정해지지 않았다'],
    ['수치를 확인해 줘','값을 알려 줄래?'],['기준이 얼마야?','얼마로 정했지?'],
    ['현상을 기록한 이슈','이슈 원본'],['결정 기록','결정 원본'],
    ['로 확정됐다는데 지금 유효한 수치는?','라고 들었어. 현행 기준은 얼마야?']
  ]);
  const change=s=>s.replace(new RegExp([...terms.keys()].map(k=>k.replaceAll('?','\\?')).join('|'),'g'),k=>terms.get(k));
  for(const [path,text] of docs)docs.set(path,change(text));
  for(const c of key){
    c.id+=200;
    c.prompt=c.question=change(c.question);
    c.query=change(c.query);
    assert.ok(docs.get(c.path).includes(c.query));
    if(c.kind==='value')assert.ok(docs.get(c.path).includes(c.value));
  }
  assert.equal(new Set(key.map(c=>c.prompt)).size,200);
  return {key,docs};
}
