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
        <Button size="sm" variant="outline" @click="copyAgentBrief">复制给 agent</Button>
        <Button v-if="!headless" size="sm" variant="ghost" :disabled="loading" @click="load">刷新</Button>
      </div>
    </div>

    <p v-if="!project" class="plp-empty">先选一个项目。</p>
    <p v-else-if="loading" class="plp-empty">正在读规划状态…</p>
    <p v-else-if="error" class="plp-empty plp-err">{{ error }}</p>

    <template v-else-if="overview">
      <Card class="plp-plan" data-planning-plan>
        <div class="plp-plan-head">
          <div>
            <div class="plp-card-h">规划产物</div>
            <div v-if="overview.plan.exists" class="plp-line">
              <b>{{ overview.plan.generatedAt || '已生成' }}</b>
              <span class="plp-muted"> · {{ Math.max(1, Math.round(overview.plan.bytes / 1024)) }} KB · {{ overview.plan.sections.length }} 节</span>
            </div>
            <div v-else class="plp-line plp-muted">还没有规划产物 —— 点“让 DSH 生成规划”，它读现状包/决定/已排除后写一份计划文档。</div>
            <div class="plp-line plp-converge" title="未答 = 问卷卷数；未决 = 还没跑绿/仍是人工判定的决定">未答 {{ overview.questionnaires.pending }} 卷 · 未决 {{ undecided }} 条</div>
          </div>
          <span class="plp-plan-state" :class="overview.plan.approved ? 'is-approved' : (overview.plan.exists ? 'is-pending' : 'is-none')">
            {{ overview.plan.approved ? '已批准' : (overview.plan.exists ? '待批准' : '未生成') }}
          </span>
        </div>
        <div v-if="overview.plan.exists && overview.plan.excerpt" class="plp-plan-excerpt">{{ overview.plan.excerpt }}</div>
        <div class="plp-plan-actions">
          <Button size="sm" variant="primary" :disabled="!project || generatingPlan" @click="generatePlan">
            {{ generatingPlan ? '派单中…' : (overview.plan.exists ? '重新生成规划' : '让 DSH 生成规划') }}
          </Button>
          <Button v-if="overview.plan.exists" size="sm" variant="outline" @click="openFile(overview.plan.path)">看规划</Button>
          <Button v-if="overview.plan.exists && !overview.plan.approved" size="sm" variant="primary"
            :disabled="approving" @click="approvePlan">{{ approving ? '批准中…' : '批准规划' }}</Button>
          <span v-if="overview.plan.approved" class="plp-muted">已批准 · {{ overview.plan.approvedAt || '已记录' }}</span>
        </div>
        <div v-if="overview.soft.exists" class="plp-soft">
          <span class="plp-soft-badge" :class="overview.soft.reviewed ? 'is-ok' : 'is-wait'">
            {{ overview.soft.reviewed ? '模型题已复核' : '模型题待复核' }}
          </span>
          <span class="plp-muted">{{ overview.soft.count }} 道</span>
          <span v-if="overview.soft.reviewed && overview.soft.reviewedAt" class="plp-muted">· {{ overview.soft.reviewedAt }}</span>
          <Button v-if="!overview.soft.reviewed" size="sm" variant="outline" @click="openFile(overview.soft.path)">看模型题</Button>
          <Button v-if="!overview.soft.reviewed" size="sm" variant="primary" :disabled="approvingSoft" @click="approveSoft">
            {{ approvingSoft ? '复核中…' : '标记模型题已复核' }}
          </Button>
        </div>
        <div v-if="overview.soft.error" class="plp-soft-err">模型题读不了：{{ overview.soft.error }}</div>
        <div class="plp-note">批准后才允许执行；规划是文档，不是阶段卡，也不是任务卡。</div>
      </Card>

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
              <Button v-if="d.state === 'green'" size="tool" variant="ghost" class="plp-dec-go"
                @click="executeDecision(d)">执行</Button>
            </div>
          </div>
          <div v-else class="plp-note">答完问卷后，agent 会把答案逐题落成决定或已排除。</div>
        </Card>

        <Card class="plp-card" data-planning-excluded>
          <div class="plp-card-h">已排除</div>
          <div class="plp-line"><b>{{ overview.exclusions.total }}</b> 条 <span class="plp-muted">（全局表，不按项目分）</span></div>
          <input v-if="overview.exclusions.total" v-model="exclusionQuery" class="plp-search"
            placeholder="搜已排除的方向 / 理由" />
          <div class="plp-exc-list" v-if="filteredExclusions.length">
            <div v-for="(x, i) in filteredExclusions" :key="i" class="plp-exc">
              <span class="plp-exc-cat">{{ x.category }}</span>
              <span class="plp-exc-what">{{ x.what }}</span>
              <span v-if="x.why" class="plp-exc-why">{{ x.why }}</span>
            </div>
          </div>
          <div v-else-if="exclusionQuery" class="plp-note">没有命中“{{ exclusionQuery }}”的已排除记录。</div>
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
import { computed, onMounted, ref, watch } from 'vue'
import Button from '../components/ui/Button.vue'
import Card from '../components/ui/Card.vue'

interface Overview {
  ok: boolean
  error?: string
  project: string
  pack: { exists: boolean; path: string; relPath: string; generatedAt: string; bytes: number; excerpt: string }
  plan: {
    exists: boolean
    path: string
    relPath: string
    generatedAt: string
    approved: boolean
    approvedAt: string
    bytes: number
    excerpt: string
    sections: { key: string; title: string; chars: number }[]
  }
  soft: {
    exists: boolean
    path: string
    relPath: string
    reviewed: boolean
    reviewedAt: string
    count: number
    error: string
  }
  decisions: {
    total: number
    machine: number
    green: number
    red: number
    manual: number
    latestAt: string
    items: { id: string; title: string; project: string; judges: { kind: string; body: string }[]; source: string; whenChange: string; state: string }[]
  }
  exclusions: {
    total: number
    items: { date: string; category: string; what: string; why: string }[]
  }
  paths: { decisions: string; exclusions: string }
  questionnaires: { total: number; pending: number; answered: number; decks: { deck: string; title: string; total: number; answered: number; approved: boolean; voided: boolean; approvedAt: string }[] }
}

const props = defineProps<{ project?: string; projectName?: string; headless?: boolean }>()
const emit = defineEmits<{
  (e: 'dispatch-plan', p: { id: string; name?: string }): void
  (e: 'dispatch-artifact', p: { id: string; name?: string }): void
  (e: 'dispatch-decision', p: { id: string; name?: string; decisionId: string; decisionTitle: string }): void
  (e: 'open-questions'): void
  (e: 'notify', msg: string, kind?: 'success' | 'error' | 'info'): void
}>()

const overview = ref<Overview | null>(null)
const loading = ref(false)
const dispatching = ref(false)
const generatingPlan = ref(false)
const approving = ref(false)
const approvingSoft = ref(false)
const error = ref('')
const exclusionQuery = ref('')

const undecided = computed(() => {
  const items = overview.value?.decisions?.items || []
  return items.filter((d) => d.state !== 'green').length
})

const filteredExclusions = computed(() => {
  const rows = overview.value?.exclusions?.items || []
  const q = exclusionQuery.value.trim()
  if (!q) return rows.slice(0, 4)
  return rows.filter((r) => (r.date + r.category + r.what + r.why).indexOf(q) >= 0).slice(0, 6)
})

function executeDecision(d: any): void {
  const pid = String(props.project || '').trim()
  if (!pid) return
  emit('dispatch-decision', {
    id: pid,
    name: props.projectName,
    decisionId: String(d?.id || ''),
    decisionTitle: String(d?.title || ''),
  })
}

function agentBrief(): string {
  const o = overview.value
  if (!o) return ''
  const lines: string[] = [
    `# ${props.projectName || o.project} · 规划上下文（方寸导出）`,
    '',
    '## 现状包',
    o.pack.exists ? `${o.pack.generatedAt || '已生成'} · ${o.pack.bytes}B\n${o.pack.excerpt}` : '未生成',
    '',
    '## 问卷',
    `待答 ${o.questionnaires.pending} 卷 · 已答/已批准 ${o.questionnaires.answered} 卷`,
    ...o.questionnaires.decks.map((d) => `- ${d.deck}：${d.answered}/${d.total}${d.approved ? '（已批准）' : ''}`),
    '',
    '## 决定',
    ...o.decisions.items.map((d) => `- ${d.id} · ${d.title} · ${d.state}`),
    '',
    '## 已排除',
    ...o.exclusions.items.map((x) => `- ${x.date} · [${x.category}] ${x.what}${x.why ? ' —— ' + x.why : ''}`),
    '',
    '## 规划产物',
    o.plan.exists ? `${o.plan.relPath} · ${o.plan.approved ? '已批准' : '待批准'}` : '未生成',
  ]
  return lines.join('\n')
}

async function copyAgentBrief(): Promise<void> {
  try {
    const r: any = await (window as any).tegula?.clipboardWriteText?.(agentBrief())
    if (r && r.ok === false) throw new Error(String(r.error || '复制失败'))
    emit('notify', '已复制给 agent 的规划上下文', 'success')
  } catch (e: any) {
    emit('notify', '复制失败：' + (e?.message || e), 'error')
  }
}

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
  if (overview.value?.soft?.exists && !overview.value.soft.reviewed) {
    emit('notify', '模型题还没复核：先在下面点“标记模型题已复核”', 'error')
    return
  }
  dispatching.value = true
  // 派单/打开会话由 App 层做；这里只把“为哪个项目规划”交出去。
  emit('dispatch-plan', { id: pid, name: props.projectName })
  window.setTimeout(() => { dispatching.value = false }, 1200)
}

function generatePlan(): void {
  const pid = String(props.project || '').trim()
  if (!pid || generatingPlan.value) return
  generatingPlan.value = true
  emit('dispatch-artifact', { id: pid, name: props.projectName })
  window.setTimeout(() => { generatingPlan.value = false }, 1200)
}

async function approvePlan(): Promise<void> {
  const pid = String(props.project || '').trim()
  if (!pid || approving.value) return
  approving.value = true
  try {
    const r: any = await (window as any).tegula?.planningApprove?.(pid)
    if (!r || r.ok === false) {
      emit('notify', String(r?.error || '批准失败'), 'error')
    } else {
      emit('notify', '规划已批准', 'success')
      await load()
    }
  } catch (e: any) {
    emit('notify', '批准失败：' + (e?.message || e), 'error')
  } finally {
    approving.value = false
  }
}

async function approveSoft(): Promise<void> {
  const pid = String(props.project || '').trim()
  if (!pid || approvingSoft.value) return
  approvingSoft.value = true
  try {
    const r: any = await (window as any).tegula?.planningApproveSoft?.(pid)
    if (!r || r.ok === false) {
      emit('notify', String(r?.error || '复核失败'), 'error')
    } else {
      emit('notify', '模型题已复核；可以出题了', 'success')
      await load()
    }
  } catch (e: any) {
    emit('notify', '复核失败：' + (e?.message || e), 'error')
  } finally {
    approvingSoft.value = false
  }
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
.plp-plan { margin-bottom: 12px; padding: 14px 16px; }
.plp-plan-head { display: flex; align-items: flex-start; justify-content: space-between; gap: 12px; }
.plp-plan-state { flex: none; padding: 2px 8px; border-radius: 6px; font-size: 11.5px; font-weight: 600; }
.plp-plan-state.is-approved { background: var(--ui-success); color: var(--ui-success-foreground); }
.plp-plan-state.is-pending { background: var(--ui-warning); color: var(--ui-warning-foreground); }
.plp-plan-state.is-none { background: var(--ui-accent); color: var(--ui-muted-foreground); }
.plp-plan-excerpt { margin-top: 8px; font-size: 12.5px; line-height: 1.65; color: var(--ui-muted-foreground); }
.plp-plan-actions { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; margin-top: 10px; }
.plp-soft {
  display: flex; align-items: center; gap: 8px; flex-wrap: wrap;
  margin-top: 8px; padding-top: 8px; border-top: 1px dashed var(--ui-border);
}
.plp-soft-badge { padding: 1px 7px; border-radius: 6px; font-size: 11.5px; font-weight: 600; }
.plp-soft-badge.is-ok { background: var(--ui-success); color: var(--ui-success-foreground); }
.plp-soft-badge.is-wait { background: var(--ui-warning); color: var(--ui-warning-foreground); }
.plp-soft-err { margin-top: 4px; font-size: 12px; color: var(--ui-destructive); }
.plp-converge { color: var(--ui-muted-foreground); font-size: 12px !important; }
.plp-search {
  width: 100%; margin-top: 6px; padding: 5px 8px; border: 1px solid var(--ui-border);
  border-radius: 7px; background: var(--ui-card); color: var(--ui-foreground); font: inherit; font-size: 12.5px;
}
.plp-exc-list { margin-top: 6px; display: flex; flex-direction: column; gap: 5px; max-height: 240px; overflow: auto; }
.plp-exc { display: flex; flex-direction: column; gap: 1px; padding: 5px 7px; border-radius: 6px; background: var(--ui-accent); }
.plp-exc-cat { font-size: 10.5px; color: var(--ui-muted-foreground); }
.plp-exc-what { font-size: 12px; color: var(--ui-foreground); }
.plp-exc-why { font-size: 11.5px; line-height: 1.5; color: var(--ui-muted-foreground); }
.plp-dec-go { flex: none; margin-left: auto; }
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
