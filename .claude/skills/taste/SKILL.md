---
name: taste
description: 根据文案/品牌内容自动生成网页设计规范——配色方案、字体搭配、动画效果、交互模式。当用户说"设计风格"、"配色方案"、"taste"、"根据这段文案设计"、"生成设计规范"、"给我一个配色"、"推荐字体"、"设计网页风格"时使用。
---

# Taste —— 内容驱动的网页风格生成器

分析用户提供的文案/内容，自动输出完整的网页设计规范。

## 流程

### Step 1: 确认输入

向用户索取（如未提供）：
- 文案内容（必填）
- 品牌/产品名称（可选，影响字体选择）
- 目标用户画像（可选，影响交互复杂度）
- 参考风格偏好（可选："像 Apple 官网"、"像 Notion"、"暗黑风格" 等）

### Step 2: 内容分析

从四个维度分析输入的文案：

| 维度 | 分析要点 |
|------|---------|
| **情绪基调** | 严肃 ↔ 活泼、理性 ↔ 感性、高端 ↔ 亲民、科技 ↔ 人文 |
| **行业属性** | SaaS / 电商 / 金融 / 教育 / 医疗 / 游戏 / 内容 / 品牌 |
| **目标用户** | 开发者、设计师、企业高管、普通消费者、Z世代 |
| **品牌人格** | 专业权威、创新颠覆、温暖陪伴、简约极致、奢华精致 |

### Step 3: 输出设计规范

#### 3.1 配色方案 (Color System)

必须输出以下色板（含 hex 值和用途说明）：

```
主色 (Primary)      —— 品牌核心色，用于按钮、链接、重点元素
辅色 (Secondary)    —— 次要强调，用于标签、图标、二级按钮
强调色 (Accent)     —— 警示/促销，用于 CTA、badge、限时标签
中性色 (Neutral)    —— 5-7 阶灰色体系，用于文字层级和背景
语义色 (Semantic)   —— Success / Warning / Error / Info
```

输出格式：
- CSS 变量（`:root { --color-primary: #xxx; }`）
- Tailwind `extend.colors` 配置
- 对比度说明（WCAG AA/AAA 达标情况）

#### 3.2 字体搭配 (Typography)

从 Google Fonts 中选择（优先支持中文的字体）：

```
标题字体 (Heading)   —— 字族名 + Google Fonts 导入链接
正文字体 (Body)      —— 字族名 + Google Fonts 导入链接
代码/数字字体 (Mono) —— 可选，数据场景需要
```

输出包含：
- 字体层级表（H1-H6, Body, Caption 的字号/字重/行高/字距）
- CSS `@import` 或 `<link>` 引入代码
- Tailwind `extend.fontFamily` + `extend.fontSize` 配置

常用中文友好字体推荐池：
- **思源黑体系列**: Noto Sans SC, Noto Serif SC
- **现代几何**: Poppins, DM Sans, Space Grotesk
- **优雅人文**: Lora, Playfair Display, Cormorant
- **等宽代码**: JetBrains Mono, Fira Code, IBM Plex Mono
- **品牌个性**: DM Serif Display, Cabinet Grotesk, Satoshi

#### 3.3 间距与形状 (Spacing & Shape)

```
间距体系 — 基于 4px/8px 网格的基础间距表
圆角系统 — None(0) / Sm(4px) / Md(8px) / Lg(12px) / Xl(16px) / Full(9999px)
阴影层级 — 基于风格匹配的 elevation 体系 (扁平 / 新拟物 / 毛玻璃)
```

#### 3.4 动画方案 (Animation)

根据情绪基调匹配动画曲线：

| 风格类型 | 缓动函数 | 持续时间 | 特征 |
|---------|---------|---------|------|
| **专业/企业** | `cubic-bezier(0.4, 0, 0.2, 1)` | 150-250ms | 克制、微妙、功能导向 |
| **活泼/创意** | `cubic-bezier(0.34, 1.56, 0.64, 1)` | 300-500ms | 弹性、趣味、品牌表达 |
| **高端/奢侈** | `cubic-bezier(0.22, 0.61, 0.36, 1)` | 400-800ms | 优雅、缓慢、品质感 |
| **科技/未来** | `cubic-bezier(0.05, 0.7, 0.1, 1)` | 200-400ms | 精准、锐利、高效率 |

输出至少包含：
1. **页面入场动画** (fade-in, slide-up, scale-in)
2. **滚动触发动画** (Intersection Observer + CSS class toggle)
3. **悬停微交互** (hover scale, shadow lift, color shift)
4. **加载状态动画** (skeleton, spinner, progress bar)
5. **路由/页面过渡** (fade, slide, shared-element — 给出概念)
6. **CSS keyframes 完整代码**（可直接复制使用）

#### 3.5 交互模式 (Interaction)

输出具体的交互行为规范和代码片段：

1. **按钮状态机**: Default → Hover → Active → Focus → Loading → Disabled
2. **输入框交互**: idle → focus → filled → error → disabled
3. **卡片悬浮**: 建议的 hover 效果（抬起阴影 / 边框发光 / 图片缩放）
4. **导航交互**: 当前页高亮、下拉展开动画、移动端菜单
5. **滚动行为**: smooth scroll、scroll-snap、sticky header 变化
6. **暗色模式**: 自动适配方案（prefers-color-scheme）或手动切换

### Step 4: 输出模板

最终输出以下结构化代码块：

```
1. 🎨 配色 CSS 变量      ← 可直接粘贴到 :root {}
2. 🔤 字体引入 + 层级    ← @import + 字号体系
3. 📐 间距圆角阴影 CSS   ← spacing / radius / shadow 变量
4. 🎬 动画 keyframes     ← 6 组完整 keyframes 代码
5. 🖱️ 交互样式片段       ← 按钮/输入框/卡片 hover 等
6. ⚙️ Tailwind 配置      ← 完整 tailwind.config extend
```

---

## 风格速查表（快速匹配）

当用户只给关键词时，直接匹配：

| 关键词 | 配色方向 | 字体方向 | 动画风格 |
|-------|---------|---------|---------|
| SaaS/工具 | 蓝+白, 冷灰 | Inter/Roboto | 克制 200ms |
| 电商/促销 | 橙/红+白, 暖色 | Noto Sans SC | 弹性 400ms |
| 金融/安全 | 深蓝+金, 稳重灰 | IBM Plex Sans | 精准 250ms |
| 教育/知识 | 绿/蓝+米白 | Noto Serif SC | 优雅 400ms |
| 游戏/娱乐 | 紫/霓虹+深黑 | Space Grotesk | 夸张 500ms |
| 医疗/健康 | 青/蓝绿+纯白 | DM Sans | 柔和 300ms |
| 品牌/内容 | 暖米+衬线黑 | Playfair Display | 优雅 600ms |
| 暗黑模式 | 深灰+紫/青点缀 | Inter/Manrope | 锐利 200ms |
| 极简/Apple风 | 白+大量留白, 灰字 | SF Pro/Poppins | 微妙 150ms |
| 新潮/Z世代 | 撞色+渐变 | Cabinet Grotesk | 弹性 400ms |

---

## 质量要求

1. 所有颜色必须给出 hex 值，不要只给描述
2. 字体必须来自 Google Fonts（含引入链接）
3. 动画必须给出完整的 `@keyframes` 代码
4. 交互行为必须给出具体的 CSS 选择器 + 属性变化
5. 每个推荐都要解释 **为什么匹配这段文案**
6. 输出代码要可直接复制使用，不需要用户再查文档
