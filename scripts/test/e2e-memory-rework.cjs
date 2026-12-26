/**
 * 记忆系统重做 · 端到端（2026-12-26 · 筹划 sh-20261226-qawh7a）
 *
 * 这套钉的是筹划验收 ①–⑤：
 *   ① 写入口硬闸：缺 why / 证据 / 来源 / 重复（含已撤销）/ 命中驳回规则 → 拒收并明确原因；
 *   ② 拿 mem-20261226-09 的原句再写 → 被拒并回原驳回理由；
 *   ③ usage 口径：宽泛搜索 / 批量读不计；180 天没真用 → 待复核；续期 / 驳回可用；
 *   ④ 核心 ≤8、AI 不能自钉；
 *   ⑤ 存量分组不重不漏；未确认前不改状态；55 条已撤销原样保留。
 *
 * 全程临时数据根测写路径；最后只读核对真数据 595/55。不碰 task-data。
 * 运行：node scripts/test/e2e-memory-rework.cjs
 */
const path = require('path')
const fs = require('fs')
const os = require('os')
const Module = require('module')

const REPO = path.resolve(__dirname, '..', '..')
const DIST = path.join(REPO, 'desktop', 'dist', 'main')

let pass = 0
let fail = 0
const failures = []
function check(name, cond, detail = '') {
  if (cond) { pass++; console.log(`PASS  ${name}`) }
  else { fail++; failures.push(`${name}${detail ? ' :: ' + detail : ''}`); console.log(`FAIL  ${name}  → ${detail}`) }
}

const memPath = path.join(DIST, 'services', 'memory.js')
const toolsPath = path.join(DIST, 'mcp', 'tools.js')
const dataPath = path.join(DIST, 'data', 'index.js')
const usagePath = path.join(DIST, 'services', 'memoryUsage.js')
check('★★ 编译产物在（先 cd desktop && npm run build）',
  fs.existsSync(memPath) && fs.existsSync(toolsPath) && fs.existsSync(dataPath) && fs.existsSync(usagePath), memPath)
if (!fs.existsSync(memPath) || !fs.existsSync(toolsPath) || !fs.existsSync(dataPath)) {
  console.log(`\nRESULT ${pass} / ${fail}`)
  process.exit(1)
}

const ud = fs.mkdtempSync(path.join(os.tmpdir(), 'fc-mem-rework-ud-'))
fs.writeFileSync(path.join(ud, 'prefs.json'), JSON.stringify({ memoryCoreBudget: 4000, memoryReviewDays: 180 }), 'utf-8')
process.env.FC_TEST_USERDATA = ud
{
  const STUB = path.join(__dirname, 'electron-stub.cjs')
  const orig = Module._resolveFilename
  Module._resolveFilename = function (request, ...args) {
    if (request === 'electron') return STUB
    return orig.call(this, request, ...args)
  }
}

function freshRoot(prefix) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), prefix))
  fs.mkdirSync(path.join(root, 'task-data'), { recursive: true })
  fs.writeFileSync(path.join(root, 'registry.yaml'), 'projects:\n  - id: p1\n    name: 演示项目\n', 'utf-8')
  return root
}

const data = require(dataPath)
const mem = require(memPath)
const tools = require(toolsPath)
const usage = require(usagePath)

function callTool(name, args) {
  const r = tools.handleMCPToolCall(name, args || {}, {})
  if (r && typeof r.then === 'function') return r
  return r
}
function payload(r) {
  try {
    return typeof r === 'string' ? JSON.parse(r) : JSON.parse(r.content[0].text)
  } catch { return {} }
}
function writePrefs(patch) {
  const p = path.join(ud, 'prefs.json')
  const cur = JSON.parse(fs.readFileSync(p, 'utf-8'))
  fs.writeFileSync(p, JSON.stringify({ ...cur, ...patch }), 'utf-8')
}

function rawEntry(id, o = {}) {
  const lines = [
    '---',
    `id: ${id}`,
    `类型: ${o.type || '教训'}`,
    `可信度: ${o.confidence ?? 0.8}`,
    `重要度: ${o.importance ?? 3}`,
    `项目: ${o.project ?? 'p1'}`,
    `适用范围: ${o.scope ?? 'world'}`,
    `状态: ${o.status || '有效'}`,
    `来源: ${o.source ?? 'old-fixture'}`,
    `时间: ${o.time || '2025-01-01T00:00:00+08:00'}`,
    `钉住: ${o.pinned ? 'true' : 'false'}`,
    `格式: ${o.format ?? 2}`,
    '---',
    '',
    '## 记忆',
    '',
    o.claim || '夹具',
    '',
    '## 证据',
    '',
    o.evidence || '夹具原文逐字证据，足够长。',
    '',
  ]
  if (o.why) lines.splice(10, 0, `为什么值得记: ${o.why}`)
  if (o.rejectReason) lines.splice(10, 0, `驳回原因: ${o.rejectReason}`)
  if (o.approvalNote) lines.splice(10, 0, `审批备注: ${o.approvalNote}`)
  return lines.join('\n')
}

async function main() {
  // ══ ① 写入口硬闸 ═══════════════════════════════════════════════
  console.log('\n== ① 写入口硬闸：缺 why / 证据 / 来源 / 重复 / 驳回规则 ==')
  const tmp = freshRoot('fc-mem-rework-')
  fs.mkdirSync(path.join(tmp, 'memory', 'claims'), { recursive: true })
  // 原样复制真数据里的 mem-20261226-09 到临时根（只读复制，不改真文件）
  const realRevoked = path.join(REPO, 'memory', 'claims', 'mem-20261226-09.md')
  const realRevokedText = fs.readFileSync(realRevoked, 'utf-8')
  const realRevokedClaim = (realRevokedText.match(/## 记忆\s*\n+([^\n]+)/) || [])[1].trim()
  const realRevokedNote = (realRevokedText.match(/^审批备注: (.*)$/m) || [])[1].trim()
  fs.copyFileSync(realRevoked, path.join(tmp, 'memory', 'claims', 'mem-20261226-09.md'))
  data.setDataDir(tmp)

  check('★★ 真数据 mem-20261226-09 原句与驳回理由可读',
    /每轮只要动了仓库文件/.test(realRevokedClaim)
      && realRevokedNote === '废话记个屁，浪费记忆空间。本来就应该知道的东西。',
    JSON.stringify({ claim: realRevokedClaim.slice(0, 30), note: realRevokedNote }))

  const noWhy = mem.createMemory({
    type: '教训', claim: '没写 why 的候选', evidence: '原文证据逐字', source: 'e2e',
  })
  check('★★ 缺“为什么值得记” → 拒收并点名', noWhy.ok === false && noWhy.code === 'missing-why'
    && /为什么值得记/.test(String(noWhy.error)), JSON.stringify(noWhy))

  const noEvidence = mem.createMemory({
    type: '教训', claim: '缺证据的候选', evidence: '', source: 'e2e', why: '不记会重复犯错',
  })
  check('★★ 缺证据 → 拒收并点名', noEvidence.ok === false && /证据|原文/.test(String(noEvidence.error)),
    JSON.stringify(noEvidence))

  const noSource = mem.createMemory({
    type: '教训', claim: '缺来源的候选', evidence: '原文证据逐字', source: '', why: '不记会重复犯错',
  })
  check('★★ 缺来源 → 拒收并点名', noSource.ok === false && /来源/.test(String(noSource.error)),
    JSON.stringify(noSource))

  const okPending = mem.createMemory({
    type: '教训', claim: '合法候选：开工前先读项目契约再动手', evidence: '用户原话：先读契约再动工。', source: 'e2e 原话',
    why: '不记会重复在没读契约时动工', project: 'p1',
  }, { pending: true })
  check('★★ 四项齐全的候选 → 落待审批', okPending.ok === true
    && /^状态: 待审批$/m.test(fs.readFileSync(path.join(tmp, okPending.file), 'utf-8'))
    && /^为什么值得记: /m.test(fs.readFileSync(path.join(tmp, okPending.file), 'utf-8')),
    JSON.stringify(okPending))
  const updNoWhy = mem.updateMemory(okPending.file, { claim: '合法候选：开工前先读项目契约再动手', why: '' })
  check('★★ 待审批改稿也过同一硬闸（缺 why 拒收）', updNoWhy.ok === false && updNoWhy.code === 'missing-why',
    JSON.stringify(updNoWhy))
  fs.writeFileSync(path.join(tmp, 'memory', 'claims', 'mem-raw-pending.md'), rawEntry('mem-raw-pending', {
    status: '待审批', claim: '旧格式待审批缺 why：不能算安全项',
    evidence: '这条用于验证安全项判定，没有 why。', source: 'e2e',
  }), 'utf-8')
  const inbox = mem.memoryPendingInbox()
  const safeRow = inbox.items.find((x) => x.id === okPending.id)
  const unsafeRow = inbox.items.find((x) => x.id === 'mem-raw-pending')
  check('★★ 收件箱：证据齐的为安全项，缺 why 的不是安全项', inbox.ok === true
    && inbox.safeCount === 1 && safeRow?.safe === true && unsafeRow?.safe === false
    && (unsafeRow.unsafeReasons || []).some((x) => /为什么值得记/.test(x)),
    JSON.stringify({ safeCount: inbox.safeCount, safe: safeRow?.safe, unsafe: unsafeRow?.unsafeReasons }))

  const dup = mem.createMemory({
    type: '教训', claim: '合法候选：开工前先读项目契约再动手', evidence: '换个说法再提一次的证据。', source: 'e2e 原话',
    why: '不记会重复犯错', project: 'p1',
  }, { pending: true })
  check('★★ 与已有条目重复 → 拒收', dup.ok === false && dup.code === 'duplicate'
    && /疑似重复/.test(String(dup.error)), JSON.stringify(dup))

  const badRule = mem.createMemory({
    type: '教训', claim: '这是常识，本来就应该知道的事情', evidence: '一条空泛常识的所谓证据。', source: 'e2e 原话',
    why: '不记也不会怎样', project: 'p1',
  }, { pending: true })
  check('★★ 命中驳回原因规则 → 拒收并给原因', badRule.ok === false && badRule.code === 'reject-rule'
    && badRule.rejectReason === '常识' && /命中驳回规则/.test(String(badRule.error)), JSON.stringify(badRule))

  // ② 原句再写：必须被拒并回原驳回理由
  const reMem09 = mem.createMemory({
    type: '纪律', claim: realRevokedClaim, evidence: '同一句话换个时间再提一次。', source: 'e2e 原话',
    why: '不记会重复犯错', project: '跨项目',
  }, { pending: true })
  check('★★ 拿 mem-20261226-09 原句再写 → 被拒并回原驳回理由',
    reMem09.ok === false && reMem09.code === 'revoked-duplicate'
      && reMem09.rejectNote === '废话记个屁，浪费记忆空间。本来就应该知道的东西。'
      && String(reMem09.error).includes('废话记个屁，浪费记忆空间。本来就应该知道的东西。'),
    JSON.stringify(reMem09))
  const org = mem.organizeMemories({}, { sources: [{
    id: 'log:rework-1', project: 'p1', title: '重做整理包夹具',
    text: '用户原话：不要每轮收尾催记，只在痛点事件后提候选。',
  }] })
  check('★★ 整理包带已撤销反例清单（原句+原驳回理由）与触发白名单/why',
    org.ok === true && org.revoked >= 1
      && /已撤销反例清单/.test(org.prompt) && /废话记个屁/.test(org.prompt)
      && /触发白名单/.test(org.prompt) && /why/.test(org.prompt)
      && /驳回原因规则/.test(org.prompt),
    JSON.stringify({ revoked: org.revoked, head: String(org.prompt || '').slice(0, 120) }))

  // ③ 命中驳回规则（非相似）：null
  const ruleMiss = mem.createMemory({
    type: '教训', claim: '旧版本结论：这条已修复，不用再管', evidence: '这说明不了以后的规则。', source: 'e2e 原话',
    why: '不记会重复犯错', project: 'p1',
  }, { pending: true })
  check('★ 一次性/已修复式条目 → 拒收', ruleMiss.ok === false && ruleMiss.code === 'reject-rule',
    JSON.stringify(ruleMiss))

  // ④ AI 不能自钉
  const mcpPin = payload(await callTool('memory_write', {
    type: '事实', claim: 'MCP 想自钉的候选', evidence: '原文证据逐字', source: 'e2e 原话',
    why: '不记会重复犯错', pinned: true,
  }))
  check('★★ AI memory_write 带 pinned:true → 拒收', mcpPin.ok === false && mcpPin.code === 'ai-cannot-pin',
    JSON.stringify(mcpPin))
  const mcpOk = payload(await callTool('memory_write', {
    type: '教训', claim: 'MCP 合法候选：改界面必须截图并自己看过', evidence: '用户原话：不截图不算改完。',
    source: 'e2e 原话', why: '不记会重复把没看过的界面说成改好了', project: 'p1',
  }))
  check('★★ MCP memory_write 合法候选 → 落待审批', mcpOk.ok === true && mcpOk.status === '待审批',
    JSON.stringify(mcpOk))

  // ══ ② 核心 ≤8 & AI 不能自钉 ═════════════════════════════════════
  console.log('\n== ② 核心：只留 ≤8 条跨项目钉住；AI 不能自钉 ==')
  const coreClaims = [
    '核心夹具甲：动界面必须截图并自己看过',
    '核心夹具乙：不许按进程名批量杀浏览器',
    '核心夹具丙：数据文件绝不能写 BOM',
    '核心夹具丁：正式写入先列影响面再动手',
    '核心夹具戊：禁止 agent 自行杀宿主进程',
    '核心夹具己：frontmatter 只做行级替换',
    '核心夹具庚：规矩要写进闸门才算数',
    '核心夹具辛：提交前必须 diff 复核',
  ]
  for (let i = 0; i < 8; i++) {
    const r = mem.createMemory({
      type: i < 3 ? '事实' : '纪律', claim: coreClaims[i],
      evidence: `核心夹具证据 ${i + 1}，足够长可以保留。`, source: 'e2e 核心', why: '不记会重复犯红线',
      project: '跨项目', pinned: true, importance: 5,
    })
    if (!r.ok) { check(`核心夹具 ${i + 1} 创建成功`, false, JSON.stringify(r)); break }
  }
  const ninthPin = mem.createMemory({
    type: '纪律', claim: '核心夹具壬：第九条超过上限不该能钉', evidence: '核心夹具证据 9，足够长可以保留。',
    source: 'e2e 核心', why: '不记会重复犯红线', project: '跨项目', pinned: true, importance: 5,
  })
  check('★★ 钉住第 9 条 → 拒收（核心最多 8 条）', ninthPin.ok === false && ninthPin.code === 'core-limit',
    JSON.stringify(ninthPin))
  mem.generateCore()
  const core = mem.memoryCore()
  const coreIds = String(core.text || '').match(/→ mem-[\w-]+/g) || []
  check('★★ core.md 只注入 ≤8 条且 coreLimit=8', core.ok === true && core.coreLimit === 8
    && coreIds.length === 8, JSON.stringify({ n: coreIds.length, coreLimit: core.coreLimit, dropped: core.droppedIds.length }))

  // ══ ③ usage 口径 + 待复核 ═══════════════════════════════════════
  console.log('\n== ③ usage 口径：宽泛搜索/批量读不计；180 天没真用 → 待复核 ==')
  const oldEntry = mem.createMemory({
    type: '教训', claim: '旧条目：连续一百八十天没有真用到的有效记忆',
    evidence: '这条用于验证待复核派生视图，不自动撤销。', source: 'e2e 复核', why: '不记会忘记复核老条目',
    project: 'p-due', time: '2025-01-01T00:00:00+08:00',
  })
  check('复核夹具：旧有效条目创建成功', oldEntry.ok === true, JSON.stringify(oldEntry))
  const usageEntry = mem.createMemory({
    type: '教训', claim: 'usage 夹具：只有真 read / 简报带入才算用',
    evidence: '这条用于验证 usage 口径，不是旧条目。', source: 'e2e usage', why: '不记会重复把搜索当用过',
    project: 'p1',
  })
  check('usage 夹具：有效条目创建成功', usageEntry.ok === true, JSON.stringify(usageEntry))
  const usageFile = path.join(tmp, 'memory', 'usage.jsonl')
  const linesOf = () => (fs.existsSync(usageFile) ? fs.readFileSync(usageFile, 'utf-8').split('\n').filter(Boolean) : [])
  linesOf()
  const nSearch0 = linesOf().length
  mem.searchMemory({ q: '旧条目' })
  check('★★ 宽泛搜索不写 usage', linesOf().length === nSearch0, `${nSearch0} -> ${linesOf().length}`)
  const nReadOff0 = linesOf().length
  mem.readMemory(usageEntry.file, 8000, '', { record: false })
  check('★★ 批量/内部 read（record:false）不计', linesOf().length === nReadOff0, `${nReadOff0} -> ${linesOf().length}`)
  mem.readMemory(usageEntry.file, 8000)
  const readLines = linesOf().filter((l) => /"tool":"read"/.test(l))
  check('★★ memory_read 真读一次 → 计一次 read', readLines.length === 1, String(readLines.length))
  const brief = mem.memoryBriefing('p1', 5)
  const briefLines = linesOf().filter((l) => /"tool":"briefing"/.test(l))
  check('★★ memory_briefing 带入 → 计一次 briefing', brief.ok !== false && briefLines.length === 1,
    JSON.stringify({ returned: brief.returned, lines: briefLines.length }))
  const due1 = mem.memoryReviewDue()
  check('★★ 180 天没真用到 → 出现在待复核（含旧条目）',
    due1.ok === true && due1.days === 180 && due1.items.some((x) => x.id === oldEntry.id),
    JSON.stringify({ days: due1.days, due: due1.due, ids: due1.items.map((x) => x.id).slice(0, 5) }))
  check('★★ 有真使用的条目不算 180 天没真用', !due1.items.some((x) => x.id === usageEntry.id),
    JSON.stringify(due1.items.map((x) => x.id).slice(0, 8)))
  const renew = mem.renewMemoryReview(oldEntry.file)
  check('★★ 续期成功', renew.ok === true, JSON.stringify(renew))
  const due2 = mem.memoryReviewDue()
  check('★★ 续期后不再出现在待复核', !due2.items.some((x) => x.id === oldEntry.id),
    JSON.stringify(due2.items.map((x) => x.id).slice(0, 5)))
  const oldReject = mem.createMemory({
    type: '教训', claim: '旧条目二：到期后由用户驳回', evidence: '这条用于验证到期驳回。', source: 'e2e 复核',
    why: '不记会忘记复核老条目', project: 'p-due', time: '2025-01-01T00:00:00+08:00',
  })
  const rj = mem.setMemoryStatus(oldReject.file, '已撤销', '待复核到期', '不值得记')
  check('★★ 待复核一键驳回（记原因，不删文件）', rj.ok === true
    && fs.existsSync(path.join(tmp, oldReject.file))
    && /^状态: 已撤销$/m.test(fs.readFileSync(path.join(tmp, oldReject.file), 'utf-8'))
    && /^驳回原因: 不值得记$/m.test(fs.readFileSync(path.join(tmp, oldReject.file), 'utf-8')),
    JSON.stringify(rj))

  // ══ ④ 存量分组（临时夹具）═══════════════════════════════════════
  console.log('\n== ④ 存量清理：四组不重不漏；确认前不改状态；可回退 ==')
  const cleanRoot = freshRoot('fc-mem-clean-')
  fs.mkdirSync(path.join(cleanRoot, 'memory', 'claims'), { recursive: true })
  const put = (id, text) => fs.writeFileSync(path.join(cleanRoot, 'memory', 'claims', `${id}.md`), text, 'utf-8')
  put('mem-c-obv', rawEntry('mem-c-obv', {
    type: '教训', claim: '测试记忆：占位条目', evidence: '太短', time: '2025-01-01T00:00:00+08:00',
  }))
  put('mem-c-dup-a', rawEntry('mem-c-dup-a', {
    type: '教训', claim: '界面改完必须真截图并自己看过，不能只跑断言说好了', evidence: '夹具证据 A，足够长的原文。',
    time: '2025-02-01T00:00:00+08:00',
  }))
  put('mem-c-dup-b', rawEntry('mem-c-dup-b', {
    type: '教训', claim: '界面改完必须截图并自己看过，只跑断言不算改完', evidence: '夹具证据 B，足够长的原文。',
    time: '2025-02-02T00:00:00+08:00',
  }))
  put('mem-c-keep', rawEntry('mem-c-keep', {
    type: '纪律', claim: '钉住的红线：不要按进程名批量杀浏览器', evidence: '夹具保留证据，足够长的原文。',
    pinned: true, why: '不记会误杀用户窗口', project: '跨项目', time: '2025-03-01T00:00:00+08:00',
  }))
  put('mem-c-review', rawEntry('mem-c-review', {
    type: '事实', claim: '待核旧条目：缺为什么值得记', evidence: '夹具待核证据，足够长的原文。',
    time: '2025-04-01T00:00:00+08:00',
  }))
  put('mem-c-revoked', rawEntry('mem-c-revoked', {
    type: '教训', claim: '已撤销原样保留', evidence: '夹具已撤销证据，足够长的原文。',
    status: '已撤销', rejectReason: '常识', approvalNote: '原驳回理由原样保留', time: '2025-05-01T00:00:00+08:00',
  }))
  data.setDataDir(cleanRoot)
  const beforeBytes = new Map(fs.readdirSync(path.join(cleanRoot, 'memory', 'claims')).map((n) => [
    n, fs.readFileSync(path.join(cleanRoot, 'memory', 'claims', n)),
  ]))
  const plan0 = mem.memoryCleanupPlan()
  const groupKeys = ['obvious', 'duplicate', 'review', 'keep']
  const gcount = groupKeys.reduce((n, k) => n + Number(plan0.groups[k]?.count || 0), 0)
  const allIds = groupKeys.flatMap((k) => (plan0.groups[k]?.items || []).map((x) => x.id))
  check('★★ 四组相加 = 有效条数（5），且 id 不重不漏', plan0.effective === 5 && plan0.total === 5
    && gcount === 5 && new Set(allIds).size === 5,
    JSON.stringify({ effective: plan0.effective, total: plan0.total, gcount, ids: allIds }))
  check('★★ 55 条已撤销原样保留（临时夹具里 1 条不参与分组）', plan0.revokedTotal === 1
    && !allIds.includes('mem-c-revoked'), JSON.stringify({ revoked: plan0.revokedTotal }))
  check('★★ 未确认前不改任何状态（全部文件逐字节不变）',
    [...beforeBytes.entries()].every(([n, b]) => fs.readFileSync(path.join(cleanRoot, 'memory', 'claims', n)).equals(b)),
    'files changed')
  check('★ 明显该撤 1 / 重复可合并 2 / 保留 1 / 待核 1',
    plan0.groups.obvious.count === 1 && plan0.groups.duplicate.count === 2
      && plan0.groups.keep.count === 1 && plan0.groups.review.count === 1,
    JSON.stringify({ o: plan0.groups.obvious.count, d: plan0.groups.duplicate.count, k: plan0.groups.keep.count, r: plan0.groups.review.count }))

  const apObv = mem.applyMemoryCleanup('obvious')
  check('★★ 确认明显该撤 → 只撤这一组', apObv.ok === true && apObv.changed === 1
    && /^状态: 已撤销$/m.test(fs.readFileSync(path.join(cleanRoot, 'memory', 'claims', 'mem-c-obv.md'), 'utf-8'))
    && /^状态: 有效$/m.test(fs.readFileSync(path.join(cleanRoot, 'memory', 'claims', 'mem-c-dup-a.md'), 'utf-8')),
    JSON.stringify(apObv))
  const unObv = mem.undoMemoryCleanup(apObv.batchId)
  check('★★ 回退明显该撤批次 → 文件还原', unObv.ok === true
    && [...beforeBytes.entries()].every(([n, b]) => n === 'mem-c-revoked.md' || fs.readFileSync(path.join(cleanRoot, 'memory', 'claims', n)).equals(b)),
    JSON.stringify(unObv))
  const apDup = mem.applyMemoryCleanup('duplicate')
  check('★★ 确认重复可合并 → 合并一组并保留最长原句', apDup.ok === true && apDup.clusters === 1
    && apDup.changed === 1 && fs.existsSync(path.join(cleanRoot, 'memory', 'merged.jsonl')),
    JSON.stringify(apDup))
  const unDup = mem.undoMemoryCleanup(apDup.batchId)
  check('★★ 回退重复合并批次 → 两条都回到有效', unDup.ok === true
    && /^状态: 有效$/m.test(fs.readFileSync(path.join(cleanRoot, 'memory', 'claims', 'mem-c-dup-a.md'), 'utf-8'))
    && /^状态: 有效$/m.test(fs.readFileSync(path.join(cleanRoot, 'memory', 'claims', 'mem-c-dup-b.md'), 'utf-8')),
    JSON.stringify(unDup))

  // ══ ⑤ 真数据 595 / 55 只读核对 ══════════════════════════════════
  console.log('\n== ⑤ 真数据：595 条有效分组不重不漏；55 条已撤销原样保留 ==')
  const realClaims = path.join(REPO, 'memory', 'claims')
  const revokedBefore = new Map()
  for (const n of fs.readdirSync(realClaims)) {
    if (!n.endsWith('.md')) continue
    const t = fs.readFileSync(path.join(realClaims, n), 'utf-8')
    if (/^状态: 已撤销$/m.test(t)) revokedBefore.set(n, Buffer.from(t, 'utf8'))
  }
  data.setDataDir(REPO)
  const realPlan = mem.memoryCleanupPlan()
  const realIds = groupKeys.flatMap((k) => (realPlan.groups[k]?.items || []).map((x) => x.id))
  const realSum = groupKeys.reduce((n, k) => n + Number(realPlan.groups[k]?.count || 0), 0)
  check('★★ 真数据有效 595 / 已撤销 55', realPlan.effective === 595 && realPlan.revokedTotal === 55,
    JSON.stringify({ effective: realPlan.effective, revoked: realPlan.revokedTotal }))
  check('★★ 595 条四组不重不漏', realSum === 595 && realIds.length === 595 && new Set(realIds).size === 595
    && realPlan.total === 595,
    JSON.stringify({ sum: realSum, ids: realIds.length, unique: new Set(realIds).size, total: realPlan.total,
      groups: Object.fromEntries(groupKeys.map((k) => [k, realPlan.groups[k]?.count])) }))
  const revokedAfter = []
  for (const n of revokedBefore.keys()) {
    const now = fs.readFileSync(path.join(realClaims, n))
    if (!now.equals(revokedBefore.get(n))) revokedAfter.push(n)
  }
  check('★★ 55 条已撤销原样保留（逐字节未动）', revokedBefore.size === 55 && revokedAfter.length === 0,
    JSON.stringify({ count: revokedBefore.size, changed: revokedAfter.slice(0, 3) }))
  console.log('  分组数：' + JSON.stringify(Object.fromEntries(groupKeys.map((k) => [realPlan.groups[k].label, realPlan.groups[k].count]))))

  try { fs.rmSync(tmp, { recursive: true, force: true }) } catch { /* ignore */ }
  try { fs.rmSync(cleanRoot, { recursive: true, force: true }) } catch { /* ignore */ }
  try { fs.rmSync(ud, { recursive: true, force: true }) } catch { /* ignore */ }
}

main().then(() => {
  console.log(`\nRESULT ${pass} / ${fail}`)
  if (fail) {
    console.log('失败项：')
    for (const f of failures) console.log('  · ' + f)
    process.exit(1)
  }
}).catch((e) => {
  console.error('ERROR', e && (e.stack || e.message || e))
  process.exit(1)
})
