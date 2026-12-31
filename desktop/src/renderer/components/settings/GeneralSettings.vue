<!--
  设置 · 通用（2026-10-30 App.vue 拆分第七刀）：版本与更新 / 外观主题 / 外观形态 / 念头上限 / 顶部工具栏。状态仍留在 App，经 provide("fc-settings") 共享。
-->
<script setup lang="ts">
import { Check, LayoutGrid } from 'lucide-vue-next'
import { computed, inject, onMounted, ref } from 'vue'
import Button from '../ui/Button.vue'

defineProps<{ active: boolean }>()
const ctx: any = inject('fc-settings')
const {
  appVersion, updateState, checkUpdate, downloadUpdate, installUpdate, disableGpu, onDisableGpuChange, THEME_LIST, lightThemes, darkThemes, theme, setTheme, APPEARANCE_LIST, appearance, setAppearance, IDEA_TEXT_DEFAULT, IDEA_TEXT_HARD_MAX, IDEA_TEXT_MIN, ideaMaxChars, onIdeaMaxChange, views, viewLayout, VIEW_PRESETS, VIEWS_MIN_VISIBLE, VIEWS_MAX_VISIBLE, curLayoutName, onViewVisibleChange, onViewVisibleToggle, resetCollapsedViews, openViewLayout, applyViewPreset,
} = ctx

// ── 记忆开关（2026-11-20）────────────────────────────────────────────
// 真身 prefs.json；缺省开（键不存在 = 开）。只关 agent 的自动读写，
// 记忆页照常可看可管 —— 否则用户想静音只能删数据。
const memoryEnabled = ref(true)
const memoryInjectCore = ref(true)
const memoryBriefing = ref(true)
// 2026-12-02（暮雨）：驳回记忆允许 AI 按需查，但默认关（防污染）。
// 这是**允许型**开关：键不存在 = 关；打开后 agent 才能传 includeRevoked=true。
const memoryAgentRevoked = ref(false)
// 常读记忆的字数上限（用户可调；键不存在 = 3000）
const memoryCoreBudget = ref(3000)
// 2026-12-02（卡 89ff0e4e）：检索 / 开工简报的条数与字数也是用户旋钮，不再写死。
const memorySearchLimit = ref(10)
const memorySearchBudget = ref(3000)
const memoryBriefingBudget = ref(6000)
// 2026-12-26：连续多少天没有真使用转“待复核”（只提示，不自动撤销；钉住不动）
const memoryReviewDays = ref(180)
/** 语义：保存后**下一次调用**就按新值算（主进程每次现读 prefs），不用重启 */
const MEMORY_BUDGET_HINT = '保存后下一次调用生效（主进程每次现读，不用重启）'
// 勾了「自动注入」但预算偏小时，明说会被丢 —— 不许静默
const budgetNote = computed(() => {
  if (!memoryEnabled.value || !memoryInjectCore.value) return ''
  const b = clampBudget(memoryCoreBudget.value)
  return b < 900 ? ('预算 ' + b + ' 字偏小：常读条目放不下时会被丢掉，' + '需要全部带上就调到 1000 以上。') : ''
})
const memoryMsg = ref('')

async function loadMemoryPrefs(): Promise<void> {
  try {
    const p: any = await (window as any).tegula.prefsGet()
    memoryEnabled.value = p?.memoryEnabled !== false
    memoryInjectCore.value = p?.memoryInjectCore !== false
    memoryBriefing.value = p?.memoryBriefing !== false
    memoryAgentRevoked.value = p?.memoryAgentRevoked === true
    const b = Number(p?.memoryCoreBudget)
    memoryCoreBudget.value = Number.isFinite(b) && b > 0 ? b : 3000
    memorySearchLimit.value = clampNum(p?.memorySearchLimit, 1, 50, 10)
    memorySearchBudget.value = clampNum(p?.memorySearchBudget, 200, 20000, 3000)
    memoryBriefingBudget.value = clampNum(p?.memoryBriefingBudget, 500, 20000, 6000)
    memoryReviewDays.value = clampNum(p?.memoryReviewDays, 30, 3650, 180)
  } catch { /* 读不到偏好按开处理；不挡设置页 */ }
}

/** 数值旋钮通用：认不出 → 默认值；越界 → 钳到区间（与主进程同一口径） */
function clampNum(v: any, lo: number, hi: number, def: number): number {
  const n = Number(v)
  if (!Number.isFinite(n) || n <= 0) return def
  return Math.round(Math.min(hi, Math.max(lo, n)))
}

/** 预算钳到 200–4000（与主进程 CORE_BUDGET_MIN/MAX 同一区间，前端先挡一道） */
function clampBudget(v: any): number {
  const n = Number(v)
  if (!Number.isFinite(n) || n <= 0) return 3000
  return Math.round(Math.min(4000, Math.max(200, n)))
}

async function saveMemoryPrefs(): Promise<void> {
  memoryMsg.value = '存…'
  try {
    const r: any = await (window as any).tegula.prefsSetMany({
      memoryEnabled: memoryEnabled.value,
      memoryInjectCore: memoryInjectCore.value,
      memoryBriefing: memoryBriefing.value,
      memoryAgentRevoked: memoryAgentRevoked.value,
      memoryCoreBudget: clampBudget(memoryCoreBudget.value),
      memorySearchLimit: clampNum(memorySearchLimit.value, 1, 50, 10),
      memorySearchBudget: clampNum(memorySearchBudget.value, 200, 20000, 3000),
      memoryBriefingBudget: clampNum(memoryBriefingBudget.value, 500, 20000, 6000),
      memoryReviewDays: clampNum(memoryReviewDays.value, 30, 3650, 180),
    })
    memoryMsg.value = r?.ok === false ? ('没存进去：' + (r?.error || '未知原因')) : '已保存（下一次调用生效）'
  } catch (e: any) {
    memoryMsg.value = '没存进去：' + (e?.message || e)
  }
}

// ── 开机自启（2026-11-21）────────────────────────────────────────────
// 默认关；只有勾选才写当前用户启动项。杀软可能拦截，必须在界面上提前说清楚。
const autoStart = ref(false)
const autoStartBusy = ref(false)
const autoStartSupported = ref(true)
const autoStartMsg = ref('')

async function loadAutoStart(): Promise<void> {
  try {
    const r: any = await (window as any).tegula.getAutoStart()
    autoStartSupported.value = r?.supported !== false
    autoStart.value = !!r?.enabled
    autoStartMsg.value = r?.reason || ''
  } catch (e: any) {
    autoStartSupported.value = false
    autoStartMsg.value = '读不到开机启动状态：' + (e?.message || e)
  }
}

async function onAutoStartChange(e: Event): Promise<void> {
  const want = !!(e.target as HTMLInputElement | null)?.checked
  autoStartBusy.value = true
  autoStartMsg.value = want ? '正在写入启动项…' : '正在移除启动项…'
  try {
    const r: any = await (window as any).tegula.setAutoStart(want)
    autoStart.value = !!r?.enabled
    autoStartSupported.value = r?.supported !== false
    if (r?.ok) {
      autoStartMsg.value = autoStart.value ? '已开启：下次登录会自动启动方寸' : '已关闭：不再随登录启动'
    } else {
      autoStartMsg.value = String(r?.reason || '系统没有接受这次修改（可能被杀毒软件/组策略拦截）')
    }
  } catch (e: any) {
    autoStart.value = !want
    autoStartMsg.value = '设置失败：' + (e?.message || e)
  } finally {
    autoStartBusy.value = false
  }
}

// ── DSH 派单总闸 / 花钱确认（2026-11-21 · 卡 2bd6106a）────────────────────
// 已搬进「设置 → Agent」：见 components/settings/DshAgentSettings.vue。
// 这里一行也不留 —— 两处都能改同一份 prefs 的话，用户永远不知道哪份才是真的。

// ── 启动时自动检查更新（2026-11-28 · 暮雨：「启动时自动检查更新要做，而且必须可以在设置里
// 关闭（默认开启）」）────────────────────────────────────────────────────
// 真身 prefs.json（键 autoCheckUpdate）；缺省开 —— `!== false` 与主进程同一口径。
// 只在打包态真发请求（开发态会跳过并落日志），窗口缩在托盘也照样查、照样进通知中心。
const autoCheckUpdate = ref(true)
const autoCheckMsg = ref('')

// 2026-12-25（问卷 `1225-筹划日志与验收联动` S1 A）：筹划派单自动生成日志 —— 默认开，可关。
const shapeDispatchLog = ref(true)
const shapeLogMsg = ref('')

async function loadShapeLogPrefs(): Promise<void> {
  try {
    const p: any = await (window as any).tegula.prefsGet()
    shapeDispatchLog.value = p?.shapeDispatchLog !== false
  } catch { /* 读不到按默认开；不吓用户 */ }
}

async function saveShapeLogPrefs(): Promise<void> {
  shapeLogMsg.value = '保存中…'
  try {
    const r: any = await (window as any).tegula.prefsSetMany({ shapeDispatchLog: shapeDispatchLog.value })
    shapeLogMsg.value = r?.ok === false
      ? ('没存进去：' + (r?.error || '未知原因'))
      : (shapeDispatchLog.value ? '已开启：筹划派单成功后会自动记一条日志（标题行带“筹划”徽章）。' : '已关闭：筹划派单不再自动记日志；已有日志保留。')
  } catch (e: any) {
    shapeLogMsg.value = '没存进去：' + ((e && e.message) || e)
  }
}

async function loadAutoCheck(): Promise<void> {
  try {
    const p: any = await (window as any).tegula.prefsGet()
    autoCheckUpdate.value = p?.autoCheckUpdate !== false
  } catch { /* 读不到按默认开；不挡设置页 */ }
}

async function saveAutoCheck(e: Event): Promise<void> {
  const want = !!(e.target as HTMLInputElement | null)?.checked
  autoCheckUpdate.value = want
  autoCheckMsg.value = '存…'
  try {
    const r: any = await (window as any).tegula.prefsSetMany({ autoCheckUpdate: want })
    if (r?.ok === false) {
      autoCheckMsg.value = '没存进去：' + (r?.error || '未知原因')
    } else {
      autoCheckMsg.value = want
        ? '已开启：下次启动会自动查一次（只查版本号，不自动下载）'
        : '已关闭：启动时不再联网查版本，仍可手动点「检查更新」'
    }
  } catch (err: any) {
    autoCheckMsg.value = '没存进去：' + (err?.message || err)
  }
}

onMounted(() => { void loadMemoryPrefs(); void loadAutoStart(); void loadAutoCheck(); void loadShapeLogPrefs() })
</script>

<template>
          <div class="sect" v-show="active">
            <h4>版本与更新</h4>
            <div class="ver-row">
              <span class="ver-num">v{{ appVersion }}</span>
              <span v-if="updateState.checked" class="hint">{{ updateState.msg }}</span>
            </div>
            <div class="sect-btns">
              <Button variant="ghost" size="tool" class="ghost font-[inherit]" :disabled="updateState.busy" @click="checkUpdate">
                {{ updateState.busy ? '检查中…' : '检查更新' }}
              </Button>
              <Button v-if="updateState.available" variant="primary" size="tool" class="pri font-[inherit]" :disabled="updateState.busy" @click="downloadUpdate">
                下载 v{{ updateState.version }}
              </Button>
              <Button v-if="updateState.downloaded" variant="primary" size="tool" class="pri font-[inherit]" @click="installUpdate">
                退出并安装
              </Button>
            </div>
            <div class="hint">更新包托管在 GitHub Releases，检查与下载需联网。</div>
            <!-- 启动自动检查更新（2026-11-28）：默认开；关掉后只有手动点「检查更新」才联网。
                 只查版本号（latest.yml），不自动下载 —— 下不下、装不装仍由你点。 -->
            <label class="chk" title="启动后约 10 秒查一次 GitHub Releases 的版本号；只在打包版生效。发现新版本会进通知中心，不会自动下载。">
              <input type="checkbox" :checked="autoCheckUpdate" @change="saveAutoCheck" />
              启动时自动检查更新（默认开启，只有手动关闭）
            </label>
            <div class="hint">
              只访问 GitHub Releases 查<b>版本号</b>，不下载安装包；发现新版本会进通知中心 + 弹系统通知。
              关掉后启动不再联网，仍可随时点上面的「检查更新」。
            </div>
            <div v-if="autoCheckMsg" class="hint">{{ autoCheckMsg }}</div>
            <!-- 2026-09-25（用户第 1/3/9 条）：界面卡顿/点不动的人工验证杠杆。 -->
            <label class="chk gpu-chk" title="关掉 Chromium 的 GPU 合成。若“点输入框要切窗口才恢复”仍复发，勾上它重启再试。">
              <input type="checkbox" v-model="disableGpu" @change="onDisableGpuChange" />
              禁用硬件加速（界面若出现卡顿/点不动的兜底，需重启生效）
            </label>
          </div>
          <!-- 开机自启（2026-11-21）：默认关；只有勾选才写当前用户启动项。 -->
          <div class="sect" id="set-startup" v-show="active">
            <h4>启动</h4>
            <label class="chk" title="会写入当前用户的 Windows 启动项；不需要管理员权限">
              <input type="checkbox" :checked="autoStart" :disabled="!autoStartSupported || autoStartBusy" @change="onAutoStartChange" />
              开机自动启动方寸（可选，默认关闭）
            </label>
            <div class="hint">
              勾选后会写入当前用户的 Windows 启动项（不要求管理员），登录后<b>只在托盘里运行、不弹主窗口</b>。<b>部分杀毒软件会拦截或提示“程序试图添加开机启动”，届时需要在杀毒软件里允许本程序</b>；不勾选则完全不会写。
            </div>
            <div v-if="autoStartMsg" class="hint">{{ autoStartMsg }}</div>
          </div>
          <!-- 2026-11-21（卡 2bd6106a）：DSH 派单 / 花钱动作确认已搬进「Agent」分类，
               本页不再重复渲染（同一个开关两处能改 = 用户永远不知道哪份是真的）。 -->

          <div class="sect" id="set-theme" v-show="active">
            <h4>外观主题</h4>
            <div class="hint">只换配色，不改布局；六套全部过可读性检查（正文 / 次要文字 / 按钮白字对比度 ≥ WCAG AA）。</div>
            <!-- 2026-11-22（用户：「主题亮暗两排，方寸也可以做」）：按明暗分组，各带文字标题。
                 方寸现在一套暗色都没有 —— 暗色排如实写"还没做"，不摆空圈。 -->
            <div class="theme-group">
              <div class="theme-group-title">亮色主题</div>
              <div class="theme-swatches">
                <button v-for="t in lightThemes" :key="t.id" class="theme-swatch font-[inherit]"
                  :class="{ on: theme === t.id }" :title="'切换到主题：' + t.name" @click="setTheme(t.id)">
                  <span class="sw-dot" :style="{ background: t.dot }"></span>
                  <span class="sw-name">{{ t.name }}</span>
                  <span v-if="theme === t.id" class="sw-check"><Check :size="14" aria-hidden="true" /></span>
                </button>
              </div>
            </div>
            <div class="theme-group">
              <div class="theme-group-title">暗色主题</div>
              <div v-if="darkThemes.length" class="theme-swatches">
                <button v-for="t in darkThemes" :key="t.id" class="theme-swatch font-[inherit]"
                  :class="{ on: theme === t.id }" :title="'切换到主题：' + t.name" @click="setTheme(t.id)">
                  <span class="sw-dot" :style="{ background: t.dot }"></span>
                  <span class="sw-name">{{ t.name }}</span>
                  <span v-if="theme === t.id" class="sw-check"><Check :size="14" aria-hidden="true" /></span>
                </button>
              </div>
              <div v-else class="theme-group-empty">还没做 —— 方寸现在只有浅色主题。要加暗色，先把界面里的白底换成主题令牌（已记卡，属美化类，可后延）。</div>
            </div>
          </div>
          <!-- 2026-10-30 卡 004：全局外观（阴影 / 扁平）——
               与上面的主题**互相独立**：换主题不改影子，换外观不改配色。
               默认扁平；选阴影后卡片 / 按钮 / 弹层按三档高度浮起来，即时生效、落 prefs.json。 -->
          <div class="sect" id="set-appearance" v-show="active">
            <h4>外观形态</h4>
            <div class="hint">只换“有没有影子”，不改配色与布局；与上面的主题互不影响，随时可切回来。</div>
            <div class="appearance-row">
              <button v-for="a in APPEARANCE_LIST" :key="a.id" class="appearance-btn font-[inherit]"
                :class="[{ on: appearance === a.id }, 'ap-' + a.id]"
                :title="a.hint" @click="setAppearance(a.id)">
                <span class="ap-preview"><span class="ap-card"></span></span>
                <span class="ap-name">{{ a.name }}</span>
                <span class="ap-hint">{{ a.id === 'flat' ? '零阴影' : '三档高度' }}</span>
              </button>
            </div>
          </div>
          <!-- 念头长度上限（2026-10-25 暮雨：“MAX_TEXT = 4000 太小了，或者弄个用户可以
               自己设置的设置项……但是设个硬上限 20000”）。
               ⚠ 三个数与主进程 `services/ideas.ts` 的 IDEA_TEXT_* 必须一致 ——
                 主进程是真守门人（prefs.json 可手改，它会再夹一次），这里是给人看的量程。 -->
          <div class="sect" v-show="active">
            <h4>念头长度上限</h4>
            <div class="hint">
              “想法池”里单条念头最多能写多少<b>字符</b>（含标点与换行）。超了会明确报错，不会悄悄截断。
              默认 {{ IDEA_TEXT_DEFAULT }}，最大 {{ IDEA_TEXT_HARD_MAX }}。
            </div>
            <div class="slider-row">
              <input type="range" class="slider font-[inherit]"
                :min="IDEA_TEXT_MIN" :max="IDEA_TEXT_HARD_MAX" step="1000"
                v-model.number="ideaMaxChars" @change="onIdeaMaxChange"
                :aria-label="'念头长度上限（字）'" />
              <span class="slider-val">{{ ideaMaxChars.toLocaleString() }} 字</span>
            </div>
            <div class="hint">改完立刻生效（落进 prefs.json，重启也在）；滑块到头也不会超过 {{ IDEA_TEXT_HARD_MAX }}。</div>
          </div>
          <div class="sect" v-show="active">
            <h4>顶栏页签</h4>
            <div class="hint">
              现在有三套工作区预设，还能自己拖。<b>点亮 = 顶栏直接显示；点灭 = 收进“更多”</b>。
              下限 {{ VIEWS_MIN_VISIBLE }} 个、上限 {{ VIEWS_MAX_VISIBLE }} 个 —— 收光了找不到工具，放满了页面被挤爆。
            </div>
            <div class="views-presets">
              <Button v-for="p in VIEW_PRESETS" :key="'vpres-' + p.id" size="tool"
                :variant="viewLayout.preset === p.id ? 'primary' : 'ghost'"
                :title="p.desc" @click="applyViewPreset(p.id)">{{ p.label }}</Button>
              <Button size="tool" variant="ghost" title="打开拖拽画布：排序 + 显示/收起，能保存能取消"
                @click="openViewLayout"><LayoutGrid :size="14" aria-hidden="true" /> 自定义（拖拽）…</Button>
              <span class="views-cur">当前：{{ curLayoutName }}</span>
            </div>
            <div class="views-pick" role="group" aria-label="顶栏页签显示">
              <button v-for="v in views" :key="'vp-' + v.id" type="button"
                class="views-chip font-[inherit]"
                :class="{ off: viewLayout.hidden.includes(v.id) }"
                :aria-pressed="!viewLayout.hidden.includes(v.id)"
                :title="viewLayout.hidden.includes(v.id) ? '已收进“更多”——点一下放回顶栏' : '正在顶栏显示——点一下收进“更多”'"
                @click="onViewVisibleToggle(v.id)">
                <span class="vc-dot" aria-hidden="true"></span>{{ v.label }}
              </button>
            </div>
            <div class="sect-btns">
              <Button variant="ghost" size="tool" @click="resetCollapsedViews">恢复默认（日常工作区）</Button>
            </div>
          </div>
          <!-- 记忆开关（2026-11-20）：一个总开关 + 两个子开关。
               只影响 agent 的自动读写；记忆页照常可看可管。默认开（键不存在 = 开）。 -->
          <div class="sect" id="set-memory" v-show="active">
            <h4>记忆</h4>
            <div class="hint">
              记忆是方寸的可选功能。这里只控制 <b>agent 会不会自动读记忆</b>；
              关掉后数据还在，记忆页照常能看、能改。
            </div>
            <label class="chk mem-pref"><input type="checkbox" v-model="memoryEnabled" @change="saveMemoryPrefs" />
              启用记忆（默认开）
            </label>
            <label class="chk mem-pref"><input type="checkbox" v-model="memoryInjectCore" :disabled="!memoryEnabled" @change="saveMemoryPrefs" />
              开工时自动带上常读记忆（{{ memoryCoreBudget }} 字以内）
            </label>
            <!-- 预算用户可调（2026-11-24 暮雨：「预算应该用户可调，不要写死代码」）。
                 原来 800 是硬上限，钉住条数一多就静默丢条目 —— 而提示语还说"请减少钉住条目"，
                 把设计的约束说成了用户的规定。 -->
            <label class="chk mem-pref mem-budget" :class="{ off: !memoryEnabled || !memoryInjectCore }">
              常读记忆字数上限
              <input type="number" class="mem-budget-in" min="200" max="4000" step="50"
                v-model.number="memoryCoreBudget" :disabled="!memoryEnabled || !memoryInjectCore"
                @change="saveMemoryPrefs" />
              <span class="hint-inline">字（200–4000，默认 3000）</span>
            </label>
            <div class="hint" v-if="budgetNote">{{ budgetNote }}</div>
            <label class="chk mem-pref"><input type="checkbox" v-model="memoryBriefing" :disabled="!memoryEnabled" @change="saveMemoryPrefs" />
              开工时按项目给一份提醒（默认 5 条）
            </label>
            <!-- 2026-12-02（卡 89ff0e4e）：检索/简报的条数与字数也是用户旋钮。
                 原先写死 MEMORY_BUDGETS.search=3000 / briefing=6000 / 检索 10 条 ——
                 用户把预算调大，检索照样被常量剪，界面上还看不见。 -->
            <label class="chk mem-pref mem-budget" :class="{ off: !memoryEnabled || !memoryBriefing }">
              开工简报字数上限
              <input type="number" class="mem-budget-in" min="500" max="20000" step="500"
                v-model.number="memoryBriefingBudget" :disabled="!memoryEnabled || !memoryBriefing"
                @change="saveMemoryPrefs" />
              <span class="hint-inline">字（500–20000，默认 6000）</span>
            </label>
            <label class="chk mem-pref mem-budget" :class="{ off: !memoryEnabled }">
              agent 检索条数上限
              <input type="number" class="mem-budget-in" min="1" max="50" step="1"
                v-model.number="memorySearchLimit" :disabled="!memoryEnabled"
                @change="saveMemoryPrefs" />
              <span class="hint-inline">条（1–50，默认 10）</span>
            </label>
            <label class="chk mem-pref mem-budget" :class="{ off: !memoryEnabled }">
              agent 检索字数上限
              <input type="number" class="mem-budget-in" min="200" max="20000" step="100"
                v-model.number="memorySearchBudget" :disabled="!memoryEnabled"
                @change="saveMemoryPrefs" />
              <span class="hint-inline">字（200–20000，默认 3000）</span>
            </label>
            <label class="chk mem-pref mem-budget" :class="{ off: !memoryEnabled }">
              待复核天数（连续没真用到）
              <input type="number" class="mem-budget-in" min="30" max="3650" step="30"
                v-model.number="memoryReviewDays" :disabled="!memoryEnabled"
                @change="saveMemoryPrefs" />
              <span class="hint-inline">天（30–3650，默认 180；只提示待复核，不自动撤销；钉住的不动）</span>
            </label>
            <div class="hint">{{ MEMORY_BUDGET_HINT }}；调大只影响「能装几条」，不会让不相关的记忆变相关。</div>
            <!-- 2026-12-02（暮雨）：驳回记忆允许 AI 按需查，但默认关，防污染。
                 关着时 agent 传 includeRevoked 会收到“用户没允许”的说明，不会假装这些记忆不存在。 -->
            <label class="chk mem-pref"><input type="checkbox" v-model="memoryAgentRevoked" :disabled="!memoryEnabled" @change="saveMemoryPrefs" />
              允许 AI 按需查「已驳回」记忆（默认关，防污染）
            </label>
            <div class="hint">开启后 agent 传 <code>includeRevoked=true</code> 才能查到；关闭时它会收到“用户没允许”的说明，不会把这些记忆说成不存在。</div>
            <div class="hint">「开工常读」是在记忆页勾了「开工时常读」的那几条；这里不用逐条挑。</div>
            <div class="hint" v-if="memoryMsg">{{ memoryMsg }}</div>
          </div>
          <!-- 2026-12-25（问卷 S1 A）：筹划派单自动生成日志，默认开，可关 -->
          <div class="sect" id="set-shape-log" v-show="active">
            <h4>日志</h4>
            <label class="chk" title="筹划派单成功后由方寸自动新建一条关联日志；标题行显示“筹划”徽章（不改标题文字），同一筹划多次派单会自动接力（续自）。">
              <input type="checkbox" v-model="shapeDispatchLog" @change="saveShapeLogPrefs" />
              筹划派单自动生成日志（默认开；可关）
            </label>
            <div class="hint">
              开：每次在筹划页派单（开始对话 / 开工 / 继续派单）成功，方寸自动记一条日志并标“筹划”；
              同一筹划的多次派单按接力链串起来，上一轮的“下一步”会带进下一轮任务书。<b>关掉只是不再自动生成，已有日志不动</b>。
              日志点“完成”不会自动验收筹划 —— 验收仍只在筹划页点“验收这份筹划”。
            </div>
            <div class="hint" v-if="shapeLogMsg">{{ shapeLogMsg }}</div>
          </div>
</template>
