# Workspace 可见性、Sidebar 调整 & continue_conversation 修复 — 设计规格

> 2026-08-10 | 已确认

---

## 1. 问题陈述

新电脑安装 AgentGrap 后，打开 VS Code 出现以下问题：

1. **残留 workspace**：未手动创建，但 "AgentGrap" workspace 已存在于列表中
2. **两个 chat 面板**：Primary Sidebar 和 Secondary Sidebar 各加载一个 chat webview
3. **删除后复活**：删除 workspace 和 chat 后重启 VS Code，workspace 重新出现
4. **`continue_conversation` 崩溃**：发送消息时报错 `"AgentConfig" object has no field "continue_conversation"`，触发误重连
5. **消息归属错误**：首次发消息默认进入自动注册的 workspace session，而非独立 chat

---

## 2. 根因分析

### 2.1 Workspace 自动注册时机错误

`desktop/src/store/configSlice.ts` 的 `initFromConfig()` 在**每次页面加载时**自动将安装目录注册为 workspace：

```javascript
// configSlice.ts 第 223-228 行（当前代码）
const workspaces = [...state.settings.workspaces]
if (cfg.project_root && !workspaces.includes(cfg.project_root)) {
  workspaces.unshift(cfg.project_root)
  try { localStorage.setItem('workspaces', JSON.stringify(workspaces)) } catch {}
}
```

`Debug_NewComputerLog.log` 的设计文档规定：自动注册应发生在**用户首次发消息时**，而非页面加载时。当前实现过早，导致：
- 新电脑一打开就有 workspace（应为空白）
- 删除后重启又回来（每次加载都重新添加）
- 消息默认进入 workspace session

### 2.2 双 Sidebar 注册

`package.json` 同时注册了 `activitybar`（Primary）和 `secondarySidebar`（Secondary）两个 view container。当两个 Sidebar 面板同时打开时，VS Code 各自 resolve webview，产生两个独立 chat 实例。

### 2.3 AgentConfig 字段缺失

`multi-window-context-persistence.md` §2.2 和 §3.1 要求实现 session 切换时传 `--resume` 恢复上下文。实现时：
- `ws.py` 第 635 行新增 `config.continue_conversation = True`（实现 §2.2）
- `registry.py` 使用 `getattr(config, 'resume', None)`（实现 §3.1）
- 但 `AgentConfig`（`config.py`）未添加这两个字段

Pydantic v2 的 `BaseSettings` 不允许通过 `__setattr__` 设置未定义的属性，导致崩溃。崩溃触发 WebSocket handler 异常 → 前端检测到断连 → 显示 "reconnecting" → 重连成功后显示 "连接已恢复，会话已同步"。

---

## 3. 设计方案

### 3.1 Sidebar 调整

**目标**：只保留 Secondary Bar，移除 Primary Sidebar。

| 文件 | 变更 |
|------|------|
| `vscode-extension/package.json` | 移除 `contributes.viewsContainers.activitybar` 和 `contributes.views.activitybar`；保留 `secondarySidebar` |
| `vscode-extension/src/extension.ts` | 移除 `chatView` 的 `resolveWebviewView` 注册；保留 `chatViewSecondary` |

### 3.2 Workspace 可见性

**目标**：自动注册的 workspace 不显示在 UI 中，只有手动创建的 workspace 可见。

**规则**：
- 手动创建的 workspace → 显示在 "New Workspace" 列表下
- 自动注册的 workspace（安装目录 / VS Code 文件夹）→ 隐式，仅作为 session.workspace 的文件路径，UI 不可见
- session 的 workspace 为隐式时 → 在 UI 上显示为独立 chat（不在任何 workspace 下）

**变更**：

| 文件 | 变更 |
|------|------|
| `desktop/src/store/configSlice.ts` | `initFromConfig()` 中移除自动注册 workspace 的逻辑（第 223-228 行）。workspace 列表只从 localStorage 读取手动创建的。 |
| `desktop/src/store/sessionSlice.ts` | 在创建 session 的流程中，当无手动 workspace 时：设置 `session.workspace = 隐式路径`，但不写入 localStorage 的 workspace 列表 |

### 3.3 首次发消息时的隐式 workspace

**目标**：用户首次发消息（无手动 workspace 时），session.workspace 按场景分配。

| 场景 | session.workspace | 来源 |
|------|------------------|------|
| 独立窗口 | 安装目录 | 后端 `/config` 返回的 `project_root` |
| VS Code 插件（有打开文件夹） | VS Code 当前文件夹 | extension.ts 通过 postMessage 传递 `workspaceRoot` |
| VS Code 插件（无打开文件夹） | 安装目录 | fallback 到 `project_root` |

**实现要点**：
- 前端在 `sendMessage` / `createSession` 时检查是否有手动 workspace
- 如果没有 → 使用隐式 workspace 路径，但不添加到 workspace 列表
- 如果有 → session 归属当前活动 workspace（沿用原有逻辑）

**VS Code workspace 文件夹传递**：
- 需确认 `extension.ts` 是否已通过 postMessage 发送 `workspaceRoot`
- 如未发送，在 `resolveWebviewSecondary` 中新增 `webview.postMessage({ type: 'workspaceRoot', path: vscode.workspace.workspaceFolders?.[0]?.uri.fsPath })`
- 前端接收后存入 Redux store，供 session 创建时使用

### 3.4 continue_conversation Bug 修复

**目标**：补全 `multi-window-context-persistence.md` §2.2 和 §3.1 的实现。

| 文件 | 变更 |
|------|------|
| `your_agent/core/config.py` | `AgentConfig` 新增 `continue_conversation: bool = False` 和 `resume: str \| None = None` |

修复后：
- `ws.py` 第 635 行 `config.continue_conversation = True` 不再崩溃
- `registry.py` 的 `getattr(config, 'resume', None)` 能正确读取字段值
- WebSocket handler 不再因字段缺失而崩溃 → 不再触发误重连

### 3.5 engines.vscode 版本

| 文件 | 变更 |
|------|------|
| `vscode-extension/package.json` | `engines.vscode` 从 `^1.80.0` 改为 `^1.95.0`，明确声明需要 secondarySidebar 支持 |

---

## 4. Workspace 优先级（更新后）

### 独立窗口

| 前提条件 | 用户操作 | session.workspace |
|---------|---------|------------------|
| 有手动 workspace | 在 workspace 内点 "+" | 该 workspace |
| 有手动 workspace | 点 "New Chat" / 首次发送 | 安装目录（隐式） |
| 无手动 workspace | 点 "New Chat" / 首次发送 | 安装目录（隐式） |

### VS Code 插件窗口

| 前提条件 | 用户操作 | session.workspace |
|---------|---------|------------------|
| 有手动 workspace | 在 workspace 内点 "+" | 该 workspace |
| 有手动 workspace | 点 "New Chat" / 首次发送 | VS Code 当前文件夹（隐式） |
| 无手动 workspace | 点 "New Chat" / 首次发送 | VS Code 当前文件夹（隐式）；无文件夹时 fallback 到安装目录 |

### Chat 选择规则（不变）

1. 手动创建了 workspace → Chat 自动创建在此 workspace 内
2. 在 workspace 内点击 "+" 创建新 Chat → 消息隶属于该 chat
3. 最后创建的 workspace 或 Chat 为当前活动对象

---

## 5. 与已有规格的兼容性

### vs `Debug_NewComputerLog.log`

- workspace 优先级核心逻辑保留，仅调整自动注册时机（页面加载 → 首次发消息）和可见性（可见 → 隐式）
- Chat 选择规则完全不变

### vs `multi-window-context-persistence.md`

| 条目 | 兼容性 |
|------|--------|
| §1.1-1.4 多窗口共享后端 | ✅ 不受影响 |
| §2.1 Agent 报错不销毁 | ✅ 不受影响 |
| §2.2 切换 session 恢复上下文 | ✅ **修复完善此功能**（补全 AgentConfig 字段） |
| §2.3 后端退出 agent 销毁 | ✅ 不受影响 |
| §2.4 删除 chat 清除数据 | ✅ 不受影响 |
| §3.1 传 resume 恢复上下文 | ✅ **修复完善此功能**（resume 字段生效） |
| §3.2-3.3 长期空闲 / API 缓存 | ✅ 不受影响 |
| §4.1-4.2 多窗口并发 | ✅ 不受影响 |
| §5.1-5.3 断线重连 | ✅ **减少误触发**（不再因 continue_conversation 崩溃而断连） |
| §5.4 标题变更广播 | ✅ 不受影响 |
| §6.1-6.2 模型/订阅切换 | ✅ 不受影响 |

---

## 6. 需要改动的文件清单

| # | 文件 | 改动内容 |
|---|------|---------|
| 1 | `vscode-extension/package.json` | 移除 activitybar container + chatView；保留 secondarySidebar；engines.vscode → ^1.95.0 |
| 2 | `vscode-extension/src/extension.ts` | 移除 chatView resolver；保留 chatViewSecondary；确认/新增 workspaceRoot postMessage |
| 3 | `desktop/src/store/configSlice.ts` | 移除 initFromConfig 中的 workspace 自动注册（第 223-228 行） |
| 4 | `desktop/src/store/sessionSlice.ts` | session 创建时：无手动 workspace → 使用隐式 workspace 路径，不写入 workspace 列表 |
| 5 | `your_agent/core/config.py` | AgentConfig 新增 `continue_conversation: bool = False`、`resume: str \| None = None` |

---

## 7. 测试验证

| 场景 | 预期结果 |
|------|---------|
| 新电脑安装，打开 VS Code | Secondary Bar 有 AgentGrap 图标；workspace 列表为空；无 chat |
| 新电脑首次发消息 | 创建独立 chat；session.workspace = VS Code 文件夹（隐式）；workspace 列表仍为空 |
| 删除 chat 后重启 | chat 不复活 |
| 手动创建 workspace | workspace 显示在列表中 |
| 在 workspace 内发消息 | session 归属该 workspace |
| 切换 session | 不报 continue_conversation 错误；上下文正常恢复 |
| 同时打开 Primary + Secondary Sidebar | 只有 Secondary Bar 有 AgentGrap |
| VS Code 无打开文件夹时发消息 | session.workspace = 安装目录（隐式） |
