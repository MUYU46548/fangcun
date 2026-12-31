<script setup lang="ts">
import { Archive, BookOpen, ChevronDown, ChevronUp, CircleX, ListChecks, Search, Square, SquareCheck } from 'lucide-vue-next'
/**
 * 问卷列表页（2026-12-14 · 卡 22149a16 拆组件第二刀）
 *
 * 从 1600 行的弹窗里搬出来的一整块：空态 / 该看一眼 / 搜索 / 筛选 / 题库 / 批量 /
 * 归档候选 / 待答与已答两段 / 历史卷。
 *
 * 它是**只读面板**：所有数据从 props 进，所有动作走事件回父组件 —— 不在这里碰
 * `openDeck` / `archive` / IPC。这样拆出去不会改变任何行为，也不会把状态拆成两半。
 * 搜索框 / 筛选 / 项目 用 `update:*` 事件回写（父组件 v-model），不在这里持有副本。
 */
import Button from './ui/Button.vue'
import { projectLabel } from '../composables/useProjectNames'

export interface DeckBrief {
  deck: string
  title?: string
  project?: string
  layer?: string
  approved?: boolean
  voided?: boolean
  replacedBy?: string
  archived?: boolean
  error?: string
  answered?: number
  total?: number
  delivered?: number
  refCount?: number
}

interface DueRow { deck: string; id: string; ask: string; days?: number; refuted?: boolean }
interface BankRow { id: string; ask: string; status: string; sources?: any[]; cards?: string[]; notes?: string[] }
interface DeckSection { key: string; label: string; hint: string; rows: DeckBrief[] }

const props = defineProps<{
  dir: string
  decks: DeckBrief[]
  auditDue: DueRow[]
  q: string
  searchBusy: boolean
  searchRows: DeckBrief[]
  searchHits: Record<string, string[]>
  listStatus: string
  listProject: string
  deckProjects: string[]
  pendingCount: number
  doneCount: number
  showBank: boolean
  bankBusy: boolean
  bankRows: BankRow[]
  bankMsg: string
  batchMode: boolean
  batchSel: string[]
  batchBusy: boolean
  batchMsg: string
  archivable: DeckBrief[]
  archiveBusy: boolean
  archiveMsg: string
  archivableBlocked: Array<{ deck: string; why: string }>
  showArchived: boolean
  archivedDecks: DeckBrief[]
  deckSections: DeckSection[]
  filteredCount: number
}>()

const emit = defineEmits<{
  (e: 'open-deck', deck: string): void
  (e: 'update:q', v: string): void
  (e: 'update:listStatus', v: string): void
  (e: 'update:listProject', v: string): void
  (e: 'toggle-bank'): void
  (e: 'toggle-batch'): void
  (e: 'run-batch', kind: 'archive' | 'void'): void
  (e: 'toggle-batch-sel', deck: string): void
  (e: 'archive-all-candidates'): void
  (e: 'toggle-archived'): void
}>()

function onSearch(ev: Event): void {
  emit('update:q', (ev.target as HTMLInputElement).value)
}
function onProject(ev: Event): void {
  emit('update:listProject', (ev.target as HTMLSelectElement).value)
}
</script>

<template>
  <div class="qn-body">
    <div v-if="!decks.length" class="qn-empty">
      还没有问卷。<br>
      把 agent 写的问卷 md 放进 <code>{{ dir || 'task-data/questionnaires/' }}</code>，
      格式照 <code>## S1 题名</code> + <code>- **A. 选项**——说明</code>，刷新即可。
    </div>
    <!-- 2026-11-08：这里原来是 `v-if="auditDue.length"` / `v-else` —— 只要有一条
         “该看一眼了”，**卷列表就整块消失**，想开某一卷只能先点那行 due 进别的卷。
         真机截图（.shots-tmp/02）一眼看得到：弹窗里只剩一条 due，两卷都不见了。 -->
    <div v-if="auditDue.length" class="qn-due">
      <div class="qd-hd">
        <b><Search :size="14" aria-hidden="true" /> {{ auditDue.length }} 条答案该看一眼了</b>
        <span class="qd-sub">决策库的价值不在“记下来”，在事后能拿它验 —— 点进去逐条判“仍成立 / 已被推翻”</span>
      </div>
      <button v-for="(a, i) in auditDue.slice(0, 6)" :key="i" class="qd-row" @click="emit('open-deck', a.deck)">
        <span class="qd-tag" :class="{ bad: a.refuted }">{{ a.refuted ? '已被推翻' : a.days + ' 天没看' }}</span>
        <span class="qd-q">{{ a.id }} · {{ a.ask }}</span>
        <span class="qd-d">{{ a.deck }}</span>
      </button>
      <div v-if="auditDue.length > 6" class="qd-more">还有 {{ auditDue.length - 6 }} 条，进各卷看</div>
    </div>
    <!-- 搜索（2026-11-11）：卷多了只能扫。题面命中由主进程给（卷名/标题/项目/题面一起搜）。 -->
    <div class="qn-search-row" v-if="decks.length">
      <input class="qn-search" :value="q" @input="onSearch" placeholder="搜卷名 / 标题 / 项目 / 题面…（输入即搜）" />
      <span class="qn-search-tip" v-if="searchBusy">搜索中…</span>
      <span class="qn-search-tip" v-else-if="q">命中 {{ searchRows.length }} 卷</span>
      <Button variant="ghost" size="tool" v-if="q" @click="emit('update:q', '')">清空</Button>
    </div>
    <!-- 筛选（2026-12-03 第三刀）：看哪段 + 哪个项目；改了立刻收窄，不用再靠"扫" -->
    <div class="qn-filter-row" v-if="decks.length && !q">
      <span class="qn-filter-label">看</span>
      <div class="qn-seg qn-seg-sm">
        <button class="decklist-status" :class="{ on: listStatus === 'all' }" @click="emit('update:listStatus', 'all')">全部 {{ pendingCount + doneCount }}</button>
        <button class="decklist-status" :class="{ on: listStatus === 'pending' }" @click="emit('update:listStatus', 'pending')">待答 {{ pendingCount }}</button>
        <button class="decklist-status" :class="{ on: listStatus === 'done' }" @click="emit('update:listStatus', 'done')">已答 {{ doneCount }}</button>
      </div>
      <select class="qn-proj-sel" :value="listProject" @change="onProject" title="按项目筛卷（只列真出现过的项目）">
        <option value="">全部项目</option>
        <option v-for="p in deckProjects" :key="'qp-' + p" :value="p">{{ projectLabel(p) }}</option>
      </select>
    </div>
    <!-- 搜索态：平铺结果 + 说清“哪一段命中了”，不用再猜为什么这卷在列表里 -->
    <div v-if="q" class="qn-decks">
      <button v-for="d in searchRows" :key="'s-' + d.deck" class="qn-deck" @click="emit('open-deck', d.deck)">
        <span class="qd-main">
          <b>{{ d.title || d.deck }}</b>
          <span class="qd-badge" v-if="d.project">{{ projectLabel(d.project) }}</span>
          <span class="qd-badge" v-for="(w, wi) in (searchHits[d.deck] || [])" :key="wi" :class="{ bad: w === '卷名' }">{{ w }}</span>
          <span class="qd-badge ok" v-if="d.approved">已批准</span>
          <span class="qd-badge bad" v-if="d.voided">已作废</span>
          <span class="qd-badge" v-if="d.archived">历史卷</span>
        </span>
        <span class="qd-meta">{{ d.answered }} / {{ d.total }} 题</span>
      </button>
      <div v-if="!searchRows.length && !searchBusy" class="qn-empty">没有命中“{{ q }}”的问卷。</div>
    </div>
    <template v-else>
      <!-- 题库 ↔ 卷（0.7.0 P11）：卷多了以后，用户真正要问的两句话 ——
           “这条结论是从哪卷来的”“哪条答了却还没落地”—— 得有个地方能一眼查。 -->
      <div class="qn-hint">
        <Button variant="ghost" size="tool" :disabled="bankBusy" @click="emit('toggle-bank')">
          <BookOpen :size="14" aria-hidden="true" /> {{ showBank ? '收起题库' : '题库（哪条结论来自哪卷）' }}
        </Button>
        <Button variant="ghost" size="tool" @click="emit('toggle-batch')"><ListChecks :size="14" aria-hidden="true" />{{ batchMode ? '退出多选' : '多选卷' }}</Button>
        <span class="qn-search-tip" v-if="bankMsg">{{ bankMsg }}</span>
      </div>
      <div v-if="batchMode" class="qn-hint">
        <span class="qn-search-tip">已选 {{ batchSel.length }} 卷</span>
        <Button variant="ghost" size="tool" :disabled="batchBusy || !batchSel.length" @click="emit('run-batch', 'archive')"><Archive :size="14" aria-hidden="true" /> 归档所选卷</Button>
        <Button variant="ghost" size="tool" :disabled="batchBusy || !batchSel.length" @click="emit('run-batch', 'void')"><CircleX :size="14" aria-hidden="true" /> 作废所选卷…</Button>
        <span class="qn-search-tip" v-if="batchMsg">{{ batchMsg }}</span>
      </div>
      <div v-if="showBank" class="qn-bank">
        <div v-if="!bankRows.length" class="qn-empty">{{ bankBusy ? '读取题库关系中…' : '题库是空的（还没有任何题被记进 question-bank.md）' }}</div>
        <table v-else class="qb-tb">
          <thead>
            <tr><th>题</th><th>状态</th><th>来自哪卷</th><th>引用它的卡</th><th>缺什么</th></tr>
          </thead>
          <tbody>
            <tr v-for="r in bankRows" :key="r.id">
              <td class="qb-q"><b>{{ r.id }}</b> {{ r.ask }}</td>
              <td>{{ r.status }}</td>
              <td>
                <template v-if="r.sources && r.sources.length">
                  <span v-for="s in r.sources" :key="s.deck + '#' + s.qid" class="qb-src">
                    {{ s.deck }} #{{ s.qid }} · {{ s.answered ? '已答' : '未答' }}<template v-if="s.delivered && s.delivered.length"> · 交付 {{ s.delivered.length }} 张</template>
                  </span>
                </template>
                <span v-else class="qb-none">没有卷问过它</span>
              </td>
              <td>
                <template v-if="r.cards && r.cards.length">
                  <span v-for="c in r.cards" :key="c" class="qb-src">{{ c }}</span>
                </template>
                <span v-else class="qb-none">—</span>
              </td>
              <td class="qb-note">{{ (r.notes || []).join('；') || '齐全' }}</td>
            </tr>
          </tbody>
        </table>
      </div>
      <!-- 归档候选（2026-11-11）：已批准 ≥30 天 + 没有任何卡引用，才够格收起。
           两个条件都在数据层判；这里只说清“为什么不能” —— 藏起来不等于删掉。 -->
      <div v-if="archivable.length" class="qn-hint">
        <Button variant="ghost" size="tool" :disabled="archiveBusy" @click="emit('archive-all-candidates')">
          <Archive :size="14" aria-hidden="true" /> 把 {{ archivable.length }} 卷已批准 ≥30 天、无卡引用的卷移入历史卷
        </Button>
        <span class="qn-search-tip" v-if="archiveMsg">{{ archiveMsg }}</span>
      </div>
      <div v-if="archivableBlocked.length" class="qn-search-tip">
        {{ archivableBlocked.length }} 卷够天数但先不动：{{ archivableBlocked.slice(0, 3).map((b) => b.deck + '（' + b.why + '）').join('；') }}
      </div>
      <!-- 2026-12-03（第三刀 · 暮雨：“问卷 1 份找不到…找不到，筛不出，点不到，看了乱”）：
           答过的卷**不许消失**。原来它收在“▾ 展开已处理”一行小字后面 —— 答完就等于找不到。
           现在待答 / 已答两段同屏，段头写清各几卷；上面一条筛选（看哪段 + 哪个项目）。 -->
      <div v-if="!filteredCount" class="qn-empty">
        没有符合当前筛选的卷 —— 把上面“看”切回“全部”、项目切回“全部项目”试试。
      </div>
      <template v-for="sec in deckSections" :key="sec.key">
        <div class="qn-decks" :data-qn-section="sec.key">
          <div class="qn-sec">
            <b>{{ sec.label }}</b>
            <span class="qn-sec-hint">{{ sec.hint }}</span>
          </div>
          <button v-for="d in sec.rows" :key="d.deck" class="qn-deck"
            :class="{ picked: batchMode && batchSel.includes(d.deck) }"
            @click="batchMode ? emit('toggle-batch-sel', d.deck) : emit('open-deck', d.deck)">
            <span v-if="batchMode" class="qd-check"><SquareCheck v-if="batchSel.includes(d.deck)" :size="14" aria-hidden="true" /><Square v-else :size="14" aria-hidden="true" /></span>
            <span class="qd-main">
              <b>{{ d.title || d.deck }}</b>
              <span class="qd-badge" v-if="d.project">{{ projectLabel(d.project) }}</span>
              <span class="qd-badge" v-if="d.layer">{{ d.layer }}</span>
              <span class="qd-badge ok" v-if="d.approved">已批准</span>
              <span class="qd-badge bad" v-if="d.voided">已作废</span>
              <span class="qd-badge" v-if="d.replacedBy" :title="'已被《' + d.replacedBy + '》取代'">已被取代</span>
              <span class="qd-badge" v-if="d.archived">历史卷</span>
              <span class="qd-badge bad" v-if="d.error">解析有问题</span>
            </span>
            <span class="qd-meta">
              {{ d.answered }} / {{ d.total }} 题<template v-if="d.delivered"> · {{ d.delivered }} 题已交付</template><template v-if="d.refCount"> · {{ d.refCount }} 张卡引用</template>{{ d.error ? ' · ' + d.error : '' }}
            </span>
          </button>
        </div>
      </template>
      <div v-if="archivedDecks.length" class="qn-hint">
        <Button variant="ghost" size="tool" @click="emit('toggle-archived')">
          <ChevronUp v-if="showArchived" :size="14" aria-hidden="true" /><ChevronDown v-else :size="14" aria-hidden="true" />{{ showArchived ? '收起历史卷' : '历史卷' }}（{{ archivedDecks.length }} 卷 · 不进列表，但仍参与裁决）
        </Button>
      </div>
      <div v-if="showArchived && archivedDecks.length" class="qn-decks" data-qn-section="archived">
        <div class="qn-sec"><b>历史卷 · {{ archivedDecks.length }} 卷</b><span class="qn-sec-hint">不进列表，但仍参与裁决</span></div>
        <button v-for="d in archivedDecks" :key="'ar-' + d.deck" class="qn-deck" @click="emit('open-deck', d.deck)">
          <span class="qd-main">
            <b>{{ d.title || d.deck }}</b>
            <span class="qd-badge" v-if="d.project">{{ projectLabel(d.project) }}</span>
            <span class="qd-badge" v-if="d.archived">历史卷</span>
          </span>
          <span class="qd-meta">{{ d.answered }} / {{ d.total }} 题</span>
        </button>
      </div>
    </template>
  </div>
</template>

<style scoped>
/* 2026-12-14：从 QuestionnaireModal.vue 原样搬来 —— 数值逐字照抄，只搬位置。 */
.qn-body { padding: 16px; overflow: auto; flex: 1; }
.qn-empty { font-size: 12px; color: var(--muted); line-height: 2; }
.qn-empty code { background: var(--tint-3); padding: 1px 5px; border-radius: 4px; }
.qn-search-row { display: flex; align-items: center; gap: 8px; padding: 0 16px 10px; }
.qn-search { flex: 1; min-width: 0; border: 1px solid var(--border); border-radius: 8px; padding: 6px 10px; font: inherit; font-size: 12px; }
.qn-search-tip { font-size: 12px; color: var(--muted); }
.qn-filter-row { display: flex; align-items: center; gap: 8px; padding: 0 16px 10px; flex-wrap: wrap; }
.qn-filter-label { font-size: 12px; color: var(--muted); }
.qn-seg { display: inline-flex; flex: none; border: 1px solid var(--border); border-radius: 8px; overflow: hidden; }
.qn-seg button { border: 0; background: var(--card); color: var(--muted); font-size: 12px; padding: 4px 10px; white-space: nowrap; }
.qn-seg button.on { background: var(--accent); color:var(--on-solid); font-weight: 600; }
.qn-seg-sm button { font-size: 12px; padding: 4px 10px; }
.qn-proj-sel { border: 1px solid var(--border); border-radius: 8px; padding: 5px 8px;
  font: inherit; font-size: 12px; background: var(--card); color: var(--ink); max-width: 180px; }
.qn-sec { display: flex; align-items: baseline; gap: 8px; padding: 6px 2px 2px; font-size: 14px; color: var(--ink); }
.qn-sec-hint { font-size: 12px; color: var(--muted); }
.qn-decks { display: flex; flex-direction: column; gap: 8px; }
.qn-deck { display: flex; align-items: center; gap: 10px; width: 100%; text-align: left; border: 1px solid var(--border); background: var(--card); border-radius: 10px; padding: 10px 13px; }
.qn-deck:hover { border-color: var(--accent-soft); background:var(--accent-soft); }
.qn-deck.picked { border-color: var(--accent); background: var(--tint); }
.qd-check { flex: none; font-size: 14px; color: var(--accent); }
.qd-main { flex: 1; min-width: 0; font-size: 14px; display: flex; align-items: center; gap: 7px; }
.qd-badge { font-size: 12px; color: var(--muted); border: 1px solid var(--border); border-radius: 999px; padding: 0 7px; }
.qd-badge.ok { color: var(--success); border-color:var(--success-line); }
.qd-badge.bad { color: var(--danger); border-color: var(--danger); }
.qd-meta { font-size: 12px; color: var(--muted); flex: none; }
.qn-hint { padding: 6px 16px 10px; font-size: 12px; color: var(--muted); }
.qn-bank { margin: 8px 0 4px; border: 1px solid var(--border); border-radius: 10px; overflow: auto; max-height: 46vh; }
.qb-tb { width: 100%; border-collapse: collapse; font-size: 12px; }
.qb-tb th { text-align: left; font-weight: 600; color: var(--muted); font-size: 12px;
  padding: 7px 9px; background: var(--tint-2); position: sticky; top: 0; }
.qb-tb td { padding: 7px 9px; border-top: 1px solid var(--border); vertical-align: top; line-height: 1.6; }
.qb-q { min-width: 220px; max-width: 420px; }
.qb-src { display: inline-block; margin: 0 6px 2px 0; padding: 0 6px; border-radius: 6px;
  background: var(--tint-2); color: var(--ink); font-size: 12px; white-space: nowrap; }
.qb-none { color: var(--muted); font-size: 12px; }
.qb-note { color: var(--muted); font-size: 12px; min-width: 160px; }
.qn-due { margin-bottom: 14px; padding: 10px 12px; border: 1px solid var(--border); border-radius: 10px; background: var(--tint-2); }
.qd-hd { display: flex; flex-direction: column; gap: 3px; margin-bottom: 8px; }
.qd-hd b { font-size: 14px; color: var(--ink); }
.qd-sub { font-size: 12px; color: var(--muted); line-height: 1.6; }
.qd-row { display: flex; align-items: center; gap: 8px; width: 100%; text-align: left; border: 0; background: transparent; padding: 4px 0; color: var(--ink); font-size: 12px; }
.qd-row:hover { color: var(--accent); }
.qd-tag { flex: 0 0 auto; font-size: 12px; padding: 1px 6px; border-radius: 6px; background: var(--tint-3); color: var(--muted); }
.qd-tag.bad { background:var(--danger-soft); color: var(--danger); }
.qd-q { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.qd-d { margin-left: auto; color: var(--muted); font-size: 12px; white-space: nowrap; }
.qd-more { font-size: 12px; color: var(--muted); padding-top: 4px; }
</style>
