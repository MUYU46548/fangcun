#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""规划 = 砍 / 做 / 验 三行（2026-12-10 · 用户：“阶段卡本身是没用的东西”）

2026-12-17 起：本文件不再是第二套实现。
唯一实现是 `desktop/src/shared/planJudge.ts`（经 `desktop/src/main/checks/plan-judge-cli.ts`
编译执行）；这里只把参数交给 `scripts/plan-judge-cli.cjs`，不再解析 frontmatter、不再自己算。

用法：
  python scripts/plan.py <项目id> [--json] [--data-dir <仓库根>]

输出三段：
  ① 该砍：没更新时间 / >30 天没人碰 / 没判据 / 标题重复 —— 逐条 id + 一句为什么
  ② 候选：剩下带判据的卡，按高优先 > 卡得久排，摆出来给人挑，不替人决定
  ③ 怎么验：候选各自的判据原文；没有判据的明说“先补判据，不许开工”

只读，不改任何卡。
"""
import argparse
import os
import shutil
import subprocess
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
CLI = os.path.join(HERE, 'plan-judge-cli.cjs')


def main():
    ap = argparse.ArgumentParser(description='规划判定器（唯一实现在 TS；这里只读镜像）')
    ap.add_argument('project', help='项目 id，例如 fangcun-base')
    ap.add_argument('--json', action='store_true', help='输出 JSON（judge + convergence）')
    ap.add_argument('--data-dir', default='', help='数据根（默认仓库根）')
    args = ap.parse_args()

    node = shutil.which('node') or shutil.which('node.exe')
    if not node:
        print('找不到 node —— 判定器实现在 TS；先装 Node，或在方寸桌面端里看。', file=sys.stderr)
        return 2
    if not os.path.exists(CLI):
        print('缺调度入口：' + CLI, file=sys.stderr)
        return 2

    cmd = [node, CLI, 'judge', '--project', args.project]
    if args.json:
        cmd.append('--json')
    if args.data_dir:
        cmd.extend(['--data-dir', args.data_dir])

    try:
        # 继承 stdio：Node 直接写 UTF-8 字节到调用方的管道/终端，Python 不二次转码
        p = subprocess.run(cmd, cwd=ROOT)
    except OSError as e:
        print('启动 node 失败：' + str(e), file=sys.stderr)
        return 2
    return p.returncode


if __name__ == '__main__':
    sys.exit(main())
