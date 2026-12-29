// renderPage가 아래 함수를 그대로 삽입한다. 외부 모듈 없이 오프라인 HTML에서도 동작한다.
export function packGraph(data, nodes, extEdges, state) {
  const visible = nodes.filter(n => !state.hidden.has(n.d.folder));
  const ix = new Map(visible.map((n, i) => [n.id, i]));
  const pairs = new Uint32Array(2 * ((data.edgeCount ?? data.edges.length) + extEdges.length));
  let end = 0;
  function add(a, b, kind) {
    if (a == null || b == null || b < 0 || a === b || state.kinds[kind] === false) return;
    pairs[end++] = a;
    pairs[end++] = b;
    visible[a].deg++;
    visible[b].deg++;
  }
  if (data.kinds) {
    const index = Int32Array.from(data.docs, d => ix.get(d.path) ?? -1);
    visible.forEach((n, a) => {
      if (!n.ext) for (const c of n.d.arcs) add(a, index[Math.floor(c / 3)], data.kinds[c % 3]);
    });
  } else for (const e of data.edges) add(ix.get(e.from), ix.get(e.to), e.kind);
  for (const e of extEdges) add(ix.get(e.from), ix.get(e.to), e.kind);
  if (state.hideIso) {
    const remap = new Uint32Array(visible.length);
    let size = 0;
    visible.forEach((n, i) => {
      if (!n.deg) { ix.delete(n.id); return; }
      remap[i] = size;
      ix.set(n.id, size);
      visible[size++] = n;
    });
    visible.length = size;
    for (let j = 0; j < end; j++) pairs[j] = remap[pairs[j]];
  }
  // 각 점에 닿는 선의 시작 위치만 모아 두면 강조할 때 모든 선을 다시 찾지 않아도 된다.
  const offsets = new Uint32Array(visible.length + 1), cursors = new Uint32Array(visible.length);
  const incident = new Uint32Array(end);
  visible.forEach((n, i) => { offsets[i + 1] = offsets[i] + n.deg; });
  for (let j = 0; j < end; j++) {
    const i = pairs[j];
    incident[offsets[i] + cursors[i]++] = j & ~1;
  }
  const at = i => incident.subarray(offsets[i], offsets[i + 1]);
  return { nodes: visible, all: nodes, ix, edges: pairs.subarray(0, end), at };
}

// 한 점당 문서 좌표와 폴더 중심을 한 텍셀로 저장한다. 폴더 수는 셰이더 상수와 무관하다.
export function graphGPU(canvas, dark) {
  const gl = canvas.getContext('webgl2', { antialias: false, alpha: true, depth: false, powerPreference: 'high-performance' });
  if (!gl) throw Error('WebGL 2 미지원');
  const shared = `
    precision highp float;
    precision highp int;
    uniform highp sampler2D pos;
    uniform vec2 scale, offset;
    uniform float zoom, pixel;
    vec4 node(uint i) { return texelFetch(pos, ivec2(int(i & 511u), int(i >> 9u)), 0); }
    vec4 project(vec2 p) { return vec4((p*scale+offset)*vec2(1.,-1.),0.,1.); }
  `;
  const edgeV = shared + `
    layout(location=0) in uvec2 edge;
    uniform float segments;
    void main() {
      vec4 a=node(edge.x), b=node(edge.y);
      vec2 delta=b.zw-a.zw;
      vec2 shift=vec2(-delta.y,delta.x)/max(.001,length(delta))*(float(edge.x%67u)/66.-.5)*.34;
      vec2 l=a.zw+delta*.38+shift, r=b.zw-delta*.38+shift;
      float t=float(gl_VertexID)/segments, s=1.-t;
      vec2 p=s*s*s*a.xy+3.*s*s*t*l+3.*s*t*t*r+t*t*t*b.xy;
      gl_Position=project(dot(delta,delta)<.0001 ? mix(a.xy,b.xy,t) : p);
    }`;
  const pointV = shared + `
    layout(location=1) in vec3 tint;
    uniform bool accent;
    uniform int picked;
    out vec3 ink;
    void main() {
      gl_Position=project(node(uint(gl_VertexID)).xy);
      bool focus=gl_VertexID==picked;
      gl_PointSize=(accent?(focus?13.:8.):clamp(1.7*pow(zoom,.52),1.7,11.))*pixel;
      ink=accent?(focus?vec3(.075,.18,.27):vec3(.02,.38,.53)):tint;
    }`;
  const pointF = `precision highp float;
    in vec3 ink;
    uniform bool accent;
    out vec4 outColor;
    void main() {
      float r=length(gl_PointCoord-.5)*2.;
      if(r>1.) discard;
      outColor=vec4(accent&&r>.77?vec3(1.):ink,accent?1.:.86);
    }`;
  const filmV = `precision highp float;
    out vec2 uv;
    void main() {
      uv=vec2(float((gl_VertexID<<1)&2),float(gl_VertexID&2));
      gl_Position=vec4(uv*2.-1.,0.,1.);
    }`;
  const filmF = `precision highp float;
    in vec2 uv;
    uniform sampler2D lines;
    uniform float factor, emphasis, ratio;
    uniform vec2 shift;
    uniform vec3 ink;
    out vec4 outColor;
    void main() {
      vec2 source=(uv-.5)*ratio+.5+shift;
      if(any(lessThan(source,vec2(0.))) || any(greaterThan(source,vec2(1.)))) {
        outColor=vec4(0.); return;
      }
      float count=max(0.,texture(lines,source).r*factor);
      float opacity=min(.58,.075*log2(1.+count))*emphasis;
      outColor=vec4(ink*opacity,opacity);
    }`;
  function program(v, f) {
    const p = gl.createProgram();
    for (const [type, code] of [[gl.VERTEX_SHADER,v],[gl.FRAGMENT_SHADER,f]]) {
      const s = gl.createShader(type);
      gl.shaderSource(s, '#version 300 es\n' + code);
      gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw Error(gl.getShaderInfoLog(s));
      gl.attachShader(p, s);
      gl.deleteShader(s);
    }
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw Error(gl.getProgramInfoLog(p));
    const loc = {};
    for (let i = 0; i < gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS); i++) {
      const { name } = gl.getActiveUniform(p, i);
      loc[name] = gl.getUniformLocation(p, name);
    }
    return { p, loc };
  }
  function texture(unit) {
    gl.activeTexture(gl.TEXTURE0 + unit);
    const t = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, t);
    for (const key of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER]) gl.texParameteri(gl.TEXTURE_2D, key, gl.NEAREST);
    return t;
  }
  function linkBuffer() {
    const vao = gl.createVertexArray(), buf = gl.createBuffer();
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribIPointer(0, 2, gl.UNSIGNED_INT, 8, 0);
    gl.vertexAttribDivisor(0, 1);
    gl.bindVertexArray(null);
    return { vao, buf };
  }
  const points = program(pointV, pointF), film = program(filmV, filmF);
  const lines = program(edgeV, 'precision highp float;uniform float amount;out vec4 color;void main(){color=vec4(amount,0.,0.,1.);}');
  const bright = program(edgeV, 'precision highp float;uniform vec3 ink;out vec4 color;void main(){color=vec4(ink,.95);}');
  const whole = linkBuffer(), local = linkBuffer(), index = gl.createBuffer(), tint = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, tint);
  gl.enableVertexAttribArray(1);
  gl.vertexAttribPointer(1, 3, gl.UNSIGNED_BYTE, true, 3, 0);
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, index);
  texture(0);
  const density = texture(1), fb = gl.createFramebuffer();
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  const high = !!gl.getExtension('EXT_color_buffer_float');
  gl.disable(gl.DITHER);
  let pos, edges, at, count, picked, peers, related;
  let cache, pending = -1, maxX, maxY;
  function include(i) {
    maxX = Math.max(maxX, Math.abs(pos[i * 4]), Math.abs(pos[i * 4 + 2]) + .17);
    maxY = Math.max(maxY, Math.abs(pos[i * 4 + 1]), Math.abs(pos[i * 4 + 3]) + .17);
  }
  function upload(G, coords, colors) {
    cache = null; pending = -1; maxX = maxY = 0;
    pos = coords;
    ({ edges, at } = G);
    count = G.nodes.length;
    for (let i = 0; i < count; i++) include(i);
    picked = -1;
    gl.activeTexture(gl.TEXTURE0);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA32F, 512, pos.length / 2048, 0, gl.RGBA, gl.FLOAT, pos);
    for (const [buffer, data] of [[whole.buf, edges], [tint, colors]]) {
      gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
      gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
    }
  }
  function move(i) {
    if (pending >= 0 && pending !== i) { update(pending); cache = null; }
    pending = i;
    include(i);
  }
  function update(i) {
    gl.activeTexture(gl.TEXTURE0);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, i & 511, i >> 9, 1, 1, gl.RGBA, gl.FLOAT, pos, i * 4);
  }
  function resize(w, h) {
    if (w === canvas.width && h === canvas.height && canvas.dataset.ready) return;
    cache = null;
    canvas.width = w;
    canvas.height = h;
    gl.viewport(0, 0, w, h);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, density);
    gl.texImage2D(gl.TEXTURE_2D, 0, high ? gl.R16F : gl.R8, w, h, 0, gl.RED, high ? gl.HALF_FLOAT : gl.UNSIGNED_BYTE, null);
    gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, density, 0);
    if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) throw Error('GPU 버퍼 생성 실패');
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  }
  function select(i) {
    if (i === picked) return;
    picked = i;
    if (i < 0) return;
    const list = at(i), matches = new Uint32Array(list.length * 2), ids = new Set([i]);
    list.forEach((j, k) => {
      const a = edges[j], b = edges[j + 1];
      matches[k * 2] = a;
      matches[k * 2 + 1] = b;
      ids.add(a);
      ids.add(b);
    });
    related = list.length;
    peers = ids.size;
    gl.bindBuffer(gl.ARRAY_BUFFER, local.buf);
    gl.bufferData(gl.ARRAY_BUFFER, matches, gl.DYNAMIC_DRAW);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint32Array(ids), gl.DYNAMIC_DRAW);
  }
  function draw(width, height, dpr, zoom, unit, tx, ty, focus, moving) {
    // 축소 중에는 곡선 분할 수만 줄인다. 선 인스턴스는 모든 배율에서 같다.
    const segments = zoom < 1.8 ? 6 : 10;
    function setup({ p, loc }, k = zoom * unit, x = tx, y = ty, steps = segments) {
      gl.useProgram(p);
      gl.uniform1i(loc.pos, 0);
      gl.uniform2f(loc.scale, 2 * k / width, 2 * k / height);
      gl.uniform2f(loc.offset, 2 * x / width, 2 * y / height);
      if (loc.segments) gl.uniform1f(loc.segments, steps);
    }
    function drawLinks(buffer, n, steps = segments) {
      gl.bindVertexArray(buffer.vao);
      gl.drawArraysInstanced(gl.LINE_STRIP, 0, steps + 1, n);
      gl.bindVertexArray(null);
    }
    // 전체 선을 누적한 화면에서 새로 보이는 부분이 빠지는 경우에만 이동 중 다시 그린다.
    const k = zoom * unit;
    let ratio = 1, dx = 0, dy = 0;
    if (cache) {
      ratio = cache.k / k;
      dx = (cache.tx - tx * ratio) / width;
      dy = (ty * ratio - cache.ty) / height;
      const contained = Math.abs(dx) + ratio / 2 <= .5 && Math.abs(dy) + ratio / 2 <= .5;
      const all = maxX * cache.k + Math.abs(cache.tx) < width / 2 &&
        maxY * cache.k + Math.abs(cache.ty) < height / 2;
      const changed = ratio !== 1 || dx || dy;
      if ((!moving && pending >= 0) || (changed && (!moving || (!contained && !all) || ratio < .5)) || (!moving && cache.edited)) cache = null;
    }
    if (!cache || pending >= 0) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.ONE, gl.ONE);
      if (cache) {
        // 이동 전 좌표의 텍셀이 남아 있을 때 그 점에 닿은 선만 빼고 새 자리에서 다시 더한다.
        select(pending);
        setup(lines, cache.k, cache.tx, cache.ty, cache.steps);
        gl.uniform1f(lines.loc.amount, high ? 1 : 1 / 255);
        gl.blendEquation(gl.FUNC_REVERSE_SUBTRACT);
        drawLinks(local, related, cache.steps);
        gl.blendEquation(gl.FUNC_ADD);
        update(pending);
        drawLinks(local, related, cache.steps);
        cache.edited = true;
      } else {
        if (pending >= 0) update(pending);
        gl.clearColor(0, 0, 0, 0);
        gl.clear(gl.COLOR_BUFFER_BIT);
        setup(lines);
        gl.uniform1f(lines.loc.amount, high ? 1 : 1 / 255);
        drawLinks(whole, edges.length / 2);
        cache = { k, tx, ty, steps: segments };
        ratio = 1; dx = dy = 0;
      }
      pending = -1;
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    }
    select(focus);
    gl.disable(gl.BLEND);
    gl.useProgram(film.p);
    gl.uniform1f(film.loc.ratio, ratio);
    gl.uniform2f(film.loc.shift, dx, dy);
    gl.uniform1i(film.loc.lines, 1);
    gl.uniform1f(film.loc.factor, high ? 1 : 255);
    gl.uniform1f(film.loc.emphasis, picked >= 0 ? .42 : 1);
    gl.uniform3fv(film.loc.ink, dark ? [.78,.86,.94] : [.225,.31,.355]);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.enable(gl.BLEND);
    gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    setup(points);
    gl.uniform1f(points.loc.pixel, dpr);
    gl.uniform1f(points.loc.zoom, zoom);
    gl.uniform1i(points.loc.accent, 0);
    gl.uniform1i(points.loc.picked, picked);
    gl.drawArrays(gl.POINTS, 0, count);
    if (picked >= 0) {
      setup(bright);
      gl.uniform3fv(bright.loc.ink, dark ? [.27,.87,1] : [.01,.29,.43]);
      drawLinks(local, related);
      gl.useProgram(points.p);
      gl.uniform1i(points.loc.accent, 1);
      gl.drawElements(gl.POINTS, peers, gl.UNSIGNED_INT, 0);
    }
    if (!canvas.dataset.ready && gl.getError() !== gl.NO_ERROR) throw Error('WebGL 그리기 실패');
    canvas.dataset.ready = '1';
  }
  return { upload, move, resize, draw };
}
