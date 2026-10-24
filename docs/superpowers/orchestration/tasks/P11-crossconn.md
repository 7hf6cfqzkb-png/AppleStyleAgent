# P11 · 跨连接 agent 误杀回归（升级 #31）· 任务包

> **本文件由编排方（需求方）在实现之前写死。开发者无权修改任何一条验收标准。**
> 若某条标准与实现冲突，**停下并上报 `NEEDS-CRITERION-REVIEW`**，不得自行改写。
> 唯一真源：`00-plan.md` + `state.json`（**不要依赖对话历史**）。

## 0. 角色与前置

- **包 ID**：P11（**本轮新增包**，起因见 `00-plan.md` 升级 #31）
- **白名单（唯一允许修改的文件）**：`your_agent/service/ws.py`
  - 越界修改须先报 `NEEDS-WHITELIST-EXPANSION` 并**立刻停下等待裁决**。
- **前置身分**：你是**开发**角色。你**不得**修改验收标准，**不得**修改其它任何文件，**不得**执行安装包或 `build_all.py`。
- **前置事实（编排方已实读取证，但你要自己复读确认）**：
  1. `ws.py:326` 有 `agents: dict[str, Agent] = {}`（注释 `# session_id → agent (parallel sessions)`）—— 它是 **WS 端点函数内的局部字典 ⇒ 每连接一份**。
  2. teardown 区域（`finally:` 块，约 1100–1129 行）依次做：遍历 `agents.items()` 逐个 `await _agent.__aexit__(None, None, None)` → `agents.clear()` → `agent_models.clear()` → `agent_creds.clear()` → **`clear_active_agent()`**。
  3. `models_router.py:75` `set_active_agent(session_id, agent)`：`agent is None` 时执行 `_active_agents.pop(session_id, None)`；**该函数是双参签名**。
  4. `models_router.py:230` `clear_active_agent()` 的 docstring 自述：`Kill and clear all active agents on app shutdown.` —— 它遍历**进程全局** `_active_agents` 的全部 value 调 `kill_agent_subprocess` 再整表清空。`app.py` 的关机路径依赖它。

## 1. 缺陷（升级 #31，**本次整改自己引入**）

`git log -L 1120,1129:your_agent/service/ws.py` 显示：P2 的提交 `156cc20` 把 teardown 末行的 `set_active_agent(None)` 换成了 **`clear_active_agent()`**，diff 为：

```
-            set_active_agent(None)
+            # F-3: the previous single-argument call to the active-agent
+            # setter bound None to session_id and left the required agent
+            # positional unfilled → TypeError on every disconnect (prod log
+            # x21), so the process-global _active_agents table only ever grew.
+            # On a connection teardown we want exactly this function's
+            # semantics: kill every agent and empty the table.
+            clear_active_agent()
```

**它治好了 F-3 的真症状，但把作用域放大了**：teardown 是**每连接**的，而 `clear_active_agent()` 是**进程级、面向关机**的。

**用户可见后果**：AgentGrap 支持多客户端并存（Tauri 桌面端 + VSCode 扩展；v0.4.0 的头号功能就是并行/多窗口）。**关掉其中任意一个窗口 ⇒ 它的 WS 断开 ⇒ 另一个窗口里正在输出的回合被直接 kill 掉**（`kill_agent_subprocess` 杀 claude.exe 子进程）。

依据先例（`00-plan.md` 升级 #10 的裁定）：**本次整改不允许让目标场景比改前更糟**。

**注意 F-3 的原始意图必须保住**：改前那行 `set_active_agent(None)` 之所以是 TypeError，是因为该函数签名早已改成双参（`session_id` + `agent`）。**正确修法不是"清空整表"，而是"按本连接的 session_id 逐条摘除"** —— 这既消除 TypeError、又消除全局表只增不减的泄漏，且**不触碰其它连接**。

## 2. 修法（实现约束）

1. **不得再调用 `clear_active_agent()`**：teardown 区域内该调用的出现次数必须为 **0**。
2. `clear_active_agent` 的**定义**（`models_router.py`）与 `app.py` 的**关机调用**都不在你的白名单内 —— **不许动**。
3. 改为：对本连接用过的**每一个 `session_id`** 调用 **`set_active_agent(_sid, None)`**（双参，第二个显式传 `None`）。
   - 本连接的 session_id 集合以本连接自己的 per-connection 字典为准（`agents` 的键，并**一并考虑** `agent_models` / `agent_creds` 的键 —— 若某会话的 agent 已先被 settle 掉、只剩后两者，仍需摘除其 `_active_agents` 项以免残留）。
   - 顺序：**先**采集 session_id 列表，**再** clear 那些字典（不要边 clear 边遍历）。
4. **不得**把 `agents` 提升为模块级/全局（`ws.py:326` 的每连接语义必须保持）。
5. 保留原 teardown 的**异常吞没语义**：`await _agent.__aexit__(...)` 的 `try/except Exception: pass` 与 `finally` 位置不得改动，**新代码不得让异常逃出 teardown**（一个连接的清理失败不能影响其它连接）。
6. **最小改动**：除上述外，`ws.py` 相邻区域不得顺手重构（本包只修作用域，不做美化）。
7. **已知限制（如实披露，不必修）**：若两个连接**恰好使用同一个 `session_id`**，A 断开时仍会摘除该 id 的 `_active_agents` 项 —— 这属产品语义未定义区（`S-1` 跨窗口并发守卫，本轮不做）。**不要**为此引入新机制。

## 3. 验收标准（**实现前写死**；每条都必须能证伪）

> 纪律：**凡修复前后取值相同的判据一律无效**（见 `00-plan.md` 升级 #15）。A4/A5 构成一对 A/B，必须成对给出。

| ID | 判据 | 通过条件 |
|---|---|---|
| **A1** | 语法与导入 | `ws.py` 可 `py_compile`；模块可被 import（用 `.venv/Scripts/python.exe`） |
| **A2** | teardown 不再调用进程级清空 | 程序化计数：teardown 区域（`finally:` 块内）`clear_active_agent(` 出现 **0** 次；全文件 `clear_active_agent` 仅为 **import 语句**（若 import 变为未使用则**一并删除该 import**，并说明） |
| **A3** | 逐条摘除 | 程序化计数：teardown 区域内 `set_active_agent(` 存在，且其首个实参来自**本连接的 session_id 列表**、第二个实参为 `None`（附实读原文，行号与文本一致） |
| **A4** | **反向哨兵（行为 · 真服务）**：连接 A 与连接 B 各在一个**不同 session_id** 上保持 streaming；断开 A | A 的 agent 被 settle/kill；**B 的 agent 必须存活**，且断开前后 **B 仍在继续收到该会话的流帧**（以 B 的 websocket 实际收到帧为证） |
| **A5** | **A4 的前置负控制（判别力自证）**：用 `git show HEAD:your_agent/service/ws.py` 的**修复前**版本跑**同一个 A4 场景** | B 的 agent **必须被 kill**（`clear_active_agent` 命中）⇒ 证明 A4 **非恒真**。**若 A5 不红，A4 无效**，必须如实标注 |
| **A6** | **F-3 回归哨兵**：断开后 `_active_agents` 中不得残留本连接的 session_id | 断开后 `set(_active_agents) ∩ {本连接用过的 session_id}` == 空集；并做**多轮** connect→prompt→disconnect（≥3 轮，不同 session_id），断言 `len(_active_agents)` **不单调增长**（即泄漏已治好） |
| **A7** | 单连接内多会话并行**不受影响**（P5 语义回归哨兵） | 同一连接内两会话并行，其中一个 `request_stop` / 正常结束 ⇒ 另一个**继续跑**（不得被连带 kill） |
| **A8** | 跨包回归（pytest） | `pytest tests/` **只跑一次**，`failed ≤ 16` 且**无新增失败**（基线见 `reports/pytest-baseline-failures.txt`）。跑前/跑后必须贴真实库**只读**指纹（`size` + `sha256` + `mode=ro` 行数）并说明增量 |
| **A9** | 异常安全 | 构造 `__aexit__` 抛异常的假 agent，断言 teardown **仍完成**其余 session_id 的摘除、且异常不外泄（附实测回显） |
| **A10** | 静态：作用域未被放大 | `agents` 仍是 `ws.py` 内的**局部**字典（`ws.py:326` 附近），未被提升为模块级；程序化断言 + 实读原文 |

## 4. 纪律与硬禁区（违反即本包作废）

1. **只改 `your_agent/service/ws.py`**。不得改 `models_router.py` / `app.py` / `InputArea.tsx` / 任何前端 / 任何 `tests/**`。
2. **绝不**读取、修改、删除、import `your_agent/service/session_runtime.py` 与 `tests/test_session_runtime.py`（他方未跟踪文件，不属本整改）。**注意**：跑 `pytest tests/` 时收集阶段**必然会 import 后者** —— 这是命令与该禁令的结构性冲突，**照跑、但不对该文件做任何定向操作**，并如实说明。
3. **绝不处置用户数据**：不得删除/修改任何既有会话或消息。**A4/A5/A6/A7 的行为测试必须在系统临时目录里用临时库跑**（import 后把 `app.SessionManager` 指向临时库副本、`ensure_persistent_state`/`configure_logging` 改指临时目录），**不得**在真实 `127.0.0.1:8000` 上就地做。
4. **绝不**运行安装包（`AgentGrap-Setup*.exe`）；**绝不**执行 `build_all.py`（含 `--help`：它**没有 argparse**，未知参数会被静默忽略并**开始全量构建**）；**绝不**跑 `npm run build`。
5. **绝不 kill 任何不是你启动的进程**；你自己起的 uvicorn 用完按 PID 清干净（记录 PID 与端口）。
6. **绝不**把任何凭证字面量写进任何文件。**绝不**打印 `.claude/settings.json` / `.env` / `.your_agent/sessions.db` 的正文。`.env` 与 `settings.json` 只允许以「键名 + 值长」形式描述。
7. `curl` 打路径穿越必须带 `--path-as-is`。
8. **不得** `git add` / `git commit` / `git checkout` / `git stash` / `git restore`。只有你**实读**工作区文件，提交由编排方做。

## 5. 证据要求（**开发者自述不等同证据**）

- 所有静态判据：贴**命令 + 原始回显**，行号必须与**实读原文**一致（不得凭记忆写行号）。
- 所有行为判据：必须给出**真 ASGI / 真 WebSocket / 真 `ws.py`** 的实跑回显（可用假 agent 替代真实 `claude.exe`，但**必须列明每一处桩面**及其原因）。
- **A5 是判别力证明的硬要求**：没有 A5 的红色回显，A4 只能标注为"未证判别力"。
- 如实写明：**哪些没验**、**哪些用了桩**、**副作用量化**（含 pytest 对真实库的写入增量）。

## 6. 输出

报告写入 `docs/superpowers/orchestration/reports/P11-crossconn.dev.md`，**首个二级标题必须是状态**：

```
## 状态：DONE      （或 BLOCKED / NEEDS-WHITELIST-EXPANSION / NEEDS-CRITERION-REVIEW）
```

报告结构：§1 逐条判定表（ID / 判定 / 证据位置）→ §2 改动 diff（原文）→ §3 逐条证据（原始回显）→ §4 判别力（A5 负控制）→ §5 桩面与未覆盖（本节必须存在）→ §6 副作用量化（用户库指纹前后）→ §7 交回给验证方的指纹（`ws.py` 的 size + sha256）。

## 7. 给下游验证方的交接（编排方填写，开发者不要改）

- 验证方将**独立重启服务、独立复跑 A1–A10**、并对 A4/A6/A9 做**自己的**变异或 A/B（不采信本报告）。
- 验证方**必须**复核 A5 的负控制是否真的取自修复前代码（`git show HEAD:...`），不得只在内存里"想象"旧逻辑。
- 验证方判 PASS 后，编排方**逐字节复算 `ws.py` 指纹**再提交；随后**重跑 T10 全量构建**并对新产物重验 A1–A15。