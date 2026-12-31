/**
 * UI 基座 · 冻结手搓守卫（卡 task-20261011-004 的 0.7.0 第一刀）
 *
 * 为什么是这个形状：
 *   迁移是持续活，但"不许再新增手搓"必须一次钉死 —— 否则边迁边加，永远迁不完。
 *   11-07 当天就交了一笔税：想法页新加 `.idea-task` 没样式，`check-button-styles` 当场变红。
 *
 * 判据（**冻结**，不是"逐条猜有没有样式"）：
 *   · 扫 `views/` + `components/` 里 `<button>` 与浮层元素的**静态自定义类名**；
 *   · 与基线 `ui-freeze-baseline.json` 比对：
 *       - 基线里有的 = 历史债，允许存在、也允许迁走（减少会打印进度）；
 *       - 基线里没有的 → **红**，除非在 ALLOW 里逐条登记原因（硬约束③：显式跳过 + 打印原因）；
 *   · 不看"有没有 CSS 规则"：有规则的手搓**也是手搓**，冻结的对象是"新增自定义类"本身。
 *
 * 用法：
 *   node scripts/test/check-ui-freeze.cjs             # 守卫
 *   node scripts/test/check-ui-freeze.cjs --snapshot  # 重新生成基线（只在真正迁完一批后跑）
 *
 * ⚠ 基线只许**变短**，不许靠重刷基线把新增的手搓洗白 —— 重刷要在提交信息里说清迁走了哪些。
 */
const fs = require('fs')
const path = require('path')
const DESKTOP = path.resolve(__dirname, '../../desktop')
const RENDERER = path.join(DESKTOP, 'src/renderer')
const BASELINE = path.join(__dirname, 'ui-freeze-baseline.json')
const SNAPSHOT = process.argv.includes('--snapshot')

/** 共享按钮类：全局规则自带，不算手搓 */
// `ask` 是 2026-11-09 升进 app.css 的**共享变体**（`:where(button.ask)`，几何与 ghost 一致、只换描边色），
// 和 ghost/pri/ok/danger/warning 同一身份 —— 它不是手搓件，扫进基线等于把"共享基座"记成债。
// 判据：app.css 里必须有 `:where(button.ask)`（`check-button-styles` 也按这条规则认它）。
const SHARED = new Set(['ghost', 'pri', 'ok', 'danger', 'warning', 'ask'])

/** Tailwind 原子类前缀（含任意值 / 变体的另有判据） */
const TW_PREFIX = new Set((
  'p m px py pt pb pl pr mx my mt mb ml mr w h min max text bg border rounded flex grid gap space ' +
  'items justify self order col row overflow cursor font leading tracking opacity shadow transition ' +
  'duration ease absolute relative fixed sticky inset top left right bottom z block inline hidden table ' +
  'whitespace truncate underline antialiased shrink grow basis rotate scale translate divide ring outline ' +
  'object aspect select pointer list align break capitalize uppercase lowercase numeric italic sr-only ' +
  'appearance resize transform filter backdrop placeholder disabled hover focus active group peer first last ' +
  'odd even grid-cols grid-rows flex-col flex-row flex-wrap flex-nowrap space-x space-y'
).split(/\s+/).filter(Boolean))

/** 明确登记的新增豁免：类名 → 为什么仍手搓（写了原因才算数，空理由直接红） */
const ALLOW = {
  // 例：'some-new-btn': '2026-11-07 · 这个按钮带 Canvas 吸附逻辑，基座 Button 不支持，等 W6 第二刀',
  // 2026-11-12（暮雨：「项目页一坨文字还是没修」）：两枚**整行可点的展开条**，不是操作按钮。
  //   它们是"折叠区的标题行"：整行面积可点、左对齐、无边框（折叠态还带虚线）。换成 Button 会变成
  //   一枚实心块，把"分组标题"降级成"又一个按钮"，反而更难扫读。
  // 2026-11-25：`pd-group-head` 的豁免**已退休** —— 草案区从「按项目分组」改成
  //   「一份草案一行、全部平铺」（卡 `a399b8e2`：暮雨 11-19「那一组太难找了，三分钟才打开」）。
  //   分组标题行这个元素本身不存在了，展开/收起改用基座 Button，所以登记必须一起删 ——
  //   守卫会抓「登记了却没在用」，这条就是它抓出来的。
  // 2026-12-06（卡 `方寸--推荐执行--作战计划三栏交接下一-a8e96391`）：
  //   推荐执行的三类「看着像按钮、其实不是」形态，与 `ver-main` / `blk-hit` / `plan-jump` 同族：
  //   · today-row      整行可点的待办行（标题 + 一句为什么两行堆叠、左对齐）：Button 是 inline-flex
  //                    居中单行，套上去两行会塌，而且一行 3 条要的是"可扫的列表"不是"一墙按钮"；
  //   · today-fold-btn 「这次不看：N 张待办 · … 展开」—— 一条小字说明 + 动作，与 plan-jump 同类；
  //   · today-fold-row 折叠区里的只读候选行（标签 + 标题 + 项目），列表项不是操作按钮；
  //   · plan-later-more 「展开全部阶段（N）」—— 「以后」栏里那句小字链接，同上。
  'today-row': '2026-12-06 · 推荐执行的「建议事项」整行（标题 + 为什么两行堆叠、左对齐）：是列表项不是动作按钮，'
    + 'Button 的居中单行会把两行信息压成一行、也丢掉"一行一个可扫条目"的密度',
  'today-fold-btn': '2026-12-06 · 「这次不看：N 张待办 · 展开」：一条说明 + 一个动作的小字链接，'
    + '与 plan-jump 同族；Button 会把它变成实心块并撑开首屏',
  'today-fold-row': '2026-12-06 · 折叠区里的只读候选行（标签 + 标题 + 项目）：列表项不是操作按钮',
  'plan-later-more': '2026-12-06 · 「以后」栏里的「展开全部阶段（N）」小字链接：与 plan-jump 同族，'
    + 'Button 会变成实心块，把「以后」那张虚线框挤成一条',
  // 2026-12-10（卡 `批次-3--主界面收敛打开-5-秒内知道-755f3937`）：看板首屏「今天先点」的两条整行，
  //   与 today-row 同族 —— 它们不是动作按钮，是"先点哪张"的列表项：主推那条两行堆叠（标题 + 为什么），
  //   第 2/3 件一行扫读（序号 / 标题 / 标签 / 为什么）。Button 是 inline-flex 居中单行，套上去两行会塌，
  //   也丢掉"一行一个可扫条目"的密度。
  'fb-hero': '2026-12-10 · 看板「今天先点」的主推整行（序号 + 标题/标签/项目 + 一句为什么，两行堆叠、左对齐）：'
    + '是列表项不是动作按钮，Button 的居中单行会把"为什么是它"压塌',
  'fb-row': '2026-12-10 · 看板「今天先点」的第 2/3 件整行（序号 + 标题 + 标签 + 一句为什么，一行扫读）：'
    + '与 today-row 同族，是列表项不是动作按钮',
  'bl-next-card': '2026-12-06 · 阻塞页「在等谁」行里的「下一张：卡名 →」：是行内跳转链接（与后面那句"没有待办的卡"同位置），'
    + 'Button 会把它变成实心块，一行里两个按钮加一长串说明会挤成两层',
  'archd-cancel': '2026-11-07 · 架构图生成取消按钮（W5 第一刀新增），基座 Button 不支持 danger+busy 组合；随 W5 一起迁',
  'qd-row': '2026-11-07 · 待校验清单整行可点（伪按钮），是列表项不是 Button；随问卷迁移一起换',
  'smap-pending': '2026-11-08 · 结构地图行内的“N 张提议等你签字”胶囊（badge 形态 + 可点），不是操作按钮；换成 Button 会变成实心块、压垮行内层级',
  // 2026-11-13：`log-task-switch` 的豁免**已退休** —— 关联任务挑选搬进右侧独立面板后，
  //   空态改为面板里的「清空筛选」基座 Button，"改看全部项目 / 改看已完成"那两枚行内链接不再存在。
  //   留在这里就是"豁免表替一个已经不存在的形态打掩护"。
  // ── 2026-11-11 批 3（表单弹窗）：这些是“看着像按钮、其实不是按钮”的形态，登记豁免 ──
  'ver-main': '整行可点的版本条目（标题 + 时间/大小/状态两行堆叠、左对齐）；Button 是 inline-flex 居中单行，套上去排版会塌',
  'blk-hit': '依赖挑选的候选行（标题/ID/状态三列堆叠）；同上，是列表项不是操作按钮',
  'blk-chip': '2026-12-03 · 卡详情「卡在谁」的跳转芯片（标题 + 状态两段、成组横排、点了跳卡）：是导航/列表项不是动作按钮；Button 会变成实心块，一行多个目标会挤爆',
  'blk-x': '阻塞胶囊里的小叉（14px 见方、贴文字基线）；Button 有固定高度与内边距，会把胶囊撑高',
  // 2026-12-25（阻塞重做收尾）：卡面阻塞角标的三个轻量控件（角标本身 / 弹层里的“此项无效” /
  //   弹层里打开被等卡的文字链）。与 blk-chip / blk-x 同族：都是标题行或窄弹层里的轻量形态，
  //   基座 Button 的圆角与固定尺寸会把胶囊变方角、把标题行挤爆；所以登记豁免并保留本地类。
  'blk-badge': '2026-12-25 · 卡面标题旁的阻塞数量角标（999px 胶囊 + 12px 字）：Button 圆角档只有 8/10，换上去会变方角并挤坏标题行',
  'blk-pop-not': '2026-12-25 · 角标弹层里的“此项无效”轻量按钮（与行内 12px 字同高 28）：弹层很窄，Button 默认档会把弹层撑宽；悬停已写明判定含义',
  'blk-pop-target': '2026-12-25 · 角标弹层里打开被等卡的文字链（无边框、继承 13px 字重）：是跳转文字不是动作按钮，Button 会变实心块',
  'lt-x': '日志关联任务胶囊里的小叉；同上',
  'attach-x': '附件条/待挂文件后面的小叉；同上（且它在 flex 行里紧跟文件名）',
  'lts': '“本项目/全部项目/未完成/已完成”这组分段选择器：一组连排、选中态靠 .on 背景；Button 的 hover/高度会破坏分段视觉',
  // 2026-11-13（暮雨："旁边单独挂一个展开的面板，里面可以按项目按状态等筛选"）：
  //   面板里的状态 / 优先级 / 标签 chip 是**多选筛选片**，与上面 lts 同族（连排、只有 .on 亮）。
  //   不用 Button 的理由照旧：Button 有 hover 底色与固定高度，一排 40 个标签会变成"一墙按钮"；
  //   这里要的是"一排可以点的小字"，尺寸必须比 Button 最小档还小。
  'ltp-chip': '2026-11-13 · 关联任务面板里的多选筛选片（状态/优先级/标签连排、选中态靠 .on）：与 lts 同族，'
    + 'Button 的 hover 底色与最小高度会把一排筛选片变成"一墙按钮"',
  // 2026-11-13：面板顶部那排**分段式小胶囊**（候选数 / N 层筛选）—— 它是计数徽章不是操作按钮。
  // 2026-11-13：面板顶部的"N 层筛选"是**纯展示文本**，不是按钮也不该可点 —— 不登记豁免，
  //   因为它本来就不该被当成按钮形态来管（这个判断不对时守卫会红，再改）。
  'ltp-chip': '2026-11-13 · 关联任务面板里的多选筛选片（状态/优先级/标签连排、选中态靠 .on）：与 lts 同族，'
    + 'Button 的 hover 底色与最小高度会把一排筛选片变成"一墙按钮"',
  'add-note-btn': '“+ 写一条执行日志”是整宽块按钮（撑满日志区）；Button 是 inline-flex，会把宽度收成内容宽',
  // ── 2026-11-11 批 4（大视图 · 第一刀：待办 / 作战计划）：同样是“看着像按钮、其实不是”或“基座没有这一态” ──
  // 2026-12-19：`todo-conv-undo` 与 `te-time-clear` 两条豁免已退休 —— 待办页 UI 基座重做后，
  //   两枚行内小钮都迁到 `Button variant="bare" size="inline"`，理由是 `inline` 档不锁高度。
  'plan-proj-chip': '作战计划页顶部的项目筛选胶囊组（全部 / 各项目，选中态靠 .on）：一组连排的分段选择器，'
    + '与批 3 的 lts 同类；Button 的 hover 底色与尺寸会破坏“这一组里只有一个亮”的视觉',
  // 2026-12-03（暮雨：「待审批 1 张备忘是什么？根本不知道在哪里。看板里没有」）：
  //   首屏那两枚「另有 N 条规划备忘待读 →」「N 份草案 →」是**行内文字链接**，不是操作按钮：
  //   它们与前面那个「另有」标签同一行、跟在句子里读，换成 Button 会变成两个实心块，
  //   把一句人话拆成"标签 + 按钮 + 按钮"。所以按行内链接形态保留，登记豁免。
  'plan-jump': '2026-12-03 · 作战计划首屏的行内跳转链接（另有 N 条备忘 / N 份草案）：与文字同一行、'
    + '要按句子读，Button 会把它变成实心块并把一句话拆散',
  // 2026-12-03（第二刀：作战计划首屏折「参考」）：
  //   这是**折叠区的整行标题**（整行可点、左对齐、虚线边框、右侧一个"展开/收起"），
  //   与 `.plan-how-toggle` 同一类：是分组头，不是动作按钮。换成 Button 会把它变成一枚实心块，
  //   把"一条可收起的参考区"降级成"又一个按钮"。
  'plan-ref-head': '2026-12-03 · 「参考」折叠区的整行标题（整行可点、左对齐、虚线框）：折叠区头不是按钮，同 .plan-how-toggle',
  // ⚠ 下面五个不是"懒得迁"，是**基座缺这一态**。实测（2026-11-11 本刀）：
  //   Tailwind utility 在产物 CSS 里排在 app.css **之后**，所以 Button 的 bg/圆角/内距会盖掉老类名规则 ——
  //   “保留类名就保住长相”这句话只对 app.css 里没写、Button 也不写的那几个属性成立。
  //   把静音钮塞进 ghost = 每行多出四个白框；把 999px 胶囊塞进 Button = 变成 8px 方角。
  // 2026-11-12：`todo-assign` / `todo-edit` / `todo-del` / `todo-conv` 四条豁免**已退休** ——
  //   基座补了 `bare`（透明/图标）变体，待办行尾那四枚真迁过去了（`variant="bare" size="sm"`）。
  //   它们原来靠“基座只有 ghost（白底带框）”才豁免，这个前提没了，豁免就必须跟着消失。
  'plan-pending-item': '“待裁决清单”里的胶囊（border-radius: 999px）：Button 的圆角档只有 8 / 10，'
    + '套上去就从胶囊变方角 —— 形状是这块信息的载体（“一排可以点的卡片条”），不是随手写的圆角',
  // ── 2026-11-11 批 4 第二刀（大视图 · 日志 / 项目 / 在途一屏）：留下的都是"不是动作按钮"的形态 ──
  // ⚠ 一条实测更正：附属日志行那三枚（`.lk-btn`）本来被我当成"16px 行内小钮"而准备豁免，
  //   一跑断言却是 **28 高** —— 因为它们带着 `.ghost`（`:where(button.ghost)` 给了 28），
  //   而 `.log-kid-row .lk-btn`（0,2,0）只改字号/内距。**别按"看着小"猜几何，量一次。**
  //   它们于是照常迁了，密度靠字号（10.5）与内距（1px 6px）保住。
  'log-group-toggle': '日志分区头（“进行中 · 12”）是个**可折叠的胶囊**：圆角 99px + 三角 + 圆点 + 数字徽标，'
    + '整条就是分区标题栏。Button 的圆角/内距会把它压平成普通按钮，破坏"这是分区不是动作"的层级',
  // 2026-12-30（UI 收尾第四批 · 日志页样板迁移）：`lvs` 豁免**已退休** —— 分区|按链 两枚
  //   已迁到 `Button variant="bare" size="tool"`，选中态仍靠 `.on`，.log-view-seg 外层样式覆盖了
  //   Button 的 hover 底色（`.log-view-seg .lvs:hover` 0,3,0）；豁免表替不存在的形态打掩护就会红。
  // 2026-11-12：`proj-del` / `trip-hbtn` 两条豁免**已退休** —— 基座补了 `size="inline"`
  //   （**不写高度**的那一档，专给行内小控件）；它们真迁过去了，`bare + inline`。
  //   为什么当初必须豁免、现在不必：原来所有档位都有固定高度（最小 24），而这两枚实测
  //   18.5 / 22 —— 套上去等于给整行加了一条下限。`inline` 档就是为了消掉这条下限。
  'ms-stalled': '监控台“挂着进行中没动 N 张”的提示条（整宽、左对齐、`--warning` 文字色）：'
    + '它是**告警**不是按钮动作；`.ms-stalled{border-radius/color}` 是 (0,1,0)，打不过排在后面的 utility，'
    + '换成 ghost 会把 warning 色变成 muted —— 语义就没了',
  'pv-diagram': '项目卡上的「架构图 | 自绘架构图」是一对**连体按钮**（`.pv-arch-group` 靠 border-right 分隔、'
    + '共用圆角）：拆成两个独立 Button 会各带一圈边框，接缝处出现双线',
  'pv-archself': '同上（连体按钮的右半边，`.pv-arch-group .pv-archself` 负责颜色与分隔）',
  // ── 2026-11-11 批 5（问卷弹窗 / 通知中心）：剩下的两类 —— “整行可点的列表项”与“另一套视觉体系” ──
  'qn-deck': '问卷列表里的**整张卷行**（圆角 10 的卡片行：卷名 + 题数 + 项目 + 状态四栏）：'
    + '换成 Button 会变成居中单行的实心块、把四栏压塌（与 qd-row 同一类，是列表项不是动作）',
  'qn-opt': '选项行（`.qn-opt`：左侧 A/B/C 小方块 + 右侧“选它意味着什么 / 代价”两段文字，整行可点）：'
    + '同理是列表项；它还有 `.on` 选中态靠整块底/边变色，Button 的 hover 会打架',
  'qn-rail-i': '左侧题号导航（1..N，竖排一列，选中态 `.on`）：这是**导航/分段**，不是动作按钮；'
    + 'Button 的高度与 hover 会让这一列失去“列表”的节奏',
  'qn-rail-x': '题号导航底部的“已搁置 / 待校验 / 待审计”入口（虚线描边 + 计数，选中态 `.on`）：'
    + '与 qn-rail-i 同一列，同上',
  // 2026-11-16（暮雨：「方寸、绒花墨坊、司天三个项目的内置用户手册全都不一样……
  // 分类和检索也是必做，方寸手册没有」）：手册重写，左栏加目录（240px 竖排、选中态 .active）。
  // 与 qn-rail-i 是同一类东西 —— **章节导航**，不是动作按钮。换成 Button 会是：
  // ① 每项带描边圆角 → 240px 的竖排目录变成一墙方块，反而看不出"这是一份目录"；
  // ② Button 的 `size` 档最小 24 高 + 居中，而这一列是**左对齐文字**（标题长、要换行）。
  'help-toc-item': '手册左栏的章节目录项（竖排一列、选中态 `.active`）：是**导航/分段**，'
    + '与 qn-rail-i 同类；Button 的居中与固定高度会让左对齐的长标题折行错位',
  'look-hd': '“看一眼原文”的折叠头（整宽、左对齐、`.arw` 箭头翻转）：是**折叠面板标题**，'
    + '不是按钮；Button 的居中与描边会把它变成一颗方块',
  'undo': '“撤销这次操作”是**下划线文字链接**（accent 色 + underline + 行内 11px）：'
    + '它在 `.qn-state` 的句子中间，Button 是 24 高的带框块 —— 会把一句话拆断',
  // ── 2026-11-11 批次 6（其余视图）：成功态 / 行内小控件 / 胶囊 / 列表行 ──────────────
  // ⚠ 通知中心四条（nc-icon-btn / nc-btn-primary / nc-act / nc-link）**已不在豁免表里** ——
  //   2026-11-11 暮雨拍板 A：通知中心是从一个临时原型移植的，风格没跟方寸统一过，
  //   现在整体改用 ui/Button（ghost/primary + sm），那四条规则随之退休。
  // ba-done / bq-done 的豁免**已退休**（2026-11-12）：基座补了 success 变体，那两枚真迁了，
  //   几何（30 / 26 高）按“量过不猜”写在 class 上，颜色交给变体。
  'ask-chip': '随问页的“常用问题”胶囊（`.ask-chip` 28 高、成组横排、点了就换一组问题）：'
    + '是**问题清单**不是动作按钮；换成 Button 会变成一排方块，且它与下面的答案卡是同一套视觉',
  // ask-acc-btn 豁免已退休（2026-11-20）：账户口径块随 BYOK 退场删除。
  'ask-go': '随问页的主「提问」按钮是 **44 高**（整块焦点）：基座最大档 34，换过去会矮 10px；'
    + '它是这一页唯一的主行动，尺寸是刻意的，等基座加 xl 档再说',
  'cal-more': '日历右上角“还有 N 条”是 **999px 胶囊**（与 plan-pending-item 同类）：基座圆角档只有 8/10，套上去变方角',
  'cal-cell-more': '日历格子里的“+N”角标钮（铺在日期格右下角，`.less` 是它的收起态）：'
    + '绝对定位的小角标，换成 24/28 高的按钮会把格子撑开',
  'less': '同上（`.cal-cell-more.less` 的展开/收起态修饰）',
  // 2026-12-19：`lpill` 豁免已退休 —— 看板的分区折叠胶囊迁到基座 Button（ghost + sm），
  // 列头仍走 BoardShell 的 Tailwind 工具类；不再有裸 `<button class="lpill">`。
  'rice-chip': '需求矩阵里的 RICE 分档胶囊（可点的筛选 chip，`.on` 选中）：同上',
  'skills-btn': '技能/服务/项目选择列表里的**整行项**（一行 = 一个技能/服务/项目，四栏堆叠）：'
    + '是列表项不是动作按钮（与 qn-deck / qd-row 同类）',
  // 2026-11-20：`primary` 这条豁免**已退休** —— 它只服务 `class="skills-btn primary"`（那个高亮修饰），
  //   而技能页 / 插件页这一轮整体迁到了基座 `<Button variant="primary">`，
  //   全仓再没有一处静态 `class="… primary"` 的 `<button>`。
  //   留着它就是"豁免表替一个已经不存在的形态打掩护"（本表自己的规矩）—— 守卫当场红，如实退休。
  'settings-nav-btn': '设置页左侧导航项（竖排、`.on` 表示当前分区）：导航/分段，不是动作按钮',
  'tier-del': '梯度榜卡片右上角绝对定位的小 ×（`.tier-row` 悬停才显）：同上，行内角标钮',
  // ── 2026-11-12（success 变体落地后复核剩下的 `.ok`）─────────────────────────
  // 全仓只剩一处手搓 `.ok`：`components/BoardBanners.vue` 验收面板的「✅ 通过」。
  // 它**成对**存在（`.review-row .ok` + `.review-row .danger`，同一行两个验收动作，
  // 局部规则是一起写的 3px 9px 内距），只迁绿的会当场出现“一颗绿方块 + 一颗老样式红钮”并排 ——
  // 比不迁更难看。所以这一对留给“验收面板整体收进基座”那一刀（与浮层 8 个类同一批），
  // 不是漏。⚠ 也别把 `font-[inherit]` 当成它是浮层件的证据：那是 preflight 关着的补丁。
  // ── 2026-11-17（竞品页 / 层画像页首次落地，守卫当场抓出 5 条）──────────────
  // 暮雨：「这玩意在客户端里有自己的界面吗？如果根本没有前端界面用户根本不知道有这个功能」——
  // 竞品页与层画像页是这一轮新做的两个界面。它们**照抄了 LayerProfileView 的骨架**（不自己发明版式），
  // 于是把同一批形态带进了守卫视野。逐条看清后，没有一条是"懒得迁的动作按钮"：
  //
  // ① 三个浮层容器：与基线里那 8 个（overlay / task-modal / trip-modal*）**完全同族** ——
  //    它们是遮罩 + 弹窗壳 + 弹窗头，不是动作。不复用老类名的理由是本仓 MEMORY 第 2 条：
  //    断言常按 class 数"这一页有几块/几行"，新块套旧类会让旧断言凭空变红而界面看着完全正常。
  //    真正的处置是「浮层整体收进基座（Card/Sheet）」那一刀，它们跟随基线那 8 个一起走。
  'cp-modal-mask': '2026-11-17 · 采集结果预览的遮罩（整屏半透明 + 居中卡片）：浮层容器，'
    + '与基线的 overlay / trip-modal-mask 同族；随「浮层收进基座」那一刀统一处置',
  'cp-modal': '2026-11-17 · 预览弹窗壳（圆角 8 + 最大宽高 + 纵向 flex）：同上，浮层容器不是按钮',
  'cp-modal-h': '2026-11-17 · 预览弹窗的标题行（标题 ellipsis + 关闭钮）：同上，浮层内部布局不是按钮',
  //
  // ② `.cp-rep` 是「采集结果文件名」那一行**可点的文件胶囊**（有的只有一个、有的十几个横排换行）。
  //    它与 lts / ask-chip / ltp-chip 同族：一排小字，尺寸必须比 Button 最小档还小，
  //    套 Button 会变成"一墙方块"，反而看不出这是"点开看原文"的文件名列表。
  'cp-rep': '2026-11-17 · 采集结果文件名胶囊（成组横排换行、点开看原文）：'
    + '是**文件列表项**不是动作按钮，与 lts / ask-chip 同族；Button 的最小高度会把一排文件名撑成方块墙',
  //
  // ③ `.lp-tab` 是层画像页顶部的**分段选择器**（跨项目横比 | 单项目报告，选中态靠 `.on`）。
  //    与 lts / lvs / plan-proj-chip 是同一类：一组连排、只该有一个亮。
  //    Button 的 hover 底色会让人以为可以多选，固定高度会让两个页签像两颗实心块。
  'lp-tab': '2026-11-17 · 层画像页顶部的分段切换（跨项目横比 | 单项目报告，选中态 .on）：'
    + '与 lts / lvs 同族的分段选择器不是动作按钮；Button 的 hover 会让人以为可以多选',
  // 2026-11-18（记忆页开放写）：编辑框的整屏遮罩 —— 与基线里的 overlay / trip-modal-mask 完全同族，
  // 是**浮层容器**不是按钮。跟随「浮层收进基座（Card/Sheet）」那一刀统一处置，不在本轮临时造一个基座浮层。
  'mem-edit-mask': '2026-11-18 · 记忆编辑框的整屏遮罩（半透明 + 居中卡片）：浮层容器，'
    + '与基线的 overlay / trip-modal-mask / cp-modal-mask 同族；随「浮层收进基座」那一刀统一处置',
  // 2026-12-18：两条长期未登记的手搓类（不是本轮新增，但让守卫一直 114/2）
  //  · mem-draft-discard = 记忆编辑框“已恢复草稿”提示里的行内文字链接；
  //    Button 会变成实心块，把一条提示拆成两块。
  //  · pm-item = 项目记忆左栏的整行列表项（标题/状态/项目·更新时间/预览四层），
  //    不是动作按钮；Button 的居中单行会把信息压掉。
  'mem-draft-discard': '2026-12-18 · 记忆草稿恢复提示条里的行内文字链接：与 today-fold-btn / ps-link 同类，'
    + 'Button 会变成实心块，把一条提示拆成两块',
  'pm-item': '2026-12-18 · 项目记忆左栏的整行列表项（标题/状态/项目·更新时间/预览四层）：'
    + '是列表项不是动作按钮，Button 的居中单行会压掉信息',
  // 2026-12-22（筹划移入规划页）：ShapeView 的三类仍是同族形态——
  'sh-item': '2026-12-22 · 筹划记录侧栏的整行列表项（状态/标题/想法三层、左对齐）：'
    + '列表项不是动作按钮，Button 的居中单行会压掉三层信息',
  'sh-link-modal': '2026-12-22 · 挂到已有项目选择框的浮层容器（与 overlay / trip-modal-mask 同族）：'
    + '浮层容器不是按钮；随“浮层收进基座”那一刀统一处置',
  'sh-link-row': '2026-12-22 · 已有项目候选行（项目名/ID/仓库路径三层、整行可点）：'
    + '列表项不是动作按钮，Button 的居中单行会压掉三层信息',
  // 2026-12-23（想法页重做 + 项目问答）：列表项 / 筛选片 / 证据行，不是动作按钮
  'idea-filter': '2026-12-23 · 想法页状态筛选条（全部 / 刚记下 / … 一组连排、选中态 .on）：'
    + '是分段筛选不是动作按钮，Button 的 hover 会让人以为可以多选',
  'idea-txt': '2026-12-23 · 想法行的标题本身（整行可点展开详情、左对齐、多行）：'
    + '是列表项不是动作按钮，Button 的居中会把整句原文压塌',
  'qa-proj': '2026-12-23 · 项目问答顶部的项目切换胶囊（一组连排、选中态 .on）：'
    + '是分段导航不是动作按钮，Button 的尺寸会把它变成方块墙',
  'qa-card-h': '2026-12-23 · 问题卡的整行标题（问题 + 状态 + 新 + 时间，点一下展开答案）：'
    + '是折叠头不是动作按钮，Button 的居中单行会把四段信息压扁',
  'qa-ev-item': '2026-12-23 · 证据行（标签 + 摘录 + 文件路径，点开原文）：'
    + '是列表项不是动作按钮，Button 的固定高度会压掉多行证据信息',
  // ══ 2026-12-31（卡 1231 · 第十八批：全量渲染层登记）══════════════════════════
  // 扫描范围从 views/、components/、components/calendar/ 扩到**全量渲染层**（components/ui 基座除外）后，
  // 下面这些之前“扫不到所以没登记”的手搓控件类全部显式登记理由。
  // 清一色是筛选 / 选择器 / 列表行 / 浮层小图标：Button 的中心对齐、固定尺寸、实心底会改变形态。

  // App.vue —— 顶栏（方寸 LOGO、页签、筛选器、摆法切换）
  'brand': '2026-12-31 · 顶栏方寸 LOGO / 关于按钮（图标 + 字标整块）：品牌资产尺寸与字体是设计的一部分，不是工具行 Button',
  'vbtn': '2026-12-31 · 顶栏工作区页签（看板 / 待办 / …，选中态 .on）：页签 / 分段选择器不是动作按钮',
  'more-btn': '2026-12-31 · 顶栏“更多”页签（同页签样式，选中态 .on）：页签不是动作按钮',
  'vsb': '2026-12-31 · 看板摆法切换（列视图 / 列表视图 / 信息卡墙）：分段选择器不是动作按钮',
  'fbar-btn': '2026-12-31 · 看板工具条的筛选 / 分组 / 排序触发器（下拉开关，选中态 .on）：是筛选器不是动作按钮，实心 Button 会把它做成块',
  'fbar-filter-btn': '2026-12-31 · 同上（筛选触发器）',
  'fbar-group-btn': '2026-12-31 · 同上（分组触发器）',
  'fbar-sort-btn': '2026-12-31 · 同上（排序触发器）',
  'fpop-close': '2026-12-31 · 筛选浮层右上角关闭 ×（小圆角图标钮、与浮层一体）：不是工具行 Button',
  'fpop-opt': '2026-12-31 · 筛选浮层里的可选项行（整行可点 + .on 选中）：列表选择项不是动作按钮',
  'fpop-clear': '2026-12-31 · 筛选浮层底部的清除全部（文字链接型、disabled 置灰）：与 plan-jump 同族',
  'fbar-x': '2026-12-31 · 筛选生效条上每条筛选的移除胶囊 ×：行内小胶囊，Button 的尺寸会撑开生效条',
  'more-opt': '2026-12-31 · 更多页签浮层里的选项行（整行可点）：列表项不是动作按钮',
  'more-set': '2026-12-31 · 更多页签浮层里的设置行（打开顶栏工作区…）：列表项不是动作按钮',
  'aip-row': '2026-12-31 · 架构草稿收件箱的行（多行信息整行可点）：列表项不是动作按钮',
  'todo-row': '2026-12-31 · 待我处理浮层的行（标签 + 数字）：列表项不是动作按钮',
  'todo-row-sign': '2026-12-31 · 待我处理浮层的行（等你签字分组）：列表项不是动作按钮',
  'ub-count': '2026-12-31 · 撤销条上的“可撤 N 步”文字钮（打开历史）：浮动条内的文字钮，与工具行不同族',
  'ub-btn': '2026-12-31 · 撤销条上的图标钮（撤回 / 重做）：浮动胶囊里的透明图标钮，Button 的固定框与表面会破坏整条观感',
  'ub-x': '2026-12-31 · 撤销条上的不再提示 ×：浮动条里的小图标钮',
  'uh-row': '2026-12-31 · 撤销历史面板里的可撤动作行（整行可点）：列表行不是动作按钮',

  // 设置弹窗（components/settings）
  'agent-preset-del': '2026-12-31 · Agent 预设编辑行尾的小 ×（删这条预设，行内小图标钮）：基座最小档也比它大',
  'theme-swatch': '2026-12-31 · 设置里的主题色块（圆形色样选择器）：色样不是动作按钮',
  'views-chip': '2026-12-31 · 设置里的顶栏工作区可见性开关（chip 切换）：分段选择器不是动作按钮',
  'apchip': '2026-12-31 · 设置里的外观模式选择卡（三张预览卡）：选择卡不是动作按钮（原 class 误带 appearance- 前缀会被当成 Tailwind，改名为 apchip 才登记得上）',

  // 动态类 / 行内类控件：2026-12-31 给它们补上静态标记类（只用于登记与守卫识别，不改原样式）
  'archd-close': '2026-12-31 · 架构图浮层右上角绝对定位关闭 ×（28 方形、无框透明、字号 18）：Button 尺寸档没有 28 方形图标档',
  'deck-chip': '2026-12-31 · 决策页的筹划 / 问卷等胶囊 chip（可点打开记录；与 qn-deck 同族）：胶囊选择器不是动作按钮',
  'disclaimer-link': '2026-12-31 · 免责声明浮层里的行内下划线文字链接（查看完整声明 →）：与 plan-jump 同族，是文字链不是按钮',
  'gs-hit': '2026-12-31 · 全局搜索的结果行（整行可点、多行信息）：列表项不是动作按钮',
  'nc-filter': '2026-12-31 · 通知中心的全部 / 未读 / 已读筛选（分段选择器，选中 .on）：不是动作按钮',
  'memview-filter': '2026-12-31 · 项目记忆左栏的全部 / 待通过 / 有效筛选（分段选择器，选中 .on）：不是动作按钮',
  'decklist-status': '2026-12-31 · 问卷列表的全部 / 待答 / 已答筛选（分段选择器，选中 .on）：不是动作按钮',
  'qview-seg': '2026-12-31 · 问卷弹窗的一次一题 / 整卷切换（分段选择器，选中 .on）：不是动作按钮',
  'overlay-top': '2026-12-31 · 迁入确认浮层的层级标记类（配合 .overlay 抬到 z-index 80 盖住设置等弹窗）：浮层层级标记，不是按钮 / 控件',
}

function isTailwind(c) {
  if (!c || c.length > 80) return false
  if (/[[:/!]/.test(c)) return true                 // font-[inherit] / hover:x / w-1/2 / !mt-2
  if (/^\d/.test(c)) return true
  const head = c.split('-')[0]
  if (TW_PREFIX.has(head)) return true
  // 连字符前缀组合（grid-cols-3 / space-x-2 / flex-col 等）
  if (c.startsWith('grid-') || c.startsWith('space-') || c.startsWith('flex-')) return true
  return false
}

function vueFiles() {
  const out = []
  // 2026-12-19（日历页重做）：页面组件会放进 components/<page>/ 子目录；当时先纳入了 calendar 一层。
  // 2026-12-31（卡 1231 第十八批）：把扫描范围扩到**全量渲染层**（components/ui 基座除外），
  // 之前扫不到的 App.vue、components/settings 等目录的手工类全部补进 ALLOW 理由。
  const skip = path.join(RENDERER, 'components', 'ui')
  const walk = (dir) => {
    let entries = []
    try { entries = fs.readdirSync(dir, { withFileTypes: true }) } catch { return }
    for (const e of entries) {
      const p = path.join(dir, e.name)
      if (e.isDirectory()) {
        if (p === skip || e.name === 'node_modules') continue
        walk(p)
      } else if (e.name.endsWith('.vue')) {
        out.push(path.relative(RENDERER, p))
      }
    }
  }
  walk(RENDERER)
  return out
}

/** 只取模板段里的静态 class="..."；:class / v-bind:class 的动态表达式一律不解析 */
function collect(file) {
  const text = fs.readFileSync(path.join(RENDERER, file), 'utf-8').replace(/\r\n/g, '\n')
  // 2026-12-31（卡 1231 第十八批）：**先去掉注释再找 <style** —— 原实现先 indexOf('<style') 再删注释，
  // App.vue:653 的注释里写着“样式仍在下面全局 <style> 里”，于是模板在 653 行被截断，
  // 之后 918-932 的撤销条按钮（ub-count / ub-btn / ub-x / uh-row）永远扫不到 —— 假绿。
  const stripped = text.replace(/<!--[\s\S]*?-->/g, (m) => ' '.repeat(m.length))
  const tplEnd = stripped.indexOf('<style')
  const tpl = tplEnd >= 0 ? stripped.slice(0, tplEnd) : stripped
  const found = new Set()
  // 按钮 + 浮层（div/section 且类名里带 modal/overlay/dialog/mask）
  // 2026-12-31（第十八批）：属性里可能有 `>`（如 `v-if="undoCount > 1"`）—— 先引号整体吞掉再找 `>`，
  // 否则标签在 `>` 处提前截断，后面的 class 抓不到（ub-count 就是这么漏的）。
  const tagRe = /<(button|div|section|aside)\b((?:"[^"]*"|'[^']*'|[^>"'])*)>/g
  let m
  while ((m = tagRe.exec(tpl))) {
    const tag = m[1]
    const attrs = m[2]
    const cm = attrs.match(/(?:^|\s)class\s*=\s*"([^"]*)"/) || attrs.match(/(?:^|\s)class\s*=\s*'([^']*)'/)
    if (!cm) continue
    const list = cm[1].split(/\s+/).filter(Boolean)
    const overlayish = tag !== 'button' && list.some((c) => /-(modal|overlay|dialog|mask)\b|\b(modal|overlay|dialog|mask)\b/.test(c))
    if (tag !== 'button' && !overlayish) continue
    for (const c of list) {
      if (SHARED.has(c) || isTailwind(c)) continue
      if (!/^[a-z][a-z0-9_-]*$/i.test(c)) continue   // 跳过 Vue 表达式残片
      found.add(c)
    }
  }
  return found
}

function main() {
  const current = new Map()
  for (const f of vueFiles()) {
    for (const c of collect(f)) {
      if (!current.has(c)) current.set(c, [])
      current.get(c).push(f)
    }
  }
  const names = [...current.keys()].sort()

  if (SNAPSHOT) {
    fs.writeFileSync(BASELINE, JSON.stringify({ note: '手搓类名基线；只许变短。重刷要在提交信息里说清迁走了哪些。', classes: names }, null, 2) + '\n', 'utf-8')
    console.log(`已写基线：${names.length} 个类 → ${path.relative(path.resolve(__dirname, '../..'), BASELINE)}`)
    return
  }

  console.log('== UI 基座 · 冻结手搓 ==')
  let base = { classes: [] }
  if (fs.existsSync(BASELINE)) {
    try { base = JSON.parse(fs.readFileSync(BASELINE, 'utf-8')) } catch { /* 下面按空基线处理并判红 */ }
  } else {
    console.log('⚠ 基线文件不存在 —— 先跑一次 `--snapshot`（没有基线 = 无从判断"新增"）')
  }
  const known = new Set(Array.isArray(base.classes) ? base.classes : [])
  let pass = 0, fail = 0
  const failures = []
  const check = (name, cond, detail = '') => {
    if (cond) { pass++; console.log(`PASS  ${name}`) }
    else { fail++; failures.push(name + (detail ? ' :: ' + detail : '')); console.log(`FAIL  ${name}${detail ? '  → ' + detail : ''}`) }
  }

  check('★ 基线非空且是数组（空集上 every 恒真 = 守卫形同虚设）', known.size > 0, `基线 ${known.size} 个类`)
  check('★ 本次扫描确实扫到了按钮/浮层（假桩返回空数组 = 这一块等于没测）', names.length > 0, `扫到 ${names.length} 个类`)

  const added = names.filter((c) => !known.has(c))
  for (const c of added) {
    const reason = String(ALLOW[c] || '').trim()
    if (reason) {
      // 硬约束③：显式跳过 + 打印原因，不静默放行
      console.log(`SKIP  .${c} —— 已登记豁免：${reason}`)
      pass++
    } else {
      check(`★★ 新增手搓类 .${c}（${current.get(c).slice(0, 2).join(', ')}）`, false,
        '基线里没有、ALLOW 里也没写原因 —— 请用 components/ui/{Button,Card,Input,Badge}，或登记豁免并写清为什么')
    }
  }
  if (!added.length) check('★★ 没有新增手搓类（冻结生效）', true)

  const gone = [...known].filter((c) => !current.has(c))
  if (gone.length) console.log(`  迁移进度：基线里 ${gone.length} 个类已消失 → ${gone.slice(0, 8).join(', ')}${gone.length > 8 ? ' …' : ''}`)
  else console.log(`  迁移进度：暂无（基线 ${known.size} 个类仍在）`)

  for (const [c, reason] of Object.entries(ALLOW)) {
    check(`★ 豁免 .${c} 写了原因且确实在用（不许留空豁免）`, !!reason && current.has(c), reason || '没写原因')
  }

  // ── 迁移判据：不能只立"不许新增"的门禁，自己也得真用基座 ──────────
  // 第一刀迁的是**本轮新加**的三块界面按钮（问卷汇总 / 待校验 / 想法页），
  // 它们没有历史观感包袱；历史按钮按同一模式分批，不一次性爆改。
  const MIGRATED = [
    ['views/IdeasView.vue', 1, '想法页 · 做成任务卡'],
    ['components/QuestionnaireModal.vue', 3, '问卷汇总 · 落成任务卡 / 待校验 · 仍成立 / 已被推翻'],
  ]
  for (const [file, min, what] of MIGRATED) {
    const p = path.join(RENDERER, file)
    const src = fs.existsSync(p) ? fs.readFileSync(p, 'utf-8') : ''
    const uses = (src.match(/<Button\b/g) || []).length
    check(`★★ ${what} 真用了 components/ui/Button.vue（不是只立守卫不迁移）`,
      /import Button from ['"][^'"]*ui\/Button\.vue['"]/.test(src) && uses >= min,
      `import=${/import Button from/.test(src)} <Button>=${uses}（要求 ≥${min}）`)
  }

  console.log('')
  if (failures.length) { console.log('失败明细：'); failures.forEach((x) => console.log('  · ' + x)) }
  console.log(`RESULT ${pass} / ${fail}`)
  process.exit(fail ? 1 : 0)
}

main()
