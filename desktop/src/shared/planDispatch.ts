/**
 * 规划派单任务书（2026-11-26）
 *
 * 为什么要有这个纯逻辑模块：
 *   · 两种规划模式（定向 / 全项目）对 agent 的**落地方式**完全不同，而这段规矩
 *     不能再散落在提示词、界面文案、文档三处各写一遍 —— 本仓反复栽在"三份口径"上；
 *   · 它要能**离线测**：marker 会不会把注释提前闭合、focus 超长、定向为空，
 *     这些都是"发出去才发现"的错，必须在 Node 里先断言。
 *
 * 边界：
 *   · 这里只生成**文本**，不发派单、不碰文件、不调 IPC；
 *   · 目标 `<project>` 的上下文包仍由 `contextPack.ts` 拼，本模块的输出只做 `prefix`；
 *   · 产物落地规则写死在任务书里（见下方三段），因为用户 2026-11-26 已拍板：
 *     ① 定向规划要有「规划备忘」这个家（不能只塞任务卡）；
 *     ② 全项目规划没已批准澄清卷时**先出卷**，不许落任务卡替代；
 *     ③ 全项目规划的阶段**一开始就逐格提成**（`stage_plan_propose`），
 *        不许先攒整份草案再 `plan_submit` —— 用户的评价是"只会丢东西"。
 */

// 规划备忘送审前必须答这六问（2026-12-05 · 卡 `方案拷问闸…d3b4dd11`）：
// 任务书里不带它，agent 每轮都会先撞一次闸再回头补 —— 那是让机制替人当老师，不是省事。
import { PLAN_INTERROGATION_BRIEF } from './interrogation'
// 2026-12-05（暮雨：「先抄别人的作业」）：规划团队照 WorkBuddy 专家团（角色分开 + SOP 分 Phase）
import { buildPlanTeamBrief } from './planTeam'
import type { PlanJudgeResult, ConvergenceResult } from './planJudge'

// 2026-12-12（用户：“规划按钮还是两套不同的路径不同的实现”）：把规划页那套“出题”也并进
// 同一个派单入口 —— 三个模式共用一张对话框、一条 sendPlanDispatch、一套确认。
// 2026-12-13（用户：“还是有两种按钮，点进去是两种不同的东西”）：规划页“生成规划文档”
// 原来自己直发一单（另一份任务书、绕过弹窗确认）。现在并成第 4 个模式 —— 全仓只有
// `openPlanDialog` + `sendPlanDispatch` 这一条派单管线。
export const PLAN_MODES = ['asks', 'targeted', 'full', 'artifact'] as const
export type PlanMode = typeof PLAN_MODES[number]

export const PLAN_MODE_LABELS: Record<PlanMode, string> = {
  asks: '出题（新流程）',
  targeted: '定向规划',
  full: '全项目规划',
  artifact: '生成规划文档',
}

/** 引导词上限：够写清一块范围，又不至于把整份任务书变成另一篇文档 */
export const PLAN_FOCUS_MAX = 500

export interface PlanAttachmentRef {
  /** 相对数据根的路径（卡上存这个） */
  rel: string
  /** 绝对路径（任务书给 agent 直接打开） */
  abs: string
  name?: string
  size?: number
  /** 卡上记了、盘上没了 —— 必须显式标“缺失”，不许静默省略 */
  missing?: boolean
  /** agent 已经读过（默认未读） */
  read?: boolean
}

export interface PlanDispatchInput {
  project: string
  projectName?: string
  mode: PlanMode
  focus?: string
  /** 2026-12-05（抄 WorkBuddy 的规划入口）：这次规划替哪个决定服务 */
  decision?: string
  /** 2026-12-05：什么算更好（基线 / 指标 / 判据）——没有它，规划无对照物 */
  better?: string
  /** `YYYY-MM-DD`；不传 = 取运行环境的本地日期（测试必须传，否则断言会随日期漂） */
  today?: string
  /** 2026-12-06（卡 51fab4c5）：规划附件（原始路径由主进程复制进数据目录后得到） */
  attachments?: PlanAttachmentRef[]
  /** 2026-12-16（卡 ds-ed489b94）：任务书生成时应用自报的安装版信息；不要让 agent 猜 */
  appVersion?: string
  appExe?: string
  /** 2026-12-17（卡 25c2efd4 / 5657e326）：方寸确定性判定（该砍 / 候选 / 7 天收敛账）随任务书进 DSH */
  judge?: PlanJudgeResult
  convergence?: ConvergenceResult
}

/** 现状包刷新命令：安装版信息从应用带进 state-pack，不再让 agent 猜已装 / 未装。 */
function statePackRefreshCommand(pid: string, input: PlanDispatchInput): string {
  const parts = [`python scripts/state-pack.py --project ${pid}`]
  const ver = String(input.appVersion || '').trim().replace(/"/g, '')
  const exe = String(input.appExe || '').trim().replace(/"/g, '')
  if (ver) parts.push(`--app-version "${ver}"`)
  if (exe) parts.push(`--app-exe "${exe}"`)
  return parts.join(' ')
}

function appEnvLine(input: PlanDispatchInput): string {
  const ver = String(input.appVersion || '').trim()
  const exe = String(input.appExe || '').trim()
  const bits = [ver ? `方寸安装版 ${ver}` : '方寸安装版未自报']
  if (exe) bits.push(`可执行文件 \`${exe}\``)
  return `当前运行环境（应用自报，不要猜）：${bits.join('；')}。`
}

export interface PlanFocusResult {
  ok: boolean
  focus: string
  error?: string
}

/**
 * 归一 / 校验定向引导词。
 *
 * ⚠ 三条拒绝都是**安全点**，不是吹毛求疵：
 *   · `-->`：任务书开头是一段 HTML 注释形状的 marker；提前闭合会把后面的正文
 *     变成注释外的自由文本（旧插件/展示层都会读错）；
 *   · 换行：marker 是逐行 `key: value`，换行等于往里面插新字段；
 *   · 超长：引导词会进 marker 与任务书，500 字已经能写清一块范围，再多就是规划本身了。
 */
export function normalizePlanFocus(raw: unknown): PlanFocusResult {
  const text = String(raw ?? '').replace(/\r\n?/g, '\n').trim()
  if (!text) return { ok: true, focus: '' }
  if (text.includes('-->') || text.includes('<!--')) {
    return { ok: false, focus: text, error: '引导词里不能出现 HTML 注释标记（<!-- / -->）' }
  }
  if (text.includes('\n')) return { ok: false, focus: text, error: '引导词只能写一行（换行会把派单标记拆坏）' }
  if (text.length > PLAN_FOCUS_MAX) {
    return { ok: false, focus: text, error: `引导词太长（${text.length} 字，上限 ${PLAN_FOCUS_MAX} 字）` }
  }
  return { ok: true, focus: text }
}

/** 本地日期（不用 toISOString —— 那会把东八区晚上 8 点写成前一天的 UTC 日期） */
export function localDay(now: Date = new Date()): string {
  const d = now
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

/**
 * 派单正文开头的模式标记。
 *
 * 形状与设计卡一致（`fc-plan v1` + 逐行 key: value）。新插件读它、剥掉它、
 * 按模式收窄话术；旧插件不认识也只是把它当正文显示，不会崩。
 */
export function buildPlanMarker(mode: PlanMode, focus = ''): string {
  const m = PLAN_MODES.includes(mode) ? mode : 'full'
  const f = m === 'targeted' ? String(focus || '').trim() : ''
  return ['<!-- fc-plan v1', `mode: ${m}`, `focus: ${f}`, '-->'].join('\n')
}

function projectLabel(project: string, projectName?: string): string {
  const id = String(project || '').trim()
  const name = String(projectName || '').trim()
  return name && name !== id ? `${id}（${name}）` : id
}

/**
 * 全项目规划的任务书。
 *
 * 为什么把"先出卷 / 逐格提成"写在这一层而不是只写插件提示词：
 *   · 这是**方寸**的产品规则（谁有卷、产什么卡，方寸最清楚）；
 *   · 派单正文在签名范围内、并且会原样进会话 —— 新插件按它执行，
 *     旧插件也能读到（只是多了它自己那段旧话术，任务书第一句就写明"以本任务书为准"）。
 */
/**
 * 「这次规划的靶子」——抄 WorkBuddy 规划入口的两问（2026-12-05）。
 * 没有靶子的规划会变成"泛泛而谈"：替哪个决定服务没写清，就没有取舍标准；
 * 什么算更好没写清，回来就没有对照物（司天"今天的图不如前几天"就是这么发生的）。
 */
function planTargetSection(input: PlanDispatchInput): string {
  const decision = String(input.decision || '').trim()
    || '（用户没填：**先停下问**「这次规划要替哪个决定服务」，不要自己编）'
  const better = String(input.better || '').trim()
    || '（用户没填：**先停下问**「什么算更好——基线 / 指标 / 判据」，没有对照物的规划不接）'
  return [
    '## 这次规划的靶子（用户填的，必须回答）',
    '',
    `- 替哪个决定服务：${decision}`,
    `- 什么算更好：${better}`,
    '',
    '取证时至少覆盖这四样：现状证据 / 上次失败在哪 / 已知好版本（基线）/ 哪些别再测。',
    '',
  ].join('\n')
}

/**
 * 规划附件（2026-12-06 · 卡 51fab4c5）。
 *
 * 口径（全部可机检）：
 *   · 每条附件一行，条数 == 卡上 `attachments.length`；
 *   · 一律给**绝对路径**（agent 用文件读取工具打开，不要 base64 内联）；
 *   · 未读 / 已读 / 缺失三种标记必须出现；缺失**不许静默省略**。
 * 没有附件时整节不出现（不给 agent 一个空标题）。
 */
function formatBytes(n: number): string {
  const v = Number(n) || 0
  if (v < 1024) return `${v} B`
  if (v < 1024 * 1024) return `${(v / 1024).toFixed(1)} KB`
  return `${(v / 1024 / 1024).toFixed(1)} MB`
}

export function planAttachmentsSection(items: PlanAttachmentRef[] | undefined): string {
  const rows = (Array.isArray(items) ? items : [])
    .filter((x) => x && (x.abs || x.rel))
    .map((x) => {
      const abs = String(x.abs || x.rel || '').trim()
      const mark = x.missing ? '缺失' : (x.read ? '已读' : '未读')
      const tail = x.missing
        ? '（卡上记了，但盘上没了）'
        : (Number.isFinite(Number(x.size)) ? `（${formatBytes(Number(x.size))}）` : '')
      return `- [${mark}] ${abs}${tail}`
    })
  if (!rows.length) return ''
  return [
    '## 附件（用文件读取工具按绝对路径打开；不要 base64 内联）',
    '',
    ...rows,
    '',
  ].join('\n')
}

export function buildFullPlanTaskBook(input: PlanDispatchInput): string {
  const pid = String(input.project || '').trim()
  const label = projectLabel(pid, input.projectName)
  const day = String(input.today || '').trim() || localDay()
  return [
    buildPlanMarker('full'),
    '',
    `【方寸 · 全项目规划】项目：${label} · ${day}`,
    '',
    '这次是「全项目规划」，不是马上改代码。**以本任务书为准；后面若出现旧的规划话术（一张规划卡 / plan_submit 攒整份草案），一律作废。**',
    '',
    '**先定成品验收，再提阶段卡**：成品验收 = 产物（用户最后拿到什么）+ 至少 3 条机检行为（启动 / 核心闭环 / 存档读回 / 无崩溃，能跑命令或看结果）+ 至少 2 条人检（截图 / 录屏 / 人工勾选）+ 不做（明确排除项）。没有它不许提阶段卡；源码 `str:` 只能当回归证据，不能当成品验收。',
    '',
    planTargetSection(input),
    ...(planAttachmentsSection(input.attachments) ? [planAttachmentsSection(input.attachments)] : []),
    '## 落地顺序（不许跳步）',
    '',
    `1. **先查澄清卷**：\`qn_list(project="${pid}")\`。`,
    '   - **没有已批准的卷**（decks 里没有 approved=true 且未作废/未被取代的）→ **先出卷**：',
    '     用 `qn_propose` 出 1 份最多 6 题的选择题，只问真正影响规划方向的取舍；',
    '     每题至少 2 个选项、每个选项写清代价 `d`、每题写验收线 `line`，',
    '     并且每题必须有 `opinion`（点名推荐哪个选项 + 为什么 + 至少一个数字或路径）—— 没有推荐的卷会被硬闸拒收。',
    '     出完**立刻停手**，告诉用户「问卷已放到问卷页，答完并批准后回复我继续」。',
    '     这一轮**不要**提阶段卡、不要写规划备忘、不要用任务卡替代、不要伪造阶段。',
    '   - 有已批准的卷 → 进入下一步。',
    '2. **逐格提成**：每想清一个阶段，就**立刻**用 `fangcun_write action=stage_plan_propose` 提一格（带 deck）。',
    '   **不要先把 2–5 个阶段攒成一份草案再提交** —— 一次只想清一格就落一格，丢也只丢最后那一格；',
    '   等全部想清再写，中间发现的东西会整块丢掉（用户 2026-11-26 的原话："只会遗失信息，只会丢东西"）。',
    '3. 每格三块齐全：技术方案 `approach` / 照抄点 `copyRows`（`| 项 | 来源 | 原文 |`）/ 判据 `criteria`',
    '   （每条以 `cmd:` / `str:` / `num:` / `file:` 开头）。写不出判据的条目不要提；',
    '   依据引不出就写"缺依据"，不要编。',
    '4. 每提一格就告诉用户「P? 已落成待裁决，等你点通过（冻结）」；**不要自称已通过**。',
    '5. 全部阶段提完后，再落**一张**「规划备忘」卡：`fangcun_write create`，',
    '   `type: plan-memo`、`status: 待审批`、`tags: ["规划","全项目","规划备忘"]`；',
    '   正文写：成品验收（产物 + 至少 3 条机检行为 + 至少 2 条人检 + 不做）、排除项（这次不做什么 + 为什么）、需要用户拍板的问题（≤3）。',
    '   这两样不落盘就会随聊天丢掉。',
    '',
    '   ✅ 这张卡 `status: 待审批` 会过**方案拷问闸**：正文必须带下面六行，缺一条方寸拒收。',
    '',
    PLAN_INTERROGATION_BRIEF,
    '',
    // 2026-12-05：照 WorkBuddy 专家团 —— 角色分开 + SOP 分 Phase（不是"一个脑子从头想到尾"）
    buildPlanTeamBrief(),
    '',
    '三条硬约束：① 方寸不砍功能；② 只有用户能拍板的方向写进问题，别替他定；',
    '③ 完成/驳回是用户签字，不要设。',
  ].join('\n')
}

/**
 * 定向规划的任务书。
 *
 * 与全项目最大的区别（用户 2026-11-26 拍板）：
 *   · 产物是**一张规划备忘卡**，不是阶段卡 —— 硬塞阶段卡会逼出假"照抄点/判据"；
 *   · 只写用户点名的那一块，不重排整个项目；
 *   · **不要求澄清卷**（这是"更轻"的那条路），但要把需要拍板的问题写进备忘。
 */
export function buildTargetedPlanTaskBook(input: PlanDispatchInput): string {
  const pid = String(input.project || '').trim()
  const label = projectLabel(pid, input.projectName)
  const titleProject = String(input.projectName || '').trim() || pid
  const day = String(input.today || '').trim() || localDay()
  const f = normalizePlanFocus(input.focus)
  if (!f.ok) throw new Error(f.error || '定向引导词不合法')
  if (!f.focus) throw new Error('定向规划必须先写清"只规划哪一块"')
  const focus = f.focus
  // 标题只放摘要：focus 最长 500 字，整段塞进标题会把卡片列表撑爆
  const shortFocus = focus.length > 60 ? focus.slice(0, 60) + '…' : focus
  return [
    buildPlanMarker('targeted', focus),
    '',
    `【方寸 · 定向规划】项目：${label} · ${day}`,
    `只规划：${focus}`,
    '',
    '这次是「定向规划」，**以本任务书为准**；不要重排整个项目，不要给无关领域出阶段。',
    '需要材料时用 `fangcun_search` / `fangcun_memory_search`。',
    '',
    planTargetSection(input),
    ...(planAttachmentsSection(input.attachments) ? [planAttachmentsSection(input.attachments)] : []),
    '## 产出（不建阶段卡、不改代码）',
    '',
    '- 现状与问题（≤5 条，每条带依据）',
    '- 可选方案 2–3 个（各自的代价 / 风险 / 影响面）',
    '- 推荐方案 + 理由',
    '- 成品验收（产物 + 至少 3 条机检行为 + 至少 2 条人检 + 不做）；没有它这张备忘不算完',
    '- 若确有可执行步骤：给 1–3 个阶段各自的判据（`cmd:` / `str:` / `num:` / `file:`）；',
    '  但**不要现在提成阶段卡** —— 那要等用户看完备忘再决定',
    '- 明确不做什么（防止范围蔓延）',
    '- 需要用户拍板的问题（≤3）',
    '',
    '## 落地（只有一张卡）',
    '',
    '用 `fangcun_write create` 落一张「规划备忘」：',
    '- `title`: `[规划·定向] ' + titleProject + ' · ' + shortFocus + ' · ' + day + '`',
    '- `type`: `plan-memo`',
    '- `status`: `待审批`',
    '- `tags`: `["规划","定向","规划备忘"]`',
    '- `body`: 上面几节全文（**必须带 `## 方案拷问` 六答**，缺一条方寸拒收）',
    '',
    PLAN_INTERROGATION_BRIEF,
    '',
    // 2026-12-05：照 WorkBuddy 专家团 —— 定向规划也用团队（角色窄、分 Phase）
    buildPlanTeamBrief(),
    '',
    '这张卡会出现在「项目页 → 作战计划 → 规划备忘」，**不会混进任务列表**。',
    '不要建阶段卡；用户看完后要拆阶段，再走 `stage_plan_propose`（那时才需要澄清卷）。',
  ].join('\n')
}

/**
 * 出题任务书（2026-12-12 并入统一派单）—— 新规划流程的第一段：现状包 → 规则题 → 模型题 → 用户答。
 *
 * 与另外两个模式的分界：**这次不要计划、不要阶段卡、不要改代码**。
 * 原来这段文字长在 `App.vue#newPlanPrompt` 里，走的是另一条直发路径（第二条实现）；
 * 现在收进这里，三个模式共用 `sendPlanDispatch` 这一条管线。
 */
export function buildAsksPlanTaskBook(input: PlanDispatchInput): string {
  const pid = String(input.project || '').trim()
  const label = projectLabel(pid, input.projectName)
  const day = String(input.today || '').trim() || localDay()
  return [
    buildPlanMarker('asks'),
    '',
    `【方寸 · 出题派单（新规划流程）】项目：${label} · ${day}`,
    '',
    '这次只做“出题”这一件事：**不要出计划、不要产阶段卡、不要改项目代码**。',
    '按下面的链走，做完停手，等用户在方寸里答题：',
    '',
    `0. ${appEnvLine(input)}`,
    '1. **先无条件刷新现状包**：在仓库根跑',
    `   \`${statePackRefreshCommand(pid, input)}\`；`,
    `   刷新后用刚写出的 \`task-data/现状包/${pid}.md\` 当唯一现状输入（以它的 \`生成于\` 为准）。`,
    '   脚本失败就停手回报；**不许拿旧包继续，也不要自己翻仓库补证据**。',
    '   1b. 读 `task-data/需求/' + pid + '.md`：出题只能围绕需求文件里的成功标准与未决问题（编号 Q-xxx）；没有需求文件就先补，不许出卷。',
    '2. 看 `task-data/现状包/' + pid + '.soft.json`（模型题文件）：',
    '   - 不存在：把模型补的题写成 `{"reviewed": false, "merged": false, "questions": [...]}`，写完**停手**，',
    '     等用户在方寸顶部“规划”页点“标记模型题已复核”。**这一轮不要先跑 `ask.py`**：',
    '     规则题会和第二轮一起出；先跑会先落一卷纯规则题，复核后再出会重复。',
    '   - 存在但 `reviewed` 不是 true：停手，等用户先复核。',
    '   - `reviewed` 是 true、`merged` 不是 true（旧文件缺 `merged` 字段也算未并入）：跑',
    '     `python scripts/ask.py --project ' + pid + ' --soft task-data/现状包/' + pid + '.soft.json`；',
    '     `ask.py` 在卷写成功后会把 soft.json 的 `merged` 置 true，并记下本轮卷名 `mergedDeck`；然后**停手**，等用户在“问卷”页答并提交批准。',
    '   - `reviewed` 和 `merged` 都是 true：查 `mergedDeck` 指向的问卷是否已提交批准；已批准就停手回报，不要重复出卷；缺失/作废/没批准就重跑上面的 `ask.py --soft` 补本轮卷。',
    '3. 不要替用户点复核 / 答题 / 落决定；题目必须带代价与验收线、且每题要指回需求编号（Q-xxx）；出题前先查 `task-data/已排除.md`。',
    '',
    '边界：不改项目仓库；只读刚刷新的现状包 / 需求 / 已排除表 / soft.json；不要跑仓库测试、不要全仓搜索；阶段卡不再产出；题目必须带代价与验收线、且每题要指回需求编号（Q-xxx）；出题前先查 `task-data/已排除.md`。',
    '',
    planTargetSection(input),
    ...(planAttachmentsSection(input.attachments) ? [planAttachmentsSection(input.attachments)] : []),
    '## 交付',
    '',
    '- 一行回执：卷名 / 题数（规则题几条、模型题几条）/ 停在哪一步。',
    '- 不建任务卡、不建阶段卡；要记的东西写进回执，别散在正文里。',
  ].join('\n')
}

/**
 * 生成规划文档任务书（2026-12-13 并入统一派单）。
 *
 * 原来这段文字长在 `App.vue#newPlanArtifactPrompt` 里，走 `dispatchPlanArtifact` 直接派单 ——
 * 那是规划页第二个按钮、第二份任务书、另一条确认路径（用户：“还是有两种按钮，
 * 点进去是两种不同的东西”）。现在收进这里，与另外三个模式共用同一个弹窗与确认。
 *
 * 边界：只写 `task-data/规划/<项目>.md`（交付物切片为主节）；不产阶段卡、不新建任务卡、不改项目仓库；
 * 批准仍由用户在规划页点。
 */
/**
 * 判定器摘要（2026-12-17）：把方寸确定性算出的 该砍 / 候选 / 7 天收敛账 写进规划任务书。
 * 不调模型、不替用户做决定：只把现有卡的事实摆给 DSH，写切片不许绕开它。
 */
export function planJudgeDigestLines(judge: PlanJudgeResult, convergence?: ConvergenceResult): string[] {
  const out: string[] = []
  const nb = judge.cutByReason
  out.push(`- 未结 ${judge.total} 张 · 该砍 ${judge.cutCount} 张 · 候选 ${judge.candidateTotal} 张；该砍理由：没判据 ${nb.noCriteria} · ${judge.staleDays} 天没人碰 ${nb.stale} · 标题重复 ${nb.duplicate} · 没更新时间 ${nb.noTime}`)
  if (convergence) {
    out.push(`- 收敛账（${convergence.windowDays} 天）：未结 ${convergence.open} · 新增 ${convergence.added} · 关闭 ${convergence.closed} · 净减 ${convergence.net}${convergence.net < 0 ? '（在后退）' : ''} · 回潮 ${convergence.recurrence}`)
  }
  if (judge.candidates.length) {
    out.push('- 候选（高优先在前；做哪件由用户定，不许替用户选）：')
    for (const c of judge.candidates.slice(0, 5)) {
      out.push(`  - [${c.priority || '—'}] ${c.title}（${c.id}）${c.ageDays === null ? '' : ' · 卡了 ' + c.ageDays + ' 天'} · 判据：${c.criteria[0] || '（无）'}`)
    }
  } else {
    out.push('- 候选：无（先给卡补判据才进候选）')
  }
  if (judge.cut.length) {
    out.push('- 该砍样例（这些不得当施工对象）：')
    for (const x of judge.cut.slice(0, 3)) out.push(`  - ${x.title}（${x.id}）：${x.reasons.join('；')}`)
  }
  if (judge.oldest.length) {
    out.push('- 拖最久（没人碰，先看）：' + judge.oldest.slice(0, 3).map((o) => `${o.title}${o.ageDays === null ? '' : '（' + o.ageDays + ' 天）'}`).join('、'))
  }
  return out
}

export function buildArtifactPlanTaskBook(input: PlanDispatchInput): string {
  const pid = String(input.project || '').trim()
  const label = projectLabel(pid, input.projectName)
  const day = String(input.today || '').trim() || localDay()
  return [
    buildPlanMarker('artifact'),
    '',
    `【方寸 · 生成规划产物】项目：${label} · ${day}`,
    '',
    '这次只做一件事：写一份规划文档。不要产阶段卡、不要新建任务卡、不要改项目仓库。',
    '',
    '先读，再写：',
    `0. ${appEnvLine(input)}`,
    `1. **先无条件刷新现状包**：在仓库根跑 \`${statePackRefreshCommand(pid, input)}\`；刷新后用刚写出的 \`task-data/现状包/${pid}.md\` 当唯一现状输入（以它的 \`生成于\` 为准）。脚本失败就停手回报；**不许拿旧包继续，也不要自己翻仓库补证据**。`,
    '2. task-data/决定.md 里属于这个项目的决定；task-data/已排除.md',
    '3. task-data/questionnaires/ 里这个项目已批准的卷与答案',
    `4. task-data/需求/${pid}.md（需求入口：成功标准 / 最小成品 / 机检 / 人检 / 不做 / 未决问题）—— 规划从它出发；没有需求的计划不许批准`,
    `5. task-data/资源日历/${pid}.md（成员 + 可用时间；没有这份文件就在“资源与排期”写“资源日历未建”，不许编成员和排期）`,
    '',
    '只读边界：**只读上面 5 份材料 + 刚刷新出的现状包**；不要跑仓库测试、不要全仓搜索源码 / 提交 / 卡片。材料里没有的就写“待确认”并停手回报缺哪份，不许自己翻仓库补证据。',
    ...(input.judge
      ? [
        '',
        '## 判定器摘要（方寸从当前卡确定性算出；不调模型，不是命令）',
        ...planJudgeDigestLines(input.judge, input.convergence),
        '写切片 / 下一步时的边界：该砍的卡不得当施工对象；候选卡可作切片下的活动来源（带判据的优先进切片活动）；候选之外的新活先写“待确认”，不许自己另起一摊。',
      ]
      : []),
    ...(String(input.focus || '').trim()
      ? [
        '',
        '**本次是重排任务**：下面是从验收页 / 施工卡算出的偏差；先处理偏差，再重排交付物切片顺序 / 依赖 / 资源。',
        '偏差：',
        String(input.focus || '').trim(),
        '没有证据的重排理由不许写；仍按下面的硬闸写切片与风险依赖。',
      ]
      : []),
    '',
    '用户 2026-12-15 拍板：**推倒旧八节，规划产物以“交付物切片”为主节**（不再要求“里程碑 / 工作分解 / 依赖 / 风险 / 成品验收”这些旧节）。',
    `写 task-data/规划/${pid}.md，固定结构（没有证据的写“待确认”，不要编）：`,
    '',
    '## 目标',
    '一句话说明这个项目要交付什么（用户能拿到什么）。',
    '',
    '## 交付物切片',
    '每片是一个**用户能做什么 / 看到什么**的可验证结果（不是活动），用 `### S-01 · 标题` 开头，固定字段：',
    '- 用户能做什么 / 看到什么：打开什么 / 能做什么 / 看到什么（可截图 / 可观察）',
    '- 需求：Q-001（必须是 task-data/需求/<项目>.md 里存在的未决问题编号）',
    '- 状态：未做 / 可验 / 被验（三选一）',
    '- 机检：至少 1 条（命令或可观察结果）',
    '- 人检：至少 1 条（截图 / 录屏 / 人工勾选什么）',
    '- 活动：（可选）只能挂在这一片下面，写成缩进的 `- ...`；**不许把活动单独当切片**',
    '',
    '## 风险与依赖（结构化，放第一版）',
    '每条风险用 `### R-01 · 标题`，每条依赖用 `### D-01 · 标题`，固定字段：',
    '- 依据：事实 / 证据 / 出处',
    '- 传导路径：X → Y → 挡住 S-01（写清楚会挡哪个切片；写不出路径的只能当备注，不进这一节）',
    '- 先处理：是 / 否（或哪条先做）',
    '',
    '## 资源与排期',
    '从 task-data/资源日历/<项目>.md 读成员与可用时间；没有资源日历就明说“资源日历未建”，不许假装有。',
    '',
    '## 不做',
    '明确排除项（一行一条 `- ...`）；没有就写“无”。',
    '',
    '## 下一步',
    '逐行写 1–3 条可执行动作（`- ...`），只能指向上面切片里的活动或先解的风险。',
    '',
    '硬闸（不是建议）：交付物切片 ≥1 个；每片必须有“用户能做什么 / 看到什么”、需求编号、至少 1 条机检、至少 1 条人检；',
    '风险与依赖至少 1 条结构化条目，每条必须有依据 / 传导路径 / 先处理。缺任何一项，用户点批准会被拒。',
    '只写“调研、开会、评审、编写”这类活动、落不到一个可验证的成品切片的，不许写。',
    '验收写用户能打开 / 看到 / 操作的结果；机检优先写这个行为的检查，不要把仓库回归测试数（如 e2e-xxx N/0）当切片的主验收线，整套测试只能算支撑证据。',
    '',
    '写完停手，让用户在方寸顶部“规划”页看 / 批准；不要替用户批准，不要执行。',
  ].join('\n')
}

export function buildPlanTaskBook(input: PlanDispatchInput): string {
  if (input.mode === 'asks') return buildAsksPlanTaskBook(input)
  if (input.mode === 'artifact') return buildArtifactPlanTaskBook(input)
  if (input.mode === 'targeted') {
    const f = normalizePlanFocus(input.focus)
    if (!f.ok) throw new Error(f.error || '定向引导词不合法')
    if (!f.focus) throw new Error('定向规划必须先写清"只规划哪一块"')
  }
  return input.mode === 'targeted' ? buildTargetedPlanTaskBook(input) : buildFullPlanTaskBook(input)
}
