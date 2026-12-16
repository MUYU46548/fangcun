#!/usr/bin/env node
/**
 * 现状包运行环境（2026-12-16 · 卡 ds-ed489b94）
 *
 * 断言：
 *   · state-pack.py 接受 --app-version / --app-exe，并把安装版 / 安装位置 / 安装文件修改时间写进现状包；
 *   · 没自报版本 / 路径时写“未提供 / 文件不存在”，不猜“已安装”；
 *   · 现有生成时间字段仍在。
 */
const fs = require('fs')
const os = require('os')
const path = require('path')
const { execFileSync } = require('child_process')

const REPO = path.resolve(__dirname, '../..')
const SCRIPT = path.join(REPO, 'scripts', 'state-pack.py')
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'fc-state-pack-'))

let pass = 0
let fail = 0
const failures = []
function check(name, cond, detail = '') {
  if (cond) { pass++; console.log(`PASS  ${name}`) }
  else { fail++; failures.push(`${name}${detail ? ' :: ' + detail : ''}`); console.log(`FAIL  ${name}  → ${detail}`) }
}

function run(statePackArgs, outName) {
  const out = path.join(TMP, outName)
  execFileSync('python', [
    SCRIPT, '--project', 'demo', '--repo', TMP, '--data', TMP, '--out', out,
    ...statePackArgs,
  ], { cwd: REPO, stdio: 'ignore', timeout: 60000 })
  return fs.readFileSync(out, 'utf8')
}

try {
  const withEnv = run([
    '--app-version', '9.9.9',
    '--app-exe', process.execPath,
  ], 'with.md')
  check('现状包写方寸安装版版本', /方寸安装版：9\.9\.9/.test(withEnv), withEnv.slice(0, 300))
  check('现状包写安装位置与安装文件修改时间',
    /安装位置：`.+`（文件修改时间 \d{4}-\d{2}-\d{2} \d{2}:\d{2}）/.test(withEnv), withEnv.slice(0, 500))
  check('现状包仍带生成时间 / 代码事实段', /生成于 \d{4}-\d{2}-\d{2} \d{2}:\d{2}/.test(withEnv) && /## 1\. 代码事实/.test(withEnv))

  const noEnv = run([], 'without.md')
  check('没自报安装版 → 写“未提供”，不猜已装 / 未装', /方寸安装版：未提供（应用没自报版本；不要写“已装 \/ 还没装”）/.test(noEnv), noEnv.slice(0, 400))
  check('没自报安装位置 → 写“未提供”，不猜', /安装位置：未提供（不要猜）/.test(noEnv), noEnv.slice(0, 500))

  const missingExe = run(['--app-version', '9.9.9', '--app-exe', path.join(TMP, 'no-such-app.exe')], 'missing.md')
  check('给了不存在的可执行文件 → 明说“文件不存在”，不冒充已安装',
    /安装位置：`.+no-such-app\.exe`（文件不存在——不要写“已安装”）/.test(missingExe), missingExe.slice(0, 500))
} catch (e) {
  fail++
  failures.push(`脚本自身异常 :: ${e && e.stack ? e.stack : e}`)
  console.log(`FAIL  脚本自身异常 :: ${e && e.message ? e.message : e}`)
} finally {
  try { fs.rmSync(TMP, { recursive: true, force: true }) } catch {}
}

console.log('')
if (failures.length) {
  console.log('失败明细：')
  failures.forEach((x) => console.log('  · ' + x))
}
console.log(`RESULT ${pass} / ${fail}`)
process.exit(fail === 0 ? 0 : 1)
