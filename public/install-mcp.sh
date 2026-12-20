#!/bin/sh
# Installs or updates pysees-mcp and the Carapace it runs (Linux x64, macOS arm64):
#   curl -fsSL https://pysees.app/install-mcp.sh | sh
# Downloads the newest pysees-mcp release from GitHub (PYSEES_MCP_VERSION=0.1.1 for another), checks it against the release's SHA256SUMS
# and puts pysees-mcp and carapace in ${PYSEES_MCP_DIR:-~/.local/share/pysees-mcp}. A running companion keeps its old copy until it
# restarts. Also saves pysees.mcpb there, for updating the Claude Desktop extension (open it).
set -eu
repo=jchatkinson/pysees
dir=${PYSEES_MCP_DIR:-${XDG_DATA_HOME:-$HOME/.local/share}/pysees-mcp}

case "$(uname -s)-$(uname -m)" in
  Linux-x86_64) platform=linux-x64 ;;
  Darwin-arm64) platform=macos-arm64 ;;
  *) echo "pysees-mcp has no build for $(uname -s) $(uname -m) yet." >&2; exit 1 ;;
esac
command -v curl > /dev/null || { echo "curl is needed." >&2; exit 1; }
sha() { if command -v sha256sum > /dev/null; then sha256sum "$1"; else shasum -a 256 "$1"; fi | cut -d' ' -f1; }

version=${PYSEES_MCP_VERSION:-}
if [ -z "$version" ]; then
  # The newest pysees-mcp-v* release (the repository may publish other releases too).
  version=$(curl -fsSL "https://api.github.com/repos/$repo/releases?per_page=30" | grep -o '"tag_name": *"pysees-mcp-v[^"]*"' | head -1 | sed 's/.*pysees-mcp-v//; s/"$//')
  [ -n "$version" ] || { echo "Could not find a pysees-mcp release on GitHub." >&2; exit 1; }
fi
if [ -x "$dir/pysees-mcp" ] && "$dir/pysees-mcp" --help 2> /dev/null | head -1 | grep -q "^pysees-mcp $version:"; then
  echo "pysees-mcp $version is already installed in $dir."; exit 0
fi

name=pysees-mcp-$version-$platform
base=https://github.com/$repo/releases/download/pysees-mcp-v$version
tmp=$(mktemp -d); trap 'rm -rf "$tmp"' EXIT
echo "Downloading pysees-mcp $version ($platform)..."
curl -fsSL -o "$tmp/$name.tar.gz" "$base/$name.tar.gz"
curl -fsSL -o "$tmp/SHA256SUMS" "$base/SHA256SUMS"
curl -fsSL -o "$tmp/pysees.mcpb" "$base/pysees.mcpb"
for f in "$name.tar.gz" pysees.mcpb; do
  want=$(grep " \*\{0,1\}$f\$" "$tmp/SHA256SUMS" | cut -d' ' -f1)
  [ -n "$want" ] && [ "$want" = "$(sha "$tmp/$f")" ] || { echo "$f does not match the release's SHA256SUMS: not installed." >&2; exit 1; }
done
tar xzf "$tmp/$name.tar.gz" -C "$tmp"

mkdir -p "$dir"
# A rename replaces a program even while it runs (the running one keeps the old file).
for f in pysees-mcp carapace; do
  cp "$tmp/$name/$f" "$dir/.$f.new" && chmod 755 "$dir/.$f.new" && mv -f "$dir/.$f.new" "$dir/$f"
done
cp "$tmp/$name/README.md" "$tmp/pysees.mcpb" "$dir/"
[ "$(uname -s)" = Darwin ] && xattr -d com.apple.quarantine "$dir/pysees-mcp" "$dir/carapace" 2> /dev/null || true

echo "Installed pysees-mcp $version and $("$dir/carapace" version 2> /dev/null | grep -o '"release": *"[^"]*"' | sed 's/.*"\(v[^"]*\)"/Carapace \1/' || echo Carapace) in $dir."
echo "Claude Code:    claude mcp add pysees -- \"$dir/pysees-mcp\" mcp   (once; updates need nothing more)"
echo "Claude Desktop: open $dir/pysees.mcpb to update the extension, with Carapace program set to $dir/carapace"
