#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""现状包：给模型出题用的「项目真实现状」。

## ⚠ 这不是 `scripts/brief.py`

`brief.py`（485 行）是 2026-11-16 的「开工口」，治的是"没有记忆"。2026-12-10 我误把它
当成空文件覆盖写过一次，已从 git 恢复（HEAD 里那份原样）。所以新脚本换名字，别再撞。

## 这个脚本干什么（用户 2026-12-10 的 14 条决定）

- A1=C：规划 = 先出问题，答完才出决定 —— 出问题的材料就是这份包；
- G3：模型读「真实产物」，**不是卡**（用户：「所有卡都是无关紧要的东西」，30+ 次）；
- G4=C：不限大小，但**每一段都必须指回文件/命令**，不许有"总结性感受"。

## 五段（一段都不来自卡片）

1. 代码事实：git 最近 20 提交 + 未提交文件数 + 最后一次提交时间
2. 关键文件：契约 / AGENTS / README / verify.py / package.json（行数，不抄正文）
3. 验证现状：`verify.py` 真跑（600s）+ 守卫红灯（`--guards` 才跑）
4. 用户原话：`docs/执行日志/` 里「暮雨：/用户：」开头逐字引用
5. 已排除：还没有这张表 —— 诚实写"没有"，不造假

用法：
  python scripts/state-pack.py --project fangcun-base --repo .
  python scripts/state-pack.py --project fangcun-base --repo . --out task-data/现状包/方寸.md

产出与用户原话**都写在 `task-data/`（数据根）**——用户数据不进开发源码仓库。
"""
import argparse
import datetime as dt
import io
import json
import os
import re
import subprocess
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)


def run(cmd, cwd, timeout=180):
    """跑命令；永远 UTF-8 解码（本机 locale 是 GBK，2026-12-10 刚栽过）。"""
    try:
        r = subprocess.run(cmd, cwd=cwd, capture_output=True, text=True,
                           encoding='utf-8', errors='replace', timeout=timeout,
                           creationflags=getattr(subprocess, 'CREATE_NO_WINDOW', 0))
        return r.returncode, (r.stdout or '') + (r.stderr or '')
    except subprocess.TimeoutExpired:
        return -1, '超时（%ds）' % timeout
    except Exception as e:
        return -1, '跑不起来：%s' % e


def git_facts(repo, n=20):
    out = []
    code, t = run(['git', 'log', '-%d' % n, '--pretty=%h|%ad|%s', '--date=short'], repo)
    if code == 0:
        out.append('最近 %d 条提交：' % n)
        for line in t.splitlines()[:n]:
            parts = line.split('|', 2)
            if len(parts) == 3:
                out.append('  - %s  %s  %s' % (parts[0], parts[1], parts[2][:80]))
    else:
        out.append('读不到 git log：%s' % t.strip()[:120])
    code, t = run(['git', 'status', '--porcelain'], repo)
    dirty = [l for l in t.splitlines() if l.strip()] if code == 0 else []
    out.append('未提交改动：%d 个文件' % len(dirty))
    for l in dirty[:10]:
        out.append('  - %s' % l[:100])
    code, t = run(['git', 'log', '-1', '--pretty=%ad', '--date=iso'], repo)
    out.append('最后一次提交：%s' % (t.strip()[:19] if code == 0 else '?'))
    return out


KEY_FILES = [
    ('立项契约.md', '项目终态 / 验收线 / 不要什么'),
    ('AGENTS.md', 'agent 操作规矩'),
    ('README.md', '对外说明'),
    ('verify.py', '数据层回归基线'),
    ('desktop/package.json', '版本号真源'),
]


def key_files(repo):
    out = []
    for rel, why in KEY_FILES:
        p = os.path.join(repo, rel)
        if os.path.isfile(p):
            try:
                n = sum(1 for _ in io.open(p, encoding='utf-8', errors='replace'))
            except Exception:
                n = -1
            out.append('  - %-28s %5d 行  %s' % (rel, n, why))
        else:
            out.append('  - %-28s   ——   %s（**不存在**）' % (rel, why))
    return out


def verify_state(repo, guards=False):
    out = []
    code, t = run([sys.executable, 'verify.py'], repo, timeout=600)
    tail = [l for l in t.splitlines() if l.strip()][-2:]
    out.append('verify.py：退出 %d · %s' % (code, ' / '.join(tail)[:160]))
    if not guards:
        out.append('守卫：**未跑**（加 `--guards` 才跑；42 条串跑 10 分钟以上，现状包会超时）')
        return out
    tdir = os.path.join(repo, 'scripts', 'test')
    if os.path.isdir(tdir):
        gl = sorted(f for f in os.listdir(tdir) if f.startswith('check-') and f.endswith(('.cjs', '.py')))
        red = []
        for g in gl:
            cmd = ['node', os.path.join('scripts', 'test', g)] if g.endswith('.cjs') else [sys.executable, os.path.join('scripts', 'test', g)]
            c, o = run(cmd, repo, timeout=60)
            if c != 0:
                bad = [l for l in o.splitlines() if l.startswith('FAIL')]
                red.append('%s —— %s' % (g, (bad[0][:100] if bad else ('超时' if c == -1 else '退出 %d' % c))))
        out.append('守卫：%d 条里 **%d 条红**' % (len(gl), len(red)))
        for r in red:
            out.append('  - %s' % r)
    return out


QUOTE = re.compile(r'^[>*\-\s]*[*"\u201c「]?(暮雨|用户|暮雨老师)[\u201d」]?\s*[:：]\s*(.+)$')

# 用户数据一律进**数据根**（`task-data/`），不进开发源码仓库。
# 2026-12-10 用户原话：「入库？那种东西属于用户数据，根本不该进开发源码仓库。」
# 方寸的既有规矩也是这条：task-data 与代码分割，任务内容永不入 git。
DATA_DIR = 'task-data'
QUOTES_FILE = os.path.join(DATA_DIR, '用户原话.jsonl')
PACK_DIR = os.path.join(DATA_DIR, '现状包')


def load_quotes(repo, days=21, limit=30):
    """对话原话（2026-12-10 新增）：今天的骂在 DSH 对话里，日志里抓不到。

    `docs/用户原话.jsonl` 一行一条：{at, kind, topic, text, src, by}。
    只读；没有这个文件就明说"没有"，不假装日志那 2 条就是全部。
    """
    p = os.path.join(repo, QUOTES_FILE)
    if not os.path.isfile(p):
        return ['（没有 `%s` —— 对话原话这条通道还没建）' % QUOTES_FILE.replace(os.sep, '/')]
    cutoff = dt.datetime.now() - dt.timedelta(days=days)
    rows = []
    for line in io.open(p, encoding='utf-8', errors='replace').read().splitlines():
        line = line.strip()
        if not line:
            continue
        try:
            r = json.loads(line)
        except Exception:
            continue
        at = str(r.get('at') or '')[:10]
        try:
            d = dt.datetime.strptime(at, '%Y-%m-%d')
        except Exception:
            d = None
        if d and d < cutoff:
            continue
        rows.append((at, str(r.get('kind') or ''), str(r.get('topic') or ''), str(r.get('text') or '')))
    if not rows:
        return ['（%d 天内没有对话原话记录）' % days]
    rows.sort(key=lambda x: x[0], reverse=True)
    out = []
    for at, kind, topic, text in rows[:limit]:
        out.append('  - %s · [%s] %s\n    %s' % (at, kind or '-', topic, text))
    return out


def user_quotes(repo, days=21, limit=30):
    """从 docs/执行日志 里抓用户原话（逐字，不摘要）。"""
    d = os.path.join(repo, 'docs', '执行日志')
    if not os.path.isdir(d):
        return ['（没有 docs/执行日志 目录）']
    cutoff = dt.datetime.now() - dt.timedelta(days=days)
    hits = []
    for n in os.listdir(d):
        if not n.endswith('.md'):
            continue
        p = os.path.join(d, n)
        try:
            mt = dt.datetime.fromtimestamp(os.path.getmtime(p))
            if mt < cutoff:
                continue
            lines = io.open(p, encoding='utf-8', errors='replace').read().splitlines()
        except Exception:
            continue
        for i, l in enumerate(lines):
            m = QUOTE.match(l.strip())
            if m:
                txt = m.group(2).strip().strip('"“”')
                if len(txt) > 8:
                    hits.append((mt, n, i + 1, txt[:300]))
    hits.sort(key=lambda x: x[0], reverse=True)
    if not hits:
        return ['（%d 天内没有抓到「暮雨：/用户：」开头的原话）' % days,
                '**已知短板**：今天的骂在 DSH 对话里，不在日志里 —— 需要一条「原话进包」的通道。']
    out = []
    for mt, n, ln, txt in hits[:limit]:
        out.append('  - %s · %s:%d\n    「%s」' % (mt.strftime('%Y-%m-%d'), n, ln, txt))
    return out


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--project', required=True)
    ap.add_argument('--repo', default=ROOT)
    ap.add_argument('--out', default='')
    ap.add_argument('--days', type=int, default=21)
    ap.add_argument('--guards', action='store_true', help='跑守卫（慢，10 分钟+）')
    args = ap.parse_args()
    repo = os.path.abspath(args.repo)

    L = []
    L.append('# 现状包 · %s' % args.project)
    L.append('')
    L.append('> 生成于 %s · 仓库 `%s`' % (dt.datetime.now().strftime('%Y-%m-%d %H:%M'), repo))
    L.append('> **这份包里没有一张卡。** 卡的定位是 AI 自己的记事本（2026-12-10 决定 H1），不是规划的输入。')
    L.append('')
    L.append('## 1. 代码事实（`git`）')
    L.extend(git_facts(repo))
    L.append('')
    L.append('## 2. 关键文件')
    L.extend(key_files(repo))
    L.append('')
    L.append('## 3. 验证现状（跑出来的，不是记下的）')
    L.extend(verify_state(repo, args.guards))
    L.append('')
    L.append('## 4a. 用户原话 · 对话（最近 %d 天，逐字）' % args.days)
    L.extend(load_quotes(repo, args.days))
    L.append('')
    L.append('## 4b. 用户原话 · 日志（最近 %d 天，逐字）' % args.days)
    L.extend(user_quotes(repo, args.days))
    L.append('')
    L.append('## 5. 已排除')
    L.append('  - （还没有这张表 —— 批次 1 的交付物之一。现在不造假数据。）')
    L.append('')
    text = '\n'.join(L) + '\n'
    if args.out:
        with io.open(args.out, 'w', encoding='utf-8', newline='\n') as f:
            f.write(text)
        print('已写 %s（%d 字）' % (args.out, len(text)))
    else:
        sys.stdout.write(text)
    return 0


if __name__ == '__main__':
    sys.exit(main())
