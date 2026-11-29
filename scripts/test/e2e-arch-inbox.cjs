#!/usr/bin/env node
/**
 * 架构图草稿收件箱（2026-11-29）
 *
 * 由来：暮雨「它跑的时候用户能关掉窗口去做其他事情吗？还是被硬控半小时？」
 * 事实：等待在主进程里轮询，窗口一关进程就没了；但 DSH 会话不停，草稿卡照样落进任务库。
 * 所以钱不会白花，缺的是"回来以后认出哪张卡是这次的草稿"。
 *
 * 这套钉住：
 *   ① 只认标题带 `[架构图草稿]` 的卡，别的卡不许进来；
 *   ② nonce 从标题里取，取不到就不收（不许拿一张来路不明的卡凑数）；
 *   ③ 收过的记进 `.dispatch-dsh/arch-adopted.json`，不再反复提醒；
 *   ④ 能按 nonce 取回卡正文（收草稿要用）；
 *   ⑤ 只读：列清单不改任务文件一个字节。
 */
const fs = require('fs')
const path = require('path')
const Module = require('module')
const { mkTmp } = require('./_tmp.cjs')

const REPO = path.resolve(__dirname, '..', '..')
const DIST = path.join(REPO, 'desktop', 'dist', 'main')

const TMP = mkTmp('arch-inbox-e2e-')
const DATA = path.join(TMP, 'data')
fs.mkdirSync(path.join(DATA, 'task-data'), { recursive: true })

const origResolve = Module._resolveFilename
Module._resolveFilename = function (request, ...rest) {
  if (request === 'electron') return path.join(REPO, 'scripts', 'test', 'electron-stub.cjs')
  return origResolve.call(this, request, ...rest)
}

function card(id, title, project, body) {
  return [
    '---',
    'id: ' + id,
    "标题: '" + String(title).replace(/'/g, "''") + "'",
    '项目: ' + project,
    '状态: 待审批',
    '优先级: 中',
    '创建: \'2026-11-29T10:00:00.000Z\'',
    '更新: \'2026-11-29T10:00:00.000Z\'',
    '阻塞: []',
    '---',
    body,
    '',
  ].join('\n')
}

fs.writeFileSync(path.join(DATA, 'task-data', 'draft.md'),
  card('draft', '[架构图草稿] arch-abc123', 'demo', '```json\n{"nodes":["a"]}\n```\n'), 'utf-8')
fs.writeFileSync(path.join(DATA, 'task-data', 'plain.md'),
  card('plain', '普通卡，不是草稿', 'demo', '正文'), 'utf-8')
fs.writeFileSync(path.join(DATA, 'task-data', 'noprefix.md'),
  card('noprefix', '架构图草稿（没方括号）arch-x', 'demo', '正文'), 'utf-8')

const data = require(path.join(DIST, 'data', 'index.js'))
data.setDataDir(DATA)
const inbox = require(path.join(DIST, 'services', 'archInbox.js'))

let PASS = 0
const FAILS = []
function check(name, cond, detail) {
  if (cond) { PASS++; console.log('PASS  ' + name) }
  else { FAILS.push(name); console.log('FAIL  ' + name + (detail ? '  [' + detail + ']' : '')) }
}
const rawDraft = () => fs.readFileSync(path.join(DATA, 'task-data', 'draft.md'), 'utf-8')
const before = rawDraft()

console.log('---- 1. nonce 解析 ----')
check('★ 从标题取 nonce', inbox.nonceOfTitle('[架构图草稿] arch-abc123') === 'arch-abc123')
check('★ 没有前缀 → 空串（不猜）', inbox.nonceOfTitle('架构图草稿（没方括号）arch-x') === '')
check('★ 带别的内容也只取第一个 token',
  inbox.nonceOfTitle('[架构图草稿] arch-abc123 附带说明') === 'arch-abc123')

console.log('\n---- 2. 列清单 ----')
{
  const r = inbox.listArchDrafts()
  check('★★ 只收标题带 [架构图草稿] 的卡', r.ok === true && r.items.length === 1, JSON.stringify(r.items))
  check('★ 项目字段跟着卡走', r.items[0] && r.items[0].project === 'demo', JSON.stringify(r.items[0]))
  check('★ 普通卡不会混进来', !r.items.some((x) => x.title.indexOf('普通卡') >= 0))
  check('★★ 列清单是只读的（任务文件逐字节没变）', rawDraft() === before)
}

console.log('\n---- 3. 取正文 ----')
check('★★ 按 nonce 取回卡正文（收草稿要用）',
  /"nodes"/.test(inbox.findDraftBodyByNonce('arch-abc123')))
check('★ 取不存在的 nonce → 空串', inbox.findDraftBodyByNonce('arch-nope') === '')

console.log('\n---- 4. 收过就不再提醒 ----')
{
  const w = inbox.markArchAdopted('arch-abc123')
  check('★ 标记已收', w.ok === true, JSON.stringify(w))
  const after = inbox.listArchDrafts()
  check('★★ 收过的草稿不再出现在清单里', after.items.length === 0, JSON.stringify(after.items))
  const markFile = path.join(DATA, '.dispatch-dsh', 'arch-adopted.json')
  check('★ 标记落在 .dispatch-dsh/arch-adopted.json', fs.existsSync(markFile) && /arch-abc123/.test(fs.readFileSync(markFile, 'utf-8')))
  check('★★ 标记不改任务文件（卡还在，只是"收了"）', rawDraft() === before)
  check('★ 非法 nonce → 拒', inbox.markArchAdopted('随便写的').ok === false)
}

try { fs.rmSync(TMP, { recursive: true, force: true }) } catch { /* noop */ }
console.log(`\nRESULT ${PASS} / ${FAILS.length}`)
if (FAILS.length) { console.log('FAILURES:'); FAILS.forEach((f) => console.log('  - ' + f)) }
process.exit(FAILS.length ? 1 : 0)
