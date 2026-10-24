# P5 · 停止语义族：`__all__` 只停一个流 + clear 竞态 + 双通道目标不一致

## 0. 头部（越界即 FAIL）

| 项 | 值 |
|---|---|
| 包 ID | P5 |
| 波次 | W3（**前置已全部就绪，本包现在开工** —— 同改 `ws.py`，单文件单写者） |
| 前置依赖 | P2 已 PASS（`156cc20`）、P3 已 PASS（`f987496`）、P8 已 PASS（`2c2b107`） |
| **允许修改的文件白名单** | `your_agent/service/models_router.py`（P8 已提交 `2c2b107`，**该文件的写权现移交本包**）、`your_agent/service/ws.py`、`desktop/src/components/InputArea.tsx` |
| **不得触碰** | 白名单外任何文件；`tests/**`；不 `git commit`；不 kill 占用 8000 端口的进程；**不要**跑 `npm run build` |
| Python 解释器 | **`.venv/Scripts/python.exe`** |

## 1. 背景（自包含）

**S-3 · 全局停止只停一个流，且不 kill 任何进程**
- `is_stop_requested(session_id)` 的第一行是 `if _stop_flags.pop("__all__", False): return True` —— **消费式** pop：多会话并行时，**第一个轮询到的流独吞**"全局停止"标志，其余会话继续跑。
- `request_stop("__all__")` 先执行 `_active_agents.pop("__all__", None)` → 全局表里没有 `"__all__"` 这个键 → 取到 `None` → **不 kill 任何 agent**。"全部停止"从来没能真正停掉正在阻塞的 SDK 调用。

**S-4 · `clear_stop_flag` 会误清全局标志（与 S-3 是同一族）**
`clear_stop_flag(session_id)` **同时** `_stop_flags.pop("__all__", None)`。于是**任何**一个会话开新 prompt 都会把广播停止标志清掉 → 用户点了"全部停止"，恰有另一会话开了新 prompt → **其余会话的停止被吞**。

**S-6 · 双通道 stop 目标可能不一致**
前端 `handleStop` **同时**发两条：
1. WS 帧 `{type:'stop'}` —— 后端语义是"停**本连接最后活跃**的会话"（隐式目标）
2. `POST /stop` 带 `session_id = streamingSessionId || activeSessionId`（显式目标）

两条通道**各自解析目标**，多会话并行时可指向**不同会话** → 用户点一次停止，可能停错会话，或停两个。
（`POST /stop` 还有跨连接越权问题，已在 P2 处理了 `_active_agents` 的 pop 语义；本包负责**收敛为单通道**。）

## 2. 范围

**`models_router.py`**
> **注意（P8 已改过本文件）**：P8 刚在本文件里新增了 `_is_preview_denied()` 纯函数与三组规则常量（`/preview` 敏感路径 deny-list，共 +120 行），已提交为 `2c2b107`。**本包只动 §2.1–2.4 那四个停止语义函数，绝不要碰 P8 新增的任何代码**（它们是刚通过独立验证的产物）。你的 `git diff` 里**不应出现** `_is_preview_denied` 相关行。

- 2.1 `is_stop_requested`：`__all__` 改为**非消费式读**（`_stop_flags.get("__all__", False)`），本会话仍用 pop
- 2.2 `request_stop("__all__")`：**遍历** `_active_agents` 全部 kill，而不是查 `"__all__"` 键
- 2.3 `clear_stop_flag`：**只清自己的 sid**，不再动 `"__all__"`
- 2.4 `__all__` 标志的**清理时机**必须显式定义（由谁清、何时清），写进注释 —— 这是 2.1/2.3 联动的关键，否则会退化成"下一个 prompt 一起步就被判为停止"（`clear_stop_flag` 的 docstring 描述过这个病症）

**`ws.py`**
- 2.5 stop 帧**必须带 `session_id`**；隐式目标（"最后活跃会话"）**删除**
- 2.6 帧缺 `session_id` 时**容错**：回一条 `error` 帧说明，**不要**静默、也不要抛异常（旧前端兼容）

**`desktop/src/components/InputArea.tsx`**
- 2.7 `handleStop` **只走一条通道**（建议 WS，带 `session_id`），删除重复的 `POST /stop` 调用

## 3. 验收标准（**开发者无权修改本节**）

| # | 命令 / 操作 | 期望（唯一值） |
|---|---|---|
| A1 | `.venv/Scripts/python.exe -c "import your_agent.service.ws, your_agent.service.models_router; print('ok')"` | `ok` |
| A2 | 构造：`_stop_flags['__all__']=True`，连续调用 `is_stop_requested('s1')` 与 `is_stop_requested('s2')` | **两次都返回 True**（证明非消费式） |
| A3 | 构造：`_active_agents` 放 2 个假 agent，调用 `request_stop('__all__')` | 两个都被尝试 kill（日志出现 2 条 kill 相关记录，或返回值体现） |
| A4 | 构造：`clear_stop_flag('s1')` 后检查 `_stop_flags` | `'__all__'` **仍在**（未被误清） |
| A5 | 静态检查 `ws.py` 的 stop 分支 | **要求** `session_id`，不再有"最后活跃会话"隐式目标 |
| A6 | 端到端：两个会话同时跑 → 点"全部停止" | **两个都停**（日志 2 条 `subprocess killed`） |
| A7 | 端到端：停止后再发新 prompt | 能正常开始（回归哨兵：不得出现 stale flag 导致"第 2 条没反应"） |
| A8 | 端到端：两个会话并行，点其中一个的停止 | **只有它停**，另一个不受影响 |
| A9 | 静态检查 `InputArea.tsx` 的 `handleStop` | 只有**一条**发送语句（WS 或 REST 二选一，不双发） |
| A10 | `.venv/Scripts/python.exe -m pytest tests/ -q --tb=no` | 失败数 **≤ 16**（**不得变多**）。判据**只看 failed 数**。**pytest 只允许跑一次**，且必须在报告中贴出跑前/跑后的**用户真实库只读指纹**（`size` + `sha256`）自证写了多少 —— 理由见 §4-5（本套件**非密封**）。passed 基线已由 168 漂移到 ~193（他方新增 `tests/test_session_runtime.py`），`reports/pytest-baseline-failures.txt` 现列 17 条而实测 16（其中 1 条已被他方修好）—— 见 §4-6。 |
| A11 | **跨包回归哨兵（P3 → P5）**：静态检查 `ws.py` 的 **socket 读取点总数**（`receive_json` 与 `iter_json` **一并计入** —— 二者都从同一个 ASGI receive 队列取帧）—— 仍**只允许主循环的 `iter_json` 一处** ⇒ `receive_json` 出现 **0 次**；主循环的 `ask_user_response` 分支**仍存在且仍向队列投递**；主循环 `else` 兜底**仍存在且有日志** | 三项**全部成立**（P3 的单一读者模型未被本包破坏） |

> **A11 措辞说明（重要，勿按旧措辞自评）**：本行原措辞为"`receive_json` 调用点**仍只有主循环那一处**"，与 P3 的 A2 同源。该措辞**在正确实现下恒假** —— P3 修复后主循环用的是 `iter_json`，`receive_json` 为 **0 次**，故"`receive_json` 有一处"永远看不到。现按**实现意图**（"全局只有一个 socket 读者"）改写，**改写后比原措辞更严**：原措辞只约束 `receive_json` 的数量、不约束 `iter_json`，于是"在别处再开一个 `iter_json` 读者"可通过原字面却违反意图；改写把它堵住了。此改写已由 P3 独立验证方评审（`reports/P3-clarify.verify.md` §7），结论为**措辞修正、非事后放宽**。请按**本节的新措辞**自评并贴出你实读的代码原文。
| A12 | **跨包回归哨兵（行为）**：一次 `ask_user` 提问 → 回答 → 流继续（若无法构造，如实写"未自验，需验证方执行"） | 日志出现 `response` 而非 `timed out`（P3 的澄清链路在 P5 改动后仍通） |

**为什么需要 A11/A12**：P3 重构了 `ws.py` 的读者模型（把提问路径的第二个 `receive_json()` 等待者换成"主循环投递队列"），而本包要在**同一个主循环**里改 stop 分支。**你很可能在同一段控制流上动手** —— 若无此哨兵，本包可能把 P3 刚修好的澄清功能悄悄改回原状（`ask_user_response` 帧重新落进静默分支），而两条验收会各自"通过"。这是本次整改中**唯一一处两包深度耦合同一段代码**的地方，务必自跑并贴出实际代码文本。

## 4. 已知风险（必须防）

1. **S-3 与 S-4 必须同 PR 修** —— 只改 `is_stop_requested` 为非消费式读而不定义清理时机，会让 `__all__` 永久驻留，**下一个 prompt 一起步就被判为停止**（直接破坏主流程）。
2. `request_stop("__all__")` 遍历 kill 时注意**不要**在迭代中修改字典（用 `list(...)`）。
3. 2.5 删掉隐式目标会影响任何依赖它的调用方 —— 检索确认后再删。
4. 2.6 的容错分支必须**有日志**，别再制造一个静默路径。
5. **本套件非密封（P8 验证方受控实测，编排方确认）**：`tests/test_service.py:10-15` 用 `with TestClient(app) as c:` 触发 app lifespan，而 `your_agent/service/app.py:88` 把 `db_path` **写死**为 `<工程根>/.your_agent/sessions.db`、**无环境变量可覆盖** ⇒ **跑一次 pytest 就在追加用户的真实数据库**。实测：单跑 `tests/test_service.py` 使 (159 sessions/2476 msg) → (161/2479)。这是**编排方任务包的设计缺陷**（强制 "跑 pytest 看失败数" 这条命令本身带副作用），已如实记入最终报告，本轮**不改代码**（修复需动 `app.py` + `tests/**`，超出范围）。因此本包：**pytest 只跑一次**，并在报告中贴出跑前/跑后的真实库 `size`+`sha256`（只读）自证。
6. **基线与实测数不一致（P3 验证方发现）**：`reports/pytest-baseline-failures.txt` 列 **17** 条，而任务书口径为 **16 failed**；当前实测恰为 16（`test_websocket_prompt_new_session` 已被他方包修好）。**判据以 failed ≤ 16 为准**，不要按 17 判。
7. **工作区存在他方写者（已查明，勿处置）**：`your_agent/service/session_runtime.py` 与 `tests/test_session_runtime.py`（mtime 04:56）**不属于本整改的任何包**，来自另一个知情写者（其 docstring 明言"standalone prototype, not wired into ws.py yet — the remediation branch is still moving that file"），刻意避开了本包的白名单。编排方已验证：**除它自带的测试外无任何引用**，`your_agent/service/__init__.py` 为空，sidecar spec 用的是**显式 hiddenimports 列表**（不含它）⇒ **不会被计入交付产物**。**你不得读取、修改、删除这两个文件，也不得 import 它**；若你的 A2/A3 构造需要假 agent，请用你自己的最小桩对象。

## 5. 硬性工作纪律（逐条遵守）

1. **以 Read 工具实读的文件内容为准，禁止凭记忆改代码。** 行号必须附实际代码文本。
2. 动手前 `git log --oneline -1` + `git diff --stat` 确认：分支 `remediation/2026-10-25`、**HEAD = `f987496`**（P1/P4/P2/P7/P8/P3 均已提交），工作区**应只剩你将要改的三个白名单文件**未提交。若白名单文件里出现**不是你改的**改动，停下报 **BLOCKED**；**禁止**用 `git checkout`/`git stash`/`git show >` 覆盖任何既有提交或他方改动。
3. **不许偷懒**：验收标准逐条尽力自跑；跑不了的（需服务的 A6/A7/A8）如实写"未自验，需验证方执行"。
4. **不许幻觉**：回显必须是真实执行的原文。禁止"我确认已修复"。
5. **不许谄媚**：做不到就如实报告理由，**不要改验收标准**。
6. **不许扩大改动面**：宁可 BLOCKED，也不动白名单外文件；必须扩展时标 `NEEDS-WHITELIST-EXPANSION` 并停下。
7. **不许顺手重构**（YAGNI）。

## 6. 交付物

1. 代码改动（`git diff` 可见，**不要 commit**）
2. 自检报告 → `docs/superpowers/orchestration/reports/P5-stop.dev.md`，必含四节：**改了什么** / **自检命令与原始回显** / **未做·偏离**（必须存在）/ **遗留不确定项**（含 2.4 的清理时机结论）