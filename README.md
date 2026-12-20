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

> **一句话边界**：方寸管理的是**项目**，不是聊天。它不自带模型、不保存任何 Key；需要 AI 的地方，只写一份签名派单，交给本机的 [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) 执行（Hermes 通道为弱支持，不保证可用）。

<p align="center">
  <img src="assets/screenshots/planning-home.png" alt="方寸 · 规划页" width="100%" />
</p>

## 简介

方寸是一个**本地运行的项目全周期管理台**。项目从立项、澄清、决策，到施工、验收、记忆，都放在同一张桌面上。

**本项目使用AI辅助开发**。

方寸无法直接替你写代码，也无法替你做决定。它做的是把“现在在哪一步、下一步做什么、卡在谁、为什么这么定”变成可查的事实，让每次开工不用从零重讲，让每个“完成”都有证据，专治当前AI的各种缺陷。

**不是什么：**

- 不是聊天客户端：对话在DSH或其他有效Agent平台，方寸只留项目状态与证据。
- 不是模型、不存 Key：AI 主通道是你本机的 DSH，或其他有效Agent平台。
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
- **派单**：方寸只写一份签名派单文件，DSH 取件执行；费用确认、冷却、在途、总闸一处不落。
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

Windows 11 x64，从 [Releases](https://github.com/MUYU46548/fangcun/releases/latest) 下载最新 `Fangcun-Setup.<版本>.exe`，双击安装。同 appId 覆盖安装，无需先卸载。

当前版本 **0.10.10**（版本号真源只有 `desktop/package.json` 一处）；每一版改了什么见 [Releases 说明](https://github.com/MUYU46548/fangcun/releases)。

- 安装包未做代码签名：SmartScreen 提示“未知发布者”时，核对 SHA256 后选“仍要运行”。
- 首次启动会让你选择数据目录：可以新建空白看板，也可以指向已有的 `registry.yaml` + `task-data/`。
- 安装版默认数据目录是 `%APPDATA%\fangcun-desktop`。想和本仓库的 dev / CLI 共用数据：设置 → 数据与归档 → 修改目录，指向仓库根。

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
- **不保存任何模型密钥**：AI 走本机 DSH，Key 在你自己的 DSH 里。
- 删除进回收站可还原；备份包默认不含密钥，恢复前做 sha256 + 结构双校验。

## 文档

- [立项契约](立项契约.md) —— 终态、验收线、不要什么、选型定死。
- [AGENTS.md](AGENTS.md) —— 项目结构、命令、硬闸、踩坑索引。
- [Releases](https://github.com/MUYU46548/fangcun/releases) —— 每一版改了什么。
- 应用内帮助手册：顶栏 `?`，离线、视图内渲染，不跳外部页面。

## 支持

如果喜欢本项目，可以在 [爱发电](https://afdian.com/a/muyu46548B?utm_source=copylink&utm_medium=link) 支持开发。

## 许可与声明

- 软件本体：[MIT](LICENSE) © 2026 暮雨 (MUYU46548)。
- 方寸是独立项目，与 DeepSeek 无隶属、认可或赞助关系；“DeepSeek”“DeepSeek Harness”等名称归各自权利人所有。
- 按“原样”提供，不附带任何担保；数据请自行备份。
