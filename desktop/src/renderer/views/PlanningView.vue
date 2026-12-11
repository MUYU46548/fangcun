<!--
  项目页 · 规划（2026-12-11）

  这一页只回答：这个项目的规划走到哪了、下一步点哪。
  数据是 2026-12-10 定的新流程：现状包 → 出题 → 用户答 → 决定 / 已排除 → 跑判据。
  **不产阶段卡、不新建任务卡**（卷 1210-规划重做-50题 A1/H2/H3）。
  出题/落决定是 agent 的活；这里只发派单 + 只读展示。
-->
<template>
  <div class="pv-planning" data-planning-view>
    <div class="plp-head">
      <div class="plp-title" v-if="!headless">
        <h3>规划</h3>
        <p class="plp-sub">现状包 → 出题 → 你答 → 决定 / 已排除 → 跑判据</p>
      </div>
      <div class="plp-actions">
        <Button size="sm" variant="primary" :disabled="!project || dispatching" @click="askDsh">
          {{ dispatching ? '派单中…' : '让 DSH 出题' }}
        </Button>
        <Button size="sm" variant="outline" :disabled="!overview?.pack?.exists" @click="openPack">看现状包</Button>
        <Button size="sm" variant="outline" @click="$emit('open-questions')">去问卷页</Button>
        <Button v-if="!headless" size="sm" variant="ghost" :disabled="loading" @click="load">刷新</Button>
      </div>
    </div>

    <p v-if="!project" class="plp-empty">先选一个项目。</p>
    <p v-else-if="loading" class="plp-empty">正在读规划状态…</p>
    <p v-else-if="error" class="plp-empty plp-err">{{ error }}</p>

    <template v-else-if="overview">
      <div class="plp-grid">
        <Card class="plp-card" data-planning-pack>
          <div class="plp-card-h">现状包</div>
          <div v-if="overview.pack.exists" class="plp-line">
            <b>{{ overview.pack.generatedAt || '已生成' }}</b>
            <span class="plp-muted"> · {{ Math.max(1, Math.round(overview.pack.bytes / 1024)) }} KB</span>
          </div>
          <div v-else class="plp-line plp-muted">还没有现状包 —— 点「让 DSH 出题」，它先读仓库生成现状包，再出卷。</div>
          <div class="plp-note">材料是真实产物（git / 关键文件 / 验证），不是任务卡。</div>
        </Card>

        <Card class="plp-card" data-planning-decks>
          <div class="plp-card-h">问卷</div>
          <div class="plp-line">
            <b>{{ overview.questionnaires.pending }}</b> 卷待答
            <span class="plp-muted"> · {{ overview.questionnaires.answered }} 卷已答/已批准</span>
          </div>
          <div v-if="overview.questionnaires.decks.length" class="plp-chips">
            <span v-for="d in overview.questionnaires.decks.slice(0, 4)" :key="d.deck" class="plp-chip"
              :title="d.title">{{ d.deck }} · {{ d.answered }}/{{ d.total }}</span>
          </div>
          <div v-else class="plp-note">这个项目还没有规划问卷。</div>
        </Card>

        <Card class="plp-card" data-planning-decisions>
          <div class="plp-card-h">决定</div>
          <div class="plp-line">
            <b>{{ overview.decisions.total }}</b> 条
            <span class="plp-muted"> · 机检 {{ overview.decisions.machine }} 条（绿 {{ overview.decisions.green }} / 红 {{ overview.decisions.red }}）</span>
          </div>
          <div v-if="overview.decisions.items.length" class="plp-list">
            <div v-for="d in overview.decisions.items.slice(0, 5)" :key="d.id" class="plp-dec">
              <span class="plp-state" :class="'is-' + d.state">{{ stateText(d.state) }}</span>
              <span class="plp-dec-id">{{ d.id }}</span>
              <span class="plp-dec-title" :title="d.title">{{ d.title }}</span>
            </div>
          </div>
          <div v-else class="plp-note">答完问卷后，agent 会把答案逐题落成决定或已排除。</div>
        </Card>

        <Card class="plp-card" data-planning-excluded>
          <div class="plp-card-h">已排除</div>
          <div class="plp-line"><b>{{ overview.exclusions.total }}</b> 条 <span class="plp-muted">（全局表，不按项目分）</span></div>
          <div class="plp-note">出题前先查这里；重复提案会被拦下并引用原记录。</div>
        </Card>
      </div>

      <div class="plp-foot">
        <Button size="sm" variant="ghost" @click="openFile(overview.paths.decisions)">打开决定.md</Button>
        <Button size="sm" variant="ghost" @click="openFile(overview.paths.exclusions)">打开已排除.md</Button>
        <span class="plp-muted">按钮只派活给 DSH；方寸不自己调模型，也不产阶段卡。</span>
      </div>
    </template>
  </div>
</template>

<script setup lang="ts">
import { onMounted, ref, watch } from 'vue'
import Button from '../components/ui/Button.vue'
import Card from '../components/ui/Card.vue'

interface Overview {
  ok: boolean
  error?: string
  project: string
  pack: { exists: boolean; path: string; relPath: string; generatedAt: string; bytes: number; excerpt: string }
  decisions: {
    total: number
    machine: number
    green: number
    red: number
    manual: number
    latestAt: string
    items: { id: string; title: string; project: string; judges: { kind: string; body: string }[]; source: string; whenChange: string; state: string }[]
  }
  exclusions: { total: number }
  paths: { decisions: string; exclusions: string }
  questionnaires: { total: number; pending: number; answered: number; decks: { deck: string; title: string; total: number; answered: number; approved: boolean; voided: boolean; approvedAt: string }[] }
}

const props = defineProps<{ project?: string; projectName?: string; headless?: boolean }>()
const emit = defineEmits<{
  (e: 'dispatch-plan', p: { id: string; name?: string }): void
  (e: 'open-questions'): void
  (e: 'notify', msg: string, kind?: 'success' | 'error' | 'info'): void
}>()

const overview = ref<Overview | null>(null)
const loading = ref(false)
const dispatching = ref(false)
const error = ref('')

function stateText(s: string): string {
  return s === 'green' ? '绿' : s === 'red' ? '红' : s === 'unknown' ? '未跑' : '人工'
}

async function load(): Promise<void> {
  const pid = String(props.project || '').trim()
  if (!pid) { overview.value = null; error.value = ''; return }
  loading.value = true
  error.value = ''
  try {
    const r: any = await (window as any).tegula?.planningOverview?.(pid)
    if (!r || r.ok === false) {
      overview.value = null
      error.value = String(r?.error || '读不到规划状态')
    } else {
      overview.value = r as Overview
    }
  } catch (e: any) {
    overview.value = null
    error.value = '读不到规划状态：' + (e?.message || e)
  } finally {
    loading.value = false
  }
}

function askDsh(): void {
  const pid = String(props.project || '').trim()
  if (!pid || dispatching.value) return
  dispatching.value = true
  // 派单/打开会话由 App 层做；这里只把“为哪个项目规划”交出去。
  emit('dispatch-plan', { id: pid, name: props.projectName })
  window.setTimeout(() => { dispatching.value = false }, 1200)
}

async function openPack(): Promise<void> {
  const p = overview.value?.pack?.path
  if (!p) { emit('notify', '还没有现状包 —— 先让 DSH 出题', 'error'); return }
  await openFile(p)
}

async function openFile(p: string): Promise<void> {
  if (!p) return
  try {
    const r: any = await (window as any).tegula?.openFile?.(p)
    if (r && r.ok === false) emit('notify', String(r.error || '打不开这个文件'), 'error')
  } catch (e: any) {
    emit('notify', '打不开这个文件：' + (e?.message || e), 'error')
  }
}

onMounted(load)
watch(() => props.project, load)
</script>

<style scoped>
.pv-planning { padding: 4px 2px 26px; }
.plp-head { display: flex; align-items: flex-start; justify-content: space-between; gap: 12px; margin: 0 0 14px; flex-wrap: wrap; }
.plp-title h3 { margin: 0; font-size: 16px; color: var(--ui-foreground); }
.plp-sub { margin: 4px 0 0; font-size: 13px; color: var(--ui-muted-foreground); }
.plp-actions { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.plp-empty { padding: 24px 4px; font-size: 13px; color: var(--ui-muted-foreground); }
.plp-err { color: var(--ui-destructive); }
.plp-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px; }
.plp-card { padding: 14px 16px; }
.plp-card-h { margin-bottom: 8px; font-size: 13px; font-weight: 700; color: var(--ui-foreground); }
.plp-line { font-size: 13px; line-height: 1.7; color: var(--ui-foreground); }
.plp-line b { font-size: 15px; }
.plp-muted { color: var(--ui-muted-foreground); }
.plp-note { margin-top: 6px; font-size: 12px; line-height: 1.6; color: var(--ui-muted-foreground); }
.plp-chips { display: flex; flex-wrap: wrap; gap: 4px; margin-top: 6px; }
.plp-chip { padding: 1px 6px; border-radius: 6px; background: var(--ui-accent); color: var(--ui-muted-foreground); font-size: 11.5px; }
.plp-list { margin-top: 6px; display: flex; flex-direction: column; gap: 3px; }
.plp-dec { display: flex; align-items: center; gap: 6px; min-width: 0; font-size: 12.5px; color: var(--ui-foreground); }
.plp-dec-id { flex: none; font-family: var(--ui-font-mono, monospace); font-size: 10.5px; color: var(--ui-muted-foreground); }
.plp-dec-title { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.plp-state { flex: none; padding: 0 5px; border-radius: 5px; font-size: 10.5px; font-weight: 600; }
.plp-state.is-green { background: var(--ui-success); color: var(--ui-success-foreground); }
.plp-state.is-red { background: var(--ui-destructive); color: var(--ui-destructive-foreground); }
.plp-state.is-manual, .plp-state.is-unknown { background: var(--ui-accent); color: var(--ui-muted-foreground); }
.plp-foot { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; margin-top: 14px; }
@media (max-width: 900px) { .plp-grid { grid-template-columns: 1fr; } }
</style>
