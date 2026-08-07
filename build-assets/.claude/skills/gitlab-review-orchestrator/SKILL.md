---
name: gitlab-review-orchestrator
description: Use when coordinating an end-to-end GitLab MR AI review workflow across learning memory, AI findings, human selection, selected line-comment push, and post-review learning updates.
---

# GitLab Review Orchestrator

## Overview

Coordinate the GitLab MR review loop from pre-review learning through selective comment push and post-review memory update.

## Closed Loop

1. **创建过程文件夹**：在 workspace 根目录的 `.code-review/` 下创建文件夹（路径相对于 workspace，详见系统 prompt 的 Path Resolution Rule），命名规则：`[项目号]-[MR作者]-[版本号]-[短hash]-[轮次]`。
   - 项目号：从 MR 标题或项目名提取，如 `FUSA-SP`
   - MR作者：MR 提交人的 GitLab 用户名（如 `huangzehui`），**不是仓库 committer、不是 reviewer**
   - 版本号：从 MR 标题提取（如 `D-00.01.00.06`）
   - 短hash：取 `head_sha` 前 8 位
   - 轮次：首次为 `R1`，后续递增
   - **不要就目录位置、命名参数向用户提问**。直接从 MR API 和 git remote 提取所有信息。用户给 MR URL 即可启动。
2. Use `gitlab-review-learning-loop` before review. Read `review_learning_memory.md` and summarize constraints.
3. Use `gitlab-mr-ai-review`. Review the MR range and write raw `ai_findings.json` with learning constraints injected into the prompt.
   - **Hard rule — line numbers**: every `line` field in `ai_findings.json` MUST come from `resolve_diff_lines.py` (in the ai-review skill). Eyeballing hunk headers is forbidden; drift is random 1-25 lines with no pattern.
4. Use `gitlab-review-learning-loop` after review. Generate `review_disposition_template.md` with `Push?` as first column pre-filled with `[ ]`.
5. **Dry-run（弹窗前，禁止在此步弹任何窗）**：在生成 disposition 模板后、向用户提问前，先跑 `post_mr_comments.py --dry-run` 对 `ai_findings.json` 全量验证行号锚点。此步产出的"0 跳过 0 失败"证据是用户确认推送的依据。Dry-run 必须在集中弹窗之前完成，绝不能插在两个弹窗之间。
6. **集中弹窗（一次性连发，硬规则见下文 Hard Rule — Concentrated Popups）**：用 `AskUserQuestion` 一次性连发所有需要用户决策的弹窗——推送发现选择 + 推送确认——中间**禁止插入任何工具动作**（写文件、bash、子代理等）。所有弹窗全部完成后才继续后续步骤。
   - 推送发现选择：multiSelect，按严重度分组（每组 ≤4 选项，>4 条时单次调用内用多 question 承载，最多 4×4=16 条），**必须支持零勾选直接提交**。
   - 推送确认：基于上一步 dry-run 证据，让用户确认真实推送 / 只推 High / 不推送。
7. **弹窗后动作**：所有弹窗完成后，依次执行——按选择更新 `review_disposition_template.md` 的 `Push?` 列 → 跑 `filter_findings_by_selection.py` 生成 `selected_findings.json` → 用 `gitlab-mr-line-comments` 真实推送。
8. Use `gitlab-review-learning-loop` to update `review_learning_memory.md` from disposition and push results.
9. **自学习收尾**：扫描本次对话中所有以"问题反馈"开头的用户消息，逐条提炼经验教训，更新到 `review_learning_memory.md` 和对应 SKILL.md。确保已固化的改进不会在下次对话中回退。

## Data Flow

| Artifact | Owner | Purpose |
|---|---|---|
| `review_learning_memory.md` | learning-loop | Long-term input for the next review |
| `ai_findings.json` | ai-review | Raw findings, never direct push input |
| `review_disposition_template.md` | learning-loop + user | Disposition and push selection |
| `selected_findings.json` | learning-loop script | Only user-selected push source |

## Interaction Principle

**所有用户交互优先使用选项式（AskUserQuestion），避免让用户手动编辑文件或输入文字。**

**Hard rule**：任何需要用户回答的时刻——推送确认、下一步走向、取消/继续、参数选择——必须用 `AskUserQuestion` 弹窗，禁止用"是否 XXX？请回复"这类文字末尾提问代替。规则曾在 R1 补充轮中被漏用，用户明确反馈：\"这个怎么没有弹出选择框？我之前说过，所有交互尽可能弹窗\"。

自检方法：assistant 消息末尾若含问号 / \"是否\" / \"请\" / \"下一步\" / \"如何\"——必须转成 `AskUserQuestion`。

| 场景 | 方式 |
|------|------|
| 选择推送发现 | AskUserQuestion 多选，按严重度分组 |
| 确认 MR 信息 | 从 API 自动提取，仅在歧义时才问 |
| 创建文件夹 | 自动，不询问 |
| 输入 token | 提供"我有token"/"需要生成"选项 |

选项必须支持零勾选直接提交。

## Hard Rule — Concentrated Popups

**所有 `AskUserQuestion` 弹窗必须集中连发，禁止在弹窗之间插入任何工具动作。**

允许模式（集中）：
```
弹窗1（选择）→ 用户完成 → 弹窗2（推送确认）→ 用户完成 → …所有弹窗完成 → 写文件 / bash / 推送
```

禁止模式（散插，会打断部分 agent 客户端的后续弹窗）：
```
弹窗1（选择）→ 用户完成 → 写文件 / dry-run / filter / bash → 弹窗2（推送确认）  ✗
```

**Why**：部分 agent 客户端在工具动作（file write、bash、subagent）发生后，会取消或跳过队列中后续的 `AskUserQuestion`，导致推送确认等关键决策弹窗丢失。用户曾在 R1 反馈此问题：弹窗被工具动作割裂后，后续弹窗不再弹出。

**How to apply**：
1. 把所有需要用户决策的弹窗（发现选择、推送确认、下一步走向等）放进**同一次 `AskUserQuestion` 调用**（单调用最多 4 个 question），或**连续多次 `AskUserQuestion` 调用之间不夹任何工具动作**。
2. 凡依赖弹窗结果的工具动作（更新 disposition、filter、真实推送、写 selected_findings.json），全部安排在**最后一个弹窗完成之后**统一执行。
3. Dry-run 等证据采集动作放在**第一个弹窗之前**完成，绝不能插在弹窗之间。
4. 自检：若发现"弹窗 → 工具 → 弹窗"模式，立即重构——把后一个弹窗前移至集中段，或把中间工具动作后移至全部弹窗之后。

## Hard Gate

The workflow must not push all findings by default. Posting requires an explicit user selection via interactive options and a generated `selected_findings.json`.

## Role Boundaries

- Orchestrator: sequence and gates.
- Learning-loop: pre-review memory, disposition template, selected findings, memory update.
- AI-review: detect issues only.
- Line-comments: post already selected findings only.
