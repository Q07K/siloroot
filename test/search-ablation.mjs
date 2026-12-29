// node test/search-ablation.mjs <설치본> <고정 작업 공간> <시험 JSON...>
// 원본 파일을 변경하지 않고 같은 createSearch 함수에서 한 요소씩 뺀다.
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
const [base, corpus, ...exams]=process.argv.slice(2);
if (!base || !corpus || !exams.length) throw Error('설치본, 작업 공간과 시험 파일을 지정하세요.');
const load = name => import(pathToFileURL(path.resolve(base,'lib',name)));
const {loadConfig}=await load('config.mjs');
const {scanDocuments,readDocument,mapFiles}=await load('documents.mjs');
const {createSearch}=await load('search.mjs');
const src=createSearch.toString();
const {files,skipped}=await scanDocuments(loadConfig(corpus),{scope:'shared'});
assert.equal(skipped.length,0);
const docs=await mapFiles(files,readDocument);
const groups=exams.map(e=>JSON.parse(fs.readFileSync(e,'utf8')));
const variants=[
 ['full'],
 ['expand','const base = query.length <= 256 && !hits.length','const base = false && !hits.length',
   'if (query.length <= 256 && req.expand !== false)', 'if (false)',
   'if (query.length <= 256 && hits.length < 5', 'if (false && hits.length < 5'],
 ['type','const intent = auto && !types.length','const intent = false && !types.length',
   "if (auto && !types.length && req.rank !== 'bm25') prioritize(hits, intent);",''],
 ['deny',"const deny = !backgroundDeny","const deny = false && !backgroundDeny",
   'category: /비목표/.test(input)','category: false'],
 ['parent','const parent = !!other && main.parent === other.n;', 'const parent = false;'],
 ['table','if (!main.other && !guard?.category && hit.doc.text.includes','if (false && hit.doc.text.includes'],
 ['short','const budget = !rows.length || guard ? 1024 : 192;',
   'const budget = index ? (index === 1 ? 44 : 36) : rows.length ? 56 : 80;'],
 ['recover','if (answer && (hints.length || guard || !hits.length)) hits = recoverAnswers','if (false) hits = recoverAnswers']
];
for(const [key,...changes] of variants){
  let code=src;
  for(let i=0;i<changes.length;i+=2){
    assert.equal(code.split(changes[i]).length,2,changes[i]);
    code=code.replace(changes[i],changes[i+1]);
  }
  const factory=changes.length?(await import('data:text/javascript;base64,'+Buffer.from('export '+code).toString('base64'))).createSearch:createSearch;
  const engine=factory(), index=new Map();
  for(const doc of docs)engine.indexDocument(index,doc,doc);
  const select=query=>[...(engine.candidates(index,{query})||docs)];
  select.estimate=w=>engine.estimate(index,w);
  const info=engine.version(docs,[],{scope:'shared'});
  for(const [k,questions] of groups.entries()){
    const time=performance.now();
    const detail=questions.map(({id,query,question,doc,line,kind,must})=>{
      const req={query,question,must,answer:true,proof:true,scope:'shared',compact:true,related:0};
      const hit=engine.search(docs,req,info,select);
      const hits=hit.hits.map(h=>h.path);
      const rank=hits.indexOf(doc)+1;
      const row=hit.sources.find(s=>s[0]===rank&&s[1]===line);
      return {id,kind,rank,line:!!row,whole:!!row&&!row[3],
        bytes:Buffer.byteLength(JSON.stringify({hits,sources:hit.sources,context:hit.context}))};
    });
    console.log(JSON.stringify({key,exam:path.basename(exams[k]),ms:Math.round(performance.now()-time),detail}));
  }
}
