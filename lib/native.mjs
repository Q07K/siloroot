import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {createRequire} from 'node:module';
const require=createRequire(import.meta.url);
export const sourceOnly=()=>require('./source-only.cjs');
export const pluginVersion=()=>JSON.parse(fs.readFileSync(new URL('../.claude-plugin/plugin.json',import.meta.url),'utf8').replace(/^\uFEFF/,'')).version;

const plugin=fileURLToPath(new URL('../',import.meta.url));
export const binary=path.join(plugin,'bin',process.platform+'-'+process.arch,
  process.platform==='win32'?'siloroot.exe':'siloroot');

// Resolve only inside the installed plugin. No current-directory or PATH fallback.
export function nativeAvailable(){
  const stat=fs.lstatSync(binary,{throwIfNoEntry:false});
  const manifest=path.join(plugin,'siloroot-build.json');
  if(fs.existsSync(manifest)){
    const {engine,hashes}=JSON.parse(fs.readFileSync(manifest,'utf8'));
    const name=path.relative(plugin,binary).split(path.sep).join('/');
    if(!stat?.isFile() || engine.protocol!==1 || engine.version!==pluginVersion() ||
        hashes[name]!==createHash('sha256').update(fs.readFileSync(binary)).digest('hex'))
      throw Error('incomplete-package');
  } else if(!fs.existsSync(path.join(plugin,'lib','source-only.cjs'))) {
    throw Error('incomplete-package');
  }
  if(!stat) return false;
  if(!stat.isFile() || path.relative(fs.realpathSync.native(plugin),fs.realpathSync.native(binary))!==path.relative(plugin,binary))
    throw Error('unsafe-engine');
  return true;
}

export function execute(command,input) {
  if(!nativeAvailable()) throw Error('engine-not-installed');
  const result=spawnSync(binary,[command],{input:JSON.stringify({...input,protocol:1}),
    encoding:'utf8',windowsHide:true,maxBuffer:32*1024*1024,timeout:5000});
  if(result.error || result.status!==0) throw Error('engine-failed');
  return JSON.parse(result.stdout);
}

export function host(action,params) {
  const out=execute('host',{...params,action});
  if(out.protocol!==1 || !Object.hasOwn(out,'result')) throw Error('incompatible-engine');
  return out.result;
}
