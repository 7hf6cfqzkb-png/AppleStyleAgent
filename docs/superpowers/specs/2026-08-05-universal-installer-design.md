# 通用安装器设计（Windows 全电脑适用）

**日期**：2026-08-05
**主题**：让 Your Agent（Agent Graps）通过"双击单个安装器"在任意 Windows 同事电脑上完成安装并可用
**状态**：已与用户逐节确认

---

## 1. 目标与范围

**目标**：非技术同事双击一个 `YourAgent-Setup.exe`，即可在干净的 Windows 电脑上完成
"绿色包解压 + VS Code 扩展安装 + backendPath 配置 + 桌面快捷方式"，全程中文提示、无需手动配置。

**已确认的范围决策**：
- **仅 Windows 10/11 x64**。绿色包是 Windows x64（claude.exe 是 Windows PE、vosk 是 Windows DLL），跨平台不可行，不做。
- **傻瓜式容错**：目标是非技术用户，遇问题要自动修复或给明确中文提示，不能只丢英文报错。
- **仅 VS Code stable**（正式版）。Insiders / 便携版不主动支持，检测到非 stable 给提示。

**非目标（YAGNI）**：
- 不做跨平台（Mac/Linux）。
- 不自动激活 license（机器绑定，无法自动化，走界面自助激活）。
- 不打包 TRACE32 MCP（小众 + 需本机 python + 硬件，文档注明）。
- 不做代码签名（成本问题；用"杀毒/SmartScreen 提示"缓解，见 §4）。

---

## 2. 整体架构（方案 B：NSIS 自解压壳 + PowerShell 编排）

NSIS 退化为"单文件自解压壳"，只做两件事——解压文件、启动 PowerShell 编排脚本。
所有判断/安装/报错/日志逻辑都在 `install.ps1`（可单独测试、中文提示、易维护）。

```
YourAgent-Setup.exe (NSIS, 单文件)
   │
   ├─ 1. 解压到临时目录 $PLUGINSDIR：
   │      • backend/          绿色包（your-agent.exe + _internal，含 claude.exe/vosk/模型/skills/前端）
   │      • your-agent.vsix   扩展（small，不含 backend）
   │      • install.ps1       编排脚本（所有逻辑）
   │      • 图标 / 快捷方式资源
   │
   └─ 2. powershell -NoProfile -ExecutionPolicy Bypass -File install.ps1
              │
              install.ps1 顺序：
              ├─ A. 预检（§3）
              ├─ B. 选安装目录（默认 $PROFILE\YourAgent，可改，校验路径）
              ├─ C. 复制 backend 到安装目录          [硬依赖，失败即停]
              ├─ D. 装扩展（code CLI → 手动解压兜底） [软依赖，失败降级]
              ├─ E. 写 backendPath = 实际安装目录     [软依赖，失败降级]
              ├─ F. 建桌面快捷方式                   [可忽略]
              ├─ G. License 激活提示（§5.1）
              └─ H. 汇总报告 + install.log
```

**关键原则**：
- **backendPath 由安装器按"用户实际选的目录"动态写入**（`$INSTDIR\your-agent.exe`），绝不硬编码/猜测默认路径——同事会装到任意自定义目录。
- **后端（C）是硬依赖**，失败就停；**扩展（D）/配置（E）是软依赖**，失败降级提示但后端仍能独立用（桌面快捷方式拉 Tauri 窗口）。
- 扩展 `resolveBackendPath` 只认三处：`configured`（安装器写的真实路径，权威）→ 内嵌 backend（自包含 vsix）→ dev dist。**不猜安装位置**。

---

## 3. 预检逻辑（install.ps1 开头，选目录之前）

### A. 检测 VS Code stable
按顺序探 `Code.exe` 与 CLI：
1. `%LOCALAPPDATA%\Programs\Microsoft VS Code\Code.exe`（= `C:\Users\<用户>\AppData\Local\Programs\Microsoft VS Code\Code.exe`，用户级，最常见）
2. `%ProgramFiles%\Microsoft VS Code\Code.exe`（系统级 64 位）
3. `%ProgramFiles(x86)%\Microsoft VS Code\Code.exe`（系统级 32 位）
4. 同目录 `bin\code.cmd`（辅助信号，装了"添加到 PATH"才有）
5. PATH 里的 `code`

- **找到** → 记下，继续。
- **没找到** → 中文弹窗："未检测到 VS Code。请先安装 VS Code，或点『仍要安装』只装独立后端（用桌面快捷方式）"。两个按钮，不卡死。

### B. 检测旧 your-agent.exe 是否在运行（文件锁）
- `Get-Process your-agent` 有结果 → 弹窗："检测到 Your Agent 正在运行，继续会覆盖失败"，给"自动关闭它"按钮（`Stop-Process`）或"取消"。

### C. 系统 + 磁盘 + 杀毒提示
- 非 Win10/11 x64 → 警告（绿色包是 x64，老系统/ARM 跑不了）。
- 目标盘剩余 < 600MB → 警告（后端解压约 460MB + 扩展）。
- **杀毒/SmartScreen 提示**（已确认要做）：安装前提示"若被 Windows Defender/SmartScreen/杀毒软件拦截，请选择『仍要运行/允许』"。不检测 VC++（绿色包自带 VCRUNTIME DLL）。

### D. 目录选择 + 路径校验
- 默认 `$PROFILE\YourAgent`，可改（`FolderBrowserDialog`）。
- **路径总长 > 200 字符** → 警告"路径太深可能导致部分文件失败，建议换浅目录"（PyInstaller `_internal` 层级深，逼近 260 MAX_PATH 会出问题）。
- 选在 `Program Files` 等需管理员的目录 → 警告（安装器是 user 级，无管理员权限）。

---

## 4. 安装执行 + 错误处理 + 日志

| 步骤 | 动作 | 失败处理 |
|---|---|---|
| C | 复制 backend 到安装目录 | 文件锁/权限 → 提示具体哪个文件，**中止** |
| D | 装扩展：`code --install-extension` → 失败则手动解压 vsix 到 stable 扩展目录 | 两种都失败 → 提示"扩展未装上，但后端已装好，可手动装 vsix"，**不中止** |
| E | 写 backendPath 到 VS Code `settings.json`（PowerShell JSON merge，不破坏已有配置） | 失败 → 提示手动配置 + 给出该填的真实路径，**不中止** |
| F | 建桌面快捷方式（指向 `$INSTDIR\your-agent.exe`） | 失败 → 忽略 |
| G | License 激活提示（§5.1） | 仅提示 |

**错误处理原则**：
- 每步独立 try/catch，失败给中文提示 + 记日志，能续则续。
- 装扩展前若 VS Code 正在运行 → 提示"装完请重载窗口（Ctrl+Shift+P → Reload Window）"，不强制关 VS Code。

**日志**：全程写 `<安装目录>\install.log`（每步 `[OK]/[FAIL] + 时间 + 详情`）。失败弹窗附"详见 install.log"，方便同事发回来排查。

**结尾汇总弹窗**（中文）：逐项 ✅/⚠️（后端位置 / 扩展状态 / 快捷方式 / 激活提示 / 下一步）。

---

## 5. 新特性整合（本轮新增，必须纳入）

### 5.1 License 机器绑定 —— 界面自助激活（已确认）
**机制**（离线、机器绑定、无网络）：
1. 后端算**机器码**（主板 UUID 等哈希），缓存到 `<exe目录>\.machine_code`。
2. LicenseGate 界面显示机器码，同事复制发给管理员。
3. 管理员跑 `scripts/gen_license.py <机器码>`（HMAC 用内置 SECRET 签名）→ 得 license 串。
4. 同事在 LicenseGate 粘贴 → 后端验签 → 写 `.license`（`<exe目录>\.license`，免管理员时回退 `%APPDATA%\YourAgent\.license`）→ 下次静默启动。

**安装器要做的**：
- **不自动激活**（每台机器码唯一，无法自动化）。
- 安装结束（§4 步骤 G）弹中文提示："首次启动需激活：打开后会显示『机器码』，发给管理员换取 license 后粘贴即可。"
- 安装器**不打包、不生成、不写入** license；激活完全走应用内 LicenseGate 界面。

### 5.2 TRACE32 MCP —— 不打包，文档注明（已确认）
- trace32 是嵌入式调试小众功能，需连真实 TRACE32 硬件 + 本机 python + `lauterbachdebugger_mcp`。
- 绿色包**不打包** `lauterbachdebugger_mcp`（不加入 spec hiddenimports）。
- **已知问题**：`registry.py` 冻结模式用裸 `"python"` 跑 `-m lauterbachdebugger_mcp`，新机器无 python 会失效——符合"不打包"决策，属预期。
- 文档/README 注明："如需 TRACE32 功能，本机须安装 python + `lauterbachdebugger_mcp` + TRACE32，并在设置里配置 T32_HOST/T32_PORT。"

### 5.3 已就绪、无需额外处理的新特性
- **STT 离线语音**：vosk 模型（`models/vosk-cn`）+ DLL 已打包。
- **双/次侧边栏入口**：`package.json` 已含 `your-agent.chatView` + `your-agent.chatViewSecondary`。
- **Splash 启动动画 + 品牌**：前端，随 Tauri 打包。
- **文件日志/诊断面板**：后端已含，`logs/` 目录运行时生成。

---

## 6. 测试策略

1. **install.ps1 逻辑单测**：VS Code 路径探测、路径校验、settings.json merge 抽成纯函数，用假目录结构 mock，PowerShell 断言。
2. **场景矩阵**（手动过）：

| 维度 | 变体 |
|---|---|
| VS Code | 用户级装 / 系统级装 / 没装 |
| 安装目录 | 默认 / 深层自定义 / 带空格 / 带中文 |
| 旧进程 | your-agent.exe 在跑 / 没跑 |
| `code` PATH | 在 / 不在（验证手动解压兜底） |
| 重复安装 | 全新 / 覆盖升级 |
| License | 未激活（首次）/ 已激活 |

3. **干净 VM 验证**（金标准）：全新 Win10/11 VM（不装 VS Code），双击安装器走完整流程：检测提示 → 装 VS Code → 重装 → 扩展出现 → 葡萄图标开聊天 → LicenseGate 激活。这是唯一能证明"所有电脑能跑"的方式。
4. **Dry-run 模式**：install.ps1 加 `-DryRun` 开关，只打印将要做的事，不真执行。

**验收标准**：全新 VM 上，双击安装器 → 按提示装好 VS Code → 重跑安装器 → VS Code 葡萄图标点开能聊天 + LicenseGate 能完成激活，全程无需手配 backendPath。

---

## 7. 已知限制

- 仅 Windows 10/11 x64。
- 不代码签名 → SmartScreen/杀毒可能拦截（用提示缓解）。
- License 需管理员逐台生成（机器绑定本质决定）。
- TRACE32 不在绿色包内开箱可用（需本机环境）。
- VS Code 便携版/Insiders 不主动支持。

---

## 8. 交付物

- `vscode-extension/installer/installer.nsi` —— NSIS 壳（自解压 + 启动 install.ps1）
- `vscode-extension/installer/install.ps1` —— 编排脚本（预检/安装/报错/日志）
- `vscode-extension/installer/configure-settings.ps1` —— backendPath JSON merge
- `vscode-extension/installer/install-extension.ps1` —— 扩展安装（code CLI + 手动解压兜底）
- `YourAgent-Setup.exe` —— 最终单文件安装器（约 175MB）
