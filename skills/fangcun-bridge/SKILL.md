---
name: fangcun-bridge
description: 方寸（tegula）↔ 任意 agent 接线卡（agent 中立）。要查询/修改方寸任务、读项目状态或阻塞链、**出问卷让用户答题、提阶段卡、写决策、记记忆** 时加载：两个 stdio 入口选型、named pipe 自检、工具边界、**照抄即用的调用配方（别去读源码猜参数）**、写操作规则。
version: 1.19.0
metadata:
  hermes:
    tags: [fangcun, 方寸, mcp, bridge, 接线卡]
    category: integration
---

# 方寸（tegula）agent 接线卡

**仓库真源**：`fangcun/skills/fangcun-bridge/SKILL.md`（本文件是它的副本）。

本卡 **agent 中立**：DSH / Claude Code / Cursor / OpenCode / Codex / Hermes 通用。
各家落点不同（技能目录与配置文件位置由各家自己的文档规定，方寸不猜、不代写）：
方寸桌面版设置页“接入其他 Agent”提供**按本机安装路径生成的配置段 + 一键复制 + 打开目标文件**按钮。
Hermes 侧的自动装卡与覆盖策略是特例（`skills/manifest.json` 登记 + hash 比对），见 `skill-management-policy`。

---

## 何时使用

- 任何 agent 需要主动查询方寸数据（任务列表/状态/日志/阻塞链）
- 派活前后需要确认任务状态
- 需要从本 agent 侧触发方寸操作
- 需要从本 agent 侧了解绒花墨坊运行状态
- **有 ≥2 个问题要用户拍板 → 出问卷（`qn_propose`），见「①.9」**
- **要提议作战计划的阶段卡（`stage_plan_propose`）、提议决策（`decision_propose`）、写记忆（`memory_write`）**

⚠ **不要为了搞清参数去读 `desktop/src/main/mcp/tools.ts`。**
本文档的「常做的几件事」就是照抄即用的配方；工具清单见「工具清单」节。
2026-11-23 用户原话：「问卷居然需要查，是不是方寸的失败？方寸应该教 AI 怎么用问卷，
而不是浪费 token 再做不稳定的『查』。」
—— 那次的真因是**本节漏了问卷这一条触发**，于是 AI 判定"这技能与问卷无关"，
转头去 grep 源码。技能正文里 ①.9 一直是完整的，缺的是**入口处的指引**。

## 入口（两个，按需选型）

**入口 A · named pipe（桌面版运行时，读写全量工具）**

方寸桌面版通过 named pipe 暴露 MCP 服务：

```
\\.\pipe\tegula-mcp
```

stdio 桥 = **方寸自己的可执行文件以“纯 node 模式”跑包内桥脚本**（2026-10-18 最终形态）：

```bash
# 环境变量不能省：少了它方寸会以 GUI 模式启动，拉起 GPU 进程（本机核显上连崩，
# 第 6 次 Chromium 直接 FATAL: gpu_process_host isn't usable. Goodbye. 把进程带走）
ELECTRON_RUN_AS_NODE=1 "<方寸.exe>" "<安装目录>/resources/app.asar/dist/main/mcp/bridge-standalone.js"
# 开发态（仓库 desktop 目录）
ELECTRON_RUN_AS_NODE=1 <fangcun>/desktop/node_modules/electron/dist/electron.exe \
  <fangcun>/desktop/dist/main/mcp/bridge-standalone.js
```

配置段要写三段：`command`（方寸 exe）、`args`（包内桥脚本绝对路径）、`env`。
**客户端不支持 `env` 时改用入口 C**（本机 node 直接跑同一个桥脚本，能力完全相同）。

> 历史坑（别走回头路）：`node dist/cli/tegula-mcp.js` 在安装版上**从来跑不起来** ——
> 那个 js 被打进 app.asar，外部 node 执行不了；而且裸 `node` 在 GUI 应用的 PATH 里通常不存在。
> 也**不要**指望“Electron 主进程里自己收发 stdio”：GUI 模式会拉起 GPU 进程，崩到阈值就 FATAL。

**入口 B · Python stdio（只读，方寸没开也能读）**

```bash
cd <fangcun 仓库/安装目录> && python tegula.py mcp
```

JSON-RPC 2.0 over stdio，**19 个只读工具**，直接读 `task-data/`：
**不依赖桌面版是否运行、不占用任何 TCP 端口**。适合只要读、或方寸未启动的场景。
`decision_list` / `project_charter` / `stage_plan_get` 入口 B 也有，**与桌面同名、同字段**
（契约在 `scripts/test/fixtures/mcp-context-contract.json`，两侧测试一起盯）—— 所以方寸没开时也不用瞎猜。

> 选型：要写操作 / 桌面版 MCP 全量工具 → A；只要读、要离线可用 → B。

## 自检（调用前必做，失败显式报错）

1. **入口 A**：检查 named pipe 是否存在：
   ```bash
   ls \\\\.\\pipe\\tegula-mcp 2>/dev/null && echo "pipe OK" || echo "pipe MISSING"
   ```
   桥接可用性自检（一条命令走完 initialize + tools/list）：
   ```bash
   node <fangcun>/scripts/check-agent-mcp.cjs --readonly
   ```
   该脚本**读 DSH / Hermes 的真实配置文件**取 command，像客户端一样 spawn + 握手，
   逐家打印“通了 / 卡在哪”。也可单独验一家：
   ```bash
   node <fangcun>/scripts/test/probe-mcp-bridge.cjs "<方寸.exe 完整路径>" [--mcp-bridge]
   ```
   ⚠ **不要用 `echo '{...}' | 方寸.exe --mcp-bridge` 这种一次性管道做自检**（2026-10-18 实测）：
   exe 类入口启动要 300ms+，`echo` 的 stdin 在那之前就 EOF，消息直接丢，输出恒为空
   —— 看起来像"桥坏了"，其实是启动竞态。要验就连着 stdin 发（probe 脚本就是这么做的）。
   报“方寸桌面版没有在运行”或超时 → 桌面版未启动或 pipe 未就绪，**停止调用并报错**，不静默回退。
2. **入口 B**：直接发一条 `tools/list`，期望返回只读工具列表。

## 工具清单（自动生成，别去读源码）

<!-- MCP-TOOLS:BEGIN -->

> 由 `scripts/gen-skill-tools.cjs` 从 `desktop/src/main/mcp/tools.ts` 生成，共 **68** 个。
> **不要手改这一段**，改工具后跑一次生成脚本。**也不用去读源码** —— 这张表就是现场。

| 工具 | 干什么 |
|---|---|
| `list_tasks` | List tasks with optional filters |
| `search_tasks` | Full-text search across task titles, bodies, and tags |
| `get_task` | Get a single task by ID |
| `create_task` | Create a new task. |
| `idea_add` | 记一条念头（2026-12-09）。 |
| `idea_list` | 列出念头（只读）。 |
| `arch_generate` | 让方寸给某个已登记项目**生成架构图**（只读扫描，零模型）。 |
| `plan_draft` | ⚠ 2026-11-20 起 BYOK 已退役：方寸不再自己调模型，本工具保留名称/参数以兼容旧脚本，调用会返回「请在 DSH 桌面版里做规划」的提示，不花 token、不写草案。 |
| `plan_submit` | agent 当大脑、方寸当闸（2026-11-10，暮雨拍板方向）：agent 自己把草案想好，把 JSON 交给方寸，方寸跑**同一套闸**（宪法页 / 本轮先问 / 判据现状体检 / 依据必须真实）再落 plans/… |
| `intake_task` | 收卡（ADR-003 一期）：把交付物 + 卡上判据交进方寸，**先机检再落卡**。 |
| `usage_report` | Report AI usage from an external client (e.g. DSH / Hermes) into the Fangcun ledger. |
| `never_read` | List open tasks that NO agent has read in the last N days (source: mcp-usage.jsonl). |
| `update_task` | Update a task. |
| `move_status` | Move a task to a different status. |
| `delete_task` | Delete a task (move to trash) |
| `list_projects` | List all registered projects |
| `get_project_status` | Get detailed project status and health |
| `find_blockers` | Find tasks with blocking dependencies |
| `git_facts` | Read-only code facts for a project: HEAD sha + last commit subject + dirty working-tree file count. |
| `flag_add` | Record a "waiting on" flag in task-data/flags.yaml (项目级「在等谁」). |
| `scan_services` | Scan running services declared in registry |
| `get_roadmap` | Get project roadmap with progress |
| `get_data_dir` | Get current data directory path |
| `planning_taskbook` | 只读：读方寸对这个项目的“生成规划文档”任务书。 |
| `planning_session_get` | READ-ONLY. |
| `planning_round_open` | Open the next v0.2 planning round (plan / gate / delivery) if and only if the control plane nextAction is plan… |
| `planning_round_submit` | Validate and apply one v0.2 planning round transaction. |
| `planning_user_answer` | USER ACTION (not for agents): answer the single open want row selected by the planning control plane (nextActi… |
| `planning_user_edit` | USER ACTION (not for agents): directly edit one brief row on the user's behalf. |
| `planning_user_confirm` | USER ACTION (not for agents): the user's explicit "confirm" of a planning session. |
| `planning_user_resume` | USER ACTION (not for agents): resume a blocked planning session back to active on the user's explicit request. |
| `planning_export` | CONTROL-PLANE EXPORT (not for agents): turn a user-confirmed planning session into construction task cards (on… |
| `plan_list` | List all plans |
| `plan_get` | Get a single plan by task ID |
| `plan_pending` | List plans with pending decisions |
| `gate_list` | List all acceptance gates |
| `decision_list` | READ-ONLY. |
| `decision_propose` | PROPOSE a decision (决策卡). |
| `project_charter` | READ-ONLY. |
| `memory_search` | READ-ONLY. |
| `memory_read` | READ-ONLY. |
| `memory_core` | READ-ONLY. |
| `memory_write` | PROPOSE a 方寸 memory entry for user approval. |
| `memory_briefing` | READ-ONLY. |
| `project_memory` | READ-ONLY. |
| `memory_organize` | READ-ONLY. |
| `stage_plan_get` | READ-ONLY. |
| `stage_plan_propose` | Propose a NEW stage card into task-data/plans/<file>.md. |
| `qn_list` | List questionnaires (问卷) with how many questions, how many already answered, and whether each was approved |
| `qn_get` | Read ONE questionnaire deck with the user's answers (read-only). |
| `qn_bank_import` | Bulk-load questions into the project 题库 as 待答 (the queue). |
| `input_gate` | Use BEFORE asking the user a question or turning a topic into a card/plan: check whether this project already… |
| `qn_propose` | Write a NEW questionnaire deck (task-data/questionnaires/<deck>.md) for the user to answer. |
| `smap_propose` | Propose a NEW version of the project 结构地图 as a 「待审批」 task card. |
| `smap_apply` | Apply an APPROVED 结构地图 proposal card into policies/<project>.md. |
| `list_logs` | List execution logs (方寸执行日志). |
| `search_logs` | Full-text search across log titles, contents and project names |
| `get_log` | Get one execution log by ID (e.g. log_20260929052313_ddimzo): content, next steps, status, links, plus relay c… |
| `inject_logs` | Bundle several logs into ONE hand-off text (main log first, the rest marked as parallel channels of the same r… |
| `app_mode` | 当前运行态：客户端态（成品，数据在 userData）还是开发态（源码仓库），以及判断依据。 |
| `mission_draft` | 从项目仓库的 README 起草「使命」建议 |
| `audit_declare` | 开工前声明：这轮打算读哪些卡 / 文件、改哪些东西。 |
| `audit_check` | 交付时核对：把这轮**实际做了什么**报上来，方寸拿它跟开工声明、以及 MCP 侧客观读记录对账。 |
| `audit_observe` | Record **observed** tool-call facts for a session (2026-12-06 · P24). |
| `rice_pool_list` | Read the requirement pool (task-data/rice-pool.md): every item with its R/I/C/E raw scores, computed RICE scor… |
| `rice_pool_upsert` | Upsert RICE initial scores into the requirement pool (idempotent). |
| `interrogation_round_state` | Read-only: current 方寸 interrogation round for one card (the gate that blocks 待验收). |
| `interrogation_answer_submit` | Submit answers + verifiable evidence for the open 方寸 interrogation round of one card. |

<!-- MCP-TOOLS:END -->

入口 B（`python tegula.py mcp`）只含**读**工具；写工具只在入口 A。

> **2026-10-30 用户拍板（硬规则）：完成是签字，不是干活。**
> **2026-11-01 追加：签字对象是任务卡，不是日志。**
> **2026-11-03 追加（用户原话）：执行日志是用户自己记上下文用的私人笔记，agent 不写。**
> **2026-11-19 收紧：日志写口已从 agent 面全部移除**（MCP 的 `create_log` / `update_log` /
> `set_log_status` / `attach_log_files`、插件的 `fangcun_log_write`、CLI 的 `tegula log` 写动作）。
> 日志对 agent **只读**（`list_logs` / `search_logs` / `get_log` / `inject_logs`）；
> 新建 / 编辑 / 状态 / 附件 / 删除 / 归档**只在方寸界面做**。
> 干完活要记的是**看板任务**（`update_task` / `intake_task`），不是日志。
> - 任务卡：agent 最多移到“待验收”；`move_status` 传“完成 / 驳回”会被**硬拒**。
> - 执行日志：只读；连 `running / idle` 也只能用户在界面改。
> - 收工动作 = 把关联任务移到“待验收”（`move_status`），不是给日志打标记。
> - 决策：**agent 只能提，不能定**。用 `decision_propose`，它**只落「待审批」**，
>   用户在决策页点「通过」才转正（2026-11-24 起；此前 `decision_record` 整条移除过一阵）。
>   传 `状态: 有效` 会被**明确拒**（不是悄悄改成待审批）—— 别声称"我已经把这条定下来了"。
>   待审批的决策**不会**被喂回给你：`decision_list` 的「有效」口径里没有它。
> 越权不是"会被批评"，是接口直接报错 —— 看到 `只能由用户` 就停手，别换条路绕。

## 常做的几件事（照抄参数，别探索）

> 这一段存在的原因：agent 每次干活都要“先看看有什么工具、再摸摸参数怎么写”——
> 那就是 token 白烧。下面几条覆盖 90% 的日常，参数直接照抄。

**① 开工：先看看板上的活（不是先翻日志）**
```
list_tasks     { project: "fangcun-base", status: "进行中" }   # 现在谁在做、做到哪
get_task       { id: "<任务 id>" }                             # 这张卡的正文 + 判据
get_roadmap    { project: "fangcun-base" }                     # 批次（batch）沿用这里的名字
list_logs      { project: "fangcun-base" }                     # 只在用户点名某条日志 / 让查历史时才看
get_log        { id: "log_20261028140158_yo07jt" }             # 单条；附件会带 abs 绝对路径
```

**①.5 开工三查（2026-11-08 暮雨第 2 条：“作战计划、决策、阻塞形同虚设，AI 似乎根本不用”）**

这三样不是装饰，是**决定你该不该动手**的依据。每次开工花 30 秒跑一遍：

```
plan_pending   {}                              # 规划卡（type: plan）里 draft/active 的
stage_plan_get {}                              # 作战计划的阶段卡：几格 / 几格待裁决（另一套数据）
find_blockers  { project: "<项目>" }            # 我这张卡被谁挡着
```

> ⚠ **`plan_pending` 与 `stage_plan_get` 是两套数据**（2026-11-08 联测 P2-2）：
> 前者查的是**规划卡**里的决策点，后者查的是 `task-data/plans/*.md` 里的**阶段卡**。
> 只调 `plan_pending` 就报“没有待裁决”，很可能还有一堆阶段卡在等你 —— 两个都要看。

- `stage_plan_get {}` 里 `pending > 0` → **先说一句**“还有 N 张阶段卡等你裁决，冻结前这格推不动”，
  不要自己挑一格就开始干。用户不知道有卡在等他，才是这些功能“形同虚设”的真因。
- 概览里的 `parked` 是 `_parked/` 停放区（用户主动搁下的方案）。**它不算活跃计划的 pending，
  但也不许当它不存在** —— 如实说“另有 N 份停放计划、M 格待裁决，算不算数由你定”。
- `find_blockers` 有链 → 先报**最上游那一个**（解它收益最大），别从下游那张开始。
- 两者都空 → 直接干，不用念一遍“我检查了没有阻塞”。

**①.6 开工必读三样（2026-11-08 只读口已开，暮雨拍板）**

这三样是**决定你该不该动手**的依据：已经定过什么、这个项目的边界在哪、这一格要满足什么判据。
此前 MCP 一个字都读不到 —— 所以“决策 / 方针 / 结构地图形同虚设”不是 AI 懒，是没入口。现在有了：

```
decision_list    { project: "<项目>", status: "有效" }      # 已经定过什么 —— 别翻案
project_charter  { project: "<项目>" }                      # 使命/目标/边界 + 结构地图
stage_plan_get   { file: "<项目>.md" }                      # 概览：几格 / 几格待裁决
stage_plan_get   { file: "<项目>.md", stageId: "P3" }       # 那一格的三块正文
```

- **`missingSections` 点名的那几节是真没写**（`（未填写）` 与“待填”骨架也算没写）——
  别按项目名替它补内容。
- **`structureMapStale` 为 true 就要当心**：结构地图没有“最后核实”日期，或已超过 90 天。
  那时它是**旧图**，不是事实 —— 要么跟用户核一遍，要么照实际代码改它，别拿旧图当依据。
- **决策只读**：读得到，写不了。要新增决策，让用户在「需求矩阵」页点 —— 这是 11-03 定的边界，
  不是这一次偷懒。看到 `readOnly` 字段就当提醒。
- **冻结 / 打回 / 改方针**同样是用户的点击。`stage_plan_get` 给你的是判据原文，
  **你可以照着判据干活、可以报“这格还缺判据”，但不能替他把状态改了**。
  要**新增**一格走 `stage_plan_propose`（见 ①.8）—— 写进去是「待裁决」，仍然不是签字。
- ⚠ **工具表是会话启动时的快照**：方寸升级后新加的工具（比如这批 `smap_*` / `stage_plan_propose` /
  `qn_*`），老会话里可能还看不见（报 `not_found`）。判断办法：`node scripts/check-agent-mcp.cjs --readonly`
  握手能列出新工具 → 说明是会话快照旧了，**让用户重开一个会话**，别以为是方寸没做。
- 三样都空 ≠ 项目很干净。方针文件不存在时 `project_charter` 会**明确报错**；
  那时说“这个项目还没有方针卡”，不要编一段。

**①.7 结构地图过期了怎么办（2026-11-08 暮雨拍板：落一张待审批卡）**

`structureMapStale` 为 true（没写日期 / 超 90 天 / 只剩“待填”骨架）说明那张图不能用。
**不要直接去改 `policies/<id>.md`** —— 那是用户的方针卡，你改了没人知道是你改的。正确动作是**提议**：

```
smap_propose {
  project: "fangcun-base",
  mapText: "> 最后核实：2026-11-08\n\n- 模块清单：…\n- 主数据流：…",
  reason:  "扫了 desktop/src/main 与 tegula/，结构地图一节的模块清单缺 services/"
}
```

- 它**只落一张「待审批」卡，一个字节都不会写进方针**（已用字节比对钉死）。
- 用户在卡上把状态移到「完成」= 签字；**之后**才 `smap_apply { taskId: "<那张卡>" }` 落地
  （写前自动备份、只换「结构地图」一节、写后读回校验）。
- 状态不是「完成」时 `smap_apply` 会硬拒 —— 别去绕，那是他还没签字。
- `mapText` 必须带 `最后核实：YYYY-MM-DD`，否则机检不过 → 落「草稿」带红标。
- `reason` 必须写**你实际扫了什么**（目录/文件）。空理由等于让他自己在两版之间找差异，
  那张卡就该被打回。

**①.8 要新增一格作战计划？（2026-11-08：写口开了，但只写“待裁决”）**

以前没法写 —— `stage_plan_get` 只读，界面上的通过/打回全是用户点的。现在有 `stage_plan_propose`：

```
stage_plan_propose {
  file: "fangcun-base.md",
  title: "结构地图写口：agent 提议、用户签字",
  what: "让 AI 能把新阶段写进计划，但冻结仍然是人点",
  approach: ["先落 待裁决 阶段卡", "冻结仍由用户在作战计划页点"],
  copyRows: [["结构地图", "policies/<项目>.md", "提议 → 签字 → 落地"]],
  criteria: ["cmd: node scripts/test/<用例>.cjs", "str: 缺块不许通过"]
}
```

- 落进来一定是 `- 状态: 待裁决` —— **这不是签字**，用户点「通过（冻结）」才算。
- **三块必填**：技术方案 / 照抄点 / 判据。缺一块会被**直接拒收**（不写盘），
  因为落进去也永远冻结不了 —— 那是给用户添堵，不是“先放那儿”。
- 每条判据必须以 `cmd:` / `str:` / `num:` / `file:` 开头，否则闸门恒判 unknown。
- 已存在的阶段号不许覆盖；要改已有那格，让用户在界面上用「改一句」。

**①.9 问卷：有多道题要人拍板时，出一份卷（别在聊天里连问十条）**

```
qn_list   {}      # 先看有没有已经等答的卷 —— 有就先让他答，别重复问
qn_propose {
  title: "<项目>-裁决层A",
  project: "<项目 id>",
  questions: [{
    id: "S1", nav: "最终形态", ask: "做一件还是两件？",
    options: [{ k: "A", t: "分两件", d: "抄业界主流；代价是联调成本翻倍" },
              { k: "B", t: "合一件", d: "上手快；代价是后期拆不动" }],
    opinion: "B：现在只有 1 个页面在用它，拆件的联调成本换不来收益",
    src: "出处", line: "选了它之后，什么算违约"
  }]
}
```

- **硬闸**：每题 ≥2 个互斥选项、每个选项必须写**代价**（`d`）、每题必须有**验收线**（`line`）、
  每题必须有**意见**（`opinion`：点名推荐哪个选项 + 为什么 + 至少一个数字或路径；写“都行/看你”会被拒）。
  2026-12-15 起还有**六样**：每题 `now`（现状）+ `notAnswer`（不答的代价），每个选项 `daily`（日常后果）+
  `rollback`（可回滚），全卷 `glossary`（术语白话，至少一条）—— 缺一样也是整批拒收。
  缺一样就整批拒收，一个字节都不写。
- **同名卷不覆盖**：要改版就换个 deck 名（`…-v2`），别把用户已经答过的卷抹掉。
- 它只**问**，不写决策、不建任务卡；用户答完并批准后，才在方寸里落决策卡。
- 出完只说一句“问卷已放到问卷页，共 N 题等你答”，**不要**在聊天里把题目再问一遍。

**①.9.0 用户答完以后：先 `qn_get` 读答案，再决定重写哪几题（2026-12-01）**

```
qn_get { deck: "<那一卷的 deck 名>" }
```

它只读，返回每题的答案：`pick`（带选中项）、`amend`（用户改的原话）、
`askback`（反问原话，**这才是真正该问的**）、`skip` / 没答、`reject`（否决）、
`self`（用户自己定，永不再问），以及 `status` / `locked` / `lockPath`。

三条硬规矩：

1. **有反问就只重写那几题**：新建一卷（`deck: "…-v2"`，卷面写 `**取代**：<旧卷>`），
   `src` 里带上旧题号；**已答的题不要重问** —— 重问等于告诉用户“你上次白答了”。
2. **没批准就别执行**：`status=草稿` 时只说明“等你答完并批准”，不要拿答案去出计划 / 派活。
3. **锁定书是下游依据**：`status=已批准` 且 `locked=true` 时，按 `lockPath` 那页的
   「已锁定」执行；「未决」里列的选择**不许你自己拍板**，要么等重写、要么回去问。

用户答完并批准后，方寸问卷页的「🔒 需求锁定书」会把已锁定 / 未决 / 否决 / 作废
收成一页 —— 这就是 0.8.x 给下游（含绒花墨坊）抄的“需求收敛成品”。
完整可抄样板（题目四件套 / 分层节奏 / 小说立项示例 / 六步落地）：
`skills/fangcun-bridge/QUESTIONNAIRE.md`。

**①.9.1 该出多少题（2026-11-24 补 —— 此前这里一个字都没有，agent 只能凭感觉）**

技术上限**不存在**：`validateDeckSpec` 不限制题数，界面上有左栏跳题与进度条。
实测 60 题可正常落盘。**限制在"人能不能答好"，不在"系统能不能装"。**

| 卷的性质 | 题量 | 为什么 |
|---|---|---|
| 裁决类（几选一，答案互相独立） | **3–8 题** | 每题都要人停下来想；超过 8 题人会开始随口答 |
| 规划类（有依赖，后面的题要看前面的答案） | **分 2–4 层，每层 8–12 题** | 见下 |
| 收拾旧账（把已发生的事分类归位） | 一次一屏可答完，**10–20 题** | 事实题比判断题快，但超过 20 也累 |

**为什么规划类必须分层，而不是一次出 40 题：**

1. **有依赖**。第 3 题的答案可能让第 25 题问错方向。一次出完 = 在不知道自己前 3 题
   怎么答的情况下把后 40 题写死，拿到的不是"40 个答案"，是"40 个可能对不上的答案"。
2. **越后面越值钱**。前面是边界题（好答），后面是取舍题（才值钱）——
   而"随口答"恰恰发生在后面。
3. 一次出 40 题，人答到第 30 题时已经忘了第 2 题问的什么。

**分层的正确做法**（不是把一份 40 题的卷硬切成三份，而是**真的分三次想**）：

```
第 1 层：定边界与终态（"什么叫做完""什么明确不做"）
   ↓ 读用户的实际答案（不是预设他会选什么）
第 2 层：定取舍与优先级（依赖第 1 层的结果）
   ↓
第 3 层：定落地与验收（依赖前两层）
```

⚠ **每层出卷前先 `qn_list` + 读上一层的答案**。不许第 1 层还没答就把第 2 层也写出来
—— 那就是"一次出 40 题"换了个说法。

⚠ 方寸的卷面体检会对**超过 6 题**的卷报一句「建议拆批」。
那句提示对**裁决类**是对的，对**规划类分层卷**是**噪音** —— 看到它先判断这张卷是哪一类，
不要为了消掉提示而把一份完整的分层卷砍碎。

**①.10 用户拍板了一件事 → `decision_propose`（你只能提，不能定）**

用户答完卷、或在对话里说“就这么办”，**把它记成决策**，别只留在聊天记录里（下个会话就没了）：

```
decision_propose {
  content: "审批不走任务卡，决策有自己的审批入口",   # 一句话说清定了什么
  source:  "问卷《方寸-决策机制三岔路》K1",          # 出处（必填：没出处的决策是谣言）
  project: "fangcun-base",
  scope:   "全局",
  landing: "不做(另开决策审批入口)"                  # 落到哪了：task id / commit:xxx / 不做(理由)
}
```

- **落下来一定是「待审批」**。用户在决策页点「通过」才生效；你不点、也点不了。
- **传 `状态: 有效` 会被明确拒**（不是悄悄降级）—— 所以**永远不要**说"我已经把这条定下来了"。
- 待审批的决策**不会**被喂回给你（`decision_list` 的「有效」口径里没有它）。
  **别指望"我刚记的规矩"立刻出现在下一次开工的上下文包里**——这是设计，不是 bug。
- 同一天同内容会被去重，返回 `deduped: true`（不会重复记两条）。

**①.11 日志「下一步」的欠账：那是"东西被丢了"的真身（2026-11-24 补）**

暮雨原话：「其他没做完的东西接着做，很多根本没出现在任何地方，都没记下来，都在之前被丢了」。

**为什么会被丢**：日志的「下一步」是**自由文本**。只有一部分被转成任务卡，
其余躺在日志里 —— 方寸的看板/待办**从来不会**把它们变成条目。

**开工/收工前先看一眼欠了多少**：
```bash
python scripts/check-promises.py                 # 人读：还欠多少条
node scripts/audit-log-nextsteps.cjs --todo 15   # 逐条列出（按日志分组）
node scripts/audit-log-nextsteps.cjs --items <日志id>   # 某份日志的全部条目
```

**处置写法**（写在日志「下一步」段落末尾，脚本按 `@序号` 认）：
```
处置：@2 已做 —— 做了什么 + 文件/提交号
处置：@3 已转卡 <卡 id>
处置：@5#关键字 非本项目 —— 属于哪个项目   （#关键字 = 该条开头几个字，防序号漂移）
```
⚠ 不带 `@序号` 的标记会盖住**整份**日志的全部条目 —— 只有在"整份都是同一件事"时才这么写。

**★ 三条纪律（2026-11-24 实测换来的）**：

1. **先核实再标，不许为了降数字批量标"已处置"。**
   实测抽查 10 条，**至少 7 条早就做完了** —— 也就是说这堆欠账里很大一部分是
   "做完了但日志没标"，不是"真没做"。标之前去代码里核一眼。
2. **不许靠正则自动分**。试过按关键词粗分得出 296/318，那个数**高得明显不对**
   （把别的项目的活、终端输出粘贴、情绪话全算进去了）。必须逐条判断。
3. **不属于方寸的必须标明归谁**（司天 / 绒花墨坊 / 明鉴 / WorkBuddy / 源界…），
   写 `非本项目 —— 属于 X`。只写"非本项目"等于把这东西又丢一次。

**四类常见内容，各有各的标法**：
| 日志里是什么 | 怎么标 |
|---|---|
| 终端输出被粘进「下一步」（`===...===`、`release\...asar`、`运行身份:…`） | `已做` + 一句"这是脚本输出不是需求" |
| 别的项目的验收记录 | `非本项目 —— 属于 X` |
| 做完但没标的 | `已做` + 文件/提交号（**先去核**） |
| 真欠的 | `已转卡 <卡 id>`，或者当场做掉 |

**② 收工：把结果写回任务卡，再把卡移进“待验收”**
```
update_task   { id: "<任务 id>", fields: { body: "<做了什么 + 判据 + 没做到的>",
                                         status: "待验收" } }     # 先 get_task 读正文再整段写回
move_status   { id: "<任务 id>", status: "待验收" }              # 收口：卡进待验收，等用户签字
intake_task   { title, project, deliverable, criteria, agent }    # 有交付物时用它落卡（先机检）
```
⚠ **不写执行日志**：日志是用户自己记上下文的私人笔记，2026-11-19 起 agent **没有任何日志写口**（只读）。
⚠ 收工别先问用户“要不要记一条”——要记的是**任务卡**，直接写进卡里。
⚠ **不要**把 `complete` 当成收工的最后一步：它会被拒，而且那本来就是用户的签字。

**③ 看项目：状态与路线**
```
list_projects {}  →  get_project_status { project: "fangcun-base" }
get_roadmap   { project: "fangcun-base" }     find_blockers { project: "..." }
```

**④ 改任务**
```
create_task { title, project, status: "待办", priority: "中", batch, body }
update_task { id, fields… }                                       # 直接改；body 写“做了什么 + 判据 + 没做到的”
move_status { id, status: "进行中" }                              # 最多到“待验收”；完成/驳回被硬拒
```
⚠ **不要传 `expected_update`**（2026-11-03 实测）：实现的判据是
`task.fm.expected_update === rawFields.expected_update` —— 它比的是**文件里一个 frontmatter 字段**，
不是 `get_task` 返回的 `updated` 时间戳；MCP 建的卡没有这个字段，传什么都会报 `optimistic lock conflict`。
要防覆盖就**先 `get_task` 读正文、再整段写回去**，别拿时间戳当锁。
⚠ **`batch`（批次）必须沿用项目里已有的名字**，不要自己新造一个：
`get_roadmap { project }` 先看一眼现有批次（如 `P1 功能` / `2026-Q3`），能归就归；
真的都不合适再起新名字，并在**任务卡正文**里说明为什么。**批次名字一乱，路线图就变成一堆“未分类”**——
方寸不会替你猜"这两张算不算一批"。

**⑤ 交单：有交付物就用 `intake_task`（2026-11-02 新增）**

干完一段活、出了报告/清单/代码改动 → **用 `intake_task`，不要用 `create_task` 裸交**。
它会把**交付物**和**卡上判据**一起机检，结果写进卡正文：

```
intake_task {
  title, project,
  deliverable: "<交付物全文，Markdown>",
  criteria: ["str: 'CJK 统一表意文字'", "count: '诉求' == 6", "format: /^# 功能缺口判定/", "file: docs/功能缺口判定-20261102.md 存在"],
  agent: "<你的名字>", model: "<模型名>", priority: "中"
}
```

- **全过 → 落“待审批”**（用户点头才转正）
- **有不过 → 落“草稿”+ 正文里一节“⚠ 红标（这几条没过）”逐条列出原文与实际值**
  —— 卡照样建，东西不会丢；你返工后再交一次
- 返回体里的 `intake.redFlags` 就是返工清单，`next` 说明下一步该干什么

判据四类（写的都是**可复算**的东西）：

| 写法 | 判什么 |
|---|---|
| `str: '原文'` | 交付物必须含这段原文（引号必需） |
| `count: '原文' == N` | 出现次数（`>=` `<=` `==` `!=` `>` `<` 都收） |
| `format: <正则>` | 交付物必须匹配（写坏正则 → 未判定，不算不过） |
| `file: docs/x.md 存在` | 仓库里真存在（相对仓库根；`../` 与绝对路径一律 false） |

⚠ `cmd:` 判据在收卡时**不跑**（跑测试套件归“待验收”阶段人点自检），传了也是"未判定"，会挡住"全过"。
⚠ 判据别写“效果更好”“体验流畅”这类话——那不是判据，收卡机检会判不了，卡的结论就是空话。

**⑥ 要架构图：用 `arch_generate`（2026-11-02 新增；2026-11-20 起改为纯扫描）**

需要某个项目的结构图（谁连着谁、入口在哪）→ 调方寸，不要自己在对话里画：

```
arch_generate { project: "fangcun-base" }
```

- **方寸不再自带模型调用**（2026-11-20 D-152）：这个工具只做**只读扫描**，
  节点来自真实目录 / 入口 / 依赖，连线来自真实 import / IPC，`source` 恒为 `scan`；
- 不花 token、不产生花销 —— 要 AI 解读请**在 DSH 这边**基于扫描结果自己写；
- `max_attempts` 参数已废弃（扫描一次就出），传了也只是忽略；
- 图上的文件数/连线数一律来自扫描事实 —— 你也不要替它编。

⚠ 想看**已经画好的**图（同样不花钱）直接把上一次结果贴出来，别重复调。

**不知道数据根** → `get_data_dir`，**不要**在文件系统里猜（数据根可能被用户改到别处）。


**写操作规则**：
- `create_task` / `update_task` 等写操作通过 MCP 调用（桌面版已登录用户身份）
- **没有可用的乐观锁**：`update_task` 的 `expected_update` 比的是 frontmatter 里的同名字段（MCP 建的卡没有），
  传了必冲突（2026-11-03 实测）。防覆盖靠“先读再写”，不要拿 `updated` 时间戳当锁。
- `delete_task` = 移入 `.trash/`（可恢复），不是真删除

## 边界

- 只通过 MCP 读写方寸数据；不直接改 `task-data/*.md`（绕过乐观锁与审计）
- 数据根不确定时先 `get_data_dir` 确认，不要在文件系统里猜目录（数据根可能被用户改到别处）

## 绒花墨坊（NovelForge）

绒花墨坊**无 MCP 层**。操作接入走 **`ronghuamofang` 技能卡**
（`skills/worldbuilding/ronghuamofang/`）—— 本节只留接线口径，细节以那张卡为准。

仓库根**不写死**（路径写死审计 2026-10-03，卡014）：从方寸数据根下的 `registry.yaml`
里读绒花墨坊条目的 `repo` 字段作为 `<NF_ROOT>`，别把本机路径抄死在卡里。

```bash
# 只读自检（<NF_ROOT> = registry.yaml 绒花墨坊 repo 字段）
cd <NF_ROOT> && .venv/Scripts/python.exe scripts/nfctl.py check
# 全景
.venv/Scripts/python.exe scripts/nfctl.py status
```

## 纪律

1. **调用前先自检**：入口 A 的 pipe 不存在 / CLI 无响应 → 停止，告诉用户“方寸桌面版未运行，请重启”（入口 B 不依赖桌面版，不受此限）
2. **不静默回退**：连接失败 ≠ 数据为空。报错比假装没有更安全
3. **工具清单看卡里的生成表，不要去读 `tools.ts`**（2026-10-29 暮雨第 9 条：
   “每次都查一堆东西，极度浪费 TOKEN”）。那张表由 `node scripts/gen-skill-tools.cjs` 从源码生成，
   `--check` 可核对是否落后；落后就重跑，别手改。
