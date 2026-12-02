#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""判据行解析（P3 的 Python 只读镜像）—— **只解析，不执行**。

为什么要有这一份：CLI / MCP 侧要能回答"这张卡上的判据到底怎么机检"，
但**绝不允许**在 Python 里再跑一遍命令或文件检查（那就是两套执行器、两套审计）。
真执行只在主进程 TS（`desktop/src/main/checks/runner.ts`）。

语法与 `desktop/src/shared/checkSpec.ts` 逐条对齐（e2e-checks 里有跨语言对拍）：

    cmd:  <命令>                          # 退出码 0 即通过（反引号包起来的命令也认）
    str:  <相对路径> 含 '<原文>'           # 引号优先；不含空格的单个词可不加引号
    num:  <相对路径> <指标> <比较> <数字>   # 指标：行数 / 条目数 / 字节数 / 字符数
    num:  <目录> 下 <扩展名> 文件数 <比较> <数字>   # 只数该目录**直接**子文件；不递归
    file: <相对路径或 glob> 存在[且含 '<原文>'][且每行含 '<原文>']

三条口径同 TS：
  ① 未知前缀（含 `human:`）→ kind=unknown，永不返回"通过"；
  ② 已知前缀但没写清 → 也 unknown，并给出可读 reason；
  ③ 原样保留 raw，结果能指回卡上的那一行。
"""
import re

CHECK_KINDS = ("cmd", "str", "num", "file")
_KIND_SET = set(CHECK_KINDS)
_QUOTES = (("'", "'"), ('"', '"'), ("`", "`"), ("“", "”"), ("『", "』"))

# `下 .md 文件数 >= 45`（与 TS 的 FILES_TAIL 对齐；`\s*` 开头是因为 body 尾部有空格、rest 已 trim）
_FILES_TAIL = re.compile(
    r"^\s*下\s+(\.[A-Za-z0-9_]+)\s+文件数\s*(>=|<=|==|!=|>|<|≥|≤|＝|=)\s*(-?\d+(?:\.\d+)?)\s*$"
)

_NUM_REASON = "num: 只认“<相对路径> <指标> <比较> <数字>”，指标 = 行数 / 条目数 / 字节数 / 字符数；或“<目录> 下 <扩展名> 文件数 <比较> <数字>”"


def normalize_check_line(raw):
    """去掉 Markdown 列表符号与首尾空白。"""
    return re.sub(r"^\s*[-*+]\s+", "", str(raw or "")).strip()


def unquote_full(s):
    """整段被一对引号包着 → 返回里面的原文；否则 None。"""
    t = str(s or "").strip()
    for a, b in _QUOTES:
        if len(t) >= len(a) + len(b) and t.startswith(a) and t.endswith(b):
            return t[len(a):len(t) - len(b)]
    return None


def parse_literal(s):
    """要匹配的原文：整段带引号，或不含空格的单个词；都不是 → None。"""
    t = str(s or "").strip()
    if not t:
        return None
    q = unquote_full(t)
    if q is not None:
        return q
    if not re.search(r"\s", t):
        return t
    return None


def parse_metric(s):
    k = str(s or "").strip().lower()
    return {
        "行数": "lines", "lines": "lines", "line": "lines",
        "条目数": "entries", "entries": "entries", "items": "entries",
        "字节数": "bytes", "bytes": "bytes",
        "字符数": "chars", "chars": "chars",
    }.get(k)


def normalize_op(s):
    k = str(s or "").strip()
    return {
        ">=": ">=", "≥": ">=",
        "<=": "<=", "≤": "<=",
        "=": "==", "==": "==", "＝": "==",
        "!=": "!=", "≠": "!=",
        ">": ">", "<": "<",
    }.get(k)


def looks_relative_path(p):
    t = str(p or "").strip()
    if not t:
        return False
    if re.match(r"^[A-Za-z]:[\\/]", t):
        return False
    if t.startswith("/") or t.startswith("\\"):
        return False
    return ("/" in t) or ("\\" in t)


def extract_command(body):
    """`cmd:` 后面取命令：反引号开头取反引号里的；否则去掉尾部“退出码 0”与 `# 注释`。"""
    s = str(body or "").strip()
    m = re.match(r"^`([^`]+)`\s*([\s\S]*)$", s)
    if m:
        return m.group(1).strip()
    out = re.sub(r"\s+#\s.*$", "", s).strip()
    out = re.sub(r"\s*(?:退出码|exit\s*code)\s*(?:为)?\s*0\s*$", "", out, flags=re.I).strip()
    return out


def _take_path_tokens(body, accept):
    """从判据正文里取出目标路径，并返回路径之后剩下的部分（与 TS `takePathTokens` 对齐）。

    ① 整段被一对引号包着 → 引号里就是路径；
    ② 从短到长试「前 N 个空白分段」当路径，第一次被 accept 接受的赢；
    ③ 全都不通过 → 退回第一个 token（让调用方给 unknown）。
    """
    s = str(body or "").strip()
    if not s:
        return None
    for a, b in _QUOTES:
        if not s.startswith(a):
            continue
        close = s.find(b, len(a))
        if close < 0:
            continue
        inner = s[len(a):close].strip()
        if not inner:
            continue
        return {"path": inner, "rest": s[close + len(b):].strip()}
    parts = s.split()
    for n in range(1, len(parts) + 1):
        cand = " ".join(parts[:n])
        if accept(cand):
            return {"path": cand, "rest": " ".join(parts[n:])}
    m = re.match(r"^(\S+)(?:\s+([\s\S]*))?$", s)
    if not m:
        return None
    return {"path": m.group(1).strip(), "rest": str(m.group(2) or "").strip()}


def _parse_files_num(line, body):
    """`num: <目录> 下 <扩展名> 文件数 <op> <n>` → 解析结果；不是这个形态 → None。

    只解析、不执行：真执行（scandir）只在主进程 runner。
    非递归 —— 「下」指该目录的**直接**子文件（口径写在语法注释里）。
    """
    def accept(p):
        if not looks_relative_path(p):
            return False
        at = body.find(p) + len(p)
        return _FILES_TAIL.match(body[at:]) is not None

    tk = _take_path_tokens(body, accept)
    if not tk:
        return None
    m = _FILES_TAIL.match(tk["rest"])
    if not m:
        return None
    file_path = unquote_full(tk["path"]) or tk["path"].strip()
    if not looks_relative_path(file_path):
        return _unknown(line, "num: 目标文件要写相对路径（拿到的是“%s”）" % file_path)
    op = normalize_op(m.group(2))
    if not op:
        return _unknown(line, "num: 认不出比较符“%s”" % m.group(2))
    num = m.group(3)
    expected = float(num) if "." in num else int(num)
    return {
        "kind": "num", "raw": line, "path": file_path.replace("\\", "/"),
        "metric": "files", "metricText": m.group(1) + " 文件数",
        "op": op, "expected": expected, "ext": m.group(1),
    }


def _unknown(raw, reason):
    return {"kind": "unknown", "raw": raw, "reason": reason}


def parse_criterion(raw):
    """解析一行判据。永不抛；判不了返回 kind=unknown + reason。"""
    line = normalize_check_line(raw)
    m = re.match(r"^([A-Za-z]+)\s*[:：]\s*([\s\S]*)$", line)
    if not m:
        return _unknown(line, "没有 cmd: / str: / num: / file: 前缀，机器判不了")
    prefix = m.group(1).lower()
    body = m.group(2).strip()

    if prefix == "human":
        return _unknown(line, "human: 合法，但那是“人来验”，不是可机检判据")
    if prefix not in _KIND_SET:
        return _unknown(
            line,
            "未知前缀 %s: —— 只认 cmd / str / num / file；未知一律 unknown，绝不当通过" % m.group(1),
        )

    if prefix == "cmd":
        command = extract_command(body)
        if not command:
            return _unknown(line, "cmd: 后面没有命令")
        return {"kind": "cmd", "raw": line, "command": command}

    if prefix == "str":
        # 含 后面要有空格或引号：`本文件含 …` 这种没空格的是散文，不认；
        # 但 `含'原文'`（引号紧跟）是明确的原文，2026-12-02 起认（与 TS 对齐）。
        str_reason = "str: 只认“<相对路径> 含 '<原文>'”—— 含 后面要有空格或引号，原文要带引号"
        sm = re.match(r"^(\S+)\s+(?:含|包含|contains)(\s*)(\S[\s\S]*)$", body, flags=re.I)
        if not sm:
            return _unknown(line, str_reason)
        if not sm.group(2) and not re.match(r"^['\"“『`]", sm.group(3)):
            return _unknown(line, str_reason)
        file_path = unquote_full(sm.group(1)) or sm.group(1).strip()
        if not looks_relative_path(file_path):
            return _unknown(
                line,
                "str: 目标文件要写相对路径（拿到的是“%s”；“本文件”这类指代不认）" % file_path,
            )
        text = parse_literal(sm.group(3))
        if text is None:
            return _unknown(line, "str: 要匹配的原文请用引号括起来（或写成不含空格的单个词）—— 否则分不清原文与说明")
        return {"kind": "str", "raw": line, "path": file_path.replace("\\", "/"), "text": text}

    if prefix == "num":
        # 2026-12-02：先试「<目录> 下 <扩展名> 文件数」形态（P16 的写法）；
        # 不是这个形态就回落到老的四指标语法，行为不变。
        files_num = _parse_files_num(line, body)
        if files_num is not None:
            return files_num
        nm = re.match(
            r"^(\S+)\s+(\S+)\s*(>=|<=|==|!=|>|<|≥|≤|＝|=)\s*(-?\d+(?:\.\d+)?)\s*$", body
        )
        if not nm:
            return _unknown(line, _NUM_REASON)
        file_path = unquote_full(nm.group(1)) or nm.group(1).strip()
        if not looks_relative_path(file_path):
            return _unknown(line, "num: 目标文件要写相对路径（拿到的是“%s”）" % file_path)
        metric = parse_metric(nm.group(2))
        if not metric:
            return _unknown(
                line,
                "num: 认不出指标“%s”—— 只认 行数 / 条目数 / 字节数 / 字符数（不糊默认值）" % nm.group(2),
            )
        op = normalize_op(nm.group(3))
        if not op:
            return _unknown(line, "num: 认不出比较符“%s”" % nm.group(3))
        num = nm.group(4)
        expected = float(num) if "." in num else int(num)
        return {
            "kind": "num", "raw": line, "path": file_path.replace("\\", "/"),
            "metric": metric, "metricText": nm.group(2), "op": op, "expected": expected,
        }

    # file
    fm = re.match(r"^(\S+)(?:\s+([\s\S]*))?$", body)
    if not fm:
        return _unknown(line, "file: 后面没有路径")
    pattern = unquote_full(fm.group(1)) or fm.group(1).strip()
    if not looks_relative_path(pattern):
        return _unknown(line, "file: 目标要写相对路径（拿到的是“%s”）" % pattern)
    rest = str(fm.group(2) or "").strip()
    rest = re.sub(r"[，,。；;]", " ", rest)
    rest = " ".join(rest.split())
    if not rest:
        return {"kind": "file", "raw": line, "pattern": pattern.replace("\\", "/"), "requireExists": True}

    forms = (
        (r"^存在\s*且每行含\s+(\S[\s\S]*)$", "every"),
        (r"^存在\s*且含\s+(\S[\s\S]*)$", "any"),
        (r"^每行含\s+(\S[\s\S]*)$", "every"),
        (r"^含\s+(\S[\s\S]*)$", "any"),
        (r"^存在$", None),
    )
    for rx, contains in forms:
        r = re.match(rx, rest)
        if not r:
            continue
        literal = None
        if contains:
            literal = parse_literal(r.group(1))
            if literal is None:
                return _unknown(line, "file: “含”后面的原文要带引号（或写成不含空格的单个词）")
        out = {"kind": "file", "raw": line, "pattern": pattern.replace("\\", "/"), "requireExists": True}
        if contains == "any":
            out["contains"] = literal
        if contains == "every":
            out["everyLineContains"] = literal
        return out
    return _unknown(
        line,
        "file: 只认“<路径> 存在”“<路径> 存在且含 '<原文>'”“<路径> 存在且每行含 '<原文>'”",
    )


def parse_criteria(lines):
    """从一批卡上的判据行里解析（空行/纯空白跳过）。"""
    out = []
    for line in lines or []:
        norm = normalize_check_line(line)
        if norm:
            out.append(parse_criterion(norm))
    return out
