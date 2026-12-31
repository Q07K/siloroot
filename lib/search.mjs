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
    // 다른 문서를 나열한 표의 항목명과 그 문서 자체의 제목을 구별한다.
    const listing = matched.has('body') && (matched.size === 1 || matched.size === 2 && matched.has('heading')) && doc.refs?.length > 1 &&
      (values[4][0].includes('| ' + query + ' |') || (terms.length > 1 && numberedExample(values[4][0],query)));
    return { doc, tier, points, matchedIn: [...matched], listing };
  }

  function numberedExample(body, query) {
    const at = body.indexOf('번 ' + query);
    return at > 0 && /\d/.test(body[at - 1]) && /문항|오답|정답률/.test(body);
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
    const countKey = exact && /^\d+(?:,\d{3})*$/.test(key) &&
      /^(?:문서|파일|항목|표본|노드)(?: 수)?$/.test(table.names[0]) &&
      new RegExp('(?:^|\\s)'+table.names[0].split(' ')[0]+'(?: 수)?\\s*'+key+'개(?!월)').test(intent);
    return { header: table.line, key, target: row[column], ...(countKey ? {countKey} : {}),
      bonus: weight + (column > 0 && weight ? 4 : 0) };
  }

  function acceptsEvidence(guard, text, cell) {
    return guard.accepts(text) || (cell?.countKey && !guard.quoted && !guard.deny &&
      guard.accepts(text+' '+cell.key+'개'));
  }

  // 기존 일치 줄과 별도로, 절 제목을 포함해 검색어를 가장 잘 설명하는 원문 한 줄을 찾는다.
  const causeQuestion = /원인|이유|않았던|어째서|때문|(?:^|\s)왜/;
  const sectionQuestion = /해결|수정|고쳤|바로잡|막기|방지|고친|대처|버렸|버린|기각|포기|채택하지/;
  const clockQuestion = /몇\s*시|시각|시간|언제부터|언제까지/;
  // 순위가 높은 문서에서 질문이 요구하는 자료 모양을 한 번 더 대조한다.
  // 단위·변화 방향·열거·대비만으로 무관한 문서를 검색 후보에 추가하지 않는다.
  const versionQuestion = /몇\s*버전|어느\s*버전|버전(?:은|이)?\s*(?:뭐|무엇|[?？])/;
  function answerShape(question) {
    if (versionQuestion.test(question)) {
      const latest = question.includes('최신');
      return text => /\bv?\d+\.\d+\.\d+\b/.test(text) && (!latest || text.includes('최신'));
    }
    if (/몇\s*개|문서\s*수/.test(question) && /직전|이전|기록하기 전/.test(question))
      return text => /(?:직전|기록 전|기존|이전)/.test(text) && /\d[\d,]*\s*개/.test(text);
    if (/옵션|플래그/.test(question) && !/--[a-z]/.test(question)) {
      const count = question.match(/(\d+)\s*개|(?:한|두|세|네|다섯|여섯|일곱|여덟|아홉|열)\s+(?:개|후보|건)/);
      const n = count && (count[1] || '한 두 세 네 다섯 여섯 일곱 여덟 아홉 열'.split(' ').indexOf(count[0].split(' ')[0])+1);
      const flag = n ? new RegExp('--[a-z][\\w-]*(?:=| +)' + n + '\\b') : /--[a-z][\w-]*/;
      return text => flag.test(text);
    }
    const unit = question.match(/몇\s*([a-z]+|[가-힣]{1,5}?)(?:으로|에서|부터|까지|이나|이었|였|이야|를|을|로|에|가|이|씩|야)?(?=\s|[?？.]|$)/u)?.[1];
    if (unit && !/^(?:번|시|번째|년|월|일|정도)$/.test(unit)) {
      const number = new RegExp('[0-9]\\s*' + unit + (unit === '개' ? '(?!월)' : ''), 'u');
      const threshold = /넘|초과|이상|미만|이하/.test(question);
      return text => number.test(text) && (!threshold || /넘|초과|이상|미만|이하/.test(text));
    }
    if (/얼마나|몇\s*%/.test(question) && /줄었|줄어|감소|늘었|증가/.test(question)) {
      const change = /줄었|줄어|감소/.test(question) ? /줄었|줄어|감소|절감/ : /늘었|증가|상승/;
      return text => /\d/.test(text) && change.test(text);
    }
    if (/어떤|각각|따로|목록|무엇을|뭘/.test(question))
      return text => /(?:[\p{L}\d]+\s*[·,]\s*){2,}|각각|따로/u.test(text);
    if (/다른 점|어떻게 달|차이/.test(question))
      return text => /(?:있|표시|보였).{0,100}(?:없|않|누락)|반면|달리/u.test(text);
  }

  function evidence(lines, terms, fmEnd, focus, { step, question = false, guard, intent, review, rule, title = '', shape, field, condition, role, within, policy } = {}) {
    const headings = [];
    const request = question && !guard?.hard ? intent || '' : '';
    const asksClock = question && clockQuestion.test(intent || focus.join(' '));
    // 단서 집합에서 제거된 반복 단어도 원래 질문의 구절 안에서는 보존한다.
    const phrases = [];
    if (shape) {
      const words = request.split(' ');
      for (let j = 1; j < words.length && phrases.length < 12; j++) {
        if (focus.includes(words[j - 1]) && words[j].length >= 2) phrases.push(words[j - 1] + ' ' + words[j]);
      }
    }
    const topical = title && terms.some(t => t.length > 1 && normalize(title).includes(t));
    const asksFix = /해결|수정|고쳤|바로잡|막기|방지|고친|대처/.test(request);
    const asksRejected = /버렸|버린|기각|포기|채택하지/.test(request);
    const asksCause = causeQuestion.test(request);
    let best = 0, result, fence, comment, table, depth = 0;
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
        if (within && level <= depth) depth = 0;
        headings.length = level - 1;
        if (level === 1) continue;
        headings.push(heading[2].replace(/\s+#+$/, '').slice(0, 100));
        if (within && normalize(headings.at(-1)) === within.name) {
          // 같은 제목이 반복되면 한 절로 단정할 수 없다.
          if (within.line) { within.ambiguous = true; return; }
          within.line = i + 1;
          depth = level;
        }
      }
      if (within && (!depth || heading)) continue;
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
      if (within) within.first ??= i + 1;
      // '문서 2,500개'에서 단위가 표의 첫 열 제목에만 있는 경우다. 인용에는 원래 행과 머리글을 유지한다.
      if (guard && (!acceptsEvidence(guard,text,cell) || guard.deny && (!guard.local(text) || guard.competing(text)))) continue;
      if (review && (heading || review.skip.has(i + 1))) continue;
      if (step && (!heading || text.match(/^#{2,6} task (\d+)\b/)?.[1] !== step)) continue;
      const count = terms.filter(t => text.includes(t)).length;
      if (!count && !question) continue;
      // 제목에 이미 있는 단어만 반복한 줄보다 다른 조건까지 뒷받침하는 줄을 고른다.
      const extra = focus.filter(t => question ? hasHint(text, t) : text.includes(t)).length;
      const section = headings.at(-1) || '';
      const fix = asksFix && /^(해결|조치|수정|적용한 것)/.test(section);
      const technical = fix && /\x60[^\x60\n]*[(:=][^\x60\n]*\x60/.test(raw) && !/\b(?:commit|merge|PR #)\b/i.test(raw);
      // 제목의 모든 주제어가 일치하면 수치와 임계 조건만 있는 별도 행도 확인한다.
      const exactShape = !heading && ((shape && /넘|초과|이상|미만|이하/.test(request) &&
        terms.every(t => normalize(title).includes(t)) && shape(text)) ||
        (condition && !!conditionalAmount(text, normalize(title), condition)));
      if (!count && !extra && !exactShape && !field && !cell?.bonus && !(technical && topical) && (!guard || !guard.deny && !guard.keys && guard.exception)) continue;
      // 이미 읽은 대목에 없는 단서와 새 검색어가 실제로 있는 본문을 우선한다.
      const gain = review ? review.missing.filter(t => hasHint(text, t)).length * 4 +
        review.retry.filter(t => hasHint(text, t)).length * 3 +
        Math.max(0, 3 - Math.abs(i + 1 - review.near)) : 0;
      // 개방·마감 등 시각을 묻는 경우 절 안의 절대 시각을 단순 행동 언급보다 우선한다.
      const clock = asksClock && !heading && /(?:^|[^0-9])(?:[01]?\d|2[0-3])(?:\s*시(?!간|즌)|:[0-5]\d(?!\d))/.test(text);
      const sectionScore = heading ? 0 :
        asksRejected && /버린|대안|기각/.test(section) ? 10 :
        asksCause && /원인|이유/.test(section) ? 14 :
        role === 'requirement' && /^(목표|성공 기준|완료 조건)/.test(section) && !/비목표/.test(text) && count ? 8 :
        request && !asksCause && !asksRejected && !asksFix && !history.test(request) &&
          /^(?:정한 것|결정|규칙|적용 기준)(?:\s|$)/.test(section) && (extra || count) ? 6 :
        fix ? (technical ? 14 : 5) : 0;
      if (field) {
        const match = !heading && fieldValue(text, field);
        if (policy && match?.missing) policy.missing = true;
        if (policy && !heading && !match) {
          const key = declaredField(text);
          if (key ? !policy.known || !fieldValue(text,key)?.simple : /\d/.test(text)) policy.unclear = true;
        }
        if (!match || match.missing) continue;
      }
      const shaped = exactShape || (shape && !heading && shape(text) &&
        (extra >= 2 || (extra && (count || topical)) || (count >= 2 && topical)));
      // 같은 단위가 여러 행에 있으면 질문의 이웃 단어가 함께 있는 쪽을 올린다.
      const phrase = shaped && phrases.some(p => text.includes(p));
      const score = (shaped ? 16 : 0) + (phrase ? 6 : 0) + gain + sectionScore + (clock ? 8 : 0) + (cell?.bonus || 0) + count * (question ? 2 : 4) + extra * 5 + (heading ? 0 : 1) + (headings.length > 1 ? 1 : 0);
      if (score <= best) continue;
      best = score;
      result = { section: headings.filter(Boolean), line: i + 1, snippet: fragment(raw, terms), ...(cell && { cell }), ...((sectionScore || clock || shaped) && { intentMatch: true }) };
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
    ['decision', / (?:결정(?: 사항| 이유| 근거| 기록)?|채택 (?:이유|근거)|선택 이유|결정문|결정한 이유|왜 정했어|차이)$/],
    ['requirement', / (?:기능 명세|(?:기능 )?요구 ?사항|완료 조건|도입 목표|구현 범위)$/],
    ['design', / (?:설계(?:서|안| 문서)?|아키텍처|내부 구조)$/],
    ['plan', / (?:구현 계획|작업 계획|계획서|구현 순서|실행 순서|작업 순서|구현 단계)$/],
    ['issue', / (?:버그|장애|오류|실패 원인|재현 방법|이슈)$/],
    ['convention', / (?:코딩 규칙|작성 규칙|준수 규칙|컨벤션|용어집|용어 뜻)$/],
    ['idea', / (?:아이디어|제안|초기 구상)$/],
    ['roadmap', / (?:로드맵|출시 일정|배포 일정)$/],
  ];

  function purpose(query) {
    const plain = reformulate(query).replace(/ (?:원문|원본)$/, '');
    for (const [type, pattern] of purposes) {
      const topic = plain.replace(pattern, '');
      if (topic && topic !== plain) return { type, topic };
    }
    if (/^v?\d+\.\d+\.\d+$/.test(plain)) return { type: 'roadmap' };
    const step = plain.match(/ (\d{1,3})단계$/);
    if (step) return { type: 'plan', step: step[1], subject: plain.slice(0, step.index) };
    if (/(?:^| )(?:버그|오류|장애|실패|깨짐|지연|누락|멈춤|고장|안됨|중복)(?: |$)/.test(plain)) return { type: 'issue' };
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

  // '화면 떨림'처럼 끝 단어가 ㅁ으로 끝나면 '떨린', '떨리'를 시도한다.
  // 명사와 구별하기 어려워 다른 단어는 그대로 두고 원래 검색이 비었을 때에만 쓴다.
  function nominalForms(query) {
    const word = query.split(' ').at(-1);
    if (!/^[가-힣]{2,}$/.test(word)) return [];
    const last = word.charCodeAt(word.length - 1);
    if ((last - 0xac00) % 28 !== 16) return []; // 종성 ㅁ
    return [4, 0].map(end => query.slice(0,-1) + String.fromCharCode(last - 16 + end));
  }

  // 서로 다른 행에서 주제어와 증상이 따로 나온 경우만 보충한다.
  // 넓은 질의나 제목·태그·같은 행의 일치는 유지한다.
  function scatteredNominal(hits, query) {
    const terms = query.split(' ');
    if (terms.length !== 2 || !/^[가-힣]{2,}$/.test(terms[0])) return false;
    return hits.every(h => h.q === query && h.matchedIn.every(f => f === 'body' || f === 'heading') &&
      !h.doc.text.split('\n').some(line => {
        const text = normalize(line);
        return terms.every(t => text.includes(t));
      }));
  }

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
      if (ignored.test(word) || /^(지금|현재|요즘)$/.test(word)) continue;
      word = word.replace(/(?<=.{2})(?:에서는|으로는|에서도|하려면|했을|하는지|인가요|하나요|으로|에서|까지|에게|보다|처럼|하면|하고|하는|해야|할지|했나|한다|했나요|나요|인가|의|은|는|을|를|과|와|이|가|에|로|도)$/u, '');
      if (word === '최신판') word = '최신';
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
      exceptionOnly: wantsException && !phrases.length && !numbers.length && !deny,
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
      if (term.length >= 2 && !generic.test(term) && !/^(지금|요즘)$/.test(term) && !/^\d/.test(term)) terms.add(term);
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
        if (doc.refs?.length && !obsolete.has(doc.fm.status)) {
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
    if (first?.proof && first.doc !== doc && !obsolete.has(first.doc.fm.status) &&
        (first.doc.fm.status === '확정' || !first.doc.refs?.some(refs => refs.includes(doc.path))) &&
        (first.support || 0) >= 15) return hits;
    const promoted = tied.map(c => ({doc:c.doc, terms:c.terms, proof:c.proof,
      q:query, matchedIn:['body'], expanded:3, strong:tied.length === 1 && c.whole, fromTopic:true}));
    return [...promoted, ...hits.filter(h => h.doc !== doc)];
  }

  // '기록하기 직전'과 '기록 전'처럼 같은 사건을 가리키는 시점 단서만 가점한다.
  // 다른 사건의 '직전', 반대 시점, 표본 수와 비슷한 단위만으로는 가점하지 않는다.
  function measurementScope(question) {
    const at = question.match(/(?:^|\s)([가-힣a-z]{2,}?)(?:하기|한)?\s+(?:직)?(전|후)(?:에|의|에는)?(?:\s|$)/u);
    if (!at || !/몇|얼마|중앙값|수치|크기|시간|개수|문서 수/.test(question)) return;
    const action = new RegExp('(?:^|[^가-힣a-z])'+at[1]+'(?:하기|한)?\\s+(?:직)?'+at[2]+'(?=$|[\\s,.:]|에|의)');
    // 사건 일치는 action에서 이미 검사한다. 수량의 단위 검사에 특정 사건명을 요구하지 않는다.
    const shape = /몇\s*개|문서\s*수/.test(question)
      ? text => /\d[\d,]*\s*개(?!월)/.test(text) : answerShape(question);
    return text => action.test(text) && (shape ? shape(text) : /\d/.test(text));
  }

  function recoverAnswers(hits, query, hints, select, allowed, conditions, indirect, question) {
    const guard = conditions?.hard ? conditions : null;
    const timing = !guard && measurementScope(question);
    const countTable = guard && !guard.deny && !guard.quoted && /(?:문서|파일|항목|표본|노드)(?: 수)?\s*\d[\d,]*개/.test(question);
    const asksVersion = !guard && versionQuestion.test(question);
    const shape = !guard && (asksVersion || /옵션|플래그/.test(question)) && answerShape(question);
    const focus = conditions?.focus ? questionTerms(conditions.focus, query) : [];
    const topic = [...new Set(query.split(' ').filter(t => t.length > 1))].slice(0, 6);
    const target = guard?.category && question.match(/^(.{2,64}?)(?:에서는|에서|의)\s/)?.[1];
    const prefix = target && target.split(' ').slice(0,2).join(' ');
    const change = !guard && changeDirection(question);
    const words = [...new Set([...topic, ...hints.filter(t => t.length > 1)])];
    const seeds = words.map(word => ({ word, size: select.estimate?.(word) ?? 1 }))
      .filter(x => x.size).sort((a, b) => a.size - b.size);
    const pool = new Map();
    const add = (docs, weight) => {
      for (const doc of docs) if (allowed(doc)) pool.set(doc, (pool.get(doc) || 0) + weight);
    };
    // 범위에서 뺀 기능은 해당 요구사항의 비목표를 우선 대조한다.
    if (prefix && select.estimate?.('비목표') <= 4096) {
      const docs = select(prefix+' 비목표');
      if (docs.length <= 128) add(docs, 2);
    }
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
    // 버전 번호와 기록 이름이 같은 행에 있고 제품명은 문서 안 다른 행에 있을 수 있다.
    // 두 단서와 원래 주제의 교집합만 기존 보충 검사 한도 안에 넣는다.
    if (asksVersion && topic.length && hints.length >= 2) {
      for (let i=1; i<Math.min(4,hints.length); i++) {
        const pair = [hints[i-1],hints[i]];
        if (pair.some(w => w.length<2 || /버전/.test(w))) continue;
        const terms = [...topic,...pair];
        if (!terms.some(w => select.estimate?.(w) <= 4096)) continue;
        const phraseQuery = terms.join(' ');
        const subset = select(phraseQuery);
        if (subset.length <= 128) add(subset,1);
        // 같은 단서를 가진 문서가 보충 한도를 넘으면 색인에서 소수점 뒤 숫자도 대조한다.
        // 번호 자체는 원문에서 확인한다. 숫자별 중복은 한 번만 센다.
        if (subset.length > 32 && i === 1) {
          const numbered = new Set();
          for (let digit=0; digit<10; digit++) {
            if (!select.estimate('.'+digit)) continue;
            const found = select(phraseQuery+' .'+digit);
            if (found.length<=128) for (const doc of found) numbered.add(doc);
          }
          add(numbered,2);
        }
      }
    }
    if (!guard?.keys || pool.size > 32) {
      const max = Math.max(32, (seeds[0]?.size || 1) * 4);
      for (const { word, size } of seeds.slice(0, 10)) {
        if (size > max && pool.size) break;
        add(select(guard?.keys ? guard.keys + ' ' + word : word), 1 / Math.log2(size + 2));
      }
    }
    const original = new Map(hits.map(h => [h.doc, h]));
    // 폭넓은 키워드로 이미 일치한 13위 이하의 문서도 희소 단서로 다시 찾을 수 있다.
    // 기존 상위 후보를 중복 검사하지 않고 보충 검사 한도(32개)를 공유한다.
    const initial = hits.slice(0, guard ? hits.length : 12);
    const checked = new Set(initial.map(h => h.doc));
    const shortlist = [...pool.keys()].filter(d => !checked.has(d) && (hints.length >= 2 || !original.has(d)))
      .sort((a, b) => pool.get(b) - pool.get(a) ||
        (indirect ? Number(b.fm.status === '확정') - Number(a.fm.status === '확정') : 0) ||
        compare(a.path, b.path)).slice(0, 32);
    const additions = [];
    const check = (doc, old) => {
      const lines = doc.text.split('\n');
      const end = lines[0] === '---' ? lines.indexOf('---', 1) : -1;
      const single = evidence(lines, topic, end, indirect || hints, { question: true, guard,
        ...(shape || timing || countTable ? {shape:shape || timing, title:doc.title, intent:question} : {}) });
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
      const versionPhrase = asksVersion && shape(text) && clues.some((t,i) => i && text.includes(clues[i-1]+' '+t)) &&
        topic.length && topic.every(w => prepare(doc).some(group => group.some(v=>v.includes(w))));
      if (!old && !guard?.keys && !partial && !supported && !versionPhrase &&
          (!clues.length || (!anchors.length && clues.length < (guard ? 2 : 3)))) return;
      const measured = proof.cell?.countKey && proof.cell.target && topic.some(t=>hasHint(title,t));
      if (!old && guard?.keys && !anchors.length && !clues.length && !guard.quoted && !measured) return;
      const terms = [...new Set([...anchors, ...clues, ...distinct])];
      const ownsScope = prefix && doc.fm.type === 'requirement' && !obsolete.has(doc.fm.status) &&
        (title === prefix || title.startsWith(prefix+' ')) && /비목표/.test(text);
      const scopeBonus = ownsScope || measured || (timing && anchors.length && timing(text)) ? 22 :
        change && anchors.length && /\d/.test(text) && change.test(text) ? 12 : 0;
      const support = scopeBonus + (versionPhrase ? 28 : shape && shape(text) && anchors.length && clues.length ? 18 : 0) +
        clues.length * 5 + anchors.length * 3 + topic.filter(t => hasHint(text, t)).length * 2 +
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
    for (const h of initial) check(h.doc, h);
    for (const doc of shortlist) check(doc, original.get(doc));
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
      const complete = parts.some(r=>r[1]===proof.line && !r[3]);
      return acceptsEvidence(guard,text,complete && proof.cell);
    };
    if (valid(rows)) return rows;
    const longer = rows.map(r => r[3] ? sourceRow(index, r[1], lines, guard.keys?.split(' ').filter(Boolean) || terms, 1024) : r);
    return valid(longer) ? longer : [];
  }

  // 발생과 수정 시점이 다른 행에 있으면 원래 근거를 남기고 바로 이어진 버전도 보낸다.
  // 제목·표를 건너뛰지 않고, 새 목록 항목은 단서가 있을 때만 대조한다.
  function versionPair(lines, proof, question, hints) {
    if (!proof.line || proof.other || proof.cell || !/버전/.test(question) || /최신/.test(question)) return proof;
    const version = /\bv?\d+\.\d+\.\d+\b/i;
    const cue = /수정|고친|고쳤|해결|내보냈/.test(question) ? /고[쳐쳤친침]|수정|해결|내보|배포/ :
      /부터|발생|생긴/.test(question) ? /부터|발생|생겼|도입/ : null;
    const main = lines[proof.line - 1];
    if (version.test(main) && (!cue || cue.test(main))) return proof;
    for (const line of [proof.line + 1, proof.line - 1]) {
      const text = lines[line - 1]?.trim();
      if (!text || !version.test(text) || /^(?:#|\||>|~~~|```|<!--)/.test(text)) continue;
      const continuation = /^`?v?\d+\.\d+\.\d+/i.test(text);
      const normalized = normalize(text);
      const overlap = hints.some(t => t.length > 1 && !/^(버전|발생|생긴|수정|해결|고친)/.test(t) && hasHint(normalized,t));
      if (overlap || (continuation && line > proof.line && cue?.test(text))) {
        return { ...proof, other: line };
      }
    }
    return proof;
  }

  function changeDirection(question) {
    if (!/얼마|몇|비율|수치/.test(question)) return;
    const less = /감소|절감|줄었|줄인|줄어/.test(question);
    const more = /증가|늘었|늘어/.test(question);
    if (less !== more) return less ? /감소|절감|줄었|줄인|줄어/ : /증가|늘었|늘어/;
  }

  // 문서와 절을 함께 지정한 질문은 소제목 아래에서도 상위 절의 범위를 지킨다.
  function scopedRows(lines, doc, question, index) {
    const title = normalize(doc.title);
    if (!title || !question.startsWith(title) || /각각|차이|비교|예외|모두/.test(question)) return;
    const match = question.slice(title.length).match(/^(?:의|에서)?\s+(.{2,64}?)(?:에서(?:는)?|의)\s+(.+)$/);
    if (!match) return;
    const within = {name:match[1]}, words = questionTerms(match[2], '');
    if (!words.length) return;
    const end = lines[0] === '---' ? lines.indexOf('---', 1) : -1;
    const proof = evidence(lines, [], end, words, {question:true, intent:question, within});
    if (!within.line || within.ambiguous) return;
    const rows = proofRows(lines, index, proof || {line:within.first || within.line}, [], words);
    const labels = [within.line, proof?.cell?.header].filter(Boolean)
      .map(n => sourceRow(index, n, lines, words, 192)).filter(Boolean);
    return {rows, labels, name:within.name, missing:!proof};
  }

  // 조건어가 모인 한 행은 구체적인 근거일 수 있지만, 적용 대상까지 같다는 뜻은 아니다.
  // 적용 범위와 승계 처리 뒤에 질문이 직접 지목한 규칙을 먼저 둔다. 보충 후보는
  // 제거하지 않아 충돌 검사와 다음 쪽에서도 같은 원문을 대조할 수 있다.
  function prioritizeRuleSubjects(hits, meta) {
    const {query, text, current} = meta;
    const direct = [], titles = [], rest = [];
    const phrase = ' ' + query + ' ';
    for (const hit of hits) {
      const {doc} = hit;
      if (ruleType(doc.fm.type) && adopted(doc)) {
        const title = normalize(doc.title), name = subject(title);
        if (title === query || (' ' + name + ' ').includes(phrase)) {
          if (text.includes(name) || (current && name === query)) {
            hit.ruleSubject = name;
            direct.push(hit);
            continue;
          }
          // 축약된 질문만으로 여러 대상 중 하나를 지목하지 않는다.
          if (current && query.includes(' ') && text.includes(query)) {
            titles.push(hit);
            continue;
          }
        }
      }
      rest.push(hit);
    }
    if (!direct.length) for (const hit of titles) hit.ruleSubject = subject(hit.doc.title);
    return direct.length || titles.length ? direct.concat(titles,rest) : hits;
  }

  function supportsSubject(hit, target) {
    if (!target || hit.ruleSubject || hit.samePolicy || hit.fieldProof) return true;
    return !obsolete.has(hit.doc.fm.status) &&
      (normalize(hit.doc.title).includes(target) || prepare(hit.doc)[4][0].includes(target));
  }

  // 짧은 규칙 한 문단에 대상·값·예외가 나뉘어 있으면 함께 인용한다.
  // 긴 본문, 절·목록·표·코드, 주석은 기존 행별 판정을 유지한다.
  function ruleParagraph(lines, hit, index) {
    const end = lines[0] === '---' ? lines.indexOf('---', 1) : -1;
    const rows = [];
    let size = 0;
    for (let i = end + 1; i < lines.length; i++) {
      const raw = lines[i], text = raw.trim();
      if (!text || (!rows.length && text === '# ' + hit.doc.title)) continue;
      size += raw.length;
      if (rows.length >= 6 || size > 1024 ||
          (rows.length && rows.at(-1)[1] !== i) ||
          /^(?: {4}|\t)|^\s*(?:#|[-+*>|~]|[0-9]+[.)]\s|\x60{3})|<!--/.test(raw)) return;
      rows.push(sourceRow(index, i+1, lines, hit.terms, 1024));
    }
    if (rows.length) return rows;
  }

  // 한 문서의 본문을 전부 보냈다는 표시다. 정책의 유일성이나 정답을 보증하지 않는다.
  // 최종 발췌와 원문을 대조하고, 쪽 밖에 남은 경쟁 후보도 확인한다.
  function ruleCoverage(hits, result) {
    const first = hits[0];
    if (!first?.ruleSubject || !adopted(first.doc) || first.doc.title.length > 96 ||
        result.partial || result.redacted ||
        result.warning || result.conflict || result.deferred || result.disputed ||
        (result.verification && result.verification.state !== 'consistent') ||
        !result.sources.length || result.sources.some(([n,,,cut]) => n !== 1 || cut) ||
        result.context?.some(([n,,,cut]) => n !== 1 || cut)) return;
    let remaining = policyCharacters;
    if (hits.length > policyLimit) return;
    for (const hit of hits) {
      if (!adopted(hit.doc) || !ruleType(hit.doc.fm.type)) continue;
      remaining -= hit.doc.text.length;
      if (remaining < 0 || hit.doc.redacted ||
          (hit !== first && supportsSubject(hit, first.ruleSubject))) return;
    }
    const { doc } = first;
    const lines = doc.text.split('\n');
    const body = ruleParagraph(lines, first, 0);
    if (!body || body.length !== result.sources.length || !body.every(([,line,text]) =>
      result.sources.some(([,n,t]) => n === line && t === text))) return;
    const end = lines[0] === '---' ? lines.indexOf('---', 1) : -1;
    let statusLine;
    for (let i = 1; i < end; i++) {
      const colon = lines[i].indexOf(':');
      if (colon < 0 || lines[i].slice(0,colon).trim() !== 'status') continue;
      const value = lines[i].slice(colon+1).trim();
      if (statusLine || ![doc.fm.status, '"'+doc.fm.status+'"', "'"+doc.fm.status+"'"].includes(value)) return;
      statusLine = i+1;
    }
    if (statusLine) return { source:1, title:doc.title, statusLine, body:[body[0][1],body.at(-1)[1]] };
  }

  function answerSources(page, hits, hints, guard, query, question, lookup) {
    const intent = normalize(query + ' ' + question);
    const sources = [], context = [];
    const shape = !guard && query !== question && answerShape(question);
    // 종류가 다른 두 원본이 제목으로 일치하면 결정 내용과 요구사항의 목표를 비교한다.
    const titleRole = h => h.matchedIn.length === 1 && h.matchedIn[0] === 'title' &&
      ['decision','requirement'].includes(h.doc.fm.type) && h.doc.fm.type;
    const roles = new Set(lookup && query === question ? page.slice(0,3).map(titleRole) : []);
    const compareRoles = roles.has('requirement') && roles.has('decision');
    const target = page[0]?.ruleSubject;
    for (const [i, hit] of page.slice(0, 3).entries()) {
      if (!supportsSubject(hit,target)) continue;
      const lines = hit.doc.text.split('\n');
      const scoped = !guard && scopedRows(lines, hit.doc, question, i);
      if (scoped) {
        hit.sectionName = scoped.name;
        hit.missingInSection = scoped.missing;
        sources.push(...scoped.rows);
        context.push(...scoped.labels);
        continue;
      }
      if (hit.fieldProof && !hit.fieldProof.cell) {
        sources.push(...proofRows(lines, i, hit.fieldProof, hit.terms, hints, guard));
        continue;
      }
      // 대조할 규칙이 여럿이면 대표 행을 바꾸지 않는다.
      if (!i && target && (!guard || guard.exceptionOnly) && !hit.fieldProof &&
          !page.slice(1,3).some(h => h.ruleSubject || h.samePolicy || h.fieldProof)) {
        const paragraph = ruleParagraph(lines, hit, i);
        if (paragraph) {
          sources.push(...paragraph);
          continue;
        }
      }
      const direct = hits[i].evidence?.line ?? hits[i].line;
      if (!direct && hit.nameTerms) {
        const end = lines[0] === '---' ? lines.indexOf('---', 1) : -1;
        const proof = evidence(lines, hit.nameTerms, end, [], {question:true});
        if (proof) sources.push(...proofRows(lines, i, proof, hit.nameTerms, hints, guard));
        continue;
      }
      const primary = hit.proof || { line: direct };
      let main = primary;
      const role = compareRoles && titleRole(hit);
      // 제목에만 대상이 있을 때도 조건과 금액이 함께 나온 본문을 대조한다.
      const condition = !guard && !i && normalize(hit.doc.title) === query && amountCondition(query, question);
      // 표의 열 이름은 문서 순위를 바꾸지 않고, 고른 문서 안에서만 대조한다.
      if (!main.other && !guard?.category && (role || condition || shape || lines.some(l => l.includes('|')) ||
          (!guard?.hard && (sectionQuestion.test(intent) || causeQuestion.test(intent) ||
            (hit.doc.fm.type === 'decision' && hints.length))) || clockQuestion.test(intent))) {
        const end = lines[0] === '---' ? lines.indexOf('---', 1) : -1;
        const table = evidence(lines, role ? hit.terms : query.split(' '), end, hints, { question: true, guard, intent, title: hit.doc.title, shape, condition, role });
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
      if (!i && !guard && !role && direct && direct !== main.line && direct !== parent && !main.cell &&
          !(condition && /^#\s/.test(lines[direct - 1])) && !headerRule.test(lines[direct]?.trim() || '')) {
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
      if (!i && query !== question && (!parent || (!guard && /^#\s/.test(lines[parent - 1]))))
        proof = versionPair(lines, proof, question, hints);
      const group = proofRows(lines, i, proof, hit.terms, hints, guard);
      if (!group.length) continue;
      sources.push(...group);
      const measurement = main.cell && (main.cell.countKey || /중앙값|교차 비교|순차 비교/.test(question));
      if ((i && !measurement) || !parent || group.some(r => r[1] === parent)) continue;
      const label = sourceRow(i, parent, lines, hit.terms, measurement ? 192 : main.cell ? 48 : 32);
      if (label) context.push(label);
    }
    return { sources, ...(context.length && { context }) };
  }

  const obsolete = new Set(['바뀜', '폐기', '보류', '취소', '반려', '만료', '초안', '접음', '보관', '제안']);
  // '제안'은 문서 종류도 가리킨다. 명시적인 제외 어휘만 상태로 읽는다.
  const excludedWord = [...obsolete].filter(s => s !== '제안').concat('바뀐').join('|');
  const excludedState = new RegExp(excludedWord, 'gu');
  const states = new RegExp('(?:"[^"]*"|“[^”]*”|「[^」]*」)|((?:'+excludedWord+')(?:\\s*(?:[·,와과/]|및)\\s*(?:'+excludedWord+'))*)' +
    '(?:된|한|인)?\\s*(?:상태의?\\s*)?(?:문서|기록|안건|안|항목|제안|실험|버전|결정|자료|설계)?(?:은|는|을|를)?\\s*' +
    '(?:제외(?:하고|한|해서|시킨|해|하되|할|$|(?=[,.\\s]))|뺀|빼고|제하고)(?!\\s*(?:금지|하지|하지마|안\\s*됨|하지는|이유|사유))', 'gu');
  const adopted = doc => doc.fm.status === '확정' ||
    (doc.fm.type === 'convention' && doc.fm.status === '사용 중');
  // CLI 진단과 단일 HTML 검색에서 같은 기준을 쓴다. 경로·작성일·참조만 다른
  // 사본은 묶되, 적용 조건 등 나머지 속성이 다르면 별도로 대조한다.
  const ruleType = type => ['decision','design','convention'].includes(type);
  const subject = title => normalize(title).replace(/ (?:기준|규칙|정책|방침)$/, '');
  const area = path => /^(shared|private)\//.exec(path)?.[1] || '';
  function policyId(doc) {
    const id = doc.fm.policy_id;
    return doc.fm.type === 'decision' && typeof id === 'string' &&
      /^[\p{L}\d][\p{L}\d._-]{0,95}$/u.test(id) ? normalize(id) : '';
  }
  const validDay = s => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) &&
    Number.isFinite(Date.parse(s)) && new Date(s).toISOString().slice(0,10) === s;
  const validAudience = s => typeof s === 'string' && !!s.trim() && s.length <= 96 && !/[\r\n\0]/.test(s);
  // 대상은 결정의 적용 조건이다. 문서 접근 권한이나 사용자의 소속을 추정하지 않는다.
  function applicability(doc, audience, asOf) {
    const {type,status,audience:target,effective_from:from,effective_until:until} = doc.fm;
    if (type !== 'decision' || (target === undefined && from === undefined && until === undefined)) return;
    const names = target === undefined ? [] : [target].flat();
    if ((target !== undefined && (!names.length || !names.every(validAudience))) ||
        (from !== undefined && !validDay(from)) || (until !== undefined && !validDay(until)) ||
        (from && until && from > until)) return {state:'invalid'};
    const state = status !== '확정' ? 'notAdopted' : from && asOf < from ? 'future' :
      until && until < asOf ? 'expired' : !names.length ? 'applies' : !audience ? 'needsAudience' :
      names.some(s=>normalize(s) === normalize(audience)) ? 'applies' : 'otherAudience';
    return {state,asOf,...(names.length && {audience:names}),...(from && {from}),...(until && {until})};
  }
  function ruleKey(doc) {
    if (doc.ruleKey) return doc.ruleKey;
    const meta = Object.keys(doc.fm).filter(k => !['created','related','origin'].includes(k))
      .sort().map(k => [k,doc.fm[k]]);
    const body = doc.text.replace(/^---\n[\s\S]*?\n---[ \t]*(?:\n|$)/, '').trim();
    return JSON.stringify([area(doc.path),normalize(doc.title),meta,body]);
  }

  // 명시한 경로만 따라간다. 서로 다른 영역, 다른 정책, 갈라지거나 순환하는
  // 승계는 원문을 숨길 근거가 될 수 없다. 파일 순서와 날짜는 효력을 정하지 않는다.
  function decisionIndex(docs, audience, asOf = new Date().toISOString().slice(0,10)) {
    const paths = new Map(), ids = new Map(), invalid = new Map(), next = new Map();
    for (const doc of docs) {
      if (doc.fm.type !== 'decision') continue;
      paths.set(doc.path,doc);
      const id = policyId(doc);
      if (!id) {
        if (doc.fm.policy_id !== undefined) invalid.set(doc.path,'invalidPolicyId');
        continue;
      }
      const key = area(doc.path)+'/'+id;
      if (!ids.has(key)) ids.set(key,[]);
      ids.get(key).push(doc);
    }
    const successors = new Map();
    for (const doc of paths.values()) {
      const scope = applicability(doc,audience,asOf);
      if (scope?.state === 'invalid') invalid.set(doc.path,'invalidApplicability');
      const prior = doc.fm.supersedes;
      if (prior === undefined) continue;
      const old = paths.get(prior);
      const same = old && (policyId(old) && policyId(doc) ? policyId(old) === policyId(doc) :
        subject(old.title) === subject(doc.title));
      if (!same || prior === doc.path || area(prior) !== area(doc.path) ||
          !['확정','바뀜'].includes(old.fm.status) || invalid.has(doc.path) ||
          (old.fm.policy_id !== undefined && !policyId(old))) {
        invalid.set(doc.path,'invalidSupersedes');
        continue;
      }
      if (!adopted(doc) || doc.redacted || (scope && scope.state !== 'applies')) continue;
      if (!successors.has(prior)) successors.set(prior,[]);
      successors.get(prior).push(doc.path);
    }
    for (const [prior,targets] of successors) {
      if (targets.length === 1) next.set(prior,targets[0]);
      else for (const path of [prior,...targets]) invalid.set(path,'ambiguousSuccessor');
    }
    const done = new Set();
    for (const start of next.keys()) {
      const chain = new Set();
      let p = start;
      while (next.has(p) && !done.has(p) && !chain.has(p)) {
        chain.add(p);
        p = next.get(p);
      }
      if (chain.has(p)) for (const path of chain) invalid.set(path,'cyclicSupersedes');
      for (const path of chain) done.add(path);
    }
    for (const [from,to] of next) if (invalid.has(from) || invalid.has(to)) next.delete(from);
    return {paths, ids, invalid, next};
  }
  const history = /예전|과거|당시|이력|변천|변경 전|이전 (?:버전|결정|규칙|답변|기록)|초기안|이전과|비교|바뀌기 전|폐기 사유|원자료|작업 일지|평가 기록/;

  // 목록·명시적 필터·이력 조회에는 원래 순서를 쓴다. 후보는 지우지 않고
  // 페이지를 자르기 전에 분산한다. 압축된 본문을 순위 계산용으로 다시 열지 않는다.
  function secondaryHit(hit) {
    return hit.listing || obsolete.has(hit.doc.fm.status) || hit.doc.fm.type === 'log' ||
      (hit.doc.fm.type === 'source' && !hit.matchedIn.includes('title'));
  }

  function diversify(hits, query, current) {
    const primary = [], secondary = [], copies = [], seen = new Set(), titles = new Set();
    for (const hit of hits) {
      const { doc } = hit;
      const record = doc.fm.type === 'source' || doc.fm.type === 'log';
      const direct = hit.tier === 3 && hit.q === query &&
        (normalize(doc.path) === query || (!current && !obsolete.has(doc.fm.status)));
      const key = doc.hash || doc.path;
      const title = record && normalize(doc.title);
      if (seen.has(key) || (title && titles.has(title))) copies.push(hit);
      else if (!direct && secondaryHit(hit)) secondary.push(hit);
      else primary.push(hit);
      seen.add(key);
      if (title) titles.add(title);
    }
    return primary.concat(secondary, copies);
  }

  // 본문에서 여러 건 맞아도 제목과 파일명에 주제가 모인 원본이 빠졌을 수 있다.
  // 드문 단어의 색인으로만 보충하고, 이 단계에서는 본문을 열지 않는다.
  function recoverNames(hits, query, intent, select, allowed) {
    const terms = [...new Set((intent.topic || reformulate(query)).split(' ').filter(w => w && !/^(후|전|뒤)$/.test(w)))];
    if (terms.length < 2 || terms.length > (intent.topic ? 9 : 5) || terms.some(w => !/^[가-힣a-z]+$/.test(w) ||
        /^(?:제외|금지|차단|없이|미지원|불가|아닌|없|않)/.test(w))) return hits;
    if (hits[0]?.tier === 3) return hits;
    // “작업 순서” 같은 종류 표현까지 본문에 쓴 문서가 주제 전체를 제목에 둔 원본을 밀지 않게 한다.
    if (intent.topic) {
      const named = hits.find(h => h.doc.fm.type === intent.type && !secondaryHit(h) &&
        h.matchedIn.length === 1 && h.matchedIn[0] === 'title' && h.expanded < 2);
      if (named) return [named, ...hits.filter(h => h !== named)];
    } else if (hits.slice(0,5).some(h =>
        !secondaryHit(h) && h.matchedIn.length === 1 &&
        h.matchedIn[0] === 'title' && h.expanded < 2)) return hits;

    // 영문 파일명의 단어는 제목·파일명 대조에만 쓴다.
    const fileWords = new Map([['색인','index'],['용량','capacity'],['누락','skip'],['저장','save'],
      ['기록','log'],['읽기','read'],['쓰기','write'],['연결','link'],['멈춤','freeze'],['수','count']]);
    const unit = terms.indexOf('수');
    const names = terms.map(word => [word, ...(variants.get(word) || []),
      ...(fileWords.has(word) ? [fileWords.get(word)] : []),
      ...spellings.filter(pair => pair.includes(word)).flat().filter(w => w !== word)]);
    const seeds = [...new Set(names.flat())].filter(w => w.length > 1).map(w => [w,select.estimate?.(w)])
      .filter(([,size]) => size && size <= 128).sort((a,b) => a[1]-b[1]);
    const pool = new Set(hits.slice(0,12).map(h => h.doc));
    for (const [word] of seeds.slice(0,6)) {
      for (const doc of select(word)) if (allowed(doc)) pool.add(doc);
    }
    const existing = new Map(hits.map(h => [h.doc,h]));
    const ranked = [];
    for (const doc of pool) {
      const old = existing.get(doc);
      if (obsolete.has(doc.fm.status) || ['log','source','index'].includes(doc.fm.type) ||
          old?.listing || (intent.topic && doc.fm.type !== intent.type)) continue;
      const title = normalize(doc.title), file = normalize(doc.path.split('/').at(-1).replace(/\.md$/i,'')).split(/[-_.]/);
      const matched = [], fields = new Set();
      let weight = 0;
      for (const options of names) {
        const t = options.find(w => w === '수' ? /(?:^| )수(?:[가를는의]| |$)/.test(title) : title.includes(w));
        const f = options.find(w => file.some(p => p === w || (w.length >= 4 && p.startsWith(w))));
        if (!t && !f) continue;
        if (t) fields.add('title');
        if (f) fields.add('path');
        matched.push(t || f);
        weight += t ? 3 : 2;
      }
      const issue = intent.type === 'issue' && doc.fm.type === 'issue';
      const countIssue = issue && unit > 0 && file.includes('count') && title.includes(terms[unit - 1]);
      if (matched.length < 2 || terms.length - matched.length > (countIssue ? 3 : issue ? 2 : 1)) continue;
      const titleCoverage = intent.topic && matched.length >= 4 && matched.every(t=>title.includes(t));
      if (!titleCoverage && matched.length < terms.length && !title.includes(matched.join(' ')) &&
          !issue && !(fields.has('path') && fields.has('title'))) continue;
      if (intent.type === doc.fm.type) weight += 2;
      if (countIssue) weight += 7;
      if (matched.length === terms.length) weight += 3;
      if (title.includes(matched.join(' '))) weight += 2;
      // 파일명으로만 찾은 경우 본문의 단서는 파일명 대신 문서 제목에서 얻는다.
      const hit = old || {doc, terms:matched, q:matched.join(' '), matchedIn:[...fields],
        tier:1, expanded:2, points:weight};
      if (hit.matchedIn.length === 1 && hit.matchedIn[0] === 'path') hit.nameTerms = questionTerms(title,'');
      ranked.push({weight,hit});
    }
    ranked.sort((a,b) => b.weight - a.weight || compare(a.hit.doc.path,b.hit.doc.path));
    const preferred = ranked.slice(0,2).map(x => x.hit);
    // 같은 주제의 아이디어에서 출발한 요구사항은 이름과 역참조를 모두 확인한다.
    if (!intent.type && !preferred.length) {
      const idea = hits.slice(0,5).find(h => h.doc.fm.type === 'idea' && !secondaryHit(h) && h.matchedIn.includes('tags'));
      const path = idea?.doc.refs?.slice(0,6).map(r => r[0]).find(p => p?.endsWith('/'+idea.doc.path.split('/').at(-1)));
      if (path && path.length <= 256 && !path.includes('..')) {
        const doc = select(path).find(d => d.path === path && allowed(d) && d.fm.type === 'requirement' &&
          !obsolete.has(d.fm.status) && normalize(d.title) === normalize(idea.doc.title) &&
          d.refs?.some(r => r[0] === idea.doc.path));
        if (doc) preferred.push(existing.get(doc) || {doc, terms:normalize(doc.title).split(' '),
          q:normalize(doc.title), matchedIn:['title'], tier:1, expanded:2, points:0});
      }
    }
    return preferred.length ? preferred.concat(hits.filter(h => !preferred.includes(h))) : hits;
  }

  // 같은 기능의 원본이 여러 종류이면 현재 범위 안의 상위 후보끼리만 비교한다.
  // 직접 연결된 요구사항은 기능 전체의 진입점이다. 명시한 종류와 이력은 우선한다.
  function documentEntry(hits, intent, query) {
    if (!hits.length || /[?？/]|비교|차이|버전|언제|어떻게|왜 |원인|근거|결정|채택|계획|설계|제안|아이디어/.test(query)) return;
    const candidates = hits.slice(0,5).filter(h=>!secondaryHit(h));
    if (intent.type && (intent.type !== 'convention' || candidates.some(h=>h.doc.fm.type==='convention'))) return;
    const terms = reformulate(query).split(' ');
    if (terms.length<2 || terms.length>5) return;
    const links = (a,b) => a.refs?.some(r=>r.includes(b.path));
    const linked = candidates.filter(({doc})=>doc.fm.type==='requirement' && candidates.some(({doc:other})=>{
      if (!links(doc,other) || !links(other,doc)) return false;
      const title=normalize(doc.title), alternate=normalize(other.title);
      if (other.fm.type==='idea') return title===alternate;
      return other.fm.type==='decision' && terms.every(t=>title.includes(t) && alternate.includes(t));
    }));
    if (linked.length!==1) return;
    const first=linked[0];
    if (first!==hits[0] && (secondaryHit(hits[0]) || !['idea','decision'].includes(hits[0].doc.fm.type) ||
        !links(first.doc,hits[0].doc) || !links(hits[0].doc,first.doc) ||
        (hits[0].tier===3 && normalize(first.doc.title)!==query))) return;
    return first;
  }

  // 종류를 지정한 원문 요청은 제목만 같은 다른 종류보다 본문의 직접 일치도 우선한다.
  // 짧은 증상 검색은 이미 제목·경로로 찾은 이슈가 하나일 때만 표시한다.
  function primaryDocument(hits, intent, query, question) {
    if (!intent.type || !hits.length || /[?？/]|비교|차이|각각|모두|목록/.test(query)) return;
    const top = hits.slice(0, 12);
    const candidates = top.filter(h => h.doc.fm.type === intent.type && !secondaryHit(h));
    if (!intent.topic) {
      const first = hits[0];
      if (intent.type === 'issue' && candidates.length === 1 && first === candidates[0] &&
          first.matchedIn.some(f => f === 'title' || f === 'path')) return first;
      return;
    }
    if (intent.topic.length < 3) return;
    // 다른 기록이 원문을 본문에서 인용할 수 있다. 본문 일치만으로는 승격하지 않는다.
    const original = / (?:원문|원본)$/.test(question);
    const subject = intent.topic.split(' ')[0];
    const direct = candidates.filter(h => {
      const title = normalize(h.doc.title);
      if (title.includes(intent.topic)) return true;
      return original && subject.length >= 2 && title.includes(subject) &&
        h.doc.text.split('\n').some(line => !/^\s*(?:[|#]|.*\.md\b)/i.test(line) && normalize(line).includes(intent.topic));
    });
    if (direct.length === 1) return direct[0];
  }

  // 이름을 지정한 측정 질문에서 같은 제목은 모두 보존한다.
  // 다른 실험도 뒤쪽 페이지에서 확인할 수 있도록 전체 순서를 먼저 정한다.
  function namedTrial(hits, question) {
    if (!/얼마|몇|수치|비율|중앙값/.test(question)) return;
    const match = question.match(/^(.{2,80} (?:실험|측정|시험))(?:에서(?:는)?|의|은|는)\s+(.+)$/u);
    if (!match || /각각|차이|비교|대비|모두|여러|다른|(?:와|과|및)\s/.test(match[2])) return;
    const exact = hits.filter(h => normalize(h.doc.title) === match[1] && !secondaryHit(h));
    if (!exact.length) return;
    const selected = new Set(exact);
    return { count:exact.length, hits:exact.concat(hits.filter(h => !selected.has(h))) };
  }

  // 제목과 태그를 합쳐 질문의 모든 주제어가 맞는 자료가 하나이고,
  // 실제 증감 방향과 수치까지 확인한 경우에만 그 범위를 보여 준다.
  function measurementTags(result, page, query, question) {
    const direction = changeDirection(question);
    if (!direction || result.warning || result.conflict || result.deferred ||
        multipleFields.test(question) || !question.includes(query)) return;
    const terms = query.split(' ');
    if (terms.length < 2 || terms.length > 6 || terms.some(t => t.length < 2)) return;
    const matches = page.map(({doc}, i) => {
      const tags = list(doc.fm.tags).filter(t => terms.some(w => normalize(t).includes(w)));
      const label = normalize([doc.title, ...tags].join(' '));
      if (tags.length && !secondaryHit(page[i]) && terms.every(w => label.includes(w)) &&
          result.sources.some(([n,,text,cut]) => n === i+1 && !cut && direction.test(text) && /\d/.test(text)))
        return { candidate:i+1, tags:tags.slice(0,3).map(t => String(t).slice(0,48)) };
    }).filter(Boolean);
    if (matches.length === 1) return matches[0];
  }

  // 제목이 바뀐 결정은 양방향으로 연결된 확정 문서의 경로만 안내한다.
  // 일반 링크가 대체 관계를 보장하지 않으므로 원문 근거로 승격하지 않는다.
  function linkedDecisions(page, select, allowed) {
    const paths = new Set(), checked = new Set();
    for (const {doc} of page.slice(0, 3)) {
      if (doc.fm.type !== 'decision' || doc.fm.status !== '바뀜') continue;
      for (const refs of (doc.refs || []).slice(0, 4)) {
        const path = refs[0];
        if (!path || path.length > 512 || checked.has(path)) continue;
        checked.add(path);
        const target = [...select(path)].find(d => d.path === path && allowed(d));
        if (target?.fm.type === 'decision' && adopted(target) &&
            target.refs?.some(link => link[0] === doc.path)) paths.add(path);
        if (paths.size === 2) return [...paths];
      }
    }
    return [...paths];
  }

  // 같은 제목의 현행 규칙에 서로 다른 원문이 있으면 대조할 후보 번호를 보낸다.
  // 문장의 의미까지 판정하지 않는다.
  function competingRules(page, sources, field, named) {
    const groups = new Map();
    const sameScope = new Map();
    for (const [number, , text, cut] of sources) {
      if (named && !named.has(number)) continue;
      const doc = page[number - 1].doc;
      if (cut || !adopted(doc) || !['decision','convention','design'].includes(doc.fm.type)) continue;
      const key = normalize(doc.title);
      if (!key) continue;
      if (!groups.has(key)) groups.set(key, new Map());
      const rows = groups.get(key);
      // 첫 후보에만 붙는 보조 행 때문에 같은 규칙을 충돌로 표시하지 않는다.
      if (rows.has(number)) continue;
      const line = normalize(text);
      const match = field && ruleValue(line, field, key);
      if (field && (!match || match.missing)) continue;
      // 조건이 붙지 않은 같은 값의 재진술은 별개 규칙으로 보지 않는다.
      rows.set(number, match?.simple ? match.scope + '=' + match.value : line);
      // 일반 기준과 속성별 문서의 제목은 다를 수 있다. 조건 없는 동일 범위·단위만 비교한다.
      if (named && match?.simple && match.unit && page[number - 1].fieldProof) {
        const scope = JSON.stringify([match.scope, match.unit]);
        if (!sameScope.has(scope)) sameScope.set(scope, new Map());
        sameScope.get(scope).set(number, match.value);
      }
    }
    for (const rows of [...groups.values(), ...sameScope.values()]) {
      if (new Set(rows.values()).size > 1) return [...rows.keys()];
    }
  }

  // '대상 + 속성' 형태의 짧은 질문에 한해 주제와 구하려는 값을 나눈다.
  function askedField(query, question, open = false) {
    // 값 자체와 증감량은 단위가 다를 수 있다. 시간·가격의 변화도 퍼센트로 보고한다.
    if (changeDirection(question)) return;
    const text = question.replace(/^(?:현재|지금|요즘|현행|최신)\s+/, '');
    if (!text.startsWith(query) || text === query) return;
    const suffix = text.slice(query.length);
    if (!/^(?:의|에서|은|는|\s)/.test(suffix)) return;
    const field = suffix.replace(/^(?:의|에서|은|는)?\s*(?:현재|지금|요즘|현행|최신)?\s*/, '')
      .replace(/[?？.]+$/u, '').replace(/(?:을|를)?\s+(?:좀\s+)?(?:알려|찾아)\s*(?:줘|주세요)$/u, '')
      .replace(/\s*(?:몇|언제|얼마|누구|뭐|어떻게|무엇).*$/u, '')
      .replace(/(?:인가요|인가|이야|은\(는\)|은|는|이|가|야)$/u, '').trim();
    if (/(?:에서는|이라면|하는|라는|되는|나는|할 때|어떤|어느|와|과|및)\s/.test(field)) return;
    // 비교용 속성에는 어미 사전을 요구하지 않는다. 실제 본문에서 값과 함께 확인해야 한다.
    if (open && field.length <= 80 && /^[가-힣a-z0-9-]+(?: [가-힣a-z0-9-]+){0,5}$/u.test(field)) return field;
    if (/^(?:[가-힣a-z0-9-]+\s+){0,3}[가-힣a-z0-9-]{2,}$/u.test(field) &&
        /(시간|시각|일자|요일|주기|기한|기간|온도|정원|간격|금액|가격|한도|비용|요금|수량|용량|처리량|횟수|비율|담당자|책임자|마감|수당|료|비|률|할인율|보증금|일)$/u.test(field)) return field;
  }

  // 띄어쓰기 차이는 허용하되 '재발급 비용'을 '발급 비용'으로 읽지 않는다.
  // 구분자를 넘어 다른 속성의 값을 끌어오지 않는다. 단위가 정해진 경우만 검증한다.
  const dimensions = [
    [/온도$/, /^(?:℃|°c|도)$/], [/시각$/, /^(?:시|시분|:)$/],
    [/시간$/, /^(?:ms|초|분|시간|시|일|:)$/], [/(?:주기|기간|간격)$/, /^(?:ms|초|분|시간|일|주|개월|달|년)$/],
    [/(?:할인율|비율|률)$/, /^(?:%|퍼센트)$/], [/(?:금액|가격|요금|비용|수당|료|비|보증금)$/, /^(?:원|달러|%|퍼센트)$/],
    [/정원$/, /^명$/], [/횟수$/, /^회$/],
  ];
  function fieldValue(text, field) {
    const plain = text.replace(/[*_\x60]/g, '');
    const at = new RegExp('(?:^|[^가-힣a-z0-9])' + field.split(' ').join('\\s*') +
      '(?=은|는|이|가|[\\s:：=|]|$)', 'u').exec(plain);
    if (!at) return alternateField(plain, field) ? {} : undefined;
    const tail = plain.slice(at.index + at[0].length).replace(/^(?:\s+기준(?=[은는이가\s:：=]))?(?:은|는|이|가)?\s*[:：=]?\s*/, '');
    if (/^(?:미정|미확정|미기재|별도 문의|정해지지|기록되지|알 수 없)/.test(tail)) return { missing:true };
    // 독립된 수량 선언은 낯선 단위도 동일한 표기끼리 대조한다. 단위 환산은 아래의 알려진 경우만 허용한다.
    const quantity = tail.match(/^(?:(약|최대|최소|매|하루|시간당|1인당)\s*)?(-?(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?)(?:\s*(만|천|백))?\s*/);
    if (quantity) {
      const [,qualifier,amount,scale] = quantity;
      const rest = tail.slice(quantity[0].length);
      const label = rest.replace(/(?:이다|입니다|다|임|으로 정한다|로 정한다)?[.!]?$/, '').trim();
      const simple = /^(?:[가-힣a-z%℃°]{1,12}|:\d\d)$/.test(label);
      const unit = simple ? label : rest.match(/^(?:개월|시간|퍼센트|달러|ms|℃|°c|[%원도시분초일주달년명회권개장대건]|:\d\d)/)?.[0];
      if (!unit) return {};
      const expected = dimensions.find(([pattern]) => pattern.test(field));
      if (expected && !expected[1].test(unit.startsWith(':') ? ':' : unit)) return { missing:true };
      const magnitude = { 만:10000, 천:1000, 백:100 }[scale] || 1;
      const duration = /(?:간격|주기|기간|시간)$/.test(field) && /^(초|분|시간)$/.test(unit);
      const seconds = duration ? { 초:1, 분:60, 시간:3600 }[unit] : 1;
      const number = Number(amount.replaceAll(',','')) * magnitude * seconds;
      const normalizedUnit = duration ? '초' : unit === '퍼센트' ? '%' : unit === '°c' ? '℃' : unit;
      const value = Number.isSafeInteger(number) ? number + normalizedUnit : amount.replaceAll(',','') + (scale || '') + unit;
      const scope = plain.slice(0, at.index).replace(/^[-+•]\s*/, '').trim() + ' ' + (qualifier || '');
      return { value, simple, scope, unit:normalizedUnit };
    }
    const label = tail.match(/^(무료|[월화수목금토일]요일)(?:이다|다|임|입니다)?[.!]?$/);
    if (label) return { value:label[1], simple:true, scope:plain.slice(0, at.index).trim() };
    // 이름·서술형 값은 단위를 가정하지 않는다.
    return tail && !/^[|,;]/.test(tail) ? {} : undefined;
  }

  // 한 줄에 나란히 적은 속성만 분리한다. 예외, 범위, 표, 같은 속성의 반복은 통째로 둔다.
  // 원문에서 잘라 낸 연속 구간을 사용해 대소문자, 띄어쓰기, 부호를 보존한다.
  function clauses(text, title) {
    if (text.length > 1024 || /[|;:：~–]|다만|예외|제외|한해|대신|변경|기존|과거|이전|이후|부터|까지|않|없|아니|불가|금지/.test(text)) return [];
    const parts = text.split(/(?<=[.!?])\s+|,\s+|(?:이고|이며)\s+/u);
    if (normalize(parts[0]) === title + ' 안내.') parts.shift();
    return parts;
  }

  function ruleValue(text, field, title) {
    const parts = clauses(text, title);
    if (parts.length > 1 && parts.every(p =>
      /^(?:[가-힣a-z0-9-]+\s+){0,4}[가-힣a-z-]+[은는이가]\s*(?:(?:무료|[월화수목금토일]요일)(?:이다|다|임|입니다)?|-?\d[\d,.]*\s*[가-힣%℃°a-z]+)[.!]?$/iu.test(p))) {
      const matches = parts.flatMap(part => {
        const match = fieldValue(normalize(part), field);
        return match ? [{...match, excerpt:part}] : [];
      });
      if (matches.length === 1 && matches[0].simple) return matches[0];
    }
    return fieldValue(normalize(parts.length === 1 ? parts[0] : text), field);
  }

  const policyLimit = 64, policyCharacters = 256 * 1024;
  // 순위가 정해진 뒤 명시적 정책 연결을 보충하고, 검사 예산을 쓰기 전에
  // 사본을 분리한다. 원본 경로는 삭제하지 않고 뒤쪽 검색 결과에 그대로 둔다.
  function groupRules(hits, index, allowed, query, field) {
    const byPath = new Map(hits.map(h => [h.doc.path,h]));
    const visited = new Set(), replaced = [], copies = [], unique = [], seen = new Map();
    let uncertain = false;
    const include = doc => {
      if (!allowed(doc)) return;
      if (!byPath.has(doc.path)) byPath.set(doc.path, {doc, q:query, terms:normalize(doc.title).split(' '),
        matchedIn:['title'], tier:0, expanded:3});
      return byPath.get(doc.path);
    };
    for (const hit of byPath.values()) {
      const {doc} = hit;
      if (doc.fm.type !== 'decision') continue;
      if (doc.redacted) uncertain = true;
      const title = normalize(doc.title);
      const named = subjectTitle(title, query) || title === query+' '+field || hit.samePolicy;
      const id = policyId(doc), key = area(doc.path)+'/'+id;
      if (named && id && !visited.has(key) && (adopted(doc) || doc.fm.status === '바뀜')) {
        visited.add(key);
        for (const peer of index.ids.get(key) || []) {
          if (!adopted(peer)) continue;
          const candidate = include(peer);
          if (candidate) candidate.samePolicy = true;
        }
      }
      if (index.invalid.has(doc.path) && adopted(doc)) uncertain = true;
      const successor = index.next.get(doc.path);
      if (successor) {
        const current = include(index.paths.get(successor));
        if (!current) { uncertain = true; continue; }
        if (named) current.samePolicy = true;
        hit.replacedBy = successor;
        replaced.push(hit);
      }
    }
    for (const hit of byPath.values()) {
      if (hit.replacedBy) continue;
      const {doc} = hit;
      if (adopted(doc) && ruleType(doc.fm.type)) {
        const key = ruleKey(doc);
        const original = seen.get(key);
        if (original) {
          (original.copies ||= []).push(doc.path);
          hit.copyOf = original;
          copies.push(hit);
          continue;
        }
        seen.set(key,hit);
      }
      unique.push(hit);
    }
    return {unique, copies, replaced, uncertain};
  }

  // 후보 번호와 쪽 경계는 유지한다. 앞 쪽을 보지 않고 다음 쪽만 열어도
  // 같은 사본 묶음에서 원문 하나와 전체 출처를 찾을 수 있어야 한다.
  function presentRuleSources(page, result) {
    const groups = new Map(), skip = new Set();
    const cited = new Set(result.sources.map(row=>row[0]));
    for (const [i,hit] of page.entries()) {
      if (hit.replacedBy) {
        (result.superseded ||= []).push({source:i+1, by:hit.replacedBy});
        skip.add(i+1);
      }
      const original = hit.copyOf || hit;
      if (!original.copies) continue;
      const group = groups.get(original);
      if (group) {
        if (cited.has(i+1)) (group.also ||= []).push(i+1);
        continue;
      }
      const paths = hit.copyOf ? [original.doc.path,...original.copies.slice(0,3)].filter(p=>p!==hit.doc.path) :
        original.copies;
      groups.set(original,{source:i+1, count:original.copies.length, paths:paths.slice(0,3)});
    }
    if (groups.size) result.duplicates = [...groups.values()];
    if (!skip.size) return;
    const live = ([n]) => !skip.has(n);
    result.sources = result.sources.filter(live);
    if (result.context) result.context = result.context.filter(live);
  }

  function reviewQuestion(hits, meta, field, hints, partial) {
    const {query,text} = meta;
    const attribute = field || askedField(query, text, true);
    // 제목의 '규칙', '정책' 등을 값으로 찾으면 원문 간 차이도 대조하지 못한다.
    if (attribute && !(subject(query + ' ' + attribute) === query &&
        hits.some(h => h.ruleSubject && normalize(h.doc.title) === query + ' ' + attribute)))
      return reviewPolicies(hits, query, attribute, hints, field, partial, meta.current);
    if (!meta.current && text !== query) return;
    // 검색어 자체가 '대상 속성'이면 채택된 제목을 경계로 사용한다.
    // 둘 이상의 해석이 가능하면 임의로 짧은 제목을 택하지 않는다.
    const subjects = new Map();
    for (const {doc} of hits) {
      if (!adopted(doc)) continue;
      const title = normalize(doc.title);
      if (!title || !query.startsWith(title+' ')) continue;
      const name = askedField(title, query, true);
      if (name) subjects.set(title, name);
      if (subjects.size > 1) break;
    }
    if (subjects.size === 1) {
      const [[subject, name]] = subjects;
      return reviewPolicies(hits, subject, name, hints, false, partial, meta.current);
    }
    // 질문의 속성이 모호하면 기존 원문 간 차이는 표시하되 단일 값은 확정하지 않는다.
    if (meta.current) {
      const candidates = policyCandidates(hits, query, '');
      if (candidates.length < 2) return;
      const target = hits[0]?.ruleSubject;
      // 보충한 문서가 다른 대상만 다루면 경쟁 규칙으로 세지 않는다.
      // 범위가 불완전하거나 대조 예산을 넘으면 판단을 보류한다.
      let remaining = policyCharacters, count = 0;
      for (const {hit} of candidates) {
        remaining -= hit.doc.text.length;
        if (!target || partial || candidates.length > policyLimit || remaining < 0 ||
            (supportsSubject(hit,target) && ++count > 1))
          return {hits, unstructured:true, verification:{state:'incomplete', checked:0}};
      }
    }
  }

  // 이미 범위·상태를 통과한 후보만 사용한다. 본문을 열기 전에 대상이 분명한
  // 문서를 우선하되, 지점 등 다른 제목의 후보가 많아도 별도 배열을 계속 키우지 않는다.
  function policyCandidates(hits, query, field) {
    const exact = [], other = [];
    for (const hit of hits) {
      const {doc} = hit;
      if (!adopted(doc) || !['decision','convention','design'].includes(doc.fm.type)) continue;
      const title = normalize(doc.title);
      const named = hit.samePolicy || subjectTitle(title, query) || title === query + ' ' + field;
      if (named) {
        exact.push({hit, title, named});
        if (exact.length > policyLimit) break;
      } else if (other.length <= policyLimit && (title.includes(query) || hit.matchedIn.includes('body'))) {
        other.push({hit, title, named});
      }
    }
    return exact.concat(other);
  }

  // 검색 순위와 전달할 행 수는 정책의 효력을 결정하지 않는다. 비교 한도는 쪽 크기와 별개다.
  function reviewPolicies(hits, query, field, hints, known, partial, current) {
    const groups = new Map(), preferred = new Set();
    const candidates = policyCandidates(hits, query, field);
    let checked = 0, remaining = policyCharacters, incomplete = partial, limited = false;
    let uncertain = 0, unmatched = 0;
    for (const {hit,title,named} of candidates) {
      const {doc} = hit;
      if (checked >= policyLimit || doc.text.length > remaining) {
        limited = true;
        break;
      }
      checked++;
      remaining -= doc.text.length;
      const lines = doc.text.split('\n');
      const end = lines[0] === '---' ? lines.indexOf('---', 1) : -1;
      const policy = {known};
      const proof = evidence(lines, field.split(' '), end, hints, { question:true, intent:field, field, policy });
      const line = proof && normalize(lines[proof.line - 1]);
      const match = line && ruleValue(line, field, title);
      if (!named) {
        // 이름이 다른 문서의 본문 일치만으로 적용 대상을 확정하지 않는다.
        if (match && (title.includes(query) || line.includes(query))) uncertain++;
        continue;
      }
      if (policy.missing) incomplete = true;
      if (!match) {
        if (policy.unclear) unmatched++;
        continue;
      }
      if (match.missing || proof.cell) {
        uncertain++;
        continue;
      }
      if (known || match.simple) hit.fieldProof = proof;
      if (!match.simple || !standaloneRule(doc, proof.line, field)) {
        uncertain++;
        if (known) preferred.add(hit);
        continue;
      }
      // 한 번의 검사에서 대상·속성은 고정이다. 적용 조건과 단위가 다른 값을 합치지 않는다.
      const scope = match.scope.trim();
      if (scope && scope !== query && !(hit.samePolicy && subjectTitle(title,scope))) {
        // 질문에 없는 대상·시점·한정어가 붙은 값을 기본값으로 승격하지 않는다.
        incomplete = true;
        uncertain++;
        continue;
      }
      const key = JSON.stringify([policyId(doc) || query,field,match.unit]);
      if (!groups.has(key)) groups.set(key, new Map());
      const values = groups.get(key);
      if (!values.has(match.value)) {
        values.set(match.value, hit);
        preferred.add(hit);
      }
      hit.policy = { key, value:match.value };
    }
    // 현행 질문에서 동명 결정의 속성을 읽지 못하면 다른 표현의 동일 정책일 수 있다.
    if (current && unmatched && (groups.size || uncertain || unmatched > 1)) incomplete = true;
    if (!groups.size && !limited && !incomplete && uncertain < 2) {
      if (!preferred.size) return;
      return {hits:[...preferred, ...hits.filter(h => !preferred.has(h))]};
    }
    const conflict = [...groups].find(([,values]) => values.size > 1);
    const first = new Set([...(conflict ? conflict[1].values() : []), ...preferred]);
    incomplete ||= limited || uncertain > 0 || groups.size !== 1;
    const state = conflict ? 'conflict' : incomplete ? 'incomplete' : 'consistent';
    return { hits: first.size ? [...first, ...hits.filter(h => !first.has(h))] : hits,
      key:conflict?.[0], verification:{ state, checked, ...(limited && { limited:true }) } };
  }

  // 후보 번호는 이번 쪽에 실제로 전달한 원문에만 붙인다. 한쪽만 보이는 쪽에서도
  // 전체 후보에서 발견한 충돌 경고는 유지한다.
  function policyEvidence(review, page, result) {
    const { verification, key } = review;
    result.verification = verification;
    if (key) {
      const rows = new Map();
      const delivered = new Set();
      result.sources = result.sources.filter(([n,line,text,cut]) => {
        const hit = page[n-1];
        if (cut || hit.policy?.key !== key || hit.fieldProof.line !== line) return true;
        if (delivered.has(text)) return false;
        delivered.add(text);
        rows.set(n,hit.policy.value);
        return true;
      });
      if (new Set(rows.values()).size > 1) result.conflict = [...rows.keys()];
      result.warning = 'conflict';
      if (!result.partial) result.disputed = true;
    } else if (verification.state === 'incomplete' && !result.warning) {
      result.warning = 'incomplete';
    }
  }

  // 단위가 본문에서 별도로 풀어 쓰인 시간 범위는 재확인할 수 있게 남긴다.
  function alternateField(text, field) {
    const base = field.replace(/(?:시간|시각)$/, '').trim();
    // “강풍 시 운행 종료 시각”을 “강풍 시에는 17시에 운행 종료”처럼 쓴 경우.
    // 조건과 동작 사이의 시각만 대조하고 다른 절의 시각은 가져오지 않는다.
    const conditional = base !== field && base.match(/^(.+ 시) (.+)$/);
    if (conditional) {
      const [,when,action] = conditional;
      const pattern = /^(?:에는|에|는)?\s+(?:[01]?\d|2[0-3])(?:시(?:\s*[0-5]?\d분)?|:[0-5]\d)(?:에|부터|까지)?\s+/;
      for (const part of normalize(text).split(/[,;.!?]/)) {
        const at = part.indexOf(when);
        if (at<0 || (at && /[가-힣a-z0-9]/.test(part[at-1]))) continue;
        const tail = part.slice(at+when.length);
        const clock = tail.match(pattern);
        if (clock && tail.slice(clock[0].length).startsWith(action)) return true;
      }
    }
    return base && base !== field && normalize(text).includes(base) &&
      /\d{1,2}(?:시|:\d\d)\s*(?:부터|~|[-–])\s*\d{1,2}(?:시|:\d\d)/.test(text);
  }

  // 명칭 없이 서술한 금액은 정답으로 확정하지 않는다. 원문에 다른 항목명이
  // 붙어 있지 않을 때만 약한 근거로 남겨 '하루에 얼마를 더 낸다' 같은 표현을 보존한다.
  function possiblePrice(text, field) {
    return /(?:금액|가격|요금|비용|수당|료|비|보증금)$/.test(field) &&
      /[0-9]\s*(?:만|천|백)?\s*(?:원|달러)/.test(text) &&
      !/(?:요금|비용|가격|금액|수당|[가-힣]+(?:료|비|금))(?=[은는이가을를\s:：]|$)/.test(text);
  }

  function evidenceWarning(result, field, named) {
    if (result.conflict) return 'conflict';
    const rows = result.sources.concat(result.context || []);
    if (result.partial || rows.some(row => row[3])) return 'partial';
    if (result.sources.every(row => /^#{1,6}\s/.test(row[2].trim()))) return 'insufficient';
    // 같은 행에 속성의 낱말이 흩어져 있어도 다른 수치일 수 있다.
    if (!field) return;
    if (!named) {
      if (!rows.some(([, ,text]) => normalize(text).replaceAll(' ', '').includes(field.replaceAll(' ', '')))) return 'weak';
      return;
    }
    for (const [n,,text] of rows) {
      if (!named.has(n)) continue;
      const match = fieldValue(normalize(text), field);
      if (match && !match.missing) return;
    }
    return 'weak';
  }

  // 조건을 명시한 금액 질문은 다른 사유로 지급하는 액수와 구별한다.
  // 두 조건이 따로 있고 요청한 조건을 찾은 경우에만 잘라 낸다.
  function amountCondition(query, question) {
    if (!question.startsWith(query) || !/환[불급]|지급|돌려|보상/.test(question.slice(query.length))) return;
    return question.slice(query.length)
      .match(/^(?:은|는|에서)?\s+(.{2,36}?(?:면|할 때|일 때| 시))\s+얼마(?=를|\s|[?？]|$)/)?.[1];
  }

  function conditionalAmount(text, query, condition) {
    const key = s => normalize(s).replace(/비가 오면|우천 시/g, '우천').replace(/\s/g, '');
    const parts = clauses(text, query);
    const cause = condition.match(/^([가-힣]{2,8}?)(?:으)?로 취소하면$/);
    const target = parts.filter(p => key(p).startsWith(key(condition)) ||
      (cause && normalize(p).startsWith(cause[1] + ' 시')));
    const amount = /전액|반액|절반|무료|무상|\d[\d,.]*\s*(?:만|천|백)?\s*(?:원|달러|%|퍼센트)/;
    if (parts.length !== 2 || target.length !== 1 ||
        !parts.some(p => p !== target[0] && /면 | 시| 때/.test(p) && amount.test(p))) return;
    if (amount.test(target[0])) {
      if (key(target[0]).startsWith(key(condition)) && /환[불급]|지급|돌려|보상/.test(target[0])) return { excerpt:target[0] };
      return {};
    }
    if (!/\d|환[불급]|지급|돌려|보상|비용|요금|금액|동일|같|마찬가지|준용|그대로|전부|반값|반만|별도/.test(target[0])) return { missing:true };
    return {};
  }

  function declaredField(text) {
    return text.match(/^(?:[-*] )?([가-힣a-z0-9-]+(?: [가-힣a-z0-9-]+){0,3}?)(?:은|는)\s+/)?.[1];
  }

  // 다른 행도 독립된 속성 하나씩만 선언한 경우에 한해 상충 판정을 허용한다.
  // 행 번호를 유지하고 같은 속성의 재등장, 절, 예외, 설명문은 직접 확인하게 둔다.
  function standaloneRule(doc, line, field) {
    const lines = doc.text.split('\n');
    const start = lines[0] === '---' ? lines.indexOf('---',1) + 1 : 0;
    const names = new Set();
    for (let i = start; i < lines.length; i++) {
      const text = normalize(lines[i]);
      if (!text || i + 1 === line || (text === '# ' + normalize(doc.title) && i + 1 < line)) continue;
      if (text.length > 256 || names.size >= 12 || /다만|예외|제외|이전|변경|대신|경우|한해|부터|까지/.test(text)) return false;
      const other = clauses(text, normalize(doc.title));
      if (other.length !== 1 || fieldValue(other[0],field)) return false;
      const key = declaredField(other[0]);
      if (!key || names.has(key) || !fieldValue(other[0],key)?.simple) return false;
      names.add(key);
    }
    return true;
  }

  // 대출과 반납처럼 방향이 다른 동작의 수량을 서로 바꿔 쓰지 않는다.
  function otherActionCount(text, title, question) {
    question = question.replace(/^(?:현재|지금|현행|최신)\s+/, '');
    if (!question.startsWith(title) || !/권수|몇 권/.test(question)) return false;
    const borrow = /빌리|빌릴|대출/, giveBack = /반납|반환|돌려주|돌려줄/;
    const tail = question.slice(title.length);
    if (borrow.test(tail) === giveBack.test(tail)) return false;
    const [wanted, other] = borrow.test(tail) ? [borrow,giveBack] : [giveBack,borrow];
    const parts = clauses(text,title);
    return parts.length === 2 && parts.some(p => wanted.test(p) &&
      !/\d|같|동일|제한|한도|가능|불문|권씩|권까지/.test(p.replace(/\d+층/g,''))) &&
      parts.some(p => other.test(p) && !wanted.test(p) && /\d+\s*권/.test(p));
  }

  // 기본 첫 응답에서만 적용한다. --limit이나 원문 조회는 전체 행을 유지한다.
  function focusEvidence(result, page, meta, field, named) {
    const { sources, warning, conflict } = result;
    if (result.context?.some(([, ,label]) => normalize(label) !== '# ' + meta.query) ||
        sources.some(row => row[3])) return;
    if (warning === 'weak' && named && sources.every(([n,,text]) =>
        !text.trim().startsWith('|') && !(named.has(n) && possiblePrice(text, field)))) {
      result.deferred = sources.map(([n,line]) => [n,line]);
      return;
    }
    // 다른 절의 수치나 예외가 붙은 규칙은 직접 대조한다.
    // 독립된 규칙만 충돌로 판정하고 양쪽 원문은 그대로 둔다.
    if (conflict && named && conflict.every(n => named.has(n))) {
      const values = [];
      for (const n of conflict) {
        const doc = page[n - 1].doc;
        const row = sources.find(r => r[0] === n);
        if (!standaloneRule(doc, row[1], field)) return;
        const match = ruleValue(row[2], field, normalize(doc.title));
        if (!match?.simple || values.length && (match.scope !== values[0].scope || match.unit !== values[0].unit)) return;
        values.push(match);
      }
      if (new Set(values.map(v => v.value)).size > 1) result.disputed = true;
      return;
    }
    if ((warning && !(warning === 'incomplete' && sources.length === 1 && !result.verification?.limited)) ||
        multipleFields.test(meta.text)) return;
    const condition = sources.length === 1 && amountCondition(meta.query, meta.text);
    result.sources = sources.map(row => {
      const [n,line,text] = row;
      const title = page[n - 1].doc.title;
      const match = named?.has(n) ? ruleValue(text, field, normalize(title)) :
        condition && n === 1 && normalize(title) === meta.query && conditionalAmount(text, meta.query, condition);
      if ((condition && match?.missing) || (sources.length === 1 && n === 1 && !field &&
          normalize(title) === meta.query && otherActionCount(text,meta.query,meta.text))) {
        result.warning = 'weak';
        result.deferred = [[n,line]];
      }
      if (!match?.excerpt) return row;
      // 한 행에서 대상 이름이 떨어져 나가더라도 후보와 제목의 연결을 남긴다.
      (result.subjects ||= {})[n] = title;
      return [n,line,match.excerpt,true];
    });
  }

  const multipleFields = /예외|단서|다만|제외|모두|각각|차이|여러|목록|와 |과 |및 /;
  // 첫 쪽에 한해 부연을 줄인다. 번호를 재배열하거나 근거 쌍을 쪼개지 않는다.
  function budgetEvidence(result, page, hints, query, question, named) {
    if (result.warning || multipleFields.test(question)) return;
    const first = result.sources.filter(row => row[0] === 1);
    if (!first.length || first.every(row => /^#{1,6}\s/.test(row[2]))) return;
    const clues = hints.filter(t => !/^(현재|현행|지금|요즘|최신)$/.test(t));
    if (!clues.length) clues.push(...query.split(' ').filter(t => t.length > 1));
    const score = rows => clues.filter(t => rows.some(r => hasHint(normalize(r[2]), t))).length;
    const best = score(first);
    const keep = new Set([1]);
    for (const n of [2, 3]) {
      const rows = result.sources.filter(row => row[0] === n);
      if (!rows.length) continue;
      const useful = score(rows);
      // 질문을 바꿔 말한 직접 근거는 부가 단서가 한 단어도 맞지 않을 수 있다.
      if (rows.some(r => normalize(r[2]).includes(query) || /다만|예외|금지|불가|제외|필수|않|없/.test(r[2]))) {
        keep.add(n);
        continue;
      }
      if (named && !named.has(n)) continue;
      const secondary = !secondaryHit(page[0]) && secondaryHit(page[n - 1]);
      if (secondary ? useful && useful >= best : question === query || !best || useful) keep.add(n);
    }
    result.sources = result.sources.filter(row => keep.has(row[0]));
  }

  // 짧은 단일 규칙만 재확인을 생략할 수 있다. 페이지 밖의 동명 규칙과 조건부 문장은 제외한다.
  function confirmField(result, hits, meta, field, named) {
    if (!field || !named?.has(1) || named.size !== 1 || result.warning || result.deferred ||
        result.conflict || result.sources.length !== 1 || multipleFields.test(meta.text)) return;
    const [n,line,text,cut] = result.sources[0];
    const doc = hits[0].doc;
    if (cut || n!==1 || !adopted(doc) || !subjectTitle(normalize(doc.title),meta.query) ||
        !ruleValue(text,field,normalize(doc.title))?.simple || !standaloneRule(doc,line,field)) return;
    if (hits.slice(1).some(h => adopted(h.doc) && (h.fieldProof ||
        subjectTitle(normalize(h.doc.title),meta.query) || normalize(h.doc.title)===meta.query+' '+field))) return;
    result.direct = n;
  }

  // 경로를 직접 열 때에도 처음 질문의 조건과 같은 절 경계를 적용한다.
  // 문서 상태를 거르는 구문만 분리한다. 폐기 사유, 금지 규칙이나 인용한 원문은 남긴다.
  function documentIntent(question, initial = '') {
    const excluded = new Set();
    function clean(text) {
      return normalize(text).replace(states, (whole, names) => {
        if (!names) return whole;
        for (const s of names.match(excludedState)) excluded.add(s === '바뀐' ? '바뀜' : s);
        return ' ';
      }).trim();
    }
    const query = clean(initial);
    let text = clean(question);
    if (query && text === query+' 문서 선택') text = query;
    const current = !history.test(text + ' ' + query) && /최종\s*채택|확정된\s*(?:문서|결정|안|실험|기준)|현행|지금|현재|요즘|최신/.test(text);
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
    const usable = status => !current || !obsolete.has(status);
    return { text, query, current, accepts, excluded, identifiers, withoutIds, usable };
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

  // 검색어에 속성을 붙이면 그 표현이 없는 동명 규정이나 상충하는 표기가 빠진다.
  // 질문과 검색어가 같은 대상·속성으로 분해되고 실제 확정 제목이 있을 때만 범위를 넓힌다.
  function subjectTitle(title, name) {
    return title === name || subject(title) === name;
  }

  function namedSubject(meta, select, allowed) {
    const subject = meta.text.match(/^(?:현재 |지금 |요즘 |현행 |최신 )?([가-힣a-z-]{2,}(?: [가-힣a-z-]{2,}){1,3}?)(?:의|에서) /u)?.[1];
    if (!subject || !meta.query.startsWith(subject+' ') || meta.query.length > 128 ||
        /지점|분점|분관|지사|지부|비교|차이|예외|제외|각각|모든|전체/.test(meta.text)) return;
    const field = askedField(subject,meta.text);
    if (!field || meta.query !== subject+' '+field) return;
    if (select.estimate && subject.split(' ').every(w=>select.estimate(w)>2048)) return;
    for (const doc of select(subject)) {
      if (allowed(doc) && adopted(doc) && subjectTitle(normalize(doc.title), subject)) return subject;
    }
  }

  function search(docs, req = {}, info = version(docs, [], req), select) {
    const { types = [], statuses = [], tags = [], limit = 5, offset = 0, related = 3 } = req;
    const raw = normalize(req.query || '');
    const meta = req.answer && req.proof && req.question ? documentIntent(req.question, req.originalQuery || raw) : null;
    let query = meta && !req.originalQuery ? meta.query : raw;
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
    const prioritizeOriginal = auto && req.rank !== 'bm25' && !types.length && !statuses.length &&
      !req.folder && !history.test(query + ' ' + (meta?.text || ''));
    const answer = req.answer && req.proof && req.question && auto && req.rank !== 'bm25';
    const asOf = req.asOf === undefined ? new Date().toISOString().slice(0,10) : req.asOf;
    if (!validDay(asOf) || (req.audience !== undefined && !validAudience(req.audience)))
      throw new RangeError('적용 대상과 기준일(YYYY-MM-DD)을 확인하세요.');
    const guard = answer ? requirements(meta.withoutIds(meta.query), meta.withoutIds(meta.text), req.must) : null;
    const canRestore = answer && prioritizeOriginal && !guard?.hard && !meta.identifiers.length &&
      !req.originalQuery && req.expand !== false && req.rewrite !== false && !req.retry?.length &&
      !tags.length && query.length <= 128;
    if (canRestore && !meta.excluded.size) {
      const subject = namedSubject(meta,select,allowed);
      if (subject) query = meta.query = subject;
    }
    const hints = req.proof && req.question && auto ? questionTerms(meta?.text || req.question, query) : [];
    const asked = canRestore && !meta.current && query !== meta.text && meta.text.length <= 128
      ? purpose(meta.text) : {};
    const byTopic = asked.topic && (asked.topic === reformulate(query) ||
      meta.text === query+' 원문' || meta.text === query+' 원본');
    const intent = byTopic ? asked : auto && !types.length && query.length <= 256 && req.rank !== 'bm25' ? purpose(query) : {};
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
      // 과거 문서나 참조표의 반복 일치만으로 제목 후보 복구가 중단되지 않게 한다.
      const weak = prioritizeOriginal && hits.length && hits.every(secondaryHit);
      const base = query.length <= 256 && (!hits.length || weak) && req.rewrite !== false ? reformulate(query) || query : query;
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
      const enough = (recovering = false) => {
        let n = 0;
        for (const hit of hits) {
          if (prioritizeOriginal && secondaryHit(hit)) continue;
          if ((!recovering && hit.tier > 0) || ++n >= 5) return true;
        }
        return false;
      };
      if (query.length <= 256 && !enough()) {
        for (const q of recoveryQueries(base, req.expand !== false, req.rewrite !== false)) {
          run(q, 2);
          if (enough(true)) break;
        }
      }
    }
    function rankMatches() {
      if (auto && !types.length && req.rank !== 'bm25') prioritize(hits, intent);
      hits.sort((a, b) => a.expanded - b.expanded || b.tier - a.tier || (b.bm || 0) - (a.bm || 0) ||
        b.points - a.points || compare(a.doc.path, b.doc.path));
    }
    rankMatches();
    // 답변형 식별자는 원문 대조가 필수다. 복구 후보를 모을 때에도 색인에서 먼저 교집합을 구한다.
    let recovery = select;
    if (answer && meta.identifiers.length) {
      const ids = meta.identifiers.join(' ');
      recovery = q => select(ids + ' ' + q);
      recovery.estimate = select.estimate;
    }
    const indirect = answer && meta.current && !meta.identifiers.length && !/\.md(?:own)?$/i.test(query) && req.expand !== false
      ? indirectTerms(query, meta.text, dictionaries, true) : null;
    if (prioritizeOriginal) hits = diversify(hits, query, meta?.current);
    const lookup = canRestore && !meta.current && !intent.step;
    if (lookup && (query === meta.text || byTopic)) {
      hits = recoverNames(hits, query, intent, select, allowed);
    }
    if (answer && (hints.length || guard || !hits.length)) {
      hits = recoverAnswers(hits, query, hints, recovery, allowed, guard, indirect, meta.text);
      if (prioritizeOriginal) hits = diversify(hits, query, meta.current);
    }
    // 일반 질문에서 용어집은 원래 근거를 밀어내지 않도록 기존 복구까지 실패한 뒤에만 사용한다.
    if (answer && !meta.current && !hits.length && !meta.identifiers.length && dictionaries.length && req.expand !== false) {
      const extra = indirectTerms(query, meta.text, dictionaries, false);
      if (extra) hits = recoverAnswers([], query, hints, recovery, allowed, guard, extra, meta.text);
    }
    const field = answer && askedField(meta.query, meta.text);
    // 조사로 구분된 대상 이름을 확인한다. 지점을 따로 지정하거나 비교하는 질문은 유지한다.
    const at = answer ? (' '+meta.text).indexOf(' '+meta.query) : -1;
    const explicit = answer && !guard?.hard && !req.originalQuery && !meta.identifiers.length &&
      !types.length && !statuses.length && !tags.length && !req.folder && !history.test(meta.text) &&
      at >= 0 && /^(?:의|에서는|에서|에|은|는)\s/.test(meta.text.slice(at+meta.query.length)) &&
      !/지점|분점|분관|지사|지부|센터별|각각|비교|차이|예외|전체|모든/.test(meta.text);
    if (answer && (meta.current || field || explicit)) {
      const weight = h => adopted(h.doc) ? 2 : obsolete.has(h.doc.fm.status) ? 0 : 1;
      // 같은 상태에서 질문의 주제어가 제목에 함께 있는 문서를 이력보다 우선한다.
      // 한 단어만 겹칠 때는 이미 계산한 근거 순서를 유지한다.
      const scores = new Map();
      for (const hit of hits) {
        const title = normalize(hit.doc.title);
        const overlap = hints.filter(t => t.length > 1 && hasHint(title, t)).length;
        const named = (field || explicit) && subjectTitle(title, meta.query);
        scores.set(hit, meta.current ? weight(hit) * 64 + (named ? 32 : 0) +
          (hit.strong ? 16 : 0) + (overlap >= 2 ? overlap : 0) : Number(named && adopted(hit.doc)));
      }
      hits.sort((a,b) => scores.get(b) - scores.get(a));
    }
    // 문서 종류가 명시된 제목 검색에서 '규칙'은 제목의 일부일 수 있다.
    // 이때 이미 찾은 원본을 간접 연결된 확정 규칙으로 바꾸지 않는다.
    const namedLookup = lookup && intent.topic && (query === meta.text || byTopic) &&
      hits.some(h=>h.doc.fm.type===intent.type && !secondaryHit(h) && h.matchedIn.includes('title'));
    if (answer && !namedLookup && !guard?.hard && !meta.identifiers.length && !hits[0]?.strong &&
        !((field || explicit) && hits.length && adopted(hits[0].doc) && normalize(hits[0].doc.title) === meta.query) &&
        req.expand !== false && req.rewrite !== false && !req.originalQuery &&
        !/[0-9]|\.md(?:own)?\b/.test(query) && query.length <= 256) {
      hits = ruleByTopic(hits, query, meta.text, dictionaries, select, allowed);
    }
    // 제목·근거 복구로 찾은 원본도 먼저 보존한다. 활용형은 최후의 보충 검색이다.
    if (auto && req.rewrite !== false && query.length <= 256 && hits.length <= 12) {
      const forms = nominalForms(query);
      const supplement = forms.length && hits.length && prioritizeOriginal && !guard &&
        !meta?.identifiers.length && !meta?.current && !req.originalQuery && !req.retry?.length &&
        scatteredNominal(hits, query);
      if (forms.length && (!hits.length || supplement)) {
        const original = hits;
        hits = [];
        for (const form of forms) run(form, 1);
        if (supplement) hits = hits.filter(h => h.tier >= 1 && !obsolete.has(h.doc.fm.status) &&
          h.terms.every(t => normalize(h.doc.title).includes(t)));
        rankMatches();
        if (hits.length && guard?.hard) hits = recoverAnswers(hits, query, hints, recovery, allowed, guard, indirect, meta.text);
        if (prioritizeOriginal) hits = diversify(hits, query, meta?.current);
        hits.push(...original);
      }
    }
    const primary = lookup && (query === meta.text || byTopic) && !field && !explicit &&
      primaryDocument(hits, intent, query, meta.text);
    if (primary && primary !== hits[0]) hits = [primary, ...hits.filter(h => h !== primary)];
    const entry = !primary && lookup && query===meta.text && !field && !explicit &&
      documentEntry(hits,intent,query);
    if (entry && entry!==hits[0]) hits=[entry,...hits.filter(h=>h!==entry)];
    const trial = lookup && !primary && !entry && namedTrial(hits, meta.text);
    if (trial) hits = trial.hits;
    const grouped = answer && !guard?.hard && !statuses.length && !history.test(meta.text+' '+query) &&
      !meta.identifiers.length && req.rewrite !== false && hits.some(h=>ruleType(h.doc.fm.type)) &&
      groupRules(hits, select.decisions?.(req.audience,asOf) || decisionIndex(corpus(),req.audience,asOf), allowed, meta.query, field);
    if (grouped) hits = grouped.unique;
    // 적용 대상이 다르거나 아직 시행되지 않은 결정은 근거와 충돌 검사에서 함께 제외한다.
    // 이력 조회에는 원문을 남기고, 대상이 불명확하면 다른 값을 확정하지 않는다.
    const inactive = [];
    let ambiguous = false;
    if (answer && !history.test(meta.text+' '+query) && (!statuses.length || statuses.includes('확정'))) {
      hits = hits.filter(hit=>{
        const scope = applicability(hit.doc,req.audience,asOf);
        if (!scope) return true;
        hit.applicability = scope;
        if (scope.state === 'applies') return true;
        if (scope.state === 'invalid' || scope.state === 'needsAudience') ambiguous = true;
        inactive.push(hit);
        return false;
      });
    }
    if (answer && !primary && !entry && !trial && !history.test(meta.text+' '+query) &&
        (!statuses.length || statuses.every(status => status === '확정')))
      hits = prioritizeRuleSubjects(hits, meta);
    const review = answer && !guard?.hard && req.rewrite !== false && !history.test(meta.text) &&
      reviewQuestion(hits, meta, field, hints, info.partial || grouped?.uncertain || ambiguous);
    if (review) hits = review.hits;
    if (inactive.length) hits = hits.concat(inactive);
    if (grouped) hits = hits.concat(grouped.copies, grouped.replaced);
    // 근거가 한 문서로 좁혀진 현행 규칙은 첫 쪽만 짧게 보낸다.
    // 명시적인 쪽 크기와 판 번호를 존중하고, 대안은 다음 쪽에 그대로 둔다.
    const focused = (meta?.current || hits[0]?.fromTopic) && !offset && hits[0]?.strong && !hits.slice(1).some(h =>
      h.strong || h.fieldProof || h.ruleSubject || h.samePolicy ||
      (adopted(h.doc) && normalize(h.doc.title) === normalize(hits[0].doc.title))) &&
      !req.revision && req.focused && !info.partial;
    const budget = answer && req.focused && !req.revision && !offset && !info.partial &&
      !guard?.hard && !history.test(query + ' ' + meta.text);
    let count = focused ? 1 : budget ? Math.min(3, limit) : limit;
    if (budget && trial) count = Math.min(count, trial.count);
    // 짧은 증상만 주어졌을 때는 유일한 이슈의 제목과 근거를 함께 보여 준다.
    // 다른 종류의 기록은 다음 쪽에 남기고, 이슈가 여럿이면 첫 쪽을 줄이지 않는다.
    const symptom = primary && intent.type === 'issue' && !intent.topic &&
      query === meta.text && /^[가-힣]+(?: [가-힣]+){1,4}$/.test(query);
    if (budget && primary && (symptom || (intent.topic && / (?:원문|원본)$/.test(meta.text))) &&
        !hits.slice(1).some(h => h.doc.fm.type === intent.type && !secondaryHit(h)))
      count = Math.min(count, 1);
    // 같은 이름의 확정 규칙은 함께 대조한다. 종료된 규칙과 별도 지점은 다음 쪽에 남긴다.
    if (budget && explicit && count>1 && hits.length && adopted(hits[0].doc) &&
        normalize(hits[0].doc.title) === meta.query) {
      const separate = ({doc}) => {
        if (obsolete.has(doc.fm.status)) return true;
        const title = normalize(doc.title);
        return title.startsWith(meta.query+' ') && /(?:지점|분점|분관|지사|지부)$/.test(title);
      };
      const first = hits.slice(0,count);
      const other = first.findIndex(separate);
      if (other>0 && first.slice(other).every(h => separate(h) || (!h.fieldProof &&
          !prepare(h.doc).some(group => group.some(v => v.includes(meta.query)))))) count = other;
    }
    const page = hits.slice(offset, offset + count);
    const result = { ...info, ...(tried.length > 1 ? { retries: tried.slice(1) } : {}),
      ...(page.some(h=>h.doc.redacted) && {redacted:true}),
      total: hits.length, nextOffset: hits.length > offset + count ? offset + count : null,
      hits: page.map(({ doc, matchedIn, terms, q, task }) => ({
        path: doc.path, title: doc.title, type: doc.fm.type || null, status: doc.fm.status || null, matchedIn,
        ...(q !== query ? { matchedQuery: q } : {}), ...(task ? { line: task.line, snippet: task.snippet, evidence: task } : excerpt(doc, terms, matchedIn, auto)),
      })),
      ...(query && related && page.length ? { related: (page.slice(0, 3).some(h => h.doc.refs?.length) ? follow(corpus(), hits, page, related) : []) } : {}) };
    if (req.proof) {
      if (answer) {
        Object.assign(result, answerSources(page, result.hits, hints, guard?.hard ? guard : null, query, meta.text, lookup));
        if (grouped) presentRuleSources(page,result);
        for (const [i,hit] of page.entries()) {
          const scope = (hit.copyOf || hit).applicability;
          if (scope) (result.applicability ||= {})[i+1] = scope;
        }
        if (result.applicability) {
          const applies = ([n]) => !result.applicability[n] || result.applicability[n].state === 'applies';
          result.sources = result.sources.filter(applies);
          if (result.context) result.context = result.context.filter(applies);
        }
        if (meta.current && !statuses.length) {
          const active = ([i]) => meta.usable(page[i - 1].doc.fm.status);
          result.sources = result.sources.filter(active);
          if (result.context && !result.context.every(active)) delete result.context;
          if (!result.sources.length && !guard?.hard && req.expand !== false) {
            const linked = linkedDecisions(page, select, allowed);
            if (linked.length) result.linkedDecisions = linked;
          }
        }
        const matches = h => h.fieldProof || normalize(h.doc.title) === meta.query;
        const named = field && page.length && matches(page[0])
          ? new Set(page.flatMap((h,i) => matches(h) ? [i + 1] : [])) : null;
        // 모든 대상에서 같은 절을 직접 찾았을 때만 속성 이름에서 그 절을 뺀다.
        const section = page[0]?.sectionName;
        const matching = section && named && [...named].every(n => page[n-1].sectionName === section);
        const scopedField = matching && ['에서 ', '의 '].map(s => section+s).find(s => field.startsWith(s));
        const attribute = scopedField ? field.slice(scopedField.length) : field;
        const conflict = (!review?.verification || review.unstructured) &&
          competingRules(page, result.sources, attribute, named);
        if (conflict) result.conflict = conflict;
        const warning = evidenceWarning(result, attribute, named) ||
          (section && page.filter(h=>h.sectionName === section).every(h=>h.missingInSection) && 'weak');
        if (warning) result.warning = warning;
        if (review?.verification) policyEvidence(review, page, result);
        if (ambiguous && !result.conflict && !result.partial) result.warning = 'incomplete';
        if ((grouped?.uncertain || result.redacted) && !result.warning) result.warning = 'incomplete';
        if (result.redacted && result.verification?.state === 'consistent') result.verification.state = 'incomplete';
        if (budget) {
          budgetEvidence(result, page, hints, query, meta.text, named);
          focusEvidence(result, page, meta, field, named);
          confirmField(result, hits, meta, field, named);
          // 원문 확인 전에 마지막 행을 제공해 범위 밖으로 묶음 전체가 실패하는 일을 줄인다.
          if (!result.direct && !result.disputed && query!==meta.text &&
              page.some(h=>h.doc.fm.status || h.doc.fm.type))
            result.ends = page.map(h=>h.doc.text.split('\n').length);
          // 지점 후보를 다음 쪽으로 미룬 뒤 본문만으로 대상 이름을 알 수 없으면 제목을 남긴다.
          if (explicit && page.length === 1 && result.nextOffset && !result.deferred &&
              !result.subjects && normalize(page[0].doc.title) === meta.query &&
              result.sources.length && !result.sources.some(r=>normalize(r[2]).includes(meta.query)))
            result.subjects = {1:page[0].doc.title};
          if (entry && !result.warning && !result.conflict) result.entry = 1;
          if (primary && page[0] === primary && !result.conflict) result.primary = 1;
          const measurement = measurementTags(result, page, query, meta.text);
          if (measurement) result.measurement = measurement;
          if (lookup && (query === meta.text || byTopic) && (page.length > 1 || symptom))
            result.titles = result.hits.map(h => brief(h).title);
        }
        // 서로 다른 시험의 값이나 비목표를 대조할 때 출처의 대상을 경로만으로 추측하지 않게 한다.
        if (req.focused && !offset && !result.titles && !result.deferred &&
            (guard?.category || measurementScope(meta.text) || changeDirection(meta.text) ||
              /교차 (?:비교|시험)|순차 비교|통합 검사/.test(meta.text))) {
          for (const [n] of result.sources) (result.subjects ||= {})[n] ??= brief(result.hits[n-1]).title;
        }
      }
      else result.sources = sources(page, result.hits, hints);
      if (answer && !offset && !req.revision && !guard?.hard && !meta.identifiers.length && !result.direct &&
          req.rewrite !== false && !history.test(query + ' ' + meta.text)) {
        const coverage = ruleCoverage(hits, result);
        if (coverage) result.coverage = coverage;
      }
    }
    if (focused && result.sources.some(r => r[0] === 1 && !r[3])) result.status = page[0].doc.fm.status;
    if (req.compact) {
      result.hits = result.hits.map(brief);
      result.compact = true;
    }
    return result;
  }

  return { search, version, indexDocument, candidates, estimate, reviewRows, needsReview, documentIntent, prune, reuse, list,
    rules:{ adopted, ruleType, subject, area, policyId, ruleKey, decisionIndex, applicability, validAudience, validDay } };
}
