#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."

export MACOSX_DEPLOYMENT_TARGET=14.0
if [[ -z "${RUSTC:-}" && -x "$PWD/.build/rust-cross/toolchain/bin/rustc" ]]; then
    export RUSTC="$PWD/.build/rust-cross/toolchain/bin/rustc"
fi
npm run tauri -- build --target universal-apple-darwin --bundles app --ci -- --locked
app="src-tauri/target/universal-apple-darwin/release/bundle/macos/mpic.app"
plutil -lint "$app/Contents/Info.plist"
lipo "$app/Contents/MacOS/mpic" -verify_arch arm64 x86_64
if [[ -z "${APPLE_SIGNING_IDENTITY:-}" ]]; then codesign --force --sign - "$app"; fi
codesign --verify --strict --verbose=2 "$app"

mkdir -p dist
dmg="dist/mpic-macOS-universal.dmg"
staging=$(mktemp -d "$PWD/dist/.mpic-dmg.XXXXXX")
trap 'rm -rf "$staging"' EXIT
mkdir "$staging/contents"
ditto "$app" "$staging/contents/mpic.app"
ditto -c -k --keepParent "$app" "$staging/mpic.zip"
unzip -tq "$staging/mpic.zip"
ln -s /Applications "$staging/contents/Applications"
hdiutil create -quiet -volname mpic -fs HFS+ -format UDZO -srcfolder "$staging/contents" "$staging/mpic.dmg"
hdiutil verify -quiet "$staging/mpic.dmg"
if [[ -d dist/mpic.app ]]; then mv dist/mpic.app "$staging/previous.app"; fi
mv "$staging/contents/mpic.app" dist/mpic.app
mv -f "$staging/mpic.zip" dist/mpic-macOS-universal.zip
mv -f "$staging/mpic.dmg" "$dmg"

lipo -archs dist/mpic.app/Contents/MacOS/mpic
du -sh dist/mpic.app dist/mpic-macOS-universal.zip "$dmg"
