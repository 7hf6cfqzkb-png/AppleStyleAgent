# P8 · `/preview` 敏感路径 deny-list（SEC-2 族遗留的一半）

## 0. 头部（越界即 FAIL）

| 项 | 值 |
|---|---|
| 包 ID | P8 |
| 波次 | W3（**可与 P3 并行** —— 文件零重叠：P3 占 `ws.py`+`InputArea.tsx`，本包只占 `models_router.py`） |
| 前置依赖 | P2 已交付并已提交（`156cc20`）：`/preview` 已做"工程根包含性"校验 |
| **允许修改的文件白名单** | `your_agent/service/models_router.py`（**仅此一个**） |
| **不得触碰** | 白名单外任何文件；`tests/**`；不 `git commit`；**不 kill 占用 8000 端口的进程**；**不要**跑 `npm run build` |
| Python 解释器 | **`.venv/Scripts/python.exe`** |

## 1. 背景（自包含，全部为编排方实读/实测所得）

P2 修的 SEC-2 只关掉了**"工程根之外"**那一半。**"工程根之内的敏感文件"**这一半仍然敞开，且 P2 的代码注释自己就点出了这个案例名（`models_router.py` 注释原文：*"it happily served anything with a code-ish suffix, so ``path`` could exfiltrate ``.claude/settings.json`` …"*）—— 但它随后只加了"包含性校验"，而 `.claude/settings.json` **就在工程根之内**，故该案例并未被关闭。

**编排方实测（8000 端口，P2 代码，命令与回显原文）**：

```
$ curl -s --get --data-urlencode "path=D:/Users/.../python-agent-project/.claude/settings.json" http://127.0.0.1:8000/preview
[200 815B]   ← 响应体含 "env": {"GITLAB_TOKEN": "glpat-…", "GITLAB_URL": "…"}
$ curl ... path=.../.env
{"detail":"Preview not supported for this file type"} [403 53B]   ← 仅因 .env 无扩展名而"意外"被挡
```

即：`/preview` 目前对**工程根内**任何白名单扩展名的文件一律 200。受影响面包括 `.claude/**`（**实测含活的 GitLab PAT**）、`logs/*.log`、以及任何被跟踪的 `.json`/`.md`/`.py` 等。

**为何必须修（而不是仅记录）**：
1. 这是**活的凭证**，且已实测可经 HTTP 读出；
2. 它**正是本包族（SEC-2）要防的那类文件** —— 修复计划点名 `.claude/settings.json`，只说"限制到工程根"是不够的；
3. 修法小、无产品语义争议（预览功能的用户对象是**用户的工程文件**，不是 agent 配置与日志）。

**不在本包范围（不要顺手做）**：
- 该 token 已被提交进 git 历史（`829f7da`）。**轮换与历史处置属用户决策**，不在代码范围内 —— **不要**改写 git 历史、**不要** `git rm --cached`、**不要**改 `.gitignore`。
- 不要重构 `/preview` 的其它行为（`html`/`text` 分支、`meipass` 允许根均保持不动）。

## 2. 范围

**`models_router.py`（仅 `/preview` 处理函数及其新增的纯函数辅助）**

- 2.1 新增一个**纯函数**（不依赖文件系统，便于直接单测）：
  `_is_preview_denied(rel_path: str) -> bool`
  入参是**相对于命中允许根的 POSIX 风格相对路径**（如 `.claude/settings.json`、`logs/agent.log`）。
- 2.2 判定规则（**必须逐路径分量检查**，不能只匹配首段，否则 `a/.claude/b.json` 会漏）：
  - 任一分量以 `.` 开头且属于敏感集合：`.claude`、`.git`、`.ssh`、`.aws`、`.gnupg`
  - 文件名匹配：`.env` 与 `.env.*`、`*.key`、`*.pem`、`*.p12`、`*.pfx`、`id_rsa*`、`id_ed25519*`、`credentials*`、`*token*`、`*secret*`
  - **大小写不敏感**（Windows 下 `.CLAUDE/SETTINGS.JSON` 必须同样被拒）
- 2.3 在**包含性校验之后、存在性校验之前**插入拒绝判定，命中则 `raise HTTPException(403, detail=<专用消息，须与另外两条 403 文案可区分>)`。
  位置很重要：必须在包含性之后（否则消息会与"越界"混同），在存在性之前（否则不存在的敏感路径会走 404）。
- 2.4 在函数 docstring 里写明：**包含性 ≠ 保密性** —— 工程根内仍含 agent 配置与日志，故需 deny-list。

**关键回归约束**：deny-list **不得**误伤正常预览。`docs/*.md`、`desktop/src/**/*.tsx`、`your_agent/**/*.py` 等用户工程文件**必须仍 200**。

## 3. 验收标准（**开发者无权修改本节**）

> **本节吸取的教训（务必读懂）**：P2 的 A5（`win.ini` → 403）被独立验证方判定为**零判别力** —— 编排方实读确认：修复前 `.ini` 因不在扩展名白名单已返回 403，修复后因包含性校验也返回 403，**状态码恒真**。故本包的每条标准都必须**给出"修复前"的对照值**以证明可判别；**凡只看状态码不足以区分分支的，必须同时断言响应体文案**。

| # | 命令 / 操作 | 期望（唯一值） | 修复前对照 |
|---|---|---|---|
| A1 | `.venv/Scripts/python.exe -c "import your_agent.service.models_router; print('ok')"` | `ok` | — |
| A2 | `curl --get --data-urlencode "path=<工程根>/.claude/settings.json" http://127.0.0.1:<端口>/preview` | **403**，且响应体为**专用 deny 文案**（同时断言两者，不只看状态码） | **200 / 815B** |
| A3 | 同上，`path=<工程根>/.claude/settings.json` 的**大小写变体**（如 `.CLAUDE/settings.json`） | **403** + 专用 deny 文案 | 200（Windows 路径不敏感） |
| A4 | 同上，`path=<工程根>/.env` | **403** + **deny 专用文案** | 403 但文案是 `Preview not supported for this file type`（**不同分支** ⇒ 必须断言文案才能判别） |
| A5 | **反向哨兵（防过度拦截）**：`path=<工程根>/docs/progress.md`（工程内普通 `.md`，确实存在） | **200** 且字节数 > 0 | 200（本项**应恒 200** —— 若为 403 则 deny-list 误伤正常功能，判 FAIL） |
| A6 | 纯函数单测（不写仓库文件，用 `-c` 直接调用）：`_is_preview_denied` 对 `.claude/settings.json` / `a/.claude/b.json` / `logs/agent.log`?（按 2.2 规则定）等样例 | 逐样例给出实际返回值，与 2.2 规则逐条对齐 | — |
| A7 | 反向哨兵：`_is_preview_denied('docs/progress.md')`、`_is_preview_denied('desktop/src/App.tsx')` | **均为 False**（不得误伤） | — |
| A8 | `curl --get --data-urlencode "path=C:/nonexistent-probe-xyz.json" http://127.0.0.1:<端口>/preview` | **403** + `Preview restricted to the project directory`（证明包含性分支仍先于存在性生效，**未被 2.3 的插入位置破坏**） | 404 `File not found`（真判别） |
| A9 | `.venv/Scripts/python.exe -m pytest tests/ -q --tb=no` | 失败数 **≤ 16**（基线 168 passed / 16 failed / 1 skipped；**不得变多**） | — |

A5 与 A2/A3 是**一对反向哨兵**：只做到"拦住敏感文件"可能把正常预览也拦死（A5 变 403）；只保住正常预览则 A2/A3 不成立。两者必须同时绿。

**端口使用**：本包**不要求**你起服务；若能起，用**你自己的空闲端口**（如 8160），**绝不动 8000**（另一验证方可能仍在用）。若评估后必须用 8000，**先报 BLOCKED**。

## 4. 已知风险（必须防）

1. **过度拦截**：deny 规则写太宽（例如直接 deny 所有 `.md`）会毁掉预览功能 → 由 A5/A7 反向哨兵兜住。
2. **只匹配首段**：`a/.claude/b.json` 会漏 → 2.2 要求逐分量。
3. **插入位置错**：若放在包含性校验**之前**，`C:/nonexistent-probe-xyz.json` 的文案会变成"deny"而非"越界"，A8 立刻失败。
4. **大小写**：Windows 下必须不敏感。
5. 不得因为"顺手"去动 `/preview` 的其余分支或 `_active_agents` 等本包无关代码（`models_router.py` 里还有 P5 将接手的部分，**不要碰**）。

## 5. 硬性工作纪律（逐条遵守）

1. **以 Read 工具实读的文件内容为准，禁止凭记忆改代码。** 行号必须附实际代码文本。
2. 动手前 `git log --oneline -1` 与 `git diff --stat` 确认在 `remediation/2026-10-25`、且 P2 的包含性校验**已在工作区**（`/preview` 内有 `_within_allowed_roots`）。不在则报 **BLOCKED**。
3. **不许偷懒**：验收标准逐条尽力自跑；跑不了的如实写"未自验，需验证方执行"。
4. **不许幻觉**：回显必须是真实执行的原文。
5. **不许谄媚**：**不要**把标准改成容易过的（你无权改）。特别注意：**不得**用"状态码是 403 就算过"来敷衍 A4 —— A4 要求的是**文案**区分。
6. **不许扩大改动面**：宁可 BLOCKED，也不动白名单外文件；必须扩展时标 `NEEDS-WHITELIST-EXPANSION` 并停下。
7. **不许顺手重构**（YAGNI）。**本包尤其不得**去处理 git 历史里的凭证、不得改 `.gitignore`。

## 6. 交付物

1. 代码改动（`git diff` 可见，**不要 commit**）
2. 自检报告 → `docs/superpowers/orchestration/reports/P8-preview-deny.dev.md`，必含四节：
   - **改了什么**（文件:函数 + 手段；把 deny 规则的**完整清单**列出）
   - **自检命令与原始回显**（未加工原文；A2/A3/A4 必须**同时**贴状态码与响应体）
   - **未做 / 偏离**（**必须存在**，没有就写"无"）
   - **遗留不确定项**（含"是否可能误伤某类正常文件"的自评）