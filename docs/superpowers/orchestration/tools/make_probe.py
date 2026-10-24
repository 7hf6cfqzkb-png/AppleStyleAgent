# -*- coding: utf-8 -*-
"""生成 makensis 探针脚本：只把 OutFile 改到临时目录，其余逐字节不变。

为什么同目录：installer.nsi 用相对路径（`..\..\dist\AgentGrap\*.*`、`..\your-agent-latest.vsix`），
只有把副本放在**同一个目录**里，这些相对路径才与真实构建完全等价。
这样重跑 makensis 只为了拿到 `-V4` 的完整 File: 清单，**绝不覆盖交付物**。
"""
import io
import os
import sys

sys.stdout.reconfigure(encoding="utf-8")
REPO = r"d:\Users\Documents\00_Workspace\31_Agents\03_Agents\python-agent-project"
SRC = os.path.join(REPO, "vscode-extension", "installer", "installer.nsi")
DST = os.path.join(REPO, "vscode-extension", "installer", "_t10probe.nsi")
PROBE_OUT = r"C:\Users\user001\AppData\Local\Temp\ag_t10\probe.exe"

t = io.open(SRC, encoding="utf-8").read()
old = 'OutFile "AgentGrap-Setup.exe"'
new = 'OutFile "%s"' % PROBE_OUT
assert old in t, "未找到 OutFile 行，口径变了，停止"
out = t.replace(old, new, 1)
assert out != t
assert "AgentGrap-Setup.exe" not in out, "原 OutFile 仍在，会覆盖交付物"
io.open(DST, "w", encoding="utf-8", newline="\n").write(out)
print("已写探针脚本：", DST)
print("唯一改动：", old, "->", new)