from your_agent.memory.store import forget, read_index, remember


class TestReadIndex:
    def test_read_index_empty_dir_returns_empty_string(self, tmp_memory_dir):
        result = read_index(tmp_memory_dir)
        assert result == ""

    def test_read_index_returns_file_content(self, tmp_memory_dir):
        index_path = tmp_memory_dir / "MEMORY.md"
        index_path.write_text(
            "- [Fact A](fact-a.md) — some fact\n- [Fact B](fact-b.md) — another\n"
        )
        result = read_index(tmp_memory_dir)
        assert "Fact A" in result
        assert "Fact B" in result


class TestRemember:
    def test_remember_creates_file_and_index(self, tmp_memory_dir):
        result = remember(
            tmp_memory_dir,
            name="user-profile",
            description="User profile info",
            type_="user",
            body="The user is a backend engineer.",
        )
        assert "successfully" in result["content"][0]["text"].lower()

        # Verify the memory file exists with correct content
        mem_file = tmp_memory_dir / "user-profile.md"
        assert mem_file.exists()
        content = mem_file.read_text(encoding="utf-8")
        assert "name: user-profile" in content
        assert "description: User profile info" in content
        assert "type: user" in content
        assert "The user is a backend engineer." in content

        # Verify MEMORY.md index was created
        index_path = tmp_memory_dir / "MEMORY.md"
        assert index_path.exists()
        index_content = index_path.read_text(encoding="utf-8")
        assert "[user-profile](user-profile.md)" in index_content
        assert "User profile info" in index_content

    def test_remember_update_existing_name(self, tmp_memory_dir):
        # First write
        remember(
            tmp_memory_dir,
            name="fact-1",
            description="Original description",
            type_="project",
            body="Original body.",
        )
        # Update with same name
        result = remember(
            tmp_memory_dir,
            name="fact-1",
            description="Updated description",
            type_="project",
            body="Updated body.",
        )
        assert "updated" in result["content"][0]["text"].lower()

        mem_file = tmp_memory_dir / "fact-1.md"
        content = mem_file.read_text(encoding="utf-8")
        assert "Updated body." in content
        assert "Original body." not in content

        # Index should have exactly one line for fact-1
        index = (tmp_memory_dir / "MEMORY.md").read_text(encoding="utf-8")
        assert index.count("[fact-1]") == 1

    def test_remember_preserves_other_entries_in_index(self, tmp_memory_dir):
        remember(tmp_memory_dir, name="a", description="A", type_="project", body="A")
        remember(tmp_memory_dir, name="b", description="B", type_="project", body="B")
        index = (tmp_memory_dir / "MEMORY.md").read_text(encoding="utf-8")
        assert "[a](a.md)" in index
        assert "[b](b.md)" in index


class TestForget:
    def test_forget_removes_file_and_index_line(self, tmp_memory_dir):
        remember(tmp_memory_dir, name="to-delete", description="temp", type_="project", body="body")
        assert (tmp_memory_dir / "to-delete.md").exists()

        result = forget(tmp_memory_dir, name="to-delete")
        assert "removed" in result["content"][0]["text"].lower()
        assert not (tmp_memory_dir / "to-delete.md").exists()

        index = (tmp_memory_dir / "MEMORY.md").read_text(encoding="utf-8")
        assert "[to-delete]" not in index

    def test_forget_nonexistent_returns_ok_message(self, tmp_memory_dir):
        result = forget(tmp_memory_dir, name="never-existed")
        text = result["content"][0]["text"]
        assert "No memory" in text or "not found" in text.lower()

    def test_forget_preserves_other_entries(self, tmp_memory_dir):
        remember(tmp_memory_dir, name="keep-a", description="A", type_="project", body="A")
        remember(tmp_memory_dir, name="keep-b", description="B", type_="project", body="B")
        forget(tmp_memory_dir, name="keep-a")

        index = (tmp_memory_dir / "MEMORY.md").read_text(encoding="utf-8")
        assert "[keep-a]" not in index
        assert "[keep-b](keep-b.md)" in index
