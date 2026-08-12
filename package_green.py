"""Assemble the green (portable) distribution zip from dist/AgentGrap/.

Run after `python build.py` (which produces dist/AgentGrap/AgentGrap.exe).

Produces: dist/AgentGrap-portable.zip  — unzip + double-click AgentGrap.exe.
"""
from __future__ import annotations

import shutil
import sys
import zipfile
from pathlib import Path

PROJECT_ROOT = Path(__file__).resolve().parent
APP_DIR = PROJECT_ROOT / "dist" / "AgentGrap"
README = PROJECT_ROOT / "build-assets" / "启动说明.txt"
ENV_FILE = PROJECT_ROOT / ".env"
OUT_ZIP = PROJECT_ROOT / "dist" / "AgentGrap-portable.zip"


def main() -> int:
    if not APP_DIR.is_dir():
        print(f"MISSING: {APP_DIR} — run `python build.py` first.", file=sys.stderr)
        return 1

    exe = APP_DIR / "AgentGrap.exe"
    if not exe.exists():
        print(f"MISSING: {exe}", file=sys.stderr)
        return 1

    # 1) Copy README next to the exe
    if README.exists():
        shutil.copyfile(README, APP_DIR / README.name)
        print(f"  + {README.name}")

    # 2) Copy .env (only AGENT_MEMORY_DIR is active; keys are per-profile in Settings)
    if ENV_FILE.exists():
        shutil.copyfile(ENV_FILE, APP_DIR / ".env")
        print("  + .env")

    # 3) Write a 启动.bat convenience launcher
    launcher = APP_DIR / "启动.bat"
    launcher.write_text(
        "@echo off\r\n"
        "title Your Agent\r\n"
        "cd /d \"%~dp0\"\r\n"
        "start \"\" AgentGrap.exe\r\n",
        encoding="ascii",
    )
    print("  + 启动.bat")

    # 4) Zip the folder
    OUT_ZIP.unlink(missing_ok=True)
    print(f"Zipping -> {OUT_ZIP}")
    with zipfile.ZipFile(OUT_ZIP, "w", zipfile.ZIP_DEFLATED) as zf:
        for p in sorted(APP_DIR.rglob("*")):
            if p.is_file():
                arc = p.relative_to(APP_DIR.parent)
                zf.write(p, arc)

    size_mb = OUT_ZIP.stat().st_size / 1024 / 1024
    print(f"\n  GREEN PACKAGE READY\n  {OUT_ZIP}\n  {size_mb:.1f} MB")
    print(f"  Unzip anywhere → double-click 启动.bat or AgentGrap.exe")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
