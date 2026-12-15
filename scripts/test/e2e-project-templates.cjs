/**
 * 项目模板 = 项目级配置（2026-12-15 · 卡 299b3560）
 *
 * 判据：
 *   ① 五套名称与说明逐字对参考图；旧的自拟 sections 已删；
 *   ② 每套模板至少 1 条工作规则 + 1 个技能；连接器 / 专家归 DSH（不出空壳）；
 *   ③ 套用写 `task-data/项目配置/<项目>.md`，不改项目仓库；已存在不覆盖；
 *   ④ 市场调研模板 → 预置 competitors（已有不覆盖）+ 生成采集任务单；
 *   ⑤ 派单任务书真的带出模板的工作规则（不是只写进文件没人读）；
 *   ⑥ 项目资料资产显示项目配置；未登记项目 / 不存在模板被拒。
 *
 * 运行：node scripts/test/e2e-project-templates.cjs（先 cd desktop && npm run build）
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
const ids = ['p-prd', 'p-research', 'p-knowledge', 'p-delivery', 'p-bug', 'p-existing']
const regLines = ['members: []', 'projects:', '  - id: p-existing', '    name: 已有竞品项目', '    tasks: ""', '    repo: ""', '    tools: []', '    sources: []', '    competitors:', '      - name: Linear', '        url: https://linear.app', '        focus: 列表密度']
for (const id of ids.filter((x) => x !== 'p-existing')) {
  regLines.push(`  - id: ${id}`, `    name: ${id}`, '    tasks: ""', '    repo: ""', '    tools: []', '    sources: []')
}
fs.writeFileSync(path.join(TEST_ROOT, 'registry.yaml'), regLines.join('\n') + '\n', 'utf-8')

const DIST = path.resolve(__dirname, '../../desktop/dist')
const shared = require(path.join(DIST, 'shared', 'projectTemplates.js'))
const { PROJECT_TEMPLATES, getProjectTemplate, PROJECT_TEMPLATE_DSH_NOTE } = shared
const data = require(path.join(DIST, 'main', 'data', 'index.js'))
data.setDataDir(TEST_ROOT)
const templates = require(path.join(DIST, 'main', 'data', 'projectTemplates.js'))
const planning = require(path.join(DIST, 'main', 'data', 'planning.js'))

let pass = 0
let fail = 0
const failures = []
function check(name, cond, detail = '') {
  if (cond) { pass++; console.log(`PASS  ${name}`) }
  else { fail++; failures.push(`${name}${detail ? ' :: ' + detail : ''}`); console.log(`FAIL  ${name}  → ${detail}`) }
}

console.log('== 项目模板 = 项目级配置 e2e ==')
check('★★ 五套模板都在', PROJECT_TEMPLATES.length === 5, String(PROJECT_TEMPLATES.length))
check('★ 五套名称逐字对参考图（Bug 跟踪/测试验收 无空格）',
  PROJECT_TEMPLATES.map((t) => t.name).join('|') === '产品需求全流程|市场调研与竞品分析|团队知识库|项目交付|Bug 跟踪/测试验收',
  PROJECT_TEMPLATES.map((t) => t.name).join('|'))
check('★ 五套说明逐字对参考图',
  PROJECT_TEMPLATES.map((t) => t.summary).join('|')
    === '从需求规划、PRD 到研发测试验收|深度调研、竞品拆解、报告评审|持续沉淀 SOP、经验和 FAQ|管理客户需求、计划、风险和周报|持续跟踪 Bug，统一测试用例和验收结论',
  PROJECT_TEMPLATES.map((t) => t.summary).join('|'))
check('★★ 旧的自拟 sections 已删（模板 = 配置，不是静态文档）',
  PROJECT_TEMPLATES.every((t) => !Object.prototype.hasOwnProperty.call(t, 'sections')))
check('★★ 每套都有工作规则 + 技能', PROJECT_TEMPLATES.every((t) => Array.isArray(t.workRules) && t.workRules.length >= 1 && Array.isArray(t.skills) && t.skills.length >= 1),
  PROJECT_TEMPLATES.map((t) => `${t.id}:${t.workRules.length}/${t.skills.length}`).join(','))
check('★★ 连接器 / 专家归 DSH 的口径在（不造空壳）', /归 DSH/.test(PROJECT_TEMPLATE_DSH_NOTE))
check('★ 取模板 by id', getProjectTemplate('research')?.name === '市场调研与竞品分析')
check('★ 市场调研模板带竞品预置槽位（标“待填”，不编真实竞品名）',
  Array.isArray(getProjectTemplate('research').competitors) && getProjectTemplate('research').competitors.length >= 1
    && getProjectTemplate('research').competitors.every((c) => /待填/.test(c.name)))

const rendered = templates.renderProjectConfig(getProjectTemplate('prd'), 'demo', '2026-12-15')
check('★ 纯渲染含标题 / 模板 / 生成日',
  rendered.includes('# 项目配置 · demo') && rendered.includes('模板：prd · 产品需求全流程') && rendered.includes('生成：2026-12-15'),
  rendered.slice(0, 120))
check('★ 纯渲染含工作规则 / 技能 / 连接器与专家归 DSH',
  rendered.includes('## 给 AI 的工作规则') && rendered.includes('## 技能')
    && rendered.includes('## 连接器') && rendered.includes('## 专家') && rendered.includes('归 DSH'))

// ── 五套逐个套用（每个项目一套）───────────────────────────────────────
const map = { prd: 'p-prd', research: 'p-research', knowledge: 'p-knowledge', delivery: 'p-delivery', bug: 'p-bug' }
for (const t of PROJECT_TEMPLATES) {
  const pid = map[t.id]
  const r = templates.applyProjectTemplate(pid, t.id)
  const rel = '项目配置/' + pid + '.md'
  const file = path.join(TEST_ROOT, 'task-data', rel)
  check(`★★ 套用“${t.name}”写项目配置`, r.ok === true && r.relPath === rel && fs.existsSync(file), JSON.stringify(r))
  const text = fs.existsSync(file) ? fs.readFileSync(file, 'utf-8') : ''
  check(`★ ${t.name}：工作规则逐条进配置`,
    t.workRules.every((rule) => text.includes(rule)), text.slice(0, 200))
  if (t.id !== 'research') {
    check(`★ ${t.name}：不带竞品采集任务单`, !r.competitorTaskPath && !fs.existsSync(path.join(TEST_ROOT, 'task-data', 'competitors', pid)),
      JSON.stringify(r))
  }
}

// ── 市场调研模板：预置竞品 + 采集任务单 ──────────────────────────────
{
  const reg = fs.readFileSync(path.join(TEST_ROOT, 'registry.yaml'), 'utf-8')
  check('★★ 市场调研模板 → registry 里预置 competitors（待填槽位）',
    /id: p-research[\s\S]*?competitors:[\s\S]*?竞品 A（待填）/.test(reg), reg.slice(0, 200))
  const compDir = path.join(TEST_ROOT, 'task-data', 'competitors', 'p-research')
  const files = fs.existsSync(compDir) ? fs.readdirSync(compDir) : []
  const taskFile = files.find((f) => /^采集任务单.*\.md$/.test(f))
  check('★★ 市场调研模板 → 生成采集任务单',
    !!taskFile, files.join(','))
  const taskText = taskFile ? fs.readFileSync(path.join(compDir, taskFile), 'utf-8') : ''
  check('★ 采集任务单列出预置竞品槽位', /竞品 A（待填）/.test(taskText) && /竞品 B（待填）/.test(taskText), taskText.slice(0, 160))
  const ovR = planning.getPlanningOverview('p-research')
  const compAsset = (ovR.assets?.items || []).find((a) => a.kind === 'competitor' && /采集任务单/.test(a.label))
  check('★★ 竞品采集任务单进规划页“资料”资产（不用人手工搬）',
    !!compAsset && compAsset.exists === true, JSON.stringify(compAsset || null))
}

// ── 已有竞品：预置不覆盖（任务单沿用已有）────────────────────────────
{
  const r = templates.applyProjectTemplate('p-existing', 'research')
  const reg = fs.readFileSync(path.join(TEST_ROOT, 'registry.yaml'), 'utf-8')
  const block = /id: p-existing[\s\S]*?(?=\n  - id:|\n*$)/.exec(reg)?.[0] || ''
  check('★★ 已有竞品不被模板覆盖（Linear 还在）',
    r.ok === true && r.competitorsKept === true && /Linear/.test(block) && !/竞品 A（待填）/.test(block),
    JSON.stringify({ r, block: block.slice(0, 160) }))
  const compDir = path.join(TEST_ROOT, 'task-data', 'competitors', 'p-existing')
  const files = fs.existsSync(compDir) ? fs.readdirSync(compDir) : []
  const taskFile = files.find((f) => /^采集任务单.*\.md$/.test(f))
  check('★ 已有竞品也生成采集任务单（用已有名单）',
    !!taskFile && /Linear/.test(fs.readFileSync(path.join(compDir, taskFile), 'utf-8')), files.join(','))
}

// ── 派单任务书真的带出模板的工作规则（不是只写进文件没人读）─────────
{
  const cfgMod = require(path.join(DIST, 'main', 'services', 'dispatchConfig.js'))
  cfgMod.writeDispatchSettings({ enabled: true, cooldownSec: 0, dailyCap: 0, concurrency: 10 })
  const cp = require(path.join(DIST, 'main', 'services', 'contextPack.js'))
  const r = cp.dispatchMessageToDsh('p-prd', 'plan', '【任务书】一条演示任务', Date.parse('2026-12-15T06:00:00.000Z'))
  const text = r && r.ok && r.path && fs.existsSync(r.path) ? fs.readFileSync(r.path, 'utf-8') : ''
  const rule = getProjectTemplate('prd').workRules[0]
  check('★★ 派单文件里带出模板的工作规则', r.ok === true && text.includes('## 项目模板配置') && text.includes(rule),
    JSON.stringify({ ok: r.ok, err: r.error, hasRule: text.includes(rule) }))
  check('★★ 派单文件里也写明连接器/专家归 DSH', text.includes(PROJECT_TEMPLATE_DSH_NOTE))
}

// ── 项目资料资产 + 不覆盖 / 拒绝 ──────────────────────────────────────
{
  const ov = planning.getPlanningOverview('p-prd')
  const asset = (ov.assets?.items || []).find((a) => a.kind === 'projectConfig')
  check('★★ 套用后的项目配置进“项目资料”资产列表',
    !!asset && asset.exists === true && asset.relPath === 'task-data/项目配置/p-prd.md'
      && ov.projectConfig?.exists === true && ov.projectConfig.templateId === 'prd',
    JSON.stringify({ asset: asset || null, cfg: ov.projectConfig }))
}
{
  const file = path.join(TEST_ROOT, 'task-data', '项目配置', 'p-prd.md')
  const before = fs.readFileSync(file, 'utf-8')
  const again = templates.applyProjectTemplate('p-prd', 'prd')
  const after = fs.readFileSync(file, 'utf-8')
  check('★★ 已存在不覆盖，且明确报 exists',
    again.ok === false && again.exists === true && before === after, JSON.stringify(again))
  check('★ 拒绝不存在的模板', templates.applyProjectTemplate('p-new', 'no-such').ok === false)
  check('★ 拒绝非法项目 id', templates.applyProjectTemplate('../etc', 'prd').ok === false)
  check('★ 拒绝未登记项目', templates.applyProjectTemplate('not-registered', 'prd').ok === false)
  check('★ 只写 task-data / registry，不碰项目仓库',
    fs.existsSync(path.join(TEST_ROOT, 'task-data', '项目配置', 'p-prd.md')) && !fs.existsSync(path.join(TEST_ROOT, 'prd.md')))
}

console.log('')
if (failures.length) { console.log('失败明细：'); failures.forEach((x) => console.log('  · ' + x)) }
console.log(`RESULT ${pass} / ${fail}`)
process.exit(fail === 0 ? 0 : 1)
