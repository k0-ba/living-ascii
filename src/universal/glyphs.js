// Glyph sets for the universal pipeline.
//   typeAtlas(): printable ASCII drawn from a monospace font, plus each glyph's
//   shape vector (mean ink in an SX×SY grid of sub-cells) for shape matching.
//   strokeAtlas(): upstream's 5×7 stroke glyphs (8 angles × 4 weights) and dot ramp.
import * as THREE from 'three';
import { buildAtlas, BINS, WEIGHTS } from '../ascii.js';
import { RAMP, CELL_W, CELL_H } from '../font5x7.js';

export const SX = 4, SY = 6; // shape-vector grid per cell

export const PRINTABLE = Array.from({ length: 95 }, (_, i) => String.fromCharCode(32 + i)).join('');
// the usual brightness ramp of "ASCII filters", darkest → brightest
export const BASE_RAMP = ' .:-=+*#%@';
// sparse tone for flat areas in artist mode: never heavier than a light texture
export const TONE = ' .:';
// what artist mode draws contours with: the characters ASCII artists reach for
// when drawing a line
export const LINES = '_-/|\\()\'`.,~';

function featureTexture(vectors) {
  const n = vectors.length, dims = vectors[0].length;
  const data = new Float32Array(dims * n * 4);
  vectors.forEach((v, g) => {
    // r: raw mean ink per sub-cell; g: the same, zero-mean and unit-length, for
    // correlation (where the ink lies, whatever its amount)
    const mean = v.reduce((a, b) => a + b, 0) / dims;
    const norm = Math.hypot(...v.map((x) => x - mean)) || 1;
    v.forEach((x, k) => { data[(g * dims + k) * 4] = x; data[(g * dims + k) * 4 + 1] = (x - mean) / norm; });
  });
  const tex = new THREE.DataTexture(data, dims, n, THREE.RGBAFormat, THREE.FloatType);
  tex.minFilter = tex.magFilter = THREE.NearestFilter;
  tex.needsUpdate = true;
  return tex;
}

// Render each character into a cw×ch cell. Coverage is the antialiased alpha,
// stored bottom-up to match GL texture coordinates.
export function typeAtlas(cw, ch, chars = PRINTABLE, family = 'Menlo, "DejaVu Sans Mono", monospace') {
  const n = chars.length;
  const cv = document.createElement('canvas');
  cv.width = cw * n; cv.height = ch;
  const g = cv.getContext('2d', { willReadFrequently: true });
  // largest size whose advance fits the cell width and whose body fits the height
  let px = ch;
  for (; px > 4; px -= 0.25) {
    g.font = `${px}px ${family}`;
    const m = g.measureText('M');
    if (m.width <= cw * 0.98 && (m.fontBoundingBoxAscent + m.fontBoundingBoxDescent) <= ch * 1.08) break;
  }
  g.font = `${px}px ${family}`;
  g.textBaseline = 'alphabetic';
  g.fillStyle = '#fff';
  const m = g.measureText('M');
  const asc = m.fontBoundingBoxAscent, desc = m.fontBoundingBoxDescent;
  const base = Math.round((ch - (asc + desc)) / 2 + asc);
  for (let i = 0; i < n; i++) {
    const w = g.measureText(chars[i]).width;
    g.fillText(chars[i], i * cw + (cw - w) / 2, base);
  }
  const px4 = g.getImageData(0, 0, cv.width, ch).data;
  const W = cv.width;
  const data = new Uint8Array(W * ch * 4);
  const cover = (x, y) => px4[(y * W + x) * 4 + 3] / 255;
  for (let y = 0; y < ch; y++) for (let x = 0; x < W; x++) {
    const a = Math.round(cover(x, y) * 255), o = ((ch - 1 - y) * W + x) * 4;
    data[o] = data[o + 1] = data[o + 2] = data[o + 3] = a;
  }
  const tex = new THREE.DataTexture(data, W, ch, THREE.RGBAFormat);
  tex.minFilter = tex.magFilter = THREE.NearestFilter;
  tex.needsUpdate = true;

  // shape vectors: sub-cell mean ink (rows bottom-up, like the image cells)
  const vectors = [], covers = [];
  for (let i = 0; i < n; i++) {
    const v = new Array(SX * SY).fill(0), cnt = new Array(SX * SY).fill(0);
    let total = 0;
    for (let y = 0; y < ch; y++) for (let x = 0; x < cw; x++) {
      const a = cover(i * cw + x, ch - 1 - y);
      const k = Math.floor((y * SY) / ch) * SX + Math.floor((x * SX) / cw);
      v[k] += a; cnt[k]++; total += a;
    }
    vectors.push(v.map((s, k) => s / cnt[k]));
    covers.push(total / (cw * ch));
  }
  const index = (c) => chars.indexOf(c);
  return { tex, count: n, cw, ch, chars, covers, feat: featureTexture(vectors), maxCover: Math.max(...covers), index, fontPx: px };
}

export function strokeAtlas() {
  const a = buildAtlas();
  return { tex: a.tex, count: a.count, cw: CELL_W, ch: CELL_H, covers: a.covers, ramp: RAMP.length, bins: BINS, weights: WEIGHTS.length };
}
