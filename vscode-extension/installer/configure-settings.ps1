param([string]$BackendPath)

# Merge yourAgent.backendPath into VS Code's user settings.json without
# clobbering existing settings. Creates the file if missing.

$settings = Join-Path $env:APPDATA 'Code\User\settings.json'
$dir = Split-Path $settings
if (-not (Test-Path $dir)) { New-Item -ItemType Directory -Path $dir -Force | Out-Null }
if (-not (Test-Path $settings)) { '{}' | Out-File $settings -Encoding utf8 -NoNewline }

$raw = Get-Content $settings -Raw -Encoding utf8
if ([string]::IsNullOrWhiteSpace($raw)) { $raw = '{}' }
try { $j = $raw | ConvertFrom-Json } catch { $j = [PSCustomObject]@{} }

# Remove old flat key "yourAgent.backendPath" if it exists (legacy)
if ($j.PSObject.Properties.Name -contains 'yourAgent.backendPath') {
    $j.PSObject.Properties.Remove('yourAgent.backendPath')
    Write-Output "Cleaned legacy flat key: yourAgent.backendPath"
}

if (-not ($j.PSObject.Properties.Name -contains 'yourAgent')) {
    $j | Add-Member -NotePropertyName 'yourAgent' -NotePropertyValue ([PSCustomObject]@{})
}
# Add-Member is required to add/update a property on a ConvertFrom-Json
# PSCustomObject; plain ".backendPath = x" assignment does not reliably add
# a new nested property on Windows PowerShell 5.1.
if ($j.yourAgent.PSObject.Properties.Name -contains 'backendPath') {
    $j.yourAgent.backendPath = $BackendPath
} else {
    $j.yourAgent | Add-Member -NotePropertyName 'backendPath' -NotePropertyValue $BackendPath
}

($j | ConvertTo-Json -Depth 10) | Out-File $settings -Encoding utf8 -NoNewline
Write-Output "settings.json = $settings"
Write-Output "backendPath   = $BackendPath"
