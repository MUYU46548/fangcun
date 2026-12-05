#!/usr/bin/env node
/**
 * 「等你」审计（只读）· 2026-12-05 · 卡 `等你从证据算…bb7230c8`
 *
 * 为什么有它：agent 之前拿「任务状态=待审批」和自己的工具回执当现状，
 * 把用户已经点过的问卷/记忆/备忘又报成待办。这个脚本是 agent 报「等你」之前**必须**跑的入口：
 * 只认证据（approvedAt / 审批时间 / plan_memo_status / 验收状态），每条都带依据。
 *
 * 用法：
 *   node scripts/audit-pending.cjs          # 人读
 *   node scripts/audit-pending.cjs --json   # 机器读（agent 用这个）
 *   FC_DATA_DIR=<数据根> node scripts/audit-pending.cjs   # 审计别的数据根（测试用）
 *
 * 退出码：0 = 读全了；2 = 有类别读不到（读不到 ≠ 没有，必须说出来）。
 * 只读：不写任何文件、不改任何状态。
 */
const fs = require('fs')
const path = require('path')
const Module = require('module')

const REPO = path.resolve(__dirname, '..')
const DIST = path.join(REPO, 'desktop', 'dist')
const ART = path.join(DIST, 'main', 'services', 'pendingEvidence.js')

if (!fs.existsSync(ART)) {
  console.error('FAIL  编译产物不在，先 cd desktop && npm run build')
  process.exit(2)
}

// 数据层依赖 electron（app.getPath）——与 e2e 用同一个桩
const origResolve = Module._resolveFilename
Module._resolveFilename = function (request, ...rest) {
  if (request === 'electron') return path.join(REPO, 'scripts', 'test', 'electron-stub.cjs')
  return origResolve.call(this, request, ...rest)
}

const DATA = path.resolve(process.env.FC_DATA_DIR || REPO)
const data = require(path.join(DIST, 'main', 'data', 'index.js'))
data.setDataDir(DATA)

const { auditPendingEvidence } = require(ART)
const r = auditPendingEvidence()

if (process.argv.includes('--json')) {
  console.log(JSON.stringify(r, null, 2))
} else {
  console.log(`真正在等你的：${r.total} 条${r.ok ? '' : '（有读不到的类别，见下）'}`)
  const label = { memory: '记忆待批', deck: '问卷待答', memo: '规划备忘待读', review: '待你验收', decision: '决策待批', card: '卡待审批' }
  for (const [k, n] of Object.entries(r.byKind)) {
    if (n > 0) console.log(`  ${label[k]}：${n}`)
  }
  for (const it of r.items) {
    console.log(`  - [${it.kind}] ${it.title}（${it.id}）· 依据：${it.evidence}`)
  }
  if (r.error) console.log('读不到：' + r.error)
}
process.exit(r.ok ? 0 : 2)
