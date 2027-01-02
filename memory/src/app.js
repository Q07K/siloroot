'use strict';
const $ = id => document.getElementById(id);
const params = new URLSearchParams(location.search);
function add(parent, tag, value, cls = '') {
  const el = document.createElement(tag);
  el.textContent = value ?? '미확인';
  el.className = cls;
  parent.append(el);
  return el;
}
const states = {mismatch:'결정과 불일치', match:'파일 검사 일치', 'reported-match':'관찰 보고 일치', unverified:'미확인'};
const status = {open:'미결', proposed:'답변 제안 · 미결', resolved:'해결 보고', withdrawn:'철회 보고'};
const roles = ['developer', 'lead', 'customer'];
const quantity = (x, unit) => String(x) + ({hours:'시간',hour:'시간',minutes:'분',days:'일',times:'회'}[unit] || (unit ? ' '+unit : ''));
let serial = 0;
function panel(label, attention = false) {
  const el = add($('focus'), 'section', '', attention ? 'attention' : '');
  add(el,'b', label, attention ? 'warn' : 'good');
  return el;
}
function practice(v) {
  const s=v.verification;
  if(!s.approved && !s.review && !s.held && !s.open_questions && !v.lessons?.length)return;
  const box=panel('내 말로 설명해 보기');
  const details=add(box,'details','');
  add(details,'summary','동료에게 설명하기 전에 스스로 점검하기');
  add(details,'p','지금 확실한 사실, 아직 모르는 점, 판단을 바꿀 새 근거를 하나씩 말해 보세요.');
  const field=add(details,'textarea','');
  field.setAttribute('aria-label','내 설명 초안');
  field.placeholder='내가 설명할 수 있는 범위는…';
  field.rows=3;
  field.autocomplete='off';
  field.spellcheck=false;
  add(details,'small','이 칸의 글은 전송하거나 저장하지 않습니다. 조회나 역할을 바꾸면 지워집니다.');
  const check=add(details,'details','');
  add(check,'summary','내 설명을 현재 기록과 대조하기');
  add(check,'p','승인 '+s.approved+'건 중 직접 일치 '+s.matched+'건, 불일치 '+s.mismatched+'건, 미검사 '+s.unchecked+'건입니다.');
  for (const lesson of v.lessons || []) {
    add(check,'p',lesson.from+'에서 배운 것을 이번에도 적용하려면 어떤 차이를 확인해야 할까요?');
    add(check,'small',lesson.next);
  }
  if(s.blocked)add(check,'p','충돌이나 빠진 의존 관계가 남아 있습니다.');
  for(const r of v.reviews){
    add(check,'p',r.reason==='context-changed'?'예전 근거가 새 환경에도 적용된다고 말할 수 있나요?':
      r.state==='covered'?'기록상 기간과 실제 운영 결과를 구분했나요?':
      '보호 근거가 부족하다는 사실만으로 실제 사고가 있었다고 말하지 않았나요?');
  }
  add(check,'p','미결 '+s.open_questions+'건과 보류 '+s.held+'건을 구분하세요. 운영 결과를 확인할 때 어떤 자료를 보겠어요?');
}
function summary(v) {
  const s = v.verification;
  for (const [label, value, cls] of [
    ['채택한 기준', s.approved], ['파일 검사 일치', s.matched, 'good'],
    ['파일 검사 불일치', s.mismatched, s.mismatched ? 'warn' : ''], ['미검사', s.unchecked]
  ]) {
    const cell = add($('metrics'),'div','');
    add(cell,'small',label);
    add(cell,'strong',value,cls);
  }
  $('metrics').hidden = false;
  $('coverage').textContent = '현재 파일과 직접 대조한 항목만 검사에 포함합니다. 배포 여부는 확인되지 않았습니다.';
  $('alert').textContent = s.blocked ? '편집 보류 · 적용 기준의 충돌이나 누락된 의존 관계를 확인하세요.' : '';
  if (v.audience === 'customer') {
    const message = panel('고객 설명 초안 · 공유 전 검토 필요', true);
    add(message,'p',v.draft.text);
    const box = panel('내부 확인 범위 · 고객 문구와 분리', true);
    add(box,'p','조회 범위의 기준 '+s.approved+'건 중 '+s.matched+'건이 파일 검사와 일치합니다. 불일치는 '+s.mismatched+'건, 아직 검사하지 않은 기준은 '+s.unchecked+'건입니다.');
    add(box,'p','보류 '+s.held+'건 · 남은 질문 '+s.open_questions+'건 · 추가 검토 '+s.review+'건');
    add(box,'small','이 결과로 전체 기능의 정상 동작이나 배포 완료를 판단할 수 없습니다.');
    return;
  }
  if(v.work_conflicts?.length)add(panel('팀 업무 버전 확인',true),'p',v.work_conflicts.join(', ')+'의 현재 기록이 여러 건입니다. 해결 여부를 담당자와 대조하세요.');
  for(const item of v.team_work||[]){
    const label={open:'팀 미결 질문',resolved:'팀 해결 보고',handoff:'팀 인계'}[item.work_state];
    const box=panel(label+' · '+item.owner,item.work_state==='open');
    add(box,'p',item.value);
    if(item.next&&item.work_state!=='resolved')add(box,'p','다음 확인 · '+item.next);
    if(item.proposal_evidence)add(box,'small','제안 당시 근거 · '+item.proposal_evidence);
    add(box,'small','팀 검토 근거 · '+item.evidence+' · '+item.id+' · 정책 판정과 별도');
  }
  for (const lesson of v.lessons || []) {
    const label=lesson.state==='revisit'?'보류한 선택지 재검토':lesson.state==='contested'?'반례가 있는 경험':'비슷한 상황에서 배운 점';
    const box=panel(label+' · 적용 미확인',true);
    add(box,'p',lesson.from+' · '+lesson.value);
    add(box,'small',(lesson.provenance==='derived'?'기록에서 추론한 비교 사례':lesson.provenance==='team-reviewed'?'팀 검토 기록':'미승인 경험 보고')+' · '+lesson.evidence);
    if(lesson.then) add(box,'p','이번 판단의 근거 · '+lesson.then);
    if(lesson.possible.length) add(box,'p','완화될 수 있는 조건 · '+lesson.possible.join(', '));
    if(lesson.unverified?.length) add(box,'p','여전히 확인해야 할 조건 · '+lesson.unverified.join(', '));
    for(const other of lesson.counterevidence)add(box,'p','반례 · '+other.value+' ('+other.id+')','warn');
    add(box,'p',lesson.next);
    if(lesson.feedback)add(box,'p','이전에 남긴 검토 의견 · '+lesson.feedback.reason);
    const details=add(box,'details','');
    add(details,'summary','어떻게 연결됐나요?');
    if(lesson.terms?.length)add(details,'p','팀 용어의 근거 · '+lesson.terms.join(', '));
    if(lesson.signals.length)add(details,'p','공통 조건 · '+lesson.signals.join(', '));
    if(lesson.differences.length)add(details,'p','이전 상황에서만 확인된 조건 · '+lesson.differences.join(', '));
    add(details,'small',[lesson.anchor||'현재 질문',...lesson.via,lesson.source].join(' → '));
    add(details,'p','기록 시점 '+lesson.recorded+(lesson.occurred?' · 발생 시점 '+lesson.occurred:' · 발생 시점 미확인'));
    if(lesson.review_reason)add(details,'p','팀 검토 근거 · '+lesson.review_reason);
  }
  if(v.lessons_partial) add(panel('추가 경험 있음',true),'p','조건을 좁히거나 CLI에서 같은 요청에 --limit 30을 지정해 확인하세요.');
  if (v.blockers.length) add(panel('판정 보류',true),'p',v.blockers.join(' · '));
  for (const link of v.unresolved_exceptions || []) {
    add(panel('이전 기준에 연결된 예외',true),'p',link.exception+' → '+link.previous+' · 예외를 새 기준에 적용할지 확인하세요. 자동 승계되지 않습니다.');
  }
  if (s.mismatched) {
    const box = panel('현재 파일과 다른 기준 '+s.mismatched+'건',true);
    for (const row of v.decisions||v.summary) {
      if (row.check?.state!=='mismatch') continue;
      const e=row.decision?.event||row;
      const actual=row.check.actual==null?'값 비공개':quantity(row.check.actual,e.unit);
      add(box,'p',e.claim+' · 승인 '+quantity(e.value,e.unit)+' / 현재 '+actual);
      add(box,'small','채택 근거 · '+(e.evidence||e.reason));
    }
  }
  for (const r of v.reviews) {
    if (r.reason==='context-changed') {
      const box=panel(r.operation+' · '+(r.deferred?'보류한 대안 다시 비교':'결정을 뒷받침한 전제 재확인'),true);
      add(box,'p',(r.deferred?'보류 유지':'채택 유지')+' · '+r.claim+' = '+r.value);
      for(const change of r.changes){
        add(box,'p','당시 환경 '+(change.from??'미확인')+' → 현재 '+(change.to.join(' / ')||'유효한 근거 없음'));
      }
      add(box,'p',(r.relation==='refutes'?'당시 제약':'당시 근거')+' · '+r.premise);
      add(box,'p','바뀐 환경에서도 같은 조건이 성립하는지 확인하세요. 기존 결정은 자동으로 바뀌지 않습니다.');
      add(box,'small','재검토 제안 · 근거 '+r.sources.join(', '));
      continue;
    }
    const box = panel(r.operation+' · '+({gap:'보장 범위 재검토',covered:'기록상 보호 범위 충족',unknown:'보장 범위 확인 필요'})[r.state],r.state!=='covered');
    const time = n => n == null ? '미확인' : n % 3600 === 0 ? n/3600+'시간' : n % 60 === 0 ? n/60+'분' : n+'초';
    const replay=r.family==='replay';
    const available=replay?'중복 방지':r.family==='evidence'?'근거 보존':'가용 기간';
    add(box,'p',(replay?'재처리 ':'필요 기간 ')+time(r.required_seconds)+' · '+available+' '+time(r.available_seconds));
    if (r.state === 'gap') add(box,'p','차이가 나는 '+time(r.gap_seconds)+' 동안 적용되는 추가 보호 근거를 확인하세요.');
    if (r.reason === 'protection-withdrawn') add(box,'p','기존 '+available+' 근거가 철회됐습니다. 대체 근거를 확인하세요.');
    else if (r.state === 'unknown') add(box,'p','단위나 서로 충돌하는 기준을 확인하세요.');
    if (r.withdrawn) {
      const {previous,withdrawal} = r.withdrawn;
      const details = add(box,'details','');
      add(details,'summary','이전 기준과 철회 근거 보기');
      add(details,'p',previous.id+' · '+previous.value+' '+previous.unit+' · '+previous.evidence+' · '+previous.effective);
      add(details,'p',withdrawal.id+' · 철회 · '+withdrawal.evidence+' · '+withdrawal.effective);
    }
    add(box,'small','추론 · 구현 미확인 · 근거 '+r.sources.join(', '));
  }
  if (v.deferred.length) {
    const box = panel('팀에서 보류한 결정 '+v.deferred.length+'건',true);
    for (const {event:e} of v.deferred) add(box,'p',e.value+' · '+e.evidence);
  }
  if (v.questions.length) {
    const box = panel('남은 질문 '+s.open_questions+'건 · 전체 '+v.questions.length+'건');
    for (const q of v.questions) {
      const t = add(box,'details','');
      const e = q.question;
      add(t,'summary',status[q.state]+' · '+e.value);
      add(t,'p',e.evidence);
      if (q.latest) add(t,'p','AI 보고 · '+q.latest.value+' · '+q.latest.evidence);
      if (['open','proposed'].includes(q.state) && e.next) add(t,'p','당시 검사 제안 · '+e.next);
      add(t,'small',e.target+' · '+e.id);
    }
  }
  for (const x of v.reconsider||[]) {
    const box = panel('다시 검토할 대안 · '+x.alternative);
    add(box,'p','달라진 조건 · '+x.changed.join(', '));
    if (x.remaining.length) add(box,'p','남은 확인 · '+x.remaining.join(', '));
  }
}
function records(v) {
  const lead = v.audience === 'lead';
  $('results').hidden=false;
  $('editor').hidden=lead;
  function item(label, e, row, f) {
    const b=add($('items'),'button','');
    add(b,'b',label+' · '+(f?.actor==='import'?e.source.split('/').pop():e.claim));
    add(b,'span',quantity(e.value,e.unit));
    b.onclick=()=>{
      for(const x of $('items').children) x.classList.toggle('active',x===b);
      const d=$('detail');
      d.replaceChildren();
      add(d,'small',label+' · '+(e.target||e.claim));
      add(d,'p',quantity(e.value,e.unit),'value');
      function line(k,x,tag='p') {
        if(x!=='' && x!=null){add(d,'strong',k);add(d,tag,x);}
      }
      if(e.legacy_status) line('원문 상태 · 현재 승인과 별개',e.legacy_status);
      if(row){
        line('구현',states[row.implementation]);
        line('현재 검사값',row.check?.actual);
        line('이전 관찰 보고',row.observation?.event.value);
        line('검사 버전',row.check?.revision,'code');
        line('제안 당시 근거',row.proposal_evidence);
      }
      for(const link of (v.linked_candidates||[]).filter(x=>x.from===e.id)) {
        line((link.relation==='base'?'기본 규칙':'예외')+' · 추정 관계, 미승인',link.event.value);
        add(d,'small',link.event.source);
      }
      if(f?.proposal_evidence)line('제안 당시 근거',f.proposal_evidence);
      line('현재 기록의 근거',e.evidence||e.reason);
      line('적용 조건',e.conditions?.join(' · '));
      line('담당',e.owner);
      line('다음 작업',e.next);
      line('출처',e.source,'code');
      if(f) line('기록자와 시점',f.actor+' · '+f.recorded);
      line('관계',e.links?.map(l=>l.relation+' → '+l.to).join('\n'),'code');
      line('사건 ID',e.id,'code');
    };
  }
  if (lead) for (const s of v.summary) item('채택',s,s);
  for (const r of v.decisions||[]) item('채택',r.decision.event,r,r.decision);
  for (const [key,label] of [['team_knowledge','팀 검토 자료 · 적용 미확인'],['related_decisions','관련 채택 · 적용 범위 확인'],['deferred','팀 보류'],['work','작업 보고'],['candidates','미승인 참고']])
    for (const f of v[key]||[]) item(label,f.event,null,f);
  const size=$('items').childElementCount;
  $('count').textContent='표시한 기록 '+size+'건'+(v.partial||v.knowledge_partial?' · 일부만 조회했습니다. 범위를 좁혀 주세요.':'');
  if (size) $('items').firstChild.click();
  else {add($('items'),'p','일치하는 기록이 없습니다.');add($('detail'),'p','대상 ID나 파일 경로를 확인해 보세요.');}
}
async function recent(n) {
  const r=await fetch('/api/resume');
  if(!r.ok||n!==serial)return;
  const v=await r.json();
  if(n!==serial)return;
  if(v.reason==='unassigned-edit'){
    add($('resume'),'p','마지막 인계 뒤 다른 파일이 바뀌었습니다. 이어 갈 파일이나 업무를 먼저 선택하세요.','warn');
    $('resume').hidden=false;
  }
  if(!v.checkpoint)return;
  const e=v.checkpoint.event, el=$('resume');
  const state={resolve:'충돌 해결 필요',inspect:'현재 파일 재확인',reconcile:'결정과 구현 비교 필요',continue:'파일 변경 없음'};
  add(el,'b','최근 작업 · '+e.target+'　/　'+state[v.state],'good');
  add(el,'p',e.work_state?'팀 업무 · '+e.owner+' · '+e.value:e.kind==='handoff'?'AI 인계 · '+e.value:e.kind==='report'?'최근 편집 기록 · 작업 결과 미확인':'최근 결정 · '+e.value);
  if(v.recent_edit)add(el,'p',v.recent_edit.host+'에서 편집 · 이유 미기록 · 당시 불일치 '+(v.recent_edit.evidence?.mismatched??'미확인')+'건','warn');
  if(e.next)add(el,'p','다음 제안 · '+e.next);
  if(v.references?.some(x=>x.status==='inactive'))add(el,'p','일부 원문이 교체됐습니다. 최신 자료를 다시 확인하세요.','warn');
  add(el,'button',e.path?'파일 기준과 대조':'업무 기록 확인').onclick=()=>{
    $('mode').value=e.path?'path':'target';$('term').value=e.path||e.target;load();
  };
  el.hidden=false;
}
async function load() {
  const n=++serial, role=$('role').value, term=$('term').value.trim();
  $('form').hidden=role==='customer';
  $('id').hidden=role==='customer';
  for(const k of ['items','detail','focus','count','id','metrics','resume','coverage']) $(k).replaceChildren();
  for(const k of ['metrics','results','resume']) $(k).hidden=true;
  $('alert').textContent='조회 중…';
  const q=new URLSearchParams({[$('mode').value]:term,audience:role});
  try {
    const r=await fetch('/api/brief?'+q);
    if(!r.ok)throw new Error();
    const v=await r.json();
    if(n!==serial)return;
    $('engine').textContent='Rust · '+(v.build||'로컬')+' · 공유 범위';
    summary(v);
    $('id').textContent='판정 ID · '+v.decision_id;
    if(v.work_id)add($('id'),'p','팀 업무 버전 · '+v.work_id);
    if(v.policy_id)add($('id'),'p','팀 기준 버전 · '+v.policy_id);
    if(role==='customer')return;
    practice(v);
    records(v);
    if(!term)await recent(n);
  } catch {if(n===serial)$('alert').textContent='조회 기준과 저장소 상태를 확인해 주세요.';}
}
$('form').onsubmit=e=>{e.preventDefault();load();};
$('role').onchange=()=>{$('packet').value='';load();};
$('submit').onclick=async()=>{
  const r=await fetch('/api/decision',{method:'POST',headers:{'Content-Type':'application/json'},body:$('packet').value});
  if(!r.ok){$('alert').textContent='서명과 권한을 확인하세요. 변경하지 않았습니다.';return;}
  $('packet').value='';load();
};
for(const k of ['path','target','query'])if(params.has(k)){$('mode').value=k;$('term').value=params.get(k);}
if(roles.includes(params.get('audience')))$('role').value=params.get('audience');
load();
