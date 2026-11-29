#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""发版前真点击 e2e 闸（2026-11-29 · P0-1 收口）

判据：
  ① `e2e-renderer.cjs` 成功时落 `.release-e2e-renderer.json`（含当前 HEAD）；
  ② `release-precheck.py --require-renderer` 缺记录 / 红记录 / clicks=0 / HEAD 对不上 → 拦；
  ③ 手动体检（不带 --require-renderer）缺记录只警告，红记录仍拦；
  ④ 发版脚本 `publish-release.sh` 必须带 --require-renderer（否则闸门没接上）。

全临时 git 仓库，不碰真仓库记录。
"""
import importlib.util
import json
import os
import shutil
import subprocess
import sys
import tempfile

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
SPEC = importlib.util.spec_from_file_location(
    "release_precheck", os.path.join(ROOT, "scripts", "release-precheck.py"))
rp = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(rp)

pass_n = 0
fail_n = 0
failures = []


def check(name, cond, detail=""):
    global pass_n, fail_n
    if cond:
        pass_n += 1
        print("PASS  " + name)
    else:
        fail_n += 1
        failures.append(name + (" :: " + str(detail) if detail else ""))
        print("FAIL  " + name + ("  → " + str(detail) if detail else ""))


def git(cwd, *args):
    return subprocess.run(["git", "-C", cwd] + list(args), capture_output=True,
                          text=True, encoding="utf-8", errors="replace").stdout.strip()


tmp = tempfile.mkdtemp(prefix="fc-release-renderer-", dir=os.path.join(ROOT, ".test-tmp"))
repo = os.path.join(tmp, "repo")
os.makedirs(repo)
try:
    subprocess.run(["git", "init", "-q", repo], check=True)
    git(repo, "config", "user.email", "e2e@example.invalid")
    git(repo, "config", "user.name", "e2e")
    with open(os.path.join(repo, "a.txt"), "w", encoding="utf-8") as f:
        f.write("a\n")
    git(repo, "add", ".")
    git(repo, "commit", "-qm", "init")
    head = git(repo, "rev-parse", "HEAD")

    record = os.path.join(repo, ".release-e2e-renderer.json")

    def write(**kw):
        data = {"ok": True, "pass": 344, "fail": 0, "clicks": 177, "head": head, "at": "2026-11-29T00:00:00Z"}
        data.update(kw)
        with open(record, "w", encoding="utf-8") as f:
            json.dump(data, f)

    # ① 绿色记录 → 通过
    write()
    c, lines = rp.check_renderer_e2e(repo, True)
    check("★★ 当前 HEAD 的绿色记录 → 通过", c == rp.E_OK, lines)
    check("★ 通过时把点击次数说出来", any("177" in x for x in lines), lines)

    # ② 缺记录：要求时报错，不要求时只警告
    os.remove(record)
    c, lines = rp.check_renderer_e2e(repo, True)
    check("★★ 缺记录 + 要求 → 拦下", c == rp.E_RENDERER, lines)
    c, lines = rp.check_renderer_e2e(repo, False)
    check("★ 缺记录 + 不要求 → 只警告不拦", c == rp.E_OK and any("⚠" in x for x in lines), lines)

    # ③ 红记录：不管要不要求都拦
    write(fail=1, clicks=177, ok=False)
    c, lines = rp.check_renderer_e2e(repo, False)
    check("★★ 红记录（fail=1）→ 拦下，不因“不要求”放过", c == rp.E_RENDERER, lines)

    # ④ 没有真点击 / 字段坏 / 空 JSON
    write(clicks=0)
    c, lines = rp.check_renderer_e2e(repo, True)
    check("★★ clicks=0 → 拦下（只读 DOM 不算真点击）", c == rp.E_RENDERER, lines)

    write(clicks="nope")
    c, lines = rp.check_renderer_e2e(repo, True)
    check("★ 字段坏 → 拦下（不崩）", c == rp.E_RENDERER, lines)

    with open(record, "w", encoding="utf-8") as f:
        f.write("{not json")
    c, lines = rp.check_renderer_e2e(repo, True)
    check("★ 坏 JSON → 拦下（不崩）", c == rp.E_RENDERER, lines)

    # ⑤ HEAD 对不上：代码变了，旧绿不算
    write(head="0" * 40)
    c, lines = rp.check_renderer_e2e(repo, True)
    check("★★ 记录停在旧 HEAD → 拦下（代码变了要重跑）", c == rp.E_RENDERER, lines)
    check("★ 拦下时说清旧/新 HEAD", any("当前 HEAD" in x for x in lines), lines)

    # ⑥ 源码守卫：闸门真的接在发版脚本上
    with open(os.path.join(ROOT, "scripts", "publish-release.sh"), encoding="utf-8") as f:
        publish = f.read()
    check("★★ publish-release.sh 带 --require-renderer（闸门接上了）",
          "--require-renderer" in publish)
    with open(os.path.join(ROOT, "scripts", "test", "e2e-renderer.cjs"), encoding="utf-8") as f:
        runner = f.read()
    check("★★ e2e-renderer 成功/失败都落记录（不落 = 发版永远过不了）",
          "record(fail === 0" in runner and "record(false" in runner)
    with open(os.path.join(ROOT, ".gitignore"), encoding="utf-8") as f:
        ignore = f.read()
    check("★ 记录文件不进版本控制", ".release-e2e-renderer.json" in ignore)
finally:
    shutil.rmtree(tmp, ignore_errors=True)

print("")
print("RESULT %d / %d" % (pass_n, fail_n))
if failures:
    print("失败明细：")
    for x in failures:
        print("  · " + x)
sys.exit(0 if fail_n == 0 else 1)
