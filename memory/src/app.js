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
 $('count').textContent='채택 '+v.decisions.length+'   ·   보류 '+v.deferred.length+'   ·   인계·작업 보고 '+v.work.length+'   ·   참고 '+v.candidates.length+(v.partial?' (일부 표시)':'');
 $('id').textContent='판정 ID  '+v.decision_id;
 function item(label,f,row){
 const e=f.event,b=add($('items'),'button','');
 add(b,'b',label+' · '+e.claim);add(b,'span',e.value);
 b.onclick=()=>{
 document.querySelectorAll('#items button').forEach(x=>x.classList.toggle('active',x===b));
 const d=$('detail');d.replaceChildren();add(d,'small',label+' · '+e.target);
 add(d,'p',e.value+' '+e.unit,'value');
 const line=(k,x,t='p')=>{if(x){add(d,'strong',k);add(d,t,x)}};
 if(row){line('구현',states[row.implementation]);line('관찰값',row.observation?.event.value);line('검사 버전',row.check?.revision,'code');line('배포','미확인')}
 line('적용 조건',e.conditions.join(' · '));line('담당',e.owner);line('다음 작업',e.next);line('근거',e.evidence);line('출처',e.source,'code');
 line('기록자 / 기록 시점',f.actor+' · '+f.recorded);line('사건 ID',e.id,'code');
 line('관계',e.links.map(l=>l.relation+' → '+l.to).join('\n'),'code');
 };
 }
 v.decisions.forEach(r=>item('채택',r.decision,r));v.deferred.forEach(f=>item('보류',f));v.work.forEach(f=>item('보고',f));v.candidates.forEach(f=>item('미승인 참고',f));
 if($('items').firstChild)$('items').firstChild.click();else add($('items'),'small','일치하는 기록이 없습니다.');
 for(const x of v.reconsider||[])add($('detail'),'p','재검토 · '+x.changed.join(', ')+' 변경 / 확인 필요 · '+x.remaining.join(', '));
}
$('form').onsubmit=e=>{e.preventDefault();load()};
$('submit').onclick=async()=>{const r=await fetch('/api/decision',{method:'POST',headers:{'Content-Type':'application/json'},body:$('packet').value});if(!r.ok){$('alert').textContent='서명·명제 버전·권한을 확인하세요. 변경하지 않았습니다.';return}$('packet').value='';load()};
for(const k of ['path','target','query'])if(params.has(k)){$('mode').value=k;$('term').value=params.get(k)}
load();
