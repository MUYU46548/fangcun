/**
 * 项目记忆页（memory/projects/<id>.md）· 端到端（2026-12-11）
 *
 * 判据不是“文件存在”，而是：
 *  ① 真数据能读到 `fangcun-base` 的草稿页（status / text / 来源都在）；
 *  ② 缺页 = `missing:true`，不是“没有历史”，也不是报错；
 *  ③ 项目 id 路径穿越必须被拒（`../` 不许出 memory/）；
 *  ④ MCP `project_memory` 真能返回同一页（不是只写了个函数）；
 *  ⑤ 工具表里真有 `project_memory`（否则模型看不见）。
 */
const path = require('path')
const fs = require('fs')
const os = require('os')

const REPO = path.resolve(__dirname, '..', '..')
const DIST = path.join(REPO, 'desktop', 'dist', 'main')
const DATA = REPO

{
  const ud = path.join(os.tmpdir(), 'fc-e2e-projmem-' + process.pid)
  fs.mkdirSync(ud, { recursive: true })
  fs.writeFileSync(path.join(ud, 'prefs.json'), JSON.stringify({ memoryEnabled: true }), 'utf-8')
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

console.log('== 项目记忆页 · 端到端 ==')
const memPath = path.join(DIST, 'services', 'memory.js')
const toolsPath = path.join(DIST, 'mcp', 'tools.js')
check('★★ 编译产物在（先跑 tsc -p tsconfig.main.json）', fs.existsSync(memPath) && fs.existsSync(toolsPath), memPath)
if (!fs.existsSync(memPath) || !fs.existsSync(toolsPath)) {
  console.log(`\nRESULT ${pass} / ${fail}`); process.exit(1)
}

let data = null
try {
  data = require(path.join(DIST, 'data', 'index.js'))
  if (typeof data.setDataDir === 'function') data.setDataDir(DATA)
} catch (e) {
  console.log('WARN setDataDir 不可用：' + (e && e.message))
}

const mem = require(memPath)
const tools = require(toolsPath)

// ① 真数据
const page = mem.readProjectMemory('fangcun-base')
check('★★ 真数据读到 fangcun-base 项目记忆', page && page.ok === true && page.missing !== true, JSON.stringify(page && page.error))
check('★ 状态是草稿/有效 / 有正文 / 有字符数',
  ['草稿', '有效'].includes(page.status) && page.chars > 0 && /项目记忆/.test(page.text || ''),
  JSON.stringify({ status: page.status, chars: page.chars }))
check('★★ 状态提示与状态一致（草稿不许冒充有效）', page.status === '有效'
  ? page.review !== '' && page.reviewAgeDays !== null
  : /草稿/.test(page.hint || '') && /不能当用户拍板|用户还没批/.test(page.hint || ''),
  JSON.stringify({ status: page.status, hint: page.hint, review: page.review }))

// 2026-12-11（用户：项目记忆只抄结构地图/方针，记不住“司天是对外发布的应用”）：
// 生成器必须从 registry + 项目仓库抽产品事实，而不是只复述方针。
const sitian = mem.readProjectMemory('sitian')
check('★★ 项目记忆有“项目档案”产品事实（不是只抄方针）',
  sitian.ok === true && /## 项目档案/.test(sitian.text || '')
    && /本地桌面应用/.test(sitian.text || '')
    && /当前版本/.test(sitian.text || '')
    && /对外发布/.test(sitian.text || ''),
  JSON.stringify({ ok: sitian.ok, head: String(sitian.text || '').slice(0, 120) }))
check('★★ 项目记忆带“已交付 / 已验证产物”（完成卡不是空白）',
  /## 已交付 \/ 已验证产物/.test(sitian.text || '') && /最近完成/.test(sitian.text || ''),
  String(sitian.text || '').slice(0, 160))

// 2026-12-12（用户：“你读了项目记忆，知道方寸的界面长什么样吗？知道记忆审批和 DSH 派单的
// 通知总是有几秒延迟吗？知道有些东西不点其他页签再点回来永不刷新吗？”）：
// 项目记忆只抄方针摘要 = 不懂项目。这一页必须带**产品操作知识**（来自 memory/projects/_facts/<id>.md）。
const fcPage = mem.readProjectMemory('fangcun-base')
check('★★ 项目记忆带“界面地图”（不是只有方针摘要）',
  /## 界面地图/.test(fcPage.text || '') && /顶部页签/.test(fcPage.text || ''),
  String(fcPage.text || '').slice(0, 120))
check('★★ 项目记忆记得“通知是轮询、有几秒延迟”',
  /轮询/.test(fcPage.text || '') && /\d+\s*秒/.test(fcPage.text || ''), '')
check('★★ 项目记忆记得“不点其他页签再点回来永不刷新”的修法（viewEpoch）',
  /viewEpoch/.test(fcPage.text || '') && /刷新/.test(fcPage.text || ''), '')

// ② 缺页
const missing = mem.readProjectMemory('definitely-no-such-project')
check('★★ 缺页 = missing:true，不是报错', missing && missing.ok === true && missing.missing === true && missing.text === '', JSON.stringify(missing && missing.error))
check('★ 缺页提示说“是缺，不是没有历史”', /缺/.test(missing.hint || '') && /没有历史/.test(missing.hint || ''), missing.hint)

// ③ 路径穿越
const bad = mem.readProjectMemory('../etc/passwd')
check('★★ 项目 id 路径穿越被拒', bad && bad.ok === false && /不合法/.test(bad.error || ''), JSON.stringify(bad))

// ④ MCP 真调用
const r1 = tools.handleMCPToolCall('project_memory', { project: 'fangcun-base' }, {})
const j1 = JSON.parse(r1.content[0].text)
check('★★ MCP project_memory 返回同一页',
  j1.ok === true && j1.missing === false && ['草稿', '有效'].includes(j1.status) && /项目记忆/.test(j1.text || ''),
  JSON.stringify({ ok: j1.ok, status: j1.status }))
const r2 = tools.handleMCPToolCall('project_memory', { project: 'definitely-no-such-project' }, {})
const j2 = JSON.parse(r2.content[0].text)
check('★ MCP 缺页返回 ok:true + missing:true（不是错误）', j2.ok === true && j2.missing === true, JSON.stringify(j2))

// ⑤ 工具表
const src = fs.readFileSync(toolsPath, 'utf-8')
check('★★ 工具表里有 project_memory', /name:\s*['"]project_memory['"]/.test(src))
check('★★ handler 里有 case project_memory', /case\s+['"]project_memory['"]/.test(src))

// ⑥ 人类界面的项目记忆 IPC（通过 / 标过期 / 改正文）
// 用临时数据目录，绝不拿用户的真页做写入测试。
const tmpRoot = path.join(os.tmpdir(), 'fc-e2e-projmem-ipc-' + process.pid)
const tmpPage = path.join(tmpRoot, 'memory', 'projects', 'test-project.md')
fs.mkdirSync(path.dirname(tmpPage), { recursive: true })
fs.writeFileSync(tmpPage, [
  '---',
  '项目: test-project',
  '名称: 测试项目',
  '状态: 草稿',
  '更新: 2026-12-11',
  '核实:',
  '---',
  '',
  '# 测试项目 · 项目记忆',
  '',
  '## 是什么',
  '',
  '- 原正文（测试用）',
  '',
].join('\n'), 'utf-8')
// setDataDir 要求目标像数据根（registry.yaml 或 task-data 至少有一个）
fs.mkdirSync(path.join(tmpRoot, 'task-data'), { recursive: true })
if (data && typeof data.setDataDir === 'function') data.setDataDir(tmpRoot)

const listed = mem.listProjectMemories()
check('★★ 项目记忆列表返回临时页', listed.ok === true && listed.total === 1 && listed.items[0].project === 'test-project', JSON.stringify(listed))
check('★ 列表带状态 / 字数 / 摘要', listed.items[0].status === '草稿' && listed.items[0].chars > 0 && /原正文/.test(listed.items[0].preview || ''), JSON.stringify(listed.items[0]))

const st1 = mem.setProjectMemoryStatus('test-project', '有效')
const raw1 = fs.readFileSync(tmpPage, 'utf-8')
check('★★ 通过：状态写成有效，并写今天的核实日期',
  st1.ok === true && /^状态: 有效$/m.test(raw1) && /^核实: \d{4}-\d{2}-\d{2}$/m.test(raw1), JSON.stringify({ r: st1, raw: raw1.split('\n').slice(0, 7) }))
check('★ 通过后 readProjectMemory 读到有效 + 有核实日期', (() => {
  const p = mem.readProjectMemory('test-project')
  return p.ok && p.status === '有效' && !!p.review
})(), JSON.stringify(mem.readProjectMemory('test-project')))

const save1 = mem.saveProjectMemory('test-project', '## 是什么\n\n- 新正文（用户改过）\n')
const raw2 = fs.readFileSync(tmpPage, 'utf-8')
check('★★ 改正文保留 frontmatter（不把状态/项目冲掉）',
  save1.ok === true && /^项目: test-project$/m.test(raw2) && /^状态: 有效$/m.test(raw2) && /新正文/.test(raw2) && !/原正文/.test(raw2),
  JSON.stringify(raw2.split('\n').slice(0, 8)))

const st2 = mem.setProjectMemoryStatus('test-project', '过期')
check('★ 标为过期：状态改成过期，页还在', st2.ok === true && /^状态: 过期$/m.test(fs.readFileSync(tmpPage, 'utf-8')), JSON.stringify(st2))
check('★ 非法状态被拒（只许草稿 / 有效 / 过期）', mem.setProjectMemoryStatus('test-project', '完成').ok === false)
check('★ 改状态也用路径闸（../ 被拒）', mem.setProjectMemoryStatus('../x', '有效').ok === false)
check('★ 改正文也用路径闸（../ 被拒）', mem.saveProjectMemory('../x', 'x').ok === false)

// ⑦ 重新生成前必须备份旧页（2026-12-11：界面写着“旧正文会先备份”，代码必须真做）。
{
  const regenRoot = path.join(os.tmpdir(), 'fc-e2e-projmem-regen-' + process.pid)
  const pageDir = path.join(regenRoot, 'memory', 'projects')
  fs.mkdirSync(pageDir, { recursive: true })
  fs.mkdirSync(path.join(regenRoot, 'task-data'), { recursive: true })
  fs.mkdirSync(path.join(regenRoot, 'scripts'), { recursive: true })
  const oldPage = path.join(pageDir, 'test-project.md')
  fs.writeFileSync(oldPage, '---\n项目: test-project\n状态: 有效\n---\n\n# 旧正文\n', 'utf-8')
  fs.writeFileSync(path.join(regenRoot, 'scripts', 'gen-project-memory.py'), 'print("stub ok")\n', 'utf-8')
  if (data && typeof data.setDataDir === 'function') {
    data.setDataDir(regenRoot)
    // 顶层 await 在 CommonJS 里不能用 → 用 main().catch 包住整个异步段；这里直接返回 promise 链
  }
  const regen = mem.generateProjectMemory('test-project', false, false)
  regen.then((r) => {
    check('★★ 重新生成前真备份旧页（不是只在界面上写一句）', r.ok === true && !!r.backup, JSON.stringify(r))
    const bakPage = r.backup ? path.join(r.backup, 'test-project.md') : ''
    check('★ 备份目录里能读到旧正文', !!bakPage && fs.existsSync(bakPage) && /旧正文/.test(fs.readFileSync(bakPage, 'utf-8')), bakPage)
    console.log(`\nRESULT ${pass} / ${fail}`)
    if (fail > 0) {
      console.log('FAILURES:\n- ' + failures.join('\n- '))
      process.exit(1)
    }
  }).catch((e) => {
    check('★★ 重新生成前真备份旧页（不是只在界面上写一句）', false, String(e && e.message || e))
    console.log(`\nRESULT ${pass} / ${fail}`)
    process.exit(1)
  })
}
