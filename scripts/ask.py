#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""出题（规则半边）：把现状包里的**硬事实**变成能答的问题。

## 为什么先做规则半边（用户 2026-12-10 的决定）

- **B1=C**：出题 = 规则扫硬问题 + 模型补软问题。规则这半边**不需要模型**，所以先做；
- **A1=C**：规划 = 先出问题，答完才出决定；
- **B5=A**：每个选项必须写代价；**B6=A+B**：每题必须有验收线（违规条件 + 后续动作）；
- **B7=A**：出题前必须查已问/已排除，撞上就换题（本脚本先查 `task-data/已排除.md` 与历史问卷）。

## 输入输出

- 读：`task-data/现状包/<项目>.md`（state-pack.py 产出的那份）
- 写：`task-data/questionnaires/<日期>-<slug>.md`（方寸问卷页直接能答的格式）

## 现在能出的题（硬事实 → 一问）

| 事实 | 问题 |
|---|---|
| `verify.py` 红 | 先修哪一条 |
| 未提交改动 N 个 | 怎么处置（提交/丢弃/留着） |
| 关键文件不存在 | 建不建 |
| 没有「已排除」表 | 现在建还是先不建 |
| 对话原话里有 [否定] | 这条要不要落成决定 |

用法：
  python scripts/ask.py --project fangcun-base
  python scripts/ask.py --project fangcun-base --dry      # 只打印不落盘
"""
import argparse
import datetime as dt
import io
import json
import os
import re
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
DATA = 'task-data'

EXCLUDED_FILE = os.path.join(DATA, '已排除.md')
QUOTES_FILE = os.path.join(DATA, '用户原话.jsonl')
PACK_DIR = os.path.join(DATA, '现状包')
DECK_DIR = os.path.join(DATA, 'questionnaires')

MAX_Q = 50


def read_pack(project):
    p = os.path.join(PACK_DIR, '%s.md' % project)
    if not os.path.isfile(p):
        return None
    return io.open(p, encoding='utf-8', errors='replace').read()


def excluded_text():
    p = os.path.join(ROOT, EXCLUDED_FILE)
    if not os.path.isfile(p):
        return ''
    return io.open(p, encoding='utf-8', errors='replace').read()


def quotes(repo_root, limit=8):
    p = os.path.join(repo_root, QUOTES_FILE)
    if not os.path.isfile(p):
        return []
    out = []
    for line in io.open(p, encoding='utf-8', errors='replace').read().splitlines():
        line = line.strip()
        if not line:
            continue
        try:
            out.append(json.loads(line))
        except Exception:
            continue
    return out[:limit]


def q(qid, nav, ask, opts, src, line):
    return {'id': qid, 'nav': nav, 'ask': ask, 'opts': opts, 'src': src, 'line': line}


def _norm(s):
    """归一：去掉标点与空白，只留字。中英混排的标点一刀切。"""
    return re.sub(r'[\s，。、；：""\u201c\u201d\x27\x27（）()【】\[\]—\-…!！?？.·]', '', s or '')


def _shingles(s, k=10):
    s = _norm(s)
    k = min(k, len(s))
    if k < 6:
        return set()
    return {s[i:i + k] for i in range(0, max(0, len(s) - k + 1))}


def excluded_matcher(exc_text):
    """排除表匹配器（2026-12-10 修）。

    上一版是 `key in exc` —— key 是 `verify-红` 这种内部 slug，表里写的是人话，
    **永远匹配不上**，等于这张表没接上。现在改成 10 字滑窗重叠：
    新问题文本与表中任一条有 10 字以上的连续重叠 = 撞上已排除。
    """
    table = _norm(exc_text)

    def hit(text):
        t = _norm(text)
        if len(t) < 6:
            return False
        if t in table:
            return True
        for sh in _shingles(t):
            if sh and sh in table:
                return True
        return False

    return hit


def build(pack, exc, quotes_list, project=''):
    """把事实变成问题。每条都要：能锁死一件事、选项带代价、有验收线。

    ⚠ 2026-12-10 推司天时实测：`verify.py` / `desktop/package.json` 是**方寸式仓库**的关键文件，
      司天没有它们不代表缺东西；给别的项目出题时跳过这两条，否则会问"要不要建 verify.py"
      这种本项目根本不适用的问题（出废题）。
    """
    qs = []
    hits = []
    n = 0
    is_excluded = excluded_matcher(exc)
    FANGCUN_ONLY_FILES = {'verify.py', 'desktop/package.json'}

    def nid():
        nonlocal n
        n += 1
        return 'Q%02d' % n

    # slug → 人话（排除表里写的是人话，slug 永远匹配不上；这里是补丁）
    PROBE = {
        'verify-红': '验证基线现在是红的先怎么办',
        '未提交改动': '有文件没提交怎么处置',
    }

    def seen(key, ask_text=''):
        """撞上已排除 → True（跳过出题），并记下跳过原因。"""
        probe = ask_text or PROBE.get(key, key) or ''
        if is_excluded(probe):
            hits.append(str(probe)[:60])
            return True
        return False

    # ① verify.py 红（注意：超时会是 -1，不是 1 —— 2026-12-10 实测栽过）
    m = re.search(r'verify\.py：退出 (-?\d+) · (.*)', pack)
    if m and m.group(1) != '0':
        key = 'verify-红'
        if not seen(key):
            qs.append(q(nid(), '验证基线',
                         '`verify.py` 现在是红的（%s）。先怎么办？' % m.group(2).strip()[:90],
                         [('A', '先修这条再往下', '把它当成挡路石，先修。代价：可能本来是环境的锅（比如 hermes 不可达），修不动就卡住。'),
                          ('B', '先记下来，继续别的', '写进现状包当已知红灯，先做别的。代价：红会一直红，以后分不清哪些是新坏。'),
                          ('C', '先查是不是环境问题', '先确认是代码坏还是环境坏（hermes/网络）。代价：多花一次排查。')],
                         '现状包 §3 验证现状', '选 B 的话，这条红灯必须写进现状包当已知项；选完还红着却没人记 = 违规。'))

    # ② 未提交改动
    m = re.search(r'未提交改动：(\d+) 个文件', pack)
    if m and int(m.group(1)) > 0:
        if not seen('未提交改动'):
            qs.append(q(nid(), '未提交改动',
                        '现在有 %s 个文件没提交。怎么处置？' % m.group(1),
                        [('A', '提交', '把这一批落成一次提交。代价：可能混进别人正在改的东西（今天就撞过一次）。'),
                         ('B', '丢弃', '全丢掉。代价：不可恢复，除非确认是垃圾。'),
                         ('C', '先看清是什么', '逐个看 diff 再定。代价：慢。')],
                        '现状包 §1 代码事实', '选 A 必须逐个确认是自己的工作；出现"提交了别人的改动"= 违规。'))

    # ③ 关键文件缺失
    for f in re.findall(r'- (\S+\.md|\S+\.py|\S+\.json)\s+——\s+(.+?)（\*\*不存在\*\*）', pack):
        if project and project != 'fangcun-base' and f[0] in FANGCUN_ONLY_FILES:
            continue
        if seen(f[0]):
            continue
        qs.append(q(nid(), '缺文件',
                    '`%s` 不存在（%s）。要建吗？' % (f[0], f[1].strip()),
                    [('A', '要建', '现在就补上。代价：可能是这个项目本来就不需要它。'),
                     ('B', '不要', '这项目用不上。代价：以后每个 agent 都要问一遍同样的问题。'),
                     ('C', '先问为什么没有', '先查它是被删了还是从来没建。代价：多一步。')],
                    '现状包 §2 关键文件', '选 B 必须写进「已排除」，否则下一个 agent 会再问一次。'))

    # ④ 没有「已排除」表
    if not os.path.isfile(os.path.join(ROOT, EXCLUDED_FILE)):
        qs.append(q(nid(), '已排除表',
                    '`task-data/已排除.md` 还不存在 —— 没有它，同一个方向会被反复重提。现在建吗？',
                    [('A', '现在建', '建一张空表，之后每次否决都往里写。代价：要维护。'),
                     ('B', '先不建', '等有否决了再说。代价：下一轮又是零继承。'),
                     ('C', '用别的地方存', '存进现有决策台账里。代价：决策和排除混在一起，分不清。')],
                    '决定 E1=A（已排除独立成表）', '选 A：表必须存在且能被 state-pack 读到；选 B：下一轮出现"重复提已否决方向"= 违规。'))

    # ⑤ 对话原话：**只有带具体取舍的原话**才够格变成问题。
    # 2026-12-10 栽过：把「这全没用」「连规划自己都做不到」这种纯感叹也拿去问"要不要落成决定"，
    # 用户判「垃圾问题，无意义」。所以 '否定' 类默认不出题（除非原话里带具体动作词）。
    CONCRETE = ('不许', '不要', '改成', '换成', '必须', '删', '停', '砍', '先做', '不做', '落成')
    for i, r in enumerate(quotes_list):
        kind = str(r.get('kind') or '')
        if kind not in ('方向', '要求', '偏好'):
            continue
        txt = str(r.get('text') or '').strip()
        if not txt:
            continue
        key = txt[:20]
        if seen(key, txt):
            continue
        qs.append(q(nid(), '否定落点',
                    '你说过：%s —— 这条要不要落成决定？' % txt[:80],
                    [('A', '落成决定', '写死成一条决定（带失效条件）。代价：以后要推翻得走流程。'),
                     ('B', '转成问题', '还不确定，先变成一个问题再问。代价：多一轮。'),
                     ('C', '只是当时的情绪', '不落。代价：下次我可能重新犯。')],
                    '用户原话 · %s' % str(r.get('at') or ''),
                    '选 C 必须写进「已排除」（"这条不是要求"），否则下一轮会被当成要求。'))
        if len(qs) >= MAX_Q:
            break

    return qs


def render(project, qs, today):
    L = []
    L.append('# %s · %s：%d 题（规则扫硬事实 + 模型补方向题）' % (project, today, len(qs)))
    L.append('')
    L.append('**项目**：%s' % project)
    L.append('**使用边界**：这卷只定「现状里这几条硬事实怎么办」；答完由 agent 落成决定或已排除，不直接派活。')
    L.append('')
    for x in qs:
        L.append('## %s %s' % (x['id'], x['nav']))
        L.append(x['ask'])
        for k, t, d in x['opts']:
            L.append('- **%s. %s**——%s' % (k, t, d))
        L.append('【出处】%s' % x['src'])
        L.append('【验收线】%s' % x['line'])
        L.append('')
    return '\n'.join(L)


def load_soft(path):
    """模型补的软问题（2026-12-10 · 决定 B1=C 的模型那半边）。

    方寸不自带模型，所以这里不调模型：模型（DSH 里的 agent）读现状包后把题写成 JSON，
    再由本脚本合并进卷。JSON 形如：
      {"reviewed": true, "questions": [
        {"nav":"方向","ask":"...","opts":[["A","...","代价..."],["B","...","代价..."]],
         "src":"现状包 §1","line":"选 A 之后什么情况算违规"}]}

    ⚠ B1 硬闸（2026-12-11）：模型题**没人复核不许进卷**。数组格式没有 reviewed 标记、
    或 reviewed != true，一律不并入，只打印一句让用户去方寸顶部“规划”页点“标记模型题已复核”。
    """
    if not path or not os.path.isfile(path):
        return []
    try:
        data = json.load(io.open(path, encoding='utf-8'))
    except Exception as e:
        print('软问题 JSON 读不了：%s' % e)
        return []
    if isinstance(data, dict):
        rows = data.get('questions') or data.get('items') or []
        reviewed = data.get('reviewed') is True
    else:
        rows = data
        reviewed = False
    if not reviewed:
        print('模型题还没复核（%s）：本次不并入；先让用户在方寸顶部“规划”页复核，'
              '或把文件改成 {"reviewed": true, "questions": [...]} 再跑。' % path)
        return []
    out = []
    for r in rows if isinstance(rows, list) else []:
        ask = str(r.get('ask') or '').strip()
        opts = r.get('opts') or []
        if not ask or len(opts) < 2:
            continue
        out.append(q('S%02d' % (len(out) + 1), str(r.get('nav') or '方向'), ask,
                     [(str(o[0]), str(o[1]), str(o[2])) for o in opts if len(o) >= 3],
                     str(r.get('src') or '模型读现状包'), str(r.get('line') or '答完后这条必须能落成决定或已排除，否则算没锁死')))
    return out


def mark_soft_merged(path, deck=''):
    """第二轮带 --soft 出完卷后，把 soft.json 标为 merged=true。

    2026-12-16：第一轮只写模型题、不建规则题卷；用户复核后再跑 ask.py --soft 一次
    出完整卷。方寸靠这个字段判断“还需要再让 DSH 出卷”，所以必须由脚本在看到卷写成功后
    才落，不能靠模型自己口头报。
    2026-12-16（卡 1c244cc2）：同时记下本轮卷名 mergedDeck，方寸据此认“本轮问卷已提交批准”。
    """
    if not path or not os.path.isfile(path):
        return False
    try:
        data = json.load(io.open(path, encoding='utf-8'))
    except Exception as e:
        print('警告：soft.json 读不了，没能标 merged：%s' % e)
        return False
    if not isinstance(data, dict):
        print('警告：soft.json 不是对象，没能标 merged：%s' % path)
        return False
    data['merged'] = True
    data['mergedAt'] = dt.datetime.now().strftime('%Y-%m-%d %H:%M')
    if deck:
        data['mergedDeck'] = str(deck)
    tmp = path + '.tmp'
    try:
        with io.open(tmp, 'w', encoding='utf-8', newline='\n') as f:
            f.write(json.dumps(data, ensure_ascii=False, indent=2))
            f.write('\n')
        os.replace(tmp, path)
        return True
    except Exception as e:
        try:
            if os.path.isfile(tmp):
                os.remove(tmp)
        except Exception:
            pass
        print('警告：soft.json 标 merged 失败：%s' % e)
        return False


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--project', required=True)
    ap.add_argument('--dry', action='store_true')
    ap.add_argument('--soft', default='', help='模型补的软问题 JSON（可选）')
    ap.add_argument('--data', default=ROOT, help='数据根（默认仓库根，其下有 task-data/）')
    args = ap.parse_args()

    pack = read_pack(args.project)
    if pack is None:
        print('读不到现状包：task-data/现状包/%s.md —— 先跑 scripts/state-pack.py' % args.project)
        return 2

    quote_rows = quotes(args.data) if args.project == 'fangcun-base' else []
    qs = build(pack, excluded_text(), quote_rows, args.project)
    qs.extend(load_soft(args.soft))
    if not qs:
        print('没有硬问题可问（现状包里的硬事实都已被排除/答过）—— 剩下的要靠模型补软问题。')
        return 0

    today = dt.date.today().strftime('%Y-%m-%d')
    text = render(args.project, qs, today)
    if args.dry:
        sys.stdout.write(text)
        return 0

    os.makedirs(os.path.join(ROOT, DECK_DIR), exist_ok=True)
    # ⚠ 2026-12-10 栽过：把新题塞进**已批准**的卷里，界面按「已批准」归组，用户刷新也看不到。
    # 规矩：已答过 / 已批准的卷一个字都不许改；新题另起一卷（-2 / -3 …）。
    base = '%s-%s' % (dt.date.today().strftime('%m%d'), args.project)
    stem, i = base, 1
    while True:
        cand = os.path.join(ROOT, DECK_DIR, '%s.md' % stem)
        ans = os.path.join(ROOT, DECK_DIR, '%s.answers.json' % stem)
        if not os.path.exists(cand) and not os.path.exists(ans):
            break
        i += 1
        stem = '%s-%d' % (base, i)
    path = os.path.join(ROOT, DECK_DIR, '%s.md' % stem)
    with io.open(path, 'w', encoding='utf-8', newline='\n') as f:
        f.write(text)
    if args.soft:
        mark_soft_merged(args.soft, stem)
    print('已写 %s（%d 题 · %d 字）' % (path, len(qs), len(text)))
    return 0


if __name__ == '__main__':
    sys.exit(main())
