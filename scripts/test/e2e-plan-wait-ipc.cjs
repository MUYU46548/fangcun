#!/usr/bin/env node
/**
 * 等规划阻塞 → 签收自动解除（2026-12-29）。
 *
 * 运行：node scripts/test/e2e-plan-wait-ipc.cjs（先 cd desktop && npm run build）
 * 验的是主进程 IPC 层：planAnswer:sign 成功后按记录 fromBlockerFlag 调 closeFlag，
 * 旗 closed 落时间、签收回执带 closedBlockerFlag；解旗失败不影响签收。
 */
const fs = require('fs')
const os = require('os')
const path = require('path')
const Module = require('module')

const REPO = path.resolve(__dirname, '../..')
const DIST = path.join(REPO, 'desktop', 'dist', 'main')
const STUB = path.join(__dirname, 'electron-stub.cjs')

const origResolve = Module._resolveFilename
Module._resolveFilename = function (request, ...args) {
  if (request === 'electron') return STUB
  return origResolve.call(this, request, ...args)
}

let pass = 0
let fail = 0
const failures = []
function check(name, cond, detail = '') {
  if (cond) { pass++; console.log(`PASS  ${name}`) }
  else { fail++; failures.push(`${name}${detail ? ' :: ' + detail : ''}`); console.log(`FAIL  ${name}  → ${detail}`) }
}

;(async () => {
  const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'fc-plan-wait-ipc-'))
  try {    fs.mkdirSync(path.join(TMP, 'task-data'), { recursive: true })
    fs.writeFileSync(path.join(TMP, 'registry.yaml'), [
      'members: []',
      'projects:',
      '  - id: demo',
      '    name: 演示项目',
      '    repo: ' + JSON.stringify(path.join(TMP, 'repo')),
      '',
    ].join('\n'), 'utf8')
    const data = require(path.join(DIST, 'data', 'index.js'))
    data.setDataDir(TMP)
    const pa = require(path.join(DIST, 'data', 'planAnswer.js'))
    const blockFlags = require(path.join(DIST, 'services', 'blockFlags.js'))

    const flag = blockFlags.addFlag({
      subject: 'demo', kind: 'waiting', target: '规划:demo',
      note: '缺规划：不知道下一步怎么改', source: '项目页记等规划',
    })
    check('测试准备：挂一条等规划旗', flag.ok === true && !!flag.flag, JSON.stringify(flag).slice(0, 180))

    const created = pa.createPlanAnswerRecord('demo', '缺规划：签收后自动解除', { fromBlockerFlag: flag.flag.id })
    check('测试准备：从等规划旗建答卷记录', created.ok === true && created.record?.fromBlockerFlag === flag.flag.id)
    const rec = pa.readPlanAnswerRecord(created.record.id).record
    rec.status = 'answered'
    rec.diagnosis = [{ issue: '下一步没定', evidence: [{ quote: '不知道下一步怎么改' }] }]
    rec.options = [{ key: 'A', title: '先定下一步', summary: '', cost: '', risk: '', recommended: true, sketchText: '', image: '' }]
    rec.chosenOption = 'A'
    rec.standards = [{ text: '下一步先定下来', fromOption: 'A', source: '' }]
    rec.steps = [{ title: '定下一步', detail: '', criteria: '' }]
    pa.writePlanAnswerRecord(rec)

    const electron = require('electron')
    const handlers = {}
    electron.ipcMain.handle = (channel, fn) => { handlers[channel] = fn }
    const ipcMod = require(path.join(DIST, 'plan-answer-ipc.js'))
    ipcMod.registerPlanAnswerIpcHandlers()
    check('planAnswer:sign 通道已注册', typeof handlers['planAnswer:sign'] === 'function')

    const signed = await handlers['planAnswer:sign']({}, created.record.id)
    const flagsAfter = blockFlags.loadFlags().doc.flags
    const flagAfter = flagsAfter.find((f) => f.id === flag.flag.id) || {}
    check('★★ 签收成功后自动解除等规划旗（closed 落时间）',
      signed && signed.ok === true && signed.record?.status === 'signed' && !!flagAfter.closed,
      JSON.stringify({ signed: signed && { ok: signed.ok, closed: signed.closedBlockerFlag }, flag: flagAfter }).slice(0, 260))
    check('★ 签收回执带 closedBlockerFlag=true', signed && signed.closedBlockerFlag === true)

    // 再来一次：旗已解，不影响幂等签收；不报错
    const again = await handlers['planAnswer:sign']({}, created.record.id)
    check('★ 重复签收幂等（旗已解也不再报错）',
      again && again.ok === true && again.record?.status === 'signed', JSON.stringify(again).slice(0, 180))

    // 记录没有 fromBlockerFlag 的：签收不碰任何旗
    const plain = pa.createPlanAnswerRecord('demo', '正常一问')
    const pre = pa.readPlanAnswerRecord(plain.record.id).record
    pre.status = 'answered'
    pre.diagnosis = [{ issue: '差', evidence: [{ quote: '不好看' }] }]
    pre.options = [{ key: 'A', title: '改一下', summary: '', cost: '', risk: '', recommended: true, sketchText: '', image: '' }]
    pre.chosenOption = 'A'
    pre.standards = [{ text: '好看', fromOption: 'A', source: '' }]
    pre.steps = [{ title: '改', detail: '', criteria: '' }]
    pa.writePlanAnswerRecord(pre)
    const before = JSON.stringify(blockFlags.loadFlags().doc.flags)
    const plainSigned = await handlers['planAnswer:sign']({}, plain.record.id)
    check('★ 没从阻塞旗开的答卷：签收不碰旗（closedBlockerFlag 不出现）',
      plainSigned && plainSigned.ok === true && plainSigned.closedBlockerFlag === undefined
        && JSON.stringify(blockFlags.loadFlags().doc.flags) === before)

    // ── 2026-12-29：项目约法更新建议 —— 点采纳才落方寸约法台账；忽略后不能再采纳；不改三份用户文档 ──
    const lawRec = pa.readPlanAnswerRecord(plain.record.id).record
    lawRec.lawSuggestions = [
      { id: 'ls-1', doc: 'spec', quote: 'S-02 主产品形态是 Electron 桌面端', suggestion: '新增 S-05：规划页约法三份文件只读并排看', source: '答卷标准 A', status: 'pending', time: '' },
      { id: 'ls-2', doc: 'policy', quote: '方针边界：不乱改用户数据', suggestion: '补一句：约法更新建议只记台账不自动写文档', source: '答卷诊断 1', status: 'pending', time: '' },
    ]
    pa.writePlanAnswerRecord(lawRec)
    check('planAnswer:lawAdopt / lawDismiss / lawRead 通道已注册',
      typeof handlers['planAnswer:lawAdopt'] === 'function'
        && typeof handlers['planAnswer:lawDismiss'] === 'function'
        && typeof handlers['planAnswer:lawRead'] === 'function')
    const adopted = await handlers['planAnswer:lawAdopt']({}, plain.record.id, 'ls-1')
    const ledgerFile = path.join(TMP, 'task-data', '项目约法', 'demo.json')
    const ledger1 = fs.existsSync(ledgerFile) ? JSON.parse(fs.readFileSync(ledgerFile, 'utf-8')) : { adopted: [] }
    check('★★ 采纳：记进方寸约法台账（doc/suggestion/fromAnswer 可追溯）+ 建议标 adopted；不写三份用户文档',
      adopted && adopted.ok === true && Array.isArray(ledger1.adopted)
        && ledger1.adopted.length === 1 && ledger1.adopted[0].id === plain.record.id + ':ls-1'
        && ledger1.adopted[0].doc === 'spec' && ledger1.adopted[0].fromAnswer === plain.record.id
        && !fs.existsSync(path.join(TMP, 'repo', '立项契约.md'))
        && !fs.existsSync(path.join(TMP, 'policies')),
      JSON.stringify({ adopted: adopted && adopted.ok, ledger: ledger1 }).slice(0, 300))
    const recAfterAdopt = pa.readPlanAnswerRecord(plain.record.id).record
    check('★ 采纳后答卷里建议状态 = adopted',
      recAfterAdopt.lawSuggestions.find((s) => s.id === 'ls-1')?.status === 'adopted',
      JSON.stringify(recAfterAdopt.lawSuggestions))
    const adoptedAgain = await handlers['planAnswer:lawAdopt']({}, plain.record.id, 'ls-1')
    const ledger2 = JSON.parse(fs.readFileSync(ledgerFile, 'utf-8'))
    check('★ 重复采纳幂等（台账仍 1 条）', adoptedAgain && adoptedAgain.ok === true && ledger2.adopted.length === 1)
    const dismissed = await handlers['planAnswer:lawDismiss']({}, plain.record.id, 'ls-2')
    check('★ 忽略：建议标 dismissed，不进台账',
      dismissed && dismissed.ok === true
        && pa.readPlanAnswerRecord(plain.record.id).record.lawSuggestions.find((s) => s.id === 'ls-2')?.status === 'dismissed'
        && JSON.parse(fs.readFileSync(ledgerFile, 'utf-8')).adopted.length === 1)
    const adoptDismissed = await handlers['planAnswer:lawAdopt']({}, plain.record.id, 'ls-2')
    check('★ 忽略过的建议不能再采纳', adoptDismissed && adoptDismissed.ok === false
      && /忽略/.test(String(adoptDismissed.error || '')))
    const dismissedAdopted = await handlers['planAnswer:lawDismiss']({}, plain.record.id, 'ls-1')
    check('★ 已采纳的建议不能再忽略', dismissedAdopted && dismissedAdopted.ok === false
      && /采纳/.test(String(dismissedAdopted.error || '')))
    const lawRead = await handlers['planAnswer:lawRead']({}, 'demo')
    check('★ lawRead 读回已采纳台账（1 条）', lawRead && lawRead.ok === true && lawRead.adopted.length === 1)
  } catch (e) {
    fail++
    failures.push(String(e && e.stack || e))
    console.error('FAIL  未捕获异常：', e && e.stack || e)
  } finally {
    try { fs.rmSync(TMP, { recursive: true, force: true }) } catch { /* noop */ }
  }
  console.log(`\n通过 ${pass} / 失败 ${fail}`)
  if (fail) {
    console.log('\n失败清单：')
    for (const f of failures) console.log(' - ' + f)
    process.exitCode = 1
  }
})()
