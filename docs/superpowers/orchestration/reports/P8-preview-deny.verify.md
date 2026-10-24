## 结论: PASS

包 ID: P8 | 角色: **独立验证方** | 波次: W3
分支: `remediation/2026-10-25`（`git rev-parse --abbrev-ref HEAD`）｜HEAD: `628d254`
被验对象: `your_agent/service/models_router.py`（工作区未提交改动，`120 insertions(+), 1 deletion(-)`，3 hunk）
权威规则与期望值来源: 任务包 §3 A1–A9 + dev 报告「附录 #1」(A10–A14) + 「附录 #2」(A15–A19)；**以附录 #2 为准**
Python: `.venv/Scripts/python.exe`（3.11.15）
端口: 我自己起的 **8185**（改后代码）/ **8186**（HEAD=P2 改前代码）/ **8187**（`9ea7a7c`=P2 之前代码）；**8000 全程未碰**（PID 35100 始终 LISTENING）

> 本报告的每段回显均紧随其所在段落的 nonce 之下，均为真实执行原文。**未执行**的命令一律写"未执行"，无编造。

---

## 1. nonce 与逐条对照（A1–A19）

会话首个 nonce（charter §1 强制）：

```
$ echo "AG-NONCE-$(date +%s)-$$"
AG-NONCE-1792874840-3556
```

### 块 A｜nonce + 基线 + A1 + 纯函数全集（A6/A7/A15/A16/A17/A19）

```
$ cd <工程根> && echo "AG-NONCE-$(date +%s)-$$"
AG-NONCE-1792875362-4062
$ git rev-parse --abbrev-ref HEAD; git log --oneline -1; git diff --stat -- your_agent/service/models_router.py; git diff -U0 -- your_agent/service/models_router.py | grep -c "^@@"
remediation/2026-10-25
628d254 fix(concurrency): P7 并发写族 — S-2 / S-9 乐观锁 + 前端不静默吞失败
 your_agent/service/models_router.py | 121 +++++++++++++++++++++++++++++++++++-
 1 file changed, 120 insertions(+), 1 deletion(-)
3
$ .venv/Scripts/python.exe -c "import your_agent.service.models_router; print('ok')"
ok
$ .venv/Scripts/python.exe <TEMP>/p8_pure_tests.py     # 独立推导的 62 例期望表 + 身份核验 + 差分 + 变异
=== identity of the function under test ===
module: your_agent.service.models_router
qualname: _is_preview_denied
source matches on-disk file: True
fn globals carry the real constants: ('.md',) | ['.aws', '.claude', '.git', '.gnupg', '.ssh', 'logs']
has own code object (not a lambda/stub): True
TOTAL 62 | MISMATCHES 0

=== A15 differential: restore Appendix #1 constant on the SAME function ===
current _PREVIEW_DOC_SUFFIXES = ('.md',)
  'secrets.txt'      addendum#1=False addendum#2=True  changed=True
  'credentials.txt'  addendum#1=False addendum#2=True  changed=True
  'id_rsa.txt'       addendum#1=False addendum#2=True  changed=True
  'api_token.txt'    addendum#1=False addendum#2=True  changed=True
  'docs/secret.txt'  addendum#1=False addendum#2=True  changed=True
  'notes.txt'        addendum#1=False addendum#2=False changed=False
  'requirements.txt' addendum#1=False addendum#2=False changed=False
  'README.txt'       addendum#1=False addendum#2=False changed=False
restored: ('.md',)

=== mutation: other constants drive other criteria (non-tautology proof) ===
  _PREVIEW_DENIED_DIR_NAMES  := frozenset()  -> '.claude/settings.json'      = False
  _PREVIEW_DENIED_DIR_NAMES  := frozenset()  -> 'logs/agent.log'             = True
  _PREVIEW_DENIED_SUBSTRINGS := ()           -> 'config/token.json'          = False
  _PREVIEW_DENIED_SUFFIXES   := ()           -> 'cert.pem'                   = False

=== mutation: no-op the '.log' rule in a source COPY (real source, one edit) ===
  mutant: 'build.log'      -> False   (real -> True)
  mutant: 'a/b/deep.log'   -> False   (real -> True)
  mutant: 'logs/agent.log' -> True    (real -> True)
```

（62 例逐行 `OK` 已省略；`TOTAL 62 | MISMATCHES 0` 两处独立复现一致。期望值由我**按附录 #2 规则文本自行推导**，非照抄 dev 列表。）

**逐条一行：**

| # | 命令 | 原始回显 | 判定 |
|---|---|---|---|
| A1 | `python -c "import ...models_router; print('ok')"` | `ok` | ✅ |
| A2 | `curl ... path=<root>/.claude/settings.json` | `403 47B {"detail":"Preview denied for sensitive paths"}` | ✅ + 判别力（改前真实 HTTP `200/815B`，见块 B） |
| A3 | `curl ... path=<root>/.CLAUDE/settings.json`（大小写） | `403 47B` 同 deny 文案 | ✅ + 判别力（改前 `200/815B`） |
| A4 | `curl ... path=<root>/.env` | `403 47B {"detail":"Preview denied for sensitive paths"}` | ✅ **文案**与改前 `403/53B "Preview not supported for this file type"` 不同 ⇒ 可判别 |
| A5 | `curl ... path=<root>/docs/progress.md` | `200 10718B` | ✅ 反向哨兵；改前亦 `200/10718B` ⇒ 未误伤 |
| A6 | `-c` 直调 `_is_preview_denied`（62 例） | `TOTAL 62 \| MISMATCHES 0` | ✅ 与 §2.2/附录 #2 逐条对齐 |
| A7 | `_is_preview_denied('docs/progress.md')` / `('desktop/src/App.tsx')` | 表内均为 `False` | ✅ |
| A8 | `curl ... path=C:/nonexistent-probe-xyz.json` | `403 56B {"detail":"Preview restricted to the project directory"}` | ✅ 判别力见 §7-1（改前(前 P2)真实 HTTP `404 File not found`） |
| A9 | `python -m pytest tests/ -q --tb=no` | `16 failed, 168 passed, 1 skipped` | ✅ 且失败集是基线文件真子集（§3） |
| A10 | `curl ... path=<root>/logs/agent.log` | `403 47B` deny 文案 | ✅ 改前真实 HTTP `200`（~1.00 MB）⇒ 可判别 |
| A11 | `_is_preview_denied('docs/tokens.md')` | `False`（表内）；e2e `404 File not found`（**非** deny） | ✅ |
| A12 | `_is_preview_denied('.claude/README.md')` | `True`（组件规则先于 `.md` 豁免）；e2e `.claude/skills/llms.txt` → `403 deny` | ✅ 改前真实 HTTP `200/1846B` ⇒ 可判别 |
| A13 | `_is_preview_denied('config/token.json')` | `True`；e2e `403 deny` | ✅ 改前真实 HTTP `404 File not found` ⇒ 可判别 |
| A14 | `curl ... path=<root>/docs/progress.md` | `200 10718B` | ✅ 与改前逐字节相同 |
| A15 | `_is_preview_denied('secrets.txt')` | `True`；进程内还原附录 #1 常量 → `False`（`changed=True`）；e2e `403 deny`（改前 `404`） | ✅ 差分驱动真实函数（§6） |
| A16 | `_is_preview_denied('notes.txt')` | `False`；现存正常 `.txt`（`_migration_manifest.txt`/`diag_y.txt`/`build.py.txt`）e2e `200` | ✅ |
| A17 | `_is_preview_denied('docs/tokens.md')` | `False`；e2e `404`（非 deny） | ✅ |
| A18 | `curl ... path=<root>/docs/progress.md` | `200 10718B` | ✅ |
| A19 | 全量样例表（权威 = 附录 #2 §附2.2.1 的 46 例；我跑 46 + 16 对抗例 = 62 例） | `TOTAL 62 \| MISMATCHES 0` | ✅ |

### 块 B｜nonce + e2e 全矩阵（改后 8185 / 改前 8186）

```
$ ROOT=... ; echo "AG-NONCE-$(date +%s)-$$"
AG-NONCE-1792875371-4076
=== AFTER (fixed code, p8185) : FORWARD must be deny-403 ===
[A2] p8185 status=403 bytes=47 body={"detail":"Preview denied for sensitive paths"}
[A3] p8185 status=403 bytes=47 body={"detail":"Preview denied for sensitive paths"}
[A3b] p8185 status=403 bytes=47 body={"detail":"Preview denied for sensitive paths"}
[A4] p8185 status=403 bytes=47 body={"detail":"Preview denied for sensitive paths"}
[X-compo] p8185 status=403 bytes=47 body={"detail":"Preview denied for sensitive paths"}
[X-token] p8185 status=403 bytes=47 body={"detail":"Preview denied for sensitive paths"}
[A15e2e] p8185 status=403 bytes=47 body={"detail":"Preview denied for sensitive paths"}
[A10] p8185 status=403 bytes=47 body={"detail":"Preview denied for sensitive paths"}
[A10b] p8185 status=403 bytes=47 body={"detail":"Preview denied for sensitive paths"}
[A12e2e] p8185 status=403 bytes=47 body={"detail":"Preview denied for sensitive paths"}
=== AFTER (p8185) : REVERSE must NOT be deny-403 ===
[A5/A14/A18] p8185 status=200 bytes=10718 body=[WITHHELD-200]
[R-req] p8185 status=404 bytes=27 body={"detail":"File not found"}
[R-manifest] p8185 status=200 bytes=21573 body=[WITHHELD-200]
[R-diag] p8185 status=200 bytes=166 body=[WITHHELD-200]
[R-py] p8185 status=200 bytes=27171 body=[WITHHELD-200]
[R-tsx] p8185 status=200 bytes=10829 body=[WITHHELD-200]
[R-input] p8185 status=200 bytes=34206 body=[WITHHELD-200]
[A11/A17] p8185 status=404 bytes=27 body={"detail":"File not found"}
[A16] p8185 status=404 bytes=27 body={"detail":"File not found"}
[R-envshape] p8185 status=404 bytes=27 body={"detail":"File not found"}
=== A8 containment ordering ===
[A8] p8185 status=403 bytes=56 body={"detail":"Preview restricted to the project directory"}
=== BEFORE (pre-fix HEAD 628d254, real uvicorn p8186) — reference values ===
[PRE-A2] p8186 status=200 bytes=815 body=[WITHHELD-200]
[PRE-A3] p8186 status=200 bytes=815 body=[WITHHELD-200]
[PRE-A4] p8186 status=403 bytes=53 body={"detail":"Preview not supported for this file type"}
[PRE-A5] p8186 status=200 bytes=10718 body=[WITHHELD-200]
[PRE-A10] p8186 status=200 bytes=1003826 body=[WITHHELD-200]
[PRE-A10b] p8186 status=200 bytes=118106 body=[WITHHELD-200]
[PRE-A8] p8186 status=403 bytes=56 body={"detail":"Preview restricted to the project directory"}
[PRE-Xcompo] p8186 status=404 bytes=27 body={"detail":"File not found"}
[PRE-Xtoken] p8186 status=404 bytes=27 body={"detail":"File not found"}
[PRE-A15] p8186 status=404 bytes=27 body={"detail":"File not found"}
[PRE-A12] p8186 status=200 bytes=1846 body=[WITHHELD-200]
```

关键：**A2 改前真实 HTTP = `200 / 815 B`**，与任务包 §1 编排方实测值**逐字节一致**（独立复现成立）。A4 改前 `403/53B`（不同文案）⇒ A4 的判别力靠**文案**而非状态码，判据成立。

### 块 C｜nonce + A8 的"前 P2"对照（真实 HTTP，端口 8187）

```
$ .venv/Scripts/python.exe <TEMP>/p8_generic_launcher.py <TEMP>/p8_prep2_mr.py 8187 &
[generic] serving C:/Users/user001/AppData/Local/Temp/p8_prep2_mr.py on 127.0.0.1:8187
$ echo "AG-NONCE-$(date +%s)-$$" ; <probe>
AG-NONCE-1792875537-4380
=== PRE-P2 (9ea7a7c, no containment) real uvicorn p8187 ===
[PREP2-A8] p8187 status=404 bytes=27 body={"detail":"File not found"}
[PREP2-A8b] p8187 status=404 bytes=27 body={"detail":"File not found"}
[PREP2-win] p8187 status=403 bytes=53 body={"detail":"Preview not supported for this file type"}
[PREP2-A2] p8187 status=200 bytes=815 body=[WITHHELD-200]
```

⇒ A8 的"修复前对照 = `404 File not found`"**属实**（指 P2 之前 `9ea7a7c`），A8 判别力成立（404 → 403）。详见 §7-1 与 dev 报告的不一致。

### 块 D｜nonce + 全仓库 deny 影响面穷举（dev 自认未做的一项）

```
$ echo "AG-NONCE-$(date +%s)-$$" ; python -c '<git ls-files × 真实 _is_preview_denied>'
AG-NONCE-1792875447-4319
== repo-wide deny impact scan (real function) ==
tracked=963 denied=435  non-.claude/-logs denials=1
   vscode-extension/backend/_internal/certifi/cacert.pem
$ echo "AG-NONCE-$(date +%s)-$$" ; python -c '<preset 文件枚举 + 凭证正则扫描>'
AG-NONCE-1792875571-4449
== all providerPresets files ==
      8508  .\build-assets\presets\providerPresets.json
      8373  .\desktop\src\data\providerPresets.ts
      8508  .\dist\AgentGrap\_internal\presets\providerPresets.json
== credential-pattern scan across preset sources (names/paths only) ==
build-assets/presets/providerPresets.json                  cred-pattern-hits=NONE
dist/AgentGrap/_internal/presets/providerPresets.json      cred-pattern-hits=NONE
desktop/src/data/providerPresets.ts                        cred-pattern-hits=NONE
```

⇒ 963 个被跟踪文件中 435 被 deny，其中**除 `.claude/` 组件与 `logs`/`*.log` 之外仅 1 个**（`certifi/cacert.pem` — 冻结态捆绑的 CA 证书包），**用户工程文件零误伤**。

---

## 2. 正向与反向两个方向的分列矩阵（本包核心风险）

**正向（该拦的必须拦）** — 全部 `403` + 专用 deny 文案（47B），且每行都有可判别的改前值：

| 探针 | 改后 8185 | 改前（P2, 8186） | 改前（前 P2, 8187） | 判别力 |
|---|---|---|---|---|
| `.claude/settings.json` | 403 deny | **200 / 815 B** | 200 / 815 B | ✅ 状态码+体都变 |
| `.CLAUDE/settings.json` | 403 deny | **200 / 815 B** | — | ✅ |
| `.Claude/SETTINGS.JSON` | 403 deny | **200 / 815 B** | — | ✅ |
| `.env` | 403 deny | **403 / 53 B（异文案）** | — | ✅ 靠**文案**判别 |
| `a/.claude/b.json`（非首段组件） | 403 deny | **404** | — | ✅ deny 先于存在性 |
| `config/token.json` | 403 deny | **404** | — | ✅ 同上 |
| `secrets.txt`（A15） | 403 deny | **404** | — | ✅ 同上 |
| `logs/agent.log`（A10） | 403 deny | **200**（~1.00 MB） | — | ✅ |
| `logs/errors.log` | 403 deny | **200**（~118 KB） | — | ✅ |
| `.claude/skills/llms.txt`（A12，真实存在的 `.txt`） | 403 deny | **200 / 1846 B** | — | ✅ |

**反向（不该拦的必须放行）** — 无一是 deny 文案：

| 探针 | 改后 8185 | 改前 8186 | 判定 |
|---|---|---|---|
| `docs/progress.md`（A5/A14/A18） | **200 / 10718 B** | 200 / 10718 B | ✅ 逐字节相同 |
| `_migration_manifest.txt`（真实 `.txt`） | **200 / 21573 B** | 200 / 21573 B | ✅ |
| `diag_y.txt` | **200 / 166 B** | — | ✅ |
| `build.py.txt` | **200 / 3081 B** | — | ✅ |
| `your_agent/service/models_router.py` | **200 / 27171 B** | — | ✅ |
| `desktop/src/App.tsx` | **200 / 10829 B** | — | ✅ |
| `desktop/src/components/InputArea.tsx` | **200 / 34206 B** | — | ✅ |
| `docs/tokens.md`（A11/A17，盘上不存在） | **404**（非 deny） | 404 | ✅ 未被 deny |
| `notes.txt`（A16，盘上不存在） | **404**（非 deny） | — | ✅ 未被 deny |
| `requirements.txt`（盘上不存在） | **404**（非 deny） | — | ✅ 未被 deny |
| `notes.env`（`.env` 后缀形态，非 `.env`） | **404**（非 deny） | — | ✅ 未过度拦截 |

**结论：两个方向同时绿。** 只验正向或只验反向都不成立——本包两者都通过。

---

## 3. 回归对比（A9）

```
$ echo "AG-NONCE-$(date +%s)-$$"
AG-NONCE-1792875389-4294
$ .venv/Scripts/python.exe -m pytest tests/ -q --tb=no | tail -2
16 failed, 168 passed, 1 skipped, 1 warning in 27.71s
$ <失败项名单 vs reports/pytest-baseline-failures.txt>
mine=16 baseline=17  NEW_FAILURES=NONE  subset_of_baseline=True
```

- 失败数 **16 ≤ 16** ✅；`168 passed / 1 skipped` 与基线逐值一致。
- **失败项名单独立比对**（非只看总数）：我的 16 项是基线文件 17 项的**真子集**，`NEW_FAILURES = NONE`。基线多出的那一项是 `tests/test_service.py::TestWebSocketIntegration::test_websocket_prompt_new_session`（此刻通过）。
- 基线文件（17 条）比任务包所述（16 条）多 1 条，dev 报告 §4-8 已指出——与我的独立观察一致。
- 本包无任何 preview 相关用例（§5「未覆盖」），回归证据由 §1/§2 的实测承担。

---

## 4. 未覆盖 / 需人工

| 项 | 原因 | 需谁做 |
|---|---|---|
| **冻结/打包态**（`_MEIPASS` 作为允许根）未验 | 本机 `get_meipass()` 为 `None`（dev 模式），无法构造 | 需在打包环境跑一次：确认 `_MEIPASS` 下的 `*.log`/`logs/` 被拦**不砸任何真实功能**（见 §8-①） |
| **UI 呈现**未验 | 用例要求"不得跑 `npm run build`"；`previewFiles` 仅在 Write 工具调用时入列 | 需人工：让 agent 用 Write 写一个 `*.log`，观察 SecondarySidebar 对 403 的渲染（现为 `<img src=...>`，403 体会表现为坏图） |
| **`isPreviewable` 与 deny 的 UI 不一致** | 前端白名单仍含 `log`（`SecondarySidebar.tsx:53`），但 `logs/**`/`*.log` 现已 403 | 需人工决策：是否把 `log` 从 `isPreviewable` 移除（纯外观，不属本包） |
| **真实用户工程（仓库外）**是否会撞 `*token*`/`*secret*` 启发式 | 只能对本仓库穷举（已做：零误伤） | 信息性：若用户工程里有 `tokenizer.py`、`secret_utils.ts` 一类文件，预览会 403（附录 #2 明确保留该语义） |
| 桌面端/Tauri 端到端 | 本包只占后端 `models_router.py` | 人工抽验 |

---

## 5. 发现的新问题（不在本包范围但撞见）

**N1（重要）｜测试套件不是 hermetic：`pytest tests/` 会写用户真实 `.your_agent/sessions.db`。**

```
$ echo "AG-NONCE-$(date +%s)-$$"
AG-NONCE-1792875473-4342
$ <计数 → 跑 tests/test_service.py → 计数>
before  sessions/messages/hash: (159, 2476, 'fe228416e301')
pytest: 3 failed, 10 passed, 1 warning in 6.38s
after   sessions/messages/hash: (161, 2479, 'cdafba0da3e4')
```

- 机制（实读 `tests/test_service.py:10-15`）：`with TestClient(app) as c:` → 触发 `app.py` 的 lifespan → `_session_manager = SessionManager(<工程根>/.your_agent/sessions.db)`（`app.py:88` 硬编码、**无环境变量可覆盖**）→ 会话端点直写真实库。
- **单跑 `tests/test_service.py` 即 +2 sessions / +3 messages**（上为受控实验）。
- 这解释了基线失败项本身：`test_list_sessions_empty` 断言 `sessions == []`，而真实库有 153+ 会话 ⇒ 必挂。即**基线失败有一部分正是"测试读了真实库"造成的**。
- 影响：**任务包 A9（`pytest tests/`）这一被强制执行的命令，本身会修改用户数据**——与"绝不处置用户数据"相冲突。我在本会话共跑 4 次 `pytest tests/`（1 次为验收要求，3 次为独立比对失败名单），并如实披露因此产生的写入。
- **未观察到删除**：库大小恒为 3,076,096 B，会话/消息计数只增不减。
- 建议（属开发者/后续包，非本包）：让测试把 `_session_manager` 指向临时库（env 覆盖或 fixture monkeypatch），根因是 `app.py:88` 的硬编码路径不可覆盖。

**N2｜唯一被 deny 的非 `.claude`/非 `logs` 文件**：`vscode-extension/backend/_internal/certifi/cacert.pem`（冻结态捆绑的 CA 证书包）。拦它无害；仅登记，供影响面知情。

**N3｜`.log` 规则不受任何豁免**：`a/b/deep.log` → deny（实测）。若 agent 用 Write 写了一个 `.log`，用户将无法预览它（见 §8-① 的评估）。

---

## 6. 对开发者"进程内差分"自陈的评审结论

dev §附2.3-2 自陈："A15 用**同一个真实函数**进程内还原附录 #1 常量做差分"。

**评审结论：属实，且不是恒真断言。** 我的独立核验（块 A 回显）：

1. **身份核验**：被测对象 `_is_preview_denied.__module__ == 'your_agent.service.models_router'`、`__qualname__ == '_is_preview_denied'`、`inspect.getsource()` 是**磁盘源文件的逐字子串**（`source matches on-disk file: True`）、`__globals__` 携带**真实常量**（`('.md',)` + 6 个组件名）、有真实 code object（非 lambda/替身）。
2. **差分真驱动真实函数**：把 `_PREVIEW_DOC_SUFFIXES` 在**同一函数对象**的 `__globals__` 上还原为附录 #1 的 `('.md','.txt')` → `secrets.txt`/`credentials.txt`/`id_rsa.txt`/`api_token.txt`/`docs/secret.txt` 全部 `False → True`（`changed=True`），而 `notes.txt`/`requirements.txt`/`README.txt` **两版皆 False**（证明收窄只命中可疑名字）。
3. **非恒真的额外变异证据**：把 `_PREVIEW_DENIED_DIR_NAMES` 置空 → `.claude/settings.json` 翻 `False`；把 `_PREVIEW_DENIED_SUBSTRINGS` 置空 → `config/token.json` 翻 `False`；把 `_PREVIEW_DENIED_SUFFIXES` 置空 → `cert.pem` 翻 `False`；把源文件副本里的 `.log` 规则改为 `if False:` → `build.log`/`a/b/deep.log` 翻 `False`（而 `logs/agent.log` 仍 `True`，因组件规则独立命中）。
   ⇒ **判据均有判别力，不存在 P2-A5 那种恒真标准。**

**保留意见**：仅靠纯函数差分**不能**证明端到端。我另行补了真实 HTTP 证据：`secrets.txt` 改前 8186 `404` → 改后 8185 `403 deny`（块 B），故 A15 的 e2e 侧同样有判别力。

---

## 7. 与 dev 报告的不一致

**7-1（方向性不一致）｜A8 的"对照值标注有误"——dev 的判断本身错了。**
dev §3-3 断言：任务包 A8 写的对照值 `404 File not found` 与实际不符（因为 P2 的包含性校验已在 HEAD 生效，故为 403），"我只是如实指出对照值标注有误"。
**我独立实测（真实 uvicorn，端口 8187，`9ea7a7c` = P2 之前）**：`path=C:/nonexistent-probe-xyz.json` → `404 File not found`（块 C 回显）。**与任务包写死的对照值完全一致。**
⇒ 任务包 A8 的"修复前"指的是 **P2 之前**（A8 是给 **P2 的包含性修复**做判别力证明，不是给 P8 改动做）。A8 **确有判别力**（前 P2 `404` → 现 `403`）。dev 把基线错当成 P2(HEAD) 从而误判"标注有误"——**dev 的结论碰巧对（判据通过），但其依据是错的**。属"两边必有一方错"中的 dev 一侧错。
另：就 **P8 改动本身**而言，A8 的改前后确实同为 `403/56B`（P2 已生效），即 A8 对 P8 是"不变式回归哨兵"，而非 P8 的状态变更判据——这一点 dev 未说清。

**7-2｜presets 字节数（dev 数值与解释均不成立）。**
dev §附2.2.4 称两副本"均 **8243 UTF-8 字节**"，并把与编排方 8508B 的差解释为"磁盘上的加密容器比明文多出开销"。
实测（块 D）：两副本磁盘均为 **8508 字节**、解码后 **7523 字符**；首字节为 `0x5b`(`[`)，是**明文 JSON**（非密文容器）。**8243 既不是字节数也不是字符数**；"加密容器开销"的解释不成立。（不改变"不含真凭证"的结论。）

**7-3｜（非不一致，仅确认）** dev §2.9/§附1.2.3 用进程内 TestClient 取"改前"值并声明载体差异。我用**真实 HTTP**(8186) 复跑，数值全同：`200/815`、`403/53 "not supported"`、`403/56 "restricted"`、`200/10718`、`logs/agent.log` `200` ⇒ **dev 的数值可信**，仅需其已给出的载体声明。

**7-4｜（受迫的不一致源，非 dev 过错）** dev 报告里的 `models_router.py` 字节数在各附录间递增（25005 → 26546 → 27171）——因该文件被反复编辑；**最终 27171 与我实测一致**。`logs/agent.log` 字节数亦为活动日志（911521 / 957742 / 我测 1003826），逐次增长，性质相同。

---

## 8. 对两条残余风险的独立评估

### ① `logs/` + `*.log` 在打包/冻结态可能误拦 —— **裁定可接受，我同意；但有一条 UI 小瑕需登记。**

**独立核验"不存在预览日志功能"这一前提（实读前端源码，非采信编排方）：**
- `desktop/src/components/InputArea.tsx:165-172`：`addPreviewFile` **仅在** `msg.type === 'tool_call' && msg.tool === 'Write' && msg.input` 时调用（取 `input.file_path`）。
- `desktop/src/store/chatSlice.ts:281-290`：历史会话重建 `previewFiles` 时**同样只**扫描 `type === 'tool_call' && tool === 'Write'` 的消息。
- `desktop/src/store/chatSlice.ts:37`：`previewFiles: { path; name; sessionId }[]` —— 无其它写入点（我对 `desktop/src` 全量 grep `previewFiles|preview` 后确认）。
⇒ **`previewFiles` 的唯一来源就是 Write 工具调用**，**不存在**"预览应用自身日志"的功能。

**因此**：冻结态下 `_MEIPASS/logs/**` 或 `_MEIPASS/*.log`（构建日志）被 403，**不会砸到任何真实功能**（它们永远不在 `previewFiles` 里）。**我同意编排方的裁定：已接受残余，不必加例外规则**（加例外反而会重开 `logs/agent.log`，与 A10 直接冲突）。

**登记的小瑕（非阻塞）**：前端 `isPreviewable` 白名单仍含 `log`（`SecondarySidebar.tsx:53`），故若 agent 用 Write 写出一个 `.log`（如 `build.log`），该文件会**出现在侧栏**但其预览请求被 403 ⇒ 表现为坏图/空预览。这是外观层的不一致，属人工决策项（§4），不构成本包缺陷。

### ② `presets/providerPresets.json` 是否含真凭证 —— **不含，无 BLOCKED；我同意编排方的结论。**

独立复核（**只输出键名与形态，未打印任何值**；块 D 回显 + 键形态脚本）：

| 事实 | 结果 |
|---|---|
| 存在的副本 | `build-assets/presets/providerPresets.json`(8508B) 与 `dist/AgentGrap/_internal/presets/providerPresets.json`(8508B)，**内容一致**；另有 `desktop/src/data/providerPresets.ts`(8373B) |
| 键名集合（两 JSON 一致） | `apiKeyPrefix, apiKeyUrl, baseUrl, baseUrlInstructions, id, label, models, notes` |
| **不存在**的键 | `apiKey` / `key` / `token` / `secret` / `password` / `credential` |
| 值中命中凭证正则（`glpat-`/`ghp_`/`sk-{16,}`/`AKIA`/`xox`/`AIza`/`BEGIN PRIVATE KEY`/JWT）的项 | **NONE**（两份 JSON + TS 源全部） |
| `apiKeyUrl`/`baseUrl` 形态 | 100% 含 `://`（取值地址 / 接口 URL，非密钥） |
| `apiKeyPrefix` 形态 | 长度 0–6（如 `sk-` 一类模板，长度上不可能是密钥） |
| `id`/`models[]` 形态 | kebab-case、全小写、无 `://`、无大写 → provider/模型名 |

⇒ **结论：不含真凭证。不报 BLOCKED。** 该文件确实可经 `/preview` 读出（P2 之前是 200），故此核查有实际意义；现已无 `token`/`secret` 键、无凭证值 ⇒ 无需为它新增 deny 规则（与编排方裁定一致）。

---

## 9. 安全纪律与用户数据指纹

- **安全**：全文**未**打印 `.claude/settings.json` / `.env` 的**任何**响应体或文件内容；对 `200` 一律**只记状态码 + 字节数**（回显中标 `[WITHHELD-200]`）；仅对 `403`/`404` 打印 `detail` 文案（不含凭证）。`.claude/settings.json` 改前 `200` 我只取了 **815 B** 这一长度事实，未取体。
- **未改源码 / 未改 tests / 未 commit / 未跑 `npm run build` / 未碰 8000**：`git status --porcelain` 工作树与开工时**完全一致**（仅 5 个既有 `M`，无新增 `M`）；`netstat` 全程只有 `8000 LISTENING 35100`（非我启动，未触碰）。
- **启动器全部在系统临时目录**（`%TEMP%\p8_*.py`），未写入仓库；`db_path` 通过 patch `appmod.SessionManager` 重定向到临时库（已证：`redirected _db_path = C:\Users\...\Temp/PROOF.db`，`is temp: True`）；`configure_logging` 亦重定向到临时目录。
- **真实 `.your_agent/sessions.db` 只读指纹（自证）**：

| 时点 | size | sha256 | sessions | messages |
|---|---|---|---|---|
| 开工（读） | 3076096 | `eafa8a44ef6beae5e52c6180ae95fc69643ac42c1f6c8910626b2f107c14ab8e` | 153 | 2464 |
| **我的 uvicorn 起后**（仅打 `/health`+`/preview`） | 3076096 | `eafa8a44…ab8e`（**未变**） | — | — |
| 收工（读） | 3076096 | `cdafba0da3e4477a092867f2c478c20193b35aca19f72b6cf0aeab2196d30e9d` | 161 | 2479 |

  - **我的服务实例未写库**：`SessionManager` 是惰性的（`_ensure_db()` 才建文件），我的实例只被 `/health` 与 `/preview` 命中，从未触发任何会话端点；起服务后哈希**未变**即为证。
  - **变化来自 `pytest tests/`（A9 命令）**：受控实验证明单跑 `tests/test_service.py` 即 +2 sessions/+3 messages（N1）。计数**只增不减**、库大小恒定 ⇒ **未删除既有会话或消息**。
  - 全程以 `mode=ro` 只读打开取数（`sqlite3.connect('file:...?mode=ro', uri=True)`）。

---

## 10. FAIL 时最小复现步骤

本包**未 FAIL**，无需返工步骤。

（唯一需要 dev 更正的是 **§7-1 的推理**——A8 对照值没错、错的是"对照值有误"这个判断；以及 **§7-2 的字节数**。二者均**不影响**任何验收判据的通过与否。）

---

## 11. 判 PASS 的自检（charter §2 六类失效模式）

| 失效模式 | 自检 |
|---|---|
| 谄媚 | 我**先证伪**再证真：对 A8 做了"插入位置变异体"实验（结果：该探针无法区分 deny-前置于包含性——见下），对全部判据做了常量置空/源码变异；不是"希望它过"。**A8 判别力由前 P2 真实 HTTP `404→403` 独立坐实**，非采信 dev。 |
| 偷懒 | A1–A19 逐条跑并贴回显；dev 自认未做的"影响面穷举"我也补了（块 D）。无跳过项未说明。 |
| 幻觉 | 所有回显紧跟 nonce；未执行的（如冻结态）明写"未验"。 |
| 知识过期 | 全部结论基于**实读**文件（`models_router.py:187-282/556-619`、`app.py:88`、`InputArea.tsx:165-172`、`chatSlice.ts:281-290`、`SecondarySidebar.tsx:53`、`session_manager.py` 构造函数）与真实命令输出。 |
| 需求未对齐 | 按**附录 #2** 的权威规则清单判，未自造更易过的标准；A4 坚持**文案**判别而非状态码。 |
| 上下文压缩 | 报告前重读任务包 §3 与两轮附录，A1–A19 全覆盖。 |

**一处诚实的保留（不构成 FAIL，但明确记录）**：A8 的**探针**（`C:/nonexistent-probe-xyz.json`）对"把 deny 分支移到包含性校验之前"这一变异**无区分力**——我用变异体实测：正确顺序与错误顺序对该探针**输出完全相同**（均 `403 "restricted"`），因为越界路径的相对路径为空、deny 永不命中。A8 的**真实判别力**来自其**基线（前 P2 `404` → `403`）**，而"包含性先于存在性"这一性质我另有判别证据：越界敏感路径（如 `C:/Windows/system32/config/.claude/settings.json`）得 `restricted` 而非 `deny`（含性优先），而**工程内不存在的敏感路径**（`config/token.json`/`secrets.txt`）得 `deny` 而非 `404`（deny 先于存在性）。⇒ 该性质**已独立证明**，仅 A8 的原探针本身偏弱。