from __future__ import annotations

from pathlib import Path
from typing import TypedDict

from claude_agent_sdk import tool, SdkMcpTool

from your_agent.memory.store import forget, remember


class RememberArgs(TypedDict):
    name: str
    description: str
    type: str
    body: str


class ForgetArgs(TypedDict):
    name: str


def build_memory_tools(memory_dir: Path) -> list[SdkMcpTool]:
    """Build the two memory MCP tools (remember, forget) bound to a memory directory."""

    @tool("remember", "Store a single long-term memory fact as a file.", RememberArgs)
    async def _remember(args):
        return remember(
            memory_dir,
            name=args["name"],
            description=args["description"],
            type_=args["type"],
            body=args["body"],
        )

    @tool("forget", "Remove a memory fact by name.", ForgetArgs)
    async def _forget(args):
        return forget(memory_dir, name=args["name"])

    return [_remember, _forget]
