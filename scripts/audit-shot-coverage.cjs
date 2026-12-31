#!/usr/bin/env node
/**
 * 截图覆盖审计（“丑不自知”的机制卡，用户 2026-12-30：“UI至少给我全收尾”）
 *
 * 为什么：视觉上的东西没人截图看过，就会“丑而不自知”。
 * 2026-12-07 查到 #toast 从 2026-10 存在到 12-07，CASES_ALL 里一条都没有 ——
 * 它一直压在顶栏上盖住“← 返回 / ↻ 撤销”，两个月没人发现。
 *
 * 本脚本只读、只盘点，不改任何文件。它把渲染层里的顶级可视块与
 * scripts/test/e2e-renderer-web.cjs 的 CASES_ALL 对照，输出：
 *   · 已覆盖的块数 / 未覆盖的块数；
 *   · 每条未覆盖块的**理由或补救项**（默认按块名给出补用例建议；
 *     不值得拍或不适合拍的，登记在下方 PAGE_NOTES / MODAL_NOTES / SPECIAL_NOTES 里）。
 *
 * 三类块：
 *   1. 页面：从 App.vue 的 `views` / `ALL_VIEWS` 表读出来；
 *   2. 浮层 / 弹窗：扫描所有 .vue 模板里的 overlay / *-modal 根；
 *   3. 特殊块（toast / 错误条 / 批量栏 / 撤销条 / 浮层 / 横幅 / 空态）。
 *
 * 用法：
 *   node scripts/audit-shot-coverage.cjs              # 输出清单 + 当闸（未覆盖且未登记 → 退出 1）
 *   node scripts/audit-shot-coverage.cjs --no-check   # 只输出，不设退出码
 *   node scripts/audit-shot-coverage.cjs --cases <path>  # 用另一份 e2e-renderer-web 源（反例测试用）
 */
const fs = require('fs')
const path = require('path')

const REPO = path.resolve(__dirname, '..')
const RENDERER = path.join(REPO, 'desktop', 'src', 'renderer')
const APP = path.join(RENDERER, 'App.vue')
const DEFAULT_CASES = path.join(REPO, 'scripts', 'test', 'e2e-renderer-web.cjs')

const argv = process.argv.slice(2)
const argValue = (name) => {
  const i = argv.indexOf(name)
  return i >= 0 && i + 1 < argv.length ? argv[i + 1] : ''
}
const casesFile = argValue('--cases') || DEFAULT_CASES
const checkMode = !argv.includes('--no-check')

function read(p) {
  try { return fs.readFileSync(p, 'utf8') } catch { return '' }
}
function stripComments(s) {
  return String(s || '')
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/^\s*\/\/.*$/gm, ' ')
}
function norm(s) {
  return String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '')
}

// ── CASES_ALL（截图用例表） ─────────────────────────────────────────────
const e2eRaw = read(casesFile)
const cases = (() => {
  const lines = e2eRaw.split(/\r?\n/)
  const start = lines.findIndex((l) => /^\s*const CASES_ALL = \[/.test(l))
  if (start < 0) return []
  let end = -1
  for (let i = start + 1; i < lines.length; i++) {
    if (/^\s*\]\s*$/.test(lines[i])) { end = i; break }
  }
  if (end < 0) return []
  const seg = stripComments(lines.slice(start + 1, end).join('\n'))
  // 用例元组支持第 5 列可选的虚拟时间预算（数字），别因为第 5 列就把整条用例漏算。
  const re = /\[\s*'([^']*)'\s*,\s*'([^']*)'\s*,\s*'([^']*)'(?:\s*,\s*'([^']*)')?(?:\s*,\s*(\d+))?\s*\]/g
  const out = []
  let m
  while ((m = re.exec(seg))) out.push({ page: m[1], view: m[2], name: m[3], extra: m[4] || '' })
  return out
})()
const caseByName = new Map(cases.map((c) => [c.name, c]))
const caseExtras = new Set(cases.map((c) => c.extra).filter(Boolean))
const caseTokens = cases.map((c) => norm(`${c.page} ${c.view} ${c.name} ${c.extra}`))
const e2eNoComments = stripComments(e2eRaw)

const coveredByCaseNames = (names) => (names || []).some((n) => caseByName.has(n) || caseExtras.has(n))

// ── 1. 页面块（来自 App.vue 的视图表） ──────────────────────────────────
/** 有些页面在 CASES_ALL 里第一列是“看板”，实际靠 extra 切去别的页；按 extra 名挂上别名。 */
const PAGE_ALIASES = {
  '阻塞': ['blockers'],
  '启动台': ['lp'],
  '接入': ['skills'],
  '插件': ['plugins'],
  '帮助手册': ['helptab'],
  '服务': ['svcpage'],
  '已取消': ['cancelled-view'],
}
const PAGE_NOTES = {
  '归档': '补救：补一条归档页截图用例（切到归档页签；含归档提示条 + 按状态快选条）',
  '服务': '补救：补一条接入页“服务”列表截图用例',
  '已取消': '补救：补一条看板子页“已取消”截图用例',
}

const appRaw = read(APP)
const navPages = (() => {
  const set = new Set()
  const re = /\{\s*id:\s*'([^']+)',\s*label:\s*'([^']+)'\s*\}/g
  let m
  while ((m = re.exec(appRaw))) set.add(m[2])
  return [...set]
})()
const pageBlocks = navPages.map((label) => {
  const alias = PAGE_ALIASES[label] || []
  const covered = cases.some((c) => c.page === label || alias.some((x) => c.extra === x || c.name === x))
  return { kind: '页面', key: 'page:' + label, label, covered, note: PAGE_NOTES[label] || '' }
})

// ── 2. 浮层 / 弹窗块（扫所有 .vue 模板） ───────────────────────────────
function walkVue(dir, out = []) {
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, ent.name)
    if (ent.isDirectory()) {
      if (ent.name === 'node_modules') continue
      walkVue(p, out)
    } else if (ent.name.endsWith('.vue')) out.push(p)
  }
  return out
}
const vueFiles = walkVue(RENDERER).filter((f) => {
  const rel = path.relative(RENDERER, f).replace(/\\/g, '/')
  return !rel.startsWith('components/ui/') && rel !== 'App.vue'
})

/** 已知未覆盖弹窗的处置：上一批盘点出来的清单，每条都带“补哪条用例”。 */
const MODAL_NOTES = {
  'components/AiDocModal.vue': '补救：补“AI 说明”弹窗用例（从架构图草稿收件箱打开）',
  'components/AppConfirmDialog.vue': '补救：补通用二次确认弹窗用例（如未保存关闭 / 删除确认）',
  'components/AppEditModal.vue': '补救：补启动台“编辑应用”弹窗用例（在启动台点编辑）',
  'components/CostConfirmModal.vue': '补救：补付费确认弹窗用例（点会开 DSH 会话的入口）',
  'components/LogGroupConfirmDialog.vue': '补救：补日志组确认弹窗用例',
  'components/LogProjectPicker.vue': '补救：补日志改项目归属选择器用例',
  'components/MigrateModal.vue': '补救：补切换数据目录迁移弹窗用例（改数据目录流程）',
  'components/RootInterrogationModal.vue': '补救：补“拷问项目”弹窗用例',
  'components/ShapeDraftLeaveDialog.vue': '补救：补筹划草稿离开确认弹窗用例',
  'components/TaskEditModal.vue': '补救：补任务编辑弹窗用例（打开一张任务卡 → 编辑）',
  'components/WorkOrderModal.vue': '补救：补施工单弹窗用例',
  'views/CompetitorView.vue': '补救：补竞品采集结果预览弹窗用例（项目页竞品子视图）',
}
/** 有些视图的截图用例不按文件名命名（例如在途一屏的用例叫 project-trip / tripview）。 */
const MODAL_CASES = {
  'views/TripBoardView.vue': ['project-trip'],
}
const GENERIC_TOKENS = new Set(['overlay', 'modal', 'task', 'dialog', 'view', 'mask', 'forced'])

const modalBlocks = []
for (const file of vueFiles) {
  const rel = path.relative(RENDERER, file).replace(/\\/g, '/')
  const raw = read(file)
  const t0 = raw.indexOf('<template>')
  const t1 = raw.lastIndexOf('</template>')
  if (t0 < 0 || t1 < 0) continue
  const tm = raw.slice(t0, t1)
  const ids = [...new Set(
    [...tm.matchAll(/id="([a-z0-9-]*(?:modal|overlay|toast)[a-z0-9-]*)"/g)].map((m) => m[1])
  )]
  const cls = [...new Set(
    [...tm.matchAll(/class="([^"]*)"/g)]
      .map((m) => m[1].trim().split(/\s+/)[0])
      .filter((c) => c && /(overlay|task-modal|trip-modal|cp-modal)/.test(c))
  )]
  if (!ids.length && !cls.length) continue
  const base = path.basename(file).replace(/\.vue$/, '')
  const tokens = [
    base,
    base.replace(/(Modal|Dialog|View)$/, ''),
    ...ids,
    ...ids.map((x) => x.replace(/(overlay|modal)$/, '')),
    ...cls,
  ].map(norm).filter((t) => t.length >= 4 && !GENERIC_TOKENS.has(t))
  const byToken = tokens.some((t) => caseTokens.some((ct) => ct.includes(t)))
  const bySelector = [...ids.map((x) => '#' + x), ...cls.map((x) => '.' + x)]
    .some((sel) => e2eNoComments.includes(sel))
  const covered = byToken || bySelector || coveredByCaseNames(MODAL_CASES[rel] || [])
  modalBlocks.push({
    kind: '弹窗/浮层',
    key: 'modal:' + rel,
    label: `${base}${ids.length ? '（' + ids.map((x) => '#' + x).join('、') + '）' : ''}`,
    covered,
    note: MODAL_NOTES[rel] || '',
  })
}

// ── 3. 特殊块（toast / 错误条 / 工具栏 / 浮层 / 空态） ───────────────────
const SPECIAL_NOTES = {
  errbar: '理由：只在渲染层运行错误时出现（window.onerror / unhandledrejection）；常规截图不伪造故障态',
  errpanel: '理由：同上（错误详情抽屉只在点“查看日志”后出现）',
  'undo-bar': '补救：补撤销条截图用例（执行一次可撤动作后出现）',
  fpop: '补救：补筛选 / 分组 / 排序浮层截图用例（点 .fbar-filter-btn 等）',
  'pvw-allhidden': '补救：补卡片墙全过滤提示用例（归档页只含完成卡时勾“只看未完成”）',
  'empty-state': '理由：EmptyState 基座空态随各页截图覆盖（如 board-cols 空列、memory 空列表），不单列用例',
}
const SPECIAL = [
  { key: 'toast', label: 'toast 提示条', sel: '#toast', cases: ['toast-dispatch'] },
  { key: 'errbar', label: '顶栏运行错误条', sel: '.errbar', cases: [] },
  { key: 'errpanel', label: '运行错误详情抽屉', sel: '.errpanel', cases: [] },
  { key: 'batch-bar', label: '批量操作栏', sel: '.batch-bar', cases: ['board-group-select'] },
  { key: 'undo-bar', label: '撤销条', sel: '#undo-bar', cases: ['undo-bar-shot'] },
  { key: 'todo-pop', label: '“待我处理”浮层', sel: '.todo-pop', cases: ['todo-entry'] },
  { key: 'fpop', label: '筛选 / 分组 / 排序浮层', sel: '.fpop', cases: ['board-filter-chips'] },
  { key: 'board-banners', label: '看板横幅（待验收欠条 / 超期归档）', sel: '.board-banners', cases: ['board-cols'] },
  { key: 'pvw-switch', label: '卡片墙“只看未完成”开关', sel: '.pvw-switch', cases: ['board-cards'] },
  { key: 'emptyhint', label: '看板空分区提示', sel: '.emptyhint', cases: ['board-cols'] },
  { key: 'pvw-allhidden', label: '卡片墙全被过滤提示', sel: '.pvw-allhidden', cases: ['card-wall-allhidden'] },
  { key: 'empty-state', label: 'EmptyState 基座空态（各页复用）', sel: '<EmptyState', cases: [] },
]
const allVueText = vueFiles.map((f) => read(f)).join('\n') + '\n' + appRaw
const specialBlocks = SPECIAL
  .filter((b) => allVueText.includes(b.sel.startsWith('<') ? b.sel : b.sel.replace(/^[.#]/, '')))
  .map((b) => ({
    kind: '特殊块',
    key: 'special:' + b.key,
    label: b.label,
    covered: coveredByCaseNames(b.cases),
    note: SPECIAL_NOTES[b.key] || '',
    expectedCases: b.cases,
  }))

const blocks = [...pageBlocks, ...modalBlocks, ...specialBlocks]
const covered = blocks.filter((b) => b.covered)
const uncovered = blocks.filter((b) => !b.covered)

// ── 输出 ────────────────────────────────────────────────────────────────
const out = []
const byKind = {}
for (const b of blocks) {
  const k = byKind[b.kind] || (byKind[b.kind] = { total: 0, covered: 0 })
  k.total++
  if (b.covered) k.covered++
}
out.push('== 截图覆盖审计（丑不自知）==')
out.push(`用例表：${path.relative(REPO, casesFile).replace(/\\/g, '/')} · CASES_ALL ${cases.length} 条`)
out.push('可视块统计：' + Object.entries(byKind).map(([k, v]) => `${k} ${v.covered}/${v.total} 已覆盖`).join(' · '))
out.push('')
out.push(`未覆盖块：${uncovered.length} 个（每个必须带理由或补救项）`)
let unregistered = 0
for (const b of uncovered) {
  const note = b.note || ''
  if (!note) {
    unregistered++
    out.push(`- [未登记] ${b.kind} · ${b.label} —— 补救：补一条截图用例，或把理由/补救登记进 scripts/audit-shot-coverage.cjs 的对应 NOTES 表`)
  } else {
    out.push(`- [${b.kind}] ${b.label} —— ${note}`)
  }
}
if (!uncovered.length) out.push('（没有未覆盖块）')
out.push('')
out.push(`已覆盖：${covered.length} / 共 ${blocks.length}；未覆盖：${uncovered.length}；未登记：${unregistered}`)
const ok = unregistered === 0
out.push(ok ? 'RESULT PASS' : 'RESULT FAIL（有未登记理由/补救的未覆盖块）')
console.log(out.join('\n'))
if (checkMode && !ok) process.exit(1)
