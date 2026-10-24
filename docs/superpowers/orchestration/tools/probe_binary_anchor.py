"""T10 判据 A3''''（二进制锚点取证）的量具。

用途：证明「交付产物确实是用当前源码构建的」，且能区分 P2 态与 P11 态源码。
为什么不能裸 grep：实测 PyInstaller 载荷是压缩的 —— 连必须存在的字符串字面量
（如 'reason=ws_disconnect'）在产物里 grep 计数都是 0。故必须解归档。

做法：CArchiveReader 打开 exe → 取出 PYZ.pyz → ZlibArchiveReader 读模块 →
对 your_agent.service.ws 的 code object 做**递归**搜索。

两个锚点（P11 修复的指纹）：
  NEG: 'clear_active_agent'  —— P2 态 ws.py 有 import（命中）；P11 已删（不命中）
  POS: '_owned_sessions'     —— P11 新增的局部变量名（命中）；P2 态不存在（不命中）

用法：
  python probe_binary_anchor.py <exe 路径> [更多 exe...]
对**第一轮产物**（负对照）应打印 NEG=命中 / POS=未命中；对本轮产物应相反。
负对照已冻结于 %TEMP%/ag_t10_negcontrol/round1_dist_AgentGrap.exe
（sha256 c5b202bd0267e5e5837b4f3d7259972dc6ce97f79e0676068c7c06cf7afbc660）。
"""
import hashlib
import io
import os
import sys
import tempfile

sys.stdout.reconfigure(encoding="utf-8")

from PyInstaller.archive.readers import CArchiveReader, ZlibArchiveReader  # noqa: E402

NEG = "clear_active_agent"
POS = "_owned_sessions"
MODULE = "your_agent.service.ws"


def _walk(code, path=""):
    """Yield every code object nested inside *code* (深度优先)."""
    yield path or "<module>", code
    for const in getattr(code, "co_consts", ()):
        if hasattr(const, "co_code"):
            yield from _walk(const, path + "/" + getattr(const, "co_name", "?"))


def probe(exe_path):
    raw = io.open(exe_path, "rb").read()
    out = {
        "path": exe_path,
        "size": len(raw),
        "sha256": hashlib.sha256(raw).hexdigest(),
        "magic": raw[:2],
    }
    print("=" * 78)
    print("文件 : %s" % exe_path)
    print("大小 : %d B" % out["size"])
    print("sha256: %s" % out["sha256"])
    print("magic: %r" % out["magic"])
    if raw[:2] != b"MZ":
        print("!! 不是 PE（MZ）—— 无法解归档，本探针不适用")
        out["error"] = "not_pe"
        return out

    archive = CArchiveReader(exe_path)
    pyz_bytes = archive.extract("PYZ.pyz")
    tmpdir = tempfile.mkdtemp(prefix="ag_anchor_")
    pyz_path = os.path.join(tmpdir, "PYZ.pyz")
    io.open(pyz_path, "wb").write(pyz_bytes)
    zarc = ZlibArchiveReader(pyz_path)

    if MODULE not in zarc.toc:
        print("!! PYZ 内找不到模块 %s" % MODULE)
        out["error"] = "module_missing"
        return out

    top = zarc.extract(MODULE)
    neg_hits, pos_hits = [], []
    for path, code in _walk(top):
        names = set(getattr(code, "co_names", ()))
        varnames = set(getattr(code, "co_varnames", ()))
        if NEG in names:
            neg_hits.append(path + " (co_names)")
        if POS in names or POS in varnames:
            pos_hits.append(path + " (co_names/co_varnames)")

    print("PYZ 条目数: %d" % len(zarc.toc))
    print("锚点 NEG %-22s : %s" % (NEG, ("命中 -> " + ", ".join(neg_hits)) if neg_hits else "未命中"))
    print("锚点 POS %-22s : %s" % (POS, ("命中 -> " + ", ".join(pos_hits)) if pos_hits else "未命中"))
    out["neg_hits"] = neg_hits
    out["pos_hits"] = pos_hits
    return out


def main(argv):
    if len(argv) < 2:
        print(__doc__)
        return 2
    results = [probe(p) for p in argv[1:]]
    print("=" * 78)
    print("判定口径：负对照（第一轮产物）应 NEG=命中 / POS=未命中；")
    print("          本轮产物应 NEG=未命中 / POS=命中。两者相反才说明判据有判别力。")
    for r in results:
        if r.get("error"):
            print("  %-70s ERROR=%s" % (r["path"], r["error"]))
        else:
            print(
                "  %-70s NEG=%s POS=%s"
                % (r["path"], "命中" if r["neg_hits"] else "未命中", "命中" if r["pos_hits"] else "未命中")
            )
    return 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv))