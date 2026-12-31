<script setup lang="ts">
import { ChevronRight, CircleAlert, CircleX, Play } from 'lucide-vue-next'
/**
 * 一道题的内容（2026-12-14 · 卡 22149a16 拆组件第五刀）
 *
 * 一次一题和整卷两处渲染的是同一件事：题面 / 看一眼 / 我的意见 / 选项 / 状态 / 输入框 / 出处与验收线。
 * 差别只有三处：题号写法（q-id vs qc-id）、整卷多一排逐题动作、我的意见只在单题视图出现。
 * 用 `mode` 分开这三处，其余共用一份标记与一份样式 —— 不复制两套题面。
 */
import Button from './ui/Button.vue'
import QnEditBox from './QnEditBox.vue'

interface QOption { k: string; t: string; d?: string; daily?: string; rollback?: string }
interface QItem {
  id: string
  ask?: string
  nav?: string
  now?: string
  notAnswer?: string
  prefilled?: boolean
  prefilledNote?: string
  look?: string
  opinion?: string
  recommend?: string
  options: QOption[]
  src?: string
  line?: string
}

const props = defineProps<{
  mode: 'one' | 'all'
  q: QItem
  answers: Record<string, { kind?: string; k?: string } | undefined>
  answered?: boolean
  editing: { id: string; kind: 'askback' | 'amend' | 'void' } | null
  editText: string
  metaOpen: Record<string, boolean>
  lookOpen: Record<string, boolean>
  stateText: (id: string) => string
  deliveryText: (id: string) => string
  deliveryOf: (id: string) => { status?: string }
  /** 六样之六（2026-12-15）：全卷术语表白话，首屏可见 */
  glossary?: { term: string; plain: string }[]
}>()

const emit = defineEmits<{
  (e: 'pick', id: string, k: string): void
  (e: 'reset', id: string): void
  (e: 'toggle-meta', key: string): void
  (e: 'toggle-look', id: string): void
  (e: 'mark', id: string, kind: 'skip' | 'reject' | 'self'): void
  (e: 'start-edit', id: string, kind: 'askback' | 'amend'): void
  (e: 'start-void', id: string): void
  (e: 'edit-input', text: string): void
  (e: 'edit-confirm'): void
  (e: 'edit-cancel'): void
}>()
</script>

<template>
  <div :class="[mode === 'all' ? 'qn-card' : '', { ans: mode === 'all' && answered, askc: mode === 'all' && answers[q.id] && answers[q.id].kind === 'askback' }]">
    <template v-if="mode === 'all'">
      <div class="qc-hd"><span class="qc-id">{{ q.id }}</span><span class="qc-ask">{{ q.ask || q.nav }}</span></div>
    </template>
    <template v-else>
      <div class="q-id">{{ q.id }}</div>
      <div class="q-ask">{{ q.ask || q.nav }}</div>
    </template>

    <!-- 六样之一（2026-12-15 · 卡 67bcf48c）：先让人看清现在发生什么，再谈选哪个。 -->
    <div v-if="q.now" class="qn-six qn-now" data-qn-now>
      <span class="qn-six-h">现状</span><span class="qn-six-b">{{ q.now }}</span>
    </div>

    <div v-if="q.look" class="qn-look">
      <button class="look-hd" @click="emit('toggle-look', q.id)">
        <span class="arw" :class="{ open: lookOpen[q.id] }"><Play :size="16" aria-hidden="true" /></span>
        看一眼 · 不用懂名词，点开照着眼就行
      </button>
      <div v-if="lookOpen[q.id]" class="look-bd">{{ q.look }}</div>
    </div>

    <div v-if="q.prefilled" class="qn-note">这题答过 —— {{ mode === 'one' ? (q.prefilledNote || '沿用就打勾，变则改一句') : '沿用就打勾，变则改一句' }}</div>

    <!-- 我的意见（2026-11-15）：只在单题视图出现 —— 三态必须分开，否则这道题等于没答。 -->
    <div v-if="mode === 'one'" class="qn-opinion" :class="{ weak: !q.recommend, none: !q.opinion }">
      <span class="qo-hd">
        {{ q.recommend ? '我倾向 ' + q.recommend
          : q.opinion ? '我有想法，但没定档'
          : '这一题我没有把握' }}
      </span>
      <span v-if="q.opinion" class="qo-bd">{{ q.opinion }}</span>
      <span v-else class="qo-bd">（写卷的 agent 没给意见 —— 这一题只能你自己判）</span>
    </div>

    <div class="qn-opts">
      <button v-for="o in q.options" :key="o.k" class="qn-opt"
        :class="{ on: answers[q.id] && answers[q.id].kind === 'pick' && answers[q.id].k === o.k,
                  rec: mode === 'one' && q.recommend === o.k }"
        @click="emit('pick', q.id, o.k)">
        <span class="kk">{{ o.k }}</span>
        <span class="txt">
          <b>{{ o.t }}</b>
          <small v-if="o.d">{{ o.d }}</small>
          <small v-if="o.daily" class="qn-six-opt" data-qn-daily><span class="qn-six-h">日常后果</span>{{ o.daily }}</small>
          <small v-if="o.rollback" class="qn-six-opt" data-qn-rollback><span class="qn-six-h">可回滚</span>{{ o.rollback }}</small>
        </span>
        <span v-if="mode === 'one' && q.recommend === o.k" class="qo-rec">我的意见</span>
      </button>
    </div>

    <div v-if="q.notAnswer" class="qn-six qn-notans" data-qn-notanswer>
      <span class="qn-six-h">不答的代价</span><span class="qn-six-b">{{ q.notAnswer }}</span>
    </div>

    <div v-if="glossary && glossary.length" class="qn-gloss" data-qn-glossary>
      <span class="qn-gloss-h">术语</span>
      <span v-for="(g, i) in glossary" :key="i" class="qn-gloss-i"><b>{{ g.term }}</b>={{ g.plain }}</span>
    </div>

    <div v-if="answers[q.id]" class="qn-state">
      {{ stateText(q.id) }}
      <span v-if="deliveryText(q.id)" class="qn-deliver" :class="{ bad: deliveryOf(q.id).status === 'rejected' }">
        · {{ deliveryText(q.id) }}
      </span>
      <button class="undo" @click="emit('reset', q.id)">撤销这次操作</button>
    </div>

    <div v-if="mode === 'all'" class="qn-acts">
      <Button variant="ghost" size="tool" @click="emit('mark', q.id, 'skip')">跳过</Button>
      <Button variant="danger" size="tool" class="danger" @click="emit('mark', q.id, 'reject')">否决</Button>
      <Button variant="ask" size="tool" class="ask" @click="emit('start-edit', q.id, 'askback')"><CircleAlert :size="14" aria-hidden="true" /> 反问…</Button>
      <Button variant="ghost" size="tool" @click="emit('start-edit', q.id, 'amend')">改一句…</Button>
      <Button variant="ghost" size="tool" @click="emit('mark', q.id, 'self')"
        title="这题以后不用再问方寸 —— 进题库黑名单，永不复问">你自判</Button>
      <Button variant="ghost" size="tool" v-if="answers[q.id] && answers[q.id].kind !== 'void'" @click="emit('start-void', q.id)"><CircleX :size="14" aria-hidden="true" /> 作废…</Button>
    </div>

    <QnEditBox v-if="editing && editing.id === q.id" :kind="editing.kind" :seed="editText" :rows="mode === 'all' ? 2 : 3"
      @input="(t: string) => emit('edit-input', t)" @confirm="emit('edit-confirm')" @cancel="emit('edit-cancel')" />

    <div class="qn-meta">
      <Button class="meta-t" variant="ghost" size="sm" @click="emit('toggle-meta', q.id + '-src')"><ChevronRight :size="14" aria-hidden="true" /> 出处{{ metaOpen[q.id + '-src'] ? '：' + q.src : '' }}</Button>
      <Button class="meta-t" variant="ghost" size="sm" @click="emit('toggle-meta', q.id + '-line')"><ChevronRight :size="14" aria-hidden="true" /> 验收线{{ metaOpen[q.id + '-line'] ? '：' + q.line : '' }}</Button>
    </div>
  </div>
</template>

<style scoped>
/* 2026-12-14：从 QuestionnaireModal.vue 原样搬来 —— 数值逐字照抄。 */
.q-id { font-family: ui-monospace, Consolas, monospace; font-size: 12px; color: var(--accent); font-weight: 700; }
.q-ask { font-size: 16px; font-weight: 700; line-height: 1.45; margin: 3px 0 11px; }
.qn-note { font-size: 12px; color: var(--warning); background:var(--warning-soft); border: 1px solid var(--warn-text); border-radius: 8px; padding: 6px 9px; margin: 8px 0; line-height: 1.65; }
.qn-look { border: 1px solid var(--border); border-radius: 10px; overflow: hidden; margin: 8px 0; }
.look-hd { display: flex; align-items: center; gap: 6px; width: 100%; text-align: left; border: 0; background: var(--tint-2); padding: 7px 10px; font-size: 12px; color: var(--ink); }
.look-hd:hover { background: var(--tint); }
.look-hd .arw { font-size: 12px; color: var(--muted); transition: transform .15s; }
.look-hd .arw.open { transform: rotate(90deg); }
.look-bd { padding: 7px 10px; border-top: 1px solid var(--border); font-size: 12px; color: var(--muted); line-height: 1.8; white-space: pre-wrap; }
.qn-opinion { display: flex; flex-direction: column; gap: 3px; margin-top: 8px;
  padding: 7px 11px; border-radius: 10px; border: 1px solid var(--accent-soft);
  border-left: 3px solid var(--accent); background: var(--tint-2); }
.qn-opinion.weak { border-left-color: var(--muted); border-color: var(--border); }
.qn-opinion.none { border-style: dashed; border-left-style: dashed; background: transparent; }
.qn-opinion .qo-hd { font-size: 12px; font-weight: 700; color: var(--accent); }
.qn-opinion.weak .qo-hd, .qn-opinion.none .qo-hd { color: var(--muted); }
.qn-opinion .qo-bd { font-size: 12px; color: var(--ink); line-height: 1.65; white-space: pre-wrap; }
/* 六样（2026-12-15 · 卡 67bcf48c）：现状 / 日常后果 / 可回滚 / 不答的代价 / 术语 —— 首屏就看得见，不用展开出处。 */
.qn-six { display: flex; gap: 7px; align-items: baseline; margin-top: 8px; padding: 7px 10px;
  border-radius: 9px; border: 1px solid var(--border); background: var(--tint-2); }
.qn-now { margin-top: 8px; }
.qn-six-h { flex: none; font-size: 12px; font-weight: 700; color: var(--accent); letter-spacing: .2px; }
.qn-six-b { font-size: 14px; color: var(--ink); line-height: 1.65; white-space: pre-wrap; }
.qn-notans { margin-top: 8px; }
.qn-six-opt { display: flex; gap: 6px; align-items: baseline; }
.qn-six-opt .qn-six-h { font-size: 12px; }
.qn-gloss { display: flex; flex-wrap: wrap; gap: 4px 12px; margin-top: 8px; padding-top: 6px;
  border-top: 1px dashed var(--border); font-size: 12px; color: var(--muted); line-height: 1.7; }
.qn-gloss-h { font-weight: 700; color: var(--ink); }
.qn-gloss-i b { font-weight: 600; color: var(--ink); }
.qn-opt .qo-rec { flex: none; align-self: center; font-size: 12px; padding: 1px 7px;
  border-radius: 999px; background: var(--tint); color: var(--accent); font-weight: 600; }
.qn-opt.rec { border-color: var(--accent-soft); }
.qn-opts { display: flex; flex-direction: column; gap: 6px; margin-top: 8px; }
.qn-opt { display: flex; gap: 9px; align-items: flex-start; width: 100%; text-align: left; border: 1px solid var(--border); background: var(--card); border-radius: 10px; padding: 9px 11px; }
.qn-opt:hover { border-color: var(--accent-soft); background:var(--accent-soft); }
.qn-opt.on { border-color: var(--accent); background: var(--tint); }
.qn-opt .kk { flex: none; width: 20px; height: 20px; line-height: 18px; text-align: center; border: 1px solid var(--border); border-radius: 6px; font-size: 12px; font-weight: 700; color: var(--muted); font-family: ui-monospace, Consolas, monospace; }
.qn-opt.on .kk { background: var(--accent); border-color: var(--accent); color:var(--on-solid); }
.qn-opt .txt { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 2px; }
.qn-opt .txt b { font-size: 14px; font-weight: 600; }
.qn-opt .txt small { font-size: 12px; color: var(--muted); line-height: 1.6; }
.qn-state { margin-top: 9px; font-size: 12px; color: var(--muted); background: var(--tint-2); border: 1px solid var(--border); border-radius: 8px; padding: 6px 9px; line-height: 1.7; }
.qn-state .undo { border: 0; background: transparent; color: var(--accent); font-size: 12px; text-decoration: underline; text-underline-offset: 2px; margin-left: 8px; padding: 0; }
.qn-deliver { margin-left: 6px; color: var(--success); }
.qn-deliver.bad { color: var(--danger); }
.qn-deliver code { font-size: 12px; }
.qn-meta { margin-top: 10px; border-top: 1px dashed var(--border); padding-top: 7px; display: flex; flex-direction: column; gap: 2px; }
.meta-t { border: 0; background: transparent; text-align: left; color: var(--muted); font-size: 12px; padding: 2px 0; line-height: 1.7; }
.meta-t:hover { color: var(--accent); }
.qn-card { border: 1px solid var(--border); border-radius: 12px; padding: 12px 14px; }
.qn-card.ans { border-color: var(--accent-soft); background:var(--accent-soft); }
.qn-card.askc { border-color: var(--warning); background:var(--warning-soft); }
.qc-hd { display: flex; align-items: baseline; gap: 8px; flex-wrap: wrap; }
.qc-id { font-family: ui-monospace, Consolas, monospace; font-size: 12px; color: var(--accent); font-weight: 700; }
.qc-ask { font-size: 14px; font-weight: 700; line-height: 1.5; }
.qn-acts { display: flex; gap: 6px; margin-top: 9px; flex-wrap: wrap; }
.qn-acts button { font-size: 12px; padding: 3px 10px; }
.qn-acts .ask { color: var(--warning); border-color:var(--warning-line); }
</style>
