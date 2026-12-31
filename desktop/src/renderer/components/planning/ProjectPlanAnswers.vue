<template>
  <Card class="ppa" data-plan-answers>
    <div class="ppa-head">
      <div class="ppa-head-l">
        <div class="ppa-h">规划答卷</div>
        <span class="ppa-count" data-plan-answer-count>{{ records.length }} 条</span>
      </div>
      <Button size="tool" variant="ghost" data-plan-answers-refresh :disabled="loading" @click="refreshAll(true)">刷新</Button>
    </div>
    <p class="ppa-note">
      在上面写一句问题、点“开规划”：DSH 会先用选项问你需求澄清，再跑项目、截当前真画面、读相关代码，带证据回答
      “哪里怪，改成什么样算好，分几步改”。这里看答卷、签收、打回或转任务卡（转卡不自动派活）。
    </p>
    <p v-if="error" class="ppa-err" data-plan-answer-error role="alert">{{ error }}</p>
    <p v-if="!records.length && !loading" class="ppa-empty" data-plan-answers-empty>
      还没有规划答卷。在上面写一句问题，点“开规划”。
    </p>
    <ul v-if="records.length" class="ppa-list" data-plan-answer-list>
      <li
        v-for="r in records"
        :key="r.id"
        class="ppa-row"
        :class="{ on: r.id === selectedId }"
        :data-plan-answer-record="r.id"
        @click="select(r.id)"
      >
        <span class="ppa-pill" :class="'is-' + r.status" data-plan-answer-status>{{ label(r.status) }}</span>
        <span class="ppa-q">{{ r.question }}</span>
        <span class="ppa-date">{{ when(r.updatedAt) }}</span>
      </li>
    </ul>

    <section v-if="detail" class="ppa-detail" data-plan-answer-detail :data-plan-answer-detail-id="detail.id">
      <div class="ppa-detail-head">
        <span class="ppa-pill" :class="'is-' + detail.status">{{ label(detail.status) }}</span>
        <b class="ppa-q-big">{{ detail.question }}</b>
        <code class="ppa-id" :title="detail.id">{{ detail.id }}</code>
      </div>
      <p v-if="detail.status === 'asking'" class="ppa-hint" data-plan-answer-waiting>
        <template v-if="detail.error">这次没派出去：{{ detail.error }}</template>
        <template v-else>
          已发起：等 DSH 先问你需求澄清（选项式、一次一件），再跑项目、截真画面、读代码，先摆 2–4 个“什么算好”的样子让你选，再把答卷写回来。
          没写回前这里不显示假答案。
        </template>
      </p>

      <template v-if="hasAnswer">
        <section class="ppa-sec" data-plan-diagnosis-list>
          <h4 class="ppa-sub">哪里怪（诊断 + 证据）</h4>
          <ul class="ppa-items">
            <li v-for="(d, i) in detail.diagnosis" :key="'d' + i" class="ppa-diag" data-plan-diagnosis>
              <p class="ppa-diag-issue">{{ d.issue || '（没写这一条）' }}</p>
              <ul class="ppa-ev-list">
                <li v-for="(ev, j) in d.evidence" :key="'e' + j" class="ppa-ev" data-plan-evidence>
                  <span v-if="ev.label" class="ppa-ev-label">{{ ev.label }}</span>
                  <Button
                    v-if="ev.path"
                    size="sm"
                    variant="ghost"
                    class="ppa-ev-path"
                    data-plan-evidence-open
                    :title="'打开 ' + ev.path"
                    @click="emit('open-file', ev.path)"
                  >{{ ev.path }}<template v-if="ev.lines">:{{ ev.lines }}</template></Button>
                  <span v-if="ev.quote" class="ppa-ev-quote">“{{ ev.quote }}”</span>
                  <span v-if="ev.note" class="ppa-ev-note">{{ ev.note }}</span>
                  <img
                    v-if="ev.path && images[ev.path]"
                    class="ppa-ev-img"
                    :src="images[ev.path]"
                    :alt="ev.label || ev.path"
                    data-plan-evidence-img
                  />
                </li>
              </ul>
            </li>
          </ul>
        </section>

        <section v-if="detail.options.length" class="ppa-sec" data-plan-options>
          <h4 class="ppa-sub">改成什么样算好（{{ detail.options.length }} 个样子）</h4>
          <ul class="ppa-opts">
            <li
              v-for="o in detail.options"
              :key="o.key"
              class="ppa-opt"
              :class="{ chosen: o.key === detail.chosenOption }"
              :data-plan-option="o.key"
            >
              <div class="ppa-opt-head">
                <b>{{ o.key }}. {{ o.title }}</b>
                <span v-if="o.recommended" class="ppa-tag">推荐</span>
                <span v-if="o.key === detail.chosenOption" class="ppa-tag is-chosen" data-plan-option-chosen>已选</span>
              </div>
              <p v-if="o.summary" class="ppa-opt-text">{{ o.summary }}</p>
              <p v-if="o.cost || o.risk" class="ppa-opt-text ppa-opt-cost">
                <span v-if="o.cost">代价：{{ o.cost }}</span>
                <span v-if="o.risk">风险：{{ o.risk }}</span>
              </p>
              <p v-if="o.sketchText" class="ppa-sketch">{{ o.sketchText }}</p>
              <Button
                v-if="o.image"
                size="sm"
                variant="ghost"
                class="ppa-ev-path"
                data-plan-option-image
                :title="o.image"
                @click="emit('open-file', o.image)"
              >打开参考图</Button>
              <img v-if="o.image && images[o.image]" class="ppa-ev-img" :src="images[o.image]" :alt="o.title" />
            </li>
          </ul>
        </section>

        <section v-if="detail.standards.length" class="ppa-sec" data-plan-answer-standards>
          <h4 class="ppa-sub">选定后落成的标准</h4>
          <ul class="ppa-items">
            <li v-for="(s, i) in detail.standards" :key="'s' + i" class="ppa-std-line" data-plan-standard>
              <span>{{ s.text }}</span>
              <span v-if="s.fromOption" class="ppa-tag">出自 {{ s.fromOption }}</span>
            </li>
          </ul>
        </section>

        <section v-if="detail.steps.length" class="ppa-sec" data-plan-answer-steps>
          <h4 class="ppa-sub">分几步改</h4>
          <ol class="ppa-steps">
            <li v-for="(s, i) in detail.steps" :key="'st' + i" class="ppa-step" data-plan-step>
              <b>{{ s.title }}</b>
              <p v-if="s.detail" class="ppa-opt-text">{{ s.detail }}</p>
              <p v-if="s.criteria" class="ppa-step-criteria">判据：{{ s.criteria }}</p>
            </li>
          </ol>
        </section>

        <p v-if="detail.notes" class="ppa-hint" data-plan-answer-notes>补充：{{ detail.notes }}</p>

        <div v-if="detail.recipeProposal && !detail.recipeAdopted" class="ppa-proposal" data-plan-recipe-proposal>
          <b>它摸出的运行 / 截图配方（需要你确认）</b>
          <pre class="ppa-pre">{{ recipeText(detail.recipeProposal) }}</pre>
          <Button size="tool" variant="primary" data-plan-recipe-adopt :disabled="busy" @click="adoptRecipe">采纳配方</Button>
        </div>
      </template>

      <p v-if="detail.status === 'rejected'" class="ppa-hint ppa-rejected" data-plan-answer-rejected>
        已打回<template v-if="detail.rejectReason">：{{ detail.rejectReason }}</template>
      </p>
      <p v-if="detail.status === 'signed'" class="ppa-hint ppa-signed" data-plan-answer-signed>
        已签收{{ detail.signedAt ? ' · ' + when(detail.signedAt) : '' }}；标准已进项目标准清单。
      </p>

      <div v-if="hasAnswer || detail.status === 'asking'" class="ppa-actions">
        <template v-if="detail.status === 'answered'">
          <Button variant="primary" size="tool" data-plan-sign :disabled="busy" @click="signAnswer">签收这份答卷</Button>
          <Button variant="outline" size="tool" data-plan-reject :disabled="busy" @click="rejecting = true">打回</Button>
        </template>
        <template v-if="detail.status === 'signed'">
          <Button variant="primary" size="tool" data-plan-convert :disabled="busy" @click="convert">转任务卡</Button>
          <span v-if="detail.convertedTaskIds.length" class="ppa-hint" data-plan-converted>
            已生成 {{ detail.convertedTaskIds.length }} 张卡：
            <Button
              v-for="tid in detail.convertedTaskIds"
              :key="tid"
              size="sm"
              variant="ghost"
              data-plan-converted-task
              @click="emit('open-task', tid)"
            >{{ tid }}</Button>
          </span>
        </template>
        <template v-if="detail.status === 'asking' && detail.error">
          <Button variant="outline" size="tool" cost data-plan-answer-retry :disabled="busy" @click="reask(detail.id)">重发派单</Button>
        </template>
          <Button cost
            v-if="detail.status === 'rejected' || detail.status === 'signed'"
          variant="outline"
          size="tool"
          data-plan-reask
          :disabled="busy"
          @click="reask('')"
        >再问一次</Button>
      </div>

      <div v-if="rejecting" class="ppa-reject-box" data-plan-reject-box>
        <Input v-model="rejectReason" data-plan-reject-reason placeholder="打回理由（可留空）：哪里不对 / 要重答什么" @keydown.enter="rejectAnswer" />
        <Button size="tool" variant="outline" :disabled="busy" data-plan-reject-confirm @click="rejectAnswer">确认打回</Button>
        <Button size="tool" variant="ghost" :disabled="busy" data-plan-reject-cancel @click="cancelReject">取消</Button>
      </div>
    </section>

    <div class="ppa-blocks">
      <section class="ppa-block" data-plan-recipe>
        <div class="ppa-block-h">
          <h4 class="ppa-sub">运行 / 预览配方</h4>
          <span class="ppa-count">{{ recipeExists ? '已存' : '还没有' }}</span>
        </div>
        <p class="ppa-note">
          规划会先读这份配方跑项目、截真画面；没有配方时它会自己摸一次并把建议带回答卷，你点“采纳配方”才会写进这里。
        </p>
        <div class="ppa-form">
          <label class="ppa-field"><span>启动命令</span><Input v-model="recipe.runCommand" data-plan-recipe-run placeholder="例如：npm run dev" /></label>
          <label class="ppa-field"><span>打开地址</span><Input v-model="recipe.previewUrl" data-plan-recipe-url placeholder="例如：http://localhost:5173/" /></label>
          <label class="ppa-field"><span>截图命令 / 脚本</span><Input v-model="recipe.screenshotCommand" data-plan-recipe-shot placeholder="例如：python build/xxx/shot_now.py" /></label>
          <label class="ppa-field"><span>截图脚本路径</span><Input v-model="recipe.screenshotScript" data-plan-recipe-script placeholder="脚本在项目仓库里的相对路径" /></label>
          <label class="ppa-field"><span>视口</span><Input v-model="recipe.viewport" data-plan-recipe-viewport placeholder="例如：1440x900" /></label>
          <label class="ppa-field ppa-field-wide"><span>备注</span><Input v-model="recipe.notes" data-plan-recipe-notes placeholder="要等多久、要登录、注意事项…" /></label>
        </div>
        <Button size="tool" variant="outline" data-plan-recipe-save :disabled="busy" @click="saveRecipe">保存配方</Button>
      </section>

      <section class="ppa-block" data-plan-standards>
        <div class="ppa-block-h">
          <h4 class="ppa-sub">项目标准清单</h4>
          <span class="ppa-count">{{ standards.length }} 条</span>
        </div>
        <p class="ppa-note">答卷签收后，选定的标准进这里；以后开规划先读它，答卷会标明对照了哪几条。可改、可作废。</p>
        <p v-if="!standards.length" class="ppa-empty" data-plan-standards-empty>还没有项目标准。</p>
        <ul v-else class="ppa-std-list">
          <li v-for="s in standards" :key="s.id" class="ppa-std-row" :class="{ off: !s.active }" :data-plan-standard-row="s.id">
            <template v-if="editingSid === s.id">
              <Input v-model="editingText" data-plan-standard-edit-input @keydown.enter="saveStandardEdit(s.id)" />
              <Button size="sm" variant="outline" data-plan-standard-edit-save @click="saveStandardEdit(s.id)">保存</Button>
              <Button size="sm" variant="ghost" @click="cancelStandardEdit">取消</Button>
            </template>
            <template v-else>
              <span class="ppa-std-text">{{ s.text }}</span>
              <span v-if="!s.active" class="ppa-tag" data-plan-standard-off>已作废</span>
              <Button size="sm" variant="ghost" data-plan-standard-edit :disabled="busy" @click="beginStandardEdit(s)">改</Button>
              <Button size="sm" variant="ghost" data-plan-standard-toggle :disabled="busy" @click="toggleStandard(s)">{{ s.active ? '作废' : '恢复' }}</Button>
            </template>
          </li>
        </ul>
        <div class="ppa-std-add">
          <Input v-model="newStandard" data-plan-standard-input placeholder="补一条项目标准…" @keydown.enter="addStandard" />
          <Button size="tool" variant="outline" data-plan-standard-add :disabled="busy" @click="addStandard">加一条</Button>
        </div>
      </section>
    </div>
  </Card>
</template>

<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import Button from '../ui/Button.vue'
import Card from '../ui/Card.vue'
import Input from '../ui/Input.vue'
import { formatDateTime } from '../../../shared/time'
import {
  PLAN_RECIPE_BLANK,
  normalizePlanAnswerRecord,
  planAnswerStatusLabel,
  type PlanAnswerRecord,
  type PlanRecipe,
  type ProjectStandard,
} from '../../../shared/planAnswer'

const props = defineProps<{ project: string; projectName?: string }>()
const emit = defineEmits<{
  (e: 'notify', msg: string, kind?: 'success' | 'error' | 'info'): void
  (e: 'open-task', id: string): void
  (e: 'open-file', path: string): void
  (e: 'reask', p: { question: string; recordId?: string }): void
}>()

const tg = () => (window as any).tegula
const records = ref<PlanAnswerRecord[]>([])
const selectedId = ref('')
const detail = ref<PlanAnswerRecord | null>(null)
const loading = ref(false)
const busy = ref(false)
const error = ref('')
const images = ref<Record<string, string>>({})
const rejecting = ref(false)
const rejectReason = ref('')

const recipe = ref<PlanRecipe>({ ...PLAN_RECIPE_BLANK })
const recipeExists = ref(false)
const standards = ref<ProjectStandard[]>([])
const newStandard = ref('')
const editingSid = ref('')
const editingText = ref('')

const hasAnswer = computed(() => {
  const d = detail.value
  if (!d) return false
  return !!(d.diagnosis.length || d.options.length || d.standards.length || d.steps.length || d.notes)
})

function label(s: unknown): string { return planAnswerStatusLabel(s) }
function when(v: unknown): string { return formatDateTime(v) }

function normalizeRows(rows: any): PlanAnswerRecord[] {
  return (Array.isArray(rows) ? rows : [])
    .map((x: any) => normalizePlanAnswerRecord(x, String(x?.id || '')))
    .filter((x: PlanAnswerRecord) => !!x.id)
}

function isImagePath(p: string): boolean {
  return /\.(png|jpe?g|webp|gif|bmp)$/i.test(String(p || ''))
}

async function loadImages(): Promise<void> {
  const d = detail.value
  if (!d) return
  const paths = new Set<string>()
  for (const diag of d.diagnosis) {
    for (const ev of diag.evidence) if (ev.path && isImagePath(ev.path)) paths.add(ev.path)
  }
  for (const o of d.options) if (o.image && isImagePath(o.image)) paths.add(o.image)
  for (const p of paths) {
    if (images.value[p]) continue
    try {
      const r: any = await tg()?.planAnswerImageDataUrl?.(props.project, p)
      if (r?.ok && r.dataUrl) images.value = { ...images.value, [p]: String(r.dataUrl) }
    } catch { /* 图读不到时仍显示路径，点路径能打开 */ }
  }
}

function applyDetail(next: PlanAnswerRecord | null): void {
  const prevId = detail.value?.id || ''
  detail.value = next
  if (!next) { rejecting.value = false; rejectReason.value = ''; return }
  if (prevId !== next.id) { rejecting.value = false; rejectReason.value = '' }
  void loadImages()
}

async function loadList(): Promise<void> {
  if (!props.project) {
    records.value = []
    selectedId.value = ''
    applyDetail(null)
    return
  }
  try {
    const r: any = await tg()?.planAnswerList?.(props.project)
    if (!r || r.ok === false) {
      error.value = String(r?.error || '读不到规划答卷列表')
      return
    }
    error.value = ''
    const rows = normalizeRows(r.records)
    records.value = rows
    if (!selectedId.value || !rows.some((x) => x.id === selectedId.value)) {
      selectedId.value = rows[0]?.id || ''
    }
    const cur = rows.find((x) => x.id === selectedId.value) || null
    applyDetail(cur)
  } catch (e: any) {
    error.value = '读规划答卷失败：' + String((e?.message) || e)
  }
}

async function loadRecipeAndStandards(): Promise<void> {
  if (!props.project) { recipe.value = { ...PLAN_RECIPE_BLANK }; recipeExists.value = false; standards.value = []; return }
  try {
    const rr: any = await tg()?.planAnswerRecipeRead?.(props.project)
    if (rr && rr.ok !== false) {
      recipeExists.value = rr.exists === true
      recipe.value = { ...PLAN_RECIPE_BLANK, ...(rr.recipe || {}) }
    }
  } catch { /* 读不到配方不挡住答卷 */ }
  try {
    const sr: any = await tg()?.planAnswerStandardsRead?.(props.project)
    if (sr && sr.ok !== false) standards.value = Array.isArray(sr.standards) ? sr.standards : []
  } catch { /* 同上 */ }
}

async function refreshAll(manual = false): Promise<void> {
  if (loading.value && !manual) return
  loading.value = true
  try {
    await loadList()
    await loadRecipeAndStandards()
  } finally {
    loading.value = false
  }
}

function select(id: string): void {
  selectedId.value = id
  const cur = records.value.find((x) => x.id === id) || null
  applyDetail(cur)
  rejecting.value = false
  rejectReason.value = ''
}

async function afterChange(): Promise<void> {
  await loadList()
  await loadRecipeAndStandards()
}

async function signAnswer(): Promise<void> {
  const d = detail.value
  if (!d || busy.value) return
  busy.value = true
  try {
    const r: any = await tg()?.planAnswerSign?.(d.id)
    if (!r || r.ok === false) {
      emit('notify', '签收失败：' + String(r?.error || '未知原因'), 'error')
      return
    }
    const added = Number(r.addedStandards || 0)
    emit('notify', added > 0 ? `已签收；新增 ${added} 条项目标准` : '已签收；标准清单没有新增（可能已存在）', 'success')
    await afterChange()
  } catch (e: any) {
    emit('notify', '签收失败：' + String(e?.message || e), 'error')
  } finally {
    busy.value = false
  }
}

async function rejectAnswer(): Promise<void> {
  const d = detail.value
  if (!d || busy.value) return
  busy.value = true
  try {
    const r: any = await tg()?.planAnswerReject?.(d.id, rejectReason.value)
    if (!r || r.ok === false) {
      emit('notify', '打回失败：' + String(r?.error || '未知原因'), 'error')
      return
    }
    emit('notify', '已打回这份答卷', 'success')
    rejecting.value = false
    rejectReason.value = ''
    await afterChange()
  } catch (e: any) {
    emit('notify', '打回失败：' + String(e?.message || e), 'error')
  } finally {
    busy.value = false
  }
}

function cancelReject(): void {
  rejecting.value = false
  rejectReason.value = ''
}

async function convert(): Promise<void> {
  const d = detail.value
  if (!d || busy.value) return
  busy.value = true
  try {
    const r: any = await tg()?.planAnswerConvert?.(d.id)
    if (!r || r.ok === false) {
      emit('notify', '转任务卡失败：' + String(r?.error || '未知原因'), 'error')
      return
    }
    const n = Number(r.created ?? (Array.isArray(r.taskIds) ? r.taskIds.length : 0))
    emit('notify', `已生成 ${n} 张待办卡（没有自动派活）`, 'success')
    await afterChange()
  } catch (e: any) {
    emit('notify', '转任务卡失败：' + String(e?.message || e), 'error')
  } finally {
    busy.value = false
  }
}

function reask(recordId: string): void {
  const d = detail.value
  if (!d) return
  emit('reask', { question: d.question, ...(recordId ? { recordId } : {}) })
}

async function adoptRecipe(): Promise<void> {
  const d = detail.value
  if (!d || busy.value) return
  busy.value = true
  try {
    const r: any = await tg()?.planAnswerRecipeAdopt?.(d.id)
    if (!r || r.ok === false) {
      emit('notify', '采纳配方失败：' + String(r?.error || '未知原因'), 'error')
      return
    }
    emit('notify', '已把这份配方写进项目配方', 'success')
    await afterChange()
  } catch (e: any) {
    emit('notify', '采纳配方失败：' + String(e?.message || e), 'error')
  } finally {
    busy.value = false
  }
}

async function saveRecipe(): Promise<void> {
  if (!props.project || busy.value) return
  busy.value = true
  try {
    const payload = {
      runCommand: String(recipe.value.runCommand || ''),
      previewUrl: String(recipe.value.previewUrl || ''),
      screenshotCommand: String(recipe.value.screenshotCommand || ''),
      screenshotScript: String(recipe.value.screenshotScript || ''),
      viewport: String(recipe.value.viewport || ''),
      notes: String(recipe.value.notes || ''),
    }
    const r: any = await tg()?.planAnswerRecipeSave?.(props.project, payload)
    if (!r || r.ok === false) {
      emit('notify', '保存配方失败：' + String(r?.error || '未知原因'), 'error')
      return
    }
    emit('notify', '配方已保存', 'success')
    await loadRecipeAndStandards()
  } catch (e: any) {
    emit('notify', '保存配方失败：' + String(e?.message || e), 'error')
  } finally {
    busy.value = false
  }
}

async function addStandard(): Promise<void> {
  const text = newStandard.value.trim()
  if (!props.project || !text || busy.value) return
  busy.value = true
  try {
    const r: any = await tg()?.planAnswerStandardsAdd?.(props.project, text)
    if (!r || r.ok === false) {
      emit('notify', '加标准失败：' + String(r?.error || '未知原因'), 'error')
      return
    }
    newStandard.value = ''
    emit('notify', r.duplicate ? '这条标准已经在清单里' : '已加进项目标准清单', r.duplicate ? 'info' : 'success')
    await loadRecipeAndStandards()
  } catch (e: any) {
    emit('notify', '加标准失败：' + String(e?.message || e), 'error')
  } finally {
    busy.value = false
  }
}

function beginStandardEdit(s: ProjectStandard): void {
  editingSid.value = s.id
  editingText.value = s.text
}

function cancelStandardEdit(): void {
  editingSid.value = ''
  editingText.value = ''
}

async function saveStandardEdit(sid: string): Promise<void> {
  const text = editingText.value.trim()
  if (!props.project || !text || busy.value) return
  busy.value = true
  try {
    const r: any = await tg()?.planAnswerStandardsUpdate?.(props.project, sid, text)
    if (!r || r.ok === false) {
      emit('notify', '改标准失败：' + String(r?.error || '未知原因'), 'error')
      return
    }
    cancelStandardEdit()
    emit('notify', '标准已改好', 'success')
    await loadRecipeAndStandards()
  } catch (e: any) {
    emit('notify', '改标准失败：' + String(e?.message || e), 'error')
  } finally {
    busy.value = false
  }
}

async function toggleStandard(s: ProjectStandard): Promise<void> {
  if (!props.project || busy.value) return
  busy.value = true
  try {
    const r: any = await tg()?.planAnswerStandardsSetActive?.(props.project, s.id, !s.active)
    if (!r || r.ok === false) {
      emit('notify', '改标准状态失败：' + String(r?.error || '未知原因'), 'error')
      return
    }
    emit('notify', s.active ? '已作废这条标准' : '已恢复这条标准', 'success')
    await loadRecipeAndStandards()
  } catch (e: any) {
    emit('notify', '改标准状态失败：' + String(e?.message || e), 'error')
  } finally {
    busy.value = false
  }
}

function recipeText(r: PlanRecipe): string {
  const lines: string[] = []
  if (r.runCommand) lines.push('启动命令：' + r.runCommand)
  if (r.previewUrl) lines.push('打开地址：' + r.previewUrl)
  if (r.screenshotCommand) lines.push('截图命令：' + r.screenshotCommand)
  if (r.screenshotScript) lines.push('截图脚本：' + r.screenshotScript)
  if (r.viewport) lines.push('视口：' + r.viewport)
  if (r.notes) lines.push('备注：' + r.notes)
  return lines.join('\n') || '（配方建议是空的）'
}

let timer: ReturnType<typeof setInterval> | null = null
onMounted(() => {
  void refreshAll(true)
  timer = setInterval(() => {
    if (typeof document !== 'undefined' && document.hidden) return
    if (busy.value || rejecting.value || editingSid.value) return
    if (!selectedId.value) { void loadList(); return }
    void loadList()
  }, 3000)
})
onUnmounted(() => { if (timer) { clearInterval(timer); timer = null } })

watch(
  () => props.project,
  () => {
    images.value = {}
    selectedId.value = ''
    applyDetail(null)
    cancelStandardEdit()
    cancelReject()
    void refreshAll(true)
  },
)
</script>

<style scoped>
.ppa { display: flex; flex-direction: column; gap: 10px; padding: 12px 16px; margin: 0 0 12px; }
.ppa-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
.ppa-head-l { display: flex; align-items: center; gap: 8px; }
.ppa-h { font-size: 14px; font-weight: 600; color: var(--ui-foreground); }
.ppa-count { font-size: 12px; color: var(--ui-muted-foreground); }
.ppa-note { margin: 0; font-size: 14px; line-height: 1.6; color: var(--ui-muted-foreground); }
.ppa-err { margin: 0; font-size: 14px; line-height: 1.6; color: var(--ui-destructive); }
.ppa-empty { margin: 0; padding: 12px 0; font-size: 14px; color: var(--ui-muted-foreground); }
.ppa-list { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 4px; }
.ppa-row { display: flex; align-items: center; gap: 8px; padding: 6px 8px; border-radius: 8px; cursor: pointer; border: 1px solid transparent; }
.ppa-row:hover { background: var(--ui-accent); }
.ppa-row.on { border-color: var(--ui-primary); background: var(--ui-accent); }
.ppa-pill { flex: none; padding: 1px 6px; border-radius: 6px; font-size: 12px; line-height: 1.6; background: var(--ui-muted); color: var(--ui-muted-foreground); }
.ppa-pill.is-asking { background: var(--ui-accent); }
.ppa-pill.is-answered { background: var(--ui-primary); color: var(--on-solid); }
.ppa-pill.is-signed { background: var(--success); color: var(--on-solid); }
.ppa-pill.is-rejected { background: var(--ui-destructive); color: var(--on-solid); }
.ppa-q { flex: 1 1 auto; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 14px; color: var(--ui-foreground); }
.ppa-date { flex: none; font-size: 12px; color: var(--ui-muted-foreground); }
.ppa-detail { display: flex; flex-direction: column; gap: 8px; padding: 10px 12px; border: 1px solid var(--ui-border); border-radius: 8px; }
.ppa-detail-head { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.ppa-q-big { font-size: 14px; color: var(--ui-foreground); overflow-wrap: anywhere; }
.ppa-id { font-size: 12px; color: var(--ui-muted-foreground); }
.ppa-hint { margin: 0; font-size: 14px; line-height: 1.6; color: var(--ui-muted-foreground); }
.ppa-sec { display: flex; flex-direction: column; gap: 6px; }
.ppa-sub { margin: 0; font-size: 14px; font-weight: 600; color: var(--ui-foreground); }
.ppa-items { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 6px; }
.ppa-diag { display: flex; flex-direction: column; gap: 4px; padding: 6px 8px; border-radius: 6px; background: var(--ui-accent); }
.ppa-diag-issue { margin: 0; font-size: 14px; line-height: 1.6; color: var(--ui-foreground); }
.ppa-ev-list { list-style: none; margin: 0; padding: 0 0 0 10px; display: flex; flex-direction: column; gap: 2px; }
.ppa-ev { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; font-size: 12px; line-height: 1.6; color: var(--ui-muted-foreground); }
.ppa-ev-label { font-weight: 600; color: var(--ui-foreground); }
.ppa-ev-path { font-size: 12px; padding: 0 4px; min-height: 24px; color: var(--ui-primary); overflow-wrap: anywhere; }
.ppa-ev-quote { color: var(--ui-foreground); overflow-wrap: anywhere; }
.ppa-ev-note { overflow-wrap: anywhere; }
.ppa-ev-img { display: block; max-width: 100%; max-height: 260px; border-radius: 6px; border: 1px solid var(--ui-border); }
.ppa-opts { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 6px; }
.ppa-opt { display: flex; flex-direction: column; gap: 4px; padding: 8px 10px; border: 1px solid var(--ui-border); border-radius: 8px; }
.ppa-opt.chosen { border-color: var(--ui-primary); background: var(--ui-accent); }
.ppa-opt-head { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; font-size: 14px; color: var(--ui-foreground); }
.ppa-opt-text { margin: 0; font-size: 14px; line-height: 1.6; color: var(--ui-muted-foreground); overflow-wrap: anywhere; }
.ppa-opt-cost { display: flex; gap: 12px; flex-wrap: wrap; }
.ppa-sketch { margin: 0; padding: 6px 8px; border-radius: 6px; background: var(--ui-muted); font-family: ui-monospace, Consolas, monospace; font-size: 12px; white-space: pre-wrap; color: var(--ui-foreground); }
.ppa-tag { flex: none; padding: 1px 6px; border-radius: 6px; font-size: 12px; line-height: 1.6; background: var(--ui-accent); color: var(--ui-muted-foreground); }
.ppa-tag.is-chosen { background: var(--ui-primary); color: var(--on-solid); }
.ppa-std-line { display: flex; gap: 8px; align-items: baseline; flex-wrap: wrap; font-size: 14px; line-height: 1.6; color: var(--ui-foreground); }
.ppa-steps { margin: 0; padding: 0 0 0 18px; display: flex; flex-direction: column; gap: 6px; }
.ppa-step { font-size: 14px; line-height: 1.6; color: var(--ui-foreground); }
.ppa-step-criteria { margin: 2px 0 0; font-size: 12px; line-height: 1.6; color: var(--ui-muted-foreground); overflow-wrap: anywhere; }
.ppa-proposal { display: flex; flex-direction: column; gap: 6px; padding: 8px 10px; border: 1px dashed var(--ui-primary); border-radius: 8px; font-size: 14px; color: var(--ui-foreground); }
.ppa-pre { margin: 0; padding: 6px 8px; border-radius: 6px; background: var(--ui-muted); font-size: 12px; line-height: 1.6; white-space: pre-wrap; overflow-wrap: anywhere; }
.ppa-actions { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
.ppa-reject-box { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }
.ppa-reject-box :deep(input) { flex: 1 1 260px; }
.ppa-rejected { color: var(--ui-destructive); }
.ppa-signed { color: var(--ok-text); }
.ppa-blocks { display: flex; flex-direction: column; gap: 10px; padding-top: 8px; border-top: 1px solid var(--ui-border); }
.ppa-block { display: flex; flex-direction: column; gap: 6px; }
.ppa-block-h { display: flex; align-items: center; gap: 8px; }
.ppa-form { display: flex; flex-wrap: wrap; gap: 8px; }
.ppa-field { display: flex; flex-direction: column; gap: 3px; flex: 1 1 220px; min-width: 0; font-size: 12px; color: var(--ui-muted-foreground); }
.ppa-field-wide { flex: 1 1 100%; }
.ppa-std-list { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 4px; }
.ppa-std-row { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; padding: 4px 0; font-size: 14px; color: var(--ui-foreground); }
.ppa-std-row.off .ppa-std-text { text-decoration: line-through; color: var(--ui-muted-foreground); }
.ppa-std-text { flex: 1 1 220px; min-width: 0; line-height: 1.6; overflow-wrap: anywhere; }
.ppa-std-add { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.ppa-std-add :deep(input) { flex: 1 1 260px; }
@media (max-width: 720px) {
  .ppa-head { flex-wrap: wrap; }
  .ppa-detail-head { align-items: flex-start; }
}
</style>
