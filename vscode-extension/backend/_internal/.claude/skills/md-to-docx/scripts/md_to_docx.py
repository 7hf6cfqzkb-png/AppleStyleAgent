#!/usr/bin/env python3
"""Convert Markdown to .docx with optional template-based styling.

Usage:
    python md_to_docx.py input.md
    python md_to_docx.py input.md -o output.docx
    python md_to_docx.py input.md -s style_config.json
    python md_to_docx.py input.md -s style_config.json -o output.docx
"""

import argparse
import json
import re
import sys
from pathlib import Path
from typing import Optional

from docx import Document
from docx.enum.text import WD_ALIGN_PARAGRAPH
from docx.enum.table import WD_TABLE_ALIGNMENT
from docx.oxml.ns import qn
from docx.shared import Inches, Pt, Cm, RGBColor, Emu
from docx.oxml import OxmlElement


# ── Default Style Configuration ──────────────────────────────────────────

DEFAULT_STYLE = {
    "page": {
        "size": "A4",
        "margin_top_cm": 2.54,
        "margin_bottom_cm": 2.54,
        "margin_left_cm": 3.18,
        "margin_right_cm": 3.18,
    },
    "fonts": {
        "heading": {"name": "SimHei", "color": "#1a1a1a"},
        "body": {"name": "SimSun", "color": "#333333", "size_pt": 12},
        "code": {"name": "Consolas", "color": "#1a1a1a", "size_pt": 10},
    },
    "headings": {
        "h1": {"size_pt": 22, "bold": True, "space_before_pt": 24, "space_after_pt": 12},
        "h2": {"size_pt": 18, "bold": True, "space_before_pt": 20, "space_after_pt": 10},
        "h3": {"size_pt": 15, "bold": True, "space_before_pt": 16, "space_after_pt": 8},
        "h4": {"size_pt": 13, "bold": True, "space_before_pt": 14, "space_after_pt": 6},
        "h5": {"size_pt": 12, "bold": True, "space_before_pt": 12, "space_after_pt": 4},
        "h6": {"size_pt": 12, "bold": False, "space_before_pt": 12, "space_after_pt": 4},
    },
    "body": {
        "line_spacing": 1.5,
        "space_after_pt": 6,
    },
    "table": {
        "header_bg": "#2b579a",
        "header_fg": "#ffffff",
        "border_color": "#999999",
        "cell_padding_pt": 4,
    },
    "code_block": {
        "bg": "#f5f5f5",
        "border_color": "#e0e0e0",
    },
}


# ── Markdown Parser ──────────────────────────────────────────────────────

class MarkdownParser:
    """Line-by-line Markdown parser producing a list of block tokens."""

    def __init__(self, text: str):
        self.lines = text.split("\n")
        self.pos = 0

    def parse(self) -> list[dict]:
        blocks = []
        while self.pos < len(self.lines):
            line = self.lines[self.pos]
            # Blank line
            if not line.strip():
                self.pos += 1
                continue
            # Code block
            if line.strip().startswith("```"):
                blocks.append(self._parse_code_block())
                continue
            # Horizontal rule
            if re.match(r"^\s*[-*_]{3,}\s*$", line):
                blocks.append({"type": "hr"})
                self.pos += 1
                continue
            # Heading
            heading_match = re.match(r"^(#{1,6})\s+(.+)$", line)
            if heading_match:
                level = len(heading_match.group(1))
                blocks.append({"type": "heading", "level": level, "text": heading_match.group(2).strip()})
                self.pos += 1
                continue
            # Table
            if "|" in line and self.pos + 1 < len(self.lines):
                next_line = self.lines[self.pos + 1]
                if re.match(r"^\|?[\s\-:]+\|[\s\-:|]+\|?$", next_line.strip()):
                    blocks.append(self._parse_table())
                    continue
            # Unordered list
            if re.match(r"^\s*[-*+]\s+", line):
                blocks.append(self._parse_list("ul"))
                continue
            # Ordered list
            if re.match(r"^\s*\d+[.)]\s+", line):
                blocks.append(self._parse_list("ol"))
                continue
            # Blockquote
            if line.strip().startswith(">"):
                blocks.append(self._parse_blockquote())
                continue
            # Paragraph
            blocks.append(self._parse_paragraph())
        return blocks

    def _parse_code_block(self) -> dict:
        lang = self.lines[self.pos].strip()[3:].strip()
        self.pos += 1
        code_lines = []
        while self.pos < len(self.lines):
            if self.lines[self.pos].strip().startswith("```"):
                self.pos += 1
                break
            code_lines.append(self.lines[self.pos])
            self.pos += 1
        return {"type": "code_block", "lang": lang or None, "text": "\n".join(code_lines)}

    def _parse_table(self) -> dict:
        rows = []
        # Header row
        header_cells = [c.strip() for c in self.lines[self.pos].strip().strip("|").split("|")]
        rows.append(header_cells)
        self.pos += 1
        # Separator row (skip)
        if self.pos < len(self.lines):
            self.pos += 1
        # Data rows
        while self.pos < len(self.lines):
            line = self.lines[self.pos]
            if "|" not in line:
                break
            cells = [c.strip() for c in line.strip().strip("|").split("|")]
            if len(cells) == len(header_cells):
                rows.append(cells)
                self.pos += 1
            else:
                break
        return {"type": "table", "rows": rows}

    def _parse_list(self, list_type: str) -> dict:
        items = []
        marker_pattern = r"^\s*[-*+]\s+" if list_type == "ul" else r"^\s*\d+[.)]\s+"
        while self.pos < len(self.lines):
            line = self.lines[self.pos]
            m = re.match(marker_pattern, line)
            if not m:
                break
            text = line[m.end():].strip()
            items.append(text)
            self.pos += 1
        return {"type": "list", "list_type": list_type, "items": items}

    def _parse_blockquote(self) -> dict:
        lines = []
        while self.pos < len(self.lines):
            line = self.lines[self.pos]
            if line.strip().startswith(">"):
                lines.append(line.strip()[1:].strip())
                self.pos += 1
            elif not line.strip():
                break
            else:
                break
        return {"type": "blockquote", "text": " ".join(lines)}

    def _parse_paragraph(self) -> dict:
        lines = []
        while self.pos < len(self.lines):
            line = self.lines[self.pos]
            if not line.strip():
                break
            if re.match(r"^(#{1,6}\s|```|>\s|[-*+]\s|\d+[.)]\s|\||\s*[-*_]{3,}\s*$)", line):
                break
            lines.append(line.strip())
            self.pos += 1
        return {"type": "paragraph", "text": " ".join(lines)}


# ── Inline Formatting ────────────────────────────────────────────────────

def parse_inline_runs(text: str) -> list[dict]:
    """Parse inline formatting and return a list of {text, bold, italic, code} runs."""
    runs = []
    # Pattern matches: **bold**, *italic*, `code`, ~~strikethrough~~, [link](url), ![img](url)
    pattern = re.compile(
        r"(\*\*(.+?)\*\*)|"          # bold
        r"(\*(.+?)\*)|"              # italic
        r"(`(.+?)`)|"                # inline code
        r"(~~(.+?)~~)|"              # strikethrough
        r"(\[(.+?)\]\((.+?)\))|"     # link
        r"(!\[(.+?)\]\((.+?)\))"     # image
    )
    last_end = 0
    for m in pattern.finditer(text):
        # Plain text before this match
        if m.start() > last_end:
            plain = text[last_end:m.start()]
            if plain:
                runs.append({"text": plain, "bold": False, "italic": False, "code": False})
        # Bold
        if m.group(1):
            runs.append({"text": m.group(2), "bold": True, "italic": False, "code": False})
        # Italic
        elif m.group(3):
            runs.append({"text": m.group(4), "bold": False, "italic": True, "code": False})
        # Inline code
        elif m.group(5):
            runs.append({"text": m.group(6), "bold": False, "italic": False, "code": True})
        # Strikethrough
        elif m.group(7):
            runs.append({"text": m.group(8), "bold": False, "italic": False, "code": False, "strike": True})
        # Link
        elif m.group(9):
            runs.append({"text": m.group(10), "bold": False, "italic": False, "code": False, "link": m.group(11)})
        # Image
        elif m.group(12):
            runs.append({"text": f"[Image: {m.group(13)}]", "bold": False, "italic": True, "code": False, "link": m.group(14)})
        last_end = m.end()
    # Remaining plain text
    if last_end < len(text):
        plain = text[last_end:]
        if plain:
            runs.append({"text": plain, "bold": False, "italic": False, "code": False})
    return runs if runs else [{"text": text, "bold": False, "italic": False, "code": False}]


# ── Style Helpers ────────────────────────────────────────────────────────

def hex_to_rgb(hex_color: str) -> RGBColor:
    hex_color = hex_color.lstrip("#")
    return RGBColor(*tuple(int(hex_color[i:i+2], 16) for i in (0, 2, 4)))


def set_cell_border(cell, color: str = "999999", size: str = "4"):
    """Set borders on a table cell."""
    tc = cell._tc
    tcPr = tc.get_or_add_tcPr()
    for edge in ("top", "left", "bottom", "right"):
        element = OxmlElement(f"w:{edge}")
        element.set(qn("w:val"), "single")
        element.set(qn("w:sz"), size)
        element.set(qn("w:color"), color)
        element.set(qn("w:space"), "0")
        tcBorders = tcPr.find(qn("w:tcBorders"))
        if tcBorders is None:
            tcBorders = OxmlElement("w:tcBorders")
            tcPr.append(tcBorders)
        tcBorders.append(element)


def set_cell_shading(cell, color: str):
    """Set background shading on a table cell."""
    shading = OxmlElement("w:shd")
    shading.set(qn("w:fill"), color.lstrip("#"))
    shading.set(qn("w:val"), "clear")
    cell._tc.get_or_add_tcPr().append(shading)


def set_paragraph_spacing(paragraph, line_spacing: float = 1.5, space_after_pt: float = 6):
    """Set line spacing and paragraph spacing."""
    pf = paragraph.paragraph_format
    pf.line_spacing = line_spacing
    pf.space_after = Pt(space_after_pt)


def add_run_with_style(paragraph, text: str, bold: bool = False, italic: bool = False,
                       code: bool = False, strike: bool = False, link: str = None,
                       font_name: str = "SimSun", font_size_pt: float = 12,
                       color: str = "#333333"):
    """Add a formatted run to a paragraph."""
    run = paragraph.add_run(text)
    run.bold = bold
    run.italic = italic or code
    if strike:
        run.font.strike = True
    run.font.name = font_name
    run._element.rPr.rFonts.set(qn("w:eastAsia"), font_name)
    run.font.size = Pt(font_size_pt)
    run.font.color.rgb = hex_to_rgb(color)
    if code:
        run.font.name = "Consolas"
        run._element.rPr.rFonts.set(qn("w:eastAsia"), "Consolas")
    return run


# ── Document Builder ─────────────────────────────────────────────────────

class DocxBuilder:
    """Builds a .docx document from parsed markdown blocks and a style config."""

    def __init__(self, style_config: dict = None):
        self.style = style_config or DEFAULT_STYLE
        self.doc = Document()
        self._setup_page()
        self.body_font = self.style["fonts"]["body"]
        self.heading_font = self.style["fonts"]["heading"]
        self.code_font = self.style["fonts"]["code"]

    def _setup_page(self):
        pg = self.style["page"]
        section = self.doc.sections[0]
        # Page size
        sizes = {"A4": (Cm(21.0), Cm(29.7)), "A3": (Cm(29.7), Cm(42.0)),
                 "Letter": (Inches(8.5), Inches(11.0))}
        w, h = sizes.get(pg.get("size", "A4"), sizes["A4"])
        section.page_width = w
        section.page_height = h
        # Margins
        section.top_margin = Cm(pg.get("margin_top_cm", 2.54))
        section.bottom_margin = Cm(pg.get("margin_bottom_cm", 2.54))
        section.left_margin = Cm(pg.get("margin_left_cm", 3.18))
        section.right_margin = Cm(pg.get("margin_right_cm", 3.18))

    def build(self, blocks: list[dict]):
        for block in blocks:
            t = block["type"]
            if t == "heading":
                self._add_heading(block)
            elif t == "paragraph":
                self._add_paragraph(block)
            elif t == "code_block":
                self._add_code_block(block)
            elif t == "table":
                self._add_table(block)
            elif t == "list":
                self._add_list(block)
            elif t == "blockquote":
                self._add_blockquote(block)
            elif t == "hr":
                self._add_hr()
        return self.doc

    def _add_heading(self, block: dict):
        level = block["level"]
        h_style = self.style["headings"].get(f"h{level}", self.style["headings"]["h1"])
        para = self.doc.add_paragraph()
        runs = parse_inline_runs(block["text"])
        for r in runs:
            add_run_with_style(para, r["text"],
                               bold=r.get("bold", False) or h_style.get("bold", True),
                               italic=r.get("italic", False),
                               code=r.get("code", False),
                               font_name=self.heading_font["name"],
                               font_size_pt=h_style.get("size_pt", 18),
                               color=self.heading_font.get("color", "#1a1a1a"))
        pf = para.paragraph_format
        pf.space_before = Pt(h_style.get("space_before_pt", 24))
        pf.space_after = Pt(h_style.get("space_after_pt", 12))
        pf.line_spacing = 1.2

    def _add_paragraph(self, block: dict):
        para = self.doc.add_paragraph()
        runs = parse_inline_runs(block["text"])
        for r in runs:
            add_run_with_style(para, r["text"],
                               bold=r.get("bold", False),
                               italic=r.get("italic", False),
                               code=r.get("code", False),
                               strike=r.get("strike", False),
                               link=r.get("link"),
                               font_name=self.body_font["name"],
                               font_size_pt=self.body_font.get("size_pt", 12),
                               color=self.body_font.get("color", "#333333"))
        set_paragraph_spacing(para, self.style["body"].get("line_spacing", 1.5),
                              self.style["body"].get("space_after_pt", 6))

    def _add_code_block(self, block: dict):
        cb = self.style["code_block"]
        para = self.doc.add_paragraph()
        pf = para.paragraph_format
        pf.line_spacing = 1.0
        pf.space_before = Pt(8)
        pf.space_after = Pt(8)
        # Add shading via paragraph-level XML
        pPr = para._element.get_or_add_pPr()
        shd = OxmlElement("w:shd")
        shd.set(qn("w:fill"), cb.get("bg", "#f5f5f5").lstrip("#"))
        shd.set(qn("w:val"), "clear")
        pPr.append(shd)
        # Add border
        pBdr = OxmlElement("w:pBdr")
        for edge in ("top", "left", "bottom", "right"):
            el = OxmlElement(f"w:{edge}")
            el.set(qn("w:val"), "single")
            el.set(qn("w:sz"), "4")
            el.set(qn("w:color"), cb.get("border_color", "#e0e0e0").lstrip("#"))
            el.set(qn("w:space"), "4")
            pBdr.append(el)
        pPr.append(pBdr)
        # Code text
        for i, line in enumerate(block["text"].split("\n")):
            if i > 0:
                para.add_run("\n")
            run = para.add_run(line)
            run.font.name = self.code_font["name"]
            run._element.rPr.rFonts.set(qn("w:eastAsia"), self.code_font["name"])
            run.font.size = Pt(self.code_font.get("size_pt", 10))
            run.font.color.rgb = hex_to_rgb(self.code_font.get("color", "#1a1a1a"))

    def _add_table(self, block: dict):
        rows = block["rows"]
        if not rows:
            return
        ncols = len(rows[0])
        table = self.doc.add_table(rows=len(rows), cols=ncols)
        table.style = "Table Grid"
        table.alignment = WD_TABLE_ALIGNMENT.CENTER
        tb = self.style["table"]
        for i, row in enumerate(rows):
            for j, cell_text in enumerate(row):
                cell = table.cell(i, j)
                cell.text = ""
                para = cell.paragraphs[0]
                run = para.add_run(cell_text)
                if i == 0:
                    # Header row
                    run.bold = True
                    run.font.size = Pt(10)
                    run.font.color.rgb = hex_to_rgb(tb.get("header_fg", "#ffffff"))
                    set_cell_shading(cell, tb.get("header_bg", "#2b579a"))
                else:
                    run.font.size = Pt(10)
                para.paragraph_format.space_before = Pt(tb.get("cell_padding_pt", 4))
                para.paragraph_format.space_after = Pt(tb.get("cell_padding_pt", 4))
                set_cell_border(cell, tb.get("border_color", "#999999"))

    def _add_list(self, block: dict):
        list_type = block["list_type"]
        for idx, item in enumerate(block["items"]):
            para = self.doc.add_paragraph()
            bullet = "•" if list_type == "ul" else f"{idx + 1}."
            para.add_run(f"{bullet}  ")
            runs = parse_inline_runs(item)
            for r in runs:
                add_run_with_style(para, r["text"],
                                   bold=r.get("bold", False),
                                   italic=r.get("italic", False),
                                   code=r.get("code", False),
                                   font_name=self.body_font["name"],
                                   font_size_pt=self.body_font.get("size_pt", 12),
                                   color=self.body_font.get("color", "#333333"))
            set_paragraph_spacing(para, 1.3, 3)

    def _add_blockquote(self, block: dict):
        para = self.doc.add_paragraph()
        pf = para.paragraph_format
        pf.left_indent = Cm(1.5)
        pf.line_spacing = 1.3
        runs = parse_inline_runs(block["text"])
        for r in runs:
            run = para.add_run(r["text"])
            run.italic = True
            run.font.name = self.body_font["name"]
            run._element.rPr.rFonts.set(qn("w:eastAsia"), self.body_font["name"])
            run.font.size = Pt(self.body_font.get("size_pt", 12) - 1)
            run.font.color.rgb = hex_to_rgb("#666666")

    def _add_hr(self):
        para = self.doc.add_paragraph()
        pf = para.paragraph_format
        pf.space_before = Pt(12)
        pf.space_after = Pt(12)
        pPr = para._element.get_or_add_pPr()
        pBdr = OxmlElement("w:pBdr")
        bottom = OxmlElement("w:bottom")
        bottom.set(qn("w:val"), "single")
        bottom.set(qn("w:sz"), "6")
        bottom.set(qn("w:color"), "cccccc")
        bottom.set(qn("w:space"), "1")
        pBdr.append(bottom)
        pPr.append(pBdr)


# ── Main ─────────────────────────────────────────────────────────────────

def convert_markdown_to_docx(md_path: str, output_path: str, style_config: dict = None):
    """Convert a Markdown file to .docx."""
    with open(md_path, "r", encoding="utf-8") as f:
        md_text = f.read()

    # If style_config is a file path, load it
    if isinstance(style_config, str):
        with open(style_config, "r", encoding="utf-8") as f:
            style_config = json.load(f)

    parser = MarkdownParser(md_text)
    blocks = parser.parse()

    builder = DocxBuilder(style_config)
    doc = builder.build(blocks)
    doc.save(output_path)
    return len(blocks)


def main():
    parser = argparse.ArgumentParser(description="Convert Markdown to .docx")
    parser.add_argument("input", help="Path to input Markdown file")
    parser.add_argument("-o", "--output", default=None, help="Path to output .docx file")
    parser.add_argument("-s", "--style", default=None, help="Path to style configuration JSON")
    args = parser.parse_args()

    input_path = Path(args.input)
    if not input_path.exists():
        print(f"ERROR: {input_path} not found", file=sys.stderr)
        sys.exit(1)

    output_path = args.output or str(input_path.with_suffix(".docx"))

    style_cfg = None
    if args.style:
        style_path = Path(args.style)
        if style_path.exists():
            with open(style_path, "r", encoding="utf-8") as f:
                style_cfg = json.load(f)
        else:
            print(f"WARNING: style config {args.style} not found, using defaults", file=sys.stderr)

    count = convert_markdown_to_docx(str(input_path), output_path, style_cfg)
    print(f"Converted {count} blocks from {input_path.name} -> {Path(output_path).name}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
