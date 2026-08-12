"""End-to-end WS test: verify the full profile payload reaches claude.exe.

Sends the same set of fields the frontend now sends when an "Aliyun Qwen"
profile is active: model, base_url, auth_token, and the four model-tier
mappings + max_context_tokens. Sensitive values come from env vars so no
secret is written into this git-tracked file.

Required env:
  TEST_AUTH_TOKEN  — ANTHROPIC_AUTH_TOKEN for the aliyun endpoint
Optional env (defaults match the verified aliyun config):
  TEST_BASE_URL, TEST_MODEL, TEST_HAIKU, TEST_SONNET, TEST_OPUS,
  TEST_SUBAGENT, TEST_MAX_CTX
"""
from __future__ import annotations

import asyncio
import json
import os
import sys
import time

import websockets

URI = "ws://127.0.0.1:8000/ws/chat"
TOTAL_TIMEOUT = 120.0
MSG_TIMEOUT = 60.0


def _payload() -> dict:
    token = os.environ.get("TEST_AUTH_TOKEN")
    if not token:
        print("ERROR: TEST_AUTH_TOKEN env var not set", flush=True)
        sys.exit(10)
    return {
        "type": "prompt",
        "text": "你好，请用一句话介绍你自己。",
        "session_id": "test_profile_payload",
        "model": os.environ.get("TEST_MODEL", "qwen3.8-max"),
        "base_url": os.environ.get(
            "TEST_BASE_URL",
            "https://token-plan.cn-beijing.maas.aliyuncs.com/apps/anthropic",
        ),
        "auth_token": token,
        "haiku_model": os.environ.get("TEST_HAIKU", "qwen3.6-flash"),
        "sonnet_model": os.environ.get("TEST_SONNET", "qwen3.8-max"),
        "opus_model": os.environ.get("TEST_OPUS", "qwen3.8-max"),
        "subagent_model": os.environ.get("TEST_SUBAGENT", "qwen3.7-max"),
        "max_context_tokens": int(os.environ.get("TEST_MAX_CTX", "983616")),
        "permission_mode": "bypassPermissions",
        "thinking_mode": "fast",
    }


async def main() -> int:
    payload = _payload()
    print(f"[t=0.0] connecting {URI}", flush=True)
    start = time.monotonic()
    async with websockets.connect(URI, max_size=10 * 1024 * 1024) as ws:
        await ws.send(json.dumps(payload, ensure_ascii=False))
        masked = {**payload, "auth_token": "***" + payload["auth_token"][-4:]}
        print(f"[t={time.monotonic()-start:.1f}] sent profile payload: "
              f"{json.dumps(masked, ensure_ascii=False)}", flush=True)

        got_assistant = False
        while time.monotonic() - start < TOTAL_TIMEOUT:
            try:
                raw = await asyncio.wait_for(ws.recv(), timeout=MSG_TIMEOUT)
            except asyncio.TimeoutError:
                print(f"[t={time.monotonic()-start:.1f}] TIMEOUT — FAILED",
                      flush=True)
                return 1
            msg = json.loads(raw)
            mtype = msg.get("type")
            if mtype == "assistant":
                got_assistant = True
                print(f"[t={time.monotonic()-start:.1f}] ASSISTANT: "
                      f"{msg.get('text','')[:300]}", flush=True)
            elif mtype == "thinking":
                print(f"[t={time.monotonic()-start:.1f}] THINKING: "
                      f"{msg.get('text','')[:120]}", flush=True)
            elif mtype == "tool_call":
                print(f"[t={time.monotonic()-start:.1f}] TOOL_CALL: "
                      f"{msg.get('tool')}", flush=True)
            elif mtype == "error":
                print(f"[t={time.monotonic()-start:.1f}] ERROR: "
                      f"{msg.get('message')}", flush=True)
                return 2
            elif mtype == "done":
                print(f"[t={time.monotonic()-start:.1f}] DONE (session="
                      f"{msg.get('session_id')})", flush=True)
                if got_assistant:
                    print("RESULT: PROFILE PAYLOAD COMMUNICATION SUCCESS",
                          flush=True)
                    return 0
                print("RESULT: done but NO assistant text — FAILED", flush=True)
                return 3
            else:
                print(f"[t={time.monotonic()-start:.1f}] {mtype}: "
                      f"{json.dumps(msg, ensure_ascii=False)[:200]}",
                      flush=True)
        print(f"[t={time.monotonic()-start:.1f}] TOTAL TIMEOUT — FAILED",
              flush=True)
        return 1


if __name__ == "__main__":
    sys.exit(asyncio.run(main()))
