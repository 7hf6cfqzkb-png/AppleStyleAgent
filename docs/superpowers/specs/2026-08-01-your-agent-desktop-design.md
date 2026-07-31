# Your Agent Desktop — 设计规格文档

> 2026-08-01 | 版本 1.0 (经过 brainstorming 确认)

---

## 一、概述

基于现有 `your_agent` Python agent 框架，开发一个 **Tauri v2 桌面客户端**，提供类 Claude Code 桌面应用的交互体验。用户通过图形化界面与 agent 对话，无需接触命令行。

### 核心理念

- **Python 不动**：现有 `your_agent` 代码零改造，作为 sidecar 进程运行
- **Tauri 做壳**：Rust 管理进程生命周期和系统集成，React 渲染 UI
- **iOS 26 风格**：毛玻璃、阴影、弹性动画、深色模式
- **超低耦合度**：每层可独立启动和开发，互不依赖

### 架构决策记录 (ADR)

| 决策 | 选项 | 理由 |
|------|------|------|
| 分层策略 | A) 分层独立可运行 | B 独立 repo 太重，C 插件式过度设计 |
| 会话管理 | A) Agent 1:1 绑定 WebSocket | Agent 天然适配单次对话生命周期 |
| Rust 职责 | C) webSocket直连+Rust系统操作 | 流式低延迟，Rust 只做系统壳 |
| 项目结构 | A) Monorepo 顶层分域 | 不破坏现有 Python 布局 |
| 组件通信 | A) Zustand 单 store + 切片 | 组件纯渲染，切片互不引用 |

---

## 二、架构

```
┌──────────────────────────────────────────────────────────┐
│  PythonAgent/                                            │
│                                                          │
│  your_agent/           ← 现有 Python 代码，扩展 service 层 │
│  ├── core/agent.py     ← Agent (不改)                     │
│  ├── service/          ← 扩展：WebSocket + REST + 会话管理  │
│  ├── cli/              ← CLI (不改)                       │
│  └── ...                                                 │
│                                                          │
│  desktop/              ← 全新 Tauri + React                │
│  ├── src-tauri/        ← Rust：进程守护、配置、系统托盘     │
│  └── src/              ← React：UI，直连 WebSocket         │
│                                                          │
│  通信：                                                   │
│  React ──WebSocket──→ Python (流式消息，不经过 Rust)       │
│  React ──Tauri API──→ Rust   (配置读写、系统事件)          │
└──────────────────────────────────────────────────────────┘
```

### 关键原则

- **每层可独立启动开发**：`uvicorn` 跑 Python、`npm run dev` 跑 React（mock WebSocket）、Rust 单独测
- **Agent 1:1 绑定 WebSocket 连接**：连接断开 → Agent 自然释放
- **流式消息直连**：Rust 不中转消息
- **API 契约先行**：Python 的 schemas.py 定义所有协议，Rust/React 侧据此生成类型

### 技术栈

| 层 | 技术 | 说明 |
|----|------|------|
| 桌面壳 | Tauri v2 | 跨平台窗口管理、sidecar 进程管理 |
| Rust 后端 | Rust | 薄胶水层：进程守护、配置读写、系统事件 |
| 前端框架 | React + TypeScript | UI 渲染 |
| 状态管理 | Zustand | 轻量、适配流式更新，切片互不引用 |
| 样式 | Tailwind CSS + 自定义 CSS | iOS 26 风格毛玻璃材质 |
| 动画 | Framer Motion（仅弹簧动画）+ CSS | 弹性动画用 spring，其余用 CSS |
| 图标 | Lucide Icons | SF Symbols 风格、1.5px 描边 |
| Python 服务 | FastAPI + WebSocket | 扩展现有 `your_agent/service/app.py` |
| 持久化 | SQLite（会话）+ JSON（配置）| 各司其职 |
| 打包 | PyInstaller（Python → exe/binary）| 用户无需安装 Python |

### 语言占比

```
Python   ████████████████████░░░░  ~70%  (服务层、agent逻辑，基本是现有代码)
Rust     ██░░░░░░░░░░░░░░░░░░░░░░  ~5%   (~200行：sidecar 管理、系统托盘)
TS/React ████████░░░░░░░░░░░░░░░░  ~25%  (聊天界面、会话面板，全部新写)
```

---

## 三、Python 服务层

### 新增模块

```
your_agent/service/
├── app.py              # ← 已有，FastAPI 入口 (需扩展)
├── ws.py               # 新增：WebSocket /ws/chat
├── session_manager.py  # 新增：会话 CRUD + SQLite
├── schemas.py          # 新增：请求/响应 Pydantic 模型
└── models_router.py    # 新增：REST 端点 (sessions, models, config)
```

### WebSocket：`/ws/chat`

流式对话核心通道，Agent 实例生命周期 = WebSocket 连接生命周期：

```
客户端 → 服务端:
{
  "type": "prompt",
  "text": "帮我修一下 tests/test_agent.py 的 flaky test",
  "session_id": "sess_abc123"   // 可选，不传则新建会话
}

服务端 → 客户端 (流式消息):
{"type": "thinking",     "text": "让我看一下测试文件..."}
{"type": "tool_call",    "tool": "Read", "input": {...}}
{"type": "tool_result",  "tool": "Read", "output": "文件内容..."}
{"type": "assistant",    "text": "我发现了问题..."}
{"type": "done",         "session_id": "sess_abc123"}
{"type": "error",        "message": "Budget exhausted"}
```

#### ws.py 核心逻辑（伪码）

```python
@router.websocket("/ws/chat")
async def ws_chat(websocket: WebSocket):
    await websocket.accept()
    session_id = None
    try:
        async with Agent(config) as agent:
            async for msg in websocket.iter_json():
                if msg["type"] == "prompt":
                    session_id = msg.get("session_id") or new_session_id()
                    async for sdk_msg in agent.stream(msg["text"]):
                        await websocket.send_json(format_sdk_message(sdk_msg))
                elif msg["type"] == "stop":
                    break
    except WebSocketDisconnect:
        pass  # Agent 随 __aexit__ 自然释放
    finally:
        if session_id:
            session_manager.mark_idle(session_id)
```

- `format_sdk_message()` 是纯函数，将 SDK 原始消息映射为 UI 协议
- SDK 消息类型与 UI 协议类型之间只需一次转换

### REST 端点

```
GET    /health                         健康检查（已有）
GET    /sessions                       会话列表
GET    /sessions/{id}                  会话详情（消息历史）
POST   /sessions/{id}/stop             中断当前生成
GET    /models                         可用模型列表 + 当前模型
GET    /config                         当前配置
PATCH  /config                         更新配置（模型切换等）
```

### GET /models 响应

```json
{
  "models": [
    {"id": "claude-fable-5",  "name": "Claude Fable 5",  "available": true},
    {"id": "claude-opus-5",   "name": "Claude Opus 5",   "available": true},
    {"id": "claude-sonnet-5", "name": "Claude Sonnet 5", "available": true},
    {"id": "claude-haiku-4.5","name": "Claude Haiku 4.5","available": true}
  ],
  "current": "claude-fable-5"
}
```

模型列表反映用户实际配置（包括自定义 `ANTHROPIC_BASE_URL` 指向的第三方服务），不硬编码。

### SessionManager

```python
class SessionManager:
    """管理会话元数据和消息持久化。
    与 Agent 完全解耦 —— Agent 不知道它的存在。
    SessionManager 通过 FastAPI 依赖注入到路由中。
    """
    def __init__(self, db_path: str): ...
    async def create(self, title: str, model: str) -> str: ...
    async def save_message(self, session_id: str, ...): ...
    async def list_sessions(self) -> list: ...
    async def get_messages(self, session_id: str) -> list: ...
    async def soft_delete(self, session_id: str): ...
    async def rename(self, session_id: str, title: str): ...
```

### schemas.py：API 契约

所有请求/响应模型集中定义，Rust/React 侧可用 JSON Schema 自动生成类型：

```python
class PromptRequest(BaseModel):
    type: Literal["prompt"]
    text: str
    session_id: str | None = None

class StreamMessage(BaseModel):
    type: Literal["thinking", "tool_call", "tool_result", "assistant", "done", "error"]
    text: str | None = None
    tool: str | None = None
    # ...
```

### 独立开发

```bash
# Python 服务层可独立启动和测试，不需要 Rust/React
uvicorn your_agent.service.app:app --port 8000
curl http://localhost:8000/health          # → {"status": "ok"}
websocat ws://localhost:8000/ws/chat       # 交互式测试
pytest tests/test_service.py -v
```

---

## 四、前端组件树

### Zustand Store 切片

```typescript
// 切片之间互不引用，需要跨域协调时由组件层组合
interface ChatSlice {
  messages: Message[];
  streaming: boolean;
  pendingToolCalls: Map<string, ToolCall>;
  sendMessage: (text: string) => void;
  stopGeneration: () => void;
}

interface SessionSlice {
  list: Session[];
  activeId: string | null;
  switchSession: (id: string) => void;
  createSession: () => void;
  deleteSession: (id: string) => void;
  renameSession: (id: string, title: string) => void;
}

interface ConfigSlice {
  models: Model[];
  currentModel: string;
  setModel: (id: string) => void;
  settings: AppSettings;
  updateSettings: (patch: Partial<AppSettings>) => void;
}

interface ConnectionSlice {
  status: 'connecting' | 'connected' | 'disconnected';
  error: string | null;
}
```

### 组件树（标注耦合边界）

```
App
├── SplashScreen              ← 独立，无 store 依赖
│
├── Sidebar                   ← 只消费 SessionSlice
│   ├── NewChatButton
│   ├── SessionList           ← 只读 session.list
│   │   └── SessionItem ×N    ← 派发 switch/delete/rename
│   └── SidebarFooter
│       └── SettingsButton    ← 触发设置面板，不持有状态
│
├── ChatView                  ← 只消费 ChatSlice + ConnectionSlice
│   ├── MessageList
│   │   ├── UserMessage       ← 纯展示，props 传入
│   │   └── AssistantMessage  ← 纯展示，props 传入
│   │       ├── ThinkingBlock   ← 可折叠，本地 state
│   │       ├── ToolCallBlock   ← 展开/折叠，本地 state
│   │       └── TextBlock       ← Markdown 渲染，纯展示
│   └── InputArea
│       ├── ModelSwitcher     ← 消费 ConfigSlice.models
│       ├── TextInput         ← 本地 state
│       ├── StopButton        ← streaming 时显示
│       └── ContextIndicator  ← 消费 ChatSlice token 用量
│
└── SettingsPanel             ← 消费 ConfigSlice + ConnectionSlice
    (模态，按需渲染)
```

### 组件耦合规则

| 规则 | 说明 |
|------|------|
| 叶子组件只接收 props | `UserMessage`, `TextBlock`, `ThinkingBlock` 等不允许 `useStore()` |
| 容器组件消费 store | `Sidebar`, `ChatView`, `SettingsPanel` 是唯一的 store 消费者 |
| 本地 UI state 用 `useState` | 折叠/展开、输入框文字等不影响全局的，不用 store |
| 组件之间不 import 对方 | `ChatView` 不 import `Sidebar` 的任何导出，反之亦然 |
| 共享类型从 `types.ts` 引入 | `Message`, `Session`, `Model` 等类型定义在一处 |

### WebSocket Hook：连接逻辑隔离

```typescript
// hooks/useWebSocket.ts — 唯一的 WebSocket 封装
function useWebSocket(url: string) {
  // 返回：{ status, send, lastMessage, reconnect }
  // 内部处理：连接、断线重连（指数退避）、JSON 解析
  // ChatView 不直接操作 WebSocket
}
```

即使将来换成 SSE 或 Tauri IPC，只改这一个 hook。

### 独立开发

```bash
cd desktop && npm run dev
# React 用 MockWebSocket 开发，不需要 Python 服务运行
# vitest 组件测试不依赖 Python/Rust
```

---

## 五、模型切换器

### 交互

```
┌─────────────────────────────┐
│  Claude Fable 5      ▾     │  ← 下拉触发器
└─────────────────────────────┘
          │ 点击
          ▼
┌─────────────────────────────┐
│  ● Claude Fable 5           │  ← 当前选中
│    Claude Opus 5            │  ← hover 高亮
│    Claude Sonnet 5          │
│    Claude Haiku 4.5         │
└─────────────────────────────┘
```

- 切换立即生效（`PATCH /config` + 本地持久化）
- 快捷键 `Ctrl+Shift+M` 聚焦
- 每个会话记住各自模型选择

### 配置面板（⚙ 入口）

```
┌─────────────────────────────────────┐
│  Settings                          ✕ │
│                                     │
│  ── API ──────────────────────────  │
│  API Key      [•••••••••••••••sk]   │
│  Base URL     [https://api.anthrop] │
│  Model        [Claude Fable 5  ▾]   │
│                                     │
│  ── Budget ───────────────────────  │
│  Max Budget   [$10.00        ]      │
│  Max Turns    [50            ]      │
│                                     │
│  ── Tools ────────────────────────  │
│  GitLab       [○] Enable            │
│  Browser      [○] Enable            │
│                                     │
│  ┌─────────────────────────────┐    │
│  │  📄 Open Config File        │    │
│  │  🔄 Reload Config           │    │
│  └─────────────────────────────┘    │
└─────────────────────────────────────┘
```

- **Open Config File**：系统默认编辑器打开 `~/.your_agent/config.json`
- **Reload Config**：重新读取并重启 sidecar 生效

---

## 六、会话管理

### 生命周期

```
新建 → idle → running → idle → ...
                    ↓ (用户取消/报错)
                  idle
                    ↓ (删除)
                    ✕ 软删除
```

### 多会话

- 侧边栏会话列表，点击切换
- 切换时从 SQLite 加载历史消息，渲染完整对话（通过 `GET /sessions/{id}` REST 拉取）
- 切换会话时：调用 `chatSlice.loadMessages(messages)` + `sessionSlice.setActive(id)`，跨域协调由组件完成
- 生成中切换：后台继续生成，侧边栏保留 spinner，切回时同步
- 每个会话记住自己的模型选择

### 标题自动生成

取用户首条 prompt 前 30 个字符，去除常见前缀。用户可双击重命名。

### SQLite 结构

```sql
CREATE TABLE sessions (
    id          TEXT PRIMARY KEY,
    title       TEXT NOT NULL,
    model       TEXT NOT NULL,
    created_at  TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at  TEXT NOT NULL DEFAULT (datetime('now')),
    is_deleted  INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE messages (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    session_id  TEXT NOT NULL REFERENCES sessions(id),
    seq         INTEGER NOT NULL,
    role        TEXT NOT NULL CHECK (role IN ('user','assistant','system')),
    type        TEXT NOT NULL CHECK (type IN ('text','thinking','tool_call','tool_result','error')),
    content     TEXT NOT NULL,
    meta        TEXT,
    created_at  TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX idx_messages_session ON messages(session_id, seq);
```

### 跨启动恢复

1. 启动时读取 `config.json` → 获取 `last_session_id`
2. 拉起 sidecar → `GET /sessions` → 渲染列表
3. 若有上次活跃会话 → 自动恢复对话视图
4. 否则显示空白新会话

---

## 七、数据流

### 消息流（一次对话）

```
用户键入 prompt
  → React InputArea.onSubmit
    → useWebSocket.send(json)
      → Python FastAPI /ws/chat
        → agent.stream()
          → for msg: yield json
            → React useWebSocket.lastMessage → store → 逐帧渲染
```

注意：流式消息不经过 Rust 中转。

### 配置/系统操作流

```
React → Tauri Command → Rust → 配置读写 / sidecar 状态查询 / 系统通知
```

### 前端状态（Zustand store）

```
AppState
├── chat: { messages, streaming, pendingToolCalls }
├── sessions: { list, activeId }
├── config: { models, currentModel, settings }
└── connection: { status, error }
```

切片之间互不引用。

### 本地存储布局

```
~/.your_agent/
├── config.json          ← Rust 管理：模型、权限、预算
├── sessions.db          ← Python (SessionManager) 管理：会话 + 消息
├── memory/              ← Python 管理：文件记忆（现有）
│   ├── MEMORY.md
│   └── *.md
└── logs/
    ├── agent.log
    └── sidecar.log
```

---

## 八、视觉设计：iOS 26 风格

### 整体基调

深色模式为主（平台自适应），浅色模式跟随系统。**不引入第三方 UI 库**，全部用 Tailwind CSS + 自定义 CSS 实现。

### 材质体系

| 层级 | 效果 | 用途 |
|------|------|------|
| Window 底色 | 深灰噪点纹理 + 极细微渐变 | 主窗口背景 |
| Sidebar | 毛玻璃 `blur(40px)` + `rgba(28,28,30,0.85)` | 侧边栏 |
| ChatView 背景 | 纯深色底 `#1C1C1E` | 对话区 |
| 消息气泡 | 微毛玻璃 `blur(10px)` + 圆角 18px | 用户/助手消息 |
| 悬浮面板 | 强毛玻璃 `blur(50px)` + 阴影 | 设置弹窗、模型下拉 |
| 按钮/控件 | 半透明 + hover 提亮 | 操作元素 |
| 分割线 | 1px `rgba(255,255,255,0.08)` | 区域分割 |

实现方式：三个 Tailwind utility class 覆盖全部毛玻璃场景：

```css
.glass-sidebar { background: rgba(28,28,30,0.85); backdrop-filter: blur(40px); }
.glass-bubble  { background: rgba(255,255,255,0.06); backdrop-filter: blur(10px); border-radius: 18px; }
.glass-panel   { background: rgba(28,28,30,0.92); backdrop-filter: blur(50px); box-shadow: 0 8px 30px rgba(0,0,0,0.5); }
```

### 阴影系统

| 级别 | 值 | 用途 |
|------|----|------|
| sm | `0 1px 3px rgba(0,0,0,0.3)` | 小卡片、标签 |
| md | `0 4px 12px rgba(0,0,0,0.4)` | 消息气泡 |
| lg | `0 8px 30px rgba(0,0,0,0.5)` | 弹窗、下拉面板 |
| xl | `0 20px 60px rgba(0,0,0,0.6)` | 模态框 |

### 动画规范

| 触发时机 | 动画 | 参数 | 实现 |
|----------|------|------|------|
| 启动 | Logo 缩放淡入 → 毛玻璃展开 → 界面渐显 | spring, ~1.2s | CSS @keyframes |
| 新消息 | 气泡从底部滑入 + 透明度 | spring, 300ms | Framer Motion |
| 流式输出 | 文字逐字淡入 | opacity, 50ms stagger | CSS animation-delay |
| 模型切换下拉 | 弹性展开 | spring, stiffness: 300 | Framer Motion |
| 侧边栏开关 | 平滑推移 | ease-out, 200ms | CSS transition |
| 工具调用展开 | 高度过渡 + 箭头旋转 | ease, 150ms | CSS transition |
| hover 控件 | 微缩放 1.02 + 阴影提升 | spring, 150ms | Framer Motion |
| 页面过渡 | 交叉淡入淡出 | ease, 200ms | Framer Motion AnimatePresence |

**Framer Motion 只用于需要弹簧物理的场景**，不全局使用。所有动画严格遵守只动画 `transform` 和 `opacity` 的原则。

### 启动动画时间线

```
0ms     Logo 出现 (scale 0.8→1, spring, 400ms)
400ms   品牌名淡化 (opacity 0→1, 300ms)
700ms   毛玻璃背景由中心向四周展开
900ms   界面淡入，启动完成
```

总时长 ~1.2s，可点击任意位置跳过直达界面。

### 深色模式

```css
:root {
  --bg-primary: #1C1C1E;
  --bg-sidebar: rgba(28, 28, 30, 0.85);
  --text-primary: rgba(255, 255, 255, 0.92);
  --text-secondary: rgba(255, 255, 255, 0.6);
  --border: rgba(255, 255, 255, 0.08);
}

@media (prefers-color-scheme: light) {
  :root {
    --bg-primary: #F2F2F7;
    --bg-sidebar: rgba(242, 242, 247, 0.8);
    --text-primary: rgba(0, 0, 0, 0.88);
    --text-secondary: rgba(0, 0, 0, 0.5);
    --border: rgba(0, 0, 0, 0.08);
  }
}
```

使用 CSS 自定义属性 + `prefers-color-scheme` 媒体查询，无需 JS。

### 字体

| 平台 | 字体 |
|------|------|
| macOS | SF Pro（系统原生） |
| Windows | Segoe UI Variable（系统原生） |

| 用途 | 字号 | 粗度 |
|------|------|------|
| 标题 | 15px | Semibold 600 |
| 正文 | 14px | Regular 400 |
| 辅助文本 | 12px | Regular 400 |
| 代码 | 13px | Mono |

CSS font-family: `-apple-system, 'Segoe UI Variable', sans-serif`
代码 font-family: `'SF Mono', 'Cascadia Code', 'Fira Code', monospace`

### 图标

Lucide Icons（开源 SF Symbols 替代），统一 `1.5px` 描边，按需引入不全局注册。

---

## 九、错误处理

### 分层归属

每层只处理自己层级的错误，不跨层。

| 层 | 处理方式 |
|----|----------|
| React UI | 连接横幅、Toast 通知、面板引导 |
| Tauri Rust | sidecar 守护 + 原生对话框（致命错误）|
| Python 服务 | 错误码 + WebSocket error 消息 |

### 错误归属矩阵

| 错误场景 | 归属层 | 具体处理 |
|----------|--------|----------|
| WebSocket 断连 | React (`useWebSocket`) | 指数退避重连 (1s→2s→4s→8s, max 30s)，UI 显示"重新连接中..." |
| Sidecar 崩溃 | Rust (sidecar 守护) | 自动重启 sidecar，通知前端 `sidecar-restarted` 事件 |
| Budget 耗尽 | Python → error msg | 前端弹 Toast "本次已消耗 $X.XX，达到预算上限" |
| API Key 无效 | Python → 401 | 前端弹出设置面板，引导输入 Key |
| 工具执行失败 | Python → error msg | ToolCallBlock 标记红色 ✗，对话继续 |
| 用户取消生成 | React → `POST /stop` | 已输出内容保留，Agent 自然结束 |
| Sidecar 无法启动 | Rust | 原生对话框：重试 / 查看日志，不启动 UI |
| SQLite 写失败 | Python (SessionManager) | 返回错误给前端，不影响当前对话 |

---

## 十、测试策略

### 按层隔离

```
         Python             Rust              React
    ┌──────────────┐  ┌──────────────┐  ┌──────────────┐
    │ pytest        │  │ cargo test   │  │ vitest        │
    │ (已有基础)    │  │ sidecar 生命周期│ │ 组件+集成     │
    └──────┬───────┘  └──────┬───────┘  └──────┬───────┘
           │                 │                 │
    ┌──────┴─────────────────┴─────────────────┴───────┐
    │                   Playwright                     │
    │                  (E2E, 最后补)                    │
    └──────────────────────────────────────────────────┘
```

### 各层测试重点（按优先级）

| 层 | 优先级 | 测试内容 | 独立性 |
|----|--------|----------|--------|
| Python | 🔴 最高 | WebSocket 协议正确性、SessionManager CRUD、Agent.stream() 消息映射 | 不需要 Rust/React |
| React | 🟡 高 | 消息渲染、模型切换、WebSocket hook 重连、store slice 独立 | Mock WebSocket，不需要 Python |
| Rust | 🟢 中 | sidecar spawn/kill/restart、配置读写 | 独立 |
| E2E | 🔵 低 | 完整对话流程 | 最后补 |

### Python 测试独立运行

```bash
uvicorn your_agent.service.app:app --port 8000
pytest tests/test_service.py -v   # 不需要 Rust/React
```

### React 测试 Mock WebSocket

```typescript
// MockWebSocket 返回预设消息序列
const mockWs = new MockWebSocket([
  { type: 'thinking', text: '...' },
  { type: 'assistant', text: '...' },
  { type: 'done' },
]);
// 组件测试不需要 Python 服务运行
```

### CI 矩阵

```
macOS arm64     │  macOS x86_64    │  Windows x86_64
────────────────┼──────────────────┼──────────────────
pytest          │  pytest          │  pytest
vitest          │  vitest          │  vitest
cargo test      │  cargo test      │  cargo test
```

---

## 十一、跨平台

| | macOS | Windows |
|---|---|---|
| Python 运行时 | 系统自带 / PyInstaller | PyInstaller 打包进 .exe |
| WebView | WebKit（内置）| Edge WebView2（Win10+ 内置）|
| 打包体积 | ~15MB + Python bundle | ~15MB + Python bundle |
| 额外依赖 | 无 | 无（Edge WebView2 系统内置）|

**Windows 10 及以上**是一等公民支持目标，无需额外运行时安装。

---

## 十二、约束与范围

### 本次范围

- Tauri 桌面壳 + React 前端
- Python sidecar 服务扩展（WebSocket + 新增 REST 端点）
- 会话管理（多会话、SQLite 持久化、跨启动恢复）
- 模型切换器 + 配置面板
- iOS 26 视觉风格（毛玻璃、阴影、动画、启动 Logo）
- 错误处理与自动恢复
- 超低耦合：每层可独立启动和开发

### 不在此次范围

- 移动端支持（Tauri v2 移动端后续评估）
- 多语言/国际化
- 插件系统
- 远程服务模式（agent 服务部署到远端）
- MCP 工具市场/发现
