# Results: the universal pipeline on six CC clips and a 3D scene

What was tested: the four modes from [`UNIVERSAL.md`](UNIVERSAL.md) on six short Creative Commons clips (8 s, 24 fps) and on a small 3D scene, all with the same colour treatment, 8×14 px cells for the type modes and 5×7 px for `stroke`. Stills are below; the full side-by-side videos are made locally with `bash scripts/compare.sh` (see "Reproduce").

## Short version

- **Geometry beats pixels.** On the 3D scene, strokes driven by the true surface normals flow along the tube of the knot and around the sphere. The same mode driven by the rendered pixels follows the texture stripes instead. This is the strongest result, and the reason depth estimation for real footage is the next step.
- **`stroke` is the best general-purpose mode.** Structure-tensor direction plus optical flow in moving areas reads well on every clip: the bird and branch, the sun's halo and the waves, the car outlines and lane lines. Its weakness is density: flat areas fill up with the dot ramp, so it looks like a texture, not a drawing.
  Caveat: `stroke` uses upstream's fixed 5×7 px atlas, so it gets about 3× more cells than the 8×14 type modes. A check with `contour` at `cell=5x7` on the bunny clip was still weaker than `stroke`, so the ranking holds, but the side-by-sides are not at equal resolution.
- **`contour` (artist) is the right idea, not there yet.** Clean outlines on simple subjects (3D, candles) and real negative space. On busy footage (traffic, dancers, cat) it turns into scattered `/ \ _ ~`, because each cell decides on its own and lines don't connect. On soft gradients (sunset sky) it draws almost nothing.
- **`ramp` is fine for high contrast on black** (the candles look like classic ASCII art) and flat and noisy everywhere else. It stays as the baseline.
- **`match` over all 95 printable characters is letter soup.** Matching each cell to the closest glyph bitmap picks `R`, `k`, `B` for blobs. Dropped from the comparisons; the code is kept as a negative result.
- **Hysteresis works.** A cell keeps its glyph unless the new one wins by 25%. Frame to frame, the contour mode goes from "everything reshuffles" to "only moving edges change" (see the hysteresis still).

## Stills

### 3D scene: pixels vs. geometry
![3D](img/3d.jpg)
Top: contour from pixels (reacts to the stripe texture) vs. from normals (clean silhouettes of the box and sphere). Bottom: strokes from pixels vs. from normals (strokes follow the surface).

### Big Buck Bunny bird (animation)
![bunny](img/bunny.jpg)

### Ocean sunset
![ocean](img/ocean.jpg)
Contour is almost empty on the smooth sky: correct by its own rule, but too little. Stroke finds the halo and the swell.

### Candles
![candles](img/candles.jpg)
High contrast on black: every mode works; ramp is the classic look.

### Traffic timelapse
![traffic](img/traffic.jpg)

### Cat
![cat](img/cat.jpg)
Low light, clutter, handheld: the hardest clip. Stroke is the only readable one.

### Dancers (vertical)
![dancers](img/dancers.jpg)

### Hysteresis on/off (two consecutive frames each)
![hysteresis](img/hysteresis.jpg)
Top: no hysteresis, frames 120 → 121. Bottom: hysteresis 0.25, same frames.

## What this says about "universal"

1. **Per-cell decisions are the ceiling.** Both the contour mode and shape matching decide each cell alone, so lines break into fragments. Human artists draw a line first and then pick the characters along it. The fix is a vector step before glyph choice: trace edges into polylines (or isophotes/flow lines), simplify them, then place characters along each line so neighbours agree. This is what Xu, Zhang & Wong (2010) do for still images; it has to be done with temporal tracking for video.
2. **Structure has to come from geometry, not texture.** The 3D test makes this concrete. For real footage that means estimated depth (Depth Anything V2 small runs in the browser) → normals → silhouettes, creases and isophote strokes. Texture should only drive colour.
3. **Different materials need different geometry.** Stroke suits hair, grass, water and fire (flowing, oriented). Contour suits rigid objects and figures. A per-region choice (by coherence, flow and depth discontinuity, or a segmentation model) would let a single frame use both.
4. **Negative space needs a tone policy, not a threshold.** Contour leaves gradients empty; stroke fills everything. A middle path: tone only where luminance is far from the paper colour, with a dither that is stable over time.

## Next experiments, in order

1. Depth Anything V2 → normals → run the existing `geo=1` path on real video.
2. Edge linking: connect contour cells into polylines and choose glyphs along the line, with hysteresis per line instead of per cell.
3. Per-region mode selection (stroke vs. contour vs. tone).
4. Sub-cell character sets (sextants, braille) as a "high resolution" option.

## Reproduce

```bash
npm install
npm start                       # http://localhost:5177
# preview: http://localhost:5177/universal.html?src=3d&mode=stroke&geo=1
```

Put the clips in `clips/` (gitignored) as 960-wide, 8 s, 24 fps all-intra VP9 WebM (`ffmpeg -i in -t 8 -r 24 -vf scale=960:-2 -c:v libvpx-vp9 -g 1 -crf 30 -b:v 0 -an clips/<name>.webm`). Then open `batch.html?jobs=src=clips/<name>.webm%26mode=stroke|…` to export each job to `out/<name>-<mode>.mp4`, and run `bash scripts/compare.sh` for the labelled side-by-side videos in `out/compare/`.

URL parameters: `src` (`3d`, a video or an image), `mode` (`ramp`, `match`, `artist`, `stroke`), `geo=1` (3D only), `cell=8x14`, `style` (`color`, `mono`, `paper`), `hyst`, `flow`, `edge`, `edgeart`, `glow`, `frames`, `export=1`, `tag`.

## Clips (all from Wikimedia Commons)

| Name | File | Licence |
|---|---|---|
| ocean | Ocean surface waves 06.ogv | CC0 |
| dancers | Beautiful Igbo cultural dancers.webm | CC0 |
| traffic | Congested traffic on the Dan Ryan Expy (10x timelapse) - April 2026.webm, by AlphaBeta135 | CC BY 4.0 |
| cat | Cat jumping backwards.webm, by Mary Qin | CC BY 3.0 |
| bunny | Big Buck Bunny 8 seconds bird clip.ogv, © Blender Foundation | CC BY 3.0 |
| candles | Synchronization-in-flickering-of-three-coupled-candle-flames-srep36145-s4.ogv, Okamoto K. et al., *Scientific Reports* 6, 36145 (2016) | CC BY 4.0 |

The stills in `docs/img/` are derived from these clips (trimmed, scaled, converted to ASCII) under the same licences.
