#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""收敛账：每个项目**还剩多少错的东西、这一轮净减多少、有没有回潮**。

## 为什么要有它（2026-12-10 · 用户原话）

> 「阶段卡本身是没用的东西，全扔都行。用户看不懂，AI 不听话。」
> 「用户骂每次都是直击根基，通过否定几十个甚至几百个东西来快速收敛。
>   方寸的核心循环是收敛循环。越快逼近终点越好。」

所以方寸要回答的不是"计划推到第几格"，而是三个数：
  ① **还剩多少**（未结的卡 = 还没被否定掉/修掉的东西）
  ② **这一轮净减多少**（近 N 天关掉多少、又新长出来多少）
  ③ **有没有回潮**（被驳回的、修完又坏的 —— 回潮 = 白干）

`gen-progress.py` 给的是**快照**（每类几张），这个给的是**速率**。
没有速率就看不出"是不是在逼近终点"。

## 口径（全部可从现有数据算，不新增任何字段）

- 未结 = `状态` 不是 `完成`（`已取消` 算"被否定掉"，不计入未结）
- 新增 = `创建` 落在窗口内
- 关闭 = `状态 == 完成` 且 `更新` 落在窗口内
- 净减 = 关闭 - 新增（负数 = 这轮在往后退）
- 回潮 = `驳回理由` 非空 且 `更新` 落在窗口内（被退回重做 = 那件事以前算做过）
- 拖最久 = 未结里 `更新` 最老的 5 条（"没人碰"比"做不完"更该先看）

只读：不改任何卡、不写任何文件。

用法：
  python scripts/converge.py                # 全部项目，窗口 7 天
  python scripts/converge.py --days 1       # 只看最近 24 小时
  python scripts/converge.py --project fangcun-base
"""
import argparse
import datetime as dt
import os
import re
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
TASK_DIR = os.path.join(ROOT, 'task-data')

DONE = '完成'
KILLED = '已取消'


def fm(text):
    """只读 frontmatter 的 `键: 值`（不解析嵌套，够用）。

    ⚠ 2026-12-10：`项目` 有**两种真身写法** —— 单行 `[a, b]` 与多行
    `项目:` 换行 `  - a`。旧版只认单行，多行卡的 `项目` 读成空串，
    `--project fangcun-base` 会漏掉它（实测 task-20261106-001）。
    这里顺手把缩进的 `- item` 收进上一个键（只收一层，够 frontmatter 用）。
    """
    if not text.startswith('---'):
        return {}
    end = text.find('\n---', 3)
    if end < 0:
        return {}
    out = {}
    current = ''
    for line in text[3:end].splitlines():
        m = re.match(r'^([\w\u4e00-\u9fa5-]+):\s*(.*)$', line)
        if m:
            current = m.group(1)
            out[current] = m.group(2).strip().strip("'\"")
            continue
        mm = re.match(r'^\s+-\s*(.+)$', line)
        if mm and current:
            val = mm.group(1).strip().strip("'\"")
            if val:
                prev = out.get(current) or ''
                out[current] = (prev + ', ' + val).strip(', ') if prev else val
    return out


def parse_time(s):
    s = str(s or '').strip().strip("'\"")
    if not s:
        return None
    try:
        if s.endswith('Z'):
            s = s[:-1] + '+00:00'
        d = dt.datetime.fromisoformat(s)
        if d.tzinfo is None:
            d = d.replace(tzinfo=dt.timezone.utc)
        return d
    except Exception:
        return None


def project_list(d):
    """`项目` 可能是 `fangcun-base` 或 `[fangcun-base, sitian]`（真身两种写法都出现过）。

    2026-12-10：`fm` 不做 YAML 解析，列表会原样留在字符串里；只取第一个会让
    `--project fangcun-base` 漏掉"多项目卡"（实测差 2 张）。这里显式拆开，
    过滤按**属于**算，展示按第一个算。
    """
    raw = str(d.get('项目') or d.get('project') or '').strip().strip("'\"")
    if raw.startswith('[') and raw.endswith(']'):
        raw = raw[1:-1]
    parts = [p.strip().strip("'\"") for p in raw.split(',')]
    return [p for p in parts if p] or ['(未标项目)']


def collect():
    """只读 `task-data/` **根目录**的卡（与 `tegula/core.py::load_tasks` 同一本账）。

    2026-12-10 实测对不上的真因（卡 `方寸自己的数说不清…ff627358`）：
      · `_template.md` 这类 `_` 开头的模板/索引**不是卡** —— 看板 `load_tasks` 跳过它，
        旧版这里递归扫 `.md`，把它算成一张"未结"（converge 247 vs 看板 246）；
      · `archive/` / `.trash` 是旧账与回收站，不混进"活跃未结"；要看归档单独数；
      · 别再加回递归：`plans/` / `questionnaires/` 里的 md 只要有 `状态` 就会被当成卡。
    """
    rows = []
    if not os.path.isdir(TASK_DIR):
        return rows
    for name in sorted(os.listdir(TASK_DIR)):
        if not name.endswith('.md') or name.startswith('_'):
            continue
        path = os.path.join(TASK_DIR, name)
        if not os.path.isfile(path):
            continue
        try:
            with open(path, encoding='utf-8') as f:
                text = f.read()
        except Exception:
            continue
        d = fm(text)
        status = (d.get('状态') or d.get('status') or '').strip()
        if not status:
            continue
        projects = project_list(d)
        rows.append({
            'id': d.get('id') or os.path.splitext(name)[0],
            'project': projects[0],
            'projects': projects,
            'status': status,
            'created': parse_time(d.get('创建')),
            'updated': parse_time(d.get('更新')),
            'reject': bool((d.get('驳回理由') or '').strip()),
        })
    return rows


def pct(a, b):
    return ('%.0f%%' % (100.0 * a / b)) if b else '—'


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--days', type=float, default=7, help='窗口天数（默认 7）')
    ap.add_argument('--project', default='', help='只看某个项目 id')
    args = ap.parse_args()

    rows = collect()
    if not rows:
        print('读不到任何卡 —— 数据目录不对？' + TASK_DIR)
        return 2

    now = dt.datetime.now(dt.timezone.utc)
    since = now - dt.timedelta(days=args.days)

    by = {}
    for r in rows:
        if args.project and args.project not in r['projects']:
            continue
        by.setdefault(r['project'], []).append(r)
    if not by:
        print('没有任何项目匹配 ' + args.project)
        return 2

    print('收敛账 · 窗口 %.0f 天 · 截至 %s' % (args.days, now.astimezone().strftime('%Y-%m-%d %H:%M')))
    print('口径：未结=状态不是完成/已取消；净减=关闭-新增（负数=往后退）；回潮=被驳回重做')
    print('')

    total_open = total_add = total_done = total_rework = 0
    lines = []
    for proj, rs in by.items():
        open_ = [r for r in rs if r['status'] not in (DONE, KILLED)]
        add = [r for r in rs if r['created'] and r['created'] >= since]
        closed = [r for r in rs if r['status'] == DONE and r['updated'] and r['updated'] >= since]
        rework = [r for r in rs if r['reject'] and r['updated'] and r['updated'] >= since]
        net = len(closed) - len(add)
        total_open += len(open_)
        total_add += len(add)
        total_done += len(closed)
        total_rework += len(rework)
        # 拖最久：更新最老的未结
        stale = sorted([r for r in open_ if r['updated']], key=lambda r: r['updated'])[:3]
        lines.append((net, proj, len(open_), len(add), len(closed), len(rework), stale))

    lines.sort(key=lambda x: (-x[2], x[0]))
    print('%-22s %6s %6s %6s %6s %6s' % ('项目', '未结', '新增', '关闭', '净减', '回潮'))
    for net, proj, nopen, nadd, ndone, nrew, _stale in lines:
        flag = '  ← 在后退' if net < 0 else ''
        print('%-22s %6d %6d %6d %+6d %6d%s' % (proj[:22], nopen, nadd, ndone, net, nrew, flag))

    print('')
    print('合计：未结 %d · 窗口内新增 %d · 关闭 %d · 净减 %+d · 回潮 %d'
          % (total_open, total_add, total_done, total_done - total_add, total_rework))
    # 关闭率 = 关掉的 / 这轮碰过的（关掉 + 新增）—— 只用来判断"是在收敛还是在增殖"
    if total_add + total_done:
        print('窗口内关闭率：%d/%d = %s（<50%% = 新长的比修掉的多，谈不上收敛）'
              % (total_done, total_add + total_done, pct(total_done, total_add + total_done)))

    # 拖最久的 5 条（全库）—— "没人碰"比"做不完"更该先看
    allopen = [r for r in rows
               if r['status'] not in (DONE, KILLED)
               and (not args.project or args.project in r['projects'])
               and r['updated']]
    allopen.sort(key=lambda r: r['updated'])
    if allopen:
        print('')
        print('拖最久的 5 条（按最后更新时间；"没人碰"比"做不完"更该先看）：')
        for r in allopen[:5]:
            age = (now - r['updated']).days
            print('  %4d 天没动 · %-12s %s  %s' % (age, r['project'][:12], r['id'][:44], r['status']))
    return 0


if __name__ == '__main__':
    sys.exit(main())
