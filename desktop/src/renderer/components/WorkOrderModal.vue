<script setup lang="ts">
import { Check, Plus, X } from 'lucide-vue-next'
/**
 * 开施工单弹窗（2026-11-28 · 问卷 S1–S5 全 A / Q1 B+C）
 *
 * B = 决策/出卷时 AI 已预写好「交付物 + 判据」，这里直接带出（`draft`）；
 * C = 没草稿时点「AI 起草」派给 DSH（它要十几分钟起步），回来重新打开就能看到。
 *
 * 刻意不做：不在开单表单里替 agent 答开工拷问（那是执行前的一步）；
 * 也不把交付物/判据留空硬让用户从零写 —— 没草稿时明说“还没有 AI 草稿”，并给 C 按钮。
 */
import { computed, ref } from 'vue'
import {
  WORK_STATE_LABELS,
  defaultWorkTitle,
  normalizeCriteria,
  validateWorkOrder,
  type WorkCriterion,
  type WorkDraft,
  type WorkState,
} from '../../shared/decisionWork'
import Button from './ui/Button.vue'
import Card from './ui/Card.vue'
import Input from './ui/Input.vue'

interface DecisionLite {
  id: string
  内容?: string
  项目?: string
  work?: { state: WorkState; cardIds: string[] }
  draft?: WorkDraft | null
}

const props = defineProps<{ decisions: DecisionLite[] }>()
const emit = defineEmits<{
  (e: 'close'): void
  (e: 'created', msg: string): void
}>()

const first = props.decisions[0]
const draft = first?.draft || null
const title = ref(draft?.title || defaultWorkTitle(props.decisions))
// 2026-11-29（A）：没有 AI 草稿时**用决策原文预填交付物**，人只改一句。
// 之前这里是空串 → 交付物/判据全空 → 「开单」灰着 → 只能去点「AI 起草」（十几分钟），
// 实际结果是直接放弃开单。判据允许空着（卡上标「待补」，开工前必须补）。
const deliverable = ref(draft?.deliverable || String((first as any)?.内容 || '').trim())
const criteria = ref<WorkCriterion[]>(
  draft?.criteria?.length ? draft.criteria.map((c) => ({ ...c })) : [{ kind: 'cmd', value: '' }],
)
const owner = ref(draft?.owner || 'DSH（派单执行）')
const priority = ref(draft?.priority || '中')
const busy = ref(false)
const error = ref('')
const aiMsg = ref('')
const copying = ref(false)

const hasDraft = computed(() => !!(draft?.deliverable && draft?.criteria?.length))
const project = computed(() => String(first?.项目 || '').trim())
const decisionIds = computed(() => props.decisions.map((d) => d.id))
const valid = computed(() =>
  validateWorkOrder({
    decisionIds: decisionIds.value,
    title: title.value,
    deliverable: deliverable.value,
    criteria: criteria.value,
  }),
)
const canSubmit = computed(() => !valid.value)
const previewCriteria = computed(() => normalizeCriteria(criteria.value))

function addCriterion(): void {
  criteria.value.push({ kind: 'cmd', value: '' })
}
function removeCriterion(i: number): void {
  if (criteria.value.length <= 1) return
  criteria.value.splice(i, 1)
}

/** C 的派单指令：让 DSH 直接跑 CLI 写草稿（不建卡、不改 decisions.md） */
function buildAiPrompt(): string {
  const ids = decisionIds.value.join(', ')
  const lines = [
    `为决策 ${ids} 预写施工单草稿（方寸「开施工单」的 B 路径）。`,
    '先读 task-data/decisions.md 里这几条，再按下面的格式用 CLI 写草稿；不要建任务卡，不要改 decisions.md。',
    '',
    '命令模板：',
    `python tegula.py workorder-draft --decisions "${ids}" --title "..." --deliverable "一句话说清做完什么样" --criterion "cmd: ..." --criterion "file: ..."`,
    '',
    '要求：交付物一句话、可验收；判据至少一条，必须是 cmd: / file: / str: / num: 开头；写完回一句“草稿已写”。',
  ]
  return lines.join('\n')
}

async function copyPrompt(): Promise<void> {
  copying.value = true
  try {
    const r: any = await window.tegula.clipboardWriteText(buildAiPrompt())
    aiMsg.value = r?.ok === false ? '复制失败：' + (r?.error || '未知原因') : '派单指令已复制，可以贴给 DSH。'
  } catch (e: any) {
    aiMsg.value = '复制失败：' + (e?.message || e)
  } finally {
    copying.value = false
  }
}

async function askAi(): Promise<void> {
  if (!project.value) {
    aiMsg.value = '这张决策没有项目，没法派单；先补项目再起草。'
    return
  }
  try {
    const r: any = await window.tegula.dispatchMessageDsh(project.value, 'work', buildAiPrompt())
    if (r && r.ok === false) {
      aiMsg.value = '派单失败：' + (r.error || '未知原因') + '。可以点“复制指令”自己贴给 DSH。'
      return
    }
    aiMsg.value = '已派给 DSH。它写好草稿后，关掉本弹窗再点「开施工单」就能看到（DSH 通常要十几分钟，不用等在这里）。'
  } catch (e: any) {
    aiMsg.value = '派单失败：' + (e?.message || e) + '。可以点“复制指令”自己贴给 DSH。'
  }
}

async function submit(): Promise<void> {
  error.value = valid.value
  if (error.value) return
  busy.value = true
  try {
    const r: any = await window.tegula.decisionOpenTask({
      decisionIds: decisionIds.value,
      title: title.value,
      deliverable: deliverable.value,
      criteria: previewCriteria.value,
      owner: owner.value,
      priority: priority.value,
    })
    if (r?.ok) {
      emit('created', r.message || '已开施工单')
      emit('close')
    } else {
      error.value = r?.error || '开单失败'
    }
  } catch (e: any) {
    error.value = '开单异常：' + (e?.message || e)
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <div class="overlay" @mousedown.self="emit('close')">
    <div data-wo-modal class="task-modal flex max-h-[90vh] w-[1080px] max-w-[calc(100vw-48px)] flex-col overflow-hidden rounded-[20px] border border-[var(--ui-border)] bg-[var(--ui-card)]">
      <div class="flex items-start gap-3 border-b border-[var(--ui-border)] px-6 py-4">
        <div class="min-w-0">
          <h2 class="m-0 text-[20px] font-bold">开施工单</h2>
          <div class="mt-1 text-[12.5px] text-[var(--ui-muted-foreground)]">
            AI 先起草，你只改不对的地方；交付物必填，判据可以留空（执行 agent 开工前必须补）。
          </div>
        </div>
        <span class="flex-1"></span>
        <Button variant="ghost" size="tool" title="关闭" @click="emit('close')"><X :size="16" aria-hidden="true" /></Button>
      </div>

      <div class="grid flex-1 grid-cols-1 overflow-hidden lg:grid-cols-[minmax(0,1fr)_360px]">
        <div class="min-w-0 overflow-auto px-6 py-4">
          <div class="mb-3 flex flex-wrap items-center gap-1.5">
            <span
              v-for="d in decisions"
              :key="d.id"
              class="inline-flex items-center gap-1 rounded-lg border border-[var(--ui-ring)] bg-[var(--ui-muted)] px-2 py-1 text-[12px] text-[var(--ui-foreground)]"
            >
              <b>{{ d.id }}</b><span class="max-w-[180px] truncate">{{ d.内容 }}</span>
            </span>
            <span class="flex-1"></span>
            <span v-if="hasDraft" class="text-[11.5px] font-semibold text-[var(--ui-primary)]">AI 已预写</span>
        <Button v-if="hasDraft" variant="ghost" size="sm" cost :disabled="busy" @click="askAi">重新起草</Button>
          </div>

          <div v-if="aiMsg" class="mb-3 rounded-lg border border-[var(--ui-border)] bg-[var(--ui-muted)] px-3 py-2 text-[12px] leading-[1.55]">
            {{ aiMsg }}
            <Button variant="ghost" size="sm" :disabled="copying" @click="copyPrompt">复制指令</Button>
          </div>

          <div class="tf-field mb-3">
            <label>标题</label>
            <Input v-model="title" placeholder="这张施工单叫什么" />
          </div>

          <div class="tf-field mb-3">
            <label>交付物 <span class="text-[var(--ui-destructive)]">必填</span></label>
            <textarea
              v-model="deliverable"
              data-wo="deliverable"
              rows="3"
              class="w-full resize-y rounded-[var(--btn-r)] border border-[var(--ui-input)] bg-[var(--ui-card)] px-3 py-2 font-[inherit] text-[14px] leading-[1.6] text-[var(--ui-foreground)] outline-none hover:border-[var(--ui-ring)] focus-visible:border-[var(--ui-ring)]"
              placeholder="一句话：做完什么样。AI 有草稿就会带出来；没有就点下面的『AI 起草』。"
            ></textarea>
            <div v-if="!hasDraft" class="mt-1.5 flex flex-wrap items-center gap-2 text-[12px] text-[var(--ui-muted-foreground)]">
              <span>还没有 AI 草稿也能开：交付物已按决策原文填好，改一句就行。</span>
        <Button variant="outline" size="sm" cost :disabled="busy" @click="askAi">AI 起草</Button>
              <Button variant="ghost" size="sm" :disabled="copying" @click="copyPrompt">复制指令</Button>
            </div>
          </div>

          <div class="tf-field mb-2">
            <label>验收判据 <span class="text-[var(--ui-destructive)]">至少 1 条</span></label>
            <div
              v-for="(c, i) in criteria"
              :key="'c-' + i"
              class="mb-1.5 flex items-center gap-1.5"
            >
              <select
                v-model="c.kind"
                class="!w-auto h-[36px] flex-none cursor-pointer rounded-[var(--btn-r)] border border-[var(--ui-input)] bg-[var(--ui-card)] px-2 text-[12.5px] font-semibold text-[var(--ui-foreground)]"
              >
                <option value="cmd">cmd:</option>
                <option value="file">file:</option>
                <option value="str">str:</option>
                <option value="num">num:</option>
              </select>
              <Input v-model="c.value" data-wo="criterion" class="min-w-0 flex-1" placeholder="命令 / 文件路径 / 字符串 / 数值条件" />
              <Button variant="ghost" size="sm" :disabled="criteria.length <= 1" title="删掉这条判据" @click="removeCriterion(i)"><X :size="16" aria-hidden="true" /></Button>
            </div>
            <Button variant="ghost" size="sm" @click="addCriterion"><Plus :size="14" aria-hidden="true" /> 加一条判据</Button>
            <div class="mt-1 text-[11.5px] text-[var(--ui-muted-foreground)]">
              判据是给机器跑的，你看不懂没关系；你只需要看交付物是不是你要的。
            </div>
            <div class="mt-1 text-[11.5px] text-[var(--ui-muted-foreground)]">
              可以留空：卡上会标「验收判据（待补）」，执行 agent 开工前必须补一条 —— 这一条在你点「开单」之后的执行方手上。
            </div>
          </div>

          <div class="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div class="tf-field">
              <label>谁做</label>
              <Input v-model="owner" placeholder="DSH（派单执行）" />
            </div>
            <div class="tf-field">
              <label>优先级</label>
              <select
                v-model="priority"
                class="h-[var(--btn-h)] w-full cursor-pointer rounded-[var(--btn-r)] border border-[var(--ui-input)] bg-[var(--ui-card)] px-2.5 text-[13px] text-[var(--ui-foreground)]"
              >
                <option>高</option><option>中</option><option>低</option>
              </select>
            </div>
          </div>

          <div class="mt-3 text-[11.5px] leading-[1.55] text-[var(--ui-muted-foreground)]">
            开单后：决策页显示“施工中”；卡进看板“待办”。执行 agent 要先写 6 答开工拷问，才能把卡挪进“进行中”。
          </div>
        </div>

        <aside class="border-t border-[var(--ui-border)] bg-[var(--ui-muted)] px-4 py-4 lg:border-l lg:border-t-0">
          <div class="mb-2 text-[11.5px] font-bold tracking-[0.4px] text-[var(--ui-muted-foreground)]">这张卡会是什么样</div>
          <Card class="px-3.5 py-3">
            <div class="text-[14px] font-bold leading-[1.45]">{{ title || '（还没写标题）' }}</div>
            <div class="mt-0.5 text-[11.5px] text-[var(--ui-muted-foreground)]">
              {{ project || '未归属项目' }} · {{ priority }} · {{ owner || '未指派' }}
            </div>
            <div class="mt-2 text-[11px] font-bold text-[var(--ui-muted-foreground)]">决策</div>
            <div class="text-[12px] leading-[1.6]">
              <div v-for="d in decisions" :key="'p-' + d.id"><code>{{ d.id }}</code> {{ d.内容 }}</div>
            </div>
            <div class="mt-2 text-[11px] font-bold text-[var(--ui-muted-foreground)]">交付物</div>
            <div class="whitespace-pre-line text-[12.5px] leading-[1.55]">{{ deliverable || '（还没写）' }}</div>
            <div class="mt-2 text-[11px] font-bold text-[var(--ui-muted-foreground)]">验收判据</div>
            <div class="text-[12px] leading-[1.7]">
              <div v-for="(c, i) in previewCriteria" :key="'pc-' + i">
                <code>{{ c.kind }}:</code> {{ c.value }}
              </div>
              <div v-if="!previewCriteria.length" class="text-[var(--ui-muted-foreground)]">（还没有判据）</div>
            </div>
            <div class="mt-2 rounded-lg bg-[var(--badge-merged-bg)] px-2 py-1.5 text-[11.5px] leading-[1.5] text-[var(--badge-merged-fg)]">
              开工拷问：待执行 agent 答（证据 / 最小改动 / 完成判据 / 反例 / 替代方案 / 参照对象）
            </div>
            <div class="mt-2 flex items-center gap-2">
              <span class="rounded-full bg-[var(--ui-muted)] px-2 py-0.5 text-[11px] font-semibold">看板 · 待办</span>
              <span class="text-[11px] text-[var(--ui-muted-foreground)]">开单即落到这里</span>
            </div>
          </Card>
          <div class="mt-3 text-[11.5px] leading-[1.55] text-[var(--ui-muted-foreground)]">
            这张卡没有「开工拷问」也能建，但执行方进不了「进行中」——那是执行前的一步，不塞进开单表单。
          </div>
          <div class="mt-2 text-[11.5px] leading-[1.55] text-[var(--ui-muted-foreground)]">
            开单后决策状态：{{ WORK_STATE_LABELS[(decisions[0]?.work?.state || 'none') as WorkState] }} 转为施工中
          </div>
        </aside>
      </div>

      <div class="flex flex-wrap items-center gap-2 border-t border-[var(--ui-border)] px-6 py-3">
        <span v-if="error" class="text-[12px] font-semibold text-[var(--ui-destructive)]">{{ error }}</span>
        <span v-else-if="canSubmit" class="text-[12px] font-semibold text-[var(--ok-text)]"><Check :size="14" aria-hidden="true" /> 可开单：交付物已写（判据可空，执行方开工前补）</span>
        <span v-else class="text-[12px] text-[var(--ui-muted-foreground)]">还差：{{ valid }}</span>
        <span class="flex-1"></span>
        <Button variant="ghost" size="md" :disabled="busy" @click="emit('close')">取消</Button>
        <Button variant="primary" size="md" data-dec="open-submit" data-wo="submit" :disabled="busy || !canSubmit" @click="submit">
          {{ busy ? '开单中…' : '开单' }}
        </Button>
      </div>
    </div>
  </div>
</template>

<style scoped>
/*
 * 问卷 S5 验收线（2026-11-28 批准）：
 *   「开单弹窗里交付物/判据的输入字号小于 14px、标签小于 13px，算违约。」
 * 全局 `.task-modal .tf-field label|input` 是 12px / 13px，那是别的表单的口径；
 * 这一处按 S5 抬到 13 / 14 —— 只作用在本弹窗（`.wo-modal`），不动全局。
 * 右侧「这张卡会是什么样」是**卡片预览**，按看板卡样式（11px 小标签）不在这里抬。
 */
[data-wo-modal] :deep(.tf-field label) {
  font-size: 14px;
}
[data-wo-modal] :deep(.tf-field input),
[data-wo-modal] :deep(.tf-field select),
[data-wo-modal] :deep(.tf-field textarea) {
  font-size: 14px;
}
</style>
