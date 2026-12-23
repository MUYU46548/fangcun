#!/usr/bin/env node
/**
 * 想法 MCP 工具（2026-12-09 · 想法功能重做）
 *
 * 缺口：此前想法只有 IPC（界面能碰），MCP 一个口都没有 ——
 * agent 在对话里既存不进也查不出。本套件钉：
 *   ① 工具表里有 idea_add / idea_list，且描述写清"不打分不建卡"
 *   ② handleMCPToolCall 两个 case 真能跑：add → list 闭环，duplicate 不重复落
 *   ③ 非法 status 明确报错（不静默当全部）
 *   ④ 想法落 <dataDir>/ideas/index.json，task-data 一个字节没动（想法功能硬纪律）
 *   ⑤ 源码守卫：idea_add 的 case 不许调 createTask / tasks.*（不许偷偷建卡）
 *
 * 运行：node scripts/test/e2e-idea-mcp.cjs（先 cd desktop && npm run build）
 */
const fs = require('fs')
const os = require('os')
const path = require('path')
const Module = require('module')

const REPO = path.resolve(__dirname, '..', '..')
const DIST = path.join(REPO, 'desktop', 'dist')
const TOOLS = path.join(DIST, 'main', 'mcp', 'tools.js')

let pass = 0, fail = 0
function check(name, cond, detail = '') {
  if (cond) { pass++; console.log('PASS  ' + name) }
  else { fail++; console.log('FAIL  ' + name + (detail ? '  → ' + detail : '')) }
  return !!cond
}

console.log('== 想法 MCP 工具 ==')
if (!check('★★ 编译产物在（先 cd desktop && npm run build）', fs.existsSync(TOOLS), TOOLS)) {
  console.log(`\nRESULT ${pass} / ${fail}`)
  process.exit(1)
}

// ── 临时数据根：与 e2e-ideas 同一套隔离法，不碰真实数据 ──────────────
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'idea-mcp-'))
const DATA = path.join(TMP, 'data')
const USERDATA = path.join(TMP, 'userdata')
const TD = path.join(DATA, 'task-data')
for (const d of [TD, path.join(TD, 'archive'), path.join(TD, '.trash'), USERDATA, path.join(DATA, 'ideas')]) {
  fs.mkdirSync(d, { recursive: true })
}
fs.writeFileSync(path.join(DATA, 'registry.yaml'),
  ['members: []', 'projects:', '  - id: demo', '    name: 演示', 'released: []', ''].join('\n'), 'utf-8')
fs.writeFileSync(path.join(USERDATA, 'data-dir.json'), JSON.stringify({ dir: DATA }), 'utf-8')
process.env.FC_TEST_USERDATA = USERDATA

// electron 桩（本进程注入，避免 spawnSync 的 EBUSY）
const origResolve = Module._resolveFilename
Module._resolveFilename = function (request, ...rest) {
  if (request === 'electron') return path.join(REPO, 'scripts', 'test', 'electron-stub.cjs')
  return origResolve.call(this, request, ...rest)
}

const toolsMod = require(TOOLS)
const dataMod = require(path.join(DIST, 'main', 'data', 'index.js'))
dataMod.initPaths()
const { MCP_TOOLS, handleMCPToolCall } = toolsMod

// ① 工具声明
const decl = MCP_TOOLS.filter((t) => t.name === 'idea_add' || t.name === 'idea_list')
check('① 工具表有 idea_add / idea_list', decl.length === 2, decl.map((t) => t.name).join(','))
const addDecl = decl.find((t) => t.name === 'idea_add')
check('① idea_add 声明"不打分不建卡"', /不打分/.test(addDecl?.description || ''))
check('① idea_add 只必填 text', JSON.stringify(addDecl?.inputSchema?.required) === '["text"]')
check('① idea_list 只读筛选参数', !!decl.find((t) => t.name === 'idea_list')?.inputSchema?.properties?.status)

// ② add → list 闭环
const text = '地图文本标注搭 B 卡的便车，别单开卡'
const r1 = handleMCPToolCall('idea_add', { text })
const p1 = JSON.parse(r1.content[0].text)
check('② add 成功', p1.ok === true && !!p1.id, JSON.stringify(p1))
check('② 新念头状态是 刚记下', p1.status === '刚记下')

const r2 = handleMCPToolCall('idea_add', { text })
const p2 = JSON.parse(r2.content[0].text)
check('② 同内容不重复落（duplicate=true）', p2.ok === true && p2.duplicate === true, JSON.stringify(p2))

const r3 = handleMCPToolCall('idea_list', {})
const p3 = JSON.parse(r3.content[0].text)
check('② list 回包带 total / summary / ideas', p3.ok === true && p3.total === 1 && Array.isArray(p3.ideas), JSON.stringify(p3).slice(0, 200))
check('② list 的 text 是原文（没被摘要）', p3.ideas?.[0]?.text === text)
check('② list 按状态筛：刚记下 1 条', JSON.parse(handleMCPToolCall('idea_list', { status: '刚记下' }).content[0].text).total === 1)
check('② list 按状态筛：已签收 0 条', JSON.parse(handleMCPToolCall('idea_list', { status: '已签收' }).content[0].text).total === 0)

// ③ 非法 status 明确报错
const bad = JSON.parse(handleMCPToolCall('idea_list', { status: '随便' }).content[0].text)
check('③ 非法 status 报错（不静默当全部）', bad.ok === false && /status 只能是/.test(bad.error || ''), JSON.stringify(bad))

// ④ 落盘位置 + 不污染 task-data
const ideasFile = path.join(DATA, 'ideas', 'index.json')
check('④ 落在 <dataDir>/ideas/index.json', fs.existsSync(ideasFile))
const cards = fs.readdirSync(TD).filter((f) => f.endsWith('.md'))
check('④ task-data 一个 md 都没多（想法不建卡）', cards.length === 0, cards.join(','))
const todosFile = path.join(DATA, 'todos.json')
check('④ 没写 todos.json（想法不进待办）', !fs.existsSync(todosFile))

// ⑤ 源码守卫：idea_add case 里不许出现建卡函数
const src = fs.readFileSync(TOOLS, 'utf8')
// 按 `case '` 边界切出 idea_add 那一块（编译产物缩进是 8 空格，靠 \n    } 找闭合会圈进下一个 case）
const start = src.indexOf("case 'idea_add':")
const end = src.indexOf("case 'idea_list':", start)
const block = start >= 0 && end > start ? src.slice(start, end) : ''
// 只查真实调用：去掉 // 注释行与字符串字面量（hint 里写 create_task 是提示，不是调用）
const body = block.split('\n').filter((l) => !/^\s*\/\//.test(l)).join('\n')
  .replace(/'[^']*'/g, "''").replace(/"[^"]*"/g, '""')
check('⑤ idea_add case 不调 createTask / tasks.*',
  !!block && !/(?:^|[^\w.])tasks\.\w+\s*\(|\bcreateTask\s*\(/.test(body),
  body.slice(0, 200))

try { fs.rmSync(TMP, { recursive: true, force: true }) } catch (_) { /* ignore */ }
console.log(`\nRESULT ${pass} / ${fail}`)
process.exit(fail ? 1 : 0)
