import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createSearch } from '../lib/search.mjs';
import { graphGPU, packGraph } from './graph-gl.mjs';
import { mergeGraph } from './graph-index.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const TEMPLATE = path.join(here, 'template.html');

export function renderPage(data, json = JSON.stringify(data).replace(/</g, '\\u003c')) {
  const template = fs.readFileSync(TEMPLATE, 'utf8');
  if (!template.includes('__VIEWER_DATA__')) throw new Error('template.html에 __VIEWER_DATA__ 자리가 없습니다');

  // 탭 제목: 프로젝트 폴더 이름을 앞에 둔다. 프로젝트마다 뷰어가 열려도 탭으로 가려낼 수 있고, 탭이 좁아지면 뒤쪽이 잘리기 때문이다
  const escHtml = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const pageTitle = data.root ? escHtml(data.root) + ' · SiloRoot' : 'SiloRoot';
  const ICON = path.join(here, 'brand', 'siloroot-icon-64.png');
  const icon = fs.existsSync(ICON) ? 'data:image/png;base64,' + fs.readFileSync(ICON).toString('base64') : '';
  const BRAND = path.join(here, 'brand');
  const dataUri = (name) => { const f = path.join(BRAND, name); return fs.existsSync(f) ? 'data:image/png;base64,' + fs.readFileSync(f).toString('base64') : ''; };
  // 글꼴: 함께 넣은 Pretendard 가변 전체판을 data URI로 넣는다. 파일이 없으면 PC에 깔린 글꼴을 찾는다
  const FONT = path.join(here, 'fonts', 'PretendardVariable.woff2');
  const fontSrc = fs.existsSync(FONT) ? "url(data:font/woff2;base64," + fs.readFileSync(FONT).toString('base64') + ") format('woff2')" : "local('Pretendard Variable'),local('Pretendard')";
  if (!fs.existsSync(FONT)) console.log('글꼴 파일이 없어 PC에 깔린 Pretendard를 찾습니다: ' + FONT);
  return template.split('__PACK_GRAPH__').join(packGraph.toString()).split('__GRAPH_GPU__').join(graphGPU.toString())
    .split('__MERGE_GRAPH__').join(mergeGraph.toString()).split('__SEARCH_ENGINE__').join(createSearch.toString()).split('__PAGE_TITLE__').join(pageTitle).split('__FONT_PRETENDARD_SRC__').join(fontSrc).split('__BRAND_ICON__').join(icon).split('__BRAND_WORDMARK_DARK__').join(dataUri('siloroot-wordmark-dark-56.png')).split('__BRAND_WORDMARK__').join(dataUri('siloroot-wordmark-56.png')).split('__VIEWER_DATA__').join(json);
}
