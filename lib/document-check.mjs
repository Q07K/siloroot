// 뷰어와 명령줄의 같은 문서 검사. 외부 작업 공간의 원문은 열지 않는다.
import { folderRules, placesOf, localPlace } from './layout.mjs';
import { VOCAB } from './vocab.mjs';
import { linkTokens, makeIndex, resolveTarget } from './links.mjs';
import { readUser, WS_REF } from './user.mjs';

export const tagsOf = d => {
  const t = d.fm?.tags;
  return t ? (Array.isArray(t) ? t : String(t).split(',')).map(s => String(s).trim()).filter(Boolean) : [];
};

export function workspaceRefs(cfg, user = readUser()) {
  const same = s => process.platform === 'win32' ? s.toLowerCase() : s;
  const root = same((cfg.root || cfg.docsRoot).replaceAll('\\', '/'));
  const self = cfg.mode === 'home' ? 'home' : user.projects.find(p => same(p.path) === root)?.name;
  return raw => {
    const m = cfg.schema >= 3 && String(raw).trim().match(WS_REF);
    if (!m) return null;
    return { name: m[1], rel: m[2], self: m[1] === self,
      known: m[1] === 'home' || user.projects.some(p => p.name === m[1]) };
  };
}

export function checkDocuments(cfg, docs, { index = makeIndex(docs.map(d => d.path)),
    wsRef = workspaceRefs(cfg), scope = 'workspace' } = {}) {
  const rules = folderRules(cfg);
  const study = localPlace(placesOf(cfg).study) || 'study';
  const issues = [], related = new Map();
  for (const d of docs) {
    const { fm, path } = d;
    const warn = msg => issues.push({ doc: path, msg });
    const req = !/(^|\/)README\.md$/i.test(path) && rules.find(x => path.startsWith(x.prefix));
    const t = String(fm.type || '');
    if (!t) warn(req ? 'type: ' + req.types.join(' 또는 ') + ' 속성이 없음' : 'type 속성이 없음 (metadata-guide.md 3절에서 폴더 규칙을 찾는다)');
    else if (typeof fm.type !== 'string' || !Object.hasOwn(VOCAB, t)) warn('정하지 않은 type "' + t + '" (쓸 수 있는 값: ' + Object.keys(VOCAB).join(', ') + ')');
    else {
      if (!fm.status) warn('status 속성이 없음');
      else if (!VOCAB[t].includes(fm.status)) warn('status "' + fm.status + '"는 ' + t + '에 없는 값 (쓸 수 있는 값: ' + VOCAB[t].join(', ') + ')');
      if (req && !req.types.includes(t)) warn('이 폴더의 type은 ' + req.types.join(' 또는 ') + '여야 함');
    }
    if (fm.created !== undefined && (typeof fm.created !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(fm.created) ||
        !Number.isFinite(Date.parse(fm.created)) || new Date(fm.created).toISOString().slice(0, 10) !== fm.created)) {
      warn('created는 YYYY-MM-DD 형식이어야 함');
    }
    if (t === 'study' && !tagsOf(d).length) warn('tags에 분야가 없음 (' + study + '/README.md "노트 쓰는 법")');

    const edges = [], hidden = new Set();
    related.set(path, edges);
    const shared = cfg.schema >= 3 && cfg.mode !== 'home' && path.startsWith('shared/');
    function check(raw, kind) {
      const prop = kind === 'prop', ws = wsRef(raw);
      if (ws && !ws.self) {
        if (prop && !ws.known) warn('related의 "' + raw + '": 작업 공간 "' + ws.name + '"를 user.json에서 찾지 못함');
        if (prop && ws.known) edges.push({ name: ws.name, target: raw });
        if (shared && ws.known) hidden.add(raw);
        return;
      }
      const input = ws ? ws.rel : raw;
      // 영역 한정 조회는 영역 밖 최상위 안내 문서의 존재 여부를 검사하지 않는다.
      if (scope !== 'workspace' && /^(metadata-guide|CLAUDE|README)\.md$/i.test(input)) return;
      const target = resolveTarget(index, input, path, prop ? 'code' : kind);
      if (shared && (target?.startsWith('private/') || (kind !== 'code' && /^(?:\.{0,2}\/)*private\//.test(input)))) {
        hidden.add(target || input);
        if (!target) return;
      }
      if (prop) {
        if (target) edges.push({ to: target });
        else warn('related의 "' + raw + '" 문서를 찾지 못함');
      } else if (!target && kind === 'link' && !/^(?:[a-z][a-z0-9+.-]*:|#)/i.test(raw) && /\.(?:md|markdown)(?:#.*)?$/i.test(raw)) {
        warn('본문 링크 "' + raw + '" 문서를 찾지 못함');
      }
    }
    for (const raw of [fm.related || []].flat()) check(raw, 'prop');
    let codeEnd = -1;
    for (const { raw, kind, start, end } of linkTokens(d.text)) {
      if (kind === 'code') codeEnd = end;
      else if (start < codeEnd) continue;
      check(raw, kind);
    }
    for (const target of hidden) warn('공유 문서가 팀원이 볼 수 없는 ' + (scope === 'workspace' ? target : '다른 영역') + '을 가리킴');
  }
  return { issues, related };
}
