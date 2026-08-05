<#
.SYNOPSIS
    还原迁移过来的 .txt 副本为原始格式（.py/.c/.h/.mdl）。

.DESCRIPTION
    本项目的 .py/.c/.h/.mdl 文件在源机器上被透明加密，迁移前已用
    export_encrypted_to_txt.py 导出为并排的 <文件名>.<扩展名>.txt。
    本脚本按 _migration_manifest.txt 逐个校验（大小 + SHA256），
    校验通过才把 txt 改名覆盖回原文件；不一致则跳过并报告。
    找不到清单时退化为直接按通配符还原（无校验，会有警告）。

.PARAMETER ProjectDir
    项目根目录，默认为脚本所在目录。

.PARAMETER NoPause
    结束时不等待按键（自动化测试用）。

.EXAMPLE
    powershell -ExecutionPolicy Bypass -File restore_txt.ps1
#>
param(
    [string]$ProjectDir = $PSScriptRoot,
    [switch]$NoPause
)

$ErrorActionPreference = "Stop"
$manifestPath = Join-Path $ProjectDir "_migration_manifest.txt"
$success = 0
$failed = 0
$missing = 0

function Restore-One([string]$TxtPath) {
    $target = $TxtPath -replace '\.txt$', ''
    Move-Item -LiteralPath $TxtPath -Destination $target -Force
}

if (Test-Path -LiteralPath $manifestPath) {
    Write-Host "按清单还原：$manifestPath"
    foreach ($line in (Get-Content -LiteralPath $manifestPath -Encoding UTF8)) {
        if ([string]::IsNullOrWhiteSpace($line) -or $line.StartsWith("#")) { continue }
        $parts = $line -split "`t"
        if ($parts.Count -ne 3) {
            Write-Host "  [失败] 清单行格式错误：$line"
            $failed++
            continue
        }
        $rel = $parts[0]; $expectedSize = [long]$parts[1]; $expectedHash = $parts[2].ToLower()
        $txtPath = Join-Path $ProjectDir ($rel -replace '/', '\')
        if (-not (Test-Path -LiteralPath $txtPath)) {
            Write-Host "  [缺失] $rel"
            $missing++
            continue
        }
        $file = Get-Item -LiteralPath $txtPath
        if ($file.Length -ne $expectedSize) {
            Write-Host "  [失败] 大小不符 $rel（期望 $expectedSize，实际 $($file.Length)）"
            $failed++
            continue
        }
        $actualHash = (Get-FileHash -LiteralPath $txtPath -Algorithm SHA256).Hash.ToLower()
        if ($actualHash -ne $expectedHash) {
            Write-Host "  [失败] SHA256 不符 $rel（文件可能在传输中损坏或被篡改）"
            $failed++
            continue
        }
        try {
            Restore-One $txtPath
            $success++
        } catch {
            Write-Host "  [失败] 还原出错 $rel：$($_.Exception.Message)"
            $failed++
        }
    }
} else {
    Write-Host "警告：未找到清单 $manifestPath —— 退化为无校验直接还原。"
    $files = Get-ChildItem -Path (Join-Path $ProjectDir '*') -Recurse -File -Include *.py.txt,*.c.txt,*.h.txt,*.mdl.txt
    foreach ($file in $files) {
        try {
            Restore-One $file.FullName
            $success++
        } catch {
            Write-Host "  [失败] 还原出错 $($file.FullName)：$($_.Exception.Message)"
            $failed++
        }
    }
}

Write-Host ""
Write-Host "还原完成：成功 $success，失败 $failed，缺失 $missing"
if ($failed -gt 0 -or $missing -gt 0) {
    Write-Host "注意：有文件未还原，请检查上方 [失败]/[缺失] 明细。"
}
if (-not $NoPause) {
    Read-Host "按回车键退出"
}
