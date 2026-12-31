import {digest, mapFiles, readDocument, scanDocuments} from './documents.mjs';
import {auditRules, ruleRecord} from './decision-review.mjs';

import { inspectShare } from './share-check.mjs';
export { sharedOutput } from './share-check.mjs';

// 본문 전체를 보관하지 않고 지문, 제목, 연결만 모은다. 진단은 쓰기나 자동 병합을 하지 않는다.
export async function auditDocuments(cfg,scope,limit=50) {
  const {files,skipped}=await scanDocuments(cfg,{scope});
  const paths=new Set(files.map(f=>f.path));
  const rows=await mapFiles(files,async file=>{
    try {
      const doc=await readDocument(file);
      const meta=doc.fm;
      const record=ruleRecord(doc);
      const share=doc.path.startsWith('shared/') ? inspectShare(doc.text,limit).report : null;
      const body=!record.hash && doc.text.replace(/^---\n[\s\S]*?\n---\s*/, '').trim();
      return {...record,type:meta.type,status:meta.status,share,
        hash:record.hash || (body?digest(body):null),refs:doc.refs,
        origin:typeof meta.origin==='string' && !!meta.origin};
    } catch { skipped.push(file.path); return null; }
  });
  const byPath=new Map(rows.filter(Boolean).map(r=>[r.path,r]));
  const seen=new Map(), counts={}, findings=[];
  function flag(kind,path,target) {
    counts[kind]=(counts[kind]||0)+1;
    if (findings.length<limit) findings.push({kind,path,...(target?{target}:{})});
  }
  let flagged=0;
  for (const {path,share} of byPath.values()) {
    if (!share?.count) continue;
    flagged++;
    counts.shareRisk=(counts.shareRisk||0)+share.count;
    for (const {kind,line} of share.findings) {
      if (findings.length===limit) break;
      findings.push({kind:'shareRisk',reason:kind,path,line});
    }
  }
  const next=auditRules([...byPath.values()],flag);
  for (const r of byPath.values()) {
    if (r.hash && seen.has(r.hash)) flag('duplicate',r.path,seen.get(r.hash));
    else if (r.hash) seen.set(r.hash,r.path);
    if (r.origin) flag('externalOrigin',r.path);
    const rule=['decision','design','convention'].includes(r.type);
    let successor=next.has(r.path);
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
    ...(scope==='shared' ? {shareCheck:{flagged,state:skipped.length?'incomplete':flagged?'review':'noFindings'}} : {}),
    truncated:Object.values(counts).reduce((a,b)=>a+b,0)>findings.length};
}
