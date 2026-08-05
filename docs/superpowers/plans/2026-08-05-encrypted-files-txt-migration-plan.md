# 加密文件 TXT 迁移工具 — 实现计划

**依据设计**：`docs/superpowers/specs/2026-08-05-encrypted-files-txt-migration-design.md`（已批准，commit f65e447）
**日期**：2026-08-05

---

## 现状盘点

已有：
- 项目根目录的构建链路脚本（`build.py`、`package_green.py`、`build_tauri.bat`）——本计划不改动
- `scripts/` 目录——工具脚本惯例位置，但本次 3 个脚本按设计放**项目根目录**（与 `build.py` 同级，便于发现）

待做（本计划核心）：
- `export_encrypted_to_txt.py` —— 本机导出脚本
- `restore_txt.ps1` —— 目标机还原脚本（带 SHA256 校验）
- `restore_txt.bat` —— 目标机兜底还原脚本（无校验）
- `_migration_manifest.txt` —— 导出时自动生成的清单

---

## 任务分解（按依赖顺序）

### T1. 导出脚本 `export_encrypted_to_txt.py`
- 常量：`TARGET_EXTS = {'.py', '.c', '.h', '.mdl'}`（匹配时大小写不敏感）；`EXCLUDE_DIRS = {'.venv', 'node_modules', 'dist', 'build', 'target', '__pycache__', '.git'}`
- 从脚本自身所在目录 `os.walk` 递归，剪掉排除目录；命中的文件 `shutil.copyfile` 二进制复制为旁边的 `<原名>.txt`
- 每个文件复制后立即重读源与 txt 分别算 SHA256 比对；不一致计入失败列表
- 清单 `_migration_manifest.txt`：头部两行 `#` 注释（生成时间、`socket.gethostname()`），正文每行 `相对路径\t字节数\tsha256`，路径统一正斜杠
- 结束按扩展名打印统计；有失败 → 打印清单并非零退出；全成功 → 退出码 0
- **验证**：真实项目运行一次，期望输出 212 个（py 208 / c 1 / h 1 / mdl 2）、清单 212 行、退出码 0；抽查 1 个 txt 与源用 `Get-FileHash` 比对一致；确认空文件 `your_agent/__init__.py` 的 txt 也是 0 字节且清单记录了空文件 SHA256

### T2. 还原脚本 `restore_txt.ps1`
- `param([string]$ProjectDir = $PSScriptRoot)`
- 读清单：跳过 `#` 行，按制表符拆分为 路径/大小/哈希
- 逐行：文件不存在 → 计 missing；大小不符或 `Get-FileHash -Algorithm SHA256` 不符 → 计 fail 并跳过；通过 → `Move-Item -LiteralPath ... -Force` 覆盖还原，计 success
- 清单不存在时警告并退化：`Get-ChildItem -Path $ProjectDir -Recurse -File -Include *.py.txt,*.c.txt,*.h.txt,*.mdl.txt` 直接 Move
- 结尾打印 success/fail/missing 计数，`Read-Host` 暂停
- **验证**：T4 临时目录演练

### T3. 兜底还原脚本 `restore_txt.bat`
- `@echo off` + `setlocal`；核心：`for /r %%f in (*.py.txt *.c.txt *.h.txt *.mdl.txt) do move /y "%%f" "%%~dpnf"`，计数累加
- 结尾 echo 计数 + `pause`
- **验证**：T4 临时目录演练

### T4. 临时目录端到端演练（不动真实项目树）
- 在系统临时目录搭假项目：两级子目录、空 `__init__.py`、随机字节的伪 `model.mdl`（>1MB）、文件名含空格的 `.py`、一个无关的 `readme.md`
- 把 T1 脚本拷进假项目运行 → 核对 txt 数量与清单
- 跑 T2 ps1 → 断言：所有原文件内容哈希与最初一致、txt 全部消失、`readme.md` 未被动
- 重新导出一份，篡改其中一个 txt 的几个字节，跑 ps1 → 断言该文件被拦截报 fail、其余正常还原
- 重新导出一份，跑 T3 bat → 断言还原正确
- 演练完删除临时目录
- **验证**：以上断言全部通过

### T5. 真实导出 + 提交 + 使用说明
- 真实项目运行导出脚本（T1 验证时已生成，此处确认仍在并核对数量）
- git 提交 3 个脚本 + 清单（**txt 副本本身不提交**：30MB 传输载荷不入仓库历史，保持未跟踪状态）
- 向用户交付操作步骤：拷贝整个项目文件夹 → 目标机运行 ps1（或 bat）→ 抽查 → 修改 `build_tauri.bat` 硬编码路径 → 正常编译

---

## 里程碑

- **M1**（T1）：导出脚本在真实项目产出 212 个 txt 且自校验通过
- **M2**（T2–T4）：两个还原脚本通过临时目录演练，含篡改拦截测试
- **M3**（T5）：脚本提交，迁移操作说明交付，用户可随时拷贝迁移
