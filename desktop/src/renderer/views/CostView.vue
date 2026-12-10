<!--
  AI 花销与用量（2026-11-28 · 暮雨：「成本控制（AI 花销）藏在一个叫“问答”的东西里，简直有什么大病。
  这种东西才值得单开一个页签」）

  ## 为什么单开一页

  「问答」回答的是“台账里现在是什么情况”；花销回答的是“钱和额度去哪了”。
  两件事只是都用得到同一份 ai-trace，并不属于同一个问题。混在一页的后果是：
  · 用户找账要翻到问答页最底下（而且得先知道它在下面）；
  · 问答页被一张报表撑长，第一屏的“问一句”反而不像主角。

  ## 口径（2026-12-10 起：缓存重读**计入**用量）

  · token 用量 = 新输入 + 缓存重读 + 输出（= 供应商报的 prompt + completion）。
    用户第 4 条原话「缓存不计有什么用？最多的就是缓存。而且缓存照样花钱」，
    问卷 `1209-选型-成本页11条收尾` S4 拍板 = B：大数 / 预算百分比 / 预测线**一起**改，不许只改一边；
  · 只累加供应商真的返回了 token 用量的调用；没报数字的只计数，不拿字符数折算；
  · 金额只转述记录里已有的标注（供应商自报 / 用户自填 / 未折算），方寸不内置单价表；
  · 读不到订阅的 5 小时 / 周 / 月配额 —— 不编额度，只给本机实测与按天外推；
  · 外部客户端经 MCP 上报的调用单列（不混进“方寸自己的账”）。
-->
<template>
  <main id="board" class="cost-view" data-cost-view>
    <div class="cost-head">
      <div class="cost-lead">本机可见用量</div>
      <!-- 2026-12-09（用户截图第 1 条：「垃圾文案，别以为没事，迟早要改。」）：
           三行口径说明从首屏撤掉，只留一句。细节（只计数不折算 / 外部另计 / 不内置单价）
           都在「数据来源」页签里逐条摆着 —— 删的是重复解释，不是口径。 -->
      <div class="cost-lead-sub">只记方寸自己发起、供应商真报了 token 的调用；不估算、不折算。</div>
    </div>

    <!-- 三个子页签（2026-12-09 · 用户截图第 2 条原话：
         「垃圾文案*2，建议改为消耗概览、逐日明细、数据来源。」）
         名字照他给的改 —— 页签不是写论文的地方，三个词各自说清里面是什么。 -->
    <div class="cost-tabs" data-cost-tabs>
      <Button class="ct" variant="ghost" size="tool" :class="{ on: tab === 'overview' }" data-cost-tab="overview" @click="tab = 'overview'">消耗概览</Button>
      <Button class="ct" variant="ghost" size="tool" :class="{ on: tab === 'ledger' }" data-cost-tab="ledger" @click="tab = 'ledger'">逐日明细</Button>
      <Button class="ct" variant="ghost" size="tool" :class="{ on: tab === 'diff' }" data-cost-tab="diff" @click="tab = 'diff'">数据来源</Button>
    </div>

    <!-- 概览（默认页签）：原有内容一块不动，测试与用户习惯都靠它 -->
    <section v-show="tab === 'overview'" data-cost-panel="overview">

    <!-- 月度花销：按**自然月**而不是“近 30 天”——1 号那天滚动窗口会把上个月的账算进“本月”，
         用户一核对就发现数字对不上；报表错一次就没人再信它。 -->
    <div class="cost-block" v-if="ctl.usageMonths.length">
      <div class="usage-dash" data-usage-chart v-if="currentValue">
        <div class="usage-dash-h">
          用量概览
          <em>本机 AI 留痕 · 只算供应商报了 usage 的调用 · 口径：实测，不按 token 估钱</em>
        </div>
        <!-- 2026-12-02：外部上报的语义如果没声明，总量可能是重复计数 —— 必须写在首屏，
             否则用户拿它去对账，只会得到"方寸在骗人"的结论。 -->
        <div v-if="currentValue && currentValue.external_note" class="usage-dedup-note" data-usage-dedup-note>
          {{ currentValue.external_note }}
        </div>
        <div class="usage-cards">
          <div class="usage-card" data-ucard="tokens">
            <div class="uc-label">{{ isCurrentMonth ? '本月 TOKEN（含缓存重读）' : (currentValue.month + ' TOKEN · 本月还没有调用') }}</div>
            <div class="uc-big">{{ fmtTok(currentTokens) }}</div>
            <div class="uc-sub">
              新输入 {{ fmtTok(currentNewInput) }} · 缓存重读 {{ fmtTok(currentCache) }} · 输出 {{ fmtTok(currentCompletion) }}
              <!-- 2026-12-09（用户截图第 4 条：「缓存不计有什么用？最多的就是缓存。而且缓存照样花钱。」）
                   文案先改成「含缓存合计」；2026-12-10 按问卷 S4=B 真正并入口径：
                   大数 / 预算百分比 / 曲线 / 台账 / 14 天柱全部 = 新输入 + 缓存重读 + 输出，
                   三块拆开摆着，读者能自己加出上面那个数。 -->
              <em v-if="currentCache">缓存占 {{ cacheShare }}%，已算进大数 / 预算 / 曲线</em>
            </div>
            <div class="uc-spark" aria-label="每日 token 柱">
              <i v-for="d in currentDays" :key="'t' + d.date" data-uday="tokens"
                :style="{ height: dayPct(d) }"
                :title="d.date + ' · ' + fmtTok(sumTok(d)) + ' tokens'"></i>
            </div>
          </div>
          <div class="usage-card" data-ucard="calls">
            <div class="uc-label">本月调用</div>
            <div class="uc-big">{{ currentValue.calls }}</div>
            <div class="uc-sub">
              成功 {{ currentValue.ok }} · 失败 {{ currentValue.fail }}
              <em>{{ currentValue.token_calls }} 次带 token</em>
            </div>
            <div class="uc-spark calls" aria-label="每日调用柱">
              <i v-for="d in currentDays" :key="'c' + d.date" data-uday="calls"
                :style="{ height: callsPct(d) }"
                :title="d.date + ' · ' + d.calls + ' 次'"></i>
            </div>
          </div>
          <div class="usage-card" data-ucard="forecast">
            <div class="uc-label">按当前速度（不是限额）</div>
            <div class="uc-big">{{ fmtTok(projectedTokens) }}</div>
            <div class="uc-sub">
              预计本月 · 已过 {{ elapsedDays }} 天 · 日均 {{ fmtTok(avgDaily) }}
            </div>
            <div class="uc-note">
              方寸读不到你的订阅 5 小时/周/月配额，不编额度；
              只给本机实测与按已用天数外推。
            </div>
          </div>
        </div>

        <!-- Token 预算（2026-11-21 · 暮雨：“用户如果自设 token 预算可以图像化体现就更好了”）
             只做可视化：方寸读不到订阅的 5h/周/月配额，不拿它冒充“额度”。
             预算存 prefs（fc_usage_budget_tokens），未设时**不画 0% 环**——那会把“没设”说成“没超”。 -->
        <div class="usage-budget" data-usage-budget>
          <div class="ub-head">
            <b>本月 token 预算</b>
            <em>自己设上限，只做可视化，不是供应商配额</em>
            <span class="ub-grow"></span>
            <input class="ub-in" type="number" min="0" step="1000" v-model="budgetInput"
                   aria-label="本月 token 预算"
                   placeholder="例：5000000" @keyup.enter="saveBudget()" />
            <Button variant="outline" size="tool" @click="saveBudget()">保存</Button>
            <Button v-if="budgetTokens > 0" variant="outline" size="tool" @click="clearBudget()">清除</Button>
            <!-- 2026-12-02：每月重置日 —— 用来画「到几号为止」的那段预测；不填按月末 -->
            <label class="ub-reset">
              重置日
              <input class="ub-reset-in" type="number" min="1" max="28" step="1" v-model="resetInput"
                     placeholder="月末" @keyup.enter="saveReset()" @change="saveReset()" />
            </label>
          </div>
          <div class="ub-body">
            <div v-if="budgetTokens > 0" class="ub-ring-wrap">
              <svg class="ub-ring" viewBox="0 0 36 36" data-budget-ring
                   :data-pct="budgetRingPct" :data-budget-state="budgetState">
                <circle class="ub-ring-bg" cx="18" cy="18" r="15.9155" pathLength="100" />
                <circle class="ub-ring-fg" cx="18" cy="18" r="15.9155" pathLength="100"
                        :stroke-dasharray="budgetRingDash" />
              </svg>
              <div class="ub-ring-text">
                <b>{{ budgetState === 'over' ? '超 ' + budgetPctInt + '%' : budgetPctInt + '%' }}</b>
                <span>{{ fmtTok(budgetUsed) }} / {{ fmtTok(budgetTokens) }}</span>
              </div>
            </div>
            <div v-else class="ub-unset">
              未设预算。未设 ≠ 没超支；设了才画环。
            </div>
            <div class="ub-trend">
              <div class="ub-trend-h">近 14 天 token（含缓存重读）</div>
              <svg class="ub-bars" viewBox="0 0 280 80" preserveAspectRatio="none" aria-label="近 14 天 token 柱">
                <rect v-for="(d, i) in last14" :key="d.date" :x="4 + i * 19.5" :y="barY(d)" width="14"
                      :height="barH(d)" rx="2" class="ub-bar" :class="{ empty: !d.tokens }"
                      data-ubar :data-empty="d.tokens ? '0' : '1'">
                  <title>{{ d.date }} · {{ fmtTok(d.tokens) }} tokens</title>
                </rect>
              </svg>
              <div class="ub-axis">
                <span>{{ last14.length ? last14[0].date.slice(5) : '' }}</span>
                <span>{{ last14.length ? last14[last14.length - 1].date.slice(5) : '' }}</span>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
    <div class="empty-text cost-empty" v-else>
      <div class="empty-icon">💰</div>
      <div>还没有任何 AI 调用记录（一次都没走过 AI 通道）。</div>
      <div class="cost-empty-sub">等 DSH 上报第一次调用，这里就会有数。</div>
    </div>

    <!-- 月度用量曲线 + 预测（2026-12-02 · 用户：「我最想要的带预测线的图怎么一直不出现？
         用户填个预算每个月看走量。」）——
         实线 = 已发生累计；虚线 = 按已发生日均外推到重置日；橙线 = 100% 预算。
         没设预算时**不画百分比曲线**（没有分母就不该有刻度），只提示去填。 -->
    <section v-if="budgetTokens > 0" class="cost-forecast" data-cost-forecast>
      <div class="cf-head">
        <b>本月用量曲线</b>
        <span class="cf-sub">{{ forecast.text }}</span>
        <span v-if="overTop" class="cf-over">预测超出图顶（图只画到 150%）</span>
        <span class="cf-state" :class="'cs-' + forecast.state" data-cf-state>{{ stateLabel }}</span>
      </div>
      <svg class="cf-svg" viewBox="0 0 720 220" preserveAspectRatio="none" role="img" aria-label="月度累计用量与预测">
        <line v-for="g in gridLines" :key="'g' + g" :x1="CH.l" :x2="CH.w - CH.r" :y1="yOf(g)" :y2="yOf(g)" class="cf-grid" />
        <text v-for="g in gridLines" :key="'gl' + g" :x="CH.l - 6" :y="yOf(g) + 3" text-anchor="end" class="cf-tick">{{ g }}%</text>
        <line :x1="CH.l" :x2="CH.w - CH.r" :y1="yOf(100)" :y2="yOf(100)" class="cf-limit" data-cf-limit="1" />
        <path :d="areaPath" class="cf-area" />
        <path :d="actualPath" class="cf-line" data-cf-actual="1" />
        <path :d="forecastPath" class="cf-forecast-line" data-cf-forecast="1" />
        <circle :cx="xOf(forecast.elapsed)" :cy="yOf(nowPct)" r="3.5" class="cf-dot" data-cf-dot="1" />
        <text :x="CH.w - CH.r" :y="yOf(100) - 6" text-anchor="end" class="cf-lab">100% 预算</text>
      </svg>
      <div class="cf-axis"><span>1 号</span><span>{{ forecast.resetDay }} 号（重置）</span></div>
      <div class="cf-note">
        实线＝已发生；虚线＝按已发生日均外推；橙线＝你设的 100%。
        方寸读不到供应商的 5 小时 / 周 / 月配额，这条线只对<b>你自己设的预算</b>负责。
      </div>
    </section>
    <div v-else class="cost-forecast cf-unset" data-cost-forecast-unset>
      <b>设了预算才会画这条曲线</b>
      <span>在下面「本月 token 预算」填一个数，图上就会出现 100% 线与预测线 —— 没设就不画刻度。</span>
    </div>

    <!-- 跨渠道 token 对比（0.6.0 第 2 批 · 2026-11-02）
         口径：只比 token；金额列只转述记录里已有的标注（供应商自报 / 用户自填 / 未折算）；
         方寸不内置单价表、不猜单价；local 与 external 分开算，不做跨渠道金额合计。 -->
    <div class="chan-report" v-if="ctl.chanReport" data-chan-report>
      <div class="chan-head">
        <b>跨渠道 token 对比</b>
        <span class="chan-src">数据源：AI 调用留痕（方寸自己调的与外部客户端上报的分开算）</span>
        <span class="chan-grow"></span>
        <select class="chan-sel" v-model.number="ctl.chanDays" @change="ctl.loadChannels()">
          <option :value="7">近 7 天</option>
          <option :value="30">近 30 天</option>
          <option :value="90">近 90 天</option>
          <option :value="0">全部</option>
        </select>
        <select class="chan-sel" v-model="ctl.chanPick" @change="ctl.loadChannels()">
          <option value="">全部渠道</option>
          <option v-for="c in ctl.chanReport.channels" :key="c.key" :value="c.key">{{ c.label }}</option>
        </select>
      </div>
      <div class="chan-note">{{ ctl.chanReport.note }}</div>
      <div v-if="ctl.chanReadError" class="chan-err">读留痕失败：{{ ctl.chanReadError }}（这张表此刻不能说"没花钱"）</div>
      <div v-if="ctl.chanReport.rows.length" class="chan-grid">
        <div class="chan-row chan-row-head">
          <span class="chan-name">渠道</span>
          <span class="chan-num">调用</span>
          <span class="chan-num">输入</span>
          <span class="chan-num">输出</span>
          <span class="chan-num">合计 token</span>
          <span class="chan-money">金额</span>
        </div>
        <div class="chan-row" v-for="row in ctl.chanReport.rows" :key="row.key" :data-chan="row.key">
          <span class="chan-name">{{ row.label }}</span>
          <span class="chan-num">{{ row.calls }}</span>
          <span class="chan-num">{{ row.promptTokens.toLocaleString() }}</span>
          <span class="chan-num">{{ row.completionTokens.toLocaleString() }}</span>
          <span class="chan-num"><b>{{ row.totalTokens.toLocaleString() }}</b><em v-if="row.noTokenCalls" class="chan-noTok">· {{ row.noTokenCalls }} 次没给数字</em></span>
          <span class="chan-money" :class="{ none: row.money.kind === 'none' }">{{ row.money.text }}</span>
        </div>
        <div class="chan-row chan-row-total">
          <span class="chan-name">各渠道合计</span>
          <span class="chan-num">{{ ctl.chanReport.totals.calls }}</span>
          <span class="chan-num">{{ ctl.chanReport.totals.promptTokens.toLocaleString() }}</span>
          <span class="chan-num">{{ ctl.chanReport.totals.completionTokens.toLocaleString() }}</span>
          <span class="chan-num"><b>{{ ctl.chanReport.totals.totalTokens.toLocaleString() }}</b></span>
          <span class="chan-money">不跨渠道合计</span>
        </div>
      </div>
      <div v-else class="chan-empty">{{ ctl.chanReport.emptyText }}</div>
    </div>

    </section>

    <!-- 台账：逐日明细（原来只有月表，看不到"某一天为什么暴涨"） -->
    <section v-show="tab === 'ledger'" data-cost-panel="ledger">
      <!-- 月报（2026-12-09 · 用户截图第 3 条：「夹在中间，丑。」）：
           从「消耗概览」的图卡与预算卡之间搬到这里 —— 它是逐日明细按月的汇总，
           和台账天生是一块；概览页首屏不再被两行月报夹断。 -->
      <div class="cost-block" v-if="ctl.usageMonths.length" data-cost-months>
        <div class="ask-report-h">
          按自然月
          <em class="ask-report-src">数据源：本机 AI 调用留痕（外部客户端经 MCP 上报的另计，不混算）</em>
        </div>
        <div class="ask-report-row" v-for="m in ctl.usageMonths" :key="m.month">
          <span class="arr-m">{{ m.month }}</span>
          <span class="arr-c">{{ m.calls }} 次<em v-if="m.fail">（失败 {{ m.fail }}）</em></span>
          <!-- 2026-12-10（问卷 S4=B）：月报行也改成同一条口径 ——
               新输入 / 缓存 / 输出 三块拆开 + 一行「合计」，合计 = 概览大数。
               原来写「total 1300 为副列（含缓存重读 20）」，等于让读者自己去猜哪个才是花掉的量。 -->
          <span class="arr-t">新输入 <b>{{ Number(m.new_input_tokens || 0).toLocaleString() }}</b> · 缓存 <b>{{ Number(m.cache_read_tokens || 0).toLocaleString() }}</b> · 输出 {{ Number(m.completion_tokens || 0).toLocaleString() }}<em>· 合计 {{ sumTok(m).toLocaleString() }}</em><em v-if="m.token_calls < m.calls">· {{ m.calls - m.token_calls }} 次没给数字，只计数</em><em v-if="m.external_calls" class="arr-ext">· 其中 {{ m.external_calls }} 笔是外部上报<em v-if="(m.unattributed_pct || 0) > 0">，未归因 {{ m.unattributed_pct }}%</em></em></span>
          <!-- 金额（2026-10-25 卡 005）：**没有就是“未折算”**，不写 0 元。
               “未折算”后面带上笔数 —— 否则那一行看起来像"全月只花这么点"。 -->
          <span class="arr-cost" :class="{ none: !m.cost_calls }">
            <template v-if="m.cost_calls">≈ ¥{{ ctl.fmtCost(m.cost) }}<em v-if="m.unpriced_calls">· {{ m.unpriced_calls }} 次未折算</em></template>
            <template v-else>未折算</template>
          </span>
        </div>
      </div>
      <div class="cost-ledger">
        <div class="cl-head">
          <b>逐日明细 · {{ currentValue ? currentValue.month : localMonthKey() }}</b>
          <span class="cl-sub">只列有记录的日子；「—」= 那天没有调用，不是 0 次。</span>
        </div>
        <table class="cl-table" data-cost-ledger>
          <!-- 2026-12-10（问卷 S4=B）：加「缓存」一列 —— 合计 = 新输入 + 缓存 + 输出，
               读者能在同一行上自己加；不摆这一列，账就只在嘴上含缓存。 -->
          <thead><tr><th>日期</th><th class="n">调用</th><th class="n">新输入</th><th class="n">缓存</th><th class="n">输出</th><th class="n">合计</th><th class="n">累计</th><th v-if="budgetTokens > 0">占预算</th></tr></thead>
          <tbody>
            <tr v-for="row in ledgerRows" :key="row.date" :data-cl-day="row.date">
              <td class="cl-date">{{ row.date.slice(5) }}</td>
              <td class="n">{{ row.calls || '—' }}</td>
              <td class="n">{{ row.new_input ? fmtTok(row.new_input) : '—' }}</td>
              <td class="n">{{ row.cache ? fmtTok(row.cache) : '—' }}</td>
              <td class="n">{{ row.completion ? fmtTok(row.completion) : '—' }}</td>
              <td class="n"><b>{{ row.tokens ? fmtTok(row.tokens) : '—' }}</b></td>
              <td class="n">{{ row.cum ? fmtTok(row.cum) : '—' }}</td>
              <td v-if="budgetTokens > 0" class="cl-pct">{{ pctText(row.pct) }}</td>
            </tr>
            <tr v-if="!ledgerRows.length"><td :colspan="budgetTokens > 0 ? 8 : 7" class="cl-empty">本月还没有调用记录</td></tr>
          </tbody>
        </table>
      </div>
    </section>

    <!-- 来源：回答「这本账里有什么、没有什么」（2026-12-02 问卷 S3 选 A：
         不做对账，只报本机可见用量 —— 所以这里**不出现**差额 / 对账 / 总计，也不做减法）。 -->
    <section v-show="tab === 'diff'" data-cost-panel="diff">
      <div class="cost-diff">
        <div class="cd-row">
          <div class="cd-t">本机可见：方寸自己发起的调用</div>
          <div class="cd-m">ai-trace · {{ currentValue ? currentValue.calls : 0 }} 次 · 有据（含缓存重读）</div>
          <div class="cd-v">{{ fmtTok(currentTokens) }}<small>tokens</small></div>
        </div>
        <div class="cd-row warn">
          <div class="cd-t">DSH 上报（外部）</div>
          <div class="cd-m">由 DSH 通过 MCP 上报；语义未声明时原样计入，总量可能重复计数</div>
          <div class="cd-v">—<small>见上方提示</small></div>
        </div>
        <div class="cd-row bad">
          <div class="cd-t">非 DSH 客户端（Hermes 等订阅）</div>
          <div class="cd-m">非 DSH 客户端产生的 Token 消耗请去对应订阅账户控制台查看</div>
          <div class="cd-v">—<small>读不到</small></div>
        </div>
        <div class="cd-foot">
          <!-- 2026-12-09：这几句原在首屏（用户第 1 条骂"垃圾文案"），挪到这里 ——
               口径要能查，但不必每次进门都摆在脸前。 -->
          这是一本<b>本机可见用量</b>账，不是账单：只记方寸自己发起、供应商真报了 token 的调用
          （没报数字的只计数、不折算），外部客户端经 MCP 上报的另计、不混算；
          方寸不内置单价表，也不读你的订阅额度。要真实花费，以各订阅账户控制台为准。
        </div>
      </div>
    </section>
  </main>
</template>

<script setup lang="ts">
import Button from '../components/ui/Button.vue'
import { computed, onMounted, ref } from 'vue'
import { readUiPref, saveUiPref } from '../prefs'
import { buildCostForecast, toPath, type CostPoint } from '../../shared/costForecast'

/**
 * 成本页（2026-11-28 · 从 AskView 搬出）
 *
 * 取数/口径仍在 `composables/useAsk.ts`（那是 ai-trace 的唯一读口，不改）；
 * 这里只负责这一页的呈现与预算可视化。进门自己拉一次：月报表 + 跨渠道。
 */
const props = defineProps<{ ctl: any }>()
const ctl = props.ctl

// ── 三个子页签（2026-12-02）────────────────────────────────────────────
const tab = ref<'overview' | 'ledger' | 'diff'>('overview')

// 用量概览：本月大数 + 每日柱 + 按当前速度外推。
// 只画本机实测；方寸拿不到订阅的 5h/周/月限额，**不编额度**。
const currentValue = computed(() => ((ctl.usageMonths || [])[0] || null) as any)
const currentDays = computed(() => ((currentValue.value && currentValue.value.days) || []) as any[])
/**
 * 用量的**唯一**口径：新输入 + 缓存重读 + 输出（= 供应商报的 prompt + completion）。
 *
 * 2026-12-10 · 问卷 `1209-选型-成本页11条收尾` S4 拍板 = B。用户第 4 条原话：
 * 「缓存不计有什么用？最多的就是缓存。而且缓存照样花钱。」所以缓存不再是"另列一个数"，
 * 而是和大数、预算百分比、预测线、台账、近 14 天柱共用同一条口径 ——
 * 只改大数不改分母就是两套账（S4 的验收线点名不许）。
 *
 * 日、月两种记录都带这三个字段（`usageByMonth` 的 `days[]` 也有 `cache_read_tokens`），
 * 所以一个函数喂所有地方，求和天然对得上。
 */
const sumTok = (d: any) =>
  (Number(d && d.new_input_tokens) || 0)
  + (Number(d && d.cache_read_tokens) || 0)
  + (Number(d && d.completion_tokens) || 0)
const currentTokens = computed(() => (currentValue.value ? sumTok(currentValue.value) : 0))
/** 大数的三块拆开摆（读者能自己加出上面那个数）；缓存单列占比，因为它常常是最大的一块 */
const currentNewInput = computed(() => Number((currentValue.value && currentValue.value.new_input_tokens) || 0))
const currentCache = computed(() => Number((currentValue.value && currentValue.value.cache_read_tokens) || 0))
const currentCompletion = computed(() => Number((currentValue.value && currentValue.value.completion_tokens) || 0))
const cacheShare = computed(() =>
  (currentTokens.value > 0 ? Math.round(currentCache.value / currentTokens.value * 100) : 0))
const maxDay = computed(() => Math.max(1, ...currentDays.value.map(sumTok)))
const dayPct = (d: any) => `${Math.max(2, Math.min(100, sumTok(d) / maxDay.value * 100))}%`
const maxCalls = computed(() => Math.max(1, ...currentDays.value.map((d) => Number(d.calls) || 0)))
const callsPct = (d: any) => `${Math.max(2, Math.min(100, (Number(d.calls) || 0) / maxCalls.value * 100))}%`
const elapsedDays = computed(() => {
  const m = currentValue.value && currentValue.value.month
  if (!m) return 0
  const [y, mo] = String(m).split('-').map(Number)
  const now = new Date()
  if (now.getFullYear() === y && now.getMonth() + 1 === mo) return now.getDate()
  return new Date(y, mo, 0).getDate()
})
const avgDaily = computed(() => currentTokens.value / Math.max(1, elapsedDays.value))
const projectedTokens = computed(() => {
  const m = currentValue.value && currentValue.value.month
  if (!m) return 0
  const [y, mo] = String(m).split('-').map(Number)
  const dim = new Date(y, mo, 0).getDate()
  return Math.round(avgDaily.value * dim)
})
const fmtTok = (v: any) => {
  const n = Number(v) || 0
  if (n >= 1e9) return (n / 1e9).toFixed(1) + 'B'
  if (n >= 1e6) return (n / 1e6).toFixed(1) + 'M'
  if (n >= 1e3) return (n / 1e3).toFixed(1) + 'K'
  return n.toLocaleString()
}

// ── 本月 token 预算（2026-11-21）────────────────────────────────────────
// 存储真身在 prefs.json（键 fc_usage_budget_tokens）；localStorage 只是同 origin 的读缓存。
// 未设 = 不画环（“未设 ≠ 没超支”）；超支时弧封顶 100%，文字写“超 X%”。
const BUDGET_KEY = 'fc_usage_budget_tokens'
const budgetTokens = ref(0)
const budgetInput = ref('')
/** 本地时区的 YYYY-MM（不能用 toISOString：东八区在月初/月末会差一天） */
function localMonthKey(d = new Date()): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`
}
function localDateKey(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}
const isCurrentMonth = computed(() => String(currentValue.value?.month || '') === localMonthKey())
/** 预算只跟**本月**比：拿上个月的数当本月，比没有更误导 */
const budgetUsed = computed(() => (isCurrentMonth.value ? currentTokens.value : 0))
const budgetPct = computed(() => (budgetTokens.value > 0 ? budgetUsed.value / budgetTokens.value * 100 : 0))
const budgetPctInt = computed(() => Math.max(0, Math.round(budgetPct.value)))
/** 环的弧封顶 100（超支靠颜色 + 文案说“超 X%”，不画超过一圈的荒谬图形） */
const budgetRingPct = computed(() => Math.min(100, Math.max(0, Math.round(budgetPct.value))))
const budgetState = computed(() => {
  if (budgetTokens.value <= 0) return 'unset'
  if (budgetPct.value > 100) return 'over'
  if (budgetPct.value >= 80) return 'tight'
  return 'ok'
})
const budgetRingDash = computed(() => {
  const p = Math.max(0, Math.min(100, budgetPct.value))
  return `${p} ${100 - p}`
})

/** 近 14 天：把最近两个月的 days 合起来、按本地日期补零（缺日 = 0 次，不是“读不到”） */
const dayMap = computed<Record<string, number>>(() => {
  const map: Record<string, number> = {}
  for (const month of (ctl.usageMonths || []).slice(0, 2)) {
    for (const d of (month && month.days) || []) {
      const key = String(d && d.date || '')
      if (!key) continue
      map[key] = (map[key] || 0) + sumTok(d)
    }
  }
  return map
})
const last14 = computed<{ date: string; tokens: number }[]>(() => {
  const out: { date: string; tokens: number }[] = []
  const now = new Date()
  for (let i = 13; i >= 0; i--) {
    const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() - i)
    const key = localDateKey(d)
    out.push({ date: key, tokens: dayMap.value[key] || 0 })
  }
  return out
})
const max14 = computed(() => Math.max(1, ...last14.value.map((d) => d.tokens)))
function barH(d: { tokens: number }): number {
  if (!d.tokens) return 1
  return Math.max(3, Math.min(72, d.tokens / max14.value * 72))
}
function barY(d: { tokens: number }): number {
  return 80 - barH(d)
}

function applyBudget(v: any): void {
  const n = Math.max(0, Math.floor(Number(v) || 0))
  budgetTokens.value = n
  budgetInput.value = n > 0 ? String(n) : ''
  saveUiPref(BUDGET_KEY, n)
}
function saveBudget(): void {
  applyBudget(budgetInput.value)
}
function clearBudget(): void {
  applyBudget(0)
}

// ── 重置日（2026-12-02）：预测线画到哪一天 ───────────────────────────────
// 1–28 之外一律按月末（2 月没有 31 号）；没填 = 空串，不编一个 6 号。
const RESET_KEY = 'fc_usage_budget_reset_day'
const resetDay = ref(0)
const resetInput = ref('')
function applyReset(v: any): void {
  const raw = String(v ?? '').trim()
  const n = Math.floor(Number(raw) || 0)
  const ok = n >= 1 && n <= 28 ? n : 0
  resetDay.value = ok
  resetInput.value = ok > 0 ? String(ok) : ''
  saveUiPref(RESET_KEY, ok)
}
function saveReset(): void { applyReset(resetInput.value) }

// ── 月度曲线与预测（纯逻辑在 shared/costForecast.ts，这里只做几何映射）──────
const forecast = computed(() => buildCostForecast({
  month: String(currentValue.value?.month || localMonthKey()),
  // 2026-12-10：与概览大数同一条口径（含缓存重读）—— 曲线和环不许各算一套
  days: currentDays.value.map((d: any) => ({ date: String(d?.date || ''), tokens: sumTok(d) })),
  budget: budgetTokens.value,
  resetDay: resetDay.value,
}))
const nowPct = computed(() => {
  const b = budgetTokens.value
  return b > 0 ? (currentTokens.value / b) * 100 : 0
})
const stateLabel = computed(() => {
  const s = forecast.value.state
  if (s === 'over') return '已超预算'
  if (s === 'projected-over') return '按当前速度会超'
  if (s === 'tight') return '接近预算'
  if (s === 'ok') return '在预算内'
  return '未设预算'
})
/** 图上的纵轴上限：默认到 110%，有预测就跟着放大，但**封顶 150%**。
 *  为什么封顶：真数据里按日均外推常是 800%–1200%，照实放大整条实测线会被压成贴着底边的一条直线
 *  ——图就没用了。封顶后超出的部分在标题里如实写「超出图顶」。
 */
const Y_CAP = 150
const maxPct = computed(() => {
  const vals = [
    ...forecast.value.daily.map((p: CostPoint) => p.pct || 0),
    ...forecast.value.forecast.map((p: CostPoint) => p.pct || 0),
  ]
  const m = Math.max(105, ...vals)
  return Math.min(Y_CAP, Math.ceil((m * 1.06) / 10) * 10)
})
const overTop = computed(() => {
  const pcts = [
    ...forecast.value.daily.map((p: CostPoint) => p.pct || 0),
    ...forecast.value.forecast.map((p: CostPoint) => p.pct || 0),
  ]
  return pcts.some((v) => v > Y_CAP)
})
const CH = { w: 720, h: 220, l: 46, r: 16, t: 16, b: 30 }
const dim = computed(() => Math.max(1, forecast.value.daysInMonth || 1))
function xOf(day: number): number {
  const span = Math.max(1, dim.value - 1)
  return CH.l + ((Math.max(1, Math.min(day, dim.value)) - 1) / span) * (CH.w - CH.l - CH.r)
}
function yOf(pct: number): number {
  const top = CH.t
  const bottom = CH.h - CH.b
  const p = Math.max(0, Math.min(maxPct.value, pct))
  return bottom - (p / maxPct.value) * (bottom - top)
}
const gridLines = computed(() => [0, 50, 100].filter((g) => g <= maxPct.value))
const actualPath = computed(() => toPath(forecast.value.daily.map((p: CostPoint) => ({ x: xOf(p.day), y: yOf(p.pct || 0) }))))
const forecastPath = computed(() => {
  const pts: Array<{ x: number; y: number }> = []
  const last = forecast.value.daily[forecast.value.daily.length - 1]
  if (last) pts.push({ x: xOf(last.day), y: yOf(last.pct || 0) })
  for (const p of forecast.value.forecast) pts.push({ x: xOf(p.day), y: yOf(p.pct || 0) })
  return toPath(pts)
})
const areaPath = computed(() => {
  const pts = forecast.value.daily.map((p: CostPoint) => ({ x: xOf(p.day), y: yOf(p.pct || 0) }))
  if (pts.length < 2) return ''
  const bottom = CH.h - CH.b
  return `M${pts[0].x} ${bottom} ` + pts.map((p) => `L${p.x} ${p.y}`).join(' ') + ` L${pts[pts.length - 1].x} ${bottom} Z`
})

// ── 台账：逐日明细 ─────────────────────────────────────────────────────
const ledgerRows = computed(() => {
  // 累计必须按**日期**累加（2026-12-10 发现）：原来照 `currentDays` 的来序累加，
  // 来序一乱（夹具是 [昨天, 今天, 01, 02, 03]，外部上报也按会话顺序写），
  // 「累计」就会 110 → 110 → 90 地往回跳 —— 那一列直接变成假数。
  const asc = [...currentDays.value].sort((a, b) => String(a.date || '').localeCompare(String(b.date || '')))
  const rows: Array<{ date: string; calls: number; new_input: number; cache: number; completion: number; tokens: number; cum: number; pct: number | null }> = []
  let cum = 0
  for (const d of asc) {
    const tokens = sumTok(d)
    cum += tokens
    rows.push({
      date: String(d.date || ''),
      calls: Number(d.calls) || 0,
      new_input: Number(d.new_input_tokens) || 0,
      cache: Number(d.cache_read_tokens) || 0,
      completion: Number(d.completion_tokens) || 0,
      tokens,
      cum,
      pct: budgetTokens.value > 0 ? (cum / budgetTokens.value) * 100 : null,
    })
  }
  return rows.reverse()
})
function pctText(v: number | null): string {
  if (v === null) return '—'
  return Math.round(v) + '%'
}

onMounted(async () => {
  void ctl.initCost()
  // 真身优先（localStorage 可能因为换 origin 被清空）
  try {
    const p: any = await (window as any).tegula?.prefsGet?.()
    const n = Math.max(0, Math.floor(Number(p?.[BUDGET_KEY]) || 0))
    budgetTokens.value = n
    budgetInput.value = n > 0 ? String(n) : ''
    const rd = Math.floor(Number(p?.[RESET_KEY]) || 0)
    resetDay.value = rd >= 1 && rd <= 28 ? rd : 0
    resetInput.value = resetDay.value > 0 ? String(resetDay.value) : ''
  } catch {
    const n = Math.max(0, Math.floor(Number(readUiPref<number>(BUDGET_KEY, 0)) || 0))
    budgetTokens.value = n
    budgetInput.value = n > 0 ? String(n) : ''
    const rd = Math.floor(Number(readUiPref<number>(RESET_KEY, 0)) || 0)
    resetDay.value = rd >= 1 && rd <= 28 ? rd : 0
    resetInput.value = resetDay.value > 0 ? String(resetDay.value) : ''
  }
})
</script>
