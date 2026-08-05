# Python 转换脚本模板

将 `.docx` 转换为 `.md` 的 Python 脚本，基于 `python-docx` 库。

## 前置条件

```bash
pip install python-docx
```

## 完整脚本模板

```python
"""Convert .docx to .md with proper table handling and code block detection."""
import docx
import re
from docx.oxml.ns import qn


def get_cell_text(cell):
    """Get all text from a cell's paragraphs, join with <br> for multi-line."""
    texts = []
    for p in cell.paragraphs:
        t = extract_text_with_formatting(p).strip()
        if t:
            texts.append(t)
    return "<br>".join(texts)


def extract_text_with_formatting(paragraph):
    """Extract text from a paragraph with inline formatting (bold/italic)."""
    runs = paragraph.runs
    if not runs:
        return ""
    result = []
    for run in runs:
        text = run.text
        if not text:
            continue
        if run.bold and run.italic:
            result.append(f"***{text}***")
        elif run.bold:
            result.append(f"**{text}**")
        elif run.italic:
            result.append(f"*{text}*")
        else:
            result.append(text)
    return "".join(result)


def get_heading_level(paragraph):
    """Determine heading level from paragraph style name or outline level."""
    style_name = paragraph.style.name if paragraph.style else ""

    # Check for "Heading N" or "标题 N" style names
    if style_name.startswith("Heading") or style_name.startswith("标题"):
        try:
            level = int(re.search(r'\d+', style_name).group())
            return min(level, 6)
        except (AttributeError, ValueError):
            pass

    # Check outline level in XML properties
    pPr = paragraph._element.find(qn('w:pPr'))
    if pPr is not None:
        outline_lvl = pPr.find(qn('w:outlineLvl'))
        if outline_lvl is not None:
            val = int(outline_lvl.get(qn('w:val'), '0'))
            return min(val + 1, 6)
    return 0


def process_table(table):
    """Convert a table to markdown, handling merged cells (gridSpan + vMerge).
    
    The cover page tables in Chinese corporate documents typically use heavy
    merged cells. This function extracts them but the output often needs
    manual cleanup (see SKILL.md step 3).
    """
    rows = table.rows
    if not rows:
        return ""

    # Determine total columns from first row gridSpan sum
    first_row_spans = []
    for cell in rows[0].cells:
        tcPr = cell._element.find(qn('w:tcPr'))
        gs = 1
        if tcPr is not None:
            gs_elem = tcPr.find(qn('w:gridSpan'))
            if gs_elem is not None:
                gs = int(gs_elem.get(qn('w:val'), '1'))
        first_row_spans.append(gs)
    total_cols = sum(first_row_spans)

    # Build grid with merge tracking
    grid = []
    v_merge_restart = {}

    for r_idx, row in enumerate(rows):
        grid_row = [""] * total_cols
        col = 0

        for cell in row.cells:
            # Skip columns covered by vertical merge from above
            while col < total_cols and (r_idx, col) in v_merge_restart:
                col += 1

            tcPr = cell._element.find(qn('w:tcPr'))
            grid_span = 1
            v_merge = None
            if tcPr is not None:
                gs_elem = tcPr.find(qn('w:gridSpan'))
                if gs_elem is not None:
                    grid_span = int(gs_elem.get(qn('w:val'), '1'))
                vm_elem = tcPr.find(qn('w:vMerge'))
                if vm_elem is not None:
                    v_merge = vm_elem.get(qn('w:val'), 'continue')

            if v_merge == 'continue':
                col += grid_span
                continue

            text = get_cell_text(cell).replace("\n", " ").replace("|", "\\|")

            for g in range(grid_span):
                if col + g < total_cols:
                    grid_row[col + g] = text if g == 0 else ""

            if v_merge == 'restart':
                # Find subsequent 'continue' rows and merge text
                for look_r in range(r_idx + 1, len(rows)):
                    look_row = rows[look_r]
                    look_col = 0
                    found = False
                    for look_cell in look_row.cells:
                        ltPr = look_cell._element.find(qn('w:tcPr'))
                        lgs = 1
                        lvm = None
                        if ltPr is not None:
                            lgs_elem = ltPr.find(qn('w:gridSpan'))
                            if lgs_elem is not None:
                                lgs = int(lgs_elem.get(qn('w:val'), '1'))
                            lvm_elem = ltPr.find(qn('w:vMerge'))
                            if lvm_elem is not None:
                                lvm = lvm_elem.get(qn('w:val'), 'continue')
                        if look_col == col and lvm == 'continue':
                            v_merge_restart[(look_r, col)] = 1
                            btext = get_cell_text(look_cell).replace("\n", " ").replace("|", "\\|")
                            if btext:
                                grid_row[col] = grid_row[col] + "<br>" + btext if grid_row[col] else btext
                            found = True
                            break
                        look_col += lgs
                    if not found:
                        break

            col += grid_span

        grid.append(grid_row)

    # Remove completely empty rows
    grid = [r for r in grid if any(c.strip() for c in r)]
    if not grid:
        return ""

    # Build markdown table
    md_lines = []
    md_lines.append("| " + " | ".join(grid[0]) + " |")
    md_lines.append("| " + " | ".join(["---"] * total_cols) + " |")
    for row in grid[1:]:
        md_lines.append("| " + " | ".join(row) + " |")

    return "\n".join(md_lines)


def is_code_line(text):
    """Detect if text looks like code (Doxygen/C comment blocks)."""
    code_indicators = [
        r'/\*\*', r'\*/', r'#define\s', r'#include\s', r'typedef\s',
        r'@file\b', r'@brief\b', r'@param', r'@return\b', r'@retval\b',
        r'@remark\b', r'@attention\b', r'@see\b', r'@par\b',
        r'///\s', r'///<',
    ]
    for pattern in code_indicators:
        if re.search(pattern, text):
            return True
    return False


def docx_to_markdown(input_path, output_path):
    """Main conversion function."""
    doc = docx.Document(input_path)

    # Map lxml elements to paragraph/table objects (use dict, not id())
    para_by_element = {p._element: p for p in doc.paragraphs}
    table_by_element = {t._element: t for t in doc.tables}

    md_lines = []
    in_code_block = False

    for child in doc._element.body:
        if child.tag == qn('w:p'):
            para = para_by_element.get(child)
            if para is None:
                continue

            text = extract_text_with_formatting(para).strip()
            if not text:
                if in_code_block:
                    md_lines.append("")
                else:
                    md_lines.append("")
                continue

            level = get_heading_level(para)
            if level > 0:
                if in_code_block:
                    md_lines.append("```\n")
                    in_code_block = False
                md_lines.append(f"\n{'#' * level} {text}\n")
                continue

            is_code = is_code_line(text)

            if is_code and not in_code_block:
                md_lines.append("\n```c")
                in_code_block = True
            elif not is_code and in_code_block:
                # Close code block if text is clearly non-code
                if not re.match(r'^\s*[\*@\\]', text) and not re.match(r'^\s*#', text):
                    md_lines.append("```\n")
                    in_code_block = False

            md_lines.append(text)

        elif child.tag == qn('w:tbl'):
            if in_code_block:
                md_lines.append("```\n")
                in_code_block = False
            table = table_by_element.get(child)
            if table is not None:
                table_md = process_table(table)
                md_lines.append(f"\n{table_md}\n")

    if in_code_block:
        md_lines.append("```\n")

    result = "\n".join(md_lines)
    result = re.sub(r'\n{3,}', '\n\n', result)
    result = result.strip() + "\n"

    with open(output_path, 'w', encoding='utf-8') as f:
        f.write(result)

    print(f"Converted: {input_path} -> {output_path}")
    print(f"Output: {len(result)} chars, {result.count(chr(10))} lines")


if __name__ == "__main__":
    import sys
    if len(sys.argv) >= 3:
        input_file = sys.argv[1]
        output_file = sys.argv[2]
    else:
        # Default paths — replace with actual paths
        input_file = "input.docx"
        output_file = "output.md"
    docx_to_markdown(input_file, output_file)
```

## 关键注意事项

### 1. 元素匹配不要用 `id()`

lxml 可能为同一个 XML 元素创建不同的 Python 包装对象，因此 `id(para._element) == id(child)` 不可靠。应使用字典直接映射：

```python
# 正确做法
para_by_element = {p._element: p for p in doc.paragraphs}
para = para_by_element.get(child)

# 错误做法
para_idx_map = {id(p._element): i for i, p in enumerate(doc.paragraphs)}
```

### 2. 合并单元格的局限

`gridSpan`（水平合并）和 `vMerge`（垂直合并）的处理逻辑已内置在 `process_table()` 中，但对于企业文档封面那种复杂嵌套合并（同一行既有 gridSpan 又有 vMerge 的多次交叉），自动转换产出的表格仍会包含大量冗余列。这是 python-docx 和 mammoth 共同的局限——需要在第三步手工精修。

### 3. 代码块启发式规则

`is_code_line()` 使用正则匹配 Doxygen 标签和 C 代码特征。对于连续的多行代码（如 `@param` 列表），脚本会将它们放在同一个代码围栏中，但在遇到中文说明文字时会关闭代码块。这个启发式行为会产生碎片化代码块，手工精修时需要合并。

### 4. 临时脚本清理

转换完成后记得删除临时脚本。
