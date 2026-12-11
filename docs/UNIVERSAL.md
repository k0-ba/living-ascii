# Towards a universal living-ascii

Fork notes. Upstream: [yusen-dev/living-ascii](https://github.com/yusen-dev/living-ascii) by Yusen (MIT). This branch (`universal`) asks one question: **can the idea that makes living-ascii beautiful work on any image or video, not just grass in the wind?**

## What living-ascii actually does right

It never quantises pixels. It first rebuilds the picture as **geometry** (160k strands with a direction, a length and a colour), moves the geometry, and only then picks characters: each 5×7 cell reads the *heading* of the strands under it and draws a stroke turned that way. The characters describe structure, not brightness.

That is the general lesson: **ASCII art is an abstraction step, not a resampling step.** A human ASCII artist does three things a pixel filter never does:

1. **Outlines first.** Contours become `_ / \ | ( ) ' ,`, chosen for the line they draw.
2. **Negative space.** Flat, light areas are left empty. Tone is suggested, not filled.
3. **Stable choices.** A character stays put until the shape under it really changes. Brightness-ramp filters re-decide every cell every frame, which is why moving ASCII turns into crawling noise.

Grass works so well upstream because its geometry (long thin strands with one direction) matches the glyphs (strokes with one direction). For other subjects we need other geometry, or a way to measure it.

## Ideas, from cheapest to most ambitious

### A. Measure structure instead of simulating it (any image or video)
- **Structure tensor everywhere.** Upstream already computes it once for the still image. Run it on every video frame on the GPU: the orientation of edges and texture becomes the stroke direction, the coherence decides stroke vs. dot, the energy decides the weight. This is "living-ascii for any footage", without the strand simulation.
- **Optical flow as the wind.** Upstream fakes motion with periodic noise. In video the motion is real: per-cell Lucas–Kanade flow gives a direction, so fast-moving areas can draw motion streaks (`- ~ =` along the flow) instead of flickering.

### B. Pick characters by shape, not by brightness
- **Shape matching.** Sample each cell as a small luminance pattern (e.g. 3×5) and choose the character whose rendered bitmap matches it best, after a little local contrast boost. A diagonal edge through a cell then becomes `/`, a blob becomes `o`, a top edge becomes `"` or `‾`. (Prior art: Xu, Zhang & Wong, *Structure-based ASCII Art*, SIGGRAPH 2010; Acerola's edge-aware ASCII shader.)
- **Layered like an artist.** Edge cells use shape matching over the whole character set; flat cells use a sparse tone set (` .:`) so light areas stay empty. One threshold (edge energy) separates the layers.
- **Hysteresis.** A cell keeps its previous character unless a new one is better by a clear margin, and orientations are smoothed over time. This alone removes most of the "blur of noise".

### C. Use 3D when we have it
- **Geometry buffers.** For 3D scenes (product shots, game captures, generated video) render normals and depth alongside colour. Then:
  - silhouettes and creases come from depth/normal discontinuities, crisp and noise-free, independent of texture;
  - shading strokes run along **isophotes** (lines of equal lighting) or principal curvature, the way pen-and-ink hatching follows a surface (Hertzmann & Zorin, *Illustrating smooth surfaces*, 2000);
  - texture can be ignored for structure and used only for colour.
- **Estimated depth for real footage.** A monocular depth model (Depth Anything V2 small runs in the browser via ONNX / transformers.js) gives an approximate depth map for any video, which turns into normals and silhouettes for the same path. Not built yet; it's the natural next step.

### D. Rebuild other subjects as their own geometry
Living-ascii's trick (rebuild as geometry, then draw) generalises if each material gets a geometry that matches its motion:

| Subject | Geometry | Characters |
|---|---|---|
| Grass, fur, hair, wheat | strands (upstream) | oriented strokes |
| Water, waves | ribbons along the wave crests, advected by flow | `~ - _ ,` |
| Fire, smoke | rising particles with turbulence | `' ^ , . *` |
| Rigid objects, buildings | edges and planes (line detection) | `| _ / \` and box drawing |
| Faces, figures | contour lines from segmentation + sparse tone | `( ) / \ _ .` plus `o @` accents |
| Crowds, leaves, rain | particles | `. ' , :` |

A segmentation model (SAM, or simple texture statistics: coherence, flow divergence) could choose the geometry per region.

### E. Character sets as resolution, not only style
- **Sub-cell blocks.** Quadrants `▘▝▖▗▚▞` and sextants give 2×2 or 2×3 sub-pixel shape per cell; braille gives 2×4 dots. Good for small text sizes.
- **Box drawing** `─│╭╮╰╯┼` for rigid geometry.
- **Classic printable ASCII** (95 characters) for the most "artist-like" look.

### F. Colour
Keep upstream's per-cell colour solve (ink a step brighter, glow behind so the cell averages back to the image) or quantise to an ANSI 16/256 palette for terminal output.

## What this branch builds (v1)

`universal.html` (served by `npm start`): a GPU pipeline for video and images, plus a 3D scene, with these modes:

| Mode | What it does |
|---|---|
| `ramp` | the common grid filter (brightness → ` .:-=+*#%@`), kept as the baseline to beat |
| `match` | shape-matched printable ASCII with temporal hysteresis |
| `artist` (contour) | cells that cross an edge pick a line character (`_ - / \ ( ) . , ~` and the bar) by correlating the cell's edge-strength map with each glyph's ink; flat cells get sparse tone (` .:`) so they stay empty; hysteresis |
| `stroke` | upstream's 32 stroke glyphs, oriented by the frame's structure tensor and by optical flow where things move |

Every mode uses the same colour treatment, so comparisons are fair. The `3d` source renders a lit scene and a second buffer shaded only from the true surface normals (no texture, black background). With `geo=1` that buffer drives the structure, to show what known geometry adds.

See `docs/RESULTS.md` for side-by-side videos and what worked.
