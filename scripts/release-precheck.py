# -*- coding: utf-8 -*-
"""发版前置体检 + 发布后复核 —— publish-release.sh 的判据都搬到这里。

为什么单独一个文件（2026-10-24 踩坑）：
  0.4.1 发版时 `origin/main` 停在 10-18（本地领先 50 笔），而 `gh release create` 会把 tag
  打在**远端 HEAD** 上 —— 资产与说明都对，tag 却指向旧提交，导出源码拿到的是老代码。
  当时脚本没有任何前置检查，"命令退出 0"就掩盖了这件事。

  判据写在 shell 里没法测；写成 Python 就能用**临时 git 仓库 + 真 bare origin + 假 gh**
  逐条跑，每条都有反例自证（`scripts/test/check-release-precheck.py`）。

用法
  # 发版前体检（publish-release.sh 自动调）
  python scripts/release-precheck.py <repo_root> <version> [--move-tag]

  # 发布后复核（拿 gh api 读回来逐项比对，不看命令行"成功"）
  python scripts/release-precheck.py <repo_root> <version> --verify-release <owner/repo> <tag>

  # 测试钩子：把 gh 换成别的命令（默认 `gh`），例：FC_GH="/path/python /tmp/fake_gh.py"
  FC_GH=...

退出码
  0  通过
  10 本地有未推送提交（HEAD 不在 origin/main 上）
  11 本地落后远端
  12 与远端分叉
  13 远端 tag 指向的不是 HEAD（未给 --move-tag）
  14 版本号对不上（desktop/package.json / skills/manifest.json / latest.yml）
  15 待发资产与 latest.yml 对不上（缺文件 / 大小不符）
  16 远端不可达 / 没有 origin / 不是仓库
  17 发布后复核失败（资产缺失、大小不符、说明为空、还是草稿）
"""
import json
import os
import shlex
import shutil
import subprocess
import sys

try:
    sys.stdout.reconfigure(encoding="utf-8")
except Exception:
    pass

E_OK = 0
E_UNPUSHED = 10
E_BEHIND = 11
E_DIVERGED = 12
E_TAG_STALE = 13
E_VERSION = 14
E_ASSET = 15
E_REMOTE = 16
E_VERIFY = 17
E_RENDERER = 18

ASSET_NAMES = ("Fangcun-Setup.{v}.exe", "Fangcun-Setup.{v}.exe.blockmap", "latest.yml")


def log(msg=""):
    print(msg, flush=True)


def run(cmd, cwd=None, timeout=120):
    """跑一条命令，返回 (rc, stdout, stderr)。不抛异常 —— 由调用方判 rc。"""
    try:
        p = subprocess.run(cmd, cwd=cwd, timeout=timeout,
                           stdout=subprocess.PIPE, stderr=subprocess.PIPE)
    except (OSError, subprocess.SubprocessError) as e:
        return 127, "", str(e)
    enc = "utf-8"
    return (p.returncode,
            p.stdout.decode(enc, "replace").strip(),
            p.stderr.decode(enc, "replace").strip())


def git(repo, *args, **kw):
    rc, out, err = run(["git", "-C", repo] + list(args), timeout=kw.get("timeout", 120))
    return rc, out, err


def sha4010(repo, ref):
    rc, out, _ = git(repo, "rev-parse", ref)
    return out if rc == 0 else ""


def short(sha):
    return sha[:7] if sha else "(无)"


# ── 版本号与资产 ────────────────────────────────────────────────────────

def read_version_file(repo, rel):
    """从 JSON 里抠 version（package.json / skills/manifest.json）。"""
    try:
        with open(os.path.join(repo, rel), encoding="utf-8") as f:
            return str(json.load(f).get("version", "")).strip()
    except (OSError, ValueError):
        return ""


def parse_latest_yml(path):
    """latest.yml 只认三个字段：version / files[0].url / files[0].size。

    不引 yaml 依赖（仓库零外部依赖），按行取首次出现即止 —— 这份文件是
    electron-builder 生成的固定形状，`sha512:` 之类的重复键不影响我们。
    """
    out = {"version": None, "url": None, "size": None}
    try:
        with open(path, encoding="utf-8") as f:
            for line in f:
                s = line.strip()
                if out["version"] is None and s.startswith("version:"):
                    out["version"] = s.split(":", 1)[1].strip().strip("'\"")
                elif out["url"] is None and s.startswith("- url:"):
                    out["url"] = s.split(":", 1)[1].strip().strip("'\"")
                elif out["size"] is None and s.startswith("size:"):
                    try:
                        out["size"] = int(s.split(":", 1)[1].strip())
                    except ValueError:
                        pass
    except OSError:
        return None
    return out


def check_versions(repo, ver):
    """返回 (rc, [问题])。查三处：应用版本、技能清单版本、要发的那份 latest.yml。"""
    bad = []
    pkg = read_version_file(repo, os.path.join("desktop", "package.json"))
    man = read_version_file(repo, os.path.join("skills", "manifest.json"))
    if pkg != ver:
        bad.append(f"desktop/package.json 是 {pkg or '(读不到)'}，要发的是 {ver}")
    if man != ver:
        bad.append(f"skills/manifest.json 是 {man or '(读不到)'}，要发的是 {ver}（装完技能版本会对不上）")
    return (E_VERSION if bad else E_OK), bad


def check_assets(repo, ver):
    """资产必须齐，且 latest.yml 描述的就是这份 exe（版本 + 文件名 + 字节数）。

    这一段防的是"包里是上一版" —— 0.4.0 就发过一次说明书和包对不上的包。
    """
    rel_dir = os.path.join(repo, "desktop", "pkg")
    bad = []
    sizes = {}
    for pat in ASSET_NAMES:
        name = pat.format(v=ver)
        p = os.path.join(rel_dir, name)
        if not os.path.isfile(p):
            bad.append(f"缺资产 {p}")
            continue
        sizes[name] = os.path.getsize(p)
    yml = parse_latest_yml(os.path.join(rel_dir, "latest.yml"))
    if yml is not None and not bad:
        if yml["version"] != ver:
            bad.append(f"latest.yml 写的是版本 {yml['version']}，要发的是 {ver} —— 这份包是别版的")
        exe = "Fangcun-Setup.{v}.exe".format(v=ver)
        if yml["url"] != exe:
            bad.append(f"latest.yml 指向 {yml['url']}，不是 {exe}")
        if yml["size"] != sizes.get(exe):
            bad.append(f"latest.yml 记的大小 {yml['size']} ≠ 实际 {sizes.get(exe)} 字节")
    return (E_ASSET if bad else E_OK), bad, sizes


# ── 远端同步与 tag ─────────────────────────────────────────────────────

def fetch_origin_main(repo):
    """只抓 main 到一个明确的名字 —— 不依赖 bare 仓库的 HEAD 指向。

    ⚠ 陷阱：bare 仓库默认 HEAD 是 master，`git fetch origin main` 在旧 git 上会去写
    FETCH_HEAD 而不更新 origin/main，判据就永远读到旧值。所以写全 refspec。
    """
    return git(repo, "fetch", "--quiet", "--no-tags", "origin",
               "+refs/heads/main:refs/remotes/origin/main", timeout=180)


def remote_tag_sha(repo, tag):
    rc, out, _ = git(repo, "ls-remote", "--tags", "origin", f"refs/tags/{tag}", timeout=120)
    if rc != 0 or not out:
        return ""
    for line in out.splitlines():
        parts = line.split()
        if len(parts) >= 2 and parts[1].endswith(f"refs/tags/{tag}"):
            return parts[0]
    return ""


def check_sync(repo):
    """返回 (rc, 诊断行, head_sha)。判据 = HEAD 必须与 origin/main 同一个提交。

    不只看"领先/落后"，因为这决定了 tag 会落在哪个提交上：gh release create 打的是
    远端 HEAD，本地怎么排都不影响它。所以唯一安全的判据就是"两边是同一个 commit"。
    """
    rc, out, err = git(repo, "rev-parse", "--is-inside-work-tree")
    if rc != 0 or out.strip() != "true":
        return E_REMOTE, [f"不是一个 git 仓库：{repo}"], ""
    rc, out, _ = git(repo, "remote", "get-url", "origin")
    if rc != 0 or not out:
        return E_REMOTE, ["没有 origin 远端"], ""
    rc, _, err = fetch_origin_main(repo)
    if rc != 0:
        return E_REMOTE, [f"抓不到 origin/main（网络或凭据问题）：{err[:200]}"], ""

    head = sha4010(repo, "HEAD")
    remote = sha4010(repo, "refs/remotes/origin/main")
    if not head or not remote:
        return E_REMOTE, ["读不到 HEAD 或 origin/main"], head or ""
    if head == remote:
        return E_OK, [f"HEAD 与 origin/main 同一提交（{short(head)}）"], head

    rc, out, _ = git(repo, "rev-list", "--left-right", "--count", f"{remote}...{head}")
    ahead = behind = -1
    if rc == 0 and out:
        try:
            behind, ahead = (int(x) for x in out.split()[:2])
        except ValueError:
            pass
    detail = f"本地 {short(head)} / 远端 origin/main {short(remote)}（领先 {ahead} 笔 / 落后 {behind} 笔）"
    if ahead > 0 and behind > 0:
        return E_DIVERGED, [detail, "两边都有对方没有的提交 —— 先合并再发版"], head
    if ahead > 0:
        return E_UNPUSHED, [detail,
                            "本地提交没推上去。gh release create 会把 tag 打在**远端 HEAD** 上，",
                            "于是资产是新的、tag 指向旧代码。先 `git push origin main` 再发版。"], head
    if behind > 0:
        return E_BEHIND, [detail, "本地落后远端 —— 先 `git pull --ff-only` 再发版"], head
    return E_DIVERGED, [detail, "无法判定领先/落后（rev-list 读不出来），按危险处理"], head


def check_tag(repo, tag, head, move_tag):
    """远端 tag 若已存在，必须指向 HEAD；给了 --move-tag 就搬过去再核一遍。"""
    cur = remote_tag_sha(repo, tag)
    if not cur:
        return E_OK, [f"远端还没有 {tag}（将在发布时创建）"]
    if cur == head:
        return E_OK, [f"远端 {tag} 已指向 HEAD（{short(head)}）—— 重发同一版，幂等"]
    if not move_tag:
        # 两种"指向不对"要分开说，否则提示会骗人：
        # ① tag 在 HEAD 身后（发版之后又提交了）→ 正常现象，重发才需要 --move-tag；
        # ② tag 与 HEAD 不在一条线上 → 真危险（下载到源码旧、资产新的版本）。
        is_anc = git(repo, "merge-base", "--is-ancestor", cur, head)[0] == 0
        rc_n, out_n, _ = git(repo, "rev-list", "--count", f"{cur}..{head}")
        n = out_n if rc_n == 0 and out_n.isdigit() else ""
        if is_anc and n:
            return E_TAG_STALE, [
                f"远端 {tag} 指向 {short(cur)} —— HEAD 在它之后又动了 {n} 笔（发版后又提交了）",
                "重发同一个版本号会把这个 tag 的指向改掉。确认要重发就加 --move-tag；",
                "如果是新东西要发，换个版本号，别覆盖已经发出去的那一版。",
            ]
        return E_TAG_STALE, [
            f"远端 {tag} 指向 {short(cur)}，与 HEAD {short(head)} 不在一条线上",
            "这会让人下载到源码旧、资产新的版本。确认要搬过去就加 --move-tag：",
            "    bash scripts/publish-release.sh <版本> --move-tag",
        ]
    log(f"[tag] 远端 {tag} 在 {short(cur)} → 搬到 HEAD {short(head)}")
    rc, _, err = git(repo, "tag", "-f", tag, head)
    if rc != 0:
        return E_TAG_STALE, [f"本地改 tag 失败：{err[:200]}"]
    rc, _, err = git(repo, "push", "--force", "origin", f"refs/tags/{tag}", timeout=180)
    if rc != 0:
        return E_TAG_STALE, [f"强推 tag 失败：{err[:200]}"]
    now = remote_tag_sha(repo, tag)
    if now != head:
        return E_TAG_STALE, [f"推完再读还是 {short(now)} —— 没搬成功"]
    return E_OK, [f"远端 {tag} 已搬到 HEAD（{short(head)}）"]


# ── 发布后复核 ─────────────────────────────────────────────────────────

def gh_api_release(slug, tag):
    """用 gh api 读回 Release 元数据。FC_GH 是测试钩子（可带参数，shlex 切）。"""
    cmd = shlex.split(os.environ.get("FC_GH") or "gh")
    cmd += ["api", f"repos/{slug}/releases/tags/{tag}"]
    rc, out, err = run(cmd, timeout=120)
    if rc != 0:
        return None, f"读不到 Release（gh api 退出 {rc}）：{err[:200] or out[:200]}"
    try:
        return json.loads(out), ""
    except ValueError as e:
        return None, f"gh api 返回的不是 JSON：{e}"


def verify_release(repo, ver, slug, tag):
    """资产 state / 大小 / 说明 逐项与本地比对 —— 不看"命令成功"，看远端真有什么。"""
    data, err = gh_api_release(slug, tag)
    if data is None:
        return E_VERIFY, [err]
    bad, ok = [], []
    if data.get("draft"):
        bad.append("Release 还是草稿（draft=true）")
    body = (data.get("body") or "").strip()
    if not body:
        bad.append("Release 说明是空的 —— 发布说明没上去")
    else:
        ok.append(f"说明 {len(body)} 字")

    rel_dir = os.path.join(repo, "desktop", "pkg")
    got = {a.get("name"): a for a in (data.get("assets") or [])}
    for pat in ASSET_NAMES:
        name = pat.format(v=ver)
        a = got.get(name)
        if a is None:
            bad.append(f"远端缺资产 {name}")
            continue
        local = os.path.join(rel_dir, name)
        if not os.path.isfile(local):
            bad.append(f"本地反而没有 {name}，没法比对")
            continue
        want = os.path.getsize(local)
        if a.get("size") != want:
            bad.append(f"{name} 远端 {a.get('size')} 字节 ≠ 本地 {want}")
            continue
        if a.get("state") != "uploaded":
            bad.append(f"{name} 状态是 {a.get('state')}，不是 uploaded")
            continue
        ok.append(f"{name} {want} 字节 uploaded")
    extra = sorted(set(got) - {p.format(v=ver) for p in ASSET_NAMES})
    if extra:
        ok.append(f"另有 {len(extra)} 个历史资产（{', '.join(extra[:3])}…）")
    if bad:
        return E_VERIFY, bad
    return E_OK, ok


# ── 入口 ───────────────────────────────────────────────────────────────

def check_data_health(repo):
    """数据文件健康体检（2026-11-24 · 事故后加）

    起因：我用 PowerShell `Set-Content -Encoding utf8` 批量改日志，
    **它写 UTF-8 BOM** → 文件首行从 `---` 变 `\\uFEFF---` → 产品解析正则 `/^---/`
    匹配失败 → **整份 frontmatter 读不出来 → 那条日志在客户端直接消失**
    （用户看到的是「少了一条进行中」）。18 个文件被这么改坏。

    **为什么这种事故"差点永远没人发现"**：它不报错。文件在、内容在、字数差不多，
    只是解析器读不到。症状还是"某条不见了"这种模糊现象。

    所以这个检查挂在发版前置 —— 发版是少数**一定会被执行**的节点。
    ⚠ 同样**只警告不阻断**：数据坏了不该拦住发版（那会逼人绕过闸），
       但必须在人眼前过一遍。
    """
    lines = []
    script = os.path.join(repo, "scripts", "audit-data-health.cjs")
    if not os.path.isfile(script):
        return E_OK, ["（没有 scripts/audit-data-health.cjs，跳过数据体检）"]
    if not shutil.which("node"):
        return E_OK, ["（没有 node，跳过数据体检 —— 不等于数据健康）"]
    try:
        p = subprocess.run(["node", script], cwd=repo,
                           capture_output=True, text=True, encoding="utf-8",
                           errors="replace", timeout=300)
    except Exception as e:                                    # noqa: BLE001
        return E_OK, [f"数据体检跑不起来（{type(e).__name__}: {e}）—— 不等于数据健康"]
    out = (p.stdout or "").strip()
    tail = [ln for ln in out.splitlines() if "合计问题" in ln]
    bad = [ln.strip() for ln in out.splitlines() if "✗" in ln]
    if tail:
        lines.append("数据体检：" + tail[-1].strip())
    if bad:
        lines.append("⚠ 有数据文件被改坏（发版不拦，但请知道它还在）：")
        for b in bad[:8]:
            lines.append("   " + b)
        if len(bad) > 8:
            lines.append(f"   … 另有 {len(bad) - 8} 项")
    elif p.returncode != 0:
        lines.append("⚠ 数据体检非零退出但没认出问题项 —— 读数可疑，别当健康")
    return E_OK, lines


def check_promises(repo):
    """「提了没做」收工闸（2026-11-17 · 暮雨：「防止东西提了没做的机制，有了吗？」）

    为什么挂在发版前置：这套清点**早就有了**（inventory-unfinished + audit-log-nextsteps），
    但从来没有一个"真会被执行"的地方去跑它 —— 报表再准，没人看等于没有机制。
    发版是少数几个**一定会被执行**的节点，所以放这里。

    ⚠ 设计上**只警告不阻断**（返回 E_OK，只往 lines 里塞提示）：
       欠账不该阻止发版（那会把流程卡死，逼人绕过闸），但必须在人眼前过一遍。
       真阻断的关口是"验收签字"，那是用户的手，不是我的。
    """
    lines = []
    script = os.path.join(repo, "scripts", "check-promises.py")
    if not os.path.isfile(script):
        return E_OK, ["（没有 scripts/check-promises.py，跳过欠账体检）"]
    try:
        p = subprocess.run([sys.executable, script, "--json"], cwd=repo,
                           capture_output=True, text=True, encoding="utf-8",
                           errors="replace", timeout=300)
        data = json.loads(p.stdout or "{}")
    except Exception as e:                                    # noqa: BLE001
        return E_OK, [f"欠账体检跑不起来（{type(e).__name__}: {e}）—— 不等于没有欠账"]
    inv = data.get("inventory") or {}
    ns = data.get("nextSteps") or {}
    required = ("未完成卡", "日志下一步", "计划卡待办", "合计")
    missing = [k for k in required if k not in inv]
    if missing:
        # 2026-12-10 · 原来这里打印四个 `?` 还照样 OK —— 闸门自己不报数还报通过。
        # 缺键 = 子进程输出编码/解析对不上（check-promises 曾按 cp936 写、这里按 UTF-8 解），
        # 必须说“读不出来”，不许拿 `?` 冒充数字，也不许静默。
        lines.append(
            "欠账底数读不出来（check-promises 的 JSON 缺键：%s）—— 不等于没有欠账"
            % "、".join(missing)
        )
        lines.append("⚠ 欠账体检自身读数可疑：输出编码/解析对不上，别把这条当“0 欠账”")
    else:
        lines.append(
            "欠账底数：未完成卡 %s · 日志下一步 %s · 计划卡 %s · 合计 %s"
            % (inv["未完成卡"], inv["日志下一步"], inv["计划卡待办"], inv["合计"])
        )
    undisposed = ns.get("仍未接")
    if undisposed:
        lines.append(
            f"⚠ 日志「下一步」仍有 {undisposed} 条没逐条处置（这就是“提了没做”）"
            "—— 发版不拦，但请知道它还在"
        )
    problems = data.get("problems") or []
    for pr in problems:
        if "读坏了" in pr or "解析失败" in pr:
            lines.append("⚠ 欠账体检自身读数可疑：" + pr)
    return E_OK, lines


def check_renderer_e2e(repo, required):
    """真点击 e2e 的绿色记录（2026-11-29 · P0-1 收口）。

    判据不是“人记得跑过”，而是**当前 HEAD 上刚跑过的绿**：
    `scripts/test/e2e-renderer.cjs` 成功时落 `.release-e2e-renderer.json`（含 HEAD），
    发版脚本带 `--require-renderer` 时缺记录/红记录/HEAD 对不上一律拦下。
    手动跑 release-precheck 时缺记录只警告 —— 真正的闸在发版脚本那条路上。
    """
    path = os.path.join(repo, ".release-e2e-renderer.json")
    if not os.path.exists(path):
        msg = "真点击 e2e 没有记录 —— 发版前先跑 node scripts/test/e2e-renderer.cjs"
        return (E_RENDERER, [msg]) if required else (E_OK, ["⚠ 没找到真点击 e2e 记录（发版脚本会要求这一条）"])
    try:
        with open(path, "r", encoding="utf-8") as f:
            data = json.load(f)
    except Exception as e:
        return E_RENDERER, [f"真点击 e2e 记录读不出来：{e}"]
    try:
        fail = int(data.get("fail"))
        clicks = int(data.get("clicks"))
        passed = int(data.get("pass"))
    except (TypeError, ValueError):
        return E_RENDERER, ["真点击 e2e 记录字段坏了（pass/fail/clicks 不是数字）"]
    if data.get("ok") is not True or fail != 0 or clicks <= 0:
        return E_RENDERER, [
            f"真点击 e2e 上次不是绿的：{passed}/{fail} · {clicks} 次点击 —— 先修再发"
        ]
    head = sha4010(repo, "HEAD")
    if data.get("head") != head:
        return E_RENDERER, [
            f"真点击 e2e 的记录停在 {short(str(data.get('head') or ''))}，"
            f"当前 HEAD 是 {short(head)} —— 代码变了，重跑一次再发"
        ]
    return E_OK, [f"真点击 e2e：{passed}/0 · {clicks} 次真点击（HEAD {short(head)}）"]


def main(argv):
    if len(argv) < 2:
        log("用法: python scripts/release-precheck.py <repo_root> <version> [--move-tag] [--require-renderer]")
        return 2
    repo = os.path.abspath(argv[0])
    ver = argv[1]
    rest = argv[2:]
    move_tag = "--move-tag" in rest
    require_renderer = "--require-renderer" in rest
    tag = "v" + ver

    if "--verify-release" in rest:
        i = rest.index("--verify-release")
        if len(rest) < i + 3:
            log("用法: --verify-release <owner/repo> <tag>")
            return 2
        rc, lines = verify_release(repo, ver, rest[i + 1], rest[i + 2])
        head = "发布后复核"
    else:
        rc, lines = E_OK, []
        # ① 版本号与资产（纯本地，最先查，最便宜）
        c, bad = check_versions(repo, ver)
        lines += (["版本号一致（package.json / skills/manifest.json）"] if c == E_OK else bad)
        rc = rc or c
        c, bad, _ = check_assets(repo, ver)
        if c == E_OK:
            lines.append("待发资产齐、latest.yml 与这份 exe 对得上")
        else:
            lines += bad
        rc = rc or c
        # ② 远端同步 + tag（要联网）
        c, diag, head = check_sync(repo)
        lines += diag
        rc = rc or c
        if c == E_OK:
            c, diag = check_tag(repo, tag, head, move_tag)
            lines += diag
            rc = rc or c
        # ③ 欠账体检（2026-11-17）：只警告不阻断 —— 说明见 check_promises 注释
        c, diag = check_promises(repo)
        lines += diag
        rc = rc or c
        # ④ 数据文件健康（2026-11-24 事故后加）：同样只警告不阻断
        c, diag = check_data_health(repo)
        lines += diag
        rc = rc or c
        # ⑤ 真点击 e2e 绿色记录（2026-11-29）：发版脚本要求；手动体检缺记录只警告
        c, diag = check_renderer_e2e(repo, require_renderer)
        lines += diag
        rc = rc or c
        head = "发版前置体检"

    for line in lines:
        log("  " + line)
    log(("OK " if rc == E_OK else "FAIL ") + head + ("" if rc == E_OK else f"（退出码 {rc}）"))
    return rc


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
