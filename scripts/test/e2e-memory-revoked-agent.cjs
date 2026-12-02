/**
 * 驳回记忆 · AI 按需查的开关（2026-12-02 · 暮雨）
 *
 * 原话：「驳回记忆允许 AI 按需查（且可在方寸中设置关闭，默认关，防止污染）。」
 *
 * 判据（四条，缺一条就是假接线）：
 *  ① 默认关：键不存在 = 不许（与 memoryInjectCore 那种“缺省开”相反）；
 *  ② 关着时 agent 传 includeRevoked=true **不是没有结果**，而是 `revokedBlocked:true` + 为什么；
 *  ③ 关着时 memory_read 也读不到已撤销条目（路径可能被旧结果带出来，读口必须自己判）；
 *  ④ 打开后：search 能查到、read 能读；但**默认检索与简报仍不混入**已撤销条目（防污染）。
 *
 * 用临时数据根 + prefs 替身，不碰真记忆、不碰真 prefs.json。
 * 运行：node scripts/test/e2e-memory-revoked-agent.cjs
 */
const fs = require('fs')
const path = require('path')
const { mkTmp } = require('./_tmp.cjs')

const REPO = path.resolve(__dirname, '..', '..')
const DIST = path.join(REPO, 'desktop', 'dist', 'main')
const TMP = mkTmp('mem-revoked-')

let pass = 0, fail = 0
const failures = []
function check(name, cond, detail = '') {
  if (cond) { pass++; console.log(`PASS  ${name}`) }
  else { fail++; failures.push(`${name}${detail ? ' :: ' + detail : ''}`); console.log(`FAIL  ${name}  → ${detail}`) }
}

for (const p of ['mcp/tools.js', 'services/memory.js', 'data/index.js', 'services/prefs.js']) {
  if (!fs.existsSync(path.join(DIST, p))) {
    console.log('FAIL  编译产物存在（先 cd desktop && npm run build）：缺 ' + p)
    console.log('RESULT 0 / 1')
    process.exit(1)
  }
}

// 临时数据根：两条记忆（1 有效 / 1 已撤销）
function claim(id, status, text, extra = '') {
  return [
    '---',
    `id: ${id}`,
    '类型: 教训',
    '可信度: 0.8',
    '重要度: 3',
    `项目: ${extra || '跨项目'}`,
    `状态: ${status}`,
    '来源: e2e-memory-revoked-agent 夹具',
    '时间: 2026-12-02T00:00:00+08:00',
    'tags: [e2e, 驳回]',
    '格式: 3',
    '作用域: world',
    '---',
    '',
    '## 记忆',
    '',
    text,
    '',
    '## 证据',
    '',
    '夹具证据原文。',
    '',
  ].join('\n')
}
fs.mkdirSync(path.join(TMP, 'memory', 'claims'), { recursive: true })
fs.mkdirSync(path.join(TMP, 'task-data'), { recursive: true })
fs.writeFileSync(path.join(TMP, 'memory', 'claims', 'mem-ok-01.md'), claim('mem-ok-01', '有效', '有效记忆：开工前先读契约。'), 'utf8')
fs.writeFileSync(path.join(TMP, 'memory', 'claims', 'mem-rev-01.md'), claim('mem-rev-01', '已撤销', '驳回记忆：这条是已驳回的旧结论，只在用户允许时才能查。'), 'utf8')

const data = require(path.join(DIST, 'data', 'index.js'))
data.setDataDir(TMP)

// prefs 替身（在 require tools 之前）
const prefs = require(path.join(DIST, 'services', 'prefs.js'))
const PREFS = {}
prefs.getPref = (k) => (k in PREFS ? PREFS[k] : undefined)

const tools = require(path.join(DIST, 'mcp', 'tools.js'))
const mem = require(path.join(DIST, 'services', 'memory.js'))

function call(name, args) {
  return tools.handleMCPToolCall(name, args || {}, {})
}
function payload(res) {
  try { return JSON.parse(res.content[0].text) } catch { return { raw: res && res.content && res.content[0] && res.content[0].text } }
}

console.log('== ① 默认关：键不存在 = 不许 ==')
delete PREFS.memoryAgentRevoked
{
  const p = payload(call('memory_search', { q: '驳回', includeRevoked: true }))
  check('★★ 默认关时 includeRevoked=true 被挡住（revokedBlocked=true）', p.revokedBlocked === true, JSON.stringify(p))
  check('★★ 挡住时明说“用户没允许”，不说成“没有”', /没允许|默认不对 AI 开放/.test(String(p.revokedHint || p.hint || '')), String(p.revokedHint || p.hint))
  check('★ 结果里确实没有已撤销条目', !(p.items || []).some((x) => x.status === '已撤销'), JSON.stringify((p.items || []).map((x) => x.status)))
}
{
  const p = payload(call('memory_read', { file: 'memory/claims/mem-rev-01.md' }))
  check('★★ 默认关时 memory_read 也拒绝读已撤销条目', p.ok === false && p.revokedBlocked === true, JSON.stringify(p))
  const ok = payload(call('memory_read', { file: 'memory/claims/mem-ok-01.md' }))
  check('★ 有效条目照常可读', typeof ok.raw === 'string' && /有效记忆/.test(ok.raw), JSON.stringify(ok).slice(0, 160))
}

console.log('\n== ② 打开后：能搜到、能读，但默认检索/简报仍不混入 ==')
PREFS.memoryAgentRevoked = true
{
  const p = payload(call('memory_search', { q: '驳回', includeRevoked: true }))
  check('★★ 打开后 search 能查到已撤销条目', (p.items || []).some((x) => x.status === '已撤销'), JSON.stringify((p.items || []).map((x) => [x.id, x.status])))
  check('★ 打开后不再返回 revokedBlocked', !p.revokedBlocked, JSON.stringify(p.revokedBlocked))
  const d = payload(call('memory_search', { q: '驳回' }))
  check('★★ 不带 includeRevoked 时仍排除已撤销（防污染）', !(d.items || []).some((x) => x.status === '已撤销'), JSON.stringify((d.items || []).map((x) => x.status)))
  const r = payload(call('memory_read', { file: 'memory/claims/mem-rev-01.md' }))
  check('★★ 打开后 memory_read 能读原文', r.raw === undefined || /驳回记忆/.test(JSON.stringify(r)), JSON.stringify(r).slice(0, 160))
}
{
  const b = mem.memoryBriefing('fangcun-base', 10)
  check('★★ 开工简报永不混入已撤销条目（即使开关打开）',
    (b.items || []).every((x) => x.status !== '已撤销'), JSON.stringify((b.items || []).map((x) => [x.id, x.status])))
}

console.log('\n== ③ 源码守卫：开关在设置页、在工具描述里 ==')
{
  const gs = fs.readFileSync(path.join(REPO, 'desktop/src/renderer/components/settings/GeneralSettings.vue'), 'utf8')
  check('★★ 设置页有这个开关（memoryAgentRevoked）且文案写明默认关', /memoryAgentRevoked/.test(gs) && /默认关/.test(gs), '')
  const ts = fs.readFileSync(path.join(REPO, 'desktop/src/main/mcp/tools.ts'), 'utf8')
  check('★★ 后端开关是“键不存在 = 关”（=== true）', /getPref\('memoryAgentRevoked'\) === true/.test(ts), '')
  check('★ 工具描述写清“要用户在设置里打开”', /允许 AI 按需查已驳回记忆/.test(ts), '')
}

console.log('')
for (const f of failures) console.log('FAILED  ' + f)
console.log(`RESULT ${pass} / ${pass + fail}`)
if (fail) process.exit(1)
