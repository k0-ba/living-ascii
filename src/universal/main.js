// universal.html — any video, image or the 3D scene through the universal pipeline.
// URL parameters:
//   src=clips/ocean.mp4 | input/photo.jpg | 3d      (default: the 3D scene)
//   mode=ramp|match|artist|stroke                   (default artist; keys 1–4)
//   cell=8x14         character cell for the type modes (stroke is always 5×7)
//   style=color|mono|paper
//   geo=1             3D only: drive structure from normals instead of the picture
//   flow=1            strokes follow measured motion (0 to turn off)
//   hyst=0.25         how much better a new glyph must be before a cell changes
//   width=960         output width (height follows the source)
//   fps=24  frames=N  export length (default: the whole clip, or 8 s for 3D)
//   export=1          render every frame, encode out/<name>-<mode>.mp4
import * as THREE from 'three';
import { createPipeline } from './pipeline.js';
import { createScene3d } from './scene3d.js';

const q = new URLSearchParams(location.search);
const hud = document.getElementById('hud');
const src = q.get('src') || '3d';
const is3d = src === '3d';
const isVideo = /\.(mp4|webm|mov)$/i.test(src);
let mode = q.get('mode') || 'artist';
const style = q.get('style') || 'color';
const geo = is3d && q.get('geo') === '1';
const FPS = Number(q.get('fps') || 24);
const cell = (q.get('cell') || '8x14').split('x').map(Number);

async function loadSource() {
  if (is3d) return { w: 960, h: 540 };
  if (isVideo) {
    const v = document.createElement('video');
    v.src = `/${src}`; v.muted = true; v.loop = true; v.playsInline = true; v.preload = 'auto';
    await new Promise((r, j) => { v.onloadeddata = r; v.onerror = () => j(new Error(`can't load ${src}`)); });
    return { w: v.videoWidth, h: v.videoHeight, video: v };
  }
  const img = new Image();
  img.src = `/${src}`;
  await img.decode();
  return { w: img.naturalWidth, h: img.naturalHeight, img };
}

const s = await loadSource();
const even = (v) => Math.max(2, Math.round(v / 2) * 2);
const W = even(Number(q.get('width') || Math.min(960, s.w)));
const H = even((W * s.h) / s.w);
const canvas = document.getElementById('c');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, preserveDrawingBuffer: true });
renderer.setPixelRatio(1);
renderer.setSize(W, H, false);

let tex = null;
// VideoTexture, not Texture: three allocates immutable storage for plain textures, which a video upload can't fill
if (s.video) { tex = new THREE.VideoTexture(s.video); tex.minFilter = tex.magFilter = THREE.LinearFilter; tex.generateMipmaps = false; }
if (s.img) { tex = new THREE.Texture(s.img); tex.minFilter = THREE.LinearFilter; tex.generateMipmaps = false; tex.needsUpdate = true; }
const scene3d = is3d ? createScene3d(renderer, W, H) : null;

const make = () => createPipeline(renderer, {
  W, H, mode, cell, style, srcLinear: is3d,
  flow: Number(q.get('flow') ?? 1), hyst: Number(q.get('hyst') ?? 0.25),
  contrast: Number(q.get('contrast') ?? 1.6), edge: Number(q.get('edge') ?? (geo ? 0.000004 : 0.00015)), edgeArt: Number(q.get('edgeart') ?? 0.12), glow: Number(q.get('glow') ?? 0.22),
});
let pipe = make();

function step(t) {
  if (scene3d) {
    scene3d.render(t);
    pipe.render(scene3d.colorRT.texture, geo ? scene3d.structRT.texture : null);
  } else {
    pipe.render(tex);
  }
}

const name = (is3d ? '3d' : src.split('/').pop().replace(/\.[^.]+$/, '')) + `-${mode}` + (geo ? '-geo' : '') + (style !== 'color' ? `-${style}` : '') + (q.get('tag') ? `-${q.get('tag')}` : '');
const info = () => `${src} · ${mode}${geo ? ' (geometry)' : ''} · ${W}×${H} · ${pipe.cols}×${pipe.rows} cells`;

async function seekFrame(v, i) {
  v.currentTime = (i + 0.5) / FPS;
  await new Promise((r) => v.addEventListener('seeked', r, { once: true }));
  if (v.requestVideoFrameCallback) await Promise.race([new Promise((r) => v.requestVideoFrameCallback(r)), new Promise((r) => setTimeout(r, 120))]);
  tex.needsUpdate = true;
}

async function upload(url, body) {
  for (let a = 1; ; a++) {
    try { const r = await fetch(url, { method: 'POST', body }); if (r.ok) return r; throw new Error(`HTTP ${r.status}`); }
    catch (e) { if (a >= 5) throw e; await new Promise((r) => setTimeout(r, 300 * a)); }
  }
}

async function exportAll() {
  const total = Number(q.get('frames') || (s.video ? Math.floor(s.video.duration * FPS) : is3d ? 8 * FPS : 1));
  if (s.video) s.video.pause();
  pipe.reset();
  for (let i = 0; i < total; i++) {
    if (s.video) await seekFrame(s.video, i);
    step(i / FPS);
    const blob = await new Promise((r) => canvas.toBlob(r, 'image/png'));
    await upload(`/frame?tag=${name}&i=${i}`, blob);
    hud.textContent = `exporting ${name} · ${i + 1}/${total}`;
    document.title = `${i + 1}/${total}`;
  }
  hud.textContent = `encoding ${name}…`;
  const res = await (await fetch(`/encode?tag=${name}&fps=${FPS}`, { method: 'POST' })).json();
  if (res.code !== 0) throw new Error(`ffmpeg failed:\n${res.log}`);
  hud.textContent = `done → ${res.file}`;
  document.title = 'done';
}

if (q.get('export') === '1') {
  exportAll().catch((e) => { console.error(e); hud.textContent = String(e); document.title = 'failed'; });
} else {
  const MODES = ['ramp', 'match', 'artist', 'stroke'];
  addEventListener('keydown', (e) => {
    const k = Number(e.key);
    if (k >= 1 && k <= 4) { mode = MODES[k - 1]; pipe = make(); }
    if (e.key === ' ' && s.video) (s.video.paused ? s.video.play() : s.video.pause());
  });
  if (s.video) await s.video.play().catch(() => {});
  const t0 = performance.now();
  const tick = () => {
    if (tex && s.video) tex.needsUpdate = true;
    step((performance.now() - t0) / 1000);
    hud.textContent = `${info()} · keys 1–4: ramp match artist stroke`;
    requestAnimationFrame(tick);
  };
  tick();
}
