#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."

app="dist/mpic.app"
icons=".build/mpic.iconset"
mkdir -p "$icons" "$app/Contents/MacOS" "$app/Contents/Resources"
for arch in arm64 x86_64; do
    swift build -c release --product mpic --arch "$arch"
    otool -L ".build/$arch-apple-macosx/release/mpic" | grep -F '/AVKit.framework/'
done
lipo -create .build/{arm64,x86_64}-apple-macosx/release/mpic -output "$app/Contents/MacOS/mpic"
swift Scripts/Icon.swift "$icons"
iconutil -c icns "$icons" -o "$app/Contents/Resources/mpic.icns"
cp Resources/Info.plist "$app/Contents/Info.plist"
plutil -lint "$app/Contents/Info.plist"
codesign --force --sign - "$app"
codesign --verify --strict --verbose=2 "$app"
ditto -c -k --keepParent "$app" dist/mpic-macOS-universal.zip
unzip -tq dist/mpic-macOS-universal.zip
lipo -archs "$app/Contents/MacOS/mpic"
du -sh "$app" dist/mpic-macOS-universal.zip
