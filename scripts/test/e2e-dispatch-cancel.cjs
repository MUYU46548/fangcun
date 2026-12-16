#!/usr/bin/env node
/**
 * 撤回队列里还没被取走的派单（2026-12-16 · 用户：“在队列里不能撤回，属于设计失误”）。
 *
 * 判据：
 *   ① 真队列文件能删，删完 listPendingDispatches 里立刻消失；
 *   ② 已经被取走（文件不在）→ 不冒充撤回成功（ok:false + gone:true）；
 *   ③ 路径穿越 / 队列外文件 / 没带方寸派单头的文件 → 一律拒绝且不删；
 *   ④ 删成功后走 notePrunedDispatch，观察器不会把它当成“被 DSH 取走”去把日志标进行中；
 *   ⑤ IPC / preload / 日志页三个接线都在（否则按钮点不到主进程；只看单测会假绿）。
 *
 * 运行：node scripts/test/e2e-dispatch-cancel.cjs
 */
const fs = require('fs')
const os = require('os')
const path = require('path')

const REPO = path.resolve(__dirname, '..', '..')
const ART = path.join(REPO, 'desktop', 'dist', 'main', 'services', 'dispatchPending.js')
const TAKEOVER = path.join(REPO, 'desktop', 'dist', 'main', 'services', 'dispatchTakeover.js')

let pass = 0, fail = 0
const failures = []
function check(name, cond, detail = '') {
  if (cond) { pass++; console.log('PASS  ' + name) }
  else { fail++; failures.push(`${name}${detail ? ' :: ' + detail : ''}`); console.log(`FAIL  ${name}   → ${detail}`) }
  return !!cond
}

if (!fs.existsSync(ART) || !fs.existsSync(TAKEOVER)) {
  console.log('FAIL  编译产物不存在（先 cd desktop && npm run build） → ' + ART)
  console.log('RESULT 0 / 1')
  process.exit(1)
}
const { cancelPendingDispatch, listPendingDispatches } = require(ART)
const T = require(TAKEOVER)

function tmpDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'fc-dispatch-cancel-'))
}

function dispatchText(opts = {}) {
  return [
    '<!-- fangcun-dispatch v1',
    'project: demo',
    'projectName: 演示',
    'at: 2026-12-16T10:00:00.000Z',
    'kind: plan',
    'source: gui',
    'logId: log-cancel-1',
    'nonce: n1',
    'sig: s1',
    'chars: 12',
    'missing: ',
    '-->',
    '',
    opts.body || '任务书正文',
  ].join('\n')
}

console.log('== ① 撤回队列里一份真实派单：删掉、列表消失 ==')
{
  const dir = tmpDir()
  const name = 'dispatch-demo-20261216100000.md'
  const p = path.join(dir, name)
  fs.writeFileSync(p, dispatchText(), 'utf8')
  const before = listPendingDispatches(Date.parse('2026-12-16T10:05:00.000Z'), dir)
  check('★ 撤回前列表里有这一份', before.length === 1 && before[0].file === name, JSON.stringify(before))
  const r = cancelPendingDispatch(name, dir)
  check('★★ 撤回成功，返回文件名', r.ok === true && r.file === name, JSON.stringify(r))
  check('★★ 文件从队列目录删掉', !fs.existsSync(p))
  check('★★ 撤回后列表立刻为空（状态源是文件本身，不靠另存表）',
    listPendingDispatches(Date.parse('2026-12-16T10:05:00.000Z'), dir).length === 0)
  fs.rmSync(dir, { recursive: true, force: true })
}

console.log('\n== ② 已被取走 / 不存在 → 不冒充撤回成功 ==')
{
  const dir = tmpDir()
  const r = cancelPendingDispatch('dispatch-demo-20261216100000.md', dir)
  check('★★ 文件不在 → ok:false 且 gone:true', r.ok === false && r.gone === true, JSON.stringify(r))
  check('★ 说明不是“已撤回”而是“已经不在队列里”', /不在队列里/.test(String(r.error || '')), String(r.error || ''))
  const r2 = cancelPendingDispatch('dispatch-demo-20261216100000.md', dir)
  check('★ 再撤回一次仍不抛、不假装成功', r2.ok === false && r2.gone === true, JSON.stringify(r2))
  fs.rmSync(dir, { recursive: true, force: true })
}

console.log('\n== ③ 只许删队列里的方寸派单：路径 / 子目录 / 无头文件全部拒绝 ==')
{
  const root = tmpDir()
  const dir = path.join(root, 'queue')
  fs.mkdirSync(path.join(dir, 'sub'), { recursive: true })
  const outside = path.join(root, 'dispatch-outside.md')
  const insideSub = path.join(dir, 'sub', 'dispatch-inside.md')
  const noHeader = path.join(dir, 'dispatch-nohdr.md')
  const readme = path.join(dir, 'README.md')
  fs.writeFileSync(outside, dispatchText(), 'utf8')
  fs.writeFileSync(insideSub, dispatchText(), 'utf8')
  fs.writeFileSync(noHeader, '手放的、没有方寸派单头\n', 'utf8')
  fs.writeFileSync(readme, '# 说明\n', 'utf8')
  check('★ 队列外文件（目录穿越）拒绝', cancelPendingDispatch('../dispatch-outside.md', dir).ok === false)
  check('★ 队列外文件（绝对路径）拒绝', cancelPendingDispatch(outside, dir).ok === false)
  check('★ 子目录里的文件拒绝（不许当队列表）', cancelPendingDispatch('sub/dispatch-inside.md', dir).ok === false)
  check('★ README.md 拒绝', cancelPendingDispatch('README.md', dir).ok === false)
  const nh = cancelPendingDispatch('dispatch-nohdr.md', dir)
  check('★★ 没带方寸派单头的文件拒绝，且不删', nh.ok === false && fs.existsSync(noHeader), JSON.stringify(nh))
  check('★★ 上列被拒的文件一个都没被删',
    fs.existsSync(outside) && fs.existsSync(insideSub) && fs.existsSync(noHeader) && fs.existsSync(readme))
  fs.rmSync(root, { recursive: true, force: true })
}

console.log('\n== ④ 撤回不是被取走：观察器不把对应日志标进行中 ==')
{
  const dir = tmpDir()
  const name = 'dispatch-demo-20261216100000.md'
  fs.writeFileSync(path.join(dir, name), dispatchText(), 'utf8')
  T.resetTakeoverState()
  const rows = listPendingDispatches(Date.now(), dir).map((x) => ({ file: x.file, logId: x.logId }))
  check('★ 观察器先看到这一份', T.observePendingTakeover(rows).length === 0)
  const r = cancelPendingDispatch(name, dir)
  check('★ 真实撤回成功', r.ok === true, JSON.stringify(r))
  T.notePrunedDispatch(r.file)
  const after = listPendingDispatches(Date.now(), dir).map((x) => ({ file: x.file, logId: x.logId }))
  check('★★ 撤回登记后，观察器返回空（不是被取走 → 不标进行中）',
    T.observePendingTakeover(after).length === 0)
  T.resetTakeoverState()
  fs.rmSync(dir, { recursive: true, force: true })
}

console.log('\n== ⑤ 接线：IPC / preload / 日志页（不能只单测函数）==')
{
  const ipc = fs.readFileSync(path.join(REPO, 'desktop', 'src', 'main', 'ipc.ts'), 'utf8')
  check('★★ IPC 注册 dispatch:cancel 并调用 cancelPendingDispatch',
    /guardedHandle\('dispatch:cancel'[\s\S]{0,500}cancelPendingDispatch\(/.test(ipc))
  check('★★ 撤回成功后登记 notePrunedDispatch（否则会误标进行中）',
    /const r = cancelPendingDispatch\([\s\S]{0,160}if \(r\.ok && r\.file\) notePrunedDispatch\(r\.file\)/.test(ipc))
  const preload = fs.readFileSync(path.join(REPO, 'desktop', 'src', 'preload', 'index.ts'), 'utf8')
  check('★ preload 暴露 dispatchCancel → invoke dispatch:cancel',
    /dispatchCancel:[^\n]*ipcRenderer\.invoke\('dispatch:cancel'/.test(preload))
  const app = fs.readFileSync(path.join(REPO, 'desktop', 'src', 'renderer', 'App.vue'), 'utf8')
  check('★ App 撤回后立刻重读队列（不靠 8 秒轮询）',
    /async function cancelPendingDispatch\([\s\S]{0,900}await refreshPendingDispatches\(\)/.test(app))
  const logs = fs.readFileSync(path.join(REPO, 'desktop', 'src', 'renderer', 'views', 'LogsView.vue'), 'utf8')
  check('★★ 日志页每条排队派单都有撤回 → 确认撤回（二次确认）',
    /data-dispatch-cancel-confirm/.test(logs) && /data-dispatch-cancel=/.test(logs)
      && /ctl\.cancelPendingDispatch\(/.test(logs))
  const css = fs.readFileSync(path.join(REPO, 'desktop', 'src', 'renderer', 'styles', 'app.css'), 'utf8')
  check('★ 新排队条逐行用到的类都有样式（不裸文本）',
    ['dps-line', 'dps-items', 'dps-item', 'dps-item-main', 'dps-item-meta', 'dps-confirm-note']
      .every((c) => new RegExp('\\.' + c + '\\b').test(css)))
}

console.log('\nRESULT ' + pass + ' / ' + fail)
if (fail) { console.log('FAILURES:'); for (const f of failures) console.log('  - ' + f) }
process.exit(fail ? 1 : 0)
