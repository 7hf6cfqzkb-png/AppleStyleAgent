from __future__ import annotations

import logging
from pathlib import Path

logger = logging.getLogger(__name__)

MEMORY_INDEX = "MEMORY.md"


def read_index(memory_dir: Path) -> str:
    """Read the MEMORY.md index file. Returns empty string if it doesn't exist."""
    index_path = memory_dir / MEMORY_INDEX
    if not index_path.exists():
        return ""
    return index_path.read_text(encoding="utf-8")


FRONTMATTER_TEMPLATE = """---
name: {name}
description: {description}
metadata:
  type: {type_}
---

{body}
"""

INDEX_LINE_TEMPLATE = "- [{title}]({file}) — {hook}\n"


def remember(
    memory_dir: Path,
    name: str,
    description: str,
    type_: str,
    body: str,
) -> dict:
    """Create or update a single memory file and maintain the MEMORY.md index.

    Returns a tool-compatible response dict.
    """
    memory_dir.mkdir(parents=True, exist_ok=True)

    filename = f"{name}.md"
    filepath = memory_dir / filename
    existed = filepath.exists()

    frontmatter = FRONTMATTER_TEMPLATE.format(
        name=name,
        description=description,
        type_=type_,
        body=body,
    )
    filepath.write_text(frontmatter, encoding="utf-8")

    # Maintain index
    index_path = memory_dir / MEMORY_INDEX
    new_line = INDEX_LINE_TEMPLATE.format(
        title=name, file=filename, hook=description,
    )

    if index_path.exists():
        lines = index_path.read_text(encoding="utf-8").splitlines(keepends=True)
        updated = False
        pattern = f"[{name}]({filename})"
        for i, line in enumerate(lines):
            if pattern in line:
                lines[i] = new_line
                updated = True
                break
        if not updated:
            lines.append(new_line)
        index_path.write_text("".join(lines), encoding="utf-8")
    else:
        index_path.write_text(new_line, encoding="utf-8")

    action = "updated" if existed else "remembered"
    logger.info("memory %s: %s", action, name)
    return {
        "content": [{"type": "text", "text": f"Memory '{name}' {action} successfully."}]
    }


def forget(memory_dir: Path, name: str) -> dict:
    """Remove a memory file and its entry from the MEMORY.md index.

    Returns a tool-compatible response dict.
    """
    filename = f"{name}.md"
    filepath = memory_dir / filename
    index_path = memory_dir / MEMORY_INDEX

    existed = filepath.exists()
    if existed:
        filepath.unlink()
        logger.info("memory deleted: %s", name)

    if index_path.exists():
        lines = index_path.read_text(encoding="utf-8").splitlines(keepends=True)
        pattern = f"[{name}]({filename})"
        existed = existed or any(pattern in line for line in lines)
        lines = [line for line in lines if pattern not in line]
        index_path.write_text("".join(lines), encoding="utf-8")

    if existed:
        return {"content": [{"type": "text", "text": f"Memory '{name}' removed successfully."}]}

    return {"content": [{"type": "text", "text": f"No memory found for '{name}'."}]}
