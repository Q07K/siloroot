// stdio 연결은 한 작업 공간의 공유 영역으로 한정한다. CLI의 전체 응답 계약은 유지한다.
export const maxRequests = 24;
const text = { type: 'string', minLength: 1, maxLength: 512 };
export function lookupTool(skill) {
  const guide = skill.match(/<!-- lookup:start -->([\s\S]+?)<!-- lookup:end -->/)?.[1].trim();
  if (!guide) throw new Error('검색 스킬의 안내를 확인하세요.');
  return {
    name: 'lookup',
    description: 'SiloRoot 공유 검색. 설치한 검색 스킬 안내를 포함한다. 독립 질의는 한 번에 최대 ' +
      maxRequests + '건씩 묶는다. 검색은 id, query, question(생략하면 query). 원문은 id, open, line. 한 줄에 [id, 결과].\n' +
      guide,
    annotations: { readOnlyHint: true, openWorldHint: false, destructiveHint: false },
    inputSchema: {
      type: 'object', required: ['requests'], additionalProperties: false,
      properties: { requests: { type: 'array', minItems: 1, maxItems: maxRequests, items: {
        type: 'object', required: ['id'], additionalProperties: false,
        properties: { id: {type:'integer'}, query:text, question:text, open:text,
          line: { type:'integer', minimum:1 } },
      } } },
    },
  };
}
const valid = s => typeof s === 'string' && s.length <= 512 && s.trim() && !/[\r\n\0]/.test(s);

function argsFor({query, question = query, open, line}) {
  if (open !== undefined) {
    if (query !== undefined || question !== undefined || !valid(open) ||
        /[\\:]/.test(open) || !/\.(md|markdown)$/iu.test(open) ||
        !open.startsWith('shared/') || open.split('/').some(p=>!p || /^[._]/.test(p)) ||
        !Number.isSafeInteger(line) || line < 1) throw new RangeError();
    return ['--open='+open, '--line='+line, '--brief'];
  }
  if (!valid(query) || !valid(question) || line !== undefined) throw new RangeError();
  return ['--query='+query, '--question='+question, '--proof', '--answer'];
}

export async function lookup(requests, execute) {
  if (!Array.isArray(requests) || requests.length < 1 || requests.length > maxRequests ||
      requests.some(r=>!Number.isSafeInteger(r?.id))) throw new RangeError();
  const rows = [];
  // 같은 묶음의 동일 요청만 재사용한다. 새 호출에서는 변경된 문서와 정책을 다시 확인한다.
  const cache = new Map();
  for (const req of requests) {
    let data;
    try {
      if (Object.keys(req).some(k=>!['id','query','question','open','line'].includes(k))) throw new RangeError();
      const args = ['--scope','shared', ...argsFor(req)];
      const key = JSON.stringify(args);
      data = cache.get(key);
      if (!data) {
        data = await execute(args);
        if (data.path ? data.path !== req.open : !data.hits?.every(p=>p.startsWith('shared/'))) throw new Error();
        if (!data.partial && !data.policyUpdate && !data.recovery) cache.set(key,data);
      }
    } catch {
      data = {error:'검색 실패. 범위와 인자를 확인하세요.'};
    }
    rows.push(JSON.stringify([req.id,data]));
  }
  return rows.join('\n');
}
