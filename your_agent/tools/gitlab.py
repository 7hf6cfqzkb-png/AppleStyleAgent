from __future__ import annotations

import logging
import re
import subprocess
from pathlib import Path
from typing import NotRequired, TypedDict

import gitlab
from claude_agent_sdk import SdkMcpTool, tool
from gitlab.exceptions import GitlabError

from your_agent.core.config import AgentConfig

logger = logging.getLogger(__name__)

DEFAULT_DIFF_MAX_LINES = 2000

# C keywords and common noise identifiers to exclude from impact tracing
_C_KEYWORDS = frozenset({
    "if", "else", "for", "while", "do", "switch", "case", "default",
    "return", "goto", "break", "continue",
    "int", "char", "short", "long", "float", "double", "void",
    "signed", "unsigned", "const", "volatile", "static", "extern",
    "register", "auto", "typedef", "enum", "struct", "union",
    "sizeof", "true", "false", "NULL", "nullptr",
    "include", "define", "ifdef", "ifndef", "endif", "pragma",
    "STD_ON", "STD_OFF", "E_OK", "E_NOT_OK",
})


def _extract_identifiers_from_diff(diff_text: str) -> set[str]:
    """Extract meaningful C identifiers from diff added/context lines.

    Returns identifiers that are likely to be project-specific symbols
    (function names, variable names, macros, struct members, etc.),
    filtered to remove C keywords and generic noise names.
    """
    identifiers: set[str] = set()
    # Only scan lines that start with + (added) or space (context)
    for line in diff_text.splitlines():
        stripped = line[1:] if line and line[0] in ("+", " ") else ""
        if not stripped or stripped.startswith("+++") or stripped.startswith("---"):
            continue
        # Extract function-like names: word followed by (
        for m in re.finditer(r"\b([A-Za-z_]\w{2,})\s*\(", stripped):
            name = m.group(1)
            if name not in _C_KEYWORDS:
                identifiers.add(name)
        # Extract #define macros
        for m in re.finditer(r"#define\s+([A-Za-z_]\w+)", stripped):
            identifiers.add(m.group(1))
        # Extract struct/union/enum names
        for m in re.finditer(r"(?:struct|union|enum)\s+([A-Za-z_]\w+)", stripped):
            identifiers.add(m.group(1))
        # Extract uppercase identifiers (likely macros, register names, constants)
        for m in re.finditer(r"\b([A-Z][A-Z0-9_]{3,})\b", stripped):
            identifiers.add(m.group(1))
        # Extract PascalCase identifiers (likely type/function names)
        for m in re.finditer(r"\b([A-Z][a-z][A-Za-z0-9_]{2,})\b", stripped):
            identifiers.add(m.group(1))
        # Extract general identifiers from changed lines: words of 3+ chars
        # that contain underscore or mixed case (project naming conventions)
        for m in re.finditer(
            r"\b([A-Za-z_]\w*(?:_[A-Za-z_]\w*)+)\b", stripped
        ):
            name = m.group(1)
            if name not in _C_KEYWORDS and not name.startswith("__"):
                identifiers.add(name)
        # Simple lowercase+underscore identifiers (like g_var, p_buf)
        for m in re.finditer(r"\b([a-z][a-z0-9]*(?:_[a-z][a-z0-9]*)+)\b", stripped):
            name = m.group(1)
            if name not in _C_KEYWORDS and len(name) >= 4:
                identifiers.add(name)

    return identifiers


def _grep_identifier(project_root: str, identifier: str, max_hits: int = 10) -> list[dict]:
    """Search for references to an identifier in a project directory.

    Returns list of {file, line, context} dicts. Tries ripgrep first, falls back to grep.
    Uses -B3 (3 lines before) to capture enclosing function/scope context.
    """
    results: list[dict] = []
    for grepper in (
        ["rg", "--no-heading", "-n", "-w", "-B3", "--max-count", str(max_hits)],
        ["grep", "-rn", "-w", "-B3"],
    ):
        try:
            cmd = grepper + ["-e", identifier, project_root]
            proc = subprocess.run(
                cmd, capture_output=True, text=True, timeout=15,
                cwd=project_root,
            )
            # Parse grep output. Formats vary by platform:
            # - Linux grep: "file:line:content" (match), "file-line-content" (context)
            # - ripgrep: "file:line:content" (match), "file-line-content" (context)
            # Groups separated by "--"
            current_file = ""
            current_line = 0
            context_buf: list[str] = []
            hit_count = 0

            for line in proc.stdout.strip().splitlines():
                if hit_count >= max_hits:
                    break
                if line == "--":
                    if current_file and current_line and context_buf:
                        results.append({
                            "file": current_file,
                            "line": current_line,
                            "context": " | ".join(context_buf[-4:]),
                        })
                        hit_count += 1
                    context_buf = []
                    continue

                # Try match-line format: "file:line:content" (colon after line number)
                m = re.match(r"^(.+?):(\d+):(.*)", line)
                if m:
                    current_file = m.group(1)
                    current_line = int(m.group(2))
                    context_buf.append(m.group(3).strip()[:120])
                    continue

                # Try context-line format: "file-line-content" (dash after line number)
                m = re.match(r"^(.+?)-(\d+)-(.*)", line)
                if m:
                    current_file = m.group(1)
                    context_buf.append(m.group(3).strip()[:120])
                    continue

            # Don't forget the last group
            if hit_count < max_hits and current_file and current_line and context_buf:
                results.append({
                    "file": current_file,
                    "line": current_line,
                    "context": " | ".join(context_buf[-4:]),
                })

            if results:
                break
        except (subprocess.TimeoutExpired, FileNotFoundError, OSError):
            continue
    return results


def _trace_level(
    project_root: str, identifiers: set[str], max_ids: int = 20, max_refs_per_id: int = 10
) -> tuple[list[dict], set[str]]:
    """Trace one level: grep each identifier, return references and new identifiers.

    Returns (all_references, next_level_identifiers).
    """
    all_refs: list[dict] = []
    next_ids: set[str] = set()
    sorted_ids = sorted(identifiers, key=lambda x: (-len(x), x))[:max_ids]

    for ident in sorted_ids:
        refs = _grep_identifier(project_root, ident, max_refs_per_id)
        for ref in refs:
            all_refs.append({"identifier": ident, **ref})
            # Extract new identifiers from the reference context (now includes -B3 lines)
            ctx = ref["context"]
            for m in re.finditer(r"\b([A-Za-z_]\w{2,})\b", ctx):
                name = m.group(1)
                if name not in _C_KEYWORDS and name != ident:
                    next_ids.add(name)
            # Also extract function names from definitions in context:
            #   void func_name(  or  static uint32 func_name(  etc.
            for m in re.finditer(
                r"(?:void|static|inline|extern)\s+(?:\w+\s+)*([A-Za-z_]\w{2,})\s*\(",
                ctx,
            ):
                name = m.group(1)
                if name not in _C_KEYWORDS and name != ident:
                    next_ids.add(name)

    return all_refs, next_ids


class TraceImpactArgs(TypedDict):
    project_root: str
    diff_text: NotRequired[str]
    mr_changes_file: NotRequired[str]
    max_identifiers_per_level: NotRequired[int]
    max_references_per_id: NotRequired[int]


# ---------------------------------------------------------------------------
# Tool implementations
# ---------------------------------------------------------------------------


@tool(
    "trace_impact",
    "Trace the impact of a diff through the codebase up to 3 levels deep. "
    "Given a diff and a project root directory, identifies changed symbols and "
    "traces their references: level 1 = direct references to changed symbols, "
    "level 2 = references to level 1 references, level 3 = references to level 2 "
    "references. Returns the expanded review scope — every file and line that "
    "should be reviewed because it's in the impact chain. "
    "Use diff_text for inline diff content, or mr_changes_file for a JSON file path.",
    TraceImpactArgs,
)
async def trace_impact(args):
    try:
        project_root = args["project_root"]
        if not Path(project_root).is_dir():
            return _error_response(f"Project root not found: {project_root}")

        # Load diff text
        diff_text = args.get("diff_text", "")
        if not diff_text and args.get("mr_changes_file"):
            import json as _json
            cf = Path(args["mr_changes_file"])
            if cf.exists():
                data = _json.loads(cf.read_text(encoding="utf-8"))
                changes = data.get("changes", []) if isinstance(data, dict) else data
                parts = []
                for c in changes:
                    if isinstance(c, dict):
                        parts.append(f"--- {c.get('new_path', c.get('old_path', '?'))}\n+++ {c.get('new_path', '?')}\n{c.get('diff', '')}")
                diff_text = "\n".join(parts)

        if not diff_text.strip():
            return _error_response("No diff content provided.")

        max_ids = args.get("max_identifiers_per_level", 20)
        max_refs = args.get("max_references_per_id", 10)

        # Level 0: extract identifiers from diff
        level0_ids = _extract_identifiers_from_diff(diff_text)
        if not level0_ids:
            return {"content": [{"type": "text", "text": "No project-specific identifiers found in diff. Review scope = diff only."}]}

        # Level 1: grep for level 0 identifiers, extract new identifiers
        l1_refs, l1_ids = _trace_level(project_root, level0_ids, max_ids, max_refs)

        # Level 2: grep for level 1 identifiers
        l2_refs, l2_ids = _trace_level(project_root, l1_ids, max_ids, max_refs)

        # Level 3: grep for level 2 identifiers
        l3_refs, l3_ids = _trace_level(project_root, l2_ids, max_ids, max_refs)

        # Build output with chain-break diagnostics
        lines = [
            f"# Impact Trace — 3-Level Reference Chain",
            f"",
            f"## Level 0 — Changed Symbols ({len(level0_ids)} identifiers)",
        ]
        for ident in sorted(level0_ids)[:30]:
            lines.append(f"  - `{ident}`")
        lines.append("")

        chain_status: list[str] = []
        for level, (refs, name) in enumerate(
            [(l1_refs, "Level 1 — Direct References"),
             (l2_refs, "Level 2 — Second-Order"),
             (l3_refs, "Level 3 — Third-Order")], 1
        ):
            lines.append(f"## {name} ({len(refs)} hits)")
            seen = set()
            for ref in refs:
                key = (ref["file"], ref["line"])
                if key not in seen:
                    seen.add(key)
                    lines.append(f"  - `{ref['file']}:{ref['line']}` ← `{ref['identifier']}` — `{ref['context'][:120]}`")
            lines.append("")

            if not refs:
                prev_ids = level0_ids if level == 1 else (l1_ids if level == 2 else l2_ids)
                chain_status.append(
                    f"**Level {level} returned 0 results.** "
                    f"Tried identifiers: {sorted(prev_ids)[:10]}. "
                    f"Possible causes: (1) referencers are in generated files or binaries, "
                    f"(2) identifier naming doesn't match project conventions, "
                    f"(3) genuinely no further references (leaf of call graph). "
                    f"**Action**: manually grep the identifiers in the project root "
                    f"and trace the chain by reading caller context."
                )
            else:
                chain_status.append(f"Level {level}: {len(refs)} references found — chain intact.")

        # Collect all unique files for review scope
        all_files: set[str] = set()
        for refs in (l1_refs, l2_refs, l3_refs):
            for ref in refs:
                all_files.add(ref["file"])

        lines.append(f"## Review Scope ({len(all_files)} files)")
        for f in sorted(all_files):
            lines.append(f"  - {f}")

        # Append chain-break diagnostics if any level returned 0
        if any("0 results" in s for s in chain_status):
            lines.append("")
            lines.append("## Chain-Break Diagnostics")
            for s in chain_status:
                if "0 results" in s:
                    lines.append(s)

        return {"content": [{"type": "text", "text": "\n".join(lines)}]}
    except Exception as e:
        return _error_response(f"Impact trace error: {e}")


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


def _gl_client(cfg: AgentConfig | None = None) -> gitlab.Gitlab:
    if cfg is None:
        cfg = AgentConfig()
    return _build_client(
        str(cfg.gitlab_url),
        cfg.gitlab_token.get_secret_value() if cfg.gitlab_token else "",
    )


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
        gl = _gl_client()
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
            mr_author = (
                mr.author.get("username", "?")
                if hasattr(mr, "author") and mr.author
                else "?"
            )
            lines.append(
                f"!{mr.iid} — {mr.title} [{mr.state}] by @{mr_author}"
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
        gl = _gl_client()
        project = gl.projects.get(args["project_id"])
        mr = project.mergerequests.get(args["mr_iid"])
        changed_files = [
                c.get("new_path", c.get("old_path", "?"))
                for c in mr.changes().get("changes", [])
            ]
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
        gl = _gl_client()
        project = gl.projects.get(args["project_id"])
        mr = project.mergerequests.get(args["mr_iid"])
        cfg = AgentConfig()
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
        gl = _gl_client()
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
        gl = _gl_client()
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
        gl = _gl_client()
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
    trace_impact,
]
