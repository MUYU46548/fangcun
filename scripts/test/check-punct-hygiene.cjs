/**
 * 新增文本禁直角引号（2026-12-11，用户第 30+ 次提）
 *
 * 用户原话：标点符号如果没有机制杀，每次必犯直角引号。
 * 所以不靠提醒：**只查本次新增的行**（git diff 新增 + 未跟踪新文件），
 * 出现直角引号就红；存量旧文本不追溯（一晚上改不完，也不是这次要的）。
 *
 * 用 Unicode 转义写正则，避免守卫自己的源码里出现要禁的字符。
 */
const { spawnSync } = require('child_process')
const fs = require('fs')
const path = require('path')

const ROOT = path.resolve(__dirname, '..', '..')
const BAD = /[\u300c\u300d]/
const hits = []

function checkLine(file, lineNo, text) {
  if (BAD.test(text)) hits.push(`${file}:${lineNo}: ${String(text).trim().slice(0, 160)}`)
}

function git(args) {
  const r = spawnSync('git', args, { cwd: ROOT, encoding: 'utf8', windowsHide: true })
  return { code: r.status, out: String(r.stdout || '') }
}

const diff = git(['diff', '--unified=0', '--no-color'])
if (diff.code === 0) {
  let file = ''
  for (const line of diff.out.split(/\r?\n/)) {
    if (line.startsWith('+++ b/')) { file = line.slice(6); continue }
    if (line.startsWith('+') && !line.startsWith('+++')) checkLine(file, 0, line.slice(1))
  }
} else {
  console.log('SKIP  git diff 读不到（不是 git 仓库？）')
  process.exit(0)
}

const others = git(['ls-files', '--others', '--exclude-standard'])
if (others.code === 0) {
  for (const rel of others.out.split(/\r?\n/).map((s) => s.trim()).filter(Boolean)) {
    if (/\.(png|jpg|jpeg|gif|webp|ico|zip|exe|asar|pdf|woff2?|ttf)$/i.test(rel)) continue
    let text = ''
    try { text = fs.readFileSync(path.join(ROOT, rel), 'utf8') } catch { continue }
    text.split(/\r?\n/).forEach((line, i) => checkLine(rel, i + 1, line))
  }
}

console.log('== 新增行直角引号闸 ==')
if (!hits.length) {
  console.log('PASS  本次新增文本没有直角引号')
  process.exit(0)
}
for (const h of hits.slice(0, 40)) console.log('FAIL  ' + h)
if (hits.length > 40) console.log(`… 另有 ${hits.length - 40} 处`)
console.log(`RESULT FAIL · ${hits.length} 处；请改成中文双引号`)
process.exit(1)
