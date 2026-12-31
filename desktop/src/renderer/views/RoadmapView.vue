<!--
  路线图（2026-10-23 拆成组件 · 拆分计划第 1 批第 7 块）

  这块是**真正干净**的一块：52 行模板 + 4 个状态/函数，零弹窗、零跨视图状态。
  数据全来自两个 IPC：`aggregateRoadmap`（项目 / 批次 / 任务）与 `suggestMilestones`（阶段里程碑）。

  **2026-10-31 结构重做（暮雨第 7 条）**：这一页服务一个决策 —— **这个项目现在该推哪一批？**
    · 顶部：一行跨项目结论（谁在推、谁卡着、最接近收口的是哪批）；
    · 每个项目：**当前批次**顶到第一行（名字 + 还剩几张 + 进度条），其余批次默认收起；
    · “下一步”仍是那 2-3 张能立刻动的卡，点行进卡。
  批次**数据顺序不动**（`rb-completed` 在前之类是老断言的口径），收起来的只是视觉 ——
  用 `.focus` + CSS 隐藏，DOM 里一条不少（renderer-web 按 `.rp-batch` 数过 2 条）。
-->
<template>
    <main id="board" class="roadmap-view">
      <div class="roadmap-header">
        <h3>规划 · 该推哪一批</h3>
        <div class="roadmap-ctrls">
          <Button variant="ghost" size="tool" @click="loadRoadmap"><LoaderCircle :size="14" aria-hidden="true" /> 刷新</Button>
        </div>
      </div>
      <div class="roadmap-lead">
        按批次看每个项目走到哪。<b>点任意任务行</b>进卡；不知道先干哪个，就从“下一步”挑一个。
      </div>
      <!-- 一行跨项目结论：这一页的"先干什么" -->
      <div class="roadmap-focus-bar" v-if="roadmapData.projects && roadmapData.projects.length">{{ focus.text }}</div>

      <!-- 阶段里程碑（2026-10-11，C 组死通道接回）：按批次前缀 P0/P1/P2/P3 算各阶段完成度，
           例如“核心阶段完成”“功能阶段进行中 60%”—— 一眼看出项目走到哪一段了。
           ⚠ 类名 `.rms-strip` 不能动：renderer-web 按它等"里程碑条出现"。 -->
      <div class="rms-strip" v-if="roadmapMilestones.length">
        <span class="rms-label">阶段里程碑</span>
        <span v-for="(m, i) in roadmapMilestones" :key="i" class="rms-item" :class="'rms-' + m.status">
          <b>{{ m.project_name || projectLabel(m.project) }}</b> · {{ m.milestone }}
          <template v-if="m.status === 'in_progress' && m.progress != null"> {{ m.progress }}%</template>
        </span>
      </div>

      <!-- ══ 真规划阶段（2026-12-08 · 卡 1207-2 / 1207-1 / 1207-3）══════════════
           这三件事是同一个病：这一页叫「规划」，内容却还是旧的路线图逻辑 ——
           按任务卡标题前缀 P0/P1/P2/P3 统计（`tasks.ts` 的 `batchPhaseMap` 写死 4 档），
           **P4 以后全归「其他」**；而真阶段在 `task-data/plans/<项目>.md`（方寸 27 段）。
           于是"规划页"既看不到真规划，也派不了单，更看不到派出去的结果。

           现在这一段用真数据，一行一个阶段：
             · 阶段来自 `plans:get`（真源：计划卡的 `### Pn · 标题`），不是猜前缀；
             · 「上次派单」来自 `dispatchReceipts`（会话存档逐帧解压，见 services/dispatchReceipt）；
             · 已冻结的阶段直接「派给 DSH 做这一格」——**主从视图那两枚按钮没动**，这里是第二个入口。

           ⚠ 旧批次视图整块保留在下面（删掉等于把"该推哪一批"那个问题又扔了）。 -->
      <section class="roadmap-plan" v-if="planDocs.length" data-rm-plan>
        <div class="rm-plan-head">
          <b>作战计划的阶段</b>
          <em>{{ planStageTotal }} 段 · 来自 {{ planDocs.length }} 份计划卡（不是按标题前缀猜的 4 档）</em>
          <!-- 回执被预算截断必须说出来（只算了最近 N 单）—— 静默少几行等于谎报"这些阶段没派过" -->
          <em v-if="receiptTruncated.length" class="rm-plan-trunc" data-rm-trunc>
            · 回执只算了最近 24 单：{{ receiptTruncated.join('、') }} 还有更早的单没算
          </em>
        </div>
        <div class="rm-plan-proj" v-for="doc in planDocs" :key="doc.file" :data-rm-plan-file="doc.file">
          <div class="rm-plan-projname">{{ doc.title || projectOfDoc(doc) }} <span class="rm-plan-file">{{ doc.file }}</span></div>
          <div class="rm-stage" v-for="s in doc.stages" :key="s.id" :data-rm-stage="s.id"
            :class="['rm-stage-' + stageState(s)]">
            <span class="rm-stage-id">{{ s.id }}</span>
            <span class="rm-stage-title">{{ s.title }}</span>
            <span class="st small" :class="'st-' + statusClass(s.status || '待办')">{{ s.status || '未填状态' }}</span>
            <!-- 上次派单回执：派过几次 + 最后一次的结论。没派过就明说「没派过」，不留空白。
                 ⚠ 行上只留**一句摘录**（`shortReceipt`），全文在 title 里 ——
                   截图目检（2026-12-08 plan-stages.png）第一版把整句 reason 铺在行上，
                   一行被撑成一面墙，阶段标题反而看不见了。 -->
            <span class="rm-stage-receipt" :class="receiptClass(doc, s)" :title="receiptTitle(doc, s)">
              <template v-if="receiptOf(doc, s).count">
                上次派单 {{ shortAt(receiptOf(doc, s).last?.at) }} · {{ receiptOf(doc, s).last?.status }}<template
                  v-if="receiptOf(doc, s).count > 1">（共 {{ receiptOf(doc, s).count }} 次）</template>
                <template v-if="shortReceipt(doc, s)">：{{ shortReceipt(doc, s) }}</template>
              </template>
              <template v-else-if="receiptLoadError">读不到派单回执：{{ receiptLoadError }}</template>
              <template v-else>没派过</template>
            </span>
            <Button v-if="canDispatchStage(s)" class="rm-stage-go" variant="primary" size="sm" cost
              :title="'只带这一格（范围/技术方案/参照点/判据）+ 项目记忆 + 已拍板，派给 DSH 做'"
              @click="emit('dispatch-stage', { file: doc.file, project: projectOfDoc(doc), stage: s })">
              <Play :size="14" aria-hidden="true" /> 派给 DSH 做这一格
            </Button>
          </div>
        </div>
      </section>

      <div class="roadmap-content">
        <div v-if="!roadmapData.projects || !roadmapData.projects.length" class="empty-state">
          <div class="empty-icon"><Map :size="24" aria-hidden="true" /></div>
          <div class="empty-text">还没有排过批次的任务</div>
          <div class="empty-sub">给任务卡填上“批次”（如 P0 核心 / 2026-Q3），它们就会按批聚到这里。</div>
        </div>
        <div v-for="(proj, pi) in focus.rows" :key="proj.id" class="roadmap-project"
          :class="{ focus: !showAll[proj.id] }">
          <div class="rp-header">
            <span class="rp-name">{{ proj.name }}</span>
            <span class="rp-health st" :class="'st-' + proj.health">{{ roadmapHealthLabel(proj.health) }}</span>
            <!-- 当前批次：这一页的答案。没有可推的批次就明说，不糊一个空进度条 -->
            <span class="rp-focus" v-if="proj.current">
              现在推 <b>{{ proj.current.name }}</b> · 还剩 {{ proj.remaining }} 张
            </span>
            <span class="rp-focus done" v-else>{{ proj.totalBatches ? '全部批次已收口' : '还没排批' }}</span>
            <Button class="rp-toggle" variant="ghost" size="sm" @click="toggleAll(proj.id)">
              {{ showAll[proj.id] ? '只看当前批次' : '看全部批次（' + proj.totalBatches + '）' }}
            </Button>
          </div>
          <!-- 进度条：只在真有当前批次时出现（0/0 不画） -->
          <div class="rp-bar" v-if="proj.current" :title="proj.current.done + ' / ' + proj.current.total">
            <span class="rp-bar-in" :style="{ width: proj.percent + '%' }"></span>
          </div>
          <!-- 近 14 天趋势（2026-11-03 · task-20261011-002 方案 ①）：
               从 .activity.log + 任务更新时间按天回算。蓝线=未到终态，绿线=已完成；
               数字取最后一天，旁边给出阻塞（只在有阻塞时出现）。 -->
          <div class="rp-trend" v-if="trendOf(proj.id).length" :title="trendTitle(proj.id)">
            <span class="rp-trend-label">近 {{ TREND_DAYS }} 天</span>
            <svg class="rp-spark" viewBox="0 0 120 20" preserveAspectRatio="none" aria-hidden="true">
              <polyline class="rp-spark-line active" :points="sparkPoints(proj.id, 'active')" />
              <polyline class="rp-spark-line done" :points="sparkPoints(proj.id, 'completed')" />
            </svg>
            <span class="rp-trend-now">
              活跃 {{ trendLast(proj.id).active }} · 完成 {{ trendLast(proj.id).completed }}<template
                v-if="trendLast(proj.id).blocked"> · 阻塞 {{ trendLast(proj.id).blocked }}</template>
            </span>
          </div>
          <!-- 2026-10-31 第二轮：没排批次的卡不再伪装成一个“未分类”阶段，
               而是摊在这儿说清欠账有多少、怎么归位。 -->
          <div class="rp-unbatched" v-if="proj.unbatched">
            <TriangleAlert :size="14" aria-hidden="true" /> <b>{{ proj.unbatched }}</b> 张卡没排批次 —— 它们不属于任何阶段，也不会出现在上面。
            <span class="rp-unbatched-hint">在任务里填“批次”（如 P0 核心 / 2026-Q3）就会归位；同一个名字 = 同一批。</span>
          </div>

          <div class="rp-batches">
            <div v-for="batch in batchesOf(pi)" :key="batch.name" class="rp-batch" :class="['rb-' + batch.status, { 'is-current': !!proj.current && batch.name === proj.current.name }]">
              <div class="rb-header">
                <span class="rb-name">{{ batch.name }}</span>
                <span class="rb-count">{{ batch.done }}/{{ batch.total }}</span>
              </div>
              <div class="rb-tasks">
                <div v-for="t in batch.tasks" :key="t.id" class="rb-task rb-click" title="点这张卡进详情"
                  @click="emit('open-task', t.id)">
                  <span class="st small" :class="'st-' + statusClass(t.status)">{{ t.status }}</span>
                  <span class="rb-title">{{ t.title }}</span>
                </div>
              </div>
            </div>
          </div>

          <div class="rp-next" v-if="proj.nextActions && proj.nextActions.length">
            <label>下一步</label>
            <div class="rp-actions">
              <div v-for="a in proj.nextActions" :key="a.taskId" class="rp-action rb-click" title="点这张卡进详情"
                @click="emit('open-task', a.taskId)">
                <span class="st small" :class="a.priority === '高' ? 'st-review' : 'st-todo'">{{ a.priority }}</span>
                {{ a.title }}
              </div>
            </div>
          </div>
        </div>
      </div>
    </main>
</template>

<script setup lang="ts">
import { LoaderCircle, Map, Play, TriangleAlert } from 'lucide-vue-next'
import Button from '../components/ui/Button.vue'
import { computed, onMounted, reactive, ref } from 'vue'
import { statusClass } from '../../shared/status'
import { projectLabel } from '../composables/useProjectNames'
import { focusRoadmap, type RoadmapProjectLike } from '../../shared/roadmapFocus'

const roadmapData = ref<any>({ projects: [] })
/** 阶段里程碑（P0/P1/P2/P3 各阶段完成度），随路线图一起加载 */
const roadmapMilestones = ref<any[]>([])

/**
 * 真规划阶段（2026-12-08 · 卡 1207-2）：`plans:get` 的文档，**一行一个真阶段**。
 *
 * 为什么不用 `roadmapMilestones`：那一条是按**标题前缀**算的（`batchPhaseMap` 只有
 * P0/P1/P2/P3 四档，P4 以后全归「其他」），于是方寸 27 段规划在界面上只剩 4 档 ——
 * 用户看到的"规划"和他写在计划卡里的阶段是两件事。真源是 `task-data/plans/<项目>.md`。
 */
const planDocs = ref<any[]>([])
const planStageTotal = computed(() =>
  planDocs.value.reduce((n, d) => n + ((Array.isArray(d?.stages) ? d.stages.length : 0)), 0))

/**
 * 派单回执（2026-12-08 · 卡 1207-1）：项目 → 回执行。
 * 读失败**必须留话**（`receiptLoadError`）：读不到 ≠ 没派过。
 */
const receiptsByProject = ref<Record<string, any[]>>({})
const receiptLoadError = ref('')
/** 哪些项目的回执被解压预算截断了（界面必须说出来，不许静默少几行） */
const receiptTruncated = ref<string[]>([])

function receiptsFor(projectId: string): any[] {
  return Array.isArray(receiptsByProject.value[String(projectId)]) ? receiptsByProject.value[String(projectId)] : []
}

/** 某阶段派过几次 / 最后一次是哪条（口径与 `shared/dispatchReceipt.summaryOfStage` 一致） */
function receiptOf(doc: any, stage: any): { count: number; last: any | null } {
  const sid = String(stage?.id || '').trim().toUpperCase()
  const pf = String(doc?.file || '').trim()
  const hit = receiptsFor(projectOfDoc(doc)).filter((r) => {
    if (String(r?.stageId || '').trim().toUpperCase() !== sid) return false
    if (pf && r?.planFile && String(r.planFile) !== pf) return false
    return true
  })
  return { count: hit.length, last: hit.length ? hit[0] : null }
}

function shortAt(at: unknown): string {
  const s = String(at || '')
  // 只留「MM-DD」：这一行是摘录，完整时刻在 title 里
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s)
  return m ? `${m[2]}-${m[3]}` : (s ? s.slice(0, 10) : '时间不详')
}

/**
 * 行上那一句摘录（**一句话**，不是整段）。
 *
 * 有结论就用结论的第一句；没有结论（在跑 / 读不到 / 失败）就用 reason 的第一句。
 * 全文都在 `title` 里 —— 行上铺整段会把阶段标题挤没（截图目检抓到的）。
 */
function shortReceipt(doc: any, stage: any): string {
  const r = receiptOf(doc, stage)
  if (!r.last) return ''
  let raw = String(r.last.conclusion || r.last.reason || '').replace(/\s+/g, ' ').trim()
  if (!raw) return ''
  // 先砍掉"——"后面的解释（那是补充说明，title 里能看到全文）
  raw = raw.split('——')[0].trim()
  // 再取第一句（中文句号 / 感叹 / 问号 / 分号都算断点）
  const first = raw.split(/[。！？；]/)[0] || raw
  // ⚠ 上限 28 字：截图目检（12-08 plan-stages.png 第二版）P1 那行 40 字仍会把
  //   「派给 DSH」按钮挤到下一行 —— 行上的字必须短到**不换行**，全文在 title 里。
  return first.length > 28 ? first.slice(0, 28) + '…' : first
}

function receiptTitle(doc: any, stage: any): string {
  const r = receiptOf(doc, stage)
  if (!r.last) return receiptLoadError.value ? '读不到派单回执（不是「没派过」）' : '这一格还没派过'
  const lines = [
    `派过 ${r.count} 次；最后一次 ${String(r.last.at || '').replace('T', ' ').slice(0, 19)}`,
    `状态：${r.last.status} —— ${r.last.reason}`,
    r.last.sessionId ? `会话：${r.last.sessionId}` : '',
    r.last.sessionFile ? `存档：${r.last.sessionFile}` : '',
    r.last.conclusion ? `\n结论：\n${r.last.conclusion}` : '',
  ].filter(Boolean)
  return lines.join('\n')
}

function receiptClass(doc: any, stage: any): string {
  const r = receiptOf(doc, stage)
  if (!r.last) return receiptLoadError.value ? 'rr-unknown' : 'rr-none'
  return ({ 跑完: 'rr-done', 在跑: 'rr-running', 失败: 'rr-failed', 读不到: 'rr-unknown' } as Record<string, string>)[String(r.last.status)] || 'rr-unknown'
}

/** 阶段能不能派：只有**已冻结**的才派（与 PlanView 的 `canDispatchStage` 同一口径） */
function canDispatchStage(s: any): boolean {
  return String(s?.status || '').trim() === '已冻结'
}

/** 给行一个可机检的状态 class（据守/待裁决/已完成三类分开，界面上一眼能分组） */
function stageState(s: any): string {
  const st = String(s?.status || '').trim()
  if (st === '完成') return 'done'
  if (st === '已冻结') return 'frozen'
  if (st.includes('待裁决')) return 'review'
  return 'todo'
}
/** 近 N 天趋势（项目 id → 每天 { active, completed, blocked }）；读不到就空，不糊假线 */
const roadmapTrend = ref<Record<string, any[]>>({})
const TREND_DAYS = 14
function trendOf(id: string): any[] {
  const list = roadmapTrend.value && (roadmapTrend.value as any)[id]
  return Array.isArray(list) ? list : []
}
function trendLast(id: string): { active: number; completed: number; blocked: number } {
  const a = trendOf(id)
  return a.length ? a[a.length - 1] : { active: 0, completed: 0, blocked: 0 }
}
/** 折线坐标：x 按天均分，y 按本项目最大值归一（0 值也落在底边，不画到中间骗人） */
function sparkPoints(id: string, key: 'active' | 'completed'): string {
  const pts = trendOf(id)
  if (!pts.length) return ''
  const max = Math.max(1, ...pts.map((p) => Number(p?.[key]) || 0))
  return pts.map((p, i) => {
    const x = pts.length === 1 ? 0 : (i / (pts.length - 1)) * 120
    const y = 20 - ((Number(p?.[key]) || 0) / max) * 18
    return `${x.toFixed(1)},${y.toFixed(1)}`
  }).join(' ')
}
function trendTitle(id: string): string {
  const lines = trendOf(id).map((p) => `${p.date}：活跃 ${p.active} / 完成 ${p.completed} / 阻塞 ${p.blocked}`)
  lines.push('（窗口前已存在的卡按当前状态计入第一天；这是近似，不是审计）')
  return lines.join('\n')
}
/** 2026-10-31：点任务行 → 打开卡（跳转与落盘在 App，组件只发意图） */
const emit = defineEmits<{
  (e: 'open-task', id: string): void
  /** 阶段派单（2026-12-08 · 卡 1207-3）：与主从视图同一条通道，由 App 的 dispatchStage 落 */
  (e: 'dispatch-stage', payload: { file: string; project: string; stage: any }): void
}>()
/** 哪些项目展开"全部批次"。默认收起 —— 这一页先回答"推哪一批" */
const showAll = reactive<Record<string, boolean>>({})
function toggleAll(id: string): void { showAll[id] = !showAll[id] }

/** 决策视图：当前批次 / 还剩几张 / 排序 / 跨项目结论 —— 算法在 shared/roadmapFocus.ts */
const focus = computed(() => focusRoadmap((roadmapData.value?.projects || []) as RoadmapProjectLike[]))
/** 按 focus 的行顺序取回原始项目；批次顺序保持主进程给的顺序，且**剔除“未分类”**
 *  （2026-10-31：它不是阶段，是欠账 —— 由上面那行 `proj.unbatched` 单独说明） */
function batchesOf(index: number): any[] {
  const row = focus.value.rows[index]
  const raw = (roadmapData.value?.projects || []).find((p: any) => String(p.id) === row?.id)
  return ((raw?.batches || []) as any[]).filter((b) => b && b.name !== '未分类')
}

/**
 * 拉路线图 + 里程碑 + 近 14 天趋势。
 *
 * 三个 IPC 分开 try：任一挂了不该把整页拖空 —— 数据来源不同，失败面也不同。
 * 趋势读不到就空着（不画假线），路线图本身照常显示。
 */
async function loadRoadmap(): Promise<void> {
  try {
    roadmapData.value = await window.tegula.aggregateRoadmap()
  } catch {
    roadmapData.value = { projects: [] }
  }
  try {
    const m: any = await (window as any).tegula.suggestMilestones()
    roadmapMilestones.value = Array.isArray(m) ? m : []
  } catch { roadmapMilestones.value = [] }
  try {
    const t: any = await (window as any).tegula.getRoadmapTrend(TREND_DAYS)
    roadmapTrend.value = (t && typeof t === 'object') ? t : {}
  } catch { roadmapTrend.value = {} }
  await loadPlanStages()
}

/**
 * 真规划阶段 + 派单回执（2026-12-08 · 卡 1207-2 / 1207-1）。
 *
 * 两个口分开 try：计划卡读不到不该把回执一起拖空，反之亦然 —— 失败面不同。
 * ⚠ `plansGet` 不存在（老版本）时说清楚，别静默留白。
 */
async function loadPlanStages(): Promise<void> {
  const tg: any = (window as any).tegula
  try {
    const r: any = typeof tg?.plansGet === 'function' ? await tg.plansGet() : null
    if (!r || r.ok === false) {
      planDocs.value = []
    } else {
      planDocs.value = (Array.isArray(r.docs) ? r.docs : [])
        // 只要真有阶段的：空计划卡不该在规划页占一整块
        .filter((d: any) => d && Array.isArray(d.stages) && d.stages.length)
    }
  } catch { planDocs.value = [] }

  try {
    if (typeof tg?.dispatchReceipts !== 'function') {
      receiptLoadError.value = '这个方寸版本还没有回执通道（升级后才有）'
      receiptsByProject.value = {}
      return
    }
    // 按计划卡上的项目逐个取（项目数 = 计划卡数，很少）
    const map: Record<string, any[]> = {}
    const trunc: string[] = []
    let firstError = ''
    for (const pid of planProjects()) {
      const r: any = await tg.dispatchReceipts(pid)
      if (r && r.ok === false) {
        if (!firstError) firstError = String(r.error || '读不出来')
        map[pid] = []
        continue
      }
      map[pid] = Array.isArray(r?.rows) ? r.rows : []
      // 截断要说出口：只算了最近 N 单时，更早的单在界面上一律显示「没派过」——
      // 那是假话，必须在这里点名。
      if (r && r.truncated === true) trunc.push(pid)
    }
    receiptsByProject.value = map
    receiptTruncated.value = trunc
    receiptLoadError.value = firstError
  } catch (e: any) {
    receiptsByProject.value = {}
    receiptTruncated.value = []
    receiptLoadError.value = String(e?.message || e)
  }
}

/**
 * 计划卡属于哪个项目：优先用 doc 上的 `project`，没有就按**文件名去 `.md`**。
 *
 * 为什么要有这个回落：`PlanDoc.project` 是 2026-11-25 才补进数据层的，
 * 而这个约定（项目 id = 计划卡文件名去 `.md`）从 stage_plan_propose / MCP 读口
 * 一开始就在用。老形状的 doc（或测试夹具）没有那个字段，取不到就等于整块回执消失 ——
 * 那就又变成"看着像没派过"的假象。
 */
function projectOfDoc(d: any): string {
  const p = String(d?.project || '').trim()
  if (p) return p
  return String(d?.file || '').replace(/\\/g, '/').split('/').pop().replace(/\.md$/i, '')
}

/** 计划卡上出现过的项目 id（去重，保持出现顺序） */
function planProjects(): string[] {
  const out: string[] = []
  for (const d of planDocs.value) {
    const p = projectOfDoc(d)
    if (p && !out.includes(p)) out.push(p)
  }
  return out
}

function roadmapHealthLabel(h: string): string {
  return ({ active: '活跃', stuck: '停滞', idle: '空闲' } as Record<string, string>)[h] || h
}

// 进页面就加载（空页 = 说假话）；App.vue 的 loadViewData('roadmap') 已显式空掉
onMounted(() => { void loadRoadmap() })
</script>
