# PyInstaller spec for Your Agent Sidecar
# Bundles the FastAPI service into a standalone Windows executable.
#
# Build: pyinstaller your-agent-sidecar.spec
# Output: dist/your-agent-sidecar.exe (single-file)

# -*- mode: python ; coding: utf-8 -*-

import sys
from pathlib import Path

_block_cipher = None

# Paths relative to this spec file
_spec_dir = Path(SPECPATH)
_project_root = _spec_dir.parent.parent.parent  # python-agent-project/

# Hidden imports for commonly-missed modules
_hidden_imports = [
    # claude-agent-sdk internals
    "claude_agent_sdk",
    "claude_agent_sdk._errors",
    "claude_agent_sdk._types",
    # FastAPI + Starlette
    "fastapi",
    "fastapi.middleware",
    "fastapi.encoders",
    "starlette",
    "starlette.middleware",
    "starlette.middleware.cors",
    # Uvicorn
    "uvicorn",
    "uvicorn.loops",
    "uvicorn.loops.auto",
    "uvicorn.protocols",
    "uvicorn.protocols.http",
    "uvicorn.protocols.http.auto",
    "uvicorn.protocols.websockets",
    "uvicorn.protocols.websockets.auto",
    "uvicorn.lifespan",
    "uvicorn.lifespan.on",
    # aiosqlite
    "aiosqlite",
    "sqlite3",
    # Pydantic
    "pydantic",
    "pydantic_settings",
    # Python-gitlab
    "python_gitlab",
    "python_gitlab.client",
    # Prompt toolkit
    "prompt_toolkit",
    # asyncio / multiprocessing
    "asyncio",
    "multiprocessing",
    # your_agent modules
    "your_agent",
    "your_agent.core",
    "your_agent.core.agent",
    "your_agent.core.config",
    "your_agent.core.hooks",
    "your_agent.cli",
    "your_agent.cli.console",
    "your_agent.cli.config",
    "your_agent.cli.output",
    "your_agent.cli.processor",
    "your_agent.memory",
    "your_agent.memory.store",
    "your_agent.memory.tools",
    "your_agent.tools",
    "your_agent.tools.gitlab",
    "your_agent.tools.registry",
    "your_agent.service",
    "your_agent.service.app",
    "your_agent.service.schemas",
    "your_agent.service.session_manager",
    "your_agent.service.models_router",
    "your_agent.service.ws",
    # Vosk offline STT (native _vosk.pyd / libvosk.dll auto-collected)
    "vosk",
    "vosk._vosk",
]

_collects = [
    # Collect vosk (native lib + model data) so PyInstaller pulls the DLL
    ("vosk",),
    # Collect fastapi and starlette
    ("fastapi",),
    ("starlette",),
]

_datas = [
    # Vosk offline STT model (~42 MB) — resolved at runtime via
    # get_meipass()/models/vosk-cn (see your_agent.service.stt)
    (str(_project_root / "models" / "vosk-model-small-cn-0.22"), "models/vosk-cn"),
]

a = Analysis(
    [str(_spec_dir / "sidecar_entry.py")],
    pathex=[str(_project_root)],
    binaries=[],
    datas=_datas,
    hiddenimports=_hidden_imports,
    hookspath=[],
    hooksconfig={},
    runtime_hooks=[],
    excludes=[],
    win_no_prefer_redirects=False,
    win_private_assemblies=False,
    cipher=_block_cipher,
    noarchive=False,
)

pyz = PYZ(a.pure, a.zipped_data, cipher=_block_cipher)

exe = EXE(
    pyz,
    a.scripts,
    a.binaries,
    a.zipfiles,
    a.datas,
    [],
    name="your-agent-sidecar",
    debug=False,
    bootloader_ignore_signals=False,
    strip=False,
    upx=True,
    upx_exclude=[],
    runtime_tmpdir=None,
    console=True,
    disable_windowed_traceback=False,
    target_arch=None,
    codesign_identity=None,
    entitlements_file=None,
)
