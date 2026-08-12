"""Build the Your Agent sidecar executable using PyInstaller.

Usage:
    python build_sidecar.py              # Build only the sidecar .exe
    python build_sidecar.py --clean      # Clean + rebuild
    python build_sidecar.py --install    # Build + copy to Tauri resources dir

Output:
    dist/your-agent-sidecar.exe          # Standalone executable
"""

from __future__ import annotations

import os
import shutil
import subprocess
import sys
from pathlib import Path


def main() -> int:
    script_dir = Path(__file__).resolve().parent
    project_root = script_dir.parent.parent
    spec_file = script_dir / "your-agent-sidecar.spec"
    dist_dir = script_dir / "dist"
    build_dir = script_dir / "build"

    clean = "--clean" in sys.argv
    install = "--install" in sys.argv

    # Ensure PyInstaller is available
    try:
        import PyInstaller  # noqa: F401
    except ImportError:
        print("Installing PyInstaller...")
        subprocess.check_call([sys.executable, "-m", "pip", "install", "pyinstaller"])

    if clean:
        for d in (dist_dir, build_dir):
            if d.exists():
                shutil.rmtree(d, ignore_errors=True)
        for pyc in script_dir.rglob("*.pyc"):
            pyc.unlink(missing_ok=True)
        print("Cleaned build artifacts.")

    # Run PyInstaller
    print(f"Building sidecar with PyInstaller...")
    cmd = [
        sys.executable,
        "-m",
        "PyInstaller",
        str(spec_file),
        "--distpath",
        str(dist_dir),
        "--workpath",
        str(build_dir),
        "--noconfirm",
    ]
    result = subprocess.run(cmd, cwd=str(project_root))
    if result.returncode != 0:
        print("PyInstaller build failed!", file=sys.stderr)
        return result.returncode

    sidecar_exe = dist_dir / "your-agent-sidecar.exe"
    if not sidecar_exe.exists():
        print(f"Expected output not found: {sidecar_exe}", file=sys.stderr)
        return 1

    print(f"Sidecar built: {sidecar_exe} ({sidecar_exe.stat().st_size / 1024 / 1024:.1f} MB)")

    if install:
        # Copy to Tauri resources directory
        tauri_resources = (
            project_root / "desktop" / "src-tauri" / "resources" / "sidecar"
        )
        tauri_resources.mkdir(parents=True, exist_ok=True)
        dest = tauri_resources / "your-agent-sidecar.exe"
        shutil.copy2(sidecar_exe, dest)
        print(f"Copied to: {dest}")

    return 0


if __name__ == "__main__":
    raise SystemExit(main())
