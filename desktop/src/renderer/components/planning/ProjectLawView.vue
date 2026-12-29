<!--
  项目约法（2026-12-29 · 筹划 sh-20261227-irylwq q12 B / q13 A）

  一个项目三份文件的合并视图 + 规划提的更新建议：
    · 项目硬规范（Spec，来自立项契约的“技术规范（Spec）”节 / 旧规范文件）
    · 立项契约（项目仓库里的 立项契约.md）
    · 项目方针（policies/<project>.md，只由人改）
  更新建议来自规划答卷记录（lawSuggestions）；用户点“采纳”才落方寸约法台账，
  方寸不自动改这三份用户文档。
-->
<template>
  <div class="law-view" data-law-view :data-law-project="project">
    <Card class="law-head" data-law-head>
      <div class="law-head-main">
        <div class="law-h">项目约法</div>
        <p class="law-note">
          三份文件并排看：<b>项目硬规范</b>（立项契约里的技术规范节）、<b>立项契约</b>、<b>项目方针</b>。
          规划发现该新增 / 改写的条目会列成更新建议，你点“采纳”才记进方寸的约法台账——“方针只由人改”，方寸不替你改这三份文件。
        </p>
      </div>
      <Button size="tool" variant="ghost" data-law-refresh :disabled="loading" @click="load(true)">刷新</Button>
    </Card>

    <p v-if="error" class="law-err" data-law-error role="alert">{{ error }}</p>

    <div class="law-docs">
      <section class="law-doc" data-law-doc="spec">
        <div class="law-doc-head">
          <h4 class="law-doc-h">项目硬规范</h4>
          <span class="law-src" data-law-spec-path>{{ specPath || '还没有硬规范' }}</span>
        </div>
        <p v-if="!specExists" class="law-empty" data-law-spec-empty>还没有硬规范（去规划页·技术规范里立，或从立项契约的“技术规范（Spec）”节补齐）。</p>
        <pre v-else class="law-pre" data-law-spec-text>{{ specText || '（读不到正文）' }}</pre>
      </section>

      <section class="law-doc" data-law-doc="contract">
        <div class="law-doc-head">
          <h4 class="law-doc-h">立项契约</h4>
          <span class="law-src" data-law-contract-path>{{ contractPath || '还没有立项契约' }}</span>
        </div>
        <p v-if="!contractExists" class="law-empty" data-law-contract-empty>这个项目还没有立项契约（{{ contractPath || '项目仓库里没有 立项契约.md' }}）。</p>
        <pre v-else class="law-pre" data-law-contract-text>{{ contractText || '（读不到正文）' }}</pre>
      </section>

      <section class="law-doc" data-law-doc="policy">
        <div class="law-doc-head">
          <h4 class="law-doc-h">项目方针</h4>
          <span class="law-src" data-law-policy-path>policies/{{ project }}.md</span>
        </div>
        <p v-if="!policyOk" class="law-empty" data-law-policy-empty>还没有项目方针（在项目页点“立项目方针”）。</p>
        <pre v-else class="law-pre" data-law-policy-text>{{ policyText || '（读不到正文）' }}</pre>
      </section>
    </div>

    <Card class="law-sug" data-law-suggestions>
      <div class="law-sug-head">
        <div class="law-h">规划更新建议</div>
        <span class="law-count" data-law-sug-count>{{ pendingCount }} 条待采纳</span>
      </div>
      <p v-if="!pendingCount && !adoptedCount" class="law-empty" data-law-sug-empty>
        还没有更新建议。规划答卷里如果发现这三份文件该新增 / 改写的条目，会带着原句和出处列在这里。
      </p>
      <ul v-if="pendingCount" class="law-sug-list">
        <li v-for="s in pendingList" :key="s.answerId + ':' + s.id" class="law-sug-row" :data-law-suggestion="s.answerId + ':' + s.id">
          <div class="law-sug-meta">
            <span class="law-tag" :data-law-sug-doc="s.doc">{{ docLabel(s.doc) }}</span>
            <span class="law-src">出自答卷 <code>{{ s.answerId }}</code>：{{ s.question }}</span>
          </div>
          <p v-if="s.quote" class="law-sug-quote">原句：“{{ s.quote }}”</p>
          <p class="law-sug-text">{{ s.suggestion }}</p>
          <p v-if="s.source" class="law-sug-source">出处：{{ s.source }}</p>
          <div class="law-sug-acts">
            <Button variant="primary" size="tool" :data-law-sug-adopt="s.answerId + ':' + s.id" :disabled="busy"
              @click="adopt(s)">采纳</Button>
            <Button variant="ghost" size="tool" :data-law-sug-dismiss="s.answerId + ':' + s.id" :disabled="busy"
              @click="dismiss(s)">忽略</Button>
          </div>
        </li>
      </ul>
    </Card>

    <Card class="law-sug" data-law-adopted>
      <div class="law-sug-head">
        <div class="law-h">已采纳（请落到文档）</div>
        <span class="law-count" data-law-adopted-count>{{ ledger.length }} 条</span>
      </div>
      <p v-if="!ledger.length" class="law-empty" data-law-adopted-empty>还没有采纳过的建议。</p>
      <ul v-if="ledger.length" class="law-sug-list">
        <li v-for="r in ledger" :key="r.id" class="law-adopted-row" :data-law-adopted-row="r.id">
          <div class="law-sug-meta">
            <span class="law-tag">{{ docLabel(r.doc) }}</span>
            <span class="law-src">出自答卷 <code>{{ r.fromAnswer }}</code>{{ r.adoptedAt ? ' · ' + when(r.adoptedAt) : '' }}</span>
          </div>
          <p class="law-sug-text">{{ r.suggestion }}</p>
          <p v-if="r.quote" class="law-sug-quote">原句：“{{ r.quote }}”</p>
          <p v-if="r.source" class="law-sug-source">出处：{{ r.source }}</p>
        </li>
      </ul>
    </Card>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import Button from '../ui/Button.vue'
import Card from '../ui/Card.vue'
import { planLawDocLabel } from '../../../shared/planAnswer'

const props = defineProps<{ project: string; projectName?: string }>()
const api = (): any => (window as any).tegula
const emit = defineEmits<{ (e: 'notify', msg: string, kind?: 'success' | 'error' | 'info'): void }>()

const loading = ref(false)
const busy = ref(false)
const error = ref('')

const specExists = ref(false)
const specText = ref('')
const specPath = ref('')
const contractExists = ref(false)
const contractText = ref('')
const contractPath = ref('')
const policyOk = ref(false)
const policyText = ref('')

interface SugRow {
  id: string
  answerId: string
  question: string
  doc: string
  quote: string
  suggestion: string
  source: string
  status: string
}
const suggestions = ref<SugRow[]>([])
const ledger = ref<any[]>([])

const pendingList = computed(() => suggestions.value.filter((s) => s.status === 'pending'))
const pendingCount = computed(() => pendingList.value.length)
const adoptedCount = computed(() => ledger.value.length)

function docLabel(d: unknown): string { return planLawDocLabel(d) }
function when(iso: unknown): string {
  const t = Date.parse(String(iso || ''))
  if (!Number.isFinite(t)) return '—'
  const d = new Date(t)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
}

async function load(announce = false): Promise<void> {
  const pid = String(props.project || '').trim()
  if (!pid) return
  loading.value = true
  error.value = ''
  try {
    const t = api()
    const [sp, ct, pt, an, lg] = await Promise.all([
      t?.specRead?.(pid),
      t?.contractText?.(pid),
      t?.policyText?.(pid),
      t?.planAnswerList?.(pid),
      t?.planAnswerLawRead?.(pid),
    ])
    specExists.value = !!(sp && sp.exists)
    specText.value = String((sp && sp.text) || '')
    specPath.value = String((sp && (sp.relPath || sp.path)) || '')
    contractExists.value = !!(ct && ct.exists)
    contractText.value = String((ct && ct.text) || '')
    contractPath.value = String((ct && ct.path) || (ct && ct.repo ? ct.repo + '\\立项契约.md' : ''))
    policyOk.value = !!(pt && pt.ok !== false && String((pt && pt.text) || '').trim())
    policyText.value = String((pt && pt.text) || '')
    const rows: SugRow[] = []
    const recs = an && Array.isArray(an.records) ? an.records : []
    for (const r of recs) {
      for (const s of (Array.isArray(r?.lawSuggestions) ? r.lawSuggestions : [])) {
        if (!s || !s.suggestion) continue
        rows.push({
          id: String(s.id || ''),
          answerId: String(r.id || ''),
          question: String(r.question || ''),
          doc: String(s.doc || ''),
          quote: String(s.quote || ''),
          suggestion: String(s.suggestion || ''),
          source: String(s.source || ''),
          status: String(s.status || 'pending'),
        })
      }
    }
    suggestions.value = rows
    ledger.value = lg && Array.isArray(lg.adopted) ? lg.adopted : []
    if (announce) emit('notify', '已刷新项目约法', 'info')
  } catch (e: any) {
    error.value = '读不到项目约法：' + String((e && e.message) || e)
  } finally {
    loading.value = false
  }
}

async function adopt(s: SugRow): Promise<void> {
  if (busy.value) return
  busy.value = true
  try {
    const r: any = await api()?.planAnswerLawAdopt?.(s.answerId, s.id)
    if (!r || r.ok === false) {
      emit('notify', '没采纳：' + String((r && r.error) || '未知原因'), 'error')
      return
    }
    emit('notify', '已采纳到约法台账（请自己把这条落进文档；方寸不替你改这三份）', 'success')
    await load()
  } catch (e: any) {
    emit('notify', '采纳失败：' + String((e && e.message) || e), 'error')
  } finally {
    busy.value = false
  }
}

async function dismiss(s: SugRow): Promise<void> {
  if (busy.value) return
  busy.value = true
  try {
    const r: any = await api()?.planAnswerLawDismiss?.(s.answerId, s.id)
    if (!r || r.ok === false) {
      emit('notify', '没忽略：' + String((r && r.error) || '未知原因'), 'error')
      return
    }
    await load()
  } catch (e: any) {
    emit('notify', '忽略失败：' + String((e && e.message) || e), 'error')
  } finally {
    busy.value = false
  }
}

onMounted(() => { void load() })
watch(() => props.project, () => { void load() }, { immediate: true })
</script>

<style scoped>
.law-view { display: flex; flex-direction: column; gap: 12px; }
.law-head { display: flex; align-items: flex-start; justify-content: space-between; gap: 12px; padding: 12px 16px; }
.law-h { font-size: 14px; font-weight: 600; color: var(--ui-foreground); }
.law-note { margin: 4px 0 0; font-size: 14px; line-height: 1.6; color: var(--ui-muted-foreground); }
.law-err { margin: 0; font-size: 14px; color: var(--ui-destructive); }
.law-docs { display: grid; grid-template-columns: repeat(auto-fit, minmax(320px, 1fr)); gap: 12px; }
.law-doc { padding: 12px 14px; border: 1px solid var(--ui-border); border-radius: 10px; background: var(--ui-card, var(--ui-background)); min-width: 0; }
.law-doc-head { display: flex; align-items: baseline; justify-content: space-between; gap: 8px; flex-wrap: wrap; margin-bottom: 6px; }
.law-doc-h { margin: 0; font-size: 14px; font-weight: 600; color: var(--ui-foreground); }
.law-src { font-size: 12px; color: var(--ui-muted-foreground); overflow-wrap: anywhere; }
.law-empty { margin: 0; font-size: 14px; line-height: 1.6; color: var(--ui-muted-foreground); }
.law-pre { margin: 0; max-height: 360px; overflow: auto; font-size: 12px; line-height: 1.6; white-space: pre-wrap; overflow-wrap: anywhere; color: var(--ui-foreground); font-family: inherit; }
.law-sug { padding: 12px 16px; }
.law-sug-head { display: flex; align-items: baseline; justify-content: space-between; gap: 8px; margin-bottom: 8px; }
.law-count { font-size: 12px; color: var(--ui-muted-foreground); }
.law-sug-list { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 8px; }
.law-sug-row, .law-adopted-row { padding: 8px 10px; border: 1px solid var(--ui-border); border-radius: 8px; background: var(--ui-muted); min-width: 0; }
.law-sug-meta { display: flex; align-items: baseline; gap: 8px; flex-wrap: wrap; margin-bottom: 4px; }
.law-tag { flex: none; padding: 1px 6px; border-radius: 6px; background: var(--ui-accent); color: var(--ui-foreground); font-size: 12px; }
.law-sug-quote { margin: 2px 0; font-size: 14px; line-height: 1.6; color: var(--ui-muted-foreground); overflow-wrap: anywhere; }
.law-sug-text { margin: 2px 0; font-size: 14px; line-height: 1.6; color: var(--ui-foreground); overflow-wrap: anywhere; }
.law-sug-source { margin: 2px 0; font-size: 12px; line-height: 1.6; color: var(--ui-muted-foreground); overflow-wrap: anywhere; }
.law-sug-acts { display: flex; gap: 8px; margin-top: 6px; }
</style>
