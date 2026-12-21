"""tegula.cli — 命令行入口 + 所有 cmd_* 函数"""
import argparse, os, sys, json, shutil, datetime, subprocess, time, threading, zipfile, re, hashlib
from urllib.parse import parse_qs
# 直接拿到真正的 Popen 类：verify.py 为了防真拉起会把 subprocess.Popen 打桩掉；
# CLI 的拷问闸要真跑 Node 执行器，不能被那个打桩误伤（保存的是类引用，不受后面替换影响）。
from subprocess import Popen as _REAL_POPEN

from tegula import core as core
from tegula.core import (
    ROOT, TASK_DIR, DATA_DIR, REGISTRY_PATH, REGISTRY_BAK, BACKUP_DIR, BACKUP_KEEP,
    ACTIVITY_LOG, STATUSES, illegal_status, _NOWIN, MANAGED_KEYS, TASKFN, _GATES,
    ALLOWED_SYNC_PROFILE, AGENT_RUNS_LOG, _AGENT_CMD_MAP, RULES_PATH,
    DEFAULT_RULES, LAST_REQUEST, _STATUS_CACHE, STATUS_TTL, WRITE_ACTIONS,
    _STATUS_SCAN_LOCK, QUICK_PRIO, PORT_FILE, _NOTES_DIR, _NOTES_INDEX,
    _ROADMAP_CACHE,
    ROADMAP_TTL, _ROADMAP_HISTORY, ROADMAP_HISTORY_MAX, MCP_METHODS,
    _init_data_dir, _coerce, parse_registry, load_all_projects,
    scan_services, _port_in_use, start_service, stop_service,
    load_members, save_registry_block, _split_body, parse_task,
    render_task, write_task_file, parse_natural_query, load_tasks,
    _all_task_dirs, locate_task, blockers_of, find_blockers, gen_id,
    _now_ts, _bump_version, _task_version, _mtime_guard, api_edit,
    api_review, gate_open, gate_check, gate_list, gate_close,
    DECISIONS_PATH, DECISION_STATUSES, load_decisions, decision_add, decision_set_status,
    _normalize_decision_status,
    # 需求矩阵（2026-10-28）：Python 侧只做**解析/渲染 + 只读 CLI**；
    # 写口按格式闸结论只放在桌面端 MCP（rice_pool_upsert / decision_record），
    # 避免两条写路径绕过同一套审计。
    load_rice_pool, save_rice_pool, rice_score, rice_levels, rice_summary,
    RICE_POOL_PATH, RICE_HEADER, RICE_EVIDENCE_TO_C, RICE_IMPACT_VALUES, RICE_CONFIDENCE_VALUES,
    load_template, api_new, _parse_decision_points, _render_decision_points,
    # archify 卡导入（清单第 9 条，2026-10-14）—— 同一条纪律：**在 cli.py 里用的都必须进这张清单**
    archify_check, archify_summary, archify_import,
    # ⚠ 2026-10-12：这四个是**导入导出命令的被调方**，此前一直在 cli.py 里裸用却没进这张清单
    #   → `tegula export tasks` / `import tasks` / `export notes` / `import notes` **一跑就 NameError**。
    #   为什么长期没被发现：那四条命令平时没人用，而 verify.py 只测 core 层函数、不跑 cli 命令。
    #   现在 verify.py 加了两道守卫：①静态扫“cli.py 里用到的 api_* 是否都在导入清单里”
    #   ②真跑一次 `cmd_import_tasks`（临时目录）证明这条路活着。
    api_export_tasks, api_import_tasks, api_export_notes, api_import_notes,
    api_plan_new, api_plan_decide, api_plan_list, api_plan_get,
    api_export_tasks, api_import_tasks, api_export_notes, api_import_notes,
    _move_to, api_archive, api_delete, api_restore, api_reg_save,
    api_batch_edit, api_batch_archive, api_batch_delete, api_backup,
    _active_hermes_profile, log_activity, read_activity, _gen_run_id,
    log_agent_run, read_agent_runs, read_policy, read_contract, contract_prompt_lines,
    CONTRACT_FIELDS,
    _hermes_cmd, _claude_cmd, _codex_cmd,
    _kun_cmd, _agent_cmd, _build_prompt, prepare_dispatch, dispatch_task,
    api_dispatch, allowed_roots, validate_open_path, api_open_file,
    # 2026-11-11（九张一批）：done 体检要判断“项目有没有契约”“这是不是 bug 卡”。
    # ⚠ 这两个必须进这张显式导入清单 —— 漏一个就是 NameError（export/import 四条命令的历史事故）。
    project_contract_exists, _task_kind, _queue_gate_reason, _redact_secrets,
    DISPATCH_PLAN_MAX, _dispatch_precheck,
    # 开工拷问（2026-11-28）：CLI 回写也要过同一套 5 答闸，不能只卡 DSH 那条路。
    interrogation_check,
    # 冻结（2026-12-19）：保留标签 `冻结` = 不派单、不进下一步；保留原卡，移标签即解冻。
    is_frozen_task,
    # 收工闸（2026-11-29）：回写「待验收」必须有结果记录 + 可查证据。
    closure_check,
    _rules_path, load_rules, save_rules, _plan_all_checked, evaluate_rules,
    esc, _status_snapshot_path, _load_status_snapshot, _read_port_file,
    _write_port_file, _clear_port_file, _diagnose_port_conflict, tegula_alive, find_edge,
    PORT_POOL_START, PORT_POOL_END, find_free_port,
    check_registry_consistency, _relative_time, _scan_git_remote,
    scan_project_status, suggest_actions, suggest_cross_project,
    find_timeout_tasks, _ensure_notes_dir, _load_notes_index,
    _save_notes_index, _gen_note_id, api_note_create, api_note_get,
    api_note_update, api_note_delete, api_note_attach, api_note_detach,
    api_notes_for_task, api_note_import_file,
    _LOGS_DIR, _ensure_logs_dir, _gen_log_id, _parse_log, _render_log,
    _log_path, _read_log, _write_log,
    api_log_get, api_log_list,
    api_log_search,
    api_log_inject,
    aggregate_roadmap, get_roadmap_cached, mcp_get_roadmap,
    _record_roadmap_snapshot, get_roadmap_trend,
    _detect_parallel_opportunities, _suggest_milestones, get_roadmap_full,
    mcp_get_roadmap_full, _mcp_task_view, mcp_list_tasks, mcp_get_task,
    mcp_get_project_status, mcp_list_projects, mcp_search_tasks,
    mcp_handle, mcp_gate_open, mcp_gate_check, mcp_gate_list,
    mcp_gate_close, mcp_plan_list, mcp_plan_get, mcp_plan_pending_decisions,
    _detect_events, api_quick_add, api_rules, api_agent_runs,
    check_recurring_tasks,
    project_status_payload, _create_tray_icon,
)
from tegula.web import Handler, QServer, TrayManager


def cmd_workbench(args):
    """工作台：查看所有服务状态 / 启停服务。
    
    用法：
      python tegula.py workbench          # 列出所有服务状态
      python tegula.py workbench --start 8765  # 启动端口 8765 的服务
      python tegula.py workbench --stop 8765   # 停止端口 8765 的服务
    """
    services = scan_services()
    if not services:
        print("暂无服务声明。在 registry.yaml 中添加 services 字段来声明服务。")
        return
    
    action = getattr(args, "action", "list")
    port = getattr(args, "port", None)
    
    if action == "list":
        print(f"\n{'='*60}")
        print(f"工作台 · 共 {len(services)} 个服务")
        print(f"{'='*60}")
        for s in [s for s in services if s["running"]] + [s for s in services if not s["running"]]:
            icon = "🟢" if s["running"] else "🔴"
            print(f"  {icon} {s['name']:<20} {s['project']:<12} :{s['port']}")
            if s["url"]:
                print(f"     {s['url']}")
        print()
    elif action == "start":
        target = next((s for s in services if s["port"] == port), None)
        if not target:
            print(f"未找到端口 {port} 对应的服务声明")
            return
        cwd = target.get("repo", "")
        cmd = target["start_cmd"]
        # 如果 cmd 是字符串且 shell=False，需要转成列表
        if isinstance(cmd, str):
            import shlex
            try:
                cmd = shlex.split(cmd)
            except ValueError:
                pass
        ok, msg = start_service(port, cmd, cwd=cwd if cwd and cwd != "." else None)
        print(f"{'✓' if ok else '✗'} {msg}")
    elif action == "stop":
        target = next((s for s in services if s["port"] == port), None)
        if not target:
            print(f"未找到端口 {port} 对应的服务声明")
            return
        ok, msg = stop_service(port, target["stop_cmd"])
        print(f"{'✓' if ok else '✗'} {msg}")


def cmd_hermes_sync(args):
    """把 registry.yaml 里的项目注册进 Hermes（幂等，仅限 default profile）。"""
    active = _active_hermes_profile()
    if active is None:
        print("无法判定当前 Hermes profile，中止 hermes-sync（安全优先）。")
        return
    if active != ALLOWED_SYNC_PROFILE:
        print(f"[拒绝] hermes-sync 只能在 '{ALLOWED_SYNC_PROFILE}' profile 下执行，"
              f"当前激活的是 '{active}'。\n"
              f"        若确需在 '{active}' 下注册，请改 ALLOWED_SYNC_PROFILE 或切换 profile："
              f"hermes profile use {ALLOWED_SYNC_PROFILE}")
        return
    reg = load_all_projects()
    if not reg:
        print("registry.yaml 为空或不存在，跳过。")
        return
    try:
        out = subprocess.run(["hermes", "project", "list"],
                             capture_output=True, text=True, encoding="utf-8", errors="replace", timeout=30,
                             creationflags=_NOWIN)
    except Exception as e:
        print(f"调用 hermes 失败: {e}")
        return
    existing = set()
    for line in out.stdout.splitlines():
        s = line.strip()
        if s.startswith("*"):  # 当前项目带 * 前缀
            s = s[1:].strip()
        parts = s.split()
        if parts:
            existing.add(parts[0])
    for p in reg:
        pid = p.get("id")
        if not pid:
            continue
        if pid in existing:
            print(f"[skip] 已存在: {pid}")
            continue
        repo = p.get("repo") or "."
        name = p.get("name") or pid
        r = subprocess.run(
            ["hermes", "project", "create", name, repo, "--slug", pid],
            capture_output=True, text=True, encoding="utf-8", errors="replace", timeout=30, creationflags=_NOWIN)
        if r.returncode == 0:
            print(f"[ok]   注册 {pid} -> {name} ({repo})")
        else:
            print(f"[fail] {pid}: {r.stderr.strip() or r.stdout.strip()}")


# ---------- 派活/回写活动日志（审计可回溯） ----------
def cmd_dispatch(args):
    """CLI 派活：默认模式 B（只生成命令，不拉起），--go 保留旧自动拉起行为。

    --msg  先写附言再派；
    --preview 打印完整任务书不拉起；
    --go 自动拉起 hermes chat（旧行为）；
    指定 id 派单个，无 id 自动挑待办，--all 全派。
    """
    if args.msg:
        if not args.id:
            print("[fail] --msg 需要指定任务 id")
            return
        okw, mw = api_edit(args.id, {"附言": args.msg})
        if not okw:
            print(f"[fail] 附言写入失败: {mw}")
            return
        print(f"[ok] 附言已写入 {args.id}（随本次任务书下发）")
    if args.preview and args.id:
        info, err = prepare_dispatch(args.id)
        if err:
            print(f"[fail] {err}")
            return
        print(info["prompt"])
        return
    if args.id:
        ok, msg, cmd = dispatch_task(args.id, launch=args.go, force=args.force,
                                     dry_run=not args.go)
        if ok and not args.go:
            # 模式 B：只输出命令，不拉起
            print(f"[task] {args.id}")
            print(f"# 复制以下命令在终端执行：")
            print(" ".join(f'"{c}"' if " " in c else c for c in cmd))
            print(f"# 回写命令：python \"{ROOT}/tegula.py\" done {args.id} --结果 \"<一句话结果>\"")
        else:
            print(("[ok] " if ok else "[fail] ") + f"{args.id}: {msg}")
        return
    tasks = load_tasks(None, "active")
    cands = [t for t in tasks if t.get("状态") == "待办" and (t.get("指派") or "hermes") == "hermes"
             and not blockers_of(t.get("id", ""))]
    def pv(t):
        pr = t.get("优先级") or ""
        return 2 if pr == "高" else (1 if pr == "中" else 0)
    cands.sort(key=lambda t: (-pv(t), t.get("id", "")))
    if not cands:
        print("没有“待办 + 指派 hermes”的任务可派。")
        return
    picks = cands if args.all else cands[:1]
    for t in picks:
        ok, msg, cmd = dispatch_task(t["id"], launch=args.go, force=args.force,
                                      dry_run=not args.go)
        if ok and not args.go:
            print(f"[task] {t['id']} {t.get('标题','')}")
            print(" ".join(f'"{c}"' if " " in c else c for c in cmd))
            print(f"# 回写：python \"{ROOT}/tegula.py\" done {t['id']} --结果 \"<结果>\"")
        else:
            print(("[ok] " if ok else "[fail] ") + f"{t['id']} {t.get('标题','')}: {msg}")
    if not args.all and len(cands) > 1:
        print(f"（还有 {len(cands) - 1} 个待办未派，加 --all 全派）")


def cmd_hermes_open(args):
    """为某任务生成『在对应仓库里派活给 Hermes』的命令；--go 才真正拉起（前台）。"""
    info, err = prepare_dispatch(args.id)
    if err:
        print(err)
        return
    cmd = ["hermes", "-z", info["prompt"], "chat", "--in", info["repo"]]
    print("# 在仓库上下文中派活给 Hermes：")
    print(" \n".join(cmd[:4]) + " …")
    print(f"# 回写命令：{info['done_cmd']} --结果 \"<一句话结果>\"")
    if args.go:
        print("\n>>> 正在拉起 hermes chat（退出后回到此处）...")
        subprocess.run(cmd)


def cmd_backup(args):
    """备份所有数据文件到 backups/ 目录（zip，保留 10 份）。"""
    os.makedirs(BACKUP_DIR, exist_ok=True)
    stamp = datetime.datetime.now().strftime("%Y%m%d-%H%M%S")
    dest = os.path.join(BACKUP_DIR, f"fangcun-data-{stamp}.zip")
    
    # 推导 ROOT（兼容 verify.py 等测试环境只设 TASK_DIR 的场景）
    root = os.path.dirname(TASK_DIR) if TASK_DIR else ROOT
    
    n = 0
    with zipfile.ZipFile(dest, "w", zipfile.ZIP_DEFLATED) as z:
        # 1. task-data/（排除 .trash, .tmp, .backup）
        if os.path.isdir(TASK_DIR):
            for root_dir, dirs, files in os.walk(TASK_DIR):
                dirs[:] = [d for d in dirs if d != ".trash" and d != ".backup"]
                for f in files:
                    if f.endswith(".tmp") or f.endswith(".bak"):
                        continue
                    p = os.path.join(root_dir, f)
                    arc = "task-data/" + os.path.relpath(p, TASK_DIR)
                    z.write(p, arc)
                    n += 1

        # 2. docs/执行日志/
        logs_dir = os.path.join(root, "docs", "执行日志")
        if os.path.isdir(logs_dir):
            for root_dir, dirs, files in os.walk(logs_dir):
                dirs[:] = [d for d in dirs if d != ".backup"]
                for f in files:
                    if f.endswith(".tmp") or f.endswith(".bak"):
                        continue
                    p = os.path.join(root_dir, f)
                    arc = "docs/执行日志/" + os.path.relpath(p, logs_dir)
                    z.write(p, arc)
                    n += 1

        # 3. registry.yaml
        reg_path = os.path.join(root, "registry.yaml")
        if os.path.exists(reg_path):
            z.write(reg_path, "registry.yaml")
            n += 1

        # 4. 桌面版数据（如果存在）
        desktop_data = os.path.join(root, "desktop", "userdata")
        if os.path.isdir(desktop_data):
            for root_dir, dirs, files in os.walk(desktop_data):
                for f in files:
                    if f.endswith(".tmp"):
                        continue
                    p = os.path.join(root_dir, f)
                    arc = "desktop/userdata/" + os.path.relpath(p, desktop_data)
                    z.write(p, arc)
                    n += 1

    keep = sorted(os.listdir(BACKUP_DIR))
    removed = 0
    while len(keep) > BACKUP_KEEP:
        old = os.path.join(BACKUP_DIR, keep.pop(0))
        try:
            os.remove(old)
            removed += 1
        except OSError:
            break
    size = os.path.getsize(dest) / 1024
    print(f"✓ 备份完成: {os.path.basename(dest)}")
    print(f"  共 {n} 个文件，{size:.1f} KB")
    print(f"  范围: task-data/ + docs/执行日志/ + registry.yaml")
    if removed:
        print(f"  轮换删除 {removed} 个旧备份")
    log_activity("backup", "-", f"{os.path.basename(dest)} {n} files {size:.1f}KB")


def cmd_restore(args):
    """从备份 zip 恢复数据。"""
    if not args.path:
        print("请指定备份文件路径: tegula restore <备份文件.zip>")
        return
    if not os.path.exists(args.path):
        print(f"备份文件不存在: {args.path}")
        return

    # 校验备份文件
    try:
        with zipfile.ZipFile(args.path, "r") as z:
            names = z.namelist()
            print(f"备份内容: {len(names)} 个文件")
            
            # 恢复
            restored = 0
            for name in names:
                # 确定目标路径
                if name.startswith("task-data/"):
                    dest_path = os.path.join(TASK_DIR, name[len("task-data/"):])
                elif name.startswith("docs/执行日志/"):
                    dest_path = os.path.join(ROOT, "docs", "执行日志", name[len("docs/执行日志/"):])
                elif name == "registry.yaml":
                    dest_path = REGISTRY_PATH
                elif name.startswith("desktop/userdata/"):
                    dest_path = os.path.join(ROOT, "desktop", "userdata", name[len("desktop/userdata/"):])
                else:
                    continue  # 未知路径，跳过
                
                # 确保目录存在
                os.makedirs(os.path.dirname(dest_path), exist_ok=True)
                
                # 读取并写入
                data = z.read(name)
                with open(dest_path, "wb") as f:
                    f.write(data)
                restored += 1
            
            print(f"✓ 恢复完成: {restored} 个文件")
            print(f"  已恢复到: {ROOT}")
            log_activity("restore", "-", f"{os.path.basename(args.path)} {restored} files")
    except zipfile.BadZipFile:
        print("备份文件损坏")
    except Exception as e:
        print(f"恢复失败: {e}")


def _done_precheck(d, args):
    """done 的验收闸门：行为层体检，返回 (errors, warnings)。

    刻意**不引入“验收标准”字段** —— "给任务多填一张表"那类补丁已被否定过。
    这里只校验“回写这件事本身是否成立”：有没有产出交代、能不能复核、
    状态是否走到了该 done 的位置、声明的依赖是否还挂着。
    errors 非空即拒绝回写（--force 放行）；warnings 只提醒不拦。
    """
    errors, warnings = [], []

    result_txt = str(getattr(args, "结果", "") or "").strip()
    if not (result_txt or str(d.get("结果记录") or "").strip()):
        errors.append("没有结果记录 —— done 必须说明“做完了什么”（--结果，或任务里已有结果记录）")

    if not (str(getattr(args, "证据", "") or "").strip() or "证据：" in str(d.get("结果记录") or "")):
        warnings.append("没有证据 —— 建议用 --证据 附可复核的产物路径或测试输出")

    st = str(d.get("状态") or "").strip()
    if st in ("草稿", "待审批"):
        errors.append(f"状态是“{st}”—— 还没派工就回写完工，请先 dispatch")
    elif st in ("完成", "驳回", "已取消"):
        warnings.append(f"任务已是终态“{st}”，本次只追加结果记录")

    blk = d.get("阻塞") or []
    if isinstance(blk, (list, tuple)) and blk:
        names = "、".join(str(b) for b in blk[:3])
        warnings.append(f"任务声明了 {len(blk)} 个依赖：{names}（确认它们已就绪）")

    # 认领一致性（2026-10-22）：A 领的活别被 B 交回 —— 那是"串了"，不是"做完了"。
    # 只传 --by 才校验：不传的老用法一律放行（零破坏），但会给一句提醒。
    claimer = str(d.get("认领人") or "").strip()
    by = str(getattr(args, "by", "") or "").strip()
    if claimer:
        if by and by != claimer:
            errors.append(
                f"这张卡是“{claimer}”认领的，你（{by}）在交回"
                f" —— 认领人不一致，请让认领它的那个 agent 交回；确实是交接的话加 --force"
            )
        elif not by:
            warnings.append(
                f"这张卡由“{claimer}”认领 —— 交回时建议带 --by {claimer}，"
                f"否则无法判断是不是本人交回"
            )

    # 验收双轴（2026-11-11 卡 009）：两行自报只**提醒**，不拒 ——
    # 老卡的结果记录里不可能有它，硬拒会把所有在途卡锁死。
    # 只对“该有的”要：方案非空才要方案核销；项目真有契约才要契约自报。
    result_all = (str(getattr(args, "结果", "") or "") + "\n" + str(d.get("结果记录") or "")).strip()
    plan_lines = [s for s in (d.get("方案") or []) if str(s).strip() and str(s).strip() != "- [ ]"]
    if plan_lines and "方案核销" not in result_all:
        warnings.append("结果记录没写「方案核销：<做完哪几条/共几条>」—— 验收双轴的第一轴（只提醒）")
    _proj = d.get("项目") or []
    _proj = str(_proj[0] if isinstance(_proj, list) and _proj else "").strip()
    if _proj and project_contract_exists(_proj) and "契约自报" not in result_all:
        warnings.append("本项目有立项契约，但结果记录没写「契约自报：<触碰哪节/是否越界>」（只提醒）")

    # bug 卡（2026-11-11 卡 013）：结果记录里必须有「复现命令：」一行 —— 这一条是 **error**。
    # 为什么与上面两轴不同：bug 卡没有复现命令 = “我猜好了”，那不是完工，是还没开始。
    if _task_kind(d) == "bug" and "复现命令" not in result_all:
        errors.append("bug 卡的结果记录里没有「复现命令：<命令/步骤>」—— 没复现就报完工 = 猜好了；"
                      "确认已在别处复现可加 --force")

    return errors, warnings


def cmd_workorder_draft(args):
    """写施工单草稿（2026-11-28 · 问卷 Q1=B）。

    B 的口径：AI 在出卷/定决策时就写好「交付物 + 验收判据」，开单弹窗直接带出；
    用户只改不对的地方。草稿单独放 `task-data/workorders.json`，不混进任务卡，也不改 decisions.md。
    """
    raw_ids = [x.strip() for x in re.split(r"[,，\s]+", args.decisions or "") if x.strip()]
    ids = []
    for x in raw_ids:
        if re.fullmatch(r"D-\d+(?:-\d+)?", x):
            ids.append(x)
        elif re.fullmatch(r"\d+", x):
            ids.append("D-" + x)
        else:
            print(f"决策 id 不合法：{x}（要 D-286 这种）", file=sys.stderr)
            return 2
    if not ids:
        print("至少要一条决策 id（--decisions D-286,D-287）", file=sys.stderr)
        return 2
    deliverable = (args.deliverable or "").strip()
    if not deliverable:
        print("--deliverable 不能为空：一句话说清做完什么样", file=sys.stderr)
        return 2
    criteria = []
    for raw in (args.criterion or []):
        m = re.match(r"^(cmd|file|str|num)\s*[:：]\s*(.+)$", raw.strip())
        if not m:
            print(f"判据格式不对：{raw}（要 cmd: / file: / str: / num: 开头）", file=sys.stderr)
            return 2
        criteria.append({"kind": m.group(1), "value": m.group(2).strip()})
    if not criteria:
        print("至少要一条 --criterion（cmd: … / file: …）", file=sys.stderr)
        return 2

    path = os.path.join(TASK_DIR, "workorders.json")
    data = {}
    if os.path.exists(path):
        try:
            with open(path, "r", encoding="utf-8") as f:
                data = json.load(f)
        except Exception:
            data = {}
    drafts = data.get("drafts") if isinstance(data, dict) and isinstance(data.get("drafts"), dict) else {}
    entry = {
        "title": (args.title or "").strip(),
        "deliverable": deliverable,
        "criteria": criteria,
        "owner": (args.owner or "").strip(),
        "priority": (args.priority or "").strip(),
        "updated": datetime.datetime.now().isoformat(timespec="seconds"),
    }
    for i in ids:
        drafts[i] = dict(entry)
    out = {"version": 1, "drafts": drafts}
    tmp = path + ".tmp"
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(out, f, ensure_ascii=False, indent=2)
        f.write("\n")
    os.replace(tmp, path)
    print(f"已写 {len(ids)} 条施工单草稿 → {path}")
    return 0


def _interrogation_gate_cli(card_id, next_body, field):
    """CLI 拷问闸：优先调桌面 TS 权威闸（同一套证据核验/判据执行），
    没有 Node/编译产物时只认同一份回合记录里的 accepted（不复制第二套执行器）。"""
    data_root = os.path.dirname(os.path.abspath(TASK_DIR))
    helper = os.path.join(ROOT, "desktop", "dist", "cli", "interrogation-gate.js")
    node = shutil.which("node")
    if node and os.path.isfile(helper):
        payload = json.dumps({
            "dataRoot": data_root,
            "cardId": str(card_id),
            "nextBody": str(next_body),
            "field": str(field or ""),
        }, ensure_ascii=False)
        try:
            _p = _REAL_POPEN([node, helper], stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                             stderr=subprocess.PIPE, text=True, encoding="utf-8",
                             creationflags=_NOWIN)
            _stdout, _stderr = _p.communicate(payload, timeout=90)
            _rc = _p.returncode
            out = (_stdout or "").strip()
            if out:
                try:
                    obj = json.loads(out)
                    if isinstance(obj, dict) and "ok" in obj:
                        return obj
                except Exception:
                    pass
            msg = ((_stderr or "") + " " + (out or "")).strip()[:300] or "无输出"
            return {"ok": False, "code": "interrogation-cli-error", "error": "拷问闸执行器失败：" + msg}
        except Exception as e:
            return {"ok": False, "code": "interrogation-cli-error", "error": "拷问闸执行器调不起来：" + str(e)}

    # 降级：只认已落盘的 accepted 回合与当前最终正文哈希一致；没有就拒绝（不猜、不自批）
    rounds_dir = os.path.join(data_root, "task-data", "拷问")
    want = hashlib.sha256(str(next_body).encode("utf-8")).hexdigest()
    if os.path.isdir(rounds_dir):
        for name in os.listdir(rounds_dir):
            if not name.endswith(".json"):
                continue
            try:
                with open(os.path.join(rounds_dir, name), encoding="utf-8") as f:
                    store = json.load(f)
            except Exception:
                continue
            for r in (store.get("rounds") or []) if isinstance(store, dict) else []:
                if not isinstance(r, dict):
                    continue
                if r.get("target") != "card:" + str(card_id) or r.get("phase") != "closure":
                    continue
                if r.get("status") != "accepted" or r.get("verdict") != "accepted":
                    continue
                base = r.get("base") or {}
                if isinstance(base, dict) and base.get("cardHash") == want:
                    return {"ok": True, "accepted": True, "code": "", "error": "", "round": r}
    return {
        "ok": False,
        "code": "interrogation-required",
        "error": "没有与这张卡当前正文匹配的 accepted 拷问回合；CLI 不能把没核过证据的卡直接放进待验收。",
    }


def cmd_done(args):
    """执行方（Hermes 等）完工回写：填结果记录 + 置待验收。幂等、异常不中断。

    新增：自动关联 _run_id 计算执行耗时，记录到 agent_runs 日志。
    """
    fn = os.path.join(TASK_DIR, args.id + ".md")
    if not os.path.exists(fn):
        print(f"任务不存在: {args.id}")
        return
    guard = _mtime_guard(fn, {"expected_mtime": args.expected_mtime})
    if guard:
        print(f"[拒绝] {guard}")
        return
    d = parse_task(fn)
    if d is None:
        print("解析失败")
        return

    # 开工拷问（2026-11-28 · 硬闸）：没写 5 答不许回写「待验收」。
    # 这是 DSH 之外（Hermes / CLI）的兜底：MCP 侧进「进行中」时就拦，CLI 侧在 done 拦。
    _iq = interrogation_check(d.get("_body") or "")
    if not _iq["ok"]:
        print("[拒绝] " + _iq["error"])
        return

    # ── 验收闸门（行为层体检）
    errors, warnings = _done_precheck(d, args)
    for w in warnings:
        print(f"[提醒] {w}")
    if errors:
        print("[拒绝] done 前置体检未通过：")
        for e in errors:
            print(f"  ✗ {e}")
        if not getattr(args, "force", False):
            print("  确认无误可加 --force 放行。")
            return
        print("  --force 已指定，继续回写。")

    # 收工闸（2026-11-29 · 暮雨：「用机制锁死，而不是等模型自觉」）
    # 交差必须带结果记录：改了什么 + 怎么验的。空手交差比不交更坏 —— 账上看不出差别。
    # ⚠ 放在 `_done_precheck` **之后**：那个体检本来就会报「没有结果记录」，
    #   两道闸的先后顺序决定错误话术（verify.py 按原文断言），别把它挤掉。
    #   本闸只在「有记录但没有可查证据」这一档补刀；--force 仍按原契约放行。
    _rec = " ".join(x for x in (
        str(d.get("结果记录") or ""),
        str(getattr(args, "结果", "") or ""),
        str(getattr(args, "证据", "") or ""),
    ) if str(x).strip())
    _cg = closure_check(d.get("_body") or "", _rec)
    if not _cg["ok"]:
        if not getattr(args, "force", False):
            print("[拒绝] " + _cg["error"])
            print("  这次可以直接带上：--结果 \"改了什么 / 怎么验的\"（含文件路径、cmd:、通过 N/M 之一）")
            return
        print("[提醒] 收工闸被 --force 跳过：" + _cg["error"].replace("收工闸未通过：", ""))

    if args.结果:
        old = (d.get("结果记录") or "").strip()
        d["结果记录"] = (old + "\n" if old else "") + args.结果.strip()
    if args.证据:
        old = (d.get("结果记录") or "").strip()
        d["结果记录"] = (old + "\n" if old else "") + f"证据：{args.证据.strip()}"
    if args.成本:
        cost_str = str(args.成本).strip()
        old = (d.get("结果记录") or "").strip()
        d["结果记录"] = (old + "\n" if old else "") + f"实际成本：{cost_str}"
        try:
            budget = d.get("预算") or {}
            if isinstance(budget, dict):
                budget["actual_cost"] = cost_str
                d["预算"] = budget
        except Exception:
            pass

    # 关联 run_id，计算执行耗时
    run_id = d.get("_run_id")
    if run_id:
        # 查找 started 记录
        runs = read_agent_runs(args.id)
        for r in runs:
            if r.get("run_id") == run_id and r.get("status") == "started":
                try:
                    start_ts = datetime.datetime.strptime(r["ts"], "%Y-%m-%dT%H:%M:%S")
                    duration = (datetime.datetime.now() - start_ts).total_seconds()
                    cost = args.成本 or r.get("cost")
                    log_agent_run(run_id, args.id, r.get("agent", "hermes"), "completed",
                                  cost=cost, duration=duration,
                                  detail=args.结果 or "")
                except Exception:
                    pass
                break
        d.pop("_run_id", None)  # 清理临时字段

    fy = str(d.get("附言") or "").strip()
    if fy:
        old = (d.get("结果记录") or "").strip()
        d["结果记录"] = (old + "\n" if old else "") + f"附言归档：{fy}"
        d["附言"] = ""            # 附言随 done 归档清空，下次派单是干净状态

    # 拷问闸（2026-12-21 · 第二刀）：CLI 回写接同一套 InterrogationRound 闸。
    # 用最终正文（与写盘同一 render_task）去问权威闸/同一份回合记录；不复制证据执行器。
    _final_body = render_task(d).split("\n---\n", 1)[1]
    _ig = _interrogation_gate_cli(args.id, _final_body, d.get("结果记录") or "")
    if not _ig.get("ok"):
        _ig_err = str(_ig.get("error") or "拷问闸未通过（没有 accepted 回合）")
        print("[拒绝] " + _ig_err)
        for _q in (_ig.get("questions") or [])[:5]:
            if isinstance(_q, dict):
                print(f"  - {_q.get('id', '?')}：{str(_q.get('text', ''))[:160]}")
        print("  CLI 不能绕过拷问闸：先用方寸 MCP/DSH 的 interrogation_answer_submit 提交回答+证据（或让方寸核过真实证据），再重试 done。")
        return

    d["状态"] = "待验收"
    if not str(d.get("创建") or "").strip():
        d["创建"] = _now_ts()
    d["更新"] = _bump_version(d.get("更新"))
    write_task_file(fn, d)
    log_activity("done", args.id, (args.结果 or "")[:80])
    print(f"OK: {args.id} 已回写结果并置为待验收")
    down = find_blockers(args.id)
    if down:
        print(f"提示：{len(down)} 个任务引用了本任务（当前仍被阻塞，验收置“完成”后自动解锁）：")
        for t in down:
            print(f"  - {t['id']}《{t['标题']}》[{t['状态']}]")
    else:
        print("提示：无下游任务引用本任务。")


def cmd_accept(args):
    """验收通过：仅“待验收”可裁 → “完成”。

    与看板验收按钮共用 api_review（同一裁决路径：验收清单门控 + 版本 bump +
    activity.log 审计）。此前 cli.py 只 import 了 api_review 却从未接线，
    CLI 侧验收只能靠手改文件两步走（2026-09-29 排查确认为死 import）。
    """
    ok, msg = api_review(args.id, "accept")
    if ok:
        print(f"OK: {args.id} 验收通过，已置为“完成”")
        down = find_blockers(args.id)
        if down:
            print(f"提示：{len(down)} 个任务阻塞引用本任务，已随验收解锁：")
            for t in down:
                print(f"  - {t['id']}《{t['标题']}》[{t['状态']}]")
    else:
        print(f"[拒绝] {msg}")


# 优先级排序权重（高在前）
_NEXT_PRIO_RANK = {"高": 0, "中": 1, "低": 2}


def _task_projects(t):
    p = t.get("项目") or []
    if isinstance(p, str):
        p = [p]
    return [str(x) for x in p if str(x).strip()]


# ── 认领（claim）与租约（2026-10-22 · 学 DSH 信箱模式的 claim/ack）──────────
# 背景：方寸此前只有“派活”和“交回”两个时刻，中间是黑的 —— 谁取走了没有记录。
# 两个 agent（Hermes + DSH）同时跑，各自 `next` 会拿到同一张卡各干一遍，
# 而界面上看起来一切正常。这里补上"谁取走了"这件事。
#
# ⚠ 为什么必须有租约（TTL）：agent 崩了不会来交回。认领若不设期限，那张卡就
#   **永远锁死** —— 谁 next 都跳过它，而它又没人做。锁死比重复干更糟：
#   重复干至少有人把活做了。
CLAIM_TTL_SECONDS = 2 * 3600


def _claim_lock_path():
    """锁文件路径（每次按 TASK_DIR 现算 —— 测试会把它指到临时目录）。"""
    return os.path.join(TASK_DIR, ".claim.lock")


def _claim_lock(timeout=3.0):
    """拿认领锁：O_CREAT|O_EXCL 是跨进程原子的（单机够用）。

    刻意**不上分布式锁 / sqlite / redis**：方寸是单机单进程 + 一个 CLI，
    DSH 那套自己都明说"不提供跨进程共识、不是分布式集群"。用文件就够。
    """
    lock = _claim_lock_path()
    t0 = time.time()
    while time.time() - t0 < timeout:
        try:
            fd = os.open(lock, os.O_CREAT | os.O_EXCL | os.O_WRONLY)
            try:
                os.write(fd, str(os.getpid()).encode())
            finally:
                os.close(fd)
            return True
        except FileExistsError:
            # 30 秒还没放掉的锁当垃圾（进程崩了留下的）—— 不清就会把所有人挡死
            try:
                if time.time() - os.path.getmtime(lock) > 30:
                    os.remove(lock)
                    continue
            except OSError:
                pass
            time.sleep(0.05)
    return False


def _claim_unlock():
    try:
        os.remove(_claim_lock_path())
    except OSError:
        pass


def _claim_expired(t, now=None):
    """这张卡的认领是否已过期（过期 = 可以重新被领）。没认领 = True。"""
    if not str(t.get("认领人") or "").strip():
        return True
    try:
        at = float(t.get("认领时间") or 0)
    except (TypeError, ValueError):
        return True          # 时间戳坏了 → 当没认领（宁可重复干，也不要锁死）
    if at <= 0:
        return True
    return (time.time() if now is None else now) - at > CLAIM_TTL_SECONDS


def _claim_left(t, now=None):
    """租约还剩多少秒（给提示语用）。没认领/已过期 → 0。"""
    if _claim_expired(t, now):
        return 0
    try:
        at = float(t.get("认领时间") or 0)
    except (TypeError, ValueError):
        return 0
    return max(0, int(CLAIM_TTL_SECONDS - ((time.time() if now is None else now) - at)))


def claim_task(tid, who):
    """把一张卡**原子地**认领下来。返回 (ok, msg)。

    ⚠ 为什么必须原子：两个 agent 同时 next，如果只是"各自选完写自己名字"，
      后写的会覆盖前写的 —— 两个都以为自己领到了，然后干同一张活。
      "检查 + 占用"必须是不可分的一步，所以这里有锁、拿锁后**重读**再判。
    """
    who = str(who or "").strip()
    if not who:
        return False, "认领要说明是谁（--claim hermes）"
    fn = os.path.join(TASK_DIR, str(tid) + ".md")
    if not os.path.exists(fn):
        return False, f"任务不存在: {tid}"
    if not _claim_lock():
        return False, "认领锁被别的进程占着（3 秒内没拿到），稍后重试"
    try:
        d = parse_task(fn)          # ← 拿锁后重读：别用加锁前看到的那份
        if d is None:
            return False, "解析失败"
        if str(d.get("状态") or "").strip() in ("完成", "驳回", "已取消"):
            return False, f"任务已是终态“{d.get('状态')}”，不用认领"
        if not _claim_expired(d):
            return False, (f"这张卡已被“{d.get('认领人')}”认领（还剩 "
                           f"{_claim_left(d) // 60} 分钟租约），不重复领")
        ok, msg = api_edit(str(tid), {"认领人": who, "认领时间": str(int(time.time()))})
        if not ok:
            return False, f"写入认领失败：{msg}"
        return True, "ok"
    finally:
        _claim_unlock()


def _task_rework_reason(t):
    """这张卡是不是“返工卡”，以及上次为什么被驳回。

    2026-10-30 暮雨第 3 条：他原意是“AI 会读驳回里的任务自己重做”，
    实际却只变成一张大号待办 —— 因为 `next` 只打印标题/优先级，**从来没把驳回理由
    交给 agent**。这里把理由取出来，`next` 会优先挑它、并把理由顶在最前面。
    兼容三种写法：独立字段 `驳回理由` / `reject_reason`，或老卡只写在结果记录里。
    """
    for k in ("驳回理由", "reject_reason"):
        v = str(t.get(k) or "").strip()
        if v:
            return v
    for line in reversed(str(t.get("结果记录") or "").splitlines()):
        s = line.strip()
        if not s:
            continue
        m = re.match(r"^(?:\[[^\]]+\]\s*)?(?:验收驳回|审批驳回|驳回)\s*[:：]?\s*(.*)$", s)
        if not m:
            continue
        reason = m.group(1).strip()
        if not reason or re.match(r"^（?没写理由）?$", reason):
            return ""
        return reason
    return ""


def _task_is_rework(t):
    """返工卡判定：有驳回理由，或有驳回时间，或结果记录里出现过驳回轨迹。

    理由可以为空（用户当时没写），但“它被驳回过”这件事必须让 agent 看见 ——
    空理由也是一条要求：先问清楚哪里不行，不要假装它是普通待办。
    """
    if _task_rework_reason(t):
        return True
    if str(t.get("驳回时间") or t.get("reject_at") or "").strip():
        return True
    return "驳回" in str(t.get("结果记录") or "")


def _pick_next(active, project=None, include_claimed=False):
    """挑“下一个该做的”：返工卡最优先，其次待办先于进行中，再按 优先级 → 有无截止 → 截止 → 派活时间。

    `include_claimed=False` 时**跳过别人正领着且租约未到期的卡** —— 这一句就是
    “两个 agent 不会拿到同一张”的落点。过期的不跳过：那是崩掉的 agent 留下的，
    得让下一个补上（锁死比重复干更糟）。
    """
    cands = []
    now = time.time()
    for t in active:
        if is_frozen_task(t):
            continue
        # 2026-11-21 暮雨：驳回卡不需要先退回待办 —— AI 直接读驳回卡开工，
        # 少一次搬运、也少一次“退回后没人看”。返工判定与理由在下面照常输出。
        if str(t.get("状态") or "").strip() not in ("待办", "进行中", "驳回"):
            continue
        if project and project not in _task_projects(t):
            continue
        if not include_claimed and not _claim_expired(t, now):
            continue
        cands.append(t)

    def key(t):
        st = str(t.get("状态") or "").strip()
        # 返工卡排最前：驳回理由还没被处理，就不该和普通待办一起排优先级。
        return (
            0 if _task_is_rework(t) else 1,
            0 if st in ("驳回", "待办") else 1,
            _NEXT_PRIO_RANK.get(str(t.get("优先级") or "").strip(), 3),
            0 if str(t.get("截止") or "").strip() else 1,
            str(t.get("截止") or ""),
            -float(t.get("派活时间") or 0),
            str(t.get("创建") or ""),
        )

    cands.sort(key=key)
    return cands


def _read_usage_stat(task_id, days=30):
    """这张卡近 N 天被读过几次（数据源 = MCP 计量日志 `mcp-usage.jsonl`，只读）。

    为什么要这个（卡 006，2026-10-25）：“看板任务一堆待办，很多我都不知道到底做了没有。”
    状态字段只反映"有人改过它"，不反映"有人读过它" —— 一张卡放三个月没人打开，
    和"今天刚看过准备做"在数据上一模一样。这个函数就是补那一维。
    坏行跳过、文件不存在返回 0：计量是附加信息，不能因为它坏了让 next 报错。
    """
    out = {"reads": 0, "last": "", "via": ""}
    if not task_id:
        return out
    p = os.path.join(DATA_DIR, "mcp-usage.jsonl")
    if not os.path.exists(p):
        return out
    since = (time.time() - days * 86400) if days and days > 0 else 0
    try:
        with open(p, "r", encoding="utf-8") as f:
            for line in f:
                s = line.strip()
                if not s:
                    continue
                try:
                    ev = json.loads(s)
                except Exception:
                    continue
                ids = ev.get("ids") or []
                if task_id not in [str(x) for x in ids]:
                    continue
                ts = str(ev.get("ts") or "")
                try:
                    epoch = datetime.datetime.fromisoformat(ts.replace("Z", "+00:00")).timestamp()
                except Exception:
                    epoch = 0
                if since and epoch and epoch < since:
                    continue
                out["reads"] += 1
                if not out["last"] or ts > out["last"]:
                    out["last"] = ts
                    out["via"] = str(ev.get("via") or "")
    except Exception:
        return {"reads": 0, "last": "", "via": ""}
    return out


def cmd_next(args):
    """给出“下一个该做什么”—— agent 面入口（next 取活 / done 回写 / status 看全局）。

    一条命令同时拿到：可执行任务 + 所属**项目方针卡**（使命/目标/场景/边界）。
    方针随入口下发，是“约束力来自唯一入口”的落点 —— 不指望 agent 自己跑去读文件。
    """
    fmt = getattr(args, "format", "text") or "text"
    project = getattr(args, "project", None)

    picked = _pick_next(load_tasks(None, "active"), project)

    # ── 认领（--claim <名字>）：把“选中”和“占住”做成一个动作 ──────────
    # 为什么不是在输出之后再写：两个 agent 同时跑，各自"选完再各写自己名字"，
    # 后写的会覆盖前写的 —— 两个都以为自己领到了，然后干同一张活。必须原子。
    claim_who = str(getattr(args, "claim", "") or "").strip()
    claim_msg = ""
    if claim_who:
        got = None
        for cand in picked:
            ok, msg = claim_task(cand.get("id") or "", claim_who)
            if ok:
                got = cand
                break
            claim_msg = msg
        if got is None:
            picked = []
            claim_msg = claim_msg or "候选都被别人领走了"
        else:
            # 认领成功后**重读**：要把刚写进去的认领人/认领时间读回来给 agent 看
            _fn = os.path.join(TASK_DIR, str(got.get("id")) + ".md")
            got = parse_task(_fn) or got
            picked = [got] + [x for x in picked if (x.get("id") or "") != (got.get("id") or "")]

    if fmt == "json":
        head = picked[0] if picked else None
        projs = _task_projects(head) if head else []
        print(json.dumps({
            "count": len(picked),
            # 认领（2026-10-22）：agent 要能直接判"这张现在是我的"以及"租约还剩多久"
            "claimed_by_me": bool(claim_who and head and str(head.get("认领人") or "") == claim_who),
            "claim_error": claim_msg if (claim_who and not picked) else "",
            "claim_ttl_seconds": CLAIM_TTL_SECONDS,
            "next": head,
            # 返工卡（2026-10-30 暮雨第 3 条）：agent 必须读到上次为什么被驳回，
            # 否则“退回返工”只是把它变成一张大号待办。
            "rework": {
                "is_rework": bool(head and _task_is_rework(head)),
                "reason": _task_rework_reason(head) if head else "",
            },
            "policy": read_policy(projs[0]) if projs else None,
            # 被读过几次（卡 006）：agent 应能判断"这是不是一张没人碰过的卡"
            "usage": _read_usage_stat(head.get("id") or "") if head else {"reads": 0, "last": "", "via": ""},
            # 立项契约（REV-002）：只在读，方寸不写他人仓库；缺契约时 exists=False，由调用方显式处理。
            "contract": read_contract(projs[0]) if projs else None,
            "candidates": [
                {"id": t.get("id"), "标题": t.get("标题"), "状态": t.get("状态"),
                 "优先级": t.get("优先级"), "截止": t.get("截止"),
                 "返工": bool(_task_is_rework(t)),
                 "项目": _task_projects(t)}
                for t in picked[:10]
            ],
        }, ensure_ascii=False, indent=2))
        return

    if not picked:
        scope = f"项目“{project}”" if project else "全部项目"
        if claim_who:
            # ⚠ 这句必须说清：agent 只看到"没活"会以为真没事，实际是活都被别人领着 ——
            #   两者的后续动作完全不同（一个是等，一个是去抢别人的）
            print(f"没领到活：{claim_msg}")
            holders = [x for x in load_tasks(None, "active") if not _claim_expired(x)]
            if holders:
                print("")
                print("现在被别人领着、租约还没到期的：")
                for h in holders[:5]:
                    print(f"  {h.get('id')}  {h.get('标题') or ''}"
                          f"  ← {h.get('认领人')}（还剩 {_claim_left(h) // 60} 分钟）")
            return
        print(f"没有可执行任务（{scope}）：没有处于“待办 / 进行中 / 驳回”的任务。")
        return

    t = picked[0]
    tid = t.get("id") or ""
    projs = _task_projects(t)

    print("下一个可执行任务")
    print("─" * 46)
    print(f"  id      : {tid}")
    print(f"  标题    : {t.get('标题') or ''}")
    print(f"  项目    : {'、'.join(projs) or '（无）'}")
    print(f"  状态    : {t.get('状态') or ''}")
    # 返工卡（2026-10-30 暮雨第 3 条）：把“上次为什么被打回”顶到标题下面。
    # 没有这一行，agent 只会看到一张普通待办，然后原样重做一遍。
    if _task_is_rework(t):
        _rw = _task_rework_reason(t)
        print("  返工    : 是（上次被驳回）")
        if _rw:
            print(f"  驳回理由: {_rw}")
            print("  返工要求: 先解决上面这条理由，再动手；不要把原方案原样重交")
        else:
            print("  驳回理由: 当时没写 —— 先问清楚哪里不行，不要按普通待办直接开做")
            print("  返工要求: 不要把原方案原样重交")
    # 认领（2026-10-22）：三种状态说三句不同的话 —— 别让 agent 自己猜
    _cb = str(t.get("认领人") or "").strip()
    if _cb and not _claim_expired(t):
        print(f"  认领    : {_cb}（你，租约还剩 {_claim_left(t) // 60} 分钟）"
              if _cb == claim_who else f"  认领    : {_cb}（还剩 {_claim_left(t) // 60} 分钟）")
    elif _cb:
        print(f"  认领    : 原由“{_cb}”认领，**租约已过期**（八成是那个 agent 崩了）—— 你可以接")
    else:
        print("  认领    : 还没人领" + ("（这次没加 --claim，所以也没占住它）" if not claim_who else ""))
    print(f"  优先级  : {t.get('优先级') or '（未设）'}")
    print(f"  截止    : {t.get('截止') or '（未设）'}")
    # 触发条件 + 被读过（卡 006）：前者回答"这张为什么现在该做"，后者回答"有没有人真碰过"。
    # 两者都**只用已有字段推导**，不编新的业务含义。
    _trig = []
    if str(t.get("优先级") or "") == "高":
        _trig.append("高优先")
    _dl = str(t.get("截止") or "").strip()
    if _dl:
        _trig.append("截止 " + _dl)
    _blk = t.get("阻塞") or []
    if isinstance(_blk, list) and _blk:
        _trig.append(f"被 {len(_blk)} 张卡挡着")
    print("  触发条件: " + (" · ".join(_trig) if _trig else "无硬条件（按优先级排）"))
    _us = _read_usage_stat(tid)
    if _us["reads"]:
        print(f"  被读过  : {_us['reads']} 次（最近 {_us['last'][:16].replace('T', ' ')}，via {_us['via']}）")
    else:
        print("  被读过  : 近 30 天 0 次 —— 这张卡还没被任何 agent 打开过")
    if str(t.get("附言") or "").strip():
        print(f"  附言    : {str(t.get('附言')).strip()}")
    body = str(t.get("正文") or t.get("_body") or "").strip()
    if body:
        # 跳过模板骨架行（## 小节标题、空 checkbox、分隔线），只留真有信息量的
        lines = []
        for ln in body.splitlines():
            s = ln.strip()
            if not s or s.startswith("#") or s in ("-", "---", "- [ ]", "- [x]"):
                continue
            lines.append(s)
            if len(lines) >= 3:
                break
        if lines:
            print("  摘要    : " + " / ".join(x[:60] for x in lines))

    # 立项契约（REV-002）：与任务书同一口径 —— 契约第一个读者是 AI，取活时就该看到；
    # 缺契约时 contract_prompt_lines 输出“缺失 + 条款 1/4”显式提示（不静默跳过）。
    if projs:
        _ct = read_contract(projs[0])
        print("")
        for _ln in contract_prompt_lines(_ct.get("repo") or ""):
            print(_ln)

    policy = read_policy(projs[0]) if projs else None
    print("")
    if policy:
        print(f"项目方针（{projs[0]}）—— 必须遵守")
        print("─" * 46)
        for k in ("使命", "当前目标", "应用场景", "方针边界"):
            v = str(policy.get(k) or "").strip()
            if v:
                print(f"  {k}: {v}")
    elif projs:
        print(f"（项目“{projs[0]}”尚未立方针卡 —— 可在桌面版设置页“项目方针”补）")

    print("")
    print("回写命令：")
    print(f"  python tegula.py done {tid} --结果 \"一句话结果\" --证据 \"产物路径或测试输出\"")
    if len(picked) > 1:
        print("")
        print(f"（后面还有 {len(picked) - 1} 个可执行任务）")


# ---------- 资料路径：白名单校验 + 系统默认程序打开（看板可点击） ----------

def cmd_open(args):
    """双击入口：服务随进程起，pywebview 原生窗口打开，窗口全关服务自退。"""
    # 优先读端口文件找已有服务
    existing = _read_port_file()
    if existing and not getattr(args, "tray", False):
        # 已有服务在跑，直接连
        import webview
        webview.create_window("方寸 tegula", f"http://127.0.0.1:{existing}/",
                              width=1280, height=860, min_size=(1024, 640))
        webview.start()
        return

    port = args.port
    tray_mode = getattr(args, "tray", False)
    reuse = False
    if tegula_alive(port):
        reuse = True
    else:
        free = find_free_port(PORT_POOL_START, PORT_POOL_END)
        if free is None:
            print(f"[错误] 端口池 [{PORT_POOL_START}-{PORT_POOL_END}] 全部占满。")
            return
        port = free

    if reuse and not tray_mode:
        # 已有看板在跑：直接唤窗
        _write_port_file(port)
        import webview
        webview.create_window("方寸 tegula", f"http://127.0.0.1:{port}/",
                              width=1280, height=860, min_size=(1024, 640))
        webview.start()
        return

    # 后台启动 HTTP 服务
    srv = QServer(("127.0.0.1", port), Handler)
    _write_port_file(port)
    server_thread = threading.Thread(target=srv.serve_forever, daemon=True)
    server_thread.start()
    # 等待服务就绪
    for _ in range(20):
        time.sleep(0.5)
        if tegula_alive(port):
            break

    if tray_mode and _PYSTRAY_AVAILABLE:
        print(f"[托盘] 已进入系统托盘模式")
        tray = TrayManager(srv, port)
        try:
            tray.run()
        except KeyboardInterrupt:
            pass
        finally:
            _clear_port_file()
        return

    import webview
    webview.create_window("方寸 tegula", f"http://127.0.0.1:{port}/",
                          width=1280, height=860, min_size=(1024, 640))
    webview.start()
    # 窗口关闭后停止服务
    srv.shutdown()
    _clear_port_file()


# ---------- doctor：文件健康自检 ----------
def cmd_doctor(args):
    """只读体检：frontmatter 可解析性 / 锁版本字段 / 阻塞引用完整性 / registry 一致性。0 error 才算健康。"""
    errs, warns, n_active, n_meta = [], [], 0, 0
    ids = set()
    for base in _all_task_dirs():
        if not os.path.isdir(base):
            continue
        for fn0 in sorted(os.listdir(base)):
            if not TASKFN.match(fn0):
                if fn0.endswith(".md") and not fn0.startswith("_"):
                    n_meta += 1          # 简报/清单等非任务文件，不体检也不算错
                continue
            tid = fn0[:-3]
            d = parse_task(os.path.join(base, fn0))
            if d is None:
                errs.append(f"{tid}: frontmatter 无法解析")
                continue
            ids.add(tid)
            if base == TASK_DIR:
                n_active += 1
            # 状态白名单（2026-10-06 卡 008）：非法状态会让看板分组语义不明、
            # gen-progress 单列一类（当年 `task-mingjian-template-20260925` 写了“待处理”
            # —— 那是日志页的分区叫法，被手写进了任务卡）。判据在 core.illegal_status，
            # 与 STATUSES 同源；这里是数据契约，报 error。
            _st_bad = illegal_status(d.get("状态"))
            if _st_bad:
                errs.append(f"{tid}: 状态“{_st_bad}”不在合法取值里（{'/'.join(STATUSES)}）")
            if not str(d.get("创建") or "").strip():
                warns.append(f"{tid}: 缺 创建 时间戳")
            if not str(d.get("更新") or "").strip():
                warns.append(f"{tid}: 缺 更新 时间戳（乐观锁回退 mtime）")
            for dep in [str(x).strip() for x in (d.get("阻塞") or []) if str(x).strip()]:
                if dep == tid:
                    errs.append(f"{tid}: 阻塞自己（自环）")
                elif dep not in ids and locate_task(dep) is None:
                    errs.append(f"{tid}: 阻塞引用不存在的任务 {dep}")

    # --- registry 一致性检查 ---
    reg_issues = check_registry_consistency()
    for ri in reg_issues:
        if ri.startswith("[hermes 不可达]"):
            errs.append(ri)
        else:
            warns.append(ri)

    print(f"doctor：扫描 {len(ids)} 个任务（活跃 {n_active}，含归档/回收站）"
          + (f"，跳过 {n_meta} 个非任务 md" if n_meta else ""))
    for e in errs:
        print(f"[error] {e}")
    for w in warns:
        print(f"[warn]  {w}")
    if not errs and not warns:
        print("全部健康。")
    return 2 if errs else 0


# ---------- 项目状态感知（P0）----------

def cmd_roadmap(args):
    """查看路线图：自动从任务聚合的战略视图。"""
    project = getattr(args, "project", None)
    fmt = getattr(args, "format", "text")
    brief = getattr(args, "brief", False)
    
    data = get_roadmap_cached(project)
    
    if fmt == "json":
        print(json.dumps(data, ensure_ascii=False, indent=2))
        return
    
    if brief:
        # 简报模式：每项目一行
        for p in data["projects"]:
            active_batches = [b["name"] for b in p["batches"] if b["status"] == "active"]
            pending = [b["name"] for b in p["batches"] if b["status"] == "pending"]
            blockers = len(p["blockers"])
            print(f"{p['name']:<12} {'🟢' if p['health'] == 'active' else '🟡' if p['health'] == 'stuck' else '⚪'} "
                  f"进行中: {', '.join(active_batches) or '无'} | "
                  f"待办: {', '.join(pending) or '无'} | "
                  f"阻塞: {blockers}")
        if data["cross_project"]:
            print(f"跨项目：{' | '.join(data['cross_project'])}")
        return
    
    # text 模式（详细输出）
    now = datetime.datetime.now().strftime("%Y-%m-%d %H:%M")
    print(f"方寸路线图 · {now}")
    print("═" * 55)
    
    for p in data["projects"]:
        icon = "🟢" if p["health"] == "active" else "🟡" if p["health"] == "stuck" else "⚪"
        print(f"{icon} {p['name']} ({p['id']}) — {p['health']}")
        
        # 批次列表
        for b in p["batches"]:
            bicon = {"active": "▶", "pending": "○", "blocked": "⛔", "completed": "✓"}.get(b["status"], "?")
            print(f"   {bicon} {b['name']:<12} [{b['status']}] {b['done']}/{b['total']}")
            for t in b["tasks"]:
                print(f"      - [{t['status']}] {t['id']} {t['title']}")
        
        # 阻塞
        if p["blockers"]:
            print(f"   ⛔ 阻塞：")
            for blk in p["blockers"][:3]:
                print(f"      {blk['task_id']}《{blk['title']}”被 {blk['blocker_id']} 阻塞")
        
        # 建议
        if p["next_actions"]:
            print(f"   💡 下一动作：")
            for act in p["next_actions"][:2]:
                print(f"      {act['task_id']}《{act['title']}”[{act['batch']}] P={act['priority']}")
        
        print()
    
    # 跨项目建议
    if data["cross_project"]:
        print("─" * 55)
        print("跨项目建议：")
        for i, s in enumerate(data["cross_project"], 1):
            print(f"  {i}. {s}")
        print()


def cmd_roadmap_full(args):
    """查看增强路线图：含历史趋势、里程碑追踪、并行建议。"""
    project = getattr(args, "project", None)
    fmt = getattr(args, "format", "text")
    data = get_roadmap_full(project)
    if fmt == "json":
        print(json.dumps(data, ensure_ascii=False, indent=2))
        return
    now = datetime.datetime.now().strftime("%Y-%m-%d %H:%M")
    print(f"方寸路线图（增强版）· {now}")
    print("═" * 60)
    for p in data["projects"]:
        icon = "🟢" if p["health"] == "active" else "🟡" if p["health"] == "stuck" else "⚪"
        print(f"{icon} {p['name']} ({p['id']}) — {p['health']}")
        for b in p["batches"]:
            bicon = {"active": "▶", "pending": "○", "blocked": "⛔", "completed": "✓"}.get(b["status"], "?")
            bar_len = 10
            filled = round(b["done"] / b["total"] * bar_len) if b["total"] else 0
            bar = "█" * filled + "░" * (bar_len - filled)
            pct = round(b["done"] / b["total"] * 100) if b["total"] else 0
            print(f"   {bicon} {b['name']:<12} [{b['status']}] {bar} {b['done']}/{b['total']} ({pct}%)")
        if p["blockers"]:
            print(f"   ⛔ 阻塞：")
            for blk in p["blockers"][:2]:
                print(f"      {blk['task_id']}《{blk['title']}”被 {blk['blocker_id']} 阻塞")
        if p["next_actions"]:
            print(f"   💡 下一动作：")
            for act in p["next_actions"][:2]:
                print(f"      {act['task_id']}《{act['title']}”[{act.get('batch', '')}] P={act.get('priority', '')}")
        print()
    if data["milestones"]:
        print("─" * 60)
        print("🎯 里程碑追踪：")
        for m in data["milestones"][:10]:
            if m["status"] == "completed":
                print(f"   ✅ {m['project_name']} · {m['milestone']}（{m['tasks_done']}/{m['tasks_total']}）")
            elif m["status"] == "in_progress":
                print(f"   ▶ {m['project_name']} · {m['milestone']}（{m['progress']}%）")
            elif m["status"] == "ready":
                print(f"   🚀 {m['project_name']} · {m['milestone']}（{m['tasks_done']}/{m['tasks_total']}）")
    if data["parallel_suggestions"]:
        print()
        print("💡 并行建议：")
        for s in data["parallel_suggestions"]:
            print(f"   · {s['reason']}")
    if data["trend"]:
        print()
        print("📈 历史趋势（近 7 天快照）：")
        for pid, snaps in data["trend"].items():
            if snaps:
                latest = snaps[-1]
                print(f"   {latest['name']}：活跃={latest['active']} 完成={latest['completed']} 阻塞={latest['blocked']}（{len(snaps)} 个快照）")
    if data["cross_project"]:
        print()
        print("─" * 60)
        print("跨项目建议：")
        for s in data["cross_project"]:
            print(f"   {s}")
    print()


def cmd_competitor(args):
    """竞品档案（2026-11-07）。add / list / report 三个动作。

    口径：方寸**不联网、不自建爬虫** —— add 只登记地址与关注点，并生成一份"给 agent 的采集任务单"；
    report 只读 agent 回填的结果。没有数据就明说"要 agent 去采"，**不许输出一张空报表冒充成功**。
    """
    act = str(getattr(args, "action", "") or "")

    if act == "add":
        ok, msg = core.add_competitor(args.project, args.name, args.url, getattr(args, "focus", "") or "")
        print(("✓ " if ok else "✗ ") + msg)
        if not ok:
            return 1
        task = core.write_competitor_task(args.project)
        if task:
            print(f"采集任务单：{task}")
            print("  下一步：把这份单子交给 agent 去采（方寸自己不联网）")
        return 0

    if act == "list":
        data = core.load_competitors(getattr(args, "project", "") or None)
        if not data:
            print("还没有登记任何竞品。登记一条：tegula competitor add --project <项目id> --name <名字> --url <地址>")
            return 0
        for pid, rows in sorted(data.items()):
            print(f"\n{pid}（{len(rows)} 个）")
            for r in rows:
                focus = f"  关注：{r['focus']}" if r["focus"] else ""
                print(f"  · {r['name']}  {r['url']}{focus}")
        return 0

    if act == "report":
        pid = getattr(args, "project", "") or ""
        rows = core.competitor_reports(pid)
        if not rows:
            # ⚠ 这是"没数据"，不是"没有变化" —— 两者差着一整轮采集
            where = core.competitors_dir(pid) if pid else core.competitors_dir()
            print("没有采集数据 —— 需要 agent 按采集任务单去采（方寸不联网、不自建爬虫）。")
            print(f"  任务单/回填目录：{where}")
            return 0
        for name, text in rows:
            print(f"\n===== {name} =====")
            print(text.rstrip())
        return 0

    print("用法：tegula competitor {add|list|report} …")
    return 1


def cmd_status(args):
    """显示项目健康状态：全部或指定项目。"""
    reg = load_all_projects()
    if not reg:
        print("registry.yaml 为空或不存在。")
        return

    target = getattr(args, "id", None)
    if target:
        reg = [p for p in reg if p.get("id") == target]
        if not reg:
            print(f"项目不存在: {target}")
            return

    statuses = [scan_project_status(p) for p in reg]

    if getattr(args, "format", "text") == "json":
        print(json.dumps(statuses, ensure_ascii=False, indent=2))
        return

    icons = {"active": "●", "stuck": "◎", "dormant": "○", "idle": "△", "unknown": "?", "released": "✅"}
    for s in statuses:
        print(f"{icons.get(s['health'], '?')} {s['name']:<14} {s['summary']}")

    # --- 超时预警 ---
    timeouts = find_timeout_tasks()
    if timeouts:
        print(f"\n⚠️ 超时未回写（>{24}h）：")
        for t in timeouts:
            print(f"  - {t['id']}《{t['title']}》{t['hours']}h")

    # --- 建议层 ---
    all_sugs = []
    for s in statuses:
        sugs = suggest_actions(s)
        for u in sugs:
            all_sugs.append(f"- {s['name']}：{u}")

    if len(statuses) > 1:
        cross = suggest_cross_project(statuses)
        for u in cross:
            all_sugs.append(f"- {u}")

    if all_sugs:
        print(f"\n💡 建议：")
        for u in all_sugs:
            print(f"  {u}")


def cmd_report(args):
    """生成项目状态报告文件（project-status.md）。"""
    reg = load_all_projects()
    if not reg:
        print("registry.yaml 为空或不存在。")
        return

    statuses = [scan_project_status(p) for p in reg]
    health_order = {"active": 0, "stuck": 1, "idle": 2, "dormant": 3, "unknown": 4}
    released = [s for s in statuses if s["health"] == "released"]
    active = [s for s in statuses if s["health"] != "released"]
    active.sort(key=lambda s: (health_order.get(s["health"], 5), s["name"]))

    brief = getattr(args, "brief", False)
    now = datetime.datetime.now().strftime("%Y-%m-%d %H:%M:%S")

    lines = ["# 方寸项目状态报告", f"- 生成时间: {now}", f"- 活跃项目: {len(active)}", ""]

    if not brief and released:
        lines += [f"- 已发布: {len(released)}", ""]

    if not brief:
        lines += ["## 概览", "", "| 项目 | 健康度 | 最近提交 | 未提交改动 | 任务 | 阻塞 |",
                  "|------|--------|----------|------------|------|------|"]
        labels = {"active": "🟢 活跃", "stuck": "🔴 卡住", "dormant": "⚪ 停滞",
                  "idle": "🟡 空闲", "unknown": "❓ 未知", "released": "✅ 已发布"}
        for s in active:
            g, t = s["git"], s["tasks"]
            lc = _relative_time(g["last_commit_days"])
            lines.append(f"| {s['name']} | {labels.get(s['health'], '❓')} | {lc} | "
                         f"{g['uncommitted']}文件 | {t['total']}个 | {t['blocked']} |")
        lines.append("")

    if not brief:
        lines.append("## 详情")
    lines.append("")

    for s in active:
        if brief:
            icons = {"active": "🟢", "stuck": "🔴", "dormant": "⚪", "idle": "🟡", "unknown": "❓"}
            parts = [f"{icons.get(s['health'], '❓')} {s['name']}"]
            g, t = s["git"], s["tasks"]
            if g["last_commit_days"] is not None:
                parts.append(f"最近提交: {_relative_time(g['last_commit_days'])}")
            if g["uncommitted"]:
                parts.append(f"未提交: {g['uncommitted']}文件")
            if t["total"]:
                # ⚠ 每个标签必须对应它自己的桶（2026-10-27 修）：
                #   原先把 `done` 当成“待验收”显示，而 core 里 `done` 统计的是“完成+驳回”
                #   → 报告长期在报一个不存在的数（全库 0 张待验收，报告却写 26）。
                tp = []
                if t.get("active"): tp.append(f"{t['active']}进行中")
                if t.get("accepting"): tp.append(f"{t['accepting']}待验收")
                if t.get("waiting_approval"): tp.append(f"{t['waiting_approval']}待审批")
                if t.get("pending"): tp.append(f"{t['pending']}待办")
                if t.get("blocked"): tp.append(f"{t['blocked']}阻塞")
                if t.get("done"): tp.append(f"{t['done']}完成")
                if t.get("rejected"): tp.append(f"{t['rejected']}驳回")
                if t.get("draft"): tp.append(f"{t['draft']}草稿")
                if tp:
                    parts.append(f"任务: {', '.join(tp)}")
            lines.append("- " + " | ".join(parts))
        else:
            lines += [f"### {s['name']} (`{s['id']}`)",
                      f"- 仓库: `{s['repo']}`",
                      f"- 分支: `{s['git']['active_branch'] or 'N/A'}`",
                      f"- 健康度: **{s['health']}**",
                      f"- {s['summary']}", ""]

    # --- 已发布项目（折叠/隔离）---
    if released:
        if brief:
            lines.append("")
            lines.append("---")
            lines.append("")
            for s in released:
                lines.append(f"✅ {s['name']} — {s['summary']}")
        else:
            lines += ["", "---", "", "## 已发布", ""]
            for s in released:
                lines.append(f"- **{s['name']}** — 已发布 / 无后续计划")

    out = os.path.join(ROOT, "project-status.md")
    if getattr(args, "output", None):
        out = args.output

    with open(out, "w", encoding="utf-8") as f:
        f.write("\n".join(lines) + "\n")
    print(f"报告已生成: {out}")


# ---------- CLI ----------
def cmd_new(args):
    ok, tid = api_new({
        "标题": args.title,
        "项目": args.项目 or ["fangcun-base"],
        "状态": args.状态,
        "批次": args.批次,
        "截止": args.截止,
        "优先级": args.优先级,
        "来源": args.来源,
        "指派": args.指派,
        "验收": args.验收,
    })
    print(f"已创建任务: {tid}")


def cmd_archify(args):
    """导入 archify 技能卡（清单第 9 条）。只导入、不分发；来源如实保留。"""
    if args.archify_cmd != "import":
        print(f"未知子命令：{args.archify_cmd}", file=sys.stderr)
        return 2
    proj = [args.项目] if args.项目 else None
    ok, r = archify_import(args.file, project=proj, title=args.标题, dry_run=args.dry_run)
    if not ok:
        print(r.get("error", "导入失败"), file=sys.stderr)
        return 1
    if r.get("dryRun"):
        print("✓ 校验通过（--dry-run：没有写任何文件）")
        print(f"  标题：{r['标题']}")
        print(f"  图型：{r['图型']}")
        print(f"  条目：{r['条目数']}")
        print(f"  摘要：{r['摘要字符数']} 字符")
        return 0
    print(f"✓ 已导入 archify 卡 → {r['id']}")
    print(f"  标题：{r['标题']}")
    print(f"  图型：{r['图型']}｜条目：{r['条目数']}")
    print(f"  卡片：{r['path']}（原卡 JSON 存在“架构”字段）")
    return 0


# ---------- AI 规划写回层（2026-10-12，方案卡：AI 规划功能 2.5 天主体） ----------
# 2026-11-20 暮雨：BYOK 退场，方寸不再调模型。命令名/参数保留（agent 脚本不会找不到），
# 但不再 import tegula_writeback / tegula_llm，也不产生任何模型调用。
def _byok_retired(cmd: str) -> int:
    print(
        f"{cmd} 已退役：方寸不再自己调模型。请在 DSH 桌面版里做，"
        f"或用 MCP/CLI 的任务接口把结果写回。",
        file=sys.stderr,
    )
    return 1


def cmd_ai_plan(args):
    return _byok_retired("ai-plan")


def cmd_ai_brief(args):
    return _byok_retired("ai-brief")


def cmd_ai_doc(args):
    """文档一键转任务：入口保留，模型调用已退役。"""
    return _byok_retired("ai-doc")


def cmd_arch_profile(args):
    """项目分层档案（2026-10-17 四件补立项③）：骨架必出，AI 解读追加，落笔记留档。"""
    import datetime as _dt
    from tegula.core import build_arch_profile, api_note_create
    md, err = build_arch_profile(args.id)
    if err:
        print(f"失败：{err}", file=sys.stderr)
        return 1
    # 2026-11-20 BYOK 退场：骨架必出；不再追加 AI 解读（模型全走 DSH）。
    title = md.splitlines()[0].lstrip("# ").strip() if md.splitlines() else f"项目分层档案 · {args.id}"
    ok, nid = api_note_create(f"{title}（{_dt.date.today().isoformat()}）", md)
    if ok:
        print(f"已落笔记 {nid}（可回看可改；同日重跑会多存一版）")
    else:
        print(f"笔记落盘失败（{nid}），档案仅在下方输出", file=sys.stderr)
    sys.stdout.write(md)
    return 0


def cmd_project_brief(args):
    """项目上下文一键包（2026-10-16 批次 1b）：一条命令产出完整项目上下文。

    此前派活单只有**单任务包**（契约节选+项目事实+结构地图），agent 缺“整项目全局视野”——
    本命令把立项契约全文+方针卡+在途任务+最近决策卡+进度聚合拼成一份 Markdown，
    喂给 agent 即有全局上下文。MCP 侧同步暴露（工具名 project_brief）。"""
    from tegula.core import build_project_brief
    md, err = build_project_brief(args.id)
    if err:
        print(f"失败：{err}", file=sys.stderr)
        return 1
    if getattr(args, "out", ""):
        import io as _io
        with open(args.out, "w", encoding="utf-8", newline="\n") as f:
            f.write(md)
        print(f"已写入 {args.out}（{len(md)} 字符）")
    else:
        sys.stdout.write(md)
    return 0


def cmd_ai_trace(args):
    """AI 调用链留痕查看（2026-10-17 四件补立项之一）。
    每次模型调用一行元数据（时间/触发点/模型/字符数/耗时/成败），不落正文——
    回答“AI 到底干了多少活、哪次挂的、花在哪”。"""
    from tegula_llm import read_trace
    data = read_trace(limit=args.limit, date=args.date, trigger=args.trigger)
    if data.get("error"):
        print(f"失败：{data['error']}", file=sys.stderr)
        return 1
    s = data.get("summary") or {}
    if not s.get("count"):
        print(f"（暂无留痕。留痕文件：{data.get('path', '')}）")
        return 0
    print(f"共 {s['count']} 次调用：成功 {s['ok']} / 失败 {s['fail']}；"
          f"入参 {s['prompt_chars']} 字符，出参 {s['completion_chars']} 字符，"
          f"总耗时 {s['duration_ms'] / 1000:.1f}s")
    print(f"留痕文件：{data.get('path', '')}")
    print("")
    for r in data["records"]:
        ts = str(r.get("ts", ""))[:19]
        trig = str(r.get("trigger", ""))
        mdl = str(r.get("model", ""))[:24]
        io_str = f"{r.get('prompt_chars', 0)}/{r.get('completion_chars', 0)}"
        dur = f"{int(r.get('duration_ms') or 0) / 1000:.1f}s"
        if r.get("ok"):
            status = "成功"
        else:
            status = "失败" + (f"（{r.get('error', '')[:80]}）" if r.get("error") else "")
        print(f"{ts}  {trig:<34} {mdl:<24} {io_str:>14}  {dur:>7}  {status}")
    return 0


# ---------- 决策卡（2026-10-12；三态 2026-10-14 改白话：有效/已撤销/已合并）----------
def cmd_decision(args):
    """decision add/list/set 三个面：定下来的事当场记、随时翻、被推翻就标死。"""
    cmd = getattr(args, "decision_cmd", "")
    if cmd == "add":
        ok, r = decision_add(args.内容, 日期=args.日期 or None, 状态=args.状态, 项目=args.项目, 出处=args.出处, 备注=args.备注)
        if ok:
            print(f"已记 {r}（task-data/decisions.md）")
        else:
            print(f"失败：{r}", file=sys.stderr)
        return 0 if ok else 1
    if cmd == "list":
        items = load_decisions()
        # 筛选用归一后的值比：`--状态 作数` 这类老写法照样能筛出新状态
        want = _normalize_decision_status(args.状态) if getattr(args, "状态", "") else ""
        if want:
            items = [i for i in items if i.get("状态") == want]
        if getattr(args, "项目", ""):
            items = [i for i in items if args.项目 in (i.get("项目") or "")]
        if not items:
            print("（无决策记录）")
            return 0
        for it in items:
            mark = {"有效": "✓", "已撤销": "✗", "已合并": "→"}.get(it.get("状态", ""), "?")
            proj = f"  [{it.get('项目')}]" if it.get("项目") else ""
            src = f"  ← {it.get('出处', '')}" if it.get("出处") else ""
            note = f"  备注: {it.get('备注', '').splitlines()[0]}…" if it.get("备注") else ""
            print(f"{mark} {it['id']} [{it.get('日期', '')}]{proj} {it.get('内容', '')}{src}{note}")
        return 0
    if cmd == "set":
        ok, r = decision_set_status(args.id, args.状态, 备注=args.备注 or None)
        print(r if ok else f"失败：{r}", file=sys.stderr if not ok else sys.stdout)
        return 0 if ok else 1
    return 1


# ---------- 需求矩阵（RICE · 2026-10-28）----------
def cmd_rice(args):
    """rice：只读列出评估池（分数与等级现算，池里没有总分）。

    写口**刻意不在这里**：格式闸结论只给桌面端 MCP 开了两个写工具
    （rice_pool_upsert / decision_record），Python 侧保持读，避免第二套写路径绕过审计。
    """
    pool = load_rice_pool()
    items = pool.get("items", [])
    levels = rice_levels(items)
    if getattr(args, "json", False):
        out = {
            "budget": pool.get("budget", 0),
            "summary": rice_summary(pool) if items else "",
            "items": [
                {
                    **{k: it.get(k) for k in ("eid", "title", "origin", "R", "I", "C", "E_days", "E_cost", "evidence", "by", "note", "verdict")},
                    "decision_id": it.get("decision_id", ""),
                    "score": rice_score(it),
                    "level": levels.get(it.get("eid", ""), ""),
                }
                for it in items
            ],
        }
        print(json.dumps(out, ensure_ascii=False, indent=2))
        return 0
    if not items:
        print("（池里还没有条目）")
        print(f"宿主：{RICE_POOL_PATH}")
        print("灌分走桌面端 MCP 工具 rice_pool_upsert（同 eid 重复灌是幂等的）。")
        return 0
    want = getattr(args, "level", "") or ""
    rows = [it for it in items if not want or levels.get(it.get("eid", "")) == want]
    rows.sort(key=lambda it: (-(rice_score(it) or 0), it.get("eid", "")))
    print(f"需求矩阵 · {rice_summary(pool)}")
    print(f"宿主：{RICE_POOL_PATH}")
    if not rows:
        print(f"（没有等级为 {want} 的条目）")
        return 0
    for it in rows:
        s = rice_score(it)
        lv = levels.get(it.get("eid", ""), "?")
        vd = ""
        if it.get("verdict"):
            vd = f"  拍板={it.get('verdict')}" + (f" ({it.get('decision_id')})" if it.get("decision_id") else "")
        note = f"  // {it.get('note', '').splitlines()[0]}" if it.get("note") else ""
        print(f"{lv:<3} {('%.2f' % s) if s is not None else '—':>7}  {it.get('eid', ''):<28} {it.get('title', '')}"
              f"  [R{it.get('R')} I{it.get('I')} C{it.get('C')} E{it.get('E_days')}] {it.get('origin', '')}{vd}{note}")
    return 0


# ---------- MCP 只读接口（P3）：零依赖手写 JSON-RPC 2.0 over stdio ----------
# MCP 常量定义在 tegula.core 中（mcp_handle 在 core.py）。
# 此处不再重复定义，直接从 core 导入供本模块引用。
from tegula.core import MCP_PROTOCOL_VERSION, MCP_TOOLS, MCP_METHODS, MCP_HIDDEN_KEYS  # noqa: F401
# 安全红线：只读。edit/delete/dispatch/new 一律不暴露。
_MCP_TOOLS_LOCAL = [
    {"name": "list_tasks", "description": "列出方寸任务（可按状态/项目/标签过滤）",
     "inputSchema": {"type": "object", "properties": {
         "status": {"type": "string", "description": "任务状态，如 待办/进行中/待验收/完成"},
         "project": {"type": "string", "description": "项目 id，如 fangcun-base"},
         "tag": {"type": "string", "description": "标签名"},
         "include_frozen": {"type": "boolean", "description": "是否包含冻结卡（标签 冻结）；默认 false"},
         "view": {"type": "string", "description": "active(默认)/archive/trash"}},
         "required": []}},
    {"name": "get_task", "description": "按 id 获取任务详情",
     "inputSchema": {"type": "object", "properties": {
         "id": {"type": "string", "description": "任务 id，如 task-20260911-001"}},
         "required": ["id"]}},
    {"name": "get_project_status", "description": "获取项目健康度（git 活动 + 任务关联 + 阻塞）",
     "inputSchema": {"type": "object", "properties": {
         "id": {"type": "string", "description": "项目 id，留空返回全部"}},
         "required": []}},
    {"name": "list_projects", "description": "列出 registry 中所有项目",
     "inputSchema": {"type": "object", "properties": {}, "required": []}},
    {"name": "search_tasks", "description": "全文搜索任务（标题/方案/结果记录）",
     "inputSchema": {"type": "object", "properties": {
         "query": {"type": "string", "description": "搜索关键词"}},
         "required": ["query"]}},
    {"name": "get_roadmap", "description": "获取项目路线图（自动从任务聚合，含批次/阻塞/建议）",
     "inputSchema": {"type": "object", "properties": {
         "project": {"type": "string", "description": "项目 id，留空返回全部"},
         "format": {"type": "string", "description": "text 或 json", "enum": ["text", "json"]}},
         "required": []}},
    {"name": "get_roadmap_full", "description": "获取增强路线图（含历史趋势、里程碑追踪、并行建议）",
     "inputSchema": {"type": "object", "properties": {
         "project": {"type": "string", "description": "项目 id，留空返回全部"}},
         "required": []}},
    {"name": "gate_open", "description": "创建验收门（定义验收清单）",
     "inputSchema": {"type": "object", "properties": {
         "gate_id": {"type": "string", "description": "门控 id"},
         "title": {"type": "string", "description": "门控标题"},
         "items": {"type": "array", "items": {"type": "string"}, "description": "验收项列表"},
         "stage": {"type": "string", "description": "阶段名（可选）"}},
         "required": ["gate_id"]}},
    {"name": "gate_check", "description": "检查验收门（逐项验证）",
     "inputSchema": {"type": "object", "properties": {
         "gate_id": {"type": "string", "description": "门控 id"},
         "items": {"type": "array", "items": {"type": "object"}, "description": "验收项状态列表"}},
         "required": ["gate_id", "items"]}},
    {"name": "gate_list", "description": "列出所有验收门",
     "inputSchema": {"type": "object", "properties": {}, "required": []}},
    {"name": "gate_close", "description": "关闭验收门",
     "inputSchema": {"type": "object", "properties": {
         "gate_id": {"type": "string", "description": "门控 id"},
         "reason": {"type": "string", "description": "关闭原因"}},
         "required": ["gate_id"]}},
    {"name": "plan_list", "description": "列出所有规划（含决策点状态）",
     "inputSchema": {"type": "object", "properties": {
         "view": {"type": "string", "description": "视图：active(默认)/archive/trash"}},
         "required": []}},
    {"name": "plan_get", "description": "获取规划详情（含决策点、里程碑、风险）",
     "inputSchema": {"type": "object", "properties": {
         "id": {"type": "string", "description": "规划任务 id"}},
         "required": ["id"]}},
    {"name": "plan_pending_decisions", "description": "列出所有待决策的规划决策点",
     "inputSchema": {"type": "object", "properties": {}, "required": []}},
]
MCP_HIDDEN_KEYS = {"附言", "_body", "_extra", "_unknown", "_file", "prompt"}


def cmd_mcp(args):
    """MCP server：从 stdin 逐行读 JSON-RPC，向 stdout 写响应（阻塞式，供外部 AI 工具调用）。
    只读：任何写操作（edit/delete/dispatch/new）都不在此暴露。"""
    for line in sys.stdin:
        line = line.strip()
        if not line:
            continue
        try:
            req = json.loads(line)
        except Exception:
            print(json.dumps({"jsonrpc": "2.0", "id": None,
                              "error": {"code": -32700, "message": "JSON 解析失败"}},
                             ensure_ascii=False), flush=True)
            continue
        try:
            resp = mcp_handle(req if isinstance(req, dict) else {})
        except Exception as e:
            resp = {"jsonrpc": "2.0", "id": req.get("id") if isinstance(req, dict) else None,
                    "error": {"code": -32603, "message": str(e)}}
        if resp is not None:
            print(json.dumps(resp, ensure_ascii=False), flush=True)


def cmd_notify(args):
    """推送通知到 Hermes（进而推送到 QQ）。

    用法：
      python tegula.py notify "任务 task-xxx 已超时 24h"
      python tegula.py notify --event timeout
      python tegula.py notify --event stuck

    事件类型：
      timeout  — 进行中任务超时未回写
      stuck    — 项目卡住（有阻塞任务）
      all      — 检查所有事件并推送摘要
    """
    event = getattr(args, "event", None)
    msg = getattr(args, "message", None)

    if event:
        msg = _detect_events(event)
        if not msg:
            print("无事件需要推送。")
            return

    if not msg:
        print("请提供消息内容或事件类型。")
        return

    # 通过 hermes 推送
    try:
        hermes_exe = shutil.which("hermes")
        if hermes_exe:
            cmd = [hermes_exe, "-z", f"方寸通知：{msg}"]
            subprocess.Popen(cmd, creationflags=_NOWIN)
            print(f"已推送: {msg}")
        else:
            # 无 hermes，直接打印
            print(f"[通知] {msg}")
    except Exception as e:
        print(f"推送失败: {e}")


def cmd_sync_skills(args):
    """同步 skills 到 Hermes 侧。
    
    用法：
      python tegula.py sync skills --check      # 仅检查，不安装
      python tegula.py sync skills --go         # 检查并安装/覆盖
    
    数据来源：仓库 skills/ 目录（子目录内的 SKILL.md）
    安装目标：~/.hermes/skills/<skill_dir>/SKILL.md
    """
    import os
    import json
    import hashlib
    import shutil
    
    repo_root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
    skills_src = os.path.join(repo_root, "skills")
    
    if not os.path.isdir(skills_src):
        print(f"[fail] 仓库 skills 目录不存在: {skills_src}")
        return
    
    local_appdata = os.environ.get("LOCALAPPDATA") or os.path.join(os.environ.get("USERPROFILE", ""), "AppData", "Local")
    hermes_skills_dir = os.path.join(local_appdata, "hermes", "skills")
    manifest_path = os.path.join(hermes_skills_dir, ".fangcun-installed.json")
    
    # 读取已安装 manifest
    installed = {}
    if os.path.exists(manifest_path):
        try:
            installed = json.load(open(manifest_path, "r", encoding="utf-8"))
        except:
            pass
    
    # 扫描仓库 skills 子目录（每个子目录必须有 SKILL.md）
    skills_to_check = []
    for dname in os.listdir(skills_src):
        skill_md = os.path.join(skills_src, dname, "SKILL.md")
        if os.path.isfile(skill_md):
            skills_to_check.append(dname)
    
    if not skills_to_check:
        print("仓库 skills/ 目录下未找到有效的 skill 子目录。")
        return
    
    needs_action = []
    for dname in skills_to_check:
        src_skill_md = os.path.join(skills_src, dname, "SKILL.md")
        with open(src_skill_md, "rb") as f:
            current_hash = hashlib.md5(f.read()).hexdigest()
        
        dest_skill_md = os.path.join(hermes_skills_dir, dname, "SKILL.md")
        saved = installed.get(dname, {})
        
        if not os.path.exists(dest_skill_md):
            needs_action.append((dname, "install", current_hash))
        elif saved.get("hash") != current_hash:
            needs_action.append((dname, "update", current_hash))
    
    if not needs_action:
        print("✓ 所有 skills 已是最新，无需同步。")
        for dname in skills_to_check:
            print(f"  - {dname}")
        return
    
    # 仅检查模式
    if getattr(args, "check", False):
        print(f"发现 {len(needs_action)} 个 skills 需要同步：")
        for dname, action, _ in needs_action:
            print(f"  [{action}] {dname}")
        return
    
    # 安装模式（--go）
    if not getattr(args, "go", False):
        print("请使用 --check 仅查看，或 --go 确认安装。")
        return
    
    print(f"开始同步 {len(needs_action)} 个 skills...")
    
    for dname, action, current_hash in needs_action:
        src_dir = os.path.join(skills_src, dname)
        dest_dir = os.path.join(hermes_skills_dir, dname)
        os.makedirs(dest_dir, exist_ok=True)
        src_skill_md = os.path.join(src_dir, "SKILL.md")
        dest_skill_md = os.path.join(dest_dir, "SKILL.md")
        shutil.copy2(src_skill_md, dest_skill_md)
        installed[dname] = {
            "hash": current_hash,
            "syncedAt": __import__("datetime").datetime.now().isoformat()
        }
        print(f"  ✓ {action}: {dname}")
    
    # 写入 manifest
    os.makedirs(hermes_skills_dir, exist_ok=True)
    with open(manifest_path, "w", encoding="utf-8") as f:
        json.dump(installed, f, ensure_ascii=False, indent=2)
    
    print(f"同步完成。目标目录: {hermes_skills_dir}")


def cmd_plan_new(args):
    """创建规划。"""
    if not args.title:
        print("错误：请提供 --title 或使用交互式输入")
        return
    ok, result = api_plan_new({
        "标题": args.title,
        "项目": args.项目,
        "目标": args.目标,
        "里程碑": args.里程碑,
        "决策点": args.决策点,
        "风险": args.风险,
        "批次": args.批次,
        "截止": args.截止,
        "优先级": args.优先级,
        "资料": args.资料,
        "附言": args.附言,
    })
    if ok:
        print(f"已创建规划: {result}")
    else:
        print(f"创建失败: {result}")


def cmd_plan_decide(args):
    """对决策点做决策。"""
    ok, msg = api_plan_decide(args.tid, args.dp_id, args.choice, getattr(args, "note", ""))
    if ok:
        print(f"✓ {msg}")
    else:
        print(f"✗ {msg}")


def cmd_plan_decisions(args):
    """列出待决策项。"""
    if args.tid:
        detail = api_plan_get(args.tid)
        if not detail:
            print(f"规划不存在: {args.tid}")
            return
        print(f"规划: {detail['标题']} ({detail['plan_status']})")
        if detail['pending_decisions']:
            print(f"待决策 ({len(detail['pending_decisions'])}/{detail['total_decisions']}):")
            for dp in detail['pending_decisions']:
                print(f"  - {dp['id']}: {dp['question']}")
                print(f"    选项: {' / '.join(dp['options'])}")
        else:
            print("所有决策点已完成。")
    else:
        plans = api_plan_list()
        found = False
        for t in plans:
            plan = t.get("plan", {})
            decisions = plan.get("decisions", [])
            pending = [dp for dp in decisions if dp.get('status') == 'pending']
            if pending:
                found = True
                print(f"\n{t['id']}: {t['标题']}")
                for dp in pending:
                    print(f"  - {dp['id']}: {dp['question']}")
        if not found:
            print("无待决策项。")


def cmd_plan_list(args):
    """列出所有规划。"""
    plans = api_plan_list(args.view)
    if not plans:
        print("无规划。")
        return
    print(f"共 {len(plans)} 个规划：\n")
    for t in plans:
        plan = t.get("plan", {})
        decisions = plan.get("decisions", [])
        pending = len([dp for dp in decisions if dp.get('status') == 'pending'])
        total = len(decisions)
        ms_count = len(plan.get("milestones", []))
        status_mark = {"draft": "✏️", "active": "▶", "achieved": "✅", "abandoned": "⛔"}.get(plan.get("status", ""), "?")
        print(f"{status_mark} {t['id']}: {t['标题']}")
        print(f"   状态: {t['状态']} | 决策: {total - pending}/{total} | 里程碑: {ms_count}")
        if plan.get("objective"):
            print(f"   目标: {plan['objective']}")


def cmd_plan_get(args):
    """获取规划详情。"""
    detail = api_plan_get(args.tid)
    if not detail:
        print(f"规划不存在: {args.tid}")
        return
    print(f"{'='*50}")
    print(f"规划: {detail['标题']} ({detail['id']})")
    print(f"{'='*50}")
    print(f"状态: {detail['状态']} | 规划状态: {detail['plan_status']}")
    print(f"项目: {', '.join(detail['项目'])}")
    print(f"目标: {detail['objective']}")
    if detail['milestones']:
        print(f"\n里程碑 ({len(detail['milestones'])}):")
        for ms in detail['milestones']:
            print(f"  - {ms.get('name', '')} (截止: {ms.get('deadline', '未设定')})")
    if detail['decisions']:
        print(f"\n决策点 ({detail['decided_count']}/{detail['total_decisions']}):")
        for dp in detail['decisions']:
            mark = "✓" if dp.get('status') == 'decided' else "○"
            print(f"  {mark} {dp['id']}: {dp['question']}")
            if dp.get('options'):
                print(f"    选项: {' / '.join(dp['options'])}")
            if dp.get('chosen'):
                print(f"    已选: {dp['chosen']} ({dp.get('decided_at', '')})")
    if detail['risks']:
        print(f"\n风险 ({len(detail['risks'])}):")
        for r in detail['risks']:
            print(f"  ⚠️ {r}")
    print(f"{'='*50}")
    return None





def cmd_cron_check(args):
    """检查并触发周期任务。"""
    reactivated = check_recurring_tasks()
    if reactivated:
        print(f"已重新激活 {len(reactivated)} 个周期任务:")
        for tid in reactivated:
            print(f"  {tid}")
    else:
        print("无周期任务需要触发")


def cmd_note(args):
    """笔记管理 CLI。"""
    if args.note_cmd == "create":
        ok, msg = api_note_create(args.title or "", args.content or "", args.task_id)
        if ok:
            print(f"已创建笔记: {msg}")
        else:
            print(f"创建失败: {msg}")
    elif args.note_cmd == "get":
        note = api_note_get(args.id)
        if note:
            print(f"标题: {note['title']}")
            print(f"文件: {note['file']}")
            print(f"内容:\n{note['content']}")
        else:
            print("笔记不存在")
    elif args.note_cmd == "list":
        notes = api_notes_for_task(args.task_id)
        if not notes:
            print("无关联笔记")
            return
        print(f"关联笔记 ({len(notes)}):")
        for n in notes:
            print(f"  {n['id']} | {n['title']}")
    elif args.note_cmd == "delete":
        ok, msg = api_note_delete(args.id)
        if ok:
            print(f"已删除 {args.id}")
        else:
            print(f"删除失败: {msg}")
    elif args.note_cmd == "attach":
        ok, msg = api_note_attach(args.id, args.task_id)
        if ok:
            print(f"已关联 {args.id} -> {args.task_id}")
        else:
            print(f"关联失败: {msg}")
    elif args.note_cmd == "detach":
        ok, msg = api_note_detach(args.id, args.task_id)
        if ok:
            print(f"已取消关联 {args.id} <- {args.task_id}")
        else:
            print(f"取消关联失败: {msg}")
    elif args.note_cmd == "import":
        ok, msg = api_note_import_file(args.path, args.task_id)
        if ok:
            print(f"已导入: {msg}")
        else:
            print(f"导入失败: {msg}")


def cmd_log(args):
    """执行日志管理 CLI。

    ⚠ 2026-11-19 暮雨拍板：**执行日志是用户自己存上下文的私人笔记，AI 不许写**。
    CLI 是 agent 也能跑的面，所以这里**只留读口**（get / list / search / inject）；
    建 / 改 / 完成 / 归档 / 销毁 / 关联全部拒绝 —— 写入只在方寸界面里做。
    （历史现场：`log_20261119050455_6dzpgc` 是 AI 用 create_log 写的，
      `4pxuly` 连 MCP 审计都没有，走的就是 CLI 旁路。）
    """
    if args.log_cmd not in ("get", "list", "search", "inject"):
        print("拒绝：执行日志只能由用户在方寸界面里写（AI / CLI 一律只读）。")
        print("      日志是用户自己存上下文的私人笔记，不是 agent 汇报工作的地方。")
        print("      收工回写请把结果写进任务卡正文，并把卡移到「待验收」。")
        sys.exit(1)
    if args.log_cmd == "get":
        entry = api_log_get(args.id)
        if entry:
            fm = entry["fm"]
            print(f"ID: {fm.get('id', '')}")
            print(f"标题: {fm.get('title', '')}")
            print(f"项目: {fm.get('project', '')}")
            print(f"状态: {fm.get('status', '')}")
            print(f"创建: {fm.get('created', '')}")
            print(f"完成: {fm.get('completed', '未完成')}")
            print(f"保留天数: {fm.get('retain_days', '默认7')}")
            print(f"保留至: {fm.get('retain_until', '未设置')}")
            print(f"关联任务: {', '.join(fm.get('tasks', []) or [])}")
            print(f"标签: {', '.join(fm.get('tags', []) or [])}")
            print(f"\n正文:\n{entry['body']}")
        else:
            print("日志不存在")
    elif args.log_cmd == "list":
        logs = api_log_list(args.project, args.status, args.limit or 20)
        if not logs:
            print("无执行日志")
            return
        print(f"执行日志 ({len(logs)}):")
        for l in logs:
            print(f"  {l['id']} | {l['status']:<8} | {l['project']:<16} | {l['title']}")
    elif args.log_cmd == "search":
        results = api_log_search(args.query)
        if not results:
            print("无匹配结果")
            return
        print(f"搜索结果 ({len(results)}):")
        for r in results:
            print(f"  {r['id']} | {r['status']:<8} | {r['project']:<16} | {r['title']}")
    elif args.log_cmd == "inject":
        text = api_log_inject(args.id)
        if text:
            print(text)
        else:
            print("日志不存在")


def cmd_export_tasks(args):
    """导出任务到 JSON 文件。"""
    import json
    project_id = getattr(args, "project", None)
    result = api_export_tasks(project_id)
    if not result.get("ok"):
        print(f"导出失败: {result.get('msg')}")
        return
    output = args.output or f"tasks-export-{datetime.datetime.now().strftime('%Y%m%d-%H%M%S')}.json"
    with open(output, "w", encoding="utf-8") as f:
        json.dump(result["data"], f, ensure_ascii=False, indent=2)
    print(f"已导出 {result['count']} 个任务到: {output}")


def cmd_import_tasks(args):
    """从 JSON 文件导入任务。"""
    import json
    if not os.path.exists(args.path):
        print(f"文件不存在: {args.path}")
        return
    with open(args.path, encoding="utf-8") as f:
        data = json.load(f)
    result = api_import_tasks(data)
    if result.get("ok"):
        print(f"已导入 {result['imported']} 个任务")
        return 0
    # 2026-10-14（开发清单第 6 条）：拦住之后要**说清错在哪**，并且给非零退出码 ——
    # 否则脚本里 `tegula import tasks x.json && echo 成功` 永远打印成功。
    print(f"导入失败: {result.get('msg')}")
    for p in result.get("problems") or []:
        print(f"  - {p}")
    return 1


def cmd_export_notes(args):
    """导出笔记到 JSON 文件。"""
    import json
    result = api_export_notes()
    if not result.get("ok"):
        print(f"导出失败: {result.get('msg')}")
        return
    output = args.output or f"notes-export-{datetime.datetime.now().strftime('%Y%m%d-%H%M%S')}.json"
    with open(output, "w", encoding="utf-8") as f:
        json.dump(result["data"], f, ensure_ascii=False, indent=2)
    print(f"已导出 {result['count']} 条笔记到: {output}")


def cmd_import_notes(args):
    """从 JSON 文件导入笔记。"""
    import json
    if not os.path.exists(args.path):
        print(f"文件不存在: {args.path}")
        return
    with open(args.path, encoding="utf-8") as f:
        data = json.load(f)
    result = api_import_notes(data)
    if result.get("ok"):
        print(f"已导入 {result['imported']} 条笔记")
    else:
        print(f"导入失败: {result.get('msg')}")


def cmd_startpage(args):
    """打开全项目统一启动台（动态读取 registry.yaml）"""
    # 优先读端口文件找已有服务
    existing = _read_port_file()
    port = existing or args.port
    if not tegula_alive(port):
        print(f"[提示] 方寸看板未运行，先启动：python tegula.py serve")
        return
    url = f"http://127.0.0.1:{port}/startpage"
    try:
        subprocess.Popen(["cmd", "/c", "start", url])
        print(f"启动台已打开: {url}")
    except Exception as e:
        print(f"打开失败: {e}")


def cmd_launch(args):
    """一键启动所有该在的服务（auto_start=true）。
    崩溃后重建命令：python tegula.py launch all
    """
    import json
    apps_path = os.path.join(os.path.dirname(os.path.abspath(__file__)), "apps.json")
    if not os.path.exists(apps_path):
        print(f"未找到 apps.json，先在项目根目录创建应用注册表。")
        print(f"模板：{apps_path}.example")
        return
    
    with open(apps_path, encoding="utf-8") as f:
        registry = json.load(f)
    
    apps = registry.get("apps", [])
    if not apps:
        print("apps.json 中无应用声明。")
        return
    
    action = getattr(args, "action", "all")
    
    if action == "all":
        # 启动所有 auto_start=true 的服务
        started = []
        skipped = []
        failed = []
        
        for app in apps:
            if not app.get("auto_start", False):
                continue
            
            name = app.get("name", "未命名")
            port = app.get("port")
            
            if not port:
                skipped.append(f"{name}（无端口声明）")
                continue
            
            if _port_in_use(port):
                skipped.append(f"{name}（端口 {port} 已运行）")
                continue
            
            cmd = app.get("start_cmd", [])
            if not cmd:
                skipped.append(f"{name}（无启动命令）")
                continue
            
            cwd = app.get("cwd", None)
            if cwd and not os.path.isdir(cwd):
                cwd = None
            
            ok, msg = start_service(port, cmd, cwd=cwd)
            if ok:
                started.append(f"{name} (:{port})")
            else:
                failed.append(f"{name} - {msg}")
        
        print(f"\n{'='*60}")
        print(f"启动台 · 共 {len([a for a in apps if a.get('auto_start')])} 个自动启动应用")
        print(f"{'='*60}")
        
        if started:
            print(f"\n✓ 已启动 ({len(started)}):")
            for s in started:
                print(f"  ✓ {s}")
        
        if skipped:
            print(f"\n○ 跳过 ({len(skipped)}):")
            for s in skipped:
                print(f"  ○ {s}")
        
        if failed:
            print(f"\n✗ 失败 ({len(failed)}):")
            for s in failed:
                print(f"  ✗ {s}")
        
        print()
    
    elif action == "status":
        # 显示所有应用状态
        print(f"\n{'='*60}")
        print(f"启动台 · 共 {len(apps)} 个应用")
        print(f"{'='*60}")
        
        for app in apps:
            name = app.get("name", "未命名")
            port = app.get("port")
            auto = "自动" if app.get("auto_start") else "手动"
            
            if port:
                running = _port_in_use(port)
                icon = "🟢" if running else "🔴"
                print(f"  {icon} {name:<20} :{port:<6} [{auto}]")
                health = app.get("health_url")
                if health and running:
                    print(f"     {health}")
            else:
                print(f"  ⚪ {name:<20} [无端口] [{auto}]")
        print()


def cmd_serve(args):
    """启动本地看板视图。自动处理端口冲突。

    端口分配策略：
      1. 读端口文件 → 已有活着的服务就直接复用
      2. 尝试 --port（默认 8753）→ 空闲就用它
      3. 被占 → 从端口池 [8753, 8853] 顺序扫描第一个空闲端口
      4. 全满 → 报错并提示手动指定 --port
    """
    port = args.port
    tray_mode = getattr(args, "tray", False)

    # 检查已有服务
    existing = _read_port_file()
    if existing:
        print(f"[提示] 方寸看板已在 http://127.0.0.1:{existing}/ 运行（单飞保护，不再起第二个）。")
        return

    actual_port = port
    # 尝试绑定首选端口
    if tegula_alive(port):
        actual_port = port
        print(f"[提示] 方寸看板已在 http://127.0.0.1:{port}/ 运行（单飞保护，不再起第二个）。")
        _write_port_file(port)
        return
    else:
        # 首选端口是否被其他进程占用？
        import socket
        probe = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
        try:
            probe.bind(("127.0.0.1", port))
            probe.close()
            # 空闲，直接用
            actual_port = port
        except OSError:
            probe.close()
            # 被占 → 从端口池自动找
            pid, pname = _diagnose_port_conflict(port)
            if pid:
                print(f"[warn] 端口 {port} 被 {pname} (PID {pid}) 占用，正在自动分配...")
            else:
                print(f"[warn] 端口 {port} 被占用（无法识别占用者），正在自动分配...")
            free = find_free_port(PORT_POOL_START, PORT_POOL_END)
            if free is None:
                print(f"[错误] 端口池 [{PORT_POOL_START}-{PORT_POOL_END}] 全部占满。")
                print("       可手动指定：python tegula.py serve --port 9999")
                return
            actual_port = free
            print(f"[warn] 已自动改用端口 {actual_port}")

    # 起服务
    try:
        srv = QServer(("127.0.0.1", actual_port), Handler)
    except OSError as e:
        print(f"[错误] 绑定端口 {actual_port} 失败: {e}")
        return

    _write_port_file(actual_port)
    print(f"方寸看板已启动: http://127.0.0.1:{actual_port}/  (Ctrl+C 退出)")

    if tray_mode and _PYSTRAY_AVAILABLE:
        print(f"[托盘] 已进入系统托盘模式")
        # 托盘阻塞运行
        tray = TrayManager(srv, actual_port)
        try:
            tray.run()
        except KeyboardInterrupt:
            pass
        finally:
            _clear_port_file()
        return

    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        _clear_port_file()


def main():
    p = argparse.ArgumentParser(prog="tegula", description="方寸 — 本地优先多 agent 任务地图")
    sub = p.add_subparsers(dest="cmd")
    n = sub.add_parser("new", help="新建任务")
    n.add_argument("--title", required=True)
    n.add_argument("--项目", "--project", dest="项目", nargs="*", default=[])
    n.add_argument("--状态", default="")
    n.add_argument("--批次", default="")
    n.add_argument("--截止", default="")
    n.add_argument("--优先级", default="", choices=["", "高", "中", "低"])
    n.add_argument("--来源", default="human")
    n.add_argument("--指派", default="hermes")
    n.add_argument("--验收", default="human")
    n.set_defaults(func=cmd_new)
    s = sub.add_parser("serve", help="启动本地看板视图（零依赖）")
    s.add_argument("--port", type=int, default=8753)
    s.add_argument("--tray", action="store_true", help="系统托盘模式（常驻后台）")
    s.set_defaults(func=cmd_serve)
    sp = sub.add_parser("startpage", help="打开全项目统一启动台（动态读取 registry.yaml）")
    sp.add_argument("--port", type=int, default=8753)
    sp.set_defaults(func=cmd_startpage)
    la = sub.add_parser("launch", help="启动台：一键拉起所有该在的应用（auto_start=true）")
    la.add_argument("action", nargs="?", default="all", choices=["all", "status"],
                     help="all=启动所有 | status=仅查看状态")
    la.set_defaults(func=cmd_launch)
    o = sub.add_parser("open", help="一键打开：服务随进程起，Edge 应用窗口打开，关窗自退")
    o.add_argument("--port", type=int, default=8753)
    o.add_argument("--wait", type=int, default=15, help="窗口端冷静期秒数（首个请求前的宽限）")
    o.set_defaults(func=cmd_open)
    dp = sub.add_parser("dispatch", help="派活：默认模式 B（只生成命令，不拉起），--go 保留旧自动拉起行为")
    dp.add_argument("id", nargs="?", default=None, help="任务 id（可选）")
    dp.add_argument("--all", action="store_true", help="派全部待办（每个一个新终端窗口）")
    dp.add_argument("--preview", action="store_true", help="打印将下发给执行方的完整任务书，不拉起")
    dp.add_argument("--msg", "--附言", dest="msg", default="",
                    help="本次派单的精确指令，先写入附言字段再随任务书下发（需指定 id）")
    dp.add_argument("--force", action="store_true", help="进行中任务确要重派时放行（双会话风险自担）")
    dp.add_argument("--go", action="store_true", help="自动拉起 agent（旧行为，默认只生成命令）")
    dp.add_argument("--agent", default=None, help="执行后端（hermes/claude/codex/kun），覆盖任务默认值")
    dp.set_defaults(func=cmd_dispatch)
    hs = sub.add_parser("hermes-sync", help="把 registry.yaml 里的项目注册进 Hermes（幂等）")
    hs.set_defaults(func=cmd_hermes_sync)
    ho = sub.add_parser("hermes-open", help="为某任务生成在仓库里派活给 Hermes 的命令")
    ho.add_argument("id", help="任务 id，如 task-20260828-003")
    ho.add_argument("--go", action="store_true", help="真正拉起 hermes chat")
    ho.set_defaults(func=cmd_hermes_open)
    wb = sub.add_parser("workbench", help="工作台：统一管理所有项目的本地服务端口")
    wb.add_argument("action", nargs="?", default="list", choices=["list", "start", "stop"],
                      help="操作：list（列出）/ start（启动）/ stop（停止）")
    wb.add_argument("--port", type=int, default=None, help="指定端口号（start/stop 时必填）")
    wb.set_defaults(func=cmd_workbench)
    rm = sub.add_parser("roadmap", help="路线图：自动从任务聚合的战略视图")
    rm.add_argument("project", nargs="?", default=None, help="项目 id（可选，不指定则显示全部）")
    rm.add_argument("--format", choices=["text", "json"], default="text", help="输出格式")
    rm.add_argument("--brief", action="store_true", help="简报模式（单行摘要）")
    rm.set_defaults(func=cmd_roadmap)
    rmf = sub.add_parser("roadmap-full", help="增强路线图：含历史趋势、里程碑追踪、并行建议")
    rmf.add_argument("project", nargs="?", default=None, help="项目 id（可选，不指定则显示全部）")
    rmf.add_argument("--format", choices=["text", "json"], default="text", help="输出格式")
    rmf.set_defaults(func=cmd_roadmap_full)
    dn = sub.add_parser("done", help="执行方完工回写：填结果记录并置为待验收")
    dn.add_argument("id", help="任务 id，如 task-20260828-003")
    dn.add_argument("--结果", "--result", dest="结果", default="", help="一句话结果，追加到结果记录")
    dn.add_argument("--证据", "--evidence", dest="证据", default="",
                    help="改动清单/验证输出的路径，追加为“证据：…”行，供验收时查看实物")
    dn.add_argument("--成本", "--cost", dest="成本", default="",
                    help="实际成本（如 $0.05 或 50k tokens），追加到结果记录")
    dn.add_argument("--expected-mtime", dest="expected_mtime", default=None,
                    help="可选：期望的文件 mtime（防覆盖并发修改）")
    dn.add_argument("--by", dest="by", default="", metavar="名字",
                    help="谁在交回（如 --by hermes）：与任务的“认领人”比对，不一致会被拦下。"
                         "不带则不校验（老用法零变化），只提醒一句")
    dn.add_argument("--force", action="store_true",
                    help="跳过 done 前置体检（结果记录/状态核查）强行回写")
    dn.set_defaults(func=cmd_done)
    wd = sub.add_parser("workorder-draft", help="写施工单草稿（AI 预写：交付物 + 机器判据；开单弹窗直接带出）")
    wd.add_argument("--decisions", required=True, help="决策 id，逗号分隔，如 D-286,D-287")
    wd.add_argument("--title", default="", help="施工单标题（可空，界面会用第一条决策补）")
    wd.add_argument("--deliverable", required=True, help="一句话交付物：做完什么样")
    wd.add_argument("--criterion", action="append", default=[],
                    help="机器判据，可重复：cmd: … / file: … / str: … / num: …")
    wd.add_argument("--owner", default="", help="谁做（可空，默认 DSH）")
    wd.add_argument("--priority", default="中", choices=["高", "中", "低"])
    wd.set_defaults(func=cmd_workorder_draft)
    ac = sub.add_parser("accept", help="验收通过：“待验收”→“完成”（与看板验收按钮同一裁决路径）")
    ac.add_argument("id", help="任务 id，如 task-20260929-001")
    ac.set_defaults(func=cmd_accept)
    nx = sub.add_parser("next", help="agent 面：取下一个可执行任务，并带出项目方针卡")
    nx.add_argument("--project", "--项目", dest="project", default=None, help="只看某个项目的任务")
    nx.add_argument("--format", choices=["text", "json"], default="text",
                    help="输出格式；json 供 agent 直接解析")
    nx.add_argument("--claim", default="", metavar="名字",
                    help="认领这张卡（如 --claim hermes）：写入认领人+认领时间，租约 2 小时。"
                         "多个 agent 并行时用它，不加就是只读不占（老用法零变化）")
    nx.set_defaults(func=cmd_next)
    bk = sub.add_parser("backup", help="备份所有数据文件（zip，保留最近 10 份）")
    bk.set_defaults(func=cmd_backup)
    rs = sub.add_parser("restore", help="从备份 zip 恢复数据")
    rs.add_argument("path", help="备份文件路径 (.zip)")
    rs.set_defaults(func=cmd_restore)
    dc = sub.add_parser("doctor", help="文件健康自检：frontmatter/锁字段/阻塞引用（只读）")
    dc.set_defaults(func=cmd_doctor)
    st = sub.add_parser("status", help="项目健康状态：git 活动 + 任务关联")
    st.add_argument("id", nargs="?", default=None, help="项目 id（可选，不指定则显示全部）")
    st.add_argument("--format", choices=["text", "json"], default="text", help="输出格式")
    st.set_defaults(func=cmd_status)
    # 竞品档案（2026-11-07 · REV-007 的 P1 第一刀）
    cp = sub.add_parser("competitor", help="竞品档案：登记 / 列表 / 看采集结果（方寸不联网，采集交给 agent）")
    cpsub = cp.add_subparsers(dest="action")
    cp_add = cpsub.add_parser("add", help="给某个项目登记一条竞品，并生成采集任务单")
    cp_add.add_argument("--project", required=True, help="registry 里的项目 id")
    cp_add.add_argument("--name", required=True, help="竞品名")
    cp_add.add_argument("--url", required=True, help="能打开的地址")
    cp_add.add_argument("--focus", default="", help="关注什么（一句话，会给采集的人看）")
    cp_add.set_defaults(func=cmd_competitor)
    cp_list = cpsub.add_parser("list", help="列出已登记的竞品")
    cp_list.add_argument("--project", default="", help="只看某个项目")
    cp_list.set_defaults(func=cmd_competitor)
    cp_rep = cpsub.add_parser("report", help="看 agent 回填的采集结果（没有就明说没有）")
    cp_rep.add_argument("--project", default="", help="只看某个项目")
    cp_rep.set_defaults(func=cmd_competitor)
    cp.set_defaults(func=cmd_competitor)
    rp = sub.add_parser("report", help="生成项目状态报告（project-status.md）")
    rp.add_argument("--brief", action="store_true", help="简报模式（单文件列表，适合 cron 推送）")
    rp.add_argument("--output", default=None, help="输出文件路径（默认 project-status.md）")
    rp.set_defaults(func=cmd_report)
    mc = sub.add_parser("mcp", help="MCP 只读接口：JSON-RPC 2.0 over stdio（供外部 AI 工具读取）")
    mc.set_defaults(func=cmd_mcp)
    nf = sub.add_parser("notify", help="推送事件通知到 Hermes（进而推送到 QQ）")
    nf.add_argument("message", nargs="?", default=None, help="通知消息（省略时用 --event 自动检测）")
    nf.add_argument("--event", choices=["timeout", "stuck", "all"], default=None, help="事件类型：自动检测并推送")
    nf.set_defaults(func=cmd_notify)
    pl = sub.add_parser("plan", help="规划管理：创建规划、做决策、查看决策点")
    pl_sub = pl.add_subparsers(dest="plan_cmd")
    pl_new = pl_sub.add_parser("new", help="创建规划（交互式或参数式）")
    pl_new.add_argument("--title", default="", help="规划标题")
    pl_new.add_argument("--目标", default="", help="规划目标")
    pl_new.add_argument("--项目", nargs="*", default=[], help="项目 id")
    pl_new.add_argument("--里程碑", default="[]", help='JSON 数组，如 \'[{"name":"M1","deadline":"2026-10-01"}]\'')
    pl_new.add_argument("--决策点", default="[]", help='JSON 数组，如 \'[{"id":"dp_001","question":"...","options":["A","B"]}]\'')
    pl_new.add_argument("--风险", default="[]", help='JSON 数组，如 \'["风险1","风险2"]\'')
    pl_new.add_argument("--批次", default="", help="批次")
    pl_new.add_argument("--截止", default="", help="截止日期")
    pl_new.add_argument("--优先级", default="", choices=["", "高", "中", "低"], help="优先级")
    pl_new.add_argument("--资料", default="", help="资料路径")
    pl_new.add_argument("--附言", default="", help="附言")
    pl_new.set_defaults(func=cmd_plan_new)
    pl_decide = pl_sub.add_parser("decide", help="对规划的决策点做决策")
    pl_decide.add_argument("tid", help="规划任务 id")
    pl_decide.add_argument("dp_id", help="决策点 id")
    pl_decide.add_argument("choice", help="选择的选项")
    pl_decide.add_argument("--note", default="", help="决策备注")
    pl_decide.set_defaults(func=cmd_plan_decide)
    pl_decisions = pl_sub.add_parser("decisions", help="列出待决策项")
    pl_decisions.add_argument("tid", nargs="?", default=None, help="规划 id（省略则列出全部）")
    pl_decisions.set_defaults(func=cmd_plan_decisions)
    pl_list = pl_sub.add_parser("list", help="列出所有规划")
    pl_list.add_argument("--view", default="active", help="视图：active/archive/trash")
    pl_list.set_defaults(func=cmd_plan_list)
    pl_get = pl_sub.add_parser("get", help="获取规划详情")
    pl_get.add_argument("tid", help="规划任务 id")
    pl_get.set_defaults(func=cmd_plan_get)
    

    ck = sub.add_parser("cron", help="检查并触发周期任务")
    ck.set_defaults(func=cmd_cron_check)
    # 别名（2026-10-17）：交付说明里写的是 `tegula cron-check`，与既有 `tegula cron` 同一个
    # 动作。两个名字都认，免得照说明敲一次就报 invalid choice（多一个入口，行为零差异）。
    ck2 = sub.add_parser("cron-check", help="同 cron：检查并触发周期任务（别名）")
    ck2.set_defaults(func=cmd_cron_check)
    
    # 笔记模块 CLI
    nt = sub.add_parser("note", help="笔记管理：创建/查看/关联/导入")
    nt_sub = nt.add_subparsers(dest="note_cmd")
    nt_create = nt_sub.add_parser("create", help="创建新笔记")
    nt_create.add_argument("--title", default="", help="笔记标题")
    nt_create.add_argument("--content", default="", help="笔记内容")
    nt_create.add_argument("--task", default=None, help="关联的任务 ID")
    nt_create.set_defaults(func=cmd_note)
    nt_get = nt_sub.add_parser("get", help="查看笔记详情")
    nt_get.add_argument("id", help="笔记 ID")
    nt_get.set_defaults(func=cmd_note)
    nt_list = nt_sub.add_parser("list", help="列出任务关联的笔记")
    nt_list.add_argument("task_id", help="任务 ID")
    nt_list.set_defaults(func=cmd_note)
    nt_delete = nt_sub.add_parser("delete", help="删除笔记")
    nt_delete.add_argument("id", help="笔记 ID")
    nt_delete.set_defaults(func=cmd_note)
    nt_attach = nt_sub.add_parser("attach", help="关联笔记到任务")
    nt_attach.add_argument("id", help="笔记 ID")
    nt_attach.add_argument("task_id", help="任务 ID")
    nt_attach.set_defaults(func=cmd_note)
    nt_detach = nt_sub.add_parser("detach", help="取消笔记与任务的关联")
    nt_detach.add_argument("id", help="笔记 ID")
    nt_detach.add_argument("task_id", help="任务 ID")
    nt_detach.set_defaults(func=cmd_note)
    nt_import = nt_sub.add_parser("import", help="从文件导入笔记")
    nt_import.add_argument("path", help="文件路径")
    nt_import.add_argument("--task", default=None, help="关联的任务 ID")
    nt_import.set_defaults(func=cmd_note)

    # 执行日志 CLI（2026-11-19 起只读：写动作只在方寸界面；agent 不许写日志）
    lg = sub.add_parser("log", help="执行日志：只读（get/list/search/inject）—— 写入只在方寸界面")
    lg_sub = lg.add_subparsers(dest="log_cmd")
    lg_create = lg_sub.add_parser("create", help="创建执行日志")
    lg_create.add_argument("--project", required=True, help="项目 id")
    lg_create.add_argument("--title", required=True, help="日志标题")
    lg_create.add_argument("--content", default="", help="执行内容（正文）")
    lg_create.add_argument("--task", default=None, help="关联的任务 ID")
    lg_create.set_defaults(func=cmd_log)
    lg_get = lg_sub.add_parser("get", help="查看日志详情")
    lg_get.add_argument("id", help="日志 ID")
    lg_get.set_defaults(func=cmd_log)
    lg_list = lg_sub.add_parser("list", help="列出执行日志")
    lg_list.add_argument("--project", default=None, help="按项目筛选")
    lg_list.add_argument("--status", default=None, choices=["active", "completed", "archived"], help="按状态筛选")
    lg_list.add_argument("--limit", default=20, type=int, help="最多显示条数")
    lg_list.set_defaults(func=cmd_log)
    lg_edit = lg_sub.add_parser("edit", help="编辑日志（仅 active）")
    lg_edit.add_argument("id", help="日志 ID")
    lg_edit.add_argument("--title", default=None, help="新标题")
    lg_edit.add_argument("--content", default=None, help="执行内容（整段替换）")
    lg_edit.add_argument("--next-steps", default=None, help="下一步（整段替换）")
    lg_edit.set_defaults(func=cmd_log)
    lg_complete = lg_sub.add_parser("complete", help="手动确认完成")
    lg_complete.add_argument("id", help="日志 ID")
    lg_complete.add_argument("--retain-days", default=None, help="保留天数：7/14/0或never/具体数字")
    lg_complete.add_argument("--note", default="", help="完成备注")
    lg_complete.set_defaults(func=cmd_log)
    lg_archive = lg_sub.add_parser("archive", help="手动归档（进暂存区）")
    lg_archive.add_argument("id", help="日志 ID")
    lg_archive.add_argument("--note", default="", help="归档备注")
    lg_archive.set_defaults(func=cmd_log)
    lg_destroy = lg_sub.add_parser("destroy", help="手动销毁")
    lg_destroy.add_argument("id", help="日志 ID")
    lg_destroy.set_defaults(func=cmd_log)
    lg_search = lg_sub.add_parser("search", help="搜索日志")
    lg_search.add_argument("query", help="搜索关键词")
    lg_search.set_defaults(func=cmd_log)
    lg_link = lg_sub.add_parser("link", help="关联任务")
    lg_link.add_argument("id", help="日志 ID")
    lg_link.add_argument("task_id", help="任务 ID")
    lg_link.set_defaults(func=cmd_log)
    lg_unlink = lg_sub.add_parser("unlink", help="取消关联任务")
    lg_unlink.add_argument("id", help="日志 ID")
    lg_unlink.add_argument("task_id", help="任务 ID")
    lg_unlink.set_defaults(func=cmd_log)
    lg_inject = lg_sub.add_parser("inject", help="生成注入文本（新会话提示词）")
    lg_inject.add_argument("id", help="日志 ID")
    lg_inject.set_defaults(func=cmd_log)
    lg_cleanup = lg_sub.add_parser("cleanup", help="检查超期日志，标记归档（不自动删）")
    lg_cleanup.set_defaults(func=cmd_log)

    # 数据导出/导入
    ex = sub.add_parser("export", help="导出数据（JSON）")
    ex_sub = ex.add_subparsers(dest="ex_cmd")
    ex_tasks = ex_sub.add_parser("tasks", help="导出任务")
    ex_tasks.add_argument("--project", default=None, help="按项目过滤")
    ex_tasks.add_argument("--output", default=None, help="输出文件路径")
    ex_tasks.set_defaults(func=cmd_export_tasks)
    ex_notes = ex_sub.add_parser("notes", help="导出笔记")
    ex_notes.add_argument("--output", default=None, help="输出文件路径")
    ex_notes.set_defaults(func=cmd_export_notes)
    
    im = sub.add_parser("import", help="导入数据（JSON）")
    im_sub = im.add_subparsers(dest="im_cmd")
    im_tasks = im_sub.add_parser("tasks", help="导入任务")
    im_tasks.add_argument("path", help="JSON 文件路径")
    im_tasks.set_defaults(func=cmd_import_tasks)
    im_notes = im_sub.add_parser("notes", help="导入笔记")
    im_notes.add_argument("path", help="JSON 文件路径")
    im_notes.set_defaults(func=cmd_import_notes)
    
    # 2026-09-23：Skill 同步管理（让 agent 能随安装包自动分发）
    sy = sub.add_parser("sync", help="同步管理：skills 自动安装到 Hermes 侧")
    sy_sub = sy.add_subparsers(dest="sync_cmd")
    sy_skills = sy_sub.add_parser("skills", help="同步 skills 安装到 Hermes 侧")
    sy_skills.add_argument("--check", action="store_true", help="仅检查，不安装")
    sy_skills.add_argument("--go", action="store_true", help="人工确认后安装/覆盖")
    sy_skills.set_defaults(func=cmd_sync_skills)

    # 2026-11-20：BYOK 退场；命令名/参数保留，调用只返回“去 DSH”的提示，不调模型。
    ap = sub.add_parser("ai-plan", help="已退役（不调模型）；入口保留，返回 DSH 提示")
    ap.add_argument("goal", help="目标描述（保留给旧脚本）")
    ap.add_argument("--项目", "--project", dest="项目", default="", help="挂到哪个项目（保留）")
    ap.add_argument("--model", default="", help="已忽略（BYOK 退役）")
    ap.set_defaults(func=cmd_ai_plan)
    ab = sub.add_parser("ai-brief", help="已退役（不调模型）；入口保留，返回 DSH 提示")
    ab.add_argument("--项目", "--project", dest="项目", required=True, help="项目 id")
    ab.add_argument("--model", default="", help="已忽略（BYOK 退役）")
    ab.set_defaults(func=cmd_ai_brief)
    ad = sub.add_parser("ai-doc", help="已退役（不调模型）；入口保留，返回 DSH 提示")
    ad.add_argument("--file", default="", help="文档路径（保留给旧脚本）")
    ad.add_argument("--项目", "--project", dest="项目", default="", help="挂到哪个项目（保留）")
    ad.add_argument("--model", default="", help="已忽略（BYOK 退役）")
    ad.add_argument("--max", type=int, default=20, help="保留参数")
    ad.set_defaults(func=cmd_ai_doc)
    arp = sub.add_parser("arch-profile", help="项目分层档案：registry 档案+repo 目录树+契约骨架+任务分布（骨架必出，不再追加 AI 解读）")
    arp.add_argument("id", help="项目 id（registry.yaml 里的 id，如 fangcun-base）")
    arp.set_defaults(func=cmd_arch_profile)
    pb = sub.add_parser("project-brief", help="项目上下文一键包：契约+方针+在途任务+决策卡+进度聚合 → 一份 Markdown（喂 agent）")
    pb.add_argument("id", help="项目 id（registry.yaml 里的 id，如 fangcun-base）")
    pb.add_argument("--out", default="", help="写入文件路径（缺省打印到 stdout）")
    pb.set_defaults(func=cmd_project_brief)
    at = sub.add_parser("ai-trace", help="AI 调用链留痕：每次模型调用的元数据（触发点/字符量/耗时/成败）——排查 AI 干了什么、哪次挂的")
    at.add_argument("--limit", type=int, default=50, help="最近 N 条（默认 50）")
    at.add_argument("--date", default="", help="只看某天（YYYY-MM-DD）")
    at.add_argument("--trigger", default="", help="只看某触发点（如 writeback.plan_to_draft）")
    at.set_defaults(func=cmd_ai_trace)

    # ── 决策卡（2026-10-12）──
    dsub = sub.add_parser("decision", help="决策记录：定下来的事记成卡（内容/日期/还算不算数/出处）")
    dsub_sub = dsub.add_subparsers(dest="decision_cmd", required=True)
    da = dsub_sub.add_parser("add", help="记一条决策")
    da.add_argument("内容", help="决策内容，一句话")
    da.add_argument("--日期", "--date", dest="日期", default="", help="哪天定的（默认今天，YYYY-MM-DD）")
    da.add_argument("--状态", dest="状态", default="有效", choices=list(DECISION_STATUSES), help="默认有效")
    da.add_argument("--项目", dest="项目", default="", help="关联项目，如 司天/绒花墨坊/方寸（跨项目决策留空）")
    da.add_argument("--出处", dest="出处", default="", help="群聊/文件出处，如“10-11 09:42 四答定调②”")
    da.add_argument("--备注", dest="备注", default="", help="")
    da.set_defaults(func=cmd_decision)
    dl = dsub_sub.add_parser("list", help="列决策（--状态/--项目 筛）")
    dl.add_argument("--状态", dest="状态", default="", help="只看某状态（有效/已撤销/已合并）；空=全部")
    dl.add_argument("--项目", dest="项目", default="", help="只看某项目的决策；空=全部")
    dl.set_defaults(func=cmd_decision)
    ds = dsub_sub.add_parser("set", help="改决策状态（如被推翻：有效→已撤销）")
    ds.add_argument("id", help="决策卡 id，如 D-001")
    ds.add_argument("状态", choices=list(DECISION_STATUSES), help="目标状态")
    ds.add_argument("--备注", dest="备注", default="", help="为什么改（追加进备注，不覆盖）")
    ds.set_defaults(func=cmd_decision)

    # ── 需求矩阵（RICE · 2026-10-28）──
    # 只读：写口在桌面端 MCP（rice_pool_upsert / decision_record），见 docs/ADR-002-需求矩阵.md
    rs = sub.add_parser("rice", help="需求矩阵评估池：只读列出（分数/等级现算，池里只有四个原始分）")
    rs.add_argument("--level", default="", help="只看某等级（P0/P1/P2/CUT）；空=全部")
    rs.add_argument("--json", action="store_true", help="输出 JSON（机器读 / 双腿对账用）")
    rs.set_defaults(func=cmd_rice)

    # archify 卡导入（中长期清单第 9 条，2026-10-14）：只导入、不替它分发
    af = sub.add_parser("archify", help="导入 archify 技能卡（只导入，不替它分发）")
    af_sub = af.add_subparsers(dest="archify_cmd", required=True)
    afi = af_sub.add_parser("import", help="把一张 archify 卡导成方寸任务卡")
    afi.add_argument("file", help="archify 卡 JSON 路径")
    afi.add_argument("--项目", dest="项目", default="", help="归属项目 id（默认 fangcun-base）")
    afi.add_argument("--标题", dest="标题", default="", help="覆盖标题（默认用 meta.title）")
    afi.add_argument("--dry-run", dest="dry_run", action="store_true",
                     help="只校验 + 预览，不写任何文件")
    afi.set_defaults(func=cmd_archify)

    args = p.parse_args()
    if not getattr(args, "func", None):
        p.print_help()
        return
    # 2026-10-14：子命令若返回了 int（0/1），就把它当退出码 —— 此前**一律 exit 0**，
    # 于是 `tegula import tasks 坏文件.json` / `decision add` 失败在脚本里也是"成功"
    # （`cmd_import_tasks` / `cmd_decision` 早就 return 0/1 了，只是没人接）。
    # ⚠ 必须排除 bool：Python 里 True/False 也是 int，`isinstance(True, int)` 为真。
    rc = args.func(args)
    if isinstance(rc, int) and not isinstance(rc, bool):
        sys.exit(rc)


if __name__ == "__main__":
    main()
