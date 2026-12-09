<!--
  阻塞页 · v9（2026-12-06 · 卡 `方寸--推荐执行--作战计划三栏交接下一-a8e96391` 步骤 3）

  用户拍板（2026-12-06）：「阻塞页不删 —— 东西没做好，删掉什么问题都不会解决。」
  所以这一页保留并重做，主清单只回答一句话：**谁在等谁，下一步推哪张。**

  v8 的三层（停摆 / 挂旗 / 项目本周）**不再平铺成三块**（那是在"排三种数据"，不是在回答"卡在哪"）：
    ① 主清单 = 「在等谁」：一面旗一个关系 —— A 在等 B → 下一张可推的卡（能点的就是那张卡）；
    ② 停摆 / 项目本周 / 完整阻塞链收进一个默认收起的「其它」折叠里 —— 不删，只是不占首屏。

  target 的三类归口（项目 / 外部 / 人）用 `shared/blockerBrief.ts` 的 `classifyBlockerTarget`：
  与 AI 任务书里的「阻塞」段同一套口径，不在这里另写一份。
-->
<template>
  <main id="board" class="blockers-view">
    <div class="blockers-header">
      <h3>阻塞 · 在等谁</h3>
      <span class="blockers-count">挂着 {{ flagRows.length }} 面旗 · 停摆 {{ overview.stale.total }} 条</span>
    </div>
    <div v-if="loadError" class="bl-error">读不到：{{ loadError }}（不是「没有」，别当成 0）</div>

    <!-- ① 主清单：在等谁 -->
    <section class="bl-layer" data-bl-layer="waiting">
      <div class="bl-layer-head">在等谁 <em>一面旗一个关系：A 在等 B → 下一张可推的卡（点卡名就打开它）</em></div>
      <!-- 2026-12-06（用户：「阻塞根本看不懂怎么用，不知道挂旗是什么意思，软件里也没说」）：
           这一页原来只有数据、没有一句"这是什么"。挂旗是最容易看不懂的那个词 ——
           它不是卡的状态（不改状态、不归档），是一张**关系便签**：记下"这张卡/这个项目在等谁"。 -->
      <p class="bl-explain" data-bl-explain>
        <b>挂旗是什么：</b>一张「关系便签」——记下<b>某张卡 / 某个项目在等谁</b>（等另一个项目、等外面回话、等你）。
        它<b>不改卡的状态</b>，只让「在等谁」这一屏有东西可看；等的事解决了点「解旗」，旗就消了、留痕。
        卡住了就去下面「其它 → 停摆」那一行点「🚩 挂旗」，填一句"在等谁"。
      </p>
      <div v-if="!flagRows.length" class="bl-empty">
        现在没有挂着的旗。卡住了就去挂一面（见上面那句），或者从下面「停摆」里挑一张。
      </div>
      <article v-for="r in flagRows" :key="r.id" class="bl-wait" :data-bl-flag="r.id">
        <div class="bl-wait-main">
          <span class="bl-title">{{ r.subjectTitle }}</span>
          <span v-if="r.subjectTitle !== r.subject" class="bl-id">{{ r.subject }}</span>
          <span class="bl-kind">{{ r.kindLabel }}</span>
          <span v-if="r.targetName" class="bl-target">{{ r.targetName }}</span>
          <!-- 2026-12-09（卡 阻塞大改--阶段12…4998a755）：AI 写回的旗必须一眼看出是推的 -->
          <span v-if="r.byAi" class="bl-ai-tag" data-bl-ai-flag title="这条是 AI 从正文抽出后写回的，不是人填的">AI 推的</span>
          <span v-if="r.note" class="bl-note">{{ r.note }}</span>
          <span v-if="r.days !== null" class="bl-days">· {{ r.days }} 天</span>
        </div>
        <div class="bl-wait-next">
          <span class="bl-next-k">下一张</span>
          <button v-if="r.next" class="bl-next-card" :data-bl-next="r.id"
            :title="'打开这一张：' + r.next.title" @click="emit('open-task', r.next.id)">
            {{ r.next.title }}<span class="bl-next-go"> →</span>
          </button>
          <span v-else class="bl-next-none">{{ r.noneText }}</span>
        </div>
        <div class="bl-wait-acts">
          <Button v-if="r.subjectIsTask" variant="ghost" size="tool"
            @click="emit('open-task', r.subject)">打开卡</Button>
          <!-- 2026-12-06（用户：「派单单独做一个按钮，复用当前派单类按钮，各种警告和提示齐全，因为真的很贵」）：
               只发意图 —— 总闸 / 冷却 / 在途 / 日上限 / 花钱确认 / 交付口径全在 App.dispatchTaskToDsh
               → dispatchToDsh 那一条路上，这里不另算一遍、也不另弹一个确认。 -->
          <Button v-if="r.next" variant="ghost" size="tool" :disabled="busy" :data-bl-dispatch="r.next.id"
            title="把这张卡拼成派工单发给 DSH 开工 —— 会走总闸 / 冷却 / 费用确认，真的会花钱"
            @click="emit('dispatch-task', r.next.id)">▶ 派单</Button>
          <Button variant="ghost" size="tool" :disabled="busy" @click="closeFlag(r.id)">解旗</Button>
        </div>
      </article>
    </section>

    <!-- ② 正文写着在等（AI 推断 · 2026-12-09 卡 阻塞大改--阶段12…4998a755）
         用户原话：「阻塞还是废物功能根本用不了……司天的编辑器都被地图观感阻塞着，我知道但是 AI 根本不知道。」
         依赖早就写在正文里，只是 `阻塞:` 字段是空的。这一块把正文里那几句话摆出来：
         **带出处**（第 N 行第 M 句）、**标 AI 推的**、点一下才写回（写回也能一键撤）。 -->
    <section class="bl-layer" data-bl-layer="inferred">
      <div class="bl-layer-head">正文写着在等 <em>AI 从卡正文抽的 · 每条带出处 · 点一下才写回，写错能撤</em></div>
      <p class="bl-explain" data-bl-inferred-explain>
        <b>这是什么：</b>卡里没填 `阻塞:`，正文却写着「等裁决再动手」—— AI 抽出来给你看一眼，
        <b>是推断不是事实</b>；认了点一下才写进系统（标「AI 推的」），点「不是」就不再出现。
      </p>
      <div v-if="inferredError" class="bl-error" data-bl-inferred-error>读不到：{{ inferredError }}（不是「没有」，别当成 0）</div>
      <div v-else-if="!inferred.length" class="bl-empty" data-bl-inferred-empty>
        正文里没抽到可核的「在等」字样（不是"没有依赖"，是正文里没写可核的字样）
      </div>
      <article v-for="r in inferred" :key="r.key" class="bl-inf"
        :class="{ 'is-promoted': r.state === 'promoted' }" :data-bl-inferred="r.key">
        <div class="bl-inf-main">
          <span class="bl-inf-title">{{ r.cardTitle }}</span>
          <span class="bl-id">{{ r.cardId }}</span>
          <span class="bl-inf-quote">「{{ r.quote }}」</span>
          <span class="bl-inf-src">出处：第 {{ r.line }} 行第 {{ r.sentence }} 句（命中词：{{ r.keyword }}）</span>
        </div>
        <div class="bl-inf-acts">
          <template v-if="r.state === 'promoted'">
            <span class="bl-inf-done" :data-bl-inferred-done="r.key">
              已记成{{ r.how === 'blockers' ? '阻塞' : '在等' }}：{{ promotedLabel(r) }}
            </span>
            <Button variant="ghost" size="tool" :disabled="busy" :data-bl-inferred-undo="r.key"
              title="撤销这次写回：解旗 / 从 `阻塞:` 摘掉这一条（别的条目不动）"
              @click="undoInferred(r)">撤销</Button>
          </template>
          <template v-else>
            <Button v-if="r.blockerId" variant="ghost" size="tool" :disabled="busy" :data-bl-inferred-promote="r.key"
              :title="'会把这句记成「被 ' + r.blockerTitle + ' 挡着」——追加进 阻塞: 字段（写前自动备份）'"
              @click="promoteInferred(r)">记成阻塞</Button>
            <Button v-else-if="r.target" variant="ghost" size="tool" :disabled="busy" :data-bl-inferred-promote="r.key"
              :title="'会挂一面旗：在等 ' + r.target + '（标 AI 推的，解旗即删）' + (r.targetWhy ? ' —— ' + r.targetWhy : '')"
              @click="promoteInferred(r)">记成在等</Button>
            <span v-else class="bl-inf-hint" data-bl-inferred-unknown>在等谁没认出来 —— 去正文补一句，别让它乱写</span>
            <Button variant="ghost" size="tool" :disabled="busy" :data-bl-inferred-dismiss="r.key"
              title="不是依赖 / 不想记：它不会再出现（正文改了才会重新出现）"
              @click="dismissInferred(r)">不是</Button>
          </template>
        </div>
      </article>
    </section>

    <!-- ③ 其它：停摆 / 项目本周 / 谁挡谁 —— 不删，默认收起 -->
    <details class="bl-more" data-bl-more>
      <summary class="bl-more-sum">
        其它：停摆 {{ overview.stale.total }} 条（可挂旗） · 项目本周 · 谁挡谁
      </summary>

      <section class="bl-layer" data-bl-layer="stale">
        <div class="bl-layer-head">停摆 <em>&gt; 7 天没动 · 最多列 5 条 · 不自动关、不自动改状态</em></div>
        <div v-if="!overview.stale.visible.length" class="bl-empty">没有停摆的卡</div>
        <div class="bl-row" v-for="r2 in overview.stale.visible" :key="r2.id" :data-bl-stale="r2.id">
          <span class="bl-days">{{ r2.days }} 天</span>
          <span class="bl-title">{{ r2.title }}</span>
          <span class="bl-id">{{ r2.id }}</span>
          <span v-if="r2.ask" class="bl-ask" title="超过 21 天：续 / 砍 / 挂旗，选一个">该问：续 / 砍 / 挂旗</span>
          <Button variant="ghost" size="tool" :disabled="busy" :title="'给这张卡挂一面旗：记下它在等谁（不填目标 = 搁置）。不是改它的状态'"
            @click="openFlag(r2.id)">🚩 挂旗</Button>
          <Button variant="ghost" size="tool" @click="emit('open-task', r2.id)">打开卡</Button>
          <!-- 2026-12-06：点「挂旗」先问一句"在等谁" —— 原来直接落一面无目标的 parked 旗，
               用户原话「随便点了一个挂旗，根本不知道它是什么意思、有什么用」。 -->
          <div v-if="flagOpen === r2.id" class="bl-flagform" data-bl-flagform>
            <span class="bl-flagform-k">在等谁</span>
            <input class="bl-input" v-model="flagTarget" data-bl-flagtarget
              placeholder="项目名 / 人名 / 外部事由；留空 = 暂时搁置" @keyup.enter="saveFlag(r2.id)" />
            <input class="bl-input" v-model="flagNote" placeholder="备注（可选）：为什么卡住" />
            <Button variant="ghost" size="tool" :disabled="busy" @click="saveFlag(r2.id)">挂上</Button>
            <Button variant="ghost" size="tool" @click="closeFlagForm()">取消</Button>
          </div>
        </div>
        <div v-if="overview.stale.rest" class="bl-rest">还有 {{ overview.stale.rest }} 条 —— 先处理上面这几条，别一次摊一屏</div>
      </section>

      <section class="bl-layer" data-bl-layer="weekly">
        <div class="bl-layer-head">项目本周 <em>一行一句话 · 没写就是「本周未更新」</em></div>
        <div v-if="!projects.length" class="bl-empty">读不到项目列表</div>
        <div class="bl-week-row" v-for="p in projects" :key="p.id" :data-bl-weekly="p.id">
          <span class="bl-title">{{ p.name || p.id }}</span>
          <input class="bl-input" v-model="weeklyDraft[p.id]" :placeholder="weeklyOf(p.id)"
            @keyup.enter="saveWeekly(p.id)" />
          <Button variant="ghost" size="tool" :disabled="busy" @click="saveWeekly(p.id)">保存</Button>
        </div>
      </section>

      <details class="blocker-evidence" v-if="chains.length">
        <summary>证据：谁挡谁 · {{ chains.length }} 条（点开核对）</summary>
        <div class="blocker-chains">
          <div v-for="src in chains" :key="src.id" class="chain-card">
            <div class="chain-main">
              <span class="chain-id">{{ src.id }}</span>
              <span class="chain-title">{{ src.title }}</span>
              <span class="st" :class="'st-' + statusClass(src.status)">{{ src.status }}</span>
              <Button class="chain-go" variant="ghost" size="tool" @click="emit('open-task', src.id)">打开卡片 →</Button>
            </div>
            <div class="chain-arrow">↓ 阻塞了 {{ (src.blockedTasks || []).length }} 个任务</div>
            <div class="chain-blockers">
              <div v-for="t in src.blockedTasks" :key="t.id" class="chain-blocker">
                <span class="cb-status">◌</span>
                <span class="cb-id">{{ t.id }}</span>
                <span class="cb-title">{{ t.title }}</span>
                <span class="st small" :class="'st-' + statusClass(t.status)">{{ t.status }}</span>
              </div>
            </div>
          </div>
        </div>
      </details>
    </details>

    <div v-if="!flagRows.length && !chains.length && !overview.stale.total" class="empty-state">
      <div class="empty-icon">✓</div>
      <div class="empty-text">没有人在等谁，也没有停摆</div>
      <div class="empty-sub">挂旗是"等谁 / 为什么"；停摆是"7 天没动"。两件事分开看。</div>
    </div>
  </main>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import Button from '../components/ui/Button.vue'
import { statusClass } from '../../shared/status'
import { classifyBlockerTarget } from '../../shared/blockerBrief'

/** 旧输入：主进程 getBlockerChains 给的阻塞链，只用于折叠证据 */
const props = defineProps<{ chains: any[] }>()
const emit = defineEmits<{
  (e: 'open-task', id: string): void
  /** 派单：只发意图，闸与确认在 App（dispatchTaskToDsh → dispatchToDsh） */
  (e: 'dispatch-task', id: string): void
}>()

const api = (): any => (window as any).tegula
const overview = ref<any>({ flags: [], stale: { visible: [], rest: 0, total: 0 }, weekly: {} })
const projects = ref<any[]>([])
const taskTitles = ref<Record<string, string>>({})
/** 下一张要看状态与项目，所以任务行整份留着（不只是标题） */
const taskRows = ref<any[]>([])
const weeklyDraft = ref<Record<string, string>>({})
const busy = ref(false)
const loadError = ref('')
/** 「正文写着在等」：AI 抽出来的推断（不写回就只是展示） */
const inferred = ref<any[]>([])
const inferredError = ref('')

/** 挂旗的主体可能是卡也可能是项目：两边都查，查不到就老实显示 id */
function syncDrafts(): void {
  const draft = { ...weeklyDraft.value }
  for (const p of projects.value) {
    const id = String(p?.id || '')
    if (!id) continue
    if (!draft[id]) draft[id] = String(overview.value?.weekly?.[id]?.text || '')
  }
  weeklyDraft.value = draft
}

async function load(): Promise<void> {
  const t = api()
  if (!t || typeof t.blockersOverview !== 'function') {
    loadError.value = '这个版本没有阻塞 v8 接口（需要完全退出再打开，让后台一起更新）'
    return
  }
  try {
    const r: any = await t.blockersOverview()
    if (!r || r.ok === false) {
      loadError.value = String(r?.error || '未知原因')
      return
    }
    overview.value = {
      flags: Array.isArray(r.flags) ? r.flags : [],
      stale: r.stale || { visible: [], rest: 0, total: 0 },
      weekly: r.weekly || {},
    }
    loadError.value = ''
  } catch (e: any) {
    loadError.value = String(e?.message || e)
  }
  syncDrafts()
  void loadInferred()
}

async function loadProjects(): Promise<void> {
  try {
    const [pl, tasks] = await Promise.all([
      api()?.loadProjects?.(),
      api()?.loadTasks?.('active'),
    ])
    projects.value = Array.isArray(pl) ? pl : []
    taskRows.value = Array.isArray(tasks) ? tasks : []
    const map: Record<string, string> = {}
    for (const t of taskRows.value) {
      const id = String(t?.id || '')
      if (id) map[id] = String(t?.title || id)
    }
    taskTitles.value = map
  } catch {
    projects.value = []
    taskRows.value = []
    taskTitles.value = {}
  }
  syncDrafts()
}

onMounted(() => { void load(); void loadProjects() })

/**
 * 「正文写着在等」清单。接口不存在 = 老版本（要说清，不能静默当"没有"）。
 * 读失败也**不许**显示成空清单：空清单的意思是"正文里没写"，两回事。
 */
async function loadInferred(): Promise<void> {
  const t = api()
  if (!t || typeof t.blockersInferred !== 'function') {
    inferred.value = []
    inferredError.value = '这个版本没有「正文写着在等」接口（需要完全退出再打开，让后台一起更新）'
    return
  }
  try {
    const r: any = await t.blockersInferred({})
    if (!r || r.ok === false) {
      inferred.value = []
      inferredError.value = String(r?.error || '未知原因')
      return
    }
    inferred.value = Array.isArray(r.rows) ? r.rows : []
    inferredError.value = ''
  } catch (e: any) {
    inferred.value = []
    inferredError.value = String(e?.message || e)
  }
}

/** 写回一条：主进程决定落 `阻塞:` 还是落旗；写完两边都重读（界面不许自己猜结果） */
async function promoteInferred(r: any): Promise<void> {
  if (busy.value) return
  busy.value = true
  try {
    const res: any = await api()?.blockerPromoteInferred?.({ key: r.key })
    if (res && res.ok === false) inferredError.value = String(res.error || '写回失败')
    await Promise.all([load(), loadInferred()])
  } finally { busy.value = false }
}

async function dismissInferred(r: any): Promise<void> {
  if (busy.value) return
  busy.value = true
  try {
    const res: any = await api()?.blockerDismissInferred?.({ key: r.key })
    if (res && res.ok === false) inferredError.value = String(res.error || '忽略失败')
    await loadInferred()
  } finally { busy.value = false }
}

/** 「一键删」= 撤销这次写回（旗 → 解旗；`阻塞:` → 摘掉这一条） */
async function undoInferred(r: any): Promise<void> {
  if (busy.value) return
  busy.value = true
  try {
    const res: any = await api()?.blockerUndoInferred?.({ key: r.key })
    if (res && res.ok === false) inferredError.value = String(res.error || '撤销失败')
    await Promise.all([load(), loadInferred()])
  } finally { busy.value = false }
}

function promotedLabel(r: any): string {
  if (r.how === 'blockers') return r.ref ? `被 ${r.ref} 挡着（阻塞字段）` : '阻塞字段'
  return r.target ? String(r.target) : '一面旗'
}

function titleOf(subject: string): string {
  const id = String(subject || '')
  if (taskTitles.value[id]) return taskTitles.value[id]
  const p = projects.value.find((x) => String(x?.id || '') === id)
  return p ? String(p.name || p.id) : id
}
function weeklyOf(id: string): string {
  const w = overview.value?.weekly?.[id]
  return String(w?.text || '') || '本周未更新'
}
function sinceDays(iso: string): number {
  const t = Date.parse(String(iso || ''))
  if (!Number.isFinite(t)) return 0
  return Math.max(0, Math.floor((Date.now() - t) / 86400000))
}

/** 卡的项目可能是数组（真 frontmatter 是数组） */
function projectIdOf(t: any): string {
  const p = t?.project
  if (Array.isArray(p)) return String(p[0] || '').trim()
  return String(p || '').trim()
}

/**
 * 「下一张」= 对方项目里**还能推**的那张卡。
 * 先 待办（按优先级），再 进行中；都没有就返回 null —— 界面写清"那边没有待办的卡"，不编。
 */
function nextCardOf(projectId: string): { id: string; title: string } | null {
  if (!projectId) return null
  const PRI: Record<string, number> = { 高: 0, 中: 1, 低: 2 }
  const cand = taskRows.value.filter((t) => {
    const st = String(t?.status || '').trim()
    return projectIdOf(t) === projectId && (st === '待办' || st === '进行中')
  })
  cand.sort((a, b) => {
    const sa = String(a?.status || '') === '待办' ? 0 : 1
    const sb = String(b?.status || '') === '待办' ? 0 : 1
    if (sa !== sb) return sa - sb
    const pa = PRI[String(a?.priority || '')] ?? 9
    const pb = PRI[String(b?.priority || '')] ?? 9
    if (pa !== pb) return pa - pb
    const ta = Date.parse(String(a?.updated || '')) || 0
    const tb = Date.parse(String(b?.updated || '')) || 0
    if (ta !== tb) return tb - ta
    return String(a?.id || '').localeCompare(String(b?.id || ''))
  })
  const hit = cand[0]
  return hit ? { id: String(hit.id), title: String(hit.title || hit.id) } : null
}

/**
 * 一行 = 一面旗。所有"这一行该显示什么"都在这里算完，模板只摆 ——
 * 免得同一个 target 在模板里被归类三次、还可能各自漂移（Vue 模板里写逻辑最容易出这种）。
 */
const flagRows = computed(() => {
  const rows = Array.isArray(overview.value?.flags) ? overview.value.flags : []
  return rows.map((f: any) => {
    const subject = String(f?.subject || '')
    const t = classifyBlockerTarget(f?.target, projects.value)
    const parked = String(f?.kind || 'waiting') !== 'waiting'
    const next = !parked && t.kind === '项目' && t.projectId ? nextCardOf(t.projectId) : null
    const noneText = parked
      ? '搁置着 —— 不排下一张'
      : !String(f?.target || '').trim()
        ? '没写等谁 —— 先补一句'
        : t.kind === '外部'
          ? '等外面回话；方寸里没有下一张'
          : t.kind === '人'
            ? '等对方回话；方寸里没有下一张'
            : '那边没有待办的卡'
    return {
      id: String(f?.id || subject),
      subject,
      subjectTitle: titleOf(subject),
      subjectIsTask: !!taskTitles.value[subject],
      kindLabel: parked ? '搁置' : '在等',
      targetName: String(t.name || ''),
      note: String(f?.note || ''),
      days: f?.since ? sinceDays(f.since) : null,
      /** 2026-12-09：AI 写回的旗 —— 界内写回标 `ai`，MCP/插件 flag_add 标 `agent`，两种都算 AI 推的 */
      byAi: ['ai', 'agent'].includes(String(f?.by || '')),
      next,
      noneText,
    }
  })
})

async function addFlag(subject: string): Promise<void> {
  if (busy.value) return
  busy.value = true
  try {
    await api()?.flagAdd?.({ subject, kind: 'parked' })
    await load()
  } finally { busy.value = false }
}

/* ── 挂旗小表单（2026-12-06）──────────────────────────────────────────
   为什么要有它：原来「🚩 挂旗」一点就落一面**没有目标**的 parked 旗 ——
   用户原话「我随便点了一个挂旗，根本不知道它是什么意思，不知道它有什么用」。
   现在点它先问一句"在等谁"：填了就 waiting（会进「在等谁」主清单，带目标与天数），
   留空才是搁置（parked）。这样这个按钮的名字和结果对得上。 */
const flagOpen = ref('')
const flagTarget = ref('')
const flagNote = ref('')
function openFlag(subject: string): void {
  flagOpen.value = subject
  flagTarget.value = ''
  flagNote.value = ''
}
function closeFlagForm(): void {
  flagOpen.value = ''
  flagTarget.value = ''
  flagNote.value = ''
}
async function saveFlag(subject: string): Promise<void> {
  if (busy.value) return
  const target = String(flagTarget.value || '').trim()
  busy.value = true
  try {
    await api()?.flagAdd?.({
      subject,
      kind: target ? 'waiting' : 'parked',
      target,
      note: String(flagNote.value || '').trim(),
    })
    closeFlagForm()
    await load()
  } finally { busy.value = false }
}
async function closeFlag(id: string): Promise<void> {
  if (busy.value) return
  busy.value = true
  try {
    await api()?.flagClose?.(id)
    await load()
  } finally { busy.value = false }
}
async function saveWeekly(project: string): Promise<void> {
  if (busy.value) return
  busy.value = true
  try {
    const text = String(weeklyDraft.value[project] || '')
    await api()?.setWeekly?.({ project, text })
    await load()
    weeklyDraft.value = { ...weeklyDraft.value, [project]: text }
  } finally { busy.value = false }
}
</script>
