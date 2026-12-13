/**
 * S-03 项目管理模板库（2026-12-13）
 *
 * 照抄点：竞品图“从模板创建”五张卡 —— 产品需求全流程 / 市场调研与竞品分析 /
 * 团队知识库 / 项目交付 / Bug 跟踪与测试验收。第一版只写项目骨架，不做五个新页面。
 *
 * 判据：
 *   ① 五套模板都在，名字与竞品卡一致；
 *   ② 套用写出 `task-data/模板/<项目>/<模板>.md`，节标题与提示都在；
 *   ③ 已存在不覆盖（不静默改写用户文件）；
 *   ④ 非法项目 id / 不存在的模板被拒；
 *   ⑤ 只写 task-data/模板/，不碰项目仓库。
 *
 * 运行：node scripts/test/e2e-project-templates.cjs
 */
const path = require('path')
const fs = require('fs')
const Module = require('module')
const { mkTmpPath } = require('./_tmp.cjs')

const STUB = path.join(__dirname, 'electron-stub.cjs')
const origResolve = Module._resolveFilename
Module._resolveFilename = function (request, ...args) {
  if (request === 'electron') return STUB
  return origResolve.call(this, request, ...args)
}

const TEST_ROOT = mkTmpPath('fc-templates-')
process.env.FC_TEST_USERDATA = TEST_ROOT
fs.mkdirSync(path.join(TEST_ROOT, 'task-data'), { recursive: true })
fs.writeFileSync(path.join(TEST_ROOT, 'registry.yaml'), 'projects: []\n', 'utf-8')

const DIST = path.resolve(__dirname, '../../desktop/dist')
const { PROJECT_TEMPLATES, getProjectTemplate } = require(path.join(DIST, 'shared', 'projectTemplates.js'))
const data = require(path.join(DIST, 'main', 'data', 'index.js'))
data.setDataDir(TEST_ROOT)
const templates = require(path.join(DIST, 'main', 'data', 'projectTemplates.js'))
const { renderProjectTemplate } = templates

let pass = 0
let fail = 0
const failures = []
function check(name, cond, detail = '') {
  if (cond) { pass++; console.log(`PASS  ${name}`) }
  else { fail++; failures.push(`${name}${detail ? ' :: ' + detail : ''}`); console.log(`FAIL  ${name}  → ${detail}`) }
}

console.log('== S-03 项目管理模板库 e2e ==')
check('★★ 五套模板都在', PROJECT_TEMPLATES.length === 5, String(PROJECT_TEMPLATES.length))
check('★ 五套名字与竞品卡一致',
  PROJECT_TEMPLATES.map((t) => t.name).join('|') === '产品需求全流程|市场调研与竞品分析|团队知识库|项目交付|Bug 跟踪 / 测试验收',
  PROJECT_TEMPLATES.map((t) => t.name).join('|'))
check('★ 每套至少 5 个骨架节', PROJECT_TEMPLATES.every((t) => t.sections.length >= 5),
  PROJECT_TEMPLATES.map((t) => t.id + ':' + t.sections.length).join(','))
check('★ 取模板 by id', getProjectTemplate('prd')?.name === '产品需求全流程')

const rendered = renderProjectTemplate(getProjectTemplate('prd'), 'demo', '2026-12-13')
check('★ 纯渲染含标题/项目/生成日',
  rendered.includes('# 产品需求全流程 · demo') && rendered.includes('生成：2026-12-13'), rendered.slice(0, 80))
check('★ 纯渲染含每节标题与“待填”',
  getProjectTemplate('prd').sections.every((s) => rendered.includes('## ') && rendered.includes(s.title)) && rendered.includes('- 待填：'),
  rendered.slice(0, 240))

// ── 五套逐个写盘 ─────────────────────────────────────────────────────
for (const t of PROJECT_TEMPLATES) {
  const r = templates.applyProjectTemplate('demo', t.id)
  const rel = '模板/demo/' + t.id + '.md'
  const file = path.join(TEST_ROOT, 'task-data', rel)
  check(`★★ 套用 ${t.name} 写盘`, r.ok === true && r.relPath === rel && fs.existsSync(file), JSON.stringify(r))
  const text = fs.existsSync(file) ? fs.readFileSync(file, 'utf-8') : ''
  check(`★ ${t.name}：节标题都在`, t.sections.every((s) => text.includes(s.title)), text.slice(0, 160))
}

// 套用后的模板要进“项目资料”资产列表（不然写完了没人知道它在哪）。
const planning = require(path.join(DIST, 'main', 'data', 'planning.js'))
const ov = planning.getPlanningOverview('demo')
const tplAsset = (ov.assets?.items || []).find((a) => a.kind === 'template' && a.label.indexOf('产品需求全流程') >= 0)
check('★★ 套用后的模板进“项目资料”资产列表',
  !!tplAsset && tplAsset.exists === true && tplAsset.relPath === 'task-data/模板/demo/prd.md',
  JSON.stringify(tplAsset || null))

// ── 不覆盖 / 拒绝 ────────────────────────────────────────────────────
const prdFile = path.join(TEST_ROOT, 'task-data', '模板', 'demo', 'prd.md')
const before = fs.readFileSync(prdFile, 'utf-8')
const again = templates.applyProjectTemplate('demo', 'prd')
const after = fs.readFileSync(prdFile, 'utf-8')
check('★★ 已存在不覆盖，且明确报 exists',
  again.ok === false && again.exists === true && before === after, JSON.stringify(again))
check('★ 拒绝不存在的模板',
  templates.applyProjectTemplate('demo', 'no-such').ok === false)
check('★ 拒绝非法项目 id',
  templates.applyProjectTemplate('../etc', 'prd').ok === false)
check('★ 只写 task-data/模板/，不碰项目仓库',
  fs.existsSync(path.join(TEST_ROOT, 'task-data', '模板', 'demo')) && !fs.existsSync(path.join(TEST_ROOT, 'prd.md')),
  'task-data/模板/demo')

console.log('')
if (failures.length) { console.log('失败明细：'); failures.forEach((x) => console.log('  · ' + x)) }
console.log(`RESULT ${pass} / ${fail}`)
process.exit(fail === 0 ? 0 : 1)
