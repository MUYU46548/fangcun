<script setup lang="ts">
import { Check, CircleX } from 'lucide-vue-next'
/**
 * 问卷答题页的三个“额外页” + 锁定书 + 事后校验（2026-12-14 · 卡 22149a16 拆组件第三刀）
 *
 * 预埋表 / 入口总表 / 提示词 / 需求锁定书 / 待校验 —— 它们原来和题流挤在同一个 v-if 链里。
 * 抽出来以后：数据全走 props，动作全走事件（收起 / 复制 / 打开目录 / 判一条校验）。
 *
 * ⚠ 校验输入框不走 v-model 直接改 prop：改成 `:value` + `audit-draft` 事件，由父组件写回，
 *   避免“子组件偷偷改父状态”那种以后再难查的写法。
 */
import Button from './ui/Button.vue'

interface ParkedRow { q: string; need: string; when: string }
interface LookRow { nm: string; ds: string; url: string }
interface AuditableRow { id: string; ask?: string; nav?: string; line?: string }
type ExtraPage = '' | 'parked' | 'look' | 'audit' | 'prompt' | 'lock'

const props = defineProps<{
  extra: ExtraPage
  parked: ParkedRow[]
  parkedHead: string[]
  lookRows: LookRow[]
  promptKind: 'rewrite' | 'build'
  promptText: string
  lockText: string
  auditable: AuditableRow[]
  audits: Record<string, { verdict?: string; evidence?: string } | undefined>
  auditDraft: Record<string, string>
}>()

const emit = defineEmits<{
  (e: 'close'): void
  (e: 'copy-prompt'): void
  (e: 'copy-lock'): void
  (e: 'open-lock-dir'): void
  (e: 'audit', id: string, verdict: 'ok' | 'refuted'): void
  (e: 'audit-draft', id: string, value: string): void
}>()

function onDraft(id: string, ev: Event): void {
  emit('audit-draft', id, (ev.target as HTMLInputElement).value)
}
</script>

<template>
  <div v-if="extra === 'parked'" class="qn-extra">
    <div class="xe-hd">
      <b>预埋 {{ parked.length }} 项</b>
      <span class="xe-sub">现在答不了 —— 不是遗漏，是等条件。条件到了 agent 会把它变成正式题。</span>
      <span class="qn-grow"></span>
      <Button variant="ghost" size="tool" @click="emit('close')">收起</Button>
    </div>
    <table class="xe-tb">
      <thead>
        <tr><th v-for="(h, hi) in parkedHead" :key="hi">{{ h }}</th></tr>
      </thead>
      <tbody>
        <tr v-for="(p, i) in parked" :key="i">
          <td class="xe-q">{{ p.q }}</td>
          <td>{{ p.need }}</td>
          <td>{{ p.when }}</td>
        </tr>
      </tbody>
    </table>
  </div>

  <div v-else-if="extra === 'look'" class="qn-extra">
    <div class="xe-hd">
      <b>看一眼 · 入口总表</b>
      <span class="xe-sub">全卷共用 —— 答题时不用懂名词，照着看就行。</span>
      <span class="qn-grow"></span>
      <Button variant="ghost" size="tool" @click="emit('close')">收起</Button>
    </div>
    <table class="xe-tb">
      <thead><tr><th>名字</th><th>一句话</th><th>入口</th></tr></thead>
      <tbody>
        <tr v-for="(r, i) in lookRows" :key="i">
          <td class="xe-q">{{ r.nm }}</td>
          <td>{{ r.ds }}</td>
          <td class="xe-url">{{ r.url }}</td>
        </tr>
      </tbody>
    </table>
  </div>

  <div v-else-if="extra === 'prompt'" class="qn-extra">
    <div class="xe-hd">
      <b>{{ promptKind === 'rewrite' ? '重出题提示词' : '出施工单提示词' }}</b>
      <span class="xe-sub">{{ promptKind === 'rewrite'
        ? '粘给 agent：它只重写被反问的那几题，不重发整卷'
        : '粘给 agent：把已定的翻成可验收的小步，没定的标成待定' }}</span>
      <span class="qn-grow"></span>
      <Button variant="ghost" size="tool" @click="emit('copy-prompt')">⧉ 复制</Button>
      <Button variant="ghost" size="tool" @click="emit('close')">收起</Button>
    </div>
    <pre class="xe-pre">{{ promptText }}</pre>
  </div>

  <div v-else-if="extra === 'lock'" class="qn-extra">
    <div class="xe-hd">
      <b>需求锁定书</b>
      <span class="xe-sub">下游按“已锁定”执行；未决项不许自行拍板</span>
      <span class="qn-grow"></span>
      <Button variant="ghost" size="tool" @click="emit('copy-lock')">⧉ 复制</Button>
      <Button variant="ghost" size="tool" @click="emit('open-lock-dir')">打开目录</Button>
      <Button variant="ghost" size="tool" @click="emit('close')">收起</Button>
    </div>
    <pre class="xe-pre">{{ lockText }}</pre>
  </div>

  <div v-else-if="extra === 'audit'" class="qn-extra">
    <div class="xe-hd">
      <b>事后校验 · {{ auditable.length }} 条</b>
      <span class="xe-sub">只列“有答案 + 有验收线”的题 —— 没有验收线就没有判据，硬列出来只能自欺</span>
      <span class="qn-grow"></span>
      <Button variant="ghost" size="tool" @click="emit('close')">收起</Button>
    </div>
    <div v-if="!auditable.length" class="qn-empty">
      这卷还没有可校验的答案（跳过 / 否决 / 反问 / 作废都不算答案）。
    </div>
    <div v-for="q in auditable" :key="q.id" class="au-row">
      <div class="au-hd">
        <span class="au-id">{{ q.id }}</span>
        <span class="au-ask">{{ q.ask || q.nav }}</span>
        <span class="au-v" :class="audits[q.id] ? (audits[q.id].verdict === 'ok' ? 'ok' : 'bad') : ''">
          {{ !audits[q.id] ? '没校验' : (audits[q.id].verdict === 'ok' ? '仍成立' : '已被推翻') }}
        </span>
      </div>
      <div class="au-line">验收线：{{ q.line }}</div>
      <div v-if="audits[q.id] && audits[q.id].evidence" class="au-ev">证据：{{ audits[q.id].evidence }}</div>
      <div class="au-acts">
        <input class="au-in" :value="auditDraft[q.id] || ''" @input="onDraft(q.id, $event)" placeholder="一句证据（判“被推翻”必须写）" />
        <Button variant="outline" size="sm" @click="emit('audit', q.id, 'ok')"><Check :size="14" aria-hidden="true" /> 仍成立</Button>
        <Button variant="danger" size="sm" @click="emit('audit', q.id, 'refuted')"><CircleX :size="14" aria-hidden="true" /> 已被推翻</Button>
      </div>
    </div>
  </div>
</template>

<style scoped>
/* 2026-12-14：从 QuestionnaireModal.vue 原样搬来 —— 数值逐字照抄。 */
.qn-extra { padding: 16px 20px; }
.xe-hd { display: flex; align-items: baseline; gap: 8px; flex-wrap: wrap; margin-bottom: 10px; }
.xe-sub { font-size: 12px; color: var(--muted); line-height: 1.7; }
.xe-tb { width: 100%; border-collapse: collapse; font-size: 12px; }
.xe-tb th {
  text-align: left; font-weight: 600; font-size: 12px; color: var(--muted);
  border-bottom: 1px solid var(--border); padding: 5px 8px; background: var(--tint-2);
}
.xe-tb td { border-bottom: 1px solid var(--tint-2); padding: 6px 8px; vertical-align: top; line-height: 1.7; }
.xe-tb .xe-q { font-weight: 600; color: var(--ink); }
.xe-tb .xe-url { color: var(--accent); word-break: break-all; font-size: 12px; }
.xe-pre {
  margin: 0; padding: 11px 13px; border: 1px solid var(--border); border-radius: 10px;
  background: var(--tint-2); font-size: 12px; line-height: 1.8; white-space: pre-wrap;
  word-break: break-word; font-family: ui-monospace, Consolas, monospace; color: var(--ink);
}
.qn-empty { font-size: 12px; color: var(--muted); line-height: 2; }
.au-row { border: 1px solid var(--border); border-radius: 10px; padding: 9px 11px; margin-bottom: 9px; background: var(--card); }
.au-hd { display: flex; align-items: center; gap: 8px; }
.au-id { font-family: ui-monospace, Consolas, monospace; font-size: 12px; color: var(--muted); }
.au-ask { font-size: 14px; color: var(--ink); flex: 1 1 auto; }
.au-v { font-size: 12px; padding: 1px 6px; border-radius: 6px; background: var(--tint-3); color: var(--muted); white-space: nowrap; }
.au-v.ok { background: var(--tint-2); color: var(--success); }
.au-v.bad { background:var(--danger-soft); color: var(--danger); }
.au-line { margin-top: 5px; font-size: 12px; color: var(--muted); line-height: 1.7; }
.au-ev { margin-top: 3px; font-size: 12px; color: var(--danger); line-height: 1.7; }
.au-acts { margin-top: 7px; display: flex; align-items: center; gap: 7px; flex-wrap: wrap; }
.au-in { flex: 1 1 220px; min-width: 160px; font: inherit; font-size: 12px; padding: 4px 8px; border: 1px solid var(--border); border-radius: 7px; background: var(--card); color: var(--ink); }
.au-in:focus { outline: none; border-color: var(--accent); }
.qn-grow { flex: 1; }
</style>
