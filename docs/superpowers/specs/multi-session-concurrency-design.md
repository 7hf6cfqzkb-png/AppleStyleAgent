# AgentGrap 多会话并发 — 详细设计文档

> 场景：独立客户端，创建一个 workspace，在 workspace 内依次创建三个会话，分别调用 gitlab-review-orchestrator 进行 boot1、boot2、app 的代码 Review。创建下一个会话时，前一个会话仍在执行任务中。

---

## 一、架构概览

```
独立客户端 (Tauri)
    │
    ├─ 前端 React（SPA，Tauri 嵌入）
    │     ├─ Sidebar      → 管理 workspace + session
    │     ├─ ChatView     → 显示消息
    │     └─ InputArea    → 发送 prompt
    │
    └─ WebSocket（ws://127.0.0.1:8000/ws/chat）
         │
         ▼
    后端 FastAPI（ws_chat 协程）
         │
         ├─ agent（局部变量，per-connection）
         ├─ _streaming_sessions（局部变量，per-connection）
         ├─ _prompt_queues（局部变量，per-connection）
         └─ _run_stream() → agent.stream() → Claude Code SDK
                                │
                                ▼
                          claude.exe 子进程
```

---

## 二、关键架构约束（代码依据）

### 约束 1：每个 WebSocket 连接持有独立的 agent

[ws.py:267-278](your_agent/service/ws.py#L267-L278)：

```python
async def ws_chat(websocket: WebSocket):
    await websocket.accept()
    session_id = None
    agent: Agent | None = None          # ← 每个连接只有 1 个 agent
    agent_model: str | None = None
    session_auto_model: dict[str, str] = {}
    _streaming_sessions: set[str] = set()  # ← per-connection
    _prompt_queues: dict[str, list[dict]] = {}  # ← per-connection
```

独立客户端的 Tauri 窗口只有一个 WebSocket 连接。三个会话共享同一个 `agent`、`_streaming_sessions`、`_prompt_queues`。

### 约束 2：session 切换时 agent 被销毁重建

[ws.py:709-720](your_agent/service/ws.py#L709-L720)：

```python
if (
    agent is None
    or new_session_id != session_id        # ← 切换到不同 session → True
    or config.anthropic_model != agent_model
    or not _is_agent_alive(agent)
):
    if agent is not None:
        try:
            await agent.__aexit__(None, None, None)  # ← 销毁旧 agent，杀 claude.exe
        except Exception:
            pass
        set_active_agent(None)
    # ... 创建新 agent ...
```

只要 `new_session_id != session_id`，旧 agent 就被 `__aexit__` 销毁。**切换会话 = 销毁前一个会话的 agent。**

### 约束 3：`_run_stream` 是后台异步任务

[ws.py:843](your_agent/service/ws.py#L843)：

```python
asyncio.create_task(_run_stream())
continue  # ← 主循环立即返回，不等待流结束
```

`_run_stream` 在后台运行，但引用的 `agent` 变量是 `nonlocal` 绑定（[ws.py:789](your_agent/service/ws.py#L789)）。当外层 handler 销毁 agent 并创建新的后，旧 `_run_stream` 中 `agent.stream()` 会因进程被杀而抛异常，`finally` 块执行清理。

### 约束 4：前端切换会话保存/恢复消息

[chatSlice.ts:154-172](desktop/src/store/chatSlice.ts#L154-L172)：

```typescript
switchSession: (sessionId) => {
    // 保存当前消息到 messagesBySession
    if (state.activeSessionId && state.messages.length > 0) {
        state.messagesBySession[state.activeSessionId] = [...state.messages]
    }
    const sessionMsgs = state.messagesBySession[sessionId] || []
    const isStreaming = state.streamingSessionId === sessionId && state.streaming
    set({
        activeSessionId: sessionId,
        messages: sessionMsgs,          // ← 加载新会话的消息
        streaming: isStreaming,          // ← 只有同 session 才显示 streaming
        ...
    })
}
```

### 约束 5：发送按钮仅在无文本时禁用

[InputArea.tsx:323](desktop/src/components/InputArea.tsx#L323)：

```typescript
if (!text && attachments.length === 0 && !hasActiveAttach && !hasActiveLine) return
// 注意：没有 streamingSessionId 检查 — 已移除
```

这意味着用户可以在 streaming 期间发送新消息。

---

## 三、场景追踪

### Step 1：创建工作空间

**前端：**
1. 用户点击 "New Workspace" → WorkspaceDialog 弹出
2. 用户选择目录 `D:\Projects` → `confirmWorkspace()` 调用 `addWorkspace("D:\\Projects")`
3. [configSlice.ts:334-341](desktop/src/store/configSlice.ts#L334-L341)：workspace 写入 localStorage
4. 同时 PUT `/workspaces` 到后端 → [session_manager.py:321-329](your_agent/service/session_manager.py#L321-L329) 写入 SQLite

**状态：** `workspaces = ["D:\\Projects"]`

### Step 2：创建会话 1（boot1）

**前端：**
1. 用户点击 workspace 旁的 "+" → [Sidebar.tsx:125-128](desktop/src/components/Sidebar.tsx#L125-L128)
2. `newChatInWorkspace("D:\\Projects")` 调用：
   - `addSession({ id: "sess_aaa", title: "New Chat [1]", workspace: "D:\\Projects", ... })`
   - `setActive("sess_aaa")`
   - `switchSession("sess_aaa")` → [chatSlice.ts:154](desktop/src/store/chatSlice.ts#L154)
   - `persistSession("sess_aaa", ...)` → POST `/sessions`

**前端状态：** `activeSessionId = "sess_aaa"`, `streaming = false`, `messages = []`

### Step 3：发送 boot1 Review 请求

**前端：**
1. 用户输入 `@gitlab-review-orchestrator review boot1`
2. [InputArea.tsx:354-430](desktop/src/components/InputArea.tsx#L354-L430) `handleSubmit()`：
   - `setStreaming(true)`, `setStreamingSession("sess_aaa")`
   - WebSocket 发送 `{ type: "prompt", session_id: "sess_aaa", text: "@gitlab-review-orchestrator review boot1", ... }`

**后端：**
1. [ws.py:491](your_agent/service/ws.py#L491)：接收 `msg_type == "prompt"`
2. `new_session_id = "sess_aaa"`, `session_id = None`
3. [ws.py:710](your_agent/service/ws.py#L710)：`agent is None` → True → 创建新 agent
4. `agent = Agent(config)` → `await agent.__aenter__()` → 启动 claude.exe
5. `agent_model = "deepseek-v4-flash"`
6. `session_id = "sess_aaa"`（[ws.py:772](your_agent/service/ws.py#L772)）
7. `_streaming_sessions.add("sess_aaa")`（[ws.py:781](your_agent/service/ws.py#L781)）
8. `asyncio.create_task(_run_stream())` → 后台开始流处理

**后端状态：**
```
agent = <Agent for sess_aaa>
session_id = "sess_aaa"
_streaming_sessions = {"sess_aaa"}
_prompt_queues = {}
(agent_model = "deepseek-v4-flash")
```

**前端状态：**
```
activeSessionId = "sess_aaa"
streamingSessionId = "sess_aaa"   ← MessageList 显示 "thinking…"
streaming = true
messages = [..., assistant messages streaming in]
```

### Step 4：创建会话 2（boot2）— 会话 1 仍在执行中

**前端：**
1. 用户点击 "+" → `newChatInWorkspace("D:\\Projects")`
2. 新 session `sess_bbb` 被创建
3. `setActive("sess_bbb")` → `switchSession("sess_bbb")` → 加载 sess_bbb 的空消息
4. `streaming = false`（[chatSlice.ts:167](desktop/src/store/chatSlice.ts#L167)，因为 `streamingSessionId("sess_aaa") !== "sess_bbb"`）
5. 用户输入 `@gitlab-review-orchestrator review boot2`，点击发送
6. WebSocket 发送 `{ type: "prompt", session_id: "sess_bbb", ... }`

**前端状态（发送前）：**
```
activeSessionId = "sess_bbb"
streaming = false          ← sess_aaa 的状态被隐藏
messages = []              ← sess_bbb 的消息
messagesBySession = { "sess_aaa": [...boot1 的消息...] }
```

### Step 5：后端处理 boot2 — **关键：会话 1 的 agent 被销毁**

**后端：**
1. 接收：`new_session_id = "sess_bbb"`, `session_id = "sess_aaa"`
2. [ws.py:778](your_agent/service/ws.py#L778)：`"sess_bbb" in _streaming_sessions`？→ False（只有 sess_aaa 在）
3. [ws.py:710](your_agent/service/ws.py#L710)：
   - `agent is None`？→ False
   - **`new_session_id != session_id`？→ True（sess_bbb ≠ sess_aaa）** ← 关键分支
4. 旧 agent 被销毁（[ws.py:715-720](your_agent/service/ws.py#L715-L720)）：
   ```
   agent.__aexit__() → client.disconnect() → transport.close() → 杀 claude.exe
   ```
5. **后果：sess_aaa 的 `_run_stream` 后台任务中的 `agent.stream()` 因进程被杀而抛异常**
6. sess_aaa 的 `_run_stream` 进入 `except Exception` → `finally` 块 → 清理 `_streaming_sessions.discard("sess_aaa")` → 尝试发 `done` → **agent 已被销毁，`done` 发送可能失败**
7. 为 sess_bbb 创建新 agent（[ws.py:734-755](your_agent/service/ws.py#L734-L755)）
8. `session_id = "sess_bbb"`
9. `_streaming_sessions.add("sess_bbb")`
10. `asyncio.create_task(_run_stream())` → 后台开始流处理

**后端状态（boot2 启动后）：**
```
agent = <Agent for sess_bbb>      ← 旧 agent 已销毁
session_id = "sess_bbb"
_streaming_sessions = {"sess_bbb"} ← sess_aaa 已被清理
_prompt_queues = {}
```

### Step 6：创建会话 3（app）— 重复 Step 4-5

会话 2（boot2）的 agent 被销毁，会话 3（app）的 agent 被创建。流程与 Step 5 完全相同。

**最终状态：**
```
agent = <Agent for sess_app>
session_id = "sess_app"
_streaming_sessions = {"sess_app"}
```

---

## 四、信息流总结

```
┌─────────────────────────────────────────────────┐
│                   独立客户端                      │
│                                                  │
│  sess_aaa(boot1)   sess_bbb(boot2)  sess_ccc(app)│
│       │                 │               │        │
│       │  ① 发送 prompt   │               │        │
│       ▼                 │               │        │
│  agent_aaa 创建         │               │        │
│  _run_stream_aaa 后台跑  │               │        │
│       │                 │               │        │
│       │         ② 发送 prompt           │        │
│       │                 ▼               │        │
│       │         agent_aaa.__aexit__()   │        │
│       │         claude.exe 被杀          │        │
│       │         _run_stream_aaa 抛异常   │        │
│       │         agent_bbb 创建           │        │
│       │         _run_stream_bbb 后台跑   │        │
│       │                 │               │        │
│       │                 │       ③ 发送 prompt   │
│       │                 │               ▼        │
│       │                 │       agent_bbb.__aexit__()
│       │                 │       agent_ccc 创建     │
│       │                 │       _run_stream_ccc 后台跑
│       ▼                 ▼               ▼        │
│   ❌ 被中断          ❌ 被中断        ✅ 正在执行  │
└─────────────────────────────────────────────────┘
```

**只有最后一个会话（app）的 Review 任务能完成。前两个会话的 agent 在新会话启动时被销毁。**

---

## 五、不确定项

**未验证：agent 被 `__aexit__` 销毁后，sess_aaa 的 `done` 消息是否能成功发送到前端**

- [ws.py:823-831](your_agent/service/ws.py#L823-L831)：`done` 发送在 `finally` 块中，有 `try/except` 包裹
- 但 `agent.__aexit__()` 在发送 `done` **之前**调用（在外层 handler 中，非 `finally` 块中）
- 实际顺序：外层 handler 先调用 `agent.__aexit__()` → 然后创建新 agent → 新 agent 的 `_run_stream` 启动
- sess_aaa 的 `_run_stream` 的 `finally` 块中发送 `done` 可能失败（agent 已断开），但 `except: pass` 静默吞掉异常
- **结论：sess_aaa 的 `done` 大概率没发出去。前端 sess_aaa 的 `streaming` 状态可能残留。**（标注为未验证）

---

## 六、与 Claude Code 的行为差异

| 维度 | AgentGrap（单 WebSocket 连接） | Claude Code |
|------|-------------------------------|-------------|
| 多会话并行 | ❌ 不支持——新会话销毁旧 agent | N/A（没有"会话"概念） |
| 同连接多任务 | ❌ 互斥——只有最后创建的任务存活 | 顺序处理，不中断上一个 |
| 多窗口并行 | ✅ 每窗口独立 WebSocket → 独立 agent | 每终端独立进程 |