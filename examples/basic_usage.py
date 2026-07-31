#!/usr/bin/env python3
"""
Example: Python Agent 使用示例。

前置条件:
    1. 设置 ANTHROPIC_API_KEY 环境变量
    2. (可选) 设置 GITLAB_URL + GITLAB_TOKEN 使用 GitLab 功能
    3. (可选) npx + @playwright/mcp 使用浏览器功能

用法:
    export ANTHROPIC_API_KEY="sk-ant-..."
    .venv/bin/python examples/basic_usage.py
"""

import asyncio
from your_agent.core.config import AgentConfig
from your_agent.core.agent import Agent


async def main():
    # 1. 最简单的用法 — 默认配置 + dontAsk 模式
    cfg = AgentConfig(
        memory_dir=".memory",       # 记忆存储目录
        permission_mode="dontAsk",  # 无人值守模式，写操作直接拒绝
        max_turns=10,               # 最多 10 轮
    )

    async with Agent(cfg) as agent:
        # 2. 发送 prompt，等待最终结果
        result = await agent.run("列出当前目录的文件")
        print("=" * 60)
        print("结果:", result)
        print("=" * 60)

        # 3. 查看上下文用量
        usage = await agent.context_usage()
        print(f"Token 用量: {usage['totalTokens']} / {usage['maxTokens']} "
              f"({usage['percentage']:.1f}%)")


# -------------------------------------------------------
# 更多场景
# -------------------------------------------------------

async def with_gitlab():
    """启用 GitLab MR 审阅功能。"""
    cfg = AgentConfig(
        gitlab_enabled=True,
        # GITLAB_URL 和 GITLAB_TOKEN 从环境变量 AGENT_GITLAB_URL / AGENT_GITLAB_TOKEN 读取
        permission_mode="dontAsk",
        max_turns=15,
    )
    async with Agent(cfg) as agent:
        result = await agent.run(
            "Review merge request !42 in my-org/my-project. "
            "List the MR details and its diff."
        )
        print(result)


async def with_browser():
    """启用浏览器自动化（需要 npx）。"""
    cfg = AgentConfig(
        browser_enabled=True,
        permission_mode="dontAsk",
        max_turns=20,
    )
    async with Agent(cfg) as agent:
        result = await agent.run("打开 https://example.com 并截图")
        print(result)


async def with_memory():
    """使用长期记忆。"""
    cfg = AgentConfig(
        memory_dir=".my_memories",
        permission_mode="dontAsk",
    )
    async with Agent(cfg) as agent:
        # 存储一条记忆
        result = await agent.run(
            "我是后端工程师，喜欢用 Python 和 Rust。记住这个事实。"
        )
        print(result)


async def interactive_mode():
    """交互式模式 — 每次调用由用户确认写操作。"""
    cfg = AgentConfig(
        permission_mode="default",  # 默认模式，写操作需确认
    )
    async with Agent(cfg) as agent:
        result = await agent.run("在 /tmp 目录创建一个 test.txt 文件")
        print(result)


async def console_example():
    """Run the interactive console (REPL)."""
    from your_agent.cli.config import ConsoleConfig
    from your_agent.cli.console import Console

    cfg = ConsoleConfig(
        permission_mode="dontAsk",
    )
    agent_cfg = AgentConfig(
        memory_dir=".memory",
        permission_mode="dontAsk",
    )

    console = Console(console_config=cfg, agent_config=agent_cfg)
    await console.run()


if __name__ == "__main__":
    asyncio.run(main())
