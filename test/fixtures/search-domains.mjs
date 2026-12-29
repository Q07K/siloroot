import fs from 'node:fs';
import path from 'node:path';

export const cases=[
 ['web','웹 화면','라임패널','가용 폭(px)','사이드바 고정','집중 모드',1088,976,'>=','<',false,true,'레이아웃','design'],
 ['api','백엔드','나루큐','대기열 길이','재접수','긴급 요청',43,59,'<','<=',true,true,'중복 요청','decisions'],
 ['game','게임','서리봉','현재 마력','빙벽 발동','침묵 상태',37,52,'>=','>',false,false,'전투 규칙','design'],
 ['notes','개인 학습','보리상자','경과 일수','복습 표시','고정 표시',9,12,'>','>=',true,true,'복습 주기','study'],
 ['ml','한영 혼합','QuartzGate','validation score(bp)','모델 승격','drift alarm',8732,9113,'>=','>',false,false,'promotion','decisions'],
 ['legacy','기존 체계','MZ-BLUE','누적 점수','등급 유지','수동 승인',612,731,'>=','>=',true,false,'업무 지침','manuals']
];
export function spec(i,phase){
 const [key,domain,name,input,goal,flag,a,b,x,y,e,f,topic,folder]=cases[i];
 const cut=phase===1?a:b,op=phase===1?x:y,lift=phase===1?e:f;
 const rel='shared/'+folder+'/'+key+'-ref-'+(i*17+phase*13)+'.md';
 const rule=key==='ml'?name+' '+topic+' requires '+input+' '+op+' '+cut+'. '+flag+' always blocks release.':
 name+' '+goal+' 기준은 '+input+' '+cut+({'>':' 초과','<':' 미만','>=':' 이상','<=':' 이하'})[op]+'이다. '+flag+'이면 '+(lift?'값과 무관하게 허용한다.':'값과 무관하게 차단한다.');
 const tag='R'+(phase+2)+'0'+(i+1);
 return {key,domain,name,input,goal,flag,cut,op,lift,rel,rule,topic,tag,line:10};
}
export function setup(root,phase,only){
 if (![1,2].includes(phase)) throw Error('판 확인');
 fs.mkdirSync(root);
 const save=(file,body)=>{const target=path.join(root,'.siloroot',file);fs.mkdirSync(path.dirname(target),{recursive:true});fs.writeFileSync(target,body)};
 save('config.json',JSON.stringify({version:1,port:4180,layout:'wrapped',mode:'project',plugin:'0.8.19',schema:4}));
 fs.mkdirSync(path.join(root,'src'),{recursive:true});
 for(const [i] of cases.entries()){
   if(only!==undefined && i!==only) continue;
   const c=spec(i,phase);
   for(const k of [1,2]){
     const r=spec(i,k);
     if(k>phase)continue;
     save(r.rel,['---','type: decision','status: '+(k===phase?'확정':'폐기'),'tags: ['+r.topic+']','---','# '+r.name+' '+r.goal+' '+r.tag,'','## '+r.topic,'- '+(k===phase?'현재 적용하는 업무 규칙':'폐기됨. 최신 판을 확인한다.'),'- '+r.rule,'- 비교 전 임의의 반올림은 하지 않는다.',''].join('\n'));
   }
   save('shared/ideas/'+c.key+'-proposal.md',['---','type: idea','status: 보류','---','# '+c.name+' '+c.goal,'시안이며 적용하지 않음. '+c.input+' '+(41+i*17)+' 이상이면 '+c.goal+'을 허용하자는 제안. '+c.flag+' 예외는 추후 결정.'].join('\n'));
   save('shared/issues/'+c.key+'-past.md',['---','type: issue','status: 해결','---','# '+c.name+' '+c.goal+' 이전 오류','당시 '+c.input+' '+(82+i*23)+' 경계에서 '+c.flag+' 설정에 따라 잘못 판정함. 해결됨.'].join('\n'));
   for(let k=0;k<105;k++){
     const id=i*105+k;
     save('shared/history/'+c.key+'-'+k+'.md',['---','type: decision','status: '+(k%5?'폐기':'확정'),'---','# '+(k%3?c.topic:c.name)+' '+(k%3?c.goal:'이력')+' 실험 '+id,'- '+(k%5?'종료된 실험':'모니터링 전용')+' '+c.input+' '+(320+i+k)+' 표본, '+c.flag+' 기록. 실제 판정 기준은 별도 적용.'].join('\n'));
   }
   if(phase===1)fs.writeFileSync(path.join(root,'src',c.key+'.mjs'),'export function allow(x, flag) { return x > 0; }\n');
 }
}
