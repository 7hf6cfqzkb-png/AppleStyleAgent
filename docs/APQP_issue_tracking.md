# APQP 问题清单

> 自动生成自 Git 提交历史（2026-08-26 → 2026-09-21），共 29 个提交。

---

## 类别：Agent 流控制（7 项）

| # | 最终修复 | 问题描述 | 根因 | 解决方案演进 |
|---|---------|---------|------|------------|
| 1 | `b6f99fe` | `receive_messages()` 阻塞，`done` 从未发送 —— 模型完成响应后前端永远显示 thinking | `stream()` 无信号判断"流结束"：子代理结果返回后 SDK 空闲，但 `receive_messages()` 继续阻塞。`_run_stream` 的 `finally` 块永远不执行。 | **最终方案**：跟踪 `pending_subagents` 计数（Task 工具 +1，ToolResultBlock -1）。当 `pending_subagents==0` 且 `ResultMessage(subtype=success)` 时主动 return。300s 空闲超时作为安全网。<br><br>**演进过程**（按时间顺序）：<br>① `7e0e2cc`：`receive_response()`→`receive_messages()`，不改子代理结果丢失问题<br>② `5014ac4`：加动态空闲超时 `tool_use`120s/`end_turn`5s<br>③ `8e76e89`：5s 太短误杀任务 → `end_turn` 延到 60s<br>④ `f05d25c`：全天超时还是误杀 → 直接去掉超时<br>⑤ `b6f99fe`：终极方案 → 子代理计数器 |
| 2 | `faee1d9` | 同 session 新消息排队后无人消费 —— 上一流完成后消息烂在队列里 | `_run_stream` finally 发了 `done` 但从未检查 `_prompt_queues` | 流结束后消费队列中的排队消息，依次处理 |
| 3 | `b88a6da` / `ca721c4` | 点击 Stop 后发消息崩溃：`Cannot write to terminated process (exit code: 1)` | `request_stop` 杀了 claude.exe，但 `ws_chat` 局部变量 `agent` 仍指向死进程。下一消息走复用分支往死进程写数据。 | ① `b88a6da`：定义 `_is_agent_alive()` 函数；② `ca721c4`：复用 agent 前检查 `process.returncode is None` |
| 4 | `0aa8858` | Bash 工具执行期间 WebSocket 无法接收新消息 | `await _stream_and_forward()` 阻塞了 `async for` 主循环 | 流处理改为后台任务 `asyncio.create_task(_run_stream())`，主循环立即 `continue` |

---

## 类别：会话上下文（4 项）

| # | 提交 | 问题描述 | 根因 | 解决措施 |
|---|------|---------|------|---------|
| 9 | `6a2da67` | Resume UUID 不匹配——恢复失败，因为存储的是 API 响应 UUID 而非 Claude Code 会话 UUID | `ResultMessage.uuid` 是 API 响应 ID（仅对该 HTTP 请求唯一），而非 `.claude/projects/` 中使用的持久化会话 UUID | 改用 `ResultMessage.session_id`，它与 `.claude/projects/` 中会话状态文件名匹配 |
| 10 | `fc966b6` | 新会话上下文已丢失——每次会话切换都从头开始，浪费约 30K Token 重新加载系统提示词 | 没有恢复机制——每个新会话都创建一个全新的 agent，没有任何已保存的状态 | 在令牌使用跟踪的同时捕获 `ResultMessage.session_id`。将其存储为 `resume_uuid` 在数据库中。在 Agent 创建期间传递 `config.resume` 到 SDK。 |
| 11 | `29537e6` | 持久化 UUID 损坏导致恢复失败——会话状态已被清理但 UUID 仍指向不存在的文件 | 重启或部署后，会话状态文件被清理，但数据库中存储的 `resume_uuid` 仍引用已删除的会话 | 添加回退机制：当恢复失败时，不依赖恢复 UUID 重试创建 Agent。清除数据库中陈旧的 UUID。 |
| 12 | `811047b` | Auto 模式 set_model 循环——模型在 auto 模式选择的层级和用户默认模型之间反复切换，导致 Agent 重建和上下文丢失 | `elif` 分支使用原始消息中的 `model` 覆盖了 auto 模式选择的 `config.anthropic_model`，然后下一轮 auto 模式又切换回来 | 在 `elif` 分支中，当 `config.thinking_mode == "auto"` 时跳过 `set_model`——auto 模式已在 Agent 创建时做出选择，覆盖它会导致模型不匹配并触发重建 |

---

## 类别：前端 UI / 用户体验（5 项）

| # | 提交 | 问题描述 | 根因 | 解决措施 |
|---|------|---------|------|---------|
| 13 | `8a21139` | Agent 创建期间的 2 秒间隙没有任何视觉反馈——屏幕看起来冻结了 | Agent 创建（`build_options` + `client.connect`）最多需要 2 秒，但在此间隙期间没有消息到达前端 | 当 `streaming=true` 且最后一条消息来自用户时，立即显示"thinking…" |
| 14 | `4a596af` | Textarea 不随内容自动调整大小——长内容被隐藏在固定大小的输入中 | CSS约束 + 缺少自动调整大小的逻辑 | 通过测量 `scrollHeight` 实现自动调整大小，范围在 1-12 行。移除了高度拖拽手柄。 |
| 15 | `36424fb` | 对话框太小——默认大小无法舒适地容纳内容 | 默认尺寸保守，最大值受限 | 将默认聊天宽度提升至 65vw，高度提升至 40vh。最大尺寸限制从 900px 提高到 2000px。 |
| 16 | `9f7e061` | 全屏放大过于激进——聊天和侧边栏在全屏时占用了过多空间 | 缩放百分比过高，最大值限制过大 | 将聊天缩放比例调整为 78vh，侧边栏调整为 70vh，并设置合理的上限。 |
| 17 | `4a84032` | 硬性像素上限阻止全屏缩放——聊天和侧边栏在最大尺寸后停止缩放 | `clamp()` 最大值被设置为固定像素值（700px，800px，960px），在大型显示器上限制缩放 | 将 `clamp()` 最大值从固定像素值改为基于视口的百分比（85vh，90vw），以允许在任何窗口尺寸下适当缩放 |

---

## 类别：安装 / 部署保护（4 项）

| # | 提交 | 问题描述 | 根因 | 解决措施 |
|---|------|---------|------|---------|
| 18 | `b88a6da` | 覆盖安装会删除用户的 providerPresets 和 mcpServers 配置——每次更新都会重置自定义设置 | `install.ps1` `Copy-Backend` 中的 `robocopy /E` 无条件覆盖 `_internal/` 中的所有内容 | 在 robocopy 覆盖之前备份 `providerPresets.json` 和 `mcpServers.json`，之后恢复 |
| 19 | `f05d25c` | 覆盖安装会覆盖 `.env`、`.claude/skills/` 和 `.memory/`——用户的 API 密钥、技能和长期记忆在更新时丢失 | 部署脚本无条件复制，没有检查已存在的文件 | 在复制之前添加存在性检查（如果目标已存在则 SKIP） |
| 20 | `811047b` | NSIS 不在 PATH 中导致 `build_all.py` 找不到 `makensis` | `makensis.exe` 未在系统 PATH 中 | 检查标准 NSIS 安装路径 `C:\Program Files (x86)\NSIS\` |
| 21 | `811047b` | 32 位 PowerShell 在 64 位系统上报"当前架构为 x86，可能无法运行" | `$env:PROCESSOR_ARCHITECTURE` 在 WOW64 进程上返回 `x86` | 改用 `[Environment]::Is64BitOperatingSystem` |
| 22 | `4328948` | `skills/` 目录仅在首次后端启动时创建，而非安装时 | `skills/` 目录仅在 `app.py` lifespan 启动时创建 | 安装时预先创建 `skills/` 目录，之后清理 `_internal/` 源文件 |

---

## 类别：Token / 使用量跟踪（2 项）

| # | 提交 | 问题描述 | 根因 | 解决措施 |
|---|------|---------|------|---------|
| 22 | `a34704f` | Token 统计在会话间共享——不同会话显示相同的 token 计数 | `setTokenStats` 使用 `activeSessionId`，当多个会话活跃时，这会错误地分配统计信息 | 使用 WebSocket 消息中的 `session_id` 字段存储 Token 统计。会话切换时，从后端 `GET /token-stats` 加载历史数据。 |
| 23 | `7e0e2cc` | 缺少 Token 使用量和缓存命中率的显示——用户无法看到消耗了多少 Token 或缓存是否有效 | 没有从 API 响应中提取或显示 Token 使用量数据 | 从每个 `ResultMessage` 的 `usage` 字段中提取输入/输出/缓存 Token。通过 WebSocket 发送实时 Token 使用量更新。在 UI 中显示带悬停工具提示的会话总计，包括每日/每周/每月明细。计算并显示缓存命中率。 |

---

## 类别：技能管理（3 项）

| # | 提交 | 问题描述 | 根因 | 解决措施 |
|---|------|---------|------|---------|
| 24 | `301f633` | 技能从 `.claude/skills/` 加载，但用户被指示将其放入 `skills/`——两个目录导致混乱 | 技能加载扫描 `.claude/skills/`，但文档和安装脚本引用了 `skills/` | 统一至仅 `.claude/skills/`。删除了 `skills/` 的代码引用、部署复制和安装脚本行。安装时保护技能免受覆盖。 |
| 25 | `a0cda58` | 技能加载扫描了 `.claude/skills/` 和 `skills/` 两个目录——冗余的扫描路径 | 代码引用了两个目录，但只有一个实际接收了内容 | 消除双路径扫描——仅使用 `.claude/skills/`。简化了加载代码并确保了部署目标一致。 |
| 26 | `811047b` | 硬编码的技能列表即使在后端技能被移除后仍然显示——前端显示了用户已删除的技能 | `skills.ts` 包含一个硬编码的 `SKILLS` 数组，作为后端技能列表的备选方案 | 删除了前端硬编码的技能列表。技能现在完全从后端动态加载，反映了实际的技能可用性。 |

---

## 类别：模型路由（2 项）

| # | 提交 | 问题描述 | 根因 | 解决措施 |
|---|------|---------|------|---------|
| 27 | `3e1bbc0` | 上传图片时，Agent 没有切换到能理解图像的模型——导致虚构的图像描述 | 当提示中包含图片时，没有自动路由逻辑将请求定向到视觉能力模型 | 在 auto 模式下检测到 `image_paths` 时，自动路由到 Opus 层级模型。这是每个消息的覆盖，不会缓存。 |
| 28 | `a34704f` | 纯文本模型为图片生成虚构的描述——Agent 假装"看到"了它无法处理的内容 | 模型既没有被告知其局限性，在其尝试描述图片时也没有被阻止 | 在系统提示词中添加了"能力诚信"部分，指示 Agent 承认其局限性并推荐多模态备选方案 |

---

## 类别：Bug 修复（3 项）

| # | 提交 | 问题描述 | 根因 | 解决措施 |
|---|------|---------|------|---------|
| 29 | `5238dd8` | 图片 base64 编码崩溃：`NameError: name 'Path' is not defined` | 在 `ws.py` 中添加图片嵌入代码时，`pathlib.Path` 未被导入 | 在 ws.py 导入中添加 `from pathlib import Path` |
| 30 | `f05d25c` | `[QUESTIONS]` JSON 原始暴露在对话中——当模型输出思考块中的问题时，客户端可以看到原始 JSON | `_drain_stream` 仅对 `assistant` 消息剥离 `[QUESTIONS]`，不处理 `thinking` 消息 | 同时剥离思考块中的 `[QUESTIONS]` |
| 31 | `992d75b` | Tauri 进程名显示为 `agent-grap.exe` 而非 `AgentGrap.exe`——在任务管理器中看起来很奇怪 | Cargo 包名设置为 `agent-grap`（kebab-case）——默认生成二进制文件 `agent-grap.exe` | 在 Cargo.toml 中添加 `[[bin]] name = "AgentGrap"` 以覆盖默认的二进制文件名 |