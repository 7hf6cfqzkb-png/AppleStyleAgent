# Your Agent Desktop — 设计规格文档

> 2026-08-01 | 版本 2.0 — 基于实际实现和用户反馈迭代

---

## 一、概述

基于现有 `your_agent` Python agent 框架，开发一个 **Tauri v2 桌面客户端**，提供类 Claude Code 桌面应用的交互体验。用户通过图形化界面与 agent 对话，无需接触命令行。

### 核心理念

- **Python 不动**：现有 `your_agent` 代码零改造，作为 sidecar 进程运行
- **Tauri 做壳**：Rust 管理进程生命周期和系统集成，React 渲染 UI
- **iOS 26 风格**：通透玻璃质感、圆角悬浮、弹簧动画、浅色模式
- **超低耦合度**：每层可独立启动和开发，互不依赖
- **先封装后验证**：在真实 Tauri WebView 中开发迭代，避免浏览器环境差异

### 架构决策记录 (ADR)

| 决策 | 选项 | 理由 |
|------|------|------|
| 分层策略 | A) 分层独立可运行 | B 独立 repo 太重，C 插件式过度设计 |
| 会话管理 | A) Agent 1:1 绑定 WebSocket | Agent 天然适配单次对话生命周期 |
| Rust 职责 | C) webSocket直连+Rust系统操作 | 流式低延迟，Rust 只做系统壳 |
| 项目结构 | A) Monorepo 顶层分域 | 不破坏现有 Python 布局 |
| 组件通信 | A) Zustand 单 store + 切片 | 组件纯渲染，切片互不引用 |
| 设计风格 | iOS 26 通透玻璃 | 浅色模式为主，强模糊大圆角，去掉暗色依赖 |
| 打包策略 | 先封装再完善 | 浏览器 WebView 渲染差异大，尽早对真实环境验证 |

---

## 二、架构

```
┌──────────────────────────────────────────────────────────┐
│  PythonAgent/                                            │
│                                                          │
│  your_agent/           ← 现有 Python 代码，扩展 service 层 │
│  ├── core/agent.py     ← Agent (不改)                     │
│  ├── core/config.py    ← AgentConfig (pydantic-settings)  │
│  ├── service/          ← FastAPI + WebSocket + REST       │
│  │   ├── app.py        ← FastAPI 入口 + 全局 /stop 端点   │
│  │   ├── ws.py         ← WebSocket /ws/chat + 权限缓存    │
│  │   ├── session_manager.py ← 会话 CRUD + SQLite         │
│  │   ├── schemas.py    ← Pydantic 请求/响应模型           │
│  │   └── models_router.py ← REST 端点 + 停止标志管理       │
│  ├── cli/              ← CLI (不改)                       │
│  ├── tools/            ← 工具注册 (registry.py)           │
│  └── memory/           ← 文件记忆                         │
│                                                          │
│  desktop/              ← Tauri + React                    │
│  ├── src-tauri/        ← Rust：进程守护、配置、系统托盘     │
│  │   ├── src/main.rs   ← 入口                             │
│  │   ├── src/lib.rs    ← Tauri commands + setup           │
│  │   ├── src/sidecar.rs ← 启动/守护 uvicorn sidecar        │
│  │   ├── src/config.rs ← 配置读写                         │
│  │   └── src/tray.rs   ← 系统托盘                         │
│  └── src/              ← React：UI，直连 WebSocket         │
│      ├── App.tsx       ← 顶层布局                          │
│      ├── components/   ← UI 组件                          │
│      ├── store/        ← Zustand 切片                     │
│      ├── hooks/        ← useWebSocket                     │
│      └── types.ts      ← 共享类型                          │
│                                                          │
│  通信：                                                   │
│  React ──WebSocket──→ Python (流式消息，不经过 Rust)       │
│  React ──Tauri API──→ Rust   (配置读写、系统事件)          │
└──────────────────────────────────────────────────────────┘
```

### 关键原则

- **每层可独立启动开发**：`uvicorn` 跑 Python、`npm run dev` 跑 React、Rust 单独测
- **Agent 1:1 绑定 WebSocket 连接**：连接断开 → Agent 自然释放
- **流式消息直连**：Rust 不中转消息
- **API 契约先行**：Python 的 schemas.py 定义所有协议，React 侧据此生成类型
- **权限由前端传入**：`PATCH /config` 写入 `permission_mode`，ws.py 读取后映射到 SDK

### 技术栈

| 层 | 技术 | 说明 |
|----|------|------|
| 桌面壳 | Tauri v2 | 跨平台窗口管理、sidecar 进程管理 |
| Rust 后端 | Rust | 薄胶水层：进程守护、配置读写、系统事件 |
| 前端框架 | React + TypeScript | UI 渲染 |
| 状态管理 | Zustand | 轻量、适配流式更新，切片互不引用 |
| 样式 | Tailwind CSS + 自定义 CSS | iOS 26 风格通透玻璃材质 |
| 动画 | Framer Motion（仅弹簧动画）+ CSS | 弹性动画用 spring，其余用 CSS |
| 图标 | Lucide Icons | SF Symbols 风格、1.5px 描边 |
| Python 服务 | FastAPI + WebSocket | 扩展现有 `your_agent/service/app.py` |
| 持久化 | SQLite（会话）+ JSON（配置）| 各司其职 |
| 打包 | PyInstaller（Python → exe/binary）| 用户无需安装 Python |

---

## 三、Python 服务层

### 模块

```
your_agent/service/
├── app.py              # FastAPI 入口 + lifespan + /health + /stop
├── ws.py               # WebSocket /ws/chat + permission mode cache
├── session_manager.py  # 会话 CRUD + SQLite
├── schemas.py          # 请求/响应 Pydantic 模型
└── models_router.py    # REST 端点 (sessions, models, config, stop)
```

### WebSocket：`/ws/chat`

流式对话核心通道，Agent 实例生命周期 = WebSocket 连接生命周期：

```
客户端 → 服务端:
{
  "type": "prompt",
  "text": "帮我修一下 tests/test_agent.py 的 flaky test",
  "model": "claude-fable-5",        // 当前选中模型
  "session_id": "sess_abc123"       // 可选，不传则新建会话
}

服务端 → 客户端 (流式消息):
{"type": "thinking",     "text": "让我看一下测试文件..."}
{"type": "tool_call",    "tool": "Read", "input": {...}}
{"type": "tool_result",  "tool": "Read", "output": "文件内容..."}
{"type": "assistant",    "text": "我发现了问题..."}
{"type": "done",         "session_id": "sess_abc123"}
{"type": "error",        "message": "Budget exhausted"}
```

#### ws.py 核心逻辑

- `format_sdk_message()` 是纯函数，将 SDK 原始消息映射为 UI 协议
- `_permission_mode` 全局变量缓存当前权限模式（由 `PATCH /config` 更新）
- `AgentConfig` 根据权限模式构建，`bypassPermissions`/`acceptEdits` 映射到 SDK `dontAsk`
- 停止检测：`stop_flag`（WS stop 消息） + `is_stop_requested(session_id)` + `is_stop_requested("*")`（全局 /stop 端点）

### REST 端点

```
GET    /health                         健康检查
GET    /sessions                       会话列表
GET    /sessions/{id}                  会话详情（消息历史）
POST   /sessions/{id}/stop             中断特定会话生成
POST   /stop                           全局中断（所有会话）
GET    /models                         可用模型列表 + 当前模型
GET    /config                         当前配置
PATCH  /config                         更新配置（模型、权限等）
```

### 停止机制（双路径）

1. **WebSocket `{type: "stop"}`**：设置当前连接的 `stop_flag`，立即中断流式循环
2. **REST `POST /stop`**：设置全局通配符标志 `is_stop_requested("*") = True`，WS 循环中检测
3. 前端同时发送两路，确保停止信号一定到达

### 权限模式传递

```
SettingsPanel / ModelSwitcher
  → Zustand configSlice.settings.permissionMode
    → InputArea.handleSubmit → PATCH /config { permission_mode }
      → models_router.py → set_permission_mode() (lazy import)
        → ws.py _permission_mode 全局变量
          → AgentConfig(permission_mode=...)
```

模式映射：
| 前端 PermissionMode | SDK permission_mode |
|---|---|
| `default` | `"default"` |
| `acceptEdits` | `"dontAsk"` |
| `bypassPermissions` | `"dontAsk"` |
| `plan` | `"default"` |

---

## 四、前端组件树

### Zustand Store 切片

```typescript
// 切片之间互不引用，需要跨域协调时由组件层组合

interface ChatSlice {
  messages: Message[];
  messagesBySession: Record<string, Message[]>;  // 每个会话独立消息
  activeSessionId: string | null;
  streaming: boolean;
  // 消息操作
  addMessage: (msg: Message) => void;
  mergeThinking: (text: string) => void;  // 连续thinking合并为一条
  updateLastMessage: (text: string) => void;
  // 会话切换
  switchSession: (sessionId: string) => void;
  saveCurrentSession: () => void;
  clearMessages: () => void;
  loadMessages: (msgs: Message[]) => void;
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
  currentModel: string;
  settings: AppSettings;
  setModel: (id: string) => void;
  setPermissionMode: (mode: PermissionMode) => void;
  updateSettings: (patch: Partial<AppSettings>) => void;
  addCustomModel: (model: Model) => void;
  removeCustomModel: (id: string) => void;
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
│   ├── NewChatButton          ← 新建会话 + switchSession
│   ├── SessionList
│   │   └── SessionItem ×N    ← 点击切换会话 (switchSession)
│   └── SidebarFooter
│       └── SettingsButton     ← 触发设置面板，不持有状态
│
├── ChatView                  ← 只消费 ChatSlice + ConnectionSlice
│   ├── MessageList
│   │   ├── UserMessage       ← 纯展示，props 传入
│   │   └── AssistantMessage  ← 纯展示，props 传入
│   │       ├── ThinkingBlock   ← 可折叠，合并后的连续thinking
│   │       └── TextBlock       ← Markdown 渲染，纯展示
│   └── InputArea
│       ├── ModelSwitcher     ← 模型下拉 + 权限按钮 (同一行)
│       │   └── 下拉菜单       ← 默认模型 + 自定义模型列表
│       ├── TextInput         ← 本地 state，IME 安全
│       ├── StopButton        ← streaming 时显示，双路径停止
│       └── ContextIndicator  ← token 用量
│
└── SettingsPanel             ← 消费 ConfigSlice
    (模态，按需渲染)
    ├── Custom Models         ← 添加/删除自定义模型
    ├── API                   ← API Key, Base URL, Default Model
    ├── Budget                ← Max Budget, Max Turns
    ├── Tools                 ← GitLab, Browser 开关
    └── Actions               ← Open Config, Reload Config
```

### 组件耦合规则

| 规则 | 说明 |
|------|------|
| 叶子组件只接收 props | `UserMessage`, `TextBlock`, `ThinkingBlock` 等不允许 `useStore()` |
| 容器组件消费 store | `Sidebar`, `ChatView`, `SettingsPanel`, `InputArea` 是唯一的 store 消费者 |
| 本地 UI state 用 `useState` | 折叠/展开、输入框文字等不影响全局的，不用 store |
| 组件之间不 import 对方 | `ChatView` 不 import `Sidebar` 的任何导出，反之亦然 |
| 共享类型从 `types.ts` 引入 | `Message`, `Session`, `Model`, `PermissionMode`, `AppSettings` 等类型定义在一处 |

### WebSocket Hook：连接逻辑隔离

```typescript
// hooks/useWebSocket.ts — 唯一的 WebSocket 封装
function useWebSocket(url: string) {
  // 返回：{ status, send, lastMessage, reconnect }
  // 内部处理：连接、断线重连（指数退避 1s→2s→4s→..., max 30s）、JSON 解析
  // ChatView 不直接操作 WebSocket
}
```

### 独立开发

```bash
cd desktop && npm run dev
# React 独立运行，不需要 Python 服务
# vitest 组件测试不依赖 Python/Rust
```

---

## 五、模型切换与权限

### 交互

```
┌──────────────────────────────────────────────────────────┐
│  [deepseek-v4-pro ▾]  [DEF] [EDIT] [SUPER⚡] [PLAN]     │
└──────────────────────────────────────────────────────────┘
```

- **模型下拉**：默认模型（DeepSeek V4 Pro/Flash, Claude Fable/Opus/Sonnet/Haiku）+ 自定义模型
- **权限按钮**：DEF（默认）、EDIT（Accept Edits）、SUPER⚡（超级权限）、PLAN（仅规划）
- 权限按钮直接用 `setPermissionMode` 更新 Zustand，选中态切换颜色（SUPER 琥珀色，其余蓝色）
- 切换立即生效：模型通过 WS prompt 消息的 `model` 字段传入；权限通过 `PATCH /config` + WS 内存变量

### 模型列表（不可覆盖）

```typescript
const DEFAULT_MODELS = [
  { id: 'deepseek-v4-pro', name: 'DeepSeek V4 Pro' },
  { id: 'deepseek-v4-flash', name: 'DeepSeek V4 Flash' },
  { id: 'claude-fable-5', name: 'Claude Fable 5' },
  { id: 'claude-opus-5', name: 'Claude Opus 5' },
  { id: 'claude-sonnet-5', name: 'Claude Sonnet 5' },
  { id: 'claude-haiku-4.5', name: 'Claude Haiku 4.5' },
];
// 自定义模型与默认模型合并，去重。默认模型永远存在。
```

### Settings Panel — Custom Models

```
┌─────────────────────────────────────┐
│  Custom Models                      │
│  ┌─────────────────────────────┐    │
│  │  My Custom Model  custom-v1 ✕│    │
│  └─────────────────────────────┘    │
│  [+ Add Model]                      │
│                                     │
│  (点击 Add 后展开：)                 │
│  ┌─────────────────────────────┐    │
│  │ [Model ID............]      │    │
│  │ [Display name........]      │    │
│  │ [💾 Save] [Cancel]         │    │
│  └─────────────────────────────┘    │
└─────────────────────────────────────┘
```

- 点击 **Add Model** → 展开 Model ID + Display Name 输入框 + Save/Cancel 按钮
- 点击 Save → 添加到 `settings.customModels`，ModelSwitcher 下拉自动包含
- 每项可单独删除（Trash 按钮）

---

## 六、会话管理

### 生命周期

```
新建 → active → (用户切换会话)
       ↓
   消息存储在 messagesBySession[sessionId]
       ↓
切回时 switchSession(sessionId) → 加载已保存消息
```

### 多会话

- 侧边栏会话列表，点击切换
- **每个会话消息独立存储**：`chatSlice.messagesBySession` 按 sessionId 索引
- 切换时：保存当前会话 + 加载目标会话消息
- 新建会话时调用 `switchSession()` 清空并记录新 sessionId
- 消息每 3 秒自动保存一次（`saveCurrentSession` timer）
- 每个会话记住自己的模型选择

### 标题自动生成

取用户首条 prompt 前 30 个字符，去除常见前缀。用户可双击重命名。

---

## 七、数据流

### 消息流（一次对话）

```
用户键入 prompt
  → React InputArea.onSubmit
    → PATCH /config { permission_mode }  (权限同步)
    → useWebSocket.send({ type:'prompt', text, model })
      → Python FastAPI /ws/chat
        → agent.stream()
          → for msg: yield json
            → React useWebSocket.lastMessage → mergeThinking/mergeToolCall → store → 逐帧渲染
```

### Thinking 块合并

```
WS 消息流: thinking → thinking → thinking → assistant → done
UI 渲染:   1个thinking块(合并) → 回复文本 → 结束
```

通过 `chatSlice.mergeThinking()` 实现：如果上一条消息也是 `thinking` 类型，就拼接文本；否则新建。大幅减少 UI 消息数量。

### 停止流

```
用户点击 Stop
  → WS send({type:'stop'})        (同一连接)
  → fetch POST /stop              (REST 通配符)
  → setStreaming(false)           (本地)
```

双路径确保停止信号必达。

### 前端状态（Zustand store）

```
AppState
├── chat: { messages, messagesBySession, streaming }
├── sessions: { list, activeId }
├── config: { currentModel, settings }
└── connection: { status, error }
```

切片之间互不引用。

---

## 八、视觉设计：iOS 26 通透玻璃

### 整体基调

**浅色模式**为主（iOS 26 风格），`body` 使用 `#DCDCE0` 底，`:root` CSS 变量固定为浅色值（不使用 `prefers-color-scheme`，因为 Safari/WebView 暗色模式下会错误切换）。

### 材质体系

| 层级 | 效果 | 用途 |
|------|------|------|
| body 底色 | `#DCDCE0` 浅灰 | 主窗口底 |
| ChatView | `rgba(255,255,255,0.28)` + blur 90px saturate 200% | 对话区背景，极通透 |
| Sidebar | `rgba(255,255,255,0.4)` + blur 55px saturate 200% | 侧边栏 |
| 消息气泡 | `rgba(255,255,255,0.68)` + blur 30px saturate 200% + 圆角 20px | 用户/助手消息 |
| 悬浮面板 | `rgba(255,255,255,0.78)` + blur 70px saturate 200% | 设置弹窗、模型下拉 |
| 通用控件 | `rgba(255,255,255,0.52)` + blur 24px saturate 200% + 圆角 14px | 侧栏按钮、模型/权限选择器 |
| 控件 hover | `rgba(255,255,255,0.72)` | 悬浮提亮 |
| 控件 active | `rgba(255,255,255,0.8)` + 微阴影 | 选中态 |
| 输入区 | `rgba(255,255,255,0.5)` + blur 40px + 24px 顶圆角 | 底部悬浮输入条 |
| 分割线 | `rgba(255,255,255,0.3)` | 区域分割 |

### CSS 实现

```css
.chat-bg {
  background: rgba(255,255,255,0.28);
  backdrop-filter: blur(90px) saturate(200%);
  -webkit-backdrop-filter: blur(90px) saturate(200%);
}
.glass-sidebar {
  background: rgba(255,255,255,0.4);
  backdrop-filter: blur(55px) saturate(200%);
  -webkit-backdrop-filter: blur(55px) saturate(200%);
}
.glass-bubble {
  background: rgba(255,255,255,0.68);
  backdrop-filter: blur(30px) saturate(200%);
  border-radius: 20px;
  border: 0.5px solid rgba(255,255,255,0.4);
}
.glass-panel {
  background: rgba(255,255,255,0.78);
  backdrop-filter: blur(70px) saturate(200%);
}
.glass-item {
  background: rgba(255,255,255,0.52);
  backdrop-filter: blur(24px) saturate(200%);
  border-radius: 14px;
  border: 0.5px solid rgba(255,255,255,0.3);
}
.glass-item:hover { background: rgba(255,255,255,0.72); }
.glass-item-active {
  background: rgba(255,255,255,0.8);
  box-shadow: 0 2px 8px rgba(0,0,0,0.08);
}
.glass-input-bar {
  background: rgba(255,255,255,0.5);
  backdrop-filter: blur(40px) saturate(200%);
  border-radius: 24px 24px 0 0;
  margin: 0 8px 8px 8px;
}
```

### 布局要点

- 输入区悬浮在对话区底部，有 `margin: 0 8px 8px 8px` 留出间距
- 消息列表底部 `padding-bottom: 16px` 防止最后一条消息被输入区遮挡
- 侧边栏 `flex-shrink-0`，所有 flex 子元素 `min-w-0` 防止内容推挤

### 动画规范

| 触发时机 | 动画 | 实现 |
|----------|------|------|
| 新消息 | 气泡从底部滑入 + 透明度 | Framer Motion spring |
| 模型下拉 | 弹性展开 | Framer Motion AnimatePresence |
| 设置面板 | 缩放淡入 | Framer Motion spring |
| hover 控件 | 背景色过渡 | CSS transition 150ms |
| 侧边栏项目 | 背景色过渡 | CSS transition 150ms |

### 字体

| 用途 | 字号 | 粗度 |
|------|------|------|
| 标题 | 15px | Semibold 600 |
| 正文 | 14px | Regular 400 |
| 辅助文本 | 12px | Regular 400 |
| 代码 | 13px | Mono |

### 暗色模式处理

**不使用 `prefers-color-scheme` 媒体查询**。由于 macOS Safari/WebView 暗色模式下 `prefers-color-scheme: dark` 会导致 CSS 变量切换为暗色，与 iOS 26 浅色玻璃效果冲突。改为：

- `:root` 变量固定为浅色值
- `body` 使用 explicit `bg-[#F2F2F7]` Tailwind class + inline gradient style
- 所有玻璃 CSS 类不依赖 `prefers-color-scheme`

---

## 九、输入法兼容

### IME 组合输入保护

两个位置需要保护，防止中文/日文/双拼等输入法在选字时回车误发送：

1. **TextInput 组件** ([TextInput.tsx](desktop/src/components/TextInput.tsx)):
   ```ts
   if (e.key === 'Enter' && !e.shiftKey) {
     if (e.nativeEvent.isComposing || e.keyCode === 229) return
     // ... submit
   }
   ```
   - `isComposing`：标准 IME 状态标志
   - `keyCode === 229`：macOS Safari/WebView 双拼输入法场景，`isComposing` 可能为 `false` 但 `keyCode` 始终为 229

2. **Settings Panel 输入框**：所有 `<input>` 使用 `onKeyDown` 处理 Enter，不触发全局表单提交

---

## 十、用户反馈修复记录

### 第一批（2026-08-01 第一轮）

| # | 问题 | 根因 | 修复 |
|---|------|------|------|
| 1 | Open Config File 打不开 | 硬编码 `window.open('/Users/lisai/...')` | Tauri invoke `open_config_file` + dev fallback |
| 2 | 输入法回车误发送 | `handleKeyDown` 未检测 `isComposing` | 添加 `isComposing \|\| keyCode===229` 检测 |
| 3 | Thinking 块过多 | 每个 thinking WS 消息创建独立 Message | `mergeThinking()` 合并连续 thinking |
| 4 | 无超级权限 | Settings 缺少权限选项 | Def/Edit/Super/Plan 四级选择 |
| 5 | 布局溢出 | flex 缺乏 `min-w-0` 约束 | 全链路添加 `min-w-0`, `flex-shrink-0`, `break-words` |
| 6 | 停止按钮无效 | WS send 被 agent 异步循环阻塞 | 双路径停止：WS + REST `/stop` |

### 第二批（2026-08-01 第二轮）

| # | 问题 | 根因 | 修复 |
|---|------|------|------|
| 1 | 权限选择位置不对 | 在 Settings 面板中，不在输入框行 | 移到 ModelSwitcher 同一行，4 个紧凑按钮 |
| 2 | 侧栏/对话框不玻璃 | CSS 玻璃指数不够 | 全面玻璃化：更透明、更强模糊、独立 glass-item |
| 3 | 无多模型管理 | 只能直接改模型 ID | Settings 支持添加自定义模型 + ModelSwitcher 下拉快速切换 |

### 第三批（2026-08-01 第三轮）

| # | 问题 | 根因 | 修复 |
|---|------|------|------|
| 1 | 会话切换不切换内容 | `messages` 全局共享无会话隔离 | `messagesBySession` 映射 + `switchSession()`/`saveCurrentSession()` |
| 2 | Super 权限仍受限 | ws.py 硬编码 `permission_mode="dontAsk"` 但前端未正确传递 | `PATCH /config` → `set_permission_mode()` → ws.py 全局变量 → `AgentConfig` |
| 3 | 玻璃效果不够通透 | CSS 透明度太高、饱和度低、无圆角 | body 改为 `#DCDCE0`，降低透明度，加大 blur/saturate，所有控件 `glass-item` 圆角 14-24px |
| 4 | 双拼 IME 仍误发送 | Safari WebView 中 `isComposing` 有时为 false | 添加 `keyCode === 229` 回退检测 |
| 5 | Settings 添加模型不直观 | 输入框一打开就显示 | 点击 Add 才展开表单，Save/Cancel 按钮 |
| 6 | 模型列表覆盖默认 | `allModels` 只有自定义模型 | 添加 `DEFAULT_MODELS` 常量，永远保留，去重合并 |

---

## 十一、验证流程（verify-ux-changes skill）

每次代码变更后必须执行 9 步验证管线：

```
✅ Check 1: tsc — TypeScript 编译检查
✅ Check 2: vitest — 21/21 单元测试
✅ Check 3: /health — 后端 200
✅ Check 4: localhost:1420 — 前端 200
✅ Check 5: /models — 模型列表有效 JSON
✅ Check 6: /config — 读写 round-trip
✅ Check 7: WebSocket — 端到端消息测试
✅ Check 8: Model input — 手动文本输入，模型传到后端
✅ Check 9: UI/UX — 玻璃 CSS + 动画 + 事件处理器 + 暗色无泄漏
```

Phase A（Checks 1-4）先跑技术正确性；Phase B（Checks 5-7）验证 API 数据流；Phase C（Checks 8-9）做功能缺口分析。

---

## 十二、错误处理

| 错误场景 | 归属层 | 具体处理 |
|----------|--------|----------|
| WebSocket 断连 | React (`useWebSocket`) | 指数退避重连 (1s→2s→4s→8s, max 30s)，UI 显示"重新连接中..." |
| Sidecar 崩溃 | Rust (sidecar 守护) | 自动重启 uvicorn |
| Budget 耗尽 | Python → error msg | 前端弹 Toast "本次已消耗 $X.XX，达到预算上限" |
| API Key 无效 | Python → 401 | 前端弹出设置面板，引导输入 Key |
| 工具执行失败 | Python → error msg | 对话继续 |
| 用户取消生成 | React → WS stop + REST /stop | 已输出内容保留，Agent 自然结束 |

---

## 十三、测试

| 层 | 测试内容 |
|----|----------|
| Python | WebSocket 协议正确性、SessionManager CRUD、Agent.stream() 消息映射 |
| React | 消息渲染、模型切换、WebSocket hook 重连、store slice 独立性 (5 files, 21 tests) |
| Rust | sidecar spawn/kill/restart、配置读写 |

---

## 十四、约束与范围

### 本次范围

- Tauri 桌面壳 + React 前端
- Python sidecar 服务扩展（WebSocket + REST）
- 会话管理（多会话、SQLite 持久化、消息隔离）
- 模型切换 + 自定义模型管理 + 权限调节
- iOS 26 通透玻璃视觉风格
- 错误处理与自动恢复
- IME 输入法兼容
- 每层可独立启动和开发

### 待推进事项

- PyInstaller 打包 Python sidecar 为独立二进制
- `cargo tauri build` 生成 `.app` / `.dmg`
- 跨启动会话恢复（读取 `last_session_id`）
- E2E Playwright 测试
- Windows 平台适配
- 深色模式（单独评估，需解决 Glass + Dark 的冲突）
