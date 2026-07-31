# Python Agent 设计文档

日期：2026-08-01

## 1. 目标

构建一个可嵌入的 Python agent 库，封装 `claude-agent-sdk`，提供：

- 终端命令 / bash / 文件读写（SDK 内置，零代码）
- Markdown 形式的 Agent Skills 调用
- 上下文管理（工具层裁剪 + 用量观测 + 压缩引导）
- 文件式长期记忆
- GitLab MR 审阅与评论
- 完整浏览器交互自动化（点击、填表、截图）

形态：**可嵌入的 Python 库 + 服务接口**。库为内核，FastAPI 服务层为第二期。

### 第一版范围（本 spec 覆盖）

内核 + 工具装配 + 记忆 + 上下文管理 + GitLab 工具集 + 浏览器 MCP 接线。
FastAPI 服务层只建空壳目录与最小健康检查端点，不实现业务路由。

### 明确不做（YAGNI）

- 语义检索记忆（向量库）
- 工具执行轨迹审计存储（仅 hook 内打日志，不做持久化查询）
- GitLab Issue / CI/CD / 仓库文件与分支操作
- 自定义 SessionStore 实现（只留可注入插座）
- Web 前端 UI

## 2. 硬约束：Python 版本

`claude-agent-sdk` 要求 `requires-python >=3.10`。

**系统默认 `python3` 是 3.9.6，不可用。** 两层原因（均已核实）：

1. pip 会因 `requires-python` 直接拒绝安装。
2. 即使强制安装也会在 import 时 `TypeError`：SDK 的 `types.py` 在 TypedDict / dataclass 类体中大量使用 PEP 604 `X | Y` 注解，且**没有** `from __future__ import annotations`，这些注解在 3.9 上是运行时求值的。

**决定**：项目使用 `/usr/local/bin/python3.11`（已确认存在，3.11.15）创建 venv。不修改系统 Python。

`pyproject.toml` 中声明 `requires-python = ">=3.10"`。

### 环境事实（已验证）

| 项 | 值 |
|---|---|
| 可用解释器 | `/usr/local/bin/python3.11` → 3.11.15 |
| Node / npx | v26.3.0 / 11.17.0（Playwright MCP 可运行） |
| 本机已有 skill | `~/.claude/skills/` 下 57 个，可直接复用 |
| GitLab 凭证 | **未配置**，实现期需设置（见 §7） |
| `glab` CLI | 未安装（不需要，我们用 python-gitlab） |

## 3. 架构

### 目录结构

```
your_agent/
├── core/
│   ├── agent.py        # Agent 类：唯一对外入口，包装 ClaudeSDKClient
│   ├── config.py       # AgentConfig：pydantic-settings
│   └── session.py      # 会话生命周期 + SessionStore 接线
├── tools/
│   ├── gitlab.py       # @tool 定义的 MR 审阅工具集
│   └── registry.py     # 工具装配：内置 + GitLab + Playwright MCP
├── memory/
│   └── store.py        # 文件式长期记忆：memory/*.md + MEMORY.md 索引
├── skills/             # 项目自带 skill（与 ~/.claude/skills 并存）
└── service/
    └── app.py          # FastAPI（第二期，第一版仅健康检查）
```

### 依赖方向

单向：`service` → `core` → (`tools`, `memory`)

`tools` 与 `memory` 互不依赖，也都不依赖 `core`。它们只暴露 SDK 认识的形状（`SdkMcpTool` / `McpServerConfig`）。因此 GitLab 工具集可以独立单测，无需启动任何 agent。

### 对外接口

```python
class Agent:
    def __init__(self, config: AgentConfig): ...
    async def run(self, prompt: str) -> str: ...              # 一次性执行
    async def stream(self, prompt: str) -> AsyncIterator: ... # 流式
    async def context_usage(self) -> ContextUsageResponse: ...
    async def __aenter__(self) -> "Agent": ...
    async def __aexit__(self, *exc) -> None: ...
```

### 关键设计判断：不镜像 SDK 接口

不在 `ClaudeAgentOptions` 之上再包一层自己的配置抽象。`AgentConfig` 只负责把环境变量和领域选项（是否启用 GitLab、是否启用浏览器、记忆目录位置、权限模式）翻译成一个 `ClaudeAgentOptions`。这一层的全部价值就是那个翻译函数。

理由：SDK 的选项对象已经是良好接口，镜像它会产生"配置的配置"，每次 SDK 升级都要同步两处。

## 4. 工具装配

装配点统一在 `tools/registry.py`：

```python
def build_options(
    cfg: AgentConfig,
    can_use_tool: CanUseTool | None = None,
) -> ClaudeAgentOptions:
    mcp_servers = {
        # 记忆工具始终装配，见 §7
        "memory": create_sdk_mcp_server(
            name="memory", version="1.0.0",
            tools=build_memory_tools(cfg.memory_dir)),
    }
    if cfg.gitlab_enabled:
        mcp_servers["gitlab"] = create_sdk_mcp_server(
            name="gitlab", version="1.0.0", tools=GITLAB_TOOLS)
    if cfg.browser_enabled:
        mcp_servers["browser"] = {
            "type": "stdio",
            "command": "npx",
            "args": ["-y", "@playwright/mcp@latest"],
        }
    return ClaudeAgentOptions(
        tools={"type": "preset", "preset": "claude_code"},
        mcp_servers=mcp_servers,
        skills=cfg.skills,
        setting_sources=["user", "project"],
        permission_mode=cfg.permission_mode,
        can_use_tool=can_use_tool,
        system_prompt=build_system_prompt(cfg),   # 追加 MEMORY.md 索引，见 §7
        hooks={
            "PreToolUse": [HookMatcher(hooks=[audit_gate])],
            "PreCompact": [HookMatcher(hooks=[compact_guide])],  # 见 §6
        },
        session_store=cfg.session_store,
        max_budget_usd=cfg.max_budget_usd,
        max_turns=cfg.max_turns,
    )
```

`can_use_tool` 由调用方（库的使用者）注入，`Agent.__init__` 透传。`permission_mode="dontAsk"` 时该回调不会被触发（见 §5），此时传 `None` 即可。

### 四类工具，三条路径

**1. 内置工具（零代码）**

`tools={"type": "preset", "preset": "claude_code"}` 一次性启用：
`Bash` · `Read` · `Write` · `Edit` · `Glob` · `Grep` · `WebFetch` · `WebSearch` · `TodoWrite` · `Skill` 等。

用户需求中的"终端命令操作"和"bash 功能"是同一件事，由内置 `Bash` 工具完全覆盖。

注意 `tools=` 与 `allowed_tools=` 语义不同：
- `tools=` 控制**有哪些工具存在**
- `allowed_tools=` 是**免确认白名单**，不减少工具集
- 要真正屏蔽某工具用 `disallowed_tools=`

**2. 浏览器 → 外部 Playwright MCP（stdio）**

不自己写。Playwright MCP 已实现点击、填表、截图、页面快照、元素定位，自己写要重踩一遍所有坑。

**3. GitLab → 自写 in-process MCP server**

自己写而非用外部 GitLab MCP，唯一理由是 **diff 体积控制**（见下）。外部 MCP 的返回体我们改不了。

**4. 记忆工具 → 自写 in-process MCP server（始终装配）**

与 GitLab 走同一条路径（`create_sdk_mcp_server`），但不受开关控制——记忆是内核能力。详见 §7。

### GitLab 工具集（6 个）

底层库：`python-gitlab`。

| 工具 | 作用 |
|---|---|
| `list_merge_requests` | 按项目 / 状态 / 作者筛选 MR 列表 |
| `get_merge_request` | 单个 MR 的标题、描述、状态、变更文件清单 |
| `get_mr_diff` | 拉取 diff，带分页与按文件裁剪 |
| `list_mr_comments` | 读取已有讨论，避免重复评论 |
| `post_mr_comment` | 发整体评论 |
| `post_mr_inline_comment` | 发行级评论（需 `position` 参数） |

`@tool` 约束（来自 SDK）：函数必须 `async def`，接收单个 dict 参数，返回带 `"content"` 键的 dict，错误时加 `"is_error": True`。

**`get_mr_diff` 的裁剪策略**（本工具集唯一有真实设计难度的部分）：

一个大 MR 的 diff 可轻松达到数十万 token。策略：

1. 默认调用只返回文件清单 + 每文件的增删行数统计，不返回 diff 正文。
2. 模型需要具体内容时，按文件名单独请求。
3. 单次返回上限可配，默认 2000 行。
4. 超限时截断，并在返回内容中明确标注"已截断，剩余 N 行"。

原则：**宁可让模型多调几次，也不能一次把上下文打爆。**

### MCP 工具命名

MCP 工具的全名惯例是 `mcp__<server>__<tool>`（例如 `mcp__gitlab__get_mr_diff`）。此前缀由 CLI 层生成，**未从 SDK 源码确认**。实现期第一步用 `await client.get_mcp_status()` 或检查 `ToolUseBlock.name` 实测确认，再据此写 `allowed_tools` / `disallowed_tools`。

## 5. 权限模型

库 + 服务形态下没有人工确认环节，权限策略必须提前写死。

### 关键陷阱（已核实）

`can_use_tool` 回调**只在 CLI 权限规则判定为 "ask" 时触发**。被 `allowed_tools`、`permission_mode`（`acceptEdits` / `bypassPermissions`）或 settings 中 `permissions.allow` 放行的调用**不会**进入该回调（SDK 此时会发 `CanUseToolShadowedWarning`）。

因此真正的兜底必须用 `PreToolUse` hook。

### 两种模式（由 `cfg.permission_mode` 选择）

**`default`** — 推荐给交互式调用方。写操作（`Write` / `Edit` / `post_mr_comment` / `post_mr_inline_comment` / 浏览器点击类）走 `can_use_tool`，由调用方注入的回调决定放行或拒绝。

**`dontAsk`** — 推荐给无人值守场景。预先将只读工具加入 allowlist，写操作直接拒绝。

### 硬红线 hook

两种模式下 `PreToolUse` hook 均挂载，职责是**审计日志 + 无条件红线**。无条件 deny 的操作：

- `Bash` 命令含 `rm -rf`
- `Bash` 命令含 `git push --force` / `git push -f`
- `Write` / `Edit` 目标为 `.env`、`.git/` 内部文件、或含 `credentials` / `secret` 的路径

返回格式：

```python
{"hookSpecificOutput": {
    "hookEventName": "PreToolUse",
    "permissionDecision": "deny",
    "permissionDecisionReason": "<原因>",
}}
```

**约束**：同一事件上的多个 hook matcher 由 CLI **并发**分发，非顺序执行。因此该 hook 必须自包含，不得依赖其他 hook 先完成。

## 6. 上下文管理

分三层，从便宜到贵。

### 第一层：工具层裁剪（最重要）

`get_mr_diff` 的分页即属此层。同理为 `Bash` 输出、`WebFetch` 结果设置返回上限。

**大部分上下文问题应在这一层解决。** 一旦冗余内容进入消息历史，后续压缩只是在压缩冗余。

### 第二层：主动观测

`await client.get_context_usage()` 返回 `ContextUsageResponse`，含 `totalTokens`、`maxTokens`、`percentage`、`isAutoCompactEnabled`、`autoCompactThreshold`、`categories`、`memoryFiles` 等。

`Agent.context_usage()` 将其暴露给调用方。服务模式下可用于告警或在接近上限时拒绝新请求。

### 第三层：压缩引导

挂载 `PreCompact` hook（输入含 `trigger: "manual"|"auto"` 和 `custom_instructions`），注入领域指令：

> 保留所有文件路径、MR ID、命令的确切结论与错误信息；丢弃中间探索过程与已被推翻的假设。

### 已知缺口

`ClaudeAgentOptions` **没有关闭 autocompact 的字段**（已 grep 确认整个 `src/`，仅有上述只读字段）。可能的途径是 `settings=` 指向 settings JSON 或 `extra_args=` 透传 CLI flag，但**具体 flag / settings key 未能确认**（核查时文档站点不可达）。

**本设计的立场**：接受 autocompact 存在，用 `PreCompact` hook 引导其行为。"找到关闭开关"列为实现期待验证项（见 §9），不作为已知条件。

### 预算控制

用 SDK 现成字段，放入 `AgentConfig`：

- `max_budget_usd: float` — 超出时返回 `error_max_budget_usd`
- `max_turns: int`

## 7. 记忆

文件式长期记忆，落在 `cfg.memory_dir`。

### 存储布局

```
<memory_dir>/
├── MEMORY.md        # 索引，每条一行：- [标题](file.md) — 钩子
└── <slug>.md        # 一个文件一条事实
```

单条记忆文件格式：

```markdown
---
name: <short-kebab-case-slug>
description: <一行摘要，用于召回时判断相关性>
metadata:
  type: user | feedback | project | reference
---

<事实正文。feedback / project 类型追加 **Why:** 与 **How to apply:** 两行。>
```

`type` 四类：

- `user` — 用户是谁：角色、专长、偏好
- `feedback` — 用户给过的工作方式指导（纠正与确认），**必须含 why**
- `project` — 进行中的工作、目标、约束；相对日期转为绝对日期
- `reference` — 外部资源指针（URL、看板、工单）

### 写入路径：两个 `@tool`

- `remember(name, description, type, body)` — 写单条文件 + 自动维护 `MEMORY.md` 索引
- `forget(name)` — 删文件 + 从索引摘除

**为何用工具而非让 agent 用 Bash 写文件**：索引一致性。让模型手动同步文件与索引两处，它迟早会写了文件忘了索引。工具内把这个操作原子化。

写入前工具需检查是否已有覆盖同一事实的文件，有则更新而非新建。

### 读取路径：启动时注入索引

`Agent` 初始化时读取 `MEMORY.md` 全文，追加到 `system_prompt`。

**只注入索引，不注入正文。** 正文靠 `Read` 工具按需取，索引行末的"钩子"就是让模型判断值不值得取。

这是明确的 token / 召回率取舍：索引即使上百行也只有几百 token；正文全量注入会迅速占满上下文。

### 会话持久化：留插座，第一版用内存

SDK 原生提供整套机制：`SessionStore` Protocol（`append` / `load` / `list_subkeys`）、`InMemorySessionStore`、`session_store=` / `session_store_flush=`、`resume=` / `continue_conversation=` / `fork_session=`，以及 `list_sessions()` / `get_session_messages()` / `fold_session_summary()` 等方法。sdist 自带 Postgres / Redis / S3 三个 store 示例实现。

**第一版决定**：接 `InMemorySessionStore`（零成本，把接线打通）。`SessionStore` 作为 `AgentConfig` 的可注入字段。第二期换 Redis 只需改一行配置。不实现自定义 store。

理由：库 + 服务形态下"服务重启丢会话"是真实问题，但第一版目标是验证内核，把接口打通比实现存储更重要。

### CLAUDE.md

由 CLI 原生加载，条件是 `setting_sources` 包含 `"project"`（§4 的 `build_options` 已满足）。加载结果可在 `get_context_usage()["memoryFiles"]` 中查看（含路径、类型、token 数）。

## 8. Skills

使用 SDK 原生机制，形式为 Markdown 提示词包（同 Claude Code Agent Skills）。

`ClaudeAgentOptions.skills` 接受 `list[str] | Literal["all"] | None`：

- `None` — **不是关闭**，而是 SDK 不做自动配置，CLI 自身默认仍生效
- `[]` — 彻底清空
- `"all"` — 启用所有发现到的 skill
- `list[str]` — 仅启用列出的；名称匹配 SKILL.md 的 `name` 或目录名，或 `plugin:skill`

设置 `skills` 后 SDK 自动完成两件事（`_apply_skills_defaults`，已读源码确认）：

1. `"all"` → 向 `allowed_tools` 注入 `"Skill"`；list → 逐项注入 `Skill(<name>)`
2. `setting_sources` 若为 `None` → 默认设为 `["user", "project"]`，使 CLI 能发现磁盘上的 skill

本设计显式设置 `setting_sources=["user", "project"]`，不依赖该默认行为。

### 安全边界（SDK docstring 原文）

> This is a **context filter**, not a sandbox.

未列出的 skill 只是从模型的清单中隐藏、并被 `Skill` 工具拒绝，**文件仍在磁盘上，可通过 `Read` / `Bash` 读取**。因此：**不要在 skill 文件中存放密钥。**

### skill 内脚本执行

依靠通用 `Bash` / `Read` 工具，没有 skill 专属执行通道。此结论从"`Skill` 工具 + 通用工具集"的机制推断，**文档未直接确认**（见 §9）。

## 9. 实现期待验证项

以下事项在核查阶段未能确认（文档站点当时不可达），实现第一步即验证，不作为已知条件：

1. **MCP 工具名前缀** — `mcp__<server>__<tool>` 惯例。用 `get_mcp_status()` 或 `ToolUseBlock.name` 实测。
2. **关闭 autocompact 的方式** — 哪个 CLI flag 或 settings key。
3. **`AgentDefinition.memory` 字段语义** — 字段存在（`Literal["user","project","local"] | None`），语义未确认。第一版不使用。
4. **各平台 wheel 是否都捆绑 CLI 二进制** — README 称 CLI 自动随包捆绑（`_cli_version.py` 中 `__cli_version__ = "2.1.220"`），sdist 中仅有 `_bundled/.gitignore`。本机现有 CLI 为 2.1.187。必要时用 `ClaudeAgentOptions(cli_path=...)` 显式指向。
5. **Playwright MCP 包名与参数** — `@playwright/mcp@latest` 未实际验证。
6. **skill 内脚本执行路径** — 推断走 `Bash`。

## 10. 配置

`AgentConfig`（pydantic-settings，读环境变量与配置文件）字段：

| 字段 | 类型 | 默认 | 说明 |
|---|---|---|---|
| `gitlab_enabled` | bool | False | 是否装配 GitLab 工具集 |
| `gitlab_url` | str | — | GitLab 实例地址 |
| `gitlab_token` | SecretStr | — | 私有令牌，从环境变量读 |
| `browser_enabled` | bool | False | 是否挂 Playwright MCP |
| `skills` | list[str] \| "all" \| None | None | 见 §8 |
| `memory_dir` | Path | `./memory` | 记忆存储目录 |
| `permission_mode` | str | `"default"` | `default` / `dontAsk`，见 §5 |
| `max_budget_usd` | float \| None | None | 成本上限 |
| `max_turns` | int \| None | None | 轮次上限 |
| `session_store` | SessionStore \| None | InMemorySessionStore | 可注入，见 §7 |
| `mr_diff_max_lines` | int | 2000 | `get_mr_diff` 单次返回上限 |

GitLab 凭证当前**未配置**，实现期需设置 `GITLAB_URL` 与 `GITLAB_TOKEN` 环境变量。

## 11. 错误处理

- **GitLab API 失败**（认证、404、限流）：工具返回 `{"content": [...], "is_error": True}`，内容含可操作的错误描述，让模型能判断是重试还是换路径。不抛异常穿透到 agent 循环。
- **Playwright MCP 进程启动失败**：`build_options` 时不检测（stdio server 是懒启动）。运行时失败通过 `get_mcp_status()` 可查；`Agent` 初始化后做一次状态检查，失败则记警告日志但不阻塞启动（浏览器工具不可用，其余功能正常）。
- **记忆目录不可写**：`Agent` 初始化时检测，不可写则抛异常并终止——静默丢失记忆写入比启动失败更糟。
- **预算耗尽**：SDK 返回 `error_max_budget_usd`，`Agent.run()` 将其转为明确的异常类型，携带已花费金额。
- **hook 拒绝**：正常返回路径，不是错误。审计日志记录被拒的工具名与原因。

## 12. 测试策略

- **GitLab 工具集** — 单测，mock `python-gitlab` 客户端。重点测 `get_mr_diff` 的裁剪逻辑：空 diff、单文件小 diff、超限截断、多文件分页。这是唯一有真实逻辑的工具。
- **记忆 store** — 单测，用 tmp_path。重点测索引一致性：写入后索引含该行、删除后索引摘除、重复 name 走更新路径、索引文件不存在时自动创建。
- **权限 hook** — 单测，直接调用 hook 函数。每条红线一个用例 + 正常命令放行用例。
- **`build_options`** — 单测，断言各 `cfg` 组合下产出的 `ClaudeAgentOptions` 字段正确：GitLab 开/关、浏览器开/关、skills 三种形式（`None` / `"all"` / list）、记忆 server 始终存在、`setting_sources` 恒含 `"project"`。
- **端到端** — 一个 smoke test：起 Agent，让它执行一次 `Bash` 调用和一次 `remember`，断言成功。不 mock SDK，需要真实 API 凭证，标记为 `@pytest.mark.integration` 默认跳过。
