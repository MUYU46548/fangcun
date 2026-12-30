<!--
  插件（2026-11-20 · 暮雨：“插件的分量已经很重了，我觉得完全可以从技能分立出去单干”）

  为什么单开一页：原来“DSH 插件”与“接入 MCP”都塞在“技能”页底部。
  它们和技能（模块化提示词）根本不是一件事：
    · 技能 = 一段给 agent 的提示词，复制过去它就自己装；
    · 插件 / MCP = **一条常驻通道**（命名管道 / 配置文件条目），装错了是“连不上”，不是“回答不好”。
  混在一页的后果是：查“技能版本对不对”的人要穿过 7 行 agent 接入说明，
  查“方寸到底接没接上 DSH”的人也不知道该往哪看（暮雨的两次反馈都落在这儿）。

  2026-12-26（1225 日志续作）：页签语义归位 ——
    · 本页只留方寸自己的 DSH 插件（dsh-fangcun）诊断；
    · 给别的 AI 工具的技能 + MCP 接入全部回“接入”页（views/SkillsView.vue）。
    “插件=DSH 专属项目”与“接入=技能+常驻通道”不再混在一起。

  ⚠ 边界（沿用原口径，一个字没松）：
    · **只读**：方寸不写 DSH 任何配置，也不猜别人的配置路径；
    · **只给材料**：MCP 配置段按本机路径生成后复制，粘贴保存是用户的手；
    · 唯一会写别人文件的是「接入到 Hermes」（hermesLink.ts，先备份 / 只加不删 / 写后自证）。
-->
<template>
  <main id="board" class="plugins-view">
    <!-- ── 页头 ───────────────────────────────────────────────────────── -->
    <header class="plg-head">
      <div class="plg-head-main">
        <h3>插件</h3>
        <p class="plg-head-sub">
          方寸自己的 <strong>DSH 插件</strong>（dsh-fangcun）—— 它让 DSH 直接连上方寸（走命名管道）。
          这一页只读、不改 DSH 任何配置；其它 AI 工具的技能与 MCP 接入在“接入”页。
        </p>
      </div>
      <div class="plg-head-acts">
        <Button variant="outline" size="tool" :disabled="busy" @click="reloadAll()">刷新</Button>
      </div>
    </header>

    <!-- ── 一眼看懂：三格事实（不猜、不凑） ────────────────────────────── -->
    <div class="plg-sum">
      <div class="plg-sum-cell">
        <span class="plg-sum-k">方寸本体</span>
        <span class="plg-sum-v">v{{ appVersion || '—' }}</span>
      </div>
      <div class="plg-sum-cell" :class="{ 'is-warn': !dshStatus || !dshStatus.dshVersion }">
        <span class="plg-sum-k">DSH 基座</span>
        <span class="plg-sum-v">{{ dshStatus ? (dshStatus.dshVersion ? 'v' + dshStatus.dshVersion : '读不到') : '—' }}</span>
      </div>
      <div class="plg-sum-cell" :class="{ 'is-warn': !dshPlugged }">
        <span class="plg-sum-k">DSH 插件</span>
        <span class="plg-sum-v">{{ dshPluginVersion || (dshStatus && dshStatus.installed ? '未装插件' : 'DSH 不在场') }}</span>
      </div>
      <div class="plg-sum-cell" :class="{ 'is-warn': dshStatus && !dshStatus.pipe.alive }">
        <span class="plg-sum-k">自带通道</span>
        <span class="plg-sum-v">{{ dshStatus ? (dshStatus.pipe.alive ? '通' : '不通') : '—' }}</span>
      </div>
      <div class="plg-sum-cell" :class="{ 'is-warn': dshDispatchBad }">
        <span class="plg-sum-k">派单最近一次</span>
        <span class="plg-sum-v">{{ dshDispatchText }}</span>
      </div>
    </div>

    <!-- ── ① 方寸插件（DSH）────────────────────────────────────────── -->
    <section class="plg-sec">
      <div class="plg-sec-h">
        <h4>方寸插件 · DSH</h4>
        <span class="plg-sec-sub">装没装 / 版本 / 自带通道通不通 / patch 里那条旧手工桥指向哪。只读，不改 DSH 任何配置。
          <b>DSH 是推荐客户端，不是必需</b>；不用 DSH 时不需要 dsh-fangcun，直接到“接入”页接你正在用的客户端。</span>
      </div>

      <div class="dsh-plugin plg-card">
        <div v-if="dshErr" class="skills-error">{{ dshErr }}</div>
        <div v-else-if="dshLoading && !dshStatus" class="plg-empty">读取中…</div>
        <div v-else-if="!dshStatus" class="plg-empty">读不到 DSH 状态 —— 不是“没装 DSH”</div>
        <template v-else>
          <div class="agent-row">
            <div class="agent-line1">
              <span class="agent-name">DSH 插件</span>
              <span class="agent-state">{{ dshStatus.installed ? '已装 DSH' : '没装 DSH' }}</span>
              <span v-for="p in dshStatus.plugins" :key="p.name" class="agent-link"
                    :class="'agent-link-' + (p.bundled ? 'linked' : 'none')"
                    :title="'装法：' + p.spec + (p.linkedDir ? '（' + p.linkedDir + '）' : '') + ' · profile：' + dshStatus.profile">
                {{ p.name }} {{ p.version || '(版本未知)' }}{{ p.bundled ? '' : '（未进 bundles）' }}
              </span>
            </div>
            <div class="agent-evidence">{{ dshStatus.summary }}</div>
            <div class="agent-howto">
              自带通道：{{ dshStatus.pipe.path }} ——
              <b>{{ dshStatus.pipe.alive ? '通' : '不通' }}</b>
              （插件自己直连，不用在 cordis.patch.yml 里写 command / args / env）
            </div>
            <div v-if="dshStatus.legacy" class="agent-howto">
              <TriangleAlert :size="14" aria-hidden="true" /> patch 第 {{ dshStatus.legacy.line }} 行还有一条旧的手工桥：{{ dshStatus.legacy.plugin }}，
              command 指向 {{ dshStatus.legacy.command }} ——
              {{ dshStatus.legacy.commandExists ? '文件存在' : '文件不存在（这条其实连不上）' }}{{ dshStatus.legacy.isDevPath ? '，且是开发目录' : '' }}。
              插件已自带接入，这条可以删掉（方寸不代改 DSH 配置）。
            </div>
          </div>

          <!-- 2026-12-25：DSH 只是推荐客户端。未装 DSH 时不能把这一块当“故障”催用户装 DSH/插件；
               应明确说可选、指到“接入”页，并写清不用 DSH 的代价。 -->
          <div v-if="!dshStatus.installed" class="plg-optional" data-dsh-optional>
            <b>本机没装 DSH —— 推荐客户端，不是必需。</b>
            <div>不用 DSH 时不需要装 dsh-fangcun 插件；直接到“接入”页选你正在用的客户端，点“复制配置段”或“让它自装”即可。</div>
            <div class="hint">
              不用 DSH 的代价：依赖 DSH 的能力不可用或变弱——DSH 派单取件与会话（规划对话、筹划对话、项目问答、深入拷问、决定执行等）、
              fangcun_* 插件工具、桌面挂件、会话 token 用量回写。任务卡、待办、日志、项目、决策、记忆、技能、看板服务仍照常。
            </div>
          </div>
          <template v-if="dshStatus.installed">
          <!-- ── 三方版本 / 派单链路诊断（2026-11-21）──────────────────
               暮雨原话：“插件页就算写‘不通’，世界上也不会有任何人知道有什么问题。”
               所以这里不是再写一个“通/不通”，而是**逐环给结论 + 该升级哪一边**：
               方寸本体 / DSH 基座 / 插件 / 兼容声明 / 通道 / 签名密钥 / 派单审计。 -->
          <div class="plg-verdict" v-if="dshStatus.checks && dshStatus.checks.length" :class="'plg-v-' + dshWorst" data-dsh-verdict>
            <b>{{ dshWorstText }}</b>
            <span>{{ dshStatus.verdict }}</span>
          </div>
          <!-- 2026-11-21 暮雨：“没有任何主动修复按钮，也没有复制提示词给 DSH 修复的选项。”
               方寸有资格做的只有两件：生成**自己的**派单密钥、打开 DSH profile 目录（只开不写）。
               要改 DSH 配置的（升级插件 / 删旧桥）给一段可复制提示词，由用户贴给 DSH 执行。 -->
          <div class="plg-fixbar" v-if="dshIssues.length" data-dsh-fixbar>
            <Button v-if="secretNeedsFix" variant="primary" size="tool" @click="fixSecret()"
              title="只写方寸自己的 userData/dispatch-secret，不碰 DSH 任何配置"><KeyRound :size="14" aria-hidden="true" /> 生成派单密钥</Button>
            <Button variant="primary" size="tool" @click="copyRepairPrompt()"
              title="把当前诊断 + 逐条修复动作复制成一段 Markdown，粘给 DSH 让它自己修"><ClipboardList :size="14" aria-hidden="true" /> 复制修复提示词（贴给 DSH）</Button>
            <Button variant="outline" size="tool" @click="openDshProfile()"
              title="只打开资源管理器；方寸不会写 DSH 配置"><Folder :size="14" aria-hidden="true" /> 打开 DSH 配置目录</Button>
          </div>
          <div class="plg-checks" v-if="dshStatus.checks && dshStatus.checks.length" data-dsh-checks>
            <div v-for="c in dshStatus.checks" :key="c.key" class="plg-check" :class="'plg-check-' + c.status">
              <span class="plg-check-badge">
                <CircleCheck v-if="c.status === 'ok'" :size="14" aria-hidden="true" />
                <TriangleAlert v-else-if="c.status === 'warn'" :size="14" aria-hidden="true" />
                <CircleX v-else-if="c.status === 'bad'" :size="14" aria-hidden="true" />
                <CircleHelp v-else :size="14" aria-hidden="true" />
              </span>
              <span class="plg-check-label">{{ c.label }}</span>
              <span class="plg-check-detail">{{ c.detail }}</span>
              <span v-if="c.action" class="plg-check-action"><ArrowRight :size="14" aria-hidden="true" /> {{ c.action }}</span>
            </div>
          </div>
          <div class="agent-howto" v-if="dshStatus.dispatch">
            派单审计：待消费 {{ dshStatus.dispatch.pending || 0 }} · 被拒 {{ dshStatus.dispatch.rejected || 0 }} ·
            {{ dshStatus.dispatch.dir }}
          </div>
          </template>
        </template>
      </div>
    </section>

  </main>
</template>

<script setup lang="ts">
import { ArrowRight, CircleCheck, CircleHelp, CircleX, ClipboardList, Folder, KeyRound, TriangleAlert } from 'lucide-vue-next'
import { computed, onMounted, ref } from 'vue'
import Button from '../components/ui/Button.vue'

/**
 * ⚠ 三个注入项都不是数据，而是“本页没有的能力”：
 *   toast  —— 提示条是全站状态；
 *   copy   —— 预留：以后要复制路径时走主进程剪贴板 + 统一 toast；
 *   appVersion —— 版本号真身在主进程（渲染层只显示，不自己编）。
 */
const props = defineProps<{
  toast: (msg: string, type?: 'success' | 'error' | 'info') => void
  appVersion?: string
}>()

// ── ① DSH 插件（2026-11-06 暮雨：“依然未体现 DSH 插件相关”）──────────────
// 事实：`dsh-fangcun` 是个真 npm 包，装进 DSH profile 的 bundles 就会加载，
// 它自己直连方寸的命名管道 —— 根本不需要在 cordis.patch.yml 里抄 command/args/env。
interface DshPluginRowUi {
  name: string; bundled: boolean; version: string; spec: string; linkedDir?: string; selfConnect: string
  compatDsh?: string; compatReleases?: Record<string, string>
}
interface DshCheckUi {
  key: string
  label: string
  status: 'ok' | 'warn' | 'bad' | 'unknown'
  detail: string
  action: string
}
interface DshDispatchUi {
  dir: string
  pending: number
  rejected: number
  secret: { present: boolean; path: string; pluginPath?: string; same?: boolean }
  last?: { at: string; ok: boolean; reason?: string; project?: string; kind?: string; sessionId?: string; error?: string }
  recent: { at: string; ok: boolean; reason?: string; project?: string; kind?: string; sessionId?: string; error?: string }[]
}
interface DshPluginUi {
  dshHome: string; installed: boolean; profile: string; profileDir: string
  dshVersion: string; dshVersionFrom: string
  plugins: DshPluginRowUi[]
  pipe: { path: string; alive: boolean }
  dispatch: DshDispatchUi
  checks: DshCheckUi[]
  verdict: string
  legacy?: { line: number; plugin: string; command: string; commandExists: boolean; isDevPath: boolean }
  summary: string
}
const dshStatus = ref<DshPluginUi | null>(null)
const dshLoading = ref(true)
const dshErr = ref('')

/** 插件真装进 bundles 的那个包（不是“本机能找到 dsh-fangcun 这个目录”就算装上） */
const dshPlugged = computed(() => !!(dshStatus.value && dshStatus.value.plugins.some((p) => p.bundled)))
const dshPluginVersion = computed(() => {
  const p = (dshStatus.value?.plugins || []).find((x) => x.bundled) || (dshStatus.value?.plugins || [])[0]
  if (!p) return ''
  return p.version ? 'v' + p.version : '版本未知'
})

/** 诊断清单里最严重的一档（页面顶部的结论色就用它，不另算一套口径） */
const dshWorst = computed<DshCheckUi['status']>(() => {
  const rank: Record<DshCheckUi['status'], number> = { ok: 0, unknown: 1, warn: 2, bad: 3 }
  const rows = dshStatus.value?.checks || []
  if (!rows.length) return 'unknown'
  return rows.reduce((acc, c) => (rank[c.status] > rank[acc] ? c.status : acc), 'ok' as DshCheckUi['status'])
})
const dshWorstText = computed(() => ({
  ok: '三方一致', warn: '有注意项', bad: '有不通的环节', unknown: '有一项读不到证据',
} as Record<DshCheckUi['status'], string>)[dshWorst.value])
/** 非 ok 的诊断项（决定修复条是否出现） */
const dshIssues = computed(() => (dshStatus.value?.checks || []).filter(c => c.status !== 'ok'))
/** 密钥还没生成 → 可以“主动修”（生成只落方寸 userData，不碰 DSH） */
const secretNeedsFix = computed(() => {
  const s = dshStatus.value?.dispatch?.secret
  return !!s && !s.present
})

/** 派单最近一次：失败就标警（这是“到底有没有开成会话”的唯一客观记录） */
const dshDispatchBad = computed(() => {
  const d = dshStatus.value?.dispatch
  if (!d) return false
  return (!!d.last && d.last.ok === false) || d.pending > 0
})
const dshDispatchText = computed(() => {
  const d = dshStatus.value?.dispatch
  if (!d) return '—'
  if (d.last && d.last.ok === false) return '被拒 · ' + String(d.last.reason || '未知')
  if (d.pending > 0) return `待消费 ${d.pending}`
  if (d.last) return '成功 · ' + String(d.last.at || '').slice(5, 16).replace('T', ' ')
  return '还没有'
})

/** 主动修复 ①：生成方寸自己的派单密钥（只写方寸 userData，不碰 DSH） */
async function fixSecret(): Promise<void> {
  const t: any = window.tegula
  if (typeof t.dispatchEnsureSecret !== 'function') { props.toast('当前主进程是旧版本，没有“生成密钥”这个通道', 'error'); return }
  const r: any = await t.dispatchEnsureSecret()
  if (r && r.ok) {
    props.toast('已生成派单密钥：' + (r.path || '') + '（插件读同一处；现在点「发送给 DSH」会带上签名）', 'success')
    await loadDshPlugin()
  } else {
    props.toast('生成失败：' + ((r && (r.error || r.message)) || '未知原因'), 'error')
  }
}

/** 主动修复 ②：把诊断 + 逐条动作复制成一段可直接贴给 DSH 的修复提示词 */
async function copyRepairPrompt(): Promise<void> {
  const s = dshStatus.value
  if (!s) { props.toast('还没有诊断结果，先点「刷新」', 'error'); return }
  const lines = [
    '你是 DSH 桌面版里执行修复的 agent。方寸（tegula）插件页给出了下面的诊断，请逐条修，修完逐条回报。',
    '',
    '## 当前事实',
    `- 方寸本体：v${props.appVersion || '?'}`,
    `- DSH 基座：${s.dshVersion ? 'v' + s.dshVersion : '读不到（不要猜版本；可先确认 DSH 安装目录）'}`,
    `- DSH profile：${s.profileDir || '(读不到)'}`,
    `- 方寸插件：${(s.plugins || []).map(p => `${p.name} ${p.version || '(版本未知)'}${p.bundled ? '（已进 bundles）' : '（**没进 bundles**）'}`).join('；') || '没装'}`,
    `- MCP 通道：${s.pipe?.alive ? '通' : '不通'}（${s.pipe?.path || ''}）`,
    `- 派单审计：待消费 ${s.dispatch?.pending ?? 0} · 被拒 ${s.dispatch?.rejected ?? 0} · ${s.dispatch?.dir || ''}`,
    '',
    '## 逐条诊断（非 ok 的请修，ok 的不要动）',
    ...(s.checks || []).map(c => `- [${c.status}] ${c.label}：${c.detail}${c.action ? ' —— 建议动作：' + c.action : ''}`),
    '',
    '## 边界（必须遵守）',
    '- 改任何 DSH 配置前先备份（例如 `cordis.patch.yml.bak-fangcun-<时间戳>`）。',
    '- 不要动方寸的 `task-data/`、`memory/`、`.dispatch-dsh/` 里的数据文件；那些是用户的记录。',
    '- 插件版本低于 0.7.3 就升级 `dsh-fangcun` 到最新版（npm / GitHub Release 的 tgz 都行），再重启 DSH。',
    '- 旧手工桥（`cordis.patch.yml` 里 `- id: mcp-fangcun` 那段）在插件已自带接入的前提下可以删；先备份、只删那一段。',
    '- 密钥缺失/不一致时不要伪造派单；让用户在方寸里点一次「发送给 DSH」（方寸会自动生成）。',
    '',
    '## 完成后回报',
    '- 改了哪些文件、备份在哪；',
    '- 重启后：MCP 通道是否通、派单能否开新会话、`audit.jsonl` 最新一行是什么。',
  ]
  const t: any = window.tegula
  if (typeof t.clipboardWriteText !== 'function') { props.toast('当前主进程没有剪贴板通道（旧版本）', 'error'); return }
  const c: any = await t.clipboardWriteText(lines.join('\n'))
  if (c && c.ok !== false) props.toast('已复制修复提示词 —— 打开 DSH 粘贴，让它按诊断逐条修', 'success')
  else props.toast('复制失败：' + ((c && (c.error || c.message)) || '剪贴板不可用'), 'error')
}

/** 主动修复 ③：打开 DSH profile 目录（只打开资源管理器，不写配置） */
async function openDshProfile(): Promise<void> {
  const t: any = window.tegula
  if (typeof t.mcpDshProfileOpen !== 'function') { props.toast('当前主进程是旧版本，没有这个通道', 'error'); return }
  const r: any = await t.mcpDshProfileOpen()
  if (r && r.ok) props.toast(r.message || '已打开 DSH profile 目录', 'success')
  else props.toast('打开失败：' + ((r && (r.message || r.error)) || '未知原因'), 'error')
}

async function loadDshPlugin(): Promise<void> {
  dshLoading.value = true
  dshErr.value = ''
  try {
    const t: any = window.tegula
    if (typeof t.mcpDshPlugin !== 'function') {
      dshStatus.value = null
      dshErr.value = '当前主进程没有“DSH 插件状态”这个通道（旧版本）—— 这一块读不到'
      return
    }
    const r: any = await t.mcpDshPlugin()
    if (r && r.ok) dshStatus.value = r as DshPluginUi
    else { dshStatus.value = null; dshErr.value = (r && r.message) || '读取 DSH 插件状态失败' }
  } catch (e: any) {
    dshStatus.value = null
    dshErr.value = '读取 DSH 插件状态失败：' + (e?.message || e)
  } finally {
    dshLoading.value = false
  }
}

const busy = computed(() => dshLoading.value)

async function reloadAll(): Promise<void> {
  await loadDshPlugin()
}

onMounted(() => {
  void loadDshPlugin()
})
</script>
