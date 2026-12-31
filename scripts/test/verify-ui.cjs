#!/usr/bin/env node
/**
 * 统一 UI 守卫入口（2026-12-30 · 卡 1230-ui-收尾第二批闸门接线-43a19b23）
 *
 * 为什么要有它：`scripts/ui-audit.cjs --check` 与 `scripts/test/check-ui-icons.cjs`
 * 以前只靠自己被手动调用 —— 规矩写了但没进门禁，下一轮照样长回 13px / 非控件 emoji。
 * 本入口把“界面相关守卫”串成一条可复跑的命令；`check-ui-gates.cjs` 会检查这条入口
 * 确实包含 ui-audit 与 check-ui-icons（并把这两条真跑一遍），防止以后脱线。
 *
 * 用法：
 *   node scripts/test/verify-ui.cjs             # 全部 UI 守卫（默认）
 *   node scripts/test/verify-ui.cjs --with-e2e  # 再加渲染层无头 e2e（较慢）
 *   cd desktop && npm run verify:ui             # 等价入口
 */
const path = require('path')
const { spawnSync } = require('child_process')

const ROOT = path.resolve(__dirname, '..', '..')
const withE2e = process.argv.includes('--with-e2e')

const STEPS = [
  // check-ui-gates 自己会跑 ui-audit --check 与 check-ui-icons，并核对接线在不在
  ['闸门接线（ui-audit --check + check-ui-icons）', ['scripts/test/check-ui-gates.cjs']],
  ['UI 基座', ['scripts/test/check-ui-base.cjs']],
  ['UI 令牌', ['scripts/test/check-ui-tokens.cjs']],
  ['主题对比度', ['scripts/test/check-themes.cjs']],
  ['按钮样式', ['scripts/test/check-button-styles.cjs']],
  ['按钮高度', ['scripts/test/check-button-heights.cjs']],
  ['无样式类名', ['scripts/test/check-undefined-classes.cjs']],
  ['界面文案', ['scripts/test/check-ui-copy.cjs']],
  ['UI 冻结基线', ['scripts/test/check-ui-freeze.cjs']],
  ['裸 button 登记理由', ['scripts/test/check-bare-button-reasons.cjs']],
  ['界面体检（逐视图几何）', ['scripts/test/e2e-ui-health.cjs']],
  ['截图覆盖审计（丑不自知）', ['scripts/test/check-shot-coverage.cjs']],
  ['付费动作真源（机制病）', ['scripts/test/check-paid-actions.cjs']],
  ['模板绑定', ['scripts/test/check-template-bindings.cjs']],
  ['前端 lint 账', ['scripts/test/check-fe-lint.cjs']],
  ['新增行标点', ['scripts/test/check-punct-hygiene.cjs']],
  ['源码编码', ['scripts/test/check-source-encoding.cjs']],
]
if (withE2e) STEPS.push(['渲染层无头 e2e', ['scripts/test/e2e-renderer-web.cjs']])

let pass = 0
let fail = 0
for (const [name, argv] of STEPS) {
  const r = spawnSync(process.execPath, argv, {
    cwd: ROOT,
    encoding: 'utf8',
    timeout: 300000,
    windowsHide: true,
  })
  const out = String(r.stdout || '')
  const err = String(r.stderr || '')
  const ok = r.status === 0
  const tail = (out.split(/\r?\n/).filter((l) => /RESULT|通过\s+\d+\s*\/|OK\s/.test(l)).pop() || '').trim()
  if (ok) {
    pass++
    console.log(`PASS  ${name}${tail ? '  —— ' + tail : ''}`)
  } else {
    fail++
    console.log(`FAIL  ${name}  (exit ${r.status === null ? 'timeout' : r.status})`)
    const lines = (out + '\n' + err).split(/\r?\n/).filter(Boolean)
    for (const l of lines.slice(-12)) console.log('      ' + l)
  }
}
console.log('')
console.log(`RESULT ${pass} / ${fail}`)
process.exit(fail ? 1 : 0)
