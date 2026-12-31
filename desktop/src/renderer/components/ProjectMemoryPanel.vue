<template>
  <section class="pm-panel" aria-label="项目记忆">
    <div class="pm-toolbar">
      <div class="pm-toolbar-main">
        <b class="pm-h">项目记忆</b>
        <span class="pm-sub">每项目一页：是什么 / 发到哪一版 / 到哪 / 交付过什么 / 边界 / 下一步。草稿要你通过才算有效。</span>
        <span class="pm-counts" data-pm-counts>草稿 {{ draftCount }} · 有效 {{ validCount }}</span>
      </div>
      <Button size="tool" variant="ghost" :disabled="busy || refreshAllBusy" title="给所有登记项目各生成一页草稿；有效页不动" @click="refreshAllAsk = true">
        全部生成草稿
      </Button>
      <Button size="tool" variant="ghost" :disabled="busy" title="重新读磁盘上的项目记忆页" @click="loadList()">
        刷新
      </Button>
    </div>

    <div v-if="refreshAllAsk" class="pm-refresh-ask" data-pm-refresh-all>
      <span>给全部登记项目各生成一页草稿？先读章程 / 日志 / 卡 / 决定 / 项目 README；有效页不会被覆盖。</span>
      <Button size="tool" variant="primary" :disabled="refreshAllBusy" @click="refreshAllDrafts">
        {{ refreshAllBusy ? '生成中…' : '确认全部生成' }}
      </Button>
      <Button size="tool" variant="ghost" :disabled="refreshAllBusy" @click="refreshAllAsk = false">取消</Button>
    </div>

    <div v-if="err" class="pm-err">{{ err }}</div>

    <div class="pm-layout">
      <aside class="pm-list" aria-label="项目列表">
        <div class="pm-filter" data-pm-filter>
          <button type="button" class="memview-filter" :class="{ on: listFilter === 'all' }" @click="listFilter = 'all'">全部 {{ items.length }}</button>
          <button type="button" class="memview-filter" :class="{ on: listFilter === 'draft' }" @click="listFilter = 'draft'">待通过 {{ draftCount }}</button>
          <button type="button" class="memview-filter" :class="{ on: listFilter === 'valid' }" @click="listFilter = 'valid'">有效 {{ validCount }}</button>
        </div>
        <button v-for="p in shownItems" :key="p.project" type="button" class="pm-item"
          :class="{ on: p.project === selected }" @click="select(p.project)">
          <span class="pm-item-top">
            <span class="pm-name">{{ p.name || p.project }}</span>
            <span class="pm-status" :class="statusClass(p.status)">{{ p.status || '未标注' }}</span>
          </span>
          <span class="pm-item-meta">{{ projectLabel(p.project) }} · {{ p.updated || '未更新' }}</span>
          <span class="pm-item-preview">{{ p.preview || '（正文为空）' }}</span>
        </button>
        <div v-if="!shownItems.length && !busy" class="pm-empty">
          <template v-if="items.length">这个筛选下没有页面；切回“全部”。</template>
          <template v-else>还没有项目记忆页。先运行 <code>python scripts/gen-project-memory.py --all</code> 生成草稿。</template>
        </div>
      </aside>

      <div class="pm-detail">
        <template v-if="page">
          <div class="pm-dhead">
            <div class="pm-dtitle">
              <b>{{ page.name || page.project }}</b>
              <span class="pm-id">{{ projectLabel(page.project) }}</span>
              <span class="pm-status" :class="statusClass(page.status)">{{ page.status || '未标注' }}</span>
            </div>
            <div class="pm-actions">
              <Button v-if="page.status !== '有效' && page.status !== '过期'" size="sm" variant="primary" :disabled="busy"
                title="通过后状态变“有效”，并写今天的核实日期" @click="setStatus('有效')">
                通过
              </Button>
              <Button v-if="page.status !== '过期'" size="sm" variant="ghost" :disabled="busy"
                title="标为过期：仍然保留这一页，但会被标明可能过期" @click="setStatus('过期')">
                标为过期
              </Button>
              <Button v-if="page.status === '过期'" size="sm" variant="ghost" :disabled="busy"
                title="恢复为有效，并写今天的核实日期" @click="setStatus('有效')">
                恢复有效
              </Button>
              <Button size="sm" variant="ghost" :disabled="busy" @click="toggleEdit()">
                {{ editing ? '取消编辑' : '编辑' }}
              </Button>
            </div>
          </div>
          <div class="pm-meta">
            更新 {{ page.updated || '—' }} · 核实 {{ page.review || '未核实' }} · {{ page.chars }} 字
            <span v-if="page.stale" class="pm-stale">{{ page.reviewAgeDays }} 天前核实，可能过期</span>
          </div>
          <div v-if="page.hint" class="pm-hint">{{ page.hint }}</div>
          <div v-if="refreshMsg" class="pm-ok">{{ refreshMsg }}</div>
          <div v-if="!editing" class="pm-tools">
            <Button size="tool" variant="ghost" data-pm-refresh :disabled="busy || refreshBusy"
              :title="page.status === '有效' ? '重新生成会把这一页换新内容并标回草稿，需要重新通过' : '调用仓库里的 gen-project-memory.py；只覆盖草稿'"
              @click="refreshAsk = true">
              {{ page.status === '有效' ? '重新生成（改回草稿）' : '重新生成草稿' }}
            </Button>
            <span class="pm-tip">{{ page.status === '有效' ? '有效页改内容必须重新走“通过”，不会悄悄换掉你签过的版本。' : '只覆盖草稿；有效页不会被覆盖。' }}</span>
          </div>
          <div v-if="refreshAsk" class="pm-refresh-ask" data-pm-refresh-ask>
            <span v-if="page.status === '有效'">这一页现在是“有效”。重新生成会把内容换成新草稿并标回“草稿”，需要你重新通过；旧正文会先备份。确认？</span>
            <span v-else>重新生成这一页草稿？先读章程 / 日志 / 卡 / 决定；有效页不会被覆盖。</span>
            <Button size="tool" variant="primary" :disabled="refreshBusy" @click="refreshDraft">
              {{ refreshBusy ? '生成中…' : '确认生成' }}
            </Button>
            <Button size="tool" variant="ghost" :disabled="refreshBusy" @click="refreshAsk = false">取消</Button>
          </div>
          <template v-if="editing">
            <textarea v-model="draft" class="pm-editor" spellcheck="false"
              aria-label="编辑项目记忆正文"></textarea>
            <div class="pm-actions pm-actions-bottom">
              <Button size="sm" variant="primary" :disabled="busy || !draft.trim()" @click="save()">保存正文</Button>
              <Button size="sm" variant="ghost" :disabled="busy" @click="toggleEdit()">取消</Button>
              <span class="pm-tip">只改正文；状态用上面的“通过 / 标为过期”。</span>
            </div>
          </template>
          <div v-else class="pm-md" v-html="rendered"></div>
        </template>
        <div v-else class="pm-empty">
          {{ busy ? '读项目中…' : '选左边一个项目，或从项目页点“项目记忆”跳过来。' }}
        </div>
      </div>
    </div>
  </section>
</template>

<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import Button from './ui/Button.vue'
import { projectLabel } from '../composables/useProjectNames'

const props = defineProps<{ initialProject?: string }>()
const emit = defineEmits<{ (e: 'count', n: number): void }>()

const items = ref<any[]>([])
const selected = ref('')
const page = ref<any>(null)
const busy = ref(false)
const err = ref('')
const editing = ref(false)
const draft = ref('')
const refreshAsk = ref(false)
const refreshBusy = ref(false)
const refreshMsg = ref('')
const refreshAllAsk = ref(false)
const refreshAllBusy = ref(false)
const listFilter = ref<'all' | 'draft' | 'valid'>('all')

const draftCount = computed(() => items.value.filter((x) => x.status === '草稿').length)
const validCount = computed(() => items.value.filter((x) => x.status === '有效').length)
/** 待通过排前面：内容升级后一屏就能从第一张开始点“通过”。 */
const shownItems = computed(() => {
  const rank = (s: string) => (s === '草稿' ? 0 : s === '有效' ? 1 : s === '过期' ? 2 : 3)
  const rows = items.value
    .filter((x) => listFilter.value === 'all'
      || (listFilter.value === 'draft' && x.status === '草稿')
      || (listFilter.value === 'valid' && x.status === '有效'))
    .slice()
  rows.sort((a, b) => rank(a.status) - rank(b.status) || String(a.project).localeCompare(String(b.project)))
  return rows
})

/** 项目记忆是 Markdown；这里只做一层极小的安全渲染（转义后认 # / - / ** / `）。 */
function escHtml(s: string): string {
  return String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}
function inlineMd(s: string): string {
  return escHtml(s)
    .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
    .replace(/`([^`]+)`/g, '<code>$1</code>')
}
function renderMd(text: string): string {
  const out: string[] = []
  let inList = false
  const closeList = () => { if (inList) { out.push('</ul>'); inList = false } }
  for (const raw of String(text || '').split(/\r?\n/)) {
    const line = raw.replace(/\s+$/, '')
    if (!line.trim()) { closeList(); continue }
    if (/^- /.test(line)) {
      if (!inList) { out.push('<ul>'); inList = true }
      out.push('<li>' + inlineMd(line.slice(2)) + '</li>')
      continue
    }
    closeList()
    if (/^### /.test(line)) { out.push('<h4>' + inlineMd(line.slice(4)) + '</h4>'); continue }
    if (/^## /.test(line)) { out.push('<h3>' + inlineMd(line.slice(3)) + '</h3>'); continue }
    if (/^# /.test(line)) { out.push('<h2>' + inlineMd(line.slice(2)) + '</h2>'); continue }
    if (/^> /.test(line)) { out.push('<blockquote>' + inlineMd(line.slice(2)) + '</blockquote>'); continue }
    out.push('<p>' + inlineMd(line) + '</p>')
  }
  closeList()
  return out.join('')
}
const rendered = computed(() => {
  // 页面标题 `# 方寸 · 项目记忆` 在详情里是重复的（上面已经有项目名），
  // 去掉它，避免正文 H2 比详情标题还大；正文自己的 `##` 节保留。
  const body = String(page.value?.text || '').replace(/^#\s+[^\n]*\r?\n+/, '')
  return renderMd(body)
})

function api(): any { return (window as any).tegula || {} }

function statusClass(s: string): string {
  if (s === '有效') return 'st-valid'
  if (s === '草稿') return 'st-draft'
  if (s === '过期') return 'st-expired'
  return 'st-unknown'
}

async function loadList(): Promise<void> {
  busy.value = true
  err.value = ''
  try {
    const r: any = await api().memoryProjectList?.()
    if (!r) {
      err.value = '当前方寸版本还没有项目记忆读口（需要重启/升级方寸）。'
      return
    }
    if (r.ok === false) {
      err.value = '读取项目记忆列表失败。'
      return
    }
    items.value = Array.isArray(r.items) ? r.items : []
    emit('count', Number(r.total) || items.value.length)
    const want = String(props.initialProject || selected.value || '').trim()
    if (!selected.value && items.value.length) selected.value = items.value[0].project
    if (want && items.value.some((x) => x.project === want)) selected.value = want
    if (selected.value) await select(selected.value)
  } catch (e: any) {
    err.value = '读取项目记忆列表失败：' + String((e && e.message) || e)
  } finally {
    busy.value = false
  }
}

async function select(project: string): Promise<void> {
  selected.value = project
  busy.value = true
  err.value = ''
  editing.value = false
  try {
    const r: any = await api().memoryProjectRead?.(project)
    if (!r) {
      err.value = '当前方寸版本还没有项目记忆读口（需要重启/升级方寸）。'
      page.value = null
      return
    }
    if (r.ok === false) {
      err.value = r.error || '读不到这个项目的记忆。'
      page.value = null
      return
    }
    page.value = r
    draft.value = String(r.text || '')
  } catch (e: any) {
    err.value = '读不到这个项目的记忆：' + String((e && e.message) || e)
    page.value = null
  } finally {
    busy.value = false
  }
}

async function setStatus(status: string): Promise<void> {
  if (!page.value) return
  const finished = page.value.project
  busy.value = true
  err.value = ''
  try {
    const r: any = await api().memoryProjectSetStatus?.(finished, status)
    if (!r || r.ok === false) {
      err.value = (r && r.error) || '改状态失败（可能当前版本还没有这个入口）。'
      return
    }
    await loadList()
    // 通过后自动跳到下一张草稿：内容升级后 16 页要逐页过，不该点一张再翻一次列表。
    if (status === '有效') {
      const next = items.value.find((x) => x.project !== finished && x.status === '草稿')
      if (next) await select(next.project)
    }
  } catch (e: any) {
    err.value = '改状态失败：' + String((e && e.message) || e)
  } finally {
    busy.value = false
  }
}

function toggleEdit(): void {
  if (!page.value) return
  if (editing.value) {
    editing.value = false
    draft.value = String(page.value.text || '')
  } else {
    draft.value = String(page.value.text || '')
    editing.value = true
  }
}

async function save(): Promise<void> {
  if (!page.value) return
  const body = draft.value.trim()
  if (!body) { err.value = '正文不能为空。'; return }
  busy.value = true
  err.value = ''
  try {
    const r: any = await api().memoryProjectSave?.(page.value.project, body)
    if (!r || r.ok === false) {
      err.value = (r && r.error) || '保存失败（可能当前版本还没有这个入口）。'
      return
    }
    editing.value = false
    await select(page.value.project)
    await loadList()
  } catch (e: any) {
    err.value = '保存失败：' + String((e && e.message) || e)
  } finally {
    busy.value = false
  }
}

async function refreshDraft(): Promise<void> {
  if (!page.value || refreshBusy.value) return
  const forceValid = page.value.status === '有效'
  refreshBusy.value = true
  err.value = ''
  refreshMsg.value = ''
  try {
    const r: any = await api().memoryProjectGenerate?.(page.value.project, false, forceValid)
    if (!r || r.ok === false) {
      err.value = '生成失败：' + String((r && r.error) || '主进程没有返回成功')
      refreshAsk.value = false
      return
    }
    refreshAsk.value = false
    const bak = String((r && r.backup) || '')
    refreshMsg.value = (forceValid
      ? '已重生成并标回“草稿”：请重新点“通过”'
      : '草稿已重新生成（有效页不会被覆盖）')
      + (bak ? '（旧正文备份在 ' + bak + '）' : '')
    await loadList()
  } catch (e: any) {
    err.value = '生成失败：' + String((e && e.message) || e)
  } finally {
    refreshBusy.value = false
  }
}

async function refreshAllDrafts(): Promise<void> {
  if (refreshAllBusy.value) return
  refreshAllBusy.value = true
  err.value = ''
  refreshMsg.value = ''
  try {
    const r: any = await api().memoryProjectGenerate?.('', true, false)
    if (!r || r.ok === false) {
      err.value = '生成失败：' + String((r && r.error) || '主进程没有返回成功')
      refreshAllAsk.value = false
      return
    }
    refreshAllAsk.value = false
    const bak = String((r && r.backup) || '')
    refreshMsg.value = '全部草稿已生成（有效页不会被覆盖）' + (bak ? '（旧正文备份在 ' + bak + '）' : '')
    await loadList()
  } catch (e: any) {
    err.value = '生成失败：' + String((e && e.message) || e)
  } finally {
    refreshAllBusy.value = false
  }
}

watch(() => props.initialProject, (id) => {
  if (id && items.value.some((x) => x.project === id)) void select(id)
  else if (id) void loadList()
}, { immediate: false })

onMounted(() => { void loadList() })
</script>

<style scoped>
.pm-panel { display: flex; flex-direction: column; gap: 12px; }
.pm-toolbar { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 4px 0 8px; }
.pm-toolbar-main { display: flex; align-items: baseline; gap: 12px; flex-wrap: wrap; }
.pm-h { font-size: 16px; color: var(--ui-foreground); }
.pm-sub { font-size: 14px; color: var(--ui-muted-foreground); }
.pm-counts { font-size: 12px; color: var(--ui-muted-foreground); padding: 1px 8px; border: 1px solid var(--ui-border); border-radius: 999px; }
.pm-filter { display: flex; flex-wrap: wrap; gap: 4px; margin-bottom: 4px; }
.pm-filter button {
  appearance: none; border: 1px solid var(--ui-border); background: var(--ui-card);
  color: var(--ui-muted-foreground); border-radius: 7px; padding: 4px 8px;
  font: inherit; font-size: 12px; cursor: pointer; min-height: 28px;
}
.pm-filter button:hover { background: var(--ui-accent); }
.pm-filter button:focus-visible { outline: 2px solid var(--ui-primary); outline-offset: 2px; }
.pm-filter button.on { border-color: var(--ui-primary); color: var(--ui-primary); font-weight: 600; }
.pm-err { padding: 8px 12px; border: 1px solid var(--ui-destructive); border-radius: 8px; color: var(--ui-destructive); font-size: 14px; }
.pm-layout { display: grid; grid-template-columns: 264px minmax(0, 1fr); gap: 16px; align-items: start; }
.pm-list { display: flex; flex-direction: column; gap: 4px; max-height: 66vh; overflow: auto; padding-right: 4px; }
.pm-item { appearance: none; border: 1px solid var(--ui-border); background: var(--ui-card); color: var(--ui-foreground); border-radius: 8px; padding: 8px 12px; text-align: left; cursor: pointer; display: flex; flex-direction: column; gap: 4px; font: inherit; }
.pm-item:hover { background: var(--ui-accent); }
.pm-item:focus-visible { outline: 2px solid var(--ui-primary); outline-offset: 2px; }
.pm-item.on { border-color: var(--ui-primary); box-shadow: inset 3px 0 0 var(--ui-primary); }
.pm-item-top { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
.pm-name { font-size: 14px; font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.pm-item-meta { font-size: 12px; color: var(--ui-muted-foreground); }
.pm-item-preview { font-size: 12px; color: var(--ui-muted-foreground); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.pm-status { flex: 0 0 auto; font-size: 12px; line-height: 20px; padding: 0 8px; border-radius: 999px; border: 1px solid var(--ui-border); color: var(--ui-muted-foreground); }
.pm-status.st-valid { color: var(--ui-success); border-color: var(--ui-success); }
.pm-status.st-draft { color: var(--ui-primary); border-color: var(--ui-primary); }
.pm-status.st-expired { color: var(--ui-destructive); border-color: var(--ui-destructive); }
.pm-detail { min-width: 0; display: flex; flex-direction: column; gap: 8px; }
.pm-dhead { display: flex; align-items: flex-start; justify-content: space-between; gap: 12px; flex-wrap: wrap; }
.pm-dtitle { display: flex; align-items: baseline; gap: 8px; flex-wrap: wrap; font-size: 14px; }
.pm-id { font-size: 12px; color: var(--ui-muted-foreground); }
.pm-actions { display: flex; align-items: center; gap: 4px; flex-wrap: wrap; }
.pm-actions-bottom { padding-top: 4px; }
.pm-meta { font-size: 12px; color: var(--ui-muted-foreground); }
.pm-stale { color: var(--ui-destructive); margin-left: 8px; }
.pm-hint { font-size: 14px; line-height: 1.6; color: var(--ui-muted-foreground); padding: 8px 12px; border-left: 3px solid var(--ui-primary); background: var(--ui-accent); border-radius: 4px; }
.pm-md { max-height: 58vh; overflow: auto; padding: 12px 16px; border: 1px solid var(--ui-border); border-radius: 8px; background: var(--ui-card); color: var(--ui-foreground); font-size: 14px; line-height: 1.7; word-break: break-word; }
.pm-md h2 { margin: 0 0 8px; font-size: 16px; font-weight: 700; }
.pm-md h3 { margin: 16px 0 8px; font-size: 14px; font-weight: 700; }
.pm-md h4 { margin: 12px 0 4px; font-size: 14px; font-weight: 700; }
.pm-md p { margin: 0 0 8px; }
.pm-md ul { margin: 0 0 8px; padding-left: 20px; }
.pm-md li { margin: 4px 0; }
.pm-md strong { font-weight: 600; }
.pm-md code { padding: 0 4px; border-radius: 4px; background: var(--ui-accent); font-size: 12px; }
.pm-md blockquote { margin: 4px 0 8px; padding: 4px 8px; border-left: 3px solid var(--ui-border); color: var(--ui-muted-foreground); }
.pm-editor { width: 100%; min-height: 360px; max-height: 58vh; padding: 12px 16px; border: 1px solid var(--ui-border); border-radius: 8px; background: var(--ui-card); color: var(--ui-foreground); font: inherit; font-size: 14px; line-height: 1.7; resize: vertical; }
.pm-tip { font-size: 12px; color: var(--ui-muted-foreground); }
.pm-tools { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.pm-refresh-ask { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; padding: 8px 12px; border: 1px solid var(--ui-warning); border-radius: 8px; background: var(--ui-accent); font-size: 12px; line-height: 1.6; }
.pm-ok { font-size: 12px; color: var(--ui-success); }
.pm-empty { padding: 24px 16px; border: 1px dashed var(--ui-border); border-radius: 8px; color: var(--ui-muted-foreground); font-size: 14px; }
.pm-empty code { font-size: 12px; }
@media (max-width: 900px) {
  .pm-layout { grid-template-columns: 1fr; }
  .pm-list { max-height: 240px; }
}
</style>
