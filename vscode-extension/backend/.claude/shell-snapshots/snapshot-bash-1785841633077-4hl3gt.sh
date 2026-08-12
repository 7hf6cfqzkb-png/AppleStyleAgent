# Snapshot file
# Unset all aliases to avoid conflicts with functions
unalias -a 2>/dev/null || true
shopt -s expand_aliases
# Check for rg availability
if ! (unalias rg 2>/dev/null; command -v rg) >/dev/null 2>&1; then
  function rg {
  local _cc_bin="${CLAUDE_CODE_EXECPATH:-}"
  [[ -x $_cc_bin ]] || _cc_bin=/c/Users/user001/.local/bin/claude.exe
  if [[ ! -x $_cc_bin ]]; then command rg ${1+"$@"}; return; fi
  if [[ -n ${ZSH_VERSION:-} ]]; then
    ARGV0=rg "$_cc_bin" ${1+"$@"}
  elif [[ "$OSTYPE" == "msys" ]] || [[ "$OSTYPE" == "cygwin" ]] || [[ "$OSTYPE" == "win32" ]]; then
    ARGV0=rg "$_cc_bin" ${1+"$@"}
  else
    (exec -a rg "$_cc_bin" ${1+"$@"})
  fi
}
fi
# Shadow pkill to refuse patterns matching the CLI process
unalias pkill 2>/dev/null || true
function pkill {
  if [ -n "${CLAUDE_PID:-}" ] && [ -r "/proc/${CLAUDE_PID}/comm" ]; then
    local _cc_skip="" _cc_a
    local -a _cc_probe=()
    for _cc_a in ${1+"$@"}; do
      if [ -n "$_cc_skip" ]; then _cc_skip=""; continue; fi
      case "$_cc_a" in
        --signal) _cc_skip=1 ;;
        --signal=*|-e|--echo) ;;
        -[0-9]*) ;;
        -[PUGOF]?*) _cc_probe+=("$_cc_a") ;;
        -[ABCDEFGHIJKLMNOPQRSTUVWXYZ][ABCDEFGHIJKLMNOPQRSTUVWXYZ0-9]*) ;;
        *) _cc_probe+=("$_cc_a") ;;
      esac
    done
    if command pgrep ${_cc_probe[@]+"${_cc_probe[@]}"} 2>/dev/null | command grep -qx "${CLAUDE_PID}"; then
      printf 'pkill: refusing to run — this pattern matches the Claude CLI process (PID %s). Narrow the pattern, or target your own children with `pkill -P $$ ...`.\n' "${CLAUDE_PID}" >&2
      return 1
    fi
  fi
  command pkill ${1+"$@"}
}
export PATH='/c/Users/user001/bin:/mingw64/bin:/usr/local/bin:/usr/bin:/bin:/mingw64/bin:/usr/bin:/c/Users/user001/bin:/d/Users/Documents/00_Workspace/31_Agents/03_Agents/python-agent-project/dist/your-agent/_internal/pywin32_system32:/c/Users/user001/AppData/Local/Programs/Python/Python314/Scripts:/c/Users/user001/AppData/Local/Programs/Python/Python314:���ݮ倈`ighTec/toolchains/tricore/v9.1.2/bin:/c/Program Files/Common Files/Oracle/Java/javapath:/c/HighTec/toolchains/tricore/v4.9.4.0/bin:/c/ProgramData/Oracle/Java/javapath:/c/Windows/system32:/c/Windows:/c/Windows/System32/Wbem:/c/Windows/System32/WindowsPowerShell/v1.0:/c/Windows/System32/OpenSSH:/c/Program Files/TortoiseSVN/bin:/c/Users/user001/.dnx/bin:/c/Program Files/Microsoft DNX/Dnvm:/c/Program Files/Microsoft SQL Server/130/Tools/Binn:/c/Program Files (x86)/NVIDIA Corporation/PhysX/Common:/c/Users/user001/AppData/Local/Programs/Python/Python314:/c/Users/user001/AppData/Local/Programs/Python/Python314/Scripts:/cmd:/d/Program Files (x86)/Vector CANdb++ 3.1/Exec32:/c/Program Files/dotnet:/c/Program Files/PyManager:/c/Users/user001/AppData/Local/Programs/Python/Python310:/c/Users/user001/AppData/Local/Programs/Python/Python310/Scripts:/d/Program Files/doxygen/bin:/c/TDM-GCC-32/bin:/c/HighTec/toolchains/HighTec/toolchains/scr/v1.0.0/bin:/d/HighTec_9_1_2/toolchains/HighTec/toolchains/scr/v1.0.0/bin:/c/Program Files/nodejs:/c/ProgramData/chocolatey/bin:/d/Program Files (x86)/ffmpeg-6.0-essentials_build/bin:/c/Users/user001/.cargo/bin:/c/Users/user001/AppData/Local/Microsoft/WindowsApps:/c/program files/esafenet/cobra docguard client:/c/Program Files (x86)/IDM Computer Solutions/UltraEdit:/c/Users/user001/AppData/Local/Programs/Microsoft VS Code/bin:/d/Program Files (x86)/Volvo Car Corporation/VBFConvert 5.10.0:/c/Users/user001/AppData/Roaming/npm:/usr/bin/vendor_perl:/usr/bin/core_perl'
