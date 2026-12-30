<template>
  <div
    v-if="open"
    class="fixed inset-0 z-50 flex items-start justify-center px-4 pt-[10vh]"
    style="background: rgba(20, 18, 30, 0.48)"
    @click.self="close"
  >
    <div
      class="w-full max-w-[760px] overflow-hidden rounded-[16px] shadow-2xl"
      style="background: var(--ui-card); border: 1px solid var(--ui-border); color: var(--ui-card-foreground)"
      role="dialog"
      aria-label="全局搜索"
      @keydown.esc.stop.prevent="close"
    >
      <div class="flex flex-col gap-2 px-4 pb-3 pt-4" style="border-bottom: 1px solid var(--ui-border)">
        <div class="flex items-center gap-3">
          <div
            data-gs-field
            class="flex h-11 min-w-0 flex-1 items-center gap-2 rounded-[12px] border border-[var(--ui-input)] bg-[var(--ui-card)] px-3 focus-within:border-[var(--ui-primary)] focus-within:ring-2 focus-within:ring-[color-mix(in_srgb,var(--ui-primary)_16%,transparent)]"
          >
            <svg class="h-4 w-4 shrink-0 text-[var(--ui-muted-foreground)]" viewBox="0 0 20 20" fill="none" aria-hidden="true">
              <circle cx="9" cy="9" r="5.5" stroke="currentColor" stroke-width="1.7" />
              <path d="m13.2 13.2 3.3 3.3" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" />
            </svg>
            <Input
              ref="inputRef"
              v-model="q"
              type="text"
              class="h-8 min-w-0 flex-1 border-0 bg-transparent px-0 text-[15px] shadow-none focus-visible:ring-0"
              :placeholder="placeholder"
              @keydown.down.prevent="move(1)"
              @keydown.up.prevent="move(-1)"
              @keydown.enter.prevent="pickCurrent"
            />
            <span class="hidden shrink-0 items-center gap-1 text-[11.5px] sm:inline-flex" style="color: var(--ui-muted-foreground)">
              <kbd
                class="inline-flex h-5 items-center rounded-[5px] px-1.5 text-[10.5px] font-semibold"
                style="border: 1px solid var(--ui-border); background: var(--ui-muted); color: var(--ui-foreground)"
              >Esc</kbd>
              <span>关闭</span>
            </span>
          </div>
        </div>
        <div class="flex items-center gap-2 px-1 text-[11.5px]" style="color: var(--ui-muted-foreground)">
          <span>卡 / 日志 / 记忆 / 决策一起找</span>
          <span v-if="projectScope" class="rounded-full px-2 py-0.5" style="background: var(--ui-muted)">只搜当前项目</span>
          <span class="ml-auto">{{ busy ? '正在找…' : (total ? `命中 ${total} 条` : '多个词用空格隔开') }}</span>
        </div>
      </div>

      <div class="max-h-[56vh] overflow-y-auto py-1">
        <div v-if="!q.trim()" class="flex flex-col items-center justify-center gap-2 px-6 py-12 text-center">
          <div
            class="flex h-11 w-11 items-center justify-center rounded-[14px] text-[18px]"
            style="background: var(--ui-muted); color: var(--ui-primary)"
            aria-hidden="true"
          ><Search :size="18" aria-hidden="true" /></div>
          <div class="text-[14px] font-semibold">搜遍卡、日志、记忆、决策</div>
          <div class="max-w-[32em] text-[13px] leading-6" style="color: var(--ui-muted-foreground)">
            输入关键词就行 —— 不必先想它在哪一页；多个词用空格隔开。
          </div>
        </div>
        <div v-else-if="busy && !rows.length" class="flex items-center justify-center gap-2 px-6 py-10 text-[13px]" style="color: var(--ui-muted-foreground)">
          正在找…
        </div>
        <div v-else-if="!rows.length" class="flex flex-col items-center justify-center gap-2 px-6 py-10 text-center">
          <div class="text-[14px] font-semibold">没有命中</div>
          <div class="max-w-[34em] text-[13px] leading-6" style="color: var(--ui-muted-foreground)">
            {{ scannedText }}。换个词，或者少打一个字再试。
          </div>
        </div>
        <template v-for="g in groups" :key="g.kind">
          <div class="flex items-center gap-2 px-4 pb-1 pt-3" :data-gs-group="g.kind">
            <span class="text-[12px] font-semibold">{{ groupLabel(g) }}</span>
            <span
              class="rounded-full px-1.5 py-0.5 text-[11px] font-medium"
              style="background: var(--ui-muted); color: var(--ui-muted-foreground)"
            >{{ g.total }} 条</span>
            <span v-if="g.total > g.hits.length" class="text-[11.5px]" style="color: var(--ui-muted-foreground)">
              只列前 {{ g.hits.length }} 条
            </span>
          </div>
          <button
            v-for="h in g.hits"
            :key="g.kind + ':' + h.id"
            type="button"
            class="flex w-full appearance-none items-start gap-3 border-0 bg-transparent px-4 py-2.5 text-left font-[inherit] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--ui-ring)]"
            :style="currentKey === keyOf(h) ? 'background: var(--ui-accent)' : ''"
            :data-gs-hit="g.kind + ':' + h.id"
            :data-selected="currentKey === keyOf(h) ? 'true' : 'false'"
            @click="pick(h)"
            @mouseenter="currentKey = keyOf(h)"
          >
            <span
              class="flex h-7 w-7 shrink-0 items-center justify-center rounded-[8px] text-[12px] font-semibold"
              style="border: 1px solid var(--ui-border); background: var(--ui-muted); color: var(--ui-primary)"
              aria-hidden="true"
            >{{ kindGlyph(h.kind) }}</span>
            <span class="min-w-0 flex-1">
              <span class="block truncate text-[14px] font-semibold leading-6">
                <span v-for="(seg, i) in splitTitle(h)" :key="i">
                  <mark
                    v-if="seg.hit"
                    class="rounded-[3px] px-0.5"
                    style="background: var(--ui-warning); color: var(--ui-warning-foreground)"
                  >{{ seg.t }}</mark>
                  <template v-else>{{ seg.t }}</template>
                </span>
              </span>
              <span class="mt-0.5 flex flex-wrap items-center gap-1.5">
                <span
                  v-for="m in metaParts(h)"
                  :key="m"
                  class="inline-flex items-center rounded-[5px] px-1.5 py-0.5 text-[11px]"
                  style="background: var(--ui-muted); color: var(--ui-muted-foreground)"
                >{{ m }}</span>
              </span>
              <span class="mt-1 block truncate text-[13px] leading-5" style="color: var(--ui-muted-foreground)">{{ h.snippet }}</span>
            </span>
          </button>
        </template>
      </div>

      <div
        v-if="errs.length"
        class="flex items-start gap-2 px-4 py-2.5 text-[12px] leading-5"
        style="color: var(--ui-destructive); border-top: 1px solid var(--ui-border)"
        data-gs-errors
      >
        <span aria-hidden="true">!</span>
        <span>{{ errs.join('；') }}（这几类没读到，不是“没有”）</span>
      </div>

      <div
        class="flex flex-wrap items-center gap-3 px-4 py-3 text-[11.5px]"
        style="color: var(--ui-muted-foreground); border-top: 1px solid var(--ui-border)"
      >
        <span class="flex items-center gap-2">
          <span class="flex items-center gap-1">
            <kbd class="inline-flex h-5 min-w-5 items-center justify-center rounded-[5px] px-1 text-[10.5px] font-semibold" style="border: 1px solid var(--ui-border); background: var(--ui-muted)"><ArrowUp :size="12" aria-hidden="true" /></kbd>
            <kbd class="inline-flex h-5 min-w-5 items-center justify-center rounded-[5px] px-1 text-[10.5px] font-semibold" style="border: 1px solid var(--ui-border); background: var(--ui-muted)"><ArrowDown :size="12" aria-hidden="true" /></kbd>
            <span>选</span>
          </span>
          <span class="flex items-center gap-1">
            <kbd class="inline-flex h-5 items-center rounded-[5px] px-1.5 text-[10.5px] font-semibold" style="border: 1px solid var(--ui-border); background: var(--ui-muted)">Enter</kbd>
            <span>打开</span>
          </span>
          <span class="flex items-center gap-1">
            <kbd class="inline-flex h-5 items-center rounded-[5px] px-1.5 text-[10.5px] font-semibold" style="border: 1px solid var(--ui-border); background: var(--ui-muted)">Esc</kbd>
            <span>关闭</span>
          </span>
        </span>
        <span class="ml-auto text-right leading-5" data-gs-scanned>{{ scannedText }}</span>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
/**
 * 全局搜索面板（2026-12-11）
 *
 * 只做一件事：把“这事以前在哪提过”变成一次输入。四类源各搜一遍是旧办法，
 * 用户得先记住它在卡里 / 日志里 / 记忆里 / 决策里 —— 记不住就搜不到。
 *
 * 三条纪律：
 *   ① 只读：这里不写任何文件（后端也是只读，见 services/globalSearch.ts）；
 *   ② 空输入不搜：打开面板不等于列全库，提示一句就够；
 *   ③ 读不到要说：后端把读不出的源放进 errors，这里逐条显出来 —— 不许把“读不到”显示成“没有”。
 *
 * 样式只用 Tailwind 原子类 + `var(--ui-*)` 令牌：本仓冻结手搓类名，
 * 写死颜色会在暗色主题下瞎（见 scripts/test/check-ui-freeze.cjs 与 check-themes.cjs）。
 */
import { computed, nextTick, ref, watch } from 'vue'
import { ArrowDown, ArrowUp, Search } from 'lucide-vue-next'
import Input from './ui/Input.vue'

const props = defineProps<{ open: boolean; project?: string }>()
const emit = defineEmits<{
  (e: 'close'): void
  (e: 'open-hit', hit: any): void
}>()

function api(): any { return (window as any).tegula || {} }

const inputRef = ref<any>(null)
const q = ref('')
const busy = ref(false)
const groups = ref<any[]>([])
const total = ref(0)
const scanned = ref({ task: 0, log: 0, memory: 0, decision: 0 })
const errs = ref<string[]>([])
const currentKey = ref('')

/** 请求序号：慢的旧请求回来时不许覆盖新结果（同页连打两次很常见） */
let seq = 0
let timer: any = null

const rows = computed(() => groups.value.flatMap((g: any) => g.hits))
const projectScope = computed(() => String(props.project || '').trim())
const placeholder = computed(() => projectScope.value
  ? '只搜当前项目：卡 / 日志 / 记忆 / 决策'
  : '搜索卡、日志、记忆、决策…')
const scannedText = computed(() => {
  const s = scanned.value
  const n = (s.task || 0) + (s.log || 0) + (s.memory || 0) + (s.decision || 0)
  const scope = projectScope.value ? '本项目 ' + projectScope.value + '：' : ''
  if (!n) return scope + '四类合起来 0 条'
  return scope + `扫描 ${s.task} 张卡 / ${s.log} 条日志 / ${s.memory} 条记忆 / ${s.decision} 条决策`
})

function keyOf(h: any): string { return String(h.kind) + ':' + String(h.id) }

const KIND_LABEL: Record<string, string> = {
  task: '任务卡',
  log: '执行日志',
  memory: '记忆',
  decision: '决策',
}
const KIND_GLYPH: Record<string, string> = {
  task: '卡',
  log: '志',
  memory: '忆',
  decision: '决',
}

function groupLabel(g: any): string {
  const kind = String(g?.kind || '')
  return KIND_LABEL[kind] || String(g?.label || '结果')
}

function kindGlyph(kind: unknown): string {
  return KIND_GLYPH[String(kind || '')] || '·'
}

function metaParts(h: any): string[] {
  return [h.status, h.project, h.date ? String(h.date).slice(0, 10) : '']
    .map((x) => String(x || '').trim())
    .filter(Boolean)
}

/** 标题高亮：把命中的词切成片段，不用 v-html（不可信文本不进 innerHTML） */
function splitTitle(h: any): Array<{ t: string; hit: boolean }> {
  const title = String(h.title || '')
  const terms = String(q.value || '').trim().toLowerCase().split(/\s+/).filter(Boolean)
  if (!terms.length || !title) return [{ t: title, hit: false }]
  const lower = title.toLowerCase()
  const marks: Array<[number, number]> = []
  for (const t of terms) {
    let from = 0
    while (from < lower.length) {
      const i = lower.indexOf(t, from)
      if (i < 0) break
      marks.push([i, i + t.length])
      from = i + t.length
    }
  }
  if (!marks.length) return [{ t: title, hit: false }]
  marks.sort((a, b) => a[0] - b[0])
  const out: Array<{ t: string; hit: boolean }> = []
  let at = 0
  for (const [s, e] of marks) {
    if (s < at) continue
    if (s > at) out.push({ t: title.slice(at, s), hit: false })
    out.push({ t: title.slice(s, e), hit: true })
    at = e
  }
  if (at < title.length) out.push({ t: title.slice(at), hit: false })
  return out
}

async function run(): Promise<void> {
  const text = q.value.trim()
  const mine = ++seq
  if (!text) {
    groups.value = []
    total.value = 0
    errs.value = []
    currentKey.value = ''
    busy.value = false
    return
  }
  busy.value = true
  try {
    const r: any = await api().globalSearch?.(text, { perKind: 5, project: projectScope.value })
    if (mine !== seq) return // 旧请求，丢掉
    if (!r || r.ok === false) {
      errs.value = ['搜索失败：' + (r?.error || '没有返回')]
      groups.value = []
      return
    }
    groups.value = Array.isArray(r.result?.groups) ? r.result.groups : []
    total.value = Number(r.result?.total) || 0
    scanned.value = r.scanned || { task: 0, log: 0, memory: 0, decision: 0 }
    errs.value = Array.isArray(r.errors) ? r.errors : []
    currentKey.value = rows.value.length ? keyOf(rows.value[0]) : ''
  } catch (e: any) {
    if (mine !== seq) return
    errs.value = ['搜索失败：' + (e?.message || String(e))]
    groups.value = []
  } finally {
    if (mine === seq) busy.value = false
  }
}

function move(step: number): void {
  const list = rows.value
  if (!list.length) return
  const at = list.findIndex((h: any) => keyOf(h) === currentKey.value)
  const next = at < 0 ? 0 : (at + step + list.length) % list.length
  currentKey.value = keyOf(list[next])
  nextTick(() => {
    const el = document.querySelector(`[data-gs-hit="${currentKey.value}"]`) as HTMLElement | null
    if (el && typeof el.scrollIntoView === 'function') el.scrollIntoView({ block: 'nearest' })
  })
}

function pickCurrent(): void {
  const hit = rows.value.find((h: any) => keyOf(h) === currentKey.value)
  if (hit) pick(hit)
}

function pick(hit: any): void {
  if (!hit) return
  emit('open-hit', hit)
}

function close(): void {
  emit('close')
}

watch(() => q.value, () => {
  if (timer) clearTimeout(timer)
  timer = setTimeout(run, 180)
})

// 作用域变了（全库 ↔ 某个项目）就清空旧查询：否则复用的旧结果会假装属于新项目。
watch(() => props.project, () => {
  seq++
  q.value = ''
  groups.value = []
  total.value = 0
  errs.value = []
  currentKey.value = ''
})

watch(() => props.open, (v: boolean) => {
  if (v) {
    nextTick(() => {
      const el = inputRef.value?.$el || inputRef.value
      if (el && typeof el.focus === 'function') el.focus()
      if (q.value.trim()) run()
    })
  } else {
    if (timer) { clearTimeout(timer); timer = null }
    seq++ // 关掉之后回来的请求一律作废
    busy.value = false
  }
})
</script>
