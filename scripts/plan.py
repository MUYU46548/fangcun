#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""规划 = 砍 / 做 / 验 三行（2026-12-10 · 用户：「阶段卡本身是没用的东西」「这全没用」）

不再有阶段卡、不再有两问、不再有冻结/提成。规划就是这个项目**现在**该干的三件事，
全部从现有数据算出来 —— 不调模型、不问用户、不需要 restate。

  python scripts/plan.py fangcun-base

输出三段：
  ① 砍：>30 天没动 / 没有判据 / 标题重复 / 驳回没写理由 —— 逐条 id + 一句为什么
  ② 做：剩下里挑 3 件（高优先级 > 卡最久 > 有判据）
  ③ 验：那 3 件各自的判据原文；没有判据的明说「先补判据，不许开工」

只读，不改任何卡。
"""
import os
import re
import sys
import datetime as dt
from collections import Counter

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
TASK_DIR = os.path.join(ROOT, 'task-data')

DONE = ('完成', '已取消')
CRIT = re.compile(r'(cmd|num|str|file)\s*[:：]')


def fm(text):
    if not text.startswith('---'):
        return {}
    end = text.find('\n---', 3)
    if end < 0:
        return {}
    out = {}
    for line in text[3:end].splitlines():
        m = re.match(r'^([\w\u4e00-\u9fa5-]+):\s*(.*)$', line)
        if m:
            out[m.group(1)] = m.group(2).strip().strip("'\"")
    return out


def ptime(s):
    s = str(s or '').strip().strip("'\"")
    if not s:
        return None
    try:
        if s.endswith('Z'):
            s = s[:-1] + '+00:00'
        d = dt.datetime.fromisoformat(s)
        return d if d.tzinfo else d.replace(tzinfo=dt.timezone.utc)
    except Exception:
        return None


def norm(title):
    return re.sub(r'[\s\-—_·:：()（）\[\]【】]', '', title or '').lower()


def load(project):
    rows = []
    for dirpath, dirs, files in os.walk(TASK_DIR):
        dirs[:] = [d for d in dirs if d not in ('.backup', '.trash', 'archive')]
        for n in files:
            if not n.endswith('.md'):
                continue
            p = os.path.join(dirpath, n)
            try:
                t = open(p, encoding='utf-8').read()
            except Exception:
                continue
            d = fm(t)
            if not d.get('状态'):
                continue
            if (d.get('项目') or '').strip() != project:
                continue
            st = d['状态'].strip()
            if st in DONE:
                continue
            body = t[t.find('\n---', 3) + 4:] if t.startswith('---') else t
            rows.append({
                'id': d.get('id') or os.path.splitext(n)[0],
                'title': d.get('标题') or d.get('title') or '',
                'status': st,
                'prio': d.get('优先级') or '',
                'updated': ptime(d.get('更新')),
                'created': ptime(d.get('创建')),
                'reject': (d.get('驳回理由') or '').strip(),
                'crit': [l.strip() for l in body.splitlines() if CRIT.search(l)][:4],
                'body': body,
            })
    return rows


def main():
    if len(sys.argv) < 2:
        print('用法: python scripts/plan.py <项目id>')
        return 2
    project = sys.argv[1].strip()
    rows = load(project)
    if not rows:
        print('这个项目没有未结卡：' + project)
        return 1

    now = dt.datetime.now(dt.timezone.utc)
    title_count = Counter(norm(r['title']) for r in rows)

    cut, keep = [], []
    for r in rows:
        age = (now - r['updated']).days if r['updated'] else None
        reasons = []
        if age is None:
            reasons.append('没有更新时间（不知道停在哪）')
        elif age > 30:
            reasons.append('%d 天没人碰' % age)
        if not r['crit']:
            reasons.append('没有判据（cmd/num/str/file 一条都没有）')
        if title_count[norm(r['title'])] > 1:
            reasons.append('标题跟另一张重复')
        if r['reject'] and not r['crit']:
            reasons.append('驳回过、也没判据')
        (cut if reasons else keep).append((r, reasons))

    prio_rank = {'高': 0, '中': 1, '低': 2}
    # ② 只按"有判据 > 高优先级 > 卡得久"排**候选**，前 10 摆出来给人点 3 件。
    # ⚠ 2026-12-10 第一版直接自动选 3 件，选出的头名是「打包 0.9.15」—— 用户当场说
    # 「我不需要机器上跑的版本多新，我只知道最新的也很烂」。**排序没有资格替人决定做什么**，
    # 所以改成：脚本只负责把候选和判据摆齐，做哪三件由人点一句。
    keep.sort(key=lambda x: (0 if x[0]['crit'] else 1,
                             prio_rank.get(x[0]['prio'], 1),
                             -((x[0]['updated'] or x[0]['created'] or now).timestamp())))

    print('项目 %s · 未结 %d 张' % (project, len(rows)))
    print('')
    print('① 砍（%d 张）—— 下面这些现在就不该占位置' % len(cut))
    for r, reasons in cut[:25]:
        print('   %-46s %s' % (r['id'][:46], '；'.join(reasons)))
    if len(cut) > 25:
        print('   ……还有 %d 张' % (len(cut) - 25))
    print('')
    print('② 候选（%d 张）—— 你点哪 3 件，我就开工' % len(keep))
    for r, _ in keep[:10]:
        has = '有判据' if r['crit'] else '无判据'
        print('   %-46s [%s] %-8s %s' % (r['id'][:46], r['prio'] or '-', has, r['title'][:34]))
    print('')
    print('③ 验（点中的那几件，各自怎么算做完 —— 没有判据的先补一条，不许开工）')
    for r, _ in keep[:10]:
        if r['crit']:
            print('   %-46s %s' % (r['id'][:46], r['crit'][0][:90]))
        else:
            print('   %-46s 没有判据 → 先补 cmd/num/str/file' % r['id'][:46])
    print('')
    print('（砍=移「已取消」或并卡；做=这三件之外的先别碰；验=判据不绿不算做完）')
    return 0


if __name__ == '__main__':
    sys.exit(main())
