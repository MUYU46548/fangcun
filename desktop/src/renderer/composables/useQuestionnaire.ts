/**
 * 问卷弹窗的状态与数据逻辑（2026-12-14 · 拆组件最后一刀 · composables）
 *
 * 由来：模板侧连拆 5 刀后 `QuestionnaireModal.vue` 仍有 1219 行，大头是 script（约 920 行状态与 IPC 逻辑）。
 * 卡 22149a16 的判据是“单文件 ≤ 400 行”—— 光抽模板子组件到不了，必须把状态搬进 composable。
 *
 * 这一刀只做**整块搬出**（逻辑逐行不动，只把 emit / props 换成宿主回调），
 * 所以行为可由现有 1709 条渲染层断言直接兜住；下一次再把内部按 list / deck / extras 切三块。
 *
 * ⚠ 不要在这里拼 UI 文案：组件只负责摆，措辞在组件里。
 */
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { projectLabel } from './useProjectNames'
import { groupDecks } from '../../shared/deckGroups'
import { copyText as copyToClipboard } from '../../shared/clipboard'
import { toPlain } from '../../shared/plain'
import { buildDeckAuthoringPrompt } from '../../shared/qnPrompts'
import { parsePlanLast, planLastKey } from '../../shared/planContinue'
import { formatLocalStamp, localDay } from '../../shared/time'

export interface QnHostOptions {
  /** 从通知点进来时直接开那一卷（只在初 mount 生效） */
  initialDeck?: string
  toast: (msg: string, kind?: string) => void
  /** 组件里那个“继续上次规划”按钮的回调（函数名 continuePlan 留给组件内部的方法） */
  onContinuePlan: (payload: { project: string; decision: string; better: string }) => void
}

export function useQuestionnaire(opts: QnHostOptions) {
  const { initialDeck, toast, onContinuePlan } = opts

  // UI 基座 · 第一刀迁移（2026-11-07）：本轮新增的三个按钮走 components/ui/Button.vue
  // 列表分组口径（2026-11-11）：待答 / 已处理 / 历史卷三条的判定在纯函数里，e2e 能直接断言
  // P22（2026-12-06）：卷批准后可“继续上次规划”—— 14 天 / 两问非空的口径只在这一处

  /**
   * 从通知点进来时直接开那一卷（2026-11-11 暮雨：“新问卷完全无提示”）。
   * 只在初 mount 生效：之后再传值不抢用户当前正在看的题。
   */

  interface QOpt { k: string; t: string; d: string }
  interface QItem { id: string; nav: string; ask: string; options: QOpt[]; src: string; line: string; look: string; prefilled: boolean; prefilledNote: string }
  interface QParked { q: string; need: string; when: string }
  interface QParsed {
    title: string; layer: string; questions: QItem[]
    lookTable: { nm: string; ds: string; url: string }[]
    /** “预埋”——现在答不了的那些题（样本里叫“裁决层预埋”或“摊不开的”） */
    parked: QParked[]
    /** 预埋表的表头（原样；两份样本说法不同，硬编一种就会写成错标题） */
    parkedHead: string[]
  }
  interface QAns { kind: 'pick' | 'skip' | 'reject' | 'askback' | 'amend' | 'void' | 'self'; k?: string; text?: string }
  interface QDeckBrief {
    deck: string; title: string; layer: string; total: number; answered: number
    approved: boolean; voided?: boolean; project?: string; costGaps?: number; error?: string
    /** 2026-11-11 问卷管理：取代关系 / 归档 / 引用数 / 批准天数（主进程算好，界面不算） */
    supersedes?: string; replacedBy?: string; archived?: boolean
    ageDays?: number; refCount?: number; approvedAt?: string
    /** 已交付题数（卡完成的回程） */
    delivered?: number
  }

  const api = () => (window as any).tegula

  const decks = ref<QDeckBrief[]>([])
  /**
   * 列表分组（2026-11-10 用户报障：“问卷越堆越多，后续管理问卷本身将成为一大难题”）。
   * 已知的账：一次首战就留下 4 卷（含 1 卷被反问后重写）。照这个速度，一个月就是几十卷 ——
   * 所以列表必须先回答“哪几卷还要我处理”：待答在前，已批准/已作废/被取代/历史卷都收起。
   *
   * ⚠ 2026-11-11 补的**第一条硬判据**：被取代的卷**不许再出现在待答里** ——
   *   哪怕它还有未答题。它的问题已经被 v2 重问过了，把它摆在“待答”就是让人去答一份废卷。
   */
  /**
   * 列表分组（2026-11-10 用户报障：“问卷越堆越多，后续管理问卷本身将成为一大难题”）。
   * 口径在 `shared/deckGroups.ts`（纯函数，可被 e2e 拿 40 个假卷直接断言）——
   * 组件只负责渲染，不在模板里再写一遍过滤条件。
   */
  const groups = computed(() => groupDecks(decks.value as any))
  const pendingDecks = computed(() => groups.value.pending as QDeckBrief[])
  const doneDecks = computed(() => groups.value.done as QDeckBrief[])

  /**
   * P22（2026-12-06 · 问卷 S3=A）：这卷若是从规划派单来的，已批准后可以“继续上次规划”。
   *
   * 为什么用 prefs 里的一条记录而不是改卷格式：改格式要动问卷文件契约与跨语言解析，
   * 而这里只需要"上次往这个项目派规划时填的两问" —— 记录丢了最多是不显示按钮，不会骗人。
   * 三条边界：
   *   ① 只认 14 天内的记录（太久以前的靶子拿来做今天的规划，等于换了个问题）；
   *   ② decision / better 任一为空 → 不显示（宁可不给按钮，也不替用户编靶子）；
   *   ③ 项目认不出来 → 不显示。
   */
  const deckProject = ref('')
  const planLast = ref<null | { decision: string; better: string; at: number }>(null)

  async function loadPlanLast(): Promise<void> {
    planLast.value = null
    const project = String(deckProject.value || '').trim()
    if (!project) return
    try {
      const p: any = await api().prefsGet()
      // 口径在 shared/planContinue（14 天 / 两问非空 / 时间戳有效），界面不再自己算一套
      planLast.value = parsePlanLast(p ? p[planLastKey(project)] : null)
    } catch { /* 读不到就不显示（不猜） */ }
  }

  function continuePlan(): void {
    const rec = planLast.value
    const project = String(deckProject.value || '').trim()
    if (!rec || !project) return
      onContinuePlan({ project, decision: rec.decision, better: rec.better })
  }
  /**
   * 2026-12-03（第三刀）：原来“已处理”收在一行小字后面（`showDone`），答完的卷等于消失 ——
   * 用户原话“问卷 1 份找不到”。现在待答 / 已答**两段同屏**，再加一条筛选（看哪段 + 哪个项目）。
   * `showDone` / `visibleDecks` 随之退休（保留注释，防止下一个人又加回去）。
   */
  const listStatus = ref<'all' | 'pending' | 'done'>('all')
  /** 项目筛：只列**真的出现过**的项目（拿 registry 全表去铺一排空项目没意义） */
  const listProject = ref('')
  const deckProjects = computed(() => Array.from(new Set(
    decks.value.map((d) => String(d.project || '').trim()).filter(Boolean),
  )).sort())
  const matchesProject = (d: QDeckBrief): boolean => !listProject.value || String(d.project || '') === listProject.value
  const filteredPending = computed(() => pendingDecks.value.filter(matchesProject))
  const filteredDone = computed(() => doneDecks.value.filter(matchesProject))
  /**
   * 渲染用的分段：待答在前、已答在后；按 `listStatus` 收窄。
   * 空段不渲染（“0 卷”占位会被读成“这里有东西”）。
   */
  const deckSections = computed(() => {
    const out: { key: string; label: string; hint: string; rows: QDeckBrief[] }[] = []
    if (listStatus.value !== 'done' && filteredPending.value.length) {
      out.push({
        key: 'pending',
        label: `待答 · ${filteredPending.value.length} 卷`,
        hint: '只有这些还在等你答',
        rows: filteredPending.value,
      })
    }
    if (listStatus.value !== 'pending' && filteredDone.value.length) {
      out.push({
        key: 'done',
        label: `已答 · ${filteredDone.value.length} 卷`,
        hint: '最近处理的在前（已批准 / 已作废 / 已被取代）—— 答过的卷不会消失',
        rows: filteredDone.value,
      })
    }
    return out
  })
  /** 历史卷（已归档）：不占列表，但**仍然参与裁决** —— 只是“翻旧账时再来找” */
  const showArchived = ref(false)
  const archivedDecks = computed(() => groups.value.archived as QDeckBrief[])

  // ── 搜索（2026-11-11）────────────────────────────────────────────────────
  // 卷名 / 标题 / 项目 / **题面** 都搜（判据原文：输“备份”要能同时命中卷名与题面）。
  // 题面只有主进程读得到卷文件，所以走 IPC；输入防抖 250ms，避免每敲一个字都扫一遍。
  const q = ref('')
  const searchRows = ref<QDeckBrief[]>([])
  const searchHits = ref<Record<string, string[]>>({})
  const searchBusy = ref(false)
  let searchTimer: ReturnType<typeof setTimeout> | null = null
  watch(q, () => {
    if (searchTimer) clearTimeout(searchTimer)
    if (!String(q.value || '').trim()) {
      searchRows.value = []
      searchHits.value = {}
      return
    }
    searchTimer = setTimeout(runSearch, 250)
  })
  async function runSearch(): Promise<void> {
    const term = String(q.value || '').trim()
    if (!term) return
    searchBusy.value = true
    try {
      const r: any = await api().questionnaireSearch(term)
      searchRows.value = Array.isArray(r?.decks) ? r.decks : []
      searchHits.value = (r && r.hits) || {}
    } catch (e: any) {
      toast('搜索失败：' + (e?.message || e), 'error')
    } finally {
      searchBusy.value = false
    }
  }

  // ── 归档（2026-11-11）────────────────────────────────────────────────────
  // 判据：已批准 ≥30 天**且没有任何卡引用**。两个条件都在主进程判（数据层），
  // 界面只负责把“能归档的”摆出来、把“为什么不能”说清。
  const archivable = ref<QDeckBrief[]>([])
  const archivableBlocked = ref<{ deck: string; why: string }[]>([])
  const archiveBusy = ref(false)
  const archiveMsg = ref('')
  const archivedNow = ref(false)
  /**
   * 题库进度（2026-11-10）：一个项目几十上百道题时，“还剩多少没问”必须一眼看得见，
   * 否则每开一卷都像从头开始。数据来自主进程（listDecks / getDeck 带回来的 bank）。
   */
  const bank = ref<{ total: number; answered: number; open: number; blacklist: number } | null>(null)

  // ── 题库 ↔ 卷 关系视图（0.7.0 P11）────────────────────────────────────────
  // 卷多到几十份以后，用户真正问的是两句：“这条结论是从哪卷来的？”“哪条还没落地？”
  // 关系全在主进程算（`questionBank.bankRelations` 是纯函数，能 node 直跑断言），界面只摆。
  const showBank = ref(false)
  const bankBusy = ref(false)
  const bankRows = ref<any[]>([])
  const bankStat = ref<{ questions: number; withDeck: number; withCard: number; orphan: number; answeredNoCard: number } | null>(null)
  const bankMsg = ref('')

  async function toggleBank(): Promise<void> {
    showBank.value = !showBank.value
    if (!showBank.value) return
    if (bankBusy.value) return
    bankBusy.value = true
    bankMsg.value = ''
    try {
      const r: any = await api().questionnaireBankRelations('')
      bankRows.value = Array.isArray(r?.rows) ? r.rows : []
      bankStat.value = r?.stats || null
      const s = bankStat.value
      bankMsg.value = s
        ? `${s.questions} 题 · 有卷问过 ${s.withDeck} · 已开单 ${s.withCard} · 没卷问过 ${s.orphan} · 答了还没开单 ${s.answeredNoCard}`
        : ''
    } catch (e: any) {
      bankRows.value = []
      bankMsg.value = '读题库关系失败：' + (e?.message || e)
    } finally {
      bankBusy.value = false
    }
  }

  // ── 多卷批量处置（P11）───────────────────────────────────────────────────
  // 判据不是“批量按钮能点”，是**失败逐条点名**：某一卷卷面坏掉时它什么都不改、并被报出来，
  // 其余照做。这条口径在数据层（`batchDeckAction`），界面只显示 done / failed 两栏。
  const batchMode = ref(false)
  const batchSel = ref<string[]>([])
  const batchBusy = ref(false)
  const batchMsg = ref('')

  function toggleBatch(): void {
    batchMode.value = !batchMode.value
    batchSel.value = []
    batchMsg.value = ''
  }

  function toggleBatchSel(name: string): void {
    batchSel.value = batchSel.value.includes(name)
      ? batchSel.value.filter((x) => x !== name)
      : [...batchSel.value, name]
  }

  async function runBatch(action: 'archive' | 'void'): Promise<void> {
    if (batchBusy.value || !batchSel.value.length) return
    const decks = [...batchSel.value]
    let reason = ''
    if (action === 'void') {
      reason = window.prompt('作废理由（会写进卷的答案文件）', '批量处置：不再需要') || ''
      if (!reason.trim()) return
    }
    batchBusy.value = true
    batchMsg.value = ''
    try {
      const r: any = await api().questionnaireBatchAction({ decks, action, reason })
      const done = Array.isArray(r?.done) ? r.done : []
      const failed = Array.isArray(r?.failed) ? r.failed : []
      batchMsg.value = String(r?.note || '')
      if (failed.length) {
        toast(`批量${action === 'void' ? '作废' : '归档'}：成功 ${done.length} 卷、失败 ${failed.length} 卷 —— `
          + failed.map((f: any) => `${f.deck}（${f.error}）`).join('；'), 'error')
      } else {
        toast(batchMsg.value, 'success')
      }
      batchMode.value = false
      batchSel.value = []
      await loadList()
      if (showBank.value) await toggleBankProxy()
    } catch (e: any) {
      batchMsg.value = '批量处置失败：' + (e?.message || e)
    } finally {
      batchBusy.value = false
    }
  }

  /** 批量之后重算关系视图（不切换开关，只刷新数据） */
  async function toggleBankProxy(): Promise<void> {
    showBank.value = false
    await toggleBank()
  }
  /**
   * 结论集收敛进度（P8 · D-064）：`连续不变 x/3`。
   * 判据原话“问够没问够必须是代码判定的”——这句就是那个判定的人话出口。
   */
  const conv = ref<{ summary: string; need: number } | null>(null)
  const dir = ref('')
  const deck = ref<{ deck: string; parsed: QParsed } | null>(null)
  const answers = ref<Record<string, QAns>>({})
  const approved = ref('')
  /** 整卷作废（空 = 没作废）与原因 —— 作废是"当时答得对、现在不作数"，与“否决”不是一回事 */
  const voidedAt = ref('')
  const voidReason = ref('')
  /** 历史卷（已归档）：空 = 在列表里；有值 = 收起（答案仍参与裁决，不是作废） */
  const archivedAt = ref('')
  /** 逐题事后校验结论 */
  const audits = ref<Record<string, { verdict: 'ok' | 'refuted'; evidence: string; at: string }>>({})
  /**
   * 逐题交付状态（2026-11-11 卡 20261107-004）：答案对应的卡完成/驳回后回写到这里。
   * 只影响**展示**；答案本身与这一层无关（答案不许被卡的状态改写）。
   */
  const deliveries = ref<Record<string, { cardId: string; status: 'delivered' | 'rejected'; at: string; reason?: string }[]>>({})
  function deliveryOf(qid: string): { cardId: string; status: 'delivered' | 'rejected'; at: string; reason?: string } | null {
    const list = deliveries.value[qid]
    if (!Array.isArray(list) || !list.length) return null
    return list[list.length - 1]
  }
  /** 交付状态一句话（没人交付就空串 —— 界面上的 v-if 靠它决定显不显） */
  function deliveryText(qid: string): string {
    const d = deliveryOf(qid)
    if (!d) return ''
    const when = String(d.at || '').slice(0, 10)
    return (d.status === 'delivered' ? '已交付' : '未通过')
      + ' ' + d.cardId
      + (d.reason ? '（' + d.reason + '）' : '')
      + (when ? ' · ' + when : '')
  }
  /** 卷面里没写代价的选项（黄条点名用） */
  const costGaps = ref<{ id: string; k: string; t: string }[]>([])
  /** 卷面体检：缺代价 / 缺验收线 / 超一批（只报告，不改卷） */
  const issues = ref<{ kind: string; id?: string; text: string }[]>([])
  /** 三类问题各几处，黄条上一行说清 */
  const issueSummary = computed(() => {
    const n = (k: string) => issues.value.filter((x) => x.kind === k).length
    const parts: string[] = []
    if (n('noCost')) parts.push(`${n('noCost')} 个选项没写代价`)
    if (n('noLine')) parts.push(`${n('noLine')} 题没写验收线`)
    if (n('tooMany')) parts.push(`${n('tooMany')} 批超量（> 6 题/批）`)
    return parts.join(' · ')
  })
  /** 跨卷“该看一眼了”清单（选卷页顶部） */
  const auditDue = ref<{ deck: string; id: string; ask: string; days: number; refuted: boolean }[]>([])
  /** 作废原因输入 */
  const voidDraft = ref('')
  const voidBusy = ref(false)
  /** 整卷作废的输入行是否展开 */
  const voidOpen = ref(false)
  /** 校验里的证据输入（按 qid 存，避免一个错字串到别题） */
  const auditDraft = ref<Record<string, string>>({})
  const view = ref<'one' | 'all'>('one')
  const curId = ref('')
  const summary = ref(false)
  const editing = ref<null | { id: string; kind: 'askback' | 'amend' }>(null)
  const editText = ref('')
  /**
   * 文本域 DOM 引用（2026-11-27 修“输一个字秒没”）。
   *
   * 根因：2026-11-26 为了不卡改成 `:value="editText"` + 非响应式 `editDraftText`，
   * 但 `flushEditDraft()` 350ms 后会写 `answers` → 整页重渲染 → Vue 按 `:value` 把
   * 文本域**重置回打开时的旧值**，于是“打一个字、一会儿就没了”。
   * 现在文本域是**非受控**：打开时用 ref 填一次初值，之后不再绑定 value；
   * 重渲染不会碰它，输入只走 `editDraftText` + 防抖落盘。
   */
  /**
   * 正在编辑的**原文**（非响应式）。
   *
   * 2026-11-26：暮雨两次报“方寸填问卷打字很卡，原因不明”。
   * 原来 textarea 用 `v-model="editText"` —— 每敲一个字都改一次 ref，
   * 于是**整个 1500 行弹窗**（题号导航 + 当前题 + 各种 computed）每字重渲染一次。
   * 现在输入先落到这个普通变量（不触发渲染），只做防抖落盘；
   * `editText` 只在打开编辑框时用来给 textarea 初值。
   */
  let editDraftText = ''
  /**
   * 输入保护（2026-11-10 用户报障）：
   * “顺便问卷功能没做输入保护，刚才我打的字全没了”—— 她说得对。
   * 此前 `editText` 只活在内存里，**只有点“确定”才写进 answers**；
   * 写长段自述（L1 那条）时窗口一关/一切题，全丢。
   * 现在：输入就防抖落盘（写进 answers 当草稿），取消则回滚到打开前的状态。
   */
  const editBefore = ref<QAns | null>(null)
  let editTimer: ReturnType<typeof setTimeout> | null = null

  /** 把正在编辑的文本立刻落成草稿（空文本 = 撤掉草稿，别留一个空答案占位） */
  function flushEditDraft(): void {
    const e = editing.value
    if (!e) return
    const v = editDraftText
    if (v.trim()) answers.value[e.id] = { kind: e.kind as any, text: v }
    else if (answers.value[e.id] && answers.value[e.id].kind === e.kind) delete answers.value[e.id]
    void save()
  }

  /**
   * 输入防抖落盘（350ms）—— 打字不丢，也不至于每个字符一次 IPC。
   * ⚠ 只把原文写进**普通变量**：不碰 ref，输入过程中不触发整页重渲染。
   */
  function onEditInput(text: string): void {
    editDraftText = String(text || '')
    if (editTimer) clearTimeout(editTimer)
    editTimer = setTimeout(() => { editTimer = null; flushEditDraft() }, 350)
  }

  /** 取消：回滚到打开编辑框之前的那一格（临时草稿不留下） */
  function cancelEdit(): void {
    const e = editing.value
    if (editTimer) { clearTimeout(editTimer); editTimer = null }
    if (e) {
      if (editBefore.value) answers.value[e.id] = editBefore.value
      else delete answers.value[e.id]
    }
    editBefore.value = null
    editing.value = null
    editDraftText = ''
    void save()
  }
  const lookOpen = ref<Record<string, boolean>>({})
  const metaOpen = ref<Record<string, boolean>>({})
  const busy = ref(false)
  /**
   * main 区的“额外页”：预埋表 / 入口总表 / 提示词。
   * 空串 = 正常答题。它必须排在最前面判断 —— 否则会掉进题流里（本项目有过先例）。
   */
  const extra = ref<'' | 'parked' | 'look' | 'prompt' | 'audit' | 'lock'>('')
  const promptKind = ref<'rewrite' | 'build'>('rewrite')
  const promptText = ref('')
  const promptBusy = ref(false)
  /** 需求锁定书（2026-12-01）：已批准卷 → 一页下游依据 */
  const lockBusy = ref(false)
  const lockText = ref('')
  const lockPathValue = ref('')

  /** 生成锁定书：主进程只写 questionnaires/locks/<卷>.md，不建决策、不碰任务卡 */
  async function doLock(): Promise<void> {
    const name = deck.value?.deck || ''
    if (!name || lockBusy.value) return
    lockBusy.value = true
    try {
      const r: any = await api().questionnaireLock(name)
      if (!r || r.ok === false) { toast(String(r?.error || '没生成锁定书'), 'error'); return }
      const rd: any = await api().questionnaireReadLock(name)
      lockText.value = String(rd?.text || '')
      lockPathValue.value = String(rd?.path || r.path || '')
      extra.value = 'lock'
      const n = Number(r.locked || 0)
      const openN = Array.isArray(r.unresolved) ? r.unresolved.length : 0
      toast(`已生成锁定书：${n} 条已锁定${openN ? `，${openN} 条未决（下游不许自行拍板）` : ''}`, openN ? 'info' : 'success')
    } catch (e: any) {
      toast('生成锁定书失败：' + (e?.message || e), 'error')
    } finally {
      lockBusy.value = false
    }
  }
  function copyLock(): void {
    if (!lockText.value) return
    void copyToClipboard(lockText.value)
    toast('已复制锁定书（可直接贴给下游 / 绒花墨坊）', 'success')
  }
  function openLockDir(): void {
    void api().questionnaireOpenDir()
  }

  /** 页头“作废整卷”：把底部确认框展开并滚进视线，避免按钮点了没反应。 */
  function startVoidDeckFromBar(): void {
    voidOpen.value = true
    void nextTick(() => {
      const el = document.querySelector('.qn-voidbox') as HTMLElement | null
      if (el) el.scrollIntoView({ block: 'center', behavior: 'smooth' })
    })
  }


  const total = computed(() => deck.value ? deck.value.parsed.questions.length : 0)
  const idx = computed(() => deck.value ? deck.value.parsed.questions.findIndex((q) => q.id === curId.value) : 0)
  const currentQ = computed<QItem | null>(() => deck.value ? (deck.value.parsed.questions[idx.value] || null) : null)
  const answeredCount = computed(() => (deck.value ? deck.value.parsed.questions.filter((q) => isAnswered(q.id)).length : 0))
  /** 预埋项（现在答不了的题）—— 不放题流里，它们不是“待答” */
  const parked = computed<QParked[]>(() => (deck.value ? deck.value.parsed.parked || [] : []))
  /** 表头原样用；解析不出来才退回一套中性的 */
  const parkedHead = computed<string[]>(() => {
    const h = (deck.value ? deck.value.parsed.parkedHead : []) || []
    return h.length >= 2 ? h : ['题', '缺什么', '什么时候能答']
  })
  /** “看一眼·入口总表”—— 全卷共用的一张参照表（裁决层 A 的链接全在这一张里） */
  const lookRows = computed(() => (deck.value ? deck.value.parsed.lookTable || [] : []))
  /** 有几句反问 —— 决定汇总页给哪个出口（重出题 / 出施工单） */
  const askCount = computed(() => {
    if (!deck.value) return 0
    return deck.value.parsed.questions.filter((q) => {
      const a = answers.value[q.id]
      return !!(a && a.kind === 'askback' && String(a.text || '').trim())
    }).length
  })

  function isAnswered(id: string): boolean {
    const a = answers.value[id]
    if (!a) return false
    if (a.kind === 'amend' || a.kind === 'askback') return !!(a.text || '').trim()
    return true
  }
  function stateText(id: string): string {
    const a = answers.value[id]
    if (!a) return ''
    if (a.kind === 'skip') return '已跳过 —— 下次进项目还会问'
    if (a.kind === 'reject') return '已否决 —— 这题不该问，不再出现'
    if (a.kind === 'askback') return '❗ 已反问：' + (a.text || '')
    if (a.kind === 'void') return '⌫ 已作废：' + (a.text || '') + '（当时答过，现在不作数）'
    if (a.kind === 'self') return '你自判 —— 这题以后不再问方寸'
    if (a.kind === 'amend') return '已记录你的说法：' + (a.text || '')
    return '已选：' + a.k
  }

  async function loadList(): Promise<void> {
    try {
      const r: any = await api().questionnaireList()
      decks.value = (r && r.decks) || []
      dir.value = (r && r.dir) || ''
      bank.value = (r && r.bank) || null
    } catch (e: any) {
      toast('读问卷列表失败：' + (e?.message || e), 'error')
    }
    // 跨卷“该看一眼了”—— 决策库的真价值在事后校验，不在这里就没人会回头
    try {
      const q: any = await api().questionnaireAuditQueue()
      const rows: any[] = (q && q.rows) || []
      auditDue.value = rows
        .filter((x) => x.refuted || x.due)
        .slice(0, 30)
        .map((x) => ({ deck: x.deck, id: x.id, ask: x.ask || x.id, days: x.days, refuted: !!x.refuted }))
    } catch { /* 校验清单拉不到不该挡住问卷列表 */ }
    await loadArchivable()
  }

  /** 归档候选（2026-11-11）：已批准 ≥30 天且无卡引用 —— 判定在主进程，界面不重算 */
  async function loadArchivable(): Promise<void> {
    try {
      const r: any = await api().questionnaireArchivable(30)
      archivable.value = Array.isArray(r?.decks) ? r.decks : []
      archivableBlocked.value = Array.isArray(r?.blocked) ? r.blocked : []
    } catch { /* 归档候选拉不到不该挡住列表 */ }
  }

  /** 收起一卷：先问数据层（它才判得了“有没有卡引用”）—— 拒了就照实说原因 */
  async function archiveOne(deckName: string): Promise<void> {
    if (archiveBusy.value) return
    archiveBusy.value = true
    archiveMsg.value = ''
    try {
      const r: any = await api().questionnaireArchive(deckName)
      if (r && r.ok) {
        toast(`《${deckName}》已移入历史卷（答案仍参与裁决，不是作废）`, 'success')
        archivedAt.value = new Date().toISOString()
        await loadList()
      } else {
        toast('没归档：' + (r?.error || '未知原因'), 'error')
      }
    } catch (e: any) {
      toast('归档失败：' + (e?.message || e), 'error')
    } finally {
      archiveBusy.value = false
    }
  }

  async function unarchiveOne(deckName: string): Promise<void> {
    if (archiveBusy.value) return
    archiveBusy.value = true
    try {
      const r: any = await api().questionnaireUnarchive(deckName)
      if (r && r.ok) {
        toast(`《${deckName}》已放回列表`, 'success')
        archivedAt.value = ''
        await loadList()
      } else {
        toast('没放回去：' + (r?.error || '未知原因'), 'error')
      }
    } catch (e: any) {
      toast('取消归档失败：' + (e?.message || e), 'error')
    } finally {
      archiveBusy.value = false
    }
  }

  /** 批量收起候选：逐卷走同一条通道，**成功几卷说几卷**，失败的原样点名（不打包成“已完成”） */
  async function archiveAllCandidates(): Promise<void> {
    if (archiveBusy.value || !archivable.value.length) return
    archiveBusy.value = true
    let ok = 0
    const bad: string[] = []
    for (const d of [...archivable.value]) {
      try {
        const r: any = await api().questionnaireArchive(d.deck)
        if (r && r.ok) ok++
        else bad.push(d.deck + '（' + (r?.error || '未知原因') + '）')
      } catch (e: any) {
        bad.push(d.deck + '（' + (e?.message || e) + '）')
      }
    }
    archiveBusy.value = false
    archivable.value = []
    archiveMsg.value = `已收起 ${ok} 卷` + (bad.length ? `；${bad.length} 卷没动：${bad.join('；')}` : '')
    archivedNow.value = true
    await loadList()
  }

  async function openDeck(name: string): Promise<void> {
    try {
      const r: any = await api().questionnaireGet(name)
      if (!r || r.ok === false) { toast(String(r?.error || '打不开这一卷'), 'error'); return }
      deck.value = { deck: r.deck, parsed: r.parsed }
      // P22：项目按列表行认（卷面本身不一定写 project；认不出就不显示“继续上次规划”）
      const brief = decks.value.find((d) => d.deck === name)
      deckProject.value = String((brief && brief.project) || '')
      void loadPlanLast()
      bank.value = (r && r.bank) || null
      answers.value = r.answers || {}
      approved.value = r.approvedAt || ''
      voidedAt.value = r.voidedAt || ''
      voidReason.value = r.voidReason || ''
      archivedAt.value = r.archivedAt || ''
      deliveries.value = (r && r.deliveries) || {}
      audits.value = r.audits || {}
      costGaps.value = r.costGaps || []
      issues.value = Array.isArray(r.issues) ? r.issues : []
      // 项目候选先摆出来（默认空 = 按卷名自动认），不让用户点一次失败才知道要选
      summary.value = false
      // 打开落在“第一道还没答的题”上，省得从 S1 一路翻
      const first = (r.parsed.questions as QItem[]).find((q) => !isAnswered(q.id))
      curId.value = (first || r.parsed.questions[0]).id
      // 结论集收敛进度（P8 · D-064）：开卷就带上，让人一眼看到“问够没问够”
      try {
        const c: any = await api().questionnaireConvergence(name)
        conv.value = c && c.summary ? { summary: String(c.summary), need: Number(c.need) || 3 } : null
      } catch { conv.value = null }
      if (r.parsed.error) toast(String(r.parsed.error), 'error')
    } catch (e: any) {
      toast('打不开这一卷：' + (e?.message || e), 'error')
    }
  }

  function backToList(): void {
    deck.value = null
    summary.value = false
    archivedAt.value = ''
    deliveries.value = {}
    void loadList()
  }

  /** 每动一下就存草稿 —— 关窗/切页都不丢 */
  async function save(): Promise<void> {
    if (!deck.value) return
    try {
      // 2026-11-09 真事：`answers.value` 是 Vue 响应式代理，直接过 contextBridge 会抛
      // "An object could not be cloned."；这里原来 catch 后一个字都不说，于是
      // “五道题全答完了”在磁盘上是空卷，批准还写成了“已落库”。
      // 草稿存失败不许静默：宁可当场红，也不要让人以为答完了。
      const r: any = await api().questionnaireSaveAnswers(deck.value.deck, toPlain(answers.value))
      if (r && r.ok === false) throw new Error(r.error || '主进程拒绝了这次保存')
    } catch (e: any) {
      toast('草稿没存上：' + (e?.message || e), 'error')
    }
  }

  function pick(id: string, k: string): void {
    answers.value[id] = { kind: 'pick', k }
    editing.value = null
    void save()
  }
  function mark(id: string, kind: 'skip' | 'reject' | 'self'): void {
    answers.value[id] = { kind }
    editing.value = null
    void save()
  }
  function reset(id: string): void {
    delete answers.value[id]
    editing.value = null
    void save()
  }
  function startEdit(id: string, kind: 'askback' | 'amend'): void {
    editing.value = { id, kind }
    const cur = answers.value[id]
    // 打开就把上次写的内容接上 —— 否则“关掉再开”等于逼人重打一遍
    editText.value = cur && cur.kind === kind ? String(cur.text || '') : ''
    editDraftText = editText.value
    editBefore.value = cur ? { ...cur } : null
  }
  function commitEdit(): void {
    const e = editing.value
    if (!e) return
    if (editTimer) { clearTimeout(editTimer); editTimer = null }
    const v = editDraftText.trim()
    if (e.kind === 'askback' && !v) { answers.value[e.id] = { kind: 'reject' }; editing.value = null; editBefore.value = null; void save(); return }
    // 作废必须写原因：三个月后唯一能救命的线索就是这句（与后端同一条判据，不靠后端兜）
    if (e.kind === 'void' && !v) { toast('作废要写原因 —— 为什么它不作数了'); return }
    if (!v) { toast('说一句再确定'); return }
    answers.value[e.id] = { kind: e.kind, text: v }
    editing.value = null
    editBefore.value = null
    editDraftText = ''
    void save()
  }
  function goto(id: string): void {
    if (editing.value) flushEditDraft()   // 切题前先把正在写的落盘，别让草稿跟着一起走
    curId.value = id
    view.value = 'one'
    editing.value = null
    editBefore.value = null
    editDraftText = ''
  }
  function prev(): void {
    const qs = deck.value?.parsed.questions || []
    if (idx.value > 0) curId.value = qs[idx.value - 1].id
  }
  function next(): void {
    const qs = deck.value?.parsed.questions || []
    if (!isAnswered(curId.value)) { toast('这题还没答 —— 选一个，或者点“跳过”'); return }
    if (idx.value >= qs.length - 1) { summary.value = true; return }
    curId.value = qs[idx.value + 1].id
  }
  function toggleLook(id: string): void { lookOpen.value[id] = !lookOpen.value[id] }
  function toggleMeta(k: string): void { metaOpen.value[k] = !metaOpen.value[k] }

  /**
   * 批准时间显示：磁盘里是 UTC ISO，必须按本地时区印。
   * 2026-11-09 的现场：他 22:07 答完，界面写“已落库 · 14:07”——
   * 直接 `approved.slice(0,16)` 就是 UTC，等于把时间说错了 8 小时。
   */
  function localStamp(v: string): string { return formatLocalStamp(v) }

  /** 生成 md（与数据层导出同一形状：逐题 + 反问段） */
  function mdText(): string {
    const d = deck.value
    if (!d) return ''
    const lines: string[] = [`# ${d.parsed.title || d.deck} 答卷（${localDay()}）`, '']
    const asks: { id: string; text: string }[] = []
    d.parsed.questions.forEach((q) => {
      const a = answers.value[q.id]
      if (!a) { lines.push(`- **${q.id}** —— 未答`); return }
      if (a.kind === 'skip') { lines.push(`- **${q.id}** —— 跳过（下次再问）`); return }
      if (a.kind === 'reject') { lines.push(`- **${q.id}** —— 否决：这题不该问`); return }
      if (a.kind === 'askback') { lines.push(`- **${q.id}** —— 反问（见下）`); asks.push({ id: q.id, text: a.text || '' }); return }
      if (a.kind === 'void') { lines.push(`- **${q.id}** —— ~~作废~~：${a.text || '未写原因'}（当时答过，现已失效）`); return }
      if (a.kind === 'self') { lines.push(`- **${q.id}** —— 你自判：${a.text || '（以后不再问这题）'}`); return }
      if (a.kind === 'amend') { lines.push(`- **${q.id}** —— ${a.text}（自述）`); return }
      const o = q.options.find((x) => x.k === a.k)
      lines.push(`- **${q.id}** —— ${a.k}. ${o ? o.t : ''}`)
      if (q.line) lines.push(`  - 验收线：${q.line.replace(/\s*\n\s*/g, ' ')}`)
      const au = audits.value[q.id]
      if (au && au.verdict === 'refuted') lines.push(`  - ⚠ 事后校验：**已被推翻**（${au.at.slice(0, 10)}）${au.evidence ? '：' + au.evidence : ''}`)
      else if (au && au.verdict === 'ok') lines.push(`  - 事后校验：仍成立（${au.at.slice(0, 10)}）${au.evidence ? '：' + au.evidence : ''}`)
    })
    if (asks.length) {
      lines.push('', '## 反问（回给 agent 重写题目）', '')
      asks.forEach((x) => lines.push(`- **${x.id}**：${x.text}`))
    }
    return lines.join('\n') + '\n'
  }

  /**
   * 复制（带三层兜底，2026-11-08 改）。
   *
   * 原来这里直接用 `navigator.clipboard` —— 打包版是 `file://` 起源，它会静默 reject，
   * 剪贴板里仍留着上一次的内容（用户以为复制了，粘出来是旧东西）。现在统一走
   * `shared/clipboard.ts`：IPC → navigator → execCommand，失败必须报出来。
   */
  async function copyText(t: string, okMsg: string): Promise<void> {
    const r = await copyToClipboard(t)
    if (r.ok) toast(okMsg, 'success')
    else toast('复制失败：' + (r.error || '三条通道都没过，请手动选中复制'), 'error')
  }

  /** “让 agent 出问卷”：把出卷提示词复制出去（agent 侧走 qn_propose 落盘） */
  async function copyAuthorPrompt(): Promise<void> {
    await copyText(buildDeckAuthoringPrompt(), '已复制出卷提示词 —— 粘给 agent，它出完这卷会出现在这里')
  }

  async function copyMd(): Promise<void> {
    await copyText(mdText(), '已复制答卷，可直接贴进 decision-log')
  }

  function toggleExtra(k: 'parked' | 'look' | 'audit'): void {
    extra.value = extra.value === k ? '' : k
  }

  /**
   * 生成出口提示词。两个方向：
   *   rewrite —— 拿反问去让 agent 重出题（只重写那几题）；
   *   build   —— 拿答卷去出施工单（有反问时后端会拒，这里如实把话转给用户）。
   */
  async function openPrompt(kind: 'rewrite' | 'build'): Promise<void> {
    if (!deck.value || promptBusy.value) return
    promptBusy.value = true
    try {
      const r: any = await api().questionnairePrompt(deck.value.deck, kind)
      if (!r || r.ok === false) { toast(String(r?.error || '生成失败'), 'error'); return }
      promptKind.value = kind
      promptText.value = String(r.text || '')
      extra.value = 'prompt'
    } catch (e: any) {
      toast('生成失败：' + (e?.message || e), 'error')
    } finally {
      promptBusy.value = false
    }
  }

  async function copyPrompt(): Promise<void> {
    if (!promptText.value) return
    await copyText(promptText.value, '已复制提示词 —— 粘给 agent 就行')
  }
  function downloadMd(): void {
    const blob = new Blob([mdText()], { type: 'text/markdown;charset=utf-8' })
    const a = document.createElement('a')
    a.href = URL.createObjectURL(blob)
    a.download = '问卷-' + (deck.value?.deck || 'answer') + '.md'
    a.click()
    setTimeout(() => URL.revokeObjectURL(a.href), 2000)
  }

  /** 单题作废：答案曾经成立，现在失效 */
  function startVoid(id: string): void {
    const cur = answers.value[id]
    editing.value = { id, kind: 'void' as any }
    // 作废原因也是长文本 —— 同样要接上上次写的、同样要防抖落盘
    editText.value = cur && cur.kind === 'void' ? String(cur.text || '') : ''
    editDraftText = editText.value
    editBefore.value = cur ? { ...cur } : null
  }

  /** 整卷作废（要求写原因 —— 三个月后唯一能救命的线索就是那句原因） */
  async function doVoidDeck(): Promise<void> {
    if (!deck.value || voidBusy.value) return
    const why = voidDraft.value.trim()
    if (!why) { toast('作废要写原因 —— 不然三个月后没人知道为什么推翻'); return }
    voidBusy.value = true
    try {
      const r: any = await api().questionnaireVoidDeck(deck.value.deck, why)
      if (!r || r.ok === false) { toast(String(r?.error || '作废失败'), 'error'); return }
      voidedAt.value = String(r.voidedAt || new Date().toISOString())
      voidReason.value = why
      voidDraft.value = ''
      toast(`这卷已作废${r.revoked ? `，连带撤下 ${r.revoked} 张决策卡` : ''}`, 'success')
    } catch (e: any) {
      toast('作废失败：' + (e?.message || e), 'error')
    } finally {
      voidBusy.value = false
    }
  }

  async function doReopen(): Promise<void> {
    if (!deck.value) return
    try {
      const r: any = await api().questionnaireReopenDeck(deck.value.deck)
      if (!r || r.ok === false) { toast(String(r?.error || '恢复失败'), 'error'); return }
      voidedAt.value = ''
      voidReason.value = ''
      toast('已恢复这卷 —— 决策卡要重新批准才会复活（不会自己悄悄复活）', 'success')
    } catch (e: any) {
      toast('恢复失败：' + (e?.message || e), 'error')
    }
  }

  /** 事后校验：成立 / 被推翻 */
  async function doAudit(id: string, verdict: 'ok' | 'refuted'): Promise<void> {
    if (!deck.value) return
    const ev = String(auditDraft.value[id] || '').trim()
    if (verdict === 'refuted' && !ev) { toast('判“被推翻”要说清凭什么 —— 一句证据就行'); return }
    try {
      const r: any = await api().questionnaireAudit(deck.value.deck, id, verdict, ev)
      if (!r || r.ok === false) { toast(String(r?.error || '校验没存上'), 'error'); return }
      audits.value = {
        ...audits.value,
        [id]: { verdict, evidence: ev, at: new Date().toISOString() },
      }
      auditDraft.value[id] = ''
      toast(verdict === 'ok' ? `${id} 记为仍成立` : `${id} 记为被推翻${r.revoked ? '，决策卡已撤销' : ''}`, verdict === 'ok' ? 'success' : 'error')
    } catch (e: any) {
      toast('校验失败：' + (e?.message || e), 'error')
    }
  }

  /** 这卷里"有答案 + 有验收线"的题 —— 只有这些能校验（没验收线就没有判据） */
  const auditable = computed(() => {
    const d = deck.value
    if (!d) return [] as QItem[]
    return d.parsed.questions.filter((q) => {
      const a = answers.value[q.id]
      if (!a) return false
      if (a.kind === 'skip' || a.kind === 'reject' || a.kind === 'askback' || a.kind === 'void' || a.kind === 'self') return false
      return !!String(q.line || '').trim()
    })
  })
  const auditDone = computed(() => auditable.value.filter((q) => !!audits.value[q.id]).length)
  const auditRefuted = computed(() => auditable.value.filter((q) => audits.value[q.id]?.verdict === 'refuted').length)

  async function approve(): Promise<void> {
    if (!deck.value || busy.value) return
    busy.value = true
    try {
      const r: any = await api().questionnaireApprove(deck.value.deck)
      if (!r || r.ok === false) { toast(String(r?.error || '批准失败'), 'error'); return }
      approved.value = new Date().toISOString()
      const n = Number(r.cards || 0)
      const ex = Number(r.existed || 0)
      toast(n ? `已批准：新建 ${n} 张决策卡${ex ? `，${ex} 张已存在` : ''}` : `已批准：${ex} 张决策卡都已存在`, 'success')
      // 批准后主进程已经重算过结论集 —— 把它那句话原样贴上来（不在这里另算一份）
      if (r.convergence && r.convergence.summary) {
        conv.value = { summary: String(r.convergence.summary), need: 3 }
      }
    } catch (e: any) {
      toast('批准失败：' + (e?.message || e), 'error')
    } finally {
      busy.value = false
    }
  }

  async function openDir(): Promise<void> {
    const r: any = await api().questionnaireOpenDir()
    if (r && r.ok === false) toast(String(r.error || '打不开目录'), 'error')
  }

  watch(summary, (v) => { if (v && !approved.value) toast('以上都是草稿 —— 点“批准并落库”才写到决策卡') })

  onMounted(async () => {
    await loadList()
    // 从通知点进来：列表加载完再开那一卷（否则 openDeck 读不到数据）
    const want = String(initialDeck || '').trim()
    if (want) { try { await openDeck(want) } catch { /* 卷没了就停在列表，不闹 */ } }
  })
  // 关窗/被父组件卸载时补一次落盘：防抖计时器 350ms 还没到就关掉的情况，字不能丢。
  onBeforeUnmount(() => {
    if (editTimer) { clearTimeout(editTimer); editTimer = null }
    if (editing.value) flushEditDraft()
  })

  return {
    api,
    decks,
    groups,
    pendingDecks,
    doneDecks,
    deckProject,
    planLast,
    listStatus,
    listProject,
    deckProjects,
    matchesProject,
    filteredPending,
    filteredDone,
    deckSections,
    showArchived,
    archivedDecks,
    q,
    searchRows,
    searchHits,
    searchBusy,
    archivable,
    archivableBlocked,
    archiveBusy,
    archiveMsg,
    archivedNow,
    bank,
    showBank,
    bankBusy,
    bankRows,
    bankStat,
    bankMsg,
    batchMode,
    batchSel,
    batchBusy,
    batchMsg,
    conv,
    dir,
    deck,
    answers,
    approved,
    voidedAt,
    voidReason,
    archivedAt,
    audits,
    deliveries,
    costGaps,
    issues,
    issueSummary,
    auditDue,
    voidDraft,
    voidBusy,
    voidOpen,
    auditDraft,
    view,
    curId,
    summary,
    editing,
    editText,
    editBefore,
    lookOpen,
    metaOpen,
    busy,
    extra,
    promptKind,
    promptText,
    promptBusy,
    lockBusy,
    lockText,
    lockPathValue,
    total,
    idx,
    currentQ,
    answeredCount,
    parked,
    parkedHead,
    lookRows,
    askCount,
    auditable,
    auditDone,
    auditRefuted,
    loadPlanLast,
    continuePlan,
    runSearch,
    toggleBank,
    toggleBatch,
    toggleBatchSel,
    runBatch,
    toggleBankProxy,
    deliveryOf,
    deliveryText,
    flushEditDraft,
    onEditInput,
    cancelEdit,
    doLock,
    copyLock,
    openLockDir,
    startVoidDeckFromBar,
    isAnswered,
    stateText,
    loadList,
    loadArchivable,
    archiveOne,
    unarchiveOne,
    archiveAllCandidates,
    openDeck,
    backToList,
    save,
    pick,
    mark,
    reset,
    startEdit,
    commitEdit,
    goto,
    prev,
    next,
    toggleLook,
    toggleMeta,
    localStamp,
    mdText,
    copyText,
    copyAuthorPrompt,
    copyMd,
    toggleExtra,
    openPrompt,
    copyPrompt,
    downloadMd,
    startVoid,
    doVoidDeck,
    doReopen,
    doAudit,
    approve,
    openDir,
  }
}
