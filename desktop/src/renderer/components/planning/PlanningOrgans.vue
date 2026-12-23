<!--
  规划页活器官（2026-12-20 · 卡 212dd88b）

  旧 PlanningView 退场带走的 6 个还在用的入口，逐个接回新规划页：
    验收（任务卡 / 当前施工卡，好 / 不好 + 证据）、判定器（只留候选 / 怎么验 + 7 天收敛）、
    资源日历、决定执行按钮、项目模板库、IBIS 议题列表。
  任务表 / 动态 / 问卷内联 / 资料资产由别页承接，这里不重复造。
  不恢复旧 9 页签、旧控制台、旧计划验收、“该砍 / 净减”。
-->
<template>
  <section class="po-view" data-planning-organs>
    <div v-if="loading" class="po-empty">正在读规划器官…</div>
    <div v-else-if="error" class="po-empty po-err">{{ error }}</div>
    <template v-else-if="data">
      <!-- 项目硬规范（Spec；2026-12-23）：用户专属可改；AI 只能提议 -->
      <Card class="po-card po-wide" data-planning-organ-spec>
        <div class="po-card-h">项目硬规范（Spec）
          <span class="po-muted" v-if="data.spec.exists">v{{ data.spec.version }} · {{ data.spec.relPath }}</span>
          <span class="po-muted" v-else>还没有生效规范 · 用户专属，AI 只能提变更提议</span>
        </div>
        <template v-if="!specEditing">
          <template v-if="data.spec.exists">
            <div v-if="data.spec.entries.length" class="po-list" data-planning-spec-entries>
              <div v-for="e in data.spec.entries" :key="e.id" class="po-spec-ent">
                <span class="po-chip">{{ e.id }}</span><span>{{ e.text }}</span>
              </div>
            </div>
            <div v-if="data.spec.outOfScope.length" class="po-note">明确不做：
              <div v-for="e in data.spec.outOfScope" :key="e.id" class="po-spec-ent">
                <span class="po-chip">{{ e.id }}</span><span>{{ e.text }}</span>
              </div>
            </div>
            <div class="po-actions">
              <Button size="tool" variant="outline" data-planning-spec-edit @click="openSpecEditor">编辑规范</Button>
              <Button size="tool" variant="ghost" @click="emit('open-file', data.spec.path)">打开文件</Button>
            </div>
          </template>
          <template v-else>
            <div class="po-note">还没有项目硬规范 —— 先由你写清目标边界 / 必须用的技术 / 明确不做；没有 Spec 的派单会收到“不要自行加功能”的警告。</div>
            <div class="po-actions">
              <Button size="tool" variant="primary" data-planning-spec-new @click="openSpecEditor">新建规范</Button>
            </div>
          </template>
          <div v-if="pendingProposals.length" class="po-spec-props" data-planning-spec-proposals>
            <div class="po-card-h !mb-1">AI 提的规范变更（等你拍板）</div>
            <div v-for="p in pendingProposals" :key="p.id" class="po-spec-prop">
              <div class="po-row">
                <b class="po-row-title">{{ p.title }}</b>
                <span class="po-muted">{{ p.id }}</span>
              </div>
              <div v-if="p.reason" class="po-note !mt-0">理由：{{ p.reason }}</div>
              <div v-for="e in p.entries" :key="e.id" class="po-spec-ent">
                <span class="po-chip">{{ e.id }}</span><span>{{ e.text }}</span>
              </div>
              <div v-for="e in p.outOfScope" :key="e.id" class="po-spec-ent">
                <span class="po-chip">{{ e.id }}</span><span>{{ e.text }}</span>
              </div>
              <div class="po-actions">
                <Button size="tool" variant="primary" :disabled="proposalBusy === p.id" :data-planning-spec-accept="p.id"
                  @click="decideProposal(p, true)">采纳</Button>
                <Button size="tool" variant="ghost" :disabled="proposalBusy === p.id" :data-planning-spec-reject="p.id"
                  @click="decideProposal(p, false)">驳回</Button>
              </div>
            </div>
          </div>
          <div v-else class="po-note">AI 想改规范只能走 `spec_propose` 提提议，这里会列出来给你采纳 / 驳回；AI 不能直接改。</div>
        </template>
        <template v-else>
          <div class="po-note">只有你能改这份规范；保存会版本 +1 并自动备份旧版。条目写成 `- S-01: ...` / `- OUT-01: ...`。</div>
          <textarea v-model="specDraft" class="po-spec-area" rows="14" data-planning-spec-text
            aria-label="项目硬规范正文"></textarea>
          <div class="po-actions">
            <Button size="tool" variant="primary" :disabled="specBusy" data-planning-spec-save @click="saveSpec">
              {{ specBusy ? '保存中…' : '保存规范' }}
            </Button>
            <Button size="tool" variant="ghost" :disabled="specBusy" @click="specEditing = false">取消</Button>
          </div>
        </template>
        <div v-if="specMsg" class="po-note" data-planning-spec-msg>{{ specMsg }}</div>
      </Card>

      <!-- 立项契约 + 项目方针（2026-12-23：不再孤例，规划页直接可读、可打开；Spec 已并回立项契约） -->
      <div class="po-grid" data-planning-organ-context-docs>
        <Card class="po-card" data-planning-organ-contract>
          <div class="po-card-h">立项契约 <span class="po-muted">{{ data.contract.exists ? '项目宪法 · 技术规范在其里' : '还没有立项契约' }}</span></div>
          <template v-if="data.contract.exists">
            <div v-if="data.contract.endState" class="po-note">终态：{{ data.contract.endState }}</div>
            <div v-if="data.contract.notWant" class="po-note">不要什么：{{ data.contract.notWant }}</div>
            <div v-if="data.contract.choice" class="po-note">选型定死：{{ data.contract.choice }}</div>
            <div class="po-actions">
              <Button size="tool" variant="outline" @click="emit('open-file', data.contract.path)">打开立项契约</Button>
            </div>
          </template>
          <div v-else class="po-note">这个项目还没有立项契约（repo 里没有立项契约.md）—— 技术规范会先落在旧规范文件，等有契约后再迁入。</div>
        </Card>
        <Card class="po-card" data-planning-organ-policy>
          <div class="po-card-h">项目方针 <span class="po-muted">{{ data.policy.exists ? data.policy.relPath : '还没有方针卡' }}</span></div>
          <template v-if="data.policy.exists">
            <div v-if="data.policy.mission" class="po-note">使命：{{ data.policy.mission }}</div>
            <div v-if="data.policy.goal" class="po-note">目标：{{ data.policy.goal }}</div>
            <div v-if="data.policy.boundary" class="po-note">边界：{{ data.policy.boundary }}</div>
            <div class="po-actions">
              <Button size="tool" variant="outline" @click="emit('open-file', data.policy.path)">打开项目方针</Button>
            </div>
          </template>
          <div v-else class="po-note">这个项目还没有方针卡 —— 规划对话里说的使命/目标/边界要落到方针卡才算长期约束。</div>
        </Card>
      </div>

      <!-- 挂到本项目的筹划记录（2026-12-23：挂完不再消失，项目规划页直接能看到） -->
      <Card v-if="shapeRows.length" class="po-card po-wide" data-planning-shape-records>
        <div class="po-card-h">来自筹划 <span class="po-muted">{{ shapeRows.length }} 条 · 已挂到 {{ projectName || project }}</span></div>
        <div class="po-list">
          <div v-for="s in shapeRows" :key="s.id" class="po-row" :data-planning-shape-record="s.id">
            <span class="po-chip">{{ shapeStatusLabel(s.status) }}</span>
            <b class="po-row-title">{{ s.title }}</b>
            <span class="po-muted">{{ formatDate(s.updatedAt) }}</span>
            <Button size="tool" variant="ghost" @click="openShapeDoc(s)">打开说明</Button>
          </div>
        </div>
        <div class="po-note">筹划签收并挂到本项目后留在列表里；开工可以回“筹划”页签派 DSH，或点“复制开工提示词”丢给任意 AI。</div>
      </Card>

      <!-- 判定器：只留候选 / 怎么验 + 7 天收敛（不加“该砍 / 净减”） -->
      <Card class="po-card" data-planning-organ-judge>
        <div class="po-card-h">判定器 <span class="po-muted">不调模型 · 候选 / 怎么验</span></div>
        <div class="po-meta">
          <span>候选 {{ data.judge.candidateTotal }} 张</span>
          <span>{{ data.convergence.windowDays }} 天 · 新增 {{ data.convergence.added }} · 关闭 {{ data.convergence.closed }} · 回潮 {{ data.convergence.recurrence }}</span>
        </div>
        <div v-if="data.judge.candidates.length" class="po-list" data-planning-judge-candidates>
          <div v-for="c in data.judge.candidates" :key="c.id" class="po-cand" role="button" tabindex="0"
            :title="'打开原卡：' + c.title" @click="emit('open-task', c.id)" @keydown.enter="emit('open-task', c.id)">
            <div class="po-cand-head">
              <span class="po-chip">{{ c.priority || '—' }}</span>
              <b class="po-row-title">{{ c.title }}</b>
              <span class="po-muted">{{ c.ageDays === null ? '—' : c.ageDays + ' 天' }}</span>
            </div>
            <div v-if="c.criteria.length" class="po-criteria">
              <div v-for="(line, i) in c.criteria" :key="i" class="po-crit">{{ line }}</div>
            </div>
            <div v-else class="po-note">没写判据 —— 先补 cmd / num / str / file 才算“怎么验”。</div>
          </div>
        </div>
        <div v-else class="po-note">还没有带判据的候选卡 —— 先给卡补 cmd / num / str / file 判据。</div>
        <div class="po-note">只列候选与怎么验；不在这里判去留，也不拿未结数当进度。</div>
      </Card>

      <!-- 验收：重挂到待验收卡 / 当前施工卡（不接旧计划切片） -->
      <Card class="po-card po-wide" data-planning-organ-acceptance>
        <div class="po-card-h">验收 <span class="po-muted">{{ data.acceptance.relPath }} · 产物 + 证据 + 好 / 不好</span></div>
        <div v-if="!acceptCards.length" class="po-note" data-planning-acceptance-empty>
          还没有待验收的卡 —— 做完的卡推进到待验收后会出现在这里；当前施工卡也会列在这里。
        </div>
        <div v-else class="po-list">
          <div v-for="c in acceptCards" :key="c.id" class="po-acc" :data-po-accept-card="c.id">
            <div class="po-acc-head">
              <b class="po-row-title">{{ c.title }}</b>
              <span class="po-chip">{{ c.status || '未标注' }}</span>
              <span v-if="c.acceptance" class="po-chip po-chip-verdict">{{ c.acceptance.verdict }}</span>
              <span class="po-muted">{{ formatDate(c.updated) }}</span>
            </div>
            <div v-if="c.result" class="po-result" data-po-accept-result>{{ c.result }}</div>
            <div v-if="c.acceptance && c.acceptance.evidence" class="po-note">已记证据：{{ c.acceptance.evidence }}</div>
            <div class="po-acc-act">
              <input v-model="evidence[c.id]" class="po-input" :data-po-accept-evidence="c.id"
                :aria-label="'验收证据 ' + c.id" placeholder="证据：命令输出 / 截图路径 / 文件" />
              <Button size="tool" variant="outline" :disabled="busyId === c.id" @click="setCardVerdict(c.id, '好')">好</Button>
              <Button size="tool" variant="outline" :disabled="busyId === c.id" @click="setCardVerdict(c.id, '不好')">不好</Button>
              <Button size="tool" variant="ghost" @click="emit('open-task', c.id)">打开卡</Button>
            </div>
          </div>
        </div>
        <div class="po-note">点“好 / 不好”把结论与证据记到 task-data/验收/；不替你改卡状态。</div>
      </Card>

      <div class="po-grid">
        <!-- 资源日历 -->
        <Card class="po-card" data-planning-organ-calendar>
          <div class="po-card-h">资源日历 <span class="po-muted">{{ data.resourceCalendar.relPath }}</span></div>
          <template v-if="data.resourceCalendar.exists">
            <div v-if="data.resourceCalendar.members.length" class="po-list">
              <div v-for="m in data.resourceCalendar.members" :key="m.name" class="po-row">
                <b class="po-row-title">{{ m.name }}</b>
                <span class="po-muted">{{ m.role || '角色未填' }}</span>
                <span>{{ m.availability || '可用时间未填' }}</span>
                <span v-if="m.note" class="po-muted">{{ m.note }}</span>
              </div>
            </div>
            <div v-else class="po-note">资源日历还没有成员 —— 打开文件填成员与可用时间。</div>
            <div v-for="(x, i) in data.resourceCalendar.bookings" :key="i" class="po-note">
              {{ x.when }} · {{ x.member }} · {{ x.what }}<template v-if="x.load"> · {{ x.load }}</template>
            </div>
            <div v-for="(x, i) in data.resourceCalendar.issues" :key="'i' + i" class="po-note po-err">{{ x }}</div>
            <div class="po-actions">
              <Button size="tool" variant="outline" @click="emit('open-file', data.resourceCalendar.path)">打开资源日历</Button>
            </div>
          </template>
          <template v-else>
            <div class="po-note">还没有资源日历 —— 规划不能凭空假设谁有空；先新建一份（成员与可用时间由你填）。</div>
            <div class="po-actions">
              <Button size="tool" variant="primary" :disabled="calBusy" data-planning-calendar-create @click="createCalendar">
                {{ calBusy ? '新建中…' : '新建资源日历' }}
              </Button>
            </div>
          </template>
        </Card>

        <!-- 决定执行 -->
        <Card class="po-card" data-planning-organ-decisions>
          <div class="po-card-h">决定 <span class="po-muted">{{ data.decisions.total }} 条 · 绿 {{ data.decisions.green }}</span></div>
          <div v-if="data.decisions.items.length" class="po-list">
            <div v-for="d in data.decisions.items.slice(0, 12)" :key="d.id" class="po-row">
              <span class="po-chip" :class="'is-' + d.state">{{ decisionStateText(d.state) }}</span>
              <span class="po-dec-id">{{ d.id }}</span>
              <b class="po-row-title" :title="d.title">{{ d.title }}</b>
              <Button v-if="d.state === 'green'" size="tool" variant="ghost" data-planning-decision-go
                @click="executeDecision(d)">执行</Button>
            </div>
          </div>
          <div v-else class="po-note">还没有决定 —— 规划对话聊成的取舍会落成待审批决定。</div>
          <div class="po-note">只有已跑绿的决定能点执行；走 DSH 派单总闸 / 冷却 / 费用确认。</div>
        </Card>

        <!-- 项目模板库 -->
        <Card class="po-card" data-planning-organ-templates>
          <div class="po-card-h">项目模板 <span class="po-muted">{{ templates.length }} 套</span></div>
          <div class="po-list">
            <div v-for="t in templates" :key="t.id" class="po-tpl" :data-template="t.id">
              <div class="po-tpl-main">
                <b class="po-row-title">{{ t.name }}</b>
                <span class="po-muted">{{ t.summary }}</span>
                <span class="po-muted">工作规则：{{ t.workRules.join('') }}</span>
                <span class="po-muted">技能：{{ t.skills.join(' / ') }} · 连接器 / 专家归 DSH</span>
              </div>
              <Button size="tool" variant="ghost" :disabled="templateBusy === t.id || data.projectConfig.exists"
                @click="applyTemplate(t)">{{ templateBusy === t.id ? '写入中…' : (data.projectConfig.exists && data.projectConfig.templateId === t.id ? '已套用' : '套用') }}</Button>
            </div>
          </div>
          <div v-if="data.projectConfig.exists" class="po-note" data-planning-template-applied>
            已套用：{{ data.projectConfig.templateName || data.projectConfig.templateId }} · {{ data.projectConfig.relPath }}
            <Button size="tool" variant="ghost" @click="emit('open-file', data.projectConfig.path)">打开配置</Button>
          </div>
          <div v-if="templateMsg" class="po-note" data-planning-template-msg>{{ templateMsg }}</div>
          <div class="po-note">套用写 task-data/项目配置/{{ project }}.md（工作规则 + 技能）；连接器 / 专家归 DSH；不改项目仓库，已套用不覆盖。</div>
        </Card>

        <!-- IBIS 议题 -->
        <Card class="po-card" data-planning-organ-ibis>
          <div class="po-card-h">议题（IBIS） <span class="po-muted">{{ ibisIssues.length }} 个</span></div>
          <div v-if="ibisProblems.length" class="po-note po-err">读不全：{{ ibisProblems.join('；') }}</div>
          <div v-if="!ibisIssues.length" class="po-note">
            还没有议题 —— 写到 task-data/议题/{{ project }}.md；这里只读展示，不做图。
          </div>
          <div v-else class="po-list">
            <div v-for="i in ibisIssues" :key="i.id" class="po-issue" :style="{ paddingLeft: (i.depth * 14) + 'px' }">
              <div class="po-issue-h">
                <b class="po-row-title">{{ i.id }} · {{ i.title }}</b>
                <span class="po-muted">{{ i.status }}<template v-if="i.positions.length"> · {{ i.positions.length }} 个方案</template></span>
              </div>
              <div v-for="p in i.positions" :key="p.id" class="po-pos">
                <div class="po-pos-h"><b>{{ p.id }} · {{ p.title }}</b><span class="po-muted">{{ p.status }}</span></div>
                <div v-for="(a, ai) in p.arguments" :key="ai" class="po-arg" :class="a.stance === 'pro' ? 'is-pro' : 'is-con'">
                  <span class="po-arg-tag">{{ a.stance === 'pro' ? '支持' : '反对' }}</span>{{ a.text }}
                </div>
              </div>
            </div>
          </div>
          <div class="po-note">issue → position → argument 三层；issue 可嵌套。只读，不做图。</div>
        </Card>
      </div>

      <Card class="po-card po-wide" data-planning-organ-covered>
        <div class="po-card-h">其他入口由别页承接</div>
        <div class="po-note">任务表 → 看板；动态 → 日志页；问卷内联答题 → 问卷页；项目资料资产 → 项目页。规划页不重复造这四块。</div>
      </Card>
    </template>
  </section>
</template>

<script setup lang="ts">
import { computed, onMounted, reactive, ref, watch } from 'vue'
import Button from '../ui/Button.vue'
import Card from '../ui/Card.vue'
import { formatDate } from '../../../shared/time'
import { flattenIbis, type IbisDoc } from '../../../shared/ibis'
import { PROJECT_TEMPLATES, type ProjectTemplate } from '../../../shared/projectTemplates'
import { shapeStatusLabel, type ShapeSummary } from '../../../shared/shapePlanning'

interface OrganData {
  ok: boolean
  error?: string
  project: string
  judge: {
    candidateTotal: number
    candidates: { id: string; title: string; priority: string; criteria: string[]; ageDays: number | null }[]
  }
  convergence: { windowDays: number; added: number; closed: number; recurrence: number }
  resourceCalendar: {
    exists: boolean
    path: string
    relPath: string
    members: { name: string; role: string; availability: string; note: string }[]
    bookings: { when: string; member: string; what: string; load: string }[]
    issues: string[]
  }
  acceptance: {
    exists: boolean
    path: string
    relPath: string
    cardEntries: Record<string, { verdict: string; evidence: string; at: string }>
  }
  projectConfig: {
    exists: boolean
    path: string
    relPath: string
    templateId: string
    templateName: string
    workRules: string[]
    skills: string[]
  }
  awaitingCards: {
    id: string
    title: string
    status: string
    priority: string
    updated: string
    result: string
    acceptance: { verdict: string; evidence: string; at: string } | null
  }[]
  decisions: {
    total: number
    green: number
    items: { id: string; title: string; state: string; date: string; source: string }[]
  }
  contract: {
    exists: boolean
    path: string
    repo: string
    endState: string
    acceptLine: string
    notWant: string
    choice: string
  }
  policy: {
    exists: boolean
    path: string
    relPath: string
    mission: string
    goal: string
    scenario: string
    boundary: string
  }
  spec: {
    exists: boolean
    ok: boolean
    version: number
    updated: string
    path: string
    relPath: string
    source?: string
    entries: { id: string; text: string }[]
    outOfScope: { id: string; text: string }[]
    proposals: {
      id: string
      title: string
      reason: string
      entries: { id: string; text: string }[]
      outOfScope: { id: string; text: string }[]
      status: string
      at: string
    }[]
  }
}

const props = defineProps<{ project: string; projectName?: string }>()
const emit = defineEmits<{
  (e: 'open-task', id: string): void
  (e: 'open-file', path: string): void
  (e: 'execute-decision', p: { id: string; name?: string; decisionId: string; decisionTitle: string }): void
  (e: 'notify', msg: string, kind?: 'success' | 'error' | 'info'): void
}>()

const data = ref<OrganData | null>(null)
const ibis = ref<IbisDoc | null>(null)
const loading = ref(false)
const error = ref('')
const busyId = ref('')
const calBusy = ref(false)
const templateBusy = ref('')
const templateMsg = ref('')
const specEditing = ref(false)
const specDraft = ref('')
const specBusy = ref(false)
const specMsg = ref('')
const proposalBusy = ref('')
const shapeRows = ref<ShapeSummary[]>([])
const evidence = reactive<Record<string, string>>({})

const pendingProposals = computed(() => (data.value?.spec?.proposals || []).filter((p) => p.status === 'pending'))

function specSkeleton(_pid: string): string {
  const d = new Date().toISOString().slice(0, 10)
  return [
    '## 技术规范（Spec）', '',
    '> 版本: v1', `> 更新: ${d}`,
    '> 只有用户能修改本节；AI 只能提议（spec_propose），由用户在规划页采纳或驳回。', '',
    '### 硬规范',
    '- S-01: （写清这个项目必须遵守的硬边界：目标边界 / 必须用的技术 / 不可违背的约束）',
    '- S-02: （继续写第二条；每条一个编号，任务卡与验收按编号引用）', '',
    '### 明确不做',
    '- OUT-01: （写清范围外与禁止事项：AI 不得自行添加的功能 / 依赖 / 架构）', '',
  ].join('\n')
}

async function openSpecEditor(): Promise<void> {
  const pid = String(props.project || '').trim()
  if (!pid) return
  specMsg.value = ''
  try {
    const r: any = await (window as any).tegula?.specRead?.(pid)
    specDraft.value = r?.exists ? String(r.text || '') : specSkeleton(pid)
  } catch (e: any) {
    specDraft.value = specSkeleton(pid)
  }
  specEditing.value = true
}

async function saveSpec(): Promise<void> {
  const pid = String(props.project || '').trim()
  if (!pid || specBusy.value) return
  specBusy.value = true
  specMsg.value = ''
  try {
    const r: any = await (window as any).tegula?.specSave?.(pid, specDraft.value)
    if (!r || r.ok === false) {
      specMsg.value = String(r?.error || '规范没保存进去')
      emit('notify', specMsg.value, 'error')
    } else {
      specMsg.value = `已保存规范 v${r.spec?.version || ''}`
      emit('notify', specMsg.value, 'success')
      specEditing.value = false
      await load()
    }
  } catch (e: any) {
    specMsg.value = '保存规范失败：' + String(e?.message || e)
    emit('notify', specMsg.value, 'error')
  } finally {
    specBusy.value = false
  }
}

async function decideProposal(p: { id: string; title: string }, accept: boolean): Promise<void> {
  const pid = String(props.project || '').trim()
  if (!pid || proposalBusy.value) return
  proposalBusy.value = p.id
  specMsg.value = ''
  try {
    const api: any = (window as any).tegula
    const r: any = accept
      ? await api?.specAcceptProposal?.(pid, p.id)
      : await api?.specRejectProposal?.(pid, p.id)
    if (!r || r.ok === false) {
      specMsg.value = String(r?.error || '提议处理失败')
      emit('notify', specMsg.value, 'error')
    } else {
      specMsg.value = accept ? `已采纳规范提议：${p.title}` : `已驳回规范提议：${p.title}`
      emit('notify', specMsg.value, 'success')
      await load()
    }
  } catch (e: any) {
    specMsg.value = '提议处理失败：' + String(e?.message || e)
    emit('notify', specMsg.value, 'error')
  } finally {
    proposalBusy.value = ''
  }
}

const templates = PROJECT_TEMPLATES
const ibisIssues = computed(() => flattenIbis(ibis.value?.issues || []))
const ibisProblems = computed(() => ibis.value?.problems || [])

/** 验收列表：待验收卡 + 当前施工卡（去重） */
const acceptCards = computed(() => {
  const d = data.value
  if (!d) return []
  return d.awaitingCards || []
})

function decisionStateText(s: string): string {
  if (s === 'green') return '已验绿'
  if (s === 'red') return '未通过'
  if (s === 'manual') return '人工判定'
  return '还没有判定'
}

async function load(): Promise<void> {
  const pid = String(props.project || '').trim()
  if (!pid) { data.value = null; ibis.value = null; return }
  loading.value = true
  error.value = ''
  try {
    const api: any = (window as any).tegula
    const r: any = await api?.planningOrgans?.(pid)
    if (!r || r.ok === false) {
      data.value = null
      error.value = String(r?.error || '读不到规划器官')
    } else {
      data.value = r
      for (const c of r.awaitingCards || []) {
        if (evidence[c.id] === undefined) evidence[c.id] = String(c.acceptance?.evidence || '')
      }
    }
    try {
      const ib: any = await api?.ibisList?.(pid)
      ibis.value = ib || null
    } catch {
      ibis.value = null
    }
    try {
      const sl: any = await api?.shapeList?.()
      shapeRows.value = (Array.isArray(sl?.records) ? sl.records : [])
        .filter((x: any) => String(x?.project || '') === pid)
    } catch {
      shapeRows.value = []
    }
  } catch (e: any) {
    data.value = null
    error.value = '读不到规划器官：' + String(e?.message || e)
  } finally {
    loading.value = false
  }
}

async function openShapeDoc(s: ShapeSummary): Promise<void> {
  try {
    const r: any = await (window as any).tegula?.shapeExport?.(s.id)
    if (!r || r.ok === false) { emit('notify', String(r?.error || '打不开筹划说明'), 'error'); return }
    emit('open-file', String(r.path || ''))
  } catch (e: any) {
    emit('notify', '打不开筹划说明：' + String(e?.message || e), 'error')
  }
}

async function createCalendar(): Promise<void> {
  const pid = String(props.project || '').trim()
  if (!pid || calBusy.value) return
  calBusy.value = true
  try {
    const r: any = await (window as any).tegula?.resourceCalendarCreate?.(pid)
    if (!r || r.ok === false) emit('notify', String(r?.error || '新建资源日历失败'), 'error')
    else emit('notify', `已新建资源日历：${r.relPath || 'task-data/资源日历/' + pid + '.md'}`, 'success')
    await load()
  } catch (e: any) {
    emit('notify', '新建资源日历失败：' + String(e?.message || e), 'error')
  } finally {
    calBusy.value = false
  }
}

async function setCardVerdict(cardId: string, verdict: '好' | '不好'): Promise<void> {
  const pid = String(props.project || '').trim()
  if (!pid || busyId.value) return
  busyId.value = cardId
  try {
    const r: any = await (window as any).tegula?.acceptanceSetCardVerdict?.(pid, cardId, verdict, evidence[cardId] || '')
    if (!r || r.ok === false) emit('notify', String(r?.error || '验收记录没写进去'), 'error')
    else emit('notify', `${verdict} 已记：${cardId}`, 'success')
    await load()
  } catch (e: any) {
    emit('notify', '验收记录失败：' + String(e?.message || e), 'error')
  } finally {
    busyId.value = ''
  }
}

async function applyTemplate(t: ProjectTemplate): Promise<void> {
  const pid = String(props.project || '').trim()
  if (!pid || templateBusy.value) return
  templateBusy.value = t.id
  templateMsg.value = ''
  try {
    const r: any = await (window as any).tegula?.templateApply?.(pid, t.id)
    if (!r || r.ok === false) {
      templateMsg.value = String(r?.error || '套用失败')
      emit('notify', templateMsg.value, 'error')
    } else {
      templateMsg.value = `已套用“${t.name}” → ${r.relPath || ''}`
      emit('notify', templateMsg.value, 'success')
    }
    await load()
  } catch (e: any) {
    templateMsg.value = '套用失败：' + String(e?.message || e)
    emit('notify', templateMsg.value, 'error')
  } finally {
    templateBusy.value = ''
  }
}

function executeDecision(d: { id: string; title: string }): void {
  const pid = String(props.project || '').trim()
  if (!pid) return
  emit('execute-decision', {
    id: pid,
    name: props.projectName || pid,
    decisionId: String(d.id || ''),
    decisionTitle: String(d.title || ''),
  })
}

onMounted(() => { void load() })
watch(() => props.project, () => { templateMsg.value = ''; specEditing.value = false; specMsg.value = ''; void load() })
</script>

<style scoped>
.po-view { display: flex; flex-direction: column; gap: 12px; margin: 0 0 12px; }
.po-empty { padding: 16px 4px; font-size: 14px; color: var(--ui-muted-foreground); }
.po-err { color: var(--ui-destructive, var(--ui-muted-foreground)); }
.po-card { padding: 16px; }
.po-wide { width: 100%; }
.po-card-h { margin-bottom: 8px; font-size: 14px; font-weight: 600; color: var(--ui-foreground); }
.po-muted { font-size: 12px; font-weight: 400; color: var(--ui-muted-foreground); }
.po-meta { display: flex; flex-wrap: wrap; gap: 8px; margin: 0 0 8px; font-size: 12px; color: var(--ui-muted-foreground); }
.po-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px; align-items: start; }
.po-list { display: flex; flex-direction: column; gap: 8px; }
.po-row { display: flex; flex-wrap: wrap; align-items: baseline; gap: 8px; font-size: 14px; line-height: 1.6; }
.po-row-title { font-size: 14px; font-weight: 600; color: var(--ui-foreground); overflow-wrap: anywhere; }
.po-chip { display: inline-flex; align-items: center; padding: 2px 8px; border-radius: 6px; background: var(--ui-accent); color: var(--ui-muted-foreground); font-size: 12px; line-height: 1.6; }
.po-chip-verdict { background: var(--ui-primary); color: var(--ui-primary-foreground, var(--ui-foreground)); }
.po-dec-id { font-size: 12px; color: var(--ui-muted-foreground); }
.po-cand { display: flex; flex-direction: column; gap: 4px; padding: 8px; border-radius: 6px; border: 1px solid var(--ui-border); cursor: pointer; }
.po-cand:hover, .po-cand:focus-visible { outline: none; box-shadow: inset 0 0 0 2px var(--ui-primary); }
.po-cand-head { display: flex; flex-wrap: wrap; align-items: baseline; gap: 8px; }
.po-criteria { display: flex; flex-direction: column; gap: 4px; }
.po-crit { font-size: 12px; line-height: 1.6; color: var(--ui-muted-foreground); overflow-wrap: anywhere; }
.po-note { margin-top: 8px; font-size: 14px; line-height: 1.6; color: var(--ui-muted-foreground); }
.po-acc { display: flex; flex-direction: column; gap: 8px; padding: 8px 12px; border: 1px solid var(--ui-border); border-radius: 6px; }
.po-acc-head { display: flex; flex-wrap: wrap; align-items: baseline; gap: 8px; }
.po-result { font-size: 12px; line-height: 1.6; color: var(--ui-muted-foreground); white-space: pre-wrap; overflow-wrap: anywhere; max-height: 160px; overflow: auto; }
.po-acc-act { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
.po-input { flex: 1 1 160px; min-width: 0; min-height: 32px; padding: 4px 8px; border: 1px solid var(--ui-border); border-radius: 6px; background: var(--ui-background, transparent); color: var(--ui-foreground); font-size: 14px; }
.po-input:focus-visible { outline: 2px solid var(--ui-primary); outline-offset: 2px; }
.po-actions { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; margin-top: 8px; }
.po-tpl { display: flex; align-items: flex-start; justify-content: space-between; gap: 8px; padding: 8px 0; border-bottom: 1px solid var(--ui-border); }
.po-tpl:last-child { border-bottom: 0; }
.po-tpl-main { display: flex; flex-direction: column; gap: 4px; min-width: 0; }
.po-issue { border-left: 2px solid var(--ui-border); padding: 2px 0 2px 8px; }
.po-issue-h, .po-pos-h { display: flex; flex-wrap: wrap; align-items: baseline; gap: 8px; }
.po-pos { margin: 4px 0 0 8px; }
.po-arg { font-size: 12px; line-height: 1.6; color: var(--ui-muted-foreground); }
.po-arg-tag { display: inline-block; margin-right: 4px; font-weight: 600; }
.po-arg.is-pro .po-arg-tag { color: var(--ui-success, var(--ui-primary)); }
.po-arg.is-con .po-arg-tag { color: var(--ui-destructive, var(--ui-muted-foreground)); }
.po-spec-ent { display: flex; align-items: baseline; gap: 8px; font-size: 14px; line-height: 1.6; overflow-wrap: anywhere; }
.po-spec-props { margin-top: 10px; padding-top: 8px; border-top: 1px solid var(--ui-border); }
.po-spec-prop { display: flex; flex-direction: column; gap: 4px; padding: 8px 0; border-bottom: 1px solid var(--ui-border); }
.po-spec-prop:last-child { border-bottom: 0; }
.po-spec-area { width: 100%; min-height: 220px; margin-top: 8px; padding: 8px 10px; border: 1px solid var(--ui-border); border-radius: 6px; background: var(--ui-background, transparent); color: var(--ui-foreground); font: 13px/1.6 ui-monospace, SFMono-Regular, Consolas, monospace; resize: vertical; }
.po-spec-area:focus-visible { outline: 2px solid var(--ui-primary); outline-offset: 2px; }
@media (max-width: 720px) {
  .po-grid { grid-template-columns: 1fr; }
  .po-tpl { flex-wrap: wrap; }
}
</style>
