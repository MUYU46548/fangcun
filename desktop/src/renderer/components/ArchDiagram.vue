<!--
  方寸绘制架构图（2026-10-30，卡 task-20261030-002；同日按暮雨第 3 条重做）

  与“架构图”按钮（打开仓库里 archify 产物）的分工：
    · 那个是打开**别人画好的**；
    · 这个是方寸**只读扫源码**自己画的（节点=真实目录，连线=真实 import/IPC 计数）。

  2026-10-30 暮雨原话：“质量极差，无实战意义……人家 archify 是层层校验才能画出来的，
  agent 画一笔都要审批，不通过自己重画。”所以这一版不是"扫完直接画"：
    · 七道校验门（证据 / 唯一 / 规模 / 行宽 / 标签 / 几何 / 比例）逐条摆出来；
    · 人可以**逐块剔除**（这一笔画得不认可），也可以整张**驳回重画**（按诊断做减法）；
    · **通过**之后才允许导出 —— 没签字的图不落盘。

  这里不画新的几何：SVG 由 `shared/archSvg.ts` 的纯函数给（同一份代码在 Node 里被
  `e2e-project-arch.cjs` 真跑断言）。组件只做三件事：贴图、点节点、把证据/校验/缺项摆出来。
-->
<script setup lang="ts">
import { CircleCheck, LoaderCircle, Plus, Scissors, Undo2, X } from 'lucide-vue-next'
import Button from './ui/Button.vue'
import { computed, nextTick, ref, watch } from 'vue'
import { renderArchSvg } from '../../shared/archSvg'
import type { ArchGraph, ArchMode } from '../../shared/archGraph'
import type { ArchReview } from '../../shared/archValidate'
import { ARCH_MODES } from '../../shared/archModes'

/**
 * 秒 → 人读得懂的时刻（2026-11-29 暮雨：「按钮显示 Ns 是否有问题？」）
 * 摆到 10 分钟以后，"753s" 没人能一眼读出来；"12:33" 才是人看表的样子。
 * 一小时以上给 h:mm:ss，别让 01:59:59 变成 7199s。
 */
function fmtElapsed(sec?: number): string {
  const s = Math.max(0, Math.floor(Number(sec) || 0))
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  const ss = s % 60
  const pad = (n: number) => String(n).padStart(2, '0')
  return h > 0 ? `${h}:${pad(m)}:${pad(ss)}` : `${pad(m)}:${pad(ss)}`
}
const elapsedText = computed(() => fmtElapsed(props.elapsed))

const props = defineProps<{
  graph: ArchGraph
  review?: ArchReview | null
  repairs?: string[]
  /** 历次驳回理由（最新在后）；空 = 没被驳回过 */
  rejects?: string[]
  busy?: boolean
  /** 生成进度一句话（第几次 / 在审计哪一条）—— 11-03 驳回"挂着窗口干等" */
  phase?: string
  /** 上次生成结果（关窗后回来也查得到） */
  lastRun?: any
  /** 生成已耗时（秒）。由父组件的计时器给 —— 组件不自己起表，切图重挂也不重置 */
  elapsed?: number
  version?: number
  approved?: boolean
  /** 这张图从哪来（2026-11-30）：cached = 回放上次落盘的图；空 = 刚扫的 */
  generatedAt?: string
  /** 已剔除的节点 id（父组件持有，切图后仍在） */
  excluded?: string[]
  /** 已剔除节点的名字（节点已不在图里，侧栏要能列出来并“放回”） */
  excludedInfo?: Array<{ id: string; label: string }>
  /** 当前图种（2026-12-02 · 卡 ec76ad12）：code / dataflow / system / game */
  mode?: ArchMode
  /** 这张图的 HTML 存在哪（2026-12-07）；空 = 还没存成文件 */
  artifact?: string
}>()
const emit = defineEmits<{
  (e: 'cancel'): void
  (e: 'close'): void
  (e: 'export'): void
  (e: 'refresh'): void
  /** 把当前图存成可双击的 HTML（2026-12-07：「画完的图在哪里」） */
  (e: 'save-artifact'): void
  /** 打开已存成文件的那张图 */
  (e: 'open-artifact'): void
  (e: 'exclude', id: string): void
  (e: 'restore', id: string): void
  (e: 'approve'): void
  (e: 'reject', reason: string): void
  /** AI 生成图（2026-11-02）：点一下才调模型；审计不过会自动降级成扫描图 */
  (e: 'generate'): void
  /** 切图种（2026-12-02）：父组件负责按新模式重新取图，组件不自己换数据 */
  (e: 'mode', mode: ArchMode): void
}>()

const active = ref('')
const rejecting = ref(false)
const rejectText = ref('')
/**
 * 缩放（2026-12-01 · 用户：「架构图太小看不清，不能放大」）。
 *
 * 图是按目录/文件算出来的宽图（比如 1568×550），塞进面板只剩 50% 宽 ——
 * SVG 里的 10px 字实际只有 5px。这里给「− / % / ＋ / 适应 / 100%」：
 *   · zoom 是相对**原图自然宽度**的倍数（0.54 = 缩到 54%，1 = 原始像素）；
 *   · 默认“适应宽度”，但百分比会明说现在是多少 —— 看不清就点 100% 再横向滚。
 */
const canvasEl = ref<HTMLElement | null>(null)
const zoom = ref(1)
const naturalW = ref(0)
const zoomPct = computed(() => Math.round(zoom.value * 100))
function zoomBy(d: number): void {
  zoom.value = Math.max(0.2, Math.min(3, Math.round((zoom.value + d) * 100) / 100))
}
function fitZoom(): void {
  const el = canvasEl.value
  const svgEl = el ? el.querySelector('svg') : null
  const w = svgEl ? Number(svgEl.viewBox.baseVal.width) || 0 : 0
  const avail = el ? Math.max(0, el.clientWidth - 10) : 0
  if (w > 0 && avail > 0) zoom.value = Math.max(0.2, Math.min(2, avail / w))
}
/**
 * 2026-12-01（用户第 4 条）：「点了关不掉，跳出来一行，很烦……早就说过删掉这个玩意了」。
 * 关闭就是关闭：生成在主进程继续、草稿卡留在任务库（收件箱回来能收），
 * **不再弹二次确认** —— 那条警告只是在拦人，不是在帮忙。
 */
function requestClose(): void {
  emit('close')
}
watch(() => props.graph, () => { active.value = '' })

/** 被剔除的块已经不在图里，但侧栏还要能把它们列出来（父组件传名字进来） */
const excludedNodes = computed(() => props.excludedInfo || [])
const svg = computed(() => renderArchSvg(props.graph, { active: active.value }))
// 图换了 → 重新量自然宽度并“适应宽度”（2026-12-01 缩放）
watch(svg, async () => {
  await nextTick()
  const el = canvasEl.value
  const svgEl = el ? el.querySelector('svg') : null
  naturalW.value = svgEl ? Number(svgEl.viewBox.baseVal.width) || 0 : 0
  fitZoom()
}, { immediate: true })
const node = computed(() => (props.graph.nodes || []).find((n) => n.id === active.value) || null)
const missing = computed(() => props.graph.missing || [])
const evidence = computed(() => props.graph.evidence || [])
const gates = computed(() => props.review?.gates || [])
const errorGates = computed(() => gates.value.filter((g) => g.severity === 'error' && !g.pass))
const canApprove = computed(() => !!props.review?.ok && !props.busy)
/** 2026-11-30：顶部只留一行短状态，不再把 graph.text 整句当条幅贴出来。
 *  「每个节点/连线都过了证据审计」这种话会把 0 连线的草稿说成合格 —— 用户看到的就是
 *  「莫名其妙告诉我通过」。质量以校验门为准，来源只报来源。 */
const mode = computed<ArchMode>(() => (props.mode || props.graph?.mode || 'code') as ArchMode)
const modeMeta = computed(() => ARCH_MODES.find((m) => m.id === mode.value) || ARCH_MODES[0])
const listMode = computed(() => mode.value === 'system' || mode.value === 'game')
/** 方块里的数字在代码图里是“文件数”，文档图/调用图里是“条依据”—— 别一律写成个文件 */
const countUnit = computed(() => (mode.value === 'code' ? '个文件' : '条依据'))
const sourceLabel = computed(() => {
  if (mode.value === 'dataflow') return '调用事实图'
  if (listMode.value) return '文档图'
  return /DSH/.test(String(props.graph?.subtitle || '')) ? 'DSH 草稿' : '扫描图'
})
/** 侧栏“怎么读”：每种图回答的问题不同，读法也必须换，不然说的是另一张图 */
const readHow = computed(() => {
  if (mode.value === 'dataflow') {
    return { title: '方块 = 调用方 / IPC 通道 / 处理方 / 存储。连线 = 桥调用、IPC 注册、文件级读写，逐条带 文件:行。只画调用最多的 6 个通道。', hint: 'handler 内部再调哪个 service 没有逐层追踪 —— 断点写在“缺什么”里。' }
  }
  if (mode.value === 'system') {
    return { title: '方块 = 文档里的系统条目（功能一览 / 结构地图）。连线 = 文中提到（不是依赖）。', hint: '点一个方块看它的 文档:行；文档没写关系就只有清单，方寸不补箭头。' }
  }
  if (mode.value === 'game') {
    return { title: '上排 = 文档里的核心循环步骤。下排 = 系统条目。连线 = 下一步 / 流程用到。', hint: '没有 GDD / README 的核心循环就一个节点都不画。' }
  }
  return { title: '点方块看它由哪些文件构成。数字是扫到的文件数，不是“应该有”的模块数。', hint: '' }
})
const footText = computed(() => (mode.value === 'code'
  ? '节点 / 连线都来自真实代码；导出前要过校验，并由你点「通过」。'
  : mode.value === 'dataflow'
    ? '节点 / 连线都来自真实调用点与注册点；导出前要过校验，并由你点「通过」。'
    : '节点 / 连线都来自文档原文；导出前要过校验，并由你点「通过」。'))
/** 2026-12-01：文件级视图（平铺 js 仓库）—— 侧栏“怎么读”要换成文件口径，不然说的是目录 */
const isFileView = computed(() => /文件级/.test(String(props.graph?.subtitle || '')))

/**
 * 「这张图证据不够，不能当架构看」（2026-12-06 · 用户拿 Python 项目真机画图后：「效果很差」）。
 *
 * 判定只认**图自己声明的缺失**，不猜语言：
 *   · missing 里点名 package.json → 不是 Node 仓库，JS/TS 的 import/IPC 扫描走不到；
 *   · 或者几乎没连线（≤1 条）却只有零星几个块 → 目录级扫描没解析出关系。
 * 这两种情况图仍然画（文件清单也是事实），但顶上必须横一条，别让人把 5 个方块当架构。
 */
const weakEvidence = computed(() => {
  const g: any = props.graph || {}
  const missing: any[] = Array.isArray(g.missing) ? g.missing : []
  if (missing.some((m) => m && String(m.what || '') === 'package.json')) return true
  const nodes = Array.isArray(g.nodes) ? g.nodes.length : 0
  const edges = Array.isArray(g.edges) ? g.edges.length : 0
  return nodes > 0 && nodes <= 8 && edges <= 1 && missing.length > 0
})
const weakWhy = computed(() => {
  const g: any = props.graph || {}
  const missing: any[] = Array.isArray(g.missing) ? g.missing : []
  const pkg = missing.find((m) => m && String(m.what || '') === 'package.json')
  if (pkg) {
    return '没找到 package.json —— 当前架构扫描支持 JS/TS 与 Python 的 import；'
      + 'Java / Go 这些仓库还走不到，图里只有目录清单，没有组件关系。'
      + '这一图种还没做，不是这个项目没有架构。'
  }
  return '目录级扫描没解析出连线（只有 ' + (Array.isArray(g.nodes) ? g.nodes.length : 0) + ' 个块）——'
    + '图里是文件清单，不是调用关系。要看真实关系得等文件级 / 调用链那一刀。'
})
const statusText = computed(() => {
  const r = props.review
  if (!r) return ''
  return r.ok ? `${r.passCount}/${r.total} 项合格` : `${r.passCount}/${r.total} 项合格 · ${r.errors} 项硬伤`
})
const generatedText = computed(() => {
  const t = String(props.generatedAt || '')
  if (!t) return ''
  const d = new Date(t)
  return Number.isNaN(d.getTime()) ? '' : ` · 落盘于 ${d.toLocaleString()}`
})

/** 事件委托：点 SVG 里任意 [data-node] 都算选中（不必给每个节点绑事件） */
function onCanvasClick(e: MouseEvent): void {
  const el = (e.target as Element | null)?.closest?.('[data-node]')
  const id = el ? String(el.getAttribute('data-node') || '') : ''
  active.value = active.value === id ? '' : id
}

function submitReject(): void {
  const why = rejectText.value.trim()
  emit('reject', why)
  rejecting.value = false
  rejectText.value = ''
}

/** 切图种：父组件按新模式重新取图；生成中不许切（避免把 A 图的结果贴到 B 模式上） */
function switchMode(m: ArchMode): void {
  if (props.busy || m === mode.value) return
  emit('mode', m)
}
</script>

<template>
  <div id="arch-modal" class="archd">
    <!-- 2026-12-01（用户第 3 条）：关窗按钮搬到右上角，图标 ✕ ——
         原来它挤在标题行最末尾（「导出 HTML… / ⟳ 重扫 / 关闭」一排），窗口一窄就换行，
         用户原话“你自己不觉得硌人吗”。全世界窗口应用都长这样，照做。 -->
    <button type="button" data-arch-close
      class="archd-close absolute right-2 top-2 z-10 h-7 w-7 rounded-md border-0 bg-transparent text-[18px] leading-none text-[var(--muted)] hover:bg-[var(--tint)] hover:text-[var(--ink)]"
      aria-label="关闭架构图" title="关闭这张图（生成不会停，草稿卡留在任务库）"
      @click="requestClose()"><X :size="16" aria-hidden="true" /></button>
    <div class="archd-head">
      <div class="archd-head-main">
        <div class="archd-ttl">{{ graph.title }}</div>
        <div class="archd-sub">{{ graph.subtitle }}{{ generatedText }}</div>
      </div>
      <!-- 图种选择器（2026-12-02 · 卡 ec76ad12）：一张图只回答一类问题。
           每种模式的证据来源写在 title 里；生成中禁止切换，避免结果贴错图。 -->
      <div class="archd-modes" role="group" aria-label="图种选择">
        <Button v-for="m in ARCH_MODES" :key="m.id" size="sm"
          :variant="mode === m.id ? 'primary' : 'ghost'"
          :disabled="busy"
          :title="m.what + ' · 证据：' + m.evidence"
          @click="switchMode(m.id)">{{ m.short }}</Button>
      </div>
      <span class="archd-text" :title="graph.text">{{ sourceLabel }} · {{ graph.nodes.length }} 个组件 · {{ graph.edges.length }} 条连线 · {{ statusText }}</span>
      <span v-if="version && version > 1" class="archd-ver" :title="'被驳回后重画到第 ' + version + ' 版'">第 {{ version }} 版</span>
      <span v-if="approved" class="archd-ok"><CircleCheck :size="14" aria-hidden="true" /> 已通过</span>
      <span class="archd-grow"></span>
      <!-- 上次生成结果（关窗/切页回来也查得到"上次怎么了"）——
           11-03 驳回原话："点关闭是否有影响？" 现在答案是：结果落盘，重开就看得到。 -->
      <span v-if="lastRun && !busy" class="archd-last" :class="{ bad: lastRun.quality === false || (lastRun.source !== 'ai' && !lastRun.cancelled) }">
        {{ lastRun.cancelled ? '上次：已取消'
          : lastRun.source === 'ai'
            ? (lastRun.quality === false ? '上次：DSH 交回了草稿，但没过质量硬门' : '上次：DSH 生成并通过校验')
            : '上次：扫描图' }}
        <template v-if="lastRun.reason">· {{ lastRun.reason }}</template>
        <template v-if="lastRun.ms">· {{ fmtElapsed((lastRun.ms || 0) / 1000) }}</template>
      </span>
      <button v-if="busy" class="danger archd-cancel font-[inherit]" title="取消等待：不再等这次草稿，也不会把半成品图当结果；已经开出去的 DSH 会话停不了" @click="emit('cancel')">
        取消
      </button>
      <!-- 进度那句话由上面那条 busybar 负责（2026-11-29）：按钮只报"在跑 + 多久"，不塞整句 -->
      <!-- ⚠ 2026-11-23（卡 5c315cb7）：补上 `data-cost` —— 点一下 = 开一个 DSH 会话（实测 139 秒 / 真实费用）。
           `app.css` 的 `button[data-cost]`（金色描边 + 右上角 ¥）靠这个属性生效；
           此前这里没有它，和项目页那两个同类按钮长得完全不一样。 -->
      <!-- 2026-12-06（用户：「换别的图种直接连画的按钮都没了」）：
           按钮**每个图种都在**，非代码图种只是禁用 + title 说清为什么 —— 按钮消失会被读成"功能没了"，
           而不是"这个图种不用 AI"。 -->
      <!-- 2026-12-07：按钮样式不动 —— 暮雨：「为什么降为次要按钮？东西没做好给我删掉干嘛？」
           他要的是「画完的图在哪」，不是把花钱的入口藏起来。入口权重与这个 bug 无关，不许顺手改。 -->
      <Button class="archd-gen font-[inherit]" variant="ghost" size="tool" data-cost
        :disabled="busy || mode !== 'code'"
        :title="mode !== 'code'
          ? '这一图种只读扫描出图，不走 DSH：它只认文档 / 调用事实，没有可审计的生成链路（不是坏了）'
          : (busy ? (phase || '正在等 DSH') + '（预计 15–30 分钟，可随时点取消）' : '派给 DSH：DSH 会话读仓库、按扫描事实画草图；回来由方寸逐条证据审计，编的节点/连线一律拒收。预计 15–30 分钟（不算短的会一直等，可随时点取消）')"
        @click="emit('generate')">
        {{ busy ? `生成中 · ${elapsedText}` : (mode === 'code' ? '让 DSH 画图' : '让 DSH 画图（本图种不派单）') }}
      </Button>
      <Button variant="ghost" size="tool" class="ghost font-[inherit]" :disabled="busy || !approved || !review?.ok"
        :title="!review?.ok ? '校验没过，先重画或剔除问题块' : (!approved ? '先点“通过这张图”' : '导出成一份独立 HTML（保存位置由你选）')"
        @click="emit('export')">
        {{ busy ? '导出中…' : '导出 HTML…' }}
      </Button>
      <!-- 2026-11-30：回放的图可能已经比代码旧 —— 给一条不花 token 的重扫出口，
           但**不许静默覆盖**回放图（按钮名与 title 都说清它会替换）。
           ⚠ 2026-12-03：原来挂着 `.archd-refresh`，但 app.css 里从来没有这条规则 ——
           死类（`e2e-dispatch-click-only` 的死类守卫抓到的）。基座 Button 本来就有样式，直接去掉。 -->
      <Button class="font-[inherit]" variant="ghost" size="tool" :disabled="busy"
        title="按当前代码重新扫描（不花 token；会替换面板上回放的图）" @click="emit('refresh')"><LoaderCircle :size="14" aria-hidden="true" /> 重扫</Button>
    </div>

    <!-- 2026-12-07 · 暮雨：「我还是不知道画完的图在哪里，什么都看不到。每次点进去只叫我重新画。」
         答案必须长在面板上：文件在**哪个路径**、点一下能不能打开。
         原来这张图只活在内存 + JSON 回放里，「通过」是个 ref，关窗即丢 —— 于是永远只剩“再画一次”。
         放在按钮行**下面**但不能是脚注：有图时这一条就是本面板最该被看见的东西。 -->
    <div class="archd-where" :class="{ 'has-file': !!artifact }" data-arch-where>
      <template v-if="artifact">
        <span class="archd-where-k">图在这台机器上</span>
        <code class="archd-where-p" :title="artifact">{{ artifact }}</code>
        <Button variant="primary" size="sm" data-arch-open
          title="用系统程序打开这张图" @click="emit('open-artifact')">打开这张图</Button>
        <Button variant="ghost" size="sm" data-arch-resave
          title="按当前这张图重写一次文件（图没变就只是刷新时间）" @click="emit('save-artifact')">重新存一遍</Button>
      </template>
      <template v-else>
        <span class="archd-where-k">图还没存成文件</span>
        <span class="archd-where-hint">存成 HTML 之后就能直接打开，关掉面板也不会丢。</span>
        <Button variant="ghost" size="sm" data-arch-save :disabled="busy"
          title="把这张图写成独立 HTML（不花 token、不弹框）" @click="emit('save-artifact')">存成文件</Button>
      </template>
    </div>

    <!-- 生成中横幅（2026-11-05 暮雨第 2 条：“耗时很长，没其他提示，挂着窗口干等”）——
         只报**真数字**（已等几秒），不编百分比：模型不回传进度，编一个就是假成功。
         2026-11-29：派单成功后横幅改成「已在 DSH 运行」；关掉面板**不再丢单**
         （草稿卡留在任务库，回来从收件箱收），所以旧文案"结果你看不到"已作废。 -->
    <div v-if="busy" class="archd-busybar">
      <span class="archd-busybar-dot"></span>
      <span>{{ phase || '正在让 DSH 画图…' }} · 已等 <b>{{ elapsed || 0 }}</b> 秒</span>
      <span class="archd-busybar-note">关掉不丢单，回来能收；「取消」只停等待，DSH 会话可能还在跑</span>
    </div>

    <!-- 2026-12-06（用户拿绒花墨坊真机画图后：「效果很差」）：缺依据时**顶上明说**，
         而不是只在右栏「缺什么」里写一行 —— 一张只有 5 个目录块的图放在最显眼的位置，
         人第一眼就会把它当架构看。宁可在画布上方横一条"这张图不能当架构看"。 -->
    <div v-if="weakEvidence" class="archd-weak" data-arch-weak>
      <b>这张图不能当架构看：</b>{{ weakWhy }}
    </div>

    <div class="archd-body">
      <div class="archd-canvas-wrap">
        <div class="archd-zoom" role="group" aria-label="缩放">
          <Button size="sm" variant="ghost" data-arch-zoom-out :disabled="zoom <= 0.2" title="缩小" @click="zoomBy(-0.2)">−</Button>
          <span class="archd-zoom-pct" title="当前显示比例（100% = 原图像素）">{{ zoomPct }}%</span>
          <Button size="sm" variant="ghost" data-arch-zoom-in :disabled="zoom >= 3" title="放大" @click="zoomBy(0.2)"><Plus :size="16" aria-hidden="true" /></Button>
          <Button size="sm" variant="ghost" data-arch-zoom-fit title="缩到刚好放得下整个宽度" @click="fitZoom">适应</Button>
          <Button size="sm" variant="ghost" data-arch-zoom-one title="按原图像素显示，字最大；看不全就横向滚" @click="zoom = 1">100%</Button>
        </div>
        <div class="archd-canvas" ref="canvasEl"
          :style="{ '--arch-w': naturalW ? (naturalW * zoom) + 'px' : '100%' }"
          @click="onCanvasClick" v-html="svg"></div>
      </div>
      <aside class="archd-side">
        <!-- 选中的块：这一笔认不认可 -->
        <div class="archd-side-block" v-if="node">
          <div class="archd-side-h">{{ node.label }}<span class="archd-side-n">{{ node.files }} {{ countUnit }}</span></div>
          <div class="archd-side-note">{{ node.note }}</div>
          <div class="archd-side-list">
            <div v-for="(s, i) in node.samples" :key="'s' + i" class="archd-side-item">{{ s }}</div>
            <div v-if="!node.samples.length" class="archd-side-none">这个节点没有可列的证据</div>
          </div>
          <Button class="archd-exclude" variant="ghost" size="tool" title="这一块画得不对：把它从图里剔掉（不是改数据，只是这张图不画它）"
            @click="emit('exclude', node.id)"><Scissors :size="14" aria-hidden="true" /> 剔除这一块</Button>
        </div>
        <div class="archd-side-block" v-else>
          <div class="archd-side-h">怎么读</div>
          <div class="archd-side-note" v-if="isFileView"
            title="文件级视图：一个方块 = 一个真实代码文件（数字是 1）。连线有两种：加载 = HTML 里 &lt;script src&gt; 的顺序；引用 = 符号在一个文件里声明、在另一个文件里被用到。点一个方块看它的路径与证据；不认可哪一块，就点开它再点“剔除这一块”。">
            一个方块 = 一个真实代码文件。连线：<strong>加载</strong>（HTML 脚本顺序）/ <strong>引用</strong>（谁用了谁的全局符号）。
          </div>
          <div class="archd-side-note" v-else :title="readHow.hint">
            {{ readHow.title }}
          </div>
          <div class="archd-side-none">没有选中的节点</div>
        </div>

        <!-- 校验门（2026-10-30 第 3 条）：先过门，再谈好不好看 -->
        <div class="archd-side-block" v-if="review">
          <div class="archd-side-h">
            校验 <span class="archd-side-n">{{ review.passCount }}/{{ review.total }} 项合格<template v-if="review.errors"> · {{ review.errors }} 项硬伤</template> · {{ review.score }} 分</span>
          </div>
          <div class="archd-gate" v-for="g in gates" :key="g.id" :class="{ bad: !g.pass && g.severity === 'error', warn: !g.pass && g.severity === 'warn' }">
            <span class="ag-i">
              <CircleCheck v-if="g.pass" :size="14" aria-hidden="true" />
              <X v-else-if="g.severity === 'error'" :size="14" aria-hidden="true" />
              <span v-else>!</span>
            </span>
            <span class="ag-b">
              <b>{{ g.name }}</b>
              <span class="ag-d">{{ g.detail }}</span>
              <span v-if="!g.pass && g.fix" class="ag-f">修法：{{ g.fix }}</span>
            </span>
          </div>
          <div v-if="!review.ok" class="archd-gate-sum bad">{{ errorGates.length }} 项硬门没过 —— 这张图不能导出，先重画或剔除问题块。</div>
        </div>

        <div class="archd-side-block" v-if="(repairs || []).length || (rejects || []).length">
          <div class="archd-side-h">这一版重画做了什么</div>
          <div class="archd-side-item" v-for="(r, i) in repairs" :key="'r' + i">· {{ r }}</div>
          <div class="archd-reject-why" v-for="(r, i) in (rejects || [])" :key="'rj' + i">第 {{ i + 1 }} 版被驳回：{{ r }}</div>
        </div>

        <div class="archd-side-block" v-if="excludedNodes.length">
          <div class="archd-side-h">已剔除的块 <span class="archd-side-n">{{ excludedNodes.length }} 个</span></div>
          <div class="archd-side-item ex" v-for="n in excludedNodes" :key="'ex' + n.id">
            <span>{{ n.label }}</span>
            <Button variant="ghost" size="tool" class="ghost ex-back" @click="emit('restore', n.id)">放回</Button>
          </div>
        </div>

        <div class="archd-side-block" v-if="missing.length">
          <div class="archd-side-h miss">缺什么（缺不等于没有）</div>
          <div class="archd-side-item" v-for="(m, i) in missing" :key="'m' + i">
            <b>{{ m.what }}</b>：{{ m.why }}
          </div>
        </div>

        <div class="archd-side-block">
          <div class="archd-side-h">证据（这些数字从哪来）</div>
          <div class="archd-side-item" v-for="(e, i) in evidence" :key="'e' + i">{{ e }}</div>
        </div>
      </aside>
    </div>

    <div class="archd-foot">
      <div class="archd-foot-text"
        :title="mode === 'code'
          ? '节点只来自真实存在的目录 / 文件；连线只来自真实的 import / IPC / script src 计数 —— 没有证据的地方不画箭头，也不编模块。导出前必须过校验并点“通过”：没签字的图不会导出。'
          : mode === 'dataflow'
            ? '节点 / 连线只来自 renderer 的桥调用、preload 的通道映射、主进程的 handler 注册与文件级读写 —— handler 以内的调用没有追踪，缺什么已列出。'
            : '节点 / 连线只来自文档原文（功能条目 / 结构地图 / 有序流程）——“文中提到”不是依赖；文档没写就只列清单或缺什么。'">
        {{ footText }}
      </div>
      <div class="archd-foot-acts">
        <template v-if="!rejecting">
          <Button v-if="mode === 'code'" variant="ghost" size="tool" :disabled="busy" title="这张图不认：写下哪里不行，方寸按诊断重画一版（不会改你的仓库）"
            @click="rejecting = true"><Undo2 :size="14" aria-hidden="true" /> 驳回重画</Button>
          <Button variant="success" size="tool" class="ok" :disabled="!canApprove || approved" :title="review?.ok ? '确认这张图，允许导出' : '校验没过，先把硬门修过'"
            @click="emit('approve')"><CircleCheck v-if="approved || review?.ok" :size="14" aria-hidden="true" />{{ approved ? '已通过' : (review?.ok ? '通过这张图' : '硬门未过，不能通过') }}</Button>
        </template>
        <template v-else>
          <input v-model="rejectText" class="archd-reject-in" placeholder="哪里不行（例如：主进程太碎 / 有一条线连错了）"
            @keydown.enter="submitReject" />
          <Button variant="ghost" size="tool" @click="rejecting = false">取消</Button>
          <Button variant="danger" size="tool" class="danger" :disabled="busy" @click="submitReject">驳回并按诊断重画</Button>
        </template>
      </div>
    </div>
  </div>
</template>

<style scoped>
.archd {
  width: min(1280px, 96vw); max-height: 92vh; display: flex; flex-direction: column;
  background: var(--card); border: 1px solid var(--border); border-radius: 16px;
  box-shadow: var(--shadow); padding: 14px 16px 10px;
  /* 2026-12-01：右上角 ✕ 是绝对定位，壳子必须是定位上下文 */
  position: relative;
}
.archd-head { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; padding-bottom: 10px; border-bottom: 1px solid var(--line-2); padding-right: 26px; }
.archd-head-main { display: flex; flex-direction: column; gap: 2px; }
.archd-ttl { font-size: 16px; font-weight: 700; }
.archd-sub { font-size: 12px; color: var(--muted); }
/* 图种选择器（2026-12-02）：四个短名并排，选中的用主色；不占第二行 */
.archd-modes { display: flex; align-items: center; gap: 4px; flex-wrap: wrap; }
.archd-modes :deep(button) { height: 24px; padding: 0 8px; font-size: 12px; }
.archd-mode-note { font-size: 12px; color: var(--muted); }
.archd-text { font-size: 12px; color: var(--ink); background: var(--tint-3); border: 1px solid var(--border); border-radius: 999px; padding: 3px 10px; }
.archd-ver { font-size: 12px; font-weight: 700; color:var(--warn-text); background:var(--warning-soft); border: 1px solid var(--warn-text); border-radius: 999px; padding: 2px 8px; }
.archd-ok { font-size: 12px; font-weight: 700; color:var(--ok-text); background:var(--success-soft); border: 1px solid var(--ok-text); border-radius: 999px; padding: 2px 8px; }
.archd-grow { flex: 1; }
.archd-body { flex: 1; min-height: 0; display: grid; grid-template-columns: minmax(0, 1fr) 330px; gap: 12px; padding: 10px 0 6px; }
/* 缩放容器（2026-12-01）：图太宽时给一条自己的工具栏，100% = 原图像素 */
.archd-canvas-wrap { position: relative; min-height: 0; display: flex; flex-direction: column; }
.archd-zoom { position: absolute; top: 8px; right: 12px; z-index: 2; display: flex; align-items: center; gap: 3px;
  padding: 3px 6px; border: 1px solid var(--border); border-radius: 8px; background: var(--card); box-shadow: var(--shadow-card); }
.archd-zoom-pct { min-width: 38px; text-align: center; font-size: 12px; color: var(--muted); font-variant-numeric: tabular-nums; }
.archd-zoom :deep(button) { height: 24px; padding: 0 7px; font-size: 12px; }
/* ⚠ 2026-11-23：`scrollbar-gutter: stable` 这条**测试早就要求了、代码里一直没有**。
   `renderer-web-assert.js:9705` 原文：「反例自证过：去掉 scrollbar-gutter 后 ① 会红（2026-11-21）」
   —— 但那次修复从没提交进 0.7.8（0.7.8 的 dist CSS 里也没有），于是 0.7.8 每次跑都红这一条。
   症状：滚动条一出现，画布内宽少 15px → 等比 SVG 跟着缩 → 高度变 → 触发/解除滚动条 → 抖动。
   加在 `.archd-canvas` 上（不是 `#board.pv`，那是另一处）。 */
.archd-canvas { flex: 1; min-height: 0; overflow: auto; border: 1px solid var(--border); border-radius: 12px; background: var(--tint-3); padding: 4px; scrollbar-gutter: stable; }
.archd-canvas :deep(svg) { width: var(--arch-w, 100%); max-width: none; height: auto; display: block; }
.archd-side { min-height: 0; overflow: auto; display: flex; flex-direction: column; gap: 10px; }
.archd-side-block { border: 1px solid var(--border); border-radius: 10px; padding: 9px 11px; background: var(--card); }
.archd-side-h { font-size: 12px; font-weight: 700; display: flex; align-items: baseline; gap: 8px; flex-wrap: wrap; }
.archd-side-h.miss { color: var(--warning); }
.archd-side-n { font-size: 12px; font-weight: 400; color: var(--muted); }
.archd-side-note { font-size: 12px; color: var(--muted); line-height: 1.65; margin-top: 4px; }
.archd-side-list { margin-top: 6px; display: flex; flex-direction: column; gap: 3px; }
.archd-side-item { font-size: 12px; color: var(--ink); line-height: 1.55; word-break: break-all; }
.archd-side-none { font-size: 12px; color: var(--muted); margin-top: 4px; }
.archd-gen { font-weight: 600; }
.archd-exclude { margin-top: 8px; width: 100%; font-size: 12px; height: 26px; color:var(--danger-text); border-color:var(--danger-line); }
.archd-gate { display: flex; gap: 6px; margin-top: 6px; font-size: 12px; line-height: 1.5; }
.archd-gate .ag-i { flex: none; width: 12px; font-weight: 700; color:var(--ok-text); }
.archd-gate.bad .ag-i { color:var(--danger-text); }
.archd-gate.warn .ag-i { color:var(--warn-text); }
.archd-gate .ag-b { display: flex; flex-direction: column; gap: 1px; min-width: 0; }
.archd-gate .ag-d { color: var(--muted); }
.archd-gate.bad .ag-d { color:var(--danger-text); }
.archd-gate .ag-f { color:var(--muted); font-size: 12px; }
.archd-gate-sum { margin-top: 8px; font-size: 12px; line-height: 1.55; padding: 6px 8px; border-radius: 7px; }
.archd-gate-sum.bad { color:var(--danger-text); background:var(--danger-soft); border: 1px solid var(--danger-text); }
.archd-side-item.ex { display: flex; align-items: center; gap: 6px; }
.archd-reject-why { margin-top: 6px; font-size: 12px; line-height: 1.55; color:var(--danger-text); background:var(--danger-soft); border: 1px solid var(--danger-text); border-radius: 6px; padding: 4px 7px; }
.archd-side-item.ex span { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.ex-back { flex: none; font-size: 12px; height: 22px; padding: 0 6px; }
.archd-foot { padding-top: 8px; border-top: 1px solid var(--line-2); display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
.archd-foot-text { flex: 1 1 320px; font-size: 12px; color: var(--muted); line-height: 1.6; }
.archd-foot-text b { color: var(--ink); }
.archd-foot-acts { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.archd-foot-acts button { font-size: 12px; }
.archd-reject-in { width: 280px; height: 28px; padding: 0 9px; border: 1px solid var(--border); border-radius: 7px; font: inherit; font-size: 12px; background: var(--card); color: var(--ink); }
/* 生成中横幅 / 关闭确认（2026-11-05 暮雨第 2 条）——
   前者的唯一职责是"让你知道它还在跑、等了多久"；后者是"关掉要付什么代价"。
   两处都不编进度条：模型不回传进度，画一个 60% 就是假成功。 */
.archd-busybar {
  display: flex; align-items: center; gap: 8px; flex-wrap: wrap;
  margin: 0 14px 8px; padding: 7px 10px; border-radius: 8px;
  background: var(--tint); border: 1px solid var(--border);
  font-size: 12px; line-height: 1.6; color: var(--ink);
}
.archd-busybar b { color: var(--accent); }
.archd-busybar-note { font-size: 12px; color: var(--muted); }
.archd-busybar-dot {
  flex: none; width: 7px; height: 7px; border-radius: 50%; background: var(--accent);
  animation: archd-pulse 1.1s ease-in-out infinite;
}
/* 2026-12-06：缺依据时顶上横一条（不是警告色 —— 它是"这张图回答不了架构问题"，不是出错） */
.archd-weak {
  margin: 0 14px 6px; padding: 9px 12px; border-radius: 8px; font-size: 14px; line-height: 1.7;
  background: var(--warning-soft); border: 1px solid var(--warning-line); color: var(--warn-text);
}
.archd-weak b { color: var(--warn-text); font-weight: 700; }
/* ⚠ 动画挂在**小圆点**上，不挂按钮本体（check-button-styles ④ 守着这条） */
@keyframes archd-pulse { 0%, 100% { opacity: .25 } 50% { opacity: 1 } }
/* 2026-12-07「图在哪」这一条：路径必须能读、能点开、不会被截断成省略号 */
.archd-where {
  display: flex; align-items: center; gap: 8px; flex-wrap: wrap;
  margin: 0 14px 8px; padding: 8px 10px; border-radius: 8px;
  background: var(--tint); border: 1px solid var(--border);
  font-size: 14px; line-height: 1.6; color: var(--ink);
}
/* 有文件时这一条是面板的**答案**，不是提示：加一道 accent 边，让人一眼看见 */
.archd-where.has-file { border-color: var(--accent); background: var(--card); }
.archd-where-k { flex: none; font-weight: 600; color: var(--ink); }
.archd-where-p {
  flex: 1 1 260px; min-width: 0;
  padding: 3px 7px; border-radius: 5px;
  background: var(--tint); border: 1px solid var(--line-2); color: var(--ink);
  font-family: var(--mono, ui-monospace, Consolas, monospace); font-size: 12px;
  overflow-wrap: anywhere; word-break: break-all;
}
.archd-where-hint { color: var(--muted); }
.archd-where button { font-size: 12px; }

@media (max-width: 960px) {
  .archd-body { grid-template-columns: 1fr; }
  .archd-side { max-height: 260px; }
  .archd-reject-in { width: 100%; }
}
.archd-last { font-size: 12px; color: var(--muted); margin-right: 6px; }
.archd-last.bad { color: var(--warning); }
.archd-cancel { font-weight: 600; }
</style>
