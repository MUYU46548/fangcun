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
      <div class="cost-lead-sub">这个月方寸自己用了多少 token；有标注时也显示金额。</div>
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
    <div v-if="!costLoaded" class="empty-text cost-empty" data-cost-loading>
      <div>正在读用量记录…</div>
    </div>
    <div v-else-if="ctl.usageReadError" class="empty-text cost-empty cost-error" data-cost-error>
      <div>读不到用量记录：{{ ctl.usageReadError }}</div>
      <div class="cost-empty-sub">这是读取失败，不是“没有调用”。修好数据源后点右上角“刷新”重试，或点下面按钮重试。</div>
      <Button variant="outline" size="tool" data-cost-retry :disabled="retryBusy" @click="retryCost()">重试</Button>
    </div>
    <div v-else-if="!ctl.usageMonths.length" class="empty-text cost-empty" data-cost-empty>
      <div class="empty-icon"><CircleDollarSign :size="24" aria-hidden="true" /></div>
      <div>还没有任何 AI 调用记录（一次都没走过 AI 通道）。</div>
      <div class="cost-empty-sub">等 DSH 上报第一次调用，这里就会有数。</div>
    </div>
    <template v-else>
    <div class="cost-block">
      <div class="usage-dash" data-usage-chart v-if="currentValue">
        <div class="usage-dash-h">
          用量概览
          <em>本机自己发起的调用</em>
        </div>
        <!-- 2026-12-02：外部上报的语义如果没声明，总量可能是重复计数 —— 必须写在首屏，
             否则用户拿它去对账，只会得到"方寸在骗人"的结论。 -->
        <div v-if="currentValue && currentValue.external_note" class="usage-dedup-note" data-usage-dedup-note>
          {{ currentValue.external_note }}
        </div>
        <!-- 2026-12-20（用户 2026-12-19 审查第 2 条）：先把结论摆到最上面，卡片退为明细。 -->
        <div class="usage-verdict" data-cost-verdict>
          <span>本月已用 <b :title="currentTokens.toLocaleString('en-US') + ' tokens'">{{ fmtTok(currentTokens) }}</b></span>
          <span class="uv-sep">·</span>
          <span data-cost-verdict-cost>{{ costSummary }}</span>
          <span class="uv-sep">·</span>
          <span>预计到 {{ forecast.resetDay }} 号 <b>{{ fmtTok(projectedTokens) }}</b></span>
          <span class="uv-state" :class="'vs-' + forecast.state" data-cost-verdict-state>（{{ verdictText }}）</span>
        </div>
        <div class="usage-cards">
          <div class="usage-card" data-ucard="tokens">
            <div class="uc-label">{{ isCurrentMonth ? '本月已发生（含缓存重读）' : (currentValue.month + ' token · 本月还没有调用') }}</div>
            <div class="uc-big" :title="currentTokens.toLocaleString('en-US') + ' tokens'">{{ fmtTok(currentTokens) }}</div>
            <div class="uc-sub">
              新输入 {{ fmtTok(currentNewInput) }} · 缓存重读 {{ fmtTok(currentCache) }} · 输出 {{ fmtTok(currentCompletion) }}
              <!-- 2026-12-09（用户截图第 4 条：「缓存不计有什么用？最多的就是缓存。而且缓存照样花钱。」）
                   文案先改成「含缓存合计」；2026-12-10 按问卷 S4=B 真正并入口径：
                   大数 / 预算百分比 / 曲线 / 台账 / 14 天柱全部 = 新输入 + 缓存重读 + 输出，
                   三块拆开摆着，读者能自己加出上面那个数。 -->
              <em v-if="currentCache">缓存占 {{ cacheShare }}%</em>
            </div>
          </div>
          <div class="usage-card" data-ucard="calls">
            <div class="uc-label">本月调用</div>
            <div class="uc-big">{{ currentValue.calls }}</div>
            <div class="uc-sub">
              成功 {{ currentValue.ok }} · 失败 {{ currentValue.fail }}
              <em>{{ currentValue.token_calls }} 次带 token</em>
            </div>
          </div>
          <div class="usage-card" data-ucard="forecast">
            <div class="uc-label">按当前速度外推（不是限额）</div>
            <div class="uc-big">{{ fmtTok(projectedTokens) }}</div>
            <div class="uc-sub">
              预计到 {{ forecast.resetDay }} 号 · 已过 {{ elapsedDays }} 天 · 日均 {{ fmtTok(avgDaily) }}
            </div>
          </div>
        </div>

        <!-- 2026-12-25（筹划 sh-20261223-20lqur）：按项目分桶，含“无项目”桶。
             挂空项目的筹划派单照走全局闸，用量记在这里，花费照样能看到。 -->
        <div class="usage-buckets" data-usage-buckets>
          <div class="ubk-head">
            <b>按项目分桶</b>
            <em>含“无项目”桶：挂空项目的派单用量记在这里</em>
          </div>
          <div v-if="usageBucketLoading" class="ubk-note">正在读用量分桶…</div>
          <div v-else-if="usageBucketError" class="ubk-error" data-usage-buckets-error>读不到用量分桶：{{ usageBucketError }}（不是“没有用量”）</div>
          <div v-else-if="!usageBucketRows.length" class="ubk-note">还没有用量记录。</div>
          <div v-else class="ubk-grid">
            <div class="ubk-row ubk-row-head">
              <span class="ubk-name">项目 / 桶</span>
              <span class="ubk-num">调用</span>
              <span class="ubk-num">输入</span>
              <span class="ubk-num">输出</span>
              <span class="ubk-num">合计</span>
            </div>
            <div class="ubk-row" v-for="row in usageBucketRows" :key="row.project" :data-usage-bucket="row.project">
              <span class="ubk-name">{{ row.name || row.project }}</span>
              <span class="ubk-num">{{ row.calls }}</span>
              <span class="ubk-num">{{ fmtTok(row.prompt_tokens) }}</span>
              <span class="ubk-num">{{ fmtTok(row.completion_tokens) }}</span>
              <span class="ubk-num"><b>{{ fmtTok(row.total_tokens) }}</b></span>
            </div>
          </div>
        </div>

        <!-- Token 预算（2026-11-21 · 暮雨：“用户如果自设 token 预算可以图像化体现就更好了”）
             只做可视化：方寸读不到订阅的 5h/周/月配额，不拿它冒充“额度”。
             预算存 prefs（fc_usage_budget_tokens），未设时**不画 0% 环**——那会把“没设”说成“没超”。 -->
        <div class="usage-budget" data-usage-budget>
          <div class="ub-head">
            <b>本月 token 预算</b>
            <em>自己设上限，只做可视化</em>
            <span class="ub-grow"></span>
            <input class="ub-in" type="number" min="0" step="1000" v-model="budgetInput"
                   aria-label="本月 token 预算"
                   title="可直接输入整数，也可输入 5e6 这种写法；输入后会实时显示千分位与亿/万换算"
                   placeholder="例：5,000,000 或 5e6" @keyup.enter="saveBudget()" />
            <span v-if="budgetPreview" class="ub-preview" data-budget-preview>= {{ budgetPreview }}</span>
            <Button variant="outline" size="tool" @click="saveBudget()">保存</Button>
            <Button v-if="budgetTokens > 0" variant="outline" size="tool" @click="clearBudget()">清除</Button>
            <!-- 2026-12-02：每月重置日 —— 用来画「到几号为止」的那段预测；不填按月末 -->
            <label class="ub-reset">
              重置日
              <input class="ub-reset-in" type="number" min="1" max="28" step="1" v-model="resetInput"
                     placeholder="月末" @keyup.enter="saveReset()" @change="saveReset()" />
            </label>
          </div>
          <div v-if="budgetTokens > 0" class="ub-body">
            <div class="ub-ring-wrap">
              <svg class="ub-ring" viewBox="0 0 36 36" data-budget-ring
                   :data-pct="budgetRingPct" :data-budget-state="budgetState">
                <circle class="ub-ring-bg" cx="18" cy="18" r="15.9155" pathLength="100" />
                <circle class="ub-ring-fg" cx="18" cy="18" r="15.9155" pathLength="100"
                        :stroke-dasharray="budgetRingDash" />
              </svg>
              <div class="ub-ring-text">
                <b data-ring-pct>{{ budgetState === 'over' ? '超 ' + budgetPctInt + '%' : budgetPctInt + '%' }}</b>
                <span data-ring-nums :title="budgetUsed.toLocaleString('en-US') + ' / ' + budgetTokens.toLocaleString('en-US') + ' tokens'">{{ fmtTok(budgetUsed) }} / {{ fmtTok(budgetTokens) }}</span>
              </div>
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
          <!-- 2026-12-20（对照 OpenAI / Anthropic / OpenRouter）：没设预算时只留一行，
               不再把 14 天柱和整段解释都摊在首屏；设了预算才展开预算环与近 14 天柱。 -->
          <div v-else class="ub-unset ub-unset-solo" data-cost-forecast-unset>
            <b>未设预算</b>：不画预算环与预算百分比（未设 ≠ 没超支）。设了上方“本月 token 预算”后才有 100% 预算线。
          </div>
        </div>
        <!-- 2026-12-20（用户 2026-12-19 审查第 3 条）：长口径收进可展开的“口径”区，默认只留上面的短句。 -->
        <details class="cost-method" data-cost-method>
          <summary>口径</summary>
          <div class="cm-body">
            <p>用量：只记方寸自己发起、供应商真报了 token 的调用；含缓存重读；不估算、不折算金额；没报数字的只计数、不折算。</p>
            <p>预算：自己设上限，只做可视化，不是供应商配额。方寸读不到你的订阅 5 小时/周/月配额，不编额度，也不按 token 估钱；预计数只按已用天数外推。</p>
          </div>
        </details>
      </div>
    </div>
    <!-- 月度用量趋势 + 预测（2026-12-02 · 用户：“我最想要的带预测线的图怎么一直不出现？
         用户填个预算每个月看走量。”）——
         实线 = 已发生累计；虚线 = 按已发生日均外推到重置日；设了预算时多一条 100% 预算线。
         2026-12-20（对照 OpenAI / Anthropic / OpenRouter）：不设预算也画 token 趋势，
         否则首屏报的预计数没有来源；没预算时**不画百分比刻度**，不是不画图。 -->
    <section class="cost-forecast" data-cost-forecast :data-cost-forecast-mode="isPctMode ? 'pct' : 'tokens'">
      <div class="cf-head">
        <b>本月用量趋势</b>
        <span class="cf-sub">{{ trendText }}</span>
        <span v-if="isPctMode && overTop" class="cf-over">预测超出图顶（图只画到 150%）</span>
        <span v-if="isPctMode" class="cf-state" :class="'cs-' + forecast.state" data-cf-state>{{ stateLabel }}</span>
      </div>
      <svg class="cf-svg" viewBox="0 0 720 220" preserveAspectRatio="xMidYMid meet" role="img" aria-label="本月用量趋势与预测">
        <line v-for="t in gridTicks" :key="'g' + t.v" :x1="CH.l" :x2="CH.w - CH.r" :y1="yOfValue(t.v)" :y2="yOfValue(t.v)" class="cf-grid" />
        <text v-for="t in gridTicks" :key="'gl' + t.v" :x="CH.l - 6" :y="yOfValue(t.v) + 3" text-anchor="end" class="cf-tick">{{ t.label }}</text>
        <line v-if="isPctMode" :x1="CH.l" :x2="CH.w - CH.r" :y1="yOfValue(100)" :y2="yOfValue(100)" class="cf-limit" data-cf-limit="1" />
        <path :d="areaPath" class="cf-area" />
        <path :d="actualPath" class="cf-line" data-cf-actual="1" />
        <path :d="forecastPath" class="cf-forecast-line" data-cf-forecast="1" />
        <circle :cx="xOf(forecast.elapsed)" :cy="dotY" r="3.5" class="cf-dot" data-cf-dot="1" />
        <text v-if="isPctMode" :x="CH.w - CH.r" :y="yOfValue(100) - 6" text-anchor="end" class="cf-lab">100% 预算</text>
      </svg>
      <div class="cf-axis"><span>1 号</span><span>{{ forecast.resetDay }} 号（重置）</span></div>
      <div class="cf-note">{{ isPctMode ? '实线：已发生；虚线：按日均外推到重置日；橙线：你设的 100% 预算。' : '实线：已发生；虚线：按当前日均外推到重置日。' }}</div>
    </section>
    </template>
    </section>

    <!-- 台账：逐日明细（原来只有月表，看不到"某一天为什么暴涨"） -->
    <section v-show="tab === 'ledger'" data-cost-panel="ledger">
      <div v-if="!costLoaded" class="empty-text cost-empty" data-cost-ledger-loading>正在读用量记录…</div>
      <div v-else-if="ctl.usageReadError" class="empty-text cost-empty cost-error" data-cost-ledger-error>
        <div>读不到用量记录：{{ ctl.usageReadError }}</div>
        <div class="cost-empty-sub">点右上角“刷新”重试，或点下面按钮重试。</div>
        <Button variant="outline" size="tool" data-cost-retry :disabled="retryBusy" @click="retryCost()">重试</Button>
      </div>
      <template v-else>
      <!-- 月报（2026-12-09 · 用户截图第 3 条：「夹在中间，丑。」）：
           从「消耗概览」的图卡与预算卡之间搬到这里 —— 它是逐日明细按月的汇总，
           和台账天生是一块；概览页首屏不再被两行月报夹断。 -->
      <div class="cost-block cost-months" v-if="ctl.usageMonths.length" data-cost-months>
        <div class="ask-report-h">
          月度合计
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
      </template>
    </section>

    <!-- 来源：回答「这本账里有什么、没有什么」（2026-12-02 问卷 S3 选 A：
         不做对账，只报本机可见用量 —— 所以这里**不出现**差额 / 对账 / 总计，也不做减法）。 -->
    <section v-show="tab === 'diff'" data-cost-panel="diff">
      <div v-if="!costLoaded" class="empty-text cost-empty" data-cost-diff-loading>正在读用量记录…</div>
      <div v-else-if="ctl.usageReadError" class="empty-text cost-empty cost-error" data-cost-diff-error>
        <div>读不到用量记录：{{ ctl.usageReadError }}</div>
        <div class="cost-empty-sub">点右上角“刷新”重试，或点下面按钮重试。</div>
        <Button variant="outline" size="tool" data-cost-retry :disabled="retryBusy" @click="retryCost()">重试</Button>
      </div>
      <template v-else>
      <div class="cost-diff">
        <div class="cd-row">
          <div class="cd-t">本机可见：方寸自己发起的调用</div>
          <div class="cd-m">ai-trace · {{ currentValue ? currentValue.calls : 0 }} 次 · 有据（含缓存重读）</div>
          <div class="cd-v">{{ fmtTok(currentTokens) }}<small>tokens</small></div>
        </div>
        <div class="cd-row warn">
          <div class="cd-t">DSH 上报（外部）</div>
          <div class="cd-m">由 DSH 通过 MCP 上报；语义未声明时原样计入，总量可能重复计数<template v-if="externalNote">。{{ externalNote }}</template></div>
          <div class="cd-v">—<small>可能重复计数</small></div>
        </div>
        <div class="cd-row bad">
          <div class="cd-t">非 DSH 客户端（Hermes 等）</div>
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
      <!-- 跨渠道 token 对比（0.6.0 第 2 批 · 2026-11-02）。
           2026-12-20（对照 OpenAI / Anthropic / OpenRouter）：这是诊断/核对表，不是每天进门先看的主结论，
           从“消耗概览”移到“数据来源”；概览不再被它拖长。 -->
      <div v-if="ctl.chanLoading && !ctl.chanReport && !ctl.chanReadError" class="chan-empty" data-chan-loading>
        正在读渠道记录…
      </div>
      <div class="chan-report" v-if="ctl.chanReport || ctl.chanReadError" data-chan-report>
        <div class="chan-head">
          <b>跨渠道 token 对比</b>
          <span class="chan-src">只比 token；金额只转述记录里的标注</span>
          <span class="chan-grow"></span>
          <select class="chan-sel" aria-label="时间范围" v-model.number="ctl.chanDays" @change="ctl.loadChannels()">
            <option :value="7">近 7 天</option>
            <option :value="30">近 30 天</option>
            <option :value="90">近 90 天</option>
            <option :value="0">全部</option>
          </select>
          <select class="chan-sel" aria-label="渠道" v-model="ctl.chanPick" @change="ctl.loadChannels()">
            <option value="">全部渠道</option>
            <option v-for="c in (ctl.chanReport ? ctl.chanReport.channels : [])" :key="c.key" :value="c.key">{{ c.label }}</option>
          </select>
        </div>
        <details v-if="ctl.chanReport || ctl.chanReadError" class="cost-method" data-chan-method>
          <summary>口径</summary>
          <div class="cm-body">
            <p class="chan-src">数据源：AI 调用留痕（方寸自己调的与外部客户端上报的分开算）。</p>
            <p v-if="ctl.chanReport" class="chan-note">{{ ctl.chanReport.note }}</p>
            <p class="chan-detail">金额三态：供应商自报 / 用户自填 / 未折算；没有金额就写“未折算”，不写 0 元。</p>
          </div>
        </details>
        <div v-if="ctl.chanReadError" class="chan-err" data-chan-error>读不到渠道留痕：{{ ctl.chanReadError }}（这张表此刻不能说“没花钱”）</div>
        <div v-if="ctl.chanReport && ctl.chanReport.rows.length" class="chan-grid">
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
        <div v-else-if="ctl.chanReport" class="chan-empty">{{ ctl.chanReport.emptyText }}</div>
      </div>
      </template>
    </section>
  </main>
</template>

<script setup lang="ts">
import Button from '../components/ui/Button.vue'
import { computed, onMounted, ref } from 'vue'
import { CircleDollarSign } from 'lucide-vue-next'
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
/** 2026-12-19（B 档）：首屏三处状态分开 —— 正在读 / 读不到 / 真的没有调用，不许闪成“没有”。 */
const costLoaded = ref(false)
const retryBusy = ref(false)
const usageBucketRows = ref<any[]>([])
const usageBucketError = ref('')
const usageBucketLoading = ref(true)

async function loadUsageBuckets(): Promise<void> {
  usageBucketLoading.value = true
  usageBucketError.value = ''
  try {
    const api: any = (window as any).tegula
    if (typeof api?.usageBuckets !== 'function') {
      usageBucketError.value = '这个版本没有按项目分桶的通道（需要完全退出再打开，让后台一起更新）'
      usageBucketRows.value = []
      return
    }
    const r: any = await api.usageBuckets()
    if (!r || r.ok === false) {
      usageBucketError.value = String(r?.error || '未知原因')
      usageBucketRows.value = []
      return
    }
    usageBucketRows.value = Array.isArray(r.rows) ? r.rows : []
  } catch (e: any) {
    usageBucketError.value = String(e?.message || e)
    usageBucketRows.value = []
  } finally {
    usageBucketLoading.value = false
  }
}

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
/** 2026-12-20：结论行直接回答“花了多少”。只转述记录里已有的标注；没有金额就写未折算，不写 0 元。 */
const costSummary = computed(() => {
  const v = currentValue.value
  if (!v) return '金额未折算'
  if ((Number(v.cost_calls) || 0) <= 0) return '金额未折算'
  const unpriced = Number(v.unpriced_calls) || 0
  return `有标注金额 ≈ ¥${ctl.fmtCost(v.cost)}` + (unpriced > 0 ? `（${unpriced} 笔未折算）` : '')
})
const elapsedDays = computed(() => {
  const m = currentValue.value && currentValue.value.month
  if (!m) return 0
  const [y, mo] = String(m).split('-').map(Number)
  const now = new Date()
  if (now.getFullYear() === y && now.getMonth() + 1 === mo) return now.getDate()
  return new Date(y, mo, 0).getDate()
})
const avgDaily = computed(() => Math.round(currentTokens.value / Math.max(1, elapsedDays.value)))
const externalNote = computed(() => String((currentValue.value && currentValue.value.external_note) || ''))
/** 中文单位（2026-12-27 用户对账反馈）：21.8B 写“218亿”，避免与外部 75.6 亿 / 50 亿+ 一眼看岔。 */
function fmtUnit(n: number): string {
  const s = n.toFixed(1)
  return s.endsWith('.0') ? s.slice(0, -2) : s
}
const fmtTok = (v: any) => {
  const n = Math.round(Number(v) || 0)
  // 进位边界：99.5 万以上直接进位到 1 亿，不出现 10000.0 万。
  if (n / 1e8 >= 0.995) return fmtUnit(n / 1e8) + '亿'
  if (n / 1e4 >= 10) return fmtUnit(n / 1e4) + '万'
  return n.toLocaleString('en-US')
}

// ── 本月 token 预算（2026-11-21）────────────────────────────────────────
// 存储真身在 prefs.json（键 fc_usage_budget_tokens）；localStorage 只是同 origin 的读缓存。
// 未设 = 不画环（“未设 ≠ 没超支”）；超支时弧封顶 100%，文字写“超 X%”。
const BUDGET_KEY = 'fc_usage_budget_tokens'
const budgetTokens = ref(0)
const budgetInput = ref('')
/**
 * 输入时的数位提示（2026-12-27 · 用户：“自己数有几个零太累了”）：
 * 700000000 → 700,000,000（7亿）；保存仍存原整数，不改预算是怎么存的。
 */
const budgetPreview = computed(() => {
  const raw = String(budgetInput.value ?? '').trim()
  if (!raw) return ''
  const n = Math.floor(Number(raw))
  if (!Number.isFinite(n) || n <= 0) return ''
  const grouped = n.toLocaleString('en-US')
  const unit = fmtTok(n)
  return unit !== grouped ? `${grouped}（${unit}）` : grouped
})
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
/** 2026-12-19（B 档第 16 条）：概览卡和曲线用**同一个**预计数（都到重置日），不再各算一套。 */
const projectedTokens = computed(() => forecast.value.projectedTokens)
const verdictText = computed(() => {
  if (budgetTokens.value <= 0) return '未设预算'
  const s = forecast.value.state
  if (s === 'over') return '已超预算'
  if (s === 'projected-over') return '会超预算'
  if (s === 'tight') return '接近预算'
  return '在预算内'
})
const nowPct = computed(() => {
  const b = budgetTokens.value
  return b > 0 ? (currentTokens.value / b) * 100 : 0
})
const isPctMode = computed(() => budgetTokens.value > 0)
const stateLabel = computed(() => {
  const s = forecast.value.state
  if (s === 'over') return '已超预算'
  if (s === 'projected-over') return '按当前速度会超'
  if (s === 'tight') return '接近预算'
  if (s === 'ok') return '在预算内'
  return '未设预算'
})
/** 图上的纵轴上限：有预算时按百分比（默认到 110%，封顶 150%）；
 *  没预算时按 token —— 不画百分比刻度，但仍然把已发生和按日均外推画出来，
 *  否则首屏报的预计数没有来源（2026-12-20 对照 OpenAI / Anthropic / OpenRouter）。 */
const Y_CAP = 150
const overTop = computed(() => {
  if (!isPctMode.value) return false
  const pcts = [
    ...forecast.value.daily.map((p: CostPoint) => p.pct || 0),
    ...forecast.value.forecast.map((p: CostPoint) => p.pct || 0),
  ]
  return pcts.some((v) => v > Y_CAP)
})
function niceCeil(v: number): number {
  if (!isFinite(v) || v <= 1) return 1
  const p = Math.pow(10, Math.floor(Math.log10(v)))
  for (const m of [1, 1.2, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10]) {
    if (m * p >= v) return m * p
  }
  return 10 * p
}
const maxValue = computed(() => {
  if (isPctMode.value) {
    const vals = [
      ...forecast.value.daily.map((p: CostPoint) => p.pct || 0),
      ...forecast.value.forecast.map((p: CostPoint) => p.pct || 0),
    ]
    const m = Math.max(105, ...vals)
    return Math.min(Y_CAP, Math.ceil((m * 1.06) / 10) * 10)
  }
  const vals = [
    ...forecast.value.daily.map((p: CostPoint) => p.tokens || 0),
    ...forecast.value.forecast.map((p: CostPoint) => p.tokens || 0),
  ]
  return niceCeil(Math.max(1, ...vals) * 1.1)
})
const CH = { w: 720, h: 220, l: 46, r: 16, t: 16, b: 30 }
const dim = computed(() => Math.max(1, forecast.value.daysInMonth || 1))
function xOf(day: number): number {
  const span = Math.max(1, dim.value - 1)
  return CH.l + ((Math.max(1, Math.min(day, dim.value)) - 1) / span) * (CH.w - CH.l - CH.r)
}
function yOfValue(value: number): number {
  const top = CH.t
  const bottom = CH.h - CH.b
  const v = Math.max(0, Math.min(maxValue.value, value))
  return bottom - (v / Math.max(1e-9, maxValue.value)) * (bottom - top)
}
const gridTicks = computed(() => {
  if (isPctMode.value) {
    return [0, 50, 100].filter((g) => g <= maxValue.value).map((g) => ({ v: g, label: `${g}%` }))
  }
  const max = maxValue.value
  return [0, max / 2, max].map((v) => ({ v, label: fmtTok(v) }))
})
const valueOf = (p: CostPoint): number => (isPctMode.value ? (p.pct || 0) : (p.tokens || 0))
const actualPath = computed(() => toPath(forecast.value.daily.map((p: CostPoint) => ({ x: xOf(p.day), y: yOfValue(valueOf(p)) }))))
const forecastPath = computed(() => {
  const pts: Array<{ x: number; y: number }> = []
  const last = forecast.value.daily[forecast.value.daily.length - 1]
  if (last) pts.push({ x: xOf(last.day), y: yOfValue(valueOf(last)) })
  for (const p of forecast.value.forecast) pts.push({ x: xOf(p.day), y: yOfValue(valueOf(p)) })
  return toPath(pts)
})
const areaPath = computed(() => {
  const pts = forecast.value.daily.map((p: CostPoint) => ({ x: xOf(p.day), y: yOfValue(valueOf(p)) }))
  if (pts.length < 2) return ''
  const bottom = CH.h - CH.b
  return `M${pts[0].x} ${bottom} ` + pts.map((p) => `L${p.x} ${p.y}`).join(' ') + ` L${pts[pts.length - 1].x} ${bottom} Z`
})
const dotY = computed(() => yOfValue(isPctMode.value ? nowPct.value : currentTokens.value))
const trendText = computed(() => {
  if (isPctMode.value) return forecast.value.text
  return `本月已用 ${fmtTok(currentTokens.value)} token · 按当前日均预计到 ${forecast.value.resetDay} 号 ${fmtTok(projectedTokens.value)}`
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

/** 读失败态里的“重试”：重新走一遍成本页取数，期间先回到“正在读”而不是继续显示旧错误。 */
async function retryCost(): Promise<void> {
  if (retryBusy.value) return
  retryBusy.value = true
  costLoaded.value = false
  try {
    await Promise.resolve(ctl.initCost())
  } catch {
    /* 失败原因已经落到 ctl.usageReadError / ctl.chanReadError */
  }
  costLoaded.value = true
  retryBusy.value = false
}

onMounted(async () => {
  // 先报“正在读”，两次读取都回来再决定显示哪一态（不再先闪“没有调用”）
  const initPromise = Promise.resolve(ctl.initCost())
  void loadUsageBuckets()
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
  try { await initPromise } catch { /* 失败已落到 ctl.usageReadError / ctl.chanReadError */ }
  costLoaded.value = true
})
</script>
