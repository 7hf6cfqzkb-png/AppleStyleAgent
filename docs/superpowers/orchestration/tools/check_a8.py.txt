# -*- coding: utf-8 -*-
"""A8（重写后的正确口径）：makensis 载荷清单 与 dist/AgentGrap 逐文件集合相等。

原 A8 写的是「File: 条目数 == dist 文件数 + 4」—— 实测 makensis 的 `File:` 行**混有**
目录遍历行（`Descending to:` / `Returning to:`）与 2 条插件行（`nsExec.dll`，由
`nsExec::ExecToLog` 自动加入且**同一文件出现两次**）⇒ 拿行数当文件数**必然对不上**，
属编排方判据设计错误（与 win.ini 那条同类）。故改为**逐文件核对**，并逐文件核对未压缩字节数。

判据：
  1. 载荷文件集合 == dist/AgentGrap/** （应用 /x 排除）∪ {4 个暂存文件}
  2. 每个文件的未压缩字节数与磁盘实际字节数逐一相等
全程只读；探针 exe 与探针 nsi 用完即删。
"""
import io
import os
import re
import sys

sys.stdout.reconfigure(encoding="utf-8")
REPO = r"d:\Users\Documents\00_Workspace\31_Agents\03_Agents\python-agent-project"
LOG = r"C:\Users\user001\AppData\Local\Temp\ag_t10\probe_makensis.log"
PAYLOAD_ROOT = r"..\..\dist\AgentGrap"
STAGING = {"your-agent-latest.vsix", "configure-settings.ps1",
           "install-extension.ps1", "install.ps1"}

raw = open(LOG, "rb").read()
for enc in ("cp936", "utf-8", "mbcs"):
    try:
        text = raw.decode(enc)
        print("日志解码用 %s 成功" % enc)
        break
    except (UnicodeDecodeError, LookupError):
        continue
else:
    text = raw.decode("utf-8", "replace")
    print("!! 只能用 replace 解码，中文名可能对不上")

RE_DESC = re.compile(r'^File: Descending to: "(.*)"\s*$')
RE_RET = re.compile(r'^File: Returning to: "(.*)"\s*$')
# makensis 在 -V4 下有**两种**印刷形态：
#   "[compress] <压缩后>/<原始> bytes"  —— 真压缩
#   "[compress] <原始> bytes"           —— 未压缩存储（小文件或压不动）
# 原始字节数总是**最后一个**数字。只认双数形态会漏掉 23 个文件 ⇒ 假"缺失"。
RE_FILE = re.compile(
    r'^File: "(.*?)"(?:->"(.*?)")? \[compress\] (\d+)(?:/(\d+))? bytes\s*$')

cur = PAYLOAD_ROOT   # `File /r` 先列根目录的文件，之后才 Descending
packed = {}       # 归一化后的相对路径 -> 未压缩字节
plug = []
for ln in text.split("\n"):
    ln = ln.rstrip("\r")
    m = RE_DESC.match(ln)
    if m:
        cur = m.group(1).rstrip("\\")
        continue
    m = RE_RET.match(ln)
    if m:
        cur = m.group(1).rstrip("\\")
        continue
    m = RE_FILE.match(ln)
    if not m:
        continue
    name, dest = m.group(1), m.group(2)
    unc = int(m.group(4) if m.group(4) is not None else m.group(3))
    if dest is not None:
        plug.append((name, dest, unc))
        continue
    # 4 个暂存文件由第二个 SetOutPath 块直接 File，makensis 不打 Descending 行，
    # 故它们的 cur 仍停在载荷根 —— 按基名归位到 installer 目录（这 4 个名字在载荷内不存在）。
    if name in STAGING and cur == PAYLOAD_ROOT:
        packed[name] = unc
        continue
    full = os.path.normpath(os.path.join(cur, name))
    packed[full.replace("/", "\\")] = unc

print("解出载荷文件条目 = %d ；插件条目 = %d %s" % (len(packed), len(plug), plug))

# ---- 磁盘实际 ----
disk = {}
for r, d, f in os.walk(os.path.join(REPO, "dist", "AgentGrap")):
    base = os.path.basename(r)
    if base in (".your_agent", "logs"):
        continue
    for x in f:
        p = os.path.join(r, x)
        rel = os.path.relpath(p, os.path.join(REPO, "dist", "AgentGrap"))
        disk[os.path.normpath(os.path.join(PAYLOAD_ROOT, rel))] = os.path.getsize(p)
for s in STAGING:
    p = os.path.join(REPO, "vscode-extension" if s.endswith(".vsix") else
                     os.path.join("vscode-extension", "installer"), s)
    disk[s] = os.path.getsize(p)

print("磁盘侧应有条目 = %d" % len(disk))

only_log = sorted(set(packed) - set(disk))
only_disk = sorted(set(disk) - set(packed))
print()
print("只在 makensis 清单里（磁盘上没有）= %d %r" % (len(only_log), only_log[:10]))
print("只在磁盘上（没被打进包）      = %d %r" % (len(only_disk), only_disk[:10]))

mismatch = [(k, packed[k], disk[k]) for k in sorted(set(packed) & set(disk))
            if packed[k] != disk[k]]
print("字节数不一致的文件            = %d" % len(mismatch))
for k, a, b in mismatch[:10]:
    print("    %s  包内=%d 磁盘=%d" % (k, a, b))

ok = not only_log and not only_disk and not mismatch
print()
print("A8 判定：%s" % ("PASS —— 载荷集合与字节数逐文件吻合" if ok else "FAIL"))
print("附：makensis 自报未压缩 Install data = 488684370；"
      "清单内文件未压缩合计 = %d；差额 = %d（NSIS 数据块/目录树/卸载器开销）"
      % (sum(packed.values()), 488684370 - sum(packed.values())))
sys.exit(0 if ok else 1)