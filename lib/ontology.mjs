// Markdown remains authoritative. This local, reversible projection has no
// signing capability. Only the existing workBrief judge can verify a policy.
import fs from 'node:fs';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {digest,scanDocuments,readDocument,mapFiles} from './documents.mjs';
import {makeIndex,resolveTarget,linkTokens} from './links.mjs';
import {declarations} from './task-context.mjs';
import {VOCAB} from './vocab.mjs';
import {sourcePath} from './guard-checks.mjs';
import {inspectShare} from './share-check.mjs';
import {execute} from './native.mjs';
import {createSearch} from './search.mjs';
import {applicability,decisionIndex} from './decision-review.mjs';

const stat=p=>fs.lstatSync(p,{throwIfNoEntry:false});
const hash=o=>digest(JSON.stringify(o));
const scopes=['shared','private'];
function location(cfg,scope,create=false){
  if(cfg?.mode!=='project'||cfg.layout!=='wrapped'||cfg.schema!==4||!scopes.includes(scope))
    throw Error('schema-4-project-required');
  const dir=path.join(cfg.stateDir,'ontology-v1');
  for(const folder of [cfg.docsRoot,cfg.stateDir,dir]){
    if(create && folder!==cfg.docsRoot) fs.mkdirSync(folder,{recursive:true,mode:0o700});
    const s=stat(folder);
    if(s && !s.isDirectory())throw Error('unsafe-ontology-directory');
  }
  return path.join(dir,scope+'.json');
}
function read(cfg,scope) {
  const file=location(cfg,scope),s=stat(file);
  if(!s)return {};
  if(!s.isFile()||s.nlink!==1||s.size>64*1024*1024)throw Error('unsafe-ontology');
  const raw=fs.readFileSync(file,'utf8');
  const data=JSON.parse(raw);
  if(data.version!==1||data.scope!==scope||!Object.hasOwn(data,'current'))throw Error('invalid-ontology');
  for(const snapshot of [data.current,data.previous]){
    if(snapshot && (!Array.isArray(snapshot.nodes)||snapshot.revision!==hash(snapshot.nodes)||
        snapshot.nodes.some(d=>!d.path.startsWith(scope+'/'))))throw Error('invalid-ontology');
  }
  return {...data,etag:digest(raw)};
}
export function migrated(cfg){
  return cfg?.mode==='project' && cfg.schema===4 && cfg.layout==='wrapped' && !!read(cfg,'shared').current;
}
// No partial files. A concurrent migration must re-plan against the new head.
function commit(cfg,scope,old,current,previous){
  const file=location(cfg,scope,true), lock=file+'.lock', temp=file+'.'+randomUUID();
  const bytes=JSON.stringify({version:1,scope,current,previous});
  if(Buffer.byteLength(bytes)>64*1024*1024)throw Error('snapshot-limit');
  const fd=fs.openSync(lock,'wx',0o600);
  try {
    if(read(cfg,scope).etag!==old.etag)throw Error('concurrent-migration');
    fs.writeFileSync(temp,bytes,{flag:'wx',mode:0o600});
    fs.renameSync(temp,file);
  } finally {
    fs.closeSync(fd);
    fs.rmSync(temp,{force:true});
    fs.unlinkSync(lock);
  }
}
const values=v=>[v].flat().filter(x=>typeof x==='string');
function normalize(d,index,shared){
  const fm=d.fm, kind=typeof fm.type==='string'&&Object.hasOwn(VOCAB,fm.type)?fm.type:'document';
  const status=VOCAB[kind]?.includes(fm.status)?fm.status:null;
  const date=typeof fm.created==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(fm.created)?fm.created:null;
  const edges=[],seen=new Set();
  let invalid=!status;
  const add=(relation,target,line=null)=>{
    const key=JSON.stringify([relation,target]);
    if(!seen.has(key)){edges.push({relation,target,line});seen.add(key);}
  };
  const safe=p=>sourcePath(p)&&!p.split('/').some(s=>s.startsWith('.'))&&
    (!shared||!/^private\//i.test(p));
  function reference(relation,raw,mode='code',line=null) {
    const p=resolveTarget(index,raw,d.path,mode,{byName:false});
    if(p && p!==d.path && safe(p)) add(relation,p,line);
    else if(relation!=='references') invalid=true;
  }
  const meta=declarations(d,()=>{});
  invalid||=meta.invalid;
  for(const key of ['related','supersedes'])for(const p of values(fm[key]))reference(key,p);
  for(const p of meta.depends)reference('depends',p);
  for(const p of meta.governed)reference('governed-by',p);
  // These are discovery edges only. Action and type conditions are evaluated by task-context.
  for(const a of meta.applies)if(a.path && safe(a.path.replace(/\/$/,'')))add('applies-to',a.path);
  let line=1,offset=0;
  for(const token of linkTokens(d.text)){
    for(;offset<token.start;offset++)if(d.text[offset]==='\n')line++;
    const p=token.raw.replace(/^\.\//,'');
    if(/\.(md|markdown)(#.*)?$/i.test(p))reference('references',p,token.kind,line);
    else if(token.kind==='code' && /^[\p{L}\d_./-]+\.[\w-]{1,16}$/u.test(p) && safe(p) &&
      !/^(shared|private)\//i.test(p)) add('mentions-code',p,line);
  }
  return {path:d.path,kind,status,date,hash:d.hash,text:d.text,edges,invalid};
}
async function build(cfg,scope,cache){
  const {files,skipped}=await scanDocuments(cfg,{scope});
  if(skipped.length)throw Error('incomplete-scan');
  if(files.reduce((n,f)=>n+f.size,0)>64*1024*1024)throw Error('input-limit');
  files.sort((a,b)=>a.path<b.path?-1:a.path>b.path?1:0);
  const docs=await mapFiles(files,async f=>{
    const s=stat(f.full);
    if(!s?.isFile()||s.nlink!==1 || path.relative(fs.realpathSync.native(cfg.docsRoot),fs.realpathSync.native(f.full)).split(path.sep).join('/')!==f.path)
      throw Error('unsafe-document');
    return readDocument(f);
  });
  const shared=scope==='shared';
  const allowed=docs.filter(d=>!shared||!inspectShare(d.path+'\n'+d.text,0).report.count);
  if(cache && cache.nodes.length===allowed.length && allowed.every((d,i)=>
    cache.nodes[i].path===d.path && cache.nodes[i].hash===d.hash)){
    return {snapshot:{...cache,excluded:docs.length-allowed.length},docs:allowed,history:docs};
  }
  const index=makeIndex(allowed.map(d=>d.path));
  const nodes=[];
  let documents=[],size=0;
  function flush(){
    if(!documents.length)return;
    const out=execute('ontology',{scope,documents});
    if(out.protocol!==1||out.scope!==scope||out.nodes.length!==documents.length)throw Error('incompatible-engine');
    nodes.push(...out.nodes);documents=[];size=0;
  }
  for(const doc of allowed){
    const row=normalize(doc,index,shared);
    const n=Buffer.byteLength(JSON.stringify(row));
    if(size+n>6*1024*1024)flush();
    documents.push(row);size+=n;
  }
  flush();
  const snapshot={revision:hash(nodes),nodes,excluded:docs.length-allowed.length};
  return {snapshot,docs:allowed,history:docs};
}
// Evidence for discovery only. Join to current source lines, never to cached prose.
export async function ontologyFor(cfg,{scope='shared',target,query='',asOf,anchors=[]}={}){
  if(cfg?.schema!==4 || cfg.layout!=='wrapped')return;
  const saved=read(cfg,scope).current;
  if(!saved)return;
  const {snapshot,docs,history}=await build(cfg,scope,saved);
  const {invalid,next}=decisionIndex(history.filter(d=>d.fm.type==='decision'),undefined,asOf);
  const valid=docs.filter(d=>{
    if(['바뀜','폐기','접음','보관','제안','거절'].includes(d.fm.status))return false;
    return d.fm.type!=='decision' || d.fm.status==='확정' && !invalid.has(d.path) &&
      !next.has(d.path) && (applicability(d,undefined,asOf)?.state??'applies')==='applies';
  });
  const byPath=new Map(valid.map(d=>[d.path,d]));
  const nodes=new Map(snapshot.nodes.filter(d=>byPath.has(d.path)).map(d=>[d.path,d]));
  const selected=new Map();
  function add(p,relation,line,via){
    if(nodes.has(p)&&!selected.has(p))selected.set(p,{relation,line,via});
  }
  if(query.trim() && valid.length){
    const finder=createSearch(), options={query,limit:3,related:0};
    let {hits}=finder.search(valid,options);
    let relation='search';
    if(!hits.length && query.length<=240 && /\s/u.test(query.trim())){
      relation='search-retry';
      // Keep the ordinary search first. A conversational question can include
      // many words absent from the source. Retry its subject, then the existing
      // question-aware search. These hits never enter policy evaluation.
      const subject=query.trim().split(/\s+(?:왜|어떻게|어떤|언제|어디서|무엇을|뭐야)(?=\s|[?.]|$)/u);
      if(subject.length>1){
        const phrase=subject[0].replace(/(?<=[가-힣])(은|는|이|가|을|를)$/u,'');
        if(phrase.length>=2)hits=finder.search(valid,{...options,query:phrase}).hits;
      }
      if(!hits.length)hits=finder.search(valid,{...options,question:query,answer:true,proof:true}).hits;
    }
    for(const hit of hits)add(hit.path,relation,hit.line);
  }
  for(const p of anchors)add(p,'brief');
  if(target)for(const n of nodes.values())for(const e of n.relations){
    if(['mentions-code','applies-to'].includes(e.relation) &&
      (e.target===target||e.target.endsWith('/')&&target.startsWith(e.target)))add(n.path,e.relation,e.line);
  }
  for(const p of [...selected.keys()])for(const e of nodes.get(p).relations)
    if(['related','depends','references','governed-by'].includes(e.relation))add(e.target,e.relation,null,p);
  const sources=[];
  for(const [p,{relation,line,via}] of [...selected].slice(0,5)){
    const node=nodes.get(p),doc=byPath.get(p),lines=doc.text.split('\n');
    const picks=new Map();
    if(line && lines[line-1])picks.set(line,'match');
    for(const s of node.statements)if(![...picks.values()].includes(s.kind))picks.set(s.line,s.kind);
    if(!picks.size)picks.set(Math.max(1,lines.findIndex(s=>s.startsWith('# '))+1),'document');
    sources.push({path:p,title:doc.title,relation,via,review:node.review,approval:'unverified',
      evidence:[...picks].slice(0,4).map(([line,kind])=>({line,kind,text:lines[line-1]?.trim().slice(0,200)}))});
  }
  return {scope,revision:snapshot.revision,stale:saved.revision!==snapshot.revision||saved.excluded!==snapshot.excluded,
    documents:snapshot.nodes.length,excluded:snapshot.excluded,truncated:selected.size>5,sources};
}
function summary(snapshot){
  const nodes=snapshot?.nodes??[];
  const counts={};
  for(const d of nodes)for(const s of d.statements)counts[s.kind]=(counts[s.kind]??0)+1;
  return {revision:snapshot?.revision??null,documents:nodes.length,excluded:snapshot?.excluded??0,
    relations:nodes.reduce((n,d)=>n+d.relations.length,0),statements:counts,
    review:nodes.filter(n=>n.review).length};
}
export async function migrateOntology(cfg,action,scope='shared',expected){
  const old=read(cfg,scope);
  if(action==='rollback'){
    if(!old.current)throw Error('no-migration');
    commit(cfg,scope,old,old.previous??null,null);
    return {scope,action,...summary(old.previous)};
  }
  if(!['plan','apply','status'].includes(action))throw Error('invalid-action');
  const {snapshot}=await build(cfg,scope);
  const before=new Map(old.current?.nodes.map(n=>[n.path,n])??[]);
  let added=0,changed=0;
  for(const row of snapshot.nodes){
    if(!before.has(row.path))added++;
    else if(hash(before.get(row.path))!==hash(row))changed++;
    before.delete(row.path);
  }
  const pending=old.current?.revision!==snapshot.revision || old.current?.excluded!==snapshot.excluded;
  if(action==='apply' && expected && expected!==snapshot.revision)throw Error('plan-changed');
  if(action==='apply' && pending){
    commit(cfg,scope,old,snapshot,old.current??null);
  }
  return {scope,action,...summary(snapshot),added,changed,removed:before.size,
    written:action==='apply'&&pending,active:action==='apply'||!!old.current,stale:action!=='apply'&&pending};
}
