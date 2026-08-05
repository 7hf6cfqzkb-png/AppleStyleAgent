---
name: gitlab-review-learning-loop
description: Use when GitLab MR AI review needs prior review memory, false-positive learning, human disposition capture, selective finding push decisions, or long-term review learning updates using ai_findings.json, review_disposition_template.md, selected_findings.json, or review_learning_memory.md.
---

# GitLab Review Learning Loop

## Overview

Maintain the review learning loop around GitLab MR AI review. It provides pre-review memory input, post-review human disposition, selective push filtering, and long-term learning updates.

## Required Artifacts

- `review_learning_memory.md`: durable learning input for the next review. Include false positives, accepted patterns, project-specific constraints, and reviewer decisions.
- `ai_findings.json`: raw AI findings. Preserve this file as the unfiltered audit trail.
- `review_disposition_template.md`: human-edited table with disposition and `Push?`.
- `selected_findings.json`: only findings explicitly selected for GitLab push.

## Pre-Review Learning

Before running `gitlab-mr-ai-review`, read `review_learning_memory.md` when it exists and extract:

- Known false positives to avoid.
- Project-specific review constraints.
- Prior accepted dispositions.
- Repeated reviewer preferences.

Inject the learning summary into the AI review prompt as constraints, not as findings.

## Selection Gate

Never push directly from `ai_findings.json` or `findings.json`.

After AI review:

1. Generate `review_disposition_template.md` from `ai_findings.json`. Use `assets/review_disposition_template.md` as the shape.
2. Ask the user to edit disposition and `Push?`.
3. Run `scripts/filter_findings_by_selection.py` to create `selected_findings.json`.
4. Use `selected_findings.json` as the only input to `gitlab-mr-line-comments`.

Command:

```bash
python <skills-dir>/gitlab-review-learning-loop/scripts/filter_findings_by_selection.py \
  -i ai_findings.json \
  -s review_disposition_template.md \
  -o selected_findings.json
```

Where `<skills-dir>` is `~/.claude/skills` on macOS/Linux or `%USERPROFILE%/.claude/skills` on Windows.

Use `--require-selection` when a push step should fail on an empty selection.

## Post-Review Learning

After the user dispositions findings or after comments are pushed, append concise durable lessons to `review_learning_memory.md`:

- False positives: what pattern looked suspicious and why it should be ignored next time.
- True positives: what rule or project constraint made the finding valid.
- Push decisions: what types of findings the user does or does not want posted to GitLab.
- Tooling notes: line mapping, generated-code exclusions, or file patterns that affected review quality.

Keep entries short and reusable. Do not paste full findings unless the exact text is needed.

## Red Lines

- `ai_findings.json` is raw output only. It is never a push source.
- `findings.json` must not default to "push all" in this workflow.
- Missing `selected_findings.json` means stop before posting comments.
- Empty `selected_findings.json` means push nothing unless the user explicitly changes the selection.
