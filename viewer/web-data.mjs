import { resolveTarget } from '../lib/links.mjs';

export function extractLinks(text, rel, index, wsRef, watch) {
  const body = text
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/^\s*```[\s\S]*?^\s*```/gm, '');
  const links = [];
  const exts = [];
  const linkMap = {};
  const add = (raw, kind) => {
    watch?.(raw);
    const ws = wsRef(raw);
    if (ws && !ws.self) { if (ws.known) exts.push({ name: ws.name, target: ws.name + ':' + ws.rel, kind }); return; }
    const target = resolveTarget(index, ws ? ws.rel : raw, rel, kind);
    if (!target) return;
    linkMap[raw] = target;
    if (target !== rel) links.push({ to: target, kind });
  };
  for (const m of body.matchAll(/\[[^\]]*\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g)) add(m[1], 'link');
  for (const m of body.matchAll(/`([^`\n]+)`/g)) add(m[1], 'code');
  return { links, exts, linkMap };
}

// 전송용 복사본에만 적용한다. 오프라인 파일과 변경 비교 기준은 본문을 유지한다.
// 문서 순번 * 3 + 연결 종류. 경로가 긴 문서도 선마다 경로를 다시 싣지 않는다.
export const kinds = ['link', 'code', 'prop'];
export function webData(data, generation) {
  const ids = new Map(data.docs.map((d, i) => [d.path, i]));
  const docs = data.docs.map(d => {
    const { path, title, mtime, hash, folder, fm, context } = d;
    const summary = { path, title, mtime, hash, folder, fm: { ...fm }, arcs: [] };
    if (Object.keys(d.linkMap).length) summary.linkMap = d.linkMap;
    if (d.text.includes('siloroot:')) summary.hasDirectives = true;
    if (context && (context.review !== 'unverified' || context.required.length ||
        context.dependentOn.length || context.unresolved.length || context.changed.length)) summary.context = context;
    if (fm.type === 'feedback' || fm.type === 'rule' || path === data.objects.me?.comment?.doc) {
      Object.assign(summary, { text: d.text, related: d.related, linkMap: d.linkMap });
    } else delete summary.fm.related;
    return summary;
  });
  for (const e of data.edges) docs[ids.get(e.from)].arcs.push(ids.get(e.to) * kinds.length + kinds.indexOf(e.kind));
  return { ...data, docs, edges: [], edgeCount: data.edges.length, kinds, generation,
    objects: { ...data.objects, typed: undefined } };
}
