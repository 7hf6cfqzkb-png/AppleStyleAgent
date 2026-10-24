# -*- coding: utf-8 -*-
"""阳性对照：证明 credential_rescan 的**基准 B（.env 路）**真的能变红。

为什么必须做：闸门若永远不触发，就等于没有闸门 —— 而"零命中"的读数会被误当成"安全"。
本测试在**临时目录**里造一个假仓库（含假 .env + 一个泄漏该值的源文件），
把闸门模块的 REPO 指过去，断言「泄漏文件」被列为**预期外命中**。
全程不写、不改、不读仓库里的任何真实文件；用的也是**编造的假值**，不是任何真凭证。
"""
import importlib.util
import os
import shutil
import sys
import tempfile

sys.stdout.reconfigure(encoding="utf-8")

REPO = r"d:\Users\Documents\00_Workspace\31_Agents\03_Agents\python-agent-project"
GATE = os.path.join(REPO, "docs", "superpowers", "orchestration",
                    "tools", "credential_rescan.py")
assert os.path.exists(GATE), GATE

# 编造的假凭证：形如 <prefix><32 位hex>，长度足够触发 baseline B
FAKE = "faketoken-0123456789abcdef0123456789abcdef"
assert len(FAKE) >= 32

tmp = tempfile.mkdtemp(prefix="gate_pos_")
try:
    os.makedirs(os.path.join(tmp, ".git"))          # 让 _find_repo 认它是仓库根
    with open(os.path.join(tmp, ".env"), "w", encoding="utf-8") as fh:
        fh.write("AGENT_MEMORY_DIR=.memory\n")
        fh.write("FAKE_SERVICE_TOKEN=%s\n" % FAKE)  # 键名含 token 且值像凭证
    with open(os.path.join(tmp, "leaked.py"), "w", encoding="utf-8") as fh:
        fh.write("# 故意泄漏：\nAPI = \"%s\"\n" % FAKE)
    with open(os.path.join(tmp, "clean.py"), "w", encoding="utf-8") as fh:
        fh.write("API = None\n")

    spec = importlib.util.spec_from_file_location("cred", GATE)
    cred = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(cred)
    cred.REPO = tmp                                  # 指向假仓库

    forms = cred.harvest_env_literals()
    labels = sorted(set(lbl for lbl, _ in forms))
    print("基准 B 从假 .env 派生出的形态：", labels)
    assert forms, "基准 B 未从假 .env 派生任何形态 ⇒ 该路失效（阳性对照失败）"

    hits, scanned = cred.scan(forms)
    hit_paths = sorted(p for p, _, _ in hits)
    print("命中路径：", hit_paths, " 扫描数 =", scanned)

    assert "leaked.py" in hit_paths, \
        "泄漏文件未被命中 ⇒ 闸门对本形态失明（阳性对照失败）"
    assert "clean.py" not in hit_paths, \
        "干净文件被误判 ⇒ 假阳性，闸门会淹没在噪声里"
    assert ".env" in hit_paths, "假 .env 自身未命中，说明检索逻辑有别的错"

    unexpected = [p for p in hit_paths if p not in cred.EXPECTED]
    assert unexpected == ["leaked.py"], "预期外命中集合不对：%r" % unexpected

    print("\n阳性对照 PASS —— 基准 B 确实能变红，且干净文件不误报。")
    print("（同时反证：仓库实跑时基准 B 得 0 个形态、报告零命中，"
          "是**真的没有**，不是「永远不触发」。）")
finally:
    shutil.rmtree(tmp, ignore_errors=True)