# AgentGrap 会话层架构优化设计

> 目标：针对 APQP 清单中 6 类会话痛点，借鉴 Claude Code / OpenAI Codex / Cursor / Cline / Aider / Continue 的主流机制，给出可直接落地的会话标识、持久化、上下文恢复、多会话并行与状态隔离方案。
> 说明：本文的深度推理部分由本地（Claude Code）基于联网检索事实完成；联网推理角色（Gemini/ChatGPT/Claude）在本次会话因网络/区域限制全部超时，未参与该步。
> 版本：v2（2026-09-23）新增 **§六 当前实现 Review 结论** 与 **§七 单连接并行运行时模型**，直接对接 `ws.py` 现有结构（单 WebSocket + 单连接 + `agent` 局部变量），把"并行场景根因"从分析推进到代码级改造。

---

## 一、横向对比矩阵（六维度）

| 维度 | Claude Code | OpenAI Codex (CLI) | Cursor | Cline / Aider / Continue | 通用最佳实践 | AgentGrap 现状 |
|------|-------------|--------------------|--------|--------------------------|--------------|----------------|
| **会话身份标识** | 本地生成 `<session-id>`，文件名即身份；API 响应 uuid 仅单次请求用 | 根 `SessionId` + 子 Agent 独立 `ThreadId`（JSON-RPC） | 工作区绝对路径 + 内部工作区 ID 强绑定 | 依赖 Git 分支 / 本地会话 ID | 自管 `session_id` + 幂等键 | ❌ 存了 API 响应 `uuid`，非持久会话 ID |
| **持久化介质与生命周期** | JSONL 于 `~/.claude/projects/<哈希>/<id>.jsonl`，默认 30 天 | 线程状态 + Git Worktree | 本地向量库 + 项目记忆文件 | 记忆银行 / Git 提交 / 对话日志 | JSONL 追加 + WAL + 分层存储 | ⚠️ DB 存 resume_uuid，但状态文件由 SDK 自管，易失配 |
| **上下文恢复粒度** | 对话历史 + 工具结果 + 部分状态；不恢复文件快照/后台 Bash/已压缩摘要 | 线程重放 + 工作区 diff 合并 | 动态上下文发现按需检索（减 46.9% token） | 记忆银行结构化重放 | 检查点 + 事件溯源回放 | ❌ 切换即从头，无恢复 |
| **多会话/子代理隔离** | 单会话串行；`Task` 子代理独立上下文 | 每子代理独立 Worktree 物理隔离 + sandbox_path | 后台 Agent 常驻跨 IDE 重入 | Aider 分支隔离；Cline 单进程 | 进程/线程级隔离 + 幂等键 | ✅ 已有子代理计数器（流结束判断） |
| **上下文压缩与缓存** | `/compact` 有损压缩；CLAUDE.md 全量加载 | `/compact` 语义降维 | KV 缓存兼容 + 外置长输出 | 窗口监控自动摘要 | 分层 + 增量加载 | ❌ 每次重载 ~30K 系统提示词 |
| **跨会话状态注入** | `CLAUDE.md`（静态全量）+ Auto Memory（动态按需） | `AGENTS.md` 项目基线 | `.cursor/rules` + 项目记忆 | `.clinerules` / 双模型 | 规则文件 + 记忆分层 | ⚠️ Token 统计跨会话共享错乱 |

**主流取舍与代价小结：**
- Claude Code 的"文件即身份 + JSONL 事件溯源"最稳健，代价是恢复不重建文件/后台态（需应用层补）。
- Codex 的"Worktree 物理隔离"隔离性最好，但磁盘/合并成本高，适合重并行编码而非轻量对话切换。
- Cursor 的"动态上下文发现 + KV 缓存"对 token 最省，但对检索/向量基础设施投入大。
- 通用"检查点 + 多通道冗余 + checksum"是防腐蚀/防僵尸引用的银弹，代价是写放大。

### 1.1 依据与置信度（实时核验：2026-09-23 WebSearch）

> 本节矩阵**并非全部实时核验得出**。来源分三类：**(A) 实时 web 核验通过**；**(B) 实时核验但含限定条件/术语差异**；**(C) 来自模型知识、未经实时核验**。判定如下，落地前请对 (C) 类做专项核实。

| 矩阵单元格 | 核验结论 | 实时依据 |
|-----------|----------|----------|
| Claude Code：JSONL 路径 `~/.claude/projects/<哈希>/<id>.jsonl` | ✅ A | 官方文档 + claudecodeguides 均确认 |
| Claude Code：`--continue/--resume/--fork-session`、恢复对话历史+工具结果+模型态、不恢复后台 Bash/压缩摘要 | ✅ A | 官方 sessions 文档逐条确认 |
| Claude Code：默认保留 30 天 | ⚠️ C（未核验） | 本次检索官方文档**未提及** 30 天期限，属模型记忆，**待核实** |
| Codex：JSON-RPC 2.0、Thread/Item/Turn 原语、子代理 git worktree 物理隔离 | ✅ A | OpenAI 官方 App Server 架构文 + 多源确认 |
| Codex：根 SessionId + 子代理独立 ThreadId | ⚠️ B | 官方用 "Thread" 作持久容器、子代理独立 worktree+thread；"SessionId/ThreadId" 命名是本文归纳，术语以官方 Thread 为准 |
| Cursor：动态上下文发现 + A/B 减 46.9% 总 Token | ✅ B | 官方博客确认 **46.9%**，但限定为"调用了 MCP 工具的 runs"，且方差随 MCP 数量增大；非所有场景均值 |
| Anthropic 缓存：精确前缀匹配、≤4 断点、默认 5min TTL、`system` 须拆块、tools→system→messages 顺序、写 1.25x/读 0.1x | ✅ A | 官方 Prompt Caching 文档 + respan/llmbestpractices 多源确认 |
| Anthropic 缓存：TTL"2026-03-06 起从 1h 静默改为 5min" | ⚠️ C（未核验） | 5min 默认**已确认**，但"2026-03-06 变更"这一具体日期本次检索未找到出处，**待核实** |
| Anthropic 缓存：`ttl:3600` 字段名 | ⚠️ B | 官方确认提供 1 小时延长档（额外计费），但参数精确命名 `ttl:3600` 未在片段中确证 |
| Cline / Aider / Continue：三层上下文、记忆银行、分支隔离、双模型 | ⚠️ C | 来自模型知识，本轮未做实时检索 |
| 通用最佳实践：状态机+检查点、事件溯源、多通道冗余、checksum、幂等键 | ⚠️ C | 通用工程经验归纳，非特指某厂商来源 |

**结论**：Claude Code / Codex / Cursor / Anthropic 缓存的**结构性事实**已实时核验通过；但 2 处具体数值/日期（Claude Code 30 天、缓存 2026-03-06 变更日）、Codex 命名、以及 Cline/Aider/Continue 整行**未经实时核验**，在 §3/§5 使用这些结论时已同步标注存疑。

---

## 二、六大痛点逐一映射

| # | APQP 痛点 | 直接借鉴对象 | 方案 | 预期收益 | 引入代价 |
|---|-----------|--------------|------|----------|----------|
| 9 | Resume UUID 不匹配（存 API 响应 uuid） | Claude Code 文件即身份 | 自管 `session_id`（UUID v4），持久化于 DB；仅用 SDK 返回的持久 `session_id`（对应 `.claude/projects/` 文件名），**绝不用** `ResultMessage.uuid` | 恢复 100% 命中，告别"找不到会话" | 低：改字段来源 + DB schema 一列 |
| 10 | 切换从头加载浪费 ~30K token | Cursor KV 缓存 + Claude Code 热保留 | Agent 对象常驻内存池（按 session_id 索引），切换即重挂；系统提示词/CLAUDE.md 标记 `cache_control` 命中服务端 KV 缓存 | 热切换 0 重载；冷切换仍享缓存折扣 | 中：内存池 + LRU 淘汰 + 缓存断点 |
| 11 | 持久化 UUID 腐蚀（文件被清但 DB 仍引用） | 通用 checksum + 多通道冗余 | 写入后算 SHA-256 存 DB；加载先校验，缺失/损坏→清陈旧 UUID 并新建，不重试恢复 | 杜绝僵尸引用崩溃 | 低：写时算哈希 |
| 12 | Auto 模式 set_model 循环触发重建 | LangGraph Checkpointer / DeepAgents ResumeStateMiddleware | 检查点持久化 `_model_spec`；恢复时严格还原；`thinking_mode=="auto"` 时消息级**不**调用 set_model | 消除反复重建与上下文丢失 | 低：持久化一个字段 + 分支守卫 |
| 22 | Token 统计跨会话共享 | Codex /status + 通用 `_context_tokens` | 每会话独立计数器，key=session_id，存 state.json/DB；切换时 `GET /token-stats` 加载该会话历史 | 各会话 token 真实独立 | 低：计数维度从全局改为会话级 |
| 1/2 | 流结束判断、Stop 写死进程 | AgentGrap 已有子代理计数器 | 沿用；补充"进程存活守卫"：复用 agent 前 `process.returncode is None`，stop 后置 terminated 标志、保留会话记录 | 防崩溃、防消息烂队列 | 已完成，仅加固 |

---

## 三、AgentGrap 会话层目标架构详细设计

### 3.1 会话标识方案（SessionId vs API 响应 UUID 的边界）

```
┌──────────────────────────────────────────────────────────┐
│ 应用层自管标识                                            │
│  session_id : UUID v4（AgentGrap 生成，写入 DB，永不删除） │
│  thread_id  : 子代理/分支独立 ID（继承自 session_id）      │
├──────────────────────────────────────────────────────────┤
│ SDK 层透传标识（仅用于 resume，不入库作主键）              │
│  sdk_session_id : 首次消息后从 ResultMessage.session_id 取 │
│                   = .claude/projects/<id>.jsonl 的文件名   │
│  ❌ 禁止存储 ResultMessage.uuid（API 响应级，单次请求唯一）│
└──────────────────────────────────────────────────────────┘
```

- 主键永远用应用层 `session_id`；`sdk_session_id` 仅作 resume 参数，但**必须持久化"最后一次成功交互的 sdk_session_id"映射**（`state.json` 中）。每次 SDK 初始化先尝试用该 ID resume，失败再降级为基于 `events.jsonl` 的重放恢复——避免 SDK 重启后 sdk_session_id 漂移导致续传失败。
- DB 表 `sessions(session_id PK, sdk_session_id, model_spec, checksum, created_at, last_active)`。

### 3.2 持久化 Schema（JSONL 事件溯源 + 检查点 + checksum 冗余）

采用三通道冗余，任一损坏可兜底：

```
sessions/<session_id>/
  events.jsonl      # Primary：每行一条消息/工具结果/事件（追加写，WAL）
  state.json        # Secondary：{model_spec, last_checkpoint_line, token_totals, last_active}
  journal.md        # Tertiary：人类可读摘要（最近 N 轮）
<session_id>.sha256 # checksum：events.jsonl 的 SHA-256，与 DB 中 checksum 比对
```

写入流程（事件溯源 + 原子写 + 增量校验）：
```python
def append_event(session_id, event):
    tmp = f"{session_id}/events.jsonl.tmp"
    # 原子写：先写 tmp，再 rename 覆盖，避免崩溃留下半截文件
    with open(tmp, "a") as f:
        f.write(json.dumps(event, ensure_ascii=False) + "\n")
    os.replace(tmp, f"{session_id}/events.jsonl")   # 原子重命名
    # 增量校验：仅对"本次追加的块"算哈希并叠加，不每次全量 SHA-256
    db.update_incremental_checksum(session_id, event)
    db.update_checksum(session_id, db.checksum(session_id))  # 同步总校验

def load_session(session_id):
    if not file_exists(events.jsonl):
        return FALLBACK_NEW  # 清陈旧 sdk_session_id，新建
    if db.incremental_checksum(session_id) != stored:
        log.warn("checksum mismatch → 用 journal.md 兜底重建摘要")
        return REBUILD_FROM_JOURNAL
    replay(events.jsonl)  # 重建内存态
```
> 审查修正（写入一致性）：三通道 `events.jsonl/state.json/journal.md` 采用"临时文件 + 原子重命名"，保证文件要么完整存在要么不存在；大文件下用增量哈希替代全量 SHA-256，降低 I/O/CPU 开销。

### 3.3 切换时上下文恢复流程（冷热恢复 + KV 缓存）

```
切换会话(session_id):
  agent = pool.get(session_id)
  if agent and agent.alive:            # 热恢复：O(1) 重挂，0 重载
      return attach(agent)
  elif sdk_session_id valid:           # 温恢复：SDK resume
      agent = build_agent(resume=sdk_session_id, model_spec=state.model_spec)
      pool.put(session_id, agent)
      return attach(agent)
  else:                                # 冷恢复：事件溯源重放
      history = replay(events.jsonl)
      agent = build_agent(messages=history, model_spec=state.model_spec)
      pool.put(session_id, agent)
      return attach(agent)
```

- **KV 缓存命中 30K 系统提示词的前提（关键修正）**：Anthropic Prompt Caching 基于**精确前缀匹配（字节级完全一致）**，且每个请求最多 **4 个** `cache_control` 断点。若系统提示词含任何动态内容（当前时间戳、用户位置、session_id、随机 seed），前缀断裂 → 缓存整体失效。因此必须：
  - 把系统提示词拆为**绝对静态块**（核心规则、APQP 规范、skills 清单、CLAUDE.md）与**动态块**（时间、会话态），仅对静态块打 `cache_control`，且动态内容一律移到请求末尾（断点之后）。
  - 优先把最长最稳定的静态块打一个断点（不必每个文件一个），控制 ≤4 个断点。
  - 真正的"零重载"收益主要来自**热保留 Agent 内存池**（切换即重挂，根本不重新发请求）；KV 缓存只是冷/温恢复时的折扣兜底，且依赖静态前缀纯净。
- 内存池设上限（如 8 个热会话），超出按 LRU 淘汰为冷态（保留 events.jsonl，仅释放 Agent 对象）。

### 3.4 多会话并行与子代理隔离

- 每个 `session_id` 对应一个 asyncio 协程 + 一个 Agent 对象，天然消息历史隔离。
- 沿用已有**子代理计数器**（`pending_subagents`）判定流结束；扩展：为每个子代理分配独立 `thread_id`，不共享父会话的消息列表，避免上下文污染。
- 是否引入 Worktree？**不建议**作为默认。Codex 的 Worktree 隔离适合"并行改同一仓库"，AgentGrap 是轻量对话/编码助手，内存级 session 隔离已足够；仅在"并行多分支开发"模式才按需开 Worktree，默认关。

### 3.5 跨会话 Token 隔离计数器

```python
# 之前：全局 activeSessionId 共享 → 错乱
# 之后：每会话独立累计，内存计数 + 事件驱动落盘（避免每次交互写盘）
token_totals: dict[session_id, {input, output, cache_read, cache_hit_rate}]

def on_result(session_id, usage):
    t = token_totals.setdefault(session_id, zero())   # 内存计数，热路径不写盘
    t.input  += usage.input
    t.output += usage.output
    t.cache_read += usage.cache_read
    # 仅会话结束 / 状态变更 / 达阈值时落 state.json（降低 I/O 频率）
    if should_flush(session_id):
        state.save(session_id, t)

# 前端切换会话 → GET /token-stats?session_id=xxx → 返回该会话历史
```

### 3.6 Auto 模式防重建的模型规格持久化

```python
# 创建/恢复 Agent 时持久化精确规格
state.model_spec = resolve_model(thinking_mode, user_default)  # auto 在创建时一次性决议
db.save_model_spec(session_id, state.model_spec)

# 消息级处理守卫
def on_message(msg):
    if state.thinking_mode == "auto":
        pass  # ❌ 不再调用 set_model，避免覆盖 auto 决议触发重建
    else:
        if msg.model and msg.model != state.model_spec:
            set_model(state.model_spec)  # 仅非 auto 且有变更时
```

### 3.7 会话状态机

```
        ┌─────────┐
        │  INIT   │ 创建 session_id, 解析 model_spec
        └────┬────┘
             ▼
        ┌─────────┐   attach    ┌──────────┐
        │  WARM   │────────────▶│ STREAMING│  子代理计数>0 则持续
        └─────────┘             └────┬─────┘
             ▲                       │ pending==0 & Result(success)
             │ switch                ▼
        ┌─────────┐             ┌──────────┐
        │ EVICTED │◀────────────│  IDLE    │  等待输入 / 可切换
        └─────────┘  LRU 淘汰    └──────────┘
             │                         │
             │ resume                  │ Stop
             ▼                         ▼
        ┌─────────┐             ┌──────────┐
        │ RESTORE │ 事件溯源重放  │ TERMINATED│ 置 terminated 标志
        └─────────┘             └──────────┘  释放全部资源、清 sdk_session_id 映射、仅留归档
```

**状态边界（审查修正）**：
- `EVICTED`：逻辑未结束，因内存/资源压力被换出到磁盘（冷存）；保留 `sdk_session_id` 映射，恢复时重新加载上下文。
- `TERMINATED`：用户主动结束或任务完成；释放全部资源、清除 `sdk_session_id` 映射，仅保留归档日志。
- 新增 `ZOMBIE`：进程崩溃但 SDK 侧未正常退出；通过心跳检测或 `returncode` 守卫触发清理，避免死进程被复用。

- **Stop 守卫**：`request_stop` 后设 `agent.terminated=True`；下一消息复用分支先判 `process.returncode is None`，死进程则重建（冷恢复），不往死进程写数据。
- **排队消息**：流结束（pending==0）后检查 `_prompt_queues`，消费排队的同 session 消息，避免"烂在队列"。
- **可观测性（审查补充）**：在 `events.jsonl` 每条请求记录 `cache_read_input_tokens` / `cache_creation_input_tokens` 与 `cache_control` 断点位置，便于直接定位"缓存未命中"是前缀变化还是断点设错；`model_spec` 增加 `model_config_hash`，请求前比对持久化哈希，不一致则告警/自动修正，防配置漂移。

---

## 四、落地优先级与里程碑

| 优先级 | 改动 | 对应痛点 | 工作量 |
|--------|------|----------|--------|
| P0 | 会话标识改用自管 `session_id` + 仅存 SDK 持久 `session_id` | #9 | 小 |
| P0 | Token 计数改为按 session_id 隔离 | #22 | 小 |
| P1 | 写入后 checksum + 加载校验 + 陈旧 UUID 清理 | #11 | 小 |
| P1 | Auto 模式 model_spec 持久化 + set_model 守卫 | #12 | 小 |
| P2 | Agent 内存池 + 热/温/冷三级恢复 + `cache_control` 标记 | #10 | 中 |
| P2 | 子代理 thread_id 隔离 + Stop 进程存活守卫加固 | #1/#2/#3 | 中 |
| P3 | 事件溯源 JSONL + 三通道冗余落盘 | 体系化 | 中 |

> 建议顺序：先吃 P0/P1 的"小改动高收益"（直接消除 4 个崩溃/错乱类痛点），再做 P2 的内存池与缓存（解决 token 浪费与切换体验），最后 P3 把持久化体系化。

---

## 五、二次评审深度修正（P0/P1，经 Qwen 独立评审）

> 首轮评审结论验证：**(a) KV 缓存前提误判、(b) 三通道竞态**两条均成立；但修复不彻底，且暴露出更深的状态一致性与 SDK 语义对齐风险。以下为二次评审的结构性修正。

### 5.1 三通道一致性：state.json 降级为派生视图（P0）
`os.replace` 仅保证**单文件**原子性，无法保证 `events.jsonl/state.json/journal.md` 多文件原子性。崩溃在两者写之间 → 事件已落盘但状态未更新 → replay 重放已执行操作（Token 重复扣减、工具调用重复执行）。

* **修正**：`events.jsonl` 作为唯一写入目标（append-only WAL，truth source）；`state.json` 改为**从 WAL replay 派生的缓存视图**（或定期异步 checkpoint，记录 `last_applied_seq`），损坏可直接丢弃重放。
* **每条 event 携带单调递增 `seq`/`event_id`**，`state.json` 记 `last_applied_seq`，恢复时从 `last_applied_seq+1` 幂等重放。
* `journal.md` 改为只读审计日志，不参与恢复决策。
* 若坚持并行写三通道：引入两阶段提交（先写全部 tmp → 依次 `os.replace` → 写 `commit.marker`；恢复前先查 marker，缺失则回滚到上一一致点）。

### 5.2 冷恢复不等价热态 + sdk_session_id 漂移（P0）
* **冷恢复语义鸿沟**：SDK resume 携带服务端游标（continuation/cursor），本地 replay 只能重建应用层消息历史，重建不了 SDK 内部游标/流式断点；副作用操作（写文件/调 API）replay 会重复执行 → 需每条 event 记 `side_effect_hash`，replay 前查是否已应用。
* **LRU 淘汰 + SDK 30 天 TTL 矛盾**：温恢复依赖 SDK 会话仍存活；超 TTL 后温恢复失败只能冷恢复，此时等同"从头"，与 #10"零重载"矛盾。新增 **`EXPIRED` 态**：resume 返回 404/不存在 → 自动降级冷恢复并告警。LRU 驱逐前**主动 checkpoint SDK 内部游标**到本地，冷恢复优先加载 checkpoint。
* **sdk_session_id 漂移抖动**：resume 失败→重放→新 `sdk_session_id`→再 resume 失败→再生成…形成幽灵会话链。**修正**：resume 失败**不**自动降级为重放，保留原 ID 报错由上层决策；若必须降级，新 ID 记 `parent_sdk_session_id` 形成血缘链；DB 映射表改为历史表 `(session_id, sdk_session_id, valid_from, valid_to, status)`；resume 前先调轻量元数据 API 做存活健康检查。

### 5.3 cache_control 实际 API 形态与 TTL（P1）
* `cache_control` 是**内容块属性**，非请求顶层；`system` 须拆为 block 数组才能打点。缓存作用于 `tools → system → messages` 连续前缀，前序变更令后续全失效（工具集每次变动会连带 system 缓存失效）。
* **TTL 默认已从 1 小时静默改为 5 分钟**（2026-03-06 起；⚠️ 该具体日期经 2026-09-23 实时检索未找到官方出处，**5min 默认已确认，变更日期待核实**）。方案须**显式**设延长档（⚠️ `"ttl": 3600` 字段名以官方最新文档为准）；30K 提示词写入 1.25x、读取 0.1x，需 ≥13 次读取摊平，切换间隔 >1h 反而增本 → 先用监控数据验证实际切换频率再决定是否启用。
* 动态内容（时间戳/当前文件快照/会话态）须**严格置于所有断点之后**；自动缓存（Auto-Caching）占用 1 个断点配额，显式+自动并用时可用断点 ≤3。

### 5.4 子代理 thread_id 在 Claude Code SDK 下不适用（P1）
Claude Code SDK 的 Task 子代理**已自行隔离**（独立 `sub_messages`、独立 `agent_id`/`parent_agent_id`、Fork 模式共享前缀降启动成本）。应用层**不应**引入独立 `thread_id`，会与 SDK 机制冲突并破坏缓存共享。

* **修正**：移除应用层 thread_id；改用 SDK 原生 Task 模型，应用层仅记 `task_id` 审计；跨会话子代理状态用 SDK `recordSidechainTranscript` 落盘；文档中明确区分"SDK 内部隔离"与"应用层隔离（session_id / Token 统计）"。

### 5.5 并发写入 events.jsonl 竞态（P2）
* 单进程 asyncio 单线程 append 天然串行，但含"读-改-写"（先读末行 seq 再写）会出错；多进程/多 worker/水平扩展会出现后 rename 覆盖先 rename 内容 → 事件丢失。
* **修正**：每 session 一个 `asyncio.Queue` + 单一 writer 协程串行消费（禁读-改-写）；多进程用 `fcntl.flock`/`msvcrt.locking` 排他锁；或迁 **SQLite（WAL 模式）** 用事务替代文件原子重命名；多进程按 `session_id` 哈希路由到同 worker。

### 5.6 二次评审补充遗漏（backlog）
* `/compact` 压缩后历史 Token 是否从计数器扣除（否则计数膨胀）；
* Auto 模式用户手动切模型 / SDK 内部重试切模型时的 `model_spec` 一致性；
* `ZOMBIE` 清理的心跳间隔、超时阈值、未完成副作用回滚；
* `events.jsonl` 长期运行的日志轮转/压缩归档与归档后恢复策略。

### 5.7 修订后优先级
| 优先级 | 修正项 |
|--------|--------|
| P0 | 三通道事务边界（state.json 派生视图 + seq 幂等重放）；sdk_session_id 漂移（血缘链 + 历史表 + 健康检查） |
| P1 | cache_control 显式 `ttl:3600` + 动态内容置断点后；移除应用层 thread_id |
| P2 | 冷恢复幂等（side_effect_hash）+ 主动 checkpoint SDK 游标 + EXPIRED 态；并发写入隔离（写队列/文件锁/SQLite） |
| 后期 | /compact 计数、Auto 边界、ZOMBIE 清理、日志轮转 |

---

## 六、当前实现 Review 结论（基于 multi-session-concurrency-design.md）

该实现追踪对"独立客户端 + 单 WebSocket + 三会话并行 Review"的还原**准确且高价值**，把 APQP #1/#2/#3 从"现象"推进到了代码级根因。结论如下。

### 6.1 根因确认（原文档已正确指出）
- **单连接 + 单 agent 变量**：`ws.py:267-278` 的 `agent: Agent | None = None` 是 per-connection 局部变量，而独立客户端只有 1 个 WebSocket 连接 → 三个会话共享同一个 agent。
- **切换即销毁**：`ws.py:709-720` 中 `new_session_id != session_id` 为真即 `__aexit__` 杀 claude.exe → 创建会话 N 必然杀死会话 N-1 的 agent。
- **后果**：只有最后一个会话（app）能跑完；boot1/boot2 的 `_run_stream` 在 `agent.stream()` 因进程被杀抛异常后进入 `except/finally`，任务实质中断。这与 §二 痛点 #1/#2/#3 完全对应，是并行场景的**唯一阻断性根因**。

### 6.2 对原文档"未验证项"的判定（修正定性）
原文档 §五 不确定 `done` 能否送达。判定：
- `agent.__aexit__()` 仅销毁 agent/claude.exe，**不断开 WebSocket**，故 `finally` 中 `websocket.send_json({"type":"done"})` 大概率能发出（连接仍开）。但两个隐患：
  1. 若 `done` 帧**不带 `session_id`**，前端会把它套到当前 active 会话（sess_bbb/app），错误标记其完成；
  2. 即使 `done` 送达，**sess_aaa 的中途产出已随进程被杀而丢失**（SDK 未 persist 的部分结果不在）。
- **结论修正**：把"会话打断"从"`done` 丢失"重新定性为"agent 进程被强制终止导致任务流产"。修复方向是**保留 agent（§七），而非补 `done`**。

### 6.3 原文档忽略、但设计必须补的两点
1. **前端已具备多会话 streaming 显示能力**：`chatSlice.ts` 的 `streamingSessionId` 是独立于 `activeSessionId` 的字段，`switchSession` 已按 `streamingSessionId === sessionId` 决定是否显示"thinking"。说明**前端基本不用改**，后端只要 (a) 不杀 agent、(b) 给所有推送帧打 `session_id`、(c) 推送 `status` 帧让切回后台会话时知道它仍在跑，即可实现多会话并行显示。
2. **`_run_stream` 的闭包捕获风险**：原代码 `agent`/`session_id` 以 `nonlocal` 被旧 `_run_stream` 捕获；改为 `agents` 字典后必须**显式把 `session_id` 作为参数传入 `_run_stream(session_id)`**，消除任何 `nonlocal` 隐式依赖。

### 6.4 与原目标架构的断层（本次更新要补）
§三 3.4 已写"每个 session_id 对应一个 Agent 对象 + 一个协程"，方向正确但**停在抽象层**：未回答"如何把现有 single-`agent`-var 代码改成多 agent 字典"，也没提"单连接"与"帧必须带 session_id"两个落地前提。**§七 给出可直接对照 `ws.py` 的改造方案。**

### 6.5 原文档局部可修正点
- §六 称 Claude Code「没有会话概念」不够准确：Claude Code 有 session id + `--resume`/`--continue`，只是单进程单会话**串行**，不做并行。对比焦点应是"并行能力"而非"有无会话"。其余信息流图（§四）与约束梳理（§二）均正确。

---

## 七、目标运行时模型：单连接并行执行（对接 ws.py 现有结构）

> **落地状态（2026-10-12）**：§7.1-7.3 的 P0-阻断改造已随 v0.4.0 落地。**2026-10-12 补做**：§7.5 `status` 帧（后端 streaming 起止广播 + 前端 `sessionRunning`/脉搏点）、跨窗口 `session_title` 广播（`_ws_connections` + `broadcast_ws_json`）、凭证（api_key/base_url）切换重建（`_cred_sig`）、删除 chat 清 `.claude/projects`（`delete_session_disk`）。**仍未落地**：§四 P0-P3 体系化项（内存池三级恢复、`cache_control` 断点、事件溯源、状态机/ZOMBIE）。

### 7.1 核心改造：从「单 agent 变量」到「agent 注册表」
把 per-connection 的局部变量升级为映射表（连接作用域，仍单连接，但支持 N 会话并存）：

```python
# ws.py ws_chat() 内，原：
#   agent: Agent | None = None
#   _streaming_sessions: set[str] = set()
#   _prompt_queues: dict[str, list] = {}
# 改为：
agents: dict[str, Agent] = {}              # session_id -> 常驻 Agent 实例
stream_tasks: dict[str, asyncio.Task] = {}  # session_id -> 后台 _run_stream 任务
_streaming_sessions: set[str] = set()      # 已存在，按 session_id 记录
_prompt_queues: dict[str, list] = {}       # 已存在，按 session_id 排队
```

### 7.2 消息路由与「切换不再销毁」
```python
async def ws_chat(websocket):
    ...
    while True:
        msg = await websocket.receive_json()
        if msg["type"] == "prompt":
            sid = msg["session_id"]
            # ① 确保该会话的 agent 存在（热挂 / 温 resume / 冷重建，见 §3.3）
            agent = await ensure_agent(sid)
            # ② 把 prompt 投入该会话自己的队列，触发/复用其流任务
            _prompt_queues.setdefault(sid, []).append(msg)
            if sid not in stream_tasks or stream_tasks[sid].done():
                stream_tasks[sid] = asyncio.create_task(_run_stream(sid))
            # ③ 切换视图 = 什么都不做：agent 不被销毁，前端自己切
```

**关键点**：`new_session_id != session_id` 这个"销毁旧 agent"分支**彻底删除**。会话切换变成纯前端行为；后端所有会话的 agent 与流任务都活着。

### 7.3 `_run_stream` 显式携带 session_id
```python
async def _run_stream(session_id: str):        # 不再 nonlocal 捕获
    agent = agents[session_id]
    queue = _prompt_queues.setdefault(session_id, [])
    try:
        while queue:
            prompt = queue.pop(0)
            _streaming_sessions.add(session_id)
            await websocket.send_json({"type":"streaming_start","session_id":session_id})
            async for ev in agent.stream(prompt["text"]):
                # 每帧都带 session_id，前端按它路由到对应 ChatView
                await websocket.send_json({**ev, "session_id": session_id})
            await websocket.send_json({"type":"done","session_id":session_id})
            _streaming_sessions.discard(session_id)
    except Exception:
        ...  # 仅本会话异常，标记 ZOMBIE（§3.7），不杀其他会话
```

### 7.4 资源与并发边界
- **N 个并行会话 = N 个 claude.exe 子进程**（各自独立，OS 级并行，天然安全）。默认池上限 4~8；超出按 LRU 淘汰**仅当会话空闲（IDLE）**时才停掉其 agent，运行中会话**永不被驱逐**（避免回到"杀进程"老路）。
- **不引入 Worktree**：仍是 §3.4 结论——轻量对话/编码助手用内存级 session 隔离即可；Worktree 仅留给"并行多分支开发"模式。
- **SDK 并行安全**：Claude Code SDK 的 `Agent` 各自起独立子进程，`agent.stream()` 跨实例并发无共享状态，可安全同时跑多会话。
- **单连接消息保序**：同一会话的 prompt 经其专属 `_prompt_queues[sid]` 串行消费，天然保序；跨会话互不影响。

### 7.5 与前端契约（最小改动集）
| 推送帧 | 是否需改 | 说明 |
|--------|----------|------|
| `streaming_start`/`done`/消息帧 | 后端须加 `session_id` 字段 | 前端已用 `streamingSessionId` 分流，补字段即可 |
| `status` 帧（切换/轮询时下发各会话 running/idle） | 新增 | 让切回后台会话时显示"仍在运行" |
| `switchSession`（前端） | 基本不动 | 已按 `streamingSessionId===sessionId` 判定 |
| 内存 `messagesBySession` | 不动 | 后台会话消息持续写入对应 session |

### 7.6 更新后的落地优先级（并入 §四 / §5.7）
在原 P0 之前插入**阻断级**项（否则并行场景根本不成立）：

| 优先级 | 改动 | 对应痛点 |
|--------|------|----------|
| **P0-阻断** | `agent` 单变量 → `agents` 字典；删除"切换即销毁"分支；`_run_stream` 显式带 `session_id`；所有推送帧加 `session_id` | #1/#2/#3（并行场景根因） |
| P0 | 自管 `session_id` + 仅存 SDK 持久 `session_id` | #9 |
| P0 | Token 计数按 `session_id` 隔离 | #22 |
| P0 | 三通道事务边界 + sdk_session_id 漂移修复 | （评审） |
| P1 | checksum + 陈旧 UUID 清理；model_spec 持久化 + set_model 守卫 | #11/#12 |
| P1 | cache_control 显式 `ttl:3600`；移除应用层 thread_id | （评审） |
| P2 | Agent 内存池 + 热/温/冷恢复；子代理 SDK 原生 Task；Stop 守卫 | #10 |
| P3 | 事件溯源 JSONL + 三通道冗余落盘 | 体系化 |

> 注：§3.4「每 session 一 Agent 一协程」现由 §7 给出代码级落地；原 §3.4 末尾"子代理 thread_id"已在 §5.4 判定移除，与 §7 一致（SDK 原生 Task 已隔离）。
