<!--
  推荐执行（2026-12-06 · 卡 `方寸--推荐执行--作战计划三栏交接下一-a8e96391`）

  **这一页只回答一个问题：接下来最该干哪件，其它先放哪。**

  形状照抄 `docs/小样-推荐执行-20261206.html`（用户 2026-12-06：「比之前好多了。可以先按这个来」）：
    ① 推荐先做   —— 一条 + 「为什么是它」
    ② 建议事项   —— 最多 3 条
    ③ 在等谁     —— 挂着等的旗（谁在等谁 → 下一步）
    ④ 这次不看   —— 计数折叠，不占首屏

  排序口径全部在 `shared/todayBrief.ts`（纯函数，Node 可断言）——
  这里只负责取数、摆样子、把点击交回去（开卡 / 去作战计划 / 去阻塞页）。
  ⚠ 不写任何文件：用户点「这次先不做」只记在内存里，刷新就回来（不替用户做决定）。
-->
<template>
  <main class="today-view">
    <div class="today-head">
      <div class="today-head-main">
        <h3>推荐执行</h3>
        <p class="today-sub">这些是建议你接下来执行的，不是今天必须做完的；按「先解阻塞 → 等你批 → 进行中」排。</p>
      </div>
      <Button variant="ghost" size="sm" @click="load()"><LoaderCircle :size="14" aria-hidden="true" /> 重读</Button>
    </div>

    <!-- 读不到就明说（不是「没有卡」）—— 页面顶上也留一条，免得一句话被滚上去 -->
    <div v-if="loadError" class="today-error" data-today-error>读不到：{{ loadError }}（这不是「没有卡」）</div>

    <section v-if="brief.hero" class="today-hero" data-today-hero>
      <div class="today-hero-top">
        <span class="today-eyebrow">推荐先做</span>
        <span class="today-chip">{{ projectLabel(brief.hero.project) || '未归属' }}</span>
        <span class="today-status" :class="'tk-' + brief.hero.kind">{{ brief.hero.tag }}</span>
        <span v-if="brief.hero.ago" class="today-ago">{{ brief.hero.ago }}</span>
      </div>
      <h2 class="today-hero-title">{{ brief.hero.title }}</h2>
      <p class="today-why"><b>为什么是它</b>{{ brief.hero.why }}</p>
      <div class="today-acts">
        <Button variant="primary" size="sm" @click="openCard(brief.hero)">打开卡</Button>
        <Button v-if="planFileOf(brief.hero)" variant="ghost" size="sm"
          @click="gotoPlan(brief.hero)">去作战计划</Button>
        <Button variant="ghost" size="sm" title="本次先跳过它，看下一条；不会改任何数据"
          @click="skip(brief.hero)">这次先不做</Button>
      </div>
    </section>

    <section v-else-if="!loading" class="today-empty" data-today-empty>
      <b>{{ brief.emptyText }}</b>
      <p v-if="brief.errors.tasks || brief.errors.plans || brief.errors.blockers" class="today-empty-sub">
        没读成的格子：{{ [brief.errors.tasks && '任务', brief.errors.plans && '计划', brief.errors.blockers && '阻塞'].filter(Boolean).join(' / ') }}
      </p>
    </section>

    <div v-if="brief.suggestions.length" class="today-sec">
      <div class="today-sec-head">
        <b>建议事项</b>
        <span>按「最贵的 → 卡住的 → 长期欠账」排；不是今天必须做完的</span>
      </div>
      <button v-for="it in brief.suggestions" :key="it.key" class="today-row" :data-today-row="it.key"
        @click="openCard(it)">
        <span class="today-dot" :class="'tk-' + it.kind"></span>
        <span class="today-row-main">
          <span class="today-row-title">{{ it.title }}</span>
          <span class="today-row-why">{{ it.why }}</span>
        </span>
        <span class="today-row-meta">
          <span class="today-tag" :class="'tk-' + it.kind">{{ it.tag }}</span>
          <span v-if="it.ago" class="today-row-ago">{{ it.ago }}</span>
          <span class="today-arrow" aria-hidden="true">›</span>
        </span>
      </button>
    </div>

    <section class="today-wait" data-today-waiting>
      <div class="today-wait-head">在等谁</div>
      <template v-if="brief.waiting.rows.length">
        <div v-for="w in brief.waiting.rows.slice(0, 3)" :key="w.id" class="today-wait-row" :data-today-wait="w.id">
          <span class="today-wait-who">{{ w.subjectTitle }}</span>
          <span class="today-wait-in">在等</span>
          <span class="today-wait-who">{{ w.targetTitle || '没写等谁' }}</span>
          <span v-if="w.note" class="today-wait-note">（{{ w.note }}）</span>
          <span class="today-wait-next">{{ w.next }}</span>
          <Button variant="ghost" size="tool" @click="emit('goto-blockers')">去看</Button>
        </div>
      </template>
      <p v-else-if="!brief.waiting.known" class="today-wait-empty">
        读不到挂旗清单 —— 这不是「没人等你」，是这一格没读成。
      </p>
      <p v-else class="today-wait-empty">没有挂着的等待；要挂一面旗就去阻塞页。</p>
      <p v-if="brief.waiting.rows.length > 3" class="today-wait-more">
        还有 {{ brief.waiting.rows.length - 3 }} 条在阻塞页，这里只摆最久的 3 条。
      </p>
    </section>

    <div class="today-fold">
      <button class="today-fold-btn" @click="foldOpen = !foldOpen">
        这次不看：{{ unseenText }} <span class="today-fold-act">{{ foldOpen ? '收起' : '展开' }}</span>
      </button>
      <div v-if="foldOpen" class="today-fold-body" data-today-fold-body>
        <p class="today-fold-note">这些还在原来的页里（看板 / 项目页 / 阻塞页），这里不重复摆 —— 真要看就点过去。</p>
        <button v-for="it in brief.rest" :key="it.key" class="today-fold-row" @click="openCard(it)">
          <span class="today-tag" :class="'tk-' + it.kind">{{ it.tag }}</span>
          <span class="today-fold-title">{{ it.title }}</span>
          <span class="today-fold-proj">{{ projectLabel(it.project) || '未归属' }}</span>
        </button>
        <p v-if="!brief.rest.length" class="today-fold-note">没有更多候选了。</p>
      </div>
    </div>
  </main>
</template>

<script setup lang="ts">
import { LoaderCircle } from 'lucide-vue-next'
import { computed, onMounted, ref } from 'vue'
import Button from '../components/ui/Button.vue'
import { buildToday, type TodayBrief, type TodayCard } from '../../shared/todayBrief'
import { projectLabel } from '../composables/useProjectNames'

const emit = defineEmits<{
  (e: 'open-task', id: string): void
  (e: 'goto-plan', payload: { file?: string }): void
  (e: 'goto-blockers'): void
}>()

const api = (): any => (window as any).tegula

const tasks = ref<any[]>([])
const chains = ref<any[]>([])
const flags = ref<any[]>([])
const plans = ref<any[]>([])
const projects = ref<any[]>([])
const errors = ref<{ tasks?: string; blockers?: string; plans?: string }>({})
const loadError = ref('')
const loading = ref(false)
/** 「这次先不做」只在内存里记着 —— 刷新就回来，不替用户做决定 */
const skipped = ref<string[]>([])
const foldOpen = ref(false)

const brief = computed<TodayBrief>(() => buildToday({
  tasks: tasks.value,
  chains: chains.value,
  flags: flags.value,
  plans: plans.value,
  projects: projects.value,
  skipped: skipped.value,
  errors: errors.value,
}))

const unseenText = computed(() => {
  const u = brief.value.unseen
  const bits = [`${u.todo} 张待办`]
  if (u.laterStages) bits.push(`${u.laterStages} 段计划没排`)
  if (u.parked) bits.push(`${u.parked} 个搁置`)
  if (brief.value.rest.length) bits.push(`${brief.value.rest.length} 条候选先不摆`)
  return bits.join(' · ')
})

/** 一条错误只说一次；三格全读不到才在顶上出声（局部读不到由下面各块自己说） */
function collectError(): void {
  const parts: string[] = []
  if (errors.value.tasks) parts.push(errors.value.tasks)
  if (errors.value.plans) parts.push('计划：' + errors.value.plans)
  if (errors.value.blockers) parts.push('阻塞：' + errors.value.blockers)
  loadError.value = parts.join('；')
}

async function load(): Promise<void> {
  if (loading.value) return
  loading.value = true
  loadError.value = ''
  const err: { tasks?: string; blockers?: string; plans?: string } = {}
  try {
    const r: any = await api().loadTasks('active')
    tasks.value = Array.isArray(r) ? r : []
  } catch (e: any) {
    tasks.value = []
    err.tasks = String(e?.message || e)
  }
  try {
    const r: any = await api().getBlockerChains()
    chains.value = Array.isArray(r) ? r : []
  } catch (e: any) {
    chains.value = []
    err.blockers = String(e?.message || e)
  }
  try {
    const r: any = await api().plansGet()
    plans.value = Array.isArray(r?.docs) ? r.docs : []
  } catch (e: any) {
    plans.value = []
    err.plans = String(e?.message || e)
  }
  try {
    const r: any = await api().blockersOverview()
    flags.value = Array.isArray(r?.flags) ? r.flags : []
  } catch (e: any) {
    flags.value = []
    err.blockers = String(e?.message || e)
  }
  try {
    const r: any = await api().loadProjects()
    projects.value = Array.isArray(r) ? r : []
  } catch {
    projects.value = []
  }
  errors.value = err
  collectError()
  loading.value = false
}

function openCard(it: TodayCard | null): void {
  if (!it) return
  if (it.taskId) emit('open-task', it.taskId)
  else if (it.planFile) emit('goto-plan', { file: it.planFile })
}

/** 「去作战计划」只在有阶段卡时给（普通任务没有那一格，不给假入口） */
function planFileOf(it: TodayCard | null): string {
  return it && it.planFile ? it.planFile : ''
}

function gotoPlan(it: TodayCard | null): void {
  const f = planFileOf(it)
  if (!f) return
  emit('goto-plan', { file: f })
}

function skip(it: TodayCard | null): void {
  if (!it) return
  skipped.value = [...skipped.value, it.key]
}

onMounted(() => { void load() })
</script>
