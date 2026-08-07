# -*- mode: python ; coding: utf-8 -*-

import claude_agent_sdk
from pathlib import Path

# The claude_agent_sdk wheel bundles a native claude.exe (~253 MB) at
# claude_agent_sdk/_bundled/claude.exe. The SDK's _find_bundled_cli() can't
# resolve it in frozen mode (PYZ module __file__ doesn't exist on disk), so
# we ship the exe here and point ClaudeAgentOptions.cli_path at it at runtime.
_bundled_cli = Path(claude_agent_sdk.__file__).parent / "_bundled" / "claude.exe"

# Vosk (offline STT) is optional. If not installed, the build skips it.
try:
    import vosk
    _vosk_dir = Path(vosk.__file__).parent
    _vosk_dlls = [(str(p), "vosk") for p in _vosk_dir.glob("*.dll")]
    _vosk_imports = ['vosk', 'vosk._vosk']
    _vosk_model = [('models/vosk-model-small-cn-0.22', 'models/vosk-cn')]
except ImportError:
    _vosk_dlls = []
    _vosk_imports = []
    _vosk_model = []


a = Analysis(
    ['standalone_app.py'],
    pathex=[],
    binaries=_vosk_dlls,
    datas=[
        ('desktop/dist', 'frontend'),
        ('desktop/src-tauri/target/release/agent-grap.exe', 'tauri'),
        # Clean settings.json (no secrets) — copied to <exe_dir>/.claude/ on first run
        ('build-assets/.claude', '.claude'),
        ('build-assets/presets', 'presets'),
        ('build-assets/mcp', 'mcp'),
        # Long-term memory — copied to <exe_dir>/.memory/ on first run
        ('.memory', '.memory'),
        # Native Claude Code CLI — SDK refuses npm's claude.CMD on Windows.
        (str(_bundled_cli), 'claude_agent_sdk/_bundled'),
        # Vosk offline STT model (~42 MB) — resolved at runtime via get_meipass()/models/vosk-cn
        *_vosk_model,
    ],
    hiddenimports=['claude_agent_sdk', 'fastapi', 'uvicorn', 'aiosqlite', 'pydantic_settings', 'your_agent', 'your_agent.paths', 'multiprocessing', 'asyncio', 'prompt_toolkit'] + _vosk_imports,
    hookspath=[],
    hooksconfig={},
    runtime_hooks=[],
    excludes=[],
    noarchive=False,
    optimize=0,
)
pyz = PYZ(a.pure)

exe = EXE(
    pyz,
    a.scripts,
    [],
    exclude_binaries=True,
    name='AgentGrap',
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
    name='AgentGrap',
)
