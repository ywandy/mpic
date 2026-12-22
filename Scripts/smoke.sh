#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."

command -v ffmpeg >/dev/null || { echo '窗口测试需要 ffmpeg 创建本地视频样本。' >&2; exit 1; }
npm run build
work=$(mktemp -d /private/tmp/mpic-smoke.XXXXXX)
trap 'rm -rf "$work"' EXIT
export MPIC_TEST_DIRECTORY="$work/library"
export MPIC_DISABLE_UPDATE_CHECK=1
mkdir -p "$work/media/旅行/海边" "$work/media/.隐藏"
cp Tests/fixtures/exposure.jpg "$work/media/旅行/海边/日落.jpg"
cp Tests/fixtures/exposure.jpg "$work/media/01 灰阶.jpg"
ffmpeg -loglevel error -f lavfi -i 'smptebars=size=1280x720' -frames:v 1 "$work/media/02.png"
ffmpeg -loglevel error -f lavfi -i 'testsrc2=size=960x540:rate=24' -t 8 -c:v libx264 -pix_fmt yuv420p "$work/media/03.mp4"
ffmpeg -loglevel error -f lavfi -i 'color=c=0x234569:size=720x960' -frames:v 1 "$work/media/10.webp"
mkdir -p "$work/jpg" "$work/raw"
for n in $(seq -w 1 100); do
  cp Tests/fixtures/exposure.jpg "$work/jpg/$n.jpg"
done
for n in 001 002; do
  cp Tests/fixtures/exposure.jpg "$work/raw/$n.raw"
done
cargo run --locked --manifest-path src-tauri/Cargo.toml --release --features custom-protocol,smoke -- "$work/media/01 灰阶.jpg"

test -f "$work/jpg/001.jpg"
test -f "$work/raw/001.raw"
