<!--
  今天先点 —— 看板首屏的「该点哪个」（2026-12-10 · 卡 `批次-3--主界面收敛打开-5-秒内知道-755f3937`）

  为什么有：用户原话「主界面永远不会空出来，每天一堆页面等着我看」。
  所以这一条**不删任何入口**，只在看板最上面把「今天这三件」排好序 ——
  打开 5 秒内知道：先点哪张、为什么是它、其余两件是什么。

  ⚠ 排序口径**全部**复用 `shared/todayBrief.ts`（与「推荐执行」同一套函数），这里不写第二套；
  ⚠ 只新增：看板列 / 卡 / 筛选 / 页签一个都不动（D-20261210-02：已有入口全保留，只新增）。
  ⚠ 读不到就说「读不到」，不许渲染成「没有卡 / 0 张」。
-->
<template>
  <section class="focus-band" data-focus-band aria-label="今天先点">
    <div class="fb-head">
      <span class="fb-eyebrow">今天先点</span>
      <span class="fb-order">排序：先解阻塞 → 等你拍板 → 等你签收</span>
      <span class="fb-grow"></span>
      <Button variant="ghost" size="tool" title="去完整的「推荐执行」页：建议事项、在等谁、这次不看"
        @click="emit('goto-today')">看全部推荐</Button>
    </div>

    <p v-if="loading" class="fb-note">正在读今天的推荐…</p>

    <p v-else-if="fatal" class="fb-note fb-bad" data-focus-error>
      读不到：{{ fatal }}（这不是「没有卡」）
      <Button variant="ghost" size="tool" @click="load()">重读</Button>
    </p>

    <p v-else-if="!brief.hero" class="fb-note" data-focus-empty>{{ brief.emptyText }}</p>

    <template v-else>
      <button class="fb-hero" type="button" data-focus-task :data-id="brief.hero.taskId || ''"
        :title="'打开：' + brief.hero.title" @click="open(brief.hero)">
        <span class="fb-rank">1</span>
        <span class="fb-main">
          <span class="fb-line">
            <span class="fb-title">{{ brief.hero.title }}</span>
            <span class="fb-tag" :class="'fb-tag-' + brief.hero.kind">{{ brief.hero.tag }}</span>
            <span v-if="brief.hero.project" class="fb-proj">{{ projectLabel(brief.hero.project) }}</span>
            <span v-if="brief.hero.ago" class="fb-ago">{{ brief.hero.ago }}</span>
          </span>
          <span class="fb-why">{{ brief.hero.why }}</span>
        </span>
        <span class="fb-open">打开这张</span>
      </button>

      <button v-for="(it, i) in top3" :key="it.key" class="fb-row" type="button"
        :data-focus-row="it.key" :title="'打开：' + it.title" @click="open(it)">
        <span class="fb-rank fb-rank-sm">{{ i + 2 }}</span>
        <span class="fb-row-title">{{ it.title }}</span>
        <span class="fb-tag" :class="'fb-tag-' + it.kind">{{ it.tag }}</span>
        <span class="fb-row-why">{{ it.why }}</span>
        <span class="fb-arrow" aria-hidden="true">›</span>
      </button>
    </template>

    <p v-if="!loading && !fatal && partial" class="fb-partial" data-focus-partial>{{ partial }}</p>
  </section>
</template>

<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import Button from './ui/Button.vue'
import { buildToday, type TodayBrief, type TodayCard } from '../../shared/todayBrief'
import { projectLabel } from '../composables/useProjectNames'

/**
 * 刷新信号：App 每次 `loadAll()` 都会换一个新的 `tasks` 数组引用。
 * 不接这根线的话，用户刚签收/改状态一张卡，首屏还挂着它 —— 那比没做更糟。
 */
const props = defineProps<{ refreshKey?: unknown }>()

const emit = defineEmits<{
  (e: 'open-task', id: string): void
  (e: 'goto-plan', payload: { file?: string }): void
  (e: 'goto-today'): void
}>()

const api = (): any => (window as any).tegula

const tasks = ref<any[]>([])
const chains = ref<any[]>([])
const plans = ref<any[]>([])
/** 只记「读失败」的三格；有错误就明说，不许当成 0 */
const errors = ref<{ tasks?: string; blockers?: string; plans?: string }>({})
const loading = ref(true)

const brief = computed<TodayBrief>(() => buildToday({
  tasks: tasks.value,
  chains: chains.value,
  plans: plans.value,
  errors: errors.value,
}))

/** 「今天这三件」= 1 条主推 + 2 条建议；其余都在「推荐执行」页 */
const top3 = computed(() => brief.value.suggestions.slice(0, 2))

/** 任务列表读不到 = 整条不可信（其余两格读不到只在底下提示） */
const fatal = computed(() => errors.value.tasks ? String(errors.value.tasks) : '')

/** 部分格读不到：说明白哪一格，别让用户以为「没有阻塞 / 没有待裁决」 */
const partial = computed(() => {
  const miss: string[] = []
  if (errors.value.blockers) miss.push('阻塞没读成 —— 可能漏掉最该先解的卡（这不是「没有阻塞」）')
  if (errors.value.plans) miss.push('计划没读成 —— 待裁决的那几段没算进来')
  return miss.join('；')
})

async function load(): Promise<void> {
  loading.value = true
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
  errors.value = err
  loading.value = false
}

/** 卡 → 开卡；阶段 → 去作战计划（与 TodayView 同一出口，不在这里另造跳法） */
function open(it: TodayCard | null): void {
  if (!it) return
  if (it.taskId) emit('open-task', it.taskId)
  else if (it.planFile) emit('goto-plan', { file: it.planFile })
}

onMounted(() => { void load() })

watch(() => props.refreshKey, () => {
  if (!loading.value) void load()
})
</script>

<style scoped>
.focus-band {
  margin: 8px 14px 0;
  padding: 8px 12px;
  background: var(--card);
  border: 1px solid var(--border);
  border-radius: 12px;
  position: relative;
  z-index: 2;
}
.fb-head {
  display: flex;
  align-items: center;
  gap: 8px;
  min-height: 28px;
}
.fb-eyebrow { font-size: 12px; font-weight: 700; color: var(--accent); white-space: nowrap; }
.fb-order { font-size: 12px; color: var(--muted); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.fb-grow { flex: 1 1 auto; }

.fb-note {
  margin: 4px 0 0;
  font-size: 13px;
  color: var(--muted);
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}
.fb-bad { color: var(--danger-text); }

.fb-hero {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  width: 100%;
  margin: 4px 0;
  padding: 8px 12px;
  text-align: left;
  font: inherit;
  color: var(--ink);
  background: var(--tint);
  border: 1px solid var(--accent-soft);
  border-radius: 10px;
  cursor: pointer;
}
.fb-hero:hover { border-color: var(--accent); }
.fb-hero:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
.fb-main { flex: 1 1 auto; min-width: 0; }
.fb-line { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.fb-title { font-size: 15px; font-weight: 600; line-height: 1.4; }
.fb-proj { font-size: 12px; color: var(--muted); }
.fb-ago { font-size: 12px; color: var(--muted); }
.fb-why { display: block; margin-top: 2px; font-size: 13px; color: var(--muted); }

.fb-rank {
  flex: none;
  width: 20px;
  height: 20px;
  margin-top: 1px;
  border-radius: 50%;
  background: var(--accent);
  color: var(--on-solid);
  font-size: 11px;
  font-weight: 700;
  display: inline-flex;
  align-items: center;
  justify-content: center;
}
.fb-rank-sm { background: var(--accent-soft); color: var(--ink); }

.fb-open {
  flex: none;
  align-self: center;
  padding: 4px 10px;
  border-radius: 8px;
  background: var(--accent);
  color: var(--on-solid);
  font-size: 12px;
  font-weight: 600;
  white-space: nowrap;
}

.fb-row {
  display: flex;
  align-items: center;
  gap: 8px;
  width: 100%;
  min-height: 32px;
  margin: 0;
  padding: 4px 8px;
  text-align: left;
  font: inherit;
  color: var(--ink);
  background: transparent;
  border: 1px solid transparent;
  border-radius: 8px;
  cursor: pointer;
}
.fb-row:hover { background: var(--tint); }
.fb-row:focus-visible { outline: 2px solid var(--accent); outline-offset: 1px; }
.fb-row-title {
  flex: 0 1 auto;
  max-width: 46%;
  font-size: 13px;
  font-weight: 600;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.fb-row-why {
  flex: 1 1 auto;
  min-width: 0;
  font-size: 12px;
  color: var(--muted);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.fb-arrow { flex: none; color: var(--muted); font-size: 13px; }

/* 五类状态色只用文字 + 浅底；底与字都取主题令牌，切主题自动跟随 */
.fb-tag {
  flex: none;
  font-size: 11px;
  font-weight: 600;
  line-height: 1.6;
  padding: 1px 6px;
  border-radius: 6px;
  white-space: nowrap;
  border: 1px solid var(--border);
  background: var(--bg);
  color: var(--muted);
}
.fb-tag-unblock { background: var(--tint); border-color: var(--accent-soft); color: var(--accent); }
.fb-tag-decide { background: var(--warning-soft); border-color: var(--warning-line); color: var(--warn-text); }
.fb-tag-verify { background: var(--success-soft); border-color: var(--success-line); color: var(--ok-text); }
.fb-tag-rework { background: var(--danger-soft); border-color: var(--danger-line); color: var(--danger-text); }
.fb-tag-doing { background: var(--info-soft); border-color: var(--info-line); color: var(--info-text); }
.fb-tag-next { background: var(--bg); border-color: var(--border); color: var(--muted); }

.fb-partial { margin: 4px 0 0; font-size: 12px; color: var(--warning-text); }
</style>
