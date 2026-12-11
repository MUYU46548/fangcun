<template>
  <div
    v-if="open"
    class="fixed inset-0 z-50 flex items-start justify-center pt-[12vh]"
    style="background: rgba(0, 0, 0, 0.42)"
    @click.self="close"
  >
    <div
      class="w-full max-w-[720px] overflow-hidden rounded-[var(--ui-radius)] shadow-2xl"
      style="background: var(--ui-card); border: 1px solid var(--ui-border); color: var(--ui-card-foreground)"
      role="dialog"
      aria-label="全局搜索"
    >
      <div class="flex items-center gap-2 px-3 py-2" style="border-bottom: 1px solid var(--ui-border)">
        <Input
          ref="inputRef"
          v-model="q"
          type="search"
          :placeholder="placeholder"
          @keydown.down.prevent="move(1)"
          @keydown.up.prevent="move(-1)"
          @keydown.enter.prevent="pickCurrent"
          @keydown.esc.prevent="close"
        />
        <span class="shrink-0 text-[11px]" style="color: var(--ui-muted-foreground)">Esc 关</span>
      </div>

      <div class="max-h-[52vh] overflow-y-auto">
        <div v-if="!q.trim()" class="px-3 py-6 text-[12px]" style="color: var(--ui-muted-foreground)">
          输入关键词就行。四类一起找：卡、日志、记忆、决策 —— 不必先想它在哪一页。
        </div>
        <div v-else-if="busy && !rows.length" class="px-3 py-6 text-[12px]" style="color: var(--ui-muted-foreground)">
          正在找…
        </div>
        <div v-else-if="!rows.length" class="px-3 py-6 text-[12px]" style="color: var(--ui-muted-foreground)">
          没有命中。{{ scannedText }}。换个词，或者少打一个字再试。
        </div>
        <template v-for="g in groups" :key="g.kind">
          <div class="px-3 py-1 text-[11px]" style="color: var(--ui-muted-foreground)" :data-gs-group="g.kind">
            {{ g.label }} · 命中 {{ g.total }} 条{{ g.total > g.hits.length ? '，这里给前 ' + g.hits.length + ' 条' : '' }}
          </div>
          <button
            v-for="h in g.hits"
            :key="g.kind + ':' + h.id"
            type="button"
            class="block w-full px-3 py-2 text-left transition-colors"
            :style="currentKey === keyOf(h) ? 'background: var(--ui-accent)' : ''"
            :data-gs-hit="g.kind + ':' + h.id"
            @click="pick(h)"
            @mouseenter="currentKey = keyOf(h)"
          >
            <span class="flex items-baseline gap-2">
              <span class="text-[13px] font-medium">
                <span v-for="(seg, i) in splitTitle(h)" :key="i">
                  <mark v-if="seg.hit" style="background: var(--ui-warning); color: var(--ui-warning-foreground)">{{ seg.t }}</mark>
                  <template v-else>{{ seg.t }}</template>
                </span>
              </span>
              <span class="shrink-0 text-[11px]" style="color: var(--ui-muted-foreground)">{{ metaOf(h) }}</span>
            </span>
            <span class="block text-[11.5px]" style="color: var(--ui-muted-foreground)">{{ h.snippet }}</span>
          </button>
        </template>
      </div>

      <div
        v-if="errs.length"
        class="px-3 py-2 text-[11.5px]"
        style="color: var(--ui-destructive); border-top: 1px solid var(--ui-border)"
        data-gs-errors
      >
        {{ errs.join('；') }}（这几类没读到，不是“没有”）
      </div>

      <div
        class="flex items-center justify-between px-3 py-1.5 text-[11px]"
        style="color: var(--ui-muted-foreground); border-top: 1px solid var(--ui-border)"
      >
        <span>↑↓ 选 · Enter 打开 · Esc 关</span>
        <span data-gs-scanned>{{ scannedText }}</span>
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
  : '卡 / 日志 / 记忆 / 决策一起搜：一句话就够，多个词用空格隔开')
const scannedText = computed(() => {
  const s = scanned.value
  const n = (s.task || 0) + (s.log || 0) + (s.memory || 0) + (s.decision || 0)
  const scope = projectScope.value ? '本项目 ' + projectScope.value + '：' : ''
  if (!n) return scope + '四类合起来 0 条'
  return scope + `在 ${s.task} 张卡 / ${s.log} 条日志 / ${s.memory} 条记忆 / ${s.decision} 条决策里找的`
})

function keyOf(h: any): string { return String(h.kind) + ':' + String(h.id) }

function metaOf(h: any): string {
  const parts = [h.status, h.project, h.date ? String(h.date).slice(0, 10) : '']
  return parts.filter(Boolean).join(' · ')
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
