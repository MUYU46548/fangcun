#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""判据执行器：让「决定」可以被机器验，而不是靠人点头。

## 为什么（2026-12-10 · 批次 2 后半）

7 条决定里只有 2 条能机检，其余写的是 `num:` / `str:`（「入口数量不减少」「方寸卡占多数」），
靠人判 = 又回到"我觉得行"。一条决定如果机器验不了，它就不是承诺，只是愿望。
这个脚本把 5 条变成 `cmd:`。

## 用法（每条决定一个子命令，退出 0 = 绿）

  python scripts/judge.py entries        # D-02 入口不减少（与本机基线比）
  python scripts/judge.py no-open-count  # D-03 不再拿未结数当证据
  python scripts/judge.py fangcun-share  # D-04 方寸自己的卡占多数
  python scripts/judge.py no-version     # D-05 提交里不出现版本号
  python scripts/judge.py waste          # D-06 连续废题 ≤ 2
  python scripts/judge.py baseline       # 重建 D-02 的基线（只在确认没删入口时用）
"""
import glob
import io
import json
import os
import re
import subprocess
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
DATA = os.path.join(ROOT, 'task-data')
BASELINE = os.path.join(DATA, '判据基线.json')


def git(args):
    try:
        r = subprocess.run(['git'] + args, cwd=ROOT, capture_output=True, text=True,
                           encoding='utf-8', errors='replace', timeout=60,
                           creationflags=getattr(subprocess, 'CREATE_NO_WINDOW', 0))
        return r.stdout or ''
    except Exception:
        return ''


def cards():
    """读在途卡（排除 archive / 备份），返回 [(project, status)]。"""
    out = []
    for dp, ds, fs in os.walk(DATA):
        ds[:] = [d for d in ds if d not in ('.backup', '.trash', 'archive', 'questionnaires')]
        for n in fs:
            if not n.endswith('.md') or n in ('决定.md', '已排除.md'):
                continue
            try:
                t = io.open(os.path.join(dp, n), encoding='utf-8', errors='replace').read()
            except Exception:
                continue
            st = re.search(r'^状态:\s*(.*)$', t, re.M)
            pj = re.search(r'^项目:\s*(.*)$', t, re.M)
            if not st:
                continue
            s = st.group(1).strip().strip('\'"')
            if s in ('完成', '已取消'):
                continue
            out.append(((pj.group(1).strip().strip('\'"') if pj else '(未标)'), s))
    return out


def cmd_entries():
    """D-02：界面入口数量不许减少（按 views 目录 + 导航项计数，与本机基线比）。"""
    views = sorted(glob.glob(os.path.join(ROOT, 'desktop', 'src', 'renderer', 'views', '*.vue')))
    nav = 0
    app = os.path.join(ROOT, 'desktop', 'src', 'renderer', 'App.vue')
    if os.path.isfile(app):
        t = io.open(app, encoding='utf-8', errors='replace').read()
        nav = len(re.findall(r"id:\s*'[a-z-]+'", t))
    now = {'views': len(views), 'nav': nav}
    base = None
    if os.path.isfile(BASELINE):
        try:
            base = json.load(io.open(BASELINE, encoding='utf-8')).get('entries')
        except Exception:
            base = None
    if not base or not base.get('views'):
        return 'green', '没有基线，已按当前记为基线：%s' % now, True
    bad = [k for k in ('views', 'nav') if now.get(k, 0) < base.get(k, 0)]
    return ('red' if bad else 'green'), '基线 %s → 现在 %s%s' % (base, now, ('· 减少：' + ','.join(bad)) if bad else ''), False


def cmd_no_open_count():
    """D-03：提交信息里不再出现「未结 N 张」作为进展证据。"""
    log = git(['log', '-20', '--pretty=%s'])
    hits = [l for l in log.splitlines() if '未结' in l]
    return ('red' if hits else 'green'), '最近 20 条提交里提到「未结」：%d 条' % len(hits), False


def cmd_fangcun_share():
    """D-04：方寸自己的在途卡占多数。"""
    rows = cards()
    if not rows:
        return 'red', '读不到卡', False
    from collections import Counter
    c = Counter(p for p, _ in rows)
    top, n = c.most_common(1)[0]
    return ('green' if top == 'fangcun-base' else 'red'), \
        '在途 %d 张，最多的是 %s（%d 张）' % (len(rows), top, n), False


def cmd_no_version():
    """D-05：提交信息里不出现版本号（版本不算进展）。"""
    log = git(['log', '-15', '--pretty=%s'])
    hits = [l for l in log.splitlines() if re.search(r'\b0\.\d+\.\d+\b', l)]
    return ('red' if hits else 'green'), '最近 15 条提交里带版本号：%d 条' % len(hits), False


def cmd_waste():
    """D-06：同一卷里连续被判「废题/无意义」的题不超过 2 道。"""
    worst, where = 0, ''
    for p in glob.glob(os.path.join(DATA, 'questionnaires', '*.answers.json')):
        try:
            d = json.load(io.open(p, encoding='utf-8'))
        except Exception:
            continue
        run = 0
        for qid, a in sorted(d.get('answers', {}).items()):
            txt = str(a.get('text') or '')
            bad = bool(re.search(r'废题|无意义|垃圾问题|废物问题', txt))
            run = run + 1 if bad else 0
            if run > worst:
                worst, where = run, os.path.basename(p) + ' @ ' + qid
    return ('green' if worst <= 2 else 'red'), '最长连续废题 %d（%s）' % (worst, where or '无'), False


def main():
    acts = {'entries': cmd_entries, 'no-open-count': cmd_no_open_count,
            'fangcun-share': cmd_fangcun_share, 'no-version': cmd_no_version, 'waste': cmd_waste}
    if len(sys.argv) < 2 or sys.argv[1] not in list(acts) + ['baseline']:
        print('用法：python scripts/judge.py {%s|baseline}' % '|'.join(acts))
        return 2
    if sys.argv[1] == 'baseline':
        st, note, fresh = cmd_entries()
        cur = {}
        app = os.path.join(ROOT, 'desktop', 'src', 'renderer', 'App.vue')
        cur['views'] = len(glob.glob(os.path.join(ROOT, 'desktop', 'src', 'renderer', 'views', '*.vue')))
        cur['nav'] = len(re.findall(r"id:\s*'[a-z-]+'", io.open(app, encoding='utf-8', errors='replace').read())) if os.path.isfile(app) else 0
        old = {}
        if os.path.isfile(BASELINE):
            try:
                old = json.load(io.open(BASELINE, encoding='utf-8'))
            except Exception:
                old = {}
        old['entries'] = cur
        io.open(BASELINE, 'w', encoding='utf-8', newline='\n').write(json.dumps(old, ensure_ascii=False, indent=2) + '\n')
        print('基线已写：%s' % cur)
        return 0
    st, note, fresh = acts[sys.argv[1]]()
    if fresh and sys.argv[1] == 'entries':
        cur = {'views': len(glob.glob(os.path.join(ROOT, 'desktop', 'src', 'renderer', 'views', '*.vue')))}
        app = os.path.join(ROOT, 'desktop', 'src', 'renderer', 'App.vue')
        if os.path.isfile(app):
            cur['nav'] = len(re.findall(r"id:\s*'[a-z-]+'", io.open(app, encoding='utf-8', errors='replace').read()))
        io.open(BASELINE, 'w', encoding='utf-8', newline='\n').write(json.dumps({'entries': cur}, ensure_ascii=False, indent=2) + '\n')
    print('[%s] %s' % ('GREEN' if st == 'green' else 'RED', note))
    return 0 if st == 'green' else 1


if __name__ == '__main__':
    sys.exit(main())
