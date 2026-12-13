# 方寸 (Tegula)

> **开工前先读 [`立项契约.md`](./立项契约.md)** —— 终态形态 / 验收线 / 不要什么 / 选型定死。
> 与「最新一句话」冲突时以契约为准，除非走 REV 修订留痕。
> 找不到文档：`task-data/plans/fangcun-base.md`（唯一施工跑道）→ `docs/执行日志/` 搜标题含「跑道交接」的日志。
> `docs/` 下 300+ 份 md 绝大多数是过程附件，**别按目录顺序读**；`开发日志.md` 已停用，只当历史存档。

**本地优先的项目全周期管理台**（Electron 桌面端为主；Python CLI 是 agent 通道）。项目从立项、澄清、决策到施工、验收、记忆，全在本机。

## 定位（边界）

**项目全周期管理**（立项契约 REV-008；2026-12-06 REV-019：有对象，AI 面有门禁）。方寸管的是项目能否走到成品，不是只数关了几张卡。
- 模型能力：**方寸不自带，全走 DSH 桌面版**（2026-11-20）。不存 Key/端点、不自调模型；界面入口只写派单；产出只落「待审批」。
- 显式不受理：运营期要用户手动喂的规划工具 · 重型表单/流程引擎 · 写别人的仓库（对项目 repo 只读）。
- `policies/` 没有 agent 写口：方针只由用户在界面/编辑器改，agent 只能读。
- 契约改了要回头清现场：卡 `20261008-005` 曾把已收回的发布说明当方向证据。

## 技术栈与命令

Python 3 标准库；数据 = `task-data/` Markdown + YAML frontmatter（不入 git）；`registry.yaml` 登记项目。
- 看板：`tegula open`（Edge 应用窗口）/ `tegula serve`（端口 8753）。
- 命令行：`python E:/CODE/CangKu/fangcun/tegula.py <子命令>`（`next` / `new` / `dispatch` / `done` / `status` / `report` / `doctor` / `backup`）。
- 回归基线：`python verify.py`（改解析/渲染必跑）。
- 版本号真源 `desktop/package.json`：`node scripts/version.cjs check|set x.y.z`。
- 打包：`node scripts/pack.cjs <版本号>`；取件目录固定 `desktop/pkg`；**一轮对话最多打一次包，且在全做完之后**；只留最近 `FC_PKG_KEEP` 个包。
  镜像/EBUSY/凭据/保留策略见 `docs/agent-notes/发版与打包.md`。

## 验证（按改了什么选层，别全省也别全跑）

| 层 | 命令 | 什么时候必须跑 |
|---|---|---|
| 数据层 | `python verify.py` | 改 `tegula/` 的解析 / 渲染 / 锁 / 备份 |
| 主进程 e2e | `node scripts/test/e2e-*.cjs` | 改主进程 / IPC / 派单 / 记忆 / 计划卡 |
| 渲染层（无头） | `node scripts/test/e2e-renderer-web.cjs` | 改界面；`--shots=<绝对路径>` 出真截图 |
| 渲染层（真 Electron） | `node scripts/test/e2e-renderer.cjs` | 发版前一次 |
| 守卫 | `node scripts/test/check-*.cjs` · `python scripts/test/check-*.py` | 改 IPC / 模板 / 按钮 / 主题 / 文案 / 类名；**改完源码先跑 `check-source-encoding.cjs`**（BOM / 乱码） |
| 构建 | `cd desktop && npm run build` | 改主进程 / preload / 渲染层后必须零 TS 错 |

口径：**「跑过」≠「绿」**，绿要看到 `n / 0`；**SKIP 不算通过**。完整对照表见 `docs/agent-notes/验证方式-全文.md`。

## 三条硬闸（agent 面；界面不写作业）

- **新增文本禁直角引号**：新增的界面文案 / 脚本 / 用例 / 文档一律用中文双引号“”，禁用直角引号；
  `node scripts/test/check-punct-hygiene.cjs` 只查本次新增行（git diff + 未跟踪文件），红就改。
- **开工拷问**：卡进「进行中」「待验收」前，正文必须有 `## 开工拷问` 五答（证据 / 最小改动 / 完成判据 / 反例 / 替代方案）；空话/占位直接拒。
- **收工闸**：进「待验收」必须有 `## 结果记录` + 可查证据（文件路径 / `cmd:` / `N/M` / commit / 卡 id）。
- **方案拷问**：`plan-memo` 进「待审批」前必须有 `## 方案拷问` 六答（证据 / 会错条件 / 更小替代 / 失效条件 / 谁用 / 可逆）。
- **「等你」只从证据算**：报「等你」前先跑 `node scripts/audit-pending.cjs`；不许读状态字段
  （记忆看 状态=待审批、问卷看 `approvedAt`、备忘看 `plan_memo_status`）。
  细节见 `docs/agent-notes/记忆与收工闸.md`。

## 记忆层（`memory/`）

回答「发生过什么 / 谁说过什么 / 哪条还算数」，**不回答**「这次该干什么」（那是卡）。
- 两层：`## 记忆`（1–2 句 claim，≤120 字）+ `## 证据`（原文逐字）；检索只碰 claim。
- 一文件一件事；claim 要能单独读懂；数据不进 git（`memory/*` + `!memory/README.md`）。
- 状态：`有效 / 待审批 / 已撤销`；**agent 只能落「待审批」，不能自批**；已撤销的不进开工核心。
- 召回排序、预算、core、导入/整理/索引细节见 `docs/agent-notes/记忆与收工闸.md`。

## 架构速查（慢变量）

- `tegula.py` 是 19 行 wrapper → `tegula/cli.py`（子命令）+ `core.py`（数据层/API）+ `web.py`（HTTP/看板/托盘）；另有 `tegula_planning.py` / `tegula_llm.py`。
- 状态机：草稿 → 待审批 → 待办 → 进行中 → 待验收 → 完成（+驳回）。
- 并发：mtime 乐观锁 + `expected_update`（`verify.py` 钉）；文件即数据，无数据库。
- 成员在 `registry.yaml` 的 `members:`；项目注册三类（活跃 / 跳过 / 已发布）。
- 派活默认**只生成命令**，`--go` 才自动拉起 agent。
- Hermes 集成保留：`hermes-sync` / `hermes-open`；`HERMES_HOME` = `%LOCALAPPDATA%\hermes`。完整速查见 `docs/agent-notes/数据与状态.md`。

## 踩过的坑（会再犯的硬规则）

> 2026-11-24 起正文搬进记忆库，这里只留索引，**别再往这里加正文**。查：`fangcun_memory_search`。

| # | 一句话 | 记忆 |
|---|---|---|
| 1 | Vue 响应式代理不能过 contextBridge（已犯 4 次） | agents-pitfall-1. |
| 2 | 新增 UI 块不要复用旧块的 class | agents-pitfall-2. |
| 3 | 断言"时间演化"要跨过至少一个 tick | agents-pitfall-3. |
| 4 | 折叠/隐藏按钮前先扫"按文字点它"的断言 | agents-pitfall-4. |
| 5 | `tsconfig` 是 `strict: false`，`if (!r.ok)` 不收窄 | agents-pitfall-5. |
| 6 | BOM 分场景：脚本要带，数据文件绝不能带 | agents-pitfall-6. |
| 7 | `--virtual-time-budget` 会快进 `Date.now()` | agents-pitfall-7. |
| 8 | 工作区 `*.asar` 会被索引器锁住，别用改路径去绕 | agents-pitfall-8. |
| 9 | 只修用户提的那个故障，不要顺手改架构 | agents-pitfall-9. |
| 10 | 绝不按进程名批量杀浏览器 | agents-pitfall-10. |

## 重要约束

- **零依赖红线**：不引入 pip 包 / 数据库 / 前端框架。
- **task-data 与代码分割**：任务内容永不入 git。
- **回归铁律**：改解析/写入逻辑 → `python verify.py` 全绿；改 UI/IPC → 加跑 `check-ipc-parity.cjs`。
- 写 Python 读卡脚本：frontmatter 真身键是中文（`标题` / `项目` / `状态` / `优先级` / `更新` / `阻塞`），
  一律 `d.get("项目") or d.get("project")` 双认，并断言"读出来非零"（已栽三次）。

## 开工流程（铁律）

1. `fangcun_context(project)` —— 章程 + 最近决策 + 在跑的卡 + **上次做到哪**；
2. 找不到文档：`task-data/plans/fangcun-base.md` → `docs/交接-20261119-未做内容.md`；
3. **不要读/回填 `开发日志.md`**；结果写回**卡**（正文/状态），日志对 agent 只读。

## MCP / 其他 agent

- 管道：`\\.\pipe\tegula-mcp`；stdio 桥 = 方寸 exe + `ELECTRON_RUN_AS_NODE=1` + `app.asar/dist/main/mcp/bridge-standalone.js`（env 不能省）。
- 自检：`node scripts/check-agent-mcp.cjs`（`--readonly` 只读）。
- 工具面、各 agent 接入方式、Hermes skill：见 `docs/agent-notes/MCP接入.md`。
