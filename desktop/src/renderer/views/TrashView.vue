<!--
  回收站（2026-10-23 拆成组件 · 拆分计划第 1 批第 8 块）

  这一块**不是一块视图，是一个完整功能**：视图 64 行 + 两个弹窗（按日期清理 / 正文预览）
  + 240 行脚本（列表 / 搜索 / 还原 / 彻底删除 / 多选批量 / 预览读正文）。

  ⚠ 上次我按"视图模板行数"估它是低耦合，估错了；这次按真实总量整块搬。

  一个 prop：`toast`。它没有别的外部依赖 ——
  `confirm` 是原生、`renderBody` 从 `renderer/markdown.ts` 取（与任务详情同源）、
  时间与状态映射从 `shared/` 取。

  ⚠ 删除语义写在最前面，别改：
  一律按**文件名**操作（同一 id 可能有 `x.md` / `x.2.md` 多份历史副本）；
  还原时同名冲突交主进程 moveIntoDir（内容相同去重、不同则新的占规范名、旧的改名保留），
  绝不覆盖、绝不删除。
-->
<template>
    <main id="board" class="trash-view">
      <div class="trash-header">
        <h3>回收站</h3>
        <span class="trash-stats">{{ trashItems.length }} 项<template v-if="filteredTrash.length !== trashItems.length">，筛出 {{ filteredTrash.length }}</template> · {{ trashTotalKb }} KB · 新的在最前<template v-if="hiddenTrashCount"> · 先显示前 {{ visibleTrash.length }} 条</template></span>
        <input v-model="trashQuery" class="trash-search" placeholder="搜 id / 标题 / 文件名…" />
        <!-- 2026-11-29：144 张卡跨项目跨状态混放，只给搜索框等于让人肉翻。只列真的存在的取值 -->
        <select v-model="trashProject" class="trash-filter" data-trash-filter="project" title="按项目筛选（只列回收站里真有的项目）">
          <option value="">全部项目</option>
          <option v-for="p in trashProjects" :key="p" :value="p">{{ projectLabel(p) }}</option>
        </select>
        <select v-model="trashStatus" class="trash-filter" data-trash-filter="status" title="按原状态筛选">
          <option value="">全部状态</option>
          <option v-for="s in trashStatuses" :key="s" :value="s">{{ s }}</option>
        </select>
        <Button class="trash-refresh" variant="ghost" size="tool" @click="loadTrash()" title="重新读取 task-data/.trash">刷新</Button>
        <Button variant="ghost" size="tool" title="按日期批量清理：彻底删除某个日期之前进回收站的所有条目（先预览再确认）"
          @click="openTrashPurge"><CalendarDays :size="14" aria-hidden="true" /> 按日期清理</Button>
        <Button class="batch-mode-btn" variant="ghost" size="tool" :class="{ active: trashBatchMode }" @click="toggleTrashBatchMode"
          title="开启批量选择，点击条目即勾选/取消">
          <span v-if="!trashBatchMode"><ListChecks :size="14" aria-hidden="true" /> 多选</span>
          <span v-else><ListChecks :size="16" aria-hidden="true" /> <i style="color:#fff">{{ selectedTrashBatch.length || 0 }}</i></span>
        </Button>
      </div>
      <div v-if="trashBatchMode" class="batch-bar">
        <span class="batch-count">已选 {{ selectedTrashBatch.length }}</span>
        <Button variant="ghost" size="tool" @click="toggleSelectAllTrash">{{ selectedTrashBatch.length === filteredTrash.length ? '取消全选' : '全选' }}</Button>
        <Button variant="ghost" size="tool" title="批量还原：终态回归档区，其余回活跃区；同名冲突不覆盖" @click="executeBatchTrashRestore">批量还原</Button>
        <Button variant="danger" size="tool" class="danger" title="批量从磁盘彻底删除（会二次确认，不可撤销）" @click="executeBatchTrashPurge">彻底删除</Button>
        <Button variant="ghost" size="tool" title="退出多选模式并清空选择" @click="exitTrashBatch">取消</Button>
      </div>
      <div class="trash-notebar">
        删掉的任务先来这儿 —— 数据没丢，可以还原；“彻底删除”才真的从磁盘删掉，不可撤销。
        <b>点卡片任意位置能看正文</b>，看完再决定删还是留。
      </div>

      <div v-if="trashLoading" class="empty-state"><div class="empty-text">读取中…</div></div>
      <div v-else-if="!trashItems.length" class="empty-state">
        <div class="empty-icon"><Trash2 :size="24" aria-hidden="true" /></div>
        <div class="empty-text">回收站是空的 — 没有已删除的任务</div>
      </div>
      <div v-else-if="!filteredTrash.length" class="empty-state">
        <div class="empty-icon"><Search :size="24" aria-hidden="true" /></div>
        <div class="empty-text">没有匹配“{{ trashQuery }}”的条目</div>
        <Button class="trash-btn" variant="ghost" size="tool" @click="trashQuery = ''">清空搜索</Button>
      </div>
      <div v-else class="trash-list" :class="{ batching: trashBatchMode }">
        <div v-for="it in visibleTrash" :key="it.name" class="trash-item"
          :class="{ selected: trashBatchMode && selectedTrashBatch.includes(it.name) }"
          @click="onTrashItemClick(it, $event)">
          <!-- 2026-09-30 用户第 5 条（卡 task-20260930-005）：显式勾选框 —— 此前选中只有
               边框/底色变化，且 hover 会盖掉它，用户“看不清到底是否选中”。 -->
          <span v-if="trashBatchMode" class="trash-batch-chk"
            :class="{ on: selectedTrashBatch.includes(it.name) }"><Check :size="14" aria-hidden="true" /></span>
          <div class="trash-main"
            :title="trashBatchMode ? '点击勾选/取消勾选' : '点击看正文（只读预览）'">
            <div class="trash-line1">
              <span class="trash-id">{{ it.id }}</span>
              <span class="trash-title">{{ it.title || '(无标题)' }}</span>
              <span v-if="it.status" class="st small" :class="'st-' + statusClass(it.status)">{{ it.status }}</span>
              <span v-if="it.project" class="trash-proj">{{ projectLabel(it.project) }}</span>
            </div>
            <div class="trash-line2">
              <span class="trash-name" :title="it.name">{{ it.name }}</span>
              <span class="trash-meta">· {{ it.bytes || 0 }} B · 删于 {{ it.mtime ? relativeTime(it.mtime) : '—' }}</span>
            </div>
          </div>
          <div class="trash-actions" v-show="!trashBatchMode">
            <Button class="trash-btn" variant="ghost" size="tool" @click="restoreTrashItem(it)" title="还原：终态回“归档”，其余回活跃区；同名冲突不覆盖，旧版改名保留"><Undo2 :size="14" aria-hidden="true" /> 还原</Button>
            <!-- ⚠ 这里保留 `danger` 类、但用 ghost 变体：`.trash-btn.danger`（0,2,0）给的是**红字红框白底**，
                 换成 Button 的 danger 变体就是红底实心 —— 语义没变、观感差一大截。 -->
            <Button class="trash-btn danger" variant="ghost" size="tool" @click="purgeTrashItem(it)" title="从磁盘彻底删除这一份，不可撤销"><Trash2 :size="14" aria-hidden="true" /> 彻底删除</Button>
          </div>
        </div>
      </div>
      <!-- 2026-12-27（卡 0918）：回收站 573 条一次铺 7,758 个节点，切页签会卡。
           先铺前 80 条，余下的点这里再继续加；筛选 / 搜索一变回到第一页。 -->
      <div v-if="hiddenTrashCount" class="trash-more">
        <Button class="trash-btn" variant="ghost" size="tool" @click="showMoreTrash">显示更多（还有 {{ hiddenTrashCount }} 条）</Button>
      </div>

      <!-- 2026-11-29：记忆回收站（暮雨：「眼不见但还能找回，不可检索」）。
           记忆条目移进 memory/.trash/ 后不出现在检索/核心/简报里，但仍能从这里还原。
           ⚠ 2026-12-02（用户截图里「记忆（11）」那条横条压在任务行上）：
             它原来写在 `</main>` **外面** —— 成了组件根上的裸兄弟节点，不在回收站的
             滚动容器里，于是和任务列表互不相干、视觉上叠在一起。
             现在搬进 `<main class="trash-view">`，作为任务列表之后的**第二段**。 -->
      <section class="mem-trash" data-mem-trash>
        <div class="mem-trash-head">
          <b>记忆（{{ memTrash.length }}）</b>
          <span class="hint">已驳回的记忆移到这里：不参与检索、不注入，但能还原。</span>
          <Button variant="ghost" size="tool" @click="loadMemTrash">刷新</Button>
        </div>
        <div v-if="!memTrash.length" class="empty-text">回收站里没有记忆条目</div>
        <div v-for="m in memTrash" :key="m.name" class="trash-item mem-row">
          <!-- 2026-12-02：这里原来用 `.ti-main / .ti-title / .ti-meta / .ti-actions` —— 这四个类
               **没有任何一条 CSS**（全仓搜过），于是记忆条目是一坨没有排版的裸文字。
               现在复用任务行同一套 `.trash-*`：两段长得一样，也不再出现"另起一套类名"的分叉。 -->
          <div class="trash-main">
            <div class="trash-line1">
              <span class="trash-title">{{ m.claim || m.id }}</span>
            </div>
            <div class="trash-line2">
              <span class="trash-meta">{{ m.type || '未分类' }} · {{ m.mtime }} · {{ m.name }}</span>
            </div>
          </div>
          <div class="trash-actions">
            <Button class="trash-btn" variant="ghost" size="tool" @click="restoreMem(m.name)"><Undo2 :size="14" aria-hidden="true" /> 还原</Button>
            <Button class="trash-btn danger" variant="ghost" size="tool" @click="purgeMem(m.name)"><Trash2 :size="14" aria-hidden="true" /> 彻底删除</Button>
          </div>
        </div>
      </section>
    </main>

    <div id="trash-purge-overlay" class="overlay" v-if="trashPurgeOpen" @mousedown.self="closeTrashPurge()">
      <div id="trash-purge-modal">
        <h3>按日期清理回收站</h3>
        <div class="hint">
          彻底删除<b>进回收站时间早于</b>下面所选日期的条目。这里删的是回收站里的文件本身，
          <b>删了就找不回来</b> —— 所以先“预览命中”看清是哪些，再确认。
        </div>
        <div class="lpurge-row">
          <label>早于</label>
          <input v-model="trashPurgeDate" type="date" class="log-filter" @change="resetTrashPurgePreview" />
          <Button variant="ghost" size="tool" @click="setTrashCutoff(7)">7 天前</Button>
          <Button variant="ghost" size="tool" @click="setTrashCutoff(30)">30 天前</Button>
          <Button variant="ghost" size="tool" @click="setTrashCutoff(90)">90 天前</Button>
        </div>
        <div class="lpurge-actions">
          <Button variant="ghost" size="tool" :disabled="trashPurgeBusy" @click="runTrashPurgePreview">预览命中</Button>
          <Button variant="danger" size="tool" class="danger" :disabled="trashPurgeBusy || !trashPurgePreview || !trashPurgePreview.count"
            @click="executeTrashPurge">确认彻底删除</Button>
          <Button variant="ghost" size="tool" @click="closeTrashPurge">取消</Button>
        </div>
        <div v-if="trashPurgePreview" class="lpurge-preview">
          <div><b>将彻底删除 {{ trashPurgePreview.count }} 项</b></div>
          <ul v-if="trashPurgePreview.count" class="lpurge-list">
            <li v-for="(t, i) in trashPurgePreview.titles.slice(0, 8)" :key="i">{{ t }}</li>
            <li v-if="trashPurgePreview.count > 8" class="lpurge-more">…等共 {{ trashPurgePreview.count }} 项</li>
          </ul>
          <div v-else>没有早于该日期的条目，无需清理。</div>
        </div>
      </div>
    </div>

    <div id="trash-preview-overlay" class="overlay" v-if="trashPreview" @mousedown.self="trashPreview = null">
      <div id="trash-preview-modal">
        <h3>
          {{ trashPreview.item.title || trashPreview.item.id }}
          <span class="st" :class="'st-' + statusClass(trashPreview.item.status)">{{ trashPreview.item.status || '—' }}</span>
        </h3>
        <div class="meta">
          <div><span class="k">文件名</span><span class="v">{{ trashPreview.item.name }}</span></div>
          <div><span class="k">ID</span><span class="v">{{ trashPreview.item.id }}</span></div>
          <div><span class="k">项目</span><span class="v">{{ projectLabel(trashPreview.item.project) || '—' }}</span></div>
          <div><span class="k">大小</span><span class="v">{{ trashPreview.item.bytes || 0 }} B</span></div>
          <div><span class="k">删于</span><span class="v">{{ trashPreview.item.mtime ? relativeTime(trashPreview.item.mtime) : '—' }}</span></div>
        </div>
        <div v-if="trashPreview.loading" class="hint">读取中…</div>
        <div v-else-if="trashPreview.error" class="skills-error">{{ trashPreview.error }}</div>
        <div v-else class="trash-preview-body">
          <div v-if="trashPreview.truncated" class="hint">文件很大，只显示前 512 KB</div>
          <div class="trash-preview-text markdown" v-html="renderBody(trashPreview.text)"></div>
        </div>
        <div class="trash-preview-actions">
          <Button class="trash-btn" variant="ghost" size="tool" @click="restoreFromPreview()"><Undo2 :size="14" aria-hidden="true" /> 还原这一份</Button>
          <Button class="trash-btn danger" variant="ghost" size="tool" @click="purgeFromPreview()"><Trash2 :size="14" aria-hidden="true" /> 彻底删除（不可撤销）</Button>
          <Button class="trash-btn" variant="ghost" size="tool" @click="trashPreview = null">关闭</Button>
        </div>
      </div>
    </div>
</template>

<script setup lang="ts">
import { CalendarDays, Check, ListChecks, Search, Trash2, Undo2 } from 'lucide-vue-next'
import { askConfirm } from '../appConfirm'
import { computed, onMounted, ref, watch } from 'vue'
// U1=A（2026-11-11 拍板）：手搓按钮收进 ui 基座（本刀迁 3 个类名：trash-refresh / trash-btn / batch-mode-btn）。
import Button from '../components/ui/Button.vue'
import { relativeTime } from '../../shared/time'
import { projectLabel } from '../composables/useProjectNames'
import { statusClass } from '../../shared/status'
import { renderBody } from '../markdown'
import { filterTrash, distinctValues } from '../../shared/trashFilter'

const props = defineProps<{ toast: (msg: string, type?: 'success' | 'error' | 'info') => void }>()

// 多选状态（2026-09-30 用户补充：回收站也要多选，是常用场景）
const trashBatchMode = ref(false)
const selectedTrashBatch = ref<string[]>([])

// ── 回收站（2026-09-26 卡 034）──────────────────────────────────────────
// 现象：`.trash/` 里有几十个文件、数据完好，但界面没有任何入口，用户以为"东西没了"。
// 语义：一律按**文件名**操作（回收站里同一 id 可能有多份历史副本：`x.md` 与 `x.2.md`），
//       还原时的同名冲突交给主进程的 moveIntoDir（内容相同去重、不同则新的占规范名、
//       旧的改名保留）→ 绝不覆盖、绝不删除。
interface TrashItem {
  name: string
  id: string
  title?: string
  status?: string
  project?: string
  bytes?: number
  mtime?: string
}

const trashItems = ref<TrashItem[]>([])
const trashLoading = ref(false)
const trashQuery = ref('')

/** 回收站条目总占用（KB）—— 几十项时一眼知道"这些垃圾有多大" */
const trashTotalKb = computed(() =>
  Math.round(trashItems.value.reduce((s, x) => s + (x.bytes || 0), 0) / 1024))

/** 回收站内搜索 + 筛选（2026-11-29）：项目 / 原状态 / 关键词，口径在 shared（有独立测试） */
const trashProject = ref('')
const trashStatus = ref('')
const trashProjects = computed(() => distinctValues(trashItems.value, 'project'))
const trashStatuses = computed(() => distinctValues(trashItems.value, 'status'))

const filteredTrash = computed(() =>
  filterTrash(trashItems.value, {
    q: trashQuery.value,
    project: trashProject.value,
    status: trashStatus.value,
  }))

/** 一次最多铺 80 条：573 条回收站条目曾一次铺 7,758 个节点（卡 0918 实测）。 */
const TRASH_PAGE_SIZE = 80
const trashVisibleLimit = ref(TRASH_PAGE_SIZE)
const visibleTrash = computed(() => filteredTrash.value.slice(0, trashVisibleLimit.value))
const hiddenTrashCount = computed(() => Math.max(0, filteredTrash.value.length - visibleTrash.value.length))
function showMoreTrash(): void {
  trashVisibleLimit.value += TRASH_PAGE_SIZE
}
watch([trashQuery, trashProject, trashStatus], () => {
  trashVisibleLimit.value = TRASH_PAGE_SIZE
})

async function loadTrash(): Promise<void> {
  trashLoading.value = true
  try {
    const r = await window.tegula.trashList()
    trashItems.value = (r && r.items) || []
  } catch {
    trashItems.value = []
  } finally {
    trashLoading.value = false
  }
}

async function restoreTrashItem(it: TrashItem): Promise<void> {
  const r = await window.tegula.trashRestore(it.name)
  if (r && r.ok) {
    props.toast(`已还原 ${it.id}${r.archived ? '（回归档区）' : ''}`, 'success')
    await loadTrash()
    // 还原会改任务列表，但**这里不能刷任务**：回收站视图的顶栏计数刻意显示“—”
    // （见 countText 注释），在这儿 loadAll 会把它变成任务条数，自相矛盾。
    // 切回看板时 loadViewData 自己会拉 —— 原来那句 `if (curView !== 'trash')` 于是恒为真，
    // 搬进组件后连判断都不需要了。
  } else {
    props.toast(`还原失败：${(r && r.error) || '未知原因'}`, 'error')
  }
}

async function purgeTrashItem(it: TrashItem): Promise<void> {
  if (!await askConfirm(`彻底删除“${it.title || it.id}”？\n\n文件：${it.name}\n这是从磁盘删除，不可撤销。`)) return
  const r = await window.tegula.trashPurge(it.name)
  if (r && r.ok) {
    props.toast(`已彻底删除 ${it.name}`, 'success')
    await loadTrash()
  } else {
    props.toast(`删除失败：${(r && r.error) || '未知原因'}`, 'error')
  }
}

// ── 按日期清理回收站（2026-10-17 暮雨第 2 条：“删除此之前的所有内容”）──────
// 与“清理已归档日志”同构：先预览、再确认。差别只有一个 —— 那边是软删（移进日志回收站），
// 这边删的是回收站里的文件本身，**不可撤销**，所以文案必须说满。
const trashPurgeOpen = ref(false)
const trashPurgeDate = ref('')
const trashPurgeBusy = ref(false)
const trashPurgePreview = ref<{ count: number; names: string[]; titles: string[] } | null>(null)

/** 本地日历日 → YYYY-MM-DD。⚠ 不能用 toISOString().slice(0,10)：那是 UTC，
    东八区晚上 8 点后会退回前一天，用户选"今天"实际删的是"昨天之前"。 */
function ymdLocal(d: Date): string {
  const p = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`
}

function setTrashCutoff(days: number): void {
  const d = new Date()
  d.setDate(d.getDate() - days)
  trashPurgeDate.value = ymdLocal(d)
  resetTrashPurgePreview()
}

function openTrashPurge(): void {
  setTrashCutoff(30)
  trashPurgeOpen.value = true
}
function closeTrashPurge(): void { trashPurgeOpen.value = false }
function resetTrashPurgePreview(): void { trashPurgePreview.value = null }

/** 预览：命中 = 进回收站时间**早于**所选日期零点。先看清再删，不允许盲删。 */
function runTrashPurgePreview(): void {
  const cutoff = new Date(`${trashPurgeDate.value}T00:00:00`).getTime()
  if (!trashPurgeDate.value || !isFinite(cutoff)) {
    props.toast('先选一个日期', 'error')
    return
  }
  const hits = trashItems.value.filter(it => {
    const t = Date.parse(it.mtime || '')
    return isFinite(t) && t < cutoff
  })
  trashPurgePreview.value = {
    count: hits.length,
    names: hits.map(h => h.name),
    titles: hits.map(h => `${h.title || '(无标题)'} · ${h.id}${h.mtime ? ' · ' + h.mtime.slice(0, 10) : ''}`),
  }
}

async function executeTrashPurge(): Promise<void> {
  const p = trashPurgePreview.value
  if (!p || !p.count || trashPurgeBusy.value) return
  trashPurgeBusy.value = true
  let ok = 0
  try {
    for (const name of p.names) {
      try {
        const r: any = await window.tegula.trashPurge(name)
        if (r?.ok) ok++
      } catch { /* 单条失败不打断整批，最后按成功数报 */ }
    }
  } finally {
    trashPurgeBusy.value = false
  }
  props.toast(ok === p.count ? `已彻底删除 ${ok} 项` : `已删除 ${ok}/${p.count} 项，其余失败`, ok === p.count ? 'success' : 'error')
  trashPurgePreview.value = null
  trashPurgeOpen.value = false
  await loadTrash()
}

// ── 回收站多选（2026-09-30 用户补充：“待办和回收站也加入多选，这些也是常用场景”）──
// 交互与看板/日志/待办同一套：工具条开关 → 点条目勾选 → 悬浮批量栏执行。
// 选中键用 it.name（同 id 可能有同名副本，name = trash 里的文件名，唯一）。
function toggleTrashBatchMode() {
  trashBatchMode.value = !trashBatchMode.value
  if (!trashBatchMode.value) selectedTrashBatch.value = []
  else props.toast('批量模式：点击条目勾选，再从下方批量栏执行', 'success')
}
function toggleTrashBatchSelect(name: string) {
  const idx = selectedTrashBatch.value.indexOf(name)
  if (idx >= 0) selectedTrashBatch.value.splice(idx, 1)
  else selectedTrashBatch.value.push(name)
}
/**
 * 回收站条目点击（2026-09-30 用户第 5 条，卡 task-20260930-005）。
 * 热区从 .trash-main 扩到**整行** —— 行内 padding / 两行之间的空隙原来都是死区，
 * 点了没反应，用户只能“点好几次”碰运气。动作按钮（还原/删除）的点击不参与选择。
 */
function onTrashItemClick(it: TrashItem, e: MouseEvent): void {
  const t = e.target as HTMLElement | null
  if (t && t.closest && t.closest('.trash-actions')) return
  if (trashBatchMode.value) toggleTrashBatchSelect(it.name)
  else openTrashPreview(it)
}
function toggleSelectAllTrash() {
  if (selectedTrashBatch.value.length === filteredTrash.value.length) selectedTrashBatch.value = []
  else selectedTrashBatch.value = filteredTrash.value.map((t: any) => t.name)
}
function exitTrashBatch() {
  selectedTrashBatch.value = []
  trashBatchMode.value = false
}
async function executeBatchTrashRestore() {
  const names = [...selectedTrashBatch.value]
  if (!names.length) return
  let ok = 0
  for (const name of names) {
    try {
      const r: any = await window.tegula.trashRestore(name)
      if (r?.ok) ok++
    } catch { /* skip */ }
  }
  props.toast(`已还原 ${ok}/${names.length} 项`, ok ? 'success' : 'error')
  exitTrashBatch()
  await loadTrash()
  // 回收站还原会改任务列表；与单条还原一致，只在非回收站视图才刷（此刻就在回收站，不用）
}
async function executeBatchTrashPurge() {
  const names = [...selectedTrashBatch.value]
  if (!names.length) return
  if (!await askConfirm(`彻底删除选中的 ${names.length} 项？\n\n将从磁盘删除这些文件，不可撤销：\n` +
    names.slice(0, 10).map(n => `· ${n}`).join('\n') + (names.length > 10 ? `\n…等 ${names.length} 个` : ''))) return
  let ok = 0
  for (const name of names) {
    try {
      const r: any = await window.tegula.trashPurge(name)
      if (r?.ok) ok++
    } catch { /* skip */ }
  }
  props.toast(`已彻底删除 ${ok}/${names.length} 项`, ok ? 'success' : 'error')
  exitTrashBatch()
  await loadTrash()
}

/**
 * 回收站卡片预览（2026-09-26 用户回执：“每个卡片都是不能点的死卡，确认这是设计意图？我可没想要这个”）
 *
 * 之前只有“还原 / 彻底删除”两个按钮 —— 卡片本体点了没反应，想删又怕删错，只能凭标题猜。
 * 现在点卡片任意位置读该文件的**源码正文**（只读），看完再决定；浮层里也给同一对动作。
 * 关闭时机有讲究：动作成功且这一份**真的从列表里消失了**才关，没删掉就把浮层留着（别骗用户）。
 */
interface TrashPreviewState {
  item: TrashItem
  text: string
  truncated: boolean
  loading: boolean
  error: string
}
const trashPreview = ref<TrashPreviewState | null>(null)

async function openTrashPreview(it: TrashItem): Promise<void> {
  trashPreview.value = { item: it, text: '', truncated: false, loading: true, error: '' }
  const t: any = window.tegula
  if (typeof t.trashRead !== 'function') {
    trashPreview.value = { item: it, text: '', truncated: false, loading: false, error: '当前主进程/预加载是旧版本，没有预览通道 —— 托盘右键“退出”后重开' }
    return
  }
  try {
    const r: any = await t.trashRead(it.name)
    if (!trashPreview.value || trashPreview.value.item.name !== it.name) return
    trashPreview.value = r && r.ok
      ? { item: it, text: String(r.text || ''), truncated: !!r.truncated, loading: false, error: '' }
      : { item: it, text: '', truncated: false, loading: false, error: `读不出来：${(r && r.error) || '未知原因'}` }
  } catch (e: any) {
    trashPreview.value = { item: it, text: '', truncated: false, loading: false, error: `读不出来：${e?.message || e}` }
  }
}

async function restoreFromPreview(): Promise<void> {
  const st = trashPreview.value
  if (!st) return
  await restoreTrashItem(st.item)
  if (!trashItems.value.some(x => x.name === st.item.name)) trashPreview.value = null
}

async function purgeFromPreview(): Promise<void> {
  const st = trashPreview.value
  if (!st) return
  await purgeTrashItem(st.item)
  if (!trashItems.value.some(x => x.name === st.item.name)) trashPreview.value = null
}

// ── 记忆回收站（2026-11-29）────────────────────────────────────────────
// 记忆条目移进 memory/.trash/ 后不出现在检索/核心/简报里，但仍能从这里还原。
const memTrash = ref<Array<{ name: string; id?: string; claim?: string; type?: string; mtime?: string }>>([])

async function loadMemTrash(): Promise<void> {
  try {
    const r: any = await (window as any).tegula.memoryTrashList()
    memTrash.value = (r && r.items) || []
  } catch {
    memTrash.value = []
  }
}

async function restoreMem(name: string): Promise<void> {
  const r: any = await (window as any).tegula.memoryTrashRestore(name)
  props.toast(r && r.ok ? '已还原这条记忆' : '还原失败：' + String((r && r.error) || ''), r && r.ok ? 'success' : 'error')
  await loadMemTrash()
}

async function purgeMem(name: string): Promise<void> {
  if (!await askConfirm('彻底删除这条记忆？不可撤销。')) return
  const r: any = await (window as any).tegula.memoryTrashPurge(name)
  props.toast(r && r.ok ? '已彻底删除' : '删除失败：' + String((r && r.error) || ''), r && r.ok ? 'success' : 'error')
  await loadMemTrash()
}

// 进页面就拉（空页＝说假话）；App.vue 的 loadViewData('trash') 已显式空掉
onMounted(() => { void loadTrash(); void loadMemTrash() })
</script>

<style scoped>
.trash-more { display: flex; justify-content: center; margin: 12px 0 4px; }
</style>
