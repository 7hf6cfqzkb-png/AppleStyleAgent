"""
Parse a GitLab MR changes.json and index each changed file line-by-line
in the *new-file* view. This is the SINGLE SOURCE OF TRUTH for line numbers
that will appear in ai_findings.json / selected_findings.json.

CRITICAL: Every finding line number in ai_findings.json MUST come from this
parser output. Eyeballing diff hunks is FORBIDDEN — hunk headers reset the
line counter unpredictably and human counting drifts by 1-25 lines randomly.

Usage:
  python resolve_diff_lines.py <mr_changes.json>              # print index
  python resolve_diff_lines.py <mr_changes.json> --json out.json   # write JSON
  python resolve_diff_lines.py <mr_changes.json> --find "snippet"  # locate

Output JSON schema:
  {
    "<new_path>": [
      {"line": <int>, "type": "added"|"context", "text": "<raw>"},
      ...
    ]
  }
"""
import argparse, json, re, sys

HUNK_RE = re.compile(r'^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@')


def index_diff(diff_text: str):
    """Yield (new_line_no, marker, text) tuples for the NEW file view.
    Deleted lines are omitted (they have no new_line). Hunk headers reset counter.
    """
    new_ln = 0
    result = []
    for raw in diff_text.split('\n'):
        m = HUNK_RE.match(raw)
        if m:
            new_ln = int(m.group(3)) - 1
            continue
        if not raw:
            continue
        c, rest = raw[0], raw[1:]
        if c == '+':
            new_ln += 1
            result.append({'line': new_ln, 'type': 'added', 'text': rest})
        elif c == ' ':
            new_ln += 1
            result.append({'line': new_ln, 'type': 'context', 'text': rest})
        elif c in ('-', '\\'):
            continue
    return result


def build_index(changes_path: str):
    data = json.load(open(changes_path, encoding='utf-8'))
    out = {}
    for c in data.get('changes', []):
        path = c.get('new_path')
        diff = c.get('diff', '')
        if not diff:
            continue
        out[path] = index_diff(diff)
    return out


def find_snippet(index, snippet: str):
    hits = []
    for path, lines in index.items():
        for entry in lines:
            if snippet in entry['text']:
                hits.append({'file': path, 'line': entry['line'], 'type': entry['type'], 'text': entry['text']})
    return hits


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('changes', help='mr_changes.json path')
    ap.add_argument('--json', help='write full index to this JSON path')
    ap.add_argument('--find', help='find lines containing this substring')
    args = ap.parse_args()

    index = build_index(args.changes)

    if args.json:
        json.dump(index, open(args.json, 'w', encoding='utf-8'), ensure_ascii=False, indent=2)
        print(f'wrote {sum(len(v) for v in index.values())} entries across {len(index)} files -> {args.json}')

    if args.find:
        hits = find_snippet(index, args.find)
        if not hits:
            print(f'no match for: {args.find}')
        for h in hits:
            print(f"  {h['file']}:{h['line']}  [{h['type']}]  {h['text']}")
        return

    if not args.json and not args.find:
        for path, lines in index.items():
            print(f'\n===== {path} =====')
            for e in lines:
                mark = '+' if e['type'] == 'added' else ' '
                print(f"  {e['line']:5d} {mark} {e['text']}")


if __name__ == '__main__':
    main()
