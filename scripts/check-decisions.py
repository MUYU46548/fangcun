#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""决定验收（执行闭环的第一半）：跑决定里的判据，记兑现，算兑现率。

## 为什么（2026-12-10 的路线 D · 批次 2）

- **D 决定=承诺**（D6=A）：一条决定只有两种归宿 —— 兑现 / 被显式推翻。没有第三种。
- **S02=A**：批次 1 之后先做执行闭环。
- 兑现率 = 最近 N 条**可机检**决定里，判据跑绿的比例。**这是唯一能证明「决定不是日记」的数。**

## 口径（宁缺毋滥）

- 只认 `cmd:` 与 `file:` —— 它们能当场跑出来；`num:` / `str:` 记「待人工」，不计入分母。
- `cmd:` 跑完看退出码：0 = 绿。命令原样执行，不拼 shell。
- 每次跑完追加一行到 `task-data/决定-兑现.jsonl`（只追加，不改写）。
- **不许**为了让数好看把 `num:` 当绿。

用法：
  python scripts/check-decisions.py            # 跑一遍并记档
  python scripts/check-decisions.py --dry      # 只打印，不记档
  python scripts/check-decisions.py --project sitian   # 只看司天的决定
  python scripts/check-decisions.py --window 10
"""
import argparse
import datetime as dt
import io
import json
import os
import re
import subprocess
import sys

# Windows 控制台默认 GBK：下面会打 ✅/👤 这类图标，不转 UTF-8 会直接
# UnicodeEncodeError 崩掉（2026-12-13 实测）。只影响输出，不影响判定。
if hasattr(sys.stdout, 'reconfigure'):
    sys.stdout.reconfigure(encoding='utf-8')

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
DECISIONS = os.path.join('task-data', '决定.md')
LEDGER = os.path.join('task-data', '决定-兑现.jsonl')

# 判据写法有两种：`cmd: 命令` 和 `num:` 描述 —— 冒号可能被反引号包住，两种都要认
JUDGE = re.compile(r'`?(cmd|file|num|str):`?\s*([^`；;]+)')


def parse(path):
    """把 决定.md 切成一条条：id / 标题 / 判据列表。"""
    p = os.path.join(ROOT, path)
    if not os.path.isfile(p):
        return []
    text = io.open(p, encoding='utf-8', errors='replace').read()
    blocks = re.split(r'\n(?=## )', text)
    out = []
    for b in blocks:
        m = re.search(r'^## (D-\d{8}-\d+)\s*·\s*(.+)$', b, re.M)
        if not m:
            continue
        judges = []
        jm = re.search(r'^-\s*\*\*怎么验\*\*[：:]\s*(.+)$', b, re.M)
        if jm:
            for kind, body in JUDGE.findall(jm.group(1)):
                judges.append((kind, body.strip()))
        # 项目字段（2026-12-11 加）：旧条目没写 = fangcun-base（它们本来就是方寸自己的）
        pm = re.search(r'^-\s*\*\*项目\*\*[：:]\s*(\S+)', b, re.M)
        project = pm.group(1).strip() if pm else 'fangcun-base'
        out.append({'id': m.group(1), 'title': m.group(2).strip(),
                    'project': project, 'judges': judges})
    return out


def run_judge(decision_id, kind, body, dry):
    if kind == 'file':
        parts = body.split()
        if not parts:
            return 'manual', '待人工（file: 没写路径）'
        target = parts[0].strip().rstrip('`')
        ok = os.path.exists(os.path.join(ROOT, target))
        return ('green' if ok else 'red'), ('存在' if ok else '不存在：%s' % target)
    if kind == 'cmd':
        cmd = body.strip().rstrip('`')
        if dry:
            return 'skip', '（dry）%s' % cmd[:60]
        try:
            r = subprocess.run(cmd, cwd=ROOT, shell=True, capture_output=True, text=True,
                               encoding='utf-8', errors='replace', timeout=900,
                               creationflags=getattr(subprocess, 'CREATE_NO_WINDOW', 0))
            tail = [l for l in ((r.stdout or '') + (r.stderr or '')).splitlines() if l.strip()][-1:]
            return ('green' if r.returncode == 0 else 'red'), '退出 %d · %s' % (r.returncode, (tail[0] if tail else '')[:90])
        except subprocess.TimeoutExpired:
            return 'red', '超时'
        except Exception as e:
            return 'red', '跑不起来：%s' % e
    return 'manual', '待人工（%s: %s）' % (kind, body[:60])


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--dry', action='store_true')
    ap.add_argument('--window', type=int, default=10)
    ap.add_argument('--project', default='', help='只看这个项目（缺省=全部）')
    args = ap.parse_args()

    all_rows = parse(DECISIONS)
    rows = [r for r in all_rows if not args.project or r['project'] == args.project]
    if not rows:
        print('没读到决定：%s（项目=%s）' % (DECISIONS, args.project or '全部'))
        return 2

    results, machine, green = [], 0, 0
    print('决定验收 · %s%s' % (dt.datetime.now().strftime('%Y-%m-%d %H:%M'),
                              (' · 项目 %s' % args.project) if args.project else ''))
    print('')
    for d in rows:
        hits = []
        for kind, body in d['judges']:
            state, note = run_judge(d['id'], kind, body, args.dry)
            hits.append((kind, state, note))
            if state in ('green', 'red'):
                machine += 1
                if state == 'green':
                    green += 1
        icon = {'green': '✅', 'red': '❌', 'manual': '👤', 'skip': '⏭' }
        state = 'green' if any(h[1] == 'green' for h in hits) and not any(h[1] == 'red' for h in hits) else (
            'red' if any(h[1] == 'red' for h in hits) else 'manual')
        print('%s %-16s [%-7s] %s' % (icon.get(state, '?'), d['id'], d['project'], d['title'][:30]))
        for kind, st, note in hits:
            print('      %-6s %-7s %s' % (kind + ':', st, note[:96]))
        results.append({'at': dt.datetime.now().isoformat(timespec='seconds'), 'id': d['id'],
                        'project': d['project'], 'state': state,
                        'judges': [{'kind': k, 'state': s, 'note': n} for k, s, n in hits]})
    print('')
    rate = ('%.0f%%' % (100.0 * green / machine)) if machine else '—'
    print('可机检判据：%d 条 · 绿 %d · 兑现率 %s' % (machine, green, rate))
    print('（num:/str: 判据记「待人工」，不计入分母 —— 宁可数小，不许把人工算成绿）')

    if not args.dry:
        with io.open(os.path.join(ROOT, LEDGER), 'a', encoding='utf-8', newline='\n') as f:
            for r in results:
                f.write(json.dumps(r, ensure_ascii=False) + '\n')
        print('已追加 %d 条到 %s' % (len(results), LEDGER))
    return 0


if __name__ == '__main__':
    sys.exit(main())
