/**
 * 渲染层测试用 preload —— 用内存里的假后端替掉真 IPC。
 *
 * 目的：让“装了没装 / 点了有没有反应”这类问题第一次能被自动断言。
 * 项目已有的五类静态检查（vite / tsc / e2e / IPC 对账 / 模板绑定）**全都抓不到**
 * "按钮存在、通道齐全、但点了没反应"这一类问题 —— 本次用户第 1 条就是这个形状。
 *
 * 只测试用，不参与打包。
 */
const { contextBridge } = require('electron')

// 夹具里的“同一天”必须**跟着今天走**（2026-10-01 教训）：原先写死 2026-09-30，
// 跨月第一天日历断言必红 —— 日历只画当前月，9-30 那格根本不在视口里，
// 于是每个月 1 号都会冒出 3 条假红（当时被误当成回归）。压在"今天"才是这个夹具的本意。
const FIX_DEADLINE = (() => {
  const d = new Date()
  const p = (n) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`
})()
const FIX_MMDD = FIX_DEADLINE.slice(5)

/**
 * 筹划夹具（2026-12-22）：一条已立项（有说明 + 一眼全 + 被否），一条还在聊。
 * 真共用的形状见 desktop/src/shared/shapePlanning.ts；这里只是给界面断言 / 截图一个真形状。
 */
const SHAPE_DEMO_PROJECT = {
  version: 1,
  id: 'sh-20261222-demo',
  title: '施工调度小工具',
  idea: '做一个把施工进度一屏看清的本地小工具',
  status: 'project',
  createdAt: '2026-12-22T01:00:00.000Z',
  updatedAt: '2026-12-22T01:55:00.000Z',
  project: 'demo2',
  sessionId: 'shape-demo-1',
  rounds: [
    {
      id: 'q1', stage: 'shape',
      question: '这个工具先给谁用、先解决哪一种“看不全”？',
      options: [
        { key: 'A', title: '项目经理：一屏看所有工的进度和卡点', summary: '进度、责任人、卡点摆在一张屏上', includes: '全局进度', excludes: '排班与成本', cost: '先做只读屏，不接写回', risk: '数据来源要先定', recommended: true, confidence: 'high' },
        { key: 'B', title: '班组长：只盯自己今天的活', summary: '每人一张今天的清单', includes: '当天清单', excludes: '跨工对比', cost: '更小，但看不到全貌', risk: '像待办，不像调度', recommended: false, confidence: 'medium' },
      ],
      recommendation: '推荐 A：先把“看不全”解决掉；B 更像待办工具。', allowMore: true, allowSkip: true,
      createdAt: '2026-12-22T01:08:00.000Z',
      answer: { kind: 'pick', keys: ['A'], at: '2026-12-22T01:10:00.000Z' },
    },
    {
      id: 'q2', stage: 'ui',
      question: '界面先长成哪一种样子？',
      options: [
        { key: 'A', title: '左侧工程清单 + 右侧一屏时间线', summary: '左边选工程，右边看阶段和卡点', includes: '一屏时间线', excludes: '甘特图', cost: '一天能画完', risk: '工程多时左栏会挤', recommended: true, confidence: 'medium', sketchText: '┌ 工程 ┬──────── 时间线 ────────┐\n│ 一工 │ ●──●──○ 卡点 · 张工       │\n│ 二工 │ ●──○                     │\n└──────┴──────────────────────────┘' },
        { key: 'B', title: '顶部一条流程，下面各工程卡片', summary: '按阶段分成几列，卡片在列里', includes: '阶段列', excludes: '时间线', cost: '更熟，但工程一多要横滚', risk: '看不到前后关系', recommended: false, confidence: 'low' },
      ],
      recommendation: '推荐 A：这张屏的主角是“进度前后关系”。', allowMore: true, allowSkip: true,
      createdAt: '2026-12-22T01:20:00.000Z',
      answer: { kind: 'pick', keys: ['A'], at: '2026-12-22T01:22:00.000Z' },
    },
    {
      id: 'q3', stage: 'tech',
      question: '先做在哪？',
      options: [
        { key: 'A', title: '先做成一份本地网页，双击就能开', summary: '不装依赖，不连服务器', includes: '本地文件', excludes: '多人协作', cost: '最省', risk: '以后要协作得改', recommended: true, confidence: 'high' },
        { key: 'B', title: '先做成桌面应用', summary: '需要先建工程与打包', includes: '桌面壳', excludes: '在线协作', cost: '多一层打包', risk: '还没到那一步', recommended: false, confidence: 'medium' },
      ],
      recommendation: '推荐 A：先验证这张屏有没有人用，再谈壳。', allowMore: true, allowSkip: true,
      createdAt: '2026-12-22T01:30:00.000Z',
      answer: { kind: 'pick', keys: ['A'], at: '2026-12-22T01:32:00.000Z' },
    },
  ],
  rejected: [
    { key: 'B', title: '班组长：只盯自己今天的活', reason: '先不做多角色', roundId: 'q1', at: '2026-12-22T01:09:00.000Z' },
    { key: 'B', title: '顶部一条流程，下面各工程卡片', reason: '看不到前后关系', roundId: 'q2', at: '2026-12-22T01:21:00.000Z' },
    { key: 'B', title: '先做成桌面应用', reason: '还没到那一步', roundId: 'q3', at: '2026-12-22T01:31:00.000Z' },
  ],
  open: ['要不要支持导出 Excel？'],
  doc: {
    what: '一个一屏看清所有工程进度与卡点的本地小工具。用户最后拿到：一页说明、一张一眼全的表、一个能开工的按钮。',
    problem: '现在进度散在表格和聊天里，问“到哪了”要来回翻。要的是看一眼就是它，不是大而全。',
    usage: '打开本地网页 → 选工程 → 一屏看到每个工程的阶段、卡点和负责人。',
    principles: '进度以人工确认的事实为准；卡点要能一眼看见；不替用户做排期决定。',
    tech: '先做成一份本地网页，双击就能开；不装依赖、不连服务器。以后要协作再换壳。',
    rules: '打开即看，不登录。进度更新由人点；系统只显示，不自动改状态。空数据就写“还没有工程”。',
    acceptance: '打开页面无报错，三个工程的数据都能显示；给用户看一眼，能说出当前卡在哪。',
    acceptanceChecks: ['file: README.md 存在', "str: README.md 含 '方寸'"],
    acceptanceHuman: ['给用户看一眼，能说出当前卡在哪'],
  },
  brief: '目标与交付物：一屏看工程进度与卡点，交付一个本地网页。\n硬边界：不排班、不算成本、不自动改状态。\n已定技术约束：本地网页、不装依赖、不连服务器。',
  sheet: {
    flow: '打开 → 选工程 → 一屏看进度与卡点 → 确认开工',
    scope: [
      { item: '进度屏', do: '一屏看所有工程的阶段与卡点', dont: '不做排班、成本核算', later: '多人协作', why: '先把“看不全”解决' },
      { item: '工程清单', do: '一屏切换', dont: '不做权限', later: '筛选与排序', why: '工程还不多' },
    ],
    decisions: [
      { question: '先给谁用？', chosen: '项目经理：一屏看所有工', rejected: '班组长只盯今天', why: '先解决“看不全”' },
      { question: '界面先长成哪一种？', chosen: '左侧清单 + 一屏时间线', rejected: '顶部流程 + 工程卡片', why: '进度前后关系是主角' },
      { question: '先做在哪？', chosen: '本地网页，双击就能开', rejected: '先做桌面应用', why: '先验证有没有人用' },
    ],
  },
  sources: [
    { text: '用户原话：做一个把施工进度一屏看清的本地小工具', kind: '用户原话' },
    { text: '第 1 问选 A，否 B（先不做多角色）', kind: '用户选的' },
  ],
}

const SHAPE_DEMO_TALKING = {
  version: 1,
  id: 'sh-20261222-demo2',
  title: '给管理台加个导出',
  idea: '给管理台加一个按项目导出进度的按钮',
  status: 'talking',
  createdAt: '2026-12-22T01:40:00.000Z',
  updatedAt: '2026-12-22T01:42:00.000Z',
  project: '',
  sessionId: 'shape-demo-2',
  rounds: [
    {
      id: 'q1', stage: 'shape',
      question: '这个导出主要给谁用？',
      options: [
        { key: 'A', title: '给项目经理：按项目导出这一周的进度', summary: '导出后发给客户看', includes: '按周导出', excludes: '全部历史', cost: '最小', risk: '格式要先定', recommended: true, confidence: 'medium' },
        { key: 'B', title: '给财务：导出成本和工时', summary: '用于对账', includes: '成本列', excludes: '进度', cost: '要接成本数据', risk: '像另一件事', recommended: false, confidence: 'low' },
      ],
      recommendation: '推荐 A：先服务于“发给客户看”。', allowMore: true, allowSkip: true,
      createdAt: '2026-12-22T01:41:00.000Z',
      answer: null,
    },
  ],
  rejected: [],
  open: [],
  doc: null,
  sheet: null,
  sources: [],
}

/** 想法 → 筹划 出稿待签收 的夹具（2026-12-23）：想法页“看稿 / 签收”用 */
const SHAPE_DEMO_IDEA = (() => {
  const base = JSON.parse(JSON.stringify(SHAPE_DEMO_PROJECT))
  base.id = 'sh-demo-idea'
  base.title = '给启动台加个搜索框'
  base.idea = '给启动台加个搜索框'
  base.status = 'ready'
  base.project = ''
  base.sessionId = 'shape-demo-idea-1'
  base.updatedAt = '2026-12-23T02:00:00.000Z'
  return base
})()

const shapeCopy = (v) => JSON.parse(JSON.stringify(v))
const shapeSummaryOf = (r) => ({
  id: r.id,
  title: r.title || '未命名筹划',
  idea: r.idea || '',
  status: r.status || 'draft',
  project: r.project || '',
  createdAt: r.createdAt || '',
  updatedAt: r.updatedAt || '',
  rounds: Array.isArray(r.rounds) ? r.rounds.length : 0,
  open: Array.isArray(r.open) ? r.open.length : 0,
  hasDoc: !!(r.doc && Object.values(r.doc).some((s) => String(s || '').trim())),
  hasSheet: !!r.sheet,
})

/**
 * 与主进程 logsForShape 同口径（2026-12-27）：种子只认 from_shape，只沿 continues_from
 * 往前向闭包走，不回溯祖先；碰到别的筹划徽章即边界。
 */
function logsForShapeStub(rows, rid) {
  const all = Array.isArray(rows) ? rows : []
  const sid = String(rid || '').trim()
  if (!sid) return []
  const children = new Map()
  for (const l of all) {
    const cf = l && l.continueFrom ? String(l.continueFrom) : ''
    if (!cf) continue
    const arr = children.get(cf) || []
    arr.push(l)
    children.set(cf, arr)
  }
  const belongs = (l) => !l.fromShape || String(l.fromShape) === sid
  const seeds = all.filter((l) => l && String(l.fromShape || '') === sid)
  const seen = new Set()
  const queue = []
  for (const s of seeds) {
    const id = String(s.id)
    if (seen.has(id)) continue
    seen.add(id)
    queue.push(s)
  }
  for (let i = 0; i < queue.length; i++) {
    const cur = queue[i]
    for (const child of (children.get(String(cur.id)) || [])) {
      const cid = String(child.id)
      if (!seen.has(cid) && belongs(child)) {
        seen.add(cid)
        queue.push(child)
      }
    }
  }
  return queue.slice().sort((a, b) =>
    String(a.created || '').localeCompare(String(b.created || ''))
    || String(a.id).localeCompare(String(b.id)))
}

/** 所有日志的筹划归属（徽章节点 + 继承节点），用于接管候选与冲突校验。 */
function logShapeOwnersStub(rows) {
  const all = Array.isArray(rows) ? rows : []
  const children = new Map()
  for (const l of all) {
    const cf = l && l.continueFrom ? String(l.continueFrom) : ''
    if (!cf) continue
    const arr = children.get(cf) || []
    arr.push(l)
    children.set(cf, arr)
  }
  const owner = new Map()
  const queue = []
  for (const l of all) {
    const fs = String(l && l.fromShape || '')
    if (!fs) continue
    owner.set(String(l.id), fs)
    queue.push(l)
  }
  for (let i = 0; i < queue.length; i++) {
    const cur = queue[i]
    const own = owner.get(String(cur.id)) || ''
    for (const child of (children.get(String(cur.id)) || [])) {
      const cid = String(child.id)
      if (owner.has(cid)) continue
      owner.set(cid, own)
      queue.push(child)
    }
  }
  return owner
}

/**
 * 假 preload 会被两种宿主加载：
 *   · 真 Electron（`renderer-main.cjs`）—— 有 `process.env`；
 *   · 无头浏览器（`e2e-renderer-web.cjs`，脚本直接在页面里跑）—— **没有 `process`**。
 * 所以这里必须软取：直接写 `process.env` 会让整个假后端在浏览器里挂掉，
 * 症状是 `window.tegula` / `window.__fcTest` 全没了（2026-11-21 实测一次）。
 */
const E2E_DISPATCH_OFF = (typeof process !== 'undefined' && !!process.env
  && process.env.FC_E2E_DISPATCH_OFF === '1')

/** 规划产物编辑/否决夹具（2026-12-16）用的原文 —— 与 overview 的 sections 对得上。 */
const DEMO_PLAN_TEXT = [
  '# demo 规划', '',
  '## 目标', '把规划页做成项目的主视图', '',
  '## 交付物切片', '### S-01 · 启动跑通', '- 用户能做什么 / 看到什么：打开规划页', '',
  '## 下一步', '- 先把规划页面板补到可读', '',
].join('\n')

const store = {
  todos: [],
  /**
   * 派单总闸（2026-11-21）：默认按 `FC_E2E_DISPATCH_OFF=1` 造「全新安装（关）」，
   * 不给这个环境变量时是「已打开」—— 让原来那些"点按钮真的调用了通道"的断言继续有效。
   * 设置页保存会真的写回这里，断言可以读回"界面显示的是不是主进程给的值"。
   */
  dispatchSettings: E2E_DISPATCH_OFF
    ? { enabled: false, cooldownSec: 30, dailyCap: 3, concurrency: 1 }
    : { enabled: true, cooldownSec: 0, dailyCap: 0, concurrency: 10 },
  // 2026-11-21：截图/断言要看到“近 14 天有柱”时先 setUsageRecent(true)；
  // 默认 false，旧的“每天 3 根柱”断言不受影响。
  usageRecent: false,
  // 2026-12-20：100 亿/月级用量夹具（__fcTest.setUsageLarge(true)），验大数不撑爆布局。
  usageLarge: false,
  // 2026-12-19（成本页 B 档）：读失败 / 加载态夹具。默认空 = 正常返回。
  usageMonthsError: '',
  channelsGetError: '',
  usageHold: false,
  /**
   * 队列里还没被取走的派单（2026-12-03）。
   * 默认空 —— "没有排队"才是常态；要拍/断言这条带与卡面角标时用
   * `__fcTest.setPendingDispatches([...])` 造一条。
   */
  pendingDispatches: [],
  /**
   * “这条日志以前派过几次”（2026-12-14 · 用户报重复派单没确认）。
   * 默认 null = 没派过；断言用 `__fcTest.setDispatchPrior({...})` 造。
   */
  dispatchPrior: null,
  /**
   * 派单回执（2026-12-08 · 卡 1207-1）。默认 4 条、四种状态各一条 ——
   * 只给"跑完"的话，界面四态的配色与「读不到 ≠ 没派过」这条一条都验不到。
   * 用 `__fcTest.setDispatchReceipts([...])` 改。
   */
  dispatchReceipts: [
    {
      at: '2026-12-07T08:24:42.756Z', project: 'demo', kind: 'work',
      sessionId: 'fangcun-dispatch-demo-done', file: 'dispatch-demo-20261207082442.md',
      stageId: 'P0', planFile: 'demo.md', logId: '',
      status: '跑完', reason: '会话跑完，最后一轮已收口（结束原因：stop）',
      conclusion: '这一格做完了：判据 N/M 全绿。', turns: 3,
      sessionFile: 'C:/Users/x/.dsh/sessions/--demo--/fangcun-dispatch-demo-done/session.v4.jsonl.zstd',
    },
    {
      at: '2026-12-08T12:22:54.112Z', project: 'demo', kind: 'work',
      sessionId: 'fangcun-dispatch-demo-running', file: 'dispatch-demo-20261208122254.md',
      stageId: 'P0', planFile: 'demo.md', logId: '',
      status: '在跑', reason: '会话还在跑（最后一轮还没收口）',
      conclusion: '第二轮跑起来了，还没收口。', turns: 1,
      sessionFile: 'C:/Users/x/.dsh/sessions/--demo--/fangcun-dispatch-demo-running/session.v4.jsonl.zstd',
    },
    {
      at: '2026-12-06T02:00:00.000Z', project: 'demo', kind: 'work',
      sessionId: 'fangcun-dispatch-demo-gone', file: 'dispatch-demo-20261206020000.md',
      stageId: 'P1', planFile: 'demo.md', logId: '',
      status: '读不到', reason: '找不到会话存档（不是「跑完了」）—— 会话可能被清理过，或换个项目目录',
      conclusion: '', turns: 0, sessionFile: '',
    },
    {
      at: '2026-12-05T02:00:00.000Z', project: 'demo', kind: 'work',
      sessionId: 'fangcun-dispatch-demo-failed', file: 'dispatch-demo-20261205020000.md',
      stageId: 'P1', planFile: 'demo.md', logId: '',
      status: '失败', reason: '上游拒收请求 3 次（INVALID_REQUEST），会话一轮都没跑起来',
      conclusion: '', turns: 0,
      sessionFile: 'C:/Users/x/.dsh/sessions/--demo--/fangcun-dispatch-demo-failed/session.v4.jsonl.zstd',
    },
  ],
  /** 诊断页“生成派单密钥”测试用：true = 插件状态里密钥还没生成 */
  dshSecretMissing: false,
  /** 2026-12-25：造“本机没装 DSH”的现场（DSH 是可选客户端，不是故障） */
  dshAbsent: false,
  // 记忆层（2026-11-17）· 夹具默认给**真形状的三条**：
  // 一条事故、一条纪律、一条已撤销。为什么不全空 —— 空数组会让
  // "列表渲染出来了吗"和"筛选生效了吗"永远无法区分（本仓栽过）。
  memory: [
    {
      id: 'inc-20261117-01', type: '事故', scope: '', project: 'dsh-fangcun',
      time: '2026-11-17T17:52:00+08:00', status: '有效', impact: '高',
      claim: '强杀宿主进程打断施工轮次：先盘点在跑轮次、报 PID 与理由、等用户点头。',
      title: '强杀宿主进程打断施工轮次', summary: '两次 Stop-Process -Force，第二次打断正在跑的轮次。',
      confidence: 0.95, importance: 5, pinned: false, legacy: false,
      evidence: '两次 Stop-Process -Force；第二次打断用户正在跑的施工轮次。',
      file: 'memory/incidents/a.md', tags: ['强杀进程'],
    },
    {
      id: 'lesson-20261117-01', type: '纪律', scope: '跨项目', project: '跨项目',
      time: '2026-11-17T18:15:00+08:00', status: '有效', impact: '高',
      claim: '用户问「可不可以」不是让你开工；没有命令式动词就不产生写操作。',
      title: '施工纪律（跨项目）', summary: '征询不等于授权；越急越要先锁范围。',
      confidence: 0.95, importance: 5, pinned: true, legacy: false,
      evidence: '「可不可以 / 要不要 / 能不能」是问判断，不是叫你开工。',
      file: 'memory/lessons/b.md', tags: ['纪律'],
    },
    {
      id: 'inc-20261009-01', type: '教训', scope: '', project: 'rosa-chuangzuo',
      time: '2026-10-09T00:00:00+08:00', status: '已撤销', impact: '中',
      claim: '一条已撤销的教训：默认检索不返回它，但文件还在。',
      title: '一条已撤销的教训', summary: '这条用来验证「默认不返回已撤销」。',
      confidence: 0.8, importance: 3, pinned: false, legacy: false,
      evidence: '这条用来验证「默认不返回已撤销」。',
      file: 'memory/incidents/c.md', tags: [],
      // 2026-12-01：被取代的旧条目要能在详情里追到新条目的一句话（11-29 第 7 条后半）
      supersededBy: 'lesson-20261117-01',
    },
    {
      id: 'mem-20261119-01', type: '事故', scope: '', project: 'fangcun-base',
      time: '2026-11-19T08:00:00+08:00', status: '待审批', impact: '高',
      claim: 'agent 提案：用户通过前不算数。',
      title: 'agent 提案：待审批的一条', summary: '用户通过前不算数。',
      confidence: 0.7, importance: 4, pinned: false, legacy: false,
      evidence: '用户通过前不算数。',
      source: 'e2e 渲染夹具', why: '待审批夹具：漏记会重复犯错', safe: true,
      file: 'memory/incidents/d.md', tags: ['待审批'],
    },
    // 2026-12-09（用户第 4 条：「方寸内依然有大量 project-3 等我看不懂的东西」）：
    // 真库里 107 条记忆的项目值是 Hermes slug `project-2`（= 绒花墨坊）。
    // 夹具必须有一条真 slug，否则"记忆行显示登记表名"这条断言没有对象可验。
    {
      id: 'mem-20261209-01', type: '教训', scope: '', project: 'project-2',
      time: '2026-12-09T09:00:00+08:00', status: '有效', impact: '中',
      claim: '内部项目 id 不许直接印在界面上：project-2 是 slug，用户认的是它的名字。',
      title: '界面不印内部项目 id', summary: '显示层统一走 projectLabel。',
      confidence: 0.8, importance: 4, pinned: false, legacy: false,
      evidence: '方寸内依然有大量 project-3 等我看不懂的东西，我根本不知道那是什么项目。',
      file: 'memory/lessons/e.md', tags: ['界面', '项目'],
    },
  ],
  memoryOverview: {
    total: 4, effective: 2, pending: 1, revoked: 1,
    claims: 4, legacy: 0, evidence: 0, pinned: 1, coreChars: 671, coreBudget: 800,
    byType: { 事故: 2, 纪律: 1, 教训: 1 },
  },
  // 层厚度（2026-11-16 · 骨架继承试点第一批）：横比 + 单项目报告。
  // 默认给**一个真形状**的最小夹具 —— 空数组会让"表渲染出来了吗"永远无法区分。
  layerBoard: [
    {
      ok: true, id: 'demo', name: '演示项目', repo: 'E:/demo',
      totalLines: 300, totalFiles: 4,
      rows: [
        { layer: 'src', role: '产品', files: 2, lines: 100 },
        { layer: 'tests', role: '测试', files: 2, lines: 200 },
      ],
      named: [], groups: [], verdict: '测试比产品厚。',
      unreadable: [], nonText: [], skipped: [{ dir: 'node_modules', why: '依赖' }],
      specSource: '', claims: {}, claimsNote: '', claimRows: [], missing: '', note: '',
    },
  ],
  layerProfile: null,
  layerSpec: { ok: true, spec: null, exists: false, path: 'task-data/layer-specs/demo.json' },
  // 竞品（2026-11-17）：一个真形状的最小夹具 —— 空数组会让「列表渲染出来了吗」永远无法区分。
  // ⚠ 故意给两条：一条有 focus、一条没有，好让「关注什么是空的」那格能被断言到。
  competitorOverview: {
    ok: true,
    dir: 'task-data/competitors',
    summary: { total: 16, withCompetitors: 1, withReports: 1 },
    rows: [{
      projectId: 'demo',
      projectName: '演示项目',
      competitors: [
        { name: '样例竞品甲', url: 'https://example.com/a', focus: '列表密度：一屏能扫多少条' },
        { name: '样例竞品乙', url: 'https://example.com/b', focus: '' },
      ],
      reports: ['2026-11-17-样例甲.md'],
      taskFile: true,
    }],
  },
  // 同步阶段流（2026-10-25 卡 004）：订阅者列表 + 一个"按住不放的 push"。
  // 真通道是主进程跑 git 时一条条推阶段过来；夹具里必须能**手动喂阶段、手动结束**，
  // 否则“阶段文字”“秒数在动”“结束态停留 3 秒”这三件事在测试里根本无从验起。
  syncSubs: [],
  // BYOK 多通道（2026-11-02）：只有主通道（备用要断言"加完真的出现在列表里"）
  llmChannels: [
    { id: 'main', label: '主通道', baseUrl: 'https://api.deepseek.com', model: 'deepseek-chat', enabled: true, hasApiKey: true, keyHint: 'sk-****wxyz', primary: true },
  ],
  // AI 生成图（2026-11-02）：默认走"过审"分支；setArchScanOnly(true) 换降级分支
  archScanOnly: false,
  // 2026-11-30：让 archGet 回一张 0 连线的图 —— 验「硬门未过时通过按钮不可点」
  archBad: false,
  archGraph: null,
  // 账户口径（2026-10-25 卡 005）：默认"有官方余额接口"，可用 __fcTest.setBalanceUnsupported(true)
  // 切到"这个端点没有余额接口"的真实常见态 —— 那条降级路径必须被验过。
  balanceUnsupported: false,
  // 模型单价夹具（2026-10-25 卡 005）：一行真数据，够验"读得到 + 改得动"
  prices: [{ model: 'deepseek-chat', in: '2.00000000', out: '8.00000000' }],
  // 读取情况：“哪些待办其实没人碰过”（卡 20261025-006 第三件）
  // ⚠ 桩**不许写成空数组**（`rows: []` 会让"没人碰过 0"永远成立，那一整片断言等于没测）。
  // ⚠ 也**不许把 id 写死**：任务夹具在整个断言流程里会被前面若干节换成别的卡
  //   （2026-10-27 实测：写死 task-demo-001 → 到这一节时任务夹具只剩 2 张别的卡，
  //   于是"筛完只剩那几张"永远红，且看起来像筛选坏了）。
  //   所以默认**从当前任务夹具现算**；`setNeverRead()` 用于造特定形态（冻结一份）。
  neverRead: null,
  syncHold: false,
  syncResolve: null,
  // 顶栏“无法解析”红灯的夹具：两个坏文件（含一个带 ": " 的真坑）
  parseErrors: ['task-20261001-001.md', 'task-20261002-002.md'],
  // 想法（2026-12-23 重做）：覆盖 刚记下 / 丢弃 / 已签收 / 有稿待签收
  ideas: [
    { id: 'idea-a', text: '给启动台加个搜索框', status: '刚记下', note: '', project: '', shapeId: '', createdAt: '2026-10-21T10:00:00.000Z', updatedAt: '2026-10-21T10:00:00.000Z', signedAt: '', discardedAt: '', planError: '' },
    { id: 'idea-b', text: '端口面板要不要合并进服务页', status: '丢弃', note: '', project: '', shapeId: '', createdAt: '2026-10-19T10:00:00.000Z', updatedAt: '2026-10-20T10:00:00.000Z', signedAt: '', discardedAt: '2026-10-20T10:00:00.000Z', planError: '' },
    { id: 'idea-c', text: '做个一键导出周报', status: '已签收', note: '', project: '', shapeId: '', createdAt: '2026-10-18T10:00:00.000Z', updatedAt: '2026-10-18T12:00:00.000Z', signedAt: '2026-10-18T12:00:00.000Z', discardedAt: '', planError: '' },
    { id: 'idea-d', text: '给启动台加个搜索框（已出稿）', status: '有稿待签收', note: '', project: 'demo', shapeId: 'sh-demo-idea', createdAt: '2026-12-22T10:00:00.000Z', updatedAt: '2026-12-23T02:00:00.000Z', signedAt: '', discardedAt: '', planError: '' },
  ],
  // 规划管理（2026-10-16 第 1 项）：预置 1 条带 2 决策点的规划（1 已定 1 待定），
  // “🗂 规划”弹窗列表/详情/留痕三态都有东西可断言。
  plans: [
    {
      id: 'plan-e2e-001',
      fm: { id: 'plan-e2e-001', title: '0.3.7 发版计划', project: 'demo', status: '草稿', plan_status: 'draft' },
      plan: {
        objective: '把启动台三件事收口',
        status: 'draft',
        milestones: [{ name: '设计稿定稿', deadline: '2026-10-20' }],
        decisions: [
          { id: 'dp_001', question: '端口模型走哪版？', options: ['端口=配置项', '端口=观测结果'], status: 'decided', chosen: '端口=观测结果', decidedAt: '2026-10-16T10:00:00.000Z' },
          { id: 'dp_002', question: '发版窗口？', options: ['周五', '下周一'], status: 'pending', chosen: '', decidedAt: '' },
        ],
        risks: [],
      },
    },
  ],
  // 方针卡（2026-09-25 第 7 条三态 + 029 结构地图）：demo 已填但**没有**结构地图、
  // demo2 连文件都没有 —— 刻意留成"两个缺口各一种"，缺口条才有东西可显示。
  policies: {
    demo: { mission: '使命内容', goal: '', scenario: '', boundary: '', structureMap: '' },
  },
  // 归档日志独立分区（2026-09-25 第 16 条）：三条不同状态，其中一条已归档
  logs: [
    { id: 'log-demo-1', title: '进行中的日志', content: '内容A', status: 'active', project: 'demo', created: '2026-09-24T00:00:00.000Z' },
    { id: 'log-demo-2', title: '已完成的日志', content: '内容B', status: 'completed', project: 'demo', created: '2026-09-23T00:00:00.000Z' },
    { id: 'log-demo-3', title: '归档的日志', content: '内容C', status: 'archived', project: 'demo', created: '2026-09-22T00:00:00.000Z' },
  ],
  calls: [],
  // 死通道接回夹具（2026-10-11 卡 20261006-002）：跨项目建议 / 阶段里程碑 / 活动日志 ——
  // 各给一条，让那几条 UI strip 有东西可渲染（空数组 = strip 不渲染，断言就验不到）。
  crossSuggest: ['优先处理卡住项目：演示项目'],
  milestones: [{ project: 'demo', project_name: '演示项目', phase: 'P0', milestone: '核心阶段完成', status: 'completed', tasks_done: 3, tasks_total: 3 }],
  activity: [{ ts: '2026-10-11T01:00:00.000Z', tid: 'task-demo-001', action: 'done', detail: '模拟完工' }],
  // 通知中心点击跳转测试用（2026-10-01 用户第 1 条）
  notifications: [],
  // P0-4/P0-5 夹具
  ncStatus: { running: true, lastScanAt: new Date().toISOString() },
  ncMuted: [],
  ncMutedCount: 0,
  // 已完成任务自动归档（2026-10-03 卡 012）：默认 0 条超期 → 提示条不渲染；
  // 断言要测提示条时先 __fcTest.setOverdue(n) 再重进看板页。
  overdueCount: 0,
  overdueItems: [
    { id: 'task-overdue-1', title: '早该收起来的活', updated: '2026-09-01T00:00:00.000Z' },
  ],
  // UI 偏好真身（userData/prefs.json）。空对象 = 首次运行，界面走默认值 ——
  // 多视图的"旧视图永远是默认"这条断言就是靠它成立。
  // 2026-11-20：花钱确认。默认关，避免所有既有 e2e 都被弹窗挡住；
  // `e2e-dispatch-click-only` 用 FC_E2E_COST_CONFIRM=1 启动，专门验"先弹窗再派单"。
  // ⚠ `process` 只在 Electron preload 里有；headless 浏览器里没有，必须 typeof 守卫。
  prefs: {
    costConfirm: typeof process !== 'undefined' && !!process.env && process.env.FC_E2E_COST_CONFIRM === '1',
    // 记忆待审批通知：默认关，避免既有 e2e 被系统通知/角标带偏；专测里再打开
    memoryNotify: false,
  },
  // 项目梯度榜（2026-10-25）：分档 + 每档项目 id，落 task-data/project-tiers.json。
  // ⚠ 假 preload 必须与真 preload 同步（少一条 API，视图 onMounted 直接抛，
  //   断言只会看到一片“读取失败”）—— 这条今天已经踩第二次了。
  projectTiers: [
    { id: 'core', label: '核心', items: ['demo'] },
    { id: 'next', label: '次优先', items: ['demo2'] },
    { id: 'queue', label: '排队', items: [] },
    { id: 'hold', label: '搁置', items: [] },
  ],
  // 技能直接导入（2026-09-26 卡 005）：一条已导入的外部技能
  imported: [
    {
      name: 'external-demo', description: '外部丢进来的示例技能', version: '0.3.1',
      dir: 'C:/mock/hermes/skills/external-demo', files: 3, bytes: 4096,
      importedAt: '2026-09-26T10:00:00.000Z', source: 'D:/packages/external-demo.zip',
    },
  ],
  // 服务 / 端口（2026-09-26 卡 006 → 2026-10-15 改模型）
  // ⚠ 新口径：**端口是观测结果，不是配置项**。所以：
  //   · `services`（已登记行）里**只有手填**（用户认领的）；启动台应用不再往这里塞端口；
  //   · 启动台应用走 `servicesApps`（按应用列，端口来自观测）；
  //   · 旧字段 `cmd` 在手填行上恒为空串（手填没有启动命令）。
  services: [
    { id: 'manual:8753', name: '方寸看板', port: 8753, note: 'Python 版 tegula', project: '', source: 'manual', cmd: '', listening: true, pid: 1234, processName: 'python', duplicated: false },
    { id: 'manual:9100', name: '没人认领的服务', port: 9100, note: '', project: '', source: 'manual', cmd: '', listening: false, pid: null, processName: '', duplicated: false },
  ],
  // 启动台应用行（端口=观测结果）。两条对照：
  //   lp-observe：观测到过端口（:9100 现在在监听）→ 卡片/服务页要显示出来
  //   lp-empty  ：还没观测到任何端口 → 不许写“无”/“—”这类噪音，整行不渲染
  //   还有一条带**旧字段 port**（已停用）→ 要给出"该字段已停用"的提示，而不是拿它去启动
  servicesApps: [
    { id: 'lp-ronghua', name: '绒花墨坊', cmd: 'E:/Software/RongHuaMoFang/绒花墨坊.exe', path: 'E:/Software/RongHuaMoFang/绒花墨坊.exe', description: '控制台', observedPorts: [9100], listeningPorts: [9100], observedAt: '2026-10-15T10:00:00.000Z', legacyPortNote: '旧配置项 port=8090 已停用（方寸现在自动观测端口）—— 可以删掉，留着也不影响。' },
    { id: 'lp-fresh', name: '刚加的应用', cmd: 'E:/mock/serve.bat', path: 'E:/mock/serve.bat', description: '', observedPorts: [], listeningPorts: [], observedAt: '', legacyPortNote: '' },
  ],
  // 启动台登记（2026-10-15：点卡片=启动；端口不再由用户填）
  launchpad: [
    { id: 'lp-ronghua', name: '绒花墨坊', path: 'E:/Software/RongHuaMoFang/绒花墨坊.exe', cmd: 'E:/Software/RongHuaMoFang/绒花墨坊.exe', description: '控制台', observedPorts: [9100] },
    { id: 'lp-fresh', name: '刚加的应用', path: 'E:/mock/serve.bat', cmd: 'E:/mock/serve.bat', description: '' },
  ],
  servicesUnreg: [{ port: 8090, pid: 5016, processName: 'node' }],
  // 导入行为脚本：pickPath 是"用户选中的包路径"；importExists 打开后第一次导入返回重名
  pickPath: 'C:/fake/incoming-skill.zip',
  importExists: false,
  importName: 'incoming-skill',
  // 回收站（2026-09-26 卡 034）：一条普通 + 一条同名副本（.2.md），验证"按文件名操作"
  trash: [
    { name: 'task-demo-901.md', id: 'task-demo-901', title: '被删掉的演示任务', status: '待办', project: 'demo', bytes: 512, mtime: '2026-09-26T09:00:00.000Z' },
    { name: 'task-demo-902.2.md', id: 'task-demo-902', title: '同名副本（历史遗留）', status: '完成', project: 'demo', bytes: 640, mtime: '2026-09-25T08:00:00.000Z' },
  ],
  tasks: [
    // ⚠ 这两张（同为“待办”列）的 created / updated 是**故意错开的**（2026-09-29）：
    //   默认序 001→002；按 updated 倒序要变成 002→001；按 created 倒序要回到 001→002。
    //   这样"排序下拉"才可被真断言 —— 三者两两不同，任何一支写错都会当场红。
    {
      id: 'task-demo-001', title: '演示任务', status: '待办', priority: '高',
      // 2026-11-11 补 `澄清`：派工单出厂闸（2026-11-09 S3=B）要求卡上带澄清卷，
      // 夹具没有它 → 「复制为派工单」被闸拒，那一串断言从 11-09 起一直是红的（只是没人跑）。
      clarify: '司天-宪法层', project: 'demo', tags: [], body: '正文', deadline: FIX_DEADLINE,
      created: '2026-09-20T00:00:00.000Z', updated: '2026-09-01T00:00:00.000Z',
      fm: { id: 'task-demo-001', title: '演示任务', status: '待办', priority: '高', project: 'demo', clarify: '司天-宪法层', waiting_on: '无' },
      path: 'C:/mock/task-data/task-demo-001.md',
    },
    // 分组视图用：一个查不到名字的项目 id（标签必须回退成 id，不能空白）+ 一个完全没项目的
    {
      id: 'task-demo-002', title: '幽灵项目任务', status: '待办', priority: '中',
      project: 'ghost-proj', tags: [], body: '',
      created: '2026-09-05T00:00:00.000Z', updated: '2026-09-10T00:00:00.000Z',
      fm: { id: 'task-demo-002', title: '幽灵项目任务', status: '待办', priority: '中', project: 'ghost-proj', waiting_on: '项目:演示项目' },
      path: 'C:/mock/task-data/task-demo-002.md',
    },
    {
      id: 'task-demo-003', title: '未归属任务', status: '进行中', priority: '低',
      clarify: '司天-宪法层', tags: [], body: '',
      created: '2026-09-01T00:00:00.000Z', updated: '2026-09-01T00:00:00.000Z',
      fm: { id: 'task-demo-003', title: '未归属任务', status: '进行中', priority: '低', clarify: '司天-宪法层' },
      path: 'C:/mock/task-data/task-demo-003.md',
    },
    // 2026-09-28：真实 frontmatter 里“项目”是**数组**（`项目: [fangcun-base]`）——
    // 卡上要显示的所属项目必须过 normProject，否则永远匹配不到名字（用户报“看不见所属项目”）。
    {
      id: 'task-demo-004', title: '数组项目的任务', status: '待验收', priority: '中',
      project: ['demo2'], tags: [], body: '',
      created: '2026-09-02T00:00:00.000Z', updated: '2026-09-02T11:22:33.000Z',
      fm: { id: 'task-demo-004', title: '数组项目的任务', status: '待验收', project: ['demo2'] },
      path: 'C:/mock/task-data/task-demo-004.md',
    },
    // 2026-09-29：日历“改法 A”（格子最多 2 条 + “+N 条”）要**同一天有多条**才验得了。
    // 这三条全压在 FIX_DEADLINE（= 今天，与 001 同一天）；created/updated 一律取很早的日期 ——
    // 免得不小心把"排序下拉"那组断言的头名（002 / 001）挤掉。
    // ⚠ 状态**刻意各不相同**（进行中/进行中/待验收）：demo 项目的状态分布条才有 3 段可验；
    //   而且它们一律不带"待办"状态 —— 否则会挤进“待办”列，把排序断言的期望序打乱。
    {
      id: 'task-demo-011', title: '日历密度样例一', status: '进行中', priority: '中',
      project: 'demo', tags: [], body: '', deadline: FIX_DEADLINE,
      created: '2026-08-01T00:00:00.000Z', updated: '2026-08-01T00:00:00.000Z',
      fm: { id: 'task-demo-011', title: '日历密度样例一', status: '进行中', priority: '中', project: 'demo', waiting_on: 'task-demo-001' },
      path: 'C:/mock/task-data/task-demo-011.md',
    },
    {
      id: 'task-demo-012', title: '日历密度样例二', status: '进行中', priority: '低',
      project: 'demo', tags: [], body: '', deadline: FIX_DEADLINE,
      created: '2026-08-01T00:00:00.000Z', updated: '2026-08-01T00:00:00.000Z',
      fm: { id: 'task-demo-012', title: '日历密度样例二', status: '进行中', priority: '低', project: 'demo' },
      path: 'C:/mock/task-data/task-demo-012.md',
    },
    {
      id: 'task-demo-013', title: '日历密度样例三', status: '待验收', priority: '中',
      project: 'demo', tags: [], body: '', deadline: FIX_DEADLINE,
      created: '2026-08-01T00:00:00.000Z', updated: '2026-08-01T00:00:00.000Z',
      fm: { id: 'task-demo-013', title: '日历密度样例三', status: '待验收', priority: '中', project: 'demo' },
      path: 'C:/mock/task-data/task-demo-013.md',
    },
  ],
  // demo 登记了工作目录、demo2 没有 —— 概览卡那条"未登记工作目录"的回退才有东西可验
  // 2026-10-22 · 06 单：demo 补 状态 / 路线图 两字段，三行并列与就地编辑才有东西可验
  projects: [
    { id: 'demo', name: '演示项目', repo: 'E:/CODE/mock/demo',
      状态: '活跃开发中（演示夹具）', 路线图: '跑通第一单',
      说明: '演示用项目——说明条转正断言靠这条（批次第 2 项）' },
    { id: 'demo2', name: '第二个项目' },
  ],
  // 筹划（2026-12-22）：与主进程 task-data/筹划/<id>.json 同一形状。
  shapes: [SHAPE_DEMO_PROJECT, SHAPE_DEMO_TALKING],
  // 规划答卷（2026-12-28）：一份待签收的答卷 + 一份在等回答的；含诊断证据、选项、标准、步骤与配方建议。
  planAnswers: [
    {
      version: 1, id: 'pa-demo-1', project: 'demo', question: '城市地图观感怎么改', status: 'answered',
      createdAt: '2026-12-28T02:00:00.000Z', updatedAt: '2026-12-28T02:10:00.000Z',
      dispatchedAt: '2026-12-28T02:00:10.000Z', answeredAt: '2026-12-28T02:10:00.000Z',
      signedAt: '', rejectedAt: '', rejectReason: '', sessionId: 'pa-sess-1', error: '',
      diagnosis: [{
        issue: '左上角区块颜色和街道底色撞在一起，地图看着糊成一片',
        evidence: [
          { label: '画面', path: 'shots/city.png', lines: '', quote: '', note: '主视图左上 1/4' },
          { label: '代码', path: 'src/app.ts', lines: '10-20', quote: 'fillStyle = palette.block', note: '' },
        ],
      }],
      options: [
        { key: 'A', title: '统一地块色阶，压暗街道底色', summary: '地块只留三档明度，街道统一深灰', cost: '改调色板常量', risk: '可能影响夜景', recommended: true, sketchText: '地块 [浅][中][深] / 街道 [深灰]', image: '' },
        { key: 'B', title: '只提高地块饱和度', summary: '不改街道', cost: '一行常量', risk: '仍可能糊', recommended: false, sketchText: '', image: '' },
      ],
      chosenOption: 'A',
      standards: [{ text: '地块明度只留三档，街道底色比最暗地块再深一档', fromOption: 'A', source: '' }],
      steps: [
        { title: '统一地块色阶常量', detail: '在 palette 中把地块明度归为三档', criteria: 'str: 地块明度只有三档' },
        { title: '压暗街道底色', detail: 'street 底色比最暗地块深一档', criteria: 'file: src/palette.ts' },
      ],
      notes: '截图来自本轮真画面',
      recipeProposal: { runCommand: 'npm run dev', previewUrl: 'http://localhost:5173/', screenshotCommand: 'python scripts/shot.py', screenshotScript: 'scripts/shot.py', viewport: '1440x900', notes: '启动后等 3 秒' },
      recipeAdopted: false, convertedTaskIds: [],
      // 2026-12-29：项目约法更新建议（点采纳才落约法台账）
      lawSuggestions: [
        { id: 'ls-1', doc: 'spec', quote: 'Spec: S-02 主产品形态是 Electron 桌面端', suggestion: '新增 S-05：规划页“项目约法”三份文件只读并排看，更新建议点采纳才落台账', source: '答卷标准 A', status: 'pending', time: '' },
        { id: 'ls-2', doc: 'policy', quote: '方针边界：不乱改乱删用户的数据', suggestion: '补一句：约法更新建议只记进方寸台账，不自动写文档', source: '答卷诊断 1', status: 'pending', time: '' },
      ],
    },
    {
      version: 1, id: 'pa-demo-2', project: 'demo', question: '下一步先改哪里', status: 'asking',
      createdAt: '2026-12-28T01:00:00.000Z', updatedAt: '2026-12-28T01:00:00.000Z',
      dispatchedAt: '2026-12-28T01:00:10.000Z', answeredAt: '',
      signedAt: '', rejectedAt: '', rejectReason: '', sessionId: 'pa-sess-2', error: '',
      diagnosis: [], options: [], chosenOption: '', standards: [], steps: [], notes: '',
      recipeProposal: null, recipeAdopted: false, convertedTaskIds: [],
    },
    {
      version: 1, id: 'pa-demo-3', project: 'demo', question: '路线图要不要重做', status: 'answered',
      createdAt: '2026-12-28T00:30:00.000Z', updatedAt: '2026-12-28T00:40:00.000Z',
      dispatchedAt: '2026-12-28T00:30:10.000Z', answeredAt: '2026-12-28T00:40:00.000Z',
      signedAt: '', rejectedAt: '', rejectReason: '', sessionId: 'pa-sess-3', error: '',
      diagnosis: [{ issue: '路线图方向不对', evidence: [{ label: '', path: '', lines: '', quote: '没有先做地图', note: '' }] }],
      options: [{ key: 'A', title: '先做地图', summary: '', cost: '', risk: '', recommended: true, sketchText: '', image: '' }],
      chosenOption: 'A',
      standards: [{ text: '先做地图', fromOption: 'A', source: '' }],
      steps: [{ title: '先做地图', detail: '', criteria: '' }],
      notes: '', recipeProposal: null, recipeAdopted: false, convertedTaskIds: [],
    },
  ],
  planRecipes: {
    demo: {
      version: 1, project: 'demo',
      recipe: { runCommand: 'npm run dev', previewUrl: 'http://localhost:5173/', screenshotCommand: 'python scripts/shot.py', screenshotScript: 'scripts/shot.py', viewport: '1440x900', notes: '等 3 秒再截' },
      updatedAt: '2026-12-28T01:00:00.000Z',
    },
  },
  planStandards: {
    demo: {
      version: 1, project: 'demo',
      standards: [{ id: 'std-demo-1', text: '地图区块颜色要统一，不能和街道底色撞', active: true, fromAnswer: 'pa-demo-old', fromOption: 'A', source: '', createdAt: '2026-12-28T01:00:00.000Z', updatedAt: '2026-12-28T01:00:00.000Z' }],
      updatedAt: '2026-12-28T01:00:00.000Z',
    },
  },
  // 2026-12-25（筹划 sh-20261223-20lqur）：阻塞重做夹具 —— 旗与卡级阻塞共用一份，
  // “不是”会真的把它们从这份夹具里撤掉，界面重读就能验到。
  blockerFlags: [
    { id: 'flag-1', subject: 'task-demo-002', kind: 'waiting', note: '等接口', target: 'demo', since: '2026-11-25T00:00:00.000Z', by: 'human', source: '人工挂旗', closed: '' },
    { id: 'flag-ai-1', subject: 'task-demo-005', kind: 'waiting', note: '新建卡时答的在等谁：人:暮雨', target: '人:暮雨', since: '2026-12-08T00:00:00.000Z', by: 'ai', source: '新建卡时答的在等谁：人:暮雨', closed: '' },
    // 2026-12-29：“等规划”阻塞（项目级）—— 阻塞页显示“开规划”，带着这句去规划页
    { id: 'flag-plan-1', subject: 'demo', kind: 'waiting', note: '缺规划：不知道下一步怎么改', target: '规划:demo', since: '2026-12-29T00:00:00.000Z', by: 'human', source: '项目页记等规划', closed: '' },
  ],
  cardBlockers: [
    {
      cardId: 'task-demo-011', cardTitle: '日历密度样例一', cardStatus: '进行中', project: 'demo',
      blockerId: 'task-demo-001', blockerTitle: '演示任务', blockerStatus: '待办',
      source: '新建卡时答的在等谁：task-demo-001',
    },
  ],
  shapeFailNext: false,
  usageBucketsError: '',
  // 项目问答（2026-12-23）：一条带证据的已答（标“新”）+ 一条在查
  qa: [
    {
      version: 1, id: 'qa-demo-1', project: 'demo', question: '现在改到哪了？还差什么？',
      status: '有答案', answer: '现在改到：登录与看板已完成，剩导出与夜间模式。\n依据见 src/app.ts 第 10-20 行。',
      evidence: [
        { kind: '文件', label: '看板入口', path: 'src/app.ts', lines: '10-20', quote: 'export function dashboard() { ... }' },
      ],
      error: '', isNew: true, closed: false,
      createdAt: '2026-12-23T01:00:00.000Z', updatedAt: '2026-12-23T01:05:00.000Z',
      dispatchedAt: '2026-12-23T01:00:10.000Z', answeredAt: '2026-12-23T01:05:00.000Z',
      seenAt: '', sessionId: 'qa-sess-1',
    },
    {
      version: 1, id: 'qa-demo-2', project: 'demo', question: '测试跑得过吗？',
      status: '在查', answer: '', evidence: [], error: '', isNew: false, closed: false,
      createdAt: '2026-12-23T01:10:00.000Z', updatedAt: '2026-12-23T01:10:00.000Z',
      dispatchedAt: '2026-12-23T01:10:05.000Z', answeredAt: '', seenAt: '', sessionId: '',
    },
  ],
  // 架构图生成是否"挂住"（2026-11-05）：验生成中横幅用
  archHold: false,
  // 技能自动同步的留痕（2026-11-05）：默认"刚跑过、与当前版本一致"。
  // 断言要换形态就 `__fcTest.setSkillSync({ stale: true, ... })`。
  // ⚠ 版本**不写死**：由 e2e-renderer-web 从 desktop/package.json 注入 window.__FC_VER
  //   （写死 0.6.3 的话，一升版本这条就变成"在验一个不存在的版本"，绿得毫无意义）。
  skillSync: {
    ok: true,
    currentVersion: window.__FC_VER || '0.0.0',
    stale: false,
    staleReason: '',
    skills: ['fangcun-bridge', 'skill-management-policy'],
    status: {
      at: '2026-11-05T01:20:00.000Z',
      appVersion: window.__FC_VER || '0.0.0',
      trigger: 'boot',
      ok: true,
      skills: ['fangcun-bridge', 'skill-management-policy'],
      targets: [
        { id: 'hermes', name: 'Hermes', present: true, needsInstall: false, installed: [], skipped: ['fangcun-bridge', 'skill-management-policy'], errors: [], checks: [
          { id: 'fangcun-bridge', srcHash: 'a'.repeat(32), destHash: 'a'.repeat(32), match: true, destAt: '2026-11-05T01:20:00.000Z' },
          { id: 'skill-management-policy', srcHash: 'b'.repeat(32), destHash: 'b'.repeat(32), match: true, destAt: '2026-11-05T01:20:00.000Z' },
        ], verified: true },
        { id: 'dsh', name: 'DSH', present: true, needsInstall: false, installed: [], skipped: ['fangcun-bridge'], errors: [], checks: [
          { id: 'fangcun-bridge', srcHash: 'a'.repeat(32), destHash: 'a'.repeat(32), match: true, destAt: '2026-11-05T01:20:00.000Z' },
        ], verified: true },
      ],
    },
  },
  // 归档区：故意放一条与活跃任务**同 id** 的副本（历史遗留/手工拷贝真会出现），
  // “含归档”勾选后板子必须去重，不能把同一张卡显示两遍。
  archived: [
    {
      id: 'task-demo-001', title: '演示任务（归档副本）', status: '完成', priority: '高',
      clarify: '司天-宪法层', project: 'demo', tags: [], body: '',
      created: '2026-08-01T00:00:00.000Z', updated: '2026-08-01T00:00:00.000Z',
      fm: { id: 'task-demo-001', title: '演示任务（归档副本）', status: '完成', clarify: '司天-宪法层' },
      path: 'C:/mock/task-data/archive/task-demo-001.md',
    },
    {
      id: 'task-demo-090', title: '真归档任务', status: '完成', priority: '低',
      project: 'demo', tags: [], body: '',
      created: '2026-08-01T00:00:00.000Z', updated: '2026-08-01T00:00:00.000Z',
      fm: { id: 'task-demo-090', title: '真归档任务', status: '完成' },
      path: 'C:/mock/task-data/archive/task-demo-090.md',
    },
    // 2026-10-17 暮雨第 2 条（快选要**叠加**，不能冲掉上一组）：叠加必须有两种状态才验得动，
    // 归档区补一条“驳回”—— 刻意不用待办/进行中：那两个是未完成态，会把
    // “只看未完成勾选后一张不剩（archAfter===0）”的断言搞红。驳回和完成一样是终态
    // （boardCards.DONE = 完成+驳回），快选叠加能测，终态过滤语义不破。
    {
      id: 'task-demo-092', title: '被驳回的归档任务', status: '驳回', priority: '中',
      project: 'demo', tags: [], body: '',
      created: '2026-08-02T00:00:00.000Z', updated: '2026-08-02T00:00:00.000Z',
      fm: { id: 'task-demo-092', title: '被驳回的归档任务', status: '驳回' },
      path: 'C:/mock/task-data/archive/task-demo-092.md',
    },
  ],
}

// 2026-12-13：截图专用 —— 顶部“N 个文件无法解析”红灯是断言夹具故意造的，
// 拍进 README 会像产品坏了。只在 __FC_SHOT 时清掉；断言流程照旧保留。
if (typeof window !== 'undefined' && window.__FC_SHOT) store.parseErrors = []

// 2026-12-13：截图对外公开 —— 真实项目名/决策不进 README。
// 只在 __FC_SHOT 时换成演示数据；断言流程（含“司天”筛选）照旧用原夹具。
if (typeof window !== 'undefined' && window.__FC_SHOT) {
  store.memory = [
    {
      id: 'demo-inc-1', type: '事故', scope: '', project: 'demo',
      time: '2026-12-01T10:00:00+08:00', status: '有效', impact: '高',
      claim: '改完界面必须出真截图并自己看过：DOM 全绿不等于好看。',
      title: '界面改完要出图', summary: '截图 + read_image 才算验收。',
      confidence: 0.9, importance: 5, pinned: true, legacy: false,
      evidence: '只读 DOM / CSS 就断言“好看了”，那是猜。',
      file: 'memory/demo/a.md', tags: ['界面'],
    },
    {
      id: 'demo-lesson-1', type: '纪律', scope: '跨项目', project: '跨项目',
      time: '2026-12-02T10:00:00+08:00', status: '有效', impact: '高',
      claim: '断言只增不减；新增断言必须做反例，注入坏值确认变红再还原。',
      title: '断言与反例', summary: '不做反例的断言，不知道会不会红。',
      confidence: 0.9, importance: 5, pinned: true, legacy: false,
      evidence: '跑过不等于绿；绿要看到 n / 0。',
      file: 'memory/demo/b.md', tags: ['纪律'],
    },
    {
      id: 'demo-lesson-2', type: '教训', scope: '', project: 'demo',
      time: '2026-12-03T10:00:00+08:00', status: '待审批', impact: '中',
      claim: '任务数据与代码分家：task-data 不进 git，代码里不要写真实项目名。',
      title: '数据与代码分家', summary: '公开仓库只放代码与演示数据。',
      confidence: 0.8, importance: 4, pinned: false, legacy: false,
      evidence: 'docs/ 含真实项目名与本机路径，所以不入库。',
      source: '演示夹具', why: '不记会把真实项目名与本机路径带进公开仓库。',
      file: 'memory/demo/c.md', tags: ['数据'],
    },
  ]
}

function rec(name, args) {
  store.calls.push({ name, args: JSON.parse(JSON.stringify(args || [])) })
}

/** 2026-12-25（筹划 sh-20261223-20lqur）：卡面角标 / 卡详情 / 阻塞页共用的夹具视图。 */
function mockBlockerCards() {
  const flags = (store.blockerFlags || []).filter((f) => !f.closed)
  const projectNames = { demo: '演示项目', demo2: '第二个项目' }
  const allTasks = (store.tasks || []).concat(store.archived || [])
  const out = {}
  const ensure = (id, title, status, project) => {
    if (!out[id]) {
      out[id] = {
        cardId: id, cardTitle: title || id, cardStatus: status || '', project: project || '',
        waitingOn: '', explicit: 'unfilled', entries: [],
      }
    }
    return out[id]
  }
  for (const t of allTasks) {
    const id = String(t.id || '')
    if (!id) continue
    const fm = t.fm || {}
    const c = ensure(id, t.title || fm.title || id, t.status || fm.status || '', t.project || fm.project || '')
    const waitingOn = String(fm.waiting_on || t.waiting_on || '').trim()
    if (waitingOn) c.waitingOn = waitingOn
    const blockers = Array.isArray(fm.blockers) ? fm.blockers : (Array.isArray(t.blockers) ? t.blockers : [])
    for (const bid of blockers) {
      const b = allTasks.find((x) => String(x.id || '') === String(bid))
      const st = String((b && (b.status || (b.fm && b.fm.status))) || '')
      if (!b || ['完成', '驳回', '已取消'].includes(st)) continue
      c.entries.push({
        key: `task:${id}:${bid}`, kind: 'task', blockerId: String(bid),
        target: String((b && (b.title || (b.fm && b.fm.title))) || bid),
        targetKind: '任务', status: st,
        source: `新建卡时答的在等谁：${waitingOn}`,
      })
    }
  }
  for (const f of flags) {
    const id = String(f.subject || '')
    if (!id) continue
    const c = ensure(id, id, '', '')
    let target = String(f.target || '')
    let targetKind = '外部'
    const m = /^(项目|外部|人)\s*[:：]\s*(.*)$/.exec(target)
    if (m) { targetKind = m[1]; target = m[2] }
    else if (projectNames[target]) { targetKind = '项目'; target = projectNames[target] }
    c.entries.push({
      key: `flag:${id}:${f.id}`, kind: 'flag', flagId: f.id, target, targetRaw: String(f.target || ''),
      targetKind, source: String(f.source || f.note || ''), by: String(f.by || ''),
    })
  }
  for (const r of (store.cardBlockers || [])) {
    const id = String(r.cardId || '')
    if (!id) continue
    const c = ensure(id, r.cardTitle || id, r.cardStatus || '', r.project || '')
    const key = `task:${id}:${r.blockerId}`
    if (!c.entries.some((e) => e.key === key)) {
      c.entries.push({
        key, kind: 'task', blockerId: String(r.blockerId || ''),
        target: String(r.blockerTitle || r.blockerId || ''), targetKind: '任务',
        status: String(r.blockerStatus || ''), source: String(r.source || ''),
      })
    }
  }
  for (const c of Object.values(out)) {
    c.explicit = c.entries.length ? 'waiting' : (c.waitingOn === '无' ? 'none' : (c.waitingOn ? 'waiting' : 'unfilled'))
  }
  return out
}

/**
 * “哪些待办没人碰过”的假数据（卡 20261025-006 第三件）。
 *
 * 两件必须同时做到，否则这一片断言是假绿：
 *  ① **不能是空数组** —— `rows: []` 会让"没人碰过 0"永远成立，看起来全绿其实什么都没验；
 *  ② **不能写死 id** —— 任务夹具在断言流程里会被前面若干节换掉（2026-10-27 实测：
 *     写死 task-demo-001 后，到这一节时任务夹具只剩两张别的卡，"筛完只剩那几张"永远红，
 *     而且看起来像筛选坏了）。所以默认**从当前任务夹具现算**。
 * `__fcTest.setNeverRead(...)` 会冻结一份，用来造特定形态（如 windowEvents=0）。
 */
function computeNeverRead() {
  if (store.neverRead) return store.neverRead
  const CLOSED = ['完成', '驳回']
  const all = (store.tasks || []).map((t) => ({
    id: t.id,
    title: t.title || (t.fm && t.fm.title) || t.id,
    project: t.project || (t.fm && t.fm.project) || '',
    status: t.status || (t.fm && t.fm.status) || '',
    priority: t.priority || (t.fm && t.fm.priority) || '中',
    updated: t.updated || (t.fm && t.fm.updated) || '2026-09-20T00:00:00.000Z',
    reads: 0,
  }))
  let open = all.filter((t) => CLOSED.indexOf(t.status) < 0)
  // 兜底：当前夹具全是完成卡时，仍然给一条（不然"筛完 0 张"分不清是逻辑坏还是夹具没料）
  if (!open.length) open = all.slice(0, 1)
  const rows = open.slice(0, 2)
  return { ok: true, rows, count: rows.length, openTotal: Math.max(open.length, rows.length), windowEvents: 5, days: 30 }
}

let seq = 0
const nextId = (p) => `${p}-${Date.now()}-${(seq++).toString(36)}`

const ok = (extra) => Object.assign({ ok: true }, extra || {})

/** 规划控制面最小控制台夹具（2026-12-19）：规划页截图与交互断言用。 */
function planningControlMockInit() {
  if (!store.planningControl) {
    store.planningControl = {
      ok: true, exists: true, project: 'demo', file: 'task-data/规划会话/demo.json',
      sessionState: 'active', nextAction: 'ask_user', round: null, briefRevision: 2,
      canConfirm: false, openWants: 1, openGates: 0, pendingReceipt: false, blocking: 0,
      selectedQuestion: { rowId: 'w-1', question: '先把哪一块做成可验收切片？', text: '先把哪一块做成可验收切片？' },
      rowStates: [
        { id: 'w-1', state: 'waiting', reasons: ['用户想要的还没有回答'], isOpenWant: true },
        { id: 's-1', state: 'valid', reasons: [], isOpenWant: false },
      ],
      session: {
        schema: 1, project: 'demo', id: 'planning-demo', state: 'active',
        planningMode: 'full', planningFocus: '',
        brief: {
          revision: 2,
          rows: [
            { id: 'w-1', kind: 'want', text: '先把哪一块做成可验收切片？', question: '先把哪一块做成可验收切片？', evidence: [], dependsOn: [] },
            { id: 's-1', kind: 'slice', text: '规划控制台能显示下一步', evidence: ['file:desktop/src/renderer/views/PlanningHomeView.vue#L1'], dependsOn: ['w-1'] },
          ],
        },
        pack: { digest: 'sha256:fixture', path: 'task-data/现状包/demo.md' },
        round: null, rounds: [], gates: [], lastReceipt: null, lastDelivery: null,
        noProgressStreak: 0, blockedReason: '', commit: null,
        createdAt: '2026-12-19T00:00:00.000Z', updatedAt: '2026-12-19T00:00:00.000Z',
      },
    }
  }
  return store.planningControl
}

function planningControlMockState(project) {
  const pid = String(project || '')
  // 夹具只给 demo 摆规划会话（其余项目没有会话）；普通渲染断言不强制时全部按“未开始”。
  const screenshotMode = typeof window !== 'undefined' && window.__FC_SHOT === true
  const forced = String(store.planningControlMode || '')
  if (pid !== 'demo') {
    return { ok: true, exists: false, project: pid, file: 'task-data/规划会话/' + pid + '.json' }
  }
  if (forced === 'none') {
    return { ok: true, exists: false, project: pid, file: 'task-data/规划会话/' + pid + '.json' }
  }
  if (!forced && !screenshotMode) {
    return { ok: true, exists: false, project: pid, file: 'task-data/规划会话/' + pid + '.json' }
  }
  const s = JSON.parse(JSON.stringify(planningControlMockInit()))
  if (forced === 'plan_round') {
    s.nextAction = 'plan_round'
    s.selectedQuestion = null
    s.openWants = 0
    s.canConfirm = false
    s.sessionState = 'active'
    s.session.state = 'active'
    s.rowStates = (s.rowStates || []).map((r) => r.isOpenWant ? { ...r, state: 'valid', reasons: [], isOpenWant: false } : r)
  }
  return s
}

/** 已登记项目目录（夹具版）：与主进程 memoryProjectCatalog() 同形状（id + 显示名） */
const MEMORY_PROJECT_CATALOG = [
  { id: 'dsh-fangcun', name: '方寸-DSH插件' },
  { id: 'fangcun-base', name: '方寸' },
  // 2026-12-09：Hermes 沿用的 slug —— 真 registry 里 project-2 = 绒花墨坊、project-3 = 明鉴
  { id: 'project-2', name: '绒花墨坊' },
  { id: 'rosa-chuangzuo', name: 'ROSA 创作' },
  { id: 'sitian', name: '司天' },
]
/** 显示名 → 项目 id（与主进程 canonicalMemoryProject 同一口径的简化版） */
function memoryProjectId(v) {
  const s = String(v || '').trim()
  if (!s) return ''
  if (MEMORY_PROJECT_CATALOG.some((p) => p.id === s)) return s
  const byName = MEMORY_PROJECT_CATALOG.find((p) => p.name === s)
  return byName ? byName.id : s
}

/** 记忆概览（夹具版）：字段与 memory.ts#memoryOverview 对齐，byProject/projects/pendingLatest 都给真形状 */
function memOverview() {
  const rows = store.memory || []
  const byType = {}
  const byProject = {}
  const byProjectEffective = {}
  const byStatus = {}
  for (const r of rows) {
    byType[r.type || '(未标类型)'] = (byType[r.type || '(未标类型)'] || 0) + 1
    const p = String(r.project || '').trim() || '通用 / 全局'
    byProject[p] = (byProject[p] || 0) + 1
    if (r.status === '有效') byProjectEffective[p] = (byProjectEffective[p] || 0) + 1
    const st = String(r.status || '(未标状态)')
    byStatus[st] = (byStatus[st] || 0) + 1
  }
  const pending = rows.filter((r) => r.status === '待审批')
    .sort((a, b) => String(b.time || '').localeCompare(String(a.time || '')))
  return {
    total: rows.length,
    effective: rows.filter((r) => r.status === '有效').length,
    pending: rows.filter((r) => r.status === '待审批').length,
    revoked: rows.filter((r) => r.status === '已撤销').length,
    claims: rows.length, legacy: 0, evidence: 0,
    pinned: rows.filter((r) => r.pinned && r.status === '有效').length,
    coreChars: 0, coreBudget: 800,
    byType, byProject, byProjectEffective, byStatus,
    projects: Object.keys(byProject).filter((p) => p !== '通用 / 全局').sort(),
    pendingLatest: pending[0]
      ? { file: pending[0].file, claim: pending[0].claim, project: pending[0].project || '', time: pending[0].time || '' }
      : null,
    hint: rows.length ? '' : '记忆库还没有任何条目',
  }
}

/**
 * 结构化克隆校验 —— 复刻真机 contextBridge 的**第一跳**语义。
 *
 * 2026-10-05 踩的坑（用户原话“勾一下闪退一下”= 勾选写不进盘）：
 *   渲染层把 **Vue 响应式代理**（`ref([]).value`、v-for 元素）直接当 IPC 载荷传，
 *   真机在“页面世界 → 隔离世界”这一跳就抛 `An object could not be cloned` ——
 *   **报文根本进不到 preload，更进不到主进程**（所以主进程日志里一个字都没有）。
 *   假 preload 此前不做克隆校验 → 这个 bug 在渲染层 e2e 里测不出来（真机必崩、测试全绿）。
 * 现在按真机语义补上：参数克隆不过，就当它是真机里的那种失败（让测试红，而不是静默通过）。
 */
const cloneGuard = (name, args) => {
  for (const a of args) {
    try {
      structuredClone(a)
    } catch (e) {
      throw new Error(`[假 preload] ${name} 的参数不可结构化克隆（Vue 响应式代理？）——`
        + ` 真机 contextBridge 会抛 "An object could not be cloned"，报文进不到 preload/主进程。`
        + ` 修法：传参前过 toPlain()。原始错误：${e && e.message}`)
    }
  }
}

// 表单字段规格 —— 抽成常量，`taskFieldSpecs` 与 `taskFormValues` 共用一份。
// ⚠ 必须与主进程 `TASK_FIELD_SPECS` 逐条同步（少一条 = 条件显示 / 表单回填的断言永远验不到）。
const TASK_FIELD_SPECS = [
  { key: 'title', label: '标题', type: 'text', span: 'full' },
  { key: 'project', label: '项目', type: 'select', span: 'half', optionsFrom: 'projects' },
  // ⚠ 2026-10-17：这里原来只有 5 个状态（缺“待审批”和“待验收”），与主进程 `STATUSES`
  //   的 7 个**不同步** —— 于是"状态下拉里必须有待验收"这类断言在沙箱里永远找不到元素。
  //   假 preload 与真实现必须逐字一致（MEMORY 第五节），少一个都是自欺。
  { key: 'status', label: '状态', type: 'select', span: 'half', options: ['草稿', '待审批', '待办', '进行中', '待验收', '完成', '驳回'] },
  { key: 'priority', label: '优先级', type: 'select', span: 'half', options: ['高', '中', '低'] },
  { key: 'start', label: '开始', type: 'text', span: 'half' },
  { key: 'deadline', label: '截止', type: 'text', span: 'half' },
  { key: 'batch', label: '批次', type: 'text', span: 'half' },
  { key: 'tags', label: '标签', type: 'tags', span: 'full' },
  { key: 'blockers', label: '阻塞', type: 'list', span: 'full' },
  { key: 'memo', label: '附言', type: 'textarea', span: 'full' },
  // 2026-10-13（暮雨第 3 条）：架构图字段 + **条件显示**。
  {
    key: 'architecture', label: '架构图', type: 'textarea', span: 'full',
    visibleWhen: { hasValue: true, tag: '项目说明', titlePrefix: '项目说明' },
  },
  { key: 'body', label: '正文', type: 'textarea', span: 'full' },
]

/** 作战计划夹具（可变）：裁决后重读要能看到状态变化，界面才验得了“点完回执” */
const PLAN_DOCS = [{
  file: 'demo.md',
  title: '演示 · 作战计划',
  stages: [
    {
      id: 'P0', title: '格式与机检', status: '已冻结', what: '把结构定成文件格式',
      approach: ['存储 task-data/plans/<项目id>.md'],
      copyRows: [['抄哪块', '落到哪', '不抄什么', '怎么算抄到位'], ['---', '---', '---', '---'], ['SOW 五段', '五个二级标题', '合同语言', '五个节名都在']],
      criteria: ['cmd: echo ok', 'str: 五个二级标题都在', 'num: 照抄点行数 ≥ 1'],
      verdict: '通过 · 2026-10-29', rejectReason: '', missing: [],
    },
    {
      id: 'P1', title: '作战计划页签', status: '待裁决', what: '',
      approach: [], copyRows: [], criteria: [], verdict: '', rejectReason: '', missing: [],
    },
  ],
}, {
  // 第二个项目（2026-11-05 第 1 条）：项目筛选要能切，夹具里就得**真有两个项目**的计划卡 ——
  // 只有一个的话，"按项目筛"要么不渲染、要么永远只能筛出全部，等于没验。
  // ⚠ 这一份的 stage 状态是「完成」：它**不进**“待裁决 N 张”清单，
  //   于是上游那条 `pendingItems.length === 1` 不会因为新增夹具而红。
  file: 'demo2.md',
  title: '第二个项目 · 作战计划',
  stages: [
    {
      id: 'P0', title: '第二个项目的阶段卡', status: '完成', what: '只用来验项目筛选',
      approach: ['x'], copyRows: [['a', 'b'], ['---', '---'], ['1', '2']],
      criteria: ['str: x'], verdict: '通过 · 2026-11-01', rejectReason: '', missing: [],
    },
  ],
}]

const PLAN_MEMOS = [{
  id: 'memo-orient-1',
  title: '[规划·定向] 方寸 · 只规划记忆系统 · 2026-11-26',
  project: 'fangcun-base',
  taskStatus: '待审批',
  memoStatus: '待读',
  mode: '定向',
  focus: '只规划记忆系统',
  created: '2026-11-26T01:00:00.000Z',
  updated: '2026-11-26T01:00:00.000Z',
  body: '## 现状\n- 检索质量还要再看\n\n## 推荐\n先补合并与审批体验。',
}, {
  id: 'memo-orient-2',
  title: '[规划·定向] 方寸 · 只规划决策系统 · 2026-11-25',
  project: 'fangcun-base',
  taskStatus: '待审批',
  memoStatus: '已采纳',
  mode: '定向',
  focus: '只规划决策系统',
  created: '2026-11-25T01:00:00.000Z',
  updated: '2026-11-25T01:00:00.000Z',
  body: '## 推荐\n决策页先补审批入口。',
}]

/**
 * 项目记忆夹具（2026-12-11）：记忆页“项目记忆”子页签和项目页入口共用。
 * 真数据是 memory/projects/<id>.md；这里给三页，够拍“草稿（可通过）/ 有效 / 缺口”三态。
 */
const projectMemoryStore = {
  'fangcun-base': {
    project: 'fangcun-base', name: '方寸', status: '草稿', updated: '2026-12-11', review: '',
    text: '# 方寸 · 项目记忆\n\n## 项目档案\n\n- **一句话**：**本地优先的多 Agent 任务收口台。** 把任务、执行日志、项目方针对齐到同一个入口。\n- **当前版本**：0.9.23（`package.json`）\n- **仓库**：`E:/CODE/CangKu/fangcun`（只读）\n- **立项契约**：有（`立项契约.md`）\n- **对外发布**：仓库里没有发布说明（不是没发布，是没写/没找到）。\n- **状态**：看板/记账/日志/监控台都在转\n- **路线图**：AI 规划已跑通并用了很多单\n\n## 是什么\n\n- **使命**：精于项目规划管理的本地Agent任务调度工作台。\n- **当前目标**：日常使用无卡点，初步的项目规划能力。\n- **核心判词**：项目全周期规划管理调度平台。\n\n## 项目事实\n\n- 异常处理：主进程所有 IPC 经 guarded-ipc.ts 包装落盘；业务代码禁止 try-catch 吞错误。\n- 时间显示统一走 shared/time.ts；禁止本地 new Date 散写。\n\n## 现在到哪\n\n- 规划产物：未生成（`task-data/规划/fangcun-base.md` 还没有；不是“没有规划”）。\n- 最近一轮：**方寸后续修复**（2026-12-11）\n- 未结卡 96 张；最近更新：三条反馈收口 / 项目记忆产品事实。\n\n## 已交付 / 已验证产物\n\n- **最近完成 5 张（共 35 张）**：\n  - 规划页接真阶段 + 页内派单（2026-12-11）\n  - 项目记忆数据页 + 记忆页子页签（2026-12-11）\n\n## 不能碰\n\n- 不乱改乱删用户的数据；未经允许不提供风险项服务。\n\n## 下一步\n\n- 已批准卷的审计 / 锁定书 / 整卷作废真机点一遍。\n',
  },
  sitian: {
    project: 'sitian', name: '司天', status: '有效', updated: '2026-12-11', review: '2026-12-11',
    text: '# 司天 · 项目记忆\n\n## 项目档案\n\n- **一句话**：一个为世界构建者设计的**本地桌面应用**（Electron），用于可视化、编辑和迭代多层级的科幻 / 奇幻世界观地理设定。\n- **当前版本**：0.5.23（`package.json`）\n- **仓库**：`E:/CODE/CangKu/SiTian`（只读）\n- **对外发布**：v0.5.2 发布说明（`docs/RELEASE_NOTES_0.5.2.md`） · 发布历史 `RELEASE_HISTORY.md`\n- **状态**：M1 施工未起，feature 分支没建（10-19）\n- ⚠ **口径冲突**：registry 路线图写“不发版”，仓库却有 v0.5.2 发布说明；先核实哪一个算数。\n\n## 是什么\n\n- **使命**：世界观地图可视化（司天）。\n- **核心判词**：未判 —— 核心玩法还没被人确认过“立得住”。\n\n## 已交付 / 已验证产物\n\n- **最近完成 5 张（共 35 张）**：\n  - 面状标签乱跑：必须落在自己的区域形状内（2026-12-11）\n\n## 不能碰\n\n- 不做在线协作；云同步与外部地图库按需使用。\n\n## 下一步\n\n- 先看运行期 plan dump，别再猜。\n',
  },
  'python-workspace': {
    project: 'python-workspace', name: 'Python工作区', status: '草稿', updated: '2026-12-11', review: '',
    text: '# Python工作区 · 项目记忆\n\n## 项目档案\n\n- **仓库**：`E:/CODE/CangKu/Python_Workspace`（读不到：不在本机或路径变了）\n- **状态**：档案薄——全群只有 registry 一行\n\n## 是什么\n\n- **使命**：自用脚本存放点。\n\n## 现在到哪\n\n- 没有找到执行日志（不是“没干过”，是日志没写）。\n\n## 不能碰\n\n方针里没有写边界（这是缺，不是“什么都能碰”）。\n\n## 下一步\n\n- 没有明确下一步。不要替项目编一个。\n',
  },
}

// 2026-12-13：截图对外公开 —— 项目记忆夹具里还留着旧定位，换掉再拍。
// 断言流程用原夹具；只有 __FC_SHOT 时替换。
if (typeof window !== 'undefined' && window.__FC_SHOT && projectMemoryStore['fangcun-base']) {
  const p = projectMemoryStore['fangcun-base']
  p.text = p.text
    .replace(
      '**本地优先的多 Agent 任务收口台。** 把任务、执行日志、项目方针对齐到同一个入口。',
      '**本地优先的项目全周期管理台。** 项目从立项、决策、施工到验收，都有证据。',
    )
    .replace('0.9.23', '0.9.27')
}

contextBridge.exposeInMainWorld('tegula', {
  // ── 启动期必需面 ────────────────────────────────────────────────
  isFirstRun: () => { rec('isFirstRun'); return typeof window !== 'undefined' && !!window.__FC_FIRST_RUN },
  getDataDir: () => { rec('getDataDir'); return 'C:/mock-data' },
  selfCheck: () => { rec('selfCheck'); return ok({ message: 'OK' }) },
  taskFieldSpecs: () => {
    rec('taskFieldSpecs')
    return TASK_FIELD_SPECS
  },
  taskEnums: () => ({ statuses: ['草稿', '待审批', '待办', '进行中', '待验收', '完成', '驳回'], priorities: ['高', '中', '低'] }),
  loadTasks: (v) => { rec('loadTasks', [v]); return (v === 'archive' ? (store.archived || []) : store.tasks).slice() },
  loadProjects: () => store.projects.slice(),
  // 2026-11-08：使用手册页头要显示版本号（暮雨第 1 条）。以前这条通道没桩 → 页面拍到 'v…'，
  // 看起来像坏了。版本同样**不写死**，取 e2e 从 package.json 注入的 __FC_VER。
  getAppVersion: async () => (window.__FC_VER || '0.0.0'),
  // 2026-12-23：新规划页补回附件选择器（选择 / 拖入 / 粘贴）—— fake 落一份夹具并记账
  planAttachmentPick: async (planId) => {
    rec('planAttachmentPick', [planId])
    const name = '参考截图.png'
    return ok({
      ok: true, added: 1, errors: [],
      items: [{ rel: `task-data/plans/_attachments/${planId}/${name}`, abs: `C:/mock-data/task-data/plans/_attachments/${planId}/${name}`, name, size: 2048, missing: false }],
    })
  },
  planAttachmentPaste: async (planId, items) => {
    rec('planAttachmentPaste', [planId, Array.isArray(items) ? items.length : 0])
    const list = (Array.isArray(items) ? items : []).map((it, i) => {
      const name = String((it && it.name) || `粘贴-${i + 1}.png`)
      return { rel: `task-data/plans/_attachments/${planId}/${name}`, abs: `C:/mock-data/task-data/plans/_attachments/${planId}/${name}`, name, size: 1024, missing: false }
    })
    return ok({ ok: true, added: list.length, items: list, errors: [] })
  },
  planAttachmentRemove: async (planId, rel) => {
    rec('planAttachmentRemove', [planId, rel])
    return ok({ ok: true })
  },
  // 2026-11-21 开机自启：默认关，写当前用户启动项；夹具按“正式版可用”返回
  getAutoStart: () => ({ ok: true, enabled: !!store.autoStart, supported: true }),
  setAutoStart: (enabled) => { rec('setAutoStart', [enabled]); store.autoStart = !!enabled; return { ok: true, enabled: !!enabled, supported: true } },
  // 阻塞源夹具（2026-10-09 监控台断言）：demo 项目压着 1 条阻塞 → 详情页
  // “⚠ 1 个阻塞源 · 看卡在谁”入口必须出现（pvBlocked 按被阻塞任务所属项目计）。
  findBlockers: () => [
    { id: 'task-demo-001', title: '演示任务', blockers: ['task-demo-002'] },
  ],
  // 解析失败清单（2026-10-23 补）：此前恒返回 `[]` —— 于是顶栏那条“⚠ N 个文件无法解析”
  // **从来没有在任何断言里出现过**。而这条提示正是“任务静默消失”的防线（parseTask 失败
  // 返 null 被跳过 = 卡人间蒸发，用户几个月才发现）。桩返空数组 = 这道防线等于没测。
  parseErrors: () => {
    rec('parseErrors')
    return store.parseErrors.slice()
  },
  allProjectProgress: () => ({}),
  // ── Plan 四通道（2026-10-16 第 1 项）：真 preload 早已暴露、渲染层今天接；
  //    假实现贴 main/data/tasks.ts 同语义（decidePlanPoint 全定完自动转 active）。
  createPlan: (fields) => {
    rec('createPlan', [fields])
    const id = 'plan-e2e-' + String((store.plans.length + 1)).padStart(3, '0')
    const t = {
      id,
      fm: { id, title: fields.title, project: fields.project || '', status: '草稿', plan_status: 'draft' },
      plan: {
        objective: fields.objective || '', status: 'draft',
        milestones: fields.milestones || [],
        decisions: (fields.decisions || []).map((d, i) => ({ id: 'dp_' + String(i + 1).padStart(3, '0'), question: d.question, options: d.options, status: 'pending', chosen: '', decidedAt: '' })),
        risks: fields.risks || [],
      },
    }
    store.plans.push(t)
    return { id, task: t }
  },
  listPlans: () => { rec('listPlans', []); return store.plans.slice() },
  getPlan: (id) => { rec('getPlan', [id]); const t = store.plans.find(p => p.id === id); return t ? { task: t, plan: t.plan } : null },
  decidePlanPoint: (id, dpId, choice) => {
    rec('decidePlanPoint', [id, dpId, choice])
    const t = store.plans.find(p => p.id === id)
    if (!t) return { ok: false, error: '任务不存在' }
    const dp = t.plan.decisions.find(d => d.id === dpId)
    if (!dp) return { ok: false, error: `决策点 ${dpId} 不存在` }
    dp.status = 'decided'; dp.chosen = choice; dp.decidedAt = new Date().toISOString()
    if (t.plan.decisions.every(d => d.status !== 'pending') && t.plan.status === 'draft') {
      t.plan.status = 'active'; t.fm.plan_status = 'active'; t.fm.status = '进行中'
    }
    return { ok: true }
  },
  // 作战计划卡读口（0.6.0 P1）+ 每日推进面（P2）——
  // 日志页顶部那条“今天推哪一格”靠它渲染。夹具必须带**判据原文**，
  // 否则“3 秒内看到今天推哪一格及其判据”这条只能在纯逻辑里验，界面侧永远验不到。
  plansGet: (file) => {
    rec('plansGet', [file])
    const docs = PLAN_DOCS
    return { ok: true, files: PLAN_DOCS.map((d) => d.file), docs: file ? docs.filter((d) => d.file === file) : docs }
  },
  // 裁决（2026-11-03）：冻结/打回要真的改夹具状态 —— 否则“点完按钮变已冻结”没法验。
  plansVerdict: (input) => {
    cloneGuard('plansVerdict', [input])
    rec('plansVerdict', [input])
    const doc = PLAN_DOCS.find((d) => d.file === (input && input.file))
    const s = doc && doc.stages.find((x) => x.id === (input && input.stageId))
    if (!doc || !s) return { ok: false, error: '找不到这个阶段' }
    const action = input.action
    if (action === 'pass') { s.status = '已冻结'; s.verdict = '通过 · 2026-11-03' }
    else if (action === 'reject') { s.status = '驳回'; s.rejectReason = String(input.text || '') }
    else if (action === 'amend') { s.status = '未冻结'; s.verdict = '改一句 · 2026-11-03' }
    return { ok: true, doc }
  },
  // 跑判据 / 推进一格（0.6.0 P4 界面入口，2026-11-02 接上界面）。
  // 夹具按 stageId 分两种形态，覆盖两条路：
  //   P0 → 判据全过（闸门放行、推进成功）
  //   P1 → 判据未过（闸门挡下、打回理由带实际值）
  // ⚠ 两条都要过 cloneGuard：真机这一跳传 Vue 代理会直接抛，报文进不到主进程。
  plansChecks: (input) => {
    cloneGuard('plansChecks', [input])
    rec('plansChecks', [input])
    const stageId = (input && input.stageId) || ''
    if (stageId === 'P1') {
      return ok({
        file: 'demo.md', stageId: 'P1', status: '待裁决',
        results: [
          { ok: false, state: 'fail', kind: 'cmd', detail: '退出码 3',
            raw: 'cmd: node scripts/test/e2e-plan-run.cjs 退出码 0', evidence: { exitCode: 3 } },
          { ok: true, state: 'pass', kind: 'str', detail: '文件含指定原文',
            raw: "str: desktop/src/App.vue 含 'plan'", evidence: {} },
        ],
        gate: {
          canAdvance: false, total: 2, passed: 1, failed: 1, unknown: 0,
          blocked: [{ raw: 'cmd: node scripts/test/e2e-plan-run.cjs 退出码 0', state: 'fail', actual: '实际值：退出码 3' }],
          diff: '判据未过：1 条未过 / 0 条未判定 / 共 2 条',
          reason: '还有 1 条判据未过 —— 不许跨格',
        },
      })
    }
    return ok({
      file: 'demo.md', stageId: stageId || 'P0', status: '已冻结',
      results: [
        { ok: true, state: 'pass', kind: 'cmd', detail: '退出码 0', raw: 'cmd: echo ok', evidence: { exitCode: 0 } },
        { ok: true, state: 'pass', kind: 'str', detail: '文件含指定原文',
          raw: "str: desktop/src/App.vue 含 'plan'", evidence: {} },
      ],
      gate: {
        canAdvance: true, total: 2, passed: 2, failed: 0, unknown: 0, blocked: [], diff: '',
        reason: '2 条判据全过 —— 可以完成这一格',
      },
    })
  },
  plansAdvance: (input) => {
    cloneGuard('plansAdvance', [input])
    rec('plansAdvance', [input])
    const stageId = (input && input.stageId) || ''
    if (stageId === 'P1') {
      return ok({
        advanced: false, blocked: true, error: '判据未过，不能跨格',
        status: '未完成', evidence: '',
        rejectReason: '判据未过：1 条未过 / 0 条未判定 / 共 2 条；“cmd: node scripts/test/e2e-plan-run.cjs 退出码 0”→ 实际值：退出码 3（未过）',
      })
    }
    return ok({
      advanced: true, blocked: false, status: '完成',
      evidence: '自检 2026-11-02T01:00:00.000Z · 2/2 判据通过',
      rejectReason: '',
    })
  },
  // 规划草案入口（2026-11-11）：夹具给两份草案 —— 一份三块齐全、一份缺判据（界面必须不给提议按钮）
  plansDrafts: () => {
    rec('plansDrafts')
    return {
      ok: true,
      dir: 'C:/mock/task-data/plans/_drafts',
      drafts: [
        {
          file: 'fangcun-base-2026-11-11.md', project: 'fangcun-base', version: 'draft-2026-11-11', date: '2026-11-11',
          constitution: [
            { type: '已定', text: '判断半是硬锁：没卷不许出单', cite: 'decision:D-061' },
            { type: '待定', text: '0.7.0 是否包含 UI 美化', cite: 'task:ui美化' },
          ],
          asks: ['0.7.0 里要不要接 UI 美化？'],
          stages: [
            {
              id: 'P12', title: '规划草案的界面入口', what: '草案能被看见并提成阶段卡',
              approach: ['读 _drafts/*.md', '走 proposeStage 同一条闸'],
              copyRows: [['抄哪块', '落到哪', '不抄什么', '怎么算抄到位'], ['---', '---', '---', '---'], ['CI 报告', '逐格结论', '趋势图', 'num: 每格三态']],
              criteria: ['cmd: node scripts/test/e2e-plan-drafts.cjs', 'file: desktop/src/main/data/planDrafts.ts'],
              missing: [],
            },
            {
              id: 'P13', title: '缺块的那一格', what: '用来验“缺块不给提”',
              approach: ['只有技术方案'],
              copyRows: [],
              criteria: [],
              missing: ['照抄点', '判据'],
            },
          ],
          path: 'C:/mock/task-data/plans/_drafts/fangcun-base-2026-11-11.md',
        },
      ],
      broken: [{ file: '_drafts/坏草案.md', why: '草案里一个阶段卡都没有' }],
      decks: [{ deck: '方寸-规划判断半-裁决层B', project: 'fangcun-base' }],
    }
  },
  plansProposeFromDraft: (input) => {
    cloneGuard('plansProposeFromDraft', [input])
    rec('plansProposeFromDraft', [input])
    const stageId = (input && input.stageId) || ''
    if (!input || !input.deck) return { ok: false, error: '必须附澄清问卷（deck）' }
    const patch = (input && input.patch) || null
    // 与主进程同顺序：先看合并后的三块齐不齐，再谈落不落盘。
    // P13 在草案里缺照抄点与判据 —— 只有 patch 把这两块补上才放行（这正是“改完仍走同一条闸”）。
    if (stageId === 'P13') {
      const hasCopy = !!(patch && Array.isArray(patch.copyRows) && patch.copyRows.length >= 3)
      const hasCriteria = !!(patch && Array.isArray(patch.criteria) && patch.criteria.length > 0)
      if (!hasCopy || !hasCriteria) return { ok: false, error: '这一格还缺 照抄点 / 判据 —— 三块齐全才给提成阶段卡' }
    }
    const names = []
    if (patch && Array.isArray(patch.approach)) names.push('技术方案')
    if (patch && Array.isArray(patch.copyRows)) names.push('照抄点')
    if (patch && Array.isArray(patch.criteria)) names.push('判据')
    return ok({
      ok: true, planFile: 'fangcun-base.md', draft: 'fangcun-base-2026-11-11.md',
      edit: names.length
        ? { changed: { approach: names.includes('技术方案'), copyRows: names.includes('照抄点'), criteria: names.includes('判据') }, count: names.length, note: names.join(' / ') }
        : { changed: { approach: false, copyRows: false, criteria: false }, count: 0, note: '' },
    })
  },
  // 规划备忘（2026-11-26）：定向规划的产物。夹具两条（一条待读、一条已采纳），
  // 让界面能真验「读出来 / 看正文 / 采纳真走 plans:memoStatus」。
  plansMemos: () => {
    rec('plansMemos')
    return { ok: true, memos: PLAN_MEMOS.map((m) => ({ ...m })) }
  },
  plansMemoStatus: (input) => {
    cloneGuard('plansMemoStatus', [input])
    rec('plansMemoStatus', [input])
    const m = PLAN_MEMOS.find((x) => x.id === (input && input.id))
    if (!m) return { ok: false, error: '这张卡不存在' }
    if (!['待读', '已采纳', '已过期'].includes(String(input && input.status))) {
      return { ok: false, error: '备忘状态只能是：待读 / 已采纳 / 已过期' }
    }
    m.memoStatus = String(input.status)
    return { ok: true, id: m.id, memoStatus: m.memoStatus, taskStatus: m.taskStatus }
  },
  // BYOK 多通道（2026-11-02）：主通道 + 一条备用；upsert / remove 都回"落盘后的真相"
  llmChannelsList: () => {
    rec('llmChannelsList')
    return { ok: true, primaryId: 'main', channels: store.llmChannels.slice() }
  },
  llmChannelsUpsert: (input) => {
    cloneGuard('llmChannelsUpsert', [input])
    rec('llmChannelsUpsert', [input])
    const list = store.llmChannels.map((c) => ({ ...c }))
    const i = list.findIndex((c) => c.id === 'backup-1')
    const one = {
      id: 'backup-1',
      label: (input && input.label) || '备用通道 1',
      baseUrl: (input && input.baseUrl) || '',
      model: (input && input.model) || '',
      enabled: true,
      hasApiKey: !!(input && input.apiKey),
      keyHint: input && input.apiKey ? 'sk-****abcd' : '',
      primary: false,
    }
    if (i >= 0) list[i] = one
    else list.push(one)
    store.llmChannels = list
    return { ok: true, primaryId: 'main', channels: list.slice() }
  },
  llmChannelsRemove: (id) => {
    cloneGuard('llmChannelsRemove', [id])
    rec('llmChannelsRemove', [id])
    if (String(id) === 'main') return { ok: false, error: '主通道不能删' }
    store.llmChannels = store.llmChannels.filter((c) => c.id !== id)
    return { ok: true, primaryId: 'main', channels: store.llmChannels.slice() }
  },
  // 跨渠道 token 对比（2026-11-02）：夹具覆盖三种金额标注 + 一个"没给 token 数字"的渠道
  channelsGet: (opts) => {
    cloneGuard('channelsGet', [opts])
    rec('channelsGet', [opts])
    if (store.channelsGetError) return { ok: false, error: store.channelsGetError }
    const pick = opts && Array.isArray(opts.channels) && opts.channels.length ? opts.channels[0] : ''
    // 2026-12-20：__fcTest.setUsageLarge(true) 时跨渠道也放大到十亿级，验大数不撑破表格。
    const tokScale = store.usageLarge ? 1_000_000 : 1
    const all = [
      { key: 'local:deepseek-chat', label: 'deepseek-chat', kind: 'local', calls: 3,
        promptTokens: 3000 * tokScale, completionTokens: 1500 * tokScale, totalTokens: 4500 * tokScale, noTokenCalls: 0,
        money: { kind: 'provider', text: '¥0.0096 · 供应商自报', providerCost: '0.0096', userPriceCost: '' },
        firstAt: '2026-11-01T10:00:00.000Z', lastAt: '2026-11-02T10:00:00.000Z' },
      { key: 'ext:hermes', label: 'hermes（外部上报）', kind: 'external', calls: 1,
        promptTokens: 5000 * tokScale, completionTokens: 2000 * tokScale, totalTokens: 7000 * tokScale, noTokenCalls: 0,
        money: { kind: 'none', text: '未折算', providerCost: '', userPriceCost: '' },
        firstAt: '2026-11-02T08:00:00.000Z', lastAt: '2026-11-02T08:00:00.000Z' },
      { key: 'local:mimo-v2.6-flash', label: 'mimo-v2.6-flash', kind: 'local', calls: 2,
        promptTokens: 400 * tokScale, completionTokens: 100 * tokScale, totalTokens: 500 * tokScale, noTokenCalls: 1,
        money: { kind: 'user-price', text: '¥0.0001 · 用户自填', providerCost: '', userPriceCost: '0.0001' },
        firstAt: '2026-11-02T09:00:00.000Z', lastAt: '2026-11-02T09:00:00.000Z' },
    ]
    const rows = pick ? all.filter((x) => x.key === pick) : all
    return {
      ok: true, readError: '',
      report: {
        days: (opts && opts.days) || 30, from: '2026-10-03T00:00:00.000Z', to: '2026-11-02T12:00:00.000Z',
        rows,
        totals: rows.reduce((a, x) => ({
          calls: a.calls + x.calls, promptTokens: a.promptTokens + x.promptTokens,
          completionTokens: a.completionTokens + x.completionTokens, totalTokens: a.totalTokens + x.totalTokens,
          noTokenCalls: a.noTokenCalls + x.noTokenCalls,
        }), { calls: 0, promptTokens: 0, completionTokens: 0, totalTokens: 0, noTokenCalls: 0 }),
        channels: all.map((x) => ({ key: x.key, label: x.label, kind: x.kind })),
        note: '口径：只比 token（跨渠道金额不可比，不做换算）。金额列只转述记录里已有的标注：供应商自报 / 用户自填 / 未折算；'
          + '方寸不内置单价表、不猜单价。方寸自己调的（local）与外部客户端报上来的（external）分开算，不合并。'
          + '它证明不了什么：外部客户端没上报的调用根本不在表里，token 少不等于那边用得少。',
        emptyText: '近 30 天没有 AI 调用记录 —— 不是"没花钱"，是这段时间里方寸没调用过、外部客户端也没上报',
      },
    }
  },
  // 投入产出账（0.6.0 P5）：三格齐全的夹具。
  // 三格的 caveat 必须带“它证明不了什么”—— 界面断言会逐格检查（缺一格就红）。
  wasteGet: (opts) => {
    rec('wasteGet', [opts])
    return {
      ok: true,
      ledger: {
        days: 30,
        note: '口径：ai-trace 只记方寸自己发起的调用；外部 agent 的花销不在这一格；提交只算数据目录所在的仓库，其它仓库不算。',
        emptyText: '三格都取不到（ai-trace / git / 任务都没读到）—— 不拿 0 或“—”冒充。',
        cells: [
          { key: 'spend', label: '花了多少（近 30 天）', value: '¥0.0123 · 1,234 tokens',
            detail: '3 次调用', caveat: '它证明不了什么：ai-trace 只记方寸自己发起的调用，外部 agent 没上报的花销不在这一格；它也没有项目字段，不能分摊到某个项目。' },
          { key: 'output', label: '产出了什么（近 30 天）', value: '12 次提交 · 3 张卡完成',
            detail: '提交按数据目录所在的仓库统计', caveat: '它证明不了什么：提交数只说明仓库被改过，不说明改动有用；完成卡数是自报状态，不等于验收通过。' },
          { key: 'rejected', label: '哪几条被否', value: '2 张',
            detail: '驳回样例甲、驳回样例乙', caveat: '它证明不了什么：只列当前状态为“驳回”的卡；被否后删掉/归档的不在这里，也不代表它们没被否过。' },
        ],
      },
    }
  },
  // 停滞卡（2026-10-11 监控台 P0）：夹具给一条**属于 demo 项目**的 —— 让监控台那块有东西可断。
  // 不给的话"僵尸卡"整块永远不渲染，断言就成空转（反面教材见 tegula-testing：
  // 假 preload 缺 API → await 抛了被 catch 吞掉 → 那条断言永远验不到）。
  stalledTasks: () => ([{ id: 'task-demo-011', title: '日历密度样例一', hours: 30 }]),
  // Git 通道 + restic 脚本（2026-10-11）：**必须给，哪怕是空实现** ——
  // 渲染层 await 一个不存在的 API 会抛，而调用点大多包了 try/catch，
  // 结果就是"那条断言永远验不到"（tegula-testing 里的反面教材）。
  backupGitStatus: () => ({ ok: true, config: { remote: '', branch: 'main' }, hasToken: false }),
  backupGitSave: (patch) => ({ ok: true, ...(patch && patch.remote ? {} : {}) }),
  backupGitSaveToken: () => ({ ok: true, persistent: true }),
  backupGitClearToken: () => ({ ok: true }),
  backupGitTest: () => ({ ok: false, message: '（夹具：没有真 git）' }),
  // ⚠ 2026-10-12：这里**必须** rec —— 顶栏“⟳ 同步”按钮的断言判据就是"真调到没有"
  //   （`callCount('backupGitPush')` 涨没涨）。此前它是裸箭头函数、从不计数
  //   → 断言恒 `calls=0`，把"按钮真的接线了"误报成"装饰按钮"（假红）。
  //   全局纪律：凡是断言要按"调用次数"判的通道，假 preload 里**一律先 rec**。
  backupGitPush: () => {
    rec('backupGitPush', [])
    // 被 __fcTest.holdSync() 按住时返回一个悬着的 Promise —— 断言就能在"进行中"这一帧
    // 检查胶囊文字与秒数（真 git 跑完得太快，抓不到中间态）
    if (store.syncHold) {
      return new Promise((resolve) => { store.syncResolve = resolve })
    }
    return { ok: false, message: '（夹具：没有真 git）' }
  },
  /**
   * 发送给 DSH（2026-11-17）：**必须 rec**。
   * 判据是「点按钮真调到通道没有」+「kind 有没有传对」——
   * 不 rec 就永远 calls=0，把"按钮接线了"误报成"装饰按钮"（本文件上方那条纪律）。
   */
  dispatchDsh: (projectId, kind) => {
    rec('dispatchDsh', [projectId, kind])
    return { ok: true, path: '（夹具）', projectId: String(projectId || ''), chars: 1234, missing: [], at: '2026-11-17T00:00:00.000Z', kind: kind || 'work', cooldownMs: 10000, enabled: true, reason: 'ok' }
  },
  /** 带任务书的派单（2026-11-20 · D-150）：文档拆卡 / 出单改走这里；必须 rec 真任务书。 */
  dispatchMessageDsh: (projectId, kind, message, logId, opts) => {
    rec('dispatchMessageDsh', [projectId, kind, message, logId, opts])
    return { ok: true, path: '（夹具）', projectId: String(projectId || ''), chars: String(message || '').length + 1234, missing: [], at: '2026-11-20T00:00:00.000Z', kind: kind || 'work', cooldownMs: 10000, enabled: true, reason: 'ok' }
  },
  /**
   * 派单总闸（2026-11-21）：假桩必须与真 preload 同名同形状。
   * 默认给**开启**（否则本文件所有"点按钮真的调用了通道"的断言都会因按钮置灰而失效）；
   * 默认关的行为由 `FC_E2E_DISPATCH_OFF=1` 的专项 e2e（真 Electron 真 DOM）
   * 与 `scripts/test/e2e-dispatch-gate.cjs`（主进程真模块）分别钉住。
   */
  dispatchSettingsGet: () => {
    rec('dispatchSettingsGet', [])
    const s = store.dispatchSettings
    return {
      ok: true,
      file: '（夹具）dispatch-settings.json',
      source: s.enabled ? 'file' : 'default',
      settings: { ...s },
      settingsError: '',
      gate: s.enabled
        ? { ok: true, enabled: true, reason: 'ok', leftMs: 0, leftToday: -1, today: 0, dailyCap: 0, cooldownSec: s.cooldownSec, concurrency: s.concurrency, lastAt: '' }
        : { ok: false, enabled: false, reason: 'disabled', leftMs: 0, leftToday: 3, today: 0, dailyCap: s.dailyCap, cooldownSec: s.cooldownSec, concurrency: s.concurrency, lastAt: '' },
      today: 0,
      recent: [],
      pending: 0,
      rejected: 0,
    }
  },
  dispatchSettingsSet: (patch) => {
    rec('dispatchSettingsSet', [patch])
    const p = patch && typeof patch === 'object' ? patch : {}
    const num = (v, fallback) => {
      const n = Number(v)
      return Number.isFinite(n) ? Math.floor(n) : fallback
    }
    store.dispatchSettings = {
      enabled: typeof p.enabled === 'boolean' ? p.enabled : store.dispatchSettings.enabled,
      cooldownSec: p.cooldownSec === undefined ? store.dispatchSettings.cooldownSec : num(p.cooldownSec, store.dispatchSettings.cooldownSec),
      dailyCap: p.dailyCap === undefined ? store.dispatchSettings.dailyCap : num(p.dailyCap, store.dispatchSettings.dailyCap),
      concurrency: p.concurrency === undefined ? store.dispatchSettings.concurrency : num(p.concurrency, store.dispatchSettings.concurrency),
    }
    return { ok: true, changed: true, settings: { ...store.dispatchSettings } }
  },
  /**
   * 队列里还没被取走的派单（2026-12-03 · 暮雨：「日志本身也没有任何标记」）。
   * 真身是 `.dispatch-dsh/` 里读文件；这里用 `store.pendingDispatches` 代替，
   * 断言用 `__fcTest.setPendingDispatches()` 造/清，测的仍是界面拿到 items 之后的行为。
   */
  dispatchPending: () => {
    rec('dispatchPending', [])
    return { ok: true, items: Array.isArray(store.pendingDispatches) ? store.pendingDispatches.slice() : [] }
  },
  /**
   * 撤回队列里一份还没被取走的派单（2026-12-16 · 用户：“在队列里不能撤回”）。
   * 真身删 `.dispatch-dsh/dispatch-*.md`；这里从 store 里摘掉同名项，断言用。
   */
  dispatchCancel: (file) => {
    rec('dispatchCancel', [String(file || '')])
    const f = String(file || '').trim()
    const before = Array.isArray(store.pendingDispatches) ? store.pendingDispatches.length : 0
    if (Array.isArray(store.pendingDispatches)) {
      store.pendingDispatches = store.pendingDispatches.filter((p) => String(p && p.file || '') !== f)
    }
    if (!f || before === store.pendingDispatches.length) {
      return { ok: false, gone: true, error: '这份派单已经不在队列里了（可能已被 DSH 取走）' }
    }
    return { ok: true, file: f }
  },
  /**
   * 派单回执（2026-12-08 · 卡 1207-1）：与真 preload 同名同形状。
   *
   * 夹具里放**四种状态各一条**（跑完 / 在跑 / 失败 / 读不到）——
   * 只放一条"跑完"的话，界面那四态的配色与文案一条都验不到；
   * 而「读不到 ≠ 没派过」正是这一单最容易做错的地方。
   * 用 `__fcTest.setDispatchReceipts()` 改。
   */
  dispatchReceipts: (projectId) => {
    rec('dispatchReceipts', [projectId])
    const all = Array.isArray(store.dispatchReceipts) ? store.dispatchReceipts : []
    const pid = String(projectId || '')
    const rows = all.filter((r) => !pid || String(r.project) === pid)
      // ⚠ 必须与真服务同一口径：**按派单时刻倒序**（`buildReceipts` 末尾就是这么排的）。
      //   桩不倒序的话，界面上"最后一次"会取到最老的那条 —— 那是假红，也是假绿。
      .sort((a, b) => String(b.at).localeCompare(String(a.at)))
    return { ok: true, rows, total: rows.length, truncated: false }
  },
  /**
   * “这条日志以前派过几次”（2026-12-14）：与真 preload 同名同形状。
   * 用 `__fcTest.setDispatchPrior({...})` 造；零参/传 null = 没派过（默认）。
   */
  dispatchLogPrior: (logId) => {
    rec('dispatchLogPrior', [logId])
    const p = store.dispatchPrior
    if (!p) return { ok: true, count: 0, last: null, lastAccepted: null }
    return {
      ok: p.ok !== false,
      error: String(p.error || ''),
      count: Number(p.count) || 0,
      last: p.last || null,
      lastAccepted: p.lastAccepted || null,
    }
  },
  /** 定位会话存档（真身是 shell.showItemInFolder）：夹具只记账，不开任何东西 */
  dispatchRevealSession: (sessionId) => {
    rec('dispatchRevealSession', [sessionId])
    return { ok: true, path: '（夹具）' + String(sessionId || '') }
  },
  /**
   * 同步阶段流（2026-10-25 卡 004）：与真 preload 同名同形状，返回退订函数。
   * ⚠ 假桩必须与真桩同步（少一条 → 视图里 onSyncProgress 是 undefined，
   *   `syncPhase` 永远空 → 断言会看到“同步中”，把"没接线"误当成"降级正确"）。
   */
  onSyncProgress: (cb) => {
    rec('onSyncProgress', [])
    store.syncSubs.push(cb)
    return () => { store.syncSubs = store.syncSubs.filter((f) => f !== cb) }
  },
  backupResticScript: () => ({ ok: true, script: '# 夹具脚本' }),
  loadActivity: (n) => { rec('loadActivity', [n]); return store.activity.slice() },
  // 阻塞链夹具（2026-10-22 修）：此前一律返回 [] —— 于是"阻塞页有没有东西"从来没被验过，
  // 拆视图组件时页是空的也照样全绿。现在给一条真形状的链（源卡 + 被它挡住的卡）。
  getBlockerChains: () => {
    rec('getBlockerChains')
    // 2026-12-10（卡 `多源阻塞` c33f05b8）：**两条**源挡同一张卡 + 一条**终态**源。
    // 原来只有一条源，于是「被两个源同时挡住」这条反例从来没被验过（断言还写死了 .chain-card === 1）；
    // 终态那条则证明「已完成的卡不算还挡着」（`App.vue#previewBlockers` 的 closed 过滤）。
    return [
      {
        id: 'task-demo-002',
        title: '卡住别人的演示任务',
        status: '待办',
        blockedTasks: [{ id: 'task-demo-001', title: '被挡住的演示任务', status: '待办' }],
      },
      {
        id: 'task-demo-007',
        title: '第二个源：也挡着同一张卡',
        status: '进行中',
        blockedTasks: [{ id: 'task-demo-001', title: '被挡住的演示任务', status: '待办' }],
      },
      {
        id: 'task-demo-008',
        title: '已完成的源（不该算挡着）',
        status: '完成',
        blockedTasks: [{ id: 'task-demo-001', title: '被挡住的演示任务', status: '待办' }],
      },
    ]
  },
  // 阻塞 v8（2026-12-05 · 规划备忘 …a7a73999）：三层夹具 —— 停摆 2/5、挂着 1 面旗、本周一条
  blockersOverview: () => {
    rec('blockersOverview')
    const allFlags = Array.isArray(store.blockerFlags) ? store.blockerFlags : []
    return {
      ok: true,
      flags: allFlags.filter((f) => !f.closed),
      flagCount: allFlags.length,
      closedCount: allFlags.filter((f) => !!f.closed).length,
      cardBlockers: (store.cardBlockers || []).slice(),
      weekly: { demo: { text: '修阻塞页', at: '2026-12-01T00:00:00.000Z' } },
      stale: {
        visible: [
          { id: 'task-demo-003', title: '30 天没动的卡', status: '待办', project: 'demo', days: 30, ask: true },
          { id: 'task-demo-004', title: '9 天没动的卡', status: '待办', project: 'demo', days: 9, ask: false },
        ],
        rest: 3,
        total: 5,
      },
    }
  },
  flagAdd: (input) => {
    rec('flagAdd', [input])
    const f = {
      id: 'flag-new-' + (seq++), subject: String((input && input.subject) || ''),
      kind: String((input && input.kind) || 'parked'), note: String((input && input.note) || ''),
      target: String((input && input.target) || ''), since: new Date().toISOString(),
      by: String((input && input.by) || 'human'), source: String((input && input.source) || ''), closed: '',
    }
    if (!Array.isArray(store.blockerFlags)) store.blockerFlags = []
    store.blockerFlags.push(f)
    return { ok: true, flag: f }
  },
  flagClose: (id) => {
    rec('flagClose', [id])
    const f = (store.blockerFlags || []).find((x) => x.id === String(id || ''))
    if (f) f.closed = new Date().toISOString()
    return { ok: true }
  },
  setWeekly: (input) => { rec('setWeekly', [input]); return { ok: true } },
  blockersCards: () => { rec('blockersCards'); return { ok: true, cards: mockBlockerCards() } },
  blockerCard: (id) => {
    rec('blockerCard', [id])
    const cards = mockBlockerCards()
    return { ok: true, card: cards[String(id || '')] || null }
  },
  blockerRemove: (input) => {
    rec('blockerRemove', [input])
    const kind = String((input && input.kind) || '')
    if (kind === 'flag') {
      const f = (store.blockerFlags || []).find((x) => x.id === String((input && input.flagId) || ''))
      if (!f || f.closed) return { ok: false, error: '这条旗已经不在了（刷新再看）' }
      f.closed = new Date().toISOString()
      const cardId = String(f.subject || '')
      const stillFlag = (store.blockerFlags || []).some((x) => !x.closed && String(x.subject || '') === cardId)
      const t = (store.tasks || []).find((x) => String(x.id || '') === cardId)
      if (t && !stillFlag) {
        const fm = t.fm || {}
        if (!Array.isArray(fm.blockers) || fm.blockers.length === 0) fm.waiting_on = '无'
      }
      return { ok: true }
    }
    if (kind === 'task') {
      const cardId = String((input && input.cardId) || '')
      const blockerId = String((input && input.blockerId) || '')
      let removed = false
      const idx = (store.cardBlockers || []).findIndex((r) => String(r.cardId || '') === cardId
        && String(r.blockerId || '') === blockerId)
      if (idx >= 0) { store.cardBlockers.splice(idx, 1); removed = true }
      for (const t of (store.tasks || [])) {
        if (String(t.id || '') !== cardId) continue
        const fm = t.fm || {}
        if (Array.isArray(fm.blockers)) { fm.blockers = fm.blockers.filter((x) => String(x) !== blockerId); removed = true }
        if (Array.isArray(t.blockers)) { t.blockers = t.blockers.filter((x) => String(x) !== blockerId); removed = true }
        const hasFlag = (store.blockerFlags || []).some((f) => !f.closed && String(f.subject || '') === cardId)
        if ((!Array.isArray(fm.blockers) || fm.blockers.length === 0) && !hasFlag) fm.waiting_on = '无'
      }
      return removed ? { ok: true } : { ok: false, error: '这条阻塞已经不在了（刷新再看）' }
    }
    return { ok: false, error: 'kind 只能是 task / flag' }
  },
  // 2026-12-09（卡 阻塞大改--阶段12…4998a755）：正文写着在等（AI 推断）——
  // 三条夹具：能挂旗的 / 认不出在等谁的 / 已写回可撤销的。
  blockersInferred: () => {
    rec('blockersInferred')
    return {
      ok: true,
      total: 4,
      rows: [
        {
          key: 'task-demo-006#12#2#abc', cardId: 'task-demo-006', cardTitle: '国名排法对照',
          project: 'demo', quote: '放入问卷 `sitian-观感` 里，等裁决后再动手。', line: 12, sentence: 2,
          keyword: '等裁决/确认', blockerId: '', blockerTitle: '',
          target: '外部:问卷 sitian-观感', targetWhy: '句子里点了问卷「sitian-观感」',
          state: 'new', how: '', ref: '', promotedAt: '',
        },
        {
          key: 'task-demo-007#5#1#def', cardId: 'task-demo-007', cardTitle: '编辑器观感',
          project: 'demo', quote: '等那边回话。', line: 5, sentence: 1,
          keyword: '等裁决/确认', blockerId: 'task-demo-004', blockerTitle: '9 天没动的卡',
          target: '', targetWhy: '', state: 'new', how: '', ref: '', promotedAt: '',
        },
        {
          key: 'task-demo-005#20#3#ghi', cardId: 'task-demo-005', cardTitle: '依赖 three 的星系图',
          project: 'demo', quote: '依赖 `three@0.128.0`（钉死，升级会漂观感）', line: 20, sentence: 3,
          keyword: '依赖', blockerId: '', blockerTitle: '',
          target: '外部:three@0.128.0', targetWhy: '句子里写着依赖「three@0.128.0」',
          state: 'promoted', how: 'flag', ref: 'flag-ai-1', promotedAt: '2026-12-08T00:00:00.000Z',
        },
        // 认不出在等谁、也指不回卡 → 只许显示提示，不许给写回按钮
        {
          key: 'task-demo-008#8#1#jkl', cardId: 'task-demo-008', cardTitle: '不知道在等谁',
          project: 'demo', quote: '等那边回话，再动手。', line: 8, sentence: 1,
          keyword: '等…再动手', blockerId: '', blockerTitle: '',
          target: '', targetWhy: '', state: 'new', how: '', ref: '', promotedAt: '',
        },
      ],
    }
  },
  blockerPromoteInferred: (input) => { rec('blockerPromoteInferred', [input]); return { ok: true, how: 'flag', ref: 'flag-new' } },
  blockerDismissInferred: (input) => { rec('blockerDismissInferred', [input]); return { ok: true } },
  blockerUndoInferred: (input) => { rec('blockerUndoInferred', [input]); return { ok: true } },
  // 路线图夹具（2026-10-23 补）：此前一律 `{ projects: [] }` —— 于是路线图页在测试里
  // 永远停在“暂无路线图数据”，项目/批次/任务/下一步**四种渲染逻辑一条都没被验过**。
  // 拆组件时把它搬丢了，测试照样全绿。现在按 main/data/tasks.ts 的 RoadmapProject 真实形状给。
  aggregateRoadmap: () => {
    rec('aggregateRoadmap')
    return {
      generatedAt: 1761200000000,
      projects: [{
        id: 'demo', name: '演示项目', health: 'active', taskCount: 4,
        blockers: [],
        batches: [
          { name: 'P0 核心', status: 'completed', total: 2, done: 2,
            tasks: [
              { id: 'rm-1', title: '核心一', status: '完成' },
              { id: 'rm-2', title: '核心二', status: '完成' },
            ] },
          { name: 'P1 功能', status: 'active', total: 2, done: 0,
            tasks: [
              { id: 'rm-3', title: '功能一', status: '进行中' },
              { id: 'rm-4', title: '功能二', status: '待办' },
            ] },
        ],
        nextActions: [
          { taskId: 'rm-3', title: '功能一', priority: '高', batch: 'P1 功能' },
          { taskId: 'rm-4', title: '功能二', priority: '中', batch: 'P1 功能' },
        ],
      }],
    }
  },
  backupStatus: () => ({ ok: true, status: { enabled: false, running: false, nextRunAt: null, state: {} } }),
  /**
   * 备份配置：**返回真实形状** `{ok, config}`（2026-11-12 修）。
   *
   * ⚠ 原来这里是 `() => ({})` —— `r.ok` 是 undefined、`r.config` 是 undefined。
   *   渲染层 `bkLoadConfig()` 里读 `c.remote.url`（**没有可选链**），当场抛
   *   `Cannot read properties of undefined (reading 'remote')`；
   *   而 `bkSaveAndRun()` 第一步就是 `await bkSaveConfig(true)`，它又调 `backup:setConfig`
   *   → 那里 `r.config.remote.hasPassword` 再抛一次。
   *   结果：点「立即备份」**一个通道都没调**（实测 calls=[]），界面毫无反应 ——
   *   看起来就是“备份按钮坏了”。**根因是桩形状不对，整条路径从没被真跑过。**
   *   （与本文件 2026-10-23 记的“backupLog / backupListRemote 返回裸数组”是同一类洞。）
   */
  backupGetConfig: () => {
    rec('backupGetConfig')
    return {
      ok: true,
      config: {
        enabled: true, intervalHours: 6, firstDelayMinutes: 5,
        localKeep: 5, remoteKeep: 10, localDir: '',
        remote: { url: '', username: '', password: '', hasPassword: false, allowSelfSigned: false },
        slim: { excludeLogAttachments: false, maxFileMB: 10 },
        encrypt: { enabled: false, remember: false, password: '', hasPassword: false },
        secretStorageAvailable: true,
      },
    }
  },
  onBackupStatus: () => () => {},
  /**
   * 备份日志（2026-10-23 补夹具）。
   * ⚠ 形状必须是 `{ ok, lines }` —— 主进程 `backup:log` 回的就是这个（main/backup-ipc.ts:161）。
   *   此前桩返回**裸数组** `[]`：渲染层 `if (r.ok) bkLogLines = r.lines` 两个分支都拿不到东西，
   *   于是“查看备份日志”面板从来没被真渲染过一次 —— 空桩让整块界面等于没测。
   */
  backupLog: (n) => {
    rec('backupLog', [n])
    const all = [
      '[2026-10-23 21:00:01] INFO  备份 开始（range=full）',
      '[2026-10-23 21:00:04] INFO  备份 已打包 5 个文件 → fangcun-data-20261023-210004.zip',
      '[2026-10-23 21:00:05] WARN  备份 WebDAV 未配置，已跳过远端',
    ]
    const max = Number(n) || 120
    return { ok: true, lines: all.slice(Math.max(0, all.length - max)) }
  },
  notificationsList: () => (store.notifications || []).slice(),
  // ⚠ 必须返回 Promise（真 IPC 是异步的）：渲染层写的是 `.then(...)`，
  //   返回裸数字会抛 "then is not a function" —— 这个错只会在测试跑得够久、
  //   轮询定时器触发时才现形（2026-09-26 加了服务页测试之后就跑到了这一步）
  notificationsUnreadCount: () =>
    Promise.resolve((store.notifications || []).filter(n => !n.read).length),
  notificationsScan: () => ({ ok: true }),
  // 2026-11-21：主进程通知变更广播的桩；测试用 __fcTest.emitNotificationsChanged() 触发
  onNotificationsChanged: (cb) => {
    if (!Array.isArray(store.ncChangeSubs)) store.ncChangeSubs = []
    store.ncChangeSubs.push(cb)
    return () => { store.ncChangeSubs = (store.ncChangeSubs || []).filter(x => x !== cb) }
  },
  // P0-4/P0-5：扫描器状态 + 被静音提醒（夹具可由测试注入）
  notificationsScannerStatus: () => (store.ncStatus || { running: true, lastScanAt: new Date().toISOString() }),
  notificationsListMuted: () => (store.ncMuted || []).slice(),
  notificationsUnmuteAll: () => { rec('notificationsUnmuteAll'); store.ncMuted = []; return (store.ncMutedCount || 0) },
  // 通知点击跳转按 sourceId 取任务（真 IPC 返回 flattenTask 或 null）
  getTask: (id) => { rec('getTask', [id]); return (store.tasks || []).find(x => x.id === id) || null },

  // ── 待办（本测试的主角）────────────────────────────────────────
  todosList: (_f) => { rec('todosList'); return store.todos.slice() },
  todosCreate: (title, priority, due, project, fromLog, dueTime) => {
    rec('todosCreate', [title, priority, due, project, fromLog, dueTime])
    const t = {
      id: nextId('todo'), title: String(title || ''), done: false,
      priority: priority || '中', due: due || undefined, project: project || undefined,
      // 卡 004：只有“日志转来”这条路带值（与真身 createTodo 同口径：无值不落键）
      fromLog: fromLog ? String(fromLog) : undefined,
      // 2026-10-12 可选时间：空串 → 不落键（与真身 normalizeDueTime 同口径）
      dueTime: dueTime ? String(dueTime) : undefined,
      createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
    }
    store.todos.push(t)
    return ok({ todo: t })
  },
  todosUpdate: (id, updates) => {
    rec('todosUpdate', [id, updates])
    const t = store.todos.find(x => x.id === id)
    if (!t) return { ok: false, error: 'not found' }
    // 与真身同口径：dueTime 传空串 = **清空字段**（不是存空串）
    if (updates && 'dueTime' in updates && !updates.dueTime) {
      const { dueTime, ...rest } = updates
      Object.assign(t, rest)
      delete t.dueTime
    } else {
      Object.assign(t, updates)
    }
    return ok({ todo: t })
  },
  todosToggle: (id) => {
    rec('todosToggle', [id])
    const t = store.todos.find(x => x.id === id)
    if (!t) return { ok: false }
    t.done = !t.done
    return ok({ todo: t })
  },
  // 待办数据健康度（2026-09-26 卡 033）
  todosHealth: () => { rec('todosHealth'); return ok({ path: 'C:/mock/todos/index.json', lastError: null }) },
  todosSetPinned: (id, pinned) => {
    rec('todosSetPinned', [id, pinned])
    const t = store.todos.find(x => x.id === id)
    if (!t) return { ok: false, error: 'not found' }
    t.pinned = !!pinned
    return ok({ data: t })
  },
  todosDelete: (id) => {
    rec('todosDelete', [id])
    store.todos = store.todos.filter(x => x.id !== id)
    return ok()
  },

  // ── 想法（2026-10-22）────────────────────────────────────────────
  // 桩必须复刻主进程的**四条硬语义**，否则断言等于在测假数据：
  //   ① “已立项”不许走 setStatus 进来；② 立项必须真往 store.todos 塞一条；
  //   ③ 撤销立项要删掉那条待办；④ 删掉的东西能原样插回来。
  ideasList: () => {
    rec('ideasList')
    return store.ideas.slice().sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)))
  },
  ideasSummary: () => {
    rec('ideasSummary')
    const out = { 刚记下: 0, 筹划中: 0, 有稿待签收: 0, 已签收: 0, 丢弃: 0 }
    for (const i of store.ideas) if (out[i.status] !== undefined) out[i.status] += 1
    return out
  },

  // 记忆层（2026-11-17）· 假 preload 必须与真实现同步登记 ——
  // 否则界面断言测的是"假契约"，新通道过 cloneGuard 时也没人看守（AGENTS.md 踩坑第 1 条）。
  // 2026-12-01：记忆巡检（弱相关 + 疑似复发）；只读，纯展示
  memoryWatch: (file) => {
    rec('memoryWatch', [file || ''])
    return {
      ok: true,
      // 2026-12-02：夹具改成 8 组**长句**（照用户真机截图那批），用来目检两栏布局会不会退回灰墙。
      weak: [
        {
          a: { id: 'mem-weak-a1', file: 'memory/claims/mem-weak-a1.md', claim: '本机一直能发 GitHub Release，不要只看 gh auth status：凭据可能只在 Windows 用户环境变量 GH_TOKEN 里' },
          b: { id: 'mem-weak-b1', file: 'memory/claims/mem-weak-b1.md', claim: 'npm / GitHub 凭据要读用户级环境变量（HKCU\\Environment），gh 没登录不等于没有凭据' },
          scope: 'world', kind: '教训', overlap: 0.44, shared: ['环境', '变量', '凭据'],
        },
        {
          a: { id: 'mem-weak-a2', file: 'memory/claims/mem-weak-a2.md', claim: '`_set_root()` 只刷 nf.api 自己的常量、漏刷配置变量，导致 `/state` 指向书库 B 而 `/config/*` 返回另一本书的 project.yaml' },
          b: { id: 'mem-weak-b2', file: 'memory/claims/mem-weak-b2.md', claim: '`nf.api --root` 换根时漏刷配置，配置路径常量在 import 时按脚本位置固化，静默读写错书' },
          scope: 'world', kind: '事故', overlap: 0.38, shared: ['配置', '路径', '静默'],
        },
        {
          a: { id: 'mem-weak-a3', file: 'memory/claims/mem-weak-a3.md', claim: '判定「这件事没做过」只能读结果记录与产物文件；只看任务状态会冤枉用户，把已经做完的活报成零单' },
          b: { id: 'mem-weak-b3', file: 'memory/claims/mem-weak-b3.md', claim: '状态字段与结果记录打架时以证据为准：汇报「没做过」之前必须先读结果记录与产物文件' },
          scope: 'world', kind: '教训', overlap: 0.36, shared: ['结果', '记录', '产物'],
        },
        {
          a: { id: 'mem-weak-a4', file: 'memory/claims/mem-weak-a4.md', claim: '把 Vue 响应式代理直接塞进 IPC 载荷，`saveProject` 每次保存都会失败——转成纯对象后再交给主进程才存得下去' },
          b: { id: 'mem-weak-b4', file: 'memory/claims/mem-weak-b4.md', claim: '渲染层把 Vue 响应式代理直接当 IPC 载荷，contextBridge 结构化克隆必抛错，报文连 preload 都进不去' },
          scope: 'world', kind: '事故', overlap: 0.31, shared: ['代理', '载荷', '主进程'],
        },
        {
          a: { id: 'mem-weak-a5', file: 'memory/claims/mem-weak-a5.md', claim: 'Windows 上 ThreadingHTTPServer 默认同一端口可重复绑定；旧服务没死透时两个进程同时 LISTENING，请求打到旧进程，像修了没生效' },
          b: { id: 'mem-weak-b5', file: 'memory/claims/mem-weak-b5.md', claim: 'Windows 允许同一端口被多个进程同时监听：8798 上有 6 个进程在听，请求会随机落到残留实例上' },
          scope: 'world', kind: '事实', overlap: 0.25, shared: ['端口', '进程', '监听'],
        },
        {
          a: { id: 'mem-weak-a6', file: 'memory/claims/mem-weak-a6.md', claim: '自动回归测试由 agent 自己跑完再报，不许推给用户手测：用户原话「以后你自己测」' },
          b: { id: 'mem-weak-b6', file: 'memory/claims/mem-weak-b6.md', claim: '验证先自证、探针先证活；能自己查的清不推给用户' },
          scope: 'world', kind: '纪律', overlap: 0.24, shared: ['自己', '用户', '测试'],
        },
        {
          a: { id: 'mem-weak-a7', file: 'memory/claims/mem-weak-a7.md', claim: '进行中与完成只能由用户手动标：agent 把进行中的卡退回待处理，用户就再分不清哪些已经派给 AI 跑过' },
          b: { id: 'mem-weak-b7', file: 'memory/claims/mem-weak-b7.md', claim: '永远不要给 DSH 派单 / 长程任务加自动超时或自动杀，要停只能由用户手动停' },
          scope: 'world', kind: '纪律', overlap: 0.23, shared: ['用户', '手动', '派单'],
        },
        {
          a: { id: 'mem-weak-a8', file: 'memory/claims/mem-weak-a8.md', claim: 'Windows 上 ThreadingHTTPServer.allow_reuse_address=1 让二次绑定直接成功：新实例不报错而是挂住陪跑，两个服务抢一个端口' },
          b: { id: 'mem-weak-b8', file: 'memory/claims/mem-weak-b8.md', claim: 'Windows 上 ThreadingHTTPServer 默认可重复绑定同一端口，旧服务没死透时两个进程同时 LISTENING' },
          scope: 'world', kind: '事实', overlap: 0.22, shared: ['端口', '绑定', '两个'],
        },
      ],
      recurrence: file ? [{
        id: 'lesson-20261117-01', file: 'memory/claims/lesson-20261117-01.md',
        kind: '纪律', claim: '杀宿主进程前先盘点并报 PID', overlap: 0.36, importance: 5,
        shared: ['宿主', '进程'],
      }] : [],
    }
  },
  // 全局搜索（2026-12-11）：跨源夹具。只按标题/正文 contains + 多词 AND，够渲染层断言用；
  // 真正的排序口径在 shared/globalSearch.ts，由 e2e-global-search.cjs 钉。
  globalSearch: (q, opts) => {
    rec('globalSearch', [q, opts])
    const per = Math.max(1, Number((opts || {}).perKind) || 5)
    const projectScope = String((opts || {}).project || '').trim()
    const inProject = (r, allowCross) => {
      if (!projectScope) return true
      const raw = r && (r.project != null ? r.project : (r.fm || {}).project)
      const arr = Array.isArray(raw) ? raw : [raw]
      if (arr.some((x) => String(x || '').trim() === projectScope)) return true
      return allowCross === true && String((r && r.project) || '') === '跨项目'
    }
    const want = String(q || '').trim().toLowerCase()
    const empty = { ok: true, result: { query: '', groups: [], total: 0, truncated: false }, scanned: { task: 0, log: 0, memory: 0, decision: 0 }, errors: [] }
    if (!want) return empty
    const terms = want.split(/\s+/).filter(Boolean)
    const label = { task: '卡', log: '日志', memory: '记忆', decision: '决策' }
    const pick = (kind, rows, titleOf, textOf) => {
      const hits = (rows || []).filter((r) => {
        const hay = (String(titleOf(r) || '') + ' ' + String(textOf(r) || '')).toLowerCase()
        return terms.every((t) => hay.includes(t))
      }).slice(0, per).map((r) => ({
        kind,
        id: String(r.id || ''),
        title: String(titleOf(r) || r.id || ''),
        snippet: String(textOf(r) || '').replace(/\s+/g, ' ').slice(0, 80),
        status: String(r.status || ''),
        project: String(r.project || ''),
        date: String(r.updated || r.created || ''),
        score: 40,
      }))
      return hits.length ? [{ kind, label: label[kind], hits, total: hits.length }] : []
    }
    const taskRows = (store.tasks || []).filter((r) => inProject(r, false))
    const logRows = (store.logs || []).filter((r) => inProject(r, false))
    const memRows = (store.memory || []).filter((r) => inProject(r, true))
    const groups = [
      ...pick('task', taskRows, (r) => r.title || (r.fm && r.fm.title), (r) => r.body || (r.fm && r.fm.project)),
      ...pick('log', logRows, (r) => r.title, (r) => r.content || r.nextSteps),
      ...pick('memory', memRows, (r) => r.claim || r.title, (r) => r.evidence || ''),
    ]
    return {
      ok: true,
      result: { query: want, groups, total: groups.reduce((n, g) => n + g.total, 0), truncated: false },
      scanned: { task: taskRows.length, log: logRows.length, memory: memRows.length, decision: 0 },
      errors: [],
    }
  },
  memorySearch: (q) => {
    rec('memorySearch', [q])
    const rows = (store.memory || []).filter((r) => {
      if (!q) return true
      // 2026-11-20：显式 status 优先（否则「看已撤销」会被 includeRevoked 先筛掉）
      if (q.status) {
        if (r.status !== q.status) return false
      } else {
        if (!q.includeRevoked && r.status === '已撤销') return false
        if (!q.includePending && r.status === '待审批') return false
      }
      if (q.type && !String(r.type).includes(q.type)) return false
      // 2026-11-29：项目参数按 id/显示名双认；includeCrossProject 时带上「跨项目」
      const wanted = memoryProjectId(q.project)
      if (wanted) {
        const cross = r.project === '跨项目'
        if (r.project !== wanted && !(q.includeCrossProject === true && cross)) return false
      }
      if (q.global === true && String(r.project || '').trim()) return false
      if (q.q) {
        const hay = `${r.claim || ''} ${r.title || ''} ${r.summary || ''} ${r.id} ${(r.tags || []).join(' ')}`.toLowerCase()
        if (!hay.includes(String(q.q).toLowerCase())) return false
      }
      return true
    })
    const safeRows = rows.map((r) => {
      if (r.status !== '待审批') return r
      const safe = !!(String(r.why || '').trim() && String(r.evidence || '').trim() && String(r.source || '').trim())
      return { ...r, safe, unsafeReasons: safe ? [] : ['缺 why / 证据 / 来源'] }
    })
    return {
      ok: true,
      total: rows.length,
      rows: safeRows,
      returned: rows.length,
      overview: memOverview(),
      // 2026-11-29：筛选/编辑的项目下拉都从这份目录取（不在记忆里出现过的项目也要能选）
      projectCatalog: MEMORY_PROJECT_CATALOG,
    }
  },
  memoryRead: (file) => {
    rec('memoryRead', [file])
    // 假桩也要有真硬闸：只认 memory/，否则断言测不出越界被拒
    if (!String(file || '').startsWith('memory/') || String(file).includes('..')) {
      return { ok: false, error: '只能读 memory/ 下的文件' }
    }
    const hit = (store.memory || []).find((r) => r.file === file)
    return hit ? {
      ok: true,
      text: `---\nid: ${hit.id}\n---\n\n## 记忆\n\n${hit.claim || hit.title}\n\n## 证据\n\n${hit.evidence || hit.summary || ''}\n`,
      claim: hit.claim || hit.title,
      evidence: hit.evidence || hit.summary || '',
      why: hit.why || '',
      rejectReason: hit.rejectReason || '',
    } : { ok: false, error: 'not found' }
  },
  memoryOverview: () => {
    rec('memoryOverview')
    return memOverview()
  },
  memoryRebuild: () => {
    rec('memoryRebuild')
    return { count: (store.memory || []).length, path: 'memory/index.jsonl' }
  },
  // 项目记忆（2026-12-11）：记忆页“项目记忆”子页签 / 项目页入口。
  memoryProjectList: () => {
    rec('memoryProjectList')
    const items = Object.values(projectMemoryStore).map((p) => ({
      project: p.project, name: p.name, status: p.status, updated: p.updated, review: p.review,
      reviewAgeDays: p.status === '有效' ? 0 : null,
      stale: false,
      chars: String(p.text || '').length,
      preview: String(p.text || '').replace(/^#.*$/gm, '').replace(/\*\*/g, '').replace(/\s+/g, ' ').trim().slice(0, 160),
    }))
    return { ok: true, total: items.length, missingDir: false, items }
  },
  memoryProjectRead: (project) => {
    rec('memoryProjectRead', [project])
    const p = projectMemoryStore[String(project || '')]
    if (!p) {
      return {
        ok: true, missing: true, project: String(project || ''),
        hint: '这个项目还没有项目记忆页。这是缺，不是“没有历史”。',
      }
    }
    return {
      ok: true, project: p.project, name: p.name, status: p.status, updated: p.updated,
      review: p.review, reviewAgeDays: p.status === '有效' ? 0 : null, stale: false,
      missing: false, file: 'memory/projects/' + p.project + '.md',
      chars: String(p.text || '').length, truncated: false, text: p.text,
      hint: p.status === '草稿'
        ? '状态是“草稿”：agent 生成、用户还没批；可以当线索，不能当用户拍板的规矩。'
        : '',
    }
  },
  memoryProjectSetStatus: (project, status) => {
    rec('memoryProjectSetStatus', [project, status])
    const p = projectMemoryStore[String(project || '')]
    if (!p) return { ok: false, error: '这个项目还没有项目记忆页' }
    p.status = String(status || '')
    if (p.status === '有效' || p.status === '过期') p.review = '2026-12-11'
    return { ok: true, project: p.project, status: p.status, review: p.review }
  },
  memoryProjectSave: (project, body) => {
    rec('memoryProjectSave', [project, body])
    const p = projectMemoryStore[String(project || '')]
    if (!p) return { ok: false, error: '这个项目还没有项目记忆页' }
    p.text = String(body || '')
    return { ok: true }
  },
  memoryProjectGenerate: (project, all) => {
    rec('memoryProjectGenerate', [project, all])
    return { ok: true, code: 0, stdout: 'done: written=1 skipped=0', stderr: '' }
  },
  // 合并（P16.3）· 2026-12-02 补登记：此前桩里没有这两个口，于是真机
  // 「合并失败：An object could not be cloned.」没有任何界面测试接得住。
  // `cloneGuard` 在这里等价于真机的 contextBridge 结构化克隆：Proxy 数组必炸。
  memoryMergeCandidates: () => {
    rec('memoryMergeCandidates')
    return {
      ok: true,
      clusters: [{
        ids: ['mem-dup-a', 'mem-dup-b'],
        claim: 'AGENTS.md 超过 65536 字节会被系统静默截断',
        share: 1,
      }],
    }
  },
  memoryMerge: (input, opts) => {
    rec('memoryMerge', [input, opts])
    cloneGuard('memoryMerge', [input, opts].filter((x) => x !== undefined))
    const ids = Array.isArray(input) ? input.slice()
      : (input && Array.isArray(input.ids) ? input.ids.slice() : [])
    if (!ids.length) return { ok: false, error: '没有要合并的条目' }
    return {
      ok: true,
      id: ids[0],
      claim: 'AGENTS.md 超过 65536 字节会被系统静默截断',
      merged: ids.slice(1),
    }
  },
  // 写入（2026-11-18）· 桩必须**真动 store**，不能只 return ok()：
  // 只返回 ok 的桩会让"写进去了没有"这条断言永远绿（本仓 MEMORY 第十节的老坑）。
  memoryCreate: (input) => {
    rec('memoryCreate', [input])
    cloneGuard('memoryCreate', [input])
    const i = input || {}
    const claim = String(i.claim || i.title || '').trim()
    const evidence = String(i.evidence || i.body || '').trim()
    if (!String(i.type || '').trim()) return { ok: false, error: '类型不能空' }
    if (!claim) return { ok: false, error: 'claim/标题不能空' }
    if (!evidence) return { ok: false, error: '证据/原文不能空' }
    if (!String(i.source || '').trim()) return { ok: false, error: '来源不能空' }
    if (!String(i.why || '').trim()) return { ok: false, code: 'missing-why', error: '缺“为什么值得记”（不记会怎样）' }
    const id = `mem-20261118-${String((store.memory || []).length + 1).padStart(2, '0')}`
    const file = `memory/claims/${id}.md`
    const projectRaw = String(i.project || '')
    const project = memoryProjectId(projectRaw)
    store.memory = store.memory || []
    store.memory.push({
      id, type: i.type, scope: i.scope || '', project, time: '2026-11-18T00:00:00+08:00',
      status: i.status || '有效', impact: i.impact || '', claim, title: claim, summary: claim,
      evidence, confidence: Number.isFinite(Number(i.confidence)) ? Number(i.confidence) : 0.7,
      importance: Number(i.importance) || 3, pinned: i.pinned === true, legacy: false,
      file, source: i.source, why: String(i.why || ''), rejectReason: '', tags: i.tags || [],
    })
    store.memoryOverview = {
      total: store.memory.length,
      effective: store.memory.filter((r) => r.status === '有效').length,
      pending: store.memory.filter((r) => r.status === '待审批').length,
      revoked: store.memory.filter((r) => r.status === '已撤销').length,
      claims: store.memory.length, legacy: 0, evidence: 0,
      pinned: store.memory.filter((r) => r.pinned && r.status === '有效').length,
      coreChars: 0, coreBudget: 800,
      byType: {},
    }
    return {
      ok: true,
      file,
      id,
      claim,
      ...(projectRaw && project !== projectRaw ? { projectNote: `「${projectRaw}」已按项目 id「${project}」记` } : {}),
    }
  },
  memoryUpdate: (file, input) => {
    rec('memoryUpdate', [file, input])
    cloneGuard('memoryUpdate', [file, input])
    if (!String(file || '').startsWith('memory/')) return { ok: false, error: '只能改 memory/ 下的文件' }
    const hit = (store.memory || []).find((r) => r.file === file)
    if (!hit) return { ok: false, error: 'not found' }
    const i = input || {}
    const claim = String(i.claim || i.title || hit.claim || hit.title || '').trim()
    const evidence = String(i.evidence || i.body || hit.evidence || hit.summary || '').trim()
    if (!claim) return { ok: false, error: 'claim/标题不能空' }
    if (!evidence) return { ok: false, error: '证据/原文不能空' }
    hit.claim = claim
    hit.title = claim
    hit.summary = claim
    hit.evidence = evidence
    hit.type = i.type || hit.type
    hit.project = i.project !== undefined ? memoryProjectId(i.project) : hit.project
    hit.confidence = Number.isFinite(Number(i.confidence)) ? Number(i.confidence) : hit.confidence
    hit.importance = Number(i.importance) || hit.importance
    hit.pinned = i.pinned === true ? true : (i.pinned === false ? false : hit.pinned)
    hit.source = i.source || hit.source
    if (i.why !== undefined) hit.why = String(i.why || '')
    return { ok: true, file, id: hit.id, claim }
  },
  // 2026-11-30：回收站通道补桩（此前界面只有一个批量入口，测试从没走过单条）。
  // 桩必须真动 store —— 只 return ok 的桩会让“点完还在不在”永远测不出来。
  memoryTrash: (file) => {
    rec('memoryTrash', [file])
    cloneGuard('memoryTrash', [file])
    const list = store.memory || []
    const i = list.findIndex((r) => r.file === file)
    if (i < 0) return { ok: false, error: 'not found' }
    const [hit] = list.splice(i, 1)
    store.memoryTrash = store.memoryTrash || []
    store.memoryTrash.push(hit)
    return { ok: true, name: String(file).split('/').pop() }
  },
  memoryTrashList: () => {
    rec('memoryTrashList')
    return { ok: true, items: (store.memoryTrash || []).slice() }
  },
  memoryTrashRestore: (name) => {
    rec('memoryTrashRestore', [name])
    const list = store.memoryTrash || []
    const i = list.findIndex((r) => String(r.file).split('/').pop() === String(name))
    if (i < 0) return { ok: false, error: 'not found' }
    const [hit] = list.splice(i, 1)
    ;(store.memory = store.memory || []).push(hit)
    return { ok: true }
  },
  memoryTrashPurge: (name) => {
    rec('memoryTrashPurge', [name])
    store.memoryTrash = (store.memoryTrash || []).filter((r) => String(r.file).split('/').pop() !== String(name))
    return { ok: true }
  },
  memorySetStatus: (file, status, reason, rejectReason) => {    rec('memorySetStatus', [file, status, reason || '', rejectReason || ''])
    cloneGuard('memorySetStatus', [file, status, reason || '', rejectReason || ''])
    const hit = (store.memory || []).find((r) => r.file === file)
    if (!hit) return { ok: false, error: 'not found' }
    if (status !== '有效' && status !== '已撤销' && status !== '待审批') {
      return { ok: false, error: '状态只能是 有效 / 已撤销 / 待审批' }
    }
    hit.status = status
    if (status === '已撤销' && reason) hit.approvalNote = String(reason)
    if (status === '已撤销') hit.rejectReason = String(rejectReason || '不值得记')
    store.memoryOverview = {
      total: (store.memory || []).length,
      effective: (store.memory || []).filter((r) => r.status === '有效').length,
      pending: (store.memory || []).filter((r) => r.status === '待审批').length,
      revoked: (store.memory || []).filter((r) => r.status === '已撤销').length,
      claims: (store.memory || []).length, legacy: 0, evidence: 0,
      pinned: (store.memory || []).filter((r) => r.pinned && r.status === '有效').length,
      coreChars: 0, coreBudget: 800,
      byType: {},
    }
    return { ok: true, file }
  },
  // 2026-11-20：批量改分类/标签/参数（不碰 claim/证据/状态）
  memoryBatchUpdate: (files, patch) => {
    rec('memoryBatchUpdate', [files, patch])
    cloneGuard('memoryBatchUpdate', [files, patch])
    const list = Array.isArray(files) ? files : []
    let updated = 0
    const failed = []
    for (const file of list) {
      const hit = (store.memory || []).find((r) => r.file === file)
      if (!hit) { failed.push({ file, error: 'not found' }); continue }
      if (patch && patch.type !== undefined) hit.type = patch.type
      if (patch && patch.project !== undefined) hit.project = memoryProjectId(patch.project)
      if (patch && patch.scope !== undefined) hit.scope = patch.scope
      if (patch && patch.tags !== undefined) hit.tags = Array.isArray(patch.tags) ? patch.tags.slice() : []
      if (patch && patch.importance !== undefined) hit.importance = patch.importance
      if (patch && patch.confidence !== undefined) hit.confidence = patch.confidence
      if (patch && patch.pinned !== undefined) hit.pinned = patch.pinned
      updated++
    }
    return { ok: failed.length === 0, updated, failed }
  },
  memoryNotifyPending: () => {
    rec('memoryNotifyPending')
    const ov = memOverview()
    return { ok: true, created: false, count: ov.pending, latest: ov.pendingLatest }
  },
  // 导入 / 一键整理（2026-11-20）：桩只记账 + 返回结果；真身落盘在 memory.ts
  memoryImport: (input) => {
    rec('memoryImport', [input])
    cloneGuard('memoryImport', [input])
    const id = 'mem-import-01'
    const file = 'memory/claims/mem-import-01.md'
    store.memory = store.memory || []
    if (!store.memory.some((r) => r.id === id)) {
      store.memory.push({
        id, type: '教训', scope: '', project: '', time: '2026-11-20T00:00:00+08:00',
        status: '待审批', impact: '', claim: '导入的', title: '导入的', summary: '导入的',
        confidence: 0.7, importance: 3, pinned: false, source: 'e2e 导入', evidence: '原文',
        why: '导入夹具：漏记会重复犯错', rejectReason: '', file, tags: [], legacy: false,
      })
    }
    store.memoryOverview = {
      total: store.memory.length,
      effective: store.memory.filter((r) => r.status === '有效').length,
      pending: store.memory.filter((r) => r.status === '待审批').length,
      revoked: store.memory.filter((r) => r.status === '已撤销').length,
      claims: store.memory.length, legacy: 0, evidence: 0,
      pinned: store.memory.filter((r) => r.pinned && r.status === '有效').length,
      coreChars: 0, coreBudget: 800, byType: {},
    }
    return { ok: true, imported: 1, skipped: 0, errors: [], files: [file] }
  },
  memoryOrganize: (input) => {
    rec('memoryOrganize', [input])
    cloneGuard('memoryOrganize', [input])
    return {
      ok: true, mode: 'handoff', count: 2,
      existing: 3, pending: 1, merges: 1, issues: ['mem-1 与 mem-2 疑似重复（100%）'],
      sources: [
        { id: 'log:demo', project: 'demo', title: '测试日志', text: '用户说：先读文件再改。' },
        { id: 'task:demo', project: '', title: '测试任务', text: '结论：先报路径。' },
      ],
      prompt: '[source: log:demo] 测试日志\n用户说：先读文件再改。\n\n## 已有记忆（3 条）\n- [mem-1] 教训：先读文件\n\n## 待审批（1 条）\n- [mem-2] 纪律：先报路径\n\n请用 memory_write 逐条写入；只能落待审批；确需更新用 supersedes。',
    }
  },
  memoryPendingInbox: () => {
    rec('memoryPendingInbox')
    const items = (store.memory || []).filter((r) => r.status === '待审批').map((r) => {
      const safe = !!(String(r.why || '').trim() && String(r.evidence || '').trim() && String(r.source || '').trim())
      return { ...r, safe, unsafeReasons: safe ? [] : ['缺“为什么值得记”'] }
    })
    return { ok: true, total: items.length, safeCount: items.filter((x) => x.safe).length, items }
  },
  memoryReviewDue: () => {
    rec('memoryReviewDue')
    return { ok: true, days: 180, total: 3, due: 0, unknownDate: 0, items: [] }
  },
  memoryReviewRenew: (file) => {
    rec('memoryReviewRenew', [file])
    return { ok: true, file, id: String(file || '').split('/').pop().replace(/\.md$/, '') }
  },
  memoryCleanupPlan: () => {
    rec('memoryCleanupPlan')
    const rows = (store.memory || []).slice()
    const applied = Array.isArray(store.memoryCleanupApplied) ? store.memoryCleanupApplied.slice() : []
    const effective = rows.filter((r) => r.status === '有效')
    const mk = (r, reason) => ({
      id: r.id, file: r.file, claim: r.claim, type: r.type, project: r.project || '',
      pinned: r.pinned === true, reason,
    })
    const obviousRows = effective.filter((r) =>
      /测试记忆|占位|测试条目/.test(String(r.claim || ''))
      || !String(r.claim || '').trim() || String(r.claim).trim().length < 10
      || !String(r.evidence || '').trim() || String(r.evidence).trim().length < 12)
    const obviousIds = new Set(obviousRows.map((r) => r.id))
    const rest = effective.filter((r) => !obviousIds.has(r.id))
    const keepRows = rest.filter((r) => r.pinned === true)
    const keepIds = new Set(keepRows.map((r) => r.id))
    const reviewRows = rest.filter((r) => !keepIds.has(r.id))
    const mkGroup = (key, label, rule, items, clusters) => ({
      key, label, rule, count: key === 'duplicate' ? items.length : items.length, items, clusters: clusters || [],
    })
    return {
      ok: true, total: effective.length, effective: effective.length,
      revokedTotal: rows.filter((r) => r.status === '已撤销').length,
      source: 'ai-overlay', appliedBatches: applied, rules: [],
      groups: {
        obvious: mkGroup('obvious', '明显该撤', '空泛/缺原文、测试占位、常识废话、一次性事件、已过时/已修复、错误结论（按规则命中，先看样例再确认）',
          obviousRows.map((r) => mk(r, '测试/占位记忆')), []),
        duplicate: mkGroup('duplicate', '重复可合并', '同类型、同作用域，句子覆盖度 ≥ 30% 的簇；合并保留最长原句，其余标已撤销并被合并，文件不删', [], []),
        review: mkGroup('review', '待核', '其余旧条目（尤其缺“为什么值得记”的）；先保留不动，等你逐条确认',
          reviewRows.map((r) => mk(r, '旧条目缺“为什么值得记”，保留待核')), []),
        keep: mkGroup('keep', '保留', '你钉住的条目，或带“为什么值得记”且证据充分的新条目；不动',
          keepRows.map((r) => mk(r, '你钉住的条目')), []),
      },
    }
  },
  memoryCleanupApply: (group) => {
    rec('memoryCleanupApply', [group])
    cloneGuard('memoryCleanupApply', [group])
    const batchId = 'clean-demo-01'
    const rows = (store.memory || []).filter((r) => r.status === '有效')
    const targets = group === 'obvious'
      ? rows.filter((r) => /测试记忆|占位|测试条目/.test(String(r.claim || '')))
      : []
    if (!targets.length) return { ok: false, error: group === 'obvious' ? '明显该撤这一组没有条目' : '重复可合并这一组没有条目' }
    store.memoryCleanupBackup = targets.map((r) => ({ id: r.id, status: r.status }))
    for (const r of targets) {
      r.status = '已撤销'
      r.rejectReason = '不值得记'
      r.approvalNote = '存量清理：明显该撤（测试/占位记忆）'
    }
    store.memoryCleanupApplied = (store.memoryCleanupApplied || []).concat([
      { batchId, at: new Date().toISOString(), group, count: targets.length, merged: 0 },
    ])
    return { ok: true, batchId, group, count: targets.length, changed: targets.length, merged: [], clusters: 0 }
  },
  memoryCleanupUndo: (batchId) => {
    rec('memoryCleanupUndo', [batchId])
    cloneGuard('memoryCleanupUndo', [batchId])
    store.memoryCleanupApplied = (store.memoryCleanupApplied || []).filter((x) => x.batchId !== batchId)
    const backup = Array.isArray(store.memoryCleanupBackup) ? store.memoryCleanupBackup : []
    for (const b of backup) {
      const hit = (store.memory || []).find((r) => r.id === b.id)
      if (hit) hit.status = b.status
    }
    store.memoryCleanupBackup = []
    return { ok: true, batchId, restored: backup.length }
  },

  /**
   * 真退出（2026-11-17 · 卡 p0-1「不同意并退出」永远退不掉）。
   *
   * ⚠ 假桩必须记一笔 —— 这是这条修复**唯一**能被断言的方式：
   *   真退出会杀掉进程，e2e 里不可能真退；能验的只有"点『不同意』时到底走了哪条路"。
   *   走 `window.close()` = 被主进程防抖成 hide = 退不掉（这就是原 bug）。
   *   所以断言要问的是：`quitForReal` 有没有被调用（而不是 window.close 有没有被调用）。
   */
  quitForReal: () => {
    rec('quitForReal')
    return { ok: true }
  },

  ideasAdd: (text, opts) => {
    rec('ideasAdd', [text, opts || null])
    const t = String(text || '').trim()
    if (!t) return { ok: false, error: '念头是空的 —— 写一句再存' }
    const project = String((opts && opts.project) || '').trim()
    const dup = store.ideas.find((i) => i.status === '刚记下' && i.text.trim() === t && String(i.project || '') === project)
    if (dup) return { ok: true, idea: JSON.parse(JSON.stringify(dup)), duplicate: true }
    const now = new Date().toISOString()
    const idea = {
      id: nextId('idea'), text: t, status: '刚记下', note: '', project, shapeId: '',
      createdAt: now, updatedAt: now, signedAt: '', discardedAt: '', planError: '',
    }
    store.ideas.push(idea)
    return { ok: true, idea: JSON.parse(JSON.stringify(idea)), duplicate: false }
  },
  ideasSetProject: (id, project) => {
    rec('ideasSetProject', [id, project])
    const i = store.ideas.find((x) => x.id === id)
    if (!i) return { ok: false, error: '没有这条想法（可能已经删了）' }
    i.project = String(project || '').trim()
    i.updatedAt = new Date().toISOString()
    return { ok: true, idea: JSON.parse(JSON.stringify(i)) }
  },
  /** 2026-12-20（想法页重做）：就地改文字 —— 真主进程有 ideas:updateText，假桩照同一形状。 */
  ideasUpdateText: (id, text) => {
    rec('ideasUpdateText', [id, text])
    const t = String(text || '').trim()
    if (!t) return { ok: false, error: '内容不能清空 —— 想删就删这条' }
    const i = store.ideas.find((x) => x.id === id)
    if (!i) return { ok: false, error: '没有这条想法（可能已经删了）' }
    i.text = t
    i.updatedAt = new Date().toISOString()
    return { ok: true, idea: JSON.parse(JSON.stringify(i)) }
  },
  /** 发起 / 继续筹划：落一条筹划记录（假 store），想法置 筹划中 */
  ideasStartShape: (id) => {
    rec('ideasStartShape', [id])
    const i = store.ideas.find((x) => x.id === id)
    if (!i) return { ok: false, error: '没有这条想法（可能已经删了）' }
    if (i.status === '已签收') return { ok: false, error: '这条已经签收了' }
    if (i.status === '丢弃') return { ok: false, error: '这条已经丢弃了；想要就重新记一条' }
    if (i.shapeId) {
      const row = (store.shapes || []).find((x) => x.id === i.shapeId)
      if (row) return { ok: true, idea: JSON.parse(JSON.stringify(i)), shapeId: i.shapeId, created: false }
    }
    const at = new Date().toISOString()
    const sid = 'sh-mock-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 6)
    if (!Array.isArray(store.shapes)) store.shapes = []
    store.shapes.unshift({
      version: 1, id: sid, title: i.text, idea: i.text, status: 'draft', createdAt: at, updatedAt: at,
      project: '', sessionId: '', rounds: [], rejected: [], open: [], doc: null, sheet: null, sources: [],
    })
    i.shapeId = sid
    i.status = '筹划中'
    i.planError = ''
    i.updatedAt = at
    return { ok: true, idea: JSON.parse(JSON.stringify(i)), shapeId: sid, created: true }
  },
  ideasPlanResult: (id, ok, error) => {
    rec('ideasPlanResult', [id, ok, error])
    const i = store.ideas.find((x) => x.id === id)
    if (!i) return { ok: false, error: '没有这条想法' }
    i.planError = ok ? '' : String(error || '筹划分单没发出去')
    i.updatedAt = new Date().toISOString()
    return { ok: true, idea: JSON.parse(JSON.stringify(i)) }
  },
  ideasSign: (id) => {
    rec('ideasSign', [id])
    const i = store.ideas.find((x) => x.id === id)
    if (!i) return { ok: false, error: '没有这条想法（可能已经删了）' }
    if (i.status === '已签收') return { ok: true, idea: JSON.parse(JSON.stringify(i)), shapeStatus: 'signed' }
    if (!i.shapeId) return { ok: false, error: '这条想法还没有筹划稿 —— 先点“发起筹划”' }
    const row = i.shapeId === 'sh-demo-idea'
      ? SHAPE_DEMO_IDEA
      : (store.shapes || []).find((x) => x.id === i.shapeId)
    if (!row) return { ok: false, error: '对应的筹划记录找不到了' }
    if (!row.doc || !row.sheet || row.status === 'draft' || row.status === 'talking') {
      return { ok: false, error: '筹划还没出稿 —— 先在 DSH 里聊到说“行了”，出稿后才能签收' }
    }
    if (row.status === 'ready') row.status = 'signed'
    i.status = '已签收'
    i.signedAt = new Date().toISOString()
    i.updatedAt = i.signedAt
    return { ok: true, idea: JSON.parse(JSON.stringify(i)), shapeStatus: String(row.status || 'signed') }
  },
  ideasShape: (id) => {
    rec('ideasShape', [id])
    const i = store.ideas.find((x) => x.id === id)
    if (!i) return { ok: false, error: '没有这条想法（可能已经删了）' }
    if (!i.shapeId) return { ok: false, error: '这条想法还没发起筹划' }
    const row = i.shapeId === 'sh-demo-idea'
      ? SHAPE_DEMO_IDEA
      : (store.shapes || []).find((x) => x.id === i.shapeId)
    if (!row) return { ok: false, error: '对应的筹划记录找不到了' }
    return { ok: true, record: shapeCopy(row), relPath: 'task-data/筹划/' + row.id + '.json' }
  },
  ideasDiscard: (id) => {
    rec('ideasDiscard', [id])
    const i = store.ideas.find((x) => x.id === id)
    if (!i) return { ok: false, error: '没有这条想法（可能已经删了）' }
    if (i.status === '已签收') return { ok: false, error: '这条已经签收了 —— 不能再丢弃' }
    const before = JSON.parse(JSON.stringify(i))
    i.status = '丢弃'
    i.discardedAt = new Date().toISOString()
    i.updatedAt = i.discardedAt
    return { ok: true, idea: JSON.parse(JSON.stringify(i)), before }
  },
  ideasDelete: (id) => {
    rec('ideasDelete', [id])
    const idx = store.ideas.findIndex((x) => x.id === id)
    if (idx < 0) return { ok: false, error: '没有这条想法（可能已经删了）' }
    const removed = store.ideas.splice(idx, 1)[0]
    return { ok: true, removed: JSON.parse(JSON.stringify(removed)) }
  },
  ideasRestore: (idea) => {
    rec('ideasRestore', [idea])
    if (!idea || !idea.id) return { ok: false, error: '没有可恢复的内容' }
    if (store.ideas.some((x) => x.id === idea.id)) return { ok: false, error: '这条已经回来了' }
    store.ideas.push(JSON.parse(JSON.stringify(idea)))
    return { ok: true, idea: JSON.parse(JSON.stringify(idea)) }
  },
  ideasHealth: () => { rec('ideasHealth'); return { ok: true, path: '', lastError: null } },

  // ── 日志 ───────────────────────────────────────────────────────
  // 与主进程 listLogs 一致：置顶优先（桩不排序的话，渲染层那条排序断言等于在测假数据）
  /**
   * 日志列表（2026-10-23 补：记账 + 真按 filter 过滤）。
   * ⚠ 此前是 `() => store.logs.slice()` —— **不看 filter 也不记账**，于是
   *   “搜索框里打的词到底有没有进 IPC”“项目/Agent/日期筛选有没有生效”全都验不到：
   *   界面能打字、能选下拉，但传了什么完全看不见（第 11 块拆分时这里正是最容易坏的地方）。
   *   过滤语义照抄主进程 main/services/logs.ts:listLogs（query 命中标题/正文/下一步/项目）。
   */
  logsList: (filter) => {
    rec('logsList', [filter])
    const f = filter || {}
    const q = String(f.query || '').trim().toLowerCase()
    const hit = (s) => String(s || '').toLowerCase().includes(q)
    let rows = (store.logs || []).filter((l) => {
      if (f.project && l.project !== f.project) return false
      if (f.status && l.status !== f.status) return false
      if (f.agent && l.agentName !== f.agent) return false
      const d = String(l.logDate || l.created || '').slice(0, 10)
      if (f.dateFrom && d < f.dateFrom) return false
      if (f.dateTo && d > f.dateTo) return false
      if (q && !(hit(l.title) || hit(l.content) || hit(l.nextSteps) || hit(l.project))) return false
      return true
    })
    rows = rows.slice().sort((a, b) => (b.pinned ? 1 : 0) - (a.pinned ? 1 : 0))
    return rows
  },
  logsCreate: (title, project, content, taskId, extra) => {
    rec('logsCreate', [title, project, content, taskId, extra])
    const l = { id: nextId('log'), title, project, content, taskId, status: 'active', created: new Date().toISOString(),
      ...(extra && extra.priority ? { priority: extra.priority } : {}),
      // 卡 004：来源链随 extra 落到夹具上，防重断言才验得到真路径
      ...(extra && extra.fromTodo ? { fromTodo: extra.fromTodo } : {}),
      ...(extra && extra.fromShape ? { fromShape: extra.fromShape } : {}),
      ...(extra && extra.continueFrom ? { continueFrom: extra.continueFrom } : {}),
      ...(extra && extra.nextSteps ? { nextSteps: extra.nextSteps } : {}),
      ...(extra && extra.agentName ? { agentName: extra.agentName } : {}) }
    store.logs.push(l)
    return ok({ log: l, data: l })
  },
  // 2026-10-09：把真实语义搬进桩 —— 真后端 logs.ts:495 拒改非 active 日志，
  // 桩此前无条件 ok() = 桩-现实漂移（批量优先级的“跳过 N 条”会永远测不到）。
  logsUpdate: (id, updates) => {
    rec('logsUpdate', [id, updates])
    const l = (store.logs || []).find(x => x.id === id)
    if (!l) return { ok: false, error: '日志不存在' }
    if (l.status !== 'active') return { ok: false, error: `日志状态为 ${l.status}，无法编辑` }
    Object.assign(l, updates)
    return ok()
  },
  // 2026-10-17：桩此前是 `() => ok()` —— 既不记账也不动状态，于是“保存并完成 = 先
  // logsUpdate 再 logsComplete”这类**顺序断言恒红**（调用都发生了，桩看不见）。
  // 按真后端 logs.ts 语义补：记账 + 状态置“完成”。
  logsComplete: (id, payload) => {
    rec('logsComplete', [id, payload])
    const l = (store.logs || []).find(x => x.id === id)
    // ⚠ 2026-10-21：这里原写 `l.status = '完成'` —— 真后端是 `'completed'`（logs.ts:659）。
    //   桩的错值和界面的 `status !== 'completed'` 判据对不上，于是"完成后卡片变成什么样"
    //   在无头断言里永远验不出来（假绿）。改用真值，并补上 completed 时间戳。
    if (l) { l.status = 'completed'; l.completed = new Date().toISOString(); l.running = false }
    return ok()
  },
  // 2026-10-09：真后端 archiveLog 会把 status 置 archived，桩此前无条件 ok() 不动状态
  // （“转换后源日志进了已归档分区”这种断言会恒绿假过）—— 搬真实语义进桩。
  logsArchive: (id) => {
    rec('logsArchive', [id])
    const l = (store.logs || []).find(x => x.id === id)
    if (l) l.status = 'archived'
    return ok()
  },
  logsDestroy: (id) => { rec('logsDestroy', [id]); store.logs = store.logs.filter(x => x.id !== id); return ok() },
  // 卡 037：置顶 / 改归属。2026-09-28：reopen = 撤销完成/归档 → 待处理（**不再等于进行中**）
  logsReopen: (id) => {
    rec('logsReopen', [id])
    const l = store.logs.find(x => x.id === id)
    if (l) { l.status = 'active'; l.completed = null; l.running = false }
    return ok({ log: l })
  },
  // 2026-09-28 用户第 2 条：“进行中”是手动开关，唯一写入路径
  // 2026-11-01：同步真后端的"退回上一格"语义（已完成/已归档点开再撤销要回原格，不是待处理）
  logsSetRunning: (id, running) => {
    rec('logsSetRunning', [id, running])
    const l = store.logs.find(x => x.id === id)
    if (!l) return { ok: false, error: '日志不存在' }
    if (running) {
      if (l.status !== 'active') { l.runningFrom = l.status; l.status = 'active' }
    } else if (l.status === 'active' && l.runningFrom) {
      l.status = l.runningFrom
      l.runningFrom = undefined
    }
    l.running = !!running
    return ok({ log: l })
  },
  // ── 主日志 + 附属日志（2026-10-30 暮雨第 4 条）──────────────────────
  // 桩按真后端语义：关系只存在主日志的 attached 上；全组动作跳过完成/归档。
  logsSetAttached: (mainId, ids) => {
    cloneGuard('logsSetAttached', [mainId, ids])
    rec('logsSetAttached', [mainId, ids])
    const main = store.logs.find(x => x.id === mainId)
    if (!main) return { ok: false, error: '主日志不存在' }
    const want = (Array.isArray(ids) ? ids : []).map(String).filter((x) => x && x !== mainId)
    main.attached = Array.from(new Set(want))
    return ok({ data: main })
  },
  logsGroupRunning: (mainId, running) => {
    rec('logsGroupRunning', [mainId, running])
    const main = store.logs.find(x => x.id === mainId)
    if (!main) return { ok: false, error: '主日志不存在' }
    const ids = [main.id, ...(main.attached || [])]
    const changed = []
    const skipped = []
    for (const id of ids) {
      const l = store.logs.find(x => x.id === id)
      if (!l || l.status !== 'active' || !!l.running === !!running) { skipped.push(id); continue }
      l.running = !!running
      changed.push(id)
    }
    return ok({ changed, skipped })
  },
  logsGroupComplete: (mainId, retainDays, note) => {
    rec('logsGroupComplete', [mainId, retainDays, note])
    const main = store.logs.find(x => x.id === mainId)
    if (!main) return { ok: false, error: '主日志不存在' }
    const ids = [main.id, ...(main.attached || [])]
    const changed = []
    const skipped = []
    for (const id of ids) {
      const l = store.logs.find(x => x.id === id)
      if (!l || l.status === 'completed' || l.status === 'archived') { skipped.push(id); continue }
      l.status = 'completed'; l.running = false; l.completed = new Date().toISOString(); l.retainDays = retainDays
      changed.push(id)
    }
    return ok({ changed, skipped })
  },
  logsStateSnapshot: (id) => {
    rec('logsStateSnapshot', [id])
    const l = store.logs.find(x => x.id === id)
    if (!l) return { ok: false, error: '日志不存在' }
    return ok({
      status: l.status, running: !!l.running,
      runningFrom: l.runningFrom || null,
      completed: l.completed || null, retainDays: l.retainDays ?? null,
      retainUntil: l.retainUntil || null, note: l.note || '', archiveNote: l.archiveNote || '',
    })
  },
  logsRestoreState: (id, snap) => {
    rec('logsRestoreState', [id, snap])
    const l = store.logs.find(x => x.id === id)
    if (!l) return { ok: false, error: '日志不存在' }
    Object.assign(l, snap || {})
    return ok({ data: l })
  },
  logsSetPinned: (id, pinned) => {
    rec('logsSetPinned', [id, pinned])
    const l = store.logs.find(x => x.id === id)
    if (!l) return { ok: false, error: '日志不存在' }
    l.pinned = !!pinned
    return ok({ log: l })
  },
  logsSetProject: (id, project) => {
    rec('logsSetProject', [id, project])
    const l = store.logs.find(x => x.id === id)
    if (!l) return { ok: false, error: '日志不存在' }
    l.project = project
    return ok({ log: l })
  },
  /**
   * 清理超期日志（2026-10-23 补夹具）：主进程返回**被归档的日志 id 数组**
   * （main/services/logs.ts:878 `cleanupLogs(): string[]`），界面按 `length` 说
   * “已将 N 条超期日志标为“已归档””。
   * ⚠ 此前桩恒返回空数组 → 那句话里的 N 永远是 0，界面只会说“没有超期日志”，
   *   于是“真清理到东西之后文案对不对”这一支从没被验过。
   */
  logsCleanup: () => { rec('logsCleanup'); return ['log-old-a', 'log-old-b'] },
  // 2026-10-13 暮雨第 2 条：按日期批量清理“已归档”日志（软删）。
  // 桩与真后端同形：dryRun 只报命中、**不改 store**；非 dryRun 才把命中项移出。
  logsPurgeArchived: (beforeDate, opts) => {
    rec('logsPurgeArchived', [beforeDate, opts])
    const dryRun = !!(opts && opts.dryRun)
    const cut = String(beforeDate || '').slice(0, 10)
    const hit = (store.logs || []).filter(l => l.status === 'archived' && String(l.created || '').slice(0, 10) < cut)
    const ids = hit.map(l => l.id)
    const titles = hit.map(l => l.title || '')
    if (dryRun) return { ok: true, dryRun: true, count: ids.length, ids, titles }
    if (!ids.length) return { ok: true, dryRun: false, count: 0, ids: [], titles: [] }
    store.logs = (store.logs || []).filter(l => !ids.includes(l.id))
    return { ok: true, dryRun: false, count: ids.length, ids, titles, trashDir: 'mock/.trash' }
  },
  // ── 附件（2026-10-01 卡 036）：假 preload 返回与真 IPC 同形的 { ok, data } ──
  // ⚠ 2026-10-29：这三个入口此前**根本没登记**（`logsPickFiles` / `logsAttachData` 缺，
  //   `logsAttachFiles` 也不收 sources）——
  //   于是“新建日志时先选附件、保存时一起挂上”这条链路在无头断言里**从未被跑过**，
  //   真机上“创建日志 + 粘贴图 → 保存永远失败”就这么漏过去了。
  //   现在按真 preload 的签名登记，并给每条**都加 cloneGuard**（真实机第一跳语义）。
  logsPickFiles: () => {
    rec('logsPickFiles')
    return { ok: true, paths: ['C:/fake/截图A.png'] }
  },
  logsAttachFiles: (id, sources) => {
    cloneGuard('logsAttachFiles', [id, sources])
    rec('logsAttachFiles', [id, sources])
    const row = (store.logs || []).find(x => x.id === id)
    if (!row) return { ok: false, error: '日志不存在' }
    // 真实现是主进程弹系统框（sources 为空时）或直接复制这批路径（有 sources 时）；
    // 桩两种都走“追加条目”，并**如实记下调用方给了几个 sources**，供断言对账。
    const n = Array.isArray(sources) && sources.length ? sources.length : 1
    const add = Array.from({ length: n }, (_, i) =>
      `docs/执行日志/_attachments/${id}/新添加_${(row.attachments || []).length + i + 1}.png`)
    row.attachments = [...(row.attachments || []), ...add]
    return { ok: true, data: { ...row }, added: add.length }
  },
  logsAttachData: (id, items) => {
    cloneGuard('logsAttachData', [id, items])
    rec('logsAttachData', [id, items])
    const row = (store.logs || []).find(x => x.id === id)
    if (!row) return { ok: false, error: '日志不存在' }
    const list = Array.isArray(items) ? items : []
    const add = list.map((it, i) =>
      `docs/执行日志/_attachments/${id}/${String((it && it.name) || '粘贴')}_${(row.attachments || []).length + i + 1}.png`)
    row.attachments = [...(row.attachments || []), ...add]
    return { ok: true, data: { ...row }, added: add.length, skipped: [] }
  },
  // 2026-10-29：这两个此前**完全没登记** —— 单条“📋 复制”与新的“⧉ 开工单”在无头断言里都是死通道。
  // 桩只负责**记账 + 返回可辨认的文本**；真正的拼接语义（主日志在前、副日志标“并行”）
  // 由 e2e-mcp-logs 跑真 services/logs.injectLogs 验 —— 桩里再实现一遍就等于自欺。
  // 点系统通知回到对象（2026-10-29）：真通道是主进程 webContents.send('notify:focus')。
  // 桩负责订阅 + 提供 __fcTest.emitNotifyFocus 供断言手动喂一条。
  onNotifyFocus: (cb) => {
    rec('onNotifyFocus')
    store.notifySubs = store.notifySubs || []
    store.notifySubs.push(cb)
    return () => { store.notifySubs = (store.notifySubs || []).filter(x => x !== cb) }
  },
  logsInject: (id) => {
    cloneGuard('logsInject', [id])
    rec('logsInject', [id])
    const row = (store.logs || []).find(x => x.id === id)
    if (!row) return null
    return 'mock-log:' + id + ':' + String(row.content || '')
  },
  logsInjectMany: (ids) => {
    cloneGuard('logsInjectMany', [ids])
    rec('logsInjectMany', [ids])
    const list = Array.isArray(ids) ? ids.map(String) : []
    const rows = list.map(id => (store.logs || []).find(x => x.id === id)).filter(Boolean)
    if (!rows.length) return { text: '', found: [], missing: list }
    return {
      text: 'mock-bundle ' + list.join(' + '),
      found: rows.map(r => r.id),
      missing: list.filter(id => !rows.some(r => r.id === id)),
    }
  },
  logsDetachAttachment: (id, rel) => {
    rec('logsDetachAttachment', [id, rel])
    const row = (store.logs || []).find(x => x.id === id)
    if (!row) return { ok: false, error: '日志不存在' }
    row.attachments = (row.attachments || []).filter(x => x !== rel)
    return { ok: true, data: { ...row } }
  },
  logsAttachmentData: () => ({
    ok: true,
    // 1×1 透明 PNG，够断言“img 的 src 真是 data:image/png”
    data: { mime: 'image/png', dataUrl: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAAC0lEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', name: 'x.png' },
  }),
  logsOpenAttachment: (rel) => {
    rec('logsOpenAttachment', [rel])
    // 2026-10-30 白屏事故：可执行/安装包不直接运行，只返回"去文件夹里定位"
    if (/\.(exe|msi|bat|cmd|ps1|lnk|scr|jar)$/i.test(String(rel || ''))) {
      return { ok: false, needsReveal: true, ext: '.exe', error: '“Fangcun-Setup.exe”是可执行 / 安装文件，方寸不会直接运行它', hint: '请先在文件夹中定位，确认来源后再双击。' }
    }
    return { ok: true }
  },
  // 可执行附件不直接运行，只定位（2026-10-30 白屏事故）
  logsRevealAttachment: (rel) => { rec('logsRevealAttachment', [rel]); return { ok: true, path: 'C:/mock/' + rel } },
  // 自仓启动同步状态（2026-10-21 · W1-1C）：真主进程启动时跑完 git pull 后给结果，
  // 桩默认“已是最新”；断言用 __fcTest.setSelfSync() 换成“待同步”再看界面说没说真话。
  // 项目路线文档实况（2026-10-21 · W1-批次 2）：真主进程读仓库 README/ROADMAP + 最近 docs 变更。
  // 桩给一份“两份文档都在 + 一条 docs 提交”的常态；断言用 __fcTest.setProjectDocs() 换形态。
  projectDocs: (projectId) => {
    rec('projectDocs', [projectId])
    return store.projectDocs || {
      ok: true, repo: 'E:/CODE/mock/demo', cached: false, readAt: '2026-10-21T00:00:00.000Z', note: '',
      readme: {
        rel: 'README.md', title: '演示项目', bytes: 1024, mtime: '2026-10-19T00:00:00.000Z',
        excerpt: '一个用来跑断言的演示项目，README 默认显示两行摘要。第二段也进摘要，因为它常常才是有信息量的那句。',
        more: '一个用来跑断言的演示项目，README 默认显示两行摘要。第二段也进摘要，因为它常常才是有信息量的那句。展开之后还能看到第三段与第四段的内容，用来验证点开确实读到了 more。',
      },
      roadmap: {
        rel: 'docs/ROADMAP.md', title: '路线图', bytes: 2048, mtime: '2026-10-20T00:00:00.000Z',
        excerpt: '下一步：把看板分组做成可折叠的分区头。',
        more: '下一步：把看板分组做成可折叠的分区头。再往后：把 15074 行拆成组件。',
      },
      docsCommits: [{ hash: 'abc1234', date: '2026-10-20', subject: 'docs: 补 W1 施工单', files: ['docs/方寸-W1地基施工单.md'] }],
    }
  },
  selfSyncStatus: () => {
    rec('selfSyncStatus')
    return store.selfSync || { state: 'ok', at: '2026-10-21T00:00:00.000Z', message: '已是最新', repo: 'C:/mock/repo' }
  },
  logsForTask: (taskId) => {
    rec('logsForTask', [taskId])
    // 2026-10-21：此前恒返回 `[]` —— “任务详情的关联日志”那块在无头断言里是**死的**
    // （连"完成后这里有没有撤销按钮"都验不了）。按真后端语义补：按 taskIds 过滤。
    // ⚠ 真后端返回的是**数组本身**（不是 {ok:...}），桩必须同形状。
    return (store.logs || []).filter(l => (l.taskIds || []).indexOf(taskId) >= 0)
  },

  // ── 剪贴板（渲染层复制一律走主进程通道，见 shared/clipboard.ts ①）─────
  clipboardWriteText: (text) => { rec('clipboardWriteText', [text]); return ok() },

  // ── 开工简报（2026-11-16 · 治病① 的入口）─────────────────────────────
  // ⚠ 桩必须与真后端**同形状**：真身返回 { ok, project, markdown, bytes, budget, overBudget }。
  //   这里故意给一份**带「算不出」的**简报 —— 因为渲染层那条"别拿空白当结论"的
  //   toast 只有在算不出时才出现，给一份全好的简报等于那条断言永远测不到。
  brief: (projectId) => {
    rec('brief', [projectId])
    return ok({
      ok: true,
      project: projectId,
      markdown: '# 开工简报 · ' + projectId + '\n\n## ① 上次做到哪\n\n- **算不出**：没有日志\n',
      bytes: 1200,
      budget: 8192,
      overBudget: false,
    })
  },

  // ── 技能安装专区（2026-09-26 卡 038）────────────────────────────
  // 一条已装（最新）+ 一条未装，正好把两种状态文案都覆盖
  skillsCheck: () => {
    rec('skillsCheck')
    return ok({
      targetId: 'hermes', targetName: 'Hermes', needsInstall: false,
      skills: [{ name: 'fangcun-bridge', installed: true, outdated: false, hash: 'abc' }],
    })
  },
  skillsInstall: () => { rec('skillsInstall'); return ok({ installed: ['fangcun-bridge'], skipped: [], errors: [] }) },
  // ── 问卷（2026-11-05）：吃 agent 写的 md，弹窗里答，批准后落决策卡 ──
  questionnaireList: () => {
    rec('questionnaireList')
    return {
      ok: true,
      dir: 'C:/mock/task-data/questionnaires',
      decks: [
        { deck: '司天-宪法层', title: '司天问卷·宪法层（2026-11-04）', layer: '宪法层', total: 3, answered: 0, approved: false, project: 'sitian', ageDays: 2, refCount: 0 },
        // 2026-12-17：夹具补“历史已答卷 + 今天刚答的 1217 卷”——真数据 95 卷已答时，
        // 按卷名倒序会把新答的埋在 80 位（用户“没看见问卷”）；按最近处理倒序后它应在首屏第一行。
        ...Array.from({ length: 12 }, (_, i) => ({
          deck: `旧答-${String(i + 1).padStart(2, '0')}-20261210`,
          title: `旧已答卷 ${i + 1}`,
          total: 2, answered: 2, approved: true, project: 'sitian',
          approvedAt: `2026-12-${String(10 - Math.floor(i / 3)).padStart(2, '0')}T00:00:00.000Z`,
          ageDays: 10, refCount: 0,
        })),
        { deck: '1217-规划收尾-砍做选择', title: '规划收尾：该砍哪批旧卡 / 下一件先做哪个（2026-12-17）', total: 2, answered: 2, approved: true, project: 'fangcun-base', approvedAt: '2026-12-17T07:09:34.883Z', ageDays: 0, refCount: 0 },
        { deck: '墨坊-宪法层', title: '墨坊问卷·宪法层（2026-11-04）', layer: '宪法层', total: 2, answered: 2, approved: true, project: 'ronghua', approvedAt: '2026-11-04T00:00:00.000Z', ageDays: 40, refCount: 0 },
      ],
    }
  },
  // ── 问卷管理（2026-11-11）：搜索 / 归档候选 / 归档 / 取消归档 ────────────
  // 假 preload 必须同步登记（记忆第 7 次）：漏一个，界面上那条路就只会吐一句 toast，
  // 断言测到的其实是“被 try/catch 吞掉”。
  questionnaireSearch: (query, opts) => {
    rec('questionnaireSearch', [query || '', opts || null])
    const q = String(query || '').trim()
    const all = [
      { deck: '司天-宪法层', title: '司天问卷·宪法层（2026-11-04）', layer: '宪法层', total: 3, answered: 0, approved: false, project: 'sitian' },
      { deck: '墨坊-宪法层', title: '墨坊问卷·宪法层（2026-11-04）', layer: '宪法层', total: 2, answered: 2, approved: true, project: 'ronghua' },
    ]
    const hits = {}
    const decks = all.filter((d) => {
      const where = []
      if (d.deck.indexOf(q) >= 0 || d.title.indexOf(q) >= 0) where.push('卷名')
      if (d.project.indexOf(q) >= 0) where.push('项目')
      // 题面命中：墨坊那卷的 M1 问的是“稿子形态”，搜“稿”要能命中题面
      if (q === '稿' && d.deck === '墨坊-宪法层') where.push('题面 M1')
      if (!where.length) return false
      hits[d.deck] = where
      return true
    })
    return { ok: true, decks: q ? decks : all, hits, scanned: all.length }
  },
  questionnaireArchivable: (days) => {
    rec('questionnaireArchivable', [days])
    // 夹具：墨坊那卷已批准 40 天、无卡引用 → 够格归入历史卷
    return {
      ok: true, days: Number(days) || 30,
      decks: [{ deck: '墨坊-宪法层', title: '墨坊问卷·宪法层（2026-11-04）', approved: true, ageDays: 40, refCount: 0 }],
      blocked: [],
    }
  },
  questionnaireArchive: (deck, reason) => {
    rec('questionnaireArchive', [deck || '', reason || ''])
    return { ok: true, deck }
  },
  questionnaireUnarchive: (deck) => {
    rec('questionnaireUnarchive', [deck || ''])
    return { ok: true, deck }
  },
  // 题库 ↔ 卷 ↔ 卡 关系视图（0.7.0 P11）：夹具给三条能对上账的关系行
  questionnaireBankRelations: (project) => {
    rec('questionnaireBankRelations', [project || ''])
    return {
      ok: true,
      rows: [
        {
          id: 'Q001', ask: '验收线要不要写进卡里？', status: '已答', project: project || 'sitian',
          line: '每张卡的验收清单非空', fingerprint: 'aaaa1111',
          sources: [{ deck: '司天-宪法层', qid: 'S1', status: '已批准', answered: true,
            delivered: [{ cardId: 'task-demo-1', date: '2026-11-01', passed: true }] }],
          cards: ['task-demo-1'], notes: [],
        },
        {
          id: 'Q002', ask: '备份要不要做恢复演练？', status: '已答', project: project || 'sitian',
          line: '每季度一次恢复演练并留证据', fingerprint: 'bbbb2222',
          sources: [{ deck: '司天-宪法层', qid: 'S2', status: '已批准', answered: true, delivered: [] }],
          cards: [], notes: ['答案都在，但还没有卡带着这条验收线'],
        },
        {
          id: 'Q003', ask: '多项目优先级谁说了算？', status: '待答', project: project || 'sitian',
          line: '', fingerprint: 'cccc3333', sources: [], cards: [],
          notes: ['没有卷问过它（题在库里，卷已删或从未出卷）'],
        },
      ],
      stats: { questions: 3, withDeck: 2, withCard: 1, orphan: 1, answeredNoCard: 1 },
    }
  },
  questionnaireBatchAction: (input) => {
    rec('questionnaireBatchAction', [input && input.action ? input.action : '', (input && input.decks) || []])
    cloneGuard('questionnaireBatchAction', [input])
    const decks = (input && input.decks) || []
    // 夹具故意留一卷“卷面坏掉”：批量里它必须失败并被点名，其余照做
    const bad = decks.filter((d) => String(d).indexOf('坏') >= 0)
    return {
      ok: bad.length === 0,
      action: input && input.action === 'void' ? 'void' : 'archive',
      done: decks.filter((d) => bad.indexOf(d) < 0),
      failed: bad.map((d) => ({ deck: d, error: '卷面解析不出题（坏卷）' })),
      note: bad.length ? `逐卷走同一条通道：成功 1 卷、失败 ${bad.length} 卷` : '逐卷走同一条通道：全部处理完成',
    }
  },
  // 结论集收敛进度（P8 · D-064）：夹具给一句“未收敛”，让界面那行有东西可验
  questionnaireConvergence: (deck) => {
    rec('questionnaireConvergence', [deck || ''])
    return {
      summary: '未收敛：连续不变 1/3（本轮新增 0 / 减少 0 / 共 12 条）',
      need: 3, project: 'sitian',
      snapshot: { algo: 1, project: 'sitian', streak: 1, lastAdded: 0, lastRemoved: 0, total: 12, fps: [] },
    }
  },
  questionnaireGet: (deck) => {
    rec('questionnaireGet', [deck])
    if (!store.qnApproved) store.qnApproved = {}
    const approvedAt = store.qnApproved[deck] || ''
    // 规划页内联问答（2026-12-11）：演示卷 2 题，1 已答 / 1 未答。
    if (deck === '1211-demo') {
      const demoAnswers = store.planningDemoAnswers || { q1: { kind: 'pick', k: 'A' } }
      return {
        ok: true, deck, path: 'C:/mock/task-data/questionnaires/1211-demo.md',
        approvedAt: '',
        answers: JSON.parse(JSON.stringify(demoAnswers)),
        parsed: {
          title: '演示卷', layer: '', boundary: '', lookTable: [], parked: [], parkedHead: [],
          questions: [
            {
              id: 'q1', nav: '先做哪块', ask: '先做哪一块？',
              options: [{ k: 'A', t: '规划页', d: '先把讨论页跑通' }, { k: 'B', t: '记忆页', d: '先补项目记忆' }],
              src: '', line: '', look: '', prefilled: false, prefilledNote: '',
            },
            {
              id: 'q2', nav: '验收线', ask: '这一轮怎么算做完？',
              options: [{ k: 'A', t: '渲染层绿', d: '截图 + 断言' }, { k: 'B', t: '真机绿', d: '装上看过' }],
              src: '', line: '', look: '', prefilled: false, prefilledNote: '',
            },
          ],
        },
      }
    }
    // 第二卷：只有 1 题、没有反问 —— 用来验“反问清零后才给『生成施工单』”那个分支。
    // 没有它的话，那个按钮在测试里永远点到不到（只验了“有反问”一侧 = 半条断言）。
    if (deck === '墨坊-宪法层') {
      return {
        ok: true, deck, path: 'C:/mock/task-data/questionnaires/墨坊-宪法层.md',
        approvedAt: '2026-11-05T10:00:00.000Z',
        answers: {},
        parsed: {
          title: '墨坊问卷·宪法层（2026-11-04）', layer: '宪法层',
          boundary: '给暮雨答', lookTable: [], parked: [], parkedHead: [],
          questions: [{
            id: 'M1', nav: '稿子形态', ask: '墨坊先做哪一种稿？',
            options: [
              { k: 'A', t: '长文', d: '一次成篇' },
              { k: 'B', t: '短帖', d: '快速出稿' },
            ],
            src: 'M1 原话', line: '不带形态标签的稿子一律打回',
            look: '', prefilled: false, prefilledNote: '',
            opinion: 'B：先出短篇能把管线跑通，长篇容易卡在素材。', recommend: 'B',
          }],
        },
      }
    }
    return {
      ok: true,
      deck,
      path: 'C:/mock/task-data/questionnaires/' + deck + '.md',
      approvedAt,
      answers: JSON.parse(JSON.stringify(store.qnAnswers || {})),
      // 2026-11-08：审计结论 / 作废态也必须回给组件（此前只回 answers，界面永远是“没校验”）
      audits: (() => {
        const out = {}
        for (const k of Object.keys(store.qnAudits || {})) {
          const [d, id] = k.split('::')
          if (d === deck) out[id] = store.qnAudits[k]
        }
        return out
      })(),
      voidedAt: (store.qnVoided && store.qnVoided[deck] && store.qnVoided[deck].at) || '',
      voidReason: (store.qnVoided && store.qnVoided[deck] && store.qnVoided[deck].reason) || '',
      costGaps: [],
      parsed: {
        title: '司天问卷·宪法层（2026-11-04）',
        glossary: [{ term: '栅格', plain: '把画面切成小格再着色' }],
        layer: '宪法层',
        boundary: '给暮雨答（打勾/否决/改一句）；答案落 decision-log',
        // 「入口总表」：裁决层 A 靠这张表给链接，不逐题重复贴
        lookTable: [
          { nm: 'WorldPainter', ds: '桌面手绘地图', url: 'https://www.worldpainter.net' },
          { nm: '易制地图', ds: '网页涂色', url: 'https://www.yizhihua.com' },
        ],
        // 「预埋」：现在答不了的那些题。表头原样给 —— 司天写“挂出条件/参照物”，
        // 墨坊写“缺什么/什么时候能答”，界面不许硬编一种。
        parkedHead: ['题', '挂出条件', '参照物'],
        parked: [
          { q: '手感对标（WorldPainter / vvd）', need: '两件亲跑实测后', when: '实测截图' },
          { q: '旧司天什么留什么丢', need: '本地供旧司天实况图后', when: '旧司天截图' },
        ],
        questions: [
          {
            id: 'S1', nav: '最终形态', ask: '司天做一件还是两件？',
            // 2026-12-15 · 六样（卡 67bcf48c）：首屏要能看到现状 / 日常后果 / 可回滚 / 不答的代价 / 术语。
            now: '现在只有一个生成器页面在用它（2026-12-14 实测 1 个入口）',
            notAnswer: '不答就按现状走：继续单件，拆件的成本以后更高',
            options: [
              { k: 'A', t: '生成器 + 编辑器分两件', d: '抄业界主流（Gaea 生成 → WorldPainter 编辑）', daily: '明天打开地图，生成和编辑各走各的入口', rollback: '合回一件要改 2 个文件；已写的联调测试作废' },
              { k: 'B', t: '一体化单件', d: '抄易制地图形态，每样都得自己写', daily: '明天打开地图，还是现在这一个页面', rollback: '想拆随时拆；已写的一体化代码要迁移' },
              { k: 'C', t: '只做编辑器', d: '生成外包给现成件', daily: '明天打开地图，只能编辑、不能生成', rollback: '把生成入口加回来即可；已删的生成代码要重写' },
            ],
            src: '四问总表§一', line: '凡跨形态派单的司天任务卡一律打回',
            look: 'WorldPainter — 桌面手绘；易制地图 — 网页涂色', prefilled: false, prefilledNote: '',
            // 2026-11-15：给这条夹具一条**真意见**，界面才能验「我倾向 B」与角标。
            // 只给选项 = 把决策成本转嫁回用户 —— 这一条同时是那个病根的回归证据。
            opinion: 'B：先出短篇能把管线跑通，长篇容易卡在素材。', recommend: 'B',
          },
          {
            id: 'S3', nav: '验收方式', ask: '每轮产出怎么验收？',
            options: [
              { k: 'A', t: '你亲眼看', d: '每轮附“看什么”清单' },
              { k: 'B', t: '像素基线自动比对', d: '机器先过一遍' },
            ],
            src: '11-03 施工单事故结论④', line: '无“看什么”清单即不合格',
            look: '', prefilled: false, prefilledNote: '',
          },
          {
            id: 'S5', nav: '平台（已答过）', ask: '平台按 Windows 11 桌面本地，对吗？',
            options: [], src: '10-16 原话', line: '环境段统一 Win11',
            look: '', prefilled: true, prefilledNote: '这题答过 —— 沿用就打勾，变则改一句',
          },
        ],
      },
    }
  },
  questionnaireSaveAnswers: (deck, answers) => {
    rec('questionnaireSaveAnswers', [deck, answers])
    cloneGuard('questionnaireSaveAnswers', [deck, answers])
    store.qnAnswers = JSON.parse(JSON.stringify(answers || {}))
    if (deck === '1211-demo') store.planningDemoAnswers = JSON.parse(JSON.stringify(answers || {}))
    return { ok: true }
  },
  questionnaireApprove: (deck) => {
    rec('questionnaireApprove', [deck])
    if (!store.qnApproved) store.qnApproved = {}
    store.qnApproved[deck] = new Date().toISOString()
    return { ok: true, cards: 1, existed: 0, exportPath: 'C:/mock/task-data/questionnaires/' + deck + '.decision-log.md', text: '# 答卷\n' }
  },
  // 2026-12-01：需求锁定书（只写 locks/ 一个文件；桩返回一份可读文本）
  questionnaireLock: (deck) => {
    rec('questionnaireLock', [deck])
    return {
      ok: true,
      path: 'C:/mock/task-data/questionnaires/locks/' + deck + '.md',
      existed: false,
      locked: 2,
      askbacks: 1,
      open: 0,
      unresolved: [{ id: 'S3', nav: '边界', kind: '反问' }],
    }
  },
  questionnaireReadLock: (deck) => {
    rec('questionnaireReadLock', [deck])
    return {
      exists: true,
      path: 'C:/mock/task-data/questionnaires/locks/' + deck + '.md',
      text: '# 需求锁定书 · 夹具\n\n## 已锁定（2 条）\n\n### S1 · 形态\n- 选择：**A. 甲** —— 便宜但慢\n\n## 未决（1 条，下游不许自行拍板）\n\n- **S3 · 边界**：反问「先问第二个使用者」\n',
    }
  },
  questionnairePrompt: (deck, kind) => {
    rec('questionnairePrompt', [deck, kind])
    // 复刻后端语义：有反问就不许出施工单（桩必须和后端同规，否则测的是假规矩）
    const asks = Object.keys(store.qnAnswers || {}).filter((k) => {
      const a = store.qnAnswers[k]
      return a && a.kind === 'askback' && String(a.text || '').trim()
    })
    if (kind === 'build' && asks.length) {
      return { ok: false, askbacks: asks.length, open: 0,
        error: `还有 ${asks.length} 道题被反问 —— 问题还没定，这时候出的施工单必然是错的。先「重出题」。` }
    }
    const text = kind === 'rewrite'
      ? '# 重出题提示词\n\n只重写被反问的那 1 道题，别把整卷重发。\n暮雨的反问：这题问错了：真正该问的是地图给谁看\n'
      : '# 施工单提示词\n\n## 已定的（照这个做）\n- **M1** 选择：A. 长文\n  - 验收线：不带形态标签的稿子一律打回\n'
    return { ok: true, kind, askbacks: asks.length, open: 0, text }
  },
  questionnaireOpenDir: () => { rec('questionnaireOpenDir'); return { ok: true, dir: 'C:/mock/task-data/questionnaires' } },
  // ── 2026-11-08（暮雨第 5 条“帮我验所谓的三块界面”）───────────────
  // 实测发现：组件调了 5 个问卷 API，假桩**一个都没有** —— 点下去是 TypeError，
  // 被组件自己的 try/catch 吞成一句 toast。于是“三块界面验收”在渲染层从来是空的。
  // 这与记忆里“假 preload 必须同步”同款（第 7 次），补上并全部记账。
  questionnaireAuditQueue: () => {
    rec('questionnaireAuditQueue')
    // 给一条“该看一眼了”，让 selectDeck 那屏的 due 列表也有东西可验
    return { ok: true, rows: [{ deck: '司天-宪法层', id: 'S1', ask: '最终形态是什么', days: 12, due: true, refuted: false }] }
  },
  questionnaireAudit: (deck, id, verdict, evidence) => {
    rec('questionnaireAudit', [deck, id, verdict, evidence || ''])
    if (!store.qnAudits) store.qnAudits = {}
    store.qnAudits[deck + '::' + id] = { verdict, evidence: String(evidence || ''), at: new Date().toISOString() }
    return { ok: true, id, verdict, revoked: false }
  },
  questionnaireMakeCards: (deck, opts) => {
    rec('questionnaireMakeCards', [deck, opts || null])
    if (!store.qnCards) store.qnCards = {}
    store.qnCards[deck] = { created: 1, at: new Date().toISOString() }
    return { ok: true, created: 1, existed: 0, taskIds: ['task-from-qn-001'], project: (opts && opts.project) || '' }
  },
  questionnaireDispatchContext: (deck, project) => {
    rec('questionnaireDispatchContext', [deck || '', project || ''])
    cloneGuard('questionnaireDispatchContext', [deck, project])
    return {
      gate: { ok: true, deck: deck || '司天-宪法层', project: project || 'sitian' },
      rulings: [{ deck: deck || '司天-宪法层', qid: 'S1', line: '出现反例即违约' }],
    }
  },
  appMode: () => {
    rec('appMode')
    // 夹具固定为开发态：渲染层要能显示“依据逐条摊开”，而不是只显示一句结论
    return {
      mode: 'dev', packaged: false,
      exePath: 'C:/mock/node_modules/electron/dist/electron.exe',
      appPath: 'C:/mock/fangcun/desktop',
      dataDir: 'C:/mock/data',
      summary: '开发态：这是源码仓库。AI 改源码前必须先说明改哪个文件 / 改什么 / 为什么，人点头再动手。',
      signals: [
        { key: 'app.isPackaged', value: 'false', note: '不是打包版（npm run dev / electron .）' },
        { key: '应用路径', value: 'C:/mock/fangcun/desktop', note: '在源码目录里 = 开发态' },
        { key: '可执行文件', value: 'electron.exe', note: 'electron.exe = 开发态' },
        { key: '数据目录', value: 'C:/mock/data', note: '开发态的数据在仓库里' },
      ],
    }
  },
  questionnaireVoidDeck: (deck, reason) => {
    rec('questionnaireVoidDeck', [deck, reason || ''])
    if (!store.qnVoided) store.qnVoided = {}
    if (!String(reason || '').trim()) return { ok: false, error: '作废必须写原因' }
    store.qnVoided[deck] = { at: new Date().toISOString(), reason }
    return { ok: true, deck }
  },
  questionnaireReopenDeck: (deck) => {
    rec('questionnaireReopenDeck', [deck])
    if (store.qnVoided) delete store.qnVoided[deck]
    return { ok: true, deck }
  },

  skillsList: () => {
    rec('skillsList')
    const dir = 'C:/mock/skills'
    const hermes = 'C:/mock/hermes/skills'
    const mk = (id, target, version, installed, body) => ({
      id, target, version,
      file: `skills/${id}/SKILL.md`,
      absPath: `${dir}/${id}/SKILL.md`,
      exists: true, bytes: 1234, installed, outdated: !installed,
      hash: 'a'.repeat(32), body,
      // 2026-11-20：SKILL.md frontmatter 的 description（卡片上一句话）。
      // 一条有、一条空 —— 两种情况都要能断言（空的那条界面必须说“没写”，不能拿 id 硬编）。
      desc: id === 'fangcun-bridge' ? '方寸（tegula）↔ 任意 agent 接线卡' : '',
      prompt: `请把方寸（tegula）的“${id}”这个技能装到你自己身上：\n- 技能文件（绝对路径）：${dir}/${id}/SKILL.md`,
    })
    return ok({
      version: '0.2.6', lastUpdated: '2026-09-25', skillsDir: dir, hermesDir: hermes,
      importDir: 'C:/mock/home/.dsh/skills', importTargetName: 'DSH', unlisted: [],
      skills: [
        mk('fangcun-bridge', 'All', '1.0.0', true, '---\nname: 方寸接线卡\n---\n正文甲'),
        mk('skill-management-policy', 'Hermes', '1.1.0', false, '---\nname: 技能纪律\n---\n正文乙'),
      ],
      // 多目标状态（卡 010/011）：fangcun-bridge 在 Hermes 最新、在 DSH 有更新；
      // skill-management-policy 两边都没装 —— 卡片上三种徽章文案都能被断言到。
      targets: [
        { id: 'hermes', name: 'Hermes', dir: hermes, present: true, skills: [
          { id: 'fangcun-bridge', installed: true, outdated: false },
          { id: 'skill-management-policy', installed: false, outdated: true },
        ] },
        { id: 'dsh', name: 'DSH', dir: 'C:/mock/home/.dsh/skills', present: true, skills: [
          { id: 'fangcun-bridge', installed: true, outdated: true },
          { id: 'skill-management-policy', installed: false, outdated: true },
        ] },
        { id: 'ghost', name: 'Ghost', dir: 'C:/mock/ghost/skills', present: false, skills: [
          { id: 'fangcun-bridge', installed: false, outdated: true },
          { id: 'skill-management-policy', installed: false, outdated: true },
        ] },
      ],
    })
  },
  skillsOpenDir: (which) => { rec('skillsOpenDir', [which]); return ok({ dir: which === 'hermes' ? 'C:/mock/hermes/skills' : 'C:/mock/skills' }) },

  // ── 技能自动同步的留痕（2026-11-05 暮雨：“更新后无法自动更新技能吗？”）──
  // 默认“已同步且与当前版本一致”。断言用 `__fcTest.setSkillSync({ stale: true, ... })`
  // 换成“升级后没同步”的形态，再看技能页有没有说真话 —— 这条正是它存在的全部意义：
  // 以前"没同步"和"同步成功"在界面上长得一模一样。
  skillsSyncStatus: () => { rec('skillsSyncStatus'); return ok(store.skillSync) },
  skillsSyncNow: () => {
    rec('skillsSyncNow')
    const nowVersion = store.skillSync.currentVersion
    store.skillSync = {
      ...store.skillSync,
      stale: false,
      staleReason: '',
      status: {
        at: new Date().toISOString(), appVersion: nowVersion, trigger: 'manual', ok: true,
        skills: store.skillSync.skills,
        targets: store.skillSync.status.targets.map((t) => ({ ...t, needsInstall: false, installed: ['fangcun-bridge'], errors: [] })),
      },
    }
    return ok({ ...store.skillSync, lastRun: store.skillSync.status })
  },

  // ── 技能直接导入（2026-09-26 卡 005）──────────────────────────────
  skillsImported: () => { rec('skillsImported'); return ok({ items: store.imported.slice() }) },
  skillsImportPick: (kind) => {
    rec('skillsImportPick', [kind])
    return ok(store.pickPath ? { path: store.pickPath } : { canceled: true })
  },
  skillsImport: (srcPath, opts) => {
    rec('skillsImport', [srcPath, !!(opts && opts.overwrite)])
    if (store.importExists && !(opts && opts.overwrite)) {
      return ok({ ok: false, code: 'exists', name: store.importName, error: `“${store.importName}”已经存在` })
    }
    // 成功之后把它挂进"已导入"列表，好让界面刷新出卡片（贴近真主进程的行为）
    if (!store.imported.some(x => x.name === store.importName)) {
      store.imported.push({
        name: store.importName, description: '刚导入的技能', version: '',
        dir: `C:/mock/hermes/skills/${store.importName}`, files: 2, bytes: 800,
        importedAt: new Date().toISOString(), source: srcPath,
      })
    }
    return ok({ ok: true, name: store.importName, target: `C:/mock/hermes/skills/${store.importName}`, files: 2, bytes: 800 })
  },
  skillsRemove: (name) => {
    rec('skillsRemove', [name])
    store.imported = store.imported.filter(x => x.name !== name)
    return ok({ ok: true, dir: `C:/mock/hermes/skills/${name}` })
  },

  // ── 服务 / 端口（2026-09-26 卡 006）：只读监控，没有"杀进程"通道 ────
  servicesList: () => {
    rec('servicesList')
    const rows = store.services.slice()
    const apps = (store.servicesApps || []).slice()
    return ok({
      rows,
      apps,
      unregistered: store.servicesUnreg.slice(),
      listeningCount: rows.filter(r => r.listening).length,
      idleCount: rows.filter(r => !r.listening).length,
      duplicatePorts: [],
      hiddenCount: 12,
      servicesJsonPath: 'C:/mock/userData/services.json',
      appsJsonPath: 'C:/mock/userData/apps.json',
    })
  },
  servicesAdd: (svc) => {
    rec('servicesAdd', [svc])
    if (!svc || !String(svc.name || '').trim()) return ok({ ok: false, error: '服务名不能为空' })
    const port = Number(svc.port)
    if (!Number.isInteger(port) || port < 1 || port > 65535) return ok({ ok: false, error: '端口不合法' })
    if (store.services.some(s => s.port === port)) return ok({ ok: false, error: `${port} 已经在清单里了` })
    store.services.push({ id: `manual:${port}`, name: svc.name, port, note: svc.note || '', project: '', source: 'manual', listening: false, pid: null, processName: '', duplicated: false })
    return ok({ ok: true })
  },
  servicesRemove: (port) => {
    rec('servicesRemove', [port])
    store.services = store.services.filter(s => s.port !== port)
    return ok({ ok: true })
  },
  servicesOpen: (port) => {
    rec('servicesOpen', [port])
    return ok({ ok: true, url: `http://127.0.0.1:${port}/` })
  },
  servicesAdopt: (port, name) => {
    rec('servicesAdopt', [port, name])
    store.servicesUnreg = store.servicesUnreg.filter(u => u.port !== port)
    store.services.push({ id: `manual:${port}`, name: name || `端口 ${port}`, port, note: '', project: '', source: 'manual', listening: true, pid: 1, processName: name || '', duplicated: false })
    return ok({ ok: true })
  },


  // ⚠ 2026-10-16（用户第 2 条）：`servicesStartApp`（启动应用 + 观测端口）已随
  //   服务页“启动台应用”分区一起删除 —— 真 preload 里也没有了。
  //   假 preload 与真 preload 必须同步：留着它会造出"界面以为有这个通道"的假绿。

  // ── 装到别的 agent（2026-09-26 回执：只有 Hermes 可装；2026-10-03 卡 011：加 DSH）──
  agentsList: () => {
    rec('agentsList')
    if (Array.isArray(store.agentsOverride)) return ok({ agents: JSON.parse(JSON.stringify(store.agentsOverride)) })
    return ok({ agents: [
      { id: 'dsh', name: 'DSH (DeepSeek Harness)', mode: 'installable', detected: true,
        evidence: 'C:/mock/home/.dsh/profiles/desktop', skillsDir: 'C:/mock/home/.dsh/skills',
        skillLinked: true, skillOutdated: true, mcpLinked: true,
        channelState: 'linked', channelKind: 'plugin',
        channelDetail: 'dsh-fangcun 0.8.2 已进 DSH bundles（profile=desktop）；它自带命名管道接入',
        configPath: 'C:/mock/home/.dsh/profiles/desktop/cordis.patch.yml',
        linkDetail: '技能副本已装（有更新）· 通道已接入（DSH 插件）',
        howTo: 'DSH 的方寸专属插件 dsh-fangcun 自带接入（直连命名管道）；版本与兼容诊断在“插件”页' },
      { id: 'hermes', name: 'Hermes', mode: 'installable', detected: true,
        evidence: 'C:/mock/hermes/skills', skillsDir: 'C:/mock/hermes/skills',
        skillLinked: true, skillOutdated: false, mcpLinked: true,
        channelState: 'linked', channelKind: 'mcp',
        channelDetail: 'C:/mock/hermes/config.yaml 里已有 fangcun 条目，且指向当前安装的方寸',
        configPath: 'C:/mock/hermes/config.yaml',
        linkDetail: '技能副本已装（最新）· MCP 配置含 fangcun（指向当前安装）',
        howTo: '把配置段并进 C:/mock/hermes/config.yaml 的 mcp_servers，会话里 /reload-mcp 即连' },
      { id: 'qwenwork', name: '千问办公', mode: 'installable', detected: true,
        evidence: 'C:/mock/home/.qwenworkcn', skillsDir: 'C:/mock/home/.qwenworkcn/skills',
        skillLinked: true, skillOutdated: false, mcpLinked: true,
        channelState: 'linked', channelKind: 'mcp',
        channelDetail: 'C:/mock/home/.qwenworkcn/v2/1/identities/demo/connectors/configs/x/mcp.json 里已有 fangcun 条目',
        configPath: 'C:/mock/home/.qwenworkcn/v2/1/identities/demo/connectors/configs/x/mcp.json',
        linkDetail: '技能副本已装（最新）· MCP 配置含 fangcun（指向当前安装）',
        howTo: '千问办公的自定义 MCP 在“技能·扩展 → 连接器 → 添加”里粘贴 JSON 保存' },
      { id: 'raccoon', name: '商汤小浣熊', mode: 'installable', detected: true,
        evidence: 'C:/mock/home/.box-agent', skillsDir: 'C:/mock/home/.box-agent/skills',
        skillLinked: true, skillOutdated: false, mcpLinked: true,
        channelState: 'linked', channelKind: 'mcp',
        channelDetail: 'C:/mock/home/.box-agent/config/mcp.json 里已有 fangcun 条目',
        configPath: 'C:/mock/home/.box-agent/config/mcp.json',
        linkDetail: '技能副本已装（最新）· MCP 配置含 fangcun（指向当前安装）',
        howTo: '把配置段并进 C:/mock/home/.box-agent/config/mcp.json 的 mcpServers' },
      { id: 'workbuddy', name: 'WorkBuddy', mode: 'manual', detected: true,
        evidence: 'C:/Program Files/WorkBuddy/WorkBuddy.exe', openPath: 'C:/Program Files/WorkBuddy/WorkBuddy.exe',
        linkDetail: '（落点不可知：技能目录 / MCP 配置位置本机确认不了 —— 不猜）',
        howTo: '显示 SKILL.md → 打开 WorkBuddy 的导入技能面板 → 拖进去' },
      { id: 'claudecode', name: 'Claude Code', mode: 'manual', detected: false,
        evidence: 'C:/mock/home/.claude', howTo: '—' },
      { id: 'codex', name: 'Codex', mode: 'manual', detected: true,
        evidence: 'C:/mock/home/.codex', openPath: 'C:/mock/home/.codex',
        howTo: '点“📂 显示 SKILL.md”，按 Codex 的技能目录放' },
    ] })
  },
  skillsInstallTo: (targetId) => {
    rec('skillsInstallTo', [targetId])
    return ok({ installed: ['fangcun-bridge', 'skill-management-policy'], skipped: [], errors: [] })
  },
  agentsOpen: (id) => { rec('agentsOpen', [id]); return ok({ ok: true, message: '已打开 ' + id }) },
  // ── MCP 接入材料（2026-10-23 补）────────────────────────────────────
  // 此前**一组都没有**：`typeof t.mcpInfo !== 'function'` 恒为 true，于是 MCP 那一区
  // 在任何断言里都是空的（永远“检测中…”），组件拆坏了也没人知道。
  // 现在按主进程真实形状给：两个入口（A 可用 / C 不可用 — 旧的 B 入口已从界面摘掉）+ 两个目标（一个检测到、一个没有）。
  mcpInfo: () => {
    rec('mcpInfo')
    return ok({
      entries: [
        { id: 'A', label: '推荐 · 用方寸自带的运行环境（能读能写）', available: true, usage: '能看卡，也能建卡、改卡、改状态；方寸桌面版要开着', detail: '' },
        { id: 'C', label: '备选 · 用电脑上的 Node 运行（能读能写）', available: false, usage: '', detail: '本机没找到 Node' },
      ],
      targets: Array.isArray(store.mcpTargetsOverride)
        ? JSON.parse(JSON.stringify(store.mcpTargetsOverride))
        : [
          // 2026-12-26：一个客户端三种事实（客户端 / 技能 / 通道）——
          // 默认现场：DSH/Hermes/千问/小浣熊已接入；Codex 未接入；WorkBuddy 无法确认；
          // Claude Code / Cursor / OpenCode 不在场。
          { id: 'dsh', name: 'DSH (DeepSeek Harness)', detected: true,
            evidence: 'C:/mock/home/.dsh/profiles/desktop/cordis.patch.yml',
            configPath: 'C:/mock/home/.dsh/profiles/desktop/cordis.patch.yml', linked: true,
            state: 'linked', kind: 'plugin',
            linkedDetail: 'dsh-fangcun 0.8.2 已进 DSH bundles（profile=desktop）；它自带命名管道接入，不需要在 cordis.patch.yml 写 MCP',
            howTo: 'DSH 的方寸专属插件 dsh-fangcun 自带接入（直连命名管道）；版本与兼容诊断在“插件”页' },
          { id: 'hermes', name: 'Hermes', detected: true, evidence: 'C:/mock/hermes/config.yaml',
            configPath: 'C:/mock/hermes/config.yaml', linked: true, state: 'linked', kind: 'mcp',
            linkedDetail: 'C:/mock/hermes/config.yaml 里已有 fangcun 条目，且指向当前安装的方寸',
            howTo: '把配置段并进 C:/mock/hermes/config.yaml 的 mcp_servers，会话里 /reload-mcp 即连' },
          { id: 'qwenwork', name: '千问办公', detected: true,
            evidence: 'C:/mock/home/.qwenworkcn/v2/1/identities/demo/connectors/configs/x/mcp.json',
            configPath: 'C:/mock/home/.qwenworkcn/v2/1/identities/demo/connectors/configs/x/mcp.json',
            linked: true, state: 'linked', kind: 'mcp',
            linkedDetail: 'C:/mock/home/.qwenworkcn/v2/1/identities/demo/connectors/configs/x/mcp.json 里已有 fangcun 条目',
            howTo: '千问办公的自定义 MCP 在“技能·扩展 → 连接器 → 添加”里粘贴 JSON 保存' },
          { id: 'raccoon', name: '商汤小浣熊', detected: true, evidence: 'C:/mock/home/.box-agent/config/mcp.json',
            configPath: 'C:/mock/home/.box-agent/config/mcp.json', linked: true, state: 'linked', kind: 'mcp',
            linkedDetail: 'C:/mock/home/.box-agent/config/mcp.json 里已有 fangcun 条目，且指向当前安装的方寸',
            howTo: '把配置段并进 ~/.box-agent/config/mcp.json 的 mcpServers，或点“🤖 让它自装”' },
          { id: 'workbuddy', name: 'WorkBuddy', detected: true,
            evidence: 'C:/Program Files/WorkBuddy/WorkBuddy.exe',
            linkedDetail: 'WorkBuddy 是打包应用，MCP 配置文件位置方寸无法确认（不猜）—— 无法自动确认',
            howTo: '点“🤖 让它自装”把指令贴给 WorkBuddy —— 由它自己找到配置文件并写入' },
          { id: 'codex', name: 'Codex', detected: true, evidence: 'C:/mock/home/.codex/config.toml',
            configPath: 'C:/mock/home/.codex/config.toml', linked: false, state: 'not-linked', kind: 'mcp',
            linkedDetail: 'C:/mock/home/.codex/config.toml 里还没有 fangcun 条目 —— 用“📋 复制配置段”贴进去',
            howTo: '把配置段追加到 ~/.codex/config.toml 末尾（节名必须是 mcp_servers 下划线写法）' },
          { id: 'claudecode', name: 'Claude Code', detected: false, evidence: 'C:/mock/home/.claude',
            howTo: 'claude mcp add fangcun ...' },
          { id: 'cursor', name: 'Cursor', detected: false, evidence: 'C:/mock/cursor',
            howTo: '把 fangcun 这条并进 ~/.cursor/mcp.json 的 mcpServers' },
          { id: 'opencode', name: 'OpenCode', detected: false, evidence: 'C:/mock/opencode',
            howTo: '把配置段并进 opencode.json 的 mcp 对象' },
        ],
    })
  },
  mcpSnippet: (targetId, entryId) => {
    rec('mcpSnippet', [targetId, entryId])
    return ok({ ok: true, snippet: '[mcp_servers.fangcun]\ncommand = "node"  # entry=' + entryId + ' target=' + targetId })
  },
  // 2026-12-30（卡 e0a0453f）：设置 · Agent 的“MCP 写入”区块要三条通道。
  // 此前无头夹具只给了 mcpInfo / mcpSnippet，截图里就出现
  // “读不到写侧清单：window.tegula.mcpWrites is not a function”的红字 —— 那是夹具缺口，不是产品故障。
  mcpWriteMode: () => {
    rec('mcpWriteMode')
    return {
      mode: store.mcpWriteMode || 'write',
      modes: [
        { mode: 'read', label: '只读', hint: 'agent 只能看，任何写操作都被拒（连尝试都不许）' },
        { mode: 'write', label: '读写', hint: '可以建卡/改卡/写规划；删卡、改分、驳回类流转仍拒（默认）' },
        { mode: 'destructive', label: '读写 + 破坏性', hint: '删卡 / 改分 / 驳回类流转也放行 —— 只在明确要 agent 代劳处置时开' },
      ],
    }
  },
  mcpSetWriteMode: (mode) => {
    rec('mcpSetWriteMode', [mode])
    const previous = store.mcpWriteMode || 'write'
    if (!['read', 'write', 'destructive'].includes(String(mode))) {
      return { ok: false, mode: previous, previous, error: '未知档位' }
    }
    store.mcpWriteMode = String(mode)
    return { ok: true, mode: store.mcpWriteMode, previous }
  },
  mcpWrites: (limit) => {
    rec('mcpWrites', [limit])
    return { ok: true, rows: [], path: 'C:/mock-data/.mcp-writes.jsonl' }
  },
  mcpSelfInstall: (targetId, entryId) => {
    rec('mcpSelfInstall', [targetId, entryId])
    return ok({ ok: true, prompt: '把 fangcun 的 MCP 配置写进你自己的配置（entry=' + entryId + '）' })
  },
  mcpOpenConfig: (targetId) => {
    rec('mcpOpenConfig', [targetId])
    return ok({ ok: true, message: '已打开 ' + targetId + ' 的配置文件' })
  },
  // 2026-11-06：方寸唯一会写别人配置文件的通道（只 Hermes）。桩必须记账，
  // 否则“点了按钮到底走没走主进程”这件事在渲染层永远测不到。
  // 2026-11-06：DSH 侧的方寸插件（只读块）。
  // 暮雨：“依然未体现 DSH 插件相关，且 DSH 插件应该自带把方寸接入的功能。”
  mcpDshProfileOpen: () => { rec('mcpDshProfileOpen'); return { ok: true, dir: 'C:/mock/.dsh/profiles/desktop', message: '已打开 DSH profile 目录' } },
  dispatchEnsureSecret: () => {
    rec('dispatchEnsureSecret')
    store.dshSecretMissing = false
    return { ok: true, path: 'C:/mock/roaming/fangcun-desktop/dispatch-secret' }
  },
  mcpDshPlugin: () => {
    rec('mcpDshPlugin')
    const VER = window.__FC_VER || '0.0.0'
    if (store.dshAbsent) {
      return ok({
        dshHome: 'C:/mock/.dsh', installed: false, dshVersion: '', dshVersionFrom: '',
        profile: 'desktop', profileDir: '', plugins: [],
        pipe: { path: '\\\\.\\pipe\\tegula-mcp', alive: true },
        dispatch: { dir: 'C:/mock/fangcun/.dispatch-dsh', pending: 0, rejected: 0, secret: { present: false, path: '', pluginPath: '', same: false }, last: null, recent: [] },
 checks: [], verdict: '', summary: '本机没装 DSH（推荐客户端，非必需）—— 不用 DSH 时不需要 dsh-fangcun；可直接到“接入”页接你正在用的客户端',
      })
    }
    return ok({
      dshHome: 'C:/mock/.dsh',
      installed: true,
      dshVersion: '0.2.2-rc.5',
      dshVersionFrom: 'C:/mock/Programs/DeepSeek Harness/resources/app.asar',
      profile: 'desktop',
      profileDir: 'C:/mock/.dsh/profiles/desktop',
      plugins: [{
        name: 'dsh-fangcun', bundled: true, version: '0.3.0',
        spec: 'link:E:/CODE/CangKu/dsh-fangcun', linkedDir: 'E:/CODE/CangKu/dsh-fangcun',
        selfConnect: '命名管道（插件自己直连方寸，不需要在 patch 里写 command）',
        compatDsh: '>=0.2.1-rc.2', compatReleases: { '0.2.2-rc.3': 'verified' },
      }],
      pipe: { path: '\\\\.\\pipe\\tegula-mcp', alive: true },
      dispatch: {
        dir: 'C:/mock/fangcun/.dispatch-dsh', pending: 0, rejected: 0,
        secret: { present: !store.dshSecretMissing, path: 'C:/mock/roaming/fangcun-desktop/dispatch-secret', pluginPath: 'C:/mock/roaming/fangcun-desktop/dispatch-secret', same: !store.dshSecretMissing },
        last: { at: '2026-11-20T10:00:00.000Z', ok: true, project: 'demo', kind: 'work', sessionId: 'sess-12345678' },
        recent: [{ at: '2026-11-20T10:00:00.000Z', ok: true, project: 'demo', kind: 'work', sessionId: 'sess-12345678' }],
      },
      checks: [
        { key: 'app', label: '方寸本体', status: 'ok', detail: 'v' + VER, action: '' },
        { key: 'dsh', label: 'DSH 基座', status: 'ok', detail: 'v0.2.2-rc.5', action: '' },
        { key: 'plugin', label: '方寸插件', status: 'bad', detail: 'dsh-fangcun 0.3.0（已进 bundles）', action: '升到 0.7.3+：更旧的插件不认识签名派单' },
        { key: 'compat', label: '插件 ↔ DSH 兼容', status: 'unknown', detail: '插件没登记 DSH 0.2.2-rc.5', action: '升级 dsh-fangcun 到覆盖当前 DSH 的版本' },
        { key: 'pipe', label: 'MCP 通道', status: 'ok', detail: '\\\\.\\pipe\\tegula-mcp —— 通', action: '' },
        { key: 'secret', label: '派单签名密钥', status: store.dshSecretMissing ? 'warn' : 'ok', detail: store.dshSecretMissing ? '还没有（第一次点「发送给 DSH」时会自动生成，不是故障）' : '两边读同一份', action: store.dshSecretMissing ? '点一次「发送给 DSH」生成密钥' : '' },
        { key: 'dispatch', label: '派单链路', status: 'ok', detail: '最近一次成功：2026-11-20 10:00 · demo · 会话 sess-123', action: '' },
      ],
      verdict: '有 1 处明确不通：方寸插件 —— 先修「方寸插件」',
      legacy: {
        line: 38, plugin: '@deepseek-ai/dsh-mcp-client',
        command: 'E:\\CODE\\CangKu\\fangcun\\desktop\\node_modules\\electron\\dist\\electron.exe',
        commandExists: true, isDevPath: true,
      },
      summary: 'dsh-fangcun 0.3.0 已装进 bundles；自带接入 = 命名管道，现在通（方寸在跑）',
    })
  },
  mcpLinkHermes: (entryId) => {
    rec('mcpLinkHermes', [entryId])
    return ok({
      ok: true, changed: true,
      message: '已接入 Hermes：mcp_servers 下新增 fangcun（入口 ' + entryId + '）。备份在 config.yaml.bak-fangcun-x。Hermes 里执行 /reload-mcp 即生效。',
      backupPath: 'C:/mock/hermes/config.yaml.bak-fangcun-x',
    })
  },
  // 读取情况（卡 20261025-006 第三件）—— 真通道是 `usage:neverRead`（主进程读 mcp-usage.jsonl）。
  // 记账：`__fcTest.callCount('usageNeverRead')` 能验"打开筛选面板时真拉了一次"。
  usageNeverRead: (days) => {
    rec('usageNeverRead', [days])
    return ok(JSON.parse(JSON.stringify(computeNeverRead())))
  },
  skillsReveal: (p) => { rec('skillsReveal', [p]); return ok({ ok: true, message: '已在资源管理器里亮出 SKILL.md' }) },

  // ── 已完成任务自动归档（2026-10-03 卡 012）──────────────────────────
  // 默认 0 条超期（设置页/看板提示条在 count=0 时都不渲染）→ 需要一个可注入的开关来测提示条。
  tasksOverdue: (days) => {
    rec('tasksOverdue', [days])
    return ok(store.overdueCount > 0
      ? { ok: true, days, count: store.overdueCount, items: store.overdueItems }
      : { ok: true, days, count: 0, items: [] })
  },
  tasksArchiveOverdue: (days) => {
    rec('tasksArchiveOverdue', [days])
    return ok({ ok: true, archived: ['task-overdue-1'], failed: [] })
  },

  // ── 回收站（2026-09-26 卡 034）────────────────────────────────
  trashRead: (name) => {
    rec('trashRead', [name])
    const it = store.trash.find(x => x.name === name)
    if (!it) return { ok: false, error: '回收站里已经找不到这个文件' }
    return { ok: true, text: `# ${it.title}\n\n正文：被删那份的原文。`, truncated: false }
  },
  trashList: () => { rec('trashList'); return { ok: true, items: store.trash.slice() } },
  trashRestore: (name) => {
    rec('trashRestore', [name])
    const i = store.trash.findIndex(x => x.name === name)
    if (i < 0) return { ok: false, error: '回收站里已经找不到这个文件' }
    const it = store.trash[i]
    store.trash.splice(i, 1)
    return ok({ to: it.name, archived: it.status === '完成' })
  },
  trashPurge: (name) => {
    rec('trashPurge', [name])
    store.trash = store.trash.filter(x => x.name !== name)
    return ok()
  },

  // ── 任务操作 ───────────────────────────────────────────────────
  editTask: (id, fields) => {
    rec('editTask', [id, fields])
    const t = store.tasks.find(x => x.id === id)
    if (t) Object.assign(t, fields)
    return ok()
  },
  newTask: () => ok(),
  // 2026-09-28：改成**记录调用** —— 多视图断言要验证"列表视图里拖一行到别的分区
  // 仍然等于改状态"。此前它只是 `() => ok()`，调没调用在 e2e 里看不出来。
  moveStatus: (id, status) => { rec('moveStatus', [id, status]); return ok() },
  // 裁决（2026-10-30）：此前两个通道**根本没登记**，界面一点就抛。
  // ⚠ 桩只记账、**不改 store**：改 store 会污染后面“按状态列排序/批量还原”等断言
  //   （2026-10-30 实测：拖拽测试把 task-demo-001 移出待办，排序块只剩一张卡）。
  reviewAccept: (id, reason) => { rec('reviewAccept', [id, reason]); return ok() },
  reviewReject: (id, reason) => { rec('reviewReject', [id, reason]); return ok() },
  rejectTaskDirect: (id, reason) => { rec('rejectTaskDirect', [id, reason]); return ok() },
  // 拷问系统第二刀（2026-12-21）：卡详情只读状态条；默认没有回合，__fcTest.setInterrogationState 可注入
  interrogationState: (id) => {
    rec('interrogationState', [id])
    const map = store.interrogationStates || {}
    const hit = map[String(id || '')]
    return hit ? JSON.parse(JSON.stringify(hit)) : { ok: true, exists: false, accepted: false }
  },
  // 2026-10-18 Bundle A：此前是 `() => ok()` —— 返回布尔形状，与真主进程
  // `{ ok: 数量, fails: [...] }` 不符（批量栏 toast 会把数量显示成 "true"）；
  // 且不落 store，"确定改期后卡面日期刷新"这类断言无从验起。改成真改 + 记录调用。
  batchEdit: (ids, fields) => {
    rec('batchEdit', [ids, fields])
    const list = Array.isArray(ids) ? ids : []
    let n = 0
    for (const id of list) {
      const t = (store.tasks || []).find((x) => x.id === id)
      if (t) {
        t.fm = { ...(t.fm || {}), ...(fields || {}) }
        // 真身 loadTasks 会把 fm 摊平到顶层（渲染层 `t.deadline || t.fm.deadline` 双读、
        // fixTodayCount 也按顶层判据数）—— mock 这里同步摊，否则改动对顶层不可见
        for (const k of Object.keys(fields || {})) t[k] = fields[k]
        n++
      }
    }
    const fails = list
      .filter((id) => !(store.tasks || []).some((x) => x.id === id))
      .map((id) => ({ id, error: '任务不存在' }))
    return { ok: n, fails }
  },
  batchArchive: () => ok(),
  batchDelete: () => ok(),
  // 2026-10-30 驳回返工台：这两个原先只回 ok()、**不记账**，于是“点了到底有没有走通道”
  // 根本断言不出来。补上 rec（与 moveStatus 同口径），断言才能分辨真动作与假动作。
  archiveTask: (id) => { rec('archiveTask', [id]); return ok() },
  unarchiveTask: (id) => { rec('unarchiveTask', [id]); return ok() },
  deleteTask: () => ok(),
  copyTask: () => ok(),
  // 2026-10-13：此前是 `() => ({})`（永远空表单）。“架构图”的条件显示与表单回填都靠它拿值 ——
  // 空对象会让"有值才显示"永远不成立（断言假绿/假红都踩过）。**照真身口径**：
  // 读 `task.fm[key]`（不认扁平键），数组类 join 成逗号串 —— 与 data.taskToFormValues 同形。
  taskFormValues: (id) => {
    rec('taskFormValues', [id])
    const t = (store.tasks || []).find(x => x.id === id)
    if (!t || !t.fm) return {}
    const out = {}
    for (const s of TASK_FIELD_SPECS) {
      if (s.key === 'body') { out.body = t.body == null ? '' : String(t.body); continue }
      const v = t.fm[s.key]
      if (s.type === 'tags' || s.type === 'list') {
        out[s.key] = Array.isArray(v) ? v.join(', ') : (v == null ? '' : String(v))
      } else {
        out[s.key] = v == null ? '' : String(v)
      }
    }
    return out
  },
  // 自然语言搜索（2026-10-23 补）：此前恒返回 `[]` —— 而 App 那边读的是 `result.tasks`，
  // 于是“回车搜 #标签 @项目”这条路**从来没被验过**（返回 [] → 结果永远是空列表）。
  naturalQuery: (q, opts) => {
    rec('naturalQuery', [q, opts])
    const hit = store.tasks.filter((t) => String(t.id) === 'task-demo-001')
    return { ok: true, tasks: JSON.parse(JSON.stringify(hit)), parsed: { raw: q } }
  },
  // 近 14 天趋势夹具（2026-11-03）：必须有可见数据，路线图上的折线/数字才验得到
  getRoadmapTrend: (days) => {
    rec('getRoadmapTrend', [days])
    const n = Math.max(1, Math.min(90, Number(days) || 14))
    const pts = []
    for (let i = n - 1; i >= 0; i--) {
      const d = new Date(2026, 10, 3 - i)
      pts.push({
        ts: d.getTime(), date: `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`,
        name: '演示项目',
        active: 2 + (i % 3), completed: n - i, blocked: i % 2,
      })
    }
    return { demo: pts }
  },
  suggestCrossProject: () => { rec('suggestCrossProject'); return store.crossSuggest.slice() },
  detectParallelOpportunities: () => {
    rec('detectParallelOpportunities')
    return [
      { type: 'parallel', project: '', reason: '夹具：跨项目可并行（A 与 B 互不依赖）' },
      { type: 'batch', project: 'demo', reason: '夹具：本项目两个批次可并行' },
      { type: 'batch', project: 'other', reason: '别的项目的机会（不该出现在演示项目页）' },
    ]
  },
  suggestMilestones: () => { rec('suggestMilestones'); return store.milestones.slice() },
  // 监控台“建议动作 / 可并行机会”（2026-10-23 补）：此前恒返回 [] ——
  // 它们是 10-11 接回的**死通道**，但接回来之后没有任何断言碰过，
  // 于是"接了但没渲染 / 渲染了但字段名错"两种坏法都不会被发现。
  suggestActions: (projectId) => {
    rec('suggestActions', [projectId])
    return ['夹具建议：先把 P1 批次收口', '夹具建议：这条卡挡着两张待办']
  },
  backupSizeReport: () => ok({ report: { ok: true, root: 'C:/mock', files: 3, totalBytes: 1024, keptBytes: 1024, omittedBytes: 0, omitted: [], byTop: [], logAttachments: { bytes: 0, files: 0 }, largest: [] } }),
  cronCheck: () => ({}),

  // ── 启动台 ─────────────────────────────────────────────────────
  // ⚠ 返回形状跟真主进程一致：loadApps 直接回**数组**（不是 {ok}），launchApp/openFolder 回 {ok,...}
  launchpadLoadApps: () => { rec('launchpadLoadApps'); return store.launchpad.slice() },
  // ⚠ 2026-10-17：这三个原来**不记账**（直接返回 store.launchpad）—— 于是"点删除有没有真走到 IPC"
  //   这类断言恒红/测不出来。桩必须 rec，"看起来像真 preload"不等于能验顺序。
  launchpadAddApp: (input) => { rec('launchpadAddApp', [input]); return store.launchpad.slice() },
  launchpadUpdateApp: (id, updates) => { rec('launchpadUpdateApp', [id, updates]); return store.launchpad.slice() },
  launchpadRemoveApp: (id) => { rec('launchpadRemoveApp', [id]); return store.launchpad.slice() },
  launchpadLaunchApp: (app) => { rec('launchpadLaunchApp', [app && app.id]); return ok({ pid: 4242, message: `已启动：${app && app.name}` }) },
  launchpadOpenFolder: (p) => { rec('launchpadOpenFolder', [p]); return ok({ message: '已打开' }) },
  launchpadOpenFolder: () => ok(),
  launchpadOpenUrl: () => ok(),
  launchpadGetConfigPath: () => 'C:/mock/apps.json',

  // ── 诊断日志（新通道；渲染层错误上报会用到）────────────────────
  applogPath: () => 'C:/mock/data/logs/fangcun-20260922.log',
  /**
   * 诊断日志尾部（2026-10-23 补夹具）：主进程返回 `string[]`（main/services/appLog.ts:134），
   * 界面直接把数组 join('\n') 塞进 `.errpanel-body`。
   * ⚠ 此前桩恒返回空数组 → 抽屉里永远只有“（日志为空）”这一句，
   *   等于“日志抽屉显示的行到底是不是主进程给的”从来没被断言过。
   */
  applogTail: (n) => {
    rec('applogTail', [n])
    return [
      '[2026-10-23 20:58:11] ERROR 备份 远端连接超时（ECONNRESET）',
      '[2026-10-23 20:58:12] INFO  renderer 已上报错误到日志文件',
    ]
  },
  applogOpenDir: () => ok(),
  applogWrite: (level, scope, message, detail) => { rec('applogWrite', [level, scope, message, detail]); return ok() },

  // ── UI 偏好真身（userData/prefs.json，014 那一套）─────────────────
  // 2026-09-28 补：此前假 preload 里**根本没有 prefsGet/prefsSet** ——
  // syncBoardPrefs 的 `await window.tegula.prefsGet()` 直接抛、被 catch 吞掉，
  // 于是"偏好真的落盘了吗"在渲染层 e2e 里**永远验证不到**（只能靠源码断言猜）。
  // 现在给一个内存真身：多视图选择（fc_board_view / fc_todo_view）与分组方式
  // 都走这条路径，断言可以真读回 `__fcTest.prefs()`。
  //
  // ⚠ 2026-10-05 又踩了同一个坑（“勾一下闪退一下”= 勾选写不进盘）：渲染层把 **Vue 响应式代理**
  //   （`ref([]).value`、v-for 元素）直接当 IPC 载荷 → 真机 contextBridge 在“页面→隔离世界”
  //   这一跳就抛 `An object could not be cloned`（preload 与主进程都收不到，日志里一个字都没有）。
  //   假 preload 不做克隆校验 → 这个 bug **在渲染层 e2e 里测不出来**（真机必崩、测试全绿）。
  //   所以这里按真机语义补上：参数过不了结构化克隆，就当它是真机里的那种失败。
  prefsGet: () => JSON.parse(JSON.stringify(store.prefs)),
  prefsSet: (key, value) => { cloneGuard('prefsSet', [key, value]); rec('prefsSet', [key, value]); store.prefs[key] = value; return ok() },
  /** 项目梯度榜（2026-10-25）：项目页第 5 种摆法，真身是 task-data/project-tiers.json */
  projectTiersGet: () => {
    rec('projectTiersGet', [])
    return ok({ tiers: JSON.parse(JSON.stringify(store.projectTiers)), path: 'task-data/project-tiers.json' })
  },
  projectTiersSet: (tiers) => {
    cloneGuard('projectTiersSet', [tiers])
    rec('projectTiersSet', [tiers])
    store.projectTiers = Array.isArray(tiers) ? JSON.parse(JSON.stringify(tiers)) : []
    return ok({ tiers: JSON.parse(JSON.stringify(store.projectTiers)) })
  },
  // 层厚度（2026-11-16 · 骨架继承试点第一批）：项目页第 9 种摆法。
  // 假 preload 必须在场 —— 否则新通道在渲染层断言里永远验不到（AGENTS.md「会再犯的硬规则 1」）。
  // ⚠ 形状必须**照真身**：`layer:board` 真返回一个**数组**（profileAll 的 Promise），
  //   `layer:profile` 返回**裸对象**。这里若图省事套 `ok()`（Object.assign 进对象），
  //   数组就变成 {0:…,1:…} —— 界面上一个项目都不显示，而表头照样渲染，看着像"没数据"。
  layerProfile: (projectId, opts) => {
    rec('layerProfile', [projectId, opts])
    const hit = (store.layerBoard || []).find((p) => p && p.id === projectId)
    return hit ? JSON.parse(JSON.stringify(hit))
      : { ok: false, id: projectId, missing: '夹具里没有这个项目', rows: [] }
  },
  layerBoard: (opts) => {
    rec('layerBoard', [opts])
    return JSON.parse(JSON.stringify(store.layerBoard || []))
  },
  layerSpec: (projectId) => {
    rec('layerSpec', [projectId])
    return JSON.parse(JSON.stringify(store.layerSpec))
  },
  // ── 竞品（2026-11-17）────────────────────────────────────────────────
  // ⚠ 新通道**必须在这里同步登记**，否则「守卫存在」只是纸面事实
  //   （AGENTS.md 踩坑第 1 条：新通道不登记 → 渲染层断言测不到它）。
  competitorOverview: () => {
    rec('competitorOverview', [])
    return JSON.parse(JSON.stringify(store.competitorOverview || { ok: true, rows: [] }))
  },
  competitorReadReport: (projectId, fileName) => {
    rec('competitorReadReport', [projectId, fileName])
    return { ok: true, text: '# 夹具采集结果\n\n这是假 preload 里的样例，不是真采集。' }
  },
  competitorWriteTask: (projectId) => {
    rec('competitorWriteTask', [projectId])
    return { ok: true, path: 'task-data/competitors/' + projectId + '/采集任务单.md' }
  },
  // 2026-10-05 补：在途一屏的“保存”改走**一次写多键 + 回读校验**（prefs:setMany）。
  // 假 preload 缺这个 API 的话，渲染层的 `?.prefsSetMany?.(...)` 会静默变 undefined，
  // “保存到底写没写进去”在渲染层 e2e 里就**永远验证不到**（记忆里的老坑）。
  prefsSetMany: (patch) => {
    cloneGuard('prefsSetMany', [patch])
    rec('prefsSetMany', [patch])
    const written = []
    for (const [k, v] of Object.entries(patch || {})) { store.prefs[k] = JSON.parse(JSON.stringify(v)); written.push(k) }
    return { ok: true, written }
  },

  // ── 其它（不参与断言，返回空实现避免 undefined 报错）──────────
  browseDirectory: () => store.migratePick || null,
  browseFile: () => null,
  // 项目章程三态（2026-09-25 第 7 条）：demo 已填、demo2 连文件都没有。
  // 029：方针卡现在也带 structureMap（结构地图），所以走可注入的 store，测试能造“有地图 + 最后核实日期”。
  policyGet: (id) => {
    const p = store.policies ? store.policies[id] : undefined
    if (!p) return { ok: true, policy: null }
    // 2026-11-12：核心判词也要在这里给默认值 —— 不给的话弹窗拿到 undefined，
    // 点「未判（清空）」时 String(undefined ?? '') 恰好还是 ''，看起来"没坏"，
    // 但断言就分不清"是因为没传字段"还是"因为人清了"。默认值必须显式。
    // 2026-11-25：「项目事实」提成正式字段后同理 —— 不给默认值，弹窗拿到 undefined，
    //   断言就分不清"没传字段"和"人清空了"。
    return { ok: true, policy: Object.assign({ projectId: id, mission: '', goal: '', scenario: '', boundary: '', structureMap: '', coreVerdict: '', projectFacts: '', updatedAt: '' }, p) }
  },
  policySave: (p) => { rec('policySave', [p]); return ok({ path: 'C:/mock/policies/' + (p && p.projectId) + '.md' }) },
  // 2026-11-21 结构地图「签字并应用」：界面只负责先 moveStatus(完成) 再调它
  smapApply: (taskId) => { rec('smapApply', [taskId]); return { ok: true, project: 'demo', taskId, bytes: 321, note: '夹具' } },
  policyText: (project) => {
    const t = (store.lawPolicyText && store.lawPolicyText[String(project || '')]) || ''
    return t ? { ok: true, text: t } : { ok: false, error: '方针卡不存在' }
  },
  // 使命草稿（2026-11-14 · P1-2）：从 README 取一句。
  // 默认给一条**看起来像真的**夹具（草稿 + 原文），断言据此验"填进去了且原文也展示了"。
  // 要换形态就 `__fcTest.setMissionDraft({ draft:'', reason:'…' })`。
  policyMissionDraft: (id) => {
    rec('policyMissionDraft', [id])
    const d = store.missionDraft || {
      project: id, draft: '演示项目的使命（来自 README 原文）',
      sourceText: '演示项目的使命（来自 README 原文）',
      sourceFile: 'README.md', from: 'excerpt', reason: '',
    }
    return ok({ draft: d })
  },
  // 结构漂移批量判定（2026-11-08）：默认“没有漂移”；用例用 __fcTest.setStructureDrift 注入
  policyDriftAll: async (items) => ok({
    rows: (items || []).map((it) => {
      const hit = (store.structureDrift || {})[it.project]
      return hit
        ? { project: it.project, status: 'ok', stale: !!hit.stale, reason: String(hit.reason || '') }
        : { project: it.project, status: 'ok', stale: false, reason: '' }
    }),
  }),
  // 在途一屏（Q2）：夹具可注入。默认两行 ——
  //   demo  = 有契约 + 有卡（current 来自任务卡）
  //   demo2 = 无契约 + 0 卡 + 有日志（current 回落日志）、健康度**人工锁定**
  tripBoard: () => ok(store.tripBoard || {
    generatedAt: '2026-10-05 11:00',
    mode: 'auto',
    criteria: 'cards_or_commit',
    rows: [
      {
        id: 'demo', name: '演示项目', repo: 'E:/CODE/mock/demo',
        contract: {
          exists: true, path: 'E:/CODE/mock/demo/立项契约.md',
          endState: '桌面客户端为主产品。', acceptLine: '', notWant: '', choice: '',
          sections: [{ name: '① 终态形态', field: '终态形态' }], filled: ['终态形态'],
          placeholderFields: [], unmatched: [],
        },
        current: { text: '正在做的事', from: 'task', sub: '' },
        next: { text: '要做的下一件', from: 'task', sub: '1 张待办（最高：中）' },
        who: { text: 'hermes（执行）', kind: 'exec' },
        // 2026-10-22 · 03 任务三：四栏台账第四栏（demo2 刻意留空 → 界面必须写“未写”）
        owe: '欠着：①夹具欠账 ②第二件',
        health: { value: 'active', locked: false },
        counts: { todo: 1, doing: 1, review: 0, logs: 0 },
        lastCommit: '1 天前', recentCommit: true, dirty: 3,
        flags: { noCards: false, noLogs: true },
      },
      {
        id: 'demo2', name: '第二个项目', repo: '',
        contract: {
          exists: false, path: '', endState: '', acceptLine: '', notWant: '', choice: '',
          sections: [], filled: [], placeholderFields: [], unmatched: [],
        },
        current: { text: '进度日志1001', from: 'log', sub: '3 天前' },
        next: { text: '', from: '', sub: '' },
        who: { text: '', kind: 'none' },
        health: { value: 'paused', locked: true },
        counts: { todo: 0, doing: 0, review: 0, logs: 7 },
        lastCommit: '3 天前', recentCommit: true, dirty: 0,
        flags: { noCards: true, noLogs: false },
      },
    ],
    // 登记了但没进这一屏的项目（判据没命中）—— 界面要显式说出来
    hidden: [
      { id: 'demo3', name: '还没开工的项目', kind: 'no-activity', reason: '没有任务卡、没有执行日志，30 天内也没有提交' },
    ],
  }),
  contractText: (project) => {
    if (store.contractTextFixture) return ok(store.contractTextFixture)
    return ok({ exists: false, text: '## ① 终态形态\n', path: '', repo: '' })
  },
  tripOpenRepo: () => ok({ repo: 'E:/CODE/mock/demo' }),
  tripInitContract: () => ok({ path: 'E:/CODE/mock/demo/立项契约.md' }),
  openFile: (p) => { rec('openFile', [p]); return ok() },
  setDataDir: () => ok(),
  // 2026-12-31（卡 1231 · 第十六批）：迁移弹窗截图用例用 __fcTest.setMigratePick 注入目标目录；
  // 默认 null = 老行为（browseDirectory 取消 / dataInspect 空实现）。
  dataInspect: () => store.migratePick
    ? ok({ info: { dir: store.migratePick, empty: false, isCurrent: false, insideCurrent: false, taskCount: 3, archivedCount: 1 } })
    : ok(),
  dataMigrate: () => ok(),
  createFreshSetup: () => ok(),
  importFromPythonTegula: () => ok(),
  registryAddProject: () => ok(),
  // ── 随问（2026-10-22 · 施工单包 03 任务一）────────────────────────────
  // 桩复刻主进程语义的**最小版**：结构化命中 → needsLlm=false；算不出来 → needsLlm=true。
  // ⚠ 必须记账：断言要验"点常用问题真的把原串传下去了""点交给 AI 才真调 llmAsk"。
  askPresets: () => {
    rec('askPresets')
    return {
      // ⚠ 与主进程 services/ask.ASK_PRESETS 逐字一致（含 group / hint）——
      //   假 preload 少一栏，界面就会退化成"一个『常用』组里挤九个按钮"（2026-10-22 真踩过）。
      presets: [
        { label: '都在哪一步', q: '各项目都到哪了', group: '看进展', hint: '一行一个项目：现在做到哪、下一步是什么' },
        { label: '下一步干什么', q: '下一步该做什么', group: '看进展', hint: '待办里优先级最高的那张卡' },
        { label: '在等谁', q: '谁在等谁', group: '看进展', hint: '哪个项目卡在等人的环节（验收人 / 执行人）' },
        { label: '欠着什么', q: '欠着什么', group: '看进展', hint: '你自己写下的欠账清单（项目登记表里那栏）' },
        { label: '卡在哪', q: '卡在哪', group: '看问题', hint: '哪张卡被别的卡挡着、被谁挡' },
        { label: '哪些逾期了', q: '哪些逾期了', group: '看问题', hint: '逾期几天，外加三天内到期的' },
        { label: '哪些项目停着', q: '哪些项目停着', group: '看问题', hint: '30 天没动静的项目（休眠 / 停滞）' },
        { label: '还有多少没做完', q: '还有多少没做完', group: '看账', hint: '未完成的卡有多少，按状态分开' },
        { label: '本月烧了多少钱', q: '本月烧了多少钱', group: '看账', hint: '按自然月算的 AI 调用与 token' },
      ],
      projects: [{ id: 'demo', name: '演示项目' }, { id: 'demo2', name: '第二个项目' }],
    }
  },
  askQuery: (q) => {
    rec('askQuery', [q])
    const s = String(q || '')
    if (s.indexOf('欠着') >= 0) {
      return {
        ok: true, kind: 'owe', title: '1 个项目写了欠账',
        lines: ['这条读的是你手写的“说明”—— 方寸不替你裁，也不替你补。'],
        rows: [{ k: '演示项目', v: '欠着：①夹具欠账 ②第二件', sub: '你手写的' }],
        needsLlm: false, source: '项目登记表里你手写的“说明”',
      }
    }
    if (s.indexOf('到哪') >= 0) {
      return {
        ok: true, kind: 'progress', title: '演示项目：活跃开发中（演示夹具）',
        lines: ['当前步骤：演示任务（来自任务卡）', '卡在谁：暮雨（验收）'],
        rows: [], projectId: 'demo', needsLlm: false,
        source: 'registry 手写字段 + tripBoard（任务卡/执行日志/git）',
      }
    }
    return {
      ok: true, kind: 'unmatched', title: '这句话结构化答不了',
      lines: ['方寸只在**两种**情况下动模型：模糊问答、批次出单。这一句既没命中结构化意图，也没点名项目——'],
      rows: [], needsLlm: true, source: '',
    }
  },
  // 随纠（2026-10-22 · 03 任务二）：桩复刻主进程语义的最小版 —— 只认“改 <字段> 为 <值>”。
  // ⚠ 必须记账并真返回 before/field：断言要验"撤销真把旧值传回去了"。
  correctPreview: (text, pid) => {
    rec('correctPreview', [text, pid])
    const m = String(text || '').match(/(状态|路线图|说明)\s*(?:改成|改为|为|成)\s*(.+)$/)
    if (!m) return { ok: false, error: '没认出要改哪个字段' }
    return { ok: true, projectId: pid, field: m[1], to: m[2].trim(), echo: '“演示项目”的' + m[1] + '：旧 → ' + m[2].trim() }
  },
  correctApply: (text, pid) => {
    rec('correctApply', [text, pid])
    const m = String(text || '').match(/(状态|路线图|说明)\s*(?:改成|改为|为|成)\s*(.+)$/)
    if (!m) return { ok: false, error: '没认出要改哪个字段。能改的就三个：状态 / 路线图 / 说明' }
    const p = (store.projects || []).find((x) => x.id === pid)
    const before = p ? String(p[m[1]] || '') : ''
    if (p) p[m[1]] = m[2].trim()
    return {
      ok: true,
      echo: '“' + (p ? p.name : pid) + '”的' + m[1] + '：' + (before || '（空）') + ' → ' + m[2].trim(),
      projectId: pid, field: m[1], before, decisionId: 'dec-e2e-1',
    }
  },
  correctUndo: (args) => {
    rec('correctUndo', [args])
    const p = (store.projects || []).find((x) => x.id === (args && args.projectId))
    if (!p) return { ok: false, error: '没有这个项目' }
    p[args.field] = args.before
    return { ok: true }
  },
  // 出单（2026-11-20 D-150）：已改走 dispatchMessageDsh，不再有 llmPlanBatch。
  // 2026-10-22 · 施工单包 06：项目三字段读写。
  // ⚠ 桩必须**真改 store 并记账** —— 断言要验"保存后详情页显示新值""撤销真写回旧值"，
  //   桩若只 return ok() 而不动 store，两条断言都会恒绿（MEMORY 第十节的老坑）。
  registryReadFields: (id) => {
    rec('registryReadFields', [id])
    const p = (store.projects || []).find((x) => x.id === id)
    if (!p) return { ok: false, error: '没有这个项目' }
    return { ok: true, fields: { 状态: p['状态'] || '', 路线图: p['路线图'] || '', 说明: p['说明'] || '' } }
  },
  registryUpdateFields: (id, patch) => {
    rec('registryUpdateFields', [id, patch])
    const p = (store.projects || []).find((x) => x.id === id)
    if (!p) return { ok: false, error: '没有这个项目' }
    const keys = Object.keys(patch || {})
    const allowed = ['状态', '路线图', '说明']
    const bad = keys.filter((k) => allowed.indexOf(k) < 0)
    // 与主进程同一口径：白名单外一律整体拒绝（不静默忽略）
    if (bad.length) return { ok: false, error: '只允许改 状态 / 路线图 / 说明' }
    const before = {}
    for (const k of keys) { before[k] = String(p[k] || ''); p[k] = String(patch[k] || '') }
    return { ok: true, before, changed: keys }
  },
  // 项目路径（2026-11-29）：与主进程同一套口径（白名单 repo/app、绝对路径、空串=清空）
  registryReadPaths: (id) => {
    rec('registryReadPaths', [id])
    const p = (store.projects || []).find((x) => x.id === id)
    if (!p) return { ok: false, error: '没有这个项目' }
    return {
      ok: true,
      paths: { repo: String(p.repo || ''), app: String(p.app || '') },
      // 夹具里不碰真实磁盘：有值就当存在，空值当不存在
      exists: { repo: !!String(p.repo || ''), app: !!String(p.app || '') },
    }
  },
  registryUpdatePaths: (id, patch) => {
    rec('registryUpdatePaths', [id, patch])
    const p = (store.projects || []).find((x) => x.id === id)
    if (!p) return { ok: false, error: '没有这个项目' }
    const keys = Object.keys(patch || {})
    const allowed = ['repo', 'app']
    if (keys.some((k) => allowed.indexOf(k) < 0)) return { ok: false, error: '只允许改 repo / app' }
    for (const k of keys) {
      const v = String(patch[k] || '').trim()
      if (v && !/^[A-Za-z]:[\\/]/.test(v)) return { ok: false, error: k + ' 必须是绝对路径' }
    }
    const before = {}
    for (const k of keys) { before[k] = String(p[k] || ''); p[k] = String(patch[k] || '').trim() }
    return { ok: true, before, changed: keys }
  },
  // 备份 v2（现行家族）；裸 backup/restore/listBackups 已随族3（卡004）删除 —— 夹具同步
  // 导出指定备份（2026-09-25 第 10 条）：给两份假备份，验证“默认最新”与传参
  backupListLocal: () => { rec('backupListLocal'); return ({
    ok: true,
    items: [
      { name: 'fangcun-data-20260920-101010.zip', path: 'C:/mock/backups/fangcun-data-20260920-101010.zip', bytes: 111111, mtime: '2026-09-20T10:10:10.000Z', sha256: null },
      { name: 'fangcun-data-20260925-202020.zip', path: 'C:/mock/backups/fangcun-data-20260925-202020.zip', bytes: 222222, mtime: '2026-09-25T20:20:20.000Z', sha256: null },
    ],
  }) },
  /**
   * 远端备份列表（2026-10-23 补夹具）：形状与 `backupListLocal` 一样是 `{ ok, items }`
   * （main/backup-ipc.ts:108）。⚠ 此前桩返回裸 `[]` → `rr.ok ? rr.items : []` 恒走 else，
   * “远端 (N)”那个计数永远 0、远端备份行从来不渲染 ——
   * 于是“远端恢复传的是 name 还是 path”这条最容易错的分支从没被点过。
   */
  backupListRemote: () => {
    rec('backupListRemote')
    return ({
      ok: true,
      items: [
        { name: 'fangcun-data-20261021-030000.zip', path: 'dav:/fc/fangcun-data-20261021-030000.zip', bytes: 333333, mtime: '2026-10-21T03:00:00.000Z', sha256: null },
      ],
    })
  },
  /**
   * 备份：**返回真实形状** `{ok, result}`（2026-11-12 修）。
   *
   * ⚠ 原来这里是 `() => ok()` —— 返回 `{}`，于是 `r.result` 是 undefined，
   *   而 `App.vue#triggerBackup` 恰好要读 `r.result.localPath`。
   *   更糟的是真实 bug 在**另一个地方**：`useBackup` 忘了导出 `backupInfo`，
   *   渲染层解构出 undefined，`backupInfo.value = …` 抛「Cannot set properties of undefined」。
   *   桩返回空对象 + 那个 ref 是 undefined —— 两条叠在一起，界面「点了备份没反应 / 报失败」，
   *   而**备份本身是成功的**（zip 21.7MB 已落盘）。
   *   现在给足真实字段，`triggerBackup` 的成功分支在无头里也能真跑通。
   */
  backupRun: () => {
    rec('backupRun')
    return ok({
      ok: true,
      result: {
        ok: true, trigger: 'manual', files: 128, localPath: 'C:/mock/backups/fangcun-data-demo.zip',
        localBytes: 21 * 1024 * 1024, remotePath: null, warnings: [], errors: [],
      },
    })
  },
  backupRunLocalOnly: () => {
    rec('backupRunLocalOnly')
    return ok({
      ok: true,
      result: {
        ok: true, trigger: 'manual', files: 128, localPath: 'C:/mock/backups/fangcun-data-demo.zip',
        localBytes: 21 * 1024 * 1024, remotePath: null, warnings: [], errors: [],
      },
    })
  },
  backupSaveConfig: () => ok(),
  /**
   * ⚠ 同样要给真实形状 `{ok, config}`：`bkSaveConfig()` 里读 `r.config.remote.hasPassword`
   *   （没有可选链），空对象会抛 → `bkSaveAndRun` 在调 `backupRun` **之前**就死了。
   *   这就是“点立即备份一点反应都没有”的直接原因（详见上面 backupGetConfig 那段）。
   */
  backupSetConfig: () => {
    rec('backupSetConfig')
    return {
      ok: true,
      config: {
        enabled: true, intervalHours: 6, firstDelayMinutes: 5,
        localKeep: 5, remoteKeep: 10, localDir: '',
        remote: { url: '', username: '', password: '', hasPassword: false, allowSelfSigned: false },
        slim: { excludeLogAttachments: false, maxFileMB: 10 },
        encrypt: { enabled: false, remember: false, password: '', hasPassword: false },
        secretStorageAvailable: true,
      },
    }
  },
  backupTestRemote: () => ok(),
  /**
   * 恢复备份（2026-10-23 补记账 + 真形状）。
   * ⚠ 必须 `rec` 出 source：远端恢复要求传 `{ kind: 'remote', name }`、本地恢复传
   *   `{ kind: 'local', path }` —— 传错主进程会去本地找这个"路径"，
   *   用户看到的是"远端备份恢复不了"。不记账就只能断言"按钮存在"，抓不到这条。
   */
  backupRestore: (source) => { rec('backupRestore', [source]); return ok({ restoredFiles: 5, snapshotDir: 'C:/mock/snap-20261023' }) },
  backupOpenDir: () => ok(),
  backupExportTo: (input) => { rec('backupExportTo', [input]); return ok({ result: { files: 3, bytes: 2048, dir: 'C:/mock/out' } }) },
  // 2026-09-28 卡 026-001：点备份行 = 校验这一份（取 manifest 摘要给用户看）
  backupVerifyPackage: (zipPath) => {
    rec('backupVerifyPackage', [zipPath])
    return ok({
      ok: true,
      path: zipPath || '',
      entries: 91,
      manifest: { createdAt: '2026-09-25T20:20:20.000Z', totalFiles: 91, totalBytes: 1097000 },
      errors: [],
    })
  },
  backupPickRestoreFile: () => null,
  backupPickDir: () => null,
  // 月度花销（2026-10-22 · 03 任务三）：按自然月。夹具刻意两个月、其中一条无 usage。
  // 2026-11-21：月份改成**跟着今天走**。原来写死 2026-10，页面却一直印“本月 TOKEN”，
  // 于是测试与界面一起把“上个月”说成本月 —— 这种夹具本身就是假绿。
  // 2026-12-25（筹划 sh-20261223-20lqur）：按项目分桶（含“无项目”桶）。
  usageBuckets: () => {
    rec('usageBuckets')
    if (store.usageBucketsError) return { ok: false, error: String(store.usageBucketsError), rows: [] }
    return {
      ok: true,
      rows: [
        { project: 'demo', name: '演示项目', calls: 3, prompt_tokens: 1200, completion_tokens: 300, total_tokens: 1500, external_calls: 3 },
        { project: '无项目', name: '无项目', calls: 2, prompt_tokens: 800, completion_tokens: 200, total_tokens: 1000, external_calls: 2 },
      ],
    }
  },
  llmUsageMonthly: () => {
    rec('llmUsageMonthly')
    if (store.usageMonthsError) throw new Error(store.usageMonthsError)
    const now = new Date()
    const ym = (off) => {
      const d = new Date(now.getFullYear(), now.getMonth() + off, 1)
      return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`
    }
    const curMonth = ym(0)
    const prevMonth = ym(-1)
    if (store.usageLarge) {
      // 2026-12-20：用户实账一个月近 100 亿 token（10B）。当前月按已过天数均分，合计恰好 10,000,000,000；
      // 上月 4B。金额全是未折算，验“大数不炸 + 金额缺失不装成 0”。
      const elapsed = Math.max(1, Math.min(now.getDate(), 28))
      const part = (total, i) => Math.floor(total / elapsed) + (i < total % elapsed ? 1 : 0)
      const curNew = 1_000_000_000
      const curCache = 8_500_000_000
      const curComp = 500_000_000
      const curTotal = curNew + curCache + curComp
      const days = []
      for (let i = 0; i < elapsed; i++) {
        const n = part(curNew, i)
        const c = part(curCache, i)
        const o = part(curComp, i)
        days.push({
          date: `${curMonth}-${String(i + 1).padStart(2, '0')}`, calls: 500,
          new_input_tokens: n, cache_read_tokens: c, completion_tokens: o, total_tokens: n + c + o,
        })
      }
      const calls = elapsed * 500
      const prevNew = 400_000_000
      const prevCache = 3_400_000_000
      const prevComp = 200_000_000
      return {
        months: [
          { month: curMonth, calls, ok: calls - 1, fail: 1, token_calls: calls,
            prompt_tokens: curNew + curCache, completion_tokens: curComp, total_tokens: curTotal,
            new_input_tokens: curNew, cache_read_tokens: curCache,
            cost: '0.00000000', cost_calls: 0, provider_cost_calls: 0, unpriced_calls: calls, external_calls: 0,
            byTrigger: [{ trigger: 'desktop.ask', calls, total_tokens: curTotal }], days },
          { month: prevMonth, calls: 12000, ok: 12000, fail: 0, token_calls: 12000,
            prompt_tokens: prevNew + prevCache, completion_tokens: prevComp,
            total_tokens: prevNew + prevCache + prevComp,
            new_input_tokens: prevNew, cache_read_tokens: prevCache,
            cost: '0.00000000', cost_calls: 0, provider_cost_calls: 0, unpriced_calls: 12000, external_calls: 0,
            byTrigger: [],
            days: [{ date: `${prevMonth}-10`, calls: 12000, new_input_tokens: prevNew,
              cache_read_tokens: prevCache, completion_tokens: prevComp,
              total_tokens: prevNew + prevCache + prevComp }] },
        ],
      }
    }
    const recent = []
    if (store.usageRecent) {
      for (const off of [1, 0]) {
        const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() - off)
        const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
        if (key.indexOf(curMonth + '-') !== 0) continue
        recent.push({ date: key, calls: 1, new_input_tokens: off ? 20 : 30, cache_read_tokens: 5, completion_tokens: off ? 10 : 15, total_tokens: off ? 35 : 50 })
      }
    }
    const payload = {
      months: [
        // 金额三态各来一条（2026-10-25 卡 005）：本月有金额且 1 笔未折算；上月纯未折算
        { month: curMonth, calls: 3, ok: 2, fail: 1, token_calls: 2, prompt_tokens: 90, completion_tokens: 40, total_tokens: 130, new_input_tokens: 70, cache_read_tokens: 20, cost: '0.42000000', cost_calls: 2, provider_cost_calls: 1, unpriced_calls: 1, external_calls: 1, byTrigger: [{ trigger: 'desktop.ask', calls: 2, total_tokens: 300 }], days: [...recent,
          // 2026-12-02：**逐日之和必须等于月汇总**。原来 usageRecent 多塞两天却不改汇总，
          // 成本页环上 55% / 曲线标题 92%，看起来就是"账抓不准"。这里按开关给两套三天数据。
          // 2026-12-10（问卷 S4=B）：口径改成「新输入 + 缓存重读 + 输出」，所以逐日也要带
          // `cache_read_tokens`，并且三块**分别**对得上月汇总（70 / 20 / 40 → 合计 130）——
          // 否则台账求和 ≠ 概览大数，又是同一类账。total_tokens 也改回 prompt+completion，
          // 不再留一个和合计不一致的"供应商 total"逗读者。
          ...(store.usageRecent
            ? [
                { date: `${curMonth}-01`, calls: 1, new_input_tokens: 8, cache_read_tokens: 4, completion_tokens: 5, total_tokens: 17 },
                { date: `${curMonth}-02`, calls: 1, new_input_tokens: 7, cache_read_tokens: 3, completion_tokens: 6, total_tokens: 16 },
                { date: `${curMonth}-03`, calls: 1, new_input_tokens: 5, cache_read_tokens: 3, completion_tokens: 4, total_tokens: 12 },
              ]
            : [
                { date: `${curMonth}-01`, calls: 1, new_input_tokens: 30, cache_read_tokens: 10, completion_tokens: 10, total_tokens: 50 },
                { date: `${curMonth}-02`, calls: 1, new_input_tokens: 25, cache_read_tokens: 5, completion_tokens: 20, total_tokens: 50 },
                { date: `${curMonth}-03`, calls: 1, new_input_tokens: 15, cache_read_tokens: 5, completion_tokens: 10, total_tokens: 30 },
              ]),
        ] },
        { month: prevMonth, calls: 1, ok: 1, fail: 0, token_calls: 1, prompt_tokens: 10, completion_tokens: 5, total_tokens: 15, new_input_tokens: 8, cache_read_tokens: 2, cost: '0.00000000', cost_calls: 0, provider_cost_calls: 0, unpriced_calls: 1, external_calls: 0, byTrigger: [{ trigger: 'desktop.draftProjectBrief', calls: 1, total_tokens: 500 }], days: [
          { date: `${prevMonth}-01`, calls: 1, new_input_tokens: 8, cache_read_tokens: 2, completion_tokens: 5, total_tokens: 15 },
        ] },
      ],
    }
    if (store.usageHold) {
      return new Promise((resolve) => {
        store.usageResolve = (p) => { store.usageHold = false; resolve(p || payload) }
      })
    }
    return payload
  },
  /**
   * 账户口径（2026-10-25 卡 005）：余额差值。
   * ⚠ 夹具给的数字是**定死的**（3.60 / 100.00 充值 / 3 次观测），断言按它核对界面；
   *   `balanceUnsupported` 切到"没有余额接口"的真实常见态，验降级文案不编数字。
   */
  llmBalanceStatus: () => {
    rec('llmBalanceStatus', [])
    if (store.balanceUnsupported) {
      return {
        supported: false, reason: '这个端点没有官方余额接口 —— 账户口径不可用，只能看 token（或自己填单价）',
        provider: 'unknown', currency: '', spent: '0.00', recharged: '0.00', lastBalance: '',
        observations: 0, updatedAt: '', note: '',
      }
    }
    return {
      supported: true, reason: '', provider: 'deepseek', currency: 'CNY',
      spent: '3.60', recharged: '100.00', lastBalance: '196.40',
      observations: 3, updatedAt: '2026-10-25T10:00:00.000Z', note: '',
    }
  },
  llmBalanceObserve: () => {
    rec('llmBalanceObserve', [])
    return {
      ok: true, message: '本次观测到消费 1.20 CNY（余额 195.20）',
      status: {
        supported: true, reason: '', provider: 'deepseek', currency: 'CNY',
        spent: '4.80', recharged: '100.00', lastBalance: '195.20',
        observations: 4, updatedAt: '2026-10-25T10:05:00.000Z', note: '',
      },
    }
  },
  /**
   * 模型单价（2026-10-25 卡 005 B 档）：夹具预置一行，用来验"设置里能改、改完真的过桥"。
   * ⚠ 空表也是合法状态（= 一律未折算），这条降级在断言里单独验。
   */
  // ── 项目结构图桩（2026-10-29 修正版；2026-11-29 改）：真身是"找到该项目仓库里的现成架构图 HTML 并打开"。
  // 桩按**找不到**的情况回话 —— 2026-11-29 起界面会据此**回落方寸自绘**，不再叫人去装第三方技能。
  projectDiagram: (projectId) => {
    cloneGuard('projectDiagram', [projectId])
    rec('projectDiagram', [projectId])
    if (!projectId) return { ok: false, code: 'unknown-project', error: '没给项目 id' }
    return {
      ok: false,
      code: 'no-artifact',
      error: '演示项目 还没有现成的架构图 HTML —— 方寸会改用自绘（只读扫源码，节点/连线都来自真实目录与 import），不需要第三方技能。',
    }
  },
  // ── 方寸自绘架构图桩（2026-10-30，卡 task-20261030-002）──────────────
  // 图模型照真身字段造：节点=目录、边=import/ipc/bridge、证据与缺项都有内容 ——
  // 断言要验的是“界面有没有把证据和缺项**摆出来**”，不是"能不能跑通"。
  // 2026-12-06（用户：「天天提示我有 DSH 草稿还没收，根本没做收件箱入口」）：
  // 收件箱要有东西，顶栏那枚「草稿 N」才验得到 —— 夹具给 2 张，断言点得开、逐张列出来。
  archInbox: () => {
    rec('archInbox')
    return {
      ok: true,
      items: [
        { nonce: 'arch-e2e-1', title: '[架构草稿] 演示项目 · 第 1 张', project: 'demo', at: '2026-12-06T02:00:00.000Z', file: '' },
        { nonce: 'arch-e2e-2', title: '[架构草稿] 演示项目 · 第 2 张', project: 'demo', at: '2026-12-06T01:00:00.000Z', file: '' },
      ],
    }
  },
  archGet: (projectId, opts) => {
    cloneGuard('archGet', [projectId, opts])
    rec('archGet', [projectId, opts])
    store.archProjectId = projectId   // 进度事件要带同一个 id，否则 App 的回调会把它过滤掉
    if (!projectId) return { ok: false, error: '没给项目 id' }
    const RESULT = {
      ok: true,
      repo: 'C:/mock/demo',
      project: { id: projectId, name: '演示项目', repo: 'C:/mock/demo' },
      // 2026-11-30：默认按“回放上次落盘的图”返回 —— 面板必须显示「落盘于 …」；
      // 传 {fresh:true} 时才是刚扫的（重扫按钮走这条）。
      ...((opts && opts.fresh === true)
        ? {}
        : { cached: true, generatedAt: '2026-11-29T14:48:00.000Z', source: 'ai' }),
      graph: {
        title: '演示项目 · 架构图',
        subtitle: '证据来自 package.json 与源码里的真实 import / IPC 计数 · C:/mock/demo',
        text: '6 个组件 · 3 条连线 · 扫描 11 个文件',
        scannedFiles: 11,
        truncated: false,
        nodes: [
          { id: 'src/renderer', label: '渲染层（界面）', kind: 'layer', files: 2, samples: ['src/renderer/App.vue'], note: 'src/renderer · .vue' },
          { id: 'src/preload', label: '预加载 / 桥', kind: 'layer', files: 1, samples: ['src/preload/index.ts'], note: 'src/preload · .ts' },
          { id: 'src/main', label: '主进程', kind: 'layer', files: 3, samples: ['src/main/index.ts', 'src/main/ipc.ts'], note: 'src/main · .ts' },
          { id: 'src/shared', label: '共享逻辑', kind: 'shared', files: 4, samples: ['src/shared/util.ts'], note: 'src/shared · .ts' },
          { id: '__entry__', label: '入口', kind: 'entry', files: 1, samples: ['src/main/index.ts'], note: 'package.json main: src/main/index.ts' },
          { id: '__deps__', label: '外部依赖', kind: 'external', files: 7, samples: ['vue', 'electron'], note: '来自 package.json（未扫 node_modules）' },
        ],
        edges: [
          { from: 'src/renderer', to: 'src/shared', kind: 'import', label: 'import ×2', count: 2, samples: ['src/renderer/App.vue → ../shared/util'] },
          { from: 'src/preload', to: 'src/main', kind: 'ipc', label: 'IPC：3 个 handle / 1 个 invoke', count: 4, samples: ['src/preload/index.ts:2 · ipcRenderer.invoke(...)'] },
          { from: 'src/renderer', to: 'src/preload', kind: 'bridge', label: '桥调用 ×12', count: 12, samples: ['src/renderer/App.vue:3 · window.tegula.get(...)'] },
        ],
        missing: [{ what: '端口清单', why: '源码里没有读到 listen(...) —— 端口不是猜出来的，没读到就不列' }],
        evidence: ['package.json：demo 1.0.0 · main=src/main/index.ts', '只读扫描：11 个文件'],
      },
    }
    store.archGraph = RESULT.graph
    // 2026-11-30：0 连线图 —— 证据都齐，但 has-content 硬门不过（用户 11-29 截图的形状）
    if (store.archBad) {
      const bad = {
        ...RESULT.graph,
        text: '4 个组件 · 0 条连线 · 扫描 51 个文件',
        nodes: RESULT.graph.nodes.slice(0, 4),
        edges: [],
      }
      store.archGraph = bad
      return { ...RESULT, graph: bad }
    }
    return RESULT
  },
  // 架构图（2026-11-22 · D4「全走 DSH」）：默认走「DSH 生成 + 过审」；setArchScanOnly(true) 换降级扫描图
  archGenerate: (projectId, feedback) => {
    cloneGuard('archGenerate', [projectId, feedback])
    rec('archGenerate', [projectId, feedback])
    const build = () => {
      if (!projectId) return { ok: false, error: '没给项目 id' }
      const g = store.archGraph || { title: '演示项目 · 架构图', subtitle: '', text: '', nodes: [], edges: [], missing: [], evidence: [], scannedFiles: 0, truncated: false }
      const scanOnly = !!store.archScanOnly
      return {
        ok: true,
        source: scanOnly ? 'scan' : 'ai',
        attempts: scanOnly ? 0 : 1,
        issues: [],
        notes: [],
        reason: scanOnly ? '全走 DSH：方寸只出扫描图（生成请在项目卡里点「让 DSH 画图」）' : '',
        sessionId: scanOnly ? '' : 'fangcun-dispatch-mock',
        nonce: scanOnly ? '' : 'arch-mock',
        graph: {
          ...g,
          subtitle: scanOnly ? '静态扫描（零模型）' : 'DSH 生成 · 逐条证据审计',
          text: (scanOnly
            ? '这是 **扫描图**，不是生成图 · '
            : '这是 **DSH 生成图**（证据逐条审过；能不能导出看校验门，别把“交回”当“通过”） · ') + g.text,
        },
      }
    }
    // `__fcTest.holdArch(true)` 时挂 1.4 秒 —— 让"生成中横幅 / 关闭确认"这两块能测到
    if (store.archHold) return new Promise((res) => setTimeout(() => res(build()), 1400))
    return build()
  },
  // ── 2026-11-07（修 11-03 驳回）：进度 / 取消 / 上次结果 ──────────────
  // ⚠ 假 preload 必须与真 preload 同步。这三个是 preload/index.ts 新增的，
  //   漏一个 → App.vue 的 generateSelfArch 在**调 archGenerate 之前**就 TypeError，
  //   整块架构图断言连锁红（11-07 实测：16 条，全崩在"测试自身"而不是被测代码）。
  archCancel: (projectId) => {
    cloneGuard('archCancel', [projectId])
    rec('archCancel', [projectId])
    return { ok: true }
  },
  archLastRun: (projectId) => {
    rec('archLastRun', [projectId])
    return store.archLast ? { ok: true, ...store.archLast } : { ok: true, none: true }
  },
  /** 返回取消订阅函数；挂住的 cb 由 __fcTest.emitArchProgress 触发 */
  onArchProgress: (cb) => {
    rec('onArchProgress', [])
    store.archProgressCb = cb
    return () => { if (store.archProgressCb === cb) store.archProgressCb = null }
  },
  archExport: (projectId, opts) => {
    cloneGuard('archExport', [projectId, opts])
    rec('archExport', [projectId, opts])
    return { ok: true, path: 'C:/mock/demo/docs/方寸架构图-演示项目.html' }
  },
  // 2026-12-07「图在哪」：存成文件 + 打开。桩里必须给真路径形状，界面要把它显示出来。
  archSaveArtifact: (projectId, opts) => {
    cloneGuard('archSaveArtifact', [projectId, opts])
    rec('archSaveArtifact', [projectId, opts])
    return { ok: true, path: 'C:/mock/data/docs/架构图/' + String(projectId || 'p') + '-' + String((opts && opts.mode) || 'code') + '.html' }
  },
  archOpenArtifact: (projectId, opts) => {
    cloneGuard('archOpenArtifact', [projectId, opts])
    rec('archOpenArtifact', [projectId, opts])
    return { ok: true, path: 'C:/mock/data/docs/架构图/' + String(projectId || 'p') + '-' + String((opts && opts.mode) || 'code') + '.html' }
  },
  // ── 整理体检桩（2026-10-30，卡 20261025-006）：两批清理候选一起回 ──
  cleanupScan: (days) => {
    rec('cleanupScan', [days])
    return {
      ok: true,
      days: 30,
      text: '没人碰过 2 张 · 驳回后没人管 1 张 · 挂着进行中没动 2 张',
      rule: '口径：没人碰过只算 agent 经 MCP 读卡（你在界面里点开不算）；“挂着进行中”只说明这个任务文件没被写过，'
        + '不代表有人在干、也不代表没人干 —— 它只是提醒你核一下：活干完了就关单，不干了就退回待办。'
        + '这三栏都是清理候选，不是优先级，也不代表"不重要"。',
      // 第三栏（2026-11-05 从通知中心挪进来）：夹具给 2 张，卡最久的排前面
      stalled: {
        count: 2,
        thresholdHours: 24,
        text: '挂着“进行中”超过 24 小时没动',
        rows: [
          { id: 'st-1', title: '挂了一周的进行中', hours: 168 },
          { id: 'st-2', title: '挂了两天的进行中', hours: 50 },
        ],
      },
      neverRead: {
        rows: [
          { id: 'nr-1', title: '没人读过的甲', project: 'demo', status: '待办', priority: '高', updated: '2026-09-01T00:00:00.000Z', reads: 0 },
          { id: 'nr-2', title: '没人读过的乙', project: 'demo', status: '待办', priority: '中', updated: '2026-09-02T00:00:00.000Z', reads: 0 },
        ],
        count: 2, openTotal: 5, windowEvents: 7, days: 30,
      },
      rework: {
        count: 1,
        oldestDays: 12,
        text: '1 张卡被驳回后没人再管（最早 12 天前）',
        rows: [{ id: 'rw-1', title: '被驳回的甲', reason: '按钮点不动', hasReason: true, ageDays: 12, updatedMs: 0 }],
      },
    }
  },
  // ── 需求矩阵（RICE）桩（2026-10-29）：页签此前在无头断言里完全没被打开过 ──
  // 夹具刻意做成“两条已拍板 + 一条没写理由 + 一条未拍板”，好让四种界面判断都能被验到。
  riceGet: () => {
    rec('riceGet', [])
    return {
      ok: true,
      path: 'E:/demo/task-data/rice-pool.md',
      pool: {
        budget: 100,
        items: [
          { eid: 'rice-task-k1', title: '要做的功能', origin: 'task:task-demo-001', R: 10, I: 3, C: 0.95, E_days: 3, E_cost: 85, evidence: '亲口要', by: 'hermes 2026-10-29', note: '每周省三次手工', verdict: '有效', decisionId: 'D-001', project: 'demo' },
          { eid: 'rice-task-k2', title: '没写理由就做了', origin: 'task:task-demo-002', R: 8, I: 2, C: 0.85, E_days: 2, E_cost: 10, evidence: '实测踩过', by: 'hermes 2026-10-29', note: '', verdict: '有效', decisionId: 'D-002', project: 'ghost-proj' },
          { eid: 'rice-ext-c1', title: '听起来很酷的东西', origin: 'external:c1', R: 2, I: 0.5, C: 0.6, E_days: 8, E_cost: 30, evidence: '纯直觉', by: 'hermes 2026-10-29', note: '听起来很酷，但没人要', verdict: 'CUT', decisionId: 'D-003', project: '' },
          { eid: 'rice-task-p1', title: '还没决定的', origin: 'task:task-demo-003', R: 5, I: 1, C: 0.7, E_days: 4, E_cost: 5, evidence: 'agent 共识', by: 'hermes 2026-10-29', note: '', verdict: '', decisionId: '', project: '' },
        ],
      },
    }
  },
  riceSetBudget: (n) => { rec('riceSetBudget', [n]); return { ok: true, pool: { budget: n, items: [] } } },
  riceUpsert: (items) => { cloneGuard('riceUpsert', [items]); rec('riceUpsert', [items]); return { ok: true, added: (items || []).length, updated: 0, rejected: [], warnings: [] } },
  riceDecide: (payload) => { cloneGuard('riceDecide', [payload]); rec('riceDecide', [payload]); return { ok: true } },
  llmGetPrices: () => {
    rec('llmGetPrices', [])
    return { ok: true, rows: store.prices.slice(), updatedAt: '2026-10-25T10:00:00.000Z' }
  },
  llmSetPrices: (rows) => {
    cloneGuard('llmSetPrices', [rows])
    rec('llmSetPrices', [rows])
    // 与真主进程同样的清洗口径：空模型名的行丢掉；价格原样收（夹具不做数值校验）
    const clean = (Array.isArray(rows) ? rows : [])
      .filter((r) => String((r && r.model) || '').trim())
      .map((r) => ({ model: String(r.model).trim(), in: String(r.in || '0'), out: String(r.out || '0') }))
    store.prices = clean
    return { ok: true, rows: clean.slice() }
  },
  llmGetConfig: () => ({}),
  llmSetConfig: () => ok(),
  llmResetConfig: () => ok(),
  llmTestConnection: () => ok(),
  // AI 规划写回层（2026-10-12 → 2026-11-20 按 D-149 删除）：桩随通道一起删了。
  // 规划走 dispatchDsh(project, 'plan')；MCP plan_draft 是另一条（D-153 弱支持保留）。
  // 新规划总览（2026-12-11）：顶部“规划”页与项目页详情共用。
  // 顶部页先拿所有项目计数；详情再按项目拿四块。夹具里 demo 有现状包/1 卷待答/2 条决定。
  planningOverviewAll: (projects) => {
    rec('planningOverviewAll', [projects])
    const items = {}
    for (const id of (Array.isArray(projects) ? projects : [])) {
      const pid = String(id)
      const demoAnswers = store.planningDemoAnswers || { q1: { kind: 'pick', k: 'A' } }
      const demoAnswered = Object.keys(demoAnswers).length
      items[pid] = {
        project: pid,
        packExists: pid === 'demo',
        packGeneratedAt: pid === 'demo' ? '2026-12-10 20:00' : '',
        pending: pid === 'demo' ? (demoAnswered >= 2 ? 0 : 1) : 0,
        answered: pid === 'demo' ? (demoAnswered >= 2 ? 1 : 0) : 0,
        decisions: pid === 'demo' ? 2 : 0,
        machine: pid === 'demo' ? 1 : 0,
        exclusions: 3,
      }
    }
    return { ok: true, items }
  },
  // 规划控制面 v0.2 最小控制台（2026-12-19）：demo 夹具让规划页能看见下一步 / 待答 / 账本。
  planningControlState: (project) => {
    rec('planningControlState', [String(project || '')])
    return planningControlMockState(project)
  },
  planningControlAnswer: (project, rowId, answer) => {
    rec('planningControlAnswer', [String(project || ''), String(rowId || ''), String(answer || '')])
    const pid = String(project || '')
    const s = planningControlMockState(pid)
    if (!s.exists) return { ok: false, errors: ['还没有规划会话'] }
    if (s.nextAction !== 'ask_user' || !s.selectedQuestion) {
      return { ok: false, errors: ['现在没有待回答的问题'], project: pid, file: s.file, nextAction: s.nextAction }
    }
    const text = String(answer === undefined || answer === null ? '' : answer).trim()
    if (!text) return { ok: false, errors: ['回答不能为空'], project: pid, file: s.file, nextAction: s.nextAction }
    const row = (s.session.brief.rows || []).find((r) => String(r.id) === String(rowId || ''))
    if (!row) return { ok: false, errors: ['找不到这一行：' + String(rowId || '')], project: pid, file: s.file, nextAction: s.nextAction }
    row.answer = text
    s.briefRevision = Number(s.briefRevision || 1) + 1
    s.session.brief.revision = s.briefRevision
    s.openWants = 0
    s.selectedQuestion = null
    s.nextAction = 'await_confirm'
    s.canConfirm = true
    s.rowStates = (s.rowStates || []).map((r) => String(r.id) === String(rowId || '')
      ? { ...r, state: 'valid', reasons: [], isOpenWant: false } : r)
    s.sessionState = 'active'
    s.session.state = 'active'
    store.planningControl = s
    return { ok: true, errors: [], project: pid, file: s.file, nextAction: s.nextAction, session: s.session, wake: { ok: true, at: '2026-12-19T00:00:00.000Z' } }
  },
  planningControlContinue: (project) => {
    rec('planningControlContinue', [String(project || '')])
    const pid = String(project || '')
    const s = planningControlMockState(pid)
    if (!s.exists) return { ok: false, error: '还没有规划会话，先点“开始规划”' }
    if (!['refresh_pack', 'plan_round', 'gate_round', 'delivery'].includes(String(s.nextAction || ''))) {
      return { ok: false, error: '当前下一步不需要 DSH 开回合（' + String(s.nextAction || '') + '）', nextAction: s.nextAction }
    }
    const action = String(s.nextAction || '')
    s.nextAction = 'await_round'
    s.sessionState = 'active'
    s.session.state = 'active'
    s.session.round = { id: 'round-mock-' + Date.now(), kind: action === 'refresh_pack' ? 'pack' : action === 'gate_round' ? 'gate' : action === 'delivery' ? 'delivery' : 'plan', openedAt: '2026-12-19T00:00:00.000Z' }
    store.planningControl = s
    return { ok: true, project: pid, path: '.dispatch-dsh/control-mock.md', at: '2026-12-19T00:00:00.000Z', nextAction: action }
  },
  planningControlEdit: (project, op) => {
    const pid = String(project || '')
    const s = planningControlMockState(pid)
    if (!s.exists) return { ok: false, errors: ['还没有规划会话'] }
    const row = (s.session.brief.rows || []).find((r) => String(r.id) === String(op && op.id || ''))
    if (!row) return { ok: false, errors: ['规划账本没有这行：' + String(op && op.id || '')] }
    if (op && op.text !== undefined) row.text = String(op.text)
    s.briefRevision = Number(s.briefRevision || 1) + 1
    s.session.brief.revision = s.briefRevision
    store.planningControl = s
    return { ok: true, errors: [], project: pid, file: s.file, nextAction: s.nextAction, session: s.session }
  },
  planningControlConfirm: (project) => {
    const pid = String(project || '')
    const s = planningControlMockState(pid)
    if (!s.exists) return { ok: false, errors: ['还没有规划会话'] }
    if (s.nextAction !== 'await_confirm' || !s.canConfirm) {
      return {
        ok: false,
        errors: ['当前不能确认（下一步：' + String(s.nextAction || 'plan_round') + '）'],
        project: pid, file: s.file, nextAction: s.nextAction, session: s.session,
      }
    }
    s.session.state = 'committed'
    s.sessionState = 'committed'
    s.session.commit = { revision: s.briefRevision || 2, at: '2026-12-19T00:00:00.000Z', by: 'user' }
    s.nextAction = 'export'
    s.canConfirm = false
    store.planningControl = s
    return { ok: true, errors: [], project: pid, file: s.file, nextAction: 'export', session: s.session }
  },
  planningControlResume: (project) => {
    const pid = String(project || '')
    const s = planningControlMockState(pid)
    if (!s.exists) return { ok: false, errors: ['还没有规划会话'] }
    if (s.nextAction !== 'blocked') {
      return { ok: false, errors: ['当前没有被阻断（下一步：' + String(s.nextAction || '') + '）'], project: pid, file: s.file, nextAction: s.nextAction, session: s.session }
    }
    s.session.state = 'active'
    s.sessionState = 'active'
    s.session.blockedReason = ''
    s.nextAction = 'plan_round'
    store.planningControl = s
    return { ok: true, errors: [], project: pid, file: s.file, nextAction: 'plan_round', session: s.session }
  },
  planningControlExport: (project) => {
    const pid = String(project || '')
    const s = planningControlMockState(pid)
    if (!s.exists) return { ok: false, errors: ['还没有规划会话'] }
    if (s.nextAction !== 'export') {
      return { ok: false, errors: ['当前下一步是 ' + String(s.nextAction || '') + '，不是 export'], project: pid, file: s.file, nextAction: s.nextAction, session: s.session }
    }
    const prior = s.session.lastExport
    if (prior && Array.isArray(prior.taskIds) && prior.taskIds.length) {
      return { ok: true, errors: [], project: pid, file: s.file, taskIds: prior.taskIds.slice(), rowIds: (prior.rowIds || []).slice(), existed: true, nextAction: 'export' }
    }
    const slices = (s.session.brief.rows || []).filter((r) => String(r.kind || '') === 'slice')
    if (!slices.length) return { ok: false, errors: ['规划账本没有 slice 行，不能导出为空'], project: pid, file: s.file, nextAction: 'export', session: s.session }
    const taskIds = slices.map((r) => 'task-fixture-' + String(r.id))
    s.session.lastExport = { at: '2026-12-19T00:00:00.000Z', briefRevision: s.briefRevision || 2, taskIds, rowIds: slices.map((r) => String(r.id)) }
    store.planningControl = s
    return { ok: true, errors: [], project: pid, file: s.file, taskIds, rowIds: s.session.lastExport.rowIds, existed: false, nextAction: 'export' }
  },
  // S-01 IBIS 第一版（2026-12-13）：只读议题文件；夹具给 demo 两条议题（含嵌套）。
  ibisList: (project) => {
    const pid = String(project || '')
    rec('ibisList', [pid])
    return {
      project: pid,
      exists: pid === 'demo',
      file: '议题/' + pid + '.md',
      problems: [],
      issues: pid === 'demo' ? [
        {
          id: 'I-001', title: '规划功能该产出什么', parent: '', status: '已答', source: '用户原话',
          positions: [
            {
              id: 'P-001', title: '一份能读的规划文档 + 问卷', status: '采纳',
              arguments: [
                { stance: 'pro', text: '文档能解释目标 / 里程碑 / 验收' },
                { stance: 'con', text: '生成要开一次 DSH 会话' },
              ],
            },
            {
              id: 'P-002', title: '阶段卡 + 规划备忘卡', status: '否决',
              arguments: [{ stance: 'con', text: '用户说卡说明不了什么' }],
            },
          ],
        },
        {
          id: 'I-002', title: '人工决定写在哪', parent: 'I-001', status: '已答', source: '用户原话',
          positions: [
            {
              id: 'P-003', title: '读 task-data/决定.md', status: '采纳',
              arguments: [{ stance: 'pro', text: '13 条新决定都在这' }],
            },
          ],
        },
      ] : [],
    }
  },
  // S-03 项目管理模板（2026-12-13）：套用只写 task-data/模板/<项目>/<模板>.md。
  templateApply: (project, templateId) => {
    const pid = String(project || '')
    const tid = String(templateId || '')
    rec('templateApply', [pid, tid])
    if (pid === 'demo') {
      store.planningTemplateConfig = {
        id: tid, name: tid === 'research' ? '市场调研与竞品分析' : '产品需求全流程',
        summary: tid === 'research' ? '深度调研、竞品拆解、报告评审' : '从需求规划、PRD 到研发测试验收',
        workRules: ['模板带来的工作规则'], skills: ['fangcun-bridge'],
      }
    }
    return {
      ok: true,
      path: 'E:/demo/task-data/项目配置/' + pid + '.md',
      relPath: '项目配置/' + pid + '.md',
      title: tid,
      templateId: tid,
      ...(tid === 'research' ? { competitorTaskPath: 'E:/demo/task-data/competitors/demo/采集任务单-2026-12-15.md', competitorsPreset: true } : {}),
    }
  },
  planningApprove: (project) => {
    const pid = String(project || '')
    rec('planningApprove', [pid])
    // 真 IPC 会往规划产物里写一行 `> 批准：…`，再读就是已批准 —— 夹具跟着翻状态，
    // 否则“批准后建施工卡”这条路在断言里永远是“批准了但页面没变”（假象）。
    if (pid === 'demo') {
      store.planningPlanApproved = true
      store.planningPlanRejected = false
      store.planningPlanRejectReason = ''
    }
    return { ok: true, approvedAt: '2026-12-11 10:40' }
  },
  planningWithdraw: (project) => {
    const pid = String(project || '')
    rec('planningWithdraw', [pid])
    if (pid === 'demo') {
      if (!store.planningPlanApproved) return { ok: false, error: '规划还没批准，没有可撤回的批准' }
      if (store.planningCurrentTask && store.planningCurrentTask.exists) {
        return { ok: false, error: '已有当前施工卡，不能直接撤回批准；先处理这张卡，再撤回' }
      }
      store.planningPlanApproved = false
    }
    return { ok: true, withdrawnAt: '2026-12-16 16:50' }
  },
  // 2026-12-16（用户：规划产物没有否决、不能改，只能批准）：读全文 / 保存 / 否决。
  planningReadArtifact: (project) => {
    const pid = String(project || '')
    rec('planningReadArtifact', [pid])
    return { ok: true, text: String(store.planningPlanText || DEMO_PLAN_TEXT) }
  },
  planningSaveArtifact: (project, text) => {
    const pid = String(project || '')
    const next = String(text || '')
    rec('planningSaveArtifact', [pid, next])
    if (!next.trim()) return { ok: false, error: '规划内容为空，没保存' }
    if (pid === 'demo') {
      store.planningPlanText = next
      store.planningPlanApproved = false
      store.planningPlanRejected = false
      store.planningPlanRejectReason = ''
    }
    return { ok: true }
  },
  planningReject: (project, reason) => {
    const pid = String(project || '')
    const why = String(reason || '').trim()
    rec('planningReject', [pid, why])
    if (!why) return { ok: false, error: '否决理由必填' }
    if (pid === 'demo') {
      store.planningPlanApproved = false
      store.planningPlanRejected = true
      store.planningPlanRejectReason = why
      store.planningPlanRejectedAt = '2026-12-16 11:45'
    }
    return { ok: true, rejectedAt: '2026-12-16 11:45', reason: why }
  },
  planningApproveSoft: (project) => {
    const pid = String(project || '')
    rec('planningApproveSoft', [pid])
    if (pid === 'demo') {
      store.planningSoft = Object.assign({}, store.planningSoft || {}, {
        reviewed: true, reviewedAt: '2026-12-11 11:20', merged: false,
      })
    }
    return { ok: true, reviewedAt: '2026-12-11 11:20' }
  },
  // 2026-12-19 晚：需求开工访谈回到规划页 —— 先补一个读口夹具，与真主进程 readRequirements 同形状。
  requirementsRead: (project) => {
    const pid = String(project || '')
    rec('requirementsRead', [pid])
    const demo = pid === 'demo' || (pid === 'demo2' && !!store.planningDemo2Req)
    return {
      ok: true,
      exists: demo,
      path: 'E:/demo/task-data/需求/' + pid + '.md',
      relPath: 'task-data/需求/' + pid + '.md',
      title: demo ? pid + ' 需求' : '',
      sections: demo ? [
        { title: '成功标准', body: '- 用户看一眼，说“好”，不用再问' },
        { title: '最小成品', body: '- 一个能打开、能截图的项目页' },
        { title: '机检', body: '- 打开页面无报错' },
        { title: '人检', body: '- 截图给用户看' },
        { title: '不做', body: '- 不做第二套状态机' },
        { title: '未决问题', body: '- Q-001 · 入口放哪个页签 · 状态：待答\n- Q-002 · 规划产物要不要改成交付物切片 · 状态：待答' },
        { title: '来源', body: '- 用户原话' },
      ] : [],
      missingSections: demo ? [] : ['成功标准', '最小成品', '机检', '人检', '不做', '未决问题', '来源'],
      success: demo ? '用户看一眼，说“好”，不用再问' : '',
      questions: pid === 'demo' ? [
        { id: 'Q-001', text: '入口放哪个页签', source: '', status: '待答' },
        { id: 'Q-002', text: '规划产物要不要改成交付物切片', source: '', status: '待答' },
      ] : [],
      duplicates: [],
      issues: [],
    }
  },
  // 2026-12-15：需求写入口 / 资源日历 / 验收页（夹具只记录调用并返回 ok）。
  requirementsSave: (project, patch) => {
    const pid = String(project || '')
    rec('requirementsSave', [pid, patch])
    return { ok: true, path: 'E:/demo/task-data/需求/' + pid + '.md', relPath: 'task-data/需求/' + pid + '.md' }
  },
  requirementsAddQuestion: (project, input) => {
    const pid = String(project || '')
    rec('requirementsAddQuestion', [pid, input])
    return { ok: true, id: 'Q-003', relPath: 'task-data/需求/' + pid + '.md' }
  },
  requirementsSetQuestionStatus: (project, id, status) => {
    const pid = String(project || '')
    rec('requirementsSetQuestionStatus', [pid, id, status])
    return { ok: true }
  },
  // 筹划（2026-12-22）：独立记录；与主进程 shapePlanning.ts 同一套返回形状。
  shapeList: () => {
    rec('shapeList')
    const rows = (store.shapes || []).slice().sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)))
    return { ok: true, records: rows.map(shapeSummaryOf), dir: 'E:/demo/task-data/筹划' }
  },
  shapeRead: (id) => {
    const rid = String(id || '')
    rec('shapeRead', [rid])
    const row = (store.shapes || []).find((x) => x.id === rid)
    return {
      ok: true,
      exists: !!row,
      record: row ? shapeCopy(row) : undefined,
      path: 'E:/demo/task-data/筹划/' + rid + '.json',
      relPath: 'task-data/筹划/' + rid + '.json',
    }
  },
  shapeStart: (input) => {
    const idea = String((input && input.idea) || '').trim()
    const project = String((input && input.project) || '').trim()
    rec('shapeStart', [input])
    if (!idea) return { ok: false, error: '先说一句你想做成什么样' }
    if (store.shapeFailNext) { store.shapeFailNext = false; return { ok: false, error: '夹具：筹划记录写不进去' } }
    const at = new Date().toISOString()
    const id = 'sh-mock-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 6)
    const title = String((input && input.title) || idea).trim()
    const row = {
      version: 1, id, title, idea, status: 'draft', createdAt: at, updatedAt: at,
      project, sessionId: '', rounds: [], rejected: [], open: [], doc: null, sheet: null, sources: [],
    }
    if (!Array.isArray(store.shapes)) store.shapes = []
    store.shapes.unshift(row)
    return { ok: true, record: shapeCopy(row), relPath: 'task-data/筹划/' + id + '.json' }
  },
  shapeSign: (id) => {
    const rid = String(id || '')
    rec('shapeSign', [rid])
    const row = (store.shapes || []).find((x) => x.id === rid)
    if (!row) return { ok: false, error: '没有这条筹划（可能被删了）' }
    if (row.status === 'draft' || row.status === 'talking') return { ok: false, error: '这间筹划还没出稿 —— 先在 DSH 里把话问完说过“行了”，再来签收' }
    if (!row.doc || !row.sheet) return { ok: false, error: '还没有可签收的说明和一眼全的表' }
    if (row.status === 'rejected') return { ok: false, error: '这份筹划已判否关张，不能再签收' }
    if (row.status === 'ready') row.status = String(row.project || '').trim() ? 'project' : 'signed'
    if ((row.status === 'signed' || row.status === 'project') && !String(row.brief || '').trim() && row.doc) {
      row.brief = [
        `- 目标与交付物：${String(row.doc.what || '').slice(0, 200)}`,
        `- 硬边界：${String(row.doc.principles || '').slice(0, 160)}`,
        `- 已定技术约束：${String(row.doc.tech || '').slice(0, 160)}`,
      ].join('\n')
    }
    row.updatedAt = new Date().toISOString()
    return { ok: true, status: row.status, record: shapeCopy(row) }
  },
  shapeRejectSign: (id) => {
    const rid = String(id || '')
    rec('shapeRejectSign', [rid])
    const row = (store.shapes || []).find((x) => x.id === rid)
    if (!row) return { ok: false, error: '没有这条筹划（可能被删了）' }
    if (row.status !== 'ready') return { ok: false, error: '只有待签收的筹划可以退回重谈' }
    row.status = 'talking'
    row.updatedAt = new Date().toISOString()
    return { ok: true, status: row.status, record: shapeCopy(row) }
  },
  shapeReject: (id) => {
    const rid = String(id || '')
    rec('shapeReject', [rid])
    const row = (store.shapes || []).find((x) => x.id === rid)
    if (!row) return { ok: false, error: '没有这条筹划（可能被删了）' }
    if (row.status === 'rejected') return { ok: true, record: shapeCopy(row) }
    if (row.status === 'accepted') return { ok: false, error: '这份筹划已验收；要判否请先撤回验收' }
    row.status = 'rejected'
    row.rejectedAt = new Date().toISOString()
    row.updatedAt = row.rejectedAt
    return { ok: true, record: shapeCopy(row) }
  },
  shapeCancel: (id) => {
    const rid = String(id || '')
    rec('shapeCancel', [rid])
    const list = Array.isArray(store.shapes) ? store.shapes : []
    const at = list.findIndex((x) => x.id === rid)
    if (at < 0) return { ok: false, error: '没有这条筹划（可能已经被撤销）' }
    const [row] = list.splice(at, 1)
    if (!Array.isArray(store.cancelledShapes)) store.cancelledShapes = []
    store.cancelledShapes.push({ ...shapeCopy(row), cancelledAt: new Date().toISOString() })
    return { ok: true, path: 'E:/demo/task-data/筹划/.cancelled/' + rid + '.json', relPath: 'task-data/筹划/.cancelled/' + rid + '.json' }
  },
  shapeLinkProject: (id, projectId) => {
    const rid = String(id || '')
    const pid = String(projectId || '')
    rec('shapeLinkProject', [rid, pid])
    const row = (store.shapes || []).find((x) => x.id === rid)
    if (!row) return { ok: false, error: '没有这条筹划' }
    if (row.status === 'rejected') return { ok: false, error: '这份筹划已判否关张，不能再挂项目' }
    if (row.status === 'draft' || row.status === 'talking' || row.status === 'ready') return { ok: false, error: '先签收这份筹划，再挂到项目' }
    row.project = pid
    if (!pid) {
      if (row.status === 'project') row.status = 'signed'
    } else if (row.status === 'signed' || row.status === 'project') {
      row.status = 'project'
    }
    row.updatedAt = new Date().toISOString()
    return { ok: true, record: shapeCopy(row) }
  },
  shapeMarkTalking: (id, sessionId) => {
    const rid = String(id || '')
    rec('shapeMarkTalking', [rid, sessionId])
    const row = (store.shapes || []).find((x) => x.id === rid)
    if (!row) return { ok: false, error: '没有这条筹划' }
    if (row.status === 'rejected') return { ok: false, error: '这份筹划已判否关张，不能再发起对话' }
    if (sessionId) row.sessionId = String(sessionId)
    if (row.status === 'draft') row.status = 'talking'
    row.updatedAt = new Date().toISOString()
    return { ok: true, record: shapeCopy(row) }
  },
  shapeMarkDispatched: (id, sessionId, dispatchAgent) => {
    const rid = String(id || '')
    rec('shapeMarkDispatched', [rid, sessionId, dispatchAgent])
    const row = (store.shapes || []).find((x) => x.id === rid)
    if (!row) return { ok: false, error: '没有这条筹划' }
    if (row.status === 'rejected') return { ok: false, error: '这份筹划已判否关张，不能再派单' }
    if (row.status === 'draft' || row.status === 'talking' || row.status === 'ready') return { ok: false, error: '先签收这份筹划，再派出去开工' }
    if (sessionId) row.sessionId = String(sessionId)
    if (dispatchAgent === 'DSH' || dispatchAgent === '其他 AI') row.dispatchAgent = dispatchAgent
    row.status = 'dispatched'
    row.updatedAt = new Date().toISOString()
    return { ok: true, record: shapeCopy(row) }
  },
  shapeAccept: (id) => {
    const rid = String(id || '')
    rec('shapeAccept', [rid])
    const row = (store.shapes || []).find((x) => x.id === rid)
    if (!row) return { ok: false, error: '没有这条筹划' }
    if (row.status === 'accepted') return { ok: true, record: shapeCopy(row) }
    if (row.status !== 'signed' && row.status !== 'project' && row.status !== 'dispatched') {
      return { ok: false, error: '先签收这份筹划，再来验收' }
    }
    row.acceptedFrom = row.status
    row.status = 'accepted'
    row.acceptedAt = new Date().toISOString()
    row.updatedAt = row.acceptedAt
    return { ok: true, record: shapeCopy(row) }
  },
  shapeReopenAccept: (id) => {
    const rid = String(id || '')
    rec('shapeReopenAccept', [rid])
    const row = (store.shapes || []).find((x) => x.id === rid)
    if (!row) return { ok: false, error: '没有这条筹划' }
    if (row.status !== 'accepted') return { ok: false, error: '这份筹划还没验收' }
    let back = row.acceptedFrom === 'signed' || row.acceptedFrom === 'project' || row.acceptedFrom === 'dispatched'
      ? row.acceptedFrom : 'dispatched'
    if (back === 'project' && !String(row.project || '').trim()) back = 'signed'
    if (back === 'signed' && String(row.project || '').trim()) back = 'project'
    row.status = back
    delete row.acceptedAt
    delete row.acceptedFrom
    row.updatedAt = new Date().toISOString()
    return { ok: true, record: shapeCopy(row) }
  },
  // 2026-12-30（卡 1229 筹划验收加机检 · 先 A）：界面点“先跑判据”真调这条（桩不真起进程）
  shapeCheckAcceptance: (input) => {
    const rid = String((input && input.id) || '')
    rec('shapeCheckAcceptance', [rid, input && input.repo])
    const row = (store.shapes || []).find((x) => x.id === rid)
    if (!row) return { ok: false, error: '读不到这条筹划' }
    const acc = String((row.doc && row.doc.acceptance) || '')
    // 2026-12-30（卡 1229 · B）：新字段 acceptanceChecks 优先；旧记录回退解析 acceptance 原文。
    const explicitChecks = Array.isArray(row.doc && row.doc.acceptanceChecks) ? row.doc.acceptanceChecks : null
    const checkLines = (explicitChecks && explicitChecks.length) ? explicitChecks : acc.split(/\r?\n/)
    const criteria = checkLines
      .map((s) => s.replace(/^\s*[-*+]\s+/, '').trim())
      .filter((s) => /^(cmd|str|num|file)\s*[:：]/i.test(s))
    if (!criteria.length) {
      return { ok: true, id: rid, criteria: [], hasCriteria: false, results: [], total: 0, passed: 0, failed: 0, unknown: 0, repo: 'C:/mock-repo' }
    }
    const results = criteria.map((line) => {
      const kind = line.split(/[:：]/)[0].trim().toLowerCase()
      const state = /\bFAIL\b/.test(line) ? 'fail' : (/\bUNKNOWN\b/.test(line) ? 'unknown' : 'pass')
      return {
        ok: state === 'pass', state, kind,
        detail: '（桩）' + (state === 'pass' ? '通过' : state === 'fail' ? '未过' : '判不了'),
        evidence: {}, raw: line,
      }
    })
    return {
      ok: true, id: rid, criteria, hasCriteria: true, results,
      total: results.length,
      passed: results.filter((x) => x.state === 'pass').length,
      failed: results.filter((x) => x.state === 'fail').length,
      unknown: results.filter((x) => x.state === 'unknown').length,
      repo: 'C:/mock-repo',
    }
  },
  shapeLogs: (id) => {
    const rid = String(id || '')
    rec('shapeLogs', [rid])
    const rows = logsForShapeStub(store.logs, rid)
    return { ok: true, logs: JSON.parse(JSON.stringify(rows)) }
  },
  shapeAdoptLog: (id, logId) => {
    const rid = String(id || '')
    const lid = String(logId || '')
    rec('shapeAdoptLog', [rid, lid])
    const row = (store.shapes || []).find((x) => x.id === rid)
    if (!row) return { ok: false, error: '没有这条筹划' }
    if (row.status === 'rejected') return { ok: false, error: '这份筹划已判否关张，不能再接管日志' }
    if (row.status === 'draft' || row.status === 'talking' || row.status === 'ready') return { ok: false, error: '先签收这份筹划，再接管在跑日志' }
    if (row.status === 'accepted') return { ok: false, error: '这份筹划已验收，不能再接管在跑日志' }
    const all = Array.isArray(store.logs) ? store.logs : []
    const log = all.find((l) => String(l.id) === lid)
    if (!log) return { ok: false, error: '没有这条日志' }
    const owners = logShapeOwnersStub(all)
    const own = owners.get(lid) || ''
    if (own) {
      if (own === rid) return { ok: true, already: true, record: shapeCopy(row), log: JSON.parse(JSON.stringify(log)) }
      return { ok: false, error: `这条日志已经属于另一份筹划（${own}），不能抢` }
    }
    if (all.some((l) => String(l.continueFrom || '') === lid)) {
      return { ok: false, error: '这条日志后面还有续写，只能接管当前链尾' }
    }
    log.fromShape = rid
    return { ok: true, record: shapeCopy(row), log: JSON.parse(JSON.stringify(log)) }
  },
  shapeWorkPrompt: (id, opts) => {
    const rid = String(id || '')
    rec('shapeWorkPrompt', [rid, opts])
    const row = (store.shapes || []).find((x) => x.id === rid)
    if (!row) return { ok: false, error: '没有这条筹划' }
    if (row.status === 'rejected') return { ok: false, error: '这份筹划已判否关张，不能再派单' }
    const brief = String(row.brief || '').trim() || [
      `- 目标与交付物：${String(row.doc && row.doc.what || '').slice(0, 200)}`,
      `- 硬边界：${String(row.doc && row.doc.principles || '').slice(0, 160)}`,
      `- 已定技术约束：${String(row.doc && row.doc.tech || '').slice(0, 160)}`,
    ].join('\n')
    const lines = [
      '【按筹划开工】用户已签收这份筹划，按下面的开工简报和验收标准做。',
      `项目：${row.project || '未挂项目（使用 DSH 默认工作区）'}`,
      `任务：${row.title || row.id}`,
      '规范：未建（不要自行新增功能 / 依赖）',
      '',
      '## 开工简报',
      brief,
      '',
      '## 验收标准（原文，一字不改）',
      String((row.doc && row.doc.acceptance) || ''),
    ]
    // 2026-12-30（卡 1229 · B）：结构化验收 —— 机检判据（新字段优先，旧记录回退原文）+ 人检条目
    const explicitChecks2 = Array.isArray(row.doc && row.doc.acceptanceChecks) ? row.doc.acceptanceChecks : null
    const checkLines2 = (explicitChecks2 && explicitChecks2.length) ? explicitChecks2
      : String((row.doc && row.doc.acceptance) || '').split(/\r?\n/)
    const checks2 = checkLines2.map((s) => String(s).replace(/^\s*[-*+]\s+/, '').trim())
      .filter((s) => /^(cmd|str|num|file)\s*[:：]/i.test(s))
    const human2 = (Array.isArray(row.doc && row.doc.acceptanceHuman) ? row.doc.acceptanceHuman : [])
      .map((s) => String(s).replace(/^\s*[-*+]\s+/, '').trim()).filter(Boolean)
    if (checks2.length || human2.length) {
      lines.push('', '## 验收标准（机检 / 人检）', '')
      if (checks2.length) lines.push(`机检判据（${checks2.length} 条，真跑 cmd / str / num / file）：`, ...checks2.map((x) => `- ${x}`))
      if (human2.length) lines.push('', '人检条目：', ...human2.map((x) => `- ${x}`))
    }
    lines.push('', '签收稿是边界：不要改方向、不要扩范围；不要改 task-data/筹划/ 里签过的记录；有疑问先问用户。')
    if (opts && opts.relay !== false) {
      const chain = logsForShapeStub(store.logs, rid)
      const tail = chain.length ? chain[chain.length - 1] : null
      const next = String((tail && tail.nextSteps) || '').trim()
      if (tail && (next || (opts && opts.includeFull === true && String(tail.content || '').trim()))) {
        lines.push('', '## 上一轮接力', `上一轮日志：${tail.id}（${tail.title || ''}）`)
        if (next) lines.push('下一步：', next.slice(0, 500))
        if (opts && opts.includeFull === true && tail.content) lines.push('', '上一轮全文：', String(tail.content))
        lines.push('', '接着上一轮继续；这一轮没做完，把下一步写回新日志。')
      }
    }
    const text = lines.join('\n')
    return { ok: true, text, chars: text.length, relPath: `task-data/筹划/${rid}.md` }
  },
  shapeExport: (id) => {
    const rid = String(id || '')
    rec('shapeExport', [rid])
    const row = (store.shapes || []).find((x) => x.id === rid)
    if (!row) return { ok: false, error: '没有这条筹划' }
    if (!row.doc || !row.sheet) return { ok: false, error: '还没出稿，没有可导出的说明' }
    return { ok: true, path: 'E:/demo/task-data/筹划/' + rid + '.md', relPath: 'task-data/筹划/' + rid + '.md' }
  },
  // ── 规划答卷（2026-12-28）：与主进程 plam-answer-ipc.ts 同形状 ─────────────────
  planAnswerList: (project) => {
    rec('planAnswerList', [project])
    const pid = String(project || '').trim()
    const rows = (store.planAnswers || []).filter((x) => !pid || x.project === pid)
    return { ok: true, records: JSON.parse(JSON.stringify(rows)) }
  },
  planAnswerRead: (id) => {
    const rid = String(id || '')
    rec('planAnswerRead', [rid])
    const row = (store.planAnswers || []).find((x) => x.id === rid)
    return row ? { ok: true, exists: true, record: JSON.parse(JSON.stringify(row)) } : { ok: true, exists: false }
  },
  planAnswerCreate: (project, question, fromBlockerFlag, attachments) => {
    const pid = String(project || '').trim()
    const q = String(question || '').trim()
    const fromFlag = String(fromBlockerFlag || '').trim()
    const atts = (Array.isArray(attachments) ? attachments : []).map((x) => String(x || '').trim()).filter(Boolean)
    rec('planAnswerCreate', [pid, q, fromFlag, atts])
    if (!pid) return { ok: false, error: '缺项目 id' }
    if (!q) return { ok: false, error: '问题是空的 —— 写一句再开规划' }
    const now = new Date().toISOString()
    const row = {
      version: 1, id: 'pa-mock-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 6),
      project: pid, question: q, status: 'asking', createdAt: now, updatedAt: now,
      dispatchedAt: '', answeredAt: '', signedAt: '', rejectedAt: '', rejectReason: '',
      sessionId: '', error: '', diagnosis: [], options: [], chosenOption: '', standards: [], steps: [],
      notes: '', recipeProposal: null, recipeAdopted: false, convertedTaskIds: [], fromBlockerFlag: fromFlag,
      attachments: atts,
    }
    store.planAnswers = Array.isArray(store.planAnswers) ? store.planAnswers : []
    store.planAnswers.unshift(row)
    return { ok: true, record: JSON.parse(JSON.stringify(row)), duplicate: false }
  },
  planAnswerMarkDispatched: (id) => {
    const rid = String(id || '')
    rec('planAnswerMarkDispatched', [rid])
    const row = (store.planAnswers || []).find((x) => x.id === rid)
    if (!row) return { ok: false, error: '没有这份规划答卷' }
    row.status = 'asking'
    row.error = ''
    row.dispatchedAt = new Date().toISOString()
    row.updatedAt = row.dispatchedAt
    return { ok: true, record: JSON.parse(JSON.stringify(row)) }
  },
  planAnswerFail: (id, error) => {
    const rid = String(id || '')
    rec('planAnswerFail', [rid, String(error || '')])
    const row = (store.planAnswers || []).find((x) => x.id === rid)
    if (!row) return { ok: false, error: '没有这份规划答卷' }
    if (row.status === 'answered' || row.status === 'signed') return { ok: true, record: JSON.parse(JSON.stringify(row)) }
    row.error = String(error || '')
    row.updatedAt = new Date().toISOString()
    return { ok: true, record: JSON.parse(JSON.stringify(row)) }
  },
  planAnswerSign: (id) => {
    const rid = String(id || '')
    rec('planAnswerSign', [rid])
    const row = (store.planAnswers || []).find((x) => x.id === rid)
    if (!row) return { ok: false, error: '没有这份规划答卷' }
    if (row.status === 'signed') return { ok: true, record: JSON.parse(JSON.stringify(row)), addedStandards: 0 }
    if (row.status !== 'answered') return { ok: false, error: '还没有回答卷 —— 等 DSH 把答卷写回来，再来签收' }
    const now = new Date().toISOString()
    store.planStandards = store.planStandards || {}
    const doc = store.planStandards[row.project] || { version: 1, project: row.project, standards: [] }
    let added = 0
    for (const s of row.standards || []) {
      if (!(doc.standards || []).some((x) => x.text === s.text)) {
        doc.standards = doc.standards || []
        doc.standards.push({ id: 'std-mock-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 5), text: s.text, active: true, fromAnswer: rid, fromOption: s.fromOption || row.chosenOption || '', source: s.source || '', createdAt: now, updatedAt: now })
        added += 1
      }
    }
    doc.updatedAt = now
    store.planStandards[row.project] = doc
    row.status = 'signed'
    row.signedAt = now
    row.updatedAt = now
    return { ok: true, record: JSON.parse(JSON.stringify(row)), addedStandards: added }
  },
  planAnswerReject: (id, reason) => {
    const rid = String(id || '')
    rec('planAnswerReject', [rid, String(reason || '')])
    const row = (store.planAnswers || []).find((x) => x.id === rid)
    if (!row) return { ok: false, error: '没有这份规划答卷' }
    if (row.status !== 'answered') return { ok: false, error: '还没有回答卷可打回' }
    row.status = 'rejected'
    row.rejectedAt = new Date().toISOString()
    row.rejectReason = String(reason || '')
    row.updatedAt = row.rejectedAt
    return { ok: true, record: JSON.parse(JSON.stringify(row)) }
  },
  planAnswerConvert: (id) => {
    const rid = String(id || '')
    rec('planAnswerConvert', [rid])
    const row = (store.planAnswers || []).find((x) => x.id === rid)
    if (!row) return { ok: false, error: '没有这份规划答卷' }
    if (row.status !== 'signed') return { ok: false, error: '先签收这份答卷，再转任务卡' }
    const ids = (row.steps || []).map((_, i) => 'task-imag-' + (i + 1))
    row.convertedTaskIds = ids
    row.updatedAt = new Date().toISOString()
    return { ok: true, taskIds: ids, created: ids.length, record: JSON.parse(JSON.stringify(row)) }
  },
  planAnswerRecipeRead: (project) => {
    const pid = String(project || '').trim()
    rec('planAnswerRecipeRead', [pid])
    const doc = store.planRecipes && store.planRecipes[pid]
    if (!doc) {
      return { ok: true, exists: false, recipe: { runCommand: '', previewUrl: '', screenshotCommand: '', screenshotScript: '', viewport: '', notes: '' } }
    }
    return { ok: true, exists: true, recipe: JSON.parse(JSON.stringify(doc.recipe || {})), updatedAt: doc.updatedAt || '' }
  },
  planAnswerRecipeSave: (project, recipe) => {
    const pid = String(project || '').trim()
    rec('planAnswerRecipeSave', [pid, recipe])
    const now = new Date().toISOString()
    const copy = JSON.parse(JSON.stringify(recipe || {}))
    store.planRecipes = store.planRecipes || {}
    store.planRecipes[pid] = { version: 1, project: pid, recipe: copy, updatedAt: now }
    return { ok: true, recipe: copy, updatedAt: now }
  },
  planAnswerRecipeAdopt: (id) => {
    const rid = String(id || '')
    rec('planAnswerRecipeAdopt', [rid])
    const row = (store.planAnswers || []).find((x) => x.id === rid)
    if (!row) return { ok: false, error: '没有这份规划答卷' }
    if (!row.recipeProposal) return { ok: false, error: '这份答卷没有带回配方建议' }
    const copy = JSON.parse(JSON.stringify(row.recipeProposal))
    store.planRecipes = store.planRecipes || {}
    store.planRecipes[row.project] = { version: 1, project: row.project, recipe: copy, updatedAt: new Date().toISOString() }
    row.recipeAdopted = true
    row.updatedAt = new Date().toISOString()
    return { ok: true, record: JSON.parse(JSON.stringify(row)), recipe: copy }
  },
  planAnswerStandardsRead: (project) => {
    const pid = String(project || '').trim()
    rec('planAnswerStandardsRead', [pid])
    const doc = store.planStandards && store.planStandards[pid]
    if (!doc) return { ok: true, exists: false, standards: [] }
    return { ok: true, exists: true, standards: JSON.parse(JSON.stringify(doc.standards || [])) }
  },
  planAnswerStandardsAdd: (project, text, opts) => {
    const pid = String(project || '').trim()
    const t = String(text || '').trim()
    rec('planAnswerStandardsAdd', [pid, t, opts])
    if (!t) return { ok: false, error: '标准是空的' }
    store.planStandards = store.planStandards || {}
    const doc = store.planStandards[pid] || { version: 1, project: pid, standards: [] }
    const dup = (doc.standards || []).find((s) => s.text === t)
    if (dup) return { ok: true, standard: JSON.parse(JSON.stringify(dup)), duplicate: true }
    const now = new Date().toISOString()
    const standard = { id: 'std-mock-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 5), text: t, active: true, fromAnswer: '', fromOption: '', source: '', createdAt: now, updatedAt: now }
    doc.standards = [...(doc.standards || []), standard]
    doc.updatedAt = now
    store.planStandards[pid] = doc
    return { ok: true, standard: JSON.parse(JSON.stringify(standard)), duplicate: false }
  },
  planAnswerStandardsUpdate: (project, sid, text) => {
    const pid = String(project || '').trim()
    rec('planAnswerStandardsUpdate', [pid, String(sid || ''), String(text || '')])
    const doc = store.planStandards && store.planStandards[pid]
    if (!doc) return { ok: false, error: '读不到项目标准清单' }
    const row = (doc.standards || []).find((s) => s.id === sid)
    if (!row) return { ok: false, error: '没有这条项目标准' }
    row.text = String(text || '').trim() || row.text
    row.updatedAt = new Date().toISOString()
    return { ok: true, standard: JSON.parse(JSON.stringify(row)) }
  },
  planAnswerStandardsSetActive: (project, sid, active) => {
    const pid = String(project || '').trim()
    rec('planAnswerStandardsSetActive', [pid, String(sid || ''), active])
    const doc = store.planStandards && store.planStandards[pid]
    if (!doc) return { ok: false, error: '读不到项目标准清单' }
    const row = (doc.standards || []).find((s) => s.id === sid)
    if (!row) return { ok: false, error: '没有这条项目标准' }
    row.active = active === true
    row.updatedAt = new Date().toISOString()
    return { ok: true, standard: JSON.parse(JSON.stringify(row)) }
  },
  planAnswerImageDataUrl: (project, path) => {
    rec('planAnswerImageDataUrl', [String(project || ''), String(path || '')])
    return { ok: true, mime: 'image/png', dataUrl: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==' }
  },
  // 2026-12-29：项目约法更新建议 —— 采纳落方寸约法台账（不写三份用户文档）；忽略标 dismissed
  planAnswerLawRead: (project) => {
    const pid = String(project || '').trim()
    rec('planAnswerLawRead', [pid])
    const all = (store.lawLedger && store.lawLedger[pid]) || []
    return { ok: true, exists: all.length > 0, adopted: JSON.parse(JSON.stringify(all)), path: 'E:/mock/task-data/项目约法/' + pid + '.json' }
  },
  planAnswerLawAdopt: (id, suggestionId) => {
    const rid = String(id || '')
    const sid = String(suggestionId || '')
    rec('planAnswerLawAdopt', [rid, sid])
    const ans = (store.planAnswers || []).find((x) => x.id === rid)
    if (!ans) return { ok: false, error: '没有这份规划答卷' }
    const s = (ans.lawSuggestions || []).find((x) => x.id === sid)
    if (!s) return { ok: false, error: '这份答卷里没有这条更新建议' }
    if (s.status === 'dismissed') return { ok: false, error: '这条建议你已经忽略了，不能再采纳' }
    const now = new Date().toISOString()
    s.status = 'adopted'
    s.time = now
    if (!store.lawLedger) store.lawLedger = {}
    const pid = String(ans.project || '')
    const arr = Array.isArray(store.lawLedger[pid]) ? store.lawLedger[pid].slice() : []
    const rowId = rid + ':' + sid
    if (!arr.some((x) => x.id === rowId)) {
      arr.push({ id: rowId, doc: s.doc, quote: s.quote, suggestion: s.suggestion, source: s.source, fromAnswer: rid, adoptedAt: now })
    }
    store.lawLedger[pid] = arr
    return { ok: true, row: arr[arr.length - 1] }
  },
  planAnswerLawDismiss: (id, suggestionId) => {
    const rid = String(id || '')
    const sid = String(suggestionId || '')
    rec('planAnswerLawDismiss', [rid, sid])
    const ans = (store.planAnswers || []).find((x) => x.id === rid)
    if (!ans) return { ok: false, error: '没有这份规划答卷' }
    const s = (ans.lawSuggestions || []).find((x) => x.id === sid)
    if (!s) return { ok: false, error: '这份答卷里没有这条更新建议' }
    if (s.status === 'adopted') return { ok: false, error: '这条建议已经采纳，不能再忽略' }
    s.status = 'dismissed'
    s.time = new Date().toISOString()
    return { ok: true }
  },
  // ── 项目问答（2026-12-23）：与主进程 qa-ipc.ts 同形状 ────────────────
  qaList: (project) => {
    rec('qaList', [project])
    const pid = String(project || '').trim()
    const records = (store.qa || []).filter((x) => !x.closed && (!pid || x.project === pid))
    const summary = { 在查: 0, 有答案: 0, 查不了: 0, 没查完: 0 }
    for (const x of records) if (summary[x.status] !== undefined) summary[x.status] += 1
    return { ok: true, records: JSON.parse(JSON.stringify(records)), summary }
  },
  qaRead: (id) => {
    rec('qaRead', [id])
    const row = (store.qa || []).find((x) => x.id === id)
    return row
      ? { ok: true, exists: true, record: JSON.parse(JSON.stringify(row)), path: 'E:/demo/qa/' + id + '.json' }
      : { ok: true, exists: false, path: 'E:/demo/qa/' + id + '.json' }
  },
  qaAsk: (project, question) => {
    const pid = String(project || '').trim()
    const q = String(question || '').trim()
    rec('qaAsk', [pid, q])
    if (!pid) return { ok: false, error: '缺项目 id' }
    if (!q) return { ok: false, error: '问题是空的 —— 写一句再提交' }
    const now = new Date().toISOString()
    const duplicate = (store.qa || []).find((x) => !x.closed && x.project === pid && x.question === q && x.status !== '有答案' && x.status !== '查不了')
    if (duplicate) return { ok: true, record: JSON.parse(JSON.stringify(duplicate)), duplicate: true }
    const row = {
      version: 1, id: 'qa-mock-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 6),
      project: pid, question: q, status: '在查', answer: '', evidence: [], error: '',
      isNew: false, closed: false, createdAt: now, updatedAt: now, dispatchedAt: now,
      answeredAt: '', seenAt: '', sessionId: '',
    }
    if (!Array.isArray(store.qa)) store.qa = []
    store.qa.unshift(row)
    return { ok: true, record: JSON.parse(JSON.stringify(row)), duplicate: false, dispatch: { ok: true } }
  },
  qaRequery: (id) => {
    rec('qaRequery', [id])
    const row = (store.qa || []).find((x) => x.id === id)
    if (!row) return { ok: false, error: '没有这条问答' }
    row.status = '在查'
    row.answer = ''
    row.evidence = []
    row.error = ''
    row.isNew = false
    row.closed = false
    row.answeredAt = ''
    row.seenAt = ''
    row.updatedAt = new Date().toISOString()
    return { ok: true, record: JSON.parse(JSON.stringify(row)), dispatch: { ok: true } }
  },
  qaSeen: (id) => {
    rec('qaSeen', [id])
    const row = (store.qa || []).find((x) => x.id === id)
    if (!row) return { ok: false, error: '没有这条问答' }
    if (row.isNew) {
      row.isNew = false
      row.seenAt = new Date().toISOString()
      row.updatedAt = row.seenAt
    }
    return { ok: true, record: JSON.parse(JSON.stringify(row)) }
  },
  qaClose: (id) => {
    rec('qaClose', [id])
    const row = (store.qa || []).find((x) => x.id === id)
    if (!row) return { ok: false, error: '没有这条问答' }
    row.closed = true
    row.updatedAt = new Date().toISOString()
    return { ok: true, record: JSON.parse(JSON.stringify(row)) }
  },
  resourceCalendarCreate: (project) => {
    const pid = String(project || '')
    rec('resourceCalendarCreate', [pid])
    store.planningOrganCalendarExists = true
    return { ok: true, path: 'E:/demo/task-data/资源日历/' + pid + '.md', relPath: 'task-data/资源日历/' + pid + '.md' }
  },
  acceptanceSetVerdict: (project, sliceId, verdict, evidence) => {
    const pid = String(project || '')
    rec('acceptanceSetVerdict', [pid, sliceId, verdict, evidence])
    // 2026-12-16（卡 6e59cfb7）：验收好 / 不好回写切片状态；夹具跟着改真身，
    // 否则 load() 回来还是老状态，界面断言就成了“只调了一次 IPC”。
    const sid = String(sliceId || '').toUpperCase()
    const sliceStatus = verdict === '好' ? '被验' : verdict === '不好' ? '未做' : '可验'
    if (pid === 'demo') {
      if (!store.planningSliceStatus) store.planningSliceStatus = { 'S-01': '被验' }
      store.planningSliceStatus[sid] = sliceStatus
      if (!store.planningAcceptance) {
        store.planningAcceptance = {
          'S-01': { sliceId: 'S-01', verdict: '好', evidence: '截图 docs/a.png', at: '2026-12-15 10:00' },
        }
      }
      store.planningAcceptance[sid] = { sliceId: sid, verdict, evidence: String(evidence || ''), at: '2026-12-16 17:30' }
    }
    return { ok: true, at: '2026-12-16 17:30', sliceStatus, statusSynced: pid === 'demo' }
  },
  // 2026-12-20（卡 212dd88b）：任务卡验收 —— 待验收卡 / 当前施工卡点好 / 不好 + 证据。
  acceptanceSetCardVerdict: (project, cardId, verdict, evidence) => {
    const pid = String(project || '')
    const cid = String(cardId || '')
    rec('acceptanceSetCardVerdict', [pid, cid, verdict, evidence])
    if (pid === 'demo') {
      if (!store.planningCardAcceptance) store.planningCardAcceptance = {}
      store.planningCardAcceptance[cid] = {
        sliceId: cid, verdict: String(verdict || ''), evidence: String(evidence || ''), at: '2026-12-20 10:00',
      }
    }
    return { ok: true, at: '2026-12-20 10:00', path: 'E:/demo/task-data/验收/demo.md', relPath: 'task-data/验收/demo.md' }
  },
  // 执行链（2026-12-15 · 卡 7703adbd）：批准后从“## 下一步”建当前施工卡。
  // 夹具真身：建一次记一次，`setPlanningCurrentTask` 可以预置/清空，界面断言靠它。
  planningCurrentTaskCreate: (project) => {
    const pid = String(project || '')
    rec('planningCurrentTaskCreate', [pid])
    if (pid !== 'demo') return { ok: false, error: '夹具只支持 demo' }
    if (store.planningCurrentTask && store.planningCurrentTask.exists) {
      return { ok: true, id: store.planningCurrentTask.id, title: store.planningCurrentTask.title, existed: true }
    }
    store.planningCurrentTask = {
      exists: true, id: 'task-demo-build-001', title: '施工：先把规划页面板补到可读',
      status: '待办', updated: '2026-12-15T01:00:00.000Z',
    }
    return { ok: true, id: store.planningCurrentTask.id, title: store.planningCurrentTask.title, existed: false }
  },
  planningOverview: (project) => {
    const pid = String(project || '')
    rec('planningOverview', [pid])
    const demoAnswers = store.planningDemoAnswers || { q1: { kind: 'pick', k: 'A' } }
    const demoAnswered = Object.keys(demoAnswers).length
    const demoDone = demoAnswered >= 2
    const demoApprovedAt = String((store.qnApproved && store.qnApproved['1211-demo']) || '')
    // 2026-12-16（卡 1c244cc2）：soft 状态与 roundQa 门槛跟真实数据层同口径；默认未复核、未并入。
    const softStore = store.planningSoft || {}
    const softReviewed = softStore.reviewed !== undefined ? !!softStore.reviewed : false
    const softMerged = softStore.merged !== undefined ? !!softStore.merged : false
    const softMergedMissing = softStore.mergedMissing !== undefined ? !!softStore.mergedMissing : false
    const softMergedDeck = String(softStore.mergedDeck || '')
    const demo2Req = pid === 'demo2' && !!store.planningDemo2Req
    const decks = pid === 'demo'
      ? [{ deck: '1211-demo', title: '演示卷', total: 2, answered: demoAnswered, approved: !!demoApprovedAt, voided: false, approvedAt: demoApprovedAt }]
      : []
    const roundQa = (() => {
      const packExists = pid === 'demo'
      const softExists = pid === 'demo'
      const open = decks.filter((d) => !d.approved && !d.voided && Number(d.total || 0) > 0)
      const base = {
        ready: false, step: 'pack', reason: '', mergedDeck: softExists ? softMergedDeck : '',
        approvedDeck: '', openDecks: open.map((d) => d.deck),
      }
      if (!packExists) {
        return { ...base, step: 'pack', reason: '还没有现状包：先让 DSH 出题（刷新现状包并写模型题），复核后再出卷、答完问卷并提交批准，才能生成规划文档' }
      }
      if (!softExists) {
        return { ...base, step: 'soft', reason: '还没有模型题：先让 DSH 出题并写模型题，复核后再出卷、答完问卷并提交批准，才能生成规划文档' }
      }
      if (!softReviewed) {
        return { ...base, step: 'review', reason: '模型题还没复核：先到规划页点“标记模型题已复核”，再让 DSH 出卷、答完问卷并提交批准，才能生成规划文档' }
      }
      if (!softMerged) {
        const lead = softMergedMissing ? '旧 soft.json 缺少 merged 标记，按未并入算：' : '模型题已复核但还没出卷：'
        return { ...base, step: 'issue', reason: lead + '先点“让 DSH 出卷”，答完问卷并提交批准后再生成规划文档' }
      }
      if (open.length) {
        const allAnswered = open.every((d) => Number(d.answered || 0) >= Number(d.total || 0))
        const list = open.map((d) => `${d.deck}（${d.answered}/${d.total}${allAnswered ? '，已答完但还没点提交' : ''}）`).join('、')
        return { ...base, step: allAnswered ? 'submit' : 'answer', reason: `还有 ${open.length} 卷问卷没提交批准：${list} —— 先答完并在问卷页点“提交并批准”，再生成规划文档` }
      }
      const approved = decks.filter((d) => d.approved && !d.voided && Number(d.total || 0) > 0)
      let hit = ''
      if (softMergedDeck) hit = approved.find((d) => d.deck === softMergedDeck)?.deck || ''
      else hit = approved[0]?.deck || ''
      if (!hit) {
        return { ...base, step: 'reissue', reason: '本轮还没有已提交批准的问卷：先让 DSH 出卷，在问卷页答完并点“提交并批准”，再生成规划文档' }
      }
      return { ...base, ready: true, step: 'ready', reason: '', approvedDeck: hit }
    })()
    return {
      ok: true,
      project: pid,
      pack: {
        exists: pid === 'demo',
        path: 'E:/demo/task-data/现状包/demo.md',
        relPath: 'task-data/现状包/demo.md',
        generatedAt: pid === 'demo' ? '2026-12-10 20:00' : '',
        bytes: pid === 'demo' ? 2048 : 0,
        excerpt: pid === 'demo' ? '演示现状包' : '',
      },
      plan: {
        exists: pid === 'demo',
        path: 'E:/demo/task-data/规划/demo.md',
        relPath: 'task-data/规划/demo.md',
        generatedAt: pid === 'demo' ? '2026-12-11 09:00' : '',
        approved: pid === 'demo' ? !!store.planningPlanApproved : false,
        approvedAt: pid === 'demo' && store.planningPlanApproved ? '2026-12-15 09:30' : '',
        rejected: pid === 'demo' ? !!store.planningPlanRejected : false,
        rejectedAt: pid === 'demo' && store.planningPlanRejected ? String(store.planningPlanRejectedAt || '2026-12-16 11:45') : '',
        rejectReason: pid === 'demo' && store.planningPlanRejected ? String(store.planningPlanRejectReason || '') : '',
        bytes: pid === 'demo' ? 1024 : 0,
        excerpt: pid === 'demo' ? '目标：演示规划；范围：演示项目' : '',
        productAcceptance: { present: true, machine: 1, human: 1, ok: true },
        nextSteps: pid === 'demo' ? ['先把规划页面板补到可读', '再把施工卡接上，让批准后立刻有活干'] : [],
        slices: pid === 'demo' ? [
          {
            id: 'S-01', title: '启动跑通', what: '打开方寸规划页，看得见交付物切片',
            requirement: 'Q-001 · 入口放哪个页签', requirementIds: ['Q-001'],
            status: (store.planningSliceStatus && store.planningSliceStatus['S-01']) || '被验',
            machine: ['启动后能看到规划页'], human: ['截图看规划页可读'], activities: ['写启动脚本'], problems: [],
          },
        ] : [],
        risks: pid === 'demo' ? [
          {
            id: 'R-01', kind: 'risk', title: '依赖缺失', basis: '现状包记录依赖未装',
            path: '依赖缺失 → 启动失败 → 挡住 S-01', first: '是', affects: ['S-01'], problems: [],
          },
        ] : [],
        validation: { ok: pid === 'demo', errors: [] },
        sections: pid === 'demo' ? [
          { key: '成品验收', title: '成品验收', chars: 200, text: '- 产物：可启动的演示构建\n- 机检：启动\n- 机检：核心闭环\n- 机检：存档读回\n- 人检：截图\n- 人检：录屏' },
          { key: '目标', title: '目标', chars: 80, text: '把规划页做成项目的主视图：能看见计划、任务、问卷、决定与资料，不再像问卷换了个位置。' },
          { key: '范围', title: '范围', chars: 80, text: '只改方寸渲染层与规划总览；不动派单链路、不动其他项目仓库。' },
          { key: '里程碑', title: '里程碑', chars: 80, text: 'M1 计划页可读；M2 任务表可用；M3 已批准卷动作可见。' },
        ] : [],
      },
      current: pid === 'demo' && store.planningCurrentTask && store.planningCurrentTask.exists
        ? {
          exists: true,
          id: store.planningCurrentTask.id,
          title: store.planningCurrentTask.title,
          status: store.planningCurrentTask.status,
          updated: store.planningCurrentTask.updated,
        }
        : { exists: false, id: '', title: '', status: '', updated: '' },
      // 2026-12-15（卡 72c9db7d）：需求入口 —— demo 有一份七节需求 + 2 条未决问题。
      requirements: {
        exists: pid === 'demo' || demo2Req,
        path: demo2Req ? 'E:/demo/task-data/需求/demo2.md' : 'E:/demo/task-data/需求/demo.md',
        relPath: demo2Req ? 'task-data/需求/demo2.md' : 'task-data/需求/demo.md',
        ready: pid === 'demo' || demo2Req,
        success: pid === 'demo' || demo2Req ? '用户看一眼，说“好”，不用再问' : '',
        missingSections: [],
        questions: pid === 'demo' ? 2 : 0,
        questionItems: pid === 'demo' ? [
          { id: 'Q-001', text: '入口放哪个页签', status: '待答' },
          { id: 'Q-002', text: '规划产物要不要改成交付物切片', status: '待答' },
        ] : [],
        duplicates: 0,
        issues: [],
        sectionBodies: pid === 'demo' ? {
          成功标准: '- 用户看一眼，说“好”，不用再问',
          最小成品: '- 一个能打开、能截图的项目页',
          机检: '- 打开页面无报错',
          人检: '- 截图给用户看',
          不做: '- 不做第二套状态机',
          未决问题: '- Q-001 · 入口放哪个页签 · 状态：待答',
          来源: '- 用户原话',
        } : {},
      },
      resourceCalendar: {
        exists: pid === 'demo',
        path: 'E:/demo/task-data/资源日历/demo.md',
        relPath: 'task-data/资源日历/demo.md',
        ready: pid === 'demo',
        members: pid === 'demo' ? [
          { name: '暮雨', role: '产品决策', availability: '每天 20:00-23:00', note: '验收' },
        ] : [],
        bookings: [],
        issues: [],
      },
      acceptance: {
        exists: pid === 'demo',
        path: 'E:/demo/task-data/验收/demo.md',
        relPath: 'task-data/验收/demo.md',
        entries: pid === 'demo' ? JSON.parse(JSON.stringify(store.planningAcceptance || {
          'S-01': { sliceId: 'S-01', verdict: '好', evidence: '截图 docs/a.png', at: '2026-12-15 10:00' },
        })) : {},
      },
      deviations: [],
      projectConfig: (() => {
        const ap = store.planningTemplateConfig
        if (pid === 'demo' && ap) {
          return {
            exists: true,
            path: 'E:/demo/task-data/项目配置/demo.md',
            relPath: 'task-data/项目配置/demo.md',
            templateId: ap.id, templateName: ap.name, summary: ap.summary,
            workRules: ap.workRules || [], skills: ap.skills || [],
          }
        }
        return { exists: false, path: '', relPath: '', templateId: '', templateName: '', summary: '', workRules: [], skills: [] }
      })(),
      soft: {
        exists: pid === 'demo',
        path: 'E:/demo/task-data/现状包/demo.soft.json',
        relPath: 'task-data/现状包/demo.soft.json',
        reviewed: pid === 'demo' ? softReviewed : false,
        reviewedAt: pid === 'demo' && softReviewed ? String(softStore.reviewedAt || '') : '',
        merged: pid === 'demo' ? softMerged : false,
        mergedMissing: pid === 'demo' ? softMergedMissing : false,
        mergedDeck: pid === 'demo' ? softMergedDeck : '',
        mergedAt: pid === 'demo' ? String(softStore.mergedAt || '') : '',
        count: pid === 'demo' ? 2 : 0,
        error: '',
      },
      roundQa,
      // 2026-12-17（卡 25c2efd4 / 5657e326）：判定器 + 7 天收敛账的夹具；demo 项目给一份有内容的
      judge: pid === 'demo' ? {
        generatedAt: '2026-12-17T04:00:00.000Z',
        total: 5,
        staleDays: 30,
        cutCount: 2,
        cut: [
          { id: 'task-demo-old', title: '没人碰的旧卡', priority: '中', reasons: ['40 天没人碰', '没有判据（cmd/num/str/file 一条都没有）'], ageDays: 40, criteriaCount: 0 },
          { id: 'task-demo-nocrit', title: '只在描述里的卡', priority: '低', reasons: ['没有判据（cmd/num/str/file 一条都没有）'], ageDays: 3, criteriaCount: 0 },
        ],
        cutByReason: { noTime: 0, stale: 1, noCriteria: 2, duplicate: 0 },
        candidateTotal: 3,
        candidates: [
          { id: 'task-demo-001', title: '演示任务', priority: '高', criteria: ['cmd: node scripts/test/e2e-demo.cjs → 0 失败', 'str: 卡片正文有 [切片:S-01]'], updated: '2026-11-15T00:00:00.000Z', ageDays: 32 },
          { id: 'task-demo-002', title: '补判据的卡', priority: '中', criteria: ['num: 同项目未结卡 ≤ 3'], updated: '2026-12-10T00:00:00.000Z', ageDays: 7 },
          { id: 'task-demo-003', title: '待验收的卡', priority: '中', criteria: ['file: docs/验收.md 存在'], updated: '2026-12-12T00:00:00.000Z', ageDays: 5 },
        ],
        oldest: [
          { id: 'task-demo-001', title: '演示任务', ageDays: 32 },
          { id: 'task-demo-002', title: '补判据的卡', ageDays: 7 },
        ],
      } : {
        generatedAt: '', total: 0, staleDays: 30, cutCount: 0, cut: [],
        cutByReason: { noTime: 0, stale: 0, noCriteria: 0, duplicate: 0 },
        candidateTotal: 0, candidates: [], oldest: [],
      },
      convergence: pid === 'demo' ? {
        windowDays: 7, since: '2026-12-10T04:00:00.000Z', open: 5, added: 4, closed: 1, net: -3,
        recurrence: 0, recurrenceIds: [],
        oldest: [
          { id: 'task-demo-001', title: '演示任务', ageDays: 32 },
          { id: 'task-demo-002', title: '补判据的卡', ageDays: 7 },
        ],
      } : {
        windowDays: 7, since: '', open: 0, added: 0, closed: 0, net: 0,
        recurrence: 0, recurrenceIds: [], oldest: [],
      },
      decisions: {
        total: pid === 'demo' ? 2 : 0,
        machine: pid === 'demo' ? 1 : 0,
        green: pid === 'demo' ? 1 : 0,
        red: 0,
        manual: pid === 'demo' ? 1 : 0,
        latestAt: pid === 'demo' ? '2026-12-11T00:00:00Z' : '',
        items: pid === 'demo' ? [
          { id: 'D-20261211-01', title: '演示决定一', project: pid, judges: [{ kind: 'cmd', body: 'true' }], source: '演示', whenChange: '演示', state: 'green' },
          { id: 'D-20261211-02', title: '演示决定二', project: pid, judges: [], source: '演示', whenChange: '演示', state: 'manual' },
        ] : [],
      },
      exclusions: {
        total: 3,
        items: pid === 'demo' ? [
          { date: '2026-12-10', category: '规划形态', what: '阶段卡', why: '用户判定没用，整份归档' },
          { date: '2026-12-10', category: '度量', what: '用未结卡数判断收敛', why: '用户原话：抓着未结数量判断本身就已经输了' },
          { date: '2026-12-10', category: '发版', what: '装最新版等于变好', why: '用户原话：最新的也很烂' },
        ] : [],
      },
      cards: (() => {
        const rows = (store.tasks || []).filter((t) => {
          const raw = t.project != null ? t.project : (t.fm || {}).project
          const arr = Array.isArray(raw) ? raw : [raw]
          return arr.some((x) => String(x || '').trim() === pid)
        }).map((t) => ({
          id: String(t.id || ''),
          title: String(t.title || (t.fm || {}).title || ''),
          status: String(t.status || (t.fm || {}).status || ''),
          priority: String(t.priority || (t.fm || {}).priority || ''),
          assignee: String(t.assignee || (t.fm || {}).assignee || ''),
          tags: t.id === 'task-demo-001'
            ? ['规划', 'UI']
            : (Array.isArray(t.tags) ? t.tags : (Array.isArray((t.fm || {}).tags) ? (t.fm || {}).tags : [])),
          updated: String(t.updated || (t.fm || {}).updated || ''),
        }))
        // 规划任务表要覆盖“标签列”：无论前面用例把 store.tasks 换成哪批，
        // 只要 demo 项目还有行，就保证至少一行带标签。
        if (pid === 'demo' && rows.length && !rows.some((r) => Array.isArray(r.tags) && r.tags.length)) {
          rows[0].tags = ['规划', 'UI']
        }
        const byStatus = {}
        for (const r of rows) byStatus[r.status || '未标注'] = (byStatus[r.status || '未标注'] || 0) + 1
        if (pid === 'demo' && !rows.some((r) => (r.sliceIds || []).length)) {
          rows.push({
            id: 'task-demo-slice-1', title: '施工：S-01 · 启动跑通', status: '进行中',
            priority: '高', assignee: '', tags: ['施工'], updated: '2026-12-15T01:00:00.000Z',
            sliceIds: ['S-01'],
          })
        }
        return { total: rows.length, byStatus, items: rows }
      })(),
      activity: pid === 'demo' ? {
        total: 4,
        items: [
          { kind: 'deck', id: '1211-demo', title: '演示卷', at: '2026-12-11T10:40:00.000Z', status: '已批准' },
          { kind: 'decision', id: 'D-20261211-01', title: '演示决定一', at: '2026-12-11', status: 'green' },
          { kind: 'log', id: 'log-demo-1', title: '进行中的日志', at: '2026-12-10T20:00:00.000Z', status: '进行中' },
          { kind: 'card', id: 'task-demo-001', title: '演示任务', at: '2026-09-01T00:00:00.000Z', status: '待办' },
        ],
      } : { total: 0, items: [] },
      assets: pid === 'demo' ? {
        total: 4,
        items: [
          { kind: 'repo', label: 'README.md', path: 'E:/demo/README.md', relPath: 'repo/README.md', exists: true, bytes: 2048, updated: '2026-12-01' },
          { kind: 'pack', label: '现状包', path: 'E:/demo/task-data/现状包/demo.md', relPath: 'task-data/现状包/demo.md', exists: true, bytes: 2048, updated: '2026-12-10' },
          { kind: 'plan', label: '规划产物', path: 'E:/demo/task-data/规划/demo.md', relPath: 'task-data/规划/demo.md', exists: true, bytes: 1024, updated: '2026-12-11' },
          { kind: 'memory', label: '项目记忆', path: 'E:/demo/memory/projects/demo.md', relPath: 'memory/projects/demo.md', exists: false, bytes: 0, updated: '' },
        ],
      } : { total: 0, items: [] },
      paths: { decisions: 'E:/demo/task-data/决定.md', exclusions: 'E:/demo/task-data/已排除.md' },
      questionnaires: {
        total: pid === 'demo' ? 1 : 0,
        pending: pid === 'demo' ? (demoDone ? 0 : 1) : 0,
        answered: pid === 'demo' ? (demoDone ? 1 : 0) : 0,
        decks,
      },
    }
  },
  // 2026-12-20（卡 212dd88b）：新规划页活器官读口夹具（判定器候选 / 资源日历 / 验收 /
  // 模板配置 / 待验收卡 / 绿色决定）。旧 planningOverview 仍在，但新页只调这个。
  planningOrgans: (project) => {
    const pid = String(project || '')
    rec('planningOrgans', [pid])
    const demo = pid === 'demo'
    const calExists = store.planningOrganCalendarExists !== undefined
      ? !!store.planningOrganCalendarExists
      : !!window.__FC_SHOT
    const tmpl = store.planningTemplateConfig
    const cardAcc = store.planningCardAcceptance || {}
    const awaiting = []
    if (demo) {
      awaiting.push({
        id: 'task-demo-await-1',
        title: '施工：把新规划页的器官接回来',
        status: '待验收',
        priority: '高',
        updated: '2026-12-19T12:00:00.000Z',
        result: '改了什么：验收 / 资源日历 / 判定器 / 模板库 / 决定执行 / IBIS 接回规划页\n验证：e2e-renderer-web 全绿；截图 docs/界面重做/roadmap/',
        acceptance: cardAcc['task-demo-await-1'] || null,
      })
      if (store.planningCurrentTask && store.planningCurrentTask.exists) {
        const cur = store.planningCurrentTask
        awaiting.push({
          id: cur.id, title: cur.title, status: cur.status, priority: '高', updated: cur.updated,
          result: '', acceptance: cardAcc[cur.id] || null,
        })
      }
    }
    return {
      ok: true,
      project: pid,
      judge: demo ? {
        candidateTotal: 2,
        candidates: [
          { id: 'task-demo-001', title: '演示任务', priority: '高', criteria: ['cmd: node scripts/test/e2e-demo.cjs → 0 失败', 'str: 卡片正文有 [切片:S-01]'], ageDays: 32 },
          { id: 'task-demo-002', title: '补判据的卡', priority: '中', criteria: ['num: 同项目未结卡 ≤ 3'], ageDays: 7 },
        ],
      } : { candidateTotal: 0, candidates: [] },
      convergence: demo ? { windowDays: 7, added: 4, closed: 1, recurrence: 0 } : { windowDays: 7, added: 0, closed: 0, recurrence: 0 },
      resourceCalendar: {
        exists: demo && calExists,
        path: 'E:/demo/task-data/资源日历/demo.md',
        relPath: 'task-data/资源日历/demo.md',
        ready: demo && calExists,
        members: demo && calExists ? [{ name: '暮雨', role: '产品决策', availability: '每天 20:00-23:00', note: '验收' }] : [],
        bookings: [],
        issues: [],
      },
      acceptance: {
        exists: demo,
        path: 'E:/demo/task-data/验收/demo.md',
        relPath: 'task-data/验收/demo.md',
        cardEntries: demo ? JSON.parse(JSON.stringify(cardAcc)) : {},
      },
      projectConfig: (demo && tmpl) ? {
        exists: true, path: 'E:/demo/task-data/项目配置/demo.md', relPath: 'task-data/项目配置/demo.md',
        templateId: tmpl.id, templateName: tmpl.name, summary: tmpl.summary || '',
        workRules: tmpl.workRules || [], skills: tmpl.skills || [],
      } : { exists: false, path: '', relPath: '', templateId: '', templateName: '', summary: '', workRules: [], skills: [] },
      awaitingCards: awaiting,
      current: demo && store.planningCurrentTask && store.planningCurrentTask.exists
        ? { exists: true, id: store.planningCurrentTask.id, title: store.planningCurrentTask.title, status: store.planningCurrentTask.status, updated: store.planningCurrentTask.updated }
        : { exists: false, id: '', title: '', status: '', updated: '' },
      spec: store.planningSpec || { exists: false, ok: false, source: 'none', version: 0, updated: '', path: '', relPath: '', entries: [], outOfScope: [], proposals: [] },
      contract: store.planningContract || { exists: false, path: '', repo: '', endState: '', acceptLine: '', notWant: '', choice: '' },
      policy: store.planningPolicy || { exists: false, path: '', relPath: '', mission: '', goal: '', scenario: '', boundary: '' },
      decisions: {
        total: demo ? 2 : (pid === 'demo2' ? 1 : 0),
        green: demo ? 1 : (pid === 'demo2' ? 1 : 0),
        items: demo ? [
          { id: 'D-20261220-01', title: '演示决定：先把规划器官接回', state: 'green', date: '2026-12-20', source: '演示' },
          { id: 'D-20261220-02', title: '演示决定：人工判定那条', state: 'manual', date: '2026-12-20', source: '演示' },
        ] : (pid === 'demo2' ? [
          { id: 'D-20261220-03', title: '演示决定：第二个项目执行', state: 'green', date: '2026-12-20', source: '演示' },
        ] : []),
      },
    }
  },
  // 项目硬规范（Spec；2026-12-23）：假后端桩 —— 默认没有规范，测试按需注入 store.planningSpec
  specRead: (project) => {
    rec('specRead', [project])
    const s = store.planningSpec || { exists: false, ok: false, source: 'none', version: 0, updated: '', path: '', relPath: '', entries: [], outOfScope: [], proposals: [] }
    return Promise.resolve({ ...s, text: store.planningSpecText || (s.exists ? '## 技术规范（Spec）\n' : '') })
  },
  specSave: (project, text) => { rec('specSave', [project, text]); return Promise.resolve({ ok: true, spec: { exists: true, ok: true, version: 1 } }) },
  specAcceptProposal: (project, id) => { rec('specAcceptProposal', [project, id]); return Promise.resolve({ ok: true }) },
  specRejectProposal: (project, id) => { rec('specRejectProposal', [project, id]); return Promise.resolve({ ok: true }) },
  // 决策卡（2026-10-12）：本地 CRUD 桩，假数据供视图用例断言
  // ⚠ 2026-10-14：三条各自带上“项目”（含一条刻意留空）—— 项目筛选与项目字段的断言靠它
  decisionList: () => {
    rec('decisionList')
    const rows = window.__FC_SHOT ? [
      { id: 'D-001', 内容: '演示项目先做主线，不铺第二摊', 日期: '2026-10-11', 状态: '有效', 项目: 'demo', 出处: '演示数据', 备注: '', 更新: '', 修正: '', 被修正: 'D-003', 修正部分: '', 被修正部分: '演示数据：只推翻第 2 条' },
      { id: 'D-002', 内容: '旧路线：先堆功能再收敛', 日期: '2026-09-14', 状态: '已撤销', 项目: 'demo', 出处: '演示数据', 备注: '被新路线取代', 更新: '' },
      { id: 'D-003', 内容: '演示规划整包一次交齐', 日期: '2026-10-12', 状态: '已合并', 项目: 'demo', 出处: '演示数据', 备注: '并入演示计划', 更新: '' },
    ] : [
      { id: 'D-001', 内容: '司天不发版，唯一目标=标注+导出真图', 日期: '2026-10-11', 状态: '有效', 项目: '司天', 出处: '10-11 09:42 四答定调②', 备注: '', 更新: '', 修正: '', 被修正: 'D-003', 修正部分: '', 被修正部分: '演示数据：只推翻第 2 条' },
      { id: 'D-002', 内容: '启动台死因 10-14 前裁决', 日期: '2026-09-14', 状态: '已撤销', 项目: '绒花墨坊', 出处: '台账 #4', 备注: '被 10-12 快照复盘取代', 更新: '' },
      { id: 'D-003', 内容: '方寸 AI 规划整包一次交齐', 日期: '2026-10-12', 状态: '已合并', 出处: '12:21 群指令', 备注: '并入 10-14 交付计划', 更新: '' },
    ]
    // 2026-12-10（卡 bc08cefc 驳回返工）：夹具里原来**一条待审批都没有**，
    // 于是「待我处理 → 决策待审批 N」整条路零覆盖（写了也没人跑）。测试用
    // `__fcTest.setDecPending(n)` 注入，默认 0 —— 既有断言的数字不受影响。
    for (let i = 0; i < Number(store.decPending || 0); i++) {
      rows.push({
        id: 'D-P0' + String(i + 1).padStart(2, '0'), 内容: '待审批的决策 ' + (i + 1),
        日期: '2026-12-10', 状态: '待审批', 项目: '', 出处: 'fixture', 备注: '', 更新: '',
      })
    }
    // 2026-12-27：决策页窗口化断言用 —— 只补在末尾，默认 0 不影响既有断言
    for (let i = 0; i < Number(store.decExtra || 0); i++) {
      rows.push({
        id: 'D-W' + String(i + 1).padStart(3, '0'), 内容: '窗口化夹具决策 ' + String(i + 1).padStart(3, '0'),
        日期: '2026-12-20', 状态: '有效', 项目: '', 出处: 'fixture', 备注: '', 更新: '',
      })
    }
    return { ok: true, items: rows }
  },
  decisionAdd: (input) => { rec('decisionAdd', [input]); return { ok: true, id: 'D-004' } },
  decisionSetStatus: (id, status, note) => { rec('decisionSetStatus', [id, status, note]); return { ok: true, message: `${id} → ${status}` } },
  // 决策待审批通知同步（2026-12-09 · 卡 bc08cefc）：真 IPC 会按真实待审批数推/消解。
  // 桩只记录调用 —— 断言要看的是"界面开/关提醒时有没有真的通知主进程"。
  decisionNotifyPending: () => { rec('decisionNotifyPending'); return { ok: true, created: false, resolved: 0, count: 0 } },
  // 2026-11-28：决策 → 施工单（开单弹窗用；真 IPC 同款 Promise）
  decisionOpenTask: (input) => {
    rec('decisionOpenTask', [input])
    return Promise.resolve({ ok: true, id: 'task-wo-1', title: String(input && input.title || '施工单'), message: '已开施工单' })
  },
  interrogateProject: (project) => {
    rec('interrogateProject', [project])
    return Promise.resolve({ ok: true, markdown: '# 根基拷问卷 · ' + project + '\n\n## 1. 终态假设\n\n**问**：测试题 D-001\n' })
  },
  // 2026-10-17：编辑 / 删除（与真 preload 同步；桩不记账 = 顺序断言恒红）
  decisionUpdate: (id, patch) => { rec('decisionUpdate', [id, patch]); return { ok: true, message: `已更新 ${id}` } },
  decisionDelete: (id) => { rec('decisionDelete', [id]); return { ok: true, message: `已删除 ${id}` } },
  // ⚠ 真 IPC 是 Promise（ipcRenderer.invoke）—— 假 preload 必须同款，否则界面 .then 直接炸（2026-10-14 实测）
  exportTasks: () => Promise.resolve(ok({ data: [], count: 0 })),
  exportTasksSave: () => { rec('exportTasksSave'); return Promise.resolve({ ok: true, path: 'E:/demo/tasks.json', count: 7 }) },
  // 导入：与主进程**同款防呆**（表外字段名 → 失败，并把那句点名的话回给界面）。
  // 假 preload 与真 preload/真实现必须同步 —— 否则界面断言测的是"假契约"（MEMORY 第五节）。
  importTasks: (data) => {
    rec('importTasks', [data])
    const known = ['id', 'title', 'project', 'status', 'priority', 'assignee', 'tags', 'created', 'updated',
      'blockers', 'body', '标题', '项目', '状态', '优先级', '指派', '标签', '创建', '更新', '阻塞', '正文', '内容']
    const list = Array.isArray(data) ? data : []
    for (let i = 0; i < list.length; i++) {
      const it = list[i]
      if (!it || typeof it !== 'object') continue
      const badKey = Object.keys(it).find((k) => !known.includes(k))
      if (badKey) {
        return Promise.resolve({ ok: false, error: `导入被拦下，一个文件都没写：第 ${i + 1} 条的字段名“${badKey}”不认识（可用：${known.slice(0, 6).join(' / ')}）` })
      }
    }
    return Promise.resolve(ok())
  },
  updateCheck: () => ok(),
  updateDownload: () => ok(),
  updateQuitAndInstall: () => ok(),
  onUpdateAvailable: () => () => {},
  onUpdateNotAvailable: () => () => {},
  onUpdateProgress: () => () => {},
  onUpdateDownloaded: () => () => {},
  onUpdateError: () => () => {},
})

// 测试侧只读入口（断言用）
contextBridge.exposeInMainWorld('__fcTest', {
  // 夹具"同一天"是哪一天（跟随今天，见文件头 FIX_DEADLINE）—— 断言要按它算期望值，
  // 禁止再写死 '09-30' 之类的字面量，否则每月 1 号假红。
  fixDeadline: FIX_DEADLINE,
  fixMmdd: FIX_MMDD,
  // 2026-10-12：“今天”那一格到底压了几条 —— 从**夹具真身**数出来，别在断言里写死。
  // 起因：待办也上日历之后，"今天"从 4 条变 5 条，写死 `+2 条` 的旧断言当场假红。
  // ⚠ 口径必须与 App.vue 造日历事件完全一致 —— 第一版漏了“完成的待办不上日历”
  //   （多选夹具里那条 done:true 的 `td-3` 被多算成一条 → 期望 +4、实际 +3，还是假红）。
  fixTodayCount: () => {
    const dl = (store.tasks || []).filter(t => (t.deadline || (t.fm && t.fm.deadline)) === FIX_DEADLINE).length
    // 待办的日历判据（App.vue）：① 未完成；② 有 due 且等于今天 ——“没 due”不算今天
    // （裸 { created: 1 } 这种夹具不带 due，若按"没 due 就今天"数会凭空多出几条）。
    const td = (store.todos || []).filter(t => !t.done && t.due === FIX_DEADLINE).length
    return dl + td
  },
  // 格子内最多铺几条 —— 由 e2e-runner 注入 App.vue 的同名常量（见 renderer-web-assert.js 顶部）。
  calCellCap: () => (typeof globalThis.__fcCalCellCap === 'number' ? globalThis.__fcCalCellCap : 2),
  calls: () => JSON.parse(JSON.stringify(store.calls)),
  callCount: (name) => store.calls.filter(c => c.name === name).length,
  /** 筹划夹具（2026-12-22）：清空 / 注入 / 读回；验空态、状态流与签收用 */
  setShapes: (list) => { store.shapes = Array.isArray(list) ? shapeCopy(list) : []; rec('setShapes'); return store.shapes.length },
  shapes: () => shapeCopy(store.shapes || []),
  /** 2026-12-26：客户端接入状态夹具（技能 / 通道）——传 null 恢复默认 */
  setAgents: (list) => {
    store.agentsOverride = Array.isArray(list) ? JSON.parse(JSON.stringify(list)) : null
    rec('setAgents')
    return Array.isArray(store.agentsOverride) ? store.agentsOverride.length : 0
  },
  setMcpTargets: (list) => {
    store.mcpTargetsOverride = Array.isArray(list) ? JSON.parse(JSON.stringify(list)) : null
    rec('setMcpTargets')
    return Array.isArray(store.mcpTargetsOverride) ? store.mcpTargetsOverride.length : 0
  },
  agents: () => JSON.parse(JSON.stringify(store.agentsOverride || [])),
  mcpTargets: () => JSON.parse(JSON.stringify(store.mcpTargetsOverride || [])),
  setShapeFailNext: (v) => { store.shapeFailNext = v !== false; return store.shapeFailNext },
  setUsageBucketsError: (msg) => { store.usageBucketsError = msg ? String(msg) : ''; return store.usageBucketsError },
  setBlockerFlags: (list) => { store.blockerFlags = Array.isArray(list) ? JSON.parse(JSON.stringify(list)) : []; return store.blockerFlags.length },
  setCardBlockers: (list) => { store.cardBlockers = Array.isArray(list) ? JSON.parse(JSON.stringify(list)) : []; return store.cardBlockers.length },
  /** 2026-12-29：项目约法页夹具（硬规范 / 立项契约 / 项目方针正文） */
  setLawFixtures: (o) => {
    const x = o && typeof o === 'object' ? o : {}
    if (x.spec !== undefined) store.planningSpec = x.spec
    if (x.specText !== undefined) store.planningSpecText = String(x.specText)
    if (x.contract !== undefined) store.contractTextFixture = x.contract
    if (x.policy && typeof x.policy === 'object') {
      store.lawPolicyText = Object.assign({}, store.lawPolicyText || {}, x.policy)
    }
    return true
  },
  /** 派单四项的假桩真身（调试"界面显示的是不是回读值"用） */
  dispatchSettings: () => ({ ...store.dispatchSettings }),
  // 作战计划夹具复位（2026-11-03）：裁决会改 PLAN_DOCS，后面的每日推进面断言要靠它
  // 恢复“P0 已冻结 / P1 待裁决”的原始形态，否则“另有 N 张待裁决”会被前面的点击吃掉。
  // 技能自动同步留痕（2026-11-05）：断言换形态用它 —— 默认"刚跑过、版本一致"，
  // 要验“升级后没同步”就 setSkillSync({ stale: true, staleReason: '...' })。
  /** 让 archGenerate 挂住 1.4 秒（验“生成中横幅 + 关闭确认”用） */
  holdArch: (v) => { store.archHold = v !== false; return store.archHold },
  /** 注入"上次生成结果"，验关窗后回来还能查到上次怎么了 */
  setArchLast: (r) => { store.archLast = r || null; return store.archLast },
  /** 推一条进度事件（真机由主进程 event.sender.send 推） */
  emitArchProgress: (p) => {
    rec('emitArchProgress', [p])
    const payload = Object.assign({ projectId: store.archProjectId || 'demo' }, p || {})
    if (typeof store.archProgressCb === 'function') store.archProgressCb(payload)
    return !!store.archProgressCb
  },
  setSkillSync: (patch) => {
    store.skillSync = Object.assign({}, store.skillSync, patch || {})
    rec('setSkillSync')
    return JSON.parse(JSON.stringify(store.skillSync))
  },
  /** 2026-11-21：给“近 14 天柱”补两根今天的柱（截图/目检用；默认关，旧断言不受影响） */
  setUsageRecent: (v) => { store.usageRecent = v !== false; return store.usageRecent },
  /** 2026-12-20：100 亿/月用例 —— 验大数用紧凑单位、不撑爆布局 */
  setUsageLarge: (v) => { store.usageLarge = v !== false; return store.usageLarge },
  /** 2026-12-19（成本页 B 档）：造“读不到”与“正在读”—— 验读失败不装成“没有调用” */
  setUsageMonthsError: (msg) => { store.usageMonthsError = msg ? String(msg) : ''; return store.usageMonthsError },
  setChannelsGetError: (msg) => { store.channelsGetError = msg ? String(msg) : ''; return store.channelsGetError },
  holdUsageMonths: (v) => {
    store.usageHold = v !== false
    if (!store.usageHold && typeof store.usageResolve === 'function') {
      const resolve = store.usageResolve
      store.usageResolve = null
      resolve()
    }
    return store.usageHold
  },
  releaseUsageMonths: (payload) => {
    const resolve = store.usageResolve
    store.usageResolve = null
    store.usageHold = false
    if (typeof resolve === 'function') { resolve(payload); return true }
    return false
  },
  /** 2026-12-10（卡 bc08cefc 驳回返工）：造 N 条「待审批」决策，验「待我处理 → 决策待审批」那条路 */
  setDecPending: (n) => { store.decPending = Math.max(0, Math.floor(Number(n) || 0)); return store.decPending },
  setDecExtra: (n) => { store.decExtra = Math.max(0, Math.floor(Number(n) || 0)); return store.decExtra },
  setLaunchpadApps: (list) => {
    store.launchpad = Array.isArray(list) ? JSON.parse(JSON.stringify(list)) : []
    rec('setLaunchpadApps')
    return store.launchpad.length
  },
  /** 执行链（2026-12-15 · 卡 7703adbd）：把规划产物改成已批准 / 预置或清空当前施工卡 */
  setPlanningPlanApproved: (v) => { store.planningPlanApproved = v !== false; return store.planningPlanApproved },
  /** 2026-12-16（卡 1c244cc2）：改 demo 的 soft 状态（reviewed/merged/mergedDeck）验本轮问答门槛 */
  setPlanningSoft: (patch) => {
    store.planningSoft = Object.assign({}, store.planningSoft || {}, patch || {})
    return JSON.parse(JSON.stringify(store.planningSoft))
  },
  /** 2026-12-19（卡 40e612b6）：控制台夹具形态 —— none / ask_user（默认已有会话）/ plan_round */
  setPlanningControlMode: (mode) => {
    store.planningControlMode = mode === undefined || mode === null ? '' : String(mode)
    store.planningControl = null
    return store.planningControlMode
  },
  /** 需求就绪但没有现状包/模型题的新项目夹具（demo2），验“下一步先让 DSH 出题” */
  setPlanningDemo2Requirements: (v) => { store.planningDemo2Req = v !== false; return store.planningDemo2Req },
  setPlanningPlanRejected: (v, reason) => {
    store.planningPlanRejected = v !== false
    store.planningPlanRejectReason = store.planningPlanRejected ? String(reason || '') : ''
    if (store.planningPlanRejected) store.planningPlanApproved = false
    return store.planningPlanRejected
  },
  setPlanningCurrentTask: (v) => {
    store.planningCurrentTask = v && v.exists
      ? {
        exists: true,
        id: String(v.id || 'task-demo-build-001'),
        title: String(v.title || '施工：演示'),
        status: String(v.status || '待办'),
        updated: String(v.updated || '2026-12-15T01:00:00.000Z'),
      }
      : null
    return store.planningCurrentTask
  },
  /** 造/清「队列里还躺着的派单」（2026-12-03）：传数组 = 覆盖，零参 = 清空 */
  setPendingDispatches: (list) => {
    store.pendingDispatches = Array.isArray(list) ? list.slice() : []
    return store.pendingDispatches.length
  },
  /** 造/清「派单回执」（2026-12-08 · 卡 1207-1）：传数组 = 覆盖，零参 = 清空 */
  setDispatchReceipts: (list) => {
    store.dispatchReceipts = Array.isArray(list) ? list.slice() : []
    return store.dispatchReceipts.length
  },
  /** 造/清“这条日志以前派过几次”（2026-12-14）：传对象 = 覆盖，零参 = 清空 */
  setDispatchPrior: (v) => {
    store.dispatchPrior = v || null
    return store.dispatchPrior
  },
  /** 2026-11-21：把“派单密钥还没生成”这个形态造出来，验主动修复按钮 */
  setDshSecretMissing: (v) => { store.dshSecretMissing = v !== false; return store.dshSecretMissing },
  /** 2026-12-25：DSH 未安装形态 */
  setDshAbsent: (v) => { store.dshAbsent = v !== false; return store.dshAbsent },
  resetPlanDocs: () => {
    const p0 = PLAN_DOCS[0].stages.find(s => s.id === 'P0')
    if (p0) { p0.status = '已冻结'; p0.verdict = '通过 · 2026-10-29'; p0.rejectReason = '' }
    const p1 = PLAN_DOCS[0].stages.find(s => s.id === 'P1')
    if (p1) { p1.status = '待裁决'; p1.verdict = ''; p1.rejectReason = '' }
  },
  todos: () => JSON.parse(JSON.stringify(store.todos)),
  // 想法（2026-10-22）：断言要能读到真身 —— 特别是"点“做”之后待办里是不是真多了一条"
  ideas: () => JSON.parse(JSON.stringify(store.ideas)),
  setIdeas: (items) => { store.ideas = (items || []).slice() },
  logs: () => JSON.parse(JSON.stringify(store.logs)),
  trash: () => JSON.parse(JSON.stringify(store.trash)),
  tasks: () => JSON.parse(JSON.stringify(store.tasks)),
  // ── 同步阶段流（2026-10-25 卡 004）─────────────────────────────────────
  /** 让下一次 backupGitPush 悬着不返回（于是能停在"进行中"那一帧做断言） */
  holdSync: () => { store.syncHold = true },
  /** 主进程"报一个阶段" —— 真通道是 git 跑到哪报到哪，这里手动喂 */
  /** 主进程"推送一条通知点击" —— 真通道由系统通知 click 触发，这里手动喂 */
  emitNotifyFocus: (type, sourceId) => {
    const subs = (store.notifySubs || []).slice()
    subs.forEach((cb) => { try { cb({ type, sourceId }) } catch { /* 组件已卸 */ } })
    return subs.length
  },
  emitSyncProgress: (phase) => {
    const at = Date.now()
    store.syncSubs.slice().forEach((cb) => { try { cb({ phase, at }) } catch { /* 组件已卸 */ } })
    return store.syncSubs.length
  },
  /** 结束那次 push（ok=true → ✓ 已同步；false → ⚠ 未同步） */
  releaseSync: (ok, message) => {
    store.syncHold = false
    const f = store.syncResolve
    store.syncResolve = null
    if (f) f(ok ? { ok: true, message: message || '已同步 12 个文件' } : { ok: false, message: message || '连不上远端' })
    return true
  },
  /** 把单价夹具改回初始那行（断言收尾用，别污染后面的用例） */
  restorePrices: () => { store.prices = [{ model: 'deepseek-chat', in: '2.00000000', out: '8.00000000' }] },
  /** 单价表真身（改完断言读它，不读界面） */
  prices: () => JSON.parse(JSON.stringify(store.prices)),
  // ── 读取情况（卡 20261025-006 第三件）────────────────────────────────
  /** 读卡夹具真身（动态算出来的那份，不是写死的常量） */
  neverRead: () => JSON.parse(JSON.stringify(computeNeverRead())),
  /**
   * 冻结一份读卡夹具。两种必须能造的形态：
   *  ① `windowEvents: 0` —— 计量还没开始。此时界面**不许**说“N 张没人碰过”
   *     （那会冤枉所有卡），必须换成"还没有任何 agent 读卡记录"；
   *  ② `rows: []` —— 有记录但全都有人读过，筛出来是空板。
   */
  setNeverRead: (patch) => {
    store.neverRead = Object.assign({ ok: true }, computeNeverRead(), patch || {})
    return JSON.parse(JSON.stringify(store.neverRead))
  },
  /** 恢复动态模式（收尾用，别污染后面的用例） */
  restoreNeverRead: () => { store.neverRead = null; return true },
  /** 账户口径降级夹具：切到"这个端点没有余额接口"（多数中转/MiMo 的真实情况） */
  setBalanceUnsupported: (v) => { store.balanceUnsupported = !!v },
  /** AI 架构图降级夹具（2026-11-02）：true = 没配模型 → 后端返回 source=scan */
  setArchScanOnly: (v) => { store.archScanOnly = !!v },
  setArchBad: (v) => { store.archBad = !!v },
  /** 还挂着几个阶段订阅 —— 收尾不干净时会越挂越多（每次同步 +1） */
  syncSubs: () => store.syncSubs.length,
  /** 项目列表（2026-10-25 优先级视图断言要用它算期望行数，不写死条数） */
  projects: () => JSON.parse(JSON.stringify(store.projects)),
  /** 梯度榜真身（拖完落盘后断言读它，而不是读界面） */
  projectTiers: () => JSON.parse(JSON.stringify(store.projectTiers)),
  imported: () => JSON.parse(JSON.stringify(store.imported)),
  services: () => JSON.parse(JSON.stringify(store.services)),
  /** 启动台应用行（端口=观测结果）—— 断言用它算期望值，不写死条数 */
  servicesApps: () => JSON.parse(JSON.stringify(store.servicesApps || [])),
  /** 脚本化导入行为：是否重名 / 选中的包路径（null = 用户取消） */
  setImport: (name, opts) => {
    if (name) store.importName = name
    if (opts && 'exists' in opts) store.importExists = !!opts.exists
    if (opts && 'pickPath' in opts) store.pickPath = opts.pickPath
  },
  /** 重新灌测试数据：前面的回收站测试会把两条都还原/彻底删掉，后面的预览测试要重来一遍 */
  setTrash: (items) => { store.trash = (items || []).slice() },
  setLogs: (items) => { store.logs = (items || []).slice() },
  /** 通知夹具（2026-11-21）：验“任务验收后面板真的把僵尸条目刷掉” */
  setNotifications: (items) => { store.notifications = (items || []).slice() },
  /** 手动触发一次主进程的 notifications:changed 广播 */
  emitNotificationsChanged: () => {
    const subs = (store.ncChangeSubs || []).slice()
    subs.forEach((cb) => { try { cb() } catch { /* 组件已卸 */ } })
    return subs.length
  },
  /** 自仓同步状态（W1-1C）：传 null 恢复默认“已是最新” */
  setSelfSync: (obj) => { store.selfSync = obj || null },
  /** 项目路线文档（W1-批次 2）：传 null 恢复默认夹具；传 ok:false 造“读不到”形态 */
  setProjectDocs: (obj) => { store.projectDocs = obj || null },
  setTodos: (items) => { store.todos = (items || []).slice() },
  setServices: (rows) => { store.services = (rows || []).slice() },
  // 通知中心点击跳转：注入通知夹具 + 任务夹具（2026-10-01 用户第 1 条）
  setNotifications: (items) => { store.notifications = (items || []).slice() },
  /** P0-4/P0-5：注入扫描器状态与被静音提醒（含被恢复的条数，供断言 toast 文案） */
  setNcExtras: (status, muted, mutedCount) => {
    if (status) store.ncStatus = status
    if (muted) store.ncMuted = muted.slice()
    if (mutedCount !== undefined) store.ncMutedCount = mutedCount
  },
  setTasks: (items) => { store.tasks = (items || []).slice() },
  /** 迁入确认弹窗（MigrateModal）截图 / 断言夹具：注入 browseDirectory 的目标目录；null 恢复默认 */
  setMigratePick: (p) => { store.migratePick = p || null },
  setInterrogationState: (id, state) => {
    if (!store.interrogationStates) store.interrogationStates = {}
    store.interrogationStates[String(id || '')] = state || null
  },
  /** 造“结构大改”判定结果：{ demo: { stale: true, reason: '…' } } */
  setStructureDrift: (m) => { store.structureDrift = m || {} },
  /** 造方针卡（含结构地图）：{ demo: { structureMap: '> 最后核实：2026-01-01…' } } */
  setPolicies: (m) => { store.policies = m || {} },
  // 使命草稿夹具（2026-11-14 · P1-2）：传 { draft:'', reason:'…' } 可验"抽不出来时如实说"
  setMissionDraft: (d) => { store.missionDraft = d || null },
  /**
   * 注入在途一屏的返回（含 rows / hidden / modeFallback）。
   * 2026-10-05 用：造“手动指定 + 一个都没勾 → 一屏全空”这个用户实测场景，
   * 验证空屏里有出口（“改回自动”）而不是死局。
   */
  setTripBoard: (obj) => { store.tripBoard = obj || null },
  /** 卡 012：注入“超期的已完成任务”条数（0 = 无 → 提示条不渲染） */
  setOverdue: (n, items) => {
    store.overdueCount = Number(n) || 0
    if (items) store.overdueItems = items.slice()
  },
  // 029：注入方针卡（含 structureMap + 最后核实日期）用
  setPolicies: (obj) => { store.policies = Object.assign({}, obj || {}) },
  // UI 偏好真身快照（多视图选择断言用：`prefs().fc_board_view === 'list'`）
  prefs: () => JSON.parse(JSON.stringify(store.prefs)),
  reset: () => { store.calls.length = 0 },
})
