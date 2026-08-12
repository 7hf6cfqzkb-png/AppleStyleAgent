@echo off
echo === Setting up MSVC Environment ===
call "C:\Program Files (x86)\Microsoft Visual Studio\18\BuildTools\VC\Auxiliary\Build\vcvars64.bat"
echo.
echo === Switching to MSVC Rust toolchain ===
rustup default stable-x86_64-pc-windows-msvc
echo.
echo === Building Tauri App ===
cd /d "d:\Users\Documents\00_Workspace\31_Agents\03_Agents\python-agent-project\desktop"
call npx tauri build
echo.
echo === Build Complete (exit code: %ERRORLEVEL%) ===
