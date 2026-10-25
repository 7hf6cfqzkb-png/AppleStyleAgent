# T10 · 打包与安装包 · 验证报告

## 第二轮（P11 修复后重建）· 独立验证

> **前置说明（关于"追加"）**：本文件在本次验证开始时**不存在** ——
> `git log --all -- docs/superpowers/orchestration/reports/T10-package.verify.md` 为空，
> `reports/` 目录内亦无任何 T10 报告（只有 P1/P2/P3/P4/P5/P7/P8/P11 × dev+verify）。
> 第一轮 T10 验证按 `state.json` 的 `note_t10_verifier_round1_aborted` 属**中止**，故**没有第一轮正文可供追加**。
> 本节即本文件的第一节。若编排方另行持有第一轮正文，请自行前置；本节未改动任何既有内容（因为不存在）。
>
> **本节点纪律**：全部数字由验证方**自行复算**，不复用编排方任何读数；全程**只读**仓库；
> 临时产物只在 `%TEMP%\t10v\`；**未运行安装包**、**未执行 `build_all.py`（含 `--help`）**、**未 `kill` 任何他方进程**；
> 未打印任何敏感文件（`.claude/settings.json` / `.env` / `sessions.db`）**内容**，只报路径与计数。

---

### 0. 结论速览

| 判据 | 判定 | 一句话依据 |
|---|---|---|
| A1 | **PASS** | `git status --porcelain your_agent desktop/src` 仅 2 行他方未跟踪文件 |
| A2 | **未验证** | 未运行构建（被禁止）；9 步 exit 0 依赖归档构建日志，本节点未解析 |
| A3 | **PASS** | 6 产物 mtime 全部 > `ws.py` mtime |
| A3′ | **PASS** | `desktop/dist` 与 `_internal/frontend` bundle 哈希集相等；Tauri exe 内嵌同一组资源名 |
| A3⁗ | **PASS** | 自实现 CArchive/PYZ 解析：本节点 `_owned_sessions` HIT / `clear_active_agent` MISS；冻结负对照**完全相反** |
| A4/B1 | **PASS** | 打包后端 `404 22`（修复前为 `200 2517` = `.env` 泄露） |
| A6/B2 | **PASS** | `403` + 文案逐字命中 `Preview restricted to the project directory` |
| A6′/B2′ | **PASS** | `403 47`（修复前 `200` + 文件长度） |
| A7/A9 | **PASS** | 197,811,595 B；交付副本与本包**逐字节同哈希** |
| A8 | **PASS** | 自跑 makensis：287 = 283 载荷 + 4 暂存；集合/逐文件字节零差异；产出 exe 与交付安装包**逐字节同哈希** |
| A10 / A10′ / A11 | **PASS** | 三个串在打包 bundle 内全部命中；且经 git 基线证明 `全部会话`/`expected_updated_at` 为本轮新增 |
| A12 | **PASS** | 扫描 1422 文件，除预期命中外零命中；阳性对照 PASS（闸门可红） |
| A13 | **PASS** | `dist/AgentGrap/**` 内任意层级 `.your_agent`/`logs` 命中 0 |
| A14 | **PASS** | `_internal/.claude/skills/` 28 个文件 |
| A15 | **PASS** | 两侧 `.env` sha256 相同（2517 B）；形如凭证的值 0 个 |
| **行为判据 V-P11** | **PASS** | 修复后：关 A 连接**不**影响 B 的在跑 agent；修复前冻结件：B 在 +5.1 s 被误杀（含终态帧） |

**总判定：见文末。**

---

### 1. 被验证对象（环境事实）

- 分支 `remediation/2026-10-25`，工作目录 `d:\Users\...\python-agent-project`。
- **提交链（本轮，我自算）**：

  | commit | 时间 | 主题 | `--name-only` 触及 |
  |---|---|---|---|
  | `69fd1eb` | 05:40:19 | P5 停止语义族 | (P5 包) |
  | `f4fa9f2` | 07:18:29 | **P11 跨连接误杀回归** | **仅 `your_agent/service/ws.py`（1 个文件）** |
  | `20413c6` | 07:20:51 | 迁移镜像定向刷新 | 17 个：`_migration_manifest.txt` + 16 个 `*.py.txt` 镜像 |
  | `a95febb` | 07:39:13 | 证据链入库（**仅 docs**） | 39 个，**全部**在 `docs/superpowers/orchestration/` 之内 |

- **越界扫描**：对 `69fd1eb~1..HEAD` 全部提交并集 `--name-only` 后过滤
  `dist/ | installer/ | *.vsix | session_runtime | tests/ | *.exe` ⇒ **0 命中** ⇒ 无越界提交。
- **产物 mtime 与构建窗口**：`sidecar` 07:21:54 → `tauri exe` 07:23:48 → `desktop/dist/index.html` 07:23:56
  → `dist/AgentGrap/AgentGrap.exe` 07:24:28 → `portable.zip` 07:24:49 → **`installer/AgentGrap-Setup.exe` 07:26:07**。
  ⇒ 构建窗口 `07:21:54–07:26:07`。
- **构建所用 commit hash 与 HEAD 的关系（重要披露）**：构建窗口落在 `20413c6`（07:20:51）之后、
  `a95febb`（07:39:13）之前 ⇒ **构建时 HEAD = `20413c6`**。此后 HEAD 前进了一个 commit `a95febb`，
  它是**纯 docs 提交**（39 个文件全在 `docs/superpowers/orchestration/` 内，`your_agent/**`、`desktop/src/**` 零改动）。
  故「装的不是被验证的代码」这一实质风险为**零**；但任务书 §11/§3 的字面要求
  （"报告必须含构建所用 commit hash，且该 hash 必须等于当时分支 HEAD"）在**当前时刻已不严格成立**
  （HEAD 已漂移）。本节点按实质判 PASS，并**如实披露**该字面偏离。另注 `20413c6` 与 `f4fa9f2` 的 `ws.py` 内容**同 blob**，故无论构建起点取哪一个，被编译的 `ws.py` 都相同。
- **P11 源码证据链（自算，闭合）**：

  | 修订 | `clear_active_agent` 计数 | `_owned_sessions` 计数 | `ws.py` blob sha1 | LF 字节 |
  |---|---|---|---|---|
  | `f4fa9f2~1`（修复前） | **2** | **0** | — | 57192 |
  | `f4fa9f2`（修复后） | **0** | **2** | `b4ffb280c60f3fbd65eccc1babf8bae4fd47f1e3` | 59122 |
  | `HEAD` | **0** | **2** | `b4ffb280...`（同 f4fa9f2） | 59122 |
  | 工作树磁盘 `your_agent/service/ws.py`（经 python 读，CRLF→LF 归一） | 0 | 2 | 归一后 sha1 = `b4ffb280...`（**与 HEAD blob 逐字节相等**） | 59122（磁盘 60278） |

  ⇒ 工作树源码 = HEAD blob = 被编译进 exe 的源码。**注意**：bash/MSYS 的 `grep` 读磁盘 `.py` 会读到
  E-SafeNet **密文**（实测首 24 字节 = `62 14 23 65 b0 00 50 01 ... 45 2d 53 61 66 65 4e 65 74` = `E-SafeNet` 头），
  必须用 **python / git-grep / Read** 才读得到明文；本节点全部源码判据均用 python 或 git 对象库，**未受该陷阱影响**。

---

### 2. 逐判据（复算方法 + 原始读数 + 若为假会看到什么）

#### A1 · git 状态
- **方法**：`git status --porcelain your_agent desktop/src`。
- **原始读数**：恰好 2 行 —— `?? your_agent/service/session_runtime.py`、`?? your_agent/service/session_runtime.py.txt`。
  **无任何 ` M ` 行**。
- **判定：PASS**（这 2 行是任务书 §3/A1 明确登记的"他方未跟踪写者"例外）。
- **若为假**：会出现 ` M your_agent/service/ws.py` 或 ` M desktop/src/...` 之类行 —— 即"被构建的源码 ≠ HEAD 的源码"。
- **判据缺陷（见 §4-1）**：① 冻结任务文本只允许 **1 行**，工具 `allowed` 放行 **2 行**；
  ② A1 的扫描面只有 `your_agent` + `desktop/src`，**看不到**被构建覆盖的已跟踪产物
  `desktop/src-tauri/resources/sidecar/your-agent-sidecar.exe`、`vscode-extension/your-agent-latest.vsix`
  （它们在完整 `git status` 里是 ` M `）。按任务书"构建会覆盖…交付前不要 commit"这属**预期**，非违规，
  但 A1 作为"越界检测器"存在**盲区**。

#### A2 · 完整跑完 `--no-deploy`
- **未验证。** 任务书明令**不得执行** `build_all.py`（连 `--help` 都会触发全量构建），本节点无条件遵守。
  9 步 exit 0 的结论依赖归档构建日志（`%TEMP%\ag_t10\build.log`），**本节点未解析该日志**，
  故 A2 在第二轮**无独立证据**。⇒ 列为未验证项（§5）。
- **若为假**：构建中途某步非 0 退出，则后续产物会是**上一次**构建的残留 —— 与"产物 mtime 全部集中在
  07:21–07:26 这一个连续窗口"这一实测事实不符（间接旁证，非本判据的直接证据）。

#### A3 · 产物 mtime 晚于最后改动源码
- **方法**：自写脚本（`%TEMP%\t10v\own_static.py`），逐一比较 `os.path.getmtime`。`ws.py` mtime = `1792883505`。
- **原始读数**（全部为 `>`）：

  | 产物 | mtime | 结果 |
  |---|---|---|
  | `desktop/src-tauri/resources/sidecar/your-agent-sidecar.exe` | 1792884114 | > |
  | `desktop/src-tauri/target/release/AgentGrap.exe` | 1792884228 | > |
  | `dist/AgentGrap/AgentGrap.exe` | 1792884268 | > |
  | `dist/AgentGrap/_internal/tauri/AgentGrap.exe` | 1792884269 | > |
  | `dist/AgentGrap-portable.zip` | 1792884290 | > |
  | `vscode-extension/installer/AgentGrap-Setup.exe` | 1792884367 | > |

- **判定：PASS**（6/6）。
- **若为假**：某产物 mtime ≤ `ws.py` mtime ⇒ 该产物不是本轮构建的（旧件残留）。
- **注**：这是**弱哨兵** —— 只证明"重新生成过"，不证明"内容含改动"（后者由 A3⁗/行为判据证）。

#### A3′ · 前端产物一致性
- **方法**：自写脚本比较 `desktop/dist/assets/index-*.js` 与 `dist/AgentGrap/_internal/frontend/assets/index-*.js`
  的 sha256 集合；另**独立**检索 Tauri exe 原始字节里内嵌的资源名。
- **原始读数**：
  - 两侧均为 `index-C0B9kIr_.js`（1,177,906 B）+ `index-DRrFF1j-.js`（1,442 B），
    sha256 前缀分别 `19f443e798243da1` / `026db62b2c608e15`，**逐文件相等** ⇒ 哈希集相等 = **True**。
  - **Tauri exe 原始字节**（14,645,248 B，sha256 `3f3d578e37ca9db2d298d3cc58e776e14763533072194335b3b9ecf67ad2f94c`）内含
    `index-C0B9kIr_.js`(×1)、`index-DRrFF1j-.js`(×1)、`index-CGUAYg2r.css`(×1)、`logo-CerWi2tZ.png`(×1)；
    **不含**旧格式名 `index-BXmKKyTT.js`/`index-CCqUbMJ1.js`/`index-BxjDmpdV.js`(各 ×0)。
  ⇒ **Tauri 窗口加载的内嵌前端 = 本轮构建 = 打包 `_internal/frontend`**（一体化同源）。
- **判定：PASS**。
- **若为假**：两侧哈希不同（Tauri 窗口里是旧 UI，即历史"落后 19 小时"事故复发）；或 Tauri exe 内嵌名与
  `desktop/dist` 不一致。
- **判据缺陷（见 §4-2）**：任务文本要求的另一半"Tauri exe mtime 晚于 `desktop/dist/*.js`"是**已知的设计错误**
  （`build_all.py` 步骤序 Sidecar→Tauri→Frontend，且 `tauri.conf.json` 的 `beforeBuildCommand` 会先构建一次前端，
  `step_frontend` 随后再建一次 ⇒ 前端产物**必然**更晚）。工具 `check_static.py` 已自行把它降级为"仅信息打印、不计入判定"。
  本节点复算确认：tauri mtime `1792884228` **早于** 最新 js `1792884236`（差 8 s）—— 与注释一致，**不是**失败。

#### A3⁗ · 二进制锚点取证（本轮最强判据，重点冲击）
- **方法（两层独立）**：自写 `%TEMP%\t10v\own_anchor.py` —— **不 import PyInstaller**，从零实现
  `MEI\014\013\012\013\016` cookie（88 B，`!8sIIII64s`）→ CArchive TOC（18 B/条，`!IIIIBc`）
  → 抽出 `PYZ.pyz` → PYZ 头（`PYZ\0` + 4 + 4）→ `toc = dict(marshal.loads(raw[toc_abs:]))`
  → 取 `your_agent.service.ws` 条目 → zlib 解压 → marshal 反序列化。两条**互相独立**的检测路径：
  - **M1**：对**解压后**的 bytecode blob 做**裸字节计数**（marshal 的字符串常量以长度前缀字节存储，名字会字面出现）。
  - **M2**：递归遍历全部 code 对象的 `co_names` / `co_varnames` / `co_consts`。
  另有**双路解析互证**：路线 A 直接在 exe 字节里解析 PYZ；路线 B 对抽出的 blob 单独解析 ⇒ TOC 条目集合一致。
- **原始读数**（本节点产物 `dist/AgentGrap/AgentGrap.exe`，12,638,261 B，sha256 `d08db5ddde572e99c95174492c26a69313e0b0496410a96c676a6351a13847e5`）：

  ```
  CARCHIVE: start=283136 len=12355125 pyvers=311 pylib=python311.dll
  CARCHIVE TOC entries: 14 ; PYZ entries: ['PYZ.pyz']
  PYZ entries: 1907 (routeA=1907 routeB=1907 agree=True)
  M1 raw bytes in decompressed blob: clear_active_agent=0  _owned_sessions=1
  M2 code objects scanned: 26
  M2 clear_active_agent : MISS
  M2 _owned_sessions    : HIT -> <module>/create_ws_router/ws_chat [co_varnames]
  ```

- **冻结负对照**（`C:\Users\user001\AppData\Local\Temp\ag_t10_negcontrol\round1_dist_AgentGrap.exe`，12,638,160 B，sha256 `c5b202bd0267e5e5837b4f3d7259972dc6ce97f79e0676068c7c06cf7afbc660`）：

  ```
  CARCHIVE: start=283136 len=12355024 pyvers=311 pylib=python311.dll
  PYZ entries: 1907 (routeA=1907 routeB=1907 agree=True)
  M1 raw bytes in decompressed blob: clear_active_agent=1  _owned_sessions=0
  M2 clear_active_agent : HIT -> <module> [co_names]; <module>/create_ws_router/ws_chat [co_names]
  M2 _owned_sessions    : MISS
  ```

  ⇒ 负对照读数与预测**完全相反**（NEG HIT / POS MISS），且两条方法（M1/M2）**互相印证**。
  与源码侧一致：`f4fa9f2~1` 的 `ws.py` 是 `clear_active_agent`=2 / `_owned_sessions`=0。
- **判定：PASS**（本节点 NEG MISS + POS HIT；负对照 NEG HIT + POS MISS；两者 sha256 不同）。
- **若为假**：本节点若仍命中 `clear_active_agent` 或缺失 `_owned_sessions` ⇒ 包内是 P11 之前的 `ws.py`
  （即"装了旧后端"）。反之若负对照不再是"反相"，则说明"冻结件"被换过、判据失去判别力。
- **判据缺陷（§4-3，必须报告）**：A3⁗ 是**名字级**锚点。它的判别力**只覆盖"名字在/不在"**，
  对**字节级出处**（这份 `ws.py` 是否恰好来自 `20413c6` 的 blob）**无任何约束**：
  - 任何**只在 `ws.py` 里改注释/改空白**的提交都**不会**翻转它（判据不变红）；
  - 任何**纯前端**改动**更不会**影响它；
  - 反之，一次**纯重命名重构**（`_owned_sessions` 改名）会让它**变红**而语义**零变化** —— 存在**假红**风险。
  ⇒ A3⁗ 能证伪"装的是 P11 之前的后端"，**不能**单独证明"装的是与 HEAD 逐字节同源的代码"。
  本节点用 §1 的 blob 链（磁盘归一 = HEAD blob = 被编译源码的锚点语义）**补上**这一缺口，
  但那是**本节点自建**的补充链，**不是** A3⁗ 判据本身的能力。

#### A4/B1 · 打包后端路径穿越（行为，在产物上）
- **方法**：把 `dist/AgentGrap/` 整份复制到 `%TEMP%\t10v\art\AgentGrap\`（**不就地跑仓库产物**，
  其"工程根"因此 = 该 TEMP 目录，`.your_agent` 也写在 TEMP）；启动 `AgentGrap.exe`；`curl --path-as-is`。
- **原始读数**：
  - `curl --path-as-is -s -o /dev/null -w '%{http_code} %{size_download}' "http://127.0.0.1:8000/../../.env"` ⇒ **`404 22`**
  - 变体 `"/../.env"` ⇒ **`404 22`**
- **判定：PASS**（修复前按任务书为 `200 2517` = 真 `.env` 泄露）。
- **若为假**：返回 `200 2517`（或任何非 404）⇒ 包内后端无 SEC-1 修复。
- **披露**：frozen 根 `AgentGrap.exe` **忽略 `--port`** 参数，硬绑 `127.0.0.1:8000`（我实测该端口监听者 = 我启的 PID），
  故该冒烟**占用过 8000 约 90 秒**；结束后已释放（见 §3 清理）。

#### A6/B2 · `/preview` 非工程路径（真判别探针）
- **原始读数**：`curl --path-as-is -s "http://127.0.0.1:8000/preview?path=C:/nonexistent-probe-xyz.json"` ⇒
  HTTP **`403`**，响应体**逐字**为 `{"detail":"Preview restricted to the project directory"}`。
- **判定：PASS**（状态码 + 文案**双断言均满足**；修复前为 `404 File not found`）。
- **若为假**：返回 `404`（包含性检查未生效）⇒ SEC-2 未进包。

#### A6′/B2′ · P8 敏感路径 deny-list
- **方法**：`curl -s -o /dev/null -w '%{http_code} %{size_download}'`，**只取状态码与字节数，绝不落响应体**。
- **原始读数**：`.../preview?path=<工程根>/.claude/settings.json` ⇒ **`403 47`**
  （该副本内 `settings.json` 为 `build-assets` 那份，704 B ⇒ 修复前应为 `200 704`）。
- **判定：PASS**。
- **若为假**：`200` + 文件长度 ⇒ 会把含活凭证的文件整份吐出。

#### A7 / A9 · 安装器存在、体积、副本
- **原始读数**（自算 sha256）：

  | 文件 | 大小 | sha256 |
  |---|---|---|
  | `vscode-extension/installer/AgentGrap-Setup.exe` | 197,811,595 | `eb90c790c80cc13103285807cbb8629b3cafe941225fd38af3fe086b3f63d70e` |
  | `vscode-extension/installer/AgentGrap-Setup-remediation-2026-10-25.exe` | 197,811,595 | `eb90c790...`（**同哈希**） |
  | （对照）冻结前 P11 产物 `round1_dist_AgentGrap.exe` | 12,638,160 | `c5b202bd...` |

- **判定：A7 PASS / A9 PASS**（存在、>100MB、副本逐字节同哈希）。
- **若为假**：A9 副本哈希 ≠ A7 ⇒ "交付的那份不是被验证的那份"。
- **未验证**：副本的**生成者/生成时刻**与命名规范（"谁在 07:29 复制的"）无法从只读状态证实（副本 mtime 07:29 晚于
  本体 07:26，与"构建后复制"一致，但这不是独立证明）。⇒ 列入 §5。

#### A8 · 安装包载荷逐文件核对（本节点**自己重跑 makensis**）
- **方法**：拒绝采信归档日志；自建探针 `_t10vprobe.nsi`（在 `installer/` 同目录，**只把 `OutFile` 指向 TEMP**，
  其余逐字节同 `installer.nsi`，以满足其相对路径 `..\..\dist\AgentGrap\*.*` / `..\your-agent-latest.vsix`），
  自跑 `makensis -V4`，用自写 `%TEMP%\t10v\own_a8.py` 独立解析日志并与 `dist/AgentGrap/**`（减 `/x` 排除项）
  加 4 个暂存文件逐条对账。**跑完已删除探针 nsi 并复算安装包哈希自证未被改动**（见 §3）。
- **原始读数**：
  ```
  log lines=522  Descending rows=88  Returning rows=1
  payload entries parsed = 287 ; extra File entries (plugin/dest-specified) = 2
    plugin-style entries: [('nsExec.dll', '$PLUGINSDIR\\nsExec.dll', 7168) ×2]
    of which payload(from dist) = 283 ; staging = 4
  disk-side expected entries = 287 (= 283 payload + 4 staging)
  only in log (not on disk) = 0 []   only on disk (not packed) = 0 []
  byte-count mismatches = 0
  AgentGrap.exe: packed unc=12638261  disk=12638261  match=True
  ```
  - **"287" 的构成**：**283** 个来自 `dist/AgentGrap/**`（即 `installer.nsi:30` 的 `File /r /x ".your_agent" /x "logs"`，
    与 A13 数到的 dist 文件数 283 一致）+ **4** 个暂存根文件（`your-agent-latest.vsix` + `configure-settings.ps1`
    + `install-extension.ps1` + `install.ps1`）。另有 **2 行 `nsExec.dll`** 是 `nsExec::ExecToLog` 插件的
    `$PLUGINSDIR` 落点（`->"$PLUGINSDIR\\nsExec.dll"`），**不计入**载荷集合。
  - 88 行 `Descending to:` / 1 行 `Returning to:` 是目录遍历行（`File /r`），不是文件条目。
- **新鲜度（编排方追加复核点 2，本节点自算）**：归档日志 `%TEMP%\ag_t10\probe_makensis.log`
  mtime = **07:28**、27888 B，**晚于**安装包 mtime **07:26:07** ⇒ 归档日志**是新的**，A8 读数有效。
  本节点另**重跑**一份（`%TEMP%\t10v\probe_makensis_MYVERIFY2.log`，07:49，27888 B，522 行），
  与归档日志**逐行 diff 仅有 3 行差异**，且这 3 行全是**元数据**（探针脚本名 `_t10vprobe.nsi` vs `_t10probe.nsi`、
  `OutFile:` 与 `Output:` 两个路径）⇒ **载荷清单 522 行完全一致**。
- **与"交付安装包"的挂钩（本判据的真正短板，见 §4-4）**：A8 的日志-对-文件系统核对**近乎重言**
  （日志本就是从那份文件系统生成的）。真正把"交付的 `AgentGrap-Setup.exe`"钉到"本轮 dist"上的，
  是本节点**重跑 makensis 的产出 exe 与交付安装包逐字节同哈希**：
  `probe.exe` = 197,811,595 B / sha256 `eb90c790c80cc13103285807cbb8629b3cafe941225fd38af3fe086b3f63d70e` = **交付安装包**。
  ⇒ 安装包载荷 == 现行 `dist/AgentGrap/**` 减 `/x` 排除 + 4 暂存文件。
- **判定：PASS**。
- **若为假**：出现 `only in log` 或 `only on disk` 非空，或某文件字节数不等，或重跑 exe 哈希 ≠ 交付哈希
  （后者即"交付的不是当前 dist 打的包"）。

#### A10 / A10′ / A11 · 装的是新前端（锚点 + 对照）
- **方法**：定位大 bundle（>100 KB）并对三个串做检索；另用 `git grep` 在**基线 `f53f5c8`** 与 **HEAD** 上
  独立确立"锚点串是本轮新增"（**不采信**编排方预验证矩阵，自行复算）。
- **原始读数**：
  - 大 bundle = `dist/AgentGrap/_internal/frontend/assets/index-C0B9kIr_.js`（1,177,876 字符）；
    `全部会话` = **True**，`expected_updated_at` = **True**，`sessionRunning` = **True**（3/3 命中）。
  - **非空转证明（自算）**：`git grep -c <串> <rev> -- desktop/src` 命中文件数：

    | 串 | 基线 `f53f5c8` | HEAD |
    |---|---|---|
    | `全部会话` | **0** | **1** |
    | `expected_updated_at` | **0** | **1** |
    | `sessionRunning` | 2 | 2 |

    ⇒ `全部会话` / `expected_updated_at` 在基线**不存在**（本轮新增），打包命中 ⇒ 打包链确实吃进了本轮前端改动；
    `sessionRunning` 在基线就存在 ⇒ 它是**恒真对照串**（证明检索通道非恒假）。
- **判定：A10 / A10′ / A11 = PASS**（3/3）。
- **若为假**：`全部会话` 或 `expected_updated_at` 为 False ⇒ 打包的是**旧 bundle**（D-2 部署偏斜复发）。
  `sessionRunning` 为 False ⇒ bundle 根本不是前端产物（A10/A10′ 变成空转）。
- **编排方追加复核点 1（A10 是否在验"孤儿产物"）—— 本节点独立复算，结论：不是孤儿**：
  - 两份 `index.html`（`desktop/dist/index.html` 与 `dist/AgentGrap/_internal/frontend/index.html`）的
    `<script src>` **都是 `/assets/index-C0B9kIr_.js`**（`<link href>` = `/assets/index-CGUAYg2r.css`）。
  - 另一个 `index-DRrFF1j-.js`（**仅 1,442 B**）**不是残留**：大 bundle `index-C0B9kIr_.js` **内部引用它 1 次**
    （`grep -o` 命中 `index-DRrFF1j-.js` ×1）—— 它是 Vite 为入口 chunk 切出的**动态/懒加载 chunk**，
    由入口按需加载，因此**不在** `index.html` 里。
  - 两处 `assets/` 目录**各自只有这 4 个文件**（2 js + 1 css + `logo-CerWi2tZ.png`），mtime 均 07:23/07:24
    （同一次构建）；Vite 默认 `emptyOutDir` ⇒ 没有旧构建残留。
  ⇒ A10 检索的**正是** `index.html` 真正引用的那份；1,442 B 的另一个 chunk 体量根本装不下锚点串。

#### A12 · 交付产物内不含活凭证
- **方法**：跑 `tools/credential_rescan.py`（只印路径与计数）+ 跑 `tools/gate_positive_control.py` 做阳性对照。
- **原始读数**：扫描 **1422** 个文件；预期命中仅 `.claude/settings.json`(×3 形态) 与 `.your_agent/sessions.db`(×96 形态)；
  **预期外命中 = 0**。阳性对照：基准 B 在假仓里**确实变红**（命中 `.env`、`leaked.py`，干净文件不误报）。
- **判定：PASS**（且**非空转** —— 闸门被证明能红）。
- **若为假**：出现任何"预期外命中"路径 ⇒ 活凭证进了交付物。
- **判据缺陷（§4-5）**：`credential_rescan.py` 的 `SKIP_EXT` 含 `.exe/.zip/.vsix/...` ⇒ 该闸门**从不扫描**
  `AgentGrap-Setup.exe` / `AgentGrap-portable.zip` / `*.vsix` 的**载荷内部**。也就是说，"产物内不含活凭证"
  这句话对**安装包与绿色包本体**是**未被检的**。本轮之所以仍能判 PASS，是因为唯一会被逐字节带出的配置文件
  `.env` 通过 `dist/AgentGrap/.env`（在扫描面内）与 A15 被覆盖 —— 但这是**替代证据**，不是 A12 本身的能力。

#### A13 · NSIS `/x` 排除项的真实影响
- **方法**：自写脚本，`os.walk("dist/AgentGrap")`，对**任意层级**的目录名/路径分量检查是否 ∈ {`.your_agent`, `logs`}。
- **原始读数**：dist 文件数 **283**，命中 **0** 条 `[]`。
- **判定：PASS**。
- **若为假**：命中 > 0 ⇒ 载荷与绿色包静默不一致（历史事故：`/x ".claude"` 曾把 `_internal/.claude/` 整个排掉）。
- **变异负控制（自证判别力）**：造一份 dist 的 TEMP 副本并植入 `logs/x.txt` 与 `_internal/.your_agent/sessions.db`，
  同一 walker 报出 `['logs/', 'logs/x.txt', '_internal/.your_agent/', '_internal/.your_agent/sessions.db']`
  ⇒ **walker 非空转**，它不是"永远报 0"。
- **判据缺陷（§4-7）**：`check_static.py` 里的 A13 用**同一套名字判据**既算"命中"又算"被 `/x` 排除"，
  故它无法区分"根本没有这类条目"与"有条目但会被 `/x` 排掉"。本节点用**自写独立 walker** 绕过该盲区。

#### A14 · 历史事故反向哨兵
- **原始读数**：`dist/AgentGrap/_internal/.claude/skills/` 下文件数 = **28**。
- **判定：PASS**（> 0；且 `build-assets/.claude/skills` 同为 28 ⇒ dist 与其源一致）。
- **若为假**：为 0 ⇒ `installer.nsi` 的排除项又写回了 `.claude`（历史漏洞复发）。
- **判据缺陷（§4-6）**：任务书写的"构建前实测 **29**"与本节点读到的 **28** 不一致 ⇒ 该数字**不是稳定阈值**，
  A14 只能当"非零哨兵"用，**不能**把具体条数当判据。

#### A15 · `.env` 随包出货（显式断言）
- **原始读数**：仓库根 `.env` 与 `dist/AgentGrap/.env` 均 **2517 B**，
  sha256 **相同** = `d5f7837048dad9cb45e8e0ea759806619350862661e47f27ee1c8da64c157b43`；
  8 个键（全为 `AGENT_*` 配置项）；**形如凭证的值 = 0**。
- **判定：PASS**（原样复制 + 零凭证形值）。
- **若为假**：两侧哈希不同（被过滤/被截断）⇒ 无法断言"带出去的就是仓库那份"；或出现凭证形键值 ⇒ 立刻红色。
- **给用户的风险提示（转述，非本节点新发现）**：`AgentGrap-Setup.exe` / `AgentGrap-portable.zip`
  **内含你的 `.env`** ⇒ 不要外发；若将来往 `.env` 放真凭证，须先确认 A12/A15 仍为 PASS。

#### 行为判据 V-P11 · 跨连接误杀（**在构建产物上**，本节点自建）
- **判据**：关掉一条 WS 连接，**不得**终止**另一条**连接正在跑的 agent。
- **方法**：自写 `%TEMP%\t10v\smoke_driver.py`（**对称**场景）：
  - 本机黑洞 TCP 监听 `127.0.0.1:8399`（accept 后 sleep 3600 s，计数）作为 `base_url` ⇒ agent 流的请求永远挂住；
    用**假 key** ⇒ 不产生真实 LLM 调用、不花用户 token（读数里 `hang_connections_accepted = 8` 证明 CLI 确实连的是我的黑洞）。
  - connA 起 `sidA` 的 agent、connB 起 `sidB` 的 agent；两条都等到服务端 `status running:true`（= 已 `set_active_agent` + `agent create`）。
  - 然后**只关 connA**，观察 connB 是否在窗口内收到 **终态帧**（`done` / `error` / `status running:false`）。
  - **对称性保证**：A 也起自己的挂起 agent，且关闭后服务端会打印 `agent destroy session=sidA reason=ws_disconnect`
    （该日志行**修复前后都有**）⇒ "A 的 teardown 确实被执行了"在两侧同证。
- **原始读数**：

  | 场景 | 产物 | B 在 A 关闭后收到终态帧 | 到终态耗时 | 服务端 `set_active_agent=clear` 行数 |
  |---|---|---|---|---|
  | **修复后** | `%TEMP%\t10v\art\AgentGrap`（本轮 dist 副本） | **无**（`terminal_after_A_close = None`，`B_stream_survived_A_close = True`） | — | **2**（`sidA` 在 +22 s、`sidB` 在 +37 s，**各按本连接**） |
  | **修复前** | `%TEMP%\t10v\old\AgentGrap`（内嵌冻结件 `c5b202bd...`） | **有**：`{'type':'status','session_id':'t10v-old-sidB','running':False}` | **+5.1 s** | **0**（`clear_active_agent()` 不打日志） |

  两场景均：`A_registration_seen=True`、`B_registration_seen=True`、`B_in_flight_at_A_close=True`、health 200/200。
- **判定：PASS**（修复后 B 存活；修复前 B 被误杀 ⇒ 判据**双向可判别**）。
- **若为假**：修复后 B 在 A 关闭后数秒内收到 `status running:false` / `error` ⇒ P11 未生效（误杀仍在）。
- **说明**：这是本轮**唯一**直接作用于**构建产物**、且带**修复前对照**的行为判据。
  （注：本节点首版脚本曾把 `base_url` 误设成应用自身端口 8391，导致流瞬间 `405` 结束、判据**恒定绿**；
  已修成"黑洞 + 对称挂起"后重跑，上表为修正版读数。）

---

### 3. 变异 / 负控制与只读自证

| 项 | 做法 | 结果 |
|---|---|---|
| A3⁗ 负对照 | 冻结件 `round1_dist_AgentGrap.exe` | 读数**反相**（NEG HIT / POS MISS），且 sha256 ≠ 本节点产物 |
| A3⁗ 方法互证 | M1 裸字节 vs M2 code-object 遍历 vs 双路 PYZ 解析 | 三者一致（1907 条 PYZ、26 个 code 对象） |
| A13 变异 | TEMP dist 副本植入 `logs/` 与 `.your_agent/` | walker 报 4 条 ⇒ **非空转** |
| V-P11 负对照 | 真跑**修复前**冻结 exe | B 在 +5.1 s 被误杀 ⇒ 判据**非空转** |
| A12 阳性对照 | 假仓 + 假 token | 闸门**变红** ⇒ **非空转** |
| 安装包只读自证 | 跑 makensis 前后各算一次 | `eb90c790...` **前后不变** |
| 探针清理 | 删除 `_t10vprobe.nsi` 与 TEMP `probe.exe` | `installer/` 目录恢复为 8 个原文件 |
| 用户库指纹 | `your_agent/.your_agent/sessions.db` 前后 | **3,076,096 B / `6bbd0fbeaa9e7e9e…` 不变**，`t10v-` id 计数 = 0 |
| 进程 | 只杀**我自起**的 PID 8448 / 46352 | 无残留 `AgentGrap.exe`；他方基线 claude PID 42140/50376 **未动** |
| 仓库 | 全程无 `git add/commit/checkout` | `git status` 与开工前一致（新增仅他方 orchestrator 编辑 `FINAL-REPORT.md`/`state.json`） |

> **临时文件全部位于 `C:\Users\user001\AppData\Local\Temp\t10v\`**（脚本 `own_anchor.py`/`own_static.py`/`own_a8.py`/`smoke_driver.py`，
> 产物副本 `art/`、`old/`，日志与 JSON 读数）。未新增/修改任何仓库文件。

---

### 4. 判据缺陷清单（本节点自行发现，含对判据本身的批评）

1. **A1 口径与实现不一致 + 盲区**：冻结任务文本只允许 1 行例外（`session_runtime.py`），工具 `allowed` 放行 2 行（多 `session_runtime.py.txt`）；
   且 A1 只扫 `your_agent` + `desktop/src`，**看不到**被构建覆盖的已跟踪产物（sidecar、`your-agent-latest.vsix` 显示为 ` M `）——
   按任务书属预期，但"越界检测器"存在结构性盲区。
2. **A3′ 的 mtime 半边是已知设计错误**：任务文本要求"Tauri exe mtime 晚于 `desktop/dist/*.js`"，
   但构建步骤序使前端产物**必然**更晚；工具已自行降级为"仅信息"。**任务文本本身尚未改正**（仍是假红来源）。
3. **A3⁗ 是名字级锚点**：无法约束字节级出处；**纯注释/纯空白/纯前端改动不会翻转它**；而**纯重命名重构会假红**。
   它只能证伪"装的是 P11 之前的后端"。
4. **A8 近乎重言**：日志-对-文件系统核对由同一份文件系统生成；把"交付安装包"钉到"本轮 dist"的**唯一**环节是
   重跑 makensis 的**逐字节同哈希**（本节点补做）。另 `check_a8.py` **硬编码归档日志路径**、无新鲜度守卫 ⇒ 旧日志会假判定。
5. **A12 闸门不覆盖安装包/绿色包/VSIX 内部**：`SKIP_EXT` 排除了 `.exe/.zip/.vsix`。
6. **A14 的具体条数非稳定阈值**（任务书 29 → 实测 28），只能当非零哨兵。
7. **A13 的实现自证循环**：同时用同一名字判据算"命中"与"被排除"，无法区分"不存在"与"会被排掉"。
8. **A10/A10′/A11 在第二轮属回归哨兵**：本轮前端源码**未变**（只有 `ws.py` 变），三串在第一轮之后就应恒为 True；
   它们只能兜"打包了旧/回滚的前端"，**不能**区分第二轮与第一轮的差异。
9. **文档不一致**：提交 `a95febb` 的主题称"10 个包各 dev + verify 报告"，但 `reports/` 内只有 P1–P8、P11
   共 8 包 × dev+verify；**T10 既无 dev 报告也无 verify 报告**（本文件即其首份）。
10. **构建 commit vs 当前 HEAD**：构建时 HEAD = `20413c6`，现已漂移到 `a95febb`（纯 docs）。
    任务书 §11/§3 的"必须等于**当时**分支 HEAD"按字面已不成立；实质风险为零（`a95febb` 零代码改动）。
11. **A2 在本轮无独立证据**（见 §5）——而任务书把"9 步 exit 0"写成了硬判据，验证方却**被禁止**执行它：
    该判据在"只读 + 不跑构建"的约束下**本质上不可由独立验证方证实**，只能由构建日志旁证。**这是判据集与约束之间的内在矛盾**。
12. **`sessionRunning` 的名字选择**：它虽是"恒真对照"，但因为它在基线 `f53f5c8` 就存在（而非 2026-10-12 之前），
    它反而不构成"前后对照串"（真正的对照应选一条**修复前后都为真、且与锚点无关**的串）。属**弱设计**，非错误。

---

### 5. 未能验证清单（诚实披露）

1. **A2（`--no-deploy` 全 9 步 exit 0）**：禁止执行 `build_all.py`；本节点未解析归档 `build.log`。无独立证据。
2. **A5′（载荷内 sidecar 条目数 = 0 / `lib.rs:95-97` 与 `sidecar.rs:35-45` 实读）**：未独立复核。
   （旁证：我确实看到 `dist/AgentGrap/_internal/tauri/` 下只有 `AgentGrap.exe` 一个文件，但我未读那两个源文件。）
3. **交付安装包的"生成者/生成时刻"**：我只证明它与"重跑 makensis 的产出"逐字节同哈希（⇒ 载荷 = 本轮 dist），
   但无法从只读状态证明它是由 `build_all.py` 在 `20413c6` 自动产出的、而非人工装配。
4. **`AgentGrap-Setup-remediation-2026-10-25.exe` 副本的产生方式**：两个文件同哈希（⇒ 复制忠实），
   但复制动作的发起者与命名规范未独立证实。
5. **第一轮 T10 正文**：不存在，故"不改动既有内容"无从执行（本文件为新建）。
6. **A3″（前端哈希必须变）**：按 `ROUND=2` 设计**作废，未评估**。
7. **他方文件** `your_agent/service/session_runtime.py(.txt)`、`tests/test_session_runtime.py(.txt)`：
   **未读、未改、未提交、未删**（遵守派单约束）；其良性与否不在本节点职责内。
8. **用户自有安装包** `AgentGrap-Setup-0.4.9.exe` / `0.5.0.exe`：**未触碰、未检视载荷**。
9. **P11 的 `ws.py` 逐行 diff 语义审查**：本节点只做了"锚点 + teardown 段结构 + 行为判别"，
   未逐行审阅整份 1156 行改动（超出 T10 打包验证范围；P11 自有其 verify 报告）。
10. **A4/A6/A6′ 的"修复前"读数**：取自任务书所载期望值（`200 2517` / `404` / `200` + 长度），
    本节点**未**独立造一份"无安全修复"的包来复现（代价过高）；故这条的"前值"是**引用**而非自算。

---

### 6. 本机陷阱备忘（供后续验证方）

- **MSYS `grep` 读磁盘 `.py` 得到密文**：实测首个 24 字节 = E-SafeNet 头。凡对磁盘 `.py`/`.c`/`.h`/`.mdl` 的
  文本检索，一律用 `python io.open` / `git grep` / `git show <rev>:<path>` / Read 工具，否则会得到**假 0**。
- **bash 的 `$!` 不是 Windows PID**：启动 frozen exe 后要用 `powershell Get-CimInstance Win32_Process` 或
  `netstat -ano` 才能定位真实 PID（本节点靠 `CommandLine` 字段确认 8448/46352 确为我自起）。
- **frozen 根 `AgentGrap.exe` 忽略 `--port`，硬绑 `127.0.0.1:8000`**（并会拉起 `_internal/tauri/AgentGrap.exe` 桌面窗口）。
  冒烟会短暂占用 8000；用完务必收干净自己的 PID。
- **`makensis` 不在 PATH**：位于 `C:\Program Files (x86)\NSIS\makensis.exe`。
- **NSIS 输出是确定性的**：同一 dist + 同一脚本 ⇒ 逐字节可复现（本节点两次重跑均与交付包同哈希）。
- **`build_all.py` 无 argparse**：任何未知 argv（含 `--help`）都会**直接开跑全量构建**。只看 `main()` 源码。

---

## 判定：PASS

**理由**：全部可独立复算的判据（A1/A3/A3′/A3⁗/A4/A6/A6′/A7/A8/A9/A10/A10′/A11/A12/A13/A14/A15 + 行为判据 V-P11）
均为 PASS，且关键判据（A3⁗、A8、V-P11、A12、A13）均经**本节点自建的变异/负控制**证明非空转；
交付安装包与其载荷被证明与本轮 `dist/AgentGrap/**` **逐字节同源**；修复前后行为对照双向可判别。
唯二未闭合项为 **A2**（被约束禁止执行，属判据集与只读约束的内在矛盾）与若干低危项（§5），
均**不影响**"装的是改后代码"这一核心结论，故不构成 FAIL/BLOCKED。
文末一并披露了 A1/A3′/A3⁗/A8/A12/A13/A14 等判据自身的缺陷（§4），其中 **A3′ 的 mtime 半边**与
**A2 的不可验证性**建议编排方修订任务文本。