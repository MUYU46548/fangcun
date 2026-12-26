/**
 * 记忆层 MCP 工具 · 端到端（2026-11-17）
 *
 * 暮雨：「界面和 MCP 工具必做」。
 *
 * 判据不是"工具能列出来"，而是：
 *  ① 真能检索到已录的事故（真数据，不是夹具）；
 *  ② 空条件 vs 有结果**分得清**（「筛出来 0 条」≠「库是空的」）；
 *  ③ `memory_read` 只认 memory/ 下的路径（`../` 逃逸必须被拒）；
 *  ④ **不碰 task-data/** —— 跑完 task-data 逐字节不变、不多出文件。
 */
const path = require('path')
const fs = require('fs')
const { execFileSync } = require('child_process')

const REPO = path.resolve(__dirname, '..', '..')
const DIST = path.join(REPO, 'desktop', 'dist', 'main')
const DATA = REPO // 本机数据根就是仓库根

// ⚠ 必须在 require 任何产品模块**之前**做两件事，否则 core 预算读的是错的：
//
//   ① 把 `electron` 重定向到测试桩 —— 这套测试跑的是**真数据根**，
//      而 `prefs.ts` 里 `import { app } from 'electron'`；没有重定向时
//      `app` 是 undefined（真 electron 包在纯 Node 下拿不到 app），
//      `getPrefs()` 静默返回 `{}` → 预算退回代码默认 3000（本机用户设的是 4000）。
//      **这不是产品缺陷**：产品里 app 一定存在。是测试缺了桩。
//   ② 造一份带预算的 prefs，位置就是桩的 userData ——
//      `FC_TEST_USERDATA` 是在**桩被 require 那一刻**读进常量的，
//      所以顺序必须是「先设环境变量 → 再 require 桩 → 最后 require 产品模块」。
{
  const ud = path.join(require('os').tmpdir(), 'fc-e2e-membudget-' + process.pid)
  fs.mkdirSync(ud, { recursive: true })
  fs.writeFileSync(path.join(ud, 'prefs.json'), JSON.stringify({ memoryCoreBudget: 4000 }), 'utf-8')
  process.env.FC_TEST_USERDATA = ud

  const STUB = path.join(__dirname, 'electron-stub.cjs')
  const Module = require('module')
  const origResolve = Module._resolveFilename
  Module._resolveFilename = function (request, ...args) {
    if (request === 'electron') return STUB
    return origResolve.call(this, request, ...args)
  }
}

let pass = 0, fail = 0
const failures = []
function check(name, cond, detail = '') {
  if (cond) { pass++; console.log(`PASS  ${name}`) }
  else { fail++; failures.push(`${name}${detail ? ' :: ' + detail : ''}`); console.log(`FAIL  ${name}  → ${detail}`) }
}

console.log('== 记忆层 MCP 工具 · 端到端 ==')

const memPath = path.join(DIST, 'services', 'memory.js')
const toolsPath = path.join(DIST, 'mcp', 'tools.js')
check('★★ 编译产物在（先跑 tsc -p tsconfig.main.json）', fs.existsSync(memPath) && fs.existsSync(toolsPath), memPath)
if (!fs.existsSync(memPath) || !fs.existsSync(toolsPath)) {
  console.log(`\nRESULT ${pass} / ${fail}`); process.exit(1)
}

// 数据根锁定（纯 Node 下 setDataDir 会被 try/catch 吞，这里显式设一次）
try {
  const data = require(path.join(DIST, 'data', 'index.js'))
  if (typeof data.setDataDir === 'function') data.setDataDir(DATA)
} catch (e) {
  console.log('WARN setDataDir 不可用：' + (e && e.message))
}

const mem = require(memPath)

// ── task-data 快照（只读断言用）──────────────────────────────────────
function snapshot(dir) {
  const out = new Map()
  ;(function walk(d) {
    let names = []
    try { names = fs.readdirSync(d, { withFileTypes: true }) } catch { return }
    for (const n of names) {
      const p = path.join(d, n.name)
      if (n.isDirectory()) walk(p)
      else if (n.name.endsWith('.md')) out.set(p, fs.statSync(p).size + ':' + fs.statSync(p).mtimeMs)
    }
  })(dir)
  return out
}
const taskDir = path.join(DATA, 'task-data')
const before = snapshot(taskDir)

// ── ① 真数据检索 ─────────────────────────────────────────────────
const all = mem.searchMemory({})
check('★ 能扫到已录的记忆（真数据，不是夹具）', all.total > 0, `total=${all.total}`)

const incidents = mem.searchMemory({ type: '事故' })
check('★ 按类型「事故」能筛到', incidents.total > 0, `total=${incidents.total}`)

const byQ = mem.searchMemory({ q: 'kill' })
check('★★ 关键词能命中原义（停进程那条纪律）', byQ.total > 0, `total=${byQ.total}`)

const cross = mem.searchMemory({ scope: '跨项目' })
check('★★ scope=跨项目 能查到（字段写在 项目 里也要认）', cross.total > 0, `total=${cross.total}`)

const miss = mem.searchMemory({ q: '绝对不存在的关键词zzz' })
// ⚠ 2026-11-24 修：原断言的探针词是「绝对不存在的关键词zzz」，但它**不是真的不存在** ——
// 记忆层改「归一化加权和」后，一两个无关字命中也算分，这个探针会被 `量` / `测` 这类二字组蹭中。
// 改成把词表里一定不会出现的三个稀有 ASCII 串拼起来，才是真的"搜不到"。
const MISS_PROBE = 'zzq9x-jkw0v-mm42p'
const miss2 = mem.searchMemory({ q: MISS_PROBE })
check('★★ 搜不到时 total=0，且 overview 证明库里有货（分得清「筛出来没有」与「库是空的」）',
  miss2.total === 0 && mem.memoryOverview().total > 0, `miss=${miss2.total} overview=${mem.memoryOverview().total}`)

// ── v2 数据体检（2026-11-20 迁移后）────────────────────────────────
const health = mem.memoryCheck()
check('★★ 真数据体检：无 v1 / 无空证据 / 无重复 / core 不超预算',
  health.ok === true, JSON.stringify((health.issues || []).slice(0, 3)))
// ⚠ 2026-11-24 改：`pinned === 8` 是 v2 迁移当时的快照，写死就变成"每次加记忆都要改测试"。
// 现在断言的是**下限 + 真数据核对**，不是某个历史数字。
check('★ 迁移后 claim 至少 30 条、证据 14 篇、钉住 8 条（下限，不是快照）',
  health.counts.claims >= 30 && health.counts.evidence >= 14 && health.counts.pinned >= 8,
  JSON.stringify(health.counts))

// ── 固定核心 vs 归档（2026-11-19 抄 Letta core / Claude just-in-time）──
const core = mem.memoryCore()
// ⚠ 2026-11-24：这里原来写「≤800 字」和 `budget === 800` —— 把**默认值**当成了**契约**。
//   暮雨要求「预算应该用户可调，不要写死代码」（已落 prefs，区间 200–4000）。
//   写死 800 的后果：他调到 4000 之后，这条断言变成**常红**，而产品完全正确。
//   判据应该是「按用户设的预算守住」，不是「等于某个数字」。
check('★★ 固定核心存在、非空、按用户预算守住（这是唯一自动注入的记忆内容）',
  core.ok === true && core.missing === false && core.text.includes('D1')
    && core.chars <= core.budget
    && core.budget >= 200 && core.budget <= 4000,
  JSON.stringify({ ok: core.ok, missing: core.missing, chars: core.chars, budget: core.budget }))
// 2026-12-02（卡 89ff0e4e）：报出来的预算必须是**用户设的那个数**，不是默认值、不是界面假写。
// 本套的 prefs 夹具设的就是 4000（见文件顶部），所以这里钉等值 —— 读不到 prefs 会退回 3000，必红。
check('★★ 报出来的 core 预算 = 用户设的 4000（不是默认 3000，不是假写）',
  core.budget === 4000, String(core.budget))
check('★★ core.md 不被当成归档条目（不参与检索/计数）',
  !mem.searchMemory({}).rows.some((r) => /(^|\/)core\.md$/.test(String(r.file || '')))
    && mem.memoryOverview().total > 0,
  'overview=' + mem.memoryOverview().total)

// MCP 真调用：memory_core 必须返回固定核心，而不是归档列表
let mcpCore = {}
try {
  const tools = require(toolsPath)
  const res = tools.handleMCPToolCall('memory_core', {}, {})
  const body = res && res.content && res.content[0] && res.content[0].text
  mcpCore = JSON.parse(body || '{}')
} catch (e) {
  mcpCore = { ok: false, error: String((e && e.message) || e) }
}
check('★★ MCP memory_core 真返回固定核心（有 text/chars/budget，不塞归档）',
  mcpCore.ok === true && String(mcpCore.text || '').includes('D1')
    && Number(mcpCore.budget) >= 200 && Number(mcpCore.budget) <= 4000
    && Number(mcpCore.archived) >= 0,
  JSON.stringify({ ok: mcpCore.ok, chars: mcpCore.chars, budget: mcpCore.budget, archived: mcpCore.archived }))

// ── ② 撤销语义 ───────────────────────────────────────────────────
const withRevoked = mem.searchMemory({ includeRevoked: true })
check('★ includeRevoked 能放宽（默认排除已撤销）', withRevoked.total >= all.total,
  `all=${all.total} withRevoked=${withRevoked.total}`)

// ── ③ read 的路径硬闸 ────────────────────────────────────────────
const good = mem.readMemory(all.rows[0].file)
check('★ 能读回原条目', good.ok === true && String(good.text).length > 0, good.error || '')

check('★★ 拒绝 ``../`` 逃逸', mem.readMemory('memory/../task-data/decisions.md').ok === false)
check('★★ 拒绝 memory/ 之外的路径', mem.readMemory('task-data/decisions.md').ok === false)
check('★★ 拒绝绝对路径', mem.readMemory('C:/Windows/win.ini').ok === false)
check('★ 不存在的文件如实报错（不静默返回空）',
  mem.readMemory('memory/不存在.md').ok === false)

// ── ④ 不碰 task-data ─────────────────────────────────────────────
const after = snapshot(taskDir)
let diff = 0
for (const [k, v] of before) if (after.get(k) !== v) diff++
for (const k of after.keys()) if (!before.has(k)) diff++
check('★★ 跑完 task-data 逐字节不变、不多出文件（记忆不许污染台账）', diff === 0, `差异 ${diff}`)

// ── ⑤ 工具定义真的注册了 ─────────────────────────────────────────
const toolsSrc = fs.readFileSync(toolsPath, 'utf-8')
check('★ 工具表里有 memory_search', /name:\s*['"]memory_search['"]/.test(toolsSrc))
check('★ 工具表里有 memory_read', /name:\s*['"]memory_read['"]/.test(toolsSrc))
check('★★ 工具表里有 memory_write（agent 写入口）', /name:\s*['"]memory_write['"]/.test(toolsSrc))
check('★★ 工具表里有 memory_core（固定核心）', /name:\s*['"]memory_core['"]/.test(toolsSrc))
check('★★ 工具表里有 memory_briefing（按需检索，不自动注入）', /name:\s*['"]memory_briefing['"]/.test(toolsSrc))
check('★ dispatcher 里有五个对应分支',
  (toolsSrc.match(/case\s+['"]memory_(search|read|write|briefing|core)['"]/g) || []).length === 5)
// agent 写入口必须强制待审批：源码里不能出现 "memory_write" 分支直接落有效
check('★★ memory_write 的 dispatcher 带 pending:true（不许自批）',
  /case\s+['"]memory_write['"][\s\S]{0,1600}?pending:\s*true/.test(toolsSrc))

// ══ ⑥ 写入（2026-11-18 暮雨：“记忆页必须开放写，不然出问题用户想改都改不了”）══
//
// ⚠⚠ **一律用临时数据根**，绝不在真数据目录里建记忆 ——
//   本仓有过一次"造数据缺失反例时真数据被换成空壳"的事故（check-promises 那轮）。
//   这里把 setDataDir 指到 mkdtemp 出来的目录，跑完删掉。
console.log('\n=== ⑥ 写入：建 / 改 / 撤销（临时数据根）===')
{
  const os = require('os')
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'fc-mem-'))
  // `setDataDir` 会校验"目标目录里得有 registry.yaml 或 task-data"（防手滑指到空目录把数据根换掉）——
  // 临时根必须先把这两个中的一个摆好，否则它当场抛错（这条校验本身是对的，别去绕它）。
  fs.writeFileSync(path.join(tmpRoot, 'registry.yaml'), 'projects: []\n', 'utf-8')
  fs.mkdirSync(path.join(tmpRoot, 'task-data'), { recursive: true })
  const data = require(path.join(DIST, 'data', 'index.js'))
  const realRoot = DATA
  try {
    data.setDataDir(tmpRoot)
    fs.mkdirSync(path.join(tmpRoot, 'memory'), { recursive: true })

    check('★★ setDataDir 真生效（临时根里一开始一条记忆都没有）',
      mem.memoryOverview().total === 0, 'total=' + mem.memoryOverview().total)

    // ① 正常建一条
    const made = mem.createMemory({
      type: '教训', title: '临时根里的一条', body: '原文逐字\n第二行也要在',
      source: 'e2e-memory（临时根）', project: 'fangcun-base', impact: '高', why: 'e2e 夹具：漏记会重复踩坑',
    })
    check('★★ 能建一条记忆（返回 file 且真落盘）',
      made.ok === true && !!made.file && fs.existsSync(path.join(tmpRoot, made.file)),
      made.error || made.file)
    const ov1 = mem.memoryOverview()
    check('★ 建完 overview 里数得到（total=1）', ov1.total === 1, 'total=' + ov1.total)
    const hit = mem.searchMemory({ q: '临时根里的一条' })
    check('★ 建完能立刻搜到（索引确实重建了 / 或扫描是真身）', hit.total >= 1, 'total=' + hit.total)
    const text1 = fs.readFileSync(path.join(tmpRoot, made.file), 'utf-8')
    check('★★ 原文**逐字**落盘（不摘要、不裁行）',
      text1.includes('原文逐字') && text1.includes('第二行也要在'), text1.slice(0, 120))
    check('★ frontmatter 四件都写了（类型/来源/时间/状态）',
      /^类型: 教训$/m.test(text1) && /^来源: /m.test(text1) && /^时间: /m.test(text1) && /^状态: 有效$/m.test(text1))
    // 2026-11-19 实测抓到：createMemory 用 toISOString() 写 UTC，CLI 只截前 16 字符，
    // 本地 11:24 显示成 03:24。时间必须带本地偏移，和现有条目一致。
    check('★★ 时间写本地时区偏移（不是 UTC 的 Z）',
      /^时间: .*[+-]\d{2}:\d{2}$/m.test(text1), text1.split('\n').find((l) => l.startsWith('时间: ')) || '')
    check('★ 路径落在 memory/claims/ 下（不进 task-data）',
      /^memory\/claims\//.test(String(made.file)) && !String(made.file).includes('task-data'),
      String(made.file))

    // ② 必填项缺一个就得拒，而且要说清缺哪个
    for (const [k, label] of [['type', '类型'], ['title', '标题'], ['body', '原文'], ['source', '来源'], ['why', '为什么值得记']]) {
      const bad = { type: '教训', title: 't', body: 'b', source: 's', why: '不记会漏' }
      bad[k] = ''
      const r = mem.createMemory(bad)
      check(`★★ 缺「${label}」→ 拒绝并点名`, r.ok === false && String(r.error).indexOf(label) >= 0, r.error || 'ok')
    }
    const badType = mem.createMemory({ type: '随便写', title: 't', body: 'b', source: 's', why: '不记会漏' })
    check('★★ 类型不在取值域 → 拒绝（否则界面那排筛选徽章永远命不中它）',
      badType.ok === false && /类型/.test(badType.error), badType.error)
    check('★ 被拒的没留下垃圾文件（临时根里仍只有 1 条 md）',
      (fs.readdirSync(path.join(tmpRoot, path.dirname(made.file))).filter((f) => f.endsWith('.md')).length) === 1,
      String(fs.readdirSync(path.join(tmpRoot, path.dirname(made.file)))))

    // ③ 写入即只读（2026-11-25 · P16.3）：已批准的记忆不许原地改
    const upd = mem.updateMemory(made.file, {
      type: '事故', title: '改过的标题', body: '改过之后的原文', source: 'e2e-memory',
    })
    check('★★ 改已批准的记忆 → 拒绝（写入即只读）',
      upd.ok === false && upd.code === 'memory-immutable' && /不能原地改/.test(String(upd.error)),
      (upd.code || '') + ' ' + (upd.error || 'ok'))
    const textAfterReject = fs.readFileSync(path.join(tmpRoot, made.file), 'utf-8')
    check('★★ 被拒后原文一字不动（不是"改了一半"）',
      textAfterReject === text1, textAfterReject.slice(0, 80))

    // 改动 = 另存新版本（取代）→ 待审批；通过后旧版自动撤销
    const fork = mem.createMemory({
      type: '事故', claim: '改过的标题', evidence: '改过之后的原文', source: 'e2e-memory',
      supersedes: made.id, why: 'e2e 夹具：新版本要替代旧版',
    }, { pending: true })
    check('★★ 另存新版本（取代）→ 落待审批', fork.ok === true
      && /^状态: 待审批$/m.test(fs.readFileSync(path.join(tmpRoot, fork.file), 'utf-8')),
      fork.error || String(fork.file))
    const passFork = mem.setMemoryStatus(fork.file, '有效')
    check('★★ 通过新版本 → 旧版自动撤销 + 被取代（不删文件）', passFork.ok === true
      && /^状态: 已撤销$/m.test(fs.readFileSync(path.join(tmpRoot, made.file), 'utf-8'))
      && new RegExp('^被取代: ' + fork.id + '$', 'm').test(fs.readFileSync(path.join(tmpRoot, made.file), 'utf-8')),
      passFork.error || '')
    check('★★ 新版本变有效、正文是改后的',
      /^状态: 有效$/m.test(fs.readFileSync(path.join(tmpRoot, fork.file), 'utf-8'))
      && fs.readFileSync(path.join(tmpRoot, fork.file), 'utf-8').includes('改过之后的原文'))

    // 只改证据、claim 原句不变 —— 不能被"旧版自己"判成重复
    const sameFork = mem.createMemory({
      type: '教训', claim: '临时根里的一条', evidence: '只改证据，不动原句',
      source: 'e2e-memory', supersedes: made.id, why: 'e2e 夹具：只改证据也留痕',
    }, { pending: true })
    check('★★ 原句不变、只改证据也能另存新版本（不被旧版判重复）',
      sameFork.ok === true, sameFork.error || '')
    mem.setMemoryStatus(sameFork.file, '已撤销', '测试清理')

    // 待审批条目可以改（还没批准，改稿是正常的）
    const draft = mem.createMemory({ type: '教训', title: '待审批可改', body: '原稿', source: 'e2e-memory', why: 'e2e 夹具：待审批可改' }, { pending: true })
    const draftUpd = mem.updateMemory(draft.file, { type: '教训', title: '待审批改完', body: '改稿', source: 'e2e-memory' })
    check('★★ 待审批条目能原地改（批准前改稿不算违约）',
      draftUpd.ok === true && fs.readFileSync(path.join(tmpRoot, draft.file), 'utf-8').includes('改稿'),
      draftUpd.error || '')
    const draftEmpty = mem.updateMemory(draft.file, { type: '教训', title: 'x', body: '', source: 's' })
    check('★★ 改成空正文 → 拒绝（"改着改着变空条目"比不改更糟）',
      draftEmpty.ok === false && /原文/.test(String(draftEmpty.error)), draftEmpty.error)
    check('  且被拒之后原文还在（拒绝不能留下半截）',
      fs.readFileSync(path.join(tmpRoot, draft.file), 'utf-8').includes('改稿'))
    mem.setMemoryStatus(draft.file, '已撤销', '测试清理') // 别让它影响后面的计数

    // ④ 撤销 / 恢复：撤销≠删除（作用在**新版本**上；旧版已被取代）
    const TITLE_Q = '改过的标题'
    check('★ 前置：撤销前这个搜索词能命中（否则后面 total===0 是假绿）',
      mem.searchMemory({ q: TITLE_Q }).total === 1, 'hit=' + mem.searchMemory({ q: TITLE_Q }).total)
    const rev = mem.setMemoryStatus(fork.file, '已撤销')
    check('★★ 能撤销（改状态而不是删文件）',
      rev.ok === true && fs.existsSync(path.join(tmpRoot, fork.file)), rev.error || '')
    check('★★ 撤销后**文件还在**、正文一个字没动',
      fs.readFileSync(path.join(tmpRoot, fork.file), 'utf-8').includes('改过之后的原文'))
    check('★★ 撤销后默认检索排除它（口径生效）',
      mem.searchMemory({ q: TITLE_Q }).total === 0, 'hit=' + mem.searchMemory({ q: TITLE_Q }).total)
    check('★ 勾上"含已撤销"能找回它（撤销≠消失）',
      mem.searchMemory({ q: TITLE_Q, includeRevoked: true }).total === 1,
      'hit=' + mem.searchMemory({ q: TITLE_Q, includeRevoked: true }).total)
    // 2026-11-29：按需查已撤销时，行里必须能看出它「已撤销」，否则 AI 会当现行规矩用
    {
      const row = (mem.searchMemory({ q: TITLE_Q, includeRevoked: true }).rows || [])
        .find((r) => r.file === fork.file) || {}
      check('★★ 已撤销的检索行带 status（不是和有效条目长得一模一样）',
        row.status === '已撤销', 'status=' + String(row.status))
      check('★ 行里也带 approvalNote 字段（驳回理由；没有就是空串，不许缺字段）',
        'approvalNote' in row, Object.keys(row).join(','))
    }
    const back = mem.setMemoryStatus(fork.file, '有效')
    check('★ 能恢复成有效（所以界面上给的是"撤销/恢复"而不是"删除"）',
      back.ok === true && mem.searchMemory({ q: TITLE_Q }).total === 1,
      (back.error || '') + ' hit=' + mem.searchMemory({ q: TITLE_Q }).total)
    const badSt = mem.setMemoryStatus(fork.file, '删了吧')
    check('★★ 非法状态值 → 拒绝（不许凭空造第四种状态）',
      badSt.ok === false && /状态/.test(String(badSt.error)), badSt.error)

    // 记忆回收站（2026-11-29 · 暮雨：「眼不见但还能找回，不可检索」）
    // 用一条**本块自建**的临时条目做全周期，别动别的夹具（动别人会改后面的计数）。
    {
      const made2 = mem.createMemory({
        type: '教训', title: '回收站临时条目', body: '这条只用来验证回收站，测完会彻底删掉。', source: 'e2e-memory', why: 'e2e 夹具：验证回收站',
      })
      check('★ 回收站夹具建出来了', made2.ok === true, JSON.stringify(made2))
      if (made2.ok) {
        const before = mem.memoryOverview().total
        const rev = mem.setMemoryStatus(made2.file, '已撤销', '回收站测试')
        check('★ 夹具先标成已驳回', rev.ok === true, String(rev.error))
        const tr = mem.trashMemory(made2.file)
        check('★★ 已驳回的条目能移入回收站（文件不删，只换位置）', tr.ok === true, JSON.stringify(tr))
        check('★★ 移入后检索不到（连 includeRevoked 也搜不到）',
          mem.searchMemory({ q: '回收站临时条目', includeRevoked: true }).total === 0,
          'hit=' + mem.searchMemory({ q: '回收站临时条目', includeRevoked: true }).total)
        check('★★ 移入后概览少一条（数字跟着走，不是只藏界面）',
          mem.memoryOverview().total === before - 1,
          `${before} → ${mem.memoryOverview().total}`)
        check('★ 回收站列表里能找到它',
          mem.listMemoryTrash().items.some((x) => x.name === tr.name))
        const rs = mem.restoreMemoryFromTrash(tr.name)
        check('★★ 还原后能按 includeRevoked 搜回来（撤销≠删除）',
          rs.ok === true && mem.searchMemory({ q: '回收站临时条目', includeRevoked: true }).total === 1,
          (rs.error || ''))
        const eff = mem.setMemoryStatus(made2.file, '有效')
        const badTrash = mem.trashMemory(made2.file)
        check('★★ 有效条目不许移入回收站（只放已驳回）',
          eff.ok === true && badTrash.ok === false && /已撤销/.test(String(badTrash.error)),
          String(badTrash.error))
        mem.setMemoryStatus(made2.file, '已撤销', '回收站清理')
        const tr2 = mem.trashMemory(made2.file)
        const pg = mem.purgeMemoryFromTrash(tr2.name)
        check('★ 彻底删除真的删掉（回收站里不再有它）',
          pg.ok === true && !mem.listMemoryTrash().items.some((x) => x.name === tr2.name))
      }
    }

    // ⑤ 写入侧的路径硬闸
    check('★★ 改 memory/ 之外的路径 → 拒绝',
      mem.updateMemory('task-data/decisions.md', { type: '教训', title: 't', body: 'b', source: 's' }).ok === false)
    check('★★ 改 ``../`` 逃逸路径 → 拒绝',
      mem.updateMemory('memory/../task-data/x.md', { type: '教训', title: 't', body: 'b', source: 's' }).ok === false)
    check('★ 改一条不存在的 → 如实报错（不静默成功）',
      mem.updateMemory('memory/2026-11/mem-nope.md', { type: '教训', title: 't', body: 'b', source: 's' }).ok === false)

    // ⑥ 写入也不许污染 task-data
    const tb = snapshot(path.join(tmpRoot, 'task-data'))
    check('★★ 建/改/撤销全过程 task-data 里没多出任何文件', tb.size === 0, 'n=' + tb.size)

    // ⑦ 待审批（2026-11-19）：agent 提案 → 用户通过/驳回
    //
    // 判据不是"有个状态字段"，而是：**默认检索看不见、通过后才看见、驳回后仍可找回**。
    const pend = mem.createMemory({
      type: '纪律', title: '待审批的提案', body: '提案原文（未获批前不该算数）',
      source: 'e2e-memory（临时根）', project: 'fangcun-base', impact: '高', why: 'e2e 夹具：待审批提案',
    }, { pending: true })
    check('★★ agent 写入口能建「待审批」（返回文件且落盘）',
      pend.ok === true && !!pend.file && fs.existsSync(path.join(tmpRoot, pend.file)), pend.error || pend.file)
    const pendText = fs.readFileSync(path.join(tmpRoot, pend.file), 'utf-8')
    check('★★ 强制写成 状态: 待审批（不是有效）', /^状态: 待审批$/m.test(pendText), pendText.slice(0, 120))
    check('★★ 默认检索**看不见**待审批', mem.searchMemory({ q: '待审批的提案' }).total === 0,
      'hit=' + mem.searchMemory({ q: '待审批的提案' }).total)
    check('★ includePending=true 才看得见', mem.searchMemory({ q: '待审批的提案', includePending: true }).total === 1,
      'hit=' + mem.searchMemory({ q: '待审批的提案', includePending: true }).total)
    const ovPending = mem.memoryOverview()
    check('★★ overview 把待审批单独计数（effective 不把它算进去）',
      ovPending.pending === 1 && ovPending.effective === 1, JSON.stringify({
        pending: ovPending.pending, effective: ovPending.effective, total: ovPending.total,
      }))

    // 通过 → 有效
    const pass = mem.setMemoryStatus(pend.file, '有效')
    check('★★ 用户通过后变有效（默认检索可见）',
      pass.ok === true && mem.searchMemory({ q: '待审批的提案' }).total === 1,
      (pass.error || '') + ' hit=' + mem.searchMemory({ q: '待审批的提案' }).total)
    // 审批留痕（2026-11-29 · 记忆重制 C4）：通过与驳回都记时间/备注，不能只在驳回时留。
    const passText0 = fs.readFileSync(path.join(tmpRoot, pend.file), 'utf-8')
    check('★★ 通过也留「审批时间」（不是只有驳回才留痕）',
      /审批时间: \d{4}-\d{2}-\d{2}T/.test(passText0), passText0.match(/审批时间: .*/)?.[0] || '（没有）')
    const pass2 = mem.setMemoryStatus(pend.file, '有效', '用户确认')
    const passText = fs.readFileSync(path.join(tmpRoot, pend.file), 'utf-8')
    check('★★ 通过时的理由也写进「审批备注」',
      pass2.ok === true && passText.includes('审批备注: 用户确认'), passText.match(/审批备注: .*/)?.[0] || '（没有）')
    const passRow = mem.searchMemory({ q: '待审批的提案' }).rows[0] || {}
    check('★ 检索行直接带出审批时间（界面不用再打开文件）',
      typeof passRow.approvalTime === 'string' && passRow.approvalTime.includes('T'),
      JSON.stringify({ approvalTime: passRow.approvalTime }))

    // 驳回 → 已撤销；文件仍在，正文未动
    // ⚠ 探针用唯一 ASCII 标记：中文二字组会把「要被驳回的提案原文」切碎，
    //   碎片（驳回 / 原文）会蹭到临时根里别的条目 → 假命中（2026-11-24 当场抓到）。
    const REJECT_TAG = 'zzrejectq'
    const pend2 = mem.createMemory({
      type: '教训', title: '要被驳回的提案 ' + REJECT_TAG, body: '驳回也要留原文',
      source: 'e2e-memory（临时根）', project: 'fangcun-base', why: 'e2e 夹具：驳回也要留原文',
    }, { pending: true })
    const reject = mem.setMemoryStatus(pend2.file, '已撤销', '证据不足')
    check('★★ 驳回后变已撤销，文件还在、正文没动',
      reject.ok === true && fs.existsSync(path.join(tmpRoot, pend2.file))
        && fs.readFileSync(path.join(tmpRoot, pend2.file), 'utf-8').includes('驳回也要留原文'),
      reject.error || '')
    check('★★ 驳回理由写进「审批备注」，不是丢掉',
      fs.readFileSync(path.join(tmpRoot, pend2.file), 'utf-8').includes('审批备注: 证据不足'),
      fs.readFileSync(path.join(tmpRoot, pend2.file), 'utf-8').slice(0, 200))
    const upd2 = mem.updateMemory(pend2.file, {
      type: '教训', title: '驳回后改标题', body: '驳回后改正文', source: 'e2e-memory',
    })
    const upd2Text = fs.readFileSync(path.join(tmpRoot, pend2.file), 'utf-8')
    check('★★ 编辑驳回条目不会把审批留痕（备注 + 时间）重渲染掉',
      upd2.ok === true && upd2Text.includes('审批备注: 证据不足')
        && /审批时间: \d{4}-\d{2}-\d{2}T/.test(upd2Text),
      upd2.error || upd2Text.match(/审批[^\n]*/g)?.join(' | ') || '')
    const pendQ = '要被驳回的提案'
    // ⚠ 2026-11-24：这一段已经 setDataDir 到 tmpRoot，所以 searchMemory 查的就是临时根。
    // 原来失败是因为加权和上线后探针词会被别的条目蹭到 —— 用更长的精确短语做探针。
    check('★★ 驳回后默认检索与待审批视图都看不见（撤销≠待审）',
      mem.searchMemory({ q: REJECT_TAG }).total === 0
        && mem.searchMemory({ q: REJECT_TAG, includePending: true }).total === 0,
      'default=' + mem.searchMemory({ q: REJECT_TAG }).total)
    check('★ 含已撤销能找回它（撤销≠删除；改过标题也还在）',
      mem.searchMemory({ q: '驳回后改标题', includeRevoked: true }).total >= 1,
      'hit=' + mem.searchMemory({ q: '驳回后改标题', includeRevoked: true }).total)

    // ⑧ 开工简报：项目 + 跨项目、按影响排序、待审批/已撤销不进
    const pend3 = mem.createMemory({
      type: '教训', title: '简报里的待审批', body: '这条不该进简报',
      source: 'e2e-memory（临时根）', project: 'fangcun-base', impact: '严重', why: 'e2e 夹具：简报排除待审批',
    }, { pending: true })
    check('★ 简报用的待审批条目建成功', pend3.ok === true, pend3.error || '')
    const cross = mem.createMemory({
      type: '纪律', title: '跨项目简报条目', body: '跨项目原文',
      source: 'e2e-memory（临时根）', project: '跨项目', impact: '严重', why: 'e2e 夹具：跨项目简报条目',
    })
    check('★ 跨项目条目建成功', cross.ok === true, cross.error || '')
    const brief = mem.memoryBriefing('fangcun-base', 5)
    check('★★ 简报含本项目 + 跨项目', brief.items.some((x) => x.title === '跨项目简报条目')
      && brief.items.some((x) => x.title === '待审批的提案'), JSON.stringify(brief.items.map((x) => x.title)))
    check('★★ 待审批与已撤销都不进简报',
      !brief.items.some((x) => x.title === '简报里的待审批')
        && !brief.items.some((x) => x.title === '要被驳回的提案'),
      JSON.stringify(brief.items.map((x) => x.title)))
    check('★★ 本项目优先：fangcun-base 的条目排在跨项目「严重」之前',
      brief.items[0] && brief.items[0].project === 'fangcun-base'
        && brief.items.some((x) => x.title === '跨项目简报条目'),
      JSON.stringify(brief.items.map((x) => `${x.project}/${x.title}`)))
    const brief1 = mem.memoryBriefing('fangcun-base', 1)
    check('★ limit 生效，且 truncated 说出来（不假装看全）',
      brief1.returned === 1 && brief1.truncated === true, JSON.stringify(brief1))

    // ⑧b v2：claim 是索引句，证据保留原文；摘要不再从正文第一段猜
    const sumEntry = mem.createMemory({
      type: '事故', claim: '摘要测试：claim 是索引句',
      evidence: '## 定级\n\n**严重** —— 原文仍然逐字保留在证据里。',
      source: 'e2e-memory（临时根）', project: 'fangcun-base', why: 'e2e 夹具：摘要测试',
    })
    const sumRow = mem.searchMemory({ q: '摘要测试' }).rows[0]
    check('★★ v2：claim 就是检索句，证据保留 Markdown 原文',
      sumEntry.ok && sumRow && sumRow.claim === '摘要测试：claim 是索引句'
        && String(sumRow.evidence || '').includes('**严重**'),
      JSON.stringify(sumRow && { claim: sumRow.claim, evidence: sumRow.evidence }))

    // ⑧c memory_read 有上限，且截断要明说
    const longBody = '长文'.repeat(2000) // 4000 字符
    const longEntry = mem.createMemory({
      type: '教训', title: '长文读取上限', body: longBody,
      source: 'e2e-memory（临时根）', project: 'fangcun-base', why: 'e2e 夹具：长文读取上限',
    })
    const rd = mem.readMemory(longEntry.file, 1000)
    check('★★ memory_read 默认/指定上限生效，且 truncated 明说',
      longEntry.ok && rd.ok === true && rd.truncated === true
        && String(rd.text || '').length === 1000 && Number(rd.chars) > 1000,
      JSON.stringify({ ok: rd.ok, len: String(rd.text || '').length, chars: rd.chars, truncated: rd.truncated }))

    // ⑨ MCP 真调用：memory_write 只能落待审批
    let mcpWrite = null
    try {
      const tools = require(toolsPath)
      const res = tools.handleMCPToolCall('memory_write', {
        type: '事故', title: 'MCP 写入口提案', body: 'mcp 原文', source: 'e2e-memory（临时根）',
        why: 'e2e 夹具：验证 MCP 写入口只能落待审批',
      }, {})
      if (res && typeof res.then !== 'function') mcpWrite = res
    } catch (e) {
      mcpWrite = { content: [{ type: 'text', text: JSON.stringify({ ok: false, error: String((e && e.message) || e) }) }] }
    }
    let mcpParsed = {}
    try { mcpParsed = JSON.parse((mcpWrite && mcpWrite.content && mcpWrite.content[0] && mcpWrite.content[0].text) || '{}') } catch { /* 下面断言会红 */ }
    check('★★ MCP memory_write 真落待审批（不是只写在源码里）',
      mcpParsed.ok === true && mcpParsed.status === '待审批'
        && !!mcpParsed.file && fs.existsSync(path.join(tmpRoot, mcpParsed.file)),
      JSON.stringify(mcpParsed))
    check('★★ MCP 写进去的默认检索看不见（要用户在记忆页通过）',
      mem.searchMemory({ q: 'MCP 写入口提案' }).total === 0
        && mem.searchMemory({ q: 'MCP 写入口提案', includePending: true }).total === 1)

    // ⑩ 规模预算：30 条也只是一屏 claim，不是把记忆全塞进上下文
    for (let i = 0; i < 30; i++) {
      mem.createMemory({
        type: '教训', title: `规模测试 ${i}`, body: `规模测试正文 ${i}`,
        source: 'e2e-scale', project: 'fangcun-base', why: 'e2e 规模夹具：验证预算',
      })
    }
    const scale = mem.searchMemory({})
    check('★★ 默认检索最多 10 条（不是 50 条 / 全部）',
      scale.rows.length === 10 && scale.total >= 30,
      JSON.stringify({ returned: scale.rows.length, total: scale.total }))
    const scaleBrief = mem.memoryBriefing('fangcun-base', 5)
    check('★★ 开工简报最多 5 条（且 truncated 说出来）',
      scaleBrief.items.length === 5 && scaleBrief.truncated === true,
      JSON.stringify({ returned: scaleBrief.items.length, total: scaleBrief.total }))

    // ⑪ 注入预算可调（2026-12-02 · 卡 89ff0e4e）──────────────────────────
    // 判据不是"设置页有输入框"，而是**改 prefs 后主进程真的按新值剪**，且被剪的能列 id。
    {
      const prefFile = path.join(process.env.FC_TEST_USERDATA, 'prefs.json')
      const writePrefs = (patch) => {
        const cur = JSON.parse(fs.readFileSync(prefFile, 'utf-8'))
        fs.writeFileSync(prefFile, JSON.stringify({ ...cur, ...patch }), 'utf-8')
      }
      writePrefs({ memorySearchLimit: 3, memorySearchBudget: 20000 })
      const s3 = mem.searchMemory({})
      check('★★ 检索条数按用户预算剪（不是写死 10），且尾巴列 id',
        s3.rows.length === 3 && s3.dropped > 0
          && s3.droppedRows.length > 0
          && s3.droppedRows.every((x) => x.reason === 'limit' && !!x.id),
        JSON.stringify({ returned: s3.rows.length, dropped: s3.dropped, ids: s3.droppedRows.slice(0, 3).map((x) => x.id) }))

      writePrefs({ memorySearchLimit: 50, memorySearchBudget: 300 })
      const s4 = mem.searchMemory({})
      check('★★ 检索字数按用户预算剪，被剪尾巴标 budget（列 id）',
        s4.rows.length >= 1 && s4.dropped > 0 && s4.rows.length < s4.total
          && s4.droppedRows.some((x) => x.reason === 'budget' && !!x.id),
        JSON.stringify({ returned: s4.rows.length, total: s4.total, dropped: s4.dropped, reasons: [...new Set(s4.droppedRows.map((x) => x.reason))] }))

      writePrefs({ memoryBriefingLimit: 2, memoryBriefingBudget: 20000 })
      const b3 = mem.memoryBriefing('fangcun-base')
      check('★★ 简报条数按用户预算剪（不是写死 5），且回传本次 limit/budget',
        b3.returned <= 2 && b3.limit === 2 && b3.budget === 20000 && b3.dropped > 0,
        JSON.stringify({ returned: b3.returned, limit: b3.limit, budget: b3.budget, dropped: b3.dropped }))

      // MCP 真调用：剪了谁必须出现在输出里（不只一个 dropped 数）
      let mcpBrief = null
      try {
        const tools = require(toolsPath)
        const res = tools.handleMCPToolCall('memory_briefing', { project: 'fangcun-base' }, {})
        if (res && typeof res.then !== 'function') {
          mcpBrief = JSON.parse(res.content[0].text || '{}')
        }
      } catch { /* 下面断言会红 */ }
      check('★★ MCP memory_briefing 输出被剪 id（droppedItems + reason）',
        !!mcpBrief && mcpBrief.dropped > 0 && Array.isArray(mcpBrief.droppedItems)
          && mcpBrief.droppedItems.length > 0
          && mcpBrief.droppedItems.every((x) => !!x.id && (x.reason === 'limit' || x.reason === 'budget')),
        JSON.stringify(mcpBrief && { dropped: mcpBrief.dropped, items: (mcpBrief.droppedItems || []).slice(0, 2) }))

      // 预览（记忆页的「开工简报」）不许把使用强度刷上去 —— 否则 top-N 自我固化
      const usageFile = path.join(tmpRoot, 'memory', 'usage.jsonl')
      const sizeBefore = fs.existsSync(usageFile) ? fs.statSync(usageFile).size : 0
      const prev = mem.memoryBriefing('fangcun-base', undefined, { record: false })
      const sizeAfter = fs.existsSync(usageFile) ? fs.statSync(usageFile).size : 0
      check('★ 预览 record:false 不写使用计量（预览不该改变排序）',
        prev.returned >= 1 && sizeAfter === sizeBefore,
        JSON.stringify({ returned: prev.returned, before: sizeBefore, after: sizeAfter }))

      // 走 prefs 服务的写入口（与设置页 IPC 同一条路）：证明「界面写 → 主进程读」不是两条口径
      const prefsSvc = require(path.join(DIST, 'services', 'prefs.js'))
      prefsSvc.setPrefs({ memorySearchLimit: 7, memorySearchBudget: 4321, memoryBriefingLimit: 4, memoryBriefingBudget: 7777 })
      check('★★ 经 prefs 写入后，服务层现读生效（设置页 IPC 走同一条路）',
        mem.searchLimit() === 7 && mem.searchBudget() === 4321
          && mem.briefingLimit() === 4 && mem.briefingBudget() === 7777,
        JSON.stringify({ l: mem.searchLimit(), b: mem.searchBudget(), bl: mem.briefingLimit(), bb: mem.briefingBudget() }))

      // 恢复默认（后面的断言按默认口径跑）
      writePrefs({ memorySearchLimit: 10, memorySearchBudget: 3000, memoryBriefingLimit: 5, memoryBriefingBudget: 6000 })
    }

    // ⑫ core 使用计量：默认不记（插件每 60 秒刷状态行会调 memory_core，那不是注入）
    {
      const pinned = mem.createMemory({
        type: '事实', claim: 'core 计量夹具：钉住条目', evidence: 'core 计量证据',
        source: 'e2e-memory（临时根）', project: '跨项目', pinned: true, why: 'e2e 夹具：core 计量',
      })
      check('★ core 计量夹具：钉住条目建成功', pinned.ok === true, pinned.error || '')
      mem.generateCore()
      const usagePath = path.join(tmpRoot, 'memory', 'usage.jsonl')
      const size0 = fs.existsSync(usagePath) ? fs.statSync(usagePath).size : 0
      const coreNoRec = mem.memoryCore()
      const size1 = fs.existsSync(usagePath) ? fs.statSync(usagePath).size : 0
      check('★★ memory_core 默认不写 usage（状态探针 ≠ 注入，别再刷爆日志）',
        coreNoRec.ok === true && size1 === size0, `${size0} -> ${size1}`)
      const coreRec = mem.memoryCore({ record: true })
      const size2 = fs.existsSync(usagePath) ? fs.statSync(usagePath).size : 0
      check('★★ memory_core 显式 record:true 才记一次（能力保留，调用方要自己知道在注入）',
        coreRec.ok === true && size2 > size1, `${size1} -> ${size2}`)
    }

    // 2026-11-29 事故：旧版审批不写「审批时间」，读口不能给空串（会被误判成“没批过”）。
    const legacyTag = 'zzlegacyapproval'
    mem.createMemory({
      type: '教训', title: '旧版审批时间 ' + legacyTag, body: '旧版审批时间正文',
      source: 'e2e-memory（旧版审批）', project: 'fangcun-base', why: 'e2e 夹具：旧版审批时间',
    })
    const legacyRow = mem.searchMemory({ q: legacyTag }).rows[0] || {}
    check('★★ 有效但无审批时间的旧条目 → 读口给「历史版本未记录」（不是空串）',
      legacyRow.approvalTime === '历史版本未记录', JSON.stringify({ approvalTime: legacyRow.approvalTime }))
  } finally {
    data.setDataDir(realRoot)
    try { fs.rmSync(tmpRoot, { recursive: true, force: true }) } catch { /* 清不掉就算了，别让它盖住结论 */ }
  }
}

console.log('')
if (failures.length) { console.log('失败明细：'); failures.forEach((x) => console.log('  · ' + x)) }
console.log(`RESULT ${pass} / ${fail}`)
process.exit(fail ? 1 : 0)
