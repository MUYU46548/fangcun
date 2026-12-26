/**
 * 通知中心端到端测试（灾后重建版，对齐 2026-09-20 重建的 notifications.ts / notifier.ts）
 *
 * 覆盖：
 *  - 存储层：幂等推送 / 列表 / 未读 / 已读 / 删除 / 清空 / 消解 / 超量淘汰
 *  - 检测器：parseDueValue 兼容 / 到点只弹一次 / key 不含 hours / 事件消失自动消解
 *  - IPC 层：7 个 handler 通道名与 preload API 对齐（源码断言）
 *
 * 运行：node scripts/test/e2e-notifications.cjs
 */
const path = require('path')
const { mkTmp, mkTmpPath } = require('./_tmp.cjs')
const fs = require('fs')
const os = require('os')
const Module = require('module')

// ── 1. electron 桩注入（必须在业务模块之前） ────────────────────────────
const STUB = path.join(__dirname, 'electron-stub.cjs')
const origResolve = Module._resolveFilename
Module._resolveFilename = function (request, ...args) {
  if (request === 'electron') return STUB
  return origResolve.call(this, request, ...args)
}

const TEST_ROOT = mkTmpPath('fc-notif-')
process.env.FC_TEST_USERDATA = TEST_ROOT

const DIST = path.resolve(__dirname, '../../desktop/dist/main')
const SRC = path.resolve(__dirname, '../../desktop/src')

let pass = 0
let fail = 0
const failures = []

function check(name, cond, detail = '') {
  if (cond) {
    pass++
    console.log(`PASS  ${name}`)
  } else {
    fail++
    failures.push(`${name}${detail ? ' :: ' + detail : ''}`)
    console.log(`FAIL  ${name}${detail ? '  → ' + detail : ''}`)
  }
}

function main() {
  console.log('== 通知中心端到端测试 ==')
  console.log('root:', TEST_ROOT)

  fs.mkdirSync(path.join(TEST_ROOT, 'task-data'), { recursive: true })
  fs.writeFileSync(path.join(TEST_ROOT, 'registry.yaml'),
    'members:\n  - 暮雨\nprojects:\n  - id: demo\n    name: 演示\n', 'utf-8')

  const data = require(path.join(DIST, 'data', 'index.js'))
  const tasks = require(path.join(DIST, 'data', 'tasks.js'))
  const todos = require(path.join(DIST, 'services', 'todos.js'))
  const notif = require(path.join(DIST, 'services', 'notifications.js'))
  const notifier = require(path.join(DIST, 'services', 'notifier.js'))

  data.setDataDir(TEST_ROOT)
  check('数据目录已绑定', data.getDataDir() === TEST_ROOT, data.getDataDir())
  notifier._setSuppressOsNotify(true)

  // 2026-11-20：记忆待审批通知（去重键 = 最新待审批文件；同一份不重复弹）
  const memN1 = notifier.notifyMemoryPending(2, '第一条待审批', 'memory/claims/m1.md')
  const memRow = notif.listNotifications().find((n) => n.type === 'memory-pending')
  check('★★ 记忆待审批 → 通知中心有记录（type=memory-pending）', memN1 === true && !!memRow,
    JSON.stringify({ created: memN1, row: memRow && memRow.type }))
  check('★ 通知标题带条数、正文带最新 claim、级别 warning',
    !!memRow && /2 条/.test(memRow.title) && /第一条待审批/.test(String(memRow.body))
    && memRow.level === 'warning', JSON.stringify(memRow && { t: memRow.title, b: memRow.body, l: memRow.level }))
  const memN2 = notifier.notifyMemoryPending(2, '第一条待审批', 'memory/claims/m1.md')
  check('★★ 同一最新文件再推 → created=false（不重复轰炸）', memN2 === false)
  const memN3 = notifier.notifyMemoryPending(3, '第二条待审批', 'memory/claims/m2.md')
  check('★★ 新的待审批文件 → 再通知一次', memN3 === true)
  const memRows = notif.listNotifications().filter((n) => n.type === 'memory-pending')
  check('★ 两条不同 key 各留一条（同 key 不堆积）', memRows.length === 2, String(memRows.length))
  // 这段只为验记忆通知；清干净，后面的计数断言仍按空库起算
  notif.clearAll()

  // 2026-11-25：主进程同步 + 批准后自动消解（治「滞后 + 要手动点掉」）
  const memory = require(path.join(DIST, 'services', 'memory.js'))
  const prefs = require(path.join(DIST, 'services', 'prefs.js'))
  const mk1 = memory.createMemory({
    type: '教训', claim: 'e2e 通知：审批后应自动消解', evidence: 'e2e-notifications 夹具', source: 'test',
    why: 'e2e 通知夹具：漏记会丢审批提醒',
  }, { pending: true })
  check('记忆夹具：待审批条目写入成功', mk1.ok === true, JSON.stringify(mk1))
  const ms1 = notifier.syncMemoryPendingNotifications()
  const memPendingRows = () => notif.listNotifications().filter((n) => n.type === 'memory-pending')
  check('★★ 主进程同步：待审批 1 条 → 通知中心出现 memory-pending',
    ms1.count === 1 && ms1.created === true && memPendingRows().length === 1,
    JSON.stringify({ ms1, rows: memPendingRows().length }))
  const approve1 = memory.setMemoryStatus(mk1.file, '有效', 'e2e 批准')
  check('记忆夹具：批准成功', approve1.ok === true, JSON.stringify(approve1))
  const ms2 = notifier.syncMemoryPendingNotifications()
  check('★★ 批准后自动消解（不用手动点掉）',
    ms2.count === 0 && ms2.resolved >= 1 && memPendingRows().length === 0,
    JSON.stringify({ ms2, rows: memPendingRows().length }))

  // 关掉「待审批提醒」：已有通知自动消解，新待审批也不再推
  const mk2 = memory.createMemory({
    type: '教训', claim: 'e2e 通知：关提醒后不该再推', evidence: 'e2e-notifications 夹具 2', source: 'test',
    why: 'e2e 通知夹具：关提醒后不应再推',
  }, { pending: true })
  check('记忆夹具 2：待审批写入成功', mk2.ok === true, JSON.stringify(mk2))
  prefs.setPref('memoryNotify', false)
  const ms3 = notifier.syncMemoryPendingNotifications()
  check('★ 关提醒 → 不创建通知，且已有通知被清掉',
    ms3.created === false && memPendingRows().length === 0,
    JSON.stringify({ ms3, rows: memPendingRows().length }))
  prefs.setPref('memoryNotify', true)
  const ms4 = notifier.syncMemoryPendingNotifications()
  check('★ 重新打开提醒 → 下拍恢复通知', ms4.created === true && ms4.count === 1,
    JSON.stringify(ms4))
  // 清场：批准 + 清通知，后面的断言按空库起算
  memory.setMemoryStatus(mk2.file, '有效', 'e2e 清场')
  notifier.syncMemoryPendingNotifications()
  notif.clearAll()

  // ── 2026-12-09 · 卡《决策待批永不通知…bc08cefc》─────────────────────────
  // 用户原话：「决策待批实际上有三条，而且永远不会通知我去看」。
  // 这条链路与记忆同口径：有就推 / 同 key 幂等 / 批完自动消解 / 关提醒不推且清旧。
  {
    const decisions = require(path.join(DIST, 'data', 'decisions.js'))
    const decRows = () => notif.listNotifications().filter((n) => n.type === 'decision-pending')
    const d1 = decisions.addDecision({
      内容: 'e2e 决策待审批：应出现在通知中心', 日期: '2026-12-09', 状态: '待审批',
      项目: 'demo', 出处: 'e2e-notifications', 生效范围: '本卷', 落地: '',
    })
    check('决策夹具 1：待审批写入成功', d1.ok === true, JSON.stringify(d1))

    const ds1 = notifier.syncDecisionPendingNotifications()
    check('★★ 决策待审批 → 通知中心出现 decision-pending（此前一条都没有）',
      ds1.count === 1 && ds1.created === true && decRows().length === 1,
      JSON.stringify({ ds1, rows: decRows().length }))
    const dRow = decRows()[0]
    check('★ 决策通知标题带条数、正文带最新那条、级别 warning',
      !!dRow && /1 条决策/.test(dRow.title) && /e2e 决策待审批/.test(String(dRow.body)) && dRow.level === 'warning',
      JSON.stringify(dRow && { t: dRow.title, b: dRow.body, l: dRow.level }))

    const ds2 = notifier.syncDecisionPendingNotifications()
    check('★★ 同一批再同步 → 不重复轰炸（同 key 幂等）',
      ds2.created === false && decRows().length === 1, JSON.stringify({ ds2, rows: decRows().length }))

    const d2 = decisions.addDecision({
      内容: 'e2e 决策待审批：第二条', 日期: '2026-12-09', 状态: '待审批',
      项目: 'demo', 出处: 'e2e-notifications', 生效范围: '本卷', 落地: '',
    })
    const ds3 = notifier.syncDecisionPendingNotifications()
    check('★★ 来了新的一条 → 再通知一次（键跟着最新那条走）',
      d2.ok === true && ds3.count === 2 && ds3.created === true && decRows().length === 2,
      JSON.stringify({ ds3, rows: decRows().length }))

    // 全部批完 → 自动消解（不用手动点掉）
    decisions.setDecisionStatus(d1.id, '有效', 'e2e 批准')
    decisions.setDecisionStatus(d2.id, '有效', 'e2e 批准')
    const ds4 = notifier.syncDecisionPendingNotifications()
    check('★★ 全部批准后自动消解（不用手动点掉）',
      ds4.count === 0 && ds4.resolved >= 1 && decRows().length === 0,
      JSON.stringify({ ds4, rows: decRows().length }))

    // 关掉「待审批提醒」：已有的清掉，新的不推
    const d3 = decisions.addDecision({
      内容: 'e2e 决策待审批：关提醒后不该再推', 日期: '2026-12-09', 状态: '待审批',
      项目: 'demo', 出处: 'e2e-notifications', 生效范围: '本卷', 落地: '',
    })
    check('决策夹具 3：待审批写入成功', d3.ok === true, JSON.stringify(d3))
    prefs.setPref('decisionNotify', false)
    const ds5 = notifier.syncDecisionPendingNotifications()
    check('★ 关提醒 → 不创建通知，且已有通知被清掉',
      ds5.created === false && decRows().length === 0,
      JSON.stringify({ ds5, rows: decRows().length }))
    prefs.setPref('decisionNotify', true)
    const ds6 = notifier.syncDecisionPendingNotifications()
    check('★ 重新打开提醒 → 下拍恢复通知',
      ds6.created === true && ds6.count === 1, JSON.stringify(ds6))

    decisions.setDecisionStatus(d3.id, '已撤销', 'e2e 清场')
    notifier.syncDecisionPendingNotifications()
    notif.clearAll()
  }

  // ══ A. 存储层 ════════════════════════════════════════════════════════

  // A1. 幂等推送
  const r1 = notif.pushNotification({ type: 'todo-due', title: '待办到期：写周报', sourceId: 'todo-1', key: '09-20' })
  check('首次推送 created=true', r1.created === true)
  check('通知带未读标记', r1.notification.read === false)
  check('通知落盘到数据目录 notifications/index.json',
    fs.existsSync(path.join(TEST_ROOT, 'notifications', 'index.json')))

  const r2 = notif.pushNotification({ type: 'todo-due', title: '待办到期：写周报', sourceId: 'todo-1', key: '09-20' })
  check('同指纹重复推送 created=false', r2.created === false)
  check('重复推送刷新标题', r2.notification.title === '待办到期：写周报')
  check('幂等推送不新增条目', notif.listNotifications().length === 1)

  // 改期（key 变化）= 新事件
  const r3 = notif.pushNotification({ type: 'todo-due', title: '待办到期：写周报', sourceId: 'todo-1', key: '09-25' })
  check('改期后 key 变化产生新通知', r3.created === true)
  check('同 sourceId 两条并存', notif.listNotifications().filter(n => n.sourceId === 'todo-1').length === 2)

  // A2. 列表与未读
  notif.pushNotification({ type: 'parse-error', level: 'error', title: '任务文件无法解析', sourceId: 'bad.md', key: 'bad.md' })
  check('未读计数正确', notif.getUnreadCount() === 3)
  const unreadList = notif.listNotifications({ unreadOnly: true })
  check('unreadOnly 过滤生效', unreadList.length === 3)
  check('列表按 updatedAt 倒序', notif.listNotifications()[0].updatedAt >= notif.listNotifications()[2].updatedAt)

  // A3. 已读 / 删除 / 清空
  const first = notif.listNotifications().find(n => n.type === 'todo-due' && n.key === '09-20')
  check('markRead 成功', notif.markRead(first.id) === true)
  check('markRead 后未读减一', notif.getUnreadCount() === 2)
  check('markRead 未知 id 返回 false', notif.markRead('ntf-none') === false)
  check('markAllRead 返回条数', notif.markAllRead() === 2)
  check('markAllRead 后未读归零', notif.getUnreadCount() === 0)

  check('deleteNotification 成功', notif.deleteNotification(first.id) === true)
  check('deleteNotification 未知 id 返回 false', notif.deleteNotification('ntf-none') === false)
  check('清空返回剩余条数', notif.clearAll() === 2)
  check('清空后列表为空', notif.listNotifications().length === 0)

  // A4. 消解（事件消失 → 对应未读自动标已读）
  notif.pushNotification({ type: 'parse-error', level: 'error', title: '坏文件A', sourceId: 'a.md', key: 'a.md' })
  notif.pushNotification({ type: 'parse-error', level: 'error', title: '坏文件B', sourceId: 'b.md', key: 'b.md' })
  notif.pushNotification({ type: 'task-timeout', level: 'warning', title: '超时', sourceId: 'task-1', key: 'timeout' })
  check('消解前未读 3 条', notif.getUnreadCount() === 3)
  const resolvedA = notif.resolveNotifications('parse-error', 'a.md')
  check('按 sourceId 消解只影响目标', resolvedA === 1)
  check('消解后其他类型未读仍在', notif.getUnreadCount() === 2)
  const resolvedAll = notif.resolveNotifications('task-timeout')
  check('按 type 整类消解', resolvedAll === 1)
  check('已读通知不被重复消解', notif.resolveNotifications('parse-error', 'a.md') === 0)
  notif.clearAll()

  // A4.5 僵尸通知防线（2026-09-22：用户反复报"删了刷新又复活"）
  // ① 事件消失 → 通知应直接消失，而不是变成"已读僵尸"长期留在列表
  notif.pushNotification({ type: 'task-timeout', level: 'warning', title: '超时A', sourceId: 'task-z1', key: 'timeout' })
  notif.resolveNotifications('task-timeout', 'task-z1')
  check('事件消失后通知被移除（不留已读僵尸）',
    notif.listNotifications().every(n => n.sourceId !== 'task-z1'))

  // ② 用户删掉的通知不得被同条件扫描重建
  notif.pushNotification({ type: 'task-timeout', level: 'warning', title: '超时B', sourceId: 'task-z2', key: 'timeout' })
  const zomb = notif.listNotifications().find(n => n.sourceId === 'task-z2')
  check('删除目标存在', !!zomb)
  notif.deleteNotification(zomb.id)
  const again = notif.pushNotification({ type: 'task-timeout', level: 'warning', title: '超时B重建尝试', sourceId: 'task-z2', key: 'timeout' })
  check('删除过的通知不会被同指纹重建', again.created === false && again.muted === true)
  check('忽略表记录了该指纹', notif.listMuted().includes('task-timeout|task-z2|timeout'))
  notif.unmuteAll()
  const afterUnmute = notif.pushNotification({ type: 'task-timeout', level: 'warning', title: '超时B', sourceId: 'task-z2', key: 'timeout' })
  check('清空忽略表后可重新提示', afterUnmute.created === true)
  notif.clearAll()

  // A6. 静音 7 天自动恢复（2026-10-01 用户拍板：删除不再永久拉黑，此前无任何恢复入口）
  check('★ 静音时长常量 = 7 天', notif.MUTE_TTL_MS === 7 * 86400000, String(notif.MUTE_TTL_MS))
  notif._setMuteTtlForTest(-1000)  // 注入"刚删就已过期"，不必等 7 天
  notif.pushNotification({ type: 'mute-ttl', level: 'info', title: 'TTL 目标', sourceId: 'mtl-1', key: 'k' })
  const mtl = notif.listNotifications().find(n => n.sourceId === 'mtl-1')
  check('TTL 段的删除目标存在', !!mtl)
  notif.deleteNotification(mtl.id)
  check('★ 过期时忽略表里不再留痕',
    !notif.listMuted().includes('mute-ttl|mtl-1|k'), JSON.stringify(notif.listMuted()))
  const revived = notif.pushNotification({ type: 'mute-ttl', level: 'info', title: 'TTL 复活', sourceId: 'mtl-1', key: 'k' })
  check('★★ 到期后恢复提醒（永久拉黑已废除）', revived.created === true, JSON.stringify(revived))
  // 恢复成默认 7 天：期内仍应静音
  notif._setMuteTtlForTest(notif.MUTE_TTL_MS)
  const mtl2 = notif.listNotifications().find(n => n.sourceId === 'mtl-1')
  if (mtl2) notif.deleteNotification(mtl2.id)
  const stillMuted = notif.pushNotification({ type: 'mute-ttl', level: 'info', title: 'TTL 又试', sourceId: 'mtl-1', key: 'k' })
  check('★★ 默认 TTL 期内仍被静音（删了确实管用）',
    stillMuted.created === false && stillMuted.muted === true, JSON.stringify(stillMuted))
  // P0-5（2026-10-01）：静音表必须**可读可恢复** —— 此前 listMuted/unmuteAll 在
  // ipc/preload/App 三处零命中，点过 🗑 的提醒 7 天内彻底消失且用户不知情。
  const mutedNow = notif.listMuted()
  check('★ listMuted 把期内被静音的 key 列出来（面板“被忽略 N 条”的数据源）',
    mutedNow.includes('mute-ttl|mtl-1|k'), JSON.stringify(mutedNow))
  const unmutedCount = notif.unmuteAll()
  check('★★ unmuteAll 返回条数并清空（IPC 通道 notifications:unmuteAll 直接用它）',
    unmutedCount === mutedNow.length && notif.listMuted().length === 0,
    'n=' + unmutedCount + ' left=' + JSON.stringify(notif.listMuted()))
  notif.clearAll()

  // A5. 超量淘汰（已读最旧优先）
  for (let i = 0; i < 305; i++) {
    notif.pushNotification({ type: 'bulk', title: `bulk-${i}`, sourceId: `s-${i}`, key: String(i), level: 'info' })
  }
  // prune 在 scanOnce 内触发；存储层单独导出，直接调用验证淘汰规则
  const pruned = notif.prune()
  check('prune 淘汰 5 条最旧', pruned === 5, String(pruned))
  const bulkList = notif.listNotifications()
  check('超量后裁到上限 300', bulkList.length === 300, String(bulkList.length))
  // 把最旧的 10 条标已读，再触发淘汰 → 已读的应被优先清掉
  const oldest = bulkList.filter(n => n.type === 'bulk').slice(-10)
  for (const n of oldest) notif.markRead(n.id)
  notif.pushNotification({ type: 'bulk', title: 'new-after-read', sourceId: 's-new', key: 'new' })
  const pruned2 = notif.prune()
  check('已读最旧优先被淘汰', pruned2 >= 1, String(pruned2))
  const afterPrune = notif.listNotifications()
  check('淘汰后仍不超上限', afterPrune.length <= 300, String(afterPrune.length))
  check('新通知在淘汰后保留', afterPrune.some(n => n.title === 'new-after-read'))
  notif.clearAll()

  // A6. 存储健壮性：坏 JSON 回退空列表
  fs.writeFileSync(path.join(TEST_ROOT, 'notifications', 'index.json'), '{broken', 'utf-8')
  check('坏 JSON 回退空列表不抛错', notif.listNotifications().length === 0)
  notif.pushNotification({ type: 'recovery', title: '恢复', sourceId: 'r', key: 'r' })
  check('坏 JSON 后可重新写入', notif.listNotifications().length === 1)
  notif.clearAll()

  // ══ B. 检测器 ════════════════════════════════════════════════════════

  // B1. parseDueValue 兼容
  const d1 = notifier.parseDueValue('09-20')
  check('parseDueValue 支持 MM-DD', d1 !== null && (d1.getMonth() === 8))
  check('parseDueValue 支持 YYYY-MM-DD', notifier.parseDueValue('2026-09-20') !== null)
  check('parseDueValue 支持 ISO', notifier.parseDueValue('2026-09-20T10:00:00.000Z') !== null)
  check('parseDueValue 无效返回 null', notifier.parseDueValue('不合法') === null)
  check('parseDueValue 空值返回 null', notifier.parseDueValue('') === null && notifier.parseDueValue(undefined) === null)

  // B2. 待办到期：到点只弹一次 + 完成后消解
  const dueTodo = todos.createTodo('到期待办', '高', '2000-01-01') // 早已过期
  const futureTodo = todos.createTodo('未来待办', '低', '2999-01-01')
  const s1 = notifier.scanOnce()
  check('扫描产生新通知', s1.newNotifications >= 1, JSON.stringify(s1))
  check('过期待办产生 todo-due 通知',
    notif.listNotifications().some(n => n.type === 'todo-due' && n.sourceId === dueTodo.id))
  check('未到期待办不产生通知',
    !notif.listNotifications().some(n => n.type === 'todo-due' && n.sourceId === futureTodo.id))

  const s2 = notifier.scanOnce()
  check('第二次扫描不重弹（幂等）', s2.newNotifications === 0, JSON.stringify(s2))

  todos.updateTodo(dueTodo.id, { done: true })
  const s3 = notifier.scanOnce()
  check('待办完成后通知自动消解',
    !notif.listNotifications().some(n => n.type === 'todo-due' && n.sourceId === dueTodo.id && !n.read))
  check('消解计数进入返回值', s3.resolved >= 1, JSON.stringify(s3))

  // B2b. 待办带“到期时间”：没到点不许报（2026-11-03 暮雨报的真 bug：
  //      明明是 20:52 才到期、系统时间还早于 17:55，通知已经说“待办到期”）
  const today = new Date()
  const y = today.getFullYear(); const mo = today.getMonth(); const da = today.getDate()
  const dueStr = `${y}-${String(mo + 1).padStart(2, '0')}-${String(da).padStart(2, '0')}`
  const timedTodo = todos.createTodo('今晚 20:52 到期', '中', dueStr, '', '', '20:52')
  // 单元：时间真的拼进“到点”了（不是只看日期）
  const at = notifier.dueAtOf(dueStr, '20:52')
  check('★ dueAtOf 把 dueTime 拼到当天那一分钟（本地时间）',
    at === new Date(y, mo, da, 20, 52, 0, 0).getTime(), String(at))
  check('★ dueAtOf 没填时间 = 当天 00:00（老行为不变）',
    notifier.dueAtOf(dueStr, '') === new Date(y, mo, da, 0, 0, 0, 0).getTime())

  notifier.scanOnce(new Date(y, mo, da, 0, 5))   // 今天 00:05，远早于 20:52
  check('★★ 未到点不报“待办到期”（20:52 到期，00:05 不弹）',
    !notif.listNotifications().some(n => n.type === 'todo-due' && n.sourceId === timedTodo.id))
  notifier.scanOnce(new Date(y, mo, da + 1, 8, 0))  // 次日 08:00，已经过了那个点
  check('★★ 过了那个点才报（次日 08:00 才有）',
    notif.listNotifications().some(n => n.type === 'todo-due' && n.sourceId === timedTodo.id))
  todos.updateTodo(timedTodo.id, { done: true })
  notifier.scanOnce(new Date(y, mo, da + 1, 8, 0))
  check('带时间的待办完成后同样自动消解',
    !notif.listNotifications().some(n => n.type === 'todo-due' && n.sourceId === timedTodo.id && !n.read))

  // B3. 任务截止：逾期且非终态
  const dlTask = tasks.createTask({ title: '逾期任务', deadline: '2000-01-01' })
  const okTask = tasks.createTask({ title: '正常任务', deadline: '2999-01-01' })
  const doneTask = tasks.createTask({ title: '已完成逾期任务', deadline: '2000-01-01', status: '完成' })
  notifier.scanOnce()
  check('逾期任务产生 task-deadline 通知',
    notif.listNotifications().some(n => n.type === 'task-deadline' && n.sourceId === dlTask.id))
  check('未逾期任务不产生通知',
    !notif.listNotifications().some(n => n.type === 'task-deadline' && n.sourceId === okTask.id))
  check('已完成任务不产生逾期通知',
    !notif.listNotifications().some(n => n.type === 'task-deadline' && n.sourceId === doneTask.id))

  tasks.moveStatus(dlTask.id, '完成')
  notifier.scanOnce()
  check('任务完成后逾期通知消解',
    !notif.listNotifications().some(n => n.type === 'task-deadline' && n.sourceId === dlTask.id && !n.read))

  // B4. 任务超时未回写 → **已停用**（2026-11-05）
  // 旧判据只看「派活 → 现在」，与文件有没有被回写毫无关系：同一张卡会与 task-stalled 各报一条，
  // 而且 agent 一直在干也照报（误报）。这里把“派活多久都不再报”钉死，
  // 否则这段逻辑哪天被“顺手加回来”，面板立刻又回到两条重复提醒。
  const past = Math.floor(Date.now() / 1000) - 48 * 3600
  const tmoTask = tasks.createTask({ title: '派活两天但刚回写过' })
  tasks.updateTask(tmoTask.id, { dispatch_time: String(past) })
  tasks.moveStatus(tmoTask.id, '进行中')   // moveStatus 会把「更新」刷成现在 = 确实有动静
  notifier.scanOnce()
  check('★★ 派活 48 小时但文件刚回写 → **不报 task-timeout**（旧判据在这里就会误报）',
    !notif.listNotifications().some(n => n.type === 'task-timeout' && n.sourceId === tmoTask.id))
  check('★ 也不报“没人接手”（文件刚动过，它确实有动静 —— 两个判据都不许拍脑袋）',
    !notif.listNotifications().some(n => n.type === 'task-stalled' && n.sourceId === tmoTask.id))

  // B5. 解析失败：osNotify 不弹（持续可见型），修复后消解
  const badFile = path.join(TEST_ROOT, 'task-data', 'task-badyaml-001.md')
  fs.writeFileSync(badFile, '---\n标题: [坏 YAML\n状态: 待办\n---\n\n正文\n', 'utf-8')
  const sBad = notifier.scanOnce()
  check('解析失败产生 parse-error 通知', sBad.newNotifications >= 1, JSON.stringify(sBad))
  check('解析失败通知不弹系统通知（osNotify=false 路径存在）',
    notif.listNotifications().some(n => n.type === 'parse-error' && n.sourceId && n.sourceId.includes('task-badyaml-001')))
  // 修复坏文件
  fs.writeFileSync(badFile, '---\nid: task-badyaml-001\n标题: 修好了\n状态: 待办\n---\n\n正文\n', 'utf-8')
  notifier.scanOnce()
  check('解析错误修复后通知消解',
    !notif.listNotifications().some(n => n.type === 'parse-error' && !n.read))

  // B6. 备份失败事件入口
  notifier.reportBackupFailure(2, 'connection refused')
  const bk = notif.listNotifications().find(n => n.type === 'backup-failed')
  check('备份失败写入通知中心', !!bk)
  check('备份失败标题含连续次数', bk && bk.title.includes('2'))
  notifier.resolveBackupFailure()
  check('备份恢复后通知消解',
    !notif.listNotifications().some(n => n.type === 'backup-failed' && !n.read))

  // B7. 扫描器生命周期
  notifier.startScanner(50)
  check('startScanner 后运行中', notifier.getScannerStatus().running === true)
  notifier.stopScanner()
  check('stopScanner 后停止', notifier.getScannerStatus().running === false)

  // B8. 更新包下载完成必须“看得见”（012，2026-09-25）
  // 方寸关窗=缩进托盘：只改设置页状态时用户什么都看不到 → 必须落通知中心 + 弹系统通知
  const stub = require(STUB)
  const origSupported = stub.Notification.isSupported
  stub.Notification.isSupported = () => true
  notifier._setSuppressOsNotify(false)
  const upOk = notifier.notifyUpdateReady('0.2.6')
  check('更新下载完成写入通知中心', upOk === true &&
    notif.listNotifications().some(n => n.type === 'update-downloaded' && n.sourceId === '0.2.6'))
  check('更新下载完成同时弹系统通知（隐藏到托盘也能看见）',
    !!stub.Notification.lastShown && String(stub.Notification.lastShown.title).includes('0.2.6'),
    JSON.stringify(stub.Notification.lastShown))
  check('同版本重复推送被幂等（不刷屏）', notifier.notifyUpdateReady('0.2.6') === false)
  // 2026-11-21：发现新版本时也要主动通知（此前只有窗口开着的一条 toast）。
  const avOk = notifier.notifyUpdateAvailable('0.2.7')
  check('★★ 发现新版本写入通知中心（窗口在托盘也能看见）',
    avOk === true && notif.listNotifications().some(n => n.type === 'update-available' && n.sourceId === '0.2.7'))
  check('★ 发现新版本同时有中文标签与系统通知',
    !!stub.Notification.lastShown && String(stub.Notification.lastShown.title).includes('0.2.7'))
  const updaterSrc0 = fs.readFileSync(path.join(SRC, 'main', 'updater.ts'), 'utf-8')
  const avBranch = updaterSrc0.slice(updaterSrc0.indexOf("autoUpdater.on('update-available'"), updaterSrc0.indexOf("autoUpdater.on('update-not-available'"))
  check('★★ updater 的 update-available 分支调用了 notifyUpdateAvailable（不只发渲染层事件）',
    /notifyUpdateAvailable\(/.test(avBranch), avBranch.slice(0, 200))
  notifier.notifyUpdateReady('0.2.7')
  check('★★ 下载完成后“发现新版本”那条被消解（同版本不挂两条）',
    !notif.listNotifications().some(n => n.type === 'update-available' && n.sourceId === '0.2.7'))
  const updaterSrc = fs.readFileSync(path.join(SRC, 'main', 'updater.ts'), 'utf-8')
  const dlBranch = updaterSrc.slice(updaterSrc.indexOf("autoUpdater.on('update-downloaded'"), updaterSrc.indexOf("autoUpdater.on('error'"))
  check('updater 的 update-downloaded 分支调用了 notifyUpdateReady（防再次静默丢失）',
    /notifyUpdateReady\(/.test(dlBranch))
  check('updater 仍保留渲染层事件（设置页进度不丢）', /update:downloaded/.test(dlBranch))
  stub.Notification.isSupported = origSupported
  notifier._setSuppressOsNotify(true)
  notif.clearAll()

  // ══ B8b. 免打扰 + 点通知回到对象（2026-10-29 · dsh-notify-tray 借鉴 #1/#2）══════
  // 病根两条：
  //   ① 窗口正看着方寸时照样弹系统气泡 —— 面板里已经有红点，再弹一个只是打断；
  //   ② 点通知只能把整窗拉到前台 —— 通知说“任务逾期：X”，用户点了还得自己去找那张卡。
  {
    const stub2 = require(STUB)
    const origSup2 = stub2.Notification.isSupported
    stub2.Notification.isSupported = () => true
    stub2.Notification.lastShown = null
    notifier._setSuppressOsNotify(false)

    // ① 聚焦时静默（但通知中心照样留一条）
    notifier._setFocusProbe(() => true)
    const okFocused = notifier.notifyUpdateReady('0.3.1')
    check('★★ 窗口正看着 → 不弹系统通知（只留红点）',
      okFocused === true && stub2.Notification.lastShown === null,
      JSON.stringify(stub2.Notification.lastShown))
    check('  但通知中心仍然记了这条（不弹 ≠ 不记账）',
      notif.listNotifications().some(n => n.sourceId === '0.3.1'))

    // ② 不在前台时照常弹
    notifier._setFocusProbe(() => false)
    const okBg = notifier.notifyUpdateReady('0.3.2')
    check('★ 窗口在后台 → 照常弹（免打扰不能变成"永远不提醒"）',
      okBg === true && !!stub2.Notification.lastShown
      && String(stub2.Notification.lastShown.title).includes('0.3.2'),
      JSON.stringify(stub2.Notification.lastShown))

    // ③ 点通知 → 聚焦窗口 + 把 type/sourceId 交给渲染层
    const fakeWin = {
      shown: false, focused: false, sent: null,
      isDestroyed: () => false, isMinimized: () => false,
      restore() {}, show() { this.shown = true }, focus() { this.focused = true },
      webContents: { send: (ch, p) => { fakeWin.sent = { ch, p } } },
    }
    stub2.BrowserWindow._setTestWindows([fakeWin])
    const lastN = stub2.Notification.last
    if (lastN && lastN.click) lastN.click()
    check('★★ 点系统通知 → 窗口恢复并聚焦', fakeWin.shown === true && fakeWin.focused === true)
    check('★★ 点系统通知 → 发 notify:focus，带 type 与 sourceId（渲染层据此开卡）',
      !!fakeWin.sent && fakeWin.sent.ch === 'notify:focus'
      && fakeWin.sent.p && fakeWin.sent.p.sourceId === '0.3.2',
      JSON.stringify(fakeWin.sent))
    stub2.BrowserWindow._setTestWindows([])
    notifier._setFocusProbe(null)
    stub2.Notification.isSupported = origSup2
    notifier._setSuppressOsNotify(true)
    notif.clearAll()

    // 源码守卫：两处接线缺一个，这条链就是纸面功能
    const preloadSrc = fs.readFileSync(path.join(SRC, 'preload', 'index.ts'), 'utf-8')
    check('源码守卫：preload 暴露 onNotifyFocus（不暴露 = 渲染层永远收不到）',
      /onNotifyFocus:\s*\(cb/.test(preloadSrc) && /notify:focus/.test(preloadSrc))
    const notifierSrc = fs.readFileSync(path.join(SRC, 'main', 'services', 'notifier.ts'), 'utf-8')
    check('源码守卫：push 里给系统通知绑了 click → focusSource',
      /osNotify\([\s\S]{0,220}?focusSource\(input\.type/.test(notifierSrc))
    check('源码守卫：osNotify 先判窗口聚焦（免打扰不是靠调用方自觉）',
      /function osNotify[\s\S]{0,400}?windowFocused\(\)/.test(notifierSrc))
  }


  // ══ B9. 阻塞链断裂（2026-10-01 用户定稿 B 类）═══════════════════════════
  // 真实案例：task-20260910-001 依赖的 task-20260910-002 只在 .trash 里，链断了但毫无表示。
  const depA = tasks.createTask({ title: '会被删的依赖' })
  const needA = tasks.createTask({ title: '依赖它的任务', blockers: [depA.id] })
  const depB = tasks.createTask({ title: '健在的依赖' })
  const needB = tasks.createTask({ title: '依赖健在者', blockers: [depB.id] })
  notifier.scanOnce()
  check('★ 依赖健在时不产生断裂通知（不是逢阻塞就报）',
    !notif.listNotifications().some(n => n.type === 'blocker-broken'))
  const trashDir = path.join(TEST_ROOT, 'task-data', '.trash')
  const beforeTrash = new Set(fs.existsSync(trashDir) ? fs.readdirSync(trashDir) : [])
  tasks.deleteTask(depA.id)
  const trashed = fs.existsSync(trashDir) ? fs.readdirSync(trashDir).filter(f => !beforeTrash.has(f)) : []
  check('依赖被删除（进了 .trash）', trashed.length >= 1, JSON.stringify(trashed))
  notifier.scanOnce()
  const bks = notif.listNotifications().filter(n => n.type === 'blocker-broken' && n.sourceId === needA.id)
  check('★★ 依赖进回收站 → 阻塞链断裂通知（本例的真实场景）', bks.length === 1, String(bks.length))
  check('★★ 文案不再写“阻塞链断裂”黑话（暮雨 2026-11-21：“我到现在都不懂阻塞链断裂是什么”）',
    bks.length === 1 && !/阻塞链断裂/.test(String(bks[0].title) + String(bks[0].body))
      && /依赖/.test(String(bks[0].title)),
    bks[0] && (bks[0].title + ' / ' + bks[0].body))
  check('★ 文案点明缺的是哪个 id（否则没法顺着去修）',
    bks.length === 1 && String(bks[0].body).includes(depA.id), bks[0] && bks[0].body)
  check('★ 只报真断的那条（健在的 needB 不报）',
    !notif.listNotifications().some(n => n.type === 'blocker-broken' && n.sourceId === needB.id))
  const sBk2 = notifier.scanOnce()
  check('重复扫描不增殖（指纹 = 任务×缺失源）', sBk2.newNotifications === 0, JSON.stringify(sBk2))
  if (trashed[0]) tasks.restoreTrashItem(trashed[0])
  notifier.scanOnce()
  check('★★ 从回收站还原后通知自动消解（不留僵尸）',
    !notif.listNotifications().some(n => n.type === 'blocker-broken' && !n.read))
  notif.clearAll()

  // ══ B10. 进行中却没动静 → **已从通知中心退出**（2026-11-05）══════════════
  // 暮雨：“这个任务没动静的消息有什么用吗？我又能做什么？我什么都做不了。”
  // 判据本身没错（`findStalledTasks` 还在，监控台的“僵尸卡”用它），错的是**在哪儿说**：
  // 它把“干完了没关单 / 在忙别的 / 真没人做”三种原因压成一句“没人接手”，
  // 而三种情况下用户要做的事完全不同；方寸也没有观测外部 agent 在不在干活的能力
  // （`ai-trace.jsonl` 只记方寸自己发起的调用）。
  // → 判据搬进整理体检（`services/cleanup.ts: pickStalled`，由 e2e-cleanup 验）。
  //   这里只钉两件事：**不再产生通知**、**历史残留被清掉**。
  const stTask = tasks.createTask({ title: '点进行中后没人回写' })
  tasks.moveStatus(stTask.id, '进行中')
  // 把 更新 拨回 3 天前 = “点了进行中之后 72 小时没有任何写入”
  const stPath = path.join(TEST_ROOT, 'task-data', `${stTask.id}.md`)
  let stTxt = fs.readFileSync(stPath, 'utf-8')
  const staleIso = new Date(Date.now() - 72 * 3600_000).toISOString()
  const updRe = /^([ \t]*)(?:更新|updated):.*$/m
  stTxt = updRe.test(stTxt)
    ? stTxt.replace(updRe, `$1更新: ${staleIso}`)
    : stTxt.replace(/^---\r?\n/, `---\n更新: ${staleIso}\n`)
  fs.writeFileSync(stPath, stTxt, 'utf-8')
  notifier.scanOnce()
  check('★★ 72 小时没写入 → **不再**产生 task-stalled 通知（判据已挪进整理体检）',
    !notif.listNotifications().some(n => n.type === 'task-stalled' && n.sourceId === stTask.id))
  // 判据本体没被改坏：监控台还在用它，且仍然只认“进行中”
  const zeroHits = tasks.findStalledTasks(0)
  check('★★ findStalledTasks 仍只返“进行中”（待办/待验收/完成一律不扫 —— 换了出口，口径不变）',
    zeroHits.length >= 1 && zeroHits.every(t => tasks.readTask(t.id) && tasks.readTask(t.id).fm.status === '进行中'),
    JSON.stringify(zeroHits.map(t => t.id)))
  check('★ 这张 72 小时没写的卡确实被它算出来了（不是靠通知才算“有动静”）',
    zeroHits.some(t => t.id === stTask.id), JSON.stringify(zeroHits.map(t => t.id)))
  // 历史残留：面板里不许留再也刷不新的僵尸
  const legacyStalled = notif.pushNotification({ type: 'task-stalled', level: 'warning', title: '历史残留', sourceId: 'legacy-st', key: 'stalled' })
  check('  前置：先造一条历史 task-stalled 通知', !!legacyStalled.notification)
  notifier.scanOnce()
  check('★★ 历史 task-stalled 被一次性清掉（面板里不留僵尸条目）',
    !notif.listNotifications().some(n => n.type === 'task-stalled'))
  notif.clearAll()

  // ══ B10b. 待验收等你拍板（2026-11-05 暮雨：“有用的东西不提醒，没用的东西会冒出来”）══
  // 这是全站唯一「既有动作又有时间性」的一条：agent 交了活，你不点头整条链就停着
  // （不归档、不驳回、下一格也推不动）。此前它**一条通知都没有** ——
  // 而“任务没动静”（用户什么也做不了）反倒有两份。
  let ncChanges = 0
  notif.setNotificationChangeHook(() => { ncChanges++ })
  const rvTask = tasks.createTask({ title: '等我拍板的卡', project: 'demo' })
  tasks.moveStatus(rvTask.id, '待验收')
  notifier.scanOnce()
  const rvNotifs = notif.listNotifications().filter(n => n.type === 'task-review' && n.sourceId === rvTask.id)
  check('★★ 状态“待验收” → 产生 task-review（此前这类卡一条通知都没有）',
    rvNotifs.length === 1, String(rvNotifs.length))
  check('★★ task-review 带所属项目（按项目订阅的数据源，不是只在界面猜）',
    rvNotifs.length === 1 && rvNotifs[0].project === 'demo',
    JSON.stringify(rvNotifs[0] && { project: rvNotifs[0].project, type: rvNotifs[0].type }))
  check('★ 产生通知时广播了变更（渲染层不用等 30s 轮询）', ncChanges >= 1, 'changes=' + ncChanges)
  check('★ 标题点出“等你拍板”（不是又一句“任务状态变更”）',
    rvNotifs.length === 1 && /等你拍板/.test(String(rvNotifs[0].title)),
    rvNotifs[0] && rvNotifs[0].title)
  check('★★ 正文写明**你能做的两件事**（通过 / 打回），不是只描述现状',
    rvNotifs.length === 1 && /通过/.test(String(rvNotifs[0].body)) && /打回/.test(String(rvNotifs[0].body)),
    rvNotifs[0] && rvNotifs[0].body)
  notifier.scanOnce()
  check('★ 指纹固定为 review（重复扫描不增殖）',
    notif.listNotifications().filter(n => n.type === 'task-review' && n.sourceId === rvTask.id).length === 1)
  // 反例：其它状态一律不催
  const otherTodo = tasks.createTask({ title: '待办不该催拍板' })
  const otherDone = tasks.createTask({ title: '完成不该催拍板' })
  tasks.moveStatus(otherDone.id, '完成')
  notifier.scanOnce()
  check('★★ 反例：待办 / 完成的卡不产生 task-review（催的是“等你点头”，不是所有卡）',
    !notif.listNotifications().some(n => n.type === 'task-review'
      && (n.sourceId === otherTodo.id || n.sourceId === otherDone.id)))
  // 拍板 → 自动消解（resolveNotifications 是**移除**，不是标已读）。
  // 2026-11-21：不只要“扫描后消失”，还要**签收当下就消失** —— 用户点完成时面板正开着，
  // 等 60s 扫描或关掉重开都算僵尸。终态回调里直接消解。
  const autoClose = require(path.join(DIST, 'services', 'logAutoClose.js'))
  autoClose.installLogAutoClose()
  const changesBeforeDone = ncChanges
  tasks.moveStatus(rvTask.id, '完成')
  check('★★ 拍板（转完成）当下 task-review 就被移除，不用等下一轮扫描（面板不挂僵尸）',
    !notif.listNotifications().some(n => n.type === 'task-review' && n.sourceId === rvTask.id))
  check('★ 消解也广播了变更（面板开着会立刻刷新）', ncChanges > changesBeforeDone,
    'before=' + changesBeforeDone + ' after=' + ncChanges)
  autoClose.uninstallLogAutoClose()
  notifier.scanOnce()
  check('★★ 拍板（转完成）后 task-review 被移除（扫描兜底也不留僵尸）',
    !notif.listNotifications().some(n => n.type === 'task-review' && n.sourceId === rvTask.id))
  notif.setNotificationChangeHook(null)

  // ══ B10c. 已删的 task-timeout（2026-11-05）═══════════════════════════════
  // 它只看「派活 → 现在」，与文件有没有被回写毫无关系 —— 同一张卡会与 task-stalled 各报一条，
  // 而且 agent 一直在干也照报（误报）。保留判据更准的那条（stalled 看“文件真没动”）。
  const legacy = notif.pushNotification({ type: 'task-timeout', level: 'warning', title: '历史残留', sourceId: 'task-legacy', key: 'timeout' })
  check('  前置：先造一条历史 timeout 通知', !!legacy.notification)
  const stillWriting = tasks.createTask({ title: '派活很久但一直在回写' })
  tasks.moveStatus(stillWriting.id, '进行中')
  notifier.scanOnce()
  check('★★ 不再产生新的 task-timeout（与 stalled 重复且会误报）',
    !notif.listNotifications().some(n => n.type === 'task-timeout' && n.sourceId === stillWriting.id))
  check('★★ 历史残留的 timeout 通知被一次性清掉（面板里不留再也刷不新的僵尸）',
    !notif.listNotifications().some(n => n.type === 'task-timeout'))

  // ══ B11. 超期清理（2026-10-08 用户拍板：error 永不清，已读 info/warning 30 天）
  // ⚠ 先清干净：上一段（B10c）的 scanOnce 可能顺手产出了别的通知（结构地图过期 / 技能漂移…），
  //   会混进下面「清理后只剩 error 一条」的计数里。这条断言要验的是 cleanupExpired 本身，
  //   不是"整轮别的地方不产通知" —— 不清就变成了拿别人的产出去判它，红了也说明不了问题（2026-11-19 实测 2≠1）。
  notif.clearAll()
  notif._setExpiryForTest(-1000)
  const oldWarn = notif.pushNotification({ type: 'task-stalled', level: 'warning', title: '旧 warning', sourceId: 'x', key: 'x' })
  const oldInfo = notif.pushNotification({ type: 'update-downloaded', level: 'info', title: '旧 info', sourceId: 'y', key: 'y' })
  const oldErr = notif.pushNotification({ type: 'parse-error', level: 'error', title: '旧 error', sourceId: 'z', key: 'z' })
  notif.markRead(oldWarn.notification.id)
  notif.markRead(oldInfo.notification.id)
  notif.markRead(oldErr.notification.id)
  const cleaned = notif.cleanupExpired()
  check('★★ 已读 warning/info 超期被清理', cleaned === 2, String(cleaned))
  check('★ error 永不清理（还在列表里）', notif.listNotifications().some(n => n.type === 'parse-error'))
  check('★ 清理后只剩 error 一条', notif.listNotifications().length === 1, String(notif.listNotifications().length))
  notif.clearAll()
  notif._setExpiryForTest(-1000)
  const unreadN = notif.pushNotification({ type: 'task-stalled', level: 'warning', title: '未读不清理', sourceId: 'u', key: 'u' })
  const c2 = notif.cleanupExpired()
  check('★ 未读通知超期也不清理', c2 === 0 && notif.listNotifications().length === 1, String(c2))
  notif.clearAll()
  notif._setExpiryForTest(30 * 24 * 3600_000)

  // ══ C. IPC / preload 接线（源码断言，防漂移） ═══════════════════════════
  const ipcSrc = fs.readFileSync(path.join(SRC, 'main', 'ipc.ts'), 'utf-8')
  const preloadSrc = fs.readFileSync(path.join(SRC, 'preload', 'index.ts'), 'utf-8')
  for (const ch of ['notifications:list', 'notifications:unreadCount', 'notifications:markRead',
    'notifications:markAllRead', 'notifications:delete', 'notifications:clear', 'notifications:scan']) {
    check(`IPC handler 通道存在: ${ch}`, ipcSrc.includes(`'${ch}'`))
  }
  for (const api of ['notificationsList', 'notificationsUnreadCount', 'notificationsMarkRead',
    'notificationsMarkAllRead', 'notificationsDelete', 'notificationsClear', 'notificationsScan']) {
    check(`preload 暴露 API: ${api}`, preloadSrc.includes(api))
  }
  const entrySrc = fs.readFileSync(path.join(SRC, 'index.ts'), 'utf-8')
  check('真实入口启动扫描器', entrySrc.includes('startScanner'))
  check('真实入口退出时停止扫描器', entrySrc.includes('stopScanner'))

  // C2. 2026-10-01 用户定稿：只加这两类 + 形态（不弹系统通知）+ 渲染层有标签
  const notifierSrc = fs.readFileSync(path.join(SRC, 'main', 'services', 'notifier.ts'), 'utf-8')
  check('扫描器接了“阻塞链断裂”检测', notifierSrc.includes('detectBrokenBlockers'))
  // 2026-11-05：“进行中没动静”已从扫描器退出（挪进整理体检），这里改成**反向守卫** ——
  // 它不许被顺手加回来：加回来的后果是同一批卡又会被反复播报，而用户对此无能为力。
  check('★★ 扫描器**不再**接“进行中没动静”（判据已挪进整理体检，回来就是回归）',
    !notifierSrc.includes('findStalledTasks'))
  check('★★ 两个已停用类型都在扫描时被清场（历史残留不许留在面板里当僵尸）',
    notifierSrc.indexOf("resolveNotifications('task-timeout')") >= 0 &&
    notifierSrc.indexOf("resolveNotifications('task-stalled')") >= 0)
  check('★ 新类型 osNotify:false（角标红点+面板，不弹系统通知 —— 用户拍板的形态）',
    /'blocker-broken'[\s\S]{0,260}?osNotify:\s*false/.test(notifierSrc) &&
    /'task-review'[\s\S]{0,260}?osNotify:\s*false/.test(notifierSrc))
  // P0-4 / P0-5 的三层接线（ipc → preload → 渲染层）：少一层就等于功能不存在
  const ipcSrc2 = fs.readFileSync(path.join(SRC, 'main', 'ipc.ts'), 'utf-8')
  const preSrc = fs.readFileSync(path.join(SRC, 'preload', 'index.ts'), 'utf-8')
  check('★ IPC 有扫描器状态通道（P0-4）', ipcSrc2.includes('notifications:scannerStatus'))
  check('★ IPC 有静音表读取/恢复通道（P0-5）',
    ipcSrc2.includes('notifications:listMuted') && ipcSrc2.includes('notifications:unmuteAll'))
  check('★ preload 暴露三条新通道', preSrc.includes('notificationsScannerStatus')
    && preSrc.includes('notificationsListMuted') && preSrc.includes('notificationsUnmuteAll'))
  const notifierSrc2 = fs.readFileSync(path.join(SRC, 'main', 'services', 'notifier.ts'), 'utf-8')
  check('★★ 扫描异常落应用日志（此前 catch{} 静默吞 = 停摆无人知）',
    /catch \([^)]*\) \{[\s\S]{0,160}?appLog\.error\('notifier'/.test(notifierSrc2))
  // 2026-10-31：标签表已随通知中心搬进 `composables/useNotifications.ts` → 扫全部渲染层源码。
  const appSrc = require('./_sources.cjs').rendererSource()
  check('★ 渲染层给三类都配了标签（否则面板显示裸 type 名）',
    appSrc.includes("'blocker-broken'") && appSrc.includes("'task-stalled'") && appSrc.includes("'task-review'"))
  check('★★ 新增的 task-review 也进了“点击可直达对象”的白名单（否则点了只是回到窗口，还得自己找）',
    /includes\(t\)[\s\S]{0,120}?'task-review'/.test(appSrc) || (appSrc.match(/task-review/g) || []).length >= 3,
    'task-review 出现次数=' + (appSrc.match(/task-review/g) || []).length)
  const tasksSrc = fs.readFileSync(path.join(SRC, 'main', 'data', 'tasks.ts'), 'utf-8')
  check('★ C 类判据是“文件多久没写”而不是“派活后多久”（真回写检查）',
    /findStalledTasks[\s\S]{0,400}?taskLastTouchedMs/.test(tasksSrc))
  check('★ B 类把归档区算进"健在"（归档 = 链被解开，不是断裂）',
    /detectBrokenBlockers[\s\S]{0,300}?loadAllTasksRaw\('all'\)/.test(tasksSrc))

  // ── 决策待审批通知的三层接线（2026-12-09 · 卡 bc08cefc）────────────────────
  // 少一层就等于功能不存在：主进程有函数、界面没入口 → 用户照样不知道。
  const decIpcSrc = fs.readFileSync(path.join(SRC, 'main', 'decision-ipc.ts'), 'utf-8')
  check('★ 决策增删改后即时同步通知（不靠 60s 主扫描兜底）',
    (decIpcSrc.match(/syncDecisionPendingNotifications/g) || []).length >= 1
    && (decIpcSrc.match(/syncDecisionNotify\(\)/g) || []).length >= 4)
  check('★★ 主扫描也接了「决策待审批」（老进程/测试环境兜底）',
    /syncDecisionPendingNotifications/.test(notifierSrc2))
  check('★★ 三层接线：IPC 通道 + preload API + 渲染层开关与点击直达',
    decIpcSrc.includes('decisionNotifyPending') && preSrc.includes('decisionNotifyPending')
    && appSrc.includes("'decision-pending'") && appSrc.includes('decisionNotifyPending'))
  const decBoardSrc = fs.readFileSync(path.join(SRC, 'renderer', 'components', 'DecisionBoard.vue'), 'utf-8')
  check('★ 决策页有「待审批提醒」开关（关掉不等于隐藏待审批那一列）',
    decBoardSrc.includes('data-dec="notify-pending"') && decBoardSrc.includes('decisionNotify'))

  // ══ 汇总 ═════════════════════════════════════════════════════════════
  console.log('─'.repeat(50))
  console.log(`通过 ${pass} / 失败 ${fail}`)
  if (fail > 0) {
    console.log('失败项：')
    for (const f of failures) console.log('  - ' + f)
    process.exitCode = 1
  }
}

try {
  main()
} catch (e) {
  console.error('测试框架异常：', e)
  process.exitCode = 1
}
