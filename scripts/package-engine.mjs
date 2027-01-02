#!/usr/bin/env node
// Stage both plugin registrations together. Never copy an existing project,
// credentials, user configuration or a nested repository into the package.
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {binary,nativeAvailable} from '../lib/engine.mjs';

const root=fileURLToPath(new URL('../',import.meta.url));
const read=name=>JSON.parse(fs.readFileSync(path.join(root,name),'utf8'));
const pkg=read('package.json');
if(!nativeAvailable()) throw Error('Build the engine before packaging');
const engine=JSON.parse(execFileSync(binary,['--version'],{encoding:'utf8'}));
if(engine.protocol!==1 || engine.version!==pkg.version) throw Error('incompatible-engine');
for(const manifest of ['.claude-plugin/plugin.json','.codex-plugin/plugin.json']){
  const {name,version}=read(manifest);
  if(name!==pkg.name || version!==pkg.version) throw Error('mixed-plugin-versions');
}
const files=['LICENSE','CHANGELOG.md','PREVIEW.md','package.json',path.relative(root,binary).split(path.sep).join('/')];
function collect(folder){
  if(!fs.lstatSync(path.join(root,folder)).isDirectory()) throw Error('unsafe-directory');
  for(const ent of fs.readdirSync(path.join(root,folder),{withFileTypes:true})){
    if(ent.name.startsWith('.') || ent.name==='node_modules') continue;
    const rel=folder+'/'+ent.name;
    if(ent.isDirectory()) collect(rel);
    else if(ent.isFile() && !/^scripts\/(benchmark-preview|build-evidence|build-engine|package-engine|preview-check|preview-codex)\.mjs$/.test(rel) &&
        (/\.(mjs|ps1|json|png|md|html|woff2|txt)$/.test(rel) || /^templates\/gitignore(\.wrapped)?$/.test(rel))) files.push(rel);
  }
}
for(const folder of ['.claude-plugin','.codex-plugin','hooks','skills','templates','viewer','lib','scripts']) collect(folder);
const hashes={};
for(const name of files.sort()){
  const file=path.join(root,name);
  if(!fs.lstatSync(file).isFile()) throw Error('unsafe-file');
  hashes[name]=createHash('sha256').update(fs.readFileSync(file)).digest('hex');
}
const manifest=JSON.stringify({engine,platform:process.platform,arch:process.arch,hashes},null,2);
const id=createHash('sha256').update(manifest).digest('hex').slice(0,12);
const dest=path.join(root,'target','plugin-'+process.platform+'-'+process.arch+'-'+id);
fs.mkdirSync(dest,{recursive:true});
for(const name of files){
  const target=path.join(dest,name);
  fs.mkdirSync(path.dirname(target),{recursive:true});
  if(!fs.existsSync(target)) fs.copyFileSync(path.join(root,name),target,fs.constants.COPYFILE_EXCL);
  if(createHash('sha256').update(fs.readFileSync(target)).digest('hex')!==hashes[name]) throw Error('incomplete-package');
}
const inventory=path.join(dest,'siloroot-build.json');
if(!fs.existsSync(inventory)) fs.writeFileSync(inventory,manifest,{flag:'wx'});
if(fs.readFileSync(inventory,'utf8')!==manifest) throw Error('manifest-mismatch');
console.log(dest);
