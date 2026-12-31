<!--
  阻塞页 · v10（2026-12-25 · 筹划 sh-20261223-20lqur）

  主清单只回答一句话：谁在等谁，下一张推哪张。
    · 数据 = 卡上的 `阻塞` 字段（AI 新建卡时答的任务卡） + flags.yaml 的 waiting / parked 旗；
    · 每条都能点“此项无效”撤掉并留痕（旗 = 解旗；任务 = 从阻塞字段摘掉这一条）；
    · 已删除“正文写着在等（AI 推断、点一下写回）”那一层，不再扫正文关键词。
  停摆 / 项目本周 / 谁挡谁仍收在默认收起的“其它”折叠里，按现状保留。
-->
<template>
  <main id="board" class="blockers-view">
    <div class="blockers-header">
      <h3>阻塞 · 在等谁</h3>
      <span class="blockers-count" data-bl-count>在等 {{ mainRows.length }} 条 · 停摆 {{ overview.stale.total }} 条</span>
    </div>
    <div v-if="loadError" class="bl-error">读不到：{{ loadError }}（读不到，不等于“没有”，别当成 0）</div>

    <section class="bl-layer" data-bl-layer="waiting">
      <div class="bl-layer-head">在等谁 <em>一条一个关系：谁在等谁，下一张可推的卡（点卡名就打开它）</em></div>
      <p class="bl-explain" data-bl-explain>
        <b>这是什么：</b>AI 新建任务卡时答的“在等谁”会自动落在这里（等任务卡走卡的阻塞字段；等项目 / 外部 / 人走等待旗）；
        人也可以手工挂旗补录。它<b>不改卡的状态</b>；点“此项无效”判定这一条为无效阻塞并留痕。
      </p>
      <!-- 2026-12-29：人不用等停摆卡也能在这里记一条“在等谁”（项目或卡都行；等人/等外部/等项目/等规划）。 -->
      <form class="bl-addw" data-bl-add @submit.prevent="saveAddWait">
        <span class="bl-addw-k">记一条在等谁</span>
        <select v-model="addSubject" class="bl-addw-sel" data-bl-add-subject aria-label="谁被卡住">
          <option value="" disabled>谁被卡住</option>
          <option v-for="p in projects" :key="'p:' + p.id" :value="'项目:' + p.id">项目：{{ p.name || p.id }}</option>
          <option v-for="t in taskRows" :key="'t:' + t.id" :value="'卡:' + t.id">卡：{{ t.title || t.id }}</option>
        </select>
        <select v-model="addKind" class="bl-addw-sel" data-bl-add-kind aria-label="在等谁的类型">
          <option v-for="o in WAIT_KIND_OPTIONS" :key="o.k" :value="o.k">{{ o.label }}</option>
        </select>
        <input v-if="addKind !== 'plan'" v-model="addName" class="bl-input bl-addw-name" data-bl-add-name
          placeholder="在等谁的名字（人名 / 外部事由 / 项目名）" />
        <input v-model="addNote" class="bl-input bl-addw-note" data-bl-add-note
          placeholder="一句话：为什么卡住 / 缺什么规划" />
        <Button variant="outline" size="tool" data-bl-add-save :disabled="!addSubject || (addKind !== 'plan' && !addName.trim())"
          @click="saveAddWait">记下</Button>
      </form>
      <p v-if="actionError" class="bl-error" role="alert" data-bl-action-error>{{ actionError }}</p>
      <div v-if="!mainRows.length" class="bl-empty" data-bl-empty>
        现在没有在等谁。AI 新建卡时必须答一次“在等谁”；卡住了也可以去下面“其它 › 停摆”挂一面旗。
      </div>
      <article v-for="r in mainRows" :key="r.id" class="bl-wait"
        :data-bl-flag="r.kind === 'flag' ? r.id : null"
        :data-bl-card-blocker="r.kind === 'task' ? r.id : null">
        <div class="bl-wait-main">
          <span class="bl-title">{{ r.subjectTitle }}</span>
          <span v-if="r.subjectTitle !== r.subject" class="bl-id">{{ r.subject }}</span>
          <span class="bl-kind">{{ r.kindLabel }}</span>
          <span v-if="r.targetName" class="bl-target">{{ r.targetName }}</span>
          <span v-if="r.byAi" class="bl-ai-tag" :data-bl-ai-flag="r.kind === 'flag' ? '' : null"
            title="AI 新建卡时自动写入的，非人工填写">AI 写的</span>
          <span v-if="r.source" class="bl-source" :data-bl-source="r.id">出处：{{ r.source }}</span>
          <span v-if="r.note" class="bl-note">{{ r.note }}</span>
          <span v-if="r.days !== null" class="bl-days">· {{ r.days }} 天</span>
        </div>
        <div class="bl-wait-next">
          <span class="bl-next-k">下一张</span>
          <button v-if="r.next" class="bl-next-card" :data-bl-next="r.id"
            :title="'打开这一张：' + r.next.title" @click="emit('open-task', r.next.id)">
            {{ r.next.title }}<span class="bl-next-go"> <ArrowRight :size="14" aria-hidden="true" /></span>
          </button>
          <span v-else class="bl-next-none">{{ r.noneText }}</span>
        </div>
        <div class="bl-wait-acts">
          <Button v-if="r.planProjectId" variant="primary" size="tool" :disabled="busy"
            :data-bl-open-plan="r.id"
            title="带着这句“缺什么规划”去方寸规划页开一次规划（不自动派单、不自动开记录）"
            @click="emit('open-plan', { projectId: r.planProjectId, question: r.planQuestion, flagId: r.flagId })">开规划</Button>
          <Button v-if="r.subjectIsTask" variant="ghost" size="tool"
            @click="emit('open-task', r.subject)">打开卡</Button>
        <Button v-if="r.next" variant="ghost" size="tool" cost :disabled="busy" :data-bl-dispatch="r.next.id"
            title="把这张卡拼成派工单发给 DSH 开工 —— 会走总闸 / 冷却 / 费用确认，真的会花钱"
            @click="emit('dispatch-task', r.next.id)"><Send :size="14" aria-hidden="true" /> 派单</Button>
          <Button variant="ghost" size="tool" :disabled="busy" :data-bl-not="r.id"
            :title="r.kind === 'flag' ? '判定此项为无效阻塞：解旗并留痕' : '判定此项为无效阻塞：从卡的阻塞字段摘掉并留痕'"
            @click="removeRow(r)">此项无效</Button>
        </div>
      </article>
    </section>

    <details class="bl-more" data-bl-more>
      <summary class="bl-more-sum">
        其它：停摆 {{ overview.stale.total }} 条（可挂旗） · 项目本周 · 谁挡谁
      </summary>

      <section class="bl-layer" data-bl-layer="stale">
        <div class="bl-layer-head">停摆 <em>&gt; 7 天没动 · 最多列 5 条 · 不自动关、不自动改状态</em></div>
        <div v-if="!overview.stale.visible.length" class="bl-empty">没有停摆的卡</div>
        <div class="bl-row" v-for="r2 in overview.stale.visible" :key="r2.id" :data-bl-stale="r2.id">
          <span class="bl-days">{{ r2.days }} 天</span>
          <span class="bl-title">{{ r2.title }}</span>
          <span class="bl-id">{{ r2.id }}</span>
          <span v-if="r2.ask" class="bl-ask" title="超过 21 天：续 / 砍 / 挂旗，选一个">该问：续 / 砍 / 挂旗</span>
          <Button variant="ghost" size="tool" :disabled="busy" :title="'给这张卡挂一面旗：记下它在等谁（不填目标 = 搁置）。不改它的状态'"
            @click="openFlag(r2.id)"><Flag :size="14" aria-hidden="true" /> 挂旗</Button>
          <Button variant="ghost" size="tool" @click="emit('open-task', r2.id)">打开卡</Button>
          <div v-if="flagOpen === r2.id" class="bl-flagform" data-bl-flagform>
            <span class="bl-flagform-k">在等谁</span>
            <input class="bl-input" v-model="flagTarget" data-bl-flagtarget
              placeholder="项目名 / 人名 / 外部事由；留空 = 暂时搁置" @keyup.enter="saveFlag(r2.id)" />
            <input class="bl-input" v-model="flagNote" placeholder="备注（可选）：为什么卡住" />
            <Button variant="ghost" size="tool" :disabled="busy" @click="saveFlag(r2.id)">挂上</Button>
            <Button variant="ghost" size="tool" @click="closeFlagForm()">取消</Button>
          </div>
        </div>
        <div v-if="overview.stale.rest" class="bl-rest">还有 {{ overview.stale.rest }} 条 —— 先处理上面这几条，别一次摊一屏</div>
      </section>

      <section class="bl-layer" data-bl-layer="weekly">
        <div class="bl-layer-head">项目本周 <em>一行一句话 · 没写就是“本周未更新”</em></div>
        <div v-if="!projects.length" class="bl-empty">读不到项目列表</div>
        <div class="bl-week-row" v-for="p in projects" :key="p.id" :data-bl-weekly="p.id">
          <span class="bl-title">{{ p.name || p.id }}</span>
          <input class="bl-input" v-model="weeklyDraft[p.id]" :placeholder="weeklyOf(p.id)"
            @keyup.enter="saveWeekly(p.id)" />
          <Button variant="ghost" size="tool" :disabled="busy" @click="saveWeekly(p.id)">保存</Button>
        </div>
      </section>

      <details class="blocker-evidence" v-if="chains.length">
        <summary>证据：谁挡谁 · {{ chains.length }} 条（点开核对）</summary>
        <div class="blocker-chains">
          <div v-for="src in chains" :key="src.id" class="chain-card">
            <div class="chain-main">
              <span class="chain-id">{{ src.id }}</span>
              <span class="chain-title">{{ src.title }}</span>
              <span class="st" :class="'st-' + statusClass(src.status)">{{ src.status }}</span>
              <Button class="chain-go" variant="ghost" size="tool" @click="emit('open-task', src.id)">打开卡片 <ArrowRight :size="14" aria-hidden="true" /></Button>
            </div>
            <div class="chain-arrow"><ArrowDown :size="14" aria-hidden="true" /> 阻塞了 {{ (src.blockedTasks || []).length }} 个任务</div>
            <div class="chain-blockers">
              <div v-for="t in src.blockedTasks" :key="t.id" class="chain-blocker">
                <span class="cb-status"><CircleDashed :size="14" aria-hidden="true" /></span>
                <span class="cb-id">{{ t.id }}</span>
                <span class="cb-title">{{ t.title }}</span>
                <span class="st small" :class="'st-' + statusClass(t.status)">{{ t.status }}</span>
              </div>
            </div>
          </div>
        </div>
      </details>
    </details>

    <div v-if="!mainRows.length && !chains.length && !overview.stale.total" class="empty-state">
      <div class="empty-icon"><CircleCheck :size="24" aria-hidden="true" /></div>
      <div class="empty-text">没有人在等谁，也没有停摆</div>
      <div class="empty-sub">在等谁是关系；停摆是 7 天没动。两件事分开看。</div>
    </div>
  </main>
</template>

<script setup lang="ts">
import { ArrowDown, ArrowRight, CircleCheck, CircleDashed, Flag, Send } from 'lucide-vue-next'
import { computed, onMounted, ref } from 'vue'
import Button from '../components/ui/Button.vue'
import { statusClass } from '../../shared/status'
import { classifyBlockerTarget } from '../../shared/blockerBrief'
import { planWaitProjectOf } from '../../shared/planAnswer'
import { WAIT_KIND_OPTIONS, waitTargetFor, type WaitKind } from '../../shared/planAnswer'
import { daysSince } from '../../shared/time'

/** 旧输入：主进程 getBlockerChains 给的阻塞链，只用于折叠证据 */
const props = defineProps<{ chains: any[] }>()
const emit = defineEmits<{
  (e: 'open-task', id: string): void
  /** 派单：只发意图，闸与确认在 App（dispatchTaskToDsh → dispatchToDsh） */
  (e: 'dispatch-task', id: string): void
  /** 2026-12-29：等规划阻塞点“开规划”→ 带项目与那句缺什么规划去规划页（不自动派单） */
  (e: 'open-plan', p: { projectId: string; question: string; flagId: string }): void
}>()

const api = (): any => (window as any).tegula
const overview = ref<any>({ flags: [], cardBlockers: [], stale: { visible: [], rest: 0, total: 0 }, weekly: {} })
const projects = ref<any[]>([])
const taskTitles = ref<Record<string, string>>({})
const taskRows = ref<any[]>([])
const weeklyDraft = ref<Record<string, string>>({})
// 2026-12-29：通用“记一条在等谁”表单
const addSubject = ref('')
const addKind = ref<WaitKind>('plan')
const addName = ref('')
const addNote = ref('')
const busy = ref(false)
const loadError = ref('')
const actionError = ref('')

function syncDrafts(): void {
  const draft = { ...weeklyDraft.value }
  for (const p of projects.value) {
    const id = String(p?.id || '')
    if (!id) continue
    if (!draft[id]) draft[id] = String(overview.value?.weekly?.[id]?.text || '')
  }
  weeklyDraft.value = draft
}

async function load(): Promise<void> {
  const t = api()
  if (!t || typeof t.blockersOverview !== 'function') {
    loadError.value = '这个版本没有阻塞接口（需要完全退出再打开，让后台一起更新）'
    return
  }
  try {
    const r: any = await t.blockersOverview()
    if (!r || r.ok === false) {
      loadError.value = String(r?.error || '未知原因')
      return
    }
    overview.value = {
      flags: Array.isArray(r.flags) ? r.flags : [],
      cardBlockers: Array.isArray(r.cardBlockers) ? r.cardBlockers : [],
      stale: r.stale || { visible: [], rest: 0, total: 0 },
      weekly: r.weekly || {},
    }
    loadError.value = ''
  } catch (e: any) {
    loadError.value = String(e?.message || e)
  }
  syncDrafts()
}

async function loadProjects(): Promise<void> {
  try {
    const [pl, tasks] = await Promise.all([
      api()?.loadProjects?.(),
      api()?.loadTasks?.('active'),
    ])
    projects.value = Array.isArray(pl) ? pl : []
    taskRows.value = Array.isArray(tasks) ? tasks : []
    const map: Record<string, string> = {}
    for (const t of taskRows.value) {
      const id = String(t?.id || '')
      if (id) map[id] = String(t?.title || id)
    }
    taskTitles.value = map
  } catch {
    projects.value = []
    taskRows.value = []
    taskTitles.value = {}
  }
  syncDrafts()
}

onMounted(() => { void load(); void loadProjects() })

function titleOf(subject: string): string {
  const id = String(subject || '')
  if (taskTitles.value[id]) return taskTitles.value[id]
  const p = projects.value.find((x) => String(x?.id || '') === id)
  return p ? String(p.name || p.id) : id
}
function weeklyOf(id: string): string {
  const w = overview.value?.weekly?.[id]
  return String(w?.text || '') || '本周未更新'
}
function sinceDays(iso: string): number {
  const d = daysSince(iso)
  return Number.isFinite(d) ? Math.max(0, Math.floor(d)) : 0
}

function projectIdOf(t: any): string {
  const p = t?.project
  if (Array.isArray(p)) return String(p[0] || '').trim()
  return String(p || '').trim()
}

function nextCardOf(projectId: string): { id: string; title: string } | null {
  if (!projectId) return null
  const PRI: Record<string, number> = { 高: 0, 中: 1, 低: 2 }
  const cand = taskRows.value.filter((t) => {
    const st = String(t?.status || '').trim()
    return projectIdOf(t) === projectId && (st === '待办' || st === '进行中')
  })
  cand.sort((a, b) => {
    const sa = String(a?.status || '') === '待办' ? 0 : 1
    const sb = String(b?.status || '') === '待办' ? 0 : 1
    if (sa !== sb) return sa - sb
    const pa = PRI[String(a?.priority || '')] ?? 9
    const pb = PRI[String(b?.priority || '')] ?? 9
    if (pa !== pb) return pa - pb
    const ta = Date.parse(String(a?.updated || '')) || 0
    const tb = Date.parse(String(b?.updated || '')) || 0
    if (ta !== tb) return tb - ta
    return String(a?.id || '').localeCompare(String(b?.id || ''))
  })
  const hit = cand[0]
  return hit ? { id: String(hit.id), title: String(hit.title || hit.id) } : null
}

const flagRows = computed(() => {
  const rows = Array.isArray(overview.value?.flags) ? overview.value.flags : []
  return rows.map((f: any) => {
    const subject = String(f?.subject || '')
    const t = classifyBlockerTarget(f?.target, projects.value)
    const parked = String(f?.kind || 'waiting') !== 'waiting'
    // 2026-12-29：“等规划”阻塞 —— target=`规划:<项目 id>`；项目级/卡级同一类
    const planPid = planWaitProjectOf(f?.target)
    const planProject = planPid
      ? projects.value.find((p: any) => String(p?.id || '') === planPid || String(p?.name || '') === planPid)
      : null
    const planProjectId = planPid ? String(planProject?.id || planPid) : ''
    const next = !parked && !planPid && t.kind === '项目' && t.projectId ? nextCardOf(t.projectId) : null
    const noneText = parked
      ? '搁置着 —— 不排下一张'
      : planPid
        ? '点“开规划”带着这句去规划；答卷签收后自动解除这条'
      : !String(f?.target || '').trim()
        ? '没写等谁 —— 先补一句'
        : t.kind === '外部'
          ? '等外面回话；方寸里没有下一张'
          : t.kind === '人'
            ? '等对方回话；方寸里没有下一张'
            : '那边没有待办的卡'
    const source = String(f?.source || f?.note || '').trim()
    return {
      id: String(f?.id || subject),
      kind: 'flag' as const,
      flagId: String(f?.id || ''),
      blockerId: '',
      subject,
      subjectTitle: titleOf(subject),
      subjectIsTask: !!taskTitles.value[subject],
      kindLabel: parked ? '搁置' : (planPid ? '等规划' : '在等'),
      targetName: planPid ? '规划：' + String(planProject?.name || planPid) : String(t.name || ''),
      planProjectId,
      planQuestion: String(f?.note || '').trim() || '缺规划：不知道下一步怎么改',
      source,
      note: String(f?.note || '').trim() === source ? '' : String(f?.note || '').trim(),
      days: f?.since ? sinceDays(f.since) : null,
      byAi: ['ai', 'agent'].includes(String(f?.by || '')),
      next,
      noneText,
    }
  })
})

const cardRows = computed(() => {
  const rows = Array.isArray(overview.value?.cardBlockers) ? overview.value.cardBlockers : []
  return rows.map((r: any) => ({
    id: `task:${String(r?.cardId || '')}:${String(r?.blockerId || '')}`,
    kind: 'task' as const,
    flagId: '',
    blockerId: String(r?.blockerId || ''),
    subject: String(r?.cardId || ''),
    subjectTitle: String(r?.cardTitle || r?.cardId || ''),
    subjectIsTask: true,
    kindLabel: '在等',
    targetName: String(r?.blockerTitle || r?.blockerId || ''),
    source: String(r?.source || ''),
    note: '',
    days: null,
    byAi: true,
    next: { id: String(r?.blockerId || ''), title: String(r?.blockerTitle || r?.blockerId || '') },
    noneText: '',
  }))
})

const mainRows = computed(() => [...flagRows.value, ...cardRows.value])

async function removeRow(r: any): Promise<void> {
  if (busy.value || !r) return
  busy.value = true
  actionError.value = ''
  try {
    const t = api()
    if (typeof t?.blockerRemove !== 'function') {
      actionError.value = '这个版本还没有撤除阻塞的通道（需要完全退出再打开，让后台一起更新）'
      return
    }
    const res: any = await t.blockerRemove({
      kind: r.kind,
      cardId: r.subject,
      blockerId: r.blockerId || undefined,
      flagId: r.flagId || undefined,
    })
    if (!res || res.ok === false) {
      actionError.value = String(res?.error || '没撤掉')
      return
    }
    await Promise.all([load(), loadProjects()])
  } catch (e: any) {
    actionError.value = '撤掉失败：' + String(e?.message || e)
  } finally {
    busy.value = false
  }
}

const flagOpen = ref('')
const flagTarget = ref('')
const flagNote = ref('')
function openFlag(subject: string): void {
  flagOpen.value = subject
  flagTarget.value = ''
  flagNote.value = ''
}
function closeFlagForm(): void {
  flagOpen.value = ''
  flagTarget.value = ''
  flagNote.value = ''
}
async function saveFlag(subject: string): Promise<void> {
  if (busy.value) return
  const target = String(flagTarget.value || '').trim()
  busy.value = true
  actionError.value = ''
  try {
    await api()?.flagAdd?.({
      subject,
      kind: target ? 'waiting' : 'parked',
      target,
      note: String(flagNote.value || '').trim(),
      source: '人工挂旗',
    })
    closeFlagForm()
    await load()
  } finally { busy.value = false }
}
async function saveWeekly(project: string): Promise<void> {
  if (busy.value) return
  busy.value = true
  try {
    const text = String(weeklyDraft.value[project] || '')
    await api()?.setWeekly?.({ project, text })
    await load()
    weeklyDraft.value = { ...weeklyDraft.value, [project]: text }
  } finally { busy.value = false }
}

/** 2026-12-29：阻塞页主清单顶部“记一条在等谁”—— 项目或卡作 subject，等人/等外部/等项目/等规划作 target。 */
async function saveAddWait(): Promise<void> {
  if (busy.value) return
  const sub = String(addSubject.value || '')
  const idx = sub.indexOf(':')
  const st = idx > 0 ? sub.slice(0, idx) : ''
  const sid = idx > 0 ? sub.slice(idx + 1) : ''
  if (!st || !sid) return
  const card = st === '卡' ? taskRows.value.find((t: any) => String(t?.id || '') === sid) : null
  const projectId = st === '项目' ? sid : projectIdOf(card)
  const kind = addKind.value
  const name = String(addName.value || '').trim()
  if (kind !== 'plan' && !name) {
    actionError.value = '写一下在等谁的名字'
    return
  }
  if (kind === 'plan' && !projectId) {
    actionError.value = '这张卡没写项目 —— 等规划要归到项目上，先把卡挂到项目'
    return
  }
  busy.value = true
  actionError.value = ''
  try {
    const res: any = await api()?.flagAdd?.({
      subject: sid,
      kind: 'waiting',
      target: waitTargetFor(kind, name, projectId),
      note: String(addNote.value || '').trim(),
      source: '阻塞页记在等谁',
    })
    if (!res || res.ok === false) {
      actionError.value = String(res?.error || '没记上')
      return
    }
    addName.value = ''
    addNote.value = ''
    await load()
  } catch (e: any) {
    actionError.value = '记等谁失败：' + String(e?.message || e)
  } finally {
    busy.value = false
  }
}
</script>
