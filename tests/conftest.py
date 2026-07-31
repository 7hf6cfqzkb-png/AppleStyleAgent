from pathlib import Path
from unittest.mock import MagicMock

import pytest


@pytest.fixture
def tmp_memory_dir(tmp_path: Path) -> Path:
    """Create an empty temporary memory directory."""
    memory_dir = tmp_path / "memory"
    memory_dir.mkdir()
    return memory_dir


@pytest.fixture
def mock_gl() -> MagicMock:
    """Return a MagicMock appropriate for python-gitlab's Gitlab class."""
    return MagicMock()
