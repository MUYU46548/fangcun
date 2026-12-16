<!--
  顶部页签“规划”（2026-12-11 重做，用户驳回“项目页自创子页签”后改回这里）

  这一页就是用户要的“规划”页：需求 → 出题写模型题 → 你复核 → 再出题 → 你答 → 决定 / 已排除 → 规划产物 → 批准 → 施工卡。
  （2026-12-15 用户指正：旧标语“跑判据”不是这条链的一步——判据是每条决定里的字段、由兑现账落状态；
   而且它漏了 12-11 之后真正的产物：规划产物八节 / 批准 / 当前施工卡。）
  项目列表在上，选一个项目，下面就是它的规划状态；不产阶段卡、不新建任务卡。
  数据只读；出题/落决定由 DSH 里的 agent 执行。
-->
<template>
  <main id="board" class="ph-view" data-planning-home>
    <div class="ph-head">
      <div>
        <h2 class="ph-title">规划</h2>
        <p class="ph-sub">需求 → 出题写模型题 → 你复核 → 再出题 → 你答 → 决定 / 已排除 → 规划产物（交付物切片）→ 批准 → 施工卡</p>
      </div>
      <Button size="sm" variant="ghost" :disabled="loading" @click="reload">刷新</Button>
    </div>

    <div v-if="projects.length" class="ph-projects" data-planning-projects>
      <button
        v-for="p in projects"
        :key="p.id"
        class="ph-proj"
        :class="{ on: p.id === selectedId }"
        :data-planning-project="p.id"
        :title="p.name"
        @click="selectedId = p.id"
      >
        <span class="ph-proj-name">{{ p.name }}</span>
        <span class="ph-proj-stat" :class="statClass(summaryOf(p.id))">{{ statText(summaryOf(p.id)) }}</span>
      </button>
    </div>

    <div v-if="loading" class="ph-empty">正在读各项目的规划状态…</div>
    <div v-else-if="error" class="ph-empty ph-err">{{ error }}</div>
    <PlanningView
      v-else-if="selectedId"
      :key="detailKey + ':' + selectedId"
      :project="selectedId"
      :project-name="selectedName"
      :project-info="selectedInfo"
      headless
      @dispatch-plan="$emit('dispatch-plan', $event)"
      @dispatch-decision="$emit('dispatch-decision', $event)"
      @open-questions="$emit('open-questions', $event)"
      @open-legacy-plan="$emit('open-legacy-plan', $event)"
      @open-task="$emit('open-task', $event)"
      @open-log="$emit('open-log', $event)"
      @open-memory="$emit('open-memory', $event)"
      @open-search="$emit('open-search', $event)"
      @notify="onNotify"
    />
    <div v-else class="ph-empty">还没有登记项目。</div>
  </main>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import Button from '../components/ui/Button.vue'
import PlanningView from './PlanningView.vue'

interface ProjectBrief {
  id: string
  name: string
  repo?: string
  note?: string
  statusNow?: string
  roadmap?: string
  taskCount?: number
  activeTasks?: number
  completedTasks?: number
}
interface Summary {
  project: string
  packExists: boolean
  packGeneratedAt: string
  pending: number
  answered: number
  decisions: number
  machine: number
  exclusions: number
}

const props = defineProps<{ projects: ProjectBrief[] }>()
const emit = defineEmits<{
  (e: 'dispatch-plan', p: {
    id: string; name?: string; mode?: 'asks' | 'targeted' | 'full' | 'artifact'
    focus?: string; decision?: string; better?: string
  }): void
  (e: 'dispatch-decision', p: { id: string; name?: string; decisionId: string; decisionTitle: string }): void
  (e: 'open-questions', deck?: string): void
  (e: 'open-legacy-plan', id: string): void
  (e: 'open-task', id: string): void
  (e: 'open-log', id: string): void
  (e: 'open-memory', id: string): void
  (e: 'open-search', project: string): void
  (e: 'notify', msg: string, kind?: 'success' | 'error' | 'info'): void
}>()

const selectedId = ref('')
const summaries = ref<Record<string, Summary>>({})
const loading = ref(false)
const error = ref('')
const detailKey = ref(0)

const selectedName = computed(() => {
  const p = props.projects.find((x) => x.id === selectedId.value)
  return p?.name || selectedId.value
})

/** 项目档案（registry 里的状态 / 路线图 / 说明 + 任务计数）随规划页一起显示。 */
const selectedInfo = computed(() => {
  const p = props.projects.find((x) => x.id === selectedId.value)
  if (!p) return null
  return {
    repo: p.repo || '',
    note: p.note || '',
    statusNow: p.statusNow || '',
    roadmap: p.roadmap || '',
    taskCount: Number(p.taskCount || 0),
    activeTasks: Number(p.activeTasks || 0),
    completedTasks: Number(p.completedTasks || 0),
  }
})

function summaryOf(id: string): Summary | undefined {
  return summaries.value[id]
}

function statText(s: Summary | undefined): string {
  if (!s) return '…'
  if (s.pending > 0) return `待答 ${s.pending}`
  if (s.decisions > 0) return `决定 ${s.decisions}`
  if (s.packExists) return '待出题'
  return '未开始'
}

function statClass(s: Summary | undefined): string {
  if (!s) return 'is-loading'
  if (s.pending > 0) return 'is-pending'
  if (s.decisions > 0) return 'is-decided'
  if (s.packExists) return 'is-pack'
  return 'is-none'
}

function onNotify(msg: string, kind?: 'success' | 'error' | 'info'): void {
  emit('notify', msg, kind)
}

async function loadSummaries(): Promise<void> {
  const ids = props.projects.map((p) => p.id).filter(Boolean)
  if (!ids.length) { summaries.value = {}; return }
  loading.value = true
  error.value = ''
  try {
    const r: any = await (window as any).tegula?.planningOverviewAll?.(ids)
    if (!r || r.ok === false) {
      summaries.value = {}
      error.value = String(r?.error || '读不到各项目的规划状态')
    } else {
      summaries.value = r.items || {}
    }
  } catch (e: any) {
    summaries.value = {}
    error.value = '读不到各项目的规划状态：' + (e?.message || e)
  } finally {
    loading.value = false
    if (!selectedId.value || !ids.includes(selectedId.value)) {
      const withPending = ids.find((id) => Number(summaries.value[id]?.pending || 0) > 0)
      const preferred = ids.includes('fangcun-base') ? 'fangcun-base' : ''
      selectedId.value = withPending || preferred || ids[0]
    }
  }
}

async function reload(): Promise<void> {
  detailKey.value++
  await loadSummaries()
}

onMounted(loadSummaries)
</script>

<style scoped>
.ph-view { padding: 18px 22px 30px; overflow: auto; }
.ph-head { display: flex; align-items: flex-start; justify-content: space-between; gap: 12px; margin-bottom: 12px; }
.ph-title { margin: 0; font-size: 17px; color: var(--ui-foreground); }
.ph-sub { margin: 4px 0 0; font-size: 13px; color: var(--ui-muted-foreground); }
.ph-projects { display: flex; flex-wrap: wrap; gap: 6px; margin: 0 0 16px; }
.ph-proj {
  display: inline-flex; align-items: center; gap: 7px; min-height: 32px;
  padding: 4px 10px; border: 1px solid var(--ui-border); border-radius: 8px;
  background: var(--ui-card); color: var(--ui-foreground); font: inherit; font-size: 12.5px;
  cursor: pointer;
}
.ph-proj:hover { background: var(--ui-accent); }
.ph-proj.on { border-color: var(--ui-primary); box-shadow: 0 0 0 1px var(--ui-primary) inset; }
.ph-proj-name { max-width: 150px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.ph-proj-stat { padding: 1px 6px; border-radius: 6px; font-size: 11.5px; }
.ph-proj-stat.is-pending { background: var(--ui-destructive); color: var(--ui-destructive-foreground); }
.ph-proj-stat.is-decided { background: var(--ui-success); color: var(--ui-success-foreground); }
.ph-proj-stat.is-pack, .ph-proj-stat.is-none, .ph-proj-stat.is-loading { background: var(--ui-accent); color: var(--ui-muted-foreground); }
.ph-empty { padding: 28px 4px; font-size: 13px; color: var(--ui-muted-foreground); }
.ph-err { color: var(--ui-destructive); }
</style>
