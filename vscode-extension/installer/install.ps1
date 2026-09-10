# ============================================================================
# AgentGrap — universal Windows installer orchestrator (Approach B)
#
# The NSIS setup extracts the green package + vsix + helper scripts into a
# staging dir ($PLUGINSDIR) and runs THIS script. All detection, install,
# error-handling, logging and user prompts live here (not in NSIS), so the
# logic is easy to test and gives clear Chinese messages.
#
# Usage (called by installer.nsi):
#   powershell -NoProfile -ExecutionPolicy Bypass -File install.ps1
# Manual / testing:
#   powershell -NoProfile -ExecutionPolicy Bypass -File install.ps1 -DryRun
# ============================================================================

param(
    [switch]$DryRun,
    [string]$InstallDir = ""   # optional; if empty a folder picker is shown
)

$ErrorActionPreference = "Stop"
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing

# Staging dir = wherever this script was extracted (NSIS $PLUGINSDIR).
$Staging   = $PSScriptRoot
$BackendSrc = Join-Path $Staging "backend"
$VsixPath   = Get-ChildItem -Path $Staging -Filter "your-agent-*.vsix" -ErrorAction SilentlyContinue |
              Select-Object -First 1 -ExpandProperty FullName
$CfgScript  = Join-Path $Staging "configure-settings.ps1"
$ExtScript  = Join-Path $Staging "install-extension.ps1"

# install.log lives next to the installed backend (set once InstallDir known).
$script:LogFile = $null
$script:Results = New-Object System.Collections.Generic.List[object]

# ----------------------------------------------------------------------------
# Logging + UI helpers
# ----------------------------------------------------------------------------
function Write-Log {
    param([string]$Msg, [string]$Level = "INFO")
    $line = "[{0}][{1}] {2}" -f (Get-Date -Format "yyyy-MM-dd HH:mm:ss"), $Level, $Msg
    Write-Host $line
    if ($script:LogFile) { Add-Content -LiteralPath $script:LogFile -Value $line -Encoding UTF8 }
}

function Show-Info    { param([string]$T,[string]$M) [System.Windows.Forms.MessageBox]::Show($M,$T,[System.Windows.Forms.MessageBoxButtons]::OK,[System.Windows.Forms.MessageBoxIcon]::Information) | Out-Null }
function Show-Warn    { param([string]$T,$M) [System.Windows.Forms.MessageBox]::Show($M,$T,[System.Windows.Forms.MessageBoxButtons]::OK,[System.Windows.Forms.MessageBoxIcon]::Warning) | Out-Null }
function Show-Error   { param([string]$T,$M) [System.Windows.Forms.MessageBox]::Show($M,$T,[System.Windows.Forms.MessageBoxButtons]::OK,[System.Windows.Forms.MessageBoxIcon]::Error) | Out-Null }
function Confirm-YesNo {
    param([string]$T,[string]$M)
    $r = [System.Windows.Forms.MessageBox]::Show($M,$T,[System.Windows.Forms.MessageBoxButtons]::YesNo,[System.Windows.Forms.MessageBoxIcon]::Question)
    return ($r -eq [System.Windows.Forms.DialogResult]::Yes)
}

function Add-Result { param([string]$Name,[bool]$Ok,[string]$Detail="") $script:Results.Add([pscustomobject]@{Name=$Name;Ok=$Ok;Detail=$Detail}) }

# Run a step: log + catch. Returns $true/$false; caller decides abort vs degrade.
function Invoke-Step {
    param([string]$Name, [scriptblock]$Body)
    Write-Log "==> $Name"
    if ($DryRun) { Write-Log "    (dry-run) 将执行: $Name"; Add-Result $Name $true "(dry-run)"; return $true }
    try {
        & $Body
        Write-Log "    [OK] $Name" "OK"
        Add-Result $Name $true
        return $true
    } catch {
        Write-Log "    [FAIL] $Name : $($_.Exception.Message)" "FAIL"
        Add-Result $Name $false $_.Exception.Message
        return $false
    }
}

# ----------------------------------------------------------------------------
# Pre-flight: detect VS Code stable
# ----------------------------------------------------------------------------
function Find-VSCode {
    $localAppData = $env:LOCALAPPDATA
    $candidates = @(
        (Join-Path $localAppData "Programs\Microsoft VS Code\Code.exe"),
        (Join-Path $env:ProgramFiles "Microsoft VS Code\Code.exe"),
        (Join-Path ${env:ProgramFiles(x86)} "Microsoft VS Code\Code.exe")
    )
    foreach ($c in $candidates) { if ($c -and (Test-Path -LiteralPath $c)) { return $c } }
    # bin\code.cmd alongside any of the above (CLI signal)
    foreach ($c in $candidates) {
        if ($c) {
            $cmd = Join-Path (Split-Path $c) "bin\code.cmd"
            if (Test-Path -LiteralPath $cmd) { return $c }
        }
    }
    $inPath = Get-Command code -ErrorAction SilentlyContinue
    if ($inPath) { return $inPath.Source }
    return $null
}

# ----------------------------------------------------------------------------
# Pre-flight: running backend (file lock)
# ----------------------------------------------------------------------------
function Test-RunningBackend {
    $procs = Get-Process -Name "AgentGrap","agent-grap" -ErrorAction SilentlyContinue
    if (-not $procs) { return $true }
    $ok = Confirm-YesNo "AgentGrap 正在运行" "检测到 AgentGrap 正在运行，继续安装会因文件被占用而失败。`n`n是否自动关闭它并继续？"
    if ($ok) {
        $procs | Stop-Process -Force -ErrorAction SilentlyContinue
        Start-Sleep -Seconds 1
        return $true
    }
    return $false
}

# ----------------------------------------------------------------------------
# Pre-flight: OS / disk
# ----------------------------------------------------------------------------
function Test-Environment {
    $os = Get-CimInstance Win32_OperatingSystem
    $ver = [Version]$os.Version
    if ($ver.Major -lt 10) {
        Show-Warn "系统版本" "当前系统低于 Windows 10。AgentGrap 绿色包仅支持 Windows 10/11 x64，可能无法运行。"
    }
    if (-not [Environment]::Is64BitOperatingSystem) {
        Show-Warn "架构" "绿色包是 x64，当前系统为 32 位，可能无法运行。"
    }
    return $true
}

function Test-DiskSpace {
    param([string]$Dir)
    try {
        $root = [System.IO.Path]::GetPathRoot((Resolve-Path -LiteralPath (Split-Path $Dir -Parent) -ErrorAction SilentlyContinue))
        if (-not $root) { $root = ($Dir -replace "\\.*$","\") + "\" }
        $drive = Get-PSDrive ($root.TrimEnd('\')) -ErrorAction SilentlyContinue
        if ($drive -and $drive.Free) {
            $freeGB = [math]::Round($drive.Free / 1GB, 1)
            if ($freeGB -lt 0.6) {
                Show-Warn "磁盘空间" "目标盘剩余约 ${freeGB}GB，可能不足（后端约需 0.5GB）。建议清理后继续。"
            }
        }
    } catch { }
    return $true
}

# ----------------------------------------------------------------------------
# Directory selection + path validation
# ----------------------------------------------------------------------------
function Select-InstallDir {
    if ($InstallDir) { return $InstallDir }
    $dlg = New-Object System.Windows.Forms.FolderBrowserDialog
    $dlg.Description = "选择 AgentGrap 后端的安装目录"
    $dlg.SelectedPath = Join-Path $env:USERPROFILE "AgentGrap"
    $dlg.ShowNewFolderButton = $true
    if ($dlg.ShowDialog() -ne [System.Windows.Forms.DialogResult]::OK) { return $null }
    return $dlg.SelectedPath
}

function Test-InstallPath {
    param([string]$Dir)
    if ($Dir.Length -gt 200) {
        Show-Warn "路径过长" "所选路径超过 200 字符，可能导致部分深层文件安装失败。`n建议选择较浅的目录（如 D:\AgentGrap）。"
    }
    # Protected system dirs require admin; this installer runs as a normal
    # user and cannot write there. HARD BLOCK (not just a warning) so the
    # user picks a writable dir.
    $prot = @("$env:ProgramFiles", ${env:ProgramFiles(x86)}, "$env:SystemRoot")
    foreach ($p in $prot) {
        if ($p -and $Dir.StartsWith($p, [StringComparison]::OrdinalIgnoreCase)) {
            Show-Error "不能装到系统目录" "所选目录位于系统受保护位置：`n$Dir`n`n本安装器以普通用户运行，无法写入这里。请重新运行，选择用户目录，例如：`n  $env:USERPROFILE\AgentGrap`n  D:\AgentGrap"
            return $false
        }
    }
    return $true
}

# ----------------------------------------------------------------------------
# Execution steps
# ----------------------------------------------------------------------------
function Copy-Backend {
    param([string]$Dest)
    if (-not (Test-Path -LiteralPath $BackendSrc)) { throw "未找到后端源目录: $BackendSrc" }
    New-Item -ItemType Directory -Path $Dest -Force | Out-Null

    # Back up user-edited configs inside _internal before robocopy overwrites them
    $presetsBak = $null; $mcpBak = $null
    $presetsFile = Join-Path $Dest "_internal\presets\providerPresets.json"
    $mcpFile     = Join-Path $Dest "_internal\mcp\mcpServers.json"
    if (Test-Path -LiteralPath $presetsFile) { $presetsBak = Get-Content $presetsFile -Raw }
    if (Test-Path -LiteralPath $mcpFile)     { $mcpBak     = Get-Content $mcpFile -Raw }

    # Robocopy handles long paths, spaces, and unicode reliably; /E recurse.
    $rc = & robocopy $BackendSrc $Dest /E /NFL /NDL /NJH /NJS /NC /NS /NP
    if ($LASTEXITCODE -ge 8) { throw "复制后端失败 (robocopy exit $LASTEXITCODE)" }
    if (-not (Test-Path -LiteralPath (Join-Path $Dest "AgentGrap.exe"))) { throw "复制完成但未找到 AgentGrap.exe" }

    # Restore user-edited configs that robocopy just overwrote
    if ($presetsBak) {
        New-Item -ItemType Directory -Path (Split-Path $presetsFile) -Force | Out-Null
        Set-Content $presetsFile $presetsBak -NoNewline
        Write-Log ("    已保留用户配置: providerPresets.json")
    }
    if ($mcpBak) {
        New-Item -ItemType Directory -Path (Split-Path $mcpFile) -Force | Out-Null
        Set-Content $mcpFile $mcpBak -NoNewline
        Write-Log ("    已保留用户配置: mcpServers.json")
    }
}

function Copy-StateDirs {
    param([string]$Dest)
    # On first install, surface the entire .claude (settings.json, etc.) and
    # .memory. On REINSTALL, ALL user state is preserved — nothing is
    # overwritten.  Skills are only copied on first install; users manage
    # their own skills thereafter.
    foreach ($name in @('.claude', '.memory')) {
        $src = Join-Path $Dest "_internal\$name"
        $dst = Join-Path $Dest $name
        if (Test-Path -LiteralPath $dst) {
            # Already exists — preserve user state, skip.
            if ($name -eq '.claude') {
                Write-Log ("    .claude 已存在，保留用户状态（含 skills）")
            }
        } elseif (Test-Path -LiteralPath $src) {
            & robocopy $src $dst /E /NFL /NDL /NJH /NJS /NC /NS /NP | Out-Null
            Write-Log ("    已复制 " + $name + " 到安装目录顶层")
        }
    }
    # .env — only on first install, never overwrite user's API keys
    $envSrc = Join-Path $Dest "_internal\.env"
    $envDst = Join-Path $Dest ".env"
    if ((-not (Test-Path -LiteralPath $envDst)) -and (Test-Path -LiteralPath $envSrc)) {
        Copy-Item $envSrc $envDst
        Write-Log ("    已复制 .env 到安装目录顶层")
    } elseif (Test-Path -LiteralPath $envDst) {
        Write-Log ("    .env 已存在，保留用户配置")
    }
}

function Install-Extension {
    if (-not $VsixPath -or -not (Test-Path -LiteralPath $VsixPath)) { throw "未找到 vsix: $VsixPath" }
    & powershell -NoProfile -ExecutionPolicy Bypass -File $ExtScript -VsixPath $VsixPath
    if ($LASTEXITCODE -ne 0) { throw "扩展安装失败" }
}

function Set-BackendPath {
    param([string]$Dest)
    $exe = Join-Path $Dest "AgentGrap.exe"
    $out = & powershell -NoProfile -ExecutionPolicy Bypass -File $CfgScript -BackendPath $exe 2>&1
    foreach ($line in $out) { Write-Log ("    " + $line) }
    if ($LASTEXITCODE -ne 0) { throw "写入 backendPath 失败" }
    # Read back from the settings file to confirm the value actually landed.
    $settings = Join-Path $env:APPDATA 'Code\User\settings.json'
    if (Test-Path -LiteralPath $settings) {
        $check = (Get-Content -LiteralPath $settings -Raw -Encoding utf8 | ConvertFrom-Json).yourAgent.backendPath
        Write-Log ("    回读校验 backendPath = " + $check)
        if ($check -ne $exe) { throw "回读不一致：期望 [$exe]，实际 [$check]" }
    } else {
        throw "未找到 settings.json: $settings"
    }
}

function New-DesktopShortcut {
    param([string]$Dest)
    $exe  = Join-Path $Dest "AgentGrap.exe"
    $lnk  = Join-Path ([Environment]::GetFolderPath("Desktop")) "AgentGrap.lnk"
    $wsh  = New-Object -ComObject WScript.Shell
    $sc   = $wsh.CreateShortcut($lnk)
    $sc.TargetPath = $exe
    $sc.WorkingDirectory = $Dest
    $sc.IconLocation = $exe
    $sc.Save()
}

# ----------------------------------------------------------------------------
# Main
# ----------------------------------------------------------------------------
# ----------------------------------------------------------------------------
# Main — wrapped in try/catch so any uncaught exception shows a MessageBox
# instead of silently failing under nsExec::ExecToLog (which hides stderr).
# ----------------------------------------------------------------------------
try {
    Write-Log "=== AgentGrap 安装器启动 $(if($DryRun){'(DRY-RUN)'}) ==="

    # Pre-flight checks
    Test-Environment | Out-Null
    $vscode = Find-VSCode
    if ($vscode) {
        Write-Log "检测到 VS Code: $vscode"
    } else {
        $cont = Confirm-YesNo "未检测到 VS Code" "未检测到 VS Code（stable）。`n`n点『是』仍要安装独立后端（可用桌面快捷方式启动，但无 VS Code 集成）；`n点『否』请先安装 VS Code 后重新运行。"
        if (-not $cont) { Write-Log "用户取消（未装 VS Code）"; exit 0 }
    }
    if (-not (Test-RunningBackend)) { Write-Log "用户取消（AgentGrap 运行中）"; exit 0 }

    # Antivirus / SmartScreen heads-up (once)
    Show-Info "安全提示" "若 Windows SmartScreen 或杀毒软件拦截，请选择『仍要运行 / 允许』。`n绿色包为自包含程序，可能触发误报。"

    # Directory selection
    $dest = Select-InstallDir
    if (-not $dest) { Write-Log "用户取消（未选目录）"; exit 0 }
    if (-not (Test-InstallPath -Dir $dest)) { Write-Log "安装中止（目录不可写/受保护）"; exit 1 }
    Test-DiskSpace -Dir $dest | Out-Null
    Write-Log "安装目录: $dest"

    # Log file lives in the install dir from here on.
    New-Item -ItemType Directory -Path $dest -Force -ErrorAction SilentlyContinue | Out-Null
    $script:LogFile = Join-Path $dest "install.log"

    # Step C — backend (hard dependency: abort on fail)
    if (-not (Invoke-Step "复制后端到安装目录" { Copy-Backend -Dest $dest })) {
        Show-Error "安装失败" "后端复制失败，安装中止。`n详见: $($script:LogFile)"
        exit 1
    }

    # Surface .claude (settings.json + skills), .memory, and skills/ right after install.
    Invoke-Step "复制 .claude / .memory 到安装目录" { Copy-StateDirs -Dest $dest } | Out-Null

    # Create the user skills/ directory so users can drop their own skills
    # without touching .claude.  Mirrors what the backend does on first launch.
    $userSkillsDir = Join-Path $dest "skills"
    if (-not (Test-Path -LiteralPath $userSkillsDir)) {
        New-Item -ItemType Directory -Path $userSkillsDir -Force | Out-Null
        Write-Log "已创建 skills/ 目录"
    }

    # Clean up _internal source files that have been surfaced to the install
    # root, saving ~50 MB.  These are only needed during the copy step above.
    $internalClaude = Join-Path $dest "_internal\.claude"
    $internalMemory = Join-Path $dest "_internal\.memory"
    foreach ($d in @($internalClaude, $internalMemory)) {
        if (Test-Path -LiteralPath $d) {
            Remove-Item $d -Recurse -Force -ErrorAction SilentlyContinue
            Write-Log ("已清理 " + (Split-Path $d -Leaf) + " (内部副本)")
        }
    }

    # Record the install dir in the registry so the NSIS uninstaller can find it.
    try {
        New-Item -Path "HKCU:\Software\AgentGrap" -Force | Out-Null
        Set-ItemProperty -Path "HKCU:\Software\AgentGrap" -Name "InstallDir" -Value $dest
        Write-Log "已记录安装目录到注册表: $dest"
    } catch {
        Write-Log "记录安装目录到注册表失败: $($_.Exception.Message)" "WARN"
    }

    # Steps D/E/F — soft dependencies (degrade, keep going)
    $extOk = Invoke-Step "安装 VS Code 扩展" { Install-Extension }
    $cfgOk = Invoke-Step "写入 backendPath 配置" { Set-BackendPath -Dest $dest }
    $lnkOk = Invoke-Step "创建桌面快捷方式" { New-DesktopShortcut -Dest $dest }

    # Step G — license activation hint (never auto-activate)
    Show-Info "激活提示" "首次启动需要激活：`n`n1. 打开 AgentGrap 后会显示『机器码』`n2. 把机器码发给管理员换取 license`n3. 在激活界面粘贴 license 即可`n`n（每台电脑机器码唯一，需单独激活）"

    # Summary
    $lines = @("安装完成！","","后端目录: $dest","")
    foreach ($r in $script:Results) {
        $mark = if ($r.Ok) { "[OK]  " } else { "[!!]  " }
        $lines += "$mark $($r.Name)" + $(if ($r.Detail) { " — $($r.Detail)" })
    }
    $lines += ""
    if (-not $extOk) { $lines += "提示: 扩展未装上，但后端可用。可手动安装 vsix 或重跑安装器。" }
    if (-not $cfgOk) { $lines += "提示: backendPath 未写入。请在 VS Code 设置里手动填 yourAgent.backendPath = $(Join-Path $dest 'AgentGrap.exe')" }
    $lines += ""
    $lines += "下一步: 打开 VS Code → 左侧葡萄图标（若装了扩展），或双击桌面快捷方式。"
    Show-Info "AgentGrap 安装结果" ($lines -join "`n")

    Write-Log "=== 安装结束 ==="
    exit 0
} catch {
    # Top-level catch: any uncaught exception ends up here.
    # Show a MessageBox so the user knows WHY it failed (nsExec hides stderr).
    $errMsg  = $_.Exception.Message
    $errStack = $_.ScriptStackTrace
    Write-Log "=== 安装器异常退出 ===" "FAIL"
    Write-Log "错误: $errMsg" "FAIL"
    Write-Log "栈: $errStack" "FAIL"
    try {
        Show-Error "安装器异常" "安装过程中发生未预期错误：`n`n错误: $errMsg`n`n调用栈:`n$errStack`n`n日志: $($script:LogFile)"
    } catch {
        # MessageBox itself failed (e.g. System.Windows.Forms not available).
        # Last resort: write to a crash file the user can find.
        $crashFile = Join-Path $env:USERPROFILE "AgentGrap_install_crash.txt"
        $crashMsg = "AgentGrap installer crash at $(Get-Date)`n`nError: $errMsg`n`nStack:`n$errStack"
        Set-Content -LiteralPath $crashFile -Value $crashMsg -Encoding UTF8
    }
    exit 1
}
