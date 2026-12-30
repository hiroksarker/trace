#!/usr/bin/env bash
# Makes Trace.app and a DMG to install it from. Runs on a Mac with Apple silicon.
#   apps/mac/build.sh [version]        writes apps/mac/build/Trace-<version>.dmg
# Needs Apple's command line tools (xcode-select --install) and Go. Node and Postgres are downloaded
# at a fixed version and checked. Set TRACE_SIGN_ID to a "Developer ID Application: ..." identity to
# sign for other people's Macs; without it the app is signed for local use only. To have Apple notarize the DMG
# too, set TRACE_NOTARY_PROFILE to a profile saved with: xcrun notarytool store-credentials
set -euo pipefail
cd "$(dirname "$0")/../.."

VERSION=${1:-0.1.0}
NODE_VERSION=22.24.0
NODE_SHA256=f9ae3f7a1f6b2824904a30a5c9bb0b9cd9ef0d8fbc1f1c9545adaa5bc8f071b8
PG_VERSION=17.12.0-beta.19 # the npm package's own number; it holds Postgres 17.12
PG_SHA512=9JObUQ/ocZG31vGTi6dRppA98Y5SaYFs2xfyEtioMTs2V79aO+kb5l2U7ElnVNcmKr+/uXLzsVkAiNEwD81BMw==

[ "$(uname -sm)" = "Darwin arm64" ] || { echo "Run this on a Mac with Apple silicon." >&2; exit 1; }
for tool in go swiftc hdiutil iconutil codesign lipo; do
  command -v $tool > /dev/null || { echo "$tool is missing. Install Go and Apple's command line tools (xcode-select --install)." >&2; exit 1; }
done

build=$PWD/apps/mac/build
cache=$build/cache
app=$build/Trace.app
res=$app/Contents/Resources
rm -rf "$app" "$build/dmg" "$build/icon.iconset"
mkdir -p "$cache" "$app/Contents/MacOS" "$res/api"

step() { printf '\n== %s\n' "$1"; }
fetch() { # url, file
  [ -f "$cache/$2" ] || curl -fL --progress-bar -o "$cache/$2" "$1"
}

step "Node $NODE_VERSION and Postgres"
node_name=node-v$NODE_VERSION-darwin-arm64
fetch "https://nodejs.org/dist/v$NODE_VERSION/$node_name.tar.xz" node.tar.xz
echo "$NODE_SHA256  $cache/node.tar.xz" | shasum -a 256 -c - || { rm "$cache/node.tar.xz"; exit 1; }
fetch "https://registry.npmjs.org/@embedded-postgres/darwin-arm64/-/darwin-arm64-$PG_VERSION.tgz" postgres.tgz
[ "$(openssl dgst -sha512 -binary "$cache/postgres.tgz" | openssl base64 -A)" = "$PG_SHA512" ] || { echo "postgres.tgz is not the expected file" >&2; rm "$cache/postgres.tgz"; exit 1; }
rm -rf "$cache/node" "$cache/postgres"
mkdir -p "$cache/node" "$cache/postgres"
tar -xJf "$cache/node.tar.xz" -C "$cache/node" --strip-components 1
tar -xzf "$cache/postgres.tgz" -C "$cache/postgres" --strip-components 2 package/native
export PATH="$cache/node/bin:$PATH"

step "API, web app and browser runner"
(cd apps/api && npm ci --no-fund --no-audit && npm run build && npm run bundle) &
api_job=$!
(cd apps/runner && npm ci --no-fund --no-audit && npm run build) &
runner_job=$!
(cd apps/web && npm ci --no-fund --no-audit && npm run build)
wait $api_job
wait $runner_job
cp -R apps/api/dist-app "$res/api/dist"
cp apps/api/package.json "$res/api/"
cp -R apps/web/dist "$res/web"
# The runner with the part of Playwright that drives a browser, without its trace viewer and types, and what compares pictures.
mkdir -p "$res/runner/node_modules"
cp -R apps/runner/dist apps/runner/package.json "$res/runner/"
cp -R apps/runner/node_modules/{playwright-core,pixelmatch,pngjs} "$res/runner/node_modules/"
rm -rf "$res/runner/node_modules/playwright-core"/{types,bin,lib/vite}
cp -R db/migrations marketplace "$res/"
cp LICENSE "$res/"

step "Engine and window"
(cd services && CGO_ENABLED=0 GOOS=darwin GOARCH=arm64 go build -trimpath -ldflags="-s -w" -o "$app/Contents/MacOS/trace-engine" ./cmd/desktop)
swiftc -O -swift-version 5 -target arm64-apple-macos13.0 -o "$app/Contents/MacOS/Trace" apps/mac/main.swift
sed "s/VERSION/$VERSION/" apps/mac/Info.plist > "$app/Contents/Info.plist"

step "Only what runs"
cp "$cache/node/bin/node" "$res/node"
strip -x "$res/node" 2> /dev/null
cp "$cache/node/LICENSE" "$res/LICENSE-node"
# Postgres and just the libraries it asks for, without the half for Intel Macs.
mkdir -p "$res/postgres/bin" "$res/postgres/lib/postgresql"
cp -R "$cache/postgres/share" "$res/postgres/"
take() { # a file under postgres/, and everything it needs
  local from=$cache/postgres/$1 to=$res/postgres/$1 id lib
  [ -e "$to" ] && return
  # Several names for one library: keep one file and point the others at it.
  if [[ $1 = lib/*.dylib && $1 != lib/postgresql/* ]]; then
    id=$(basename "$(otool -arch arm64 -D "$from" | tail -n 1)")
    if [ "lib/$id" != "$1" ] && [ -e "$cache/postgres/lib/$id" ]; then
      take "lib/$id"
      ln -s "$id" "$to"
      return
    fi
  fi
  if lipo "$from" -verify_arch x86_64 2> /dev/null; then lipo "$from" -thin arm64 -output "$to"; else cp "$from" "$to"; fi
  chmod 755 "$to"
  strip -x "$to" 2> /dev/null || true
  for lib in $(otool -L "$to" | sed -n 's|^[[:space:]]*@rpath/\([^ ]*\).*|\1|p'); do take "lib/$lib"; done
}
for f in bin/postgres bin/initdb lib/postgresql/{plpgsql,pg_trgm,dict_snowball}.dylib; do take "$f"; done

step "Icon and signature"
mkdir -p "$build/icon.iconset"
for s in 16 32 128 256 512; do
  sips -z $s $s apps/mac/icon.png --out "$build/icon.iconset/icon_${s}x$s.png" > /dev/null
  sips -z $((s * 2)) $((s * 2)) apps/mac/icon.png --out "$build/icon.iconset/icon_${s}x$s@2x.png" > /dev/null
done
iconutil -c icns -o "$res/Trace.icns" "$build/icon.iconset"
rm -rf "$build/icon.iconset"
sign() {
  if [ -n "${TRACE_SIGN_ID:-}" ]; then codesign --force --timestamp --options runtime --sign "$TRACE_SIGN_ID" "$@"; else codesign --force --sign - "$@"; fi
}
find "$res/postgres" -type f \( -name '*.dylib' -o -path '*/bin/*' \) | while read -r f; do sign "$f"; done
sign --entitlements apps/mac/node.entitlements "$res/node"
sign "$app/Contents/MacOS/trace-engine"
sign --entitlements apps/mac/app.entitlements "$app"
codesign --verify --deep --strict "$app"

step "DMG"
mkdir "$build/dmg"
cp -R "$app" "$build/dmg/"
ln -s /Applications "$build/dmg/Applications"
dmg=$build/Trace-$VERSION.dmg
rm -f "$dmg"
hdiutil create -volname Trace -srcfolder "$build/dmg" -fs HFS+ -format ULMO "$dmg" > /dev/null
rm -rf "$build/dmg"
if [ -n "${TRACE_SIGN_ID:-}" ]; then
  sign "$dmg"
  if [ -n "${TRACE_NOTARY_PROFILE:-}" ]; then
    step "Notarizing (Apple takes a few minutes)"
    xcrun notarytool submit "$dmg" --keychain-profile "$TRACE_NOTARY_PROFILE" --wait
    xcrun stapler staple "$dmg" # fails unless Apple accepted it
  fi
fi
# After signing and stapling, which change the file.
(cd "$build" && shasum -a 256 "$(basename "$dmg")" > "$(basename "$dmg").sha256")
echo "$dmg"
du -sh "$app" | awk '{print "installed: " $1}'
echo "download:  $(($(stat -f %z "$dmg") / 1000000)) MB"
