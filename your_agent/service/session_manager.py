from __future__ import annotations

import asyncio
import json
import logging
import sqlite3
import uuid
from datetime import datetime, timedelta, timezone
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
    resume_uuid TEXT NOT NULL DEFAULT '',
    created_at  TEXT NOT NULL DEFAULT (datetime('now')),
    -- `updated_at` doubles as the row's *version stamp* for the optimistic lock
    -- in upsert_session(). It is written at millisecond resolution
    -- ('YYYY-MM-DD HH:MM:SS.SSS') so two mutations in the same wall-clock second
    -- stay distinguishable — at second resolution a concurrent write could reuse
    -- the version it just replaced and defeat the lock. Legacy rows written at
    -- second resolution remain readable and order correctly (the fraction only
    -- extends the lowest-order field, so lexicographic comparison still matches
    -- chronological order).
    updated_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%d %H:%M:%f', 'now')),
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

-- (session_id, seq) must be UNIQUE: save_message() allocates seq per session and
-- a duplicate seq silently corrupts message ordering on the frontend. The index
-- is what turns a same-seq race into a loud IntegrityError instead of silent
-- corruption. Created AFTER the legacy non-unique idx_messages_session existed
-- (see the migration below) — CREATE UNIQUE INDEX would silently no-op on legacy
-- DBs if it reused that name, so a distinct name is used.
CREATE UNIQUE INDEX IF NOT EXISTS uq_messages_session_seq ON messages(session_id, seq);
-- Migration: drop the legacy non-unique index it supersedes (idempotent; an
-- index holds no user data and the UNIQUE one above covers the same columns).
DROP INDEX IF EXISTS idx_messages_session;

CREATE TABLE IF NOT EXISTS app_state (
    key   TEXT PRIMARY KEY,
    value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS token_usage (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    session_id  TEXT NOT NULL REFERENCES sessions(id),
    input_tokens   INTEGER NOT NULL DEFAULT 0,
    output_tokens  INTEGER NOT NULL DEFAULT 0,
    cache_read_tokens   INTEGER NOT NULL DEFAULT 0,
    cache_write_tokens  INTEGER NOT NULL DEFAULT 0,
    model       TEXT NOT NULL DEFAULT '',
    created_at  TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_token_usage_session ON token_usage(session_id);
CREATE INDEX IF NOT EXISTS idx_token_usage_created ON token_usage(created_at);
"""

MAX_TITLE_LENGTH = 200


class SessionConflictError(RuntimeError):
    """Raised by :meth:`SessionManager.upsert_session` when an optimistic-lock
    guarded write finds that the stored ``updated_at`` no longer matches the
    version the caller based its edit on — i.e. another writer advanced the row
    after the caller read it. **Nothing is written** when this is raised."""

    def __init__(self, session_id: str, expected: str, actual: str) -> None:
        super().__init__(
            f"session {session_id} was modified concurrently "
            f"(expected updated_at={expected!r}, actual={actual!r})"
        )
        self.session_id = session_id
        self.expected_updated_at = expected
        self.actual_updated_at = actual


def _local_day_start_utc(days_back: int = 0) -> str:
    """Return the UTC timestamp string for *local* midnight, *days_back* days ago.

    ``token_usage.created_at`` is written by SQLite's ``datetime('now')``, i.e.
    it is stored in **UTC**. To make the daily/weekly/monthly windows break on
    the *local* calendar day (not the UTC day), the local midnight boundary is
    converted to UTC before it is compared against ``created_at``.

    The boundary is computed in Python rather than with SQL ``'localtime'`` so
    the result never depends on the host process TZ environment variable (which
    is unreliable in the packaged/sidecar environment).
    """
    local_midnight = datetime.now().astimezone().replace(
        hour=0, minute=0, second=0, microsecond=0
    ) - timedelta(days=days_back)
    return local_midnight.astimezone(timezone.utc).strftime("%Y-%m-%d %H:%M:%S")


class SessionManager:
    """Manages session metadata and message persistence via SQLite.

    Completely decoupled from Agent — Agent doesn't know this exists.
    Injected into FastAPI routes via dependency.
    """

    def __init__(self, db_path: str):
        self._db_path = db_path
        self._db: aiosqlite.Connection | None = None
        # First use opens the file and runs the migrations.  Without this
        # lock two concurrent first requests both connect and both issue
        # ``ALTER TABLE ... ADD COLUMN turn_id``; the loser raises
        # ``duplicate column name`` (observed as a startup ``/workspaces`` 500).
        self._init_lock = asyncio.Lock()

    async def _ensure_db(self) -> aiosqlite.Connection:
        db = self._db
        if db is not None:
            return db
        async with self._init_lock:
            if self._db is not None:
                return self._db
            Path(self._db_path).parent.mkdir(parents=True, exist_ok=True)
            conn = await aiosqlite.connect(self._db_path)
            try:
                conn.row_factory = aiosqlite.Row
                await conn.executescript(_SCHEMA_SQL)
                # Migration: add workspace column for existing DBs
                try:
                    await conn.execute(
                        "ALTER TABLE sessions ADD COLUMN workspace TEXT NOT NULL DEFAULT ''"
                    )
                except Exception:
                    pass  # column already exists
                # Migration: add resume_uuid column for session context recovery
                try:
                    await conn.execute(
                        "ALTER TABLE sessions ADD COLUMN resume_uuid TEXT NOT NULL DEFAULT ''"
                    )
                except Exception:
                    pass  # column already exists
                # Migration: turn identity.  Idempotent and non-destructive: an
                # old row keeps turn_id NULL and is ordered by seq instead.
                # Checked explicitly (rather than try/except ALTER) because the
                # index below must only be created once the column exists.
                cur = await conn.execute("PRAGMA table_info(messages)")
                columns = {row["name"] for row in await cur.fetchall()}
                if "turn_id" not in columns:
                    try:
                        await conn.execute(
                            "ALTER TABLE messages ADD COLUMN turn_id INTEGER"
                        )
                    except sqlite3.OperationalError as exc:
                        # A second process may have won the race; the column
                        # exists either way.
                        if "duplicate column name" not in str(exc).lower():
                            raise
                await conn.execute(
                    "CREATE INDEX IF NOT EXISTS idx_messages_session_turn "
                    "ON messages(session_id, turn_id, seq)"
                )
                await conn.commit()
            except BaseException:
                await conn.close()
                raise
            self._db = conn
            return conn

    async def set_resume_uuid(self, session_id: str, resume_uuid: str) -> None:
        """Store the Claude Code conversation UUID for session context recovery."""
        db = await self._ensure_db()
        await db.execute(
            "UPDATE sessions SET resume_uuid = ? WHERE id = ?",
            (resume_uuid, session_id),
        )
        await db.commit()

    async def get_resume_uuid(self, session_id: str) -> str | None:
        """Return the stored Claude Code conversation UUID, or None."""
        db = await self._ensure_db()
        row = await db.execute(
            "SELECT resume_uuid FROM sessions WHERE id = ?", (session_id,)
        )
        r = await row.fetchone()
        return r["resume_uuid"] or None if r else None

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

    async def upsert_session(
        self,
        session_id: str,
        title: str,
        model: str,
        workspace: str = "",
        expected_updated_at: str | None = None,
    ) -> None:
        """Insert or update a session row. Used by the desktop UI to persist
        session metadata when a new chat is created locally, so the sidebar
        list survives reloads.

        ``expected_updated_at`` is an **optimistic-lock** guard against the
        "last writer wins with a stale local copy" race. Two windows editing the
        same session used to silently clobber each other (the rename is swallowed,
        the model selection reverts) because the whole row was overwritten with
        no version check.

        * ``None`` (default) — unguarded full upsert, identical to the previous
          behaviour. Used by the create-new-local-session path, which has no
          prior version to guard against.
        * a timestamp string — the caller's known ``updated_at``. The write is
          applied only while the stored ``updated_at`` still matches it.
          Otherwise :class:`SessionConflictError` is raised and **nothing is
          written**; the caller re-reads, retries once, and if the conflict
          persists rolls back its optimistic UI update and tells the user.

        ``updated_at`` ownership rule (2.4): the column is the row's *version
        counter*. Every metadata mutation advances it to
        ``strftime('%Y-%m-%d %H:%M:%f','now')`` — UTC, millisecond resolution —
        namely this method, plus :meth:`rename`, :meth:`set_model`,
        :meth:`soft_delete` and :meth:`save_message` (which touches the row so
        the sidebar re-sorts). The guarded branch above advances it *strictly*,
        so a version value can never be reused by the write that supersedes it.
        Readers must treat a changed ``updated_at`` as "someone else wrote to
        this row since I read it" and re-read before a guarded write.
        """
        try:
            db = await self._ensure_db()
            trimmed_title = (title or "New Chat")[:MAX_TITLE_LENGTH]
            if expected_updated_at is None:
                await db.execute(
                    "INSERT INTO sessions (id, title, model, workspace) VALUES (?, ?, ?, ?) "
                    "ON CONFLICT(id) DO UPDATE SET "
                    "title=excluded.title, model=excluded.model, workspace=excluded.workspace, "
                    "updated_at=strftime('%Y-%m-%d %H:%M:%f','now')",
                    (session_id, trimmed_title, model, workspace),
                )
            else:
                cur = await db.execute(
                    "UPDATE sessions SET title = ?, model = ?, workspace = ?, "
                    # Version bump must be *strictly* greater than the version it
                    # replaces, otherwise two writes landing in the same
                    # millisecond would leave the row with an identical stamp and
                    # a second stale writer could still match it. Use now when
                    # that is already newer, else nudge the old stamp by 1 ms.
                    "updated_at = CASE "
                    "  WHEN strftime('%Y-%m-%d %H:%M:%f','now') > updated_at "
                    "    THEN strftime('%Y-%m-%d %H:%M:%f','now') "
                    "  ELSE strftime('%Y-%m-%d %H:%M:%f', updated_at, '+0.001 seconds') "
                    "END "
                    "WHERE id = ? AND updated_at = ?",
                    (trimmed_title, model, workspace, session_id, expected_updated_at),
                )
                if cur.rowcount == 0:
                    row = await db.execute(
                        "SELECT updated_at FROM sessions WHERE id = ?",
                        (session_id,),
                    )
                    existing = await row.fetchone()
                    if existing is not None:
                        # Row exists but its version moved on → genuine conflict.
                        # Roll back the (empty) transaction and write nothing.
                        await db.rollback()
                        raise SessionConflictError(
                            session_id, expected_updated_at, existing["updated_at"]
                        )
                    # Row does not exist yet: a fresh local session has no
                    # version to conflict with, so create it.
                    await db.execute(
                        "INSERT INTO sessions (id, title, model, workspace, updated_at) "
                        "VALUES (?, ?, ?, ?, strftime('%Y-%m-%d %H:%M:%f','now'))",
                        (session_id, trimmed_title, model, workspace),
                    )
            await db.commit()
        except SessionConflictError:
            # Expected outcome of the lock, not a DB fault — no exc_info noise.
            logger.info(
                "upsert_session conflict session=%s expected=%s",
                session_id,
                expected_updated_at,
            )
            raise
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
        turn_id: int | None = None,
        commit: bool = True,
    ) -> int | None:
        """Append a message to a session. seq auto-increments per session.

        Returns the new row's ``id``.  The id of the *user* message is what
        the caller uses as the turn's identity, so it must be known without
        a second round-trip.

        ``turn_id`` groups every row produced by one user question.
        ``commit=False`` lets a caller batch several writes into one
        transaction (see the turn-level thinking aggregation).

        seq is allocated *inside* the INSERT (``INSERT ... SELECT MAX(seq)+1``)
        rather than by a preceding ``SELECT``. The old two-statement read-modify-
        write had an await yield point between the read and the write: aiosqlite
        serialises SQL *execution* on its single worker, but it does not make the
        application-level read-then-write atomic, so two concurrent writers could
        both read the same MAX(seq) and compute the same next seq. Folding the
        allocation into the single INSERT removes the window entirely, and the
        UNIQUE index on (session_id, seq) makes any residual duplicate fail
        loudly (``IntegrityError``) instead of being silently stored.
        """
        try:
            db = await self._ensure_db()
            meta_json = json.dumps(meta) if meta else None
            cur = await db.execute(
                "INSERT INTO messages (session_id, seq, role, type, content, meta, turn_id) "
                "SELECT ?, COALESCE(MAX(seq), 0) + 1, ?, ?, ?, ?, ? "
                "FROM messages WHERE session_id = ?",
                (session_id, role, type, content, meta_json, turn_id, session_id),
            )
            new_id = cur.lastrowid
            await db.execute(
                "UPDATE sessions SET updated_at = strftime('%Y-%m-%d %H:%M:%f','now') "
                "WHERE id = ?",
                (session_id,),
            )
            if commit:
                await db.commit()
            return new_id
        except Exception:
            logger.exception(
                "DB op save_message failed session=%s role=%s type=%s",
                session_id, role, type,
            )
            raise

    async def save_user_message(
        self,
        session_id: str,
        content: str,
        meta: dict | None = None,
    ) -> int:
        """Persist the message that opens a turn and return its id.

        The row's own id is written back as its ``turn_id``: the question is
        the first row of its turn, so it must sort inside the group.
        Insert + update share one transaction (``commit=False``).
        """
        new_id = await self.save_message(
            session_id, "user", "text", content, meta, commit=False
        )
        db = await self._ensure_db()
        await db.execute(
            "UPDATE messages SET turn_id = ? WHERE id = ?", (new_id, new_id)
        )
        await db.commit()
        return new_id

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
        # Order by turn first so a late continuation frame (which shared the
        # turn but has a higher seq) stays under its own question.  Legacy
        # rows (turn_id IS NULL) sort by seq and come first; the sort key
        # is false for them, so they never interleave with turn rows.
        msg_rows = await db.execute(
            "SELECT id, session_id, seq, role, type, content, meta, created_at, turn_id "
            "FROM messages WHERE session_id = ? "
            "ORDER BY (turn_id IS NOT NULL), turn_id, seq",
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
                    turn_id=m["turn_id"],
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
                "UPDATE sessions SET is_deleted = 1, "
                "updated_at = strftime('%Y-%m-%d %H:%M:%f','now') WHERE id = ?",
                (session_id,),
            )
            await db.commit()
        except Exception:
            logger.exception("DB op soft_delete failed session=%s", session_id)
            raise

    async def delete_session_disk(self, session_id: str) -> None:
        """Best-effort removal of the Claude Code session state files for
        *session_id* so deleting a chat also clears its on-disk context.

        The SDK persists each conversation to ``<claude_config_dir>/projects/
        <project-slug>/<session-id>.jsonl`` under ``CLAUDE_CONFIG_DIR`` (set by
        ``AgentConfig.claude_config_dir``). The file name equals the Claude Code
        session UUID we captured as ``resume_uuid``. Matching by name (rglob)
        is robust to the project-slug subdirectory, which is a path hash we do
        not compute ourselves.
        """
        resume_uuid = await self.get_resume_uuid(session_id)
        if not resume_uuid:
            return
        try:
            from your_agent.paths import get_project_root

            projects_dir = get_project_root() / ".claude" / "projects"
        except Exception:
            logger.exception("Failed to resolve .claude/projects dir")
            return
        if not projects_dir.is_dir():
            return
        removed = 0
        for f in projects_dir.rglob(f"{resume_uuid}.jsonl"):
            try:
                f.unlink(missing_ok=True)
                removed += 1
            except Exception:
                logger.exception("Failed to remove Claude session file %s", f)
        logger.info(
            "Removed %d Claude session file(s) for session %s", removed, session_id
        )

    async def rename(self, session_id: str, title: str) -> None:
        db = await self._ensure_db()
        await db.execute(
            "UPDATE sessions SET title = ?, "
            "updated_at = strftime('%Y-%m-%d %H:%M:%f','now') WHERE id = ?",
            ((title or "Untitled")[:MAX_TITLE_LENGTH], session_id),
        )
        await db.commit()

    async def set_model(self, session_id: str, model: str) -> None:
        db = await self._ensure_db()
        await db.execute(
            "UPDATE sessions SET model = ?, "
            "updated_at = strftime('%Y-%m-%d %H:%M:%f','now') WHERE id = ?",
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

    async def save_token_usage(
        self, session_id: str, input_tokens: int, output_tokens: int,
        cache_read_tokens: int = 0, cache_write_tokens: int = 0,
        model: str = "",
    ) -> None:
        """Record token usage for a single request."""
        db = await self._ensure_db()
        await db.execute(
            "INSERT INTO token_usage (session_id, input_tokens, output_tokens, "
            "cache_read_tokens, cache_write_tokens, model) "
            "VALUES (?, ?, ?, ?, ?, ?)",
            (session_id, input_tokens, output_tokens, cache_read_tokens, cache_write_tokens, model),
        )
        await db.commit()

    async def get_token_stats(self, session_id: str = "") -> dict:
        """Return token usage statistics.

        When *session_id* is provided, returns stats for that session plus
        daily/weekly/monthly totals across all sessions.

        Scope is made explicit in the returned ``scope`` map so callers can
        distinguish per-session fields (``session_total`` / ``last_request`` /
        ``cache_hit_rate``) from the global, all-sessions fields (``daily`` /
        ``weekly`` / ``monthly``). The daily/weekly/monthly windows break on the
        *local* calendar day — the boundary is computed in Python and passed as a
        bound parameter, never via SQL ``'localtime'``.
        """
        db = await self._ensure_db()
        result: dict = {
            "session_total": {"input": 0, "output": 0, "cache_read": 0, "cache_write": 0},
            "last_request": {"input": 0, "output": 0, "cache_read": 0, "cache_write": 0},
            "daily": {"input": 0, "output": 0},
            "weekly": {"input": 0, "output": 0},
            "monthly": {"input": 0, "output": 0},
            "cache_hit_rate": 0.0,
            # Which fields are per-session vs. aggregated across all sessions.
            "scope": {
                "session_total": "session",
                "last_request": "session",
                "cache_hit_rate": "session",
                "daily": "all_sessions",
                "weekly": "all_sessions",
                "monthly": "all_sessions",
            },
        }

        if session_id:
            row = await db.execute(
                "SELECT COALESCE(SUM(input_tokens),0) AS inp, "
                "COALESCE(SUM(output_tokens),0) AS outp, "
                "COALESCE(SUM(cache_read_tokens),0) AS cr, "
                "COALESCE(SUM(cache_write_tokens),0) AS cw "
                "FROM token_usage WHERE session_id = ?",
                (session_id,),
            )
            r = await row.fetchone()
            if r:
                result["session_total"] = {"input": r["inp"], "output": r["outp"], "cache_read": r["cr"], "cache_write": r["cw"]}
                total_input = r["inp"] + r["cr"]
                if total_input > 0:
                    result["cache_hit_rate"] = round(r["cr"] / total_input, 4)

            row = await db.execute(
                "SELECT input_tokens, output_tokens, cache_read_tokens, cache_write_tokens "
                "FROM token_usage WHERE session_id = ? ORDER BY id DESC LIMIT 1",
                (session_id,),
            )
            r = await row.fetchone()
            if r:
                result["last_request"] = {
                    "input": r["input_tokens"], "output": r["output_tokens"],
                    "cache_read": r["cache_read_tokens"], "cache_write": r["cache_write_tokens"],
                }

        # Daily / weekly / monthly across ALL sessions (global scope).
        # The lower bound is a local-midnight boundary computed in Python and
        # bound as a parameter — no bare datetime('now', ...) day boundary and
        # no SQL 'localtime', so semantics stay fixed regardless of host TZ.
        for label, days_back in (("daily", 0), ("weekly", 7), ("monthly", 30)):
            row = await db.execute(
                "SELECT COALESCE(SUM(input_tokens),0) AS inp, "
                "COALESCE(SUM(output_tokens),0) AS outp "
                "FROM token_usage WHERE created_at >= ?",
                (_local_day_start_utc(days_back),),
            )
            r = await row.fetchone()
            if r:
                result[label] = {"input": r["inp"], "output": r["outp"]}

        return result

    async def close(self) -> None:
        if self._db is not None:
            await self._db.close()
            self._db = None
