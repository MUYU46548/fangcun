<!--
  规划派单弹窗（2026-11-26）

  为什么要有它：原来「让 DSH 做规划」点一下 = 直接发全项目派单，用户既没机会写
  "只规划哪一块"，也不知道它到底会产什么。用户 2026-11-26 拍板了三种落地：
    · 定向 → 一张「规划备忘」（作战计划页有家），不建阶段卡；
    · 全项目 → 没已批准澄清卷时先出卷，有卷时逐格提成阶段卡；
    · 两种模式共用现有派单管子（context:dispatchMessage），不新增 IPC。

  ⚠ 这个弹窗本身就是花钱确认：不再叠原来的 costAsk（用户 2026-11-25 设计卡明确）。
  ⚠ 不加新的顶栏 / 项目页按钮 —— 只改已有「让 DSH 做规划」的行为。
-->
<template>
  <div class="overlay" @mousedown.self="emit('close')">
    <div class="plan-send" data-plan-send @paste="onPaste"
      @dragenter.prevent="onDragEnter" @dragleave="onDragLeave" @dragover.prevent @drop.prevent="onDrop">
      <div class="ps-hd">
        <b>让 DSH 做规划 · {{ projectName || project }}</b>
        <span class="ps-sub">会写一份规划派单，并在 DSH 里开一个新会话；DSH 会用你配置的模型读仓库，可能产生真实费用。</span>
      </div>

      <div class="ps-guide">
        新主线：只出题 → 你复核模型题 → 再出题 → 在“问卷”页答 → 生成规划文档 → 回规划页批准。定向 / 全项目是旧的阶段卡流程。
      </div>
      <div class="ps-modes">
        <label class="ps-mode" :class="{ on: mode === 'asks' }">
          <input type="radio" value="asks" v-model="mode" />
          <span class="ps-mode-t">只出题 <em>主线第一步</em></span>
          <span class="ps-mode-d">读现状包 → 模型补题 → 等你复核 → 再出完整问卷；不产计划、不产阶段卡。</span>
        </label>
        <!-- 2026-12-13：原来这是规划页第二个按钮（另一条直发路径）。
             并到这里之后，全仓只有这一张弹窗、一条 sendPlanDispatch、一套确认。 -->
        <label class="ps-mode" :class="{ on: mode === 'artifact' }">
          <input type="radio" value="artifact" v-model="mode" />
          <span class="ps-mode-t">生成规划文档 <em>主线第二步</em></span>
          <span class="ps-mode-d">读需求 / 现状包 / 决定 / 资源日历，写 task-data/规划/&lt;项目&gt;.md（交付物切片 + 风险与依赖）；不产阶段卡，批准由你在规划页点。</span>
        </label>
        <label class="ps-mode" :class="{ on: mode === 'targeted' }">
          <input type="radio" value="targeted" v-model="mode" />
          <span class="ps-mode-t">定向规划 <em>旧·规划备忘</em></span>
          <span class="ps-mode-d">只规划你写的那一块；产物是一张「规划备忘」，不建阶段卡，更省。</span>
        </label>
        <label class="ps-mode" :class="{ on: mode === 'full' }">
          <input type="radio" value="full" v-model="mode" />
          <span class="ps-mode-t">全项目规划 <em>旧·阶段卡</em></span>
          <span class="ps-mode-d">读全量、出全量阶段。没有已批准的澄清卷时会先出卷，不会直接出阶段；有卷则逐格提成阶段卡。</span>
        </label>
      </div>

      <!-- 2026-12-05（抄 WorkBuddy 规划入口）：没有靶子的规划只会泛泛而谈。两问必填。 -->
      <div v-if="mode === 'targeted' || mode === 'full'" class="ps-focus">
        <label class="ps-lb" for="ps-decision">这次规划替哪个决定服务？</label>
        <textarea id="ps-decision" v-model="decision" rows="2" class="ps-ta font-[inherit]"
          placeholder="例：阻塞功能是重做还是先补输入；这版地图要不要保留老项目兼容"></textarea>
        <label class="ps-lb" for="ps-better" style="margin-top:8px">什么算更好？（基线 / 指标 / 判据）</label>
        <textarea id="ps-better" v-model="better" rows="2" class="ps-ta font-[inherit]"
          placeholder="例：比 v20261203a 的图更清楚（退化就红）；导出 Word 一次成功；回归 0 红"></textarea>
        <div v-if="!decision.trim() || !better.trim()" class="ps-hint">
          两问都填才能发 —— 没有靶子的规划只会泛泛而谈。
        </div>
      </div>

      <div v-if="mode === 'targeted'" class="ps-focus">
        <label class="ps-lb" for="ps-focus-input">只规划哪一块？</label>
        <textarea id="ps-focus-input" v-model="focus" rows="3" class="ps-ta font-[inherit]"
          placeholder="例：只规划登录与权限：密码重置、会话过期、审计日志"></textarea>
        <div v-if="focusError" class="ps-bad">{{ focusError }}</div>
        <div v-else class="ps-hint">范围写越窄，规划越省；留空不能发。</div>
      </div>

      <div v-if="mode === 'asks'" class="ps-focus">
        <div class="ps-hint">只出题：不写计划、不建阶段卡。第一轮只写现状包与模型题，你在规划页点“标记模型题已复核”后，再点一次“让 DSH 出卷”把规则题与模型题一起出成问卷。</div>
      </div>

      <div v-if="mode === 'full'" class="ps-focus">
        <div class="ps-hint">全项目规划不需要引导词。它会先查这个项目有没有已批准的澄清卷：
          没有就先出卷并停下等你答；有才逐格提成阶段卡。</div>
      </div>

      <div v-if="mode === 'artifact'" class="ps-focus">
        <div class="ps-hint">生成规划文档不要求靶子两问：它读需求 / 现状包 / 决定 / 已排除 / 资源日历，写一份以“交付物切片”为主节的计划；
          写完停手，批准由你在规划页点。不产阶段卡、不建任务卡。</div>
        <div v-if="focus.trim()" class="ps-lb" style="margin-top:8px">本次重排依据（来自验收页 / 施工卡）</div>
        <pre v-if="focus.trim()" class="ps-hint" style="white-space:pre-wrap;margin:0">{{ focus.trim() }}</pre>
      </div>

      <div v-if="mode === 'targeted' || mode === 'full'" class="ps-deck">
        <span v-if="deckState === 'loading'" class="ps-hint">正在查这个项目的澄清卷…</span>
        <span v-else-if="approvedDecks.length" class="ps-ok">已批准的澄清卷：{{ approvedDecks.join(' / ') }}</span>
        <span v-else class="ps-warn">这个项目还没有已批准的澄清卷{{ mode === 'full' ? ' —— 全项目规划会先出卷，不会直接出阶段' : '（定向规划不要求先有卷）' }}</span>
      </div>

      <!-- 规划附件（2026-12-06 · 卡 51fab4c5）：拖入 / 粘贴 / 选择三条入口；
           文件复制进 task-data/plans/_attachments/<planId>/，任务书带绝对路径。 -->
      <div class="ps-attach" :class="{ on: dragOver }">
        <div class="ps-lb">附件（可选）</div>
        <div class="ps-hint">
          拖文件到这里 / 在弹窗里 Ctrl+V 粘贴截图 / <button type="button" class="ps-link" @click="pick">选择文件</button>
          —— 会复制进方寸数据目录，任务书里给 agent 绝对路径。
        </div>
        <div v-if="attachError" class="ps-bad">{{ attachError }}</div>
        <div v-for="a in attachments" :key="a.rel" class="ps-attach-row">
          <span class="ps-attach-name" :class="{ bad: a.missing }" :title="a.abs">{{ a.name }}</span>
          <span class="ps-hint">{{ a.missing ? '缺失' : sizeText(a.size) }}</span>
          <button type="button" class="ps-link" @click="remove(a.rel)">移除</button>
        </div>
      </div>

      <div v-if="effectiveBlocked" class="ps-bad">{{ effectiveBlocked }}</div>

      <div class="ps-ft">
        <Button variant="ghost" size="tool" @click="emit('close')">取消</Button>
        <Button variant="primary" size="tool" data-cost :disabled="!canSend" @click="send">
          {{ sending ? '发送中…' : '发送规划' }}
        </Button>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'
import Button from './ui/Button.vue'
import { normalizePlanFocus, type PlanMode, type PlanAttachmentRef } from '../../shared/planDispatch'

const props = defineProps<{
  project: string
  projectName: string
  /** 打开时预选的模式（规划页的“让 DSH 出题”预选出题；项目页默认定向） */
  initialMode?: PlanMode
  /** 从问题池“就此出卷”等入口带进来的预填（用户仍可在弹窗里改；发送仍要确认） */
  initialFocus?: string
  initialDecision?: string
  initialBetter?: string
  deckState: 'loading' | 'ready'
  approvedDecks: string[]
  sending: boolean
  blockedReason: string
  /** 2026-12-16（卡 1c244cc2）：只拦“生成规划文档”——本轮问答没走完时给出下一步 */
  artifactBlockedReason?: string
}>()
const emit = defineEmits<{
  (e: 'close'): void
  (e: 'send', payload: {
    mode: PlanMode
    focus: string
    decision: string
    better: string
    attachments: PlanAttachmentRef[]
  }): void
}>()

const mode = ref<PlanMode>(props.initialMode || 'asks')
const focus = ref(String(props.initialFocus || ''))
// 2026-12-05（抄 WorkBuddy 规划入口）：靶子两问 —— 替哪个决定 / 什么算更好
const decision = ref(String(props.initialDecision || ''))
const better = ref(String(props.initialBetter || ''))
const focusResult = computed(() => normalizePlanFocus(focus.value))
const focusError = computed(() => (mode.value === 'targeted' && focusResult.value.focus && !focusResult.value.ok
  ? focusResult.value.error || '引导词不合法'
  : ''))
const effectiveBlocked = computed(() => {
  if (props.blockedReason) return props.blockedReason
  if (mode.value === 'artifact' && props.artifactBlockedReason) return props.artifactBlockedReason
  return ''
})
const canSend = computed(() => {
  if (props.sending || effectiveBlocked.value) return false
  // 新主线两步（只出题 / 生成规划文档）都不靠靶子两问驱动，不拿空必填卡住用户。
  if (mode.value === 'artifact' || mode.value === 'asks') return true
  if (!decision.value.trim() || !better.value.trim()) return false
  // 出题 / 全项目都不需要引导词；只有定向要写清“只规划哪一块”
  if (mode.value !== 'targeted') return true
  return focusResult.value.ok && !!focusResult.value.focus
})

// 2026-11-27：这里原来写死三条「方寸自己的子系统」（记忆 / 决策 / 前端），
// 对别的项目就是噪音 —— 方寸要发布，不能把自己的内容当成通用示例。
// 用户原话：「如果是写死的不如不写」。所以不猜、不推荐，留空让用户自己写。

// ── 规划附件（2026-12-06 · 卡 51fab4c5）──────────────────────────────
// 落盘与路径安全全在主进程；这里只负责三条入口（选择 / 拖入 / 粘贴）与展示。
const planId = `plan-${String(props.project || 'p').replace(/[^\w.-]/g, '_')}-${Date.now().toString(36)}`
const attachments = ref<PlanAttachmentRef[]>([])
const attachError = ref('')
const dragOver = ref(false)
let dragDepth = 0
const api = () => (window as any).tegula

function sizeText(n?: number): string {
  const v = Number(n) || 0
  if (v < 1024) return `${v} B`
  if (v < 1024 * 1024) return `${(v / 1024).toFixed(1)} KB`
  return `${(v / 1024 / 1024).toFixed(1)} MB`
}

function mergeItems(items: any[]): void {
  const byRel = new Map(attachments.value.map((x) => [x.rel, x]))
  for (const it of Array.isArray(items) ? items : []) {
    if (!it?.rel) continue
    byRel.set(String(it.rel), {
      rel: String(it.rel),
      abs: String(it.abs || ''),
      name: String(it.name || ''),
      size: Number(it.size) || 0,
      missing: !!it.missing,
    })
  }
  attachments.value = [...byRel.values()]
}

async function pick(): Promise<void> {
  attachError.value = ''
  try {
    const r: any = await api()?.planAttachmentPick?.(planId)
    if (r?.error === 'canceled') return
    if (!r?.ok && !(r?.items || []).length) { attachError.value = `选择失败：${r?.error || '未知原因'}`; return }
    mergeItems(r?.items || [])
    if (Array.isArray(r?.errors) && r.errors.length) attachError.value = r.errors.join('；')
  } catch (e: any) {
    attachError.value = `选择失败：${e?.message || e}`
  }
}

function readDataUrl(f: File): Promise<{ name: string; dataUrl: string } | null> {
  return new Promise((resolve) => {
    const reader = new FileReader()
    reader.onload = () => resolve({ name: f.name || `粘贴-${Date.now()}`, dataUrl: String(reader.result || '') })
    reader.onerror = () => resolve(null)
    reader.readAsDataURL(f)
  })
}

async function acceptFiles(files: File[], word: string): Promise<void> {
  if (!files.length) return
  attachError.value = ''
  const items = (await Promise.all(files.map(readDataUrl))).filter(Boolean) as Array<{ name: string; dataUrl: string }>
  if (!items.length) { attachError.value = `${word}的文件读不出来（可能太大）`; return }
  try {
    const r: any = await api()?.planAttachmentPaste?.(planId, items)
    mergeItems(r?.items || [])
    if (Array.isArray(r?.errors) && r.errors.length) attachError.value = r.errors.join('；')
  } catch (e: any) {
    attachError.value = `${word}失败：${e?.message || e}`
  }
}

function onDragEnter(): void {
  dragDepth++
  dragOver.value = true
}
function onDragLeave(): void {
  dragDepth = Math.max(0, dragDepth - 1)
  if (!dragDepth) dragOver.value = false
}
function onDrop(ev: DragEvent): void {
  dragDepth = 0
  dragOver.value = false
  const files = Array.from(ev.dataTransfer?.files || [])
  if (files.length) void acceptFiles(files, '拖入')
}
function onPaste(ev: ClipboardEvent): void {
  const files = Array.from(ev.clipboardData?.files || [])
  if (!files.length) return // 粘文字照常走默认行为
  ev.preventDefault()
  void acceptFiles(files, '粘贴')
}
async function remove(rel: string): Promise<void> {
  attachError.value = ''
  try {
    const r: any = await api()?.planAttachmentRemove?.(planId, rel)
    if (!r?.ok) { attachError.value = `移除失败：${r?.error || '未知原因'}`; return }
    attachments.value = attachments.value.filter((x) => x.rel !== rel)
  } catch (e: any) {
    attachError.value = `移除失败：${e?.message || e}`
  }
}

function send(): void {
  if (!canSend.value) return
  emit('send', {
    mode: mode.value,
    focus: focusResult.value.focus,
    decision: decision.value.trim(),
    better: better.value.trim(),
    // 只传裸对象：Vue 响应式代理过 contextBridge 会抛 clone 错误（本仓已栽过）
    attachments: attachments.value.map((x) => ({
      rel: String(x.rel), abs: String(x.abs), name: String(x.name || ''),
      size: Number(x.size) || 0, missing: !!x.missing,
    })),
  })
}
</script>

<style scoped>
.plan-send {
  width: min(640px, 92vw);
  max-height: 86vh;
  overflow: auto;
  background: var(--card);
  border: 1px solid var(--border);
  border-radius: 10px;
  padding: 14px 16px 12px;
  box-shadow: 0 18px 50px rgba(0, 0, 0, .18);
}
.ps-hd { display: flex; flex-direction: column; gap: 3px; margin-bottom: 10px; }
.ps-hd b { font-size: 14px; }
.ps-sub { font-size: 12px; color: var(--muted); line-height: 1.65; }
.ps-guide { margin-bottom: 8px; padding: 8px; border-radius: 6px; background: var(--tint-2); color: var(--muted); font-size: 12.5px; line-height: 1.65; }
.ps-modes { display: flex; flex-direction: column; gap: 7px; margin-bottom: 10px; }
.ps-mode {
  display: grid;
  grid-template-columns: 18px 1fr;
  gap: 2px 7px;
  padding: 8px 10px;
  border: 1px solid var(--border);
  border-radius: 9px;
  cursor: pointer;
}
.ps-mode.on { border-color: var(--accent); background: var(--tint-2); }
.ps-mode input { margin-top: 2px; }
.ps-mode-t { font-size: 14px; font-weight: 600; }
.ps-mode-t em { font-style: normal; font-size: 12px; font-weight: 500; color: var(--accent); margin-left: 6px; }
.ps-mode-d { grid-column: 2; font-size: 12px; color: var(--muted); line-height: 1.6; }
.ps-focus { margin-bottom: 10px; }
.ps-lb { display: block; font-size: 12px; font-weight: 600; margin-bottom: 5px; }
.ps-ta {
  width: 100%;
  border: 1px solid var(--border);
  border-radius: 8px;
  padding: 7px 9px;
  font-size: 14px;
  color: var(--ink);
  background: var(--card);
  outline: none;
  resize: vertical;
}
.ps-deck { margin: 2px 0 10px; font-size: 12px; line-height: 1.65; }
.ps-attach { margin: 2px 0 10px; padding: 8px 10px; border: 1px dashed var(--border); border-radius: 9px; }
.ps-attach.on { border-color: var(--accent); background: var(--tint-2); }
.ps-link { border: 0; background: none; color: var(--accent); cursor: pointer; padding: 0 2px; font: inherit; }
.ps-link:hover { text-decoration: underline; }
.ps-attach-row { display: flex; align-items: center; gap: 8px; margin-top: 5px; font-size: 12px; }
.ps-attach-name { flex: 1 1 auto; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.ps-attach-name.bad { color: var(--danger); }
.ps-hint { color: var(--muted); font-size: 12px; line-height: 1.65; }
.ps-ok { color: var(--success); }
.ps-warn { color: var(--warning); }
.ps-bad { color: var(--danger); font-size: 12px; line-height: 1.65; margin-top: 4px; }
.ps-ft { display: flex; justify-content: flex-end; gap: 7px; border-top: 1px solid var(--border); padding-top: 10px; }
</style>
