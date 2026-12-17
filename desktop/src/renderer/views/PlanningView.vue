<!--
  项目页 · 规划（2026-12-11）

  这一页只回答：这个项目的规划走到哪了、下一步点哪。
  数据是 2026-12-10 定的新流程：现状包 → 出题 → 用户答 → 决定 / 已排除 → 跑判据。
  **不产阶段卡、不新建任务卡**（卷 1210-规划重做-50题 A1/H2/H3）。
  出题/落决定是 agent 的活；这里只发派单 + 只读展示。
-->
<template>
  <div class="pv-planning" data-planning-view>
    <div class="plp-head">
      <div class="plp-title" v-if="!headless">
        <h3>规划</h3>
        <p class="plp-sub">需求 → 出题 → 复核模型题 → 问卷 → 决定 → 规划产物 → 验收 → 施工卡</p>
      </div>
      <div class="plp-actions">
        <Button size="tool" variant="primary" :disabled="!project || dispatching" @click="askDsh">
          {{ dispatching ? '打开中…' : '让 DSH 做规划…' }}
        </Button>
        <Button size="tool" variant="outline" :disabled="!overview?.pack?.exists" @click="openPack">看现状包</Button>
        <Button size="tool" variant="outline" @click="openQuestions">去问卷页</Button>
        <Button size="tool" variant="outline" @click="copyAgentBrief">复制给 agent</Button>
        <Button v-if="!headless" size="tool" variant="ghost" :disabled="loading" @click="load">刷新</Button>
      </div>
    </div>

    <p v-if="!project" class="plp-empty">先选一个项目。</p>
    <p v-else-if="loading" class="plp-empty">正在读规划状态…</p>
    <p v-else-if="error" class="plp-empty plp-err">{{ error }}</p>

    <template v-else-if="overview">
      <!-- 2026-12-11 第三条反馈：规划页不能只是问卷换位置。
           这里照现有项目管理产品（WorkBuddy / Linear / Jira）的骨架抄：
           项目档案 + 页签（概览/计划/任务/问卷/决定/资料）+ 表格。 -->
      <div class="plp-project" data-planning-project-facts>
        <div class="plp-project-main">
          <b class="plp-project-name">{{ projectName || overview.project }}</b>
          <span v-if="infoNote" class="plp-project-note">{{ infoNote }}</span>
        </div>
        <div class="plp-project-meta">
          <span v-if="infoRepo" class="plp-chip" :title="infoRepo">仓库 {{ infoRepo }}</span>
          <span class="plp-chip">任务 {{ cardTotal }} · 进行中 {{ cardActive }}</span>
          <span v-if="infoStatus" class="plp-chip plp-chip-wide" :title="infoStatus">状态：{{ infoStatus }}</span>
          <span v-if="infoRoadmap" class="plp-chip plp-chip-wide" :title="infoRoadmap">路线图：{{ infoRoadmap }}</span>
        </div>
      </div>

      <div class="plp-quick" data-planning-quick>
        <Button size="tool" variant="outline" @click="tab = 'tasks'">看任务表</Button>
        <Button size="tool" variant="outline" :disabled="!infoRepo" @click="openRepo">打开仓库</Button>
        <Button size="tool" variant="outline" :disabled="!project" @click="projectSearch">项目内搜索</Button>
        <span class="plp-muted">要新建卡去项目页/看板；规划页不产卡（A1/H2/H3）。</span>
      </div>

      <div class="plp-tabs" data-planning-tabs role="tablist" aria-label="规划分区">
        <button v-for="t in planTabs" :key="t.id" type="button" role="tab" class="plp-tab"
          :class="{ on: tab === t.id }" :aria-selected="tab === t.id" @click="tab = t.id">
          {{ t.label }}<span v-if="t.count" class="plp-tab-n">{{ t.count }}</span>
        </button>
      </div>

      <div class="plp-next" data-planning-next>
        <div class="plp-next-label">下一步</div>
        <div class="plp-next-body">
          <b>{{ nextStep.title }}</b>
          <span>{{ nextStep.why }}</span>
        </div>
        <Button size="tool" variant="primary" :disabled="nextStep.busy" @click="nextStep.run()">
          {{ nextStep.action }}
        </Button>
      </div>

      <!-- ── 概览 ─────────────────────────────────────────── -->
      <div v-show="tab === 'overview'" class="plp-panel" data-planning-overview>
        <div class="plp-grid plp-grid-3">
          <Card class="plp-card">
            <div class="plp-card-h">任务</div>
            <div class="plp-stat"><b>{{ cardTotal }}</b><span>张</span></div>
            <div class="plp-note">进行中 {{ cardActive }} · 待办 {{ cardTodo }} · 待验收 {{ cardReview }}</div>
            <Button size="tool" variant="ghost" class="plp-card-go" @click="tab = 'tasks'">看任务表 →</Button>
          </Card>
          <Card class="plp-card">
            <div class="plp-card-h">问卷</div>
            <div class="plp-stat"><b>{{ overview.questionnaires.pending }}</b><span>卷待答</span></div>
            <div class="plp-note">{{ overview.questionnaires.answered }} 卷已答 / 已批准</div>
            <Button size="tool" variant="ghost" class="plp-card-go" @click="tab = 'questions'">去答题 →</Button>
          </Card>
          <Card class="plp-card">
            <div class="plp-card-h">决定</div>
            <div class="plp-stat"><b>{{ overview.decisions.total }}</b><span>条</span></div>
            <div class="plp-note">机检 {{ overview.decisions.machine }} · 绿 {{ overview.decisions.green }} · 未决 {{ undecided }}</div>
            <Button size="tool" variant="ghost" class="plp-card-go" @click="tab = 'decisions'">看决定 →</Button>
          </Card>
        </div>

        <!-- 判定器（2026-12-17 · 卡 25c2efd4 / 5657e326）：确定性、不调模型；该砍 / 候选 / 怎么验 + 7 天收敛账 -->
        <Card class="plp-card plp-judge" data-planning-judge>
          <div class="plp-card-h">判定器 <span class="plp-muted">不调模型 · 该砍 / 候选 / 怎么验 + {{ overview.convergence?.windowDays || 7 }} 天收敛账</span></div>
          <template v-if="overview.judge && overview.convergence">
            <div class="plp-judge-row">
              <div><div class="plp-judge-n">{{ overview.judge.total }}</div><div class="plp-judge-l">未结</div></div>
              <div><div class="plp-judge-n">{{ overview.judge.cutCount }}</div><div class="plp-judge-l">该砍</div></div>
              <div><div class="plp-judge-n">{{ overview.judge.candidateTotal }}</div><div class="plp-judge-l">候选</div></div>
              <div><div class="plp-judge-n">{{ overview.convergence.added }}</div><div class="plp-judge-l">{{ overview.convergence.windowDays }} 天新增</div></div>
              <div><div class="plp-judge-n">{{ overview.convergence.closed }}</div><div class="plp-judge-l">{{ overview.convergence.windowDays }} 天关闭</div></div>
              <div><div class="plp-judge-n" :class="overview.convergence.net < 0 ? 'is-bad' : 'is-good'" data-planning-judge-net>{{ overview.convergence.net > 0 ? '+' : '' }}{{ overview.convergence.net }}</div><div class="plp-judge-l">净减</div></div>
              <div><div class="plp-judge-n">{{ overview.convergence.recurrence }}</div><div class="plp-judge-l">回潮</div></div>
            </div>
            <div class="plp-note" data-planning-judge-reasons>
              该砍理由：没判据 {{ overview.judge.cutByReason.noCriteria }} · {{ overview.judge.staleDays }} 天没人碰 {{ overview.judge.cutByReason.stale }} · 标题重复 {{ overview.judge.cutByReason.duplicate }} · 没更新时间 {{ overview.judge.cutByReason.noTime }}
            </div>
            <div v-if="overview.judge.candidates.length" class="plp-list plp-judge-cands" data-planning-judge-candidates>
              <div v-for="c in overview.judge.candidates.slice(0, 3)" :key="c.id" class="plp-judge-cand">
                <span class="plp-chip">{{ c.priority || '—' }}</span>
                <span class="plp-dec-title" :title="c.title">{{ c.title }}</span>
                <span class="plp-muted">{{ c.ageDays === null ? '—' : c.ageDays + ' 天' }}</span>
                <span v-if="c.criteria.length" class="plp-judge-crit" :title="c.criteria[0]">{{ c.criteria[0] }}</span>
              </div>
            </div>
            <div v-else class="plp-note">没有带判据的候选卡 —— 先给卡补 cmd/num/str/file 判据。</div>
          </template>
          <div v-else class="plp-note">主进程没带判定器数据（宿主版本旧）—— 看不到该砍与候选。</div>
        </Card>

        <Card class="plp-card plp-overview-plan">
          <div class="plp-card-h">规划产物</div>
          <div v-if="overview.plan.exists" class="plp-line">
            <b>{{ overview.plan.generatedAt || '已生成' }}</b>
            <span class="plp-muted"> · {{ overview.plan.sections.length }} 节 · {{ planStateLabel }}</span>
          </div>
          <div v-else class="plp-line plp-muted">还没有规划产物；去“计划”页签生成。</div>
          <div v-if="overview.plan.exists && overview.plan.excerpt" class="plp-plan-excerpt">{{ overview.plan.excerpt }}</div>
          <Button size="tool" variant="ghost" class="plp-card-go" @click="tab = 'plan'">看完整计划 →</Button>
        </Card>

        <Card class="plp-card">
          <div class="plp-card-h">最近任务</div>
          <div v-if="cardItems.length" class="plp-list">
            <div v-for="t in cardItems.slice(0, 6)" :key="t.id" class="plp-dec plp-task-row" @click="emit('open-task', t.id)">
              <span class="plp-state" :class="statusClass(t.status)">{{ t.status || '未标注' }}</span>
              <span class="plp-dec-title" :title="t.title">{{ t.title }}</span>
              <span class="plp-muted">{{ t.priority || '—' }}</span>
            </div>
          </div>
          <div v-else class="plp-note">这个项目还没有未归档任务卡。</div>
        </Card>
      </div>

      <!-- ── 动态 ─────────────────────────────────────────── -->
      <div v-show="tab === 'activity'" class="plp-panel" data-planning-activity>
        <Card class="plp-card">
          <div class="plp-card-h">动态 <span class="plp-muted">{{ activityTotal }} 条 · 只读<template v-if="activityTotal > activityItems.length"> · 这里显示最近 {{ activityItems.length }} 条</template></span></div>
          <div v-if="activityItems.length" class="plp-act-list">
            <div v-for="e in activityItems" :key="e.kind + ':' + e.id" class="plp-act" role="button" tabindex="0"
              @click="openActivity(e)" @keydown.enter="openActivity(e)">
              <span class="plp-act-kind" :class="'is-' + e.kind">{{ activityKindLabel(e.kind) }}</span>
              <span class="plp-act-title" :title="e.title">{{ e.title }}</span>
              <span class="plp-act-meta">{{ shortDate(e.at) }} · {{ activityStatus(e) }}</span>
            </div>
          </div>
          <div v-else class="plp-note">还没有带日期的动态（不是没发生，是卡/日志/决定/问卷都没记日期）。</div>
          <div class="plp-note">日志看执行现场，卡看交付物，决定看为什么；这里只读，点开原物。</div>
        </Card>
      </div>

      <!-- ── 计划 ─────────────────────────────────────────── -->
      <!-- ── 需求（2026-12-15 · 用户拍板：需求入口在规划页“需求”页签）────────── -->
      <div v-show="tab === 'requirements'" class="plp-panel" data-planning-requirements-panel>
        <!-- 需求入口（2026-12-15 · 卡 72c9db7d）：计划与问卷的根；没有它，判据是悬空的。 -->
        <Card class="plp-card" data-planning-requirements>
          <div class="plp-card-h">需求 <span class="plp-muted">{{ overview.requirements.relPath }}</span></div>
          <div v-if="overview.requirements.exists" class="plp-line">
            <b>{{ overview.requirements.ready ? '需求就绪' : '需求待补' }}</b>
            <span class="plp-muted"> · 未决问题 {{ overview.requirements.questions }} 条<template v-if="overview.requirements.duplicates"> · 重复 {{ overview.requirements.duplicates }} 组</template></span>
            <Button size="tool" variant="ghost" @click="openFile(overview.requirements.path)">打开需求</Button>
          </div>
          <div v-else class="plp-line plp-muted">还没有需求文件：{{ overview.requirements.relPath }} —— 先写成功标准 / 最小成品；没有需求的计划不许批准。</div>
          <div v-if="overview.requirements.success" class="plp-note">成功标准：{{ overview.requirements.success.split('\n')[0] }}</div>
          <div v-for="(x, i) in overview.requirements.issues" :key="i" class="plp-note plp-err">{{ x }}</div>
          <div v-if="overview.requirements.exists && overview.requirements.missingSections.length" class="plp-note plp-err">缺节：{{ overview.requirements.missingSections.join(' / ') }}</div>
          <!-- 开工访谈（2026-12-15 · 卡 72c9db7d 第四刀）：需求不再只有只读展示。 -->
          <div class="plp-req-form" data-planning-req-form>
            <div class="plp-req-qs-h">开工访谈（七节 + 预算）</div>
            <label class="plp-field">成功标准 / 要解决什么
              <textarea v-model="reqForm['成功标准']" rows="2" class="plp-ta" data-req-field="成功标准"
                placeholder="什么样算好？用户不用再问、再说一遍"></textarea>
            </label>
            <label class="plp-field">最小成品
              <textarea v-model="reqForm['最小成品']" rows="2" class="plp-ta" data-req-field="最小成品"
                placeholder="用户最后拿到什么（能打开 / 能做什么）"></textarea>
            </label>
            <label class="plp-field">机检
              <textarea v-model="reqForm['机检']" rows="2" class="plp-ta" data-req-field="机检"
                placeholder="命令 / 可观察结果；一行一条"></textarea>
            </label>
            <label class="plp-field">人检
              <textarea v-model="reqForm['人检']" rows="2" class="plp-ta" data-req-field="人检"
                placeholder="截图 / 录屏 / 人工勾什么"></textarea>
            </label>
            <label class="plp-field">不做
              <textarea v-model="reqForm['不做']" rows="2" class="plp-ta" data-req-field="不做"
                placeholder="明确排除项"></textarea>
            </label>
            <label class="plp-field">预算
              <textarea v-model="reqForm['预算']" rows="1" class="plp-ta" data-req-field="预算"
                placeholder="可留空；时间 / 费用 / token 上限"></textarea>
            </label>
            <label class="plp-field">来源
              <textarea v-model="reqForm['来源']" rows="1" class="plp-ta" data-req-field="来源"
                placeholder="用户原话 / 出处"></textarea>
            </label>
            <div class="plp-req-form-actions">
              <Button size="tool" variant="primary" :disabled="reqBusy" @click="saveRequirements">
                {{ reqBusy ? '保存中…' : '保存需求' }}
              </Button>
              <span v-if="reqMsg" class="plp-muted" data-planning-req-msg>{{ reqMsg }}</span>
            </div>
          </div>
          <!-- 问题池（2026-12-15）：逐条摆出来，并驱动问卷 / 决定 / 已排除。 -->
          <div class="plp-req-qs" data-planning-req-questions>
            <div class="plp-req-qs-h">未决问题（问题池）<span class="plp-muted"> · {{ overview.requirements.questionItems.length }} 条</span></div>
            <div v-for="q in overview.requirements.questionItems" :key="q.id" class="plp-req-q">
              <span class="plp-req-id">{{ q.id }}</span>
              <span class="plp-req-text">{{ q.text }}</span>
              <span class="plp-muted">{{ q.status }}</span>
              <Button size="tool" variant="ghost" :disabled="reqBusy" @click="dispatchQuestion(q)">就此出卷</Button>
              <Button v-if="q.status === '待答'" size="tool" variant="ghost" :disabled="reqBusy"
                @click="markQuestion(q, '已答')">标已答</Button>
            </div>
            <div v-if="!overview.requirements.questionItems.length" class="plp-note plp-muted">问题池是空的 —— 有问题就记下来，别留在聊天里。</div>
            <div class="plp-req-add">
              <input v-model="reqNewQuestion" class="plp-q-text" data-req-new-question
                placeholder="记一个新问题（同一问题不会重复）" />
              <input v-model="reqNewQuestionSource" class="plp-q-text" data-req-new-source
                placeholder="来源 / 出处（可留空）" />
              <Button size="tool" variant="outline" :disabled="reqBusy || !reqNewQuestion.trim()"
                @click="addRequirementQuestion">加进问题池</Button>
            </div>
          </div>
        </Card>
      </div>

      <div v-show="tab === 'plan'" class="plp-panel">
        <Card class="plp-plan" data-planning-plan>
          <div class="plp-plan-head">
            <div>
              <div class="plp-card-h">规划产物</div>
              <div v-if="overview.plan.exists" class="plp-line">
                <b>{{ overview.plan.generatedAt || '已生成' }}</b>
                <span class="plp-muted"> · {{ Math.max(1, Math.round(overview.plan.bytes / 1024)) }} KB · {{ overview.plan.sections.length }} 节</span>
              </div>
              <div v-else class="plp-line plp-muted">还没有规划产物 —— 点上方“下一步”的“生成规划文档”（或页头“让 DSH 做规划…”里选它）；它读需求 / 现状包 / 决定 / 已排除后写一份规划文档。</div>
              <div class="plp-line plp-converge" title="未答 = 问卷卷数；未决 = 还没跑绿/仍是人工判定的决定">未答 {{ overview.questionnaires.pending }} 卷 · 未决 {{ undecided }} 条</div>
            </div>
            <span class="plp-plan-state" :class="'is-' + planState">
              {{ planStateLabel }}
            </span>
          </div>
          <div v-if="overview.plan.exists && overview.plan.excerpt" class="plp-plan-excerpt">{{ overview.plan.excerpt }}</div>
          <div class="plp-plan-actions">
            <Button v-if="overview.plan.exists" size="tool"
              :variant="overview.plan.rejected ? 'outline' : 'primary'"
              :disabled="planReaderLoading" @click="openPlanReader">
              {{ overview.plan.approved || overview.plan.rejected ? '阅读规划' : '阅读并批准' }}
            </Button>
            <Button v-if="overview.plan.exists && overview.plan.approved" size="tool" variant="outline"
              :disabled="withdrawing || !!planWithdrawBlocked" :title="planWithdrawBlocked || ''"
              data-plan-withdraw @click="askPlanWithdraw">{{ withdrawing ? '撤回中…' : '撤回批准' }}</Button>
            <Button v-if="overview.plan.exists" size="tool" variant="outline" :disabled="planEditLoading"
              @click="togglePlanEdit">{{ planEditing ? '收起编辑' : '编辑规划' }}</Button>
            <Button v-if="overview.plan.exists" size="tool" variant="ghost"
              @click="togglePlanReject">{{ planRejecting ? '收起否决' : '否决规划' }}</Button>
            <span v-if="overview.plan.approved" class="plp-muted">已批准 · {{ overview.plan.approvedAt || '已记录' }}</span>
            <span v-else-if="overview.plan.rejected" class="plp-muted" data-planning-plan-rejected>已否决 · {{ overview.plan.rejectedAt || '已记录' }}</span>
          </div>
          <div v-if="overview.plan.exists && !overview.plan.approved && !overview.plan.rejected && planApproveBlocked"
            class="plp-note plp-err" data-plan-approve-blocked>{{ planApproveBlocked }}</div>
          <div v-if="overview.plan.exists && overview.plan.approved && planWithdrawBlocked"
            class="plp-note" data-plan-withdraw-blocked>{{ planWithdrawBlocked }}</div>
          <div v-if="overview.plan.exists && overview.plan.approved && planWithdrawAsk" class="plp-plan-actions"
            data-plan-withdraw-ask>
            <span class="plp-note">确认撤回批准？撤回后回到“待批准”，建当前施工卡会重新被挡住。</span>
            <Button size="tool" variant="primary" :disabled="withdrawing" data-plan-withdraw-confirm
              @click="withdrawPlan">{{ withdrawing ? '撤回中…' : '确认撤回' }}</Button>
            <Button size="tool" variant="ghost" :disabled="withdrawing" @click="planWithdrawAsk = false">取消</Button>
          </div>
          <div v-if="planApproveErr && !planReaderOpen" class="plp-note plp-err" data-plan-action-err>{{ planApproveErr }}</div>
          <!-- 2026-12-16（用户：规划产物没有否决、不能改，只能批准）：规划是用户的项目文档，不是 agent 的只读输出。 -->
          <div v-if="planRejecting" class="plp-plan-reject" data-planning-plan-reject>
            <label class="plp-field">否决理由（必填，会随重做任务书交给 DSH）
              <textarea v-model="planRejectReason" rows="2" class="plp-ta" data-plan-reject-reason
                placeholder="哪里不行：不是我要的东西 / 切片不对 / 风险没讲清…"></textarea>
            </label>
            <div class="plp-plan-actions">
              <Button size="tool" variant="primary" :disabled="planRejectBusy" @click="submitPlanReject">
                {{ planRejectBusy ? '否决中…' : '确认否决' }}
              </Button>
              <Button size="tool" variant="ghost" :disabled="planRejectBusy" @click="cancelPlanReject">取消</Button>
              <span v-if="planRejectErr" class="plp-note plp-err" data-plan-reject-err>{{ planRejectErr }}</span>
            </div>
            <div class="plp-note">否决会撤下已批准状态；改好或让 DSH 重做后再批准。</div>
          </div>
          <div v-if="overview.plan.rejected && !planRejecting" class="plp-plan-rejected" data-planning-plan-reject-note>
            <div class="plp-note plp-err">已被否决：{{ overview.plan.rejectReason || '（没写理由）' }}</div>
            <Button size="tool" variant="primary" @click="dispatchReplan">让 DSH 按否决理由重做</Button>
          </div>
          <div v-if="planEditing" class="plp-plan-edit" data-planning-plan-edit>
            <div class="plp-note">直接改 Markdown。保存会去掉批准 / 否决标记，回到“待批准”，需要重新批准。</div>
            <textarea v-model="planEditText" rows="18" class="plp-ta plp-plan-edit-ta" data-plan-edit-text
              :disabled="planSaving"></textarea>
            <div class="plp-plan-actions">
              <Button size="tool" variant="primary" :disabled="planSaving" @click="savePlanEdit">
                {{ planSaving ? '保存中…' : '保存规划' }}
              </Button>
              <Button size="tool" variant="ghost" :disabled="planSaving" @click="closePlanEdit">取消</Button>
              <span v-if="planEditMsg" class="plp-muted" data-plan-edit-msg>{{ planEditMsg }}</span>
            </div>
          </div>
          <!-- 交付物切片 / 风险依赖（2026-12-15 · 卡 27d2327f）：规划产物的主节，不再是旧八节。 -->
          <div v-if="overview.plan.exists && overview.plan.slices.length" class="plp-slices" data-planning-slices>
            <div class="plp-run-h">交付物切片 <span class="plp-muted">{{ overview.plan.slices.length }} 片 · 机检 {{ planMachineCount }} · 人检 {{ planHumanCount }}</span></div>
            <div v-for="s in overview.plan.slices" :key="s.id" class="plp-slice" :data-slice="s.id">
              <div class="plp-slice-h">
                <b>{{ s.id }} · {{ s.title }}</b>
                <span class="plp-muted">{{ s.status }}</span>
              </div>
              <div class="plp-slice-what">{{ s.what || '（缺：用户能做什么 / 看到什么）' }}</div>
              <div class="plp-slice-req">需求：{{ s.requirement || '（缺需求编号）' }}</div>
              <div v-for="(m, i) in s.machine" :key="'m' + i" class="plp-slice-line">机检：{{ m }}</div>
              <div v-for="(h, i) in s.human" :key="'h' + i" class="plp-slice-line">人检：{{ h }}</div>
              <div v-if="s.activities.length" class="plp-slice-line plp-muted">活动：{{ s.activities.join('；') }}</div>
              <div v-if="s.problems.length" class="plp-note plp-err">{{ s.problems.join('；') }}</div>
            </div>
          </div>
          <div v-if="overview.plan.exists && overview.plan.risks.length" class="plp-risks" data-planning-risks>
            <div class="plp-run-h">风险与依赖 <span class="plp-muted">依据 → 传导路径 → 先处理</span></div>
            <div v-for="r in overview.plan.risks" :key="r.id" class="plp-risk" :data-risk="r.id">
              <div class="plp-slice-h">
                <b>{{ r.id }} · {{ r.title }}</b>
                <span class="plp-muted">{{ r.kind === 'risk' ? '风险' : '依赖' }}</span>
              </div>
              <div class="plp-slice-line">依据：{{ r.basis || '（缺）' }}</div>
              <div class="plp-slice-line">传导路径：{{ r.path || '（缺）' }}</div>
              <div class="plp-slice-line">先处理：{{ r.first || '（缺）' }}</div>
              <div v-if="r.problems.length" class="plp-note plp-err">{{ r.problems.join('；') }}</div>
            </div>
          </div>
          <div v-if="overview.plan.exists && overview.plan.validation && !overview.plan.validation.ok"
            class="plp-note plp-err" data-planning-plan-issues>
            规划产物机检未过：{{ overview.plan.validation.errors.join('；') }}
          </div>
          <!-- 闭环第一步（2026-12-15 · 卡 27d2327f）：验收不好 / 施工卡驳回 → 让 DSH 提议重排。 -->
          <div v-if="overview.deviations.length" class="plp-deviations" data-planning-deviations>
            <div class="plp-run-h">偏差 <span class="plp-muted">{{ overview.deviations.length }} 条 · 切片状态变化后回到规划</span></div>
            <div v-for="(d, i) in overview.deviations" :key="i" class="plp-note plp-err">
              {{ d.sliceId }} · {{ d.reason }}
            </div>
            <Button size="tool" variant="primary" @click="dispatchReplan">让 DSH 提议重排</Button>
            <span class="plp-muted">只生成新的规划产物，仍要你批准；不会直接改任务卡或依赖。</span>
          </div>

          <!-- 执行链（2026-12-15 · 卡 7703adbd）：批准只说明计划定了；没有施工卡 = 现在没有活干。
               ⚠ 这一类名不能叫 plp-next：页头那条“下一步”卡已经占了 plp-next / data-planning-next。 -->
          <div class="plp-run" data-planning-run>
            <div class="plp-run-h">下一步 <span class="plp-muted">来自规划产物的“## 下一步”</span></div>
            <div v-if="nextSteps.length" class="plp-run-list">
              <div v-for="(s, i) in nextSteps" :key="i" class="plp-run-item">{{ i + 1 }}. {{ s }}</div>
            </div>
            <div v-else-if="overview.plan.exists" class="plp-run-empty">规划产物里没有逐行列出的“## 下一步”—— 现在没有可开工的一件。</div>
            <div v-if="overview.current.exists" class="plp-run-cur">
              <span>当前施工卡：<b>{{ overview.current.title }}</b></span>
              <span class="plp-muted">{{ overview.current.status }} · {{ shortDate(overview.current.updated) }}</span>
              <Button size="tool" variant="ghost" @click="emit('open-task', overview.current.id)">打开 →</Button>
            </div>
            <div v-else-if="overview.plan.approved" class="plp-run-actions">
              <Button size="tool" variant="primary" :disabled="creatingCurrent || !overview.plan.slices.length" @click="createCurrent">
                {{ creatingCurrent ? '建卡中…' : '建当前施工卡' }}
              </Button>
              <span class="plp-muted">批准了但还没有施工卡 = 现在没有执行入口；这一下会从第一片还没“被验”的交付物切片建一张任务卡。</span>
            </div>
            <div v-if="currentMsg" class="plp-run-msg" data-planning-current-msg>{{ currentMsg }}</div>
          </div>

          <div v-if="overview.plan.exists && overview.plan.sections.length" class="plp-plan-sections">
            <details v-for="(s, i) in overview.plan.sections" :key="s.key" class="plp-sec" :open="i < 2">
              <summary class="plp-sec-h">
                <b>{{ s.title }}</b>
                <span class="plp-muted">{{ s.chars }} 字</span>
              </summary>
              <div class="plp-sec-body">{{ s.text || '（这一节为空）' }}</div>
            </details>
          </div>
          <div v-else class="plp-plan-skeleton">
            <div class="plp-skel-h">规划产物以“交付物切片”为主节（现在还没生成）</div>
            <div class="plp-skel-grid">
              <div v-for="s in planSkeleton" :key="s" class="plp-skel"><b>{{ s }}</b><span>未生成</span></div>
            </div>
            <p class="plp-note">生成入口在“下一步”或页头“让 DSH 做规划…”里选“生成规划文档”。它读需求 / 现状包 / 决定 / 已排除后写 <code>task-data/规划/{{ project }}.md</code>；批准后才允许执行。</p>
            <p v-if="roundQaBlocked" class="plp-note plp-err" data-planning-round-gate>{{ roundQaBlocked }}</p>
          </div>

          <div v-if="overview.soft.exists" class="plp-soft">
            <span class="plp-soft-badge" :class="overview.soft.reviewed && overview.soft.merged ? 'is-ok' : 'is-wait'">
              {{ !overview.soft.reviewed ? '模型题待复核' : (overview.soft.merged ? '模型题已并入问卷' : '模型题已复核 · 待出卷') }}
            </span>
            <span class="plp-muted">{{ overview.soft.count }} 道</span>
            <span v-if="overview.soft.reviewed && overview.soft.reviewedAt" class="plp-muted">· {{ overview.soft.reviewedAt }}</span>
            <span v-if="overview.soft.reviewed && !overview.soft.merged" class="plp-muted" data-soft-pending-merge>
              · 还没并进问卷{{ overview.soft.mergedMissing ? '（旧文件缺 merged 标记，按未并入算）' : '' }}
            </span>
            <Button v-if="!overview.soft.reviewed" size="tool" variant="outline" @click="openFile(overview.soft.path)">看模型题</Button>
            <Button v-if="!overview.soft.reviewed" size="tool" variant="primary" :disabled="approvingSoft" @click="approveSoft">
              {{ approvingSoft ? '复核中…' : '标记模型题已复核' }}
            </Button>
          </div>
          <div v-if="overview.soft.error" class="plp-soft-err">模型题读不了：{{ overview.soft.error }}</div>
          <div class="plp-note">批准后才允许执行；规划是文档，不是阶段卡，也不是任务卡。</div>
        </Card>

        <!-- 资源日历（2026-12-15 · 用户拍板新建）：规划不能假装知道谁有空。 -->
        <Card class="plp-card plp-res" data-planning-resource-calendar>
          <div class="plp-card-h">资源日历 <span class="plp-muted">{{ overview.resourceCalendar.relPath }}</span></div>
          <template v-if="overview.resourceCalendar.exists">
            <div v-if="overview.resourceCalendar.members.length" class="plp-res-list">
              <div v-for="m in overview.resourceCalendar.members" :key="m.name" class="plp-res-row">
                <b>{{ m.name }}</b>
                <span class="plp-muted">{{ m.role || '角色未填' }}</span>
                <span>{{ m.availability || '可用时间未填' }}</span>
                <span v-if="m.note" class="plp-muted">{{ m.note }}</span>
              </div>
            </div>
            <div v-else class="plp-note plp-muted">资源日历还没有成员。</div>
            <div v-for="(x, i) in overview.resourceCalendar.bookings" :key="i" class="plp-note">
              {{ x.when }} · {{ x.member }} · {{ x.what }}<template v-if="x.load"> · {{ x.load }}</template>
            </div>
            <div v-for="(x, i) in overview.resourceCalendar.issues" :key="'i' + i" class="plp-note plp-err">{{ x }}</div>
            <Button size="tool" variant="outline" @click="openFile(overview.resourceCalendar.path)">打开资源日历</Button>
          </template>
          <template v-else>
            <div class="plp-note plp-muted">方寸现在没有资源日历 —— 规划不能凭空假设谁有空；先新建一份（成员与可用时间由你填）。</div>
            <Button size="tool" variant="primary" :disabled="resBusy" @click="createResourceCalendar">
              {{ resBusy ? '新建中…' : '新建资源日历' }}
            </Button>
          </template>
        </Card>
      </div>

      <!-- ── 验收（2026-12-15 · 卡 72c9db7d 第四刀）──────────────────── -->
      <div v-show="tab === 'acceptance'" class="plp-panel" data-planning-acceptance>
        <Card class="plp-card">
          <div class="plp-card-h">验收 <span class="plp-muted">{{ overview.acceptance.relPath }} · 产物 + 证据 + 好 / 不好</span></div>
          <div class="plp-note plp-acc-rule" data-acc-rule>
            点“好”把切片标为“被验”，点“不好”标回“未做”并进偏差；建当前施工卡会跳过“被验”的切片。
          </div>
          <div v-if="!overview.plan.exists || !overview.plan.slices.length" class="plp-note">
            还没有交付物切片 —— 先让 DSH 生成规划文档并批准，验收页按切片逐片看。
          </div>
          <div v-else class="plp-acc-list">
            <div v-for="s in overview.plan.slices" :key="s.id" class="plp-acc" :data-acceptance-slice="s.id"
              :data-slice-status="s.status">
              <div class="plp-acc-head">
                <b>{{ s.id }} · {{ s.title }}</b>
                <span class="plp-acc-badges">
                  <span class="plp-state plp-acc-chip" :class="sliceStatusClass(s.status)" data-acc-plan-status>规划：{{ s.status }}</span>
                  <span class="plp-state plp-acc-chip" :class="verdictClassOf(s.id)" data-acc-verdict>验收：{{ verdictOf(s.id) }}</span>
                </span>
              </div>
              <div class="plp-slice-what">{{ s.what }}</div>
              <div class="plp-note">需求：{{ s.requirement }}</div>
              <div v-for="(m, i) in s.machine" :key="'am' + i" class="plp-note">机检：{{ m }}</div>
              <div v-for="(h, i) in s.human" :key="'ah' + i" class="plp-note">人检：{{ h }}</div>
              <div class="plp-note">
                施工卡：
                <template v-if="cardsForSlice(s.id).length">
                  <span v-for="c in cardsForSlice(s.id)" :key="c.id" class="plp-acc-card">
                    <Button size="tool" variant="ghost" @click="emit('open-task', c.id)">{{ c.title }}（{{ c.status }}）</Button>
                  </span>
                </template>
                <span v-else class="plp-muted">还没有施工卡</span>
              </div>
              <div class="plp-acc-act">
                <input v-model="accEvidence[s.id]" class="plp-q-text" :data-acc-evidence="s.id"
                  :aria-label="'验收证据 ' + s.id"
                  placeholder="证据：命令输出 / 截图路径 / 文件" />
                <Button size="tool" variant="outline" :disabled="accBusy" @click="setVerdict(s.id, '好')">好</Button>
                <Button size="tool" variant="outline" :disabled="accBusy" @click="setVerdict(s.id, '不好')">不好</Button>
              </div>
              <div v-if="accEvidenceOf(s.id)" class="plp-note plp-muted">已记：{{ accEvidenceOf(s.id) }}</div>
            </div>
          </div>
        </Card>
      </div>

      <!-- ── 任务 ─────────────────────────────────────────── -->
      <div v-show="tab === 'tasks'" class="plp-panel">
        <Card class="plp-card plp-tasks-card" data-planning-tasks>
          <div class="plp-tasks-head">
            <div class="plp-card-h">项目任务 <span class="plp-muted">{{ cardTotal }} 张（未归档）</span></div>
            <div class="plp-task-tabs">
              <button v-for="f in cardFilters" :key="f.id" type="button" class="plp-task-tab"
                :class="{ on: cardFilter === f.id }" @click="cardFilter = f.id">
                {{ f.label }} {{ f.count }}
              </button>
            </div>
          </div>
          <div class="plp-table-wrap">
            <table class="plp-table">
              <thead>
                <tr><th>标题</th><th>状态</th><th>优先级</th><th>标签</th><th>指派</th><th>更新</th></tr>
              </thead>
              <tbody>
                <tr v-for="t in filteredCards" :key="t.id" class="plp-task-tr" @click="emit('open-task', t.id)">
                  <td class="plp-t-title" :title="t.title">{{ t.title }}</td>
                  <td><span class="plp-state" :class="statusClass(t.status)">{{ t.status || '未标注' }}</span></td>
                  <td>{{ t.priority || '—' }}</td>
                  <td class="plp-t-tags">
                    <span v-for="tag in (t.tags || [])" :key="tag" class="plp-tag">{{ tag }}</span>
                    <span v-if="!(t.tags || []).length" class="plp-muted">—</span>
                  </td>
                  <td>{{ t.assignee || '—' }}</td>
                  <td class="plp-muted">{{ t.updated ? t.updated.slice(0, 10) : '—' }}</td>
                </tr>
              </tbody>
            </table>
          </div>
          <div v-if="!filteredCards.length" class="plp-note">这个筛选下没有任务卡。</div>
          <div class="plp-note">点一行打开原卡；这里不改状态、不新建任务。</div>
        </Card>
      </div>

      <!-- ── 问卷 ─────────────────────────────────────────── -->
      <div v-show="tab === 'questions'" class="plp-panel">
        <Card class="plp-card plp-questions" data-planning-questions>
          <div class="plp-questions-head">
            <div class="plp-card-h">问题</div>
            <span v-if="deckBrief" class="plp-muted">
              {{ deckBrief.title || deckBrief.deck }} · {{ answeredCount }}/{{ questionList.length }} 已答
              <template v-if="unansweredCount"> · 还差 {{ unansweredCount }} 题</template>
            </span>
          </div>

          <div v-if="deckList.length" class="plp-deckbar" data-planning-decks>
            <span class="plp-deckbar-label">卷</span>
            <button v-for="d in deckList" :key="d.deck" type="button" class="plp-deck"
              :class="{ on: deckBrief && d.deck === deckBrief.deck }" :title="d.title || d.deck"
              @click="selectDeck(d.deck)">
              <span class="plp-deck-name">{{ d.title || d.deck }}</span>
              <span class="plp-deck-state" :class="d.voided ? 'is-void' : d.approved ? 'is-approved' : 'is-open'">
                {{ d.voided ? '已作废' : d.approved ? '已批准' : (d.answered + '/' + d.total) }}
              </span>
            </button>
          </div>

          <div v-if="deckBrief && deckBrief.approved && !deckBrief.voided" class="plp-approved-bar" data-planning-approved-actions>
            <span class="plp-approved-tag">已批准</span>
            <span class="plp-muted">下游依据：审计答案 / 需求锁定书 / 作废整卷</span>
            <span class="plp-approved-stat">审计 {{ auditDone }}/{{ auditableQuestions.length }}<template v-if="auditRefuted"> · 推翻 {{ auditRefuted }}</template></span>
            <span class="plp-q-spacer"></span>
            <Button size="tool" variant="ghost" @click="showAudit = !showAudit">
              {{ showAudit ? '收起审计' : '审计' }}
            </Button>
            <Button size="tool" variant="ghost" :disabled="lockBusy" @click="lockDeck">
              {{ lockBusy ? '生成中…' : (lockExists ? '重新生成锁定书' : '生成锁定书') }}
            </Button>
            <Button v-if="lockExists || lockPath" size="tool" variant="ghost" @click="openFile(lockPath)">打开锁定书</Button>
            <Button size="tool" variant="ghost" @click="askVoidDeck">作废整卷</Button>
          </div>

          <div v-if="showAudit && deckBrief && deckBrief.approved" class="plp-audit" data-planning-audit>
            <div v-for="q in auditableQuestions" :key="q.id" class="plp-audit-row">
              <span class="plp-audit-id">{{ q.id }}</span>
              <span class="plp-audit-ask">{{ q.ask }}</span>
              <span class="plp-audit-state" :class="auditClass(q.id)">{{ auditLabel(q.id) }}</span>
              <Button size="tool" variant="ghost" @click="startAudit(q.id)">审计这句…</Button>
            </div>
            <div v-if="!auditableQuestions.length" class="plp-note">这一卷没有可审计的答案（跳过 / 否决 / 反问 / 作废都不算答案）。</div>
            <div class="plp-note">审计要写证据；判“推翻”会连带撤下这张决策卡。</div>
          </div>

          <template v-if="deckBrief">
            <div v-if="qLoading" class="plp-note">正在读问题…</div>
            <div v-else-if="qErr" class="plp-note plp-err">{{ qErr }}</div>
            <template v-else>
              <div v-if="inlineReadonly" class="plp-readonly">
                这一卷已{{ deckBrief.approved ? '批准' : '作废' }}，答案只读；审计 / 锁定书 / 作废整卷仍可用。要改答案请去完整问卷页重开或作废后重答。
              </div>
              <div v-for="q in questionList" :key="q.id" class="plp-q" :class="{ 'is-readonly': inlineReadonly }" :data-q-id="q.id">
                <div class="plp-q-head">
                  <span class="plp-q-num">{{ q.index }}</span>
                  <span class="plp-q-ask">{{ q.ask }}</span>
                  <span class="plp-q-state" :class="{ 'is-open': !q.answered }">{{ q.state }}</span>
                </div>
                <div v-if="q.line" class="plp-q-meta">验收线：{{ q.line }}</div>
                <div v-if="q.options.length" class="plp-q-options">
                  <button v-for="o in q.options" :key="o.k" type="button" class="plp-opt"
                    :data-q-opt="o.k" :class="{ on: o.selected }" :disabled="inlineReadonly || inlineBusy"
                    @click="pickOption(q.id, o.k)">
                    <span class="plp-opt-k">{{ o.k }}</span>
                    <span class="plp-opt-body">
                      <span class="plp-opt-t">{{ o.t }}</span>
                      <span v-if="o.d" class="plp-opt-d">{{ o.d }}</span>
                    </span>
                  </button>
                </div>
                <div v-if="q.answerLabel" class="plp-q-answer">{{ q.answerLabel }}</div>
                <div v-if="!inlineReadonly" class="plp-q-textrow">
                  <input v-model="inlineText[q.id]" class="plp-q-text" :disabled="inlineBusy"
                    :data-q-text="q.id"
                    :placeholder="q.options.length ? '选项不合适？写一句你的说法' : '写一句你的答案'" />
                  <Button size="tool" variant="ghost" :disabled="inlineBusy || !hasText(q.id)"
                    @click="saveText(q.id, 'amend')">记下</Button>
                  <Button size="tool" variant="ghost" :disabled="inlineBusy || !hasText(q.id)"
                    @click="saveText(q.id, 'askback')">反问</Button>
                </div>
                <div v-if="!inlineReadonly" class="plp-q-actions">
                  <Button size="tool" variant="ghost" :disabled="inlineBusy" @click="markInline(q.id, 'skip')">跳过</Button>
                  <Button size="tool" variant="ghost" :disabled="inlineBusy" @click="markInline(q.id, 'reject')">否决</Button>
                  <Button v-if="q.state !== '未答'" size="tool" variant="ghost" :disabled="inlineBusy"
                    @click="startVoid(q.id)">作废</Button>
                  <Button v-if="q.state !== '未答' && deckBrief?.approved" size="tool" variant="ghost" :disabled="inlineBusy"
                    @click="startAudit(q.id)">审计</Button>
                  <Button v-if="q.state !== '未答'" size="tool" variant="ghost" :disabled="inlineBusy"
                    @click="resetInline(q.id)">清除</Button>
                </div>
                <div v-if="q.state !== '未答' && deckBrief?.approved" class="plp-q-actions plp-q-auditline">
                  <span class="plp-muted">审计：{{ auditLabel(q.id) }}<template v-if="auditEvidence(q.id)"> · {{ auditEvidence(q.id) }}</template></span>
                </div>
                <div v-if="voidAsk && voidAsk.id === q.id" class="plp-void-ask">
                  <span>作废原因要留下：三个月后只有这句能解释。</span>
                  <input v-model="voidAsk.text" class="plp-q-text" placeholder="为什么这个答案现在不作数了" />
                  <Button size="tool" variant="primary" :disabled="inlineBusy" @click="commitVoid">确认作废</Button>
                  <Button size="tool" variant="ghost" :disabled="inlineBusy" @click="voidAsk = null">取消</Button>
                </div>
                <div v-if="auditAsk && auditAsk.id === q.id" class="plp-void-ask">
                  <span>审计要留证据：这条答案现在还成立吗？</span>
                  <input v-model="auditAsk.evidence" class="plp-q-text" placeholder="证据 / 出处 / 为什么推翻" />
                  <Button size="tool" variant="primary" :disabled="inlineBusy" @click="commitAudit('ok')">审计成立</Button>
                  <Button size="tool" variant="outline" :disabled="inlineBusy" @click="commitAudit('refuted')">审计推翻</Button>
                  <Button size="tool" variant="ghost" :disabled="inlineBusy" @click="auditAsk = null">取消</Button>
                </div>
              </div>
              <div v-if="qDeck?.parsed?.parked?.length" class="plp-parked">
                还有 {{ qDeck.parsed.parked.length }} 条预埋题，等条件成熟再问：
                <span v-for="p in qDeck.parsed.parked" :key="p.q">{{ p.q }}<template v-if="p.need">（{{ p.need }}）</template></span>
              </div>
              <div class="plp-q-footer">
                <span v-if="inlineErr" class="plp-q-err">{{ inlineErr }}</span>
                <span v-else-if="inlineNotice" class="plp-q-ok">{{ inlineNotice }}</span>
                <span v-else class="plp-muted">选项一点就存草稿；文字答案点“记下 / 反问”才存。</span>
                <span class="plp-q-spacer"></span>
                <Button size="tool" variant="outline" :disabled="inlineBusy" @click="saveInline">保存草稿</Button>
                <Button size="tool" variant="ghost" @click="exportAnswers">导出答卷</Button>
                <Button v-if="deckBrief.approved" size="tool" variant="ghost" :disabled="lockBusy" @click="lockDeck">
                  {{ lockBusy ? '生成中…' : '生成锁定书' }}
                </Button>
                <Button v-if="lockPath" size="tool" variant="ghost" @click="openFile(lockPath)">打开锁定书</Button>
                <Button v-if="deckBrief.approved" size="tool" variant="ghost" :disabled="voidDeckBusy" @click="askVoidDeck">作废整卷</Button>
                <Button v-if="!inlineReadonly" size="tool" variant="primary" :disabled="inlineBusy"
                  @click="askApproveInline">提交并批准</Button>
                <Button size="tool" variant="ghost" @click="openQuestions">去完整问卷页</Button>
              </div>
              <div v-if="lockMsg || lockErr" class="plp-lock-msg" :class="{ 'is-err': !!lockErr }" data-planning-lock-msg>
                {{ lockErr || lockMsg }}
              </div>
              <details v-if="lockText" class="plp-lock-preview" :open="lockOpen">
                <summary>查看锁定书正文</summary>
                <pre>{{ lockText }}</pre>
              </details>
              <div v-if="voidDeckAsk" class="plp-void-ask" data-planning-void-deck>
                <span>整卷作废要写原因；已生成的决策卡会连带撤下。</span>
                <input v-model="voidDeckReason" class="plp-q-text" placeholder="为什么整卷不作数了" />
                <Button size="tool" variant="primary" :disabled="voidDeckBusy" @click="commitVoidDeck">确认作废整卷</Button>
                <Button size="tool" variant="ghost" :disabled="voidDeckBusy" @click="voidDeckAsk = false">取消</Button>
              </div>
              <div v-if="inlineApproveAsk" class="plp-approve-ask">
                <span>提交后会生成决策卡；还有 {{ unansweredCount }} 题未答。确认提交这一卷？</span>
                <Button size="tool" variant="primary" :disabled="inlineBusy" @click="approveInline">确认提交</Button>
                <Button size="tool" variant="ghost" :disabled="inlineBusy" @click="inlineApproveAsk = false">取消</Button>
              </div>
            </template>
          </template>
          <div v-else class="plp-note">还没有问题 —— 点上面的“让 DSH 出题”，它先读现状包再出卷。</div>
        </Card>
      </div>

      <!-- ── 决定 ─────────────────────────────────────────── -->
      <div v-show="tab === 'decisions'" class="plp-panel">
        <div class="plp-grid">
          <Card class="plp-card" data-planning-decisions>
            <div class="plp-card-h">决定</div>
            <div class="plp-line">
              <b>{{ overview.decisions.total }}</b> 条
              <span class="plp-muted"> · 机检 {{ overview.decisions.machine }} 条（绿 {{ overview.decisions.green }} / 红 {{ overview.decisions.red }}）</span>
            </div>
            <div v-if="overview.decisions.items.length" class="plp-list">
              <div v-for="d in overview.decisions.items.slice(0, 12)" :key="d.id" class="plp-dec">
                <span class="plp-state" :class="'is-' + d.state">{{ stateText(d.state) }}</span>
                <span class="plp-dec-id">{{ d.id }}</span>
                <span class="plp-dec-title" :title="d.title">{{ d.title }}</span>
                <Button v-if="d.state === 'green'" size="tool" variant="ghost" class="plp-dec-go"
                  @click="executeDecision(d)">执行</Button>
              </div>
            </div>
            <div v-else class="plp-note">答完问卷后，agent 会把答案逐题落成决定或已排除。</div>
          </Card>

          <Card class="plp-card" data-planning-excluded>
            <div class="plp-card-h">已排除</div>
            <div class="plp-line"><b>{{ overview.exclusions.total }}</b> 条 <span class="plp-muted">（全局表，不按项目分）</span></div>
            <input v-if="overview.exclusions.total" v-model="exclusionQuery" class="plp-search"
              placeholder="搜已排除的方向 / 理由" />
            <div class="plp-exc-list" v-if="filteredExclusions.length">
              <div v-for="(x, i) in filteredExclusions" :key="i" class="plp-exc">
                <span class="plp-exc-cat">{{ x.category }}</span>
                <span class="plp-exc-what">{{ x.what }}</span>
                <span v-if="x.why" class="plp-exc-why">{{ x.why }}</span>
              </div>
            </div>
            <div v-else-if="exclusionQuery" class="plp-note">没有命中“{{ exclusionQuery }}”的已排除记录。</div>
            <div class="plp-note">出题前先查这里；重复提案会被拦下并引用原记录。</div>
          </Card>
        </div>
      </div>

      <!-- ── 资料 ─────────────────────────────────────────── -->
      <div v-show="tab === 'assets'" class="plp-panel" data-planning-assets>
        <div class="plp-grid">
          <Card class="plp-card" data-planning-pack>
            <div class="plp-card-h">现状包</div>
            <div v-if="overview.pack.exists" class="plp-line">
              <b>{{ overview.pack.generatedAt || '已生成' }}</b>
              <span class="plp-muted"> · {{ Math.max(1, Math.round(overview.pack.bytes / 1024)) }} KB</span>
            </div>
            <div v-else class="plp-line plp-muted">还没有现状包 —— 点“让 DSH 出题”，它先读仓库生成现状包，再出卷。</div>
            <div v-if="overview.pack.exists && overview.pack.excerpt" class="plp-pack-excerpt">{{ overview.pack.excerpt }}</div>
            <div class="plp-note">材料是真实产物（git / 关键文件 / 验证），不是任务卡。</div>
          </Card>

          <Card class="plp-card">
            <div class="plp-card-h">项目资料 <span class="plp-muted">{{ assetsItems.length }} 个</span></div>
            <div class="plp-asset-list">
              <div v-for="a in assetsItems" :key="a.kind + ':' + a.relPath" class="plp-asset" :class="{ 'is-missing': !a.exists }">
                <span class="plp-asset-kind">{{ assetKindLabel(a.kind) }}</span>
                <span class="plp-asset-main">
                  <b>{{ a.label }}</b>
                  <span class="plp-muted">{{ a.relPath }}</span>
                </span>
                <span class="plp-asset-meta">{{ a.exists ? (a.bytes ? Math.max(1, Math.round(a.bytes / 1024)) + ' KB' : '已生成') : '未生成' }}</span>
                <Button size="tool" variant="ghost" :disabled="!a.exists" @click="openFile(a.path)">打开</Button>
              </div>
            </div>
            <div class="plp-note">只列项目已知文件；不扫整棵仓库、不复制、不上传。</div>
          </Card>

          <!-- S-01 IBIS 第一版（2026-12-13）：数据层 + 列表；不做 issue map 图。 -->
          <Card class="plp-card" data-planning-ibis>
            <div class="plp-card-h">议题（IBIS）<span class="plp-muted">{{ ibisIssues.length }} 个</span></div>
            <div v-if="ibisProblems.length" class="plp-note plp-err">读不全：{{ ibisProblems.join('；') }}</div>
            <div v-if="!ibisIssues.length" class="plp-line plp-muted">
              还没有议题 —— 写到 <code>task-data/议题/{{ project }}.md</code>；这里只读展示，第一版不做图。
            </div>
            <div v-else class="plp-issues">
              <div v-for="i in ibisIssues" :key="i.id" class="plp-issue" :style="{ paddingLeft: (i.depth * 14) + 'px' }">
                <div class="plp-issue-h">
                  <b>{{ i.id }} · {{ i.title }}</b>
                  <span class="plp-muted">{{ i.status }}<template v-if="i.positions.length"> · {{ i.positions.length }} 个方案</template></span>
                </div>
                <div v-for="p in i.positions" :key="p.id" class="plp-pos">
                  <div class="plp-pos-h"><b>{{ p.id }} · {{ p.title }}</b><span class="plp-muted">{{ p.status }}</span></div>
                  <div v-for="(a, ai) in p.arguments" :key="ai" class="plp-arg" :class="a.stance === 'pro' ? 'is-pro' : 'is-con'">
                    <span class="plp-arg-tag">{{ a.stance === 'pro' ? '支持' : '反对' }}</span>{{ a.text }}
                  </div>
                </div>
              </div>
            </div>
            <div class="plp-note">issue → position → argument 三层；issue 可嵌套。只读，不做图。</div>
          </Card>

          <!-- 项目模板（2026-12-15 · 卡 299b3560）：项目级配置，不是静态文档；连接器/专家归 DSH。 -->
          <Card class="plp-card" data-planning-templates>
            <div class="plp-card-h">项目模板<span class="plp-muted">{{ PROJECT_TEMPLATES.length }} 套</span></div>
            <div class="plp-template-list">
              <div v-for="t in PROJECT_TEMPLATES" :key="t.id" class="plp-template" :data-template="t.id">
                <div class="plp-template-main">
                  <b>{{ t.name }}</b>
                  <span class="plp-muted">{{ t.summary }}</span>
                  <span class="plp-template-sections">工作规则：{{ t.workRules.join('；') }}</span>
                  <span class="plp-template-sections">技能：{{ t.skills.join(' / ') }} · 连接器 / 专家归 DSH</span>
                </div>
                <Button size="tool" variant="ghost"
                  :disabled="templateBusy === t.id || overview.projectConfig.exists"
                  @click="applyTemplate(t)">{{ templateBusy === t.id ? '写入中…' : (overview.projectConfig.exists && overview.projectConfig.templateId === t.id ? '已套用' : '套用') }}</Button>
              </div>
            </div>
            <div v-if="overview.projectConfig.exists" class="plp-note" data-planning-template-applied>
              已套用：{{ overview.projectConfig.templateName || overview.projectConfig.templateId }}
              <span class="plp-muted"> · {{ overview.projectConfig.relPath }}</span>
              <Button size="tool" variant="ghost" @click="openFile(overview.projectConfig.path)">打开配置</Button>
            </div>
            <div v-if="templateMsg" class="plp-note" data-planning-template-msg>
              {{ templateMsg }}
              <Button v-if="templateLast" size="tool" variant="ghost" @click="openFile(templateLast)">打开</Button>
            </div>
            <div class="plp-note">套用写 <code>task-data/项目配置/{{ project }}.md</code>（工作规则 + 技能）；连接器 / 专家归 DSH；市场调研模板还会预置竞品并生成采集任务单；不改项目仓库，已套用不覆盖。</div>
          </Card>

          <Card class="plp-card">
            <div class="plp-card-h">快捷入口</div>
            <div class="plp-list">
              <div class="plp-dec">
                <span class="plp-dec-title">项目记忆（是什么 / 发到哪版 / 交付过什么）</span>
                <Button size="tool" variant="ghost" class="plp-dec-go" @click="emit('open-memory', String(project || ''))">打开 →</Button>
              </div>
              <div class="plp-dec">
                <span class="plp-dec-title">旧作战计划（阶段卡归档，不再派活）</span>
                <Button size="tool" variant="ghost" class="plp-dec-go" @click="emit('open-legacy-plan', String(project || ''))">打开 →</Button>
              </div>
            </div>
            <div class="plp-note">方寸只读这些文件；按钮只派活给 DSH，不自己调模型。</div>
          </Card>
        </div>
      </div>

      <div class="plp-foot">
        <Button size="tool" variant="ghost" @click="openFile(overview.paths.decisions)">打开决定.md</Button>
        <Button size="tool" variant="ghost" @click="openFile(overview.paths.exclusions)">打开已排除.md</Button>
        <Button size="tool" variant="ghost" @click="emit('open-legacy-plan', String(project || ''))">旧作战计划（归档）</Button>
        <span class="plp-muted">按钮只派活给 DSH；方寸不自己调模型，也不产阶段卡。</span>
      </div>

      <!-- 2026-12-16（用户：批准无确认、看不到全文、批准后无撤回）：规划是文档，先读全文再确认；批准后留在全文里并可撤回。 -->
      <div v-if="planReaderOpen" class="overlay" data-plan-reader-mask @mousedown.self="closePlanReader">
        <div class="plp-reader"
          role="dialog" aria-modal="true" aria-label="规划全文" data-plan-reader tabindex="-1">
          <div class="plp-reader-head">
            <div class="plp-reader-titlewrap">
              <h2 class="plp-reader-title">规划全文</h2>
              <div class="plp-reader-meta">
                {{ projectName || project }} · {{ Math.max(1, Math.round(Number(overview.plan.bytes || 0) / 1024)) }} KB · {{ overview.plan.sections.length }} 节
                <span v-if="overview.plan.approved"> · 批准于 {{ overview.plan.approvedAt || '已记录' }}</span>
              </div>
            </div>
            <span class="plp-plan-state" :class="'is-' + planState">{{ planStateLabel }}</span>
            <Button variant="ghost" size="tool" title="关闭" data-plan-reader-close @click="closePlanReader">✕</Button>
          </div>
          <div class="plp-reader-body" data-plan-reader-body>
            <div v-if="planReaderLoading" class="plp-reader-state">正在读规划全文…</div>
            <div v-else-if="planReaderErr" class="plp-reader-banner plp-reader-banner-bad" data-plan-reader-load-err>{{ planReaderErr }}</div>
            <div v-else class="plp-reader-doc markdown" data-plan-reader-doc v-html="planReaderHtml"></div>
          </div>
          <div class="plp-reader-foot">
            <div v-if="planApproveErr" class="plp-reader-banner plp-reader-banner-bad" data-plan-reader-action-err>{{ planApproveErr }}</div>
            <div v-if="planReaderNotice" class="plp-reader-banner" data-plan-reader-notice>{{ planReaderNotice }}</div>
            <div v-if="planReaderConfirm === 'approve'" class="plp-reader-confirm" data-plan-reader-confirm-approve>
              <div class="plp-reader-confirm-h">确认批准这份规划？</div>
              <div class="plp-reader-confirm-d">批准后它就是当前施工依据；之后可随时点“撤回批准”。</div>
              <div class="plp-reader-actions">
                <Button size="tool" variant="primary" :disabled="approving" data-plan-approve-confirm @click="approvePlan">{{ approving ? '批准中…' : '确认批准' }}</Button>
                <Button size="tool" variant="ghost" :disabled="approving" @click="planReaderConfirm = ''">取消</Button>
              </div>
            </div>
            <div v-if="planReaderConfirm === 'withdraw'" class="plp-reader-confirm" data-plan-reader-confirm-withdraw>
              <div class="plp-reader-confirm-h">确认撤回批准？</div>
              <div class="plp-reader-confirm-d">撤回后这份规划回到“待批准”，建当前施工卡会重新被挡住。</div>
              <div class="plp-reader-actions">
                <Button size="tool" variant="primary" :disabled="withdrawing" data-plan-withdraw-confirm-modal @click="withdrawPlan">{{ withdrawing ? '撤回中…' : '确认撤回' }}</Button>
                <Button size="tool" variant="ghost" :disabled="withdrawing" @click="planReaderConfirm = ''">取消</Button>
              </div>
            </div>
            <div v-if="planWithdrawBlocked && overview.plan.approved" class="plp-reader-note">{{ planWithdrawBlocked }}</div>
            <div class="plp-reader-actions">
              <span class="plp-reader-tip">规划是文档；批准 / 撤回都需要你确认。</span>
              <span class="plp-reader-spacer"></span>
              <Button variant="ghost" size="tool" @click="openFile(overview.plan.path)">打开原文件</Button>
              <Button v-if="overview.plan.exists && !overview.plan.approved && !overview.plan.rejected" variant="primary" size="tool"
                data-plan-reader-approve :disabled="approving || !!planApproveBlocked || planReaderLoading || !planReaderText || planReaderConfirm === 'approve'"
                :title="planApproveBlocked || ''" @click="askReaderApprove">{{ approving ? '批准中…' : '批准规划' }}</Button>
              <Button v-if="overview.plan.approved" variant="outline" size="tool" data-plan-reader-withdraw
                :disabled="withdrawing || !!planWithdrawBlocked || planReaderConfirm === 'withdraw'" :title="planWithdrawBlocked || ''"
                @click="askReaderWithdraw">{{ withdrawing ? '撤回中…' : '撤回批准' }}</Button>
              <Button variant="ghost" size="tool" @click="closePlanReader">关闭</Button>
            </div>
          </div>
        </div>
      </div>
    </template>
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import Button from '../components/ui/Button.vue'
import Card from '../components/ui/Card.vue'
import { renderBody } from '../markdown'
import { flattenIbis, type IbisDoc } from '../../shared/ibis'
import { PROJECT_TEMPLATES, type ProjectTemplate } from '../../shared/projectTemplates'

interface Overview {
  ok: boolean
  error?: string
  project: string
  pack: { exists: boolean; path: string; relPath: string; generatedAt: string; bytes: number; excerpt: string }
  plan: {
    exists: boolean
    path: string
    relPath: string
    generatedAt: string
    approved: boolean
    approvedAt: string
    rejected: boolean
    rejectedAt: string
    rejectReason: string
    bytes: number
    excerpt: string
    sections: { key: string; title: string; chars: number; text: string }[]
    nextSteps: string[]
    productAcceptance?: { present: boolean; machine: number; human: number; ok: boolean }
    slices: {
      id: string; title: string; what: string; requirement: string; requirementIds: string[]
      status: string; machine: string[]; human: string[]; activities: string[]; problems: string[]
    }[]
    risks: {
      id: string; kind: 'risk' | 'dependency'; title: string; basis: string; path: string
      first: string; affects: string[]; problems: string[]
    }[]
    validation: { ok: boolean; errors: string[] }
  }
  /** 当前施工卡（批准后从“## 下一步”长出来；项目级唯一） */
  current: { exists: boolean; id: string; title: string; status: string; updated: string }
  /** 需求入口（2026-12-15 · 卡 72c9db7d）：计划与问卷的根 */
  requirements: {
    exists: boolean; path: string; relPath: string; ready: boolean; success: string
    missingSections: string[]; questions: number; duplicates: number; issues: string[]
    questionItems: { id: string; text: string; status: string }[]
    sectionBodies: Record<string, string>
  }
  /** 资源日历（2026-12-15 · 用户拍板新建） */
  resourceCalendar: {
    exists: boolean; path: string; relPath: string; ready: boolean
    members: { name: string; role: string; availability: string; note: string }[]
    bookings: { when: string; member: string; what: string; load: string }[]
    issues: string[]
  }
  /** 验收页（2026-12-15 · 卡 72c9db7d 第四刀） */
  acceptance: {
    exists: boolean; path: string; relPath: string
    entries: Record<string, { sliceId: string; verdict: string; evidence: string; at: string }>
  }
  /** 偏差（验收不好 / 施工卡驳回） */
  deviations: { sliceId: string; kind: 'acceptance' | 'card'; reason: string }[]
  /** 项目模板配置（工作规则 / 技能；连接器 / 专家归 DSH） */
  projectConfig: {
    exists: boolean; path: string; relPath: string; templateId: string; templateName: string
    summary: string; workRules: string[]; skills: string[]
  }
  soft: {
    exists: boolean
    path: string
    relPath: string
    reviewed: boolean
    reviewedAt: string
    merged: boolean
    mergedMissing: boolean
    mergedDeck: string
    mergedAt: string
    count: number
    error: string
  }
  /** 本轮问答门槛（模型题复核 → 第二轮出卷 → 问卷提交批准）：未齐不许派 artifact */
  roundQa: {
    ready: boolean
    step: string
    reason: string
    mergedDeck: string
    approvedDeck: string
    openDecks: string[]
  }
  /** 判定器（2026-12-17 · 卡 25c2efd4）：确定性，不调模型、不问用户 —— 该砍 / 候选 / 怎么验 */
  judge?: {
    generatedAt: string
    total: number
    staleDays: number
    cutCount: number
    cut: { id: string; title: string; priority: string; reasons: string[]; ageDays: number | null; criteriaCount: number }[]
    cutByReason: { noTime: number; stale: number; noCriteria: number; duplicate: number }
    candidateTotal: number
    candidates: { id: string; title: string; priority: string; criteria: string[]; updated: string; ageDays: number | null }[]
    oldest: { id: string; title: string; ageDays: number | null }[]
  }
  /** 收敛账（7 天窗口 · 卡 5657e326）：未结 / 新增 / 关闭 / 净减 / 回潮 / 拖最久 */
  convergence?: {
    windowDays: number
    since: string
    open: number
    added: number
    closed: number
    net: number
    recurrence: number
    recurrenceIds: string[]
    oldest: { id: string; title: string; ageDays: number | null }[]
  }
  decisions: {
    total: number
    machine: number
    green: number
    red: number
    manual: number
    latestAt: string
    items: { id: string; title: string; project: string; judges: { kind: string; body: string }[]; source: string; whenChange: string; date: string; state: string }[]
  }
  exclusions: {
    total: number
    items: { date: string; category: string; what: string; why: string }[]
  }
  cards: {
    total: number
    byStatus: Record<string, number>
    items: { id: string; title: string; status: string; priority: string; assignee: string; tags: string[]; updated: string; sliceIds?: string[] }[]
  }
  activity: {
    total: number
    items: { kind: 'log' | 'card' | 'decision' | 'deck'; id: string; title: string; at: string; status: string }[]
  }
  assets: {
    total: number
    items: { kind: string; label: string; path: string; relPath: string; exists: boolean; bytes: number; updated: string }[]
  }
  paths: { decisions: string; exclusions: string }
  questionnaires: { total: number; pending: number; answered: number; decks: { deck: string; title: string; total: number; answered: number; approved: boolean; voided: boolean; approvedAt: string }[] }
}

const props = defineProps<{
  project?: string
  projectName?: string
  headless?: boolean
  projectInfo?: {
    repo?: string; note?: string; statusNow?: string; roadmap?: string
    taskCount?: number; activeTasks?: number; completedTasks?: number
  } | null
}>()
const emit = defineEmits<{
  // 2026-12-13：规划只有一个派单事件；模式由 event 带过去，入口不再各开一条直发路径。
  (e: 'dispatch-plan', p: {
    id: string; name?: string; mode?: 'asks' | 'targeted' | 'full' | 'artifact'
    focus?: string; decision?: string; better?: string
  }): void
  (e: 'dispatch-decision', p: { id: string; name?: string; decisionId: string; decisionTitle: string }): void
  (e: 'open-questions', deck?: string): void
  (e: 'open-legacy-plan', id: string): void
  (e: 'open-task', id: string): void
  (e: 'open-log', id: string): void
  (e: 'open-memory', id: string): void
  (e: 'open-search', project: string): void
  (e: 'notify', msg: string, kind?: 'success' | 'error' | 'info'): void
}>()

const overview = ref<Overview | null>(null)
const loading = ref(false)
// S-01 IBIS 第一版（2026-12-13）：只读列表，不做 issue map 图。
const ibis = ref<IbisDoc | null>(null)
const ibisIssues = computed(() => flattenIbis(ibis.value?.issues || []))
const ibisProblems = computed(() => ibis.value?.problems || [])
async function loadIbisList(): Promise<void> {
  const pid = String(props.project || '').trim()
  if (!pid) { ibis.value = null; return }
  try {
    const r: any = await (window as any).tegula?.ibisList?.(pid)
    if (r && typeof r === 'object') ibis.value = r as IbisDoc
    else ibis.value = { project: pid, issues: [], problems: ['这个版本还没有议题读口（重启/升级方寸后可用）'] }
  } catch (e: any) {
    ibis.value = { project: pid, issues: [], problems: ['读不到议题：' + (e?.message || e)] }
  }
}
// S-03 项目管理模板（2026-12-13）：五套骨架，套用写到 task-data/模板/<项目>/；已存在不覆盖。
const templateBusy = ref('')
const templateMsg = ref('')
const templateLast = ref('')
async function applyTemplate(t: ProjectTemplate): Promise<void> {
  const pid = String(props.project || '').trim()
  if (!pid || templateBusy.value) return
  templateBusy.value = t.id
  templateMsg.value = ''
  try {
    const r: any = await (window as any).tegula?.templateApply?.(pid, t.id)
    if (r?.ok) {
      templateMsg.value = `已写到 ${r.relPath}${r.competitorTaskPath ? '；已生成竞品采集任务单' : ''}`
      templateLast.value = String(r.path || '')
      emit('notify', `项目配置已写到 ${r.relPath}`, 'success')
      await load()
    } else {
      templateMsg.value = String(r?.error || '套用失败')
      emit('notify', templateMsg.value, 'error')
    }
  } catch (e: any) {
    templateMsg.value = '套用失败：' + (e?.message || e)
    emit('notify', templateMsg.value, 'error')
  } finally {
    templateBusy.value = ''
  }
}
const dispatching = ref(false)
const generatingPlan = ref(false)
const approving = ref(false)
const approvingSoft = ref(false)
// 规划产物的编辑 / 否决（2026-12-16 · 用户：只能批准？）：规划是用户的项目文档。
const planEditing = ref(false)
const planEditText = ref('')
const planEditLoading = ref(false)
const planSaving = ref(false)
const planEditMsg = ref('')
const planRejecting = ref(false)
const planRejectReason = ref('')
const planRejectBusy = ref(false)
const planRejectErr = ref('')
// 2026-12-16（用户：批准无确认、看不到全文、批准后无撤回）：
// 规划先阅读全文再确认批准；批准后保留全文并可撤回。
const planReaderOpen = ref(false)
const planReaderLoading = ref(false)
const planReaderErr = ref('')
const planReaderText = ref('')
const planReaderConfirm = ref<'' | 'approve' | 'withdraw'>('')
const planReaderNotice = ref('')
const planApproveErr = ref('')
const planWithdrawAsk = ref(false)
const withdrawing = ref(false)
// 执行链（2026-12-15 · 卡 7703adbd）：批准后建“当前施工卡”；失败原因照实显示，不静默。
const creatingCurrent = ref(false)
const currentMsg = ref('')
const error = ref('')
const exclusionQuery = ref('')
// 需求写入口（2026-12-15 · 卡 72c9db7d 第四刀）：开工访谈表单 + 问题池。
const reqForm = ref<Record<string, string>>({
  成功标准: '', 最小成品: '', 机检: '', 人检: '', 不做: '', 预算: '', 来源: '',
})
const reqMsg = ref('')
const reqBusy = ref(false)
const reqNewQuestion = ref('')
const reqNewQuestionSource = ref('')
const resBusy = ref(false)
// 验收页（2026-12-15）：每个切片的证据输入与结论。
const accEvidence = ref<Record<string, string>>({})
const accBusy = ref(false)
/** 规划页签（2026-12-11 第三条反馈）：默认停在“计划”，不再让整页看起来像问卷。 */
const tab = ref<'overview' | 'activity' | 'requirements' | 'plan' | 'acceptance' | 'tasks' | 'questions' | 'decisions' | 'assets'>('plan')
const selectedDeck = ref('')
const showAudit = ref(false)
const lockExists = ref(false)
const cardFilter = ref('all')
const TASK_FILTERS = ['all', '进行中', '待办', '待验收', '完成']

/** 任务表筛选按项目记：下次打开同一项目还是上次看的那个状态。 */
function taskFilterKey(): string {
  return 'fc.planning.taskFilter.' + String(props.project || '_')
}
function restoreTaskFilter(): void {
  try {
    const v = localStorage.getItem(taskFilterKey()) || 'all'
    cardFilter.value = TASK_FILTERS.includes(v) ? v : 'all'
  } catch { cardFilter.value = 'all' }
}
watch(cardFilter, (v) => {
  try { localStorage.setItem(taskFilterKey(), String(v)) } catch { /* 隐私模式不影响读 */ }
})
watch(() => props.project, restoreTaskFilter)
onMounted(restoreTaskFilter)
/** 内联问答（2026-12-11）：当前卷的问题 + 回答，不再只给“去问卷页” */
type InlineAnswer = { kind: string; k?: string; text?: string }
const qDeck = ref<{ deck: string; parsed: any; answers: Record<string, any>; approvedAt?: string; voidedAt?: string; audits?: Record<string, any> } | null>(null)
const qLoading = ref(false)
const qErr = ref('')
const inlineAnswers = ref<Record<string, InlineAnswer>>({})
const inlineText = ref<Record<string, string>>({})
const inlineBusy = ref(false)
const inlineNotice = ref('')
const inlineErr = ref('')
const inlineApproveAsk = ref(false)
const voidAsk = ref<{ id: string; text: string } | null>(null)
const auditAsk = ref<{ id: string; evidence: string } | null>(null)
const voidDeckAsk = ref(false)
const voidDeckReason = ref('')
const voidDeckBusy = ref(false)
const lockBusy = ref(false)
const lockPath = ref('')
const lockText = ref('')
const lockOpen = ref(false)
const lockMsg = ref('')
const lockErr = ref('')

const undecided = computed(() => {
  const items = overview.value?.decisions?.items || []
  return items.filter((d) => d.state !== 'green').length
})

/** 2026-12-16（用户：流程断点）：先问后决 —— 问卷没提交完，批准按钮就别能点。 */
const planApproveBlocked = computed(() => {
  const o = overview.value
  if (!o) return ''
  if (Number(o.questionnaires.pending || 0) > 0) {
    return `还有 ${o.questionnaires.pending} 卷问卷待答：先答完并点“提交并批准”，再来批准规划`
  }
  const open = (o.questionnaires.decks || [])
    .filter((d) => !d.approved && !d.voided && Number(d.total || 0) > 0)
  if (open.length) {
    return `还有 ${open.length} 卷问卷没提交批准：${open.map((d) => d.deck).join('、')} —— 先点“提交并批准”`
  }
  return ''
})

/** 2026-12-16（卡 1c244cc2）：本轮问答没走完 → 不许生成规划文档（对话框 / App 层共用同一口径）。 */
const roundQaBlocked = computed(() => {
  const qa = overview.value?.roundQa
  if (!qa) return '读不到本轮问答状态：先别生成规划文档'
  if (qa.ready) return ''
  return qa.reason || '本轮问答还没完成：先让 DSH 出题并答完问卷、提交批准，再生成规划文档'
})

/** 2026-12-16：有当前施工卡时不许从规划页直接撤回批准（否则卡会挂在未批准的规划下）。 */
const planWithdrawBlocked = computed(() => {
  const o = overview.value
  if (!o?.plan?.approved) return ''
  if (o.current?.exists) return '已有当前施工卡，不能直接撤回批准；先处理这张卡，再撤回'
  return ''
})

const planReaderHtml = computed(() => (planReaderText.value ? renderBody(planReaderText.value) : ''))

/** 用户点选过的卷优先；否则优先“没答完、没作废”的卷，再退回已批准卷。 */
const deckBrief = computed(() => {
  const ds = overview.value?.questionnaires?.decks || []
  if (selectedDeck.value) {
    const hit = ds.find((d) => d.deck === selectedDeck.value)
    if (hit) return hit
  }
  return ds.find((d) => !d.voided && !d.approved && Number(d.total || 0) > 0)
    || ds.find((d) => !d.voided && d.approved)
    || ds.find((d) => !d.voided)
    || ds[0]
    || null
})

const deckList = computed(() => overview.value?.questionnaires?.decks || [])

/** 项目档案（registry 里的说明 / 状态 / 路线图 + 卡数）。 */
const infoNote = computed(() => String(props.projectInfo?.note || ''))
const infoStatus = computed(() => String(props.projectInfo?.statusNow || ''))
const infoRoadmap = computed(() => String(props.projectInfo?.roadmap || ''))
const infoRepo = computed(() => String(props.projectInfo?.repo || ''))

const cardItems = computed(() => overview.value?.cards?.items || [])
const cardTotal = computed(() => Number(overview.value?.cards?.total || cardItems.value.length || 0))
const cardActive = computed(() => Number(overview.value?.cards?.byStatus?.['进行中'] || 0))
const cardTodo = computed(() => Number(overview.value?.cards?.byStatus?.['待办'] || 0))
const cardReview = computed(() => Number(overview.value?.cards?.byStatus?.['待验收'] || 0))

const cardFilters = computed(() => [
  { id: 'all', label: '全部', count: cardTotal.value },
  { id: '进行中', label: '进行中', count: cardActive.value },
  { id: '待办', label: '待办', count: cardTodo.value },
  { id: '待验收', label: '待验收', count: cardReview.value },
  { id: '完成', label: '完成', count: Number(overview.value?.cards?.byStatus?.['完成'] || 0) },
])
const filteredCards = computed(() => {
  const rows = cardItems.value
  if (cardFilter.value === 'all') return rows.slice(0, 80)
  return rows.filter((t) => t.status === cardFilter.value).slice(0, 80)
})

const activityItems = computed(() => overview.value?.activity?.items || [])
const activityTotal = computed(() => Number(overview.value?.activity?.total || activityItems.value.length || 0))
const assetsItems = computed(() => overview.value?.assets?.items || [])

function activityKindLabel(kind: string): string {
  if (kind === 'log') return '日志'
  if (kind === 'card') return '卡'
  if (kind === 'decision') return '决定'
  if (kind === 'deck') return '问卷'
  return kind
}

function assetKindLabel(kind: string): string {
  if (kind === 'repo') return '仓库'
  if (kind === 'pack') return '现状包'
  if (kind === 'plan') return '规划'
  if (kind === 'decisions') return '决定'
  if (kind === 'exclusions') return '排除'
  if (kind === 'memory') return '记忆'
  if (kind === 'lock') return '锁书'
  if (kind === 'template') return '模板'
  if (kind === 'resource') return '资源'
  if (kind === 'acceptance') return '验收'
  if (kind === 'projectConfig') return '项目配置'
  if (kind === 'competitor') return '竞品'
  return kind
}

function shortDate(at: string): string {
  const s = String(at || '')
  return s ? s.slice(0, 10) : '日期未记'
}

/** 把后端状态翻成人话；green/active 这类英文枚举不许直接露在时间线上。 */
function activityStatus(e: any): string {
  const s = String(e?.status || '')
  if (!s) return '未标注'
  if (String(e?.kind) === 'decision') {
    if (s === 'green') return '机检绿'
    if (s === 'red') return '判红'
    if (s === 'manual') return '人工判定'
    if (s === 'unknown') return '未跑判据'
    return s
  }
  if (String(e?.kind) === 'log') {
    if (s === 'active') return '进行中'
    if (s === 'completed') return '已完成'
    if (s === 'archived') return '已归档'
    return s
  }
  return s
}

function openActivity(e: any): void {
  const kind = String(e?.kind || '')
  const id = String(e?.id || '')
  if (!id) return
  if (kind === 'card') { emit('open-task', id); return }
  if (kind === 'log') { emit('open-log', id); return }
  if (kind === 'decision') { tab.value = 'decisions'; return }
  if (kind === 'deck') { selectDeck(id); tab.value = 'questions' }
}

const planTabs = computed(() => [
  { id: 'overview', label: '概览', count: 0 },
  { id: 'activity', label: '动态', count: activityTotal.value },
  { id: 'requirements', label: '需求', count: overview.value?.requirements?.questionItems?.length || 0 },
  { id: 'plan', label: '计划', count: 0 },
  { id: 'acceptance', label: '验收', count: overview.value?.plan?.slices?.length || 0 },
  { id: 'tasks', label: '任务', count: cardTotal.value },
  { id: 'questions', label: '问卷', count: overview.value?.questionnaires?.pending || 0 },
  { id: 'decisions', label: '决定', count: overview.value?.decisions?.total || 0 },
  { id: 'assets', label: '资料', count: assetsItems.value.length },
])
const planSkeleton = ['目标', '交付物切片', '风险与依赖', '资源与排期', '下一步']

function statusClass(s: string): string {
  if (s === '完成') return 'is-done'
  if (s === '进行中') return 'is-doing'
  if (s === '待验收') return 'is-review'
  if (s === '待办') return 'is-todo'
  if (s === '驳回') return 'is-reject'
  return 'is-none'
}

function selectDeck(deck: string): void {
  selectedDeck.value = deck
  showAudit.value = false
  void loadDeckQuestions()
}

/** 可审计 = 有答案 + 有验收线（与问卷弹窗同一口径）。 */
const auditableQuestions = computed(() => {
  const d = qDeck.value
  if (!d) return []
  return (d.parsed?.questions || []).filter((q: any) => {
    const a = (inlineAnswers.value[String(q.id)] || d.answers?.[String(q.id)]) as InlineAnswer | undefined
    if (!a) return false
    if (['skip', 'reject', 'askback', 'void', 'self'].includes(a.kind)) return false
    return !!String(q.line || '').trim()
  }).map((q: any) => ({ id: String(q.id), ask: String(q.ask || q.nav || q.id), line: String(q.line || '') }))
})
const auditDone = computed(() => auditableQuestions.value.filter((q: any) => !!qDeck.value?.audits?.[q.id]).length)
const auditRefuted = computed(() => auditableQuestions.value.filter((q: any) => qDeck.value?.audits?.[q.id]?.verdict === 'refuted').length)

function auditFor(id: string): any {
  return qDeck.value?.audits?.[id] || null
}
function auditLabel(id: string): string {
  const a = auditFor(id)
  if (!a) return '未审计'
  return a.verdict === 'refuted' ? '已被推翻' : '仍成立'
}
function auditClass(id: string): string {
  const a = auditFor(id)
  if (!a) return 'is-none'
  return a.verdict === 'refuted' ? 'is-bad' : 'is-ok'
}
function auditEvidence(id: string): string {
  return String(auditFor(id)?.evidence || '')
}

function inlineAnswered(id: string): boolean {
  const a = inlineAnswers.value[id]
  if (!a) return false
  if (a.kind === 'amend' || a.kind === 'askback') return !!String(a.text || '').trim()
  return true
}

function questionById(id: string): any {
  return (qDeck.value?.parsed?.questions || []).find((q: any) => String(q.id) === id) || null
}

function inlineState(id: string): string {
  const a = inlineAnswers.value[id]
  if (!a) return '未答'
  if (a.kind === 'pick') return '已选'
  if (a.kind === 'amend') return '已记'
  if (a.kind === 'askback') return '反问'
  if (a.kind === 'skip') return '已跳过'
  if (a.kind === 'reject') return '已否决'
  if (a.kind === 'self') return '自判'
  if (a.kind === 'void') return '作废'
  return '已答'
}

function inlineAnswerLabel(id: string): string {
  const a = inlineAnswers.value[id]
  if (!a) return ''
  if (a.kind === 'pick') {
    const q = questionById(id)
    const opt = (q?.options || []).find((o: any) => o.k === a.k)
    return `已选 ${a.k || ''}${opt ? '：' + String(opt.t || '') : ''}`
  }
  if (a.kind === 'amend') return '你的说法：' + String(a.text || '')
  if (a.kind === 'askback') return '反问：' + String(a.text || '')
  if (a.kind === 'skip') return '已跳过'
  if (a.kind === 'reject') return '已否决'
  if (a.kind === 'self') return '你自判'
  if (a.kind === 'void') return '已作废：' + String(a.text || '')
  return '已答'
}

const questionList = computed(() => {
  const d = qDeck.value
  if (!d) return []
  return (d.parsed?.questions || []).map((q: any, i: number) => {
    const a = inlineAnswers.value[q.id] || null
    return {
      id: String(q.id || ''),
      index: i + 1,
      ask: String(q.ask || q.nav || q.id || ''),
      nav: String(q.nav || ''),
      line: String(q.line || ''),
      options: (q.options || []).map((o: any) => ({
        k: String(o.k || ''),
        t: String(o.t || ''),
        d: String(o.d || ''),
        selected: !!a && a.kind === 'pick' && a.k === o.k,
      })),
      answerLabel: inlineAnswerLabel(q.id),
      state: inlineState(q.id),
      answered: inlineAnswered(q.id),
    }
  })
})

const answeredCount = computed(() => questionList.value.filter((q: any) => q.answered).length)
const unansweredCount = computed(() => Math.max(0, questionList.value.length - answeredCount.value))
const inlineReadonly = computed(() => !!(deckBrief.value?.approved || deckBrief.value?.voided))

/** 规划产物“## 下一步”里逐行列出的动作（数据层抽好，界面只显示）。 */
const nextSteps = computed(() => overview.value?.plan.nextSteps || [])
const planMachineCount = computed(() => (overview.value?.plan.slices || []).reduce((n, s) => n + s.machine.length, 0))
const planHumanCount = computed(() => (overview.value?.plan.slices || []).reduce((n, s) => n + s.human.length, 0))

/** 开工访谈表单从主进程返回的七节原文回填（只在 load 成功后调用，不覆盖正在输入的内容）。 */
function fillReqForm(): void {
  const b = overview.value?.requirements?.sectionBodies || {}
  reqForm.value = {
    成功标准: String(b['成功标准'] || ''),
    最小成品: String(b['最小成品'] || ''),
    机检: String(b['机检'] || ''),
    人检: String(b['人检'] || ''),
    不做: String(b['不做'] || ''),
    预算: String(b['预算'] || ''),
    来源: String(b['来源'] || ''),
  }
}

function fillAccEvidence(): void {
  const entries = overview.value?.acceptance?.entries || {}
  const next: Record<string, string> = {}
  for (const s of overview.value?.plan?.slices || []) {
    next[s.id] = String(entries[s.id]?.evidence || accEvidence.value[s.id] || '')
  }
  accEvidence.value = next
}

function verdictOf(sliceId: string): string {
  return String(overview.value?.acceptance?.entries?.[sliceId]?.verdict || '未验')
}

function accEvidenceOf(sliceId: string): string {
  const e = overview.value?.acceptance?.entries?.[sliceId]
  return e ? `${e.verdict}${e.evidence ? ' · ' + e.evidence : ''}${e.at ? ' · ' + e.at : ''}` : ''
}

function sliceStatusClass(status: string): string {
  if (status === '被验') return 'is-done'
  if (status === '可验') return 'is-review'
  return 'is-todo'
}

function verdictClassOf(sliceId: string): string {
  const v = verdictOf(sliceId)
  if (v === '好') return 'is-done'
  if (v === '不好') return 'is-reject'
  return 'is-todo'
}

function cardsForSlice(sliceId: string): Overview['cards']['items'] {
  return (overview.value?.cards?.items || []).filter((c) => (c.sliceIds || []).includes(sliceId))
}

async function saveRequirements(): Promise<void> {
  const pid = String(props.project || '').trim()
  if (!pid || reqBusy.value) return
  reqBusy.value = true
  reqMsg.value = ''
  try {
    const r: any = await (window as any).tegula?.requirementsSave?.(pid, reqForm.value)
    if (!r || r.ok === false) {
      reqMsg.value = String(r?.error || '保存失败')
      emit('notify', reqMsg.value, 'error')
    } else {
      reqMsg.value = `已保存到 ${r.relPath || 'task-data/需求/' + pid + '.md'}`
      emit('notify', '需求已保存', 'success')
      await load()
    }
  } catch (e: any) {
    reqMsg.value = '保存失败：' + (e?.message || e)
    emit('notify', reqMsg.value, 'error')
  } finally {
    reqBusy.value = false
  }
}

async function addRequirementQuestion(): Promise<void> {
  const pid = String(props.project || '').trim()
  const text = reqNewQuestion.value.trim()
  if (!pid || !text || reqBusy.value) return
  reqBusy.value = true
  reqMsg.value = ''
  try {
    const r: any = await (window as any).tegula?.requirementsAddQuestion?.(pid, {
      text, source: reqNewQuestionSource.value.trim(),
    })
    if (!r || r.ok === false) {
      reqMsg.value = String(r?.error || '加问题失败')
      emit('notify', reqMsg.value, 'error')
    } else {
      reqMsg.value = `已加进问题池：${r.id}`
      reqNewQuestion.value = ''
      reqNewQuestionSource.value = ''
      emit('notify', reqMsg.value, 'success')
      await load()
    }
  } catch (e: any) {
    reqMsg.value = '加问题失败：' + (e?.message || e)
    emit('notify', reqMsg.value, 'error')
  } finally {
    reqBusy.value = false
  }
}

async function markQuestion(q: { id: string; text: string }, status: string): Promise<void> {
  const pid = String(props.project || '').trim()
  if (!pid || reqBusy.value) return
  reqBusy.value = true
  try {
    const r: any = await (window as any).tegula?.requirementsSetQuestionStatus?.(pid, q.id, status)
    if (!r || r.ok === false) emit('notify', String(r?.error || '改状态失败'), 'error')
    else { emit('notify', `${q.id} 已标为“${status}”`, 'success'); await load() }
  } catch (e: any) {
    emit('notify', '改状态失败：' + (e?.message || e), 'error')
  } finally {
    reqBusy.value = false
  }
}

/** 问题池 → 出卷：不自己编选项，只把 Q 编号与靶子带进同一派单弹窗（费用确认仍在）。 */
function dispatchQuestion(q: { id: string; text: string }): void {
  const pid = String(props.project || '').trim()
  if (!pid) return
  const reqBlock = requirementBlock()
  if (reqBlock) {
    emit('notify', reqBlock, 'error')
    focusRequirements()
    return
  }
  emit('dispatch-plan', {
    id: pid,
    name: props.projectName,
    mode: 'asks',
    focus: `${q.id} ${q.text}`,
    decision: `把 ${q.id} 问清楚：${q.text}`,
    better: `产出一份能答题的问卷，题面指回 ${q.id}，每题带代价与验收线`,
  })
}

/** 闭环（2026-12-15）：把偏差交回规划 —— 让 DSH 重写规划产物，仍然由用户批准。 */
function dispatchReplan(): void {
  const pid = String(props.project || '').trim()
  if (!pid) return
  const o = overview.value
  const reasons = (o?.deviations || []).map((d) => `- ${d.sliceId} · ${d.reason}`).join('\n')
  const rejected = o?.plan?.rejected ? o.plan.rejectReason : ''
  emit('dispatch-plan', {
    id: pid,
    name: props.projectName,
    mode: 'artifact',
    focus: [reasons, rejected ? `- 用户否决理由：${rejected}` : ''].filter(Boolean).join('\n'),
    decision: rejected ? '按用户否决理由重写规划产物' : '把验收偏差带回规划：重排交付物切片的顺序 / 依赖 / 资源',
    better: '新规划产物先处理否决理由 / 偏差，且仍过交付物切片与风险依赖硬闸',
  })
}

async function createResourceCalendar(): Promise<void> {
  const pid = String(props.project || '').trim()
  if (!pid || resBusy.value) return
  resBusy.value = true
  try {
    const r: any = await (window as any).tegula?.resourceCalendarCreate?.(pid)
    if (!r || r.ok === false) {
      emit('notify', String(r?.error || '新建资源日历失败'), 'error')
    } else {
      emit('notify', `已新建资源日历：${r.relPath || 'task-data/资源日历/' + pid + '.md'}`, 'success')
      await load()
      if (r.path) void openFile(r.path)
    }
  } catch (e: any) {
    emit('notify', '新建资源日历失败：' + (e?.message || e), 'error')
  } finally {
    resBusy.value = false
  }
}

async function setVerdict(sliceId: string, verdict: '好' | '不好'): Promise<void> {
  const pid = String(props.project || '').trim()
  if (!pid || accBusy.value) return
  accBusy.value = true
  try {
    const r: any = await (window as any).tegula?.acceptanceSetVerdict?.(
      pid, sliceId, verdict, String(accEvidence.value[sliceId] || ''),
    )
    if (!r || r.ok === false) emit('notify', String(r?.error || '验收记录失败'), 'error')
    else {
      if (r.statusSynced === false) {
        emit('notify', `${sliceId} 验收已记：${verdict}；但${r.statusError || '切片状态没有同步'}`, 'error')
      } else {
        emit('notify', `${sliceId} 验收已记：${verdict}${r.sliceStatus ? ' · 切片状态：' + r.sliceStatus : ''}`, 'success')
      }
      await load()
    }
  } catch (e: any) {
    emit('notify', '验收记录失败：' + (e?.message || e), 'error')
  } finally {
    accBusy.value = false
  }
}

/** 规划产物状态（界面只显示数据层给的三个布尔/字段，不自己猜）。 */
const planState = computed(() => {
  const p = overview.value?.plan
  if (!p || !p.exists) return 'none'
  if (p.approved) return 'approved'
  if (p.rejected) return 'rejected'
  return 'pending'
})
const planStateLabel = computed(() => ({
  none: '未生成', approved: '已批准', rejected: '已否决', pending: '待批准',
} as Record<string, string>)[planState.value] || '未生成')

/**
 * 下一步只有一个。顺序按“卡在哪”算，不按卡片顺序算：
 * 待答 → 缺现状包 / 模型题未复核 → 缺规划 → 被否决 / 待批准 → 已批准没有施工卡 → 施工卡。
 */
const nextStep = computed(() => {
  const o = overview.value
  if (!o) return { title: '', why: '', action: '', busy: false, run: () => {} }
  // 2026-12-16（卡 1c244cc2）：已完成 / 施工态优先 —— 已批准、已有施工卡的项目
  // 主下一步不能被旧问卷 / 旧 soft.json 兼容态卡住；新一轮提问单独处理。
  if (o.plan.exists && o.plan.approved) {
    if (o.current?.exists) {
      return { title: `施工中：${o.current.title}`, why: '当前施工卡就是现在该做的那一件', action: '打开施工卡', busy: false, run: () => { emit('open-task', o.current.id) } }
    }
    if (!(o.plan.slices || []).length) {
      return { title: '规划已批准，但没有交付物切片', why: '没有切片不许立卡；先让 DSH 按“## 交付物切片”补', action: '看规划', busy: false, run: () => { void openFile(o.plan.path) } }
    }
    return { title: '规划已批准，还没有施工卡', why: '交付物切片已写在规划里；从第一片未验切片建一张卡才算开始', action: '建当前施工卡', busy: creatingCurrent.value, run: () => { void createCurrent() } }
  }
  if (o.plan.exists && o.plan.rejected) {
    return { title: '规划被否决', why: '改好重新批准，或让 DSH 按否决理由重做', action: '编辑规划', busy: false, run: () => { void openPlanEdit() } }
  }
  // 2026-12-16（用户：流程断点）：需求是规划与问卷的根；先补需求，别让人点了一圈最后在批准时被拒。
  if (!o.requirements.exists || !o.requirements.ready) {
    return {
      title: o.requirements.exists ? '需求还没就绪' : '还没有需求',
      why: o.requirements.exists
        ? '先把缺的节补完；需求不备，规划不能被批准'
        : '先写成功标准 / 最小成品 / 机检 / 人检；需求是规划与问卷的根',
      action: '去补需求',
      busy: false,
      run: focusRequirements,
    }
  }
  if (deckBrief.value && !deckBrief.value.approved && !deckBrief.value.voided &&
    questionList.value.length > 0 && unansweredCount.value === 0) {
    return { title: '这一卷已答完', why: '提交后会按答案生成决策卡', action: '提交这一卷', busy: inlineBusy.value, run: askApproveInline }
  }
  if (Number(o.questionnaires.pending || 0) > 0) {
    return { title: `有 ${o.questionnaires.pending} 卷待答`, why: '答完才会落成决定或已排除', action: '在页内作答', busy: false, run: focusInlineQuestions }
  }
  // 2026-12-16（卡 1c244cc2）：本轮问答门槛（模型题复核 → 第二轮出卷 → 本轮问卷提交批准）。
  const qa = o.roundQa
  if (!qa || !qa.ready) {
    if (!o.pack.exists) {
      return { title: '还没有现状包', why: '先让 DSH 读项目、生成现状包并出题', action: '让 DSH 出题', busy: dispatching.value, run: askDsh }
    }
    if (!o.soft.exists) {
      return { title: '还没有模型题', why: '让 DSH 出题时写出模型题，你复核后再出正式问卷', action: '让 DSH 出题', busy: dispatching.value, run: askDsh }
    }
    if (qa?.step === 'review' || !o.soft.reviewed) {
      return { title: '模型题还没复核', why: '没复核的题不会进卷', action: '标记已复核', busy: approvingSoft.value, run: () => { void approveSoft() } }
    }
    if (o.soft.exists && o.soft.reviewed && !o.soft.merged) {
      return {
        title: '模型题已复核',
        why: o.soft.mergedMissing
          ? '旧 soft.json 缺少 merged 标记，按未并入算：让 DSH 补出卷'
          : '让 DSH 把规则题和模型题一起出成问卷',
        action: '让 DSH 出卷',
        busy: dispatching.value,
        run: askDsh,
      }
    }
    if (qa?.step === 'submit') {
      return { title: '这一轮问卷已答完', why: '还差在问卷页点“提交并批准”', action: '提交这一卷', busy: inlineBusy.value, run: askApproveInline }
    }
    if (qa?.step === 'answer') {
      return { title: '这一轮问卷还没答完', why: '答完并提交批准后，才允许生成规划文档', action: '在页内作答', busy: false, run: focusInlineQuestions }
    }
    if (qa?.step === 'reissue') {
      return { title: '本轮问卷还没通过', why: qa.reason || '让 DSH 重新出卷，答完并提交批准', action: '让 DSH 出卷', busy: dispatching.value, run: askDsh }
    }
    if (!qa) {
      return { title: '读不到本轮问答门槛', why: '先别生成规划文档；刷新或重启方寸后再看', action: '刷新', busy: false, run: () => { void load() } }
    }
  }
  if (!o.plan.exists) {
    return { title: '还没有规划产物', why: '让 DSH 读现状包与决定，写一份规划文档', action: '生成规划文档', busy: generatingPlan.value, run: generatePlan }
  }
  return {
    title: '规划待批准',
    why: '先读规划全文，确认没问题再批准；批准后仍可撤回',
    action: '阅读并批准',
    busy: planReaderLoading.value,
    run: () => { void openPlanReader() },
  }
})

const filteredExclusions = computed(() => {
  const rows = overview.value?.exclusions?.items || []
  const q = exclusionQuery.value.trim()
  if (!q) return rows.slice(0, 4)
  return rows.filter((r) => (r.date + r.category + r.what + r.why).indexOf(q) >= 0).slice(0, 6)
})

function executeDecision(d: any): void {
  const pid = String(props.project || '').trim()
  if (!pid) return
  emit('dispatch-decision', {
    id: pid,
    name: props.projectName,
    decisionId: String(d?.id || ''),
    decisionTitle: String(d?.title || ''),
  })
}

function agentBrief(): string {
  const o = overview.value
  if (!o) return ''
  const lines: string[] = [
    `# ${props.projectName || o.project} · 规划上下文（方寸导出）`,
    '',
    '## 现状包',
    o.pack.exists ? `${o.pack.generatedAt || '已生成'} · ${o.pack.bytes}B\n${o.pack.excerpt}` : '未生成',
    '',
    '## 问卷',
    `待答 ${o.questionnaires.pending} 卷 · 已答/已批准 ${o.questionnaires.answered} 卷`,
    ...o.questionnaires.decks.map((d) => `- ${d.deck}：${d.answered}/${d.total}${d.approved ? '（已批准）' : ''}`),
    '',
    '## 决定',
    ...o.decisions.items.map((d) => `- ${d.id} · ${d.title} · ${d.state}`),
    '',
    '## 已排除',
    ...o.exclusions.items.map((x) => `- ${x.date} · [${x.category}] ${x.what}${x.why ? ' —— ' + x.why : ''}`),
    '',
    '## 规划产物',
    o.plan.exists ? `${o.plan.relPath} · ${o.plan.approved ? '已批准' : (o.plan.rejected ? '已否决' : '待批准')}` : '未生成',
  ]
  return lines.join('\n')
}

async function copyAgentBrief(): Promise<void> {
  try {
    const r: any = await (window as any).tegula?.clipboardWriteText?.(agentBrief())
    if (r && r.ok === false) throw new Error(String(r.error || '复制失败'))
    emit('notify', '已复制给 agent 的规划上下文', 'success')
  } catch (e: any) {
    emit('notify', '复制失败：' + (e?.message || e), 'error')
  }
}

async function loadDeckQuestions(): Promise<void> {
  const b = deckBrief.value
  if (!b?.deck) { qDeck.value = null; qErr.value = ''; return }
  qLoading.value = true
  qErr.value = ''
  try {
    const r: any = await (window as any).tegula?.questionnaireGet?.(b.deck)
    if (!r || r.ok === false) {
      qDeck.value = null
      qErr.value = String(r?.error || '读不到这一卷的问题')
    } else {
      qDeck.value = {
        deck: String(r.deck || b.deck),
        parsed: r.parsed || {},
        answers: r.answers || {},
        approvedAt: String(r.approvedAt || ''),
        voidedAt: String(r.voidedAt || ''),
        audits: r.audits || {},
      }
      inlineAnswers.value = JSON.parse(JSON.stringify(r.answers || {}))
      const texts: Record<string, string> = {}
      for (const [id, a] of Object.entries(inlineAnswers.value)) {
        if (a && (a.kind === 'amend' || a.kind === 'askback') && a.text) texts[id] = String(a.text)
      }
      inlineText.value = texts
      inlineErr.value = ''
      inlineNotice.value = ''
      inlineApproveAsk.value = false
      // 已批准卷：读一下锁定书是否存在（只读）。存在就把“打开锁定书”直接摆出来。
      lockExists.value = false
      lockPath.value = ''
      lockText.value = ''
      lockOpen.value = false
      lockMsg.value = ''
      lockErr.value = ''
      if (b.approved || r.approvedAt) {
        try {
          const rd: any = await (window as any).tegula?.questionnaireReadLock?.(b.deck)
          if (rd && rd.exists && rd.text) {
            lockExists.value = true
            lockPath.value = String(rd.path || '')
            lockText.value = String(rd.text || '')
          }
        } catch { /* 锁书读不到不挡答题 */ }
      }
    }
  } catch (e: any) {
    qDeck.value = null
    qErr.value = '读不到这一卷的问题：' + (e?.message || e)
  } finally {
    qLoading.value = false
  }
}

function openQuestions(): void {
  emit('open-questions', deckBrief.value?.deck || '')
}

/** 下一步“在页内作答”：切到问卷页签、滚到问题卡并聚焦第一个可操作项，不把人送走。 */
function focusInlineQuestions(): void {
  tab.value = 'questions'
  void nextTick(() => {
    const card = document.querySelector('[data-planning-questions]') as HTMLElement | null
    if (!card) return
    card.scrollIntoView({ block: 'start', behavior: 'smooth' })
    const first = card.querySelector('.plp-q:not(.is-readonly) .plp-q-text, .plp-q:not(.is-readonly) .plp-opt') as HTMLElement | null
    if (first) window.setTimeout(() => { try { first.focus() } catch { /* 聚焦失败不挡答题 */ } }, 260)
  })
}

/** 选项即存：和问卷弹窗同一个答案格式 `{kind:'pick',k}`。 */
function pickOption(id: string, k: string): void {
  if (inlineReadonly.value || inlineBusy.value) return
  inlineAnswers.value[id] = { kind: 'pick', k }
  delete inlineText.value[id]
  void saveInline()
}

function markInline(id: string, kind: 'skip' | 'reject' | 'self'): void {
  if (inlineReadonly.value || inlineBusy.value) return
  inlineAnswers.value[id] = { kind }
  delete inlineText.value[id]
  void saveInline()
}

function resetInline(id: string): void {
  if (inlineReadonly.value || inlineBusy.value) return
  delete inlineAnswers.value[id]
  delete inlineText.value[id]
  void saveInline()
}

function hasText(id: string): boolean {
  return !!String(inlineText.value[id] || '').trim()
}

/** 选项不合适时写一句：记下用 amend，反问用 askback；都是问卷已有的答案类型。 */
function saveText(id: string, kind: 'amend' | 'askback'): void {
  if (inlineReadonly.value || inlineBusy.value) return
  const text = String(inlineText.value[id] || '').trim()
  if (!text) { inlineErr.value = '先写一句再保存'; return }
  inlineAnswers.value[id] = { kind, text }
  void saveInline()
}

function startVoid(id: string): void {
  // 作废是“对旧答案的处置”，已批准卷也要允许；只挡并发操作。
  if (inlineBusy.value) return
  voidAsk.value = { id, text: '' }
  scrollToQuestion(id)
}

async function commitVoid(): Promise<void> {
  const v = voidAsk.value
  const d = qDeck.value
  if (!v || !d) return
  const text = String(v.text || '').trim()
  if (!text) { inlineErr.value = '作废要写原因：三个月后只有这句能解释'; return }
  // 已批准卷的单题作废必须走主进程：它同时把“出处相同”的决策卡撤下。
  // 直接 saveAnswers 只会改答案文件，决策卡还立着 —— 那就是两份真相。
  if (deckBrief.value?.approved) {
    inlineBusy.value = true
    inlineErr.value = ''
    try {
      const r: any = await (window as any).tegula?.questionnaireVoidAnswer?.(d.deck, v.id, text)
      if (!r || r.ok === false) { inlineErr.value = String(r?.error || '作废失败'); return }
      voidAsk.value = null
      await loadDeckQuestions()
      inlineNotice.value = `已作废 ${v.id}${Number(r.revoked || 0) ? `，连带撤下 ${r.revoked} 张决策卡` : ''}`
      await load()
    } catch (e: any) {
      inlineErr.value = '作废失败：' + (e?.message || e)
    } finally {
      inlineBusy.value = false
    }
    return
  }
  inlineAnswers.value[v.id] = { kind: 'void', text }
  voidAsk.value = null
  void saveInline()
}

function startAudit(id: string): void {
  // 审计本来就只对“已批准卷”开放 —— 别再被 inlineReadonly 挡回去（2026-12-11 真 bug：
  // 按钮显示了，点了没反应，用户以为功能不存在）。
  if (inlineBusy.value) return
  tab.value = 'questions'
  auditAsk.value = { id, evidence: '' }
  scrollToQuestion(id)
}

/** 把某一题的审计/作废输入框滚进视线（页签可能刚切过来，等一帧）。 */
function scrollToQuestion(id: string): void {
  void nextTick(() => {
    const el = document.querySelector('[data-q-id="' + id + '"] .plp-void-ask') as HTMLElement | null
    if (el) el.scrollIntoView({ block: 'center', behavior: 'smooth' })
  })
}

async function commitAudit(verdict: 'ok' | 'refuted'): Promise<void> {
  const v = auditAsk.value
  const d = qDeck.value
  if (!v || !d || inlineBusy.value) return
  const evidence = String(v.evidence || '').trim()
  if (!evidence) { inlineErr.value = '审计要写证据：没证据的结论不算审计'; return }
  inlineBusy.value = true
  inlineErr.value = ''
  try {
    const r: any = await (window as any).tegula?.questionnaireAudit?.(d.deck, v.id, verdict, evidence)
    if (!r || r.ok === false) { inlineErr.value = String(r?.error || '审计失败'); return }
    auditAsk.value = null
    // 重读这一卷的审计结果（只刷新问卷块；不改总览）。
    await loadDeckQuestions()
    inlineNotice.value = `已审计 ${v.id}：${verdict === 'ok' ? '成立' : '推翻'}`
  } catch (e: any) {
    inlineErr.value = '审计失败：' + (e?.message || e)
  } finally {
    inlineBusy.value = false
  }
}

function askVoidDeck(): void {
  if (voidDeckBusy.value) return
  voidDeckReason.value = ''
  voidDeckAsk.value = true
  void nextTick(() => {
    const el = document.querySelector('[data-planning-void-deck]') as HTMLElement | null
    if (el) el.scrollIntoView({ block: 'center', behavior: 'smooth' })
  })
}

async function commitVoidDeck(): Promise<void> {
  const d = qDeck.value
  if (!d || voidDeckBusy.value) return
  const why = voidDeckReason.value.trim()
  if (!why) { inlineErr.value = '作废整卷要写原因：三个月后只有这句能解释'; return }
  voidDeckBusy.value = true
  inlineErr.value = ''
  try {
    const r: any = await (window as any).tegula?.questionnaireVoidDeck?.(d.deck, why)
    if (!r || r.ok === false) { inlineErr.value = String(r?.error || '作废失败'); return }
    voidDeckAsk.value = false
    inlineNotice.value = `这一卷已作废${Number(r.revoked || 0) ? `，连带撤下 ${r.revoked} 张决策卡` : ''}`
    selectedDeck.value = ''
    await load()
  } catch (e: any) {
    inlineErr.value = '作废失败：' + (e?.message || e)
  } finally {
    voidDeckBusy.value = false
  }
}

/** 导出当前卷答卷（前端生成 Markdown，不调主进程、不写盘）。 */
function exportAnswers(): void {
  const d = qDeck.value
  if (!d) return
  const lines = [`# ${d.parsed?.title || d.deck} · 答卷`, '']
  for (const q of d.parsed?.questions || []) {
    const a = inlineAnswers.value[q.id]
    lines.push(`## ${q.id} ${q.ask || q.nav || ''}`)
    if (!a) lines.push('- 未答')
    else if (a.kind === 'pick') {
      const opt = (q.options || []).find((o: any) => o.k === a.k)
      lines.push(`- 已选 ${a.k}${opt ? '：' + String(opt.t || '') : ''}`)
    } else if (a.kind === 'amend') lines.push('- 你的说法：' + String(a.text || ''))
    else if (a.kind === 'askback') lines.push('- 反问：' + String(a.text || ''))
    else if (a.kind === 'void') lines.push('- 已作废：' + String(a.text || ''))
    else lines.push('- ' + inlineState(q.id))
    lines.push('')
  }
  const blob = new Blob([lines.join('\n')], { type: 'text/markdown;charset=utf-8' })
  const a = document.createElement('a')
  a.href = URL.createObjectURL(blob)
  a.download = '答卷-' + d.deck + '.md'
  a.click()
  window.setTimeout(() => URL.revokeObjectURL(a.href), 2000)
  inlineNotice.value = '答卷已导出 Markdown'
}

/** 已批准卷生成“需求锁定书”（只写 questionnaires/locks/，不建任务/决策）。 */
async function lockDeck(): Promise<void> {
  const d = qDeck.value
  if (!d || lockBusy.value) return
  if (!deckBrief.value?.approved) { inlineErr.value = '这一卷还没批准，不能生成锁定书'; return }
  lockBusy.value = true
  lockErr.value = ''
  lockMsg.value = ''
  try {
    const r: any = await (window as any).tegula?.questionnaireLock?.(d.deck)
    if (!r || r.ok === false) { lockErr.value = String(r?.error || '生成锁定书失败'); return }
    const rd: any = await (window as any).tegula?.questionnaireReadLock?.(d.deck)
    lockPath.value = String((rd && rd.path) || r.path || '')
    lockText.value = String((rd && rd.text) || '')
    lockExists.value = !!(rd && rd.exists) || !!lockText.value
    lockMsg.value = `锁定书已生成${Number(r.locked || 0) ? `，锁 ${r.locked} 条` : ''}${Number(r.askbacks || 0) ? `，${r.askbacks} 条反问待解` : ''}`
    lockOpen.value = true
    // 生成结果在页脚，滚过去让用户当场看到“锁了什么 / 还差什么”。
    void nextTick(() => {
      const el = document.querySelector('[data-planning-lock-msg]') as HTMLElement | null
      if (el) el.scrollIntoView({ block: 'center', behavior: 'smooth' })
    })
  } catch (e: any) {
    lockErr.value = '生成锁定书失败：' + (e?.message || e)
  } finally {
    lockBusy.value = false
  }
}

async function saveInline(): Promise<void> {
  const d = qDeck.value
  if (!d || inlineBusy.value) return
  inlineBusy.value = true
  inlineErr.value = ''
  inlineNotice.value = ''
  try {
    // Vue 响应式代理不能过 contextBridge（本项目已栽过）：必须转成普通对象。
    const plain = JSON.parse(JSON.stringify(inlineAnswers.value))
    const r: any = await (window as any).tegula?.questionnaireSaveAnswers?.(d.deck, plain)
    if (!r || r.ok === false) {
      inlineErr.value = String(r?.error || '草稿没存上')
      return
    }
    d.answers = plain
    inlineNotice.value = '草稿已保存'
    // 存完刷新总览：待答/未决和“下一步”要跟着变，不能只改输入框。
    await load()
    inlineNotice.value = '草稿已保存'
  } catch (e: any) {
    inlineErr.value = '草稿没存上：' + (e?.message || e)
  } finally {
    inlineBusy.value = false
  }
}

/** 下一步“提交这一卷”：先把确认条滚进视线，不直接落决策。 */
function askApproveInline(): void {
  if (inlineReadonly.value || inlineBusy.value) return
  inlineApproveAsk.value = true
  void nextTick(() => {
    const el = document.querySelector('[data-planning-questions] .plp-approve-ask') as HTMLElement | null
    if (el) el.scrollIntoView({ block: 'center', behavior: 'smooth' })
  })
}

async function approveInline(): Promise<void> {
  const d = qDeck.value
  if (!d || inlineBusy.value) return
  inlineBusy.value = true
  inlineErr.value = ''
  inlineNotice.value = ''
  try {
    const r: any = await (window as any).tegula?.questionnaireApprove?.(d.deck)
    if (!r || r.ok === false) {
      inlineErr.value = String(r?.error || '提交失败')
      return
    }
    inlineApproveAsk.value = false
    const n = Number(r.cards || 0)
    const ex = Number(r.existed || 0)
    inlineNotice.value = n ? `已提交：新建 ${n} 张决策卡${ex ? `，${ex} 张已存在` : ''}` : `已提交：${ex} 张决策卡都已存在`
    // 停在刚批准的卷上，别一提交就被“优先未答完的卷”带走到别的卷。
    selectedDeck.value = d.deck
    await load()
    inlineNotice.value = '已提交'
  } catch (e: any) {
    inlineErr.value = '提交失败：' + (e?.message || e)
  } finally {
    inlineBusy.value = false
  }
}

function stateText(s: string): string {
  return s === 'green' ? '绿' : s === 'red' ? '红' : s === 'unknown' ? '未跑' : '人工'
}

async function load(): Promise<void> {
  const pid = String(props.project || '').trim()
  if (!pid) { overview.value = null; error.value = ''; return }
  loading.value = true
  error.value = ''
  void loadIbisList()
  try {
    const r: any = await (window as any).tegula?.planningOverview?.(pid)
    if (!r || r.ok === false) {
      overview.value = null
      error.value = String(r?.error || '读不到规划状态')
    } else {
      overview.value = r as Overview
      fillReqForm()
      fillAccEvidence()
    }
  } catch (e: any) {
    overview.value = null
    error.value = '读不到规划状态：' + (e?.message || e)
  } finally {
    loading.value = false
  }
}

/** 需求的前置闸：没有需求 / 需求未就绪时，出题和生成规划都不许开始。 */
function requirementBlock(): string {
  const r = overview.value?.requirements
  if (!r || !r.exists) return '还没有需求文件：先到“需求”页签写成功标准 / 最小成品，再让 DSH 出题或生成规划'
  if (!r.ready) {
    const missing = (r.missingSections || []).join(' / ')
    const issue = (r.issues || [])[0] || ''
    return '需求还没就绪：先补完需求' + (missing ? '（缺节：' + missing + '）' : (issue ? '（' + issue + '）' : '')) + '，再让 DSH 出题或生成规划'
  }
  return ''
}

function focusRequirements(): void {
  tab.value = 'requirements'
  void nextTick(() => {
    const el = document.querySelector('[data-planning-req-form]') as HTMLElement | null
    if (el && typeof el.scrollIntoView === 'function') el.scrollIntoView({ block: 'center' })
  })
}

function askDsh(): void {
  const pid = String(props.project || '').trim()
  if (!pid || dispatching.value) return
  const reqBlock = requirementBlock()
  if (reqBlock) {
    emit('notify', reqBlock, 'error')
    focusRequirements()
    return
  }
  if (overview.value?.soft?.exists && !overview.value.soft.reviewed) {
    emit('notify', '模型题还没复核：先在下面点“标记模型题已复核”', 'error')
    return
  }
  dispatching.value = true
  // 派单/打开会话由 App 层做；这里只把“为哪个项目规划”交出去。
  emit('dispatch-plan', { id: pid, name: props.projectName, mode: 'asks' })
  window.setTimeout(() => { dispatching.value = false }, 1200)
}

function openRepo(): void {
  const repo = infoRepo.value
  if (repo) void openFile(repo)
}

function projectSearch(): void {
  const pid = String(props.project || '').trim()
  if (pid) emit('open-search', pid)
}

function generatePlan(): void {
  const pid = String(props.project || '').trim()
  if (!pid || generatingPlan.value) return
  const reqBlock = requirementBlock()
  if (reqBlock) {
    emit('notify', reqBlock, 'error')
    focusRequirements()
    return
  }
  // 2026-12-16（卡 1c244cc2）：本轮问答没走完，artifact 派单入口先挡住（不只等批准闸）。
  const qaBlock = roundQaBlocked.value
  if (qaBlock) {
    emit('notify', qaBlock, 'error')
    return
  }
  generatingPlan.value = true
  // 2026-12-13：同一个派单事件 + 同一个弹窗（artifact 模式），不再另开一条直发。
  emit('dispatch-plan', { id: pid, name: props.projectName, mode: 'artifact' })
  window.setTimeout(() => { generatingPlan.value = false }, 1200)
}

/**
 * 批准后建“当前施工卡”（2026-12-15 · 卡 7703adbd / 9325211a）。
 *
 * 判定全在数据层（`createCurrentTask`）：没批准 / 没下一步 → 拒；已有未结卡 → 原样返回那张。
 * 界面只负责显示结果，不自己判断能不能开工 —— 否则又会出现“界面能点、数据层不认”。
 */
async function createCurrent(): Promise<void> {
  const pid = String(props.project || '').trim()
  if (!pid || creatingCurrent.value) return
  creatingCurrent.value = true
  currentMsg.value = ''
  try {
    const r: any = await (window as any).tegula?.planningCurrentTaskCreate?.(pid)
    if (!r || r.ok === false) {
      currentMsg.value = String(r?.error || '没建出施工卡')
      emit('notify', currentMsg.value, 'error')
    } else {
      currentMsg.value = r.existed ? `已有当前施工卡：${r.id}` : `已建当前施工卡：${r.id}`
      emit('notify', r.existed ? '这个项目已有一张当前施工卡' : '已建当前施工卡', 'success')
      await load()
    }
  } catch (e: any) {
    currentMsg.value = '建卡失败：' + (e?.message || e)
    emit('notify', currentMsg.value, 'error')
  } finally {
    creatingCurrent.value = false
  }
}

/** 2026-12-16（用户：批准无确认、看不到全文、批准后无撤回）：
 *  规划是文档。先打开应用内全文阅读器，批准 / 撤回都在全文里二次确认。 */
async function openPlanReader(): Promise<void> {
  const pid = String(props.project || '').trim()
  if (!pid || planReaderLoading.value) return
  if (!overview.value?.plan?.exists) {
    emit('notify', '还没有规划产物可读', 'error')
    return
  }
  planReaderOpen.value = true
  planReaderLoading.value = true
  planReaderErr.value = ''
  planReaderText.value = ''
  planApproveErr.value = ''
  planReaderNotice.value = ''
  planReaderConfirm.value = ''
  planWithdrawAsk.value = false
  void nextTick(() => {
    const el = document.querySelector('[data-plan-reader]') as HTMLElement | null
    if (el) { try { el.focus() } catch { /* 聚焦失败不挡阅读 */ } }
  })
  try {
    const r: any = await (window as any).tegula?.planningReadArtifact?.(pid)
    if (!r || r.ok === false) {
      planReaderErr.value = String(r?.error || '读不到规划全文')
      return
    }
    planReaderText.value = String(r.text || '')
  } catch (e: any) {
    planReaderErr.value = '读不到规划全文：' + (e?.message || e)
  } finally {
    planReaderLoading.value = false
  }
}

function closePlanReader(): void {
  planReaderOpen.value = false
  planReaderLoading.value = false
  planReaderErr.value = ''
  planReaderConfirm.value = ''
  planReaderNotice.value = ''
  planApproveErr.value = ''
}

function askReaderApprove(): void {
  const p = overview.value?.plan
  if (!p?.exists || p.approved || p.rejected || planApproveBlocked.value) return
  planApproveErr.value = ''
  planReaderNotice.value = ''
  planReaderConfirm.value = 'approve'
}

function askReaderWithdraw(): void {
  const p = overview.value?.plan
  if (!p?.approved || planWithdrawBlocked.value) return
  planApproveErr.value = ''
  planReaderNotice.value = ''
  planReaderConfirm.value = 'withdraw'
}

function askPlanWithdraw(): void {
  const p = overview.value?.plan
  if (!p?.exists || !p.approved) return
  planApproveErr.value = ''
  planReaderNotice.value = ''
  planReaderConfirm.value = ''
  if (planWithdrawBlocked.value) {
    planApproveErr.value = planWithdrawBlocked.value
    emit('notify', planWithdrawBlocked.value, 'error')
    return
  }
  planWithdrawAsk.value = true
}

function onPlanReaderKey(e: KeyboardEvent): void {
  if (e.key === 'Escape' && planReaderOpen.value) {
    e.preventDefault()
    closePlanReader()
  }
}
onMounted(() => { window.addEventListener('keydown', onPlanReaderKey) })
onBeforeUnmount(() => { window.removeEventListener('keydown', onPlanReaderKey) })

async function approvePlan(): Promise<void> {
  const pid = String(props.project || '').trim()
  if (!pid || approving.value) return
  approving.value = true
  planApproveErr.value = ''
  try {
    const r: any = await (window as any).tegula?.planningApprove?.(pid)
    if (!r || r.ok === false) {
      const msg = String(r?.error || '批准失败')
      planApproveErr.value = msg
      emit('notify', msg, 'error')
    } else {
      planReaderConfirm.value = ''
      planWithdrawAsk.value = false
      emit('notify', '规划已批准', 'success')
      await load()
      if (planReaderOpen.value) planReaderNotice.value = '已批准。全文还在眼前；可随时点“撤回批准”。'
    }
  } catch (e: any) {
    const msg = '批准失败：' + (e?.message || e)
    planApproveErr.value = msg
    emit('notify', msg, 'error')
  } finally {
    approving.value = false
  }
}

async function withdrawPlan(): Promise<void> {
  const pid = String(props.project || '').trim()
  if (!pid || withdrawing.value) return
  if (planWithdrawBlocked.value) {
    planApproveErr.value = planWithdrawBlocked.value
    emit('notify', planWithdrawBlocked.value, 'error')
    return
  }
  withdrawing.value = true
  planApproveErr.value = ''
  try {
    const r: any = await (window as any).tegula?.planningWithdraw?.(pid)
    if (!r || r.ok === false) {
      const msg = String(r?.error || '撤回批准失败')
      planApproveErr.value = msg
      emit('notify', msg, 'error')
    } else {
      planWithdrawAsk.value = false
      planReaderConfirm.value = ''
      emit('notify', '已撤回批准；规划回到待批准', 'success')
      await load()
      if (planReaderOpen.value) planReaderNotice.value = '已撤回批准；规划回到“待批准”。'
    }
  } catch (e: any) {
    const msg = '撤回批准失败：' + (e?.message || e)
    planApproveErr.value = msg
    emit('notify', msg, 'error')
  } finally {
    withdrawing.value = false
  }
}

/** 打开规划编辑：先在主进程读全文，不拿页面里被截断的 sections 冒充原文。 */
async function openPlanEdit(): Promise<void> {
  const pid = String(props.project || '').trim()
  if (!pid || planEditLoading.value) return
  planRejecting.value = false
  planEditMsg.value = ''
  planEditLoading.value = true
  try {
    const r: any = await (window as any).tegula?.planningReadArtifact?.(pid)
    if (!r || r.ok === false) {
      emit('notify', String(r?.error || '读不到规划全文'), 'error')
      return
    }
    planEditText.value = String(r.text || '')
    planEditing.value = true
  } catch (e: any) {
    emit('notify', '读规划失败：' + (e?.message || e), 'error')
  } finally {
    planEditLoading.value = false
  }
}

function togglePlanEdit(): void {
  if (planEditing.value) { planEditing.value = false; return }
  void openPlanEdit()
}

function closePlanEdit(): void {
  planEditing.value = false
  planEditMsg.value = ''
}

async function savePlanEdit(): Promise<void> {
  const pid = String(props.project || '').trim()
  if (!pid || planSaving.value) return
  if (!planEditText.value.trim()) {
    planEditMsg.value = '规划内容为空，没保存'
    return
  }
  planSaving.value = true
  planEditMsg.value = ''
  try {
    const r: any = await (window as any).tegula?.planningSaveArtifact?.(pid, planEditText.value)
    if (!r || r.ok === false) {
      planEditMsg.value = String(r?.error || '保存失败')
      emit('notify', planEditMsg.value, 'error')
    } else {
      planEditing.value = false
      emit('notify', '规划已保存；改过之后需要重新批准', 'success')
      await load()
    }
  } catch (e: any) {
    planEditMsg.value = '保存失败：' + (e?.message || e)
    emit('notify', planEditMsg.value, 'error')
  } finally {
    planSaving.value = false
  }
}

function togglePlanReject(): void {
  if (planRejecting.value) { planRejecting.value = false; return }
  planEditing.value = false
  planRejectReason.value = ''
  planRejectErr.value = ''
  planRejecting.value = true
}

function cancelPlanReject(): void {
  planRejecting.value = false
  planRejectErr.value = ''
}

async function submitPlanReject(): Promise<void> {
  const pid = String(props.project || '').trim()
  if (!pid || planRejectBusy.value) return
  const why = planRejectReason.value.trim()
  if (!why) {
    planRejectErr.value = '否决理由必填 — 下一份规划要知道哪里不行'
    return
  }
  planRejectBusy.value = true
  planRejectErr.value = ''
  try {
    const r: any = await (window as any).tegula?.planningReject?.(pid, why)
    if (!r || r.ok === false) {
      planRejectErr.value = String(r?.error || '否决失败')
      emit('notify', planRejectErr.value, 'error')
    } else {
      planRejecting.value = false
      emit('notify', '已否决规划', 'success')
      await load()
    }
  } catch (e: any) {
    planRejectErr.value = '否决失败：' + (e?.message || e)
    emit('notify', planRejectErr.value, 'error')
  } finally {
    planRejectBusy.value = false
  }
}

async function approveSoft(): Promise<void> {
  const pid = String(props.project || '').trim()
  if (!pid || approvingSoft.value) return
  approvingSoft.value = true
  try {
    const r: any = await (window as any).tegula?.planningApproveSoft?.(pid)
    if (!r || r.ok === false) {
      emit('notify', String(r?.error || '复核失败'), 'error')
    } else {
      emit('notify', '模型题已复核；可以出题了', 'success')
      await load()
    }
  } catch (e: any) {
    emit('notify', '复核失败：' + (e?.message || e), 'error')
  } finally {
    approvingSoft.value = false
  }
}

async function openPack(): Promise<void> {
  const p = overview.value?.pack?.path
  if (!p) { emit('notify', '还没有现状包 —— 先让 DSH 出题', 'error'); return }
  await openFile(p)
}

async function openFile(p: string): Promise<void> {
  if (!p) return
  try {
    const r: any = await (window as any).tegula?.openFile?.(p)
    if (r && r.ok === false) emit('notify', String(r.error || '打不开这个文件'), 'error')
  } catch (e: any) {
    emit('notify', '打不开这个文件：' + (e?.message || e), 'error')
  }
}

onMounted(load)
watch(() => props.project, () => {
  selectedDeck.value = ''
  planWithdrawAsk.value = false
  closePlanReader()
  void load()
})
// 卷换了就重读问答；读不到时只影响问答块，不拖垮整页。
watch(deckBrief, (b) => {
  if (b?.deck) void loadDeckQuestions()
  else { qDeck.value = null; qErr.value = '' }
}, { immediate: true })
</script>

<style scoped>
.pv-planning { padding: 4px 2px 26px; }
.plp-head { display: flex; align-items: flex-start; justify-content: space-between; gap: 12px; margin: 0 0 14px; flex-wrap: wrap; }
.plp-title h3 { margin: 0; font-size: 16px; color: var(--ui-foreground); }
.plp-sub { margin: 4px 0 0; font-size: 13px; color: var(--ui-muted-foreground); }
.plp-actions { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.plp-empty { padding: 24px 4px; font-size: 13px; color: var(--ui-muted-foreground); }
.plp-err { color: var(--ui-destructive); }
.plp-plan { margin-bottom: 12px; padding: 14px 16px; }
.plp-plan-head { display: flex; align-items: flex-start; justify-content: space-between; gap: 12px; }
.plp-plan-state { flex: none; padding: 2px 8px; border-radius: 6px; font-size: 11.5px; font-weight: 600; }
.plp-plan-state.is-approved { background: var(--ui-success); color: var(--ui-success-foreground); }
.plp-plan-state.is-pending { background: var(--ui-warning); color: var(--ui-warning-foreground); }
.plp-plan-state.is-rejected { background: var(--ui-destructive); color: var(--ui-destructive-foreground); }
.plp-plan-state.is-none { background: var(--ui-accent); color: var(--ui-muted-foreground); }
.plp-plan-excerpt { margin-top: 8px; font-size: 12.5px; line-height: 1.65; color: var(--ui-muted-foreground); }
.plp-plan-actions { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; margin-top: 10px; }
/* 2026-12-16：规划产物可编辑 / 可否决（用户不是只能批准） */
.plp-plan-edit, .plp-plan-reject { margin-top: 10px; padding-top: 10px; border-top: 1px dashed var(--ui-border); display: flex; flex-direction: column; gap: 8px; }
.plp-plan-edit-ta { min-height: 320px; font-family: ui-monospace, Consolas, "Courier New", monospace; }
.plp-plan-rejected { margin-top: 10px; padding: 8px 10px; border: 1px solid var(--ui-destructive); border-radius: 8px; display: flex; flex-direction: column; gap: 8px; align-items: flex-start; }
/* 执行链（2026-12-15）：下一步 + 当前施工卡。批准后没有卡时这块就是页面上唯一该点的东西。
   ⚠ 前缀是 plp-run，不是 plp-next —— 页头“下一步”卡已经占了后者（新块不许复用旧 class）。 */
.plp-run { margin-top: 10px; padding: 10px 12px; border: 1px solid var(--ui-border); border-radius: 8px; background: var(--ui-accent); }
.plp-run-h { font-size: 12.5px; font-weight: 600; margin-bottom: 6px; }
.plp-run-list { display: flex; flex-direction: column; gap: 4px; }
.plp-run-item { font-size: 13px; line-height: 1.6; color: var(--ui-foreground); }
.plp-run-empty { font-size: 12.5px; line-height: 1.6; color: var(--ui-warning-foreground); }
.plp-run-cur { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; margin-top: 8px; font-size: 12.5px; }
.plp-run-actions { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; margin-top: 8px; }
.plp-run-actions .plp-muted { font-size: 12px; line-height: 1.55; max-width: 620px; }
.plp-run-msg { margin-top: 6px; font-size: 12.5px; line-height: 1.6; color: var(--ui-foreground); }
/* 需求块里的未决问题（问题池，2026-12-15） */
.plp-req-qs { margin-top: 8px; padding-top: 8px; border-top: 1px dashed var(--ui-border); display: flex; flex-direction: column; gap: 4px; }
.plp-req-qs-h { font-size: 12px; font-weight: 600; color: var(--ui-muted-foreground); }
.plp-req-q { display: flex; gap: 8px; align-items: baseline; font-size: 12.5px; line-height: 1.6; }
.plp-req-id { flex: none; font-family: ui-monospace, Consolas, monospace; font-size: 11.5px; color: var(--ui-primary); }
.plp-req-text { flex: 1 1 auto; min-width: 0; color: var(--ui-foreground); }
.plp-soft {
  display: flex; align-items: center; gap: 8px; flex-wrap: wrap;
  margin-top: 8px; padding-top: 8px; border-top: 1px dashed var(--ui-border);
}
.plp-soft-badge { padding: 1px 7px; border-radius: 6px; font-size: 11.5px; font-weight: 600; }
.plp-soft-badge.is-ok { background: var(--ui-success); color: var(--ui-success-foreground); }
.plp-soft-badge.is-wait { background: var(--ui-warning); color: var(--ui-warning-foreground); }
.plp-soft-err { margin-top: 4px; font-size: 12px; color: var(--ui-destructive); }
.plp-converge { color: var(--ui-muted-foreground); font-size: 12px !important; }
.plp-search {
  width: 100%; margin-top: 6px; padding: 5px 8px; border: 1px solid var(--ui-border);
  border-radius: 7px; background: var(--ui-card); color: var(--ui-foreground); font: inherit; font-size: 12.5px;
}
.plp-exc-list { margin-top: 6px; display: flex; flex-direction: column; gap: 5px; max-height: 240px; overflow: auto; }
.plp-exc { display: flex; flex-direction: column; gap: 1px; padding: 5px 7px; border-radius: 6px; background: var(--ui-accent); }
.plp-exc-cat { font-size: 10.5px; color: var(--ui-muted-foreground); }
.plp-exc-what { font-size: 12px; color: var(--ui-foreground); }
.plp-exc-why { font-size: 11.5px; line-height: 1.5; color: var(--ui-muted-foreground); }
.plp-dec-go { flex: none; margin-left: auto; }
/* 2026-12-11：讨论化 —— 一条下一步 + 问答内联。 */
.plp-next {
  display: flex; align-items: center; gap: 12px; flex-wrap: wrap;
  margin: 0 0 12px; padding: 12px 16px;
  border: 1px solid var(--ui-primary); border-radius: 10px; background: var(--ui-card);
}
.plp-next-label { flex: none; font-size: 12px; font-weight: 700; color: var(--ui-primary); }
.plp-next-body { flex: 1 1 280px; min-width: 0; display: flex; flex-direction: column; gap: 4px; }
.plp-next-body b { font-size: 14px; color: var(--ui-foreground); }
.plp-next-body span { font-size: 12px; line-height: 1.5; color: var(--ui-muted-foreground); }
.plp-questions { margin-bottom: 12px; }
.plp-questions-head { display: flex; align-items: baseline; justify-content: space-between; gap: 8px; flex-wrap: wrap; margin-bottom: 8px; }
.plp-q-list { display: flex; flex-direction: column; }
.plp-q { padding: 12px 0; }
.plp-q + .plp-q { border-top: 1px solid var(--ui-border); }
.plp-q-head { display: flex; align-items: baseline; gap: 8px; flex-wrap: wrap; }
.plp-q-num { flex: none; font-size: 12px; color: var(--ui-muted-foreground); font-variant-numeric: tabular-nums; }
.plp-q-ask { flex: 1 1 300px; min-width: 0; font-size: 13px; line-height: 1.6; font-weight: 600; color: var(--ui-foreground); }
.plp-q-state { flex: none; padding: 4px 8px; border: 1px solid var(--ui-border); border-radius: 999px; font-size: 12px; line-height: 1; color: var(--ui-muted-foreground); }
.plp-q-state.is-open { color: var(--ui-warning); border-color: var(--ui-warning); }
.plp-q-meta { margin: 4px 0 0 24px; font-size: 12px; line-height: 1.6; color: var(--ui-muted-foreground); }
.plp-q-options { display: flex; flex-direction: column; gap: 4px; margin: 8px 0 0 24px; }
.plp-opt {
  display: flex; align-items: flex-start; gap: 8px; text-align: left;
  padding: 8px 10px; border: 1px solid var(--ui-border); border-radius: 8px;
  background: var(--ui-card); color: var(--ui-foreground); font: inherit; cursor: pointer;
}
.plp-opt:hover { background: var(--ui-accent); }
.plp-opt.on { border-color: var(--ui-primary); box-shadow: inset 3px 0 0 var(--ui-primary); }
.plp-opt:disabled { cursor: default; opacity: .8; }
.plp-opt-k {
  flex: none; width: 20px; height: 20px; border-radius: 4px;
  display: inline-flex; align-items: center; justify-content: center;
  background: var(--ui-accent); font-size: 12px; font-weight: 700;
}
.plp-opt-body { display: flex; flex-direction: column; gap: 4px; min-width: 0; }
.plp-opt-t { font-size: 13px; line-height: 1.5; }
.plp-opt-d { font-size: 12px; line-height: 1.5; color: var(--ui-muted-foreground); }
.plp-q-answer { margin: 8px 0 0 24px; padding: 6px 8px; border-radius: 6px; background: var(--ui-accent); font-size: 12px; line-height: 1.6; color: var(--ui-foreground); }
.plp-q-textrow { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; margin: 8px 0 0 24px; }
.plp-q-text { flex: 1 1 260px; min-width: 0; padding: 6px 8px; border: 1px solid var(--ui-border); border-radius: 6px; background: var(--ui-card); color: var(--ui-foreground); font: inherit; font-size: 13px; }
.plp-q-actions { display: flex; align-items: center; gap: 4px; flex-wrap: wrap; margin: 4px 0 0 24px; }
.plp-parked { margin-top: 8px; padding: 8px 12px; border-radius: 8px; background: var(--ui-accent); font-size: 12px; line-height: 1.6; color: var(--ui-muted-foreground); }
.plp-parked span { margin-right: 8px; }
.plp-q-footer { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; margin-top: 12px; padding-top: 12px; border-top: 1px solid var(--ui-border); font-size: 12px; }
.plp-q-spacer { flex: 1 1 auto; }
.plp-q-err { color: var(--ui-destructive); font-size: 12px; }
.plp-q-ok { color: var(--ui-success); font-size: 12px; }
.plp-approve-ask { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; margin-top: 8px; padding: 8px 12px; border: 1px solid var(--ui-warning); border-radius: 8px; background: var(--ui-accent); font-size: 12px; line-height: 1.6; }
.plp-void-ask { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; margin: 8px 0 0 24px; padding: 8px 12px; border: 1px solid var(--ui-warning); border-radius: 8px; background: var(--ui-accent); font-size: 12px; line-height: 1.6; }
.plp-void-ask .plp-q-text { flex: 1 1 260px; }
.plp-lock-msg { margin-top: 4px; font-size: 12px; line-height: 1.6; color: var(--ui-success); }
.plp-lock-msg.is-err { color: var(--ui-destructive); }
.plp-lock-preview { margin-top: 8px; font-size: 12px; line-height: 1.6; }
.plp-lock-preview summary { cursor: pointer; color: var(--ui-muted-foreground); }
.plp-lock-preview pre { margin: 8px 0 0; padding: 12px; max-height: 240px; overflow: auto; border: 1px solid var(--ui-border); border-radius: 8px; background: var(--ui-muted); white-space: pre-wrap; word-break: break-word; font-size: 12px; line-height: 1.6; }
.plp-readonly { padding: 8px 12px; border-radius: 8px; background: var(--ui-accent); color: var(--ui-muted-foreground); font-size: 12px; line-height: 1.6; }
.plp-pack-excerpt {
  margin-top: 8px; padding: 8px 12px; border-left: 3px solid var(--ui-border);
  background: var(--ui-accent); border-radius: 4px;
  font-size: 12px; line-height: 1.65; color: var(--ui-muted-foreground);
}
.plp-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px; }
.plp-card { padding: 14px 16px; }
.plp-card-h { margin-bottom: 8px; font-size: 13px; font-weight: 700; color: var(--ui-foreground); }
.plp-line { font-size: 13px; line-height: 1.7; color: var(--ui-foreground); }
.plp-line b { font-size: 15px; }
.plp-muted { color: var(--ui-muted-foreground); }
.plp-note { margin-top: 6px; font-size: 12px; line-height: 1.6; color: var(--ui-muted-foreground); }
.plp-chips { display: flex; flex-wrap: wrap; gap: 4px; margin-top: 6px; }
.plp-chip { padding: 1px 6px; border-radius: 6px; background: var(--ui-accent); color: var(--ui-muted-foreground); font-size: 11.5px; }
.plp-list { margin-top: 6px; display: flex; flex-direction: column; gap: 3px; }
.plp-dec { display: flex; align-items: center; gap: 6px; min-width: 0; font-size: 12.5px; color: var(--ui-foreground); }
.plp-dec-id { flex: none; font-family: var(--ui-font-mono, monospace); font-size: 10.5px; color: var(--ui-muted-foreground); }
.plp-dec-title { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.plp-state { flex: none; padding: 0 5px; border-radius: 5px; font-size: 10.5px; font-weight: 600; }
.plp-state.is-green { background: var(--ui-success); color: var(--ui-success-foreground); }
.plp-state.is-red { background: var(--ui-destructive); color: var(--ui-destructive-foreground); }
.plp-state.is-manual, .plp-state.is-unknown, .plp-state.is-none { background: var(--ui-accent); color: var(--ui-muted-foreground); }
.plp-state.is-doing { background: var(--ui-primary); color: var(--ui-primary-foreground); }
.plp-state.is-done { background: var(--ui-success); color: var(--ui-success-foreground); }
.plp-state.is-review { background: var(--ui-warning); color: var(--ui-warning-foreground); }
.plp-state.is-todo { background: var(--ui-accent); color: var(--ui-foreground); }
.plp-state.is-reject { background: var(--ui-destructive); color: var(--ui-destructive-foreground); }
.plp-foot { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; margin-top: 14px; }

/* ── 完整规划页（2026-12-11）：项目档案 / 页签 / 任务表 / 计划正文 ── */
.plp-project {
  display: flex; align-items: flex-start; justify-content: space-between; gap: 12px; flex-wrap: wrap;
  margin: 0 0 12px; padding: 12px 14px; border: 1px solid var(--ui-border); border-radius: 10px;
  background: var(--ui-card);
}
.plp-project-main { display: flex; flex-direction: column; gap: 4px; min-width: 0; flex: 1 1 420px; }
.plp-project-name { font-size: 15px; color: var(--ui-foreground); }
.plp-project-note { font-size: 12.5px; line-height: 1.6; color: var(--ui-muted-foreground); }
.plp-project-meta { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
.plp-chip-wide { max-width: 480px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.plp-tabs { display: flex; align-items: center; gap: 4px; flex-wrap: wrap; margin: 0 0 12px; border-bottom: 1px solid var(--ui-border); padding-bottom: 6px; }
.plp-tab {
  appearance: none; border: 1px solid transparent; background: transparent; color: var(--ui-muted-foreground);
  padding: 6px 12px; border-radius: 8px; font: inherit; font-size: 13px; cursor: pointer; min-height: 32px;
  display: inline-flex; align-items: center; gap: 6px;
}
.plp-tab:hover { background: var(--ui-accent); color: var(--ui-foreground); }
.plp-tab:focus-visible { outline: 2px solid var(--ui-primary); outline-offset: 2px; }
.plp-tab.on { background: var(--ui-primary); color: var(--ui-primary-foreground); font-weight: 600; }
.plp-tab-n { font-size: 11px; line-height: 16px; padding: 0 6px; border-radius: 999px; background: var(--ui-accent); color: var(--ui-muted-foreground); }
.plp-tab.on .plp-tab-n { background: var(--ui-primary-foreground); color: var(--ui-primary); }
.plp-panel { padding-top: 2px; }
.plp-grid-3 { grid-template-columns: repeat(3, minmax(0, 1fr)); }
.plp-stat { display: flex; align-items: baseline; gap: 6px; margin: 4px 0; }
.plp-stat b { font-size: 26px; line-height: 1.1; color: var(--ui-foreground); }
.plp-stat span { font-size: 12px; color: var(--ui-muted-foreground); }
.plp-card-go { margin-top: 8px; }
.plp-overview-plan { margin-top: 12px; }
.plp-judge { margin-top: 12px; }
.plp-judge-row { display: flex; align-items: baseline; gap: 20px; flex-wrap: wrap; }
.plp-judge-n { font-size: 22px; line-height: 1.2; font-weight: 700; color: var(--ui-foreground); }
.plp-judge-n.is-good { color: var(--ui-success); }
.plp-judge-n.is-bad { color: var(--ui-destructive); }
.plp-judge-l { font-size: 12px; color: var(--ui-muted-foreground); }
.plp-judge-cands { margin-top: 8px; gap: 4px; }
.plp-judge-cand { display: flex; align-items: center; gap: 8px; min-width: 0; font-size: 13px; color: var(--ui-foreground); }
.plp-judge-crit {
  flex: 1 1 200px; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
  font-family: var(--ui-font-mono, monospace); font-size: 12px; color: var(--ui-muted-foreground);
}
.plp-task-row { cursor: pointer; padding: 5px 6px; border-radius: 6px; }
.plp-task-row:hover { background: var(--ui-accent); }
.plp-tasks-head { display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-wrap: wrap; margin-bottom: 8px; }
.plp-task-tabs { display: flex; gap: 4px; flex-wrap: wrap; }
.plp-task-tab {
  appearance: none; border: 1px solid var(--ui-border); background: var(--ui-card); color: var(--ui-muted-foreground);
  border-radius: 7px; padding: 4px 9px; font: inherit; font-size: 12px; cursor: pointer; min-height: 28px;
}
.plp-task-tab:hover { background: var(--ui-accent); }
.plp-task-tab.on { border-color: var(--ui-primary); color: var(--ui-primary); font-weight: 600; }
.plp-table-wrap { overflow: auto; max-height: 62vh; border: 1px solid var(--ui-border); border-radius: 8px; }
.plp-table { width: 100%; border-collapse: collapse; font-size: 12.5px; }
.plp-table th, .plp-table td { padding: 7px 10px; text-align: left; border-bottom: 1px solid var(--ui-border); vertical-align: top; }
.plp-table th { position: sticky; top: 0; background: var(--ui-card); color: var(--ui-muted-foreground); font-weight: 600; z-index: 1; }
.plp-table tbody tr:last-child td { border-bottom: 0; }
.plp-task-tr { cursor: pointer; }
.plp-task-tr:hover td { background: var(--ui-accent); }
.plp-t-title { max-width: 520px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.plp-t-tags { max-width: 220px; }
.plp-tag {
  display: inline-block; margin: 1px 3px 1px 0; padding: 0 5px; border-radius: 4px;
  background: var(--ui-accent); color: var(--ui-muted-foreground); font-size: 10.5px; line-height: 16px;
}
.plp-deckbar { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; margin: 0 0 10px; padding-bottom: 8px; border-bottom: 1px dashed var(--ui-border); }
.plp-deckbar-label { font-size: 12px; color: var(--ui-muted-foreground); }
.plp-deck {
  display: inline-flex; align-items: center; gap: 6px; min-height: 30px; max-width: 320px;
  border: 1px solid var(--ui-border); border-radius: 8px; background: var(--ui-card);
  color: var(--ui-foreground); padding: 4px 8px; font: inherit; font-size: 12px; cursor: pointer;
}
.plp-deck:hover { background: var(--ui-accent); }
.plp-deck.on { border-color: var(--ui-primary); box-shadow: inset 3px 0 0 var(--ui-primary); }
.plp-deck-name { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.plp-deck-state { flex: none; font-size: 11px; padding: 0 5px; border-radius: 999px; background: var(--ui-accent); color: var(--ui-muted-foreground); }
.plp-deck-state.is-approved { background: var(--ui-success); color: var(--ui-success-foreground); }
.plp-deck-state.is-void { background: var(--ui-destructive); color: var(--ui-destructive-foreground); }
.plp-approved-bar {
  display: flex; align-items: center; gap: 8px; flex-wrap: wrap;
  margin: 0 0 10px; padding: 8px 12px; border: 1px solid var(--ui-border); border-left: 3px solid var(--ui-success);
  background: var(--ui-accent); border-radius: 8px; font-size: 12px;
}
.plp-approved-tag { flex: none; font-size: 12px; font-weight: 700; color: var(--ui-success); }
.plp-approved-stat { font-size: 12px; color: var(--ui-muted-foreground); }
.plp-audit { margin: 0 0 10px; padding: 8px 12px; border: 1px solid var(--ui-border); border-radius: 8px; background: var(--ui-card); }
.plp-audit-row { display: flex; align-items: baseline; gap: 8px; flex-wrap: wrap; padding: 5px 0; border-bottom: 1px solid var(--ui-border); }
.plp-audit-row:last-of-type { border-bottom: 0; }
.plp-audit-id { flex: none; font-size: 11px; color: var(--ui-muted-foreground); font-family: var(--ui-font-mono, monospace); }
.plp-audit-ask { flex: 1 1 320px; min-width: 0; font-size: 12.5px; line-height: 1.5; color: var(--ui-foreground); }
.plp-audit-state { flex: none; font-size: 11.5px; padding: 1px 7px; border-radius: 999px; background: var(--ui-accent); color: var(--ui-muted-foreground); }
.plp-audit-state.is-ok { background: var(--ui-success); color: var(--ui-success-foreground); }
.plp-audit-state.is-bad { background: var(--ui-destructive); color: var(--ui-destructive-foreground); }
.plp-q-auditline { color: var(--ui-muted-foreground); font-size: 12px; }
.plp-plan-sections { margin-top: 10px; display: flex; flex-direction: column; gap: 6px; }
.plp-sec { border: 1px solid var(--ui-border); border-radius: 8px; padding: 8px 12px; background: var(--ui-card); }
.plp-sec-h { display: flex; align-items: baseline; gap: 8px; cursor: pointer; font-size: 13px; }
.plp-sec-h b { color: var(--ui-foreground); }
.plp-sec-body { margin-top: 6px; font-size: 12.5px; line-height: 1.7; color: var(--ui-muted-foreground); white-space: pre-wrap; word-break: break-word; }
.plp-plan-skeleton { margin-top: 12px; padding: 12px; border: 1px dashed var(--ui-border); border-radius: 8px; background: var(--ui-accent); }
.plp-skel-h { font-size: 13px; font-weight: 600; color: var(--ui-foreground); }
.plp-skel-grid { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 6px; margin-top: 8px; }
.plp-skel { display: flex; flex-direction: column; gap: 2px; padding: 7px 9px; border-radius: 6px; background: var(--ui-card); border: 1px solid var(--ui-border); }
.plp-skel b { font-size: 12.5px; color: var(--ui-foreground); }
.plp-skel span { font-size: 11px; color: var(--ui-muted-foreground); }

.plp-quick { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; padding: 6px 0 2px; }
.plp-quick .plp-muted { font-size: 11.5px; margin-left: 4px; }

/* 动态 / 资产（2026-12-11 项目工作台第二刀） */
.plp-act-list { display: flex; flex-direction: column; gap: 2px; }
.plp-act {
  display: flex; align-items: baseline; gap: 8px; min-height: 32px; padding: 5px 7px;
  border-radius: 6px; cursor: pointer;
}
.plp-act:hover, .plp-act:focus-visible { background: var(--ui-accent); outline: none; }
.plp-act:focus-visible { box-shadow: inset 0 0 0 2px var(--ui-primary); }
.plp-act-kind { flex: none; font-size: 11px; padding: 1px 6px; border-radius: 5px; background: var(--ui-accent); color: var(--ui-muted-foreground); }
.plp-act-kind.is-log { background: var(--ui-warning); color: var(--ui-warning-foreground); }
.plp-act-kind.is-card { background: var(--ui-primary); color: var(--ui-primary-foreground); }
.plp-act-kind.is-decision { background: var(--ui-success); color: var(--ui-success-foreground); }
.plp-act-title { flex: 1 1 320px; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 12.5px; color: var(--ui-foreground); }
.plp-act-meta { flex: none; font-size: 11.5px; color: var(--ui-muted-foreground); }
.plp-asset-list { display: flex; flex-direction: column; gap: 3px; }
.plp-asset { display: flex; align-items: center; gap: 8px; padding: 5px 6px; border-radius: 6px; }
.plp-asset:hover { background: var(--ui-accent); }
.plp-asset.is-missing { opacity: .62; }
.plp-asset-kind { flex: none; font-size: 11px; padding: 1px 6px; border-radius: 5px; background: var(--ui-accent); color: var(--ui-muted-foreground); }
.plp-asset-main { flex: 1 1 260px; min-width: 0; display: flex; flex-direction: column; gap: 1px; }
.plp-asset-main b { font-size: 12.5px; color: var(--ui-foreground); }
.plp-asset-main .plp-muted { font-size: 11px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.plp-asset-meta { flex: none; font-size: 11.5px; color: var(--ui-muted-foreground); }

/* IBIS 议题（2026-12-13 · S-01 第一版：列表，不做图） */
.plp-issues { display: flex; flex-direction: column; gap: 8px; }
.plp-issue { border-left: 2px solid var(--ui-border); padding: 2px 0 2px 8px; }
.plp-issue-h { display: flex; align-items: baseline; gap: 8px; flex-wrap: wrap; }
.plp-issue-h b { font-size: 13px; color: var(--ui-foreground); }
.plp-pos { margin: 4px 0 0 8px; }
.plp-pos-h { display: flex; align-items: baseline; gap: 8px; flex-wrap: wrap; }
.plp-pos-h b { font-size: 12.5px; color: var(--ui-foreground); }
.plp-arg { margin: 2px 0 0 8px; font-size: 12px; line-height: 1.55; color: var(--ui-muted-foreground); }
.plp-arg-tag { display: inline-block; margin-right: 6px; padding: 0 4px; border-radius: 4px; font-size: 10.5px; font-weight: 600; }
.plp-arg.is-pro .plp-arg-tag { background: var(--badge-ok-bg); color: var(--badge-ok-fg); }
.plp-arg.is-con .plp-arg-tag { background: var(--badge-revoked-bg); color: var(--badge-revoked-fg); }

/* S-03 项目管理模板（2026-12-13） */
.plp-template-list { display: flex; flex-direction: column; gap: 6px; }
.plp-template { display: flex; align-items: flex-start; gap: 8px; padding: 6px; border-radius: 6px; }
.plp-template:hover { background: var(--ui-accent); }
.plp-template-main { flex: 1 1 auto; min-width: 0; display: flex; flex-direction: column; gap: 2px; }
.plp-template-main b { font-size: 13px; color: var(--ui-foreground); }
.plp-template-main .plp-muted { font-size: 11.5px; }
.plp-template-sections { font-size: 11px; color: var(--ui-muted-foreground); opacity: .85; }

/* 需求写入口（2026-12-15 · 卡 72c9db7d 第四刀）：开工访谈表单 + 问题池 */
.plp-req-form { margin-top: 10px; padding-top: 10px; border-top: 1px dashed var(--ui-border); display: flex; flex-direction: column; gap: 8px; }
.plp-field { display: flex; flex-direction: column; gap: 4px; font-size: 12.5px; color: var(--ui-foreground); }
.plp-ta {
  width: 100%; box-sizing: border-box; padding: 6px 8px; border: 1px solid var(--ui-border);
  border-radius: 6px; background: var(--ui-card); color: var(--ui-foreground);
  font: inherit; font-size: 12.5px; line-height: 1.6; resize: vertical;
}
.plp-ta:focus-visible { outline: 2px solid var(--ui-primary); outline-offset: -1px; }
.plp-req-form-actions { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.plp-req-add { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; margin-top: 6px; }
.plp-req-add .plp-q-text { flex: 1 1 220px; min-width: 0; }

/* 交付物切片 / 风险与依赖（2026-12-15 · 卡 27d2327f） */
.plp-slices, .plp-risks, .plp-deviations { margin-top: 10px; padding-top: 10px; border-top: 1px dashed var(--ui-border); display: flex; flex-direction: column; gap: 8px; }
.plp-slice, .plp-risk {
  padding: 8px 10px; border: 1px solid var(--ui-border); border-radius: 8px;
  background: var(--ui-card); display: flex; flex-direction: column; gap: 3px;
}
.plp-slice-h { display: flex; align-items: baseline; gap: 8px; flex-wrap: wrap; }
.plp-slice-h b { font-size: 13px; color: var(--ui-foreground); }
.plp-slice-what { font-size: 12.5px; line-height: 1.6; color: var(--ui-foreground); }
.plp-slice-req { font-size: 12px; line-height: 1.55; color: var(--ui-primary); }
.plp-slice-line { font-size: 12px; line-height: 1.55; color: var(--ui-muted-foreground); }

/* 资源日历 / 验收页（2026-12-15） */
.plp-res { margin: 0 0 12px; padding: 14px 16px; display: flex; flex-direction: column; gap: 8px; }
.plp-res-list { display: flex; flex-direction: column; gap: 4px; }
.plp-res-row { display: flex; align-items: baseline; gap: 8px; flex-wrap: wrap; font-size: 12.5px; line-height: 1.6; }
.plp-res-row b { color: var(--ui-foreground); }
.plp-acc-rule { margin: 0 0 12px; }
.plp-acc-list { display: flex; flex-direction: column; gap: 12px; }
.plp-acc { padding: 12px 16px; border: 1px solid var(--ui-border); border-radius: 8px; background: var(--ui-card); display: flex; flex-direction: column; gap: 8px; }
.plp-acc-head { display: flex; align-items: flex-start; justify-content: space-between; gap: 12px; flex-wrap: wrap; }
.plp-acc-head b { font-size: 13px; line-height: 1.5; }
.plp-acc-badges { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.plp-acc-chip { display: inline-flex; align-items: center; min-height: 24px; padding: 2px 8px; border-radius: 999px; font-size: 12px; line-height: 1.4; }
.plp-acc-act { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; margin-top: 8px; }
.plp-acc-act .plp-q-text { flex: 1 1 260px; min-width: 0; }
.plp-acc-card { display: inline-flex; }

/* 规划全文阅读器 / 批准与撤回确认（2026-12-16） */
.plp-reader {
  width: min(920px, calc(100vw - 48px));
  max-height: 90vh;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  color: var(--ui-foreground);
  background: var(--ui-card);
  border: 1px solid var(--ui-border);
  border-radius: 20px;
  box-shadow: var(--shadow);
}
.plp-reader-head {
  display: flex;
  align-items: flex-start;
  gap: 12px;
  padding: 16px 24px;
  border-bottom: 1px solid var(--ui-border);
}
.plp-reader-titlewrap { flex: 1; min-width: 0; }
.plp-reader-title { margin: 0; font-size: 19px; font-weight: 700; line-height: 1.4; }
.plp-reader-meta { margin-top: 4px; font-size: 12.5px; line-height: 1.6; color: var(--ui-muted-foreground); }
.plp-reader-body { flex: 1; min-height: 280px; overflow: auto; padding: 20px 24px; }
.plp-reader-state { padding: 48px 0; text-align: center; font-size: 13px; color: var(--ui-muted-foreground); }
.plp-reader-doc { font-size: 14px; line-height: 1.75; }
.plp-reader-foot {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 12px 24px;
  border-top: 1px solid var(--ui-border);
}
.plp-reader-banner {
  padding: 8px 12px;
  border: 1px solid var(--ui-border);
  border-radius: 8px;
  background: var(--ui-accent);
  font-size: 13px;
  line-height: 1.6;
}
.plp-reader-banner-bad { color: var(--badge-revoked-fg); background: var(--badge-revoked-bg); }
.plp-reader-confirm {
  padding: 12px 16px;
  border: 1px solid var(--ui-border);
  border-radius: 12px;
  background: var(--ui-accent);
}
.plp-reader-confirm-h { font-size: 13px; font-weight: 600; }
.plp-reader-confirm-d { margin-top: 4px; font-size: 12.5px; line-height: 1.6; color: var(--ui-muted-foreground); }
.plp-reader-confirm .plp-reader-actions { margin-top: 8px; }
.plp-reader-note { font-size: 12.5px; line-height: 1.6; color: var(--ui-muted-foreground); }
.plp-reader-actions { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.plp-reader-tip { font-size: 12px; color: var(--ui-muted-foreground); }
.plp-reader-spacer { flex: 1; }

@media (max-width: 900px) {
  .plp-grid, .plp-grid-3 { grid-template-columns: 1fr; }
  .plp-skel-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .plp-project { flex-direction: column; }
}
</style>
