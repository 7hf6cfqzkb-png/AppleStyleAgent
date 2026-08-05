#!/usr/bin/env python3
"""Filter AI review findings by an edited Markdown disposition table."""

from __future__ import annotations

import argparse
import csv
import json
import re
import sys
from pathlib import Path
from typing import Any


PUSH_VALUES = {"1", "true", "yes", "y", "x", "[x]", "push", "推送", "是"}
ID_HEADERS = {"finding id", "id", "finding_id", "问题id", "问题 id"}
PUSH_HEADERS = {"push?", "push", "publish?", "comment?", "是否推送", "推送"}


def load_findings(path: Path) -> list[dict[str, Any]]:
    with path.open("r", encoding="utf-8-sig") as handle:
        data = json.load(handle)
    if isinstance(data, dict):
        if isinstance(data.get("findings"), list):
            data = data["findings"]
        else:
            raise ValueError("JSON object input must contain a list field named 'findings'.")
    if not isinstance(data, list):
        raise ValueError("Input findings must be a JSON list or an object with 'findings'.")
    for index, item in enumerate(data):
        if not isinstance(item, dict):
            raise ValueError(f"Finding at index {index} is not an object.")
    return data


def split_markdown_row(line: str) -> list[str]:
    return [cell.strip() for cell in line.strip().strip("|").split("|")]


def normalized_header(value: str) -> str:
    return re.sub(r"\s+", " ", value.strip().lower())


def is_separator_row(cells: list[str]) -> bool:
    return all(re.fullmatch(r":?-{3,}:?", cell.strip()) for cell in cells if cell.strip())


def selected_ids_from_markdown(path: Path) -> set[str]:
    lines = path.read_text(encoding="utf-8-sig").splitlines()
    selected: set[str] = set()
    header: list[str] | None = None
    id_index = -1
    push_index = -1

    for line in lines:
        if "|" not in line:
            header = None
            continue

        cells = split_markdown_row(line)
        if len(cells) < 2:
            continue

        lowered = [normalized_header(cell) for cell in cells]
        if any(cell in ID_HEADERS for cell in lowered) and any(cell in PUSH_HEADERS for cell in lowered):
            header = lowered
            id_index = next(i for i, cell in enumerate(header) if cell in ID_HEADERS)
            push_index = next(i for i, cell in enumerate(header) if cell in PUSH_HEADERS)
            continue

        if header is None or is_separator_row(cells):
            continue

        if len(cells) <= max(id_index, push_index):
            continue

        finding_id = cells[id_index].strip()
        push_value = normalized_header(cells[push_index])
        if finding_id and push_value in PUSH_VALUES:
            selected.add(finding_id)

    return selected


def selected_ids_from_csv(path: Path) -> set[str]:
    with path.open("r", encoding="utf-8-sig", newline="") as handle:
        reader = csv.DictReader(handle)
        if reader.fieldnames is None:
            return set()
        field_map = {normalized_header(name): name for name in reader.fieldnames}
        id_field = next((field_map[name] for name in ID_HEADERS if name in field_map), None)
        push_field = next((field_map[name] for name in PUSH_HEADERS if name in field_map), None)
        if id_field is None or push_field is None:
            raise ValueError("Selection CSV must include Finding ID and Push? columns.")
        return {
            row[id_field].strip()
            for row in reader
            if row.get(id_field, "").strip()
            and normalized_header(row.get(push_field, "")) in PUSH_VALUES
        }


def selected_ids(path: Path) -> set[str]:
    if path.suffix.lower() == ".csv":
        return selected_ids_from_csv(path)
    return selected_ids_from_markdown(path)


def finding_id(finding: dict[str, Any]) -> str:
    for key in ("id", "finding_id", "findingId", "uuid"):
        value = finding.get(key)
        if value is not None and str(value).strip():
            return str(value).strip()
    raise ValueError(f"Finding lacks a stable id field: {finding!r}")


def main() -> int:
    parser = argparse.ArgumentParser(
        description="Create selected_findings.json from ai_findings.json and a user-edited selection template."
    )
    parser.add_argument("-i", "--input", required=True, type=Path, help="Path to ai_findings.json.")
    parser.add_argument("-s", "--selection", required=True, type=Path, help="Edited Markdown/CSV selection file.")
    parser.add_argument("-o", "--output", required=True, type=Path, help="Path to selected_findings.json.")
    parser.add_argument("--require-selection", action="store_true", help="Fail when no findings are selected.")
    args = parser.parse_args()

    findings = load_findings(args.input)
    ids = selected_ids(args.selection)
    selected = [finding for finding in findings if finding_id(finding) in ids]

    if args.require_selection and not selected:
        print("No findings selected for push.", file=sys.stderr)
        return 2

    args.output.parent.mkdir(parents=True, exist_ok=True)
    with args.output.open("w", encoding="utf-8", newline="\n") as handle:
        json.dump(selected, handle, ensure_ascii=False, indent=2)
        handle.write("\n")

    print(f"Selected {len(selected)} of {len(findings)} findings for push.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
