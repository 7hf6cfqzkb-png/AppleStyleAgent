# -*- mode: python ; coding: utf-8 -*-

import claude_agent_sdk
import vosk
from pathlib import Path

# The claude_agent_sdk wheel bundles a native claude.exe (~253 MB) at
# claude_agent_sdk/_bundled/claude.exe. The SDK's _find_bundled_cli() can't
# resolve it in frozen mode (PYZ module __file__ doesn't exist on disk), so
# we ship the exe here and point ClaudeAgentOptions.cli_path at it at runtime.
_bundled_cli = Path(claude_agent_sdk.__file__).parent / "_bundled" / "claude.exe"

# Vosk loads libvosk.dll from os.path.dirname(vosk.__file__) at runtime
# (cffi dlopen), so the DLLs must ship INSIDE the vosk package dir. They
# aren't picked up by `import vosk` analysis (not importable modules).
_vosk_dir = Path(vosk.__file__).parent
_vosk_dlls = [(str(p), "vosk") for p in _vosk_dir.glob("*.dll")]


a = Analysis(
    ['standalone_app.py'],
    pathex=[],
    binaries=_vosk_dlls,
    datas=[
        ('desktop/dist', 'frontend'),
        ('desktop/src-tauri/target/release/your-agent-desktop.exe', 'tauri'),
        # Clean settings.json (no secrets) — copied to <exe_dir>/.claude/ on first run
        ('build-assets/.claude', '.claude'),
        ('build-assets/presets', 'presets'),
        ('build-assets/mcp', 'mcp'),
        # Long-term memory — copied to <exe_dir>/.memory/ on first run
        ('.memory', '.memory'),
        # Native Claude Code CLI — SDK refuses npm's claude.CMD on Windows.
        (str(_bundled_cli), 'claude_agent_sdk/_bundled'),
        # Vosk offline STT model (~42 MB) — resolved at runtime via get_meipass()/models/vosk-cn
        ('models/vosk-model-small-cn-0.22', 'models/vosk-cn'),
    ],
    hiddenimports=['claude_agent_sdk', 'fastapi', 'uvicorn', 'aiosqlite', 'pydantic_settings', 'your_agent', 'your_agent.paths', 'multiprocessing', 'asyncio', 'prompt_toolkit', 'vosk', 'vosk._vosk'],
    hookspath=[],
    hooksconfig={},
    runtime_hooks=[],
    excludes=['tkinter', 'matplotlib', 'numpy', 'pandas', 'PIL', 'gitlab'],
    noarchive=False,
    optimize=0,
)
pyz = PYZ(a.pure)

exe = EXE(
    pyz,
    a.scripts,
    [],
    exclude_binaries=True,
    name='your-agent',
    icon='icon.ico',
    debug=False,
    bootloader_ignore_signals=False,
    strip=False,
    upx=False,
    console=False,
    disable_windowed_traceback=False,
    argv_emulation=False,
    target_arch=None,
    codesign_identity=None,
    entitlements_file=None,
)
coll = COLLECT(
    exe,
    a.binaries,
    a.datas,
    strip=False,
    upx=False,
    upx_exclude=[],
    name='your-agent',
)
