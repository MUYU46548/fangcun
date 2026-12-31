<!--
  问卷弹窗（2026-11-05）

  为什么做成弹窗、而不是独立页签：暮雨原话“我设想的就是问卷弹窗”。
  他 11-04 那 4 份问卷（`references/问卷样本/`）是这套东西的原型，本组件是它的产品化。

  边界（每条都对应一次真实讨论）：
   · **不做 GUI 出题器** —— 问卷是 agent 写的（“我现在的问卷全都是 agent 写的”），
     方寸只负责：呈现 → 收答案 → 存草稿 → 批准落库。
   · **草稿 → 批准**（他要求的）—— 点选只改草稿；必须点「批准并落库」才建决策卡。
     没批准就关掉 = 什么都没发生，且要明确告诉他。
   · **反问**（他最重要的一条）——“有时候用户想选一个根本不存在的选项，或者发出灵魂反问。
     而那种反问往往才是戳破迷雾、一锤定音的。” 反问不进决策，回给 agent 重写这一题。
   · **不写别人仓库** —— 批准只写方寸 `task-data/`；decision-log 段落导出成 md 给你自己贴。

  草稿是**每动一下就存**的（`questionnaireSaveAnswers`）：关窗、切页都不丢。
-->
<template>
  <div id="qn-modal" class="qn" @mousedown.self="$emit('close')">
    <div class="qn-dlg">
      <!-- ── 选卷 ─────────────────────────────────────────── -->
      <template v-if="!deck">
        <div class="qn-hd">
          <span class="qn-ttl">问卷</span>
          <span class="qn-sub">{{ pendingDecks.length }} 卷待答 · {{ doneDecks.length }} 卷已处理 · 说清“你想要什么”，不触发任何开发<template v-if="bank && bank.total"> · 题库 {{ bank.total }} 题（已答 {{ bank.answered }}<template v-if="bank.open">，待答 {{ bank.open }}</template>）</template></span>
          <span class="qn-grow"></span>
          <Button variant="ghost" size="tool" title="把出卷提示词复制给 agent —— 它按 qn_propose 出卷，出完就出现在这个列表里"
            @click="copyAuthorPrompt"><FileText :size="14" aria-hidden="true" /> 让 agent 出问卷</Button>
          <Button variant="ghost" size="tool" @click="openDir"><Folder :size="14" aria-hidden="true" /> 问卷目录</Button>
          <Button variant="ghost" size="tool" @click="$emit('close')">关闭</Button>
        </div>
        <!-- 2026-12-14（卡 22149a16 拆组件第二刀）：列表页整块抽成 QnDeckList（只读 props + 事件回父） -->
        <QnDeckList
          :dir="dir" :decks="decks" :pending-count="pendingDecks.length" :done-count="doneDecks.length"
          :audit-due="auditDue"
          v-model:q="q" v-model:list-status="listStatus" v-model:list-project="listProject"
          :search-busy="searchBusy" :search-rows="searchRows" :search-hits="searchHits"
          :deck-projects="deckProjects"
          :show-bank="showBank" :bank-busy="bankBusy" :bank-rows="bankRows" :bank-msg="bankMsg"
          :batch-mode="batchMode" :batch-sel="batchSel" :batch-busy="batchBusy" :batch-msg="batchMsg"
          :archivable="archivable" :archive-busy="archiveBusy" :archive-msg="archiveMsg"
          :archivable-blocked="archivableBlocked"
          :show-archived="showArchived" :archived-decks="archivedDecks" :deck-sections="deckSections"
          :filtered-count="filteredPending.length + filteredDone.length"
          @open-deck="openDeck" @toggle-bank="toggleBank" @toggle-batch="toggleBatch"
          @run-batch="runBatch" @toggle-batch-sel="toggleBatchSel"
          @archive-all-candidates="archiveAllCandidates" @toggle-archived="showArchived = !showArchived" />
      </template>

      <!-- ── 答题 ─────────────────────────────────────────── -->
      <template v-else>
        <div class="qn-hd">
          <Button class="qn-back" variant="ghost" size="tool" @click="backToList"><ArrowLeft :size="14" aria-hidden="true" /> 全部问卷</Button>
          <span class="qn-ttl" :title="deck.parsed.title || deck.deck">{{ deck.parsed.title || deck.deck }}</span>
          <span class="qn-sub">已答 {{ answeredCount }} / {{ total }}<template v-if="bank && bank.total"> · 本项目题库 已答 {{ bank.answered }} / 待答 {{ bank.open }}</template><template v-if="conv"> · {{ conv.summary }}</template></span>
          <span class="qn-grow"></span>
          <div class="qn-seg">
            <button class="qview-seg" :class="{ on: view === 'one' }" @click="view = 'one'">一次一题</button>
            <button class="qview-seg" :class="{ on: view === 'all' }" @click="view = 'all'">整卷</button>
          </div>
          <!-- 2026-12-06（P22 · 问卷 S3=A）：这卷若是从规划派单来、且已批准 → 一键继续那次规划。
               放页头而不是底栏：底栏只在「看结果」视图出现，而"答完了下一步干吗"在打开卷时就要回答。
               只给按钮：点了才花 token；没记录靶子 / 超过 14 天就**不显示**（不猜一个目标）。 -->
          <Button v-if="approved && !voidedAt && planLast" class="qn-continue-plan" variant="ghost" size="tool" cost
            :title="'上次规划的靶子：' + planLast.decision + ' —— 点它用同一靶子再开一单全项目规划（会开新会话，可能产生费用）'"
            @click="continuePlan"><RefreshCw :size="14" aria-hidden="true" /> 继续上次规划</Button>
          <Button variant="ghost" size="tool" @click="$emit('close')">关闭</Button>
        </div>
        <div class="qn-bar"><i :style="{ width: (total ? answeredCount / total * 100 : 0) + '%' }"></i></div>

        <!-- 2026-12-11（用户：已批准的问卷点了好几个，审计/锁定书根本没看见）：
             打开已批准卷时，这三个下游动作必须常在首屏，不再藏在“结果视图”底栏和左栏小按钮里。 -->
        <div v-if="approved && !voidedAt" class="qn-approved" data-qn-approved-actions>
          <span class="qa-tag">已批准</span>
          <span class="qa-sub">这一卷的下游依据：审计答案 / 需求锁定书 / 作废整卷</span>
          <span class="qn-grow"></span>
          <span class="qa-stat" data-qn-audit-stat>审计 {{ auditDone }}/{{ auditable.length }}<template v-if="auditRefuted"> · 推翻 {{ auditRefuted }}</template></span>
          <Button variant="ghost" size="tool" data-qn="audit"
            title="逐条判“仍成立 / 已被推翻”；判推翻必须写证据"
            @click="extra = 'audit'"><Search :size="14" aria-hidden="true" /> 审计</Button>
          <Button variant="ghost" size="tool" data-qn="lock" :disabled="lockBusy"
            title="把已锁定 / 未决 / 否决分开列成一页下游依据"
            @click="doLock"><Lock :size="14" aria-hidden="true" />{{ lockBusy ? '生成中…' : '需求锁定书' }}</Button>
          <Button variant="ghost" size="tool" data-qn="export" @click="downloadMd"><Download :size="14" aria-hidden="true" /> 导出答卷</Button>
          <Button variant="ghost" size="tool" @click="startVoidDeckFromBar"><CircleX :size="14" aria-hidden="true" /> 作废整卷</Button>
        </div>

        <!-- 卷面质量闸（2026-11-07）：没写代价的选项 = 让人在黑暗里选。
             只点名、不删选项（删了他想选就选不到），出口是「打包成重出题」让出卷人补。 -->
        <div v-if="issues.length && !voidedAt" class="qn-warn">
          <b><CircleAlert :size="14" aria-hidden="true" /> 卷面 {{ issues.length }} 处要补</b>
          <span class="qw-names">{{ issueSummary }}</span>
          <span class="qw-hint">补代价 / 补验收线 / 拆批都是出卷人的活 —— 你只答，不替 agent 改题</span>
          <Button variant="ghost" size="tool" @click="openPrompt('rewrite')">打包成补代价</Button>
        </div>
        <div v-if="voidedAt" class="qn-void">
          <b><TriangleAlert :size="14" aria-hidden="true" /> 这卷已作废（{{ voidedAt.slice(0, 10) }}）</b>
          <span class="qw-names">{{ voidReason || '未写原因' }}</span>
          <span class="qw-hint">作废的答案不再作数、也不会再落决策卡</span>
          <Button variant="ghost" size="tool" @click="doReopen">恢复这卷</Button>
        </div>

        <div class="qn-cols">
          <!-- 2026-12-14（卡 22149a16 拆组件第一刀）：左栏抽成 QnRail（只读 props + 两个事件） -->
          <QnRail :questions="deck.parsed.questions" :current-id="curId" :view="view" :extra="extra"
            :answers="answers" :parked-count="parked.length" :look-count="lookRows.length"
            :auditable-count="auditable.length" :audit-done="auditDone"
            @goto="goto" @extra="toggleExtra" />

          <div class="qn-main">
            <!-- 2026-12-14（拆组件第三刀）：额外页整条链抽成 QnExtras（预埋 / 入口表 / 提示词 / 锁定书 / 待校验） -->
            <QnExtras v-if="extra" :extra="extra" :parked="parked" :parked-head="parkedHead" :look-rows="lookRows"
              :prompt-kind="promptKind" :prompt-text="promptText" :lock-text="lockText"
              :auditable="auditable" :audits="audits" :audit-draft="auditDraft"
              @close="extra = ''" @copy-prompt="copyPrompt" @copy-lock="copyLock" @open-lock-dir="openLockDir"
              @audit="doAudit" @audit-draft="(id: string, v: string) => (auditDraft[id] = v)" />
            <div v-else-if="view === 'all'" class="qn-all">
              <QnQuestion v-for="q in deck.parsed.questions" :key="q.id" mode="all" :q="q"
                :glossary="deck.parsed.glossary || []"
                :answers="answers" :answered="isAnswered(q.id)" :editing="editing" :edit-text="editText"
                :meta-open="metaOpen" :look-open="lookOpen" :state-text="stateText"
                :delivery-text="deliveryText" :delivery-of="deliveryOf"
                @pick="pick" @reset="reset" @toggle-meta="toggleMeta" @toggle-look="toggleLook"
                @mark="mark" @start-edit="startEdit" @start-void="startVoid"
                @edit-input="onEditInput" @edit-confirm="commitEdit" @edit-cancel="cancelEdit" />
            </div>

            <!-- 一次一题 -->
            <div v-else-if="currentQ" class="qn-one">
              <QnQuestion mode="one" :q="currentQ" :answers="answers" :editing="editing" :edit-text="editText"
                :glossary="deck.parsed.glossary || []"
                :meta-open="metaOpen" :look-open="lookOpen" :state-text="stateText"
                :delivery-text="deliveryText" :delivery-of="deliveryOf"
                @pick="pick" @reset="reset" @toggle-meta="toggleMeta" @toggle-look="toggleLook"
                @edit-input="onEditInput" @edit-confirm="commitEdit" @edit-cancel="cancelEdit" />
            </div>
          </div>
        </div>

        <!-- 整卷作废（需求变了，旧答案不作数）—— 折在底栏上方，不占常驻位置 -->
        <div v-if="voidOpen && !voidedAt" class="qn-voidbox">
          <b>作废这卷？</b>
          <span class="qw-hint">答案不作数、决策卡一并撤下；原因必填 —— 三个月后只有这句话能解释</span>
          <input v-model="voidDraft" class="au-in" placeholder="作废原因（必填）" />
          <Button variant="ghost" size="tool" @click="voidOpen = false">取消</Button>
          <Button variant="danger" size="tool" class="danger" :disabled="voidBusy" @click="doVoidDeck">确认作废</Button>
        </div>

        <!-- 底栏 -->
        <div class="qn-ft">
          <template v-if="extra">
            <Button variant="ghost" size="tool" @click="extra = ''"><ArrowLeft :size="14" aria-hidden="true" /> 返回题目</Button>
            <span class="qn-grow"></span>
            <span class="qn-ft-note">{{ extra === 'prompt' ? '复制后粘给 agent 就行' : '这不是题目 —— 不用答，看看就好' }}</span>
          </template>
          <template v-else-if="!summary">
            <Button variant="ghost" size="tool" @click="mark(curId, 'skip')">跳过</Button>
            <Button variant="danger" size="tool" class="danger" @click="mark(curId, 'reject')">否决</Button>
            <Button variant="ask" size="tool" class="ask" @click="startEdit(curId, 'askback')"><CircleAlert :size="14" aria-hidden="true" /> 反问…</Button>
            <Button variant="ghost" size="tool" @click="startEdit(curId, 'amend')">改一句…</Button>
            <Button variant="ghost" size="tool" @click="mark(curId, 'self')"
              title="这题以后不用再问方寸 —— 进题库黑名单，永不复问">你自判</Button>
            <Button variant="ghost" size="tool" v-if="answers[curId] && answers[curId].kind !== 'void'" @click="startVoid(curId)"><CircleX :size="14" aria-hidden="true" /> 作废…</Button>
            <span class="qn-grow"></span>
            <Button variant="ghost" size="tool" @click="prev" :disabled="idx === 0"><ArrowLeft :size="14" aria-hidden="true" /> 上一题</Button>
            <Button variant="primary" size="tool" class="pri" @click="next">{{ idx === total - 1 ? '答完了 · 看结果' : '下一题' }}<ArrowRight v-if="idx !== total - 1" :size="14" aria-hidden="true" /></Button>
          </template>
          <template v-else>
            <Button variant="ghost" size="tool" @click="summary = false"><ArrowLeft :size="14" aria-hidden="true" /> 回去改</Button>
            <Button variant="ghost" size="tool" @click="copyMd">⧉ 复制 md</Button>
            <Button variant="ghost" size="tool" v-if="approved" @click="downloadMd"><Download :size="14" aria-hidden="true" /> 导出</Button>
            <!-- 2026-12-01：已批准的一卷 → 一页「需求锁定书」（已锁定 / 未决 / 否决分开列） -->
            <Button variant="ghost" size="tool" v-if="approved && !voidedAt" data-qn="lock" :disabled="lockBusy"
              title="把已答的选择 + 验收线收成一页锁定书；反问 / 跳过会单列成「未决」，不许下游自行拍板"
              @click="doLock"><Lock :size="14" aria-hidden="true" /> 需求锁定书</Button>
            <!-- 出口（2026-11-05）：有反问只能「重出题」；反问清零了才给「出施工单」。
                 为什么不给两个都显示：问题还没定时出的单必然是错的（问卷不是施工单）。 -->
            <Button v-if="askCount" variant="ask" size="tool" class="ask" :disabled="promptBusy" @click="openPrompt('rewrite')">
              <CircleAlert :size="14" aria-hidden="true" /> 打包成重出题（{{ askCount }}）
            </Button>
            <Button variant="ghost" size="tool" v-else :disabled="promptBusy" @click="openPrompt('build')">
              <ClipboardList :size="14" aria-hidden="true" /> 生成施工单提示词
            </Button>
            <!-- 2026-11-28（问卷 S3=A）：旧「落成任务卡」会按题落一堆没有交付物的回执，
                 现在改成去决策页「开施工单」——交付物 + 机器判据 + AI 草稿。 -->
            <Button v-if="approved && !voidedAt && !askCount" variant="primary" size="sm" data-qn="open-work"
              title="去决策页，从批准的决策开施工单（交付物 + 机器判据）"
              @click="emit('open-work-orders', deck.deck)">去开施工单</Button>
            <!-- P22 的「继续上次规划」放在页头（见 .qn-hd）：已批准的卷打开就能看见，
                 不用先点「看结果」——它要回答的是"这卷答完了，下一步干吗"。 -->
            <Button variant="ghost" size="tool" v-if="voidedAt" @click="doReopen">恢复这卷</Button>
            <Button v-else variant="danger" size="tool" class="danger" @click="voidOpen = !voidOpen"><CircleX :size="14" aria-hidden="true" /> 作废这卷</Button>
            <!-- 历史卷（2026-11-11）：已批准、没人再引用了才能收起。收起不影响裁决 ——
                 决策卡、验收线照旧生效，只是列表里不再占位。 -->
            <Button variant="ghost" size="tool" v-if="approved && !voidedAt && !archivedAt" @click="archiveOne(deck.deck)"
              title="已批准 ≥30 天且没有任何卡引用时才可以收起"><Archive :size="14" aria-hidden="true" /> 移入历史卷</Button>
            <Button variant="ghost" size="tool" v-if="archivedAt" @click="unarchiveOne(deck.deck)"><Undo2 :size="14" aria-hidden="true" /> 放回列表</Button>
            <span class="qn-grow"></span>
            <span v-if="approved" class="qn-ok" :title="'存下来的是 UTC（' + approved + '），这里按你所在时区显示'">已落库 · {{ localStamp(approved) }}</span>
            <Button v-if="!approved" variant="primary" size="tool" class="pri" :disabled="busy" @click="approve"><Check :size="14" aria-hidden="true" /> 批准并落库</Button>
            <Button v-else variant="primary" size="tool" class="pri" @click="$emit('close')">关闭</Button>
          </template>
        </div>

        <div class="qn-hint">
          <template v-if="!summary">草稿每改一下就存 · 点“批准并落库”才真正写入决策卡</template>
          <template v-else-if="!approved">上面是草稿 —— 没批准就关掉 = 什么都没发生（也不能落成任务卡）</template>
          <template v-else>已批准：决策卡已建、decision-log 段落已导出；去决策页「开施工单」才会进 task-data 被派活（不再自动生成回执卡）</template>
        </div>
      </template>
    </div>
  </div>
</template>

<script setup lang="ts">
import { Archive, ArrowLeft, ArrowRight, Check, CircleAlert, CircleX, ClipboardList, Download, FileText, Folder, Lock, RefreshCw, Search, TriangleAlert, Undo2 } from 'lucide-vue-next'
// 2026-12-14（卡 22149a16 · 拆组件最后一刀）：组件只负责摆，状态与 IPC 逻辑全在
// `composables/useQuestionnaire`。模板与拆之前逐字一致（标识符由 check-split-components 对账）。
import Button from './ui/Button.vue'
import QnRail from './QnRail.vue'
import QnDeckList from './QnDeckList.vue'
import QnExtras from './QnExtras.vue'
import QnEditBox from './QnEditBox.vue'
import QnQuestion from './QnQuestion.vue'
import { useQuestionnaire } from '../composables/useQuestionnaire'

const emit = defineEmits<{
  (e: 'close'): void
  (e: 'toast', msg: string, kind?: string): void
  (e: 'open-work-orders', deck: string): void
  // 2026-12-06（P22 · 问卷 S3=A）：已批准的卷 → 「继续上次规划」。只发意图，派单在 App。
  (e: 'continue-plan', payload: { project: string; decision: string; better: string }): void
}>()
/**
 * 从通知点进来时直接开那一卷（2026-11-11 暮雨：「新问卷完全无提示」）。
 * 只在初 mount 生效：之后再传值不抢用户当前正在看的题。
 */
const props = defineProps<{ initialDeck?: string }>()

const qn = useQuestionnaire({
  initialDeck: props.initialDeck,
  toast: (m: string, k?: string) => emit('toast', m, k),
  onContinuePlan: (p) => emit('continue-plan', p),
})
const {
  api, decks, groups, pendingDecks,
  doneDecks, deckProject, planLast, listStatus,
  listProject, deckProjects, matchesProject, filteredPending,
  filteredDone, deckSections, showArchived, archivedDecks,
  q, searchRows, searchHits, searchBusy,
  archivable, archivableBlocked, archiveBusy, archiveMsg,
  archivedNow, bank, showBank, bankBusy,
  bankRows, bankStat, bankMsg, batchMode,
  batchSel, batchBusy, batchMsg, conv,
  dir, deck, answers, approved,
  voidedAt, voidReason, archivedAt, audits,
  deliveries, costGaps, issues, issueSummary,
  auditDue, voidDraft, voidBusy, voidOpen,
  auditDraft, view, curId, summary,
  editing, editText, editBefore, lookOpen,
  metaOpen, busy, extra, promptKind,
  promptText, promptBusy, lockBusy, lockText,
  lockPathValue, total, idx, currentQ,
  answeredCount, parked, parkedHead, lookRows,
  askCount, auditable, auditDone, auditRefuted,
  loadPlanLast, continuePlan, runSearch, toggleBank, toggleBatch,
  toggleBatchSel, runBatch, toggleBankProxy, deliveryOf,
  deliveryText, flushEditDraft, onEditInput, cancelEdit,
  doLock, copyLock, openLockDir, startVoidDeckFromBar,
  isAnswered, stateText, loadList, loadArchivable,
  archiveOne, unarchiveOne, archiveAllCandidates, openDeck,
  backToList, save, pick, mark,
  reset, startEdit, commitEdit, goto,
  prev, next, toggleLook, toggleMeta,
  localStamp, mdText, copyText, copyAuthorPrompt,
  copyMd, toggleExtra, openPrompt, copyPrompt,
  downloadMd, startVoid, doVoidDeck, doReopen,
  doAudit, approve, openDir
} = qn
</script>

<style scoped>
.qn { position: fixed; inset: 0; background: var(--mask-bg); display: flex; align-items: center; justify-content: center; padding: 24px; z-index: 60; }
.qn-dlg { width: min(920px, 100%); max-height: min(90vh, 800px); background: var(--card); border: 1px solid var(--border); border-radius: 16px; display: flex; flex-direction: column; overflow: hidden; }
  .qn-hd { display: flex; align-items: center; gap: 10px; padding: 12px 16px; border-bottom: 1px solid var(--border); flex-wrap: nowrap; }
  /* 2026-12-14（方案 B）：页头不许换行 —— 一换行“关闭”就掉到第二行，把弹窗顶成两层。
     长标题/长口径在各自格子里截断，右侧按钮组（seg + 关闭）不许被挤走。 */
  .qn-ttl { font-size: 14px; font-weight: 700; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; flex: 0 1 auto; min-width: 200px; }
  .qn-sub { font-size: 12px; color: var(--muted); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; flex: 1 1 auto; min-width: 0; max-width: 40%; }
.qn-grow { flex: 1; }
.qn-back { font-size: 12px; }
/* 2026-12-06（P22 · 问卷 S3=A）：卷页头「继续上次规划」—— 不换行，免得把页头挤成两行 */
.qn-continue-plan { white-space: nowrap; }
  /* 2026-12-14：页头改成 nowrap 之后，分段控件会被压扁到“一次一题”四个字折成两行 ——
     它不许缩，要缩的是标题/口径那两格（白底黑字折行比截断难看得多）。 */
  .qn-seg { display: inline-flex; flex: none; border: 1px solid var(--border); border-radius: 8px; overflow: hidden; }
  .qn-seg button { border: 0; background: var(--card); color: var(--muted); font-size: 12px; padding: 4px 10px; white-space: nowrap; }
.qn-seg button.on { background: var(--accent); color:var(--on-solid); font-weight: 600; }
.qn-bar { height: 3px; background: var(--tint-2); }
.qn-bar i { display: block; height: 100%; background: var(--accent); transition: width .25s; }
/* 已批准卷的下游动作条（2026-12-11）：审计 / 锁定书 / 导出 / 作废整卷常在首屏 */
.qn-approved {
  display: flex; align-items: center; gap: 8px; flex-wrap: wrap;
  margin: 8px 16px 0; padding: 8px 12px;
  border: 1px solid var(--border); border-left: 3px solid var(--accent);
  background: var(--tint); border-radius: 8px;
}
.qn-approved .qa-tag {
  flex: none; font-size: 12px; font-weight: 700; color: var(--accent);
  border: 1px solid var(--accent); border-radius: 999px; padding: 0 8px; line-height: 20px;
}
.qn-approved .qa-sub { font-size: 12px; color: var(--muted); }
.qn-approved .qa-stat { font-size: 12px; color: var(--muted); }
.qn-approved button { min-height: 28px; }
/* 搜索行（2026-11-11 问卷管理）：卷多到只能搜时，输入框要一直在、不要藏进弹层 */
/* 2026-12-03（第三刀）：筛选行 + 分段头。字号按 ui-loop 基线（正文 13、元信息 12），
   不再用 10.5px 那种"看得见但费眼"的档位。 */
/* 段头：左边标题、右边一句说明；与卷行同一栏宽 */
/* 多选态的卷行（0.7.0 P11）：勾选靠左侧方块 + 行体加一道强调环，不改按钮本身的几何 */
/* 题库 ↔ 卷 关系表（P11）：一行一题，右三栏回答“哪卷问过 / 哪张卡引用 / 缺什么” */

.qn-cols { display: flex; flex: 1; min-height: 0; }
/* 2026-12-14：左栏样式随 QnRail 一起搬走了（.ri-* / .qn-rail-x 都不在这里了）。 */

.qn-main { flex: 1; min-width: 0; min-height: 0; display: flex; flex-direction: column; }
.qn-main > div { flex: 1; min-height: 0; overflow: auto; }
.qn-one, .qn-all { padding: 16px 20px; }
.qn-all { display: flex; flex-direction: column; gap: 12px; }


/* 额外页（预埋表 / 入口总表 / 提示词）—— 它们不是题，所以不带选项和动作 */
.xe-hd b { font-size: 14px; }
.qn-ft-note { font-size: 12px; color: var(--muted); }


.qn-ft { border-top: 1px solid var(--border); padding: 10px 16px; display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.qn-ft button { font-size: 12px; }
.qn-ft .ask { color: var(--warning); border-color:var(--warning-line); }
.qn-ok { font-size: 12px; color: var(--success); }
.qn-hint { padding: 6px 16px 10px; font-size: 12px; color: var(--muted); }
/* ── 作废 / 事后校验 / 缺代价（2026-11-07）─────────────────────────
   三块都是一个目的：让"这卷答过什么、现在还作不作数"在界面上说得清。
   颜色只用主题里真有的变量（--warning / --danger / --success），不新造。 */
.qn-warn, .qn-void, .qn-voidbox {
  display: flex; align-items: center; gap: 8px; flex-wrap: wrap;
  margin: 8px 16px 0; padding: 8px 11px; border-radius: 9px; font-size: 12px;
}
.qn-warn { border: 1px solid var(--warn-text); background: var(--tint-2); color: var(--ink); }
.qn-warn b { color: var(--warning); }
.qn-void { border: 1px solid var(--danger-text); background: var(--tint-2); color: var(--ink); }
.qn-void b { color: var(--danger); }
.qw-names { font-family: ui-monospace, Consolas, monospace; color: var(--muted); }
.qw-hint { color: var(--muted); }
.qn-voidbox { margin: 8px 16px; border: 1px solid var(--border); background: var(--tint); }
.qn-voidbox b { color: var(--danger); }

/* 选卷页：跨卷“该看一眼了” */

/* 事后校验页 */
.qn-sel {
  font: inherit; font-size: 12px; padding: 3px 6px; border: 1px solid var(--border);
  border-radius: 7px; background: var(--card); color: var(--ink); max-width: 160px;
}
</style>
