# 通用 Windows 安装器 — 实现计划

**依据设计**：`docs/superpowers/specs/2026-08-05-universal-installer-design.md`（已批准）
**日期**：2026-08-05

---

## 现状盘点（已有 vs 待做）

已有：
- `installer/installer.nsi` —— 当前是"NSIS 目录页 + 直接 File 解压 + 调 install-extension/configure-settings"
- `installer/configure-settings.ps1` —— backendPath JSON merge（已可用，写 `$INSTDIR`）
- `installer/install-extension.ps1` —— code CLI + 手动解压兜底（已可用）

待做（本计划核心）：
- 新增 `installer/install.ps1` 编排脚本（预检 + 目录选择 + 编排 + 日志 + 汇总 + License 提示 + Dry-run）
- 重构 `installer.nsi` 成薄壳（自解压到 staging → 启动 install.ps1，去掉 NSIS 原生目录页）
- 把"复制 backend / 装扩展 / 写配置 / 快捷方式"的执行主体从 NSIS 挪进 install.ps1（NSIS 只解压 + 启动）

---

## 任务分解（按依赖顺序）

### T1. 重构 installer.nsi 为薄壳
- 移除 `MUI_PAGE_DIRECTORY`（目录选择改由 install.ps1 的 FolderBrowserDialog 做）。
- NSIS 只做：解压 `backend/`、`your-agent.vsix`、`install.ps1`、`configure-settings.ps1`、`install-extension.ps1`、图标资源到 `$PLUGINSDIR`；然后 `ExecWait powershell -ExecutionPolicy Bypass -File "$PLUGINSDIR\install.ps1"`。
- 保留卸载节（删安装目录 + `code --uninstall-extension`）。
- **验证**：`makensis installer.nsi` 无错；跑一次确认能拉起 install.ps1。

### T2. install.ps1 —— 框架 + 日志 + Dry-run
- 参数：`-DryRun`（只打印不执行）、`-BackendSrc`（staging 里 backend 路径）、`-VsixPath`、`-InstallDir`（可选，缺省弹窗选）。
- `Write-Log`：同时写控制台 + `<安装目录>\install.log`（`[时间][OK/FAIL] 消息`）。
- `Step` 包装函数：每步 try/catch，失败记日志 + 按硬/软依赖决定中止或降级。
- **验证**：`-DryRun` 打印全流程不落盘。

### T3. install.ps1 —— 预检（设计 §3）
- `Find-VSCode`：按 3 个安装位置 + `bin\code.cmd` + PATH 探 `Code.exe`，返回路径或 `$null`。
- 没装 VS Code → 弹窗（"先装 VS Code" / "仍要安装独立后端"）。
- `Test-RunningBackend`：`Get-Process your-agent` 有则弹窗（"自动关闭"/"取消"）。
- 系统/磁盘检查：非 Win10/11 x64 警告；目标盘 < 600MB 警告。
- 杀毒/SmartScreen 提示弹窗（一次性确认）。
- **验证**：mock 无 VS Code / 有进程 / 低磁盘三种场景各弹对应提示。

### T4. install.ps1 —— 目录选择 + 路径校验（设计 §3.D）
- `FolderBrowserDialog` 默认 `$PROFILE\YourAgent`。
- 校验：路径总长 > 200 → 警告建议换浅目录；选在 Program Files 等 → 警告需管理员。
- **验证**：选深层/带空格/中文目录能正确处理。

### T5. install.ps1 —— 执行步骤 C–F（设计 §4）
- C `Copy-Backend`：`Copy-Item backend/* → $InstallDir`（硬依赖，失败中止）。
- D `Install-Extension`：调 `install-extension.ps1`（软依赖）。
- E `Set-BackendPath`：调 `configure-settings.ps1 -BackendPath "$InstallDir\your-agent.exe"`（软依赖）。
- F 桌面快捷方式：`WScript.Shell` 建 `.lnk` 指向 `$InstallDir\your-agent.exe`。
- **验证**：全新目录装完，扩展目录出现 `your-agent.your-agent-*`，settings.json 有正确 backendPath，桌面有快捷方式。

### T6. install.ps1 —— License 激活提示（设计 §5.1）
- 安装末尾弹中文提示："首次启动需激活：打开后显示『机器码』，发给管理员换取 license 后粘贴。"
- 安装器**不**生成/写入 license。
- **验证**：提示出现，不产生 `.license`。

### T7. 汇总报告 + 收尾
- 结尾弹窗逐项 ✅/⚠️（后端位置 / 扩展状态 / 快捷方式 / 激活提示 / 下一步）。
- 失败项附"详见 install.log"。
- **验证**：故意让某步失败，汇总正确标 ⚠️。

### T8. 构建 + 场景测试（设计 §6）
- `makensis` 出 `YourAgent-Setup.exe`。
- 场景矩阵：VS Code 有/无 × 目录默认/自定义 × 进程有/无 × code PATH 有/无 × 全新/升级。
- 干净 VM 走完整流程（含 License 激活）。
- **验证**：验收标准达成（见设计 §6）。

---

## 里程碑

- **M1**（T1–T2）：薄壳 + 脚本框架跑通，DryRun 可用。
- **M2**（T3–T5）：预检 + 目录 + 执行全流程，本机装成功。
- **M3**（T6–T7）：License 提示 + 汇总报告。
- **M4**（T8）：场景矩阵 + VM 验证，出最终安装器。

---

## 风险与注意

- NSIS `$PLUGINSDIR` 在卸载/退出时会被清理——install.ps1 必须在 NSIS 进程存活期间跑完（`ExecWait` 同步等待，OK）。
- backend 复制约 460MB，`Copy-Item` 耗时，进度用日志反馈。
- `settings.json` merge 必须先读后写，绝不整文件覆盖（已用 ConvertFrom/To-Json）。
- 路径含空格/中文：全程给变量加引号，PowerShell 用 `-LiteralPath`。
- 不动绿色包本身（your-agent.exe/_internal 已由 build.py 产出，安装器只消费）。
