// CLI와 새 세션 시험에서 같은 응답을 사용한다.
export function answerPayload(result, includeStats = false) {
  return {
    hits: result.hits.map(h => h.path),
    ...(result.entry ? { entry: result.entry } : {}),
    ...(result.primary ? { primary: result.primary } : {}),
    ...(result.direct ? { direct: result.direct } : {}),
    ...(result.ends ? { ends: result.ends } : {}),
    ...(result.measurement ? { measurement: result.measurement } : {}),
    ...(result.titles ? { titles: result.titles } : {}),
    ...(result.subjects ? { subjects: result.subjects } : {}),
    sources: result.deferred ? [] : result.sources,
    ...(result.deferred ? { check: result.deferred } : {}),
    ...(result.warning ? { warning: result.warning } : {}),
    ...(result.warning === 'weak' ? { caution: result.deferred ? '근거 부족. 추정 금지.' :
      '질문한 속성을 원문에서 확인하지 못함. 다른 값으로 추정하지 말 것.' } : {}),
    ...(!result.status && result.hits.some(h => h.status) ? { statuses: result.hits.map(h => h.status) } : {}),
    ...(result.conflict ? { conflict: result.conflict } : {}),
    ...(result.linkedDecisions ? { linkedDecisions: result.linkedDecisions } : {}),
    ...(result.status ? {
      status: result.status, title: result.hits[0].title, type: result.hits[0].type,
      sourceFormat: result.sources.some(row => row[3]) ? '후보,행,발췌,잘림' : '후보,행,원문',
    } : {}),
    ...(!result.deferred && result.context ? { context: result.context } : {}),
    ...(result.partial ? { partial: true, skipped: result.skipped } : {}),
    ...(result.nextOffset !== null ? { nextOffset: result.nextOffset, revision: result.revision } : {}),
    ...(includeStats ? { stats: result.stats } : {}),
    ...(result.disputed ? { caution: '동일 조건의 규칙이 서로 충돌함. 한쪽 값으로 단정 금지. 결론은 “충돌”.' } : {}),
  };
}
