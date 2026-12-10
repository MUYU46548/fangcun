#!/usr/bin/env node
/**
 * 记忆质量三条判据（2026-11-29 · 记忆重制第三刀 C6）
 *
 * 这三条来自 `memory/README.md` 的硬规矩，不是新发明的：
 *   ① **一个文件只讲一件事** —— claim 不超 120 字，不许“另外 / 还有 / 第二 / 顺便 / 此外”；
 *   ② **claim 要能单独读懂** —— 不许“详见 / 见上文 / 如上 / 参见 / 见下”，必须有证据；
 *   ③ **不进版本控制** —— `memory/claims` 不许被 git 跟踪（规范 README 除外）。
 * 另加两条数据完整性：`来源` 必填、`## 证据` 不能空。
 *
 * 为什么带基线：库里已有几条旧账（2026-11-29 实测 4 条）。判据不能一上来全红，
 * 否则没人看；基线只记“已知待重写”，**新增违规一律红**。重写一条就从基线删一条
 * （`--update-baseline` 会丢掉已修复的旧条，让基线只减不增）。
 *
 * 用法：
 *   node scripts/test/check-memory-quality.cjs            # 判据（有新增违规 → 非零）
 *   node scripts/test/check-memory-quality.cjs --report   # 列出全部违规（含已知）
 *   node scripts/test/check-memory-quality.cjs --update-baseline
 *   node scripts/test/check-memory-quality.cjs --self-test
 */
const fs = require('fs')
const path = require('path')
const { execFileSync } = require('child_process')

const REPO = path.resolve(__dirname, '..', '..')
const CLAIMS = path.join(REPO, 'memory', 'claims')
const BASELINE = path.join(__dirname, 'memory-quality-baseline.json')
// 2026-12-10 用户拍板：**判据放宽到 200**（= 文档里的"硬上限"，`scripts/memory.py` 的 `CLAIM_HARD` 也是 200）。
// 原来的 120 是"目标值"（memory/README.md：「≤120 字（硬上限 200）」），拿目标值当硬闸 →
// agent 按工具描述写 ≤200、守卫按 120 判，五天漏了 9 条，而写入口一次都没拦。
// 现在两侧同一个数：目标仍是 120（提示语里说），**判据只认 200**。
const MAX_CLAIM = 200
const MULTI = /另外|还有一件事|第二件事|顺便|此外|再补一句/
const REF = /详见|见上文|如上所述|参见|见下/

function oneLine(s) {
  return String(s || '').replace(/\s+/g, ' ').trim()
}

/** 解析一条记忆的 claim / 来源 / 证据；只认 v2/v3 的 `## 记忆` / `## 证据` 段 */
function inspect(text) {
  const src = String(text || '')
  const srcMatch = src.match(/^来源:[ \t]*(.*)$/m)
  const claimMatch = src.match(/## 记忆\s*\n+([^\n]+)/)
  const evidenceMatch = src.match(/## 证据\s*\n+([\s\S]*?)(?=\n## |\s*$)/)
  return {
    claim: oneLine(claimMatch ? claimMatch[1] : ''),
    source: oneLine(srcMatch ? srcMatch[1] : ''),
    evidence: oneLine(evidenceMatch ? evidenceMatch[1] : ''),
  }
}

/** 返回违规原因数组（空 = 合规） */
function violationsOf(text) {
  const { claim, source, evidence } = inspect(text)
  const out = []
  if (!claim) out.push('no-claim')
  if (claim && claim.length > MAX_CLAIM) out.push('long')
  if (claim && MULTI.test(claim)) out.push('multi')
  if (claim && REF.test(claim)) out.push('ref')
  if (!source) out.push('no-source')
  if (!evidence) out.push('no-evidence')
  return out
}

function auditDir(dir) {
  const rows = []
  let names = []
  try { names = fs.readdirSync(dir).filter((n) => n.endsWith('.md')).sort() } catch { return rows }
  for (const name of names) {
    let text = ''
    try { text = fs.readFileSync(path.join(dir, name), 'utf-8') } catch { continue }
    const reasons = violationsOf(text)
    if (reasons.length) rows.push({ file: name, reasons })
  }
  return rows
}

function loadBaseline() {
  try {
    const data = JSON.parse(fs.readFileSync(BASELINE, 'utf-8'))
    return data && typeof data.allow === 'object' ? data.allow : {}
  } catch { return {} }
}

function newViolations(found, allow) {
  const out = []
  for (const row of found) {
    const known = new Set(Array.isArray(allow[row.file]) ? allow[row.file] : [])
    const reasons = row.reasons.filter((r) => !known.has(r))
    if (reasons.length) out.push({ file: row.file, reasons })
  }
  return out
}

function gitTrackedMemory() {
  try {
    const out = execFileSync('git', ['-C', REPO, 'ls-files', 'memory'], {
      encoding: 'utf-8', stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true,
    }).trim()
    return out ? out.split(/\r?\n/).filter(Boolean) : []
  } catch { return [] }
}

function selfTest() {
  const os = require('os')
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'fc-mem-quality-'))
  const write = (name, text) => fs.writeFileSync(path.join(tmp, name), text, 'utf-8')
  const wrap = (claim, source = '来源', evidence = '原文') =>
    `---\n状态: 有效\n来源: ${source}\n---\n## 记忆\n\n${claim}\n\n## 证据\n\n${evidence}\n`
  write('ok.md', wrap('一句话说清一条事实'))
  write('long.md', wrap('这'.repeat(MAX_CLAIM + 1)))
  write('multi.md', wrap('第一件事；另外还有第二件事'))
  write('ref.md', wrap('详见另一条记忆'))
  write('nosrc.md', wrap('没有来源', ''))
  write('noev.md', wrap('没有证据', '来源', ''))
  const found = auditDir(tmp)
  const by = Object.fromEntries(found.map((x) => [x.file, x.reasons]))
  const checks = [
    ['合规条目不报', !by['ok.md']],
    ['超长 → long', (by['long.md'] || []).includes('long')],
    ['多主题 → multi', (by['multi.md'] || []).includes('multi')],
    ['指代 → ref', (by['ref.md'] || []).includes('ref')],
    ['缺来源 → no-source', (by['nosrc.md'] || []).includes('no-source')],
    ['缺证据 → no-evidence', (by['noev.md'] || []).includes('no-evidence')],
  ]
  // 基线：已知 long 不报新增；同一文件多一个 multi → 报
  const allow = { 'long.md': ['long'] }
  const fresh = newViolations(found, allow)
  checks.push(['基线内的不报新增', !fresh.some((x) => x.file === 'long.md')])
  const found2 = found.map((x) => x.file === 'long.md' ? { ...x, reasons: ['long', 'multi'] } : x)
  checks.push(['基线外的新原因要报', newViolations(found2, allow).some((x) => x.file === 'long.md' && x.reasons.includes('multi'))])
  fs.rmSync(tmp, { recursive: true, force: true })
  let pass = 0
  for (const [name, ok] of checks) {
    console.log((ok ? 'PASS  ' : 'FAIL  ') + name)
    if (ok) pass++
  }
  console.log(`\nSELF-TEST ${pass} / ${checks.length}`)
  process.exit(pass === checks.length ? 0 : 1)
}

function main() {
  if (process.argv.includes('--self-test')) return selfTest()
  const report = process.argv.includes('--report')
  const update = process.argv.includes('--update-baseline')
  const found = auditDir(CLAIMS)
  if (update) {
    const allow = {}
    for (const row of found) allow[row.file] = row.reasons
    fs.writeFileSync(BASELINE, JSON.stringify({
      note: '记忆质量已知旧账；只许变短。每重写一条就从这里删掉对应条目。',
      allow,
    }, null, 2) + '\n', 'utf-8')
    console.log(`已写基线：${found.length} 条待重写 → ${path.relative(REPO, BASELINE)}`)
    return 0
  }
  const allow = loadBaseline()
  const fresh = newViolations(found, allow)
  const tracked = gitTrackedMemory().filter((f) => /^memory\/(claims|lessons)\//.test(f))
  const ignoreOk = (() => {
    try {
      const ig = fs.readFileSync(path.join(REPO, '.gitignore'), 'utf-8')
      return /^memory\/\*$/m.test(ig) && /^!memory\/README\.md$/m.test(ig)
    } catch { return false }
  })()
  if (report) {
    for (const row of found) console.log(`${row.file}  → ${row.reasons.join(', ')}`)
  }
  console.log(`已知待重写：${found.length} 条（基线 ${Object.keys(allow).length} 条）；新增违规：${fresh.length} 条`)
  for (const row of fresh) console.log(`  ✗ ${row.file} → ${row.reasons.join(', ')}`)
  const ok = fresh.length === 0 && tracked.length === 0 && ignoreOk
  if (!ignoreOk) console.log('  ✗ .gitignore 不再保护 memory/*（第三条判据）')
  if (tracked.length) console.log('  ✗ memory/claims 或 lessons 被 git 跟踪：' + tracked.slice(0, 5).join(', '))
  const failCount = fresh.length + tracked.length + (ignoreOk ? 0 : 1)
  console.log(`\nRESULT ${failCount === 0 ? 1 : 0} / ${failCount}`)
  return ok ? 0 : 1
}

if (require.main === module) process.exit(main())
module.exports = { inspect, violationsOf, auditDir, newViolations, MAX_CLAIM }
