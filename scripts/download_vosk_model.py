"""Download and extract the Vosk Chinese speech recognition model.

Idempotent: if the extracted model directory already exists, exits 0.
Run from the project root:

    python scripts/download_vosk_model.py

Places the model at ``models/vosk-model-small-cn-0.22/`` — the path
``your_agent.service.stt._resolve_model_path`` looks for in dev mode,
and that both PyInstaller specs bundle into the exe at
``models/vosk-cn``.
"""

from __future__ import annotations

import sys
import zipfile
from pathlib import Path
import urllib.request

MODEL_URL = "https://alphacephei.com/vosk/models/vosk-model-small-cn-0.22.zip"
MODEL_DIR_NAME = "vosk-model-small-cn-0.22"


def main() -> int:
    project_root = Path(__file__).resolve().parent.parent
    models_root = project_root / "models"
    models_root.mkdir(parents=True, exist_ok=True)

    target_dir = models_root / MODEL_DIR_NAME
    if target_dir.exists():
        print(f"[ok] model already present at {target_dir}")
        return 0

    zip_path = models_root / "vosk-cn.zip"
    if not zip_path.exists():
        print(f"[download] {MODEL_URL} -> {zip_path}")
        urllib.request.urlretrieve(MODEL_URL, zip_path)
    else:
        print(f"[cache] reusing existing {zip_path}")

    print(f"[extract] {zip_path} -> {models_root}")
    with zipfile.ZipFile(zip_path) as zf:
        zf.extractall(models_root)

    if not target_dir.exists():
        print(f"[error] extraction finished but {target_dir} not found", file=sys.stderr)
        return 1

    # Clean up the zip once extracted.
    try:
        zip_path.unlink()
    except Exception:
        pass

    print(f"[done] model ready at {target_dir}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
