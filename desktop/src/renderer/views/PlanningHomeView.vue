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
    <ShapeView v-if="mode === 'shape'" :ctl="ctl" :focus-shape="shapeFocus" />
    <!-- 2026-12-29：项目约法（筹划 q12 B / q13 A）—— 硬规范 + 立项契约 + 项目方针合并 + 规划更新建议。 -->
    <template v-else-if="mode === 'law'">
      <PageHeader
        title="项目约法"
        description="三份文件并排看：项目硬规范（立项契约里的技术规范节）、立项契约、项目方针；规划提的更新建议列在下面，点“采纳”才记进方寸约法台账（方寸不替你改这三份文件）。"
      />
      <div v-if="projects.length" class="ph-projects" data-planning-projects>
        <Button
          v-for="p in projects"
          :key="'law-' + p.id"
          variant="outline"
          class="ph-proj"
          :class="{ on: p.id === selectedId }"
          :data-planning-project="p.id"
          :title="p.name"
          @click="selectedId = p.id"
        >
          <span class="ph-proj-name">{{ p.name }}</span>
        </Button>
      </div>
      <template v-if="selectedId">
        <ProjectLawView :project="selectedId" :project-name="selectedName" @notify="onNotify" />
      </template>
      <div v-else class="ph-empty">还没有登记项目。</div>
    </template>
    <template v-else>
    <PageHeader
      title="规划"
      description="选一个项目，写一句问题，点“开规划”：DSH 会先用选项问清你的需求（这次最想先解决哪一块），再读运行 / 预览配方与项目标准，跑项目、截当前真画面、读相关代码，带证据出答卷；答卷可签收、打回、转任务卡。旧“让 DSH 做规划”聊天入口仍保留。"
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

      <Card class="ph-chat" :class="{ 'is-drag': dragOver }" data-planning-chat
        @paste="onPaste" @dragenter.prevent="onDragEnter" @dragleave.prevent="onDragLeave"
        @dragover.prevent @drop.prevent="onDrop">
        <div class="ph-chat-h">问这个项目一个问题</div>
        <p class="ph-chat-note">
          写一句想让这个项目回答的问题（例如“城市地图观感怎么改”），点“开规划”：DSH 会先用选项问你需求澄清（一次一件，2–4 个具体样子），再读运行 / 预览配方和项目标准，
          跑项目、截当前真画面、读相关代码，带证据说哪里怪；再摆 2–4 个“改成什么样算好”的样子让你选，
          最后把完整答卷写回下面。答卷可签收、打回、转任务卡（转卡不自动派活）。
        </p>
        <div class="ph-chat-row">
          <Input
            v-model="question"
            class="ph-chat-input"
            data-planning-question
            placeholder="想先问什么？例如：城市地图观感怎么改？（会跑项目、截真画面、带证据出答卷）"
            @keydown.enter="startPlanAnswer"
          />
          <Button size="tool" variant="primary" data-plan-ask :disabled="!question.trim()" @click="startPlanAnswer">开规划</Button>
        </div>
        <div class="ph-chat-row ph-chat-row-old">
          <Button size="tool" variant="outline" data-planning-chat-start @click="startChat">让 DSH 做规划</Button>
          <span class="ph-chat-hint">旧入口：和 DSH 聊项目规划（不出答卷；框里的问题会作为引导语带过去）。</span>
        </div>

        <!-- 规划附件（2026-12-23 补回新规划页 · 从旧弹窗迁回）：选择 / 拖入 / 粘贴三条入口。
             复制进 task-data/plans/_attachments/<planId>/，派单正文带绝对路径。 -->
        <div class="ph-attach" :class="{ on: dragOver }" data-planning-attach>
          <div class="ph-attach-h">
            <span class="ph-attach-title">附件（可选）</span>
            <Button size="tool" variant="ghost" data-planning-attach-pick @click="pickAttach">选择文件</Button>
            <span class="ph-chat-hint">拖文件到这张卡片 / 在里面 Ctrl+V 粘贴截图；会复制进方寸数据目录，规划对话里给 DSH 绝对路径。</span>
          </div>
          <p v-if="attachError" class="ph-attach-err" data-planning-attach-error>{{ attachError }}</p>
          <div v-for="a in attachments" :key="a.rel" class="ph-attach-row" :data-planning-attach-row="a.rel">
            <span class="ph-attach-name" :class="{ bad: a.missing }" :title="a.abs">{{ a.name || a.rel }}</span>
            <span class="ph-chat-hint">{{ a.missing ? '缺失' : sizeText(a.size) }}</span>
            <Button size="tool" variant="ghost" @click="removeAttach(a.rel)">移除</Button>
          </div>
        </div>

        <div class="ph-chat-hint">点了会先过方寸的 DSH 派单总闸和费用确认；会开 DSH 会话并产生真实模型费用。</div>
      </Card>

      <ProjectPlanAnswers
        :project="selectedId"
        :project-name="selectedName"
        @notify="onNotify"
        @open-task="emit('open-task', $event)"
        @open-file="emit('open-file', $event)"
        @reask="onPlanAnswerReask"
      />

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
import ProjectPlanAnswers from '../components/planning/ProjectPlanAnswers.vue'
import ProjectLawView from '../components/planning/ProjectLawView.vue'
import type { PlanAttachmentRef } from '../../shared/planDispatch'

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

const props = defineProps<{
  projects: ProjectBrief[]
  mode: 'shape' | 'project' | 'law'
  ctl: any
  shapeFocus?: { id: string; n: number } | null
  /** 2026-12-29：从项目页/卡上的“等规划”阻塞点“开规划”带过来的上下文（只预填，不自动派单） */
  planFocus?: { id: string; n: number; question?: string; flagId?: string } | null
  /** 2026-12-29：从项目页“项目约法 →”跳来时选中的项目 */
  lawFocus?: { id: string; n: number } | null
}>()
const emit = defineEmits<{
  (e: 'plan-chat', p: { id: string; name?: string; question?: string; attachments?: PlanAttachmentRef[] }): void
  (e: 'plan-answer-ask', p: { id: string; name?: string; question: string; recordId?: string; flagId?: string }): void
  (e: 'open-questions'): void
  (e: 'open-legacy-plan', id: string): void
  (e: 'open-task', id: string): void
  (e: 'open-file', path: string): void
  (e: 'execute-decision', p: { id: string; name?: string; decisionId: string; decisionTitle: string }): void
  (e: 'notify', msg: string, kind?: 'success' | 'error' | 'info'): void
}>()

const selectedId = ref('')
const question = ref('')
/** 从“等规划”阻塞进来时带着的旗 id；开规划时交给答卷记录，签收后自动解这条旗 */
const pendingFlagId = ref('')
let applyingPlanFocus = false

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

// ── 规划附件（2026-12-23 补回新规划页 · 迁自旧 PlanDispatchDialog）────────────
// 落盘与路径安全全在主进程 services/planAttachments；这里只做三条入口（选择 / 拖入 / 粘贴）与展示。
const planId = ref('')
const attachments = ref<PlanAttachmentRef[]>([])
const attachError = ref('')
const dragOver = ref(false)
let dragDepth = 0
const tg = () => (window as any).tegula

function newPlanId(): string {
  return `plan-${String(selectedId.value || 'p').replace(/[^\w.-]/g, '_')}-${Date.now().toString(36)}`
}
function resetAttach(): void {
  attachments.value = []
  attachError.value = ''
  dragOver.value = false
  dragDepth = 0
  planId.value = newPlanId()
}
function sizeText(n?: number): string {
  const v = Number(n) || 0
  if (v < 1024) return `${v} B`
  if (v < 1024 * 1024) return `${(v / 1024).toFixed(1)} KB`
  return `${(v / 1024 / 1024).toFixed(1)} MB`
}
function mergeItems(items: any[]): void {
  const byRel = new Map(attachments.value.map((x) => [x.rel, x]))
  for (const it of Array.isArray(items) ? items : []) {
    if (!it?.rel) continue
    byRel.set(String(it.rel), {
      rel: String(it.rel),
      abs: String(it.abs || ''),
      name: String(it.name || ''),
      size: Number(it.size) || 0,
      missing: !!it.missing,
    })
  }
  attachments.value = [...byRel.values()]
}
async function pickAttach(): Promise<void> {
  if (!selectedId.value) return
  if (!planId.value) planId.value = newPlanId()
  attachError.value = ''
  try {
    const r: any = await tg()?.planAttachmentPick?.(planId.value)
    if (r?.error === 'canceled') return
    if (!r?.ok && !(r?.items || []).length) { attachError.value = `选择失败：${r?.error || '未知原因'}`; return }
    mergeItems(r?.items || [])
    if (Array.isArray(r?.errors) && r.errors.length) attachError.value = r.errors.join('；')
  } catch (e: any) {
    attachError.value = `选择失败：${e?.message || e}`
  }
}
function readDataUrl(f: File): Promise<{ name: string; dataUrl: string } | null> {
  return new Promise((resolve) => {
    const reader = new FileReader()
    reader.onload = () => resolve({ name: f.name || `粘贴-${Date.now()}`, dataUrl: String(reader.result || '') })
    reader.onerror = () => resolve(null)
    reader.readAsDataURL(f)
  })
}
async function acceptFiles(files: File[], word: string): Promise<void> {
  if (!files.length || !selectedId.value) return
  if (!planId.value) planId.value = newPlanId()
  attachError.value = ''
  const items = (await Promise.all(files.map(readDataUrl))).filter(Boolean) as Array<{ name: string; dataUrl: string }>
  if (!items.length) { attachError.value = `${word}的文件读不出来（可能太大）`; return }
  try {
    const r: any = await tg()?.planAttachmentPaste?.(planId.value, items)
    mergeItems(r?.items || [])
    if (Array.isArray(r?.errors) && r.errors.length) attachError.value = r.errors.join('；')
  } catch (e: any) {
    attachError.value = `${word}失败：${e?.message || e}`
  }
}
function onDragEnter(): void {
  dragDepth++
  dragOver.value = true
}
function onDragLeave(): void {
  dragDepth = Math.max(0, dragDepth - 1)
  if (!dragDepth) dragOver.value = false
}
function onDrop(ev: DragEvent): void {
  dragDepth = 0
  dragOver.value = false
  const files = Array.from(ev.dataTransfer?.files || [])
  if (files.length) void acceptFiles(files, '拖入')
}
function onPaste(ev: ClipboardEvent): void {
  const files = Array.from(ev.clipboardData?.files || [])
  if (!files.length) return // 粘文字照常走默认行为
  ev.preventDefault()
  void acceptFiles(files, '粘贴')
}
async function removeAttach(rel: string): Promise<void> {
  attachError.value = ''
  try {
    const r: any = await tg()?.planAttachmentRemove?.(planId.value, rel)
    if (!r?.ok) { attachError.value = `移除失败：${r?.error || '未知原因'}`; return }
    attachments.value = attachments.value.filter((x) => x.rel !== rel)
  } catch (e: any) {
    attachError.value = `移除失败：${e?.message || e}`
  }
}

function startChat(): void {
  if (!selectedId.value) return
  emit('plan-chat', {
    id: selectedId.value,
    name: selectedName.value,
    question: question.value.trim(),
    // 只传裸对象：Vue 响应式代理过 contextBridge 会抛 clone 错误（本仓已栽过）
    attachments: attachments.value.map((x) => ({
      rel: String(x.rel), abs: String(x.abs), name: String(x.name || ''),
      size: Number(x.size) || 0, missing: !!x.missing,
    })),
  })
}

/** 2026-12-28：开规划答卷（主入口）—— 交给 App 走派单总闸与费用确认（这里只 emit，不直发）。 */
function startPlanAnswer(): void {
  if (!selectedId.value) return
  const q = question.value.trim()
  if (!q) return
  const flagId = pendingFlagId.value
  emit('plan-answer-ask', {
    id: selectedId.value,
    name: selectedName.value,
    question: q,
    ...(flagId ? { flagId } : {}),
  })
  pendingFlagId.value = ''
}

function onPlanAnswerReask(p: { question: string; recordId?: string }): void {
  if (!selectedId.value || !p || !String(p.question || '').trim()) return
  emit('plan-answer-ask', {
    id: selectedId.value,
    name: selectedName.value,
    question: String(p.question || '').trim(),
    ...(p.recordId ? { recordId: String(p.recordId) } : {}),
  })
}

function onNotify(msg: string, kind?: 'success' | 'error' | 'info'): void {
  emit('notify', msg, kind)
}

function onPlanChat(p: { id: string; name?: string; question?: string; attachments?: PlanAttachmentRef[] }): void {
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
watch(selectedId, () => {
  if (applyingPlanFocus) { applyingPlanFocus = false; resetAttach(); return }
  question.value = ''
  pendingFlagId.value = ''
  resetAttach()
}, { immediate: true })
// 2026-12-29：阻塞点“开规划”带上下文来 —— 选项目 + 预填那句“缺什么规划”，不自动派单
watch(() => props.planFocus, (f) => {
  if (!f || !String(f.id || '').trim()) return
  const pid = String(f.id).trim()
  if (props.projects.some((p) => p.id === pid) && selectedId.value !== pid) {
    applyingPlanFocus = true
    selectedId.value = pid
  }
  question.value = String(f.question || '')
  pendingFlagId.value = String(f.flagId || '')
}, { immediate: true })
// 2026-12-29：项目页“项目约法 →”跳过来 —— 选中那个项目
watch(() => props.lawFocus, (f) => {
  const pid = String(f?.id || '').trim()
  if (!pid) return
  if (props.projects.some((p) => p.id === pid)) selectedId.value = pid
}, { immediate: true })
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
.ph-chat-row-old { align-items: center; gap: 8px; }
.ph-chat-hint { font-size: 12px; line-height: 1.6; color: var(--ui-muted-foreground); }
.ph-chat.is-drag { outline: 1px dashed var(--ui-primary); outline-offset: 1px; }
.ph-attach { display: flex; flex-direction: column; gap: 4px; padding: 8px 10px; border: 1px dashed var(--ui-border); border-radius: 6px; }
.ph-attach.on { border-color: var(--ui-primary); background: var(--ui-accent); }
.ph-attach-h { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.ph-attach-title { font-size: 12px; font-weight: 600; color: var(--ui-foreground); }
.ph-attach-err { margin: 0; font-size: 12px; line-height: 1.6; color: var(--ui-destructive); }
.ph-attach-row { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; font-size: 12px; }
.ph-attach-name { color: var(--ui-foreground); overflow-wrap: anywhere; }
.ph-attach-name.bad { color: var(--ui-destructive); }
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
