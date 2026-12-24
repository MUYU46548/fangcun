#!/usr/bin/env python3
# 方寸 (tegula) — 本地优先多 agent 任务地图
# 零依赖：仅用 Python 标准库。视图服务用 http.server + 轮询 + 编辑 API。
import argparse, difflib, os, re, json, shutil, datetime, subprocess, time, threading, urllib.request, zipfile, sys
from urllib.parse import parse_qs
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer


def _safe_console():
    """控制台编码兜底（2026-11-24）。

    真实现场：Windows 上 `print` 的编码取控制台代码页（本机 GBK/936），
    而 CLI 到处打印 `✓` / `✗`（U+2713 / U+2717）——
    `UnicodeEncodeError: 'gbk' codec can't encode character '\\u2713'` 当场抛穿。

    后果不是"少印一个符号"，而是**整条命令中途崩掉**：
    `tegula backup` 备份完写 zip、打印摘要时崩 → 退出码非零；
    `verify.py` 更惨，它在第 165 行就死，"337/1" 变成"脚本跑不起来"，
    于是 CI / 发版前置看到的都是"验证器坏了"而不是"哪条红"。

    ⚠ 只改 `errors`，**不动 `encoding`**：GBK 控制台上的中文照旧正常，
       编不出来的个别装饰符号退化成 `?` —— 装饰性符号没有资格带走整轮验证。
    ⚠ 只动 stdout/stderr；文件写入一律显式 `encoding="utf-8"`，不受这里影响。
    """
    for s in (getattr(sys, "stdout", None), getattr(sys, "stderr", None)):
        try:
            s.reconfigure(errors="replace")
        except Exception:
            pass  # 被重定向成非 TextIOWrapper（管道/测试替身）时没有 reconfigure，跳过


_safe_console()

# ── 双目录分离：代码目录 vs 用户数据目录 ──
# 支持 PyInstaller 打包（sys.frozen）和便携模式（exe 同级有 registry.yaml）
if getattr(sys, "frozen", False):
    APP_DIR = os.path.dirname(sys.executable)      # PyInstaller → exe 所在目录
else:
    APP_DIR = os.path.dirname(os.path.abspath(__file__))  # 源码运行 → .py 所在目录

# 数据目录：便携检测 > AppData 默认
# 兼容包结构（core.py 在 tegula/ 子目录下）：向上查父目录找 legacy 标记文件
_legacy_reg = os.path.join(APP_DIR, "registry.yaml")
_legacy_task = os.path.join(APP_DIR, "task-data")
if not os.path.exists(_legacy_reg) and not os.path.isdir(_legacy_task):
    # 当前目录没有 legacy 标记，尝试父目录（包结构下 core.py 在 tegula/ 子目录）
    _parent_dir = os.path.dirname(APP_DIR)
    if _parent_dir and _parent_dir != APP_DIR:
        _parent_reg = os.path.join(_parent_dir, "registry.yaml")
        _parent_task = os.path.join(_parent_dir, "task-data")
        if os.path.exists(_parent_reg) or os.path.isdir(_parent_task):
            APP_DIR = _parent_dir
            _legacy_reg = _parent_reg
            _legacy_task = _parent_task
if os.path.exists(_legacy_reg) or os.path.isdir(_legacy_task):
    DATA_DIR = APP_DIR                              # 便携模式（兼容当前用户）
else:
    _appdata = os.environ.get("APPDATA", os.path.expanduser("~"))
    DATA_DIR = os.path.join(_appdata, "Fangcun")    # 规范模式（%APPDATA%\Fangcun）

os.makedirs(DATA_DIR, exist_ok=True)

# 兼容旧引用（内部代码统一用新名，但 ROOT 仍指向代码目录供模板加载）
ROOT = APP_DIR
TASK_DIR = os.path.join(DATA_DIR, "task-data")
REGISTRY_PATH = os.path.join(DATA_DIR, "registry.yaml")
REGISTRY_BAK = os.path.join(DATA_DIR, "registry.yaml.bak")
BACKUP_DIR = os.path.join(DATA_DIR, "backups")
BACKUP_KEEP = 10
ACTIVITY_LOG = os.path.join(TASK_DIR, ".activity.log")
#: 合法状态（**顺序即看板列顺序**）。
#:
#: 「已取消」是 2026-11-23 K2 拍的第八个状态（暮雨原话：
#: 「在B的基础上，已取消默认隐藏，多搞一个按钮当开关，不影响当前看板已经完美的整屏全状态布局」）。
#:
#: 为什么它必须是**独立状态**而不是别名成「驳回」：
#:   · 驳回 = **被否决**，要进返工台，还可能被再挖出来问一次；
#:   · 取消 = **不做了**，是终态，谁也不该再去推它。
#:   把两者并成一个值，等于让"否决"和"放弃"永远分不开，而这两种在复盘时结论完全相反。
#:
#: ⚠ 但它是**第八个、且默认隐藏**：整屏八列会把现有布局挤坏（暮雨的硬要求），
#:   所以看板默认不显示这一列，用「显示已取消」开关打开（见 shared/cancelColumn.ts）。
#: ⚠ 顺序放在「驳回」之后 —— 新增值一律追加在末尾，改顺序会动到既有列的语义位置。
STATUSES = ["草稿", "待审批", "待办", "进行中", "待验收", "完成", "驳回", "已取消"]

#: 终态：不再推进，也不该出现在"下一步"推荐里（2026-11-24 K2 落地时一并收口）。
#: ⚠ 「驳回」**不在**这里：它是可以返工的，不是终态（见 shared/rework.ts 的口径）。
TERMINAL_STATUSES = frozenset({"完成", "已取消"})

#: 已收口：完成 / 驳回 / 已取消 —— "不需要再推它"的三种情况。
#: 代码里原来有 4 处各写一遍 ("完成", "驳回") 字面量（阻塞判定 / 派活任务书 / 阻塞源过滤 / 派活前置校验），
#: 加第八个状态时每一处漏改都会造出一个安静的错误（已取消的卡仍被算成挡着别人、仍被派活）。
#: 所以收成一个常量；⚠ 与 TS 侧 `desktop/src/shared/cancelColumn.ts` 的 CLOSED_STATUSES 必须一致。
_CLOSED_STATUSES = frozenset({"完成", "驳回", "已取消"})


#: 写盘前要**归一**的已知误写（2026-10-21）。
#: 为什么要有它：状态白名单（STATUSES）此前只在 `illegal_status` 里被 doctor / verify 使用，
#: **写入路径一个校验都没有** —— 于是 2026-10-19 那批从外部账本导进来的 7 张卡把
#: “已完成”直接写进了 `状态:`，任务在看板上的分组/统计全靠猜，直到 verify 变红才被发现。
#: 归一表只收**语义无歧义**的误写：`已完成`＝`完成`、`待处理`（日志页分区叫法）＝`待办`。
#: 未识别的非法值**不吞也不拦**：照原样写 + stderr 警告（doctor/verify 仍能抓到），
#: 因为 write_task_file 是全站唯一落盘点，硬拦会让批量导入半途中止、留一堆半成品。
STATUS_ALIASES = {"已完成": "完成", "待处理": "待办"}

#: 冻结标记（2026-12-19 · 卡 34e81be1 / 4602a38b）：保留标签 `冻结`，不是第九个状态。
#: 与 desktop/src/shared/frozen.ts 同口径：保留原状态与正文；不计可执行未结、不进派单；
#: 移出标签即解冻。调用方用 `is_frozen_task(d)` 过滤，别改 `load_tasks` 的全局返回（搜索仍要能搜到）。
FROZEN_TAG = "冻结"


def normalize_status(status):
    """已知误写 → 合法值；其余（含合法值与空值）原样返回。"""
    s = str(status or "").strip()
    return STATUS_ALIASES.get(s, s)


def illegal_status(status):
    """状态值是否非法 —— 返回它本身（非法）或 ""（合法/未填）。

    单一来源就是上面的 STATUSES（TS 侧 desktop/src/main/data/index.ts 的 STATUSES 必须逐字一致，
    verify.py 第 27 组会比对）。

    为什么要有这个函数（2026-10-06 卡 008）：`task-data/task-mingjian-template-20260925.md`
    曾写着 `状态: 待处理` —— 那是**日志页的分区叫法**，被手写进了任务卡。后果：
    看板分组语义不明、gen-progress 单列一类、当时 doctor 也不拦。
    “空”不算非法：没填状态是"还没定"，不是"填错了"。
    """
    s = str(status or "").strip()
    return s if (s and s not in STATUSES) else ""


# ── 首次启动初始化 ──
def _init_data_dir():
    """首次启动时创建默认数据文件。"""
    # 默认 registry.yaml
    if not os.path.exists(REGISTRY_PATH):
        default_src = os.path.join(APP_DIR, "registry-default.yaml")
        if not os.path.exists(default_src) and getattr(sys, "frozen", False):
            default_src = os.path.join(sys._MEIPASS, "registry-default.yaml")
        if os.path.exists(default_src):
            shutil.copy(default_src, REGISTRY_PATH)
        else:
            # 没有模板则写入空注册表
            with open(REGISTRY_PATH, "w", encoding="utf-8") as f:
                f.write("members: []\nprojects: []\nreleased: []\n")
    # 默认 task-data/
    os.makedirs(TASK_DIR, exist_ok=True)

_init_data_dir()
# pythonw（无控制台）拉起子进程时，Windows 会为每个子进程新建控制台窗口 → 黑窗风暴。
# 所有服务端/后台子进程必须带 creationflags=_NOWIN；仅交互式 CLI 拉起（dispatch --go）除外。
_NOWIN = getattr(subprocess, "CREATE_NO_WINDOW", 0)


# ---------- 注册表（让 registry.yaml 真正生效）----------
def _coerce(v):
    v = v.strip()
    if v.startswith("[") and v.endswith("]"):
        inner = v[1:-1].strip()
        return [x.strip().strip("'\"") for x in inner.split(",") if x.strip()] if inner else []
    if len(v) >= 2 and v[0] == v[-1] and v[0] in "\"'":
        return v[1:-1]
    return v


def parse_registry(path, include_released=True):
    if not os.path.exists(path):
        return []
    try:
        with open(path, encoding="utf-8") as f:
            lines = f.read().splitlines()
    except Exception:
        return []
    projects = []
    cur = None
    in_section = None
    want = {"projects"}
    if include_released:
        want.add("released")
    i = 0
    n = len(lines)
    while i < n:
        raw = lines[i]
        line = raw.rstrip()
        if not line.strip():
            i += 1
            continue
        if not raw.startswith(" "):
            # ⚠ 注释行**不改变当前段**（2026-10-05 修，真 bug）：
            #   此前这里直接拿 `^([A-Za-z_]+):` 匹配，注释匹配不上 → in_section 被重置为 None
            #   → 注释**之后**的项目块被整段忽略。实际后果：registry.yaml 里
            #   “# 已发布 / 历史项目…”这两条注释下面新加的项目（TEST/TEST2），
            #   桌面版（真 yaml 解析）看得见、Python 侧（本手写解析器）看不见 —— 两侧不一致，
            #   而且 tegula next / report / MCP / 盘点脚本全部漏项目。
            if line.lstrip().startswith("#"):
                i += 1
                continue
            m = re.match(r"^([A-Za-z_]+):\s*$", line)
            in_section = m.group(1) if m and m.group(1) in want else None
            cur = None
            i += 1
            continue
        if in_section is None:
            i += 1
            continue
        if line.strip().startswith("- "):
            rest = line.strip()[2:].strip()
            cur = {"id": "", "name": "", "tasks": "", "repo": "", "tools": [], "sources": []}
            if in_section == "released":
                cur["_released"] = True
            projects.append(cur)
            kv = re.match(r"^([^:]+):\s*(.*)$", rest)
            if kv:
                cur[kv.group(1).strip()] = _coerce(kv.group(2))
            i += 1
            continue
        if cur is not None:
            kv = re.match(r"^([^:]+):\s*(.*)$", line.strip())
            if kv:
                key = kv.group(1).strip()
                val = kv.group(2).strip()
                # Special handling for services: nested list of dicts
                if key == "services" and val == "":
                    services = []
                    i += 1
                    current_svc = None
                    # 记录 services 键的缩进级别，只解析更深层的行
                    services_indent = len(raw) - len(raw.lstrip())
                    while i < n:
                        ln = lines[i]
                        ln_stripped = ln.rstrip()
                        if not ln_stripped.strip():
                            i += 1
                            continue
                        # 当前行缩进
                        ln_indent = len(ln) - len(ln.lstrip())
                        # 如果缩进 <= services 缩进，说明已离开 services 段
                        if ln_indent <= services_indent:
                            break
                        # 列表项开始：创建新服务字典
                        if ln_stripped.strip().startswith("- "):
                            svc_rest = ln_stripped.strip()[2:].strip()
                            current_svc = {}
                            svc_kv = re.match(r"^([^:]+):\s*(.*)$", svc_rest)
                            if svc_kv:
                                current_svc[svc_kv.group(1).strip()] = _coerce(svc_kv.group(2))
                            services.append(current_svc)
                        # 属性行：添加到当前服务字典
                        elif current_svc is not None:
                            svc_kv = re.match(r"^([^:]+):\s*(.*)$", ln_stripped.strip())
                            if svc_kv:
                                current_svc[svc_kv.group(1).strip()] = _coerce(svc_kv.group(2))
                        i += 1
                    cur["services"] = services
                    continue
                # 2026-11-07：竞品档案（REV-007 的 P1）。与 services 同款处理，
                # 否则 `competitors:` 下的 `- name: Linear` 会被主循环当成**另一个项目** ——
                # 实测加一条竞品后 `parse_registry` 从 1 个项目变 2 个，
                # next / report / MCP / 盘点全会被污染。
                if key == "competitors" and val == "":
                    comp_indent = len(raw) - len(raw.lstrip())
                    comps = []
                    i += 1
                    while i < n:
                        ln = lines[i].rstrip()
                        if not ln.strip():
                            i += 1
                            continue
                        ln_indent = len(lines[i]) - len(lines[i].lstrip())
                        if ln_indent <= comp_indent:
                            break
                        s = ln.strip()
                        if s.startswith("- "):
                            comps.append({})
                            s = s[2:].strip()
                        if comps:
                            kv2 = re.match(r"^([^:]+):\s*(.*)$", s)
                            if kv2:
                                comps[-1][kv2.group(1).strip()] = _coerce(kv2.group(2))
                        i += 1
                    cur["competitors"] = comps
                    continue
                cur[key] = _coerce(val)
        i += 1
    return projects


def load_all_projects():
    """返回全部项目（含 released 段），供 status / report / workbench 使用。"""
    return parse_registry(REGISTRY_PATH, include_released=True)


# ---------- 决策卡「归属」口径（2026-11-23）----------
# ⚠ 与 desktop/src/shared/decisionScope.ts **逐字同口径**
#   （判据 scripts/test/check-decisions.py 钉住两侧一致）。
#
# 为什么要有它：决策卡的 `项目` 字段在真数据里同时有 id（`fangcun-base`）、
# 中文名（`方寸` / `司天`）与 `全局` 三种写法，而每个消费点都各写了一遍
# "字符串相等才算"。实测（2026-11-23，145 条有效决策）：
#
#     fangcun-base 按老口径（项目==pid 或空）→ 60 条
#     加中文名「方寸」                        → 63 条
#     再加「全局」                            → 71 条   ← 老口径漏 11 条
#
# 漏掉的是 D-033（模型/成本架构）、D-031（数据零外部依赖）、D-032（交付三铁律）
# 这类**全局规矩** —— 写「全局」的决策，任何项目都查不到（「全局」既不等于空串，
# 也不等于任何 pid，被当成"某个叫全局的项目"）。
#
# 三条口径：全局 → 恒算数；命中登记表 id/名称 → 归一成 id；认不出 → 原样不猜。

DECISION_SCOPE_GLOBAL = "全局"
_DECISION_GLOBAL_ALIASES = {"全局", "all", "*", "global"}

#: 别名表缓存：键是 (注册表路径, mtime_ns, size)。
#: 为什么带 mtime/size 而不是只缓存一次：`verify.py` 与各 e2e 会反复换 REGISTRY_PATH，
#: 只按"缓存过就不再算"会让测试拿到上一个注册表的别名 —— 那就是本仓记过的老病
#: "读成旧值还在退出码 0"。mtime_ns + size 一变就重算。
_DECISION_ALIAS_CACHE = {}


def _clear_decision_alias_cache():
    """测试用：强制丢掉别名缓存。"""
    _DECISION_ALIAS_CACHE.clear()


def decision_project_alias():
    """{id 或 名称 → id}。**id 优先**：名称与某个 id 同名时不许覆盖那个 id。"""
    try:
        st = os.stat(REGISTRY_PATH)
        key = (REGISTRY_PATH, st.st_mtime_ns, st.st_size)
    except OSError:
        key = (REGISTRY_PATH, 0, 0)
    cached = _DECISION_ALIAS_CACHE.get(key)
    if cached is not None:
        return cached
    alias = {}
    projects = load_all_projects()
    for p in projects:
        pid = str(p.get("id") or "").strip()
        if pid:
            alias[pid] = pid
    for p in projects:
        pid = str(p.get("id") or "").strip()
        pname = str(p.get("name") or "").strip()
        if pid and pname and pname not in alias:
            alias[pname] = pid
    _DECISION_ALIAS_CACHE.clear()      # 只留当前这份，防路径轮换把缓存堆大
    _DECISION_ALIAS_CACHE[key] = alias
    return alias


def resolve_decision_scope(raw, alias=None):
    """一条决策的 `项目` 字段 → (kind, id, raw)。kind ∈ global/project/unknown。

    ⚠ `alias=None` 与 `alias={}` 语义不同：
       None → 不查别名表：非空非全局的值**原样当项目**（不猜，也不贬成 unknown）；
       {}   → 有别名表但为空：查不到就是 unknown（没了登记的项目）。
       区别在于"注册表读不到"时不能把已有决策全部判死 —— 那条路走过（会静默丢决策）。
    """
    s = str(raw or "").strip()
    if not s:
        return ("global", DECISION_SCOPE_GLOBAL, s)
    if s.lower() in _DECISION_GLOBAL_ALIASES:
        return ("global", DECISION_SCOPE_GLOBAL, s)
    if alias is None:
        return ("project", s, s)
    hit = alias.get(s)
    if hit:
        return ("project", hit, s)
    return ("unknown", s, s)


def decision_matches_project(decision_project, project_id, alias=None):
    """这条决策对 project_id 算不算数。全局恒算数；其余比 id（unknown 保留原样字符串）。"""
    pid = str(project_id or "").strip()
    if not pid:
        return False
    kind, did, _raw = resolve_decision_scope(decision_project, alias)
    if kind == "global":
        return True
    return did == pid


def normalize_decision_project_for_write(raw, alias=None):
    """把归属归一成 id 或「全局」（**可选**，当前写入路径不调用它）。

    ⚠ 为什么写入路径**不**用它（2026-11-23 决定）：
      归一读侧就够了，写侧改用户原文属于"替他改口径"。实测：
      `check-decisions.py` 有两条既有断言正是盯这个 ——
      「项目已落盘」（写 `绒花墨坊` 就得读到 `绒花墨坊`）与「旧条目无项目可兼容」。
      把 `绒花墨坊` 悄悄写成 `project-2` 会让这两条变红，而**读侧解析已经让
      `绒花墨坊` 能被 `project-2` 查到了** —— 归一写在读侧，收益全在，代价为零。

      这个函数留着，是给"明确要规范化存量数据"的一次性迁移脚本用的：
      它得显式调用，不能藏在每次 add/update 里。

    ⚠ 空串**保持空串**，不许归一成「全局」：
      空 = "没说这条归谁"（老卡就是这样），「全局」= "这条对所有项目都算数"。
      读取时两者结果一样（都算全局），但写盘语义不同。
    """
    s = str(raw or "").strip()
    if not s:
        return ""
    return resolve_decision_scope(s, alias)[1]


# ---------- 工作台：统一管理所有项目的本地服务端口 ----------

def scan_services():
    """扫描所有项目声明的 services，返回 [{project, name, port, url, start_cmd, running}]"""
    reg = load_all_projects()
    services = []
    for p in reg:
        pid = p.get("id", "")
        pname = p.get("name", pid)
        for svc in p.get("services", []):
            # Handle both flat dict and nested structure from YAML parser
            if isinstance(svc, dict):
                # Direct dict: {name: ..., port: ..., ...}
                port = svc.get("port")
                url = svc.get("url", "")
                start_cmd = svc.get("start_cmd", "")
                stop_cmd = svc.get("stop_cmd", "")
                name = svc.get("name", "未命名服务")
            else:
                # Nested structure from parser - find the actual service dict
                # The parser may nest under the first key
                port = p.get("port")
                url = p.get("url", "")
                start_cmd = p.get("start_cmd", "")
                stop_cmd = p.get("stop_cmd", "")
                name = svc if isinstance(svc, str) else "未命名服务"
            # YAML 解析可能返回字符串，统一转整数
            try:
                port = int(port) if port is not None else None
            except (ValueError, TypeError):
                port = None
            if not url and port:
                url = f"http://127.0.0.1:{port}"
            services.append({
                "project": pname,
                "project_id": pid,
                "name": name,
                "port": port,
                "url": url,
                "start_cmd": start_cmd,
                "stop_cmd": stop_cmd,
                "repo": p.get("repo", ""),
                "running": False,
            })
    # 检测存活
    for s in services:
        if s["port"]:
            s["running"] = _port_in_use(s["port"])
    return services


def _port_in_use(port):
    """检测端口是否被占用"""
    import socket
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        try:
            s.bind(("127.0.0.1", port))
            return False
        except OSError:
            return True


def start_service(port, cmd, cwd=None):
    """启动服务：后台执行 start_cmd。返回 (ok, msg)。"""
    if _port_in_use(port):
        return False, f"端口 {port} 已被占用"
    if not cmd:
        return False, f"未配置启动命令"
    try:
        import os
        if cwd and not os.path.isdir(cwd):
            cwd = None
        # 用 shell=False + CREATE_NO_WINDOW 避免 UnicodeDecodeError
        subprocess.Popen(
            cmd,
            shell=False,
            cwd=cwd,
            creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
        )
        # 等待端口就绪（最多 10 秒）
        import time
        for _ in range(20):
            time.sleep(0.5)
            if _port_in_use(port):
                return True, f"服务已启动 (端口 {port})"
        return False, f"启动超时 (端口 {port} 未就绪)"
    except Exception as e:
        return False, f"启动失败: {e}"


def stop_service(port, cmd=""):
    """停止服务：优先用 stop_cmd，否则找占用端口的进程并 kill。返回 (ok, msg)。"""
    if cmd:
        try:
            subprocess.run(cmd, shell=True, capture_output=True, timeout=10,
                           creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
            return True, f"服务已停止 (执行 stop_cmd)"
        except Exception as e:
            return False, f"执行 stop_cmd 失败: {e}"
    # 无 stop_cmd：尝试找占用端口的进程
    try:
        result = subprocess.run(
            ["netstat", "-ano"],
            capture_output=True, timeout=10,
            creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
        )
        # Windows 上 netstat 输出是 GBK 编码
        output = result.stdout.decode("gbk", errors="replace")
        pid = None
        for line in output.splitlines():
            if f":{port}" in line and "LISTENING" in line:
                pid = line.strip().split()[-1]
                break
        if pid:
            subprocess.run(
                ["taskkill", "/F", "/PID", pid],
                capture_output=True, timeout=10,
                creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
            )
            return True, f"服务已停止 (PID {pid})"
        return False, f"端口 {port} 未被占用"
    except Exception as e:
        return False, f"停止失败: {e}"


def load_members():
    """读取 members 段（纯字符串列表），零依赖。"""
    if not os.path.exists(REGISTRY_PATH):
        return []
    try:
        with open(REGISTRY_PATH, encoding="utf-8") as f:
            lines = f.read().splitlines()
    except Exception:
        return []
    members = []
    in_members = False
    for raw in lines:
        line = raw.rstrip()
        if not line.strip():
            continue
        if not raw.startswith(" "):
            m = re.match(r"^([A-Za-z_]+):\s*$", line)
            in_members = bool(m and m.group(1) == "members")
            continue
        if not in_members:
            continue
        if line.strip().startswith("- "):
            members.append(line.strip()[2:].strip())
    return members


def save_registry_block(section, block_text):
    """纯文本块替换 registry.yaml 的某个顶层段（section: ...），保留其它注释。
    写前备份为 registry.yaml.bak。block_text 为段体（不含 'section:' 行）。"""
    try:
        with open(REGISTRY_PATH, encoding="utf-8") as f:
            lines = f.read().splitlines()
    except Exception as e:
        return False, f"读取失败: {e}"
    if os.path.exists(REGISTRY_PATH):
        shutil.copy(REGISTRY_PATH, REGISTRY_BAK)
    out = []
    i = 0
    n = len(lines)
    replaced = False
    while i < n:
        raw = lines[i]
        stripped = raw.strip()
        # 命中顶层段标题
        m = re.match(r"^([A-Za-z_]+):\s*$", stripped)
        if m and m.group(1) == section and not raw.startswith(" "):
            out.append(raw)
            replaced = True
            i += 1
            # 跳过原段体（缩进行/列表项），直到下一个顶层键或文件结束
            while i < n and (lines[i].startswith(" ") or lines[i].strip().startswith("- ") or lines[i].strip() == ""):
                # 跳过空行直到遇到非缩进内容也算段外？保守：仅跳过缩进行与列表项
                if lines[i].strip() == "":
                    # 空行：看下一个顶层键则停止
                    if i + 1 < n and not lines[i + 1].startswith(" ") and not lines[i + 1].strip().startswith("- "):
                        break
                if not (lines[i].startswith(" ") or lines[i].strip().startswith("- ")):
                    break
                i += 1
            # 写入新段体
            for bl in block_text.splitlines():
                out.append(bl)
            # 段间补一个空行
            out.append("")
            continue
        out.append(raw)
        i += 1
    if not replaced:
        # 段不存在则追加到末尾
        if out and out[-1].strip():
            out.append("")
        out.append(f"{section}:")
        for bl in block_text.splitlines():
            out.append(bl)
    try:
        with open(REGISTRY_PATH, "w", encoding="utf-8") as f:
            f.write("\n".join(out).rstrip() + "\n")
        return True, ""
    except Exception as e:
        return False, f"写入失败: {e}"


# ---------- 解析 / 序列化 ----------
def _split_body(body):
    """把正文拆成受管的 方案/结果记录 与需原样保留的其余内容（P0-2）。
    返回 (plan_lines, result_text, extra_body_text)。"""
    matches = list(re.finditer(r"^##\s*(.+?)\s*$", body, re.M))
    plan, result, extra = [], "", []
    lead = body[:matches[0].start()] if matches else body   # 首个标题前的散文字样，也保留
    if lead.strip():
        extra.append(lead.strip("\n"))
    secs = []
    for i, m in enumerate(matches):
        name = m.group(1).strip()
        end = matches[i + 1].start() if i + 1 < len(matches) else len(body)
        secs.append((name, body[m.end():end].strip("\n")))
    first_plan = first_result = True
    for name, c in secs:
        if name == "方案" and first_plan:
            plan = [ln.rstrip() for ln in c.splitlines() if ln.strip()]
            first_plan = False
        elif name == "结果记录" and first_result:
            result = c
            first_result = False
        else:
            extra.append(f"## {name}\n{c}")
    return plan, result.strip("\n"), ("\n\n".join(extra).rstrip() if extra else "")


_TASK_SCHEMA_VERSION = 1


def _migrate_task_v0_to_v1(d):
    """迁移旧格式任务（无 schema_version）到 v1。

    v0 → v1: 新增 schema_version 字段。
    未来版本可在此链式调用：v1→v2, v2→v3 ...
    """
    d["schema_version"] = _TASK_SCHEMA_VERSION
    return d


def parse_task(path):
    """完整解析：frontmatter 标量 + 列表 + 资源子项 + 正文 方案/结果记录。无第三方依赖。"""
    try:
        with open(path, encoding="utf-8") as f:
            text = f.read()
    except Exception:
        return None
    m = re.match(r"^---\s*\n(.*?)\n(?:---|===)\s*\n?(.*)$", text, re.S)
    if not m:
        return None
    fm_raw, body = m.group(1), m.group(2)
    d = {"_body": body, "_file": os.path.basename(path)}

    # ── 前言先按“顶层键 + 其后的缩进行”分组，再逐个解释 ──────────────────
    # 为什么不能边扫边判（2026-09-28 改）：旧实现只认**行内** flow 列表 `项目: [a]`，
    # 而老卡片写的是**块式**列表：
    #     项目:
    #       - fangcun-base
    # 于是这些字段被读成空串，`tegula done` / 任何 Python 写回就把它们**静默清空**
    # （实测 task-20260925-033 的项目归属与前言结果记录当场消失；全仓 30 张卡受影响）。
    # 现在把缩进行归属到它的顶层键，块式列表能还原成真正的列表。
    entries = []          # [(键, 行内值, [缩进行原文, ...])]
    for line in fm_raw.splitlines():
        if not line.strip():
            continue
        if line[:1] in (" ", "\t"):
            if entries:
                entries[-1][2].append(line)
            continue
        kv = re.match(r"^([^:]+):\s*(.*)$", line)
        if not kv:
            continue
        entries.append([kv.group(1).strip(), kv.group(2).strip(), []])

    for k, v, sub in entries:
        # 资源是**唯一**的子映射（缩进行是 `子键: 值`，不是列表项）
        if k == "资源":
            res = {}
            for s in sub:
                kv = re.match(r"^\s+([^:]+):\s*(.*)$", s)
                if not kv:
                    continue
                sk, sv = kv.group(1).strip(), kv.group(2).strip()
                if sv.startswith("[") and sv.endswith("]"):
                    res[sk] = split_flow_list(sv[1:-1].strip())
                else:
                    res[sk] = unquote_scalar(sv)
            d["资源"] = res
            continue
        # `验收: |-` / `附言: |+` —— 块标量：指示符下面那几行才是值
        if sub and _BLOCK_SCALAR_RE.match(v):
            d[k] = _join_block_scalar(v, sub)
            continue
        # 值为空 + 后续全是 `- xxx` → 块式列表
        if v == "" and sub:
            items = []
            ok = True
            for s in sub:
                m2 = re.match(r"^\s*-\s*(.*)$", s)
                if m2 is None:
                    ok = False
                    break
                items.append(m2.group(1).strip())
            if ok:
                d[k] = [unquote_scalar(x) for x in items if x != ""]
                continue
        if v.startswith("[") and v.endswith("]"):
            # split_flow_list 会跳过引号内的逗号 —— 标签值 `a,b` 不再被误拆成两项
            d[k] = split_flow_list(v[1:-1].strip())
        elif v.startswith("{") and v.endswith("}"):
            # JSON object (for plan field)
            try:
                d[k] = json.loads(v)
            except:
                d[k] = unquote_scalar(v)
        else:
            # unquote_scalar 只在首尾同为引号时才剥离（旧版 strip("'\"") 会误伤
            # 以引号结尾的普通值），并还原 yaml_scalar 写入的转义
            d[k] = unquote_scalar(v)
    plan, result, extra = _split_body(body)
    # ⚠ 老卡片把 方案/结果记录 写在**前言**里（`结果记录: '…'`），新 schema 写在正文小节。
    #   旧实现无条件用正文覆盖 → 前言里那条记录**在解析阶段就没了**，写回即永久丢失
    #   （9 张卡的前言结果记录受此影响）。现在：正文小节为空就沿用前言里的值
    #   （等于顺手把老写法迁移进正文），两边都有则正文优先。
    _fm_plan = d.get("方案")
    if not plan and _fm_plan:
        plan = _fm_plan if isinstance(_fm_plan, list) else [str(_fm_plan)]
    d["方案"] = [str(x) for x in (plan or [])]
    _fm_result = d.get("结果记录")
    if not result and _fm_result:
        result = "\n".join(str(x) for x in _fm_result) if isinstance(_fm_result, list) else str(_fm_result)
    d["结果记录"] = result or ""
    d["_extra"] = extra          # 正文非受管内容原样保留（P0-2）
    # 列表型受管字段归一（老卡片把它们写成**裸标量**：`项目: fangcun-base`）。
    # 不归一的话：① `tegula next` 取 `d['项目'][0]` 会拿到首字母 'f'（项目方针卡因此永不命中）；
    # ② 任何写回都会被 render_task 逐字符拆成 `[f, a, n, …]`（真实事故，见 _as_list 注释）。
    for _k in ("项目", "标签", "阻塞", "验收清单", "context"):
        if _k in d:
            d[_k] = _as_list(d[_k])
    d["_unknown"] = {            # frontmatter 未知标量/列表字段原样保留（P0-1）
        k: v for k, v in d.items()
        if k not in MANAGED_KEYS and not k.startswith("_")
    }
    # Schema 版本迁移（旧文件无 schema_version → 自动升级）
    if "schema_version" not in d:
        d = _migrate_task_v0_to_v1(d)
    return d


MANAGED_KEYS = {"id", "标题", "项目", "状态", "批次", "开始", "截止", "优先级", "创建", "更新", "来源", "指派", "验收", "阻塞", "附言", "资源", "方案", "结果记录", "派活时间", "认领人", "认领时间", "标签", "验收清单", "预算", "实际成本", "agent", "type", "plan", "cron", "context", "inbox", "recurring_id", "归因", "架构", "澄清"}

# YAML 标量转义 ----------------------------------------------------------
# 背景（2026-09-18 实测）：render_task 原先用裸 f-string 拼值，含 YAML 元字符时不加引号。
# 桌面版（TS）用严格 js-yaml 解析，解析失败即返回 null 并被 loadTasks 静默跳过 ——
# 表现为“用 Python CLI 写的任务在桌面版整个消失”。高危取值：
#   标题含 ": "（`fix: xxx` 高频）、标题以 [ 或 # 开头、标签/阻塞含 #、资源值含 ": "
# 转义规则必须与 js-yaml 的双引号风格一致，且 parse_task 侧要能对称还原。

# 首字符是这些指示符时必须加引号（- ? : , [ ] { } # & * ! | > ' " % @ `）
_YAML_LEADING = "-?:,[]{}#&*!|>'\"%@`"
_YAML_ESCAPES = {"\\": "\\\\", '"': '\\"', "\n": "\\n", "\r": "\\r", "\t": "\\t"}


def yaml_scalar(v, in_flow=False):
    """把标量渲染成安全的 YAML 片段。仅在会被误解析时才加双引号。

    故意保持“不必要时不加引号”——避免给数字/日期类值加引号改变解析类型。

    in_flow=True 用于 flow 列表/映射内的元素（`[...]`）：此时逗号和方括号
    都是结构字符，值里出现就必须引号，否则 `标签: [a,b]` 会被拆成两个标签。
    """
    s = "" if v is None else str(v)
    if s == "":
        return ""
    need = (
        s[0] in _YAML_LEADING
        or ": " in s
        or s.endswith(":")
        or " #" in s
        or any(ch in s for ch in "\n\r\t")
        or s != s.strip()
    )
    if in_flow and any(ch in s for ch in ",[]{}"):
        need = True
    if not need:
        return s
    out = []
    for ch in s:
        out.append(_YAML_ESCAPES.get(ch, ch))
    return '"' + "".join(out) + '"'


def unquote_scalar(v):
    """yaml_scalar 的逆操作：剥掉双引号并反转义；单引号只处理 '' 转义。"""
    if len(v) >= 2 and v[0] == '"' and v[-1] == '"':
        body = v[1:-1]
        out, i = [], 0
        while i < len(body):
            c = body[i]
            if c == "\\" and i + 1 < len(body):
                nxt = body[i + 1]
                if nxt == "n":
                    out.append("\n")
                elif nxt == "r":
                    out.append("\r")
                elif nxt == "t":
                    out.append("\t")
                elif nxt == '"':
                    out.append('"')
                elif nxt == "\\":
                    out.append("\\")
                else:
                    out.append(c)
                    out.append(nxt)
                i += 2
                continue
            out.append(c)
            i += 1
        return "".join(out)
    if len(v) >= 2 and v[0] == "'" and v[-1] == "'":
        return v[1:-1].replace("''", "'")
    return v


def split_flow_list(inner):
    """按逗号拆 flow 列表，跳过引号内的逗号 —— 让 `标签: [a,b]` 不被误拆成两项。"""
    items, buf, quote = [], [], None
    i = 0
    while i < len(inner):
        c = inner[i]
        if quote:
            buf.append(c)
            if c == "\\" and quote == '"' and i + 1 < len(inner):
                buf.append(inner[i + 1])
                i += 2
                continue
            if c == quote:
                quote = None
            i += 1
            continue
        if c in "\"'":
            quote = c
            buf.append(c)
            i += 1
            continue
        if c == ",":
            items.append("".join(buf))
            buf = []
            i += 1
            continue
        buf.append(c)
        i += 1
    items.append("".join(buf))
    return [x for x in (unquote_scalar(s.strip()) for s in items) if x != ""]


def _as_list(v):
    """把“列表型字段”归一成列表。

    2026-09-29 实测（真实事故）：老卡片写的是**裸标量** `项目: fangcun-base`，
    而 render_task 直接 `for x in d.get("项目", [])` —— **遍历字符串 = 逐字符拆开**，
    写回后变成 `项目: [f, a, n, g, c, u, n, -, b, a, s, e]`。
    受害卡：`看板视图按项目分组显示项目名--分组长单-297cdf80`（我用 tegula done 时踩到）。
    同一形状的还有 `标签` / `阻塞` / `context` / `资源.工具` —— 全仓另有 4 张卡是裸标量写法，
    不归一的话它们下一次被 Python 写回就会一起碎掉。
    """
    if v is None:
        return []
    if isinstance(v, (list, tuple)):
        return list(v)
    if isinstance(v, str):
        s = v.strip()
        return [s] if s else []
    return [v]


def is_frozen_task(d):
    """任务卡是否带保留标签 `冻结`（与 TS `shared/frozen.ts#isFrozenTask` 同口径）。"""
    if not isinstance(d, dict):
        return False
    raws = [d.get("标签"), d.get("tags")]
    fm = d.get("fm")
    if isinstance(fm, dict):
        raws.extend([fm.get("tags"), fm.get("标签")])
    for raw in raws:
        if raw is None:
            continue
        if isinstance(raw, str):
            items = [x.strip() for x in re.split(r"[,，\s]+", raw) if x.strip()]
        else:
            items = [str(x).strip() for x in _as_list(raw)]
        if FROZEN_TAG in items:
            return True
    return False


def _join_block_scalar(indicator, lines):
    """还原 YAML 块标量（`|` 字面块 / `>` 折叠块）。

    2026-09-29 实测：老卡片里有 `验收: |-` 与 `附言: |+`。逐行解析器此前把**指示符本身**
    当值（读出来就是字符串 `"|-"`），指示符下面那几行**在解析阶段就丢了** ——
    任何一次写回都会把整段内容替换成一个 `|-`。和“块式列表读成空串”是同一类病。
    """
    body = list(lines)
    indents = [len(ln) - len(ln.lstrip(' ')) for ln in body if ln.strip()]
    cut = min(indents) if indents else 0
    body = [ln[cut:] if len(ln) >= cut else '' for ln in body]
    if indicator.startswith('>'):
        out, buf = [], []
        for ln in body:
            if ln.strip() == '':
                if buf:
                    out.append(' '.join(buf))
                    buf = []
                out.append('')
            else:
                buf.append(ln.strip())
        if buf:
            out.append(' '.join(buf))
        text = '\n'.join(out)
    else:
        text = '\n'.join(body)
    if indicator.endswith('-'):
        return text.rstrip('\n')
    if indicator.endswith('+'):
        return text
    return text.rstrip('\n') + '\n'


# YAML 块标量指示符（`|` / `|-` / `|+` / `>` / `>-` / `>+`）
_BLOCK_SCALAR_RE = re.compile(r"^[|>][+-]?$")


def render_task(d):
    proj = "[" + ", ".join(yaml_scalar(x, in_flow=True) for x in _as_list(d.get("项目"))) + "]"
    res = d.get("资源", {}) if isinstance(d.get("资源"), dict) else {}
    ziliao = res.get("资料", "")
    tools = "[" + ", ".join(yaml_scalar(x, in_flow=True) for x in _as_list(res.get("工具"))) + "]"
    plan = "\n".join(str(x) for x in _as_list(d.get("方案"))) or "- [ ] "
    result = d.get("结果记录", "") or ""
    if isinstance(result, list):
        result = "\n".join(str(x) for x in result)
    extra = d.get("_extra", "") or ""
    unknown = d.get("_unknown", {}) or {}
    lines = [
        "---",
        f"id: {yaml_scalar(d.get('id',''))}",
        f"标题: {yaml_scalar(d.get('标题',''))}",
        f"项目: {proj}",
        f"状态: {yaml_scalar(d.get('状态','草稿'))}",
        f"批次: {yaml_scalar(d.get('批次',''))}",
        f"开始: {yaml_scalar(d.get('开始',''))}",
        f"截止: {yaml_scalar(d.get('截止',''))}",
        f"优先级: {yaml_scalar(d.get('优先级',''))}",
        f"创建: {yaml_scalar(d.get('创建',''))}",
        f"更新: {yaml_scalar(d.get('更新',''))}",
        f"来源: {yaml_scalar(d.get('来源','human'))}",
        f"指派: {yaml_scalar(d.get('指派','hermes'))}",
        f"验收: {yaml_scalar(d.get('验收','human'))}",
    ]
    tg = _as_list(d.get("标签"))
    if tg:
        lines.append(f"标签: [{', '.join(yaml_scalar(x, in_flow=True) for x in tg)}]")
    blk = _as_list(d.get("阻塞"))
    if blk:
        lines.append(f"阻塞: [{', '.join(yaml_scalar(x, in_flow=True) for x in blk)}]")
    fy = str(d.get("附言") or "").strip()
    if fy:
        lines.append(f"附言: {yaml_scalar(fy)}")
    # 返工归因（2026-10-06 卡 003 · 机制条款 3）：**空则不输出** ——
    # 旧卡读进来是空串，写回不会凭空多出一行（旧卡零影响）。
    # ⚠ 受管键必须在这里显式输出，否则 Python 一写回就把桌面版填的归因静默抹掉。
    gy = str(d.get("归因") or "").strip()
    if gy:
        lines.append(f"归因: {yaml_scalar(gy)}")
    # 验收清单（2026-11-11 卡 task-20261108-011）：**受管键必须显式输出**。
    #   此前它在 MANAGED_KEYS 里、parse_task 也归一成列表，但 render_task 从不输出 ——
    #   于是界面/CLI 写进去的清单在 Python 一写回时就**静默消失**（实测 4 张卡全丢），
    #   连带 api_review 的验收门控恒读空 = 形同虚设。空则不输出（旧卡零影响）。
    ysqd = [str(x).strip() for x in _as_list(d.get("验收清单")) if str(x).strip()]
    if ysqd:
        lines.append(f"验收清单: [{', '.join(yaml_scalar(x, in_flow=True) for x in ysqd)}]")
    # 澄清卷（2026-11-11 进队列锁）：同一个坑 —— 漏输出 = 下次写回丢卷名，
    # 卡就再也说不出自己该过哪个闸。空则不输出。
    qn = str(d.get("澄清") or "").strip()
    if qn:
        lines.append(f"澄清: {yaml_scalar(qn)}")
    # 架构图（2026-10-13 暮雨第 2 条 · 方案 A）：值必须落成**标量** JSON 字符串。
    # ⚠ 手工写成 YAML 嵌套映射也能被 yaml 解析成 dict/list —— 这里统一 json.dumps 回标量，
    #   否则 Python 一写回就吐出一段嵌套映射（全仓只许 1 处的红线）。空则不输出（旧卡零影响）。
    jg = d.get("架构")
    if isinstance(jg, (dict, list)):
        jg = json.dumps(jg, ensure_ascii=False)
    jg = str(jg or "").strip()
    if jg:
        lines.append(f"架构: {yaml_scalar(jg)}")
    pd = str(d.get("派活时间") or "").strip()
    if pd:
        lines.append(f"派活时间: {yaml_scalar(pd)}")
    # 认领（2026-10-22 · 学信箱模式的 claim/ack）：谁取走了、什么时候取的。
    # ⚠ 受管键必须在这里显式输出，否则 Python 任何一次写回都会把桌面/CLI 写的认领
    #   静默抹掉 —— 然后那张卡就"又变成没人领"，下一个 agent 再干一遍。
    #   空则不输出：旧卡读进来是空串，写回不会凭空多两行。
    cb = str(d.get("认领人") or "").strip()
    if cb:
        lines.append(f"认领人: {yaml_scalar(cb)}")
    ca = str(d.get("认领时间") or "").strip()
    if ca:
        lines.append(f"认领时间: {yaml_scalar(ca)}")
    # Plan-specific: type and plan fields
    tp = d.get("type", "")
    if tp:
        lines.append(f"type: {yaml_scalar(tp)}")
    plan_data = d.get("plan")
    if plan_data:
        # plan_data 是 dict，序列化为 JSON 字符串。
        # 不加引号：两侧解析器都把它按对象吃（Python parse_task 有 json.loads 分支，
        # js-yaml 按 flow mapping 解析），加引号反而破坏现有行为。
        plan_json = json.dumps(plan_data, ensure_ascii=False)
        lines.append(f"plan: {plan_json}")
    # Personal module: cron and context fields
    cron_val = d.get("cron", "")
    if cron_val:
        lines.append(f"cron: {yaml_scalar(cron_val)}")
    # recurring_id（周期任务族 id，2026-10-17 补完 cron-check 欠账）：空则不输出，同 cron。
    # ⚠ 受管键必须显式输出——否则 Python 一写回就把生成的周期实例族链静默抹断。
    rec_id = str(d.get("recurring_id") or "").strip()
    if rec_id:
        lines.append(f"recurring_id: {yaml_scalar(rec_id)}")
    ctx_val = _as_list(d.get("context"))
    if ctx_val:
        lines.append(f"context: [{', '.join(yaml_scalar(x, in_flow=True) for x in ctx_val)}]")
    for k, v in unknown.items():
        if isinstance(v, list):
            lines.append(f"{k}: [{', '.join(yaml_scalar(x, in_flow=True) for x in v)}]")
        elif isinstance(v, dict):
            # 未知对象字段原样透传（少见，保持历史行为，不擅自改写用户手写内容）
            lines.append(f"{k}: {v}")
        else:
            lines.append(f"{k}: {yaml_scalar(v)}")
    lines += [
        "资源:",
        f"  资料: {yaml_scalar(ziliao)}",
        f"  工具: {tools}",
        "---",
        f"## 方案\n{plan}",
        f"## 结果记录\n{result}",
    ]
    if extra:
        lines.append(extra)
    return "\n".join(lines) + "\n"


def write_task_file(path, d):
    """原子写 + 滚动备份：临时文件 + os.replace。

    写入前把“状态”按 STATUS_ALIASES 归一（2026-10-21）：这是全站**唯一**落盘点，
    在这里挡比在每个调用方各抄一遍可靠。未识别的非法值不拦，只警告 —— 见 STATUS_ALIASES 注释。
    """
    if isinstance(d, dict) and "状态" in d:
        _st_raw = d.get("状态")
        _st_new = normalize_status(_st_raw)
        if _st_new != _st_raw:
            d = dict(d)
            d["状态"] = _st_new
        elif illegal_status(_st_new):
            sys.stderr.write(
                "⚠ 状态值“%s”不在白名单 %s 里（已照写；doctor/verify 会继续报）\n"
                % (_st_new, "/".join(STATUSES)))
    # 写入前备份已有文件
    if os.path.exists(path):
        _rotate_backup(path)
    tmp = path + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        f.write(render_task(d))
    # 读回验证
    with open(tmp, encoding="utf-8") as f:
        verify = f.read()
    if not verify:
        try:
            os.remove(tmp)
        except Exception:
            pass
        raise RuntimeError(f"Atomic write verification failed for {path}")
    os.replace(tmp, path)


# ---------- 任务书辅助（2026-11-11 · task-20261108-007~015 九张一批） ----------

# 凭证形状（卡 008：任务书脱敏）。**只认“形状”**，不做模糊的“包含 token 就遮” ——
# 那会把 `tokens.json` 这种文件名也打成 ***，把任务书毁掉。
_SECRET_PATTERNS = [
    (re.compile(r"\bsk-ant-[A-Za-z0-9_\-]{8,}"), None),
    (re.compile(r"\bsk-[A-Za-z0-9_\-]{12,}"), None),
    (re.compile(r"\bghp_[A-Za-z0-9]{20,}"), None),
    (re.compile(r"\bgho_[A-Za-z0-9]{20,}"), None),
    (re.compile(r"\bgithub_pat_[A-Za-z0-9_]{20,}"), None),
    (re.compile(r"\bAKIA[0-9A-Z]{16}\b"), None),
    (re.compile(r"(?i)\bbearer\s+[A-Za-z0-9\-._~+/]{12,}=*"), None),
    # 键名保留、只遮值：`api_key=xxxx` → `api_key=***`（这样 agent 还知道这里该放什么）
    (re.compile(r"(?i)\b(api[_-]?key|token|secret|password|passwd|pwd)\s*[:=]\s*[\"']?([A-Za-z0-9\-._~+/]{8,})"), 2),
]


def _redact_secrets(text):
    """把任务书里的凭证形状替换成 ***，返回 (新文本, 命中处数)。

    为什么必须做在 `_build_prompt` 的**返回值**上：任务书是要交给外部 agent 的上下文，
    卡正文 / 方针卡 / 附言里都可能粘过一条 `api_key=…`。一处漏掉，凭证就出了这台机器。
    只对**给外部的内容**做，不碰任务文件本身（卡里原文要留给人看）。
    """
    if not text:
        return text, 0
    hits = 0
    out = text
    for pat, keep_group in _SECRET_PATTERNS:
        def _sub(m, _keep=keep_group):
            nonlocal hits
            hits += 1
            if _keep and m.lastindex and m.lastindex >= _keep:
                return m.group(0)[:m.start(_keep) - m.start(0)] + "***"
            return "***"
        out = pat.sub(_sub, out)
    return out, hits


def _section_of(body, name):
    """取正文里 `## <name>` 小节的原文（到下一个标题为止）。取不到返回空串。

    为什么按小节而不是正则全篇扫：卡正文的小节是用户手写结构（`## 范围外`），
    全篇匹配会把“方案里提到范围外”也算成“写了范围外节”。
    """
    lines = str(body or "").replace("\r\n", "\n").split("\n")
    out = []
    inside = False
    head = re.compile(r"^#{1,6}\s*" + re.escape(str(name)))
    for line in lines:
        if not inside:
            if head.match(line):
                inside = True
            continue
        if re.match(r"^#{1,6}\s", line):
            break
        out.append(line)
    return "\n".join(out).strip()


def _task_kind(d):
    """任务类别：bug / review / design（认不出返回空串）。

    认法只有两个来源：`type` 字段与 `标签`。**不猜标题** —— 标题里带“修复”不等于 bug 卡，
    把普通卡当 bug 卡派出去会逼执行方去写一段无意义的复现命令。
    """
    tp = str(d.get("type") or "").strip().lower()
    tags = " ".join(str(x) for x in _as_list(d.get("标签"))).lower()
    if tp == "bug" or "bug" in tags or "缺陷" in tags:
        return "bug"
    if tp in ("review", "评审") or "评审" in tags or "review" in tags:
        return "review"
    if tp in ("design", "设计") or "设计" in tags or "design" in tags or "ui" in tags:
        return "design"
    return ""


def project_contract_exists(project_id):
    """本项目 repo 里有没有立项契约（done 体检用它决定要不要提醒“契约自报”）。

    ⚠ 必须进 cli.py 的显式导入清单 —— 那边是 `from tegula.core import (...)` 白名单，
      漏一个就是 NameError（历史事故：export/import 四条命令一直是死的）。
    """
    pid = str(project_id or "").strip()
    if not pid:
        return False
    for p in load_all_projects():
        if str(p.get("id") or "") == pid:
            repo = str(p.get("repo") or "").strip()
            if not repo:
                return False
            try:
                return os.path.exists(_contract_path(repo))
            except Exception:
                return False
    return False


def _clarify_of(d):
    """卡上声明的澄清卷名（与桌面 `shared/clarify.ts` 同一套认法，三种写法）。

    ① frontmatter `澄清:`（本文件写回的中文键）
    ② 正文 `## 澄清问卷` 下一行（问卷落卡写的形态，`<卷>（已批准）`）
    ③ 正文行内 `澄清问卷：<卷>`
    没有就返回空串 = 普通任务卡（不是“声明的卷是空的”）。
    """
    direct = str(d.get("澄清") or "").strip()
    if direct:
        return _clean_deck_name(direct)
    body = str(d.get("_body") or "").replace("\r\n", "\n")
    inside = False
    for line in body.split("\n"):
        if not inside:
            if re.match(r"^#{1,6}\s*澄清问卷", line):
                inside = True
            continue
        if re.match(r"^#{1,6}\s", line):
            break
        t = _clean_deck_name(line)
        if t:
            return t
    m = re.search(r"澄清问卷\s*[：:]\s*([^\s\n]+)", body)
    return _clean_deck_name(m.group(1)) if m else ""


def _clean_deck_name(raw):
    s = str(raw or "").strip()
    s = re.sub(r"^[-*+]\s*", "", s)
    s = re.sub(r"[（(]\s*已批准\s*[）)]", "", s)
    s = s.strip("「『\"'《》」』，。；;,")
    return s.strip()


def _project_for_deck(deck_name, md):
    """卷归属项目（与桌面 `questionnaires.ts#projectForDeck` 同一套认法）。

    先认卷面 `**项目**：xxx`；没有再拿 registry 里的项目名/id 去**卷名**里最长命中。
    为什么两种语言都要有：进队列闸要判“拿 A 项目的卷当 B 项目的依据”，
    只认前一种就会在“卷名里带项目名”的老卷上放过一串串项目。
    """
    m = re.search(r"^\*\*项目\*\*\s*[:：]?\s*(.+?)\s*$", str(md or ""), re.M)
    explicit = (m.group(1).strip() if m else "")
    if explicit:
        return explicit
    name = str(deck_name or "")
    best, best_score = "", 0
    try:
        projects = load_all_projects()
    except Exception:
        projects = []
    for p in projects:
        pid = str(p.get("id") or "").strip()
        pname = str(p.get("name") or pid).strip()
        for cand in (pname, pid):
            if len(cand) >= 2 and cand in name and len(cand) > best_score:
                best, best_score = pid, len(cand)
    return best


def _bank_open_questions(project):
    """题库里还没答（状态=待答）且与本项目相关（项目为空=全局）的题号。

    与桌面 `questionBank.ts#bankOf` 同口径：**项目为空的是全局题，对所有项目都算数**。
    解析失败**不当作“没有待答”**：直接抛给调用方（由它按“闸判不了”处理）——
    静默放行正是闸最容易变成装饰的方式。
    """
    bank = os.path.join(TASK_DIR, "question-bank.md")
    if not os.path.exists(bank):
        return []
    with open(bank, encoding="utf-8") as f:
        bank_md = f.read()
    want = str(project or "").strip()
    out = []
    for block in re.split(r"^##\s+", bank_md, flags=re.M)[1:]:
        head = block.split()
        bqid = head[0] if head else ""
        st = re.search(r"^-\s*状态\s*[:：]\s*(.+?)\s*$", block, re.M)
        if not st or st.group(1).strip() != "待答":
            continue
        pj = re.search(r"^-\s*项目\s*[:：]\s*(.*?)\s*$", block, re.M)
        entry_project = (pj.group(1).strip() if pj else "")
        relevant = (not entry_project) or (bool(want) and entry_project == want)
        if relevant:
            out.append(bqid)
    return out


def _queue_gate_reason(d):
    """进队列闸（2026-11-11 · 规格单 §3.1 第二个时点）的 Python 侧实现。

    与桌面 `data/qnGate.ts#gateForDeck` 同一套判据：
      ① 卷必须存在、能解析、有题；
      ② 不能有未答 / 跳过 / 反问（跳过 = 下次还问，反问 = 这题问错了）；
      ③ 不能整卷被否决/作废（等于没问）；
      ④ 必须已批准；
      ⑤ 题库里不能还有该项目的待答题（D-060）。
    返回空串 = 放行；非空 = 拒绝原因（原样打印给用户/agent）。

    ⚠ 为什么两种语言各写一遍：CLI 是 Python，三条写入口（GUI / MCP / CLI）没法共用同一份
      运行时实现。**判据必须逐条对齐**，所以 e2e-qn-queue-python 用同一批夹具跑两侧对比。
      没声明 `澄清` 的卡不拦（过渡口径，理由见桌面 `qnQueueGate.ts` 顶部）。
    """
    deck = _clarify_of(d)
    if not deck:
        return ""
    # 题目级澄清 `<卷>#<题号>`（问卷落卡写的形态，2026-11-11）：只判那一题。
    # 整卷判会把它锁死（其余题还挂着），不判又等于没闸 —— 两种澄清的差别见桌面 clarify.ts。
    _raw_deck = deck
    deck = deck.split("#")[0].strip()
    _qid = _raw_deck.split("#", 1)[1].strip() if "#" in _raw_deck else ""
    if not deck:
        return ""
    qdir = os.path.join(TASK_DIR, "questionnaires")
    md_path = os.path.join(qdir, deck + ".md")
    ans_path = os.path.join(qdir, deck + ".answers.json")
    if not os.path.exists(md_path):
        return f"进队列被拦：卡上声明的澄清卷《{deck}》不存在（{md_path}）—— 先出卷、答完、批准"
    try:
        with open(md_path, encoding="utf-8") as f:
            md = f.read()
    except Exception as e:
        return f"进队列被拦：读不到澄清卷《{deck}》（{e}）"
    qids = re.findall(r"^##\s+([A-Za-z]+\d+)\b", md, re.M)
    if not qids:
        return f"进队列被拦：卷《{deck}》一道题都没有 —— 空的不是澄清"
    answers, approved_at = {}, ""
    if os.path.exists(ans_path):
        try:
            with open(ans_path, encoding="utf-8") as f:
                obj = json.load(f)
            answers = obj.get("answers") if isinstance(obj.get("answers"), dict) else {}
            approved_at = str(obj.get("approvedAt") or "")
        except Exception:
            answers, approved_at = {}, ""
    # 项目归属（与桌面 gateForDeck 同一条，2026-11-11 评审抓到的缺口）：
    # 拿 A 项目的卷当 B 项目的依据，是这条闸最该拦的一种“看起来有卷”。
    _proj = (d.get("项目") or [""])
    _proj = str(_proj[0] if isinstance(_proj, list) and _proj else "").strip()
    _deck_proj = _project_for_deck(deck, md)
    if _proj and _deck_proj and _deck_proj != _proj:
        return f"进队列被拦：这卷属于「{_deck_proj}」，不是「{_proj}」—— 别拿别的项目的答案当依据"
    if not approved_at:
        return f"进队列被拦：卷《{deck}》还没批准 —— 草稿答案不算数，先点「批准并落库」"
    if _qid:
        if _qid not in qids:
            return f"进队列被拦：卷《{deck}》里没有题 {_qid} —— 卡上写的澄清题号对不上"
        _a = answers.get(_qid) or {}
        _kind = str(_a.get("kind") or "")
        _settled = _kind == "pick" or (_kind == "amend" and str(_a.get("text") or "").strip())
        if not _settled:
            _why = "还没答" if not _a else (
                "改一句但没写内容" if _kind == "amend" else f"答案是“{_kind}”")
            return f"进队列被拦：卷《{deck}》的 {_qid} 没有定下来的答案（{_why}）—— 先答这题并批准，再落卡"
        return ""
    open_ids, closed = [], 0
    for qid in qids:
        a = answers.get(qid)
        kind = str((a or {}).get("kind") or "")
        if kind in ("pick", "amend"):
            continue
        if kind in ("reject", "void"):
            closed += 1
            continue
        open_ids.append(qid)
    if closed == len(qids):
        return f"进队列被拦：卷《{deck}》全部被否决/作废 —— 等于没问，闸不开（真草稿不存在零含糊）"
    if open_ids:
        return (f"进队列被拦：卷《{deck}》还有 {len(open_ids)} 道没定（未答 / 跳过 / 反问）："
                + "、".join(open_ids) + " —— 答完并批准，再进队列")
    # 题库（D-060）：本项目还有待答旧题 → 闸不开。与桌面 openBank(want || deckProject) 同口径：
    # 项目为空的是**全局题**，对所有项目都算数。解析失败 fail-closed（不放行也不假装没题）。
    _target = _proj or _deck_proj
    try:
        pending = _bank_open_questions(_target)
    except Exception as e:
        return f"进队列被拦：题库（task-data/question-bank.md）读不出来（{e}）—— 判不了“有没有待答旧题”，先修题库"
    if pending:
        return (f"进队列被拦：题库里还有 {len(pending)} 道相关旧题没答："
                + "、".join(pending[:8]) + " —— 先答完（D-060：所有相关旧题都已答且无未决冲突才算过）")
    return ""



# ---------- 自然语言查询（搜索框语义解析） ----------
def parse_natural_query(q):
    """解析自然语言查询，返回过滤后的任务列表。

    支持语法：
      - 精确搜索：标题/标签/项目/id 匹配
      - 状态过滤：待办、进行中、待验收、完成、驳回
      - 优先级过滤：高/中/低
      - 标签过滤：#标签名
      - 项目过滤：@项目id
      - 时间：超时的、卡住的
      - 组合：待办 高、#bug 待办
    """
    q = (q or "").strip()
    if not q:
        return None, "查询为空"

    # 提取标签过滤
    tags = re.findall(r'#(\S+)', q)
    # 提取项目过滤
    projects = re.findall(r'@(\S+)', q)
    # 移除标签/项目标记后的剩余文本
    remaining = re.sub(r'[#@]\S+', '', q).strip()

    # 状态关键词（2026-11-24 K2：补第八个状态「已取消」）
    status_map = {
        "待办": "待办", "进行中": "进行中", "待验收": "待验收",
        "完成": "完成", "驳回": "驳回", "草稿": "草稿", "待审批": "待审批",
        "已取消": "已取消", "取消": "已取消",
    }
    # 优先级关键词
    prio_map = {"高": "高", "中": "中", "低": "低", "高优先级": "高", "中优先级": "中", "低优先级": "低"}

    # 从剩余文本中提取状态和优先级
    target_status = None
    target_prio = None
    for kw, val in status_map.items():
        if kw in remaining:
            target_status = val
            remaining = remaining.replace(kw, "").strip()
            break
    for kw, val in prio_map.items():
        if kw in remaining:
            target_prio = val
            remaining = remaining.replace(kw, "").strip()
            break

    # 特殊查询
    special = None
    if "超时" in remaining or "超期" in remaining:
        special = "timeout"
        remaining = remaining.replace("超时", "").replace("超期", "").strip()
    elif "卡住" in remaining or "阻塞" in remaining:
        special = "blocked"
        remaining = remaining.replace("卡住", "").replace("阻塞", "").strip()

    # 剩余文本作为标题模糊匹配
    title_q = remaining.strip()

    # 执行过滤
    tasks = load_tasks(view="active")

    # 标签过滤
    if tags:
        tasks = [t for t in tasks if all(tag in (t.get("标签") or []) for tag in tags)]

    # 项目过滤
    if projects:
        tasks = [t for t in tasks if all(p in (t.get("项目") or []) for p in projects)]

    # 状态过滤
    if target_status:
        tasks = [t for t in tasks if t.get("状态") == target_status]

    # 优先级过滤
    if target_prio:
        tasks = [t for t in tasks if t.get("优先级") == target_prio]

    # 特殊过滤
    if special == "timeout":
        tasks = [t for t in tasks if t.get("stale")]
    elif special == "blocked":
        tasks = [t for t in tasks if t.get("阻塞") and any(
            b for b in t.get("阻塞", [])
            if locate_task(b) and parse_task(locate_task(b)) and parse_task(locate_task(b)).get("状态") not in _CLOSED_STATUSES
        )]

    # 标题模糊匹配
    if title_q:
        tasks = [t for t in tasks if title_q.lower() in (t.get("标题") or "").lower()
                 or title_q.lower() in (t.get("id") or "").lower()]

    return tasks, None


def load_tasks(project=None, view="active"):
    if view == "archive":
        base = os.path.join(TASK_DIR, "archive")
    elif view == "trash":
        base = os.path.join(TASK_DIR, ".trash")
    else:
        base = TASK_DIR
    tasks = []
    if not os.path.isdir(base):
        return tasks
    # ⚠ 口径与 `scripts/converge.py::collect` 同一本账（2026-12-10 卡 ff627358）：
    #   只数根目录 *.md，跳过 `_` 开头的模板/索引；archive/.trash 不混进来。
    for fn in sorted(os.listdir(base)):
        if not fn.endswith(".md") or fn.startswith("_"):
            continue
        full = os.path.join(base, fn)
        if os.path.isfile(full):
            d = parse_task(full)
            if d:
                if project and project not in (d.get("项目") or []):
                    continue
                # 最近更新时间：取自文件 mtime，不改 md 数据格式。
                try:
                    d["mtime"] = int(os.path.getmtime(full))
                except Exception:
                    d["mtime"] = 0
                # 乐观锁版本号：frontmatter 更新 优先，旧文件回退 mtime
                if not str(d.get("更新") or "").strip():
                    d["更新"] = str(d["mtime"])
                # 超时徽章（自动化规则 rule-2）：进行中超阈值未回写，下发实际小时数供卡片告警
                _th = timeout_badge_hours(d)
                if _th is not None:
                    try:
                        d["stale"] = int((time.time() - float(d.get("派活时间"))) / 3600)
                    except (TypeError, ValueError):
                        d["stale"] = int(_th)
                # 派单任务书随 payload 下发：GUI 确认弹窗展示真实指令（仅未终态任务）
                if str(d.get("状态") or "") not in _CLOSED_STATUSES:
                    try:
                        info_p, _errp = prepare_dispatch(d.get("id", ""))
                        d["prompt"] = (info_p or {}).get("prompt", "")
                    except Exception:
                        d["prompt"] = ""
                tasks.append(d)
    return tasks


def _all_task_dirs():
    return [TASK_DIR,
            os.path.join(TASK_DIR, "archive"),
            os.path.join(TASK_DIR, ".trash")]


# ---------- 依赖/阻塞（文件即数据：只扫文件，零新状态、零双向索引）----------
def locate_task(tid):
    """跨 活跃/归档/回收站 定位任务文件；找不到返回 None。"""
    for base in _all_task_dirs():
        fn = os.path.join(base, tid + ".md")
        if os.path.exists(fn):
            return fn
    return None


def blockers_of(tid):
    """谁阻塞了 tid：读 tid 的 阻塞 列表，过滤掉已终态（完成/驳回）或已归档的前置。
    返回 [{id, 状态, 标题}, ...]，空列表 = 无阻塞。"""
    fn = locate_task(tid)
    d = parse_task(fn) if fn else None
    if not d:
        return []
    out, seen = [], set()
    for dep in [str(x).strip() for x in (d.get("阻塞") or []) if str(x).strip()]:
        if dep in seen:
            continue
        dep_fn = locate_task(dep)
        dd = parse_task(dep_fn) if dep_fn else None
        if dd is None:
            continue
        if (dd.get("状态") in _CLOSED_STATUSES
                or os.path.dirname(dep_fn) in (os.path.join(TASK_DIR, "archive"),
                                               os.path.join(TASK_DIR, ".trash"))):
            continue
        seen.add(dep)
        out.append({"id": dep, "状态": dd.get("状态") or "?", "标题": (dd.get("标题") or "")[:40]})
    return out


TASKFN = re.compile(r"^task-\d{8}-\d{3}\.md$")   # task-data 根目录还住着简报/清单等非任务 md


def find_blockers(tid):
    """谁引用了 tid（下游）：跨 活跃/归档/回收站 扫描各任务的 阻塞 字段。
    用于 done 回写后的解锁提示。返回 [{id, 状态, 标题}, ...]。"""
    out = []
    for base in _all_task_dirs():
        if not os.path.isdir(base):
            continue
        for fn0 in sorted(os.listdir(base)):
            if not TASKFN.match(fn0) or fn0[:-3] == tid:
                continue
            dd = parse_task(os.path.join(base, fn0))
            if dd and tid in [str(x).strip() for x in (dd.get("阻塞") or [])]:
                out.append({"id": dd.get("id") or fn0[:-3], "状态": dd.get("状态") or "?",
                            "标题": (dd.get("标题") or "")[:40]})
    return out


def gen_id():
    """取当日最大序号 +1，且跨 活跃/归档/回收站 三个目录查重（防还原/复用后碰撞覆盖）。"""
    today = datetime.date.today().strftime("%Y%m%d")
    prefix = f"task-{today}-"
    n = 0
    pat = re.compile(r"^task-%s-(\d{3,})\.md$" % today)
    for base in _all_task_dirs():
        if not os.path.isdir(base):
            continue
        for fn in os.listdir(base):
            m = pat.match(fn)
            if m:
                n = max(n, int(m.group(1)))
    tid = f"{prefix}{n + 1:03d}"
    # 极端兜底：理论上不会触发，万一仍撞则跳号
    while any(os.path.exists(os.path.join(b, tid + ".md")) for b in _all_task_dirs()):
        n += 1
        tid = f"{prefix}{n + 1:03d}"
    return tid


# ---------- 编辑 API 后端 ----------
def _now_ts():
    """秒级 unix 时间戳（人类可读，用于 创建/更新 展示）。
    注意：秒级精度不足以做乐观锁版本——同一秒内两次写入会撞成同值，
    锁会形同虚设。版本号请用 _bump_version()。"""
    return str(int(time.time()))


def _bump_version(prev):
    """乐观锁版本号：单调递增的秒级时间戳。

    同秒内连续写入时 +1，保证“每次写入都产生新版本”。
    这是同秒并发下版本不撞车的唯一防线（历史缺陷：两次勾选落在同一秒，
    版本相同 → 第二次写入被误判为"版本匹配"而静默覆盖）。
    """
    try:
        p = int(str(prev or "").strip() or 0)
    except (TypeError, ValueError):
        p = 0
    now = int(time.time())
    return str(now if now > p else p + 1)


def _task_version(d, path=None):
    """任务版本号：frontmatter 更新 字段优先，为空回退文件 mtime。
    载入（tasks.json payload）与写前校验必须同源，否则会出现假冲突。"""
    v = ((d or {}).get("更新") or "").strip()
    if v:
        return v
    if path:
        try:
            return str(int(os.path.getmtime(path)))
        except Exception:
            pass
    return "0"


def _mtime_guard(fn, fields):
    """乐观锁：expected_update（版本字段，优先）或 expected_mtime（mtime 兑底）
    与当前不符则拒绝写入。返回 None=通过；字符串=拒绝原因。"""
    eu = fields.get("expected_update")
    if eu not in (None, ""):
        d_now = parse_task(fn)
        cur = _task_version(d_now, fn)
        if str(eu) != cur:
            return "update-conflict：任务已被其他方更新（版本不符），请刷新后重试"
        return None
    em = fields.get("expected_mtime")
    if em in (None, ""):
        return None
    try:
        cur = int(os.path.getmtime(fn))
    except Exception:
        cur = 0
    try:
        em = int(em)
    except (TypeError, ValueError):
        return "bad expected_mtime"
    if cur != em:
        return "mtime-conflict：文件已被其他方更新，请刷新后重试"
    return None


def api_edit(id, fields):
    fn = os.path.join(TASK_DIR, id + ".md")
    if not os.path.exists(fn):
        return False, "not found"
    guard = _mtime_guard(fn, fields)
    if guard:
        return False, guard
    d = parse_task(fn)
    if d is None:
        return False, "parse fail"
    # ⚠ 进队列闸要比的是“**改之前**的状态”。这里先存一份 —— 2026-11-11 第一版把它写成
    #   `if 新状态==待办 and d['状态']!=待办`，但下面那个白名单循环**已经把 d['状态'] 改掉了**，
    #   条件恒为假 → CLI/看板这条闸从来没生效过（评审当场抓到；当时 e2e 只测纯函数所以是绿的）。
    #   现在另有一组“真走 api_edit”的断言，防止再写成死闸。
    _old_status = str(d.get("状态") or "")
    # ⚠ 这是一张**硬编码白名单**，漏一个键就是静默丢弃（api_edit 返回 ok 但字段没写）。
    #   2026-10-22 加认领时踩过一次：claim_task 写"成功"，重读却读不到 —— 因为
    #   认领人/认领时间不在这张表里。**加受管键必须同步这里**，否则 CLI 报成功、盘上没变。
    for k in ["标题", "状态", "批次", "截止", "优先级", "阻塞", "附言", "来源", "指派", "验收",
              "派活时间", "认领人", "认领时间", "归因", "澄清"]:
        if k in fields and fields[k] is not None:
            d[k] = fields[k]
    if isinstance(fields.get("项目"), list):
        d["项目"] = fields["项目"]
    if isinstance(fields.get("标签"), list):
        d["标签"] = [str(x).strip() for x in fields["标签"] if str(x).strip()]
    if isinstance(fields.get("方案"), list):
        d["方案"] = fields["方案"]
    if "结果记录" in fields:
        d["结果记录"] = fields["结果记录"]
    if isinstance(fields.get("验收清单"), list):
        d["验收清单"] = [str(x).strip() for x in fields["验收清单"] if str(x).strip()]
    # 进队列闸（2026-11-11 · 规格单 §3.1 第二个时点）：CLI 也是一条写入口，
    # 不在这里拦就等于“CLI 能绕过 GUI/MCP 的闸”。判据与桌面同一套（_queue_gate_reason）。
    # 判的是**写完之后**的卡（同一次调用里可能同时补了 `澄清`），所以放在白名单赋值之后。
    if str(d.get("状态") or "") == "待办" and _old_status != "待办":
        _why = _queue_gate_reason(d)
        if _why:
            return False, _why
    if "cron" in fields:
        d["cron"] = fields["cron"]
    if isinstance(fields.get("context"), list):
        d["context"] = [str(x).strip() for x in fields["context"] if str(x).strip()]
    res = d.get("资源", {}) if isinstance(d.get("资源"), dict) else {}
    if "资源资料" in fields:
        res["资料"] = fields["资源资料"]
    if isinstance(fields.get("资源工具"), list):
        res["工具"] = fields["资源工具"]
    d["资源"] = res
    # 时间戳：创建 只补缺，更新 每次写入都打（乐观锁版本源，同秒递增防撞车）
    if not str(d.get("创建") or "").strip():
        d["创建"] = _now_ts()
    d["更新"] = _bump_version(d.get("更新"))
    # 自动化规则（P2）：仅在方案被改动时评估“方案全完成 → 待验收”
    fired = []
    if isinstance(fields.get("方案"), list):
        fired = evaluate_rules(d, "field_change", {"id": id})
    write_task_file(fn, d)
    if fired:
        log_activity("rule", id, "、".join(fired))
    return True, ("ok|已触发规则：" + "、".join(fired)) if fired else "ok"


def api_review(id, verdict, reason=""):
    """验收裁决（看板验收按钮 / CLI 共用）：仅“待验收”任务可操作。
    accept → 完成；reject → 驳回，理由必填并追加进结果记录留痕（验收可追溯）。
    乐观锁同 api_edit：调用方带 expected_update / expected_mtime 则先校验。"""
    fn = os.path.join(TASK_DIR, id + ".md")
    if not os.path.exists(fn):
        return False, "not found"
    d = parse_task(fn)
    if d is None:
        return False, "parse fail"
    if d.get("状态") != "待验收":
        return False, f"当前状态为“{d.get('状态') or '未知'}”，仅“待验收”可验收"
    verdict = (verdict or "").strip()
    if verdict == "accept":
        # 阶段门控：验收清单检查
        checklist = d.get("验收清单") or []
        if checklist:
            unmet = [item for item in checklist if not str(item).strip().startswith(("[x]", "[X]", "✓", "✅"))]
            if unmet:
                unmet_str = "、".join(str(u) for u in unmet[:5])
                return False, f"验收清单有 {len(unmet)} 项未通过（{unmet_str}），请先完成或更新验收清单"
        d["状态"] = "完成"
    elif verdict == "reject":
        reason = (reason or "").strip()
        if not reason:
            return False, "驳回理由必填（写入结果记录，留痕可追溯）"
        d["状态"] = "驳回"
        prev = (d.get("结果记录") or "").strip()
        ts = datetime.datetime.now().strftime("%Y-%m-%d %H:%M")
        line = f"[{ts}] 验收驳回：{reason}"
        d["结果记录"] = (prev + "\n" + line).strip() if prev else line
    else:
        return False, "verdict 必须是 accept 或 reject"
    d["更新"] = _bump_version(d.get("更新"))
    write_task_file(fn, d)
    log_activity("验收" + ("通过" if verdict == "accept" else "驳回"), id,
                 reason if verdict == "reject" else "")
    return True, "ok"


# ---------- 阶段门控（gate）：验收清单管理 ----------
#
# 2026-11-11（卡 task-20261108-010）：**门控状态落盘**。
#   此前 `_GATES` 是纯内存字典 → 进程一退（看板 90s 自退、CLI 跑完就结束）全丢，
#   而 `gate_list` 还照样返回空列表，看起来像“没有闸”，实际是“闸丢了”。
#   两个选项里选了落盘（另一个是“在文档里写明 gate 不承重”）：
#   因为 MCP 已经把 gate_open / gate_check / gate_list 暴露给 agent，一旦它被当成真闸用，
#   “重启即失效”就是假绿灯 —— 比多一个 json 文件危险得多。
#   落点 `task-data/.gates.json`（使用数据，不入 git），原子写；**坏文件静默回退空表**：
#   门控是临时态，不该因为一个坏文件让整个 CLI 起不来。
#   ⚠ 另：派活体检**不要**复用 gate —— 那条路现在是纯函数 `_dispatch_precheck`，不依赖任何进程内状态。
_GATES = {}  # 门控状态 {gate_id: {title, items, status, conclusion}}
_GATES_SRC = None  # 已从哪个数据根载入（切数据目录时重载）


def _gates_path():
    return os.path.join(TASK_DIR, ".gates.json")


def _gates_ready():
    global _GATES, _GATES_SRC
    if _GATES_SRC == TASK_DIR:
        return
    _GATES_SRC = TASK_DIR
    try:
        with open(_gates_path(), encoding="utf-8") as f:
            obj = json.load(f)
        _GATES = obj if isinstance(obj, dict) else {}
    except Exception:
        _GATES = {}


def _save_gates():
    """原子写门控状态；写不进去不抛（闸的价值在判定，不在持久化本身）。"""
    try:
        p = _gates_path()
        os.makedirs(os.path.dirname(p), exist_ok=True)
        tmp = p + ".tmp"
        with open(tmp, "w", encoding="utf-8") as f:
            json.dump(_GATES, f, ensure_ascii=False, indent=2)
        os.replace(tmp, p)
    except Exception:
        pass


def gate_open(gate_id, title, items=None, stage=None):
    """创建验收门。items 为验收项列表，每项为字符串。"""
    if not gate_id or not isinstance(gate_id, str):
        return False, "gate_id 必须是非空字符串"
    _gates_ready()
    _GATES[gate_id] = {
        "title": title or gate_id,
        "items": items or [],
        "stage": stage,
        "status": "open",
        "conclusion": None,
        "created_at": _now_ts(),
    }
    _save_gates()
    return True, f"gate {gate_id} opened"


def gate_check(gate_id, items):
    """检查验收门。items 为完整验收项列表，每项为 met/unmet/n/a + evidence。"""
    _gates_ready()
    g = _GATES.get(gate_id)
    if not g:
        return False, f"gate {gate_id} not found", None
    if g["status"] == "closed":
        return False, f"gate {gate_id} is closed", None
    if not items:
        return False, "items 不能为空", None
    unmet = [i for i in items if i.get("status") == "unmet"]
    if unmet:
        g["status"] = "blocked"
        g["conclusion"] = "blocked"
        _save_gates()
        unmet_names = "、".join(i.get("name", "?") for i in unmet[:5])
        return True, f"BLOCKED: {len(unmet)} 项未通过（{unmet_names}）", g
    g["status"] = "passed"
    g["conclusion"] = "passed"
    _save_gates()
    return True, "PASSED", g


def gate_list():
    """列出所有验收门。"""
    _gates_ready()
    return list(_GATES.values())


def gate_close(gate_id, reason=""):
    """关闭验收门。"""
    _gates_ready()
    g = _GATES.get(gate_id)
    if not g:
        return False, f"gate {gate_id} not found"
    g["status"] = "closed"
    g["conclusion"] = "closed"
    _save_gates()
    return True, f"gate {gate_id} closed"


# ---------- 决策卡（2026-10-12；方案卡：AI 规划功能）----------
# 定下来的事当场记成卡：事情 + 哪天定的 + 还作不作数 + 出处。
# 单文件节式（task-data/decisions.md），与哨兵防遗忘台账四字段同构——整表直灌零转换。
# 有意不挂任务状态机：决策不流转（不是待办），只有 有效/已撤销/已合并 三态。
# 2026-10-14（暮雨“说中文”）：三态由 作数/已作废/已并入 改为 有效/已撤销/已合并；
#   老值**读取时归一**（_LEGACY_DECISION_ALIASES），新写入一律新值。
#   与桌面端 desktop/src/main/data/decisions.ts 的 DECISION_STATUSES 逐字一致（判据 check-decisions.py）。

DECISIONS_PATH = os.path.join(TASK_DIR, "decisions.md")
#: 决策卡的状态（**顺序有意义**：待审批排第一，因为它是唯一由 agent 落下的那一档）。
#:
#: 2026-11-24 加第四个值「待审批」（2026-11-23 问卷 K1 拍板）：
#:
#:   > 「审批就不该走任务卡，不要什么都混进任务卡里面。**决策应该有自己的审批入口。**」
#:
#: 背景：决策的 MCP 写口 `decision_record` 是 2026-11-03 **明确移除**的，当初留的理由是
#: 「要开口必须先有『AI 只能落待审批』的设计，不在这一刀里顺手破」。
#: 现在那个设计就是这个状态：
#:   · agent 只能写「待审批」——**不能写「有效」**，转正是用户点（REV-005 边界②）；
#:   · 待审批的决策**不进** `load_decisions` 的有效清单，agent 开工读不到它
#:     （读不到未获批准的规矩，比读到假规矩安全）；
#:   · 用户点「通过」→ 有效，点「驳回」→ 已撤销（留痕，不删）。
# 2026-12-13（S-02 ADR 第一刀）：五态 + 兼容旧值。`已合并` 保留给历史数据。
DECISION_STATUSES = ("待审批", "有效", "已撤销", "已过期", "已取代", "已合并")
#: 决策刚被 agent 提议时的那一档 —— 唯一允许 agent 直接写的值
DECISION_PENDING = "待审批"
#: 老值 → 新值（只读兼容，不写回）
_LEGACY_DECISION_ALIASES = {"作数": "有效", "已作废": "已撤销", "已并入": "已合并"}
#: agent 提交决策时**一律**被改写成这个状态（不管它想写什么）
_DECISION_AGENT_STATUSES = frozenset({DECISION_PENDING})

_DEF_DEC_HEADER = "# 决策记录（决策卡）\n\n> 定下来的事都在这——谁定的、哪天定的、还作不作数。状态：待审批 / 有效 / 已撤销 / 已合并。\n"


def _normalize_decision_status(raw):
    """归一三态：新值原样、老值翻译、空值给默认、其它非法值原样（交给白名单报错）。"""
    s = str(raw or "").strip()
    if not s:
        return "有效"
    if s in DECISION_STATUSES:
        return s
    return _LEGACY_DECISION_ALIASES.get(s, s)


def _decision_id(items):
    """D-001 式递增；已用号跳过。"""
    n = 0
    for it in items:
        m = re.match(r"^D-(\d+)$", str(it.get("id", "")))
        if m:
            n = max(n, int(m.group(1)))
    return f"D-{n + 1:03d}"


def _load_legacy_decisions():
    """解析 decisions.md → list[dict]（id/内容/日期/状态/项目/出处/备注/更新/生效范围/落地）。
    文件不存在返回 []（首次记录时创建）；坏行宽容跳过，不让一张坏卡拖死整个视图。
    状态列过 _normalize_decision_status：老值（作数/已作废/已并入）当场翻成新值。

    2026-11-23 两处「读时归一」（都只读兼容，下一次写盘即自愈）：
      ① **生效范围**：问卷落卡一直把 ` 生效范围：本卷` 拼在**内容标题**里（102/155 条），
         于是"这条决策管到哪儿"变成正文的一部分 —— 比对、去重、喂给 agent 时都得各自再剥一遍
         （`shared/convergence.ts` 就写着一条专门剥它的正则）。现在读时摘成独立字段。
      ② **落地**：对账做不下去的根因是决策卡不记"落到了哪"（145 条里 142 条不点名任何实体）。
         新字段 `落地:` 只读不强制 —— 老卡没有它就是空串，`待补` 不会被伪造成"已落地"。
    """
    if not os.path.exists(DECISIONS_PATH):
        return []
    items = []
    try:
        with open(DECISIONS_PATH, encoding="utf-8") as f:
            text = f.read()
    except OSError:
        return []
    cur = None
    last_kv = None
    for line in text.splitlines():
        m = re.match(r"^##\s+(D-\d+(?:-\d+)?)\s+(.*)$", line.strip())
        if m:
            if cur is not None:
                items.append(cur)
            title, scope = _split_scope_from_title(m.group(2).strip())
            cur = {"id": m.group(1), "内容": title, "日期": "", "状态": "有效", "项目": "",
                   "出处": "", "备注": "", "更新": "", "生效范围": scope, "落地": "",
                   "取代": "", "被取代": "", "修正": "", "被修正": "",
                   "修正部分": "", "被修正部分": ""}
            last_kv = None
            continue
        if cur is None:
            continue
        kv = re.match(r"^-\s+(日期|状态|项目|出处|备注|更新|生效范围|落地|取代|被取代|修正|被修正|修正部分|被修正部分)\s*[:：]\s*(.*)$", line.strip())
        if kv:
            cur[kv.group(1)] = _normalize_decision_status(kv.group(2)) if kv.group(1) == "状态" else kv.group(2).strip()
            last_kv = kv.group(1)
            continue
        # 续行：备注多行的第二行起（渲染时裸行），拼回上一字段
        s = line.strip()
        if s and last_kv:
            cur[last_kv] = (cur.get(last_kv, "") + "\n" + s).strip()
    if cur is not None:
        items.append(cur)
    return items


# `task-data/决定.md`（2026-12-10 起用户手写的新格式）与 legacy `decisions.md` 是**两份文件**。
# 2026-12-13 前 Python/桌面只读 legacy，用户写的 D-20261210-02“已有入口全保留，只新增”
# 根本没进开工上下文 —— 这里接上，并且新文件同 id 优先。
NEW_DECISIONS_PATH = os.path.join(TASK_DIR, "决定.md")


def _is_new_decision_id(did):
    return re.fullmatch(r"D-\d{8}-\d+", str(did or "").strip()) is not None


def _load_new_decisions():
    """解析 决定.md（标题 + **选** / **弃** / **怎么验** / **什么条件下改** / **出处** / **项目**）。"""
    if not os.path.exists(NEW_DECISIONS_PATH):
        return []
    items = []
    try:
        with open(NEW_DECISIONS_PATH, encoding="utf-8") as f:
            text = f.read()
    except OSError:
        return []
    cur = None
    last_key = ""
    for line in text.splitlines():
        s = line.strip()
        m = re.match(r"^##\s+(D-\d{8}-\d+)\s*·\s*(.*)$", s)
        if m:
            if cur is not None:
                items.append(cur)
            did = m.group(1)
            cur = {
                "id": did, "内容": m.group(2).strip(),
                "日期": f"{did[2:6]}-{did[6:8]}-{did[8:10]}",
                "状态": "有效", "项目": "fangcun-base", "出处": "", "备注": "",
                "更新": "", "生效范围": "", "落地": "", "取代": "", "被取代": "",
                "修正": "", "被修正": "", "修正部分": "", "被修正部分": "",
            }
            last_key = ""
            continue
        if cur is None:
            continue
        kv = re.match(r"^-\s+\*\*(选|弃|怎么验|什么条件下改|出处|项目)\*\*\s*[:：]\s*(.*)$", s)
        if kv:
            key, val = kv.group(1), kv.group(2).strip()
            if key == "出处":
                cur["出处"] = val
            elif key == "项目":
                cur["项目"] = val or cur["项目"]
            else:
                cur["备注"] = (cur["备注"] + "\n" if cur["备注"] else "") + key + "：" + val
            last_key = key
            continue
        if s and last_key:
            if last_key == "出处":
                cur["出处"] = (cur["出处"] + "\n" + s).strip()
            elif last_key != "项目":
                cur["备注"] = (cur["备注"] + "\n" + s).strip()
    if cur is not None:
        items.append(cur)
    return items


def load_decisions():
    """统一读口：legacy decisions.md + 新 决定.md 合并；同 id 新文件优先。"""
    merged = {}
    for it in _load_legacy_decisions():
        merged[it["id"]] = it
    for it in _load_new_decisions():
        merged[it["id"]] = it
    return sorted(merged.values(), key=lambda x: (x.get("日期", ""), x.get("id", "")))


#: 内容标题末尾的 `生效范围：X`（问卷落卡把范围拼进了标题，102/155 条是这么写的）
_RE_SCOPE_TAIL = re.compile(r"\s*生效范围\s*[:：]\s*(.+?)\s*$")


def _split_scope_from_title(title):
    """`Q1：A. … 生效范围：本卷` → (`Q1：A. …`, `本卷`)。

    只在**末尾**认。正文中间出现"生效范围"是句子的一部分，不能摘
    （摘错了决策内容就残缺，那比多一个字段坏得多）。
    与 TS 侧 `splitScopeFromTitle`（desktop/src/main/data/decisions.ts）逐字同口径。
    """
    t = str(title or "").strip()
    m = _RE_SCOPE_TAIL.search(t)
    if not m:
        return (t, "")
    head = t[:m.start()].strip()
    # 摘完空了就整句留原样（宁可范围漏摘，不许内容变空）
    if not head:
        return (t, "")
    return (head, m.group(1).strip())


def _render_decisions(items):
    lines = [_DEF_DEC_HEADER]
    for it in items:
        lines.append(f"## {it['id']} {it.get('内容', '')}")
        lines.append(f"- 日期: {it.get('日期', '')}")
        lines.append(f"- 状态: {it.get('状态', '有效')}")
        if it.get("项目"):
            lines.append(f"- 项目: {it['项目']}")
        # 生效范围：老卡没有就不写行（不凭空造 `本卷` —— 那是替用户改口径）
        if it.get("生效范围"):
            lines.append(f"- 生效范围: {it['生效范围']}")
        # 落地：`task-xxx` / `commit:xxx` / `不做(理由)`。空 = 还没人对过账，不是"已落地"。
        if it.get("落地"):
            lines.append(f"- 落地: {it['落地']}")
        # ADR 双向链接：空就不写行（老记录不改正文，只在真正发生取代时写）
        if it.get("取代"):
            lines.append(f"- 取代: {it['取代']}")
        if it.get("被取代"):
            lines.append(f"- 被取代: {it['被取代']}")
        if it.get("修正"):
            lines.append(f"- 修正: {it['修正']}")
        if it.get("被修正"):
            lines.append(f"- 被修正: {it['被修正']}")
        if it.get("修正部分"):
            lines.append(f"- 修正部分: {it['修正部分']}")
        if it.get("被修正部分"):
            lines.append(f"- 被修正部分: {it['被修正部分']}")
        lines.append(f"- 出处: {it.get('出处', '')}")
        if it.get("备注"):
            lines.append(f"- 备注: {it['备注']}")
        if it.get("更新"):
            lines.append(f"- 更新: {it['更新']}")
        lines.append("")
    return "\n".join(lines) + "\n"


def save_decisions(items):
    """原子写（tmp + os.replace + 读回验证），与 write_task_file 同模式。"""
    # 2026-12-13：`决定.md` 是用户手写的人工决定，方寸只读。绝不能把它们抄进 legacy
    # `decisions.md` —— 否则同一决定出现两份，且旧记录被静默改写（违反 D2=A）。
    items = [it for it in items if not _is_new_decision_id(it.get("id", ""))]
    os.makedirs(TASK_DIR, exist_ok=True)
    tmp = DECISIONS_PATH + ".tmp"
    content = _render_decisions(items)
    with open(tmp, "w", encoding="utf-8") as f:
        f.write(content)
    with open(tmp, encoding="utf-8") as f:
        if not f.read():
            os.remove(tmp)
            raise RuntimeError("decision atomic write verification failed")
    os.replace(tmp, DECISIONS_PATH)
    return True


def decision_add(内容, 日期=None, 状态="有效", 项目="", 出处="", 备注="", 生效范围="", 落地=""):
    """记一条决策。状态白名单校验（老值先归一）；同内容+同日期幂等（返回已有 id，不重复记）。
    返回 (ok, id_or_error)。

    2026-11-23 补两个入参：
      `生效范围` —— 问卷落卡一直把它拼在内容末尾（`… 生效范围：本卷`），现在先拆出来存独立字段。
      `落地`     —— `task-xxx` / `commit:xxx` / `不做(理由)`。**不传就是空串**（= 还没对过账），
                    绝不给默认值：默认值会让"没核过"看起来像"核过了"。
    """
    内容 = (内容 or "").strip()
    if not 内容:
        return False, "决策内容为空"
    # 兼容：调用方（老脚本 / 人手里的命令）仍可能把范围拼在内容里
    if not 生效范围:
        内容, 生效范围 = _split_scope_from_title(内容)
    状态 = _normalize_decision_status(状态)
    if 状态 not in DECISION_STATUSES:
        return False, f"状态必须是 {'/'.join(DECISION_STATUSES)}，收到：{状态}"
    日期 = (日期 or datetime.date.today().isoformat()).strip()
    items = load_decisions()
    for it in items:
        if it.get("内容") == 内容 and it.get("日期") == 日期:
            return True, f"{it['id']}（已存在，未重复记）"
    did = _decision_id(items)
    items.append({
        "id": did, "内容": 内容, "日期": 日期, "状态": 状态,
        # ⚠ 项目**原样存用户写的**，不做 id 归一（2026-11-23 定）。
        #   归一读侧做就够了：`项目: 绒花墨坊` 现在能被 `project-2` 查到，
        #   而把它悄悄改写成 `project-2` 是替用户改数据 —— 且既有断言
        #   「项目已落盘」「旧条目无项目可兼容」正是盯这个，改了就是真回归。
        "项目": (项目 or "").strip(),
        "生效范围": (生效范围 or "").strip(),
        "落地": (落地 or "").strip(),
        "出处": (出处 or "").strip(), "备注": (备注 or "").strip(), "更新": _now_ts(),
        "取代": "", "被取代": "",
        "修正": "", "被修正": "", "修正部分": "", "被修正部分": "",
    })
    items.sort(key=lambda x: (x.get("日期", ""), x.get("id", "")))
    save_decisions(items)
    return True, did


def decision_set_status(did, 状态, 备注=None):
    """改决策状态（有效→已撤销/已合并 等）。备注非空时追加进备注（换行拼接，不覆盖）。
    入参状态先归一：老值（作数/已作废/已并入）也接。"""
    if _is_new_decision_id(did):
        return False, "这条决定写在 task-data/决定.md（人工维护），方寸只读；请在原文件里改，避免两处各写一份。"
    状态 = _normalize_decision_status(状态)
    if 状态 not in DECISION_STATUSES:
        return False, f"状态必须是 {'/'.join(DECISION_STATUSES)}，收到：{状态}"
    if 状态 == "已取代":
        return False, "“已取代”要指明被哪条取代：用 decision_supersede(old_id, new_id)。"
    items = load_decisions()
    for it in items:
        if it.get("id") == did:
            it["状态"] = 状态
            if 备注 and 备注.strip():
                it["备注"] = (it.get("备注", "") + "\n" + 备注.strip()).strip()
            it["更新"] = _now_ts()
            save_decisions(items)
            return True, f"{did} → {状态}"
    return False, f"决策卡 {did} 不存在"


def decision_supersede(old_id, new_id):
    """S-02 ADR：old 被 new 取代，**两头都写**：
    old 状态→已取代、被取代→new；new 取代→old（可多条，逗号分隔）。正文不改。"""
    old = str(old_id or "").strip()
    fresh = str(new_id or "").strip()
    if not old or not fresh:
        return False, "old_id / new_id 都要给"
    if old == fresh:
        return False, "不能自己取代自己"
    if _is_new_decision_id(old) or _is_new_decision_id(fresh):
        return False, "决定.md 里的人工决定只读；取代关系请在原文件里写。"
    items = load_decisions()
    a = next((it for it in items if it.get("id") == old), None)
    b = next((it for it in items if it.get("id") == fresh), None)
    if a is None:
        return False, f"决策卡 {old} 不存在"
    if b is None:
        return False, f"决策卡 {fresh} 不存在"
    if a.get("被取代"):
        return False, f"{old} 已经被 {a['被取代']} 取代；要再取代，请取代最新那条。"
    if b.get("状态") == "已取代":
        return False, f"{fresh} 本身已被取代，应该用它后面那条。"
    if b.get("被取代") == old:
        return False, f"会成环：{fresh} 已经被 {old} 取代。"
    # 环：从 new 沿“取代”链往上走，走回 old 就成环
    stack = [fresh]
    seen = set()
    while stack:
        cur = str(stack.pop())
        if cur == old:
            return False, f"会成环：{fresh} 已经（间接）取代了 {old}"
        if cur in seen:
            continue
        seen.add(cur)
        node = next((it for it in items if it.get("id") == cur), None)
        if node and node.get("取代"):
            stack.extend([x.strip() for x in str(node["取代"]).split(",") if x.strip()])
    a["状态"] = "已取代"
    a["被取代"] = fresh
    a["更新"] = _now_ts()
    lst = [x.strip() for x in str(b.get("取代", "")).split(",") if x.strip()]
    if old not in lst:
        lst.append(old)
    b["取代"] = ",".join(lst)
    b["更新"] = a["更新"]
    save_decisions(items)
    return True, f"{old} 已被 {fresh} 取代（两头已写）"


def decision_amend(old_id, new_id, part):
    """S-02 amended：部分推翻。状态不变（旧决定仍是有效），只写两头指针与“哪一部分”。
    旧：被修正→new、被修正部分→part；新：修正→old、修正部分→part。正文不改。

    与 supersede 的区别：supersede 整条作废（状态=已取代），amend 只推翻一部分。
    出向/入向各存一份 part，链条（A 被 B 修正、B 又被 C 修正）不会互相覆盖。
    """
    old = str(old_id or "").strip()
    fresh = str(new_id or "").strip()
    scope = str(part or "").strip()
    if not old or not fresh:
        return False, "oldId / newId 都要给"
    if not scope:
        return False, "要写清修正的是哪一部分（不能空）"
    if old == fresh:
        return False, "不能自己修正自己"
    if _is_new_decision_id(old) or _is_new_decision_id(fresh):
        return False, "决定.md 里的人工决定只读；修正关系请在原文件里写。"
    items = load_decisions()
    a = next((it for it in items if it.get("id") == old), None)
    b = next((it for it in items if it.get("id") == fresh), None)
    if a is None:
        return False, f"决策卡 {old} 不存在"
    if b is None:
        return False, f"决策卡 {fresh} 不存在"
    if a.get("状态") != "有效":
        return False, f"只有“有效”的决定才能被部分修正；{old} 当前是“{a.get('状态')}”。"
    if b.get("状态") != "有效":
        return False, f"修正方必须是“有效”的决定；{fresh} 当前是“{b.get('状态')}”。"
    if a.get("被修正"):
        return False, f"{old} 已经被 {a['被修正']} 修正；要再修正，请修正最新那条。"
    if b.get("被修正") == old or b.get("修正") == old:
        return False, f"会成环：{fresh} 已经与 {old} 有修正关系。"
    # 环：从 new 沿“修正”链往上走，走回 old 就成环
    stack = [fresh]
    seen = set()
    while stack:
        did = str(stack.pop())
        if did == old:
            return False, f"会成环：{fresh} 已经（间接）修正了 {old}"
        if did in seen:
            continue
        seen.add(did)
        node = next((it for it in items if it.get("id") == did), None)
        if node and node.get("修正"):
            stack.append(str(node["修正"]).strip())
    a["被修正"] = fresh
    a["被修正部分"] = scope
    a["更新"] = _now_ts()
    b["修正"] = old
    b["修正部分"] = scope
    b["更新"] = a["更新"]
    save_decisions(items)
    return True, f"{old} 的“{scope}”已被 {fresh} 修正（两头已写）"


# ---------- 需求矩阵 / RICE 评估池（2026-10-28）----------
# 施工输入：《方寸-RICE打分口径》v1.1 +《方寸-RICE格式闸结论-全栈》schema v1；
# 设计判断与"为什么不会再丢"：docs/ADR-002-需求矩阵.md。
#
# 宿主：task-data/rice-pool.md（节式，与 decisions.md 同款）。
# **双腿同文件**：TS 侧 desktop/src/shared/rice.ts + main/data/rice.ts，
# Python 侧就是这里；逐字节兼容由 scripts/test/check-rice.py 对账。
#
# 四条硬约束（与 TS 侧逐字一致，改一处必须改两处）：
#   ① 总分不落盘（池里只有 R/I/C/E 四个原始分，RICE 现算）；
#   ② 幂等 upsert（同 eid 覆盖分数/备注/打分，保留拍板 + 决策id）；
#   ③ 取值域硬校验（I/C/证据四档）；
#   ④ 不替人做决定（等级是池内相对位置，拍板是用户动作）。

RICE_POOL_PATH = os.path.join(TASK_DIR, "rice-pool.md")
RICE_IMPACT_VALUES = (0.25, 0.5, 1.0, 2.0, 3.0)
RICE_CONFIDENCE_VALUES = (0.95, 0.85, 0.7, 0.6)
RICE_EVIDENCE_TO_C = {"亲口要": 0.95, "实测踩过": 0.85, "agent推断": 0.7, "纯直觉": 0.6}
RICE_ORIGIN_TYPES = ("task", "idea", "todo", "external")
RICE_HEADER = (
    "# 需求矩阵评估池（RICE）\n"
    "\n"
    "> 四个原始分在这里，总分由页签现算（不落盘）。口径见 docs/ADR-002-需求矩阵.md。"
)
_RICE_KNOWN = ("标题", "来源", "R", "I", "C", "E天", "E元", "证据", "打分", "备注", "拍板", "决策id")


def _rice_num(v):
    """解析数值；解析不出返回 None（不拿 0 假装有分）。"""
    try:
        s = str(v or "").strip()
        if not s:
            return None
        return float(s)
    except (TypeError, ValueError):
        return None


def _rice_num_text(value, raw=None):
    """与 TS `String(number)` 对齐：整数不带 .0（否则双腿写回会逐字节分叉）。"""
    if raw is not None:
        return str(raw)
    if value is None:
        return ""
    if isinstance(value, float) and value.is_integer():
        return str(int(value))
    return str(value)


def load_rice_pool():
    """解析 rice-pool.md → {"budget": float, "items": [dict]}。

    坏行宽容跳过（别让手改坏一行拖死整页）；但**已知字段解析不出的原文留在 raw 里**，
    写回时原样吐回 —— 不静默清空（与 TS parseRicePool 同规则）。"""
    pool = {"budget": 0.0, "items": []}
    if not os.path.exists(RICE_POOL_PATH):
        return pool
    try:
        with open(RICE_POOL_PATH, encoding="utf-8") as f:
            text = f.read()
    except OSError:
        return pool
    m = re.search(r"月预算\s*[（(]?\s*元\s*[）)]?\s*[:：]\s*(-?\d+(?:\.\d+)?)", text)
    if m:
        pool["budget"] = max(0.0, float(m.group(1)))

    cur = None
    last = None  # ("field", name) | ("extra", idx)

    def flush():
        nonlocal cur, last
        if cur is not None:
            pool["items"].append(cur)
        cur, last = None, None

    for raw_line in text.splitlines():
        line = raw_line.strip()
        sec = re.match(r"^##\s+(rice-\S+)\s*(.*)$", line)
        if sec:
            flush()
            cur = {
                "eid": sec.group(1), "title": sec.group(2).strip(), "origin": "",
                "R": None, "I": None, "C": None, "E_days": None, "E_cost": 0.0,
                "evidence": "", "by": "", "note": "", "verdict": "", "decision_id": "",
            }
            continue
        if cur is None:
            continue
        kv = re.match(r"^-\s*([^:：]{1,24}?)\s*[:：]\s*(.*)$", line)
        if kv:
            k, v = kv.group(1).strip(), kv.group(2).strip()
            if k == "标题":
                cur["title"] = v
                last = ("field", "title")
            elif k == "来源":
                cur["origin"] = v
                last = ("field", "origin")
            elif k in ("R", "I", "C", "E天", "E元"):
                field = {"E天": "E_days", "E元": "E_cost"}.get(k, k)
                n = _rice_num(v)
                cur[field] = n
                if n is None:
                    cur.setdefault("raw", {})[field] = v
                last = ("field", field)
            elif k == "证据":
                cur["evidence"] = v
                last = ("field", "evidence")
            elif k == "打分":
                cur["by"] = v
                last = ("field", "by")
            elif k == "备注":
                cur["note"] = v
                last = ("field", "note")
            elif k == "拍板":
                cur["verdict"] = v if v in ("有效", "CUT") else ""
                last = ("field", "verdict")
            elif k == "决策id":
                cur["decision_id"] = v
                last = ("field", "decision_id")
            elif k in _RICE_KNOWN:
                last = None
            else:
                cur.setdefault("extra", []).append({"k": k, "v": v})
                last = ("extra", len(cur["extra"]) - 1)
            continue
        if line and last:
            if last[0] == "field":
                name = last[1]
                prev = cur.get(name)
                if isinstance(prev, str):
                    cur[name] = (prev + "\n" + line) if prev else line
            elif cur.get("extra") and last[1] < len(cur["extra"]):
                ex = cur["extra"][last[1]]
                ex["v"] = (ex["v"] + "\n" + line) if ex["v"] else line
    flush()
    return pool


def _render_rice_pool(pool):
    out = [RICE_HEADER]
    budget = pool.get("budget", 0)
    out.append("> 月预算（元）: " + _rice_num_text(budget if isinstance(budget, (int, float)) else 0))
    out.append("")
    for it in pool.get("items", []):
        raw = it.get("raw") or {}
        out.append(f"## {it.get('eid', '')} {it.get('title', '')}".rstrip())
        out.append(f"- 标题: {it.get('title', '')}")
        out.append(f"- 来源: {it.get('origin', '')}")
        out.append(f"- R: {_rice_num_text(it.get('R'), raw.get('R'))}")
        out.append(f"- I: {_rice_num_text(it.get('I'), raw.get('I'))}")
        out.append(f"- C: {_rice_num_text(it.get('C'), raw.get('C'))}")
        out.append(f"- E天: {_rice_num_text(it.get('E_days'), raw.get('E_days'))}")
        out.append(f"- E元: {_rice_num_text(it.get('E_cost'), raw.get('E_cost'))}")
        out.append(f"- 证据: {it.get('evidence', '')}")
        out.append(f"- 打分: {it.get('by', '')}")
        out.append(f"- 备注: {it.get('note', '')}")
        out.append(f"- 拍板: {it.get('verdict', '')}")
        out.append(f"- 决策id: {it.get('decision_id', '')}")
        for ex in it.get("extra", []) or []:
            out.append(f"- {ex.get('k', '')}: {ex.get('v', '')}")
        out.append("")
    return "\n".join(out) + "\n"


def save_rice_pool(pool):
    """原子写（tmp + os.replace + 读回验证），与 save_decisions 同模式。"""
    os.makedirs(TASK_DIR, exist_ok=True)
    tmp = RICE_POOL_PATH + ".tmp"
    content = _render_rice_pool(pool)
    with open(tmp, "w", encoding="utf-8") as f:
        f.write(content)
    with open(tmp, encoding="utf-8") as f:
        if not f.read():
            os.remove(tmp)
            raise RuntimeError("rice pool atomic write verification failed")
    os.replace(tmp, RICE_POOL_PATH)
    return True


def _rice_round2(n):
    """与 TS `round2`（Math.round(x*100)/100）逐字一致。
    ⚠ Python 内置 round() 是银行家舍入：2.125 → 2.12，而 JS 给 2.13 —— 同一张条目
      两条腿算出不同分数，比不四舍五入更糟。**必须显式 half-up**。"""
    return int(float(n) * 100 + 0.5) / 100


def rice_score(it):
    """RICE = R×I×C÷E；任一项缺失/非法或 E<=0 → None（不假装算得出）。"""
    vals = [it.get("R"), it.get("I"), it.get("C"), it.get("E_days")]
    if any(v is None for v in vals):
        return None
    r, i, c, e = [float(v) for v in vals]
    if e <= 0:
        return None
    return _rice_round2(r * i * c / e)


def rice_levels(items):
    """等级 = **池内相对位置**：P0 前 20%，P1 到中位，其余 P2；已拍板 CUT 恒 CUT。
    同分共享档位（按切分分数比较），与 shared/rice.ts 的 riceLevels 同规则。"""
    scored = [(it, rice_score(it)) for it in items]
    live = [(it, s) for it, s in scored if s is not None and it.get("verdict") != "CUT"]
    live.sort(key=lambda x: (-x[1], str(x[0].get("eid", ""))))
    n = len(live)
    p0n = max(1, -(-n * 20 // 100)) if n else 0       # ceil(n*0.2)
    p1n = max(p0n, -(-n * 50 // 100)) if n else 0     # ceil(n*0.5)
    p0cut = live[p0n - 1][1] if p0n else float("inf")
    p1cut = live[p1n - 1][1] if p1n else float("inf")
    out = {}
    for it, s in scored:
        if it.get("verdict") == "CUT":
            out[it.get("eid", "")] = "CUT"
        elif s is None:
            out[it.get("eid", "")] = "P2"
        else:
            out[it.get("eid", "")] = "P0" if s >= p0cut else ("P1" if s >= p1cut else "P2")
    return out


def rice_summary(pool):
    """一行汇总：条数 / 未拍板 / 已拍板 / CUT / P0 花费 vs 月预算。
    预算未设置（0）时明说"未设置"，**不许说成 0%**（R7：数字要带局限）。"""
    items = pool.get("items", [])
    levels = rice_levels(items)
    total = len(items)
    cut = sum(1 for it in items if it.get("verdict") == "CUT")
    decided = sum(1 for it in items if it.get("verdict") in ("有效", "CUT"))
    pending = total - decided
    p0cost = _rice_round2(sum((it.get("E_cost") or 0) for it in items if levels.get(it.get("eid", "")) == "P0"))
    budget = pool.get("budget", 0) or 0
    parts = [f"{total} 条", f"未拍板 {pending}", f"已拍板 {decided}"]
    if cut:
        parts.append(f"CUT {cut}")
    if budget > 0:
        parts.append(f"P0 花费 ¥{p0cost} / 预算 ¥{_rice_num_text(budget)}（{int(p0cost / budget * 100 + 0.5)}%）")
    else:
        parts.append("月预算未设置")
    return " · ".join(parts)





def load_template():
    """读 _template.md 的 frontmatter 作为新任务底稿；不存在则返回空 dict。"""
    tp = os.path.join(TASK_DIR, "_template.md")
    d = parse_task(tp) if os.path.exists(tp) else None
    return d or {}


def api_new(fields):
    os.makedirs(TASK_DIR, exist_ok=True)
    tid = gen_id()
    tpl = load_template()
    tres = tpl.get("资源", {}) if isinstance(tpl.get("资源"), dict) else {}

    def val(key, fallback):
        """字段默认值链：调用方显式值 > _template.md 有效值 > 内置兜底。
        模板占位文字（全角括号开头，如『（执行后由执行方填写）』）不算有效值。
        空“状态”按内置默认走（调用方传 "" 是"没填"，不是"要空状态"）。"""
        v = fields.get(key)
        if v not in (None, "", []):
            return v
        if key == "状态":
            return fallback
        tv = tpl.get(key)
        if tv not in (None, "", []):
            if isinstance(tv, str) and tv.strip().startswith("（"):
                return fallback
            return tv
        return fallback

    d = {
        "id": tid,
        "标题": fields.get("标题") or "新任务",
        "项目": val("项目", ["fangcun-base"]),
        "状态": val("状态", "草稿"),
        "批次": val("批次", ""),
        "截止": val("截止", ""),
        "优先级": val("优先级", ""),
        "标签": val("标签", []),
        "阻塞": fields.get("阻塞") or [],
        "附言": fields.get("附言") or "",
        "来源": val("来源", "human"),
        "指派": val("指派", "hermes"),
        "验收": val("验收", "human"),
        "资源": {
            "资料": fields.get("资源资料") or (tres.get("资料") or ""),
            "工具": fields.get("资源工具") or [],
        },
        "方案": val("方案", ["- [ ] "]),
        "结果记录": val("结果记录", ""),
        "cron": fields.get("cron") or "",
        "recurring_id": fields.get("recurring_id") or "",
        "context": fields.get("context") or [],
        "创建": _now_ts(),
        "更新": _now_ts(),
    }
    # 验收清单 / 澄清卷（2026-11-11）：两个字段此前**没有写入口** —— 界面/CLI 填了也存不下，
    # 于是 `api_review` 的验收门控永远读空、进队列闸永远看不到卷名。
    ysqd = [str(x).strip() for x in (fields.get("验收清单") or []) if str(x).strip()]
    if ysqd:
        d["验收清单"] = ysqd
    qn = str(fields.get("澄清") or tpl.get("澄清") or "").strip()
    if qn:
        d["澄清"] = qn
    # 进队列闸：新建即「待办」的卡同样要过（否则“新建”就是绕过闸的后门）
    if str(d.get("状态") or "") == "待办":
        _why = _queue_gate_reason(d)
        if _why:
            return False, _why
    write_task_file(os.path.join(TASK_DIR, tid + ".md"), d)
    return True, tid


# ---------- 周期任务（recurring，9-07 同类产品调研 Donetick 借鉴，2026-10-17 补完） ----------
# 欠账背景：9-07《开源待办项目借鉴清单》点名"工作台缺周期性任务，直接抄 Donetick"，
# 但那轮只做了半截——cron / recurring_id 字段进了 MANAGED_KEYS、cli/web 各留了
# check_recurring_tasks() 调用壳，**函数本体从未实现**，`tegula cron-check` 一跑即
# NameError（2026-10-17 实锤：cli.py cmd_cron_check / web.py action=cron_check 两壳皆挂）。
# 设计取舍（写死在这里，防再断链）：
#   · 零依赖：cron 解析手写（方寸纯标准库红线）。支持 5 段式 + @别名 + 中文简写。
#   · 族 = 同 recurring_id 的全部任务；母卡无 recurring_id 时它自己就是族首（族 id=母卡 id）。
#   · 触发依据 = 族内最新实例的“创建”时间戳；其下一个触发点 ≤ now 就生成新实例。
#     落后多个周期**只补最近一个**（不追平历史，防雪崩；且天然幂等——新实例的创建
#     时间会把下一个触发点推到未来，重复调用不重复生成）。
#   · 新实例：复制 标题/项目/优先级/标签/阻塞/验收清单/指派/验收/cron，状态重置“待办”，
#     截止 = 触发点当天，recurring_id 继承族 id，附言注明源卡，来源标 "recurring"。

_CRON_ALIASES = {
    "@hourly": "0 * * * *", "@daily": "0 0 * * *", "@midnight": "0 0 * * *",
    "@weekly": "0 0 * * 1", "@monthly": "0 0 1 * *", "@yearly": "0 0 1 1 *",
    "@annually": "0 0 1 1 *",
}
_CRON_WEEKDAY_CN = {"一": 1, "二": 2, "三": 3, "四": 4, "五": 5, "六": 6, "日": 0, "天": 0}


def cron_normalize(expr):
    """把 cron 字段值归一成五段式标准形；不认识返回 None（调用侧人话报错，不炸主链）。"""
    s = str(expr or "").strip()
    if not s:
        return None
    low = s.lower()
    if low in _CRON_ALIASES:
        return _CRON_ALIASES[low]
    if re.fullmatch(r"每天|每日", s):
        return "0 0 * * *"
    m = re.fullmatch(r"每周([一二三四五六日天])", s)
    if m:
        return f"0 0 * * {_CRON_WEEKDAY_CN[m.group(1)]}"
    m = re.fullmatch(r"每月(\d{1,2})\s*[日号]?", s)
    if m:
        day = int(m.group(1))
        return f"0 0 {day} * *" if 1 <= day <= 31 else None
    if len(s.split()) == 5:
        return s
    return None


def _cron_parse_field(tok, lo, hi):
    """解析 cron 单域：支持 * , - /。返回集合；非法抛 ValueError（带人话原因）。"""
    vals = set()
    for part in tok.split(","):
        part = part.strip()
        if not part:
            raise ValueError("有空域段")
        step = 1
        if "/" in part:
            part, step_s = part.split("/", 1)
            step = int(step_s)
            if step < 1:
                raise ValueError("步进必须 ≥1")
        if part == "*":
            start, end = lo, hi
        elif "-" in part:
            a, b = part.split("-", 1)
            start, end = int(a), int(b)
        else:
            start = end = int(part)
        if start < lo or end > hi or start > end:
            raise ValueError(f"域值越界：{part}（合法范围 {lo}-{hi}）")
        vals.update(range(start, end + 1, step))
    return vals


def cron_next_after(expr, after):
    """算 after 之后的下一个触发点（datetime，严格 > after）。

    逐日扫描（上限 1100 天 ≈ 3 年）而非逐分钟——分钟级步进三年是千万次循环。
    日(第3域)/周(第5域)同时受限时按 cron 标准取 OR（某域为 * 时天然退化为只看另一域）。
    """
    std = cron_normalize(expr)
    if not std:
        raise ValueError(
            f"看不懂的周期表达式：{expr!r} —— 支持 5 段式 cron / @daily / 每天 / 每周三 / 每月15日"
        )
    f_min, f_hour, f_dom, f_mon, f_dow = (
        _cron_parse_field(t, lo, hi)
        for t, (lo, hi) in zip(std.split(), [(0, 59), (0, 23), (1, 31), (1, 12), (0, 7)])
    )
    dows = (f_dow - {7}) | ({0} if 7 in f_dow else set())   # cron 惯例 7 也算周日
    dows_py = {(d + 6) % 7 for d in dows}                   # cron 0=周日 → python weekday 6
    # cron 标准 day-match 语义：dom 与 dow **都受限**时取 OR；**任一为 * 只看另一个**。
    # （首版写成 `day.day in f_dom or day.weekday() in dows_py` 恒真短路——dom=*
    #   会架空周域限制（每周一变天天），dow=* 会架空日域限制（2月30日假活），实测抓出。）
    dom_all = f_dom == set(range(1, 32))
    dow_all = dows_py == set(range(7))
    if dom_all and dow_all:
        day_ok = lambda day: True
    elif dom_all:
        day_ok = lambda day: day.weekday() in dows_py
    elif dow_all:
        day_ok = lambda day: day.day in f_dom
    else:
        day_ok = lambda day: day.day in f_dom or day.weekday() in dows_py
    t0 = after + datetime.timedelta(minutes=1)
    day = t0.date()
    for _ in range(1100):
        if day.month in f_mon and day_ok(day):
            for h in sorted(f_hour):
                for mi in sorted(f_min):
                    cand = datetime.datetime.combine(day, datetime.time(h, mi))
                    if cand >= t0:
                        return cand
        day += datetime.timedelta(days=1)
    raise ValueError("3 年内找不到下一个触发点——表达式大概率永假（如 2 月 30 日）")


def _spawn_recurring_instance(src, when):
    """按源卡生成下一期实例（状态“待办”，截止=触发点当天）。返回新 id。"""
    tid = gen_id()
    d = {
        "id": tid,
        "标题": src.get("标题") or "周期任务",
        "项目": _as_list(src.get("项目")),
        "状态": "待办",
        "批次": "",
        "截止": when.strftime("%Y-%m-%d"),
        "优先级": src.get("优先级") or "",
        "标签": _as_list(src.get("标签")),
        "阻塞": _as_list(src.get("阻塞")),
        "附言": f"周期任务自动生成（cron: {src.get('cron')}，源卡 {src.get('id')}）",
        "来源": "recurring",
        "指派": src.get("指派") or "hermes",
        "验收": src.get("验收") or "human",
        "验收清单": _as_list(src.get("验收清单")),
        "cron": src.get("cron") or "",
        "recurring_id": str(src.get("recurring_id") or "").strip() or str(src.get("id") or ""),
        "创建": _now_ts(),
        "更新": _now_ts(),
    }
    write_task_file(os.path.join(TASK_DIR, tid + ".md"), d)
    return tid


def check_recurring_tasks():
    """扫描全库周期任务：族内最新实例的下一个触发点已到 → 生成下一期实例。

    返回新生成的任务 id 列表（cli cmd_cron_check / web action=cron_check 的返回值）。
    单卡解析失败/表达式非法 → 人话打到 stderr 后跳过，不拦主链。
    回收站 .trash 不扫——被扔掉的周期卡不该再复活。
    """
    now = datetime.datetime.now()
    fams = {}   # 族 id -> [(创建 ts, 卡 dict)]
    for base in (TASK_DIR, os.path.join(TASK_DIR, "archive")):
        if not os.path.isdir(base):
            continue
        for fn in sorted(os.listdir(base)):
            if not fn.endswith(".md") or fn.startswith("_"):
                continue
            d = parse_task(os.path.join(base, fn))
            if not d:
                continue
            if not str(d.get("cron") or "").strip():
                continue                     # 非周期卡走这里，绝大多数卡零开销
            rid = str(d.get("recurring_id") or "").strip() or str(d.get("id") or "").strip()
            if not rid:
                continue
            try:
                created = float(str(d.get("创建") or 0) or 0)
            except (TypeError, ValueError):
                created = 0.0
            fams.setdefault(rid, []).append((created, d))
    spawned = []
    for rid, members in fams.items():
        members.sort(key=lambda x: x[0], reverse=True)
        created, latest = members[0]
        anchor = (datetime.datetime.fromtimestamp(created)
                  if created > 0 else now - datetime.timedelta(minutes=1))
        try:
            nxt = cron_next_after(latest.get("cron"), anchor)
        except ValueError as e:
            print(f"[cron] 跳过周期族 {rid}：{e}", file=sys.stderr)
            continue
        if nxt <= now:
            try:
                spawned.append(_spawn_recurring_instance(latest, nxt))
            except OSError as e:
                print(f"[cron] 生成实例失败（族 {rid}）：{e}", file=sys.stderr)
    return spawned


# ---------- archify 卡导入（中长期清单第 9 条，2026-10-14） ----------
# “让方寸能导入 archify 产出的技能卡（**只做导入、不替它分发**，零版权负担）”。
# 三条口径（与 docs/免责声明与用户协议.md 第七章对齐）：
#   ① 只导入：读您指定的文件 → 存进您自己的数据目录；**不接管、不转售、不对外分发**；
#   ② 来源如实保留：文件名 / 图型 / schema 版本照写，**不伪造、不抹署名**；
#   ③ 不改变原许可：导入动作不改变内容原有许可证。
# 落点：整张原卡（JSON）**原样**存进任务卡的“架构”字段（标量 JSON 字符串，禁 YAML 嵌套映射），
#       正文只放**人看得懂的摘要** —— 摘要不改也不重排原卡。

ARCHIFY_TYPES = ("architecture", "workflow", "sequence", "dataflow", "lifecycle")
# 各图型的主内容字段名不同（架构 = components、工作流 = steps、时序 = participants/messages…）。
# 不做逐图型硬编码：用“至少有一个内容数组”当判据，缺了就把试过的字段名点给用户。
ARCHIFY_CONTENT_KEYS = ("components", "steps", "stages", "states", "participants",
                        "messages", "nodes", "edges", "connections", "boundaries",
                        "cards", "lanes", "phases")


def archify_check(d):
    """校验一张 archify 卡，返回错误清单（空 = 通过）。

    判据刻意“宽松但点名”：只拦**真的没法当图用**的，深一层（几何 / 布局 / 质量档案）
    交给 archify 自己的 `validate` —— 方寸零依赖，不复制它的校验器。
    """
    errs = []
    if not isinstance(d, dict):
        return ["顶层不是 JSON 对象"]
    for k in ("schema_version", "diagram_type", "meta"):
        if d.get(k) in (None, ""):
            errs.append(f"缺字段“{k}”")
    t = d.get("diagram_type")
    if t not in ARCHIFY_TYPES:
        errs.append(f"diagram_type 不认识：“{t}”（应为 {' / '.join(ARCHIFY_TYPES)} 之一）")
    m = d.get("meta")
    if not isinstance(m, dict):
        errs.append("meta 不是对象")
    elif not str(m.get("title") or "").strip():
        errs.append("meta.title 为空 —— 导进来会是一张没标题的卡")
    if not any(isinstance(d.get(k), list) and len(d.get(k)) > 0 for k in ARCHIFY_CONTENT_KEYS):
        errs.append("卡里没有任何内容数组（试过：" + " / ".join(ARCHIFY_CONTENT_KEYS)
                    + "）—— 空图导进来没有意义")
    return errs


def archify_summary(d):
    """把一张 archify 卡摘成**人看得懂**的正文。摘要不改也不重排原卡。

    ⚠ 摘要里**不许出现 `^## ` 行**（小标题一律用 `**粗体**`）：`_split_body()` 会把
      `## xxx` 当成**独立小节**收进 `_extra`，于是整段摘要被挤出 `## 方案`、
      落到 `## 结果记录` **后面**，而 `## 方案` 只剩一个空的 `- [ ]`。
      2026-10-14 实测踩到（第一版就是这么写的）。粗体行会让整段留在方案段内，
      读回 = 方案的行列表，往返保真。
    """
    t = str(d.get("diagram_type") or "")
    m = d.get("meta") if isinstance(d.get("meta"), dict) else {}
    L = []
    L.append("**来源（如实保留，不伪造）**")
    L.append(f"- 工具：archify 技能卡 · schema v{d.get('schema_version')} · 图型 {t}")
    if m.get("output"):
        L.append(f"- archify 渲染产物：{m['output']}")
    if m.get("subtitle"):
        L.append(f"- 副标题：{m['subtitle']}")
    L.append("")

    views = m.get("views")
    if isinstance(views, list) and views:
        L.append(f"**视图（{len(views)} 个）**")
        for v in views:
            if isinstance(v, dict):
                lab = v.get("label") or v.get("id") or ""
                note = v.get("note") or ""
                L.append(f"- **{lab}**" + (f"：{note}" if note else ""))
        L.append("")

    for key, label in (("components", "组件"), ("nodes", "节点"), ("steps", "步骤"),
                       ("stages", "阶段"), ("states", "状态"), ("participants", "参与者")):
        arr = d.get(key)
        if isinstance(arr, list) and arr:
            L.append(f"**{label}（{len(arr)} 个）**")
            for it in arr:
                if isinstance(it, dict):
                    nm = it.get("label") or it.get("name") or it.get("id") or ""
                    sub = it.get("sublabel") or it.get("type") or ""
                    L.append(f"- {nm}" + (f"（{sub}）" if sub else ""))
                else:
                    L.append(f"- {it}")
            L.append("")

    for key, label in (("connections", "连线"), ("edges", "连线")):
        conns = d.get(key)
        if isinstance(conns, list) and conns:
            L.append(f"**{label}（{len(conns)} 条）**")
            for c in conns:
                if isinstance(c, dict):
                    L.append(f"- {c.get('from', '?')} → {c.get('to', '?')}"
                             + (f"（{c.get('label')}）" if c.get("label") else ""))
            L.append("")
            break

    cards = d.get("cards")
    if isinstance(cards, list) and cards:
        L.append(f"**说明卡（{len(cards)} 张）**")
        for c in cards:
            if isinstance(c, dict):
                L.append(f"- **{c.get('title', '')}**："
                         + "；".join(str(x) for x in (c.get("items") or [])))
        L.append("")

    L.append("> 原始 JSON **原样**存在本卡的“架构”字段里（标量 JSON 字符串）；这里只是摘要，没有改动原卡。")
    L.append("> 导入只把文件读进你自己的数据目录 —— 方寸**不接管、不分发**，也不改变原内容的许可证。")
    return "\n".join(L)


def archify_import(path, project=None, title=None, dry_run=False):
    """把一张 archify 卡导入成方寸任务卡。返回 (ok, payload)。

    ⚠ 不合格**整批拒绝、一个文件都不写**（与导入防呆同一口径：宁可什么都不做，
      也不要留一张半截卡让用户以为导成功了）。
    """
    try:
        raw = open(path, encoding="utf-8").read()
    except OSError as e:
        return False, {"error": f"读不到文件：{e}"}
    try:
        d = json.loads(raw)
    except json.JSONDecodeError as e:
        return False, {"error": f"不是合法 JSON：第 {e.lineno} 行第 {e.colno} 列 —— {e.msg}"}

    errs = archify_check(d)
    if errs:
        return False, {"error": "卡不合格，**整批拒绝（一个文件都没写）**：\n  - " + "\n  - ".join(errs)}

    m = d.get("meta") if isinstance(d.get("meta"), dict) else {}
    ttl = str(title or m.get("title") or os.path.basename(path)).strip()
    body = archify_summary(d)
    counts = {k: len(d[k]) for k in ARCHIFY_CONTENT_KEYS if isinstance(d.get(k), list) and d.get(k)}

    if dry_run:
        return True, {"dryRun": True, "标题": ttl, "图型": d.get("diagram_type"),
                      "条目数": counts, "摘要字符数": len(body)}

    ok, tid = api_new({
        "标题": ttl,
        "项目": project or ["fangcun-base"],
        "状态": "待办",
        "来源": "archify",
        "附言": f"由 archify 技能卡导入（{d.get('diagram_type')}，schema v{d.get('schema_version')}）；"
                f"原卡存于本卡“架构”字段。只导入、不分发。",
        "方案": [body],
    })
    if not ok:
        return False, {"error": "建卡失败"}

    p = os.path.join(TASK_DIR, tid + ".md")
    d2 = parse_task(p)
    if isinstance(d2, dict):
        # 标量 JSON 字符串 —— 与 render_task 的写法一致（禁 YAML 嵌套映射）
        d2["架构"] = json.dumps(d, ensure_ascii=False)
        write_task_file(p, d2)
    else:
        return False, {"error": f"卡建好了但读不回（{p}）—— 没写“架构”字段，请检查数据目录"}
    return True, {"id": tid, "标题": ttl, "图型": d.get("diagram_type"),
                  "条目数": counts, "path": p}


# ---------- 规划（Plan）----------

def _parse_decision_points(plan_text):
    """从正文解析决策点（## 决策点 小节）。
    
    格式：
    ## 决策点
    ### dp_001
    - 问题: xxx
    - 选项: A / B / C
    - 状态: pending
    - 已选: 
    - 决策时间: 
    """
    decisions = []
    if not plan_text:
        return decisions
    # 按 ### 分割
    sections = re.split(r'^###\s+', plan_text, flags=re.M)
    for sec in sections[1:]:  # 跳过第一个空段
        lines = sec.strip().splitlines()
        if not lines:
            continue
        dp_id = lines[0].strip()
        dp = {'id': dp_id, 'question': '', 'options': [], 'status': 'pending', 'chosen': '', 'decided_at': ''}
        current_key = None
        for line in lines[1:]:
            m = re.match(r'^-\s+(\w+):\s*(.*)$', line)
            if m:
                key, val = m.group(1), m.group(2).strip()
                current_key = key
                if key == '问题':
                    dp['question'] = val
                elif key == '选项':
                    dp['options'] = [x.strip() for x in val.split('/') if x.strip()]
                elif key == '状态':
                    dp['status'] = val
                elif key == '已选':
                    dp['chosen'] = val
                elif key == '决策时间':
                    dp['decided_at'] = val
            elif current_key == '选项' and line.strip().startswith('-'):
                dp['options'].append(line.strip()[1:].strip())
        decisions.append(dp)
    return decisions


def _render_decision_points(decisions):
    """渲染决策点回正文。"""
    if not decisions:
        return ""
    lines = ["", "## 决策点"]
    for dp in decisions:
        lines.append(f"### {dp.get('id', 'unknown')}")
        lines.append(f"- 问题: {dp.get('question', '')}")
        lines.append(f"- 选项: {' / '.join(dp.get('options', []))}")
        lines.append(f"- 状态: {dp.get('status', 'pending')}")
        lines.append(f"- 已选: {dp.get('chosen', '')}")
        lines.append(f"- 决策时间: {dp.get('decided_at', '')}")
    return "\n".join(lines)


def api_plan_new(fields):
    """创建规划任务。
    
    fields: 标题, 项目, 目标, 里程碑(JSON字符串), 决策点(JSON字符串), etc.
    返回: (ok, tid_or_msg)
    """
    os.makedirs(TASK_DIR, exist_ok=True)
    tid = gen_id()
    
    # 解析里程碑
    milestones_raw = fields.get('里程碑', '[]')
    try:
        if isinstance(milestones_raw, str):
            milestones = json.loads(milestones_raw)
        else:
            milestones = milestones_raw
    except:
        milestones = []
    
    # 解析决策点
    decisions_raw = fields.get('决策点', '[]')
    try:
        if isinstance(decisions_raw, str):
            decisions = json.loads(decisions_raw)
        else:
            decisions = decisions_raw
    except:
        decisions = []
    
    # 确保每个决策点都有必要字段
    for i, dp in enumerate(decisions):
        if 'id' not in dp:
            dp['id'] = f'dp_{i+1:03d}'
        if 'question' not in dp:
            dp['question'] = ''
        if 'options' not in dp:
            dp['options'] = []
        if 'status' not in dp:
            dp['status'] = 'pending'
        if 'chosen' not in dp:
            dp['chosen'] = ''
        if 'decided_at' not in dp:
            dp['decided_at'] = ''
    
    # 解析风险
    risks_raw = fields.get('风险', '[]')
    try:
        if isinstance(risks_raw, str):
            risks = json.loads(risks_raw)
        else:
            risks = risks_raw
    except:
        risks = []
    
    objective = fields.get('目标', '')
    status = fields.get('plan_status', 'draft')
    
    d = {
        "id": tid,
        "标题": fields.get('标题') or "新规划",
        "项目": fields.get('项目', ['fangcun-base']),
        "状态": "草稿",
        "批次": fields.get('批次', ''),
        "截止": fields.get('截止', ''),
        "优先级": fields.get('优先级', ''),
        "标签": fields.get('标签', []),
        "阻塞": [],
        "附言": fields.get('附言', ''),
        "来源": "human",
        "指派": "human",
        "验收": "human",
        "资源": {
            "资料": fields.get('资料', ''),
            "工具": [],
        },
        "方案": [f"- [ ] 确认规划目标与约束", f"- [ ] 完成决策点，明确方向"],
        "结果记录": "",
        "创建": _now_ts(),
        "更新": _now_ts(),
        # Plan-specific fields
        "type": "plan",
        "plan": {
            "objective": objective,
            "status": status,  # draft/active/achieved/abandoned
            "milestones": milestones,
            "decisions": decisions,
            "risks": risks,
        }
    }
    
    # 生成带决策点的正文
    decision_text = _render_decision_points(decisions)
    milestone_lines = []
    if milestones:
        milestone_lines = ["", "## 里程碑"]
        for ms in milestones:
            milestone_lines.append(f"- {ms.get('name', '')} (截止: {ms.get('deadline', '未设定')})")
    risk_lines = []
    if risks:
        risk_lines = ["", "## 风险"]
        for r in risks:
            risk_lines.append(f"- {r}")
    
    extra_parts = [decision_text, "\n".join(milestone_lines) if milestone_lines else "", "\n".join(risk_lines) if risk_lines else ""]
    d["_extra"] = "\n".join(x for x in extra_parts if x).strip()
    
    write_task_file(os.path.join(TASK_DIR, tid + ".md"), d)
    return True, tid


def api_plan_decide(tid, dp_id, choice, note=""):
    """对规划的某个决策点做决策。
    
    返回: (ok, msg)
    """
    fn = locate_task(tid)
    if not fn:
        return False, f"任务不存在: {tid}"
    d = parse_task(fn)
    if not d:
        return False, "解析失败"
    if d.get("type") != "plan":
        return False, f"任务 {tid} 不是规划"
    
    plan = d.get("plan")
    if not plan:
        return False, "规划数据缺失"
    
    decisions = plan.get("decisions", [])
    found = False
    for dp in decisions:
        if dp['id'] == dp_id:
            dp['status'] = 'decided'
            dp['chosen'] = choice
            dp['decided_at'] = _now_ts()
            found = True
            break
    
    if not found:
        return False, f"决策点 {dp_id} 不存在"
    
    # 检查是否所有决策点都已完成
    all_decided = all(dp['status'] in ('decided', 'skipped') for dp in decisions)
    if all_decided and plan.get('status') == 'draft':
        plan['status'] = 'active'
        d["状态"] = "进行中"
    
    d["plan"] = plan
    d["更新"] = _now_ts()
    
    # 更新正文中的决策点
    d["_extra"] = _render_decision_points(decisions)
    # 追加里程碑/风险回来
    milestones = plan.get("milestones", [])
    risks = plan.get("risks", [])
    extra_parts = [d["_extra"]]
    if milestones:
        milestone_lines = ["", "## 里程碑"]
        for ms in milestones:
            milestone_lines.append(f"- {ms.get('name', '')} (截止: {ms.get('deadline', '未设定')})")
        extra_parts.append("\n".join(milestone_lines))
    if risks:
        risk_lines = ["", "## 风险"]
        for r in risks:
            risk_lines.append(f"- {r}")
        extra_parts.append("\n".join(risk_lines))
    d["_extra"] = "\n".join(x for x in extra_parts if x).strip()
    
    write_task_file(fn, d)
    return True, f"决策已记录: {dp_id} = {choice}"


def api_plan_list(view="active"):
    """列出所有规划任务。"""
    tasks = load_tasks(None, view)
    plans = [t for t in tasks if t.get("type") == "plan"]
    return plans


def api_plan_get(tid):
    """获取规划详情（含决策点状态）。"""
    fn = locate_task(tid)
    if not fn:
        return None
    d = parse_task(fn)
    if not d or d.get("type") != "plan":
        return None
    plan = d.get("plan", {})
    decisions = plan.get("decisions", [])
    pending = [dp for dp in decisions if dp.get('status') == 'pending']
    decided = [dp for dp in decisions if dp.get('status') == 'decided']
    return {
        'id': d.get('id'),
        '标题': d.get('标题'),
        '项目': d.get('项目'),
        '状态': d.get('状态'),
        'plan_status': plan.get('status'),
        'objective': plan.get('objective'),
        'milestones': plan.get('milestones', []),
        'decisions': decisions,
        'pending_decisions': pending,
        'decided_count': len(decided),
        'total_decisions': len(decisions),
        'risks': plan.get('risks', []),
    }


def _move_to(id, subdir, label):
    fn = os.path.join(TASK_DIR, id + ".md")
    if not os.path.exists(fn):
        return False, "not found"
    dest = os.path.join(TASK_DIR, subdir)
    os.makedirs(dest, exist_ok=True)
    shutil.move(fn, os.path.join(dest, id + ".md"))
    return True, label


def api_archive(id):
    return _move_to(id, "archive", "archived")


def api_delete(id):
    return _move_to(id, ".trash", "deleted")


def api_restore(id, subdir):
    """从 archive/.trash 还原回看板根目录。接受 'archive' 或 'trash'/'.trash'。"""
    if subdir == "trash":
        subdir = ".trash"
    if subdir not in ("archive", ".trash"):
        return False, "invalid source"
    src = os.path.join(TASK_DIR, subdir, id + ".md")
    if not os.path.exists(src):
        return False, "not found"
    dest = os.path.join(TASK_DIR, id + ".md")
    if os.path.exists(dest):
        return False, "看板中已存在同名任务，无法还原"
    shutil.move(src, dest)
    return True, "restored"


def api_reg_save(req):
    """保存注册表变更：成员整块替换；项目按 id 精细增删（保留注释）。"""
    # --- 成员：整块替换（members 段无重要注释）---
    if "members" in req:
        members = req["members"]
        if not isinstance(members, list):
            return False, "members 需为列表"
        cleaned = [str(m).strip() for m in members if str(m).strip()]
        block = "\n".join(f"  - {m}" for m in cleaned)
        ok, err = save_registry_block("members", block)
        if not ok:
            return False, f"成员保存失败: {err}"

    # --- 项目：精细增删（保留段内注释）---
    if "del_projects" in req or "add_projects" in req:
        try:
            with open(REGISTRY_PATH, encoding="utf-8") as f:
                lines = f.read().splitlines()
        except Exception as e:
            return False, f"读取失败: {e}"
        shutil.copy(REGISTRY_PATH, REGISTRY_BAK)
        out = []
        i = 0
        n = len(lines)
        in_projects = False
        del_ids = set(req.get("del_projects", []))
        skip_block = False
        while i < n:
            raw = lines[i]
            stripped = raw.strip()
            m = re.match(r"^([A-Za-z_]+):\s*$", stripped) if not raw.startswith(" ") else None
            if m and m.group(1) == "projects":
                in_projects = True
                out.append(raw)
                i += 1
                continue
            if in_projects:
                if stripped.startswith("- ") and re.match(r"^id:\s*", stripped[2:].strip()):
                    # 一个项目条目起始
                    pid = _coerce(stripped[2:].strip()[3:].strip()) if stripped[2:].strip().startswith("id:") else ""
                    if pid in del_ids:
                        skip_block = True
                        i += 1
                        continue
                    else:
                        skip_block = False
                        out.append(raw)
                        i += 1
                        continue
                if skip_block:
                    # 跳过该项目条目的后续属性行（缩进且非顶层键）
                    i += 1
                    continue
                # 顶层键出现 -> 离开 projects 段
                if m and not raw.startswith(" "):
                    in_projects = False
            out.append(raw)
            i += 1
        # 追加新增项目
        for p in req.get("add_projects", []):
            pid = str(p.get("id", "")).strip()
            if not pid or " " in pid:
                return False, f"项目 id 非法: '{pid}'"
            name = str(p.get("name", pid)).strip()
            repo = str(p.get("repo", "")).strip()
            tools = p.get("tools", [])
            if isinstance(tools, str):
                tools = [t.strip() for t in tools.split(",") if t.strip()]
            out.append(f"  - id: {pid}")
            out.append(f"    name: {name}")
            out.append(f"    tasks: \"\"")
            out.append(f"    repo: {repo}")
            out.append(f"    tools: [{', '.join(tools)}]")
            out.append(f"    sources: []")
        try:
            with open(REGISTRY_PATH, "w", encoding="utf-8") as f:
                f.write("\n".join(out).rstrip() + "\n")
        except Exception as e:
            return False, f"项目保存失败: {e}"

    return True, "saved"


def api_batch_edit(ids, fields):
    """批量编辑多个任务。返回 (成功数, 失败列表)。

    用于批量状态变更、批量归档、批量标签等。
    每个任务独立写，失败不阻塞其他。
    """
    ok_count = 0
    fails = []
    for tid in ids:
        ok, msg = api_edit(tid, fields)
        if ok:
            ok_count += 1
        else:
            fails.append({"id": tid, "error": msg})
    return ok_count, fails


def api_batch_archive(ids):
    """批量归档。返回 (成功数, 失败列表)。"""
    ok_count = 0
    fails = []
    for tid in ids:
        ok, msg = api_archive(tid)
        if ok:
            ok_count += 1
        else:
            fails.append({"id": tid, "error": msg})
    return ok_count, fails


def api_batch_delete(ids):
    """批量移入回收站。返回 (成功数, 失败列表)。"""
    ok_count = 0
    fails = []
    for tid in ids:
        ok, msg = api_delete(tid)
        if ok:
            ok_count += 1
        else:
            fails.append({"id": tid, "error": msg})
    return ok_count, fails
    tasks = load_tasks(None, "active") + load_tasks(None, "archive") + load_tasks(None, "trash")
    reg = load_all_projects()
    members = load_members()
    data = {
        "version": 1,
        "exported_at": _now_ts(),
        "registry": {p["id"]: p.get("name", p["id"]) for p in reg},
        "members": members,
        "tasks": tasks,
    }
    return True, "ok", data


def api_backup():
    """在 HTTP 处理流程中调用 cmd_backup，返回 (ok, msg)。"""
    try:
        cmd_backup(argparse.Namespace())
        return True, "backup done"
    except Exception as e:
        return False, str(e)


# ---------- Hermes 联动（单向：方寸 -> Hermes 注册/派活；不做反向同步）----------
def _active_hermes_profile():
    """返回当前激活的 Hermes profile id（无覆盖时）；无法判定时返回 None。"""
    # 显式覆盖优先
    for env in ("HERMES_PROFILE", "HERMES_PROFILE_NAME"):
        v = os.environ.get(env, "").strip()
        if v:
            return v
    # 解析 `hermes profile list`：当前 profile 行以 ◆ 标记
    try:
        out = subprocess.run(["hermes", "profile", "list"],
                             capture_output=True, text=True, encoding="utf-8", errors="replace", timeout=30,
                             creationflags=_NOWIN)
    except Exception:
        return None
    for line in out.stdout.splitlines():
        if "◆" in line:
            # 行形如： ◆default   hy3  ...  取首个非空白 token（去 ◆）
            tok = line.replace("◆", "").split()[0]
            return tok
    return None


# 方寸的全部仓库只注册到 default profile；禁止在其它 profile（如 game-developer）
# 下全量注册，避免污染其隔离的项目空间。
ALLOWED_SYNC_PROFILE = "default"


def log_activity(kind, tid, detail=""):
    """追加一行活动记录：ISO时间 | 动作 | 任务id | 详情。纯审计用，读失败不影响主流程。"""
    try:
        os.makedirs(TASK_DIR, exist_ok=True)
        ts = datetime.datetime.now().strftime("%Y-%m-%dT%H:%M:%S")
        with open(ACTIVITY_LOG, "a", encoding="utf-8") as f:
            f.write(f"{ts} | {kind} | {tid} | {detail}\n")
    except Exception:
        pass


def read_activity(tid=None, limit=200):
    """读活动日志（倒序）。tid 给定则只筛该任务。"""
    if not os.path.exists(ACTIVITY_LOG):
        return []
    rows = []
    try:
        with open(ACTIVITY_LOG, encoding="utf-8") as f:
            for ln in f:
                ln = ln.strip()
                if not ln:
                    continue
                parts = [p.strip() for p in ln.split("|", 3)]
                if len(parts) < 3:
                    continue
                if tid and parts[2] != tid:
                    continue
                rows.append({"ts": parts[0], "kind": parts[1], "id": parts[2],
                             "detail": parts[3] if len(parts) > 3 else ""})
    except Exception:
        return []
    rows.reverse()
    return rows[:limit]


# ---------- Agent 执行日志（可观测性：每次 dispatch → done 的耗时/成本/状态） ----------
AGENT_RUNS_LOG = os.path.join(TASK_DIR, ".agent-runs.jsonl")


def _gen_run_id(tid):
    """生成执行 run_id：run-{tid}-{timestamp}"""
    return f"run-{tid}-{int(time.time())}"


def log_agent_run(run_id, tid, agent, status, cost=None, duration=None, detail=""):
    """记录 agent 一次执行的状态变更。

    status: started / completed / failed
    cost: 字符串，如 "$0.05" 或 "50k tokens"
    duration: 秒数（从 started 到 completed 的耗时）
    """
    try:
        os.makedirs(TASK_DIR, exist_ok=True)
        ts = datetime.datetime.now().strftime("%Y-%m-%dT%H:%M:%S")
        row = {"ts": ts, "run_id": run_id, "tid": tid, "agent": agent,
               "status": status, "cost": cost, "duration": duration, "detail": detail}
        with open(AGENT_RUNS_LOG, "a", encoding="utf-8") as f:
            f.write(json.dumps(row, ensure_ascii=False) + "\n")
    except Exception:
        pass


def read_policy(project_id):
    """读项目方针卡（DATA_DIR/policies/<id>.md，由桌面版设置页“项目方针”写入）。

    返回 {'使命','当前目标','应用场景','方针边界'}；卡不存在或全空时返回 None。
    段落格式与桌面版 services/policies.ts 的 section() 对齐，改任一侧都要同步。
    """
    if not project_id:
        return None
    pid = str(project_id).strip()
    # 与 TS 侧 policyPath 同一约束，防路径穿越
    if not re.match(r"^[\w-]+$", pid):
        return None
    fn = os.path.join(DATA_DIR, "policies", pid + ".md")
    if not os.path.exists(fn):
        return None
    try:
        with open(fn, encoding="utf-8") as f:
            raw = f.read()
    except OSError:
        return None

    def section(key):
        m = re.search(r"^\s*##\s*" + re.escape(key) + r"\s*\n([\s\S]*?)(?=\n\s*##\s|\Z)", raw, re.M)
        return m.group(1).strip() if m else ""

    out = {k: section(k) for k in ("使命", "当前目标", "应用场景", "方针边界")}
    # 项目事实节（2026-09-25 六字段派工单）：三五行项目事实随任务书自动下发。
    # 与 TS 侧 policies.ts 的 section() 保持同一"## 节名"约定，改任一侧都要同步。
    facts = section("项目事实")
    if facts:
        out["项目事实"] = facts
    # 结构地图节（2026-09-27 卡 029）：模块清单 + 每模块一句话职责 + 主数据流 + 最后核实日期。
    # 有则给任务书一句指路（不整段内联，免得每份任务书都灌 20 行地图）。
    smap = section("结构地图")
    if smap:
        out["结构地图"] = smap
    return out if any(out.values()) else None


# ---------- 立项契约（2026-10-05 REV-002：真源在各项目 repo，方寸**只读**）----------
# 契约 = 立项书（六字段 + REV 修订表），与 AGENTS.md 同级放在**项目自己的仓库**里；
# 方寸只做“索引 + 一屏 + 派活下发 + REV 留痕”，**绝不写他人仓库**。
# 与“项目方针卡”（policies/<id>.md，方寸自己的数据目录）是两层，别混：
#   方针 = 长期背景（使命/项目事实/结构地图）；契约 = 开工前提（终态/验收线/不要什么/选型）。
CONTRACT_BASENAME = "立项契约.md"
CONTRACT_FIELDS = ["终态形态", "验收线", "不要什么", "选型定死", "现状底数", "下一队列"]

# 字段别名（2026-10-11 真机修正）：**光认标准六节名会让"写了但没按模板命名"的契约判成"未填"**。
# 实例：绒花墨坊的契约用“① 终态三段 / ② 原料边界 / ⑥ 验收锚点 …”——文件写得很完整，
# 方寸却六个字段全空、界面显示“内容未填”（用户原话“已经有内容了啊？”）。**这是界面说假话。**
# 匹配顺序：① 标准名完整出现 → ② 别名完整出现（先长后短）。仍然对不上就**如实说"对不上"**，
# 由调用方把“文件里实际的小节名”摆出来 —— 不许笼统说“未填”。
CONTRACT_ALIASES = {
    "终态形态": ["终态形态", "终态"],
    "验收线": ["验收线", "验收"],
    "不要什么": ["不要什么", "负面清单", "不做", "不要", "边界"],
    "选型定死": ["选型定死", "选型"],
    "现状底数": ["现状底数", "现状"],
    "下一队列": ["下一队列", "下一步", "下一"],
}


def _strip_section_hr(text):
    """去掉小节正文**首尾的 Markdown 分隔线**（`---` / `***` / `___` 独占一行）。

    为什么必须去：契约模板在小节之间用 `---` 分隔，而"小节正文"是**截到下一个 `## ` 之前**，
    于是每条正文都拖着一条 `---`。后果有两个，都真实发生过：
      · 占位判定失效 —— `（…待填…）\\n\\n---` 不再"整段被括号包住"，占位被当成内容（司天那 5 节）；
      · 界面上取首行/摘要时会取到 `---` 或者把分隔线带进正文。
    """
    lines = str(text or "").splitlines()
    hr = re.compile(r"^\s*[-*_]{3,}\s*$")
    while lines and (not lines[0].strip() or hr.match(lines[0])):
        lines.pop(0)
    while lines and (not lines[-1].strip() or hr.match(lines[-1])):
        lines.pop()
    return "\n".join(lines).strip()


def is_placeholder_body(body):
    """整段被一对括号包住 = **模板占位**（说明"这里该写什么"），不是内容。

    真填的正文不会整段用括号包起来 —— 反过来，“（一句话：我想做的就是 ___。原话直录。）”
    这种一眼就是骨架。判成占位后字段值给空串，调用方显示“模板占位·还没填”，
    别把占位说明当成内容（那是另一种"界面说假话"）。
    """
    s = (body or "").strip()
    if not s:
        return True
    for a, b in (("（", "）"), ("(", ")")):
        if s.startswith(a) and s.endswith(b) and s.count(a) == 1 and s.count(b) == 1:
            return True
    return False


def read_contract_file(path):
    """解析一份立项契约 Markdown。**纯函数级**：只吃路径，不查 registry（便于夹具测试）。

    返回 {'exists', 'path', 六个字段: str, 'sections', 'filled', 'placeholderFields', 'unmatched'}。

    · 小节匹配**宽松**：标题里含字段名（或别名）即可 —— “## ① 终态形态”“## 终态三段”都认。
    · 字段缺失/占位 → 给空串（缺字段是**真实状态**，交给调用方显式展示），
      但同时把**原因分类**记下来：`sections`（文件里实际有哪些小节、各对上了谁）、
      `filled`（真有内容的字段）、`placeholderFields`（命中但仍是模板占位）、
      `unmatched`（对不上标准六节的小节名）。
      ⚠ 这三样是给调用方说人话用的：**“小节名对不上”和“真没写”是两回事**，
        笼统报“未填”会让用户以为文件是空的（2026-10-11 用户就是这么被误导的）。
    """
    out = {"exists": False, "path": path or ""}
    for k in CONTRACT_FIELDS:
        out[k] = ""
    out["sections"] = []
    out["filled"] = []
    out["placeholderFields"] = []
    out["unmatched"] = []
    if not path or not os.path.isfile(path):
        return out
    try:
        with open(path, encoding="utf-8") as f:
            raw = f.read()
    except OSError:
        return out
    out["exists"] = True
    heads = [(m.start(), m.group(1).strip(), m.end())
             for m in re.finditer(r"^##\s+(.+?)\s*$", raw, re.M)]
    secs = []
    for i, (_s, name, _e) in enumerate(heads):
        stop = heads[i + 1][0] if i + 1 < len(heads) else len(raw)
        secs.append((name, _strip_section_hr(raw[heads[i][2]:stop])))

    taken = {}          # 字段名 → 小节名（一个小节只认领一个字段）
    sections_meta = []
    for name, body in secs:
        hit = None
        for k in CONTRACT_FIELDS:
            if k in taken:
                continue
            if k in name:
                hit = k
                break
        if hit is None:
            for k in CONTRACT_FIELDS:
                if k in taken:
                    continue
                if any(a in name for a in CONTRACT_ALIASES[k]):
                    hit = k
                    break
        sections_meta.append({"name": name, "field": hit})
        if hit is None:
            out["unmatched"].append(name)
            continue
        taken[hit] = name
        if is_placeholder_body(body):
            out["placeholderFields"].append(hit)
        elif body:
            out[hit] = body
            out["filled"].append(hit)
    out["sections"] = sections_meta
    return out


def read_contract(project_id):
    """按项目 id 读立项契约：registry 的 repo 字段 + 固定文件名。只读。"""
    d = {"exists": False, "path": "", "repo": ""}
    for k in CONTRACT_FIELDS:
        d[k] = ""
    pid = str(project_id or "").strip()
    # 与 policies.policyPath 同一约束：id 只允许字母数字连字符，防路径穿越
    if not re.match(r"^[\w-]+$", pid):
        return d
    reg = {p["id"]: p for p in load_all_projects()}
    repo = str((reg.get(pid) or {}).get("repo") or "").strip()
    d["repo"] = repo
    if not repo:
        return d
    out = read_contract_file(_contract_path(repo))
    out["repo"] = repo
    return out


def _contract_path(repo):
    """契约文件路径：repo + 固定文件名。统一用 `/` 拼（Windows 下同样可读），显示干净。"""
    r = str(repo or "").strip().rstrip("/\\")
    return f"{r}/{CONTRACT_BASENAME}" if r else ""


def build_project_brief(project_id):
    """项目上下文一键包（2026-10-16 批次 1b）：一条命令产出完整项目上下文，喂给 agent 即有全局视野。

    此前只有**单任务派活包**（dispatch 任务书带契约节选+项目事实+结构地图），缺“整项目一键包”。
    本函数复用四个现成读口拼装（零新数据源，只读）：
      read_contract（契约全文）+ load_tasks（在途任务）+ load_decisions（决策卡）+ aggregate_roadmap（进度聚合）
    返回 (markdown, None)；项目不存在返回 (None, 报错)。
    """
    pid = str(project_id or "").strip()
    reg = {p["id"]: p for p in load_all_projects()}
    meta = reg.get(pid)
    if not meta:
        return None, f"项目 {pid} 未在 registry.yaml 注册（现有：{'、'.join(sorted(reg)) or '无'})"
    lines = []
    now = datetime.datetime.now().strftime("%Y-%m-%d %H:%M")
    lines.append(f"# 项目上下文包 · {meta.get('name', pid)}（{pid}）")
    lines.append("")
    lines.append(f"> 一条命令产出的全局上下文（生成于 {now}）。给 agent 喂这份即开工，不必再翻仓库。")

    # ── 项目档案（registry 透传：repo + 任意中文字段）──
    lines.append("")
    lines.append("## 项目档案（registry）")
    lines.append(f"- 仓库：{meta.get('repo') or '（未填）'}")
    for k in ("说明", "状态", "路线图"):
        v = str(meta.get(k) or "").strip()
        if v:
            lines.append(f"- {k}：{v}")

    # ── 方针卡 ──
    pol = read_policy(pid)
    if pol:
        lines.append("")
        lines.append("## 方针卡")
        for k in ("使命", "当前目标", "应用场景", "方针边界"):
            v = str(pol.get(k) or "").strip()
            if v:
                lines.append(f"- {k}：{v}")

    # ── 立项契约（全文，六字段逐节）──
    ct = read_contract(pid)
    lines.append("")
    lines.append("## 立项契约")
    if ct.get("exists"):
        any_field = False
        for k in CONTRACT_FIELDS:
            v = str(ct.get(k) or "").strip()
            if v:
                any_field = True
                lines.append(f"### {k}")
                lines.append(v)
                lines.append("")
        if not any_field:
            lines.append("（契约文件在但六字段全空——先补契约再派活）")
    else:
        lines.append("（未找到立项契约.md——契约主线未落地，先看仓库 README）")

    # ── 在途任务（活跃区，按状态分组）──
    tasks = [t for t in load_tasks(pid, "active") if not is_frozen_task(t)]
    lines.append("")
    lines.append(f"## 在途任务（活跃 {len(tasks)} 张）")
    if tasks:
        for st in ("进行中", "待验收", "待办", "草稿"):
            grp = [t for t in tasks if (t.get("状态") or "") == st]
            if not grp:
                continue
            lines.append("")
            lines.append(f"**{st}（{len(grp)}）**")
            for t in grp:
                pr = str(t.get("优先级") or "").strip()
                tail = f"（优先级 {pr}）" if pr else ""
                lines.append(f"- [{t.get('id', '')}] {t.get('标题', '')}{tail}")
    else:
        lines.append("")
        lines.append("（活跃区无任务——项目停摆或已全清）")

    # ── 最近决策卡（该项目有效卡 + 全局卡，取最近 10）──
    # 2026-11-23：口径换成 decision_matches_project —— 老写法是 `(d.get("项目") or "") == pid`，
    # 于是写「全局」的（D-033/031/032/019 这类全局规矩）与写中文名的（`方寸` vs `fangcun-base`）
    # **一条都进不来**。实测该项目漏 11 条。
    _alias = decision_project_alias()
    decs = [d for d in load_decisions()
            if decision_matches_project(d.get("项目"), pid, _alias)
            and (d.get("状态") or "") == "有效"]
    lines.append("")
    lines.append(f"## 最近决策卡（有效 {len(decs)} 条，取最近 10）")
    if decs:
        for d in decs[-10:]:
            src = f"（出自 {d['出处']}）" if d.get("出处") else ""
            lines.append(f"- [{d.get('id', '')}] {d.get('日期', '')} {d.get('内容', '')}{src}")
    else:
        lines.append("")
        lines.append("（该项目无有效决策卡——定过的事记得记卡，防遗忘）")

    # ── 进度聚合（批次完成度 + 下一动作）──
    rm = aggregate_roadmap(pid)
    pj = next((p for p in (rm.get("projects") or []) if p.get("id") == pid), None)
    lines.append("")
    lines.append("## 进度聚合")
    if pj:
        for b in pj.get("batches") or []:
            lines.append(f"- 批次“{b.get('name')}”：{b.get('done', 0)}/{b.get('total', 0)} 完成（{b.get('status')}）")
        nx = pj.get("next_actions") or []
        if nx:
            lines.append("")
            lines.append("下一动作（进行中优先）：" + "；".join(
                f"[{n.get('task_id')}] {n.get('title')}" for n in nx[:3]))
    else:
        lines.append("")
        lines.append("（无活跃任务可聚合）")

    return "\n".join(lines).rstrip() + "\n", None


def _brief(text, max_items=2, max_len=200):
    """从契约某一节里提炼**一行要点**——任务书不是契约全文的第二份副本。

    取法：优先列表项 / 表格数据行（各压成一行），否则取首个非空段落；最多 max_items 项、max_len 字符。
    完整版靠契约文件本身（第一个读者是 AI，agent 在仓库里读得到全文）。
    """
    picked = []
    prev_table = False
    for raw in str(text or "").splitlines():
        s = raw.strip()
        if not s or s.startswith(">") or s.startswith("```"):
            continue
        if set(s) <= set("|-: "):          # 表格分隔行
            prev_table = True
            continue
        if s.startswith("|"):
            if not prev_table:              # 表格**表头行**（| 项 | 定死为 | 依据 |）不算要点
                prev_table = True
                continue
            picked.append(s.strip("|").replace("|", " · ").strip())
        else:
            prev_table = False
            picked.append(re.sub(r"^([-*]\s+|\d+[.、]\s+)", "", s).strip())
        if len(picked) >= max_items:
            break
    out = " ／ ".join(x for x in picked if x)
    return out if len(out) <= max_len else out[:max_len].rstrip() + "…"


# ---------- 项目分层档案（2026-10-17 用户拍板四件补立项③） ----------

_TREE_SKIP = {".git", "node_modules", "dist", "build", "__pycache__", ".venv", "venv",
              "target", ".idea", ".vscode", "coverage", ".next", "AppData", "backups",
              ".gradle", "vendor", "out", "tmp"}


def _repo_tree(repo, max_depth=3, max_entries=200):
    """repo 目录树扫描（分层档案素材）。零依赖手写深度控制。
    返回 (行列表, None)；repo 不可达返回 (None, 人话原因)——云侧/沙箱拿不到
    用户本地盘是常态，如实说明不假装。跳过依赖/构建产物目录，条目上限防超大仓刷屏。"""
    repo = str(repo or "").strip()
    if not repo or not os.path.isdir(repo):
        return None, f"repo 不可达（{repo or '未填'}）——云侧生成时属正常，本地跑即有结构"
    entries = []

    def walk(d, depth, prefix):
        if depth > max_depth or len(entries) >= max_entries:
            return
        try:
            names = sorted(os.listdir(d))
        except OSError:
            return
        dirs = [n for n in names
                if os.path.isdir(os.path.join(d, n)) and n not in _TREE_SKIP
                and not n.startswith(".")]
        files = [n for n in names if os.path.isfile(os.path.join(d, n))]
        for n in dirs:
            if len(entries) >= max_entries:
                entries.append(f"{prefix}…（条目上限 {max_entries} 截断）")
                return
            entries.append(f"{prefix}{n}/")
            walk(os.path.join(d, n), depth + 1, prefix + "  ")
        for n in files:
            if len(entries) >= max_entries:
                entries.append(f"{prefix}…（条目上限 {max_entries} 截断）")
                return
            entries.append(f"{prefix}{n}")

    walk(repo, 1, "")
    return entries, None


def build_arch_profile(project_id):
    """项目分层档案·骨架版（2026-10-17 四件补立项③）：零 AI 零网络必出。

    与 project-brief 分工（互补不重叠）：brief=状态全貌（平铺：契约全文/任务/决策/进度），
    本档案=结构理解（纵向：目录分层/模块骨架/契约节名/任务分布），给 agent 接活先建心智模型。
    返回 (markdown, None)；项目不存在返回 (None, 报错)。AI 润色在 CLI 层做（追加不覆盖）。"""
    pid = str(project_id or "").strip()
    reg = {p["id"]: p for p in load_all_projects()}
    meta = reg.get(pid)
    if not meta:
        return None, f"项目 {pid} 未在 registry.yaml 注册（现有：{'、'.join(sorted(reg)) or '无'})"
    name = meta.get("name", pid)
    now = datetime.datetime.now().strftime("%Y-%m-%d %H:%M")
    lines = [f"# 项目分层档案 · {name}（{pid}）", "",
             f"> 一条命令产出的结构理解档案（生成于 {now}）。与 project-brief 互补：这份管“项目长什么样”，那份管“项目干到哪”。"]

    # ── registry 档案 ──
    lines += ["", "## 项目档案（registry）", f"- 仓库：{meta.get('repo') or '（未填）'}"]
    for k in ("说明", "状态", "路线图"):
        v = str(meta.get(k) or "").strip()
        if v:
            lines.append(f"- {k}：{v}")
    tools = meta.get("tools") or []
    if tools:
        lines.append(f"- 工具链：{'、'.join(str(t) for t in tools)}")

    # ── 结构分层（目录树）──
    tree, terr = _repo_tree(meta.get("repo"))
    lines += ["", "## 结构分层（目录树，深度 3，依赖/构建目录已跳过）"]
    if tree:
        root_name = os.path.basename(str(meta.get("repo")).rstrip("/\\")) or "repo/"
        lines.append("```")
        lines.append(root_name + "/")
        lines.extend(tree)
        lines.append("```")
    else:
        lines.append(f"（{terr}）")

    # ── 契约骨架（节名+首行；全文看 project-brief）──
    ct = read_contract(pid)
    lines += ["", "## 契约骨架（六字段首行，全文见 project-brief）"]
    if ct.get("exists"):
        any_field = False
        for k in CONTRACT_FIELDS:
            v = str(ct.get(k) or "").strip()
            if v:
                any_field = True
                first = v.strip().splitlines()[0][:80]
                lines.append(f"- {k}：{first}{'…' if len(v.strip().splitlines()[0]) > 80 else ''}")
        if not any_field:
            lines.append("（契约文件在但六字段全空）")
    else:
        lines.append("（未找到立项契约.md——契约主线未落地）")

    # ── 任务分布 ──
    tasks = [t for t in load_tasks(pid, "active") if not is_frozen_task(t)]
    lines += ["", f"## 任务分布（活跃 {len(tasks)} 张）"]
    if tasks:
        for st in ("进行中", "待验收", "待办", "待审批", "草稿"):
            grp = [t for t in tasks if (t.get("状态") or "") == st]
            if grp:
                lines.append(f"- {st}（{len(grp)}）：" + "；".join(
                    f"{t.get('标题', '')}" for t in grp[:8]) + ("…" if len(grp) > 8 else ""))
    else:
        lines.append("- （活跃区无任务）")

    return "\n".join(lines) + "\n", None


def contract_prompt_lines(repo):
    """任务书 / `tegula next` 里的“立项契约”块。

    缺契约时**显式提示**（绝不静默跳过 —— 静默跳过正是契约要治的病）。
    有契约时只节选四节（终态/验收线/不要什么/选型）各一行，控长。
    """
    path = _contract_path(repo)
    c = read_contract_file(path)
    if not c.get("exists"):
        return [
            "## 本项目立项契约（缺失 —— 须显式确认，不许静默略过）",
            f"- 未找到：{path or '（registry 未登记该项目的 repo 路径）'}",
            "- 契约机制条款 1 / 4：**契约未定 = 不算已立项；④ 选型未定不开工**。",
            "- 开工前先与用户确认四件：终态形态 / 验收线 / 不要什么 / 选型定死；"
            "本任务若不依赖它们，请在结果记录里写明理由。",
        ]
    lines = [
        "## 本项目立项契约（**动手前先读契约**）",
        f"- 契约文件：{path}（完整版含 现状底数 / 下一队列 / REV 修订记录，先通读）",
        "- 与“最新一句话”冲突时**以契约为准**，除非走 REV 修订留痕（禁口头漂移）。",
    ]
    for k in ("终态形态", "验收线", "不要什么", "选型定死"):
        v = _brief(c.get(k))
        if v:
            lines.append(f"- {k}：{v}")
    return lines


def read_agent_runs(tid=None):
    """读 agent 执行日志（倒序）。tid 给定则只筛该任务。"""
    if not os.path.exists(AGENT_RUNS_LOG):
        return []
    rows = []
    try:
        with open(AGENT_RUNS_LOG, encoding="utf-8") as f:
            for ln in f:
                ln = ln.strip()
                if not ln:
                    continue
                try:
                    row = json.loads(ln)
                except Exception:
                    continue
                if tid and row.get("tid") != tid:
                    continue
                rows.append(row)
    except Exception:
        return []
    rows.reverse()
    return rows


# ---------- 派活（看板一键 / CLI 共用） ----------
def _hermes_cmd(extra_args):
    """解析 hermes 可执行文件真实路径，返回可直接 Popen 的命令列表。
    Windows 上 npm shim 常是 .cmd，CreateProcess 不认，需经 cmd.exe /c 包装。"""
    exe = shutil.which("hermes")
    if not exe:
        return None
    if exe.lower().endswith((".cmd", ".bat")):
        return ["cmd.exe", "/c", exe] + extra_args
    return [exe] + extra_args


def _claude_cmd(extra_args):
    """Claude Code 命令生成。"""
    exe = shutil.which("claude")
    if not exe:
        return None
    if exe.lower().endswith((".cmd", ".bat")):
        return ["cmd.exe", "/c", exe] + extra_args
    return [exe] + extra_args


def _codex_cmd(extra_args):
    """Codex CLI 命令生成。"""
    exe = shutil.which("codex")
    if not exe:
        return None
    if exe.lower().endswith((".cmd", ".bat")):
        return ["cmd.exe", "/c", exe] + extra_args
    return [exe] + extra_args


def _kun_cmd(extra_args):
    """Kun CLI 命令生成。"""
    exe = shutil.which("kun")
    if not exe:
        return None
    if exe.lower().endswith((".cmd", ".bat")):
        return ["cmd.exe", "/c", exe] + extra_args
    return [exe] + extra_args


# agent → 命令生成器映射
_AGENT_CMD_MAP = {
    "hermes": _hermes_cmd,
    "claude": _claude_cmd,
    "codex": _codex_cmd,
    "kun": _kun_cmd,
}


def _agent_cmd(agent, extra_args):
    """根据 agent 选择命令生成器，回退到 hermes。"""
    fn = _AGENT_CMD_MAP.get(agent, _hermes_cmd)
    return fn(extra_args)


# 任务书里的固定段落（2026-11-11 · 九张任务书/验收质量卡一批）
# 为什么写成常量而不是就地拼：这些段落的**存在本身**就是判据（e2e 直接断言原文在不在），
# 散在 f-string 里改一个标点就没人能对账了。
BUG_LOOP_BLOCK = [
    "## 0 先建复现回路（bug 卡硬前置 · 没回路不许进入假设阶段）",
    "没复现就改代码 = 猜。先把故障**稳定复现**出来，再谈原因。十种办法（挑一个能跑通的）：",
    "1. 失败测试：先写一个会红的用例，红了再修（不是为了覆盖率）",
    "2. curl / HTTP 回放：把请求原样打一遍，看返回码与响应体",
    "3. CLI + 快照 diff：同一条命令跑两遍，对比输出差异",
    "4. headless 断言：DOM / console / network 三处都要看（浏览器 e2e）",
    "5. 回放抓到的 trace（HAR / 应用日志 / 录屏）",
    "6. 最小 harness：只跑出问题的那一段，别把整个应用拖进来",
    "7. fuzz / 循环 1000 次：偶发问题靠次数换确定性",
    "8. bisect harness：在新旧提交之间二分，把范围砍到一个提交",
    "9. 新旧差分：同一输入跑两个版本，逐字段对比",
    "10. 人点脚本驱动人：写清“点哪里 → 看到什么”的步骤，交给用户按步骤跑（他有人肉环境）",
    "- **允许停下要东西**：实在建不出回路就停下并要三样之一 —— 能复现的环境 / 脱敏后的产物 / 临时埋点授权。"
    "**不许硬猜**（“我猜是缓存问题”这类不是回路）。",
    "- **假设 3–5 条且可证伪**：每条写成「若 X，则改 Y 后故障消失」，排序后**先给人看再测**。",
    "- 模板：`assets/hitl-loop.template.ps1`（Windows 原生，复制成 `scripts/repro-<卡id>.ps1`"
    " 改三行即可；装了 Git Bash 的机器可用同目录 `.sh` 版）—— 本机按契约 REV-006 只用 Windows 11。",
]

def _interrogation_block(d):
    """按**这张卡**生成开工拷问 6 问（2026-11-28；2026-12-23 加第六问“参照对象”）。
    与桌面 shared/interrogation.ts 的 6 个键/格式一致；这里只负责把卡上的方案/验收线/范围外
    带进题目，让 agent 答的是“这张卡”，不是一段通用模板。"""
    body = str(d.get("_body") or "")
    plan = [str(x).strip() for x in (d.get("方案") or []) if str(x).strip()]
    plan_hint = "；".join(plan[:3]) if plan else "（卡上没有 `## 方案` —— 先把要做什么写清）"
    acc = _section_of(body, "验收线") or _section_of(body, "验收") or ""
    acc_hint = (acc.strip().split("\n")[0][:140] if acc.strip() else
                "（卡上没写验收线 —— 这一条必须你自己写成机器判据）")
    scope = _section_of(body, "范围外")
    scope_hint = (scope.strip().split("\n")[0][:100] if scope.strip() else
                  "（没写范围外 —— 明确“不改什么”）")
    raw_proj = d.get("项目")
    proj = (raw_proj[0] if isinstance(raw_proj, list) and raw_proj else raw_proj) or "?"
    return [
        "## 开工拷问（先答再动手 —— 方寸硬闸）",
        f"本卡：{d.get('标题', '')} · 项目：{proj}",
        f"卡上方案（摘要）：{plan_hint}",
        f"卡上验收线：{acc_hint}",
        f"卡上范围外：{scope_hint}",
        "先读卡；再把下面 6 行**追加**到卡正文末尾"
        "（用 fangcun_write update 改 body，别只传这一节、别把原正文冲掉）：",
        "- 证据：<卡上哪句话 / 哪个文件（路径:符号）/ 用户原话让你确认要这么做>",
        "- 最小改动：<改哪几个文件；明确**不改什么**>",
        "- 完成判据：<把上面的验收线变成一条 `cmd:` / `file:` / `str:` / `num:`>",
        "- 反例：<什么情况下这个方案是错的？你怎么发现？>",
        "- 替代方案：<如果推翻它，最可能的另一种做法是什么？为什么不选？>",
        "- 参照对象：<看了哪些世界上的现有实现（外部名称 + 链接，或项目参照台账的 S-xx 条目）；参照了哪一条、没参照什么>（没有现成实现就写“没有，另起”+ 为什么）",
        "**没写、写空、或只有“按要求做”这类空话 → 卡进不了「进行中」/「待验收」。**",
    ]

INTERROGATION_KEYS = ["证据", "最小改动", "完成判据", "反例", "替代方案", "参照对象"]
_INTERROGATION_PLACEHOLDER = re.compile(
    r"^(无|没有|暂无|待补|待定|todo|tbd|n/a|不知道|随便|看情况|按要求做|按需)[。.!！?？\s]*$", re.I)
_INTERROGATION_EVIDENCE = re.compile(
    r"([A-Za-z]:)?[\\/]?[\w.\-一-龥]+(?:[\\/][\w.\-一-龥]+)*\.(?:ts|tsx|js|cjs|mjs|py|md|json|vue|ya?ml|txt|html|css)"
    r"|task-\d{8}-\d{3}|D-\d{3}|「[^」]{4,}」|\"[^\"]{4,}\"|'[^']{4,}'")


def _canon_interrogation_key(raw):
    k = str(raw or "").strip()
    alias = {"判据": "完成判据", "验收判据": "完成判据", "失败条件": "反例", "替代": "替代方案",
             "参照": "参照对象", "参考来源": "参照对象", "现有实现": "参照对象"}
    k = alias.get(k, k)
    return k if k in INTERROGATION_KEYS else None


def interrogation_parse(body):
    """抽卡正文里的 `## 开工拷问` 一节；与 desktop/src/shared/interrogation.ts 同一形状。"""
    text = str(body or "").replace("\r\n", "\n").replace("\r", "\n")
    m = re.search(r"^##\s*开工拷问(?:\s*[（(][^\n）)]*[）)])?\s*$", text, re.M)
    if not m:
        return {}
    rest = text[m.end():]
    nxt = re.search(r"^##\s+", rest, re.M)
    section = rest[:nxt.start()] if nxt else rest
    out = {}
    for line in section.split("\n"):
        mm = re.match(r"^\s*[-*]\s*([^：:]{1,12})\s*[：:]\s*(.*)$", line)
        if not mm:
            continue
        key = _canon_interrogation_key(mm.group(1))
        if key:
            out[key] = mm.group(2).strip()
    return out


def _reference_source_ok(s):
    """参照对象（2026-12-23）：必须给出可查的外部来源（链接 / 参照台账条目 S-xx），或明写“没有，另起”。
    与 desktop/src/shared/interrogation.ts#referenceSourceOk 同一口径。"""
    if re.search(r"https?://", s, re.I):
        return True
    if re.search(r"(task-data[\\/]抄源|参照台账|参照[\\/][^\s]+\.md)", s):
        return True
    if re.search(r"S-\d{2,}", s) and re.search(r"(参照|台账|来源)", s):
        return True
    if re.search(r"(没有|无现成|没找到|找不到|暂无现成)[^。\n]{0,24}(另起|从头|自研|自己写|自搭)", s):
        return True
    return False


def interrogation_check(body):
    """检查 6 答是否写全；返回 {ok, missing, weak, error}。
    口径必须与 desktop/src/shared/interrogation.ts 一致（两侧都有测试钉住）。"""
    answers = interrogation_parse(body)
    missing = []
    weak = []
    for key in INTERROGATION_KEYS:
        raw = str(answers.get(key) or "").strip()
        if not raw:
            missing.append(key)
            continue
        if _INTERROGATION_PLACEHOLDER.match(raw):
            weak.append((key, "空话/占位"))
        elif key == "证据" and (len(raw) < 6 or not _INTERROGATION_EVIDENCE.search(raw)):
            weak.append((key, "要给出文件路径 / 卡 id / 引用原话"))
        elif key == "最小改动" and (len(raw) < 6 or not re.search(r"不改|不碰|范围外|只改|仅改|只动|不动", raw)):
            weak.append((key, "要写清楚“不改什么”"))
        elif key == "完成判据" and not re.search(r"(^|\s)(cmd|file|str|num)\s*[：:]", raw, re.I):
            weak.append((key, "要一条机器判据：cmd: / file: / str: / num:"))
        elif key in ("反例", "替代方案") and len(raw) < 10:
            weak.append((key, "太短，至少写清一个具体条件/做法"))
        elif key == "参照对象" and (len(raw) < 8 or not _reference_source_ok(raw)):
            weak.append((key, "要写外部名称 + 链接或参照台账条目（如 S-01）；没有现成实现写“没有，另起”；不能只写“已参考”"))
    parts = []
    if missing:
        parts.append("缺「" + "、".join(missing) + "」")
    if weak:
        parts.append("太虚：" + "；".join(f"{k}（{w}）" for k, w in weak))
    ok = not parts
    return {
        "ok": ok,
        "missing": missing,
        "weak": weak,
        "error": "" if ok else (
            "开工拷问未通过：" + "；".join(parts)
            + "。先在卡正文写“## 开工拷问”6 行（证据/最小改动/完成判据/反例/替代方案/参照对象），再回写。"),
    }


# ── 收工闸（2026-11-29）──────────────────────────────────────────────────
# 暮雨：「用机制锁死，而不是等模型自觉。默认模型是傻逼。」
# 口径必须与 desktop/src/shared/interrogation.ts 一致（两侧都有测试钉住）。
RESULT_HEADING = "## 结果记录"
_RESULT_EVIDENCE = re.compile(
    r"([A-Za-z]:)?[\\/]?[\w.\-一-龥]+(?:[\\/][\w.\-一-龥]+)*\.(?:ts|tsx|js|cjs|mjs|py|md|json|vue|ya?ml|txt|html|css)"
    r"|cmd\s*[:：]|\d+\s*/\s*\d+|通过\s*\d+|commit\s+[0-9a-f]{7,}|task-\d{8}-\d{3}|D-\d{3}", re.I)


def result_record(body, field=""):
    """抽「结果记录」：正文 `## 结果记录` 段优先，其次 frontmatter 的 `结果记录` 字段（CLI 写的是字段）。"""
    text = str(body or "").replace("\r\n", "\n").replace("\r", "\n")
    m = re.search(r"^##\s*结果记录(?:\s*[（(][^\n）)]*[）)])?\s*$", text, re.M)
    sec = ""
    if m:
        rest = text[m.end():]
        nxt = re.search(r"^##\s+", rest, re.M)
        sec = rest[:nxt.start()] if nxt else rest
    parts = [x for x in (sec, str(field or "")) if str(x).strip()]
    return "\n".join(parts).strip()


def closure_check(body, field=""):
    """收工闸：进「待验收」必须有结果记录（非空话、够长、带可查证据）。

    只判格式与最低证据，不判质量 —— 质量是人的签字权（会死循环）。
    """
    text = re.sub(r"\s+", " ", result_record(body, field)).strip()
    if not text:
        return {"ok": False, "chars": 0, "error":
                "收工闸未通过：进「待验收」前必须在卡里写「## 结果记录」（改了什么 + 验证结果）。"
                "一条都没有 = 没人知道这活干成什么样。"}
    if _INTERROGATION_PLACEHOLDER.match(text):
        return {"ok": False, "chars": len(text), "error": "收工闸未通过：「结果记录」只有一句空话，不算交差。"}
    if len(text) < 8:
        return {"ok": False, "chars": len(text), "error":
                "收工闸未通过：「结果记录」只有 %d 字，太短 —— 至少写清「改了什么」和「怎么验的」。" % len(text)}
    if not _RESULT_EVIDENCE.search(text):
        return {"ok": False, "chars": len(text), "error":
                "收工闸未通过：「结果记录」里没有任何可查的东西。"
                "至少给一条：文件路径 / 跑过的命令（cmd:） / 通过 N/M / commit 号 / 卡 id。"}
    return {"ok": True, "chars": len(text), "error": ""}


# ⚠ 2026-11-29 撤回：这里曾经有「在制闸」（同项目进行中满 N 张不许开新卡）。
# 暮雨当场否掉：「进行中为什么要设置上限？你想卡死全球用户？」
# 撤回理由成立：进行中几张是工作习惯，不是产品该替用户做的决定。
# 要治"开着不结"，收工闸（closure_check）已经够了。别再把它加回来。


REVIEW_AXES_BLOCK = [
    "## 评审两轴（独立跑 · 各 400 字 · 不合并 · 不重排）",
    "- **Standards 轴**：只查仓库文档里写过的规则 + 固定异味基线；每条发现必须引到具体 hunk 或标准文件；"
    "lint/format 已强制的项跳过（别再报一遍）。",
    "- **Spec 轴**：只查“做的是不是要求的那件事”，不评价代码风格。",
    "- **两轴各起独立上下文**（互不污染是这条纪律的全部意义）—— 每轴报告限 400 字。",
    "- 聚合时分成 `## Standards` / `## Spec` 两栏原样呈现，**禁合并、禁重排**；"
    "每轴结尾报「发现数 + 本轴最差项」。",
    "- **禁止跨轴选唯一最严重**（that's the reranking the separation exists to prevent）。",
    "- 先钉基线：`git diff <point>...HEAD` 三点 diff；坏 ref 或空 diff 在入口就失败，不进子代理。",
]

DESIGN_VARIANTS_BLOCK = [
    "## 设计变体要求（挂在真实页面上，不真空里评）",
    "- 默认 3 个**结构不同**方案（上限 5）；只改颜色 / 文案不算变体。",
    "- 变体必须寄生在**已有真实页面**（真实 header / 侧栏 / 真实数据密度），用 `?variant=` 切换；"
    "禁止真空独立路由（真空里每个变体都好看）。",
    "- 底部浮条切换并写入 URL；生产构建隐藏浮条。",
    "- 交付附**真构建产物截图**（渲染后目检，不是设计稿）—— 沿用「设计类交付必须先渲染截图目检」。",
]

# 前端施工纪律 R1–R5 的任务书投影（2026-11-15 暮雨交来《方寸-前端施工纪律-候选条款》，已合入）。
# 全本在 `docs/施工纪律-前端.md` —— **那里是唯一真源**，这里只放执行方必须当场看见的硬约束。
# 为什么必须随任务书下发而不是"让他自己去读文档"：约束不在开工前撞见，就等于没有
# （2026-11-12 作战计划页"可读性极差、貌似你一直不知道"就是这么攒下来的 ——
#   截图用例里一条作战计划的都没有，没人看过那页，也就没人知道自己写花了）。
UI_DISCIPLINE_BLOCK = [
    "## 前端施工纪律（R1–R5 · 全本 docs/施工纪律-前端.md）",
    "- **R1 视觉反馈回路（硬前置）**：改完 UI **必须真截图自己看**，桌面 + 窄屏两档，"
    "确认无明显丑/断/错位才许提交。**无截图的“应该没问题”式提交一律打回**。本仓命令：",
    "  `FC_SHOT_ONLY=\"<用例名>\" node scripts/test/e2e-renderer-web.cjs --shots`（桌面 1440×900）·",
    "  `FC_SHOT_SIZE=\"900,700\" FC_SHOT_ONLY=\"<用例名>\" node scripts/test/e2e-renderer-web.cjs --shots=<目录>`（窄屏 = Electron 最小窗口）·",
    "  改完再 `node scripts/test/e2e-renderer-web.cjs` 跑断言（截图证“看着对”，断言证“行为对”，两者不可互相替代）。",
    "- R1 附加：**新界面必须同时在 CASES_ALL 里补一条截图用例** —— 没进清单的页签 = 从没人看过的页签。",
    "- **R2 用户实点验收**：交付物是**装得上、点得动的实物**，不是代码 diff、不是截图合集；"
    "验收线写“用户实点通过”。**禁止用“测试绿”替代这条** —— 测试绿证不了“点着舒服”。",
    "- **R3 令牌单源**：颜色/字号/间距/阴影一律引用令牌（`styles/app.css` 的 `:root` + `--ui-*` 映射），"
    "**禁止写死十六进制与像素阴影**。新增手搓按钮/浮层类会被 `check-ui-freeze` 当场拦下。",
    "- **R4 组件小步**：一次一个组件，验收过再下一个；**禁止整页/整应用一次性生成**。",
    "- **R5 完成定义**：前端件的“完整”＝用户零担心 + 预期不需再改（对标备份按钮）。"
    "“功能存在”≠ 完成，“用户不用再想它”才是完成。",
]


def _build_prompt(d, tid, repo, done_cmd, fn):
    """完整任务书：agent 收到的是可独立执行的指令，不是一个标题。
    输入精确化的核心——方案原文、资源指路、附言、回写命令全部内联。
    2026-09-25 六字段派工单：项目事实节从方针卡自动注入（无卡/无节则静默跳过，
    不给任务书添噪音）；先搜后写纪律随任务书固定下发。
    2026-10-05 契约主线（REV-002）：追加“本项目立项契约”块（四节节选 + 先读契约硬前置）；
    契约缺失时**显式提示**（这一处不许静默跳过——静默跳过正是契约要治的病）。"""
    proj_id = (d.get("项目") or [None])[0]
    p = {q["id"]: q for q in load_all_projects()}.get(proj_id) if proj_id else None
    proj_name = (p or {}).get("name") or proj_id or "?"
    plan = "\n".join(d.get("方案") or []) or "- [ ]（方案为空）"
    res = d.get("资源", {}) if isinstance(d.get("资源"), dict) else {}
    ziliao = str(res.get("资料") or "").strip()
    tools = res.get("工具") or []
    fy = str(d.get("附言") or "").strip()
    kind = _task_kind(d)
    body = str(d.get("_body") or "")
    lines = [
        f"执行方寸任务 {tid}：{d.get('标题','')}",
        f"项目：{proj_name}（{proj_id}）· 仓库：{repo}",
        f"任务卡：{fn}（先完整阅读再动手）",
    ]
    # bug 卡（卡 013）：复现回路必须是**首节** —— “先建回路再谈原因”这条纪律靠位置说话，
    # 放在末尾就等于没有。
    if kind == "bug":
        lines += BUG_LOOP_BLOCK
    # 立项契约（REV-002）：契约第一个读者是 AI —— 随任务书下发四节节选 + 硬前置“先读契约再动工”；
    # 缺契约时显式提示（不是静默跳过）。真源在各项目 repo，方寸只读。
    lines += contract_prompt_lines(repo)
    lines += [
        "## 方案（验收对照表，完成后逐项核销）",
        plan,
    ]
    # 范围外（卡 012）：正文写了 `## 范围外` 就原样注入；没写给兜底句。
    # 为什么必须有这一节：没有边界，执行方会把“顺手看到的相邻缺陷”一起改了 ——
    # 那不是勤快，是把 diff 撑大、把验收搅浑。
    scope_out = _section_of(body, "范围外")
    lines.append(
        "## 范围外（禁碰）\n"
        + (scope_out if scope_out else
           "（卡上没有写 `## 范围外` 一节 —— 默认口径：本次只做方案里的事，"
           "相邻功能与其缺陷**只报不改**；要动请先开新卡。）"))
    # 项目事实（六字段）：从方针卡注入，agent 不必自己去翻
    pol = read_policy(proj_id) if proj_id else None
    facts = str((pol or {}).get("项目事实") or "").strip()
    if facts:
        lines.append(f"## 项目事实（随卡下发，必须遵守）\n{facts}")
    # 结构地图指路（卡 029）：方针卡里已有地图就点名，不整段内联（免得每份任务书灌 20 行）。
    map_line = ""
    if str(((pol or {}).get("结构地图") or "")).strip():
        map_line = ("\n- 本项目方针卡有“结构地图”节（模块清单 + 每模块职责 + 主数据流）——"
                    "动手前先读它，把全局拉回上下文。")
    lines.append(
        "## 开工纪律\n"
        "- 先搜后写：动手前先列出仓库里已有的相关实现（grep 关键词），报清单再动手；"
        "工具函数一律进公共目录（不落在业务模块）。\n"
        "- 单实现直接写，不抽接口；出现第二个真实调用方再抽。\n"
        "- 修复新增兜底须报备：每条报“防的是什么 + 失败时用户看到什么”；"
        "防错误暴露（静默失败/假默认值）直接打回，防数据损坏留下但记录权衡。\n"
        "- 大改动交付附“数据流五句话”：数据从哪来 → 经过谁 → 落到哪 → 谁读它 → 本次动的是哪条链；"
        "写进回写的结果/证据（归档卡就是人能读的变更日志）。\n"
        "- 引用代码用 `路径:符号名`，**禁写行号**（行号一天就过期；要引用片段就给符号名或原文三五行）。"
        + map_line)
    # 开工拷问（2026-11-28 · 暮雨拍板）：把“用户拷问 AI”的 5 问随任务书下发；
    # 答案写进卡正文，MCP 侧进「进行中」/「待验收」时硬闸检查（desktop shared/interrogation.ts）。
    lines += _interrogation_block(d)
    if ziliao:
        lines.append(f"资料：{ziliao}")
    if tools:
        lines.append(f"工具提示：{', '.join(tools)}")
    if fy:
        lines.append(f"## 本次附言（优先级最高；与本任务既往记录冲突时以本条为准）\n{fy}")
    # 评审 / 设计类（卡 014 / 015）：纪律随任务书下发，否则执行方只会按自己习惯交一份
    # “看起来挺全”的评审 / 设计稿。
    if kind == "review":
        lines += REVIEW_AXES_BLOCK
    if kind == "design":
        lines += DESIGN_VARIANTS_BLOCK
        # R1–R5（2026-11-15）：设计卡必然动 UI —— 纪律与变体要求同时下发。
        lines += UI_DISCIPLINE_BLOCK
    # 验收双轴（卡 009）：两行自报落进 `结果记录`，**不新增 frontmatter 字段**
    # （“给任务多填一张表”那类补丁已被否定过）。项目没有契约时改为写“为何不需要”。
    has_contract = project_contract_exists(proj_id)
    lines.append(
        "## 验收双轴（回写时各写一行，写进结果记录）\n"
        "- 方案核销：<做完哪几条 / 共几条>\n"
        + ("- 契约自报：<触碰了契约哪一节 / 是否越界>\n" if has_contract else
           "- 契约自报：本项目无立项契约（或未登记 repo）—— 写明本次为何不需要契约四件\n"))
    lines.append(
        "## 回写（必须，自包含闭环）\n"
        f'完成后执行：{done_cmd} --结果 "<一句话结果>" [--证据 "<改动清单/验证输出路径>"]\n'
        "证据路径让验收人能顺着看到实物；回写后任务置为待验收，由人验收。")
    # 脱敏（卡 008）：任务书是要交给**外部** agent 的上下文，凭证形状一律遮掉。
    text = "\n".join(lines)
    text, redacted = _redact_secrets(text)
    if redacted:
        text += (f"\n\n> 已脱敏 {redacted} 处：任务书里命中了凭证形状（sk- / ghp_ / AKIA / bearer / "
                 "api_key=…）。原文仍在任务卡里，只是不随任务书出门。")
    return text


def prepare_dispatch(tid):
    """解析任务并组装派活要素。返回 (info, err)：info 为 dict，err 非空即失败。"""
    fn = locate_task(tid) or os.path.join(TASK_DIR, tid + ".md")   # 归档任务也可回看任务书
    if not os.path.exists(fn):
        return None, f"任务不存在: {tid}"
    d = parse_task(fn)
    if d is None:
        return None, "解析失败"
    proj_id = (d.get("项目") or [None])[0]
    reg = {p["id"]: p for p in load_all_projects()}
    p = reg.get(proj_id) if proj_id else None
    repo = p.get("repo") if p else None
    if not repo:
        return None, f"任务 {tid} 的项目 {proj_id} 在 registry 中无 repo 路径"
    done_cmd = f'python "{ROOT}/tegula.py" done {tid}'
    prompt = _build_prompt(d, tid, repo, done_cmd, fn)
    return {"d": d, "fn": fn, "repo": repo, "prompt": prompt, "done_cmd": done_cmd,
            "snapshot": os.path.join(TASK_DIR, f".dispatch-{tid}-{_now_ts()}.txt")}, ""


# 派活体检（卡 task-20261108-007）：单卡粒度上限。超过就是“这一张卡装着两件事”，
# 派出去必然返工 —— 阈值写成常量，别散在判断里。
DISPATCH_PLAN_MAX = 8
# 行号引用（卡 012 的反面）：`src/a.ts:123` 这种一天就过期。命中只提醒不拦。
_LINE_REF_RE = re.compile(r"[\w./\\\-]+\.(?:py|ts|tsx|js|cjs|mjs|vue|css|html|json|md):\d+")


def _dispatch_precheck(d, tid, force=False):
    """派活前置体检（一次列全缺项，分三档）。

    为什么不再“第一处失败就 return”：实测修一个派一次、派一次又被下一个缺项拦住，
    一轮下来点了七八次。现在把**所有**问题一次说清。
    三档（卡上定死）：
      · block     —— 不可跳过（终态 / 被阻塞 / 方案为空）
      · forceable —— `--force` 可放行（方案 > 8 条、已在进行中重复派活）
      · warn      —— 只提醒（验收清单为空、正文缺「范围外」节、含行号引用）
    验收清单**只提醒不拦**：实测 109 张非终态卡里 0 张填过该字段，硬拦会把派活全部锁死。
    """
    block, forceable, warn = [], [], []
    st = str(d.get("状态") or "")
    if st in _CLOSED_STATUSES:
        block.append(f"任务已终态（{st}），不派活")
    try:
        blk = blockers_of(tid)
    except Exception:
        blk = []
    if blk:
        who = "、".join(f"{b['id']}《{b['标题']}》{b['状态']}" for b in blk)
        block.append(f"被阻塞：前置 {who} 未完成（前置完成并验收后自动解锁）")
    plan_ok = [s for s in (d.get("方案") or []) if str(s).strip() and str(s).strip() != "- [ ]"]
    if not plan_ok:
        block.append("方案为空（只剩占位符）：空白任务书会让执行方自行猜测目标，先补方案再派")
    elif len(plan_ok) > DISPATCH_PLAN_MAX:
        forceable.append(
            f"方案 {len(plan_ok)} 条 > 单卡上限 {DISPATCH_PLAN_MAX}：一张卡装了两件事，建议拆卡"
            f"（确认仍要整卡派 → --force 放行）")
    if st == "进行中" and not force:
        forceable.append(
            "任务已在进行中（上次派活可能未闭环）：重复派活会开出第二个并发会话，"
            "存在同时写同一仓库的风险（确认上次已中断需重派 → --force）")
    if not [x for x in _as_list(d.get("验收清单")) if str(x).strip()]:
        warn.append("验收清单为空（只提醒：存量卡基本都没填，硬拦会把派活全锁死）")
    # 澄清口径不一致要**说出来**（2026-11-11 评审抓到的第 3 条）：桌面「复制为派工单」
    # 按 2026-11-09 S3=B 硬拦“没卷不许派”，CLI 任务书按过渡口径仍放行（存量卡 300+
    # 全都不会带卷，硬拦等于停掉 CLI 派活）。差异不是忘了，是刻意，但必须可见。
    if not _clarify_of(d):
        warn.append("这张卡没有声明澄清卷（`澄清: <卷>`）—— 桌面「复制为派工单」会拒，"
                    "CLI 任务书仍会生成（过渡口径）；要派就先出卷、答完、批准（只提醒）")
    body = str(d.get("_body") or "")
    if not _section_of(body, "范围外"):
        warn.append("正文缺「## 范围外（禁碰）」一节（只提醒：没有边界，执行方容易顺手改隔壁）")
    if _LINE_REF_RE.search("\n".join(plan_ok) + "\n" + body):
        warn.append("方案/正文里有「文件:行号」引用（只提醒）：行号一天就过期，改用 `路径:符号名`")
    return {"block": block, "forceable": forceable, "warn": warn}


def dispatch_task(tid, launch=True, force=False, dry_run=False, agent=None):
    """派活：生成完整任务书及 agent 启动命令。

    launch=True 时后台静默拉起 agent（旧行为，保留给 --go 用）；
    dry_run=True 时不拉起、不改变状态，只返回命令字符串供用户复制；
    agent 指定执行后端（hermes/claude/codex/kun），None 时从任务 frontmatter 读取。
    """
    info, err = prepare_dispatch(tid)
    if err:
        return False, err, None
    d, fn = info["d"], info["fn"]
    if is_frozen_task(d):
        return False, "这张卡已冻结（标签 冻结）—— 先解冻（去掉标签）再派", None
    # 体检一次列全（卡 007）：block 恒拦；forceable 只有 --force 才放行；warn 永远只提醒
    pre = _dispatch_precheck(d, tid, force)
    hard = list(pre["block"]) + ([] if force else list(pre["forceable"]))
    if hard:
        msg = "派活体检没过（一次列全，逐条修完再派）：\n- " + "\n- ".join(hard)
        if pre["warn"]:
            msg += "\n（另有只提醒项，不影响本次拦截）\n- " + "\n- ".join(pre["warn"])
        return False, msg, None
    # 确定执行后端
    if agent is None:
        agent = (d.get("agent") or "hermes").strip()
    cmd = _agent_cmd(agent, ["-z", info["prompt"], "chat", "--in", info["repo"]])
    if cmd is None:
        return False, f"未找到 {agent} 命令（PATH 里没有 {agent}）", None
    if dry_run:
        return True, "dry-run", cmd
    # 生成 run_id 并记录执行开始
    run_id = _gen_run_id(tid)
    log_agent_run(run_id, tid, agent, "started", detail=d.get("标题", "")[:40])
    if launch:
        # CREATE_NO_WINDOW：后台静默运行，不弹黑窗口；用户可在 Hermes 桌面端会话列表里直接查看进度
        try:
            subprocess.Popen(
                cmd,
                creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
            )
        except Exception as e:
            log_agent_run(run_id, tid, agent, "failed", detail=f"拉起失败: {e}")
            return False, f"拉起失败: {e}", None
        # 派单快照：本次实际下发的完整指令留底（使用数据不入 git），审计可回放
        try:
            with open(info["snapshot"], "w", encoding="utf-8") as f:
                f.write(info["prompt"])
        except Exception:
            pass
    if d.get("状态") != "进行中":
        d["状态"] = "进行中"
        d["派活时间"] = _now_ts()  # 记录派活时间戳（用于超时预警）
        d["_run_id"] = run_id  # 关联执行记录，done 时回写耗时
    if launch and str(d.get("附言") or "").strip():
        d["附言"] = ""            # 附言随真实派单下发并消费；dry-run/preview 不消费（预览即所得）
    if not str(d.get("创建") or "").strip():
        d["创建"] = _now_ts()
    d["更新"] = _bump_version(d.get("更新"))
    write_task_file(fn, d)
    log_activity("dispatch" if launch else "dry-dispatch", tid,
                 f"{os.path.basename(info['snapshot'])} · {(d.get('标题') or '')[:40]}")
    msg = ("已静默派活（桌面端会话列表可追踪）" if launch else "已生成派活命令")
    if pre["warn"]:
        msg += "\n注意（只提醒，未拦截）：\n- " + "\n- ".join(pre["warn"])
    return True, msg, cmd


def api_dispatch(id, force=False, dry_run=False):
    ok, msg, cmd = dispatch_task(id, force=force, dry_run=dry_run)
    if ok and dry_run and cmd:
        return ok, msg, cmd
    return ok, msg, None


def allowed_roots():
    """打开文件的白名单根：registry 中全部项目的 repo 路径。
    这是唯一授权面——看板/浏览器来的任意路径都必须落在这些根之内。"""
    roots = []
    for p in load_all_projects():
        r = str(p.get("repo") or "").strip()
        if r:
            roots.append(os.path.normcase(os.path.abspath(r)))
    return roots


def validate_open_path(path):
    """校验待打开路径是否在白名单内，返回 (abs_path, err)。err 非空即拒绝。

    拒绝面（安全优先，任何一条命中即拒）：
      1. 空路径 / 非法类型
      2. 含 NUL 或换行等控制字符（防命令拼接）
      3. 路径回溯：raw 含 .. 片段，或 realpath 后逃出所有白名单根
      4. 不在任何 registry 项目 repo 之内
    """
    raw = str(path or "").strip().strip('"').strip("'")
    if not raw:
        return None, "路径为空"
    if any(c in raw for c in ("\x00", "\n", "\r", "\t")):
        return None, "路径含非法控制字符"
    # 环境变量/变量展开一律不认：`%WINDIR%`、`${HOME}` 会被当成普通文件名，
    # abspath 后"恰好"落在项目根内 —— 是误放行，不是真包含。直接拒绝，
    # 避免将来有同名文件时被打开（当前数据用的是 ~，见下方展开）。
    if re.search(r"%[^/\\]*%|\$\{?[A-Za-z_]+\}?", raw):
        return None, "路径含环境变量或变量引用，不支持（请写展开后的绝对/相对路径）"
    if raw == "~" or raw.startswith("~/") or raw.startswith("~\\"):
        raw = os.path.join(os.path.expanduser("~"), raw[2:]) if len(raw) > 1 else os.path.expanduser("~")
    # 统一分隔符后按片段查回溯（兼容 / 与 \）
    if ".." in re.split(r"[/\\]+", raw):
        return None, "路径回溯（..）被拦截"
    ap = os.path.abspath(os.path.join(ROOT, raw)) if not os.path.isabs(raw) else os.path.abspath(raw)
    real = os.path.normcase(os.path.realpath(ap))
    roots = allowed_roots()
    if not roots:
        return None, "registry 中没有可用项目路径"
    for root in roots:
        rreal = os.path.normcase(os.path.realpath(root))
        if real == rreal or real.startswith(rreal + os.sep):
            return ap, ""
    return None, "路径不在允许范围内（仅限已注册项目的仓库内文件）"


def api_open_file(path):
    """用系统默认程序打开资料路径。先用白名单校验，再交给系统。
    目录用 explorer 打开（保持资源管理器窗口），文件用 cmd start（走默认关联程序）。"""
    ap, err = validate_open_path(path)
    if err:
        return False, err
    if not os.path.exists(ap):
        return False, f"路径不存在: {ap}"
    try:
        if os.path.isdir(ap):
            subprocess.Popen(["explorer", os.path.normpath(ap)],
                             creationflags=_NOWIN)
        else:
            # cmd start：第一个 "" 是窗口标题占位，避免带空格路径被当成标题
            subprocess.Popen(["cmd", "/c", "start", "", os.path.normpath(ap)],
                             shell=False, creationflags=_NOWIN)
        return True, "opened"
    except Exception as e:
        return False, f"打开失败: {e}"


# ---------- 自动化规则（P2：.rules.json + 内置两条，零依赖） ----------
RULES_PATH = os.path.join(TASK_DIR, ".rules.json")
DEFAULT_RULES = [
    {
        "id": "rule-1",
        "name": "方案全完成自动推进",
        "trigger": "field_change",
        "condition": {"field": "方案", "all_checked": True, "status": "进行中"},
        "action": {"type": "set_status", "value": "待验收"},
        "enabled": True,
    },
    {
        "id": "rule-2",
        "name": "超时任务提醒（48h 未回写）",
        "trigger": "timeout_check",
        "condition": {"status": "进行中", "hours_since_dispatch": 48},
        "action": {"type": "warn_badge"},
        "enabled": True,
    },
]


def _rules_path():
    """规则文件路径随 task-data/ 走（verify.py 会改 TASK_DIR，需动态取）。"""
    return os.path.join(TASK_DIR, ".rules.json")


def load_rules():
    """读规则；文件不存在则落盘默认规则；损坏则安全回退默认（不影响主流程）。"""
    p = _rules_path()
    if not os.path.exists(p):
        save_rules(DEFAULT_RULES)
        return [dict(r) for r in DEFAULT_RULES]
    try:
        with open(p, encoding="utf-8") as f:
            data = json.load(f)
        if isinstance(data, list):
            return [r for r in data if isinstance(r, dict)]
    except Exception:
        pass
    return [dict(r) for r in DEFAULT_RULES]


def save_rules(rules):
    """原子写规则文件（临时文件 + os.replace）。失败静默：规则不是主流程的硬依赖。"""
    try:
        os.makedirs(TASK_DIR, exist_ok=True)
        p = _rules_path()
        tmp = p + ".tmp"
        with open(tmp, "w", encoding="utf-8") as f:
            json.dump(rules, f, ensure_ascii=False, indent=2)
        os.replace(tmp, p)
        return True, ""
    except Exception as e:
        return False, str(e)


def _plan_all_checked(plan):
    """方案是否"全勾选"：至少有一项，且不存在未勾选项。"""
    items = [str(s) for s in (plan or []) if str(s).strip()]
    if not items:
        return False
    return all(re.search(r"\[x\]", s, re.I) for s in items)


def evaluate_rules(task, trigger, context=None):
    """按触发器执行匹配的启用规则，返回已执行规则名的列表。

    仅支持内置两种动作（任务书红线：不做复杂规则引擎）：
      - set_status：满足条件时改状态（写回文件的调用方负责落盘）
      - warn_badge：只做标记，不改状态
    规则文件损坏不影响主流程（load_rules 已兜底）。
    """
    ctx = context or {}
    fired = []
    for r in load_rules():
        if not r.get("enabled", True):
            continue
        if r.get("trigger") != trigger:
            continue
        cond = r.get("condition") or {}
        act = r.get("action") or {}
        if cond.get("all_checked"):
            if not _plan_all_checked(task.get("方案")):
                continue
            # 状态门：condition.status 显式声明才比对；未声明则默认只允许“进行中”
            # （自动推进的本质是“执行方干完了”，草稿/待办/已终态都不该被推走）
            want_status = cond.get("status", "进行中")
            if want_status and task.get("状态") != want_status:
                continue
            if act.get("type") == "set_status" and act.get("value"):
                task["状态"] = act["value"]
                fired.append(r.get("name") or r.get("id") or "未命名规则")
    return fired


# ---------- HTML 工具 ----------
def esc(s):
    """HTML 实体转义"""
    return (s or "").replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;").replace('"', "&quot;")


# ---------- HTTP ----------
LAST_REQUEST = time.time()   # 最近一次请求时刻：open 模式靠它判定窗口是否还开着

# 项目视图缓存（/status.json）：TTL 内复用扫描结果；任何写操作后立即失效。
# scan 全 registry 要跑十几条 git 子进程（每个项目 4 条），不能跟着看板 2s 轮询走。
_STATUS_CACHE = {"data": None, "ts": 0.0}
STATUS_TTL = 20.0            # 秒：项目状态 freshness 粒度，非实时要求
WRITE_ACTIONS = {"edit", "new", "archive", "delete", "restore", "dispatch", "reg_save", "review"}


def _status_snapshot_path():
    """扫描快照落盘路径（task-data/ 使用数据，不入 git）。"""
    return os.path.join(TASK_DIR, ".status-cache.json")


def _load_status_snapshot():
    """读上次扫描快照；损坏/不存在返回 None。用 mtime 当缓存时间戳。"""
    try:
        with open(_status_snapshot_path(), encoding="utf-8") as f:
            snap = json.load(f)
        ts = os.path.getmtime(_status_snapshot_path())
        if isinstance(snap.get("statuses"), list) and snap["statuses"]:
            snap["ts"] = int(ts)
            return snap
    except Exception:
        pass
    return None


def _save_status_snapshot(payload):
    """扫描完成落盘（原子写）；失败静默（快照只是加速，不兜底不报错）。"""
    try:
        os.makedirs(TASK_DIR, exist_ok=True)
        tmp = _status_snapshot_path() + ".tmp"
        with open(tmp, "w", encoding="utf-8") as f:
            json.dump(payload, f, ensure_ascii=False)
        os.replace(tmp, _status_snapshot_path())
    except Exception:
        pass


def project_status_payload(force=False):
    """供 /status.json 的项目状态负载（含建议层），带 TTL 缓存 + SWR + 快照。

    released 项目排到末尾；活跃区按 stuck > active > idle > dormant > unknown 排序，
    让有卡点、有动静的项目先出现在看板上。
    冷启动三级数据源（消除首进等待）：
      ① 内存 TTL 缓存（20s 内）→ ② 磁盘快照（上次扫描结果，读盘 <10ms 秒显）
      → ③ 同步全扫（并行，~0.7s）。命中 ② 时后台自动重扫换新（SWR）。
    """
    now = time.time()
    has_cache = _STATUS_CACHE["data"] is not None
    if has_cache and now - _STATUS_CACHE["ts"] < STATUS_TTL:
        return _STATUS_CACHE["data"]
    if has_cache and not force:
        # 过期但有旧数据：先给旧数据（标 stale），后台重扫，不阻塞响应
        threading.Thread(target=_rescan_status_bg, daemon=True).start()
        out = dict(_STATUS_CACHE["data"])
        out["stale"] = True
        return out
    # 冷启动：先试磁盘快照（秒显），后台重扫；无快照才同步扫
    if not force:
        snap = _load_status_snapshot()
        if snap:
            _STATUS_CACHE["data"] = snap
            _STATUS_CACHE["ts"] = now   # 快照视为"当前已知数据"，随后台重扫更新
            threading.Thread(target=_rescan_status_bg, daemon=True).start()
            snap["stale"] = True
            return snap
    return _scan_status_now()


_STATUS_SCAN_LOCK = threading.Lock()   # 防止 SWR 后台重扫重复起线程


def _rescan_status_bg():
    """后台重扫 /status.json 数据；持锁判定，完成前再来的请求拿旧缓存。"""
    if not _STATUS_SCAN_LOCK.acquire(blocking=False):
        return   # 已有线程在扫
    try:
        _scan_status_now()
    finally:
        _STATUS_CACHE["scanning"] = False
        _STATUS_SCAN_LOCK.release()


def _scan_status_now():
    """同步全量扫描：并行跑 git（每项目一个线程，IO 等待为主，12 项目×4 线程级提速）。"""
    reg = load_all_projects()
    results = [None] * len(reg)
    workers = []
    def _one(i, p):
        results[i] = scan_project_status(p)
    for i, p in enumerate(reg):
        th = threading.Thread(target=_one, args=(i, p), daemon=True)
        th.start(); workers.append(th)
    for th in workers:
        th.join()
    statuses = [s for s in results if s is not None]
    order = {"stuck": 0, "active": 1, "idle": 2, "dormant": 3, "unknown": 4, "released": 5}
    statuses.sort(key=lambda s: (order.get(s["health"], 9), (s["git"]["last_commit_days"] or 9999)))
    all_sugs = []
    for s in statuses:
        for u in suggest_actions(s):
            all_sugs.append({"project": s["name"], "text": u})
    if len(statuses) > 1:
        for u in suggest_cross_project(statuses):
            all_sugs.append({"project": None, "text": u})
    now = time.time()
    payload = {"statuses": statuses, "suggestions": all_sugs, "ts": int(now),
               "timeouts": find_timeout_tasks()}
    _STATUS_CACHE["data"] = payload
    _STATUS_CACHE["ts"] = now
    _save_status_snapshot(payload)   # 快照落盘：下次冷启动秒显
    return payload


# ---------- 快速添加语法（P1）：一行解析 优先级/标签/指派/截止/状态 ----------
QUICK_PRIO = {"p0": "高", "p1": "中", "p2": "低", "p3": "低"}


def parse_quick_add(text):
    """解析快速添加语法，返回 (fields, err)。

    语法示例：`Fix login p1 #backend @hermes due:09-10 to:待办`
      - p0/p1/p2/p3 → 优先级（高/中/低）
      - #tag        → 标签（可多个，自动去重）
      - @user       → 指派
      - due:MM-DD   → 截止（当年）
      - to:状态      → 初始状态（必须是合法状态值）
    未被识别的 token 原样拼回标题。
    """
    raw = str(text or "").strip()
    if not raw:
        return None, "内容为空"
    fields = {"标题": "", "状态": "待办", "优先级": "", "标签": [], "指派": "", "截止": ""}
    title_tokens, tags = [], []
    toks = raw.split()
    for tk in toks:
        low = tk.lower()
        if low in QUICK_PRIO and not fields["优先级"]:
            fields["优先级"] = QUICK_PRIO[low]
        elif tk.startswith("#") and len(tk) > 1:
            t = tk[1:].strip()
            if t and t not in tags:
                tags.append(t)
        elif tk.startswith("@") and len(tk) > 1:
            fields["指派"] = tk[1:].strip()
        elif low.startswith("due:") and len(tk) > 4:
            fields["截止"] = tk[4:].strip()
        elif low.startswith("to:") and len(tk) > 3:
            sv_ = tk[3:].strip()
            if sv_ in STATUSES:
                fields["状态"] = sv_
            else:
                return None, f"未知状态“{sv_}”（可选：{'/'.join(STATUSES)}）"
        else:
            title_tokens.append(tk)
    fields["标签"] = tags
    fields["标题"] = " ".join(title_tokens).strip()
    if not fields["标题"]:
        return None, "标题为空：语法 token 之外还要有任务标题"
    return fields, ""


def api_quick_add(text):
    fields, err = parse_quick_add(text)
    if err:
        return False, err
    return api_new(fields)


def api_natural_query(q):
    """自然语言查询接口。返回 (ok, msg, tasks)。"""
    tasks, err = parse_natural_query(q)
    if err:
        return False, err, None
    return True, f"找到 {len(tasks)} 个任务", tasks


def api_agent_runs(tid=None):
    """获取 agent 执行日志。"""
    return True, "ok", read_agent_runs(tid)


def api_rules(req):
    """规则读写：无 op 时返回当前规则列表；op=save 时整表替换。"""
    if req.get("op") == "save":
        rules = req.get("rules")
        if not isinstance(rules, list):
            return False, "rules 需为列表", None
        ok, err = save_rules(rules)
        return (ok, "saved" if ok else err, rules if ok else None)
    return True, "ok", load_rules()


def timeout_badge_hours(task, rules=None):
    """该任务是否命中“超时未回写”规则；命中返回阈值小时数，否则 None。"""
    if str(task.get("状态") or "") != "进行中":
        return None
    pd = task.get("派活时间")
    if not pd:
        return None
    try:
        hours = (time.time() - float(pd)) / 3600
    except (TypeError, ValueError):
        return None
    for r in (rules if rules is not None else load_rules()):
        if not r.get("enabled", True) or r.get("trigger") != "timeout_check":
            continue
        cond = r.get("condition") or {}
        if str(cond.get("status") or "进行中") != str(task.get("状态") or ""):
            continue
        try:
            th = float(cond.get("hours_since_dispatch") or 48)
        except (TypeError, ValueError):
            th = 48.0
        if hours >= th:
            return th
    return None


def _create_tray_icon():
    """生成托盘图标（16x16 PNG 字节）。"""
    img = Image.new("RGBA", (16, 16), (0, 0, 0, 0))
    draw = ImageDraw.Draw(img)
    draw.rounded_rectangle([1, 1, 15, 15], radius=3, fill="#9b8fc4")
    draw.text((8, 8), "寸", fill="white", anchor="mm")
    return img


# 端口池：方寸看板自动分配的端口范围（共 101 个端口）
PORT_POOL_START = 8753
PORT_POOL_END = 8853


def find_free_port(start=PORT_POOL_START, end=PORT_POOL_END):
    """在 [start, end] 范围内找第一个空闲端口。"""
    import socket
    for p in range(start, end + 1):
        with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
            try:
                s.bind(("127.0.0.1", p))
                return p
            except OSError:
                continue
    return None


# ── 端口文件：解决端口冲突 + 客户端自动发现 ──
PORT_FILE = os.path.join(DATA_DIR, ".tegula-port")


def _write_port_file(port):
    """写入端口文件：端口 | PID | 时间戳"""
    try:
        os.makedirs(DATA_DIR, exist_ok=True)
        data = f"{port}\n{os.getpid()}\n{int(time.time())}"
        tmp = PORT_FILE + ".tmp"
        with open(tmp, "w", encoding="utf-8") as f:
            f.write(data)
        os.replace(tmp, PORT_FILE)
    except Exception:
        pass


def _read_port_file():
    """读取端口文件并校验服务是否活着。返回 port 或 None。"""
    try:
        with open(PORT_FILE, encoding="utf-8") as f:
            lines = f.read().strip().splitlines()
        if len(lines) < 2:
            return None
        port = int(lines[0].strip())
        pid = int(lines[1].strip())
        # 校验 PID 是否活着（Windows: tasklist）
        if pid:
            try:
                r = subprocess.run(
                    ["tasklist", "/FI", f"PID eq {pid}", "/NH"],
                    capture_output=True, text=True, encoding="utf-8", errors="replace", timeout=5,
                    creationflags=_NOWIN
                )
                # tasklist 找不到进程时输出 "信息: 没有运行的任务匹配指定标准。"
                if "没有运行" in r.stdout or "no task" in r.stdout.lower():
                    _clear_port_file()
                    return None
            except Exception:
                pass
        # 校验端口是否响应
        if tegula_alive(port):
            return port
        else:
            # 端口文件过期
            _clear_port_file()
            return None
    except Exception:
        return None


def _clear_port_file():
    """清理端口文件。"""
    try:
        if os.path.exists(PORT_FILE):
            os.remove(PORT_FILE)
    except Exception:
        pass


def _diagnose_port_conflict(port):
    """诊断端口冲突，返回占用者信息。"""
    try:
        r = subprocess.run(
            ["netstat", "-ano"],
            capture_output=True, timeout=10,
            creationflags=_NOWIN
        )
        output = r.stdout.decode("gbk", errors="replace")
        for line in output.splitlines():
            if f":{port}" in line and "LISTENING" in line:
                parts = line.strip().split()
                pid = parts[-1]
                # 获取进程名
                r2 = subprocess.run(
                    ["tasklist", "/FI", f"PID eq {pid}", "/NH", "/FO", "CSV"],
                    capture_output=True, text=True, encoding="utf-8", errors="replace", timeout=5,
                    creationflags=_NOWIN
                )
                pname = pid
                for l2 in r2.stdout.splitlines():
                    if l2.strip():
                        cols = l2.strip().split(",")
                        if len(cols) >= 2:
                            pname = cols[0].strip('"')
                            break
                return pid, pname
    except Exception:
        pass
    return None, None


def tegula_alive(port):
    """该端口上是否已是一个活着的方寸看板。"""
    try:
        with urllib.request.urlopen(f"http://127.0.0.1:{port}/ping", timeout=1.5) as r:
            return r.status == 200
    except Exception:
        return False


def find_edge():
    for p in (
        r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe",
        r"C:\Program Files\Microsoft\Edge\Application\msedge.exe",
    ):
        if os.path.exists(p):
            return p
    return None


# ── 竞品档案（2026-11-07，REV-007 的 P1 第一刀）──────────────────────────
#
# 口径（10-17 暮雨拍板，四条里用到的三条）：
#   · 采集动作**分发给已配置的 agent** 执行，方寸不自建爬虫、不联网抓页面；
#   · 竞品范围**按项目登记**，跟方针卡走（registry.yaml 每个项目可选 competitors 段）；
#   · 默认**手动触发**，不做定时。
#
# 写 registry 的纪律与 addProject 同源：**文本块插入**（禁 load+dump，那会洗掉注释与键顺序），
# 写前备份、写后自校验（项目数不变、竞品数恰 +1、YAML 仍可解析）。

def _registry_lines():
    with open(REGISTRY_PATH, encoding="utf-8") as f:
        return f.read().splitlines()


def _find_project_block(lines, pid):
    """返回 (start, end)：start = `- id: <pid>` 那一行下标；end = 该块结束（不含）下标。

    ⚠ 2026-11-07 修：不能拿 `^\\s*-\\s` 当"下一个项目" —— `competitors` 段里的
    `      - name: Linear` 也是这个形状，会把块**提前截断**，于是第二条竞品写到
    上一个项目的块里。只认与项目项同缩进（2 空格）的 `- id:` 行。
    """
    start = -1
    for i, raw in enumerate(lines):
        if re.match(r"^\s*-\s*id:\s*" + re.escape(pid) + r"\s*$", raw):
            start = i
            break
    if start < 0:
        return (-1, -1)
    end = len(lines)
    for j in range(start + 1, len(lines)):
        raw = lines[j]
        # 下一个项目项：与项目条目同缩进的 `- id:`，不是任意缩进的 `- `
        if re.match(r"^  -\s+id:\s*\S", raw):
            end = j
            break
        # 顶层键（released: / 注释以外的 section）
        if raw and not raw.startswith((" ", "\t")):
            end = j
            break
    return (start, end)


def _registry_project_ids(lines):
    """从**文本行**里抓项目 id（只认同缩进的 `- id:` 行）。

    单独抽成纯函数，是为了让"写前项目数不变"这条护栏**可测**：
    直接喂一段被意外插入 `- id: ghost` 的文本，就能验它抓得出来。
    """
    out = []
    for ln in lines:
        m = re.match(r"^  -\s+id:\s*(\S+)", ln)
        if m:
            out.append(m.group(1))
    return out


def _parse_competitor_rows(lines, start, end):
    """从**文本行**里解析某个项目块的 competitors 段。

    为什么不用 `parse_registry`：它是零依赖手写解析器，只认 services 的嵌套列表，
    `competitors:` 下的 `- name:` 会被当成**另一个项目**（实测：加一条竞品，
    `parse_registry` 就从 1 个项目变成 2 个）—— 那会污染 next / report / MCP / 盘点。
    这里按固定缩进读文本，与 `add_competitor` 的写入格式严格对齐，写前自校验也复用它。
    """
    comp_at = -1
    for i in range(start, end):
        if re.match(r"^\s{2,}competitors:\s*$", lines[i]):
            comp_at = i
            break
    if comp_at < 0:
        return []
    rows = []
    cur = None
    for i in range(comp_at + 1, end):
        raw = lines[i]
        if not raw.strip():
            continue
        indent = len(raw) - len(raw.lstrip())
        s = raw.strip()
        if indent <= 4:            # 缩进退回项目属性级 → 竞品段结束
            break
        if s.startswith("- "):
            cur = {}
            rows.append(cur)
            s = s[2:].strip()
        if cur is None:
            continue
        kv = re.match(r"^([^:]+):\s*(.*)$", s)
        if kv:
            cur[kv.group(1).strip()] = str(kv.group(2)).strip().strip("'\"")
    return [
        {"name": str(r.get("name") or ""), "url": str(r.get("url") or ""), "focus": str(r.get("focus") or "")}
        for r in rows if r.get("name")
    ]


def load_competitors(pid=None):
    """读竞品档案。pid 为空 → 全部项目。返回 {项目id: [ {name,url,focus} ]}。

    ⚠ 走纯文本解析（见 `_parse_competitor_rows`），不依赖 `parse_registry` 的通用结构。
    """
    if not os.path.exists(REGISTRY_PATH):
        return {}
    lines = _registry_lines()
    out = {}
    for p in (parse_registry(REGISTRY_PATH) or []):
        if not isinstance(p, dict):
            continue
        the_id = str(p.get("id") or "")
        if not the_id or (pid and the_id != str(pid)):
            continue
        start, end = _find_project_block(lines, the_id)
        if start < 0:
            continue
        rows = _parse_competitor_rows(lines, start, end)
        if rows:
            out[the_id] = rows
    return out


def add_competitor(pid, name, url, focus=""):
    """给某个项目登记一条竞品。文本块插入 + 写前备份 + 写后自校验。返回 (ok, msg)。"""
    pid = str(pid or "").strip()
    name = str(name or "").strip()
    url = str(url or "").strip()
    focus = str(focus or "").strip()
    if not pid or not name:
        return (False, "项目 id 和竞品名都不能为空")
    if not url:
        return (False, "竞品要有一个能打开的地址（URL）—— 没有地址的“竞品”没法采集")
    lines0 = _registry_lines()
    # 项目 id 直接从**文本**抓（不经过 parse_registry 的通用解析）：
    # 若 registry 里已有 competitors 段而解析器还不认它，用解析结果会把竞品误当项目，
    # 于是"项目数不变"这条自校验自己就是假的。
    ids = _registry_project_ids(lines0)
    if pid not in ids:
        return (False, f"registry 里没有项目「{pid}」")
    before = load_competitors(pid).get(pid, [])
    if any(c["name"] == name for c in before):
        return (False, f"「{pid}」里已经有同名竞品「{name}」了（改它请先删）")

    lines = _registry_lines()
    start, end = _find_project_block(lines, pid)
    if start < 0:
        return (False, f"定位不到项目块「{pid}」（registry 结构与预期不同）")
    new_item = [f"      - name: {yaml_scalar(name)}", f"        url: {yaml_scalar(url)}"]
    if focus:
        new_item.append(f"        focus: {yaml_scalar(focus)}")

    # 已有 competitors 段 → 插在它列表末尾；没有 → 插在项目块最后一行非空行之后
    comp_at = -1
    for i in range(start, end):
        if re.match(r"^\s{2,}competitors:\s*$", lines[i]):
            comp_at = i
            break
    out = list(lines)
    if comp_at >= 0:
        # 跳过**整个** competitors 段（缩进 > 4 的都是它的列表项/属性行）。
        # 只跳 `- name:` 那一行会停在第一条的属性行上，第二条竞品就会插进别人中间 → YAML 坏。
        ins = comp_at + 1
        while ins < end:
            ln = lines[ins]
            if not ln.strip():
                ins += 1
                continue
            if (len(ln) - len(ln.lstrip())) > 4:
                ins += 1
                continue
            break
        block = new_item
    else:
        ins = end
        while ins > start + 1 and not out[ins - 1].strip():
            ins -= 1
        block = ["    competitors:"] + new_item
    out[ins:ins] = block
    insert_at, insert_count = ins, len(block)

    text = "\n".join(out) + "\n"
    # ── 写前自校验（零依赖，不用 PyYAML —— core.py 只用标准库）────────────
    # 三条都过才准写：项目 id 序列不变 · 目标块之外逐行不变 · 新竞品能读回且数量恰 +1
    newlines = text.splitlines()
    new_ids = _registry_project_ids(newlines)
    if new_ids != ids:
        return (False, f"项目 id 序列变了（{len(ids)} → {len(new_ids)}），已放弃写入")
    if (len(newlines) - len(lines) != insert_count
            or newlines[:insert_at] != lines[:insert_at]
            or newlines[insert_at + insert_count:] != lines[insert_at:]):
        return (False, "插入位置之外出现了改动，已放弃写入（本操作只该动这一处）")
    ns, ne = _find_project_block(newlines, pid)
    got = _parse_competitor_rows(newlines, ns, ne)
    if len(got) != len(before) + 1 or not any(r["name"] == name and r["url"] == url for r in got):
        return (False, "写入后读不到刚加的那条竞品（或数量不对），已放弃写入")

    backup_ok = False
    try:
        if os.path.exists(REGISTRY_PATH):
            shutil.copy(REGISTRY_PATH, REGISTRY_BAK)
            backup_ok = True
        tmp = REGISTRY_PATH + ".tmp"
        with open(tmp, "w", encoding="utf-8") as f:
            f.write(text)
        os.replace(tmp, REGISTRY_PATH)
    except Exception as e:
        return (False, f"写入失败：{e}")
    # 写后读回自证：读不到就还原备份（不许"写了就算"）
    after = load_competitors(pid).get(pid, [])
    if not any(r["name"] == name and r["url"] == url for r in after):
        if backup_ok:
            try: shutil.copy(REGISTRY_BAK, REGISTRY_PATH)
            except Exception: pass
        return (False, "写后读回不到这条竞品，已还原备份")
    return (True, f"已登记竞品「{name}」到「{pid}」")


def competitors_dir(pid=""):
    """采集数据与任务单的落点（方寸自己的数据根，**不写项目仓库**）。"""
    d = os.path.join(TASK_DIR, "competitors")
    return os.path.join(d, str(pid)) if pid else d


def render_competitor_task(pid):
    """生成采集任务单（给 agent 执行的 md）。**不含任何密钥**：只有地址、关注点、要回填的字段。"""
    rows = load_competitors(pid).get(str(pid), [])
    if not rows:
        return ""
    today = datetime.datetime.now().strftime("%Y-%m-%d")
    L = [f"# 竞品采集任务单 · {pid}（{today}）", ""]
    L.append("> 这份单子是给 **agent** 执行的：方寸不联网、不自建爬虫（REV-007 拍板 C 方案）。")
    L.append("> 采集完把结果写成 md 回填到 `task-data/competitors/%s/` 下，再用 `tegula competitor report --project %s` 看。" % (pid, pid))
    L.append("")
    L.append("## 要采的")
    L.append("")
    L.append("| 竞品 | 地址 | 关注什么 | 上次采集 |")
    L.append("|---|---|---|---|")
    for r in rows:
        L.append(f"| {r['name']} | {r['url']} | {r['focus'] or '（没写）'} | （未记录） |")
    L.append("")
    L.append("## 回填要求")
    L.append("")
    L.append("- 每个竞品一段：`## <竞品名>` + 三行 `变更：` / `影响：` / `证据：`（证据必须指到具体页面或截图名）")
    L.append("- 只写观察到的变化，不写评价；没变化就写“无变化”，别编")
    L.append("")
    return "\n".join(L) + "\n"


def write_competitor_task(pid):
    """把采集任务单落盘，返回路径（空串 = 没有竞品可采）。"""
    text = render_competitor_task(pid)
    if not text:
        return ""
    d = competitors_dir(pid)
    os.makedirs(d, exist_ok=True)
    p = os.path.join(d, "采集任务单.md")
    # core.py 是零依赖标准库模块，没有 atomic_write（那是桌面侧 TS 的）；
    # 与 write_task_file 同款：tmp + os.replace
    tmp = p + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        f.write(text)
    os.replace(tmp, p)
    return p


def competitor_reports(pid=""):
    """读 agent 回填的采集结果（除任务单外的 md）。返回 [(文件名, 文本)]。

    pid 为空时要**递归各项目子目录** —— 数据都落在 `competitors/<pid>/` 下，
    只读根目录会永远返回空，于是 `tegula competitor report`（不带 --project）假报"没采过"。
    """
    base = competitors_dir()
    dirs = []
    if pid:
        dirs.append((competitors_dir(pid), ""))
    else:
        dirs.append((base, ""))
        if os.path.isdir(base):
            for sub in sorted(os.listdir(base)):
                p = os.path.join(base, sub)
                if os.path.isdir(p):
                    dirs.append((p, sub + "/"))
    out = []
    for d, prefix in dirs:
        if not os.path.isdir(d):
            continue
        for name in sorted(os.listdir(d)):
            if not name.endswith(".md") or name == "采集任务单.md":
                continue
            p = os.path.join(d, name)
            try:
                with open(p, encoding="utf-8") as f:
                    out.append((prefix + name, f.read()))
            except Exception:
                continue
    return out


def check_registry_consistency():
    """检查 registry.yaml 与 Hermes 侧项目的一致性。只报告，不自动修复。

    三项检查：
    1. 路径有效性：每个 registry 条目的 repo 是否存在
    2. 待注册项：registry 中有但 Hermes 中没有
    3. 漂移项：Hermes 中有但 registry 中没有（手动创建/已删除残留）
    """
    issues = []
    reg = load_all_projects()

    # 1. 路径有效性
    for p in reg:
        repo = p.get("repo", "")
        if repo and not os.path.isdir(repo):
            issues.append(f"[路径失效] {p.get('id', '?')} 的 repo 不存在：{repo}")

    # 2 & 3. 与 Hermes 侧对比
    try:
        # ⚠ 2026-10-30：`text=True` 走的是**系统 locale**（本机 cp936/GBK），而 hermes 的输出
        #   是 UTF-8 的项目名 —— 解码在线程里炸掉后 `stdout` 变成 None，下面 `.splitlines()`
        #   直接把 `tegula doctor` 打成 AttributeError。这里显式按 UTF-8 解、解不出的替换掉，
        #   并且对 stdout 为空也留一条可读的话（doctor 只读，绝不能因为外部命令坏掉就崩）。
        out = subprocess.run(["hermes", "project", "list"],
                             capture_output=True, text=True, encoding="utf-8", errors="replace",
                             timeout=30,
                             creationflags=_NOWIN)
    except Exception as e:
        issues.append(f"[hermes 不可达] 无法获取 Hermes 项目列表：{e}")
        return issues

    hermes_ids = set()
    for line in (out.stdout or "").splitlines():
        s = line.strip()
        if s.startswith("*"):
            s = s[1:].strip()
        parts = s.split()
        if parts:
            hermes_ids.add(parts[0])

    # registry → Hermes：缺少
    for p in reg:
        pid = p.get("id", "")
        if pid and pid not in hermes_ids:
            issues.append(f"[待注册] {pid} 在 registry 中但未注册到 Hermes（ tegula hermes-sync 可注册）")

    # Hermes → registry：漂移
    reg_ids = {p.get("id", "") for p in reg}
    for hpid in hermes_ids:
        if hpid not in reg_ids:
            issues.append(f"[漂移] {hpid} 在 Hermes 中存在但不在 registry 中（可能手动创建或已删除残留）")

    return issues


def _relative_time(days):
    """将天数差转成人类可读的相对时间。"""
    if days is None:
        return "无"
    if days == 0:
        return "今天"
    if days == 1:
        return "昨天"
    if days < 7:
        return f"{days}天前"
    if days < 30:
        return f"{days // 7}周前"
    return f"{days // 30}月前"


def _scan_git_remote(repo):
    """扫描远程仓库状态。返回 dict，无 git/无远程时返回最小信息。"""
    remote = {
        "has_git": False,
        "has_remote": False,
        "remote_url": None,
        "upstream_branch": None,
        "ahead": 0,
        "behind": 0,
        "last_push_days": None,
        "unpushed_commits": 0,
    }

    if not repo or not os.path.isdir(os.path.join(repo, ".git")):
        return remote

    remote["has_git"] = True

    # 检查是否有远程
    try:
        r = subprocess.run(["git", "remote", "get-url", "origin"],
                            capture_output=True, text=True, encoding="utf-8", errors="replace", timeout=10, cwd=repo,
                            creationflags=_NOWIN)
        if r.returncode != 0 or not r.stdout.strip():
            return remote
        remote["has_remote"] = True
        remote["remote_url"] = r.stdout.strip()
    except Exception:
        return remote

    # 检查上游分支
    try:
        r = subprocess.run(["git", "rev-parse", "--abbrev-ref", "@{u}"],
                            capture_output=True, text=True, encoding="utf-8", errors="replace", timeout=10, cwd=repo,
                            creationflags=_NOWIN)
        if r.returncode == 0 and r.stdout.strip():
            remote["upstream_branch"] = r.stdout.strip()
    except Exception:
        pass

    # ahead/behind
    try:
        r = subprocess.run(["git", "rev-list", "--left-right", "--count", "@{u}...HEAD"],
                            capture_output=True, text=True, encoding="utf-8", errors="replace", timeout=10, cwd=repo,
                            creationflags=_NOWIN)
        if r.returncode == 0 and r.stdout.strip():
            parts = r.stdout.strip().split()
            if len(parts) == 2:
                remote["behind"] = int(parts[0])
                remote["ahead"] = int(parts[1])
                remote["unpushed_commits"] = int(parts[1])
    except Exception:
        pass

    # 最后推送时间（通过 reflog 或 push 引用）
    try:
        r = subprocess.run(
            ["git", "for-each-ref", "--format=%(push:committerdate:unix)",
             "refs/heads"],
            capture_output=True, text=True, encoding="utf-8", errors="replace", timeout=10, cwd=repo,
            creationflags=_NOWIN)
        if r.returncode == 0 and r.stdout.strip() and r.stdout.strip() != "0":
            push_ts = int(r.stdout.strip())
            remote["last_push_days"] = int((time.time() - push_ts) / 86400)
    except Exception:
        pass

    return remote


def scan_project_status(p):
    """扫描单个项目，返回结构化状态 dict。

    released 段的项目直接跳过扫描，健康度标 released。
    感知层（仅非 released）：
    - git 活动：近 7 天提交数、最后提交天数、未提交改动数、当前分支
    - 任务关联：活跃任务数、进行中/待办/阻塞数、阻塞任务标题
    - 增强信息：进行中任务详情、阻塞详情、卡片建议
    - 远程仓库：是否关联远程、分支跟踪、ahead/behind、最后推送时间
    """
    pid = p.get("id", "")
    repo = p.get("repo", "")
    name = p.get("name", pid)
    is_released = p.get("_released", False)

    s = {
        "id": pid,
        "name": name,
        "repo": repo,
        "released": is_released,
        "git": {"recent_commits": 0, "last_commit_days": None, "uncommitted": 0, "active_branch": None},
        # ⚠ 口径（2026-10-27 修）：`done` 以前把“完成 + 驳回”混在一起，而 cli 又把它显示成
        #   “N 待验收”—— 于是报告里的"待验收"根本不是待验收（实测全库 0 张待验收，报告却报 26）。
        #   现在七个状态各归各桶，且各桶之和 == total（见下方累加处的守卫注释）。
        "tasks": {
            "total": 0,
            "draft": 0,             # 草稿
            "waiting_approval": 0,  # 待审批（AI 产出，等用户点头）
            "pending": 0,           # 待办
            "active": 0,            # 进行中
            "accepting": 0,         # 待验收
            "done": 0,              # 完成（**不含**驳回）
            "rejected": 0,          # 驳回
            "blocked": 0,
            "blocked_names": [],
        },
        "health": "released" if is_released else "unknown",
        "summary": "已发布 / 无后续计划" if is_released else "",
        # 增强字段
        "active_tasks": [],       # 进行中任务列表 [{id, title, plan_done, plan_total}]
        "blocked_detail": [],     # 阻塞详情 [{id, title, blocker_title}]
        "suggestions": [],        # 卡片内嵌建议
        "remote": None,           # 远程仓库状态
    }

    if is_released:
        return s

    # --- git 活动 ---
    if repo and os.path.isdir(os.path.join(repo, ".git")):
        try:
            r = subprocess.run(["git", "log", "--since=7 days ago", "--oneline"],
                                capture_output=True, text=True, encoding="utf-8", errors="replace", timeout=10, cwd=repo,
                                creationflags=_NOWIN)
            commits = [l for l in r.stdout.strip().splitlines() if l.strip()]
            s["git"]["recent_commits"] = len(commits)

            r = subprocess.run(["git", "log", "-1", "--format=%ct"],
                                capture_output=True, text=True, encoding="utf-8", errors="replace", timeout=10, cwd=repo,
                                creationflags=_NOWIN)
            if r.stdout.strip():
                days_ago = int((time.time() - int(r.stdout.strip())) / 86400)
                s["git"]["last_commit_days"] = days_ago

            r = subprocess.run(["git", "status", "--porcelain"],
                                capture_output=True, text=True, encoding="utf-8", errors="replace", timeout=10, cwd=repo,
                                creationflags=_NOWIN)
            changes = [l for l in r.stdout.strip().splitlines() if l.strip()]
            s["git"]["uncommitted"] = len(changes)

            r = subprocess.run(["git", "branch", "--show-current"],
                                capture_output=True, text=True, encoding="utf-8", errors="replace", timeout=10, cwd=repo,
                                creationflags=_NOWIN)
            s["git"]["active_branch"] = r.stdout.strip()
        except Exception:
            pass

    # --- 远程仓库状态 ---
    s["remote"] = _scan_git_remote(repo)

    # --- 任务关联 ---
    for t in load_tasks(project=pid, view="active"):
        if is_frozen_task(t):
            continue
        s["tasks"]["total"] += 1
        st = t.get("状态", "")
        tid = t.get("id", "")
        title = t.get("标题", tid)

        if st == "进行中":
            s["tasks"]["active"] += 1
            # 计算方案进度
            plan = t.get("方案", [])
            plan_total = len(plan)
            plan_done = sum(1 for p in plan if re.search(r'\[x\]', p, re.I))
            s["active_tasks"].append({
                "id": tid,
                "title": title,
                "plan_done": plan_done,
                "plan_total": plan_total,
            })
        elif st == "草稿":
            s["tasks"]["draft"] += 1
        elif st == "待审批":
            s["tasks"]["waiting_approval"] += 1
        elif st == "待办":
            s["tasks"]["pending"] += 1
        elif st == "待验收":
            s["tasks"]["accepting"] += 1
        elif st == "完成":
            s["tasks"]["done"] += 1
        elif st == "驳回":
            s["tasks"]["rejected"] += 1

        blk = blockers_of(tid)
        if blk:
            s["tasks"]["blocked"] += 1
            for b in blk:
                btitle = b.get("标题") or b.get("id", "")
                s["tasks"]["blocked_names"].append(btitle)
                s["blocked_detail"].append({
                    "id": tid,
                    "title": title,
                    "blocker_title": btitle,
                })

    # --- 健康度判定 ---
    git, tasks = s["git"], s["tasks"]
    if tasks["blocked"] > 0:
        s["health"] = "stuck"
    elif git["recent_commits"] > 0 or tasks["active"] > 0:
        s["health"] = "active"
    elif tasks["total"] == 0 and (git["last_commit_days"] is None or git["last_commit_days"] > 30):
        s["health"] = "dormant"
    elif tasks["total"] > 0:
        s["health"] = "idle"
    else:
        s["health"] = "unknown"

    # --- 摘要 ---
    parts = [f"最近提交: {_relative_time(git['last_commit_days'])}"]
    parts.append(f"未提交改动: {git['uncommitted']}文件" if git["uncommitted"] else "未提交改动: 0")

    if tasks["blocked"] > 0:
        bn = "、".join(tasks["blocked_names"][:3])
        if len(tasks["blocked_names"]) > 3:
            bn += f" 等{len(tasks['blocked_names'])}项"
        parts.append(f"阻塞: {bn}")
    else:
        parts.append("阻塞: 无")

    s["summary"] = "  ".join(parts)

    # --- 卡片内嵌建议 ---
    s["suggestions"] = suggest_actions(s)

    return s


def suggest_actions(s):
    """从单个项目状态推导出可执行建议（被动展示，不主动派活）。"""
    git, tasks = s["git"], s["tasks"]
    sugs = []

    if s["health"] == "stuck" and tasks["blocked_names"]:
        bn = tasks["blocked_names"][0]
        sugs.append(f"解除阻塞：“{bn}”完成后可解锁下游任务")

    if git["uncommitted"] > 5 and tasks["active"] == 0 and s["health"] != "released":
        sugs.append(f"整理 {git['uncommitted']} 个未提交改动：建“整理并提交”任务？")

    if s["health"] == "dormant" and tasks["total"] == 0:
        sugs.append("停滞 >30 天且无任务：建议标记 released 或建激活任务")

    if tasks["total"] > 0 and tasks["active"] == 0 and tasks["blocked"] == 0 and tasks["pending"] > 0:
        sugs.append(f"有 {tasks['pending']} 个待办但无进行中：可激活一项")

    return sugs


def suggest_cross_project(statuses):
    """跨项目建议：哪些该关注、哪些该激活。"""
    sugs = []
    stuck = [s for s in statuses if s["health"] == "stuck"]
    dormant = [s for s in statuses if s["health"] == "dormant"]
    uncommitted_heavy = [s for s in statuses
                         if s["git"]["uncommitted"] > 10 and s["health"] != "released"]

    if stuck:
        names = "、".join(s["name"] for s in stuck)
        sugs.append(f"优先处理卡住项目：{names}")

    if dormant:
        names = "、".join(s["name"] for s in dormant)
        sugs.append(f"长期停滞项目需决策（继续/挂起）：{names}")

    if uncommitted_heavy:
        names = "、".join(s["name"] for s in uncommitted_heavy)
        sugs.append(f"大量未提交改动需关注：{names}")

    return sugs


def find_timeout_tasks(threshold_hours=24):
    """查找进行中但超过 threshold_hours 未回写的任务。"""
    timeouts = []
    for t in load_tasks(view="active"):
        if is_frozen_task(t):
            continue
        if t.get("状态") != "进行中":
            continue
        dispatched = t.get("派活时间")
        if not dispatched:
            continue
        try:
            ts = float(dispatched)
        except (ValueError, TypeError):
            continue
        hours = (time.time() - ts) / 3600
        if hours >= threshold_hours:
            timeouts.append({
                "id": t["id"],
                "title": t.get("标题", ""),
                "project": (t.get("项目") or ["?"])[0],
                "hours": int(hours),
            })
    timeouts.sort(key=lambda x: -x["hours"])
    return timeouts


# ---------- 笔记模块（P0）：文本文件管理 + 任务关联 ----------
_NOTES_DIR = os.path.join(DATA_DIR, "notes")
_NOTES_INDEX = os.path.join(TASK_DIR, ".notes-index.json")

def _ensure_notes_dir():
    """确保笔记目录存在。"""
    os.makedirs(_NOTES_DIR, exist_ok=True)
    os.makedirs(TASK_DIR, exist_ok=True)

def _load_notes_index():
    """加载笔记索引（任务id -> 笔记文件列表的映射）。"""
    _ensure_notes_dir()
    if not os.path.exists(_NOTES_INDEX):
        return {}
    try:
        with open(_NOTES_INDEX, encoding="utf-8") as f:
            return json.load(f)
    except Exception:
        return {}

def _save_notes_index(index):
    """保存笔记索引。"""
    _ensure_notes_dir()
    try:
        tmp = _NOTES_INDEX + ".tmp"
        with open(tmp, "w", encoding="utf-8") as f:
            json.dump(index, f, ensure_ascii=False, indent=2)
        os.replace(tmp, _NOTES_INDEX)
    except Exception:
        pass

def _gen_note_id():
    """生成笔记文件名（时间戳 + 随机后缀）。"""
    import uuid
    ts = datetime.datetime.now().strftime("%Y%m%d_%H%M%S")
    return f"note_{ts}_{uuid.uuid4().hex[:6]}"

def api_note_create(title="", content="", task_id=None):
    """创建新笔记。
    
    返回 (ok, note_id_or_err)。
    """
    _ensure_notes_dir()
    note_id = _gen_note_id()
    note_file = os.path.join(_NOTES_DIR, f"{note_id}.md")
    
    # 写入笔记文件
    try:
        with open(note_file, "w", encoding="utf-8") as f:
            f.write(f"# {title}\n\n{content}")
    except Exception as e:
        return False, str(e)
    
    # 更新索引
    index = _load_notes_index()
    if task_id:
        if task_id not in index:
            index[task_id] = []
        if note_id not in index[task_id]:
            index[task_id].append(note_id)
        _save_notes_index(index)
    
    return True, note_id

def api_note_get(note_id):
    """获取笔记内容。"""
    note_file = os.path.join(_NOTES_DIR, f"{note_id}.md")
    if not os.path.exists(note_file):
        return None
    try:
        with open(note_file, encoding="utf-8") as f:
            text = f.read()
        # 解析 frontmatter 和正文
        title = ""
        content = text
        if text.startswith("# "):
            lines = text.split("\n", 2)
            title = lines[0][2:].strip()
            content = lines[2].strip() if len(lines) > 2 else ""
        return {
            "id": note_id,
            "title": title,
            "content": content,
            "file": note_file,
            "mtime": int(os.path.getmtime(note_file)),
        }
    except Exception:
        return None

def api_note_update(note_id, title=None, content=None):
    """更新笔记内容。"""
    note_file = os.path.join(_NOTES_DIR, f"{note_id}.md")
    if not os.path.exists(note_file):
        return False, "not found"
    
    try:
        existing = api_note_get(note_id)
        if not existing:
            return False, "not found"
        
        new_title = title if title is not None else existing["title"]
        new_content = content if content is not None else existing["content"]
        
        with open(note_file, "w", encoding="utf-8") as f:
            f.write(f"# {new_title}\n\n{new_content}")
        return True, "ok"
    except Exception as e:
        return False, str(e)

def api_note_delete(note_id):
    """删除笔记。"""
    note_file = os.path.join(_NOTES_DIR, f"{note_id}.md")
    if os.path.exists(note_file):
        try:
            os.remove(note_file)
        except Exception:
            pass
    
    # 从索引中移除
    index = _load_notes_index()
    for tid in list(index.keys()):
        if note_id in index[tid]:
            index[tid].remove(note_id)
            if not index[tid]:
                del index[tid]
    _save_notes_index(index)
    return True, "ok"

def api_note_attach(note_id, task_id):
    """将笔记关联到任务。"""
    index = _load_notes_index()
    if task_id not in index:
        index[task_id] = []
    if note_id not in index[task_id]:
        index[task_id].append(note_id)
    _save_notes_index(index)
    return True, "ok"

def api_note_detach(note_id, task_id):
    """取消笔记与任务的关联。"""
    index = _load_notes_index()
    if task_id in index and note_id in index[task_id]:
        index[task_id].remove(note_id)
        if not index[task_id]:
            del index[task_id]
    _save_notes_index(index)
    return True, "ok"

def api_notes_for_task(task_id=None):
    """获取任务关联的所有笔记（task_id=None 或 '__all__' 返回全部）。"""
    index = _load_notes_index()
    notes = []
    if task_id and task_id != "__all__":
        note_ids = index.get(task_id, [])
    else:
        # 扫描笔记目录获取所有笔记
        _ensure_notes_dir()
        note_ids = []
        for fn in os.listdir(_NOTES_DIR):
            if fn.endswith('.md'):
                note_ids.append(fn[:-3])
    for nid in note_ids:
        n = api_note_get(nid)
        if n:
            notes.append(n)
    return notes

def api_note_import_file(file_path=None, task_id=None, content=None, filename=None):
    """从文件导入笔记（CLI/Electron 传路径版）。
    
    browser: api_note_import_file(content=<text>, filename="xxx.md")
    CLI:    api_note_import_file("/path/to/file.md")
    返回 (ok, note_id_or_err)。
    """
    if content is None:
        # 路径模式（CLI/Electron）
        if not file_path or not os.path.exists(file_path):
            return False, "file not found"
        try:
            with open(file_path, encoding="utf-8") as f:
                content = f.read()
        except Exception as e:
            return False, str(e)
        if filename is None:
            filename = os.path.basename(file_path)
    
    # 从文件名提取标题
    title = os.path.splitext(filename or "untitled")[0]
    
    # 如果内容以 # 标题 开头，提取它
    if content.startswith("# "):
        lines = content.split("\n", 1)
        title = lines[0][2:].strip() or title
        content = lines[1].strip() if len(lines) > 1 else ""
    
    return api_note_create(title, content, task_id)


def api_note_import_content(filename, content, task_id=None):
    """浏览器端：从文件内容导入笔记。"""
    title = os.path.splitext(filename or "untitled")[0]
    if content.startswith("# "):
        lines = content.split("\n", 1)
        title = lines[0][2:].strip() or title
        content = lines[1].strip() if len(lines) > 1 else ""
    return api_note_create(title, content, task_id)


# ---------- 执行日志（log P0）：高频细颗粒度工作记录 ----------
# ⚠ 2026-10-05 修：此前用 ROOT（**代码目录**）—— dev 态恰好等于数据目录所以没露馅，
#   打包后 ROOT = exe 安装目录 → 日志会往安装目录写（可能无权限/被升级覆盖）。
#   桌面侧（desktop/src/main/services/logs.ts）一直用的是**数据目录**，两侧本来就不一致。
#   现在统一到 DATA_DIR：dev 态路径不变（同一目录，存量日志不丢），打包态随之修正。
_LOGS_DIR = os.path.join(DATA_DIR, "docs", "执行日志")


def _ensure_logs_dir():
    """确保日志目录存在。"""
    os.makedirs(_LOGS_DIR, exist_ok=True)


def _gen_log_id():
    """生成日志 ID：log_YYYYMMDD_HHMMSS_uuid6。"""
    ts = datetime.datetime.now().strftime("%Y%m%d_%H%M%S")
    import uuid
    return f"log_{ts}_{uuid.uuid4().hex[:6]}"


_LOG_SCHEMA_VERSION = 1


def _migrate_log_v0_to_v1(fm, body):
    """迁移旧格式日志（无 schema_version）到 v1。"""
    # v0 → v1: 新增 schema_version，将 body sections 中的 content/next_steps 提取到 frontmatter
    fm["schema_version"] = _LOG_SCHEMA_VERSION
    
    # 如果 frontmatter 中有 _content/_next_steps，说明是实验版格式，转为标准字段
    if "_content" in fm:
        fm["content"] = fm.pop("_content")
    if "_next_steps" in fm:
        fm["next_steps"] = fm.pop("_next_steps")
    
    return fm, body


def _parse_log(text):
    """解析日志文件 → (frontmatter_dict, body_text)。支持 schema_version 迁移。"""
    m = re.match(r"^---\s*\n(.*?)\n(?:---|===)\s*\n?(.*)$", text, re.S)
    if not m:
        return {}, text
    fm_raw, body = m.group(1), m.group(2)
    # ── 2026-10-01 P0-2（与 parse_task 同一口径）：先按“顶层键 + 其后的缩进行”分组 ──
    # 为什么不能边扫边判：旧实现只认行内 flow 列表 `附件: [a, b]`，而块式写法是
    #     附件:
    #       - report.md
    # 这些字段被读成空串 —— 下一次 _write_log（完成/归档/关联任务）就把附件、关联任务
    # **静默清空**。两个写者（Python / 桌面端 yaml.dump）共用这批文件，任一端换了形态
    # 另一端就丢数据，所以读端必须两种形态都认（写端仍统一产出行内，见 e2e-fm-contract）。
    entries = []          # [(键, 行内值, [缩进行原文, ...])]
    for line in fm_raw.splitlines():
        if not line.strip():
            continue
        if line[:1] in (" ", "\t"):
            if entries:
                entries[-1][2].append(line)
            continue
        kv = re.match(r"^([^:]+):\s*(.*)$", line)
        if not kv:
            continue
        entries.append([kv.group(1).strip(), kv.group(2).strip(), []])

    fm = {}
    for k, v, sub in entries:
        if v.startswith("[") and v.endswith("]"):
            inner = v[1:-1].strip()
            fm[k] = [x.strip().strip("'\"") for x in inner.split(",") if x.strip()] if inner else []
        elif not v and sub:
            items = [s.strip() for s in sub if s.strip().startswith("-")]
            if items:                       # 块式列表：只认全是列表项的缩进块
                fm[k] = [x[1:].strip().strip("'\"") for x in items if x[1:].strip()]
            else:                           # 块式映射等其它形态 → 维持旧行为（空串）
                fm[k] = v.strip("'\"")
        elif v.lower() in ("null", "~", "none"):
            fm[k] = None
        else:
            fm[k] = v.strip("'\"")
    # 从 frontmatter 中提取内部字段（下划线前缀）
    # 这些字段存储结构化数据，body 中的 ## 节只是人类可读副本
    if "_content" in fm:
        fm["content"] = fm.pop("_content")
    if "_next_steps" in fm:
        fm["next_steps"] = fm.pop("_next_steps")
    
    # Schema 版本迁移
    if "schema_version" not in fm:
        fm, body = _migrate_log_v0_to_v1(fm, body)
    
    return fm, body


def _render_log(fm):
    """序列化 frontmatter dict → YAML-ish 文本。"""
    # 确保 schema_version 存在
    if "schema_version" not in fm:
        fm["schema_version"] = _LOG_SCHEMA_VERSION
    
    # 将内部字段转换为下划线前缀（不污染 frontmatter）
    export_fm = {}
    for k, v in fm.items():
        if k == "content":
            export_fm["_content"] = v
        elif k == "next_steps":
            export_fm["_next_steps"] = v
        else:
            export_fm[k] = v
    lines = ["---"]
    for k, v in export_fm.items():
        if v is None:
            lines.append(f"{k}: null")
        elif isinstance(v, list):
            lines.append(f"{k}: [{', '.join(str(x) for x in v)}]")
        else:
            lines.append(f"{k}: {v}")
    lines.append("---")
    return "\n".join(lines)


def _log_filename(log_id):
    return f"{log_id}.md"


def _log_path(log_id):
    return os.path.join(_LOGS_DIR, _log_filename(log_id))


def _read_log(log_id):
    """读取日志 → {id, file, fm, body} 或 None。"""
    path = _log_path(log_id)
    if not os.path.exists(path):
        return None
    try:
        with open(path, encoding="utf-8") as f:
            text = f.read()
        fm, body = _parse_log(text)
        fm["id"] = log_id
        fm["_file"] = path
        return {"id": log_id, "file": path, "fm": fm, "body": body}
    except Exception:
        return None


def _rotate_backup(target_path):
    """单文件滚动备份（保留最近 10 份）。"""
    if not os.path.exists(target_path):
        return
    backup_dir = os.path.join(os.path.dirname(target_path), ".backup")
    os.makedirs(backup_dir, exist_ok=True)
    base = os.path.basename(target_path)
    stamp = datetime.datetime.now().strftime("%Y%m%d-%H%M%S")
    backup_path = os.path.join(backup_dir, f"{base}.{stamp}.bak")
    try:
        shutil.copy2(target_path, backup_path)
        # 清理旧备份（保留 10 份）
        backups = sorted([f for f in os.listdir(backup_dir) if f.startswith(base) and f.endswith(".bak")])
        while len(backups) > 10:
            old = backups.pop(0)
            try:
                os.remove(os.path.join(backup_dir, old))
            except Exception:
                pass
    except Exception:
        pass


def _write_log(log_id, fm, body):
    """原子写入日志文件（含滚动备份）。"""
    _ensure_logs_dir()
    target = _log_path(log_id)
    text = _render_log(fm) + "\n\n" + body
    tmp = target + ".tmp"
    try:
        # 写入前备份（已有文件才备份）
        if os.path.exists(target):
            _rotate_backup(target)
        with open(tmp, "w", encoding="utf-8") as f:
            f.write(text)
        # 读回验证
        with open(tmp, encoding="utf-8") as f:
            verify = f.read()
        if verify != text:
            raise IOError("read-back mismatch")
        os.replace(tmp, target)
    except Exception as e:
        if os.path.exists(tmp):
            os.remove(tmp)
        raise


def api_log_create(project, title, content="", task_id=None):
    """创建执行日志。返回 (ok, log_id_or_err)。"""
    _ensure_logs_dir()
    log_id = _gen_log_id()
    now = datetime.datetime.now().strftime("%Y-%m-%dT%H:%M:%S+08:00")
    fm = {
        "type": "execution-log",
        "id": log_id,
        "project": project,
        "title": title,
        "status": "active",
        "created": now,
        "completed": None,
        "retain_days": None,
        "retain_until": None,
        "model": None,
        "provider": None,
        "tags": [],
        "tasks": [task_id] if task_id else [],
        "content": content,
        "next_steps": "",
    }
    body = f"# {title}\n\n## 执行内容\n\n{content or '（待填写）'}\n\n## 下一步\n\n（待填写）"
    try:
        _write_log(log_id, fm, body)
        return True, log_id
    except Exception as e:
        return False, str(e)


def api_log_get(log_id):
    """获取日志详情。"""
    return _read_log(log_id)


def api_log_list(project=None, status=None, limit=20):
    """列出执行日志（倒序，最新在前）。"""
    _ensure_logs_dir()
    logs = []
    try:
        files = sorted(os.listdir(_LOGS_DIR), reverse=True)
    except Exception:
        files = []
    for fn in files:
        if not fn.endswith(".md"):
            continue
        entry = _read_log(fn[:-3])
        if not entry:
            continue
        fm = entry["fm"]
        if project and fm.get("project") != project:
            continue
        if status and fm.get("status") != status:
            continue
        logs.append({
            "id": entry["id"],
            "title": fm.get("title", ""),
            "project": fm.get("project", ""),
            "status": fm.get("status", "active"),
            "created": fm.get("created", ""),
            "completed": fm.get("completed"),
        })
        if len(logs) >= limit:
            break
    return logs


def api_log_update(log_id, title=None, content=None, next_steps=None):
    """编辑日志（仅 active 状态可编辑）。"""
    entry = _read_log(log_id)
    if not entry:
        return False, "not found"
    fm = entry["fm"]
    if fm.get("status") != "active":
        return False, "仅 active 状态可编辑"
    if title is not None:
        fm["title"] = title
    if content is not None:
        fm["content"] = content
    if next_steps is not None:
        fm["next_steps"] = next_steps

    # 重建 body（人类可读镜像）
    body = f"# {fm.get('title', '')}\n\n## 执行内容\n\n{fm.get('content', '') or '（待填写）'}\n\n## 下一步\n\n{fm.get('next_steps', '') or '（待填写）'}"

    try:
        _write_log(log_id, fm, body)
        return True, "ok"
    except Exception as e:
        return False, str(e)


def api_log_complete(log_id, retain_days=None, note=None):
    """手动确认完成 → completed 状态，设置保留天数。"""
    entry = _read_log(log_id)
    if not entry:
        return False, "not found"
    fm = entry["fm"]
    fm["status"] = "completed"
    fm["completed"] = datetime.datetime.now().strftime("%Y-%m-%dT%H:%M:%S+08:00")
    fm["retain_days"] = retain_days  # None=默认7, 0/"never"=永不, N=具体天数
    if retain_days in (0, "never"):
        fm["retain_until"] = None
    elif retain_days is not None:
        try:
            days = int(retain_days)
            dt = datetime.datetime.now() + datetime.timedelta(days=days)
            fm["retain_until"] = dt.strftime("%Y-%m-%dT%H:%M:%S+08:00")
        except (ValueError, TypeError):
            pass
    note_text = f"\n\n## 完成确认\n\n{note}" if note else ""
    try:
        _write_log(log_id, fm, entry["body"].rstrip() + note_text)
        return True, "ok"
    except Exception as e:
        return False, str(e)


def api_log_archive(log_id, note=None):
    """手动归档 → archived 状态（暂存区）。"""
    entry = _read_log(log_id)
    if not entry:
        return False, "not found"
    fm = entry["fm"]
    fm["status"] = "archived"
    note_text = f"\n\n## 归档备注\n\n{note}" if note else ""
    try:
        _write_log(log_id, fm, entry["body"].rstrip() + note_text)
        return True, "ok"
    except Exception as e:
        return False, str(e)


def api_log_destroy(log_id):
    """手动销毁（从暂存区删除文件，带审计日志）。"""
    path = _log_path(log_id)
    if not os.path.exists(path):
        return False, "not found"
    try:
        os.remove(path)
        log_activity("log_destroy", log_id, "manual destroy")
        return True, "ok"
    except Exception as e:
        return False, str(e)


def api_log_search(query):
    """全文搜索日志（标题 + 正文 + tags + project）。"""
    _ensure_logs_dir()
    results = []
    q = query.lower()
    try:
        files = sorted(os.listdir(_LOGS_DIR), reverse=True)
    except Exception:
        files = []
    for fn in files:
        if not fn.endswith(".md"):
            continue
        entry = _read_log(fn[:-3])
        if not entry:
            continue
        fm = entry["fm"]
        text = f"{fm.get('title', '')} {fm.get('tags', [])} {fm.get('project', '')} {entry['body']}".lower()
        if q in text:
            results.append({
                "id": entry["id"],
                "title": fm.get("title", ""),
                "project": fm.get("project", ""),
                "status": fm.get("status", "active"),
                "created": fm.get("created", ""),
            })
    return results


def api_log_link_task(log_id, task_id):
    """关联任务。"""
    entry = _read_log(log_id)
    if not entry:
        return False, "not found"
    fm = entry["fm"]
    tasks = fm.get("tasks", []) or []
    if not isinstance(tasks, list):
        tasks = [tasks]
    if task_id not in tasks:
        tasks.append(task_id)
    fm["tasks"] = tasks
    try:
        _write_log(log_id, fm, entry["body"])
        return True, "ok"
    except Exception as e:
        return False, str(e)


def api_log_unlink_task(log_id, task_id):
    """取消关联。"""
    entry = _read_log(log_id)
    if not entry:
        return False, "not found"
    fm = entry["fm"]
    tasks = fm.get("tasks", []) or []
    if not isinstance(tasks, list):
        tasks = [tasks]
    fm["tasks"] = [t for t in tasks if t != task_id]
    try:
        _write_log(log_id, fm, entry["body"])
        return True, "ok"
    except Exception as e:
        return False, str(e)


def api_log_inject(log_id):
    """生成注入文本（用于新会话提示词）。"""
    entry = _read_log(log_id)
    if not entry:
        return None
    fm = entry["fm"]

    # 截断过长内容
    def _trunc(text, max_len=2000):
        if not text:
            return ''
        return text[:max_len] + ('...' if len(text) > max_len else '')

    parts = []
    parts.append(f"## 上次执行日志（来源：方寸执行日志 {log_id}）")
    parts.append(f"**项目**：{fm.get('project', '')}")
    parts.append(f"**时间**：{fm.get('created', '')}")
    if fm.get("completed"):
        parts.append(f"**完成时间**：{fm['completed']}")
    parts.append(f"**状态**：{fm.get('status', '')}")

    # 优先使用 frontmatter 字段，其次 sections
    content = fm.get('content', '') or ''
    next_steps = fm.get('next_steps', '') or ''
    if not content and entry["body"]:
        # fallback: try to extract from body
        for line in entry["body"].splitlines():
            if line.startswith("## 执行内容"):
                content = entry["body"].split("## 下一步")[0].split("\n", 2)[2].strip() if "## 下一步" in entry["body"] else ''
                break
    if not next_steps and entry["body"]:
        for line in entry["body"].splitlines():
            if line.startswith("## 下一步"):
                idx = entry["body"].index(line)
                next_steps = entry["body"][idx:].split("\n", 2)[2].strip()
                break

    if content:
        parts.append(f"\n### 做了什么\n{_trunc(content)}")
    if next_steps:
        parts.append(f"\n### 下一步\n{_trunc(next_steps)}")

    if fm.get("tasks"):
        parts.append(f"\n### 关联任务\n{', '.join(fm['tasks'])}")

    return "\n".join(parts)


def api_log_cleanup():
    """检查超期日志，标记为 archived（不自动删除）。使用 epoch 整数比较避免时区问题。"""
    _ensure_logs_dir()
    archived = []
    try:
        files = sorted(os.listdir(_LOGS_DIR))
    except Exception:
        files = []
    now_epoch = int(time.time())
    for fn in files:
        if not fn.endswith(".md"):
            continue
        entry = _read_log(fn[:-3])
        if not entry:
            continue
        fm = entry["fm"]
        if fm.get("status") == "completed" and fm.get("retain_until"):
            try:
                # 解析 retain_until 为 epoch
                until_str = fm["retain_until"]
                # 格式: 2026-09-25T13:03:09+08:00
                dt = datetime.datetime.fromisoformat(until_str)
                until_epoch = int(dt.timestamp())
                if now_epoch > until_epoch:
                    fm["status"] = "archived"
                    try:
                        _write_log(fm["id"], fm, entry["body"])
                        archived.append(fm["id"])
                    except Exception:
                        pass
            except Exception:
                pass
    return archived


def api_export_tasks(project_id=None):
    """导出任务为 JSON 格式。"""
    try:
        tasks = load_tasks(view="active")
        if project_id:
            tasks = [t for t in tasks if project_id in (t.get("项目") or [])]
        cleaned = []
        for t in tasks:
            cleaned.append({k: v for k, v in t.items() if not k.startswith("_")})
        return {"ok": True, "data": cleaned, "count": len(cleaned)}
    except Exception as e:
        return {"ok": False, "msg": str(e)}


def api_export_notes():
    """导出所有笔记为 JSON 格式。"""
    try:
        notes = []
        for nid in _load_notes_index().get("__all__", []):
            n = api_note_get(nid)
            if n:
                notes.append(n)
        if os.path.isdir(_NOTES_DIR):
            for fn in os.listdir(_NOTES_DIR):
                if fn.endswith(".md"):
                    nid = fn[:-3]
                    if not any(n["id"] == nid for n in notes):
                        n = api_note_get(nid)
                        if n:
                            notes.append(n)
        return {"ok": True, "data": notes, "count": len(notes)}
    except Exception as e:
        return {"ok": False, "msg": str(e)}


def api_import_tasks(data):
    """从 JSON 数据导入任务。

    ⚠ 2026-10-14（开发清单第 6 条）：**字段名写错当场报错，不再静默落空壳**。
    老行为：`api_new` 只认白名单键，拼错的键被默默丢掉 → 落一张“(无标题)”的空卡，
    还回 `{"ok": True, "imported": n}` —— 手搓导入文件的人会以为成功了。
    现在：先**全量体检**，任何一条有毛病就**整体拒绝**（一个文件都不写），并把
    “第几条 / 哪个字段名 / 是不是想写某某”说清楚 —— 报错要能直接照着改。
    """
    if not isinstance(data, list):
        return {"ok": False, "msg": "data must be a list"}

    # api_new 除 MANAGED_KEYS 外还额外接受这两个"拆分键"（合成嵌套的 资源）
    known = set(MANAGED_KEYS) | {"资源资料", "资源工具"}
    ordered = sorted(known)
    problems = []
    for i, item in enumerate(data, 1):
        if not isinstance(item, dict):
            problems.append(f"第 {i} 条不是对象（拿到 {type(item).__name__}）")
            continue
        unknown = [k for k in item if k not in known]
        for k in unknown:
            near = difflib.get_close_matches(str(k), ordered, n=1, cutoff=0.5)
            problems.append(
                f"第 {i} 条的字段名“{k}”不认识" + (f"，是不是想写“{near[0]}”？" if near else "")
            )
        if not unknown and not str(item.get("标题") or "").strip():
            problems.append(f"第 {i} 条没有“标题”（照现在的默认值会落一张 (无标题) 的空壳）")

    if problems:
        head = "；".join(problems[:6])
        more = f"（共 {len(problems)} 处问题）" if len(problems) > 6 else ""
        return {"ok": False, "msg": f"导入被拦下，一个文件都没写：{head}{more}", "problems": problems}

    imported = 0
    for item in data:
        if not item.get("id"):
            item["id"] = gen_id()
        if not item.get("状态"):
            item["状态"] = "待办"
        ok, _ = api_new(item)
        if ok:
            imported += 1
    return {"ok": True, "imported": imported}


def api_import_notes(data):
    """从 JSON 数据导入笔记。"""
    if not isinstance(data, list):
        return {"ok": False, "msg": "data must be a list"}
    imported = 0
    for item in data:
        if not isinstance(item, dict):
            continue
        title = item.get("title", "")
        content = item.get("content", "")
        task_id = item.get("task_id")
        ok, _ = api_note_create(title, content, task_id)
        if ok:
            imported += 1
    return {"ok": True, "imported": imported}




# ---------- 路线图（P4）：自动从任务聚合的战略视图 ----------
_ROADMAP_CACHE = {"data": None, "ts": 0.0}
ROADMAP_TTL = 20  # 秒

# 历史趋势：路线图快照环形缓冲区（保留最近 30 个快照）
_ROADMAP_HISTORY = []
ROADMAP_HISTORY_MAX = 30


def _batch_status(tasks_in_batch):
    """根据批次内任务状态分布判定批次状态"""
    total = len(tasks_in_batch)
    done = sum(1 for t in tasks_in_batch if t.get("状态") == "完成")
    in_progress = sum(1 for t in tasks_in_batch if t.get("状态") == "进行中")
    rejected = sum(1 for t in tasks_in_batch if t.get("状态") == "驳回")
    
    # 检查是否有任务被阻塞
    blocked = False
    for t in tasks_in_batch:
        if blockers_of(t.get("id", "")):
            blocked = True
            break
    
    if in_progress > 0:
        return "active"
    elif blocked:
        return "blocked"
    elif done == total:
        return "completed"
    else:
        return "pending"


def aggregate_roadmap(project_id=None):
    """从任务文件聚合路线图。返回结构化 dict。"""
    tasks = load_tasks(view="active")
    tasks = [t for t in tasks if not is_frozen_task(t)]
    
    # 按项目分组
    projects_map = {}
    for t in tasks:
        proj = (t.get("项目") or [None])[0]
        if not proj:
            continue
        if proj not in projects_map:
            projects_map[proj] = []
        projects_map[proj].append(t)
    
    # 获取项目元数据
    reg = {p["id"]: p for p in load_all_projects()}
    
    result_projects = []
    for proj_id, proj_tasks in projects_map.items():
        proj_meta = reg.get(proj_id, {})
        proj_name = proj_meta.get("name", proj_id)
        
        # 按批次分组
        batches = {}
        for t in proj_tasks:
            batch = t.get("批次") or "未分类"
            if batch not in batches:
                batches[batch] = []
            batches[batch].append(t)
        
        batch_list = []
        for bname, btasks in sorted(batches.items()):
            bstatus = _batch_status(btasks)
            btasks_sorted = sorted(btasks, key=lambda x: x.get("状态", ""))
            batch_list.append({
                "name": bname,
                "status": bstatus,
                "total": len(btasks),
                "done": sum(1 for t in btasks if t.get("状态") == "完成"),
                "tasks": [{"id": t.get("id"), "title": t.get("标题", ""), "status": t.get("状态", "")}
                          for t in btasks_sorted]
            })
        
        # 项目健康度
        health = "idle"
        if any(b["status"] == "active" for b in batch_list):
            health = "active"
        elif any(b["status"] == "blocked" for b in batch_list):
            health = "stuck"
        
        # 阻塞详情
        blockers = []
        for t in proj_tasks:
            blks = blockers_of(t.get("id", ""))
            for b in blks:
                blockers.append({
                    "task_id": t.get("id"),
                    "title": t.get("标题", ""),
                    "blocker_id": b["id"],
                    "blocker_title": b["标题"]
                })
        
        # 下一动作：进行中的任务优先
        next_actions = []
        for t in sorted(proj_tasks, key=lambda x: (0 if x.get("状态") == "进行中" else 1)):
            if t.get("状态") in ("进行中", "待办"):
                next_actions.append({
                    "task_id": t.get("id"),
                    "title": t.get("标题", ""),
                    "priority": t.get("优先级", "中"),
                    "batch": t.get("批次", "")
                })
                if len(next_actions) >= 3:
                    break
        
        result_projects.append({
            "id": proj_id,
            "name": proj_name,
            "health": health,
            "batches": batch_list,
            "blockers": blockers,
            "next_actions": next_actions,
            "task_count": len(proj_tasks)
        })
    
    # 过滤指定项目
    if project_id:
        result_projects = [p for p in result_projects if p["id"] == project_id]
    
    # 跨项目建议
    cross_sugs = []
    stuck = [p for p in result_projects if p["health"] == "stuck"]
    idle = [p for p in result_projects if p["health"] == "idle"]
    
    if stuck:
        names = "、".join(p["name"] for p in stuck)
        cross_sugs.append(f"优先处理卡住项目：{names}")
    if idle:
        names = "、".join(p["name"] for p in idle)
        cross_sugs.append(f"空闲项目可激活：{names}")
    
    return {
        "generated_at": int(time.time()),
        "projects": result_projects,
        "cross_project": cross_sugs
    }


def get_roadmap_cached(project_id=None):
    """带 TTL 缓存的路线图获取"""
    global _ROADMAP_CACHE
    now = time.time()
    cache_key = project_id or "__all__"
    
    if _ROADMAP_CACHE["data"] is not None and _ROADMAP_CACHE["key"] == cache_key:
        if now - _ROADMAP_CACHE["ts"] < ROADMAP_TTL:
            return _ROADMAP_CACHE["data"]
    
    data = aggregate_roadmap(project_id)
    _ROADMAP_CACHE["data"] = data
    _ROADMAP_CACHE["ts"] = now
    _ROADMAP_CACHE["key"] = cache_key
    return data


def mcp_get_roadmap(params):
    """MCP 接口：获取项目路线图"""
    pid = str((params or {}).get("project") or "").strip() or None
    return get_roadmap_cached(pid)


def _record_roadmap_snapshot(data):
    """记录路线图快照（环形缓冲，保留 ROADMAP_HISTORY_MAX 个）。"""
    global _ROADMAP_HISTORY
    # 仅保留轻量摘要（避免内存膨胀）
    snapshot = {
        "ts": data.get("generated_at", int(time.time())),
        "summary": {
            p["id"]: {
                "name": p["name"],
                "health": p["health"],
                "active_batches": sum(1 for b in p["batches"] if b["status"] == "active"),
                "completed_batches": sum(1 for b in p["batches"] if b["status"] == "completed"),
                "blockers": len(p["blockers"]),
            }
            for p in data.get("projects", [])
        },
    }
    _ROADMAP_HISTORY.append(snapshot)
    if len(_ROADMAP_HISTORY) > ROADMAP_HISTORY_MAX:
        _ROADMAP_HISTORY.pop(0)


def get_roadmap_trend(days=7):
    """返回路线图历史趋势（活跃/完成/阻塞的天级序列）。"""
    cutoff = time.time() - days * 86400
    trend = {}
    for snap in _ROADMAP_HISTORY:
        if snap["ts"] < cutoff:
            continue
        for pid, info in snap["summary"].items():
            if pid not in trend:
                trend[pid] = []
            trend[pid].append({
                "ts": snap["ts"],
                "name": info["name"],
                "active": info["active_batches"],
                "completed": info["completed_batches"],
                "blocked": info["blockers"],
            })
    return trend


def _detect_parallel_opportunities(roadmap):
    """识别可并行推进的任务。"""
    sugs = []
    active_projs = [p for p in roadmap["projects"] if p["health"] == "active"]
    if len(active_projs) >= 2:
        names = "、".join(p["name"] for p in active_projs)
        sugs.append({
            "type": "parallel",
            "projects": [p["id"] for p in active_projs],
            "reason": f"{names} 均在活跃推进中，可考虑交替进行防止单项目阻塞",
        })
    for p in roadmap["projects"]:
        pending = [b for b in p["batches"] if b["status"] == "pending"]
        if len(pending) >= 2:
            sugs.append({
                "type": "parallel_batches",
                "project": p["id"],
                "batches": [b["name"] for b in pending],
                "reason": f"{p['name']} 的 {len(pending)} 个待办批次无阻塞，可并行推进",
            })
    return sugs


def _suggest_milestones(roadmap):
    """基于批次模式自动建议里程碑。"""
    milestones = []
    batch_phase_map = {"P0": "核心", "P1": "功能", "P2": "打磨", "P3": "扩展"}
    for p in roadmap["projects"]:
        if p["health"] == "released":
            continue
        batches = p["batches"]
        phase_stats = {}
        for b in batches:
            prefix = b["name"][:2] if b["name"][:1] == "P" else "其他"
            if prefix not in phase_stats:
                phase_stats[prefix] = {"total": 0, "done": 0}
            phase_stats[prefix]["total"] += b["total"]
            phase_stats[prefix]["done"] += b["done"]
        for phase, stats in sorted(phase_stats.items()):
            phase_name = batch_phase_map.get(phase, phase)
            if stats["total"] > 0 and stats["done"] == stats["total"]:
                milestones.append({
                    "project": p["id"], "project_name": p["name"],
                    "phase": phase, "milestone": f"{phase_name}阶段完成",
                    "status": "completed",
                    "tasks_done": stats["done"], "tasks_total": stats["total"],
                })
            elif stats["done"] > 0:
                progress = round(stats["done"] / stats["total"] * 100)
                milestones.append({
                    "project": p["id"], "project_name": p["name"],
                    "phase": phase, "milestone": f"{phase_name}阶段进行中",
                    "status": "in_progress", "progress": progress,
                    "tasks_done": stats["done"], "tasks_total": stats["total"],
                })
        total_tasks = sum(b["total"] for b in batches)
        done_tasks = sum(b["done"] for b in batches)
        if total_tasks > 0 and done_tasks == total_tasks:
            milestones.append({
                "project": p["id"], "project_name": p["name"],
                "phase": "all", "milestone": f"{p['name']} 可发布候选",
                "status": "ready",
                "tasks_done": done_tasks, "tasks_total": total_tasks,
            })
    return milestones


def get_roadmap_full(project_id=None):
    """获取完整路线图（含趋势、里程碑、并行建议）。"""
    base = aggregate_roadmap(project_id)
    _record_roadmap_snapshot(base)
    trend = get_roadmap_trend()
    milestones = _suggest_milestones(base)
    parallel = _detect_parallel_opportunities(base)
    extended_cross = list(base.get("cross_project", []))
    if parallel:
        for pp in parallel:
            extended_cross.append(f"💡 并行建议：{pp['reason']}")
    if milestones:
        completed = [m for m in milestones if m["status"] == "completed"]
        ready = [m for m in milestones if m["status"] == "ready"]
        if completed:
            names = ", ".join(m["project_name"] + " " + m["milestone"] for m in completed[:3])
            extended_cross.append(f"🎯 已完成里程碑：{len(completed)} 个（{names}）")
        if ready:
            extended_cross.append(f"🚀 可发布：{', '.join(m['project_name'] for m in ready)}")
    base["milestones"] = milestones
    base["parallel_suggestions"] = parallel
    base["trend"] = trend
    base["cross_project"] = extended_cross
    return base


def mcp_get_roadmap_full(params):
    """MCP 接口：获取增强路线图"""
    pid = str((params or {}).get("project") or "").strip() or None
    return get_roadmap_full(pid)


def _mcp_task_view(t):
    """任务对外视图：过滤敏感字段（附言/内部键），只留可公开的只读信息。"""
    out = {}
    for k, v in (t or {}).items():
        if k in MCP_HIDDEN_KEYS or str(k).startswith("_"):
            continue
        out[k] = v
    plan = [str(s) for s in (t.get("方案") or [])]
    total = len([s for s in plan if re.search(r"\[[ xX]\]", s)])
    done = len([s for s in plan if re.search(r"\[x\]", s, re.I)])
    out["方案进度"] = f"{done}/{total}" if total else ""
    return out


def mcp_list_tasks(params):
    p = params or {}
    tid = str(p.get("id") or "").strip()
    if tid:
        return mcp_get_task(p)
    tasks = load_tasks(p.get("project") or None, p.get("view") or "active")
    if not p.get("include_frozen"):
        tasks = [t for t in tasks if not is_frozen_task(t)]
    if p.get("status"):
        tasks = [t for t in tasks if t.get("状态") == p["status"]]
    if p.get("tag"):
        tasks = [t for t in tasks if p["tag"] in (t.get("标签") or [])]
    return [_mcp_task_view(t) for t in tasks]


def mcp_get_task(params):
    tid = str((params or {}).get("id") or "").strip()
    if not tid:
        return {"error": "缺少 id"}
    fn = locate_task(tid)
    if not fn:
        return {"error": f"任务不存在: {tid}"}
    d = parse_task(fn)
    if not d:
        return {"error": f"解析失败: {tid}"}
    return _mcp_task_view(d)


def mcp_get_project_status(params):
    pid = str((params or {}).get("id") or "").strip()
    reg = load_all_projects()
    if pid:
        reg = [p for p in reg if p.get("id") == pid]
        if not reg:
            return {"error": f"项目不存在: {pid}"}
    out = []
    for p in reg:
        s = scan_project_status(p)
        out.append({k: v for k, v in s.items() if k != "suggestions"})
    return out[0] if pid else out


def mcp_list_projects(params):
    return [{"id": p.get("id", ""), "name": p.get("name", ""), "repo": p.get("repo", ""),
             "released": bool(p.get("_released"))} for p in load_all_projects()]


def mcp_search_tasks(params):
    q = str((params or {}).get("query") or "").strip().lower()
    if not q:
        return []
    hits = []
    for t in load_tasks(None, "active") + load_tasks(None, "archive"):
        hay = " ".join([str(t.get("标题") or ""), str(t.get("id") or ""),
                        " ".join(t.get("项目") or []), " ".join(t.get("标签") or []),
                        " ".join(t.get("方案") or []), str(t.get("结果记录") or "")]).lower()
        if q in hay:
            hits.append(_mcp_task_view(t))
    return hits


def mcp_project_brief(params):
    """项目上下文一键包（2026-10-16 批次 1b）：契约+在途任务+决策卡+进度聚合，喂 agent 即有全局视野。"""
    pid = str((params or {}).get("id") or "").strip()
    if not pid:
        return {"ok": False, "error": "缺项目 id（arguments.id）"}
    md, err = build_project_brief(pid)
    if err:
        return {"ok": False, "error": err}
    return {"ok": True, "id": pid, "markdown": md}


# ── 只读口补齐（2026-11-08 暮雨拍板：“开只读口，后续 AI 可写”）─────────────
# 桌面 MCP 已有 decision_list / project_charter / stage_plan_get；
# 入口 B（`python tegula.py mcp`，方寸没开 / 换机时它是唯一入口）此前一件都没有。
# 三件全只读：决策只由用户在界面拍板，冻结/打回/改方针同样是用户的点击。

_PLAN_STAGE_HEAD = re.compile(r"^###\s+(P\d+)\s*[·・:：]?\s*(.*)$")
_PLAN_SECTION_HEAD = re.compile(r"^##\s+")


def _plans_dir():
    return os.path.join(TASK_DIR, "plans")


def _split_table_row(line):
    return [c.strip() for c in line.strip().strip("|").split("|")]


def _parse_stage_block(sid, title, lines):
    """与桌面 `data/plans.ts` 的 parseStage **逐条同口径**（改一侧必须同步另一侧）。

    ⚠ 空行**不**打断收集：真实计划卡里 `- 判据:` 与第一条之间常隔一个空行
      （按“空行即结束”解析，8 张卡会全被判成“缺判据”）。
    """
    st = {"id": sid, "title": title, "status": "", "what": "", "approach": [],
          "copyRows": [], "criteria": [], "verdict": "", "rejectReason": "",
          "evidence": "", "missing": []}
    mode = ""
    for line in lines:
        t = line.strip()
        kv = re.match(r"^-\s*(状态|做什么|裁决|打回理由|证据)\s*[:：]\s*(.*)$", t)
        if kv:
            key = {"状态": "status", "做什么": "what", "裁决": "verdict",
                   "打回理由": "rejectReason", "证据": "evidence"}[kv.group(1)]
            st[key] = kv.group(2).strip()
            mode = ""
            continue
        if re.match(r"^-\s*技术方案\s*[:：]\s*$", t):
            mode = "approach"
            continue
        if re.match(r"^-\s*(照抄点|参照点)\s*[:：]?\s*$", t):
            mode = "copy"
            continue
        if re.match(r"^-\s*判据\s*[:：]?\s*$", t):
            mode = "criteria"
            continue
        if mode == "approach" and re.match(r"^\s+-\s+", line):
            st["approach"].append(re.sub(r"^-\s+", "", t))
            continue
        if mode == "criteria" and re.match(r"^\s+-\s+", line):
            st["criteria"].append(re.sub(r"^-\s+", "", t))
            continue
        if mode == "copy" and t.startswith("|"):
            st["copyRows"].append(_split_table_row(line))
            continue
        if t == "":
            continue
        if _PLAN_SECTION_HEAD.match(t) or _PLAN_STAGE_HEAD.match(t):
            mode = ""
            continue
        if not re.match(r"^\s", line):
            mode = ""
    if not st["approach"]:
        st["missing"].append("技术方案")
    if len(st["copyRows"]) < 3:      # 表头 + 分隔线 + 一行数据，少一行等于没写
        st["missing"].append("照抄点")
    if not st["criteria"]:
        st["missing"].append("判据")
    return st


def list_stage_plan_files():
    d = _plans_dir()
    if not os.path.isdir(d):
        return []
    return sorted(f for f in os.listdir(d)
                  if f.endswith(".md") and not f.startswith("_") and not f.startswith("."))


def read_stage_plan(fname):
    safe = os.path.basename(str(fname or ""))
    if not safe or not safe.endswith(".md"):
        return None
    p = os.path.join(_plans_dir(), safe)
    if not os.path.exists(p):
        return None
    try:
        with open(p, encoding="utf-8") as f:
            raw = f.read()
    except OSError:
        return None
    lines = raw.replace("\r\n", "\n").split("\n")
    title = ""
    for l in lines:
        if re.match(r"^#\s+", l):
            title = re.sub(r"^#\s+", "", l).strip()
            break
    stages, i = [], 0
    while i < len(lines):
        m = _PLAN_STAGE_HEAD.match(lines[i])
        if not m:
            i += 1
            continue
        j = i + 1
        while (j < len(lines) and not _PLAN_STAGE_HEAD.match(lines[j])
               and not _PLAN_SECTION_HEAD.match(lines[j])):
            j += 1
        stages.append(_parse_stage_block(m.group(1), (m.group(2) or "").strip(), lines[i + 1:j]))
        i = j
    revision, r0 = [], -1
    for k, l in enumerate(lines):
        if re.match(r"^##\s*修订记录", l):
            r0 = k
            break
    if r0 >= 0:
        for l in lines[r0 + 1:]:
            if re.match(r"^##\s", l) or re.match(r"^---\s*$", l):
                break
            if re.match(r"^-\s+", l.strip()):
                revision.append(l.strip())
    return {"file": safe, "title": title, "stages": stages, "revision": revision}


def mcp_decision_list(params):
    """只读：已经定过什么。与桌面 decision_list 同语义。

    ⚠ 2026-11-23：`project` 过滤改用 decision_matches_project。
      老写法是 `str(d.get("项目") or "") != proj` 严格相等 ——
      于是 `--project fangcun-base` 查不到写 `项目: 方寸` 的，也查不到写 `项目: 全局` 的，
      而"查不到"与"没定过"在 agent 眼里是同一件事（它就会重新问一遍已经定过的事）。
      `includeGlobal` 缺省 true：全局决策本来就是"对谁都算数"，过滤项目时不该把它们藏掉。
    """
    p = params or {}
    rows = load_decisions() or []
    want = str(p.get("status") or "").strip()
    if want:
        want = _normalize_decision_status(want)
    proj = str(p.get("project") or "").strip()
    include_global = p.get("includeGlobal")
    include_global = True if include_global is None else bool(include_global)
    q = str(p.get("query") or "").strip().lower()
    try:
        limit = max(1, min(200, int(p.get("limit") or 30)))
    except (TypeError, ValueError):
        limit = 30
    alias = decision_project_alias() if proj else None
    hits = []
    for d in rows:
        if want and d.get("状态") != want:
            continue
        if proj:
            scope_kind = resolve_decision_scope(d.get("项目"), alias)[0]
            if scope_kind == "global" and not include_global:
                continue
            if scope_kind != "global" and not decision_matches_project(d.get("项目"), proj, alias):
                continue
        if q:
            hay = (str(d.get("内容", "")) + " " + str(d.get("备注", "")) + " "
                   + str(d.get("出处", ""))).lower()
            if q not in hay:
                continue
        hits.append(d)
    hits.reverse()      # 文件按时间追加，倒过来 = 最新的在前
    return {"ok": True, "total": len(rows), "returned": len(hits[:limit]),
            "readOnly": "决策只由用户在界面拍板；本工具只读。",
            "projectFilter": {"project": proj, "includeGlobal": include_global,
                              "note": "项目过滤已按归属归一：中文名/id/全局三种写法统一解析。"},
            "decisions": hits[:limit]}


def _has_real(text):
    """占位符不算内容（与桌面 project_charter 的 hasReal 同口径）。"""
    t = str(text or "").strip()
    if not t or t in ("（未填写）", "(未填写)"):
        return False
    if "模块清单：待填" in t:
        return False
    return True


def mcp_project_charter(params):
    """只读：方针五节 + 结构地图 + 时效。"""
    pid = str((params or {}).get("project") or "").strip()
    if not pid:
        return {"ok": False, "error": "project 必填"}
    pol = read_policy(pid)
    if not pol:
        return {"ok": False, "project": pid,
                "error": "这个项目还没有方针卡（policies/<id>.md 不存在）—— 没有就是没有，不要替它编。"}
    missing = []
    for label, key in (("使命", "使命"), ("目标", "当前目标"), ("场景", "应用场景"),
                       ("边界", "方针边界"), ("结构地图", "结构地图")):
        if not _has_real(pol.get(key)):
            missing.append(label)
    smap = str(pol.get("结构地图") or "")
    m = re.search(r"最后核实[：:]\s*(\d{4})-(\d{2})-(\d{2})", smap)
    age = None
    verified = ""
    if m:
        verified = "%s-%s-%s" % (m.group(1), m.group(2), m.group(3))
        try:
            age = (datetime.date.today()
                   - datetime.date(int(m.group(1)), int(m.group(2)), int(m.group(3)))).days
        except ValueError:
            age = None
    stale = age is None or age > 90
    # 更新时间：桌面侧读方针里的“更新”行，这里退一步用文件 mtime —— 两侧都只是给人看的参考，
    # 但**键名必须一致**（契约 fixtures/mcp-context-contract.json 在钉这件事）。
    updated = ""
    try:
        updated = datetime.datetime.fromtimestamp(
            os.path.getmtime(os.path.join(DATA_DIR, "policies", pid + ".md"))).isoformat()
    except OSError:
        updated = ""
    return {"ok": True, "project": pid, "updatedAt": updated,
            "mission": pol.get("使命", ""), "goal": pol.get("当前目标", ""),
            "scenario": pol.get("应用场景", ""), "boundary": pol.get("方针边界", ""),
            "structureMap": smap,
            "structureMapVerifiedAt": verified,
            "structureMapAgeDays": age, "structureMapStale": stale,
            "missingSections": missing,
            "hint": ("缺的这几节是真没写，不是本工具读不到；别根据项目名替它补内容。"
                     if missing else
                     ("结构地图没有“最后核实”日期，或已超过 90 天 —— 动手前先跟用户核一遍，或照实际代码改它。"
                      if stale else "五节齐全，结构地图是近 90 天内核过的。"))}


def mcp_stage_plan_get(params):
    """只读：作战计划阶段卡（技术方案 / 照抄点 / 判据）。"""
    p = params or {}
    want_file = str(p.get("file") or "").strip()
    want_stage = str(p.get("stageId") or "").strip().upper()
    if not want_file:
        docs = []
        for f in list_stage_plan_files():
            d = read_stage_plan(f)
            if not d:
                docs.append({"file": f, "error": "读不出来（格式可能坏了）"})
                continue
            pending = len([s for s in d["stages"]
                           if (s.get("status") or "").strip() in ("", "待裁决", "待裁决（未冻结）", "未冻结")])
            done = len([s for s in d["stages"] if (s.get("status") or "").strip() == "完成"])
            docs.append({"file": f, "title": d["title"], "stages": len(d["stages"]),
                         "pending": pending, "done": done})
        return {"files": len(docs), "plans": docs,
                "hint": "要看某一格的 技术方案 / 照抄点 / 判据 → 带 file（+ 可选 stageId）再调一次。"}
    doc = read_stage_plan(want_file)
    if not doc:
        return {"ok": False, "error": "读不出来：%s" % want_file}
    stages = [s for s in doc["stages"] if (s["id"] or "").upper() == want_stage] if want_stage else doc["stages"]
    if want_stage and not stages:
        return {"ok": False, "error": "这张计划卡里没有阶段 %s" % want_stage,
                "stages": [s["id"] for s in doc["stages"]]}
    return {"ok": True, "file": want_file, "title": doc["title"],
            "revision": doc["revision"], "stages": stages,
            "readOnly": "冻结 / 打回 / 改一句都是用户在界面上点；agent 只读。"}


def mcp_ai_trace(params):
    """AI 调用链留痕查询（2026-10-17 四件补立项之一）：只读元数据，
    回答“AI 干了什么/花了多少/哪次挂的”。绝不返回 prompt 或响应正文。"""
    from tegula_llm import read_trace
    p = params or {}
    try:
        limit = max(1, min(500, int(p.get("limit") or 50)))
    except (TypeError, ValueError):
        limit = 50
    data = read_trace(limit=limit, date=str(p.get("date") or ""),
                      trigger=str(p.get("trigger") or ""))
    if data.get("error"):
        return {"ok": False, "error": data["error"]}
    return {"ok": True, **data}


MCP_PROTOCOL_VERSION = "2024-11-05"
MCP_HIDDEN_KEYS = {"附言", "_body", "_extra", "_unknown", "_file", "prompt"}
MCP_TOOLS = [
    {"name": "list_tasks", "description": "列出方寸任务（可按状态/项目/标签过滤）",
     "inputSchema": {"type": "object", "properties": {
         "status": {"type": "string", "description": "任务状态，如 待办/进行中/待验收/完成"},
         "project": {"type": "string", "description": "项目 id"},
         "tag": {"type": "string", "description": "标签"},
         "include_frozen": {"type": "boolean", "description": "是否包含冻结卡（标签 冻结）；默认 false"},
         "limit": {"type": "integer", "description": "最大返回数，默认 50"}}}},
    {"name": "get_task", "description": "获取单个任务的完整信息（含方案进度）",
     "inputSchema": {"type": "object", "properties": {"id": {"type": "string", "description": "任务 id"}}}},
    {"name": "list_projects", "description": "列出所有已注册项目",
     "inputSchema": {"type": "object", "properties": {}}},
    {"name": "get_project_status", "description": "获取项目状态（git 活动 + 任务健康度 + 建议）",
     "inputSchema": {"type": "object", "properties": {"id": {"type": "string", "description": "项目 id"}}}},
    {"name": "search_tasks", "description": "全文搜索任务（标题 + 正文）",
     "inputSchema": {"type": "object", "properties": {
         "q": {"type": "string", "description": "搜索关键词"}}}},
    {"name": "project_brief", "description": "项目上下文一键包：立项契约全文+方针+在途任务+最近决策卡+进度聚合，拼成一份 Markdown（给 agent 喂全局上下文）",
     "inputSchema": {"type": "object", "properties": {
         "id": {"type": "string", "description": "项目 id（registry.yaml 里的 id）"}}}},
    {"name": "ai_trace", "description": "AI 调用链留痕：每次模型调用的元数据（时间/触发点/模型/字符量/耗时/成败），只读——排查 AI 干了什么、哪次挂的",
     "inputSchema": {"type": "object", "properties": {
         "limit": {"type": "integer", "description": "最近 N 条，默认 50"},
         "date": {"type": "string", "description": "只看某天（YYYY-MM-DD）"},
         "trigger": {"type": "string", "description": "只看某触发点，如 writeback.plan_to_draft"}}}},
    {"name": "get_roadmap", "description": "获取路线图聚合视图（按项目/批次）",
     "inputSchema": {"type": "object", "properties": {
         "project": {"type": "string", "description": "项目 id（可选，不传返回全部）"}}}},
    {"name": "get_roadmap_full", "description": "获取完整路线图（含里程碑 + 并行建议 + 趋势）",
     "inputSchema": {"type": "object", "properties": {}}},
    {"name": "plan_list", "description": "列出所有决策计划",
     "inputSchema": {"type": "object", "properties": {}}},
    {"name": "plan_get", "description": "获取单个决策计划",
     "inputSchema": {"type": "object", "properties": {"id": {"type": "string", "description": "计划 id"}}}},
    {"name": "plan_pending_decisions", "description": "列出所有待决策项",
     "inputSchema": {"type": "object", "properties": {}}},
    {"name": "gate_open", "description": "开启验收门槛",
     "inputSchema": {"type": "object", "properties": {"id": {"type": "string", "description": "任务 id"}}}},
    {"name": "gate_check", "description": "检查验收门槛状态",
     "inputSchema": {"type": "object", "properties": {"id": {"type": "string", "description": "任务 id"}}}},
    {"name": "gate_list", "description": "列出所有开启的验收门槛",
     "inputSchema": {"type": "object", "properties": {}}},
    {"name": "gate_close", "description": "关闭验收门槛",
     "inputSchema": {"type": "object", "properties": {"id": {"type": "string", "description": "任务 id"}}}},
    # ── 只读口补齐（2026-11-08）：与桌面 MCP 三件同名同语义，入口 B 也能读到 ──
    {"name": "decision_list",
     "description": "只读：已经定过什么（决策卡）。可按项目/状态/关键词过滤；决策只由用户在界面拍板，本工具写不了。",
     "inputSchema": {"type": "object", "properties": {
         "project": {"type": "string", "description": "项目 id（可选）"},
         "status": {"type": "string", "description": "有效 / 已撤销 / 已合并（可选，老词会归一）"},
         "query": {"type": "string", "description": "匹配 内容/备注/出处（可选）"},
         "limit": {"type": "integer", "description": "最多几条，最新的在前，默认 30"}}}},
    {"name": "project_charter",
     "description": "只读：项目方针五节 + 结构地图（模块清单 + 主数据流）+ 结构地图时效。缺的节会点名，不编内容。",
     "inputSchema": {"type": "object",
                     "properties": {"project": {"type": "string", "description": "项目 id，如 fangcun-base"}},
                     "required": ["project"]}},
    {"name": "stage_plan_get",
     "description": "只读：作战计划阶段卡（技术方案 / 照抄点 / 判据 + 状态/裁决）。不带 file 只给概览。",
     "inputSchema": {"type": "object", "properties": {
         "file": {"type": "string", "description": "计划文件名，如 fangcun-base.md（省略则给概览）"},
         "stageId": {"type": "string", "description": "只看这一格，如 P3（可选）"}}}},
]

def mcp_handle(req):
    """处理一条 JSON-RPC 请求，返回响应 dict（通知类返回 None）。"""
    rid = req.get("id")
    method = req.get("method")
    params = req.get("params") or {}
    def ok(result):   return {"jsonrpc": "2.0", "id": rid, "result": result}
    def err(code, msg): return {"jsonrpc": "2.0", "id": rid, "error": {"code": code, "message": msg}}
    if method == "initialize":
        return ok({"protocolVersion": MCP_PROTOCOL_VERSION,
                   "capabilities": {"tools": {}},
                   "serverInfo": {"name": "tegula", "version": "1.0.0"}})
    if method in ("notifications/initialized", "initialized"):
        return None                       # 通知无响应
    if method == "ping":
        return ok({})
    if method == "tools/list":
        return ok({"tools": MCP_TOOLS})
    if method == "tools/call":
        name = params.get("name")
        fn = MCP_METHODS.get(name)
        if not fn:
            return err(-32602, f"未知工具: {name}（仅支持只读工具：{'/'.join(MCP_METHODS)}）")
        try:
            result = fn(params.get("arguments") or {})
        except Exception as e:
            return err(-32603, f"工具执行失败: {e}")
        return ok({"content": [{"type": "text",
                                "text": json.dumps(result, ensure_ascii=False, indent=2)}]})
    return err(-32601, f"未知方法: {method}")


def mcp_gate_open(params):
    ok, msg = gate_open(params.get("gate_id"), params.get("title"),
                        params.get("items"), params.get("stage"))
    return {"ok": ok, "message": msg}


def mcp_gate_check(params):
    ok, msg, g = gate_check(params.get("gate_id"), params.get("items"))
    return {"ok": ok, "message": msg, "gate": g}


def mcp_gate_list(params):
    return {"gates": gate_list()}


def mcp_gate_close(params):
    ok, msg = gate_close(params.get("gate_id"), params.get("reason", ""))
    return {"ok": ok, "message": msg}


def mcp_plan_list(params):
    plans = api_plan_list(params.get("view", "active"))
    return {"plans": [_mcp_task_view(t) for t in plans]}


def mcp_plan_get(params):
    tid = str((params or {}).get("id") or "").strip()
    if not tid:
        return {"error": "缺少 id"}
    detail = api_plan_get(tid)
    if not detail:
        return {"error": f"规划不存在: {tid}"}
    return detail


def mcp_plan_pending_decisions(params):
    plans = api_plan_list()
    results = []
    for t in plans:
        plan = t.get("plan", {})
        decisions = plan.get("decisions", [])
        pending = [dp for dp in decisions if dp.get('status') == 'pending']
        if pending:
            results.append({
                "id": t["id"],
                "标题": t["标题"],
                "项目": t.get("项目", []),
                "pending_decisions": pending,
            })
    return {"pending_decisions": results}


MCP_METHODS = {"list_tasks": mcp_list_tasks, "get_task": mcp_get_task,
               "get_project_status": mcp_get_project_status,
               "list_projects": mcp_list_projects, "search_tasks": mcp_search_tasks,
               "get_roadmap": mcp_get_roadmap,
               "get_roadmap_full": mcp_get_roadmap_full,
               "gate_open": mcp_gate_open, "gate_check": mcp_gate_check,
               "gate_list": mcp_gate_list, "gate_close": mcp_gate_close,
               "plan_list": mcp_plan_list, "plan_get": mcp_plan_get,
               "plan_pending_decisions": mcp_plan_pending_decisions,
               "project_brief": mcp_project_brief,
               "decision_list": mcp_decision_list,
               "project_charter": mcp_project_charter,
               "stage_plan_get": mcp_stage_plan_get,
               "ai_trace": mcp_ai_trace}


def _detect_events(event_type):
    """检测事件，返回通知消息字符串。无事件返回 None。"""
    if event_type == "timeout":
        timeouts = find_timeout_tasks()
        if not timeouts:
            return None
        parts = [f"《{t['title']}》{t['hours']}h" for t in timeouts[:5]]
        return f"⚠️ {len(timeouts)} 个任务超时未回写：{'、'.join(parts)}"

    if event_type == "stuck":
        statuses = [scan_project_status(p) for p in load_all_projects()]
        stuck = [s for s in statuses if s["health"] == "stuck"]
        if not stuck:
            return None
        names = "、".join(s["name"] for s in stuck)
        return f"⛔ {len(stuck)} 个项目卡住：{names}"

    if event_type == "all":
        parts = []
        timeouts = find_timeout_tasks()
        if timeouts:
            parts.append(f"{len(timeouts)} 个超时任务")
        statuses = [scan_project_status(p) for p in load_all_projects()]
        stuck = [s for s in statuses if s["health"] == "stuck"]
        if stuck:
            parts.append(f"{len(stuck)} 个卡住项目")
        if not parts:
            return None
        return "方寸日报：" + "、".join(parts)

    return None


# ---------- Plan CLI handlers ----------
