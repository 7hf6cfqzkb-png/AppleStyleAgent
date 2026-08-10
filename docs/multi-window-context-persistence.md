# 多窗口 & 上下文持久化 — 需求规格

> 2026-08-10 | 待用户最终确认

---

## 1. 多窗口共享后端

### 场景

- 多个 VSCode 窗口
- VSCode + 独立窗口
- 启动顺序随机

### 需求

| # | 需求 | 方案 |
|---|------|------|
| 1.1 | 第一个启动的创建后端，后续启动的复用已有后端 | `ensureBackend` 检测 `/health` → 端口已被 AgentGrap 占用 → 复用 |
| 1.2 | 独立窗口双击 AgentGrap.exe，检测端口被占用 → 连到已有后端，只启动 Tauri 窗口 | `standalone_app.py` 改造 |
| 1.3 | 最后一个窗口关闭，**不杀后端** | 仅 `Agent Grap: Stop` 命令或系统关机才杀 |
| 1.4 | 关闭一个窗口不影响其他窗口 | 窗口只是 WebSocket 客户端，后端独立进程 |

---

## 2. Agent 生命周期

### 当前问题

Agent 报任何错（402/400/500/超时）→ `invalidate_agent = True` → agent 销毁 → 上下文丢失。

### 核心概念

- **一个后端进程 = 一个 Claude Code 子进程 = 一个 agent**
- 切换 session 时：当前 subprocess 保存上下文到 `.claude/projects/` 磁盘 → 杀掉旧 subprocess → 启动新 subprocess，传 `--resume <目标session>` → 新 subprocess 从磁盘恢复上下文
- 上下文在磁盘上持久化，切换 session 不丢上下文
- 真正的"销毁"只发生在**后端进程退出**时（此时磁盘上的上下文仍保留，下次启动可恢复）

### 需求

| # | 需求 | 方案 |
|---|------|------|
| 2.1 | Agent 报任何错（402/400/500/超时）都不销毁，只向前端发 error 消息 | 移除 `invalidate_agent` 逻辑。用户切换订阅/充值后直接继续对话，上下文不丢 |
| 2.2 | 用户切换到另一个 session | 保存当前 subprocess 上下文 → 杀旧 subprocess → 启动新 subprocess，传 `--resume <目标session>` → 从磁盘恢复上下文 → 用户看到历史消息 → agent 继续对话 |
| 2.3 | 后端进程退出（VSCode 关闭 / 独立窗口关闭 / 任务管理器杀进程） | agent 自然销毁；下一个启动的后端创建新 agent，从磁盘恢复 session 上下文（见 §3） |
| 2.4 | 删除 chat | 清除该 session 的一切：DB 消息 + 磁盘上下文（`.claude/projects/` 下对应 session 文件） |

---

## 3. 上下文持久化

### 当前问题

`InMemorySessionStore`（SDK 侧会话镜像）进程重启后清空。但 Claude Code 的上下文实际存在 `.claude/projects/` 磁盘上——两者独立。

### 修复

**不需要替换 `InMemorySessionStore`**。只要在 `build_options` 中传 `resume=<session_id>`，SDK 的 `session_resume.py` 自动从磁盘加载 session 数据到临时目录，Claude Code 子进程从临时目录恢复上下文。

### 需求

| # | 需求 | 方案 |
|---|------|------|
| 3.1 | 重启后端 / 重启电脑后，打开已有 session → agent 恢复之前的上下文，继续任务 | 传 `resume=<session_id>` 给 SDK，Claude Code 从 `.claude/projects/` 磁盘恢复 |
| 3.2 | 长期空闲后继续对话 → agent 接续之前任务 | Claude Code 原生支持，session 在磁盘上不丢 |
| 3.3 | API 缓存 5 分钟 TTL 不可控，缓存失效后首次请求多花一点 token → 可接受 | 无需额外处理 |

---

## 4. 多窗口并发

### 需求

| # | 场景 | 方案 |
|---|------|------|
| 4.1 | 两个窗口操作**同一 session** | 串行化：B 的 prompt 排队，等 A 的回复完成后再处理。B 窗口显示 "另一个窗口正在此会话中处理任务，请等待…" |
| 4.2 | 两个窗口操作**不同 session** | 各自独立，互不干扰——agent 内部按 session_id 路由上下文 |

---

## 5. 前端断线恢复

### 需求

| # | 需求 | 方案 |
|---|------|------|
| 5.1 | WebSocket 断开 → 前端自动重连 | `useWebSocket` 增加重连逻辑 |
| 5.2 | 重连后自动打开当前 session，加载历史消息 | 重连 → `openSession` → 显示历史消息 |
| 5.3 | 显示"上下文已恢复"提示 | 前端 toast 通知 |
| 5.4 | 窗口 A 改了 session 标题 → 窗口 B 同步更新 | 后端在标题变更时广播 `type: "session_updated"` 到所有 WebSocket 连接，前端刷新列表 |

---

## 6. 模型 / 订阅切换

| # | 场景 | 方案 |
|---|------|------|
| 6.1 | 用户在 Settings 切换模型 | 当前 session 的下一次请求自动使用新模型。SDK 有 `set_model()` 方法，无需重建 agent，上下文不丢 |
| 6.2 | 用户在 Settings 切换 API key / base URL（换订阅） | 标记当前 subprocess 为脏，下一个请求重建 subprocess（带新 key/URL），传 `--resume` 恢复上下文。用户无感知 |

---

## 7. 不做的

| # | 事项 | 原因 |
|---|------|------|
| 7.1 | API 缓存 TTL 延长 | API 服务端行为，不可控 |
| 7.2 | 空闲超时自动杀后端 | 无意义，保活代价极小 |
| 7.3 | 两个窗口同时操作同一 session 并发 | 串行化更安全，无并发需求 |

---

## 8. 需要改动的文件

| 文件 | 改动 |
|------|------|
| `your_agent/core/agent.py` | SessionStore 持久化 |
| `your_agent/tools/registry.py` | build_options 支持 resume |
| `your_agent/service/ws.py` | Agent 报错不销毁 + 并发控制 |
| `standalone_app.py` | 端口被占用时复用已有后端 |
| `desktop/src/hooks/useWebSocket.ts` | 断开自动重连 + 恢复会话 |
| `desktop/src/store/chatSlice.ts` | 重连后 openSession |
| `vscode-extension/src/extension.ts` | 确保端口复用逻辑正确 |