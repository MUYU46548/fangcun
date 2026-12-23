<!--
  顶部页签“规划”（2026-12-19 重做：只留一个入口）

  规划是一次对话，发生在 DSH 会话里：DSH 读这个项目的章程、在办卡、卡点和上次做到哪，
  用大白话和用户把接下来做什么聊清楚；聊成的结论由它用 fangcun_write 写成任务卡或待审批决定。
  方寸这里只摆本地就能读到的项目现状，和一个“让 DSH 做规划”的按钮。
  不问模式、不让用户填规划范围、不显示回合/待答/确认/导出 —— 那些都是把 DSH 会话搬回方寸，不做。
-->
<template>
  <main id="board" class="ph-view" data-planning-home :data-planning-mode="mode">
    <!-- 2026-12-22：筹划从项目页移回规划页（它本来就是规划功能的一部分），
         与“选项目做规划”并列；筹划是第一子页签（默认），原内容收在“项目规划”。 -->
    <ShapeView v-if="mode === 'shape'" :ctl="ctl" />
    <template v-else>
    <PageHeader
      title="规划"
      description="选一个项目，点“让 DSH 做规划”。它会在 DSH 会话里读这个项目、直接问你；聊清楚后把要做的事写成任务卡。对话在 DSH 里，这里不用等。"
    />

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
        <span class="ph-proj-stat" :class="statClass(p)">{{ statText(p) }}</span>
      </Button>
    </div>

    <template v-if="selectedId">
      <Card class="ph-context" data-planning-project-facts>
        <div class="ph-context-top">
          <div class="ph-context-main">
            <b class="ph-context-name">{{ selectedName }}</b>
            <span v-if="infoNote" class="ph-context-note" :title="infoNote">{{ infoNote }}</span>
          </div>
          <Button size="tool" variant="ghost" data-planning-open-questions @click="emit('open-questions')">去问卷页</Button>
        </div>
        <div class="ph-context-meta">
          <span v-if="infoRepo" class="ph-chip" :title="infoRepo">仓库 {{ infoRepo }}</span>
          <span class="ph-chip">任务 {{ taskTotal }} · 未结 {{ taskOpen }}</span>
          <span v-if="infoStatus" class="ph-chip" :title="infoStatus">状态：{{ infoStatus }}</span>
          <span v-if="infoRoadmap" class="ph-chip" :title="infoRoadmap">路线图：{{ infoRoadmap }}</span>
        </div>
      </Card>

      <Card class="ph-chat" data-planning-chat>
        <div class="ph-chat-h">让 DSH 做规划</div>
        <p class="ph-chat-note">
          DSH 会在一个规划会话里读这个项目的现状，用大白话问你，一次只问一件；你只在 DSH 会话里回答。
          聊成的结论由它写成任务卡或待审批决定，回到方寸的看板 / 决策页。
        </p>
        <div class="ph-chat-row">
          <Input
            v-model="question"
            class="ph-chat-input"
            data-planning-question
            placeholder="想先问什么？例如：这个项目现在最该先做什么？（留空就直接开始）"
            @keydown.enter="startChat"
          />
          <Button size="tool" variant="primary" data-planning-chat-start @click="startChat">让 DSH 做规划</Button>
        </div>
        <div class="ph-chat-hint">点了会先过方寸的 DSH 派单总闸和费用确认；会开 DSH 会话并产生真实模型费用。</div>
      </Card>

      <RequirementsInterview
        :project="selectedId"
        :project-name="selectedName"
        @notify="onNotify"
        @plan-chat="onPlanChat"
      />

      <PlanningOrgans
        :project="selectedId"
        :project-name="selectedName"
        @notify="onNotify"
        @open-task="emit('open-task', $event)"
        @open-file="emit('open-file', $event)"
        @execute-decision="emit('execute-decision', $event)"
      />

      <Card class="ph-archive" data-planning-archive>
        <div class="ph-archive-main">
          <div class="ph-archive-h">旧规划归档（只读）</div>
          <p class="ph-archive-note">
            旧规划文档、旧备忘和旧阶段卡只读保留，不再参与新规划。
          </p>
        </div>
        <Button size="tool" variant="outline" data-planning-archive-open @click="emit('open-legacy-plan', selectedId)">
          打开旧规划归档
        </Button>
      </Card>
    </template>
    <div v-else class="ph-empty">还没有登记项目。</div>
    </template>
  </main>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import Button from '../components/ui/Button.vue'
import Card from '../components/ui/Card.vue'
import Input from '../components/ui/Input.vue'
import PageHeader from '../components/ui/PageHeader.vue'
import ShapeView from './ShapeView.vue'
import RequirementsInterview from '../components/planning/RequirementsInterview.vue'
import PlanningOrgans from '../components/planning/PlanningOrgans.vue'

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

const props = defineProps<{ projects: ProjectBrief[]; mode: 'shape' | 'project'; ctl: any }>()
const emit = defineEmits<{
  (e: 'plan-chat', p: { id: string; name?: string; question?: string }): void
  (e: 'open-questions'): void
  (e: 'open-legacy-plan', id: string): void
  (e: 'open-task', id: string): void
  (e: 'open-file', path: string): void
  (e: 'execute-decision', p: { id: string; name?: string; decisionId: string; decisionTitle: string }): void
  (e: 'notify', msg: string, kind?: 'success' | 'error' | 'info'): void
}>()

const selectedId = ref('')
const question = ref('')

const selectedProject = computed(() => props.projects.find((x) => x.id === selectedId.value) || null)
const selectedName = computed(() => selectedProject.value?.name || selectedId.value)
const infoRepo = computed(() => String(selectedProject.value?.repo || ''))
const infoNote = computed(() => String(selectedProject.value?.note || ''))
const infoStatus = computed(() => String(selectedProject.value?.statusNow || ''))
const infoRoadmap = computed(() => String(selectedProject.value?.roadmap || ''))

function num(v: unknown): number | null {
  return typeof v === 'number' && !Number.isNaN(v) ? v : null
}
const taskTotal = computed(() => num(selectedProject.value?.taskCount) ?? 0)
const taskOpen = computed(() => num(selectedProject.value?.activeTasks) ?? 0)

function statText(p: ProjectBrief): string {
  const open = num(p.activeTasks) ?? 0
  if (open > 0) return `${open} 未结`
  const total = num(p.taskCount) ?? 0
  return total > 0 ? '没有未结' : '还没有卡'
}

function statClass(p: ProjectBrief): string {
  const open = num(p.activeTasks) ?? 0
  if (open > 0) return 'is-open'
  return 'is-none'
}

function startChat(): void {
  if (!selectedId.value) return
  emit('plan-chat', {
    id: selectedId.value,
    name: selectedName.value,
    question: question.value.trim(),
  })
}

function onNotify(msg: string, kind?: 'success' | 'error' | 'info'): void {
  emit('notify', msg, kind)
}

function onPlanChat(p: { id: string; name?: string; question?: string }): void {
  if (!p?.id) return
  emit('plan-chat', p)
}

function pickDefault(): void {
  const ids = props.projects.map((p) => p.id).filter(Boolean)
  if (!ids.length) { selectedId.value = ''; return }
  if (selectedId.value && ids.includes(selectedId.value)) return
  const withOpen = ids.find((id) => {
    const p = props.projects.find((x) => x.id === id)
    return p ? (num(p.activeTasks) ?? 0) > 0 : false
  })
  const preferred = ids.includes('fangcun-base') ? 'fangcun-base' : ''
  selectedId.value = withOpen || preferred || ids[0]
}

pickDefault()
watch(() => props.projects.map((p) => p.id).join(','), pickDefault)
watch(selectedId, () => { question.value = '' })
</script>

<style scoped>
.ph-view { padding: 20px 24px 32px; overflow: auto; }
.ph-projects { display: flex; flex-wrap: wrap; gap: 8px; margin: 0 0 16px; }
.ph-proj { min-height: 32px; padding: 4px 10px; gap: 8px; border-radius: 8px; font-size: 14px; font-weight: 500; }
.ph-proj.on { border-color: var(--ui-primary); box-shadow: inset 0 -2px 0 var(--ui-primary); font-weight: 600; }
.ph-proj-name { max-width: 180px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.ph-proj-stat { flex: none; padding: 2px 6px; border-radius: 6px; font-size: 12px; font-weight: 600; line-height: 1.3; }
.ph-proj-stat.is-open { background: var(--ui-accent); color: var(--ui-muted-foreground); }
.ph-proj-stat.is-none { background: var(--ui-muted); color: var(--ui-muted-foreground); }
.ph-empty { padding: 28px 4px; font-size: 14px; color: var(--ui-muted-foreground); }
.ph-context { display: flex; flex-direction: column; gap: 8px; padding: 12px 16px; margin: 0 0 12px; }
.ph-context-top { display: flex; align-items: flex-start; justify-content: space-between; gap: 12px; }
.ph-context-main { display: flex; flex-direction: column; gap: 4px; min-width: 0; }
.ph-context-name { font-size: 14px; font-weight: 600; color: var(--ui-foreground); }
.ph-context-note { font-size: 14px; line-height: 1.6; color: var(--ui-muted-foreground); overflow-wrap: anywhere; }
.ph-context-meta { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
.ph-chip { display: inline-flex; align-items: center; max-width: 100%; padding: 2px 8px; border-radius: 6px; background: var(--ui-accent); color: var(--ui-muted-foreground); font-size: 12px; line-height: 1.6; overflow-wrap: anywhere; }
.ph-chat { display: flex; flex-direction: column; gap: 8px; padding: 12px 16px; margin: 0 0 12px; }
.ph-chat-h { font-size: 14px; font-weight: 600; color: var(--ui-foreground); }
.ph-chat-note { margin: 0; font-size: 14px; line-height: 1.6; color: var(--ui-muted-foreground); }
.ph-chat-row { display: flex; align-items: center; gap: 8px; }
.ph-chat-input { flex: 1 1 auto; min-width: 0; }
.ph-chat-row :deep(button) { flex: none; }
.ph-chat-hint { font-size: 12px; line-height: 1.6; color: var(--ui-muted-foreground); }
.ph-archive { display: flex; align-items: center; justify-content: space-between; gap: 16px; padding: 12px 16px; }
.ph-archive-main { display: flex; flex-direction: column; gap: 4px; min-width: 0; }
.ph-archive-h { font-size: 14px; font-weight: 600; color: var(--ui-foreground); }
.ph-archive-note { margin: 0; font-size: 14px; line-height: 1.6; color: var(--ui-muted-foreground); }
@media (max-width: 720px) {
  .ph-context-top { flex-wrap: wrap; }
  .ph-chat-row { flex-wrap: wrap; }
  .ph-archive { flex-wrap: wrap; }
}
</style>
