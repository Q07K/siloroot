#!/usr/bin/env node
// Exercise the exact files used in the preview, including the old schema and
// both plugin entry points. No installation, network, account or model access.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import assert from 'node:assert/strict';

const root=fileURLToPath(new URL('../',import.meta.url));
const stage=execFileSync(process.execPath,['scripts/package-engine.mjs'],{cwd:root,encoding:'utf8'}).trim();
const file=name=>path.join(stage,name);
const read=name=>fs.readFileSync(file(name),'utf8');
const inventory=JSON.parse(read('siloroot-build.json'));
assert.equal(fs.existsSync(file('lib/source-only.cjs')),false);
for(const [name,digest] of Object.entries(inventory.hashes))
  assert.equal(createHash('sha256').update(fs.readFileSync(file(name))).digest('hex'),digest,name);
const skills=fs.readdirSync(file('skills')).sort();
assert.deepEqual(skills,['context','feedback','init','migrate','note','search','team','update','verify']);
for(const skill of skills) {
  const text=read('skills/'+skill+'/SKILL.md');
  for(const [entry] of text.matchAll(/scripts\/[a-z-]+\.mjs/g)) assert.ok(inventory.hashes[entry],entry);
}
const temp=fs.mkdtempSync(path.join(os.tmpdir(),'sr-preview-'));
const project=path.join(temp,'project');
const env={...process.env,SILOROOT_USER_DIR:path.join(temp,'user'),CODEX_HOME:path.join(temp,'codex'),SILOROOT_METRICS:'0'};
const run=(args,input)=>execFileSync(process.execPath,args,{env,cwd:stage,input,encoding:'utf8',timeout:30000,windowsHide:true});
try {
  const docs=path.join(project,'.siloroot');
  fs.mkdirSync(path.join(docs,'shared','decisions'),{recursive:true});
  const doc=path.join(docs,'shared','decisions','preview.md');
  const text='---\ntype: decision\nstatus: 확정\ncreated: 2026-01-01\n---\n# Preview\n\n## 결정\n- Keep src/app.rs\n';
  fs.writeFileSync(doc,text);
  const {loadConfig}=await import(pathToFileURL(file('lib/config.mjs')));
  for(const schema of [1,2,3,4]) {
    fs.writeFileSync(path.join(docs,'config.json'),JSON.stringify({schema,mode:'project',layout:'wrapped'}));
    assert.equal(loadConfig(project).schema,schema);
  }
  const brief=JSON.parse(run(['scripts/brief.mjs',project,'--target','src/app.rs']));
  assert.equal(brief.engine,'rust');
  assert.equal(brief.candidates[0].path,'shared/decisions/preview.md');
  const market=execFileSync(process.execPath,['scripts/preview-codex.mjs'],{cwd:root,encoding:'utf8',windowsHide:true}).trim();
  const companion=path.join(market,'plugins','siloroot-preview');
  const hooks=JSON.parse(fs.readFileSync(path.join(companion,'hooks/ontology.json'),'utf8')).hooks;
  const hook=(hook_event_name,extra={})=>{
    const command=hooks[hook_event_name][0].hooks[0].command;
    return execFileSync(process.execPath,['-e',command.match(/^node -e "(.*)"$/)[1]],{
      cwd:project,env:{...env,PLUGIN_ROOT:companion},encoding:'utf8',windowsHide:true,timeout:15000,
      input:JSON.stringify({hook_event_name,cwd:project,...extra})});
  };
  assert.equal(hook('SessionStart'),'');
  const migrate=action=>JSON.parse(run(['scripts/ontology.mjs',project,action]));
  assert.equal(migrate('apply').documents,1);
  assert.match(hook('SessionStart'),/brief\.mjs/);
  assert.match(hook('UserPromptSubmit',{prompt:'Preview'}),/preview\.md#L/);
  const edit=hook('PreToolUse',{tool_name:'apply_patch',tool_input:{patch:'*** Begin Patch\n*** Update File: src/app.rs\n*** End Patch'}});
  assert.match(edit,/preview\.md#L/);
  assert.doesNotMatch(edit,/Keep src/);
  const alias=path.join(temp,'alias');
  fs.symlinkSync(project,alias,process.platform==='win32'?'junction':'dir');
  assert.match(hook('PreToolUse',{cwd:alias,tool_name:'apply_patch',
    tool_input:{patch:'*** Begin Patch\n*** Add File: src/app.rs\n*** End Patch'}}),/preview\.md#L/);
  assert.equal(migrate('rollback').documents,0);
  assert.equal(hook('SessionStart'),'');
  assert.equal(fs.readFileSync(doc,'utf8'),text);
  for(const server of Object.values(JSON.parse(read('.codex-plugin/prompt-servers.json')).mcpServers)) {
    const response=JSON.parse(run(server.args,JSON.stringify({method:'tools/list',id:1})+'\n'));
    assert.equal(response.result.tools[0].name,'siloroot_turn');
  }
  for(const config of ['hooks/hooks.json','hooks/codex-hooks.json','hooks/codex-command-fallback.json'])
    assert.match(read(config),/guard\.mjs/);
  const archive=path.join(root,'target','siloroot-preview-'+process.platform+'-'+process.arch+'.tar.gz');
  if(process.argv.includes('--archive')) {
    execFileSync('tar',['-czf',archive,'-C',stage,'.'],{windowsHide:true});
    console.log(archive,createHash('sha256').update(fs.readFileSync(archive)).digest('hex'));
  }
  console.log(JSON.stringify({stage,skills:skills.length,engine:inventory.engine}));
} finally {
  fs.rmSync(temp,{recursive:true,force:true});
}
