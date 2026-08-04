"""Offline machine-bound license (machine code + HMAC signature).

Flow:
1. Backend derives a stable machine code (hash of the motherboard UUID,
   falling back to CPU id / MAC). Displayed to the user.
2. The user sends you the machine code; you run
   ``scripts/gen_license.py <machine_code>`` which HMAC-signs it with the
   shared SECRET and prints a license string.
3. The user pastes the license; the backend re-computes the HMAC over the
   current machine code and compares. On match it writes the license to
   ``<project_root>/.license`` so the next start is silent.

No network, no server. One machine code → one license, so a copied exe on
another box produces a different machine code and fails validation.
"""

from __future__ import annotations

import hashlib
import hmac
import logging
import os
import subprocess
import uuid
from pathlib import Path

from fastapi import APIRouter
from pydantic import BaseModel

from your_agent.paths import get_project_root

logger = logging.getLogger(__name__)

# Shared secret between this verifier and scripts/gen_license.py. Change it
# (and rebuild) to invalidate previously issued licenses. PyInstaller
# obfuscation makes extraction non-trivial but not impossible — this is a
# deterrent, not DRM.
SECRET = b"agent-graps-license-v1"

# Primary location lives next to the exe (frozen) / repo root (dev). When
# that dir is read-only (e.g. installed under Program Files without admin),
# fall back to the per-user AppData dir which never needs elevation.
def _license_paths() -> list[Path]:
    paths = [get_project_root() / ".license"]
    appdata = os.environ.get("APPDATA") or os.environ.get("USERPROFILE")
    if appdata:
        paths.append(Path(appdata) / "YourAgent" / ".license")
    return paths

LICENSE_FILE = _license_paths()[0]


def _run(cmd: list[str]) -> str | None:
    try:
        out = subprocess.run(
            cmd, capture_output=True, text=True, timeout=5,
            creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
        )
        return out.stdout.strip() or None
    except Exception:
        return None


def _raw_machine_identity() -> str:
    """Gather stable hardware identifiers, best effort.

    Kept deliberately to ONE subprocess (wmic csproduct): each extra
    fork costs ~0.5-2 s on Windows and this runs on the startup path.
    The result is cached to disk (see get_machine_code) so subsequent
    launches never fork at all.
    """
    parts: list[str] = []

    # Motherboard / BIOS UUID — most stable across OS reinstalls.
    out = _run(["wmic", "csproduct", "get", "uuid"])
    if out:
        # wmic prints a header line; take the last non-empty token.
        tail = [t for t in out.split() if t][-1] if out.split() else ""
        if tail and tail.lower() not in ("uuid", "not"):
            parts.append(tail)

    # MAC address as a cheap secondary signal (no subprocess).
    parts.append(format(uuid.getnode(), "x"))

    return "|".join(parts)


# In-memory cache so repeated /license/status calls don't re-hash.
_machine_code_cache: str | None = None

# Disk cache so a cold start never forks wmic (the slow part). The machine
# code isn't secret — it's public on the activation screen — so caching it
# is fine; tampering with it just invalidates the license and forces
# re-activation.
_MACHINE_CODE_CACHE_FILE = get_project_root() / ".machine_code"


def _valid_code(s: str) -> bool:
    body = s.replace("-", "").strip()
    return len(body) == 16 and all(c in "0123456789ABCDEFabcdef" for c in body)


def get_machine_code() -> str:
    """Stable, human-friendly machine code: XXXX-XXXX-XXXX-XXXX.

    Fast path: memory cache → disk cache. Slow path (first launch only):
    fork wmic once, hash, and persist to disk.
    """
    global _machine_code_cache
    if _machine_code_cache:
        return _machine_code_cache

    try:
        cached = _MACHINE_CODE_CACHE_FILE.read_text(encoding="utf-8").strip()
        if _valid_code(cached):
            _machine_code_cache = cached.upper()
            return _machine_code_cache
    except Exception:
        pass

    digest = hashlib.sha256(_raw_machine_identity().encode()).hexdigest()
    raw = digest[:16].upper()
    code = "-".join(raw[i : i + 4] for i in range(0, 16, 4))
    _machine_code_cache = code
    try:
        _MACHINE_CODE_CACHE_FILE.write_text(code, encoding="utf-8")
    except Exception:
        pass  # disk cache is best-effort
    return code


def make_license(machine_code: str) -> str:
    """Sign a machine code into a license string (used by gen_license.py)."""
    norm = machine_code.replace("-", "").strip().upper()
    mac = hmac.new(SECRET, norm.encode(), hashlib.sha256).hexdigest()
    # 16 hex chars, grouped for readability.
    raw = mac[:16].upper()
    return "-".join(raw[i : i + 4] for i in range(0, 16, 4))


def verify_license(license_str: str, machine_code: str | None = None) -> bool:
    code = machine_code or get_machine_code()
    expected = make_license(code)
    a = license_str.replace("-", "").strip().upper()
    b = expected.replace("-", "").strip().upper()
    return hmac.compare_digest(a, b)


def is_activated() -> bool:
    for path in _license_paths():
        if not path.exists():
            continue
        try:
            stored = path.read_text(encoding="utf-8").strip()
        except Exception:
            continue
        if verify_license(stored):
            return True
    return False


def _write_license(license_str: str) -> bool:
    """Persist to the first writable location. Prefers the exe/repo dir,
    falls back to per-user AppData when that needs elevation we don't have."""
    for path in _license_paths():
        try:
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_text(license_str.strip(), encoding="utf-8")
            logger.info("License stored at %s", path)
            return True
        except Exception as e:
            logger.warning("Cannot write license to %s (%s), trying next", path, e)
    return False


def activate(license_str: str) -> bool:
    if not verify_license(license_str):
        return False
    return _write_license(license_str)


def auto_activate() -> bool:
    """Self-activation: derive this machine's code, sign it with the built-in
    SECRET, and persist it — so every install activates itself with no manual
    entry, including on machines without admin rights (falls back to AppData).
    """
    if is_activated():
        return True
    license_str = make_license(get_machine_code())
    return _write_license(license_str)


class ActivateRequest(BaseModel):
    license: str


def create_license_router() -> APIRouter:
    router = APIRouter()

    @router.get("/license/status")
    async def license_status():
        return {
            "activated": is_activated(),
            "machine_code": get_machine_code(),
        }

    @router.post("/license/activate")
    async def license_activate(body: ActivateRequest):
        ok = activate(body.license)
        return {"ok": ok, "machine_code": get_machine_code()}

    return router
