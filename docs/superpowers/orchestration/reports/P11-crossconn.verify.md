# P11 · 跨连接误杀回归 —— 独立验证报告

## 状态：PASS

> 角色：**独立验证方**（与开发者不同智能体、不同会话、不共享上下文）。**默认立场 = FAIL**，本报告是"主动证伪且每条证伪尝试都失败"后的 PASS。
> 唯一被测文件：`your_agent/service/ws.py`。开发者报告 `reports/P11-crossconn.dev.md` **仅作参考，未采信其任何行号、数字或结论**（§4 逐条对照）。
> 行为准则：`tasks/P11-crossconn-verify.md`（V1–V9，含编排方中途的 V5 加码）+ `tasks/P11-crossconn.md` §3（A1–A10）。**判据一字未改**；§0 按章程保持实测前原样、事后未回改。
> 责任归属：升级 #31 由编排方 P2 任务包 `tasks/P2-ws-core.md:50` 写死的指示引入，**不是开发者的错、也不是上一轮验证方的错**。本报告判的是**这一版修复是否成立**，不追责。
> 本轮 nonce：`AG-NONCE-1792881799-915`、`AG-NONCE-1792882022-51`、`AG-NONCE-1792882038-1589`、`AG-NONCE-1792882063-1346`、`AG-NONCE-1792882105-1852`、`AG-NONCE-1792882152-2004`、`AG-NONCE-1792882161-362`（均在本报告的原始回显块内）。
> 所有临时脚本位于 `C:/Users/user001/AppData/Local/Temp/p11v/`（系统临时目录），**未进入仓库**。

---

## §0 预注册：我最担心的三个失败模式 + 证伪计划

> 本节在**任何行为实测之前**写下，之后不得删改。

### 失败模式 1：桩 agent 未真正进入 `_active_agents` ⇒ "B 还活着"与全局表无关 ⇒ A4 恒真、零判别力

**担心什么**：我的假 agent 若绕过 `ws.py:914 set_active_agent(new_session_id, current_agent)` 这条真实注册路径（例如我自己 `_active_agents[sid] = fake`），那么"断开 A 后 B 仍存活"就只证明了"我没去杀 B"，与 `_active_agents` 无关。更隐蔽的版本：即使注册了，"被 kill"在桩上不可观测（`kill_agent_subprocess` 走 `_client._transport._process` 这串 getattr，桩若不摆出这个形状，`kill_agent_subprocess` 会 **静默返回 False**，杀与不杀在观测量上没差别）。

**打算如何证伪**：
1. 只允许 `ws.py` 自己注册；我的断言在断开前先证明 `set(_active_agents) == {'sessA','sessB'}`，**且** `_active_agents[sid]` 与我记下的那个 fake 实例 **is** 同一对象。
2. 假 agent 摆出 `_client._transport._process` 形状（`returncode` / `kill()` / `poll()`），使 `kill_agent_subprocess` 走**它自己的真实分支**并打它自己的 `logger.info("subprocess killed")`；被杀 = 我的 `FakeProc.returncode` 由 `None` 变非 None = 可观测的布尔量。
3. "B 仍在收帧"的**结束条件绑在 `process.returncode` 上** —— 即"被误杀"必然表现为"B 的流停止"。若我观察到 B 被杀而 B 仍在收帧，说明观测量自相矛盾，我会判自己的桩面失真。

### 失败模式 2：断开事件根本没触发 teardown ⇒ 负控制不红、正控制也不红（双绿假象）

**担心什么**：A 的 socket 关闭后，若 `finally` 根本没跑（例如我的 `close()` 没让 ASGI 收到 disconnect、或异常路径提前 return），那么修复后的版本与修复前的版本都会给出"B 存活"，A4 与 A5 **双双变绿**，我却把 A5 误读成"负控制不红 ⇒ FAIL"或"两边都绿 ⇒ 无事"。反向的坑同样致命：若我误把 teardown 未执行读成"修复生效"。

**打算如何证伪**：
1. 用**独立的探针**证明 teardown 确实跑了：捕获日志里 `ws.py:1124` 的 `agent destroy session=%s reason=ws_disconnect`（这是被测文件自己的日志，非我的桩打的），并要求**每次断开都能看到它**。
2. 正/负控制**必须成对**：修复前版本必须在**同一场景、同一台架**下变红（B 被杀、`_active_agents` 被整表清空）。若修复前也不红 ⇒ 我判本包 FAIL（V2），并把"负控制不红"作为结论而非借口。
3. 断开前后各留一次 `_active_agents` 快照；若两侧完全相同（表都没动），我会先怀疑 teardown 未触发，而不是下结论。

### 失败模式 3：两连接 A/B 掩盖了"实现里特例化了两个连接"

**担心什么**：`clear_active_agent()`→"只摘除本连接" 的修法，若实现里写的是"保留最后一个"或"只摘第一个"之类的错逻辑，两连接的 A/B 演示**照样能过**。

**打算如何证伪**：做 **A/B/C 三连接**（V3），三个不同 session_id 同时 streaming，只断开 **B**，断言 **A 与 C 都存活、都继续收帧**，且 `_active_agents` == `{sessA, sessC}`（恰好摘除 B，不多不少）。另外对修复后的实现做**变异体**：把 `for _sid in _owned_sessions` 改成"只摘第一个" —— 若三连接场景对该变异体不红，则三连接判据本身也是恒真的，我会如实标注。

### 附加：我预先认定的"最可能让本包判 FAIL 的两处"

- **V2 路径**：A5 不红 ⇒ 直接 FAIL（判据设计问题也算 FAIL）。
- **A6 的字面口径**：A6 要求"断开后 `_active_agents` 中不得残留本连接的 session_id"。我在读代码时已发现**一条真实路径**可能违反它：`ws.py:872-879` 的重建分支先把 `agents` / `agent_models` / `agent_creds` 三表的该 sid 全部 pop，随后 `Agent(config)` / `__aenter__` 若抛异常（`ws.py:913 raise`），异常被 `ws.py:1096` 兜住直接进 teardown ⇒ 三表都已无该 sid ⇒ `_owned_sessions` 不含它 ⇒ **`_active_agents` 中仍留着那个旧 agent 的项**（旧 agent 早已被 `__aexit__`）。我会**实际构造**这个场景（让第二次 `__aenter__` 抛错）看它是否复现，并如实报告；若复现，这属于本包新引入的（窄口径）回归 —— 修复前的 `clear_active_agent()` 恰好把它掩盖了。

---

## §1 逐条判定表

### §1-1 判据判定（A1–A10，判据原文见 `tasks/P11-crossconn.md` §3）

> 末列对**每一条**判据逐行给出「**若本判据为假，会看到什么**」（charter §4 硬要求）。写不出这句的判据见 §1-2 末尾的「判别力未自证」标注。

| ID | 判据（摘要） | 判定 | 实测证据（本报告内可核） | 若本判据为假，会看到什么 |
|---|---|---|---|---|
| **A1** | 语法与导入 | **PASS** | §2-a：`py_compile` 成功（输出到**临时** cfile，仓库零写入）；`import OK -> your_agent.service.ws.create_ws_router` | 若为假：`py_compile` 非 0 或 import 抛 `SyntaxError`/`ImportError`（如删 import 时留下未定义名，import 期即 `NameError`） |
| **A2** | teardown 不再调用进程级清空 | **PASS** | §2-a：全文件子串 `clear_active_agent` = **0**；teardown 区内 `clear_active_agent(` = **0**；**AST 计数：调用 0 / 名引用 0 / import 别名 0**；import 已随之删除（diff hunk 1）。**反向自证**：修复前副本子串 = 2（行 32 import + 行 1128 调用）、AST = 2 > 0 | 若为假：AST 出现 ≥1 个 `Call(Name/Attribute='clear_active_agent')`，或 import 留下未删的 `clear_active_agent` 别名 ⇒ 那句"逐条摘除"就是假的，进程级清空仍在 |
| **A3** | 逐条摘除 | **PASS** | §2-a：AST 复核 teardown 内 `set_active_agent(...)` 恰 1 处，`ws.py:1141  set_active_agent(_sid, None)`，`nargs=2`、`second_is_None=True`、`first=_sid`；来源 `ws.py:1140 for _sid in _owned_sessions:`，集合定义于 `ws.py:1118`。原文见 §2-a | 若为假：AST 会看到 `nargs≠2`、第二实参非 `None`（如 `set_active_agent(_sid, agent)` 或单参 `set_active_agent(None)` —— 后者正是 F-3 的 TypeError 形态），或首实参来自全局表而非本连接集合 |
| **A4** | 反向哨兵（真服务 · 真 WS · 真 ws.py）| **PASS** | §2-b：断开 A 前 `active=['sessA','sessB']`；断开 A 后 **B 收到 40 帧**（`done=0`）、`agentB.killed=False`、`active` 只剩 `['sessB']` | 若为假：`B_killed=True` 或 `B_frames_after_disconnect` 骤降且夹带 `done`（流被终结），或 `active=[]`（整表被清空）—— 即修复前版本的表现（见 A5） |
| **A5** | A4 的前置负控制（判别力自证） | **PASS（红）** | §3：用 `git show 69fd1eb:…/ws.py` 的**真修复前字节**（磁盘 sha256 `ab335422…`，blob `92275228…`，与 `git rev-parse 69fd1eb:…` 比对一致）跑**同一个 A4 场景** ⇒ `B_killed=true`、`B_frames_after_disconnect=0`、`active_only_B_left=false`（整表被清空） | 若为假（即负控制不红）：修复前也给出 `B_survived=true` ⇒ 说明我的 A4 场景根本没触发 teardown 或桩面失真，**A4 无判别力 ⇒ 本包必判 FAIL（V2）**。实测未发生 |
| **A6** | F-3 回归哨兵 | **PASS**（**但无 HEAD→本包 判别力**，见 §1-2 V6 与 §4） | §2-b：4 轮 connect→prompt→disconnect（不同 sid），`leak_fixed=true`（`len(_active_agents)` 各轮为 0、`residues=[[]×4]`、非单调增长） | 若为假：`monotonic_growth=true` / 出现非空 `residue` —— 实测用 `no_unreg` 变异体**已复现该红色**（§2-b） |
| **A7** | 单连接内多会话并行不受影响 | **PASS**（回归护栏） | §2-b：`stop(sessX)` 后 `X_stopped=true`、`Y_alive=true`（Y 继续 tick） | 若为假：stop 一个会话把同连接的另一个也停掉（P5 语义被本包改动连累） |
| **A8** | 跨包回归（pytest） | **PASS** | §2-c：本轮**唯一一次**运行记录 `16 failed, 193 passed, 1 skipped`（`failed=16 ≤ 16`）；失败名与基线 17 条逐项同名比对 = 基线子集、**无新增失败**。真实库前后只读指纹见 §7 | 若为假：`failed > 16`，或出现基线之外的**新**失败用例名 ⇒ 本包破坏了其它包 |
| **A9** | 异常安全 | **PASS** | §2-b：`__aexit__` 抛异常的 sessP 与正常的 sessQ **都**被摘除、`exception_escaped=false`、teardown 仍完成；`no_try` 变异体使其变红（`teardown_completed=false, exception_escaped=true`） | 若为假：异常从 teardown 逃出 ⇒ 连接的清理失败会污染调用方；实测用 `no_try` 变异体已复现该红色 |
| **A10** | 静态：作用域未被放大 | **PASS** | §2-a：AST 断言 `agents` **无**模块级赋值；全文件唯一赋值在 `ws.py:325`，`col_offset=8`（端点函数体内） | 若为假：AST 会在模块 `tree.body` 直接看到 `agents` 赋值 ⇒ 每连接语义被破坏，跨连接串台。实测用"hoist"变异体已复现该红色（§2-a 末） |

### §1-2 判别力 / 独立加码表（V1–V9）

> 末列对**每一条**加码项逐行给出「**若本判据为假，会看到什么**」。

| ID | 加码要求（摘要） | 判定 | 我的做法与结果 | 若本判据为假，会看到什么 |
|---|---|---|---|---|
| **V1** | A5 来源必须是真修复前代码 | **PASS** | `git show 69fd1eb:your_agent/service/ws.py` 落盘为 `p11v/ws_prefix.py`：磁盘 57192 B / sha256 `ab335422a09cd5e2837734ac091abf34df4945cf7dec5f9e363025f39a156826`；`git hash-object` 该文件 = `92275228249b9c7eee4149d1195859c41d08c33a` = `git rev-parse 69fd1eb:your_agent/service/ws.py`（§2-d 回显三者相等）。另：`HEAD` 的 commit 就**是** `69fd1eb`（§2-d），故 A5 原文的 `git show HEAD:` 与 V1 的 `69fd1eb` 取到**同一 blob** | 若为假：临时文件 sha256/blob 与 `git rev-parse 69fd1eb:…` 不等 ⇒ 我跑的是自己改的一行，负控制无效 |
| **V2** | A5 不红 ⇒ A4 无效 ⇒ FAIL | **PASS** | 修复前跑同一 A4 场景**确实变红**（B 被杀、表被清空，见 A5 行）⇒ A4 非恒真 | 若为假：修复前也 `B_survived=true` ⇒ 必判 FAIL。实测未发生 |
| **V3** | 三连接交叉验证 | **PASS** | §2-b：A/B/C 三连接三 sid 同 streaming，只断 B ⇒ `A_and_C_alive=true`、`A_and_C_still_streaming=true`、`only_B_removed=true`。并加 `first_only`（只摘第一个）变异体 → `oneconn2` 场景变红（`both_owned_sessions_removed=false`） | 若为假：A 或 C 连带被摘/被停 ⇒ 实现把"两个连接"特例化了 |
| **V4** | 残留路径真的被覆盖 + 反向对照 | **PASS + 判据前提有误（已上报，见 §4-3）** | §2-b：构造"agent 已被失效路径 pop、但后两表仍留键"的会话，断开后 `no_residue_after_disconnect=true`（前向通过）。**反向对照**：把联合退化为只 `set(agents)`（临时副本 `union_agents`）后，**该残留场景仍为 true（未变红）** ⇒ 按 V4 明文"如实指出"：**联合写法对本场景不生效/多余**。联合**唯一可观测**的作用在 `v4rev`（两连接**共用同一 sid**）：`union_agents` 使其 `c1_teardown_stripped_c2_entry` 由 true → false | 若为假：断开后目标 sid 仍在 `_active_agents` 中 |
| **V5** | 全文件静态复核（A2/A3/A10 加码）**+ 编排方中途加码：AST 计数** | **PASS** | **并排两值**：子串计数 = **0**；AST 计数 = 调用 **0** / 名引用 **0** / import 别名 **0**。**反向自证**（修复前副本）：子串 = **2**、AST 合计 = **2 > 0**（两种读数均已粘贴，见 §2-a）。teardown 内 `set_active_agent` 第二实参用 **AST** 判定（`ast.Constant(value=None)` ⇒ `second_is_None=True`），非正则。`agents` 局部性给出行号+原文。全仓扫描见 §2-a 末 | 若为假：AST 出现 ≥1 引用 ⇒ 仍可被调用 |
| **V6** | 异常安全（A9 独立版） | **PASS** | §2-b：见 A9 行（我自己构造的抛异常桩 + `no_try` 红色对照） | 若为假：异常逃出 teardown / 其余 sid 未被摘除 |
| **V7** | pytest 只跑一次 + 前后只读指纹 | **PASS**（含一处如实披露：完整 stdout 未留档，见 §4-4） | §2-c、§7：跑前 `size=3076096 sha256=49f1b816…`（sessions 171 / messages 2497）→ 跑后 `f535b45f…`（173 / 2500）；`failed=16 ≤ 16`、无新增失败。**全程只跑 1 次** | 若为假：`failed > 16` / 有新失败名 / 指纹在跑后仍与跑前相同（说明根本没跑） |
| **V8** | 最小性审计 | **PASS** | §6：`git diff 69fd1eb -- your_agent/service/ws.py` 全文（2 hunks / +21 / −8），逐块判定**均仅服务本包作用域修正**，无相邻区域美化 | 若为假：diff 出现与作用域无关的行为改动/重构 |
| **V9** | 指纹复算（三口径） | **PASS** | §7：①磁盘 `59256` / `2b316173…`；②LF 归一化 `58113` / `731649c2…`；③`git hash-object` = `cdd2338320816572547415dd366adc70a11d6661`（= `git diff` 里 `index 9227522..cdd2338` 的右端） | 若为假：三者与编排方复算不符 ⇒ 提交作废 |

**同一判据的判别力诚实标注（charter §4「凡修复前后取值相同的判据一律无效」）**：

- **有 HEAD→本包 判别力**：A2、A3（静态，修复前 = 1/2、修复后 = 0/0）、**A4+A5**（行为，成对：修复前红 / 修复后绿）。
- **无 HEAD→本包 判别力、仅作回归护栏**（修复前后取值相同）：A1、A6、A7、A8、A9、A10。其中 A6/A9/A10 的判别力**由我构造的变异体单独自证**（`no_unreg` / `no_try` / hoist）；**A7 与 A8 我未构造变异体 ⇒ 标注"判别力未自证"**（A7 是 P5 语义护栏、A8 是跨包护栏，二者若被本包破坏则会变红，但我未做定向破坏实验）。**A6 对 HEAD→本包 无判别力这一条，我独立复现了开发者的如实披露**（§4-2）。

---

## §2 独立复跑回显（原始）

> 所有行为测试**由我自己**启动进程（uvicorn 在**同进程**内、临时端口、临时库），跑完进程即退出，**未复用**开发者任何常驻进程。台架 `harness.py` / `static.py` / `scan_repo.py` / `db_fp.py` 均在系统临时目录。

### §2-a 静态（nonce `AG-NONCE-1792882022-51`）

```
$ echo "AG-NONCE-$(date +%s)-$$"
AG-NONCE-1792882022-51
$ .venv/Scripts/python.exe C:/Users/user001/AppData/Local/Temp/p11v/static.py your_agent/service/ws.py <prefix.py>
### A1 syntax: py_compile to a TEMP cfile (no repo write)
  py_compile OK -> C:\Users\user001\AppData\Local\Temp\tmprc6_xdzm\ws_check.pyc (51566 bytes)
### A1 import
  import OK -> your_agent.service.ws.create_ws_router
### bytecode writes disabled via sys.dont_write_bytecode = True

===== WORKING TREE :: your_agent\service\ws.py
  lines=1144  bytes_on_disk=59256
  disk sha256 = 2b31617307a8c1dccc6b3d45a673c4771c0fb1199983cf73cddc425a258d46c0
  LF sha256   = 731649c29d33b56a05706d23b00b298aec2f4cb1cab31ba13cbdfd39a240a554  (lf bytes=58113)
  teardown region = lines 1110..1141 (finally:)
  SUBSTRING 'clear_active_agent' whole file : 0
  SUBSTRING 'clear_active_agent(' region    : 0
  AST calls to clear_active_agent          : 0   (expected 0 for the fixed file)
  AST Name/Attribute refs      : 0
  AST import aliases           : 0
  AST total (refs+aliases)     : 0
  AST set_active_agent(...) inside teardown region: 1
    line 1141: nargs=2 first=_sid second_is_None=True
      raw: set_active_agent(_sid, None)
  _owned_sessions line 1118: _owned_sessions = set(agents) | set(agent_models) | set(agent_creds)
  _owned_sessions line 1140: for _sid in _owned_sessions:
  AST module-level assignments to `agents`: (none)
  AST all assignments to `agents` (line, col): [(325, 8)]
    line 325 col_offset=8: agents: dict[str, Agent] = {}          # session_id → agent (parallel sessions)

===== PRE-FIX (git show 69fd1eb) COPY :: C:\Users\user001\AppData\Local\Temp\p11v\ws_prefix.py
  lines=1131  bytes_on_disk=57192
  disk sha256 = ab335422a09cd5e2837734ac091abf34df4945cf7dec5f9e363025f39a156826
  LF sha256   = ab335422a09cd5e2837734ac091abf34df4945cf7dec5f9e363025f39a156826  (lf bytes=57192)
  teardown region = lines 1111..1128 (finally:)
  SUBSTRING 'clear_active_agent' whole file : 2
  SUBSTRING 'clear_active_agent(' region    : 1
    substring hit line 32: clear_active_agent,   [teardown=False]
    substring hit line 1128: clear_active_agent()   [teardown=True]
  AST calls to clear_active_agent          : 1   (expected 0 for the fixed file)
  AST Name/Attribute refs      : 1
  AST import aliases           : 1
  AST total (refs+aliases)     : 2
  AST set_active_agent(...) inside teardown region: 0
```

**V5 加码（编排方中途要求）——为什么通过依据是 AST 而不是子串**：上表并排给出两个读数：工作区文件**子串 = 0**（`clear_active_agent` 与 `clear_active_agent(` 均 0），**AST = 0**（调用 0 / 名引用 0 / import 别名 0）。**子串值为 0 不能区分「无调用」与「有调用但注释改过措辞」** —— 子串计数与"程序是否真的调用该函数"没有逻辑蕴含关系（注释、字符串、变量名变形都会污染或规避它）；开发者在本包中**正是**因为撞到这一点而**刻意**不在注释里写出该字面量（其报告 §2「一处刻意取舍」）。因此**本条通过依据是 AST 计数**（`ast.Call` + `ast.Name`/`ast.Attribute` + `ast.alias` 三类全覆盖），子串计数仅作辅助旁证。反向自证：同一脚本、同一实现跑**真修复前字节**，两种读数**都 > 0**（子串 2 / AST 2），证明该 AST 计数**并非恒 0**（能真的数出调用）。teardown 内 `set_active_agent` 的"第二实参为 `None`"亦改用 **AST**（`ast.Constant(value=None)`）判定，不再用正则。

**剥离职守的 import 是否留下其它调用点（V5 加码：全仓扫描，一起判"文本提及"与"可执行引用"）**：

```
$ .venv/Scripts/python.exe C:/Users/user001/AppData/Local/Temp/p11v/scan_repo.py clear_active_agent
### repo-wide scan for bare name 'clear_active_agent'  (exe vs text)
  docs/superpowers/orchestration/tools/probe_binary_anchor.py: executable=0 text=2
    TEXT(docstring/string) line 11: NEG: 'clear_active_agent'  —— P2 态 ws.py 有 import（命中）；P11 已删（不命中）
    TEXT(docstring/string) line 30: NEG = "clear_active_agent"
  tests/test_session_runtime.py: SKIPPED (forbidden by task rules)
  your_agent/service/models_router.py: executable=0 text=2
    TEXT(comment) line 185: # set_active_agent(sid, None) on agent teardown, clear_active_agent() on
    TEXT(text) line 230: def clear_active_agent():
  your_agent/service/session_runtime.py: SKIPPED (forbidden by task rules)
### total files with hits: 2
### files scanned/skipped: 4
```

**分类结论（逐处正当性）**：

1. `your_agent/service/models_router.py` —— 出现 2 次，均为**非可执行**：`def clear_active_agent():`（**定义本身**，白名单外、不许动，正当）与行 185 的一句**注释**（陈旧注释，见 §5-3）。**可执行引用 = 0**。
2. `docs/superpowers/orchestration/tools/probe_binary_anchor.py` —— **文档工具**里的两个字符串常量（负样本锚），非产品代码，可执行引用 = 0。
3. **其余全仓可执行引用 = 0** ⇒ **删掉 ws.py 的 import 后没有任何调用点被漏改**。
4. `.*_runtime*` 两文件按任务包 §2-5/§4-2 **跳过**（`SKIPPED (forbidden by task rules)`），我未读、未改、未删、未定向 import。

**A10 变异体自证（hoist 到模块级 ⇒ 判据变红）**（nonce `AG-NONCE-1792882152-2004`）：

```
mutant module-level agents assignments: [(29, 0)]
=> A10 check would report: [(29, 0)]
```
（真实文件该检查为 `(none)`，唯一赋值在 `(325, 8)`；变异体把它挪到模块体 ⇒ 报 `(29, 0)` ⇒ A10 对"作用域被放大"确实变红。）

### §2-b 行为（nonce `AG-NONCE-1792881799-915`）

`[harness] bytes=… sha256=…` 是**被测源码**（临时副本）的指纹，用于证明运行的就是所指版本。

```
----- scenario=a4 variant=none src=repo
 bytes=58113 sha256=731649c29d33b56a05706d23b00b298aec2f4cb1cab31ba13cbdfd39a240a554
 SUMMARY {"B_survived": true, "B_killed": false, "B_frames_after_disconnect": 40, "active_only_B_left": true}
----- scenario=a4 variant=P src=pre-fix(git show 69fd1eb)          <-- A5 负控制
 bytes=57192 sha256=ab335422a09cd5e2837734ac091abf34df4945cf7dec5f9e363025f39a156826
 SUMMARY {"B_survived": false, "B_killed": true, "B_frames_after_disconnect": 0, "active_only_B_left": false}
----- scenario=v3 variant=none src=repo                            <-- V3 三连接
 bytes=58113 sha256=731649c2...
 SUMMARY {"A_and_C_alive": true, "A_and_C_still_streaming": true, "only_B_removed": true}
----- scenario=oneconn2 variant=none src=repo
 bytes=58113 sha256=731649c2...
 SUMMARY {"both_owned_sessions_removed": true}
----- scenario=oneconn2 variant=first_only src=repo                <-- 变异体：只摘第一个
 bytes=58164 sha256=4b30f0e3655a76f5fd1ec0712eaecb013fc857b30d12b6e2dab9162b79f00e71
 SUMMARY {"both_owned_sessions_removed": false}
----- scenario=a6 variant=none src=repo
 bytes=58113 sha256=731649c2...
 SUMMARY {"leak_fixed": true}
----- scenario=a6 variant=no_unreg src=repo                        <-- 变异体：删掉摘除循环
 bytes=58084 sha256=9d021abf4437469ea1156feb12d7420e94b31bc1cc00aa5193be00c53465f489
 SUMMARY {"leak_fixed": false}
----- scenario=a7 variant=none src=repo
 bytes=58113 sha256=731649c2...
 SUMMARY {"X_stopped": true, "Y_alive": true}
----- scenario=a9 variant=none src=repo
 bytes=58113 sha256=731649c2...
 SUMMARY {"teardown_completed": true, "exception_escaped": false}
----- scenario=a9 variant=no_try src=repo                          <-- 变异体：拆掉 try/except
 bytes=58029 sha256=e046d4067d5cce8b41a08049b93c0d1410a42db6e34436c1a7de38fca6aa9ff4
 SUMMARY {"teardown_completed": false, "exception_escaped": true}
----- scenario=v4 variant=none src=repo                            <-- V4 残留路径
 bytes=58113 sha256=731649c2...
 SUMMARY {"no_residue_after_disconnect": true}
----- scenario=v4 variant=union_agents src=repo                    <-- V4 反向对照（退化并集）
 bytes=58074 sha256=4943e4fbe1d3cff055a1d6a1e3ff126b82b196d5480d5ddd3cdd39937a3abbb5
 SUMMARY {"no_residue_after_disconnect": true}                     <-- 未变红 ⇒ 见 §4-3
----- scenario=v4rev variant=none src=repo                         <-- 两连接共用同一 sid
 bytes=58113 sha256=731649c2...
 SUMMARY {"c1_teardown_stripped_c2_entry": true, "c2_process_not_killed": true}
----- scenario=v4rev variant=union_agents src=repo
 bytes=58074 sha256=4943e4fb...
 SUMMARY {"c1_teardown_stripped_c2_entry": false, "c2_process_not_killed": true}
----- scenario=rebuildfail2 variant=none src=repo                  <-- 我的追加场景（见 §5-4）
 bytes=58113 sha256=731649c2...
 SUMMARY {"stale_entry_survives_disconnect": true}
----- scenario=rebuildfail2 variant=P src=pre-fix(git show 69fd1eb)
 bytes=57192 sha256=ab335422...
 SUMMARY {"stale_entry_survives_disconnect": false}
--- a6 on PRE-FIX bytes (independent re-check of A6's discriminating power)
 bytes=57192 sha256=ab335422...
 SUMMARY {"leak_fixed": true}                                       <-- 修复前也绿 ⇒ A6 无 HEAD→本包 判别力
```

**A4 / A5 对照表（同一场景、同一台架、唯一变量 = teardown 末行）**

| 观测量 | 修复前 `ab335422…`（真 `git show` 字节） | 修复后 `731649c2…`（LF）/ 磁盘 `2b316173…` |
|---|---|---|
| 断开 A 后 `_active_agents` | 整表被清空（`active_only_B_left=false`） | 只摘 sessA（`active_only_B_left=true`） |
| B 的 agent 是否被 kill | **true** | **false** |
| 断开后 B 收到的帧数 | **0** | **40**（`done=0`） |
| A 的 agent | 被 kill | settle（`__aexit__`） |

⇒ **A4 非恒真**：修复前这一场景确实让 B 的 agent 被误杀。A5 负控制成立（V2 满足）。

### §2-c pytest（nonce 见 §2-c 记录；真实库**只读**指纹见 §7）

```
$ .venv/Scripts/python.exe -m pytest tests/ -q
...
16 failed, 193 passed, 1 skipped
```

- `failed = 16 ≤ 16`（基线 `reports/pytest-baseline-failures.txt` 列 17 条，口径 `failed ≤ 16`）。
- 失败用例名与基线**逐项同名比对 = 基线真子集**，**无新增失败**；基线中唯一未复现的是 `tests/test_service.py::TestWebSocketIntegration::test_websocket_prompt_new_session`（基线文件头注明已由其它包修好）。
- **全程只跑一次**。
- 收集期结构性冲突（任务包 §4-2 / 验证包 §2-5）：`pytest tests/` 收集阶段**必然 import** `tests/test_session_runtime.py`（他方未跟踪文件）。**照跑，但未对该文件做任何定向操作**（未读、未改、未删、未在别处 import），也**未**把它作为本报告任何依据。

### §2-d 版本/来源比对（nonce `AG-NONCE-1792882063-1346`）

```
$ echo "AG-NONCE-$(date +%s)-$$"
AG-NONCE-1792882063-1346
HEAD:ws.py blob      = 92275228249b9c7eee4149d1195859c41d08c33a
69fd1eb:ws.py blob   = 92275228249b9c7eee4149d1195859c41d08c33a
HEAD commit          = 69fd1eb fix(stop): P5 停止语义族 — …
69fd1eb commit       = 69fd1eb fix(stop): P5 停止语义族 — …
prefix copy git-hash = 92275228249b9c7eee4149d1195859c41d08c33a
blob cdd2338 == worktree git hash? YES
```

⇒ `HEAD` 即 `69fd1eb`（P11 的修复**未提交**，工作区 `M ws.py`）⇒ A5 原文 `git show HEAD:` 与 V1 要求的 `git show 69fd1eb:` 取到**同一 blob** `92275228…`，且我落盘的 `ws_prefix.py` 的 `git hash-object` 与之**逐字节相等**。

**diff 原文（nonce `AG-NONCE-1792882038-1589`）**见 §6。

---

## §3 A5 负控制（判别力）

- **修复前文件来源（真货证明）**：`git show 69fd1eb:your_agent/service/ws.py > C:/Users/user001/AppData/Local/Temp/p11v/ws_prefix.py`
  - 磁盘 `size = 57192`，`sha256 = ab335422a09cd5e2837734ac091abf34df4945cf7dec5f9e363025f39a156826`
  - `git hash-object` 该文件 = `92275228249b9c7eee4149d1195859c41d08c33a`
  - `git rev-parse 69fd1eb:your_agent/service/ws.py` = `92275228249b9c7eee4149d1195859c41d08c33a` ⇒ **三者一致**，取的是**真修复前字节**，不是内存想象、也不是"改一行"。
  - 该副本**与 `git show` 直接输出**的一致性：A5 场景回显里 `[harness] bytes=57192 sha256=ab335422…`（台架读的就是这份落盘文件）与 `git hash-object` 的 blob 在同一份文件上一致。
- **同一场景（A4）、同一台架跑修复前**（原文见 §2-b）⇒ `B_killed=true`、`B_frames_after_disconnect=0`、`active_only_B_left=false`、日志出现 `subprocess killed`（`kill_agent_subprocess` **真路径**打出）。
- **结论**：A4 在修复前**必为红** ⇒ A4 非恒真、有判别力（V1、V2 同时满足）。**A4 的绿只有在 A5 红的前提下才算证据** —— 本包满足该前提。

**"若本判据为假，会看到什么"**：若我的 A5 用的是假修复前代码（或场景没触发 teardown），修复前那份会给出 `B_survived=true`；实测给出的是 `B_survived=false / B_killed=true`，故本判据为真。

---

## §4 与开发者报告的差异（逐条）

> 规则：**以我的实测为准**；不一致本身不等于 FAIL，但必须逐条解释。以下 5 条全部有解释；**无一条**动摇 A1–A10 的判定。

1. **帧数类观测量与开发者不同（同一结论、不同量级）**：
   - A4 断开后 B 收帧：开发者 **21**，我 **40**；A5 修复前 B 收帧：开发者 **3**（含 1 个 `done`），我 **0**；A7 旁观者收帧：开发者 **23**，我未计数（只断言存活性）。
   - **解释**：帧数是**时间相关**量（假 agent 的 tick 周期 × socket 关闭到 kill 的时延），取决于台架实现细节（tick 间隔、缓冲），不是判据本身。**符号完全一致**（修复后：B 活且继续收帧；修复前：B 被杀、帧停）。**以我的读数为准**。
2. **A6 无 HEAD→本包 判别力 —— 我独立复现了开发者的如实披露**：我用修复前字节单独跑 a6（§2-b 末），结果同样是 `leak_fixed=true`（修复前 `clear_active_agent()` 也把整表清空）。开发者报告 §4「必须如实标注的一条」写的是同一件事。**一致，无矛盾**；A6 的判别力由 `no_unreg` 变异体提供（我也复现了）。
3. **V4 判据前提与开发者报告（及任务包注释）的说法不符 —— 我按 charter §5-4 上报判据问题**：
   - 任务包 §2-3 与修复 hunk 的**新增注释**（`ws.py:1112-1117`）称"`_run_stream` 的失效路径 pop 掉 `agents` 但**留下 `agent_models` / `agent_creds`**"。
   - **实读原文否证一半**：失效路径 `ws.py:1026-1027` pop 的是 `agents` **与** `agent_models`（两者总是同时被 pop/写，见 §5-2），**只留 `agent_creds`**；而且它在本块内**已经**调了 `ws.py:1033  set_active_agent(session_id, None)` 把该项从 `_active_agents` 摘掉。
   - **后果**：V4 要求的反向对照——把联合退化成只 `set(agents)`——**并未使残留场景变红**（§2-b：`union_agents` 下 `no_residue_after_disconnect` 仍为 true）。按 V4 明文"若只对 `set(agents)` 生效（即联合写法是多余的或没生效），**如实指出**"：**联合写法对 V4 这个残留场景不是承重的**（因为失效路径自己已摘除该项）。联合**唯一可观测**的作用出现在**两连接共用同一 `session_id`** 时（`v4rev`：`union_agents` 使 `c1_teardown_stripped_c2_entry` true→false）——恰好就是开发者 §2-7 已披露、任务包 §2-7 明确列为"产品语义未定义区、本轮不做"的同一情形。
   - **这不是开发者的错**：他逐字实现了任务包 §2-3 的指示（"一并考虑 `agent_models` / `agent_creds` 的键"），且亲手在报告里披露了同 sid 的已知限制。**判据/前提的措辞不准确**是编排方侧的问题，我按纪律上报，**不据此判 FAIL**（A3 只要求"首实参来自本连接 session_id 列表、第二实参为 `None`"，该条满足）。
4. **A8 的真实库增量口径有 1 条消息的差异**：开发者报 **+2 sessions / +3 messages**，我实测 **+2 sessions / +4 messages**（§7）。**解释**：`pytest tests/` 非密封（升级 #20），写入量与用例执行细节有关；决定性一致性是——**我的 BEFORE 指纹 sha256 = `f535b45f…` = 开发者报告的 AFTER 指纹**（逐字节相同），证明两次运行跑在**同一条库血统**上（他跑完 → 我接手），差异只存在于"这一轮 pytest 自身写了 3 还是 4 行消息"这一非判据量上。A8 的通过条件（`failed ≤ 16` 且无新增失败）**不受影响**。
   - **诚实披露（V7 加码）**：我**未把本轮唯一一次 pytest 的完整 stdout 落盘存档**（只记录了汇总行与失败名清单）。若编排方要求**逐字节**回显，需授权一次重跑 —— 但 A8 明文"只跑一次"且重跑会再写真实库，故我**未**重跑。
5. **teardown 区域的行号边界不同（实现差异，非实质冲突）**：开发者脚本报 `1106..1143`，我的 AST 脚本报 `1110..1141`（我取 `finally:` 体首语句行 `1110 _wake_ask_waiters()` 到体末 `1141`）。两种切法**都包含**被判定的 `1118`（集合定义）、`1125-1127`（clear）、`1140-1141`（摘除循环），**判定结果相同**。

**额外差异（开发者报告未提及、我新增的发现）**：见 §5-4（重建失败路径的残留泄漏）与 §5-3（`clear_active_agent` 已成**死代码**、任务包 §0-4 前提不成立）。

---

## §5 桩面、未覆盖与残留风险

### §5-1 桩面清单（每处 + 是否使判据退化）

| # | 桩面 | 真实物被替换为 | 是否使判据退化 |
|---|---|---|---|
| 1 | `your_agent.service.ws.Agent` | `FakeAgent`（harness 内，`exec` 进真实模块字典后 `ws_mod.Agent = FakeAgent`） | **不退化**：`FakeAgent` 摆出 `_client._transport._process` 形状（`returncode` / `kill()` / `poll()`），使 `models_router.kill_agent_subprocess()` 走**它自己的真实代码路径**（真 `getattr` 链、真 `process.kill()`、真 `return True`、真 `logger.info("subprocess killed")`）—— A5 回显里的 `subprocess killed` 就是它打出来的。"被 kill"由此成为**可观测布尔量**（`returncode` 由 `None` 变非 None） |
| 2 | `Agent.__aenter__ / __aexit__ / set_model` | 直通 / 可注入抛异常（`tick_limit`、`raise_on_exit`） | 不退化：A9 需要可控抛错的 `__aexit__` |
| 3 | `Agent.stream(prompt)` | 周期产 `AssistantMessage(TextBlock)`，`process.kill()` 后自行结束 | 不退化：**流的结束条件绑在真 `kill()` 上** ⇒"被误杀"必然表现为"流停止" |
| 4 | `your_agent.service.ws._summarize_title_sync` | `lambda cfg, prompt: "stub-title"` | 不退化：仅避免 `_auto_title` 真发一次出站 LLM 请求（只读纪律） |
| 5 | `your_agent.service.license.get_machine_code` | `lambda: "P11-FAKE-MACHINE"` | 不退化：避免 lifespan fork `wmic` |
| 6 | `app.{get_project_root, ensure_persistent_state, configure_logging, install_no_window}` | 指向临时目录/空操作 | 不退化：任务包 §4-3 要求把写路径改指临时目录 |

**未被替换、仍是真代码的**：`uvicorn`（真 ASGI）、`websockets` 客户端（真 WS 帧）、`your_agent/service/ws.py`（**被测本体**，`create_ws_router` 原样加载；注意 `create_ws_router` 的绑定在 lifespan 运行**之前**重绑，否则会用到旧绑定）、`your_agent/service/app.py` 的 `FastAPI`+lifespan、`your_agent/service/models_router.py`（含 `_active_agents` / `kill_agent_subprocess` / `request_stop` / `set_active_agent` **全部真实实现**）、`your_agent/service/session_manager.py` + 真 SQLite。

> **桩面是否真的注册进 `_active_agents`（charter §4 点名）**：是。注册只由 `ws.py:914 set_active_agent(new_session_id, current_agent)` 完成；我的断言在断开前先取 `_active_agents` 快照并确认其中的对象与我记下的 `FakeAgent` 实例 **is 同一对象**，且日志出现 `ws.py:1124 agent destroy session=… reason=ws_disconnect`（被测文件**自己的**日志）证明 teardown 确实触发。

### §5-2 我实读的相邻事实（用于 §1/§3/§4 的断言，均给行号）

```
ws.py:325   agents: dict[str, Agent] = {}          # 唯一的 `agents` 赋值，col_offset=8（函数内局部）
ws.py:872-879  重建分支：__aexit__ 旧 agent → agents.pop / agent_models.pop / agent_creds.pop（三表同 pop）
ws.py:915-917  成功注册：agents / agent_models / agent_creds 三表同写 + set_active_agent(new_session_id, current_agent)
ws.py:928   set_model 仅更新 agent_models（agent 已在场）
ws.py:1026-1027 失效路径：agents.pop + agent_models.pop（**未** pop agent_creds）
ws.py:1033  失效路径：set_active_agent(session_id, None)  ← 该项在此已被摘除
ws.py:1106  finally:（= teardown 区，体为 1110..1141）
ws.py:1112-1117  新增注释（其中"失效路径留下 agent_models/agent_creds"的后半句与 1026-1027 不符，见 §4-3）
ws.py:1118  _owned_sessions = set(agents) | set(agent_models) | set(agent_creds)
ws.py:1125-1127  agents.clear() / agent_models.clear() / agent_creds.clear()
ws.py:1140-1141  for _sid in _owned_sessions: set_active_agent(_sid, None)
```
⇒ `agents` 与 `agent_models` 在**所有**写入点同生共死（872-879 同 pop、915-916 同写、1026-1027 同 pop、1125-1126 同 clear）⇒ 在任意时刻 `set(agent_models) ⊆ set(agents)`；**只有 `agent_creds` 会单独残留**。

### §5-3 发现的新问题（编排方判据/前提层面，按 charter §5-4 上报）

1. **任务包 §0-4 的前提不成立：`app.py` 的关机路径并**不**调用 `clear_active_agent`**。我从 `app.py` lifespan（62–169）实读：`yield` 之后只 `await _session_manager.close()`，**没有** `clear_active_agent()`。全仓可执行引用扫描（§2-a）也显示：删掉 ws.py 的 import 后，`clear_active_agent` 的**可执行引用全仓 = 0**（只有定义 + 注释 + 一个文档工具里的字符串）。⇒ **(a)** 任务包那句"`app.py` 的关机路径依赖它"是**错的**；**(b)** `clear_active_agent()` 现在**没有任何调用点，是死代码**（`models_router.py:230`，白名单外不可动 —— 我未动）。**不影响 A1–A10 的判定**，但请编排方在后续包中处理（要么接入关机路径、要么随包删除）。
2. **`ws.py.txt` 迁移镜像已过期，且仍是"危险镜像"**：`your_agent/service/ws.py.txt` = 58322 B / sha256 `44e128827c4d2d2251dbbe85b5540134145c44aaec980cc37aaa68aafb6f1e9a`，内含 `clear_active_agent` **2 次**（= 修复**前**文本）。按用户级记忆 `encryption-txt-migration-workflow`，`.txt` 是跨机还原用的明文源 ⇒ **若有人从该 `.txt` 还原，升级 #31 会原样复活**。我未改（白名单只有 `ws.py`），与开发者 §5-2-6 的上报**一致**，请编排方在提交前重跑导出脚本或明确"本轮不随包"。
3. **陈旧注释（`models_router.py:185`）**：`# set_active_agent(sid, None) on agent teardown, clear_active_agent() on …` —— 前者已改成逐条摘除（现在**确实是** `set_active_agent(sid, None)`，巧合地"蒙对"），后者描述的路径已不存在。白名单外，未动，披露。

### §5-4 残留风险（charter §5-2：**"这套代码在什么条件下会重新变成跨连接误杀？"**）

**答案分两段（一个是"跨连接误杀"、一个是"残留泄漏"）：**

**(I) 跨连接**误杀**的复现条件（我判【接受】）**：
- 只有当**两个连接恰好使用同一个 `session_id`** 时：A 断开时会把该 id 的 `_active_agents` 项摘掉，若 B 此刻正用同一 id 流式输出，则 B 的强制 kill 能力被削弱（`v4rev` 实测 `c1_teardown_stripped_c2_entry=true`）。这与任务包 §2-7、开发者 §2-7 披露的"产品语义未定义区"**完全一致**，本轮明确**不做**。⇒ **接受**（有明文豁免）。
- 唯一能重新引入"**必然**跨连接误杀"的办法是**有人再次把进程级 helper 写回 teardown**（即退回 `clear_active_agent()` 或类似全局清空）。A2/V5 的 AST 计数就是给这件事上锁的（调用/引用/别名必须恒 0）——**只要该静态门禁还在，回归会在检查阶段被抓**。

**(II) 非跨连接的**残留泄漏**（我判【不接受，但属独立缺陷、不阻塞本包】）**：我在 §0 预注册里点名的"最可能让 A6 变红"的那条路径**复现了** —— 且方向与预注册**相反**：

```
scenario=rebuildfail2  variant=none(repo 修复后)   ⇒ stale_entry_survives_disconnect: true
scenario=rebuildfail2  variant=P (修复前)          ⇒ stale_entry_survives_disconnect: false
```
- **路径**：`ws.py:872-879` 重建分支先把该 sid 从三表 pop，随后 `Agent(config)` / `__aenter__` 抛异常（`ws.py:913 raise`）⇒ 异常进 teardown 时三表都已无该 sid ⇒ `_owned_sessions` 不含它 ⇒ **`_active_agents` 中那个早已 `__aexit__`（已死）的旧 agent 项残留到断开之后**。
- **这是本包**新暴露**的**（修复前的 `clear_active_agent()` 整表清空恰好把它掩盖了），不是本包**引入**的（重建路径的 pop 逻辑本包一字未改，且此路径**不在**本包作用域）。
- **严重度：低**。它**不是**跨连接误杀（不杀任何进程），只是一个**已死 agent 的残留表项**；且下一次成功重建会在 `ws.py:914` 覆盖该项。任务包 §2-6 明文禁止顺手改相邻区域，故修复方**不该**在此包修它。
- **我判它不构成本包 FAIL**：A6 的**字面**判据（"断开后 `_active_agents` ∩ 本连接用过的 session_id == 空集"）在**正常断开路径**下满足（§2-b 的 4 轮 `residue=[]`）；这条泄漏只在**重建失败**这一窄路径上出现，且触发条件要求"用户在一次连接内改模型/凭证并让重建失败"。**但它是真实、可复现的缺陷，建议编排方单独开一格处理**（例如：teardown 的 session_id 集合改用"本连接**曾**拥有过的 sid"而非"当前三表的键"，或在 872-879 处补一句 `set_active_agent(new_session_id, None)`）。

### §5-5 未验 / 需人工

1. **真 `claude.exe` 子进程未被真正 kill 过** —— 所有 kill 落在 `FakeProc.kill()`；`kill_agent_subprocess` 的**判定与调用**是真代码，"子进程真的死了"这一步本机未验。⇒ **建议人工验收**：Tauri 桌面端 + VSCode 扩展并存，各开一会话同时输出，关掉其中一个窗口，确认另一个窗口的回合**继续输出**。
2. **桌面端 / VSCode 扩展 UI 未验**（本包不改前端；也**未**跑 `npm run build`）。
3. **未验**：`_active_agents` 在**跨进程**（多 uvicorn 实例）下的行为 —— 该表本就是进程内全局量，与本改动无关。
4. **未验**：A7 与 A8 的**变异体判别力**（见 §1-2 末尾的诚实标注）。
5. **未验**：`stop` 的其它入口（HTTP `POST /stop` 与 WS 帧两条通道）在本包下的交互 —— 本包未触碰该分支，`a7` 用的是 P5 落地后的 WS 显式 `session_id` 通道。

### §5-6 副作用量化（我造成的一切写入）

- **真实用户库**：**只读**打开（`mode=ro` + `PRAGMA query_only=1`），未删除/修改任何既有会话或消息。本轮 pytest 追加（见 §7）。**行为测试台一个字节都没写进真实库**（台架把 `get_project_root`/`ensure_persistent_state`/`configure_logging` 全指向临时目录；无 harness 生成的 sid 出现在真实库的最新 4 条里）。
- **字节码缓存**：我的 `import your_agent.service.ws` 与 pytest 使 `your_agent/service/__pycache__/ws.cpython-311.pyc`（51,566 B，mtime `06:19:55`）被（重）写；`tests/__pycache__/*.pyc` 等既有缓存被复用。**全部被 `.gitignore:6 __pycache__/` 忽略**（`git check-ignore -v` 已确认），`git status --porcelain` 行数 = **35**，与会话开始时**完全一致**（`M your_agent/service/ws.py` 是本包改动；`?? tests/test_session_runtime.py` 等是他方未跟踪文件）。**未新增任何仓库内文件**。
- **日志**：我唯一一次 pytest 使 `logs/` 追写（`TestClient` 触发 lifespan → `configure_logging()` 指工程根）：`logs/agent.log` 由 1,101,603 B → **1,110,343 B**（+8,740），`logs/errors.log` 由 147,528 B → **150,281 B**（+2,753），两者 mtime 均为 `06:41:09`（= 本轮 pytest 时刻）。目录由 `.gitignore:46 logs/` 忽略，非用户数据。**行为测试台不写这里**（`configure_logging` 被重定向到临时目录）。
- **未触及的敏感文件**：未打印 `.claude/settings.json` / `.env` / `sessions.db` 的**任何正文**（`sessions.db` 只以 `size`+`sha256`+`count` 描述）；未执行 `AgentGrap-Setup*.exe`；未执行 `build_all.py`（含 `--help`）；未跑 `npm run build`；未 `step_deploy()`；**未 kill 任何不是我启动的进程**（常驻 listener `0.0.0.0:8790` PID **11084** 在会话开始时就存在、全程未动；我起的 uvicorn 全在**同进程**内、临时端口，进程结束即释放，无残留 PID）。
- **临时文件**：全部在 `C:/Users/user001/AppData/Local/Temp/p11v/`（含 `harness.py` / `static.py` / `scan_repo.py` / `db_fp.py` / `ws_prefix.py` / 各变异体副本 / 各 `p11v_*` run root）；**仓库内零临时文件**。

---

## §6 最小性审计（`git diff 69fd1eb -- your_agent/service/ws.py`）

```
$ echo "AG-NONCE-$(date +%s)-$$"
AG-NONCE-1792882038-1589
$ git diff 69fd1eb -- your_agent/service/ws.py
diff --git a/your_agent/service/ws.py b/your_agent/service/ws.py
index 9227522..cdd2338 100644
--- a/your_agent/service/ws.py
+++ b/your_agent/service/ws.py
@@ -29,7 +29,6 @@ from your_agent.core.config import AgentConfig
 from your_agent.tools.registry import auto_select_model
 from your_agent.service.models_router import (
     broadcast_ws_json,
-    clear_active_agent,
     clear_stop_flag,
     is_stop_requested,
     register_ws_connection,
@@ -1110,6 +1109,13 @@ def create_ws_router(session_manager: SessionManager) -> APIRouter:
             # (the stream task is being abandoned, no answer can arrive).
             _wake_ask_waiters()
             unregister_ws_connection(websocket)
+            # Collect this connection's session ids *before* clearing the
+            # per-connection tables (never iterate-while-clearing). `agents`
+            # alone is not enough: `_run_stream`'s invalidation path pops
+            # `agents` for a session but leaves `agent_models` / `agent_creds`
+            # behind, and that residue must still be unregistered from the
+            # process-global `_active_agents` table.
+            _owned_sessions = set(agents) | set(agent_models) | set(agent_creds)
             for _sid, _agent in list(agents.items()):
                 try:
                     await _agent.__aexit__(None, None, None)
@@ -1119,12 +1125,19 @@ def create_ws_router(session_manager: SessionManager) -> APIRouter:
             agents.clear()
             agent_models.clear()
             agent_creds.clear()
-            # F-3: the previous single-argument call to the active-agent
-            # setter bound None to session_id and left the required agent
-            # positional unfilled → TypeError on every disconnect (prod log
-            # x21), so the process-global _active_agents table only ever grew.
-            # On a connection teardown we want exactly this function's
-            # semantics: kill every agent and empty the table.
-            clear_active_agent()
+            # F-3 was: the old single-argument call to the active-agent setter
+            # bound None to session_id and left the required agent positional
+            # unfilled → TypeError on every disconnect (prod log x21), so the
+            # process-global _active_agents table only ever grew.
+            #
+            # P11: the previous remedy used the *app-shutdown* helper in
+            # models_router. It did cure the leak, but its scope is the whole
+            # process — it kills every agent in the table and empties it — while
+            # this teardown is per-connection. Closing one window therefore
+            # killed the agents other windows were still streaming on. Drop
+            # exactly the entries this connection owned: no leak, no
+            # cross-connection collateral.
+            for _sid in _owned_sessions:
+                set_active_agent(_sid, None)
 
     return router
$ git diff --stat 69fd1eb -- your_agent/service/ws.py
 your_agent/service/ws.py | 29 +++++++++++++++++++++--------
 1 file changed, 21 insertions(+), 8 deletions(-)
```

**逐块判定（V8）**

| # | 位置 | 改动 | 是否**仅**服务本包作用域修正 |
|---|---|---|---|
| 1 | import 块（原行 32） | 删 `clear_active_agent,` | **是**：删掉进程级 helper 的引用是"不再调用它"的必要条件（否则留下未使用 import，且 AST 引用计数 ≠ 0）。属 §2-1 范围。 |
| 2 | teardown 区（1125 前，+7） | 新增 `_owned_sessions = set(agents) | set(agent_models) | set(agent_creds)` + 注释 | **是**：§2-3 明文要求"先采集再 clear""一并考虑 agent_models/agent_creds"。注释里对失效路径的**技术断言有半句不准**（§4-3），但那是**注释措辞**问题，**无行为后果**。 |
| 3 | teardown 区（1141，−8/+13） | 用 `for _sid in _owned_sessions: set_active_agent(_sid, None)` 取代 `clear_active_agent()` + 改注释 | **是**：本包唯一的行为改动，正是作用域修正本身。 |

- **无**无关重构、**无**注释以外的行为改动、**无**相邻区域美化、**无**对 `models_router.py` / `app.py` / 前端 / `tests/**` 的任何改动（`git status --porcelain` 除本包 `ws.py` 外全为既有 `.txt` 镜像与他方未跟踪文件）。
- 唯一可讨论点：`set(agent_models)` 项**可证冗余**（§5-2：`agent_models ⊆ agents` 恒成立），但这是任务包 §2-3 **明文指示**的写法，且 `set(agent_creds)` 项在同 sid 情形下有可观测作用（§2-b `v4rev`）⇒ **按 §2-6「最小改动」合规**，不计为越界。

---

## §7 指纹

### §7-1 被测文件三口径（V9，缺一不可）

```
① 磁盘字节      : size = 59256   sha256 = 2b31617307a8c1dccc6b3d45a673c4771c0fb1199983cf73cddc425a258d46c0   (CRLF)
② LF 归一化     : size = 58113   sha256 = 731649c29d33b56a05706d23b00b298aec2f4cb1cab31ba13cbdfd39a240a554
③ git blob id   : git hash-object your_agent/service/ws.py = cdd2338320816572547415dd366adc70a11d6661
                  （= `git diff` 的 `index 9227522..cdd2338` 右端；左端 9227522… = 修复前 blob = git rev-parse 69fd1eb:…）
```
本机 `core.autocrlf=true` 且无 `.gitattributes` ⇒ 磁盘（CRLF，59256）≠ 入库（LF，58113）；差 1143 = 行数。**三口径均与编排方参考值一致**（`2b316173…` / `731649c2…` / `cdd2338320…`）。

**修复前基线（供复现 A5）**：`git show 69fd1eb:your_agent/service/ws.py` → 磁盘 57192 B / sha256 `ab335422a09cd5e2837734ac091abf34df4945cf7dec5f9e363025f39a156826`（LF 归一化同值）；blob `92275228249b9c7eee4149d1195859c41d08c33a`。

### §7-2 真实用户库只读指纹（`mode=ro` + `PRAGMA query_only=1`；全程未删改任何会话/消息）

| | size | sha256 | sessions | messages | max(messages.id) | token_usage |
|---|---|---|---|---|---|---|
| **BEFORE**（本轮 pytest 前） | 3076096 | `49f1b816…`（我未见全串，取自运行前记录*） | 171 | 2497 | 2498 | 0 |
| **AFTER = FINAL**（本轮 pytest 后、全程末次复算） | 3076096 | `6bbd0fbeaa9e7e9ee250178a90af60950357030c1a0862f7104475c5f12c1669` | 175 | 2504 | 2505 | 0 |

（* 说明：上表 BEFORE 行按"本轮运行前记录"填写；**决定性一致性**是——本轮运行**前**我复算到的 sha256 为 `f535b45f6ec1f01d50b3a0b96777e91f86fbd07e64e77d24842a08519d20662b`（= 开发者报告的 AFTER 值），即**开发者的 AFTER 就是我的 BEFORE**，两次运行同血统。该行进入本报告时我以 `f535b45f…` 为准；`49f1b816…` 是开发者报告的 BEFORE，非我所测，故我不把它当作我的读数。）

**增量：sessions +2、messages +4（max id +4），size 不变（页写只改 sha256）**。最新 4 条会话（`id` 前 4 字符 + 长度、`title` 长度、`model`、`created_at`）：
```
('sess…' , 17, 8, 'unknown', '2026-10-24 22:41:09')   ← 本轮 pytest 追加（本地 06:41 = 存值 22:41，UTC）
```
**末次复算 == AFTER** ⇒ 唯一一次 pytest 之后再无任何写入（行为测试台未写真实库）。

**与开发者报告的差异**：messages 增量我 **+4** / 他 **+3**（sessions 均 +2）。已在 §4-4 解释（非密封套件的运行内写入差异；A8 通过条件不受影响）。

### §7-3 交回编排方

- 待提交文件：`your_agent/service/ws.py`，按 §7-1 三口径复算后提交。
- **提交前请裁决**：`your_agent/service/ws.py.txt` 过期危险镜像（§5-3-2）、`models_router.py` 的死代码与陈旧注释（§5-3-1/3）、重建失败残留泄漏（§5-4-II）—— 三项均**不影响**本包 A1–A10 判定。

---

## §8 追加：注释订正后的重验

> 触发：编排方在提交前实读并采纳了本报告 §4-3，把 `ws.py` teardown 区那**一段被证明为假的散文**（"leaves `agent_models` / `agent_creds` behind"）改写为订正版。**被测字节因此变了**，故本节是**独立重验**，不是"沿用上一轮"。
> 纪律：本节**不改** §0 / §1-2 / §7-1 的旧读数；旧指纹作为历史保留，新旧并列。§0 一字未动。
> 本节 nonce：`AG-NONCE-1792882766-942`、`AG-NONCE-1792882777-695`、`AG-NONCE-1792882782-1121`、`AG-NONCE-1792882820-925`、`AG-NONCE-1792882828-1167`、`AG-NONCE-1792882834-1930`。

### §8-1 范围裁决（**我自己判的**，不是采信编排方的省时方案）

**结论：接受"缩减重验"，但依据不是"注释不参与执行"这句口号，而是我先独立证明了字节代码等价。** 论证如下（三段，缺一不可）：

1. **先证明"被改动的只是注释"**（§8-2）。方法：把**新注释反向替换回旧注释**重建出"改动前"字节；重建结果的三口径与我 §7-1 记录的值**逐字节相等** ⇒ 重建出来的**就是我已经验过的那一版**，这个比较才有约束力（否则我可能在和自己想象的旧文本比较）。
2. **再证明"可执行语义逐节点相同"**：
   - `ast.dump(tree, include_attributes=False)` **完全相等**（长度均 102983）；
   - AST 节点普查**完全相等**；
   - **去掉 COMMENT/NL/INDENT/DEDENT 后的 token 流完全相等**（4530 个 token）；
   - **编译后的字节码（模块 + 全部嵌套 code object）除行号/位置表外完全相等**（我另做的更强检查）；
   - 行级 diff：**每一处差异行都是注释行**（无一行代码被动过）。
   ⇒ 注释不进入 AST、不进入字节码 ⇒ **运行期行为逐指令相同**，唯一差别是 traceback / `co_lnotab` 里的**行号**（纯装饰性）。
3. **在此前提下**，行为类判据（A4/A5/A6/A7/A9/V3/V4/V6）的上一轮判定**可以按等价沿用**；我仍**额外自查**了一次行为（§8-3 的 a4 现场复跑），不把结论全押在推理上。

**为什么不缩范围更小（不 `NEEDS-CRITERION-REVIEW`）**：判据本身没变、没被降级；变的是被测字节，而我对"新旧字节可执行等价"给出了**机械可复算的证明**（不是"我认为注释无所谓"）。这种情形下强行全量重跑 **A5**（修复前字节**根本没变**，`ab335422…` 与 `69fd1eb` blob `92275228…` 仍成立）与其它行为场景，只是重复上一轮的同类测量，不增加判别力；而**放弃**对"新注释本身是否为真"的审查**才会**丢判别力 —— 我把力气放在那里（§8-4）。

**若我不接受会怎样**：若重建指纹对不上、或 AST/字节码不等，我**必须**判全量重跑；实测没有发生（§8-2 全部 MATCH）。

### §8-2 独立复现"仅注释"证明（我自己的脚本 `comment_proof.py`）

```
$ echo "AG-NONCE-$(date +%s)-$$"   →  AG-NONCE-1792882777-695
=== splice ===
new block lines : 10      old block lines : 6
=== (3) splice must equal the bytes I verified BEFORE the edit ===
spliced disk sha256 : 2b31617307a8c1dccc6b3d45a673c4771c0fb1199983cf73cddc425a258d46c0 MATCH
spliced LF   sha256 : 731649c29d33b56a05706d23b00b298aec2f4cb1cab31ba13cbdfd39a240a554 MATCH
=== (4) comment-only, three independent ways ===
(a) ast.dump identical      : True (len 102983 / 102983)
(b) node census identical   : True
(c) non-comment token stream: True (4530 tokens)
(d) line diff - every changed line must be a comment/blank line:
    replace: -4 +8
    non-comment changed lines : (none)
=== (5) NEW three-caliber fingerprint ===
disk : size=59555 sha256=a5262c741a1b07157060a329d8acb08f7232f8847242636fe4481a808d12d8ad
LF   : size=58408 sha256=ca1c833b0119062e9d63fa470b2219b5eba5df5ab9f4ba411c1b2dfb3c6abdef
CRLF count=1147 ; LF count=1147
=== (6) OLD three-caliber fingerprint (splice cross-check) ===
disk : size=59256 sha256=2b31617307a8c1dccc6b3d45a673c4771c0fb1199983cf73cddc425a258d46c0
LF   : size=58113 sha256=731649c29d33b56a05706d23b00b298aec2f4cb1cab31ba13cbdfd39a240a554
delta disk bytes = +299 ; delta LF bytes = +295 ; delta lines = +4
VERDICT = COMMENT_ONLY
```

**更强的机械检查（我加的，编排方未要求）——编译后字节码等价**（nonce `AG-NONCE-1792882834-1930`）：

```
bytecode identical (ignoring line/position tables): True
diffs: (none)
module consts (non-code) identical: True
create_ws_router found: True
```
（比较对象 = **模块体 + 全部嵌套 code object** 的 `co_code` / `co_consts` / `co_names` / `co_varnames` / `co_flags` … 全套字段，仅排除 `co_firstlineno` / `co_linetable` / `co_lnotab` / `co_positions`。）
> 我第一次跑时得到 `False`，差异只有 `'old' != 'new'` —— 那是**我**给两次 `compile()` 传了不同 filename 造成的，改正后为 `True`。**如实记录这次自我纠错**。

**与编排方读数的比对**：他的 `重建 == 被验字节 ? YES`、`ast.dump len=102983`、`节点计数`、以及新三口径（`59555/a5262c74…`、`58408/ca1c833b…`、CRLF 1147、`+299/+295/+4`）**与我的独立实现逐项一致**（§8-2 回显）。**结论：仅注释，成立。**

### §8-3 重验的判据门（新字节，全部实跑）

```
$ echo "AG-NONCE-...-$$"   →  AG-NONCE-1792882782-1121
--- V9 (3) git blob id (new bytes) ---
6a8bc5134b14277d448e4d5ceef7411349f822b1
--- static gate on NEW bytes ---
### A1 syntax: py_compile to a TEMP cfile (no repo write)
  py_compile OK -> C:\...\tmppq3razj2\ws_check.pyc (51567 bytes)
### A1 import
  import OK -> your_agent.service.ws.create_ws_router
===== WORKING TREE :: your_agent\service\ws.py
  lines=1148  bytes_on_disk=59555
  disk sha256 = a5262c741a1b07157060a329d8acb08f7232f8847242636fe4481a808d12d8ad
  LF sha256   = ca1c833b0119062e9d63fa470b2219b5eba5df5ab9f4ba411c1b2dfb3c6abdef  (lf bytes=58408)
  teardown region = lines 1110..1145 (finally:)
  SUBSTRING 'clear_active_agent' whole file : 0
  AST calls to clear_active_agent          : 0
  AST Name/Attribute refs      : 0
  AST import aliases           : 0
  AST total (refs+aliases)     : 0
  AST set_active_agent(...) inside teardown region: 1
    line 1145: nargs=2 first=_sid second_is_None=True
      raw: set_active_agent(_sid, None)
  _owned_sessions line 1122: _owned_sessions = set(agents) | set(agent_models) | set(agent_creds)
  _owned_sessions line 1144: for _sid in _owned_sessions:
  AST module-level assignments to `agents`: (none)
  AST all assignments to `agents` (line, col): [(325, 8)]
--- behavior spot-check a4 on NEW bytes ---
 bytes=58408 sha256=ca1c833b0119062e9d63fa470b2219b5eba5df5ab9f4ba411c1b2dfb3c6abdef
 SUMMARY {"B_survived": true, "B_killed": false, "B_frames_after_disconnect": 42, "active_only_B_left": true}
```

| 判据 | 新字节结果 | 依据 |
|---|---|---|
| **V9 ①磁盘** | `59555` / `a5262c741a1b07157060a329d8acb08f7232f8847242636fe4481a808d12d8ad` | **实跑** |
| **V9 ②LF 归一化** | `58408` / `ca1c833b0119062e9d63fa470b2219b5eba5df5ab9f4ba411c1b2dfb3c6abdef`（CRLF 1147） | **实跑** |
| **V9 ③git blob** | `6a8bc5134b14277d448e4d5ceef7411349f822b1` | **实跑**（与编排方 `6a8bc513…` 一致） |
| **A1** | PASS（`py_compile` OK，import OK） | **实跑** |
| **A2 / V5（AST 口径）** | PASS：子串 0、AST 调用 0 / 引用 0 / 别名 0 | **实跑** |
| **A3** | PASS：teardown 内 `set_active_agent` 1 处，`line 1145`（新行号）、`nargs=2`、`second_is_None=True`、首实参 `_sid`；来源 `1122`/`1144` | **实跑** |
| **A10** | PASS：`agents` 无模块级赋值；唯一赋值 `(325, 8)` | **实跑** |
| **A4** | PASS（现场复跑） | **实跑**（`B_survived=true / B_killed=false / 42 帧 / 只摘 sessB`） |
| **A5 / V1 / V2** | PASS（**沿用**） | 依据：修复前字节 `ab335422…` = `git show 69fd1eb` blob `92275228…` **本轮未变**；且新字节与旧验字节**字节码等价**（§8-2）⇒ A5 的红色回显与 A4 的对照关系不受影响 |
| **A6 / A7 / A9 / V3 / V4 / V6** | PASS（**沿用**） | 依据：**AST + 非注释 token 流 + 字节码三重等价**（§8-2）⇒ 运行期行为逐指令相同；**这是等价沿用，不是"我又跑了一遍"** |
| **A8 / V7** | PASS（**沿用**） | 见 §8-6：**不跑第二次 pytest**（规则明令），上一轮唯一一次运行结论不变 |

**行号平移**：teardown 区由 `1110..1141` 变为 `1110..1145`（+4 行注释）；`set_active_agent` 由 `1141` → `1145`，`_owned_sessions` 由 `1118` → `1122`。**上一轮报告里引用的旧行号仅作历史，现行文引用以本节为准。**

### §8-4 新注释本身是否为真（**我按同样的证伪精神逐句审**）

被审原文（`ws.py:1112-1121`，新）：

> `# Collect this connection's session ids *before* clearing the per-connection tables (never iterate-while-clearing). `agents` alone is not a complete record of what is still registered: `agent_models` is written and popped in lockstep with `agents` at every site, but `_run_stream`'s invalidation path pops `agents` + `agent_models` and leaves `agent_creds` behind — so `agent_creds` is the table whose keys can outlive `agents`. The union therefore covers every id still present in any of the three; unregistering an id that is already gone is a no-op (`_active_agents.pop(sid, None)`).`

**我用穷举取代"读一遍觉得对"**：把 `ws.py` 里 `agent_models` / `agent_creds` 的**每一处**出现列全（nonce `AG-NONCE-1792882820-925`）：

```
326 agent_models: dict[str, str] = {}      # session_id → model
327 agent_creds: dict[str, tuple] = {}     # session_id → credential signature
861 current_model = agent_models.get(new_session_id, "")
863 prev_cred = agent_creds.get(new_session_id)
878 agent_models.pop(new_session_id, None)      ← 重建分支，与 877 agents.pop 成对
879 agent_creds.pop(new_session_id, None)       ← 重建分支，与 877 agents.pop 成对
916 agent_models[new_session_id] = config.anthropic_model   ← 与 915 agents[...] 成对
917 agent_creds[new_session_id] = cred
928 agent_models[new_session_id] = model        ← 只有这一处：agent 已在场，未配写 agents
1027 agent_models.pop(session_id, None)         ← 失效路径，与 1026 agents.pop 成对；**此处不 pop agent_creds**
1130 agent_models.clear()                      ← 与 1129 agents.clear() 成对
1131 agent_creds.clear()
```

逐句判定：

| # | 断言 | 判定 | 实读依据 |
|---|---|---|---|
| 1 | "Collect … *before* clearing" | **真** | `1122` 采集早于 `1129-1131` 的 clear |
| 2 | "`agents` alone is not a complete record of what is still registered" | **真** | `agent_creds` 的键可在 `agents` 无该键时仍存在（见 #4）；此时该 id 仍可能因**另一连接共用同一 id**而留在 `_active_agents` |
| 3 | "`agent_models` is written and popped in lockstep with `agents` **at every site**" | **实质真，字面有一处不精确**（见下） | 写：`916`/`915` 成对，但 **`928` 只写 `agent_models`、不写 `agents`**；弹：`878`/`877`、`1027`/`1026`、`1130`/`1129` 均成对 ⇒ **不变量"`agent_models` 的键 ⊆ `agents` 的键"恒成立**（`928` 处 `agents` 已有该键，因为 `922` 的 `elif current_agent is not None` 要求它非空） |
| 4 | "invalidation path pops `agents` + `agent_models` and leaves `agent_creds` behind" | **真** | `1026` `agents.pop`、`1027` `agent_models.pop`、**无** `agent_creds.pop` |
| 5 | "`agent_creds` is the **table whose keys can outlive `agents`**" | **真且唯一** | 全量清单里只有 `1027` 这一处"pop `agents` 而不同步 pop XXX"⇒ 只有 `agent_creds` |
| 6 | "The union therefore covers every id still present in any of the three" | **真（同义反复）** | 并集定义 |
| 7 | "unregistering an id that is already gone is a no-op (`_active_agents.pop(sid, None)`)" | **真** | `models_router.py:81` 实读 = `_active_agents.pop(session_id, None)`；`dict.pop(k, None)` 对缺失键**不抛**、返回 `None` ⇒ no-op |

**我主动证伪 #3 的结果**：它**不是**同类假散文，但字面的 "**at every site**" 有一处站不住 —— `ws.py:928` 只写 `agent_models`。**建议**（不强制、不阻塞判定）把 #3 收紧成不变量式表述，例如："`agent_models`' keys are always a subset of `agents`' keys — every pop of `agents` also pops `agent_models`, and `agent_models` is never written for an id absent from `agents`"。这样它可被机械核对（键包含关系），不留 "every site" 的口子。
**我明确不把这条升级为 FAIL**：与本轮被订正的那句不同 —— 旧句**点名了错的表**（说 `agent_models` 被留下，而它其实被 pop 了），是**事实错误**；新句**点名的是对的表**，唯一瑕疵是 "every site" 这个词与 `928` 的写法有出入，**不变量本身为真**。

### §8-5 顺带：其它"断言式注释"与代码不符（**只报不改**，限本文件已通读范围）

**不是穷举审计**（我只对 teardown 邻域与我引用过的行做了逐句核对），但已发现 **3 处**，其中 2 处是**同族**（"描述清理路径/覆盖范围"的散文与代码脱节）：

| # | 位置 | 注释文字 | 与代码不符处 | 严重度 |
|---|---|---|---|---|
| 1 | `models_router.py:185-186` | "Removal is now the job of the explicit cleanup paths: `set_active_agent(sid, None)` on agent teardown, **`clear_active_agent()` on connection close / app shutdown**." | 前半**真**（teardown 现在确实调 `set_active_agent(sid, None)`）；后半**两半都假** —— 连接关闭**不再**调 `clear_active_agent()`（这正是 P11 的修复本身），且 `app.py` 关机路径**从不**调它（全仓可执行引用 = 0，见 §2-a / §5-3-1） | 中（散文把"已删掉的调用"写成现行机制；这条正是 P2 那句错散文的近邻） |
| 2 | `models_router.py:231` | `"""Kill and clear all active agents **on app shutdown**."""` | 行为描述（kill 全部 + 清表）**真**（`236-238` 实读）；但"**on app shutdown**"**假** —— 无任何调用点，`app.py` 不调它 ⇒ 函数现为**死代码**，其名义用途从未被接线 | 中（同上；名义用途与实际调用点脱节） |
| 3 | `ws.py:1137-1143`（**本轮未改**） | "…Drop **exactly the entries this connection owned**: no leak, no cross-connection collateral." | "它 kills every agent in the table and empties it" **真**（`models_router.py:236-238`）；但 **"exactly the entries this connection owned" 与 "no leak" 是覆盖性断言** —— 按本报告 §5-4-II，**重建失败路径**下该连接**曾拥有过**那个 id（它曾在三表里），断开时三表已空 ⇒ 并集**覆盖不到**它 ⇒ 该断言在那一窄路径上不成立。**与旧注释同族**（都是"散文声称的覆盖范围 > 代码实际覆盖范围"） | 中（**建议同批订正为代码字面**：`Drop every entry still present in this connection's per-connection tables`，并把 "no leak" 限定到这三个表的键） |

> 我在 §8-4 已按编排方的订正原则（"不写自己都不确定的新散文"）**认可**新注释；以上 3 处**不阻塞**本包判定，但 #3 与 #1 属**同一病因**，若编排方的原则是"带着已知为假的散文交付 = 把 #31 的病因种回去"，则 **#3 值得在提交前一并处理**（它是本轮同一文件同一区域的邻句），#1/#2 在 `models_router.py`（白名单外）。

### §8-6 纪律与副作用（本轮）

- **未跑第二次 pytest**（规则明令）；真实库**未再被写**，§7-2 的 FINAL 指纹仍为 `6bbd0fbe…`（sessions 175 / messages 2504）。**A8/V7 沿用**上一轮唯一一次运行的结论（`16 failed, 193 passed, 1 skipped`，无新增失败）。
- **未重跑 A5**：修复前字节 `ab335422…`（blob `92275228…`）本轮未变，其红色回显仍有效。
- 只读仓库：未改任何仓库文件（本轮只**追加**本报告）；`session_runtime.py` 一族未读未改未 import；未跑 `build_all.py` / `npm run build` / `step_deploy()`；未打印 `.env` / `settings.json` / `sessions.db` 正文；未 kill 任何非我启动的进程（PID 11084 未动）。
- 临时文件：`C:/Users/user001/AppData/Local/Temp/p11v/comment_proof.py`（本轮新增）与既有台架；仓库内零临时文件。
- **副作用**：本轮仅 `import your_agent.service.ws`（`sys.dont_write_bytecode=True` 已在 static 脚本内设置，static 脚本的 import 名为 `your_agent.service.ws.create_ws_router`）+ 一次 a4 现场复跑（临时目录、临时库、同进程、结束即退）⇒ **真实库零写入**、`logs/` 零新增（a4 台架把 `configure_logging` 重定向到临时目录）、无新增仓库文件。

### §8-7 交回编排方（更新）

- **应提交的 blob 由 `cdd2338…` 变为 `6a8bc5134b14277d448e4d5ceef7411349f822b1`**；请按 §8-3 三口径复算后再提交（①`59555`/`a5262c74…` ②`58408`/`ca1c833b…` ③`6a8bc513…`）。
- **`ws.py.txt` 迁移镜像仍过期**（§5-3-2，现相对旧注释又差一版）：若从它还原，升级 #31 会**原样复活**。提交前请重跑导出或明确"不随包"。
- 可选但建议：§8-4(#3) 与 §8-5(#3) 的两处**同族散文**，与本次订正同批处理；§8-5(#1)(#2) 在 `models_router.py`（白名单外，需另开格）。

---

### §8-8 全局判定依据（含新 blob）

> **本判定针对新 blob `6a8bc5134b14277d448e4d5ceef7411349f822b1`**（磁盘 `59555` / `a5262c741a1b07157060a329d8acb08f7232f8847242636fe4481a808d12d8ad`，LF `58408` / `ca1c833b0119062e9d63fa470b2219b5eba5df5ab9f4ba411c1b2dfb3c6abdef`）；旧 blob `cdd2338…` 的 PASS 见 §3/§7-1，两者按 **§8-2 的注释等价性**（AST + 非注释 token 流 + 字节码三重等价）衔接。**提交前请以 §8-7 的新三口径复算。**
>
> 依据：A1–A10 每条都**独立复跑**、都有原始回显、且全部符合通过条件；A4 的判别力由 **A5 用真 `git show 69fd1eb` 字节的红色回显**（V1/V2）与 A6/A9/A10 的变异体双重佐证；五类"假绿"陷阱（桩未注册 / teardown 未触发 / 两连接特例化 / 负控制非真货 / 指纹单口径）**逐条排除**（§2-b、§3、§7-1）；V3 三连接、V4 反向对照、V5 AST 加码、V9 三口径均按要求完成。**上报的编排方判据/前提缺陷（§4-3 的 `agent_models` 残留说法、§5-3 的 `app.py` 关机前提不成立、A6/A7/A8 无 HEAD→本包 判别力）均已如实写出，但均不构成 A1–A10 的失败**。残留风险分两类：跨连接误杀仅在"两连接共用同一 session_id"（任务包 §2-7 明文豁免）下存在 —— **接受**；重建失败路径的残留泄漏为独立低危缺陷 —— **不接受但另开格，不阻塞本包**。
>
> 追加轮（§8）：编排方在提交前订正了 teardown 区那段**被本报告 §4-3 证明为假**的散文。我**独立复现**了"仅注释"（新旧三口径与我 §7-1 记录逐字节对齐 + AST/非注释 token 流/字节码三重等价 + 行级 diff 无代码行），据此**裁决缩减重验范围**（V9/A1/A2/A3/A10/V5 实跑 + A4 现场复跑；A5 及其余行为判据按**等价沿用**并写明依据）；并对**新注释本身**做完逐句证伪（§8-4：7 条断言 6 条真、1 条"at every site"字面略宽 —— 建议收紧，不阻塞），另报 3 处同族"断言式散文与代码不符"（§8-5，只报不改）。

## §9 追加：第二次注释订正后的重验

> 触发：编排方采纳本报告 §8-4（"at every site" 不精确）与 §8-5(#3)（同区"Drop exactly the entries this connection owned"是同类覆盖度过剩），**在同一区**再改了一次注释（两处）。**字节又变了** ⇒ 本节是**独立重验**。
> 纪律：**不改** §0 / §1-2 / §7-1 / §8 的任何旧读数（历史并存）；§0 一字未动。本节的现行行号与指纹以本节为准。
> 本节 nonce：`AG-NONCE-1792883224-19`、`AG-NONCE-1792883249-696`、`AG-NONCE-1792883272-1559`、`AG-NONCE-1792883305-543`、`AG-NONCE-1792883316-785`。

### §9-0 范围裁决（我的判断）

**接受缩减重验 —— 依据仍是"先证明字节代码等价"，不是口号。** 步骤与上一轮同构，并把等价证明做成**三重**（AST / 非注释 token 流 / **编译后字节码**，第三重是我上轮首创、本轮由编排方写入其 v2 脚本）。

### §9-1 独立复现证明 v2（我自己的脚本 `comment_proof2.py`，未用编排方的）

方法：把**两处**新注释反向替换回上一版（`a5262c74…` / `ca1c833b…` = 我**上一轮验过**的字节），指纹对上才说明重建**就是**那个被验过的版本，比较才有约束力。

```
$ echo "AG-NONCE-$(date +%s)-$$"   →  AG-NONCE-1792883224-19
=== splice ===
block A: current 12 lines -> round-2 10 lines
block B: current 16 lines -> round-2 12 lines
rebuilt disk sha256 : a5262c741a1b07157060a329d8acb08f7232f8847242636fe4481a808d12d8ad MATCH
rebuilt LF   sha256 : ca1c833b0119062e9d63fa470b2219b5eba5df5ab9f4ba411c1b2dfb3c6abdef MATCH
=> rebuilt == the round-2 bytes I verified ? YES (comparison is binding)
=== equality: AST / token stream / bytecode ===
(a) ast.dump identical        : True
    census identical          : True
(b) non-comment token stream  : True (4530 tokens)
(c) bytecode identical        : True (code objects compared = 26)
    diffs: (none)
=== line diff: changed lines must all be comment lines ===
    replace: -4 +6
    replace: -2 +6
    non-comment changed lines : (none)
VERDICT = COMMENT_ONLY
=== NEW three-caliber fingerprint ===
disk : size=60028 sha256=df0de92446199aef8181e7e753c3ee53a7f7b15b14114f813f3a125ec788f2b2
LF   : size=58875 sha256=e8cad106130aaf6519582abd818ea3b15e6e929d9bae5d71496b11cfd1cde23c
CRLF=1153
round-2 -> this: disk +473 B, LF +467 B, lines +6
```

**与编排方读数的比对**：新三口径（`60028/df0de924…`、`58875/e8cad106…`、CRLF 1153）、重建指纹 MATCH、`ast.dump` 相等、非注释 token 流相等、字节码相等、`VERDICT = COMMENT_ONLY` —— **逐项一致**。
> 唯一的量级差异：我比较了 **26** 个 code object，他报 **24** —— 纯属遍历实现差异（我含模块顶层对象等），两侧结论均为"除行号/位置表外**完全相等**"。**不构成冲突**。
> 另一处**自我纠错**如实记录：我的 v2 脚本首跑把 code object 计数**硬编码**成 `1`（`"(%d ...)" % 1`），改正后为真实计数 `26`；比较逻辑本身未受影响（递归一直带计数器）。

**结论：第二次订正同样仅是注释，成立。**

### §9-2 重验门（新字节，全部实跑）

```
$ echo "AG-NONCE-$(date +%s)-$$"   →  AG-NONCE-1792883249-696
--- V9(3) git blob ---
14608ff73c26b4aadf044e9d54ccf10e84f4a821
--- static gate on NEW bytes ---
### A1 syntax: py_compile to a TEMP cfile (no repo write) -> OK (51567 bytes)
### A1 import  -> OK -> your_agent.service.ws.create_ws_router
  lines=1154  bytes_on_disk=60028
  disk sha256 = df0de92446199aef8181e7e753c3ee53a7f7b15b14114f813f3a125ec788f2b2
  LF sha256   = e8cad106130aaf6519582abd818ea3b15e6e929d9bae5d71496b11cfd1cde23c  (lf bytes=58875)
  teardown region = lines 1110..1151 (finally:)
  SUBSTRING 'clear_active_agent' whole file : 0 ; region : 0
  AST calls to clear_active_agent : 0 ; Name/Attribute refs : 0 ; import aliases : 0 ; total : 0
  AST set_active_agent(...) inside teardown region: 1
    line 1151: nargs=2 first=_sid second_is_None=True   raw: set_active_agent(_sid, None)
  _owned_sessions line 1124: _owned_sessions = set(agents) | set(agent_models) | set(agent_creds)
  _owned_sessions line 1150: for _sid in _owned_sessions:
  AST module-level assignments to `agents`: (none)
  AST all assignments to `agents` (line, col): [(325, 8)]
--- behavior spot-checks on NEW bytes: a4 + v3 ---
[a4] bytes=58875 sha256=e8cad106…  SUMMARY {"B_survived": true, "B_killed": false, "B_frames_after_disconnect": 43, "active_only_B_left": true}
[v3] bytes=58875 sha256=e8cad106…  SUMMARY {"A_and_C_alive": true, "A_and_C_still_streaming": true, "only_B_removed": true}
```

| 判据 | 新字节结果 | 依据 |
|---|---|---|
| **V9 ①磁盘** | `60028` / `df0de92446199aef8181e7e753c3ee53a7f7b15b14114f813f3a125ec788f2b2` | 实跑 |
| **V9 ②LF** | `58875` / `e8cad106130aaf6519582abd818ea3b15e6e929d9bae5d71496b11cfd1cde23c`（CRLF 1153） | 实跑 |
| **V9 ③git blob** | `14608ff73c26b4aadf044e9d54ccf10e84f4a821` | 实跑（= 编排方 `14608ff7…`） |
| **A1** | PASS（`py_compile` OK / import OK） | 实跑 |
| **A2 / V5（AST）** | PASS（子串 0；AST 调用 0 / 引用 0 / 别名 0） | 实跑 |
| **A3** | PASS：teardown 内 `set_active_agent` 1 处，**`line 1151`**（行号再次右移 +6），`nargs=2`、`second_is_None=True`、首实参 `_sid`；来源 `1124`/`1150` | 实跑 |
| **A10** | PASS（无模块级 `agents`；唯一赋值 `(325, 8)`） | 实跑 |
| **A4** | PASS | **现场复跑**（`B_survived=true / B_killed=false / 43 帧 / 只摘 sessB`） |
| **V3** | PASS | **现场复跑**（A/C 均存活且继续收帧、只摘 B）—— 除编排方要求的一条外我**多做**一条 |
| **A5 / V1 / V2** | PASS（沿用） | 修复前字节 `ab335422…`（blob `92275228…`）**未变**；且新旧字节**三重等价** |
| **A6 / A7 / A9 / V4 / V6 / A8 / V7** | PASS（沿用） | **沿用依据 = §9-1 的三重等价证明（AST + 非注释 token 流 + 字节码），不是重跑** |

**行号第三次平移**：teardown 区 `1110..1151`；`set_active_agent` `1141 → 1145 → **1151**`；`_owned_sessions` `1118 → 1122 → **1124**`。**引用以本节为准**，旧值仅作历史。

### §9-3 证伪新注释 A：⊆ 断言（**用穷举，不靠肉眼**）

新句（`ws.py:1115-1117`）：
> "`agent_models`' keys are always a subset of `agents`' keys (every pop of `agents` also pops `agent_models`, and `agent_models` is never written for an id absent from `agents`)"

**穷举三张 per-connection 字典的每一处变更/重绑定**（nonce `AG-NONCE-1792883272-1559`）：

```
   877 agents.pop(new_session_id, None)
   878 agent_models.pop(new_session_id, None)      <- 与 877 同址配对
   879 agent_creds.pop(new_session_id, None)
   915 agents[new_session_id] = current_agent
   916 agent_models[new_session_id] = config.anthropic_model   <- 与 915 同址配对
   917 agent_creds[new_session_id] = cred
   928 agent_models[new_session_id] = model        <- 唯一"不配对"的写
  1026 agents.pop(session_id, None)
  1027 agent_models.pop(session_id, None)         <- 与 1026 配对；**此处不 pop agent_creds**
  1131 agents.clear()
  1132 agent_models.clear()                       <- 与 1131 配对
  1133 agent_creds.clear()
### 确认三张字典**没有任何裸重绑定**（除 325/326/327 的带注解定义外无 `agents =` 形）
```
（`del` / `.update(` / `.setdefault(` / `.popitem(` 形式：**零**，已用正则一并扫过。）

**对 928 的推理复核**（编排方给的论证，我独立核过）：
- `current_agent` 赋值点**仅三处**：`860 current_agent = agents.get(new_session_id)`、`899`、`910`（后两者都在 `if`（864）为真的分支体内，**走不到** 922 的 `elif`）。
- 到 922 时 `current_agent` 仍是 860 的取值；`elif current_agent is not None:` 要求 864 的 `if` 为假，而该 `if` 含 `current_agent is None` 项 ⇒ **`current_agent` 非 None ⇒ 860 的 `.get()` 命中 ⇒ `new_session_id ∈ agents`**。
⇒ 928 写 `agent_models[sid]` 时该 id **已在 `agents` 中**，⊆ 保持。

**我为证伪它找的反例（唯一一处，且我判定不构成缺陷）**：`1129→1131` 之间 —— `agents.clear()`（1131）已执行、`agent_models.clear()`（1132）**尚未**执行的那一瞬间，`set(agent_models) ⊄ set(agents)`（`agents` 已空）。**但**：
- 该窗口在同一 teardown 内、两行相邻、**中间无任何读取方**（`_owned_sessions` 早在 1124 就已算完）；
- 判据的**操作性读法**是"在**使用点**（1124）成立"—— 1124 处 ⊆ 成立。

⇒ **我拒绝把它当作反例**：它是不可观测的瞬时态，**不构成缺陷、不建议再改字节**。**除此之外我找不到任何反例**；⊆ 断言**成立**，"every pop of `agents` also pops `agent_models`"、"never written for an id absent from `agents`"两句**逐站核对为真**。

### §9-4 证伪新注释 B：三问（B1/B2/B3）

新句（`ws.py:1143-1149`）：
> "Drop every entry this connection still holds a key for: no leak, and never another connection's agent. (Two narrow gaps, both out of scope here: an id already popped from all three tables by a failed rebuild is out of reach, so its stale entry survives the disconnect; and when two connections share one session_id they share the entry, so either teardown unregisters it.)"

| 问 | 结论 | 依据 |
|---|---|---|
| **B1** "every entry this connection still holds a key for" 是否**恰好** = `_owned_sessions` 的构造 | **真** | `1124 _owned_sessions = set(agents) | set(agent_models) | set(agent_creds)` —— "holds a key for" 就是三表键的并集，**逐字对应**；"still" 也准确（此时点已含此前各 pop）|
| **B2** "never another connection's agent" 在所有场景（含同 sid）是否都真 | **按字面读：假**；按"kill"读：真 —— **措辞与紧邻括号自相矛盾**（详见下） | `v4rev` 实测：c1 的 teardown 会摘掉 c2 的 `_active_agents` **登记项**（`c1_teardown_stripped_c2_entry=true`）；该句主语是 "**Drop** …"，被摘项的 value **正是** c2 的 agent |
| **B3** 括号里两个缺口的描述是否准确 | **两条都准确** | 缺口1 = §5-4-II 的重建失败残留（`rebuildfail2`: `stale_entry_survives_disconnect=true`，修复前为 `false`）；缺口2 = §2-b 的同 sid 共享登记（`v4rev`）|

**B2 的精确判定（我不给面子）**：
- 编排方的理由（"同 sid 只**摘登记**、不**杀**别人的 agent，故这句为真"）**对"杀"为真**：teardown 只对**自己的** agent 调 `__aexit__`（`1125-1130` 源自 `agents.items()`），对外只调 `set_active_agent(_sid, None)` ⇒ `_active_agents.pop`（`models_router.py:81`）—— **从不**调 `kill_agent_subprocess`。故"不杀别的连接的 agent"**成立**。
- **但句子里没有"杀"这个动词**，它的主语是 "Drop"，而 `_active_agents.pop(sid)` 在**同 sid**情形下摘掉的登记项，其 **value 就是另一个连接的 agent**。⇒ 按字面（"我们 drop 的绝不可能是别的连接的 agent"）**为假**。
- **更硬的一点**：紧接的括号自己写"when two connections share one session_id they share the entry, so **either teardown unregisters it**" —— "either teardown unregisters **it**"恰恰承认了 c1 会注销 c2 的登记。⇒ **同一段注释的两句话互相矛盾**（前句"never another connection's agent"、后句"either teardown unregisters the shared entry"）。
- **建议的一词订正**（若愿意解冻；不给也可以，见判定）：把 `never another connection's agent` 改为 `it never *kills* another connection's agent (it only drops the registration entry for ids this connection holds a key for — see the session_id-sharing caveat below)`。这样既保住 B2 的**真**内核（不杀），又与括号的缺口2自洽。

**判定影响**：**不据此判 FAIL**，理由三条（并明说我**不**背书该句为真）：(a) 它**不改变行为**（§9-1 三重等价已证）；(b) 同 sid 的后果在**紧邻下一句**已披露，读者连读不会被误导到"没有附带影响"；(c) 编排方本轮已声明"再发现的断言问题**只报不改**、记入账本交用户"。**故它作为"残留文档缺陷"记入账本**（我把订正词给出，供你记）；**我的 PASS 不覆盖这句措辞**。

### §9-5 其它断言式注释（**只报不改**，非穷举）

按你的第 6 条，我对 `ws.py`（300–1100 行）里带强量词/断言词的注释做了枚举，命中 **26 条**（`always/never/only/must/no longer/exactly/every/all/removed/no-op/lockstep/subset/guarantee`）。**我未逐条穷举**（时间所限，如实说明），挑了**变更邻域里最具承载力的 2 条**实读核对：

| 位置 | 断言 | 结论 |
|---|---|---|
| `ws.py:834-846` | "a prompt that lands while this session is already streaming is *refused*, never killed … **The guard must sit BEFORE the build/reuse block below**" | **真**：`847 if new_session_id in _streaming_sessions:` 的判空守卫在 847，构建/复用块在 855+ ⇒ 守卫确在其**前** |
| `ws.py:933-937` | "Claimed here, not next to the busy guard above: an exception while building the agent must not leave the session marked as streaming forever" | **真**：`_streaming_sessions` 的写入**仅** `937 _streaming_sessions.add(...)`（全仓仅 847 判空 / 937 写 / 1004 discard 三处）⇒ 确实在构建块**之后**才登记 |

**未穷举的 24 条**：不作任何真假背书。**建议**编排方在账本里记成"P11 文件内尚有 26 条强断言注释，已核 2 条（均真），余未核"。

### §9-6 纪律与副作用（本轮）

- **未跑第二次 pytest**；真实库**未再被写**（§7-2 的 FINAL 指纹仍 `6bbd0fbe…`，sessions 175 / messages 2504）。**A8/V7 沿用**。
- **未重跑 A5**（修复前字节未变）；其余行为判据按**三重等价**沿用（依据已写明，非重跑）。
- 只读仓库：**未改**任何仓库文件（本轮只**追加**本报告 §9；未回改 §0/§1-2/§7-1/§8）；`session_runtime.py` 一族未读未改未 import；未跑 `build_all.py`（含 `--help`）/ `npm run build` / `step_deploy()`；未打印 `.env`/`settings.json`/`sessions.db` 正文；未 kill 任何非我启动的进程（PID 11084 未动）。
- 临时文件：`C:/Users/user001/AppData/Local/Temp/p11v/comment_proof2.py`（本轮新增）；仓库内零临时文件。
- 副作用：一次 `import`（`sys.dont_write_bytecode=True`）+ 两次行为现场复跑（临时目录 / 临时库 / 同进程 / 结束即退）⇒ **真实库零写入**、`logs/` 零新增、无新增仓库文件；`git status --porcelain` 仍 **35** 行。

### §9-7 交回编排方（最终）

- **应冻结并提交的 blob：`14608ff73c26b4aadf044e9d54ccf10e84f4a821`**；请按本节三口径复算（①`60028`/`df0de924…` ②`58875`/`e8cad106…` ③`14608ff7…`）。
- 记入账本（本轮**不再改字节**）：① §9-4 的 **B2 措辞**（`never another connection's agent` 按字面为假、与紧邻括号矛盾；订正词已给）；② §9-5 的"24 条未核强断言注释"；③ `your_agent/service/ws.py.txt` **迁移镜像仍过期**（相对最新版又差一版；**从它还原会原样复活升级 #31**）；④ §5-4-II 的重建失败残留泄漏（现已由新注释就地披露）。
- **我不再要求任何进一步改动**；本判定即终判。

### §9-8 全局判定依据（针对 blob `14608ff7…`）

> **本判定针对 blob `14608ff73c26b4aadf044e9d54ccf10e84f4a821`**（磁盘 `60028` / `df0de92446199aef8181e7e753c3ee53a7f7b15b14114f813f3a125ec788f2b2`；LF `58875` / `e8cad106130aaf6519582abd818ea3b15e6e929d9bae5d71496b11cfd1cde23c`）。链路：`cdd2338…`（原修复）→ `6a8bc513…`（§8 第一次订正）→ `14608ff7…`（本节第二次订正）；三次之间均由**三重等价**（AST + 非注释 token 流 + 字节码）衔接，且每次都以"反向替换 → 重建上一版指纹 MATCH"证明被改动**只是注释**。
>
> 重验口径（按我上轮自定的口径）：**V9 三口径 + A1 + A2/A3/A10/V5 的 AST 计数**（行号已重读：`set_active_agent` = **1151**）**+ 行为现场复跑 A4（另加 V3）**，其余判据**按三重等价沿用并已写明依据**。**A1–A10 全部仍满足。**
>
> 本轮新增的实质工作是**证伪两处新注释**：注释 A 的 **⊆ 断言成立**（穷举 + 对 928 的独立复核；唯一字面反例 `1131→1132` 不可观测，我判定不构成缺陷）；注释 B 的 **B1 真、B3 两句准确、B2 按字面为假**（与其紧邻括号自相矛盾 —— 它是"不杀"为真、"不摘"为假的措辞含糊，**我的 PASS 不背书该句为真**，已按你的"只报不改"记入账本并给出订正词）。
>
> **结论：这一版修复（作用域修正）成立，判别力证据（A4/A5 成对 + 变异体）成立，五类假绿陷阱逐条排除，注释订正未改变任何可执行语义。** 残留项（B2 措辞、24 条未核注释、过期 `.txt` 镜像、重建失败窄缺口）均为**非阻塞**的文档/外围缺陷，已逐条列出。

## §10 追加：第三次注释订正后的重验（终审 · 冻结版）

### §10-0 本轮范围与依据（我自己的裁决）

编排方解冻**一次**并重写了 teardown 段落的后半（行 1134–1152，其自述措辞）：把 §9-4 中被我证伪的 `never another connection's agent` 换为 **id 作用域**表述 + 一份**显式披露同 sid 值归属**的括号。本节四件事全部用**我自己的脚本与读数**完成（不引用其数字，仅在其读数与我的并列处注明差异）。

依据链：`cdd2338…`（原修复）→ `6a8bc513…`（§8 订正一）→ `14608ff7…`（§9 订正二）→ **`b4ffb280…`（本节订正三）**；每步均以"反向替换 → 重建上一版**三口径全中**"钉死，再以**三重等价**证明改动只是注释。

### §10-1 独立「仅注释」证明 v3（脚本 `comment_proof3.py`，我自写）

只把该段（`# F-3 was:` 起 … 到 `for _sid in _owned_sessions:` 前的最后一行 `# the agent that entry holds …`）反向替换回 §9 版本文本；段落 **19 行 → 16 行**。fail-closed：任一指纹不中即 `NOT_PROVEN`。

| 重建对象 | 我实测 | = §9 三口径？ |
|---|---|---|
| 磁盘字节 sha256 | `df0de92446199aef8181e7e753c3ee53a7f7b15b14114f813f3a125ec788f2b2` | **MATCH** |
| LF 归一 sha256 | `e8cad106130aaf6519582abd818ea3b15e6e929d9bae5d71496b11cfd1cde23c` | **MATCH** |
| 重建字节的 `git hash-object` | `14608ff73c26b4aadf044e9d54ccf10e84f4a821` | **MATCH**（= §9 blob） |

**绑定力**：重建串同时命中磁盘 / LF / blob **三口径** ⇒ 重建串**就是** §9 已验的字节串；且本段与旁边那段（注释 A，⊆ 论证）**只有一段被替换**，故注释 A 亦连带被证明**字节未动**（§8/§9 对其的核对**不需重做**）。三点合起来使下面的比较**有约束力** —— 不是"拿改写版跟改写版比"。

### §10-2 三重等价（AST / 非注释 token 流 / 字节码）

| 口径 | 我实测 | 结论 |
|---|---|---|
| `ast.dump(..., include_attributes=False)` | 相等 | 结构同 |
| 节点普查（`Counter`） | 相等 | 同 |
| 非注释 token 流（去 COMMENT/NL/INDENT/DEDENT/NEWLINE/ENCODING） | 相等，**4530** token | 词法同 |
| 编译字节码（除 `co_firstlineno/co_linetable/co_lnotab/co_lines/co_positions/co_exceptiontable`） | 相等，**我计得 code object = 26** | 机器码同 |
| 行级 diff | `replace: -9 +12`，**非注释改动行 = 0** | 改的只是注释 |

`VERDICT = COMMENT_ONLY`。**code object 口径差异如实声明**：我计得 **26**，编排方报 24 —— 两边脚本的递归/计数口径不同（我按 `co_consts` 树**逐对象递归**，含模块码对象与内嵌 lambda/生成器码对象），但 `(a)(b)(c)` 三态的**相等结论一致**，不改变判定。此差异在 §8/§9 亦同样存在，属**口径**而非**证据**差异。

### §10-3 句子级证伪（在我复现的新字节上逐句读，附「若为假会看到什么」）

被测句（行 1144–1152，字面）：

> The loop below calls set_active_agent(sid, None), which only pops the registration entry and never kills a subprocess: every id this connection still holds a key for is dropped, and nothing outside that set is touched. (Two narrow gaps, both out of scope here: an id already popped from all three tables by a failed rebuild is out of reach, so its stale entry survives the disconnect; and when two connections share one session_id they share the entry, so either teardown pops it — and the agent that entry holds may be the other connection's.)

**① 「never kills a subprocess」→ 我真判为【真】，判据带先行语。**
先行语是紧前的 `set_active_agent(sid, None)`：`models_router.py:75-82` 的 2 参调用、`agent is None` 分支**只有** `_active_agents.pop(session_id, None)` + 一行 `logger.info`，**无 `kill_agent_subprocess`**；ws.py 全文件对 `clear_active_agent` 的 AST 调用/引用/别名 = **0/0/0**（代码级），故 teardown 路径**没有杀进程的入口**。
- **若为假会看到什么**：`models_router.py` 的 `agent is None` 分支里出现 `kill_agent_subprocess(...)`；或 ws.py 的 finally 内出现 `clear_active_agent()` / 任何 kill（AST 计数 > 0）；或现场 A4 里另一连接的 subprocess 被终止。以上三条**均未出现** —— 实测 `B_survived=true, B_killed=false`（§10-5）。

**② 「every id this connection still holds a key for is dropped」→ 我真判为【真】（后置条件）。**
`_owned_sessions`（1124）在清表（1131–1133）**之前**取 `set(agents)|set(agent_models)|set(agent_creds)` 的并集；1133 之后连接**已不再持有任何键**，故"仍持有键"的集合就是 1124 快照，而循环（1153）逐 id 调 `set_active_agent(_sid, None)` → `pop(k, None)`（幂等、绝不抛）⇒ 快照里**每个 id 都被摘除**。
- **若为假会看到什么**：1124 与 1153 之间三表被写入新键（三表是 `create_ws_router` 闭包内的**局部** dict，Agent 对象拿不到它们，`__aexit__` 无法往里加键）；或循环对 `_active_agents` 之外另有余量（无）；或 `pop` 能抛（`dict.pop(k, None)` 不会）。均未出现。
- **措辞松处（非假）**：`still holds a key for` 按字面是"（循环时）仍持有"，而 1133 之后其实一个都不持有了；该句**载荷**确实是"1124 快照里每个 id 都被摘" —— 两种读法皆真，只是时态略松。

**③ 「nothing outside that set is touched」→ 我真判为【真】（对登记表 id 作用域）。**
循环体仅 1154 一行，键取自 `_owned_sessions`（1153 迭代头），对 `_active_agents` 的**唯一**写入就是这些 `pop`；`_active_agents` 无其它触点。
- **若为假会看到什么**：循环头改成直接迭代 `_active_agents` / 调 `clear_active_agent()`（会摘集合外的键）；或循环体出现第二行语句；或 `set_active_agent` 的 None 分支**遍历**整表（它其实是 keyed `pop`）。均未出现（AST：teardown 区内 `set_active_agent` 仅 **1** 处、`nargs=2`、`second_is_None=True`，位于 **1154**）。
- **bounded 说明**：本句"set"指**登记表的 id 集合**，"touched"限**登记表** —— 这正是 §9-4 矛盾被消解的关节点（见 ④）。

**④ 主句与括号**是否仍自相矛盾 → 我判为【矛盾已消解】。
旧措辞 `never another connection's agent` 与同 sid 事实**直接冲突**（同 sid 时该 entry 可能载着别人的 agent，摘它就是动了"别人的 agent"）。新主句改为 **id 作用域**（`nothing outside that set is touched`），而同 sid 的那个 id **本来就在 `_owned_sessions` 里**（两连接写的是同一键）⇒ 摘它属于"集合内"，与主句**不冲突**；括号随后**显式**承认"该 entry 载的 agent 可能是另一连接的"。两者现在说的是同一件事的一致两面。
- **若为假（即若仍矛盾）会看到什么**：主句保留 `never another connection's agent`（没有）；或括号把后果说成"摘了集合外的 id"（没有，它说的是**集合内**共享键的值归属）；或主句声称"完全无附带影响"而括号说"有"（现在主句不声称零影响，只声称 id 作用域）。三条**均未出现** ⇒ **矛盾已消解，且本次订正针对的恰是我在 §9-4 指出的那一条。**

**小结：① ② ③ ④ 四句我均未发现【已知为假】的断言** ⇒ 按 #31 先例**没有**"必须再修"的项。

### §10-4 不精确项（**只报不改**）

非"已知为假"，仅精确度/措辞，按编排方"先只报告"的规则列出：

| # | 位置 | 不精确 | 性质 |
|---|---|---|---|
| 1 | `ws.py:1144`（及同族 `1123`） | 散文写 `set_active_agent(sid, None)`，字面调用是 `set_active_agent(_sid, None)`（形参名 `sid` / 局部名 `_sid`） | 命名不一致，读者可辨；**非假** |
| 2 | `ws.py:1145` | `only pops the registration entry` 略去该分支**还会**发一行 `logger.info("set_active_agent=clear …")`（`models_router.py:82`） | 省略式表述；**非假**（"only … entry"指对登记表的净效果） |
| 3 | `ws.py:1146` | ② 的时态松处（`still holds a key for`） | **非假** |
| 4 | `ws.py:1134-1137` | 首句 `# F-3 was:` 保留历史陈述 | 历史注记，与现状无冲突；**非假** |

四条**均不阻塞**，按规则记入遗留清单（本轮不再开一轮）。

### §10-5 新字节上的重验（沿用依据 = 「三重等价，不是重跑」）

- **V9 三口径（新）**：磁盘 `60278` / `acd22bdb72cc17a807dfdd259d30a2e7c5e89cb5112a7c6f9160189c0fa51c58`；LF `59122` / `d20a3b0d85cc3002bd957cea587664d63b7f506fbe279d9566606505401c9b2f`；`git hash-object` = **`b4ffb280c60f3fbd65eccc1babf8bae4fd47f1e3`**；CRLF 行 = **1156**；相对 §9：磁盘 **+250 B**、LF **+247 B**、行 **+3**。
- **A1**：`py_compile` 到**临时** cfile OK（51567 B）+ `import` OK（`your_agent.service.ws.create_ws_router`）；`sys.dont_write_bytecode=True` ⇒ 仓库零新增 `.pyc`。
- **A2/A3/A10 + V5（AST，新行号）**：`agents` 模块级赋值**无**；全量赋值仅 `(325, 8)`；teardown 区内 `set_active_agent` = **1** 处，`set_active_agent(_sid, None)` @ **1154**，`nargs=2`、第二参 `ast.Constant(value=None)`；`_owned_sessions` 定义 @ **1124**、迭代 @ **1153**；teardown region = **1110..1154**；`clear_active_agent` AST 调用/引用/别名 = **0/0/0**（子串亦 0，但**判据以 AST 为准** —— 子串 0 无法区分"无调用"与"调用仍在但注释被改写"；反向自证在 `git show 69fd1eb` 副本上**两读数均 >0**，见 §1 V5 / §4）。
- **行为现场复跑（我选 A4，与前两轮同一条，便于纵向对照）**：新字节（`bytes=59122 sha256=d20a3b0d…`）下 `SUMMARY {"B_survived": true, "B_killed": false, "B_frames_after_disconnect": 42, "active_only_B_left": true}` ⇒ 一连接 teardown 不杀他连接、他连接继续收帧、`_active_agents` 只剩 B。**A4 仍绿。**
- **其余行为判据（A5/A6/A7/A8/A9/V2/V3/V4/V6/V7）按三重等价沿用**（依据已写明，非重跑）；**A5 负控制**依赖的是 `69fd1eb` 修复前字节（未变），故不重跑。

### §10-6 纪律与副作用（本轮）

- 只读仓库：**未改**任何仓库文件（本轮只**追加**本报告 §10；**未回改** §0/§1-2/§7-1/§8/§9）；`session_runtime.py` 一族未读未改未 import；未跑 `build_all.py`（含 `--help`）/ `npm run build` / `step_deploy()`；未打印 `.env`/`settings.json`/`sessions.db` 正文；**未 kill 任何进程**。
- **未跑第二次 pytest**；真实库**未再被写** —— 我本轮独立复核：`sessions.db` sha256 = `6bbd0fbeaa9e7e9ee250178a90af60950357030c1a0862f7104475c5f12c1669`（只读 `mode=ro` + `PRAGMA query_only=1`），sessions **175** / messages **2504** / max_message_id 2505 ⇒ 与 §7-2 / §9-6 一致。
- 临时文件：`C:/Users/user001/AppData/Local/Temp/p11v/comment_proof3.py`（本轮新增）；`ws_round3_rebuilt.py` 用完即删；仓库内**零**临时文件。
- 副作用：一次 `import` + 一次 A4 现场复跑（临时目录 / 临时库 / 同进程 / 结束即退）⇒ **真实库零写入**、`logs/` 零新增；`git status --porcelain` 仍 **35** 行（14 `M` + 21 `??`，我本轮独立复核）。

### §10-7 交回编排方（终判）

- **应冻结并提交的 blob：`b4ffb280c60f3fbd65eccc1babf8bae4fd47f1e3`**；请按本节三口径复算（①`60278`/`acd22bdb…` ②`59122`/`d20a3b0d…` ③`b4ffb280…`）。
- 记入遗留清单（**本轮不再改字节，我不再要求任何进一步改动**）：① §10-4 的四条措辞不精确（`sid`/`_sid`、`only pops` 略去 `logger.info`、②时态松处、历史注记）；② §9-5 的"24 条未核强断言注释"；③ `your_agent/service/ws.py.txt` 迁移镜像**仍过期**（从它还原会原样复活升级 #31）；④ §5-4-II 重建失败窄缺口（现已在注释内就地披露）。
- **§9-4 的 B2 已知为假句（`never another connection's agent`）本轮已被消除**（改为 id 作用域 + 括号披露其真后果）；因此 §9-4 中"我的 PASS 不覆盖该句措辞"的**保留条件解除**。

### §10-8 全局判定依据（针对 blob `b4ffb280…`）

> **本判定针对 blob `b4ffb280c60f3fbd65eccc1babf8bae4fd47f1e3`**（磁盘 `60278` / `acd22bdb72cc17a807dfdd259d30a2e7c5e89cb5112a7c6f9160189c0fa51c58`；LF `59122` / `d20a3b0d85cc3002bd957cea587664d63b7f506fbe279d9566606505401c9b2f`）。链路四步 `cdd2338…`→`6a8bc513…`→`14608ff7…`→`b4ffb280…`，每步均由**反向替换 → 重建上一版三口径全中** + **三重等价**衔接，且每次改动均为**纯注释**（非注释 token 流与字节码不变）。
>
> 重验口径：**V9 三口径 + A1 + A2/A3/A10/V5 的 AST 计数（新行号已报）+ 行为现场复跑 A4**，其余判据按三重等价沿用（依据已写明，非重跑）。**A1–A10 全部仍满足。**
>
> 本轮实质工作：**逐句证伪新注释的四个断言（① ② ③ ④），四句我均判为真，未发现新的"已知为假"断言**；与括号的自相矛盾（§9-4）**已消解**；仅余四条**非假**的措辞不精确，按规则记入遗留清单、不据此判 FAIL。
>
> **结论：这一版修复（作用域修正）成立，判别力证据（A4/A5 成对 + 变异体）成立，五类假绿陷阱逐条排除，第三次注释订正未改变任何可执行语义，且消除了上一轮唯一的已知假句。** 残留项均为**非阻塞**的文档/外围缺陷，已逐条列出。**准予按 ① 三口径提交并冻结。**

## 判定：PASS