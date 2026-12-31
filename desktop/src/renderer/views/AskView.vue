<!--
  问答页（2026-11-03 · App.vue 拆分「视图刀」；2026-11-28 成本块搬走）

  ## 2026-11-28 改了什么

  暮雨：「成本控制（AI 花销）藏在一个叫“问答”的东西里，简直有什么大病。
  这种东西才值得单开一个页签」——月报表 / 用量概览 / token 预算 / 跨渠道对比
  全部搬进 `views/CostView.vue`（独立页签「成本」）。这一页只剩“问一句、看实况”。

  只搬模板：所有状态 / 取数仍在 `composables/useAsk.ts`（下一刀再收进组件）。
-->
<template>
    <main id="board" class="ask-view">
      <div class="ask-head">
        <div class="ask-lead">问一句，方寸手里的事实直接答</div>
        <div class="ask-lead-sub">
          项目台账、任务卡、执行日志都在这儿，不用一页页翻。
          答不了会明说“不知道”，不编。
        </div>
      </div>
      <div class="ask-box">
        <div class="ask-row">
          <input class="ask-in" v-model="ctl.askQ" :disabled="ctl.askBusy"
                 placeholder="比如：方寸到哪了 / 欠着什么 / 哪个项目停着"
                 @keyup.enter="ctl.runAsk()" />
          <button class="pri ask-go" :disabled="ctl.askBusy || !ctl.askQ.trim()" @click="ctl.runAsk()">{{ ctl.askBusy ? '查…' : '查一下' }}</button>
        </div>

        <!-- 问 AI（2026-11-27）：方寸不调自己的模型；问题 + 项目上下文直接派进 DSH。 -->
        <div class="ask-row ask-dsh-row">
          <span class="ask-dsh-label">问 AI</span>
          <select class="ask-in" v-model="ctl.askDshProject" :disabled="ctl.askDshBusy">
            <option value="">选一个项目…</option>
            <option v-for="p in ctl.askDshProjects" :key="p.id" :value="p.id">{{ p.name }}</option>
          </select>
          <select class="ask-in ask-mode" v-model="ctl.askDshMode" :disabled="ctl.askDshBusy"
            title="判断题/设计题选「直接答」；需求取舍、立项前选「出问卷」—— 答案会落回方寸问卷页">
            <option value="answer">直接答</option>
            <option value="deck">出问卷</option>
          </select>
          <Button class="ask-chip" variant="ghost" size="tool" cost
            :disabled="ctl.askDshBusy || !ctl.askQ.trim() || !ctl.askDshProject"
            @click="ctl.askToDsh">{{ ctl.askDshBusy ? '发送中…' : '发给 DSH' }}</Button>
          <span class="ask-dsh-hint">判断题 / 设计题走这里：方寸不调模型，把问题 + 项目上下文发进 DSH。需求取舍选「出问卷」，AI 会用 qn_propose 出卷，答案和锁定书都回方寸。</span>
        </div>
        <div class="ask-groups">
          <div class="ask-group" v-for="g in ctl.askGroups" :key="g.name">
            <span class="ask-group-k" v-if="ctl.askGroups.length > 1">{{ g.name }}</span>
            <button class="ghost ask-chip" v-for="p in g.items" :key="p.label"
                    :title="p.hint" :disabled="ctl.askBusy" @click="ctl.askQuick(p.q)">{{ p.label }}</button>
          </div>
        </div>
        <div class="ask-hint">
          「查一下」不花钱：答案都从台账现算，点上面任一个或自己写一句。
          <br />
          <b>「问 AI」和它不一样：</b>把问题 + 项目上下文发给 DSH，用你在 DSH 里配的模型回答（花的是 DSH 的额度）。
          方寸不调自己的模型；答不了的结构化题会出现「打包给 DSH」，那只是复制，不会发。
          <br />
          想看 AI 花销 / token 用量 / 预算 —— 在顶栏「成本」页，不在这。
        </div>
      </div>

      <div class="ask-ans" v-if="ctl.askAns">
        <div class="ask-title">{{ ctl.askAns.title }}</div>
        <div class="ask-line" v-for="(l, i) in ctl.askAns.lines" :key="'al' + i">{{ l }}</div>
        <div class="ask-rows" v-if="ctl.askAns.rows && ctl.askAns.rows.length">
          <div class="ask-item" v-for="(r, i) in ctl.askAns.rows" :key="'ar' + i">
            <span class="ask-k">{{ r.k }}</span>
            <span class="ask-v">{{ r.v }}<em class="ask-sub" v-if="r.sub">{{ r.sub }}</em></span>
          </div>
        </div>
        <div class="ask-foot">
          <span class="ask-src" v-if="ctl.askAns.source">来源：{{ ctl.askAns.source }}</span>
          <Button class="ask-llm-btn" variant="ghost" size="tool" v-if="ctl.askAns.needsLlm" @click="ctl.askToDshPackage()">
            <ClipboardList :size="14" aria-hidden="true" /> 打包给 DSH（不调模型）
          </Button>
          <!-- 出单（2026-10-22 · 03 任务三）：从台账 + 决策卡派生下一批任务卡。
               一次调用 = 一批；产出只落“待审批”（点头才转正）。这是全应用**第二处**会
               为规划花 token 的入口（另一处是上面的模糊问答）。 -->
          <Button class="ask-llm-btn ask-batch-btn" cost variant="ghost" size="tool" v-if="ctl.askAns.projectId" :disabled="ctl.batchBusy" @click="ctl.runBatch()">
            <ClipboardList :size="14" aria-hidden="true" />{{ ctl.batchBusy ? '正在出…' : '出下一批任务卡（会计费）' }}
          </Button>
        </div>
        <!-- 随纠（2026-10-22 · 03 任务二）：从这条答案直接改这个项目的方向 ——
             一句话 + 一次点击，不填表单。改完挂撤销条（Ctrl+Z 同效），决策卡自动留痕。
             只认固定句式（改 <字段> 为 <值>）：不猜，参数清。 -->
        <div class="ask-correct" v-if="ctl.askAns.projectId">
          <Button class="ask-correct-open" variant="ghost" size="tool" v-if="!ctl.correctOpen" @click="ctl.openCorrect()">
            <PenLine :size="14" aria-hidden="true" /> 一句话改这个项目（状态 / 路线图 / 说明）
          </Button>
          <template v-else>
            <div class="ask-correct-row">
              <input class="ask-in" v-model="ctl.correctText" :disabled="ctl.correctBusy"
                     placeholder="改 路线图 为 跑通第一单（项目名可省）" @keyup.enter="ctl.runCorrect()" />
              <button class="pri ask-go" :disabled="ctl.correctBusy || !ctl.correctText.trim()" @click="ctl.runCorrect()">
                {{ ctl.correctBusy ? '改…' : '就这么改' }}
              </button>
              <button class="ghost ask-chip" :disabled="ctl.correctBusy" @click="ctl.closeCorrect()">算了</button>
            </div>
            <div class="ask-correct-hint">
              能改的就三个字段：状态 / 路线图 / 说明（说明就是“欠着”那一栏）。
              改完自动记一张决策卡（出处“方寸随纠”），顶部撤销条能一步退回去。
            </div>
            <div class="ask-correct-err" v-if="ctl.correctErr">{{ ctl.correctErr }}</div>
          </template>
        </div>

        <!-- D-151（2026-11-20）：方寸不再调自己的模型答模糊题；按钮只打包给 DSH，不调 llm:ask。 -->
      </div>
    </main>
</template>

<script setup lang="ts">
import { ClipboardList, PenLine } from 'lucide-vue-next'
import Button from '../components/ui/Button.vue'
import { onMounted } from 'vue'

/**
 * 问答页（2026-11-03 · App.vue 拆分「视图刀」）
 *
 * 只搬模板：所有状态 / 取数仍在 App.vue（下一刀再收进 useAsk）。
 * 进门只拉常用问题；花销 / 用量 / 跨渠道已经搬去独立「成本」页（2026-11-28）。
 */
const props = defineProps<{ ctl: any }>()
const ctl = props.ctl
/** 拆分守卫反查锚点 */
const askCtl = ctl

onMounted(() => {
  void ctl.initAsk()
})
</script>
