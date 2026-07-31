# Python Agent 使用指南

## 安装与启动

```bash
# 1. 创建虚拟环境并安装
/usr/local/bin/python3.11 -m venv .venv
.venv/bin/pip install -e ".[dev]"

# 2. 设置 API Key（必需）
export ANTHROPIC_API_KEY="sk-ant-..."

# 3. 运行单元测试确认一切正常
.venv/bin/pytest tests/ -v -m "not integration"
```

## 基本用法

```python
import asyncio
from your_agent.core.config import AgentConfig
from your_agent.core.agent import Agent

async def main():
    cfg = AgentConfig(
        permission_mode="dontAsk",  # 无人值守模式
        max_turns=10,
    )
    async with Agent(cfg) as agent:
        result = await agent.run("你的任务描述")
        print(result)

asyncio.run(main())
```

运行: `.venv/bin/python examples/basic_usage.py`

## 交互式控制台 (REPL)

最快的上手方式——类 Claude Code 的交互体验：

```bash
export ANTHROPIC_API_KEY="sk-ant-..."
.venv/bin/your-agent
```

启动后你会看到欢迎画面和 `You>` 提示符，直接输入任务即可：

```
You> Review MR !42 in my-org/my-project

⚙ mcp__gitlab__get_merge_request(project_id='my-org/my-project', mr_iid=42)
  → mcp__gitlab__get_merge_request: MR !42: Fix login bug...

Claude: 我审查了 MR !42，发现了以下问题...
[$0.0530, 7 turns]
──────────────────────────────────────────────────────────
```

### 命令行选项

| 选项 | 说明 |
|------|------|
| `-m, --model` | 指定模型，如 `claude-sonnet-4-5` |
| `--permission-mode` | `dontAsk` (默认) 或 `default` |
| `-t, --max-turns` | 每轮对话的最大轮数 |
| `--show-think` | 显示思考过程 |
| `--resume SESSION_ID` | 恢复指定会话 |
| `--continue` | 恢复最近一次对话 |
| `--dry-run` | 打印配置并退出，不启动 REPL |

### 斜杠命令

| 命令 | 功能 |
|------|------|
| `/help` | 显示帮助 |
| `/exit`, `/quit` | 退出 |
| `/usage` | 查看上下文 token 用量 |
| `/clear` | 清屏 |
| `/sessions` | 列出最近会话（即将推出） |
| `/resume <id>` | 恢复指定会话（即将推出） |

### Skill 调用

Skill 天然可用——直接自然语言描述即可，内置的 `Skill` 工具会自动匹配：

```
You> 用 code-review skill 审查最近的改动
You> 使用 gitlab-review skill 审查 MR !42
```

你本机 `~/.claude/skills/` 下的 57 个 skill 都可以被 agent 调用。

### GitLab MR Review 完整流程

```bash
export ANTHROPIC_API_KEY="sk-ant-..."
export AGENT_GITLAB_URL="https://gitlab.com"
export AGENT_GITLAB_TOKEN="glpat-..."
.venv/bin/your-agent
```

```
You> Review MR !42 in group/project

⚙ mcp__gitlab__get_merge_request(project_id='group/project', mr_iid=42)
  → mcp__gitlab__get_merge_request: MR !42: Fix login race condition...

⚙ mcp__gitlab__get_mr_diff(project_id='group/project', mr_iid=42)
  → mcp__gitlab__get_mr_diff: Changed files: src/auth.py +15/-3...

Claude: MR !42 审查完成：
1. src/auth.py:85 — 锁的粒度可以进一步缩小...
2. tests/test_auth.py — 建议增加并发测试用例...

[$0.0820, 10 turns]

You> 把第 1 条作为 inline comment 发到 MR 上

⚙ mcp__gitlab__get_mr_diff(file_path='src/auth.py')
⚙ mcp__gitlab__post_mr_inline_comment(file_path='src/auth.py', new_line=85, ...)
  → mcp__gitlab__post_mr_inline_comment: Inline comment posted.

[$0.0310, 5 turns]
```

## 配置项

所有配置通过 `AgentConfig` 设置，也支持从环境变量读取（前缀 `AGENT_`）：

| 字段 | 默认值 | 说明 | 环境变量 |
|------|--------|------|----------|
| `gitlab_enabled` | `False` | 启用 GitLab MR 工具集 | `AGENT_GITLAB_ENABLED=true` |
| `gitlab_url` | `https://gitlab.com` | GitLab 实例地址 | `AGENT_GITLAB_URL` |
| `gitlab_token` | `None` | 私有令牌 | `AGENT_GITLAB_TOKEN` |
| `browser_enabled` | `False` | 启用 Playwright 浏览器 | `AGENT_BROWSER_ENABLED=true` |
| `skills` | `"all"` | 加载的技能列表 | — |
| `memory_dir` | `./memory` | 记忆文件存储目录 | `AGENT_MEMORY_DIR` |
| `permission_mode` | `"default"` | 权限模式 | `AGENT_PERMISSION_MODE` |
| `max_budget_usd` | `None` | 美元成本上限 | `AGENT_MAX_BUDGET_USD` |
| `max_turns` | `None` | 最大对话轮数 | `AGENT_MAX_TURNS` |
| `mr_diff_max_lines` | `2000` | MR diff 单次返回行数上限 | `AGENT_MR_DIFF_MAX_LINES` |

## 两种权限模式

**`dontAsk`** — 无人值守：
- 只读工具（`Read`, `Bash`, `Glob`, `Grep`, `WebFetch`, `WebSearch`）直接放行
- 写操作（`Write`, `Edit`, 发评论）直接拒绝
- 红线命令（`rm -rf`, `git push -f`, 操作 `.env` / `.git/` / credentials / secret 文件）无条件拒绝

**`default`** — 交互式：
- 写操作会走 `can_use_tool` 回调，由调用方注入的确认逻辑决定放行或拒绝

## 场景示例

### 1. GitLab MR 审阅

```bash
export AGENT_GITLAB_ENABLED=true
export AGENT_GITLAB_URL=https://gitlab.example.com
export AGENT_GITLAB_TOKEN=glpat-xxxxxxxxxxxx
```

```python
cfg = AgentConfig(gitlab_enabled=True, permission_mode="dontAsk")
async with Agent(cfg) as agent:
    result = await agent.run("Review MR !123 in group/project, list its diff")
```

### 2. 浏览器自动化

```bash
export AGENT_BROWSER_ENABLED=true
# 需要 npx 可用: node -v && npx -v
```

```python
cfg = AgentConfig(browser_enabled=True, permission_mode="dontAsk")
async with Agent(cfg) as agent:
    result = await agent.run("打开 https://example.com 并截图保存到 /tmp/screen.png")
```

### 3. 长期记忆

```python
cfg = AgentConfig(memory_dir=".my_memories")
async with Agent(cfg) as agent:
    # 存储
    await agent.run("我叫小明，喜欢用 Python。记住这个。")
    # 下次会话自动加载 MEMORY.md 索引
```

### 4. 启动 FastAPI 服务

```bash
.venv/bin/uvicorn your_agent.service.app:app --port 8000
```

```bash
curl http://localhost:8000/health
# {"status":"ok"}
```

### 5. 流式输出

```python
cfg = AgentConfig(permission_mode="dontAsk")
async with Agent(cfg) as agent:
    async for msg in agent.stream("讲个笑话"):
        from claude_agent_sdk import AssistantMessage, TextBlock
        if isinstance(msg, AssistantMessage):
            for block in msg.content:
                if isinstance(block, TextBlock):
                    print(block.text, end="", flush=True)
```

## MCP 工具命名规则

由 `build_options` 装配的所有工具遵循命名规则 `mcp__<server>__<tool>`：

- `mcp__memory__remember` — 存储记忆
- `mcp__memory__forget` — 删除记忆
- `mcp__gitlab__list_merge_requests` — 列出 MR（需启用 GitLab）
- `mcp__gitlab__get_mr_diff` — 获取 MR diff
- `mcp__browser__*` — 浏览器工具（需启用 browser）

## 目录结构

```
your_agent/
├── core/
│   ├── agent.py      # Agent 类，唯一对外入口
│   ├── config.py     # AgentConfig，pydantic-settings
│   └── hooks.py      # 权限审计门禁 + PreCompact 引导
├── tools/
│   ├── gitlab.py     # 6 个 GitLab MR 审阅工具
│   └── registry.py   # 工具装配，build_options()
├── memory/
│   ├── store.py      # 文件式记忆存储
│   └── tools.py      # 记忆 MCP 工具定义
├── skills/           # 项目自带 skill
└── service/
    └── app.py        # FastAPI 健康检查
```

## 错误处理

```python
from your_agent.core.agent import AgentError, BudgetExhaustedError

try:
    result = await agent.run("expensive task")
except BudgetExhaustedError as e:
    print(f"预算耗尽: ${e.cost_usd:.2f}")
except AgentError as e:
    print(f"Agent 错误: {e}")
```

## 运行集成测试

```bash
# 需要 ANTHROPIC_API_KEY，会真正调用 Claude
ANTHROPIC_API_KEY=sk-ant-... .venv/bin/pytest tests/test_integration.py -v -m integration
```
