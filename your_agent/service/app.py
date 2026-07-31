from __future__ import annotations

from fastapi import FastAPI

app = FastAPI(title="Your Agent Service", version="0.1.0")


@app.get("/health")
async def health():
    return {"status": "ok"}
