#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""生成“每项目一页项目记忆”草稿（2026-12-11）。

为什么要有它
------------
方寸已有 499 条原子记忆，但它们是**可搜索的碎片**，不是“这个项目是什么、现在到哪、
哪些产物验证过、什么不能碰、下一步”的一页。新会话每次都要读十几个文件重新拼，
所以每个项目都像第一次开工 —— 项目烂尾的根因不是没卡，是**没有项目级记忆**。

这一页的定位
------------
- 不是任务卡：不放“要做的事”的细节（那在卡里）。
- 不是日志：日志回答“这一轮干了什么”；项目记忆回答“这个项目整体到哪了”。
- 不是第二真相源：每一节都带来源；缺的节写“未写 / 读不到”，**不编**。
- 持久 + 可审：agent 只能生成 `状态: 草稿`；用户看过改成 `有效` 才算数。
  草稿可以进上下文，但会明确标“草稿，未批准”。

用法
----
    python scripts/gen-project-memory.py --all --dry-run
    python scripts/gen-project-memory.py --all
    python scripts/gen-project-memory.py --project fangcun-base,sitian
    python scripts/gen-project-memory.py --project fangcun-base --force

默认不覆盖任何已存在的页（包括草稿）；`--force` 只覆盖 `状态: 草稿`，永不覆盖 `有效`。
"""
import argparse
import datetime
import json
import os
import re
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
if ROOT not in sys.path:
    sys.path.insert(0, ROOT)

import tegula.core as core  # noqa: E402

PROJECTS_DIR = os.path.join(core.DATA_DIR, "memory", "projects")
CLAIMS_DIR = os.path.join(core.DATA_DIR, "memory", "claims")
MAX_PAGE_CHARS = 6000
PLACEHOLDERS = {"", "（未填写）", "未填写", "待填", "无", "-", "—", "暂无"}


def meaningful(value):
    s = str(value or "").strip()
    return s if s not in PLACEHOLDERS else ""


def clip(text, n):
    s = re.sub(r"\s+", " ", str(text or "")).strip()
    if len(s) <= n:
        return s
    return s[: max(0, n - 1)].rstrip() + "…"


def one_line(text, n):
    return clip(text, n)


def age_days(iso):
    m = re.match(r"(\d{4})-(\d{2})-(\d{2})", str(iso or ""))
    if not m:
        return None
    try:
        d = datetime.date(int(m.group(1)), int(m.group(2)), int(m.group(3)))
        return (datetime.date.today() - d).days
    except ValueError:
        return None


def read_frontmatter(path):
    """极简 frontmatter 解析，只用于 claims / 项目记忆页。

    与 desktop/src/main/services/memory.ts 的 parseFrontmatter 同口径：
    只认 `---` 包起来的前两段；解析不了的字段原样留空，不猜。
    """
    try:
        with open(path, encoding="utf-8-sig") as f:
            text = f.read()
    except OSError:
        return {}, ""
    m = re.match(r"^---\s*\r?\n([\s\S]*?)\r?\n---\s*\r?\n?([\s\S]*)$", text)
    if not m:
        return {}, text
    fm = {}
    for raw in m.group(1).splitlines():
        line = raw.rstrip()
        if not line or line.startswith("#") or ":" not in line:
            continue
        k, v = line.split(":", 1)
        k = k.strip()
        v = v.strip()
        if len(v) >= 2 and v[0] == v[-1] and v[0] in "\"'":
            v = v[1:-1]
        fm[k] = v
    return fm, m.group(2)


def load_claims():
    out = []
    if not os.path.isdir(CLAIMS_DIR):
        return out
    for fn in sorted(os.listdir(CLAIMS_DIR)):
        if not fn.endswith(".md"):
            continue
        fm, body = read_frontmatter(os.path.join(CLAIMS_DIR, fn))
        if not fm.get("id"):
            continue
        claim = ""
        m = re.search(r"^##\s*记忆\s*\r?\n([\s\S]*?)(?=^##\s|\Z)", body, re.M)
        if m:
            claim = m.group(1).strip()
        ev = ""
        m = re.search(r"^##\s*证据\s*\r?\n([\s\S]*?)(?=^##\s|\Z)", body, re.M)
        if m:
            ev = m.group(1).strip()
        out.append({
            "id": fm.get("id", ""),
            "type": fm.get("类型", ""),
            "project": fm.get("项目", ""),
            "status": fm.get("状态", ""),
            "importance": int(fm.get("重要度") or 0) if str(fm.get("重要度") or "0").isdigit() else 0,
            "time": fm.get("时间", ""),
            "claim": claim,
            "evidence": ev,
            "file": "memory/claims/" + fn,
        })
    return out


def load_project_tasks(pid):
    out = []
    if not os.path.isdir(core.TASK_DIR):
        return out
    for fn in sorted(os.listdir(core.TASK_DIR)):
        if not fn.endswith(".md") or fn.startswith("_"):
            continue
        d = core.parse_task(os.path.join(core.TASK_DIR, fn))
        if not d:
            continue
        projects = d.get("项目") or []
        if isinstance(projects, str):
            projects = [projects]
        if pid not in projects:
            continue
        d["_file"] = "task-data/" + fn
        out.append(d)
    out.sort(key=lambda d: str(d.get("更新") or ""), reverse=True)
    return out


def _body_section(body, title):
    """从日志正文里取 `## <title>` 那一节（`_content: |-` 这种块标量 Python 侧不展开）。"""
    m = re.search(r"^##\s*" + re.escape(title) + r"\s*\r?\n([\s\S]*?)(?=^##\s|\Z)", body or "", re.M)
    return m.group(1).strip() if m else ""


def _clean_block(value, body, title):
    """frontmatter 里的 `|-` / `|` / `>` 只是块标量标记，不是内容；真内容在正文节里。"""
    v = str(value or "").strip()
    if v in ("", "|", "|-", ">", ">-", "|+", ">+"):
        v = _body_section(body, title)
    return v.strip()


def load_latest_log(pid):
    try:
        rows = core.api_log_list(project=pid, limit=1)
    except Exception:
        rows = []
    if not rows:
        return None
    try:
        entry = core.api_log_get(rows[0]["id"])
    except Exception:
        return None
    if not entry:
        return None
    fm = entry.get("fm") or {}
    body = entry.get("body") or ""
    return {
        "id": entry.get("id") or rows[0]["id"],
        "title": fm.get("title") or rows[0].get("title") or "",
        "created": fm.get("created") or rows[0].get("created") or "",
        "content": _clean_block(fm.get("content"), body, "执行内容"),
        "next_steps": _clean_block(fm.get("next_steps"), body, "下一步"),
        "status": fm.get("status") or rows[0].get("status") or "",
    }


def project_decisions(pid):
    out = []
    try:
        items = core.load_decisions()
    except Exception:
        return out
    for d in items:
        if d.get("项目") != pid:
            continue
        if d.get("状态") != "有效":
            continue
        out.append(d)
    out.sort(key=lambda d: str(d.get("更新") or d.get("日期") or ""), reverse=True)
    return out


def artifact_claims(claims, pid):
    out = []
    for c in claims:
        if c["status"] != "有效":
            continue
        if c["project"] not in (pid, "跨项目"):
            continue
        hay = (c["claim"] + "\n" + c["evidence"])
        # 只认可机检的产物行：`产物: 路径` / `sha256=<8+ hex>` / `复现命令: ...`。
        # 不认泛泛的“基线 / 已验证”——那会把普通教训也拉进产物节。
        if re.search(r"产物\s*:\s*\S|sha256\s*=\s*[0-9a-fA-F]{8,}|复现命令\s*:\s*\S", hay):
            out.append(c)
    out.sort(key=lambda c: (c["importance"], c["time"]), reverse=True)
    return out


def failure_claims(claims, pid):
    out = []
    for c in claims:
        if c["status"] != "有效" or c["project"] != pid:
            continue
        if c["type"] in ("事故", "教训"):
            out.append(c)
    out.sort(key=lambda c: (c["importance"], c["time"]), reverse=True)
    return out


# ── 项目档案：registry + 项目仓库里的产品事实（2026-12-11 内容升级）──────────
#
# 病根：旧版只读方针/日志/决定，生成出来的页只是把“使命 / 边界 / 最近一轮”抄一遍，
# 回答不了“司天是什么、发到哪一版、给谁用”这种最基本的项目事实。
# 这里只读项目仓库（README / package.json / 发布说明 / 立项契约），不写。

def read_text_file(path, cap=200000):
    try:
        with open(path, encoding="utf-8-sig") as f:
            return f.read(cap)
    except OSError:
        return ""


def read_json_file(path):
    try:
        with open(path, encoding="utf-8-sig") as f:
            data = json.load(f)
        return data if isinstance(data, dict) else {}
    except Exception:
        return {}


def version_key(value):
    nums = re.findall(r"\d+", str(value or ""))
    return tuple(int(x) for x in nums[:4])


def release_version_of(filename):
    """发布说明文件名 → 版本号；不是发布说明就返回空串。

    2026-12-12 修的错：原来只认 `RELEASE_NOTES_*.md`，于是方寸自己的
    `docs/0.9.25-发布说明.md` 全被漏掉，项目记忆页写着“仓库里没有发布说明”——
    对外发布这件最基本的事实记反了。文件名几代写法都要认：
      RELEASE_NOTES_0.9.25.md / 0.9.25-发布说明.md / 0.6.0-发布说明-20261102.md / 发布说明-0.3.3.md
    """
    fn = str(filename or "")
    base = fn[:-3] if fn.lower().endswith(".md") else fn
    upper = base.upper()
    if not (upper.startswith("RELEASE_NOTES_") or "发布说明" in base):
        return ""
    m = re.search(r"(\d+\.\d+\.\d+)", base)
    return m.group(1) if m else ""


def md_first_paragraphs(text, max_paras=2, max_chars=460):
    """README 正文的前几段：跳过标题 / 徽章 / 图片 / 引用 / 表格 / 代码围栏。"""
    out, para, in_code = [], [], False
    for raw in str(text or "").splitlines():
        s = raw.strip()
        if s.startswith("```"):
            in_code = not in_code
            continue
        if in_code:
            continue
        if not s:
            if para:
                p = " ".join(para).strip()
                if len(p) >= 18:
                    out.append(p)
                para = []
            if len(out) >= max_paras:
                break
            continue
        if s.startswith(("#", ">", "|", "![", "<", "- ", "* ", "1. ")) or re.match(r"^\d+\.\s", s):
            if para:
                p = " ".join(para).strip()
                if len(p) >= 18:
                    out.append(p)
                para = []
            continue
        if s.startswith("**") and s.endswith("**") and len(s) < 30:
            continue
        para.append(re.sub(r"`([^`]+)`", r"\1", s))
    if len(out) < max_paras and para:
        p = " ".join(para).strip()
        if len(p) >= 18:
            out.append(p)
    seen, result = set(), []
    for p in out:
        p = re.sub(r"\s+", " ", p).strip()
        if p and p not in seen:
            seen.add(p)
            result.append(clip(p, max_chars))
    return result[:max_paras]


def load_repo_facts(project):
    """只读项目仓库：README 前两段 / package.json 版本 / 发布说明 / 立项契约。"""
    repo = str(project.get("repo") or "").strip()
    facts = {"repo": repo, "missing": True, "version": "", "description": "",
             "paras": [], "releases": [], "has_history": False, "has_contract": False}
    if not repo or not os.path.isdir(repo):
        return facts
    facts["missing"] = False

    pkg = read_json_file(os.path.join(repo, "package.json"))
    if not pkg:
        pkg = read_json_file(os.path.join(repo, "desktop", "package.json"))
    facts["version"] = str(pkg.get("version") or "").strip()
    facts["description"] = str(pkg.get("description") or pkg.get("productName") or "").strip()

    for name in ("README.md", "readme.md", "Readme.md"):
        path = os.path.join(repo, name)
        if os.path.exists(path):
            paras = md_first_paragraphs(read_text_file(path, 40000), max_paras=3)
            # 产品定位段优先：README 第一段经常是免责声明/开发说明，不是“这个应用是什么”。
            def product_rank(pair):
                idx, p = pair
                score = 0
                if re.search(r"(应用|平台|系统|工具|客户端|工作台|软件)", p):
                    score += 2
                if p.startswith("本项目"):
                    score -= 3
                if re.search(r"(爱发电|赞助|捐赠|打赏|支持我们|给个\s*star|Star\s*一下)", p, re.I):
                    score -= 5
                return (-score, idx)
            ranked = sorted(enumerate(paras), key=product_rank)
            facts["paras"] = [p for _, p in ranked][:2]
            break

    releases = []
    for dirname in (os.path.join(repo, "docs"), repo):
        if not os.path.isdir(dirname):
            continue
        try:
            names = os.listdir(dirname)
        except OSError:
            continue
        for fn in names:
            ver = release_version_of(fn)
            if not ver:
                continue
            path = os.path.join(dirname, fn)
            if any(os.path.normcase(p) == os.path.normcase(path) for _, p in releases):
                continue
            releases.append((ver, path))
    releases.sort(key=lambda x: version_key(x[0]), reverse=True)
    facts["releases"] = releases
    facts["has_history"] = any(
        os.path.exists(os.path.join(repo, n))
        for n in ("RELEASE_HISTORY.md", "docs/RELEASE_HISTORY.md"))
    facts["has_contract"] = os.path.exists(os.path.join(repo, "立项契约.md"))
    return facts


def load_policy_section(pid, title):
    """方针卡里 read_policy 没返回的节（核心判词等）。只读。"""
    path = os.path.join(core.DATA_DIR, "policies", pid + ".md")
    text = read_text_file(path)
    m = re.search(r"^##\s*" + re.escape(title) + r"\s*\n([\s\S]*?)(?=^##\s|\Z)", text, re.M)
    return m.group(1).strip() if m else ""


def load_project_facts_note(pid):
    """`memory/projects/_facts/<pid>.md`：机器抽不出来的**产品操作知识**（界面地图 / 已知行为 / 已知缺陷）。

    2026-12-12（用户：“项目记忆连内容骨架都可能有问题……知道方寸的界面长什么样吗？知道通知
    总是有几秒延迟吗？知道有些东西不点其他页签再点回来永不刷新吗？”）：
    只从 README/方针/日志抽，抽出来的永远是"文档摘要"，答不了"这东西长什么样、点了会发生什么"。
    这一节因此改成**人/agent 维护的小文件**，生成器原样搬进页面（不覆盖、不改写、不做摘要）。
    """
    path = os.path.join(PROJECTS_DIR, "_facts", str(pid) + ".md")
    return read_text_file(path).strip()


def load_plan_artifact(pid):
    """`task-data/规划/<pid>.md`：有就给一行状态 + 它的“下一步”节。"""
    path = os.path.join(core.TASK_DIR, "规划", pid + ".md")
    if not os.path.exists(path):
        return None
    text = read_text_file(path)
    sections = []
    for block in re.split(r"\n(?=##\s)", text):
        m = re.match(r"##\s+(.+)", block)
        if m:
            sections.append(m.group(1).strip())
    next_step = ""
    m = re.search(r"^##\s*下一步\s*\n([\s\S]*?)(?=^##\s|\Z)", text, re.M)
    if m:
        for line in m.group(1).splitlines():
            s = re.sub(r"^[-*]\s+", "", line.strip()).strip()
            if s and not s.startswith("#"):
                next_step = clip(s, 220)
                break
    gm = re.search(r">\s*生成于\s*([0-9-]{10}\s+[0-9:]+)", text)
    return {
        "path": "task-data/规划/" + pid + ".md",
        "approved": bool(re.search(r"^>\s*批准[：:]", text, re.M)),
        "generated": gm.group(1).strip() if gm else "",
        "sections": sections,
        "next_step": next_step,
    }


def completed_cards(tasks):
    done = [t for t in tasks if str(t.get("状态") or "") == "完成"]
    done.sort(key=lambda d: str(d.get("更新") or d.get("创建") or ""), reverse=True)
    return done


def section(title, lines):
    body = "\n".join([x for x in lines if x is not None and str(x).strip()])
    if not body:
        body = "未写（没有找到来源；不是“没有”，是这一节还没人写）。"
    return "## " + title + "\n\n" + body.strip() + "\n"


def build_page(pid, name, project, policy, tasks, log, decisions, claims, repo, plan):
    lines = []
    src = []

    # 项目档案（2026-12-11 内容升级）：产品是什么、发到哪一版、仓库在哪。
    # 这一节只读 registry + 项目仓库，不碰项目仓库内容；读不到就明说“读不到”。
    profile = []
    paras = repo.get("paras") or []
    if paras:
        profile.append("- **一句话**：" + paras[0])
        if len(paras) > 1:
            profile.append("- **补充**：" + paras[1])
        src.append("repo/README.md")
    elif meaningful(policy.get("使命")):
        profile.append("- **一句话**：" + clip(meaningful(policy.get("使命")), 220))
    desc = clip(meaningful(repo.get("description")), 200)
    if desc and (not paras or desc not in paras[0]):
        profile.append("- **包简介**：" + desc)
    ver = meaningful(repo.get("version"))
    if ver:
        # 带上读取日期：这一行是**生成那一刻**的快照，发布新版本后不重生成就会旧。
        # 用户 2026-12-11 抓到的正是这个：页里写 0.9.22，实际已是 0.9.25。
        profile.append("- **当前版本**：" + ver
                       + "（`package.json`；" + datetime.date.today().isoformat() + " 读取）")
        src.append("repo/package.json")
    repo_path = str(repo.get("repo") or "").strip()
    if repo.get("missing"):
        profile.append("- **仓库**：`" + (repo_path or "未在 registry 登记") + "`（读不到：不在本机或路径变了）")
    else:
        profile.append("- **仓库**：`" + repo_path + "`（只读）")
        if repo.get("has_contract"):
            profile.append("- **立项契约**：有（`立项契约.md`）")
    releases = repo.get("releases") or []
    if releases:
        latest = releases[0]
        rel = os.path.relpath(latest[1], repo_path).replace("\\", "/")
        line = "- **对外发布**：v" + latest[0] + " 发布说明（`" + rel + "`）"
        if repo.get("has_history"):
            line += " · 发布历史 `RELEASE_HISTORY.md`"
        profile.append(line)
        src.append("repo/" + rel)
    elif repo.get("has_history"):
        profile.append("- **对外发布**：仓库有发布历史（`RELEASE_HISTORY.md`），但没有 `RELEASE_NOTES_*.md`")
        src.append("repo/RELEASE_HISTORY.md")
    elif not repo.get("missing"):
        profile.append("- **对外发布**：仓库里没有发布说明（不是没发布，是没写/没找到）。")
    for key in ("状态", "路线图", "说明"):
        v = clip(meaningful(project.get(key, "")), 320)
        if v:
            profile.append("- **" + key + "**：" + v)
    roadmap = str(project.get("路线图") or "")
    if releases and "不发版" in roadmap:
        profile.append("- ⚠ **口径冲突**：registry 路线图写“不发版”，仓库却有 v" + releases[0][0]
                       + " 发布说明；先核实哪一个算数（只读抽取，不替项目裁决）。")
    if profile:
        profile.append("- 来源：`registry.yaml` + 项目仓库 README / package.json / 发布说明（只读抽取）。")
        src.append("registry.yaml")
    lines.append(section("项目档案", profile))

    # 界面与已知行为：排在"是什么"之前 —— 新会话先看懂这东西长什么样、哪里会坏，
    # 再读使命/边界；否则又回到"背了一页方针却不知道怎么用"。
    facts_note = load_project_facts_note(pid)
    if facts_note:
        lines.append(facts_note + "\n")
        src.append("memory/projects/_facts/" + str(pid) + ".md")
    else:
        lines.append(section("界面与已知行为", [
            "未写（`memory/projects/_facts/" + str(pid) + ".md` 还没有）：这一节要人或 agent 写，"
            "生成器抽不出来 —— 别拿方针里的句子冒充界面事实。",
        ]))

    # 是什么
    what = []
    for key in ("使命", "当前目标", "应用场景"):
        v = clip(meaningful(policy.get(key, "")), 220)
        if v:
            what.append("- **" + key + "**：" + v)
    verdict = clip(meaningful(policy.get("核心判词", "")), 300)
    if verdict:
        what.append("- **核心判词**：" + verdict)
    if what:
        what.append("- 来源：`policies/" + pid + ".md`")
        src.append("policies/" + pid + ".md")
    lines.append(section("是什么", what))

    # 项目事实（方针卡里人工维护的硬事实；不是复盘教训）
    fact_text = meaningful(policy.get("项目事实", ""))
    fact_lines = []
    if fact_text:
        for raw in fact_text.splitlines():
            s = raw.strip()
            if not s:
                continue
            s = re.sub(r"^[-*]\s+", "", s)
            fact_lines.append("- " + clip(s, 300))
        fact_lines.append("- 来源：`policies/" + pid + ".md#项目事实`（人工维护）。")
        src.append("policies/" + pid + ".md#项目事实")
    lines.append(section("项目事实", fact_lines))

    # 现在到哪
    now = []
    if plan:
        state = "已批准" if plan.get("approved") else "待批准"
        now.append("- 规划产物：**" + state + "**"
                   + ("（" + plan.get("generated") + "）" if plan.get("generated") else "")
                   + " · " + str(len(plan.get("sections") or [])) + " 节 · `" + plan.get("path", "") + "`")
        src.append("task-data/规划/" + pid + ".md")
    else:
        now.append("- 规划产物：未生成（`task-data/规划/" + pid + ".md` 还没有；不是“没有规划”）。")
    if log:
        created = str(log.get("created") or "")[:10]
        now.append("- 最近一轮：**" + (log.get("title") or log.get("id")) + "**"
                   + ("（" + created + "）" if created else ""))
        days = age_days(created)
        if days is not None and days > 30:
            now.append("  - ⚠ 这条日志已经是 " + str(days) + " 天前的，可能不是最新；先确认有没有更新的一轮。")
        content_lines = []
        for x in re.split(r"\r?\n", log.get("content") or ""):
            s = x.strip()
            # 只去掉行首的列表符，不碰成语里的 `*`（`**加粗**` 不能被剥成 `加粗**`）
            s = re.sub(r"^[-*]\s+", "", s).strip()
            if not s:
                continue
            # 过滤块标量标记、标题、表格线、纯分隔线
            if s in ("|", "|-", ">", ">-", "---", "***") or s.startswith("#") or re.fullmatch(r"[|\-:\s]+", s):
                continue
            content_lines.append(s)
        for x in content_lines[:3]:
            now.append("  - " + clip(x, 240))
        src.append("logs/" + log.get("id", ""))
    else:
        now.append("- 没有找到执行日志（不是“没干过”，是日志没写或没归档到这个项目）。")
    open_cards = [t for t in tasks if str(t.get("状态") or "") in ("进行中", "待办", "待验收", "待审批")]
    if open_cards:
        now.append("- 未结卡 " + str(len(open_cards)) + " 张；最近更新："
                   + "；".join(clip(t.get("标题") or t.get("id"), 60) for t in open_cards[:3]))
    lines.append(section("现在到哪", now))

    # 已交付 / 已验证产物（2026-12-11：补“交付过什么”，不只记教训）
    arts = artifact_claims(claims, pid)
    done = completed_cards(tasks)
    deliver = []
    if done:
        deliver.append("- **最近完成 " + str(len(done[:5])) + " 张（共 " + str(len(done)) + " 张）**：")
        for t in done[:5]:
            when = str(t.get("更新") or t.get("创建") or "")[:10]
            deliver.append("  - " + clip(t.get("标题") or t.get("id"), 100)
                           + ("（" + when + "）" if when else ""))
        src.append("task-data/*.md（状态=完成）")
    if arts:
        deliver.append("- **已验证产物 / 基线（记忆登记）**：")
        for c in arts[:3]:
            deliver.append("  - " + clip(c["claim"], 220) + "（`" + c["id"] + "`）")
        src.extend(c["id"] for c in arts[:3])
    if done or arts:
        deliver.append("- 完成卡 ≠ 已验证产物：带 `产物:` / `sha256` / `复现命令` 的记忆才算基线。")
    lines.append(section("已交付 / 已验证产物", deliver))

    # 不能碰
    boundary = clip(meaningful(policy.get("方针边界", "")), 500)
    boundary = re.sub(r"^[-*]\s+", "", boundary).strip()
    if boundary:
        lines.append(section("不能碰", ["- " + boundary, "- 来源：`policies/" + pid + ".md` 的“方针边界”节。"]))
        src.append("policies/" + pid + ".md#方针边界")
    else:
        lines.append(section("不能碰", ["方针里没有写边界（这是缺，不是“什么都能碰”）。"]))

    # 关键决定
    if decisions:
        dec_lines = []
        for d in decisions[:3]:
            dec_lines.append("- " + (d.get("id") or "") + "：" + clip(d.get("内容") or "", 220)
                              + ("（" + str(d.get("日期") or d.get("更新") or "")[:10] + "）"
                                 if (d.get("日期") or d.get("更新")) else ""))
        dec_lines.append("- 来源：`task-data/decisions.md`。")
        lines.append(section("关键决定", dec_lines))
        src.extend("decision/" + (d.get("id") or "") for d in decisions[:3])
    else:
        lines.append(section("关键决定", ["没有项目级有效决策（不是没有决定，是没记到 `decisions.md` 这个项目下）。"]))

    # 试过但失败 / 别再试
    artifact_ids = {c["id"] for c in arts}
    fails = [c for c in failure_claims(claims, pid) if c["id"] not in artifact_ids]
    if fails:
        fail_lines = ["- " + clip(c["claim"], 240) + "（`" + c["id"] + "`）" for c in fails[:3]]
        fail_lines.append("- 这些是事故/教训，不是“可以再试一次”的清单；动手前先读原文。")
        lines.append(section("试过但失败 / 别再试", fail_lines))
        src.extend(c["id"] for c in fails[:3])
    else:
        lines.append(section("试过但失败 / 别再试", ["记忆里没有登记（不是没踩过坑，是没记）。"]))

    # 下一步
    nxt = []
    inprog = [t for t in tasks if str(t.get("状态") or "") == "进行中"]
    if inprog:
        nxt.append("- 进行中（优先）：" + "；".join(clip(t.get("标题") or t.get("id"), 90) for t in inprog[:2]))
    if plan and plan.get("next_step"):
        nxt.append("- 规划产物写的下一步：" + plan["next_step"])
        nxt.append("- 来源：`" + plan.get("path", "") + "` 的“下一步”节。")
    if log and str(log.get("next_steps") or "").strip():
        nxt.append("- 上轮日志写的下一步：" + clip(log.get("next_steps"), 260))
        nxt.append("- 来源：日志 `" + str(log.get("id") or "") + "` 的“下一步”。")
    if not nxt:
        nxt.append("- 没有明确下一步（日志没写、也没有进行中的卡）。不要替项目编一个。")
    lines.append(section("下一步", nxt))

    # 未收口风险
    risks = []
    for t in tasks:
        if str(t.get("状态") or "") in ("完成", "已取消"):
            continue
        if t.get("阻塞") or str(t.get("优先级") or "") == "高":
            risks.append("- " + clip(t.get("标题") or t.get("id"), 100)
                         + "（" + str(t.get("状态") or "未填") + "，"
                         + ("优先级 高" if str(t.get("优先级") or "") == "高" else "有阻塞") + "）")
    lines.append(section("未收口风险", risks[:4] if risks else [
        "没有从卡里抽出阻塞/高优先级未结项（不是没有风险，是卡上没写阻塞、也没标高优先级）。"
    ]))

    # 来源
    src = [s for s in src if s]
    seen = set()
    uniq = []
    for s in src:
        if s in seen:
            continue
        seen.add(s)
        uniq.append(s)
    src_lines = ["- `" + x + "`" for x in uniq[:14]]
    if not src_lines:
        src_lines = ["- 没有可指回的来源 —— 这一页不能当事实用。"]
    src_lines.append("- 工具：`scripts/gen-project-memory.py`（纯抽取，不调模型）。")
    lines.append(section("来源", src_lines))

    body = "\n".join(lines)
    if len(body) > MAX_PAGE_CHARS:
        body = body[: MAX_PAGE_CHARS - 20].rstrip() + "\n\n…（本页超长已截断；细节读来源）"
    return body


def write_projects_index():
    """给 `memory/projects/` 写一张人读索引；不参与 claim 检索，只是目录。"""
    rows = []
    for fn in sorted(os.listdir(PROJECTS_DIR)):
        if not fn.endswith('.md') or fn == 'README.md':
            continue
        fm, _ = read_frontmatter(os.path.join(PROJECTS_DIR, fn))
        rows.append({
            'id': fm.get('项目') or fn[:-3],
            'name': fm.get('名称') or '',
            'status': fm.get('状态') or '未标注',
            'updated': fm.get('更新') or '',
            'file': fn,
        })
    lines = [
        '# 项目记忆索引',
        '',
        '> 由 `scripts/gen-project-memory.py` 生成。每页回答“这个项目整体到哪了”；',
        '> `状态: 草稿` 表示还没被用户批准，`有效` 才是用户看过的版本。',
        '',
        '| 项目 | 名称 | 状态 | 更新 | 页 |',
        '|---|---|---|---|---|',
    ]
    for r in rows:
        lines.append('| `' + r['id'] + '` | ' + r['name'] + ' | ' + r['status'] + ' | ' + r['updated'] + ' | [' + r['file'] + '](' + r['file'] + ') |')
    if not rows:
        lines.append('| （还没有项目记忆页） | | | | |')
    with open(os.path.join(PROJECTS_DIR, 'README.md'), 'w', encoding='utf-8', newline='\n') as f:
        f.write('\n'.join(lines) + '\n')


def main():
    global PROJECTS_DIR, CLAIMS_DIR
    ap = argparse.ArgumentParser()
    ap.add_argument("--all", action="store_true", help="生成全部登记项目")
    ap.add_argument("--project", default="", help="项目 id，逗号分隔")
    ap.add_argument("--force", action="store_true", help="覆盖已存在的“草稿”页（有效页永不覆盖）")
    ap.add_argument("--force-valid", action="store_true",
                    help="连“有效”页也重生成，并标回草稿（内容升级用；必须用户明确同意）")
    ap.add_argument("--data-dir", default="", help="数据根（默认按 tegula/core.py 解析；安装版可显式传）")
    ap.add_argument("--dry-run", action="store_true", help="只打印，不写盘")
    args = ap.parse_args()

    if args.data_dir:
        root = os.path.abspath(args.data_dir)
        core.DATA_DIR = root
        core.TASK_DIR = os.path.join(root, "task-data")
        core.REGISTRY_PATH = os.path.join(root, "registry.yaml")
        core.DECISIONS_PATH = os.path.join(core.TASK_DIR, "decisions.md")
        core._LOGS_DIR = os.path.join(root, "docs", "执行日志")
        PROJECTS_DIR = os.path.join(root, "memory", "projects")
        CLAIMS_DIR = os.path.join(root, "memory", "claims")

    if not args.all and not args.project.strip():
        ap.error("要 --all 或 --project id")
    projects = core.parse_registry(core.REGISTRY_PATH, include_released=False)
    by_id = {str(p.get("id") or ""): p for p in projects}
    wanted = list(by_id) if args.all else [x.strip() for x in args.project.split(",") if x.strip()]
    claims = load_claims()
    os.makedirs(PROJECTS_DIR, exist_ok=True)
    written = skipped = 0
    for pid in wanted:
        p = by_id.get(pid)
        if not p:
            print("SKIP " + pid + "：registry 里没有这个项目")
            skipped += 1
            continue
        out = os.path.join(PROJECTS_DIR, pid + ".md")
        existed_valid = False
        if os.path.exists(out):
            fm_old, _ = read_frontmatter(out)
            if fm_old.get("状态") == "有效":
                existed_valid = True
            if not (args.force or args.force_valid):
                print("SKIP " + pid + "：已存在（要覆盖草稿用 --force）")
                skipped += 1
                continue
            if existed_valid and not args.force_valid:
                print("SKIP " + pid + "：已有“有效”页，--force 不覆盖（重生成用 --force-valid，会标回草稿）")
                skipped += 1
                continue
        policy = core.read_policy(pid) or {}
        # registry 的 状态/路线图/说明 是产品级事实，进“项目档案”
        for key in ("状态", "路线图", "说明"):
            if p.get(key):
                policy[key] = p.get(key)
        verdict = load_policy_section(pid, "核心判词")
        if verdict:
            # 核心判词节常带模板说明（“四选一写在这里 / 例：”）；只取第一条真判词。
            for line in verdict.splitlines():
                s = re.sub(r"^>\s*", "", line.strip()).strip()
                if not s or s.startswith(("四选一", "例：", "未判时")):
                    continue
                policy["核心判词"] = s
                break
        tasks = load_project_tasks(pid)
        log = load_latest_log(pid)
        decisions = project_decisions(pid)
        repo = load_repo_facts(p)
        plan = load_plan_artifact(pid)
        body = build_page(pid, p.get("name") or pid, p, policy, tasks, log, decisions, claims, repo, plan)
        today = datetime.date.today().isoformat()
        text = (
            "---\n"
            "id: project-" + pid + "\n"
            "项目: " + pid + "\n"
            "名称: " + str(p.get("name") or pid) + "\n"
            "状态: 草稿\n"
            "生成: scripts/gen-project-memory.py\n"
            "更新: " + today + "\n"
            "核实: \n"
            "来源: registry.yaml + policies/" + pid + ".md + 项目仓库 README/package.json + task-data + docs/执行日志 + memory/claims\n"
            "---\n\n"
            "# " + str(p.get("name") or pid) + " · 项目记忆\n\n"
            "> 这一页回答：这个项目是什么、**界面长什么样、哪些已知会坏**、发到哪一版、现在到哪、交付过什么、什么不能碰、下一步。\n"
            "> 只写有来源的事实；没写的节标“未写”，不编。状态是 **草稿**：用户看过把 `状态` 改成 `有效` 才算数。\n"
            "> 2026-12-11 内容升级：新增“项目档案 / 项目事实 / 已交付”；重生成过的页要重新通过。\n\n"
            + body
        )
        if args.dry_run:
            print("===== " + pid + " =====")
            print(text)
            continue
        with open(out, "w", encoding="utf-8", newline="\n") as f:
            f.write(text)
        print("WROTE " + pid + " -> " + out + " (" + str(len(text)) + " chars)"
              + (" [有效页已标回草稿]" if existed_valid else ""))
        written += 1
    if not args.dry_run:
        write_projects_index()
    print("done: written=" + str(written) + " skipped=" + str(skipped))


if __name__ == "__main__":
    main()
