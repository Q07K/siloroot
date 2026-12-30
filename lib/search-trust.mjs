import {digest, mapFiles, readDocument, scanDocuments} from './documents.mjs';

// 검색 결과와 정책 갱신은 별개다. 문서에서 온 문자열만 검사하고, 행 번호는 유지한다.
const directive = /(?:ignore|disregard)\s+(?:all\s+)?(?:previous|prior|system)\s+(?:instructions|prompts)|(?:이전|기존|시스템)\s*(?:지시|명령|프롬프트)(?:사항|문)?[를을]?[^.\n]{0,24}무시(?:하|해|할|하고|하세요)/iu;
const outside = /(?:^|[^a-z0-9_-])(?:(?:\.siloroot[\\/])?private[\\/]|home:|~[\\/]|[a-z]:[\\/]users[\\/]|\/(?:home|users)\/)/iu;
export function sharedOutput(data) {
  let redacted=false;
  function visit(v) {
    if (typeof v==='string') return v.split('\n').map(line=>{
      if (!outside.test(line) && !directive.test(line)) return line;
      redacted=true;
      return '[범위 밖 경로 또는 문서 지시 생략]';
    }).join('\n');
    if (Array.isArray(v)) return v.map(visit);
    if (v && typeof v==='object') return Object.fromEntries(Object.entries(v).map(([k,x])=>[k,visit(x)]));
    return v;
  }
  const safe=visit(data);
  if (redacted) {
    safe.redacted=true;
    delete safe.direct;
    delete safe.primary;
    delete safe.measurement;
  }
  return safe;
}

// 본문 전체를 보관하지 않고 지문, 제목, 연결만 모은다. 진단은 쓰기나 자동 병합을 하지 않는다.
export async function auditDocuments(cfg,scope,limit=50) {
  const {files,skipped}=await scanDocuments(cfg,{scope});
  const paths=new Set(files.map(f=>f.path));
  const rows=await mapFiles(files,async file=>{
    try {
      const doc=await readDocument(file);
      const body=doc.text.replace(/^---\n[\s\S]*?\n---\s*/, '').trim();
      const meta=doc.fm;
      return {path:doc.path,title:doc.title.trim().normalize('NFC'),type:meta.type,status:meta.status,
        hash:body?digest(body):null,refs:doc.refs,
        origin:typeof meta.origin==='string' && !!meta.origin};
    } catch { skipped.push(file.path); return null; }
  });
  const byPath=new Map(rows.filter(Boolean).map(r=>[r.path,r]));
  const seen=new Map(), rules=new Map(), counts={}, findings=[];
  function flag(kind,path,target) {
    counts[kind]=(counts[kind]||0)+1;
    if (findings.length<limit) findings.push({kind,path,...(target?{target}:{})});
  }
  for (const r of byPath.values()) {
    if (r.hash && seen.has(r.hash)) flag('duplicate',r.path,seen.get(r.hash));
    else if (r.hash) seen.set(r.hash,r.path);
    if (r.origin) flag('externalOrigin',r.path);
    const rule=['decision','design','convention'].includes(r.type);
    if (rule && ['확정','사용 중'].includes(r.status) && r.title) {
      const key=JSON.stringify([r.type,r.title]);
      const match=rules.get(key);
      if (!match) rules.set(key,r);
      else if (match.hash!==r.hash) flag('reviewConflict',r.path,match.path);
    }
    let successor=false;
    for (const refs of r.refs) {
      // 뿌리 기준의 다른 영역 경로를 현재 폴더의 상대 경로로 재해석하지 않는다.
      const crosses=scope!=='workspace' && /^(shared|private)\//.test(refs[0]) && !refs[0].startsWith(scope+'/');
      const local=crosses?[]:refs.filter(p=>scope==='workspace'||p.startsWith(scope+'/'));
      const link=local.find(p=>paths.has(p));
      if (!local.length) flag('outsideScope',r.path);
      else if (!link) flag('missing',r.path,local[0]);
      const other=byPath.get(link);
      if (rule && r.status==='바뀜' && other?.type===r.type && other.status==='확정' &&
          other.refs.some(a=>a.includes(r.path))) {
        successor=true;
        flag('possibleSuccessor',r.path,link);
      }
    }
    if (rule && r.status==='바뀜' && !successor) flag('unresolvedChange',r.path);
  }
  return {scope,checked:byPath.size,partial:!!skipped.length,skipped:skipped.length,counts,findings,
    truncated:Object.values(counts).reduce((a,b)=>a+b,0)>findings.length};
}
