import { test } from 'node:test';
import assert from 'node:assert/strict';
import { graphGPU, packGraph } from '../viewer/graph-gl.mjs';
import { renderPage } from '../viewer/render.mjs';

const kinds = ['link', 'code', 'prop'];
const state = { hidden: new Set(), kinds: { code: false }, hideIso: true };
const makeNodes = docs => docs.map(d => ({ d, id: d.path, deg: 0 }));

test('WebGL 그래프는 문서와 연결을 빠짐없이 담고 양 끝점에서 같은 선을 찾음', () => {
  const n = 100000;
  const docs = Array.from({ length: n }, (_, i) => ({
    path: String(i), folder: 'one', arcs: Array.from({ length: 10 }, (_, j) => ((i + j + 1) % n) * 3),
  }));
  const g = packGraph({ docs, kinds, edgeCount: n * 10 }, makeNodes(docs), [], state);
  assert.equal(g.nodes.length, n);
  assert.equal(g.edges.length, n * 20);
  assert.equal(g.ix.get('99999'), 99999);
  for (const i of [0, 1, 99999]) {
    assert.equal(g.at(i).length, 20);
    for (const j of g.at(i)) assert(g.edges[j] === i || g.edges[j + 1] === i);
  }
});

test('필터 적용 뒤 남은 번호를 다시 매기고 바깥 문서와 같은 폴더의 연결을 보존함', () => {
  const docs = ['a', 'hidden', 'b', 'c', 'd'].map((path, i) => ({ path, folder: i === 1 ? 'off' : 'on', arcs: [] }));
  docs[0].arcs = [3, 6, 10, 12];
  docs[4].arcs = [2];
  const edges = docs[0].arcs.map(c => ({ from: 'a', to: docs[Math.floor(c / 3)].path, kind: kinds[c % 3] }));
  edges.push({ from: 'd', to: 'a', kind: 'prop' });
  for (const data of [{ docs, edges }, { docs, kinds, edgeCount: edges.length }]) {
    const nodes = makeNodes(docs);
    nodes.push({ ext: true, id: '@other', d: { folder: 'external' }, deg: 0 });
    const ext = [{ from: 'b', to: '@other', kind: 'prop' }];
    const g = packGraph(data, nodes, ext, { ...state, hidden: new Set(['off']) });
    assert.deepEqual([...g.ix], [['a',0],['b',1],['d',2],['@other',3]]);
    assert.deepEqual([...g.edges], [0,1,0,2,2,0,1,3]);
    assert.deepEqual([...g.at(1)], [0,6]);
  }
});

test('모두 숨기거나 표시할 선이 없어도 빈 그래프와 문서 단독 보기가 가능함', () => {
  const docs = [{ path: 'one', folder: 'f', arcs: [] }];
  for (const hideIso of [false, true]) {
    const g = packGraph({ docs, kinds, edgeCount: 0 }, makeNodes(docs), [], { ...state, hideIso });
    assert.equal(g.nodes.length, hideIso ? 0 : 1);
    assert.equal(g.edges.length, 0);
  }
});

test('오프라인 뷰어 스크립트에도 WebGL 코드가 들어감', () => {
  const script = renderPage({ docs: [] }).split('<script>').at(-1).split('</script>')[0];
  assert.match(script, /drawArraysInstanced/);
  assert.doesNotMatch(script, /__PACK_GRAPH__|__GRAPH_GPU__/);
  assert.doesNotThrow(() => new Function(script));
});

for (const high of [true, false]) test('확대와 점 이동 후 선 복원과 마지막 좌표 저장 ' + (high ? 'R16F' : 'R8'), () => {
  const draws = [], writes = [];
  const gl = new Proxy({
    getExtension: () => high ? {} : null,
    getShaderParameter: () => true,
    getProgramParameter: (_, key) => key === 'LINK_STATUS',
    checkFramebufferStatus: () => 'FRAMEBUFFER_COMPLETE',
    getError: () => 'NO_ERROR',
    createProgram: () => ({}),
    drawArraysInstanced: (_, start, steps, count) => draws.push(count),
    texSubImage2D: (...args) => writes.push(args[8][args[9]]),
  }, { get: (obj, key) => obj[key] ?? (/^[A-Z]/.test(key) ? key : () => {}) });
  const gpu = graphGPU({ getContext: () => gl, dataset: {} }, false);
  const coords = new Float32Array(2048);
  coords[4] = 1;
  gpu.upload({ nodes: [{}, {}, {}], edges: new Uint32Array([0,1,1,2]), at: () => [0] }, coords, new Uint8Array(9));
  gpu.resize(800, 600);
  const frame = (zoom, x, moving, focus = -1) => gpu.draw(800, 600, 1, zoom, 100, x, 0, focus, moving);
  frame(1, 0, false);
  for (const zoom of [2, 4, 8]) frame(zoom, 0, true);
  assert.deepEqual(draws, [2]);
  frame(8, 0, false);
  for (const x of [10, 20, 30]) frame(8, x, true);
  assert.deepEqual(draws, [2, 2, 2]);
  frame(8, 30, false);
  draws.length = 0;
  for (const x of [.25, .5, .75]) {
    coords[0] = x;
    gpu.move(0);
    frame(8, 30, true, 0);
  }
  assert.deepEqual(draws, [1, 1, 1, 1]);
  assert.deepEqual(writes, []);
  frame(8, 30, false, 0);
  assert.deepEqual(draws.slice(-2), [high ? 1 : 2, 1]);
  assert.deepEqual(writes, [.75]);
  // 이동 중에는 강조 선을 그리되 놓을 때 다른 점을 가리켜도 원래 점의 선을 복구한다.
  for (let i = 1; i <= 32; i++) {
    draws.length = 0;
    coords[0] += .01;
    gpu.move(0);
    frame(8, 30, true, 0);
    frame(8, 30, false);
    assert.deepEqual(draws, [1, 1, high && i < 32 ? 1 : 2]);
  }
  // 이동 프레임 전에 놓았다면 기존 위치의 선까지 제거한다.
  draws.length = 0;
  gpu.move(0);
  frame(8, 30, false);
  assert.deepEqual(draws, [2]);
  assert.equal(writes.length, 34);
});
