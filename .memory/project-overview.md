---
name: project-overview
description: Python Agent 项目的架构和关键信息
metadata:
  type: project
---

这个项目是一个基于 claude-agent-sdk 的 Python agent 库（your_agent），支持：
- 终端命令 / bash / 文件读写（SDK 内置）
- Markdown 形式的 Agent Skills 调用
- 上下文管理（工具层裁剪 + 用量观测 + 压缩引导）
- 文件式长期记忆
- GitLab MR 审阅与评论
- 完整浏览器交互自动化（点击、填表、截图）

多轮对话功能通过 Console 类实现（your_agent/cli/console.py），使用 prompt_toolkit 提供交互式 REPL 体验。
