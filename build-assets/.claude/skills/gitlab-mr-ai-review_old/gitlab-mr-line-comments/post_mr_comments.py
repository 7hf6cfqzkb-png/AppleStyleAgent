#!/usr/bin/env python3
"""Global GitLab MR inline comment poster.

Reads credentials from ~/.claude/settings.json (GITLAB_TOKEN, GITLAB_URL).
Posts findings from selected_findings.json as MR diff line comments.

Usage:
    python post_mr_comments.py <project_id> <mr_iid> <selected_findings.json>
    python post_mr_comments.py 107 41 selected_findings.json
    python post_mr_comments.py 107 41 selected_findings.json --dry-run
"""

import json
import os
import sys
import urllib.request
import urllib.error
from pathlib import Path


def load_settings():
    """Load GitLab credentials from Claude Code settings.json."""
    settings_paths = [
        Path.home() / ".claude" / "settings.json",
        Path.home() / ".claude" / "settings.local.json",
    ]
    for sp in settings_paths:
        if sp.exists():
            try:
                with open(sp, "r", encoding="utf-8") as f:
                    settings = json.load(f)
                env = settings.get("env", {})
                token = env.get("GITLAB_TOKEN", "")
                url = env.get("GITLAB_URL", "")
                if token and url:
                    return token, url.rstrip("/")
            except (json.JSONDecodeError, KeyError):
                continue
    return None, None


def api(token, host, method, path, data=None):
    url = f"{host}/api/v4{path}"
    headers = {"PRIVATE-TOKEN": token, "Content-Type": "application/json"}
    req = urllib.request.Request(url, headers=headers, method=method)
    if data:
        req.data = json.dumps(data).encode()
    try:
        with urllib.request.urlopen(req, timeout=15) as r:
            return json.loads(r.read()) if r.status != 204 else None
    except urllib.error.HTTPError as e:
        body = e.read().decode()
        print(f"  HTTP {e.code}: {body[:300]}", file=sys.stderr)
        return None


def get_mr(token, host, project_id, mr_iid):
    return api(token, host, "GET", f"/projects/{project_id}/merge_requests/{mr_iid}")


def get_existing_note_lines(token, host, project_id, mr_iid):
    """Get set of (file, line) tuples already commented in MR discussions."""
    discussions = api(token, host, "GET",
                      f"/projects/{project_id}/merge_requests/{mr_iid}/discussions?per_page=100")
    existing = set()
    if discussions:
        for d in discussions:
            for note in d.get("notes", []):
                pos = note.get("position") or {}
                path = pos.get("new_path", "")
                line = pos.get("new_line")
                if path and line:
                    existing.add((path, int(line)))
    return existing


def parse_diff_lines(diff_text):
    """Parse unified diff and return (new_lines_set, all_lines_set, old_lines_set).

    new_lines_set: lines added (prefixed with +)
    all_lines_set: all lines appearing in the diff (new + context, excluding deleted)
    old_lines_set: lines deleted (prefixed with -), mapped by old line number
    """
    new_lines = set()
    all_lines = set()
    old_lines = set()
    new_line_num = 0
    old_line_num = 0
    for line in diff_text.split("\n"):
        if line.startswith("@@"):
            parts = line.split()
            old_range = parts[1].lstrip("-").split(",")
            new_range = parts[2].lstrip("+").split(",")
            old_line_num = int(old_range[0]) - 1
            new_line_num = int(new_range[0]) - 1
        elif line.startswith("-"):
            old_line_num += 1
            old_lines.add(old_line_num)
        elif line.startswith("+"):
            new_line_num += 1
            new_lines.add(new_line_num)
            all_lines.add(new_line_num)
        else:
            old_line_num += 1
            new_line_num += 1
            all_lines.add(new_line_num)
    return new_lines, all_lines, old_lines


def format_comment_body(finding):
    # Emoji circle severity badges — GitLab strips HTML style attr but renders emoji natively
    severity_badges = {
        "critical": '\U0001F534',  # 🔴 red circle
        "high":     '\U0001F7E0',  # 🟠 orange circle
        "medium":   '\U0001F7E1',  # 🟡 yellow circle
        "low":      '\U000026AA',  # ⚪ white circle
        "info":     '\U0001F535',  # 🔵 blue circle
    }
    sev = finding.get("severity", "info")
    circle = severity_badges.get(sev, severity_badges["info"])
    sev_label = sev.upper()
    lines = [
        f"{circle} **{sev_label} — {finding.get('title', '')}**",
        "",
        finding.get("body", ""),
    ]
    rule = finding.get("rule", "")
    conf = finding.get("confidence", "")
    fid = finding.get("id", "")
    if rule or fid:
        meta_parts = []
        if rule:
            meta_parts.append(f"Rule: {rule}")
        if conf:
            meta_parts.append(f"Confidence: {conf}")
        if fid:
            meta_parts.append(f"ID: {fid}")
        lines.append("")
        lines.append("> " + " | ".join(meta_parts))
    return "\n".join(lines)


def post_inline_comment(token, host, project_id, mr_iid, diff_refs, file_path, new_line, body, old_line=None):
    position = {
        "base_sha": diff_refs["base_sha"],
        "start_sha": diff_refs["start_sha"],
        "head_sha": diff_refs["head_sha"],
        "position_type": "text",
    }
    if new_line is not None:
        position["new_path"] = file_path
        position["new_line"] = new_line
    if old_line is not None:
        position["old_path"] = file_path
        position["old_line"] = old_line
    payload = {"body": body, "position": position}
    return api(token, host, "POST",
               f"/projects/{project_id}/merge_requests/{mr_iid}/discussions", payload)


def main():
    if len(sys.argv) < 4:
        print(f"Usage: {sys.argv[0]} <project_id> <mr_iid> <selected_findings.json> [--dry-run]")
        sys.exit(1)

    project_id = sys.argv[1]
    mr_iid = int(sys.argv[2])
    findings_path = Path(sys.argv[3])
    dry_run = "--dry-run" in sys.argv

    if not findings_path.exists():
        print(f"ERROR: {findings_path} not found")
        sys.exit(1)

    token, host = load_settings()
    if not token or not host:
        print("ERROR: GITLAB_TOKEN or GITLAB_URL not found in ~/.claude/settings.json")
        sys.exit(1)

    print(f"GitLab: {host}  Project: {project_id}  MR: !{mr_iid}")

    # Load findings
    with open(findings_path, "r", encoding="utf-8") as f:
        findings = json.load(f)
    print(f"Findings: {len(findings)}")

    # Get MR metadata
    mr = get_mr(token, host, project_id, mr_iid)
    if not mr:
        print("ERROR: Cannot access MR")
        sys.exit(1)

    diff_refs = mr.get("diff_refs", {})
    if not diff_refs:
        print("ERROR: No diff_refs in MR response")
        sys.exit(1)

    print(f"MR: {mr.get('title', '?')}  Source: {mr.get('source_branch', '?')} -> {mr.get('target_branch', '?')}")

    # Get MR changes for diff parsing
    changes = api(token, host, "GET",
                  f"/projects/{project_id}/merge_requests/{mr_iid}/changes")
    if not changes:
        print("ERROR: Cannot get MR changes")
        sys.exit(1)

    # Build file -> (new_lines, all_lines, old_lines) mapping
    file_new_lines = {}
    file_all_lines = {}
    file_old_lines = {}
    file_path_map = {}  # short name -> full new_path
    for ch in changes.get("changes", []):
        np = ch["new_path"]
        nl, al, ol = parse_diff_lines(ch.get("diff", ""))
        file_new_lines[np] = nl
        file_all_lines[np] = al
        file_old_lines[np] = ol
        # Also map by basename for short-name lookup
        basename = np.split("/")[-1]
        file_path_map[basename] = np

    # Get existing discussions to skip duplicates
    existing = get_existing_note_lines(token, host, project_id, mr_iid)
    print(f"Existing inline discussions: {len(existing)}")

    if dry_run:
        print("\n--- DRY RUN ---")

    results = {"posted": 0, "skipped_not_in_diff": 0, "skipped_duplicate": 0, "skipped_no_file": 0, "failed": 0}

    for f in findings:
        fid = f.get("id", "?")
        ffile = f.get("file", "")
        fline = f.get("line", 0)
        print(f"\n[{fid}] {ffile}:{fline} — {f.get('title', '')[:70]}")

        # Resolve file path
        if ffile in file_all_lines:
            new_path = ffile
        elif ffile in file_path_map:
            new_path = file_path_map[ffile]
        else:
            # Try partial match
            matches = [np for np in file_all_lines if np.endswith(ffile)]
            if len(matches) == 1:
                new_path = matches[0]
            else:
                print(f"  SKIPPED: file not found in MR changes (tried {ffile})")
                results["skipped_no_file"] += 1
                continue

        # Determine line type and old_line / new_line values
        is_new_line = fline in file_new_lines.get(new_path, set())
        in_diff_context = fline in file_all_lines.get(new_path, set())
        is_deleted_line = fline in file_old_lines.get(new_path, set())

        if is_deleted_line and not is_new_line:
            # Deleted line: comment on old file
            post_new_line = None
            post_old_line = fline
            print(f"  NOTE: line {fline} is a deleted line — posting on old file")
        elif is_new_line:
            # New line: comment on new file only
            post_new_line = fline
            post_old_line = None
        else:
            # Unchanged line (context or outside diff): set both
            post_new_line = fline
            post_old_line = fline
            if not in_diff_context:
                print(f"  NOTE: line {fline} not in diff context — posting with old_line=fline")

        # Check duplicates
        if (new_path, fline) in existing:
            print(f"  SKIPPED: duplicate — already has comment on {new_path}:{fline}")
            results["skipped_duplicate"] += 1
            continue

        body = format_comment_body(f)

        if dry_run:
            print(f"  [DRY RUN] Would post to {new_path}:{fline}")
            results["posted"] += 1
            continue

        result = post_inline_comment(token, host, project_id, mr_iid,
                                     diff_refs, new_path, post_new_line, body, post_old_line)
        if result:
            print(f"  OK: discussion id={result.get('id', '?')}")
            results["posted"] += 1
            existing.add((new_path, fline))
        else:
            print(f"  FAILED")
            results["failed"] += 1

    print(f"\n=== Results {'(DRY RUN)' if dry_run else ''} ===")
    print(f"  Posted:              {results['posted']}")
    print(f"  Skipped (not in diff): {results['skipped_not_in_diff']}")
    print(f"  Skipped (duplicate): {results['skipped_duplicate']}")
    print(f"  Skipped (no file):   {results['skipped_no_file']}")
    print(f"  Failed:              {results['failed']}")

    return 0 if results["failed"] == 0 else 1


if __name__ == "__main__":
    raise SystemExit(main())
