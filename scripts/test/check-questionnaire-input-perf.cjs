#!/usr/bin/env node
/**
 * 问卷输入卡顿 · 回归守卫（2026-12-14 · 卡 `问卷页输入卡顿2026-11-25-第二-6b9a8d15`）
 *
 * 卡是 2026-11-25 报的“填长卷打字卡，今天第二次”。两条根因，都在 11-26/27 修掉了：
 *
 *   ① 渲染层：编辑框原来是 `v-model="editText"` —— 每敲一个字改一次 ref，
 *      于是整个 1500 行弹窗（题号导航 + 当前题 + 各种 computed）每字重渲染一次。
 *      修在 `cffe870`（2026-11-27）：非受控 textarea + `@input` 写普通变量 + 350ms 防抖落盘。
 *   ② 主进程：`questionnaire:saveAnswers` 每 350ms 调 `listDecks()` 全库扫描
 *      （每卷解析 + 每张卡引用计数 + 题库统计）。修在 `a6cbb06`（2026-11-26）：
 *      只 `getDeck(deck)`，且只在“这次刚答完”时扫一次通知。
 *
 * 这个守卫**不测毫秒**：这台机器上无头 Edge 的计时噪声大于卡里原写的 30ms 阈值，
 * 测出来也是假数。它钉的是两条根因**不许回来**，并用变异自测证明自己真能红：
 *   A. 编辑 textarea 不许有 `v-model`；必须 `@input="onEditInput"`；输入变量不许是 ref；必须有 350ms 防抖；
 *   B. `refreshDeckNotice` / `saveAnswers` 里不许出现 `listDecks(`（只许在 questionnaire:list 里）；
 *   C. 行为面：写 A 卷的答案，不许动 B/C 卷的文件（全库扫描会顺带读写它们）。
 *
 * 跑法：node scripts/test/check-questionnaire-input-perf.cjs
 */
const fs = require('fs')
const path = require('path')
const { mkTmp } = require('./_tmp.cjs')

const REPO = path.resolve(__dirname, '..', '..')
const DIST = path.join(REPO, 'desktop', 'dist', 'main')
const VUE_PATH = path.join(REPO, 'desktop', 'src', 'renderer', 'components', 'QuestionnaireModal.vue')
// 2026-12-15（卡 7703adbd 顺手收红）：22149a16 拆组件后，非受控 textarea 在 QnEditBox.vue，
// 防抖草稿变量在 composables/useQuestionnaire.ts —— 旧守卫只读 QuestionnaireModal.vue，停在了旧实现上。
const EDIT_PATH = path.join(REPO, 'desktop', 'src', 'renderer', 'components', 'QnEditBox.vue')
const USE_PATH = path.join(REPO, 'desktop', 'src', 'renderer', 'composables', 'useQuestionnaire.ts')
const IPC_PATH = path.join(REPO, 'desktop', 'src', 'main', 'questionnaire-ipc.ts')

let pass = 0
const failures = []
function check(name, cond, detail = '') {
  if (cond) { pass++; console.log('PASS  ' + name) }
  else { failures.push(name + (detail ? ' :: ' + detail : '')); console.log('FAIL  ' + name + (detail ? '  → ' + detail : '')) }
  return !!cond
}

// ── ① 渲染层：纯函数，便于变异自测 ────────────────────────────────────
function vueIssues(src, editSrc, useSrc) {
  const issues = []
  if (/v-model="editText"/.test(src)) issues.push('QuestionnaireModal 又绑了 v-model="editText"（每字触发整页重渲染）')
  const i = String(editSrc || '').indexOf('<textarea')
  if (i < 0) issues.push('QnEditBox 里找不到 <textarea>')
  else {
    const end = editSrc.indexOf('>', i)
    const tag = editSrc.slice(i, end + 1)
    if (/v-model=/.test(tag)) issues.push('编辑框又用了 v-model（每字触发整页重渲染）')
    if (!/ref="el"/.test(tag)) issues.push('编辑框没有 ref="el"（非受控初值填充靠它）')
    if (!/@input=/.test(tag)) issues.push('编辑框没有 @input（输入要落进非响应式草稿）')
  }
  if (!/el\.value = props\.seed/.test(String(editSrc || ''))) issues.push('找不到初值填充 el.value = props.seed')
  const use = String(useSrc || '')
  if (!/let editDraftText\s*=/.test(use)) issues.push('editDraftText 不再是普通变量（写成 ref 会退回每字重渲染）')
  if (/(?:const|let)\s+editDraftText\s*=\s*ref\(/.test(use)) issues.push('editDraftText 是 ref —— 输入不该过响应式')
  if (!/\},\s*350\)/.test(use)) issues.push('找不到 350ms 防抖落盘（settle: setTimeout(..., 350)）')
  return issues
}

// ── ② 主进程：保存路径里不许全库扫描 ──────────────────────────────────
function sliceFnBody(src, header) {
  const i = src.indexOf(header)
  if (i < 0) return ''
  // 函数体以两空格缩进的 `}` 收尾（本文件同一写法）
  const j = src.indexOf('\n  }', i + header.length)
  return src.slice(i, j < 0 ? src.length : j)
}

/** 检查代码前先去掉注释：11-26 的修复注释里就写着 `listDecks()`，不能把“解释”当“调用” */
function stripComments(s) {
  return String(s || '').replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '')
}

function ipcIssues(src) {
  const issues = []
  const notice = stripComments(sliceFnBody(src, 'function refreshDeckNotice('))
  if (!notice) issues.push('找不到 refreshDeckNotice（保存路径的通知收敛）')
  if (notice && /\blistDecks\s*\(/.test(notice)) {
    issues.push('refreshDeckNotice 里又出现 listDecks() —— 每 350ms 全库扫描，正是卡顿根因')
  }
  if (notice && !/getDeck\(/.test(notice)) issues.push('refreshDeckNotice 不再只读当前卷（getDeck）')

  const i = src.indexOf("guardedHandle('questionnaire:saveAnswers'")
  if (i < 0) issues.push('找不到 questionnaire:saveAnswers 处理函数')
  else {
    const j = src.indexOf('\n  })', i)
    const body = stripComments(src.slice(i, j < 0 ? src.length : j))
    if (!/writeAnswers\(/.test(body)) issues.push('saveAnswers 里没有 writeAnswers')
    if (/\blistDecks\s*\(/.test(body)) issues.push('saveAnswers 里又出现 listDecks()（全库扫描）')
  }
  return issues
}

console.log('== ① 渲染层结构（编辑框非受控 + 350ms 防抖）==')
const vueSrc = fs.readFileSync(VUE_PATH, 'utf-8')
const editSrc = fs.readFileSync(EDIT_PATH, 'utf-8')
const useSrc = fs.readFileSync(USE_PATH, 'utf-8')
const vueReal = vueIssues(vueSrc, editSrc, useSrc)
check('★★ 真实源码 0 问题', vueReal.length === 0, vueReal.join('；'))

// 变异自测：把坏写法塞进内存副本，守卫必须精确报
const vueMut1 = editSrc.replace('@input="onInput"', 'v-model="seed"')
check('★★ 变异①：编辑框改回 v-model → 守卫必须红（报 v-model）',
  vueIssues(vueSrc, vueMut1, useSrc).some((x) => /v-model/.test(x)), JSON.stringify(vueIssues(vueSrc, vueMut1, useSrc)))
const vueMut2 = useSrc.replace("let editDraftText = ''", "const editDraftText = ref('')")
check('★★ 变异②：输入变量改成 ref → 守卫必须红（报 ref）',
  vueIssues(vueSrc, editSrc, vueMut2).some((x) => /ref/.test(x)), JSON.stringify(vueIssues(vueSrc, editSrc, vueMut2)))

console.log('\n== ② 主进程保存路径（只读当前卷）==')
const ipcSrc = fs.readFileSync(IPC_PATH, 'utf-8')
const ipcReal = ipcIssues(ipcSrc)
check('★★ 真实源码 0 问题', ipcReal.length === 0, ipcReal.join('；'))
const ipcMut = ipcSrc.replace(
  'const g = getDeck(deck)',
  'const g = getDeck(deck); listDecks()',
)
check('★★ 变异③：保存路径塞回 listDecks() → 守卫必须红',
  ipcIssues(ipcMut).some((x) => /listDecks/.test(x)), JSON.stringify(ipcIssues(ipcMut)))

console.log('\n== ③ 行为面：写 A 卷不碰 B/C 卷 ==')
{
  const Module = require('module')
  const origResolve = Module._resolveFilename
  Module._resolveFilename = function (request, ...rest) {
    if (request === 'electron') return path.join(REPO, 'scripts', 'test', 'electron-stub.cjs')
    return origResolve.call(this, request, ...rest)
  }
  const TMP = mkTmp('qn-perf-')
  const DATA = path.join(TMP, 'data')
  fs.mkdirSync(path.join(DATA, 'task-data'), { recursive: true })
  fs.writeFileSync(path.join(DATA, 'registry.yaml'), 'projects: []\nreleased: []\n', 'utf-8')
  const data = require(path.join(DIST, 'data', 'index.js'))
  data.setDataDir(DATA)
  const qn = require(path.join(DIST, 'data', 'questionnaires.js'))
  const spec = (deck) => ({
    deck, title: deck, project: 'demo', boundary: '夹具',
    glossary: [{ term: '夹具', plain: '测试用的固定数据' }],
    questions: [{
      id: 'S1', nav: '夹具', ask: '选哪个？',
      now: '现在还没选（夹具 1 条）',
      notAnswer: '不答就继续挂着',
      options: [
        { k: 'A', t: '甲', d: '代价甲', daily: '明天按甲走', rollback: '重答即可改回' },
        { k: 'B', t: '乙', d: '代价乙', daily: '明天按乙走', rollback: '重答即可改回' },
      ],
      opinion: 'A：夹具里只有 1 条路，先验甲',
      line: '出现反例即违约',
    }],
  })
  const a = qn.createDeck({ spec: spec('性能-A') })
  const b = qn.createDeck({ spec: spec('性能-B') })
  const c = qn.createDeck({ spec: spec('性能-C') })
  check('夹具三卷都创建成功', a.ok && b.ok && c.ok, JSON.stringify([a.error, b.error, c.error]))
  if (a.ok && b.ok && c.ok) {
    const bBytes = fs.readFileSync(b.path, 'utf-8')
    const cBytes = fs.readFileSync(c.path, 'utf-8')
    qn.writeAnswers('性能-A', { answers: { S1: { kind: 'pick', k: 'A' } } })
    check('★★ 写 A 卷后 B/C 卷面逐字节未变（全库扫描会顺带读写它们）',
      fs.readFileSync(b.path, 'utf-8') === bBytes && fs.readFileSync(c.path, 'utf-8') === cBytes)
    check('★ A 卷答案落盘成功（不是只读不写）',
      fs.existsSync(path.join(path.dirname(a.path), '性能-A.answers.json')))
  }
  Module._resolveFilename = origResolve
}

console.log('')
console.log(`RESULT ${pass} / ${failures.length}`)
if (failures.length) { console.log('失败明细：'); for (const f of failures) console.log('  · ' + f) }
process.exit(failures.length ? 1 : 0)
