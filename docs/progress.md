# 工作进度文档

> 最后更新：2026-08-10 | 可新会话无缝继续

---

## 最新进度（2026-08-10）

### 多窗口 & 上下文持久化（已实施部分）

| 改动 | 文件 | 状态 |
|------|------|------|
| Agent 报错不销毁（402/400/500 只通知前端） | `ws.py` | ✅ |
| 同 session 多窗口排队串行 + 等待提示 | `ws.py` | ✅ |
| SDK `set_model()` 暴露（切换模型不重建 agent） | `agent.py` | ✅ |
| `build_options` 支持 `continue_conversation` + `resume` | `registry.py` | ✅ |
| 独立窗口端口复用（检测已有后端 → 只启动 Tauri） | `standalone_app.py` | ✅ |
| 前端断线自动重连 + 恢复会话 + toast | `InputArea.tsx` + `useWebSocket.ts` | ✅ |
| 设计文档 | `docs/multi-window-context-persistence.md` | ✅ |

### 待实施

- 标题跨窗口广播（`session_updated`）
- API key/base URL 切换时自动重建 agent
- 删除 chat 时清除磁盘上下文（`.claude/projects/`）
- Claude Code session UUID 映射（用于精确 `--resume`）

---

## 历史进度（2026-08-07）

### 1. 代码 Review 优化

| 改动 | 文件 | 状态 |
|------|------|------|
| SKILL.md 优化（458→360行，~24%缩减） | `.claude/skills/gitlab-mr-ai-review/SKILL.md` | ✅ |
| 检查清单外部化（3 个 reference 文件） | `.../references/{misra-c,tc3xx-hal,auto-coding-standards}.md` | ✅ |
| Chain-break 协议（追溯断裂时手工 grep 继续） | SKILL.md Phase 1 | ✅ |
| `trace_impact` MCP 工具（3 级追溯，rg/grep 回退） | `your_agent/tools/gitlab.py` | ✅ |
| MR description 不截断（移除限制） | `your_agent/tools/gitlab.py` | ✅ |

### 2. 上下文管理（三层透明防御）

| 改动 | 文件 | 状态 |
|------|------|------|
| auto-compact 启用（移除 `false` 覆盖） | `your_agent/tools/registry.py:267` | ✅ |
| 系统 prompt 上下文感知段 | `your_agent/tools/registry.py:build_system_prompt()` | ✅ |
| 水位 70% 日志 / 85% 前端通知 + 下轮注入 agent | `your_agent/service/ws.py` | ✅ |
| `[QUESTIONS]` 块从每轮移除（系统 prompt 已有） | `your_agent/service/ws.py` | ✅ |
| `.env` 配置 `deepseek-v4-pro` + 800K token | `C:\Users\user001\YourAgent\.env` | ✅ |

### 3. 工作空间

| 改动 | 文件 | 状态 |
|------|------|------|
| `/config` 返回 `project_root` | `schemas.py` + `models_router.py` | ✅ |
| 安装目录自动注册为 workspace | `configSlice.ts:initFromConfig` | ✅ |
| VSCode 发送 `workspaceRoot` 消息 | `extension.ts` + `extension.js` | ✅ |
| Frontend 接收并自动注册 VSCode workspace | `InputArea.tsx` | ✅ |
| 4 场景默认 workspace 优先级正确 | `NewChatButton.tsx` + `InputArea.tsx` | ✅ |
| Tauri 原生文件夹选择器 | `Cargo.toml` + `lib.rs` + `tauri.conf.json` + `Sidebar.tsx` | ✅ |

### 4. UI 修复

| 改动 | 文件 | 状态 |
|------|------|------|
| X 按钮隐藏预览（不删文件） | `SecondarySidebar.tsx` | ✅ |
| 会话切换时预览状态重置 | `SecondarySidebar.tsx` | ✅ |
| 紧凑模式缩略卡折叠为图标 | `SecondarySidebar.tsx` | ✅ |
| 预览窗口无反光（no-specular） | `SecondarySidebar.tsx` + `index.css` | ✅ |
| Sidebar 高度缩减（不重叠 QuickSettings） | `Sidebar.tsx` | ✅ |
| QuickSettings 响应式（宽/中/窄三态） | `QuickSettingsCard.tsx` | ✅ |
| Framer Motion width 从 undefined → 具体值修复 | `SecondarySidebar.tsx` + `QuickSettingsCard.tsx` | ✅ |
| 卡片拖拽视口边界限制 | `useCardControls.ts` | ✅ |
| `previewFiles` 刷新后从历史消息恢复 | `chatSlice.ts:openSession` | ✅ |
| `openSession` 失败 toast（用户友好提示） | `chatSlice.ts` | ✅ |

### 5. 构建与部署

| 改动 | 文件 | 状态 |
|------|------|------|
| exe 重命名 `your-agent` → `AgentGrap` | `your-agent.spec` + `build.py` | ✅ |
| vosk 可选依赖（构建容错） | `your-agent.spec` | ✅ |
| 个人文件清理（8 个 .memory/ 文件） | `.memory/` | ✅ |
| 空 `skills/` 目录删除 | `C:\Users\user001\YourAgent\skills\` | ✅ |
| VSCode `backendPath` 更新 | `C:\Users\user001\AppData\Roaming\Code\User\settings.json` | ✅ |
| Install.ps1 中 exe 名更新 | `install.ps1` | ✅ |
| 部署到 `C:\Users\user001\YourAgent\` | AgentGrap.exe + _internal | ✅ |

---

## 二、部署位置

| 组件 | 路径 |
|------|------|
| Python 后端 exe | `C:\Users\user001\YourAgent\AgentGrap.exe` |
| 依赖 + skills + 前端 | `C:\Users\user001\YourAgent\_internal\` |
| Skill 文件 | `C:\Users\user001\YourAgent\.claude\skills\` |
| 会话数据库 | `C:\Users\user001\YourAgent\.your_agent\sessions.db` |
| 环境配置 | `C:\Users\user001\YourAgent\.env` |
| Tauri 桌面窗口 | `C:\Users\user001\YourAgent\_internal\tauri\your-agent-desktop.exe` |
| VSCode 扩展 | `~/.vscode/extensions/your-agent.your-agent-0.3.1/` |

---

## 三、关键文件索引

### 后端 Python
| 文件 | 作用 |
|------|------|
| `your_agent/tools/gitlab.py` | GitLab MCP 工具 + trace_impact |
| `your_agent/tools/registry.py` | 系统 prompt + auto-compact + 模型选择 |
| `your_agent/service/ws.py` | WebSocket 主循环 + 水位告警 |
| `your_agent/service/schemas.py` | API 数据模型 |
| `your_agent/service/models_router.py` | REST 路由 |
| `your_agent/memory/store.py` | 记忆读写 |
| `your_agent/core/config.py` | Agent 配置（env 前缀 `AGENT_`） |

### 前端 React
| 文件 | 作用 |
|------|------|
| `desktop/src/App.tsx` | 应用壳 + 布局 |
| `desktop/src/components/SecondarySidebar.tsx` | 文件预览侧边栏 |
| `desktop/src/components/Sidebar.tsx` | 主侧边栏 + WorkspaceDialog |
| `desktop/src/components/QuickSettingsCard.tsx` | 快捷设置卡片 |
| `desktop/src/components/InputArea.tsx` | 输入区 + workspace 处理 |
| `desktop/src/components/NewChatButton.tsx` | 新建会话按钮 |
| `desktop/src/store/chatSlice.ts` | 聊天状态管理 |
| `desktop/src/store/configSlice.ts` | 配置状态管理 |
| `desktop/src/hooks/useCardControls.ts` | 卡片拖拽/缩放 |
| `desktop/src/index.css` | 全局样式 |

### Skill 文件
| 文件 | 作用 |
|------|------|
| `.claude/skills/gitlab-mr-ai-review/SKILL.md` | Review 主 skill（已优化） |
| `.claude/skills/gitlab-mr-ai-review/references/*.md` | MISRA / TC3xx / 注释规范参考 |
| `.claude/skills/gitlab-mr-ai-review/assets/bsw_review_checklist.md` | BSW 检查清单 |

### VSCode 扩展
| 文件 | 作用 |
|------|------|
| `vscode-extension/src/extension.ts` | 扩展源码 |
| `vscode-extension/out/extension.js` | 编译输出（实际运行） |
| `vscode-extension/installer/install.ps1` | 安装脚本 |

---

## 四、重建命令

```bash
# 前端
cd desktop && npm run build

# Tauri 桌面窗口
cd desktop && npx tauri build

# Python exe（包含前端 + Tauri）
python build.py --clean

# 部署
taskkill //F //IM AgentGrap.exe
cp dist/AgentGrap/AgentGrap.exe C:/Users/user001/YourAgent/
cp -r dist/AgentGrap/_internal/ C:/Users/user001/YourAgent/
```

---

## 五、待处理

1. 验证 token 耗尽后恢复流程（需要实际触发）
2. 测试 Tauri 文件夹选择器实际效果
3. 全量 review 测试（验证 trace_impact + SKILL.md 优化无遗漏）
