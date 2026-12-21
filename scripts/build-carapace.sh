#!/usr/bin/env bash
# A local Carapace build for working on both repos at once: Carapace's own scripts/build-wasm.sh (the build its CI and
# releases use) from the ../carapace checkout (or $CARAPACE_DIR), installed into src/app/carapace/wasm. Its build-info.json has no release,
# so the verification page refuses it: ship a tagged release instead (scripts/fetch-carapace.sh).
set -euo pipefail

project_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
carapace_root="$(cd "${CARAPACE_DIR:-$project_root/../carapace}" && pwd)"  # CARAPACE_DIR: another checkout or worktree
output_dir="$project_root/src/app/carapace/wasm"
package_dir="$carapace_root/pkg"

"$carapace_root/scripts/build-wasm.sh" "$package_dir"
for f in carapace_wasm.js carapace_wasm.d.ts carapace_wasm_bg.wasm carapace_wasm_bg.wasm.d.ts; do install -m 0644 "$package_dir/$f" "$output_dir/$f"; done

# Which Carapace the bundled wasm was built from (read by the verification page generator and its freshness test).
commit="$(git -C "$carapace_root" rev-parse HEAD)"
dirty="$(git -C "$carapace_root" status --porcelain --untracked-files=no | grep -q . && echo true || echo false)"
sha="$(sha256sum "$output_dir/carapace_wasm_bg.wasm" | cut -d' ' -f1)"
printf '{ "release": null, "commit": "%s", "dirty": %s, "wasmSha256": "%s" }\n' "$commit" "$dirty" "$sha" > "$output_dir/build-info.json"
