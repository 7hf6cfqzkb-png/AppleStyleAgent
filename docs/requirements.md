# Agent Grap 需求文档

> 最后更新：2026-08-07

---

## 1. 代码 Review（GitLab MR AI Review）

### 1.1 核心需求
- 对 GitLab MR 进行全量、全方面代码审查
- 审查范围：diff 内容 + 3 级引用追溯
- 输出 `ai_findings.json`，不做推送决策

### 1.2 3 级影响追溯
- diff 中变更的标识符 → 第 1 级：直接引用 → 第 2 级：引用之引用 → 第 3 级：三级引用
- 示例：`var` 变更 → `var_ref1` 引用 var → `func1` 引用 var_ref1 → `func2` 引用 func1 → 审查全部四个
- 工具：`trace_impact` MCP 工具（gitlab.py），支持 rg/grep 回退
- 链断裂时：输出诊断信息 + 指示 agent 手工 grep 继续追溯

### 1.3 Review Skill 要求
- 使用 `gitlab-mr-ai-review` skill
- 所有强制规则（Iron Law、根因追溯、body 格式）必须保留
- 检查清单可外部化到 reference 文件，但引用必须是 MANDATORY
- 不因 skill 优化降低审查覆盖面

### 1.4 上下文管理
- 不因 review 场景限制 agent 能力
- 三层透明防御：auto-compact 启用 + 系统 prompt 感知 + 水位告警注入对话
- 不做 MR description 截断、memory index 截断——数据全量可见

---

## 2. 工作空间（Workspace）

### 2.1 目的
存储会话过程文件（agent 输出、review 中间产物等）

### 2.2 优先级规则

| 场景 | 条件 | 默认 workspace |
|------|------|---------------|
| 独立窗口 | 有自定义 workspace | 安装目录 |
| 独立窗口 | 无自定义 workspace | 安装目录 |
| VSCode 插件 | 有自定义 workspace | 安装目录 |
| VSCode 插件 | 无自定义 workspace | **VSCode 工作区根目录** |

- 会话在 workspace 内创建 → 使用该 workspace
- 安装目录 workspace 自动注册（从 `/config` 接口获取 `project_root`）
- VSCode 工作区根目录通过 `postMessage({type:'workspaceRoot'})` 自动注册

### 2.3 两种方式
- **独立客户端**：New Workspace → 填/选路径 → 确认。Tauri 用原生文件夹选择器，浏览器手动输入
- **VSCode 插件**：当前目录即为工作空间（自动注册），也可手动新建

---

## 3. UI 交互

### 3.1 文件预览（SecondarySidebar）
- X 按钮：隐藏预览（折叠为 pill），不删除文件
- 切换会话：预览隐藏，切回来恢复
- 窗口缩小时：缩略卡片折叠为图标（类 Sidebar 紧凑模式）
- 预览窗口无反光斑点（禁用 specular glare）

### 3.2 卡片布局
- Sidebar 高度不超过 QuickSettings，不重叠
- QuickSettings 随窗口大小响应（宽屏完整卡片 / 中等紧凑图标 / 窄屏隐藏）
- 卡片拖拽不超出视口边界
- 断点切换时组件正常恢复（不用 key hack）

### 3.3 工作空间选择
- Tauri 独立客户端：原生文件夹对话框获取绝对路径
- 浏览器：webkitdirectory + 手动输入

---

## 4. 错误处理

### 4.1 Token 耗尽后恢复
- 前端显示用户友好提示（非技术术语）
- 消息持久化到 sessions.db，不丢失

### 4.2 上下文超限
- auto-compact 自动压缩（已启用）
- 水位 70% 日志告警，85% 前端通知 + 下轮注入 agent
- .env 配置大上下文模型 + token 上限

---

## 5. 安装包要求

### 5.1 产品命名
- exe 名称：`AgentGrap.exe`
- 产品名：Agent Grap

### 5.2 个人信息清理
- `.memory/` 仅保留 `MEMORY.md` 和通用项目记忆
- 移除个人文件：`tesla-yoke.md`、`user-profile.md`、`user-ui-preferences.md` 等

### 5.3 目录结构
- `.claude/skills/` — skill 文件（唯一 skill 目录）
- `.your_agent/` — sessions.db（不能删）
- `.env` — 模型及 token 配置
