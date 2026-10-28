# -*- coding: utf-8 -*-
"""问题二取证：从产品自己的 sessions.db 复算 thinking 体量与会话规模。

安全约束（必须遵守）
--------------------
* **只读**打开数据库（sqlite URI mode=ro），不写、不迁移、不 vacuum。
* 只输出**聚合量与类型分布**，绝不打印任何消息正文、标题原文或凭据。
* 数据库被其它进程占用时，退化为"复制到临时目录再读"，复制本身仍是只读。
  原始文件不会被修改（以运行前后的 mtime/size 自证）。

用法
----
    .venv/Scripts/python.exe repro/analyze_sessions_db.py [路径]

默认路径：<仓库根>/.your_agent/sessions.db
"""

from __future__ import annotations

import os
import shutil
import sqlite3
import sys
import tempfile

_HERE = os.path.abspath(__file__)
# repro → <报告目录> → review → superpowers → docs → 仓库根
for _ in range(6):
    _HERE = os.path.dirname(_HERE)
DEFAULT = os.path.join(_HERE, ".your_agent", "sessions.db")


def open_ro(path: str) -> sqlite3.Connection:
    uri = "file:" + path.replace("\\", "/") + "?mode=ro"
    try:
        con = sqlite3.connect(uri, uri=True)
        con.execute("SELECT 1 FROM messages LIMIT 1").fetchall()
        return con
    except Exception as e:  # 被占用 / WAL 不可写
        print(f"[warn] 只读直开失败（{type(e).__name__}），改为复制后读取")
        tmp = tempfile.mkdtemp(prefix="ag_db_ro_")
        dst = os.path.join(tmp, "sessions.db")
        shutil.copy2(path, dst)
        for suf in ("-wal", "-shm"):
            src = path + suf
            if os.path.exists(src):
                shutil.copy2(src, dst + suf)
        return sqlite3.connect(dst)


def main(path: str) -> int:
    if not os.path.exists(path):
        print(f"数据库不存在：{path}")
        return 2
    before = (os.path.getsize(path), os.path.getmtime(path))
    print(f"db      : {path}")
    print(f"size    : {before[0]:,} B")
    print(f"mtime   : {before[1]:.0f}")

    con = open_ro(path)
    cur = con.cursor()

    total = cur.execute("SELECT COUNT(*) FROM messages").fetchone()[0]
    sess = cur.execute("SELECT COUNT(*) FROM sessions").fetchone()[0]
    print(f"会话     : {sess}   消息行 {total:,}")

    print("\n=== 按类型：行数 / 内容字符数 ===")
    rows = cur.execute(
        "SELECT type, COUNT(*), SUM(LENGTH(content)) FROM messages GROUP BY type ORDER BY 2 DESC"
    ).fetchall()
    grand = sum(r[2] or 0 for r in rows) or 1
    for t, n, chars in rows:
        chars = chars or 0
        print(f"  {t:<12} {n:>7,} 行   {chars:>12,} 字符   {chars / grand * 100:5.1f}%")

    print("\n=== thinking ===")
    n, chars, mx = cur.execute(
        "SELECT COUNT(*), SUM(LENGTH(content)), MAX(LENGTH(content)) FROM messages WHERE type='thinking'"
    ).fetchone()
    print(f"  thinking 行 {n:,}   合计 {chars or 0:,} 字符   单行最大 {mx or 0:,} 字符")
    print(f"  占全部消息字符 {((chars or 0) / grand) * 100:.1f}%（分母含所有类型）")

    print("\n=== 每条消息平均字符（按类型）===")
    for t, n, chars in rows:
        if n:
            print(f"  {t:<12} 平均 {(chars or 0) / n:>8,.0f} 字符")

    print("\n=== 最重的 5 个会话（按消息字符总量）===")
    top = cur.execute(
        """SELECT session_id, COUNT(*), SUM(LENGTH(content)),
                  SUM(CASE WHEN type='thinking' THEN LENGTH(content) ELSE 0 END)
           FROM messages GROUP BY session_id ORDER BY 3 DESC LIMIT 5"""
    ).fetchall()
    for sid, n, chars, th in top:
        chars = chars or 0
        th = th or 0
        print(f"  {sid[:18]:<18} {n:>6,} 行   {chars:>11,} 字符   thinking 占 {th / max(chars, 1) * 100:5.1f}%")

    con.close()
    after = (os.path.getsize(path), os.path.getmtime(path))
    print(f"\n原库未改动: {'是' if before == after else '否 —— 需调查'}")
    return 0 if before == after else 1


if __name__ == "__main__":
    sys.exit(main(sys.argv[1] if len(sys.argv) > 1 else DEFAULT))