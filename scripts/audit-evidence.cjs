#!/usr/bin/env node
/**
 * 「完成 = 证据存在」审计（只读）· 2026-12-05 · 卡 `项目记忆缺的是产物事实…8b256e2d`
 *
 * 为什么有它：司天 19 张完成卡引用的 56 个 commit 里，16 个在仓库里查不到。
 * 卡上写着「已完成 + 哈希」，没有任何东西去核过 —— 这就是"做过的东西还在没"没人知道的原因。
 *
 * 用法：
 *   node scripts/audit-evidence.cjs --project sitian
 *   node scripts/audit-evidence.cjs --all
 *   node scripts/audit-evidence.cjs --project sitian --json
 *
 * 只读：只跑 `git cat-file / rev-parse / status`，不写、不 checkout、不 stash。
 * 退出码：0 = 全部对得上（或没有可查的引用）；1 = 有查不到的 commit/文件，或读不到仓库。
 */
const fs = require('fs')
const path = require('path')
const Module = require('module')

const REPO = path.resolve(__dirname, '..')
const DIST = path.join(REPO, 'desktop', 'dist')
const ART = path.join(DIST, 'main', 'services', 'evidenceAudit.js')

if (!fs.existsSync(ART)) {
  console.error('FAIL  编译产物不在，先 cd desktop && npm run build')
  process.exit(2)
}

// 数据层依赖 electron（app.getPath）——与其它 e2e 用同一个桩
const origResolve = Module._resolveFilename
Module._resolveFilename = function (request, ...rest) {
  if (request === 'electron') return path.join(REPO, 'scripts', 'test', 'electron-stub.cjs')
  return origResolve.call(this, request, ...rest)
}
const DATA = path.resolve(process.env.FC_DATA_DIR || REPO)
const data = require(path.join(DIST, 'main', 'data', 'index.js'))
data.setDataDir(DATA)
const { auditProjectEvidence, auditAllProjects } = require(ART)

const args = process.argv.slice(2)
const json = args.includes('--json')
const all = args.includes('--all')
const pi = args.indexOf('--project')
const project = pi >= 0 ? String(args[pi + 1] || '') : ''

if (!all && !project) {
  console.error('用法：node scripts/audit-evidence.cjs --project <id> | --all [--json]')
  process.exit(2)
}

const rows = all ? auditAllProjects() : [auditProjectEvidence(project)]

if (json) {
  console.log(JSON.stringify(rows, null, 2))
} else {
  for (const r of rows) {
    console.log(`\n== ${r.project} ==`)
    if (r.error) console.log('  读不到：' + r.error)
    console.log(`  仓库：${r.repo || '(未登记)'} · 分支 ${r.branch || '?'} · 领先 main ${r.aheadMain ?? '?'} · 未提交 ${r.dirty ?? '?'}`)
    console.log(`  完成卡 ${r.completedCards} · 查 commit ${r.commitsChecked} / 文件 ${r.filesChecked}`)
    for (const m of r.missingCommits) console.log(`  ✗ commit 查不到：${m.hash}（卡 ${m.card || '?'}）`)
    for (const m of r.missingFiles) console.log(`  ✗ 文件查不到：${m.file}（卡 ${m.card || '?'}）`)
    if (!r.missingCommits.length && !r.missingFiles.length && !r.error) console.log('  ✓ 对得上')
  }
}

const bad = rows.filter((r) => r.error || r.missingCommits.length || r.missingFiles.length)
process.exit(bad.length ? 1 : 0)
