"""
Agent Grap — 一键构建 + 部署 + 发布脚本

用法:
    python build_all.py              # 全链路构建 + 部署 + 发布包
    python build_all.py --no-deploy  # 全部构建 + 发布包，不部署到本地
    python build_all.py --no-tauri   # 跳过 Sidecar + Tauri（没改 Rust 时可用）
    python build_all.py --no-release # 仅构建 + 部署，不出发布包（开发用）

构建链路:
    1. Sidecar 辅助进程  → desktop/src-tauri/resources/sidecar/
    2. Tauri 桌面窗口    → desktop/src-tauri/target/release/AgentGrap.exe
    3. React 前端        → desktop/dist/
    4. Python 后端       → dist/AgentGrap/AgentGrap.exe (PyInstaller)
    5. VSCode 扩展编译   → vscode-extension/out/
    6. VSCode 扩展打包   → vscode-extension/your-agent-X.X.X.vsix
    7. 绿色便携包       → dist/AgentGrap-portable.zip
    8. NSIS 安装包      → vscode-extension/installer/AgentGrap-Setup.exe
    9. 部署到安装目录    → %USERPROFILE%/AgentGrap/
"""

from __future__ import annotations

import json
import os
import shutil
import subprocess
import sys
from pathlib import Path

PROJECT_ROOT = Path(__file__).resolve().parent
DESKTOP_DIR = PROJECT_ROOT / "desktop"
VSCODE_DIR = PROJECT_ROOT / "vscode-extension"
SPEC_FILE = PROJECT_ROOT / "your-agent.spec"
DIST_DIR = PROJECT_ROOT / "dist"
BUILD_DIR = PROJECT_ROOT / "build"

INSTALL_DIR = Path(os.environ.get("AGENT_GRAP_INSTALL_DIR",
    Path.home() / "AgentGrap"))


def run(cmd: list[str], cwd: Path | None = None, desc: str = "") -> int:
    print(f"\n{'='*60}")
    print(f">>> {desc or ' '.join(cmd)}")
    print(f"{'='*60}")
    exe = shutil.which(cmd[0])
    if exe is None:
        print(f"  MISSING: {cmd[0]}", file=sys.stderr)
        if cmd[0] == "cargo":
            print("  Install Rust: https://rustup.rs", file=sys.stderr)
        return 1
    result = subprocess.run([exe] + cmd[1:], cwd=str(cwd) if cwd else None, shell=False)
    if result.returncode != 0:
        print(f"  FAILED (exit {result.returncode})", file=sys.stderr)
    return result.returncode


def check_tool(name: str, hint: str) -> bool:
    if shutil.which(name) is None:
        print(f"MISSING: {name} — {hint}", file=sys.stderr)
        return False
    return True


def step_frontend() -> int:
    """Step 1: Build React frontend."""
    return run(["npm", "run", "build"], cwd=DESKTOP_DIR, desc="Build React frontend")


def step_tauri() -> int:
    """Step 2: Build Tauri desktop window exe."""
    return run(["npx", "tauri", "build"], cwd=DESKTOP_DIR, desc="Build Tauri desktop window")


def step_python() -> int:
    """Step 3: Build Python backend exe (PyInstaller)."""
    return run(
        [sys.executable, "-m", "PyInstaller",
         str(SPEC_FILE), "--distpath", str(DIST_DIR),
         "--workpath", str(BUILD_DIR), "--noconfirm", "--clean"],
        cwd=PROJECT_ROOT, desc="Build Python backend (PyInstaller)")


def step_vscode_extension() -> int:
    """Step 4: Compile VSCode extension TypeScript."""
    return run(["npm", "run", "compile"], cwd=VSCODE_DIR, desc="Compile VSCode extension")


def step_sidecar() -> int:
    """Step 0: Build sidecar exe + copy into Tauri resources dir."""
    sidecar_build = DESKTOP_DIR / "pyinstaller" / "build_sidecar.py"
    return run(
        [sys.executable, str(sidecar_build), "--install"],
        cwd=PROJECT_ROOT, desc="Build sidecar (PyInstaller)")


def step_green_package() -> int:
    """Step 5: Assemble the green portable zip."""
    package_script = PROJECT_ROOT / "package_green.py"
    return run(
        [sys.executable, str(package_script)],
        cwd=PROJECT_ROOT, desc="Package green portable zip")


def step_vsix_package() -> int:
    """Step 6: Package VSCode extension into .vsix."""
    return run(["npm", "run", "package"], cwd=VSCODE_DIR, desc="Package VSCode extension (.vsix)")


def step_nsis_installer() -> int:
    """Step 7: Build NSIS installer (makensis)."""
    nsi = VSCODE_DIR / "installer" / "installer.nsi"
    # Copy latest .vsix to a fixed name so NSIS doesn't need a version bump
    pkg_json = VSCODE_DIR / "package.json"
    version = json.loads(pkg_json.read_text(encoding="utf-8")).get("version", "0.0.0")
    vsix_src = VSCODE_DIR / f"your-agent-{version}.vsix"
    vsix_fixed = VSCODE_DIR / "your-agent-latest.vsix"
    if vsix_src.exists():
        shutil.copy2(vsix_src, vsix_fixed)
        print(f"  Copied {vsix_src.name} -> {vsix_fixed.name}")
    # makensis is often not in PATH — try standard NSIS install location
    makensis = shutil.which("makensis")
    if makensis is None:
        nsis_dir = Path("C:/Program Files (x86)/NSIS")
        if nsis_dir.is_dir():
            makensis = str(nsis_dir / "makensis.exe")
    if makensis is None or not Path(makensis).exists():
        print("  MISSING: makensis — install NSIS from https://nsis.sourceforge.io", file=sys.stderr)
        return 1
    return run([makensis, str(nsi)], cwd=VSCODE_DIR, desc="Build NSIS installer")


def step_deploy() -> int:
    """Step 5: Deploy to install directory."""
    src = DIST_DIR / "AgentGrap"
    exe_src = src / "AgentGrap.exe"
    internal_src = src / "_internal"
    tauri_src = DESKTOP_DIR / "src-tauri" / "target" / "release" / "AgentGrap.exe"
    env_src = PROJECT_ROOT / ".env"

    if not exe_src.exists():
        print(f"MISSING: {exe_src} — run build first", file=sys.stderr)
        return 1

    print(f"\n{'='*60}")
    print(f">>> Deploy to {INSTALL_DIR}")
    print(f"{'='*60}")

    # Kill running instances
    for name in ("AgentGrap.exe", "AgentGrap.exe"):
        try:
            # NOTE: Python subprocess (shell=False) passes args literally to
            # taskkill.exe — use single-slash switches. Git Bash's "//F" idiom
            # would arrive as "//F" and fail to match, leaving the exe locked.
            subprocess.run(["taskkill", "/F", "/IM", name],
                         capture_output=True, timeout=10)
        except Exception:
            pass

    INSTALL_DIR.mkdir(parents=True, exist_ok=True)

    # Copy Python exe
    shutil.copy2(exe_src, INSTALL_DIR / "AgentGrap.exe")
    print(f"  OK: AgentGrap.exe")

    # Copy _internal — preserve user config files across reinstalls
    dst_internal = INSTALL_DIR / "_internal"
    # Back up user-edited configs before blowing away _internal
    _user_backups: dict[str, bytes | None] = {}
    for _rel in ("presets/providerPresets.json", "mcp/mcpServers.json"):
        _p = dst_internal / _rel
        if _p.exists():
            _user_backups[_rel] = _p.read_bytes()
        else:
            _user_backups[_rel] = None
    if dst_internal.exists():
        shutil.rmtree(dst_internal)
    shutil.copytree(internal_src, dst_internal)
    # Restore user-edited configs
    for _rel, _data in _user_backups.items():
        if _data is not None:
            _p = dst_internal / _rel
            _p.parent.mkdir(parents=True, exist_ok=True)
            _p.write_bytes(_data)
            print(f"  OK: _internal/{_rel} (restored user config)")
    print(f"  OK: _internal/")

    # Copy Tauri exe into _internal/tauri/
    if tauri_src.exists():
        tauri_dst = dst_internal / "tauri" / "AgentGrap.exe"
        tauri_dst.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(tauri_src, tauri_dst)
        print(f"  OK: _internal/tauri/AgentGrap.exe")
    else:
        print(f"  WARNING: Tauri exe not found at {tauri_src} — skipping")

    # Copy .env if present AND not already at destination (preserve user config)
    if env_src.exists():
        env_dst = INSTALL_DIR / ".env"
        if not env_dst.exists():
            shutil.copy2(env_src, env_dst)
            print(f"  OK: .env")
        else:
            print(f"  SKIP: .env (already exists, preserving user config)")

    # Copy .claude/skills — only on first install; preserve user's skills on reinstall
    skills_src = PROJECT_ROOT / ".claude" / "skills"
    skills_dst = INSTALL_DIR / ".claude" / "skills"
    if skills_src.exists():
        if not skills_dst.exists():
            shutil.copytree(skills_src, skills_dst)
            print(f"  OK: .claude/skills/ (first run)")
        else:
            print(f"  SKIP: .claude/skills/ (already exists, preserving user skills)")

    # Copy .memory (only if not already present — preserve user's memories)
    memory_src = PROJECT_ROOT / ".memory"
    memory_dst = INSTALL_DIR / ".memory"
    if memory_src.exists() and not memory_dst.exists():
        shutil.copytree(memory_src, memory_dst)
        print(f"  OK: .memory/ (first run)")
    elif memory_dst.exists():
        print(f"  SKIP: .memory/ (already exists, preserving user data)")

    # Update VSCode backendPath (only if it already exists — never inject)
    vscode_settings = Path.home() / "AppData" / "Roaming" / "Code" / "User" / "settings.json"
    if vscode_settings.exists():
        try:
            raw = vscode_settings.read_text(encoding="utf-8-sig")
            s = json.loads(raw)
            if s.get("yourAgent", {}).get("backendPath"):
                s["yourAgent"]["backendPath"] = str(INSTALL_DIR / "AgentGrap.exe")
                vscode_settings.write_text(json.dumps(s, indent=4, ensure_ascii=False),
                                           encoding="utf-8-sig")
                print(f"  OK: VSCode backendPath updated")
            else:
                print(f"  SKIP: VSCode settings (no existing backendPath)")
        except Exception as e:
            print(f"  WARNING: Could not update VSCode settings: {e}")

    # Deploy VSCode extension (if extension directory exists)
    ext_src = VSCODE_DIR / "out" / "extension.js"
    if ext_src.exists():
        ext_dir = Path.home() / ".vscode" / "extensions"
        if ext_dir.exists():
            for d in ext_dir.iterdir():
                if d.is_dir() and d.name.startswith("your-agent.your-agent"):
                    shutil.copy2(ext_src, d / "out" / "extension.js")
                    print(f"  OK: VSCode extension updated ({d.name})")
                    break

    # Verify
    final_exe = INSTALL_DIR / "AgentGrap.exe"
    if final_exe.exists():
        size_mb = final_exe.stat().st_size / 1024 / 1024
        print(f"\n{'='*60}")
        print(f"  DEPLOY SUCCESS")
        print(f"  {final_exe}  ({size_mb:.1f} MB)")
        print(f"  Double-click to run!")
        print(f"{'='*60}")
    return 0


def main() -> int:
    args = set(sys.argv[1:])
    skip_tauri = "--no-tauri" in args
    skip_deploy = "--no-deploy" in args
    skip_release = "--no-release" in args

    # Pre-flight checks
    ok = True
    ok &= check_tool("node", "Install Node.js: https://nodejs.org")
    ok &= check_tool("npm", "Install Node.js")
    if not ok:
        return 1

    # Check for PyInstaller
    try:
        import PyInstaller  # noqa: F401
    except ImportError:
        print("Installing PyInstaller...")
        run([sys.executable, "-m", "pip", "install", "pyinstaller"],
            desc="pip install pyinstaller")

    # Build pipeline
    steps = [
        ("Sidecar", step_sidecar) if not skip_tauri else None,
        ("Tauri", step_tauri) if not skip_tauri else None,
        ("Frontend", step_frontend),
        ("Python exe", step_python),
        ("VSCode extension", step_vscode_extension),
        ("VSIX package", step_vsix_package) if not skip_release else None,
        ("Green package", step_green_package) if not skip_release else None,
        ("NSIS installer", step_nsis_installer) if not skip_release else None,
        ("Deploy", step_deploy) if not skip_deploy else None,
    ]

    for step in steps:
        if step is None:
            continue
        name, fn = step
        rc = fn()
        if rc != 0:
            print(f"\nBUILD FAILED at: {name}", file=sys.stderr)
            return rc

    return 0


if __name__ == "__main__":
    raise SystemExit(main())
