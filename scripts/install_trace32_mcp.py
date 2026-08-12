"""Install the TRACE32 MCP server (lauterbachdebugger-mcp).

It is GitHub-only (not on PyPI), and a plain ``pip install git+https://...``
fails on networks where git-over-443 to github.com is blocked. The GitHub
*API* (api.github.com) is usually still reachable, so we fetch the source
tarball through it and install from the local file instead.

Usage:
    python scripts/install_trace32_mcp.py
"""

from __future__ import annotations

import subprocess
import sys
import tempfile
import urllib.request
from pathlib import Path

REPO = "hsoffar/lauterbach-trace32-mcp"
TARBALL_URL = f"https://api.github.com/repos/{REPO}/tarball/main"


def main() -> int:
    venv_python = Path(sys.executable)

    with tempfile.TemporaryDirectory() as td:
        tarball = Path(td) / "trace32-mcp.tar.gz"
        print(f"[download] {TARBALL_URL} -> {tarball}")
        req = urllib.request.Request(
            TARBALL_URL, headers={"User-Agent": "your-agent-installer"}
        )
        with urllib.request.urlopen(req, timeout=60) as r, open(tarball, "wb") as f:
            f.write(r.read())

        print(f"[install] {tarball}")
        subprocess.run(
            [str(venv_python), "-m", "pip", "install", str(tarball)],
            check=True,
        )

    # Verify
    subprocess.run(
        [str(venv_python), "-c", "import lauterbachdebugger_mcp; print('ok')"],
        check=True,
    )
    print("[done] lauterbachdebugger_mcp installed")
    return 0


if __name__ == "__main__":
    sys.exit(main())
