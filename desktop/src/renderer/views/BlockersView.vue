<!--
  阻塞页 · v8（2026-12-05 · 规划备忘 `规划定向-阻塞功能重做…a7a73999`，备忘状态=已采纳）

  三层（照抄现成，不发明）：
    ① 停摆：>7 天没动，最多 5 行 + 「还有 N 条」；不自动关、不自动改状态；
    ② 挂旗：Jira Flag 的照抄 —— 旗是"等谁 / 为什么"的关系，不是卡的状态；解了留痕；
    ③ 项目本周：Linear 项目更新的一行版；没写就「本周未更新」，不写 0。

  ⚠ 旧版的「先解这张 / 传递效应排队」按规划第六节**不再上界面**（那是"排收益"，
     不是"没动"）；完整阻塞链降级成折叠证据，仍可核对"谁挡谁"。
-->
<template>
  <main id="board" class="blockers-view">
    <div class="blockers-header">
      <h3>阻塞 · 停摆 / 挂旗 / 本周</h3>
      <span class="blockers-count">停摆 {{ overview.stale.total }} 条 · 挂着 {{ overview.flags.length }} 面旗</span>
    </div>
    <div v-if="loadError" class="bl-error">读不到：{{ loadError }}（不是「没有」，别当成 0）</div>

    <!-- ① 停摆：自动扫，最多 5 行 -->
    <section class="bl-layer" data-bl-layer="stale">
      <div class="bl-layer-head">停摆 <em>&gt; 7 天没动 · 每天只提示一次 · 最多列 5 条</em></div>
      <div v-if="!overview.stale.visible.length" class="bl-empty">没有停摆的卡</div>
      <div class="bl-row" v-for="r in overview.stale.visible" :key="r.id" :data-bl-stale="r.id">
        <span class="bl-days">{{ r.days }} 天</span>
        <span class="bl-title">{{ r.title }}</span>
        <span class="bl-id">{{ r.id }}</span>
        <span v-if="r.ask" class="bl-ask" title="超过 21 天：续 / 砍 / 挂旗，选一个">该问：续 / 砍 / 挂旗</span>
        <Button variant="ghost" size="tool" :disabled="busy" @click="addFlag(r.id)">🚩 挂旗</Button>
        <Button variant="ghost" size="tool" @click="emit('open-task', r.id)">打开卡</Button>
      </div>
      <div v-if="overview.stale.rest" class="bl-rest">还有 {{ overview.stale.rest }} 条 —— 先处理上面这几条，别一次摊一屏</div>
    </section>

    <!-- ② 挂旗：人工，黄色 -->
    <section class="bl-layer" data-bl-layer="flags">
      <div class="bl-layer-head">挂旗 <em>等谁 / 为什么 · 解了留痕</em></div>
      <div v-if="!overview.flags.length" class="bl-empty">没有挂着的旗</div>
      <div class="bl-row bl-flag-row" v-for="f in overview.flags" :key="f.id" :data-bl-flag="f.id">
        <span class="bl-flag">🚩</span>
        <span class="bl-title">{{ titleOf(f.subject) }}</span>
        <span v-if="titleOf(f.subject) !== f.subject" class="bl-id">{{ f.subject }}</span>
        <span v-if="f.kind !== 'waiting' || !f.target" class="bl-kind">{{ f.kind === 'waiting' ? '在等' : '搁置' }}</span>
        <span v-if="f.target" class="bl-target">等 {{ titleOf(f.target) }}</span>
        <span v-if="f.note" class="bl-note">{{ f.note }}</span>
        <span class="bl-days">{{ sinceDays(f.since) }} 天</span>
        <Button variant="ghost" size="tool" :disabled="busy" @click="closeFlag(f.id)">解旗</Button>
      </div>
    </section>

    <!-- ③ 项目本周：人写一行 -->
    <section class="bl-layer" data-bl-layer="weekly">
      <div class="bl-layer-head">项目本周 <em>一行一句话 · 没写就是「本周未更新」</em></div>
      <div v-if="!projects.length" class="bl-empty">读不到项目列表</div>
      <div class="bl-week-row" v-for="p in projects" :key="p.id" :data-bl-weekly="p.id">
        <span class="bl-title">{{ p.name || p.id }}</span>
        <input class="bl-input" v-model="weeklyDraft[p.id]" :placeholder="weeklyOf(p.id)"
          @keyup.enter="saveWeekly(p.id)" />
        <Button variant="ghost" size="tool" :disabled="busy" @click="saveWeekly(p.id)">保存</Button>
      </div>
    </section>

    <!-- 证据：完整阻塞链（默认折叠） -->
    <details class="blocker-evidence" v-if="chains.length">
      <summary>证据：谁挡谁 · {{ chains.length }} 条（点开核对）</summary>
      <div class="blocker-chains">
        <div v-for="src in chains" :key="src.id" class="chain-card">
          <div class="chain-main">
            <span class="chain-id">{{ src.id }}</span>
            <span class="chain-title">{{ src.title }}</span>
            <span class="st" :class="'st-' + statusClass(src.status)">{{ src.status }}</span>
            <Button class="chain-go" variant="ghost" size="tool" @click="emit('open-task', src.id)">打开卡片 →</Button>
          </div>
          <div class="chain-arrow">↓ 阻塞了 {{ (src.blockedTasks || []).length }} 个任务</div>
          <div class="chain-blockers">
            <div v-for="t in src.blockedTasks" :key="t.id" class="chain-blocker">
              <span class="cb-status">◌</span>
              <span class="cb-id">{{ t.id }}</span>
              <span class="cb-title">{{ t.title }}</span>
              <span class="st small" :class="'st-' + statusClass(t.status)">{{ t.status }}</span>
            </div>
          </div>
        </div>
      </div>
    </details>

    <div v-if="!chains.length && !overview.stale.total && !overview.flags.length" class="empty-state">
      <div class="empty-icon">✓</div>
      <div class="empty-text">没有阻塞，也没有停摆</div>
      <div class="empty-sub">挂旗是"等谁 / 为什么"；停摆是"7 天没动"。两件事分开看。</div>
    </div>
  </main>
</template>

<script setup lang="ts">
import { onMounted, ref } from 'vue'
import Button from '../components/ui/Button.vue'
import { statusClass } from '../../shared/status'

/** 旧输入：主进程 getBlockerChains 给的阻塞链，只用于折叠证据 */
const props = defineProps<{ chains: any[] }>()
const emit = defineEmits<{ (e: 'open-task', id: string): void }>()

const api = (): any => (window as any).tegula
const overview = ref<any>({ flags: [], stale: { visible: [], rest: 0, total: 0 }, weekly: {} })
const projects = ref<any[]>([])
const taskTitles = ref<Record<string, string>>({})
const weeklyDraft = ref<Record<string, string>>({})
const busy = ref(false)
const loadError = ref('')

/** 挂旗的主体可能是卡也可能是项目：两边都查，查不到就老实显示 id */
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
    loadError.value = '这个版本没有阻塞 v8 接口（需要完全退出再打开，让后台一起更新）'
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
    const map: Record<string, string> = {}
    for (const t of (Array.isArray(tasks) ? tasks : [])) {
      const id = String(t?.id || '')
      if (id) map[id] = String(t?.title || id)
    }
    taskTitles.value = map
  } catch {
    projects.value = []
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
  const t = Date.parse(String(iso || ''))
  if (!Number.isFinite(t)) return 0
  return Math.max(0, Math.floor((Date.now() - t) / 86400000))
}

async function addFlag(subject: string): Promise<void> {
  if (busy.value) return
  busy.value = true
  try {
    await api()?.flagAdd?.({ subject, kind: 'parked' })
    await load()
  } finally { busy.value = false }
}
async function closeFlag(id: string): Promise<void> {
  if (busy.value) return
  busy.value = true
  try {
    await api()?.flagClose?.(id)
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
</script>
