---
name: gitlab-mr-line-comments
description: Use when pushing selected AI review findings as GitLab MR line comments, especially when selected_findings.json, GitLab diff positions, MR discussions, or line-comment posting scripts such as step3_fixed.py are involved.
---

# GitLab MR Line Comments

## Overview

Push only human-selected findings to GitLab MR line comments. This skill is a posting adapter, not a reviewer and not a selection engine.

## Required Input

Use `selected_findings.json` as the only findings input.

Reject or stop on these inputs unless the user explicitly asks to inspect them without pushing:

- `ai_findings.json`
- `findings.json`
- any unscreened raw AI output

## Posting Rules

- Verify every finding has a file path, line number, and body.
- Map comments to GitLab diff positions, not just repository file line numbers.
- **Support all three line types** in GitLab diff positions:
  - New lines (`+`): `new_line=<line>`, `old_line=null`
  - Context/unchanged lines: `new_line=<line>`, `old_line=<line>`
  - Deleted lines (`-`): `new_line=null`, `old_line=<line>`
- **Do NOT skip unchanged lines outside diff context** — GitLab API accepts them with `old_line=new_line`.
- Avoid duplicate discussions if an equivalent comment already exists.

## Comment Body Format (MANDATORY — do not simplify)

Every comment body MUST follow this exact format. The severity badge MUST use emoji circles — GitLab strips HTML `style` attributes so `<span>` badges do NOT render colors.

```
{EMOJI_CIRCLE} **{SEVERITY_LABEL} — {title}**

{body text}

> Rule: {rule} | Confidence: {confidence} | ID: {id}
```

### Severity Emoji Circles

**Why emoji instead of HTML**: GitLab's markdown sanitizer strips `<span style="...">` attributes. Emoji are Unicode characters that render natively in all browsers and cannot be stripped.

| Severity | Emoji | Code Point | Rendered |
|----------|-------|------------|----------|
| critical | `\U0001F534` | U+1F534 | 🔴 CRITICAL |
| high | `\U0001F7E0` | U+1F7E0 | 🟠 HIGH |
| medium | `\U0001F7E1` | U+1F7E1 | 🟡 MEDIUM |
| low | `\U000026AA` | U+26AA | ⚪ LOW |
| info | `\U0001F535` | U+1F535 | 🔵 INFO |

## Anti-Regression Checklist

Every change to `post_mr_comments.py` must preserve:

- [ ] Emoji circle severity badges (5 colors: 🔴🟠🟡⚪🔵) — HTML `<span>` is NOT acceptable (stripped by GitLab)
- [ ] Support for unchanged/context lines (old_line = new_line)
- [ ] Support for deleted lines (new_line = null, old_line = <line>)
- [ ] Duplicate detection against existing MR discussions
- [ ] `--dry-run` mode
- [ ] Token auto-load from `~/.claude/settings.json` (`GITLAB_TOKEN`, `GITLAB_URL`)

Any simplification of the format (e.g., removing color badges, reverting to plain bold) is a REGRESSION.

## Global Posting Script

Use `post_mr_comments.py` in this skill directory for all projects:

```bash
python <skills-dir>/gitlab-mr-line-comments/post_mr_comments.py <project_id> <mr_iid> <selected_findings.json>
python <skills-dir>/gitlab-mr-line-comments/post_mr_comments.py <project_id> <mr_iid> <selected_findings.json> --dry-run
```

Where `<skills-dir>` is `~/.claude/skills` on macOS/Linux or `%USERPROFILE%/.claude/skills` on Windows.

The script auto-reads `GITLAB_TOKEN` and `GITLAB_URL` from `~/.claude/settings.json`. No manual credential handling needed.

## Command Contract

When using the global posting script:

```bash
python <skills-dir>/gitlab-mr-line-comments/post_mr_comments.py <project_id> <mr_iid> <selected_findings.json>
```

Do NOT create temporary per-review posting scripts. Always use the global script.

## Result Report

Report counts for posted, skipped, duplicate, and failed findings. Feed this result back to `gitlab-review-learning-loop` for long-term memory updates.
