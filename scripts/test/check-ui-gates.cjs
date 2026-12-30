#!/usr/bin/env node
/**
 * check-ui-gates.cjs —— UI 闸门接线守卫（2026-12-30 · 卡 1230-ui-收尾第二批闸门接线-43a19b23）
 *
 * 要防的回归：规矩落在 `ui-audit.cjs --check` / `check-ui-icons.cjs` 里，
 * 但没人从统一入口调用它们 —— 于是下一轮照样长回 13px / 非控件 emoji。
 *
 * 本守卫做两件事：
 *   ① 静态核对接线：verify-ui.cjs 调 check-ui-gates；本文件真跑 ui-audit --check 与
 *      check-ui-icons；desktop/package.json 有 verify:ui / lint 脚本；界面规范提到入口；
 *      inventory-unfinished 的 GUARD_NAMES 含这两个新守卫；state-pack 的 --guards 会扫全部 check-*。
 *   ② 真跑这两道闸（不是只查源码里有字）：两条都必须退出 0。
 *   ③ 截图驱动源码守卫：FC_SHOT_THEME 分支末尾的 `await sleep(250);` 必须带分号 ——
 *      2026-12-30 实测少一个分号会让下一行的 `(` 变成调用 sleep 返回值，设置页深色永远打不开。
 *
 * 反例自证：把接线抽掉任意一处（假 bundle）→ auditWiring 必须报问题；真实仓库 → 无问题。
 */
const fs = require('fs')
const path = require('path')
const { spawnSync } = require('child_process')

const ROOT = path.resolve(__dirname, '..', '..')
const read = (rel) => {
  try { return fs.readFileSync(path.join(ROOT, rel), 'utf8') } catch { return '' }
}

let pass = 0
let fail = 0
function check(name, cond, detail = '') {
  if (cond) { pass++; console.log('PASS  ' + name); return }
  fail++; console.log('FAIL  ' + name + (detail ? '  → ' + detail : ''))
}

function parsePkg(src) {
  try { return JSON.parse(src) } catch { return { scripts: {} } }
}

/** 纯函数：静态接线核对。返回问题列表（空 = 接好）。 */
function auditWiring(b) {
  const issues = []
  const has = (s, re) => re.test(String(s || ''))
  const scripts = (b.pkg && b.pkg.scripts) || {}
  if (!has(b.runner, /check-ui-gates\.cjs/)) issues.push('verify-ui.cjs 没调用 check-ui-gates.cjs')
  if (!has(b.selfSrc, /scripts\/ui-audit\.cjs/)) issues.push('check-ui-gates.cjs 没调用 ui-audit.cjs')
  if (!has(b.selfSrc, /--check/)) issues.push('check-ui-gates.cjs 没给 ui-audit 加 --check')
  if (!has(b.selfSrc, /scripts\/test\/check-ui-icons\.cjs/)) issues.push('check-ui-gates.cjs 没调用 check-ui-icons.cjs')
  if (!scripts['verify:ui']) issues.push('desktop/package.json 缺 verify:ui 脚本')
  else if (!/verify-ui\.cjs/.test(String(scripts['verify:ui']))) issues.push('verify:ui 没指向 verify-ui.cjs')
  if (!scripts.lint) issues.push('desktop/package.json 缺 lint 脚本')
  if (!has(b.spec, /verify-ui\.cjs/)) issues.push('docs/界面规范.md 没写统一 UI 守卫入口')
  if (!has(b.inventory, /"check-ui-gates"/)) issues.push('inventory-unfinished.py 的 GUARD_NAMES 没登记 check-ui-gates')
  if (!has(b.inventory, /"check-ui-icons"/)) issues.push('inventory-unfinished.py 的 GUARD_NAMES 没登记 check-ui-icons')
  if (!has(b.statePack, /startswith\('check-'\)/)) issues.push('state-pack.py 的 --guards 不再扫 check-*（新守卫会漏跑）')
  return issues
}

const pkgSrc = read('desktop/package.json')
const bundle = {
  runner: read('scripts/test/verify-ui.cjs'),
  selfSrc: read('scripts/test/check-ui-gates.cjs'),
  pkg: parsePkg(pkgSrc),
  spec: read('docs/界面规范.md'),
  inventory: read('scripts/inventory-unfinished.py'),
  statePack: read('scripts/state-pack.py'),
}

/** 纯函数：截图驱动里改主题那一段必须写完整语句（末尾分号不能少）。 */
function themeBranchTerminated(src) {
  return /THEME_SHOT \? `document\.documentElement\.dataset\.theme = \$\{JSON\.stringify\(THEME_SHOT\)\}; await sleep\(250\);/m.test(String(src || ''))
}
const shotDriver = read('scripts/test/e2e-renderer-web.cjs')
check('反例：FC_SHOT_THEME 分支漏分号必须被检出',
  !themeBranchTerminated(shotDriver.replace('await sleep(250);`', 'await sleep(250)`')),
  '')
check('截图驱动 FC_SHOT_THEME 分支以 await sleep(250); 收尾（防 ASI 把下一行当调用）',
  themeBranchTerminated(shotDriver),
  'scripts/test/e2e-renderer-web.cjs 的 THEME_SHOT 分支末尾缺分号')

// ── 反例自证：接线少一处就必须报错 ─────────────────────────────
const fakeMissingRunner = { ...bundle, runner: bundle.runner.replace(/check-ui-gates\.cjs/g, 'nothing.cjs') }
check('反例：verify-ui 漏调 check-ui-gates 必须被检出', auditWiring(fakeMissingRunner).some((x) => x.includes('check-ui-gates')))
const fakeMissingPkg = { ...bundle, pkg: { scripts: { ...bundle.pkg.scripts, 'verify:ui': '' } } }
check('反例：package.json 漏 verify:ui 必须被检出', auditWiring(fakeMissingPkg).some((x) => x.includes('verify:ui')))
const fakeMissingAudit = { ...bundle, selfSrc: bundle.selfSrc.replace(/scripts\/ui-audit\.cjs/g, 'scripts\/nothing.cjs') }
check('反例：漏调 ui-audit --check 必须被检出', auditWiring(fakeMissingAudit).some((x) => x.includes('ui-audit')))

const issues = auditWiring(bundle)
check('接线完整：verify-ui → check-ui-gates → ui-audit --check + check-ui-icons，且 package 脚本 / 规范 / 盘点表都在', issues.length === 0, issues.join('；'))

// ── 真跑两道闸 ────────────────────────────────────────────────
for (const [name, argv] of [
  ['ui-audit --check', ['scripts/ui-audit.cjs', '--check']],
  ['check-ui-icons', ['scripts/test/check-ui-icons.cjs']],
]) {
  const r = spawnSync(process.execPath, argv, { cwd: ROOT, encoding: 'utf8', timeout: 180000, windowsHide: true })
  const out = String(r.stdout || '')
  const tail = (out.split(/\r?\n/).filter((l) => /RESULT|OK\s|FAIL/.test(l)).pop() || '').trim()
  check(`真跑并通过：${name}`, r.status === 0, `exit=${r.status} ${tail}`.trim())
}

console.log('')
console.log(`RESULT ${pass} / ${fail}`)
process.exit(fail ? 1 : 0)
