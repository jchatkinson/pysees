#!/usr/bin/env bash
# Builds the pysees-mcp downloads into dist/mcp: `build.sh bundle` (the one-file script), `build.sh sea` (this platform's executable,
# Node ≥ 25.5 for --build-sea), `build.sh mcpb` (the Claude Desktop bundle). VERSION sets the version (default bridge/package.json's).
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
    node -e "const m=require('./bridge/release/manifest.json'); m.version='$version'; require('fs').writeFileSync('$stage/manifest.json', JSON.stringify(m, null, 2))"
    rm -f "$out/pysees.mcpb"
    if command -v zip > /dev/null; then (cd "$stage" && zip -qr ../pysees.mcpb manifest.json server)
    else python3 -c "import shutil,sys; shutil.make_archive(sys.argv[1], 'zip', sys.argv[2])" "$out/pysees.mcpb" "$stage" && mv "$out/pysees.mcpb.zip" "$out/pysees.mcpb"; fi
    echo "$out/pysees.mcpb" ;;
  *) echo "usage: $0 bundle|sea|mcpb" >&2; exit 2 ;;
esac
