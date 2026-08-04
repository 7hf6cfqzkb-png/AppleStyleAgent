!include "MUI2.nsh"

Name "Your Agent"
OutFile "YourAgent-Setup.exe"
Unicode true
RequestExecutionLevel user
ShowInstDetails show

; Thin-shell approach: NSIS only self-extracts the payload into $PLUGINSDIR
; and hands control to install.ps1, which does ALL detection / install /
; error-handling / logging (see 2026-08-05-universal-installer-design.md).

; ---- Pages (no MUI_PAGE_DIRECTORY - install.ps1 shows its own picker) ----
!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_PAGE_FINISH
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "English"

Section "Install" SecMain
  ; Extract the green package into $PLUGINSDIR\backend\ (install.ps1 reads
  ; it via $PSScriptRoot\backend). ~460 MB uncompressed.
  SetOutPath "$PLUGINSDIR\backend"
  SetOverwrite ifnewer
  File /r /x ".claude" /x ".memory" /x ".your_agent" /x "logs" "..\..\dist\your-agent\*.*"

  ; Small extension + helper scripts go to the staging root.
  SetOutPath "$PLUGINSDIR"
  File "..\your-agent-0.2.6.vsix"
  File "configure-settings.ps1"
  File "install-extension.ps1"
  File "install.ps1"

  ; Hand control to the orchestrator. ExecWait = synchronous, so $PLUGINSDIR
  ; stays valid for the whole run. -STA is required so the WinForms
  ; FolderBrowserDialog (directory picker) works reliably; in the default MTA
  ; it can misbehave and return the default path instead of the user's choice.
  DetailPrint "Running install.ps1 orchestrator..."
  nsExec::ExecToLog 'powershell.exe -NoProfile -STA -ExecutionPolicy Bypass -File "$PLUGINSDIR\install.ps1"'

  ; install.ps1 recorded the chosen install dir in the registry. Read it back
  ; and drop the uninstaller there (NSIS does not know the dir itself).
  ReadRegStr $0 HKCU "Software\YourAgent" "InstallDir"
  StrCmp $0 "" skip_uninstaller
    WriteUninstaller "$0\Uninstall.exe"
  skip_uninstaller:

  SetAutoClose false
SectionEnd

Section "Uninstall"
  ; Find the backend install dir from the registry (written by install.ps1).
  ReadRegStr $0 HKCU "Software\YourAgent" "InstallDir"
  StrCmp $0 "" 0 +2
    StrCpy $0 "$PROFILE\YourAgent"   ; fallback to the default location
  RMDir /r "$0"
  Delete "$DESKTOP\Your Agent.lnk"
  nsExec::ExecToLog 'code --uninstall-extension your-agent.your-agent'
  DeleteRegKey HKCU "Software\YourAgent"
SectionEnd
