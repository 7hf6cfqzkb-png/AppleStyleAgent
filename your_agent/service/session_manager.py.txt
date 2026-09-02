from __future__ import annotations

import json
import logging
import uuid
from pathlib import Path

import aiosqlite

from your_agent.service.schemas import (
    MessageResponse,
    SessionDetailResponse,
    SessionResponse,
)

logger = logging.getLogger(__name__)

_SCHEMA_SQL = """
CREATE TABLE IF NOT EXISTS sessions (
    id          TEXT PRIMARY KEY,
    title       TEXT NOT NULL,
    model       TEXT NOT NULL,
    workspace   TEXT NOT NULL DEFAULT '',
    created_at  TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at  TEXT NOT NULL DEFAULT (datetime('now')),
    is_deleted  INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS messages (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    session_id  TEXT NOT NULL REFERENCES sessions(id),
    seq         INTEGER NOT NULL,
    role        TEXT NOT NULL CHECK (role IN ('user','assistant','system')),
    type        TEXT NOT NULL CHECK (type IN ('text','thinking','tool_call','tool_result','error')),
    content     TEXT NOT NULL,
    meta        TEXT,
    created_at  TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_messages_session ON messages(session_id, seq);

CREATE TABLE IF NOT EXISTS app_state (
    key   TEXT PRIMARY KEY,
    value TEXT NOT NULL
);
"""

MAX_TITLE_LENGTH = 200


class SessionManager:
    """Manages session metadata and message persistence via SQLite.

    Completely decoupled from Agent — Agent doesn't know this exists.
    Injected into FastAPI routes via dependency.
    """

    def __init__(self, db_path: str):
        self._db_path = db_path
        self._db: aiosqlite.Connection | None = None

    async def _ensure_db(self) -> aiosqlite.Connection:
        if self._db is None:
            Path(self._db_path).parent.mkdir(parents=True, exist_ok=True)
            self._db = await aiosqlite.connect(self._db_path)
            self._db.row_factory = aiosqlite.Row
            await self._db.executescript(_SCHEMA_SQL)
            # Migration: add workspace column for existing DBs
            try:
                await self._db.execute(
                    "ALTER TABLE sessions ADD COLUMN workspace TEXT NOT NULL DEFAULT ''"
                )
            except Exception:
                pass  # column already exists
            await self._db.commit()
        return self._db

    async def _generate_id(self) -> str:
        return f"sess_{uuid.uuid4().hex[:12]}"

    async def create(self, title: str, model: str) -> str:
        """Create a new session. Returns session ID."""
        db = await self._ensure_db()
        sid = await self._generate_id()
        trimmed_title = (title or "New Chat")[:MAX_TITLE_LENGTH]
        await db.execute(
            "INSERT INTO sessions (id, title, model) VALUES (?, ?, ?)",
            (sid, trimmed_title, model),
        )
        await db.commit()
        return sid

    async def upsert_session(self, session_id: str, title: str, model: str, workspace: str = "") -> None:
        """Insert or update a session row. Used by the desktop UI to persist
        session metadata when a new chat is created locally, so the sidebar
        list survives reloads."""
        try:
            db = await self._ensure_db()
            trimmed_title = (title or "New Chat")[:MAX_TITLE_LENGTH]
            await db.execute(
                "INSERT INTO sessions (id, title, model, workspace) VALUES (?, ?, ?, ?) "
                "ON CONFLICT(id) DO UPDATE SET "
                "title=excluded.title, model=excluded.model, workspace=excluded.workspace, updated_at=datetime('now')",
                (session_id, trimmed_title, model, workspace),
            )
            await db.commit()
        except Exception:
            logger.exception("DB op upsert_session failed session=%s", session_id)
            raise

    async def ensure_session(self, session_id: str, default_title: str, model: str, workspace: str = "") -> None:
        """Insert a session row if it doesn't already exist. Used by the WS
        handler so that messages always have a parent session row, regardless
        of how the session_id was created on the frontend. Does NOT overwrite
        an existing row (preserves any title the frontend already persisted)."""
        try:
            db = await self._ensure_db()
            trimmed_title = (default_title or "New Chat")[:MAX_TITLE_LENGTH]
            await db.execute(
                "INSERT OR IGNORE INTO sessions (id, title, model, workspace) VALUES (?, ?, ?, ?)",
                (session_id, trimmed_title, model, workspace),
            )
            await db.commit()
        except Exception:
            logger.exception("DB op ensure_session failed session=%s", session_id)
            raise

    async def save_message(
        self,
        session_id: str,
        role: str,
        type: str,
        content: str,
        meta: dict | None = None,
    ) -> None:
        """Append a message to a session. seq auto-increments per session."""
        try:
            db = await self._ensure_db()
            # Get next seq for this session
            row = await db.execute(
                "SELECT COALESCE(MAX(seq), 0) + 1 AS next_seq "
                "FROM messages WHERE session_id = ?",
                (session_id,),
            )
            next_row = await row.fetchone()
            next_seq = next_row["next_seq"] if next_row else 1
            meta_json = json.dumps(meta) if meta else None
            await db.execute(
                "INSERT INTO messages (session_id, seq, role, type, content, meta) "
                "VALUES (?, ?, ?, ?, ?, ?)",
                (session_id, next_seq, role, type, content, meta_json),
            )
            await db.execute(
                "UPDATE sessions SET updated_at = datetime('now') WHERE id = ?",
                (session_id,),
            )
            await db.commit()
        except Exception:
            logger.exception(
                "DB op save_message failed session=%s role=%s type=%s",
                session_id, role, type,
            )
            raise

    async def list_sessions(self, include_deleted: bool = False) -> list[SessionResponse]:
        """List all sessions, most recent first."""
        db = await self._ensure_db()
        if include_deleted:
            rows = await db.execute(
                "SELECT id, title, model, workspace, created_at, updated_at FROM sessions "
                "ORDER BY updated_at DESC, rowid DESC"
            )
        else:
            rows = await db.execute(
                "SELECT id, title, model, workspace, created_at, updated_at FROM sessions "
                "WHERE is_deleted = 0 ORDER BY updated_at DESC, rowid DESC"
            )
        return [
            SessionResponse(
                id=row["id"],
                title=row["title"],
                model=row["model"],
                workspace=row["workspace"] or "",
                created_at=row["created_at"],
                updated_at=row["updated_at"],
            )
            for row in await rows.fetchall()
        ]

    async def get_session(self, session_id: str) -> SessionDetailResponse | None:
        """Get a session with its message history."""
        db = await self._ensure_db()
        row = await db.execute(
            "SELECT id, title, model, workspace, created_at, updated_at FROM sessions "
            "WHERE id = ? AND is_deleted = 0",
            (session_id,),
        )
        session_row = await row.fetchone()
        if session_row is None:
            return None
        msg_rows = await db.execute(
            "SELECT id, session_id, seq, role, type, content, meta, created_at "
            "FROM messages WHERE session_id = ? ORDER BY seq ASC",
            (session_id,),
        )
        messages = []
        for m in await msg_rows.fetchall():
            meta = json.loads(m["meta"]) if m["meta"] else None
            messages.append(
                MessageResponse(
                    id=m["id"],
                    session_id=m["session_id"],
                    seq=m["seq"],
                    role=m["role"],
                    type=m["type"],
                    content=m["content"],
                    meta=meta,
                    created_at=m["created_at"],
                )
            )
        return SessionDetailResponse(
            session=SessionResponse(
                id=session_row["id"],
                title=session_row["title"],
                model=session_row["model"],
                workspace=session_row["workspace"] or "",
                created_at=session_row["created_at"],
                updated_at=session_row["updated_at"],
            ),
            messages=messages,
        )

    async def count_messages(self, session_id: str, role: str | None = None) -> int:
        """Count messages in a session, optionally filtered by role."""
        db = await self._ensure_db()
        if role:
            row = await db.execute(
                "SELECT COUNT(*) AS n FROM messages WHERE session_id = ? AND role = ?",
                (session_id, role),
            )
        else:
            row = await db.execute(
                "SELECT COUNT(*) AS n FROM messages WHERE session_id = ?",
                (session_id,),
            )
        r = await row.fetchone()
        return r["n"] if r else 0

    async def soft_delete(self, session_id: str) -> None:
        try:
            db = await self._ensure_db()
            await db.execute(
                "UPDATE sessions SET is_deleted = 1, updated_at = datetime('now') WHERE id = ?",
                (session_id,),
            )
            await db.commit()
        except Exception:
            logger.exception("DB op soft_delete failed session=%s", session_id)
            raise

    async def rename(self, session_id: str, title: str) -> None:
        db = await self._ensure_db()
        await db.execute(
            "UPDATE sessions SET title = ?, updated_at = datetime('now') WHERE id = ?",
            ((title or "Untitled")[:MAX_TITLE_LENGTH], session_id),
        )
        await db.commit()

    async def set_model(self, session_id: str, model: str) -> None:
        db = await self._ensure_db()
        await db.execute(
            "UPDATE sessions SET model = ?, updated_at = datetime('now') WHERE id = ?",
            (model, session_id),
        )
        await db.commit()

    async def set_active(self, session_id: str) -> None:
        db = await self._ensure_db()
        await db.execute(
            "INSERT OR REPLACE INTO app_state (key, value) VALUES ('active_session_id', ?)",
            (session_id,),
        )
        await db.commit()

    async def get_active_session_id(self) -> str | None:
        db = await self._ensure_db()
        row = await db.execute(
            "SELECT value FROM app_state WHERE key = 'active_session_id'"
        )
        result = await row.fetchone()
        return result["value"] if result else None

    async def get_workspaces(self) -> list[str]:
        """Return the persisted workspace list (shared across all clients)."""
        db = await self._ensure_db()
        row = await db.execute(
            "SELECT value FROM app_state WHERE key = 'workspaces'"
        )
        result = await row.fetchone()
        if result and result["value"]:
            try:
                return json.loads(result["value"])
            except Exception:
                return []
        return []

    async def set_workspaces(self, workspaces: list[str]) -> None:
        """Persist the workspace list so all clients (Tauri, VSCode, browser)
        see the same workspaces regardless of origin."""
        db = await self._ensure_db()
        await db.execute(
            "INSERT OR REPLACE INTO app_state (key, value) VALUES ('workspaces', ?)",
            (json.dumps(workspaces, ensure_ascii=False),),
        )
        await db.commit()

    async def close(self) -> None:
        if self._db is not None:
            await self._db.close()
            self._db = None
