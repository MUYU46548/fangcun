<!--
  需求开工访谈（2026-12-19 晚：从旧规划页“需求”页签里提出来，留在新规划页上）

  需求是规划与问卷的根：成功标准 / 最小成品 / 机检 / 人检 / 不做 / 预算 / 来源 + 问题池。
  读写走既有 requirements:* 通道；旧规划页退场时这块不能跟着消失。
-->
<template>
  <Card class="ri-card" data-planning-requirements>
    <div class="ri-head">
      <div class="ri-title">需求开工访谈 <span class="ri-muted">{{ doc?.relPath || 'task-data/需求/' + project + '.md' }}</span></div>
      <div class="ri-head-right">
        <b v-if="doc" class="ri-state" :class="ready ? 'is-ok' : 'is-warn'">{{ ready ? '需求就绪' : '需求待补' }}</b>
        <span v-if="doc" class="ri-muted"> · 未决问题 {{ (doc.questions || []).length }} 条<template v-if="(doc.duplicates || []).length"> · 重复 {{ doc.duplicates.length }} 组</template></span>
        <Button v-if="doc?.exists" size="tool" variant="ghost" data-req-open @click="openFile">打开需求</Button>
      </div>
    </div>

    <p v-if="loadError" class="ri-err">{{ loadError }}</p>
    <div v-else-if="!doc" class="ri-muted">正在读需求…</div>
    <template v-else>
      <p v-if="!doc.exists" class="ri-note">还没有需求文件 —— 先写下面的七节；没有需求的计划不许批准。</p>
      <p v-if="doc.success" class="ri-note">成功标准：{{ String(doc.success).split('\n')[0] }}</p>
      <p v-for="(x, i) in (doc.issues || [])" :key="'i' + i" class="ri-err">{{ x }}</p>

      <div class="ri-form">
        <label class="ri-field">成功标准 / 要解决什么
          <textarea v-model="form['成功标准']" rows="2" class="ri-ta" data-req-field="成功标准"
            placeholder="什么样算好？用户不用再问、再说一遍"></textarea>
        </label>
        <label class="ri-field">最小成品
          <textarea v-model="form['最小成品']" rows="2" class="ri-ta" data-req-field="最小成品"
            placeholder="用户最后拿到什么（能打开 / 能做什么）"></textarea>
        </label>
        <label class="ri-field">机检
          <textarea v-model="form['机检']" rows="2" class="ri-ta" data-req-field="机检"
            placeholder="命令 / 可观察结果；一行一条"></textarea>
        </label>
        <label class="ri-field">人检
          <textarea v-model="form['人检']" rows="2" class="ri-ta" data-req-field="人检"
            placeholder="截图 / 录屏 / 人工勾什么"></textarea>
        </label>
        <label class="ri-field">不做
          <textarea v-model="form['不做']" rows="2" class="ri-ta" data-req-field="不做"
            placeholder="明确排除项"></textarea>
        </label>
        <label class="ri-field">预算
          <textarea v-model="form['预算']" rows="1" class="ri-ta" data-req-field="预算"
            placeholder="可留空；时间 / 费用 / token 上限"></textarea>
        </label>
        <label class="ri-field">来源
          <textarea v-model="form['来源']" rows="1" class="ri-ta" data-req-field="来源"
            placeholder="用户原话 / 出处"></textarea>
        </label>
        <div class="ri-actions">
          <Button size="tool" variant="primary" :disabled="busy" data-req-save @click="save">
            {{ busy ? '保存中…' : '保存需求' }}
          </Button>
          <span v-if="msg" class="ri-muted" data-req-msg>{{ msg }}</span>
        </div>
      </div>

      <div class="ri-qs" data-req-questions>
        <div class="ri-qs-h">未决问题（问题池）<span class="ri-muted"> · {{ (doc.questions || []).length }} 条</span></div>
        <div v-for="q in (doc.questions || [])" :key="q.id" class="ri-q">
          <span class="ri-q-id">{{ q.id }}</span>
          <span class="ri-q-text">{{ q.text }}</span>
          <span class="ri-muted">{{ q.status }}</span>
          <Button size="tool" variant="ghost" cost :disabled="busy" @click="dispatchQuestion(q)">就此出卷</Button>
          <Button v-if="q.status === '待答'" size="tool" variant="ghost" :disabled="busy"
            @click="mark(q, '已答')">标已答</Button>
        </div>
        <div v-if="!(doc.questions || []).length" class="ri-muted">问题池是空的 —— 有问题就记下来，别留在聊天里。</div>
        <div class="ri-add">
          <Input v-model="newQ" class="ri-add-input" data-req-new-question placeholder="记一个新问题（同一问题不会重复）" />
          <Input v-model="newQSrc" class="ri-add-input" data-req-new-source placeholder="来源 / 出处（可留空）" />
          <Button size="tool" variant="outline" :disabled="busy || !newQ.trim()" data-req-add @click="addQuestion">
            加进问题池
          </Button>
        </div>
      </div>
    </template>
  </Card>
</template>

<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import Button from '../ui/Button.vue'
import Card from '../ui/Card.vue'
import Input from '../ui/Input.vue'

const props = defineProps<{ project: string; projectName?: string }>()
const emit = defineEmits<{
  (e: 'notify', msg: string, kind?: 'success' | 'error' | 'info'): void
  (e: 'plan-chat', p: { id: string; name?: string; question?: string }): void
}>()

const doc = ref<any>(null)
const loadError = ref('')
const busy = ref(false)
const msg = ref('')
const newQ = ref('')
const newQSrc = ref('')
const form = ref<Record<string, string>>({})

const ready = computed(() => !!doc.value?.exists && !!String(doc.value?.success || '').trim()
  && (doc.value?.missingSections || []).length === 0)

const SECTIONS = ['成功标准', '最小成品', '机检', '人检', '不做', '预算', '来源']

function fillForm(): void {
  const bodies: Record<string, string> = {}
  for (const s of (doc.value?.sections || [])) bodies[String(s.title || '')] = String(s.body || '')
  const next: Record<string, string> = {}
  for (const k of SECTIONS) next[k] = bodies[k] || ''
  form.value = next
}

async function load(refill = true): Promise<void> {
  const pid = String(props.project || '').trim()
  if (!pid) return
  loadError.value = ''
  try {
    const tg = (window as any).tegula
    if (typeof tg?.requirementsRead !== 'function') {
      loadError.value = '这个版本的方寸读不到需求文件（没有 requirementsRead 通道），请更新后再试'
      return
    }
    const r: any = await tg.requirementsRead(pid)
    if (!r || r.ok === false) {
      loadError.value = '读不到需求：' + String((r && r.error) || '未知原因')
      return
    }
    doc.value = r
    if (refill) fillForm()
  } catch (e: any) {
    loadError.value = '读不到需求：' + String((e && e.message) || e)
  }
}

async function save(): Promise<void> {
  const pid = String(props.project || '').trim()
  if (!pid || busy.value) return
  busy.value = true
  msg.value = ''
  try {
    const r: any = await (window as any).tegula?.requirementsSave?.(pid, form.value)
    if (!r || r.ok === false) {
      msg.value = '保存失败：' + String((r && r.error) || '未知原因')
      emit('notify', msg.value, 'error')
      return
    }
    msg.value = '已保存到 ' + String(r.relPath || ('task-data/需求/' + pid + '.md'))
    emit('notify', '需求已保存', 'success')
    await load(true)
  } catch (e: any) {
    msg.value = '保存失败：' + String((e && e.message) || e)
    emit('notify', msg.value, 'error')
  } finally {
    busy.value = false
  }
}

async function addQuestion(): Promise<void> {
  const pid = String(props.project || '').trim()
  const text = newQ.value.trim()
  if (!pid || !text || busy.value) return
  busy.value = true
  msg.value = ''
  try {
    const r: any = await (window as any).tegula?.requirementsAddQuestion?.(pid, {
      text, source: newQSrc.value.trim(),
    })
    if (!r || r.ok === false) {
      msg.value = '加问题失败：' + String((r && r.error) || '未知原因')
      emit('notify', msg.value, 'error')
      return
    }
    msg.value = '已加进问题池：' + String(r.id || '')
    newQ.value = ''
    newQSrc.value = ''
    emit('notify', msg.value, 'success')
    await load(false)
  } catch (e: any) {
    msg.value = '加问题失败：' + String((e && e.message) || e)
    emit('notify', msg.value, 'error')
  } finally {
    busy.value = false
  }
}

async function mark(q: { id: string; text: string }, status: string): Promise<void> {
  const pid = String(props.project || '').trim()
  if (!pid || busy.value) return
  busy.value = true
  msg.value = ''
  try {
    const r: any = await (window as any).tegula?.requirementsSetQuestionStatus?.(pid, q.id, status)
    if (!r || r.ok === false) {
      msg.value = '改状态失败：' + String((r && r.error) || '未知原因')
      emit('notify', msg.value, 'error')
      return
    }
    msg.value = q.id + ' 已标为“' + status + '”'
    emit('notify', msg.value, 'success')
    await load(false)
  } catch (e: any) {
    msg.value = '改状态失败：' + String((e && e.message) || e)
    emit('notify', msg.value, 'error')
  } finally {
    busy.value = false
  }
}

function dispatchQuestion(q: { id: string; text: string }): void {
  const pid = String(props.project || '').trim()
  if (!pid) return
  emit('plan-chat', {
    id: pid,
    name: props.projectName,
    question: '把需求问题 ' + q.id + ' 讲清楚并出卷：' + q.text,
  })
}

async function openFile(): Promise<void> {
  const p = String(doc.value?.path || '').trim()
  if (!p) return
  try {
    const r: any = await (window as any).tegula?.openFile?.(p)
    if (r && r.ok === false) emit('notify', String(r.error || '打不开这个文件'), 'error')
  } catch (e: any) {
    emit('notify', '打不开这个文件：' + String((e && e.message) || e), 'error')
  }
}

onMounted(() => { void load() })
watch(() => props.project, () => {
  doc.value = null
  fillForm()
  msg.value = ''
  newQ.value = ''
  newQSrc.value = ''
  void load()
})
</script>

<style scoped>
.ri-card { display: flex; flex-direction: column; gap: 8px; padding: 12px 16px; margin: 0 0 12px; }
.ri-head { display: flex; align-items: center; justify-content: space-between; gap: 12px; flex-wrap: wrap; }
.ri-title { font-size: 14px; font-weight: 600; color: var(--ui-foreground); }
.ri-head-right { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
.ri-muted { font-size: 12px; color: var(--ui-muted-foreground); }
.ri-state { font-size: 12px; }
.ri-state.is-ok { color: var(--ui-success); }
.ri-state.is-warn { color: var(--ui-warning-foreground); }
.ri-note { margin: 0; font-size: 14px; line-height: 1.6; color: var(--ui-muted-foreground); }
.ri-err { margin: 0; font-size: 12px; line-height: 1.6; color: var(--ui-destructive); }
.ri-form { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px 12px; }
.ri-field { display: flex; flex-direction: column; gap: 4px; font-size: 14px; line-height: 1.5; color: var(--ui-muted-foreground); }
.ri-ta {
  width: 100%; box-sizing: border-box; min-height: 34px; padding: 6px 8px;
  border: 1px solid var(--ui-input); border-radius: 8px; background: var(--ui-card);
  color: var(--ui-foreground); font: inherit; font-size: 14px; line-height: 1.6; resize: vertical;
}
.ri-ta:focus-visible { outline: 2px solid var(--ui-primary); outline-offset: 1px; }
.ri-actions { grid-column: 1 / -1; display: flex; align-items: center; gap: 8px; }
.ri-qs { display: flex; flex-direction: column; gap: 6px; padding-top: 8px; border-top: 1px solid var(--ui-border); }
.ri-qs-h { font-size: 14px; font-weight: 600; color: var(--ui-foreground); }
.ri-q { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; font-size: 14px; line-height: 1.6; }
.ri-q-id { font-family: ui-monospace, Consolas, monospace; font-size: 12px; color: var(--ui-primary); }
.ri-q-text { min-width: 0; flex: 1 1 auto; color: var(--ui-foreground); overflow-wrap: anywhere; }
.ri-add { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.ri-add-input { flex: 1 1 180px; min-width: 0; }
@media (max-width: 720px) {
  .ri-form { grid-template-columns: minmax(0, 1fr); }
}
</style>
