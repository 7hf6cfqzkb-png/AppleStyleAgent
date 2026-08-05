@echo off
rem Fallback restore script: renames *.py.txt / *.c.txt / *.h.txt / *.mdl.txt
rem back to their original extensions by stripping the trailing .txt.
rem No hash verification here - use restore_txt.ps1 when PowerShell is allowed.
setlocal
cd /d "%~dp0"
set /a count=0
set /a errors=0
for /r %%f in (*.py.txt *.c.txt *.h.txt *.mdl.txt) do (
    move /y "%%f" "%%~dpnf" >nul
    if errorlevel 1 (
        echo FAILED: %%f
        set /a errors+=1
    ) else (
        set /a count+=1
    )
)
echo.
echo RESTORE COMPLETE: %count% file(s) restored, %errors% failure(s).
echo NOTE: this fallback script does NOT verify hashes.
pause
