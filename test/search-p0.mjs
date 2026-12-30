// node test/search-quality.mjs --p0 [--baseline 이전-search.mjs] [--details]
// 프로젝트에서만 실행한다. 목표 경로와 행 번호는 검색기에 전달하지 않는다.
import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';

const questions = rows => rows.map(([query, question, name, line]) =>
  ({ query, question, path: 'shared/' + name + '.md', line }));

export const fresh = questions([
  ['문서 턴', '홈 문서의 사용 기록이 빠진 원인은?', 'issues/metrics-doc-detection', 17],
  ['확인한 문서', '한 문서에 두 행을 받으면 문서 수가 왜 두 개로 표시됐어?', 'issues/trail-document-count', 21],
  ['뷰어 검색', '제목이 맞는 문서가 몇 번째였어?', 'issues/viewer-search-scale', 16],
  ['영역 색인', '문서 하나를 수정하면 몇 MB를 다시 저장했나?', 'issues/search-index-capacity', 16],
  ['운영 절차', '운영 절차 폴더는 언제 추가해?', 'decisions/runbook-on-demand', 16],
  ['조사 측정값', '프로젝트에서 나온 측정값은 어디에 둬?', 'decisions/research-split', 17],
  ['자물쇠', '공유와 개인 아이콘을 어떻게 구분해?', 'decisions/area-names-keep', 17],
  ['가이드 말투', '가이드 글의 말투는 어떤 형식으로 정했나?', 'decisions/docs-guide-explanatory-voice', 18],
  ['영토 밀어내기', '영토 경계를 얼마 간격으로 나눴어?', 'decisions/territory-push-real-shape', 17],
  ['연결 색인', '재시작 뒤 어떤 파일 속성을 대조하나?', 'decisions/graph-index-validation', 18],
  ['상주 검색', '색인을 몇 조각으로 나눠?', 'decisions/resident-search', 18],
  ['메시지 훅 복구', '훅이 실패하면 다음 검색에서 어떻게 알아내?', 'decisions/hook-recovery', 17],
  ['규칙 변경', '한 세션에 여러 작업을 등록하면 뭘 따로 유지해?', 'decisions/multi-policy-watch', 17],
  ['셸 시작 생략', 'PowerShell을 생략한 훅은 어디까지야?', 'decisions/prompt-standby', 19],
  ['고른 문장', '드래그할 때 댓글 칸이 어디에 떠?', 'decisions/selection-comment-box', 20],
  ['검색 명령', '평가에서 Claude Code가 검색 대신 Grep과 Read를 쓴 이유가 뭐야?', 'decisions/search-release', 19],
]);

// 검색 구현을 고정한 뒤 선정한 별도 문항. 이 결과를 보고 순위 규칙을 조정하지 않는다.
export const heldOut = questions([
  ['예비 훅', '파일 알림이 누락될 때 확인 주기와 대기 한도는?', 'decisions/prompt-speed', 18],
  ['compact', '처음 간략 검색에서 제목과 본문을 몇 자까지 보여줬어?', 'decisions/search-cost', 16],
  ['규칙 변경 감지', '자동 압축 뒤 규칙을 추적했을 때 총 토큰은 얼마나 줄었어?', 'decisions/policy-watch', 17],
  ['대형 그래프', '점 이동 중 누적 오차는 어떻게 제한해?', 'decisions/graph-drag-sync', 14],
  ['질문 조건', '추가로 찾은 문서의 본문을 최대 몇 개 확인해?', 'decisions/question-recovery', 18],
  ['Codex 흔적', '뷰어 데이터와 흔적에서 추가한 문서가 어떻게 달랐어?', 'issues/codex-support-missing', 16],
  ['자동 업데이트', '사용자 설정에서 켜져 있다는 근거는?', 'issues/update-autoupdate-unknown', 15],
  ['처음 보는 사람', '처음 온 사람이 먼저 묻는 두 가지는?', 'requirements/newcomer-readme', 12],
  ['문서 자리', '문서 자리 구분에서 제외한 비목표는?', 'requirements/doc-slots', 17],
  ['컨벤션 README', '규칙을 README에 적었는데도 어떤 문제가 있었어?', 'requirements/conventions-on-session-start', 12],
]);

const answer = { proof: true, answer: true, focused: true, compact: true, related: 0 };

// 동일 제목과 동점 경로 순서를 의도적으로 만들고 값까지 대조한다.
function probes(engine) {
  const query = '배송 마감';
  const doc = (id, status, value, type = 'decision') => ({
    title: query, path: 'shared/' + id + '.md', hash: id, refs: [], fm: { type, status },
    text: '# ' + query + '\n배송 마감은 ' + value + '시다.',
  });
  const live = doc('z', '확정', 18), old = doc('a', '바뀜', 11);
  const cases = [];
  function check(name, docs, question, accept, opts = {}) {
    const r = engine.search(docs, { ...answer, query, question, ...opts });
    const values = r.sources.map(s => s[2]);
    cases.push([name, accept(r, values)]);
  }
  const only = text => (_, values) => values.length > 0 && values.every(v => v.includes(text));
  for (const n of [1, 3, 5, 1000]) {
    const past = Array.from({ length: n }, (_, i) => doc('a'+i, '바뀜', 11));
    check('누적'+n, [...past,live], '지금 배송 마감은 언제야?', only('18시'));
  }
  check('현행', [old,live], '배송 마감 현행 규칙은?', only('18시'));
  check('역순', [doc('a','확정',18),doc('z','바뀜',11)], '요즘 배송 마감은?', only('18시'));
  check('명시 제외', [old,live], '바뀜 상태의 문서를 제외하고 배송 마감은?', only('18시'));
  check('이력', [old,live], '과거와 현재 배송 마감을 비교해 줘', (_,v) => v.some(t=>t.includes('11시')) && v.some(t=>t.includes('18시')));
  check('변경 전만', [old,live], '예전 배송 마감은?', only('11시'), {statuses:['바뀜']});
  check('상충', [doc('a','확정',17),live], '현재 배송 마감은?', (r,v) => !!r.conflict && v.length === 2);
  check('구버전만', [old], '지금 배송 마감은?', (_,v) => !v.length);
  check('복제본', [...Array.from({length:8},(_,i)=>doc('a'+i,'보관',11,'source')),live], '지금 배송 마감은?', only('18시'));
  return { total: cases.length, pass: cases.filter(([,ok])=>ok).length, failed: cases.filter(([,ok])=>!ok).map(([name])=>name) };
}

function measure(engine, docs, cases, details) {
  const index = new Map();
  for (const doc of docs) engine.indexDocument(index, doc, doc);
  const select = query => [...(engine.candidates(index, {query}) ?? docs)];
  select.estimate = term => engine.estimate(index,term);
  const version = engine.version(docs, [], {});
  const report = { documents: docs.length, questions: cases.length, first: 0, top5: 0, proof: 0, line: 0, empty: 0 };
  if (details) report.rows = [];
  for (const [id,{query, question, path, line}] of cases.entries()) {
    const req = question ? {...answer, query, question} : { query };
    const result = engine.search(docs,req,version,select);
    const rank = result.hits.findIndex(hit => hit.path === path) + 1;
    const rows = (result.sources || []).filter(s => s[0] === rank && !s[3]);
    report.first += Number(rank === 1);
    report.top5 += Number(rank > 0);
    report.empty += Number(!result.hits.length);
    report.proof += Number(rows.length > 0);
    report.line += Number(rows.some(s => s[1] === line));
    if (details) report.rows.push([id+1, rank, rows.map(s=>s[1]), result.hits[0]?.path]);
  }
  if (!cases[0].line) delete report.line;
  if (!cases[0].question) delete report.proof;
  return report;
}

export async function evaluate(engine, docs, original, excluded) {
  const base = docs.filter(d => !excluded.has(d.path));
  const simple = original.map(([,query,path]) => ({ query, path }));
  const short = simple.map(c => ({ ...c, question:c.query }));
  for (const {path,line} of [...simple,...fresh,...heldOut]) {
    const doc = docs.find(d=>d.path===path);
    assert.ok(doc && (!line || doc.text.split('\n')[line-1]?.trim()), '목표 확인 '+path);
  }
  const details = process.argv.includes('--details');
  const run = e => ({
    filtered: measure(e,base,simple,details),
    full: measure(e,docs,simple,details),
    answer: measure(e,docs,short,details),
    fresh: measure(e,docs,fresh,details),
    heldOut: measure(e,docs,heldOut,details),
    probes: probes(e),
  });
  const baseline = process.argv.indexOf('--baseline');
  const fingerprint = createHash('sha256').update(JSON.stringify(docs.map(d=>[d.path,d.hash]).sort())).digest('hex');
  const before = baseline < 0 ? undefined : run((await import(pathToFileURL(process.argv[baseline+1]))).createSearch());
  console.log(JSON.stringify({fingerprint,before,now:run(engine)}));
}
