---
name: Tauri构建环境
description: Tauri桌面客户端构建的工具链配置、已知问题和解决方案
type: project
---

# Tauri 构建环境

## 工具链
- **Rust**: 1.97.1，已安装 `stable-x86_64-pc-windows-gnu` 和 `stable-x86_64-pc-windows-msvc` 两个 target
- **MinGW-w64**: 16.1.0 (Binutils 2.46.0)，位于 `D:\Program Files (x86)\x86_64-16.1.0-release-posix-seh-ucrt-rt_v14-rev1\mingw64\bin\`
- **MSVC**: Visual Studio 18 Build Tools，位于 `C:\Program Files (x86)\Microsoft Visual Studio\18\BuildTools\`
- **Tauri CLI**: 2.11.4

## 构建命令
```bash
export MINGW="/d/PROGRA~2/x86_64-16.1.0-release-posix-seh-ucrt-rt_v14-rev1/mingw64/bin"
export PATH="$HOME/.cargo/bin:$MINGW:/c/Windows/system32:/c/Windows:/c/Program Files/nodejs:/usr/bin"
rustup default stable-x86_64-pc-windows-gnu
cd desktop && npx tauri build
```

## 已知坑
1. **TDM-GCC-32 不可用**：Binutils 2.23.1 (2012) 不支持 64-bit，dlltool 报 "Invalid bfd target"
2. **MSVC 不可用**：`vswhom-sys` crate 生成的 `.lib` 文件被 Rust 的 LLVM ar 拒绝（"Unsupported archive identifier"）
3. **PATH 格式**：Git Bash 中必须用 `/d/...` 格式而非 `D:/...`，否则 which/exec 找不到
4. **不要用 `--target` 显式指定**：让 tauri 自动检测，否则可能路径不对

## 产物位置
- exe: `desktop/src-tauri/target/release/your-agent-desktop.exe`
- NSIS: `desktop/src-tauri/target/release/bundle/nsis/Your Agent_0.1.0_x64-setup.exe`
- MSI: `desktop/src-tauri/target/release/bundle/msi/Your Agent_0.1.0_x64_en-US.msi`
