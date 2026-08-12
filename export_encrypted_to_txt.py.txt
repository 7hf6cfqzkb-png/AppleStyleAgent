"""Export encrypted-format files to side-by-side .txt copies for migration.

This machine transparently encrypts .py / .c / .h / .mdl files on disk.
This script (an authorized process) reads each such file as plaintext and
writes the exact bytes to a sibling "<name>.<ext>.txt", which is stored in
plaintext because .txt is not in the encryption list.

Workflow:
    1. Run here:            python export_encrypted_to_txt.py
    2. Copy the WHOLE project folder to the target machine.
    3. Run there:           restore_txt.ps1  (or restore_txt.bat as fallback)

Produces:
    <file>.txt next to every .py/.c/.h/.mdl file (binary-safe copy)
    _migration_manifest.txt  — rel_path<TAB>size<TAB>sha256 per txt file
"""
from __future__ import annotations

import hashlib
import os
import shutil
import socket
import sys
from datetime import datetime
from pathlib import Path

PROJECT_ROOT = Path(__file__).resolve().parent
TARGET_EXTS = {".py", ".c", ".h", ".mdl"}
EXCLUDE_DIRS = {".venv", "node_modules", "dist", "build", "target", "__pycache__", ".git", ".code-review"}
MANIFEST_NAME = "_migration_manifest.txt"


def sha256_of(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        for chunk in iter(lambda: f.read(1024 * 1024), b""):
            h.update(chunk)
    return h.hexdigest()


def main() -> int:
    failures: list[str] = []
    entries: list[tuple[str, int, str]] = []  # (rel_path, size, sha256)
    by_ext: dict[str, int] = {}
    size_by_ext: dict[str, int] = {}

    for dirpath, dirnames, filenames in os.walk(PROJECT_ROOT):
        dirnames[:] = [d for d in dirnames if d not in EXCLUDE_DIRS]
        for name in filenames:
            ext = os.path.splitext(name)[1].lower()
            if ext not in TARGET_EXTS:
                continue
            src = Path(dirpath) / name
            dst = src.with_name(src.name + ".txt")
            try:
                shutil.copyfile(src, dst)
                src_hash = sha256_of(src)
                if sha256_of(dst) != src_hash:
                    failures.append(f"hash mismatch after copy: {src}")
                    dst.unlink(missing_ok=True)
                    continue
                size = dst.stat().st_size
                entries.append((dst.relative_to(PROJECT_ROOT).as_posix(), size, src_hash))
                by_ext[ext] = by_ext.get(ext, 0) + 1
                size_by_ext[ext] = size_by_ext.get(ext, 0) + size
            except OSError as e:
                failures.append(f"{src}: {e}")

    manifest = PROJECT_ROOT / MANIFEST_NAME
    header = (
        f"# migration manifest generated {datetime.now().isoformat(timespec='seconds')}\n"
        f"# source machine: {socket.gethostname()}\n"
        "# format: relative_path<TAB>size_bytes<TAB>sha256\n"
    )
    body = "\n".join(f"{rel}\t{size}\t{digest}" for rel, size, digest in sorted(entries))
    manifest.write_text(header + body + ("\n" if body else ""), encoding="utf-8")

    total = len(entries)
    print(f"Exported {total} file(s) to side-by-side .txt copies:")
    for ext in sorted(by_ext):
        print(f"  {ext:6s} {by_ext[ext]:4d} file(s)  {size_by_ext[ext] / 1024 / 1024:8.2f} MB")
    print(f"Manifest: {manifest} ({total} entries)")

    if failures:
        print(f"\nFAILURES ({len(failures)}):", file=sys.stderr)
        for msg in failures:
            print(f"  {msg}", file=sys.stderr)
        return 1
    print("\nOK — every copy re-read and hash-verified.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
