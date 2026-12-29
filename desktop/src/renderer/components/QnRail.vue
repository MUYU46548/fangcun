<script setup lang="ts">
import { Link, Pin, Search } from 'lucide-vue-next'
/**
 * 问卷答题左栏（2026-12-14 · 卡 22149a16 拆组件第一刀）
 *
 * 一个**只读**的左栏：题号 / 题名 / 状态词 + 预埋、入口总表、待校验三个入口。
 * 它不持有任何答案状态 —— 只读 props、只发两个事件。这样拆出去不会改变答题行为，
 * 也避免把 1750 行的弹窗再往上长。
 *
 * 状态**用词不用符号**（用户 2026-12-14 拍板方案 B）：原来 `· ○ ✕ ❗ ⌫` 还要配一条图例，
 * 一行字能说清的事不要两张表。
 */
interface RailQuestion {
  id: string
  nav?: string
  ask?: string
  prefilled?: boolean
}
type ExtraPage = '' | 'parked' | 'look' | 'audit' | 'prompt' | 'lock'

const props = defineProps<{
  questions: RailQuestion[]
  currentId: string
  view: 'one' | 'all'
  extra: ExtraPage
  answers: Record<string, { kind?: string } | undefined>
  parkedCount: number
  lookCount: number
  auditableCount: number
  auditDone: number
}>()

const emit = defineEmits<{
  (e: 'goto', id: string): void
  (e: 'extra', page: 'parked' | 'look' | 'audit'): void
}>()

function isPrefilled(id: string): boolean {
  return props.questions.some((q) => q.id === id && q.prefilled)
}

function railWord(id: string): string {
  if (props.view === 'one' && id === props.currentId) return '当前'
  const a = props.answers[id]
  // 预填的旧答案（q.prefilled）不算“没答” —— 写“已答”，别和题面里那句
  // “这题答过，沿用就打勾”自相矛盾（2026-12-14 截图抓到 S5 写着“已答过”却标“没答”）。
  if (!a) return isPrefilled(id) ? '已答' : '没答'
  if (a.kind === 'skip') return '跳过'
  if (a.kind === 'reject') return '否决'
  if (a.kind === 'askback') return '反问'
  if (a.kind === 'void') return '作废'
  if (a.kind === 'self') return '自判'
  return '已答'
}

function stateClass(id: string): string {
  const a = props.answers[id]
  if (!a) return isPrefilled(id) ? 'ans' : ''
  if (a.kind === 'skip') return 'skip'
  if (a.kind === 'reject') return 'rej'
  if (a.kind === 'askback') return 'ask'
  if (a.kind === 'void') return 'void'
  if (a.kind === 'self') return 'self'
  return 'ans'
}
</script>

<template>
  <div class="qn-rail">
    <button v-for="q in questions" :key="q.id" class="qn-rail-i"
      :title="q.nav || q.ask || q.id"
      :class="{ on: view === 'one' && q.id === currentId }" @click="emit('goto', q.id)">
      <span class="ri-k">{{ q.id }}</span>
      <span class="ri-t">{{ q.nav || q.ask || q.id }}</span>
      <span class="ri-s" :class="[stateClass(q.id), { cur: view === 'one' && q.id === currentId }]">{{ railWord(q.id) }}</span>
    </button>
    <button v-if="parkedCount" class="qn-rail-x" :class="{ on: extra === 'parked' }"
      @click="emit('extra', 'parked')">
      <Pin :size="14" aria-hidden="true" /> 预埋 {{ parkedCount }} 项<span class="rx-n">现在答不了</span>
    </button>
    <button v-if="lookCount" class="qn-rail-x" :class="{ on: extra === 'look' }"
      @click="emit('extra', 'look')">
      <Link :size="14" aria-hidden="true" /> 入口总表 {{ lookCount }} 条<span class="rx-n">照着看</span>
    </button>
    <button v-if="auditableCount" class="qn-rail-x" :class="{ on: extra === 'audit' }"
      @click="emit('extra', 'audit')">
      <Search :size="14" aria-hidden="true" /> 待校验 {{ auditableCount }} 条<span class="rx-n">已校验 {{ auditDone }}</span>
    </button>
  </div>
</template>

<style scoped>
/* 与弹窗同一套令牌 —— 拆出来只搬位置，不动一个像素。 */
.qn-rail { width: 172px; flex: none; border-right: 1px solid var(--border); background: var(--tint-2); padding: 8px; overflow: auto; }
.qn-rail-i { display: flex; align-items: center; gap: 6px; width: 100%; text-align: left; border: 1px solid transparent; background: transparent; border-radius: 8px; padding: 6px 8px; font-size: 12px; color: var(--muted); font-family: inherit; cursor: pointer; }
.qn-rail-i:hover { background: var(--card); }
.qn-rail-i.on { background: var(--card); border-color: var(--accent-soft); color: var(--ink); font-weight: 600; }
.ri-k { font-family: ui-monospace, Consolas, monospace; font-size: 12px; color: var(--accent); flex: none; width: 26px; }
.ri-t { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.ri-s { flex: none; font-size: 12px; color: var(--muted); white-space: nowrap; }
.ri-s.cur { color: var(--accent); }
.ri-s.ans { color: var(--success); }
.ri-s.rej { color: var(--danger); }
.ri-s.ask { color: var(--warning); }
.ri-s.self { color: var(--muted); }
.ri-s.void { color: var(--danger); }
.qn-rail-x { display: flex; align-items: center; gap: 5px; width: 100%; margin-top: 6px; border: 1px dashed var(--border); background: transparent; border-radius: 8px; padding: 6px 8px; font-size: 12px; color: var(--muted); text-align: left; font-family: inherit; cursor: pointer; }
.qn-rail-x:hover { background: var(--card); color: var(--ink); }
.qn-rail-x.on { background: var(--card); border-style: solid; border-color: var(--accent-soft); color: var(--ink); font-weight: 600; }
.qn-rail-x .rx-n { margin-left: auto; font-size: 12px; font-weight: 400; color: var(--muted); }
@media (max-width: 860px) { .qn-rail { display: none; } }
</style>
