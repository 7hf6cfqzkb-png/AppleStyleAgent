"""One-click build: frontend + PyInstaller → AgentGrap.exe

Usage:
    python build.py              # Build everything
    python build.py --clean      # Clean + rebuild

Output:
    dist/AgentGrap/AgentGrap.exe    # Double-click to run
    dist/AgentGrap/_internal/        # Bundled dependencies

To share, just zip the dist/AgentGrap/ folder.
"""

from __future__ import annotations

import shutil
import subprocess
import sys
from pathlib import Path

PROJECT_ROOT = Path(__file__).resolve().parent
DESKTOP_DIR = PROJECT_ROOT / "desktop"
SPEC_FILE = PROJECT_ROOT / "your-agent.spec"
DIST_DIR = PROJECT_ROOT / "dist"
BUILD_DIR = PROJECT_ROOT / "build"


def run(cmd: list[str], cwd: Path | None = None, desc: str = "") -> int:
    print(f"\n>>> {desc or ' '.join(cmd)}")
    exe = shutil.which(cmd[0])
    if exe is None:
        print(f"  MISSING: {cmd[0]}", file=sys.stderr)
        return 1
    full_cmd = [exe] + cmd[1:]
    result = subprocess.run(full_cmd, cwd=str(cwd) if cwd else None, shell=False)
    if result.returncode != 0:
        print(f"  FAILED (exit {result.returncode})", file=sys.stderr)
    return result.returncode


def check_tool(name: str, install_hint: str) -> bool:
    if shutil.which(name) is None:
        print(f"MISSING: {name} — {install_hint}", file=sys.stderr)
        return False
    return True


def main() -> int:
    clean = "--clean" in sys.argv

    ok = True
    ok &= check_tool("node", "Install Node.js from https://nodejs.org")
    ok &= check_tool("npm", "Install Node.js from https://nodejs.org")
    if not ok:
        return 1

    try:
        import PyInstaller  # noqa: F401
    except ImportError:
        print("Installing PyInstaller...")
        run([sys.executable, "-m", "pip", "install", "pyinstaller"], desc="pip install pyinstaller")

    if clean:
        for d in (DIST_DIR, BUILD_DIR):
            shutil.rmtree(d, ignore_errors=True)
        print("Cleaned build artifacts.")

    # Step 1: Build React frontend
    rc = run(["npm", "run", "build"], cwd=DESKTOP_DIR, desc="Build React frontend")
    if rc != 0:
        return rc

    # Step 2: PyInstaller (onedir mode — produces a folder with exe + _internal/)
    rc = run(
        [
            sys.executable, "-m", "PyInstaller",
            str(SPEC_FILE),
            "--distpath", str(DIST_DIR),
            "--workpath", str(BUILD_DIR),
            "--noconfirm",
        ],
        cwd=PROJECT_ROOT,
        desc="PyInstaller bundle",
    )
    if rc != 0:
        return rc

    # onedir output: dist/AgentGrap/AgentGrap.exe
    exe = DIST_DIR / "AgentGrap" / "AgentGrap.exe"
    if exe.exists():
        size_mb = exe.stat().st_size / 1024 / 1024
        print(f"\n{'='*50}")
        print(f"  BUILD SUCCESS")
        print(f"  {exe}")
        print(f"  Folder size: {size_mb:.1f} MB")
        print(f"  Double-click {exe.name} to run!")
        print(f"{'='*50}")
    else:
        print("Output not found — build may have failed.", file=sys.stderr)
        return 1

    return 0


if __name__ == "__main__":
    raise SystemExit(main())
