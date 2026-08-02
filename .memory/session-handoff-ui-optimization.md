# 会话衔接文档 — UI 优化专项

## 会话概况

本次对话完成了 Your Agent 桌面客户端的 UI 全面重构，核心目标是将界面升级为 iOS 26 风格的玻璃拟态（glass-morphism）设计，并构建了可发布的桌面客户端。

## 已完成的工作

### 视觉系统
- [x] 玻璃拟态卡片体系（`.glass-card`、`.glass-item`、`.glass-panel`、`.glass-input`、`.glass-bubble`）
- [x] 40+ CSS 变量的主题系统（`:root` 浅色 / `.dark` 深色）
- [x] 3D 透视倾斜（`perspective(1200px)` + 鼠标驱动的 `rotateX/rotateY`）
- [x] 统一光源方向的菲涅尔边缘辉光（偏移至左上角 `38% 32%`）
- [x] 对角线环境光反射（`linear-gradient 140deg`）
- [x] 光标跟随镜面光斑（35px circle，hover 时显示，静止时隐藏）
- [x] 暗黑模式切换（`darkMode: 'class'`，localStorage 持久化，无闪烁加载）
- [x] 背景压暗以衬托白色玻璃光效

### 交互系统
- [x] `useCardControls` hook — 合并拖拽移动 + 边缘拉伸
- [x] 四边边缘检测拉伸（7px 阈值），替代 CSS resize 角标
- [x] `useGlassShine` hook — 3D tilt + 光标光斑
- [x] 布局自动持久化（localStorage，4 张卡片各有 storageKey）
- [x] 一键 Reset Layout（`CustomEvent('reset-layout')`）
- [x] 4 张浮动玻璃卡片：BrandCard、Sidebar、Messages、InputArea

### 组件变更
- [x] `BrandCard.tsx` — 独立品牌卡片，支持 `logoSrc` 自定义图片，可拖拽
- [x] `Sidebar.tsx` — 浮动玻璃卡片，边缘拉伸，移除内部 "Your Agent" 标题
- [x] `ChatView.tsx` — 消息区改为浮动玻璃卡片
- [x] `InputArea.tsx` — 浮动玻璃卡片，边缘拉伸
- [x] `SidebarFooter.tsx` — Dark Mode 切换 + Reset Layout + Settings 三个按钮
- [x] `NewChatButton.tsx` — "New Chat" → "Create New Chat"

### 发布
- [x] `release/ui-v1.0` → `main` 全覆盖合并
- [x] Tauri 桌面客户端构建成功（exe + NSIS + MSI）

## 关键文件索引

| 文件 | 作用 |
|---|---|
| `desktop/src/index.css` | 主题变量 + 所有玻璃 CSS 类 |
| `desktop/src/hooks/useCardControls.ts` | 拖拽 + 边缘拉伸 + 持久化 + 重置 |
| `desktop/src/hooks/useGlassShine.ts` | 3D tilt + 光标光斑 |
| `desktop/src/store/configSlice.ts` | 配置状态（含 theme） |
| `desktop/src/types.ts` | AppSettings 类型定义 |
| `desktop/index.html` | 内联脚本预加载主题 |
| `desktop/tailwind.config.ts` | `darkMode: 'class'` |
| `desktop/src-tauri/` | Tauri Rust 后端 |

## 技术要点

1. **边缘拉伸实现**：`useCardControls` 检测鼠标距边缘 <7px，mousedown 时记录初始尺寸，mousemove 时更新 width/height。左/上边缘拉伸时同步调整 translate 偏移以保持对边固定。

2. **暗黑模式**：`<html>` 元素 toggle `dark` class，所有玻璃效果通过 CSS 变量切换。`index.html` 内联脚本在页面渲染前读取 localStorage 设置 class，消除白闪。

3. **布局持久化**：mouseup 时将 `{x, y, w, h}` 存入 `localStorage`（key: `layout:<storageKey>`），mount 时读取恢复。Reset 通过 `window.dispatchEvent(new CustomEvent('reset-layout'))` 触发所有卡片复位。

4. **Tauri 构建**：必须使用 64-bit MinGW-w64（当前用 16.1.0），TDM-GCC-32（2012）不可用，MSVC 有 vswhom-sys 兼容问题。

## 用户的设计敏感点

- 光源必须统一（"所有卡片被同一扇窗户照亮"）
- 静止状态不显示镜面高光（"突兀"）
- 边缘拉伸不用 CSS 角标（"影响美观"）
- 背景要够暗才能看见光效
- 按钮文案要完整，间距要分明
- 品牌元素独立成卡片
- 先看效果再迭代
