#!/usr/bin/env python3
"""`tegula workorder-draft` 数据层测试（2026-11-28 · 问卷 Q1=B）。

不碰真 task-data：把 cli.TASK_DIR 指到临时目录，直接调 cmd_workorder_draft。
钉住：① 真写 workorders.json + 多决策共享同一份草稿；② 坏判据拒绝且文件不变；
     ③ 后写覆盖前写（同一决策重新起草）。
"""
import json
import os
import sys
import tempfile
from types import SimpleNamespace

REPO = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
sys.path.insert(0, REPO)

from tegula import cli  # noqa: E402

passed = 0
failed = 0


def check(name, ok, detail=""):
    global passed, failed
    if ok:
        passed += 1
        print("PASS  " + name)
    else:
        failed += 1
        print("FAIL  " + name + (" :: " + detail if detail else ""))


tmp = tempfile.mkdtemp(prefix="fc-wd-")
cli.TASK_DIR = tmp
path = os.path.join(tmp, "workorders.json")

args = SimpleNamespace(
    decisions="D-1,2", title="开单", deliverable="设置页可调预算",
    criterion=["cmd: node t.cjs", "file: docs/a.md"], owner="DSH", priority="中",
)
rc = cli.cmd_workorder_draft(args)
check("★ 写出 workorders.json", rc == 0 and os.path.isfile(path))
data = json.load(open(path, encoding="utf-8"))
check("★ 两个决策共享同一份草稿", set(data["drafts"]) == {"D-1", "D-2"}, json.dumps(data, ensure_ascii=False))
check("★ 判据落到 kind/value", data["drafts"]["D-1"]["criteria"][0] == {"kind": "cmd", "value": "node t.cjs"})

before = open(path, encoding="utf-8").read()
bad = SimpleNamespace(
    decisions="D-1", title="坏", deliverable="做", criterion=["体验更好"], owner="", priority="中",
)
rc2 = cli.cmd_workorder_draft(bad)
check("★★ 坏判据被拒（无前缀）", rc2 == 2 and open(path, encoding="utf-8").read() == before)

again = SimpleNamespace(
    decisions="D-1", title="新版", deliverable="新的交付物", criterion=["num: 行数 >= 3"], owner="", priority="高",
)
rc3 = cli.cmd_workorder_draft(again)
data2 = json.load(open(path, encoding="utf-8"))
check("★ 同一决策可重新起草（覆盖，不叠两条）",
      rc3 == 0 and data2["drafts"]["D-1"]["deliverable"] == "新的交付物" and data2["drafts"]["D-1"]["priority"] == "高")
check("★ 没被重写的 D-2 原样保留", data2["drafts"]["D-2"]["deliverable"] == "设置页可调预算")

print("\nRESULT %d / %d" % (passed, failed))
sys.exit(1 if failed else 0)
