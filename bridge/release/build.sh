#!/usr/bin/env bash
# Builds the pysees-mcp downloads into dist/mcp: `build.sh bundle` (the one-file script), `build.sh sea` (this platform's executable,
# Node ≥ 25.5 for --build-sea), `build.sh mcpb` (the Claude Desktop bundle, with the Carapace CLI of the bundled wasm's release for each
# platform in server/carapace/<platform>-<arch>/; CARAPACE_DIR=<dir with those folders> uses local ones instead of downloading with gh).
# VERSION sets the version (default bridge/package.json's).
set -euo pipefail
cd "$(dirname "$0")/../.."
out=dist/mcp; mkdir -p "$out"
version=${VERSION:-$(node -p "require('./bridge/package.json').version")}
exe=pysees-mcp; [ "${OS:-}" = Windows_NT ] && exe=pysees-mcp.exe
case "${1:-}" in
  bundle)
    npx rolldown bridge/src/main.ts -p node -f cjs -o "$out/pysees-mcp.cjs" ;;
  sea)
    [ -f "$out/pysees-mcp.cjs" ] || "$0" bundle
    printf '{ "main": "%s", "output": "%s", "disableExperimentalSEAWarning": true, "useCodeCache": false, "useSnapshot": false }\n' "$out/pysees-mcp.cjs" "$out/$exe" > "$out/sea-config.json"
    node --build-sea "$out/sea-config.json"
    # macOS runs only signed code: an ad hoc signature (Gatekeeper still asks on first open of a download).
    if [ "$(uname)" = Darwin ]; then codesign --sign - --force "$out/$exe"; fi
    "$out/$exe" --help | head -1 ;;
  mcpb)
    [ -f "$out/pysees-mcp.cjs" ] || "$0" bundle
    stage="$out/mcpb"; rm -rf "$stage"; mkdir -p "$stage/server"
    cp "$out/pysees-mcp.cjs" "$stage/server/"
    if [ -n "${CARAPACE_DIR:-}" ]; then cp -r "$CARAPACE_DIR" "$stage/server/carapace"
    else
      release=$(node -p "require('./src/app/carapace/wasm/build-info.json').release")
      [ "$release" != null ] || { echo "The bundled wasm is a development build: fetch a Carapace release first (scripts/fetch-carapace.sh)." >&2; exit 1; }
      dl="$out/carapace-dl"; rm -rf "$dl"; mkdir -p "$dl"
      for pair in x86_64-pc-windows-msvc:win32-x64 aarch64-apple-darwin:darwin-arm64 x86_64-unknown-linux-gnu:linux-x64; do
        target=${pair%%:*} plat=${pair##*:}
        gh release download "$release" -R jchatkinson/carapace -p "carapace-cli-$release-$target.*" -D "$dl/$plat"
        (cd "$dl/$plat" && for f in *.zip *.tar.gz; do [ -f "$f" ] || continue; want=$(head -c 64 "$f.sha256" | tr 'A-F' 'a-f'); [ "$want" = "$(sha256sum "$f" | cut -c1-64)" ] || { echo "$f: checksum mismatch" >&2; exit 1; }
          case "$f" in *.zip) python3 -c "import zipfile,sys; zipfile.ZipFile(sys.argv[1]).extractall('.')" "$f" ;; *) tar xzf "$f" ;; esac; done)
        mkdir -p "$stage/server/carapace/$plat"
        find "$dl/$plat" -type f \( -name carapace -o -name carapace.exe \) -exec cp {} "$stage/server/carapace/$plat/" \;
        [ -n "$(ls "$stage/server/carapace/$plat")" ] || { echo "no carapace in the $target download" >&2; exit 1; }
      done
      chmod 755 "$stage"/server/carapace/*/carapace 2> /dev/null || true
    fi
    node -e "const m=require('./bridge/release/manifest.json'); m.version='$version'; require('fs').writeFileSync('$stage/manifest.json', JSON.stringify(m, null, 2))"
    rm -f "$out/pysees.mcpb"
    if command -v zip > /dev/null; then (cd "$stage" && zip -qr ../pysees.mcpb manifest.json server)
    else python3 -c "import shutil,sys; shutil.make_archive(sys.argv[1], 'zip', sys.argv[2])" "$out/pysees.mcpb" "$stage" && mv "$out/pysees.mcpb.zip" "$out/pysees.mcpb"; fi
    echo "$out/pysees.mcpb" ;;
  *) echo "usage: $0 bundle|sea|mcpb" >&2; exit 2 ;;
esac
