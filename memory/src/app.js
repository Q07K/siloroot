const $=id=>document.getElementById(id),params=new URLSearchParams(location.search);
const add=(p,t,s,c='')=>{let el=document.createElement(t);el.textContent=s??'미확인';el.className=c;p.append(el);return el};
const states={'mismatch':'결정과 불일치',match:'검사 일치','reported-match':'관찰 보고 일치',unverified:'검증 안 됨'};
let serial=0;
async function load(){
 const n=++serial;
 $('alert').textContent='조회 중…';
 const q=new URLSearchParams({[$('mode').value]:$('term').value.trim()});
 const r=await fetch('/api/brief?'+q);if(n!==serial)return;
 $('detail').replaceChildren();$('items').replaceChildren();$('id').textContent='';
 if(!r.ok){$('alert').textContent='조회 기준이나 저장소 상태를 확인하세요.';return}
 const v=await r.json();if(n!==serial)return;
 $('engine').textContent='Rust · '+v.build+' · 로컬';
 $('alert').textContent=v.blockers.length?'작업 보류 · '+v.blockers.join(', '):'';
 $('count').textContent='채택 '+v.decisions.length+'   ·   관련 기준 '+(v.related_decisions?.length||0)+'   ·   보류 '+v.deferred.length+'   ·   인계·작업 보고 '+v.work.length+'   ·   참고 '+v.candidates.length+(v.partial?' (일부 표시)':'');
 $('id').textContent='판정 ID  '+v.decision_id;
 function item(label,f,row){
 const e=f.event,b=add($('items'),'button','');
 add(b,'b',label+' · '+(f.actor==='import'?e.source.split('/').pop():e.claim));add(b,'span',e.value);
 b.onclick=()=>{
 document.querySelectorAll('#items button').forEach(x=>x.classList.toggle('active',x===b));
 const d=$('detail');d.replaceChildren();add(d,'small',label+' · '+e.target);
 add(d,'p',e.value+' '+e.unit,'value');
 if(e.legacy_status)add(d,'small','이전 문서 상태 · '+e.legacy_status+' (현재 승인과 별개)');
 const line=(k,x,t='p')=>{if(x){add(d,'strong',k);add(d,t,x)}};
 if(row){line('구현',states[row.implementation]);line('현재 검사값',row.check?.actual?.toString());line('이전 관찰 보고',row.observation?.event.value);line('검사 버전',row.check?.revision,'code');line('배포','미확인')}
 for(const link of v.linked_candidates.filter(x=>x.from===e.id)){
 line((link.relation==='base'?'함께 읽을 기본 규칙':'함께 읽을 예외')+' · 관계 추정, 미승인',link.event.value);
 add(d,'small',link.event.source);
 }
 line('적용 조건',e.conditions.join(' · '));line('담당',e.owner);line('다음 작업',e.next);line('근거',e.evidence);line('출처',e.source,'code');
 line('기록자 / 기록 시점',f.actor+' · '+f.recorded);line('사건 ID',e.id,'code');
 line('관계',e.links.map(l=>l.relation+' → '+l.to).join('\n'),'code');
 };
 }
 v.decisions.forEach(r=>item('채택',r.decision,r));v.related_decisions?.forEach(f=>item('관련 채택 · 적용 범위 확인 필요',f));v.deferred.forEach(f=>item('보류',f));v.work.forEach(f=>item('보고',f));v.candidates.forEach(f=>item('미승인 참고',f));
 if($('items').firstChild)$('items').firstChild.click();else add($('items'),'small','일치하는 기록이 없습니다.');
 for(const x of v.reconsider||[])add($('detail'),'p','재검토 · '+x.changed.join(', ')+' 변경 / 확인 필요 · '+x.remaining.join(', '));
}
$('form').onsubmit=e=>{e.preventDefault();load()};
$('submit').onclick=async()=>{const r=await fetch('/api/decision',{method:'POST',headers:{'Content-Type':'application/json'},body:$('packet').value});if(!r.ok){$('alert').textContent='서명·명제 버전·권한을 확인하세요. 변경하지 않았습니다.';return}$('packet').value='';load()};
for(const k of ['path','target','query'])if(params.has(k)){$('mode').value=k;$('term').value=params.get(k)}
async function recent(){
 const r=await fetch('/api/resume');if(!r.ok)throw new Error();
 const v=await r.json(),el=$('resume');if(v.state==='empty')return;
 const e=v.checkpoint.event;
 const state={resolve:'충돌 해결 필요',inspect:'현재 파일 재확인',reconcile:'결정과 구현 비교 필요',continue:'이어서 작업 가능'};
 const change={unknown:'비교 불가',missing:'파일 없음',changed:'파일 변경됨',unchanged:'파일 변경 없음'};
 add(el,'small','최근 작업 · '+e.target+'　/　'+state[v.state]);
 add(el,'p',e.kind==='handoff'?'AI 인계 · '+e.value:e.kind==='report'?'최근 편집 기록 · 작업 결과 미확인':'최근 결정 · '+e.value);
 if(e.path)add(el,'small',e.path+' · '+change[v.file.change]);
 for(const d of v.decisions)add(el,'p','채택 · '+d.claim+' '+d.decision.event.value+' · '+states[d.implementation]+(d.check?.actual!=null?' ('+d.check.actual+')':''));
 for(const d of v.deferred)add(el,'p','보류 · '+d.event.value+' · '+d.event.evidence);
 for(const n of v.notes)if(n.kind!=='question')add(el,'p','미승인 참고 · '+n.value);
 for(const q of v.questions||[]){
   const label={open:'남은 질문',proposed:'답변 제안 · 미결',resolved:'해결 보고',withdrawn:'철회 보고'}[q.state];
   add(el,'p',label+' · '+q.question.value);
   if(q.latest)add(el,'small',q.latest.value+' · 근거 '+q.latest.evidence+' · 팀 승인과 별개');
   if(['open','proposed'].includes(q.state)&&q.question.next&&q.question.next!==e.next)add(el,'small','당시 검사 제안 · '+q.question.next);
 }
 if(e.next)add(el,'p','이전 작업에서 제안한 다음 단계 · '+e.next);
 for(const ref of v.references)add(el,'p',ref.event?'미승인 자료 · '+ref.event.value+' ('+ref.event.source+')':'이전 근거 비활성 · 최신 자료 재조회 필요');
 add(el,'button','관련 기록 보기').onclick=()=>{$('mode').value='target';$('term').value=e.target;load()};
 el.hidden=false;
}
recent().catch(()=>{$('resume').hidden=false;$('resume').textContent='최근 작업을 불러오지 못했습니다.'});
load();
