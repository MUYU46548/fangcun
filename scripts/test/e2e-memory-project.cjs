/**
 * 记忆 · 项目字段归一 + 项目筛选 · 端到端（2026-11-29）
 *
 * 由来（暮雨原话）：「记忆的项目筛选有问题，我改记忆的时候发现不能从既有项目选填，
 * 改完发现方寸只有一条记忆。」
 *
 * 病根不是一个下拉框：记忆的「项目」此前是自由文本，写进去的是显示名「方寸」，
 * 而项目 id 是 `fangcun-base` —— 于是概览/筛选里多出一个只挂 1 条的幽灵项目，
 * 真正 id 下一条也没有；MCP 与导入也会照样写出这种值。
 *
 * 判据（不是"接口存在"）：
 *   ① 写入口把已登记显示名归一成 id（create / update / batch 三条路都走）；
 *   ② 按 id 或显示名筛，命中同一批；「跨项目」不被改名；
 *   ③ 未登记项目**原样保留**（只提示、不拒收）—— 夹具与未登记项目还得能写；
 *   ④ 「含跨项目」开关真的把跨项目条目带上，关掉就只回本项目；
 *   ⑤ 开工简报传显示名也能拿到本项目条目。
 *
 * 全程临时数据根 + 临时 registry，不碰真记忆。
 */
const path = require('path')
const fs = require('fs')
const os = require('os')

const REPO = path.resolve(__dirname, '..', '..')
const DIST = path.join(REPO, 'desktop', 'dist', 'main')
const TEMP = fs.mkdtempSync(path.join(os.tmpdir(), 'fc-mem-project-'))

let pass = 0, fail = 0
const failures = []
function check(name, cond, detail = '') {
  if (cond) { pass++; console.log(`PASS  ${name}`) }
  else { fail++; failures.push(`${name}${detail ? ' :: ' + detail : ''}`); console.log(`FAIL  ${name}  → ${detail}`) }
}

console.log('== 记忆 · 项目字段归一 / 项目筛选 · 端到端 ==')
const memPath = path.join(DIST, 'services', 'memory.js')
check('★★ 编译产物在（先跑 build）', fs.existsSync(memPath), memPath)
if (!fs.existsSync(memPath)) {
  console.log(`\nRESULT ${pass} / ${fail}`); process.exit(1)
}

// 临时数据根：task-data 标记 + 一份只有两个项目的 registry
fs.mkdirSync(path.join(TEMP, 'task-data'), { recursive: true })
fs.writeFileSync(path.join(TEMP, 'registry.yaml'), [
  'projects:',
  '  - id: fangcun-base',
  '    name: 方寸',
  '  - id: sitian',
  '    name: 司天',
  '',
].join('\n'), 'utf-8')

const data = require(path.join(DIST, 'data', 'index.js'))
if (typeof data.setDataDir === 'function') data.setDataDir(TEMP)
const mem = require(memPath)

// ── ① 项目目录来自 registry（id + 显示名）────────────────────────────
const catalog = mem.memoryProjectCatalog()
check('★★ 项目目录来自 registry：id + 显示名都在',
  Array.isArray(catalog) && catalog.length === 2
  && catalog.some((p) => p.id === 'fangcun-base' && p.name === '方寸')
  && catalog.some((p) => p.id === 'sitian' && p.name === '司天'),
  JSON.stringify(catalog))

// ── ② 写入口：显示名 → id；未登记原样保留；跨项目不改名 ─────────────
const base = { type: '教训', evidence: '原文逐字，归一不许碰正文。', source: 'e2e 项目归一', why: 'e2e 项目归一：漏记会写错项目' }
const byName = mem.createMemory({ ...base, claim: '按显示名写的：方寸的长任务默认不限时。', project: '方寸' })
check('★★ create 传显示名「方寸」→ 成功，且返回归一提示',
  byName.ok === true && /fangcun-base/.test(String(byName.projectNote || '')),
  JSON.stringify(byName))
const byNameText = fs.readFileSync(path.join(TEMP, byName.file), 'utf-8')
check('★★ 落盘是项目 id「fangcun-base」，不是显示名「方寸」',
  /项目:\s*fangcun-base/.test(byNameText) && !/项目:\s*方寸/.test(byNameText),
  byNameText.match(/项目:.*/)?.[0])

const cross = mem.createMemory({ ...base, claim: '跨项目纪律：任何项目都先锁范围再动手。', project: '跨项目' })
check('★★ 「跨项目」不被归一到某个项目 id，原样保留',
  cross.ok === true && /项目:\s*跨项目/.test(fs.readFileSync(path.join(TEMP, cross.file), 'utf-8'))
  && !cross.projectUnknown, JSON.stringify(cross))

const unknown = mem.createMemory({ ...base, claim: '未登记项目的记忆：夹具项目也要能写。', project: 'proj-a' })
check('★★ 未登记项目原样保留（只提示不拒收）',
  unknown.ok === true && unknown.projectUnknown === true
  && /项目:\s*proj-a/.test(fs.readFileSync(path.join(TEMP, unknown.file), 'utf-8')),
  JSON.stringify(unknown))

const pending = mem.createMemory({ ...base, claim: '待审批的一条：用来验 update 归一路径。', project: '方寸' }, { pending: true })
check('★ 待审批条目也按 id 落盘', pending.ok === true
  && /项目:\s*fangcun-base/.test(fs.readFileSync(path.join(TEMP, pending.file), 'utf-8')), JSON.stringify(pending))

// ── ③ 筛选：id 与显示名命中同一批；含/不含跨项目 ─────────────────────
const qId = mem.searchMemory({ project: 'fangcun-base' })
const qName = mem.searchMemory({ project: '方寸' })
check('★★ 按 id 与按显示名筛，命中同一批',
  qId.total === qName.total && qId.total === 1
  && qId.rows.every((r) => r.project === 'fangcun-base'),
  JSON.stringify({ id: qId.total, name: qName.total, projects: qId.rows.map((r) => r.project) }))
check('★★ 默认严格按项目筛：跨项目条目不会混进来',
  !qId.rows.some((r) => r.project === '跨项目'), JSON.stringify(qId.rows.map((r) => r.project)))
const qCross = mem.searchMemory({ project: 'fangcun-base', includeCrossProject: true })
check('★★ 勾「含跨项目」→ 跨项目条目一起回来（开工简报同口径）',
  qCross.total === qId.total + 1 && qCross.rows.some((r) => r.project === '跨项目'),
  JSON.stringify({ total: qCross.total, projects: qCross.rows.map((r) => r.project) }))
check('★ 概览里没有幽灵项目「方寸」',
  !mem.memoryOverview().byProject['方寸'] && mem.memoryOverview().byProject['fangcun-base'] >= 1,
  JSON.stringify(mem.memoryOverview().byProject))

// ── ④ 改 / 批量改也走同一归一 ───────────────────────────────────────
const upd = mem.updateMemory(pending.file, { ...base, claim: '待审批的一条：用来验 update 归一路径。', project: '方寸' })
check('★★ update 传显示名 → 落盘仍是 id（并给提示）',
  upd.ok === true && /项目:\s*fangcun-base/.test(fs.readFileSync(path.join(TEMP, pending.file), 'utf-8'))
  && /fangcun-base/.test(String(upd.projectNote || '')), JSON.stringify(upd))

const batch = mem.batchUpdateMemory([unknown.file], { project: '方寸' })
check('★★ 批量改项目也归一，且正文一个字没动',
  batch.ok === true && batch.updated === 1
  && /项目:\s*fangcun-base/.test(fs.readFileSync(path.join(TEMP, unknown.file), 'utf-8'))
  && /未登记项目的记忆：夹具项目也要能写。/.test(fs.readFileSync(path.join(TEMP, unknown.file), 'utf-8'))
  && /原文逐字，归一不许碰正文。/.test(fs.readFileSync(path.join(TEMP, unknown.file), 'utf-8')),
  JSON.stringify(batch))

const batchCross = mem.batchUpdateMemory([unknown.file], { project: '跨项目' })
check('★★ 批量改成「跨项目」不会被改名',
  batchCross.ok === true && /项目:\s*跨项目/.test(fs.readFileSync(path.join(TEMP, unknown.file), 'utf-8')),
  JSON.stringify(batchCross))

// ── ⑤ 开工简报：传显示名也能拿到本项目条目 ──────────────────────────
const brief = mem.memoryBriefing('方寸', 20)
check('★★ 简报传显示名「方寸」→ 能拿到 fangcun-base 的条目（+ 跨项目）',
  brief.project === 'fangcun-base'
  && brief.items.some((x) => x.project === 'fangcun-base')
  && brief.items.some((x) => x.project === '跨项目'),
  JSON.stringify({ project: brief.project, items: brief.items.map((x) => x.project) }))

// ── ⑥ 不删文件、不丢条 ─────────────────────────────────────────────
const files = fs.readdirSync(path.join(TEMP, 'memory', 'claims')).filter((n) => n.endsWith('.md'))
check('★ 全程只归一字段，文件数不变（4 条）', files.length === 4, files.join(','))

console.log('')
if (failures.length) { console.log('失败明细：'); failures.forEach((x) => console.log('  · ' + x)) }
console.log(`RESULT ${pass} / ${fail}`)
process.exit(fail ? 1 : 0)
