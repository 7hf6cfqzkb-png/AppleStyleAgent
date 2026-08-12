---
name: using-git-worktrees
description: 当需要开始与当前工作区隔离的功能开发，或在执行实现计划之前使用——通过原生工具或 git worktree 回退机制确保隔离工作区存在
---

# 使用 Git 工作树

确保工作发生在隔离的工作区中。优先使用你的平台的原生 worktree 工具。

**开始时宣布：** "我正在使用 using-git-worktrees 技能来建立一个隔离的工作区。"

## 步骤 0：检测现有隔离

创建任何东西之前，先检查你是否已经在一个隔离的工作区里。

## 步骤 1：尝试原生 worktree 工具

如果你的平台提供了 worktree/隔离工具（如 Claude Code 的 EnterWorktree、Codex 的 worktree 功能），优先使用原生工具。

## 步骤 2：回退到手动 git worktree

仅在没有原生工具可用时使用：

```bash
git worktree add --track -b <branch> <path> <base>
```

## 关键原则

- 先检测现有隔离
- 优先原生工具
- 再回退到 git
- 绝不与 harness 对抗
