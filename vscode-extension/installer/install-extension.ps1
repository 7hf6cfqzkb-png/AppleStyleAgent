param(
    [Parameter(Mandatory=$true)][string]$VsixPath
)

# Robust extension install: try the `code` CLI, and if it's not on PATH (or
# fails), fall back to manually extracting the vsix into the extensions dir.
# A .vsix is a zip whose "extension/" folder is the actual extension payload.

function Manual-Install([string]$vsix) {
    $tmp = Join-Path $env:TEMP ("vsix-" + [guid]::NewGuid().ToString("N"))
    try {
        Expand-Archive -LiteralPath $vsix -DestinationPath $tmp -Force
        $inner = Join-Path $tmp "extension"
        if (-not (Test-Path $inner)) { $inner = $tmp }

        # Derive the extension dir name from its package.json: publisher.name-version
        $pkg = Join-Path $inner "package.json"
        if (-not (Test-Path $pkg)) { throw "package.json not found inside vsix" }
        $j = Get-Content $pkg -Raw -Encoding utf8 | ConvertFrom-Json
        $extId = "$($j.publisher).$($j.name)-$($j.version)"

        # Default VS Code extensions dir; fall back to Insiders if only that exists.
        $extRoot = Join-Path $env:USERPROFILE ".vscode\extensions"
        $insRoot = Join-Path $env:USERPROFILE ".vscode-insiders\extensions"
        if (-not (Test-Path $extRoot) -and (Test-Path $insRoot)) { $extRoot = $insRoot }
        if (-not (Test-Path $extRoot)) { New-Item -ItemType Directory -Path $extRoot -Force | Out-Null }

        $dest = Join-Path $extRoot $extId
        if (Test-Path $dest) { Remove-Item $dest -Recurse -Force }
        New-Item -ItemType Directory -Path $dest -Force | Out-Null
        Copy-Item (Join-Path $inner "*") $dest -Recurse -Force

        Write-Host "Manually extracted to: $dest"
        return $true
    } finally {
        if (Test-Path $tmp) { Remove-Item $tmp -Recurse -Force -ErrorAction SilentlyContinue }
    }
}

# 1) Try the code CLI (handles marketplace metadata).
$codeCmd = Get-Command code -ErrorAction SilentlyContinue
if ($codeCmd) {
    Write-Host "Trying: code --install-extension ..."
    & code --install-extension $VsixPath --force
    if ($LASTEXITCODE -eq 0) { Write-Host "Installed via code CLI."; return }
    Write-Host "code CLI failed (exit $LASTEXITCODE) — falling back to manual extract."
} else {
    Write-Host "'code' not found on PATH — falling back to manual extract."
}

# 2) Manual extraction fallback.
$ok = Manual-Install -vsix $VsixPath
if ($ok) {
    Write-Host "Extension installed. Restart VS Code to activate."
} else {
    Write-Error "Failed to install the extension."
    exit 1
}
