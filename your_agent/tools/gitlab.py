from __future__ import annotations

import logging
from typing import TypedDict, NotRequired

import gitlab
from gitlab.exceptions import GitlabError
from claude_agent_sdk import tool, SdkMcpTool, ToolAnnotations

from your_agent.core.config import AgentConfig

logger = logging.getLogger(__name__)

DEFAULT_DIFF_MAX_LINES = 2000


def _build_client(url: str, token: str) -> gitlab.Gitlab:
    if not url:
        raise ValueError("GITLAB_URL is not configured")
    if not token:
        raise ValueError("GITLAB_TOKEN is not configured")
    return gitlab.Gitlab(url=url, private_token=token)


def crop_diff(diff: str, max_lines: int = DEFAULT_DIFF_MAX_LINES) -> str:
    """Return a diff cropped to max_lines, with a truncation notice if needed."""
    if not diff.strip():
        return "No changes."

    lines = diff.splitlines()
    if len(lines) <= max_lines:
        return diff

    head = "\n".join(lines[:max_lines])
    remaining = len(lines) - max_lines
    return (
        f"{head}\n\n"
        f"--- Truncated: {remaining} lines remaining. "
        f"Use 'file_path' parameter to request a specific file's diff. ---"
    )


def _error_response(msg: str) -> dict:
    return {"content": [{"type": "text", "text": msg}], "is_error": True}


# ---------------------------------------------------------------------------
# Tool argument TypedDicts
# ---------------------------------------------------------------------------


class ListMRArgs(TypedDict):
    project_id: str
    state: NotRequired[str]
    author: NotRequired[str]


class GetMRArgs(TypedDict):
    project_id: str
    mr_iid: int


class MRDiffArgs(TypedDict):
    project_id: str
    mr_iid: int
    file_path: NotRequired[str]
    max_lines: NotRequired[int]


class ListMRCommentsArgs(TypedDict):
    project_id: str
    mr_iid: int


class PostMRCommentArgs(TypedDict):
    project_id: str
    mr_iid: int
    body: str


class PostMRInlineArgs(TypedDict):
    project_id: str
    mr_iid: int
    body: str
    file_path: str
    new_line: int
    old_path: NotRequired[str]
    new_path: NotRequired[str]
    base_sha: NotRequired[str]
    start_sha: NotRequired[str]
    head_sha: NotRequired[str]


# ---------------------------------------------------------------------------
# Tool implementations
# ---------------------------------------------------------------------------


@tool(
    "list_merge_requests",
    "List merge requests for a GitLab project. project_id can be 'namespace/project' or numeric.",
    ListMRArgs,
)
async def list_merge_requests(args):
    try:
        cfg = AgentConfig()
        gl = _build_client(str(cfg.gitlab_url), cfg.gitlab_token.get_secret_value() if cfg.gitlab_token else "")
        project = gl.projects.get(args["project_id"])
        kwargs = {}
        if args.get("state"):
            kwargs["state"] = args["state"]
        if args.get("author"):
            kwargs["author_username"] = args["author"]
        mrs = project.mergerequests.list(**kwargs)
        if not mrs:
            return {"content": [{"type": "text", "text": "No merge requests found."}]}
        lines = []
        for mr in mrs[:20]:
            lines.append(
                f"!{mr.iid} — {mr.title} [{mr.state}] by @{mr.author.get('username','?') if hasattr(mr,'author') and mr.author else '?'}"
            )
        return {"content": [{"type": "text", "text": "\n".join(lines)}]}
    except GitlabError as e:
        return _error_response(f"GitLab API error: {e}")
    except ValueError as e:
        return _error_response(f"Configuration error: {e}")


@tool(
    "get_merge_request",
    "Get details of a single merge request including title, description, state, and changed files.",
    GetMRArgs,
)
async def get_merge_request(args):
    try:
        cfg = AgentConfig()
        gl = _build_client(str(cfg.gitlab_url), cfg.gitlab_token.get_secret_value() if cfg.gitlab_token else "")
        project = gl.projects.get(args["project_id"])
        mr = project.mergerequests.get(args["mr_iid"])
        changed_files = [c.get("new_path", c.get("old_path", "?")) for c in mr.changes().get("changes", [])]
        text = (
            f"MR !{mr.iid}: {mr.title}\n"
            f"Description: {mr.description or '(none)'}\n"
            f"State: {mr.state}\n"
            f"Author: {mr.author.get('username') if mr.author else '?'}\n"
            f"Source: {mr.source_branch} → Target: {mr.target_branch}\n"
            f"Changed files ({len(changed_files)}):\n"
            + "\n".join(f"  - {f}" for f in changed_files)
        )
        return {"content": [{"type": "text", "text": text}]}
    except GitlabError as e:
        return _error_response(f"GitLab API error: {e}")
    except ValueError as e:
        return _error_response(f"Configuration error: {e}")


@tool(
    "get_mr_diff",
    "Get the diff for a merge request. By default returns file list with line counts. "
    "Use file_path to get a specific file's diff. max_lines caps the returned diff (default 2000).",
    MRDiffArgs,
)
async def get_mr_diff(args):
    try:
        cfg = AgentConfig()
        gl = _build_client(str(cfg.gitlab_url), cfg.gitlab_token.get_secret_value() if cfg.gitlab_token else "")
        project = gl.projects.get(args["project_id"])
        mr = project.mergerequests.get(args["mr_iid"])
        changes = mr.changes().get("changes", [])
        max_lines = args.get("max_lines", cfg.mr_diff_max_lines)

        if args.get("file_path"):
            target = args["file_path"]
            for c in changes:
                if c.get("new_path") == target or c.get("old_path") == target:
                    cropped = crop_diff(c.get("diff", ""), max_lines)
                    return {"content": [{"type": "text", "text": f"--- {target}\n{cropped}"}]}
            return _error_response(f"File '{target}' not found in MR changes.")

        # Summary mode: stats per file
        lines = []
        for c in changes:
            diff_text = c.get("diff", "")
            add_count = diff_text.count("\n+") - diff_text.count("\n+++")
            del_count = diff_text.count("\n-") - diff_text.count("\n---")
            lines.append(
                f"  {c.get('new_path', c.get('old_path', '?'))}  +{add_count}/-{del_count}"
            )
        return {"content": [{"type": "text", "text": "Changed files:\n" + "\n".join(lines)}]}
    except GitlabError as e:
        return _error_response(f"GitLab API error: {e}")
    except ValueError as e:
        return _error_response(f"Configuration error: {e}")


@tool(
    "list_mr_comments",
    "List all comments and discussions on a merge request.",
    ListMRCommentsArgs,
)
async def list_mr_comments(args):
    try:
        cfg = AgentConfig()
        gl = _build_client(str(cfg.gitlab_url), cfg.gitlab_token.get_secret_value() if cfg.gitlab_token else "")
        project = gl.projects.get(args["project_id"])
        mr = project.mergerequests.get(args["mr_iid"])
        notes = mr.notes.list()
        if not notes:
            return {"content": [{"type": "text", "text": "No comments."}]}
        out = []
        for n in notes[:50]:
            author = n.author.get("username") if n.author else "?"
            out.append(f"[{n.created_at}] @{author}: {n.body[:500]}")
        return {"content": [{"type": "text", "text": "\n\n".join(out)}]}
    except GitlabError as e:
        return _error_response(f"GitLab API error: {e}")
    except ValueError as e:
        return _error_response(f"Configuration error: {e}")


@tool(
    "post_mr_comment",
    "Post a general comment on a merge request.",
    PostMRCommentArgs,
)
async def post_mr_comment(args):
    try:
        cfg = AgentConfig()
        gl = _build_client(str(cfg.gitlab_url), cfg.gitlab_token.get_secret_value() if cfg.gitlab_token else "")
        project = gl.projects.get(args["project_id"])
        mr = project.mergerequests.get(args["mr_iid"])
        note = mr.notes.create({"body": args["body"]})
        return {"content": [{"type": "text", "text": f"Comment posted. Note ID: {note.id}"}]}
    except GitlabError as e:
        return _error_response(f"GitLab API error: {e}")
    except ValueError as e:
        return _error_response(f"Configuration error: {e}")


@tool(
    "post_mr_inline_comment",
    "Post an inline (line-specific) comment on a merge request diff.",
    PostMRInlineArgs,
)
async def post_mr_inline_comment(args):
    try:
        cfg = AgentConfig()
        gl = _build_client(str(cfg.gitlab_url), cfg.gitlab_token.get_secret_value() if cfg.gitlab_token else "")
        project = gl.projects.get(args["project_id"])
        mr = project.mergerequests.get(args["mr_iid"])

        # Get the latest version of the MR diff
        versions = mr.diffs.list()
        if not versions:
            return _error_response("No diff versions found for this MR.")

        latest_version = versions[0]

        position = {
            "base_sha": args.get("base_sha", latest_version.base_commit_sha),
            "start_sha": args.get("start_sha", latest_version.start_commit_sha),
            "head_sha": args.get("head_sha", latest_version.head_commit_sha),
            "position_type": "text",
            "new_path": args.get("new_path", args["file_path"]),
            "old_path": args.get("old_path", args["file_path"]),
            "new_line": args["new_line"],
        }

        discussion = mr.discussions.create({
            "body": args["body"],
            "position": position,
        })
        note_id = discussion.notes[0].id if discussion.notes else "?"
        return {"content": [{"type": "text", "text": f"Inline comment posted. Note ID: {note_id}"}]}
    except GitlabError as e:
        return _error_response(f"GitLab API error: {e}")
    except ValueError as e:
        return _error_response(f"Configuration error: {e}")


# ---------------------------------------------------------------------------
# Public tool list
# ---------------------------------------------------------------------------

GITLAB_TOOLS: list[SdkMcpTool] = [
    list_merge_requests,
    get_merge_request,
    get_mr_diff,
    list_mr_comments,
    post_mr_comment,
    post_mr_inline_comment,
]
