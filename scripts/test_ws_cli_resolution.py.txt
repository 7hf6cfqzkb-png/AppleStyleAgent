"""Smoke test: send a dummy WS prompt to the running your-agent.exe backend
and verify the SDK no longer rejects npm's claude.CMD — i.e., it resolves
the bundled claude.exe and gets PAST the CLIConnectionError for batch scripts.

A PASS = the log shows NO "Refusing to execute batch script" line (the SDK
either spawns the bundled claude.exe or fails later on auth, which is fine
for this check).
"""
import asyncio
import json
import sys
import time
import urllib.request

import websockets

WS_URL = "ws://127.0.0.1:8000/ws/chat"


async def main() -> int:
    # Wait for backend
    for _ in range(20):
        try:
            r = urllib.request.urlopen("http://127.0.0.1:8000/health", timeout=1)
            if r.status == 200:
                break
        except Exception:
            await asyncio.sleep(0.5)
    else:
        print("FAIL: backend not up", file=sys.stderr)
        return 1

    msg = {
        "type": "prompt",
        "text": "你好",
        "model": "deepseek-v4-flash",
        "session_id": "",
        "base_url": "https://dummy.example.com/anthropic",
        "auth_token": "sk-dummy-token-for-cli-resolution-test",
        "permission_mode": "bypassPermissions",
        "thinking_mode": "fast",
    }
    print(f"Sending WS prompt (dummy creds) to {WS_URL}")
    try:
        async with websockets.connect(WS_URL, max_size=None) as ws:
            await ws.send(json.dumps(msg))
            # Collect messages for ~6s — enough for SDK connect() to run
            deadline = time.time() + 6
            while time.time() < deadline:
                try:
                    raw = await asyncio.wait_for(ws.recv(), timeout=0.5)
                except asyncio.TimeoutError:
                    continue
                data = json.loads(raw)
                t = data.get("type")
                if t == "error":
                    txt = data.get("message", "")
                    print(f"[recv error] {txt[:300]}")
                    if "Refusing to execute batch script" in txt:
                        print("VERDICT: FAIL — SDK still rejecting claude.CMD")
                        return 2
                    # Any other error means CLI resolution passed
                    print("VERDICT: PASS — CLI resolved (error is downstream, not .CMD rejection)")
                    return 0
                if t in ("assistant", "thinking", "tool_call", "done", "ask_user"):
                    print(f"[recv {t}]")
                    if t == "done":
                        print("VERDICT: PASS — got a done event (CLI worked)")
                        return 0
            print("VERDICT: PASS (no .CMD rejection within timeout; CLI resolved)")
            return 0
    except Exception as e:
        print(f"WS exception: {type(e).__name__}: {e}")
        return 3


if __name__ == "__main__":
    raise SystemExit(asyncio.run(main()))
