#!/usr/bin/env node
/**
 * 启动时自动检查更新（2026-11-28）
 *
 * 暮雨：「启动时自动检查更新要做，而且必须可以在设置里关闭（默认开启）。」
 *
 * 这一套钉四件事：
 *   ① 判定只有一份（`shared/updateBoot.autoCheckDecision`），三条语义可机检：
 *      **默认开** / 只有显式 false 才关 / **开发态不查**（electron-updater 只在打包态可用）；
 *   ② 主进程真接上了：启动延迟调 `checkForUpdates()`，且 Promise 被接住（不造 unhandledRejection）；
 *   ③ 设置里有关闭开关，读写的是**同一个键** `autoCheckUpdate`；
 *   ④ 免责声明同步改了 —— 默认联网查版本这件事必须写在“联网只发生在这些情况”里，
 *      否则就是“功能做了、隐私声明还是旧的”。
 *
 * 运行：node scripts/test/e2e-update-autocheck.cjs
 */
const fs = require('fs')
const path = require('path')

const REPO = path.resolve(__dirname, '..', '..')
const DIST = path.join(REPO, 'desktop', 'dist')
const SRC = path.join(REPO, 'desktop', 'src')

let pass = 0, fail = 0
const failures = []
function check(name, cond, detail = '') {
  if (cond) { pass++; console.log(`PASS  ${name}`) }
  else { fail++; failures.push(`${name}${detail ? ' :: ' + detail : ''}`); console.log(`FAIL  ${name}${detail ? '  → ' + detail : ''}`) }
  return !!cond
}

const bootJs = path.join(DIST, 'shared', 'updateBoot.js')
if (!fs.existsSync(bootJs)) {
  console.log('FAIL  编译产物存在（先 cd desktop && npm run build）  → ' + bootJs)
  console.log('RESULT 0 / 1')
  process.exit(1)
}
const { autoCheckDecision } = require(bootJs)

console.log('== ① 判定口径（默认开 / 能关 / 开发态不查）==')
check('★★ 偏好里没有这个键 = 开（默认开启）', autoCheckDecision(undefined, true) === 'check')
check('★ 明确 true = 开', autoCheckDecision(true, true) === 'check')
check('★★ 只有明确 false 才关', autoCheckDecision(false, true) === 'off')
check('★ 坏值不当成“关”（字符串 "false" / 0 / null 都按开 —— 脏偏好不能让人以为在收更新）',
  autoCheckDecision('false', true) === 'check'
  && autoCheckDecision(0, true) === 'check'
  && autoCheckDecision(null, true) === 'check')
check('★★ 开发态一律不查（electron-updater 只在打包态可用）', autoCheckDecision(true, false) === 'dev')
check('★ 开发态即使偏好是 false 也报 dev（两个理由不许混成一个）', autoCheckDecision(false, false) === 'dev')

console.log('\n== ② 主进程真接上了（不是只写了个函数没人调）==')
const updater = fs.readFileSync(path.join(SRC, 'main', 'updater.ts'), 'utf-8')
check('★★ initUpdater 读的是 autoCheckUpdate 这个键',
  /getPref\(\s*'autoCheckUpdate'\s*\)/.test(updater))
check('★★ 判定走 autoCheckDecision（不在主进程再写一遍 if）',
  /autoCheckDecision\(/.test(updater))
check('★★ 自动检查是延迟触发（不跟建窗/托盘抢启动瞬间）', /setTimeout\(/.test(updater))
check('★ 真调用 checkForUpdates()', /checkForUpdates\(\)/.test(updater))
check('★★ 检查更新的 Promise 被接住（历史坑：直接丢弃会多一条 unhandledRejection）',
  /void autoUpdater\.checkForUpdates\(\)\.catch\(/.test(updater))
check('★ 开发态跳过要落日志（否则“为什么我这边不提示更新”永远查不出是 dev 态）',
  /开发态/.test(updater) && /log\.info\(/.test(updater))
check('★★ 启动自动检查失败要安静（error 事件带 auto 标记，不弹 toast）',
  /auto:\s*true|auto,\s*$/m.test(updater) && /checkOrigin === 'boot'/.test(updater))
check('★ 手动检查失败仍然要说出来（auto=false 时渲染层照旧 toast）',
  (() => {
    const app = fs.readFileSync(path.join(SRC, 'renderer', 'App.vue'), 'utf-8')
    return /if \(!d\?\.auto\) showToast\('更新出错/.test(app)
  })(), '渲染层丢了 !d.auto 判断？')

console.log('\n== ③ 设置里有关闭开关（同一个键）==')
const gen = fs.readFileSync(path.join(SRC, 'renderer', 'components', 'settings', 'GeneralSettings.vue'), 'utf-8')
check('★★ 设置页有 autoCheckUpdate 开关', /autoCheckUpdate/.test(gen))
check('★★ 读写同一个键（缺省开：p?.autoCheckUpdate !== false）',
  /autoCheckUpdate\s*!==\s*false/.test(gen))
check('★★ 保存真走 prefs 桥（不是只改本地 ref）',
  /prefsSetMany\(\s*\{\s*autoCheckUpdate/.test(gen))
check('★ 开关在「版本与更新」这一节（用户找得到的地方）', /启动时自动检查更新/.test(gen))

console.log('\n== ④ 免责声明同步（默认联网查版本必须披露）==')
const disc = fs.readFileSync(path.join(SRC, 'renderer', 'disclaimer.ts'), 'utf-8')
check('★★ 声明里写了“启动时自动检查更新”和“默认开启”',
  /启动时自动检查更新/.test(disc) && /默认开启/.test(disc))
check('★★ 声明里写了可以在哪里关',
  /设置.*通用.*版本与更新/.test(disc))
check('★ 声明仍写“只查版本、不自动下载”', /只查版本，不自动下载/.test(disc))

console.log('')
if (failures.length) { console.log('失败明细：'); failures.forEach((x) => console.log('  · ' + x)) }
console.log(`RESULT ${pass} / ${pass + fail}`)
process.exit(fail ? 1 : 0)
