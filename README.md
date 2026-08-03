# AppleStyleAgent

UI 和动画具备苹果风格的 Agent 客户端。基于 FastAPI + claude-agent-sdk + React + Tauri 构建。

## 核心特性

- **苹果风格 UI/动画**：玻璃拟态、弹性动画、流体过渡
- **自包含项目状态**：所有配置、会话、上下文均存于项目内，不依赖 `~/.claude`（详见下文）
- **权限模式切换**：DEF / EDIT / PLAN / SUPER（默认 SUPER，对应 Claude 的 bypassPermissions）
- **思考模式切换**：FAST / PRO（PRO 启用 `effort=high` + 16000 thinking tokens）
- **Agent 身份**：当被问及"你是谁"时，回答"我是 Agent Graps"
- **技能补全**：输入 `/` 或 `$` 触发技能建议，自动从 `.claude/skills/` 动态加载
- **交互式澄清**：Agent 在开工前会通过弹窗一次性列出所有需要澄清的问题

## 项目结构

```
python-agent-project/
├── your_agent/              # Python 后端（FastAPI + claude-agent-sdk）
│   ├── core/
│   │   ├── agent.py          # Agent 包装类
│   │   ├── config.py         # AgentConfig（含 CLAUDE_CONFIG_DIR 重定向）
│   │   └── hooks.py          # PreToolUse / PreCompact 钩子
│   ├── service/
│   │   ├── app.py            # FastAPI 应用 + 静态 SPA 服务
│   │   ├── ws.py             # WebSocket /ws/chat 流式响应
│   │   ├── models_router.py  # REST /sessions /models /config /skills /stop
│   │   └── schemas.py        # Pydantic 协议模型
│   ├── tools/
│   │   └── registry.py       # ClaudeAgentOptions 构造 + 系统提示
│   └── memory/               # 长期记忆 MCP 工具
├── desktop/                  # 前端（React + Vite + Tauri）
│   ├── src/
│   │   ├── components/       # InputArea / ModelSwitcher / SkillSuggest ...
│   │   ├── store/            # zustand: config / chat / session / connection
│   │   └── data/skills.ts    # 技能列表（后端动态合并）
│   └── src-tauri/            # Tauri Rust sidecar 守护
├── .claude/                  # 项目自包含 Claude 状态（见下文）
├── .memory/                  # 长期经验教训（git 跟踪）
├── .your_agent/              # 会话数据库（gitignore）
├── .env                      # API 密钥（gitignore）
└── docs/                     # 设计文档 / 实现计划（git 跟踪）
```

## 自包含项目状态

本项目不再依赖机器外部的 `~/.claude/` 目录。所有 Claude 状态都重定向到项目内的 `.claude/`：

| 类别 | 原位置 | 现位置 |
|------|--------|--------|
| 全局配置（权限、hooks） | `~/.claude/settings.json` | `.claude/settings.json` |
| 本地覆盖 | `~/.claude/settings.local.json` | `.claude/settings.local.json` |
| 会话数据库（聊天记录） | `~/.your_agent/sessions.db` | `.your_agent/sessions.db` |
| 跨会话上下文 / 历史 | `~/.claude/{projects,sessions,tasks,plans,file-history}/` | `.claude/{projects,sessions,tasks,plans,file-history}/` |

**实现机制**：通过设置 `CLAUDE_CONFIG_DIR` 环境变量指向项目的 `.claude/` 目录，claude-agent-sdk 会将所有状态写入该目录。该变量同时在以下两处设置：
- `your_agent/core/config.py` 的 `extra_env`（传给 spawned `claude` 子进程）
- `your_agent/service/app.py` 启动时写入 `os.environ`（供 SDK 自身会话管理读取）

**配置文件分离**：`.claude/settings.json` 仅保留 `hooks` + `permissions`（git 跟踪，便于其他智能体复用），密钥相关 `env` 段已剥除（留在 `.env`，gitignore）。

### 文档与经验教训分布

| 位置 | 内容 | git 跟踪 |
|------|------|----------|
| `.memory/` | 长期记忆索引、用户偏好、会话交接、构建经验 | ✅ 自动带走 |
| `docs/superpowers/specs/` | 设计文档（python-agent-design、desktop-design） | ✅ |
| `docs/superpowers/plans/` | 实现计划（console-repl、kernel、desktop） | ✅ |
| `.claude/settings.json` | hooks + permissions | ✅ |
| `.env` | API 密钥、Base URL | ❌ 手动复制 |
| `.claude/settings.local.json` | 机器特定覆盖（WebSearch 权限等） | ❌ 手动复制 |
| `.superpowers/sdd/` | SDD 工作进度（task brief/report、review diff） | ⚠️ 未跟踪，建议提交 |
| `.code-review/` | 代码审查记忆（ai_findings、disposition） | ⚠️ 未跟踪，建议提交 |

## 迁移到新电脑

1. `git clone` 仓库 → 自动获得 `.memory/` + `docs/` + `.claude/settings.json`
2. 手动复制 `.env`（API 密钥）
3. 手动复制 `.claude/settings.local.json`（机器特定覆盖，可选）
4. skills 仍是 `~/.claude/skills` 的软链接 → 单独复制 skills 目录到新机同名路径，或重建软链接
5. 安装依赖并启动（见下文）

## 快速开始

### 后端

```bash
# 安装依赖（含 dev extras：fastapi、uvicorn 等）
uv sync --extra dev
uv pip install websockets --python .venv/Scripts/python.exe   # WebSocket 支持

# 启动 FastAPI 服务（默认 :8000）
.venv/Scripts/python.exe -m uvicorn your_agent.service.app:app --port 8000
```

### 前端

```bash
cd desktop
npm install
npm run build      # 生产构建到 desktop/dist/（由后端静态服务）
# 或开发模式
npm run dev        # Vite dev server @ :1420
```

### 配置

在项目根目录创建 `.env`：

```env
ANTHROPIC_API_KEY=sk-xxxxx
ANTHROPIC_BASE_URL=https://api.deepseek.com/anthropic
ANTHROPIC_MODEL=deepseek-v4-pro
ANTHROPIC_FAST_MODEL=deepseek-v4-flash
AGENT_MEMORY_DIR=./.memory
```

默认权限模式为 `bypassPermissions`（SUPER），思考模式默认 `fast`，均可在前端输入栏一键切换。
