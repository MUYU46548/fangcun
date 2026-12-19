<!--
  规划控制面 v0.2 · 最小控制台（2026-12-19）

  只做三件事：给用户看当前下一步 / 摆出唯一一个待答问题或确认按钮 / 打开账本看行与红因。
  不是聊天框，不是第二份问卷，也不把内审明细铺满首屏。
-->
<template>
  <Card class="pc-console" data-planning-control-console>
    <div class="pc-head">
      <div class="pc-title-row">
        <h3 class="pc-title">规划控制台</h3>
        <Badge v-if="state && state.ok && state.exists" :variant="badgeVariant" data-planning-control-state>
          {{ badgeLabel }}
        </Badge>
        <Badge v-if="state && state.ok && state.exists" variant="neutral" data-planning-control-mode>
          {{ sessionScopeLabel }}
        </Badge>
      </div>
      <Button size="tool" variant="ghost" :disabled="loading" @click="reload">刷新</Button>
    </div>

    <div v-if="loading && !state" class="pc-muted">正在读规划控制面…</div>
    <div v-else-if="error" class="pc-error">{{ error }}</div>
    <template v-else-if="state && state.ok">
      <div v-if="!state.exists" class="pc-start" data-planning-control-start-block>
        <p class="pc-empty">还没有规划会话。先选规划范围，再点“开始规划”：方寸会在 DSH 里开一个规划会话并开第一回合；你只需要在这里点按钮，不用记任何命令。</p>
        <div class="pc-mode" data-planning-control-mode-picker>
          <Segmented v-model="planMode" :items="PLAN_MODES" />
          <Input v-if="planMode === 'targeted'" v-model="planFocus" data-planning-control-focus
            placeholder="只规划哪一块？例如：只规划记忆系统" />
          <span class="pc-hint">{{ planMode === 'targeted'
            ? '定向规划：只规划你写的这一块；产物仍是施工任务卡。'
            : '全项目规划：覆盖整个项目的未结范围；产物仍是施工任务卡。' }}</span>
        </div>
        <div class="pc-actions">
          <Button size="tool" variant="primary" data-planning-control-start
            :disabled="busy || (planMode === 'targeted' && !planFocus.trim())" @click="startPlanning">开始规划</Button>
        </div>
      </div>
      <template v-else>
        <div class="pc-next" data-planning-control-next>
          <span class="pc-step">{{ nextStepText }}</span>
          <span class="pc-meta">
            账本修订 {{ state.briefRevision ?? '?' }} · {{ rowCount }} 行
            <template v-if="state.session?.planningMode === 'targeted' && state.session?.planningFocus">
              · 范围：{{ state.session.planningFocus }}
            </template>
          </span>
        </div>

        <div v-if="state.nextAction === 'ask_user' && state.selectedQuestion" class="pc-question" data-planning-control-question>
          <div class="pc-q-row">
            <span class="pc-mono">{{ state.selectedQuestion.rowId }}</span>
            {{ state.selectedQuestion.question }}
          </div>
          <div class="pc-answer" data-planning-control-answer-block>
            <textarea
              v-model="answerText"
              class="pc-answer-input"
              rows="3"
              placeholder="写下你的回答（想做什么、为什么、验收线都行）"
              :disabled="busy"
              @keydown.ctrl.enter.prevent="submitAnswer"
            ></textarea>
            <div class="pc-actions">
              <Button size="tool" variant="primary" data-planning-control-answer
                :disabled="busy || !answerText.trim()" @click="submitAnswer">提交回答</Button>
              <span class="pc-hint">
                提交后这里会继续显示下一步；对话与推理由 DSH 在后台接续，不需要去敲命令。
                <template v-if="(state.openWants || 0) > 1">（还有 {{ (state.openWants || 0) - 1 }} 个问题排队）</template>
              </span>
            </div>
          </div>
        </div>

        <div v-if="state.nextAction === 'blocked'" class="pc-question pc-blocked" data-planning-control-blocked>
          <div class="pc-q-row">{{ state.session?.blockedReason || '规划会话被阻断' }}</div>
          <div class="pc-actions">
            <Button size="tool" variant="outline" :disabled="busy" @click="resume">恢复会话</Button>
          </div>
        </div>

        <div v-if="state.nextAction === 'await_confirm'" class="pc-confirm" data-planning-control-confirm-block>
          <div class="pc-hint">
            <span v-if="state.canConfirm">条件已满足：账本每行都有可核证据，也没有等你回答的问题。</span>
            <span v-else>还不能确认：还有 {{ state.blocking || 0 }} 行没过 / {{ state.openWants || 0 }} 个问题没答。</span>
          </div>
          <div class="pc-actions">
            <Button size="tool" variant="primary" :disabled="busy || !state.canConfirm" data-planning-control-confirm @click="confirm">
              确认
            </Button>
          </div>
        </div>

        <div v-if="state.nextAction === 'export'" class="pc-export" data-planning-control-export-block>
          <div class="pc-hint">
            <span v-if="state.session?.lastExport">
              已导出施工任务卡：{{ (state.session.lastExport.taskIds || []).join('、') || '（没有卡号）' }}
            </span>
            <span v-else>规划已确认，可以导出施工任务卡；导出只建任务卡，不自动批准决定 / 记忆。</span>
          </div>
          <div class="pc-actions">
            <Button size="tool" variant="primary" :disabled="busy" data-planning-control-export @click="exportNow">
              {{ state.session?.lastExport ? '再次导出（不会重复建卡）' : '导出施工卡' }}
            </Button>
          </div>
        </div>

        <div v-if="state.nextAction === 'delivery'" class="pc-delivery" data-planning-control-delivery-block>
          <div class="pc-hint">
            有待处理的执行回执：{{ state.session?.lastReceipt?.summary || state.session?.lastReceipt?.id || '' }}。
          </div>
        </div>

        <div v-if="needsContinue" class="pc-continue" data-planning-control-continue-block>
          <div class="pc-hint">{{ nextHint }}</div>
          <div class="pc-actions">
            <Button size="tool" variant="primary" data-planning-control-continue :disabled="busy" @click="continuePlanning">继续规划</Button>
          </div>
        </div>
        <div v-else-if="state.nextAction === 'await_round'" class="pc-hint" data-planning-control-hint>
          {{ nextHint }}
        </div>

        <div class="pc-actions pc-top-actions">
          <Button size="tool" variant="ghost" data-planning-control-ledger-toggle @click="ledgerOpen = !ledgerOpen">
            {{ ledgerOpen ? '收起账本' : '打开账本' }}
          </Button>
        </div>

        <div v-if="notice" class="pc-ok">{{ notice }}</div>

        <div v-if="ledgerOpen" class="pc-ledger" data-planning-control-ledger>
          <div v-if="!rows.length" class="pc-muted">账本还是空的。</div>
          <div
            v-for="row in rows"
            :key="row.id"
            class="pc-row"
            :class="'is-' + rowState(row.id)"
            :data-planning-control-row="row.id"
          >
            <div class="pc-row-main">
              <span class="pc-row-id">{{ row.id }}</span>
              <span class="pc-row-kind">{{ row.kind }}</span>
              <Badge :variant="stateBadgeVariant(rowState(row.id))">{{ stateLabel(rowState(row.id)) }}</Badge>
            </div>
            <div class="pc-row-text">{{ row.text }}</div>
            <div v-if="row.question" class="pc-row-sub">问题：{{ row.question }}</div>
            <div v-if="row.answer" class="pc-row-sub">回答：{{ row.answer }}</div>
            <div v-if="row.evidence && row.evidence.length" class="pc-row-sub">证据：{{ row.evidence.join(' ; ') }}</div>
            <div v-if="row.dependsOn && row.dependsOn.length" class="pc-row-sub">依赖：{{ row.dependsOn.join(' , ') }}</div>
            <div v-if="rowReasons(row.id).length" class="pc-row-red">未过原因：{{ rowReasons(row.id).join('；') }}</div>
            <div v-if="editingRowId === row.id" class="pc-edit">
              <Input v-model="editText" placeholder="只改这一行的文本" />
              <div class="pc-actions">
                <Button size="tool" variant="primary" :disabled="busy || !editText.trim()" @click="saveEdit(row.id)">保存</Button>
                <Button size="tool" variant="ghost" :disabled="busy" @click="cancelEdit">取消</Button>
              </div>
            </div>
            <div v-else class="pc-actions pc-row-actions">
              <Button size="tool" variant="ghost" :disabled="busy" @click="startEdit(row)">改文本</Button>
            </div>
          </div>
        </div>
      </template>
    </template>
    <div v-else class="pc-empty">控制台接口不可用（宿主 preload 未提供 planningControlState）。</div>
  </Card>
</template>

<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import Badge from '../ui/Badge.vue'
import Button from '../ui/Button.vue'
import Card from '../ui/Card.vue'
import Input from '../ui/Input.vue'
import Segmented from '../ui/Segmented.vue'

const props = defineProps<{ project: string }>()
const emit = defineEmits<{
  (e: 'notify', msg: string, kind?: 'success' | 'error' | 'info'): void
  (e: 'active', value: boolean): void
  (e: 'start', payload: { resume: boolean; mode?: 'targeted' | 'full'; focus?: string }): void
}>()

const state = ref<any>(null)
const loading = ref(false)
const error = ref('')
const notice = ref('')
const busy = ref(false)
const ledgerOpen = ref(false)
const editingRowId = ref('')
const editText = ref('')
const answerText = ref('')
const planMode = ref<'targeted' | 'full'>('full')
const planFocus = ref('')
const PLAN_MODES = [
  { id: 'full', label: '全项目规划' },
  { id: 'targeted', label: '定向规划' },
]

const api = () => (window as any).tegula

const NEXT_LABELS: Record<string, string> = {
  refresh_pack: '先刷新现状包',
  plan_round: '等 DSH 查（下一规划回合）',
  gate_round: '等 DSH 答门禁题',
  await_round: '回合进行中，等 DSH 提交',
  ask_user: '需要你定一件事',
  await_confirm: '可以确认',
  export: '导出施工卡',
  delivery: '回执待 DSH 处理',
  blocked: '卡住了',
}

const BADGE_LABELS: Record<string, string> = {
  refresh_pack: '需刷新',
  plan_round: '等 DSH 查',
  gate_round: '等门禁',
  await_round: '回合中',
  ask_user: '待你答',
  await_confirm: '可确认',
  export: '可导出',
  delivery: '待回执',
  blocked: '卡住了',
}

const NEXT_HINTS: Record<string, string> = {
  refresh_pack: '现状包需要刷新：点“继续规划”，DSH 会在规划会话里刷新现状包。',
  plan_round: '可以继续规划：点“继续规划”，DSH 会开下一回合。',
  gate_round: '有门禁题等 DSH 处理：点“继续规划”让它在规划会话里答门禁题。',
  await_round: 'DSH 正在后台做这一回合；完成后这里会自动刷新。',
  delivery: '有执行回执待处理：点“继续规划”让 DSH 跑 delivery 回合。',
}

const nextLabel = computed(() => NEXT_LABELS[String(state.value?.nextAction || '')] || String(state.value?.nextAction || '（未知）'))
const badgeLabel = computed(() => BADGE_LABELS[String(state.value?.nextAction || '')] || nextLabel.value)
const nextStepText = computed(() => '下一步：' + nextLabel.value)
const nextHint = computed(() => NEXT_HINTS[String(state.value?.nextAction || '')] || '')
const badgeVariant = computed(() => {
  const a = String(state.value?.nextAction || '')
  if (a === 'blocked') return 'revoked'
  if (a === 'await_confirm' || a === 'export') return 'ok'
  return 'neutral'
})
const rows = computed<any[]>(() => state.value?.session?.brief?.rows || [])
const rowCount = computed(() => rows.value.length)
const sessionScopeLabel = computed(() => state.value?.session?.planningMode === 'targeted' ? '定向规划' : '全项目规划')
const CONTINUE_ACTIONS = new Set(['refresh_pack', 'plan_round', 'gate_round', 'delivery'])
const needsContinue = computed(() => CONTINUE_ACTIONS.has(String(state.value?.nextAction || '')))

function rowState(id: string): string {
  const hit = (state.value?.rowStates || []).find((item: any) => String(item.id) === String(id))
  return String(hit?.state || 'valid')
}

function rowReasons(id: string): string[] {
  const hit = (state.value?.rowStates || []).find((item: any) => String(item.id) === String(id))
  return Array.isArray(hit?.reasons) ? hit.reasons : []
}

function stateLabel(s: string): string {
  if (s === 'valid') return '有效'
  if (s === 'guess') return '还没核'
  if (s === 'red') return '证据没过'
  if (s === 'waiting' || s === 'open') return '等你答'
  return s || '—'
}

function stateBadgeVariant(s: string): 'ok' | 'revoked' | 'merged' | 'neutral' {
  if (s === 'valid') return 'ok'
  if (s === 'red') return 'revoked'
  return 'neutral'
}

function errText(r: any): string {
  if (!r) return '没有收到回执'
  const errors = Array.isArray(r.errors) ? r.errors : []
  return errors.join('；') || String(r.error || '未知错误')
}

async function load(): Promise<void> {
  const tg = api()
  if (!tg || typeof tg.planningControlState !== 'function') {
    state.value = null
    error.value = ''
    emit('active', false)
    return
  }
  loading.value = true
  error.value = ''
  try {
    const r = await tg.planningControlState(props.project)
    if (!r || r.ok !== true) {
      state.value = null
      error.value = '读不到规划控制面：' + errText(r)
      emit('active', false)
    } else {
      state.value = r
      emit('active', r.exists === true)
    }
  } catch (e: any) {
    state.value = null
    error.value = '读不到规划控制面：' + String((e && e.message) || e)
    emit('active', false)
  } finally {
    loading.value = false
  }
}

async function reload(): Promise<void> {
  notice.value = ''
  ledgerOpen.value = false
  editingRowId.value = ''
  await load()
}

async function confirm(): Promise<void> {
  if (busy.value) return
  const tg = api()
  busy.value = true
  notice.value = ''
  try {
    const r = await tg.planningControlConfirm(props.project)
    if (!r || r.ok !== true) {
      notice.value = '确认失败：' + errText(r)
      emit('notify', notice.value, 'error')
      return
    }
    let msg = '已确认'
    if (r.nextAction === 'export' && typeof tg.planningControlExport === 'function') {
      const e = await tg.planningControlExport(props.project)
      if (e && e.ok === true) {
        msg += '，已导出任务卡：' + ((e.taskIds || []).join('、') || '（没有卡号）')
      } else {
        msg += '；导出失败：' + errText(e)
      }
    }
    notice.value = msg
    emit('notify', msg, 'success')
    await load()
  } catch (e: any) {
    notice.value = '确认失败：' + String((e && e.message) || e)
    emit('notify', notice.value, 'error')
  } finally {
    busy.value = false
  }
}

async function exportNow(): Promise<void> {
  if (busy.value) return
  const tg = api()
  busy.value = true
  notice.value = ''
  try {
    const r = await tg.planningControlExport(props.project)
    if (!r || r.ok !== true) {
      notice.value = '导出失败：' + errText(r)
      emit('notify', notice.value, 'error')
      return
    }
    notice.value = '已导出任务卡：' + ((r.taskIds || []).join('、') || '（没有卡号）') + (r.existed ? '（沿用上次导出的卡）' : '')
    emit('notify', notice.value, 'success')
    await load()
  } catch (e: any) {
    notice.value = '导出失败：' + String((e && e.message) || e)
    emit('notify', notice.value, 'error')
  } finally {
    busy.value = false
  }
}

async function resume(): Promise<void> {
  if (busy.value) return
  const tg = api()
  busy.value = true
  notice.value = ''
  try {
    const r = await tg.planningControlResume(props.project)
    if (!r || r.ok !== true) {
      notice.value = '恢复失败：' + errText(r)
      emit('notify', notice.value, 'error')
      return
    }
    notice.value = '已恢复规划会话'
    emit('notify', notice.value, 'success')
    await load()
  } catch (e: any) {
    notice.value = '恢复失败：' + String((e && e.message) || e)
    emit('notify', notice.value, 'error')
  } finally {
    busy.value = false
  }
}

function startPlanning(): void {
  if (busy.value) return
  const focus = planMode.value === 'targeted' ? planFocus.value.trim() : ''
  if (planMode.value === 'targeted' && !focus) return
  notice.value = ''
  emit('start', { resume: false, mode: planMode.value, focus })
}

async function submitAnswer(): Promise<void> {
  if (busy.value) return
  const q = state.value?.selectedQuestion
  const answer = answerText.value.trim()
  if (!q || !q.rowId) { notice.value = '现在没有待回答的问题'; return }
  if (!answer) return
  const tg = api()
  if (!tg || typeof tg.planningControlAnswer !== 'function') {
    notice.value = '这个版本的方寸还没有“提交回答”通道 —— 请更新后再试'
    emit('notify', notice.value, 'error')
    return
  }
  busy.value = true
  notice.value = ''
  try {
    const r = await tg.planningControlAnswer(props.project, String(q.rowId), answer)
    if (!r || r.ok !== true) {
      notice.value = '回答失败：' + errText(r)
      emit('notify', notice.value, 'error')
      return
    }
    answerText.value = ''
    if (r.wake && r.wake.ok === false) {
      notice.value = '回答已保存；让 DSH 继续的信号没写成：' + String(r.wake.error || '未知原因')
      emit('notify', notice.value, 'info')
    } else {
      notice.value = '已提交回答'
      emit('notify', notice.value, 'success')
    }
    await load()
  } catch (e: any) {
    notice.value = '回答失败：' + String((e && e.message) || e)
    emit('notify', notice.value, 'error')
  } finally {
    busy.value = false
  }
}

async function continuePlanning(): Promise<void> {
  if (busy.value) return
  const tg = api()
  if (!tg || typeof tg.planningControlContinue !== 'function') {
    notice.value = '这个版本的方寸还没有“继续规划”通道 —— 请更新后再试'
    emit('notify', notice.value, 'error')
    return
  }
  busy.value = true
  notice.value = ''
  try {
    const r = await tg.planningControlContinue(props.project)
    if (!r || r.ok !== true) {
      notice.value = '继续规划失败：' + errText(r)
      emit('notify', notice.value, 'error')
      return
    }
    notice.value = '已让 DSH 继续规划；完成后这里会自动刷新。'
    emit('notify', notice.value, 'success')
    await load()
  } catch (e: any) {
    notice.value = '继续规划失败：' + String((e && e.message) || e)
    emit('notify', notice.value, 'error')
  } finally {
    busy.value = false
  }
}

function startEdit(row: any): void {
  editingRowId.value = String(row.id)
  editText.value = String(row.text || '')
}

function cancelEdit(): void {
  editingRowId.value = ''
  editText.value = ''
}

async function saveEdit(rowId: string): Promise<void> {
  if (busy.value) return
  const tg = api()
  busy.value = true
  notice.value = ''
  try {
    const r = await tg.planningControlEdit(props.project, { id: rowId, text: editText.value })
    if (!r || r.ok !== true) {
      notice.value = '改行失败：' + errText(r)
      emit('notify', notice.value, 'error')
      return
    }
    notice.value = '已改行：' + rowId
    emit('notify', notice.value, 'success')
    editingRowId.value = ''
    editText.value = ''
    await load()
  } catch (e: any) {
    notice.value = '改行失败：' + String((e && e.message) || e)
    emit('notify', notice.value, 'error')
  } finally {
    busy.value = false
  }
}

let pollTimer: any = null
onMounted(() => {
  void load()
  // DSH 在后台做完本回合后，方寸这页要自己跟上；用户不需要记住去点刷新。
  pollTimer = setInterval(() => {
    if (busy.value || loading.value) return
    if (typeof document !== 'undefined' && document.hidden) return
    void load()
  }, 4000)
})
onUnmounted(() => { if (pollTimer) clearInterval(pollTimer) })
watch(() => props.project, () => {
  ledgerOpen.value = false
  editingRowId.value = ''
  answerText.value = ''
  notice.value = ''
  void load()
})
</script>

<style scoped>
.pc-console {
  padding: 12px;
  margin: 0 0 16px;
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.pc-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
.pc-title-row { display: flex; align-items: center; gap: 8px; min-width: 0; }
.pc-title { margin: 0; font-size: 14px; font-weight: 600; color: var(--ui-foreground); }
.pc-next { display: flex; align-items: baseline; justify-content: space-between; gap: 12px; flex-wrap: wrap; }
.pc-step { font-size: 13px; font-weight: 600; color: var(--ui-foreground); }
.pc-meta { font-size: 12px; color: var(--ui-muted-foreground); }
.pc-muted, .pc-empty { font-size: 13px; color: var(--ui-muted-foreground); }
.pc-empty { line-height: 1.6; }
.pc-error, .pc-row-red { font-size: 12px; color: var(--ui-destructive); }
.pc-ok { font-size: 12px; color: var(--ui-success); }
.pc-question, .pc-confirm, .pc-export, .pc-delivery {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 12px;
  border: 1px solid var(--ui-border);
  border-radius: 8px;
  background: var(--ui-muted);
}
.pc-start, .pc-answer, .pc-continue, .pc-mode {
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.pc-start { padding: 12px; border: 1px dashed var(--ui-border); border-radius: 8px; }
.pc-start p { margin: 0; }
.pc-answer-input {
  width: 100%;
  box-sizing: border-box;
  min-height: 72px;
  padding: 8px 10px;
  border: 1px solid var(--ui-border);
  border-radius: 8px;
  background: var(--ui-card);
  color: var(--ui-foreground);
  font: inherit;
  font-size: 13px;
  line-height: 1.6;
  resize: vertical;
}
.pc-answer-input:focus-visible { outline: 2px solid var(--ui-primary); outline-offset: 1px; }
.pc-blocked { border-color: var(--ui-destructive); }
.pc-q-row { font-size: 13px; line-height: 1.6; color: var(--ui-foreground); word-break: break-word; }
.pc-hint { font-size: 12px; line-height: 1.6; color: var(--ui-muted-foreground); }
.pc-mono, .pc-hint code, .pc-empty code {
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  font-size: 12px;
}
.pc-mono {
  display: inline-block;
  margin-right: 4px;
  padding: 0 4px;
  border-radius: 4px;
  background: var(--ui-card);
  color: var(--ui-foreground);
}
.pc-actions { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.pc-top-actions { padding-top: 4px; }
.pc-ledger { display: flex; flex-direction: column; gap: 8px; padding-top: 8px; border-top: 1px solid var(--ui-border); }
.pc-row { display: flex; flex-direction: column; gap: 4px; padding: 8px 12px; border: 1px solid var(--ui-border); border-radius: 8px; background: var(--ui-card); }
.pc-row.is-red { border-color: var(--ui-destructive); }
.pc-row-main { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.pc-row-id { font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 12px; color: var(--ui-foreground); }
.pc-row-kind { font-size: 12px; color: var(--ui-muted-foreground); }
.pc-row-text { font-size: 13px; line-height: 1.6; color: var(--ui-foreground); word-break: break-word; }
.pc-row-sub { font-size: 12px; line-height: 1.6; color: var(--ui-muted-foreground); word-break: break-word; }
.pc-row-actions { padding-top: 4px; }
.pc-edit { display: flex; flex-direction: column; gap: 8px; padding-top: 4px; }
</style>
