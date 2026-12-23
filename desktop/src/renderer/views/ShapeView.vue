<!--
  筹划（2026-12-22）

  项目页签下的新子页签：在方寸这边只做入口 / 记录 / 产物 / 签收 / 派单 / 立项。
  对话和“要不要”的按钮全在 DSH 的筹划会话里 —— 这里不摆问题、不设回合、不做证据页。
  记录是 task-data/筹划/<id>.json（独立于任务卡 / 问卷 / 决定）；本组件只读它、签收、挂项目。
-->
<template>
  <section class="sh-view" data-shape-view>
    <div class="sh-hero">
      <div class="sh-hero-copy">
        <h2 class="sh-title">先把要做成什么样说清楚，再写代码。</h2>
        <p class="sh-lead">
          说一句话就行 —— 不用填表、不用先建项目、不用先有任务卡。DSH 会一次问你一件事，
          把几个样子摆出来让你挑；你说“不要”就排除，你说“行了”才出稿。
        </p>
        <ol class="sh-steps" aria-label="怎么用">
          <li><b>1</b><span>说一句话</span></li>
          <li><b>2</b><span>在 DSH 里挑和否</span></li>
          <li><b>3</b><span>说“行了” → 签收 → 派单</span></li>
        </ol>
      </div>
      <div class="sh-composer">
        <label class="sh-label" for="shape-idea">你想做成什么？</label>
        <textarea
          id="shape-idea"
          v-model="draft"
          class="sh-idea"
          data-shape-idea
          :disabled="busy"
          rows="4"
          placeholder="一句话就行。例如：做一个把施工进度一屏看清的本地小工具…"
          @keydown.ctrl.enter.prevent="startShape"
          @keydown.meta.enter.prevent="startShape"
        ></textarea>
        <div class="sh-composer-foot">
          <span class="sh-hint">Ctrl + Enter 也可以；想到哪写到哪，不用整理。</span>
          <Button
            variant="primary"
            size="tool"
            data-shape-start
            :disabled="busy || !draft.trim()"
            @click="startShape"
          >{{ busy ? '正在开…' : '开始筹划' }}</Button>
        </div>
        <p v-if="error" class="sh-error" role="alert" data-shape-error>{{ error }}</p>
        <p v-else-if="notice" class="sh-notice" role="status" data-shape-notice>{{ notice }}</p>
      </div>
    </div>

    <div class="sh-body">
      <aside class="sh-side" aria-label="筹划记录">
        <div class="sh-side-head">
          <h3>筹划记录</h3>
          <span v-if="!listError && !loading" class="sh-count">{{ list.length }}</span>
        </div>
        <p v-if="loading" class="sh-muted">正在读筹划…</p>
        <p v-else-if="listError" class="sh-error" role="alert">{{ listError }}</p>
        <p v-else-if="!list.length" class="sh-empty-side">还没有筹划。上面写一句，就开一间。</p>
        <div v-else class="sh-list">
          <button
            v-for="s in list"
            :key="s.id"
            type="button"
            class="sh-item"
            :class="{ on: s.id === selectedId }"
            :aria-pressed="s.id === selectedId"
            :data-shape-record="s.id"
            @click="select(s.id)"
          >
            <span class="sh-item-top">
              <span class="sh-pill" :class="'is-' + s.status">{{ statusLabel(s.status) }}</span>
              <span class="sh-item-time">{{ when(s.updatedAt) }}</span>
            </span>
            <span class="sh-item-title">{{ s.title }}</span>
            <span class="sh-item-idea">{{ s.idea }}</span>
            <span v-if="s.project" class="sh-item-project" :data-shape-record-project="s.project">已挂到：{{ projectLabel(s.project) }}</span>
          </button>
        </div>
      </aside>

      <div class="sh-detail" data-shape-detail>
        <div v-if="!selectedId && !loading" class="sh-empty">
          <p class="sh-empty-title">从这里开始。</p>
          <p class="sh-empty-copy">
            上面说一句话，就会多一条筹划记录。对话在 DSH 里进行，选项和“要不要”也在那边点；
            这里会接住最后的说明、一眼全的表、签收和派单。
          </p>
        </div>
        <template v-else-if="detail">
          <header class="sh-detail-head">
            <div class="sh-detail-title-row">
              <span class="sh-pill" :class="'is-' + detail.status" data-shape-status>{{ statusLabel(detail.status) }}</span>
              <span class="sh-updated">更新于 {{ when(detail.updatedAt) }}</span>
            </div>
            <h3 class="sh-detail-title" data-shape-detail-title>{{ detail.title }}</h3>
            <blockquote class="sh-quote" data-shape-idea-quote>{{ detail.idea }}</blockquote>
            <p v-if="detailError" class="sh-error" role="alert">{{ detailError }}</p>
            <div class="sh-actions">
              <template v-if="detail.status === 'draft'">
                <Button variant="primary" size="tool" data-shape-talk :disabled="busy" @click="talk(detail)">{{ busy ? '正在开…' : '开始对话' }}</Button>
                <span class="sh-action-hint">对话会在 DSH 里打开；它问、你挑。</span>
              </template>
              <template v-else-if="detail.status === 'talking'">
                <span class="sh-action-hint">对话在 DSH 里，选项和“要不要”也在那边点。这里等它把说明写回来；它不会自己替你说“行了”。</span>
              </template>
              <template v-else-if="detail.status === 'ready'">
                <Button variant="primary" size="tool" data-shape-sign :disabled="busy" @click="sign(detail)">签收这份筹划</Button>
                <Button variant="outline" size="tool" data-shape-open-doc :disabled="busy" @click="openDoc(detail)">打开说明 (.md)</Button>
                <span class="sh-action-hint">看完再签。想改，就回 DSH 里接着说。</span>
              </template>
              <template v-else-if="detail.status === 'signed'">
                <Button variant="primary" size="tool" data-shape-link-open :disabled="busy" @click="openLinkPicker(detail)">挂到已有项目</Button>
                <Button variant="outline" size="tool" data-shape-new-project :disabled="busy" @click="newProject(detail)">新建项目…</Button>
                <Button variant="outline" size="tool" data-shape-open-doc :disabled="busy" @click="openDoc(detail)">打开说明 (.md)</Button>
                <span class="sh-action-hint">选一个已登记项目挂过去，或新建一个；挂上后就能派 DSH 开工。</span>
              </template>
              <template v-else-if="detail.status === 'project'">
                <Button variant="primary" size="tool" data-shape-work :disabled="busy" @click="work(detail)">派给 DSH 开工</Button>
                <Button variant="outline" size="tool" data-shape-copy-prompt :disabled="busy" @click="copyPrompt(detail)">复制开工提示词</Button>
                <Button variant="outline" size="tool" data-shape-open-doc :disabled="busy" @click="openDoc(detail)">打开说明 (.md)</Button>
                <span class="sh-action-hint">已立项：{{ projectLabel(detail.project) }}。派单会带上这份说明和验收标准；没有 DSH 就复制开工提示词丢给任意 AI。</span>
              </template>
              <template v-else-if="detail.status === 'dispatched'">
                <span class="sh-done-line" data-shape-dispatched>已派给 DSH 开工</span>
                <Button variant="outline" size="tool" data-shape-copy-prompt :disabled="busy" @click="copyPrompt(detail)">复制开工提示词</Button>
                <Button variant="outline" size="tool" data-shape-open-doc :disabled="busy" @click="openDoc(detail)">打开说明 (.md)</Button>
                <span class="sh-action-hint">要换别的 AI 开工：复制开工提示词，粘贴过去即可。</span>
              </template>
            </div>
            <p v-if="progressLine" class="sh-progress" data-shape-progress>{{ progressLine }}</p>
          </header>

          <section v-if="detail.sheet" class="sh-sheet" aria-label="一眼全">
            <h4 class="sh-block-title">一眼全</h4>
            <p v-if="sheetFlow" class="sh-flow">{{ sheetFlow }}</p>
            <div v-if="scopeRows.length" class="sh-table-wrap">
              <table class="sh-table">
                <thead>
                  <tr><th scope="col">项</th><th scope="col">做</th><th scope="col">不做</th><th scope="col">留后</th><th scope="col">为什么</th></tr>
                </thead>
                <tbody>
                  <tr v-for="(x, i) in scopeRows" :key="'s' + i">
                    <th scope="row">{{ x.item }}</th>
                    <td>{{ x.do || '—' }}</td>
                    <td>{{ x.dont || '—' }}</td>
                    <td>{{ x.later || '—' }}</td>
                    <td>{{ x.why || '—' }}</td>
                  </tr>
                </tbody>
              </table>
            </div>
            <div v-if="decisionRows.length" class="sh-table-wrap">
              <table class="sh-table">
                <thead>
                  <tr><th scope="col">问题</th><th scope="col">选了什么</th><th scope="col">否了什么</th><th scope="col">为什么</th></tr>
                </thead>
                <tbody>
                  <tr v-for="(x, i) in decisionRows" :key="'d' + i">
                    <th scope="row">{{ x.question }}</th>
                    <td>{{ x.chosen || '—' }}</td>
                    <td>{{ x.rejected || '—' }}</td>
                    <td>{{ x.why || '—' }}</td>
                  </tr>
                </tbody>
              </table>
            </div>
            <p v-if="!sheetFlow && !scopeRows.length && !decisionRows.length" class="sh-muted">这张表还是空的。</p>
          </section>

          <section v-if="detail.doc" class="sh-doc" aria-label="说明">
            <h4 class="sh-block-title">说明</h4>
            <article v-for="sec in docSections" :key="sec.title" class="sh-sec">
              <h5>{{ sec.title }}</h5>
              <p v-if="sec.body">{{ sec.body }}</p>
              <p v-else class="sh-muted">这节还没写。</p>
            </article>
          </section>

          <section v-if="detail.doc || openItems.length" class="sh-open" aria-label="还没定的">
            <h4 class="sh-block-title">还没定的</h4>
            <ul v-if="openItems.length" class="sh-open-list">
              <li v-for="(x, i) in openItems" :key="'o' + i">{{ x }}</li>
            </ul>
            <p v-else class="sh-muted">没有未定项。</p>
          </section>

          <section v-if="rejectedItems.length" class="sh-rej" aria-label="被否掉的选项">
            <h4 class="sh-block-title">已经否掉的（不再重复摆）</h4>
            <ul class="sh-rej-list">
              <li v-for="x in rejectedItems" :key="x.key + (x.roundId || '')">
                <span class="sh-rej-title">{{ x.title || x.key }}</span>
                <span v-if="x.reason" class="sh-rej-reason">{{ x.reason }}</span>
              </li>
            </ul>
          </section>
        </template>
        <div v-else class="sh-empty">
          <p class="sh-empty-copy">正在读这条筹划…</p>
        </div>
      </div>
    </div>

    <Teleport to="body">
      <div v-if="linkPickOpen" class="overlay" @mousedown.self="closeLinkPicker">
        <div
          id="shape-link-modal"
          class="sh-link-modal"
          role="dialog"
          aria-modal="true"
          aria-labelledby="shape-link-title"
          data-shape-link-modal
          @keydown.esc.stop.prevent="closeLinkPicker"
        >
          <h3 id="shape-link-title" class="sh-link-title">挂到已有项目</h3>
          <p class="sh-link-lead">
            这份筹划已经签收。点一行选中，再点下面的“挂到这个项目”，挂上后就能派 DSH 开工；不用再为它新建一个项目。
          </p>
          <input
            v-model="linkQuery"
            class="sh-link-search"
            type="search"
            autocomplete="off"
            placeholder="搜项目名 / ID / 仓库路径…"
            aria-label="搜项目"
            autofocus
            data-shape-link-search
          />
          <div class="sh-link-list" role="listbox" aria-label="已登记项目">
            <button
              v-for="p in linkProjects"
              :key="p.id"
              type="button"
              class="sh-link-row"
              :class="{ on: linkPickId === p.id }"
              role="option"
              :aria-selected="linkPickId === p.id"
              :disabled="linkBusy"
              :data-shape-link-project="p.id"
              @click="pickLinkProject(p)"
            >
              <span class="sh-link-row-top">
                <span class="sh-link-row-name">{{ p.name }}</span>
                <span class="sh-link-row-id">{{ p.id }}</span>
              </span>
              <span class="sh-link-row-repo">{{ p.repo || '仓库路径未登记' }}</span>
            </button>
          </div>
          <p v-if="!linkProjects.length" class="sh-link-empty">
            {{ (ctl.projects || []).length ? '没有匹配的项目，换个词试试。' : '还没有登记过项目，先点下面的“新建项目…”。' }}
          </p>
          <div class="acts">
            <button type="button" class="ghost" :disabled="linkBusy" @click="closeLinkPicker">取消</button>
            <button type="button" class="ghost" :disabled="linkBusy" @click="newFromLinkPicker">新建项目…</button>
            <button
              type="button"
              class="pri"
              :disabled="linkBusy || !linkPickVisible"
              data-shape-link-confirm
              @click="confirmLinkProject"
            >{{ linkBusy ? '正在挂…' : '挂到这个项目' }}</button>
          </div>
        </div>
      </div>
    </Teleport>
  </section>
</template>

<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue'
import Button from '../components/ui/Button.vue'
import { projectLabel } from '../composables/useProjectNames'
import {
  SHAPE_DOC_SECTIONS,
  shapeStatusLabel,
  type ShapeRecord,
  type ShapeSummary,
} from '../../shared/shapePlanning'

const props = defineProps<{ ctl: any }>()
const ctl = props.ctl

const list = ref<ShapeSummary[]>([])
const selectedId = ref('')
const detail = ref<ShapeRecord | null>(null)
const draft = ref('')
const loading = ref(true)
const busy = ref(false)
const error = ref('')
const listError = ref('')
const detailError = ref('')
const notice = ref('')
let timer: ReturnType<typeof setInterval> | null = null
let pollBusy = false
const linkPickOpen = ref(false)
const linkRec = ref<ShapeRecord | null>(null)
const linkPickId = ref('')
const linkQuery = ref('')
const linkBusy = ref(false)

function api(): any {
  return (window as any).tegula
}

function when(iso: unknown): string {
  const s = String(iso || '')
  if (!s) return ''
  try {
    if (typeof ctl?.relativeTime === 'function') {
      const r = ctl.relativeTime(s)
      if (r) return String(r)
    }
  } catch { /* 时间显示失败就用原文 */ }
  return s.slice(0, 16).replace('T', ' ')
}

function statusLabel(s: unknown): string {
  return shapeStatusLabel(s)
}

function notify(msg: string, kind: 'success' | 'error' | 'info' = 'info'): void {
  if (typeof ctl?.showToast === 'function') ctl.showToast(msg, kind)
  else if (kind === 'error') error.value = msg
  else notice.value = msg
}

const docSections = computed(() => {
  const d = detail.value?.doc
  return SHAPE_DOC_SECTIONS.map((s) => ({
    title: s.title,
    body: String((d && (d as any)[s.key]) || '').trim(),
  }))
})
const sheetFlow = computed(() => String(detail.value?.sheet?.flow || '').trim())
const scopeRows = computed(() => {
  const rows = detail.value?.sheet?.scope
  return Array.isArray(rows) ? rows : []
})
const decisionRows = computed(() => {
  const rows = detail.value?.sheet?.decisions
  return Array.isArray(rows) ? rows : []
})
const openItems = computed(() => Array.isArray(detail.value?.open) ? detail.value!.open : [])
const rejectedItems = computed(() => Array.isArray(detail.value?.rejected) ? detail.value!.rejected : [])
const progressLine = computed(() => {
  const d = detail.value
  if (!d) return ''
  const rounds = Array.isArray(d.rounds) ? d.rounds : []
  const answered = rounds.filter((r) => r.answer && r.answer.kind).length
  const rejected = Array.isArray(d.rejected) ? d.rejected.length : 0
  if (d.status === 'talking' && (answered || rejected)) {
    return `DSH 已经问了 ${answered} 问；你否掉了 ${rejected} 个选项。`
  }
  if (d.status === 'draft') return '还没发起对话。'
  if (d.status === 'ready') return '说明和表已经写好，等你签收。'
  if (d.status === 'signed') return '已签收。下一步：挂到已有项目，或新建项目，再派单。'
  return ''
})

const linkProjects = computed(() => {
  const all = Array.isArray(ctl.projects) ? ctl.projects : []
  const q = linkQuery.value.trim().toLowerCase()
  const rows = all
    .filter((p: any) => p && p.id)
    .map((p: any) => ({
      id: String(p.id),
      name: String(p.name || p.id),
      repo: String(p.repo || '').trim(),
    }))
  if (!q) return rows
  return rows.filter((p: any) => [p.id, p.name, p.repo].some((s: string) => s.toLowerCase().includes(q)))
})

const linkPickVisible = computed(() => linkProjects.value.some((p: any) => p.id === linkPickId.value))

async function loadDetail(id = selectedId.value): Promise<void> {
  detailError.value = ''
  if (!id) { detail.value = null; return }
  const a = api()
  if (typeof a?.shapeRead !== 'function') {
    detailError.value = '这个版本的方寸还没有筹划通道 —— 请更新后再试'
    detail.value = null
    return
  }
  try {
    const r: any = await a.shapeRead(id)
    if (r && r.ok === false) {
      detailError.value = String(r.error || '读不到这条筹划')
      return
    }
    if (!r || !r.exists || !r.record) { detail.value = null; return }
    detail.value = r.record as ShapeRecord
  } catch (e: any) {
    detailError.value = '读不到这条筹划：' + String((e && e.message) || e)
  }
}

async function refresh(initial = false): Promise<void> {
  const a = api()
  if (typeof a?.shapeList !== 'function') {
    listError.value = '这个版本的方寸还没有筹划通道 —— 请更新后再试'
    loading.value = false
    return
  }
  try {
    const r: any = await a.shapeList()
    if (r && r.ok === false) {
      listError.value = String(r.error || '读不到筹划列表')
      loading.value = false
      return
    }
    list.value = Array.isArray(r?.records) ? (r.records as ShapeSummary[]) : []
    listError.value = ''
    if (!selectedId.value || !list.value.some((x) => x.id === selectedId.value)) {
      selectedId.value = list.value[0]?.id || ''
    }
    await loadDetail()
  } catch (e: any) {
    listError.value = '读不到筹划列表：' + String((e && e.message) || e)
  } finally {
    loading.value = false
  }
}

async function select(id: string): Promise<void> {
  if (!id || id === selectedId.value) return
  selectedId.value = id
  error.value = ''
  notice.value = ''
  await loadDetail(id)
}

async function startShape(): Promise<void> {
  const idea = draft.value.trim()
  if (!idea) { error.value = '先说一句你想做成什么样'; return }
  if (busy.value) return
  error.value = ''
  notice.value = ''
  const a = api()
  if (typeof a?.shapeStart !== 'function') {
    error.value = '这个版本的方寸还没有筹划通道 —— 请更新后再试'
    return
  }
  busy.value = true
  try {
    const r: any = await a.shapeStart({ idea })
    if (!r || r.ok === false) {
      error.value = String((r && r.error) || '没能开始筹划')
      return
    }
    const rec = r.record as ShapeRecord
    draft.value = ''
    selectedId.value = String(rec?.id || '')
    await refresh(true)
    notice.value = '记录已经留在这里，正在让 DSH 开筹划会话…'
    const ok = await ctl.dispatchShape?.(rec)
    notice.value = ok
      ? '已交给 DSH —— 去 DSH 的会话里挑、否；想清楚后说“行了”，说明和表会出现在这里。'
      : '记录已经建好，但派单没发出去（可能取消了费用确认，或 DSH 派单总闸关着）。修好后点“开始对话”。'
    await refresh(false)
  } catch (e: any) {
    error.value = '没能开始筹划：' + String((e && e.message) || e)
  } finally {
    busy.value = false
  }
}

async function talk(rec: ShapeRecord | null): Promise<void> {
  if (!rec || busy.value) return
  busy.value = true
  error.value = ''
  try {
    const ok = await ctl.dispatchShape?.(rec)
    notify(ok
      ? '已交给 DSH —— 去 DSH 的会话里挑、否；想清楚后说“行了”。'
      : '没发出去：可能取消了费用确认，或 DSH 派单总闸关着。修好后点“开始对话”。', ok ? 'success' : 'error')
    await refresh(false)
  } catch (e: any) {
    notify('没发出去：' + String((e && e.message) || e), 'error')
  } finally {
    busy.value = false
  }
}

async function sign(rec: ShapeRecord | null): Promise<void> {
  if (!rec || busy.value) return
  busy.value = true
  try {
    const r: any = await api()?.shapeSign?.(rec.id)
    if (r && r.ok === false) {
      notify(String(r.error || '签收失败'), 'error')
    } else {
      notify('已签收。下一步：挂到已有项目，或新建项目，再派单。', 'success')
      await refresh(false)
    }
  } catch (e: any) {
    notify('签收失败：' + String((e && e.message) || e), 'error')
  } finally {
    busy.value = false
  }
}

async function openDoc(rec: ShapeRecord | null): Promise<void> {
  if (!rec || busy.value) return
  busy.value = true
  try {
    const a = api()
    const r: any = await a?.shapeExport?.(rec.id)
    if (!r || r.ok === false) {
      notify('导出说明失败：' + ((r && r.error) || '未知原因'), 'error')
      return
    }
    try {
      if (typeof a.openFile === 'function') await a.openFile(r.path)
    } catch { /* 打开失败也不吞掉导出成功的消息 */ }
    notify('说明已生成：' + String(r.relPath || r.path || ''), 'success')
  } catch (e: any) {
    notify('导出说明失败：' + String((e && e.message) || e), 'error')
  } finally {
    busy.value = false
  }
}

function newProject(rec: ShapeRecord | null): void {
  if (!rec) return
  if (typeof ctl?.openNewProjectFromShape !== 'function') {
    notify('这个版本还没有“从筹划新建项目”的入口', 'error')
    return
  }
  ctl.openNewProjectFromShape(rec)
}

function openLinkPicker(rec: ShapeRecord | null): void {
  if (!rec || busy.value) return
  linkRec.value = rec
  linkPickId.value = ''
  linkQuery.value = ''
  linkBusy.value = false
  linkPickOpen.value = true
}

function closeLinkPicker(): void {
  if (linkBusy.value) return
  linkPickOpen.value = false
  linkPickId.value = ''
  linkQuery.value = ''
}

function pickLinkProject(p: any): void {
  if (!p || linkBusy.value) return
  linkPickId.value = String(p.id || '')
}

async function confirmLinkProject(): Promise<void> {
  const rec = linkRec.value
  const pid = linkPickId.value
  if (!rec || !pid || linkBusy.value) return
  if (!linkPickVisible.value) return
  linkBusy.value = true
  try {
    const r: any = await api()?.shapeLinkProject?.(rec.id, pid)
    if (!r || r.ok === false) {
      notify(String((r && r.error) || '没挂上（这个版本的方寸可能还不支持）'), 'error')
      return
    }
    const p = linkProjects.value.find((x: any) => x.id === pid)
    linkPickOpen.value = false
    linkPickId.value = ''
    linkQuery.value = ''
    linkRec.value = null
    notify('已挂到已有项目：' + String((p && p.name) || pid) + '。下一步可以派 DSH 开工。', 'success')
    await refresh(false)
  } catch (e: any) {
    notify('没挂上：' + String((e && e.message) || e), 'error')
  } finally {
    linkBusy.value = false
  }
}

function newFromLinkPicker(): void {
  if (linkBusy.value) return
  const rec = linkRec.value
  linkPickOpen.value = false
  linkPickId.value = ''
  linkQuery.value = ''
  if (rec) newProject(rec)
}

/** 兜底开工（2026-12-23）：把说明全文 + 项目信息 + 技术规范内嵌成提示词，粘给任意 AI 都能开工 */
async function copyPrompt(rec: ShapeRecord | null): Promise<void> {
  if (!rec || busy.value) return
  busy.value = true
  try {
    const r: any = await api()?.shapeWorkPrompt?.(rec.id)
    if (!r || r.ok === false || !r.text) {
      notify(String(r?.error || '生成开工提示词失败（这个版本的方寸可能还没有这个口）'), 'error')
      return
    }
    const text = String(r.text)
    if (typeof ctl?.copyWithToast === 'function') {
      const ok = await ctl.copyWithToast(text, `已复制开工提示词（${text.length} 字），可直接粘给任意 AI`)
      if (!ok) notify('复制失败：剪贴板没写进去', 'error')
    } else {
      try {
        await navigator.clipboard.writeText(text)
        notify('已复制开工提示词，可直接粘给任意 AI', 'success')
      } catch {
        notify('复制失败：当前版本没有剪贴板通道', 'error')
      }
    }
  } catch (e: any) {
    notify('复制开工提示词失败：' + String((e && e.message) || e), 'error')
  } finally {
    busy.value = false
  }
}

async function work(rec: ShapeRecord | null): Promise<void> {
  if (!rec || busy.value) return
  busy.value = true
  try {
    const ok = await ctl.dispatchShapeWork?.(rec)
    notify(ok
      ? '已派给 DSH 开工。回来的活会照这份说明里的验收标准验。'
      : '没发出去：可能取消了费用确认，或 DSH 派单总闸关着。', ok ? 'success' : 'error')
    await refresh(false)
  } catch (e: any) {
    notify('没发出去：' + String((e && e.message) || e), 'error')
  } finally {
    busy.value = false
  }
}

onMounted(() => {
  void refresh(true)
  timer = setInterval(() => {
    if (pollBusy || busy.value) return
    if (typeof document !== 'undefined' && document.hidden) return
    pollBusy = true
    void refresh(false).finally(() => { pollBusy = false })
  }, 2500)
})

onUnmounted(() => {
  if (timer) clearInterval(timer)
})
</script>

<style scoped>
.sh-view {
  display: flex;
  flex-direction: column;
  gap: 16px;
  padding: 4px 0 32px;
  color: var(--ui-foreground);
}

.sh-hero {
  display: grid;
  grid-template-columns: minmax(0, 0.86fr) minmax(0, 1.14fr);
  gap: 24px;
  align-items: start;
  padding: 20px 20px 20px;
  border: 1px solid var(--ui-border);
  border-radius: 14px;
  background: var(--ui-card);
}

.sh-hero-copy {
  min-width: 0;
  padding: 4px 0;
}

.sh-title {
  margin: 4px 0 12px;
  color: var(--ui-foreground);
  font-size: 20px;
  font-weight: 700;
  line-height: 1.4;
}

.sh-lead {
  margin: 0 0 16px;
  max-width: 34em;
  color: var(--ui-muted-foreground);
  font-size: 14px;
  line-height: 1.75;
}

.sh-steps {
  display: flex;
  flex-wrap: wrap;
  gap: 8px 16px;
  margin: 0;
  padding: 0;
  list-style: none;
}

.sh-steps li {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  color: var(--ui-muted-foreground);
  font-size: 13px;
  line-height: 1.5;
}

.sh-steps b {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 20px;
  height: 20px;
  border-radius: 50%;
  background: var(--tint);
  color: var(--ui-primary);
  font-size: 12px;
  font-weight: 700;
}

.sh-composer {
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 12px 12px 12px 16px;
  border: 1px solid var(--line-2);
  border-radius: 12px;
  background: var(--tint-3);
}

.sh-label {
  color: var(--ui-foreground);
  font-size: 14px;
  font-weight: 600;
}

.sh-idea {
  box-sizing: border-box;
  width: 100%;
  min-height: 108px;
  resize: vertical;
  padding: 12px 16px;
  border: 1px solid var(--ui-border);
  border-radius: 10px;
  background: var(--ui-card);
  color: var(--ui-foreground);
  font: inherit;
  font-size: 14px;
  line-height: 1.75;
}

.sh-idea::placeholder {
  color: var(--ui-muted-foreground);
}

.sh-idea:hover:not(:disabled) {
  border-color: var(--accent-soft);
}

.sh-idea:focus-visible {
  outline: none;
  border-color: var(--ui-primary);
  box-shadow: 0 0 0 2px var(--tint);
}

.sh-idea:disabled {
  opacity: 0.65;
}

.sh-composer-foot {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
}

.sh-hint {
  color: var(--ui-muted-foreground);
  font-size: 12px;
  line-height: 1.5;
}

.sh-error {
  margin: 0;
  color: var(--danger-text);
  font-size: 13px;
  line-height: 1.6;
  white-space: pre-wrap;
}

.sh-notice {
  margin: 0;
  color: var(--accent);
  font-size: 13px;
  line-height: 1.6;
  white-space: pre-wrap;
}

.sh-muted {
  margin: 0;
  color: var(--ui-muted-foreground);
  font-size: 13px;
  line-height: 1.6;
}

.sh-body {
  display: grid;
  grid-template-columns: 300px minmax(0, 1fr);
  gap: 20px;
  align-items: start;
}

.sh-side {
  min-width: 0;
  padding: 16px 12px 12px;
  border: 1px solid var(--ui-border);
  border-radius: 14px;
  background: var(--ui-card);
}

.sh-side-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 0 4px 12px;
}

.sh-side-head h3 {
  margin: 0;
  color: var(--ui-foreground);
  font-size: 14px;
  font-weight: 700;
}

.sh-count {
  min-width: 24px;
  padding: 1px 8px;
  border-radius: 999px;
  background: var(--tint);
  color: var(--accent);
  font-size: 12px;
  text-align: center;
}

.sh-list {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.sh-item {
  display: flex;
  flex-direction: column;
  gap: 4px;
  width: 100%;
  box-sizing: border-box;
  padding: 10px 12px 10px 14px;
  border: 1px solid transparent;
  border-left: 3px solid transparent;
  border-radius: 10px;
  background: transparent;
  color: var(--ui-foreground);
  font: inherit;
  text-align: left;
  cursor: pointer;
}

.sh-item:hover {
  background: var(--tint-2);
}

.sh-item.on {
  border-color: var(--line-2);
  border-left-color: var(--ui-primary);
  background: var(--tint);
}

.sh-item:focus-visible {
  outline: 2px solid var(--ui-primary);
  outline-offset: 2px;
}

.sh-item-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.sh-item-time {
  color: var(--ui-muted-foreground);
  font-size: 12px;
  white-space: nowrap;
}

.sh-item-title {
  color: var(--ui-foreground);
  font-size: 14px;
  font-weight: 600;
  line-height: 1.5;
  display: -webkit-box;
  overflow: hidden;
  -webkit-line-clamp: 1;
  -webkit-box-orient: vertical;
}

.sh-item-project {
  display: inline-flex;
  align-items: center;
  max-width: 100%;
  padding: 1px 7px;
  border-radius: 999px;
  background: var(--tint);
  color: var(--ui-primary);
  font-size: 12px;
  line-height: 1.6;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.sh-item-idea {
  color: var(--ui-muted-foreground);
  font-size: 13px;
  line-height: 1.5;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.sh-empty-side {
  margin: 0;
  padding: 12px 8px 16px;
  color: var(--ui-muted-foreground);
  font-size: 13px;
  line-height: 1.7;
}

.sh-detail {
  min-width: 0;
  padding: 20px 20px 24px;
  border: 1px solid var(--ui-border);
  border-radius: 14px;
  background: var(--ui-card);
}

.sh-empty {
  padding: 24px 4px 8px;
}

.sh-empty-title {
  margin: 0 0 8px;
  color: var(--ui-foreground);
  font-size: 20px;
  font-weight: 700;
}

.sh-empty-copy {
  margin: 0;
  max-width: 40em;
  color: var(--ui-muted-foreground);
  font-size: 14px;
  line-height: 1.8;
}

.sh-detail-head {
  padding-bottom: 16px;
  border-bottom: 1px solid var(--ui-border);
}

.sh-detail-title-row {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
  margin-bottom: 8px;
}

.sh-updated {
  color: var(--ui-muted-foreground);
  font-size: 12px;
}

.sh-detail-title {
  margin: 0 0 8px;
  color: var(--ui-foreground);
  font-size: 20px;
  font-weight: 700;
  line-height: 1.4;
}

.sh-quote {
  margin: 0 0 12px;
  padding: 4px 0 4px 12px;
  border-left: 3px solid var(--accent-soft);
  color: var(--ui-muted-foreground);
  font-size: 14px;
  line-height: 1.7;
  white-space: pre-wrap;
}

.sh-actions {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
  margin-top: 12px;
}

.sh-action-hint {
  color: var(--ui-muted-foreground);
  font-size: 13px;
  line-height: 1.6;
}

.sh-done-line {
  color: var(--accent);
  font-size: 13px;
  font-weight: 600;
}

.sh-progress {
  margin: 8px 0 0;
  color: var(--ui-muted-foreground);
  font-size: 13px;
  line-height: 1.6;
}

.sh-pill {
  display: inline-flex;
  align-items: center;
  min-height: 24px;
  padding: 0 8px;
  border: 1px solid var(--ui-border);
  border-radius: 999px;
  background: var(--tint-3);
  color: var(--ui-muted-foreground);
  font-size: 12px;
  font-weight: 600;
  line-height: 1.4;
  white-space: nowrap;
}

.sh-pill.is-talking {
  border-color: var(--info-line);
  background: var(--info-soft);
  color: var(--info-text);
}

.sh-pill.is-ready {
  border-color: var(--warning-line);
  background: var(--warning-soft);
  color: var(--warn-text);
}

.sh-pill.is-signed,
.sh-pill.is-project {
  border-color: var(--success-line);
  background: var(--success-soft);
  color: var(--ok-text);
}

.sh-pill.is-dispatched {
  border-color: var(--accent-soft);
  background: var(--tint);
  color: var(--accent);
}

.sh-block-title {
  margin: 0 0 12px;
  color: var(--ui-foreground);
  font-size: 14px;
  font-weight: 700;
  line-height: 1.5;
}

.sh-sheet,
.sh-doc,
.sh-open,
.sh-rej {
  padding: 16px 0;
  border-bottom: 1px solid var(--ui-border);
}

.sh-rej {
  border-bottom: 0;
  padding-bottom: 0;
}

.sh-flow {
  margin: 0 0 12px;
  padding: 8px 12px;
  border-radius: 8px;
  background: var(--tint);
  color: var(--ui-foreground);
  font-size: 14px;
  line-height: 1.7;
  white-space: pre-wrap;
}

.sh-table-wrap {
  width: 100%;
  overflow-x: auto;
  margin-bottom: 12px;
  border: 1px solid var(--ui-border);
  border-radius: 8px;
}

.sh-table-wrap:last-child {
  margin-bottom: 0;
}

.sh-table {
  width: 100%;
  border-collapse: collapse;
  font-size: 13px;
  line-height: 1.6;
}

.sh-table th,
.sh-table td {
  padding: 8px 12px;
  border-bottom: 1px solid var(--ui-border);
  text-align: left;
  vertical-align: top;
  color: var(--ui-foreground);
}

.sh-table thead th {
  background: var(--tint-3);
  color: var(--ui-muted-foreground);
  font-size: 12px;
  font-weight: 600;
  white-space: nowrap;
}

.sh-table tbody th {
  min-width: 88px;
  font-weight: 600;
}

.sh-table tbody tr:last-child th,
.sh-table tbody tr:last-child td {
  border-bottom: 0;
}

.sh-sec {
  margin: 0 0 16px;
}

.sh-sec:last-child {
  margin-bottom: 0;
}

.sh-sec h5 {
  margin: 0 0 4px;
  color: var(--ui-foreground);
  font-size: 14px;
  font-weight: 600;
  line-height: 1.5;
}

.sh-sec p {
  margin: 0;
  max-width: 78ch;
  color: var(--ui-foreground);
  font-size: 14px;
  line-height: 1.8;
  white-space: pre-wrap;
}

.sh-sec p.sh-muted {
  color: var(--ui-muted-foreground);
}

.sh-open-list,
.sh-rej-list {
  margin: 0;
  padding: 0;
  list-style: none;
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.sh-open-list li {
  padding-left: 14px;
  position: relative;
  color: var(--warn-text);
  font-size: 14px;
  line-height: 1.7;
}

.sh-open-list li::before {
  content: "·";
  position: absolute;
  left: 0;
  font-weight: 700;
}

.sh-rej-list {
  flex-direction: row;
  flex-wrap: wrap;
  gap: 8px;
}

.sh-rej-list li {
  display: inline-flex;
  align-items: baseline;
  gap: 8px;
  padding: 4px 8px;
  border: 1px solid var(--ui-border);
  border-radius: 8px;
  background: var(--tint-3);
  color: var(--ui-foreground);
  font-size: 13px;
  line-height: 1.5;
}

.sh-rej-title {
  color: var(--ui-muted-foreground);
  text-decoration: line-through;
}

.sh-rej-reason {
  color: var(--ui-foreground);
}

.sh-link-modal {
  display: flex;
  flex-direction: column;
  width: min(520px, 92vw);
  max-height: 84vh;
  overflow: hidden;
  padding: 18px 20px 16px;
  border-radius: var(--radius);
  background: var(--card);
  color: var(--ink);
  box-shadow: var(--shadow);
}

.sh-link-title {
  margin: 0 0 8px;
  color: var(--ink);
  font-size: 16px;
  font-weight: 600;
}

.sh-link-lead {
  margin: 0 0 12px;
  color: var(--muted);
  font-size: 13px;
  line-height: 1.65;
}

.sh-link-search {
  width: 100%;
  padding: 8px 10px;
  border: 1px solid var(--border);
  border-radius: 8px;
  background: var(--card);
  color: var(--ink);
  font: inherit;
  font-size: 14px;
}

.sh-link-search:focus {
  outline: 2px solid var(--accent);
  outline-offset: 1px;
}

.sh-link-list {
  display: flex;
  flex-direction: column;
  gap: 6px;
  min-height: 0;
  max-height: min(44vh, 360px);
  margin-top: 10px;
  overflow-y: auto;
  padding-right: 2px;
}

.sh-link-row {
  display: flex;
  flex-direction: column;
  gap: 2px;
  width: 100%;
  padding: 10px 12px;
  border: 1px solid var(--border);
  border-radius: 8px;
  background: var(--card);
  color: var(--ink);
  font: inherit;
  text-align: left;
  cursor: pointer;
}

.sh-link-row:hover:not(:disabled) {
  background: var(--tint-3);
}

.sh-link-row.on {
  border-color: var(--accent);
  background: var(--tint);
  box-shadow: inset 0 0 0 1px var(--accent);
}

.sh-link-row:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 1px;
}

.sh-link-row:disabled {
  opacity: 0.55;
  cursor: default;
}

.sh-link-row-top {
  display: flex;
  align-items: baseline;
  gap: 8px;
  min-width: 0;
}

.sh-link-row-name {
  overflow: hidden;
  color: var(--ui-foreground);
  font-size: 14px;
  font-weight: 600;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.sh-link-row-id {
  flex: none;
  color: var(--ui-muted-foreground);
  font-size: 12px;
  white-space: nowrap;
}

.sh-link-row-repo {
  overflow: hidden;
  color: var(--ui-muted-foreground);
  font-size: 12px;
  line-height: 1.4;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.sh-link-empty {
  margin: 12px 0 0;
  color: var(--ui-muted-foreground);
  font-size: 13px;
  line-height: 1.6;
}

.sh-link-modal .acts {
  margin-top: 14px;
}

@media (max-width: 1100px) {
  .sh-hero {
    grid-template-columns: minmax(0, 1fr);
  }
}

@media (max-width: 900px) {
  .sh-body {
    grid-template-columns: minmax(0, 1fr);
  }
  .sh-side {
    padding-top: 12px;
  }
  .sh-list {
    flex-direction: row;
    overflow-x: auto;
    padding-bottom: 4px;
  }
  .sh-item {
    min-width: 240px;
  }
}
</style>
