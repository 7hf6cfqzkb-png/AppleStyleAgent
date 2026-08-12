"""Live backend monitor: polls /sessions every 1.5s, prints diffs.
When a session's message count grows, fetches and prints new messages."""
import json, time, urllib.request, sys, io

# Force UTF-8 + replace illegal chars so Windows GBK terminal doesn't crash
sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding="utf-8", errors="replace", write_through=True)
sys.stderr = io.TextIOWrapper(sys.stderr.buffer, encoding="utf-8", errors="replace", write_through=True)

API = "http://localhost:8000"
prev_sessions = {}  # id -> {title, model, updated_at, msg_count}
seen_msg_ids = {}   # session_id -> set of msg ids

def get_json(path):
    try:
        with urllib.request.urlopen(f"{API}{path}", timeout=3) as r:
            return json.loads(r.read())
    except Exception as e:
        return {"_error": str(e)}

def fmt(msg):
    mtype = msg.get("type","?")
    role = msg.get("role","?")
    content = msg.get("content","")
    if isinstance(content, str) and content.startswith("{"):
        try:
            p = json.loads(content)
            text = p.get("text") or p.get("output") or p.get("tool") or ""
            return f"  [{mtype}/{role}] {text[:120]}"
        except Exception:
            pass
    return f"  [{mtype}/{role}] {str(content)[:120]}"

print(f"[{time.strftime('%H:%M:%S')}] monitor started — baseline {len(prev_sessions)} sessions", flush=True)

while True:
    time.sleep(1.5)
    data = get_json("/sessions")
    if "_error" in data:
        print(f"[{time.strftime('%H:%M:%S')}] ERR /sessions: {data['_error']}", flush=True)
        continue
    cur = {s["id"]: s for s in data.get("sessions", [])}
    # New sessions
    for sid, s in cur.items():
        if sid not in prev_sessions:
            print(f"[{time.strftime('%H:%M:%S')}] + session {sid[:12]} title={s.get('title','')[:40]} model={s.get('model','')}", flush=True)
    # Removed sessions
    for sid in list(prev_sessions):
        if sid not in cur:
            print(f"[{time.strftime('%H:%M:%S')}] - session {sid[:12]} removed", flush=True)
    # Title/updated changes
    for sid, s in cur.items():
        old = prev_sessions.get(sid)
        if not old: continue
        if old.get("updated_at") != s.get("updated_at") or old.get("title") != s.get("title"):
            print(f"[{time.strftime('%H:%M:%S')}] ~ session {sid[:12]} updated title={s.get('title','')[:40]} -> fetch msgs", flush=True)
    prev_sessions = cur
    # For each session, check new messages
    for sid in list(cur):
        detail = get_json(f"/sessions/{sid}")
        if "_error" in detail: continue
        msgs = detail.get("messages", [])
        seen = seen_msg_ids.setdefault(sid, set())
        new = [m for m in msgs if str(m.get("id")) not in seen]
        if new:
            print(f"[{time.strftime('%H:%M:%S')}] session {sid[:12]} +{len(new)} message(s):", flush=True)
            for m in new:
                seen.add(str(m.get("id")))
                print(fmt(m), flush=True)
