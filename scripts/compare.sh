#!/usr/bin/env bash
# Build labelled side-by-side comparison videos from the renders in out/.
# Needs an ffmpeg with drawtext (ffmpeg-static has it; Homebrew's 9.x may not).
#   bash scripts/compare.sh            -> out/compare/*.mp4
set -euo pipefail
cd "$(dirname "$0")/.."

FF=${FFMPEG:-./node_modules/ffmpeg-static/ffmpeg}
FONT=${FONT:-/System/Library/Fonts/Menlo.ttc}
OUT=out/compare
mkdir -p "$OUT"

# drawtext label in the top-left corner of a tile
label() { # $1 text
  local t=${1//:/\\:}
  echo "drawtext=fontfile=$FONT:text='$t':x=14:y=12:fontsize=22:fontcolor=white:box=1:boxcolor=black@0.72:boxborderw=8"
}

enc=(-c:v libx264 -preset slow -crf 20 -pix_fmt yuv420p -movflags +faststart -an)

# 2x2: original | ramp / contour | stroke   (landscape 960x540 tiles)
grid4() { # clip
  local c=$1
  "$FF" -y -v error \
    -i "clips/$c.webm" -i "out/$c-ramp.mp4" -i "out/$c-artist.mp4" -i "out/$c-stroke.mp4" \
    -filter_complex "
      [0:v]scale=960:540,fps=24,$(label "source")[a];
      [1:v]scale=960:540,$(label "ramp - brightness only (baseline)")[b];
      [2:v]scale=960:540,$(label "contour - outlines + sparse tone")[c];
      [3:v]scale=960:540,$(label "stroke - structure + motion flow")[d];
      [a][b][c][d]xstack=inputs=4:layout=0_0|w0_0|0_h0|w0_h0[v]" \
    -map "[v]" -shortest "${enc[@]}" "$OUT/$c.mp4"
  echo "  $OUT/$c.mp4"
}

# 1x4 row for the vertical clip (540x960 tiles)
row4() { # clip
  local c=$1
  "$FF" -y -v error \
    -i "clips/$c.webm" -i "out/$c-ramp.mp4" -i "out/$c-artist.mp4" -i "out/$c-stroke.mp4" \
    -filter_complex "
      [0:v]scale=540:960,fps=24,$(label "source")[a];
      [1:v]scale=540:960,$(label "ramp")[b];
      [2:v]scale=540:960,$(label "contour")[c];
      [3:v]scale=540:960,$(label "stroke")[d];
      [a][b][c][d]hstack=inputs=4[v]" \
    -map "[v]" -shortest "${enc[@]}" "$OUT/$c.mp4"
  echo "  $OUT/$c.mp4"
}

# 3D: image-driven vs geometry-driven, same scene
grid3d() {
  "$FF" -y -v error \
    -i out/3d-artist.mp4 -i out/3d-artist-geo.mp4 -i out/3d-stroke.mp4 -i out/3d-stroke-geo.mp4 \
    -filter_complex "
      [0:v]$(label "contour - from pixels")[a];
      [1:v]$(label "contour - from 3D normals")[b];
      [2:v]$(label "stroke - from pixels")[c];
      [3:v]$(label "stroke - from 3D normals")[d];
      [a][b][c][d]xstack=inputs=4:layout=0_0|w0_0|0_h0|w0_h0[v]" \
    -map "[v]" "${enc[@]}" "$OUT/3d.mp4"
  echo "  $OUT/3d.mp4"
}

# temporal hysteresis on vs off
flicker() {
  "$FF" -y -v error \
    -i out/dancers-artist-nohyst.mp4 -i out/dancers-artist.mp4 \
    -filter_complex "
      [0:v]$(label "no hysteresis")[a];
      [1:v]$(label "hysteresis 0.25")[b];
      [a][b]hstack=inputs=2[v]" \
    -map "[v]" "${enc[@]}" "$OUT/flicker.mp4"
  echo "  $OUT/flicker.mp4"
}

for c in ocean traffic cat bunny candles; do [ -f "out/$c-stroke.mp4" ] && grid4 "$c"; done
[ -f out/dancers-stroke.mp4 ] && row4 dancers
[ -f out/3d-stroke-geo.mp4 ] && grid3d
[ -f out/dancers-artist-nohyst.mp4 ] && flicker
