#!/usr/bin/env node
/**
 * 界面不印内部项目 id 的守卫（2026-12-09 · 卡 `界面不再直接印内部项目-idprojec-fda980fc`）
 *
 * 用户原话（2026-12-09 日志 log_20261209043205_od212u 第 4 条）：
 *   「方寸内依然有大量 project-3 等我看不懂的东西，我根本不知道那是什么项目。
 *     已经过去几百轮会话了，你好像从不把它当问题修复，以为它正常。」
 *
 * 两类检查，缺一类都不算：
 *   A. **行为**：`shared/projectLabel.ts` 的映射规则（tsc 编出来直接断言）——
 *      project-2→绒花墨坊、project-3→明鉴、数组取首项、未登记要标出来；
 *   B. **结构**：渲染层模板里不许再有「裸输出 project 字段」的插值
 *      （`{{ r.project }}` / `{{ it.project || '未归属' }}`）。
 *      这就是「规矩写在注释里 ≠ 写在闸门里」（I10）：下次谁再抄一行裸输出，这里必须红。
 *
 * 运行：node scripts/test/check-project-labels.cjs
 * 退出码：0 = 干净；1 = 有裸输出 / 规则被改坏。
 */
const fs = require('fs')
const path = require('path')
const { execFileSync } = require('child_process')
const { mkTmpPath } = require('./_tmp.cjs')

const ROOT = path.resolve(__dirname, '..', '..')
const R = (...p) => path.join(ROOT, ...p)
const DESKTOP = R('desktop')

let pass = 0
let fail = 0
const failures = []
function check(name, cond, detail = '') {
  if (cond) { pass++; console.log('PASS  ' + name); return }
  fail++; failures.push(name + (detail ? ' :: ' + detail : ''))
  console.log('FAIL  ' + name + (detail ? '  → ' + detail : ''))
}

function read(rel) {
  try { return fs.readFileSync(R(rel), 'utf-8') } catch { return '' }
}

// ── A. 行为：把纯函数编出来直接断言 ──────────────────────────────────────
function compileRule() {
  const out = mkTmpPath('fc-projlabel-')
  execFileSync(process.execPath, [
    path.join(DESKTOP, 'node_modules', 'typescript', 'bin', 'tsc'),
    path.join(DESKTOP, 'src', 'shared', 'projectLabel.ts'),
    '--outDir', out, '--module', 'commonjs', '--target', 'ES2020',
    '--strict', 'false', '--skipLibCheck',
  ], { cwd: DESKTOP, stdio: 'pipe' })
  const js = path.join(out, 'projectLabel.js')
  if (!fs.existsSync(js)) throw new Error('编译产物不存在: ' + js)
  return require(js)
}

const REGISTRY = [
  { id: 'fangcun-base', name: '方寸' },
  { id: 'project-2', name: '绒花墨坊' },
  { id: 'project-3', name: '明鉴' },
  { id: 'python-workspace', name: 'Python工作区' },
]

{
  const p = compileRule()
  const L = p.projectLabelFrom
  check('A1 project-2 → 绒花墨坊（用户看不懂的那个就是它）', L(REGISTRY, 'project-2') === '绒花墨坊', L(REGISTRY, 'project-2'))
  check('A2 project-3 → 明鉴', L(REGISTRY, 'project-3') === '明鉴', L(REGISTRY, 'project-3'))
  check('A3 fangcun-base → 方寸', L(REGISTRY, 'fangcun-base') === '方寸', L(REGISTRY, 'fangcun-base'))
  check('A4 数组取首项（老任务卡 项目: [sitian]）', L(REGISTRY, ['project-2', 'other']) === '绒花墨坊')
  check('A5 值本身是显示名 → 原样（决策文件里就有「绒花墨坊」）', L(REGISTRY, '绒花墨坊') === '绒花墨坊')
  check('A6 「跨项目」原样', L(REGISTRY, '跨项目') === '跨项目')
  check('A7 「全局」原样', L(REGISTRY, '全局') === '全局')
  check('A8 未登记 → 原值 + 标记（不假装它是名字）', L(REGISTRY, 'project-9') === 'project-9（未登记项目）', L(REGISTRY, 'project-9'))
  check('A9 登记表没到 → 原样（宁可暂时看到 id，也不误标未登记）', L([], 'project-9') === 'project-9')
  check('A10 空值 → 空串（模板 v-if 还在管显不显示）', L(REGISTRY, '') === '' && L(REGISTRY, null) === '')
  check('A11 name 与 id 相同 → 原样（档案薄项目不加噪音）', L([{ id: 'x', name: 'x' }], 'x') === 'x')
}

// ── B. 结构：渲染层不许裸输出 project 字段 ───────────────────────────────
/**
 * 判断一个 `{{ ... }}` 表达式是不是「裸输出」：
 * 整条就是 `x.project`（或 `x.project || '默认文案'`）—— 没有经过任何解析函数。
 * 经过解析的写法一律不算：`projectLabel(r.project)`、`projShort(t.project)`、
 * `(projects.find(...)?.name) || k.project`、`cardTip.projName`。
 */
function isBareProjectExpr(expr) {
  let s = String(expr || '').trim()
  if (!s) return false
  // 去掉尾部的 `|| '默认'` / `|| "默认"`（`|| '未归属'` 这种就是裸输出）
  s = s.replace(/\s*\|\|\s*'(?:[^'\\]|\\.)*'\s*$/, '').replace(/\s*\|\|\s*"(?:[^"\\]|\\.)*"\s*$/, '')
  return /^[A-Za-z_$][\w$]*(?:\.[\w$]+)*\.project$/.test(s)
}

// 自证：守卫自己要抓得准（否则"改了但没红"没人知道）
check('B0 自证：`r.project` 会被抓', isBareProjectExpr('r.project') === true)
check('B0 自证：`it.project || \'未归属\'` 会被抓', isBareProjectExpr("it.project || '未归属'") === true)
check('B0 自证：`projectLabel(r.project)` 不抓', isBareProjectExpr('projectLabel(r.project)') === false)
check('B0 自证：`projShort(t.project)` 不抓', isBareProjectExpr('projShort(t.project)') === false)
check('B0 自证：`(projects.find(...)?.name) || k.project` 不抓',
  isBareProjectExpr('(projects.find(p => p.id === k.project)?.name) || k.project') === false)
check('B0 自证：`cardTip.projName` 不抓', isBareProjectExpr('cardTip.projName') === false)

/** 把 HTML 注释换成等长空格（保留换行）——注释里的示例写法不该算回潮，但行号要对得上 */
function maskHtmlComments(s) {
  return String(s || '').replace(/<!--[\s\S]*?-->/g, (m) => m.replace(/[^\n]/g, ' '))
}

/** 抽 `{{ ... }}` 并在文本中的行号 */
function interpolations(text) {
  const out = []
  const re = /\{\{([\s\S]*?)\}\}/g
  let m
  while ((m = re.exec(text))) {
    const line = text.slice(0, m.index).split('\n').length
    out.push({ expr: m[1], line })
  }
  return out
}

{
  const hits = []
  let scanned = 0
  const walk = (dir) => {
    let entries = []
    try { entries = fs.readdirSync(dir, { withFileTypes: true }) } catch { return }
    for (const e of entries) {
      const p = path.join(dir, e.name)
      if (e.isDirectory()) {
        if (!['node_modules', 'dist', '.git'].includes(e.name)) walk(p)
        continue
      }
      if (!e.name.endsWith('.vue')) continue
      scanned++
      const text = maskHtmlComments(fs.readFileSync(p, 'utf-8'))
      for (const it of interpolations(text)) {
        if (isBareProjectExpr(it.expr)) hits.push(path.relative(ROOT, p).replace(/\\/g, '/') + ':' + it.line)
      }
    }
  }
  walk(R('desktop/src/renderer'))
  // 扫到 0 个文件不能算通过：那是"扫描坏了"，不是"干净"
  check('B1 真的扫到了渲染层（不是空扫描）', scanned >= 20, 'scanned=' + scanned)
  check('B2 渲染层没有裸输出 project 字段的插值', hits.length === 0, hits.slice(0, 8).join(' | ') + (hits.length > 8 ? ` …共 ${hits.length} 处` : ''))

  const mem = read('desktop/src/renderer/views/MemoryView.vue')
  check('B3 记忆页项目筛的选项用人名（不再 `名字（id）`）',
    /label:\s*p\.name\s*&&\s*p\.name\s*!==\s*p\.id\s*\?\s*p\.name\s*:\s*p\.id/.test(mem))

  const trash = read('desktop/src/renderer/views/TrashView.vue')
  check('B4 回收站项目筛的选项走 projectLabel',
    /in trashProjects[\s\S]{0,160}projectLabel\(p\)/.test(trash))

  const qn = read('desktop/src/renderer/components/QnDeckList.vue')
  check('B5 问卷项目筛的选项走 projectLabel（选项已迁到 QnDeckList）',
    /in deckProjects[\s\S]{0,200}projectLabel\(p\)/.test(qn))
}

console.log(`\n== 界面不印内部项目 id ==\n${pass} 通过 / ${fail} 失败`)
console.log(`RESULT ${pass} / ${fail}`)
if (fail) {
  failures.forEach((f) => console.log('  FAILED: ' + f))
  process.exit(1)
}
