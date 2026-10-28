# -*- coding: utf-8 -*-
"""问题一/问题二取证：从一份 Claude Code 会话 transcript（JSONL）里复算全部数字。

只读。不打印任何消息正文，只打印聚合量与不超过 60 字符的消息开头。

用法
----
    .venv/Scripts/python.exe repro/analyze_transcript.py [transcript.jsonl]

不给参数时使用录制本报告时的那份 transcript。因为 transcript 是 append-only 的，
事后重跑会得到**更大**的数字；报告里每个数字都必须连同"文件字节数 + 行数 +
本条命令的输出文件名"一起引用，才能被独立复算。
"""

from __future__ import annotations

import collections
import io
import json
import os
import re
import sys
from datetime import datetime

DEFAULT = (
    r"C:\Users\user001\.claude\projects"
    r"\d--Users-Documents-00-Workspace-31-Agents-03-Agents-python-agent-project"
    r"\399e7f60-fb3c-4fd4-a800-11a1ec2604da.jsonl"
)


def dt(s):
    try:
        return datetime.fromisoformat(s.replace("Z", "+00:00"))
    except Exception:
        return None


def blocks(msg):
    c = msg.get("content")
    return c if isinstance(c, list) else []


def block_chars(b):
    """一块内容的字符数；tool_result 的 content 可能是字符串或块数组。"""
    if not isinstance(b, dict):
        return 0
    if b.get("type") == "tool_result":
        c = b.get("content")
        if isinstance(c, str):
            return len(c)
        if isinstance(c, list):
            return sum(len((x or {}).get("text") or "") for x in c if isinstance(x, dict))
        return 0
    return len(b.get("text") or "") + len(b.get("thinking") or "")


def main(path: str) -> int:
    size = os.path.getsize(path)
    print(f"transcript : {path}")
    print(f"size       : {size:,} B   ({size / 1e6:.2f} MB)")
    print(f"mtime      : {datetime.fromtimestamp(os.path.getmtime(path)).isoformat(timespec='seconds')}")

    types = collections.Counter()
    launches = []           # (ts, tool_use_id, tool, desc, prompt_chars, bg)
    results = {}            # tool_use_id -> (ts, chars, is_error)  ← 仅""真结果"，不含异步启动回执
    acks = 0
    compactions = []        # (ts, pre, post, cumulative_dropped)
    big = []                # (chars, role, head)
    thinking_blocks = []    # chars per thinking block
    mod_warn = 0
    lines = bad = 0
    first_ts = last_ts = None

    with io.open(path, "r", encoding="utf-8", errors="replace") as f:
        for line in f:
            lines += 1
            line = line.strip()
            if not line:
                continue
            try:
                o = json.loads(line)
            except Exception:
                bad += 1
                continue
            ts = o.get("timestamp")
            if ts:
                if first_ts is None:
                    first_ts = ts
                last_ts = ts
            t = o.get("type")
            types[t] += 1
            msg = o.get("message") or {}

            # 并发修改警告：整行出现即计一次（量化用，不做逐条归因）
            if "has been modified" in line or "modified on disk" in line:
                mod_warn += 1

            if t == "assistant":
                for b in blocks(msg):
                    if not isinstance(b, dict):
                        continue
                    if b.get("type") == "thinking":
                        thinking_blocks.append(len(b.get("thinking") or ""))
                    elif b.get("type") == "tool_use":
                        if b.get("name") in ("Task", "Agent"):
                            inp = b.get("input") or {}
                            launches.append((
                                ts, b.get("id"), b.get("name"),
                                inp.get("description") or "",
                                len(inp.get("prompt") or ""),
                                bool(inp.get("run_in_background")),
                            ))
                    n = block_chars(b)
                    if n > 8000:
                        head = (b.get("text") or b.get("thinking") or "")[:60]
                        big.append((n, "assistant", head.replace("\n", " ")))
            elif t == "user":
                for b in blocks(msg):
                    if isinstance(b, dict) and b.get("type") == "tool_result":
                        tid = b.get("tool_use_id")
                        n = block_chars(b)
                        # 后台子智能体的 tool_result 只是"异步启动回执"，不是完成信号。
                        # 把它当完成会把 10 分钟的任务算成 0 秒（本脚本第一版就踩了这个坑）。
                        head_txt = ""
                        c = b.get("content")
                        if isinstance(c, str):
                            head_txt = c
                        elif isinstance(c, list):
                            head_txt = " ".join(
                                (x or {}).get("text") or "" for x in c if isinstance(x, dict)
                            )
                        if "Async agent launched" in head_txt:
                            acks += 1
                            continue
                        results[tid] = (ts, n, bool(b.get("is_error")))
                        if n > 8000:
                            head = ""
                            c = b.get("content")
                            if isinstance(c, str):
                                head = c
                            elif isinstance(c, list):
                                for x in c:
                                    if isinstance(x, dict) and x.get("text"):
                                        head = x["text"]
                                        break
                            big.append((n, "user/tool_result", head[:60].replace("\n", " ")))
            if t == "attachment":
                # 后台子智能体的真正完成信号：queued_command 里包着 <task-notification>，
                # 用 <tool-use-id> 才能和发起它的 tool_use 对上号。
                att = o.get("attachment") or {}
                if att.get("type") == "queued_command":
                    pr = att.get("prompt") or ""
                    m2 = re.search(r"<tool-use-id>([^<]+)</tool-use-id>", pr)
                    if m2:
                        results[m2.group(1)] = (ts, len(pr), "<status>failed" in pr)
            elif t == "system" and (o.get("subtype") or "") == "compact_boundary":
                m = o.get("compactMetadata") or {}
                compactions.append((
                    ts, m.get("preTokens"), m.get("postTokens"),
                    m.get("cumulativeDroppedTokens"),
                ))

    print(f"lines      : {lines:,}   bad_json={bad}")
    print(f"span       : {first_ts} → {last_ts}")
    a, b = dt(first_ts), dt(last_ts)
    if a and b:
        print(f"             {(b - a).total_seconds() / 3600:.2f} 小时")
    print("types      : " + ", ".join(f"{k}={v}" for k, v in types.most_common()))

    print("\n=== 问题一：子智能体 ===")
    print(f"启动次数   : {len(launches)}")
    durations = []
    returned = 0
    ret_chars = 0
    for i, (ts, tid, tool, desc, pc, bg) in enumerate(launches, 1):
        r = results.get(tid)
        if r:
            returned += 1
            ret_chars += r[1]
            d0, d1 = dt(ts), dt(r[0])
            dur = (d1 - d0).total_seconds() if (d0 and d1) else None
            if dur is not None:
                durations.append(dur)
            dur_s = f"{dur:8.0f}s" if dur is not None else "       —"
        else:
            dur_s = "   未返回"
        print(f"  {i:2d}. {tool:<5} bg={str(bg):<5} prompt={pc:>6,}字符  时长={dur_s}  {desc[:44]}")
    if durations:
        durations_sorted = sorted(durations)
        print(f"时长        : 最短 {durations_sorted[0]:.0f}s / 中位 {durations_sorted[len(durations_sorted)//2]:.0f}s / 最长 {durations_sorted[-1]:.0f}s")
    print(f"已返回      : {returned}/{len(launches)}   回报合计 {ret_chars:,} 字符   (异步启动回执 {acks} 条已排除)")

    print("\n=== 上下文压缩 ===")
    print(f"次数        : {len(compactions)}")
    for i, (ts, pre, post, cum) in enumerate(compactions, 1):
        print(f"  #{i:2d} {ts}  pre={pre}  post={post}  累计丢弃={cum}")

    print("\n=== 大消息（> 8000 字符，即上下文压力来源） ===")
    total_big = sum(x[0] for x in big)
    print(f"条数        : {len(big)}   合计 {total_big:,} 字符")
    for n, role, head in sorted(big, reverse=True)[:12]:
        print(f"  {n:>8,}  {role:<18} {head}")

    print("\n=== 问题二：thinking 体量 ===")
    if thinking_blocks:
        total = sum(thinking_blocks)
        print(f"块数        : {len(thinking_blocks)}")
        print(f"合计        : {total:,} 字符   平均 {total // len(thinking_blocks):,}   最大 {max(thinking_blocks):,}")
        print(f"超过 8000 字符的块: {sum(1 for x in thinking_blocks if x > 8000)}")
        over = sorted(thinking_blocks, reverse=True)[:5]
        print(f"最大五块    : {over}")

    print(f"\n并发修改警告（行级出现次数）: {mod_warn}")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1] if len(sys.argv) > 1 else DEFAULT))