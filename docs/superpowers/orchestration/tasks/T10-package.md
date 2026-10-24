# T10 · 打包与安装包（W4 · 唯一不可逆动作的**前半段**）

> ## ⛔ 第一轮产物已作废 —— 请只看第二轮
>
> **第一轮**（05:5x）产出的 `AgentGrap-Setup.exe`（197,810,862 B / sha256 `b635e41d130b8a191e7e576637f5dd0beee4a36d7693609bc8269ca58863d64a`）**建立在含升级 #31 回归的源码之上，不得交付、不得引用其哈希**。
>
> **起因**：P5 的独立验证方发现 `ws.py:1128 clear_active_agent()` 在**每连接**的 teardown 里做**进程级** kill ⇒ 关掉一个窗口会 kill 掉另一个窗口正在跑的 agent。编排方用 `git log -L` 独立复核确认该行由 **`156cc20`（P2）引入**（基线 `5ebbd70` 中该符号出现 0 次），**并非既存**（验证方的"预先存在"定性是错的）⇒ 开 **P11** 最小作用域修正。
>
> **`ws.py` 一改 ⇒ sidecar / Tauri / 前端 / PyInstaller / NSIS 全部依赖 `your_agent/**` ⇒ 整条构建链作废**，必须重跑 `build_all.py --no-deploy` 并对**新产物**重验本文全部判据。第一轮的验证方**已按纪律主动停止**（它验的是即将作废的产物）；第一轮的方法与工具脚本（`tools/` 下 5 个）保留复用。
>
> **A5 已作废**（原判据验的是产品中不存在的行为：桌面端不 spawn sidecar、载荷内也不含 sidecar），替换为 **A5′**；**A3′** 的 mtime 子判据与 **A8** 的原口径均已被证明是**判据设计错误**并替换为更强形式 —— **这三处都要请独立验证方审计动机**（见 §7 交接）。
>
> **本文件仍然是"需求方在实现前写死的验收标准"**：上表以外的任何条目都不得由开发者/验证方修改。
>
> ---
>
> ### ⚠️ 第二轮（P11 之后）的判据变更 —— **开跑前必读**
>
> 1. **A3″ 作废，第二轮不得沿用。** A3″（「前端哈希必须改变」）在第一轮有判别力，是因为前端产物自 2026-10-12 起从未重编（见 `tools/prebuild_snapshot.json`）。**第二轮源码改动只有 `ws.py`（后端），前端源码未变 ⇒ 前端产物哈希本来就不该变** ⇒ 沿用 A3″ 会得出**假 FAIL**。
> 2. **替代判据 = A3⁗（二进制锚点取证）**。量具：`tools/probe_binary_anchor.py`。做法：PyInstaller 的 `CArchiveReader` 打开产物 → 取出 `PYZ.pyz` → `ZlibArchiveReader` 读 `your_agent.service.ws` → **递归**搜 code object。断言本轮产物：`clear_active_agent` = **未命中**（P11 删了该 import）、`_owned_sessions` = **命中**（P11 新增的局部变量名）。
> 3. **为什么不能裸 grep 二进制**：实测产物载荷是压缩的 —— 连**必须存在**的字符串字面量 `reason=ws_disconnect` 在产物里 grep 计数都是 **0**。直接写「产物内必须命中 `_owned_sessions`」会得到一条**无法评估的判据**（同类错误本轮已发生两次：升级 #28、#30）。**量具已先造好并先在负对照上跑通，才写进本条。**
> 4. **负对照（必须同时给出，且已提前冻结）**：第一轮产物副本 `%TEMP%/ag_t10_negcontrol/round1_dist_AgentGrap.exe`，sha256 `c5b202bd0267e5e5837b4f3d7259972dc6ce97f79e0676068c7c06cf7afbc660`（与**第二轮构建前**的 `dist/AgentGrap/AgentGrap.exe` 逐字节相同）。实测读数：`clear_active_agent` = **命中**（`<module>` 与 `/create_ws_router/ws_chat` 的 `co_names`）、`_owned_sessions` = **未命中**。**两侧读数必须相反，否则 A3⁗ 无判别力，必须判 FAIL。** 冻结发生在第二轮构建**之前**，因为构建会覆盖 `dist/AgentGrap/AgentGrap.exe`。
> 5. **A5′ 措辞更正（升级 #32）**：sidecar 不是「损坏的非 PE」，而是**密文态**（熵 7.998~8.000 = 完全随机；五个 ref 的 blob 头 16 字节完全相同 ⇒ 预先存在）。正确表述：**其作为 PE 的功能有效性在本机明文工具链上不可验证**，可验证的只有「与 HEAD 逐字节同源」。且它**无任何调用方**（前端零调用、`lib.rs:94-97` 明确不自动启动）⇒ 影响为零。
> 6. **指纹口径**：本机 `core.autocrlf=true` 且无 `.gitattributes` ⇒ 磁盘字节 ≠ 入库字节。凡报 sha256 必须写明口径（磁盘 / LF / `git hash-object`）。

## 0. 头部

| 项 | 值 |
|---|---|
| 包 ID | T10 |
| 波次 | W4（**必须等 W2/W3 全部验证 PASS 后开工**） |
| 允许修改的文件 | **无源码白名单** —— 本包**只构建，不改源码** |
| 不得触碰 | 任何 `your_agent/**`、`desktop/src/**`、`tests/**`；不 `git commit` |
| Python 解释器 | **`.venv/Scripts/python.exe`**（Python 3.11.15） |
| 授权方 | 编排方（本次运行由编排方亲自执行，不外包给子智能体） |

**`build_all.py` 的 `step_deploy()` 是本次唯一的不可逆动作，禁止执行。** 用户已入睡、无法批准；只产出安装包，部署命令留给用户醒后自己跑（写进最终报告）。

## 1. 背景（自包含 · 为什么本包是本次整改的关键闭环）

本次复盘定案的 D-2「部署偏斜」：**生产环境的排障 traceback 打在 `ws.py:861`，而 HEAD 的 `ws.py` 第 861 行恰好是 `set_active_agent(None)`** —— 说明已安装的**后端**是 HEAD 旧代码，而**前端**却是新构建（`status` 帧因此从未发出，SessionItem 的脉冲点在线上是死代码）。

**结论：本轮改了源码不等于用户拿到修复。** 如果安装包里装的还是旧的 sidecar/后端，等于白改 —— 这正是本项目反复出现的失败模式（"改了代码就宣称修好"）。所以本包的验收核心不是"构建成功"，而是**证明安装包里装的是改后代码**。

### 构建物的传递链（已实读确认，非推测）

```
1. sidecar  exe  your_agent/**  ──PyInstaller──> desktop/src-tauri/resources/sidecar/your-agent-sidecar.exe
2. Tauri    exe  desktop/**     ──cargo───────> desktop/src-tauri/target/release/AgentGrap.exe
                 （上一步的 sidecar 作为 resources **内嵌进** 本 exe）
3. 前端产物      desktop/src/**  ──vite───────> desktop/dist/   → **内嵌进** Tauri exe
4. 后端 exe      your_agent/**  ──PyInstaller─> dist/AgentGrap/AgentGrap.exe
                 （`your-agent.spec:31` 把第 2 步的 Tauri exe 打进 `_internal/tauri/`）
5. 绿色包        dist/AgentGrap/           ──> dist/AgentGrap-portable.zip
6. NSIS 安装包   `installer.nsi:30` `File /r "../../dist/AgentGrap/*.*"` + `your-agent-latest.vsix`
                 ──> vscode-extension/installer/AgentGrap-Setup.exe
```

**由此推出三条硬约束（这是本包最容易翻车的地方）：**
1. **顺序不可乱**：sidecar 必须先于 Tauri（否则内嵌的是旧 sidecar），Tauri 必须先于 PyInstaller（否则 `_internal/tauri/` 里是旧窗口）。`build_all.py` 的 `steps` 列表顺序（Sidecar → Tauri → Frontend → Python）**已正确**，不得调整。
   > **⚠️ 一个「看起来是 bug、实际不是」的点（编排方已实读核实，勿"顺手修"）**：上表步骤顺序里 **Tauri 排在前端之前**，初看会让 Tauri 内嵌**上一轮**的 `desktop/dist`（= 用户看到旧 UI，正是 D-2 的症状面）。**实际不成立** —— `desktop/src-tauri/tauri.conf.json:10` 有 `"beforeBuildCommand": "npm run build"`，即 **`tauri build` 自己会先把前端构建好**再嵌入。因此后面那次 `step_frontend` 属**冗余但无害**的重建（`vite build` 产物名带内容哈希，两次内容相同 ⇒ 哈希相同，故 `step_python` 打包到的 `desktop/dist` 与 Tauri 内嵌的一致）。**这一条是"核实过"的结论，不是推测**。
2. **`build_tauri.bat` 单独跑是不够的** —— 它只执行 `npx tauri build`，**不构建 sidecar**（实读 `.bat` 确认：仅 vcvars → rustup → npx tauri build）。只跑它会让安装包里留下旧后端。
3. **桌面端真正的后端 = sidecar exe**；VSCode 扩展的后端 = `%USERPROFILE%/AgentGrap/AgentGrap.exe`。**两个都要验**。

## 2. 执行手册（编排方按此跑）

### 2.1 前置检查

1. `git log --oneline -1` + `git status --porcelain` → 全包改动必须在工作区，且**无未完工的包**。
2. 确认 `your_agent/**` 下无 `.py` 语法错误：`.venv/Scripts/python.exe -m compileall -q your_agent`。
3. 确认端口 8000 上没有旧实例在跑（构建本身不需要，但冒烟测试需要空端口）。

### 2.2 构建命令（**必须带 MSVC 环境**）

`build_all.py` 的 `step_tauri()` 直接跑 `npx tauri build`，**不带 vcvars**。
本机实测：裸 `cargo build` 能成功（rustc 自带 MSVC 探测），**但 Tauri 还要过 `rc.exe` 资源编译**，不保证。
**故走 vcvars 包装兜底，零成本消除该风险：**

```bash
cmd //c "call \"C:\Program Files (x86)\Microsoft Visual Studio\18\BuildTools\VC\Auxiliary\Build\vcvars64.bat\" && .venv\Scripts\python.exe build_all.py --no-deploy"
```

- 用 `--no-deploy`：跳过唯一的不可逆动作（部署到 `%USERPROFILE%/AgentGrap/`）。
- **不要**加 `--no-tauri`：那会**连 sidecar 一起跳过**（`main()` 第 287-288 行：`("Sidecar", step_sidecar) if not skip_tauri else None`）。
- ⛔ **绝不要加 `--no-release`** —— 这个参数名**极具误导性**：实读 `build_all.py:292-294` 确认，它跳过的是 **VSIX package / Green package / NSIS installer 三步**，即**交付物本身**（安装包、绿色包、vsix），而**不是**任何"对外发布"动作。加了它 = 白构建一场，**没有安装包**。`main()` 里**根本不存在** `step_release` 函数。
- 不要用全局 `python`（3.14.6）：其 `site-packages` 有 162 个 `dist-info/RECORD` 被本机透明加密驱动损坏。`.venv`（3.11.15）的 PyInstaller 6.21.0 与后端全部运行时依赖均可用（已逐项实读 import 验证）。
- **注意解释器切换的副作用**：现有 `dist/AgentGrap/_internal/` 里是 `_asyncio.pyd` 等 **`cp314`** 扩展（旧包用 3.14.6 构建）。改用 `.venv` 后这些会变成 `cp311`。**功能等价**，但因 `--clean` 会清 build 缓存，属**全量重建**，耗时更长。若 3.11 构建因某个依赖缺扩展而失败，**回退方案**是改用全局 3.14 构建（`build_all.py` 用 `sys.executable`，故只需换启动解释器），并接受其 site-packages 的已知损坏风险。

### 2.3 产物核对（mtime 必须晚于源码改动 mtime）

| 产物 | 路径 |
|---|---|
| sidecar | `desktop/src-tauri/resources/sidecar/your-agent-sidecar.exe` |
| Tauri 窗口 | `desktop/src-tauri/target/release/AgentGrap.exe` |
| 后端 | `dist/AgentGrap/AgentGrap.exe` |
| 内嵌窗口副本 | `dist/AgentGrap/_internal/tauri/AgentGrap.exe` |
| 绿色包 | `dist/AgentGrap-portable.zip` |
| 安装包 | `vscode-extension/installer/AgentGrap-Setup.exe` |

### 2.4 交付物重命名

`installer.nsi` 的 `OutFile` 是**固定名** `AgentGrap-Setup.exe`（实读确认，脚本内**无**改名逻辑；历史上的 `AgentGrap-Setup-0.5.0.exe` 是手工改名）。
**本次不做版本号变更**（`vscode-extension/package.json` 仍是 0.4.0，而现有安装包已叫 0.5.0 —— 版本序列本就混乱，擅自定版本号是幻觉）。
改为**用可自证的名字**标记本次整改：

```
vscode-extension/installer/AgentGrap-Setup-remediation-2026-10-25.exe
```

（复制而非改名，保留原 `AgentGrap-Setup.exe`。）

### 2.5 冒烟测试的具体做法（A4/A5/A6′ 的可执行形式）

**编排方已实读确认端口机制**：两个入口都读环境变量，故**端口完全可控**：

- `standalone_app.py:118` → `port = int(os.environ.get("YOUR_AGENT_PORT", "8000"))`（对应 `dist/AgentGrap/AgentGrap.exe`）
- `desktop/pyinstaller/sidecar_entry.py:33` → 同上（对应 `your-agent-sidecar.exe`）

**⇒ 必须显式设该环境变量**，否则默认 8000，可能与既有实例冲突、并把"启动失败"误读成"服务已在跑"。

```bash
# 冒烟 sidecar（控制台程序，可直接起）
YOUR_AGENT_PORT=8321 ./desktop/src-tauri/resources/sidecar/your-agent-sidecar.exe &
sleep 6
# A4/A5 路径穿越（判别探针：修复前 200 + index.html 2517B → 修复后 404）
curl --path-as-is -s -o /dev/null -w '%{http_code}\n' "http://127.0.0.1:8321/../../../../Windows/win.ini"
# A6 包含性校验（判别探针：修复前 404 File not found → 修复后 403 包含性文案）
curl --path-as-is -s -w '\n%{http_code}\n' "http://127.0.0.1:8321/preview?path=C:/nonexistent-probe-xyz.json"
# A6′ P8 deny-list（判别探针：修复前 200 + 815B 响应体 → 修复后 403 deny 文案）
curl --path-as-is -s -o /dev/null -w '%{http_code}\n' "http://127.0.0.1:8321/preview?path=<工程根>/.claude/settings.json"
```

> **不要**再用 `path=C:/Windows/win.ini` 作判据 —— 它**修复前后都是 403**（修复前走"扩展名不支持"分支、修复后走"包含性校验"分支），是**零判别力的恒真标准**，本轮已由 P2 验证方发现、编排方实读确认（升级 #15）。凡"修复前后取值相同"的探针一律不得作为 A4/A5/A6/A6′ 的证据。

**三条硬纪律**：

1. **`curl` 必须带 `--path-as-is`** —— 否则 curl 自己把 `..` 归一化掉，路径穿越探测会**假通过**（宪章 §5-5）。
2. **绝不打印敏感路径的响应体** —— A6′ 那条**只取状态码**（`-o /dev/null -w '%{http_code}'`）。本整改已发生两起凭证外泄，其一就是有人把 `/preview` 的响应体打了出来（升级 #14/#25）。
3. **`db_path` 不可用环境变量覆盖** ⇒ 起真后端**必然触碰用户真实库**（升级 #20）。故每次冒烟前后都要取**只读指纹**（`size` + `sha256`），并在报告中如实写出增量；**不得**因此就不做冒烟（那等于放弃 A4/A5 的唯一证据），也**不得**去改 `app.py` 加环境变量（超白名单）。另注：冒烟会占用该端口与一个 python 子进程，**测完必须收干净**（记下 PID，用完 kill 掉自己起的那个）。

### 2.5′ ⚠️ **绝不要用 `--help` 或任何未知参数试探 `build_all.py`**

`build_all.py:265-268` 的参数处理是：

```python
args = set(sys.argv[1:])
skip_tauri   = "--no-tauri"   in args
skip_deploy  = "--no-deploy"  in args
skip_release = "--no-release" in args
```

**它没有 argparse、不识别 `--help`、也不拒绝未知参数** ⇒ **任何**未识别的 argv 都会被**静默忽略**并**直接开始全量构建**。

> **真实事故（编排方自陈，2026-10-25 05:19）**：编排方为核实参数名是否正确而执行了 `.venv/Scripts/python.exe build_all.py --help`，结果**触发了全量构建**。所幸：① 管道被 `head` 关闭后进程即被断开杀掉；② 当时只走到 PyInstaller 的 sidecar 阶段，产出限于 `desktop/pyinstaller/{build,dist}/`（**可再生构建产物**）；③ **未触碰**任何已跟踪产物（`desktop/src-tauri/resources/sidecar/*.exe`、`desktop/dist/`、`vscode-extension/your-agent-latest.vsix` 的 mtime 均未变，证明 `--install` 与前端步骤都没跑到）。**损失为零，但这是一次真实的"侦察即开火"**。
>
> **⇒ 规则**：要确认参数名，**只读源码**（`build_all.py` 的 `main()`），**绝不执行**。要跑就一次性跑对：`--no-deploy`。
>
> **⇒ 构建前的强制清理（已实读核实）**：因 05:19 那次意外在 `desktop/pyinstaller/build/your-agent-sidecar/` 留下了**来自不一致工作树的** PyInstaller 工作目录，**正式构建前必须先删除该目录**（`rm -rf desktop/pyinstaller/build/`）——它是纯可再生产物，删掉只会强制重新分析，不会丢任何源码或用户数据。
> **不能依赖"`build_all.py` 会 `--clean`"来兜底** —— 实读确认：`--clean` **只出现在 `step_python`**（第 75-81 行，作用于根 `BUILD_DIR`）；`step_sidecar`（第 89-94 行）调的是 `build_sidecar.py --install`，**不带 `--clean`**（`build_sidecar.py` 仅在显式传 `--clean` 时才 `rmtree(dist_dir, build_dir)`）。故 `desktop/pyinstaller/build/` 会被**原地复用**。

### 2.6 构建前的「第二写者哈希闸门」（**强制，见 §4-6**）

```bash
.venv/Scripts/python.exe -c "
import hashlib
for f in ['your_agent/service/ws.py','your_agent/service/models_router.py','desktop/src/components/InputArea.tsx']:
    b=open(f,'rb').read(); print(f, hashlib.sha256(b).hexdigest()[:16], len(b))
"
```

与各包验证方报告里记录的指纹比对（P3: `ws.py`=`73293cb20e80883a`/56527B、`InputArea.tsx`=`e86f087e499fc92e`/34985B；P5 的指纹见 `reports/P5-stop.verify.md`）。**不吻合即 BLOCKED，不得构建。**

## 3. 验收标准（**核心是"装的是改后代码"，不是"构建成功"**）

| # | 命令 / 操作 | 期望（唯一值） |
|---|---|---|
| A1 | `git status --porcelain your_agent desktop/src` | **无已跟踪文件的未提交改动**（构建前全包改动已齐）。**⚠️ 已事前登记的例外（唯一）**：输出中允许出现且**只允许**出现 `?? your_agent/service/session_runtime.py` —— 该文件是**他方未跟踪写者**的产物（见 §4-8），不属本次整改、不在任何包的白名单内、**不会被收进交付产物**，编排方既无权提交也无权删除它。**除此之外**任何一行（尤其是 ` M ` 开头的已跟踪改动）都判 **FAIL** |
| A2 | 完整跑完 `--no-deploy` | 9 步中除 Deploy 外**全部 exit 0**，无 `BUILD FAILED` |
| A3 | 上表 6 个产物的 mtime | **晚于** `your_agent/service/ws.py` 的 mtime |
| A3′ | **前端产物一致性（防"窗口里是旧 UI"）**：比较 `desktop/dist/assets/index-*.js` 与 `dist/AgentGrap/_internal/frontend/assets/index-*.js` 的 sha256；并核对 `desktop/src-tauri/target/release/AgentGrap.exe` 的 mtime 晚于 `desktop/dist/assets/*.js` 的 mtime | **哈希相同**，且 Tauri exe 更新。<br>**为何必须有这一条（本项目真实历史事故）**：Tauri 窗口加载的是**内嵌**前端（`tauri.conf.json:7` `frontendDist: "../dist"`），**不是** FastAPI 从 `_internal/frontend` 提供的那份。曾出现过"`_internal/frontend` 是最新的、但 Tauri exe 落后 19 小时 ⇒ **用户窗口里看到的是旧前端**"。本轮之所以应一致，是因为 `tauri.conf.json:10` 的 `beforeBuildCommand: "npm run build"` 让 `tauri build` **自己会重建前端** —— **但这是推理，必须实测确认，不得采信** |
| A3″ | **前端哈希必须改变（防"改了源码但产物没变"）**：把构建后的 `desktop/dist/assets/index-*.js` 的 sha256，与**构建前**记录值 `86d0296c74137734aa1b3dc2bd27abb94ba277df99fa04a56956e376d854c60f`（2026-10-25 05:52 由编排方实测，原始回显见 `%TEMP%\ag_t10\prebuild_snapshot.json`）比对 | **必须不相等**。<br>**为何这条是全场最强判据（且非恒真）**：构建前 `desktop/dist/assets/index-*.js` 是 **2026-10-12** 的旧构建（实测 mtime `1791792976`，与包内 `_internal/frontend` 那份**互为同一哈希**）—— 亦即本轮 P2/P3/P5 对 `desktop/src/**` 的改动**当时尚未编译进任何产物**。因此"哈希变了"是**由本轮改动唯一可解释**的变化；若相等，即证明前端改动**根本没进包**（D-2 部署偏斜复发）⇒ 判 FAIL。此判据的判别力由**构建前实测的初值**保证，不依赖任何推测 |
| A4 | **冒烟（后端口）**：在空闲端口启动 `dist/AgentGrap/AgentGrap.exe`，`curl --path-as-is` 打穿越 | **404**（改前是 200/2517）—— 证明**安装包里的后端**含 SEC-1 修复 |
| ~~A5~~ | ~~**冒烟（sidecar）**：同上方式验证 `desktop/src-tauri/resources/sidecar/your-agent-sidecar.exe`~~ | **⛔ 本条已作废（口径错误，编排方自陈，见升级 #30）**。原写法把「桌面端真正 spawn 的那个后端」当成了事实，**但编排方从未核实过这一点**。实读推翻了三层假设：<br>① `desktop/src-tauri/src/lib.rs:95-97` 注释明确写着桌面端**不自动启动 sidecar** —— 因为它是 PyInstaller 包装器，后端（`AgentGrap.exe`）已经在跑 8000，而 `sidecar::start` 会先 `kill_port_8000()` **把它干掉**；<br>② `sidecar.rs:38` 只在**资源目录**里找 `sidecar/your-agent-sidecar.exe`，找不到就回退到 `Command::new("uvicorn")`；<br>③ 实测 `dist/AgentGrap/**`（即安装包载荷）内**完全不含 sidecar**，`_internal/tauri/` 只有 `AgentGrap.exe` 一个文件。<br>⇒ **正常流程根本不经过 sidecar，「包内 sidecar」不存在可验之物**。 |
| A5′ | **取代 A5 的实测结论**：① 载荷内 sidecar 条目数扫描；② 实读 `lib.rs:95-97` 与 `sidecar.rs:35-45` 确认取用路径与回退分支 | ① **0 条**（与 ① 自洽：既然载荷没有，就必须确认桌面端也不依赖它）；② 结论：桌面端**不依赖** sidecar，故 A5 作废不影响交付。<br>**附带发现（既有、非本次引入）**：三个 `your-agent-sidecar.exe` 副本**都不是合法 PE**（首两字节 `62 14`，非 `MZ`）。已核实 `git show HEAD:…` 的版本**同样是 `62 14`** ⇒ **HEAD 既有的状态，非本次构建引入**（仅大小差 15 KB）。若将来有人让 `find_binary` 走到 Some 分支去 spawn 它，会 spawn 失败。**本轮不处置**（属既有架构问题、超出整改范围），如实披露 |
| A6 | **冒烟（真判别探针）**：`curl --path-as-is -s "http://127.0.0.1:<端口>/preview?path=C:/nonexistent-probe-xyz.json"` | **403** 且响应体为 `Preview restricted to the project directory`（**状态码与文案都要断言**）。<br>**为何不用 `win.ini`**：独立验证方实测 + 编排方实读代码确认，`win.ini` **修复前后都是 403**（修复前因 `.ini` 不在扩展名白名单、修复后因包含性校验）→ 状态码**恒真、零判别力**。本探针修复前是 **404**、修复后 403 ⇒ 真判别。**装的是旧后端时本项会返回 404，故它能证明 SEC-2 修复确实进了包** |
| A6′ | **冒烟（P8 敏感路径 deny-list 是否进包）**：`curl --path-as-is -s "http://127.0.0.1:<端口>/preview?path=<工程根>/.claude/settings.json"` | **403**（P8 前为 `200 815`）。⚠️ **只记录状态码与字节数，绝不把响应体写进报告** —— 该文件含活凭证 |
| A7 | `vscode-extension/installer/AgentGrap-Setup.exe` 存在且大小 > 100MB | 存在 |
| A8 | 安装包内含 `your-agent-latest.vsix`（`step_nsis_installer` 已复制） | 由 NSIS 日志或 `installer.nsi:34` 载荷确认。<br>**强化（不实际安装就能验到「安装器载荷层」的唯一手段）**：保留 `makensis` 的完整 stdout，统计其中 `File:` 压缩条目数，与 `dist/AgentGrap/**` 的文件总数（**减去被 `/x` 排除者**）**加** 4 个 staging 文件（vsix + 3 个 ps1）相符。⚠️ **绝不通过"运行安装包"来验证载荷** —— 那会真的安装（写 `$PROFILE\AgentGrap`、写 HKCU 注册表、装 VSCode 扩展），属**不可逆外向动作** |
| A9 | 交付物已重命名/复制为 `AgentGrap-Setup-remediation-2026-10-25.exe` | 存在且与 A7 同大小 |
| A10 | **装的是新前端（锚点 1 · P4）**：在 `dist/AgentGrap/_internal/frontend/assets/index-*.js` 中检索 **`全部会话`**（P4 新增的 tooltip 文案） | **存在** |
| A10′ | **装的是新前端（锚点 2 · P7，与 A10 相互独立）**：同一 bundle 中检索 **`expected_updated_at`**（P7 让 `sessionSlice.ts` 随写请求发送的乐观锁字段；纯前端产物内出现此串 ⇒ P7 的前端改动也进了包） | **存在** |
| A11 | **对照串（防 A10/A10′ 空转）**：同一 bundle 中检索 `sessionRunning`（旧包**也有**，属恒真对照） | 存在（证明该文件确实是前端 bundle，A10/A10′ 的判定非空转） |
| A12 | **交付产物内不含活凭证**：`.venv/Scripts/python.exe docs/superpowers/orchestration/tools/credential_rescan.py`（**只输出路径与计数，绝不打印匹配内容**） | **除预期命中外零命中**（预期命中 = `.claude/settings.json`、`.your_agent/sessions.db`、`.env`、`dist/AgentGrap/.env`）。已实测的机理：`dist/AgentGrap/_internal/.claude/settings.json` 是 **`build-assets/` 那一份**（704 B、**顶层无 `env` 段**、sha256[:12]=`ff91a58548a5`，与 `build-assets/.claude/settings.json` **完全相同**），**不是**仓库根那份（842 B、含 `env.GITLAB_TOKEN`）⇒ **该文件设计上就不带凭证**。**构建后必须重跑**（本次已发生三起凭证外泄，见升级 #14/#25/#27）。<br>**⚠️ 编排方在此纠正过自己一次（升级 #29）**：本条原先写成"安装包内不含活凭证"，但**只验了 GitLab token 一种凭证**，未查 `.env`；实测 `dist/AgentGrap/.env` 与仓库根 `.env` **sha256 逐字节相同**（2517 B / 8 键）—— `package_green.py:38` 把它**原样复制**、`installer.nsi:30` 的 `/x` 又不排除它 ⇒ **`.env` 确实随包出货**。结论经查证**仍成立**（8 键全为配置项、**零凭证**），但依据不完整，故补 **A15** |
| A15 | **`.env` 随包出货这一点被显式验证（而非被漏看）**：① 断言 `dist/AgentGrap/.env` 与仓库根 `.env` **sha256 相同**（证明"原样复制"而非"被过滤/被截断"）；② 断言该 `.env` 内**形如凭证的值个数 = 0**（判定规则与闸门基准 B 一致：键名匹配 `token\|secret\|password\|api[_-]?key\|pat\|credential` 且值长 ≥ 16，或值本身整串 ≥ 32 个 `[A-Za-z0-9_\-.]`） | ① **相同**；② **0 个**。<br>**为何必须有这一条**：`.env` 是整条交付链上**唯一会被逐字节带出去的配置文件**（`package_green.py:38`）。今天它零凭证，**但这是实测结论、不是结构保证** —— 将来只要有人把真 key 写进 `.env`，绿色包与 NSIS 安装包就会**静默地一并带走**。A15 把这件事从"没人看过"变成"每次构建都被断言过"。<br>**风险披露（给用户）**：`AgentGrap-Setup.exe` / `AgentGrap-portable.zip` 内含你的 `.env` ⇒ **不要把它外发**；若将来往 `.env` 放真凭证，须先确认闸门 A12/A15 仍为 PASS |
| A13 | **NSIS `/x` 排除项的真实影响**：检索 `dist/AgentGrap/**` 内**任意层级**名为 `.your_agent` 或 `logs` 的条目数（对应 `installer.nsi:30` 的 `File /r /x ".your_agent" /x "logs"`） | **0 条**。⚠️ `/x` 在**任意目录层级**生效（本项目历史事故：`/x ".claude"` 曾把 `_internal/.claude/` 一并排除，导致安装包载荷**整个缺 skills**，而绿色包却有 ⇒ 两者静默不一致）。若非 0，则需判定该条目是否本就该发出去，并如实记录**安装包载荷与绿色包的差异**。已实测构建前为 0 |
| A14 | **历史事故未复发的反向哨兵**：`dist/AgentGrap/_internal/.claude/skills/` 存在且文件数 > 0 | **存在**（构建前实测 **29 个文件**）。这条专门兜 A13 那个历史漏洞 —— 若它变 0，说明 `installer.nsi` 的排除项又写回了 `.claude` |

**A10/A10′/A11 的取证设计**（为什么它能证伪 D-2）：
本机对 `.py` 透明加密使 grep 不可靠，但 `_internal/frontend/assets/index-*.js` 是**真实可读的 JS 文件**。
`全部会话` 与 `expected_updated_at` 都是**本轮改动独创**的串，**只可能**出现在**重建后的**前端 bundle 里。因此 A10 通过 ⇒ 打包链确实吃进了本轮前端改动。

> **本条通道已由编排方预验证（不是推测）**：编排方用 `npx vite build --outDir <系统临时目录>` 构建到临时目录（**不触碰 `desktop/dist`**，以免干扰在跑的验证方），再对新建 bundle 与现有打包产物做同一检索，实测矩阵如下：
>
> | 检索串 | 新构建 bundle | 现有打包产物内 | 判定 |
> |---|---|---|---|
> | `全部会话` | **True** | **False** | 锚点真实且**可证伪**（新旧可区分）✅ |
> | `expected_updated_at` | **True** | **False** | 第二个独立锚点同样可证伪 ✅ |
> | `sessionRunning` | True | True | 对照串 → 证明检索通道**非恒假** ✅ |
>
> 该预验证同时确认了两件事：(a) 前端**能**构建成功（`tsc` exit 0、`vite` exit 0、3191 modules、产物哈希 `index-CCqUbMJ1.js`）；(b) 上述三条检索在**构建前**处于 `False/False/True` 的初始态，因此打包后再检索若变为 `True/True/True`，变化**只能**由本轮改动解释。

A4/A5（行为冒烟）+ A10/A10′（产物指纹）是**本包最核心的证据组**：前者证明后端行为对，后者证明前端产物新（且分别锁定 P4 与 P7 两处独立改动）。
它们合起来直接反驳"改了源码但装的是旧代码"这一失败模式 —— 即 F-7「部署偏斜」的复发。

> **验证方须知（重要）**：打包**完成后**，旧 bundle 已被覆盖，上表的"现有打包产物内 = False"一列**将无法再现场观测**。故验证方**不得默认采信编排方记录的这一列**，须用下列任一方式**独立**确立"该检索串是新增的"（即证明 A10/A10′ 非空转）：
> (a) `git log -p -- <基线>..HEAD -- desktop/src/components/ContextIndicator.tsx desktop/src/store/sessionSlice.ts`，确认 `全部会话` / `expected_updated_at` 确为**本轮引入**；
> (b) 把前端源码 `git stash` 或 `git worktree add` 到**基线 commit `f53f5c8`**，构建到**系统临时目录**，检索同一串应为 **False**。
> 两者任取其一即可，务必在报告中贴出原始回显。

## 4. 已知风险

1. **构建耗时长**：Tauri 冷编译 + PyInstaller 双份 + NSIS 压缩，合计可能 20–45 分钟。**必须在 08:00 前启动**，否则 10:00 交付危险。
   - **磁盘**：实测 D: 剩 **13G / 97% 已用**（`dist` 500M + `desktop/src-tauri/target` 2.5G + `desktop/pyinstaller/{dist,build}` 225M + `build` 51M）。构建属**原地重建**，净增不多；但 **NSIS 压缩阶段是峰值**（要压 ~500M 载荷）。**若构建失败，第一件事查磁盘**。
   - **安全可清（纯构建产物，可再生成）**：`build/`（51M）、`desktop/pyinstaller/build/`（123M）、`desktop/pyinstaller/dist/`（102M）。
   - **绝不可删（用户产物 / 会让构建变慢）**：`desktop/src-tauri/target/`（删它 ⇒ Rust **冷编译**，反而更慢更危险）、`vscode-extension/installer/AgentGrap-Setup-0.4.9.exe` 与 `0.5.0.exe`（**用户既有发布产物，不是本次整改的**）、仓库根目录的 `ai-image-*.jpg/png`、`.your_agent/`（用户数据库）、`01_AgentGrap/`、`.workbuddy/`。
2. `step_python` 用 `sys.executable` 决定解释器 → **必须用 `.venv/Scripts/python.exe` 启动 build_all.py**，否则会退回损坏的 3.14。
3. Tauri 构建若因 WebView2 / 资源编译失败，回退方案：`cmd //c build_tauri.bat`，随后 `build_all.py --no-tauri --no-deploy`（前者补齐 Tauri+sidecar 之外？**注意**：`build_tauri.bat` 不含 sidecar，回退时应先单独跑 `desktop/pyinstaller/build_sidecar.py --install`）。
4. 构建会覆盖 `desktop/src-tauri/resources/sidecar/your-agent-sidecar.exe`、`your-agent-latest.vsix` 等已跟踪文件 → 交付前**不要** `git commit`，由编排方统一收尾。
5. **绝不执行 `step_deploy()`** —— 它会 `taskkill AgentGrap.exe`、`rmtree` 用户 `_internal/`、改写用户 VSCode `settings.json`。属不可逆外向动作，须用户明示批准。
6. **构建前必须做「第二写者哈希闸门」**（见 `00-plan.md` 升级 #23）：本工作区存在一个**不属于本次整改**的写者，故构建前须逐字节复算 `your_agent/service/ws.py` / `models_router.py` / `desktop/src/components/InputArea.tsx` 的 sha256，与各包验证方记录的指纹比对；不吻合即 **BLOCKED**，不得构建。
7. **`pytest tests/` 非密封，会写用户真实数据库**（见 `00-plan.md` 升级 #20）：`app.py:88` 写死 `db_path`、无环境变量可覆盖，`tests/test_service.py` 经 `TestClient` 触发 lifespan 即追加用户库。若本包需要跑 pytest，**只跑一次**，并贴出跑前/跑后的真实库只读指纹（`size`+`sha256`）自证。**不得**试图"顺手修"`app.py` 或 `tests/**`（超出白名单）。
8. **不得处置不属于本次整改的文件**：`your_agent/service/session_runtime.py` 与 `tests/test_session_runtime.py` 不是本整改任何包的产物（见升级 #23）。**不读、不改、不删、不 import**。已实测确认它们不会被收进 sidecar（spec 用显式 hiddenimports 列表，无 `--collect-submodules`；既有 sidecar 二进制中该字面量命中 0 次）——**构建后应复核这一结论仍成立**（在 `dist/AgentGrap/_internal/` 与 sidecar exe 中检索 `session_runtime`，期望命中 0）。
9. **基线失败数口径**：判据为 **failed ≤ 16**（`reports/pytest-baseline-failures.txt` 现列 17 条，其中 1 条已被他方修好；passed 数因他方新增测试由 168 漂到 ~193）。
10. **交付前凭证复扫闸门**（见升级 #25）：本整改已发生**两起**活凭证外泄（一次在编排方终端、一次在验证方报告文件里）。故本包交付前必须跑一次「真实凭证字面量全仓复扫」（以 `.claude/settings.json` 的值为基准，**只输出路径与计数、绝不打印匹配内容**），确认除 `.claude/settings.json` 与用户库外**零命中**。**特别检查你自己的构建日志**：`build_all.py` 的完整 stdout 可能回显配置内容 —— 若日志里出现凭证，**必须脱敏后再交付**。
11. **验收报告必须含构建所用 commit hash**，且该 hash 必须等于当时分支 HEAD（否则"装的不是被验证的代码"）。

## 5. 交付物

1. 构建日志（完整 stdout/stderr）→ `docs/superpowers/orchestration/reports/T10-package.dev.md`
2. 安装包 `AgentGrap-Setup-remediation-2026-10-25.exe` + 绿色包 `dist/AgentGrap-portable.zip`
3. 报告必含：**构建所用 commit hash**（且必须等于当时分支 HEAD）/ **A1–A14 逐条原始回显** / **未做·偏离**（必须存在）/ **遗留不确定项** / **A12 凭证闸门的完整输出** / **A3 各产物 mtime 对照表**