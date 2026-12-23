#!/usr/bin/env node
/**
 * 规划附件（2026-12-06 · 卡 51fab4c5）
 *
 * 病根：规划功能不能塞附件 —— 用户只能把截图发到聊天里，任务书带不走。
 *
 * 这一套钉四件事：
 *  ① 文件真的复制进 `task-data/plans/_attachments/<planId>/`，不是只写路径；
 *  ② 任务书带**绝对路径** + 未读 / 已读 / 缺失标记，条数 == 卡上记录；
 *  ③ 缺失不静默省略；删除只允许附件目录内；`../` / 绝对路径一律拒；
 *  ④ 三条入口（选择 / 拖入 / 粘贴）在界面源码里真的有。
 *
 * 运行：node scripts/test/e2e-plan-attachment.cjs
 */
const fs = require('fs')
const os = require('os')
const path = require('path')
const Module = require('module')

const STUB = path.join(__dirname, 'electron-stub.cjs')
const origResolve = Module._resolveFilename
Module._resolveFilename = function (request, ...args) {
  if (request === 'electron') return STUB
  return origResolve.call(this, request, ...args)
}

const REPO = path.resolve(__dirname, '..', '..')
const DIST = path.join(REPO, 'desktop', 'dist')
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'plan-attach-'))
const DATA = path.join(TMP, 'data')
fs.mkdirSync(path.join(DATA, 'task-data', 'plans'), { recursive: true })
fs.writeFileSync(path.join(DATA, 'registry.yaml'), 'members: []\nprojects:\n  - id: p\n    name: P\nreleased: []\n', 'utf-8')
process.env.FC_TEST_USERDATA = path.join(TMP, 'userdata')

let pass = 0, fail = 0
const failures = []
function check(name, cond, detail = '') {
  if (cond) { pass++; console.log(`PASS  ${name}`) }
  else { fail++; failures.push(`${name}${detail ? ' :: ' + detail : ''}`); console.log(`FAIL  ${name}  → ${detail}`) }
  return !!cond
}

function main() {
  console.log('== 规划附件 · 落盘 / 任务书 / 路径安全 ==')
  const ART = path.join(DIST, 'main', 'services', 'planAttachments.js')
  const PLAN = path.join(DIST, 'shared', 'planDispatch.js')
  if (!check('★★ 编译产物在（先跑 cd desktop && npm run build）', fs.existsSync(ART) && fs.existsSync(PLAN), ART)) {
    console.log(`\nRESULT ${pass} / ${fail}`)
    process.exit(1)
  }

  const data = require(path.join(DIST, 'main', 'data', 'index.js'))
  data.setDataDir(DATA)
  const att = require(ART)
  const { buildPlanTaskBook, planAttachmentsSection } = require(PLAN)

  // ── ① 复制落盘 ────────────────────────────────────────────────────
  const src = path.join(TMP, '参考截图.png')
  fs.writeFileSync(src, Buffer.alloc(2048, 1))
  const r1 = att.copyPlanAttachments('plan-1', [src])
  check('★★ 复制成功 1 个', r1.ok === true && r1.added === 1, JSON.stringify(r1))
  check('★★ 落在 task-data/plans/_attachments/<planId>/',
    r1.items[0].rel.startsWith('task-data/plans/_attachments/plan-1/'), r1.items[0]?.rel)
  check('★★ 物理文件真的在', fs.existsSync(r1.items[0].abs), r1.items[0]?.abs)
  check('★ 大小从磁盘读', r1.items[0].size === 2048, String(r1.items[0]?.size))

  // ── ② 列表 / 缺失 ────────────────────────────────────────────────
  const list1 = att.listPlanAttachments('plan-1')
  check('★★ 列表读回 1 个', list1.length === 1 && list1[0].name === '参考截图.png', JSON.stringify(list1))
  const gone = 'task-data/plans/_attachments/plan-1/已经删了.pdf'
  const list2 = att.listPlanAttachments('plan-1', [r1.items[0].rel, gone])
  check('★★ 卡上记了但盘上没了 → missing=true（不静默省略）',
    list2.length === 2 && list2.some((x) => x.rel === gone && x.missing === true), JSON.stringify(list2))

  // ── ③ 删除只允许附件目录内 ────────────────────────────────────────
  const bad1 = att.removePlanAttachment('plan-1', '../外面.txt')
  check('★★ 删除跳出 plan 目录 → 拒', bad1.ok === false, JSON.stringify(bad1))
  const bad2 = att.removePlanAttachment('plan-1', 'E:/Windows/win.ini')
  check('★★ 删除绝对路径 → 拒', bad2.ok === false, JSON.stringify(bad2))
  check('★★ resolvePlanAttachment 拒绝 ../ 跳出根',
    att.resolvePlanAttachment('task-data/plans/_attachments/plan-1/../../evil.txt') === null)
  const del = att.removePlanAttachment('plan-1', r1.items[0].rel)
  check('★★ 目录内删除成功，物理文件消失', del.ok === true && !fs.existsSync(r1.items[0].abs), JSON.stringify(del))

  // ── ④ 粘贴 data URL ──────────────────────────────────────────────
  const r2 = att.copyPlanAttachmentData('plan-2', [{
    name: '粘贴.png',
    dataUrl: 'data:image/png;base64,' + Buffer.from('hello').toString('base64'),
  }])
  check('★★ 粘贴 data URL 落盘', r2.ok === true && r2.added === 1 && fs.existsSync(r2.items[0].abs), JSON.stringify(r2))
  const badData = att.copyPlanAttachmentData('plan-2', [{ name: 'x', dataUrl: 'not-a-data-url' }])
  check('★★ 不是 base64 data URL → 拒（不猜）', badData.added === 0 && badData.errors.length === 1)

  // ── ④b 卡上 attachments 字段（plan-memo 也能挂）────────────────────
  const srcCard = path.join(TMP, '卡附件.png')
  fs.writeFileSync(srcCard, Buffer.alloc(16, 2))
  const r4 = att.copyPlanAttachments('plan-4', [srcCard])
  fs.writeFileSync(path.join(DATA, 'task-data', 'memo-attach.md'), [
    '---', 'id: memo-attach', '标题: 带附件的规划备忘', '项目: [p]', '状态: 待审批',
    'type: plan-memo', 'attachments:', `  - ${r4.items[0].rel}`, '---', '## 方案', '- [ ] x', '',
  ].join('\n'), 'utf-8')
  const tasks = require(path.join(DIST, 'main', 'data', 'tasks.js'))
  const memo = tasks.readTask('memo-attach')
  check('★★ 卡 frontmatter 读出 attachments 数组', Array.isArray(memo?.fm?.attachments) && memo.fm.attachments.length === 1,
    JSON.stringify(memo?.fm?.attachments))
  const bookFromCard = buildPlanTaskBook({
    project: 'p', mode: 'full', decision: 'd', better: 'b', today: '2026-12-06',
    attachments: att.listPlanAttachments('plan-4', memo.fm.attachments),
  })
  const cardRows = (bookFromCard.split('## 附件（')[1] || '').split('\n').filter((l) => l.startsWith('- ['))
  check('★★ 任务书附件条数 == 卡上 attachments.length', cardRows.length === memo.fm.attachments.length,
    `${cardRows.length} vs ${memo.fm.attachments.length}`)

  // ── ⑤ 任务书：绝对路径 + 三种标记 + 条数一致 ──────────────────────
  const items = [
    { rel: 'task-data/plans/_attachments/plan-3/a.png', abs: 'C:/data/a.png', name: 'a.png', size: 2048, missing: false },
    { rel: 'task-data/plans/_attachments/plan-3/b.png', abs: 'C:/data/b.png', name: 'b.png', size: 10, missing: false, read: true },
    { rel: 'task-data/plans/_attachments/plan-3/gone.pdf', abs: 'C:/data/gone.pdf', name: 'gone.pdf', size: 0, missing: true },
  ]
  const book = buildPlanTaskBook({
    project: 'p', mode: 'full', decision: 'd', better: 'b', today: '2026-12-06', attachments: items,
  })
  const section = book.split('## 附件（')[1] || ''
  const rows = section.split('\n').filter((l) => l.startsWith('- ['))
  check('★★ 任务书带绝对路径（不是相对路径）', book.includes('C:/data/a.png') && book.includes('C:/data/gone.pdf'))
  check('★★ 条数 == 卡上 attachments.length', rows.length === items.length, JSON.stringify(rows))
  check('★★ 三种标记都在：未读 / 已读 / 缺失',
    book.includes('[未读]') && book.includes('[已读]') && book.includes('[缺失]'), section.slice(0, 200))
  check('★★ 缺失行说明“盘上没了”，不是静默省略', /盘上没了/.test(section), section)
  check('★ 没有附件时整节不出现', planAttachmentsSection([]) === '')

  // ── ⑥ 新规划页三条入口 + 派单正文 + gitignore ─────────────────────
  // 2026-12-23：附件选择器从旧 PlanDispatchDialog 迁回新规划页（选择 / 拖入 / 粘贴）。
  const oldDialog = path.join(REPO, 'desktop', 'src', 'renderer', 'components', 'PlanDispatchDialog.vue')
  check('★★ 旧 PlanDispatchDialog 仍保持物理删除（没有把旧弹窗搬回来）', !fs.existsSync(oldDialog))
  const home = fs.readFileSync(path.join(REPO, 'desktop', 'src', 'renderer', 'views', 'PlanningHomeView.vue'), 'utf-8')
  check('★★ 新规划页有选择附件入口（planAttachmentPick + 共享 Button）',
    /planAttachmentPick/.test(home) && /data-planning-attach-pick/.test(home) && /<Button\b/.test(home))
  check('★★ 新规划页有拖入入口', /@drop\.prevent="onDrop"/.test(home) && /function onDrop/.test(home))
  check('★★ 新规划页有粘贴入口', /@paste="onPaste"/.test(home) && /function onPaste/.test(home))
  const app = fs.readFileSync(path.join(REPO, 'desktop', 'src', 'renderer', 'App.vue'), 'utf-8')
  check('★★ App 把 attachments 带进规划对话派单正文（planAttachmentsSection 接在标记后）',
    /planAttachmentsSection\(/.test(app) && /attachments\?: PlanAttachmentRef\[\]/.test(app)
    && /const pre = attachSection \? `\$\{marker\}\\n\\n\$\{attachSection\}` : marker/.test(app))
  check('★ 附件段格式是“绝对路径 + 未读/已读/缺失”，不带 base64',
    planAttachmentsSection(items).includes('C:/data/a.png') && !/base64,[A-Za-z0-9+/=]{20}/.test(planAttachmentsSection(items)))
  const ignore = fs.readFileSync(path.join(REPO, '.gitignore'), 'utf-8')
  check('★★ .gitignore 显式忽略规划附件目录', /task-data\/plans\/_attachments\//.test(ignore))

  try { fs.rmSync(TMP, { recursive: true, force: true }) } catch { /* noop */ }
  console.log('')
  if (failures.length) { console.log('失败明细：'); failures.forEach((x) => console.log('  · ' + x)) }
  console.log(`RESULT ${pass} / ${pass + fail}`)
  process.exit(fail ? 1 : 0)
}

main()
