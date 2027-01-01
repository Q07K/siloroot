// 배포본에는 Rust 도구 체인이 없어도 된다. 빌드할 때만 rustup target add wasm32-unknown-unknown 필요.
import {execFileSync} from 'node:child_process';
import {readFileSync, writeFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';

const root = fileURLToPath(new URL('../rust/search-evidence/', import.meta.url));
const source = new URL('../lib/search.mjs', import.meta.url);
const target = 'wasm32-unknown-unknown';
execFileSync('cargo', ['build','--release','--target',target,'--target-dir','target','--locked','--offline'],
  {cwd:root,stdio:'inherit',windowsHide:true});
const binary = readFileSync(new URL('../rust/search-evidence/target/' + target +
  '/release/siloroot_search_evidence.wasm', import.meta.url));
const module = new WebAssembly.Module(binary);
if (WebAssembly.Module.imports(module).length) throw Error('외부 의존성이 있는 Wasm 모듈입니다.');
const input = readFileSync(source,'utf8');
const marker = /const definitionWasm = '[A-Za-z0-9+/=]*';/g;
if (input.match(marker)?.length !== 1) throw Error('검색 모듈 삽입 위치를 확인하세요.');
const output = input.replace(marker, "const definitionWasm = '" + binary.toString('base64') + "';");
if (output !== input) {
  if (process.argv.includes('--check')) throw Error('Rust 빌드 결과와 내장 검색 모듈이 다릅니다.');
  writeFileSync(source,output);
}
console.log('검색 모듈 ' + binary.length + ' bytes');
