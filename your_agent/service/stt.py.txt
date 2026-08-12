"""Offline speech-to-text WebSocket endpoint backed by Vosk.

Exposes ``/ws/stt``. The frontend opens a binary WS, sends 16-bit mono PCM
chunks at 16 kHz (produced by ``AudioContext`` + ``ScriptProcessorNode``
in ``useStt.ts``), and receives JSON messages of the form::

    {"type": "partial", "text": "..."}   # interim recognition
    {"type": "final",   "text": "..."}   # utterance boundary
    {"type": "error",   "message": "..."}  # model load failure

The Vosk model is large (~42 MB) so it's loaded once per process into a
module-level singleton — not per connection. Path resolution branches on
``get_meipass()``: in a frozen (PyInstaller) build the model is bundled
at ``_MEIPASS/models/vosk-cn``; in dev it lives at
``<repo>/models/vosk-model-small-cn-0.22``.
"""

from __future__ import annotations

import asyncio
import json
import logging
import re
from pathlib import Path

from fastapi import APIRouter, WebSocket, WebSocketDisconnect

from your_agent.paths import get_meipass, get_project_root

logger = logging.getLogger(__name__)

# Match a CJK character, then whitespace, then a CJK character (lookahead).
# Vosk's Chinese small model emits one token per character with spaces
# between them ("你好 你 是 谁 啊"); Chinese writing doesn't use intra-CJK
# spaces, so collapse them. CJK↔latin/number boundaries keep their space
# ("用 python" stays "用 python").
_CJK_BETWEEN_SPACES = re.compile(r"([一-鿿])\s+(?=[一-鿿])")
_TRAILING_PUNCT = "。！？!?.,;；"


def _cleanup_text(text: str, is_final: bool) -> str:
    """Collapse intra-CJK spaces; add a period at sentence boundaries.

    Vosk's small Chinese model returns character-granular tokens separated
    by spaces and never emits punctuation. Chinese text shouldn't have
    intra-CJK spaces, and each ``final`` marks a sentence boundary (the
    recognizer flushed on silence), so a trailing 。 reads better than
    running the next sentence into it.
    """
    cleaned = _CJK_BETWEEN_SPACES.sub(r"\1", text).strip()
    if is_final and cleaned and cleaned[-1] not in _TRAILING_PUNCT:
        cleaned += "。"
    return cleaned

# Module-level singleton; loaded once per process. Loading the 42 MB model
# is too expensive to repeat per WS connection.
_model: object | None = None
_model_lock = asyncio.Lock()


def _resolve_model_path() -> Path:
    """Return the Vosk model directory, dev vs frozen."""
    meipass = get_meipass()
    if meipass is not None:
        return meipass / "models" / "vosk-cn"
    return get_project_root() / "models" / "vosk-model-small-cn-0.22"


async def _get_model():
    """Lazy-load the Vosk Model under a lock (double-checked)."""
    global _model
    if _model is not None:
        return _model
    async with _model_lock:
        if _model is not None:
            return _model
        # Import inside the function so a missing vosk package doesn't
        # break import of `app` / `ws` at startup — the endpoint just
        # reports the error to the client.
        from vosk import Model  # type: ignore

        path = _resolve_model_path()
        if not path.exists():
            raise RuntimeError(f"Vosk model not found at {path}")
        logger.info("Loading Vosk model from %s", path)
        _model = Model(str(path))
        logger.info("Vosk model loaded")
    return _model


def create_stt_router() -> APIRouter:
    router = APIRouter()

    @router.websocket("/ws/stt")
    async def ws_stt(websocket: WebSocket):
        await websocket.accept()
        logger.info("STT connection start")

        # Load model (raises if missing — tell the client and close).
        try:
            model = await _get_model()
        except Exception as e:
            logger.exception("STT model load failed: %s", e)
            try:
                await websocket.send_json(
                    {"type": "error", "message": str(e)}
                )
            except Exception:
                pass
            await websocket.close()
            return

        # Per-connection recognizer. SetWords(True) emits word timings in
        # the final result; we don't use them but it's harmless and helps
        # debugging via logs.
        from vosk import KaldiRecognizer  # type: ignore

        rec = KaldiRecognizer(model, 16000)
        rec.SetWords(False)

        try:
            async for chunk in websocket.iter_bytes():
                if not chunk:
                    break
                # AcceptWaveform returns True at utterance boundaries
                # (silence detected) — flush a "final" message then.
                if rec.AcceptWaveform(chunk):
                    text = json.loads(rec.Result()).get("text", "")
                    if text:
                        await websocket.send_json(
                            {"type": "final", "text": _cleanup_text(text, is_final=True)}
                        )
                else:
                    partial = json.loads(rec.PartialResult()).get(
                        "partial", ""
                    )
                    if partial:
                        await websocket.send_json(
                            {"type": "partial", "text": _cleanup_text(partial, is_final=False)}
                        )
        except WebSocketDisconnect:
            pass
        except Exception as e:
            logger.exception("STT handler error: %s", e)
        finally:
            # Push any trailing final result on disconnect so the user's
            # last utterance isn't lost.
            try:
                text = json.loads(rec.FinalResult()).get("text", "")
                if text:
                    await websocket.send_json(
                        {"type": "final", "text": _cleanup_text(text, is_final=True)}
                    )
            except Exception:
                pass
            logger.info("STT connection stop")

    return router
