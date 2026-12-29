// 단일 HTML에도 이 함수 전체를 넣는다. 외부 변수, Node, DOM에 의존하지 않는다.
export function createSearch() {
  const normalize = s => String(s).normalize('NFC').toLowerCase().trim().replace(/\s+/gu, ' ');
  const list = value => Array.isArray(value) ? value.map(String) : value ? [String(value)] : [];
  const fields = ['title', 'tags', 'heading', 'path', 'body'];
  const weights = [8, 6, 4, 3, 1];
  const compare = (a, b) => a < b ? -1 : a > b ? 1 : 0;
  const prepared = new WeakMap();

  function prepare(doc) {
    if (prepared.has(doc)) return prepared.get(doc);
    const body = doc.text.replace(/^---\n[\s\S]*?\n---[ \t]*(?:\n|$)/, '');
    const headings = body.replace(/^[ \t]*```[\s\S]*?^[ \t]*```/gm, '')
      .split('\n').filter(line => /^#{2,6}\s/.test(line)).map(normalize);
    const values = [[normalize(doc.title)], list(doc.fm.tags).map(normalize), headings,
      [normalize(doc.path)], [normalize(body)]];
    prepared.set(doc, values);
    return values;
  }

  function pairs(parts) {
    const out = new Set();
    for (const part of parts) {
      let prev = '';
      for (const ch of part) {
        if (prev) out.add(prev + ch);
        prev = ch;
      }
    }
    return out;
  }

  function indexDocument(index, id, doc) {
    for (const key of pairs(prepare(doc).flat())) {
      if (!index.has(key)) index.set(key, []);
      index.get(key).push(id);
    }
  }

  function prune(index, live) {
    for (const [key, ids] of index) {
      const keep = ids.filter(id => live.has(id));
      if (keep.length) index.set(key, keep);
      else index.delete(key);
    }
  }

  function reuse(previous, doc) {
    if (!previous || !previous.hash || previous.hash !== doc.hash || previous.path !== doc.path) return false;
    if (prepared.has(previous)) prepared.set(doc, prepared.get(previous));
    return true;
  }

  // 한 글자는 최종 검사에서만 확인한다. 빈 교집합과 색인이 필요 없는 경우를 구분한다.
  function candidates(index, request) {
    const keys = pairs(normalize(request.query || '').split(' '));
    if (!keys.size) return null;
    const lists = [...keys].map(key => index.get(key) || []).sort((a, b) => a.length - b.length);
    const ids = new Set(lists.shift());
    for (const entries of lists) {
      if (!ids.size) break;
      // 디스크 색인 번호는 추가 순서대로 정렬되어 있다. 작은 교집합을
      // 확인하려고 긴 목록 전체를 Set으로 복사하지 않는다.
      if (request.sorted && entries.length > ids.size * 16) {
        for (const id of ids) {
          let lo = 0, hi = entries.length;
          while (lo < hi) {
            const mid = Math.floor((lo + hi) / 2);
            if (entries[mid] < id) lo = mid + 1;
            else hi = mid;
          }
          if (entries[lo] !== id) ids.delete(id);
        }
        continue;
      }
      const allowed = new Set(entries);
      for (const id of ids) if (!allowed.has(id)) ids.delete(id);
    }
    return ids;
  }

  function inRange(path, { scope = 'workspace', folder } = {}) {
    return (scope === 'workspace' || path.startsWith(scope + '/')) && (!folder || path.startsWith(folder + '/'));
  }

  // 경로, 내용 지문과 누락 목록으로 페이지가 바뀌었는지 확인한다. 후보를 줄이기 전의 목록을 쓴다.
  function version(docs, skipped, req) {
    const rows = docs.filter(d => inRange(d.path, req)).map(d => d.path + '\0' + d.hash);
    const missing = skipped.filter(p => inRange(p, req));
    rows.push(...missing.map(p => '!' + p));
    let value = 2166136261;
    for (const row of rows.sort()) {
      for (let i = 0; i < row.length; i++) value = Math.imul(value ^ row.charCodeAt(i), 16777619);
    }
    return { revision: '2-' + (value >>> 0).toString(36), skipped: missing.length, partial: !!missing.length };
  }

  function score(doc, query, terms, phrase) {
    const title = normalize(doc.title);
    if (title.includes(query)) {
      return { doc, tier: title === query || normalize(doc.path) === query ? 3 : 2,
        points: weights[0] * terms.length + (terms.length > 1 ? 2 : 0), matchedIn: ['title'] };
    }
    const values = prepare(doc), matched = new Set();
    let points = 0;
    for (const word of terms) {
      const i = values.findIndex(group => group.some(v => v.includes(word)));
      if (i === -1) return null;
      matched.add(fields[i]);
      points += weights[i];
    }
    const exact = phrase || terms.length > 1 ? values.some(group => group.some(v => v.includes(query))) : false;
    if (phrase && !exact) return null;
    if (terms.length > 1 && exact) points += 2;
    const tier = values[3][0] === query ? 3 : terms.every(t => title.includes(t)) ? 1 : 0;
    return { doc, tier, points, matchedIn: [...matched] };
  }

  function fragment(raw, terms) {
    const pos = terms.map(t => raw.toLowerCase().indexOf(t)).filter(i => i >= 0);
    const start = pos.length ? Math.max(0, Math.min(...pos) - 36) : 0;
    const text = Array.from(raw.slice(start, start + 240)).slice(0, 118).join('');
    return (start ? '…' : '') + text + (raw.length > start + text.length ? '…' : '');
  }

  // 표 머리글과 자료 행을 구분한다. 이스케이프한 수직선은 셀 내용이다.
  const cells = text => text.slice(1, -1).split(/(?<!\\)\|/u)
    .map(s => s.trim().replace(/[\x60*]/g, '').replace(/\\\|/g, '|'));

  function tableMatch(table, text, intent, terms, focus) {
    const row = cells(text);
    if (row.length !== table.names.length || !row[0]) return;
    const key = row[0].replace(/^\[([^\]]+)\]\(.*\)$/, '$1');
    const at = intent.indexOf(key);
    const exact = at >= 0 && !/[\da-z]/.test(intent[at - 1] || '') &&
      !/[\da-z]/.test(intent[at + key.length] || '') && (key.length > 1 || /[a-z0-9]/.test(key));
    const clues = [...terms, ...focus];
    const count = clues.filter(t => t.length > 1 && hasHint(key, t)).length;
    const column = table.names.findIndex((s, i) => i && row[i] && s.length > 1 &&
      (intent.includes(s) || clues.some(t => t.length > 1 && s.includes(t))));
    // 열 이름만으로 같은 표의 모든 행을 가점하지 않는다.
    // 행 이름 대신 설명으로 묻는 질문에는 열과 행 값이 함께 맞아야 한다.
    const valueMatch = column > 0 && focus.some(t => t.length >= 2 && !table.names.some(s => s.includes(t)) &&
      row.slice(1).some(value => value.includes(t)));
    const weight = exact ? 10 : count && key.length <= 32 ? Math.min(4, 2 * count) : valueMatch ? 4 : 0;
    return { header: table.line, key, target: row[column],
      bonus: weight + (column > 0 && weight ? 4 : 0) };
  }

  // 기존 일치 줄과 별도로, 절 제목을 포함해 검색어를 가장 잘 설명하는 원문 한 줄을 찾는다.
  const sectionQuestion = /해결|수정|고쳤|바로잡|막기|방지|고친|대처|버렸|버린|기각|포기|채택하지|원인|이유|않았던|어째서|때문/;
  const clockQuestion = /몇\s*시|시각|시간|언제부터|언제까지/;
  function evidence(lines, terms, fmEnd, focus, { step, question = false, guard, intent, review, rule, title = '' } = {}) {
    const headings = [];
    const request = question && !guard?.hard ? intent || '' : '';
    const asksClock = question && clockQuestion.test(intent || focus.join(' '));
    const topical = title && terms.some(t => t.length > 1 && normalize(title).includes(t));
    const asksFix = /해결|수정|고쳤|바로잡|막기|방지|고친|대처/.test(request);
    const asksRejected = /버렸|버린|기각|포기|채택하지/.test(request);
    const asksCause = /원인|이유|않았던|어째서|때문/.test(request);
    let best = 0, result, fence, comment, table;
    for (let i = fmEnd + 1; i < lines.length; i++) {
      const raw = lines[i];
      if (table && !/^\s*\|.*\|\s*$/.test(raw)) table = null;
      const marker = raw.match(/^ {0,3}(`{3,}|~{3,})(.*)$/);
      if (marker) {
        if (!fence) fence = marker[1];
        else if (marker[1][0] === fence[0] && marker[1].length >= fence.length && !marker[2].trim()) fence = null;
        continue;
      }
      if (question && !fence && (comment || raw.includes('<!--'))) {
        comment = !raw.includes('-->');
        continue;
      }
      if (fence || !raw.trim() || /^\s*<!--/.test(raw)) continue;
      const heading = raw.match(/^ {0,3}(#{1,6})\s+(.+?)\s*$/);
      if (heading) {
        const level = heading[1].length;
        headings.length = level - 1;
        if (level === 1) continue;
        headings.push(heading[2].replace(/\s+#+$/, '').slice(0, 100));
      }
      const text = normalize(raw);
      if (rule && (heading || text.startsWith('|') ||
          !/(?:허용|차단|거부|금지|해야|필수|가능|불가|승인|이상|이하|미만|초과|requires?|always)/i.test(text) ||
          !/(?:[0-9]|경우|때만|이면|하면|조건|기준|예외|다만|한해서|unless|except)/i.test(text))) continue;
      let cell;
      if (intent && text.startsWith('|') && text.endsWith('|')) {
        if (headerRule.test(lines[i + 1]?.trim() || '')) {
          table = { line: i + 1, names: cells(text) };
          continue;
        }
        if (headerRule.test(text)) continue;
        if (table) cell = tableMatch(table, text, intent, terms, focus);
      }
      if (guard && (!guard.accepts(text) || guard.deny && (!guard.local(text) || guard.competing(text)))) continue;
      if (review && (heading || review.skip.has(i + 1))) continue;
      if (step && (!heading || text.match(/^#{2,6} task (\d+)\b/)?.[1] !== step)) continue;
      const count = terms.filter(t => text.includes(t)).length;
      if (!count && !question) continue;
      // 제목에 이미 있는 단어만 반복한 줄보다 다른 조건까지 뒷받침하는 줄을 고른다.
      const extra = focus.filter(t => question ? hasHint(text, t) : text.includes(t)).length;
      const section = headings.at(-1) || '';
      const fix = asksFix && /^(해결|조치|수정|적용한 것)/.test(section);
      const technical = fix && /\x60[^\x60\n]*[(:=][^\x60\n]*\x60/.test(raw) && !/\b(?:commit|merge|PR #)\b/i.test(raw);
      if (!count && !extra && !cell?.bonus && !(technical && topical) && (!guard || !guard.deny && !guard.keys && guard.exception)) continue;
      // 이미 읽은 대목에 없는 단서와 새 검색어가 실제로 있는 본문을 우선한다.
      const gain = review ? review.missing.filter(t => hasHint(text, t)).length * 4 +
        review.retry.filter(t => hasHint(text, t)).length * 3 +
        Math.max(0, 3 - Math.abs(i + 1 - review.near)) : 0;
      // 개방·마감 등 시각을 묻는 경우 절 안의 절대 시각을 단순 행동 언급보다 우선한다.
      const clock = asksClock && !heading && /(?:^|[^0-9])(?:[01]?\d|2[0-3])(?:\s*시(?!간|즌)|:[0-5]\d(?!\d))/.test(text);
      const sectionScore = heading ? 0 :
        asksRejected && /버린|대안|기각/.test(section) ? 10 :
        asksCause && /원인|이유/.test(section) ? 8 :
        fix ? (technical ? 14 : 5) : 0;
      const score = gain + sectionScore + (clock ? 8 : 0) + (cell?.bonus || 0) + count * (question ? 2 : 4) + extra * 5 + (heading ? 0 : 1) + (headings.length > 1 ? 1 : 0);
      if (score <= best) continue;
      best = score;
      result = { section: headings.filter(Boolean), line: i + 1, snippet: fragment(raw, terms), ...(cell && { cell }), ...((sectionScore || clock) && { intentMatch: true }) };
      if (!question && score === terms.length * 4 + focus.length * 5 + 2) break;
    }
    return result;
  }

  function excerpt(doc, terms, matched, auto) {
    const empty = { line: null, snippet: '' };
    if (!terms.length || matched.every(x => x === 'path')) return empty;
    const lines = doc.text.split('\n');
    let best = 0, line = -1;
    const fmEnd = lines[0] === '---' ? lines.indexOf('---', 1) : -1;
    for (let i = 0; i < lines.length; i++) {
      const raw = lines[i];
      if (i <= fmEnd && !((matched.includes('tags') && /^tags:/.test(raw)) ||
          (matched.includes('title') && /^title:/.test(raw)))) continue;
      const s = normalize(raw);
      const count = terms.filter(t => s.includes(t)).length;
      if (count && matched.includes('title') && (/^#\s/.test(raw) || (i <= fmEnd && /^title:/.test(raw)))) {
        line = i; break;
      }
      if (count > best) { best = count; line = i; }
      if (best === terms.length && !matched.includes('title')) break;
    }
    const hit = line < 0 ? empty : { line: line + 1, snippet: fragment(lines[line], terms) };
    const title = normalize(doc.title);
    const focus = auto && terms.length > 1 ? terms.filter(t => t.length > 1 && !title.includes(t)) : [];
    const proof = evidence(lines, terms, fmEnd, focus);
    if (proof) hit.evidence = proof;
    return hit;
  }

  // 원문으로 못 찾을 때만 질문 끝과 조사를 덜어 낸다. 한 글자 어간은 만들지 않는다.
  function reformulate(query) {
    const parts = query.replace(/[?？!。]+$/u, '').split(' ');
    const filler = /^(왜|어떻게|어디서|어디에|어떤|좀|관련해서|대해서|알려줘|알려주세요|찾아줘|찾아주세요|보여줘|보여주세요|설명해줘|있나요|있어|있는데|있어요|했어|하나요|하는지)$/;
    return parts.filter(p => !filler.test(p)).map(p => {
      if (!/^[가-힣a-z0-9]+$/.test(p)) return p;
      return p.replace(/(?<=.{2})(?:에서는|으로는|에서|으로|에게|까지|부터|처럼|하고|했나요|했어|나요|인가요|의|을|를|은|는|과|와|에|가)$/u, '');
    }).filter(Boolean).join(' ');
  }

  // 문서 종류를 묻는 말은 주제어와 구분한다. 유형 필터와 달리 다른 후보를 제거하지 않는다.
  const purposes = [
    ['decision', / (?:결정(?: 사항| 이유| 근거)?|채택 이유|선택 이유|결정문|결정한 이유|왜 정했어|차이)$/],
    ['requirement', / (?:요구사항|요구 사항|완료 조건|도입 목표|구현 범위)$/],
    ['design', / (?:설계(?:서| 문서)?|아키텍처|내부 구조)$/],
    ['plan', / (?:구현 계획|작업 계획|계획서|구현 순서|실행 순서)$/],
    ['issue', / (?:버그|장애|오류|실패 원인|재현 방법|이슈)$/],
    ['convention', / (?:코딩 규칙|작성 규칙|준수 규칙|컨벤션|용어집|용어 뜻)$/],
    ['idea', / (?:아이디어|제안|초기 구상)$/],
    ['roadmap', / (?:로드맵|출시 일정|배포 일정)$/],
  ];

  function purpose(query) {
    const plain = reformulate(query);
    for (const [type, pattern] of purposes) {
      const topic = plain.replace(pattern, '');
      if (topic && topic !== plain) return { type, topic };
    }
    if (/^v?\d+\.\d+\.\d+$/.test(plain)) return { type: 'roadmap' };
    const step = plain.match(/ (\d{1,3})단계$/);
    if (step) return { type: 'plan', step: step[1], subject: plain.slice(0, step.index) };
    if (/(?:^| )(?:버그|오류|장애|실패|깨짐|지연|누락|고장|안됨)(?: |$)/.test(plain)) return { type: 'issue' };
    if (/(?:^| )(?:근거|차이|채택|개선했|결정했)/.test(query)) return { type: 'decision' };
    if (/(?:^| )(?:배치|레이아웃|목차|시안 [a-z])(?: |$)/.test(plain)) return { type: 'design' };
    if (/(?:^| )(?:#\d+|v?\d+\.\d+\.\d+)(?: |$)/.test(plain)) return { type: 'requirement' };
    return {};
  }

  function taskHeading(doc, step) {
    const lines = doc.text.split('\n');
    const end = lines[0] === '---' ? lines.indexOf('---', 1) : -1;
    return evidence(lines, ['task ' + step], end, [], { step });
  }

  function prioritize(hits, intent) {
    // 설계·계획과 같은 파일 이름을 쓰는 요구사항은 주제의 진입점이다.
    const siblingKey = doc => doc.path.split('/').slice(0, -2).join('/') + '/' + doc.path.split('/').at(-1);
    const siblings = new Set();
    if (!intent.type) {
      for (const { doc } of hits) {
        if (doc.fm.type === 'design' || doc.fm.type === 'plan') siblings.add(siblingKey(doc));
      }
    }
    for (const hit of hits) {
      const { doc, terms } = hit;
      if (hit.tier === 3) continue;
      if (intent.type) {
        if (doc.fm.type !== intent.type) continue;
        // 직접 지정한 종류는 주제 일치와 함께 반영한다. 추정한 종류는 약하게 반영한다.
        hit.tier = Math.max(hit.tier, intent.topic ? 2 : 1);
        hit.points += (intent.topic ? 8 : 3) * terms.length;
      } else if (doc.fm.type === 'requirement' && hit.tier && terms.length >= 2) {
        if (siblings.has(siblingKey(doc))) {
          hit.tier = 2;
          hit.points += 3;
        } else if (hit.tier === 1) hit.points++;
      }
    }
  }

  const spellings = [
    ['반응형', 'responsive'], ['워크로그', '작업 일지'],
    ['코덱스', 'codex'], ['클로드', 'claude'], ['깃허브', 'github'], ['깃헙', 'github'],
    ['깃', 'git'], ['파워셸', 'powershell'], ['파워쉘', 'powershell'], ['사일로루트', 'siloroot'],
    ['마크다운', 'markdown'], ['자바스크립트', 'javascript'], ['타입스크립트', 'typescript'],
    ['윈도우', 'windows'], ['리눅스', 'linux'], ['맥오에스', 'macos'],
    ['플러그인', 'plugin'], ['드래그', 'drag'], ['페이지', 'pages'], ['브라우저', 'browser'],
    ['캐시', 'cache'], ['서버', 'server'], ['뷰어', 'viewer'], ['인덱스', 'index'],
  ];

  // 단독으로는 모호한 표현을 다단어 검색의 보충 후보에만 쓴다.
  // 업무 공간에만 있는 이름은 위 표가 아니라 해당 범위의 용어집에서 읽는다.
  const variants = new Map([
    ['기존', ['이전', 'existing']], ['이전', ['기존', 'existing']],
    ['자료', ['문서', 'docs']], ['문서', ['자료', 'docs']],
    ['이관', ['가져오기', 'import']], ['가져오기', ['불러오기', 'import']],
    ['내보내기', ['저장', 'export']], ['불러오기', ['가져오기', 'import']],
    ['배포판', ['버전', 'release']], ['릴리스', ['버전', 'release']],
    ['지연', ['느림', 'lag']], ['느림', ['지연', 'lag']],
    ['감지', ['확인', 'detect']], ['검출', ['감지', 'detect']],
    ['설정', ['옵션', 'config']], ['설치', ['설치하기', 'install']],
    ['동기화', ['동기', 'sync']], ['변경', ['수정', 'change']],
  ]);

  // 치환 결과를 다시 확장하지 않는다. 전체 치환과 한 단어 치환을 먼저 시도하고,
  // 세 단어 이상일 때만 한 단어를 빼되 숫자·식별자·부정 표현은 건드리지 않는다.
  function recoveryQueries(base, expand, rewrite) {
    const words = [...new Set(base.split(' '))];
    if (words.length < 2 || words.length > 6) return [];
    const queries = new Set();
    const add = parts => {
      const q = [...new Set(parts)].join(' ');
      if (q && q !== base && q.length <= 256) queries.add(q);
    };
    if (expand) {
      const substitute = (word, i) => variants.get(word)?.[i] ??
        (i === 1 ? spellings.find(([a]) => a === word)?.[1] : undefined) ?? word;
      for (const i of [0, 1]) add(words.map(w => substitute(w, i)));
      for (const word of words) {
        for (const alt of variants.get(word) || []) add(words.map(w => w === word ? alt : w));
      }
    }
    const negative = /^(제외|금지|차단|미지원|불가|없이|않|없|아닌|안됨)/;
    if (rewrite && words.length >= 3 && !words.some(w => negative.test(w))) {
      for (let i = words.length - 1; i >= 0; i--) {
        if (!/^[가-힣]{2,}$/.test(words[i])) continue;
        const remaining = words.filter((_, j) => i !== j);
        if (remaining.every(w => w.length >= 2)) add(remaining);
      }
    }
    return [...queries].slice(0, 8);
  }
  const glossaries = new WeakMap();
  function glossary(doc) {
    if (glossaries.has(doc)) return glossaries.get(doc);
    const aliases = [];
    let table = false, fence = false;
    for (const line of doc.text.split('\n')) {
      if (/^\s*(?:~{3,}|\x60{3,})/.test(line)) fence = !fence;
      if (fence || !/^\s*\|/.test(line)) { table = false; continue; }
      const [, a, b] = line.split('|', 3).map(normalize);
      if (!a || !b) { table = false; continue; }
      if ((a === '용어' && b === '별칭') || (a === 'term' && b === 'aliases') ||
          (a === '화면에서' && b === '부르는 말')) { table = true; continue; }
      if (!table || /^:?-+:?$/.test(a)) continue;
      for (const word of b.split(',').map(normalize)) {
        if ([a, word].every(v => /^[\p{L}\p{N} ._+-]{1,48}$/u.test(v))) aliases.push([a, word]);
        if (aliases.length >= 256) break;
      }
      if (aliases.length >= 256) break;
    }
    glossaries.set(doc, aliases);
    return aliases;
  }

  // 같은 자리에서 바꾼 단어를 또 풀지 않는다. 서로 다른 자리의 표기 차이는 함께 처리한다.
  function expansions(query, dictionaries) {
    const variants = new Set([query]);
    const aliases = [...spellings, ...dictionaries.flatMap(glossary)];
    for (const [left, right] of aliases) {
      const [from, to] = (' ' + query + ' ').includes(' ' + left + ' ') ? [left, right] : [right, left];
      const pattern = ' ' + from + ' ';
      if (!(' ' + query + ' ').includes(pattern)) continue;
      for (const current of [...variants]) {
        variants.add((' ' + current + ' ').replace(pattern, ' ' + to + ' ').trim());
        if (variants.size >= 9) return [...variants].slice(1);
      }
    }
    return [...variants].slice(1);
  }

  // 부분 일치를 쓰므로 TF는 겹치지 않는 출현 횟수, 길이는 정규화한 필드의 문자 수다.
  // DF와 평균 길이를 모든 필터 통과 문서에서 구한다. 교집합만 세면 희귀도가 사라진다.
  function bm25(corpus, terms, hits) {
    if (hits.length < 2) return;
    const df = terms.map(() => 0), rows = new Map();
    let total = 0;
    for (const doc of corpus) {
      const text = prepare(doc).flat().join('\n');
      const tf = terms.map((word, i) => {
        let count = 0, at = 0;
        while ((at = text.indexOf(word, at)) >= 0) { count++; at += word.length; }
        if (count) df[i]++;
        return count;
      });
      total += text.length;
      rows.set(doc, { length: text.length, tf });
    }
    const avg = total / corpus.length || 1;
    const idf = df.map(n => Math.log(1 + (corpus.length - n + 0.5) / (n + 0.5)));
    for (const hit of hits) {
      const { length, tf } = rows.get(hit.doc);
      const k = 1.2 * (0.25 + 0.75 * length / avg);
      hit.bm = tf.reduce((sum, n, i) => sum + idf[i] * n * 2.2 / (n + k), 0);
    }
  }

  function follow(corpus, hits, page, limit) {
    const available = new Map(corpus.map(d => [d.path, d]));
    const seen = new Set(hits.map(h => h.doc.path));
    const links = [];
    for (const { doc } of page.slice(0, 3)) {
      for (const refs of doc.refs || []) {
        const path = refs.find(p => available.has(p));
        if (!path || seen.has(path)) continue;
        const target = available.get(path);
        links.push({ path, title: target.title, type: target.fm.type || null, status: target.fm.status || null, from: doc.path });
        seen.add(path);
        if (links.length >= limit) return links;
      }
    }
    return links;
  }

  // 순위를 정한 뒤 전송할 정보만 줄인다. 본문을 생략해도 같은 판의 원문 행을 다시 열 수 있다.
  function brief(hit) {
    const { path, type, status, matchedQuery, evidence } = hit;
    const short = (value, n) => {
      const chars = Array.from(value.slice(0, n * 2 + 1));
      return chars.length <= n ? value : chars.slice(0, n - 1).join('') + '…';
    };
    const item = { path, title: short(hit.title, 48), type, status };
    if (matchedQuery) item.matchedQuery = matchedQuery;
    const line = evidence?.line ?? hit.line;
    if (line) item.line = line;
    const heading = evidence?.section.at(-1);
    if (heading && heading !== hit.title) item.section = short(heading, 24);
    if (evidence && !/^ {0,3}#{1,6}\s/.test(evidence.snippet)) {
      item.snippet = short(evidence.snippet, 56);
    }
    return item;
  }

  // 검색어에 이미 들어간 말은 제외한다. 기본 --proof의 순위와 범위는 그대로 둔다.
  function questionTerms(question, query) {
    const words = normalize(question).match(/[\p{L}\p{N}]+(?:[._-][\p{L}\p{N}]+)*/gu) || [];
    const ignored = /^(어떤|어떻게|무엇|무슨|언제|어디|어느|얼마|왜|누가|몇|있나|있는|하는|해야|하면|하지|되는|인가|하나|나요|알려|찾아|설명|관련|대해|대한|경우|위해|할까|문서에서)/;
    const terms = new Set();
    for (let word of words) {
      if (ignored.test(word)) continue;
      word = word.replace(/(?<=.{2})(?:에서는|으로는|에서도|하려면|했을|하는지|인가요|하나요|으로|에서|까지|에게|보다|처럼|하면|하고|하는|해야|할지|했나|한다|했나요|나요|인가|의|은|는|을|를|과|와|이|가|에|로|도)$/u, '');
      if ((word.length > 1 || /^\d$/.test(word)) && !query.includes(word)) terms.add(word);
      if (terms.size === 12) break;
    }
    return [...terms];
  }

  function hasHint(text, term) {
    if (!/^\d/.test(term)) return text.includes(term);
    // 1단계와 11단계, 3과 30을 구분한다.
    for (let i = text.indexOf(term); i !== -1; i = text.indexOf(term, i + 1)) {
      if (i && /\d/.test(text[i - 1])) continue;
      if (/\d$/.test(term) && /\d/.test(text[i + term.length])) continue;
      return true;
    }
    return false;
  }

  // 원인·환경을 설명하는 앞 절은 검색 단서로 남긴다. 질문의 핵심에
  // 숫자나 금지가 다시 나오는 경우와 명시적으로 인용한 표현은 보존한다.
  function questionParts(question) {
    const text = normalize(question);
    const boundary = /(?:사례|사건|상황|환경|문제|실험|시험|테스트|검증|작업|버전|시안|프로젝트|기능|과정|화면|기록|당시|오류)(?:에서(?:는)?|의|로|엔|에|중)?[,，]?\s+|(?:했을|됐을|없을|하던|하였을|있던|던|났을|였을|할) 때(?:는|에도)?[,，]?\s+|(?:했는데|됐는데|였는데|었는데|했지만|됐지만|고 나서|한 뒤)[,，]?\s+/gu;
    for (const m of text.matchAll(boundary)) {
      const end = m.index + m[0].length;
      const context = text.slice(0, end), focus = text.slice(end);
      if (!/(?:어떻|어떤|무엇|무슨|어디|어느|뭐|왜|누가|몇|얼마|언제|어떡|뭘|어땠|어때|인가요)/.test(focus)) continue;
      if (/어떤|무엇|무슨|어디|왜|몇|얼마|반드시|정확히|필수|기준|최대|최소|이상|이하|미만|초과/.test(context)) break;
      // 작업 자체의 수량·단위는 단순히 ‘할 때’로 끝났다는 이유로 완화하지 않는다.
      const incident = /없|않|금지|제외|못|불가|실패|차단|안[ 되돼]/.test(context);
      if (incident || /\d/.test(context) && !m[0].includes('할 때')) return { context, focus };
    }
    return { context: '', focus: text };
  }

  // 따옴표 안 표현은 조사나 복합어를 바꾸지 않고 비교한다.
  function requirements(query, question, must) {
    const input = normalize([query, question, ...list(must)].join(' '));
    const phrases = [...new Set([...list(must).map(normalize),
      ...[...input.matchAll(/"([^"]+)"|“([^”]+)”|「([^」]+)」/gu)].map(m => normalize(m[1] || m[2] || m[3]))].filter(Boolean))];
    const { context, focus } = questionParts(question);
    const numeric = text => [...new Set(text.match(/\d+(?:[.,]\d+)*(?:%|px|ms|kb|mb|gb|초|분|시간|일|주|개월|년|단계|차례|회|개소|개|건|명|줄|자|배|쪽|번|세션|토큰|포트)?/gu) || [])];
    const mentioned = context ? numeric(context) : [];
    const required = mentioned.length ? numeric([focus, ...phrases].join(' ')) : [];
    const numbers = numeric(input).filter(t => !mentioned.includes(t) || required.includes(t));
    const negative = /금지|비목표|범위 밖|하지 않|빼기로|제외|차단|미지원|불가|불허|없(?!애|앴)|않|못[하한해할했]|(?:^|\s)(?:안|못)\s|안[되돼됨]|아니[라다며면]|아닌|말아|말라|빼야|예외|생략|건너뛰|건너뛴|무시|불필요|거부|하지마/;
    const backgroundDeny = negative.test(context) && !negative.test(focus.replaceAll('예외', '')) &&
      !phrases.some(p => negative.test(p));
    const deny = !backgroundDeny && negative.test(input.replaceAll('예외', ''));
    const optional = mentioned.filter(t => !numbers.includes(t));
    const exception = /예외|다만|한해서|한하여|일 때만|경우에만|때에만|해도 되|허용되는 경우|어떤 경우|특례/;
    const wantsException = exception.test(input);
    const inverse = /(?:금지|제외|차단|생략|무시|거부)(?:하|되|시키)?지\s*않|(?:금지|제외|차단)\s*대상이?\s*아니/;
    const inverted = inverse.test(context ? focus : input);
    const opposite = s => inverse.test(s) !== inverted;
    // 주제/목적격 조사로 명시된 대상을 우선한다. '손님은 조회 가능,
    // 관리자만 삭제 금지'의 부정 표현을 손님에게 적용하지 않는다.
    const targets = [...focus.matchAll(/(?:^|[\s"'“”])([\p{L}\p{N}._-]{2,}?)(?:에게는|에서는|에게|은|는|을|를)(?=\s|["'”])/gu)]
      .map(m => m[1]).filter(t => !/^(무엇|어디|그것|어떻|어느|경우|하면|있|하|되|때문|이유|조건|대상|예외|어떤)/.test(t));
    const topics = new Set(query.split(' '));
    const subject = targets.find(t => ['은', '는', '에게', '에서는'].some(end =>
      focus.startsWith(t + end + ' ')));
    const actor = subject || targets.find(t => topics.has(t) &&
      ['은', '는', '에게', '에서는'].some(end => focus.includes(t + end + ' ')));
    const primary = actor || targets.find(t => topics.has(t));
    const clauses = s => s.split(/(?:[.!?;]\s+|,\s+|지만\s+|(?:하고|이며|인데|하되|반면)\s+|[|]\s*(?=[^|]+[은는]\s))/);
    // 대상을 생략한 문장은 주변 맥락을 쓸 수 있다. 다른 주체가
    // 명시됐거나 대조절에만 금지가 있는 경우는 구별한다.
    const competing = s => actor && !s.includes(actor) &&
      /^(?:[-*>]\s*)?[\p{L}\p{N}._-]{2,}?(?:은|는|에게는|에서는)\s/u.test(s);
    const local = s => {
      if (!negative.test(s)) return false;
      if (!primary || !s.includes(primary)) return !opposite(s);
      const parts = clauses(s);
      if (parts.length === 1) return !opposite(s);
      const own = parts.filter(p => p.includes(primary));
      if (own.some(p => negative.test(p) && !opposite(p))) return true;
      // 예시·이유·후속 문장에서 대상을 생략해도 앞의 주제가 이어질 수 있다.
      // 다른 대상의 명시적 부정이나 본인에 대한 허용이 있으면 결합하지 않는다.
      return !opposite(s) && !own.some(p => /허용|가능|승인|해도 되/.test(p)) &&
        !parts.some(p => !p.includes(primary) && negative.test(p) &&
          /(?:^|\s)[\p{L}\p{N}._-]{2,}(?:은|는|만|에게|에서는|을|를)\s/u.test(p));
    };
    const hard = !!(phrases.length || numbers.length || deny || wantsException);
    if (!hard && !optional.length && !backgroundDeny) return null;
    const matchNumber = (s, token) => {
      const raw = token.match(/^[\d.,]+/)[0], unit = token.slice(raw.length);
      for (let at = s.indexOf(raw); at >= 0; at = s.indexOf(raw, at + 1)) {
        const tail = s.slice(at + raw.length);
        if (/\d(?:[.,])?$/.test(s.slice(Math.max(0, at - 2), at)) || /^(?:[.,])?\d/.test(tail)) continue;
        if (!unit || (tail.trimStart().startsWith(unit) && !(unit === '개' && tail.trimStart().startsWith('개월')))) return true;
      }
      return false;
    };
    return {
      hard, focus: context && focus, category: /비목표/.test(input),
      // 배경이 다른 문서는 소폭 감점하되 검색 결과에서는 지우지 않는다.
      penalty: text => (backgroundDeny && !negative.test(text) ? 2 : 0) +
        (optional.some(t => !matchNumber(text, t)) ? 3 : 0),
      quoted: !!phrases.length, deny, primary, actor, local, competing, exception: wantsException,
      keys: [...phrases, ...numbers.map(t => t.match(/^[\d.,]+/)[0])].filter(t => t.length > 1).join(' '),
      accepts: s => (!deny || negative.test(s)) && phrases.every(t => s.includes(t)) && numbers.every(t => matchNumber(s, t)),
    };
  }

  // 가장 짧은 색인 목록의 길이만 읽는다. 자주 나오는 단어로 모든 문서를 펼치지 않는다.
  function estimate(index, word) {
    let size = Infinity;
    for (const pair of pairs([word])) size = Math.min(size, index.get(pair)?.length || 0);
    return size;
  }

  // 같은 절 안에서 근거가 되는 행과 보조 행 하나를 고른다. 절 경계,
  // 코드 블록, 주석을 넘어서 서로 다른 규칙을 이어 붙이지 않는다.
  const bareRule = /^(?:#{1,6}|[-+*]|\d+[.)])\s+(?:비목표|금지|제외|범위 밖|차단)(?: 항목| 사항| 대상)?[:：]?$/;
  const mixedRule = /(?:^|\s)목표(?:와|[·/]| 및 |, )\s*비목표/;
  const headerRule = /^\|(?:\s*:?-+:?\s*\|)+$/;
  function passage(lines, topic, hints, guard, near, anchor = false, skip) {
    const end = lines[0] === '---' ? lines.indexOf('---', 1) : -1;
    const words = [...new Set([...topic, ...hints])];
    const recent = [];
    let fence, comment, best;
    function offer(main, other) {
      if (skip && (skip.has(main.n) || !main.words.length)) return;
      if (guard?.deny && (bareRule.test(main.text) || main.heading && mixedRule.test(main.text))) return;
      const parent = !!other && main.parent === other.n;
      const inherited = parent && guard?.deny && (!main.blocked || guard.category) &&
        other.blocked && !mixedRule.test(other.text) &&
        (other.heading || bareRule.test(other.text) || other.context || /(?:금지|제외|차단|비목표)$/.test(other.text)) &&
        main.words.length && !guard.competing(other.text) && !guard.competing(main.text) &&
        !/허용|가능|예외|제외하지|금지하지/.test(main.text);
      if (guard?.category && !inherited && !/비목표|범위 밖|제외|하지 않기로|빼기로/.test(main.text)) return;
      // 제목이나 표 머리글은 원문을 해석할 때만 보충한다. 서로 다른
      // 자료 행의 숫자나 필수 표현은 하나로 합치지 않는다.
      const structural = parent && anchor && !guard?.exception && !guard?.deny &&
        other.text.length <= 72 && !/^#\s/.test(other.text) &&
        (main.indent != null || other.tableHead || other.heading);
      if (other && main.table && other.table && !other.tableHead) return;
      // 같은 깊이의 목록을 부모로 오인해 조건을 합치지 않는다.
      if (other && main.indent != null && other.indent != null && !parent &&
          !main.continues && !other.continues && (guard || main.parent !== other.parent)) return;
      const child = parent && other.n === near && main.words.length > 0;
      if (near && !child && Math.abs(near - main.n) > (anchor ? 0 : 5)) return;
      if (guard?.deny && !main.blocked && !inherited) return;
      if (other && main.text.startsWith('|') && other.text.startsWith('|') && guard &&
          !guard.accepts(main.text)) return;
      const text = other ? main.text + '\n' + other.text : main.text;
      if (guard && !guard.accepts(text)) return;
      if (guard?.deny && guard.competing(main.text) && !(other?.context && other.n < main.n && other.text.includes(guard.actor))) return;
      if (other && guard?.deny && !inherited && !guard.accepts(main.text)) {
        // 다른 문장의 허용 대상을 금지 조항의 대상으로 바꾸지 않는다.
        if (other.n > main.n || (!other.context && !parent) || other.blocked) return;
      }
      const count = other ? other.words.filter(t => !main.words.includes(t)).length : 0;
      if (other?.heading && !structural && !inherited && !count && (!guard || guard.accepts(main.text))) return;
      // 예외를 요청한 경우 본문 규칙과 같은 절의 단서 조항을 함께 남긴다.
      const exception = other && guard?.exception && main.special !== other.special &&
        (other.continues || main.continues || count > 0);
      if (other && guard?.deny && !parent && !guard.exception && !other.context && !other.blocked && !other.continues) return;
      const together = other && (parent || other.context && other.n < main.n || main.context && main.n < other.n ||
        other.n === main.n + 1 && other.continues);
      if (other && !count && !exception && !together && (!guard || guard.accepts(main.text))) return;
      if (other && !structural && !inherited && !other.words.length && !other.continues && !other.context && !exception && (!guard || guard.accepts(main.text))) return;
      const extra = other ? Math.min(9, 3 * count) + (exception ? (other.continues ? 9 : 5) : 0) + (together ? 2 : 0) -
        Math.abs(other.n - main.n) * 0.6 - 1 : 0;
      const distance = near ? Math.abs(main.n - near) : 0;
      const score = main.score + extra + (structural ? 5 : 0) + (parent && (inherited || count && !guard?.exception) ? 6 : 0) +
        (near ? Math.max(0, 10 - 3 * distance) : 0);
      if (score <= (best?.score ?? -Infinity)) return;
      best = { line: main.n, other: other?.n, text, score, parent, inherited };
    }
    for (let i = end + 1; i < lines.length; i++) {
      const raw = lines[i];
      const mark = raw.match(/^ {0,3}(\x60{3,}|~{3,})(.*)$/);
      if (mark) {
        recent.length = 0;
        if (!fence) fence = mark[1];
        else if (mark[1][0] === fence[0] && mark[1].length >= fence.length && !mark[2].trim()) fence = null;
        continue;
      }
      if (fence) continue;
      if (comment || raw.includes('<!--')) {
        comment = !raw.includes('-->');
        recent.length = 0;
        continue;
      }
      const text = normalize(raw);
      if (!text || /^\|?[\s:|-]+\|$/.test(text)) continue;
      const heading = /^#{1,6}\s/.test(text);
      if (heading) recent.length = 0;
      const matched = words.filter(w => hasHint(text, w));
      const special = /다만|단[, ]|예외|한해|한하여|대신|경우에만|때만|만 허용|라도|에만|일 때|이면|라면|제외/.test(text);
      const blocked = !!guard?.deny && guard.local(text);
      const context = heading || /[:：]$/.test(text) || /(?:경우|이면|라면|일 때|한해)[, ]?$/.test(text);
      const continues = /^(?:[-*>]\s*)?(?:다만|단[, ]|이때|이 경우|그래서|그러나|예외|대신|반면|따라서)/.test(text);
      const score = matched.reduce((s, t) => s + (hints.includes(t) ? 5 : 3), 0) +
        (guard?.exception && special ? 5 : 0) + (guard?.primary && text.includes(guard.primary) ? 3 : 0) +
        (guard?.accepts(text) ? 4 : 0) + (heading ? -2 : 1);

      while (recent.length && i + 1 - recent[0].n > 5) recent.shift();
      const table = text.startsWith('|') && text.endsWith('|');
      const tableHead = table && headerRule.test(lines[i + 1]?.trim() || '');
      const bullet = raw.match(/^(\s*)(?:[-+*]|\d+[.)])\s+/);
      const indent = bullet ? bullet[1].replace(/\t/g, '    ').length : null;
      let parent;
      // 가장 가까운 낮은 들여쓰기 또는 절 제목까지만 상속한다.
      for (let j = recent.length - 1; j >= 0; j--) {
        const prev = recent[j];
        if (table && prev.table) {
          if (prev.tableHead && !tableHead && lines.slice(prev.n, i).every(s => s.trim().startsWith('|'))) {
            parent = prev.n;
            break;
          }
          continue;
        }
        if (prev.heading || indent != null && (prev.indent != null && prev.indent < indent ||
            prev.indent == null && prev.context)) { parent = prev.n; break; }
        if (prev.indent == null && !prev.context && indent != null) break;
      }
      const row = { n: i + 1, text, words: matched, score, context, special, blocked, continues, heading, parent, indent, table, tableHead };
      if (matched.length || blocked || guard?.accepts(text) || guard?.exception && special) offer(row);
      for (const prev of recent) {
        if (prev.n !== parent && !prev.words.length && !prev.context && !prev.special && !prev.blocked && !guard) continue;
        if (!matched.length && !special && !continues && !blocked && !guard) continue;
        if (prev.words.length || prev.blocked || guard?.accepts(prev.text)) offer(prev, row);
        if (!heading && (matched.length || blocked || guard?.accepts(text))) offer(row, prev);
      }
      recent.push(row);
    }
    return best;
  }

  // 짧은 검색어가 원문과 달라도 질문 뒤쪽에 남은 판정 대상과 예외를 함께 찾는다.
  // 용어집은 검색 범위 안에서 읽은 것만 쓰고 별칭을 연쇄 확장하지 않는다.
  function indirectTerms(query, question, dictionaries, current) {
    const terms = new Set();
    const text = normalize(query + ' ' + question);
    const parts = text.split(/[^\p{L}\p{N}._+-]+/u);
    const generic = /^(현행|현재|적용|기준|조건|판정|예외|확정|확정된|최종|규칙|정책|채택|확인|확인해|적용되는|경우|대상|허용|차단|문서|기록|처리|여부|알려줘|알려|무관|무엇|어떻게|어떤|되는|하는|있을|얼마|관련|대한|가능|있어|알고|싶어|하나|나와|같은|무엇인가)$/;
    for (const part of parts) {
      const term = part.replace(/(?<=.{2})(?:에서는|에서도|으로|에서|까지|부터|에게|하면|하고|이라면|이면|인가요|인가|의|은|는|을|를|과|와|이|가|에|로|도)$/u, '');
      if (term.length >= 2 && !generic.test(term) && !/^\d/.test(term)) terms.add(term);
    }
    const aliases = new Set(), partial = new Map();
    const phrase = ' ' + parts.map(p => p.replace(/(?<=.{2})(?:에서|에게|으로|은|는|을|를|의|과|와|에|도)$/u, '')).join(' ') + ' ';
    for (const doc of dictionaries) {
      for (const [term, alias] of glossary(doc)) {
        if (alias.length < 2 || term.length < 2) continue;
        if (phrase.includes(' ' + alias + ' ') || terms.has(alias) || (' ' + text + ' ').includes(' ' + alias + ' ')) aliases.add(term);
        // 별칭 일부만 주어진 경우 두 글자 이상의 명사가 한 용어에만 대응하는지 검사한다.
        for (const w of alias.split(' ')) {
          if (w.length < 2 || !terms.has(w) || generic.test(w)) continue;
          if (!partial.has(w)) partial.set(w, term);
          else if (partial.get(w) !== term) partial.set(w, null);
        }
        if (aliases.size >= 4) break;
      }
      if (aliases.size >= 4) break;
    }
    if (!aliases.size) for (const term of partial.values()) {
      if (term) aliases.add(term);
      if (aliases.size >= 4) break;
    }
    if (!current && !aliases.size) return null;
    return [...new Set([...aliases, ...[...aliases].flatMap(a => a.split(' ')).filter(w => w.length >= 2),
      ...[...terms].slice(-12), ...[...terms].slice(0, 4)])];
  }

  // 사용자가 아는 화면 표현은 이슈 제목에, 실제 판정은 연결된 결정에 있을 수 있다.
  // 문서 경로도 색인에 있으므로 연결을 따라가기 위해 전체 문서 목록을 만들지 않는다.
  function ruleByTopic(hits, query, question, dictionaries, select, allowed) {
    if (!/(?:언제|기준|조건|규칙|정책|가능|허용|해도|되나|되니|되나요|줘도|줄까|할까(?!지)|때는|때야|있게|받아|어느 때|할 수|될까|되[지나요]|어느 정도)/.test(question) ||
        /이전|과거|폐기|변경|비교|바뀌|이유|원인|시안|제안|역사|초안|예전|당시|사례|어떻게 됐|했(?:어|나|지)|었(?:어|나|지)/.test(question)) return hits;
    const generic = /^(?:다시|언제|얼마나|무엇|해야|어떤|기존|관련|있는|현재|처음|주지|있게|되나|될까|줄까|할까|대해|가능|되면|되는|때는|그때|기록|규정|방침|설명|받아|기능|방법|원문|현행|적용|대상|시점|허용|이후|하나|좋아|같이|다른|정리|문제|문의|안내|신청|작업|지금|사람)$/;
    const phrases = indirectTerms(query, question, dictionaries, true);
    const words = phrases.filter(w => !generic.test(w) && w.length <= 48);
    const seeds = words.map(w => [w, select.estimate?.(w) ?? 1])
      .filter(([,n]) => n && n <= 256).sort((a,b) => a[1] - b[1]).slice(0,8);
    if (!seeds.length) return hits;
    const found = new Map(), links = [];
    const offer = (doc, strength) => {
      if (doc.fm.status === '확정') found.set(doc, Math.max(found.get(doc) || 0, strength));
    };
    const seen = new Set();
    for (const [word] of seeds) {
      for (const doc of select(word)) {
        if (seen.has(doc) || !allowed(doc)) continue;
        seen.add(doc);
        const title = normalize(doc.title);
        const matched = seeds.filter(([w]) => (title.includes(w) && !/^[a-z0-9_-]+$/.test(w)) || title.split(/[^a-z0-9_-]+/).includes(w));
        if (!matched.length) continue;
        // 한 단어만 겹치면 드문 제목 단서여야 한다. 태그나 본문 단독 일치는 따로 승격하지 않는다.
        if (matched.length === 1 && matched[0][1] > 64) continue;
        const strength = matched.reduce((s,[w,n]) => s + (w.includes(' ') ? 2 : 1) + 1 / Math.log2(2+n), 0);
        offer(doc, strength);
        if (doc.refs?.length && !['폐기','초안','보류','취소','반려','만료'].includes(doc.fm.status)) {
          links.push({doc,strength});
        }
      }
    }
    const paths = new Map();
    for (const {doc,strength} of links.sort((a,b) => b.strength-a.strength || compare(a.doc.path,b.doc.path)).slice(0,6)) {
      for (const refs of doc.refs.slice(0,4)) {
        for (const path of refs.slice(0,3)) {
          if (!paths.has(path)) {
            if (paths.size >= 12 || path.length > 512) continue;
            paths.set(path, [...select(path)].find(d => d.path === path && allowed(d)));
          }
          const target = paths.get(path);
          if (!target) continue;
          offer(target, strength);
          break;
        }
      }
    }
    const candidates = [];
    for (const [doc,strength] of [...found].sort(([a,x],[b,y]) => y-x || compare(a.path,b.path)).slice(0,12)) {
      const lines = doc.text.split('\n');
      const end = lines[0] === '---' ? lines.indexOf('---', 1) : -1;
      const terms = questionTerms(doc.title,'');
      const proof = evidence(lines, terms, end, words, {question:true, rule:true});
      if (!proof) continue;
      const text = normalize(lines[proof.line-1]);
      if (!terms.some(t => text.includes(t)) && !words.some(t => text.includes(t))) continue;
      const score = strength + words.filter(t=>text.includes(t)).length;
      candidates.push({doc,terms,proof,score,whole:lines[proof.line-1].length <= 1024});
    }
    candidates.sort((a,b)=>b.score-a.score || compare(a.doc.path,b.doc.path));
    const best = candidates[0];
    if (!best) return hits;
    const tied = candidates.filter(c => c.score >= best.score - 0.5);
    if (tied.length > 1 && hits.length) return hits;
    const {doc} = best;
    // 기존에 찾은 구체적 본문을 엉뚱한 결정으로 바꾸지 않는다.
    const first = hits[0];
    if (first?.proof && first.doc !== doc && !['보류','폐기','만료','초안'].includes(first.doc.fm.status) &&
        (first.doc.fm.status === '확정' || !first.doc.refs?.some(refs => refs.includes(doc.path))) &&
        (first.support || 0) >= 15) return hits;
    const promoted = tied.map(c => ({doc:c.doc, terms:c.terms, proof:c.proof,
      q:query, matchedIn:['body'], expanded:3, strong:tied.length === 1 && c.whole, fromTopic:true}));
    return [...promoted, ...hits.filter(h => h.doc !== doc)];
  }

  function recoverAnswers(hits, query, hints, select, allowed, conditions, indirect) {
    const guard = conditions?.hard ? conditions : null;
    const focus = conditions?.focus ? questionTerms(conditions.focus, query) : [];
    const topic = [...new Set(query.split(' ').filter(t => t.length > 1))].slice(0, 6);
    const words = [...new Set([...topic, ...hints.filter(t => t.length > 1)])];
    const seeds = words.map(word => ({ word, size: select.estimate?.(word) ?? 1 }))
      .filter(x => x.size).sort((a, b) => a.size - b.size);
    const pool = new Map();
    const add = (docs, weight) => {
      for (const doc of docs) if (allowed(doc)) pool.set(doc, (pool.get(doc) || 0) + weight);
    };
    if (indirect?.length) {
      // 앞쪽 단서가 넓거나 비어도 다른 단서 둘의 교집합으로 복구한다.
      // 큰 색인에서 단일 공통어로 전체 문서를 펼치지 않는다.
      const seeds = indirect.map(word => ({ word, size: select.estimate?.(word) ?? 1 }))
        .filter(s => s.size && s.size <= 4096).sort((a,b) => a.size - b.size).slice(0, 6);
      for (const [i, seed] of seeds.entries()) {
        if (seed.size <= 128) add(select(seed.word), 1 / Math.log2(seed.size + 2));
        for (const other of seeds.slice(i+1, i+3)) {
          const subset = select(seed.word + ' ' + other.word);
          if (subset.length <= 512) add(subset, 2 / Math.log2(subset.length + 2));
        }
      }
    }
    if (guard?.keys) add(select(guard.keys), 1);
    if (!guard?.keys || pool.size > 32) {
      const max = Math.max(32, (seeds[0]?.size || 1) * 4);
      for (const { word, size } of seeds.slice(0, 10)) {
        if (size > max && pool.size) break;
        add(select(guard?.keys ? guard.keys + ' ' + word : word), 1 / Math.log2(size + 2));
      }
    }
    const original = new Map(hits.map(h => [h.doc, h]));
    const shortlist = [...pool.keys()].filter(d => !original.has(d))
      .sort((a, b) => pool.get(b) - pool.get(a) ||
        (indirect ? Number(b.fm.status === '확정') - Number(a.fm.status === '확정') : 0) ||
        compare(a.path, b.path)).slice(0, 32);
    const additions = [];
    const check = (doc, old) => {
      const lines = doc.text.split('\n');
      const end = lines[0] === '---' ? lines.indexOf('---', 1) : -1;
      const single = evidence(lines, topic, end, indirect || hints, { question: true, guard });
      // 목록 머리만 일치하면 구체적인 내용을 가진 하위 행을 함께 찾는다.
      const label = single && guard && /^(?:#{1,6}\s|(?:[-+*]|\d+[.)])\s.*(?:비목표|금지|제외|범위 밖|차단|[:：])(?: 항목| 사항| 대상)?[:：]?$)/u
        .test(normalize(lines[single.line - 1]));
      const pair = (!single || label || guard?.category) ? passage(lines, topic, hints, guard) : null;
      const needsChild = guard?.deny && single && (bareRule.test(normalize(lines[single.line - 1])) ||
        label && mixedRule.test(normalize(lines[single.line - 1])));
      const usePair = guard?.category || needsChild || (pair?.parent && pair.other === single?.line);
      const proof = usePair ? pair : single || pair;
      if (!proof) return;
      // 후보 순위는 단일 행의 직접 일치를 우선한다. 이웃 행의 단어를
      // 더해 여러 곳에 흩어진 언급만으로 다른 후보를 앞지르지 않는다.
      const text = proof === single ? normalize(lines[single.line - 1]) : proof.text;
      const title = normalize(doc.title);
      const clues = hints.filter(t => hasHint(text, t));
      const anchors = topic.filter(t => hasHint(text, t) || hasHint(title, t));
      const distinct = indirect?.filter(t => hasHint(text, t)) || [];
      const overlap = indirect?.filter(t => hasHint(title, t)).length || 0;
      const decision = /(?:[<>]=?|이상|이하|미만|초과|허용|금지|차단|필수|해야|가능|불가|requires?|always|except)/i.test(text);
      const supported = distinct.length >= 2 && (decision || overlap >= 2);
      // 주제 단어 둘 이상이 제목·본문에 있고 그중 하나가 본문에 있으면
      // 질문 단어가 부족해도 감점 후 보충한다. 필수 조건은 위에서 검사했다.
      const partial = !old && !clues.length && anchors.length >= 2 &&
        topic.some(t => hasHint(text, t));
      if (!old && !guard?.keys && !partial && !supported &&
          (!clues.length || (!anchors.length && clues.length < (guard ? 2 : 3)))) return;
      if (!old && guard?.keys && !anchors.length && !clues.length && !guard.quoted) return;
      const terms = [...new Set([...anchors, ...clues, ...distinct])];
      const support = clues.length * 5 + anchors.length * 3 + topic.filter(t => hasHint(text, t)).length * 2 +
        hints.filter(t => hasHint(title, t)).length * 2 + (old ? 3 : 0) +
        focus.filter(t => hasHint(text, t)).length * 2 - (conditions?.penalty(text + ' ' + title) || 0) -
        (partial ? 4 : 0) + (supported ? distinct.length * 4 + overlap * 2 + (decision ? 6 : 0) : 0);
      const strong = supported && decision && distinct.filter(t => !t.includes(' ')).length >= 2 && doc.fm.status === '확정' &&
        !proof.other && lines[proof.line - 1]?.length <= 1024;
      if (old) {
        old.strong = strong;
        old.support = support;
        old.proof = proof;
      } else {
        additions.push({ doc, terms, q: terms.join(' '), matchedIn: ['body'], proof,
          expanded: 3, tier: 0, points: 0, support, strong });
      }
    };
    for (const h of hits.slice(0, guard ? hits.length : 12)) check(h.doc, h);
    for (const doc of shortlist) check(doc);
    // 두 건으로 자르기 전에 현행 근거를 먼저 고른다. 폐기된 복제본에 자리를 빼앗기지 않게 한다.
    const best = (a, b) => Number(b.strong) - Number(a.strong) ||
      b.support - a.support || compare(a.doc.path, b.doc.path);
    const eligible = guard ? hits.filter(h => h.proof) : hits;
    eligible.push(...additions.sort(best).slice(0, 2));
    const priority = h => (h.support || 0) + (h.expanded < 2 ? 5 : 0) + h.tier * 3;
    return eligible.sort((a, b) => priority(b) - priority(a));
  }

  function proofRows(lines, index, proof, terms, hints, guard) {
    const rows = [];
    for (const line of [proof.line, proof.other]) {
      if (!line) continue;
      const text = normalize(lines[line - 1]);
      const focus = hints.filter(t => hasHint(text, t));
      const target = proof.cell?.target;
      // 인용 대상과 필수 조건을 증명하는 행은 후보 순위와 무관하게 보존한다.
      // 한 줄에 거대한 데이터를 넣은 문서에서도 응답 크기는 제한한다.
      const budget = !rows.length || guard ? 1024 : 192;
      const row = sourceRow(index, line, lines, target ? [target] : focus.length ? focus : terms, budget);
      if (row) rows.push(row);
    }
    const valid = parts => {
      if (!guard) return true;
      const text = parts.map(r => normalize(r[2])).join('\n');
      const rule = parts[proof.inherited ? 1 : 0];
      if (guard.deny && (!rule || !guard.local(normalize(rule[2])) ||
          (guard.competing(normalize(rule[2])) && !text.includes(guard.actor)))) return false;
      return guard.accepts(text);
    };
    if (valid(rows)) return rows;
    const longer = rows.map(r => r[3] ? sourceRow(index, r[1], lines, guard.keys?.split(' ').filter(Boolean) || terms, 1024) : r);
    return valid(longer) ? longer : [];
  }

  function answerSources(page, hits, hints, guard, query, question) {
    const intent = normalize(query + ' ' + question);
    const sources = [], context = [];
    for (const [i, hit] of page.slice(0, 3).entries()) {
      const lines = hit.doc.text.split('\n');
      const direct = hits[i].evidence?.line ?? hits[i].line;
      const primary = hit.proof || { line: direct };
      let main = primary;
      // 표의 열 이름은 문서 순위를 바꾸지 않고, 고른 문서 안에서만 대조한다.
      if (!main.other && !guard?.category && (hit.doc.text.includes('|') ||
          (!guard?.hard && sectionQuestion.test(intent)) || clockQuestion.test(intent))) {
        const end = lines[0] === '---' ? lines.indexOf('---', 1) : -1;
        const table = evidence(lines, query.split(' '), end, hints, { question: true, guard, intent, title: hit.doc.title });
        if (table?.intentMatch) main = table;
        if (table?.cell && (table.cell.bonus >= 6 || table.line === main.line ||
            headerRule.test(lines[main.line]?.trim() || ''))) main = table;
      }
      if (!main.line) continue;
      // 필수 조건을 함께 증명하는 두 행은 분리하지 않는다. 문맥은
      // 다른 직접 근거를 대체하지 않도록 별도의 칸에 둔다.
      const pair = !main.other && (!main.cell || !main.cell.bonus) && (!i || guard?.exception)
        ? passage(lines, hit.terms, hints, guard, main.line, true) : null;
      // 검색어가 상위 항목에 모였더라도 하위 항목이 답이면 그 행을 보존한다.
      // 함께 읽어야만 조건이 성립할 때는 상위 항목도 근거로 남긴다.
      if (pair?.parent && pair.other === main.line) {
        main = guard ? pair : { line: pair.line };
      }
      const parent = main.cell?.header || (pair?.parent && pair.line === main.line ? pair.other : 0);
      let proof = main;
      if (pair?.other && !pair.parent) proof = pair;
      if (!i && main.cell && main.line !== primary.line && primary.line &&
          !headerRule.test(lines[primary.line]?.trim() || '') && !lines[primary.line - 1].trim().startsWith('|')) {
        proof = { ...main, other: primary.line };
      }
      if (!i && !guard && direct && direct !== main.line && direct !== parent && !main.cell && !headerRule.test(lines[direct]?.trim() || '')) {
        const overlap = n => hints.filter(t => hasHint(normalize(lines[n - 1]), t)).length;
        if (!proof.other || (overlap(direct) >= overlap(proof.other) &&
            !/^(?:[-*>]\s*)?(?:다만|단[, ]|예외)/.test(lines[proof.other - 1].trim()))) {
          proof = { line: main.line, other: direct };
        }
      }
      // 한 질문에서 함께 요구한 두 속성이 서로 다른 행에 있으면 두 행을 보낸다.
      if (!i && !guard?.hard && !main.cell) {
        const pair = question.match(/([a-z0-9가-힣_-]{2,})(?:와|과|\s+및)\s+([a-z0-9가-힣_-]{2,}?)(?:을|를|은|는|이|가)?(?:\s|[?.]|$)/i);
        if (pair) {
          const end = lines[0] === '---' ? lines.indexOf('---', 1) : -1;
          const matches = pair.slice(1).map(word => evidence(lines, [word], end, [], { question: true })?.line);
          if (matches.every(Boolean) && matches[0] !== matches[1] && matches.includes(main.line)) {
            proof = { line: matches[0], other: matches[1] };
          }
        }
      }
      const group = proofRows(lines, i, proof, hit.terms, hints, guard);
      if (!group.length) continue;
      sources.push(...group);
      if (i || !parent || group.some(r => r[1] === parent)) continue;
      const label = sourceRow(i, parent, lines, hit.terms, main.cell ? 48 : 32);
      if (label) context.push(label);
    }
    return { sources, ...(context.length && { context }) };
  }

  // 경로를 직접 열 때에도 처음 질문의 조건과 같은 절 경계를 적용한다.
  // 문서 상태를 거르는 구문만 분리한다. 폐기 사유, 금지 규칙이나 인용한 원문은 남긴다.
  function documentIntent(question, initial = '') {
    const excluded = new Set();
    const states = /(?:"[^"]*"|“[^”]*”|「[^」]*」)|((?:폐기|보류|취소|반려|만료|초안)(?:\s*(?:[·,와과/]|및)\s*(?:폐기|보류|취소|반려|만료|초안))*)(?:된|한|인)?\s*(?:상태의?\s*)?(?:문서|기록|안건|안|항목|제안|실험|버전|결정|자료)?(?:은|는|을|를)?\s*(?:제외(?:하고|한|해서|시킨|해|하되|할|$|(?=[,.\s]))|뺀|빼고|제하고)(?!\s*(?:금지|하지|하지마|안\s*됨|하지는|이유|사유))/gu;
    function clean(text) {
      return normalize(text).replace(states, (whole, names) => {
        if (!names) return whole;
        for (const s of names.match(/폐기|보류|취소|반려|만료|초안/g)) excluded.add(s);
        return ' ';
      }).trim();
    }
    const text = clean(question), query = clean(initial);
    const current = /최종\s*채택|확정된\s*(?:문서|결정|안|실험|기준)|현행\s*(?:판정|기준|규칙|정책)/.test(text);
    const identifiers = current || excluded.size ?
      [...new Set(query.match(/\b[a-z][a-z0-9_-]*\d{2,}\b/gi) || [])] : [];
    const withoutIds = value => identifiers.reduce((s, id) => s.replaceAll(id, ' '), value);
    const boundaries = identifiers.map(id => new RegExp('(?:^|[^a-z0-9_-])' + id + '(?![a-z0-9_-])', 'i'));
    const accepts = doc => {
      if (excluded.has(doc.fm.status)) return false;
      return boundaries.every(at => {
        return at.test(doc.title) || at.test(doc.path) || at.test(doc.text);
      });
    };
    return { text, query, current, accepts, excluded, identifiers, withoutIds };
  }

  function needsReview(original) {
    const intent = documentIntent(original.question, original.query);
    return !!(intent.excluded.size || intent.current || requirements(intent.query, intent.text, original.must)?.hard);
  }

  function reviewRows(lines, original, near, prior, retry = '') {
    const query = normalize(original.query);
    const intent = documentIntent(original.question, query);
    const hints = questionTerms(intent.text, query);
    const terms = query.split(' ').filter(Boolean);
    const guard = requirements(intent.withoutIds(intent.query), intent.withoutIds(intent.text), original.must);
    if ((prior || intent.excluded.size || intent.current) && !guard?.hard) {
      const end = lines[0] === '---' ? lines.indexOf('---', 1) : -1;
      const seen = (prior || []).filter(([, n, t]) => lines[n - 1]?.trim() === t);
      const skip = new Set(seen.map(r => r[1]));
      const used = normalize(seen.map(r => r[2]).join(' '));
      const fresh = normalize(retry).split(' ').filter(Boolean);
      const topic = [...new Set([...terms, ...fresh])];
      const intent = normalize(query + ' ' + original.question + ' ' + retry);
      const review = { skip, near: near || 0, retry: fresh, missing: hints.filter(t => !hasHint(used, t)) };
      // 요청한 행을 무시하지 않는다. 거리가 먼 새 근거도 별도로 확인한다.
      const rows = [];
      if (near) {
        const row = sourceRow(0, near, lines, topic, 1024);
        if (row) rows.push(row);
        skip.add(near);
      }
      for (let i = 0; i < 2; i++) {
        const alt = evidence(lines, topic, end, hints, { question: true, intent, review });
        if (!alt) break;
        const row = sourceRow(0, alt.line, lines, alt.cell?.target ? [alt.cell.target] : [...hints, ...topic], 1024);
        if (!row) break;
        rows.push(row);
        skip.add(alt.line);
        review.near ||= alt.line;
        review.missing = review.missing.filter(t => !hasHint(normalize(row[2]), t));
      }
      return rows;
    }
    if (!guard) return [];
    let proof = passage(lines, terms, hints, guard, near);
    if (prior?.length && guard.hard) {
      const seen = new Set(prior.filter(([, n, t]) => lines[n - 1]?.trim() === t).map(r => r[1]));
      // 이미 입증한 대목만 반복하면 같은 조건을 충족하는 다른 구절을 찾는다.
      if (!proof || (seen.has(proof.line) && (!proof.other || seen.has(proof.other)))) {
        const extra = passage(lines, terms, hints, guard, undefined, false, seen);
        if (extra) proof = extra;
      }
    }
    if (!proof) return [];
    return proofRows(lines, 0, proof, terms, hints, guard);
  }

  // 문서 전체에 흩어진 언급보다 한 행에서 함께 확인할 수 있는 조건을 우선한다.
  function questionSource(page, hints) {
    const choices = page.slice(0, 5).map(({ doc, terms, task }, index) => {
      const lines = doc.text.split('\n');
      const end = lines[0] === '---' ? lines.indexOf('---', 1) : -1;
      const title = normalize(doc.title);
      const extra = hints.filter(t => !terms.includes(t));
      const proof = task || evidence(lines, terms, end, extra, { question: true });
      const line = proof?.line;
      const text = line ? normalize(lines[line - 1]) : '';
      const match = extra.filter(t => hasHint(text, t));
      const topic = terms.filter(t => text.includes(t));
      const titleHits = extra.filter(t => hasHint(title, t)).length;
      const score = match.length * 5 + titleHits * 3 + topic.length * 2 + (match.length && topic.length ? 2 : 0);
      return { index, line, match, score, supported: match.length + titleHits > 0 };
    });
    choices.sort((a, b) => Number(b.supported) - Number(a.supported) || b.score - a.score || a.index - b.index);
    return choices.find(c => c.supported && c.line);
  }

  // 이미 순위를 매긴 같은 판의 원문에서 가져온다. 순번은 현재 쪽에서 1부터 센다.
  function sources(page, hits, hints) {
    const rows = [];
    const choice = hints.length ? questionSource(page, hints) : null;
    for (let j = 0; j < Math.min(2, page.length); j++) {
      const { doc, terms, tier } = page[j];
      if (j && page[0].tier > tier && rows.length) break;
      const hit = hits[j], lines = doc.text.split('\n');
      let line = hit.evidence?.line ?? hit.line;
      if (!line) {
        const end = lines[0] === '---' ? lines.indexOf('---', 1) : -1;
        line = lines.findIndex((s, n) => n > end && s.trim() && !/^\s*(?:#|<!--)/.test(s)) + 1;
      }
      const row = sourceRow(j, line, lines, terms, j ? 72 : 96);
      if (row) rows.push(row);
    }
    // 질문 단서가 검색어의 직접 근거를 밀어내지 않도록 한 행만 보충한다.
    if (choice) {
      const { index, line, match } = choice;
      const { doc, terms } = page[index];
      const row = sourceRow(index, line, doc.text.split('\n'), match.length ? match : terms, 96);
      const same = rows.find(([n, l]) => n === index + 1 && l === line);
      if (row && (!same || (same[3] && match.some(t => !hasHint(normalize(same[2]), t) && hasHint(normalize(row[2]), t))))) {
        rows.unshift(row);
      }
    }
    return rows;
  }

  function sourceRow(i, line, lines, terms, limit) {
    const raw = lines[line - 1]?.trim();
    if (!raw) return null;
    const chars = Array.from(raw.slice(0, limit * 2 + 1));
    if (chars.length <= limit) {
      return [i + 1, line, raw];
    }
    // 생략 표시를 원문에 섞지 않는다. 긴 줄도 검색어 부근을 연속된 문자열로 보낸다.
    const lower = raw.toLowerCase();
    const positions = terms.map(t => lower.indexOf(t)).filter(n => n >= 0);
    const at = positions.reduce((min, n) => Math.min(min, n), raw.length);
    let start = positions.length ? Math.max(0, Math.min(raw.length - limit, at - 18)) : 0;
    if (start && start < 24) start = 0;
    if (start && /[\uDC00-\uDFFF]/.test(raw[start])) start--;
    const part = Array.from(raw.slice(start, start + 2 * limit)).slice(0, limit).join('');
    return [i + 1, line, part, true];
  }

  function search(docs, req = {}, info = version(docs, [], req), select) {
    const { types = [], statuses = [], tags = [], limit = 5, offset = 0, related = 3 } = req;
    const raw = normalize(req.query || '');
    const meta = req.answer && req.proof && req.question ? documentIntent(req.question, req.originalQuery || raw) : null;
    const query = meta && !req.originalQuery ? meta.query : raw;
    if (req.revision && req.revision !== info.revision) throw new RangeError('문서가 바뀌었습니다. 첫 쪽부터 검색하세요.');
    const allowed = doc => inRange(doc.path, req) &&
      (!types.length || types.includes(doc.fm.type)) &&
      (!statuses.length || statuses.includes(doc.fm.status)) &&
      (!tags.length || list(doc.fm.tags).some(t => tags.includes(t))) && (!meta || meta.accepts(doc));
    let filtered;
    const corpus = () => filtered ??= docs.filter(allowed);
    // 뷰어·무캐시 검색에서도 디스크 색인과 같은 글자 쌍으로 예비 후보를 고른다.
    if (!select && req.answer && req.proof && req.question && query &&
        (!req.match || req.match === 'auto') && req.rank !== 'bm25') {
      const index = new Map();
      for (const doc of corpus()) indexDocument(index, doc, doc);
      select = q => [...(candidates(index, { query: q }) ?? corpus())];
      select.estimate = word => estimate(index, word);
    }
    select ??= () => docs;
    let hits = [];
    const tried = [], seen = new Set();
    const auto = !!query && (!req.match || req.match === 'auto');
    const hints = req.proof && req.question && auto ? questionTerms(meta?.text || req.question, query) : [];
    const answer = req.answer && req.proof && req.question && auto && req.rank !== 'bm25';
    const guard = answer ? requirements(meta.withoutIds(meta.query), meta.withoutIds(meta.text), req.must) : null;
    const intent = auto && !types.length && query.length <= 256 && req.rank !== 'bm25' ? purpose(query) : {};
    function run(q, expanded = 0, onlyType, step) {
      if (tried.includes(q)) return;
      const terms = q ? [...new Set(q.split(' '))] : [];
      const group = [];
      for (const doc of select(guard?.keys ? q + ' ' + guard.keys : q)) {
        if (seen.has(doc) || !allowed(doc) || (onlyType && doc.fm.type !== onlyType)) continue;
        if (step && !normalize(doc.title).includes(intent.subject)) continue;
        const hit = q ? score(doc, q, terms, req.match === 'phrase') : { doc, tier: 0, points: 0, matchedIn: [] };
        if (!hit || (expanded === 2 && !hit.matchedIn.some(f => f === 'title' || f === 'tags' || f === 'path'))) continue;
        if (onlyType && hit.tier === 3) hit.tier = 2;
        // 번호만 일치하는 다른 계획이나 Task 10을 Task 1로 읽지 않는다.
        if (step) {
          hit.task = taskHeading(doc, step);
          if (!hit.task) continue;
        }
        seen.add(doc);
        group.push({ ...hit, terms, q, expanded });
      }
      if (q && req.rank === 'bm25') bm25(corpus(), terms, group);
      for (const hit of group) hits.push(hit);
      tried.push(q);
    }
    let dictionaries = [];
    run(query);
    if (auto) {
      const base = query.length <= 256 && !hits.length && req.rewrite !== false ? reformulate(query) || query : query;
      if (base !== query) run(base);
      if (query.length <= 256 && req.expand !== false) {
        dictionaries = (select.dictionaries || docs).filter(d => /^(?:(?:shared|private)\/)?conventions\/glossary\.md$/i.test(d.path) && inRange(d.path, req))
          .sort((a, b) => compare(a.path, b.path));
        for (const q of expansions(base, dictionaries)) run(q, 1);
      }
      for (const alternative of (req.retry || []).slice(0, 2)) {
        if (hits.length) break;
        const q = normalize(alternative);
        if (q && q.length <= 256) run(q);
      }
      // 재검색은 페이지 크기나 offset에 의존하지 않아야 같은 판을 계속 넘길 수 있다.
      if (intent.step && req.expand !== false) run(intent.subject + ' task ' + intent.step, 0, intent.type, intent.step);
      if (intent.topic && req.rewrite !== false) run(intent.topic, 0, intent.type);
      if (query.length <= 256 && hits.length < 5 && !hits.some(h => h.tier > 0)) {
        for (const q of recoveryQueries(base, req.expand !== false, req.rewrite !== false)) {
          run(q, 2);
          if (hits.length >= 5) break;
        }
      }
    }
    if (auto && !types.length && req.rank !== 'bm25') prioritize(hits, intent);
    hits.sort((a, b) => a.expanded - b.expanded || b.tier - a.tier || (b.bm || 0) - (a.bm || 0) ||
      b.points - a.points || compare(a.doc.path, b.doc.path));
    // 답변형 식별자는 원문 대조가 필수다. 복구 후보를 모을 때에도 색인에서 먼저 교집합을 구한다.
    let recovery = select;
    if (answer && meta.identifiers.length) {
      const ids = meta.identifiers.join(' ');
      recovery = q => select(ids + ' ' + q);
      recovery.estimate = select.estimate;
    }
    const indirect = answer && meta.current && !meta.identifiers.length && !/\.md(?:own)?$/i.test(query) && req.expand !== false
      ? indirectTerms(query, meta.text, dictionaries, true) : null;
    if (answer && (hints.length || guard || !hits.length)) hits = recoverAnswers(hits, query, hints, recovery, allowed, guard, indirect);
    // 일반 질문에서 용어집은 원래 근거를 밀어내지 않도록 기존 복구까지 실패한 뒤에만 사용한다.
    if (answer && !meta.current && !hits.length && !meta.identifiers.length && dictionaries.length && req.expand !== false) {
      const extra = indirectTerms(query, meta.text, dictionaries, false);
      if (extra) hits = recoverAnswers([], query, hints, recovery, allowed, guard, extra);
    }
    if (answer && meta.current) {
      const weight = h => h.doc.fm.status === '확정' ? 2 :
        ['폐기','보류','취소','반려','만료','초안'].includes(h.doc.fm.status) ? 0 : 1;
      // 같은 상태에서 질문의 주제어가 제목에 함께 있는 문서를 이력보다 우선한다.
      // 한 단어만 겹칠 때는 이미 계산한 근거 순서를 유지한다.
      const scores = new Map();
      for (const hit of hits) {
        const title = normalize(hit.doc.title);
        const overlap = hints.filter(t => t.length > 1 && hasHint(title, t)).length;
        scores.set(hit, weight(hit) * 32 + (hit.strong ? 16 : 0) + (overlap >= 2 ? overlap : 0));
      }
      hits.sort((a,b) => scores.get(b) - scores.get(a));
    }
    if (answer && !guard?.hard && !meta.identifiers.length && !hits[0]?.strong &&
        req.expand !== false && req.rewrite !== false && !req.originalQuery &&
        !/[0-9]|\.md(?:own)?\b/.test(query) && query.length <= 256) {
      hits = ruleByTopic(hits, query, meta.text, dictionaries, select, allowed);
    }
    // 근거가 한 문서로 좁혀진 현행 규칙은 첫 쪽만 짧게 보낸다.
    // 명시적인 쪽 크기와 판 번호를 존중하고, 대안은 다음 쪽에 그대로 둔다.
    const focused = (meta?.current || hits[0]?.fromTopic) && !offset && hits[0]?.strong && !hits.slice(1).some(h => h.strong) &&
      !req.revision && req.focused && !info.partial;
    const count = focused ? 1 : limit;
    const page = hits.slice(offset, offset + count);
    const result = { ...info, ...(tried.length > 1 ? { retries: tried.slice(1) } : {}),
      total: hits.length, nextOffset: hits.length > offset + count ? offset + count : null,
      hits: page.map(({ doc, matchedIn, terms, q, task }) => ({
        path: doc.path, title: doc.title, type: doc.fm.type || null, status: doc.fm.status || null, matchedIn,
        ...(q !== query ? { matchedQuery: q } : {}), ...(task ? { line: task.line, snippet: task.snippet, evidence: task } : excerpt(doc, terms, matchedIn, auto)),
      })),
      ...(query && related && page.length ? { related: (page.slice(0, 3).some(h => h.doc.refs?.length) ? follow(corpus(), hits, page, related) : []) } : {}) };
    if (req.proof) {
      if (answer) Object.assign(result, answerSources(page, result.hits, hints, guard?.hard ? guard : null, query, meta.text));
      else result.sources = sources(page, result.hits, hints);
    }
    if (focused && result.sources.some(r => r[0] === 1 && !r[3])) result.status = page[0].doc.fm.status;
    if (req.compact) {
      result.hits = result.hits.map(brief);
      result.compact = true;
    }
    return result;
  }

  return { search, version, indexDocument, candidates, estimate, reviewRows, needsReview, documentIntent, prune, reuse, list };
}
