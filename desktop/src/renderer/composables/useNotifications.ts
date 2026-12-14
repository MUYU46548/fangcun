/**
 * 通知中心 —— 从 App.vue 切出来的第五刀（2026-10-30）。
 *
 * 为什么切它：通知的“取数 / 未读 / 过滤 / 跳转 / 全局点击与 Esc”是一整块闭环，
 * 只依赖 4 个外部动作（切视图、开卡、报解析错误、开设置）+ 一个 toast。
 *
 * 纪律：
 *  · 未读数轮询、document 上的点击/键盘监听、`ncTimer` 的收尾**全在这里**，App 不再管；
 *  · 跳转动作由调用方注入（它要切的是 App 的视图、开的是 App 的预览）—— 不在这里偷偷改视图；
 *  · “通知 IPC 缺失 → 铃铛隐藏”的判据保持原样（防僵尸按钮）。
 */
import { computed, onUnmounted, ref } from 'vue'
import { relTimeShort } from '../../shared/time'

export interface UseNotificationsOptions {
  toast: (msg: string, type?: 'success' | 'error' | 'info') => void
  navigateTo: (view: string) => void
  openCard: (task: any) => void
  showParseErrors: () => void
  openSettings: () => void
  /** 打开问卷并定位到某一卷（2026-11-11 问卷待答通知用；可缺省 = 老调用方不受影响） */
  openQuestionnaire?: (deck?: string) => void
  /** 已批准未开单：去决策页（2026-11-28 起不再有「落卡」） */
  openDecisions?: () => void
  /** 打开作战计划（并定位到某项目的计划，2026-11-11 草案待提成通知用） */
  openPlanDrafts?: (projectId?: string) => void
  /** 打开「结构地图」弹窗（2026-11-11 结构地图久未核实通知用） */
  openStructMap?: () => void
  /** 打开记忆页并筛「待审批」（2026-11-20 记忆待审批通知用） */
  openMemoryPending?: () => void
  /** 打开记忆页的“项目记忆”子页签（2026-12-13 项目记忆草稿通知用） */
  openProjectMemoryDraft?: () => void
}

export function useNotifications(ctx: UseNotificationsOptions) {
  // ── 通知中心（Notification Center）─────────────────────────────────
  // UI 按用户原型 notification-center.html 移植；数据走 notifications:* IPC
  const NC_TYPE_META: Record<string, { icon: string; label: string; glyph: string }> = {
    'todo-due':      { icon: 'calendar', label: '待办到期', glyph: '📅' },
    'task-deadline': { icon: 'task',     label: '任务逾期', glyph: '📋' },
    // 2026-11-05：`task-timeout` 已停用（与 task-stalled 同一件事且会误报：只看派活时间，
    // 不看文件有没有被回写）。映射保留 —— 面板里可能还躺着历史条目，删映射会让它变成空白标签。
    'task-timeout':  { icon: 'approve',  label: '超时未回写（已停用）', glyph: '⏱' },
    'parse-error':   { icon: 'security', label: '解析失败', glyph: '⚠' },
    'backup-failed': { icon: 'storage', label: '备份失败', glyph: '💾' },
    'update-downloaded': { icon: 'storage', label: '更新已就绪', glyph: '⬆' },
    // 2026-11-21：发现新版本也进通知中心（此前只有窗口开着时一条 toast）
    'update-available': { icon: 'storage', label: '发现新版本', glyph: '⬆' },
    // 2026-10-01 用户定稿新增的两类（只在面板里看，不弹系统通知）。
    // icon 复用现有 security/approve —— 新 icon 得配 nc-t-*/nc-av-* 两套主题色，没必要为两个标签开新面。
    'blocker-broken': { icon: 'security', label: '依赖缺失', glyph: '⛓' },
    'task-stalled':   { icon: 'approve',  label: '没人接手', glyph: '💤' },
    // 2026-11-05：全站唯一“既有动作又有时间性”的一条 —— agent 交了活等你拍板，不点就停在那儿。
    'task-review':    { icon: 'approve',  label: '等你拍板', glyph: '✅' },
    // 2026-11-11（暮雨：「新问卷完全无提示」）：卷是 agent 那边落盘的，不提示就等于没有
    'questionnaire-pending': { icon: 'task', label: '问卷待答', glyph: '📝' },
    // 2026-11-11（0.7.0 规划根基）：草案落盘 = 一件“你不点就永远停在那儿”的活
    'plan-draft':  { icon: 'approve', label: '草案待提成', glyph: '🧭' },
    // 2026-11-11：地图久未核实 —— 提醒的是“该看一眼”，不是“结构已经变了”（后者要 git 比对，扫描器不做）
    'structmap-stale': { icon: 'security', label: '结构地图该核实', glyph: '🗺' },
    // 2026-11-11：已完成日志过了保留期 —— 「清理超期」这个按钮一直要人主动去点，没人提醒就一直躺着
    'log-retention': { icon: 'task', label: '日志可清理', glyph: '🗃' },
    // 2026-11-11（联动第三批）：反问 / 已批准未落卡 / 技能副本落后
    'deck-askback': { icon: 'approve', label: '问卷有反问', glyph: '❗' },
    'deck-undelivered': { icon: 'task', label: '已批准未开单', glyph: '🗂' },
    'skill-drift': { icon: 'storage', label: '技能副本落后', glyph: '🧩' },
    // 2026-11-20：agent 起草的记忆等你点头；不点就永远是“待审批”
    'memory-pending': { icon: 'approve', label: '记忆待审批', glyph: '记' },
    // 2026-12-10（卡 bc08cefc 驳回返工）：决策待审批这一路**没有类型标签** ——
    // 通知中心里那条只剩原始 type（`decision-pending`）或者空白，按类型筛也找不到它。
    // 既然要「有效利用已有的通知」，先让它像一条正常通知（复用 approve 的图标与配色，
    // 不新开 icon 面，免得 nc-t-*/nc-av-* 两套主题色还得跟着加）。
    'decision-pending': { icon: 'approve', label: '决策待审批', glyph: '⚖' },
    // 2026-12-13（用户：“项目记忆变草稿了也不提醒我”）：项目记忆页改回草稿，
    // 通过权在用户手里；它与原子记忆的“待审批”是两类东西，不并进记忆待审批。
    'project-memory-draft': { icon: 'approve', label: '项目记忆待通过', glyph: '页' },
    // 2026-12-14 · 记忆三刀 C：可枚举的记忆缺口（复核超期 / 项目记忆页缺页或过期）
    'memory-review-overdue': { icon: 'approve', label: '记忆该复核', glyph: '核' },
    'project-memory-gap': { icon: 'approve', label: '项目记忆缺页', glyph: '页' },
  }
  const ncOpen = ref(false)
  const ncReady = ref(false)
  const ncLoading = ref(false)
  const ncUnreadRaw = ref(0)
  const ncItems = ref<any[]>([])
  const ncFilter = ref<'all' | 'unread' | 'read'>('unread')
  /**
   * 「该谁做」视图（2026-11-24）
   *
   * 暮雨：「这种弹出来让人什么都做不了的通知有什么意义？本来就是 AI 自己的问题，
   * 要弹也是去弹给 AI 看」。
   *
   * 所以默认只显示 **`owner==='user'`（真的需要你动手）** 的那些；
   * agent 自己的活（卷批准没落卡 / 草案没提成 / 技能副本落后 / 反问待重出题）
   * 默认折起来、**不计未读**，但**不删**——这里给一个开关随时看全，
   * 而且真正的去处是「派一单让 AI 去做」（任务书 §6b 已带上）。
   *
   * 实测价值：本机 55 条通知里 38 条是 agent 的活，默认把它们折起来之后
   * 面板从「一堆你点不动的条目」变成 17 条真的能动手的。
   */
  const ncShowAgent = ref(false)
  // 2026-11-21：按类型筛（“没用的通知一堆”的最小出口）。空串 = 全部类型。
  const ncType = ref('')
  // 2026-11-21：分类订阅 —— 关掉的类型不进未读计数，历史仍保留，可随时恢复。
  const ncHidden = ref<string[]>([])
  // 2026-11-21：按项目订阅 —— 与类型订阅叠加；没有 project 的全局通知不受影响。
  const ncHiddenProjects = ref<string[]>([])
  const ncProjects = ref<Array<{ id: string; name: string }>>([])
  const ncSubOpen = ref(false)
  let ncTimer: number | null = null
  let ncChangeOff: (() => void) | null = null

  const isHidden = (n: any): boolean =>
    ncHidden.value.includes(n.type)
    || (!!n.project && ncHiddenProjects.value.includes(String(n.project)))
  /** agent 自己的活：默认不进「你的待办」视图（见 ncShowAgent 的注释） */
  const isAgentOwned = (n: any): boolean => n?.owner === 'agent'
  /**
   * 一条通知是否**计入未读角标**。
   *
   * 口径（三层叠加，任一挡掉就不计数）：
   *   ① 订阅关掉的类型 / 项目；
   *   ② `owner==='agent'` 且用户没打开「我也看 AI 的活」—— 这是 2026-11-24 新增的那层。
   *
   * ⚠ 默认折叠 agent 的活**不等于**它们消失了：条目仍在库里（`owner` 字段），
   * 面板里有开关、「该我做/都看」两个分段能看到，派单任务书 §6b 也会带上。
   */
  const countsUnread = (n: any): boolean => !isHidden(n) && (ncShowAgent.value || !isAgentOwned(n))
  const ncCounts = computed(() => {
    const active = ncItems.value.filter(n => !isHidden(n))
    const unread = active.filter(n => !n.read && (ncShowAgent.value || !isAgentOwned(n))).length
    const hidden = ncItems.value.length - active.length
    return { all: active.length, unread, read: active.length - unread, hidden }
  })
  /** 未读数：订阅关掉的类型/项目不算 —— 否则“关了还在角标上”等于没关 */
  const ncUnread = computed(() => {
    const hiddenUnread = ncItems.value.filter(n => !n.read && !countsUnread(n)).length
    return Math.max(0, ncUnreadRaw.value - hiddenUnread)
  })
  /** 面板里躺着多少条「agent 的活」—— 给折叠提示用（0 时不显示那行） */
  const ncAgentOwnedCount = computed(() =>
    ncItems.value.filter(n => isAgentOwned(n) && !isHidden(n) && (!n.read || ncFilter.value !== 'unread')).length)
  /** 订阅清单：所有已知类型（没有的也列出来，用户可以先关掉以后再出现的类型） */
  const ncAllTypes = computed(() => {
    const m = new Map<string, number>()
    for (const n of ncItems.value) m.set(n.type, (m.get(n.type) || 0) + 1)
    return Object.keys(NC_TYPE_META)
      .map((id) => ({ id, n: m.get(id) || 0, label: NC_TYPE_META[id].label }))
      .sort((a, b) => b.n - a.n || a.label.localeCompare(b.label))
  })
  /** 类型筛选项：只列当前通知里真出现过的类型，带条数（不造空选项） */
  const ncTypes = computed(() => {
    const m = new Map<string, number>()
    for (const n of ncItems.value) if (!isHidden(n)) m.set(n.type, (m.get(n.type) || 0) + 1)
    return [...m.entries()]
      .map(([id, n]) => ({ id, n, label: NC_TYPE_META[id]?.label || id }))
      .sort((a, b) => b.n - a.n || a.label.localeCompare(b.label))
  })
  const ncVisible = computed(() => {
    return ncItems.value.filter(n => {
      if (isHidden(n)) return false
      // 2026-11-24：默认只列「你能动手」的；agent 的活要点一下「也看 AI 的活」才出来
      if (!ncShowAgent.value && isAgentOwned(n)) return false
      if (ncFilter.value === 'unread' && n.read) return false
      if (ncFilter.value === 'read' && !n.read) return false
      if (ncType.value && n.type !== ncType.value) return false
      return true
    })
  })
  const ncHeadSub = computed(() => {
    if (!ncUnread.value) return '全部通知均已读'
    const folded = ncItems.value.filter(n => !n.read && isAgentOwned(n) && !isHidden(n)).length
    return `你有 ${ncUnread.value} 条未读通知`
      + (folded && !ncShowAgent.value ? `（另有 ${folded} 条是 AI 自己的活，已折起）` : '')
  })

  function ncRelTime(iso: string): string {
    return relTimeShort(iso)
  }

  /** P0-4：扫描器状态（running/lastScanAt）。拿不到 = 老版本 preload，显示"未知"即可。 */
  const ncStatus = ref<{ running: boolean; lastScanAt: string | null } | null>(null)
  /** P0-5：被静音（删过）的提醒 key —— 必须看得见、能恢复，否则点过 🗑 就是 7 天哑巴。 */
  const ncMuted = ref<string[]>([])

  const ncStatusText = computed(() => {
    const s = ncStatus.value
    if (!s) return '扫描器状态：未知'
    const when = s.lastScanAt ? `上次扫描 ${ncRelTime(s.lastScanAt)}` : '尚未扫描'
    return `${s.running ? '扫描器运行中' : '扫描器已停止'} · ${when}`
  })

  async function ncLoad(): Promise<void> {
    try {
      const [list, unread] = await Promise.all([
        (window as any).tegula.notificationsList(),
        (window as any).tegula.notificationsUnreadCount(),
      ])
      ncItems.value = list || []
      ncUnreadRaw.value = unread || 0
    } catch { /* IPC 失败静默，ncReady 已做入口探测 */ }
    // 状态与静音是**增强项**：通道缺失时保持"未知"，不能让整块面板挂掉
    try {
      const t = (window as any).tegula
      if (typeof t.notificationsScannerStatus === 'function') {
        ncStatus.value = await t.notificationsScannerStatus()
      }
      if (typeof t.notificationsListMuted === 'function') {
        ncMuted.value = (await t.notificationsListMuted()) || []
      }
    } catch { /* 老 preload 没有这两条通道 */ }
  }

  /** P0-5：一次性把被忽略的提醒全部放出来（静音是 7 天 TTL，这里给手动恢复口） */
  async function ncUnmuteAll(): Promise<void> {
    try {
      const t = (window as any).tegula
      const n = typeof t.notificationsUnmuteAll === 'function' ? await t.notificationsUnmuteAll() : 0
      ctx.toast(`已恢复 ${n || 0} 条被忽略的提醒`, 'success')
      await ncLoad()
    } catch {
      ctx.toast('恢复被忽略提醒失败', 'error')
    }
  }

  async function ncRefresh(): Promise<void> {
    if (ncLoading.value) return
    ncLoading.value = true
    try {
      await (window as any).tegula.notificationsScan()
      await ncLoad()
    } catch { /* ignore */ }
    setTimeout(() => { ncLoading.value = false }, 400)
  }

  function ncToggle(): void {
    if (ncOpen.value) { closePanel(); return }
    ncOpen.value = true
    ncLoad()
  }

  function closePanel(): void {
    ncOpen.value = false
  }

  function ncSetFilter(f: 'all' | 'unread' | 'read'): void {
    ncFilter.value = f
  }
  function ncSetType(t: string): void {
    ncType.value = String(t || '')
  }

  // ── 分类订阅（2026-11-21）────────────────────────────────────────────
  async function ncLoadHidden(): Promise<void> {
    try {
      const p: any = await (window as any).tegula.prefsGet()
      const raw = Array.isArray(p?.ncHiddenTypes) ? p.ncHiddenTypes : []
      ncHidden.value = raw.map((x: any) => String(x)).filter((x: string) => !!NC_TYPE_META[x])
      const rp = Array.isArray(p?.ncHiddenProjects) ? p.ncHiddenProjects : []
      ncHiddenProjects.value = rp.map((x: any) => String(x)).filter(Boolean)
    } catch { /* 读不到偏好按“全订阅”处理，不挡面板 */ }
    try {
      const ps: any[] = await (window as any).tegula.loadProjects()
      ncProjects.value = (ps || []).map((p: any) => ({ id: String(p.id || ''), name: String(p.name || p.id || '') }))
        .filter((p) => !!p.id)
    } catch { ncProjects.value = [] }
  }

  async function ncSaveHidden(): Promise<void> {
    try {
      const r: any = await (window as any).tegula.prefsSetMany({
        ncHiddenTypes: [...ncHidden.value],
        ncHiddenProjects: [...ncHiddenProjects.value],
      })
      if (r && r.ok === false) ctx.toast('订阅没存进去：' + (r.error || '未知原因'), 'error')
    } catch (e: any) {
      ctx.toast('订阅没存进去：' + (e?.message || e), 'error')
    }
  }

  async function ncToggleType(id: string, on: boolean): Promise<void> {
    const t = String(id || '')
    if (!NC_TYPE_META[t]) return
    if (on) ncHidden.value = ncHidden.value.filter((x) => x !== t)
    else if (!ncHidden.value.includes(t)) ncHidden.value = [...ncHidden.value, t]
    await ncSaveHidden()
  }

  async function ncToggleProject(id: string, on: boolean): Promise<void> {
    const p = String(id || '')
    if (!p) return
    if (on) ncHiddenProjects.value = ncHiddenProjects.value.filter((x) => x !== p)
    else if (!ncHiddenProjects.value.includes(p)) ncHiddenProjects.value = [...ncHiddenProjects.value, p]
    await ncSaveHidden()
  }

  async function ncResetSubs(): Promise<void> {
    ncHidden.value = []
    ncHiddenProjects.value = []
    await ncSaveHidden()
    ctx.toast('已恢复全部通知类型与项目', 'success')
  }

  /**
   * 通知 → 可跳目标的标签。**返回 null = 这条没有可跳对象（只标已读）**。
   * 同一个函数同时驱动三件事：行尾箭头显不显示、title 提示、点击后跳哪 —— 三处必须一致，
   * 否则会出现“箭头亮着点了没反应”这种新的"无效按钮"（2026-10-01 用户第 1 条原话）。
   */
  function ncTargetOf(n: any): string | null {
    const t = String(n.type || '')
    if (['task-deadline', 'task-timeout', 'task-stalled', 'task-review', 'blocker-broken'].includes(t)) {
      return n.sourceId ? '跳到这个任务' : null
    }
    if (t === 'todo-due') return '跳到待办'
    if (t === 'parse-error') return '查看解析错误'
    if (t === 'backup-failed' || t === 'update-downloaded' || t === 'update-available') return '打开设置'
    if (t === 'questionnaire-pending') return n.sourceId ? '去答这一卷' : '打开问卷'
    // 草案：点了直接去作战计划（那里才有「提成阶段卡」）；结构地图：打开地图弹窗自己核一遍
    if (t === 'plan-draft') return '去作战计划提成'
    if (t === 'structmap-stale') return '去核实结构地图'
    if (t === 'log-retention') return '去日志页清理超期'
    // 联动第三批：反问回卷里处理；已批准未落卡回问卷页；技能落后回设置页
    if (t === 'deck-askback') return '去处理反问'
    if (t === 'deck-undelivered') return '去决策页开施工单'
    if (t === 'skill-drift') return '去重新安装技能'
    if (t === 'memory-pending') return '去记忆页审批'
    // 2026-12-10（卡 bc08cefc）：决策待审批 → 决策页「待审批」那一列
    if (t === 'decision-pending') return '去决策页审批'
    if (t === 'project-memory-draft') return '去通过项目记忆'
    if (t === 'memory-review-overdue') return '去记忆页复核'
    if (t === 'project-memory-gap') return '去补项目记忆'
    return null
  }

  /**
   * 通知点击跳转（2026-10-01 用户第 1 条：“目前点下去是无效按钮”）。
   *
   * 口径：先按原行为标已读，再跳。跳不成（任务已被删除/已归档）只 toast 说明，不影响已读 ——
   * 不能因为目标没了就让面板卡在原地。
   */
  async function ncJump(n: any): Promise<void> {
    if (!ncTargetOf(n)) return
    const t = String(n.type || '')
    closePanel()
    if (['task-deadline', 'task-timeout', 'task-stalled', 'task-review', 'blocker-broken'].includes(t)) {
      let task: any = null
      try { task = await (window as any).tegula.getTask(n.sourceId) } catch { /* 旧版本没有该通道时静默 */ }
      if (task) {
        ctx.navigateTo('active')   // 任务只在看板列里，先切过去再开预览
        ctx.openCard(task)         // 复用看板卡片的打开路径（含关联日志加载）
      } else {
        ctx.toast(`任务 ${n.sourceId} 已不在活跃区（可能被删除或已归档）`, 'error')
      }
      return
    }
    if (t === 'todo-due') { ctx.navigateTo('todos'); return }
    // 问卷待答：直接打开问卷页并定位到那一卷（只把窗口拉起来等于没做）
    if (t === 'questionnaire-pending') {
      if (ctx.openQuestionnaire) ctx.openQuestionnaire(String(n.sourceId || ''))
      else ctx.toast('这个版本还没有问卷入口，请升级方寸', 'error')
      return
    }
    // 2026-11-20：记忆待审批 → 记忆页并筛待审批
    if (t === 'memory-pending') {
      if (ctx.openMemoryPending) ctx.openMemoryPending()
      else ctx.navigateTo('memory')
      return
    }
    if (t === 'project-memory-draft') {
      if (ctx.openProjectMemoryDraft) ctx.openProjectMemoryDraft()
      else ctx.navigateTo('memory')
      return
    }
    // 2026-12-14 · 记忆三刀 C：缺口都落在记忆页（复核那一列 / 项目记忆页）
    if (t === 'memory-review-overdue' || t === 'project-memory-gap') { ctx.navigateTo('memory'); return }
    if (t === 'parse-error') { ctx.showParseErrors(); return }
    if (t === 'backup-failed' || t === 'update-downloaded' || t === 'update-available') { ctx.openSettings(); return }
    // 2026-11-11：草案 → 作战计划（sourceId 是草案文件名，项目名就是它的前缀）
    if (t === 'plan-draft') {
      if (ctx.openPlanDrafts) ctx.openPlanDrafts(String(n.sourceId || '').split('-')[0])
      else { ctx.navigateTo('projects'); ctx.toast('去「项目页 → 作战计划」提成这份草案', 'info') }
      return
    }
    // 2026-11-11：结构地图 → 打开地图弹窗（那里面才有「最后核实」与逐项目行）
    if (t === 'structmap-stale') {
      if (ctx.openStructMap) ctx.openStructMap()
      else ctx.toast('去设置页 → 项目方针 → 结构地图核对一遍', 'info')
      return
    }
    // 2026-11-11：日志过保留期 → 切到日志页，那里才有「清理超期」
    if (t === 'log-retention') { ctx.navigateTo('logs'); return }
    // 2026-11-11（联动第三批）——
    // 反问：直接打开那一卷（反问在原地处理才有意义）
    if (t === 'deck-askback') {
      if (ctx.openQuestionnaire) ctx.openQuestionnaire(String(n.sourceId || ''))
      else { ctx.navigateTo('projects'); ctx.toast('去问卷页处理反问', 'info') }
      return
    }
    // 已批准未开单：去决策页（2026-11-28 起「落卡」已换成「开施工单」）
    if (t === 'deck-undelivered') {
      if (ctx.openDecisions) ctx.openDecisions()
      else ctx.toast('去决策页，从批准的决策开施工单', 'info')
      return
    }
    // 技能副本落后：去设置页（技能区有「重新安装」）
    if (t === 'skill-drift') { ctx.openSettings(); return }
    // 2026-12-10（卡 bc08cefc）：决策待审批 → 决策页（与系统气泡点击走同一个落点）
    if (t === 'decision-pending') {
      if (ctx.openDecisions) ctx.openDecisions()
      else { ctx.navigateTo('decisions'); ctx.toast('去决策页「待审批」那一列处理', 'info') }
      return
    }
  }

  async function ncClickItem(n: any): Promise<void> {
    if (!n.read) {
      try {
        await (window as any).tegula.notificationsMarkRead(n.id)
        n.read = true
        ncUnreadRaw.value = Math.max(0, ncUnread.value - 1)
      } catch { /* ignore */ }
    }
    await ncJump(n)
  }

  async function ncToggleRead(n: any): Promise<void> {
    try {
      await (window as any).tegula.notificationsMarkRead(n.id)
      if (!n.read) { n.read = true; ncUnreadRaw.value = Math.max(0, ncUnread.value - 1) }
    } catch { /* ignore */ }
  }

  async function ncMarkAllRead(): Promise<void> {
    try {
      await (window as any).tegula.notificationsMarkAllRead()
      await ncLoad()
    } catch { /* ignore */ }
  }

  async function ncDelete(n: any): Promise<void> {
    try {
      await (window as any).tegula.notificationsDelete(n.id)
      await ncLoad()
    } catch { /* ignore */ }
  }

  async function ncClearAll(): Promise<void> {
    try {
      await (window as any).tegula.notificationsClear()
      await ncLoad()
    } catch { /* ignore */ }
  }

  function onDocumentClick(e: MouseEvent): void {
    if (!ncOpen.value) return
    const wrap = (e.target as HTMLElement).closest('.nc-wrap, .nc-panel, .nc-bell')
    if (!wrap) closePanel()
  }

  function onKeydown(e: KeyboardEvent): void {
    if (e.key !== 'Escape') return
    if (ncOpen.value) { closePanel(); return }
    // 2026-09-26 卡 033：Esc 关掉**最上层弹窗**。同样不逐个维护弹窗清单：
    // 取 DOM 里最后一个 .overlay，点它的“取消”（.acts .ghost）。找不到就什么都不做。
    // ⚠ 必须**先滤掉 display:none 的**（同下面 Ctrl+S 那条口径）：
    //   方寸有几块 `.overlay` 是**常驻 DOM 但靠 display 藏起来**的（roverlay / soverlay 等），
    //   它们的模板位置排在待办编辑弹窗**后面**。不滤可见性时，`overlays[length-1]` 拿到的是
    //   那块**看不见**的，于是“待办编辑弹窗开着时按 Esc 关不掉”—— 2026-10-14 真点击 e2e
    //   解锁后实测到的（此前这一层恒 SKIP，从没验过）。
    const overlays = (Array.from(document.querySelectorAll('.overlay')) as HTMLElement[])
      .filter(el => window.getComputedStyle(el).display !== 'none')
    const top = overlays[overlays.length - 1]
    if (!top) return
    // ① 有“取消”按钮就点它（多数弹窗的约定：`.acts .ghost`）。
    const cancel = top.querySelector('.acts .ghost') as HTMLElement | null
    if (cancel) { cancel.click(); return }
    // ② 兜底：这块弹窗**没有**“取消”按钮（设置面板就是这样）—— 派发一次 mousedown 到遮罩本体，
    //    走它自己的 `@mousedown.self` 关闭路径（全站遮罩统一绑的那条）。
    //    ⚠ 2026-10-15：此前只有 ①，于是“设置弹窗开着时按 Esc 什么都不发生”——
    //    真点击 e2e 实测到的（那时 Esc 会先被更靠后的设置遮罩截住，表现为"待办弹窗关不掉"）。
    //    兜底只发事件、不猜状态，所以对没有绑定关闭手势的遮罩也**不会误关**任何东西。
    top.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }))
  }

  /** 全局快捷键（2026-09-25 用户第 6 条：“希望有一些简单的快捷键，比如保存和撤销”）
   *
   *  Ctrl/Cmd+S = 保存当前打开的弹窗。
   *  · 不逐个维护“哪个弹窗开着”：`v-if` 的弹窗关着时根本不在 DOM 里，所以直接取
   *    当前 DOM 里可见的最后一个 `.overlay`，点它的**主操作按钮 `.acts .pri`**。
   *    以后新增弹窗自动被覆盖，不会漏接线（上一轮“通道早通、UI 无入口”就是漏接线）。
   *  · **只认 `.pri`**：验收弹窗的“通过”是 `.ok`、驳回是 `.danger` —— 裁决类按钮
   *    **刻意不接管**，Ctrl+S 误触一下就把任务验收了，代价太大，必须用手点。
   *  · Ctrl+Z 只在**焦点不在输入控件里**时接管（2026-10-21 暮雨第 1 条：“狂按 Ctrl+Z
   *    也没用”）：它撤的是撤销条上那**一笔状态动作**（完成 / 归档），不是文字。
   *    焦点在 input/textarea/contenteditable 时一律放行原生撤销 —— 那里覆盖的是
   *    "这次输入"，抢过来只会让人更没法改错字。
   */
  function ncInit(): void {
    const t = (window as any).tegula
    ncReady.value = !!(t && typeof t.notificationsList === 'function')
    if (!ncReady.value) return  // preload 未暴露通知 IPC → 隐藏铃铛（防僵尸按钮）
    document.addEventListener('mousedown', onDocumentClick)
    document.addEventListener('keydown', onKeydown)
    ncLoad()
    // 订阅偏好是面板增强项：读不到就按“全订阅”，不挡通知本身
    void ncLoadHidden()
    // 2026-11-21：主进程每次落盘变更都推一次；面板开着就重拉列表，
    // 2026-12-13：关着也重拉列表 —— “待我处理”要按 type 去重，只有未读数判不了
    // （新增一条记忆待批时，光加数字会让同一件事又被算进“其他未读通知”）。
    if (typeof t.onNotificationsChanged === 'function') {
      ncChangeOff = t.onNotificationsChanged(() => {
        void ncLoad()
      })
    }
    // 兜底轮询：事件丢了/老 preload 也能收敛。同样拉列表 —— 只拉计数会让类型集合停在旧值。
    ncTimer = window.setInterval(() => {
      void ncLoad()
    }, 15_000)
  }

  onUnmounted(() => {
    if (ncTimer) { clearInterval(ncTimer); ncTimer = null }
    if (ncChangeOff) { try { ncChangeOff() } catch { /* ignore */ } ncChangeOff = null }
    document.removeEventListener('mousedown', onDocumentClick)
    document.removeEventListener('keydown', onKeydown)
  })

  return {
    NC_TYPE_META, ncOpen, ncReady, ncLoading, ncUnread, ncItems, ncFilter, ncType, ncTypes, ncHidden, ncHiddenProjects, ncProjects, ncSubOpen, ncAllTypes, ncCounts, ncVisible, ncHeadSub, ncRelTime, ncStatus, ncMuted, ncStatusText, ncLoad, ncUnmuteAll, ncRefresh, ncToggle, closePanel, ncSetFilter, ncSetType, ncToggleType, ncToggleProject, ncResetSubs, ncLoadHidden, ncTargetOf, ncJump, ncClickItem, ncToggleRead, ncMarkAllRead, ncDelete, ncClearAll, ncInit, ncShowAgent, ncAgentOwnedCount, isAgentOwned
  }
}
