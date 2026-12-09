#!/usr/bin/env bash
# Installs a released Carapace wasm (a GitHub release of jchatkinson/carapace, made by its .github/workflows/release.yml)
# into src/app/carapace/wasm, checking the archive's SHA-256 and that the wasm is the one its build-info.json names.
# Usage: scripts/fetch-carapace.sh v0.2.0              (download the release)
#        scripts/fetch-carapace.sh path/to/carapace-wasm-v0.2.0.tar.gz   (an archive from scripts/package-wasm.sh, with its .sha256 beside it)
# Then regenerate the verification page (README, "Verification page").
set -euo pipefail

arg="${1:?usage: scripts/fetch-carapace.sh <tag | archive.tar.gz>}"
project_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
output_dir="$project_root/src/app/carapace/wasm"
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT

if [ -f "$arg" ]; then
  name="$(basename "$arg")"
  cp "$arg" "$work/$name"; cp "$arg.sha256" "$work/$name.sha256"
else
  name="carapace-wasm-$arg.tar.gz"
  base="https://github.com/jchatkinson/carapace/releases/download/$arg"
  curl -fsSL -o "$work/$name" "$base/$name"
  curl -fsSL -o "$work/$name.sha256" "$base/$name.sha256"
fi
(cd "$work" && sha256sum -c --quiet "$name.sha256")

mkdir "$work/x"
tar -xzf "$work/$name" -C "$work/x"
files=(carapace_wasm.js carapace_wasm.d.ts carapace_wasm_bg.wasm carapace_wasm_bg.wasm.d.ts build-info.json)
for f in "${files[@]}"; do [ -f "$work/x/$f" ] || { echo "error: the archive has no $f" >&2; exit 1; }; done
sha="$(sha256sum "$work/x/carapace_wasm_bg.wasm" | cut -d' ' -f1)"
grep -q "\"wasmSha256\": \"$sha\"" "$work/x/build-info.json" || { echo "error: the wasm does not match the archive's build-info.json" >&2; exit 1; }
grep -q '"dirty": false' "$work/x/build-info.json" || echo "warning: this archive was built from a Carapace tree with uncommitted changes" >&2

for f in "${files[@]}"; do install -m 0644 "$work/x/$f" "$output_dir/$f"; done
cat "$output_dir/build-info.json"
