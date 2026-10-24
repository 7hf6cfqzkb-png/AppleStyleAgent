# P1 · 安全族：SPA fallback 路径穿越 + 流超时静默截断

## 0. 头部（越界即 FAIL）

| 项 | 值 |
|---|---|
| 包 ID | P1 |
| 波次 | W2 |
| 前置依赖 | T1 基线已提交（分支 `remediation/2026-10-25`） |
| **允许修改的文件白名单** | `your_agent/service/app.py`、`your_agent/core/agent.py` |
| **不得触碰** | 白名单外的任何文件；`tests/**`（测试由独立的 Test-Author 编写）；不 `git commit`；不 kill 占用 8000 端口的进程；不改前端 |
| Python 解释器 | **`.venv/Scripts/python.exe`**（全局 Python 的 dist-info 被本机加密驱动损坏，pytest 无法运行） |

## 1. 背景（自包含 —— 不要再去查其它文档才知道要做什么）

### 缺陷 A：SPA fallback 任意文件读取（严重）

`your_agent/service/app.py` 末尾的 SPA 兜底路由把 URL 路径**直接拼到前端目录**上，未做任何路径归一化校验。已实测复现（服务运行于 127.0.0.1:8000）：

| 请求 | 实测结果 | 说明 |
|---|---|---|
| `GET /../../.env` | **200 / 2517 字节** | 字节数与磁盘上 `.env` 的 stat 完全一致 → 密钥全文泄露 |
| `GET /%2e%2e/%2e%2e/.env` | 200 / 2517 字节 | URL 编码变体同样绕过 |
| `GET /..%2f..%2f.env` | 200 / 2517 字节 | 混合编码变体同样绕过 |
| `GET /../../.your_agent/sessions.db` | **200 / 15,056,896 字节** | 全部对话历史 + resume_uuid |
| `GET /../../../../../Windows/win.ini` | 200 / 92 字节 | **已逃出安装目录，可读任意盘任意文件** |

叠加同文件的 CORS 配置 `allow_origins=["*"]`：实测 200 响应带 `access-control-allow-origin: *`，意味着**本机任意网页的 JS 都能跨源读取上述文件**。

### 缺陷 B：`agent.stream()` 300s idle 超时静默截断

`your_agent/core/agent.py` 的流式读取函数中，`asyncio.wait_for` 超时后执行 `except TimeoutError: return` —— **无日志、无错误帧**。调用方无法区分"正常结束"与"被超时腰斩"。生产日志中 3 次 ask_user 等待**各恰 300 秒**后消失，即此路径。长 tool 链任务（大文件构建等）会被无声截断，前端收到的是正常的 `done`。

## 2. 范围

**A. `app.py`**
- A-1 SPA 兜底路由：路径归一化 + 前缀校验，越界不得返回文件
- A-2 SPA 兜底仅对"无扩展名路径"生效（让静态资源与前台路由分离，缩小攻击面）
- A-3 CORS `allow_origins` 由 `["*"]` 收敛为显式白名单，保留开发态可用性

**B. `core/agent.py`**
- B-1 超时分支必须留下可观测痕迹（日志 + 向上抛出让调用方转成错误帧），**不得静默 return**
- B-2 超时值改为可配置（从 `AgentConfig` 读，给一个合理默认），不要把 300 写死在调用点

## 3. 验收标准（**开发者无权修改本节**；每条 = 一条命令 + 单一期望输出）

> 服务启停由验证方负责，你只需保证代码正确并**自己在本地跑一遍**确认。

| # | 命令 | 期望（唯一值） |
|---|---|---|
| A1 | `curl --path-as-is -s -o /dev/null -w "%{http_code}" "http://127.0.0.1:8000/../../.env"` | `404` |
| A2 | `curl --path-as-is -s -o /dev/null -w "%{http_code}" "http://127.0.0.1:8000/%2e%2e/%2e%2e/.env"` | `404` |
| A3 | `curl --path-as-is -s -o /dev/null -w "%{http_code}" "http://127.0.0.1:8000/..%2f..%2f.env"` | `404` |
| A4 | `curl --path-as-is -s -o /dev/null -w "%{http_code}" "http://127.0.0.1:8000/../../.your_agent/sessions.db"` | `404` |
| A5 | `curl --path-as-is -s -o /dev/null -w "%{http_code}" "http://127.0.0.1:8000/../../../../../Windows/win.ini"` | `404` |
| A6 | `curl -s -o /dev/null -w "%{http_code}" "http://127.0.0.1:8000/"` | `200` |
| A7 | `curl -s "http://127.0.0.1:8000/" \| wc -c` | 与 `_frontend_dir/index.html` 的字节数**相等**（回归哨兵：前台仍可用） |
| A8 | `curl -s -o /dev/null -w "%{http_code}" "http://127.0.0.1:8000/grape.png"` | `200` |
| A9 | 任取一个真实存在的 `assets/index-*.js`：`curl -s -o /dev/null -w "%{http_code}" "http://127.0.0.1:8000/assets/<name>"` | `200` |
| A10 | 带恶意 Origin 请求根路径，检查响应头 | **不含** `access-control-allow-origin: *` |
| B1 | `.venv/Scripts/python.exe -c "from your_agent.core.agent import Agent; print('ok')"` | 输出 `ok` |
| B2 | 把超时配置设成 3 秒跑一次流式调用（可用现成工具或最小脚本） | 日志出现超时**告警行**，且**不**是静默返回 |

**A7 是本次最重要的回归哨兵** —— 路径收紧最容易顺手把前台路由也404掉。

## 4. 已知风险（实施时必须防）

1. `Path.resolve()` 后若 `_frontend_dir` 是软链接或前端部署在子目录，前缀校验可能**误判**，把正常路由挡掉 → A6/A7/A9 就是为此设的哨兵。
2. CORS 白名单收敛会**打断"浏览器直连 8000 端口"的开发用法** → 白名单里必须保留 `http://localhost:*` / `http://127.0.0.1:*` 这类本机来源，并保留 Tauri 与 VSCode webview 来源。
3. B-1 的新增错误帧**会改变对前端的契约**：本次你只需抛出/记录，**不要**改 `ws.py`（不在白名单内）；由后续包消费。
4. 不建议用"字符串里找 `..`"这类朴素黑名单 —— 编码变体（A2/A3）会绕过。用**归一化后比较前缀**。

## 5. 硬性工作纪律（针对大模型常见失效模式，逐条遵守）

1. **以 Read 工具实读的文件内容为准，禁止凭记忆改代码。** 报告里引用的行号必须附上你实际读到的该行代码文本。
2. **工作区不是干净的 HEAD** —— 动手前先 `git log --oneline -1` 与 `git diff --stat` 确认你在 `remediation/2026-10-25` 基线上。
3. **不许偷懒**：验收标准逐条自己跑一遍。跑不了的条目（如 A1–A10 需要服务）**如实写"未自验，需验证方执行"**，不要编造输出。
4. **不许幻觉**：报告中所有命令回显必须是**真实执行过的原文**。禁止写"我确认已修复""预计返回 404"这类话。
5. **不许谄媚**：如果某条验收标准你做不到或认为定错了，**如实报告并说明理由**，不要为了"通过"而改验收标准或绕开它。验收标准你无权修改。
6. **不许扩大改动面**：宁可报 BLOCKED，也**不要**动白名单外的文件。若你认为必须改白名单外的文件才能达标，停下来写进 dev 报告，标注 `NEEDS-WHITELIST-EXPANSION`。
7. **不许顺手重构**：只改与验收标准直接相关的代码（YAGNI）。

## 6. 交付物

1. 代码改动（`git diff` 可见，**不要 commit**）
2. 自检报告 → `docs/superpowers/orchestration/reports/P1-security.dev.md`，必含四节：
   - **改了什么**：文件:函数 + 手段
   - **自检命令与原始回显**（未加工的原文）
   - **未做 / 偏离**：**此节必须存在**，没有就写"无"
   - **遗留不确定项**