# -*- coding: utf-8 -*-
"""交付前强制闸门：真实凭证字面量全仓复扫。

背景（升级 #25）：本次整改发生两起活凭证外泄——
  ① 编排方用原样 curl 打印 /preview 响应体，凭证明文落入终端；
  ② P2 独立验证方把 `GITLAB_TOKEN: "..."` 整行粘进验证报告 reports/P2-ws-core.verify.md:466，
     而该报告是交付物之一 ⇒ 直接提交即等于把活凭证写进 git 历史。
「禁展示敏感内容」这条纪律人和 agent 都会违反 ⇒ 必须用结构性闸门兜。

本脚本的设计约束：
  1. **绝不打印任何匹配内容**，只输出 路径 / 匹配类型 / 计数。
  2. 比对基准**不硬编码**，而是从 `.claude/settings.json` 现读 —— 这样脚本本身不含秘密，可安全入库。
  3. 覆盖三种形态：完整值、长前缀、尾串。**为什么需要尾串**：正则初判会把真实值截断 ——
     实测该值比 `glpat-<20 字符>` 这类粗正则捕获的**长**，尾段还有一段**不属于
     `glpat-` 前缀模式**的附加串。只按前缀脱敏会**留下尾巴**，故必须同时检索尾段。
     （尾串的具体内容**不写在这里** —— 本脚本本身也曾因在注释里抄录该尾串而命中闸门，
     这是「描述事件时把秘密一起抄进去」这一失败模式在本次整改中的**第三次**复现。）
  4. 已知的两处「预期命中」单列，不计入失败：`.claude/settings.json`（用户配置，删除会破坏其
     GitLab 工具链）与 `.your_agent/sessions.db`（用户数据，绝不触碰）。二者都属**既有状态**。
  5. **基线有两路来源，不止 `.claude/settings.json`**。原版只从 settings.json 取基准，对 `.env`
     **结构性失明** —— 而 `package_green.py:38` 把 `.env` **原样复制**进绿色包、`installer.nsi:30`
     的 `/x` 排除项又不含 `.env` ⇒ **`.env` 是整个交付链上唯一会被逐字节带出去的配置文件**。
     实测（2026-10-25）：`.env` 的 8 个键全是配置项（`AGENT_PERMISSION_MODE` 之类）、**零凭证**，
     故第二路当前应产出 0 个基准；但闸门必须**在将来有人把真 key 写进 `.env` 时看得见**。
     这就是「闸门自身的假阴性」这一失败模式的第二次修正（第一次见升级 #26：`.db`/`dist` 被跳过）。

用法：.venv/Scripts/python.exe docs/superpowers/orchestration/tools/credential_rescan.py
退出码：0 = 无预期外命中；1 = 有预期外命中（**不得交付**）。
"""
import io
import json
import os
import re
import sys

# Git Bash 控制台默认不是 UTF-8，中文输出会乱码
try:
    sys.stdout.reconfigure(encoding="utf-8")
except (AttributeError, ValueError):
    pass


def _find_repo(start):
    """向上找到含 .git 的目录 —— 比数 dirname 层数稳。"""
    cur = os.path.abspath(start)
    while True:
        if os.path.isdir(os.path.join(cur, ".git")):
            return cur
        parent = os.path.dirname(cur)
        if parent == cur:
            raise RuntimeError("向上找不到含 .git 的仓库根：%s" % start)
        cur = parent


REPO = _find_repo(os.path.dirname(os.path.abspath(__file__)))

# 预期命中白名单（既有状态，非本次整改引入，编排方无权处置）
# `.env` 与 `dist/AgentGrap/.env`：后者是 `package_green.py:38` 对前者的**原样复制**（设计如此，
# 该脚本注释自陈「only AGENT_MEMORY_DIR is active; keys are per-profile in Settings」）。
# 二者计入预期命中是为了让「第二路基线」不会把 .env 自己的家算成泄漏；
# 代价：若某值同时出现在 .env 与别处，只看路径的白名单会把它一并放过 —— 已知局限，如实记录。
EXPECTED = {
    ".claude/settings.json",
    ".your_agent/sessions.db",
    ".env",
    "dist/AgentGrap/.env",
}

# 跳过：压缩/二进制/第三方，扫它们无意义且极慢
# ⚠️ 注意 `dist` / `build` **不在**跳过列表里 —— `dist/AgentGrap/` 是**交付产物**，
#    其中的 `_internal/frontend/assets/*.js` 是会**随安装包发出去**的前端 bundle；
#    若秘密被前端打包链吃进去，那才是真正严重的泄漏。故必须扫。
#    （`desktop/src-tauri/target` 仍是 Rust 中间产物，跳过。）
SKIP_DIRS = {".git", "node_modules", ".venv", "__pycache__", ".vite",
             "target", ".mypy_cache", ".pytest_cache"}
SKIP_EXT = {".exe", ".dll", ".pyd", ".zip", ".vsix", ".png", ".jpg", ".jpeg",
            ".gif", ".ico", ".icns", ".whl", ".7z", ".gz"}

# 例外：这些文件虽按扩展名会被跳过，但**必须扫** —— 它们是已知的真实暴露面。
# `.your_agent/sessions.db` 是用户数据（含凭证 32 处，见升级 #14），
# 若闸门对它盲，就会在"用户库确实含活凭证"的情况下照样报"零命中" —— 那是假阴性。
FORCE_SCAN = {".your_agent/sessions.db"}

SECRET_KEY = re.compile(
    r"(token|secret|password|passwd|api[_-]?key|pat|credential)", re.I)


def _norm(p):
    return p.replace(os.sep, "/")


def harvest_literals():
    """从 .claude/settings.json 现读真实凭证值，派生三种检索形态。"""
    cfg = os.path.join(REPO, ".claude", "settings.json")
    if not os.path.exists(cfg):
        print("!! 找不到 %s，无法建立比对基准" % _norm(cfg))
        sys.exit(2)
    with io.open(cfg, encoding="utf-8") as fh:
        data = json.load(fh)

    found = []

    def walk(node):
        if isinstance(node, dict):
            for k, v in node.items():
                if isinstance(v, str) and len(v) >= 16 and SECRET_KEY.search(k):
                    if v not in found:
                        found.append(v)
                walk(v)
        elif isinstance(node, list):
            for v in node:
                walk(v)

    walk(data)

    forms = []
    for lit in found:
        forms.append(("full", lit))
        if len(lit) > 24:
            forms.append(("prefix24", lit[:24]))
            forms.append(("tail12", lit[-12:]))
    return forms


TOKENISH = re.compile(r"[A-Za-z0-9_\-\.]{32,}")


def harvest_env_literals():
    """第二路基线：从 `.env` 现读**形如凭证**的值。

    入选条件（二者之一）：
      a) 键名匹配 SECRET_KEY 且值长 ≥ 16；
      b) 值本身像 token（整串 ≥ 32 个 [A-Za-z0-9_-.], 无空格）。
    刻意不收录单纯的配置值（如 `AGENT_PERMISSION_MODE=bypassPermissions`）——
    那种短串会命中全仓成百上千处，把闸门淹成噪声，等于没有闸门。
    """
    path = os.path.join(REPO, ".env")
    if not os.path.exists(path):
        return []
    out = []
    try:
        text = io.open(path, encoding="utf-8", errors="replace").read()
    except OSError:
        return []
    for raw in text.splitlines():
        s = raw.strip()
        if not s or s.startswith("#") or "=" not in s:
            continue
        key, val = s.split("=", 1)
        key = key.strip()
        val = val.strip().strip('"').strip("'")
        if not val:
            continue
        if not ((SECRET_KEY.search(key) and len(val) >= 16)
                or TOKENISH.fullmatch(val)):
            continue
        out.append(("env.full", val))
        if len(val) > 24:
            out.append(("env.prefix24", val[:24]))
            out.append(("env.tail12", val[-12:]))
    return out


def scan(forms):
    hits = []          # (path, set_of_labels, count)
    scanned = 0
    for root, dirs, files in os.walk(REPO):
        dirs[:] = [d for d in dirs if d not in SKIP_DIRS]
        for name in files:
            path = os.path.join(root, name)
            rel = _norm(os.path.relpath(path, REPO))
            ext = os.path.splitext(name)[1].lower()
            if ext in SKIP_EXT and rel not in FORCE_SCAN:
                continue
            try:
                if os.path.getsize(path) > 40 * 1024 * 1024:
                    continue
                # 本机 .py/.c/.h/.mdl 被透明加密：Python 的 open() 拿到明文，
                # GNU grep/wc 拿到密文。故必须用 Python 读。
                blob = io.open(path, "rb").read()
                text = blob.decode("utf-8", "ignore")
            except (OSError, ValueError):
                continue
            scanned += 1
            labels, count = set(), 0
            for label, lit in forms:
                n = text.count(lit)
                if n:
                    labels.add(label)
                    count += n
            if labels:
                hits.append((rel, labels, count))
    return hits, scanned


def main():
    cfg_forms = harvest_literals()
    env_forms = harvest_env_literals()
    forms = cfg_forms + env_forms
    cfg_fulls = sum(1 for lbl, _ in cfg_forms if lbl == "full")
    env_fulls = sum(1 for lbl, _ in env_forms if lbl == "full")
    print("== 比对基准 A：从 .claude/settings.json 现读 %d 个凭证值 / %d 种检索形态"
          % (cfg_fulls, len(cfg_forms)))
    print("== 比对基准 B：从 .env 现读 %d 个**形如凭证**的值 / %d 种检索形态"
          % (env_fulls, len(env_forms)))
    if env_fulls == 0:
        print("   （基准 B 为 0 是**实测结论**：`.env` 的 8 个键全为配置项、零凭证。"
              "但该路必须留着 —— 见文件头第 5 条）")
    if not forms:
        print("!! 两路基线全空：闸门等于没有。请检查 .claude/settings.json 与 .env 是否存在。")
        return 2
    print("== 说明：只打印路径与计数，**绝不打印匹配内容**")

    hits, scanned = scan(forms)
    print("== 已扫描文件数：%d" % scanned)

    unexpected, expected_hits = [], []
    for rel, labels, count in sorted(hits):
        line = "   %-72s %-26s x%d" % (rel, ",".join(sorted(labels)), count)
        (expected_hits if rel in EXPECTED else unexpected).append(line)

    print("\n-- 预期命中（既有状态，非本次整改引入；编排方无权处置）--")
    print("\n".join(expected_hits) if expected_hits else "   （无）")

    print("\n-- ⚠️ 预期外命中（**必须清零，否则不得交付**）--")
    if unexpected:
        print("\n".join(unexpected))
        print("\n结论：FAIL —— %d 个预期外文件含真实凭证字面量" % len(unexpected))
        return 1

    print("   （无）")
    print("\n结论：PASS —— 除预期命中外零命中")
    return 0


if __name__ == "__main__":
    sys.exit(main())