# 方寸 (Tegula)

> **开工前先读 [`立项契约.md`](./立项契约.md)** —— 终态形态 / 验收线 / 不要什么 / 选型定死。
> 契约的**第一个读者是 AI**：与“最新一句话”冲突时以契约为准，除非走 REV 修订留痕。
>
> **不知道文档在哪 → 先读 `task-data/plans/fangcun-base.md`（唯一施工跑道 P0–P7），
> 再在 `docs/执行日志/` 里搜标题含“跑道交接”的日志（一张可直接执行的交接单）。**
> `docs/` 下 307 份 md 绝大多数是过程附件，**别按目录顺序读**；`开发日志.md` 已停用，只当历史存档。

**零依赖本地多 agent 任务看板**（Python stdlib；`tegula/` 包 = `cli.py` 2363 + `core.py` 4688 + `web.py` 662，`tegula.py` 只是 19 行 wrapper；看板用 http.server，端口 8753）。为您创造全部项目的统一任务入口。

> 📌 **最新交接（2026-11-19）：`docs/交接-20261119-未做内容.md`** —— 新会话先读它：
> 做到哪、下一刀是什么、哪些别做。**别再重扫 160 张卡**（暮雨：「每次新会话都在丢东西」）。
> 它是一次交接快照；旧的长 Loop 只当历史，不要续写。
>
> ⚠ **接手方寸的活，先读 `docs/方寸-待办长Loop-20261112.md`**（2026-11-12 收口）。
> 那是**唯一一份**待办长 loop：现状快照、按代价排序的 P0–P3 清单、每条的可机检判据、
> 以及这一轮暴露的六个机制病灶。**别再造第七份待办文档** —— 要改就改那一份。
> 起因：暮雨「文档已经够多了，没做完的内容更多」「后续没空一点一点人工测」。

## 定位（边界写在这里，省得每次重新吵）

**“任务收口 + 方针载体”** —— 不是全周期管理平台。**模型能力：方寸不自带，全走 DSH 桌面版**（2026-11-20 暮雨定）。
约束力来自 **唯一入口 + 低摩擦 + 有收益**。

**模型能力的三条边界**（2026-11-20 暮雨改判，取代 REV-005 的 BYOK 口径）：
① **方寸不保存 Key/端点，不自调模型** —— 配置界面、模型通道、余额、chat/planning 通道全部退场；
② **界面入口只写派单** —— 能点到的地方一律转 DSH 派单（`context:dispatchDsh` / `context:dispatchMessage`），由 DSH 用自己的模型执行；
③ **产出只落“待审批”卡 + 花销可见** —— 用户点头才转正；DSH 上报与本机留痕照常进用量/成本页。

- ⚠ 旧 BYOK 口径（REV-005）**已作废**；D5/D6 的“保留 BYOK”也改判。MCP/CLI 入口保留，
  但 `plan_draft` / `ai-*` 不再调模型，只返回“去 DSH”的提示（`plan_submit` 纯闸照旧）。
- ⚠ 反面教材（2026-10-11 实测）：卡 `20261008-005` 一直把 **0.3.2 发布说明里已被收回的那句话**
  当方向证据 —— 于是一个越界提案看起来像"顺理成章该做的功能"。**契约改了就要回头清现场。**
- 显式不受理：运营期要用户手动喂的规划工具 · 重型表单/流程引擎 · 写别人的仓库（对项目 repo 只读）。
- **`policies/`（方针卡）没有 agent 写口**：方针只由用户在界面/编辑器里改，agent 只能读。
  一次性授权落盘（例如 2026-11-22 写 memory-sanctuary / sitian 的两条边界）是**一次性动作**，不是新通道。

## 技术栈

- Python 3 标准库（零外部依赖）：http.server + ThreadingHTTPServer 视图服务
- 数据：`task-data/` Markdown + YAML frontmatter 任务文件（**不入 git**）
- 注册表：`registry.yaml`（项目登记，改此文件即加项目，无需改代码）

## 常用命令 (Common Commands)

- 看板视图（Edge 应用窗口，关窗自退）: `tegula open` / 双击 `方寸看板.bat`
- 看板服务（纯网页，端口 **8753**）: `tegula serve` / 双击 `tegula-serve.bat`
- 命令行入口: `python E:/CODE/CangKu/fangcun/tegula.py <子命令>`（bash 下也可用根目录 `./tegula` wrapper）
- 子命令: `next`（agent 面：取活 + 带出项目方针卡）/ `new` / `dispatch` / `hermes-sync` / `hermes-open` / `done` / `open` / `serve` / `backup` / `doctor` / `status` / `report`（`--brief`）/ 详见 `tegula/cli.py main()` argparse
- 回归基线: `python verify.py`（数据层 10+ 项检查：frontmatter 往返保真/乐观锁/gen_id 碰撞/备份/活动日志等；**凡改解析/渲染必跑**）
- 进度总览: `python scripts/gen-progress.py` —— 从 `task-data/*.md` 的**状态字段**汇总成一张总览表，
  写进 `开发日志.md` 顶部的 AUTO 区（另可 `--also <path>` 导出独立文件）。**它存在的理由**：开发日志是流水账，
  用户看不出"哪些做了哪些没做"（2026-09-26 原话），状态字段才是唯一权威来源，脚本只汇总不改状态
- **版本号（2026-11-07 起改一处即可）**：`node scripts/version.cjs check` / `set x.y.z`
  真源只有 `desktop/package.json`，另有**三处派生**：`desktop/package-lock.json`（曾停在 0.3.10）·
  `skills/manifest.json`·`desktop/src/main/mcp/handler.ts` 的 `serverInfo.version`（曾停在 0.3.9，
  于是 Hermes 看到的 MCP 服务自称 0.3.9 而实装 0.6.6）。`pack.cjs` 打包前**强制跑 check**，不靠人记得。
- **打包（推荐，2026-10-27 起）**：`node scripts/pack.cjs <版本号>`
  一条命令做四件事：① 打包前清空暂存 `.pkg-tmp`，并顺手清历史堆积的 `release-<ver>/`；
  ② 设好三件环境变量；③ 输出**固定单目录** `desktop/pkg`（`.gitignore` 已忽略，不入库）；
  ④ 自检 `app.asar` 里的版本号 + 安装包体积 + 包内 Node 版本。
  ⚠ 版本号真源只有 `desktop/package.json` 一处，脚本会先核对，不一致直接拒绝。
  ⚠⚠ `desktop/pkg` 是**发版取件目录**，**三处路径必须一致**，改一处就要改三处：
  `scripts/pack.cjs` 的 `OUT`｜`scripts/publish-release.sh` 的 `REL_DIR`｜
  `scripts/release-precheck.py` 里的 `desktop/pkg`（2 处）。
- **发版凭据：不要只看 `gh auth status`**（2026-11-29 暮雨：「叫我登录已经超过100次了」）。
  本机凭据可能只放在 **Windows 用户环境变量 `GH_TOKEN`（注册表 `HKCU\Environment`）**、`~/.bashrc`
  或 `~/.gh_token`，而 gh 自己的配置是空的 —— `gh auth status` 说没登录 **不等于** 没有凭据。
  `publish-release.sh` 会按「进程环境 → 注册表 → `~/.gh_token` → shell 配置 → Hermes `.env`」逐个真验证；
  发版前跑 `python scripts/release-precheck.py <仓库根> <版本>`，过了就发，**不要再叫用户登录**。
  🧹 **保留策略（2026-11-11 暮雨拍板：“禁止永不清理。我自己也会经常删旧版安装包”）**：
  打包收尾时**只留最近 `FC_PKG_KEEP` 个安装包**（默认 **3**），更早的 exe + 它们的 `.blockmap`
  + 孤儿块图一起清掉，并逐条报出来。想多留几版：`FC_PKG_KEEP=10 node scripts/pack.cjs <ver>`；
  想打完只留本次：`FC_PKG_KEEP=0`。
  ⚠ 但**“清”只能由保留策略有意地清**：搬家/换目录时若有文件不明原因消失，
  集合级核对（`carryAudit`）仍会红并保留旧目录 —— “允许清理” ≠ “允许静默丢”。
  ⚠⚠ **打包节奏（2026-11-12 暮雨：“今天又打了很多安装包，没必要，只在做完一大堆东西后一次性打就好了”）**：
  **一轮对话最多打一次包，而且必须是这一轮全部活干完之后。** 中途不打包 —— 理由不是省磁盘，
  是**中间包没有任何人会用**（装上去就是半成品，还得再装一次）。
  - 判据：动手前先说清“这一轮要做哪几件”，**全做完 + 全量回归绿** 才 `pack.cjs`。
  - 打包后如果又发现要改代码 → **不要**打第二个包；把改动积到下一轮一起打。
    （真到了必须重打的情况，用**同一个版本号**重打，别升版本 —— 升版本等于对外宣称“有新版本”。）
  - 反例（要避免）：2026-11-12 当天 0.6.30 / 0.6.31 / 0.6.32 三个包，其实可以合成一个。
  ⚠ **为什么改成单目录**：旧习惯是 `-c.directories.output=release-<ver>`，每打一版新建一个目录，
  三个月积了 15 个（3.4GB），其中 6 个是中断留下的半成品（只有 `app.asar`）。
  ✅ **产物留在工作区里是对的**（旧方寸就这么做）：**固定一个目录 + `.gitignore` 忽略**即可。
  2026-10-27 我一度把输出搬到 `E:\CODE\CangKu\_pkg\`，被暮雨否掉（"抄旧的方寸不都好好的"）——
  堆积的病根是"每版新建目录"，不是"放在工作区里"。**别再搬出去。**
  清理历史垃圾：`clean-release.bat` + `scripts/clean-release-dirs.ps1` ——
  **本机运维脚本，不入仓库**（2026-10-27 暮雨：“退出仓库，不然纯污染”；`.gitignore` 已排除）。
  ⚠ 脚本不在仓库，但**规则在这儿**，换机器按这三句重建：
  ① 只清 `release*`，**永不碰 `pkg`**（`pkg` 是发版取件目录）；
  ② **不需要管理员**（锁是文件索引器持有，退出它即可，不是服务/权限问题）；
  ③ 只盯 `*.asar` 被锁：逐文件删、跳过被锁的、把“仍被占用”**如实列出**，不假装干净。
- 打包安装包（手工方式，**2026-10-22 起要三个环境变量**）：
  ```
  cd desktop
  ELECTRON_OVERRIDE_DIST_PATH="$PWD/node_modules/electron/dist" \
  ELECTRON_MIRROR=https://npmmirror.com/mirrors/electron/ \
  ELECTRON_BUILDER_BINARIES_MIRROR=https://npmmirror.com/mirrors/electron-builder-binaries/ \
  npx electron-builder -c.directories.output=release-<ver>
  ```
  · `ELECTRON_OVERRIDE_DIST_PATH` **不能省**：不带它 electron-builder 会去下别的版本，10 分钟超时才报错；
  · **两个镜像也不能省**（引擎升到 44 后实测）：只带 override 会在 `label=electron progress=100%` 之后
    立刻 `Response code 502 (Bad Gateway)` —— 它还要从 GitHub 拿 electron zip 的校验文件与 winCodeSign。
    加上 `ELECTRON_MIRROR` + `ELECTRON_BUILDER_BINARIES_MIRROR` 后 31 秒打包成功；
  · `-c.directories.output=` 是为了绕开 `release\win-unpacked.tmp\resources\*.asar` 的 EBUSY（见下）。
  产物落指定目录（`Fangcun-Setup.<版本>.exe` + `.blockmap` + `latest.yml`），`release-*/` 已在 .gitignore。
  ⚠ 直接打 `release/` 会 **EBUSY**（`win-unpacked.tmp\resources\default_app.asar` 被占）→ 换输出目录再拷回。
  **打完必须自检**：读 `win-unpacked/resources/app.asar` 字节确认标识串在里面，
  并跑 `win-unpacked/方寸.exe --version` —— 它打印的是包内 **Node** 版本
  （Electron 28 → v18 / 44 → v24），这是"引擎真换了"最快的判据。
  "打包命令退出 0" 不等于包里有新代码。

## 常用验证方式

> 完整对照表（每个脚本验什么、历史实测数字）见 `docs/agent-notes/验证方式-全文.md`，按需读。
> 这里只留每天会用的 —— 主文件超了注入预算会被**截断**，被截断的规则等于不存在。

按「改了什么」选层，别全省、也别全跑：

| 层 | 命令 | 什么时候必须跑 |
|---|---|---|
| 数据层 | `python verify.py` | 改 `tegula/` 的解析 / 渲染 / 锁 / 备份 |
| 主进程 e2e | `node scripts/test/e2e-*.cjs` | 改主进程 / IPC / 派单 / 记忆 / 计划卡；逐套跑，看 `RESULT n / 0` |
| 渲染层（无头，本机可跑） | `node scripts/test/e2e-renderer-web.cjs` | 改界面；`--shots=<绝对路径>` 每页出真截图（作 ui-loop 的「眼睛」） |
| 渲染层（真 Electron） | `node scripts/test/e2e-renderer.cjs` | 发版前一次；成功落 `.release-e2e-renderer.json`（发版闸读它） |
| 守卫 | `node scripts/test/check-*.cjs` · `python scripts/test/check-*.py` | 改 IPC / 模板绑定 / 按钮 / 主题 / 技能 / 文案 / 类名 / UI 冻结 / 发版脚本 |
| 构建 | `cd desktop && npm run build` | 改主进程 / preload / 渲染层后必须零 TS 错 |

口径：**「跑过」≠「绿」**，绿要看到具体 `n / 0`；**SKIP 不算通过**（真点击 e2e 跳过即红）。

## 「提了没做」收工闸（2026-11-17）

> 暮雨：「防止东西提了没做的机制，有了吗？」
>
> **诚实回答：清点早就有（还登了两次日志），但它从来没被任何流程跑过。**
> 报表再准，不跑等于没有机制 —— 这次补的是**那个环节**，不是又写一份清单。

```bash
python scripts/check-promises.py            # 人读报告
python scripts/check-promises.py --check    # 只有闸：非零退出 = 还有欠账
python scripts/check-promises.py --json     # 机器可读
python scripts/test/check-promises-mutations.py   # 反例自证（5 条）
```

- **它怎么算红**：日志「下一步」里还有**没逐条处置**的 → FAIL。
  （706/780 已逐条处置 = 91%，这是现状，不是零基础。）
- **它挂在哪**：`scripts/release-precheck.py` 的 `check_promises()` —— 发版前置会打印
  「未完成卡 N · 日志下一步 N · 计划卡 N · 合计 N」并点出仍未处置的条数。
  ⚠ **只警告不阻断**：欠账不该拦住发版（那会逼人绕过闸），
  真阻断关口是「验收签字」，那是用户的手，不是 agent 的。
- **不做什么（已证伪，别再试）**：**标题字面相似度去重**。
  AGENTS.md 早记过试过两次失败；2026-11-17 我又用当前真数据实测一次：
  **157 张未完成卡里，归一化后标题完全相同的只有 1 组**（`结构地图更新 · fangcun-base` ×2）。
  真重复的说法差异极大，字面重合纯属偶然。→ 靠「处置留痕」，不靠字面比对。

### agent 核销通道（2026-11-25）· 治"这道闸只有用户能清"

暮雨：「日志欠账 42 条**跟我说几万次都没用，我不知道要干什么**。」

处置标记只能写进**日志正文**，而日志从 2026-11-19 起对 agent 只读 →
**这道闸天生只能由用户清，用户又不会去清 = 永远红 = 纯噪音。**

所以：agent 可以把核实过的条目写进 `task-data/.log-dispositions.jsonl`（**日志一个字不改**）。
三条硬约束，缺一条就变成"agent 自批自销"：

1. **必须有证据**（`evidence` ≥ 12 字），否则**不算核销**、仍进欠账；
2. **逐条，不给整份级**（整份盖住那条老口径不放宽）；
3. **必须被打印** —— `--stats` 逐条列出核销内容与证据，供人抽查（登记 ≠ 藏起来）。

```bash
node scripts/test/check-log-dispositions.cjs   # 反例自证 7 条（证据太短 / 类别乱写 / 坏 JSON / 序号越界 / 日志未动 / 还原基线）
```

⚠ 守卫按**增量**判，不写死条数 —— 写死的话下次核销一条就自己假红，然后有人去改数字把红消掉。
- **反例自证必须验两条**：① 有欠账时退出码非零；② **读成 0 必须红**（那是读坏了，不是没欠账）。
  ⚠ 造"数据缺失"的反例**绝不碰真数据** —— 我第一版把 `task-data/` 改名，异常路径没恢复，
  **真数据目录被换成空壳**（幸好及时发现并还原）。现在反例一律用替身/临时目录。

## 记忆层（`memory/`）· 2026-11-20 v2

> 暮雨：「方寸要管记忆，**当 DSH 的记忆层**，甚至和其他记忆插件联动」。
> 2026-11-20 追加：「记忆加个开关（默认开启）」+「人家是一条记忆就一两句话，加可信度召回比例等参数。
> 方寸的记忆是一大坨，上下文压力太大而且不便于检索」。
>
> 规划与取舍：`docs/记忆层-v2-规划-20261120.md`；规范：`memory/README.md`。

**它回答**：发生过什么 / 谁说过什么 / 哪条还算数。
**它不回答**：这次该干什么（那是任务卡）。

> ⛔ **agent 不得直接改 `memory/claims/*.md` 的状态**（尤其把「有效」改回「待审批」）。
> 审批/驳回只走记忆页或 `setMemoryStatus`；看见「有效」但没有 `审批时间` **不能推断没批过**
> —— 0.8.16 及以前审批不写时间，要查 `.backup` / 问用户。
> 2026-11-29 已因此把暮雨批量通过的 6 条记忆误改回待审批（备份恢复后已改回）。

| 已有 | 为什么不能当记忆 |
|---|---|
| `ideas/`（想法） | 代码里写死「**刻意做得很轻**：不给优先级/截止/验收/项目」—— 刻意不带来源 |
| `docs/执行日志/` | 回答「我干了什么」，不是「发生过什么、影响多大」；且会归档 |
| `task-data/*.md` | 带任务语义。**塞进去会被 `parseTask` 当任务卡扫，污染台账**（红线） |

- **两层**：`## 记忆`（1–2 句 claim，≤120 字 / 硬上限 200）+ `## 证据`（原文逐字）。
  检索 / 注入 / 列表**只碰 claim**；证据只在 `memory_read` 取。原文一个字都不删。
- **落盘**：`memory/claims/mem-YYYYMMDD-NN.md`，一条一个文件。
  frontmatter 必填：`id` `类型` `可信度`(0–1) `重要度`(1–5) `来源` `时间` `项目` `状态`
  (`有效/待审批/已撤销`) `tags` `格式: 2`；可选 `钉住` `半衰期` `召回权重` `取代` `证据` `证据锚点`。
- **三条硬规矩**：① **一个文件只讲一件事**（拆不了就说明还没想清）；② **claim 不是摘要**，
  要能单独读懂，细节进证据；③ **不进版本控制** —— `.gitignore` 里是 `memory/*` + `!memory/README.md`
  （规范入库，数据不入库）。⚠ 用 `memory/*` 而不是 `memory/`：**父目录被 ignore 后 `!` 救不回文件**。
- **召回**：`python scripts/memory.py [--type 事故] [--project X] [--q 词] [--all] [--json]`（只读）；
  `--rebuild` 重建索引、`--check` 校验 v2 格式。
  **排序 = 归一化加权和**（2026-11-24 改，问卷 C1=A 抄 Generative Agents）：
  `score = (n相关度 + n重要度 + n新鲜度)/3 × 可信度 × 使用强度 × 权重`，前三项**各自
  min-max 归一化**后相加；**门槛打在 `相关度 × 可信度`（绝对值）上**，不打在归一化分上。
  预算：core 800 + 简报 800，检索默认 10 条 / 1,500 字，`memory_read` 默认 8k。
- **core**：`memory/core.md` 由 `钉住: true` 的 claim 生成，**默认 800 字、用户可调**
  （2026-11-24 暮雨：「预算应该用户可调，不要写死代码」；prefs `memoryCoreBudget`，区间 200–4000）。
  ⚠ 预算不只管"截不截"，更管"装得下几条"—— 改了会按新预算重排 core。
  `memory/core.manual.md` 放产品规则/环境事实（≤300 字，算进预算）。
- **开关**（2026-11-20）：prefs `memoryEnabled` / `memoryInjectCore` / `memoryBriefing`，**缺省开**
  （键不存在 = 开，判断写 `!== false`）。关掉后 agent 五个出口都回 `enabled:false`，
  记忆页照常可看可管；「关 / 空 / 读失败 / 没连上」四种状态分开说。
  ⚠ **两个子开关到 2026-11-24 才真正接线**：此前它们只在设置页有复选框，后端零消费
  （点掉「开工简报」，简报照旧返回）。现在支持 `force: true` 临时取一次，但**不越总闸**。
  守卫 `node scripts/test/e2e-memory-switches.cjs`（26 条 + 2 条反例）。
- **复核提醒**（2026-11-24）：`memory_briefing` 每条带 `reviewAgeDays` / `reviewOverdue`，
  顶层带计数；超 180 天在 hint 里点名。⚠ 认不出日期给 **`null` 不是 `0`** ——
  0 会被读成"刚复核过"，而"认不出→1970年→显示成两万天前"会把每条都标红，提示变噪音。
- **和记忆插件的关系**（REV-015）：`scope-recall` 不捞、不参考；
  但「不参考」≠「不联动」。联动的正确形态是 **方寸当唯一真相源、插件来读**，
  **不做双向同步** —— 那会变成第二个"各写各的"，正是这件事要治的病。
- **索引**：`memory/index.jsonl` 是派生数据（一行一条 claim + 元数据），源 md 才是真相；
  `--check` 对不上就非零退出。迁移后现状：30 条 claim / 14 篇证据 / 8 条钉住 / 0 legacy。
- **导入 / 一键整理 / 批量**（2026-11-20 问卷 M1 B / M4 C / M5 A）：
  导入 JSON 或一条 v2 Markdown → **待审批**、来源必填、重复跳过、不覆盖；
  一键整理**不调模型、不写盘**：生成给 DSH 的整理包，DSH 用 `memory_write` 起草（只能落待审批）；
  本页待审批可批量通过/驳回（逐条 `memorySetStatus`，只改状态不删文件）。
  测试：`node scripts/test/e2e-memory-import.cjs`（17/0）；界面接线在 `e2e-renderer-web`。
  记忆页/决策页/作战计划/梯度榜统一 1080 居中（`#board.memory-view` 修 ID 特异性、`.plan-view`/决策板/`.tier-rows` 加 `margin:auto`）。

## 架构速查 (Quick Facts)

> 慢变量事实层。运行期产物（project-status.md 等）会变，不在此维护。

- **包结构**: `tegula.py` 是 19 行 wrapper → `tegula/cli.py`（2363 行，cmd_* 函数按子命令命名）+ `tegula/core.py`（4688 行，数据层 + API）+ `tegula/web.py`（662 行，HTTP/看板/托盘）；另有 `tegula_planning.py` / `tegula_llm.py` 两个顶层模块
- **数据流**: `registry.yaml`（项目登记）+ `task-data/*.md`（任务，frontmatter 含 状态/成员/expected_update 锁）→ `tegula.py` 读写 → 看板 `templates/board.html`（零依赖轮询渲染）+ `project-status.md`（`tegula report` 覆盖式生成）
- **状态机**: 草稿→待审批→待办→进行中→待验收→完成（+驳回），定义在 `tegula.py` 顶部 `STATUSES`
- **并发纪律**: mtime 乐观锁 + `expected_update` 版本字段（verify.py 检查项 3）；无数据库，文件即数据
- **成员**: `registry.yaml` 顶部 `members:`（hermes/human/暮雨），页面设置可增删
- **项目注册三类**: `projects:`（活跃）/ 文件内注释说明跳过项 / `released:`（已稳定，报告折叠不参与活跃排序）
- **派活模式 B**（2026-09-06 定案）: `dispatch` 默认只生成命令不拉起 agent，`--go` 保留旧自动拉起
- **Hermes 集成（2026-10-31 暮雨拍板：保留并维护）**: `hermes-sync` / `hermes-open` **保留**，不做"反向镜像 agent 项目表"这套（sync 读 `hermes project list`，13 个项目全在 Hermes 侧 → 全部 skip、零写入；Hermes 的 `projects.db` 自 9-09 起没再变）。**方寸登记自己的项目，agent 通过 MCP 读方寸** —— 这条是唯一在用的互操作，要持续维护。⚠ Hermes 的 home 是 `HERMES_HOME`（本机 `%LOCALAPPDATA%\hermes`），**不是** `~/.hermes`：`mcpConnect.ts` 与 `check-agent-mcp.cjs` 已按这个顺序解析（2026-10-31 修，此前会把"没接上"报成绿）。
- **自检**: `tegula doctor`（只读：frontmatter/锁字段/阻塞引用健康检查）
- ⚠ **任务卡 frontmatter 真身键是中文**（`标题` / `项目` / `状态` / `优先级` / `更新` / `阻塞`），
  **不是**英文。写脚本读它时按英文 `d.get("project")` 取会**静默拿到空串**，输出照样成型、
  退出码 0，只是整列变空。已经栽过至少三次：
  ① `scripts/project-portfolio.py` 的需求池段（2026-11-15，全池 0 条）；
  ② 同文件 token 段（2026-11-17，卡 `真-bug组合视图的-token-归因用-46834830` ——
     `卡号→项目` 索引 0/351 全空，「核心项目零调用」是假的，实际 5.2 亿 / 1.5 亿 token）；
  ③ 我写临时统计脚本时第一遍也是同错。
  **写这类脚本一律 `d.get("项目") or d.get("project")` 双认**，且用
  `scripts/test/e2e-portfolio.cjs` 那种「与真身对账 + 断言结果不许为 0」的守卫钉住 ——
  只断「键存在」抓不到，必须断「读出来非零」。
  （⚠ 执行日志的 `_read_log` **已经把键归一成英文** —— 两条路径不一样，别照搬这里。）

## 锚点（读文档后先核对 2-3 个，不符以代码为准）

| 锚点 | 期望值 | 核对命令 |
|---|---|---|
| cli.py 行数 | ~2363（`tegula.py` 仅 19 行 wrapper；2026-10-31 实测） | `wc -l tegula.py tegula/*.py` |
| core.py 行数 | 4688 | 同上 |
| 子命令数 | 71 | `grep -c "add_parser" tegula/cli.py` |
| 状态值数 | 7 | 看 `STATUSES` 常量（`tegula/core.py`） |
| registry 项目数 | 13（projects 12 + released 1） | `grep -c "id:" registry.yaml` |
| 回归断言数 | **2026-10-14 实测**：`verify.py` **276/0** · e2e `renderer-web` **458/0** · `logs` **218/0**；守卫 `check-ui-base` **18/0** · `check-decisions.py` **31/0** · `check-writeback.py` **32/0** · `check-skills` **19/0** · `check-themes` **16/0** · `check-ui-copy` **6/0** · `check-button-styles` **5/0** · `check-ipc-parity` **6/0** · `check-template-bindings` **1/0**；`check-render-roundtrip.py` = “两侧往返全部一致 ✓”。脚本规模：e2e **36 套** · `check-*.cjs` **7** · `check-*.py` **3**（逐套数字以 `scripts/test/` 实跑为准） | `python verify.py \| tail -1` |
| （历史快照） | verify.py 242 / e2e 27 套 / 五守卫 43（2026-10-03 22:02 实测，勿当现值） | —— |
| 看板端口 | 8753 | `grep -n "8753" tegula/web.py tegula-serve.bat` |

## 派活与闭环（原规则保留）

- ⚡派活：新终端拉 `hermes chat`，任务状态置“进行中”
- done 回写闭环：任务完成必须回写看板，不留悬空状态
- unknown 字段与正文小节原样透传，不擅自增删结构

## 数据与并发（原规则保留）

- `task-data/` = 使用数据，不入 git；`backups/` = `tegula backup` 产物（zip，保留 10 份）
- mtime 乐观锁：写回前比对 mtime，冲突则重读后再改；frontmatter 更新用 `expected_update` 字段
- `activity.log`（task-data/.activity.log）= 派活审计日志

## 项目状态感知（原规则保留）

- `tegula status` = git 活动 + 任务关联健康度（active/stuck/dormant/idle/unknown）
- `tegula report` = 生成 `project-status.md`（覆盖式更新；**仓库内已无读取方**，Hermes 侧那份 SOUL.md 引用已 stale —— 只当历史产物）
- `scan_project_status(p)` = 对应感知函数（`tegula/core.py` 内）

## 重要约束

- **零依赖红线**：不引入 pip 包/数据库/前端框架；视图服务就是 http.server + 轮询
- **task-data 与代码分割**：任务内容永不入 git（.gitignore 配置 pattern 拦截时间戳_hex 大文件）
- **回归铁律**：改 `tegula/cli.py` 或 `tegula/core.py` 的解析/写入逻辑 → 必跑 `python verify.py` 全绿才算完；改 UI/IPC 再加跑 `node scripts/test/check-ipc-parity.cjs`
- fangcun 本体未正式投用/未公开（2026-09），结构改动自由度高，但仍走 verify.py 基线

## 踩过的坑（会再犯的硬规则）

> ⚠ **2026-11-24 起正文搬进记忆库**（问卷 C2=B：AGENTS.md 只留指针，单一真相源）。
> 原因：这份文件已 78KB、被截断到 65KB，而这 11 条最该被检索的机器事实
> 在记忆库里一条都没有（搬之前搜 `BOM` / `PowerShell` / `乱码` 各命中 0 条）。
>
> **怎么读**：`memory_search` 搜关键词，或看 `memory_briefing`；
> 每条的类型是 `事实`、半衰期 0（不衰减），`## 证据` 里是本节的**原文逐字**。
>
> **怎么改**：改记忆里的那条 claim（它在记忆页可编辑），**不要再往这里加正文** ——
> 两份可编辑的真相 = 迟早漂移。要加新坑，用 `memory_write` 起草、人点通过。

| # | 一句话 | 记忆 |
|---|---|---|
| 1. | Vue 响应式代理不能过 contextBridge（已犯 4 次） | agents-pitfall-1. |
| 2. | 新增 UI 块不要复用旧块的 class | agents-pitfall-2. |
| 3. | 断言含"时间演化"的量，必须跨过至少一个 tick | agents-pitfall-3. |
| 4. | 折叠/隐藏按钮前，先扫一遍"按文字点它"的断言 | agents-pitfall-4. |
| 5. | `tsconfig` 是 `strict: false`：`if (!r.ok)` 不收窄可辨识联合 | agents-pitfall-5. |
| 6. | BOM 按文件类型分场景 —— **脚本要带，数据文件绝不能带** | agents-pitfall-6. |
| 6b. | 一次性操作别造一堆入口文件 | agents-pitfall-6b. |
| 7. | 截图 harness 的 `--virtual-time-budget` 会把 `Date.now()` 一起快进 | agents-pitfall-7. |
| 8. | 工作区里的 `*.asar` 会被文件索引器锁住 —— 别用"改路径"去绕 | agents-pitfall-8. |
| 9. | 只修用户提的那个故障，不要顺手改架构（严重） | agents-pitfall-9. |
| 10. | 绝不允许按进程名杀浏览器（2026-10-31，严重） | agents-pitfall-10. |

> 判据（可复跑）：`python scripts/migrate-agents-facts.py --check` → RESULT 一致；
> 且 `python scripts/memory.py --q BOM` 必须命中 > 0 条（A2 的验收线）。

## 开工流程（铁律 · 2026-12-03 订正）

每次会话开工，**必须先执行**：
1. `fangcun_context(project)` —— 一次拿章程 + 最近决策 + 在跑的卡 + **上次做到哪**（最新执行日志标题 + 它留下的下一步）；
2. 找不到文档就按顶部那套：`task-data/plans/fangcun-base.md` → `docs/交接-20261119-未做内容.md`；
3. ⚠ **不要让 agent 读/回填 `开发日志.md`**：它已停用（只当历史存档），且日志对 agent **只读**（2026-11-19 起）。
   结果写回**卡**（正文/状态），不写日志 —— 日志是用户的私人笔记本，不是汇报栏。



## docs/ 与杂项

- `docs/tegula-architecture.*` = Archify 架构图生成物（HTML/JSON/视觉验证快照）
- `docs/pv-check*` = 项目视图手动验证产物；`references/` = 重设计对比稿
- `verify.py` 1325 行 = 数据层回归（**24 个检查组**；第 23/24 组是 2026-09-28/29 新增的
  “老 YAML 写法”——块式列表 / 裸标量 / 块标量 / 前言嵌套映射，四类都会让写回静默毁数据）
- `scripts/smoke_pythonw.py` = 看板冒烟测试（pythonw 场景）
- `desktop/src/renderer/calendar.ts` = 日历纯逻辑（日期解析/时间段跨度/跨月分组），
  不依赖 Vue/DOM，因此可被 `e2e-calendar.cjs` 直接编译断言 —— 跨月边界错误肉眼抓不住，必须靠脚本
- `desktop/test/` = **渲染层 e2e 的 Electron 主进程 + 假 preload**，只测试用、不参与打包
  （必须放在 `desktop/` 下，否则 Electron 主进程 `require('electron')` 解析不到 node_modules）
- `desktop/src/main/services/appLog.ts` = 应用日志（`userData/logs/fangcun-YYYYMMDD.log`）。
  主进程全局兜底 + 所有 IPC 经 `guarded-ipc.ts` 包装落盘 + 渲染层错误经 preload 回报。
  **写日志永不抛**；日志目录不在数据目录内，因此不进备份包、不污染 `task-data/`
- `scripts/dev-electron-watch.cjs` = 开发态 Electron 启动器（主进程/preload 变更自动重启）。
  **它存在的唯一理由**：渲染层热更、主进程不热更，两者不同步会造出"改了没用"的假象

## Multi-Agent 接入（MCP 协议）

方寸桌面版暴露 **MCP (Model Context Protocol)** 服务，任何支持 MCP 的 agent 均可接入。

### 连接方式

```
命名管道: \\.\pipe\tegula-mcp
```

**stdio 桥的正确形态（2026-10-18 定稿，别走回头路）**：MCP 客户端 spawn 的是
“方寸自己的可执行文件 + `ELECTRON_RUN_AS_NODE=1` + 包内桥脚本”：

```yaml
command: "…\方寸.exe"            # 开发态 = desktop\node_modules\electron\dist\electron.exe
args:    ["…\resources\app.asar\dist\main\mcp\bridge-standalone.js"]
env:     { ELECTRON_RUN_AS_NODE: "1" }   # ← 不能省
```

- **env 不能省**：少了它方寸以 GUI 模式启动，会拉起 GPU 进程（本机连崩 6 次后
  `FATAL: gpu_process_host isn't usable. Goodbye.` 直接带走进程），客户端只看到"服务瞬间没了"。
- **不要退回 `node dist/cli/tegula-mcp.js`**：安装版里那个 js 在 `app.asar` 内，
  外部 node 执行不了；而且裸 `node` 在 GUI 应用的 PATH 里通常不存在。
- 客户端不支持配置 `env` → 用“入口 C”（本机 node 绝对路径跑同一个桥脚本，能力相同）。
- 方寸设置页“接入其他 Agent”按本机路径生成配置段，两个入口都在。

### 快速自检

```bash
# 读 DSH / Hermes 的真实配置，像客户端一样 spawn + 握手 + 真写一张卡再删
node scripts/check-agent-mcp.cjs            # 全量（含写侧）
node scripts/check-agent-mcp.cjs --readonly # 只读
ls \\.\pipe\\tegula-mcp 2>/dev/null && echo "MCP OK" || echo "MCP MISSING"
```

⚠ `echo '{…}' | 方寸.exe …` 这类一次性管道自检对 exe 类入口不可靠（启动 300ms+ 时 stdin 已 EOF），
用例脚本 `probe-mcp-bridge.cjs` 才是准的。

### MCP 工具清单

| 工具 | 说明 |
|---|---|
| `list_tasks` | 列出任务（按视图/项目/状态筛选） |
| `search_tasks` | 全文搜索 |
| `get_task` | 获取单任务详情 |
| `create_task` | 创建任务 |
| `update_task` | 更新任务字段 |
| `move_status` | 状态流转 |
| `delete_task` | 移入回收站 |
| `list_projects` | 列出项目 |
| `get_project_status` | 项目健康度 |
| `find_blockers` | 查找阻塞链 |
| `scan_services` | 检查服务状态 |
| `get_roadmap` | 路线图进度 |
| `plan_list/plan_get/plan_pending` | 规划管理 |
| `gate_list` | 验收门列表 |
| `list_logs` / `search_logs` / `get_log` | 执行日志：按 ID 定位 / 全文检索 / 单条读取（只读，2026-09-29 加） |

### 各 Agent 接入方式

| Agent | 接入方式 |
|---|---|
| **Claude Code** | MCP 原生支持 + `CLAUDE.md` 项目指令 |
| **Hermes** | MCP 原生 + `fangcun-bridge` skill |
| **Cursor** | MCP 原生 + `.cursorrules` 配置 |
| **OpenCode** | MCP 原生 |
| **Codex** | MCP 原生 |

### Hermes 专属优化

Hermes 用户可额外安装 `fangcun-bridge` skill 获取：
- 自动发现方寸桌面版是否运行
- Hermes 侧语义指南（何时用哪个工具）
- 错误处理最佳实践

安装：将 `docs/agents/fangcun-bridge/SKILL.md` 复制到 `HERMES_HOME` 下的 `skills/`（2026-10-31 实测：本机 `HERMES_HOME=%LOCALAPPDATA%\hermes`，**不是** `~/.hermes/skills`；桌面端 `agents.ts` 也按这个落点写）后重载。

