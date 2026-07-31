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
