import tempfile
from pathlib import Path

import pytest

from your_agent.service.schemas import SessionDetailResponse
from your_agent.service.session_manager import SessionManager


@pytest.fixture
def db_path():
    with tempfile.TemporaryDirectory() as tmpdir:
        yield Path(tmpdir) / "test.db"


@pytest.fixture
async def session_manager(db_path):
    sm = SessionManager(str(db_path))
    yield sm
    await sm.close()


class TestSessionCreate:
    async def test_create_returns_string_id(self, session_manager):
        sid = await session_manager.create("My Session", "claude-fable-5")
        assert isinstance(sid, str)
        assert len(sid) > 0

    async def test_create_sets_auto_title_from_first_30_chars(self, session_manager):
        long_text = "a" * 50
        sid = await session_manager.create(long_text, "claude-fable-5")
        session = await session_manager.get_session(sid)
        assert len(session.session.title) <= 30
        assert session.session.title == long_text[:30]

    async def test_create_persists_model(self, session_manager):
        sid = await session_manager.create("Test", "claude-opus-5")
        session = await session_manager.get_session(sid)
        assert session.session.model == "claude-opus-5"


class TestListSessions:
    async def test_list_empty(self, session_manager):
        result = await session_manager.list_sessions()
        assert len(result) == 0

    async def test_list_returns_sessions_ordered_by_updated_at(self, session_manager):
        _ = await session_manager.create("Session A", "claude-fable-5")
        sid2 = await session_manager.create("Session B", "claude-fable-5")
        result = await session_manager.list_sessions()
        assert len(result) == 2
        assert result[0].id == sid2  # most recent first

    async def test_list_excludes_deleted(self, session_manager):
        sid = await session_manager.create("To Delete", "claude-fable-5")
        await session_manager.soft_delete(sid)
        result = await session_manager.list_sessions()
        assert all(s.id != sid for s in result)


class TestGetSession:
    async def test_get_session_returns_session_and_messages(self, session_manager):
        sid = await session_manager.create("Test", "claude-fable-5")
        await session_manager.save_message(sid, "user", "text", "hello")
        await session_manager.save_message(sid, "assistant", "text", "world")
        result = await session_manager.get_session(sid)
        assert isinstance(result, SessionDetailResponse)
        assert result.session.id == sid
        assert len(result.messages) == 2
        assert result.messages[0].seq == 1
        assert result.messages[1].seq == 2

    async def test_get_session_returns_none_for_missing(self, session_manager):
        result = await session_manager.get_session("nonexistent")
        assert result is None


class TestSaveMessage:
    async def test_save_message_increments_seq(self, session_manager):
        sid = await session_manager.create("Test", "claude-fable-5")
        await session_manager.save_message(sid, "user", "text", "first")
        await session_manager.save_message(sid, "assistant", "text", "second")
        result = await session_manager.get_session(sid)
        assert result.messages[0].seq == 1
        assert result.messages[1].seq == 2

    async def test_save_message_with_meta(self, session_manager):
        sid = await session_manager.create("Test", "claude-fable-5")
        await session_manager.save_message(
            sid, "assistant", "tool_call", '{"tool":"Read"}', meta={"tool_use_id": "tu_1"}
        )
        result = await session_manager.get_session(sid)
        assert result.messages[0].meta == {"tool_use_id": "tu_1"}


class TestSoftDelete:
    async def test_soft_delete_marks_session(self, session_manager):
        sid = await session_manager.create("Test", "claude-fable-5")
        await session_manager.soft_delete(sid)
        sessions = await session_manager.list_sessions()
        assert all(s.id != sid for s in sessions)

    async def test_soft_delete_idempotent(self, session_manager):
        sid = await session_manager.create("Test", "claude-fable-5")
        await session_manager.soft_delete(sid)
        await session_manager.soft_delete(sid)  # should not raise


class TestRename:
    async def test_rename_updates_title(self, session_manager):
        sid = await session_manager.create("Old Title", "claude-fable-5")
        await session_manager.rename(sid, "New Title")
        result = await session_manager.get_session(sid)
        assert result.session.title == "New Title"


class TestSetModel:
    async def test_set_model_updates_session_model(self, session_manager):
        sid = await session_manager.create("Test", "claude-fable-5")
        await session_manager.set_model(sid, "claude-opus-5")
        result = await session_manager.get_session(sid)
        assert result.session.model == "claude-opus-5"


class TestActiveSession:
    async def test_set_and_get_active(self, session_manager):
        sid = await session_manager.create("Test", "claude-fable-5")
        await session_manager.set_active(sid)
        assert await session_manager.get_active_session_id() == sid

    async def test_get_active_when_none_set(self, session_manager):
        assert await session_manager.get_active_session_id() is None
