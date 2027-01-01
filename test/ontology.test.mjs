import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {loadConfig,writeConfig,pluginVersion} from '../lib/config.mjs';
import {nativeAvailable} from '../lib/native.mjs';
import {migrateOntology,migrated,ontologyFor} from '../lib/ontology.mjs';
import {workBrief} from '../lib/work-brief.mjs';

const options={skip:!nativeAvailable()};
const decision='shared/decisions/rows.md';
function fixture(t) {
  const root=fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(),'siloroot-ontology-')));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  t.mock.method(os,'userInfo',()=>({homedir:path.join(root,'user')}));
  writeConfig(root,{layout:'wrapped',mode:'project',schema:4,plugin:pluginVersion()});
  const cfg=loadConfig(root);
  function write(name,text){
    const file=path.join(cfg.docsRoot,name);
    fs.mkdirSync(path.dirname(file),{recursive:true});
    fs.writeFileSync(file,text);
    return file;
  }
  const text='---\ntype: decision\nstatus: 확정\n---\n# CSV\n<!-- siloroot:applies {"path":"src/rows.js"} -->\n## 결정\n- 일반 3000행\n### 예외 사항\n- 관리자 5000행\n## 이유\n- 메모리 사용량\n';
  const file=write(decision,text);
  write('shared/unsafe.md','private/secret.md');
  write('private/secret.md','---\ntype: log\nstatus: 사용 중\n---\n- confidential');
  return {cfg,write,text,file,store:path.join(cfg.stateDir,'ontology-v1','shared.json')};
}
test('plan, scoped projection, unchanged reapply, revision guard and rollback',options,async t=>{
  const {cfg,write,text,file,store}=fixture(t);
  const plan=await migrateOntology(cfg,'plan');
  assert.equal(plan.documents,1);
  assert.equal(plan.excluded,1);
  assert.equal(plan.relations,1);
  assert.deepEqual(plan.statements,{statement:1,exception:1,evidence:1});
  assert.equal(fs.existsSync(store),false);
  await migrateOntology(cfg,'apply','shared',plan.revision);
  assert.equal(fs.readFileSync(file,'utf8'),text);
  const first=fs.readFileSync(store,'utf8');
  assert.doesNotMatch(first,/secret|confidential|3000행|5000행|unsafe|approval/);
  assert.equal((await migrateOntology(cfg,'apply')).written,false);
  assert.equal((await migrateOntology(cfg,'apply','private')).statements['event-reference'],1);
  assert.equal(fs.readFileSync(store,'utf8'),first);
  write(decision,text.replace('3000','6000'));
  await assert.rejects(migrateOntology(cfg,'apply','shared',plan.revision),/plan-changed/);
  assert.equal((await migrateOntology(cfg,'apply')).changed,1);
  assert.equal((await migrateOntology(cfg,'rollback')).revision,plan.revision);
  assert.equal((await migrateOntology(cfg,'status')).stale,true);
  await migrateOntology(cfg,'rollback');
  assert.equal(migrated(cfg),false);
  assert.match(fs.readFileSync(file,'utf8'),/6000/);
});
test('reject tampered cache and linked inputs without replacing a snapshot',options,async t=>{
  const {cfg,file,store}=fixture(t);
  await migrateOntology(cfg,'apply');
  fs.linkSync(file,file+'.copy');
  await assert.rejects(migrateOntology(cfg,'apply'),/unsafe-document/);
  const data=JSON.parse(fs.readFileSync(store,'utf8'));
  data.current.nodes[0].path='shared/fake.md';
  fs.writeFileSync(store,JSON.stringify(data));
  await assert.rejects(migrateOntology(cfg,'status'),/invalid-ontology/);
});
test('live links, evidence lines, privacy and supersession without promoting legacy text',options,async t=>{
  const {cfg,write,text}=fixture(t);
  const target='src/rows.js';
  assert.equal(await ontologyFor(cfg,{target}),undefined);
  write('shared/design/table.md','---\ntype: design\nstatus: 확정\n---\n# Table\n');
  write(decision,text+'\n[Table](../design/table.md)\n');
  await migrateOntology(cfg,'apply');
  await migrateOntology(cfg,'apply','private');
  const graph=await ontologyFor(cfg,{target});
  assert.equal(graph.stale,false);
  assert.equal(graph.sources[0].path,decision);
  assert.equal(graph.sources[0].evidence.find(x=>x.kind==='exception').line,10);
  assert.equal(graph.sources[1].via,decision);
  const r=await workBrief(cfg,{target,sharedOnly:true});
  assert.equal(r.ontology.sources[0].approval,'unverified');
  assert.doesNotMatch(JSON.stringify(r),/secret|confidential/);
  assert.equal((await ontologyFor(cfg,{scope:'private',query:'confidential'})).sources[0].path,'private/secret.md');
  write(decision,text.replace('3000','6000'));
  const changed=await ontologyFor(cfg,{target});
  assert.equal(changed.stale,true);
  assert.match(JSON.stringify(changed),/6000행/);
  assert.doesNotMatch(JSON.stringify(changed),/3000행/);
  write(decision,text.replace('확정','바뀜'));
  assert.deepEqual((await ontologyFor(cfg,{target,query:'CSV'})).sources,[]);
});
