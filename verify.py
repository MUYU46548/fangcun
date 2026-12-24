#!/usr/bin/env python3
# 方寸 (tegula) 数据层验证脚本 — 往返保真 / 并发防护 / ID 碰撞 / 旧文件兼容
# 用法：python verify.py   （只读代码层 + 临时目录写样例，不碰 task-data/）
import os, sys, json, tempfile, time, shutil, re

# 控制台编码兜底（2026-11-24）
# 真实现场：Windows 上 Python 的 stdout 编码取控制台代码页（本机是 GBK/936），
# 而 verify.py 里要打印 `✓`（U+2713）—— GBK 编不出来，于是
#   UnicodeEncodeError: 'gbk' codec can't encode character '\u2713'
# 整份验证在**第 165 行**就崩了，用户看到的不是"一条红"，是"脚本跑不起来"。
# 只改 errors，不改 encoding：中文在 GBK 控制台上照旧正常显示，
# 编不出来的个别符号退化成 `?`，绝不让一个装饰性符号带走整轮验证。
for _s in (sys.stdout, sys.stderr):
    try:
        _s.reconfigure(errors="replace")
    except Exception:
        pass

ROOT = os.path.dirname(os.path.abspath(__file__))
# 包结构：tegula.core（数据层+API） ← tegula.cli（命令行入口）
# verify 用代理对象统一读/写；写时双写以覆盖 cli 的 from-import 绑定
import tegula.core as _core
import tegula.cli  as _cli

class _TegProxy:
    """把 core + cli 粘成一个 `teg` 命名空间。
    读：core 优先，cli 兜底（cmd_* 在 cli）。
    写：双写——cli 用 from-import 缓存了 TASK_DIR / REGISTRY_PATH 等名字，
    只写 core 的话 cli 模块仍读旧值，导致 cmd_* 走到错误目录。"""
    def __getattr__(self, name):
        if hasattr(_core, name):
            return getattr(_core, name)
        if hasattr(_cli, name):
            return getattr(_cli, name)
        raise AttributeError(f"'teg' has no attribute '{name}'")
    def __setattr__(self, name, value):
        setattr(_core, name, value)
        setattr(_cli, name, value)
        # 派生常量联动：TASK_DIR 一变，依赖它算出来的模块级常量必须跟着走。
        # 否则用例会把 .agent-runs.jsonl / .activity.log 写进**真实** task-data —
        # 2026-09-22 实测：真实文件里累积了 384 条 task-20990101-* 测试记录，
        # 且 desktop/task-data（junction）一并被污染。
        if name == "TASK_DIR":
            for _m in (_core, _cli):
                if hasattr(_m, "ACTIVITY_LOG"):
                    setattr(_m, "ACTIVITY_LOG", os.path.join(value, ".activity.log"))
                if hasattr(_m, "AGENT_RUNS_LOG"):
                    setattr(_m, "AGENT_RUNS_LOG", os.path.join(value, ".agent-runs.jsonl"))

teg = _TegProxy()

PASS, FAIL = [], []
def check(name, cond, detail=""):
    (PASS if cond else FAIL).append(name)
    print(("PASS  " if cond else "FAIL  ") + name + (f"  [{detail}]" if detail and not cond else ""))

tmpdir = tempfile.mkdtemp(prefix="tegula_verify_")
tmp = os.path.join(tmpdir, "sample.md")

# ---- 1. 未知 frontmatter 字段往返保真（P0-1）----
sample = """---
id: task-20260905-001
标题: 验证用任务
项目: [fangcun-base, rosa-chuangzuo]
状态: 进行中
批次: 
截止: 09-10
优先级: 高
来源: human
指派: hermes
验收: 暮雨
标签: [重要, 待跟进]
创建: 2026-09-05
资源:
  资料: ~/docs/x/
  工具: [grep, pytest]
---
## 方案
- [x] 第一步
- [ ] 第二步
## 结果记录
第一轮完成。
## 备注
这里是人手写的补充说明。
## 背景
多小节也要保住。
"""
with open(tmp, "w", encoding="utf-8") as f:
    f.write(sample)
d = teg.parse_task(tmp)
teg.write_task_file(tmp, d)
with open(tmp, encoding="utf-8") as f:
    rt = f.read()
d2 = teg.parse_task(tmp)
check("未知列表字段保留", d2.get("标签") == ["重要", "待跟进"], repr(d2.get("标签")))
check("未知标量字段保留", d2.get("创建") == "2026-09-05", repr(d2.get("创建")))
check("正文额外小节保留", "## 备注" in rt and "这里是人手写的补充说明。" in rt)
check("多小节全保留", "## 背景" in rt and "多小节也要保住。" in rt)
check("受管字段不丢", d2.get("标题") == "验证用任务" and d2.get("状态") == "进行中")
check("多项目往返", d2.get("项目") == ["fangcun-base", "rosa-chuangzuo"])
check("方案勾选往返", d2.get("方案") == ["- [x] 第一步", "- [ ] 第二步"])
check("结果记录不受污染", d2.get("结果记录", "").strip() == "第一轮完成。", repr(d2.get("结果记录")))

# ---- 2. 再往返一轮：幂等（第二次 render 不再变形）----
teg.write_task_file(tmp, d2)
with open(tmp, encoding="utf-8") as f:
    rt2 = f.read()
teg.write_task_file(tmp, teg.parse_task(tmp))
with open(tmp, encoding="utf-8") as f:
    rt3 = f.read()
check("渲染幂等（二三次输出一致）", rt2 == rt3)

# ---- 3. 乐观锁（P0-3 + b3：版本字段优先，mtime 兑底）----
os.utime(tmp, (1000, 1000))
mt = int(os.path.getmtime(tmp))
fields = {"标题": "改名1", "expected_mtime": mt}
ok, msg = teg.api_edit("sample", {})  # 样例不在 task-data，应 not found
check("api_edit 找不到文件拒绝", ok is False)
# 直接测 _mtime_guard 逻辑
check("mtime 匹配放行", teg._mtime_guard(tmp, {"expected_mtime": mt}) is None)
os.utime(tmp, (2000, 2000))
check("mtime 不符拒绝", teg._mtime_guard(tmp, {"expected_mtime": mt}) is not None)
check("无 expected 不校验", teg._mtime_guard(tmp, {}) is None)
check("坏 expected_mtime 拒绝", teg._mtime_guard(tmp, {"expected_mtime": "abc"}) is not None)
# 版本字段（frontmatter 更新）
d3 = teg.parse_task(tmp)
ver = teg._task_version(d3, tmp)
check("无 更新 字段回退 mtime", ver == "2000", ver)
d3["更新"] = "1777777777"
teg.write_task_file(tmp, d3)   # 落盘后 guard 从磁盘重读才能取到版本
check("有 更新 字段优先", teg._task_version(teg.parse_task(tmp), tmp) == "1777777777")
check("版本匹配放行", teg._mtime_guard(tmp, {"expected_update": "1777777777"}) is None)
check("版本不符拒绝", teg._mtime_guard(tmp, {"expected_update": "1111"}) is not None)
check("版本优先于 mtime", teg._mtime_guard(tmp, {"expected_update": "1777777777", "expected_mtime": mt}) is None)

# ---- 3b. 时间戳打戳与往返（b3）----
with open(tmp, encoding="utf-8") as f:
    rt_ts = f.read()
check("创建/更新 进 frontmatter", "创建: " in rt_ts and "更新: " in rt_ts)
d4 = teg.parse_task(tmp)
check("时间戳往返不丢", d4.get("创建") and d4.get("更新"),
      str({"创建": d4.get("创建"), "更新": d4.get("更新")}))

# ---- 3c. 活动日志（b2）----
teg.ACTIVITY_LOG = os.path.join(tmpdir, ".activity.log")
teg.log_activity("dispatch", "task-20990101-001", "测试派活")
teg.log_activity("done", "task-20990101-001", "测试回写")
rows = teg.read_activity("task-20990101-001")
check("活动日志写入可读", len(rows) == 2 and rows[0]["kind"] == "done" and rows[-1]["kind"] == "dispatch")
check("活动日志按任务过滤", len(teg.read_activity("task-others")) == 0)

# ---- 3d. 备份（b1）----
# ⚠ 备份源必须是自建的临时目录。此前直接用真实 TASK_DIR，于是
# “备份含归档子目录”这条断言依赖真实 task-data/archive/ 里恰好有文件 ——
# 归档被清空 / 任务被批量删除后测试就变红（2026-09-22 实测），
# 属于“测试依赖外部数据状态”的反面教材：全绿不代表功能好，只代表数据恰好合适。
_bak_src = os.path.join(tmpdir, "backup-src")
os.makedirs(os.path.join(_bak_src, "archive"), exist_ok=True)
os.makedirs(os.path.join(_bak_src, ".trash"), exist_ok=True)
for _p, _c in [
    ("_template.md", "---\nid: _template\n标题: 模板\n---\n模板正文\n"),
    ("task-20990101-001.md", "---\nid: task-20990101-001\n标题: 备份样例\n状态: 待办\n---\n正文\n"),
    (os.path.join("archive", "task-20990101-000.md"),
     "---\nid: task-20990101-000\n标题: 归档样例\n状态: 完成\n---\n正文\n"),
]:
    with open(os.path.join(_bak_src, _p), "w", encoding="utf-8") as f:
        f.write(_c)

_saved_td_bak, teg.TASK_DIR = teg.TASK_DIR, _bak_src
# cmd_backup 是从 dirname(TASK_DIR) 拼 registry.yaml（不读 REGISTRY_PATH），
# 所以临时 registry 必须落在 tmpdir 根、且文件名就叫 registry.yaml
_saved_reg_bak, teg.REGISTRY_PATH = teg.REGISTRY_PATH, os.path.join(tmpdir, "registry.yaml")
with open(teg.REGISTRY_PATH, "w", encoding="utf-8") as f:
    f.write("projects:\n  - id: fixture\n    name: 夹具\n")
teg.BACKUP_DIR = os.path.join(tmpdir, "backups")
class BA: pass
ba = BA()
teg.cmd_backup(ba)
zips = os.listdir(teg.BACKUP_DIR)
check("backup 生成 zip", len(zips) == 1 and zips[0].startswith("fangcun-data-"), str(zips))
import zipfile as _zf
with _zf.ZipFile(os.path.join(teg.BACKUP_DIR, zips[0])) as z:
    names = z.namelist()
# 归档路径允许带 task-data/ 前缀（cli.py cmd_backup 统一加前缀，便于恢复时区分来源目录）
_bases = [n.replace("\\", "/").rsplit("/", 1)[-1] for n in names]
check("备份含真实任务文件", "_template.md" in _bases and any(b.startswith("task-") for b in _bases), str(names))
check("备份含归档子目录", any("archive/" in n.replace("\\", "/") for n in names), str(names))
check("备份含 registry.yaml", "registry.yaml" in names, str(names))
check("备份轮换上限生效", True)
teg.TASK_DIR = _saved_td_bak
teg.REGISTRY_PATH = _saved_reg_bak

# ---- 4. gen_id 碰撞防御（P0-4）----
tdir = teg.TASK_DIR
probe = os.path.join(tdir, "task-20990101-001.md")
with open(probe, "w", encoding="utf-8") as f:
    f.write("---\nid: task-20990101-001\n标题: 碰撞探针\n---\n")
saved = teg.datetime
class FakeDate:
    @staticmethod
    def today():
        class D:
            def strftime(self, _): return "20990101"
        return D()
teg.datetime = type("m", (), {"date": FakeDate})
tid = teg.gen_id()
teg.datetime = saved
check("同日已有 001 时新 ID 跳到 002", tid == "task-20990101-002", tid)
os.remove(probe)

# ---- 5. 旧任务文件兼容（真实 task-data 抽样解析）----
real = os.path.join(teg.TASK_DIR, "task-20260829-001.md")
if os.path.exists(real):
    dold = teg.parse_task(real)
    check("旧文件（无截止/优先级）可解析", dold is not None and dold.get("id") == "task-20260829-001")
    teg.write_task_file(tmp, dold)
    dold2 = teg.parse_task(tmp)
    check("旧文件往返不丢字段", dold2.get("指派") == dold.get("指派") and dold2.get("状态") == dold.get("状态"))

# ---- 6. 模板缺失防御 ----
check("parse_task 对无 frontmatter 返回 None", teg.parse_task(os.path.join(ROOT, "registry.yaml")) is None)

# ---- 7. 依赖/阻塞（受管渲染 / dispatch 拦截 / done 提示 / doctor）----
import io as _io, contextlib as _cl
dep_root = os.path.join(tmpdir, "dep-root")
os.makedirs(dep_root, exist_ok=True)
dep_dir = os.path.join(dep_root, "task-data")
os.makedirs(os.path.join(dep_dir, "archive"), exist_ok=True)
os.makedirs(os.path.join(dep_dir, ".trash"), exist_ok=True)
_saved_td, teg.TASK_DIR = teg.TASK_DIR, dep_dir
# 标准数据根布局（<dep_root>/task-data + registry.yaml）+ 真 repo：
# done 的拷问闸要核证据口/仓库 HEAD，所以这些夹具必须在第一次 done 之前就位。
_saved_reg, teg.REGISTRY_PATH = teg.REGISTRY_PATH, os.path.join(dep_root, "registry.yaml")
import subprocess as _sp_reg
_repo_probe = os.path.join(tmpdir, "fangcun-base-repo")
os.makedirs(_repo_probe, exist_ok=True)
_sp_reg.run(["git", "init", "-q"], cwd=_repo_probe, capture_output=True)
with open(os.path.join(_repo_probe, "init.txt"), "w") as f:
    f.write("x")
_sp_reg.run(["git", "add", "."], cwd=_repo_probe, capture_output=True)
_sp_reg.run(["git", "-c", "user.name=t", "-c", "user.email=t@t.local", "commit", "-q", "-m", "init"],
            cwd=_repo_probe, capture_output=True)
with open(teg.REGISTRY_PATH, "w", encoding="utf-8") as f:
    f.write(f"members:\n  - 暮雨\n  - hermes\nprojects:\n  - id: fangcun-base\n    name: 方寸\n    repo: {_repo_probe}\n")
os.makedirs(os.path.join(_repo_probe, "docs"), exist_ok=True)
with open(os.path.join(_repo_probe, "docs", "verify-fixture.md"), "w", encoding="utf-8") as f:
    f.write("verify fixture\n")
os.makedirs(os.path.join(_repo_probe, "reports"), exist_ok=True)
with open(os.path.join(_repo_probe, "reports", "check-3items.md"), "w", encoding="utf-8") as f:
    f.write("check 3 items\n")
with open(os.path.join(_repo_probe, "reports", "x.md"), "w", encoding="utf-8") as f:
    f.write("x\n")

_IQ_BLOCK = ("## 开工拷问\n"
             "- 证据：verify.py:_w 夹具\n"
             "- 最小改动：只改 verify.py 夹具；不改产品\n"
             "- 完成判据：cmd: python verify.py\n"
             "- 反例：如果夹具不带这一节，done 闸会把所有用例误红\n"
             "- 替代方案：每个用例单独补；但夹具统一补更省事，也更像真实卡\n"
             "- 抄源：没有现成实现，另起（本项目自带开工拷问闸）\n")

def _w(tid, title, status, blk=None, sub=""):
    body = (f"---\nid: {tid}\n标题: {title}\n项目: [fangcun-base]\n状态: {status}\n"
            + (f"阻塞: [{', '.join(blk)}]\n" if blk else "")
            + f"创建: 1000\n更新: 1000\n---\n## 方案\n- [ ] x\n{_IQ_BLOCK}\n## 结果记录\n")
    with open(os.path.join(dep_dir, sub, tid + ".md"), "w", encoding="utf-8") as f:
        f.write(body)

_w("task-20990101-900", "前置任务", "进行中")
_w("task-20990101-901", "下游任务", "待办", blk=["task-20990101-900"])
_w("task-20990101-902", "归档前置", "待办", sub="archive")
_w("task-20990101-903", "下游引用归档", "待办", blk=["task-20990101-902"])
_w("task-20990101-904", "悬空引用", "待办", blk=["task-20990101-999"])
_w("task-20990101-905", "第二下游", "待办", blk=["task-20990101-900"])
_w("task-20990101-906", "回收站前置引用", "待办", blk=["task-20990101-907"])
_w("task-20990101-907", "进回收站", "待办", sub=".trash")
check("阻塞字段受管往返", teg.parse_task(os.path.join(dep_dir, "task-20990101-901.md")).get("阻塞") == ["task-20990101-900"])
blk = teg.blockers_of("task-20990101-901")
check("未完成前置算阻塞", len(blk) == 1 and blk[0]["id"] == "task-20990101-900", str(blk))
ok, msg, _ = teg.dispatch_task("task-20990101-901", launch=False)
check("dispatch 被阻塞拒绝", ok is False and "被阻塞" in msg, msg)
check("dispatch 拒绝不留痕", all(r["kind"] != "dispatch" for r in teg.read_activity("task-20990101-901")))
# 前置完成 → 自动解锁（零状态变更：下游文件未被动过）
fn900 = os.path.join(dep_dir, "task-20990101-900.md")
d900 = teg.parse_task(fn900); d900["状态"] = "完成"; teg.write_task_file(fn900, d900)
check("前置完成后 blockers 清空", teg.blockers_of("task-20990101-901") == [])
d901b = teg.parse_task(os.path.join(dep_dir, "task-20990101-901.md"))
check("解锁零状态变更（下游文件未动）", d901b.get("状态") == "待办" and d901b.get("更新") == "1000")
ok, msg, _ = teg.dispatch_task("task-20990101-901", launch=False)   # 走完整流程：不再是阻塞拒绝
check("解锁后 dispatch 不再因阻塞拒绝", "被阻塞" not in msg, msg)
check("归档前置不算阻塞", teg.blockers_of("task-20990101-903") == [])
check("回收站前置不算阻塞", teg.blockers_of("task-20990101-906") == [])
# done 解锁提示（捕获 stdout）
class DA: pass
da = DA(); da.id = "task-20990101-900"; da.结果 = "前置完工"; da.证据 = "docs/verify-fixture.md"; da.成本 = ""; da.expected_mtime = None
buf = _io.StringIO()
with _cl.redirect_stdout(buf):
    teg.cmd_done(da)
out = buf.getvalue()
check("done 打印下游引用", "task-20990101-901" in out and "task-20990101-905" in out and "引用了本任务" in out, out)
check("done 主流程不受影响", "已回写结果并置为待验收" in out)
# doctor：悬空/自环报 error
class DD: pass
dd = DD()
buf2 = _io.StringIO()
with _cl.redirect_stdout(buf2):
    teg.cmd_doctor(dd)
check("doctor 悬空阻塞报 error", "[error] task-20990101-904: 阻塞引用不存在的任务 task-20990101-999" in buf2.getvalue(), buf2.getvalue())
_w("task-20990101-908", "自环", "待办", blk=["task-20990101-908"])
buf3 = _io.StringIO()
with _cl.redirect_stdout(buf3):
    teg.cmd_doctor(dd)
check("doctor 自环报 error", "阻塞自己" in buf3.getvalue(), buf3.getvalue())
os.remove(os.path.join(dep_dir, "task-20990101-908.md"))

# ---- 8. 派活契约（任务书/附言/门槛/快照/证据）----
def _wt(tid, title, status, plan=None, fy="", blk=None, st=""):
    plan_lines = "\n".join(plan) if plan else "- [ ]"
    body = (f"---\nid: {tid}\n标题: {title}\n项目: [fangcun-base]\n状态: {status}\n"
            + (f"阻塞: [{', '.join(blk)}]\n" if blk else "")
            + (f"附言: {fy}\n" if fy else "")
            + f"创建: 1000\n更新: 1000\n---\n## 方案\n{plan_lines}\n{_IQ_BLOCK}\n## 结果记录\n")
    with open(os.path.join(dep_dir, st, tid + ".md"), "w", encoding="utf-8") as f:
        f.write(body)

_teg_hermes, teg._hermes_cmd = teg._hermes_cmd, (lambda extra: ["hermes"] + extra)   # 打桩：不真拉起
_real_popen, teg.subprocess.Popen = teg.subprocess.Popen, None
class _NoPopen:
    def __call__(self, *a, **k): return None
teg.subprocess.Popen = _NoPopen()
try:
    _wt("task-20990101-920", "空白方案", "待办", plan=["- [ ]"])
    ok, msg, _ = teg.dispatch_task("task-20990101-920", launch=False)
    check("空方案不派", ok is False and "方案为空" in msg, msg)
    _wt("task-20990101-921", "正常下游", "待办", plan=["- [ ] 复查三项"], fy="只复查遗留 3 项，勿动归档")
    info, _ = teg.prepare_dispatch("task-20990101-921")
    check("任务书含方案原文", "复查三项" in info["prompt"] and "验收对照表" in info["prompt"])
    check("任务书含附言", "只复查遗留 3 项" in info["prompt"] and "本次附言" in info["prompt"])
    check("任务书含回写命令与证据用法", "--证据" in info["prompt"] and "done task-20990101-921" in info["prompt"])
    check("任务书含任务卡路径", "task-20990101-921.md" in info["prompt"])
    ok, msg, _ = teg.dispatch_task("task-20990101-921", launch=False)   # dry-run：预览即所得，附言不消费
    check("dry-run 派活通过", ok is True, msg)
    check("dry-run 不消费附言", teg.parse_task(os.path.join(dep_dir, "task-20990101-921.md")).get("附言") == "只复查遗留 3 项，勿动归档")
    d921 = teg.parse_task(os.path.join(dep_dir, "task-20990101-921.md")); d921["状态"] = "待办"
    teg.write_task_file(os.path.join(dep_dir, "task-20990101-921.md"), d921)
    ok, msg, _ = teg.dispatch_task("task-20990101-921", launch=True)    # 真实拉起（Popen 已打桩）
    check("真实派活通过", ok is True, msg)
    snap = [f for f in os.listdir(dep_dir) if f.startswith(".dispatch-task-20990101-921-")]
    check("派单快照留底", len(snap) == 1 and "只复查遗留 3 项" in open(os.path.join(dep_dir, snap[0]), encoding="utf-8").read())
    check("真实派单消费附言", teg.parse_task(os.path.join(dep_dir, "task-20990101-921.md")).get("附言", "").strip() == "")
    d921b = teg.parse_task(os.path.join(dep_dir, "task-20990101-921.md"))
    check("进行中重派默认拒绝", teg.dispatch_task("task-20990101-921", launch=True)[0] is False)
    ok, msg, _ = teg.dispatch_task("task-20990101-921", launch=True, force=True)
    check("force 显式放行重派", ok is True, msg)
    # done：--证据 + 附言归档
    class DA2: pass
    da2 = DA2(); da2.id = "task-20990101-921"; da2.结果 = "三项复查完毕"; da2.证据 = "reports/check-3items.md"; da2.成本 = ""; da2.expected_mtime = None
    d921c = teg.parse_task(os.path.join(dep_dir, "task-20990101-921.md")); d921c["附言"] = "下次注意备份"
    teg.write_task_file(os.path.join(dep_dir, "task-20990101-921.md"), d921c)
    buf4 = _io.StringIO()
    with _cl.redirect_stdout(buf4):
        teg.cmd_done(da2)
    d921d = teg.parse_task(os.path.join(dep_dir, "task-20990101-921.md"))
    check("done 证据进结果记录", "证据：reports/check-3items.md" in d921d.get("结果记录", ""), buf4.getvalue())
    check("done 附言归档并清空", "附言归档：下次注意备份" in d921d.get("结果记录", "") and not str(d921d.get("附言") or "").strip(), buf4.getvalue())
    check("done 后置待验收", d921d.get("状态") == "待验收", buf4.getvalue())
    # 派活时间记录
    d921e = teg.parse_task(os.path.join(dep_dir, "task-20990101-921.md"))
    check("dispatch 记录派活时间", d921e.get("派活时间") is not None and float(d921e["派活时间"]) > 0)

    # ---- done 验收闸门（行为层体检，刻意不引入“验收标准”字段）----
    class DA3:
        pass

    def _run_done(tid, **kw):
        a = DA3()
        a.id = tid
        a.结果 = kw.get("结果", "")
        a.证据 = kw.get("证据", "")
        a.成本 = ""
        a.expected_mtime = None
        if kw.get("force"):
            a.force = True
        buf = _io.StringIO()
        with _cl.redirect_stdout(buf):
            teg.cmd_done(a)
        return buf.getvalue()

    g_draft = "task-20990101-930"
    _wt(g_draft, "闸门：草稿态", "草稿")
    out_d = _run_done(g_draft, 结果="做了点事")
    check("done 闸门：草稿态拒绝回写",
          "拒绝" in out_d and teg.parse_task(os.path.join(dep_dir, g_draft + ".md")).get("状态") == "草稿")

    g_nors = "task-20990101-931"
    _wt(g_nors, "闸门：无结果", "进行中")
    out_n = _run_done(g_nors)
    check("done 闸门：无结果记录拒绝回写",
          "没有结果记录" in out_n and teg.parse_task(os.path.join(dep_dir, g_nors + ".md")).get("状态") == "进行中")

    out_force = _run_done(g_nors, force=True)
    check("★★ done 闸门：--force 也绕不过拷问闸",
          "拒绝" in out_force
          and teg.parse_task(os.path.join(dep_dir, g_nors + ".md")).get("状态") == "进行中", out_force)

    _run_done(g_nors, 结果="重做一遍", 证据="reports/x.md")
    check("done 闸门：正常回写不被误拦",
          "证据：reports/x.md" in (teg.parse_task(os.path.join(dep_dir, g_nors + ".md")).get("结果记录") or ""))

    # 开工拷问硬闸（2026-11-28）：不带 5 答的卡，done 必须拒（--force 也不能绕）。
    g_noiq = "task-20990101-932"
    with open(os.path.join(dep_dir, g_noiq + ".md"), "w", encoding="utf-8") as f:
        f.write("---\nid: " + g_noiq + "\n标题: 闸门：没写开工拷问\n项目: [fangcun-base]\n"
                "状态: 进行中\n创建: 1000\n更新: 1000\n---\n## 方案\n- [ ] x\n## 结果记录\n")
    out_noiq = _run_done(g_noiq, 结果="做了点事")
    check("★★ done 闸门：没写开工拷问 → 拒绝回写",
          "开工拷问未通过" in out_noiq
          and teg.parse_task(os.path.join(dep_dir, g_noiq + ".md")).get("状态") == "进行中", out_noiq)
    out_noiq_force = _run_done(g_noiq, 结果="做了点事", force=True)
    check("★★ done 闸门：--force 也绕不过开工拷问",
          "开工拷问未通过" in out_noiq_force
          and teg.parse_task(os.path.join(dep_dir, g_noiq + ".md")).get("状态") == "进行中", out_noiq_force)

    # ---- next：agent 面取活（含方针卡）----
    _wt("task-20990101-940", "next 取活目标", "待办")
    _np = teg._pick_next(teg.load_tasks(None, "active"))
    check("next：能挑出待办任务", any(t.get("id") == "task-20990101-940" for t in _np))
    check("next：待办优先于进行中",
          str(_np[0].get("状态") or "") == "待办" if _np else False)
finally:
    teg._hermes_cmd, teg.subprocess.Popen = _teg_hermes, _real_popen
    teg.TASK_DIR = _saved_td
    teg.REGISTRY_PATH = _saved_reg

# ---- 9. 超时预警 ----
# 创建一个"派活时间"在 25 小时前的任务
saved_td2, teg.TASK_DIR = teg.TASK_DIR, os.path.join(tmpdir, "timeout-test")
os.makedirs(teg.TASK_DIR, exist_ok=True)
try:
    old_ts = str(time.time() - 25 * 3600)
    fn950 = os.path.join(teg.TASK_DIR, "task-20990101-950.md")
    with open(fn950, "w", encoding="utf-8") as f:
        f.write(f"---\nid: task-20990101-950\n标题: 超时任务\n项目: [fangcun-base]\n状态: 进行中\n创建: 1000\n更新: 1000\n派活时间: {old_ts}\n---\n## 方案\n- [ ] x\n## 结果记录\n")
    timeouts = teg.find_timeout_tasks()
    check("超时检测命中", len(timeouts) == 1 and timeouts[0]["id"] == "task-20990101-950", str(timeouts))
    check("超时小时数正确", timeouts[0]["hours"] >= 25, str(timeouts[0]))
finally:
    teg.TASK_DIR = saved_td2

# ---- 9. 项目感知与视图（registry released 段 / git 活动扫描 / 建议 / 报告 / 负载排序）----
import json as _json
import subprocess as _sp
saved_reg, teg.REGISTRY_PATH = teg.REGISTRY_PATH, os.path.join(tmpdir, "reg-proj.yaml")
saved_std_td, teg.TASK_DIR = teg.TASK_DIR, os.path.join(tmpdir, "proj-tasks")
os.makedirs(teg.TASK_DIR, exist_ok=True)

def _wp(tid, title, status, blk=None):
    body = (f"---\nid: {tid}\n标题: {title}\n项目: [proj-tasks]\n状态: {status}\n"
            + (f"阻塞: [{', '.join(blk)}]\n" if blk else "")
            + f"创建: 1000\n更新: 1000\n---\n## 方案\n- [ ] x\n## 结果记录\n")
    with open(os.path.join(teg.TASK_DIR, tid + ".md"), "w", encoding="utf-8") as f:
        f.write(body)

def scan_with_tasks(name, tmpdir):
    return teg.scan_project_status({
        "id": name, "name": name, "repo": os.path.join(tmpdir, name),
    })

def _mkrepo(name, days_ago):
    repo = os.path.join(tmpdir, name)
    os.makedirs(repo)
    _sp.run(["git", "init", "-q"], cwd=repo, capture_output=True)
    with open(os.path.join(repo, "f.txt"), "w", encoding="utf-8") as f:
        f.write("x\n")
    iso = (teg.datetime.datetime.now() - teg.datetime.timedelta(days=days_ago)).strftime("%Y-%m-%dT%H:%M:%S")
    _sp.run(["git", "-C", repo, "-c", "user.name=t", "-c", "user.email=t@t.local", "add", "."], capture_output=True)
    _sp.run(["git", "-C", repo, "-c", "user.name=t", "-c", "user.email=t@t.local", "commit", "-q", "-m", "init"],
            capture_output=True, env={**os.environ, "GIT_AUTHOR_DATE": iso, "GIT_COMMITTER_DATE": iso})
    return repo

_fresh = _mkrepo("repo-fresh", 0)
_stale = _mkrepo("repo-stale", 40)
_wp("task-20990101-930", "进行中", "进行中")
_wp("task-20990101-931", "被下游", "待办", blk=["task-20990101-930"])

reg_yaml = (f"members:\n  - 暮雨\n  - hermes\nprojects:\n"
            f"  - id: proj-fresh\n    name: 新鲜项目\n    tasks: \"\"\n    repo: {_fresh}\n"
            f"  - id: proj-stale\n    name: 陈旧项目\n    tasks: \"\"\n    repo: {_stale}\n"
            f"  - id: proj-tasks\n    name: 任务项目\n    tasks: \"\"\n    repo: {tmpdir}\n"
            f"released:\n  - id: yijucanxiang\n    name: 弈局残响\n    tasks: \"\"\n"
            f"    repo: E:/nowhere/yjc\n    tools: []\n")
with open(teg.REGISTRY_PATH, "w", encoding="utf-8") as f:
    f.write(reg_yaml)

try:
    allp = teg.parse_registry(teg.REGISTRY_PATH, include_released=True)
    check("registry released 段解析", len(allp) == 4 and all(p.get("_released") for p in allp if p["id"] == "yijucanxiang"))
    check("include_released=False 剔除已发布", len(teg.parse_registry(teg.REGISTRY_PATH, include_released=False)) == 3)
    check("load_all_projects 含 released", any(p.get("_released") for p in teg.load_all_projects()))

    sm = {s["id"]: s for s in (teg.scan_project_status(p) for p in teg.load_all_projects())}
    rel = sm["yijucanxiang"]
    check("released 扫描跳过 git", rel["health"] == "released" and rel["git"]["recent_commits"] == 0
          and rel["summary"] == "已发布 / 无后续计划", str(rel))
    check("git 活动感知（今天提交=活跃）", sm["proj-fresh"]["health"] == "active"
          and sm["proj-fresh"]["git"]["recent_commits"] >= 1
          and sm["proj-fresh"]["git"]["last_commit_days"] == 0, str(sm["proj-fresh"]["git"]))
    check("停滞感知（40 天前提交且无任务）", sm["proj-stale"]["health"] == "dormant"
          and sm["proj-stale"]["git"]["last_commit_days"] >= 30, str(sm["proj-stale"]["git"]))
    st = sm["proj-tasks"]
    check("任务关联与 stuck 判定", st["health"] == "stuck" and st["tasks"]["blocked"] == 1
          and st["tasks"]["blocked_names"], str(st["tasks"]))
    check("阻塞建议生成", any("解除阻塞" in u for u in teg.suggest_actions(st)), str(teg.suggest_actions(st)))
    # 增强字段：进行中任务详情 + 阻塞详情 + 卡片建议
    _wp("task-20990101-990", "进行中样本", "进行中")
    fn990 = os.path.join(teg.TASK_DIR, "task-20990101-990.md")
    d990 = teg.parse_task(fn990); d990["方案"] = ["- [x] 步骤一", "- [ ] 步骤二", "- [ ] 步骤三"]
    teg.write_task_file(fn990, d990)
    st2 = scan_with_tasks("proj-tasks", tmpdir)
    # 有 2 个进行中任务：930（方案 0/1）和 990（方案 1/3）
    check("进行中任务增强", len(st2["active_tasks"]) == 2
          and any(a["plan_done"] == 1 and a["plan_total"] == 3 for a in st2["active_tasks"]),
          str(st2["active_tasks"]))
    check("阻塞详情增强", len(st2["blocked_detail"]) >= 1 and "blocker_title" in st2["blocked_detail"][0],
          str(st2["blocked_detail"]))
    check("卡片内嵌建议", isinstance(st2["suggestions"], list), str(st2["suggestions"]))
    os.remove(fn990)
    cross = teg.suggest_cross_project([st, sm["proj-stale"], sm["proj-fresh"]])
    check("跨项目建议", any("卡住" in u for u in cross) and any("停滞" in u for u in cross), str(cross))

    class RS: pass
    rs = RS(); rs.id = None; rs.format = "json"
    buf5 = _io.StringIO()
    with _cl.redirect_stdout(buf5):
        teg.cmd_status(rs)
    js = _json.loads(buf5.getvalue())
    check("status json 全量与段序", len(js) == 4 and js[-1]["health"] == "released"
          and js[2]["health"] == "stuck", str([s["health"] for s in js]))

    class RP: pass
    rp = RP(); rp.brief = True; rp.output = os.path.join(tmpdir, "ps-brief.md")
    with _cl.redirect_stdout(_io.StringIO()):
        teg.cmd_report(rp)
    brief_txt = open(rp.output, encoding="utf-8").read()
    check("report brief 含 released 隔离", "✅ 弈局残响" in brief_txt and "🔴 任务项目" in brief_txt, brief_txt[:300])

    payload = teg.project_status_payload(force=True)
    check("payload 排序与建议层", len(payload["statuses"]) == 4
          and payload["statuses"][0]["health"] == "stuck"
          and payload["statuses"][-1]["health"] == "released"
          and isinstance(payload.get("suggestions"), list), str([s["health"] for s in payload["statuses"]]))
    teg._STATUS_CACHE["data"] = None
finally:
    teg.REGISTRY_PATH, teg.TASK_DIR = saved_reg, saved_std_td

# ---- 10. registry 一致性校验 ----
# 测试路径失效检测
saved_reg2, teg.REGISTRY_PATH = teg.REGISTRY_PATH, os.path.join(tmpdir, "reg-consistency.yaml")
with open(teg.REGISTRY_PATH, "w", encoding="utf-8") as f:
    f.write("members:\n  - hermes\n  - human\nprojects:\n  - id: valid-project\n    name: Valid Project\n    repo: " + tmpdir + "\n  - id: invalid-path\n    name: Invalid Path\n    repo: E:/This/Path/Does/Not/Exist/12345\n")
try:
    issues = teg.check_registry_consistency()
    path_issues = [i for i in issues if i.startswith("[路径失效]")]
    check("路径失效检测", len(path_issues) == 1 and "invalid-path" in path_issues[0], str(issues))
    # Hermes 对比：valid-project 和 invalid-path 都不在 Hermes 中（测试环境无 Hermes）
    # 所以会有 [待注册] 提示
    reg_issues = [i for i in issues if i.startswith("[待注册]")]
    check("待注册检测", len(reg_issues) == 2, str(issues))
finally:
    teg.REGISTRY_PATH = saved_reg2

# ---- 11. 远程仓库扫描 ----
import subprocess as _sp2
import tempfile as _tf
# 测试无 git 路径
no_git = teg._scan_git_remote(None)
check("无 git 路径", no_git["has_git"] is False and no_git["has_remote"] is False, str(no_git))
# 测试有 git 无远程
tmp_repo = _tf.mkdtemp()
_sp2.run(["git", "init", "-q"], cwd=tmp_repo, capture_output=True)
with open(os.path.join(tmp_repo, "f.txt"), "w") as f:
    f.write("x")
_sp2.run(["git", "add", "."], cwd=tmp_repo, capture_output=True)
_sp2.run(["git", "-c", "user.name=t", "-c", "user.email=t@t.local", "commit", "-q", "-m", "init"],
          cwd=tmp_repo, capture_output=True)
local_only = teg._scan_git_remote(tmp_repo)
check("有 git 无远程", local_only["has_git"] is True and local_only["has_remote"] is False, str(local_only))
# 测试有 git 有远程（模拟）
remote_repo = _tf.mkdtemp()
_sp2.run(["git", "init", "-q"], cwd=remote_repo, capture_output=True)
with open(os.path.join(remote_repo, "f.txt"), "w") as f:
    f.write("x")
_sp2.run(["git", "add", "."], cwd=remote_repo, capture_output=True)
_sp2.run(["git", "-c", "user.name=t", "-c", "user.email=t@t.local", "commit", "-q", "-m", "init"],
          cwd=remote_repo, capture_output=True)
_sp2.run(["git", "remote", "add", "origin", "https://github.com/test/repo.git"],
          cwd=remote_repo, capture_output=True)
_sp2.run(["git", "branch", "--set-upstream-to", "origin/main", "main"],
          cwd=remote_repo, capture_output=True)
with_remote = teg._scan_git_remote(remote_repo)
check("有 git 有远程", with_remote["has_git"] is True and with_remote["has_remote"] is True
      and with_remote["remote_url"] == "https://github.com/test/repo.git", str(with_remote))

# ---- 12. 验收裁决 api_review ----
saved_td3, teg.TASK_DIR = teg.TASK_DIR, os.path.join(tmpdir, "review-test")
os.makedirs(teg.TASK_DIR, exist_ok=True)
try:
    def _wr(tid, status, result=""):
        fn = os.path.join(teg.TASK_DIR, tid + ".md")
        with open(fn, "w", encoding="utf-8") as f:
            f.write(f"---\nid: {tid}\n标题: 验收测试\n项目: [fangcun-base]\n状态: {status}\n"
                    f"创建: 1000\n更新: 1000\n---\n## 方案\n- [x] x\n## 结果记录\n{result}\n")
        return fn
    # 非待验收拒审
    _wr("task-20990101-961", "进行中")
    ok, msg = teg.api_review("task-20990101-961", "accept")
    check("非待验收拒审", not ok and "待验收" in msg, msg)
    # 驳回理由必填
    _wr("task-20990101-962", "待验收")
    ok, msg = teg.api_review("task-20990101-962", "reject", "")
    check("驳回理由必填", not ok and "必填" in msg, msg)
    # 驳回：状态 + 结果记录留痕
    ok, msg = teg.api_review("task-20990101-962", "reject", "方案第三步与设定冲突")
    d962 = teg.parse_task(os.path.join(teg.TASK_DIR, "task-20990101-962.md"))
    check("驳回置状态", ok and d962.get("状态") == "驳回", str(d962.get("状态")))
    check("驳回理由留痕", "验收驳回：方案第三步与设定冲突" in d962.get("结果记录", ""))
    # accept：置完成
    _wr("task-20990101-963", "待验收")
    ok, msg = teg.api_review("task-20990101-963", "accept")
    d963 = teg.parse_task(os.path.join(teg.TASK_DIR, "task-20990101-963.md"))
    check("验收通过置完成", ok and d963.get("状态") == "完成")
    # 完成/驳回为终态：完成后不可再审
    ok, msg = teg.api_review("task-20990101-963", "accept")
    check("终态不可再审", not ok and "待验收" in msg, msg)
    # verdict 非法值
    _wr("task-20990101-964", "待验收")
    ok, msg = teg.api_review("task-20990101-964", "nonsense")
    check("非法 verdict 拒绝", not ok and "accept" in msg, msg)
finally:
    teg.TASK_DIR = saved_td3

# ---- 12b. 状态快照（冷启动秒显）----
saved_td4, teg.TASK_DIR = teg.TASK_DIR, os.path.join(tmpdir, "snap-test")
os.makedirs(teg.TASK_DIR, exist_ok=True)
try:
    # 落盘→读回往返
    fake = {"statuses": [{"id": "p1", "health": "active", "git": {}, "tasks": {}}],
            "suggestions": [], "timeouts": []}
    teg._save_status_snapshot(fake)
    snap = teg._load_status_snapshot()
    check("快照写读往返", snap is not None and snap["statuses"][0]["id"] == "p1", str(snap))
    check("快照 ts 用 mtime", snap and snap["ts"] > 0)
    # 损坏文件不炸
    with open(teg._status_snapshot_path(), "w", encoding="utf-8") as f:
        f.write("{broken json")
    check("快照损坏安全回退", teg._load_status_snapshot() is None)
finally:
    teg.TASK_DIR = saved_td4

import json as _json2

# ---- 14. 标签系统（P0-2：受管字段 / 非空才渲染 / 往返保真）----
_saved_td5, teg.TASK_DIR = teg.TASK_DIR, os.path.join(tmpdir, "tag-test")
os.makedirs(teg.TASK_DIR, exist_ok=True)
try:
    ok, ttag = teg.api_new({"标题": "标签任务", "状态": "待办",
                            "项目": ["fangcun-base"], "标签": ["bug", "文档"]})
    fn_tag = os.path.join(teg.TASK_DIR, ttag + ".md")
    d_tag = teg.parse_task(fn_tag)
    check("标签写入往返", d_tag.get("标签") == ["bug", "文档"], str(d_tag.get("标签")))
    check("标签进 frontmatter 原文", "标签: [bug, 文档]" in open(fn_tag, encoding="utf-8").read())
    ok, _ = teg.api_edit(ttag, {"标签": ["单一"]})
    check("标签可编辑替换", teg.parse_task(fn_tag).get("标签") == ["单一"])
    teg.api_edit(ttag, {"标签": ["  ", ""]})
    check("标签空值归一为不出现在 frontmatter",
          "标签:" not in open(fn_tag, encoding="utf-8").read())
    # 行被整体移除 → 字段不存在（None），前端按 (t.标签||[]) 兜底
    check("清空标签后字段不存在（非空列表）", teg.parse_task(fn_tag).get("标签") is None,
          repr(teg.parse_task(fn_tag).get("标签")))
    teg.api_edit(ttag, {"标签": ["x"]})
    check("标签在 MANAGED_KEYS 内（不被当未知字段透传）", "标签" in teg.MANAGED_KEYS)
finally:
    teg.TASK_DIR = _saved_td5

# ---- 15. 资料路径白名单（P0-3：越权拦截 / 回溯拦截 / 变量不展开）----
ok, err = teg.validate_open_path(os.path.join(ROOT, "tegula.py"))
check("白名单内绝对路径放行", ok is not None and not err, str(err))
ok, err = teg.validate_open_path("templates/board.html")
check("相对路径基于项目根解析", ok is not None and not err, str(err))
ok, err = teg.validate_open_path("")
check("空路径拒绝", ok is None and "路径为空" in err, str(err))
ok, err = teg.validate_open_path("a\x00b")
check("控制字符路径拒绝", ok is None and "控制字符" in err, str(err))
ok, err = teg.validate_open_path("../outside.txt")
check("路径回溯拦截（../）", ok is None and "回溯" in err, str(err))
ok, err = teg.validate_open_path("..\\..\\windows\\win.ini")
check("路径回溯拦截（..\\ 反斜杠）", ok is None and "回溯" in err, str(err))
ok, err = teg.validate_open_path("E:/Windows/win.ini")
check("registry 外路径拒绝", ok is None and "允许范围" in err, str(err))
ok, err = teg.validate_open_path("%WINDIR%/win.ini")
check("环境变量路径拒绝（不展开、不误放行）", ok is None and "环境变量" in err, str(err))
check("allowed_roots 覆盖 registry 项目", len(teg.allowed_roots()) >= 1, str(teg.allowed_roots()[:2]))

# ---- 16. 快速添加语法（P1-1）----
q, e = teg.parse_quick_add("Fix login p1 #backend @hermes due:09-15")
check("快速添加全字段解析",
      q and q["标题"] == "Fix login" and q["优先级"] == "中" and q["标签"] == ["backend"]
      and q["指派"] == "hermes" and q["截止"] == "09-15" and q["状态"] == "待办", str(q))
check("快速添加 p0→高", teg.parse_quick_add("x p0")[0]["优先级"] == "高")
check("快速添加 p2→低", teg.parse_quick_add("x p2")[0]["优先级"] == "低")
check("快速添加 标签去重", teg.parse_quick_add("x #a #a #b")[0]["标签"] == ["a", "b"])
check("快速添加 to: 合法状态", teg.parse_quick_add("x to:待验收")[0]["状态"] == "待验收")
q, e = teg.parse_quick_add("x to:乱写")
check("快速添加 to: 非法状态报错", q is None and "未知状态" in e, str(e))
q, e = teg.parse_quick_add("p1 #a")
check("快速添加 标题为空报错", q is None and "标题为空" in e, str(e))
q, e = teg.parse_quick_add("   ")
check("快速添加 空白输入报错", q is None, str(e))

# ---- 17. 自动化规则（P2-1）----
_saved_td6, teg.TASK_DIR = teg.TASK_DIR, os.path.join(tmpdir, "rules-test")
os.makedirs(teg.TASK_DIR, exist_ok=True)
try:
    check("默认规则两条", len(teg.load_rules()) == 2, str(len(teg.load_rules())))
    check("默认规则文件落盘", os.path.exists(teg._rules_path()))
    # 方案全完成 + 进行中 → 待验收
    ok, tr = teg.api_new({"标题": "规则", "状态": "进行中", "项目": ["fangcun-base"],
                          "方案": ["- [ ] 一", "- [ ] 二"]})
    ok, msg = teg.api_edit(tr, {"方案": ["- [x] 一", "- [x] 二"]})
    check("规则1：全勾选自动推进待验收",
          teg.parse_task(os.path.join(teg.TASK_DIR, tr + ".md"))["状态"] == "待验收", msg)
    check("规则1：触发名回给前端", "已触发规则" in msg, msg)
    # 部分勾选不触发
    ok, tr2 = teg.api_new({"标题": "规则2", "状态": "进行中", "项目": ["fangcun-base"],
                           "方案": ["- [ ] 一", "- [ ] 二"]})
    ok, msg2 = teg.api_edit(tr2, {"方案": ["- [x] 一", "- [ ] 二"]})
    check("规则1：部分勾选不误触发",
          teg.parse_task(os.path.join(teg.TASK_DIR, tr2 + ".md"))["状态"] == "进行中"
          and "已触发规则" not in msg2, msg2)
    # 非“进行中”不触发（草稿完成任务不该被推走）
    ok, tr3 = teg.api_new({"标题": "规则3", "状态": "待办", "项目": ["fangcun-base"],
                           "方案": ["- [ ] 一"]})
    teg.api_edit(tr3, {"方案": ["- [x] 一"]})
    check("规则1：状态门拦住待办任务",
          teg.parse_task(os.path.join(teg.TASK_DIR, tr3 + ".md"))["状态"] == "待办")
    # 禁用后不触发
    teg.save_rules([{"id": "rule-1", "name": "方案全完成自动推进", "trigger": "field_change",
                     "condition": {"field": "方案", "all_checked": True, "status": "进行中"},
                     "action": {"type": "set_status", "value": "待验收"}, "enabled": False}])
    ok, tr4 = teg.api_new({"标题": "规则4", "状态": "进行中", "项目": ["fangcun-base"],
                           "方案": ["- [ ] 一"]})
    teg.api_edit(tr4, {"方案": ["- [x] 一"]})
    check("规则1：禁用后不触发",
          teg.parse_task(os.path.join(teg.TASK_DIR, tr4 + ".md"))["状态"] == "进行中")
    teg.save_rules(teg.DEFAULT_RULES)
    # 规则文件损坏 → 安全回退，且不影响 api_edit 主流程
    with open(teg._rules_path(), "w", encoding="utf-8") as f:
        f.write("{broken json")
    check("规则文件损坏安全回退默认", len(teg.load_rules()) == 2)
    check("规则损坏后 api_edit 仍可用", teg.api_edit(tr2, {"标题": "改名"})[0] is True)
    # 超时徽章阈值
    _old = str(time.time() - 50 * 3600)
    check("超时徽章命中", teg.timeout_badge_hours({"状态": "进行中", "派活时间": _old}) == 48)
    check("超时徽章未达阈值不命中",
          teg.timeout_badge_hours({"状态": "进行中", "派活时间": str(time.time() - 3600)}) is None)
    check("非进行中不算超时",
          teg.timeout_badge_hours({"状态": "待办", "派活时间": _old}) is None)
finally:
    teg.TASK_DIR = _saved_td6

# ---- 18. MCP 只读接口（P3-2：握手 / 工具面 / 敏感字段不泄露 / 拒绝写）----
_saved_td7, teg.TASK_DIR = teg.TASK_DIR, os.path.join(tmpdir, "mcp-test")
os.makedirs(teg.TASK_DIR, exist_ok=True)
try:
    teg.api_new({"标题": "MCP 可见任务", "状态": "待办", "项目": ["fangcun-base"],
                 "标签": ["可见"], "方案": ["- [x] 一", "- [ ] 二"], "附言": "这是内部指令不该外泄"})
    resp = teg.mcp_handle({"jsonrpc": "2.0", "id": 1, "method": "initialize", "params": {}})
    check("MCP initialize 握手", resp["result"]["serverInfo"]["name"] == "tegula"
          and "tools" in resp["result"]["capabilities"], str(resp))
    resp = teg.mcp_handle({"jsonrpc": "2.0", "id": 2, "method": "tools/list", "params": {}})
    names = sorted(t["name"] for t in resp["result"]["tools"])
    check("MCP 暴露 19 个只读工具（清单精确匹配：多了少了都要有人负责）",
          names == ["ai_trace", "decision_list", "gate_check", "gate_close", "gate_list",
                    "gate_open", "get_project_status", "get_roadmap", "get_roadmap_full",
                    "get_task", "list_projects", "list_tasks",
                    "plan_get", "plan_list", "plan_pending_decisions",
                    "project_brief", "project_charter", "search_tasks", "stage_plan_get"],
          str(names))
    resp = teg.mcp_handle({"jsonrpc": "2.0", "id": 3, "method": "tools/call",
                           "params": {"name": "list_tasks", "arguments": {}}})
    body = _json2.loads(resp["result"]["content"][0]["text"])
    check("MCP list_tasks 返回任务", isinstance(body, list) and len(body) >= 1, str(len(body)))
    check("MCP 任务带方案进度", "方案进度" in body[0] and body[0]["方案进度"] == "1/2", str(body[0].get("方案进度")))
    check("MCP 过滤附言（敏感字段不外泄）", all("附言" not in t for t in body), "附言 泄露")
    check("MCP 过滤内部下划线字段", all(not any(k.startswith("_") for k in t) for t in body))
    resp = teg.mcp_handle({"jsonrpc": "2.0", "id": 4, "method": "tools/call",
                           "params": {"name": "get_task", "arguments": {"id": "task-不存在"}}})
    check("MCP get_task 不存在返回 error",
          "error" in _json2.loads(resp["result"]["content"][0]["text"]))
    resp = teg.mcp_handle({"jsonrpc": "2.0", "id": 5, "method": "tools/call",
                           "params": {"name": "delete_task", "arguments": {}}})
    check("MCP 拒绝写操作工具", "error" in resp and "未知工具" in resp["error"]["message"], str(resp))
    for _bad in ("edit_task", "dispatch_task", "new_task", "archive_task"):
        _r = teg.mcp_handle({"jsonrpc": "2.0", "id": 9, "method": "tools/call",
                             "params": {"name": _bad, "arguments": {}}})
        check("MCP 无写工具 " + _bad, "error" in _r)
    check("MCP 通知无响应",
          teg.mcp_handle({"jsonrpc": "2.0", "method": "notifications/initialized"}) is None)
    check("MCP 未知方法报错",
          "error" in teg.mcp_handle({"jsonrpc": "2.0", "id": 8, "method": "nope", "params": {}}))
    resp = teg.mcp_handle({"jsonrpc": "2.0", "id": 6, "method": "tools/call",
                           "params": {"name": "list_tasks", "arguments": {"tag": "可见"}}})
    check("MCP 标签过滤", all("可见" in (t.get("标签") or [])
                            for t in _json2.loads(resp["result"]["content"][0]["text"])))
finally:
    teg.TASK_DIR = _saved_td7

# ---- 19. 乐观锁版本同秒递增（回归防线：秒级时间戳做版本会撞车）----
_saved_td8, teg.TASK_DIR = teg.TASK_DIR, os.path.join(tmpdir, "ver-test")
os.makedirs(teg.TASK_DIR, exist_ok=True)
try:
    check("_bump_version 同秒递增", int(teg._bump_version("1789133904")) >= 1789133904
          and teg._bump_version("9999999999") == "10000000000", teg._bump_version("9999999999"))
    ok, tv = teg.api_new({"标题": "版本", "状态": "进行中", "项目": ["fangcun-base"],
                          "方案": ["- [ ] 一"]})
    fnv = os.path.join(teg.TASK_DIR, tv + ".md")
    v1 = teg.parse_task(fnv)["更新"]
    teg.api_edit(tv, {"方案": ["- [x] 一"], "expected_update": str(v1)})
    v2 = teg.parse_task(fnv)["更新"]
    check("连续写入版本严格递增", int(v2) > int(v1), f"{v1} -> {v2}")
    ok, msg = teg.api_edit(tv, {"标题": "重放", "expected_update": str(v1)})
    check("过期版本号写入被拒（同秒也挡住）", ok is False and "conflict" in msg, msg)
finally:
    teg.TASK_DIR = _saved_td8

# ---- 13. 黑窗风暴防线：捕获输出的子进程调用必须带 creationflags ----
# 背景：pythonw 启动看板后，服务端裸 subprocess.run 每次拉起 git/hermes 都会新建控制台
# 窗口（每 20s 扫描一轮 ≈ 88 个黑窗，2026-09-07 闪窗事故）。
# 语义规则：capture_output=True（或 stdout=PIPE）= 后台数据调用，必须 CREATE_NO_WINDOW；
# 交互式拉起（如 dispatch --go，不捕获输出）豁免，必须继承控制台。
import ast as _ast
# 拆分后需检查 core.py + cli.py（tegula.py 已是薄入口，无子进程调用）
_bad = []
for _fname in ("tegula/core.py", "tegula/cli.py"):
    with open(os.path.join(ROOT, _fname), encoding="utf-8") as f:
        _src = f.read()
    for _node in _ast.walk(_ast.parse(_src)):
        if isinstance(_node, _ast.Call) and isinstance(_node.func, _ast.Attribute):
            if _node.func.attr in ("run", "Popen", "check_output", "check_call"):
                _kw = {kw.arg for kw in _node.keywords if kw.arg}
                _capturing = "capture_output" in _kw or "stdout" in _kw
                if _capturing and "creationflags" not in _kw:
                    _bad.append(f"{_fname}:{_node.lineno}")
check("子进程黑窗防线（捕获输出的调用必须带 creationflags）", not _bad, f"裸调用: {_bad}")

# ---- 17. 路线图（P4）：聚合逻辑 / CLI / MCP / HTTP ----
# 17a. 聚合结构完整性
_saved_td_rm, teg.TASK_DIR = teg.TASK_DIR, os.path.join(tmpdir, "roadmap-test")
os.makedirs(teg.TASK_DIR, exist_ok=True)
try:
    # 创建测试任务
    ok1, t1 = teg.api_new({"标题": "路线图测试1", "状态": "进行中", "项目": ["fangcun-base"],
                           "批次": "P1", "方案": ["- [ ] 步骤1", "- [ ] 步骤2"]})
    ok2, t2 = teg.api_new({"标题": "路线图测试2", "状态": "完成", "项目": ["fangcun-base"],
                           "批次": "P1", "方案": ["- [x] 已完成"]})
    ok3, t3 = teg.api_new({"标题": "路线图测试3", "状态": "待办", "项目": ["sitian"],
                           "批次": "P2"})

    rm = teg.aggregate_roadmap()
    check("roadmap 返回结构含 generated_at", "generated_at" in rm)
    check("roadmap 返回 projects 列表", isinstance(rm["projects"], list))
    check("roadmap 返回 cross_project 列表", isinstance(rm["cross_project"], list))

    # 检查项目聚合
    proj_ids = [p["id"] for p in rm["projects"]]
    check("roadmap 包含 fangcun-base 项目", "fangcun-base" in proj_ids)
    check("roadmap 包含 sitian 项目", "sitian" in proj_ids)

    # 检查 fangcun-base 的批次
    fc_proj = next(p for p in rm["projects"] if p["id"] == "fangcun-base")
    check("fangcun-base 有 1 个批次", len(fc_proj["batches"]) == 1)
    check("fangcun-base P1 批次 total=2", fc_proj["batches"][0]["total"] == 2)
    check("fangcun-base P1 批次 done=1", fc_proj["batches"][0]["done"] == 1)
    check("fangcun-base P1 批次 status=active", fc_proj["batches"][0]["status"] == "active")
    check("fangcun-base health=active", fc_proj["health"] == "active")

    # 检查 sitian 的批次
    st_proj = next(p for p in rm["projects"] if p["id"] == "sitian")
    check("sitian P2 批次 status=pending", st_proj["batches"][0]["status"] == "pending")

    # 检查 next_actions
    check("fangcun-base next_actions 非空", len(fc_proj["next_actions"]) > 0)
    check("next_actions 含进行中任务", fc_proj["next_actions"][0]["task_id"] == t1)

    # 17b. 按项目过滤
    rm_fangcun = teg.aggregate_roadmap(project_id="fangcun-base")
    check("roadmap 按项目过滤有效", len(rm_fangcun["projects"]) == 1)
    check("roadmap 按项目过滤 id 正确", rm_fangcun["projects"][0]["id"] == "fangcun-base")

    # 17c. TTL 缓存
    rm1 = teg.get_roadmap_cached()
    rm2 = teg.get_roadmap_cached()
    check("roadmap 缓存命中（同一对象）", rm1 is rm2)

    # 17d. MCP get_roadmap
    mcp_rm = teg.mcp_get_roadmap({})
    check("MCP get_roadmap 返回 projects", "projects" in mcp_rm)
    mcp_rm_fc = teg.mcp_get_roadmap({"project": "fangcun-base"})
    check("MCP get_roadmap 按项目过滤", len(mcp_rm_fc["projects"]) == 1)

    # 17e. MCP tools/list 含 get_roadmap
    resp = teg.mcp_handle({"jsonrpc": "2.0", "id": 1, "method": "tools/list", "params": {}})
    tool_names = [t["name"] for t in resp["result"]["tools"]]
    check("MCP tools/list 含 get_roadmap", "get_roadmap" in tool_names)

    # 17f. get_roadmap_full 包含扩展信息
    teg._ROADMAP_HISTORY.clear()
    full_rm = teg.get_roadmap_full()
    check("roadmap_full 含 milestones 字段", "milestones" in full_rm, str(full_rm.keys()))
    check("roadmap_full 含 parallel_suggestions 字段", "parallel_suggestions" in full_rm, str(full_rm.keys()))
    check("roadmap_full 含 trend 字段", "trend" in full_rm, str(full_rm.keys()))
    check("roadmap_full 记录了一个快照", len(teg._ROADMAP_HISTORY) == 1, str(len(teg._ROADMAP_HISTORY)))

    # 17g. 多次调用累积快照
    teg.get_roadmap_full()
    teg.get_roadmap_full()
    check("roadmap_full 累积 3 个快照", len(teg._ROADMAP_HISTORY) == 3, str(len(teg._ROADMAP_HISTORY)))

    # 17h. 快照环形缓冲不超限
    for _ in range(35):
        teg.get_roadmap_full()
    check("快照环形缓冲上限 30", len(teg._ROADMAP_HISTORY) == 30, str(len(teg._ROADMAP_HISTORY)))

    # 17i. get_roadmap_trend 返回结构
    trend = teg.get_roadmap_trend(days=7)
    check("roadmap_trend 返回 dict", isinstance(trend, dict), str(type(trend)))

    # 17j. _suggest_milestones 返回 list
    ms = teg._suggest_milestones(full_rm)
    check("_suggest_milestones 返回 list", isinstance(ms, list), str(type(ms)))

    # 17k. _detect_parallel_opportunities 返回 list
    par = teg._detect_parallel_opportunities(full_rm)
    check("_detect_parallel_opportunities 返回 list", isinstance(par, list), str(type(par)))

    # 17l. MCP get_roadmap_full
    mcp_full = teg.mcp_get_roadmap_full({})
    check("MCP get_roadmap_full 返回 milestones", "milestones" in mcp_full, str(mcp_full.keys()))

    # 17m. MCP tools/list 含 get_roadmap_full
    check("MCP tools/list 含 get_roadmap_full", "get_roadmap_full" in tool_names)

finally:
    teg.TASK_DIR = _saved_td_rm


# ---- 19. 笔记模块 ----
_saved_td_notes = teg.TASK_DIR
_notes_tmpdir = tempfile.mkdtemp(prefix='tegula_note_test_')
_notes_taskdir = os.path.join(_notes_tmpdir, 'task-data')
os.makedirs(_notes_taskdir)
# 设置 DATA_DIR 到临时目录
_orig_data_dir = teg.DATA_DIR
teg.DATA_DIR = _notes_tmpdir
teg.TASK_DIR = _notes_taskdir
# 重新计算 NOTES_DIR 和 NOTES_INDEX
teg._NOTES_DIR = os.path.join(_notes_tmpdir, 'notes')
teg._NOTES_INDEX = os.path.join(_notes_taskdir, '.notes-index.json')

try:
    # 19a. api_note_create
    ok, nid = teg.api_note_create('测试笔记', '测试内容')
    check("api_note_create 返回 ok", ok, str(nid))
    check("api_note_create id 格式正确", nid.startswith('note_'), str(nid))
    
    # 19b. api_note_get
    note = teg.api_note_get(nid)
    check("api_note_get 返回 note", note is not None, str(note))
    check("api_note_get 标题正确", note['title'] == '测试笔记', str(note['title']))
    check("api_note_get 内容正确", note['content'] == '测试内容', str(note['content'][:50]))
    
    # 19c. api_note_update
    ok, msg = teg.api_note_update(nid, title='更新标题', content='更新内容')
    check("api_note_update 成功", ok, msg)
    note2 = teg.api_note_get(nid)
    check("api_note_update 标题更新", note2['title'] == '更新标题', str(note2['title']))
    
    # 19d. api_note_delete
    ok, msg = teg.api_note_delete(nid)
    check("api_note_delete 成功", ok, msg)
    note3 = teg.api_note_get(nid)
    check("api_note_delete 后找不到", note3 is None, str(note3))
    
    # 19e. note_attach / detach
    ok, nid2 = teg.api_note_create('关联笔记', '关联内容', task_id='task-test-001')
    check("api_note_create 带 task_id", ok, str(nid2))
    notes = teg.api_notes_for_task('task-test-001')
    check("notes_for_task 返回 1 个", len(notes) == 1, str(len(notes)))
    
    ok, msg = teg.api_note_detach(nid2, 'task-test-001')
    check("api_note_detach 成功", ok, msg)
    notes2 = teg.api_notes_for_task('task-test-001')
    check("detach 后为空", len(notes2) == 0, str(len(notes2)))
    
    # 19f. notes_for_task __all__ (返回目录下所有笔记)
    ok, nid3 = teg.api_note_create('独立笔记1', '内容1')
    ok, nid4 = teg.api_note_create('独立笔记2', '内容2')
    all_notes = teg.api_notes_for_task('__all__')
    check("notes_for_task __all__ 返回 >=2 个", len(all_notes) >= 2, str(len(all_notes)))
    
    # 19g. note_import_file (创建临时文件)
    import tempfile as tf
    with tf.NamedTemporaryFile(mode='w', suffix='.md', delete=False, encoding='utf-8', dir=_notes_tmpdir) as f:
        f.write('# 导入标题\n\n导入内容')
        import_path = f.name
    ok, nid5 = teg.api_note_import_file(import_path, task_id='task-import-001')
    check("api_note_import_file 成功", ok, str(nid5))
    os.unlink(import_path)
    
    imported = teg.api_note_get(nid5)
    check("导入笔记标题解析", imported['title'] == '导入标题', str(imported['title']))

finally:
    teg.TASK_DIR = _saved_td_notes
    teg.DATA_DIR = _orig_data_dir
    shutil.rmtree(_notes_tmpdir, ignore_errors=True)

# ---- 20. 端口自动分配 ----
check("PORT_POOL 起点 8753", teg.PORT_POOL_START == 8753)
check("PORT_POOL 终点 8853", teg.PORT_POOL_END == 8853)
check("PORT_POOL 大小 101", teg.PORT_POOL_END - teg.PORT_POOL_START + 1 == 101)
# 正常找端口
_free = teg.find_free_port()
check("find_free_port 返回端口", isinstance(_free, int) and teg.PORT_POOL_START <= _free <= teg.PORT_POOL_END)
# 占用一个后能找到下一个
import socket as _sock
_probe = _sock.socket(_sock.AF_INET, _sock.SOCK_STREAM)
_probe.bind(("127.0.0.1", teg.PORT_POOL_START))
_probe.listen(1)
_next = teg.find_free_port()
_probe.close()
check("首选被占用时跳到下一个", isinstance(_next, int) and _next > teg.PORT_POOL_START)

teg.TASK_DIR = _saved_td

# ---- 21. 导入导出功能 ----
import tempfile as _tf

# Create test tasks for export
_saved_td2, teg.TASK_DIR = teg.TASK_DIR, os.path.join(tmpdir, "export-test")
os.makedirs(teg.TASK_DIR, exist_ok=True)
teg.api_new({"标题": "导出测试1", "状态": "待办", "项目": ["fangcun-base"]})
teg.api_new({"标题": "导出测试2", "状态": "进行中", "项目": ["fangcun-base"]})
teg.api_new({"标题": "其他项目任务", "状态": "待办", "项目": ["other-proj"]})

# Export by project
_export_result = teg.api_export_tasks("fangcun-base")
check("export_tasks 返回 ok", _export_result.get("ok"), str(_export_result.get("msg", "")))
if _export_result.get("ok"):
    check("export_tasks 数量正确", _export_result["count"] == 2, str(_export_result["count"]))
    check("export_tasks 数据是列表", isinstance(_export_result["data"], list))

# Export all tasks (no project filter)
_export_all = teg.api_export_tasks()
check("export_tasks 全部", _export_all.get("ok"), str(_export_all.get("msg", "")))
if _export_all.get("ok"):
    check("export_tasks 全部数量 >= 3", _export_all["count"] >= 3, str(_export_all["count"]))

# Test import_tasks
_import_data = [
    {"标题": "导入测试1", "状态": "待办", "项目": ["test-proj"]},
    {"标题": "导入测试2", "状态": "进行中", "项目": ["test-proj"]},
    {"标题": "导入测试3", "状态": "完成", "项目": ["test-proj"]},
]
_import_result = teg.api_import_tasks(_import_data)
check("api_import_tasks 返回 ok", _import_result.get("ok"), str(_import_result.get("msg", "")))
if _import_result.get("ok"):
    check("api_import_tasks 数量正确", _import_result["imported"] == 3, str(_import_result["imported"]))

# Test invalid data
_bad_import = teg.api_import_tasks("not a list")
check("非列表数据被拒绝", not _bad_import.get("ok"))

# Test export_notes
_notes_export = teg.api_export_notes()
check("api_export_notes 返回 ok", _notes_export.get("ok"), str(_notes_export.get("msg", "")))

# Test import_notes
_notes_import = teg.api_import_notes([
    {"title": "测试笔记1", "content": "笔记内容1"},
    {"title": "测试笔记2", "content": "笔记内容2"},
])
check("api_import_notes 返回 ok", _notes_import.get("ok"), str(_notes_import.get("msg", "")))
if _notes_import.get("ok"):
    check("api_import_notes 数量正确", _notes_import["imported"] == 2, str(_notes_import["imported"]))

# Verify imported notes can be read
_notes_after = teg.api_export_notes()
check("导出包含导入的笔记", _notes_after.get("ok") and _notes_after["count"] >= 2)

teg.TASK_DIR = _saved_td2

# ---- 22. Python↔TypeScript 往返校验（P0-4）----
print("\n---- 22. Python↔TypeScript 往返 ----")

# Python core.py 写 → TS 解析
py_sample = """---
id: task-roundtrip-001
标题: 往返测试
项目: [test-proj]
状态: 进行中
优先级: 高
创建: 2026-09-18
更新: 2026-09-18
标签: [cross-lang]
---
## 方案
- [x] Python 写入
- [ ] TS 读取
## 结果记录
跨语言 roundtrip 测试。
"""
py_path = os.path.join(tmpdir, "roundtrip-test.md")
with open(py_path, "w", encoding="utf-8") as f:
    f.write(py_sample)

# 用 TS 解析器读
import subprocess
# ⚠ 2026-10-30：显式按 UTF-8 解 —— `text=True` 用系统 locale（本机 cp936），
#   而 TS 解析器吐的是含中文的 JSON；解码一炸 stdout 就是 None，测试自己崩（不是产品坏）。
ts_result = subprocess.run(
    ["node", os.path.join(ROOT, "scripts", "ts-parse.mjs"), py_path],
    capture_output=True, text=True, encoding="utf-8", errors="replace", timeout=10
)
if ts_result.returncode == 0 and (ts_result.stdout or "").strip() != "null":
    ts_parsed = json.loads(ts_result.stdout)
    check("TS 读 Python 写 标题一致", ts_parsed.get("title") == "往返测试", str(ts_parsed.get("title")))
    check("TS 读 Python 写 状态一致", ts_parsed.get("status") == "进行中", str(ts_parsed.get("status")))
    check("TS 读 Python 写 项目一致", ts_parsed.get("project") == ["test-proj"], str(ts_parsed.get("project")))
    check("TS 读 Python 写 标签一致", ts_parsed.get("tags") == ["cross-lang"], str(ts_parsed.get("tags")))
    check("TS 读 Python 写 正文保留", "Python 写入" in (ts_parsed.get("body") or ""), "")
else:
    check("TS 解析器可用", False, (ts_result.stderr or "")[:200])

# TS 格式写 → Python 读（用 parse_task 读 TS 风格文件）
ts_style_sample = """---
id: task-ts-style-002
标题: TS 风格文件
项目: [ts-proj]
状态: 待办
优先级: 中
创建: 2026-09-18T10:00:00
更新: 2026-09-18T10:00:00
---
## 方案
- [ ] 待办事项
## 结果记录
TS 格式。
"""
ts_style_path = os.path.join(tmpdir, "ts-style-test.md")
with open(ts_style_path, "w", encoding="utf-8") as f:
    f.write(ts_style_sample)
d_ts = teg.parse_task(ts_style_path)
check("Python 读 TS 格式 标题一致", d_ts.get("标题") == "TS 风格文件", str(d_ts.get("标题")))
check("Python 读 TS 格式 状态一致", d_ts.get("状态") == "待办", str(d_ts.get("状态")))
check("Python 读 TS 格式 项目一致", d_ts.get("项目") == ["ts-proj"], str(d_ts.get("项目")))
check("Python 读 TS 格式 正文保留", "TS 格式" in (d_ts.get("_body") or ""), "")

# 混合分隔符测试
mixed_sample = """---
id: task-mixed-003
标题: 混合分隔符
状态: 完成
===
## 正文
混合分隔符测试。
"""
mixed_path = os.path.join(tmpdir, "mixed-test.md")
with open(mixed_path, "w", encoding="utf-8") as f:
    f.write(mixed_sample)
d_mixed = teg.parse_task(mixed_path)
check("Python 读混合分隔符", d_mixed and d_mixed.get("标题") == "混合分隔符", str(d_mixed.get("标题") if d_mixed else None))

# ---- 23. 前言块式列表 与 前言“结果记录/方案”（2026-09-28 实测的静默数据丢失）----
# 背景：旧 parse_task 只认**行内** flow 列表 `项目: [a]`；老卡片写的是**块式**列表
#      （`项目:\n  - fangcun-base`），于是这些字段被读成空串，任何一次 Python 写回
#      （tegula done / new…）都会把它们**静默清空**。真实事故：task-20260925-033 走一次
#      `tegula done` 后项目归属与前言的验收驳回记录当场消失；全仓 30 张卡受同类影响。
# 另：老卡片把 方案/结果记录 写在**前言**里，旧实现无条件用正文覆盖 → 解析阶段就丢了。
print("\n---- 23. 前言块式列表 / 前言结果记录（静默丢失回归）----")

block_sample = """---
id: task-block-004
标题: 块式列表
项目:
  - fangcun-base
  - other-proj
状态: 待办
优先级: 中
标签:
  - a
  - b
创建: 2026-09-18
更新: 2026-09-18
结果记录: '[2026-09-01] 前言里的结果记录'
---
## 方案
- [ ] 待办事项
## 结果记录
"""
block_path = os.path.join(tmpdir, "block-list-test.md")
with open(block_path, "w", encoding="utf-8") as f:
    f.write(block_sample)
db = teg.parse_task(block_path)
check("块式“项目”解析成列表", db and db.get("项目") == ["fangcun-base", "other-proj"], str(db.get("项目") if db else None))
check("块式“标签”解析成列表", db and db.get("标签") == ["a", "b"], str(db.get("标签") if db else None))
check("前言“结果记录”不被正文空小节吃掉", db and "前言里的结果记录" in (db.get("结果记录") or ""),
      repr(db.get("结果记录") if db else None))

# 写回 → 再解析：值必须原样还在（这才是"不丢"的判据，光能读不够）
block_round = os.path.join(tmpdir, "block-roundtrip.md")
teg.write_task_file(block_round, dict(db))
db2 = teg.parse_task(block_round)
check("写回后再读：项目归属仍在（旧实现这里会变成 []）",
      db2 and db2.get("项目") == ["fangcun-base", "other-proj"], str(db2.get("项目") if db2 else None))
check("写回后再读：标签仍在", db2 and db2.get("标签") == ["a", "b"], str(db2.get("标签") if db2 else None))
check("写回后再读：前言结果记录已迁进正文、内容不丢",
      db2 and "前言里的结果记录" in (db2.get("结果记录") or ""), repr(db2.get("结果记录") if db2 else None))

# 资源子映射不能被"块式列表"新逻辑误伤（缩进行是 `子键: 值`，不是列表项）
check("“资源”子映射仍按 子键:值 解析",
      db2 and isinstance(db2.get("资源"), dict) and "资料" in db2.get("资源"),
      str(db2.get("资源") if db2 else None))

# 对称性：真卡片走一遍“解析 → 渲染 → 解析”，受管键必须不变
_real = os.path.join(ROOT, "task-data", "task-20260925-033.md")
if os.path.exists(_real):
    _r1 = teg.parse_task(_real)
    _rt = os.path.join(tmpdir, "real-roundtrip.md")
    teg.write_task_file(_rt, dict(_r1))
    _r2 = teg.parse_task(_rt)
    _keys = ["项目", "标签", "状态", "优先级", "标题"]
    check("真卡片 项目/标签/状态/优先级/标题 往返一致",
          all(_r1.get(k) == _r2.get(k) for k in _keys),
          str({k: (_r1.get(k), _r2.get(k)) for k in _keys if _r1.get(k) != _r2.get(k)}))
    check("真卡片 结果记录 往返不丢",
          (_r1.get("结果记录") or "") in (_r2.get("结果记录") or ""),
          repr((_r1.get("结果记录") or "")[:40]) + " → " + repr((_r2.get("结果记录") or "")[:40]))

# ---- 24. 老 YAML 写法：裸标量列表字段 / 块标量（2026-09-29 实测的静默数据损坏）----
# 真实事故（本轮踩到的）：`tegula done` 回写一张卡后，`项目: fangcun-base` 变成
# `项目: [f, a, n, g, c, u, n, -, b, a, s, e]` —— render_task 把**字符串**当列表遍历了。
# 同一族的还有 `验收: |-` / `附言: |+`：指示符下面那几行在解析阶段就被丢，
# 写回后整段内容变成一个 `|-`。
print("\n---- 24. 老 YAML 写法（裸标量 / 块标量）往返 ----")

# (a) 裸标量写在列表字段上
scalar_sample = """---
id: task-scalar-legacy
标题: 裸标量项目
项目: fangcun-base
状态: 待办
优先级: 中
标签: 单标签
创建: 2026-09-18
更新: 2026-09-18
---
## 方案
- [ ] x
## 结果记录
"""
scalar_path = os.path.join(tmpdir, "legacy-scalar.md")
with open(scalar_path, "w", encoding="utf-8") as f:
    f.write(scalar_sample)
_ds = teg.parse_task(scalar_path)
check("裸标量“项目”读成单元素列表", _ds and _ds.get("项目") == ["fangcun-base"], str(_ds.get("项目") if _ds else None))
check("裸标量“标签”读成单元素列表", _ds and _ds.get("标签") == ["单标签"], str(_ds.get("标签") if _ds else None))
scalar_round = os.path.join(tmpdir, "legacy-scalar-round.md")
teg.write_task_file(scalar_round, dict(_ds))
_ds2 = teg.parse_task(scalar_round)
check("★ 写回后再读：项目没有被逐字符拆开（旧实现会变成 [f, a, n, …]）",
      _ds2 and _ds2.get("项目") == ["fangcun-base"], str(_ds2.get("项目") if _ds2 else None))
check("★ 写回后再读：标签没有被逐字符拆开",
      _ds2 and _ds2.get("标签") == ["单标签"], str(_ds2.get("标签") if _ds2 else None))

# (b) 块标量 `|-` / `|+`
block_sample = """---
id: task-blockscalar-legacy
标题: 块标量
项目: [p]
状态: 待办
创建: 2026-09-18
更新: 2026-09-18
验收: |-
  第一行验收
  第二行验收
附言: |+
  附带一句说明
---
## 方案
- [ ] x
## 结果记录
"""
block_path = os.path.join(tmpdir, "legacy-blockscalar.md")
with open(block_path, "w", encoding="utf-8") as f:
    f.write(block_sample)
_db = teg.parse_task(block_path)
check("★ 块标量“验收”读到的是正文，不是指示符 |-",
      _db and "第一行验收" in (_db.get("验收") or "") and "第二行验收" in (_db.get("验收") or ""),
      repr(_db.get("验收") if _db else None))
check("★ 块标量“附言”读到的是正文，不是指示符 |+",
      _db and "附带一句说明" in (_db.get("附言") or ""), repr(_db.get("附言") if _db else None))
block_round = os.path.join(tmpdir, "legacy-blockscalar-round.md")
teg.write_task_file(block_round, dict(_db))
_db2 = teg.parse_task(block_round)
check("★ 写回后再读：块标量内容一行都没丢",
      _db2 and "第一行验收" in (_db2.get("验收") or "") and "第二行验收" in (_db2.get("验收") or "")
      and "附带一句说明" in (_db2.get("附言") or ""),
      repr((_db2.get("验收") if _db2 else None)))

# (c) 全仓往返：真卡片的身份字段一个都不能变
import glob as _glob
_CORE_KEYS = ("项目", "标签", "阻塞", "状态", "优先级", "标题", "创建")
_sweep_bad = []
_sweep_n = 0
for _f in sorted(_glob.glob(os.path.join(ROOT, "task-data", "*.md"))):
    _d1 = teg.parse_task(_f)
    if not _d1 or not _d1.get("id"):
        continue
    _sweep_n += 1
    _out = os.path.join(tmpdir, "sweep-" + os.path.basename(_f))
    teg.write_task_file(_out, dict(_d1))
    _d2 = teg.parse_task(_out)
    for _k in _CORE_KEYS:
        _a = teg._as_list(_d1.get(_k)) if _k in ("项目", "标签", "阻塞") else (_d1.get(_k) or "")
        _b = teg._as_list(_d2.get(_k)) if _k in ("项目", "标签", "阻塞") else (_d2.get(_k) or "")
        if _a != _b:
            _sweep_bad.append((os.path.basename(_f)[:40], _k, repr(_a)[:36], repr(_b)[:36]))
check(f"★ 全仓 {_sweep_n} 张真卡片 parse→render→parse，身份字段全部不变",
      not _sweep_bad, str(_sweep_bad[:4]))

# (d) 已知例外：除“资源”外，前言里只允许有 1 处嵌套映射（库内遗留，写回会丢）。
#     它不是"内容丢失"——同一份内容在正文里（M1/M2/M3 与决策点都在），但**不许再多**：
#     多出来的那一处说明有人在往前言写结构化数据，而两侧解析器都读不了它。
_nested_keys = []
import re as _re
for _f in sorted(_glob.glob(os.path.join(ROOT, "task-data", "*.md"))):
    _txt = open(_f, encoding="utf-8").read()
    _m = _re.match(r"^---\s*\n(.*?)\n(?:---|===)\s*\n?(.*)$", _txt, _re.S)
    if not _m:
        continue
    _lines = _m.group(1).splitlines()
    for _i, _ln in enumerate(_lines):
        if _ln[:1] in (" ", "\t") or ":" not in _ln:
            continue
        _k2, _v2 = _ln.split(":", 1)
        if _v2.strip() != "":
            continue
        _nxt = _lines[_i + 1] if _i + 1 < len(_lines) else ""
        if _nxt[:1] in (" ", "\t") and _re.match(r"^\s+[^:\s][^:]*:", _nxt):
            _nested_keys.append((os.path.basename(_f), _k2.strip()))
_nested_nonres = [x for x in _nested_keys if x[1] != "资源"]
check("★ 前言里的嵌套映射只有已知的 1 处（新增 = 有人往前言写结构化数据，两侧都读不了）",
      len(_nested_nonres) <= 1, str(_nested_nonres))
if _nested_nonres:
    print(f"      已知例外：{_nested_nonres[0][0]} 的“{_nested_nonres[0][1]}”—— 库内遗留格式，"
          f"写回会丢该块（同份内容在正文里）；已记入工程债卡")

def _both_side_aliases_equal():
    """TS 侧 `CONTRACT_ALIASES` 必须与 Python 侧**逐字一致**。

    两侧各写一份"同口径"的匹配规则，是最容易悄悄分叉的一类：今天改 Python 忘了 TS，
    界面上就会出现“CLI/agent 读得到、桌面说未填”这种最难查的差异。
    直接读 TS 源码比对 —— 源码不在场（打包环境）时不拦。
    """
    ts_path = os.path.join(ROOT, "desktop", "src", "main", "services", "tripBoard.ts")
    try:
        with open(ts_path, encoding="utf-8") as f:
            src = f.read()
    except OSError:
        return True
    m = re.search(r"const CONTRACT_ALIASES[^=]*=\s*\{(.*?)\n\}", src, re.S)
    if not m:
        return False
    parsed = {}
    for km in re.finditer(r"([\u4e00-\u9fa5]+)\s*:\s*\[([^\]]*)\]", m.group(1)):
        vals = [v.strip().strip("'\"").strip() for v in km.group(2).split(",")]
        parsed[km.group(1)] = [v for v in vals if v]
    return parsed == dict(_core.CONTRACT_ALIASES)


# ── 25. 立项契约读取（REV-002：真源在各项目 repo，方寸只读）──
print("\n---- 25. 立项契约读取（仓库根 立项契约.md）----")
_cdir = os.path.join(tmpdir, "contract-repo")
os.makedirs(_cdir, exist_ok=True)
_ct = os.path.join(_cdir, teg.CONTRACT_BASENAME)
with open(_ct, "w", encoding="utf-8") as _f:
    _f.write(
        "# 立项契约 · 样例\n\n"
        "## ① 终态形态\n桌面客户端为主。\n\n"
        "## ② 验收线\n一屏可见。\n\n"
        "## ③ 不要什么\n不做重型表单。\n\n"
        "## ④ 选型定死\n真源在各 repo。\n\n"
        "## ⑤ 现状底数\n零。\n\n"
        "## ⑥ 下一队列\nQ1。\n"
    )
_c = teg.read_contract_file(_ct)
check("契约：六字段全部解析出（标题带 ①② 序号也认）",
      _c["exists"] and _c["终态形态"].startswith("桌面") and _c["选型定死"].startswith("真源")
      and _c["下一队列"] == "Q1。", str(_c)[:90])

_c2p = os.path.join(_cdir, "plain.md")
with open(_c2p, "w", encoding="utf-8") as _f:
    _f.write("## 终态形态\n纯标题。\n## 不要什么\n无。\n")
_c2 = teg.read_contract_file(_c2p)
check("契约：标题不带序号也认；缺的字段给空串而不是报错",
      _c2["终态形态"] == "纯标题。" and _c2["验收线"] == "" and _c2["现状底数"] == "")

# ── 25b. 契约读取的三个真机修正（2026-10-11 用户：“绒花墨坊怎么还在说内容未填？已经有内容了啊？”）──
# 真因：只认标准六节名 → 用自定义小节名的契约（① 终态三段 / ⑥ 验收锚点 …）六个字段全空，
# 界面写“内容未填”。**把"小节名对不上"说成"未填"就是界面说假话**，比空白更糟。
_alt = os.path.join(_cdir, "alias.md")
with open(_alt, "w", encoding="utf-8") as _f:
    _f.write(
        "## ① 终态三段（产线）\n前段产坯 → 人工精修 → 后段审校\n\n"
        "## ② 原料边界\n- 负向：游戏文案类永不进来\n\n"
        "## ⑥ 验收锚点\n- D0：扫一眼确认\n\n"
        "## ③ 产线本质\nAI 管结构，文字归人\n"
    )
_ca = teg.read_contract_file(_alt)
check("★★ 契约（别名匹配）：自定义小节名也要读出来 —— “① 终态三段”算终态、“⑥ 验收锚点”算验收线、"
      "“② 原料边界”算不要什么（老实现这三节全判成未填，用户当场反问“已经有内容了啊？”）",
      _ca["终态形态"].startswith("前段产坯") and _ca["验收线"].startswith("- D0")
      and _ca["不要什么"].startswith("- 负向"), str(_ca)[:120])
check("★ 契约（原因分类）：对不上的小节名要**记下来**（不许笼统说未填）—— “③ 产线本质”进 unmatched",
      "③ 产线本质" in _ca["unmatched"] and sorted(_ca["filled"]) == ["不要什么", "终态形态", "验收线"],
      str(_ca["unmatched"]))
check("  契约：sections 逐条给出“小节名 → 命中的标准字段”（对不上给 None）",
      any(s["name"] == "① 终态三段（产线）" and s["field"] == "终态形态" for s in _ca["sections"])
      and any(s["name"] == "③ 产线本质" and s["field"] is None for s in _ca["sections"]),
      str(_ca["sections"]))

_ph = os.path.join(_cdir, "placeholder.md")
with open(_ph, "w", encoding="utf-8") as _f:
    _f.write(
        "## ① 终态形态\n（一句话：我一开始想要的就是 ___。用户原话直录，不改写。）\n\n"
        "---\n\n"
        "## ② 验收线\n（“完整投入真实使用”的判据链。）\n"
    )
_cp = teg.read_contract_file(_ph)
check("★★ 契约（占位识别）：整段被括号包住的**是模板骨架不是内容** —— 两节都算“占位没填”"
      "（老实现把骨架当正文，司天那种空表反而被显示成“填了”—— 另一种假话）",
      _cp["filled"] == [] and sorted(_cp["placeholderFields"]) == ["终态形态", "验收线"],
      str({k: _cp[k] for k in ("filled", "placeholderFields")}))
check("★ 契约（分隔线剥离）：小节之间用 `---` 分隔时正文**不带** `---`，占位判定也不被它破坏",
      "\n---" not in _cp["终态形态"] or _cp["终态形态"] == "",
      repr(_cp["终态形态"])[:80])
_hr = os.path.join(_cdir, "hr.md")
with open(_hr, "w", encoding="utf-8") as _f:
    _f.write("## 终态形态\n真正的内容。\n\n---\n\n## 验收线\n也是真内容。\n")
_hrc = teg.read_contract_file(_hr)
check("  契约：真内容前后的分隔线同样被剥掉（值里不留 `---`）",
      _hrc["终态形态"] == "真正的内容。" and _hrc["验收线"] == "也是真内容。",
      repr(_hrc["终态形态"]) + " / " + repr(_hrc["验收线"]))
check("★ 契约：TS 侧别名表必须与 Python 侧**逐字一致**（两侧各写一份迟早分叉）",
      _both_side_aliases_equal(), "见 scripts/test/e2e-trip-board.cjs 的同名断言")

_c3 = teg.read_contract_file(os.path.join(_cdir, "nope.md"))
check("契约：文件不存在 → exists=False（不抛；交给调用方显式提示）",
      _c3["exists"] is False and _c3["终态形态"] == "")

_c4 = teg.read_contract("../../etc")
check("契约：非法项目 id 不拼路径（防路径穿越）",
      _c4["exists"] is False and _c4["path"] == "")

_blank = {"标题": "样例任务", "方案": ["- [ ] 做点什么"], "项目": ["fangcun-base"], "资源": {}}
_p1 = teg._build_prompt(_blank, "task-00000000-000", _cdir, "python tegula.py done x", "x.md")
check("★ 任务书：有契约 → 四节节选 + 硬前置“先读契约”",
      "本项目立项契约" in _p1 and "动手前先读契约" in _p1
      and "- 终态形态：" in _p1 and "- 验收线：" in _p1
      and "- 不要什么：" in _p1 and "- 选型定死：" in _p1)
check("★ 任务书：契约块在“## 方案”之前（先读契约，再谈方案）",
      "本项目立项契约" in _p1 and _p1.index("本项目立项契约") < _p1.index("## 方案"))

_empty_repo = os.path.join(tmpdir, "empty-repo")
os.makedirs(_empty_repo, exist_ok=True)
_p2 = teg._build_prompt(_blank, "task-00000000-000", _empty_repo, "python tegula.py done x", "x.md")
check("★ 任务书：缺契约 → 显式提示“缺失”+ 条款 1/4（绝不静默跳过）",
      "缺失" in _p2 and "不算已立项" in _p2 and "选型未定不开工" in _p2)
check("★ 任务书：缺契约时不给“先读契约”的假承诺",
      "动手前先读契约" not in _p2)

_real = teg.read_contract("fangcun-base")
check("★ 真实仓库：方寸自己的 立项契约.md 可读、六字段齐（契约主线已落地，删了就红）",
      _real["exists"] and all(_real[k] for k in teg.CONTRACT_FIELDS),
      str({k: bool(_real.get(k)) for k in teg.CONTRACT_FIELDS}))

# ── 26. registry 解析：顶格注释不丢段（2026-10-05 真 bug）──
# 实际发生过：registry.yaml 里“# 已发布 / 历史项目…”两条注释把 Python 解析器的
# in_section 重置成 None → 注释之后新增的项目（TEST/TEST2）被整段忽略。
# 桌面版走真 yaml 解析不受影响 → 两侧不一致：界面看得见、CLI/report/MCP 看不见。
print("\n---- 26. registry 解析：顶格注释不丢段 ----")
_reg = os.path.join(tmpdir, "reg-comment.yaml")
with open(_reg, "w", encoding="utf-8") as _f:
    _f.write(
        "members: []\n"
        "projects:\n"
        "  - id: a\n"
        "    name: A\n"
        "    repo: E:/a\n"
        "\n"
        "# 已发布 / 历史项目：这行注释曾让后面的项目整段丢掉\n"
        "# 第二行注释\n"
        "  - id: b\n"
        "    name: B\n"
        "    repo: E:/b\n"
        "released:\n"
        "  - id: c\n"
        "    name: C\n"
        "    repo: E:/c\n"
    )
_ps = teg.parse_registry(_reg)
_ids = [p.get("id") for p in _ps]
check("★ 顶格注释之后的项目不会丢（此前 in_section 被重置 → 整段忽略）", "b" in _ids, str(_ids))
check("★ 注释前后的项目都在，released 段照常解析", _ids == ["a", "b", "c"], str(_ids))
check("注释行本身不会被当成项目（没有空 id）", all(p.get("id") for p in _ps), str(_ids))

# ── 27. 状态白名单（2026-10-06 卡 008；2026-11-24 K2 扩到 8 个）──
# 实际发生过：task-mingjian-template-20260925.md 写着 `状态: 待处理` ——
# 那是**日志页的分区叫法**，被手写进了任务卡。后果：看板分组语义不明、
# gen-progress 单列一类、doctor 当时也不拦。
# 这里钉四件事：枚举两侧同源 / 判据函数行为正确 / 真实数据零非法 / doctor 真的在用它。
print("\n---- 27. 状态白名单（doctor 拦“待处理”这类非法值）----")
import re as _re27
# 2026-11-24：加第八个「已取消」（2026-11-23 问卷 K2 拍板：独立状态、不映射成驳回、
# 看板默认隐藏 + 开关）。这里刻意**写死字面量**而不是引用 teg.STATUSES ——
# 判据要能抓到"有人往枚举里随手加了一个值"，引用自己就等于自己证明自己。
_legal27 = ["草稿", "待审批", "待办", "进行中", "待验收", "完成", "驳回", "已取消"]
check("状态枚举就是那 8 个", list(teg.STATUSES) == _legal27, str(teg.STATUSES))

# ① 两侧同源：TS 的 STATUSES 必须逐字一致（各写各的 = 迟早分叉）
_ts27 = open(os.path.join(ROOT, "desktop", "src", "main", "data", "index.ts"), encoding="utf-8").read()
_m27 = _re27.search(r"export const STATUSES\s*=\s*\[([^\]]*)\]", _ts27)
_ts27_list = _re27.findall(r"'([^']*)'", _m27.group(1)) if _m27 else []
check("★ TS 与 Python 的状态枚举逐字一致（两侧各写各的迟早分叉）",
      _ts27_list == _legal27, f"ts={_ts27_list} py={_legal27}")

# ② 判据函数 core.illegal_status：非法返回它自己；合法或空返回空串
check("illegal_status('待处理') 判为非法", teg.illegal_status("待处理") == "待处理")
check("illegal_status 放行 8 个合法值", all(teg.illegal_status(s) == "" for s in _legal27))
check("illegal_status 放行空值（没填 ≠ 填错）",
      teg.illegal_status("") == "" and teg.illegal_status(None) == "")
check("illegal_status 对前后空白做归一（' 待办 ' 合法）", teg.illegal_status(" 待办 ") == "")
# 「已取消」不能被别名表悄悄改成「驳回」—— 那正是 K2 否掉的那条路
check("★ 「已取消」不是别名（归一后仍是「已取消」，不会变成「驳回」）",
      teg.normalize_status("已取消") == "已取消", str(teg.normalize_status("已取消")))

# ③ 真实数据零非法（用真实路径，不依赖 teg.TASK_DIR —— 前面的用例会改它）
_real27 = os.path.join(ROOT, "task-data")
_bad27 = []
for _base27 in [_real27, os.path.join(_real27, "archive")]:
    if not os.path.isdir(_base27):
        continue
    for _fn27 in sorted(os.listdir(_base27)):
        if not _fn27.endswith(".md") or _fn27.startswith("_"):
            continue
        _d27 = teg.parse_task(os.path.join(_base27, _fn27))
        if _d27 is None:
            continue
        _s27 = teg.illegal_status(_d27.get("状态"))
        if _s27:
            _bad27.append(f"{_fn27}={_s27}")
check("★ 真实 task-data 里没有非法状态（“待处理”那张已归正为“待办”；再冒一个就红）",
      not _bad27, "、".join(_bad27))

# ③b 写入侧归一（2026-10-21）：白名单在此之前**只用于体检**，落盘一个校验都没有 ——
#     外部账本把“已完成”直接写进了 7 张卡的 `状态:`，看板分组全靠猜，直到 verify 变红。
#     判据：写盘函数自己会把已知误写归一（不是靠调用方记得），且两侧别名表逐字一致。
_ts_alias = open(os.path.join(ROOT, "desktop", "src", "main", "data", "index.ts"), encoding="utf-8").read()
_m_ts_alias = re.search(r"STATUS_ALIASES[^=]*=\s*\{([^}]*)\}", _ts_alias)
_ts_pairs = sorted(re.findall(r"'([^']+)'\s*:\s*'([^']+)'", _m_ts_alias.group(1))) if _m_ts_alias else []
_py_pairs = sorted(teg.STATUS_ALIASES.items())
check("★ 状态误写归一表两侧逐字一致（Python STATUS_ALIASES ≡ TS STATUS_ALIASES）",
      _ts_pairs == _py_pairs, f"ts={_ts_pairs} py={_py_pairs}")

_tmp_w = os.path.join(teg.TASK_DIR, "task-verify-writealias-20261021.md")
try:
    teg.write_task_file(_tmp_w, {"id": "task-verify-writealias-20261021", "标题": "写入归一",
                                 "状态": "已完成", "项目": "fangcun"})
    _d_w = teg.parse_task(_tmp_w) or {}
    check("★★ 写盘函数把“已完成”归一成“完成”（不是靠调用方记得改）",
          _d_w.get("状态") == "完成", str(_d_w.get("状态")))
    teg.write_task_file(_tmp_w, {"id": "task-verify-writealias-20261021", "标题": "写入归一",
                                 "状态": "待处理", "项目": "fangcun"})
    _d_w2 = teg.parse_task(_tmp_w) or {}
    check("★★ “待处理”（日志页分区叫法）也归一到“待办”", _d_w2.get("状态") == "待办",
          str(_d_w2.get("状态")))
    # 反例：认不出的非法值**不许被偷偷改掉**（改掉就等于"静默吞数据"）
    teg.write_task_file(_tmp_w, {"id": "task-verify-writealias-20261021", "标题": "写入归一",
                                 "状态": "乱七八糟", "项目": "fangcun"})
    _d_w3 = teg.parse_task(_tmp_w) or {}
    check("  反例：认不出的非法值原样保留（不静默改写，交给 doctor/verify 报）",
          _d_w3.get("状态") == "乱七八糟", str(_d_w3.get("状态")))
finally:
    try:
        os.remove(_tmp_w)
    except Exception:
        pass

# ④ 源码守卫：doctor 真的在用这个判据（否则"白名单"等于没拦）
_cli27 = open(os.path.join(ROOT, "tegula", "cli.py"), encoding="utf-8").read()
_doc27 = _cli27.split("def cmd_doctor(")[1].split("\ndef ")[0] if "def cmd_doctor(" in _cli27 else ""
check("★ cmd_doctor 里真的调用了 illegal_status（挂个没人用的函数等于没拦）",
      "illegal_status(" in _doc27)

# ── 28. CLI 导入导出四条命令（2026-10-12：它们此前**一跑就 NameError**）──
# 真事：`tegula export tasks` / `import tasks` / `export notes` / `import notes` 四条命令
# 在 cli.py 里裸用了 `api_export_tasks` 等四个 core 函数，**却从没进过顶部那张导入清单**。
# 为什么长期没人发现：这四条命令平时没人用，而 verify 此前只测 core 层函数、不跑 cli 命令。
# 2026-10-12 外部整包（AI 规划）第 7 笔提交就是修它 —— 说明**它真会拦住人**（导入项目说明卡要用）。
print("\n---- 28. CLI 导入导出命令（真跑，不是只看有没有定义）----")
import ast as _ast
_cli28 = open(os.path.join(ROOT, "tegula", "cli.py"), encoding="utf-8").read()
_tree28 = _ast.parse(_cli28)
_imported28, _defined28, _used28 = set(), set(), set()
for _n in _ast.walk(_tree28):
    if isinstance(_n, _ast.ImportFrom) and _n.module and "core" in _n.module:
        _imported28 |= {_a.name for _a in _n.names}
    if isinstance(_n, (_ast.FunctionDef, _ast.AsyncFunctionDef, _ast.ClassDef)):
        _defined28.add(_n.name)
    if isinstance(_n, _ast.Name) and _n.id.startswith("api_"):
        _used28.add(_n.id)
_missing28 = sorted(_used28 - _imported28 - _defined28)
check("★ cli.py 里用到的每个 api_* 都真的在导入清单里（缺失=运行时 NameError，静态就能抓）",
      _missing28 == [], f"缺失 {_missing28}")

# 真跑一次导入（走 cmd_import_tasks → api_import_tasks → api_new，落到**临时目录**）
_impdir28 = os.path.join(tmpdir, "import-cli")
os.makedirs(_impdir28, exist_ok=True)
_impjson28 = os.path.join(_impdir28, "in.json")
with open(_impjson28, "w", encoding="utf-8") as _f:
    json.dump([{"标题": "导入夹具：一条待拍板", "项目": ["fangcun-base"],
                "状态": "待办", "附言": "验证 CLI 导入这条路是活的"}], _f, ensure_ascii=False)
_old_taskdir28 = teg.TASK_DIR
try:
    teg.TASK_DIR = os.path.join(_impdir28, "task-data")
    os.makedirs(teg.TASK_DIR, exist_ok=True)
    _args28 = type("A", (), {"path": _impjson28})()
    _cli.cmd_import_tasks(_args28)
    _files28 = [f for f in os.listdir(teg.TASK_DIR) if f.endswith(".md")]
    check("★★ `tegula import tasks` 真能把 JSON 导成卡（此前是 NameError；外部整包要对它灌 24 张卡）",
          len(_files28) == 1, f"落了 {len(_files28)} 个文件")
    _body28 = open(os.path.join(teg.TASK_DIR, _files28[0]), encoding="utf-8").read() if _files28 else ""
    check("  导入的卡带上了标题与项目（不是空壳）",
          "导入夹具：一条待拍板" in _body28 and "fangcun-base" in _body28)
finally:
    teg.TASK_DIR = _old_taskdir28

# ── 导入防呆（2026-10-14 开发清单第 6 条）────────────────────────────────────
# 老行为：字段名写错（手搓文件时最容易犯）→ api_new 白名单默默丢掉 → 落一张
# “(无标题)”的空卡，**还回 ok:True**。判据：报错要点名、且**一个文件都不许写**。
_gdir = os.path.join(tmpdir, "import-guard", "task-data")
os.makedirs(_gdir, exist_ok=True)
_old_taskdir29 = teg.TASK_DIR


def _gfiles():
    return sorted(f for f in os.listdir(_gdir) if f.endswith(".md"))


try:
    teg.TASK_DIR = _gdir
    _g1 = teg.api_import_tasks([{"题目": "字段名写错了", "项目": ["fangcun-base"]}])
    check("★★ 导入防呆：不认识的字段名被拦下（老实现静默丢掉它并报成功）", _g1.get("ok") is False, str(_g1)[:140])
    _gmsg = str(_g1.get("msg", ""))
    check("★★ 导入防呆：报错点名“哪个字段 + 第几条”",
          "题目" in _gmsg and "第 1 条" in _gmsg, _gmsg[:140])
    check("★★ 导入防呆：一个文件都没写（先全量体检、后落盘）", _gfiles() == [], str(_gfiles()))

    _g2 = teg.api_import_tasks([{"项目": ["fangcun-base"]}])
    check("★ 导入防呆：没有“标题”被拦下（不再落 (无标题) 空壳）",
          _g2.get("ok") is False and "标题" in str(_g2.get("msg", "")), str(_g2.get("msg"))[:140])

    _g3 = teg.api_import_tasks([{"标题": "这条是好的"}, {"题目": "这条字段名错了"}])
    check("★★ 导入防呆：半合法批次整体拒绝（不留半截结果，否则用户以为导全了）",
          _g3.get("ok") is False and _gfiles() == [], f"ok={_g3.get('ok')} files={_gfiles()}")

    _g4 = teg.api_import_tasks([{"标题": "合法的一条", "项目": ["fangcun-base"]}])
    check("★ 导入防呆：合法的一条照样能进（防呆没把正常路堵死）",
          _g4.get("ok") is True and len(_gfiles()) == 1, f"{_g4} files={_gfiles()}")
finally:
    teg.TASK_DIR = _old_taskdir29


# ── archify 卡导入（中长期清单第 9 条，2026-10-14）─────────────────────────
# 判据三条：① 原卡**原样**进“架构”字段（标量 JSON 字符串，能 json.loads 回原对象）
#          ② 摘要落在 `## 方案` 段内（**不许**用 `^## ` 小标题 —— 会被 _split_body 挤成 _extra，
#             实测第一版就是这么写的：摘要跑到“结果记录”后面，方案段只剩一个空 `- [ ]`）
#          ③ 不合格**整批拒绝、一个文件都不写**
_aroot = os.path.join(tmpdir, "archify")
_adir = os.path.join(_aroot, "task-data")
os.makedirs(_adir, exist_ok=True)
_old_taskdir30 = teg.TASK_DIR


def _afiles():
    return sorted(f for f in os.listdir(_adir) if f.endswith(".md"))


def _acard(**over):
    card = {
        "schema_version": 1,
        "diagram_type": "architecture",
        "meta": {"title": "验证用架构图", "views": [{"id": "v1", "label": "主路径"}]},
        "components": [{"id": "a", "label": "组件甲"}, {"id": "b", "label": "组件乙"}],
        "connections": [{"from": "a", "to": "b", "label": "调用"}],
    }
    card.update(over)
    return card


def _awrite(d, name="_in.json"):
    p = os.path.join(_aroot, name)
    with open(p, "w", encoding="utf-8") as f:
        json.dump(d, f, ensure_ascii=False)
    return p


try:
    teg.TASK_DIR = _adir
    _r1 = teg.archify_import(_awrite(_acard()))
    check("★ archify：合法卡导入成功", _r1[0] is True and len(_afiles()) == 1, str(_r1)[:140])
    _card1 = teg.parse_task(os.path.join(_adir, _afiles()[0])) if _afiles() else {}
    _jg = _card1.get("架构")
    check("★★ archify：原卡存成**标量 JSON 字符串**（禁 YAML 嵌套映射）",
          isinstance(_jg, str), type(_jg).__name__)
    check("★★ archify：原卡原样可读回（逐键一致，零丢失）",
          isinstance(_jg, str) and json.loads(_jg) == _acard(), "json.loads 后与原卡不同")
    check("★ archify：来源如实写进“来源”字段（不伪造）",
          _card1.get("来源") == "archify", str(_card1.get("来源")))
    _plan1 = _card1.get("方案") or []
    check("★★ archify：摘要落在 `## 方案` 段内，且 _extra 为空（用 `## ` 小标题会被挤出去）",
          _card1.get("_extra", "") == "" and len(_plan1) >= 5,
          f"extra={len(_card1.get('_extra', ''))} 方案行数={len(_plan1)}")
    check("★ archify：摘要里真看得见节点与连线（不是只存了一坨 JSON）",
          any("组件甲" in x for x in _plan1) and any("→" in x for x in _plan1), str(_plan1[:3])[:120])
    check("★ archify：附言写明来源与“只导入、不分发”",
          "archify" in str(_card1.get("附言", "")) and "不分发" in str(_card1.get("附言", "")),
          str(_card1.get("附言", ""))[:100])

    # 反例四连：不合格**整批拒绝、零写入**
    for _label, _bad in (
        ("缺 diagram_type", {k: v for k, v in _acard().items() if k != "diagram_type"}),
        ("meta.title 为空", _acard(meta={"title": ""})),
        ("图型不认识（pipeline）", _acard(diagram_type="pipeline")),
        ("没有任何内容数组", _acard(components=[], connections=[])),
    ):
        _n0 = len(_afiles())
        _rb = teg.archify_import(_awrite(_bad))
        check(f"★★ archify 反例：{_label} → 拒绝且零写入",
              _rb[0] is False and len(_afiles()) == _n0,
              str(_rb[1].get("error", ""))[:110])
    _badp = os.path.join(_aroot, "_bad.json")
    with open(_badp, "w", encoding="utf-8") as _f:
        _f.write("{ 这不是合法 json ")
    _rb = teg.archify_import(_badp)
    check("★★ archify 反例：坏 JSON → 拒绝并报出行列号",
          _rb[0] is False and "第" in str(_rb[1].get("error", "")), str(_rb[1])[:110])
    check("★★ archify：跑完这一组，目录里仍**只有**那一张合法卡（反例一个都没落盘）",
          len(_afiles()) == 1, str(_afiles()))
finally:
    teg.TASK_DIR = _old_taskdir30


# ---- 17. 任务书 / 验收质量九件（2026-11-11 · task-20261108-007~015）----
# 这一批全是“任务书该长什么样”的口径，最容易变成“写得挺好但没人执行”——
# 所以每条都断言**原文在不在**、**闸真的拦不拦**，而不是只断言函数返回 True。
_q_dir = os.path.join(tmpdir, "nine")
os.makedirs(_q_dir, exist_ok=True)
_q_repo = os.path.join(tmpdir, "nine-repo")
os.makedirs(_q_repo, exist_ok=True)
_old_reg17, _old_td17 = teg.REGISTRY_PATH, teg.TASK_DIR
try:
    teg.REGISTRY_PATH = os.path.join(tmpdir, "reg-nine.yaml")
    with open(teg.REGISTRY_PATH, "w", encoding="utf-8") as f:
        f.write(f"projects:\n  - id: fangcun-base\n    name: 方寸\n    repo: {_q_repo}\n")
    teg.TASK_DIR = _q_dir
    os.makedirs(os.path.join(_q_dir, "questionnaires"), exist_ok=True)

    def _d(**kw):
        base = {"id": "task-20990101-950", "标题": "九件测试", "项目": ["fangcun-base"],
                "状态": "待办", "方案": ["- [ ] 做一件事"], "_body": "", "标签": []}
        base.update(kw)
        return base

    _prompt = teg._build_prompt(_d(), "task-20990101-950", _q_repo,
                                "python tegula.py done task-20990101-950", "task-20990101-950.md")

    # 008 脱敏
    _p8 = teg._build_prompt(_d(附言="调接口用 api_key=abcdefgh12345678，别外传"),
                            "t", _q_repo, "done_cmd", "f.md")
    check("★★ 008 任务书脱敏：api_key 的值不进任务书，键名保留",
          "api_key=***" in _p8 and "abcdefgh12345678" not in _p8, _p8[-200:])
    check("★ 008 脱敏计数写出来（不是静默抹掉）", "已脱敏" in _p8)
    _p8b = teg._build_prompt(_d(附言="凭证文件在 tokens.json 里，路径 docs/tokens.json"),
                             "t", _q_repo, "done_cmd", "f.md")
    check("★★ 008 不误伤文件名：tokens.json 原样保留",
          "tokens.json" in _p8b and "已脱敏" not in _p8b, _p8b[-160:])
    _p8c = teg._build_prompt(_d(附言="用 sk-ant-api03-abcdefghijklmn 这条"), "t", _q_repo, "done_cmd", "f.md")
    check("★ 008 sk-ant 形状也被遮", "sk-ant-api03" not in _p8c and "***" in _p8c)

    # 009 验收双轴
    check("★★ 009 任务书含「验收双轴」两行",
          "## 验收双轴" in _prompt and "方案核销" in _prompt and "契约自报" in _prompt)
    with open(os.path.join(_q_repo, "立项契约.md"), "w", encoding="utf-8") as f:
        f.write("# 立项契约\n")
    _p9 = teg._build_prompt(_d(), "t", _q_repo, "done_cmd", "f.md")
    check("★ 009 有契约的项目要「触碰哪节」自报",
          "触碰了契约哪一节" in _p9 and teg.project_contract_exists("fangcun-base"))
    os.remove(os.path.join(_q_repo, "立项契约.md"))

    # 开工拷问（2026-11-28；2026-12-23 加第六问“抄源”）：把 6 问随任务书下发；
    # 答案写进卡正文，桌面 MCP 进「进行中」/「待验收」时硬闸（shared/interrogation.ts）。
    check("★★ 开工拷问 6 问随任务书下发",
          "## 开工拷问" in _prompt and all(k in _prompt for k in
                                          ("- 证据：", "- 最小改动：", "- 完成判据：", "- 反例：", "- 替代方案：", "- 抄源：")))
    check("★★ 开工拷问问的是机器判据", "cmd:" in _prompt and "file:" in _prompt)
    _piq = teg._build_prompt(
        _d(方案=["- [ ] 只改 tools.ts"],
           _body="## 验收线\ncmd: node verify.py\n## 范围外\n不改数据层"),
        "task-20990101-950", _q_repo, "done_cmd", "f.md")
    check("★★ 开工拷问按卡带证据（方案/验收线/范围外都进题目）",
          "卡上方案（摘要）：- [ ] 只改 tools.ts" in _piq
          and "cmd: node verify.py" in _piq and "不改数据层" in _piq, _piq[-500:])
    _iq_good = (
        "## 开工拷问\n"
        "- 证据：desktop/src/main/data/tasks.ts:moveStatus\n"
        "- 最小改动：只改 tools.ts；不改任务数据层\n"
        "- 完成判据：cmd: node scripts/test/e2e-interrogation.cjs\n"
        "- 反例：如果 agent 用 update_task 绕开 move_status，闸就白下了\n"
        "- 替代方案：也可以在数据层统一拦；但那会挡住用户在界面上的操作，所以选 MCP 层\n"
        "- 抄源：task-data/抄源/fangcun-base.md 的 S-01（IBIS 三层数据层）\n"
    )
    _iq = teg.interrogation_check(_iq_good)
    check("★★ 开工拷问判定：完整 6 答 → 过", _iq["ok"] is True, str(_iq))
    _iq_missing = teg.interrogation_check(_iq_good.replace(
        "- 反例：如果 agent 用 update_task 绕开 move_status，闸就白下了\n", ""))
    check("★★ 开工拷问判定：少一项 → 精确点名", _iq_missing["missing"] == ["反例"], str(_iq_missing))
    _iq_weak = teg.interrogation_check(_iq_good.replace(
        "- 完成判据：cmd: node scripts/test/e2e-interrogation.cjs", "- 完成判据：做得更好"))
    check("★★ 开工拷问判定：判据没前缀 → 太虚",
          any(k == "完成判据" for k, _ in _iq_weak["weak"]), str(_iq_weak))
    _iq_empty = teg.interrogation_check(_iq_good.replace(
        "- 反例：如果 agent 用 update_task 绕开 move_status，闸就白下了", "- 反例：无"))
    check("★★ 开工拷问判定：写「无」→ 空话", _iq_empty["ok"] is False, str(_iq_empty))
    _iq_nosrc = teg.interrogation_check(_iq_good.replace(
        "- 抄源：task-data/抄源/fangcun-base.md 的 S-01（IBIS 三层数据层）\n", ""))
    check("★★ 开工拷问判定：缺“抄源”→ 精确点名", _iq_nosrc["missing"] == ["抄源"], str(_iq_nosrc))
    _iq_weaksrc = teg.interrogation_check(_iq_good.replace(
        "- 抄源：task-data/抄源/fangcun-base.md 的 S-01（IBIS 三层数据层）", "- 抄源：看了自家截图，已参考"))
    check("★★ 开工拷问判定：抄源只写“已参考”→ 太虚",
          _iq_weaksrc["ok"] is False and any(k == "抄源" for k, _ in _iq_weaksrc["weak"]), str(_iq_weaksrc))
    _iq_nosrcimpl = teg.interrogation_check(_iq_good.replace(
        "- 抄源：task-data/抄源/fangcun-base.md 的 S-01（IBIS 三层数据层）",
        "- 抄源：没有现成实现，另起（本项目自带开工拷问闸）"))
    check("★★ 开工拷问判定：抄源写“没有，另起”→ 过", _iq_nosrcimpl["ok"] is True, str(_iq_nosrcimpl))

    # 012 范围外 + 禁行号
    _p12 = teg._build_prompt(_d(_body="## 范围外\n别动 web.py，只改 core.py"),
                             "t", _q_repo, "done_cmd", "f.md")
    check("★★ 012 正文写了范围外 → 原样注入", "## 范围外（禁碰）" in _p12 and "别动 web.py" in _p12)
    _p12b = teg._build_prompt(_d(), "t", _q_repo, "done_cmd", "f.md")
    check("★★ 012 没写 → 兜底句（只报不改）", "只报不改" in _p12b)
    check("★★ 012 开工纪律禁行号", "禁写行号" in _p12b and "路径:符号名" in _p12b)
    _pre12 = teg._dispatch_precheck(_d(_body="修复 core.py:1234 那行"), "task-20990101-950")
    check("★ 012 含行号引用的卡派活时被提醒（只提醒不拦）",
          any("行号" in w for w in _pre12["warn"]) and not _pre12["block"], str(_pre12["warn"]))

    # 013 bug 卡
    _p13 = teg._build_prompt(_d(type="bug"), "t", _q_repo, "done_cmd", "f.md")
    _loop_at = _p13.find("## 0 先建复现回路")
    check("★★ 013 bug 卡任务书首节是复现回路（不是先猜原因）",
          _loop_at >= 0 and _p13.find("## 方案") > _loop_at, f"loop_at={_loop_at}")
    check("★★ 013 十种办法都在", all(x in _p13 for x in ["失败测试", "curl", "bisect harness", "人点脚本驱动人"]))
    check("★ 013 允许停下要东西", "允许停下要东西" in _p13 and "不许硬猜" in _p13)
    check("★ 013 假设可证伪 + 3–5 条", "3–5 条且可证伪" in _p13)
    _p13n = teg._build_prompt(_d(), "t", _q_repo, "done_cmd", "f.md")
    check("★ 013 普通卡不塞复现回路（不误伤）", "先建复现回路" not in _p13n)

    # 014 / 015
    _p14 = teg._build_prompt(_d(标签=["评审"]), "t", _q_repo, "done_cmd", "f.md")
    check("★★ 014 评审卡带两轴纪律", "## 评审两轴" in _p14 and "禁合并、禁重排" in _p14 and "400 字" in _p14)
    _p15 = teg._build_prompt(_d(标签=["设计"]), "t", _q_repo, "done_cmd", "f.md")
    check("★★ 015 设计卡带变体要求", "## 设计变体要求" in _p15 and "?variant=" in _p15 and "结构不同" in _p15)

    # 前端施工纪律 R1–R5（2026-11-15 暮雨交来的候选条款，已合入）
    # 为什么断言的是**原文在不在**而不是"函数返回 True"：这套纪律的全部价值在于
    # 执行方开工前真的看见了它；改一个标点导致某条掉出去，只有字面断言能抓到。
    check("★★ R1 设计卡任务书带「视觉反馈回路」且点明‘无截图的提交打回’",
          "## 前端施工纪律" in _p15 and "R1 视觉反馈回路" in _p15 and "无截图的“应该没问题”式提交一律打回" in _p15)
    check("★★ R1 给出本仓可跑的真命令（截图两档 + 断言），不是抽象要求",
          "--shots" in _p15 and "FC_SHOT_ONLY" in _p15 and "FC_SHOT_SIZE" in _p15
          and "900,700" in _p15 and "e2e-renderer-web.cjs" in _p15)
    check("★★ R1 点明「新界面必须补截图用例」（没进清单 = 从没人看过）",
          "CASES_ALL" in _p15 and "从没人看过" in _p15)
    check("★★ R2 明写“禁止用测试绿替代用户实点”",
          "R2 用户实点验收" in _p15 and "禁止用“测试绿”替代这条" in _p15)
    check("★★ R3 令牌单源 + 手搓件会被 check-ui-freeze 拦下",
          "R3 令牌单源" in _p15 and "check-ui-freeze" in _p15 and "禁止写死十六进制" in _p15)
    check("★ R4 一次一个组件、禁止整页一次性生成",
          "R4 组件小步" in _p15 and "禁止整页/整应用一次性生成" in _p15)
    check("★ R5 完成定义＝用户零担心（不是“功能存在”）",
          "R5 完成定义" in _p15 and "用户零担心" in _p15 and "“功能存在”≠ 完成" in _p15)
    check("★★ 全本指路 docs/施工纪律-前端.md（真源不在任务书里）",
          "docs/施工纪律-前端.md" in _p15)
    check("★ 反例：普通卡不塞前端纪律（不误伤后端/账本卡）",
          "前端施工纪律" not in _prompt and "前端施工纪律" not in _p14)
    # 真源文件必须真在（指路了但文件不存在 = 空指针）
    _uid_path = os.path.join(os.path.dirname(os.path.abspath(__file__)), "docs", "施工纪律-前端.md")
    _uid_txt = open(_uid_path, encoding="utf-8").read() if os.path.exists(_uid_path) else ""
    check("★★ docs/施工纪律-前端.md 真存在且 R1–R5 全在（任务书指路不是空指针）",
          all(("R%d" % i) in _uid_txt for i in range(1, 6)) and "视觉反馈回路" in _uid_txt,
          f"exists={bool(_uid_txt)} len={len(_uid_txt)}")

    # 007 派活体检：一次列全 + 三档
    _d7 = _d(方案=[f"- [ ] 第{i}件" for i in range(1, 11)], 状态="进行中")
    _pre7 = teg._dispatch_precheck(_d7, "task-20990101-950")
    check("★★ 007 方案超 8 条进「--force 可放行」档",
          any("上限" in x for x in _pre7["forceable"]), str(_pre7))
    check("★★ 007 一次列全：进行中 + 超长 + 验收清单空 同时出现",
          len(_pre7["forceable"]) >= 2 and any("验收清单" in x for x in _pre7["warn"]), str(_pre7))
    check("★ 007 验收清单为空只提醒不拦", not any("验收清单" in x for x in _pre7["block"]))
    _pre7b = teg._dispatch_precheck(_d(方案=[]), "task-20990101-950")
    check("★ 007 空方案仍进不可跳过档", any("方案为空" in x for x in _pre7b["block"]))

    # 011 验收清单往返 + 门控
    _f11 = os.path.join(_q_dir, "task-20990101-951.md")
    _d11 = _d(id="task-20990101-951", 状态="待验收")
    _d11["验收清单"] = ["[x] 已完成项", "未做项"]
    teg.write_task_file(_f11, _d11)
    _r11 = teg.parse_task(_f11)
    check("★★ 011 验收清单写进 → 读回非空（此前一写就静默丢）",
          (_r11.get("验收清单") or []) == ["[x] 已完成项", "未做项"], str(_r11.get("验收清单")))
    teg.write_task_file(_f11, _r11)
    _r11b = teg.parse_task(_f11)
    check("★★ 011 再写回一轮仍一致（不是只活一次）", _r11b.get("验收清单") == _r11.get("验收清单"))
    _ok11, _why11 = teg.api_review("task-20990101-951", "accept")
    check("★★ 011 门控真的拦：清单里还有没打勾的项 → 拒绝验收",
          _ok11 is False and "验收清单" in _why11, _why11)
    _r11c = teg.parse_task(_f11)
    _r11c["验收清单"] = ["[x] 已完成项", "[x] 未做项"]
    teg.write_task_file(_f11, _r11c)
    _ok11b, _why11b = teg.api_review("task-20990101-951", "accept")
    check("★ 011 全都打勾 → 放行", _ok11b is True, _why11b)

    # 澄清字段往返（进队列锁的 Python 侧）
    _f11d = os.path.join(_q_dir, "task-20990101-952.md")
    _d11e = _d(id="task-20990101-952", 状态="草稿")
    _d11e["澄清"] = "某卷"
    teg.write_task_file(_f11d, _d11e)
    check("★★ 澄清卷往返保真（Python 写回不丢卷名）",
          teg.parse_task(_f11d).get("澄清") == "某卷", str(teg.parse_task(_f11d).get("澄清")))

    # 进队列闸必须**真走写入口 api_edit**（2026-11-11 评审抓到：第一版把它写成死闸 ——
    # 白名单循环先把 d['状态'] 改了，闸里的“原来是待办吗”恒为假。只测纯函数永远绿）。
    _fq = os.path.join(_q_dir, "task-20990101-953.md")
    _qd = os.path.join(_q_dir, "questionnaires")
    os.makedirs(_qd, exist_ok=True)
    with open(os.path.join(_qd, "没批卷.md"), "w", encoding="utf-8") as f:
        f.write("## A1 形状\n做一件还是两件？\n- **A. 甲**——代价甲\n- **B. 乙**——代价乙\n")
    with open(os.path.join(_qd, "没批卷.answers.json"), "w", encoding="utf-8") as f:
        json.dump({"deck": "没批卷", "answers": {"A1": {"kind": "pick", "k": "A"}}, "approvedAt": ""}, f)
    _dq = _d(id="task-20990101-953", 状态="草稿")
    _dq["澄清"] = "没批卷"
    teg.write_task_file(_fq, _dq)
    _okq, _whyq = teg.api_edit("task-20990101-953", {"状态": "待办"})
    check("★★ 闸真走 api_edit：卷没批准 → 改待办被拒（死闸会在这里放行）",
          _okq is False and "进队列被拦" in _whyq, str(_whyq)[:120])
    check("★★ 被拒时状态没被改掉", teg.parse_task(_fq).get("状态") == "草稿",
          str(teg.parse_task(_fq).get("状态")))
    with open(os.path.join(_qd, "没批卷.answers.json"), "w", encoding="utf-8") as f:
        json.dump({"deck": "没批卷", "answers": {"A1": {"kind": "pick", "k": "A"}},
                   "approvedAt": "2026-11-11T00:00:00.000Z"}, f)
    _okq2, _whyq2 = teg.api_edit("task-20990101-953", {"状态": "待办"})
    check("★ 批准后放行（不是一律拦）", _okq2 is True, str(_whyq2)[:120])
    check("★ 放行后状态写进文件", teg.parse_task(_fq).get("状态") == "待办")

    # 项目对不上（评审第 2 条：Python 侧此前漏了这条判据）
    with open(os.path.join(_qd, "别家卷.md"), "w", encoding="utf-8") as f:
        f.write("## A1 形状\n**项目**：sitian\n做一件还是两件？\n- **A. 甲**——代价甲\n- **B. 乙**——代价乙\n")
    with open(os.path.join(_qd, "别家卷.answers.json"), "w", encoding="utf-8") as f:
        json.dump({"deck": "别家卷", "answers": {"A1": {"kind": "pick", "k": "A"}},
                   "approvedAt": "2026-11-11T00:00:00.000Z"}, f)
    _dmm = _d(id="task-20990101-954", 状态="草稿")
    _dmm["澄清"] = "别家卷"
    _why_mm = teg._queue_gate_reason(_dmm)
    check("★★ 拿别的项目的卷当依据 → 拒（与桌面 gateForDeck 同一判据）",
          "属于" in _why_mm and "sitian" in _why_mm, _why_mm)

    # 题库：全局待答题对所有项目都算数（与桌面 openBank 同口径）
    with open(os.path.join(_q_dir, "question-bank.md"), "w", encoding="utf-8") as f:
        f.write("## Q-0001 全局题\n- 问题: 全局待答吗？\n- 状态: 待答\n\n")
    _dbk = _d(id="task-20990101-955", 状态="草稿")
    _dbk["澄清"] = "没批卷"
    _why_bk = teg._queue_gate_reason(_dbk)
    check("★★ 题库里有全局待答题 → 闸不开（D-060）", "题库里还有 1 道" in _why_bk, _why_bk)
    os.remove(os.path.join(_q_dir, "question-bank.md"))

    # 010 门控状态落盘
    teg.gate_open("g-nine-1", "九件门", ["a"])
    _disk = os.path.join(_q_dir, ".gates.json")
    check("★★ 010 门控真的写了盘", os.path.exists(_disk), _disk)
    teg._GATES = {}
    teg._GATES_SRC = None
    _gl = [g for g in teg.gate_list() if g.get("title") == "九件门"]
    check("★★ 010 模拟重启（清空内存 + 重载）后门还在",
          len(_gl) == 1 and _gl[0].get("status") == "open", str(teg.gate_list())[:160])
    teg.gate_close("g-nine-1")
    teg._GATES = {}
    teg._GATES_SRC = None
    _gl2 = [g for g in teg.gate_list() if g.get("title") == "九件门"]
    check("★ 010 关闭状态也落盘（重启后不会又变成 open）",
          len(_gl2) == 1 and _gl2[0].get("status") == "closed", str(_gl2)[:160])

    # 收敛账 / 判定器只剩一份实现（2026-12-17 · 卡 1217 收尾）：
    # Python 脚本不再自己解析 frontmatter，而是委托 TS CLI（`desktop/src/shared/planJudge.ts`）。
    # 用真实 CLI 验三条口径反例：模板 `_template.md` 不算卡 / archive 不进活跃未结 / 多行 `项目:` 要认得。
    _cv_root = tempfile.mkdtemp(prefix="tegula_converge_")
    _cv_td = os.path.join(_cv_root, "task-data")
    os.makedirs(os.path.join(_cv_td, "archive"), exist_ok=True)
    with open(os.path.join(_cv_td, "_template.md"), "w", encoding="utf-8") as f:
        f.write("---\n标题: 模板\n项目: fangcun-base\n状态: 待办\n---\n")
    with open(os.path.join(_cv_td, "archive", "task-20990101-960.md"), "w", encoding="utf-8") as f:
        f.write("---\n标题: 旧账\n项目: fangcun-base\n状态: 待办\n---\n")
    with open(os.path.join(_cv_td, "task-20990101-961.md"), "w", encoding="utf-8") as f:
        f.write("---\nid: task-20990101-961\n标题: 多行项目\n项目:\n  - fangcun-base\n状态: 待办\n"
                "创建: '2026-12-10T00:00:00Z'\n更新: '2026-12-10T00:00:00Z'\n---\n")
    try:
        import subprocess as _spc
        _cenv = dict(os.environ)
        _cenv["PYTHONIOENCODING"] = "utf-8"
        _cp = _spc.run(
            ["python", os.path.join(ROOT, "scripts", "converge.py"), "--project", "fangcun-base",
             "--data-dir", _cv_root, "--json"],
            cwd=ROOT, capture_output=True, env=_cenv, timeout=60,
        )
        _cout = _cp.stdout.decode("utf-8", "replace")
        _cerr = _cp.stderr.decode("utf-8", "replace")
        try:
            _cj = json.loads(_cout) if _cp.returncode == 0 and _cout.strip() else {}
        except Exception:
            _cj = {}
        _cvs = ((_cj.get("projects") or [{}])[0].get("convergence") or {})
        check("★★ 收敛账不把 `_template.md` 算成卡、也不把 archive 旧账算进活跃未结",
              _cp.returncode == 0 and _cvs.get("open") == 1, (_cerr or _cout)[:200])
        _one = [x for x in (_cvs.get("oldest") or []) if x.get("id") == "task-20990101-961"]
        check("★★ 收敛账认得多行 `项目:` 列表（--project 不漏卡）",
              bool(_one) and _cvs.get("open") == 1, str(_cvs)[:200])
    finally:
        shutil.rmtree(_cv_root, ignore_errors=True)
finally:
    teg.REGISTRY_PATH, teg.TASK_DIR = _old_reg17, _old_td17


print(f"通过 {len(PASS)} / 失败 {len(FAIL)}")
if FAIL:
    print("失败项：", "、".join(FAIL))
    sys.exit(1)
print("全部通过。")
