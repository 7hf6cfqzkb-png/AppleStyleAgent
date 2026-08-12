"""One-off test: can communication complete using ONLY the env in .claude/settings.json?

Sends a WS prompt with NO base_url and NO api_key, so the aliyun/Bailian
endpoint + token must come from the project .claude/settings.json env section
(read by claude.exe via CLAUDE_CONFIG_DIR + setting_sources=["user"]).
"""
from __future__ import annotations

import asyncio
import json
import sys
import time

import websockets

URI = "ws://127.0.0.1:8000/ws/chat"
TOTAL_TIMEOUT = 120.0  # seconds overall
MSG_TIMEOUT = 60.0     # seconds between messages


async def main() -> int:
    payload = {
        "type": "prompt",
        "text": "你好，请用一句话介绍你自己。",
        "session_id": "test_settings_only",
        # Model only — what the frontend sends when the qwen3.8-max profile
        # is selected. Deliberately NO base_url / NO api_key.
        "model": "qwen3.8-max",
        "permission_mode": "bypassPermissions",
        "thinking_mode": "fast",
    }
    print(f"[t=0.0] connecting {URI}", flush=True)
    start = time.monotonic()
    async with websockets.connect(URI, max_size=10 * 1024 * 1024) as ws:
        await ws.send(json.dumps(payload, ensure_ascii=False))
        print(f"[t={time.monotonic()-start:.1f}] sent prompt (model=qwen3.8-max, "
              "no base_url, no api_key)", flush=True)

        got_assistant = False
        while time.monotonic() - start < TOTAL_TIMEOUT:
            try:
                raw = await asyncio.wait_for(ws.recv(), timeout=MSG_TIMEOUT)
            except asyncio.TimeoutError:
                print(f"[t={time.monotonic()-start:.1f}] TIMEOUT waiting for next "
                      "message — communication FAILED", flush=True)
                return 1
            msg = json.loads(raw)
            mtype = msg.get("type")
            if mtype == "assistant":
                got_assistant = True
                text = msg.get("text", "")
                print(f"[t={time.monotonic()-start:.1f}] ASSISTANT: {text[:300]}",
                      flush=True)
            elif mtype == "thinking":
                print(f"[t={time.monotonic()-start:.1f}] THINKING: "
                      f"{msg.get('text','')[:120]}", flush=True)
            elif mtype == "tool_call":
                print(f"[t={time.monotonic()-start:.1f}] TOOL_CALL: "
                      f"{msg.get('tool')}", flush=True)
            elif mtype == "error":
                print(f"[t={time.monotonic()-start:.1f}] ERROR: {msg.get('message')}",
                      flush=True)
                return 2
            elif mtype == "done":
                print(f"[t={time.monotonic()-start:.1f}] DONE (session="
                      f"{msg.get('session_id')})", flush=True)
                if got_assistant:
                    print("RESULT: COMMUNICATION SUCCESS (settings.json env only)",
                          flush=True)
                    return 0
                print("RESULT: done received but NO assistant text — FAILED",
                      flush=True)
                return 3
            else:
                print(f"[t={time.monotonic()-start:.1f}] {mtype}: "
                      f"{json.dumps(msg, ensure_ascii=False)[:200]}", flush=True)

        print(f"[t={time.monotonic()-start:.1f}] TOTAL TIMEOUT — FAILED", flush=True)
        return 1


if __name__ == "__main__":
    sys.exit(asyncio.run(main()))
