#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""收敛账：每个项目还剩多少没结的、这一轮净减多少、有没有回潮。

2026-12-17 起：本文件不再是第二套实现。
唯一实现是 `desktop/src/shared/planJudge.ts#computeConvergence`（经
`desktop/src/main/checks/plan-judge-cli.ts` 编译执行）；这里只把参数交给
`scripts/plan-judge-cli.cjs`，不再解析 frontmatter、不再自己算。

口径（唯一实现里）：
  未结 = 状态不是 完成 / 已取消
  新增 = `创建` 落在窗口内
  关闭 = 窗口内变为 完成 / 已取消（砍掉也计入关闭）
  净减 = 关闭 - 新增（负数 = 这轮在往后退）
  回潮 = 驳回理由非空 且 更新 落在窗口内

只读：不改任何卡、不写任何文件。

用法：
  python scripts/converge.py                     # 全部项目，窗口 7 天
  python scripts/converge.py --days 1            # 只看最近 24 小时
  python scripts/converge.py --project fangcun-base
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
    ap = argparse.ArgumentParser(description='收敛账（唯一实现在 TS；这里只读镜像）')
    ap.add_argument('--days', type=float, default=7, help='窗口天数（默认 7，按整天计）')
    ap.add_argument('--project', default='', help='只看某个项目 id')
    ap.add_argument('--json', action='store_true', help='输出 JSON')
    ap.add_argument('--data-dir', default='', help='数据根（默认仓库根）')
    args = ap.parse_args()

    node = shutil.which('node') or shutil.which('node.exe')
    if not node:
        print('找不到 node —— 收敛账实现在 TS；先装 Node，或在方寸桌面端里看。', file=sys.stderr)
        return 2
    if not os.path.exists(CLI):
        print('缺调度入口：' + CLI, file=sys.stderr)
        return 2

    cmd = [node, CLI, 'converge', '--days', str(max(1, int(args.days or 7)))]
    if args.project:
        cmd.extend(['--project', args.project])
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
