<!--
  顶部页签“规划”（2026-12-11 重做；2026-12-17 用共享 UI 基座重排）

  这一页就是“规划”页：选一个项目，看它走到哪一步、下一步点哪。
  需求 → 出题写模型题 → 你复核 → 再出题 → 你答 → 决定 / 已排除 → 规划产物（交付物切片）→ 批准 → 施工卡。
  数据只读；出题 / 落决定由 DSH 里的 agent 执行。
-->
<template>
  <main id="board" class="ph-view" data-planning-home>
    <PageHeader
      title="规划"
      description="选一个项目，在“规划控制台”选全项目规划或定向规划；回答、确认、导出都点按钮。旧规划文档只读归档。"
    >
      <Button size="tool" variant="ghost" :disabled="loading" @click="reload">刷新</Button>
    </PageHeader>

    <div v-if="projects.length" class="ph-projects" data-planning-projects>
      <Button
        v-for="p in projects"
        :key="p.id"
        variant="outline"
        class="ph-proj"
        :class="{ on: p.id === selectedId }"
        :data-planning-project="p.id"
        :title="p.name"
        @click="selectedId = p.id"
      >
        <span class="ph-proj-name">{{ p.name }}</span>
        <span class="ph-proj-stat" :class="statClass(summaryOf(p.id))">{{ statText(summaryOf(p.id)) }}</span>
      </Button>
    </div>

    <div v-if="loading" class="ph-empty">正在读各项目的规划状态…</div>
    <div v-else-if="error" class="ph-empty ph-err">{{ error }}</div>
    <template v-else-if="selectedId">
      <PlanningView
        :key="detailKey + ':' + selectedId"
        :project="selectedId"
        :project-name="selectedName"
        :project-info="selectedInfo"
        headless
        :hide-next="controlActive"
        :legacy-read-only="controlActive"
        @dispatch-plan="$emit('dispatch-plan', $event)"
        @dispatch-decision="$emit('dispatch-decision', $event)"
        @open-questions="$emit('open-questions', $event)"
        @open-legacy-plan="$emit('open-legacy-plan', $event)"
        @open-task="$emit('open-task', $event)"
        @open-log="$emit('open-log', $event)"
        @open-memory="$emit('open-memory', $event)"
        @open-search="$emit('open-search', $event)"
        @notify="onNotify"
      >
        <template #console>
          <PlanningControlConsole :project="selectedId" @notify="onNotify" @active="controlActive = $event" @start="onControlStart" />
        </template>
      </PlanningView>
    </template>
    <div v-else class="ph-empty">还没有登记项目。</div>
  </main>
</template>

<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import Button from '../components/ui/Button.vue'
import PageHeader from '../components/ui/PageHeader.vue'
import PlanningControlConsole from '../components/planning/PlanningControlConsole.vue'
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
  (e: 'control-start', p: { id: string; name?: string; resume?: boolean; mode?: 'targeted' | 'full'; focus?: string }): void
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
const controlActive = ref(false)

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

function onControlStart(payload: { resume?: boolean; mode?: 'targeted' | 'full'; focus?: string }): void {
  if (!selectedId.value) return
  emit('control-start', {
    id: selectedId.value,
    name: selectedName.value,
    resume: payload?.resume === true,
    mode: payload?.mode === 'targeted' ? 'targeted' : 'full',
    focus: String(payload?.focus || ''),
  })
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
watch(selectedId, () => { controlActive.value = false })
</script>

<style scoped>
.ph-view { padding: 20px 24px 32px; overflow: auto; }
.ph-projects { display: flex; flex-wrap: wrap; gap: 8px; margin: 0 0 16px; }
.ph-proj { min-height: 32px; padding: 4px 10px; gap: 8px; border-radius: 8px; font-size: 13px; font-weight: 500; }
.ph-proj.on { border-color: var(--ui-primary); box-shadow: inset 0 -2px 0 var(--ui-primary); font-weight: 600; }
.ph-proj-name { max-width: 180px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.ph-proj-stat { flex: none; padding: 2px 6px; border-radius: 6px; font-size: 12px; font-weight: 600; line-height: 1.3; }
.ph-proj-stat.is-pending { background: var(--ui-destructive); color: var(--ui-destructive-foreground); }
.ph-proj-stat.is-decided { background: var(--ui-success); color: var(--ui-success-foreground); }
.ph-proj-stat.is-pack, .ph-proj-stat.is-none, .ph-proj-stat.is-loading { background: var(--ui-accent); color: var(--ui-muted-foreground); }
.ph-empty { padding: 28px 4px; font-size: 13px; color: var(--ui-muted-foreground); }
.ph-err { color: var(--ui-destructive); }
</style>
