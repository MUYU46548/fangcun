<script setup lang="ts">
import { X } from 'lucide-vue-next'
/**
 * 根基拷问卷弹窗（2026-11-28 · 问卷出口重构第三件）
 *
 * 只做两件事：把方寸从项目数据生成的 5 问摆出来；复制 / 派给 DSH 去答。
 * 答案不在这里收 —— 必须带证据落 `decision_propose` 待审批，聊天里答了等于没答。
 */
import { onMounted, ref } from 'vue'
import { renderBody } from '../markdown'
import Button from './ui/Button.vue'

const props = defineProps<{ project: string; projectName?: string }>()
const emit = defineEmits<{ (e: 'close'): void; (e: 'toast', msg: string, kind?: 'info' | 'success' | 'error'): void }>()

const loading = ref(true)
const error = ref('')
const markdown = ref('')
const aiMsg = ref('')
const copying = ref(false)

async function load(): Promise<void> {
  loading.value = true
  error.value = ''
  try {
    const r: any = await window.tegula.interrogateProject(props.project)
    if (!r || r.ok === false) {
      error.value = String(r?.error || '生成拷问卷失败')
      return
    }
    markdown.value = String(r.markdown || '')
  } catch (e: any) {
    error.value = '生成拷问卷失败：' + (e?.message || e)
  } finally {
    loading.value = false
  }
}

async function copyMd(): Promise<void> {
  if (!markdown.value) return
  copying.value = true
  try {
    const r: any = await window.tegula.clipboardWriteText(markdown.value)
    if (r?.ok === false) emit('toast', '复制失败：' + (r?.error || '未知原因'), 'error')
    else emit('toast', '拷问卷已复制，可以贴给任意 agent', 'success')
  } catch (e: any) {
    emit('toast', '复制失败：' + (e?.message || e), 'error')
  } finally {
    copying.value = false
  }
}

/** 派给 DSH 回答；答案要求带证据、落 decision_propose，不许聊天里答 */
async function askDsh(): Promise<void> {
  if (!markdown.value) return
  const prompt = [
    `你在为项目「${props.project}」做根基拷问。下面 5 题由方寸从项目数据生成，每题都引用了具体卡/决策。`,
    '逐条回答，必须带证据：文件:行 / 卡 id / 用户原话；拿不准写“不知道”，不许编。',
    '答案用 decision_propose 落成「待审批」决策（每题一条或合并成合理条数），不要在聊天里只回一段话。',
    '',
    markdown.value,
  ].join('\n')
  try {
    const r: any = await window.tegula.dispatchMessageDsh(props.project, 'work', prompt)
    if (r && r.ok === false) {
      aiMsg.value = '派单失败：' + (r.error || '未知原因') + '。可以点「复制 md」自己贴给 DSH。'
      return
    }
    aiMsg.value = '已派给 DSH。它答完会用 decision_propose 落待审批；DSH 通常要十几分钟，不用等在这里。'
  } catch (e: any) {
    aiMsg.value = '派单失败：' + (e?.message || e) + '。可以点「复制 md」自己贴给 DSH。'
  }
}

onMounted(load)
</script>

<template>
  <div class="overlay" @mousedown.self="emit('close')">
    <div class="task-modal flex max-h-[90vh] w-[880px] max-w-[calc(100vw-48px)] flex-col overflow-hidden rounded-[20px] border border-[var(--ui-border)] bg-[var(--ui-card)]">
      <div class="flex items-start gap-3 border-b border-[var(--ui-border)] px-6 py-4">
        <div class="min-w-0">
          <h2 class="m-0 text-[19px] font-bold">根基拷问 · {{ projectName || project }}</h2>
          <div class="mt-1 text-[12.5px] text-[var(--ui-muted-foreground)]">
            从方针卡 / 有效决策 / 未完成卡生成，每题都点具体证据；答案必须带证据落「待审批决策」。
          </div>
        </div>
        <span class="flex-1"></span>
        <Button variant="ghost" size="tool" title="关闭" @click="emit('close')"><X :size="16" aria-hidden="true" /></Button>
      </div>

      <div class="min-h-[260px] flex-1 overflow-auto px-6 py-4">
        <div v-if="loading" class="py-12 text-center text-[13px] text-[var(--ui-muted-foreground)]">正在读项目数据、生成拷问卷…</div>
        <div v-else-if="error" class="rounded-lg border border-[var(--ui-border)] bg-[var(--badge-revoked-bg)] px-3 py-2 text-[12.5px] text-[var(--badge-revoked-fg)]">
          {{ error }}
        </div>
        <div v-else class="root-iq-md markdown text-[13px] leading-[1.65]" v-html="renderBody(markdown)"></div>
      </div>

      <div v-if="aiMsg" class="border-t border-[var(--ui-border)] bg-[var(--ui-muted)] px-6 py-2 text-[12px] leading-[1.55] text-[var(--ui-muted-foreground)]">
        {{ aiMsg }}
      </div>

      <div class="flex flex-wrap items-center gap-2 border-t border-[var(--ui-border)] px-6 py-3">
        <span class="text-[11.5px] text-[var(--ui-muted-foreground)]">这不是通用模板；题目引用了你的卡和决策。</span>
        <span class="flex-1"></span>
        <Button variant="ghost" size="md" :disabled="copying || !markdown" @click="copyMd">复制 md</Button>
      <Button variant="primary" size="md" cost data-root="ask-dsh" :disabled="loading || !markdown" @click="askDsh">派给 DSH 回答</Button>
        <Button variant="ghost" size="md" @click="emit('close')">关闭</Button>
      </div>
    </div>
  </div>
</template>
