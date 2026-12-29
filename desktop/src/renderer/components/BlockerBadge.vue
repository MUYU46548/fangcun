<!--
  卡面阻塞角标（2026-12-25 · 筹划 sh-20261223-20lqur）。

  标题旁只露一个数量角标；点开才列出“在等谁 + 出处”，每条可判“此项无效”。
  数据由父组件一次取好（blockersCards），这里只负责显示与收集意图，不自己读盘。
-->
<template>
  <span v-if="entries.length" class="blk-badge-wrap" @click.stop>
    <button
      ref="btn"
      type="button"
      class="blk-badge"
      :aria-expanded="open"
      :aria-label="'在等 ' + entries.length + ' 件事'"
      :title="'在等 ' + entries.length + ' 件事 —— 点开看是谁、出处，并判定“此项无效”'"
      :data-blk-badge="cardId"
      @click.stop="toggle"
    >阻塞 {{ entries.length }}</button>
    <Teleport to="body">
      <div
        v-if="open"
        class="blk-pop"
        :style="popStyle"
        role="dialog"
        aria-label="在等谁"
        :data-blk-pop="cardId"
        @click.stop
      >
        <div class="blk-pop-head">在等谁 · {{ entries.length }} 条</div>
        <div class="blk-pop-list">
          <div v-for="e in entries" :key="e.key" class="blk-pop-row" :data-blk-entry="e.key">
            <div class="blk-pop-main">
              <button
                v-if="e.kind === 'task' && e.blockerId"
                type="button"
                class="blk-pop-target"
                :title="'打开这一张：' + e.target"
                @click="openTask(e)"
              >{{ e.target }}</button>
              <span v-else class="blk-pop-target is-static">{{ e.target }}</span>
              <span class="blk-pop-kind">{{ e.targetKind }}</span>
              <span v-if="e.status" class="blk-pop-status">{{ e.status }}</span>
            </div>
            <div v-if="e.source" class="blk-pop-source" :data-blk-source="e.key">出处：{{ e.source }}</div>
            <div class="blk-pop-acts">
              <button
                type="button"
                class="blk-pop-not"
                :data-blk-not="e.key"
                title="判定此项为无效阻塞：撤掉这一条并留痕"
                @click="notThis(e)"
              >此项无效</button>
            </div>
          </div>
        </div>
      </div>
    </Teleport>
  </span>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, ref } from 'vue'

export interface BlockerBadgeEntry {
  key: string
  kind: 'task' | 'flag'
  blockerId?: string
  flagId?: string
  target: string
  targetKind: string
  status?: string
  source: string
}

const props = defineProps<{
  cardId: string
  entries: BlockerBadgeEntry[]
}>()
const emit = defineEmits<{
  (e: 'not', entry: BlockerBadgeEntry): void
  (e: 'open-task', id: string): void
}>()

const open = ref(false)
const btn = ref<HTMLElement | null>(null)
const pos = ref({ top: 0, left: 0 })

const entries = computed(() => (Array.isArray(props.entries) ? props.entries : []))
const popStyle = computed(() => ({
  top: `${pos.value.top}px`,
  left: `${pos.value.left}px`,
}))

function onDocClick(): void { close() }
function onDocKey(e: KeyboardEvent): void { if (e.key === 'Escape') close() }
function bind(): void {
  if (typeof document === 'undefined') return
  document.addEventListener('mousedown', onDocClick)
  document.addEventListener('keydown', onDocKey)
}
function unbind(): void {
  if (typeof document === 'undefined') return
  document.removeEventListener('mousedown', onDocClick)
  document.removeEventListener('keydown', onDocKey)
}
function close(): void {
  if (!open.value) return
  open.value = false
  unbind()
}
function toggle(): void {
  if (open.value) { close(); return }
  const el = btn.value
  if (el && typeof el.getBoundingClientRect === 'function') {
    const r = el.getBoundingClientRect()
    const w = 320
    const maxLeft = typeof window !== 'undefined' ? Math.max(8, window.innerWidth - w - 12) : 8
    pos.value = {
      top: Math.max(8, r.bottom + 6),
      left: Math.max(8, Math.min(r.left, maxLeft)),
    }
  }
  open.value = true
  bind()
}
function notThis(e: BlockerBadgeEntry): void {
  emit('not', e)
  close()
}
function openTask(e: BlockerBadgeEntry): void {
  if (!e.blockerId) return
  emit('open-task', e.blockerId)
  close()
}
onBeforeUnmount(unbind)
</script>

<style scoped>
.blk-badge-wrap {
  display: inline-flex;
  align-items: center;
  flex: 0 0 auto;
  margin-left: 6px;
  vertical-align: middle;
}

.blk-badge {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-height: 28px;
  padding: 0 8px;
  border: 1px solid var(--warning-line, var(--ui-border));
  border-radius: 999px;
  background: var(--warning-soft, var(--tint-3));
  color: var(--warn-text, var(--ui-foreground));
  font: inherit;
  font-size: 12px;
  font-weight: 600;
  line-height: 1;
  white-space: nowrap;
  cursor: pointer;
}

.blk-badge:hover {
  border-color: var(--ui-primary);
}

.blk-badge:focus-visible {
  outline: 2px solid var(--ui-primary);
  outline-offset: 2px;
}

.blk-pop {
  position: fixed;
  z-index: 9999;
  width: min(320px, calc(100vw - 16px));
  max-height: min(360px, calc(100vh - 24px));
  overflow: auto;
  box-sizing: border-box;
  padding: 10px 12px;
  border: 1px solid var(--ui-border);
  border-radius: 10px;
  background: var(--ui-card);
  color: var(--ui-foreground);
  box-shadow: 0 8px 24px rgba(0, 0, 0, 0.18);
  text-align: left;
  cursor: default;
}

.blk-pop-head {
  margin-bottom: 8px;
  color: var(--ui-foreground);
  font-size: 14px;
  font-weight: 700;
}

.blk-pop-list {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.blk-pop-row {
  padding: 8px 0;
  border-top: 1px solid var(--ui-border);
}

.blk-pop-row:first-child {
  border-top: 0;
  padding-top: 0;
}

.blk-pop-main {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
}

.blk-pop-target {
  padding: 0;
  border: 0;
  background: transparent;
  color: var(--ui-primary);
  font: inherit;
  font-size: 14px;
  font-weight: 600;
  line-height: 1.5;
  text-align: left;
  cursor: pointer;
}

.blk-pop-target.is-static {
  color: var(--ui-foreground);
  cursor: default;
}

.blk-pop-target:focus-visible,
.blk-pop-not:focus-visible {
  outline: 2px solid var(--ui-primary);
  outline-offset: 2px;
}

.blk-pop-kind,
.blk-pop-status {
  padding: 0 6px;
  border-radius: 999px;
  background: var(--tint-3);
  color: var(--ui-muted-foreground);
  font-size: 12px;
  line-height: 1.6;
}

.blk-pop-source {
  margin-top: 4px;
  color: var(--ui-muted-foreground);
  font-size: 12px;
  line-height: 1.6;
  word-break: break-word;
}

.blk-pop-acts {
  display: flex;
  justify-content: flex-end;
  margin-top: 6px;
}

.blk-pop-not {
  min-height: 28px;
  padding: 0 10px;
  border: 1px solid var(--ui-border);
  border-radius: 8px;
  background: var(--ui-card);
  color: var(--danger-text, var(--ui-foreground));
  font: inherit;
  font-size: 12px;
  line-height: 1;
  cursor: pointer;
}

.blk-pop-not:hover {
  border-color: var(--danger-text, var(--ui-primary));
}
</style>
