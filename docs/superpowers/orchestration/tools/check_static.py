# -*- coding: utf-8 -*-
"""T10 静态判据组：A1 / A3 / A3' / A3'' / A7 / A8 / A10 / A10' / A11 / A13 / A14 / A15
（第二轮另加 A3'''' 二进制锚点取证，并用 ROUND 开关关掉第二轮不适用的 A3''）。

只读；不启动任何服务、不执行安装包、不改任何文件。

ROUND 开关（**测量前**设定，理由见 tasks/T10-package.md 第二轮变更段）：
  ROUND=1 → 跑 A3''（前端哈希必须改变）。仅第一轮成立：第一轮前前端产物是
            2026-10-12 的旧构建，重编必须换哈希。
  ROUND=2 → 关掉 A3''（**第二轮源码改动只有 ws.py，前端源码未变 ⇒ 前端产物
            哈希本就不该变，沿用必假 FAIL**），改跑 A3''''。
"""
import glob
import hashlib
import io
import json
import os
import subprocess
import sys

sys.stdout.reconfigure(encoding="utf-8")
REPO = r"d:\Users\Documents\00_Workspace\31_Agents\03_Agents\python-agent-project"
os.chdir(REPO)

ROUND = 2  # ← 编排方在第二轮开跑前设定：见模块 docstring 的 ROUND 开关说明

PRE = json.loads(io.open(
    r"C:\Users\user001\AppData\Local\Temp\ag_t10\prebuild_snapshot.json",
    encoding="utf-8").read())
OLD_JS = PRE["prereg_thresholds"]["A3_double_prime"].split("!= ")[1].split("；")[0].strip()

results = []


def rec(cid, ok, detail):
    results.append((cid, ok, detail))
    print("%-6s %-5s %s" % (cid, "PASS" if ok else "FAIL", detail))


def sha(p):
    h = hashlib.sha256()
    with open(p, "rb") as fh:
        for c in iter(lambda: fh.read(1 << 20), b""):
            h.update(c)
    return h.hexdigest()


print("=" * 78)
print("A1 · git 状态（唯一允许的例外：他方未跟踪文件 session_runtime.py 一族）")
out = subprocess.run(["git", "status", "--porcelain", "your_agent", "desktop/src"],
                     capture_output=True, text=True).stdout.strip()
lines = [l for l in out.split("\n") if l.strip()]
# 第二轮（P11 之后）实测的**起点状态**：本目录下被跟踪的 `*.py.txt` 迁移镜像有 8 个处于
# M 状态（P1–P8 改过对应源码、06:08 重导出过，但**尚未提交**），另有他方未跟踪文件
# `session_runtime.py` **及其迁移镜像** `.py.txt` 共 2 行。
# ⇒ 第二轮开跑前编排方**已把 8 个镜像提交**（迁移镜像提交），故此处 `allowed` 只需再容纳
# `session_runtime.py.txt` 这一行 —— 它是**那个他方文件的派生镜像**，与 `.py` 本体同属
# 升级 #23 定性过的"非本整改产物"，不是本轮的越界编辑。
# 注意：本行**在第二轮构建之前**修好，不是等 A1 红了再放宽（见 escalate #35 / 量具预检纪律）。
allowed = {
    "?? your_agent/service/session_runtime.py",
    "?? your_agent/service/session_runtime.py.txt",
}
bad = [l for l in lines if l not in allowed]
rec("A1", not bad, "输出=%r；越界行=%r" % (lines, bad))
print("    [提示] 若此处出现 `M *.py.txt` 行，说明迁移镜像**尚未提交**；第二轮已提交，"
      "不应再出现（出现即值得查）")

print()
print("=" * 78)
print("A3 · 产物 mtime 必须晚于最后改动的源码")
ws = os.path.getmtime("your_agent/service/ws.py")
arts = ["dist/AgentGrap/AgentGrap.exe",
        "desktop/src-tauri/target/release/AgentGrap.exe",
        "desktop/dist/index.html",
        "vscode-extension/your-agent-0.4.0.vsix",
        "dist/AgentGrap-portable.zip",
        "vscode-extension/installer/AgentGrap-Setup.exe"]
for a in arts:
    if not os.path.exists(a):
        rec("A3", False, "缺失 %s" % a)
        continue
    m = os.path.getmtime(a)
    rec("A3", m > ws, "%-62s mtime=%.0f %s ws.py=%.0f" %
        (a, m, ">" if m > ws else "<=", ws))

print()
print("=" * 78)
print("A3' · 前端产物一致性（Tauri 窗口加载的是内嵌前端）")
dd = sorted(glob.glob("desktop/dist/assets/index-*.js"))
pk = sorted(glob.glob("dist/AgentGrap/_internal/frontend/assets/index-*.js"))
ddm = {os.path.basename(p): sha(p) for p in dd}
pkm = {os.path.basename(p): sha(p) for p in pk}
# `big` 供本组末尾的 A10/A10'/A11 使用；**必须在分支之外定义**（曾因放进
# ROUND==1 分支导致第二轮 NameError —— 编排方自己引入的量具回归）。
big = [p for p in dd if os.path.getsize(p) > 100000]
rec("A3'", ddm == pkm, "desktop/dist=%s ; _internal/frontend=%s" % (ddm, pkm))
tauri = "desktop/src-tauri/target/release/AgentGrap.exe"
if dd and os.path.exists(tauri):
    newest_js = max(os.path.getmtime(p) for p in dd)
    mt = os.path.getmtime(tauri)
    # ⚠️ 该子判据**已知是判据设计错误**，故**不计入判定**、仅作信息打印：
    # build_all.py 步骤序为 Sidecar→Tauri→Frontend，而 tauri.conf.json 的
    # beforeBuildCommand 会让 Tauri 先构建一次前端，step_frontend 随后再建一次
    # ⇒ 前端产物**必然**比 Tauri exe 晚 ~7s。第一轮已因此改为二进制内容取证。
    print("A3'    [信息] Tauri exe mtime=%.0f vs 最新前端 js mtime=%.0f（后者必然更晚，见注释）"
          % (mt, newest_js))

print()
print("=" * 78)
# ROUND=1 时跑 A3''（前端哈希必须改变 —— 仅第一轮成立）；
# ROUND=2 时 A3'' 作废、改跑 A3''''（二进制锚点）。理由见 tasks/T10-package.md 第二轮变更段。
if ROUND == 1:
    print("A3'' · 前端哈希必须改变（构建前是 2026-10-12 的旧构建）")
    rec("A3''", bool(big), "大 bundle=%s" % [os.path.basename(p) for p in big])
    for p in big:
        h = sha(p)
        rec("A3''", h != OLD_JS,
            "%s sha256=%s %s 构建前旧值 %s" %
            (os.path.basename(p), h[:16], "!=" if h != OLD_JS else "==", OLD_JS[:16]))
else:
    print("A3'' · 【第二轮作废，不评估】前端源码未变 ⇒ 前端产物哈希本就不该变。")
    print("       （若沿用会假 FAIL。理由见 tasks/T10-package.md 第二轮变更段）")
    print("       替代判据 A3'''' 见本组末尾 · 二进制锚点取证。")

print()
print("=" * 78)
print("A7 / A9 · 安装器存在与体积")
inst = "vscode-extension/installer/AgentGrap-Setup.exe"
sz = os.path.getsize(inst)
rec("A7", sz > 100 * 1024 * 1024, "%s = %d B (%.1f MB)" % (inst, sz, sz / 1048576))

print()
print("=" * 78)
print("A8 · 【本组不评估 —— 口径已作废，改由 tools/check_a8.py 逐文件核对】")
print("   为什么作废：本处原实现把「dist 文件未压缩字节总和 + 4 个暂存文件」与")
print("   makensis 自报的 `Install data` 总字节做等值比较，且把第一轮构建日志里的")
print("   数值硬编码成常量（MAKENSIS_UNCOMPRESSED = 488684370）。两个问题：")
print("   (a) 总字节把 NSIS 的脚本/头/CRC 等开销算了进去，属**噪声判据**；")
print("   (b) 硬编码常量对第二轮**必然过期** ⇒ 会假 FAIL。")
print("   第一轮的修正版是**逐文件核对**（文件集合相等 + 每文件未压缩字节数逐一相等），")
print("   在 tools/check_a8.py，且已在第一轮实测通过（287 条 == 磁盘 287 条）。")
print("   第二轮必须**改用** check_a8.py —— 不要回到总字节法。")

# 仍打印 dist 侧的文件计数与被 /x 排除项，供 A13/A8' 参考（不参与判定）
nfiles, excluded = 0, []
for r, d, f in os.walk("dist/AgentGrap"):
    base = os.path.basename(r)
    for x in f:
        p = os.path.join(r, x)
        nfiles += 1
        rel = os.path.relpath(p, "dist/AgentGrap").replace(os.sep, "/")
        if base in (".your_agent", "logs") or "/.your_agent/" in "/" + rel or "/logs/" in "/" + rel:
            excluded.append(rel)
print("   [信息] dist/AgentGrap 文件数 = %d，被 /x 排除者 = %d 条 %r"
      % (nfiles, len(excluded), excluded))
# 注意：A13 由下方独立区块判定，此处**不得**重复 rec（曾误加一条造成重复计数）。

print()
print("=" * 78)
print("A10 / A10' / A11 · 装的是新前端（锚点 + 对照串）")
if not big:
    rec("A10", False, "找不到大 bundle")
else:
    blob = io.open(big[0], encoding="utf-8", errors="ignore").read()
    for cid, needle, want in (("A10", "\u5168\u90e8\u4f1a\u8bdd", True),
                              ("A10'", "expected_updated_at", True),
                              ("A11", "sessionRunning", True)):
        got = needle in blob
        rec(cid, got == want, "%s 在 %s 中 = %s（期望 %s）" %
            (repr(needle), os.path.basename(big[0]), got, want))

print()
print("=" * 78)
print("A13 · NSIS /x 排除项的任意层级影响")
rec("A13", len(excluded) == 0, "命中 %d 条 %r" % (len(excluded), excluded))

print()
print("=" * 78)
print("A14 · 历史事故反向哨兵：_internal/.claude/skills/ 非空")
sk = glob.glob("dist/AgentGrap/_internal/.claude/skills/**/*", recursive=True)
sk = [p for p in sk if os.path.isfile(p)]
rec("A14", len(sk) > 0, "文件数 = %d" % len(sk))

print()
print("=" * 78)
print("A15 · .env 随包出货：原样复制 + 内无凭证形值")
a, b = ".env", "dist/AgentGrap/.env"
ha, hb = sha(a), sha(b)
rec("A15", ha == hb, "sha256 相同 = %s (%s vs %s)" % (ha == hb, ha[:16], hb[:16]))
import re as _re
SEC = _re.compile(r"(token|secret|password|passwd|api[_-]?key|pat|credential)", _re.I)
TOK = _re.compile(r"[A-Za-z0-9_\-\.]{32,}")
cred = []
for raw in io.open(b, encoding="utf-8", errors="replace").read().splitlines():
    s = raw.strip()
    if not s or s.startswith("#") or "=" not in s:
        continue
    k, v = s.split("=", 1)
    v = v.strip().strip('"').strip("'")
    if (SEC.search(k.strip()) and len(v) >= 16) or TOK.fullmatch(v):
        cred.append(k.strip())
rec("A15", len(cred) == 0, "凭证形键 = %d 个 %r" % (len(cred), cred))

if ROUND == 2:
    print()
    print("=" * 78)
    print("A3'''' · 二进制锚点取证（第二轮的替代判据）")
    print("  负对照 = 第一轮产物冻结副本（第二轮构建**之前**冻结，因为构建会覆盖 dist 里的原件）")
    import importlib.util as _ilu
    spec = _ilu.spec_from_file_location(
        "probe_binary_anchor",
        "docs/superpowers/orchestration/tools/probe_binary_anchor.py")
    m = _ilu.module_from_spec(spec)
    spec.loader.exec_module(m)
    NEG_EXE = r"C:\Users\user001\AppData\Local\Temp\ag_t10_negcontrol\round1_dist_AgentGrap.exe"
    NEG_SHA = "c5b202bd0267e5e5837b4f3d7259972dc6ce97f79e0676068c7c06cf7afbc660"
    cur = m.probe("dist/AgentGrap/AgentGrap.exe")
    neg = m.probe(NEG_EXE)
    # ① 负对照必须真是第一轮产物（防"拿两边都是新的"来做假对照）
    rec("A3''''", neg["sha256"] == NEG_SHA,
        "负对照 sha256=%s 期望=%s" % (neg["sha256"][:16], NEG_SHA[:16]))
    # ② 负对照读数必须是我们预测的那一侧（否则判据无判别力）
    rec("A3''''", bool(neg["neg_hits"]) and not neg["pos_hits"],
        "负对照 NEG=%d 命中 / POS=%d 命中（期望 NEG>0 且 POS=0）"
        % (len(neg["neg_hits"]), len(neg["pos_hits"])))
    # ③ 本轮产物必须是**相反**读数
    rec("A3''''", not cur["neg_hits"] and bool(cur["pos_hits"]),
        "本轮产物 NEG=%d 命中 / POS=%d 命中（期望 NEG=0 且 POS>0）%s"
        % (len(cur["neg_hits"]), len(cur["pos_hits"]),
           " POS路径=" + str(cur["pos_hits"]) if cur["pos_hits"] else ""))
    # ④ 本轮产物与负对照不得逐字节相同（否则等于没重建）
    rec("A3''''", cur["sha256"] != neg["sha256"],
        "本轮 sha256=%s vs 负对照=%s" % (cur["sha256"][:16], neg["sha256"][:16]))

print()
print("=" * 78)
fails = [c for c, ok, _ in results if not ok]
print("总判定：%s（%d 条通过 / %d 条失败）" %
      ("PASS" if not fails else "FAIL", sum(1 for _, ok, _ in results if ok), len(fails)))
if fails:
    print("失败判据：", sorted(set(fails)))
sys.exit(1 if fails else 0)