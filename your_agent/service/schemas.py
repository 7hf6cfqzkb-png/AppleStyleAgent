from __future__ import annotations

from typing import Any, Literal

from pydantic import BaseModel

# ── WebSocket Protocol ──────────────────────────────────────────

class PromptRequest(BaseModel):
    """Inbound: client sends a prompt over WebSocket."""
    type: Literal["prompt"]
    text: str
    session_id: str | None = None
    workspace: str = ""
    # Echoed back on every frame of the turn so the client can match the
    # answer to the bubble it rendered optimistically.
    client_msg_id: str | None = None
    # Opt in to full reasoning text.  Default off: reasoning is delivered as
    # a length + preview, not the whole stream.
    include_reasoning: bool = False


class StreamMessage(BaseModel):
    """Outbound: server streams this to client over WebSocket."""
    type: Literal[
        "thinking", "tool_call", "tool_result", "assistant", "done", "error",
        "ask_user", "token_usage", "session_title", "warning",
        # The prompt was accepted: a turn_id is assigned and the user message
        # is persisted.  Until this frame arrives the client must not render
        # the user bubble.
        "prompt_accepted",
        # The prompt was refused (busy/stopped).  Nothing was written; the
        # client restores the text to the composer.
        "prompt_rejected",
        # Coalesced reasoning: length + preview, full text only when the
        # client asked for it.
        "reasoning_delta",
    ]
    text: str | None = None
    tool: str | None = None
    input: dict[str, Any] | None = None
    output: str | None = None
    tool_use_id: str | None = None
    session_id: str | None = None
    message: str | None = None
    cost_usd: float | None = None
    # Turn identity: the id of the user message row that opened the turn.
    # Every frame produced by a turn carries it; legacy rows and system
    # frames may omit it.
    turn_id: int | None = None
    client_msg_id: str | None = None
    # prompt_rejected
    reason: str | None = None
    prompt_text: str | None = None
    # reasoning_delta
    chars: int | None = None
    preview: str | None = None
    # ask_user fields
    question: str | None = None
    options: list[dict[str, str]] | None = None
    multi_select: bool = False


# ── REST Response Models ────────────────────────────────────────

class SessionResponse(BaseModel):
    """A session as returned by GET /sessions and GET /sessions/{id}."""
    id: str
    title: str
    model: str
    workspace: str = ""
    created_at: str
    updated_at: str


class SessionListResponse(BaseModel):
    sessions: list[SessionResponse]


class SessionUpsertRequest(BaseModel):
    """Inbound: create or update a session's metadata (title, model, workspace).

    ``expected_updated_at`` is the optional optimistic-lock guard: the client
    sends the ``updated_at`` its edit is based on, and the backend refuses the
    write (HTTP 409) when the stored value has since moved. Omitting it keeps
    the previous unguarded behaviour, so older clients are unaffected.
    """
    id: str
    title: str
    model: str
    workspace: str = ""
    expected_updated_at: str | None = None


class MessageResponse(BaseModel):
    """A single message record."""
    id: int
    session_id: str
    seq: int
    role: Literal["user", "assistant", "system"]
    type: Literal["text", "thinking", "tool_call", "tool_result", "error"]
    content: str
    meta: dict[str, Any] | None = None
    created_at: str
    # NULL for rows written before turn identity existed.  Readers must fall
    # back to seq ordering for those, never reorder or backfill them.
    turn_id: int | None = None


class SessionDetailResponse(BaseModel):
    """GET /sessions/{id} returns session + messages."""
    session: SessionResponse
    messages: list[MessageResponse]


class ModelItem(BaseModel):
    id: str
    name: str
    available: bool


class ModelListResponse(BaseModel):
    models: list[ModelItem]
    current: str


class ConfigResponse(BaseModel):
    anthropic_api_key: str | None = None
    anthropic_base_url: str | None = None
    anthropic_model: str | None = None
    anthropic_fast_model: str | None = None
    max_budget_usd: float | None = None
    max_turns: int | None = None
    gitlab_enabled: bool = False
    browser_enabled: bool = False
    permission_mode: str | None = None
    thinking_mode: str | None = None
    project_root: str = ""


class ConfigPatchRequest(BaseModel):
    anthropic_api_key: str | None = None
    anthropic_base_url: str | None = None
    anthropic_model: str | None = None
    anthropic_fast_model: str | None = None
    max_budget_usd: float | None = None
    max_turns: int | None = None
    gitlab_enabled: bool | None = None
    browser_enabled: bool | None = None
    permission_mode: str | None = None
    thinking_mode: str | None = None


class ApiError(BaseModel):
    detail: str
    status_code: int = 500


# ── Skills ───────────────────────────────────────────────────────

class SkillItem(BaseModel):
    name: str
    description: str


class SkillListResponse(BaseModel):
    skills: list[SkillItem]
