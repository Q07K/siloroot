#!/usr/bin/env node
import {execFileSync} from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {binary} from '../lib/engine.mjs';
import {pluginVersion} from '../lib/config.mjs';

const cwd=fileURLToPath(new URL('../',import.meta.url));
const args=['build','--release','--locked','--target-dir','target','--message-format=json'];
if(process.argv.includes('--offline')) args.push('--offline');
const output=execFileSync('cargo',args,{cwd,encoding:'utf8',stdio:['ignore','pipe','inherit']});
const artifact=output.trim().split('\n').map(s=>JSON.parse(s)).find(m=>m.executable && m.target.name==='siloroot');
if(!artifact) throw Error('missing-engine');
const info=JSON.parse(execFileSync(artifact.executable,['--version'],{encoding:'utf8'}));
if(info.protocol!==1 || info.version!==pluginVersion()) throw Error('incompatible-engine');
fs.mkdirSync(path.dirname(binary),{recursive:true});
const temp=binary+'.'+process.pid;
fs.copyFileSync(artifact.executable,temp,fs.constants.COPYFILE_EXCL);
fs.renameSync(temp,binary);
console.log(path.relative(cwd,binary),info.version);
