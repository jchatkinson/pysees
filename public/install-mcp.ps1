# Installs or updates pysees-mcp and the Carapace it runs (Windows x64), in PowerShell:
#   irm https://pysees.app/install-mcp.ps1 | iex
# Downloads the newest pysees-mcp release from GitHub ($env:PYSEES_MCP_VERSION = '0.1.1' for another), checks it against the release's
# SHA256SUMS and puts pysees-mcp.exe and carapace.exe in $env:PYSEES_MCP_DIR (default %LOCALAPPDATA%\pysees-mcp). A running companion keeps
# its old copy until it restarts. Also saves pysees.mcpb there, for updating the Claude Desktop extension (open it).
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$repo = 'jchatkinson/pysees'
$dir = if ($env:PYSEES_MCP_DIR) { $env:PYSEES_MCP_DIR } else { Join-Path $env:LOCALAPPDATA 'pysees-mcp' }

$version = $env:PYSEES_MCP_VERSION
if (-not $version) {
  # The newest pysees-mcp-v* release (the repository may publish other releases too).
  # Through a variable: Windows PowerShell 5.1 passes a JSON array down a pipeline as one object.
  $releases = Invoke-RestMethod "https://api.github.com/repos/$repo/releases?per_page=30"
  $tag = ($releases | Where-Object { $_.tag_name -like 'pysees-mcp-v*' } | Select-Object -First 1).tag_name
  if (-not $tag) { throw 'Could not find a pysees-mcp release on GitHub.' }
  $version = $tag -replace '^pysees-mcp-v', ''
}
$exe = Join-Path $dir 'pysees-mcp.exe'
if ((Test-Path $exe) -and ((& $exe --help 2>$null | Select-Object -First 1) -like "pysees-mcp ${version}:*")) {
  Write-Host "pysees-mcp $version is already installed in $dir."; return
}

$name = "pysees-mcp-$version-windows-x64"
$base = "https://github.com/$repo/releases/download/pysees-mcp-v$version"
$tmp = Join-Path ([IO.Path]::GetTempPath()) ([Guid]::NewGuid())
New-Item -ItemType Directory $tmp | Out-Null
try {
  Write-Host "Downloading pysees-mcp $version (windows-x64)..."
  foreach ($f in "$name.zip", 'SHA256SUMS', 'pysees.mcpb') { Invoke-WebRequest "$base/$f" -OutFile (Join-Path $tmp $f) -UseBasicParsing }
  $sums = Get-Content (Join-Path $tmp 'SHA256SUMS')
  foreach ($f in "$name.zip", 'pysees.mcpb') {
    $want = ($sums | Where-Object { $_ -match "\s\*?$([regex]::Escape($f))$" }) -replace '\s.*$', ''
    $have = (Get-FileHash (Join-Path $tmp $f) -Algorithm SHA256).Hash.ToLower()
    if (-not $want -or $want -ne $have) { throw "$f does not match the release's SHA256SUMS: not installed." }
  }
  Expand-Archive (Join-Path $tmp "$name.zip") $tmp -Force

  New-Item -ItemType Directory $dir -Force | Out-Null
  # A running program can't be overwritten on Windows but can be renamed: the old copy moves aside and goes next time.
  foreach ($f in 'pysees-mcp.exe', 'carapace.exe') {
    $target = Join-Path $dir $f
    Remove-Item "$target.old" -Force -ErrorAction SilentlyContinue
    if (Test-Path $target) { Move-Item $target "$target.old" -Force }
    Copy-Item (Join-Path $tmp "$name\$f") $target
  }
  Copy-Item (Join-Path $tmp "$name\README.md"), (Join-Path $tmp 'pysees.mcpb') $dir -Force
} finally { Remove-Item $tmp -Recurse -Force -ErrorAction SilentlyContinue }

Write-Host "Installed pysees-mcp $version and Carapace in $dir."
Write-Host "Claude Code:    claude mcp add pysees -- `"$exe`" mcp   (once; updates need nothing more)"
Write-Host "Claude Desktop: open $(Join-Path $dir 'pysees.mcpb') to update the extension, with Carapace program set to $(Join-Path $dir 'carapace.exe')"
