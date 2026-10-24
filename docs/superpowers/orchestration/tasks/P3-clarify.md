# P3 · 澄清交互族：交互式提问 0/5 修复 + busy 帧前端

## 0. 头部（越界即 FAIL）

| 项 | 值 |
|---|---|
| 包 ID | P3 |
| 波次 | W3（**必须等 P2 完成后开工** —— 同改 `ws.py`，单文件单写者） |
| 前置依赖 | P2 已交付（`_run_stream(session_id)` 显式传参、`_streaming_sessions` 命中分支已改 busy 帧） |
| **允许修改的文件白名单** | `your_agent/service/ws.py`、`desktop/src/components/InputArea.tsx` |
| **不得触碰** | 白名单外任何文件；`tests/**`；`models_router.py`（P5 负责）；不 `git commit`；不 kill 占用 8000 端口的进程；**不要**跑 `npm run build`（编排方统一构建） |
| Python 解释器 | **`.venv/Scripts/python.exe`** |

## 1. 背景（自包含）

**交互式澄清功能 100% 不可用。** 生产日志实测：`ASK_USER sent = 5`、`response = 0`、`timed out = 3`（三次**各恰 300 秒**）、`unexpected type = 0`。**5 次提问，0 次成功**。

三个根因并列，**缺一不可**：

**根因 1 · 双并发读者（先注册先得）**
`ws.py` 主循环用 `async for raw in websocket.iter_json():` **常驻**等待消息；与此同时，提问路径里另有一处 `await asyncio.wait_for(websocket.receive_json(), timeout=1.0)` 也在等**同一个** ASGI receive 队列。主循环先注册、常驻，几乎总是抢到消息。

**根因 2 · 主循环无 `else` 分支（静默丢弃）**
主循环体内只有 `prompt` 与 `stop` 两个分支，**没有 `else`、没有日志**。所以即便用户点了回答，那个 `ask_user_response` 帧也会被**静默丢弃** —— 日志里 `unexpected type = 0` 正说明这一点：连"未处理"都没被记录过。

**根因 3 · `ask_user` 帧不带 `session_id`**
后端发出提问时用的是 `websocket.send_json({...questions...})`，**帧里没有 `session_id`**。于是前端收到提问后无法判断它属于哪个会话 —— 多窗口/多会话时会串台，回包也无从定位。

**补充事实**：第 1 次提问（18:54:22）没有结局日志，是 9 分钟后发生了 `Backend started`（服务重启），等待协程随进程消失 —— 这一条**不是**本包要修的缺陷，仅说明"5 次失败"里有一次是重启所致，其余都是上述根因。

**本包还要补 P2 留下的前端一半（F-2 止血）。** P2 已把后端"新 prompt 打断旧流"改成发 `{"type":"busy","session_id":<sid>}` 帧。前端目前**不认识** `busy` 帧 → 会落到静默分支（正是根因 2 的同一病理）。本包负责让 UI 有明确反馈。

## 2. 范围

**`ws.py`**
- 2.1 **单一读者原则**：删掉提问路径里的第二个 `receive_json()` 等待者，改为从**主循环投递的队列**取回答：
  - 为会话维护一个 `asyncio.Queue`（如 `_ask_queues: dict[str, asyncio.Queue]`）
  - 主循环新增 `ask_user_response` 分支：`_ask_queues[sid].put_nowait(msg)`
  - 提问方 `await asyncio.wait_for(queue.get(), timeout=...)`
- 2.2 **主循环加 `else` 兜底**：`else: logger.warning("Unhandled WS frame type=%s", raw.get("type"))` —— 这一行是**未来同类 bug 的探测器**，必须加
- 2.3 **`ask_user` 帧补 `session_id`**（帧协议变更）
- 2.4 等待被唤醒时（会话结束/连接断开/超时）要**唤醒等待者**，不能让它干挂到超时。在相关 `finally` 里向队列投一个哨兵值（如 `None`）

**`desktop/src/components/InputArea.tsx`**
- 2.5 `ask_user` 分支：补 **`session_id` 会话门控** —— 帧里的 `session_id` 与当前活跃会话不一致时不弹窗（消除跨窗串台）
- 2.6 `handleAskUserAnswer`：回包带 `session_id`
- 2.7 新增 **`busy` 帧分支**（P2 已发此帧）：给出明确 UI 反馈（如提示"当前正在生成，请稍候或点停止"），**不要**让它落进静默分支

### 2.8 · 追加项：`error` 之后仍补发 `done` 帧（编排方在开工前追加，来自 P1 独立验证方的新发现）

**来源**：`reports/P1-security.verify.md` §6 第 2 条 —— 独立验证方实测发现，流在发出 `error` 帧之后，`ws.py` 的 `finally`（约 916–924 行）**仍会补发一个 `done` 帧**。同一个回合因此出现**两个终态帧**，客户端可能把"失败的回合"读成"正常结束"（例如据此清掉错误提示、保存半截内容）。P1 的白名单不含 `ws.py`，故该发现转交本包。

**范围**：`ws.py` —— 保证**一个回合只有一个终态帧**。二选一：
- (a) `error` 已发出时**不再**补发 `done`；或
- (b) 保留 `done` 但**显式携带结局**（如 `{"type":"done","ok":false}`），使客户端无法误读。
选哪个由你判断，但必须在报告里写明**选择理由**。**前端 `InputArea.tsx` 若已按 (b) 消费该字段，需一并改**（本文件也在你的白名单内）。

**注意**：这是**追加**的验收项，不是让你顺手重构 —— 改动面只限"终态帧的唯一性"，不要顺带调整其它帧的语义。

## 3. 验收标准（**开发者无权修改本节**）

| # | 命令 / 操作 | 期望（唯一值） |
|---|---|---|
| A1 | `.venv/Scripts/python.exe -c "import your_agent.service.ws; print('ok')"` | `ok` |
| A2 | 静态检查 `ws.py`：**socket 读取点总数**（`receive_json` 与 `iter_json` 一并计入，因为二者都是从同一个 ASGI receive 队列取帧） | **只允许主循环的 `iter_json` 一处** ⇒ `receive_json` 出现 **0 次**；提问路径不得再有 `receive_json`/`iter_json` 直读 |
| A3 | 静态检查 `ws.py` 主循环 | 存在 `else` 分支且**有日志** |
| A4 | 静态检查 `ask_user` 帧的构造 | 含 `session_id` 字段 |
| A5 | 端到端：对一个必触发澄清的 prompt（如"在 A/B 方案里帮我选一个"）→ 弹窗 → 选择 → 流继续 | 日志出现 `response`（不再是 `timed out`）；前端流继续输出 |
| A6 | 端到端：并发场景 —— 两个窗口各触发一次提问 | 各自答案落到各自会话（无串台） |
| A7 | 端到端：流式期间再发一条 prompt | UI 出现**明确提示**（busy 反馈），**不**静默 |
| A8 | `.venv/Scripts/python.exe -m pytest tests/ -q --tb=no` | 失败数 **≤ 16**（基线 168 passed / 16 failed / 1 skipped；**不得变多**） |
| A9 | 前端类型检查：`npx tsc --noEmit`（在 `desktop/` 下） | 无**新增**错误 |
| A10 | 端到端（或桩测）：构造一次**回合内报错**（如让 agent 抛 `AgentError`）→ 记录客户端收到的**完整帧序列** | `error` 之后**不再出现** `done`（或 `done` 显式带 `ok:false`）。把实际帧序列原文贴进报告 |
| A11 | 回归哨兵：一次**正常**回合 | 仍**必须**收到 `done`（不得因为 2.8 的收紧而把正常结束也吞掉） |

A2/A3/A4 是**代码级可自证的**，请务必自跑并在报告中贴出你读到的实际代码文本。
A10 与 A11 是**一对反向哨兵**：只满足 A10（简单删掉 `done`）会破坏 A11；只满足 A11 则 A10 不成立。两者必须同时绿。

## 4. 已知风险（必须防）

1. **改读者模型动了 `ws.py` 的核心路径** → 必须回归下列帧类型全部仍工作：`prompt`、`stop`、`done`、`token_usage`、`session_title`、`status`、`error`。
2. 队列化后若主循环异常退出，等待者会干挂到超时 → 2.4 的哨兵是必需的，不是可选。
3. **帧协议变更（2.3/2.6）前后端必须同时改** —— 只改一侧会出现"前端发的回答没有 session_id、后端按 sid 取队列取不到"的新故障。本包**两文件都在白名单内**，请一并改完。
4. 旧前端（若存在缓存产物）会发不带 `session_id` 的 `ask_user_response` → 后端应**容错**：无 sid 时回一条 error 帧或退化为当前活跃会话，**不要**抛异常。
5. 前端改动**只有 `npm run build` 后才生效**（Tauri 加载嵌入产物）；本包**不跑 build**，由编排方统一构建。
6. **端口纪律（本包 A5/A6/A7 需要起服务）**：8000 端口上**可能仍有前一个验证方留下的 uvicorn 实例在监听** —— **绝不要 kill 它**（那会毁掉他人的验证证据）。请用**你自己的空闲端口**（如 8160）。若你评估后认为必须用 8000，**先报 BLOCKED**，不要自行处置。
7. **并发写者**：本包与你**同时**还有一个 P8 在跑，它只改 `models_router.py`（与你的白名单零重叠）。**不要**去动 `models_router.py`，也不要因为它也在跑就调整自己的计划。
8. **A5/A6/A7 在"真服务"上怎么做（重要，开发者也需知）**：`your_agent/service/app.py:88` 把 `db_path` **写死**为 `<工程根>/.your_agent/sessions.db`，**没有环境变量可覆盖** ⇒ 直接起真服务会**写用户的真实库**，违反"绝不处置用户数据"。故：
   - **开发者**：可以只做桩测（协议层）并如实标注"真端到端未自验，需验证方执行" —— **不得**为凑 A5/A6/A7 去写用户库。
   - **验证方**：请用**仓库外**（系统临时目录）的启动器脚本，import `your_agent.service.app` 后把模块级 `_session_manager` 指向**临时库副本**，再起 uvicorn —— 这样既跑真 ASGI 栈与真 ws 路径，又不碰用户数据。该启动器**只能放在系统临时目录**，**不得**写入仓库、**不得**计入被测代码。
   - **口径更正说明（诚实记账）**：A2 原措辞为"`receive_json` 的调用点数量 = 只允许主循环那一处"，但主循环实际用的是 `iter_json`，收编第二个读者后 `receive_json` 为 **0 次** —— 字面口径与实现意图不符。现按**意图**（"全局只有一个 socket 读者"）改写为计入 `iter_json` 的口径。**这是措辞修正、不是放宽标准**：改写后反而更严（`receive_json` 必须为 0）。

## 5. 硬性工作纪律（逐条遵守）

1. **以 Read 工具实读的文件内容为准，禁止凭记忆改代码。** 报告中的行号必须附你实际读到的该行代码文本。
2. 动手前 `git log --oneline -1` 与 `git diff --stat` 确认在 `remediation/2026-10-25` 基线上，且 P2 的改动**已在工作区**（`_run_stream` 已带参数、busy 帧已发）。若 P2 改动不在，**停下来报 BLOCKED**。
3. **不许偷懒**：验收标准逐条尽力自跑；跑不了的（需服务的 A5/A6/A7）**如实写"未自验，需验证方执行"**，不编造输出。
4. **不许幻觉**：报告中的命令回显必须是**真实执行过的原文**。禁止"我确认已修复""预计正常"。
5. **不许谄媚**：做不到就如实报告理由，**不要改验收标准**（你无权修改），也不要绕开它。
6. **不许扩大改动面**：宁可 BLOCKED，也不动白名单外文件。认为必须扩展时，报告中标 `NEEDS-WHITELIST-EXPANSION` 并停下。
7. **不许顺手重构**（YAGNI）。

## 6. 交付物

1. 代码改动（`git diff` 可见，**不要 commit**）
2. 自检报告 → `docs/superpowers/orchestration/reports/P3-clarify.dev.md`，必含四节：
   - **改了什么**（文件:函数 + 手段；帧协议变更要单独列出**前后两端的对应改动**）
   - **自检命令与原始回显**（未加工原文）
   - **未做 / 偏离**（**必须存在**，没有就写"无"）
   - **遗留不确定项**（含"旧前端兼容"的处理结论）