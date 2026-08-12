# 文件预览侧栏 & 缩放功能 — 需求与实现总结

## 一、Ctrl + 滚轮缩放

全部窗口支持 `Ctrl + 鼠标滚轮` 缩放：
- **上滑**（deltaY < 0）：放大（最大 2.0x）
- **下滑**（deltaY > 0）：缩小（最小 0.5x）

实现：[App.tsx](desktop/src/App.tsx) 监听 `wheel`（`passive: false` 以支持 `preventDefault`），检测 `ctrlKey`，调整 `zoom` state，根 div 应用 `style={{ zoom }}`。

---

## 二、文件预览侧栏 — 五态设计

所有状态由 [SecondarySidebar.tsx](desktop/src/components/SecondarySidebar.tsx) 管理。

### 态1：空态
- 无文件时不渲染任何 DOM，右侧干净无角标。
- 判断条件：`files.length === 0` → `return null`

### 态2：缩略态（文件卡片）
- 有文件生成时，右侧**自动**出现竖向卡片（无角标/无手动触发）
- 定位：`self-center` 水平居中，右侧距 `mr-[clamp(24px,3vw,36px)]`，与左侧 Sidebar 对称
- 宽度：`clamp(160px, 18vw, 240px)`
- 高度：`clamp(300px, 55vh, 560px)`
- `glass-card` 风格，header 显示 "Files" + 计数 + **Minimize**（缩略） + **Clear**（清空当前会话文件）
- 文件列表：扩展名标签 + 文件名，当前聚焦文件 `scale(1)` 高亮

### 态3：浏览态（iOS 多任务滚动切换）
- 鼠标滚轮在卡片上滑动 → 层叠切换文件：
  - 上滚：切换到上一个文件（`activeIdx - 1`）
  - 下滚：切换到下一个文件（`activeIdx + 1`）
  - 活跃文件 `scale(1)` + `opacity(1)`
  - 非活跃文件 `scale(0.94)` + `opacity(0.6)`
- **单击文件卡片** → 直接进入态4（展开预览），无需双击或点展开图标

### 态4：展开态（全屏预览）
- 单击文件卡片 → spring 扩展至全屏（上下 `clamp(8px,1vh,16px)`，左右 `clamp(8px,1vw,16px)`）
- **同时收缩左侧面板**：
  - BrandCard 隐藏
  - Sidebar 隐藏
  - QuickSettings 隐藏
  - ChatView 保持可见（但被预览区覆盖大部分）
- 顶部工具栏：收起按钮 + 文件名 + 左右切换箭头 + 计数 + X（清空）
- 预览区：`iframe` 渲染 HTML，纯文本渲染 md/txt/json/py 等
- 不支持预览的文件类型显示占位提示
- 收起按钮 → 返回态2/态3

### 态5：缩略态（最小化图标）
- 点击 Minimize → 文件卡片消失，右侧边缘出现蓝色 `Files` 图标 + 数字 badge
- 定位：`absolute top-[clamp(80px,15vh,160px)] right-2`
- 点击图标 → 恢复态2（文件卡片）
- 新文件到达时自动恢复态2

---

## 三、文件检测与存储

### 检测规则
- [InputArea.tsx](desktop/src/components/InputArea.tsx) `handleIncomingMessage`：
- 消息类型 `tool_call` + `tool === 'Write'` → 提取 `input.file_path`
- **不限文件类型**（原版只限 `.html`）：任何 Write 工具输出的文件都被收录

### 存储结构
- [chatSlice.ts](desktop/src/store/chatSlice.ts) `previewFiles: { path, name, sessionId }[]`
- 每条记录带 `sessionId`，实现**按会话隔离**：
  - 切换会话 A → B：B 的 previewFiles 显示，A 的隐藏
  - 切回会话 A：A 的 previewFiles 重新显示
- `addPreviewFile`：去重（同 path + 同 sessionId 不重复添加）
- `clearPreviewFiles`：只清空当前会话的文件（`filter(f => f.sessionId !== activeSessionId)`）

### 后端预览端点
- [models_router.py](your_agent/service/models_router.py) `GET /preview?path=`
- HTML 文件 → `HTMLResponse`
- 文本文件（md/txt/json/xml/svg/csv/log/py/js/ts/css/java/c/cpp/h）→ `PlainTextResponse`
- 其他格式 → 403

---

## 四、文件全覆盖链路

```
agent Write .html/.md/.txt
  → ws.py format_sdk_message → type='tool_call', tool='Write', input.file_path
  → InputArea handleIncomingMessage → addPreviewFile({path, name, sessionId})
  → chatSlice.previewFiles (per session)
  → SecondarySidebar (filtered by activeSessionId)
  → 态2/3/4/5 展示
```

切换到另一个 session → previewFiles 过滤 → 该 session 的文件不显示
切回原 session → previewFiles 重新出现 → 文件卡片恢复

---

## 五、交互快捷键

| 操作 | 效果 |
|------|------|
| Ctrl + 鼠标滚轮上滑 | 放大窗口（最大 2x） |
| Ctrl + 鼠标滚轮下滑 | 缩小窗口（最小 0.5x） |
| 单击文件卡片 | 展开全屏预览 |
| 滚轮在文件卡片上 | iOS 式层叠切换文件 |
| Minimize 按钮 | 缩略为边缘图标 |
| 点击边缘图标 | 恢复文件卡片 |
| Clear 按钮 | 清空当前会话所有文件 |
