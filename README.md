<div align="center">
  <img src="assets/icon.png" alt="方寸" width="84" />
  <h1>方寸 (Tegula)</h1>
  <p><strong>本地优先的项目全周期管理台：把项目从想法推到成品，规划、决策、施工、验收都有证据。</strong></p>
  <p>
    <a href="https://github.com/MUYU46548/fangcun/releases/latest">下载</a> ·
    <a href="#它是什么">它是什么</a> ·
    <a href="#核心概念">核心概念</a> ·
    <a href="#项目怎么走">项目怎么走</a> ·
    <a href="#核心能力">核心能力</a> ·
    <a href="#前置与依赖">前置与依赖</a> ·
    <a href="#安装">安装</a> ·
    <a href="#开发与验证">开发</a> ·
    <a href="https://github.com/MUYU46548/fangcun/releases">更新日志</a>
  </p>
  <p>
    <a href="https://github.com/MUYU46548/fangcun/releases/latest"><img alt="Release" src="https://img.shields.io/github/v/release/MUYU46548/fangcun?label=release&color=2563EB" /></a>
    <a href="#安装"><img alt="Platform" src="https://img.shields.io/badge/platform-Windows%2011%20x64-0078D4" /></a>
    <a href="LICENSE"><img alt="License" src="https://img.shields.io/badge/license-MIT-0284C7" /></a>
    <a href="#数据与隐私"><img alt="Local first" src="https://img.shields.io/badge/local--first-yes-2EA44F" /></a>
  </p>
</div>

> **一句话边界**：方寸管理的是**项目**，不是聊天。它不自带模型、不保存任何 Key；需要 AI 的地方，写一份签名派单，交给本机的 [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) 或你通过 MCP 接入的其他 Agent 客户端执行。**DSH 是推荐客户端，不是强制要求**；不用 DSH 就不需要 DSH 插件，代价是部分依赖 DSH 的功能不可用或变弱（见[前置与依赖](#前置与依赖)）。

<p align="center">
  <img src="assets/screenshots/planning-home.png" alt="方寸 · 规划页" width="100%" />
</p>

## 简介

方寸是一个**本地运行的项目全周期管理台**。项目从立项、澄清、决策，到施工、验收、记忆，都放在同一张桌面上。

**本项目使用AI辅助开发**。

方寸无法直接替你写代码，也无法替你做决定。它做的是把“现在在哪一步、下一步做什么、卡在谁、为什么这么定”变成可查的事实，让每次开工不用从零重讲，让每个“完成”都有证据，专治当前AI的各种缺陷。

**不是什么：**

- 不是聊天客户端：对话在DSH或其他有效Agent平台，方寸只留项目状态与证据。
- 不是模型、不存 Key：AI 由你本机的 DSH（推荐）或其他有效 Agent 客户端提供，方寸不内置模型。
- 不是绑定某一个 AI：DSH 是推荐客户端，但不是运行前置；不用 DSH 就不需要装 DSH 插件，也可以用任意支持 MCP 的客户端接入（代价见[前置与依赖](#前置与依赖)）。
- 不是云服务：数据在本机 Markdown，无账号、无遥测、不上传。
- 不是任务计数板：方寸管的是项目能否走到成品，做长期工作。

## 核心概念

| 概念 | 是什么 | 不是什么 |
|---|---|---|
| 项目 | 一个从立项走到交付的对象，有契约、方针、健康度 | 一个文件夹 |
| 立项契约 | 项目的终态 / 验收线 / 不要什么 / 选型；改条款走 REV 留痕 | 一份 README |
| 现状包 | 从 git、关键文件、验证结果生成的证据包 | 任务卡列表 |
| 问卷 | AI 出题、你答的收敛入口；每题带代价与验收线 | AI 替你拍板 |
| 决策 | 一条可被推翻的承诺；旧记录只改状态，正文不改 | 聊天记录 |
| 规划文档 | 交付物切片 + 结构化风险与依赖，批准后才执行 | 阶段卡堆 |
| 项目记忆 | 一页项目状态 + 两层证据记忆 | 模型上下文 |

## 项目怎么走

```mermaid
flowchart LR
  A[立项契约] --> B[现状包]
  B --> C[问卷 / 出题]
  C --> D[决策台账]
  D --> E[规划文档]
  E --> F[任务 / 派单]
  F --> G[待验收]
  G --> H[完成 / 归档]
  H --> I[项目记忆]
  I --> B
```

每一步都有落点：契约在项目仓库，现状包在 `task-data/现状包/`，问卷与决策有独立台账，规划文档批准后才执行，施工走任务卡与签名派单，验收要可复跑判据，记忆在开工时自动带出。

## 核心能力

### 规划与决策

- **现状包**：从仓库真实产物生成，不拿任务卡当材料。
- **问卷**：AI 出题，你答；每题写清代价与验收线，AI 不能替你答。
- **决策台账**：五态 + 取代 / 修正双向链接；旧记录只改状态与指针，正文永不改写。
- **规划文档**：以“交付物切片”为主节，每片写清用户能做什么 / 看到什么、需求编号、状态、机检与人检；
  风险与依赖写“依据 → 传导路径 → 先处理哪条”；批准、撤回、编辑、否决都走同一份规划产物。
- **议题（IBIS）**：issue → position → argument 三层，issue 可嵌套；第一版只读列表，不做图。

<p align="center">
  <img src="assets/screenshots/decisions.png" alt="决策页" width="100%" />
</p>

### 施工与验收

- **任务**：看板 / 列表 / 信息卡墙三种摆法，拖拽改状态，按项目与优先级分组。
- **派单**：方寸只写一份签名派单文件，由本机 DSH 插件取件执行（DSH 是推荐客户端；不用 DSH 时可用其他 MCP 客户端）；费用确认、冷却、在途、总闸一处不落。
- **待验收**：判据可复跑（`cmd:` / `file:` / `str:` / `num:`）；“完成 / 驳回”只有你能签。
- **执行日志**：跨会话接力，写清上一轮做到哪、下一轮做什么；日志对 agent 只读，是你的私人笔记本。

<p align="center">
  <img src="assets/screenshots/board-cols.png" alt="看板" width="100%" />
</p>

### 记忆与上下文

- **项目记忆**：每项目一页，写清是什么、到哪、交付过什么、边界、下一步；开工时注入。
- **记忆层**：一条 claim 一两句话 + 原文证据两层，检索只碰 claim；固定核心块小预算，不塞满上下文。
- **待我处理**：记忆待批 / 决策待批 / 问卷待答 / 规划备忘 / 项目记忆草稿，一个数字，一跳直达。
- **通知中心**：每条通知标清“该谁做”；AI 自己的活折叠、不计未读。

<p align="center">
  <img src="assets/screenshots/memory-view.png" alt="记忆页" width="100%" />
</p>

### 证据、成本与本地数据

- **证据链**：日志、决策兑现、派单回执、`ai-trace.jsonl` 都留在本机，能查、能回滚。
- **成本**：用量与花销按同一分母记账，成本页可查。
- **备份**：Git 是主通道（可追溯、可回滚），本机包 / WebDAV / restic 是备用；密钥永不入包。
- **数据即文件**：`task-data/` 的 Markdown 就是数据，可直接用 git / 网盘管理。

## 安装

### 前置与依赖

**必需**

- **Windows 11 x64 桌面**；Linux、WSL、macOS、安卓等系统不支持。
- 下载安装包（以及可选的更新检查）需要网络；日常使用可离线。
- 安装版自带运行环境，**不需要单独安装 Node.js / Python**；不需要账号，**不保存任何模型 Key**。
- 首次启动先确认免责声明，再选数据目录；覆盖升级可能弹一次 UAC（同意即可）。

**推荐但不强制：一个支持 MCP 的 AI 客户端**

- **DSH（DeepSeek Harness）桌面版**是推荐主通道，但不是方寸的运行前置；不装 DSH 也能安装、使用方寸。方寸优先支持DSH，并随着DSH更新而维护。
- **不用 DSH 时不需要 `dsh-fangcun` 插件**，这个插件只给 DSH 用。打开方寸“插件”页 → “接入其他 AI 工具（MCP）”，选你实际在用的客户端直接连接，包括但不限于：DSH、Claude Code、Cursor、Codex、OpenCode、Hermes、WorkBuddy、千问办公、商汤小浣熊。
- **关于非DSH场景**：依赖 DSH 的能力不可用或变弱。派单取件与DSH特殊会话（规划对话、筹划对话、项目问答、深入拷问、决定执行等）目前仅支持DSH，未对其他数十个Agent客户端进行全面适配和兼容。`fangcun_*` 插件工具、桌面挂件、会话 token 用量回写等目前仅支持DSH。任务卡、待办、日志、项目、决策、记忆、技能、看板服务，以及通过 MCP 接入后 agent 可直接调用的读写工具仍然可用。
- 技能可同时装到多个Agent客户端。只有客户端不能配置环境变量时才需要本机 Node.js（入口 C）；能填环境变量就用入口 A（方寸自带运行环境）。**现有的大部分客户端都内置了Node.js**。

**源码开发与验证（仅改代码时）**

- Node.js + npm（`cd desktop && npm install`）；数据层回归 `python verify.py` 需要 Python 3。安装包运行不需要它们。

Windows 11 x64，从 [Releases](https://github.com/MUYU46548/fangcun/releases/latest) 下载最新 `Fangcun-Setup.<版本>.exe`，双击安装。同 appId 覆盖安装，无需先卸载。

当前版本 **0.11.16**（版本号真源只有 `desktop/package.json` 一处）；每一版改了什么见 [Releases 说明](https://github.com/MUYU46548/fangcun/releases)。

- 安装包未做代码签名：SmartScreen 提示“未知发布者”时，核对 SHA256 后选“仍要运行”。
- 首次启动会让你选择数据目录：可以新建空白看板，也可以指向已有的 `registry.yaml` + `task-data/`。
- 安装版默认数据目录是 `%APPDATA%\fangcun-desktop`。想和本仓库的 dev / CLI 共用数据：设置 → 数据与归档 → 修改目录，指向仓库根。

### 让 AI 帮你装

复制下面整段，贴给你正在用的 AI（需要它能在本机执行命令、下载文件）。Windows 11 x64以外的系统尚未经过测试，理论上不是太旧的Windows（Win7以后）都能用。方寸早期版本的开发和测试在Windows 10 x64设备上进行，但不保证后续版本仍兼容。

```text
请帮我在这台电脑上安装并接入方寸（Tegula）：
1. 先确认系统是 Windows 11 x64。不是就停手，告诉我兼容性风险，不要下载。
2. 用 GitHub API 取最新 Release：https://api.github.com/repos/MUYU46548/fangcun/releases/latest
   找到文件名以 Fangcun-Setup. 开头的 .exe 资源；取不到就打开 https://github.com/MUYU46548/fangcun/releases/latest
   让我把安装包存到某个位置再继续。下载到临时目录，不要放进任何项目仓库。
3. 运行安装包静默安装（例如 Start-Process -FilePath <安装包> -ArgumentList "/S" -Wait）。
   如果要求管理员权限、被 SmartScreen 拦住或静默安装失败，就停下来请我手动双击完成安装，不要假装成功。
   安装完成后确认 方寸.exe 真的存在（常见目录：%LOCALAPPDATA%\Programs\方寸、
   %LOCALAPPDATA%\Programs\fangcun-desktop、%ProgramFiles%\方寸；也看开始菜单 / 桌面快捷方式指向的目录），再启动它。
4. DSH 是可选的推荐客户端，不是方寸的运行前置。只有在这台机器已经装了 DeepSeek Harness（DSH），
   或者你自己就是 DSH 时，才安装方寸插件 dsh-fangcun（DSH 插件页添加 dsh-fangcun，或命令
   dsh plugin --profile desktop add dsh-fangcun），装完完全退出并重启 DSH。
   如果我没有装 DSH、也不打算用 DSH：跳过这一步，不要替我安装 DSH 或 dsh-fangcun；
   我不用 DSH 时不需要这个插件，代价是部分依赖 DSH 的功能不可用或变弱（比如 DSH 派单取件、
   规划/筹划对话、项目问答、深入拷问、决定执行、桌面挂件、用量回写）。
5. 继续方寸的首次配置：数据目录由我在方寸里选；选完后按方寸“插件”页的“接入其他 AI 工具”
   给我正在用的 AI 接上 MCP（DSH 用户走已装插件；其他客户端用“复制配置段”或“让它自装”；
   优先用入口 A：方寸.exe + ELECTRON_RUN_AS_NODE=1；不支持环境变量的客户端用入口 C）；
   并把安装目录里 resources/skills/fangcun-bridge/SKILL.md 复制到我自己技能的技能目录
   （DSH 是 ~/.dsh/skills/fangcun-bridge/SKILL.md；其他客户端按自己的规则放；也可以请我在“技能”页点“装到本机 agent”）。
6. 最后逐项告诉我：方寸装到哪、版本多少、哪些 AI 已经接上 MCP（DSH 插件装没装；没装 DSH 就写“不适用”）、
   哪些技能已装、还有什么没成。
```

### 通用安装与配置（保底路径）

从下载到接上 AI，按这条路径走；某一步走不通时用括号里的保底办法：

1. **下载**：到 [Releases](https://github.com/MUYU46548/fangcun/releases/latest) 取最新的 `Fangcun-Setup.<版本>.exe`（被 SmartScreen 拦就核对 SHA256 后选“仍要运行”）。
2. **安装**：双击安装，同 appId 覆盖安装，不用先卸载（被拦就手动点完安装向导）。
3. **首次启动**：按提示选数据目录；默认 `%APPDATA%\fangcun-desktop`，也可以指向已有数据目录。
4. **DSH 用户装插件（可选）**：只有用 DSH 才需要这一步；在方寸“插件”页看 DSH 插件状态，没装就在 DSH 的“插件 → 添加插件”里加 `dsh-fangcun`（或按提示复制修复提示词贴给 DSH），装完让 DSH 完全退出再打开。**不用 DSH 就跳过本步**，不需要 `dsh-fangcun`，直接去第 5 步用你正在用的 AI 客户端；代价见[前置与依赖](#前置与依赖)。
5. **接入 MCP**：打开方寸“插件”页 → “接入其他 AI 工具”。内置 DSH、Claude Code、Cursor、Codex、OpenCode、Hermes、WorkBuddy、千问办公、商汤小浣熊九个目标；每行都有“复制配置段”和“让它自装”。
   - 能填环境变量的客户端用入口 A（方寸自带运行环境）；不能填环境变量的用入口 C（本机 Node）。`ELECTRON_RUN_AS_NODE=1` 不能省。
   - 配置文件落点明确的（如DSH）会直接给出配置段和落点；落点不可知的或由客户端自己控制的用“让它自装”把指令贴给那个 AI。
   - 实际上直接让AI装是最快捷、最安全、最简单的，如果安装遇到问题可以直接问你的AI，确认是方寸本身缺陷的再反馈给本项目维护者。
   - 千问办公当前版本禁止自动写入 stdio MCP：到“技能·扩展 → 连接器 → 添加”粘贴 JSON 保存，重启并新开会话。
- 商汤小浣熊的 MCP 配置在 `~/.box-agent/config/mcp.json` 的 `mcpServers`；技能在 `~/.office-raccoon/agent/skills/<名>/SKILL.md`（旧版才是 `~/.box-agent/skills/<名>/SKILL.md`）。
6. **装技能**：接上之后到方寸“技能”页，点“⚡ 装到本机 agent”（DSH / Hermes / 千问办公 / 商汤小浣熊 可直装）；其它客户端用“复制安装提示词”或“让它自装”让 AI 自己放。技能随方寸版本分发，升级并重启后会自动同步；也能在该页点“核对”/“现在同步”看逐个文件的真实指纹。
7. **验收**：插件页看 MCP 通道通不通；用 DSH 的话再看 DSH 插件版本与诊断项；技能页看每个目标“x / y 最新”。读不到会明说“读不到”，不报 0。
8. **兼容范围**：只支持 Windows 11 x64 桌面；macOS、Linux、WSL、安卓等系统不支持。

## 快速开始（源码）

```bash
cd desktop
npm install
npm run dev                 # 热更新调试
npm run build               # vite + tsc（主进程 / CLI）

cd ..
node scripts/pack.cjs <版本号>   # 打包 NSIS 安装包 → desktop/pkg
```

> 改主进程 / preload 后必须重启 Electron；`npm run dev` 已带 dist 监听自动重启。

## 开发与验证

项目结构、命令、硬闸、踩坑索引都在 [AGENTS.md](AGENTS.md)，README 不重复。这里只列“改完必须跑什么”：

| 层 | 命令 | 什么时候跑 |
|---|---|---|
| 数据层 | `python verify.py` | 改解析 / 渲染 / 乐观锁 / 备份 |
| 主进程 e2e | `node scripts/test/e2e-*.cjs` | 改主进程 / IPC / 派单 / 记忆 |
| 渲染层 | `node scripts/test/e2e-renderer-web.cjs` | 改界面；加 `--shots=<目录>` 出真截图 |
| 静态守卫 | `node scripts/test/check-*.cjs` | 改 IPC / 模板 / 按钮 / 文案 / 主题 |
| 构建 | `cd desktop && npm run build` | 改主进程 / preload / 渲染层 |

口径：跑过不等于绿，绿要看到 `n / 0`；SKIP 不算通过。断言只增不减，新增断言必须做反例（注入坏值确认变红，再还原）。

> `docs/` 是本机过程记录（执行日志、派工单、交接），含真实项目名与本机路径，**不入版本库**；所以 README 不链接它。

## 数据与隐私

- 数据存在**本机目录**：`registry.yaml`、`task-data/`、`policies/`、`memory/` 都是 Markdown 文件，可直接被 git / 网盘管理。
- **方寸本身不上传数据**：不注册账号、不内置统计 / 埋点 / 崩溃上报。
- 联网只有两处，且都由你触发或配置：手动“检查更新”访问 GitHub Releases；你自己配置的备份通道（WebDAV / Git）。
- **不保存任何模型密钥**：AI 走你本机接入的客户端（推荐 DSH），Key 在你自己的客户端里。
- 删除进回收站可还原；备份包默认不含密钥，恢复前做 sha256 + 结构双校验。

## 文档

- [立项契约](立项契约.md) —— 终态、验收线、不要什么、选型定死。这本身就是方寸产物之一，可供参考。
- [AGENTS.md](AGENTS.md) —— 项目结构、命令、硬闸、踩坑索引。
- [Releases](https://github.com/MUYU46548/fangcun/releases) —— 每一版改了什么，推荐直接使用最新版。
- 应用内帮助手册：顶栏 `?`，离线、视图内渲染，不跳外部页面。

## 支持

如果喜欢本项目，可以在 [爱发电](https://afdian.com/a/muyu46548B?utm_source=copylink&utm_medium=link) 支持开发。

## 许可与声明

- 软件本体：[MIT](LICENSE) © 2026 暮雨 (MUYU46548)。
- 第三方组件：界面图标来自 [Lucide](https://lucide.dev)（npm 包 `lucide-vue-next`，ISC 许可；部分图标源自 Feather，MIT）。完整版权与许可原文见 [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md)。
- 方寸是独立项目，与 DeepSeek 无隶属、认可或赞助关系；“DeepSeek”“DeepSeek Harness”等名称归各自权利人所有。
- 按“原样”提供，不附带任何担保；数据请自行备份。
