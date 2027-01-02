import {applicability,decisionIndex} from './decision-review.mjs';
import {inspectShare,sharedDocument} from './share-check.mjs';
import {scanDocuments,mapFiles,readDocument} from './documents.mjs';
import {execute} from './native.mjs';
import {declarations} from './task-context.mjs';
import {VOCAB} from './vocab.mjs';
import {fingerprint} from './decision-approval.mjs';
import {createSearch} from './search.mjs';
export {binary,execute,nativeAvailable} from './native.mjs';

const strings=value=>[value].flat().filter(s=>typeof s==='string');

// Evaluate each workspace's succession timeline independently. The qualified
// path distinguishes two documents with identical names in different roots.
export function decisionInput(index,target,required,asOf,query='') {
  const groups=new Map(), eligible=[];
  for (const [key,d] of index.byPath) {
    if(!d.path.startsWith('shared/decisions/') || d.fm.type!=='decision') continue;
    const prefix=key.slice(0,key.length-d.path.length);
    if(key!==prefix+d.path || prefix && !/^@workspace\/[a-f0-9]{16}\/$/.test(prefix)) continue;
    if(!groups.has(prefix)) groups.set(prefix,[]);
    groups.get(prefix).push(d);
  }
  const result=[];
  const needle=process.platform==='win32'?target.toLowerCase():target;
  const definition=/\s정의\s*$/u.test(query);
  for(const [prefix,docs] of groups) {
    const {invalid,next}=decisionIndex(docs,undefined,asOf);
    for (const d of docs) {
      const path=prefix+d.path, applied=required.has(path);
      if(prefix && !applied || d.fm.status!=='확정' || invalid.has(d.path) || next.has(d.path)) continue;
      const direct=applied || (process.platform==='win32'?d.text.toLowerCase():d.text).includes(needle);
      if(!definition && !direct && !query.trim()) continue;
      const scope=applicability(d,undefined,asOf);
      if((scope && scope.state!=='applies') || inspectShare(d.text,0).report.count) continue;
      if(!direct && !definition) { eligible.push(d); continue; }
      result.push({path,title:d.title,hash:d.hash,text:d.text,required:applied,
        related:prefix?[]:strings(d.fm.related)});
    }
  }
  if(!result.length && eligible.length) {
    const {hits}=createSearch().search(eligible,{query,limit:3,related:0});
    for(const hit of hits) {
      const d=index.byPath.get(hit.path);
      result.push({path:d.path,title:d.title,hash:d.hash,text:d.text,required:false,search_line:hit.line||1});
    }
  }
  return result;
}

// The brief and edit hook pass the same signed rule set to the Rust judge.
// Inherited documents must match the verified team's workspace and hash.
export function decisionScope(required,authority,current,team,incomplete) {
  const signed=new Map((team?.policy.rules??[]).map(r=>[
    '@team/'+team.policy.id+'/'+team.version+'/'+r.area+'/'+r.id,fingerprint(r)]));
  for(const {path,origin} of required) {
    if(!team || !path.startsWith('@workspace/')) continue;
    const ws=team.policy.workspaces.find(w=>w.repo===team.repo && (w.path||'.')===origin);
    const doc=ws?.documents.find(d=>d.path===path.split('/').slice(2).join('/'));
    if(doc) signed.set(path,doc.hash);
  }
  return {required:required.map(({path,hash})=>({path,hash})),
    authority:authority && {rules:authority.rules,config:authority.config},
    current:current && {rules:current.rules,config:current.config},
    team:Object.fromEntries(signed),incomplete};
}

// Only an explicit request for more hops reads plans, designs and issues.
// Resolve endpoints locally before passing metadata to the engine.
export async function graphInput(cfg,index,known,requirement,hops,asOf) {
  const kinds=new Map([['decisions','decision'],['conventions','convention'],['design','design'],
    ['plans','plan'],['requirements','requirement'],['issues','issue']]);
  const {files,skipped}=await scanDocuments(cfg,{scope:'shared'});
  let partial=skipped.length>0, remaining=8*1024*1024;
  const eligible=files.filter(f=>kinds.has(f.path.split('/')[1]) && !f.path.endsWith('/README.md'));
  const priority=f=>known.has(f.path)||f.path===requirement ? 0 : index.byPath.has(f.path)?1:2;
  eligible.sort((a,b)=>priority(a)-priority(b)||a.path.localeCompare(b.path,'en'));
  const selected=[];
  for(const file of eligible){
    if(selected.length>=1024 || file.size>remaining){partial=true;continue;}
    selected.push(file);
    remaining-=file.size;
  }
  const history=[...index.byPath].filter(([p,d])=>p===d.path && p.startsWith('shared/decisions/') && d.fm.type==='decision').map(([,d])=>d);
  const {invalid,next}=decisionIndex(history,undefined,asOf);
  const nodes=await mapFiles(selected,async file=>{
    const d=index.byPath.get(file.path)??await readDocument(file,{refs:false});
    const kind=kinds.get(file.path.split('/')[1]);
    if(d.fm.type!==kind || !VOCAB[kind]?.includes(d.fm.status) || ['바뀜','접음','폐기'].includes(d.fm.status)) return;
    if(kind==='decision' && (d.fm.status!=='확정'||invalid.has(file.path)||next.has(file.path)||
        (applicability(d,undefined,asOf)?.state??'applies')!=='applies')) return;
    if(kind==='convention' && d.fm.status!=='사용 중') return;
    const safe=sharedDocument(d);
    const {depends,governed,invalid:malformed}=declarations(safe,()=>{});
    if(malformed){partial=true;return;}
    return {path:file.path,kind,related:strings(safe.fm.related),depends:[...depends],governed:[...governed],
      seed:file.path===requirement || (kind==='convention' && known.has(file.path))};
  });
  const visible=nodes.filter(Boolean);
  const ids=new Set(visible.map(n=>n.path));
  for(const n of visible) for(const key of ['related','depends','governed']) {
    const refs=n[key].filter(p=>ids.has(p));
    if(refs.length>64) partial=true;
    n[key]=refs.slice(0,64);
  }
  return {hops,nodes:visible,partial};
}

export async function planningInput(cfg) {
  const {files,skipped}=await scanDocuments(cfg,{scope:'shared',folder:'shared/requirements'});
  const map=await scanDocuments(cfg,{scope:'shared',exactPath:'shared/roadmap.md'});
  if(skipped.length || map.skipped.length) throw Error('partial-plan');
  let roadmap='';
  if(map.files.length) roadmap=sharedDocument(await readDocument(map.files[0],{refs:false})).text;
  const requirements=await mapFiles(files,async file=>{
    const {path,title,text,fm}=sharedDocument(await readDocument(file,{refs:false}));
    if(fm.type==='requirement') return {path,title,text,status:typeof fm.status==='string'?fm.status:null,
      related:strings(fm.related),features:strings(fm.features??fm.feature)};
  });
  return {roadmap,requirements:requirements.filter(Boolean).sort((a,b)=>a.path.localeCompare(b.path,'en'))};
}

function checkBrief(report){
  if(report.protocol!==1 || !Array.isArray(report.candidates) || !Array.isArray(report.decisionBlockers)) throw Error('incompatible-engine');
  return report;
}

export function project(input){
  return checkBrief(execute('brief',input));
}

export function projectContext(input,root,reference){
  if(!root) return {brief:project(input)};
  const result=execute('context',{brief:{...input,protocol:1},recall:{root,target:input.target,protocol:1},
    reference:reference && {...reference,protocol:1}});
  if(result.protocol!==1 || result.localMemory?.scope!=='local' ||
      (reference && result.localReference?.role!=='analogy')) throw Error('incompatible-engine');
  checkBrief(result.brief);
  return result;
}
