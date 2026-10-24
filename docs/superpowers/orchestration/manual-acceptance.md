# 人工验收清单（不可自动化项）

> 这些项目**无法**由子智能体自动化验证（需双击 exe、需真实 VSCode、需手动开双窗）。
> **逐项打勾才算通过。** 未打勾的项**不得**当作"已验证"。
> 填写方式：在 `[ ]` 内写 `x`，并在「实测结果」列写出你看到的实际现象（不是"应该正常"）。

## A. 安装包与部署偏斜（P10 · 最关键）

| # | 操作 | 期望 | 实测结果 |
|---|---|---|---|
| [ ] A1 | 覆盖安装后启动 AgentGrap | 正常启动，无崩溃 | |
| [ ] A2 | 编辑 `presets/providerPresets.json`（改任意一行）→ 重启客户端 | **文件内容保持你的编辑，未被覆盖**（这是用户长期报告、此前在生产一直复现的缺陷） | |
| [ ] A3 | 打开 `logs/errors.log` | **无新增** `TypeError: set_active_agent() missing 1 required positional argument` | |
| [ ] A4 | 开一个会话发消息，看左侧会话列表该条目 | 出现**运行中脉冲点**（绿色小圆点），流结束后消失 —— 证明 `status` 帧已通 | |
| [ ] A5 | 删除一个会话 | `.claude/projects/<会话id>.jsonl` **随之消失** | |

## B. 安全性（P1 · 可在浏览器/curl 手工复核）

| # | 操作 | 期望 | 实测结果 |
|---|---|---|---|
| [ ] B1 | 在终端跑（**必须带 `--path-as-is`**）：<br>`curl --path-as-is -s -o /dev/null -w '%{http_code} %{size_download}\n' "http://127.0.0.1:8000/../../.env"` | **`404 22`**（22 字节 = `{"detail":"Not Found"}`）。<br>**不是** `200 2517`（2517 = 真实 `.env` 的大小 = 泄露） | |
| [ ] B1′ | （选做）直接用**浏览器**访问 `http://127.0.0.1:8000/../../.env` | 会显示**应用自己的页面**（HTTP 200）。**这不是失败** —— 浏览器会先把 `..` 归一化掉，实际请求变成 `/.env`；而 `.env` 没有扩展名，落进 SPA 回退返回 `index.html`（990 字节），**不是** 2517 字节的真实 `.env`。**判据是字节数，不是状态码。**<br>（此说明来自 P1 独立验证方的实测，见 `reports/P1-security.verify.md` §6） | |
| [ ] B2 | `curl --path-as-is -s "http://127.0.0.1:8000/preview?path=C:/nonexistent-probe-xyz.json"` | **`403`** 且响应体为 `{"detail":"Preview restricted to the project directory"}`。<br>**为什么不用 `win.ini` 那条**：这是本次的一个**自查发现** —— 独立验证方实测 + 编排方实读代码确认，`win.ini` **修复前后都是 403**（修复前因 `.ini` 不在扩展名白名单、修复后因包含性校验），状态码**恒真、零判别力**，验不出任何东西。本探针则是修复前 **404 `File not found`** → 修复后 403（因为包含性检查被插在存在性检查**之前**）⇒ **真判别**。<br>**判据是「状态码 + 文案」，缺一不可** | |
| [ ] B2′ | 把下面路径换成**你机器上的真实工程根**：<br>`curl -s -o /dev/null -w '%{http_code} %{size_download}\n' "http://127.0.0.1:8000/preview?path=<工程根>/.claude/settings.json"` | **`403`**（P8 修复**之前**是 `200 815` —— 会把该文件连同其中的凭证整份吐出来）。<br>⚠️ **千万不要把响应体贴进任何报告、聊天或截图** —— 该文件含**活凭证** | |
| [ ] B3 | **正常使用**：打开客户端，界面/侧栏/预览/发消息全部走一遍 | 全部正常。**这是本次 CORS 收紧的头号回归风险** —— P1 把 `allow_origins=["*"]` 换成了白名单，若 Tauri 的 webview Origin 不在名单内，桌面端会**整体瘫掉**（跨域被浏览器拦掉）。编排方已核对 `tauri.conf.json`（Tauri v2 → Origin 应为 `http://tauri.localhost`，命中白名单），但**未能本机实测**（要装完才能测）→ **本项必须亲自验，权重最高** | |
| [ ] B3′ | **反向哨兵（防 P8 过度拦截）**：在应用里预览一个**普通工程文件**（如任一 `.md` 或 `.tsx`） | **正常显示内容**。P8 加的敏感路径 deny-list 若写得太宽，会把正常预览一起拦死 —— 本项就是兜这个 | |
| [ ] B4 | **凭证轮换（人工动作，无法自动化）**：`829f7da` 提交把 `.claude/settings.json` 里的 GitLab PAT 写进了 git 历史；且本次排查中该 token 明文已被终端回显 | **到 GitLab 上去轮换/吊销该 PAT**，并考虑把 `.claude/settings.json` 移出版本控制。**判据：旧 token 已失效**。<br>（编排方**未**改写 git 历史、**未**改 `.gitignore` —— 那属你的仓库策略决策，且轮换才是根本修复） | |

## C. 会话行为（P2/P3）

| # | 操作 | 期望 | 实测结果 |
|---|---|---|---|
| [ ] C1 | 发一个会触发澄清的提问（如"在 A/B 方案里帮我选一个"）→ 弹窗 → 选择 | 弹窗出现，选择后**流继续输出**（此前 5 次提问 0 次成功） | |
| [ ] C2 | 让一个会话跑到一半，切到另一个会话再切回来 | 原会话仍在跑（脉冲点在），消息不丢 | |
| [ ] C3 | 一个会话正在生成时，再发一条新消息 | 出现**明确提示**（"正在生成，请稍候或点停止"之类），**不**静默吞掉 | |
| [ ] C4 | 开两个窗口（桌面端 + VSCode 扩展）各触发一次提问 | 答案落到各自会话，**不串台** | |
| [ ] C5 | 点停止按钮 | 停止生效，且下次发消息能正常开始（不出现"第 2 条消息没反应"） | |

| [ ] C5′ | **两会话并行**：让 A 会话跑长任务，**切到** B 会话，再点停止 | 停的是**正确的那一个**（停止按钮作用于正在流的会话），B 不受影响。<br>**这是 P5 唯一可从 UI 验的改动**：P5 让 WS stop 帧**必须携带显式 `session_id`**（此后端语义原为「本连接**最后活跃**会话」—— 多会话并行时会**停错会话**），并**删掉了前端重复发的那条 REST 通道**（原 `handleStop` 同时发 WS + `POST /stop`，两条通道各自解析目标）。 | |
| [ ] C5″ | **停止后再发新消息**（回归哨兵） | 能正常开始，不出现「第 2 条消息没反应」 | |
| [ ] C6 | **跨连接误杀（P11 的用户可见证明，权重高）**：让**一个**窗口里的会话跑长任务，**保持它正在输出**，然后**关掉另一个**客户端窗口（桌面端 / VSCode 扩展中的任一个） | 那个正在输出的会话**继续正常输出到结束**，**不得**被连带中断。<br>**背景（本次整改自己引入的回归，已修）**：P2 修 F-3 时把 WS 断开清理末行的 `set_active_agent(None)` 换成了 `clear_active_agent()` —— 而后者是**进程级、面向 app 关机**的函数（会遍历**全局**表把所有 agent 的 `claude.exe` 子进程杀掉），可这段清理是**每连接**的 ⇒ **关掉一个窗口会 kill 掉另一个窗口正在跑的 agent**。由 P5 独立验证方发现（**但被它错误定性为"预先存在"**，编排方用 `git log -L` 独立复核确认是 `156cc20`/P2 引入）→ 开 P11 做最小作用域修正，并**因此作废了整个已完成的安装包、全量重建**。详见 `FINAL-REPORT.md` §5.5。 | |

> **P5 的「全部停止」为何没有人工验收项（编排方核实后的如实说明，见升级 #28）**：
> P5 任务书 A6 原本写的是「点**全部停止**」，但**产品里不存在这个按钮**。编排方用全仓扫描确认（覆盖 `.py/.ts/.tsx/.js/.json`，排除 `docs/` 与旧 worktree）：
> **交付源码集内没有任何客户端调用 REST `POST /stop`，也没有任何 `stopAll`／「全部停止」的 UI**；服务端 `models_router.py:495` 的 `/stop` 是**唯一**入口，且只在 `session_id` 为空时才走 `request_stop("__all__")` 广播分支。
> ⇒ **S-3／S-4 属「代码确实错、但广播触发路径在产品中不可达」的潜在缺陷**：P5 修的是**真缺陷**（该代码对任何未来的 REST 调用方都是错的），但**不得声称修复了用户可见症状**。真正的可达修复是 **S-6**（前端双通道）与 **WS stop 的隐式目标**，即上表 C5′。
> 若要人工复验广播路径，只能直接打接口：`curl -X POST http://127.0.0.1:<端口>/stop -H 'Content-Type: application/json' -d '{}'`（**空 body** 才触发广播；带 `session_id` 则只停一个）。

## D. Token 统计（P4）

| # | 操作 | 期望 | 实测结果 |
|---|---|---|---|
| [ ] D1 | 查看 token 指示器的 tooltip | "今日/本周/本月"带**全局口径标注**（如"全部会话"） | |
| [ ] D2 | 切换会话，观察"今日/本周/本月"数字 | 数字不变是**正常**的（它们本就是全部会话合计）；且标注已说明这一点 | |
| [ ] D3 | 在本地 00:00 前后各发一次消息（或改系统时间验证） | 日界落在**本地 00:00**，不再本地 08:00 换日 | |

## E. VSCode 扩展

| # | 操作 | 期望 | 实测结果 |
|---|---|---|---|
| [ ] E1 | 在 VSCode 中打开扩展并对话 | 正常收发；会话列表与桌面端同步 | |
| [ ] E2 | 桌面端与扩展同时打开 | 不发生互相踢掉 agent | |

---

## F. 编排方已披露的残余项与副作用（**请你知悉，不属于"验收"**）

以下三项**不是**要你打勾的验收项，而是本轮整改**必须让你知道**的事实。全部如实记账，无隐瞒。

### F1 · 我的 pytest 命令本身在写你的数据库（**编排方任务包的设计缺陷**）

本轮每个包的任务包都强制写了一条"跑 `pytest tests/` 看失败数"的验收命令。**这条命令有副作用**：

`tests/test_service.py:10-15` 用 `with TestClient(app) as c:` 触发 app lifespan，而 `your_agent/service/app.py:88` 把数据库路径**写死**成 `<工程根>/.your_agent/sessions.db`、**没有环境变量可覆盖** ⇒ **每跑一次 pytest，就往你的真实会话库里追加会话/消息**。

- 受控实测（P8 独立验证方）：单跑一次 `tests/test_service.py`，库从 `159 sessions / 2476 msg`（hash `fe228416e301`）变成 `161 / 2479`（hash `cdafba0da3e4`）。期间 `size` 恒为 3,076,096 B。
- 量级：本轮多包各跑了 1–2 次，库内会话数从 ~137 涨到 ~167。**全部是新增（`New Chat` 之类的空会话），未删除、未修改任何既有会话或消息**——这一点由多位验证方用只读指纹（`size` + `sha256` + `mode=ro` 查询）交叉自证。
- 这同时解释了一部分**基线失败项**：`test_list_sessions_empty` 断言会话列表为空，而真实库里有 153+ 个会话，自然失败。
- **为什么不修**：修复要动 `app.py`（加环境变量覆盖）与 `tests/**`（后者被本轮所有包禁碰），超出整改范围且会引入新风险 → 列为后续建议 **P9 测试密封化**。
- **你可以怎么清理**：那些测试产生的空会话在 UI 里可直接删；我**没有**替你删任何东西。

### F2 · P8 引入的一处小回归：`.log` 文件预览会变成坏图

P8 的 deny-list 把所有 `*.log` 一律 403（因为日志是偶然泄密的经典载体），但前端侧栏的 `isPreviewable`（`SecondarySidebar.tsx:53`）**仍把 `log` 当作可预览类型**。

- 症状：**仅当** agent 用 Write 工具写出了一个 `.log` 文件时，侧栏会显示它的预览入口，点开得到 403，渲染为**坏图**。
- 影响面：低概率 + 纯外观。正常的 `.log` 预览需求在本项目里不存在（前端 previewFiles 的唯一来源是 Write 工具调用，没有"预览日志"功能）。
- **一行修复方案**（本轮未做，因为需要新增一个文件写者并重跑验证）：从 `SecondarySidebar.tsx` 的 `isPreviewable` 中移除 `log`。

### F3 · 工作区里有一个**不是本次整改产生的**新文件，请不要误当成我的产物

`your_agent/service/session_runtime.py` 与 `tests/test_session_runtime.py`（2026-10-25 04:56 创建）**不属于本次整改的任何包**。其自述为 "*standalone prototype, **not wired into `ws.py` yet** — the remediation branch is still moving that file*"，看起来来自你另一个会话（库里有个叫 `gitlab-review-orches` 的会话在跑同一份 `agentgrap_fix_plan.md` §R）。

- 我**没有碰它**（不读、不改、不删、不 import、不纳入提交链）。
- 已实测确认它**不会进入交付产物**：全仓无任何引用、`your_agent/service/__init__.py` 为空、sidecar 的 spec 用的是**显式 hiddenimports 列表**（不含它）、已建成的 sidecar 二进制里该字面量出现 **0 次**。
- 副作用：它自带的测试使 pytest 的 passed 数从 168 漂到 193（failed 数不变）。

### F4 · **安装包与绿色包里含你的 `.env`（原样复制）—— 不要外发**

`package_green.py:38` 是 `shutil.copyfile(ENV_FILE, APP_DIR / ".env")`，即把**仓库根的 `.env` 原样复制**进绿色包；而 `installer.nsi:30` 的 `File /r /x ".your_agent" /x "logs"` **不排除 `.env`** ⇒ **NSIS 安装包也带走它**。实测 `dist/AgentGrap/.env` 与仓库根 `.env` 的 **sha256 逐字节相同**（2517 B / 8 键）。

- **今天的实际风险：零。** 已逐键核验（只印键名与值长，绝不印值）：8 个键**全为配置项** —— `AGENT_CLAUDE_CODE_MAX_CONTEXT_TOKENS`、`AGENT_MR_DIFF_MAX_LINES`、`AGENT_GITLAB_ENABLED`、`AGENT_MEMORY_DIR`、`AGENT_PERMISSION_MODE`、`AGENT_TRACE32_ENABLED`、`AGENT_TRACE32_HOST`、`AGENT_TRACE32_PORT`。**没有任何凭证**。这与 `package_green.py:38` 自带的注释自洽：*"Copy .env (only AGENT_MEMORY_DIR is active; keys are per-profile in Settings)"*。
- **但这不等于结构安全。** 将来你只要把**真凭证**写进 `.env`（例如某个 API key），绿色包与安装包就会**静默地一并带走**，没有任何东西会拦你。
- **为什么本轮不改 `package_green.py`**：改了会让目标机上的应用失去配置（该文件正是为了让便携包开箱可用），而且这个改动**无法在本机验证** —— 验证它需要真的跑一次安装包，那属不可逆外向动作。故改为**结构性守护**：凭证闸门新增一路基线，从 `.env` 现读「形如凭证」的值并全仓比对（含阳性对照证明它真能变红），T10 另设判据 **A15** 在每次构建后断言 `.env` 内凭证形值个数 = 0。
- **你要记住的一句话**：`AgentGrap-Setup.exe` 与 `AgentGrap-portable.zip` **内含你的 `.env`** ⇒ **不要外发**。若将来往 `.env` 放真凭证，先重跑闸门确认 A12/A15 仍 PASS 再分发。

### F5 · `sidecar/your-agent-sidecar.exe` 在本机是**密文态**（已定性，**影响为零**）

`desktop/src-tauri/resources/sidecar/your-agent-sidecar.exe`（92.7 MB，且被 git 跟踪）**不是**一个可在本机明文工具链上读出 `MZ` 头的 PE：

- 文件头 = `b'b\x14#e\x9e\x00b\x01\x00\x00\x00\x01E-Sa'`，前 2MB 与末 2MB 的**熵都是 7.998~8.000 bits/byte**（8.0 = 完全随机）⇒ 这是**加密存储的密文**，**不是坏文件**。
- HEAD / `c746f06` / `69fd1eb` / `f53f5c8` / `5ebbd70` **五个 ref 的 blob 头 16 字节完全相同**（blob 92,697,108 B）⇒ **预先存在**，非本次整改引入。
- 对照：同一台机器上其余二进制都正常（`dist/AgentGrap/AgentGrap.exe` = `MZ`、Tauri release = `MZ`、安装器 = `MZ`、vsix = `PK`）⇒ 本机的透明加密**并非**无差别覆盖 `.exe`。

**为什么影响为零**：`restart_sidecar` / `sidecar_status` 这两个 Tauri 命令**全仓没有任何前端调用方**（普查 `.ts/.tsx/.js/.jsx/.py/.rs/.json`，排除 `node_modules/.git/dist/target/.venv`；唯一出现处是 Rust 定义本身与 `tests/test_sidecar.rs`）；且 `desktop/src-tauri/src/lib.rs:94-97` 原文自述：

> *"Standalone mode: the FastAPI backend is launched and owned by the PyInstaller wrapper (your-agent.exe). Do NOT auto-start a sidecar here — sidecar::start would kill_port_8000 and clobber the already running backend."*

⇒ 这个 sidecar **既不被自动启动、也不被任何 UI 路径调用**，当前产品里**不可达**。

**但两点请记住**：

1. `desktop/src-tauri/tauri.conf.json` 的 `bundle.resources` 仍是 `{"resources/sidecar/*": "sidecar/"}` ⇒ Tauri bundle **背着 ~92 MB 的无用载荷**。
2. 将来若有人把 `restart_sidecar` 接到 UI 上，**在没有本机这套加密驱动的机器上它必然起不来**。

**我没有修它**：该密文 blob 已在**全部历史 ref** 里，要改就得动 git 历史或加 `.gitattributes`/改驱动策略 —— 属不可逆外向动作且超出整改范围。**已记账为升级 #32。**（此前的措辞「非 PE / 已损坏」把密文说成了损坏，**已更正**。）

---

## 未通过项的处理

任一项未通过 → 记录在 `state.json.escalations` 并开新任务包修复，**不得**静默跳过。
（本项目历史反复出现的失败模式：把"没验"当成"验过了"。这张表的唯一目的就是堵住它。）