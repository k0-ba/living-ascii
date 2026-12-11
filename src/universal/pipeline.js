// The universal pipeline: any frame in, characters out, three GPU passes.
//   1. lum   — structure luminance (from the frame, or from a geometry buffer
//              when the source knows its own 3D shape) plus the previous frame's,
//              for motion.
//   2. cells — one texel per character cell (two render targets, ping-ponged so
//              each frame can read the last one). Measures the cell's colour, its
//              shape vector, its structure tensor (edge direction, coherence,
//              energy) and Lucas–Kanade motion, then decides the glyph — with
//              hysteresis, so a character only changes when the new one is
//              clearly better. That is what keeps moving ASCII from crawling.
//   3. draw  — glyph from the atlas, coloured with upstream's per-cell solve
//              (strokes a step brighter, glow behind) so the frame keeps the
//              source's exposure.
// Modes: ramp (the usual brightness filter, the baseline), match (shape-matched
// ASCII), artist (edges shape-matched, flat areas sparse tone), stroke
// (upstream's oriented stroke glyphs, driven by measured structure and motion).
import * as THREE from 'three';
import { typeAtlas, strokeAtlas, SX, SY, BASE_RAMP, TONE, LINES } from './glyphs.js';

export const MODES = ['ramp', 'match', 'artist', 'stroke'];
const MODE_ID = { ramp: 0, match: 1, artist: 2, stroke: 3 };

const QUAD_VS = /* glsl */`
  out vec2 vUv;
  void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`;

const LUM_FS = /* glsl */`
  precision highp float;
  uniform sampler2D tSrc, tStruct;
  uniform bool uUseStruct, uSrcLinear, uInvert;
  in vec2 vUv;
  layout(location = 0) out vec4 oLum;
  float luma(vec3 c) { return dot(c, vec3(0.2126, 0.7152, 0.0722)); }
  void main() {
    vec3 c = texture(tSrc, vUv).rgb;
    if (uSrcLinear) c = pow(max(c, 0.0), vec3(1.0 / 2.2));
    float lc = luma(c);
    float ls = uUseStruct ? texture(tStruct, vUv).r : lc;
    if (uInvert) { lc = 1.0 - lc; ls = 1.0 - ls; }
    // r: what drives structure, g: tone for matching, b: (unused)
    oLum = vec4(ls, lc, 0.0, 1.0);
  }`;

function cellFS({ dims, rampN, toneN }) {
  return /* glsl */`
  precision highp float;
  precision highp int;
  uniform sampler2D tLum, tPrevLum, tSrc, tPrevA, tPrevB, tFeat;
  uniform bool uFirst, uSrcLinear;
  uniform vec2 uRes, uCell;
  uniform int uMode, uCount;
  uniform float uMaxCover, uContrast, uHyst, uEdge, uEdgeArt, uFlow, uSmooth, uLod;
  uniform int uRamp[${rampN}];
  uniform int uTone[${toneN}];
  uniform int uStrokeRamp, uBins;
  uniform int uSet[96];
  uniform int uSetN;
  layout(location = 0) out vec4 oA;   // rgb: cell colour, a: glyph index
  layout(location = 1) out vec4 oB;   // xy: smoothed doubled-angle direction, z: energy, w: speed
  const int SX = ${SX}, SY = ${SY}, D = ${dims};
  const float PI = 3.14159265;
  float luma(vec3 c) { return dot(c, vec3(0.2126, 0.7152, 0.0722)); }

  void main() {
    ivec2 cell = ivec2(gl_FragCoord.xy);
    ivec2 cw = ivec2(uCell);
    ivec2 o = cell * cw;
    ivec2 maxp = ivec2(uRes) - 1;
    vec4 prevA = texelFetch(tPrevA, cell, 0), prevB = texelFetch(tPrevB, cell, 0);

    float sub[D]; float cnt[D];
    for (int k = 0; k < D; k++) { sub[k] = 0.0; cnt[k] = 0.0; }
    vec3 csum = vec3(0.0), cmax = vec3(0.0);
    float lsum = 0.0;
    for (int y = 0; y < cw.y; y++) for (int x = 0; x < cw.x; x++) {
      ivec2 p = min(o + ivec2(x, y), maxp);
      vec3 c = texelFetch(tSrc, p, 0).rgb;
      if (uSrcLinear) c = pow(max(c, 0.0), vec3(1.0 / 2.2));
      csum += c; cmax = max(cmax, c);
      vec4 l = texelFetch(tLum, p, 0);
      int k = (y * SY / cw.y) * SX + (x * SX / cw.x);
      sub[k] += l.g; cnt[k] += 1.0; lsum += l.g;
    }
    // Structure tensor and motion, measured on a blurred copy (a mip level about
    // a third of a cell wide) over a window a little wider than the cell. Fine
    // texture — dirt, crowds, foliage — averages out; object edges remain, and
    // the blur lets Lucas–Kanade follow motions of several pixels per frame.
    float Jxx = 0.0, Jyy = 0.0, Jxy = 0.0, Bx = 0.0, By = 0.0;
    vec2 ctr = vec2(o) + uCell * 0.5;
    float st = exp2(uLod);
    for (int j = 0; j < 4; j++) for (int i = 0; i < 4; i++) {
      vec2 q = ctr + (vec2(i, j) - 1.5) * uCell * 0.4;
      float gx = (textureLod(tLum, (q + vec2(st, 0.0)) / uRes, uLod).r - textureLod(tLum, (q - vec2(st, 0.0)) / uRes, uLod).r) / (2.0 * st);
      float gy = (textureLod(tLum, (q + vec2(0.0, st)) / uRes, uLod).r - textureLod(tLum, (q - vec2(0.0, st)) / uRes, uLod).r) / (2.0 * st);
      float gt = textureLod(tLum, q / uRes, uLod).r - textureLod(tPrevLum, q / uRes, uLod).r;
      Jxx += gx * gx; Jyy += gy * gy; Jxy += gx * gy; Bx += gx * gt; By += gy * gt;
    }
    float n = float(cw.x * cw.y);
    vec3 col = mix(csum / n, cmax, 0.15);
    float m = lsum / n;
    float sd = 0.0;
    for (int k = 0; k < D; k++) { sub[k] /= max(cnt[k], 1.0); sd += (sub[k] - m) * (sub[k] - m); }
    sd = sqrt(sd / float(D));

    // edge / texture direction: perpendicular to the gradient, as a doubled angle
    float tr = Jxx + Jyy + 1e-9;
    vec2 dEdge = -vec2(Jxx - Jyy, 2.0 * Jxy) / tr;
    float coh = length(dEdge);
    float energy = tr / 16.0;
    // how much the tone changes across one cell: what separates an object edge from texture
    float edgeStep = sqrt(energy) * max(uCell.x, uCell.y);
    // Lucas–Kanade over the cell: v = -A⁻¹ b
    float det = Jxx * Jyy - Jxy * Jxy;
    vec2 v = det > 1e-14 ? -vec2(Jyy * Bx - Jxy * By, Jxx * By - Jxy * Bx) / det : vec2(0.0);
    float lmin = 0.5 * (tr - sqrt((Jxx - Jyy) * (Jxx - Jyy) + 4.0 * Jxy * Jxy)) / 16.0;
    float speed = min(length(v), 8.0);
    // where things move, strokes follow the motion (a streak) instead of the edge
    vec2 dMove = speed > 1e-3 ? vec2(v.x * v.x - v.y * v.y, 2.0 * v.x * v.y) / (speed * speed) : vec2(0.0);
    float mw = uFlow * smoothstep(0.6, 2.5, speed) * smoothstep(2e-6, 2e-5, lmin);
    vec2 dir = normalize(mix(dEdge, dMove * max(coh, 0.6), mw) + 1e-6) * max(mix(coh, 1.0, mw), 1e-3);
    if (!uFirst) dir = mix(prevB.xy, dir, uSmooth);

    int prevIdx = int(prevA.a + 0.5);
    int idx = 0;
    if (uMode == 0) {
      idx = uRamp[clamp(int(m * float(${rampN})), 0, ${rampN - 1})];
    } else if (uMode == 3) {
      float c2 = length(dir);
      float conf = c2 * smoothstep(uEdge * 0.25, uEdge, energy);
      float th = mod(0.5 * atan(dir.y, dir.x), PI);
      int bin = int(mod(floor(th / (PI / float(uBins)) + 0.5), float(uBins)));
      float vv = smoothstep(0.0, 0.8, m);
      if (conf > 0.3 && vv > 0.03) {
        int w = vv < 0.12 ? 0 : vv < 0.35 ? 1 : vv < 0.65 ? 2 : 3;
        idx = uStrokeRamp + w * uBins + bin;
      } else {
        idx = int(clamp(floor(pow(vv, 1.3) * float(uStrokeRamp)), 0.0, float(uStrokeRamp - 1)));
      }
    } else {
      bool isFlat = uMode == 2 && edgeStep < uEdgeArt;
      if (isFlat) {
        // sparse tone with a little hysteresis on the level
        float lv = m * float(${toneN});
        int prevLevel = -1;
        for (int t = 0; t < ${toneN}; t++) if (uTone[t] == prevIdx) prevLevel = t;
        int level = clamp(int(pow(m, 1.6) * float(${toneN})), 0, ${toneN - 1});
        lv = pow(m, 1.6) * float(${toneN});
        if (!uFirst && prevLevel >= 0 && abs(lv - (float(prevLevel) + 0.5)) < 0.5 + uHyst * 2.0) level = prevLevel;
        idx = uTone[level];
      } else if (uMode == 2) {
        // Contour: draw the edge, not the tone. Sample edge strength (gradient
        // magnitude, lightly blurred) at each sub-cell, and pick the line
        // character whose ink correlates best with where the edge runs.
        float e[D]; float em = 0.0;
        float lo = max(uLod - 1.0, 0.0), s1 = exp2(lo);
        for (int k = 0; k < D; k++) {
          vec2 q = vec2(o) + (vec2(float(k % SX), float(k / SX)) + 0.5) * uCell / vec2(float(SX), float(SY));
          float gx = textureLod(tLum, (q + vec2(s1, 0.0)) / uRes, lo).r - textureLod(tLum, (q - vec2(s1, 0.0)) / uRes, lo).r;
          float gy = textureLod(tLum, (q + vec2(0.0, s1)) / uRes, lo).r - textureLod(tLum, (q - vec2(0.0, s1)) / uRes, lo).r;
          e[k] = length(vec2(gx, gy)); em += e[k];
        }
        em /= float(D);
        float en = 0.0;
        for (int k = 0; k < D; k++) { e[k] -= em; en += e[k] * e[k]; }
        en = inversesqrt(max(en, 1e-12));
        float best = -1e9, prevScore = -1e9;
        for (int j = 0; j < uSetN; j++) {
          int g = uSet[j];
          float sc = 0.0;
          for (int k = 0; k < D; k++) sc += e[k] * en * texelFetch(tFeat, ivec2(k, g), 0).g;
          if (sc > best) { best = sc; idx = g; }
          if (g == prevIdx) prevScore = sc;
        }
        if (!uFirst && prevScore >= best - uHyst * 0.4) idx = prevIdx;
      } else {
        // shape matching: the cell's tone maps to the font's ink scale, its
        // deviations from that tone are what the glyph has to draw
        float t[D];
        for (int k = 0; k < D; k++) t[k] = clamp(m * uMaxCover + (sub[k] - m) * uContrast, 0.0, 1.0);
        float best = 1e9, prevScore = 1e9;
        for (int g = 0; g < uCount; g++) {
          float s = 0.0;
          for (int k = 0; k < D; k++) { float d = t[k] - texelFetch(tFeat, ivec2(k, g), 0).r; s += d * d; }
          if (s < best) { best = s; idx = g; }
          if (g == prevIdx) prevScore = s;
        }
        if (!uFirst && prevScore <= best * (1.0 + uHyst) + 0.002) idx = prevIdx;
      }
    }
    oA = vec4(col, float(idx));
    oB = vec4(dir, energy, speed);
  }`;
}

const DRAW_FS = /* glsl */`
  precision highp float;
  uniform sampler2D tCellA, tAtlas;
  uniform vec2 uCell;
  uniform float uCover[128];
  uniform int uStyle; // 0 colour on black, 1 mono, 2 paper
  uniform float uGlow;
  layout(location = 0) out vec4 oCol;
  float luma(vec3 c) { return dot(c, vec3(0.2126, 0.7152, 0.0722)); }
  void main() {
    vec2 fc = gl_FragCoord.xy;
    ivec2 cell = ivec2(floor(fc / uCell));
    ivec2 local = ivec2(fc) - cell * ivec2(uCell);
    vec4 A = texelFetch(tCellA, cell, 0);
    int idx = int(A.a + 0.5);
    float m = texelFetch(tAtlas, ivec2(idx * int(uCell.x) + local.x, local.y), 0).r;
    if (uStyle == 1) { oCol = vec4(vec3(0.82, 0.95, 0.84) * m, 1.0); return; }
    if (uStyle == 2) { oCol = vec4(mix(vec3(0.96, 0.94, 0.89), vec3(0.08, 0.08, 0.1), m), 1.0); return; }
    // upstream's colour solve: strokes take the cell's hue a step brighter, the
    // glow behind them makes up the rest so the cell averages to the source
    vec3 c = clamp(A.rgb, 0.0, 1.0);
    float l = luma(c), f = clamp(uCover[idx], 0.0, 0.999);
    float mx = max(c.r, max(c.g, c.b));
    vec3 hue = c / max(mx, 1e-4);
    float boost = mix(2.0, 1.3, smoothstep(0.2, 0.7, l));
    float gv = min(min(1.0, mx * boost), l / max(f * max(luma(hue), 1e-4), 1e-4));
    vec3 ink = hue * gv;
    float b = clamp((l - f * luma(ink)) / ((1.0 - f) * max(l, 1e-4)), 0.0, 1.0 / max(mx, 1e-4));
    // keep the glow low so the characters, not the cells, carry the picture
    b = min(b, uGlow);
    oCol = vec4(mix(c * b, ink, m), 1.0);
  }`;

const STYLE_ID = { color: 0, mono: 1, paper: 2 };

// opts: { W, H, mode, cell: [cw, ch] (type modes), style, flow, hyst, contrast, edge, srcLinear }
export function createPipeline(renderer, opts) {
  const { W, H } = opts;
  const stroke = opts.mode === 'stroke';
  const atlas = stroke ? strokeAtlas() : typeAtlas(opts.cell[0], opts.cell[1]);
  const cw = atlas.cw, ch = atlas.ch;
  const cols = Math.ceil(W / cw), rows = Math.ceil(H / ch);
  const half = { type: THREE.HalfFloatType, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, depthBuffer: false };
  // mipmapped, so the cell pass can read the structure at a blur matched to the cell
  const mip = { ...half, minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter, generateMipmaps: true };
  const lumRT = [new THREE.WebGLRenderTarget(W, H, mip), new THREE.WebGLRenderTarget(W, H, mip)];
  const cellRT = [0, 1].map(() => new THREE.WebGLRenderTarget(cols, rows, { ...half, type: THREE.FloatType, count: 2 }));

  const ramp = stroke ? [0] : [...BASE_RAMP].map((c) => atlas.index(c));
  const tone = stroke ? [0] : [...TONE].map((c) => atlas.index(c));
  const set = new Int32Array(96);
  const lines = stroke ? [] : [...LINES].map((c) => atlas.index(c));
  lines.forEach((g, i) => { set[i] = g; });
  const feat = stroke ? new THREE.DataTexture(new Float32Array(4), 1, 1, THREE.RGBAFormat, THREE.FloatType) : atlas.feat;
  const covers = new Float32Array(128);
  atlas.covers.forEach((c, i) => { covers[i] = c; });

  const mat = (fs, uniforms) => new THREE.ShaderMaterial({ glslVersion: THREE.GLSL3, vertexShader: QUAD_VS, fragmentShader: fs, uniforms, depthTest: false, depthWrite: false });
  const lumMat = mat(LUM_FS, {
    tSrc: { value: null }, tStruct: { value: null }, uUseStruct: { value: false },
    uSrcLinear: { value: !!opts.srcLinear }, uInvert: { value: opts.style === 'paper' },
  });
  const cellMat = mat(cellFS({ dims: SX * SY, rampN: ramp.length, toneN: tone.length }), {
    tLum: { value: null }, tPrevLum: { value: null }, tSrc: { value: null }, tPrevA: { value: null }, tPrevB: { value: null }, tFeat: { value: feat },
    uFirst: { value: true }, uSrcLinear: { value: !!opts.srcLinear },
    uRes: { value: new THREE.Vector2(W, H) }, uCell: { value: new THREE.Vector2(cw, ch) },
    uMode: { value: MODE_ID[opts.mode] }, uCount: { value: atlas.count },
    uMaxCover: { value: stroke ? 1 : atlas.maxCover }, uContrast: { value: opts.contrast ?? 1.6 },
    uHyst: { value: opts.hyst ?? 0.25 }, uEdge: { value: opts.edge ?? 0.00015 }, uEdgeArt: { value: opts.edgeArt ?? 0.08 },
    uFlow: { value: opts.flow ?? 1 }, uLod: { value: opts.lod ?? Math.max(0.5, Math.log2(Math.max(cw, ch) / 3.5)) },
    uSmooth: { value: opts.smooth ?? 0.45 },
    uRamp: { value: ramp }, uTone: { value: tone }, uSet: { value: set }, uSetN: { value: lines.length },
    uStrokeRamp: { value: atlas.ramp ?? 0 }, uBins: { value: atlas.bins ?? 8 },
  });
  const drawMat = mat(DRAW_FS, {
    tCellA: { value: null }, tAtlas: { value: atlas.tex }, uCell: { value: new THREE.Vector2(cw, ch) },
    uCover: { value: covers }, uStyle: { value: STYLE_ID[opts.style] ?? 0 }, uGlow: { value: opts.glow ?? 0.22 },
  });

  const scene = new THREE.Scene();
  const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), lumMat);
  quad.frustumCulled = false;
  scene.add(quad);
  const cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  const pass = (m, target) => { quad.material = m; renderer.setRenderTarget(target); renderer.render(scene, cam); };

  let frame = 0;
  return {
    cols, rows, cw, ch, atlas,
    reset() { frame = 0; },
    // src: colour texture; struct: optional texture whose .r drives structure
    render(src, struct = null, target = null) {
      const cur = frame % 2, prev = 1 - cur;
      lumMat.uniforms.tSrc.value = src;
      lumMat.uniforms.tStruct.value = struct;
      lumMat.uniforms.uUseStruct.value = !!struct;
      pass(lumMat, lumRT[cur]);
      const u = cellMat.uniforms;
      u.tLum.value = lumRT[cur].texture;
      u.tPrevLum.value = lumRT[frame === 0 ? cur : prev].texture;
      u.tSrc.value = src;
      u.tPrevA.value = cellRT[prev].textures[0];
      u.tPrevB.value = cellRT[prev].textures[1];
      u.uFirst.value = frame === 0;
      pass(cellMat, cellRT[cur]);
      drawMat.uniforms.tCellA.value = cellRT[cur].textures[0];
      pass(drawMat, target);
      frame++;
    },
  };
}
