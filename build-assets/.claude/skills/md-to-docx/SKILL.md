---
name: md-to-docx
description: 将 Markdown 文件转换为 Word (.docx) 文件。支持使用 PDF/PNG/JPG 图片作为样式模板，自动提取配色、字体、间距等视觉风格应用到生成的文档中。
---

# Markdown to DOCX Converter

## Overview

通用 Markdown → Word (.docx) 转换工具。支持两种模式：
1. **直接转换**：使用预设的干净样式生成 docx
2. **模板匹配**：提供 PDF/PNG/JPG 作为样式参考，自动提取视觉风格（字体、配色、间距）并应用

## Usage

### 直接转换

```
/md-to-docx 使用说明书.md
```

→ 生成 `使用说明书.docx`，使用默认中文字体（正文宋体、标题黑体）。

### 模板匹配转换

```
/md-to-docx 使用说明书.md --template 公司模板.pdf
/md-to-docx 报告.md --template 参考样式.png
/md-to-docx 文档.md --template 设计稿.jpg
```

→ Claude 先分析模板文件的视觉风格，提取样式参数，再生成匹配风格的 docx。

### 命令行直接使用（跳过 AI 分析）

```bash
python ~/.claude/skills/md-to-docx/scripts/md_to_docx.py input.md
python ~/.claude/skills/md-to-docx/scripts/md_to_docx.py input.md -o output.docx
python ~/.claude/skills/md-to-docx/scripts/md_to_docx.py input.md -s style_config.json
```

## Template Analysis Workflow

当用户提供 `--template` 参数时，执行以下流程：

### Step 1: 读取模板

- **PDF**：使用 `Read` 工具读取 PDF 首页作为图像
- **PNG/JPG**：使用 `Read` 工具读取图像

### Step 2: 分析视觉风格

从模板中提取以下样式参数：

| 参数 | 说明 | 示例值 |
|------|------|--------|
| `fonts.heading` | 标题字体（从中文标题推断） | `"SimHei"`（黑体） |
| `fonts.body` | 正文字体 | `"SimSun"`（宋体） |
| `fonts.code` | 代码字体 | `"Consolas"` |
| `headings.h1.size_pt` | 一级标题字号 | `22` |
| `headings.h2.size_pt` | 二级标题字号 | `18` |
| `body_font.size_pt` | 正文字号 | `12` |
| `page.size` | 纸张大小 | `"A4"` |
| `page.margin_*_cm` | 页边距（上下左右 cm） | `2.54` |
| 配色方案 | 标题色、正文色、表头色、边框色 | 十六进制颜色值 |

### Step 3: 生成样式配置 JSON

将分析结果写入 `style_config.json`。

### Step 4: 执行转换

运行 `md_to_docx.py` 并传入样式配置。

## Style Configuration Format

完整样式配置 JSON 格式（所有字段可选，未指定则使用默认值）：

```json
{
  "page": {
    "size": "A4",
    "margin_top_cm": 2.54,
    "margin_bottom_cm": 2.54,
    "margin_left_cm": 3.18,
    "margin_right_cm": 3.18
  },
  "fonts": {
    "heading": {"name": "SimHei", "color": "#1a1a1a"},
    "body": {"name": "SimSun", "color": "#333333", "size_pt": 12},
    "code": {"name": "Consolas", "color": "#1a1a1a", "size_pt": 10}
  },
  "headings": {
    "h1": {"size_pt": 22, "bold": true, "space_before_pt": 24, "space_after_pt": 12},
    "h2": {"size_pt": 18, "bold": true, "space_before_pt": 20, "space_after_pt": 10},
    "h3": {"size_pt": 15, "bold": true, "space_before_pt": 16, "space_after_pt": 8},
    "h4": {"size_pt": 13, "bold": true, "space_before_pt": 14, "space_after_pt": 6},
    "h5": {"size_pt": 12, "bold": true, "space_before_pt": 12, "space_after_pt": 4},
    "h6": {"size_pt": 12, "bold": false, "space_before_pt": 12, "space_after_pt": 4}
  },
  "body": {
    "line_spacing": 1.5,
    "space_after_pt": 6
  },
  "table": {
    "header_bg": "#2b579a",
    "header_fg": "#ffffff",
    "border_color": "#999999",
    "cell_padding_pt": 4
  },
  "code_block": {
    "bg": "#f5f5f5",
    "border_color": "#e0e0e0"
  }
}
```

## Supported Markdown Features

| 元素 | 语法 | 支持 |
|------|------|------|
| 标题 | `# H1` ~ `###### H6` | 支持 |
| 粗体 | `**text**` | 支持 |
| 斜体 | `*text*` | 支持 |
| 行内代码 | `` `code` `` | 支持 |
| 删除线 | `~~text~~` | 支持 |
| 链接 | `[text](url)` | 支持（保留文字） |
| 代码块 | ` ```lang ... ``` ` | 支持（带背景底色+边框） |
| 无序列表 | `- item` / `* item` | 支持 |
| 有序列表 | `1. item` | 支持 |
| 表格 | `\| col \| col \|` | 支持（含表头着色） |
| 引用 | `> quote` | 支持 |
| 水平线 | `---` / `***` | 支持 |

## Dependencies

- **Python 3.9+**
- **python-docx** (`pip install python-docx`)
- **Pillow** (`pip install Pillow`) — 仅模板分析时需要

标准库依赖：`json`, `re`, `argparse`, `pathlib`

## Script Reference

```
~/.claude/skills/md-to-docx/scripts/md_to_docx.py
```

输入输出约定：
- 输入：Markdown 文件路径（UTF-8 编码）
- 输出：`.docx` 文件（默认同名，`-o` 可指定）
- 样式：默认内置中文样式（宋体+黑体），`-s` 可指定自定义 JSON 配置
