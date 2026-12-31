// 검색기의 경로별 원문은 그대로 유지한다. 실제 전달할 때 같은 묶음 안에서
// 대표 문서와 발췌문까지 일치하는 행만 덜어낸다.
export function distinctRows(result, rows) {
  if (!result.duplicates || !rows?.length) return rows;
  const originals = new Map();
  for (const {source,also} of result.duplicates)
    for (const n of also || []) originals.set(n,source);
  return rows.filter(([n,,text,cut]) => !originals.has(n) ||
    !rows.some(r=>r[0]===originals.get(n) && r[2]===text && r[3]===cut));
}

// CLI와 새 세션 시험에서 같은 응답을 사용한다.
export function answerPayload(result, includeStats = false) {
  return {
    hits: result.hits.map(h => h.path),
    ...(result.redacted ? {redacted:true} : {}),
    ...(result.applicability ? {applicability:result.applicability} : {}),
    ...(result.entry ? { entry: result.entry } : {}),
    ...(result.primary ? { primary: result.primary } : {}),
    ...(result.direct ? { direct: result.direct } : {}),
    ...(result.coverage ? { coverage: { ...result.coverage,
      reuse: '본문 전체. 조건이 충족되면 sources를 인용하고 추가 조회 생략.' } } : {}),
    ...(result.ends ? { ends: result.ends } : {}),
    ...(result.measurement ? { measurement: result.measurement } : {}),
    ...(result.titles ? { titles: result.titles } : {}),
    ...(result.subjects ? { subjects: result.subjects } : {}),
    sources: result.deferred ? [] : distinctRows(result,result.sources),
    ...(result.deferred ? { check: result.deferred } : {}),
    ...(result.warning ? { warning: result.warning } : {}),
    ...(result.verification ? { verification: result.verification } : {}),
    ...(result.duplicates ? { duplicates:result.duplicates } : {}),
    ...(result.superseded ? { superseded:result.superseded } : {}),
    ...(result.warning === 'incomplete' && result.verification?.limited ?
      { caution: '검사 한도에 도달함. 현행 값 단정 금지.' } : {}),
    ...(result.warning === 'weak' ? { caution: result.deferred ? '근거 부족. 추정 금지.' :
      '질문한 속성을 원문에서 확인하지 못함. 다른 값으로 추정하지 말 것.' } : {}),
    ...(!result.status && result.hits.some(h => h.status) ? { statuses: result.hits.map(h => h.status) } : {}),
    ...(result.conflict ? { conflict: result.conflict } : {}),
    ...(result.linkedDecisions ? { linkedDecisions: result.linkedDecisions } : {}),
    ...(result.status ? {
      status: result.status, title: result.hits[0].title, type: result.hits[0].type,
      sourceFormat: result.sources.some(row => row[3]) ? '후보,행,발췌,잘림' : '후보,행,원문',
    } : {}),
    ...(!result.deferred && result.context ? { context: distinctRows(result,result.context) } : {}),
    ...(result.partial ? { partial: true, skipped: result.skipped } : {}),
    ...(result.nextOffset !== null ? { nextOffset: result.nextOffset, revision: result.revision } : {}),
    ...(includeStats ? { stats: result.stats } : {}),
    ...(result.disputed ? { caution: '동일 조건의 규칙이 서로 충돌함. 한쪽 값으로 단정 금지. 결론은 “충돌”.' } : {}),
  };
}
