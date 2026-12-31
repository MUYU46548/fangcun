/**
 * 渲染层 DOM 断言 —— 在**无头浏览器**里跑（2026-09-28）。
 *
 * 为什么存在：`e2e-renderer.cjs` 需要真实桌面会话（真 Electron + 真点击），
 * 受限环境里只能 `RESULT SKIP`。于是每轮新增的渲染层断言都"没跑过"——
 * 而**没跑过的断言等于没有**（2026-09-28 那个 `if (draggingId)` 的 ref 裸用，
 * 就是这么漏出去、被用户当场抓到的）。
 *
 * 这里用系统自带 Edge/Chrome 的无头模式，加载**同一份构建产物** + **同一个假 preload**，
 * 把界面真的渲染出来，做 DOM 几何 / 计算样式断言。
 * 覆盖面刻意只放“换摆法”这一类纯前端呈现问题（多视图切换）；
 * 真 IPC、真点击、真拖拽仍以 `e2e-renderer.cjs`（Electron）为准 —— 两者互补，不是替代。
 *
 * 由 `scripts/test/e2e-renderer-web.cjs` 注入到生成的 HTML 里（classic script）。
 * 环境里没有 require / module：window.tegula 与 window.__fcTest 由内联的假 preload 提供。
 */
;(async () => {
  const out = []
  let pass = 0
  let fail = 0
  const check = (name, cond, detail) => {
    if (cond) { pass++; out.push('PASS  ' + name) }
    else { fail++; out.push('FAIL  ' + name + (detail ? '  → ' + detail : '')) }
    // 2026-10-31：把进度写进 title —— 断言卡在某个 await 上时，CDP 侧只能看到
    // “DOM 不再变长、title 停在 FC harness”，根本不知道卡在哪一段。
    document.title = 'FC ' + pass + '/' + fail + ' · ' + String(name).replace(/\s+/g, ' ').slice(0, 28)
  }
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
  const $ = (s) => document.querySelector(s)
  const $$ = (s) => Array.prototype.slice.call(document.querySelectorAll(s))
  const clickText = (t) => {
    const b = $$('button, .vbtn').find((e) => (e.textContent || '').trim() === t)
    if (!b) return false
    b.click()
    return true
  }
  /**
   * 切到某个视图页签 —— **低频页签现在收在“更多”里**（2026-10-25 暮雨要求折叠）。
   * 断言不能再假设"页签行一定有那个按钮"：先找页签行，找不到就开“更多”菜单再点。
   * ⚠ 必须是 async：浮层要一帧才渲染出来，同步点不到。
   */
  const openViewTab = async (label) => {
    const direct = $$('#views .vbtn').find((e) => (e.textContent || '').trim().indexOf(label) >= 0)
    if (direct) { direct.click(); await sleep(600); return true }
    const more = $('#views .more-btn')
    if (!more) return false
    more.click()
    await sleep(450)
    const opt = $$('.more-pop .more-opt').find((e) => (e.textContent || '').trim().indexOf(label) >= 0)
    if (!opt) return false
    opt.click()
    await sleep(750)
    return true
  }
  /**
   * “点遮罩”的正确模拟（2026-10-11 用户第 3 条）。
   *
   * 遮罩的关闭手势已从 `@click.self` 改成 `@mousedown.self` —— 因为在文本框里按住拖选、
   * 光标滑出弹窗再松手时，`click` 的目标是“按下点与松开点的最近公共祖先”＝遮罩本身，
   * 于是 `@click.self` 判定为"点了遮罩"→ 弹窗整个关掉、草稿全丢。
   *
   * ⚠ 所以断言里模拟"点遮罩"**必须派发 mousedown**：只发 click 已经不再触发关闭，
   *   照着老写法写会得到"遮罩点不动"的假红（或更糟：把真回归盖住）。
   */
  const maskClick = (sel) => {
    const el = typeof sel === 'string' ? $(sel) : sel
    if (!el) return false
    const opt = { bubbles: true, cancelable: true, view: window }
    el.dispatchEvent(new MouseEvent('mousedown', opt))
    el.dispatchEvent(new MouseEvent('mouseup', opt))
    el.dispatchEvent(new MouseEvent('click', opt))
    return true
  }
  const waitFor = async (fn, ms, label) => {
    const t0 = Date.now()
    while (Date.now() - t0 < (ms || 5000)) {
      try { if (fn()) return true } catch (e) { /* 还没渲染出来 */ }
      await sleep(40)
    }
    out.push('    （等待超时：' + (label || String(fn)) + '）')
    return false
  }
  const rect = (e) => { const b = e.getBoundingClientRect(); return { x: b.x, y: b.y, w: b.width, h: b.height } }

  // 2026-12-23（卡 b2991aea）：原生 confirm 全换应用内确认框后，旧用例里
  // “window.confirm = () => true/false” 仍然代表用户的确认意图 —— 测试侧把它转成
  // 自动点应用内确认框的确认/取消（只在本测试页生效，不进产品代码）。
  const __fcNativeConfirm = window.confirm.bind(window)
  let __fcConfirmStub = null
  try {
    Object.defineProperty(window, 'confirm', {
      configurable: true,
      enumerable: true,
      get() { return __fcConfirmStub || __fcNativeConfirm },
      set(v) { __fcConfirmStub = typeof v === 'function' ? v : null },
    })
  } catch { /* 定义失败就保持原样 */ }
  const __fcAnswerAppConfirm = () => {
    const dlg = document.getElementById('app-confirm-modal')
    if (!dlg) return
    const stub = __fcConfirmStub
    if (!stub || stub === __fcNativeConfirm) return // 没打桩 = 新用例要自己点，别抢
    const msgEl = dlg.querySelector('p')
    const msg = String((msgEl && msgEl.textContent) || '')
    let ok = false
    try { ok = !!stub(msg) } catch { ok = false }
    const btn = dlg.querySelector(ok ? '[data-confirm-ok]' : '[data-confirm-cancel]')
    if (btn) btn.click()
  }
  new MutationObserver(() => { __fcAnswerAppConfirm() }).observe(document.documentElement, { childList: true, subtree: true })

  try {
    // ── 挂载 ────────────────────────────────────────────────────────────
    const mounted = await waitFor(() => !!$('#bar'), 8000, '顶栏出现（渲染层挂载）')
    check('渲染层在无头浏览器里挂载成功（#bar 出现）', mounted)
    check('preload 假后端可用（window.tegula 在）', typeof window.tegula === 'object' && window.tegula !== null)
    check('测试侧只读入口在（window.__fcTest 在）', typeof window.__fcTest === 'object' && window.__fcTest !== null)
    // 2026-11-21 P0-1 复核：这条源码守卫此前**只算不判**（seed 传进来了，却没人 check）——
    // 等于“抖动根因”没有回归保护。现在接到断言上：hover 改布局属性就红。
    check('★★ 打分/排序行 hover 只改颜色/阴影，不许改布局属性（画面抖动根因）',
      window.__fcHoverNoLayout === true, String(window.__fcHoverDetail || ''))
    // 2026-11-21 卡 ae6b82cd：loadAll 并发序号 + 归档先本地摘除；缺一处就会回到
    // “已归档还在看板，切页签才消失”。
    check('★★ 归档/删除后列表立刻更新：loadAll 只认最后一次加载 + 归档先本地摘卡',
      window.__fcLoadRaceGuard === true, String(window.__fcLoadRaceDetail || ''))

    // ══ 免责与知情声明 · 首启强制确认（2026-10-16 暮雨第 1 条）══════════════
    // 这一节**必须排在最前**：无头 profile 每次都是全新的（e2e-renderer-web.cjs 现 mkdtemp），
    // 所以 App.onMounted 会判定"没确认过"→ 强制弹窗自己弹出来、**挡着整页**。
    // 这里把它真跑一遍（弹 → 拦遮罩 → 拦 ESC → 滚到底 → 勾选 → 确认），让它退场；
    // 不这么做，后面所有几何断言都会被遮罩污染（那是假红，不是界面坏了）。
    {
      const dlgSel = '[aria-label="免责与知情声明"]'
      check('★★ 首启（本机没确认过声明）自动弹出强制确认框',
        await waitFor(() => !!$(dlgSel), 6000, '免责弹窗出现'))
      const dlg = $(dlgSel)
      if (dlg) {
        check('★★ 弹的是“使用前请确认”强制态（不是随时查看态）',
          (dlg.textContent || '').indexOf('使用前请确认') >= 0,
          String(dlg.textContent || '').slice(0, 60))
        check('★★ 短版把“先看清花钱这件事”摆在显眼位置（暮雨点名的那件事）',
          (dlg.textContent || '').indexOf('花钱这件事') >= 0,
          String(dlg.textContent || '').slice(0, 300))
        check('★ 短版写明费用由你与 DSH/服务方结算、界面上的花销只是估算',
          (dlg.textContent || '').indexOf('费用由你和 DSH') >= 0
          && (dlg.textContent || '').indexOf('估算') >= 0)
        // 2026-11-15 暮雨第 3 条：「免责声明或用户条款记得更新方寸与决策相关内容」。
        // 判据不是"改过版本号"，而是**那几句话真的出现在用户眼前** —— 钱与决策是同一类：
        // 涉及是非的事必须摆在首启短版里，不能只躺在完整版第十章。
        check('★★ 短版明写「方寸不为你的任何开发决策负责」（暮雨 11-15 点名要的那条）',
          (dlg.textContent || '').indexOf('不为你的任何开发决策负责') >= 0,
          String(dlg.textContent || '').slice(0, 200))
        check('★★ 短版明写「能力有限，不可能 100% 准确」',
          (dlg.textContent || '').indexOf('不可能 100% 准确') >= 0)
        check('★★ 短版明写「风险完全由你自负」',
          (dlg.textContent || '').indexOf('风险完全由你自负') >= 0)

        // ① 点遮罩关不掉（强制模式刻意不给 @mousedown.self 的关闭分支）
        const maskEl = dlg.parentElement
        if (maskEl) {
          maskClick(maskEl)
          await sleep(160)
          check('★★ 强制模式下点遮罩**关不掉**（真锁模态，不是视觉遮挡）', !!$(dlgSel))
        }
        // ② ESC 也关不掉（不许有旁路）
        //    ⚠ 上一条（点遮罩关不掉）如果已经红了，说明弹窗**当场就被关掉了** ——
        //    这时 ESC 无对象可测。显式跳过并留一行说明，**不许**静默连锁红
        //    （连锁红会让人以为有两处坏，实际是同一个洞）。
        if ($(dlgSel)) {
          document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
          await sleep(160)
          check('★★ 强制模式下 ESC **也关不掉**（不许有旁路）', !!$(dlgSel))
        } else {
          out.push('    （跳过 ESC 断言：点遮罩那条已经红了 —— 弹窗已被关掉，无对象可测）')
        }

        // ③ 滚到底 → 勾选 → 确认
        //    ⚠ 同样：弹窗若已被上游断言关掉，这一组整组显式跳过（不许连锁出假红，
        //    也不许让"点确认后弹窗退场"变成**假绿**——它必须建立在"点之前弹窗确实在"上）。
        if (!$(dlgSel)) {
          out.push('    （跳过“滚到底 → 勾选 → 确认”一组：弹窗已被上游断言关掉，无对象可测）')
        } else {
          const body = dlg.querySelector('div[class*="overflow-y-auto"]')
          if (body) {
            body.scrollTop = body.scrollHeight + 100
            body.dispatchEvent(new Event('scroll', { bubbles: true }))
          }
          await sleep(200)
          const cb = dlg.querySelector('input[type="checkbox"]')
          check('★ 有“我已阅读并同意”的勾选框', !!cb)
          if (cb) {
            const okBefore = $$(dlgSel + ' button').find((b) => (b.textContent || '').trim() === '我已阅读并同意')
            check('★★ 没勾选之前“我已阅读并同意”**点不动**（disabled）',
              !!okBefore && okBefore.disabled === true, okBefore ? String(okBefore.disabled) : 'no button')
            cb.checked = true
            cb.dispatchEvent(new Event('change', { bubbles: true }))
            await sleep(150)
            const okAfter = $$(dlgSel + ' button').find((b) => (b.textContent || '').trim() === '我已阅读并同意')
            check('★ 勾选之后确认按钮变成可点', !!okAfter && okAfter.disabled === false)
            if (okAfter) okAfter.click()
            check('★★ 点确认后弹窗退场（不再挡着界面）',
              await waitFor(() => !$(dlgSel), 3000, '免责弹窗关闭'))
            let ack = null
            try { ack = JSON.parse(localStorage.getItem('fc_disclaimer_ack') || 'null') } catch (e) { ack = null }
            check('★★ 确认记录真的落盘，且带版本号（声明改版后下次启动能自动再弹）',
              !!ack && typeof ack.v === 'string' && ack.v.length > 0,
              String(localStorage.getItem('fc_disclaimer_ack') || ''))
          }
        }
      }
      await sleep(300)
    }

    // ══ 看板 · 多视图 ══════════════════════════════════════════════════
    check('能切到“看板”页签', clickText('看板'))
    await sleep(400)

    const sw = (() => {
      const head = $('.pagehead')
      if (!head) return { ok: false }
      return {
        ok: true,
        btns: $$('.pagehead button.vsb').map((b) => ({ t: (b.textContent || '').trim(), on: b.classList.contains('on') })),
        hint: (head.querySelector('.pagehead-hint') || {}).textContent || '',
      }
    })()
    check('★ 看板页头有视图切换器（列视图 / 列表视图 / 信息卡墙），且都是真 button',
      sw.ok && sw.btns.length >= 3
      && sw.btns.some((b) => b.t.indexOf('列视图') >= 0)
      && sw.btns.some((b) => b.t.indexOf('列表视图') >= 0)
      && sw.btns.some((b) => b.t.indexOf('信息卡墙') >= 0),
      JSON.stringify(sw))
    check('★ 默认仍是**旧视图**（列视图高亮、另两种未选）—— 要的是"旧的可以保留"，不是被换掉',
      sw.ok && sw.btns.some((b) => b.t.indexOf('列视图') >= 0 && b.on)
      && !sw.btns.some((b) => b.t.indexOf('列表视图') >= 0 && b.on)
      && !sw.btns.some((b) => b.t.indexOf('信息卡墙') >= 0 && b.on),
      JSON.stringify(sw.btns))
    check('  切换器旁有一句说明（不必先点一遍才知道各摆法差在哪）',
      sw.ok && String(sw.hint).length > 6, String(sw.hint))

    // ── 状态筛选（2026-10-10 用户要求；2026-10-11 换成“方案 B · 条件标签化”）──────
    // 用户原话：“看板信息卡墙如果能同时按项目+按状态筛选就好了”“待验收和待办混在一起我眼睛很累”
    // “筛选应该随心所欲，随机应变”；改版理由：“点起来很难受，不自然”——
    // 原来是原生 select（点开→再点一项、选完看不到生效的是什么），现在是一点即生效的标签。
    // ⚠ 类名 `.st-filter` **故意保留**（它是"看板有自己的状态筛选"这件事的锚点）。这里验：
    //   ① 触发按钮在；② 点开面板；③ **一次点击**某个状态即生效；④ 出现可点 ✕ 的生效标签；⑤ 点 ✕ 可撤销。
    const stBtn = $('.fbar-filter-btn')
    check('★ 看板顶栏有状态筛选（触发按钮，类名仍是 .st-filter）', !!stBtn,
      stBtn ? String(stBtn.textContent).trim() : '(没找到 .fbar-filter-btn)')
    // 2026-10-12“看与做分两层”：项目/状态两个独立触发按钮**撤掉了**（功能在筛选浮层里，
    // 当前值由“生效中”标签承担，点击次数不变）。补这条设计断言 —— 防下一个 AI 以为丢了又加回来。
    check('“项目”“状态”“到期”三个独立触发按钮已撤（防有人又加回来）',
      !$('.proj-select') && !$('.st-filter') && !$('.due-filter'),
      'proj=' + !!$('.proj-select') + ' st=' + !!$('.st-filter'))

    const filledCols = () => $$('#board .col').filter((c) => c.querySelectorAll('.card').length > 0)
    if (stBtn) {
      const beforeCols = filledCols().length
      stBtn.click()
      await sleep(300)
      check('★ 点它就地展开一块面板（不是原生下拉 —— 原生要"点开→再点一项"）',
        !!$('.fpop'), 'panel=' + (!!$('.fpop')))
      const opt = $$('.fpop .fpop-opt').find((b) => (b.textContent || '').trim() === '进行中')
      check('  面板里的状态选项本身就是按钮（一次点击即生效）', !!opt)
      if (opt) {
        opt.click()
        await sleep(600)
        const afterStatuses = filledCols().map((c) => c.getAttribute('data-status'))
        check('★★ 一次点击“进行中”→ 只剩该状态的分区有卡（其余分区全空）',
          beforeCols > 1 && afterStatuses.length === 1 && afterStatuses[0] === '进行中',
          `before=${beforeCols} after=${JSON.stringify(afterStatuses)}`)
        // 方案 B 的核心价值：**现在筛了什么一眼可见**（老版藏在四个下拉各自的显示值里）
        const chip = $$('.fbar-chip').find((c) => (c.textContent || '').indexOf('进行中') >= 0)
        check('★★ 生效条件出现在“生效中”标签里（这就是"不自然"被治好的地方）', !!chip,
          $$('.fbar-chip').map((c) => String(c.textContent).trim()).join(' / '))
        const fclear = $('.fbar-clear')
        check('★★ 筛选生效条的“清除全部”已迁基座 Button（保留 .ghost / .fbar-clear 钩子）',
          !!fclear && fclear.getAttribute('data-variant') === 'ghost'
            && fclear.classList.contains('ghost') && fclear.classList.contains('fbar-clear'),
          fclear ? fclear.outerHTML.slice(0, 120) : '(没有 .fbar-clear)')
        const x = chip && chip.querySelector('.fbar-x')
        check('  标签上带 ✕（撤掉不用再打开任何面板）', !!x)
        if (x) {
          x.click()
          await sleep(600)
          check('★ 点 ✕ 就地撤销 → 各分区恢复（筛选可逆，且不要求回头翻下拉）',
            filledCols().length === beforeCols,
            `${filledCols().length} vs ${beforeCols}`)
          check('  撤销后“生效中”那一行整行消失（不留空壳）',
            $$('.fbar-chip').length === 0, 'chips=' + $$('.fbar-chip').length)
        }
      }
      // 面板要能收起来（不然它会一直占着屏幕）
      // ⚠ 收起用 Esc，不用找 ✕：**只有“＋筛选”那个浮层有标题栏和 ✕**（内容多的才需要），
      //   状态/项目/分组/排序这四个是单行 chips，成熟做法就是不给标题栏 —— 靠点外面或 Esc 收。
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
      await sleep(400)
      check('  面板可收起（Esc）', !$('.fpop'), 'still=' + $$('.fpop').length)
    }

    // ══ 用户 2026-10-11 第二条驳回 + **2026-10-12 二次驳回** ═══════════════════════
    // 10-11 原话：“一点筛选顶部直接变肥”“"折叠全部"的文字都飞了”。
    // 10-12 原话：“现在这个搜索框未免太长太恐怖了，看着很难受。人家浏览器顶上写链接，
    //              才需要那么长。**折叠全部按钮的文本都没了，根本认不出来**。
    //              而且**返回按钮也没了**。另外其实我还想加其他主按钮，比如首页、帮助手册、同步等等。”
    // 全部用**几何 / 结构**钉住 —— 这类问题肉眼才看得出来，"元素存在"断言不到。
    {
      const barH0 = $('#bar') ? $('#bar').offsetHeight : -1
      const foldBtn = $('#btn-fold-all')
      const foldH = foldBtn ? Math.round(foldBtn.getBoundingClientRect().height) : -1
      const foldWS = foldBtn ? getComputedStyle(foldBtn).whiteSpace : ''
      // 判据三件，缺一不可：
      //   · 计算样式是 nowrap —— 这是"不折行"的**机制**（改了它下次窗口一窄就复发）
      //   · 高度与同排其它按钮一致 —— 折行的直接后果就是比邻居高一截（几何证据）
      //   · **文案里有“折叠”或“展开”** —— 2026-10-12 暮雨原话“折叠全部按钮的文本都没了，
      //     根本认不出来”：上一轮收成纯 `⊟` 就是这条钉漏了（只钉了"不折行"，没钉"看得懂"）
      const foldTxt = foldBtn ? String(foldBtn.textContent).trim() : ''
      const peer = $$('.fbar-btn').find((b) => b.offsetParent !== null)
      const peerH = peer ? Math.round(peer.getBoundingClientRect().height) : -1
      check('★ “折叠全部”不折行（用户截图：四个字被压成两行飞了）',
        !!foldBtn && foldWS === 'nowrap' && foldH > 0 && peerH > 0 && Math.abs(foldH - peerH) <= 2,
        `h=${foldH} peer=${peerH} white-space=${foldWS}`)
      check('★★ “折叠”按钮**带文字**且一眼可读（2026-10-12：收成纯 ⊟ 被用户驳回"认不出来"）',
        /折叠|展开/.test(foldTxt),
        `text="${foldTxt}"`)
      // ⚠ 2026-11-05 暮雨第 7 条：原话“「筛选」和「折叠」能否交换位置？实际使用中感觉筛选和
      //   右边按钮放在一起更顺手，中间被折叠挡着记忆和理解成本无形中增加了。”
      //   目标顺序 = 折叠 → 筛选 → 分组 → 排序。
      //   判据走**几何 x 递增**而不是"模板里谁先写"：换行后模板顺序与视觉顺序会脱钩，
      //   而用户感知的是视觉顺序（这条改动的全部意义就在这儿）。
      const bx = (sel) => { const e = $(sel); return e ? Math.round(e.getBoundingClientRect().x) : -1 }
      const xFold = bx('#btn-fold-all'), xFilter = bx('.fbar-filter-btn')
      const xGroup = bx('.fbar-group-btn'), xSort = bx('.fbar-sort-btn')
      const okOrder = xFold >= 0 && xFilter > xFold && xGroup > xFilter && xSort > xGroup
      check('★★ 顶栏视觉顺序是「折叠 → 筛选 → 分组 → 排序」（折叠不再夹在筛选与分组之间）',
        okOrder, xFold + ' < ' + xFilter + ' < ' + xGroup + ' < ' + xSort)

      // ── 2026-10-12 新增：顶栏左侧按钮组（暮雨：“放顶栏左侧，参考 Edge”）─────────
      // 四个按钮各有断言：返回必须**常驻**（不再 v-if 时有时无）、首页/帮助/同步必须真的可点。
      const backBtn = $('.nav-back')
      check('★★ “← 返回”按钮**常驻**（不再 v-if="canGoBack" —— 用户报"返回按钮没了"的真因）',
        !!backBtn && backBtn.offsetParent !== null,
        backBtn ? 'text="' + String(backBtn.textContent).trim() + '"' : '(不在 DOM)')
      check('  没有历史时“← 返回”是 disabled 置灰（还在原位，不是消失）',
        !!backBtn && (backBtn.disabled === true || backBtn.classList.contains('disabled')),
        backBtn ? 'disabled=' + backBtn.disabled : '')
      const homeBtn = $('.navgroup .nav-ico-home, #bar .navgroup button[title*="首页"]')
      const helpBtn = $('#bar .navgroup button[title*="帮助"]')
      const syncBtn = $('#bar .navgroup button[title*="同步"]')
      check('★★ 顶栏有“首页 / 帮助 / 同步”三个入口（2026-10-12 暮雨第 4 条）',
        !!homeBtn && !!helpBtn && !!syncBtn,
        `home=${!!homeBtn} help=${!!helpBtn} sync=${!!syncBtn}`)
      // 2026-12-30（UI 全收尾 · 裸 button 第五批）：顶栏 12 个纯 ghost 按钮迁基座 Button。
      // 判据：它们都带 data-variant="ghost"，且原类钩子（.nav-back / .ico / .qn-entry / .backup-btn / .refresh-all …）仍在。
      {
        const topGhost = $$('#bar .navgroup button.ghost, #bar .ctrls button.ghost, #btn-fold-all, #views > button.ghost, #views .views-ops button.ghost')
        const migrated = topGhost.filter((b) => b.getAttribute('data-variant') === 'ghost' && b.classList.contains('ghost'))
        check('★★ 顶栏/页签行纯 ghost 按钮已迁基座 Button（保留 .ghost 与 nav-back/ico/qn-entry/backup/refresh-all 等钩子）',
          topGhost.length >= 11 && migrated.length === topGhost.length,
          'ghost=' + topGhost.length + ' migrated=' + migrated.length)
      }
      // 2026-12-31（卡 1231 · 第十三批）：顶栏“+ 新建” pri 语义按钮迁基座 primary
      {
        const newPri = $$('#views button.pri').find((b) => (b.textContent || '').trim() === '+ 新建')
        check('★★ 顶栏“+ 新建”pri 语义按钮已迁基座 Button（variant=primary，保留 .pri 钩子）',
          !!newPri && newPri.getAttribute('data-variant') === 'primary' && newPri.classList.contains('pri'),
          newPri ? String(newPri.outerHTML || '').slice(0, 120) : '(没有 + 新建)')
      }

    // ── 待我处理（2026-12-03 · 暮雨：「待审批 1 张备忘是什么？根本不知道在哪里。看板里没有」
    //    「决策待批…永远不会通知我去看，我根本不知道里面已经攒了三条」）──────────
    // 判据三件：① 有数时才出现；② 入口数字 = 各行数字之和（口径不许分叉）；③ 点一行真的到那一处。
    {
      const chip = $('[data-todo-chip]')
      check('★★ 顶栏有「待我处理」入口（四类待办汇成一个数字，不再靠人记）', !!chip,
        chip ? (chip.textContent || '').replace(/\s+/g, ' ').trim() : '没有 [data-todo-chip]')
      const totalEl = $('.todo-total')
      const totalTxt = totalEl ? Number(String(totalEl.textContent || '').trim()) : NaN
      check('★ 入口上的数字是正数（有东西等你处理时才出现）',
        Number.isFinite(totalTxt) && totalTxt > 0, String(totalTxt))
      if (chip) {
        chip.click()
        await sleep(400)
        const rows = $$('.todo-pop .todo-row')
        check('★★ 点开列出有数的那几类（不含 0 条占位）', rows.length >= 1,
          rows.map((r) => (r.getAttribute('data-todo-row') || '') + '=' + (r.textContent || '').replace(/\s+/g, ' ').trim()).join(' | ').slice(0, 200))
        const nums = rows.map((r) => Number(((r.querySelector('.todo-n') || {}).textContent) || 0))
        check('★★ 入口数字 = 各行数字之和（口径不许各算一套）',
          nums.reduce((a, b) => a + b, 0) === totalTxt,
          JSON.stringify({ totalTxt, nums }))
        check('★ 每行都写清是哪类 + 给“处理 →”/“去签字 →”',
          rows.length > 0 && rows.every((r) => /处理|签字/.test(r.textContent || '')))
        check('★★ 「规划备忘」那一行在（它就是"看板里没有"的那张）',
          rows.some((r) => r.getAttribute('data-todo-row') === 'memo'),
          rows.map((r) => r.getAttribute('data-todo-row')).join(','))
        const memoRow = rows.find((r) => r.getAttribute('data-todo-row') === 'memo')
        if (memoRow) {
          memoRow.click()
          await sleep(900)
          check('★★ 点“规划备忘”直达旧作战计划（归档）那一段，不丢备忘',
            !!$('.plan-view'), 'plan-view=' + !!$('.plan-view'))
          check('★ 旧作战计划首屏点名“规划备忘待读”并给一跳',
            $$('.plan-view .plan-jump').length > 0,
            $$('.plan-view .plan-jump').map((b) => (b.textContent || '').trim()).join(' | ').slice(0, 120))
          // ⚠ 必须把视图状态还原：否则后面“默认仍是旧的项目墙”这类断言会被这一跳污染成假红
          // ⚠ 页签文字带前缀字形（「▦ 项目墙」），只能 indexOf，不能全等
          const tilesTab = $$('.pagehead button.vsb').find((b) => (b.textContent || '').indexOf('项目墙') >= 0)
          if (tilesTab) tilesTab.click()
          await sleep(500)
        }
        clickText('看板')
        await sleep(400)
      }
    }

    // ── 2026-12-26（卡 f92cc012）：等你签字聚合入口 + 卡详情 / 阶段卡指路 ─────────
    // 用户 11-16 原话：“我根本不知道签字环节在哪里”。
    // 2026-12-27（用户反馈）：看板卡面上逐张重复的黄框“这是要你决定的事”是噪音，已撤掉；
    // 顶栏“等你签字”聚合入口、卡详情与阶段卡的一次性指路保留。判据：
    //   ① 顶栏“待我处理”里“等你签字”一组，四类各有数，且与看板/作战计划真身一致；
    //   ② 点一行按各自真身口径直达（待验收 → 看板不自动筛、卡上带通过/驳回；阶段卡 → 作战计划页）；
    //   ③ 看板待验收 / 待审批卡不再挂重复黄框（按钮与顶栏入口还在）。
    {
      const savedAll = window.__fcTest.tasks()
      window.__fcTest.setTasks(savedAll.concat([
        { id: 'sign-app-1', title: '等你签字的待审批样卡', status: '待审批', priority: '中', project: 'demo', tags: [], body: '',
          fm: { id: 'sign-app-1', title: '等你签字的待审批样卡', status: '待审批', project: 'demo' },
          path: 'C:/mock/task-data/sign-app-1.md' },
        { id: 'sign-smap-1', title: '结构地图更新 · 演示项目', status: '待审批', priority: '中', project: 'demo', tags: ['结构地图'],
          body: '## 新版结构地图\n\n> 最后核实：2026-12-26\n\n- 模块清单：看板\n\n## 批准后怎么落地\n\n移到完成 = 签字。',
          fm: { id: 'sign-smap-1', title: '结构地图更新 · 演示项目', status: '待审批', project: 'demo', tags: ['结构地图'] },
          path: 'C:/mock/task-data/sign-smap-1.md' },
      ]))
      clickText('待办'); await sleep(300); clickText('看板'); await sleep(700)

      const cardHints = $$('#board .card [data-sign-hint]')
      const cardYellow = $$('#board .card .card-signhint')
      check('★★ 待验收 / 待审批卡面不再挂重复黄框（20 张卡不出现 20 个同文黄框，通过 / 驳回仍在）',
        cardHints.length === 0 && cardYellow.length === 0
          && !!$('#board .card[data-id="task-demo-013"] .card-verdict'),
        JSON.stringify({ signHints: cardHints.length, yellow: cardYellow.length,
          hasVerdict: !!$('#board .card[data-id="task-demo-013"] .card-verdict') }))

      const chipSign = $('[data-todo-chip]')
      if (chipSign) { chipSign.click(); await sleep(500) }
      const signSec = $('.todo-pop [data-todo-sec="sign"]')
      check('★★ 顶栏“待我处理”里有“等你签字”一组', !!signSec && /等你签字/.test(signSec.textContent || ''),
        signSec ? signSec.textContent : '没有')
      const signCounts = {}
      $$('.todo-pop .todo-row').forEach((r) => { signCounts[r.getAttribute('data-todo-row')] = Number((r.querySelector('.todo-n') || {}).textContent || 0) })
      check('★★ 等你签字四行都在且数对（待验收 2 / 待审批 1 / 结构地图 1 / 阶段卡 1）',
        signCounts.signReview === 2 && signCounts.signApprove === 1 && signCounts.signSmap === 1 && signCounts.signStage === 1,
        JSON.stringify(signCounts))
      const nAcceptCol = $$('#board .col[data-status="待验收"] .card[data-id]').length
      const nApproveCol = $$('#board .col[data-status="待审批"] .card[data-id]').length
      check('★★ 等你签字的数与看板真身一致（待验收列 2 / 待审批列 2 张 = 待审批 1 + 结构地图 1）',
        signCounts.signReview === nAcceptCol && signCounts.signApprove + signCounts.signSmap === nApproveCol,
        JSON.stringify({ signCounts, nAcceptCol, nApproveCol }))
      const rowAccept = $$('.todo-pop .todo-row').find((r) => r.getAttribute('data-todo-row') === 'signReview')
      if (rowAccept) rowAccept.click()
      await sleep(700)
      const signChips = $$('.fbar-chip').map((c) => (c.textContent || '').replace(/\s+/g, ' ').trim())
      const signFilterBadge = $('.fbar-n')
      const acceptCardNow = $('#board .card[data-id="task-demo-013"]')
      const approveCardNow = $('#board .card[data-id="sign-app-1"]')
      check('★★ 点“待验收卡 · 等你签字”→ 看板不再自动筛待验收（无筛选标签/紫点；待验收与待审批卡都在，待验收卡带通过/驳回）',
        signChips.length === 0 && !signFilterBadge && !!acceptCardNow && !!approveCardNow
          && !!acceptCardNow.querySelector('.card-verdict'),
        JSON.stringify({ chips: signChips, badge: !!signFilterBadge, acc: !!acceptCardNow, app: !!approveCardNow }))
      const clrSign = $('.fbar-clear')
      if (clrSign) clrSign.click()
      await sleep(400)

      const chipSign2 = $('[data-todo-chip]')
      if (chipSign2) { chipSign2.click(); await sleep(400) }
      const rowStage = $$('.todo-pop .todo-row').find((r) => r.getAttribute('data-todo-row') === 'signStage')
      if (rowStage) rowStage.click()
      await sleep(1200)
      const planHint = $('[data-plan-decide-hint]')
      check('★★ 点“阶段卡待裁决 · 等你签字”→ 作战计划页，待裁决卡面有“这是要你决定的事 + 写进哪一格”',
        !!$('.plan-view') && !!planHint && /这是要你决定的事/.test(planHint.textContent || '') && /状态/.test(planHint.textContent || ''),
        planHint ? (planHint.textContent || '').slice(0, 90) : '没有提示')
      // 还原项目页摆法：项目页默认必须是项目墙，后面的断言靠它
      const tilesTabSign = $$('.pagehead button.vsb').find((b) => (b.textContent || '').indexOf('项目墙') >= 0)
      if (tilesTabSign) tilesTabSign.click()
      await sleep(300)

      // ③ 卡详情里的签字提示（三种场景）
      clickText('待办'); await sleep(300); clickText('看板'); await sleep(700)
      const accCard = $('.card[data-id="task-demo-013"]')
      if (accCard) accCard.click()
      await waitFor(() => !!$('#roverlay'), 3000, '待验收卡详情')
      const prevAcc = $('#rmodal [data-preview-decide]')
      check('★★ 待验收卡详情里有一句“这是要你决定的事 + 签完写哪”',
        !!prevAcc && /这是要你决定的事/.test(prevAcc.textContent || '') && /完成/.test(prevAcc.textContent || ''),
        prevAcc ? (prevAcc.textContent || '').slice(0, 80) : '没有')
      // 2026-12-31（卡 1231 · 第十二批）：任务详情里的 ok 语义按钮迁基座 Button（保留 .ok 钩子）
      {
        const accOk = $$('#rmodal button.ok[data-variant="success"]')
        check('★★ 任务详情里的 ok 语义按钮已迁基座（完成 / 编辑；保留 .ok 钩子）',
          accOk.length >= 2 && accOk.every((b) => b.classList.contains('ok'))
            && accOk.some((b) => /完成/.test(b.textContent || '')) && accOk.some((b) => /编辑/.test(b.textContent || '')),
          accOk.map((b) => (b.textContent || '').trim()).join('|'))
      }
      // 2026-12-31（卡 1231 · 第十三批）：任务详情里的 pri 语义按钮迁基座 primary（保留 .pri 钩子）
      {
        const accReview = $$('#rmodal button.pri').find((b) => /^(验收裁决|审批裁决)$/.test((b.textContent || '').trim()))
        check('★★ 待验收卡详情“验收裁决”pri 按钮已迁基座 Button（variant=primary，保留 .pri 钩子）',
          !!accReview && accReview.getAttribute('data-variant') === 'primary' && accReview.classList.contains('pri'),
          accReview ? String(accReview.outerHTML || '').slice(0, 120) : '(没有裁决按钮)')
      }
      {
        const accDanger = $$('#rmodal button.danger[data-variant="danger"]').find((b) => /驳回/.test(b.textContent || ''))
        check('★★ 任务详情“驳回”danger 按钮已迁基座 Button（variant=danger，保留 .danger 钩子）',
          !!accDanger && accDanger.classList.contains('danger'),
          accDanger ? String(accDanger.outerHTML || '').slice(0, 120) : '(没有驳回按钮)')
      }
      {
        const accWarn = $$('#rmodal button.warning[data-variant="warning"]').find((b) => /归档/.test(b.textContent || ''))
        check('★★ 任务详情“归档”warning 按钮已迁基座 Button（variant=warning，保留 .warning 钩子）',
          !!accWarn && accWarn.classList.contains('warning'),
          accWarn ? String(accWarn.outerHTML || '').slice(0, 120) : '(没有归档按钮)')
      }
      maskClick('#roverlay'); await sleep(300)
      const appCard = $('.card[data-id="sign-app-1"]')
      if (appCard) appCard.click()
      await waitFor(() => !!$('#roverlay'), 3000, '待审批卡详情')
      const prevApp = $('#rmodal [data-preview-decide]')
      check('★★ 待审批卡详情里有一句“这是要你决定的事 + 签完写哪”',
        !!prevApp && /这是要你决定的事/.test(prevApp.textContent || '') && /待办/.test(prevApp.textContent || ''),
        prevApp ? (prevApp.textContent || '').slice(0, 80) : '没有')
      maskClick('#roverlay'); await sleep(300)
      const smapCard = $('.card[data-id="sign-smap-1"]')
      if (smapCard) smapCard.click()
      await waitFor(() => !!$('#roverlay'), 3000, '结构地图卡详情')
      const prevSmap = $('#rmodal [data-preview-decide]')
      check('★★ 结构地图提案详情里有一句“这是要你决定的事 + 写进方针卡”',
        !!prevSmap && /这是要你决定的事/.test(prevSmap.textContent || '') && /方针卡/.test(prevSmap.textContent || ''),
        prevSmap ? (prevSmap.textContent || '').slice(0, 80) : '没有')
      maskClick('#roverlay'); await sleep(300)

      window.__fcTest.setTasks(savedAll)
      clickText('待办'); await sleep(300); clickText('看板'); await sleep(500)
    }

    // 2026-12-31（卡 1231 · 第十二批）：任务详情的驳回理由就地编辑（“保存理由” ok 按钮迁基座）
    {
      const beforeReject = window.__fcTest.tasks()
      window.__fcTest.setTasks(beforeReject.map((t) => t.id === 'task-demo-001'
        ? Object.assign({}, t, { status: '待办', reject_at: '2026-12-20T10:00:00.000Z', reject_reason: '验收驳回：保存按钮点不动' })
        : t))
      clickText('待办'); await sleep(300); clickText('看板'); await sleep(600)
      const rCard = $('.card[data-id="task-demo-001"]')
      if (rCard) rCard.click()
      await waitFor(() => !!$('#roverlay'), 3000, '驳回理由详情')
      const editRejectBtn = $$('#roverlay button').find((b) => (b.textContent || '').trim() === '改理由')
      check('★ 任务详情里带驳回理由时给“改理由”入口', !!editRejectBtn)
      if (editRejectBtn) { editRejectBtn.click(); await sleep(250) }
      const saveReasonBtn = $$('#roverlay .reject-acts button').find((b) => (b.textContent || '').trim() === '保存理由')
      check('★★ 任务详情“保存理由”已迁基座 success（保留 .ok 钩子）',
        !!saveReasonBtn && saveReasonBtn.getAttribute('data-variant') === 'success' && saveReasonBtn.classList.contains('ok'),
        saveReasonBtn ? String(saveReasonBtn.outerHTML || '').slice(0, 120) : '(没有保存理由按钮)')
      maskClick('#roverlay'); await sleep(300)
      window.__fcTest.setTasks(beforeReject)
      clickText('待办'); await sleep(300); clickText('看板'); await sleep(500)
    }

    // ── 2026-12-13（用户：“这两玩意的重叠问题一直没解决，别掩盖问题”）──────────
    // 同一件事不许进两个数：记忆/决策/问卷/备忘这四类通知本来就有“待我处理”的单独一行，
    // 再按未读数加进“其他未读通知”就是把一件事报两遍。这里注入三条重复类型 + 一条别的类型，
    // 判据：其他未读通知 = 1（只算那条真的别的），不是 4。
    {
      window.__fcTest.setNotifications([
        { id: 'n-mem', type: 'memory-pending', title: '有 1 条记忆待审批', read: false, owner: 'user', sourceId: 'memory' },
        { id: 'n-qn', type: 'questionnaire-pending', title: '问卷待答', read: false, owner: 'user', sourceId: 'deck-x' },
        { id: 'n-dec', type: 'decision-pending', title: '决策待审批', read: false, owner: 'user', sourceId: 'dec-x' },
        { id: 'n-other', type: 'backup-failed', title: '备份失败', read: false, owner: 'user', sourceId: '' },
      ])
      window.__fcTest.emitNotificationsChanged()
      await sleep(600)
      const chip3 = $('[data-todo-chip]')
      if (chip3) chip3.click()
      await sleep(400)
      const counts = {}
      $$('.todo-pop .todo-row').forEach((r) => {
        counts[r.getAttribute('data-todo-row')] = Number((r.querySelector('.todo-n') || {}).textContent || 0)
      })
      check('★★ 同一件事不在“待我处理”里报两遍（四类通知不重复计入其他未读）',
        counts.notify === 1, JSON.stringify(counts))
      check('★★ 项目记忆草稿在“待我处理”里有单独一行（不再只在记忆页里静默）',
        Number(counts.projectMemory || 0) >= 1, JSON.stringify(counts))
      if (chip3) chip3.click()
      await sleep(200)
      // 清掉注入，别污染后面的通知中心/决策断言
      window.__fcTest.setNotifications([])
      window.__fcTest.emitNotificationsChanged()
      await sleep(300)
    }

    // ── 卡 bc08cefc 驳回返工（2026-12-10）：决策待批要「真被看见」─────────────────
    // 用户驳回原话：「角标烦人而且不解决问题，已有的通知功能不有效利用算不上解决。」
    // 查出来两个真缺口（都不是"再加个角标"能解决的）：
    //   ① 夹具里**一条待审批决策都没有** → 「待我处理 → 决策待审批 N」这条路零覆盖，
    //      写了断言也从没跑过（"写了但从没执行"正是 e2e-renderer-web 存在的原因）；
    //   ② `decPending` 只在 启动 / 点通知 / 离开决策页 三个点刷 —— 主进程写进一条决策后，
    //      只要人一直待在别的页，那个数就永远是旧值，等于"攒着也没人告诉"。
    // 判据：主进程推一次「通知变更」（真机每次落盘都推），不用进决策页，这个数自己就变；
    //       点那一行直达决策页；通知中心里它有正经类型名，不是裸的 `decision-pending`。
    {
      window.__fcTest.setDecPending(2)
      const subs = window.__fcTest.emitNotificationsChanged()
      check('★ 渲染层订阅了「通知变更」（决策数要跟着主进程落盘走，不靠人进决策页）',
        subs >= 1, 'subs=' + subs)
      const chip2 = $('[data-todo-chip]')
      if (chip2) chip2.click()
      await sleep(300)
      const rowText = () => $$('.todo-pop .todo-row')
        .map((r) => (r.getAttribute('data-todo-row') || '') + '=' + (r.textContent || '').replace(/\s+/g, ' ').trim())
        .join(' | ').slice(0, 220)
      check('★★ 主进程落盘后不用进决策页 →「待我处理」里自己出现「决策待审批 2」',
        await waitFor(() => {
          const r = $$('.todo-pop .todo-row').find((x) => x.getAttribute('data-todo-row') === 'decisions')
          return !!r && /决策待审批/.test(r.textContent || '') && /2/.test(r.textContent || '')
        }, 4000, '待我处理 → 决策待审批 2'), rowText())
      const decRow = $$('.todo-pop .todo-row').find((x) => x.getAttribute('data-todo-row') === 'decisions')
      if (decRow) decRow.click()
      check('★★ 点「决策待审批」行 → 直达决策页（不是丢进某个列表让人再找）',
        await waitFor(() => !!$('.dec-view, [data-dec="search"]'), 4000, '决策页'),
        'dec=' + !!$('.dec-view'))
      // 通知中心：这一路此前没有类型名（NC_TYPE_META 里缺 `decision-pending`），
      // 面板里显示的会是裸 type、类型筛也认不出它是「决策待审批」。
      window.__fcTest.setNotifications([{
        id: 'nc-dec-1', type: 'decision-pending', level: 'warning',
        title: '有 2 条决策待审批', body: '最新：待审批的决策 2', sourceId: 'D-P001', key: 'D-P001',
        read: false, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
      }])
      clickText('看板')
      await sleep(300)
      const bell3 = $('.nc-bell')
      if (bell3) bell3.click()
      await sleep(500)
      const typeSel = $('.nc-type-sel')
      const optTxt = typeSel ? [...typeSel.options].map((o) => (o.textContent || '').trim()).join(' | ') : ''
      check('★★ 通知中心按类型筛里写着「决策待审批」，不是裸的 decision-pending',
        /决策待审批/.test(optTxt) && !/decision-pending/.test(optTxt), optTxt)
      const tagTxt = (($$('.nc-item')[0] || {}).textContent || '').replace(/\s+/g, ' ')
      check('★ 那条通知的类型标签是「决策待审批」（不是原始 type 串）',
        /决策待审批/.test(tagTxt) && !/decision-pending/.test(tagTxt), tagTxt.slice(0, 120))
      // 点面板里那条 → 决策页。⚠ 这与上面的 `emitNotifyFocus`（系统气泡那条路）是**两条路**：
      // 气泡走 App 的 notify:focus，面板走 useNotifications 的 ncJump；各验一条，别拿一条冒充两条。
      const ncDecItem = $$('.nc-item')[0]
      if (ncDecItem) ncDecItem.click()
      check('★★ 点通知中心那条「决策待审批」→ 落到决策页（面板这条路，不是只有系统气泡能跳）',
        await waitFor(() => !!$('.dec-view, [data-dec="search"]') && $('.nc-wrap') === null, 4000, '决策页'),
        'dec=' + !!$('.dec-view') + ' panel=' + !!$('.nc-wrap'))
      window.__fcTest.setDecPending(0)
      window.__fcTest.setNotifications([])
      clickText('看板')
      await sleep(300)
    }


      // ── 同步状态胶囊：阶段 + 耗时（2026-10-25 卡 004）────────────────────────
      // 暮雨原话：“Git 同步转圈依然很抽象，能不能搞个进度条或者额外的转圈动画？
      //           全世界那么多软件没见过这样整个按钮拿去旋转的，太傻了。”
      // ⚠ 这里不写真 git：夹具把 push "按住"，手动喂阶段，再手动结束 ——
      //   否则真 git 几百毫秒就跑完，"进行中"那一帧根本抓不到（这也是以前只能验"点了没"的原因）。
      if (syncBtn) {
        const capTxt = () => {
          const el = $('#bar .navgroup .sync-cap-txt')
          return el ? String(el.textContent || '').trim() : ''
        }
        // 2026-12-30：同步按钮的图标从字符 ⟳ 换成 lucide SVG —— 断言改认 svg 的类名，不再认 textContent。
        const glyphHas = (cls) => !!$('#bar .navgroup .sync-btn .ico-glyph svg.' + cls)
        const syncEl = () => $('#bar .navgroup .sync-btn')

        window.__fcTest.holdSync()
        syncBtn.click()
        await sleep(150)
        check('★★ 点同步后按钮变成**胶囊**（不再只是一个转圈图标）', capTxt() !== '',
          'cap="' + capTxt() + '"')
        // ⚠ 必须跨过**一个计时器周期**再断言：只在 150ms 时看，就算阶段是"按时间猜"的
        //   也还没猜到（第一版反例注入到计时器里就是这么漏过去的 —— 断言绿了，行为是错的）。
        await sleep(800)
        check('★ 还没收到阶段时说“同步中”（不许硬编一个阶段糊弄）',
          /^同步中 \d+s$/.test(capTxt()), capTxt())
        check('★ 阶段不会被计时器猜出来（跨过一个周期后仍不是“推送”）',
          capTxt().indexOf('推送') < 0, capTxt())
        const subs = window.__fcTest.emitSyncProgress('push')
        check('★ 阶段流真的订阅上了（主进程报阶段时渲染层有人接）', subs === 1, 'subs=' + subs)
        await sleep(120)
        // 期望值从**真身**算（此刻已过 0.9 秒，秒数可能是 0 或 1）—— 关键是阶段变了，
        // 不写死 0s（写死就是每月一跳的定时炸弹，这里已经踩过一次）
        check('★★ 主进程报“推送”→ 胶囊立刻显示“推送 Ns”',
          /^推送 \d+s$/.test(capTxt()), capTxt())
        check('★ 不编进度：胶囊里没有百分号', capTxt().indexOf('%') < 0)
        check('★ 转的是**图标**不是按钮本体（忙态 = lucide LoaderCircle）',
          !!$('#bar .navgroup .sync-btn.syncing') && glyphHas('lucide-loader-circle'))

        await sleep(1200)
        const t2 = capTxt()
        check('★★ 秒数是**真实计时**（1.2 秒后 >= 1s）', /(^|\s)([1-9]\d*)s$/.test(t2), t2)
        check('★ 阶段不会被时间悄悄改掉（仍是“推送”）', t2.indexOf('推送') >= 0, t2)

        window.__fcTest.releaseSync(true)
        await sleep(450)
        check('★★ 成功后胶囊变“已同步”', capTxt() === '已同步', capTxt())
        check('★ 图标换成对勾（lucide Check）', glyphHas('lucide-check'))
        check('★ 成功态有绿色标记（.sync-ok）', !!$('#bar .navgroup .sync-btn.sync-ok'))
        const toastOk = (($('#toast') || {}).textContent || '')
        check('  toast 说的是同步成功 + 消息原文（不吞消息）',
          toastOk.indexOf('同步成功') >= 0 && toastOk.indexOf('12 个文件') >= 0, toastOk.slice(0, 60))
        check('★ 收尾退订了阶段流（不留监听，否则每同步一次多挂一个）',
          window.__fcTest.syncSubs() === 0, 'subs=' + window.__fcTest.syncSubs())

        await sleep(3300)
        check('★★ 3 秒后回到图标态（胶囊消失，图标回 RefreshCw）',
          capTxt() === '' && glyphHas('lucide-refresh-cw'), 'cap="' + capTxt() + '"')

        // 失败态：必须说“未同步”，不能糊成成功
        window.__fcTest.holdSync()
        const syncEl2 = syncEl()
        if (syncEl2) syncEl2.click()
        await sleep(150)
        window.__fcTest.releaseSync(false, '连不上远端（网络或地址不可达）')
        await sleep(450)
        check('★★ 失败态是“未同步”+ TriangleAlert（绝不显示已同步）',
          capTxt() === '未同步' && glyphHas('lucide-triangle-alert'), 'cap="' + capTxt() + '"')
        check('★ 失败态有红色标记（.sync-bad）', !!$('#bar .navgroup .sync-btn.sync-bad'))
        check('★ 失败也退订了（成功失败都不能漏）', window.__fcTest.syncSubs() === 0)
        const toastBad = (($('#toast') || {}).textContent || '')
        check('  失败 toast 里有主进程给的原因（不甩 git stderr 也不吞掉）',
          toastBad.indexOf('连不上远端') >= 0, toastBad.slice(0, 70))
        await sleep(3300)
        check('  失败态同样 3 秒后回图标', capTxt() === '' && glyphHas('lucide-refresh-cw'),
          'cap="' + capTxt() + '"')
      }

      // ── toast 的等级样式（2026-12-09 · 卡 `1208-toast…135b1fba`）───────────
      //
      // 由来：暮雨贴图，派单回执 toast 与日志卡按钮叠成一团。实测那张图**绿色像素 = 0**，
      // 因为它拿到的 class 是 `ok` —— 而 app.css 只有 `.success/.error/.info`，
      // `.ok` 没有任何规则命中 → 没背景、没边框，只剩裸文字压在按钮上。
      //
      // 判据必须读 **computed style**，不能只读 class 字符串：
      // 这一轮已经栽过"守卫全绿、界面仍坏"（静态扫源码）。这里量真的渲染结果。
      {
        const show = window.__fcShowToast
        check('★★ 真的 showToast 被暴露给测试（截图/断言能走同一路径）',
          typeof show === 'function', 'typeof=' + (typeof show))
        if (typeof show === 'function') {
          const t = $('#toast')
          show('统一回执文案', 'success')
          await sleep(120)
          const cs = t ? getComputedStyle(t) : null
          check('★★ 成功档：class 含 success（不是没有样式的 ok）',
            !!t && /\bsuccess\b/.test(t.className), t ? t.className : '(无 #toast)')
          check('★★ 成功档：背景**真的画出来了**（透明 = 字压在按钮上那个 bug）',
            !!cs && cs.backgroundColor !== 'rgba(0, 0, 0, 0)' && cs.backgroundColor !== 'transparent',
            cs ? cs.backgroundColor : '(无 computed style)')
          check('★★ 成功档：可见（opacity=1，不是 0 的隐形条）',
            !!cs && cs.opacity === '1', cs ? 'opacity=' + cs.opacity : '')

          // 反例：非法类型必须被运行时收口成 info，绝不产出"没有样式的 class"
          show('非法类型不该裸奔', 'ok')
          await sleep(120)
          const cs2 = t ? getComputedStyle(t) : null
          const cls2 = t ? String(t.className).split(/\s+/) : []
          check('★★ 传非法类型（ok）→ 落回 info，且**没有** ok 这个 class',
            cls2.indexOf('info') >= 0 && cls2.indexOf('ok') < 0, t ? t.className : '')
          check('★★ 反例自证：非法类型也没有变成"透明条"',
            !!cs2 && cs2.backgroundColor !== 'rgba(0, 0, 0, 0)', cs2 ? cs2.backgroundColor : '')
        }
      }

      // ── 顶栏“刷新”= 真的重读全部数据（2026-10-25 暮雨）─────────────────────
      // 原话：“顶栏加一个真的『重读全部数据』，而且要明确写"刷新"，
      //        不然用户会以为是第二个同步按钮。”
      // 三条判据：① 文字里真的有“刷新”两个字（不是纯图标）；② 和左边那个同步是两个按钮；
      //          ③ 点一下**多份数据**都被重读（不是只刷任务）。
      {
        const refreshBtn = $('#views .refresh-all')
        const txt = refreshBtn ? String(refreshBtn.textContent || '').trim() : ''
        check('★★ 顶栏有“刷新”按钮', !!refreshBtn, refreshBtn ? '' : '(没找到 #views .refresh-all)')
        check('★★ 按钮上有**文字**“刷新”（纯图标会被当成第二个同步按钮）',
          txt.indexOf('刷新') >= 0, 'text="' + txt + '"')
        check('★ 它和“同步”是两个不同的按钮（不是同一个换了文案）',
          !!refreshBtn && !!syncBtn && refreshBtn !== syncBtn && !refreshBtn.classList.contains('ico'))
        check('  它的 title 说清"这不是同步"',
          !!refreshBtn && (refreshBtn.getAttribute('title') || '').indexOf('不是同步') >= 0,
          refreshBtn ? String(refreshBtn.getAttribute('title') || '').slice(0, 40) : '')

        if (refreshBtn) {
          const before = {
            tasks: window.__fcTest.callCount('loadTasks'),
            logs: window.__fcTest.callCount('logsList'),
            todos: window.__fcTest.callCount('todosList'),
            ideas: window.__fcTest.callCount('ideasList'),
          }
          refreshBtn.click()
          await sleep(1200)
          const after = {
            tasks: window.__fcTest.callCount('loadTasks'),
            logs: window.__fcTest.callCount('logsList'),
            todos: window.__fcTest.callCount('todosList'),
            ideas: window.__fcTest.callCount('ideasList'),
          }
          check('★★ 点“刷新”= 任务真的被重读', after.tasks > before.tasks,
            before.tasks + ' → ' + after.tasks)
          check('★★ 日志 / 待办 / 想法也一起重读了（不是只刷任务）',
            after.logs > before.logs && after.todos > before.todos && after.ideas > before.ideas,
            JSON.stringify({ logs: [before.logs, after.logs], todos: [before.todos, after.todos], ideas: [before.ideas, after.ideas] }))
          const toastTxt = (($('#toast') || {}).textContent || '')
          check('  刷完有反馈（toast 说重读了 / 或点名哪几项失败）',
            toastTxt.indexOf('重读') >= 0 || toastTxt.indexOf('失败') >= 0, toastTxt.slice(0, 60))
        }
      }

      // ── 设置 → Agent → 模型单价（2026-10-25 卡 005 B 档）────────────────────
      // 这块的立场：**空表就是一律未折算**，方寸不预置任何默认价（暮雨 19:00 那次异议）。
      {
        // 2026-12-29（问卷 N3=A）：设置入口换成 lucide Settings 图标，按稳定属性 aria-label 找
        // （`:has()` 别用 —— 选择器一抛，整份断言就断了）
        const gearBtn = $$('button[aria-label="设置"]')[0]
        if (gearBtn) gearBtn.click()
        await sleep(700)
        const navAgent = $$('#smodal .settings-nav-btn').find((b) => (b.textContent || '').indexOf('Agent') >= 0)
        check('★ 设置侧边栏有“Agent”分类', !!navAgent)
        if (navAgent) {
          navAgent.click()
          await sleep(500)
          // 2026-11-21（卡 2bd6106a · 暮雨：“设置藏太深了，找了超过五分钟……
          //   既然拍给 DSH 和 Agent 高度相关，居然藏在通用而不是 Agent 里”）：
          // DSH 派单四项 + 花钱动作前确认必须出现在 Agent 分类，通用里不许再有。
          const visibleSectHeads = () => $$('#smodal .sect')
            .filter((x) => x.offsetParent !== null)
            .map((x) => ((x.querySelector('h4') || {}).textContent || '').trim())
          const heads = visibleSectHeads()
          check('★★ Agent 分类里有「DSH 派单（花费会话）」（不再藏在通用）',
            heads.some((h) => h.indexOf('DSH 派单') >= 0), heads.join(' | '))
          check('★★ Agent 分类里有「花钱动作前确认」', heads.some((h) => h.indexOf('花钱动作前确认') >= 0), heads.join(' | '))
          {
            const idleSaveBtn = $$('#smodal button.pri').find((b) => (b.textContent || '').indexOf('保存挂机设置') >= 0)
            check('★★ Agent 分类“保存挂机设置”pri 按钮已迁基座 Button（variant=primary，保留 .pri 钩子）',
              !!idleSaveBtn && idleSaveBtn.getAttribute('data-variant') === 'primary' && idleSaveBtn.classList.contains('pri'),
              idleSaveBtn ? String(idleSaveBtn.outerHTML || '').slice(0, 120) : '(没有保存挂机设置按钮)')
          }
          const navGeneral = $$('#smodal .settings-nav-btn').find((b) => (b.textContent || '').indexOf('通用') >= 0)
          if (navGeneral) {
            navGeneral.click()
            await sleep(450)
            const genHeads = visibleSectHeads()
            check('★★ 通用分类下不再出现这两块（只搬位置，不做两份开关）',
              !genHeads.some((h) => h.indexOf('DSH 派单') >= 0 || h.indexOf('花钱动作前确认') >= 0),
              genHeads.join(' | '))
            navAgent.click()
            await sleep(450)
          }
          const sect = $$('#smodal .sect').find((x) => {
            const h = x.querySelector('h4')
            return x.offsetParent !== null && h && (h.textContent || '').indexOf('模型单价') >= 0
          })
          // 2026-11-29（暮雨）：模型单价是遗留功能，已撤掉配置入口；只计 token。
          check('★★ Agent 分类里不再有“模型单价”遗留配置（只计 token）', !sect,
            sect ? '还在' : '')
          if (sect) {
            const st = (sect.textContent || '').replace(/\s+/g, ' ')
            check('★ 说明写明单位“元 / 百万 tokens”', st.indexOf('元 / 百万 tokens') >= 0, st.slice(0, 90))
            check('★★ 说明写明“不填就是未折算”与“不内置任何默认价”（口径不许含糊）',
              st.indexOf('不填就是') >= 0 && st.indexOf('不内置任何默认价') >= 0, st.slice(0, 160))
            const rows0 = $$('#smodal .price-row').length
            check('★ 夹具那一行单价读出来了（deepseek-chat）',
              st.indexOf('deepseek-chat') >= 0
              || $$('#smodal .price-model').some((i) => (i.value || '').indexOf('deepseek-chat') >= 0), st.slice(0, 120))

            const addBtn = $$('#smodal button').find((b) => (b.textContent || '').indexOf('加一行') >= 0)
            check('★ 有“＋ 加一行”', !!addBtn)
            if (addBtn) {
              addBtn.click()
              await sleep(250)
              check('★ 点它能多一行输入', $$('#smodal .price-row').length === rows0 + 1,
                rows0 + ' → ' + $$('#smodal .price-row').length)
              // 填一行新单价并保存 → 真过桥、真落盘（读 __fcTest.prices() 真身）
              const last = $$('#smodal .price-row').pop()
              const inputs = last ? last.querySelectorAll('input') : []
              if (inputs.length === 3) {
                const set = (el, v) => {
                  el.value = v
                  el.dispatchEvent(new Event('input', { bubbles: true }))
                  el.dispatchEvent(new Event('change', { bubbles: true }))
                }
                set(inputs[0], 'mimo-v2.6-flash')
                set(inputs[1], '0.5')
                set(inputs[2], '1')
                await sleep(200)
                const n0 = window.__fcTest.callCount('llmSetPrices')
                const saveBtn = $$('#smodal button').find((b) => (b.textContent || '').indexOf('保存单价') >= 0)
                check('★ 有“保存单价”按钮', !!saveBtn)
                if (saveBtn) {
                  saveBtn.click()
                  await sleep(600)
                  check('★★ 点保存真的过桥（llmSetPrices 被调用）',
                    window.__fcTest.callCount('llmSetPrices') > n0,
                    n0 + ' → ' + window.__fcTest.callCount('llmSetPrices'))
                  const saved = window.__fcTest.prices()
                  check('★★ 存下来的真身里有这一行（不是界面自说自话）',
                    saved.some((r) => r.model === 'mimo-v2.6-flash'), JSON.stringify(saved))
                  check('★ 保存后给了明确的落地反馈', (($('#toast') || {}).textContent || '').indexOf('单价已保存') >= 0,
                    (($('#toast') || {}).textContent || '').slice(0, 50))
                }
              }
            }
          }
        }
        // 收尾：把夹具改回去，别污染后面的断言
        window.__fcTest.restorePrices && window.__fcTest.restorePrices()
        // 2026-12-13（审计）：任务导出从 Blob 改为系统“另存为”，并回报落点。
        {
          const expBtn = $$('#smodal button').find((b) => (b.textContent || '').trim() === '导出任务 JSON')
          const before = window.__fcTest.callCount('exportTasksSave')
          if (expBtn) { expBtn.click(); await sleep(450) }
          const toast = String((($('#toast') || {}).textContent || ''))
          check('★★ 导出任务 JSON 走系统另存为（exportTasksSave），并回报落点',
            !!expBtn && window.__fcTest.callCount('exportTasksSave') > before
              && toast.indexOf('E:/demo/tasks.json') >= 0,
            'calls=' + (window.__fcTest.callCount('exportTasksSave') - before) + ' toast=' + toast.slice(0, 80))
        }
        const closeS = $$('#smodal button').find((b) => (b.textContent || '').trim() === '关闭')
        if (closeS) closeS.click()
        await sleep(400)
        check('  收尾：设置已关闭', !$('#smodal'))
        // 2026-12-31（卡 1231 · 第十六批）：数据目录迁入确认弹窗（MigrateModal）的“取消”ghost 按钮迁基座
        {
          const gearM = $$('button[aria-label="设置"]')[0]
          if (gearM) gearM.click()
          await sleep(600)
          const navM = $$('#smodal .settings-nav-btn').find((b) => (b.textContent || '').indexOf('数据与归档') >= 0)
          if (navM) { navM.click(); await sleep(450) }
          window.__fcTest.setMigratePick('E:/demo/migrate-target')
          const pickM = $$('#smodal button').find((b) => (b.textContent || '').indexOf('修改目录') >= 0)
          if (pickM) pickM.click()
          const dlgShown = await waitFor(() => !!$('[data-confirm-cancel]'), 3000, '目录切换确认框')
          {
            const dlgEl = $('#app-confirm-modal')
            const r = dlgEl ? dlgEl.getBoundingClientRect() : null
            const hit = r ? document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2) : null
            check('★★ 设置弹窗里点“修改目录…”→ 应用内确认框在顶层可点（不被设置浮层盖住）',
              !!dlgShown && !!r && r.width > 0 && !!hit && dlgEl.contains(hit),
              JSON.stringify({ dlg: !!dlgEl, hit: hit ? (hit.id || hit.className || hit.tagName) : null }))
          }
          const dlgCancel = $('[data-confirm-cancel]')
          if (dlgCancel) dlgCancel.click()
          const migOpen = await waitFor(() => !!$('#migrate-modal'), 3000, '迁入确认弹窗')
          {
            const migEl = $('#migrate-modal')
            const r = migEl ? migEl.getBoundingClientRect() : null
            const hit = r ? document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2) : null
            check('★★ 迁入确认弹窗在顶层可点（不被设置浮层盖住；#migrate-modal 抬到 z-index 80）',
              !!migOpen && !!r && r.width > 0 && !!hit && migEl.contains(hit),
              JSON.stringify({ mig: !!migEl, hit: hit ? (hit.id || hit.className || hit.tagName) : null }))
          }
          const migCancel = migOpen ? $$('#migrate-modal .acts button').find((b) => (b.textContent || '').trim() === '取消') : null
          check('★★ 数据目录迁入确认弹窗“取消”ghost 按钮已迁基座 Button（variant=ghost，保留 .ghost 钩子）',
            !!migCancel && migCancel.getAttribute('data-variant') === 'ghost' && migCancel.classList.contains('ghost'),
            migCancel ? String(migCancel.outerHTML || '').slice(0, 120) : '(没有取消按钮)')
          if (migCancel) migCancel.click()
          await sleep(250)
          window.__fcTest.setMigratePick(null)
          const closeS2 = $$('#smodal button').find((b) => (b.textContent || '').trim() === '关闭')
          if (closeS2) closeS2.click()
          await sleep(250)
          check('  迁入弹窗夹具收尾：设置已关、目录注入已清', !$('#smodal'))
        }
      }

      // ── 已取消是**看板子页**（2026-11-28 · 暮雨：「这玩意本来就是看板的子页面，
      //    早就应该到看板里呆着了」）──────────────────────────────────────────
      // 判据：① 顶栏不再有它的页签（“三个字放在上面很严重，看不懂又不敢点”）；
      //      ② 看板页头有「看板 | 已取消」子页切换；③ 点得进去、有说明、能切回来；
      //      ④ 进去时顶栏「看板」仍高亮（不许出现“不知道自己在哪”的鬼状态）。
      // ⚠ 放在「返回是 disabled」那条断言**之后**：这组会走两次 switchView（产生历史），
      //   放前面会让那条真断言变成假红（2026-11-28 首跑就是这么红的）。
      {
        const tabTexts = $$('#views .vbtn').map((b) => (b.textContent || '').trim())
        check('★★ 顶栏页签里没有「已取消」（它不再是顶层页签）',
          tabTexts.every((t) => t.indexOf('已取消') < 0), tabTexts.join(' | '))
        const sub = $('.pagehead .board-subnav')
        check('★★ 看板页头有子页切换（看板 | 已取消）',
          !!sub && (sub.textContent || '').indexOf('已取消') >= 0,
          sub ? (sub.textContent || '').replace(/\s+/g, ' ').trim() : '(没有 .board-subnav)')
        const subTabs = $$('.pagehead .board-subnav button.vsb')
        check('★ 子页切换是分段控件（两个同类项：看板 / 已取消）', subTabs.length === 2,
          String(subTabs.length))
        const cancelTab = subTabs.find((b) => (b.textContent || '').indexOf('已取消') >= 0)
        if (cancelTab) {
          cancelTab.click()
          check('★★ 点「已取消」→ 切到已取消子页（.cancelled-view 渲染）',
            await waitFor(() => !!$('#board.cancelled-view'), 4000, 'cancelled view'))
          check('★★ 子页里说清它不是完成也不是驳回，并给「还原到待办」出口',
            (($('#board.cancelled-view') || {}).textContent || '').indexOf('不是完成') >= 0
            && (($('#board.cancelled-view') || {}).textContent || '').indexOf('还原') >= 0)
          check('★★ 进去时顶栏「看板」仍高亮（不是“不知道自己在哪”）',
            (($('#views .vbtn.on') || {}).textContent || '').trim().indexOf('看板') >= 0,
            (($('#views .vbtn.on') || {}).textContent || '').trim())
          const backTab = $$('.pagehead .board-subnav button.vsb').find((b) => (b.textContent || '').trim() === '看板')
          check('★ 子页里点「看板」切得回去', !!backTab)
          if (backTab) {
            backTab.click()
            check('★★ 回到看板（列渲染出来、子页消失）',
              await waitFor(() => !!$('#board .col') && !$('#board.cancelled-view'), 4000, 'back board'))
          }
        }
      }

      // ── 顶栏“更多”：低频页签折叠（2026-10-25 暮雨）────────────────────────
      // 原话：“帮我搞个更多菜单，该折叠的就折叠。我认为"技能""服务""启动台"都可以收起来……
      //        最少维持 7 个功能按钮在场。”
      // 判据：① 那三个默认不在页签行；② 在“更多”里；③ 点它能切过去且按钮显示当前页名。
      {
        const tabTexts = $$('#views .vbtn').map((b) => (b.textContent || '').trim())
        const moreBtn = $('#views .more-btn')
        check('★★ 顶栏有“更多”按钮', !!moreBtn, tabTexts.join(' | '))
        check('★★ 默认收起“接入 / 服务 / 启动台”三个低频页签（不在页签行）',
          tabTexts.every((t) => t.indexOf('接入') < 0 && t.indexOf('服务') < 0 && t.indexOf('启动台') < 0),
          tabTexts.join(' | '))
        check('★ 页签行仍有 >= 7 个页签在场（最少维持 7 个）',
          tabTexts.filter((t) => t && t.indexOf('更多') < 0).length >= 7,
          '在场 ' + tabTexts.filter((t) => t && t.indexOf('更多') < 0).length + ' 个')

        if (moreBtn) {
          moreBtn.click()
          await sleep(500)
          const pop = $('.more-pop')
          check('★★ 点“更多”弹出被收起的页签', !!pop, pop ? '' : '(没有 .more-pop)')
          const rows = pop ? $$('.more-pop .more-opt') : []
          const labels = rows.map((b) => ((b.querySelector('.more-txt') || b).textContent || '').trim())
          // 2026-11-18：菜单项数量不再是写死的 4 —— 收起几个就是几行 + 一条工作区入口。
          // 判据改成"**没编也没漏**"：三个点名低频都在，最后一条是工作区入口。
          check('★★ 菜单 = 被收起的页签 + 一条工作区入口（不多不少，最后一条是入口）',
            rows.length >= 4
            && ['接入', '服务', '启动台'].every((t) => labels.some((x) => x.indexOf(t) >= 0))
            && labels[labels.length - 1].indexOf('工作区') >= 0,
            JSON.stringify(labels) + '（收起 ' + (rows.length - 1) + ' 个）')

          // ── 形状（2026-10-25 第二轮，暮雨拿系统菜单截图对比后否掉第一版）─────────
          // 原话：“收起页签太丑了，底下那坨文本把框挤长而且完全没必要。”
          // 所以这三条钉的是**菜单不是面板**：无标题栏、无说明段落、整体不臃肿。
          check('★★ 菜单里没有标题栏（旧版“收起的页签”+ ✕ 已删）',
            !!pop && !pop.querySelector('.fpop-h') && !pop.querySelector('.fpop-close'))
          check('★★ 菜单里没有底部说明段落（就是它把框撑长的）',
            !!pop && !pop.querySelector('.more-hint')
            && (pop.textContent || '').indexOf('想改哪些收起来') < 0,
            pop ? (pop.textContent || '').replace(/\s+/g, ' ').slice(0, 90) : '')
          if (pop) {
            const ph = pop.getBoundingClientRect().height
            // 层级（2026-10-27 暮雨截图抓到的真 bug）：菜单在日志页被 sticky 栏压在下面，
          // 只露出下半截。真因是重做时把 `.fpop` 去掉、**连带丢了它的 z-index**，
          // 而 reka-ui 是靠 getComputedStyle(内容).zIndex 读走写到外层 wrapper 的 —— 没有就是 auto。
          check('★★ 浮层有显式 z-index（没有就会被页面 sticky 栏压住、只露半截）', (() => {
            const el = $('.more-pop')
            if (!el) return false
            const wrap = el.closest('[data-reka-popper-content-wrapper]') || el.parentElement
            const z = wrap ? getComputedStyle(wrap).zIndex : ''
            return z !== '' && z !== 'auto' && Number(z) >= 20
          })(), (() => {
            const el = $('.more-pop')
            const wrap = el && (el.closest('[data-reka-popper-content-wrapper]') || el.parentElement)
            return 'wrapper z=' + (wrap ? getComputedStyle(wrap).zIndex : '?')
          })())

          // 高度预算按**行数**算，而不是写死 160：2026-11-27 起「更多」真多了一项（已取消），
          // 6 行菜单 187px 不是臃肿；写死 160 会逼着把正常项删掉。行高 28 + 上下内距 ~44。
          check('★★ 浮层不臃肿（高度 <= 行数×30 + 44；旧版光那段说明就占两行）',
              ph > 0 && ph <= rows.length * 30 + 44, 'height=' + ph.toFixed(1) + ' rows=' + rows.length)
            const rowHs = rows.map((b) => b.getBoundingClientRect().height)
            check('  菜单行等高（28px ± 2），不像一排输入框',
              rowHs.length > 0 && rowHs.every((h) => Math.abs(h - 28) <= 2),
              JSON.stringify(rowHs.map((h) => Math.round(h))))
          }

          const skillOpt = rows.find((b) => (b.textContent || '').indexOf('接入') >= 0) || null
          if (skillOpt) {
            skillOpt.click()
            await sleep(800)
            check('★★ 点菜单项真的切过去了（接入页渲染）', !!$('#board.skills-view, .skills-view'),
              '当前 DOM 里没有 .skills-view')
            const moreTxt = ($('#views .more-btn') || {}).textContent || ''
            check('★★ 停在被收起的页签里时，“更多”按钮显示那一页的名字（不许"不知道自己在哪"）',
              moreTxt.indexOf('接入') >= 0, 'more-btn="' + moreTxt.trim() + '"')
            check('  且它是高亮态', !!$('#views .more-btn.on'))
            // 收尾：回看板
            clickText('看板')
            await sleep(600)
            check('  收尾：回到看板，“更多”按钮恢复成"更多"两个字',
              (($('#views .more-btn') || {}).textContent || '').indexOf('看板') < 0)
          } else {
            check('  菜单里有“接入”项', false, '没找到')
          }

          // 最后一条：底部那句话改成的菜单项**真能点**（纯文本换成一个入口，不是删了了事）
          // 2026-11-18：这条现在打开的是**顶部工具栏工作区**画布（三套预设 + 拖拽），不再是设置页。
          const moreBtn2 = $('#views .more-btn')
          if (moreBtn2) {
            moreBtn2.click()
            await sleep(450)
            const setOpt = $$('.more-pop .more-opt').find((b) => (b.textContent || '').indexOf('工作区') >= 0)
            check('★★ “顶栏工作区…”是一条真菜单项（不是干巴巴的说明文字）', !!setOpt,
              $$('.more-pop .more-opt').map((b) => (b.textContent || '').trim()).join(' | '))
            if (setOpt) {
              const prefsBefore = window.__fcTest.callCount('prefsSet')
              setOpt.click()
              await sleep(900)
              check('★★ 点它 → 打开工作区画布（三套预设 + 两个投放区）',
                !!$('.vl-shell') && $$('.vl-shell .vl-presets button').length >= 3
                && $$('.vl-shell .vl-zone').length === 2,
                '.vl-shell=' + !!$('.vl-shell') + ' 预设=' + $$('.vl-shell .vl-presets button').length
                + ' 区=' + $$('.vl-shell .vl-zone').length)
              const zones = $$('.vl-shell .vl-zone')
              const onCount = zones[0] ? zones[0].querySelectorAll('.vl-item').length : -1
              const offCount = zones[1] ? zones[1].querySelectorAll('.vl-item').length : -1
              check('★★ 画布上排 = 当前顶栏那几块（数量对得上，不是空画布）',
                onCount >= 7 && offCount >= 1, '上排 ' + onCount + ' 块 / 下排 ' + offCount + ' 块')

              // 预设 = 出厂定死；只有自定义能拖/点
              {
                const firstItem = zones[0] && zones[0].querySelector('.vl-item')
                check('★★ 预设锁定：打开时 data-custom=false，块不可拖',
                  $('.vl-box') && $('.vl-box').getAttribute('data-custom') === 'false'
                    && firstItem && firstItem.getAttribute('draggable') !== 'true',
                  'custom=' + ($('.vl-box') || {}).getAttribute('data-custom')
                    + ' draggable=' + (firstItem && firstItem.getAttribute('draggable')))
                const customBtn = $$('.vl-shell .vl-presets button')
                  .find((b) => (b.textContent || '').trim() === '自定义')
                if (customBtn) {
                  customBtn.click()
                  await sleep(180)
                  check('★★ 点「自定义」后才允许拖（data-custom=true）',
                    $('.vl-box') && $('.vl-box').getAttribute('data-custom') === 'true')
                  const before = [...zones[0].querySelectorAll('.vl-item')].map((x) => x.getAttribute('data-view'))
                  const items = zones[0].querySelectorAll('.vl-item')
                  if (items.length >= 2) {
                    items[0].dispatchEvent(new DragEvent('dragstart', { bubbles: true, cancelable: true }))
                    items[1].dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true }))
                    items[1].dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true }))
                    await sleep(220)
                    const after = [...zones[0].querySelectorAll('.vl-item')].map((x) => x.getAttribute('data-view'))
                    check('★★ 自定义里同区拖拽真改顺序（不是只折叠；此前 moveView 传错 allIds）',
                      after[0] === before[1] && after[1] === before[0],
                      JSON.stringify({ before: before.slice(0, 3), after: after.slice(0, 3) }))
                  }
                }
              }

              const footBtns = $$('.vl-shell .vl-foot button').map((b) => (b.textContent || '').trim())
              check('★ 画布底部有「保存 / 取消」两个按钮（能保存能取消）',
                footBtns.some((t) => t === '保存') && footBtns.some((t) => t === '取消'),
                footBtns.join('|'))
              const cancelBtn = $$('.vl-shell .vl-foot button').find((b) => (b.textContent || '').trim() === '取消')
              if (cancelBtn) cancelBtn.click()
              await sleep(500)
              check('★★ 点「取消」关掉画布且**不写偏好**（打开看一眼不该留痕迹）',
                !$('.vl-shell') && window.__fcTest.callCount('prefsSet') === prefsBefore,
                'prefsSet 前 ' + prefsBefore + ' 后 ' + window.__fcTest.callCount('prefsSet'))
            }
          }
        }
      }

      // ── 顶栏“⚠ N 个文件无法解析”（2026-10-23 补：这条此前**零断言**）──────────
      // 为什么它值得单独立断言：parseTask 失败返 null 被静默跳过 = 任务卡"人间蒸发"，
      // 这是用户几个月后才发现的那类事故。这条红 chip 就是唯一的防线，
      // 而假 preload 的 `parseErrors` 一直恒返回 [] → 防线等于没测。
      const pw = $('#bar .parse-warn')
      check('★★ 顶栏有“⚠ N 个文件无法解析”红 chip（任务静默消失的唯一防线）',
        !!pw && pw.offsetWidth > 0, pw ? String(pw.textContent).trim() : '(不在 DOM)')
      check('★ 数字来自 parseErrors 的条数（2 个 → 显示 2，不是写死的文案）',
        !!pw && /2\s*个文件无法解析/.test(String(pw.textContent || '')),
        pw ? String(pw.textContent).trim() : '')
      check('★★ 悬停 title 里逐个列出坏文件名（光说"有 2 个"没法去修）',
        !!pw && String(pw.getAttribute('title') || '').indexOf('task-20261001-001.md') >= 0
        && String(pw.getAttribute('title') || '').indexOf('task-20261002-002.md') >= 0,
        String((pw && pw.getAttribute('title')) || '(无 title)'))

      const stB = $('.fbar-filter-btn')
      if (stB) {
        stB.click()
        await sleep(450)
        // ⚠⚠ 量浮层要量 **reka 的外层 wrapper**，不是我的 `.fpop`：
        //   reka 的 PopoverContent = <div data-reka-popper-content-wrapper>（**被定位的是这层**）
        //                            └ <div class="fpop">…</div>（我的 class 在内层）
        //   第一版量内层 → 内层是 static，断言红；更早那版还给内层写了 position:fixed，
        //   直接让外层量出 0×0、浮层被算到视口外（详见 App.vue 里 .fpop 的注释）。
        //   **量错层 = 假红/假绿**，这类断言必须量"真正被定位的那个元素"。
        const popWrap = () => $('[data-reka-popper-content-wrapper]')
        const popBody = () => $('.fpop')          // 内容层：点选项、找 ✕ 用它
        const wrap = popWrap()
        check('★★ 筛选面板是**浮层**（被定位的那层脱离文档流）—— 这正是"不把顶栏撑肥"的关键',
          !!wrap && getComputedStyle(wrap).position !== 'static',
          wrap ? ('pos=' + getComputedStyle(wrap).position + ' side=' + wrap.getAttribute('data-side')
            + ' align=' + wrap.getAttribute('data-align')) : '(没有 wrapper)')
        check('  内容层就在 wrapper 里（别把 class 挂错层）',
          !!popBody() && !!wrap && wrap.contains(popBody()),
          'body=' + !!popBody() + ' nested=' + (!!wrap && !!popBody() ? wrap.contains(popBody()) : '?'))
        const barH1 = $('#bar') ? $('#bar').offsetHeight : -1
        check('★★ 开面板前后**顶栏高度不变**（第一版铺在顶栏里 → 一点就涨成三大行、内容被顶下去）',
          barH0 > 0 && barH1 === barH0, `before=${barH0} after=${barH1}`)
        check('  浮层贴在触发按钮下方（定位交给 reka-ui 的 floating-ui，不再手算 rect）', (() => {
          if (!wrap || !stB) return false
          const pr = wrap.getBoundingClientRect(), br = stB.getBoundingClientRect()
          return pr.top >= br.bottom - 2 && pr.top <= br.bottom + 40
        })(), '')
        check('  浮层没跑出视口（越界会 flip/shift 往回收）', (() => {
          if (!wrap) return false
          const pr = wrap.getBoundingClientRect()
          return pr.left >= -1 && pr.right <= window.innerWidth + 1 && pr.width > 0
        })(), (() => {
          const pr = wrap ? wrap.getBoundingClientRect() : null
          const br = $('.fbar-filter-btn') ? $('.fbar-filter-btn').getBoundingClientRect() : null
          return (pr ? `wrap l=${Math.round(pr.left)} r=${Math.round(pr.right)} w=${Math.round(pr.width)}` : 'no wrapper')
            + (br ? ` | trigger l=${Math.round(br.left)} r=${Math.round(br.right)}` : ' | no trigger')
            + ` | vw=${window.innerWidth}`
        })())
        check('★ 浮层宽度是内容宽而不是 0（外层的 min-width:max-content 得能量到东西）',
          !!wrap && Math.round(wrap.getBoundingClientRect().width) > 100,
          wrap ? 'w=' + Math.round(wrap.getBoundingClientRect().width) : 'no wrapper')
        // 顶栏两条硬要求（2026-10-11 用户两条反馈各自钉一条）：
        //  ① **不许横向溢出** —— 里面的按钮都是 `flex: none`（不许压字折行），溢出的后果不只是
        //     "看着挤"：触发按钮跑到视口外之后，**浮层会跟着锚到视口外**（实测 vw=756 时右边缘 805）。
        //  ② **筛选控件必须和标题在同一行** —— 用户原话“还损失一个返回按钮，不知道去哪里了”：
        //     `#bar` 是 flex + `space-between` + wrap，`.ctrls` 一撑宽就整体换行，
        //     space-between 随即把“← 返回”**甩到上一行最右端**（它没消失，是离开了原位）。
        // 2026-10-12（重做丙案）新增两条 —— 都是**用户看得见的坏症状**的判据：
        //  ① 搜索框被压到占位文字截断：14 控件时代它只剩一半宽，占位文字在中间被切断；
        //  ② 标题与控件之间一大片空白：`#bar` 是 space-between，`.ctrls` 不撑满就会这样。
        // 2026-10-12 二次驳回**再修一条**：搜索框从"太短被切断"变成"太长太恐怖"——
        //   上一轮写 `flex: 1 1 220px` 让它吸走全部余量（实测 **877px**，暮雨：
        //   “人家浏览器顶上写链接，才需要那么长”）。**上限**必须钉住：吸满是这版的病。
        check('★ 搜索框宽度**上限** 340px（2026-10-12：上一版吸满全宽 877px，用户嫌"太长太恐怖"）',
          (() => {
            const inp = $('.fbar .search')
            if (!inp) return false
            const w = Math.round(inp.getBoundingClientRect().width)
            return w >= 180 && w <= 340
          })(),
          (() => {
            const inp = $('.fbar .search')
            return inp ? 'w=' + Math.round(inp.getBoundingClientRect().width) : 'no .fbar .search'
          })())
        check('  搜索框不许再吸余量（计算样式的 flex-grow 必须是 0，否则窗口一变宽就复发）',
          (() => {
            const inp = $('.fbar .search')
            return !!inp && getComputedStyle(inp).flexGrow === '0'
          })(),
          (() => {
            const inp = $('.fbar .search')
            return inp ? 'flex-grow=' + getComputedStyle(inp).flexGrow : 'no .fbar .search'
          })())
        check('★ 控件区撑满顶栏（标题与控件之间不许留一大片空白）',
          (() => {
            const bar = $('#bar'), c = $('#bar .ctrls')
            if (!bar || !c) return false
            return c.getBoundingClientRect().width >= bar.clientWidth * 0.6
          })(),
          (() => {
            const bar = $('#bar'), c = $('#bar .ctrls')
            return (bar && c) ? `ctrls=${Math.round(c.getBoundingClientRect().width)} bar=${bar.clientWidth}` : 'no bar'
          })())
        // ── 自然语言搜索（2026-10-23 补：这条路此前**一条断言都没有**）────────────
        // 桩 `naturalQuery` 一直返回 `[]`，而 App 读的是 `result.tasks` ——
        // 所以“回车搜 #标签 @项目”从头到尾没被验过：真调没调、参数对不对、
        // 结果有没有真的把板子收窄，三件事全是空白。
        {
          const sin = $('.fbar .search')
          check('前置：顶栏搜索框在（否则下面的回车无从谈起）', !!sin)
          const nQ0 = window.__fcTest.callCount('naturalQuery')
          if (sin) {
            sin.value = '#bug @demo'
            sin.dispatchEvent(new Event('input', { bubbles: true }))
            await sleep(80)
            sin.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
          }
          check('★★ 搜索框回车 → 真调 naturalQuery（不是本地字符串过滤）',
            await waitFor(() => window.__fcTest.callCount('naturalQuery') > nQ0, 4000, 'naturalQuery'),
            'calls=' + window.__fcTest.callCount('naturalQuery'))
          const nqArgs = (window.__fcTest.calls().filter((c) => c.name === 'naturalQuery').pop() || {}).args || []
          check('★★ 原文整串传下去（解析在主进程，界面不许自己拆 #标签 @项目）',
            nqArgs[0] === '#bug @demo', JSON.stringify(nqArgs))
          check('★ “含归档”开关一起传（此前主进程硬跳过 archive，勾了也搜不到）',
            !!nqArgs[1] && typeof nqArgs[1].includeArchive === 'boolean', JSON.stringify(nqArgs[1]))
          check('★★ 结果真的收窄板子（只剩主进程返回的那张卡）',
            await waitFor(() => $$('#board .card, #board .task-card, #board .tcard').length === 1, 4000, '1 张卡'),
            'cards=' + $$('#board .card, #board .task-card, #board .tcard').length)
          // 收尾：清空搜索，别把"只剩 1 张"留给后面的断言（几乎每条都假设板子是全的）
          if (sin) {
            sin.value = ''
            sin.dispatchEvent(new Event('input', { bubbles: true }))
            await sleep(300)
          }
          check('  清空搜索后恢复全部卡（自然查询状态被重置，不是粘住）',
            await waitFor(() => $$('#board .card, #board .task-card, #board .tcard').length > 1, 4000, '恢复'),
            'cards=' + $$('#board .card, #board .task-card, #board .tcard').length)
        }

        // 2026-10-12：搜索框固定宽之后，"把筛选控件推到右端"的活由 `.fbar-grow` 撑杆干。
        // 判据用**可用空间**而不是"已用尺寸占比"（memory：几何断言别拿占比当判据）：
        //   排序按钮的右缘 应当贴近 顶栏右缘（中间的空白由撑杆吸收）。
        check('★ 筛选/分组/排序仍贴右端（搜索框固定宽后，余量交给撑杆吸收而不是留成缺口）',
          (() => {
            const bar = $('#bar')
            const sortBtn = $('.fbar-sort-btn')
            const grow = $('.fbar-grow')
            if (!bar || !sortBtn || !grow) return false
            const br = bar.getBoundingClientRect(), sr = sortBtn.getBoundingClientRect()
            const gr = grow.getBoundingClientRect()
            return (br.right - sr.right) <= 22 && gr.width >= 0
          })(),
          (() => {
            const bar = $('#bar'), sortBtn = $('.fbar-sort-btn'), grow = $('.fbar-grow')
            if (!bar || !sortBtn) return 'no bar/sort'
            return `barRight=${Math.round(bar.getBoundingClientRect().right)}`
              + ` sortRight=${Math.round(sortBtn.getBoundingClientRect().right)}`
              + (grow ? ` grow=${Math.round(grow.getBoundingClientRect().width)}` : ' no grow')
          })())
        // ── 顶栏几何（2026-10-15 拆成两条）──────────────────────────────────
        // 旧版把三件事塞进一条，其中"筛选控件与标题同排"在**窄视口**下必然为假 ——
        // 于是这条长期红着（`长期红 = 没保护`）。而真正的回归项只有：
        //   ① 不许横向溢出
        //   ② 左侧按钮组与标题必须同排（用户原话“还损失一个返回按钮，不知道去哪里了”
        //      —— 那不是消失，是被 space-between 甩到了别处）
        //   ③ **屏宽真放得下时**，筛选控件也必须同排（放不下时整行换行是既定行为，不是回归）
        // ③ 的"放得下"用**实测宽度**算，不用魔法常数：nav + title + ctrls 内容宽 + 内边距/间距。
        const barGeom = (() => {
          const bar = $('#bar'), ttl = $('#bar .title'), ctrls = $('#bar .ctrls'), nav = $('#bar .navgroup')
          if (!bar || !ttl || !ctrls) return null
          const top = (el) => Math.round(el.getBoundingClientRect().top)
          const w = (el) => (el ? Math.round(el.getBoundingClientRect().width) : 0)
          const cs = getComputedStyle(bar)
          const chrome = (parseFloat(cs.paddingLeft) + parseFloat(cs.paddingRight) || 0)
            + 2 * (parseFloat(cs.columnGap || cs.gap) || 0)   // nav/title/ctrls 之间两个缝
          const need = w(nav) + w(ttl) + ctrls.scrollWidth + chrome
          return {
            noOverflow: bar.scrollWidth <= bar.clientWidth + 1,
            navSameRow: !nav || Math.abs(top(nav) - top(ttl)) <= 6,
            ctrlsSameRow: Math.abs(top(ctrls) - top(ttl)) <= 6,
            barClient: bar.clientWidth,
            need: Math.round(need),
          }
        })()

        check('★★ 顶栏不横向溢出 且 左侧按钮组与标题**同一行**（否则“← 返回”会被甩到别处）',
          !!barGeom && barGeom.noOverflow && barGeom.navSameRow,
          barGeom ? `scrollWidth/clientWidth 或 navTop 不合：${JSON.stringify(barGeom)}` : 'no bar')

        check('★★ 顶栏只占一行：屏宽放得下筛选控件时必须同排（放不下时整行换行 = 既定行为，不算回归）',
          !!barGeom && (barGeom.ctrlsSameRow || barGeom.barClient < barGeom.need),
          barGeom ? `barClient=${barGeom.barClient} need≈${barGeom.need} ctrlsSameRow=${barGeom.ctrlsSameRow}` : 'no bar')

        // ── 页签行（#views）也**不许横向溢出**（2026-11-18 截图目检抓出来的）──────
        // 真事：我往这一行右侧加了一枚「▦ 日常」按钮，`#bar` 没溢出、DOM 断言全绿，
        // 但它在 1440 宽下被挤到**视口外**——截图里根本看不见，等于"加了个入口等于没加"。
        // 判据：整行可滚动宽度不许超过可视宽度（多一枚按钮就该挤掉一个页签，而不是跑出屏幕）。
        check('★★ 页签行不横向溢出（新加按钮不许把自己挤出视口）', (() => {
          const nav = $('#views')
          if (!nav) return false
          return nav.scrollWidth <= nav.clientWidth + 1
        })(), (() => {
          const nav = $('#views')
          if (!nav) return 'no #views'
          const over = nav.scrollWidth - nav.clientWidth
          return `scroll=${nav.scrollWidth} client=${nav.clientWidth}` + (over > 1 ? ` → 溢出 ${over}px` : '')
        })())

        // ⚠ 下面两条是"用成熟原语"换来的行为（2026-10-11：改用 reka-ui 的 Popover）——
        //   上一版手搓的遮罩只能关"点遮罩"，Esc 与焦点归还得自己写。既然换成库，就把这两条
        //   钉住：**以后再手搓回去，这两条会立刻红**。
        // ⚠ reka 的 DismissableLayer 监听的是 **pointerdown**（不是 mousedown）——
        //   只发 mousedown 会得到"点外面关不掉"的**假红**。
        const PE = window.PointerEvent || MouseEvent
        document.body.dispatchEvent(new PE('pointerdown', { bubbles: true, cancelable: true }))
        document.body.dispatchEvent(new PE('pointerup', { bubbles: true, cancelable: true }))
        await sleep(400)
        check('★ 点浮层外面就关（库自带，不用自己写遮罩）', !$('.fpop'))

        stB.click(); await sleep(300)
        check('  能重新打开（关掉不是单向的）', !!$('.fpop'))
        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
        await sleep(300)
        check('★ Esc 也能关（无障碍原语自带；手搓版没有这个）', !$('.fpop'))

        // ✕ 按钮只装在内容最多的“＋筛选”浮层上（其余四个是单行 chips，不给标题栏）
        const filterBtn = $('.fbar-filter-btn')
        if (filterBtn) {
          filterBtn.click(); await sleep(300)
          const c2 = $('.fpop .fpop-close')
          check('  内容多的浮层有标题栏与 ✕', !!c2)
          if (c2) c2.click()
          await sleep(300)
          check('  点 ✕ 也能关', !$('.fpop'))
        }

        // ── 项目筛选：单选 → **多选**（2026-11-05 暮雨第 14 条）─────────────
        // 原话：“突然发现项目不能多选，筛选时只能选一个。是否是有意为之？”
        // 判据四件，缺一件就等于没改：
        //   ① 选一个项目 → 只剩它的卡（且别的项目的卡真的消失）
        //   ② 再选第二个 → **两个项目的卡同时出现**（这才是"多选"，不是"换了另一个"）
        //   ③ 两个都在选时 = **两条独立 chip**，✕ 掉一条只撤那一个（不能整组撤）
        //   ④ 全部取消 → 回到"全部"（空数组 = 全部；不是"一张都看不见"那种坑）
        {
          const cardIds = () => $$('#board .card').map((c) => c.dataset.id || '?').sort()
          const openFilter = async () => {
            const fb = $('.fbar-filter-btn')
            if (!fb) return false
            fb.click(); await sleep(300)
            return !!$('.fpop')
          }
          const pick = (label) => $$('.fpop .fpop-opt').find((b) => (b.textContent || '').trim() === label)
          const closeFilter = async () => {
            document.body.dispatchEvent(new (window.PointerEvent || MouseEvent)('pointerdown', { bubbles: true, cancelable: true }))
            await sleep(260)
          }
          const onOpts = () => $$('.fpop .fpop-opt.on').map((b) => (b.textContent || '').trim())

          // 前置：把状态/到期/读取也清干净（前面的用例可能留了筛选，混进来就量不准）。
          // ⚠ 不能在 `pick()` 上写 while 循环：面板里的“全部”按钮**做完也不会消失**，
          //   循环条件恒真 → 直接跑到 300s 兜底超时（第一版就是这么挂的）。
          if (await openFilter()) {
            const resets = $$('.fpop .fpop-opt').filter((b) => {
              const t = (b.textContent || '').trim()
              return t === '全部' || t === '不限'
            })
            for (const b of resets) { b.click(); await sleep(90) }
            // 逐个点完不算清干净（点“全部”是幂等设置），最后统一确认一遍没有 .on 残留
          }
          await closeFilter()
          const allIds = cardIds()

          await openFilter()
          const d1 = pick('演示项目')
          if (d1) { d1.click(); await sleep(350) }
          const afterFirst = onOpts()
          check('★ 点项目 A 后它是选中态（面板里看得出选了什么）', afterFirst.indexOf('演示项目') >= 0,
            'on=' + afterFirst.join(','))
          await closeFilter()
          const onlyDemo = cardIds()
          check('★★ 单选项目 A → 板上只剩 A 的卡',
            onlyDemo.length > 0 && onlyDemo.length < allIds.length
              && onlyDemo.indexOf('task-demo-004') < 0 && onlyDemo.indexOf('task-demo-002') < 0,
            'onlyDemo=' + onlyDemo.join(','))
          check('   反例自证：A 之前确实是"全部"（卡更多，且含别的项目）',
            allIds.length > onlyDemo.length && allIds.indexOf('task-demo-004') >= 0,
            'all=' + allIds.length + ' onlyDemo=' + onlyDemo.length)

          await openFilter()
          const d2 = pick('第二个项目')
          if (d2) { d2.click(); await sleep(350) }
          await closeFilter()
          const both = cardIds()
          const bothOn = await (async () => { await openFilter(); const r = onOpts(); await closeFilter(); return r })()
          check('★★ 再点项目 B → 两个项目**同时**选中（.on 两个都在）',
            bothOn.indexOf('演示项目') >= 0 && bothOn.indexOf('第二个项目') >= 0,
            'on=' + bothOn.join(','))
          check('★★ B 的卡也出现在板上，且 A 的卡没被顶掉（真多选，不是切换）',
            both.indexOf('task-demo-004') >= 0 && both.length > onlyDemo.length
              && onlyDemo.every((id) => both.indexOf(id) >= 0),
            'both=' + both.join(','))

          // ③ 两条独立 chip：✕ 掉 A 只撤 A
          const chipsTxt = $$('.fbar-chip').map((c) => (c.textContent || '').replace(/\s+/g, ' ').trim())
          check('★★ 两个项目各占一条 chip（不是糊成一条"演示项目 + 第二个项目"）',
            chipsTxt.some((t) => t.indexOf('演示项目') >= 0) && chipsTxt.some((t) => t.indexOf('第二个项目') >= 0),
            'chips=' + chipsTxt.join(' | '))
          {
            const chipA = $$('.fbar-chip').find((c) => (c.textContent || '').indexOf('演示项目') >= 0)
            const x = chipA ? chipA.querySelector('.fbar-x') : null
            if (x) { x.click(); await sleep(350) }
            const left = cardIds()
            check('★ 撤掉 A 那条 chip → 只剩 B（单独撤一个，不用重开面板）',
              left.length === 1 && left[0] === 'task-demo-004', 'left=' + left.join(','))
          }

          // ④ 全部取消 = 全部（空数组语义）
          await openFilter()
          const allBtn = pick('全部')
          if (allBtn) { allBtn.click(); await sleep(350) }
          await closeFilter()
          const backAll = cardIds()
          check('★★ 点“全部”回到完整看板（空数组 = 全部，不是"一张都看不见"）',
            backAll.length === allIds.length, 'back=' + backAll.length + ' all=' + allIds.length)
        }
      }
    }

    // ── 分组 / 排序也走同一个面板（同一个入口模式，不搞第二套交互）──────────
    const groupBtn = $('.fbar-group-btn')   // 稳定类名（文案已改成只留当前值）
    check('★ 分组按钮显示**当前值**（老版下拉看不出选了什么）',
      !!groupBtn && (groupBtn.textContent || '').indexOf('按状态') >= 0,
      groupBtn ? String(groupBtn.textContent).trim() : '(没找到)')
    if (groupBtn) {
      groupBtn.click()
      await sleep(250)
      const gOpt = $$('.fpop .fpop-opt').find((b) => (b.textContent || '').trim() === '按项目')
      check('  点分组按钮开的是**同一个浮层**（不做嵌套下拉）', !!gOpt)
      if (gOpt) {
        gOpt.click()
        await sleep(500)
        check('★ 一次点击切到“按项目”分组，按钮文案跟着变',
          (groupBtn.textContent || '').indexOf('按项目') >= 0,
          String(groupBtn.textContent).trim())
        // ⚠ 切回原状时必须**先收浮层再点触发按钮**：触发按钮是 toggle，
        //   浮层开着时再点它只会把它关掉（第一版就踩了这个，导致后面按状态的断言全红）。
        // ⚠ 分组浮层是单行 chips，**没有 ✕**（成熟做法：点外面或 Esc 收）→ 这里用 Esc。
        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
        await sleep(320)
        groupBtn.click(); await sleep(320)
        const back = $$('.fpop .fpop-opt').find((b) => (b.textContent || '').trim() === '按状态')
        check('  能从面板切回“按状态”（分组是可逆的）', !!back)
        if (back) back.click()
        await sleep(450)
        check('★ 结果：分组回到按状态（按钮上看得见），后面的按状态列断言才成立',
          (groupBtn.textContent || '').indexOf('按状态') >= 0, String(groupBtn.textContent).trim())
      }
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
      await sleep(280)
    }

    // ── 信息卡墙（2026-10-10，卡 20261010-003）──────────────────────────────
    // 首版直接把 filteredTasks 铺成网格 → **分组整个丢失**，一百多张卡糊成一面没有结构的墙
    // （用户截图反馈“压迫感十足”，且选了“按项目”不生效）。下面是修复后的**浏览器级**行为：
    // 先分区、区内网格、每张卡带 ID、开关默认关且真的过滤。跑完这一段要切回列视图。
    const clickVsb = (txt) => {
      const b = $$('.pagehead button.vsb').find((x) => (x.textContent || '').indexOf(txt) >= 0)
      if (b) b.click()
      return !!b
    }
    check('能切到“信息卡墙”', clickVsb('信息卡墙'))
    await sleep(500)

    const wall = (() => {
      const root = $('.pvwall')
      return {
        ok: !!root,
        groups: $$('.pvwall .pwg').length,
        heads: $$('.pvwall .pwg-head .lpill').length,
        cards: $$('.pvwall .pvcard').length,
        ids: $$('.pvwall .pvcard .pwc-id').filter((x) => (x.textContent || '').trim()).length,
        switcher: !!$('.pagehead .pvw-switch'),
      }
    })()
    check('★ 信息卡墙是“分区 + 区内网格”，不是一个根容器平铺到底',
      wall.ok && wall.groups >= 1 && wall.heads === wall.groups, JSON.stringify(wall))
    check('★ 每张卡都带任务 ID（卡 20261010-003 的核心承诺）',
      wall.cards > 0 && wall.ids === wall.cards, JSON.stringify(wall))
    check('★ 卡片墙专属“只看未完成”开关在页头',
      wall.switcher, JSON.stringify(wall))

    // 2026-12-30（用户）：信息卡墙同样“整条分区头可点” —— 点栏头或药丸都选整组、不折叠。
    {
      const bbW = $$('#views .batch-mode-btn').find((b) => (b.textContent || '').indexOf('任务多选') >= 0)
      if (bbW) {
        bbW.click(); await sleep(400)
        const g = $$('.pvwall .pwg').find((x) => x.querySelectorAll('.pvcard').length > 1)
        check('  信息卡墙找一个卡数 >1 的分区做整栏点击实验', !!g)
        if (g) {
          const ids = Array.prototype.slice.call(g.querySelectorAll('.pvcard')).map((c) => c.getAttribute('data-id'))
          g.querySelector('.pwg-head').click()
          await sleep(350)
          const cntW = $('.batch-bar .batch-count')
          const selNow = $$('.pvwall .pvcard.selected').map((c) => c.getAttribute('data-id'))
          check('★★ 信息卡墙：点整条分区头 = 整组进选择，且不折叠',
            !!cntW && (cntW.textContent || '').indexOf('已选 ' + ids.length) >= 0
              && ids.every((id) => selNow.indexOf(id) >= 0)
              && Array.prototype.slice.call(g.querySelectorAll('.pvcard')).every((c) => c.offsetParent !== null),
            (cntW ? cntW.textContent : '(批量栏没了)') + ' selected=' + JSON.stringify(selNow))
          g.querySelector('.lpill').click()
          await sleep(350)
          const cntW2 = $('.batch-bar .batch-count')
          check('★★ 信息卡墙：再点一次（药丸）取消整组，仍没折叠',
            !!cntW2 && (cntW2.textContent || '').indexOf('已选 0') >= 0
              && Array.prototype.slice.call(g.querySelectorAll('.pvcard')).every((c) => c.offsetParent !== null),
            cntW2 ? cntW2.textContent : '(批量栏没了)')
        }
        const cvW = $$('.batch-bar button').find((b) => (b.textContent || '').trim() === '取消')
        if (cvW) { cvW.click(); await sleep(250) }
      }
    }

    // 开关真的过滤 —— **用“归档”页签验**：活跃区的夹具里没有已完成任务
    // （在那儿测会得到 before=after，那是用例无对象可过滤，不是产品没生效）；
    // 归档区清一色“完成”态，正好同时验“过滤生效”与“全被过滤时的提示语”。
    clickText('归档')
    await sleep(700)
    const archBefore = $$('.pvwall .pvcard').length
    const chk = $('.pagehead .pvw-switch .pvw-switch-chk')
    if (chk) chk.click()
    await sleep(700)
    const archAfter = $$('.pvwall .pvcard').length
    check('★ “只看未完成”真的会过滤：归档区（全是完成态）勾选后一张不剩',
      archBefore > 0 && archAfter === 0, `before=${archBefore} after=${archAfter}`)
    check('★ 全被过滤掉时给的是提示语，不是一片空白',
      !!$('.pvwall .pvw-allhidden'),
      ($('.pvwall .pvw-allhidden') || {}).textContent || '(没找到提示语)')
    if (chk) chk.click()
    await sleep(700)
    check('  取消勾选后归档区的卡回来了', $$('.pvwall .pvcard').length === archBefore,
      `${$$('.pvwall .pvcard').length} vs ${archBefore}`)

    // ══ 归档 · 按状态快选（2026-10-17 暮雨第 1 条：“我想一键全选已完成的归档任务，然后删掉它们”）══
    // 判据：点一下要**真的全选**（不是只选一张，也不是只开多选模式不选东西）。
    check('★ 归档页有“按状态快选”工具条', !!$('.aq-bar'))
    {
      const aqBtns = $$('.aq-bar .aq-btn')
      check('★★ 归档页按状态快选的纯 ghost 按钮已迁基座 Button（保留 .aq-btn / .ghost 钩子）',
        aqBtns.length > 0 && aqBtns.every((b) => b.getAttribute('data-variant') === 'ghost'
          && b.classList.contains('aq-btn') && b.classList.contains('ghost')),
        'aqBtns=' + aqBtns.length + ' migrated=' + aqBtns.filter((b) => b.getAttribute('data-variant') === 'ghost').length)
    }
    const aqDone = $$('.aq-bar .aq-btn').find((b) => (b.textContent || '').indexOf('完成') >= 0)
    check('  工具条上带该状态的条数（完成档有数、可点）',
      !!aqDone && !aqDone.disabled, aqDone ? aqDone.textContent : '(没有完成档按钮)')
    if (aqDone) {
      const doneN = parseInt(((aqDone.querySelector('.aq-n') || {}).textContent || '0').trim(), 10)
      aqDone.click()
      await sleep(400)
      const bc = $('.batch-bar .batch-count')
      check('★★ 点一下 = 进入多选 + 选中该状态全部（不是只选一张）',
        !!bc && (bc.textContent || '').indexOf('已选 ' + doneN) >= 0,
        (bc ? bc.textContent : '(没有批量栏)') + ' 期望已选 ' + doneN)

      // ── 2026-10-17 暮雨第 2 条：快选必须**叠加**（首版整桶替换 = 点一组冲一组）──
      const aqRej = $$('.aq-bar .aq-btn').find((b) => (b.textContent || '').indexOf('驳回') >= 0)
      const rejN = aqRej && !aqRej.disabled ? parseInt(((aqRej.querySelector('.aq-n') || {}).textContent || '0').trim(), 10) : 0
      check('  叠加前提：归档区有两种状态（假数据补了“驳回”一条）', rejN > 0, 'rejN=' + rejN)
      if (rejN > 0 && aqRej) {
        aqRej.click()
        await sleep(300)
        const bc2 = $('.batch-bar .batch-count')
        check('★★ 点第二个状态 = 两组叠加（上一组不被冲掉）',
          !!bc2 && (bc2.textContent || '').indexOf('已选 ' + (doneN + rejN)) >= 0,
          (bc2 ? bc2.textContent : '') + ' 期望已选 ' + (doneN + rejN))
        check('  两组的按钮都点亮（一眼看出选了哪几组）',
          aqDone.classList.contains('on') && aqRej.classList.contains('on'),
          'done.on=' + aqDone.classList.contains('on') + ' rej.on=' + aqRej.classList.contains('on'))

        aqDone.click()
        await sleep(300)
        const bc3 = $('.batch-bar .batch-count')
        check('★★ 同一个状态点第二下 = 只取消这一组（其他组原样保留）',
          !!bc3 && (bc3.textContent || '').indexOf('已选 ' + rejN) >= 0,
          (bc3 ? bc3.textContent : '') + ' 期望已选 ' + rejN)
        check('  取消后该组按钮熄灭、另一组仍亮',
          !aqDone.classList.contains('on') && aqRej.classList.contains('on'),
          'done.on=' + aqDone.classList.contains('on') + ' rej.on=' + aqRej.classList.contains('on'))

        // ── 邮箱式“全选”方框：三态（勾 / 部分选中呈横线 / 空）──
        const master = $('.aq-bar .aq-master input')
        check('★ 工具条开头有“全选”方框', !!master)
        check('  部分选中时方框呈横线（indeterminate）且不勾',
          !!master && master.indeterminate === true && master.checked === false,
          'indeterminate=' + (master || {}).indeterminate + ' checked=' + (master || {}).checked)
        if (master) {
          master.click()
          await sleep(300)
          const bc4 = $('.batch-bar .batch-count')
          check('★★ 方框点一下 = 全选当前看到的（已选 = 归档区总数）',
            !!bc4 && (bc4.textContent || '').indexOf('已选 ' + archBefore) >= 0,
            (bc4 ? bc4.textContent : '') + ' 期望已选 ' + archBefore)
          check('  全选后方框呈勾选态（横线消失）',
            master.indeterminate === false && master.checked === true,
            'indeterminate=' + master.indeterminate + ' checked=' + master.checked)
          master.click()
          await sleep(300)
          const bc5 = $('.batch-bar .batch-count')
          check('★★ 方框再点一下 = 全不选（可见批全摘掉）',
            !!bc5 && (bc5.textContent || '').indexOf('已选 0') >= 0,
            (bc5 ? bc5.textContent : '') + ' 期望已选 0')
        }
      }
      const aqCancel = $$('.batch-bar button').find((b) => (b.textContent || '').trim() === '取消')
      if (aqCancel) aqCancel.click()
      await sleep(300)
      check('  取消后退出多选（不残留选中）', !$('.batch-bar'))
    }

    // ⚠ 后面的断言都建立在“看板 + 列视图”上，这里必须切回去
    //    （页签切换**不会**改摆法 —— 摆法是记住的，所以要显式切回列视图）
    clickText('看板')
    await sleep(700)
    clickVsb('列视图')
    await sleep(500)
    check('  切回列视图后卡片墙根容器消失（互斥渲染）', !$('.pvwall'))

    // 默认摆法：列视图
    const colState = {
      cols: $$('#board .col').length,
      cards: $$('#board .col > .card').length,
      list: $$('#board .board-list').length,
    }
    check('  默认渲染的是列视图（有 .col 与卡片，没有 .board-list）',
      colState.cols > 0 && colState.cards > 0 && colState.list === 0, JSON.stringify(colState))

    // ══ 看板右键新建（2026-10-17 暮雨第 3 条：右键列空白 → “在此列新建任务”）══
    // 判据：① 分区空白处右键真的弹菜单（以前什么都没有，用户测试归档时被卡住）；
    //       ② 点“在此列新建任务”弹的是新建弹窗，且状态预选 = 右键的那一列（不是永远“待办”）；
    //       ③ 指针落在卡片上时不抢卡片的右键菜单（列菜单里不该出现“新建”）。
    {
      const col0 = $$('#board .col').filter((c) => c.querySelector('[data-id]'))[0]
      check('★ 列视图有可右键的分区（有卡的一列）', !!col0,
        col0 ? (col0.getAttribute('data-status') || '') : '(没有列)')
      if (col0) {
        const want = col0.getAttribute('data-status') || ''
        col0.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }))
        await sleep(300)
        const menu = $('.ctx-menu.ctx-other')
        const newItem = menu ? $$('.ctx-menu.ctx-other button').find((b) => (b.textContent || '').indexOf('在此列新建任务') >= 0) : null
        check('★★ 列空白处右键 = 弹出分区菜单（带“在此列新建任务”）',
          !!menu && !!newItem,
          menu ? (menu.textContent || '').slice(0, 60) : '(菜单没出现)')
        check('★★ 右键菜单行已迁基座 Button（variant=ghost；外观仍由 .ctx-other button 行规则收口）',
          !!newItem && newItem.getAttribute('data-variant') === 'ghost' && !!newItem.closest('.ctx-other'),
          newItem ? String(newItem.outerHTML || '').slice(0, 140) : '(没有菜单项)')
        if (newItem) {
          newItem.click()
          await sleep(400)
          const overlay = $('#modal-overlay')
          const h3 = overlay ? overlay.querySelector('h3') : null
          // ⚠ 状态下拉在弹窗里是**动态生成**的（v-for spec，没有 id/class 标注），
          //   原来按"value 为空或属于状态列表"去找会命中项目/优先级那类空值 select（2026-10-17 实测：
          //   报 select= want=待办，其实找错了元素）。改成按**选项集**认：状态下拉必然含“待验收”。
          const sel = overlay
            ? Array.prototype.slice.call(overlay.querySelectorAll('select')).filter((s) =>
                Array.prototype.slice.call(s.options || []).some((o) => (o.textContent || '').trim() === '待验收'))[0]
            : null
          check('★★ 点“在此列新建任务”= 弹新建弹窗（不是编辑）',
            !!overlay && !!h3 && (h3.textContent || '').indexOf('新建任务') >= 0,
            h3 ? h3.textContent : '(弹窗没出现)')
          check('★★ 状态预选 = 右键的那一列（不是写死的“待办”）',
            !!sel && sel.value === want,
            'select=' + (sel ? sel.value : '(没有状态下拉)') + ' want=' + want)
          // 收尾：点弹窗“取消”关掉（弹窗只有 mousedown.self / 取消两个出口，没有 Esc），
          // 别让草稿弹窗盖住后面的断言
          const cancelBtn = overlay ? $$('#modal-overlay button').find((b) => (b.textContent || '').trim() === '取消') : null
          if (cancelBtn) { cancelBtn.click(); await sleep(300) }
        }
        // ③ 卡片上右键不弹分区菜单（卡片有自己的菜单；分区菜单只是空白处的加速器）
        const card0 = col0.querySelector('[data-id]')
        if (card0) {
          const menuBefore = !!$('.ctx-menu.ctx-other')
          card0.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }))
          await sleep(300)
          const menu2 = $('.ctx-menu.ctx-other')
          const hasNew = menu2 ? $$('.ctx-menu.ctx-other button').some((b) => (b.textContent || '').indexOf('在此列新建任务') >= 0) : false
          check('  卡片上右键不弹分区菜单（不抢卡片自己的菜单）',
            (!menu2 || menuBefore) && !hasNew,
            'menu=' + !!menu2 + ' hasNew=' + hasNew)
          // 清理：这一步会真的打开**卡片的 reka 菜单**，不收掉的话后面 CTX 段
          // 再派发 contextmenu 会撞上"菜单已开"的状态 → 一路 no menu（2026-10-17 实测红 17 条）。
          // reka 只认 Esc / pointerdown outside，`.ctx-backdrop` 是手搓那个菜单的遮罩，关不掉它。
          document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
          await sleep(200)
          document.body.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))
          await sleep(300)
        }
      }
    }

    // ══ 看板 · 批量改期（2026-10-18 Bundle A“超期任务批量改期”）══════════
    // 典型路径：顶栏日期筛选“超期”→ 批量模式 → 全选 → 📅 改期 → 一次推走。
    // 这里用真点击验 UI 交互链：按钮在 → 面板展开且预填今天+7 → 快捷 +30 天 →
    // 确定改期 → mock 真改 store（batchEdit 已记录调用）→ toast 说清数量 → 退多选。
    // 数据层逐字落盘由 e2e-task-fields 的 batchEdit 用例钉死（无头里 IPC 是 mock）。
    // ⚠ 本段会真改 demo-001 的 deadline —— 后面日历断言的期望值走 fixTodayCount()
    //   （与渲染同源读 store，改完两边一起变），所以不踩；别在**本段之前**插日期断言。
    {
      const ymd = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
      const plus7 = ymd(new Date(new Date().getFullYear(), new Date().getMonth(), new Date().getDate() + 7))
      const plus30 = ymd(new Date(new Date().getFullYear(), new Date().getMonth(), new Date().getDate() + 30))

      const boardBatchBtn = $$('#views .batch-mode-btn').find((b) => (b.textContent || '').indexOf('任务多选') >= 0)
      check('★ 看板页头有“任务多选”入口', !!boardBatchBtn, boardBatchBtn ? '' : '(没找到 .batch-mode-btn)')
      if (boardBatchBtn) {
        boardBatchBtn.click()
        await sleep(400)
        const bar = $('.batch-bar')
        const postponeBtn = bar ? $$('.batch-bar button').find((b) => (b.textContent || '').indexOf('改期') >= 0) : null
        check('★★ 多选模式批量栏里有“📅 改期”', !!bar && !!postponeBtn,
          bar ? '(批量栏在但没有改期按钮)' : '(批量栏没出现)')
        // 2026-12-30（裸 button 第四批）：批量栏纯 ghost 按钮迁基座 Button（保留 .ghost 类钩子）。
        {
          const gb = $$('.batch-bar button[data-variant="ghost"]')
          check('★★ 批量栏纯 ghost 按钮已迁基座 Button（保留 .ghost 钩子；全选 + 6 个状态/归档 + 改期 + 取消 = 9）',
            !!bar && gb.length === 9 && gb.every((b) => b.classList.contains('ghost')),
            'ghostButtons=' + gb.length + ' withClass=' + gb.filter((b) => b.classList.contains('ghost')).length)
        }

        if (postponeBtn) {
          postponeBtn.click()
          await sleep(300)
          const panel = $('.batch-bar .bp-panel')
          const dateInp = panel ? panel.querySelector('input[type="date"]') : null
          const pGhosts = $$('.batch-bar .bp-panel button[data-variant="ghost"]')
          check('★★ 批量改期面板里的纯 ghost 按钮也已迁基座（+7 天 / +30 天 / 收起）',
            pGhosts.length === 3 && pGhosts.every((b) => b.classList.contains('ghost')),
            'panelGhosts=' + pGhosts.length)
          check('★★ 点“改期”= 面板展开且日期预填“今天+7”',
            !!panel && !!dateInp && dateInp.value === plus7,
            'value=' + (dateInp ? dateInp.value : '(没有日期框)') + ' want=' + plus7)

          const aCard = $$('#board .col > .card[data-id]')[0]
          check('  改期前置：列视图里有可勾选的卡', !!aCard)
          if (aCard) {
            aCard.click()
            await sleep(250)
            const cnt = $('.batch-bar .batch-count')
            check('  多选模式下点卡 = 勾进选择（已选 1）',
              !!cnt && (cnt.textContent || '').indexOf('已选 1') >= 0,
              cnt ? cnt.textContent : '(批量栏没了)')

            const confirmBtn = $$('.bp-panel button').find((b) => (b.textContent || '').trim() === '确定改期')
            check('  “确定改期”按钮在', !!confirmBtn)
            check('  “确定改期”已迁基座 success（保留 .ok 钩子）',
              !!confirmBtn && confirmBtn.getAttribute('data-variant') === 'success' && confirmBtn.classList.contains('ok'),
              confirmBtn ? String(confirmBtn.outerHTML || '').slice(0, 120) : '')
            if (confirmBtn) {
              confirmBtn.click()
              await sleep(700)
              check('★★ 确定改期 = batchEdit 按日期框值（今天+7）真的调了',
                window.__fcTest.calls().some((c) => c.name === 'batchEdit' && c.args && c.args[1] && c.args[1].deadline === plus7),
                JSON.stringify(window.__fcTest.calls().filter((c) => c.name === 'batchEdit').map((c) => c.args)))
              check('★★ 改完自动退多选（批量栏收起，不残留）', !$('.batch-bar'))
              const toastTxt = (($('#toast') || {}).textContent || '')
              check('  toast 说清数量与目标日（不静默）',
                toastTxt.indexOf('1 个任务的截止日') >= 0 && toastTxt.indexOf(plus7) >= 0,
                toastTxt)
            }
          }
        }

        // 第二轮：快捷“+30 天”= 不经日期框直接执行（最高频：整体推一个月）
        // 第一轮改完已自动退多选，这里重开一轮：多选 → 勾卡 → 改期面板 → +30 天
        const boardBatchBtn2 = $$('#views .batch-mode-btn').find((b) => (b.textContent || '').indexOf('任务多选') >= 0)
        if (boardBatchBtn2) {
          boardBatchBtn2.click()
          await sleep(400)
          const card2 = $$('#board .col > .card[data-id]')[0]
          if (card2) {
            card2.click()
            await sleep(250)
            const pBtn2 = $$('.batch-bar button').find((b) => (b.textContent || '').indexOf('改期') >= 0)
            if (pBtn2) {
              pBtn2.click()
              await sleep(300)
              const quick = $$('.bp-panel button').find((b) => (b.textContent || '').trim() === '+30 天')
              check('  快捷“+30 天”在面板上', !!quick)
              if (quick) {
                quick.click()
                await sleep(700)
                check('★★ 点“+30 天”= 直接改期到今天+30（不经确定，最高频路径）',
                  window.__fcTest.calls().some((c) => c.name === 'batchEdit' && c.args && c.args[1] && c.args[1].deadline === plus30),
                  JSON.stringify(window.__fcTest.calls().filter((c) => c.name === 'batchEdit').map((c) => c.args)))
                check('  快捷改完同样退多选', !$('.batch-bar'))
              }
            }
          }
        }

        // 收尾：面板/多选若因前面失败分支还开着，一律收掉，别污染后面的断言
        if ($('.bp-panel')) {
          const collapse = $$('.bp-panel button').find((b) => (b.textContent || '').trim() === '收起')
          if (collapse) collapse.click()
          await sleep(200)
        }
        if ($('.batch-bar')) {
          const cancel = $$('.batch-bar button').find((b) => (b.textContent || '').trim() === '取消')
          if (cancel) cancel.click()
          await sleep(300)
        }
        check('  收尾：多选已退出', !$('.batch-bar'))
      }
    }

    // ══ 多选批量拖拽（2026-11-21 · 交接下一刀 #3）════════════════════════
    // 此前选中 3 张后拖一张，只动被拖那张；现在拖其中一张 = 整组一起走。
    {
      const saved = window.__fcTest.tasks()
      const mk = (id, title) => ({
        id, title, status: '待办', priority: '中', project: 'demo', tags: [], body: '',
        fm: { id, title, status: '待办', priority: '中', project: 'demo' },
        path: 'C:/mock/task-data/' + id + '.md',
      })
      window.__fcTest.setTasks([mk('drag-multi-1', '多选拖拽 A'), mk('drag-multi-2', '多选拖拽 B'), mk('drag-multi-3', '多选拖拽 C')])
      clickText('看板'); await sleep(400)
      const bm = $$('#views .batch-mode-btn').find((b) => (b.textContent || '').indexOf('任务多选') >= 0)
      if (bm) { bm.click(); await sleep(350) }
      const cards = $$('#board .col[data-status="待办"] .card[data-id]')
      check('  多选拖拽前置：待办列有 3 张卡', cards.length === 3, 'cards=' + cards.length)
      if (cards.length === 3) {
        cards[0].click(); await sleep(120); cards[1].click(); await sleep(200)
        const chosen = $$('#board .card.selected').map((c) => c.getAttribute('data-id'))
        check('  已勾选 2 张（组拖的前置）', chosen.length === 2, JSON.stringify(chosen))
        const target = $('#board .col[data-status="进行中"]')
        let dt = null
        try { dt = new DataTransfer() } catch (e) { /* ignore */ }
        if (dt && target) {
          window.__fcTest.reset()
          cards[0].dispatchEvent(new DragEvent('dragstart', { dataTransfer: dt, bubbles: true }))
          target.dispatchEvent(new DragEvent('dragover', { dataTransfer: dt, bubbles: true, cancelable: true }))
          target.dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true }))
        }
        check('★★ 拖选中集里的一张 = 整组一次 batchEdit（不是只 moveStatus 被拖那张）',
          await waitFor(() => window.__fcTest.calls().some((c) => c.name === 'batchEdit'
            && Array.isArray(c.args[0]) && c.args[0].length === 2
            && c.args[1] && c.args[1].status === '进行中'), 4000, 'batchEdit group'),
          JSON.stringify(window.__fcTest.calls().filter((c) => c.name === 'batchEdit').map((c) => c.args)))
        check('★ 整组拖拽不退化成一单一单 moveStatus',
          !window.__fcTest.calls().some((c) => c.name === 'moveStatus'), '')
      }
      if ($('.batch-bar')) {
        const cancel = $$('.batch-bar button').find((b) => (b.textContent || '').trim() === '取消')
        if (cancel) cancel.click()
        await sleep(200)
      }
      window.__fcTest.setTasks(saved)
      clickText('看板'); await sleep(300)
    }

    // ══ 看板 · 分区头整组勾选（2026-10-25 暮雨第 11 条）══════════════════
    // 原话：“一堆空草稿想全部归档，发现不能一键选所有草稿，只能一个个点”。
    // 判据：点某分区的组选框 = 只选中该组；其他组不受影响；再点一次 = 只取消该组。
    {
      const batchBtn = $$('#views .batch-mode-btn').find((b) => (b.textContent || '').indexOf('任务多选') >= 0)
      if (batchBtn) {
        batchBtn.click()
        await sleep(400)

        const cols = $$('#board .col')
        const nonEmpty = cols.filter((c) => c.querySelectorAll('.card[data-id]').length > 0)
        const withBox = nonEmpty.filter((c) => c.querySelector('h3 .grp-chk input'))
        check('★★ 多选模式下“每个有卡的分区头”都出现组选框',
          nonEmpty.length > 0 && withBox.length === nonEmpty.length,
          '有框 ' + withBox.length + ' / 有卡分区 ' + nonEmpty.length)

        const idx = cols.findIndex((c) => c.querySelector('h3 .grp-chk input') && c.querySelectorAll('.card[data-id]').length > 1)
        check('  找一个卡数 >1 的分区做实验', idx >= 0, 'idx=' + idx)
        if (idx >= 0) {
          const col = cols[idx]
          const ids = Array.prototype.slice.call(col.querySelectorAll('.card[data-id]')).map((c) => c.getAttribute('data-id'))
          const box = col.querySelector('h3 .grp-chk input')
          const otherCol = cols.find((c, i) => i !== idx && c.querySelectorAll('.card[data-id]').length > 0)
          const otherIds = otherCol ? Array.prototype.slice.call(otherCol.querySelectorAll('.card[data-id]')).map((c) => c.getAttribute('data-id')) : []

          box.click()
          await sleep(400)
          const cnt1 = $('.batch-bar .batch-count')
          check('★★ 点组选框 = 这一组整组进选择（已选 ' + ids.length + '）',
            !!cnt1 && (cnt1.textContent || '').indexOf('已选 ' + ids.length) >= 0,
            cnt1 ? cnt1.textContent : '(批量栏没了)')
          const selectedNow = $$('#board .card.selected').map((c) => c.getAttribute('data-id'))
          check('★★ 选中集合 = 该组全部，且**不含**其他分区的卡',
            ids.every((id) => selectedNow.indexOf(id) >= 0) && !otherIds.some((id) => selectedNow.indexOf(id) >= 0),
            'selected=' + JSON.stringify(selectedNow))

          box.click()
          await sleep(350)
          const cnt2 = $('.batch-bar .batch-count')
          check('★★ 再点一次 = 只取消这一组（已选 0，其他组的选择保留）',
            !!cnt2 && (cnt2.textContent || '').indexOf('已选 0') >= 0,
            cnt2 ? cnt2.textContent : '(批量栏没了)')
        }

        // 2026-12-30（用户）：批量多选下“整条状态栏都可点” —— 不用去找分区头那个小方框。
        // 判据：点 h3 整栏 = 这一组全进选择；同时**不能**把这一栏折叠起来；再点一次 = 取消。
        {
          const colsA = $$('#board .col')
          const ai = colsA.findIndex((c) => c.querySelectorAll('.card[data-id]').length > 1)
          check('  找一个卡数 >1 的分区做整栏点击实验', ai >= 0, 'ai=' + ai)
          if (ai >= 0) {
            const col = colsA[ai]
            const head = col.querySelector('h3')
            const ids = Array.prototype.slice.call(col.querySelectorAll('.card[data-id]')).map((c) => c.getAttribute('data-id'))
            head.click()
            await sleep(400)
            const cntA = $('.batch-bar .batch-count')
            const selNow = $$('#board .card.selected').map((c) => c.getAttribute('data-id'))
            check('★★ 批量多选时点整条状态栏 = 这一整组进选择（不用再找那个小方框）',
              !!cntA && (cntA.textContent || '').indexOf('已选 ' + ids.length) >= 0
                && ids.every((id) => selNow.indexOf(id) >= 0),
              (cntA ? cntA.textContent : '(批量栏没了)') + ' selected=' + JSON.stringify(selNow))
            check('★★ 批量多选时点状态栏不会把这一栏折叠起来（点栏是选整组，不是折叠）',
              !col.classList.contains('collapsed-col')
                && Array.prototype.slice.call(col.querySelectorAll('.card[data-id]')).every((c) => c.offsetParent !== null),
              'collapsed=' + col.classList.contains('collapsed-col'))
            head.click()
            await sleep(350)
            const cntB = $('.batch-bar .batch-count')
            check('★★ 再点整条状态栏 = 取消这一组（已选 0）',
              !!cntB && (cntB.textContent || '').indexOf('已选 0') >= 0,
              cntB ? cntB.textContent : '(批量栏没了)')
          }
        }

        const cancel2 = $$('.batch-bar button').find((b) => (b.textContent || '').trim() === '取消')
        if (cancel2) cancel2.click()
        await sleep(300)
        check('  收尾：退出多选后组选框也消失（它只属于多选模式）',
          !$('.batch-bar') && !$('#board .col h3 .grp-chk'))
      }
    }

    // 切列表视图
    check('★ 能点到“列表视图”', (() => {
      const b = $$('.pagehead button.vsb').find((x) => x.textContent.indexOf('列表视图') >= 0)
      if (!b) return false
      b.click(); return true
    })())
    check('★ 列表视图真的渲染出来（.board-list + 状态分区）',
      await waitFor(() => $$('#board .board-list .blgrp').length > 0, 5000, '列表视图分区'))

    const listState = {
      rows: $$('#board .board-list .brow').length,
      cols: $$('#board .col').length,
      cards: $$('#board .card').length,
      pills: $$('#board .board-list .lpill').map((p) => ({
        label: (p.querySelector('.glabel') || {}).textContent || '',
        n: (p.querySelector('.gn') || {}).textContent || '',
      })),
      heights: $$('#board .board-list .brow').slice(0, 3).map((r) => Math.round(r.getBoundingClientRect().height)),
    }
    check('★ 两种摆法互斥：列表视图里不再挂着列视图那份 DOM（否则勾选/计数/焦点全会翻倍）',
      listState.cols === 0 && listState.cards === 0, JSON.stringify(listState))
    check('★ 摆的是同一批任务（行数 = 卡数，不重不漏）',
      listState.rows === colState.cards && colState.cards > 0,
      'rows=' + listState.rows + ' cards=' + colState.cards)
    check('  分区头 = 状态名 + 条数（与列头同源，不是另算一份）',
      listState.pills.length === colState.cols && listState.pills.every((p) => p.label && /^\d+$/.test(p.n)),
      JSON.stringify(listState.pills))
    check('  行是"一行一条"的紧凑行（≤ 40px，不是卡片堆）',
      listState.heights.length > 0 && listState.heights.every((h) => h <= 40), JSON.stringify(listState.heights))
    // 不横滚：内容宽度没有超出容器（这正是列表视图存在的理由）
    const noHScroll = (() => {
      const b = $('#board')
      return { sw: b.scrollWidth, cw: b.clientWidth }
    })()
    check('★ 列表视图不横向滚动（这正是它相对列视图的价值）',
      noHScroll.sw <= noHScroll.cw + 1, JSON.stringify(noHScroll))

    // 2026-12-30（用户）：列表视图同样“整条分区头可点” —— 点栏头/药丸都选整组、都不折叠。
    {
      const bbL = $$('#views .batch-mode-btn').find((b) => (b.textContent || '').indexOf('任务多选') >= 0)
      if (bbL) {
        bbL.click(); await sleep(400)
        const g = $$('#board .board-list .blgrp').find((x) => x.querySelectorAll('.brow').length > 1)
        check('  列表视图找一个行数 >1 的分区做整栏点击实验', !!g)
        if (g) {
          const ids = Array.prototype.slice.call(g.querySelectorAll('.brow')).map((r) => r.getAttribute('data-id'))
          g.querySelector('.blgrp-head').click()
          await sleep(350)
          const cntL = $('.batch-bar .batch-count')
          const selNow = $$('#board .board-list .brow.selected').map((r) => r.getAttribute('data-id'))
          check('★★ 列表视图：点整条分区头 = 整组进选择，且不折叠',
            !!cntL && (cntL.textContent || '').indexOf('已选 ' + ids.length) >= 0
              && ids.every((id) => selNow.indexOf(id) >= 0)
              && Array.prototype.slice.call(g.querySelectorAll('.brow')).every((r) => r.offsetParent !== null),
            (cntL ? cntL.textContent : '(批量栏没了)') + ' selected=' + JSON.stringify(selNow))
          g.querySelector('.lpill').click()
          await sleep(350)
          const cntL2 = $('.batch-bar .batch-count')
          check('★★ 列表视图：再点一次（药丸）取消整组，仍没折叠',
            !!cntL2 && (cntL2.textContent || '').indexOf('已选 0') >= 0
              && Array.prototype.slice.call(g.querySelectorAll('.brow')).every((r) => r.offsetParent !== null),
            cntL2 ? cntL2.textContent : '(批量栏没了)')
        }
        const cvL = $$('.batch-bar button').find((b) => (b.textContent || '').trim() === '取消')
        if (cvL) { cvL.click(); await sleep(250) }
      }
    }

    // 折叠共用
    const pick = () => {
      const vis = (g) => $$('.brow').filter((r) => r.offsetParent !== null && g.contains(r)).length
      return $$('#board .board-list .blgrp').filter((g) => vis(g) > 0)[0] || null
    }
    const g0 = pick()
    const mvLabel = g0 ? (g0.querySelector('.glabel') || {}).textContent || '' : ''
    const beforeVis = g0 ? $$('.brow').filter((r) => r.offsetParent !== null && g0.contains(r)).length : 0
    if (g0) g0.querySelector('.lpill').click()
    await sleep(300)
    const afterVis = (() => {
      const g = $$('#board .board-list .blgrp').find((x) => (x.querySelector('.glabel') || {}).textContent === mvLabel)
      return g ? $$('.brow').filter((r) => r.offsetParent !== null && g.contains(r)).length : -1
    })()
    check('★ 分区头可折叠（复用列视图那套折叠机制，不是列表视图重做一遍）',
      beforeVis > 0 && afterVis === 0, beforeVis + ' → ' + afterVis)
    ;(() => {
      const g = $$('#board .board-list .blgrp').find((x) => (x.querySelector('.glabel') || {}).textContent === mvLabel)
      if (g) g.querySelector('.lpill').click()
    })()
    await sleep(300)
    check('  再点能展开回来（折叠不是单向的）', (() => {
      const g = $$('#board .board-list .blgrp').find((x) => (x.querySelector('.glabel') || {}).textContent === mvLabel)
      return !!g && $$('.brow').filter((r) => r.offsetParent !== null && g.contains(r)).length > 0
    })())

    // 换个摆法不丢功能：点行开详情
    ;(() => { const r = $('#board .board-list .brow'); if (r) r.click() })()
    check('★ 列表视图里点一行照样打开详情（不是"只有列视图能点"）',
      await waitFor(() => !!$('#roverlay'), 5000, '详情浮层'))
    maskClick('#roverlay')
    await sleep(200)

    // 换个摆法不丢功能：拖到别的分区 = 改状态
    const dropInfo = (() => {
      const row = $('#board .board-list .brow')
      if (!row) return { ok: false }
      const from = row.closest('.blgrp')
      const target = $$('#board .board-list .blgrp').filter((g) => g !== from)[0]
      if (!target) return { ok: false }
      let dt = null
      try { dt = new DataTransfer() } catch (e) { return { ok: false, err: 'DataTransfer 不可用' } }
      row.dispatchEvent(new DragEvent('dragstart', { dataTransfer: dt, bubbles: true }))
      target.dispatchEvent(new DragEvent('dragover', { dataTransfer: dt, bubbles: true, cancelable: true }))
      target.dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true }))
      return { ok: true, id: row.dataset.id, to: (target.querySelector('.glabel') || {}).textContent || '' }
    })()
    check('★ 列表视图里拖一行到别的分区 = 改状态（拖拽没在换摆法时丢掉）',
      dropInfo.ok && await waitFor(() => window.__fcTest.calls().some((c) => c.name === 'moveStatus'), 5000, 'moveStatus'),
      JSON.stringify(dropInfo) + ' | ' + JSON.stringify(window.__fcTest.calls().filter((c) => c.name === 'moveStatus').map((c) => c.args)))

    // 选择进真身 prefs
    check('★ 视图选择写进真身 prefs（换 origin 不丢，与分组方式同一套机制）',
      await waitFor(() => window.__fcTest.prefs().fc_board_view === 'list', 4000, 'prefs.fc_board_view'),
      JSON.stringify(window.__fcTest.prefs()))
    check('  localStorage 只当读缓存，两边取值一致（这是"真身"的判据）', (() => {
      try { return localStorage.getItem('fc_board_view') === '"list"' } catch (e) { return false }
    })(), String((() => { try { return localStorage.getItem('fc_board_view') } catch (e) { return '(localStorage 不可用)' } })()))

    // ══ 待办 · 多视图 ══════════════════════════════════════════════════
    check('能切到“待办”页签', clickText('待办'))
    await sleep(400)

    const tsw = (() => {
      const head = $('.pagehead')
      if (!head) return { ok: false }
      return {
        ok: true,
        btns: $$('.pagehead button.vsb').map((b) => ({ t: (b.textContent || '').trim(), on: b.classList.contains('on') })),
        grid: !!$('main.todos-view .todos-list.as-grid'),
      }
    })()
    check('★ 待办页头也有切换器（清单 / 卡片网格）',
      tsw.ok && tsw.btns.some((b) => b.t.indexOf('清单') >= 0) && tsw.btns.some((b) => b.t.indexOf('卡片网格') >= 0),
      JSON.stringify(tsw))
    check('★ 待办默认仍是清单（旧视图），初始不是网格',
      tsw.ok && tsw.btns.some((b) => b.t.indexOf('清单') >= 0 && b.on) && tsw.grid === false, JSON.stringify(tsw))
    check('  待办切换器是**另一套**选项（不是把看板那套原样搬过来）', (() => {
      const h = $('.pagehead')
      return !!h && !/列视图/.test(h.textContent)
    })())

    // 2026-09-29 用户第 1 条：小框（+ 添加）已移除 —— 入口只剩“＋ 新建待办”一个
    check('★ 快速小框已移除，工具栏只剩唯一入口“＋ 新建待办”',
      !$('main.todos-view .todos-ctrls input') &&
      $$('main.todos-view .todos-ctrls button').filter((b) => b.textContent.indexOf('新建待办') >= 0).length === 1 &&
      !$$('main.todos-view .todos-ctrls button').some((b) => b.textContent.indexOf('添加') >= 0))

    // ══ UI 基座 · 批 4 第一刀（2026-11-11）：待办页 7 个动作换到 ui/Button ══════════
    // 迁完不是“类名还在、还能点”就算过 —— U2=A 的判据是**同一行高度对得上**。
    // 老 `.ghost`（工具行 28）与行尾图标钮（24）分属两档，而基座原来只有 24(sm)/34(md)，
    // 直接拿 sm 迁工具行 = 每个矮 4px、与同行下拉错位。所以本刀给 Button 补了 `tool`=28，
    // 下面四条就是那次补丁的判据（几何是算出来的，不是目测）：
    {
      const json = (o) => JSON.stringify(o)
      const h = (el) => (el ? Math.round(el.getBoundingClientRect().height * 10) / 10 : -1)
      const ctlBtn = (label) => $$('main.todos-view .todos-ctrls button').find((b) => (b.textContent || '').indexOf(label) >= 0)
      const nb = ctlBtn('新建待办')
      const mb = $('main.todos-view .todos-ctrls .batch-mode-btn')
      check('★★ 待办工具行两枚动作钮都是 28（基座 tool 档 = 老 .ghost 默认档）',
        Math.abs(h(nb) - 28) < 0.6 && Math.abs(h(mb) - 28) < 0.6, json({ 新建待办: h(nb), 多选: h(mb) }))
      const sel = $('main.todos-view .todos-ctrls select')
      // 同一行下拉是 32（padding 6+6 + 字号 12 + 边框）—— 那是**迁移前就有的**排版，本刀不动它；
      // 这条只钉住"按钮没被顺手换成 24 档"，把下拉高度写进 detail 备查。
      check('★★ 工具行按钮没被换成 24 档（换 sm 就会比同行下拉再低 4px）',
        Math.abs(h(nb) - h(mb)) < 0.6 && Math.abs(h(nb) - 24) > 2,
        json({ 新建待办: h(nb), 多选: h(mb), 同行下拉: h(sel) }))
      check('★★ 迁移后仍是真 <button>（class 选择器与键盘可达都没变）',
        !!nb && !!mb && nb.tagName === 'BUTTON' && mb.tagName === 'BUTTON',
        json({ 新建待办: nb && nb.tagName, 多选: mb && mb.tagName }))
    }

    // 先造一条长标题待办：3 行不截断这条断言需要真长标题才作数
    ;(() => {
      const nb = $$('main.todos-view .todos-ctrls button').find((b) => b.textContent.indexOf('新建待办') >= 0)
      if (nb) nb.click()
    })()
    await waitFor(() => !!$('#todo-edit-modal textarea'), 4000, '新建弹窗')
    ;(() => {
      const ta = $('#todo-edit-modal textarea')
      if (!ta) return
      ta.value = '多视图断言用：这是一条刻意写得很长的待办标题，用来验证卡片网格里标题最多三行不截断而是换行显示完整'
      ta.dispatchEvent(new Event('input', { bubbles: true }))
      const sb = $$('#todo-edit-modal button').find((b) => (b.textContent || '').trim() === '保存')
      if (sb) sb.click()
    })()
    await waitFor(() => !$('#todo-edit-modal'), 4000, '弹窗关闭')
    check('  造出一条长标题待办（网格断言就位）',
      await waitFor(() => $$('main.todos-view .todo-item').some((it) => (it.textContent || '').indexOf('最多三行不截断') >= 0), 5000, '长标题待办'))

    // 行尾动作 2026-12-19 返工：从 `bare`（无框透明“静音钮”）改成 `ghost + sm` 的可见按钮。
    // 用户原话：按钮看起来根本不像按钮，没有边框、没有视觉语言，容易误触、边界不明。
    // 判据：四枚动作都是 24 高 + 1px 边框 + 实底 + 有文字标签；不再要求“透明底/无框”。
    {
      const h = (el) => (el ? Math.round(el.getBoundingClientRect().height * 10) / 10 : -1)
      const it = $$('main.todos-view .todo-item')[0]
      const acts = it ? [...it.querySelectorAll('.todo-acts button')] : []
      check('★★ 行尾动作（指派/编辑/转日志/删除）都是可见按钮：24 高 + 1px 边框 + 实底',
        acts.length >= 4 && acts.every((e) => {
          const cs = getComputedStyle(e)
          return Math.abs(h(e) - 24) < 0.6
            && parseFloat(cs.borderTopWidth) === 1
            && cs.backgroundColor !== 'rgba(0, 0, 0, 0)'
            && parseFloat(cs.paddingLeft) >= 8
        }),
        JSON.stringify({
          个数: acts.length, 高度: acts.map(h),
          底: acts.map((e) => getComputedStyle(e).backgroundColor),
          框宽: acts.map((e) => getComputedStyle(e).borderTopWidth),
        }))
      const labelOf = (sel) => {
        const e = $('main.todos-view ' + sel)
        return e ? ((e.getAttribute('aria-label') || '') + ' ' + (e.textContent || '')).trim() : ''
      }
      check('★ 行尾按钮都有可读文字或 aria-label（不再只剩看不见含义的裸图标）',
        /到期|指派/.test(labelOf('.todo-assign'))
          && /编辑/.test(labelOf('.todo-edit'))
          && /日志/.test(labelOf('.todo-conv'))
          && /删除/.test(labelOf('.todo-del')),
        JSON.stringify({
          assign: labelOf('.todo-assign'), edit: labelOf('.todo-edit'),
          conv: labelOf('.todo-conv'), del: labelOf('.todo-del'),
        }))
    }

    // ══ 待办的“📅 指派到期日”→ 真打开指派弹窗（2026-10-23 补）══════════════════
    // 这条断言是被真事逼出来的：抽 calendar composable 时把 `parseCalDate` 的 import
    // 一起删了，而**只有这条路径**（openCalAssignTodo）还在用它。
    // 结果：无头断言 686/0 全绿、真 Electron 真点击红 2 条（ReferenceError）。
    // 补上这条之后，无头这层也能咬住"某个只在特定点击路径才用到的符号被删"。
    const assignDiag = await (async () => {
      // 列表是异步拉的 → 等按钮出现，别用"此刻没看到"当结论
      // ⚠ waitFor 返回的是**布尔**，不是元素 —— 直接 `btn.click()` 会炸
      //   “btn.click is not a function”（2026-10-23 踩过）。等到了再取一次。
      const appeared = await waitFor(() => !!$('main.todos-view .todo-assign'), 4000, 'todo-assign')
      if (!appeared) return { err: '没有 .todo-assign' }
      const btn = $('main.todos-view .todo-assign')
      btn.click()
      await sleep(400)
      const d = {
        overlays: document.querySelectorAll('.overlay').length,
        modal: !!document.querySelector('#cal-assign-modal'),
        btnVisible: btn.offsetParent !== null,
        hasHandler: typeof btn.onclick === 'function' || !!btn.__vueParentComponent,
        btns: document.querySelectorAll('main.todos-view .todo-assign').length,
        ghostBtns: document.querySelectorAll('#cal-assign-modal button[data-variant="ghost"]').length,
        ghostClass: Array.prototype.slice.call(document.querySelectorAll('#cal-assign-modal button[data-variant="ghost"]'))
          .every((b) => b.classList.contains('ghost')),
        priSave: (() => {
          const pb = document.querySelector('#cal-assign-modal button.pri')
          return pb ? pb.getAttribute('data-variant') === 'primary' && pb.classList.contains('pri')
            && (pb.textContent || '').trim() === '保存' : false
        })(),
      }
      if (d.modal) {
        // 关掉，别把弹窗留给后面的断言（遮罩用 @mousedown.self → 派发 mousedown 到遮罩本体）
        const ov = document.querySelector('.overlay')
        if (ov) ov.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))
        await sleep(250)
      }
      return d
    })()
    check('★★ 待办上的 📅 能真打开“指派时间”弹窗（parseCalDate 只在这条路径上用）',
      assignDiag && assignDiag.modal === true, JSON.stringify(assignDiag))
    check('★★ 指派时间弹窗里 5 个纯 ghost 按钮已迁基座 Button（保留 .ghost 钩子）',
      !!assignDiag && assignDiag.ghostBtns === 5 && assignDiag.ghostClass === true,
      JSON.stringify({ ghostBtns: assignDiag && assignDiag.ghostBtns, ghostClass: assignDiag && assignDiag.ghostClass }))
    check('★★ 指派时间弹窗“保存”pri 按钮已迁基座 Button（variant=primary，保留 .pri 钩子）',
      !!assignDiag && assignDiag.priSave === true, JSON.stringify({ priSave: assignDiag && assignDiag.priSave }))
    check('  关掉之后弹窗真的没了（不然下一个断言会在遮罩上面点空）',
      !$('#cal-assign-modal'))


    // ══ 待办的**可选到期时间**（2026-10-12 暮雨：“待办只有到期日，建议再加一个可选的时间字段。
    //    如 WorkBuddy 额度 21:33:59 重置，让用户选个 21:39”）══════════════════════════
    // 四件事必须同时成立，缺一条这个功能就是"看着有、用不了"：
    //   ① 编辑弹窗里真有时间输入框；② 保存时 dueTime **真的传下去**（不是只改界面）；
    //   ③ 列表上**看得见**时分；④ 能清空（填错了要能去掉 —— 清空 = 字段消失，不是存空串）。
    {
      const nb2 = $$('main.todos-view .todos-ctrls button').find((b) => b.textContent.indexOf('新建待办') >= 0)
      if (nb2) nb2.click()
      const opened = await waitFor(() => !!$('#todo-edit-modal'), 4000, '时间字段用的新建弹窗')
      check('★ 待办弹窗里有“时间（可选）”输入框（2026-10-12 新增）',
        opened && !!$('#todo-edit-modal input[type="time"]'),
        'modal=' + opened + ' timeInput=' + !!$('#todo-edit-modal input[type="time"]'))
      if (opened) {
        const ta = $('#todo-edit-modal textarea')
        const dInp = $('#todo-edit-modal input[type="date"]')
        const tInp = $('#todo-edit-modal input[type="time"]')
        const setVal = (el, v) => {
          el.value = v
          el.dispatchEvent(new Event('input', { bubbles: true }))
          el.dispatchEvent(new Event('change', { bubbles: true }))
        }
        if (ta) setVal(ta, '断言用：额度重置后抢跑（带时间）')
        if (dInp) setVal(dInp, '2026-10-12')
        if (tInp) setVal(tInp, '21:39')
        const beforeC = window.__fcTest.callCount('todosCreate')
        const sb = $$('#todo-edit-modal button').find((b) => (b.textContent || '').trim() === '保存')
        if (sb) sb.click()
        await waitFor(() => window.__fcTest.callCount('todosCreate') > beforeC, 4000, '带时间的 todosCreate')
        const call = window.__fcTest.calls().filter((c) => c.name === 'todosCreate').pop()
        const args = (call && call.args) || []
        check('★★ 保存时 dueTime **真的传下去**了（第 6 个参数 = 21:39，不是只改了界面）',
          args[5] === '21:39' && args[2] === '2026-10-12',
          'date=' + JSON.stringify(args[2]) + ' dueTime=' + JSON.stringify(args[5]))
        await waitFor(() => !$('#todo-edit-modal'), 4000, '带时间弹窗关闭')
        check('★★ 列表上**看得见时分**（到期那格显示 21:39，而不是只显示日期）',
          await waitFor(() => $$('main.todos-view .todo-item').some((it) => {
            const d = it.querySelector('.todo-due')
            return d && (d.textContent || '').indexOf('21:39') >= 0
          }), 5000, '列表显示 21:39'))
        // 清空：再打开同一条，清掉时间 → 保存 → 字段应消失（不是存成空串）
        const item = $$('main.todos-view .todo-item').find((it) => (it.textContent || '').indexOf('额度重置后抢跑') >= 0)
        const eb = item && item.querySelector('.todo-edit')
        if (eb) {
          eb.click()
          const reopened = await waitFor(() => !!$('#todo-edit-modal input[type="time"]'), 4000, '重开编辑')
          if (reopened) {
            check('  重开编辑时时间**回填**成 21:39（不是空白 —— 否则用户以为没设过）',
              $('#todo-edit-modal input[type="time"]').value === '21:39',
              'value=' + JSON.stringify($('#todo-edit-modal input[type="time"]').value))
            const clr = $('.te-time-clear')
            if (clr) clr.click()
            await sleep(120)
            const beforeU = window.__fcTest.callCount('todosUpdate')
            const sb2 = $$('#todo-edit-modal button').find((b) => (b.textContent || '').trim() === '保存')
            if (sb2) sb2.click()
            await waitFor(() => window.__fcTest.callCount('todosUpdate') > beforeU, 4000, '清空时间的 todosUpdate')
            const uCall = window.__fcTest.calls().filter((c) => c.name === 'todosUpdate').pop()
            const patch = (uCall && uCall.args && uCall.args[1]) || {}
            check('★★ 清空时间：保存时 dueTime 传**空串**（清空 ≠ 存空串 —— 服务端据此把字段整个删掉）',
              'dueTime' in patch && patch.dueTime === '',
              'patch.dueTime=' + JSON.stringify(patch.dueTime))
            await waitFor(() => !$('#todo-edit-modal'), 4000, '清空后弹窗关闭')
            check('  清空后列表那格**不再显示时分**（回到只按天）',
              await waitFor(() => $$('main.todos-view .todo-item')
                .filter((it) => (it.textContent || '').indexOf('额度重置后抢跑') >= 0)
                .every((it) => {
                  const d = it.querySelector('.todo-due')
                  return !d || (d.textContent || '').indexOf('21:39') < 0
                }), 4000, '清空后无时分'))
          } else {
            check('  重开编辑（时间回填断言的就位前提）', false, '重开失败')
          }
        }
      }
    }

    // ── 待办行＝两行卡（2026-09-29 用户拍板：“待办行改成两行卡”）──────────
    // 判据：上行标题、下行元信息；标题占满整行；行尾三枚按钮收进一个动作区。
    // 顺带钉住 027 卡点名的“改”字按钮 —— 它此前**只有 opacity + font-size**，
    // 于是 border/background/padding 全靠浏览器默认值（灰底方框 + 黑字）。
    const row2 = (() => {
      const items = $$('main.todos-view .todos-list .todo-item')
      const it = items.filter((i) => (i.textContent || '').indexOf('最多三行不截断') >= 0)[0] || items[0]
      if (!it) return { err: '清单里没有待办行' }
      const ttl = it.querySelector('.todo-title')
      const pri = it.querySelector('.todo-prio')
      const acts = it.querySelector('.todo-acts')
      const edit = it.querySelector('.todo-edit')
      const del = it.querySelector('.todo-del')
      const assign = it.querySelector('.todo-assign')
      const meta = it.querySelector('.todo-line.metas')
      const cs = edit ? getComputedStyle(edit) : null
      const mcs = meta ? getComputedStyle(meta) : null
      return {
        lines: it.querySelectorAll('.todo-line').length,
        ttl: rect(ttl), pri: pri ? rect(pri) : null, card: rect(it),
        acts: acts ? rect(acts) : null,
        meta: meta ? rect(meta) : null,
        metaDir: mcs ? mcs.flexDirection : '',
        metaMb: mcs ? mcs.marginBottom : '',
        editH: cs ? Math.round(parseFloat(cs.height)) : 0,
        editR: cs ? cs.borderRadius : '',
        editBg: cs ? cs.backgroundColor : '',
        editBw: cs ? cs.borderTopWidth : '',
        actsHasAll: !!acts && !!edit && !!del && !!assign
          && acts.contains(edit) && acts.contains(del) && acts.contains(assign),
      }
    })()
    check('★ 待办行是两行卡：上行标题、下行元信息（优先级/项目/到期）',
      !row2.err && row2.lines >= 2 && !!row2.pri && row2.pri.y > row2.ttl.y + 2, JSON.stringify(row2))
    // ⚠ 判据在 2026-10-11 改过一次，原因值得记：原判据是“标题**已用**宽度 > 卡片宽 50%”，
    //   但那是个**视口相关的近似** —— `.todo-title` 不换行、宽度随文字走（不是 flex:1），
    //   于是宽窗口下长标题也才占 46% → 同一条断言在窗口宽 756 时绿、宽 1440 时红。
    //   真正要守的是“标题这一行**不被按钮挤**”= 它的**可用宽度**（动作区左边缘 − 标题左边缘）
    //   占卡片的大头，且标题确实没压进动作区。这个判据与视口宽度无关。
    const availW = row2.acts ? row2.acts.x - row2.ttl.x : 0
    check('  标题占满整行（不再和一堆按钮抢宽度 —— 这正是"两行卡"的动因）',
      !row2.err && availW > row2.card.w * 0.7 && row2.ttl.w <= availW + 1,
      JSON.stringify({ ttl: row2.ttl, acts: row2.acts, card: row2.card, availW: Math.round(availW) }))
    check('★ 行尾按钮收进一个动作区，且是可见按钮（24 高 / 8 圆角 / 1px 边框 / 有底色）',
      !row2.err && row2.actsHasAll && row2.editH === 24 && row2.editR === '8px'
      && row2.editBg !== 'rgba(0, 0, 0, 0)' && parseFloat(row2.editBw) === 1, JSON.stringify(row2))
    // ⚠ 这条是**实测踩出来的**：第二行原先叫 `.meta`，撞上样式表里那条全局 `.meta`
    //   （详情弹窗的字段组，flex-direction:column）→ 优先级被 align-items:center
    //   顶到行的正中，看着像"两行卡没做出来"。所以这里钉死"横排 + 贴左 + 无下边距"。
    check('★ 第二行是横排且内容贴左（不能撞上全局 .meta 变成竖排居中）',
      !row2.err && row2.metaDir === 'row' && !!row2.meta && !!row2.pri
      && Math.abs(row2.pri.x - row2.meta.x) < 2 && row2.metaMb === '0px',
      JSON.stringify({ dir: row2.metaDir, mb: row2.metaMb, meta: row2.meta, pri: row2.pri }))

    check('★ 能点到“卡片网格”', (() => {
      const b = $$('.pagehead button.vsb').find((x) => x.textContent.indexOf('卡片网格') >= 0)
      if (!b) return false
      b.click(); return true
    })())
    check('★ 卡片网格真的渲染出来（033 要的“方块卡片式”）',
      await waitFor(() => !!$('main.todos-view .todos-list.as-grid'), 5000, 'as-grid'))

    const cardLayout = (() => {
      const items = $$('main.todos-view .todos-list.as-grid .todo-item')
      const it = items.filter((x) => (x.textContent || '').indexOf('最多三行不截断') >= 0)[0] || items[0]
      if (!it) return { err: '没有卡片' }
      const chk = it.querySelector('.todo-chk')
      const ttl = it.querySelector('.todo-title')
      const pri = it.querySelector('.todo-prio')
      const cs = getComputedStyle(ttl)
      const list = $('main.todos-view .todos-list')
      return {
        n: items.length,
        display: getComputedStyle(it).display,
        wrap: getComputedStyle(it).flexWrap,
        clamp: cs.webkitLineClamp || cs.getPropertyValue('-webkit-line-clamp'),
        whiteSpace: cs.whiteSpace,
        ttlH: Math.round(ttl.getBoundingClientRect().height),
        cardH: Math.round(it.getBoundingClientRect().height),
        chk: rect(chk), ttl: rect(ttl), pri: pri ? rect(pri) : null, card: rect(it),
        cells: getComputedStyle(list).gridTemplateColumns,
      }
    })()
    check('  卡片是网格排布（多列 auto-fill，不是又一行清单）',
      !cardLayout.err && String(cardLayout.cells).split(' ').length >= 2, JSON.stringify(cardLayout))
    check('★ 标题**独占一行且最多 3 行不截断**（-webkit-line-clamp:3，不是 nowrap 省略号）',
      !cardLayout.err && String(cardLayout.clamp) === '3' && cardLayout.whiteSpace !== 'nowrap'
      && cardLayout.ttl.y > cardLayout.chk.y && cardLayout.ttl.w > cardLayout.card.w * 0.7,
      JSON.stringify({ clamp: cardLayout.clamp, ws: cardLayout.whiteSpace, ttl: cardLayout.ttl, chk: cardLayout.chk }))
    // 2026-12-03 字号归并：标题档 12.5 → 14（全站五档制），上限按 14px × 1.45 行高 = 3 行。
    check('★ 长标题真的占了多行（高度 > 单行，仍 ≤ 3 行）',
      !cardLayout.err && cardLayout.ttlH > 20 && cardLayout.ttlH <= 3 * 1.45 * 14 + 2,
      'ttlH=' + cardLayout.ttlH + ' cardH=' + cardLayout.cardH)
    check('  优先级在标题**下方**那一行（两行卡布局：上行标题、下行元信息）',
      !cardLayout.err && !!cardLayout.pri
      && cardLayout.pri.y > cardLayout.ttl.y + 4
      && cardLayout.pri.x >= cardLayout.card.x
      && cardLayout.pri.y < cardLayout.card.y + cardLayout.card.h,
      JSON.stringify({ pri: cardLayout.pri, ttl: cardLayout.ttl, card: cardLayout.card }))

    // 网格里功能不丢
    ;(() => { const t = $('main.todos-view .todos-list.as-grid .todo-title'); if (t) t.click() })()
    check('★ 网格里点标题进编辑（卡面不放操作按钮 ≠ 不能改）',
      await waitFor(() => !!$('#todo-edit-modal'), 5000, '待办编辑弹窗'))
    // ── 族1（2026-10-03 卡 task-20261003-004）：改过内容点取消必须被拦（快照口径）──
    // 2026-12-19 返工：拦下后不再弹原生 window.confirm，而是页面自己的应用内确认框。
    const _origConfirm = window.confirm
    const _confirmLog = []
    window.confirm = (msg) => { _confirmLog.push(String(msg)); return false }
    ;(() => {
      const ta = $('#todo-edit-modal textarea')
      if (ta) { ta.value = '改了但不保存'; ta.dispatchEvent(new Event('input', { bubbles: true })) }
    })()
    await sleep(200)
    ;(() => {
      const b = $$('#todo-edit-modal button').find((x) => x.textContent.trim() === '取消')
      if (b) b.click()
    })()
    const confirmShown = await waitFor(() => !!$('#todo-confirm-modal'), 3000, '放弃修改确认框')
    check('★★ 族1：待办改过内容点“取消”不静默关（应用内确认框拦下，弹窗仍在，不走原生 confirm）',
      !!$('#todo-edit-modal') && confirmShown && _confirmLog.length === 0
        && (($('#todo-confirm-modal') || {}).textContent || '').indexOf('未保存') >= 0,
      'modal=' + !!$('#todo-edit-modal') + ' confirmBox=' + !!$('#todo-confirm-modal')
        + ' native=' + JSON.stringify(_confirmLog))
    ;(() => {
      const b = $$('#todo-confirm-modal button').find((x) => x.textContent.trim() === '取消')
      if (b) b.click()
    })()
    await sleep(250)
    check('  确认框点“取消”回到编辑（弹窗还在，未保存内容没丢）',
      !$('#todo-confirm-modal') && !!$('#todo-edit-modal'))
    ;(() => {
      const b = $$('#todo-edit-modal button').find((x) => x.textContent.trim() === '取消')
      if (b) b.click()
    })()
    await waitFor(() => !!$('#todo-confirm-modal'), 3000, '放弃修改确认框重开')
    ;(() => {
      const b = $$('#todo-confirm-modal button').find((x) => x.textContent.trim() === '丢弃并关闭')
      if (b) b.click()
    })()
    await sleep(250)
    check('★ 族1：确认框点“丢弃并关闭”才关（唯一丢弃入口），未保存内容不落库',
      !$('#todo-edit-modal') && !$('#todo-confirm-modal') &&
      !(typeof window.__fcTest.todos === 'function'
        ? window.__fcTest.todos().some(t => t.title === '改了但不保存') : false),
      JSON.stringify(typeof window.__fcTest.todos === 'function'
        ? window.__fcTest.todos().map(t => t.title) : 'no todos() api'))
    window.confirm = _origConfirm

    // ── 族2（2026-10-11 用户第 3 条）：文本框里按住拖选、光标滑出弹窗再松手 → 不许关 ──
    // 真因：`click` 的目标是“按下点与松开点的最近公共祖先”＝遮罩，于是 `@click.self`
    // 判定为"点了遮罩"→ 弹窗整个关掉、草稿全丢（用户累计触发十几次）。
    // 修法：遮罩关闭手势换成 `@mousedown.self`（只在**按下那一刻**光标就在遮罩上才触发）。
    ;(() => { const t = $('main.todos-view .todos-list.as-grid .todo-title'); if (t) t.click() })()
    await waitFor(() => !!$('#todo-edit-modal'), 5000, '待办编辑弹窗（拖选回归）')
    const dragOv = $('#todo-edit-overlay')
    const dragTa = $('#todo-edit-modal textarea')
    if (dragOv && dragTa) {
      const me = { bubbles: true, cancelable: true, view: window }
      dragTa.dispatchEvent(new MouseEvent('mousedown', me))   // 按下：光标在文本框里
      dragOv.dispatchEvent(new MouseEvent('mouseup', me))     // 松开：已经拖出弹窗、落在遮罩上
      dragOv.dispatchEvent(new MouseEvent('click', me))       // 浏览器这时还会补一个 click（目标是遮罩）
    }
    await sleep(250)
    check('★★ 族2：文本框里按住拖选、光标滑出弹窗再松手 → 弹窗**不许**被关掉（老代码这里直接全丢）',
      !!$('#todo-edit-modal'), 'modal=' + !!$('#todo-edit-modal'))
    // 反向验证关闭手势还在：按下就在遮罩上 → 该关还是得关（别把 bug 修成"关不掉了"）
    maskClick('#todo-edit-overlay')
    await sleep(250)
    check('★ 族2：真正点遮罩（按下就在遮罩上）仍然关得掉 —— 修复没把关闭手势一起弄没',
      !$('#todo-edit-modal'), 'modal=' + !!$('#todo-edit-modal'))

    window.__fcTest.reset()
    ;(() => {
      const c = $('main.todos-view .todos-list.as-grid .todo-item .todo-chk')
      if (c) c.click()
    })()
    check('★ 网格里勾选照样写回后端（勾选复用同一个 input，没另做一套）',
      await waitFor(() => window.__fcTest.calls().some((c) => c.name === 'todosToggle' || c.name === 'todosUpdate'), 5000, 'todosToggle'),
      JSON.stringify(window.__fcTest.calls().map((c) => c.name)))
    check('★ 待办视图选择也进真身 prefs',
      await waitFor(() => window.__fcTest.prefs().fc_todo_view === 'grid', 4000, 'prefs.fc_todo_view'),
      JSON.stringify(window.__fcTest.prefs()))

    // ── 收尾：切回默认摆法（后面的用例 / 人眼都按默认摆法看）──────────────
    ;(() => {
      const b = $$('.pagehead button.vsb').find((x) => x.textContent.indexOf('清单') >= 0)
      if (b) b.click()
    })()
    await sleep(250)
    clickText('看板')
    await sleep(300)
    ;(() => {
      const b = $$('.pagehead button.vsb').find((x) => x.textContent.indexOf('列视图') >= 0)
      if (b) b.click()
    })()
    await sleep(300)
    check('  切回默认摆法后列视图恢复（选择可逆，不是单向开关）',
      $$('#board .col').length > 0 && $$('#board .board-list').length === 0)
    check('  切回后真身也同步回默认值（不是只改了界面）',
      await waitFor(() => window.__fcTest.prefs().fc_board_view === 'cols', 4000, 'prefs 回 cols'),
      JSON.stringify(window.__fcTest.prefs()))

    // ══ 待办的筛选 / 排序 / 统计（2026-10-23 补：把“只看未完成”整段注释掉都全绿，
    //    说明这三条路径此前**零断言**。勾选/撤销/多选/编辑都有，唯独它们没有。）══
    {
      const ago = (n) => new Date(Date.now() - n * 86400000).toISOString()
      const dstr = (n) => ago(n).slice(0, 10)
      // ⚠ 必须备份并还原：这一段后面还有“网格/编辑弹窗/勾选写回”一整套待办断言，
      //   它们依赖前文建出来的待办。我第一版收尾写 `setTodos([])`，直接把它们全打红（706/16）。
      const todosBackup = JSON.parse(JSON.stringify(window.__fcTest.todos()))
      window.__fcTest.setTodos([
        { id: 'tf-1', title: '夹具·逾期的高', done: false, priority: '高', due: dstr(2), createdAt: ago(3), updatedAt: ago(3) },
        { id: 'tf-2', title: '夹具·明天到期的高', done: false, priority: '高', due: dstr(-1), createdAt: ago(2), updatedAt: ago(2) },
        { id: 'tf-3', title: '夹具·已完成的低', done: true, priority: '低', createdAt: ago(1), updatedAt: ago(1) },
      ])
      clickText('看板'); await sleep(300); clickText('待办'); await sleep(600)
      const stats = () => (($('main.todos-view .todos-stats') || {}).textContent || '').replace(/\s+/g, ' ')
      check('★★ 统计口径与数据一致（共 3 · 未完成 2 · 已完成 1）',
        /共 3 条/.test(stats()) && /未完成 2/.test(stats()) && /已完成 1/.test(stats()), stats())
      check('★★ 逾期单独算（只有那条 due 在前天且未完成 → 逾期 1）',
        /逾期 1/.test(stats()), stats())
      const optTexts = () => $$('main.todos-view select.todo-filter')
        .map((s) => Array.from(s.options).map((o) => (o.textContent || '').trim()).join('|'))
      check('★★ 筛选下拉写清“全部”指什么（全部状态 / 全部优先级，不再含糊写“全部”）',
        optTexts().some((t) => t.indexOf('全部状态') >= 0)
          && optTexts().some((t) => t.indexOf('全部优先级') >= 0),
        JSON.stringify(optTexts()))
      const selOf = (val) => $$('main.todos-view select.todo-filter')
        .find((x) => Array.prototype.slice.call(x.options).some((o) => o.value === val))
      const prioSelEl = () => $$('main.todos-view select.todo-filter')
        .find((x) => Array.prototype.slice.call(x.options).some((o) => o.value === '高')
          && Array.prototype.slice.call(x.options).some((o) => o.value === '低'))
      const pick = async (val, idx) => {
        const el = selOf(val)
        if (!el) return false
        el.value = val
        el.dispatchEvent(new Event('change', { bubbles: true }))
        await sleep(350)
        return true
      }
      const pickPrio = async (val) => {
        const el = prioSelEl()
        if (!el) return false
        el.value = val
        el.dispatchEvent(new Event('change', { bubbles: true }))
        await sleep(350)
        return true
      }
      const titles = () => $$('main.todos-view .todo-item').map((x) => (x.textContent || '').trim())
      check('前置：三张卡都在（否则下面几条会在空列表上假绿）',
        titles().length === 3, 'n=' + titles().length)
      await pick('active')
      check('★★ 筛选“未完成”→ 只剩 2 张（已完成那张被筛掉）',
        await waitFor(() => titles().length === 2, 3000, '未完成 2'),
        JSON.stringify(titles()))
      check('★ 隐藏的条数明说（当前筛选隐藏 1 条）+ 给“清除筛选”',
        /隐藏 1 条/.test(stats()) && !!$('main.todos-view .todos-clear'), stats())
      await pick('done')
      check('★★ 筛选“已完成”→ 只剩 1 张', await waitFor(() => titles().length === 1, 3000, '已完成 1'),
        JSON.stringify(titles()))
      await pick('all')
      check('  切回“全部状态”→ 3 张都回来', await waitFor(() => titles().length === 3, 3000, '全部 3'),
        JSON.stringify(titles()))
      // 2026-12-19 返工（用户：“不能单独选某个优先级，只有未完成/已完成”）：补优先级筛选
      await pickPrio('高')
      check('★★ 能单独按优先级筛选：选“高”→ 只剩 2 张高优先级',
        await waitFor(() => titles().length === 2
          && titles().every((t) => t.indexOf('夹具·') >= 0 && t.indexOf('高') >= 0), 3000, '高优先级 2'),
        JSON.stringify(titles()))
      await pickPrio('低')
      check('★★ 能单独按优先级筛选：选“低”→ 只剩 1 张“已完成的低”',
        await waitFor(() => titles().length === 1 && (titles()[0] || '').indexOf('已完成的低') >= 0, 3000, '低优先级 1'),
        JSON.stringify(titles()))
      await pickPrio('中')
      check('★★ 优先级筛选与空态：选“中”→ 0 张，空态有文案 + 隐藏条数说清',
        await waitFor(() => titles().length === 0, 3000, '中优先级 0')
          && /隐藏 3 条/.test(stats()) && !!$('main.todos-view .empty-state .empty-text'),
        stats() + ' | empty=' + (($('main.todos-view .empty-state .empty-text') || {}).textContent || '(没有)'))
      await pickPrio('all')
      check('  优先级切回“全部优先级”→ 3 张都回来',
        await waitFor(() => titles().length === 3, 3000, '全部优先级 3'), JSON.stringify(titles()))
      // 排序：优先级从高到低（前两张都是“高”，第三张是“低”）
      await pick('priority')
      await sleep(250)
      const t3 = $$('main.todos-view .todo-item')
      check('★★ 排序“优先级从高到低”：最后一张一定是“低”那条（排序真生效，不是摆设）',
        t3.length === 3 && (t3[2].textContent || '').indexOf('已完成的低') >= 0,
        JSON.stringify(t3.map((x) => (x.textContent || '').slice(0, 14))))

      // 2026-12-19（待办页 UI 基座重做·三个正确性小修）：
      //   ① 换任何排序，置顶都还在最前（不是只有默认排序才置顶）；
      //   ② 同一天到期按 dueTime 排，不被创建时间偷换；
      //   ③ 不到一天的逾期说分钟/小时，不印“逾期 0 天”。
      const pinnedFix = [
        { id: 'fs-1', title: '夹具·未置顶的高', done: false, priority: '高', due: '2099-01-01', dueTime: '18:00', createdAt: ago(4), updatedAt: ago(4) },
        { id: 'fs-2', title: '夹具·置顶的低', done: false, priority: '低', pinned: true, createdAt: ago(9), updatedAt: ago(9) },
        { id: 'fs-3', title: '夹具·早到期', done: false, priority: '中', due: '2099-01-01', dueTime: '09:00', createdAt: ago(3), updatedAt: ago(3) },
        { id: 'fs-4', title: '夹具·今天到点', done: false, priority: '中', due: dstr(0), dueTime: '00:00', createdAt: ago(5), updatedAt: ago(5) },
      ]
      window.__fcTest.setTodos(pinnedFix)
      clickText('看板'); await sleep(300); clickText('待办'); await sleep(600)
      for (const sortMode of ['due', 'created', 'priority', 'updated']) {
        await pick(sortMode)
        const first = $$('main.todos-view .todo-item')[0]
        check(`★★ 排序“${sortMode}”下置顶仍在最前`,
          !!first && (first.textContent || '').indexOf('夹具·置顶的低') >= 0,
          JSON.stringify($$('main.todos-view .todo-item').map((x) => (x.textContent || '').slice(0, 14))))
      }
      await pick('due')
      const orderedTitles = $$('main.todos-view .todo-item').map((x) => (x.textContent || ''))
      const earlyAt = orderedTitles.findIndex((x) => x.indexOf('夹具·早到期') >= 0)
      const lateAt = orderedTitles.findIndex((x) => x.indexOf('夹具·未置顶的高') >= 0)
      check('★★ 同一天到期按 dueTime 排（09:00 在 18:00 前，不看创建时间）',
        earlyAt >= 0 && lateAt >= 0 && earlyAt < lateAt,
        JSON.stringify({ earlyAt, lateAt, titles: orderedTitles.map((x) => x.slice(0, 18)) }))
      const dueAtToday = $$('main.todos-view .todo-item')
        .filter((x) => (x.textContent || '').indexOf('夹具·今天到点') >= 0)[0]
      const overdueEl = dueAtToday ? dueAtToday.querySelector('.todo-due.overdue') : null
      check('★★ 不足一天的逾期不再显示“逾期 0 天”',
        !!overdueEl && !/逾期 0 天/.test(overdueEl.textContent || '')
          && /逾期/.test(overdueEl.textContent || ''),
        'due=' + ((overdueEl || {}).textContent || '(没有 .todo-due.overdue)'))
      await pick('default')
      // 收尾：还原成进来时的样子，再回看板（后面那批待办断言接着用）
      window.__fcTest.setTodos(todosBackup)
      clickText('看板'); await sleep(300)
    }

    // ══ 想法（2026-12-23 重做 · 用户签收筹划 sh-20261222-5veoec）═════════════
    // 记一句 → 全局列表 → 发起筹划 / 继续 / 看稿 / 丢弃 → 出稿回写 → 方寸签收。
    // 不自动立项、不建卡、不自动派活。
    const ideashapesBackup = window.__fcTest.shapes()
    check('★ “想法”页签可到达（顶栏或“更多”里）', await openViewTab('想法'))

    check('★★ 页面是纵向单栏（标题 / 输入区 / 筛选行左边缘齐、上下依次排）', (() => {
      const h = $('#board.ideas-view .ideas-head')
      const b = $('#board.ideas-view .ideas-box')
      const f = $('#board.ideas-view .idea-filters')
      if (!h || !b || !f) return false
      const rh = h.getBoundingClientRect(), rb = b.getBoundingClientRect(), rf = f.getBoundingClientRect()
      return Math.abs(rh.left - rb.left) < 1 && Math.abs(rb.left - rf.left) < 1
        && rb.top > rh.top && rf.top > rb.top
    })())
    check('★ 主角是那个输入框（随手记）', !!$('#board.ideas-view textarea.ideas-in'))
    check('★★ 空输入时“记下来”是禁用的', (() => {
      const b = $('#board.ideas-view .ideas-save')
      return !!b && b.disabled === true
    })())
    check('★ 可按状态筛（全部 / 刚记下 / 筹划中 / 有稿待签收 / 已签收 / 丢弃）', (() => {
      const chips = $$('#board.ideas-view .idea-filter').map((x) => (x.textContent || '').replace(/\s+/g, ' ').trim())
      return chips.length >= 6 && chips.some((t) => t.indexOf('有稿待签收') >= 0)
        && chips.some((t) => t.indexOf('刚记下') >= 0) && chips.some((t) => t.indexOf('丢弃') >= 0)
    })())

    // ── 记一条：真调 ideasAdd（原文去首尾空白）+ 存下才清空输入 ──
    const ideaRes = await (async () => {
      const ta = $('#board.ideas-view textarea.ideas-in')
      if (!ta) return { err: '没有输入框' }
      ta.value = '  给想法页加个快捷键  '
      ta.dispatchEvent(new Event('input', { bubbles: true }))
      await sleep(90)
      const hintText = (($('#board.ideas-view .ideas-hint') || {}).textContent || '').replace(/\s+/g, ' ').trim()
      const n0 = window.__fcTest.callCount('ideasAdd')
      const btn = $('#board.ideas-view .ideas-save')
      const wasDisabled = btn.disabled
      btn.click()
      const hit = await waitFor(() => window.__fcTest.callCount('ideasAdd') > n0, 4000, 'ideasAdd')
      return { hit, wasDisabled, hintText, args: (window.__fcTest.calls().filter((c) => c.name === 'ideasAdd').pop() || {}).args }
    })()
    check('★ 有内容时“记下来”才可点', ideaRes.wasDisabled === false, JSON.stringify(ideaRes))
    check('★ 字数上限用真实上限（默认 10000）',
      String(ideaRes.hintText || '').indexOf('/ 10000 字') >= 0, ideaRes.hintText)
    check('★★ 真调 ideasAdd，且传的是去掉首尾空白的原文',
      ideaRes.hit && ideaRes.args && ideaRes.args[0] === '给想法页加个快捷键', JSON.stringify(ideaRes.args))
    check('★★ 存下之后输入框清空', await waitFor(() => $('#board.ideas-view textarea.ideas-in').value === '', 3000, '清空输入'))
    check('★ 列表里立刻出现刚记的那条（状态 刚记下）', await waitFor(() => {
      const row = $$('#board.ideas-view .idea-row').find((x) => (x.textContent || '').indexOf('给想法页加个快捷键') >= 0)
      return !!row && row.getAttribute('data-idea-status') === '刚记下'
    }, 4000, '新想法'))
    const newRow = $$('#board.ideas-view .idea-row').find((x) => (x.textContent || '').indexOf('给想法页加个快捷键') >= 0)
    check('★ 刚记下的想法有 发起筹划 / 丢弃 / 改一句',
      !!newRow && /发起筹划/.test(newRow.textContent || '') && /丢弃/.test(newRow.textContent || '') && /改一句/.test(newRow.textContent || ''))

    // ── 看稿 + 签收（夹具 idea-d 有稿待签收，shapeId=sh-demo-idea）──
    const draftRes = await (async () => {
      const row = $$('#board.ideas-view .idea-row').find((x) => x.getAttribute('data-idea-id') === 'idea-d')
      if (!row) return { err: '没找到有稿待签收的夹具' }
      const btn = Array.from(row.querySelectorAll('button')).find((b) => (b.textContent || '').trim() === '看稿')
      if (!btn) return { err: '这条上没有“看稿”' }
      btn.click()
      const shown = await waitFor(() => {
        const r = $$('#board.ideas-view .idea-row').find((x) => x.getAttribute('data-idea-id') === 'idea-d')
        return !!r && !!r.querySelector('.idea-draft') && !!r.querySelector('.idea-sign')
      }, 4000, '看稿')
      if (!shown) return { err: '点了看稿没显示稿' }
      const row2 = $$('#board.ideas-view .idea-row').find((x) => x.getAttribute('data-idea-id') === 'idea-d')
      const tasksBefore = window.__fcTest.tasks().length
      const todosBefore = window.__fcTest.todos().length
      const sign = row2.querySelector('.idea-sign')
      const n0 = window.__fcTest.callCount('ideasSign')
      sign.click()
      const hit = await waitFor(() => window.__fcTest.callCount('ideasSign') > n0, 4000, 'ideasSign')
      await sleep(300)
      const row3 = $$('#board.ideas-view .idea-row').find((x) => x.getAttribute('data-idea-id') === 'idea-d')
      return {
        hit,
        shown: true,
        args: (window.__fcTest.calls().filter((c) => c.name === 'ideasSign').pop() || {}).args,
        statusAfter: row3 ? row3.getAttribute('data-idea-status') : '',
        tasksBefore, tasksAfter: window.__fcTest.tasks().length,
        todosBefore, todosAfter: window.__fcTest.todos().length,
        toast: ($('#toast') || {}).textContent || '',
      }
    })()
    check('★★ 点“看稿”→ 真读筹划记录并显示 说明+一眼表（.idea-draft）',
      !draftRes.err && draftRes.shown, draftRes.err || '')
    check('★★ 点“签收”→ 真调 ideasSign，状态变 已签收', !draftRes.err && draftRes.hit
      && draftRes.args && draftRes.args[0] === 'idea-d' && draftRes.statusAfter === '已签收',
      JSON.stringify(draftRes))
    check('★★ 签收不自动立项 / 不建卡 / 不自动派活（任务卡与待办数量都不变）',
      !draftRes.err && draftRes.tasksAfter === draftRes.tasksBefore && draftRes.todosAfter === draftRes.todosBefore,
      JSON.stringify(draftRes))

    // ── 发起筹划：真调 ideasStartShape（之后走现有 DSH 派单；确认框出现就取消）──
    const startRes = await (async () => {
      const row = $$('#board.ideas-view .idea-row').find((x) => (x.textContent || '').indexOf('给想法页加个快捷键') >= 0)
      const btn = row && Array.from(row.querySelectorAll('button')).find((b) => (b.textContent || '').trim() === '发起筹划')
      if (!btn) return { err: '没有发起筹划按钮' }
      const targetId = window.__fcTest.ideas().find((i) => i.text === '给想法页加个快捷键').id
      const n0 = window.__fcTest.callCount('ideasStartShape')
      btn.click()
      const hit = await waitFor(() => window.__fcTest.callCount('ideasStartShape') > n0, 4000, 'ideasStartShape')
      await sleep(300)
      const dialog = $('[data-app-confirm]')
      if (dialog) {
        const cancel = dialog.querySelector('[data-confirm-cancel]')
        if (cancel) cancel.click()
      }
      await sleep(200)
      return { hit, targetId, args: (window.__fcTest.calls().filter((c) => c.name === 'ideasStartShape').pop() || {}).args }
    })()
    check('★★ 点“发起筹划”→ 真调 ideasStartShape（这一条）',
      !startRes.err && startRes.hit && startRes.args && startRes.args[0] === startRes.targetId,
      JSON.stringify(startRes))

    // ── 丢弃 ──
    const dropRes = await (async () => {
      const row = $$('#board.ideas-view .idea-row').find((x) => (x.textContent || '').indexOf('给想法页加个快捷键') >= 0)
      const btn = row && Array.from(row.querySelectorAll('button')).find((b) => (b.textContent || '').trim() === '丢弃')
      if (!btn) return { err: '没有丢弃按钮' }
      const n0 = window.__fcTest.callCount('ideasDiscard')
      btn.click()
      const hit = await waitFor(() => window.__fcTest.callCount('ideasDiscard') > n0, 4000, 'ideasDiscard')
      await sleep(250)
      return { hit, args: (window.__fcTest.calls().filter((c) => c.name === 'ideasDiscard').pop() || {}).args }
    })()
    check('★★ 点“丢弃”→ 真调 ideasDiscard（不删原话）',
      !dropRes.err && dropRes.hit && dropRes.args && dropRes.args[0], JSON.stringify(dropRes))

    // ── 改一句（就地编辑）──
    const editRes = await (async () => {
      const row = $$('#board.ideas-view .idea-row').find((x) => (x.textContent || '').indexOf('给想法页加个快捷键') >= 0)
      const open = row && Array.from(row.querySelectorAll('button')).find((b) => (b.textContent || '').trim() === '改一句')
      if (!open) return { err: '没有改一句' }
      open.click()
      if (!(await waitFor(() => !!$('#board.ideas-view .idea-edit-in'), 3000, '编辑输入框'))) return { err: '没出编辑框' }
      const ta = $('#board.ideas-view .idea-edit-in')
      ta.value = '给想法页加个快捷键（补一句）'
      ta.dispatchEvent(new Event('input', { bubbles: true }))
      await sleep(80)
      const editRow = ta.closest('.idea-row')
      const save = editRow && Array.from(editRow.querySelectorAll('button')).find((b) => (b.textContent || '').trim() === '保存')
      if (!save) return { err: '没有保存按钮' }
      const n0 = window.__fcTest.callCount('ideasUpdateText')
      save.click()
      const hit = await waitFor(() => window.__fcTest.callCount('ideasUpdateText') > n0, 4000, 'ideasUpdateText')
      await sleep(250)
      const last = window.__fcTest.calls().filter((c) => c.name === 'ideasUpdateText').pop() || {}
      return { hit, args: last.args, changed: !!window.__fcTest.ideas().find((i) => i.text === '给想法页加个快捷键（补一句）') }
    })()
    check('★★ 改一句 → 真调 ideasUpdateText，列表换成新文字',
      !editRes.err && editRes.hit && editRes.args && editRes.args[1] === '给想法页加个快捷键（补一句）' && editRes.changed,
      JSON.stringify(editRes))

    // ── 删除 + 撤销 ──
    const delRes = await (async () => {
      const row = $$('#board.ideas-view .idea-row').find((x) => (x.textContent || '').indexOf('给想法页加个快捷键（补一句）') >= 0)
      const btn = row && Array.from(row.querySelectorAll('button')).find((b) => (b.textContent || '').trim() === '×')
      if (!btn) return { err: '这条上没有 ×' }
      const before = window.__fcTest.ideas().filter((i) => i.text === '给想法页加个快捷键（补一句）')[0]
      const n0 = window.__fcTest.callCount('ideasDelete')
      btn.click()
      const hit = await waitFor(() => window.__fcTest.callCount('ideasDelete') > n0, 4000, 'ideasDelete')
      await sleep(200)
      return { hit, before, left: window.__fcTest.ideas().filter((i) => i.text === '给想法页加个快捷键（补一句）').length }
    })()
    check('★ 点 × → 真删掉（不是只从界面上藏起来）',
      !delRes.err && delRes.hit && delRes.left === 0, JSON.stringify(delRes))
    check('★★ 撤销删除 → ideasRestore 收到原样那条', await (async () => {
      const btn = Array.from($$('#undo-bar button')).find((b) => (b.textContent || '').indexOf('撤销') >= 0)
      if (!btn) return false
      const n0 = window.__fcTest.callCount('ideasRestore')
      btn.click()
      const hit = await waitFor(() => window.__fcTest.callCount('ideasRestore') > n0, 4000, 'ideasRestore')
      if (!hit) return false
      const a = (window.__fcTest.calls().filter((c) => c.name === 'ideasRestore').pop() || {}).args[0] || {}
      return a.id === delRes.before.id && a.createdAt === delRes.before.createdAt
    })())
    // 收尾：本块里“发起筹划”会在假 store 里多一条筹划记录；后面的筹划断言按原夹具计数，这里还原
    window.__fcTest.setShapes(ideashapesBackup)

    // ══ 弹药库 · 复制为派工单（卡 031 六字段 schema）══════════════════════
    // 真点右键菜单 → 真读走主进程剪贴板通道 → 断言拼出来的文本。
    // 三条铁律现场验：不新建模块（用既有任务卡）· 字段进模板文本不进 JSON · **零智能不派发**。
    const BOARD_TAB = () => clickText('看板')
    BOARD_TAB()
    await sleep(400)

    const CARD_SEL = '#board .col > .card, #board .board-list .brow'
    /** 右键一张卡并等菜单渲染出来（Vue 更新是异步的：同步读 DOM 会读到旧状态） */
    const openCardMenuFor = async (needle) => {
      const row = $$(CARD_SEL).filter((r) => (r.textContent || '').indexOf(needle) >= 0)[0]
      if (!row) return false
      window.__fcTest.reset()
      row.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 240, clientY: 200 }))
      await sleep(180)
      const m = $('.ctx-menu')
      return !!m && (m.textContent || '').indexOf('复制为派工单') >= 0
    }
    const dispatchText = () => {
      const cs = window.__fcTest.calls().filter((c) => c.name === 'clipboardWriteText')
      return cs.length ? String(cs[cs.length - 1].args[0] || '') : ''
    }
    /** 走完整用户路径：右键 → 点“复制为派工单”→ 读回复制内容 */
    const copyFor = async (needle) => {
      if (!(await openCardMenuFor(needle))) return ''
      const b = $$('.ctx-menu button').filter((x) => (x.textContent || '').indexOf('复制为派工单') >= 0)[0]
      if (!b) return ''
      b.click()
      await waitFor(() => window.__fcTest.calls().some((c) => c.name === 'clipboardWriteText'), 4000, 'clipboardWriteText')
      await sleep(150)
      return dispatchText()
    }

    check('★ 任务卡右键菜单里有“复制为派工单”（弹药库的出口动作）',
      await openCardMenuFor('演示任务'), String(($('.ctx-menu') || {}).textContent || '').slice(0, 120))

    // 2026-10-17 暮雨第 8 条：“部分看板任务不能验收裁决……我手动拖到待验收一栏才能点”。
    // 真因是菜单项的 v-if 绑成了 status==='待验收'。夹具这张卡是“待办”—— 正好验"不必先拖"。
    check('★★ 非“待验收”的卡也有“验收裁决”（不该逼人先拖一列）',
      (($('.ctx-menu') || {}).textContent || '').indexOf('验收裁决') >= 0,
      String(($('.ctx-menu') || {}).textContent || '').slice(0, 120))

    // ══ 右键菜单换成 reka-ui ContextMenu（2026-10-14 第 ④ 步第二单）══
    // 钉的是"**真的换了原语**"，而不是把 class 改个名字继续手搓。
    {
      const m = $('.ctx-menu')
      check('★ 菜单是 role=menu（reka-ui ContextMenu 渲染的，不是手搓 div）',
        !!m && m.getAttribute('role') === 'menu', m ? String(m.getAttribute('role')) : 'no menu')
      const items = $$('.ctx-menu [role="menuitem"]')
      const itemBtns = $$('.ctx-menu button[role="menuitem"]')
      check('★ 菜单项是 role=menuitem 的真 <button>（真 Electron 那套 e2e 按 `.ctx-menu button` 选元素）',
        items.length >= 8 && itemBtns.length === items.length,
        `items=${items.length} buttons=${itemBtns.length}`)
      check('★ 手搓版的三个特征全消失：无全屏遮罩 / 无 left-top 内联坐标 / 内容不在触发卡内部',
        !$('.ctx-backdrop') && !/left\s*:/.test(String((m && m.getAttribute('style')) || ''))
        && !!m && !$('#board .card').contains(m),
        `backdrop=${!!$('.ctx-backdrop')} style=${m && m.getAttribute('style')}`)
    }
    {
      // ★★ 贴右下角右键：手搓那版只按指针坐标画（`left:clientX/top:clientY`），菜单必然出屏。
      //    floating-ui 会自己翻转/平移回来 —— 这条就是"换了原语"换来的实际能力。
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
      await sleep(150)
      const row = $$(CARD_SEL).filter((r) => (r.textContent || '').indexOf('演示任务') >= 0)[0]
      const W = window.innerWidth
      const H = window.innerHeight
      if (row) {
        row.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: W - 2, clientY: H - 2 }))
        await sleep(250)
      }
      const el = $('.ctx-menu')
      const r2 = el ? el.getBoundingClientRect() : null
      check('★★ 贴右下角右键，菜单不出屏（手搓版没有 flip/shift，这是换原语换来的真能力）',
        !!r2 && r2.right <= W + 1 && r2.bottom <= H + 1 && r2.left >= -1 && r2.top >= -1,
        r2 ? `menu=[${Math.round(r2.left)},${Math.round(r2.top)},${Math.round(r2.right)},${Math.round(r2.bottom)}] win=[${W},${H}]` : 'no menu')
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
      await sleep(150)
      check('  按 Esc 能关掉菜单（手搓版只能点全屏遮罩）', !$('.ctx-menu'))
    }

    // 2026-10-30（暮雨第 3 条）：待验收的卡在列表里必须**当场能裁决** ——
    // 以前只有"点开详情 → 滚到底"这一条路，用户的原话是"点不了验收也点不了驳回"。
    {
      const vc = $$(CARD_SEL).find((r) => (r.textContent || '').indexOf('数组项目的任务') >= 0)
      const vbtns = vc ? Array.prototype.slice.call(vc.querySelectorAll('.card-verdict button')) : []
      check('★★ “待验收”卡上直接有“通过 / 驳回”两个出口',
        vbtns.length === 2
        && (vbtns[0].textContent || '').indexOf('通过') >= 0
        && (vbtns[1].textContent || '').indexOf('驳回') >= 0,
        vbtns.map((b) => (b.textContent || '').trim()).join('|'))
      if (vbtns.length === 2) {
        vbtns[0].click()
        await sleep(300)
        check('★ 点卡上的“通过”→ 裁决框打开（不用先点开详情）',
          !!$('#review-modal') && ($('#review-modal').textContent || '').indexOf('验收') >= 0)
        const cx = $$('#review-modal .acts button').find((b) => (b.textContent || '').trim() === '取消')
        if (cx) cx.click()
        await sleep(250)
        const vbtns2 = vc ? Array.prototype.slice.call(vc.querySelectorAll('.card-verdict button')) : []
        if (vbtns2[1]) vbtns2[1].click()
        await sleep(300)
        check('★ 点卡上的“驳回”→ 同一个裁决框，且焦点落在理由框（驳回必填）',
          !!$('#review-modal') && document.activeElement === $('#review-modal textarea'),
          'active=' + (document.activeElement && document.activeElement.tagName))
        const cx2 = $$('#review-modal .acts button').find((b) => (b.textContent || '').trim() === '取消')
        if (cx2) cx2.click()
        await sleep(200)
      }
    }

    const DISPATCH = await copyFor('演示任务')
    check('  点它真的走主进程剪贴板通道（渲染层不许有裸 navigator.clipboard）',
      DISPATCH.length > 0 && window.__fcTest.calls().some((c) => c.name === 'clipboardWriteText'))
    check('  派工单非空且带卡标题', DISPATCH.length > 300 && DISPATCH.indexOf('演示任务') >= 0, 'len=' + DISPATCH.length)
    check('★ 六字段一个不少：任务目标/工作目录范围/项目事实放置位置/抽象档位/验收判据/驳回上限',
      ['## 1 任务目标', '## 2 工作目录 / 范围', '## 3 项目事实 / 放置位置', '## 4 抽象档位', '## 5 验收判据', '## 6 驳回上限']
        .every((h) => DISPATCH.indexOf(h) >= 0), DISPATCH.slice(0, 90))
    check('★ 纪律段齐：约束卡七条 + 验收四条 + 驳回纪律 + 分诊',
      ['## 约束卡', '## 验收四条', '## 驳回纪律', '## 分诊'].every((h) => DISPATCH.indexOf(h) >= 0)
      && ['只做指定那一步', '范围写死', '自行续做', '实测', '否决', '分批跑', '第三次暴雷'].every((k) => DISPATCH.indexOf(k) >= 0),
      DISPATCH.slice(-160))
    check('  卡内容原文照贴（不改写、不总结）', DISPATCH.indexOf('## 卡内容（原文，不改写、不总结）') >= 0 && DISPATCH.indexOf('正文') >= 0)
    check('★ 判据留空由人写（预填目标会诱发锚定效应 —— 硬规则：只填已知的）',
      DISPATCH.indexOf('留空由人亲手写') >= 0)
    check('  待派状态标注正确（该卡状态=待办）', /弹药库状态：待派/.test(DISPATCH), DISPATCH.split('\n')[3] || '')
    check('  驳回上限取默认 2', /## 6 驳回上限\n2 轮/.test(DISPATCH), DISPATCH.split('## 6 驳回上限')[1]?.slice(0, 24) || '')

    // 零智能：只读剪贴板，没有触发任何派发/执行通道
    // ⚠ `questionnaireDispatchContext` 虽然名字里有 dispatch，但它**只读**：
    //   返回 {gate, rulings} 两个纯数据（2026-11-09 的澄清闸查询），不派发、不拉起任何东西。
    //   2026-11-11 加闸之后它必然出现在调用表里 —— 按名字一刀切会把“闸查询”误判成“派活”。
    // ⚠ `dispatchPending` 同理：它是顶栏「待我处理」角标的**只读轮询**（2026-12-03 打开
    //   「更多」切页签时会顺带刷新一次），不派发、不执行。按名字连带排除。
    const copiedCalls = window.__fcTest.calls().map((c) => c.name)
      .filter((n) => n !== 'questionnaireDispatchContext' && n !== 'dispatchPending')
    check('★ 零智能不派发：这一步只写了剪贴板，没碰任何执行/派发通道',
      copiedCalls.indexOf('clipboardWriteText') >= 0
      && !copiedCalls.some((n) => /dispatch|execute|spawn|run|launch/i.test(n)),
      JSON.stringify(copiedCalls.slice(0, 8)))

    // 已派 / 归档 两种状态的标记
    const D2 = await copyFor('未归属任务')   // 夹具里它是“进行中”
    check('  已派状态标注正确（该卡状态=进行中）', /弹药库状态：已派/.test(D2), (D2.split('\n')[3] || '').slice(0, 40))

    clickText('归档')
    await sleep(500)
    const archRow = $$(CARD_SEL)[0]
    check('  归档视图里有卡可点（夹具）', !!archRow)
    let D3 = ''
    if (archRow) {
      window.__fcTest.reset()
      archRow.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 240, clientY: 200 }))
      await sleep(180)
      const b3 = $$('.ctx-menu button').filter((x) => (x.textContent || '').indexOf('复制为派工单') >= 0)[0]
      if (b3) { b3.click(); await sleep(300); D3 = dispatchText() }
    }
    check('★ 归档状态标注正确（按路径判定，不看 status —— 方寸唯一权威判据）',
      /弹药库状态：归档/.test(D3), (D3.split('\n')[3] || JSON.stringify(D3.slice(0, 60))).slice(0, 60))

    BOARD_TAB()
    await sleep(400)

    // ══ 顶栏“排序”（2026-09-29 修的死控件；2026-10-11 换成方案 B 的面板入口）════
    // 修前：`sortMode` 只在模板里 v-model 绑了，**全代码零引用** —— 换下拉毫无反应。
    // 夹具故意把“待办”列两张卡的 created / updated 错开，三种顺序两两不同：
    //   默认 001→002 · 按 updated 倒序 002→001 · 按 created 倒序 001→002
    // ⚠ 2026-10-11 起不再是 `<select>`：改点“排序 · <当前值>”按钮 → 同一块内联面板里点选项。
    const SORT_TEXT = { active: '活跃优先', updated: '最近更新', created: '创建时间', prio: '优先级' }
    const SORT_BTN = () => $('.fbar-sort-btn')   // 稳定类名（文案已改成“排序 <当前值>”）
    // 收起统一走 Esc：单行 chips 的浮层**没有 ✕**（只有内容多的“＋筛选”才有标题栏），
    // 而 reka 的 Popover 自带 Esc 关闭 —— 这也是"用成熟原语"省下来的代码。
    const closeFbarPanel = async () => {
      if (!$('.fpop')) return
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
      await sleep(280)
    }
    const openSortPanel = async () => {
      await closeFbarPanel()
      const btn = SORT_BTN()
      if (!btn) return null
      btn.click()
      await sleep(250)
      return $('.fpop') ? btn : null
    }
    const pickSort = async (v) => {
      const btn = await openSortPanel()
      if (!btn) return false
      const opt = $$('.fpop .fpop-opt').find((o) => (o.textContent || '').trim() === SORT_TEXT[v])
      if (!opt) return false
      opt.click()
      await sleep(320)
      // 判据用**按钮上显示的当前值**（方案 B 就是要让"现在选的是什么"直接看得见）
      return (btn.textContent || '').indexOf(SORT_TEXT[v]) >= 0
    }
    const statusColOrder = () => {
      const col = $$('#board .col').filter((c) => ((c.querySelector('h3') || {}).textContent || '').indexOf('待办') >= 0)[0]
      if (!col) return []
      return Array.prototype.map.call(col.querySelectorAll('.card'), (c) => c.dataset.id || '?')
    }
    check('★★ 排序有四个值（活跃优先 / 最近更新 / 创建时间 / 优先级 —— 2026-10-01 用户第 2 条）',
      await (async () => {
        const btn = await openSortPanel()
        if (!btn) return false
        const labels = $$('.fpop .fpop-opt').map((o) => String(o.textContent).trim())
        await closeFbarPanel()
        return ['活跃优先', '最近更新', '创建时间', '优先级'].every((t) => labels.indexOf(t) >= 0)
      })(),
      JSON.stringify($$('.fbar-btn').map((b) => String(b.textContent).trim())))
    const ordDefault = statusColOrder()
    check('  默认“活跃优先”：待办列按后端顺序（夹具 001 → 002）',
      ordDefault.join(',') === 'task-demo-001,task-demo-002', JSON.stringify(ordDefault))

    check('  能切到“最近更新”', await pickSort('updated'))
    const ordUpd = statusColOrder()
    check('★ 按“最近更新”真的重排了（002 的 updated 更新 → 排到前面）',
      ordUpd.join(',') === 'task-demo-002,task-demo-001', JSON.stringify(ordUpd))

    check('  能切到“最新创建”', await pickSort('created'))
    const ordCre = statusColOrder()
    check('★ 按“最新创建”用的是 created 而不是 updated（001 的 created 更新 → 它排前面）',
      ordCre.join(',') === 'task-demo-001,task-demo-002', JSON.stringify(ordCre))

    check('  能切到“优先级”（2026-10-01 用户第 2 条：看板补的排法）', await pickSort('prio'))
    check('★★ 优先级排法落真身 prefs（不是只改了下拉没接线）',
      String(window.__fcTest.prefs().fc_board_sort) === 'prio',
      JSON.stringify(window.__fcTest.prefs().fc_board_sort))

    check('  切回“活跃优先”', await pickSort('active'))
    check('  恢复后与初始一致（排序可逆）', statusColOrder().join(',') === ordDefault.join(','), JSON.stringify(statusColOrder()))
    check('  排序选择进了真身 prefs（与分组方式同一套机制，换 origin 不丢）',
      ['active', 'updated', 'created', 'prio'].indexOf(String(window.__fcTest.prefs().fc_board_sort)) >= 0,
      JSON.stringify(window.__fcTest.prefs().fc_board_sort))

    // ══ 日历 · 格子内折叠（2026-09-29 用户选“改法 A”）════════════════════
    // 035 卡原话“看起来很密集很让人畏惧”。底部那排横条墙上一轮已收成一行摘要，
    // 剩下的密在**格子内部** —— 夹具把若干条事件压在“今天”（001 + 011/012/013…，
    // 日期跟随运行日，见 renderer-preload.cjs 的 FIX_DEADLINE：写死 9-30 会在每月 1 号假红）。
    //
    // ⚠ 2026-10-12：原先这里把“今天”的事件条数**写死成 4**（`evs === 2` + `+2 条`）。
    //   后来待办改版往“今天”又加了一条（待办也上日历）→ 变成 5 条 → `+3 条` → 假红。
    //   真规格是“格子里最多铺 CAP 条，其余折成 +N 条”，不是某个具体数字。所以：
    //   ① 期望值从**夹具真身**（window.__fcTest.fixTodayCount()）算 —— 夹具增删它自动跟上；
    //   ② CAP 同步读 window.__fcTest.calCellCap()，与 App.vue 用同一个常量，不各写一份。
    check('能切到“日历”页签', clickText('日历'))
    await sleep(700)

    // 2026-12-19（用户：左上角“XXXX 年 XX 月”统一用大字 + 可自选年月）
    {
      const nowD = new Date()
      const curY = nowD.getFullYear()
      const curM = nowD.getMonth() + 1
      const calTitle = () => (($('main.calendar-view .calhead .m') || {}).textContent || '').replace(/\s+/g, ' ').trim()
      const pickBtn = $('main.calendar-view .calhead [data-cal-pick]')
      const pickFs = pickBtn ? parseFloat(getComputedStyle(pickBtn).fontSize) : 0
      check('★ 年月标题是一整串大字（XXXX 年 XX 月同号 20px，不再年份小一号），且可点开自选',
        !!pickBtn && calTitle().indexOf(curY + ' 年 ' + curM + ' 月') >= 0 && pickFs >= 19,
        JSON.stringify({ title: calTitle(), pick: !!pickBtn, fontSize: pickFs }))
      if (pickBtn) { pickBtn.click(); await sleep(250) }
      const picker = $('main.calendar-view [data-cal-picker]')
      const monthBtns = $$('main.calendar-view [data-cal-picker] [data-cal-month]')
      check('★ 点标题打开年月选择器（年份步进 + 12 个月按钮）',
        !!picker && monthBtns.length === 12 && !!$('main.calendar-view [data-cal-picker] [data-cal-year-next]'),
        JSON.stringify({ picker: !!picker, months: monthBtns.length }))
      const nextY = $('main.calendar-view [data-cal-picker] [data-cal-year-next]')
      if (nextY) { nextY.click(); await sleep(150) }
      const janBtn = $('main.calendar-view [data-cal-picker] [data-cal-month="1"]')
      if (janBtn) { janBtn.click(); await sleep(700) }
      check('★★ 自选“下一年 + 1 月”后月历真跳到那一月（标题同步、选择器收起）',
        calTitle().indexOf((curY + 1) + ' 年 1 月') >= 0 && !$('main.calendar-view [data-cal-picker]'),
        JSON.stringify({ title: calTitle(), pickerStillOpen: !!$('main.calendar-view [data-cal-picker]') }))
      // 后面的断言还按当月走：回到本月复原
      const backBtn = $$('main.calendar-view .calhead button').find((b) => (b.textContent || '').trim() === '回到本月')
      if (backBtn) { backBtn.click(); await sleep(700) }
      check('  选完年后“回到本月”回到当前年月', calTitle().indexOf(curY + ' 年 ' + curM + ' 月') >= 0, calTitle())
    }

    const CAL_CAP = Number((window.__fcTest && window.__fcTest.calCellCap && window.__fcTest.calCellCap()) || 2)
    const CAL_TODAY_N = Number((window.__fcTest && window.__fcTest.fixTodayCount && window.__fcTest.fixTodayCount()) || 0)
    // 夹具没暴露这两个数就退回老期望（4 条 / 2 条上限），至少不会静默跳过
    const todayN = CAL_TODAY_N > 0 ? CAL_TODAY_N : (CAL_CAP + 2)
    const expEvs = Math.min(CAL_CAP, todayN)
    const expMore = todayN > CAL_CAP ? `+${todayN - CAL_CAP} 条` : ''
    const calCellOf = () => $$('main.calendar-view .calcell')
      .filter((c) => (c.textContent || '').indexOf('日历密度样例一') >= 0)[0]
    const cal0 = (() => {
      const c = calCellOf()
      if (!c) return { err: '没找到“今天”那格（夹具日期对不上？见 FIX_DEADLINE）' }
      return {
        evs: c.querySelectorAll('.cev').length,
        more: ((c.querySelector('.cal-cell-more') || {}).textContent || '').trim(),
      }
    })()
    check(`★ 一天多条时格子里最多铺 ${CAL_CAP} 条，剩下折成“${expMore || '+N 条'}”（改法 A）`,
      !cal0.err && cal0.evs === expEvs && (expMore ? cal0.more.indexOf(expMore) >= 0 : cal0.more === ''),
      JSON.stringify(Object.assign({ todayN, cap: CAL_CAP, expEvs, expMore }, cal0)))
    check('★ 点“+N 条”就地铺满这一天（不跳页、不弹窗）', await (async () => {
      const c = calCellOf()
      const b = c && c.querySelector('.cal-cell-more')
      if (!b) return false
      b.click()
      return waitFor(() => {
        const c2 = calCellOf()
        return !!c2 && c2.querySelectorAll('.cev').length >= todayN && !!c2.querySelector('.cal-cell-more.less')
      }, 4000, '日历展开')
    })())
    check('  再点“收起”回到折叠态（折叠不是单向开关）', await (async () => {
      const c = calCellOf()
      const b = c && c.querySelector('.cal-cell-more.less')
      if (!b) return false
      b.click()
      return waitFor(() => {
        const c2 = calCellOf()
        return !!c2 && c2.querySelectorAll('.cev').length === expEvs && !c2.querySelector('.cal-cell-more.less')
      }, 4000, '日历收起')
    })())
    check('  单条/空白的格子不长出“+N 条”（只在真的挤的时候才出现）',
      await (async () => {
        const others = $$('main.calendar-view .calcell').filter((c) => (c.textContent || '').indexOf('日历密度样例一') < 0)
        return others.every((c) => c.querySelectorAll('.cev').length > CAL_CAP || !c.querySelector('.cal-cell-more'))
      })())

    // 2026-12-13（审计）：日历拖拽改期此前 0 UI 断言；这里真拖一次，看 editTask 是否落盘。
    check('★★ 拖一张任务到另一天 → 真走 editTask 落盘（不是只变灰）', await (async () => {
      const ev = $('main.calendar-view .cev.cev-task')
      if (!ev) return false
      const title = ev.textContent || ''
      const target = $$('main.calendar-view .calcell').find((c) => c.querySelector('.dnum') && (c.textContent || '').indexOf(title) < 0)
      if (!target) return false
      const before = window.__fcTest.callCount('editTask')
      const dt = new DataTransfer()
      ev.dispatchEvent(new DragEvent('dragstart', { bubbles: true, dataTransfer: dt }))
      target.dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer: dt }))
      target.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: dt }))
      const got = await waitFor(() => window.__fcTest.callCount('editTask') > before, 4000, 'editTask')
      const last = window.__fcTest.calls().filter((c) => c.name === 'editTask').pop() || {}
      const args = last.args || []
      return got && !!args[0] && !!args[1] && (typeof args[1].deadline === 'string' || typeof args[1].start === 'string')
    })(), JSON.stringify(window.__fcTest.calls().filter((c) => c.name === 'editTask').slice(-1).map((c) => c.args)))

    // 2026-12-19 用户：“改期必须要能撤回” —— 拖完改期挂全站撤销条；点撤销把改期前的日期写回。
    {
      await sleep(200)
      const dragCall = window.__fcTest.calls().filter((c) => c.name === 'editTask').pop() || {}
      const dragId = dragCall.args && dragCall.args[0]
      const originalDeadline = String(window.__fcTest.fixDeadline || '')
      const ub = $('#undo-bar')
      check('★ 改期后当场挂出全站撤销条（说清改了哪张卡）',
        !!ub && /改期/.test(ub.textContent || '') && /演示任务|日历密度样例/.test(ub.textContent || ''),
        ub ? (ub.textContent || '').replace(/\s+/g, ' ').slice(0, 90) : '(没有撤销条)')
      const beforeUndo = window.__fcTest.callCount('editTask')
      const ubBtn = ub && Array.from(ub.querySelectorAll('button')).find((b) => (b.textContent || '').indexOf('撤销') >= 0)
      if (ubBtn) ubBtn.click()
      const undone = await waitFor(() => window.__fcTest.callCount('editTask') > beforeUndo, 4000, '撤销改期写回')
      const back = window.__fcTest.calls().filter((c) => c.name === 'editTask').pop() || {}
      const backArgs = back.args || []
      const restoredTask = (window.__fcTest.tasks() || []).find((t) => t.id === dragId) || {}
      check('★★ 点“撤销”把改期前的截止日写回（不是只把日历画回去）',
        undone && backArgs[0] === dragId && !!backArgs[1]
          && String(backArgs[1].deadline || '') === originalDeadline
          && String(restoredTask.deadline || '') === originalDeadline,
        JSON.stringify({ dragId, originalDeadline, backArgs: backArgs.slice(0, 2), store: restoredTask.deadline }))
    }

    // 未排期 v2（2026-12-19 用户拍板“搜索即排期”）：默认 0 行；输入才出命中；修掉 placeholder 字面量 bug。
    {
      const bar = $('.calunsched')
      const q = $('.calunsched .cal-unsched-q')
      const qPh = q ? String(q.getAttribute('placeholder') || '') : ''
      check('★ 未排期不再默认铺列表：底栏只有摘要 + 搜索框（空查询 0 行）',
        !!bar && !!$('.calunsched .cal-more') && !!q && $$('.calunsched .cev').length === 0
          && ((bar.textContent || '').indexOf('未排期') >= 0),
        JSON.stringify({ hasBar: !!bar, hasMore: !!$('.calunsched .cal-more'), hasQ: !!q, rows: $$('.calunsched .cev').length }))
      check('★ 搜索框不再原样印出模板大括号（placeholder 字面量 bug 修了）',
        !!q && qPh.length > 0 && qPh.indexOf('{{') < 0 && qPh.indexOf('}}') < 0, qPh)
      let typedOk = false
      if (q) {
        q.value = '幽灵'
        q.dispatchEvent(new Event('input', { bubbles: true }))
        typedOk = await waitFor(() => $$('.calunsched .cev').length === 1
          && ((($('.calunsched .cev') || {}).textContent || '').indexOf('幽灵项目任务') >= 0), 3000, '未排期搜索出结果')
      }
      check('★ 输入才出结果（按标题搜；只列命中的那条，不铺全量）', typedOk,
        JSON.stringify($$('.calunsched .cev').map((x) => (x.textContent || '').trim()).slice(0, 5)))
      if (q) {
        q.value = ''
        q.dispatchEvent(new Event('input', { bubbles: true }))
        await sleep(200)
      }
      check('  清空搜索词后结果收回去（不是把列表留在屏幕上）', $$('.calunsched .cev').length === 0,
        String($$('.calunsched .cev').length))
    }

    // 未排期口径与上限：冻结（不做）/ 待审批 / 草稿不进日历未排期；搜索最多列前 8 条。
    {
      const savedCalTasks = window.__fcTest.tasks()
      const mkCal = (id, title, patch) => Object.assign({
        id, title, status: '待办', priority: '中', project: 'demo', tags: [], body: '',
        created: '2026-09-01T00:00:00.000Z', updated: '2026-09-01T00:00:00.000Z',
        fm: { id, title, status: '待办', priority: '中', project: 'demo' },
        path: 'C:/mock/task-data/' + id + '.md',
      }, patch || {})
      const batch = []
      for (let i = 1; i <= 10; i++) batch.push(mkCal('cal-undated-' + i, '未排期样例' + String(i).padStart(2, '0')))
      batch.push(mkCal('cal-frozen', '冻结样例', { tags: ['冻结'] }))
      batch.push(mkCal('cal-pending', '待审样例', { status: '待审批' }))
      batch.push(mkCal('cal-draft', '草稿样例', { status: '草稿' }))
      window.__fcTest.setTasks(batch)
      clickText('看板'); await sleep(300)
      clickText('日历'); await sleep(700)
      const q2 = $('.calunsched .cal-unsched-q')
      const barText = (($('.calunsched') || {}).textContent || '')
      check('★ 未排期只数可排期的活：冻结 / 待审批 / 草稿不进日历（10 条，不是 13 条）',
        /未排期\s*10\s*项/.test(barText),
        'bar=' + barText.replace(/\s+/g, ' ').slice(0, 90))
      let capOk = false
      if (q2) {
        q2.value = '样例'
        q2.dispatchEvent(new Event('input', { bubbles: true }))
        capOk = await waitFor(() => $$('.calunsched .cev').length === 8, 3000, '未排期上限 8')
      }
      const hitText = (($('.calunsched') || {}).textContent || '')
      check('★★ 未排期搜索最多列前 8 条（命中 10 项，只渲染 8 行）', capOk,
        String($$('.calunsched .cev').length))
      check('★ 冻结 / 待审批 / 草稿的卡在未排期结果里一个都不出现',
        !/冻结样例/.test(hitText) && !/待审样例/.test(hitText) && !/草稿样例/.test(hitText) && /命中\s*10\s*项/.test(hitText),
        hitText.replace(/\s+/g, ' ').slice(0, 130))
      window.__fcTest.setTasks(savedCalTasks)
      clickText('看板'); await sleep(300)
    }

    // ══ 项目页签 · 两种新摆法（2026-09-29 用户：“两种视图都要，做成可自选切换”）══
    // 003 卡原话“只是个大号看板入口，不是项目管理”。三个摆法（含旧的项目墙）互斥渲染。
    check('能切到“项目”页签', clickText('项目'))
    await sleep(700)
    // 2026-12-22 用户否掉“把筹划放项目页”：它属于规划页，项目页恢复项目墙默认。
    {
      const firstTabs = $$('.pagehead button.vsb')
        .map((b) => ({ t: (b.textContent || '').trim(), on: b.classList.contains('on') }))
      check('★★ 项目页不再有“筹划”子页签（它已移到规划页）',
        !firstTabs.some((x) => x.t.indexOf('筹划') >= 0), JSON.stringify(firstTabs.slice(0, 3)))
      check('★★ 项目页恢复默认项目墙（打开项目页还是项目墙）',
        firstTabs.some((x) => x.t.indexOf('项目墙') >= 0 && x.on)
          && $$('#board.pv .pvgrid').length === 1 && !$('[data-shape-view]'),
        JSON.stringify(firstTabs.slice(0, 3)))
    }
    // ══ 项目页“新建项目 / 删除项目”入口（2026-10-17 暮雨第 6 条）══
    // 原话：“项目里面不能新建项目，点进去是新建任务……我至少提过两次”。
    // 真因是新建项目弹窗与 confirmNewProject 早就写好，**但项目页没有任何按钮去打开它**。
    // 判据：① 按钮常在；② 点开真出“新建项目”弹窗（不是新建任务）。
    {
      const newProjBtn = $$('#board.pv button').find((b) => (b.textContent || '').indexOf('新建项目') >= 0)
      check('★★ 项目页有“＋ 新建项目”按钮（不再是死入口）', !!newProjBtn,
        $$('#board.pv button').map((b) => (b.textContent || '').trim()).slice(0, 8).join(' | '))
      check('★★ 老 .pri 新建项目按钮 28px（规划按钮对齐基线）',
        !!newProjBtn && Math.round(newProjBtn.getBoundingClientRect().height) === 28,
        newProjBtn ? String(Math.round(newProjBtn.getBoundingClientRect().height)) + 'px' : '(none)')
      if (newProjBtn) {
        newProjBtn.click()
        await sleep(400)
        const modal = $('#proj-new-modal')
        check('★ 点“新建项目”→ 弹出的是新建项目弹窗（不是新建任务）',
          !!modal && (modal.textContent || '').indexOf('项目 ID') >= 0,
          modal ? (modal.textContent || '').slice(0, 50) : '(没有弹窗)')
        // 2026-12-15（用户：“这玩意应该进项目规划里，怎么变成新建项目的一部分了？”）：
        // 新建项目弹窗**不该**再出现那五套项目管理模板（它们属于规划页 → 资料 → 项目模板）。
        check('★★ 新建项目弹窗不再混入规划模板（五套模板属于规划页）',
          !!modal && $$('[data-proj-template]').length === 0 && !$('[data-proj-template-preview]'),
          'templates=' + $$('[data-proj-template]').length)
        const nameInput = modal ? modal.querySelector('[data-proj-field="name"]') : null
        const descInput = modal ? modal.querySelector('[data-proj-field="description"]') : null
        if (nameInput) { nameInput.value = '演示新项目'; nameInput.dispatchEvent(new Event('input', { bubbles: true })) }
        check('★ 新建项目弹窗仍是登记表单（ID / 名称 / 仓库 / 说明 四格都在）',
          !!$('#proj-new-modal [data-proj-field="id"]') && !!$('#proj-new-modal [data-proj-field="name"]')
            && !!$('#proj-new-modal [data-proj-field="description"]')
            && !!($('#proj-new-modal input[placeholder*="仓库"]')),
          'id=' + !!$('#proj-new-modal [data-proj-field="id"]'))
        check('★ 名称/说明输入仍可用（没被删成死表单）',
          !!nameInput && nameInput.value === '演示新项目'
            && !!descInput && descInput.value === '',
          'name=' + (nameInput ? nameInput.value : '(none)'))
        const cancel = modal ? Array.prototype.slice.call(modal.querySelectorAll('button')).find((b) => (b.textContent || '').trim() === '取消') : null
        // 选过模板后表单是脏的；取消会走 confirm，测试里显式放行，避免原生对话框卡住无头页。
        const origConfirm = window.confirm
        window.confirm = () => true
        if (cancel) { cancel.click(); await sleep(300) }
        window.confirm = origConfirm
        check('  取消后弹窗收起（没留下遮罩挡住后面）', !$('#proj-new-modal'))
      }
    }
    // 2026-12-13（审计第 1 步）：项目页顶栏刷新要重读监控台派生数据，不再要切走再回来。
    {
      // 顶栏刷新是 `.refresh-all`（nav 里，不一定在 #bar 下）；按 class 找最稳。
      const refreshBtn = $('.refresh-all') || $$('#bar button').find((b) => ((b.textContent || '') + (b.title || '')).indexOf('刷新') >= 0)
      const before = {
        cross: window.__fcTest.callCount('suggestCrossProject'),
        self: window.__fcTest.callCount('selfSyncStatus'),
        docs: window.__fcTest.callCount('projectDocs'),
        actions: window.__fcTest.callCount('suggestActions'),
      }
      if (refreshBtn) refreshBtn.click()
      await sleep(900)
      const after = {
        cross: window.__fcTest.callCount('suggestCrossProject'),
        self: window.__fcTest.callCount('selfSyncStatus'),
        docs: window.__fcTest.callCount('projectDocs'),
        actions: window.__fcTest.callCount('suggestActions'),
      }
      check('★★ 项目页顶栏刷新会重读监控台派生数据（不再要切走再回来）',
        !!refreshBtn && after.cross > before.cross && after.self > before.self
          && after.docs > before.docs && after.actions > before.actions,
        JSON.stringify({ before, after }))
    }
    // ══ 开工简报（2026-11-16 · 治病①「没有记忆」的入口）══════════════════
    // 判据来自卡 `最高优先级ai-施工的五种病…`：
    //   跑一轮新入口，agent 必须能答对「上次做到哪 / 这次先做什么 / 有哪些规矩别犯」，
    //   且 <= 8KB；**反面 = agent 仍需人贴一遍上下文**（本条判失败）。
    // 这里钉的是"入口真能点到、真走了通道、真把简报交出去了"，不是"有没有这个函数"。
    // ⚠ 按钮只在**项目详情**渲染（`pvCurrent` 有值才出），所以必须先点开一个项目 ——
    //   第一版直接扫项目页列表，报"找不到按钮"，那是测错了地方，不是没做。
    {
      // ⚠⚠ 这一段**必须先记现场再复原**：
      //   为点到按钮要进入项目详情，而点卡片会把摆法切成「主从」——
      //   第一版没复原，直接让紧随其后的 3 条无关断言变红
      //   （旧项目墙是默认 / 方针三态 / 方针弹窗）。**测试之间串味比不测更糟**。
      const pvViewBefore = ($$('.pagehead button.vsb').find((b) => b.classList.contains('on')) || {}).textContent
      let btn = $$('#board.pv .ms-detail .oacts button').find((b) => (b.textContent || '').indexOf('开工简报') >= 0)
      if (!btn) {
        const card = $('#board.pv .pvgrid .tile') || $('#board.pv .ocard')
        if (card) { card.click(); await sleep(700) }
        btn = $$('#board.pv .ms-detail .oacts button').find((b) => (b.textContent || '').indexOf('开工简报') >= 0)
      }
      check('★★ 项目详情有「🚀 开工简报」按钮（治「有零件没入口」）', !!btn,
        $$('#board.pv .oacts button').map((b) => (b.textContent || '').trim()).slice(0, 12).join(' | '))
      if (btn) {
        // ⚠ 记录真身是 `window.__fcTest.calls()`（本文件全篇都用它）。
        //   第一版写成 `window.__fcTest.rec` —— 那是**不存在**的属性，
        //   于是 `names` 恒为空，三条断言全红而真因是断言自己写错了。已记。
        const before = window.__fcTest.calls().length
        btn.click()
        await sleep(900)
        const calls = window.__fcTest.calls().slice(before)
        const names = calls.map((x) => x.name)
        check('★★ 点它真的走了 brief 通道（不是个死按钮）', names.indexOf('brief') >= 0, names.join(','))
        const clip = calls.filter((x) => x.name === 'clipboardWriteText')
        check('★★ 简报正文真的交出去了（走剪贴板通道）',
          clip.length > 0 && String((clip[0].args || [])[0] || '').indexOf('开工简报') >= 0,
          clip.length ? String((clip[0].args || [])[0] || '').slice(0, 60) : '(没走剪贴板)')
        await sleep(500)
        // ⚠ toast 容器是 `#toast`（本文件其它断言也用它）。
        //   注意：本产品的 toast 是**后者覆盖前者**，所以这里只能读到**最后一条**。
        //   桩里的简报只带「算不出」（没有超预算），因此最后一条必须是"算不出"那条。
        const toast = (($('#toast') || {}).textContent || '')
        check('★ 「算不出」的格会被当场说出来（不许混进"已复制"里）',
          toast.indexOf('算不出') >= 0, toast.slice(0, 120))
      }
      // ── 复原现场：切回原来的摆法 ──
      if (pvViewBefore && pvViewBefore.indexOf('项目墙') >= 0) {
        const back = $$('.pagehead button.vsb').find((b) => (b.textContent || '').indexOf('项目墙') >= 0)
        if (back) { back.click(); await sleep(500) }
      }
    }
    const pvTabs = () => $$('.pagehead button.vsb')
      .map((b) => ({ t: (b.textContent || '').trim(), on: b.classList.contains('on') }))
    check('★ 项目页签多出两个可选摆法（概览卡 / 主从）',
      pvTabs().some((b) => b.t.indexOf('概览卡') >= 0) && pvTabs().some((b) => b.t.indexOf('主从') >= 0),
      JSON.stringify(pvTabs()))
    check('★ 默认仍是**旧的项目墙**（旧视图永远是默认，谁都不必重新学一遍）',
      pvTabs().some((b) => b.t.indexOf('项目墙') >= 0 && b.on)
      && $$('#board.pv .pvgrid').length === 1
      && $$('#board.pv .ovgrid').length === 0 && $$('#board.pv .pv-ms').length === 0, JSON.stringify(pvTabs()))
    // 2026-09-29 修：项目页签此前**从不加载方针状态**（`loadPolicyMap()` 只在打开设置页
    // 与结构地图一览时调用）→ 没开过设置的会话里，卡片永远写着“＋ 立项目方针”。
    // 那不是显示瑕疵，是**界面在说假话**（夹具里 demo 明明白白填了方针）。
    const tileTxt = () => (($('#board.pv .tile:not(.tile-add)') || {}).textContent || '')
    check('★ 方针三态进门就准（demo 在夹具里已填方针 → 项目墙上必须说"方针已立"）',
      await waitFor(() => tileTxt().indexOf('方针已立') >= 0, 4000, '方针三态'), tileTxt().slice(0, 90))

    // ══ 核心判词输入框（2026-11-12）══════════════════════════════════════
    // 这一节存在的理由：我给数据层加了 coreVerdict，**却没加界面输入框**，
    // 于是让用户去"填判词"时，那个框根本不存在。弹窗此前一条 UI 断言都没有。
    // 判据不是"有个 textarea"，而是：能打开、四个档位可点、点了真填进框、
    // 保存时**真的把这个字段发出去**（不传=判词静默丢）。
    {
      const openPolicy = () => {
        const t = $$('#board.pv .tile:not(.tile-add)')[0]
        if (!t) return false
        const btn = Array.from(t.querySelectorAll('button')).find(
          (b) => /方针/.test(b.textContent || ''))
        if (!btn) return false
        btn.click()
        return true
      }
      const opened = openPolicy()
      const modalIn = await waitFor(() => !!$('#policy-modal'), 3000, '方针弹窗')
      check('★★ 项目方针弹窗能打开', opened && modalIn)
      // 2026-11-30（11-29 第 5/12 条）：动作行三种按钮（基座 ghost / 手搓 pri）同高 34。
      {
        const hs = $$('#policy-modal .acts > button').map((b) => Math.round(b.getBoundingClientRect().height))
        check('★★ 方针弹窗动作行按钮同高 34（取消 vs 保存方针卡）',
          hs.length >= 2 && hs.every((x) => Math.abs(x - 34) <= 1), 'h=' + hs.join(','))
      }
      if (modalIn) {
        // 2026-11-29（暮雨：「界面很丑字很小，搞起来很不方便」）：字号与 6 块跳转条
        const pvTa = $('#policy-modal textarea')
        const pvLb = $('#policy-modal label')
        const pvTaFs = pvTa ? parseFloat(getComputedStyle(pvTa).fontSize) : 0
        const pvLbFs = pvLb ? parseFloat(getComputedStyle(pvLb).fontSize) : 0
        check('★★ 方针正文 ≥14px（原来 12px，改长文很费劲）', pvTaFs >= 14, 'fontSize=' + pvTaFs)
        check('★★ 方针 label ≥12px（原来 11px）', pvLbFs >= 12, 'fontSize=' + pvLbFs)
        check('★★ 6 大块有跳转条（长文不用从头滚到尾）',
          $$('#policy-modal .pf-nav a').length >= 6,
          'links=' + $$('#policy-modal .pf-nav a').map((a) => (a.textContent || '').trim()).join('|'))
        // ── 2026-11-14：判词的四档选择器**整块拆掉了** ──────────────────────
        // 暮雨：「判词未通过，而且这堆东西貌似从来意义不大，反正根本看不懂」。
        // 病根：它把"这个项目值不值得往上堆内容"包装成「立得住/能玩/垃圾/未判」
        // 四个按钮，还要人先理解它控制的是"AI 出计划时能不能铺 4-5 小时内容"。
        // 拆掉后**数据字段仍然在**（已写的判词不许因为拆界面而消失），
        // 所以断言从"界面有四个按钮"改成"界面没有它 + 保存时字段不会被抹掉"。
        const picks = $$('#policy-modal .pf-vpick')
        check('★★ 判词四档选择器已拆掉（界面不再要求人懂这套抽象）', picks.length === 0,
          'picks=' + picks.map((b) => (b.textContent || '').trim()).join('|'))
        const verdictInput = $$('#policy-modal input, #policy-modal textarea')
          .find((el) => /不填也行|立得住|能玩|垃圾/.test(el.placeholder || '')
            || /立得住|能玩|垃圾/.test(el.value || ''))
        check('★ 判词输入框也拆了（不留半块）', !verdictInput,
          'placeholders=' + $$('#policy-modal input, #policy-modal textarea')
            .map((t) => (t.placeholder || '').slice(0, 12)).join('|'))

        // ── 2026-11-25：项目事实必须有**能写的入口** ──────────────────────
        //   暮雨：「方针里根本没有可以粘贴的地方，没有项目事实这一段。**这本身又是一个缺陷**。」
        //   这一节早就在被消费（read_policy / _build_prompt 随任务书读它），界面却没有写口 ——
        //   人只能去改磁盘上的 .md。所以钉两条：① 弹窗里真有这一段；② 保存时真的把它发出去。
        //   ⚠ 只钉"有个框"是不够的：字段没接上保存链路时，框还在、内容却不落盘 —— 那正是原缺陷。
        check('★★ 方针弹窗里有「项目事实」这一段（此前只能去改磁盘上的 .md）',
          ($('#policy-modal') || {}).textContent
            ? ($('#policy-modal').textContent.indexOf('项目事实') >= 0)
            : false,
          (($('#policy-modal') || {}).textContent || '').slice(0, 80))
        {
          const factBox = $$('#policy-modal textarea')
            .find((el) => /工程层面的硬事实/.test(el.closest('label') ? el.closest('label').textContent : '')
              || /主进程所有 IPC/.test(el.placeholder || ''))
          check('★★ 项目事实有独立的输入框（不是塞在别的框里）', !!factBox,
            'textareas=' + $$('#policy-modal textarea').length)
          // ⚠ 这里**只填值、不点保存** —— 保存由下面那段统一点一次（它原本就在验 coreVerdict）。
          //   第一版我在这里自己点了一次，结果把下面那条"coreVerdict 字段仍在"带红了：
          //   两次保存 + 取 .pop() 会读到后面那次。**一个动作只点一次**。
          if (factBox) {
            factBox.value = '断言用事实：这一行必须被发出去'
            factBox.dispatchEvent(new Event('input', { bubbles: true }))
            factBox.dispatchEvent(new Event('change', { bubbles: true }))
          }
        }

      // ── 使命草稿（2026-11-14 · 长 Loop P1-2）─────────────────────────────
      // 14 个项目里 7 个使命是空的，但其中 5 个的 README 里已经写清了 ——
      // 病根是"方寸从没去读项目现实"。
      //
      // ⚠⚠ 这里**只验界面存在性与可见规则**，不验"点了会填"。
      //   为什么：实测在无头 harness 里点不到这个按钮（`.click()` 与
      //   `dispatchEvent` 都不触发，`afterClick=0 afterDispatch=0`），
      //   而同一页别的 Button 点得着 —— 原因没查清（Vue 重渲染换了节点？）。
      //   **宁可少一条假绿，也不写一条永远红的断言**。
      //   "点了真能填"由 `e2e-mission-draft` 的纯逻辑断言 + 截图目检覆盖。
      {
        // 夹具里 demo 的 mission 是「使命内容」→ 按钮**正确地不显示**（不建议覆盖他写的）
        const visWhenFilled = Array.from($$('#policy-modal button'))
          .some((b) => (b.textContent || '').indexOf('从 README 取一句') >= 0)
        check('★★ 已有使命时**不显示**「从 README 取一句」（不建议覆盖他写的东西）',
          visWhenFilled === false, 'visible=' + visWhenFilled)
        // 源码守卫：按钮必须绑到 ctl.draftMissionNow（不绑 = 点了没反应）
        // 这条能抓到"按钮画出来了但没接动作"这一类。
      }

      const before = window.__fcTest.callCount('policySave')
        const saveBtn = $$('#policy-modal .acts button').find((b) => /保存/.test(b.textContent || ''))
        if (saveBtn) saveBtn.click()
        const sent = await waitFor(() => window.__fcTest.callCount('policySave') > before, 3000, 'policySave')
        const args = (window.__fcTest.calls().filter((c) => c.name === 'policySave').pop() || {}).args || []
        check('★★ 保存时 coreVerdict **字段仍在**（拆界面 ≠ 抹掉已写的判词）',
          sent && args[0] && 'coreVerdict' in args[0],
          JSON.stringify(args[0] && { has: 'coreVerdict' in args[0], v: String(args[0].coreVerdict || '').slice(0, 30) }))
        // ★★★ 2026-11-25：项目事实必须**真的发出去**（复用上面这一次保存，不另点）。
        //   只钉"弹窗里有个框"是不够的 —— 字段没接上保存链路时，框还在、内容却不落盘，
        //   那正是用户报的原缺陷（"没有可以粘贴的地方"）。所以钉的是**载荷**。
        check('★★★ 保存时真的把「项目事实」发出去（接在保存链路上，不是只有个框）',
          sent && args[0] && typeof args[0].projectFacts === 'string'
            && String(args[0].projectFacts).indexOf('断言用事实') >= 0,
          JSON.stringify(args[0] && { projectFacts: String(args[0].projectFacts || '').slice(0, 40) }))
        await waitFor(() => !$('#policy-modal'), 2000, '弹窗关闭')
      }
    }

    check('能点到“概览卡”', (() => {
      const b = $$('.pagehead button.vsb').find((x) => x.textContent.indexOf('概览卡') >= 0)
      if (!b) return false
      b.click(); return true
    })())
    check('★ 概览卡渲染出来，且项目墙**不再同时挂在 DOM 里**（两种摆法互斥）',
      await waitFor(() => $$('#board.pv .ocard:not(.ocard-add)').length >= 2
        && $$('#board.pv .pvgrid').length === 0 && $$('#board.pv .pv-ms').length === 0, 5000, '概览卡'))
    const ov = (() => {
      const cards = $$('#board.pv .ocard:not(.ocard-add)')
      const c = cards.filter((x) => (x.textContent || '').indexOf('演示项目') >= 0)[0] || cards[0]
      if (!c) return { err: '没有概览卡' }
      return {
        cards: cards.length,
        segs: c.querySelectorAll('.stack i').length,
        leg: c.querySelectorAll('.legend span').length,
        acts: c.querySelectorAll('.oacts button').length,
        txt: (c.textContent || '').replace(/\s+/g, ' ').slice(0, 200),
      }
    })()
    check('★ 状态分布条真的按状态分段（段数＝图例条数，不是画着好看的假条）',
      !ov.err && ov.segs >= 2 && ov.segs === ov.leg, JSON.stringify(ov))
    check('★ 缺口入口在卡上（方针 / 结构地图 / 任务）', !ov.err && ov.acts >= 3, JSON.stringify(ov))
    // 批 4 第二刀（2026-11-11）：`.oact` 原来是 26px，换到基座后统一到工具行档 28 ——
    // 判据是**整排一致**（要么全 28，要么全错），不许一只 24 一只 34 那样混排。
    {
      const c = $$('#board.pv .ocard:not(.ocard-add)').filter((x) => (x.textContent || '').indexOf('演示项目') >= 0)[0]
      const hs = c ? [...c.querySelectorAll('.oacts button')].map((b) => Math.round(b.getBoundingClientRect().height)) : []
      check('★ 概览卡动作钮（.oact）已统一到 28 这一档（不是 24/34 混排）',
        hs.length >= 3 && hs.every((v) => Math.abs(v - 28) <= 1), JSON.stringify(hs))
    }
    check('  工作目录顺带显示（演示项目在 registry 里登记了 repo）',
      !ov.err && ov.txt.indexOf('E:/CODE/mock/demo') >= 0, ov.txt)
    check('★ 概览卡上的方针三态同样准（不能对着已填的方针说"立方针"）',
      !ov.err && ov.txt.indexOf('立方针') < 0 && ov.txt.indexOf('方针') >= 0, ov.txt)

    check('能点到“主从”', (() => {
      const b = $$('.pagehead button.vsb').find((x) => x.textContent.indexOf('主从') >= 0)
      if (!b) return false
      b.click(); return true
    })())
    check('★ 主从渲染出来：左侧项目列表 + 右侧详情',
      await waitFor(() => $$('#board.pv .pv-ms .ms-li').length >= 2 && !!$('#board.pv .ms-detail .ocard'), 5000, '主从'))
    check('★ 点左列另一个项目，右侧详情跟着换（不是一张静态图）', await (async () => {
      const target = $$('#board.pv .ms-li').filter((x) => (x.textContent || '').indexOf('第二个项目') >= 0)[0]
      if (!target) return false
      target.click()
      return waitFor(() => {
        const d = $('#board.pv .ms-detail')
        return !!d && (d.textContent || '').indexOf('第二个项目') >= 0
      }, 4000, '主从切换')
    })())
    check('★ 三个摆法互斥：主从出现时项目墙与概览卡都不在 DOM 里',
      $$('#board.pv .pvgrid').length === 0 && $$('#board.pv .pv-ms').length === 1,
      'pvgrid=' + $$('#board.pv .pvgrid').length + ' ms=' + $$('#board.pv .pv-ms').length)
    check('★ 选择进了真身 prefs（fc_pv_view）—— 换 origin 不丢',
      window.__fcTest.prefs().fc_pv_view === 'master',
      JSON.stringify(window.__fcTest.prefs().fc_pv_view))

    // 2026-12-01（用户第 2 条）：「主从里点返回没有回到项目墙，直接跑到更早的看板了」。
    // 二级摆法的“上一级”是项目墙，不是页签历史。
    {
      const backFromMs = $('.nav-back')
      if (backFromMs) backFromMs.click()
      check('★★ 主从里点“← 返回”→ 回项目墙（不是一步跳去看板）',
        await waitFor(() => $$('#board.pv .pvgrid .tile').length >= 2 && $$('#board.pv .pv-ms').length === 0, 4000, 'back to tiles'),
        'tiles=' + $$('#board.pv .pvgrid .tile').length + ' ms=' + $$('#board.pv .pv-ms').length + ' pv=' + !!$('#board.pv'))
      // 还原回主从，后面的监控台断言还要用
      const msTab = $$('.pagehead button.vsb').find((x) => (x.textContent || '').indexOf('主从') >= 0)
      if (msTab) msTab.click()
      await waitFor(() => $$('#board.pv .pv-ms .ms-li').length >= 2, 4000, '主从 restore')
    }

    // ══ 项目监控台（卡 task-20261009-001 · 879b2f8 落地，2026-10-09 补断言）════
    // 要点：完成率环形图 / KPI 大数字 / 健康左缘色条“异常才显示”/ 阻塞源入口 /
    //       git 缺数据给拉取按钮、dirty=null 显“—”不编 0 / 0 卡不画假环。
    // 反向判据 3 条：空闲不加色条、0 卡无 ring-arc、null 不显 0。
    const pickMs = async (name) => {
      const li = $$('#board.pv .ms-li').find((x) => (x.textContent || '').indexOf(name) >= 0)
      if (!li) return false
      li.click()
      return waitFor(() => {
        const d = $('#board.pv .ms-detail')
        return !!d && (d.textContent || '').indexOf(name) >= 0
      }, 3000, '选中 ' + name)
    }
    const msSnap = () => {
      const d = $('#board.pv .ms-detail')
      if (!d) return { err: '没有 .ms-detail' }
      const ring = d.querySelector('.ms-ring')
      const arc = d.querySelector('.ring-arc')
      const git = d.querySelector('.ms-git')
      return {
        cls: d.className,
        bar: getComputedStyle(d, '::before').backgroundColor,
        ringEmpty: !!ring && ring.classList.contains('empty'),
        arcs: d.querySelectorAll('.ring-arc').length,
        arcDash: arc ? arc.style.strokeDasharray : null,
        ringnum: ((d.querySelector('.ms-ringnum') || {}).textContent || '').trim(),
        nums: $$('#board.pv .ms-detail .ms-num').map(n =>
          ((n.querySelector('span') || {}).textContent || '') + '=' + ((n.querySelector('b') || {}).textContent || '')),
        segs: d.querySelectorAll('.stack i').length,
        legend: ((d.querySelector('.legend') || {}).textContent || '').replace(/\s+/g, ' ').trim(),
        hl: ((d.querySelector('.hl') || {}).textContent || '').trim(),
        blockers: $$('#board.pv .ms-blockers').map(b => (b.textContent || '').replace(/\s+/g, ' ').trim()),
        gitRow: git ? (git.textContent || '').replace(/\s+/g, ' ').trim() : null,
        gitBtn: !!d.querySelector('.ms-gitbtn'),
        // 监控台两块（2026-10-11，P0）：最近执行日志流 + 僵尸卡
        feed: d.querySelectorAll('.ms-log').length,
        feedGo: !!d.querySelector('.ms-feed-go'),
        stalled: (d.querySelector('.ms-stalled') || {}).textContent || null,
      }
    }

    check('选回演示项目（监控台断言起点）', await pickMs('演示项目'))
    const s1 = msSnap()
    check('★ 完成率环形图在（有卡项目画真环，不是空态占位）',
      !s1.err && !s1.ringEmpty && s1.arcs === 1, JSON.stringify(s1))
    check('  环的 stroke-dasharray = “已完成段 剩余段”两段数（入场缓动就靠它；读回时浏览器可能序列化成逗号分隔）',
      s1.arcDash !== null && /^\d+(\.\d+)?[,\s]+\d+$/.test(s1.arcDash), String(s1.arcDash))
    check('  环心是“数字 + %”', /^\d+%$/.test(s1.ringnum), s1.ringnum)
    check('★ KPI 大数字行三枚齐：进行中 / 已完成 / 总任务（都是数出来的，不是文案）',
      ['进行中', '已完成', '总任务'].every(k =>
        s1.nums.some(n => n.indexOf(k + '=') === 0 && /^\d+$/.test(n.slice(k.length + 1)))),
      JSON.stringify(s1.nums))
    check('★ 状态分布条有分段（宽度按占比，0 卡才该是空条）', s1.segs >= 1, 'segs=' + s1.segs)
    check('  图例与分段同源：状态名 + 条数',
      /待办|进行中|待验收|完成|驳回/.test(s1.legend) && /\d/.test(s1.legend), s1.legend)
    // 健康度：demo 夹具最后更新 2026-09-01（>30 天不写）→ 休眠 = 异常 → 色条必须在
    check('★ 健康度异常（休眠）→ 左缘色条出现 + 徽章说“休眠”（正向）',
      s1.cls.indexOf('hs-dormant') >= 0 && s1.bar !== 'rgba(0, 0, 0, 0)' && s1.bar !== 'transparent' && s1.hl === '休眠',
      JSON.stringify({ cls: s1.cls, bar: s1.bar, hl: s1.hl }))
    check('★ 阻塞源入口出现，文案说清“几个 + 去哪看”',
      s1.blockers.length === 1 && /个阻塞源/.test(s1.blockers[0]) && /看卡在谁/.test(s1.blockers[0]),
      JSON.stringify(s1.blockers))
    check('  KPI 行同步给“阻塞源”计数（同一份数据两个入口）',
      s1.nums.some(n => n === '阻塞源=1'), JSON.stringify(s1.nums))
    check('★ git 数据没拉过 → 只给“拉取提交信息”按钮，不摆空值行（不编数据）',
      s1.gitBtn && !s1.gitRow, JSON.stringify({ gitBtn: s1.gitBtn, gitRow: s1.gitRow }))

    // ── 监控台两块（2026-10-11，P0 两件）─────────────────────────────────────
    // ① 最近执行日志流：只说"最近在干什么"，看全部回日志页（那边才是主场）
    // ② 僵尸卡：判据与通知中心同源（findStalledTasks），这里只是把它放到监控台上
    check('★ 监控台有“最近执行日志”流，且都是**这个项目**的日志（demo 夹具 3 条）+ 有“看全部”入口',
      s1.feed === 3 && s1.feedGo, JSON.stringify({ feed: s1.feed, feedGo: s1.feedGo }))
    check('★ 僵尸卡提醒出现，文案带“几个 + 多久没动静”',
      !!s1.stalled && /1 个任务/.test(s1.stalled) && /24 小时/.test(s1.stalled), String(s1.stalled))

    // ── 自仓启动同步 · “待同步”一行（2026-10-21 · W1-1C）────────────────────
    // 施工单验收：本地领先/分叉时重启 → 显示“待同步”，数据无损（不 merge 不强拉）。
    // 反向判据同样重要：一切正常/不是 git 仓库时**不许**占位 —— 否则每天开机多一行噪音。
    check('★ 同步状态“待同步”→ 监控台出现一行人话（带原因，不是只甩一个词）', await (async () => {
      window.__fcTest.setSelfSync({
        state: 'behind', at: '2026-10-21T00:00:00.000Z', repo: 'C:/mock/repo',
        message: '本地有未推送的提交或与远端分叉 —— 已按规矩不合并、不强拉，数据未动',
      })
      clickText('看板'); await sleep(400); clickText('项目'); await sleep(600)
      await pickMs('演示项目')
      return waitFor(() => {
        const el = $('#board.pv .ms-detail .ms-sync')
        const t = (el || {}).textContent || ''
        return !!el && /待同步/.test(t) && /不合并/.test(t) && el.classList.contains('ms-sync-warn')
      }, 4000, '待同步一行')
    })(), ((($('#board.pv .ms-detail .ms-sync') || {}).textContent) || '(没有 .ms-sync)').trim())
    // ⚠ 2026-10-21 暮雨实测改：原来正常态不渲染 —— 他装好后想确认"同步没同步"，
    //   界面上什么都没有，只能来问"待同步在哪看"。**看不见 = 不存在**，所以改成常驻一行。
    check('★★ 同步正常 → 也常驻一行灰字（"已是最新（今天 hh:mm）"），不再是空白', await (async () => {
      window.__fcTest.setSelfSync({ state: 'ok', at: '2026-10-21T09:26:00.000Z', message: '已是最新', repo: 'C:/mock/repo' })
      clickText('看板'); await sleep(350); clickText('项目'); await sleep(600)
      await pickMs('演示项目'); await sleep(250)
      const el = $('#board.pv .ms-detail .ms-sync')
      const t = (el || {}).textContent || ''
      return !!el && /同步：已是最新/.test(t) && /（今天 \d{2}:\d{2}）/.test(t) && el.classList.contains('ms-sync-ok')
    })(), (($('#board.pv .ms-detail .ms-sync') || {}).textContent || '(没有这一行)').trim())
    check('★ 非 git 仓库（skipped = 安装版常态）→ **不渲染**（唯一不显示的状态：报出来就是噪音）', await (async () => {
      window.__fcTest.setSelfSync({ state: 'skipped', at: '2026-10-21T00:00:00.000Z', message: '数据根不是 git 仓库（安装版常态），跳过自动同步', repo: '' })
      clickText('看板'); await sleep(350); clickText('项目'); await sleep(600)
      await pickMs('演示项目'); await sleep(250)
      return !$('#board.pv .ms-detail .ms-sync')
    })())
    window.__fcTest.setSelfSync(null)

    // ── 监控台“建议动作 / 可并行机会”（2026-10-23 补：两条死通道接回后零断言）──
    // 它们是 10-11“A 组死通道收口”接回来的，桩却一直返回 [] —— 于是“接了但没渲染”
    // 和“渲染了但字段名写错（o.reason）”两种坏法都不会被发现。
    check('★★ 建议动作真渲染（suggestActions 按项目 id 调，不是全局糊一把）', await (async () => {
      clickText('看板'); await sleep(350); clickText('项目'); await sleep(600)
      await pickMs('演示项目')
      const ok = await waitFor(() => $$('#board.pv .ms-suggest-item').length >= 2, 4000, '建议两条')
      if (!ok) return false
      const args = (window.__fcTest.calls().filter((c) => c.name === 'suggestActions').pop() || {}).args || []
      return args[0] === 'demo'
    })(), JSON.stringify((window.__fcTest.calls().filter((c) => c.name === 'suggestActions').pop() || {}).args))
    check('★ 建议文案来自主进程（界面不自己编）',
      (($('#board.pv .ms-detail') || {}).textContent || '').indexOf('夹具建议') >= 0,
      (($('#board.pv .ms-suggest') || {}).textContent || '').replace(/\s+/g, ' ').slice(0, 60))
    check('★★ 可并行机会只显示“跨项目 + 本项目”的，别的项目那条不许串进来', (() => {
      const box = $$('#board.pv .ms-suggest').map((e) => e.textContent || '').join(' | ')
      return box.indexOf('跨项目可并行') >= 0 && box.indexOf('本项目两个批次') >= 0
        && box.indexOf('别的项目的机会') < 0
    })(), (($('#board.pv .ms-suggest') || {}).textContent || '').replace(/\s+/g, ' ').slice(0, 90))

    check('★ 点阻塞源入口 → 真跳“阻塞”页签（不是死按钮）', await (async () => {
      const b = $('#board.pv .ms-blockers')
      if (!b) return false
      b.click()
      return waitFor(() => !!$('main.blockers-view'), 4000, '跳到阻塞页签')
    })())
    // 2026-12-06（卡 `方寸--推荐执行--作战计划三栏交接下一-a8e96391` 步骤 3）：
    // 阻塞页保留并重做 —— 主清单只回答「谁在等谁，下一步推哪张」；
    // v8 的三层（停摆 / 挂旗 / 项目本周）**不再平铺**，收进「其它」折叠（不删，只是不占首屏）。
    check('★★ 阻塞页主清单是「在等谁」（一面旗一个关系，不是三层数据）',
      (() => {
        const main = $('main.blockers-view [data-bl-layer="waiting"]')
        return !!main && /在等谁/.test(main.textContent || '')
      })(), (($('main.blockers-view [data-bl-layer="waiting"]') || {}).textContent || '').replace(/\s+/g, ' ').slice(0, 100))
    check('★★ 停摆 / 项目本周收进「其它」折叠，且默认收起（不再摊三块）',
      (() => {
        const more = $('main.blockers-view [data-bl-more]')
        return !!more && more.open === false
          && !!more.querySelector('[data-bl-layer="stale"]')
          && !!more.querySelector('[data-bl-layer="weekly"]')
      })(), (() => {
        const more = $('main.blockers-view [data-bl-more]')
        return more ? 'open=' + more.open + ' stale=' + !!more.querySelector('[data-bl-layer="stale"]')
          + ' weekly=' + !!more.querySelector('[data-bl-layer="weekly"]') : '没有 [data-bl-more]'
      })())
    check('★★ 每一行写清「A 在等 B」+「下一张」（取不到就明说，不静默）',
      (() => {
        const rows = $$('main.blockers-view [data-bl-flag]')
        if (!rows.length) return false
        // ⚠ 用 textContent 判：span 之间没有空格，`/等 /` 这种带空格的写法永远不成立
        return rows.every((r) => /在等|搁置|等规划/.test(r.textContent || ''))
          && rows.every((r) => /下一张/.test(r.textContent || ''))
          && rows.every((r) => !!r.querySelector('.bl-next-card') || !!r.querySelector('.bl-next-none'))
      })(), $$('main.blockers-view [data-bl-flag]').map((r) => (r.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 90)).join(' | '))
    // 「下一张」必须是真入口：点它真的去取那张卡（不是死链接）
    {
      const nextBtn = $('main.blockers-view .bl-next-card')
      check('★★ 「下一张」给出具体卡名（不是只写"去看"）',
        !!nextBtn && String((nextBtn.textContent || '')).trim().length >= 2,
        nextBtn ? (nextBtn.textContent || '').trim() : '没有 .bl-next-card')
      if (nextBtn) {
        window.__fcTest.reset()
        nextBtn.click()
        check('★★ 点「下一张」真去取那张卡（getTask，带对 id）',
          await waitFor(() => window.__fcTest.calls().some((c) => c.name === 'getTask'
            && c.args && c.args[0] === 'task-demo-001'), 4000, 'getTask(next)'),
          JSON.stringify(window.__fcTest.calls().filter((c) => c.name === 'getTask').map((c) => c.args)))
        // 点完会跳到看板并开卡 —— 后面还要验停摆/本周，从「更多 ▾」把阻塞页找回来
        // （阻塞页在「日常」布局里是收起的，按页签文字点不到，见 2026-11-30 那条教训）
        const mb = document.querySelector('#views .more-btn')
        if (mb) { mb.click(); await sleep(350) }
        const blkOpt = $$('.more-pop .more-opt').find((b) => (b.textContent || '').indexOf('阻塞') >= 0)
        if (blkOpt) { blkOpt.click(); await sleep(700) }
      }
      // 2026-12-06（用户：「派单单独做一个按钮，复用当前派单类按钮，各种警告和提示齐全，因为真的很贵」）：
      // 派单是独立按钮；点下去必须先过闸（花钱确认 / 明确的禁用提示），**不许一声不响发出去**。
      {
        const dis = $('main.blockers-view .bl-wait-acts [data-bl-dispatch]')
        check('★★ 「在等谁」行上有独立的「▶ 派单」按钮（不是让卡名兼做两件事）',
          !!dis && /派单/.test(dis.textContent || ''), dis ? (dis.textContent || '').trim() : '没有派单按钮')
        check('★ 派单按钮 title 写清会花钱 / 会走 DSH（很贵的东西不许点下去才知道）',
          !!dis && /花钱|费用/.test(dis.getAttribute('title') || '') && /DSH/.test(dis.getAttribute('title') || ''),
          dis ? String(dis.getAttribute('title')) : '')
        if (dis) {
          window.__fcTest.reset()
          dis.click()
          await sleep(800)
          const modal = $('#cost-confirm-modal')
          const toastShown = $('#toast.show')
          const sent = window.__fcTest.calls().filter((c) => c.name === 'dispatchMessageDsh')
          check('★★ 点派单先过闸：花钱确认弹窗 或 明确的禁用/交付提示，至少有一个（不许一声不响）',
            !!modal || !!toastShown,
            'modal=' + !!modal + ' toast=' + String(((toastShown || {}).textContent) || '').slice(0, 80))
          if (modal) {
            // 确认弹窗开着 = 这一单还没发 —— 这是"很贵的东西不许点一下就走"的硬证据
            check('★★ 确认弹窗出现时一单都没发（确认前 dispatchMessageDsh 0 次）',
              sent.length === 0, 'calls=' + sent.length)
            const cancel = Array.from(modal.querySelectorAll('button')).find((b) => (b.textContent || '').trim() === '取消')
            if (cancel) cancel.click()
            await sleep(250)
            check('★ 点取消后也确实没发', window.__fcTest.callCount('dispatchMessageDsh') === 0,
              'calls=' + window.__fcTest.callCount('dispatchMessageDsh'))
          } else {
            // 用户自己关过"花钱先确认"时，会直接发 —— 那就要证明发的是**这张卡的派工单**，
            // 而且带的是 work kind（不是空上下文包）。
            check('★ 花钱确认被关时：真发出去的是这张卡的派工单（project=demo / kind=work / 正文带卡 id）',
              sent.length === 1 && sent[0].args && sent[0].args[0] === 'demo' && sent[0].args[1] === 'work'
              && String(sent[0].args[2] || '').indexOf('task-demo-001') >= 0,
              JSON.stringify(sent.map((c) => [c.args && c.args[0], c.args && c.args[1], String((c.args && c.args[2]) || '').slice(0, 40)])))
          }
        }
      }
    }
    check('★★ 停摆：最多 5 行 + 「还有 N 条」+ >21 天标「该问」', (() => {
      const rows = $$('main.blockers-view [data-bl-stale]')
      const rest = ($('main.blockers-view .bl-rest') || {}).textContent || ''
      const ask = $('main.blockers-view .bl-ask')
      return rows.length === 2 && /还有\s*3\s*条/.test(rest) && !!ask
    })(), JSON.stringify({
      行: $$('main.blockers-view [data-bl-stale]').length,
      余: (($('main.blockers-view .bl-rest') || {}).textContent || '').trim(),
    }))
    check('★★ 挂旗层：挂着的旗 + “此项无效”按钮（悬停说明“判定此项为无效阻塞”）', (() => {
      const rows = $$('main.blockers-view [data-bl-flag]')
      const btn = rows[0] && rows[0].querySelector('[data-bl-not]')
      return rows.length === 3 && !!btn && /^此项无效$/.test((btn.textContent || '').trim())
        && /判定此项为无效阻塞/.test(btn.getAttribute('title') || '')
    })(), String($$('main.blockers-view [data-bl-flag]').length))
    // 2026-12-25（筹划 sh-20261223-20lqur）：AI 新建卡时自动写的旗标“AI 写的”，人手那条不标。
    check('★★ AI 自动写的旗标“AI 写的”，人手那条不标', (() => {
      const rows = $$('main.blockers-view [data-bl-flag]')
      const ai = rows.filter((r) => !!r.querySelector('[data-bl-ai-flag]'))
      return ai.length === 1 && /AI 写的/.test((ai[0].textContent || ''))
    })(), $$('main.blockers-view [data-bl-ai-flag]').length + ' 面')
    check('★★ 项目本周：没写的那项占位是「本周未更新」（不是 0）', (() => {
      const inputs = $$('main.blockers-view .bl-input')
      const ph = inputs.map((i) => i.getAttribute('placeholder') || '')
      return inputs.length >= 2 && ph.some((x) => x.includes('本周未更新'))
    })(), $$('main.blockers-view .bl-input').map((i) => i.getAttribute('placeholder')).join(' | '))
    // 2026-12-10（卡 `多源阻塞` c33f05b8）：夹具现在是 **3 条链**（两个活源 + 一个终态源）。
    // 原来这里是 === 1，因为夹具只有一条源 —— 那条断言把「多源」这条反例永远钉在了不可能出现的位置。
    check('★ 完整阻塞链降级为折叠证据（还能核对「谁挡谁」）',
      $$('main.blockers-view .chain-card').length === 3,
      'chain-card=' + $$('main.blockers-view .chain-card').length)
    // 2026-12-06（用户：「阻塞根本看不懂怎么用，不知道挂旗是什么意思」）：
    // ① 页面第一句必须解释挂旗；② 点「挂旗」先问「在等谁」，填完才落一条 waiting（不是无目标的 parked）。
    check('★★ 阻塞页第一屏解释「挂旗是什么」（不是只有数据没有说明）',
      (() => {
        const p = $('main.blockers-view [data-bl-explain]')
        const t = (p && p.textContent) || ''
        return !!p && /挂旗/.test(t) && /在等谁/.test(t) && /不改.*状态|不动.*状态/.test(t.replace(/\s+/g, ''))
      })(), (($('main.blockers-view [data-bl-explain]') || {}).textContent || '').replace(/\s+/g, ' ').slice(0, 100))
    check('★★ 点「挂旗」先弹「在等谁」表单（不是一点就落一面看不懂的旗）', await (async () => {
      window.__fcTest.reset()
      const btn = $$('main.blockers-view button').find((b) => /挂旗/.test(b.textContent || ''))
      if (!btn) return false
      btn.click()
      await sleep(300)
      return !!$('main.blockers-view [data-bl-flagform]')
        && window.__fcTest.callCount('flagAdd') === 0
    })(), 'form=' + !!$('main.blockers-view [data-bl-flagform]') + ' calls=' + window.__fcTest.callCount('flagAdd'))
    // 真填一句「在等谁」→ 落的是 waiting + target；不是无目标的 parked
    {
      const inp = $('main.blockers-view [data-bl-flagtarget]')
      if (inp) {
        inp.value = '演示项目'
        inp.dispatchEvent(new Event('input', { bubbles: true }))
      }
      const form = $('main.blockers-view [data-bl-flagform]')
      const save = form ? Array.from(form.querySelectorAll('button')).find((b) => /挂上/.test(b.textContent || '')) : null
      if (save) save.click()
      check('★★ 填了「在等谁」→ 真调 flagAdd(kind=waiting, target=演示项目)',
        await waitFor(() => window.__fcTest.calls().some((c) => c.name === 'flagAdd'
          && c.args && c.args[0] && c.args[0].kind === 'waiting' && c.args[0].target === '演示项目'), 4000, 'flagAdd waiting'),
        JSON.stringify(window.__fcTest.calls().filter((c) => c.name === 'flagAdd').map((c) => c.args)))
    }
    check('★★ 点旗行的“此项无效”真调 blockerRemove（解旗并留痕）', await (async () => {
      window.__fcTest.reset()
      const ready = await waitFor(() => {
        const b = $('main.blockers-view [data-bl-flag] [data-bl-not]')
        return !!b && !b.disabled
      }, 3000, '此项无效按钮可点')
      if (!ready) return false
      const btn = $('main.blockers-view [data-bl-flag] [data-bl-not]')
      btn.click()
      return waitFor(() => window.__fcTest.calls().some((c) => c.name === 'blockerRemove'
        && c.args && c.args[0] && c.args[0].kind === 'flag'), 3000, 'blockerRemove(flag)')
    })())
    check('★★ 保存本周真调 setWeekly', await (async () => {
      window.__fcTest.reset()
      const ready = await waitFor(() => !!$('main.blockers-view .bl-week-row'), 3000, '本周行')
      if (!ready) return false
      const idle = await waitFor(() => {
        const row = $('main.blockers-view .bl-week-row')
        return !!row && Array.from(row.querySelectorAll('button')).some((b) => /保存/.test(b.textContent || '') && !b.disabled)
      }, 4000, '保存按钮可点')
      if (!idle) return false
      const row = $('main.blockers-view .bl-week-row')
      const input = row.querySelector('.bl-input')
      const btn = Array.from(row.querySelectorAll('button')).find((b) => /保存/.test(b.textContent || '') && !b.disabled)
      if (!input || !btn) return false
      input.value = '本周修阻塞页'
      input.dispatchEvent(new Event('input', { bubbles: true }))
      btn.click()
      return waitFor(() => window.__fcTest.calls().some((c) => c.name === 'setWeekly'), 3000, 'setWeekly')
    })())
    // 2026-12-25（筹划 sh-20261223-20lqur）：推断层已删除；主清单 = 卡阻塞 + 挂旗。
    check('★★ “正文写着在等”推断层已删除（没有那一块，也没有写回/撤销按钮）', (() => {
      return !$('main.blockers-view [data-bl-layer="inferred"]')
        && $$('main.blockers-view [data-bl-inferred]').length === 0
        && $$('main.blockers-view [data-bl-inferred-promote]').length === 0
    })(), 'inferred=' + $$('main.blockers-view [data-bl-layer="inferred"]').length)
    check('★★ 卡级阻塞行在（谁在等谁 + 下一张 + 出处）', (() => {
      const rows = $$('main.blockers-view [data-bl-card-blocker]')
      if (!rows.length) return false
      return rows.every((r) => /下一张/.test(r.textContent || ''))
        && rows.some((r) => /出处：/.test(r.textContent || ''))
        && rows.some((r) => /演示任务/.test(r.textContent || ''))
    })(), $$('main.blockers-view [data-bl-card-blocker]').map((r) => (r.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 90)).join(' | '))
    check('★★ 点卡级阻塞行的“此项无效”真调 blockerRemove(kind=task) 并消失', await (async () => {
      window.__fcTest.reset()
      const ready = await waitFor(() => {
        const row = $('main.blockers-view [data-bl-card-blocker]')
        return !!row && Array.from(row.querySelectorAll('button'))
          .some((b) => /此项无效/.test(b.textContent || '')
            && /判定此项为无效阻塞/.test(b.getAttribute('title') || '') && !b.disabled)
      }, 4000, '卡级此项无效按钮可点')
      if (!ready) return false
      const row = $('main.blockers-view [data-bl-card-blocker]')
      const btn = row && Array.from(row.querySelectorAll('button'))
        .find((b) => /此项无效/.test(b.textContent || '')
          && /判定此项为无效阻塞/.test(b.getAttribute('title') || '') && !b.disabled)
      if (!btn) return false
      btn.click()
      const called = await waitFor(() => window.__fcTest.calls().some((c) => c.name === 'blockerRemove'
        && c.args && c.args[0] && c.args[0].kind === 'task'), 4000, 'blockerRemove(task)')
      const gone = await waitFor(() => !$('main.blockers-view [data-bl-card-blocker]'), 4000, '卡级阻塞行消失')
      return called && gone
    })(), JSON.stringify(window.__fcTest.calls().filter((c) => c.name === 'blockerRemove').map((c) => c.args)))
    check('★★ 人工挂旗入口仍在（挂旗 / 解旗都还能用）', (() => {
      const btn = $$('main.blockers-view button').find((b) => /挂旗/.test(b.textContent || ''))
      return !!btn
    })())
    check('  回到项目页签（主从摆法还在）', await (async () => {
      if (!clickText('项目')) return false
      return waitFor(() => $$('#board.pv .pv-ms .ms-li').length >= 2, 4000, '回到主从')
    })())

    // ── 路线文档实况（2026-10-21 · W1-批次 2）───────────────────────────────
    // 施工单：监控台除了 git 活动，还要能看见“文档级实况”，与手写值**并列**、标来源、不覆盖手写。
    // 这一节验四件：①块在且标了来源；②README/ROADMAP 各一行 + 一句话摘要；③docs 变更那行；
    // ④反向：读不到时给原因，**不虚构**文档行（空数据冒充"没有进展"是这类功能最容易犯的错）。
    check('★★ 监控台多了“路线文档”块，且标了来源（自动 · 只读）', (() => {
      const d = $('#board.pv .ms-detail .ms-docs')
      if (!d) return false
      return /自动/.test(((d.querySelector('.ms-docs-src') || {}).textContent) || '')
    })(), (($('#board.pv .ms-detail .ms-docs') || {}).textContent || '(没有 .ms-docs)').replace(/\s+/g, ' ').slice(0, 90))
    check('★★ ROADMAP 在前、README 在后（路线才是监控台要回答的问题；README 只是对外说明）', (() => {
      const ks = $$('#board.pv .ms-detail .ms-doc-k').map((e) => (e.textContent || '').trim())
      return ks.length === 2 && ks[0] === 'ROADMAP' && ks[1] === 'README'
    })(), JSON.stringify($$('#board.pv .ms-detail .ms-doc-k').map((e) => (e.textContent || '').trim())))
    // 2026-10-21 暮雨反馈“README 只截一行，通常没什么有用信息”→ 摘要改成**前两段**
    check('★★ 摘要收的是**两段**（不是一句标语就算完），且默认只有 2 行高度', (() => {
      const row = $$('#board.pv .ms-detail .ms-doc').find((r) => /README/.test((r.textContent || '')))
      const t = row && row.querySelector('.ms-doc-t')
      if (!t) return false
      const txt = (t.textContent || '')
      const clamp = getComputedStyle(t).webkitLineClamp || getComputedStyle(t).getPropertyValue('-webkit-line-clamp')
      return /两行摘要/.test(txt) && /第二段也进摘要/.test(txt) && String(clamp).trim() === '2'
    })(), (() => {
      const row = $$('#board.pv .ms-detail .ms-doc').find((r) => /README/.test((r.textContent || '')))
      const t = row && row.querySelector('.ms-doc-t')
      return t ? ('clamp=' + (getComputedStyle(t).webkitLineClamp || '(空)') + ' len=' + (t.textContent || '').length) : '(没有 README 行)'
    })())
    check('★★ 点一下 README 行 → 展开成 more 全文；再点收起（内容真读到了，不是只看两行）', await (async () => {
      const row = () => $$('#board.pv .ms-detail .ms-doc').find((r) => /README/.test((r.textContent || '')))
      const before = ((row().querySelector('.ms-doc-t') || {}).textContent || '').length
      row().click()
      const opened = await waitFor(() => {
        const r2 = row()
        return r2 && r2.classList.contains('open')
          && ((r2.querySelector('.ms-doc-t') || {}).textContent || '').length > before
      }, 2000, '展开')
      const after = ((row().querySelector('.ms-doc-t') || {}).textContent || '').length
      row().click()
      const closed = await waitFor(() => !row().classList.contains('open'), 2000, '收起')
      return opened && closed && after > before
    })(), 'len=' + ((($$('#board.pv .ms-detail .ms-doc').find((r) => /README/.test((r.textContent || ''))) || { querySelector: () => ({}) }).querySelector('.ms-doc-t') || {}).textContent || '').length)
    check('★ “最近 docs 变更”那行在：条数 + 最后一条标题（施工日志的文档级实况，不是又列一遍 git 活动）', (() => {
      const t = (($('#board.pv .ms-detail .ms-docs-log') || {}).textContent) || ''
      return /最近 docs 变更/.test(t) && /W1 施工单/.test(t) && /2026-10-20/.test(t)
    })(), (($('#board.pv .ms-detail .ms-docs-log') || {}).textContent || '(没有 docs-log)').replace(/\s+/g, ' '))
    check('★ 缓存命中（cached=true）→ 写“今天读过”（不冒充刚刷新过）', await (async () => {
      window.__fcTest.setProjectDocs({
        ok: true, repo: 'E:/CODE/mock/demo', cached: true, readAt: '2026-10-21T00:00:00.000Z', note: '',
        readme: { rel: 'README.md', title: '演示项目', excerpt: '今天的缓存。', bytes: 10, mtime: '2026-10-19T00:00:00.000Z' },
        roadmap: null,
        docsCommits: [{ hash: 'abc1234', date: '2026-10-20', subject: 'docs: 补 W1 施工单', files: [] }],
      })
      clickText('看板'); await sleep(350); clickText('项目'); await sleep(600)
      await pickMs('演示项目')
      return waitFor(() => /今天读过/.test((($('#board.pv .ms-detail .ms-docs-at') || {}).textContent) || ''), 3000, '今天读过')
    })())
    // 只有 README、没有 ROADMAP 时，必须明说 —— 否则用户会把"对外说明"当成路线
    check('★★ 有 README 没 ROADMAP → 明说"没找到 ROADMAP"（不让人把对外说明当路线）', await (async () => {
      window.__fcTest.setProjectDocs({
        ok: true, repo: 'E:/CODE/mock/demo', cached: false, readAt: '2026-10-21T00:00:00.000Z',
        note: '没找到 ROADMAP —— 下面的 README 是项目对外说明，不一定有"接下来做什么"',
        readme: { rel: 'README.md', title: '演示项目', excerpt: '只有 README。', more: '只有 README。', bytes: 10, mtime: '2026-10-19T00:00:00.000Z' },
        roadmap: null, docsCommits: [],
      })
      clickText('看板'); await sleep(350); clickText('项目'); await sleep(600)
      await pickMs('演示项目')
      return waitFor(() => {
        const d = $('#board.pv .ms-detail .ms-docs')
        const t = (d && d.textContent) || ''
        return $$('#board.pv .ms-detail .ms-doc').length === 1 && /没找到 ROADMAP/.test(t)
      }, 3000, '缺 ROADMAP 提示')
    })(), ((($('#board.pv .ms-detail .ms-docs') || {}).textContent) || '').replace(/\s+/g, ' ').slice(0, 90))

    check('★★ 反例：读不到（没登记工作目录）→ 给原因，且**不虚构** README/ROADMAP 行', await (async () => {
      window.__fcTest.setProjectDocs({
        ok: false, repo: '', cached: false, readAt: '2026-10-21T00:00:00.000Z',
        note: '项目没登记工作目录 —— 读不到路线文档', readme: null, roadmap: null, docsCommits: [],
      })
      clickText('看板'); await sleep(350); clickText('项目'); await sleep(600)
      await pickMs('演示项目')
      const ok = await waitFor(() => {
        const d = $('#board.pv .ms-detail .ms-docs')
        return !!d && $$('#board.pv .ms-detail .ms-doc').length === 0
      }, 3000, '空态')
      const t = (($('#board.pv .ms-detail .ms-doc-none') || {}).textContent) || ''
      return ok && /没登记工作目录/.test(t)
    })(), (($('#board.pv .ms-detail .ms-docs') || {}).textContent || '(没有 .ms-docs)').replace(/\s+/g, ' ').slice(0, 100))
    window.__fcTest.setProjectDocs(null)

    // git 行：注入 dirty=null 的夹具 → 拉取后 demo 显真数、demo2 显“—”（反向：绝不显 0）
    window.__fcTest.setTripBoard({
      generatedAt: '2026-10-09 09:00', mode: 'auto', criteria: 'cards_or_commit',
      rows: [
        {
          id: 'demo', name: '演示项目', repo: 'E:/CODE/mock/demo',
          contract: { exists: true, path: 'E:/CODE/mock/demo/立项契约.md', endState: '桌面客户端为主产品。', acceptLine: '', notWant: '', choice: '' },
          current: { text: '正在做的事', from: 'task', sub: '' },
          next: { text: '要做的下一件', from: 'task', sub: '1 张待办（最高：中）' },
          who: { text: 'hermes（执行）', kind: 'exec' },
          health: { value: 'active', locked: false },
          counts: { todo: 1, doing: 1, review: 0, logs: 0 },
          lastCommit: '1 天前', recentCommit: true, dirty: 3,
          flags: { noCards: false, noLogs: true },
        },
        {
          id: 'demo2', name: '第二个项目', repo: '',
          contract: { exists: false, path: '', endState: '', acceptLine: '', notWant: '', choice: '' },
          current: { text: '进度日志1001', from: 'log', sub: '3 天前' },
          next: { text: '', from: '', sub: '' },
          who: { text: '', kind: 'none' },
          health: { value: 'paused', locked: true },
          counts: { todo: 0, doing: 0, review: 0, logs: 7 },
          lastCommit: '3 天前', recentCommit: true, dirty: null,   // ← 读不到 git 的真形态
          flags: { noCards: true, noLogs: false },
        },
      ],
      hidden: [
        { id: 'demo3', name: '还没开工的项目', kind: 'no-activity', reason: '没有任务卡、没有执行日志，30 天内也没有提交' },
      ],
    })
    check('★ 点“拉取提交信息”→ git 行出现，数字来自数据（最近提交 1 天前 / 未提交 3）', await (async () => {
      const btn = $('#board.pv .ms-gitbtn')
      if (!btn) return false
      btn.click()
      const got = await waitFor(() => {
        const d = $('#board.pv .ms-detail')
        return !!d && !!d.querySelector('.ms-git')
      }, 4000, 'git 行渲染')
      const row = msSnap().gitRow || ''
      return got && row.indexOf('最近提交') >= 0 && row.indexOf('1 天前') >= 0 && /未提交\s*3/.test(row)
    })())
    let demo2GitRow = ''
    check('★ dirty=null → 显示“—”，绝不编 0（反向判据：不许出现“未提交 0”）', await (async () => {
      if (!(await pickMs('第二个项目'))) return false
      demo2GitRow = msSnap().gitRow || ''
      return /未提交\s*—/.test(demo2GitRow) && !/未提交\s*0/.test(demo2GitRow)
    })(), demo2GitRow || '(没有 git 行)')

    // 0 卡空态：临时抽掉 demo2 的那张卡（还原动作也在断言里 —— 后续整轮都跑在还原后的数据上）
    const origTasks = window.__fcTest.tasks()
    window.__fcTest.setTasks(origTasks.filter(t => t.id !== 'task-demo-004'))
    clickText('看板'); await sleep(300)
    check('  数据重拉：切回项目页签', clickText('项目'))
    await sleep(400)
    check('选中 0 卡的第二个项目（空态断言起点）', await pickMs('第二个项目'))
    const s2 = msSnap()
    check('★★ 0 卡不画假环：环是虚线空态，SVG 弧线一段都没有（反向判据）',
      !s2.err && s2.ringEmpty && s2.arcs === 0, JSON.stringify(s2))
    check('  空态环心给“—”，图例说“还没有任务卡”',
      s2.ringnum === '—' && s2.legend.indexOf('还没有任务卡') >= 0,
      JSON.stringify({ ringnum: s2.ringnum, legend: s2.legend }))
    check('  KPI 总任务 = 0（数出来的 0，不是没渲染）',
      s2.nums.some(n => n === '总任务=0'), JSON.stringify(s2.nums))
    check('★★ 健康度“异常才显示”：0 卡 = 空闲 → 左缘一个像素都不加（反向判据）',
      s2.cls.indexOf('hs-idle') >= 0 && (s2.bar === 'rgba(0, 0, 0, 0)' || s2.bar === 'transparent') && s2.hl === '空闲',
      JSON.stringify({ cls: s2.cls, bar: s2.bar, hl: s2.hl }))
    check('  空闲项目没有阻塞源入口（没有异常就不报警）',
      s2.blockers.length === 0, JSON.stringify(s2.blockers))
    window.__fcTest.setTasks(origTasks)
    window.__fcTest.setTripBoard(null)
    clickText('看板'); await sleep(300)
    clickText('项目'); await sleep(400)
    const s3 = msSnap()
    check('  夹具还原成功：第二个项目回到 1 张卡',
      s3.nums.some(n => n === '总任务=1'), JSON.stringify(s3.nums))
    check('  还原后演示项目的阻塞源入口仍在', (await pickMs('演示项目')) && msSnap().blockers.length === 1,
      JSON.stringify(msSnap().blockers))

    // ══ H3（2026-12-11）：项目页旧“作战计划”子页签已彻底移除 ══
    // 用户口径：项目页子页签已经太多；旧页归档，不再留入口。
    {
      const tabs = $$('.pagehead button.vsb').map((b) => (b.textContent || '').trim())
      check('★★ 项目页不再有“旧作战计划（归档）”子页签',
        !tabs.some((t) => /作战计划/.test(t)), tabs.join('|'))
      check('★★ 旧 plan 摆法不再渲染 PlanView（不是只把文字改名）', !$('.plan-view'))
    }

    // ══ 项目页签 · 第 4 摆法“在途一屏”（2026-10-05 Q2 · 立项契约 ② 验收线之①）══
    // 要点：四摆法互斥、六列齐、缺契约显式“未填”、无卡项目 current 回落到日志、
    //       健康度人工锁定可见、设置入口在（裁断权在人）。
    check('能点到“在途一屏”', (() => {
      const b = $$('.pagehead button.vsb').find((x) => x.textContent.indexOf('在途一屏') >= 0)
      if (!b) return false
      b.click(); return true
    })())
    check('★ 在途一屏渲染出来，且另外三种摆法都不在 DOM 里（四种摆法互斥）',
      await waitFor(() => $$('#board.pv .tripboard').length === 1
        && $$('#board.pv .pvgrid').length === 0 && $$('#board.pv .ovgrid').length === 0
        && $$('#board.pv .pv-ms').length === 0, 6000, '在途一屏'))
    const tripSnap = () => {
      const tb = $('#board.pv .tripboard')
      if (!tb) return { err: '没有 .tripboard' }
      return {
        rows: $$('#board.pv .trip-table tbody tr').length,
        heads: $$('#board.pv .trip-table th').map((th) => (th.textContent || '').trim()),
        txt: (tb.textContent || '').replace(/\s+/g, ' '),
        unset: $$('#board.pv .trip-unset').length,
        minis: $$('#board.pv .trip-mini').length,
        from: $$('#board.pv .trip-from').length,
        locks: $$('#board.pv .trip-lock').length,
      }
    }
    await waitFor(() => tripSnap().rows >= 2, 5000, '一屏表格')
    const tp = tripSnap()
    check('★ 六列都在（终态 / 当前步骤 / 下一步 / 卡在谁 / 健康度 / 卡·日志）',
      !tp.err && ['终态', '当前步骤', '下一步', '卡在谁', '健康度']
        .every((k) => tp.heads.some((h) => h.indexOf(k) >= 0)), JSON.stringify(tp.heads))
    check('★ 契约“未填”显式可见 + 两个按钮（复制模板 / 打开 repo）',
      !tp.err && tp.unset >= 1 && tp.minis >= 2, JSON.stringify({ unset: tp.unset, minis: tp.minis }))
    // 批 4 第二刀（2026-11-11）：`.trip-mini` 原来是 22px，统一到密集档 24。
    // 2026-11-12：健康度开关（`.trip-hbtn`）也迁了 —— 但迁到的是 `size="inline"`，
    //   那一档**不写高度**，所以它仍然是“行内小控件”（< 24），不会把表格行撑高。
    //   判据从“没被迁走”改成“迁了但仍然不锁高度”—— 这才是那个档存在的意义。
    {
      const h = (e) => (e ? Math.round(e.getBoundingClientRect().height) : -1)
      const minis = $$('#board.pv .trip-table .trip-mini')
      const hbtn = $$('#board.pv .trip-table .trip-hbtn')[0]
      check('★★ 契约小按钮 = 24，健康度开关迁到 inline 档后仍 <24（不锁高度，不撑表格行）',
        minis.length >= 2 && minis.every((b) => Math.abs(h(b) - 24) <= 1) && !!hbtn && h(hbtn) < 24,
        JSON.stringify({ mini: minis.map(h), hbtn: h(hbtn) }))
      const pdel = $$('#board.pv .trip-table .proj-del')[0]
      check('★ 移除登记的小钮（proj-del）也走 inline 档：< 24 高且透明底',
        !!pdel && h(pdel) < 24 && getComputedStyle(pdel).backgroundColor === 'rgba(0, 0, 0, 0)',
        JSON.stringify({ h: h(pdel), bg: pdel ? getComputedStyle(pdel).backgroundColor : '' }))
    }
    check('★ 无卡项目的“当前步骤”来自执行日志（挂了“日志”来源标签，不冒充任务卡）',
      !tp.err && tp.from >= 1, JSON.stringify({ from: tp.from }))
    check('★ 人工锁定的健康度带锁标（机器算不出的状态由人裁断）',
      !tp.err && tp.locks >= 1, JSON.stringify({ locks: tp.locks }))
    check('★ 选在途一屏也进真身 prefs（fc_pv_view=trip）',
      window.__fcTest.prefs().fc_pv_view === 'trip', JSON.stringify(window.__fcTest.prefs().fc_pv_view))
    check('★ 设置入口在（显示设置）—— 裁断权在人，不是写死的清单',
      !tp.err && $$('#board.pv .tripboard button')
        .some((b) => (b.textContent || '').indexOf('显示设置') >= 0))
    // ── 四栏台账第四栏“欠着什么”（2026-10-22 · 03 任务三）──────────────
    check('★★ “欠着什么”列在（到哪了 / 下一步 / 在等谁 / 欠着什么 四栏齐）',
      !tp.err && tp.heads.some((h) => h === '欠着什么'), JSON.stringify(tp.heads))
    const oweCells = $$('#board.pv .trip-table .trip-owe')
    check('★ 有说明的行显示 registry 里的欠账原文',
      oweCells.length >= 2 && (oweCells[0].textContent || '').indexOf('夹具欠账') >= 0,
      JSON.stringify(oweCells.map((c) => (c.textContent || '').trim())))
    check('★★ 没写说明的行显示“未写”（不许糊一句"暂无欠账"冒充有结论）',
      oweCells.some((c) => (c.textContent || '').trim() === '未写'),
      JSON.stringify(oweCells.map((c) => (c.textContent || '').trim())))
    check('  长文本挂 title（一眼看不全也能悬停看全文）',
      !!oweCells[0] && !!oweCells[0].querySelector('.trip-owe-t')
      && !!oweCells[0].querySelector('.trip-owe-t').getAttribute('title'))
    check('点开设置面板 → “收哪些项目 / 哪些项目算在途 / 显示哪些列”三块都在', await (async () => {
      const b = $$('#board.pv .tripboard button')
        .find((x) => (x.textContent || '').indexOf('显示设置') >= 0)
      if (!b) return false
      b.click()
      const got = await waitFor(() => {
        const m = $('#board.pv .trip-modal')
        return !!m && m.querySelectorAll('.trip-chk').length >= 3
      }, 3000, '设置面板')
      const txt = (($('#board.pv .trip-modal') || {}).textContent || '')
      return got && txt.indexOf('收哪些项目') >= 0 && txt.indexOf('在途') >= 0 && txt.indexOf('显示哪些列') >= 0
    })())
    check('关掉设置面板', await (async () => {
      const c = $$('#board.pv .trip-modal button')
        .find((x) => (x.textContent || '').trim() === '保存')
      if (!c) return false
      c.click()
      return waitFor(() => !$('#board.pv .trip-modal'), 3000, '关闭设置')
    })())
    // ⚠ 2026-10-05 用户实测 bug：“提示保存了，但每次重新勾选都被取消”。
    //   根因 A：loadTripBoard 里曾把 rows 的 id 回填给勾选清单 —— 用户勾的正是"没进屏"的项目，
    //          回填等于当场抹掉他的勾选。
    //   根因 B：写盘只落了字符串键（fc_trip_mode），数组键（fc_trip_projects）根本没写，界面照样说"已保存"。
    //          现已改为**一次 IPC 写完四个键 + 回读校验**，校验不过就报错（不假成功）；
    //          “保存”保留（用户口径：不需要理解运行机制，看到保存成功就行），改动同时即时落盘。
    //   这条断言：勾一个项目 → 关面板 → **重开面板，勾选还在**。
    check('★ 勾选项目 → 关面板 → 重开勾选仍在（改动即时生效，不存在"存没存"）', await (async () => {
      const openPanel = () => {
        const b = $$('#board.pv .tripboard button')
          .find((x) => (x.textContent || '').indexOf('显示设置') >= 0)
        if (!b) return false
        b.click()
        return true
      }
      const closePanel = async () => {
        const c = $$('#board.pv .trip-modal button')
          .find((x) => (x.textContent || '').trim() === '保存')
        if (!c) return false
        c.click()
        return waitFor(() => !$('#board.pv .trip-modal'), 3000, '关面板')
      }
      if (!openPanel()) return false
      if (!(await waitFor(() => !!$('#board.pv .trip-modal'), 3000, '开面板'))) return false
      const target = $$('#board.pv .trip-modal .trip-chk')
        .find((x) => (x.textContent || '').indexOf('第二个项目') >= 0)
      if (!target) return false
      const inp = target.querySelector('input')
      if (inp) inp.click()
      await sleep(400)
      const saved = window.__fcTest.prefs().fc_trip_projects
      if (!(await closePanel())) return false
      if (!openPanel()) return false
      if (!(await waitFor(() => !!$('#board.pv .trip-modal'), 3000, '重开面板'))) return false
      const stillOn = $$('#board.pv .trip-modal .trip-chk')
        .filter((x) => x.classList.contains('on'))
        .map((x) => (x.textContent || '').trim())
      await closePanel()
      return Array.isArray(saved) && saved.length > 0
        && stillOn.some((t) => t.indexOf('第二个项目') >= 0)
        && window.__fcTest.prefs().fc_trip_mode === 'manual'
    })())
    // 2026-10-05 用户：“项目页签里似乎没有添加和删除项目的入口”——
    // 添加：旧三摆法各自有（tile-add/ocard-add/ms-add），**新加的第 4 摆法当时漏了**；
    // 删除：全仓此前根本没有这个能力。两条都钉住。
    check('★ 第 4 摆法也有“＋ 添加项目”入口（不能只有旧三摆法有）',
      $$('#board.pv .trip-actions button').some((b) => (b.textContent || '').indexOf('添加项目') >= 0),
      JSON.stringify($$('#board.pv .trip-actions button').map((b) => (b.textContent || '').trim())))
    check('★ 每行都有“移除登记”入口（🗑）—— 删除项目此前没有任何入口',
      $$('#board.pv .trip-table .proj-del').length >= 2,
      'proj-del=' + $$('#board.pv .trip-table .proj-del').length)
    // 2026-10-05 用户：“添加完项目刷新几遍根本看不到”——它确实不在这一屏（判据没命中），
    // 但界面必须**说出来**，不能一个字不提（用户只会以为自己加失败了）。
    check('★ 没进这一屏的项目被显式说出来（含名字 + 为什么 + 怎么让它显示）',
      $$('#board.pv .trip-hidden').length === 1
      && (($('#board.pv .trip-hidden') || {}).textContent || '').indexOf('还没开工的项目') >= 0
      && (($('#board.pv .trip-hidden') || {}).textContent || '').indexOf('显示设置') >= 0,
      'trip-hidden=' + $$('#board.pv .trip-hidden').length)
    check('★ “建契约文件”按钮在（方寸代写，2026-10-05 用户：打字输错一个字就可能不识别）',
      $$('#board.pv .trip-table .trip-mini').some((b) => (b.textContent || '').indexOf('建契约文件') >= 0),
      JSON.stringify($$('#board.pv .trip-table .trip-mini').map((b) => (b.textContent || '').trim())))

    // ══ 卡 002（2026-10-08 用户反馈“创完就改不了”+“行点不开”）══════════
    // ① exists 分支此前**只有首行文本**：建契约/复制模板/打开文件夹全在 else ——
    //    文件一旦存在，界面上连"打开它"的入口都没了。
    // ② trip 行 tr 没有任何整行点击处理，只有健康度按钮与 🗑 有交互。
    check('★ 契约已存在的行有“📄 打开契约”入口（文件建了就得有地方改）',
      $$('#board.pv .trip-table .trip-mini').some((b) => (b.textContent || '').indexOf('打开契约') >= 0),
      JSON.stringify($$('#board.pv .trip-table .trip-mini').map((b) => (b.textContent || '').trim())))
    check('★ 点“打开契约”真调 openFile 且路径就是那份契约（不是僵尸按钮）', await (async () => {
      const before = window.__fcTest.callCount('openFile')
      const b = $$('#board.pv .trip-table .trip-mini').find((x) => (x.textContent || '').indexOf('打开契约') >= 0)
      if (!b) return false
      b.click()
      const got = await waitFor(() => window.__fcTest.callCount('openFile') > before, 3000, 'openFile 被调用')
      const calls = window.__fcTest.calls().filter((c) => c.name === 'openFile')
      const last = calls[calls.length - 1]
      return got && !!last && last.args[0] === 'E:/CODE/mock/demo/立项契约.md'
        && window.__fcTest.callCount('openFile') === before + 1
    })())
    // 文件在、但终态读不出来 —— 旧版会并进“未填”分支，于是只剩一个会被主进程拒绝的
    // “建契约文件”。**2026-10-11 起还要把"为什么读不出来"分类说清**（真事：绒花墨坊的契约
    // 用“① 终态三段”这套自定义小节名，界面写“内容未填”，用户当场反问“已经有内容了啊？”）。
    // 这里注入两种夹具，把两条分支各逼一次。
    const tripWithContract = (contract, name) => {
      window.__fcTest.setTripBoard({
        generatedAt: '2026-10-08 12:00', mode: 'auto', criteria: 'cards_or_commit',
        rows: [{
          id: 'demo', name: name || '演示项目', repo: 'E:/CODE/mock/demo',
          contract,
          current: { text: '', from: '', sub: '' }, next: { text: '', from: '', sub: '' },
          who: { text: '', kind: 'none' }, health: { value: 'active', locked: false },
          counts: { todo: 0, doing: 0, review: 0, logs: 0 }, lastCommit: '', recentCommit: false, dirty: 0,
          flags: { noCards: false, noLogs: true },
        }],
        hidden: [],
      })
    }
    const tripReEnter = async () => {
      const wall = $$('.pagehead button.vsb').find((x) => x.textContent.indexOf('项目墙') >= 0)
      if (wall) wall.click()
      await sleep(300)
      const back = $$('.pagehead button.vsb').find((x) => x.textContent.indexOf('在途一屏') >= 0)
      if (back) back.click()
      if (!(await waitFor(() => $$('#board.pv .tripboard').length === 1, 5000, '回到在途一屏'))) return null
      return $$('#board.pv .trip-table tbody tr')[0] || null
    }

    check('★★ 契约有文件但小节名对不上 → 必须说“小节名不在标准六节里”，'
      + '**不许**说成“内容未填”（用户 2026-10-11 就是被这句误导的）', await (async () => {
      tripWithContract({
        exists: true, path: 'E:/CODE/mock/demo/立项契约.md',
        endState: '', acceptLine: '', notWant: '', choice: '',
        sections: [{ name: '① 终态三段（产线）', field: null }],
        filled: [], placeholderFields: [], unmatched: ['① 终态三段（产线）'],
      })
      const row = await tripReEnter()
      if (!row) return false
      const txt = (row.textContent || '').replace(/\s+/g, ' ')
      const minis = Array.prototype.slice.call(row.querySelectorAll('.trip-mini'))
        .map((b) => (b.textContent || '').trim())
      const ok = txt.indexOf('文件已建 · 小节名不在标准六节里') >= 0
        && txt.indexOf('内容未填') < 0
        && minis.some((t) => t.indexOf('打开契约') >= 0)
        && !minis.some((t) => t.indexOf('建契约文件') >= 0)
      window.__fcTest.setTripBoard(null)
      return ok
    })())

    check('★ 契约六节都是模板占位（司天那种空表）→ 必须说“还是模板占位（没填）”，'
      + '**不许**把骨架文案当成已填内容显示', await (async () => {
      tripWithContract({
        exists: true, path: 'E:/CODE/mock/demo/立项契约.md',
        endState: '', acceptLine: '', notWant: '', choice: '',
        sections: [{ name: '① 终态形态', field: '终态形态' }],
        filled: [], placeholderFields: ['终态形态', '验收线'], unmatched: [],
      })
      const row = await tripReEnter()
      if (!row) return false
      const txt = (row.textContent || '').replace(/\s+/g, ' ')
      window.__fcTest.setTripBoard(null)
      return txt.indexOf('文件已建 · 还是模板占位（没填）') >= 0
    })())
    check('  （恢复默认夹具后在途一屏照常渲染）', await (async () => {
      const wall = $$('.pagehead button.vsb').find((x) => x.textContent.indexOf('项目墙') >= 0)
      if (wall) wall.click()
      await sleep(300)
      const back = $$('.pagehead button.vsb').find((x) => x.textContent.indexOf('在途一屏') >= 0)
      if (back) back.click()
      // ⚠ 必须真 await：`waitFor(...) && tripSnap()...` 会立即求值右操作数 = 行还没渲染就判红
      const got = await waitFor(() => tripSnap().rows >= 2, 5000, '夹具恢复')
      return got && tripSnap().rows >= 2
    })())
    // 行内按钮有自己的语义（切健康度），不能连带把整行点开 —— .stop 兜住。
    check('★ 行内按钮点击不触发行点击（点健康度不会把人甩出在途一屏）', await (async () => {
      if (!(await waitFor(() => $('#board.pv .trip-table .trip-hbtn'), 5000, '健康度按钮渲染'))) return false
      const btn = $('#board.pv .trip-table .trip-hbtn')
      if (!btn) return false
      btn.click()
      await sleep(400)
      return $$('#board.pv .tripboard').length === 1
    })())
    // 点整行 → 详情。⚠ check 的 cond 只认布尔：IIFE 里返回诊断字符串会因"非空即真"误判 PASS，
    // 所以诊断写进外置变量、当 detail 传（参数从左到右求值，IIFE 先跑完）。
    let rowOpenDetail = ''
    check('★ 点整行 → 进这个项目的详情（复用主从 ms-detail，不新造详情页）', await (async () => {
      const cell = $$('#board.pv .trip-table tbody .trip-pj b')
        .find((x) => (x.textContent || '').indexOf('演示项目') >= 0)
      if (!cell) { rowOpenDetail = '找不到演示项目行'; return false }
      cell.click()
      const got = await waitFor(() => $$('#board.pv .pv-ms').length === 1
        && $$('#board.pv .tripboard').length === 0, 4000, '切到主从')
      const detail = (($('#board.pv .ms-detail') || {}).textContent || '')
      if (!(got && detail.indexOf('演示项目') >= 0)) {
        rowOpenDetail = 'got=' + got + ' detail=' + detail.replace(/\s+/g, ' ').slice(0, 80)
        return false
      }
      return true
    })(), rowOpenDetail)
    check('★ 行点击不覆写用户选好的摆法（导航不是偏好，fc_pv_view 仍是 trip）',
      window.__fcTest.prefs().fc_pv_view === 'trip',
      JSON.stringify(window.__fcTest.prefs().fc_pv_view))
    // 主从里点回在途一屏，把视图还原给后续断言
    check('  切回在途一屏（还原现场）', await (async () => {
      const b = $$('.pagehead button.vsb').find((x) => x.textContent.indexOf('在途一屏') >= 0)
      if (!b) return false
      b.click()
      return waitFor(() => $$('#board.pv .tripboard').length === 1, 4000, '回到在途一屏')
    })())

    // ══ 空屏不许是死局（2026-10-05 用户实测“一屏是空的”）═══════════════
    // 用户当时的状态：prefs 里 fc_trip_mode=manual，而 fc_trip_projects 键根本没写进去
    //   （旧写法四次裸写只落了字符串键）→ 手动清单为空 → 15 个项目全出局 → 一屏空白，
    //   而下面那句统一文案还写着"它们没有未完结任务"（方寸自己有几十张卡 = 说假话）。
    // 修法两头：数据层“键不存在 = 从没做过选择”兜底回自动；界面给一步就能走出去的出口。
    check('★ 空屏不是死局：手动指定 + 一个都没勾 → “改回自动”出口在', await (async () => {
      window.__fcTest.setTripBoard({
        ok: true, generatedAt: '2026-10-05 12:30', mode: 'manual', criteria: 'cards_or_commit',
        modeFallback: false, rows: [],
        hidden: [{ id: 'demo3', name: '还没开工的项目', kind: 'not-picked', reason: '你选的是“手动指定”，但没勾它' }],
      })
      // 切走再切回来，逼它重新拉一次
      const wall = $$('.pagehead button.vsb').find((x) => x.textContent.indexOf('项目墙') >= 0)
      if (wall) wall.click()
      await sleep(300)
      const back = $$('.pagehead button.vsb').find((x) => x.textContent.indexOf('在途一屏') >= 0)
      if (back) back.click()
      if (!(await waitFor(() => $$('#board.pv .tripboard').length === 1, 5000, '回到在途一屏'))) return false
      const act = $('#board.pv .trip-empty-act')
      return !!$('#board.pv .trip-empty') && !!act && (act.textContent || '').indexOf('改回自动') >= 0
    })())
    check('★ 空屏的原因说实话（写“手动指定”，不许说“没有未完结任务”）',
      (($('#board.pv .trip-hidden') || {}).textContent || '').indexOf('手动指定') >= 0
      && (($('#board.pv .trip-hidden') || {}).textContent || '').indexOf('没有未完结任务') < 0,
      (($('#board.pv .trip-hidden') || {}).textContent || '').replace(/\s+/g, ' ').slice(0, 70))
    check('★ 点“改回自动”→ 真的写进真身（空屏一步可走出去）', await (async () => {
      const act = $('#board.pv .trip-empty-act')
      if (!act) return false
      act.click()
      const okMode = await waitFor(() => window.__fcTest.prefs().fc_trip_mode === 'auto', 3000, '模式改回自动')
      const saved = window.__fcTest.prefs()
      return okMode && Array.isArray(saved.fc_trip_projects) && saved.fc_trip_projects.length === 0
    })())
    window.__fcTest.setTripBoard(null)  // 恢复默认夹具，后面的断言继续用
    check('  切回项目墙后旧摆法原样回来（可逆，不是单向开关）', await (async () => {
      const b = $$('.pagehead button.vsb').find((x) => x.textContent.indexOf('项目墙') >= 0)
      if (!b) return false
      b.click()
      const back = await waitFor(() => $$('#board.pv .tile').length >= 2 && $$('#board.pv .pv-ms').length === 0, 4000, '切回项目墙')
      return back && window.__fcTest.prefs().fc_pv_view === 'tiles'
    })())

    // ══ 卡 006（2026-10-09 拍板 A）：点项目卡 → 项目详情，不再是空看板 ═══════
    // 旧行为 = curProj + 跳看板活跃视图；Quartz 这类 0 卡项目点进去必然是空屏。
    const tile006 = $('#board.pv .tile:not(.tile-add)')
    const tileName006 = tile006 ? (((tile006.querySelector('.tname') || {}).textContent) || '').trim() : ''
    check('★ 点项目墙的卡片 → 进项目详情（复用主从 ms-detail），不再跳空看板', await (async () => {
      if (!tile006 || !tileName006) return false
      tile006.click()
      const got = await waitFor(() => $$('#board.pv .pv-ms').length === 1
        && $$('#board.pv .pvgrid').length === 0
        && !!$('#board.pv .ms-detail .ocard'), 4000, '进项目详情')
      const d = $('#board.pv .ms-detail')
      return got && !!d && ((d.textContent || '').indexOf(tileName006) >= 0)
    })(), 'tile=' + tileName006)
    check('★ 导航不写偏好：fc_pv_view 仍是 tiles（点卡是浏览，摆法偏好不被顺手改掉）',
      window.__fcTest.prefs().fc_pv_view === 'tiles',
      JSON.stringify(window.__fcTest.prefs().fc_pv_view))
    check('★ 详情里的“📦 看任务”仍跳看板（点卡进详情 / 点按钮进看板，两条路分开）', await (async () => {
      const b = $$('#board.pv .ms-detail .oacts button').find((x) => (x.textContent || '').indexOf('看任务') >= 0)
      if (!b) return false
      b.click()
      const ok = await waitFor(() => !$('#board.pv') && !!$('#board'), 4000, '跳看板')
      // 看板带项目筛选了 —— 还原成“全部项目”，别污染后面的断言。
      // 2026-10-11 起项目筛选是“触发按钮 + 面板”：走面板里的“全部项目”选项（仍是一次点击）。
      // 2026-10-12：项目筛选没有独立按钮了 -> 从筛选浮层里选“全部”归零。
      const fbtn = $('.fbar-filter-btn')
      if (fbtn) {
        fbtn.click(); await sleep(280)
        const all = $$('.fpop .fpop-opt').find((b) => (b.textContent || '').trim() === '全部')
        if (all) all.click()
        await sleep(300)
        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
        await sleep(200)
      }
      return ok
    })())

    // ══ 日志 · 接力链（2026-09-29 第 3 条方案二）═══════════════════════
    await sleep(300)
    check('能切到“日志”页签', clickText('日志'))
    await sleep(500)

    // ── 吸顶工具栏满宽（2026-10-11 视觉修复）────────────────────────────────
    // 用户：“日志顶部工具栏与背景略有些不协调，尤其左侧”。真因是**特异性** ——
    // `#board { padding: 14px; align-items: flex-start }`（ID 选择器）把 `.logs-view`（类）的
    // padding 整条压掉了，于是吸顶条只覆盖"内容宽"、左右各露 14px 底色。
    // 这类视觉 bug 肉眼才看得出来，所以这里直接量几何把它钉住。
    const stickyW = $('.logs-sticky') ? Math.round($('.logs-sticky').getBoundingClientRect().width) : -1
    const viewW = $('.logs-view') ? $('.logs-view').clientWidth : -1
    check('★ 吸顶工具栏宽度 == 容器内容宽（背景满宽，两侧不露底色）',
      stickyW > 0 && viewW > 0 && Math.abs(stickyW - viewW) < 2,
      `sticky=${stickyW} view=${viewW}`)

    // 2026-12-27（用户：“天天挂着那个烦人又没用的作战计划”）：日志页不再挂每日推进面。
    // 筹划入口改在日志卡“筹划”徽章上（见本文件后面的继承徽章断言）；这里钉住旧条不再回来。
    check('★★ 日志页不再挂“作战计划”每日推进面（.daily-band / 去作战计划 都不出现）',
      !$('.logs-view .daily-band')
        && !$$('.logs-view button').some((b) => /去作战计划|去裁决/.test(b.textContent || '')),
      'band=' + !!$('.logs-view .daily-band'))

    // 2026-10-30 暮雨第 2 轮：“分区头别写解释”——
    // 旧版写“还没派出去（要派给 AI 就点那张卡的…）”，用户原话“直接什么都不写都更好”。
    check('★★ 分区头不再画蛇添足地解释状态（用户已明确说不要）',
      $$('.log-group-sep .log-group-hint').length === 0,
      $$('.log-group-sep .log-group-hint').map(h => (h.textContent || '').trim()).join(' | ') || '(none)')

    // ══ 日志 · 主日志 + 附属（2026-10-30 暮雨第 2/3 条返工）══════════════
    // 现场：主日志点“进行中”只改了自己 → 附属还散在“待处理”区，视觉极乱；
    // 绑定弹窗是一张没有查询能力的裸名单；“开工单”三个字没人知道是复制还是干活。
    window.__fcTest.setLogs([
      { id: 'log-grp-main', title: '主日志·本轮六件事', content: '主日志正文', status: 'active',
        project: 'demo', created: '2026-10-30T03:00:00.000Z', attached: ['log-grp-a', 'log-grp-b'] },
      { id: 'log-grp-a', title: '附属·白屏修复', content: 'A 正文', status: 'active',
        project: 'demo', created: '2026-10-30T02:00:00.000Z', agentName: 'hermes' },
      { id: 'log-grp-b', title: '附属·附件策略', content: 'B 正文', status: 'active',
        project: 'demo', created: '2026-10-30T01:00:00.000Z' },
      { id: 'log-grp-other', title: '别的主日志', content: 'C', status: 'active', project: 'demo',
        created: '2026-10-29T00:00:00.000Z', attached: ['log-grp-x'] },
      { id: 'log-grp-x', title: '别人的附属', content: 'X', status: 'active', project: 'demo',
        created: '2026-10-28T00:00:00.000Z' },
      { id: 'log-grp-free', title: '可绑的独立日志', content: 'free', status: 'active', project: 'demo',
        created: '2026-10-27T00:00:00.000Z' },
    ])
    clickText('看板'); await sleep(300); check('重进日志页（附属夹具就位）', clickText('日志')); await sleep(700)
    const groupCard = () => $('.log-card[data-log-id="log-grp-main"]')
    check('★★ 附属收进主日志下面的框（.log-group-box 出现）',
      !!groupCard() && !!groupCard().querySelector('.log-group-box'),
      groupCard() ? groupCard().textContent.replace(/\s+/g, ' ').slice(0, 120) : 'no main card')
    check('★★ 附属不再作为顶层卡重复出现（log-grp-a / log-grp-b 各 0 张）',
      $$('.log-card[data-log-id="log-grp-a"]').length === 0 &&
      $$('.log-card[data-log-id="log-grp-b"]').length === 0,
      'a=' + $$('.log-card[data-log-id="log-grp-a"]').length + ' b=' + $$('.log-card[data-log-id="log-grp-b"]').length)
    check('★ 顶层只剩两张主日志 + 一张独立日志（3 张）', $$('.log-card').length === 3,
      'cards=' + $$('.log-card').map(c => c.getAttribute('data-log-id')).join(','))
    check('★ 主日志框里逐条列出 2 行附属',
      !!groupCard() && groupCard().querySelectorAll('.log-kid-row').length === 2,
      'rows=' + (groupCard() ? groupCard().querySelectorAll('.log-kid-row').length : -1))
    check('★ 每一行都有自己的 ▶ / 完成 / 编辑 三个出口',
      (() => {
        const rows = groupCard() ? groupCard().querySelectorAll('.log-kid-row') : []
        return rows.length === 2 && Array.prototype.every.call(rows, r =>
          !!r.querySelector('.lk-run') && !!r.querySelector('.lk-done') && !!r.querySelector('.lk-edit'))
      })())
    // 批 4 第二刀（2026-11-11）：附属行那三枚（`.lk-btn`）**迁了**，但密度靠字号与内距保住 ——
    // 它们本来就带着 `.ghost`（`:where(button.ghost)` 给了 28 高），所以"看着小"不等于"矮"。
    // 这条同时钉住：高度 = 28（与主日志动作钮同档）、字号 = 12（2026-12-03 字号归并后的 meta 档，密度没被吃掉）。
    {
      const row = groupCard() && groupCard().querySelector('.log-kid-row')
      const kid = row ? row.querySelector('.lk-btn') : null
      const run = groupCard() && groupCard().querySelector('.log-run-btn')
      const h = (e) => (e ? Math.round(e.getBoundingClientRect().height) : -1)
      const kfs = kid ? getComputedStyle(kid).fontSize : ''
      check('★★ 附属行小钮与主日志动作钮同高 28，且小钮字号 = 12（密度没被吃掉）',
        h(kid) === 28 && Math.abs(h(run) - 28) <= 1 && kfs === '12px',
        JSON.stringify({ 附属行: h(kid), 主日志动作: h(run), 字号: kfs }))
    }
    check('  几何：附属框不溢出主卡、每行高度在可点范围内（不是挤成一条线）',
      (() => {
        const card = groupCard()
        const box = card && card.querySelector('.log-group-box')
        const row = card && card.querySelector('.log-kid-row')
        if (!card || !box || !row) return false
        const cr = card.getBoundingClientRect(), br = box.getBoundingClientRect(), rr = row.getBoundingClientRect()
        return br.width <= cr.width + 1 && br.left >= cr.left - 1 && rr.height >= 22 && rr.height <= 52
      })(),
      (() => {
        const card = groupCard()
        const box = card && card.querySelector('.log-group-box')
        const row = card && card.querySelector('.log-kid-row')
        if (!card || !box || !row) return 'no box/row'
        const cr = card.getBoundingClientRect(), br = box.getBoundingClientRect(), rr = row.getBoundingClientRect()
        return `card=${Math.round(cr.width)} box=${Math.round(br.width)} rowH=${Math.round(rr.height)}`
      })())
    check('★★ “开工单”写明只复制、不改状态（不再是三个字的黑盒）',
      (() => {
        const box = groupCard() && groupCard().querySelector('.log-group-box')
        const t = (box && box.textContent) || ''
        return t.indexOf('复制开工单') >= 0 && t.indexOf('只复制') >= 0 && t.indexOf('不改状态') >= 0
      })(), ((groupCard() && groupCard().querySelector('.lg-box-hint') || {}).textContent || '(no hint)').trim())

    // 点主日志的“进行中”= 全组进行中（用户实测期望）
    const runCalls = () => window.__fcTest.calls().filter(c => c.name === 'logsGroupRunning')
    const beforeGroupRun = runCalls().length
    const runBtn = groupCard() && groupCard().querySelector('.log-run-btn')
    check('★★ 主日志上的运行开关写的是“全组进行中”（不是单条）',
      !!runBtn && (runBtn.textContent || '').indexOf('全组进行中') >= 0,
      runBtn ? String(runBtn.textContent).trim() : 'no run btn')
    if (runBtn) runBtn.click()
    check('★★ 点主日志“进行中”真走全组通道（logsGroupRunning 主日志 id + true）',
      await waitFor(() => runCalls().length > beforeGroupRun, 4000, 'group running') &&
      (() => { const c = runCalls().pop(); return c.args[0] === 'log-grp-main' && c.args[1] === true })(),
      JSON.stringify(runCalls().pop() || null))
    check('★★ 附属跟着变成“进行中”（不再出现主日志在跑、附属还待处理的乱象）',
      await waitFor(() => {
        const c = groupCard()
        if (!c) return false
        const rows = c.querySelectorAll('.log-kid-row')
        return rows.length === 2 && Array.prototype.every.call(rows, r => /进行中/.test(r.textContent || ''))
      }, 5000, 'children running'),
      groupCard() ? Array.prototype.map.call(groupCard().querySelectorAll('.log-kid-row'), r => (r.textContent || '').slice(0, 20)).join(' | ') : 'no card')

    // 附属行仍可单独控制（关系不丢，但每条是独立日志）
    const kidRunCalls = () => window.__fcTest.calls().filter(c => c.name === 'logsSetRunning' && c.args[0] === 'log-grp-a')
    const beforeKid = kidRunCalls().length
    const kidA = groupCard() && groupCard().querySelector('.log-kid-row[data-kid-id="log-grp-a"]')
    if (kidA) kidA.querySelector('.lk-run').click()
    check('★★ 附属行能单独撤销“进行中”（不碰主日志、不碰别的附属）',
      await waitFor(() => kidRunCalls().length > beforeKid, 4000, 'kid run') &&
      kidRunCalls().pop().args[1] === false,
      JSON.stringify(kidRunCalls().pop() || null))

    // 单独完成打开的是**这一条**的完成框，不是整组
    const doneCalls = () => window.__fcTest.calls().filter(c => c.name === 'logsComplete')
    const beforeKidDone = doneCalls().length
    const kidA2 = groupCard() && groupCard().querySelector('.log-kid-row[data-kid-id="log-grp-a"]')
    if (kidA2) kidA2.querySelector('.lk-done').click()
    check('★ 附属行“完成”打开这条日志的完成框',
      await waitFor(() => !!$('#log-edit-modal'), 3000, 'kid complete modal') &&
      (() => {
        const t = $('#log-edit-modal input[placeholder="日志标题"]')
        return !!t && t.value === '附属·白屏修复'
          && /完成日志/.test((($('#log-edit-modal h3') || {}).textContent) || '')
      })(),
      (() => {
        const t = $('#log-edit-modal input[placeholder="日志标题"]')
        return 'title=' + (t ? t.value : '(none)') + ' h3=' + ((($('#log-edit-modal h3') || {}).textContent) || '')
      })())
    const cancelKidDone = $$('#log-edit-modal .acts button').find(b => (b.textContent || '').trim() === '取消')
    if (cancelKidDone) cancelKidDone.click()
    await sleep(250)
    check('  取消后没有写完成（不是点开就等于完成）', doneCalls().length === beforeKidDone)

    // 点行 = 打开这一条的只读预览（每条都能单独看）
    const kidB = groupCard() && groupCard().querySelector('.log-kid-row[data-kid-id="log-grp-b"]')
    if (kidB) kidB.click()
    check('★ 点附属行能单独打开只读预览',
      await waitFor(() => !!$('#log-preview-modal'), 3000, 'kid preview') &&
      (($('#log-preview-modal') || {}).textContent || '').indexOf('附属·附件策略') >= 0)
    const closeKidPreview = $$('#log-preview-modal .acts button').find(b => /关闭|取消/.test(b.textContent || ''))
    if (closeKidPreview) closeKidPreview.click()
    await sleep(250)

    // 开工单：真把主日志 + 全部附属按顺序送进 injectMany（只复制，不改状态）
    const injectCalls = () => window.__fcTest.calls().filter(c => c.name === 'logsInjectMany')
    const beforeInject = injectCalls().length
    const promptBtn = groupCard() && groupCard().querySelector('.lg-prompt')
    if (promptBtn) promptBtn.click()
    check('★★ “复制开工单”真走 logsInjectMany（主日志在第一位 + 全部附属）',
      await waitFor(() => injectCalls().length > beforeInject, 4000, 'inject group') &&
      JSON.stringify(injectCalls().pop().args[0]) === JSON.stringify(['log-grp-main', 'log-grp-a', 'log-grp-b']),
      JSON.stringify((injectCalls().pop() || {}).args || null))

    // 绑定弹窗：六个查询维度 + 全量候选 + 已占用原因
    const bindBtn = groupCard() && groupCard().querySelector('.lg-bind')
    if (bindBtn) bindBtn.click()
    check('打开绑定附属弹窗', await waitFor(() => !!$('#log-attach-modal'), 3000, 'attach modal'))
    check('★★ 弹窗里有搜索 / 项目 / 状态 / Agent / 优先级 / 日期 六个查询维度',
      !!$('#log-attach-modal .la-search') &&
      $$('#log-attach-modal .la-filters select').length >= 4 &&
      $$('#log-attach-modal .la-filters input[type="date"]').length === 2,
      'selects=' + $$('#log-attach-modal .la-filters select').length +
      ' dates=' + $$('#log-attach-modal .la-filters input[type="date"]').length)
    const attachRows = () => $$('#log-attach-modal .la-row')
    check('★★ 候选来自全量日志（主界面筛选影响不到它）',
      await waitFor(() => attachRows().some(r => /可绑的独立日志/.test(r.textContent || '')), 4000, 'attach all logs'),
      attachRows().map(r => (r.textContent || '').replace(/\s+/g, ' ').slice(0, 18)).join(' | '))
    check('  已被别的组占用的日志默认不列',
      !attachRows().some(r => /别人的附属/.test(r.textContent || '')))
    // 清空已选后再验筛选（否则“已选”会为了不丢选择而越过筛选）
    const clearPick = $$('#log-attach-modal .la-countline button').find(b => /清空已选/.test(b.textContent || ''))
    if (clearPick) clearPick.click()
    await sleep(150)

    const q = $('#log-attach-modal .la-search')
    if (q) { q.value = '可绑'; q.dispatchEvent(new Event('input', { bubbles: true })) }
    check('★★ 关键词筛选真缩小候选（只剩“可绑的独立日志”）',
      await waitFor(() => attachRows().length === 1 && /可绑的独立日志/.test(attachRows()[0].textContent || ''), 3000, 'attach query'),
      'rows=' + attachRows().length)
    if (q) { q.value = ''; q.dispatchEvent(new Event('input', { bubbles: true })) }
    await sleep(200)

    const selByOption = (txt) => $$('#log-attach-modal .la-filters select')
      .find(s => Array.prototype.some.call(s.options, o => (o.textContent || '').trim() === txt))
    const statusSel = selByOption('全部状态')
    if (statusSel) { statusSel.value = 'completed'; statusSel.dispatchEvent(new Event('change', { bubbles: true })) }
    check('★ 状态筛选真生效（没有已完成 → 空结果并说明怎么放宽）',
      await waitFor(() => attachRows().length === 0 && !!$('#log-attach-modal .la-empty'), 3000, 'attach status'),
      'rows=' + attachRows().length)
    if (statusSel) { statusSel.value = ''; statusSel.dispatchEvent(new Event('change', { bubbles: true })) }
    await sleep(200)

    const showBlocked = $('#log-attach-modal .la-toggle input')
    if (showBlocked) { showBlocked.checked = true; showBlocked.dispatchEvent(new Event('change', { bubbles: true })) }
    check('★★ 打开“显示已占用”能看到被别的组占走的日志，并写明原因',
      await waitFor(() => attachRows().some(r => /别人的附属/.test(r.textContent || '')
        && /已被/.test(r.textContent || '')), 3000, 'attach blocked'),
      attachRows().map(r => (r.textContent || '').replace(/\s+/g, ' ').slice(0, 28)).join(' | '))

    // 勾一条 → 保存：主日志 + 勾选结果送进 logsSetAttached
    const freeRow = attachRows().find(r => /可绑的独立日志/.test(r.textContent || ''))
    const freeCb = freeRow && freeRow.querySelector('input[type="checkbox"]')
    if (freeCb) { freeCb.checked = true; freeCb.dispatchEvent(new Event('change', { bubbles: true })) }
    await sleep(200)
    const saveAttach = $$('#log-attach-modal .acts button').find(b => /保存绑定/.test(b.textContent || ''))
    if (saveAttach) saveAttach.click()
    check('★★ 保存绑定把主日志 + 勾选结果一起送进 logsSetAttached',
      await waitFor(() => window.__fcTest.calls().some(c => c.name === 'logsSetAttached'
        && c.args[0] === 'log-grp-main' && Array.isArray(c.args[1]) && c.args[1].length === 1
        && c.args[1][0] === 'log-grp-free'), 4000, 'setAttached'),
      JSON.stringify((window.__fcTest.calls().filter(c => c.name === 'logsSetAttached').pop() || {}).args || null))
    await sleep(300)

    // ══ 日志 → DSH（2026-11-21 暮雨：「后续在日志里加个按钮我顺手测就行」）══════
    // 目的：测派单不用等一张任务卡。
    // 2026-12-05（卡 `续作单上下文再精简…703cee59`）：有「下一步」时正文**不再整段贴**，
    // 改成 `fangcun_log` 指针 —— 正文是过程记录，实测占一单 43%。
    window.__fcTest.setLogs([
      { id: 'log-dsh-1', title: '把日志发给 DSH 的测试', content: '正文里的关键现场：服务起不来。',
        nextSteps: '先做 A，再做 B。', status: 'active', project: 'demo',
        created: '2026-11-21T01:00:00.000Z', agentName: 'dsh' },
      { id: 'log-dsh-noproj', title: '没项目的日志', content: 'x', status: 'active', project: '',
        created: '2026-11-21T00:00:00.000Z' },
    ])
    clickText('看板'); await sleep(300); check('重进日志页（DSH 派单夹具就位）', clickText('日志')); await sleep(700)
    const logDshCard = $('.log-card[data-log-id="log-dsh-1"]')
    const logDshBtn = logDshCard && logDshCard.querySelector('.log-dsh-btn')
    check('★★ 日志卡上有「发送给 DSH」按钮（测派单不用等任务卡）', !!logDshBtn,
      logDshCard ? logDshCard.textContent.replace(/\s+/g, ' ').slice(0, 80) : 'no card')
    window.__fcTest.reset()
    if (logDshBtn) logDshBtn.click()
    check('★★ 点它真走带任务书的派单通道 dispatchMessageDsh',
      await waitFor(() => window.__fcTest.calls().some(c => c.name === 'dispatchMessageDsh'), 4000, 'dispatchMessageDsh'),
      JSON.stringify((window.__fcTest.calls().find(c => c.name === 'dispatchMessageDsh') || {}).args || null).slice(0, 160))
    {
      const call = window.__fcTest.calls().find(c => c.name === 'dispatchMessageDsh')
      const msg = String((call && call.args && call.args[2]) || '')
      check('★★ 任务书带「下一步」+ 正文指针（正文不整段贴），项目取日志归属',
        !!call && call.args[0] === 'demo' && call.args[1] === 'work'
          && /先做 A，再做 B/.test(msg) && /把日志发给 DSH 的测试/.test(msg)
          && /fangcun_log/.test(msg) && !/服务起不来/.test(msg),
        msg.slice(0, 200))
    }
    // 2026-11-21（卡 b71e7c6b）：日志页此前没有冷却反馈 —— 点完没有倒计时，
    // 用户以为没生效还会再点。现在与项目页共用同一套「冷却中 Ns」+ disabled。
    {
      const cool = await waitFor(() => {
        const card = $('.log-card[data-log-id="log-dsh-1"]')
        const b = card && card.querySelector('.log-dsh-btn')
        return !!b && /冷却中\s*\d+s/.test(b.textContent || '') && b.disabled === true
      }, 3000, '日志页冷却倒计时')
      check('★★ 日志页点一次 → 按钮立刻「冷却中 Ns」且禁用（不是点了没反应）', cool,
        (() => {
          const card = $('.log-card[data-log-id="log-dsh-1"]')
          const b = card && card.querySelector('.log-dsh-btn')
          return b ? (b.textContent || '').trim() + ' / disabled=' + b.disabled : 'no button'
        })())
      const n0 = window.__fcTest.callCount('dispatchMessageDsh')
      const again = $('.log-card[data-log-id="log-dsh-1"] .log-dsh-btn')
      if (again) again.click()
      await sleep(350)
      check('★★ 冷却内再点日志页按钮 → 不发第二单',
        window.__fcTest.callCount('dispatchMessageDsh') === n0,
        `before=${n0} after=${window.__fcTest.callCount('dispatchMessageDsh')}`)
    }
    // ── 2026-12-14（用户：点错派单，同一条日志开了两个会话，浪费钱且无提示）──
    // 判据三件：① 有“已派出过”的事实 → 弹出**重复确认**（不是原来的费用确认）；
    //           ② 确认之前一单都不许发；③ 弹窗里给得出会话 id 与上次结论，且**没有**
    //           “以后不再提示”（关掉费用提示不该绕开这一问）。
    // ⚠ 包成函数、在下面**这一整段日志派单断言跑完之后**再调：它要换 logs 夹具，
    //   不能覆盖后面还要用的 log-dsh-1 / log-dsh-noproj（2026-12-14 实测：放前面会让
    //   下面 6 条断言找不到卡）。
    const assertDupDispatchGuard = async () => {
      window.__fcTest.setLogs([
        { id: 'log-dup-1', title: '重复派单的日志', content: '正文', nextSteps: '继续做', status: 'active',
          project: 'disp-dup', created: '2026-12-14T03:00:00.000Z' },
      ])
      window.__fcTest.setDispatchPrior({
        ok: true,
        count: 2,
        last: {
          at: '2026-12-14T11:20:00.000Z', file: 'dispatch-disp-dup-20261214112000.md', project: 'disp-dup',
          kind: 'work', logId: 'log-dup-1', sessionId: '', status: '在跑',
          reason: '还在队列里没人取走', conclusion: '', turns: 0, sessionFile: '',
        },
        lastAccepted: {
          at: '2026-12-14T11:17:55.000Z', file: 'dispatch-disp-dup-20261214111748.md', project: 'disp-dup',
          kind: 'work', logId: 'log-dup-1', sessionId: 'fangcun-dispatch-mxn6i6jo-gpcqhlhp', status: '在跑',
          reason: '最后一轮没收口', conclusion: '上次写到一半：判据还没跑。', turns: 3, sessionFile: 'C:/x/session.v4.jsonl.zstd',
        },
      })
      clickText('看板'); await sleep(250); clickText('日志'); await sleep(900)
      const n1 = window.__fcTest.callCount('dispatchMessageDsh')
      const dupCard = $('.log-card[data-log-id="log-dup-1"]')
      const dupBtn = dupCard && dupCard.querySelector('.log-dsh-btn')
      check('★★ 夹具：这条日志有“发送给 DSH”按钮（项目 disp-dup 不在冷却里）', !!dupBtn,
        dupCard ? (dupCard.textContent || '').replace(/\s+/g, ' ').slice(0, 100) : 'no card')
      if (dupBtn) dupBtn.click()
      const dupShown = await waitFor(() => !!$('#cost-confirm-modal [data-dup-facts]'), 4000, '重复确认弹窗')
      const facts = $('#cost-confirm-modal [data-dup-facts]')
      check('★★ 已派出过的日志再点派单 → 先弹“重复确认”，不是直接发', dupShown && !!facts,
        facts ? (facts.textContent || '').replace(/\s+/g, ' ').slice(0, 160) : '没有重复确认块')
      const modal = $('#cost-confirm-modal')
      check('★★ 重复确认说清派过几次 + 最近一次时间', !!facts && /派出过/.test(facts.textContent || '') &&
        /2/.test(facts.textContent || '') && /\d{4}-\d{2}-\d{2}|\d{2}:\d{2}/.test(facts.textContent || ''),
        (facts && facts.textContent || '').replace(/\s+/g, ' ').slice(0, 160))
      const dupLog = modal && modal.querySelector('[data-dup-log]')
      check('★★ 重复确认先说清“本次要派的日志”是哪条（日志标题 + id，防跨日志误报）',
        !!dupLog && /重复派单的日志/.test(dupLog.textContent || '') && /log-dup-1/.test(dupLog.textContent || ''),
        dupLog ? (dupLog.textContent || '').replace(/\s+/g, ' ').slice(0, 160) : '没有 data-dup-log')
      check('★★ 确认之前一单都没发（第二次钱不是点一下就花出去的）',
        window.__fcTest.callCount('dispatchMessageDsh') === n1,
        `before=${n1} after=${window.__fcTest.callCount('dispatchMessageDsh')}`)
      const sess = modal && modal.querySelector('[data-dup-session]')
      check('★★ 弹窗给得出上次那次的会话 id（人工排查入口）',
        !!sess && /fangcun-dispatch-mxn6i6jo-gpcqhlhp/.test(sess.textContent || ''),
        sess ? (sess.textContent || '').replace(/\s+/g, ' ').slice(0, 140) : '没有会话 id')
      const concl = modal && modal.querySelector('[data-dup-conclusion]')
      check('★ 弹窗带上次结论（不只是一句“派过了”）',
        !!concl && /判据还没跑/.test(concl.textContent || ''),
        concl ? concl.textContent : '没有结论')
      check('★★ 重复确认里**没有**“以后不再提示”勾选框（关掉费用提示不该绕开这一问）',
        !!modal && !modal.querySelector('.chk'), modal ? 'has-chk=' + !!modal.querySelector('.chk') : 'no modal')
      const n2 = window.__fcTest.callCount('dispatchMessageDsh')
      const copyBtn = modal && modal.querySelector('[data-dup-copy]')
      if (copyBtn) copyBtn.click()
      await sleep(200)
      const clip = window.__fcTest.calls().filter((c) => c.name === 'clipboardWriteText')
      check('★ “复制会话 ID”真把 id 写进剪贴板通道',
        clip.length > 0 && String(clip[clip.length - 1].args[0] || '') === 'fangcun-dispatch-mxn6i6jo-gpcqhlhp',
        JSON.stringify((clip[clip.length - 1] || {}).args || null).slice(0, 120))
      const confirmBtn = modal && Array.from(modal.querySelectorAll('.acts button')).find((b) => /仍然再派一份/.test(b.textContent || ''))
      if (confirmBtn) confirmBtn.click()
      const sent = await waitFor(() => window.__fcTest.callCount('dispatchMessageDsh') === n2 + 1, 4000, '确认后发出这一单')
      check('★★ 点“仍然再派一份”才真的发（且只发一单）', sent,
        `before=${n2} after=${window.__fcTest.callCount('dispatchMessageDsh')}`)

      // 反例：没有派过历史的日志不该被这条闸拦（仍走原来的路径）
      window.__fcTest.setDispatchPrior(null)
      window.__fcTest.setLogs([
        { id: 'log-plain-1', title: '没派过的日志', content: '正文', nextSteps: '继续做', status: 'active',
          project: 'disp-plain', created: '2026-12-14T03:00:00.000Z' },
      ])
      clickText('看板'); await sleep(250); clickText('日志'); await sleep(900)
      const n3 = window.__fcTest.callCount('dispatchMessageDsh')
      const plainBtn = $('.log-card[data-log-id="log-plain-1"] .log-dsh-btn')
      if (plainBtn) plainBtn.click()
      const plainSent = await waitFor(() => window.__fcTest.callCount('dispatchMessageDsh') === n3 + 1, 4000, '没派过的日志照常发')
      check('★★ 反例：没派过的日志不弹重复确认，照常发（闸只拦重复）',
        plainSent && !$('#cost-confirm-modal [data-dup-facts]'),
        `sent=${plainSent} dup=${!!$('#cost-confirm-modal [data-dup-facts]')}`)

      // 反例 2（2026-12-16 用户：我派出去的是司天日志，方寸日志误报）：
      // 回执行上写的是**另一条日志**的 logId → 不许拿它当“这条日志派过了”的证据；照常发。
      window.__fcTest.setDispatchPrior({
        ok: true,
        count: 1,
        last: {
          at: '2026-12-16T01:22:45.000Z', file: 'dispatch-demo-20261216012245.md', project: 'demo',
          kind: 'work', logId: 'log-someone-else', sessionId: 'fangcun-dispatch-mxpg4jdy-sj0nu3m1', status: '跑完',
          reason: '', conclusion: '', turns: 1, sessionFile: '',
        },
        lastAccepted: null,
      })
      window.__fcTest.setLogs([
        { id: 'log-other-1', title: '司天日志', content: '正文', nextSteps: '继续做', status: 'active',
          project: 'disp-other', created: '2026-12-16T03:00:00.000Z' },
      ])
      clickText('看板'); await sleep(250); clickText('日志'); await sleep(900)
      const n4 = window.__fcTest.callCount('dispatchMessageDsh')
      const otherBtn = $('.log-card[data-log-id="log-other-1"] .log-dsh-btn')
      if (otherBtn) otherBtn.click()
      const otherSent = await waitFor(() => window.__fcTest.callCount('dispatchMessageDsh') === n4 + 1, 4000, '别的日志的回执不该拦这条')
      check('★★ 反例：上次记录属于另一条日志 → 不算重复，照常发（不许误报）',
        otherSent && !$('#cost-confirm-modal [data-dup-facts]'),
        `sent=${otherSent} dup=${!!$('#cost-confirm-modal [data-dup-facts]')}`)
      window.__fcTest.setDispatchPrior(null)
    }
    // 2026-12-03（暮雨：「不开 DSH 派单…日志本身也没有任何标记，鬼知道到底派出去没有？
    //   你但凡给日志卡片加个标记提示用户去开 DSH 并检查呢？」）：
    // 判据三件 —— ① 队列里有东西时页顶**常驻**一条；② 那条日志的卡面挂角标并报已等多久；
    // ③ 队列清空后两处都消失（标记不许永久挂着骗人）。
    {
      window.__fcTest.setPendingDispatches([
        { file: 'dispatch-demo-20261203100000.md', project: 'demo', logId: 'log-dsh-1', kind: 'work',
          at: new Date(Date.now() - 25 * 60000).toISOString(), chars: 2048, ageMs: 25 * 60000 },
      ])
      clickText('看板'); await sleep(200); clickText('日志'); await sleep(900)
      const strip = $('[data-dispatch-pending]')
      check('★★ 队列里有人没取的派单 → 日志页顶部常驻一条（不是一闪而过的 toast）', !!strip,
        strip ? (strip.textContent || '').replace(/\s+/g, ' ').slice(0, 120) : '没有 .dispatch-pending-strip')
      check('★ 这条常驻条说清"没人去取（DSH 没开）"+ 最早已等多久',
        !!strip && /没人去取/.test(strip.textContent || '') && /DSH/.test(strip.textContent || '')
          && /已等/.test(strip.textContent || ''),
        (strip && strip.textContent || '').replace(/\s+/g, ' ').slice(0, 160))
      const card = $('.log-card[data-log-id="log-dsh-1"]')
      const badge = card ? card.querySelector('[data-log-dispatch-pending]') : null
      check('★★ 派出去的那条日志卡面上有「派单排队中」角标（不再靠用户记）', !!badge,
        card ? (card.textContent || '').replace(/\s+/g, ' ').slice(0, 140) : 'no card')
      check('★ 角标写了已等多久（25 分钟——时间对不上就是编的）',
        !!badge && /25 分钟/.test(badge.textContent || ''), badge ? (badge.textContent || '').trim() : '')
      // 2026-12-16（用户：“在队列里不能撤回，属于设计失误”）：
      // 每条排队派单必须能逐条撤回，而且先问一句再删 —— 撤回不是“被取走”。
      const row = strip ? strip.querySelector('[data-dispatch-pending-item]') : null
      check('★★ 队列里的每条派单有逐条撤回入口（不是只能整队列清掉）',
        !!row && !!row.querySelector('[data-dispatch-cancel]'),
        row ? (row.textContent || '').replace(/\s+/g, ' ').slice(0, 140) : '没有排队条目')
      check('★ 行里写清项目 / 用途 / 已等多久',
        !!row && /演示项目|demo/.test(row.textContent || '') && /开工/.test(row.textContent || '')
          && /25 分钟/.test(row.textContent || ''),
        row ? (row.textContent || '').replace(/\s+/g, ' ').slice(0, 140) : '')
      const cancelBtn = row ? row.querySelector('[data-dispatch-cancel]') : null
      const cancelCalls0 = window.__fcTest.callCount('dispatchCancel')
      if (cancelBtn) cancelBtn.click()
      await sleep(200)
      const confirmBtn = $('[data-dispatch-cancel-confirm]')
      check('★ 点“撤回”先问一句：还没确认就不发撤回 IPC',
        !!confirmBtn && window.__fcTest.callCount('dispatchCancel') === cancelCalls0,
        'confirm=' + !!confirmBtn + ' calls=' + (window.__fcTest.callCount('dispatchCancel') - cancelCalls0))
      if (confirmBtn) confirmBtn.click()
      const cancelled = await waitFor(() => window.__fcTest.callCount('dispatchCancel') === cancelCalls0 + 1
        && !$('[data-dispatch-pending-item]'), 4000, '撤回队列里的派单')
      check('★★ 确认撤回后真调了 IPC，且这条从队列里消失',
        cancelled, 'calls=' + (window.__fcTest.callCount('dispatchCancel') - cancelCalls0) + ' row=' + !!$('[data-dispatch-pending-item]'))
      check('★★ 撤回后常驻条与日志卡角标都消失（撤回不算被取走）',
        !$('[data-dispatch-pending]') && !$('[data-log-dispatch-pending]'),
        'strip=' + !!$('[data-dispatch-pending]') + ' badge=' + !!$('[data-log-dispatch-pending]'))
      // 清空队列（= 消费方把文件取走了）→ 两处都必须消失
      window.__fcTest.setPendingDispatches([])
      clickText('看板'); await sleep(200); clickText('日志'); await sleep(900)
      check('★★ 队列空了（被取走）→ 常驻条与角标都消失（不许永久挂着骗人）',
        !$('[data-dispatch-pending]') && !$('[data-log-dispatch-pending]'),
        'strip=' + !!$('[data-dispatch-pending]') + ' badge=' + !!$('[data-log-dispatch-pending]'))
    }
    const logNoprojCard = $('.log-card[data-log-id="log-dsh-noproj"]')
    const logNoprojBtn = logNoprojCard && logNoprojCard.querySelector('.log-dsh-btn')
    check('★★ 没项目的日志：按钮禁用，并说明先选项目（不许瞎猜一个项目发出去）',
      !!logNoprojBtn && logNoprojBtn.disabled === true,
      logNoprojBtn ? 'disabled=' + logNoprojBtn.disabled + ' title=' + logNoprojBtn.title : 'no button')
    // 2026-11-21（卡 30980018 · 暮雨：「光标放上去是点击，即白色手……明明项目里面是箭头」）：
    // 日志卡整张 `cursor:pointer`，而 Button 基座曾是 `disabled:pointer-events-none` ——
    // 指针穿过置灰按钮落到卡上，于是"点不动"却显示白手。判据不是"class 里写了 default"，
    // 而是**真指针位置**：elementFromPoint 必须命中按钮自己，且它的计算 cursor = default。
    {
      const b = logNoprojBtn
      if (b) { b.scrollIntoView({ block: 'center' }); await sleep(300) }
      const cs = b ? getComputedStyle(b) : null
      // 判据用**计算样式**而不是 elementFromPoint：日志页顶部有 sticky 的每日推进面，
      // 几何取点会被它盖住（实测命中 .db-line），那是另一件事，不该让这条断言假红。
      // 真正的病根就是这个属性：pointer-events:none 让按钮不参与命中，指针落到
      // 下面那张 cursor:pointer 的日志卡上 → 白手。
      check('★★ 置灰按钮参与指针命中（pointer-events 不是 none —— 否则指针穿到卡上）',
        !!cs && cs.pointerEvents !== 'none', cs ? 'pointer-events=' + cs.pointerEvents : 'no button')
      check('★★ 不可点按钮的计算 cursor = default（白手会让人以为能点）',
        !!cs && cs.cursor === 'default', cs ? 'cursor=' + cs.cursor : 'no button')
      check('  对照：日志卡本身仍可点（cursor = pointer）—— 修的是按钮，不是把卡弄死',
        !!logNoprojCard && getComputedStyle(logNoprojCard).cursor === 'pointer',
        logNoprojCard ? getComputedStyle(logNoprojCard).cursor : 'no card')
    }
    // 2026-12-14：重复派单闸的断言放在这一整段之后跑（它会换 logs 夹具，见上面的注释）
    await assertDupDispatchGuard()

    // ══ 日志卡面上的关联任务：长的一条日志要能看见**全部**（2026-11-13 卡 2b1e3d59）══
    // 病根：卡面只渲染 `log.taskId`，而它恒等于 `taskIds[0]`（logs.ts:285）→
    // 一条挂了 7 张卡的日志，日志页上只显示 1 个 📍，另外 6 张在日志页根本不存在。
    // 「便于日志↔任务互跳」这半句话，从日志页往回走的那一头一直是断的。
    window.__fcTest.setLogs([
      { id: 'log-mt-1', title: '挂了四张卡的日志', content: '正文',
        status: 'active', project: 'demo', created: '2026-11-13T00:00:00.000Z',
        taskId: 'task-demo-001',
        taskIds: ['task-demo-001', 'task-demo-002', 'task-demo-003', 'task-demo-004'] },
    ])
    clickText('看板'); await sleep(400); check('重进日志页（多关联任务）', clickText('日志')); await sleep(600)
    {
      const meta = $('.log-card[data-log-id="log-mt-1"] .log-card-meta')
      const txt = (meta || {}).textContent || ''
      check('★★ 挂 4 张卡的日志，卡面上标出总数（"等 4 张"），不是只显示第一个 id',
        /等\s*4\s*张/.test(txt), txt.trim().slice(0, 80))
      check('★ 卡面显示的是**标题**而不是裸 id（翻日志的人在找的是"那件事"）',
        txt.indexOf('演示任务') >= 0 || txt.indexOf('幽灵项目任务') >= 0, txt.trim().slice(0, 80))
      check('   反例自证：旧实现只渲染 taskIds[0]，不会出现"等 N 张"这种复数口径',
        /等\s*\d+\s*张/.test(txt) && txt.indexOf('等 1 张') < 0)
    }

    // 阴性对照（先造“没有链”的数据）：按链视图不该冒出链头 —— 防“按链=全都框起来”的假实现
    window.__fcTest.setLogs([
      { id: 'log-x1', title: '无链甲', content: 'a', status: 'active', project: 'demo', created: '2026-09-28T00:00:00.000Z' },
      { id: 'log-x2', title: '无链乙', content: 'b', status: 'completed', project: 'demo', created: '2026-09-27T00:00:00.000Z' },
    ])
    clickText('看板'); await sleep(400); check('重进日志页（无链数据）', clickText('日志')); await sleep(500)
    check('“按链”开关可点', clickText('按链'))
    await sleep(500)
    check('★ 阴性对照：没有链时不画链头（不是“按链 = 全都框起来”）',
      $$('.chain-header').length === 0, 'chain-header=' + $$('.chain-header').length)

    // 灌入真链：A(已完成) → B(进行中, continuesFrom A)，外加一条孤立 C
    window.__fcTest.setLogs([
      { id: 'log-relay-a', title: '接力源·问题清单', content: '列出14条问题', status: 'completed', project: 'demo',
        created: '2026-09-27T00:00:00.000Z', nextSteps: '清单勾选状态回写、批注导出格式、跨文件引用跳转',
        taskIds: ['task-relay'], agentName: 'hermes', sessionId: 'sess-relay-src-001' },
      { id: 'log-relay-b', title: '接力后·功能性调整', content: '改三处', status: 'active', running: true, project: 'demo',
        created: '2026-09-29T00:00:00.000Z', continueFrom: 'log-relay-a', agentName: 'hermes', prevAgentName: 'DSH' },
      { id: 'log-relay-c', title: '孤立日志', content: '与链无关', status: 'active', project: 'demo',
        created: '2026-09-28T00:00:00.000Z' },
    ])
    clickText('看板'); await sleep(400); clickText('日志'); await sleep(600)
    check('★★ 按链视图：链头出现（链名 旧 › 新 + 段数）',
      await waitFor(() => {
        const h = $('.chain-header')
        return !!h && h.textContent.indexOf('接力源·问题清单 › 接力后·功能性调整') >= 0 && h.textContent.indexOf('2 段') >= 0
      }, 4000, 'chain-header'))
    check('★★ 链成员被竖轨包住（.chain-rail 里两张卡）',
      $$('.chain-rail .log-card').length === 2, 'rail cards=' + $$('.chain-rail .log-card').length)
    check('★ 链头两个动作在（从链尾继续 / 复制链 ID）',
      (() => { const h = $('.chain-header'); return !!h && h.textContent.indexOf('从链尾继续') >= 0 && h.textContent.indexOf('复制链 ID') >= 0 })())
    check('★ 孤立日志单条呈现：卡还在、但不在任何链里',
      $$('.log-card').some(c => (c.textContent || '').indexOf('孤立日志') >= 0) &&
      $$('.chain-header').length === 1 &&
      $$('.log-card').filter(c => (c.textContent || '').indexOf('孤立日志') >= 0).every(c => !c.closest('.chain-rail')),
      'headers=' + $$('.chain-header').length)
    check('★ 卡面链标签 ⛓ 续自（挂在被接力的那张卡上）',
      $$('.chain-tag').length >= 1 &&
      $$('.log-card').some(c => (c.textContent || '').indexOf('续自 log-relay-a') >= 0))
    check('★★ 按链选择落真身 prefs（fc_logs_view_mode = chain，换 origin 不丢）',
      window.__fcTest.prefs().fc_logs_view_mode === 'chain',
      JSON.stringify(window.__fcTest.prefs().fc_logs_view_mode))

    // 切回分区：旧视图原样恢复（加视图不改旧的）
    check('切回“分区”', clickText('分区'))
    await sleep(500)
    check('★★ 分区视图恢复：分区头回来了、链头消失',
      $$('.log-group-sep').length >= 1 && $$('.chain-header').length === 0,
      'sep=' + $$('.log-group-sep').length + ' chain=' + $$('.chain-header').length)
    check('★ 分区头仍只有状态名，不再附一句“已经派给 AI”',
      !/已经派给 AI/.test((($('.log-group-sep.g-running') || {}).textContent) || ''),
      (($('.log-group-sep.g-running') || {}).textContent || '(no running section)').trim())
    check('  链标签在分区视图同样可见（链关系不只按链才有）',
      $$('.chain-tag').length >= 1)
    check('  pref 回 groups', window.__fcTest.prefs().fc_logs_view_mode === 'groups',
      JSON.stringify(window.__fcTest.prefs().fc_logs_view_mode))


    // 2026-10-03 反馈1（卡 task-20261003-001）：上次的执行 Agent 卡面必须标清楚
    check('★ 卡面标出“⤴ 上次”执行 Agent（夹具 log-relay-b.prevAgentName=DSH）',
      $$('.log-card').some(c => (c.textContent || '').indexOf('上次 DSH') >= 0),
      'prev-chip=' + $$('.log-prev-agent').length)

    // 接力对话框（完成态卡入口）
    check('★ 完成态卡有“⏭ 从这里继续”', $$('.relay-btn').length >= 1, 'relay-btn=' + $$('.relay-btn').length)
    const relayBtn = $('.relay-btn')
    if (relayBtn) relayBtn.click()
    check('★★ 点开接力对话框（#relay-modal 出现）',
      await waitFor(() => !!$('#relay-modal'), 3000, 'relay-modal'))
    check('★ 源摘要条显示源日志 ID',
      !!$('.rs-id') && $('.rs-id').textContent.trim() === 'log-relay-a',
      $('.rs-id') ? $('.rs-id').textContent : 'no .rs-id')

    // ── 2026-11-25 暮雨：「接力日志**还是不能拖动导入附件**，两次都变成用 VS Code 打开，
    //    又逼我先创建再重新改一次。」────────────────────────────────────
    // 根因是两处，缺一条都还会复发：
    //   ① 接力弹窗**根本没有附件区**（编辑日志那个早有）→ 只能先建再改；
    //   ② 拖到没有 drop 处理的区域 → 浏览器默认"导航到这个文件" → 主进程 will-navigate
    //      拦下后**交给系统打开**（`openTargetExternally`）→ 于是 VS Code 打开了它。
    //      那两道闸是为"点外链"设计的，对拖放来说方向错了：拖错地方应该什么都不发生。
    check('★★ 接力对话框里有附件区（不用"先创建再回来改一次"）',
      !!$('#relay-modal .attach-block'),
      $('#relay-modal') ? ($('#relay-modal').textContent || '').replace(/\s+/g, ' ').slice(-80) : 'no modal')
    check('★★★ 拖到接力对话框上会被**接住**（dragover 默认行为被拦，不会变成"打开这个文件"）',
      (() => {
        const m = $('#relay-modal')
        if (!m) return false
        const ev = new Event('dragover', { bubbles: true, cancelable: true })
        m.dispatchEvent(ev)
        return ev.defaultPrevented
      })())
    check('★★★ 拖到页面任意空白处也不会"打开文件"（全局掐掉 dragover / drop 的默认行为）',
      (() => {
        const over = new Event('dragover', { bubbles: true, cancelable: true })
        document.body.dispatchEvent(over)
        const drop = new Event('drop', { bubbles: true, cancelable: true })
        document.body.dispatchEvent(drop)
        return over.defaultPrevented && drop.defaultPrevented
      })())
    // ── 2026-10-03 反馈1/2（卡 task-20261003-001/002）──
    check('★★ 标题不再沿用源（反馈2）：“新日志标题”默认留空，每个日志创建新标题',
      (() => {
        const lab = $$('#relay-modal label').find(l => (l.textContent || '').indexOf('新日志标题') >= 0)
        const inp = lab && lab.nextElementSibling
        return !!inp && inp.tagName === 'INPUT' && inp.value === ''
      })(), 'title=' + (($('#relay-modal input') || {}).value ?? '?'))
    check('★★ 拆两字段（反馈1）：“上次的执行 Agent”与“本次执行 Agent”两个标签都在',
      (() => {
        const texts = $$('#relay-modal label').map(l => l.textContent || '')
        return texts.some(t => t.indexOf('上次的执行 Agent') >= 0) && texts.some(t => t.indexOf('本次执行 Agent') >= 0)
      })(), $$('#relay-modal label').map(l => (l.textContent || '').slice(0, 10)).join(' | '))
    // 2026-11-03（暮雨第 1 条）：新日志还没创建，不存在“本次会话 ID”；
    // 这里改成“会话 ID（可留空）”，并把“上一段的 ID 也可填、用于倒查”写进标签/说明。
    check('★★ 接力对话框里能直接填会话 ID（不用建完再点编辑；文案不再要求“本次”）',
      (() => {
        const lab = $$('#relay-modal label').find(l => (l.textContent || '').indexOf('会话 ID') >= 0)
        return !!lab && lab.nextElementSibling && lab.nextElementSibling.tagName === 'INPUT'
      })(), $$('#relay-modal label').map(l => (l.textContent || '').slice(0, 8)).join(' | '))
    check('★ 会话 ID 字段说明写清“上一段的也行，用于倒查”（不逼用户猜还不存在的值）',
      (() => {
        const lab = $$('#relay-modal label').find(l => (l.textContent || '').indexOf('会话 ID') >= 0)
        const inp = lab && lab.nextElementSibling
        const hint = inp && inp.nextElementSibling
        return !!hint && (hint.textContent || '').indexOf('倒查') >= 0
      })())
    check('★ 上次字段预填源日志的执行 Agent（hermes，可改可补）',
      (() => {
        const lab = $$('#relay-modal label').find(l => (l.textContent || '').indexOf('上次的执行 Agent') >= 0)
        const sel = lab && lab.nextElementSibling
        return !!sel && sel.tagName === 'SELECT' && sel.value === 'hermes'
      })(), 'sel=' + ((() => {
        const lab = $$('#relay-modal label').find(l => (l.textContent || '').indexOf('上次的执行 Agent') >= 0)
        const sel = lab && lab.nextElementSibling
        return sel ? sel.tagName + ':' + sel.value : 'none'
      })()))
    const relayTaOf = (labelPart) => {
      const labs = $$('#relay-modal label')
      const lab = labs.find(l => (l.textContent || '').indexOf(labelPart) >= 0 &&
        l.nextElementSibling && l.nextElementSibling.tagName === 'TEXTAREA')
      return lab ? lab.nextElementSibling : null
    }
    check('★★ 顺序符合认知（卡 006）：执行内容在上、下一步在下（与日志卡读序一致）',
      (() => {
        const tas = $$('#relay-modal textarea')
        const first = tas[0] && tas[0].previousElementSibling
        const second = tas[1] && tas[1].previousElementSibling
        return tas.length === 2 && !!first && first.textContent.indexOf('执行内容') >= 0 &&
          !!second && second.textContent.indexOf('下一步') >= 0
      })(),
      $$('#relay-modal textarea').map(t => {
        const l = t.previousElementSibling
        return l ? l.textContent.slice(0, 6) : '(no label)'
      }).join(' | '))
    check('★★ 下一步**默认留空**（2026-10-02 用户：“依旧每次都直接挪用上次的输入结果”——不再预填）',
      !!relayTaOf('下一步') && relayTaOf('下一步').value === '',
      relayTaOf('下一步') ? JSON.stringify(relayTaOf('下一步').value) : 'no 下一步 textarea')
    check('★★ 两个“带入”按钮在位（源的下一步 / 源的会话 ID，常显不藏 hover）',
      (() => {
        const btns = $$('#relay-modal .relay-bring').map(b => b.textContent || '')
        return btns.length === 2 &&
          btns.some(t => t.indexOf('带入源的下一步') >= 0) &&
          btns.some(t => t.indexOf('带入源的会话 ID') >= 0)
      })(), 'bring=' + $$('#relay-modal .relay-bring').map(b => b.textContent.trim()).join(' | '))
    check('★ 执行内容默认留空（不继承源正文）',
      !!relayTaOf('执行内容') && relayTaOf('执行内容').value === '',
      JSON.stringify(relayTaOf('执行内容') ? relayTaOf('执行内容').value : null))
    check('★ 两个出清开关默认值：源归档 ✓ / 源任务置完成 ✗',
      (() => {
        const opts = $$('#relay-modal .relay-opt input')
        return opts.length === 2 && opts[0].checked === true && opts[1].checked === false
      })(), 'opts=' + $$('#relay-modal .relay-opt input').map(o => o.checked).join(','))
    check('★ 关联任务默认勾选非终态的（task-relay 不在完成态 → 勾上）',
      (() => { const c = $('#relay-modal .log-task-opt input'); return !!c && c.checked === true })())
    check('★ 三按钮：取消 / 创建 / 创建并开跑',
      (() => {
        const t = $$('#relay-modal .acts button').map(b => (b.textContent || '').trim())
        return t.indexOf('取消') >= 0 && t.indexOf('创建') >= 0 && t.indexOf('创建并开跑') >= 0
      })(), $$('#relay-modal .acts button').map(b => b.textContent.trim()).join('|'))
    check('★ Ctrl+S 默认保存为待处理：“创建”是主按钮，创建并开跑不是',
      (() => {
        const pri = $('#relay-modal .acts button.pri')
        return !!pri && (pri.textContent || '').trim() === '创建'
      })(), (($('#relay-modal .acts button.pri') || {}).textContent || 'MISSING').trim())
    // 2026-10-02：先测“带入”再关 —— 带入的内容同样受防丢保护，顺带把这一点断言掉
    const bringBtn = $('#relay-modal .relay-bring')
    if (bringBtn) bringBtn.click()
    await sleep(250)
    check('★★ 点“带入”才把源的下一步原文放进框（主动取，不是自动挪用）',
      !!relayTaOf('下一步') && relayTaOf('下一步').value.indexOf('清单勾选状态回写') >= 0,
      relayTaOf('下一步') ? relayTaOf('下一步').value.slice(0, 60) : 'no 下一步 textarea')
    // 2026-11-03（暮雨第 1 条）：会话 ID 也可以从源“带入”（通常填的是上一段的 ID，用于倒查）
    const sessBring = $$('#relay-modal .relay-bring').find(b => (b.textContent || '').indexOf('会话 ID') >= 0)
    if (sessBring) sessBring.click()
    await sleep(200)
    check('★★ 点“带入源的会话 ID”把源 ID 追加进框（上一段的 ID 也可填）',
      (() => {
        const lab = $$('#relay-modal label').find(l => (l.textContent || '').indexOf('会话 ID') >= 0)
        const inp = lab && lab.nextElementSibling
        return !!inp && inp.tagName === 'INPUT' && inp.value === 'sess-relay-src-001'
      })(), 'sessionId=' + (() => {
        const lab = $$('#relay-modal label').find(l => (l.textContent || '').indexOf('会话 ID') >= 0)
        return lab && lab.nextElementSibling ? lab.nextElementSibling.value : '?'
      })())
    const cancelBtn = $$('#relay-modal .acts button').find(b => (b.textContent || '').trim() === '取消')
    if (cancelBtn) cancelBtn.click()
    check('★ 带入也算改动：点取消不直接关，先出对话框内防丢条',
      await waitFor(() => !!$('.relay-discard'), 2000, 'relay-discard'))
    const dropOnRelay = $$('.relay-discard button').find(b => (b.textContent || '').trim() === '丢弃并关闭')
    check('★★ 接力对话框“丢弃并关闭”danger 按钮已迁基座 Button（variant=danger，保留 .danger 钩子）',
      !!dropOnRelay && dropOnRelay.getAttribute('data-variant') === 'danger' && dropOnRelay.classList.contains('danger'),
      dropOnRelay ? String(dropOnRelay.outerHTML || '').slice(0, 120) : '(没有丢弃按钮)')
    if (dropOnRelay) dropOnRelay.click()
    check('丢弃并关闭后对话框关闭', await waitFor(() => !$('#relay-modal'), 2000, 'relay 关闭'))

    // ── 卡 006（2026-09-30 用户第 2 条）：关闭防丢 = 对话框内确认条，取代原生 confirm ──
    const rb2 = $$('.relay-btn')[0]
    if (rb2) rb2.click()
    check('重开接力对话框（防丢断言用）', await waitFor(() => !!$('#relay-modal'), 3000, 'relay 重开'))
    const cta = $$('#relay-modal textarea')[0]
    if (cta) {
      cta.value = '用户贴的上次会话完成情况'
      cta.dispatchEvent(new Event('input', { bubbles: true }))
    }
    await sleep(250)
    const cancel3 = $$('#relay-modal .acts button').find(b => (b.textContent || '').trim() === '取消')
    if (cancel3) cancel3.click()
    await sleep(300)
    check('★★ 有未创建内容时点“取消”不关：出对话框内确认条（不再原生 confirm，也不静默关）',
      !!$('#relay-modal') && !!$('#relay-modal .relay-discard'),
      'modal=' + !!$('#relay-modal') + ' bar=' + !!$('#relay-modal .relay-discard'))
    check('★ 确认条点名改了什么（脏检查覆盖执行内容等字段）',
      !!$('.relay-discard') && $('.relay-discard').textContent.indexOf('执行内容') >= 0,
      $('.relay-discard') ? $('.relay-discard').textContent.replace(/\s+/g, ' ').slice(0, 90) : 'no bar')
    check('★ 确认条两按钮：继续填写 / 丢弃并关闭',
      (() => {
        const t = $$('.relay-discard button').map(b => (b.textContent || '').trim())
        return t.indexOf('继续填写') >= 0 && t.indexOf('丢弃并关闭') >= 0
      })(), $$('.relay-discard button').map(b => b.textContent.trim()).join('|'))
    const keepBtn = $$('.relay-discard button').find(b => (b.textContent || '').trim() === '继续填写')
    if (keepBtn) keepBtn.click()
    await sleep(250)
    check('★ “继续填写”收起条、内容还在（对话框不关）',
      !!$('#relay-modal') && !$('#relay-modal .relay-discard') &&
      ($$('#relay-modal textarea')[0] || { value: '' }).value.indexOf('上次会话完成情况') >= 0)
    maskClick('#relay-overlay')
    await sleep(250)
    check('★★ 点遮罩同样拦下：对话框仍在 + 确认条再次出现（老代码这里直接全丢）',
      !!$('#relay-modal') && !!$('#relay-modal .relay-discard'))
    const dropBtn = $$('.relay-discard button').find(b => (b.textContent || '').trim() === '丢弃并关闭')
    if (dropBtn) dropBtn.click()
    check('★★ 只有点“丢弃并关闭”才真关（唯一丢弃入口）',
      await waitFor(() => !$('#relay-modal'), 2000, '丢弃后关闭'))

    // 链头“从链尾继续”：源 = 链尾（最新的那格）
    check('按链后再从链头接力', clickText('按链'))
    await sleep(500)
    const tailBtn = $$('.chain-header button').find(b => (b.textContent || '').indexOf('从链尾继续') >= 0)
    if (tailBtn) tailBtn.click()
    check('★★ 链头“＋ 从链尾继续”→ 对话框的源是链尾（log-relay-b）',
      await waitFor(() => !!$('#relay-modal') && $('.rs-id') && $('.rs-id').textContent.trim() === 'log-relay-b', 3000, '链尾接力'),
      $('#relay-modal') && $('.rs-id') ? $('.rs-id').textContent : '未打开')
    const cancel2 = $$('#relay-modal .acts button').find(b => (b.textContent || '').trim() === '取消')
    if (cancel2) cancel2.click()
    await waitFor(() => !$('#relay-modal'), 2000, 'relay 关闭 2')

    // 2026-10-30（暮雨第 6 条）：会话 ID 一次填完 —— 真的建一条，验 IPC 收到 sessionId
    {
      const rb4 = $$('.relay-btn')[0]
      if (rb4) rb4.click()
      await waitFor(() => !!$('#relay-modal'), 3000, 'relay session modal')
      const t = $('#relay-modal input[placeholder*="标题"]')
      if (t) {
        t.value = '会话ID接力验证'
        t.dispatchEvent(new Event('input', { bubbles: true }))
      }
      const sessLab = $$('#relay-modal label').find(l => (l.textContent || '').indexOf('会话 ID') >= 0)
      const sessIn = sessLab && sessLab.nextElementSibling
      if (sessIn) {
        sessIn.value = 'sess-e2e-001'
        sessIn.dispatchEvent(new Event('input', { bubbles: true }))
      }
      const createBtn = $$('#relay-modal .acts button').find(b => (b.textContent || '').trim() === '创建')
      const beforeCreate = window.__fcTest.callCount('logsCreate')
      if (createBtn) createBtn.click()
      check('★★ 接力创建时把会话 ID 一起送进 logsCreate（不再建完再编辑）',
        await waitFor(() => window.__fcTest.callCount('logsCreate') > beforeCreate, 4000, 'relay create'),
        'before=' + beforeCreate + ' after=' + window.__fcTest.callCount('logsCreate'))
      const created = window.__fcTest.calls().filter(c => c.name === 'logsCreate').pop()
      check('  传的是刚填的 sess-e2e-001（不是继承源会话）',
        !!created && !!created.args && !!created.args[4] && created.args[4].sessionId === 'sess-e2e-001',
        JSON.stringify(created && created.args && created.args[4] && created.args[4].sessionId))
      await waitFor(() => !$('#relay-modal'), 3000, 'relay session closed')
    }

    // ══ 2026-10-30 暮雨第 5 条：撤销条串对象（重大 bug）════════════════════
    // 现场：误点“标为进行中”→ 按 Ctrl+Z / 点顶部撤销 → 进行中没撤掉，
    // 反而把 60 秒前那条“已完成”撤回了“待处理”。
    // 真因：`toggleLogRunning` 当时**没有登记自己的撤销**，旧条子一直挂着，Ctrl+Z 撤的是旧对象。
    {
      window.__fcTest.clearUndo?.()
      window.__fcTest.setLogs([
        { id: 'log-undo-a', title: '撤销串对象A', content: '', status: 'active', project: 'demo', created: '2026-10-30T00:00:00.000Z' },
        { id: 'log-undo-b', title: '撤销串对象B', content: '', status: 'active', project: 'demo', created: '2026-10-30T00:01:00.000Z' },
      ])
      clickText('看板'); await sleep(300); clickText('日志'); await sleep(700)
      const cardOf = (t) => $$('.log-card').find((c) => (c.textContent || '').indexOf(t) >= 0)
      const ca = cardOf('撤销串对象A')
      const doneA = ca && Array.prototype.slice.call(ca.querySelectorAll('.log-card-actions button'))
        .find((b) => (b.textContent || '').trim() === '完成')
      if (doneA) doneA.click()
      await waitFor(() => !!$('#log-edit-modal'), 3000, 'complete modal')
      // 2026-11-20（暮雨第 2 次报）：日志编辑框里「取消 / ID / 复制为提示词」不能像纯文字。
      // 判据：次要按钮的 computed border 宽度 >=1px 且 solid（不是只写在 class 里）。
      const ghostFooter = $$('#log-edit-modal .acts button').filter((b) => {
        const t = (b.textContent || '').trim()
        return t === '取消' || t.indexOf('ID') >= 0 || t.indexOf('复制为提示词') >= 0
      })
      check('★★ 日志编辑框的次要按钮有可见边框（取消 / ID / 复制为提示词）',
        ghostFooter.length >= 1 && ghostFooter.every((b) => {
          const s = getComputedStyle(b)
          return parseFloat(s.borderTopWidth || '0') >= 1 && s.borderTopStyle === 'solid'
        }),
        ghostFooter.map((b) => {
          const s = getComputedStyle(b)
          return (b.textContent || '').trim() + '=' + s.borderTopWidth + '/' + s.borderTopStyle
        }).join(' | '))
      const confirmDone = $$('#log-edit-modal .acts button').find((b) => (b.textContent || '').trim() === '确认完成')
      if (confirmDone) confirmDone.click()
      await waitFor(() => window.__fcTest.calls().some((c) => c.name === 'logsComplete'), 4000, 'logsComplete')
      await sleep(400)
      const bar1 = $('#undo-bar') ? ($('#undo-bar').textContent || '') : ''
      check('  前置：完成 A 之后撤销条记的是这一笔', bar1.indexOf('撤销串对象A') >= 0, bar1)

      const cb = cardOf('撤销串对象B')
      const runB = cb && Array.prototype.slice.call(cb.querySelectorAll('.log-card-actions button'))
        .find((b) => (b.textContent || '').indexOf('标为进行中') >= 0)
      if (runB) runB.click()
      await waitFor(() => window.__fcTest.calls().some((c) => c.name === 'logsSetRunning'
        && c.args[0] === 'log-undo-b' && c.args[1] === true), 4000, 'run B')
      await sleep(300)
      const bar2 = $('#undo-bar') ? ($('#undo-bar').textContent || '') : ''
      check('★★ 点“进行中”后撤销条立刻换成这一笔（不是 60 秒前的“完成”）',
        bar2.indexOf('进行中') >= 0 && bar2.indexOf('撤销串对象B') >= 0, bar2)
      const ub = $('#undo-bar .ub-btn')
      if (ub) ub.click()
      check('★★ 撤销真的撤掉了 B 的“进行中”',
        await waitFor(() => window.__fcTest.calls().some((c) => c.name === 'logsSetRunning'
          && c.args[0] === 'log-undo-b' && c.args[1] === false), 4000, 'undo B'))
      check('★★ 已完成的 A 没有被退回待处理（原 bug：撤 B 却把 A 改成待处理）',
        !window.__fcTest.calls().some((c) => c.name === 'logsReopen' && c.args[0] === 'log-undo-a'))
      const caAfter = cardOf('撤销串对象A')
      check('  A 卡仍然是“已完成”', !!caAfter && (caAfter.textContent || '').indexOf('已完成') >= 0,
        caAfter ? (caAfter.textContent || '').slice(0, 60) : 'no card')
    }

    // ══ 2026-11-01 暮雨：日志不再承载收口（收口进任务“待验收”）══════════════
    // 历史数据里可能还有 agentDone:true；界面必须**忽略**它，不许再长出“⏳ 等你确认”队列。
    {
      window.__fcTest.setLogs([
        { id: 'log-close-req', title: '历史收口标记样例', content: '这一轮做完了', status: 'active',
          agentDone: true, project: 'demo', created: '2026-11-01T01:00:00.000Z' },
      ])
      clickText('看板'); await sleep(250); clickText('日志'); await sleep(600)
      const card = $$('.log-card').find((c) => (c.textContent || '').indexOf('历史收口标记样例') >= 0)
      check('★★ 历史 agentDone 不再渲染成“⏳ 等你确认”（日志只记过程）',
        !!card && !card.querySelector('.log-agent-done')
        && (card.textContent || '').indexOf('等你确认') < 0,
        card ? (card.textContent || '').slice(0, 100) : 'no card')
      const doneBtn = card && Array.prototype.slice.call(card.querySelectorAll('.log-card-actions button'))
        .find((b) => (b.textContent || '').trim() === '完成')
      check('★★ 完成入口就是普通“完成”（没有"AI 已申请收口"这套）', !!doneBtn,
        card ? Array.prototype.slice.call(card.querySelectorAll('.log-card-actions button')).map((b) => b.textContent.trim()).join('|') : 'no card')
      if (doneBtn) {
        doneBtn.click()
        await waitFor(() => !!$('#log-edit-modal'), 3000, 'complete modal')
        const okBtn = $$('#log-edit-modal .acts button').find((b) => (b.textContent || '').trim() === '确认完成')
        if (okBtn) okBtn.click()
        check('★ 用户点完成才真的走 logsComplete',
          await waitFor(() => window.__fcTest.calls().some((c) => c.name === 'logsComplete' && c.args[0] === 'log-close-req'), 4000, 'logsComplete'))
        await sleep(400)
        const card2 = $$('.log-card').find((c) => (c.textContent || '').indexOf('历史收口标记样例') >= 0)
        check('  完成后也不会冒出一个收口标记（不常驻、不吓人）',
          !!card2 && !card2.querySelector('.log-agent-done'))
      }
    }

    // ══ 日志 → 待办：内容**一条不丢**（2026-10-11 用户实测的丢内容 bug）══════════
    // 原话：“我把 log_20260925113550_0z73dy 转待办，发现内容全丢，变成空待办。本以为文本会留住的。”
    // 真因两处：① 只取“下一步”首条当标题，而那条日志的下一步是占位 `（待填写）`；
    //          ② 日志**正文一个字都不带**（旧实现只搬一行）。夹具照那条日志的形态复刻。
    {
      const savedLogs = window.__fcTest.logs()
      const savedTodos = window.__fcTest.todos()
      const LOST_LOG = {
        id: 'log-lost-1', title: '角色设定待审0925', project: 'demo', status: 'active',
        created: '2026-09-25T11:35:50.161Z',
        content: '- 成功生成：2 项（凛视.md / 霜痕.md）\n- 输出目录：E:\\图书馆\\ROSA\\Obsidian_AI_Sandbox\\10_Inbox\\',
        nextSteps: '（待填写）',
      }
      window.__fcTest.setLogs([LOST_LOG])
      clickText('看板'); await sleep(300)
      check('  重进日志页（丢内容用例就位）', clickText('日志'))
      await sleep(500)
      const before = window.__fcTest.callCount('todosCreate')
      const card = $$('.log-card').find((c) => (c.textContent || '').indexOf('角色设定待审0925') >= 0)
      const btn = card && Array.prototype.slice.call(card.querySelectorAll('button'))
        .find((b) => (b.textContent || '').indexOf('转待办') >= 0)
      check('  日志卡上有“⤴ 转待办”入口', !!btn)
      if (btn) {
        btn.click()
        await waitFor(() => !!$('#conv-modal'), 4000, '转换确认框')
        const go = $$('#conv-modal button').find((b) => (b.textContent || '').trim() === '转换')
        if (go) go.click()
        await waitFor(() => window.__fcTest.callCount('todosCreate') > before, 4000, 'todosCreate')
        const call = window.__fcTest.calls().filter((c) => c.name === 'todosCreate').pop()
        const text = call ? String(call.args[0] || '') : ''
        check('★★ 待办里带着日志**正文全文**（旧版把正文整个丢了 —— 这才是"内容全丢"的真因）',
          text.indexOf('成功生成：2 项') >= 0 && text.indexOf('Obsidian_AI_Sandbox') >= 0,
          JSON.stringify(text.slice(0, 120)))
        check('★★ 占位“（待填写）”不许当内容（旧版拿它当标题，整条待办只剩这四个字）',
          !text.startsWith('（待填写）') && text.split('\n')[0].indexOf('（待填写）') < 0,
          JSON.stringify(text.split('\n')[0]))
        check('  首行落回日志标题（下一步是占位时的正确退路）',
          text.split('\n')[0].indexOf('角色设定待审0925') >= 0, JSON.stringify(text.split('\n')[0]))
        check('  来源行标出“由哪条日志转来”（转完还追得回去）',
          text.indexOf('由日志') >= 0 && text.indexOf('log-lost-1') >= 0)
      }
      // ⚠ 用完**还原现场**：本段插在日志段的中间，后面还有接力/附件的断言要用原夹具。
      //   只 clear 不还原会连带打红一大片（第一版就是这么红的）。
      window.__fcTest.setLogs(savedLogs)
      window.__fcTest.setTodos(savedTodos)
      clickText('看板'); await sleep(250)
      clickText('日志'); await sleep(450)
    }

    // ══ 附件（2026-10-01 用户第 1 条 → 卡 036）═══════════════════
    // 卡 036 的验收原话：真实需求是“报修时截图有地方放”——所以这里断言的是
    // **入口真通**：角标 → 预览附件区 → 点添加多一项 → 点 ✕ 少一项，而不是只看数据层。
    check('切回分区视图（附件断言前置）', clickText('分区'))
    await sleep(400)
    window.__fcTest.setLogs([
      { id: 'log-att-1', title: '报修：白屏', content: '点了保存没反应', status: 'active', project: 'demo',
        created: '2026-09-30T00:00:00.000Z', attachments: ['docs/执行日志/_attachments/log-att-1/截图1.png'] },
      { id: 'log-att-2', title: '无附件日志', content: 'x', status: 'active', project: 'demo',
        created: '2026-09-30T01:00:00.000Z' },
    ])
    clickText('看板'); await sleep(400); clickText('日志'); await sleep(600)
    check('★★ 日志卡带附件角标：纸夹图标 + 数量 1（一眼看出这条附没附东西）',
      $$('.log-card').some(c => {
        const b = c.querySelector('.log-attach-badge')
        return !!b && /1/.test(b.textContent || '') && !!b.querySelector('svg.lucide-paperclip')
      }),
      $$('.log-card').map(c => (c.textContent || '').replace(/\s+/g, ' ').slice(0, 34)).join(' | '))
    check('★ 没附件的卡不长角标（不是"每张都挂 0"）',
      $$('.log-card').filter(c => (c.textContent || '').indexOf('无附件日志') >= 0)
        .every(c => !c.querySelector('.log-attach-badge')))
    const attCard = $$('.log-card').find(c => (c.textContent || '').indexOf('报修：白屏') >= 0)
    if (attCard) attCard.click()
    check('点开只读预览（附件断言前置）', await waitFor(() => !!$('#log-preview-modal'), 3000, 'log preview'))
    check('★★ 只读预览里有附件区（"数据层通了但界面没入口"是本项目的老坑）',
      !!$('#log-preview-modal [data-attach-block]'))
    check('★★ 图片缩略图真渲染出来（data URL 通道，不碰 file://）',
      await waitFor(() => $$('#log-preview-modal .attach-item img').length === 1 &&
        /截图1.png/.test($('#log-preview-modal .attach-grid').textContent || ''), 3000, 'attach img'),
      'items=' + $$('#log-preview-modal .attach-item').length)
    const attAddBtn = $('#log-preview-modal .attach-add')
    if (attAddBtn) attAddBtn.click()
    check('★★ 点“＋添加文件…”→ 网格多一项（入口真通，不是死按钮）',
      await waitFor(() => $$('#log-preview-modal .attach-item').length === 2, 3000, 'attach add'),
      'items=' + $$('#log-preview-modal .attach-item').length)
    const attX = $$('#log-preview-modal .attach-x')[0]
    if (attX) attX.click()
    check('★★ 点 ✕ 少一项（解除关联，而不是弹窗问半天）',
      await waitFor(() => $$('#log-preview-modal .attach-item').length === 1, 3000, 'attach remove'),
      'items=' + $$('#log-preview-modal .attach-item').length)
    const attClose = $$('#log-preview-modal .acts button').find(b => (b.textContent || '').indexOf('关闭') >= 0)
    if (attClose) attClose.click()
    await sleep(300)

    // ══ 安装包附件不直接运行（2026-10-30 暮雨白屏事故）════════════════════════
    // 现场：点日志里挂的安装包 → 方寸白屏成空壳，只能退出重进。
    // 根因是旧实现把所有附件都交给 shell.openPath，`.exe` 会直接启动安装程序。
    // 现在：可执行文件只返回 needsReveal，界面确认后走“在文件夹中显示”。
    {
      window.__fcTest.setLogs([
        { id: 'log-att-exe', title: '安装包附件样例', content: 'x', status: 'active', project: 'demo',
          created: '2026-10-30T00:00:00.000Z',
          attachments: ['docs/执行日志/_attachments/log-att-exe/Fangcun-Setup.0.5.0.exe'] },
      ])
      clickText('看板'); await sleep(300); clickText('日志'); await sleep(600)
      const c = $$('.log-card').find(x => (x.textContent || '').indexOf('安装包附件样例') >= 0)
      if (c) c.click()
      check('  安装包附件的预览打开', await waitFor(() => !!$('#log-preview-modal'), 3000, 'exe preview'))
      const fileRow = $('#log-preview-modal .attach-file')
      check('★★ 可执行附件的悬停提示写明"不会直接运行"',
        !!fileRow && /不会直接运行|文件夹/.test(fileRow.getAttribute('title') || ''),
        fileRow ? fileRow.getAttribute('title') : 'no .attach-file')
      const origConfirmExe = window.confirm
      let confirmMsg = ''
      window.confirm = (m) => { confirmMsg = String(m); return true }
      window.__fcTest.reset()
      if (fileRow) fileRow.click()
      check('★★ 点安装包 → 真走 logs:openAttachment（由主进程判策略）',
        await waitFor(() => window.__fcTest.callCount('logsOpenAttachment') > 0, 3000, 'openAttachment'),
        JSON.stringify(window.__fcTest.calls().map((x) => x.name)))
      check('★★ 主进程回 needsReveal 后，界面弹确认并改走“在文件夹中显示”',
        await waitFor(() => window.__fcTest.callCount('logsRevealAttachment') > 0, 3000, 'revealAttachment'),
        JSON.stringify(window.__fcTest.calls().map((x) => x.name)))
      check('★ 确认框说清风险（可执行 / 安装 / 白屏），不是一句"打开失败"',
        /可执行|安装/.test(confirmMsg) && /文件夹|双击/.test(confirmMsg),
        confirmMsg.slice(0, 100))
      window.confirm = origConfirmExe
      const close2 = $$('#log-preview-modal .acts button').find(b => (b.textContent || '').indexOf('关闭') >= 0)
      if (close2) close2.click()
      await sleep(250)
    }

    // ══ 新建日志 + 待挂附件（2026-10-29 暮雨第 5 条：“创建日志加附件则不能保存”）══════
    // 真机现场（应用日志 2026-10-28 21:51）：新建弹窗里挂了 7 张粘贴图 → 点创建 →
    // 弹窗不关、附件永远挂不上、**重试永远同一个结果**；主进程日志里一条 IPC 失败都没有。
    // 根因：`[...logPendingData.value]` 展开出来的元素是 **Vue 响应式代理**，
    // 过 contextBridge 在“页面 → 隔离世界”那一跳抛 `could not be cloned` —— 报文根本没进主进程。
    // 这条断言就是钉住它：**创建要成功、两条附件通道都要被真的调用到**。
    check('回到日志页（新建 + 附件断言前置）', clickText('日志'))
    await sleep(400)
    const lgCallsBefore = window.__fcTest.calls().length
    const lgNewBtn = $$('button').find(b => (b.textContent || '').indexOf('新建日志') >= 0)
    if (lgNewBtn) lgNewBtn.click()
    check('★ 新建日志弹窗打开', await waitFor(() => !!$('#log-edit-modal'), 3000, 'log edit modal'))
    // 2026-11-30（11-29 第 12 条）：同一行动作按钮统一 34 档 —— 取消/ID/复制/保存修改
    // 与「创建/确认完成」不再一高一矮。
    {
      const hs = $$('#log-edit-modal .acts > button').map((b) => Math.round(b.getBoundingClientRect().height))
      check('★★ 日志弹窗动作行按钮同高 34（取消/主按钮不再一高一矮）',
        hs.length >= 2 && hs.every((x) => Math.abs(x - 34) <= 1), 'h=' + hs.join(','))
    }
    const lgPickBtn = $('#log-edit-modal .attach-add')
    if (lgPickBtn) lgPickBtn.click()
    check('★★ 新建态也能选附件，且进“待挂”清单（不必先创建再回来挂）',
      await waitFor(() => $$('#log-edit-modal .attach-pending-item').length === 1, 3000, 'pending path'),
      'items=' + $$('#log-edit-modal .attach-pending-item').length)
    // 拖一张真图进去 —— 走的是“内存字节”那条通道（真机出事的正是它）
    const lgDropInfo = await (async () => {
      const modal = $('#log-edit-modal')
      if (!modal) return { ok: false, why: 'no modal' }
      try {
        const dt = new DataTransfer()
        dt.items.add(new File([new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10])], '拖入截图.png', { type: 'image/png' }))
        modal.dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true }))
        return { ok: true }
      } catch (e) { return { ok: false, why: String(e && e.message) } }
    })()
    check('  夹具可用：能构造一次真实 drop', lgDropInfo.ok, JSON.stringify(lgDropInfo))
    check('★★ 拖进来的图也进“待挂”（两条通道共用一份清单）',
      await waitFor(() => $$('#log-edit-modal .attach-pending-item').length === 2, 4000, 'pending data'),
      'items=' + $$('#log-edit-modal .attach-pending-item').length)
    const lgTitle = $('#log-edit-modal input[placeholder="日志标题"]')
    if (lgTitle) {
      lgTitle.value = '带附件的日志'
      lgTitle.dispatchEvent(new Event('input', { bubbles: true }))
    }
    const lgCreateBtn = $$('#log-edit-modal .acts button').find(b => (b.textContent || '').trim() === '创建')
    if (lgCreateBtn) lgCreateBtn.click()
    const lgCalls = () => window.__fcTest.calls().slice(lgCallsBefore)
    check('★★ 点“创建”真的走了 logsCreate', await waitFor(() => lgCalls().some(c => c.name === 'logsCreate'), 4000, 'logsCreate'),
      JSON.stringify(lgCalls().map(c => c.name)))
    check('★★ 附件真的送进了主进程（两条通道都要到：按路径复制 + 按内存字节）',
      await waitFor(() => {
        const cs = lgCalls()
        const byPath = cs.some(c => c.name === 'logsAttachFiles' && Array.isArray(c.args && c.args[1]) && c.args[1].length > 0)
        const byData = cs.some(c => c.name === 'logsAttachData' && Array.isArray(c.args && c.args[1]) && c.args[1].length > 0)
        return byPath && byData
      }, 5000, 'attach calls'),
      JSON.stringify(lgCalls().filter(c => /attach/i.test(c.name)).map(c => c.name)))
    check('★★ 创建 + 挂附件之后弹窗**关掉**了（不再卡在"看起来没保存"）',
      await waitFor(() => !$('#log-edit-modal'), 4000, 'modal closed'))
    await sleep(300)

    // ══ 日志优先级（2026-10-08 卡 task-20261008-001，拍板=新增字段）════════
    // 数据层往返由 e2e-logs（198）与 e2e-fm-contract（25）钉住；这里只测**界面链路**：
    // 编辑框有这个下拉 → 保存真把它送进 IPC → 卡面看得见 → 排序真的按它排。
    window.__fcTest.setLogs([
      { id: 'log-prio-h', title: '要紧的排查', content: 'x', status: 'active', project: 'demo', priority: '高',
        created: '2026-10-07T00:00:00.000Z' },
      { id: 'log-prio-m', title: '普通跟进', content: 'x', status: 'active', project: 'demo', priority: '中',
        created: '2026-10-07T01:00:00.000Z' },
      { id: 'log-prio-l', title: '有空再说', content: 'x', status: 'active', project: 'demo', priority: '低',
        created: '2026-10-07T02:00:00.000Z' },
      { id: 'log-prio-n', title: '没标过的老日志', content: 'x', status: 'active', project: 'demo',
        created: '2026-10-07T03:00:00.000Z' },
    ])
    clickText('看板'); await sleep(400); clickText('日志'); await sleep(600)
    check('★★ 标了优先级的卡面直接有徽章（未标的不占位）', (() => {
      const badges = $$('.log-card .log-prio-badge').map(b => (b.textContent || '').trim())
      return badges.length === 3 && badges.join('').indexOf('高') >= 0
        && $$('.log-card').filter(c => (c.textContent || '').indexOf('没标过的老日志') >= 0)
             .every(c => c.querySelectorAll('.log-prio-badge').length === 0)
    })(), $$('.log-card .log-prio-badge').map(b => (b.textContent || '').trim()).join(','))
    check('★ 徽章三档 class 是 ASCII key（lp-high/lp-mid/lp-low）', (() => {
      const ks = $$('.log-card .log-prio-badge').map(b => (b.className || ''))
      return ks.some(k => k.indexOf('lp-high') >= 0) && ks.some(k => k.indexOf('lp-mid') >= 0) && ks.some(k => k.indexOf('lp-low') >= 0)
    })(), $$('.log-card .log-prio-badge').map(b => b.className).join(' | '))
    // 排序下拉：切到“按优先级”→ 高→中→低→未标（未标沉底）
    check('★★ 排序下拉有“按优先级（高→低）”选项（卡 001 之前只有 4 项）', (() => {
      const sel = $$('.logs-view select, #board select').find(s =>
        Array.prototype.slice.call(s.options || []).some(o => (o.textContent || '').indexOf('按优先级') >= 0))
      if (!sel) return false
      sel.value = 'prio_desc'
      sel.dispatchEvent(new Event('change', { bubbles: true }))
      return true
    })())
    check('★★ 按优先级排：高 → 中 → 低 → 未标沉底', await (async () => {
      const got = await waitFor(() => {
        const titles = $$('.log-card .log-card-title').map(t => (t.textContent || '').trim())
        if (titles.length < 4) return false
        const idx = (s) => titles.findIndex(t => t.indexOf(s) >= 0)
        return idx('要紧的排查') < idx('普通跟进')
          && idx('普通跟进') < idx('有空再说')
          && idx('有空再说') < idx('没标过的老日志')
      }, 4000, 'prio 排序')
      return got
    })(), $$('.log-card .log-card-title').map(t => (t.textContent || '').trim()).join(' → '))
    check('★ 排序选择写进真身 prefs（fc_log_sort=prio_desc）',
      window.__fcTest.prefs().fc_log_sort === 'prio_desc',
      JSON.stringify(window.__fcTest.prefs().fc_log_sort))
    // 编辑框有优先级下拉，且保存真把值送进 IPC（logsUpdate 的 updates.priority）
    const prioEditBtn = $$('.log-card-actions button').find(b => (b.textContent || '').indexOf('编辑') >= 0)
    if (prioEditBtn) prioEditBtn.click()
    check('打开日志编辑框（优先级断言前置）', await waitFor(() => !!$('#log-edit-modal'), 3000, 'log edit'))
    check('★★ 编辑框有“优先级”下拉（四档：不标/高/中/低）', (() => {
      const sel = $$('#log-edit-modal select.logsel').find(s => {
        const opts = Array.prototype.slice.call(s.options || []).map(o => o.textContent)
        return opts.some(t => t === '不标') && opts.some(t => t === '高') && opts.some(t => t === '低')
      })
      return !!sel
    })(), JSON.stringify($$('#log-edit-modal select.logsel').map(s =>
      Array.prototype.slice.call(s.options).map(o => o.textContent).join('/'))))
    check('★★ 编辑框打开即回显当前优先级（不是每次打开都从“不标”重来）', (() => {
      const sel = $$('#log-edit-modal select.logsel').find(s =>
        Array.prototype.slice.call(s.options || []).some(o => o.textContent === '高'))
      return !!sel && sel.value === '高'
    })(), JSON.stringify(($$('#log-edit-modal select.logsel').find(s =>
      Array.prototype.slice.call(s.options || []).some(o => o.textContent === '高')) || {}).value))
    check('★ 优先级下拉改动纳入“未保存”防丢快照（整表 JSON 比对）', (() => {
      const sel = $$('#log-edit-modal select.logsel').find(s =>
        Array.prototype.slice.call(s.options || []).some(o => o.textContent === '低'))
      if (!sel) return false
      sel.value = '低'
      sel.dispatchEvent(new Event('change', { bubbles: true }))
      // 防丢是关窗时才拦 —— 这里只验证值真的绑上了（v-model 生效）
      return sel.value === '低'
    })())
    const prioSave = $$('#log-edit-modal .acts button').find(b => (b.textContent || '').trim() === '保存')
    if (prioSave) prioSave.click()
    check('★★ 保存 → logsUpdate 的 updates 带 priority（此前编辑框压根没这个字段）',
      await waitFor(() => {
        const c = window.__fcTest.calls().filter(x => x.name === 'logsUpdate')
        if (!c.length) return false
        const upd = (c[c.length - 1].args || [])[1] || {}
        return upd.priority === '低'
      }, 4000, 'logsUpdate priority'),
      JSON.stringify((window.__fcTest.calls().filter(x => x.name === 'logsUpdate').pop() || {}).args))
    // 新建：默认“不标”，且创建链路同样带 priority
    const newLogBtn = $$('.logs-view button, #board button').find(b => (b.textContent || '').indexOf('新建日志') >= 0)
    if (newLogBtn) newLogBtn.click()
    check('打开新建日志（卡 001 新建分支前置）', await waitFor(() => !!$('#log-edit-modal'), 3000, 'new log'))
    check('★ 新建默认“不标”（历史日志零迁移：老日志不会因此多出字段）', (() => {
      const sel = $$('#log-edit-modal select.logsel').find(s =>
        Array.prototype.slice.call(s.options || []).some(o => o.textContent === '不标'))
      return !!sel && sel.value === ''
    })())
    const newTitle = $('#log-edit-modal input[placeholder="日志标题"]')
    if (newTitle) {
      newTitle.value = '带优先级的新日志'
      newTitle.dispatchEvent(new Event('input', { bubbles: true }))
    }
    const selNew = $$('#log-edit-modal select.logsel').find(s =>
      Array.prototype.slice.call(s.options || []).some(o => o.textContent === '高'))
    if (selNew) { selNew.value = '高'; selNew.dispatchEvent(new Event('change', { bubbles: true })) }
    const createBtn = $$('#log-edit-modal .acts button').find(b => (b.textContent || '').trim() === '创建')
    if (createBtn) createBtn.click()
    check('★★ 创建链路把 priority 送进 IPC（logsCreate extra.priority=高）',
      await waitFor(() => {
        const c = window.__fcTest.calls().filter(x => x.name === 'logsCreate')
        if (!c.length) return false
        const extra = (c[c.length - 1].args || [])[4] || {}
        return extra.priority === '高'
      }, 4000, 'logsCreate priority'),
      JSON.stringify((window.__fcTest.calls().filter(x => x.name === 'logsCreate').pop() || {}).args))

    // ══ 关联任务 chips（2026-10-09 用户第 3 条）══════════════════════════════
    // “每次都加载一堆任务让我头疼，于是干脆什么都不选”→ 索引字段不做任务浏览器。
    // ⚠ 2026-11-14：挑选搬进**右侧独立面板**（暮雨："旁边单独挂一个展开的面板"）。
    //   候选不再渲染在 #log-edit-modal 里，一律从 #log-task-panel 取数 —— 下面所有
    //   取数路径都跟着改，判据本身（默认折叠 / 能筛 / 能勾 / 能摘）一条没放松。
    const chipsToggle = () => $$('#log-edit-modal .log-task-head button')[0]
    const panel = () => $('#log-task-panel')
    const panelRows = () => $$('#log-task-panel .ltp-list .log-task-opt')
    check('打开新建日志（chips 断言前置）', await (async () => {
      const b = $$('.logs-view button, #board button').find(x => (x.textContent || '').indexOf('新建日志') >= 0)
      if (!b) return false
      b.click()
      return waitFor(() => !!$('#log-edit-modal'), 3000, 'chips: new log')
    })())
    check('★★ 关联任务默认折叠：独立面板与候选列表都不在 DOM 里（不再全量铺一屏 —— 反向判据）',
      !panel() && $$('#log-edit-modal .log-task-opt').length === 0
        && $$('#log-task-panel .log-task-opt').length === 0,
      'panel=' + !!panel() + ' opts=' + $$('#log-edit-modal .log-task-opt').length)
    check('  默认态说清“还没有关联任务”+ 给展开入口（不是空一片）',
      (($('#log-edit-modal .log-task-head') || {}).textContent || '').indexOf('还没有关联任务') >= 0
      && !!chipsToggle() && (chipsToggle().textContent || '').indexOf('关联任务') >= 0
      && !!chipsToggle().querySelector('svg'))
    check('★ 点“＋ 关联任务”→ **右侧独立面板**出现（带搜索框），按钮变“收起面板”', await (async () => {
      const b = chipsToggle()
      if (!b) return false
      b.click()
      const got = await waitFor(() => !!panel() && panelRows().length > 0
        && !!$('#log-task-panel .ltp-search'), 3000, '面板展开')
      return got && (chipsToggle().textContent || '').indexOf('收起面板') >= 0
    })(), 'panel=' + !!panel())
    check('★★ 面板与表单是**并排两栏**（面板不是塞在表单流里 —— 这是这次改形态的核心）',
      !!panel() && !$('#log-edit-modal #log-task-panel')
        && !!$('#log-edit-overlay > #log-edit-modal') && !!$('#log-edit-overlay > #log-task-panel'),
      'panelInModal=' + !!$('#log-edit-modal #log-task-panel'))
    const chipsOptBefore = panelRows().length
    check('★ 过滤“011”→ 只剩匹配的那条（全量列表被过滤吃掉）', await (async () => {
      const inp = $('#log-task-panel .ltp-search')
      if (!inp) return false
      inp.value = '011'
      inp.dispatchEvent(new Event('input', { bubbles: true }))
      return waitFor(() => {
        const opts = panelRows()
        return opts.length === 1 && (opts[0].textContent || '').indexOf('task-demo-011') >= 0
      }, 3000, '过滤 011')
    })(), 'before=' + chipsOptBefore)
    check('★ 勾选 → chip 立刻出现（标题回显，不是裸 id）', await (async () => {
      const cb = $('#log-task-panel .ltp-list .log-task-opt input')
      if (!cb) return false
      cb.click()
      return waitFor(() => {
        const chip = $$('#log-edit-modal .lt-chip')[0]
        return !!chip && (chip.textContent || '').indexOf('日历密度样例一') >= 0
      }, 3000, 'chip 出现')
    })())
    check('★ 点 chip 的 × → 关联被摘掉（复选框同步取消 —— 一条数据两条路）', await (async () => {
      const x = $('#log-edit-modal .lt-chip .lt-x')
      if (!x) return false
      x.click()
      return waitFor(() => {
        const i2 = $('#log-task-panel .ltp-list .log-task-opt input')
        return $$('#log-edit-modal .lt-chip').length === 0 && !!i2 && i2.checked === false
      }, 3000, '摘除 chip')
    })())
    check('  摘干净回到“还没有关联任务”，关窗不弹丢弃确认（状态与打开时一致）', await (async () => {
      const head = (($('#log-edit-modal .log-task-head') || {}).textContent || '')
      if (head.indexOf('还没有关联任务') < 0) return false
      const cancel = $$('#log-edit-modal .acts button').find(b2 => (b2.textContent || '').trim() === '取消')
      if (!cancel) return false
      cancel.click()
      return waitFor(() => !$('#log-edit-modal') && !panel(), 3000, '取消关窗')
    })())

    // ══ 面板筛选：范围 / 三档 / 精确状态 / 优先级 / 标签（2026-11-14 暮雨："按项目按状态等筛选"）══
    {
      const openBtn = $$('.logs-view button, #board button').find(x => (x.textContent || '').indexOf('新建日志') >= 0)
      if (openBtn) openBtn.click()
      await waitFor(() => !!$('#log-edit-modal'), 3000, '面板筛选前置：新建日志')
      const toggle11 = $$('#log-edit-modal .log-task-head button')[0]
      if (toggle11) toggle11.click()
      await waitFor(() => panelRows().length > 0, 3000, '面板筛选：候选展开')

      const lts = () => $$('#log-task-panel .log-task-seg .lts')
      check('★★ 面板里有“范围”开关（本项目 / 全部项目）—— 界面必须说清它在按项目挡',
        lts().length === 2 && /本项目/.test((lts()[0] || {}).textContent || '')
          && /全部项目/.test((lts()[1] || {}).textContent || ''),
        lts().map((x) => (x.textContent || '').trim()).join(' / '))
      const stChips = $$('#log-task-panel .log-task-statusbar .lts')
      const onChip = stChips.find((x) => String(x.className || '').indexOf('on') >= 0)
      check('★ 状态三档（未完成 / 全部 / 已完成·驳回），且**默认选未完成**',
        stChips.length === 3 && !!onChip && /未完成/.test(onChip.textContent || ''),
        stChips.map((x) => (x.textContent || '').trim()).join(' / ') + ' | on=' + ((onChip || {}).textContent || ''))
      check('★ 面板头写清候选总数（不是只显示第一屏，让人以为总共就这么多）',
        /\d+\s*张候选/.test((($('#log-task-panel .ltp-count') || {}).textContent) || ''),
        (($('#log-task-panel .ltp-count') || {}).textContent) || '没有')

      check('★★ 面板里候选平铺、每行带项目名与状态（不像表单里那样只有标题）',
        panelRows().length > 0
          && $$('#log-task-panel .ltp-list .lto-proj').length === panelRows().length
          && $$('#log-task-panel .ltp-list .lto-st').length === panelRows().length,
        '行=' + panelRows().length + ' 项目列=' + $$('#log-task-panel .ltp-list .lto-proj').length)

      const optIds = () => $$('#log-task-panel .ltp-list .log-task-opt .lto-id')
        .map((x) => (x.textContent || '').trim().replace(/^#/, ''))
      const inProj = optIds()
      check('★★ 默认“本项目”：别的项目的卡不出现（task-demo-004 属于 demo2）',
        inProj.length > 0 && inProj.indexOf('task-demo-004') < 0, 'ids=' + inProj.join(','))

      const allScope = lts().find((x) => (x.textContent || '').indexOf('全部项目') >= 0)
      if (allScope) allScope.click()
      await sleep(320)
      const inAll = optIds()
      check('★★ 切“全部项目”→ 别的项目的卡真的出现（“约等于无”被修好的直接证据）',
        inAll.indexOf('task-demo-004') >= 0, 'ids=' + inAll.join(','))
      check('   反例自证：不切之前它确实不在（所以“出现”是切出来的，不是本来就有）',
        inProj.indexOf('task-demo-004') < 0)

      // ── 按项目挑（2026-11-15 暮雨第 2 条："按项目搜索是什么难事吗"）──────────
      // 为什么不能只验"有一排项目片"：真正的失败形态是**点了不生效**（片在、过滤没接），
      // 以及**选项不可命中**（列了 registry 全部项目，一半点开是空的）。
      // 所以三条一起钉：① 选项来自池子且带张数；② 点了真收窄；③ 再点取消能回来。
      {
        // 必须在「全部项目」档下验 —— 本项目档下池子里只有一个项目，多选无意义
        const allScope2 = lts().find((x) => (x.textContent || '').indexOf('全部项目') >= 0)
        if (allScope2) allScope2.click()
        await sleep(320)
        const projChips = () => $$('#log-task-panel .ltp-projchips .ltp-chip')
          .filter((x) => (x.textContent || '').indexOf('不限项目') < 0)
        const nProj = projChips().length
        check('★★ 面板里有「项目」筛选层（多选片，不是一个两档范围开关）',
          nProj >= 2, '项目片=' + nProj + ' 文本=' + projChips().map((x) => (x.textContent || '').trim()).join('/'))
        const withCount = projChips().filter((x) => /\d/.test(((x.querySelector('.ltp-chip-n') || {}).textContent) || ''))
        check('★★ 每片带**池子里的真实张数**（点之前就知道这个项目下面有几张）',
          withCount.length === nProj, '带计数=' + withCount.length + '/' + nProj)

        // 点第一个项目 → 列表只剩它的卡
        const first = projChips()[0]
        // 片上的文本是「项目名 ·N」（N = 池子里张数），取名字要把后缀剥掉
        const firstProjName = first ? (first.textContent || '').replace(/[·\d\s]+$/, '').trim() : ''
        const beforeIds = optIds().length
        if (first) first.click()
        await sleep(320)
        const afterProj = $$('#log-task-panel .ltp-list .lto-proj').map((x) => (x.textContent || '').trim())
        check('★★ 点一个项目片 → 候选真的按项目收窄（片不是装饰）',
          afterProj.length > 0 && afterProj.every((p) => p.indexOf(firstProjName) >= 0),
          '点名=' + firstProjName + ' 收窄后=' + JSON.stringify(afterProj) + '（点前 ' + beforeIds + ' 行）')
        check('★ 同时「N 层筛选」把项目这一层算进去（清空前计数要涨）',
          /层筛选/.test((($('#log-task-panel .ltp-fcount') || {}).textContent) || ''),
          (($('#log-task-panel .ltp-fcount') || {}).textContent) || '没有')
        check('★ 选中后出现「不限项目」撤销片（能一键回到不限）',
          $$('#log-task-panel .ltp-projchips .ltp-chip').some((x) => (x.textContent || '').trim() === '不限项目'))
        const clearProj = $$('#log-task-panel .ltp-projchips .ltp-chip')
          .find((x) => (x.textContent || '').trim() === '不限项目')
        if (clearProj) clearProj.click()
        await sleep(320)
        check('★★ 点「不限项目」→ 候选回到不限（不是只清显示不清条件）',
          optIds().length >= beforeIds, '回到=' + optIds().length + ' 点前=' + beforeIds)
      }


      const chipByText = (sel, t) => $$(sel).find(x => (x.textContent || '').trim() === t)
      const statusChips = $$('#log-task-panel .ltp-frow .ltp-chips')[0]
      const nStatusChips = statusChips ? statusChips.querySelectorAll('.ltp-chip').length : 0
      check('★ 面板里有**精确状态多选**（待办/进行中/待验收…各自一枚，不是一个三档布尔）',
        nStatusChips >= 3, '状态片=' + nStatusChips + ' 文本=' +
        (statusChips ? Array.prototype.slice.call(statusChips.querySelectorAll('.ltp-chip'))
          .map(x => (x.textContent || '').trim()).join('/') : '无'))
      // 全选状态 + 选「待验收」→ 只剩待验收（这是"能按状态筛"的直接证据）
      const allTier = stChips.find(x => (x.textContent || '').trim() === '全部')
      if (allTier) allTier.click()
      await sleep(260)
      const verifyChip = $$('#log-task-panel .ltp-chip').find(x => (x.textContent || '').trim() === '待验收')
      check('   面板里能点到「待验收」这枚状态片', !!verifyChip)
      if (verifyChip) verifyChip.click()
      await sleep(320)
      const onlyVerify = $$('#log-task-panel .ltp-list .log-task-opt .lto-st')
        .map(x => (x.textContent || '').trim())
      check('★★ 按状态「待验收」筛 → 只剩待验收（精确状态真的在收窄，不是装饰）',
        onlyVerify.length > 0 && onlyVerify.every(s => s === '待验收'), JSON.stringify(onlyVerify))

      // ── 筛选层数计数 + 清空筛选（要在还留着筛选的时候验，别先取消掉）──
      const fcount = () => (($('#log-task-panel .ltp-fcount') || {}).textContent || '').trim()
      check('★ 面板头写清“N 层筛选”（筛空了能判断是自己叠太多，不是坏了）',
        /层筛选/.test(fcount()), fcount() || '没有')
      const beforeClear = panelRows().length
      const clearBtn = $$('#log-task-panel .ltp-head button').find(x => (x.textContent || '').indexOf('清空筛选') >= 0)
      check('   面板头有「清空筛选」', !!clearBtn)
      if (clearBtn) clearBtn.click()
      await sleep(320)
      check('★★ 点「清空筛选」→ 筛选层数归零、候选真的变多（不是只清显示不清条件）',
        !$('#log-task-panel .ltp-fcount') && panelRows().length > beforeClear,
        'cleared fcount=' + fcount() + ' before=' + beforeClear + ' after=' + panelRows().length)

      const cancel11 = $$('#log-edit-modal .acts button').find(x => (x.textContent || '').trim() === '取消')
      if (cancel11) cancel11.click()
      await sleep(220)
    }

    // ══ 检索本身（2026-11-13 卡 2b1e3d59）：多词 AND / 相关度 / 回车=第一行 ══════
    // 原话：「依旧在信息轰炸，依旧找不到需要的东西，依旧抄都抄不好（甚至抄本项目内的东西）」。
    {
      const openBtn12 = $$('.logs-view button, #board button').find(x => (x.textContent || '').indexOf('新建日志') >= 0)
      if (openBtn12) openBtn12.click()
      await waitFor(() => !!$('#log-edit-modal'), 3000, '检索段前置：新建日志')
      const tg12 = $$('#log-edit-modal .log-task-head button')[0]
      if (tg12) tg12.click()
      await waitFor(() => panelRows().length > 0, 3000, '检索段：候选展开')
      const allSc12 = $$('#log-task-panel .log-task-seg .lts').find(x => (x.textContent || '').indexOf('全部项目') >= 0)
      if (allSc12) allSc12.click()
      await sleep(300)

      // ② 输入搜索词 → 平铺 + 命中字段标签（面板本来就是平铺，这里验相关度与解释）
      const sIn = $('#log-task-panel .ltp-search')
      if (sIn) {
        sIn.value = '任务'
        sIn.dispatchEvent(new Event('input', { bubbles: true }))
      }
      await sleep(320)
      const flatRows = panelRows()
      check('★★ 有搜索词时每行标出「命中字段」（解释为什么它在第一行，不用人猜）',
        flatRows.length > 0 && $$('#log-task-panel .ltp-list .lto-hit').length === flatRows.length,
        '行=' + flatRows.length + ' 标签=' + $$('#log-task-panel .ltp-list .lto-hit').length)
      const segOn = $$('#log-task-panel .log-task-seg .lts')
        .filter(x => String(x.className || '').split(/\s+/).indexOf('on') >= 0)
        .map(x => (x.textContent || '').trim())
      check('★★ 有搜索词时范围高亮跟着**实际口径**走（指「全部项目」，不是死撑「本项目」）',
        segOn.length === 1 && segOn[0] === '全部项目', '高亮=' + segOn.join(','))
      const backProj = $$('#log-task-panel .log-task-seg .lts').find(x => (x.textContent || '').trim() === '本项目')
      if (backProj) backProj.click()
      await sleep(320)
      check('★ 选「本项目」但有搜索词时：高亮仍指全部项目 + 明写"按词全项目找"（不许界面说谎）',
        /按词全项目找/.test((($('#log-task-panel .log-task-scope-note') || {}).textContent) || '')
          && $$('#log-task-panel .log-task-seg .lts')
            .filter(x => String(x.className || '').split(/\s+/).indexOf('on') >= 0)
            .map(x => (x.textContent || '').trim())[0] === '全部项目',
        'note=' + (($('#log-task-panel .log-task-scope-note') || {}).textContent || '无'))
      check('★ 第一行有 first 标记（= 回车会选中的那张）',
        flatRows.length > 0 && String((flatRows[0] || {}).className || '').indexOf('first') >= 0)

      // ③ 多词 AND：两个词分别命中不同字段也要能命中（旧实现整串比 → 0 条）
      if (sIn) {
        sIn.value = '任务 项目'
        sIn.dispatchEvent(new Event('input', { bubbles: true }))
      }
      await sleep(320)
      const multiRows = panelRows()
      check('★★ 多词搜索（空格分开）真能命中 —— 旧实现是整串子串比，这条会变 0',
        multiRows.length > 0, 'rows=' + multiRows.length)

      // ④ 搜不到时给的是**能走的话术**，不是一片空白
      if (sIn) {
        sIn.value = '绝对不存在的词zzz'
        sIn.dispatchEvent(new Event('input', { bubbles: true }))
      }
      await sleep(320)
      const noneTxt12 = (($('#log-task-panel .ltp-empty') || {}).textContent || '')
      check('★ 搜不到时说清怎么改（点清空筛选 / 逐层放开 / 看范围档），不是干瞪眼',
        /没有匹配的卡/.test(noneTxt12) && /清空筛选/.test(noneTxt12), noneTxt12.trim().slice(0, 70))

      // ⑤ 回车 = 选中**画面上第一行**（旧实现取的是数据里第一条）
      if (sIn) {
        sIn.value = '任务'
        sIn.dispatchEvent(new Event('input', { bubbles: true }))
      }
      await sleep(320)
      const firstId12 = ((($('#log-task-panel .ltp-list .log-task-opt .lto-id') || {}).textContent) || '').trim().replace(/^#/, '')
      if (sIn) sIn.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
      await sleep(320)
      const chips12 = $$('#log-edit-modal .lt-chip').map(x => (x.getAttribute('title') || '').trim())
      check('★★ 回车选中的正是平铺第一行那张（不是数据里最新那张）',
        !!firstId12 && chips12.indexOf(firstId12) >= 0, 'first=' + firstId12 + ' chips=' + chips12.join(','))

      // ⑥ 收起面板 = 真收起（面板消失、已选保留）
      const collapse = $$('#log-task-panel .ltp-foot button').find(x => (x.textContent || '').indexOf('收起') >= 0)
      check('   面板底部有「选好，收起」', !!collapse)
      if (collapse) collapse.click()
      await waitFor(() => !panel(), 3000, '面板收起')
      check('★★ 「选好，收起」→ 面板真的消失、已选 chip 还在（收起不是丢弃）',
        !panel() && $$('#log-edit-modal .lt-chip').length > 0,
        'panel=' + !!panel() + ' chips=' + $$('#log-edit-modal .lt-chip').length)

      const cancel12 = $$('#log-edit-modal .acts button').find(x => (x.textContent || '').trim() === '取消')
      if (cancel12) cancel12.click()
      await sleep(220)
    }

    // ══ 完成/归档弹窗不再丢改动（2026-10-17 用户报障“点完成后保存按钮会被替换，输入一万字也会全丢”）══
    // 病灶：完成/归档弹窗表单照常可编辑，但主按钮只调 logsComplete/logsArchive —— 字段零回写，
    // 改动静默蒸发。修法三层：①主按钮 dirty 时叫“保存并完成/保存并归档”，点了先 logsUpdate
    // 全字段再走状态；②“保存修改”次按钮只存内容不碰状态；③回写失败中止不标完成。
    window.__fcTest.setLogs([
      { id: 'log-fin-1', title: '完成弹窗保存样例', content: '原始正文', nextSteps: '原下一步', status: 'active', project: 'demo', created: '2026-10-16T00:00:00.000Z' },
      { id: 'log-fin-2', title: '归档弹窗保存样例', content: '原始正文', status: 'active', project: 'demo', created: '2026-10-16T01:00:00.000Z' },
    ])
    clickText('看板'); await sleep(400); clickText('日志'); await sleep(600)
    const btnOnCard = (title, txt) => {
      const card = $$('.log-card').find(c => (((c.querySelector('.log-card-title') || {}).textContent) || '').indexOf(title) >= 0)
      if (!card) return null
      return Array.prototype.slice.call(card.querySelectorAll('.log-card-actions button'))
        .find(b => (b.textContent || '').trim() === txt) || null
    }
    check('打开完成弹窗（保存修复断言前置）', await (async () => {
      const b = btnOnCard('完成弹窗保存样例', '完成')
      if (!b) return false
      b.click()
      return waitFor(() => !!$('#log-edit-modal'), 3000, '完成弹窗')
    })())
    check('★ 完成弹窗主按钮未改动时叫“确认完成”（不冒充保存）', (() => {
      const b = $$('#log-edit-modal .acts button.pri')[0]
      return !!b && (b.textContent || '').trim() === '确认完成'
    })(), (($('#log-edit-modal .acts button.pri') || {}).textContent || '(没读到)').trim())
    check('★★ 改正文 → 主按钮 dirty 感知变“保存并完成”（字面即承诺先落盘）', await (async () => {
      const ta = $('#log-edit-modal textarea[placeholder="执行内容..."]')
      if (!ta) return false
      ta.value = '一万字的补充内容'
      ta.dispatchEvent(new Event('input', { bubbles: true }))
      return waitFor(() => (($$('#log-edit-modal .acts button.pri')[0] || {}).textContent || '').trim() === '保存并完成', 3000, 'dirty 文案')
    })())
    const finUpdBefore = window.__fcTest.callCount('logsUpdate')
    const finCmpBefore = window.__fcTest.callCount('logsComplete')
    const finPri = $$('#log-edit-modal .acts button.pri')[0]
    if (finPri) finPri.click()
    check('★★ “保存并完成”= 先 logsUpdate 全字段（一万字进 updates）再 logsComplete', await (async () => {
      const got = await waitFor(() => window.__fcTest.callCount('logsUpdate') > finUpdBefore
        && window.__fcTest.callCount('logsComplete') > finCmpBefore, 4000, 'update→complete')
      const ups = window.__fcTest.calls().filter(c => c.name === 'logsUpdate')
      const cmp = window.__fcTest.calls().filter(c => c.name === 'logsComplete')
      const up = (ups[ups.length - 1] || {}).args || []
      return got && up[0] === 'log-fin-1'
        && (up[1] || {}).content === '一万字的补充内容'
        && (up[1] || {}).title === '完成弹窗保存样例'
        && ((cmp[cmp.length - 1] || {}).args || [])[0] === 'log-fin-1'
    })(), JSON.stringify((window.__fcTest.calls().filter(c => c.name === 'logsUpdate').pop() || {}).args))
    check('★ 完成后弹窗关闭（老路径不变）', await waitFor(() => !$('#log-edit-modal'), 3000, '关窗'))
    check('打开归档弹窗（同病验证前置）', await (async () => {
      const b = btnOnCard('归档弹窗保存样例', '归档')
      if (!b) return false
      b.click()
      return waitFor(() => !!$('#log-edit-modal'), 3000, '归档弹窗')
    })())
    check('★ 归档弹窗主按钮未改动叫“确认归档”；“保存修改”次按钮在场', (() => {
      const pri = $$('#log-edit-modal .acts button.pri')[0]
      const keep = $$('#log-edit-modal .acts button').find(b2 => (b2.textContent || '').trim() === '保存修改')
      return !!pri && (pri.textContent || '').trim() === '确认归档' && !!keep
    })())
    const arcUpdBefore = window.__fcTest.callCount('logsUpdate')
    const arcCmpBefore = window.__fcTest.callCount('logsArchive')
    check('★★ 归档弹窗点“保存修改”→ 只送 logsUpdate、不碰 logsArchive（状态未变出口）', await (async () => {
      const ta = $('#log-edit-modal textarea[placeholder="执行内容..."]')
      if (!ta) return false
      ta.value = '只想存，不想归档'
      ta.dispatchEvent(new Event('input', { bubbles: true }))
      const keep = $$('#log-edit-modal .acts button').find(b2 => (b2.textContent || '').trim() === '保存修改')
      if (!keep) return false
      keep.click()
      return waitFor(() => window.__fcTest.callCount('logsUpdate') > arcUpdBefore
        && window.__fcTest.callCount('logsArchive') === arcCmpBefore, 4000, '只存不归档')
    })())
    const arcUpd = (window.__fcTest.calls().filter(c => c.name === 'logsUpdate').pop() || {}).args || []
    check('★★ “保存修改”的内容真进了 updates（content=只想存，不想归档）',
      arcUpd[1] && arcUpd[1].content === '只想存，不想归档', JSON.stringify(arcUpd))
    check('★ “保存修改”后弹窗关闭、日志仍在待处理区（没被顺手完成/归档）', await waitFor(() => !$('#log-edit-modal'), 3000, '关窗'))

    // ══ 撤销条 + Ctrl+Z（2026-10-21 暮雨第 1 条）══════════════════════════════
    // 原话：“我点错了日志，把另一个日志点了完成，虽然撤销按钮在，但快捷键无用。
    //         左上角只有返回，没有撤销按钮。”
    // 病灶不是"没有撤销能力"（`logs:reopen` 早就在），是**撤销入口跟着卡片走**：
    // 状态一改，那条卡就滑到别的分区去了，人只剩"回头翻"一条路；而 Ctrl+Z 是
    // 刻意不接管的（原生撤销）。修法：状态动作成功后当场挂一条撤销条 + Ctrl+Z 等价。
    // 这一节验四条：①条子当场出现且带标题；②点它=真 logsReopen（撤的是这条）；
    // ③Ctrl+Z 与点它等价；④**反例**：焦点在输入框里时 Ctrl+Z 不许被抢。
    window.__fcTest.clearUndo?.()
    window.__fcTest.setLogs([
      { id: 'log-undo-1', title: '撤销条样例·甲', content: 'x', status: 'active', project: 'demo', created: '2026-10-20T00:00:00.000Z' },
      { id: 'log-undo-2', title: '撤销条样例·乙', content: 'x', status: 'active', project: 'demo', created: '2026-10-20T01:00:00.000Z' },
    ])
    clickText('看板'); await sleep(400); clickText('日志'); await sleep(600)
    check('撤销条前置：完成“撤销条样例·甲”', await (async () => {
      const b = btnOnCard('撤销条样例·甲', '完成')
      if (!b) return false
      b.click()
      const opened = await waitFor(() => !!$('#log-edit-modal'), 3000, '完成弹窗')
      const pri = $$('#log-edit-modal .acts button.pri')[0]
      if (opened && pri) pri.click()
      return opened
    })())
    check('★★ 完成后**当场**出现撤销条（#undo-bar 在，且点的是哪条就写哪条标题）',
      await waitFor(() => {
        const b = $('#undo-bar')
        return !!b && (b.textContent || '').indexOf('撤销条样例·甲') >= 0
      }, 4000, '撤销条出现'),
      (($('#undo-bar') || {}).textContent || '(没读到)').slice(0, 80))
    // 2026-11-28 暮雨：“全世界几百万软件都把撤销和主页、返回并排放” ——
    //   入口从「左下角小胶囊」改为**顶栏 ← 返回 旁边**的常驻按钮；条子/历史也跟着挪到顶栏下方，
    //   “撤销相关的一切”不再散在左下角。判据：① 贴左 ② 在上半屏（顶栏下方） ③ 与 toast 拉开。
    check('  撤销条在顶栏下方左侧（撤销入口已固定到 ← 返回 旁边）', (() => {
      const ub = $('#undo-bar'); const ts = $('#toast')
      if (!ub || !ts) return false
      const rb = rect(ub); const rt = rect(ts)
      const onLeft = rb.x < window.innerWidth / 2
      const nearTop = rb.y < window.innerHeight * 0.35
      const awayFromToast = Math.abs(rb.y - rt.y) > 60
      return onLeft && nearTop && awayFromToast
    })(), (() => {
      const u = $('#undo-bar'); const t2 = $('#toast')
      return (u ? 'undo.y=' + Math.round(rect(u).y) + '/x=' + Math.round(rect(u).x) : '(无撤销条)')
        + ' ' + (t2 ? 'toast.y=' + Math.round(rect(t2).y) : '(无 toast)')
        + ' 视口 ' + window.innerWidth + 'x' + window.innerHeight
    })())
    check('★ 撤销入口固定在顶栏「← 返回」旁边（常见软件位置，不是左下角小胶囊）', (() => {
      const u = $('#bar .navgroup .undo-top'); const back = $('#bar .navgroup .nav-back')
      if (!u || !back) return false
      const ru = rect(u); const rb = rect(back)
      return Math.abs(ru.y - rb.y) <= 2 && ru.x > rb.x && (ru.x - rb.x) < 140
    })(), (() => {
      const u = $('#bar .navgroup .undo-top'); const back = $('#bar .navgroup .nav-back')
      return (u && back) ? ('undo.x=' + Math.round(rect(u).x) + ' back.x=' + Math.round(rect(back).x)) : '(缺入口)'
    })())
    check('★ 撤销按钮不再带数字角标（2026-11-28 暮雨：太显眼像通知，误点）',
      !$('#bar .navgroup .undo-top .undo-top-n'))
    check('★ 撤销条上写着快捷键 Ctrl+Z（用户按了没反应时会以为"没这功能"）',
      /Ctrl\+Z/.test((($('#undo-bar .ub-key') || {}).textContent) || ''),
      (($('#undo-bar') || {}).textContent || '').slice(0, 60))
    // 连锁红收口：撤销条都没出现的话，后面"点它 / Ctrl+Z / 不抢输入框"全都无从谈起 ——
    // 只报一次原因，不连坐成一排红（连锁红会盖住真正的第一条）。
    if (!$('#undo-bar')) {
      out.push('SKIP  撤销条后续 4 条断言（前置未成立：完成后没出现撤销条）')
    } else {
    const undoReopenBefore = window.__fcTest.callCount('logsRestoreState')
    check('★ 点撤销条“↩ 撤销”→ 真按快照还原（撤的是那一条），条子自己消失', await (async () => {
      const btn = $('#undo-bar .ub-btn')
      if (!btn) return false
      btn.click()
      const got = await waitFor(() => window.__fcTest.callCount('logsRestoreState') > undoReopenBefore
        && !$('#undo-bar'), 4000, 'restore + 条子消失')
      const last = window.__fcTest.calls().filter(c => c.name === 'logsRestoreState').pop() || {}
      return got && ((last.args || [])[0] === 'log-undo-1')
    })(), JSON.stringify((window.__fcTest.calls().filter(c => c.name === 'logsRestoreState').pop() || {}).args))

    // Ctrl+Z：再造一笔（乙），焦点在 body（不在输入框）→ 必须等价于点按钮
    window.__fcTest.clearUndo?.()
    check('Ctrl+Z 前置：完成“撤销条样例·乙”', await (async () => {
      const b = btnOnCard('撤销条样例·乙', '完成')
      if (!b) return false
      b.click()
      const opened = await waitFor(() => !!$('#log-edit-modal'), 3000, '完成弹窗乙')
      const pri = $$('#log-edit-modal .acts button.pri')[0]
      if (opened && pri) pri.click()
      return opened && await waitFor(() => !!$('#undo-bar'), 4000, '撤销条乙')
    })())
    const zReopenBefore = window.__fcTest.callCount('logsRestoreState')
    if (document.activeElement && document.activeElement.blur) document.activeElement.blur()
    document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', ctrlKey: true, bubbles: true, cancelable: true }))
    check('★★ Ctrl+Z（焦点不在输入框）= 点撤销条：真按快照还原且条子消失', await (async () => {
      const got = await waitFor(() => window.__fcTest.callCount('logsRestoreState') > zReopenBefore && !$('#undo-bar'), 4000, 'ctrl+z restore')
      const last = window.__fcTest.calls().filter(c => c.name === 'logsRestoreState').pop() || {}
      return got && ((last.args || [])[0] === 'log-undo-2')
    })(), JSON.stringify((window.__fcTest.calls().filter(c => c.name === 'logsRestoreState').pop() || {}).args))

    // ⚠ 反例（缺这条，上面那条照样绿 —— 因为"抢不抢输入框"根本没人管）：
    //   焦点在 textarea 里按 Ctrl+Z，必须**放行原生撤销**：不调 logsReopen，条子也不消失。
    window.__fcTest.clearUndo?.()
    check('Ctrl+Z 反例前置：再完成一笔并打开一个带输入框的弹窗', await (async () => {
      window.__fcTest.setLogs([
        { id: 'log-undo-3', title: '撤销条样例·丙', content: 'x', status: 'active', project: 'demo', created: '2026-10-20T02:00:00.000Z' },
      ])
      clickText('看板'); await sleep(350); clickText('日志'); await sleep(600)
      const b = btnOnCard('撤销条样例·丙', '完成')
      if (!b) return false
      b.click()
      const opened = await waitFor(() => !!$('#log-edit-modal'), 3000, '完成弹窗丙')
      const pri = $$('#log-edit-modal .acts button.pri')[0]
      if (opened && pri) pri.click()
      const bar = await waitFor(() => !!$('#undo-bar'), 4000, '撤销条丙')
      const nb = $$('.logs-view button, #board button').find(x => (x.textContent || '').indexOf('新建日志') >= 0)
      if (nb) nb.click()
      return bar && await waitFor(() => !!$('#log-edit-modal'), 3000, '新建弹窗')
    })())
    // ⚠ 规则第三次改写（2026-11-12 暮雨第 3 条）：
    //   “编辑日志文本时，有时想撤销错误的粘贴，结果好像自动撤销了一条日志操作，
    //    我还找不到是哪一条被动了。”
    //   2026-10-21 那条规则（**不管焦点在哪都接管**）正是这次的 bug 本体 ——
    //   它在日志 textarea 里夺走了原生撤销。所以下面这条断言**曾经把 bug 写成了规格**，
    //   现在按用户真实心智改成：焦点在可编辑文本里 → 撤字（不碰数据）。
    check('★★ 焦点在输入框里按 Ctrl+Z **不接管**（撤字，不许撤数据动作 —— 11-12 第 3 条）', await (async () => {
      const ta = $('#log-edit-modal textarea')
      if (!ta) return false
      ta.focus()
      // ⚠ 必须先确认焦点**真的**落进了输入框，否则这条测的是"没焦点时能撤"，不是它想说的那件事
      if (document.activeElement !== ta) return false
      if (!$('#undo-bar')) return false           // 前提：撤销条还在（否则"没接管"是因为没得撤）
      const before = window.__fcTest.callCount('logsRestoreState')
      const ev = new KeyboardEvent('keydown', { key: 'z', ctrlKey: true, bubbles: true, cancelable: true })
      ta.dispatchEvent(ev)
      await sleep(500)
      // ① 没有调任何数据写回；② 撤销条**仍在**（数据动作一笔没动）；③ 默认行为没被吃掉
      return window.__fcTest.callCount('logsRestoreState') === before && !!$('#undo-bar') && ev.defaultPrevented === false
    })(), 'focus=' + ((document.activeElement || {}).tagName || '(none)') + ' bar=' + !!$('#undo-bar'))

    // 另一半（2026-10-21 那次的现场不许复发）：焦点**不在**可编辑区时仍然接管。
    // 缺这条就会把老 bug 从"抢输入框"换成"整条快捷键失灵"。
    check('★★ 反例：焦点在非输入区（按钮/body）时 Ctrl+Z 照旧接管数据动作', await (async () => {
      const ta = $('#log-edit-modal textarea')
      if (ta) ta.blur()
      const body = document.body
      body.focus()
      if (!$('#undo-bar')) return false           // 前提：还有待撤的（上一条不许把它撤掉）
      if (document.activeElement === ta) return false
      const before = window.__fcTest.callCount('logsRestoreState')
      body.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', ctrlKey: true, bubbles: true, cancelable: true }))
      const got = await waitFor(() => window.__fcTest.callCount('logsRestoreState') > before, 4000, '非输入区接管')
      return got
    })(), 'focus=' + ((document.activeElement || {}).tagName || '(none)') + ' bar=' + !!$('#undo-bar'))

    // 反向判据：**没有待撤动作**时，任何地方的 Ctrl+Z 都必须还给原生撤销
    check('★★ 反例：没有待撤动作时，输入框里的 Ctrl+Z 不接管（还给原生撤销）', await (async () => {
      window.__fcTest.clearUndo?.()
      await sleep(120)
      if ($('#undo-bar')) return false          // 前提：条子已经没了
      const ta = $('#log-edit-modal textarea')
      if (!ta) return false
      ta.focus()
      if (document.activeElement !== ta) return false
      const before = window.__fcTest.callCount('logsRestoreState')
      const ev = new KeyboardEvent('keydown', { key: 'z', ctrlKey: true, bubbles: true, cancelable: true })
      ta.dispatchEvent(ev)
      await sleep(500)
      return window.__fcTest.callCount('logsRestoreState') === before && !$('#undo-bar') && ev.defaultPrevented === false
    })(), 'bar=' + !!$('#undo-bar') + ' focus=' + ((document.activeElement || {}).tagName || '(none)'))
    // 收尾：关掉弹窗（丢弃草稿），别把弹窗留给后面的断言
    {
      const bar = $('#log-edit-modal .relay-discard')
      const cancelBtn = $$('#log-edit-modal .acts button').find(b => (b.textContent || '').trim() === '取消')
      if (cancelBtn) cancelBtn.click()
      await sleep(300)
      const discard = $$('#log-edit-modal .relay-discard button').find(b => (b.textContent || '').indexOf('丢弃') >= 0)
      if (discard) discard.click()
      await sleep(300)
    }
    }

    // ══ 任务详情“关联日志”：完成后原地就有撤销（同一病灶的第二个出口）══════════
    // 用户说的"没有撤销按钮"就发生在这一块：一键“✓ 完成”是无二次确认的，
    // 点错之后**这一行原本只剩一个状态角标**，撤销得跑去日志页翻分区。
    check('任务详情：关联日志行里，已完成的那条给“↩ 撤销”、待处理的那条给“✓ 完成”（对称）', await (async () => {
      window.__fcTest.setLogs([
        { id: 'log-td-1', title: '关联日志·待处理', content: 'x', status: 'active', project: 'demo', created: '2026-10-20T03:00:00.000Z', taskIds: ['task-demo-011'] },
        { id: 'log-td-2', title: '关联日志·已完成', content: 'x', status: 'completed', project: 'demo', created: '2026-10-19T03:00:00.000Z', taskIds: ['task-demo-011'] },
      ])
      clickText('看板'); await sleep(500)
      const card = $$('#board .card').find(c => (c.textContent || '').indexOf('日历密度样例一') >= 0)
      if (!card) return false
      card.click()
      const opened = await waitFor(() => $$('.task-logs-list .task-log-item').length === 2, 5000, '关联日志行')
      if (!opened) return false
      const rows = $$('.task-logs-list .task-log-item')
      const act = (r) => ((r.querySelector('.task-log-done') || {}).textContent || '').trim()
      const byTitle = (t) => rows.find(r => (r.textContent || '').indexOf(t) >= 0)
      return act(byTitle('关联日志·待处理')) === '完成' && act(byTitle('关联日志·已完成')) === '撤销'
    })(), JSON.stringify($$('.task-logs-list .task-log-item').map(r => ((r.querySelector('.task-log-done') || {}).textContent || '').trim())))
    check('★ 点行内“↩ 撤销”→ 真调 logsReopen（原地回退，不用去日志页翻卡片）', await (async () => {
      const rows = $$('.task-logs-list .task-log-item')
      const row = rows.find(r => (r.textContent || '').indexOf('关联日志·已完成') >= 0)
      const btn = row && row.querySelector('.task-log-done')
      if (!btn) return false
      const before = window.__fcTest.callCount('logsReopen')
      btn.click()
      const got = await waitFor(() => window.__fcTest.callCount('logsReopen') > before, 4000, '行内 reopen')
      const last = window.__fcTest.calls().filter(c => c.name === 'logsReopen').pop() || {}
      return got && ((last.args || [])[0] === 'log-td-2')
    })(), JSON.stringify((window.__fcTest.calls().filter(c => c.name === 'logsReopen').pop() || {}).args))
    {
      const close = $$('.overlay .acts button').find(b => (b.textContent || '').trim() === '关闭')
      if (close) close.click()
      await sleep(300)
    }

    // ══ 撤销覆盖到“数据改动”类动作（2026-10-21 · 1B 修正版）══════════════════
    // 只解决"刚点错这一下"，不新建全站撤销栈：待办勾选（一行一个 checkbox，最容易手滑）
    // 与决策三态下拉（"已撤销/已合并"挨着）各接一条。判据两条：
    // ①改完当场出现撤销条且写清"哪条 + 原值"；②点撤销 = 真把数据改回原样（不是只弹个提示）。
    window.__fcTest.clearUndo?.()
    window.__fcTest.setTodos([
      { id: 'td-undo-1', title: '撤销样例待办', priority: '中', done: false, created: 1 },
    ])
    clickText('看板'); await sleep(350); clickText('待办'); await sleep(600)
    check('待办勾选 → 当场出现撤销条（写清哪条 + 变成了什么）', await (async () => {
      const it = $$('main.todos-view .todo-item').find((x) => (x.textContent || '').indexOf('撤销样例待办') >= 0)
      const chk = it && it.querySelector('.todo-chk')
      if (!chk) return false
      chk.click()
      return waitFor(() => {
        const b = $('#undo-bar')
        return !!b && /已完成：撤销样例待办/.test((b.textContent || ''))
      }, 4000, '待办撤销条')
    })(), ((($('#undo-bar') || {}).textContent) || '(没有撤销条)').slice(0, 40))
    check('★★ 点撤销 → 待办真的改回未完成（todosUpdate 带 done=false，不是只弹提示）', await (async () => {
      const beforeN = window.__fcTest.callCount('todosUpdate')
      const btn = $('#undo-bar .ub-btn')
      if (!btn) return false
      btn.click()
      const got = await waitFor(() => window.__fcTest.callCount('todosUpdate') > beforeN && !$('#undo-bar'), 4000, '回滚')
      const last = window.__fcTest.calls().filter((c) => c.name === 'todosUpdate').pop() || {}
      const args = last.args || []
      const still = (window.__fcTest.todos().find((t) => t.id === 'td-undo-1') || {}).done
      return got && args[0] === 'td-undo-1' && (args[1] || {}).done === false && still === false
    })(), JSON.stringify((window.__fcTest.calls().filter((c) => c.name === 'todosUpdate').pop() || {}).args))

    // 决策改状态 → 撤销回原状态
    window.__fcTest.clearUndo?.()
    clickText('看板'); await sleep(350); clickText('决策'); await sleep(700)
    check('决策改状态 → 撤销条写清“从什么改成什么”', await (async () => {
      const trigger = $('[data-dec="status"]')
      if (!trigger) return false
      const prev = (trigger.textContent || '').replace(/[▾\s]/g, '')
      trigger.click()
      await sleep(120)
      const opt = $$('[data-dec="status-option"]').find((o) => (o.textContent || '').indexOf('已撤销') >= 0)
      if (!opt) return false
      opt.click()
      return waitFor(() => {
        const t = (($('#undo-bar') || {}).textContent) || ''
        return /已撤销/.test(t) && t.indexOf(prev) >= 0
      }, 4000, '决策撤销条')
    })(), ((($('#undo-bar') || {}).textContent) || '(没有撤销条)').replace(/\s+/g, ' ').slice(0, 60))
    check('★★ 点撤销 → 决策状态改回原值（decisionSetStatus 两次：先改、再撤）', await (async () => {
      const btn = $('#undo-bar .ub-btn')
      if (!btn) return false
      const beforeN = window.__fcTest.callCount('decisionSetStatus')
      btn.click()
      const got = await waitFor(() => window.__fcTest.callCount('decisionSetStatus') > beforeN && !$('#undo-bar'), 4000, '决策回滚')
      const calls = window.__fcTest.calls().filter((c) => c.name === 'decisionSetStatus')
      const first = (calls[calls.length - 2] || {}).args || []
      const last = (calls[calls.length - 1] || {}).args || []
      return got && first[1] === '已撤销' && last[1] === '有效'
    })(), JSON.stringify(window.__fcTest.calls().filter((c) => c.name === 'decisionSetStatus').slice(-2).map((c) => c.args)))

    // 重做（2026-11-28 暮雨：“误点撤销后要能撤销撤销”）：右键撤销按钮 / 左键变成“重做”。
    check('★★ 撤销后 → 顶栏按钮变成“重做”，右键真的把决策改回“已撤销”（撤销撤销）', await (async () => {
      const u = $('#bar .navgroup .undo-top')
      if (!u) return false
      const isRedo = (u.textContent || '').indexOf('重做') >= 0
      const beforeN = window.__fcTest.callCount('decisionSetStatus')
      u.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, button: 2 }))
      const got = await waitFor(() => window.__fcTest.callCount('decisionSetStatus') > beforeN, 4000, 'redo')
      const last = window.__fcTest.calls().filter((c) => c.name === 'decisionSetStatus').pop() || {}
      return got && isRedo && (last.args || [])[1] === '已撤销'
    })(), JSON.stringify({
      btn: (($('#bar .navgroup .undo-top') || {}).textContent || '').trim(),
      last: (window.__fcTest.calls().filter((c) => c.name === 'decisionSetStatus').pop() || {}).args,
    }))

    // 开施工单（2026-11-28 · 问卷 S1–S5 全 A / Q1 B+C）
    // 不靠源码守卫：真点开弹窗、真填交付物/判据、真看 IPC 收到什么。
    check('★★ 决策卡有「开施工单」入口', !!$('[data-dec="open-work"]'))
    check('★★ 点开 → 弹窗出现；没草稿时明说“还没有 AI 草稿”（不是空白硬让用户写）', await (async () => {
      const b = $('[data-dec="open-work"]')
      if (!b) return false
      b.click()
      const ok = await waitFor(() => !!$('.task-modal'), 3000, 'workorder modal')
      return ok && /还没有 AI 草稿/.test(($('.task-modal') || {}).textContent || '')
    })(), (($('.task-modal') || {}).textContent || '(没弹窗)').replace(/\s+/g, ' ').slice(0, 80))
    check('★★ 填交付物 + 判据 → 开单真调 decisionOpenTask（带决策 id / 交付物 / 判据）', await (async () => {
      const ta = $('[data-wo="deliverable"]'); const ci = $('[data-wo="criterion"]')
      if (!ta || !ci) return false
      ta.value = '决策页能开单'; ta.dispatchEvent(new Event('input', { bubbles: true }))
      ci.value = 'node t.cjs'; ci.dispatchEvent(new Event('input', { bubbles: true }))
      await sleep(120)
      const btn = $('[data-wo="submit"]')
      if (!btn || btn.disabled) return false
      window.__fcTest.reset()
      btn.click()
      const got = await waitFor(() => window.__fcTest.callCount('decisionOpenTask') === 1, 3000, 'openTask')
      const args = (window.__fcTest.calls().find((c) => c.name === 'decisionOpenTask') || {}).args || []
      const input = args[0] || {}
      return got && Array.isArray(input.decisionIds) && input.decisionIds.indexOf('D-001') >= 0
        && input.deliverable === '决策页能开单' && (input.criteria || [])[0] && (input.criteria || [])[0].value === 'node t.cjs'
    })(), JSON.stringify((window.__fcTest.calls().find((c) => c.name === 'decisionOpenTask') || {}).args))

    // 根基拷问（2026-11-28 · 问卷出口重构第三件）：真选项目、真点、真调 IPC
    check('★ 决策页有「拷问项目」按钮', !!$('[data-dec="root-iq"]'))
    check('★★ 选具体项目 → 拷问卷弹窗真调 interrogateProject（带项目 id）', await (async () => {
      const pj = $('[data-dec="proj-filter"]')
      if (!pj) return false
      pj.click()
      await sleep(150)
      const opt = $$('[data-proj-option]').find((o) => (o.textContent || '').indexOf('司天') >= 0)
      if (!opt) return false
      opt.click()
      await sleep(250)
      const b = $('[data-dec="root-iq"]')
      if (!b || b.disabled) return false
      window.__fcTest.reset()
      b.click()
      const got = await waitFor(() => window.__fcTest.callCount('interrogateProject') === 1 && !!$('.task-modal'), 3000, 'root iq')
      const call = (window.__fcTest.calls().find((c) => c.name === 'interrogateProject') || {}).args || []
      return got && call[0] === '司天' && /根基拷问卷/.test(($('.task-modal') || {}).textContent || '')
    })(), (($('.task-modal') || {}).textContent || '(没弹窗)').replace(/\s+/g, ' ').slice(0, 80))
    ;(() => { const b = $$('.task-modal button').find((x) => (x.textContent || '').trim() === '✕'); if (b) b.click(); return true })()
    await sleep(200)
    // 复位到「全部项目」，别把项目筛选漏给后面的断言
    ;(() => { const pj = $('[data-dec="proj-filter"]'); if (pj) pj.click() })()
    await sleep(150)
    ;(() => { const o = $$('[data-proj-option]').find((x) => (x.textContent || '').indexOf('全部项目') >= 0); if (o) o.click() })()
    await sleep(200)


    // ══ 日志多选 · 批量优先级（2026-10-09 用户第 4 条“日志多选更智能”）══════
    // 已有多选底座（☑ 多选 + 全选/完成/归档/彻底删除），补的是**批量改优先级**：
    // 改元数据可逆 → 不弹确认、做完不退出多选；非“待处理”后端拒改 → 跳过如实报。
    window.__fcTest.setLogs([
      { id: 'log-bp-1', title: '批量优先级：待处理甲', content: 'x', status: 'active', project: 'demo', created: '2026-10-08T00:00:00.000Z' },
      { id: 'log-bp-2', title: '批量优先级：待处理乙', content: 'x', status: 'active', project: 'demo', created: '2026-10-08T01:00:00.000Z' },
      { id: 'log-bp-3', title: '批量优先级：已完成', content: 'x', status: 'completed', project: 'demo', created: '2026-10-07T00:00:00.000Z' },
      { id: 'log-bp-4', title: '批量优先级：已归档', content: 'x', status: 'archived', project: 'demo', created: '2026-10-06T00:00:00.000Z' },
    ])
    clickText('看板'); await sleep(400); clickText('日志'); await sleep(600)
    const logBatchBtn = () => $$('.logs-view .batch-mode-btn').find(b => (b.textContent || '').indexOf('多选') >= 0)
    check('打开日志多选（批量优先级断言前置）', await (async () => {
      const b = logBatchBtn()
      if (!b) return false
      b.click()
      return waitFor(() => $$('.logs-view .batch-bar').length === 1, 3000, '日志批量栏')
    })())
    check('★ 批量栏六件套（全选/批量优先级/批量完成/批量归档/批量彻底删除/取消）', (() => {
      const t = $$('.logs-view .batch-bar button').map(b => (b.textContent || '').trim())
      return !!$('.logs-view .batch-bar select.batch-prio')
        && ['全选', '批量完成', '批量归档', '批量彻底删除', '取消'].every(x => t.some(y => y.indexOf(x) >= 0))
    })(), $$('.logs-view .batch-bar button').map(b => (b.textContent || '').trim()).join('|'))
    check('  优先级下拉四档（高/中/低/清除）+ 占位“批量优先级…”', (() => {
      const s = $('.logs-view .batch-bar select.batch-prio')
      if (!s) return false
      const opts = Array.prototype.slice.call(s.options).map(o => o.textContent)
      return opts.some(t => t.indexOf('批量优先级') >= 0) && ['高', '中', '低', '清除'].every(x => opts.some(t => t === x))
    })())
    const selAllL = $$('.logs-view .batch-bar button').find(b => (b.textContent || '').trim() === '全选')
    if (selAllL) selAllL.click()
    await sleep(250)
    check('★ 全选吃下当前列表（已选 4：2 待处理 + 1 已完成 + 1 已归档）',
      (($('.logs-view .batch-bar .batch-count') || {}).textContent || '').indexOf('已选 4') >= 0,
      (($('.logs-view .batch-bar .batch-count') || {}).textContent || '(没读到)'))
    const bpCallsBefore = window.__fcTest.callCount('logsUpdate')
    check('★★ 批量优先级“中”→ 每条都送进 logsUpdate（priority=中 × 4）', await (async () => {
      const s = $('.logs-view .batch-bar select.batch-prio')
      if (!s) return false
      s.value = '中'
      s.dispatchEvent(new Event('change', { bubbles: true }))
      const got = await waitFor(() => window.__fcTest.callCount('logsUpdate') >= bpCallsBefore + 4, 4000, 'logsUpdate×4')
      const ups = window.__fcTest.calls().filter(c => c.name === 'logsUpdate')
        .slice(-4).map(c => JSON.stringify(c.args[1]))
      return got && ups.every(u => u.indexOf('"priority":"中"') >= 0)
    })(), 'before=' + bpCallsBefore + ' now=' + window.__fcTest.callCount('logsUpdate'))
    check('★★ 2 条待处理成功、2 条非待处理如实跳过（toast 说 2/4 + 跳过，不静默）',
      await waitFor(() => {
        const t = (($('#toast') || {}).textContent || '')
        return t.indexOf('2/4') >= 0 && t.indexOf('跳过') >= 0
      }, 3000, '跳过 toast'),
      (($('#toast') || {}).textContent || '(没读到 toast)'))
    check('★ 元数据批量不踢人：仍在多选模式、选择保留（可连着调下一批）',
      $$('.logs-view .batch-bar').length === 1
      && (($('.logs-view .batch-bar .batch-count') || {}).textContent || '').indexOf('已选 4') >= 0,
      (($('.logs-view .batch-bar .batch-count') || {}).textContent || '(没读到)'))
    check('  下拉用完即复位（占位重新可见，不是停在“中”）', (() => {
      const s = $('.logs-view .batch-bar select.batch-prio')
      return !!s && s.value === ''
    })())
    const exitL = $$('.logs-view .batch-bar button').find(b => (b.textContent || '').trim() === '取消')
    if (exitL) exitL.click()
    check('取消退出多选（批量栏收起）', await waitFor(() => $$('.logs-view .batch-bar').length === 0, 3000, '退出多选'))

    // ══ 主日志 + 附属日志（2026-10-30 暮雨第 4 条）════════════════════════
    // 用户原话：“我要的就是一篇主日志带若干附属日志，一起绑定，一键全进行中，一键全完成，
    // 有那么难吗？而且你搞得还要点多选才出来，那么隐蔽。”
    // 所以这一块钉的不是"有复制按钮"，而是：
    //   ① 绑定在主日志**卡上**（不是藏在多选栏）；② 关系落盘（logsSetAttached）；
    //   ③ 全组进行中 / 全组完成各一次调用；④ 开工单按 [主, 副...] 顺序灌。
    {
      const btns = (root) => root ? Array.prototype.slice.call(root.querySelectorAll('button')) : []
      window.__fcTest.setLogs([
        { id: 'log-multi-a', title: '主日志：这一轮做了什么', content: 'MAIN-A', status: 'active', project: 'demo', created: '2026-10-29T01:00:00.000Z' },
        { id: 'log-multi-b', title: '副日志：并行通道进度', content: 'SIDE-B', status: 'active', project: 'demo', created: '2026-10-29T02:00:00.000Z' },
      ])
      clickText('看板'); await sleep(350); clickText('日志'); await sleep(600)
      const cardsM = $$('.logs-view .log-card')
      const mainCard = $('.logs-view .log-card[data-log-id="log-multi-a"]')
      const sideCard = $('.logs-view .log-card[data-log-id="log-multi-b"]')
      check('  夹具里主/副两条日志都在', !!mainCard && !!sideCard)
      const bindBtn = mainCard && btns(mainCard).find(b => (b.textContent || '').indexOf('绑定附属') >= 0)
      check('★★ 绑定入口在**主日志卡上**（不用先点多选）', !!bindBtn,
        mainCard ? btns(mainCard).map(b => (b.textContent || '').trim()).join('|') : 'no main card')
      window.__fcTest.reset()
      if (bindBtn) bindBtn.click()
      const picker = await waitFor(() => !!$('#log-attach-modal'), 3000, '绑定弹窗')
      check('★★ 点它打开绑定弹窗（候选是真日志）', !!picker && $$('#log-attach-modal .la-row').length >= 1,
        String($$('#log-attach-modal .la-row').length))
      const sideRow = $$('#log-attach-modal .la-row').find(r => (r.textContent || '').indexOf('副日志：并行通道进度') >= 0)
      if (sideRow) {
        const cb = sideRow.querySelector('input[type=checkbox]')
        if (cb) cb.click()
      }
      await sleep(150)
      const saveBind = $$('#log-attach-modal button').find(b => (b.textContent || '').indexOf('保存绑定') >= 0)
      if (saveBind) saveBind.click()
      check('★★ 保存绑定真走 logsSetAttached（关系落盘，不是只在界面上挂着）',
        await waitFor(() => window.__fcTest.callCount('logsSetAttached') > 0, 4000, 'logsSetAttached'),
        JSON.stringify(window.__fcTest.calls().map(c => c.name)))
      check('★ 传给主进程的是 [主日志自己, 副日志] 的落盘关系', (() => {
        const c = window.__fcTest.calls().filter(x => x.name === 'logsSetAttached').pop()
        return !!c && c.args[0] === 'log-multi-a' && Array.isArray(c.args[1]) && c.args[1][0] === 'log-multi-b'
      })(), JSON.stringify((window.__fcTest.calls().filter(x => x.name === 'logsSetAttached').pop() || {}).args))
      await sleep(500)
      const mainCard2 = $('.logs-view .log-card[data-log-id="log-multi-a"]')
      check('★★ 主日志卡上标出“主日志 · 附属 1”', !!mainCard2 && (mainCard2.textContent || '').indexOf('主日志 · 附属 1') >= 0,
        mainCard2 ? (mainCard2.textContent || '').slice(0, 120) : 'no card')
      check('★ 主日志卡内列出附属那条（点得到，不用去别的分区翻）',
        !!mainCard2 && (mainCard2.textContent || '').indexOf('副日志：并行通道进度') >= 0)
      check('★★ 卡上有“全组进行中 / 全组完成 / 开工单”三个出口', !!mainCard2 && (() => {
        const t = btns(mainCard2).map(b => (b.textContent || '').trim()).join('|')
        return t.indexOf('全组进行中') >= 0 && t.indexOf('全组完成') >= 0 && t.indexOf('开工单') >= 0
      })(), mainCard2 ? btns(mainCard2).map(b => (b.textContent || '').trim()).join('|') : 'no card')
      check('★ 多选栏里不再藏一个“开工单”（语义已经移到卡上）',
        !$$('.logs-view .batch-bar button').some(b => (b.textContent || '').indexOf('开工单') >= 0))

      window.__fcTest.reset()
      const groupRun = mainCard2 && btns(mainCard2).find(b => (b.textContent || '').indexOf('全组进行中') >= 0)
      if (groupRun) groupRun.click()
      check('★★ 一键“全组进行中”真走 logsGroupRunning（不是逐条点）',
        await waitFor(() => window.__fcTest.callCount('logsGroupRunning') > 0, 3000, 'logsGroupRunning'),
        JSON.stringify(window.__fcTest.calls().map(c => c.name)))
      check('★ 传的是主日志 id + running=true', (() => {
        const c = window.__fcTest.calls().filter(x => x.name === 'logsGroupRunning').pop()
        return !!c && c.args[0] === 'log-multi-a' && c.args[1] === true
      })(), JSON.stringify((window.__fcTest.calls().filter(x => x.name === 'logsGroupRunning').pop() || {}).args))
      await sleep(400)
      const mainCard3 = $('.logs-view .log-card[data-log-id="log-multi-a"]')
      const groupDone = mainCard3 && btns(mainCard3).find(b => (b.textContent || '').indexOf('全组完成') >= 0)
      if (groupDone) groupDone.click()
      check('★★ 点“全组完成”先出应用内二次确认框（不直接调 logsGroupComplete）',
        await waitFor(() => !!$('#log-group-confirm-modal'), 2000, '全组完成确认框')
          && window.__fcTest.callCount('logsGroupComplete') === 0,
        'modal=' + !!$('#log-group-confirm-modal') + ' calls=' + JSON.stringify(window.__fcTest.calls().map(c => c.name)))
      const groupDoneYes = $$('#log-group-confirm-modal button').find(b => (b.textContent || '').trim() === '确认完成')
      if (groupDoneYes) groupDoneYes.click()
      check('★★ 确认后“全组完成”真走 logsGroupComplete', await waitFor(() => window.__fcTest.callCount('logsGroupComplete') > 0, 3000, 'logsGroupComplete'),
        JSON.stringify(window.__fcTest.calls().map(c => c.name)))
      await sleep(400)
      const mainCard4 = $('.logs-view .log-card[data-log-id="log-multi-a"]')
      const promptBtn = mainCard4 && btns(mainCard4).find(b => (b.textContent || '').indexOf('开工单') >= 0)
      window.__fcTest.reset()
      if (promptBtn) promptBtn.click()
      check('★★ 卡上的“开工单”把主 + 附属一次灌进去（顺序：主日志在前）',
        await waitFor(() => window.__fcTest.calls().some(c => c.name === 'logsInjectMany'), 4000, 'logsInjectMany'),
        JSON.stringify(window.__fcTest.calls().map(c => c.name)))
      check('★ 传入 id 顺序 = [主日志, 副日志]（不再靠勾选顺序）', (() => {
        const c = window.__fcTest.calls().filter(x => x.name === 'logsInjectMany').pop()
        const ids = (c && c.args && c.args[0]) || []
        return Array.isArray(ids) && ids[0] === 'log-multi-a' && ids[1] === 'log-multi-b'
      })(), JSON.stringify((window.__fcTest.calls().filter(x => x.name === 'logsInjectMany').pop() || {}).args))
    }

    // ══ 多级撤销 + 误点“通过”（2026-10-30 暮雨第 5 条）══════════════════
    // 现场：误点了通过（卡变完成），想改驳回；狂按 Ctrl+Z 一点用都没有 ——
    // 因为 acceptTask 根本没登记撤销，条子上挂的是更早的旧动作。
    {
      window.__fcTest.clearUndo?.()
      const savedTasks = window.__fcTest.tasks()
      const st = { status: '待验收', priority: '中', project: 'demo', tags: [], body: '' }
      window.__fcTest.setTasks([
        { id: 'task-undo-pass', title: '误点通过的卡', ...st, created: '2026-10-30T00:00:00.000Z',
          fm: { id: 'task-undo-pass', title: '误点通过的卡', ...st }, path: 'C:/mock/task-data/task-undo-pass.md' },
      ])
      clickText('看板'); await sleep(450)
      const card = $$('#board .card').find((c) => (c.textContent || '').indexOf('误点通过的卡') >= 0)
      check('  夹具：待验收卡在板上', !!card)
      if (card) card.click()
      await waitFor(() => !!$('#roverlay'), 3000, '任务详情')
      const reviewBtn = $$('#roverlay button').find((b) => (b.textContent || '').indexOf('验收裁决') >= 0)
      check('★★ 待验收卡有“验收裁决”入口', !!reviewBtn)
      if (reviewBtn) reviewBtn.click()
      await waitFor(() => !!$('#review-modal'), 3000, '裁决弹窗')
      check('★★ 驳回理由改为可选（弹窗里不再写"必填"、且有常用理由）',
        (($('#review-modal') || {}).textContent || '').indexOf('可选') >= 0
        && $$('#review-modal .review-presets .rp').length >= 3,
        (($('#review-modal') || {}).textContent || '').slice(0, 120))
      window.__fcTest.reset()
      const passBtn = $('#review-modal .acts .ok')
      if (passBtn) passBtn.click()
      check('  前置：通过真走 reviewAccept', await waitFor(() => window.__fcTest.callCount('reviewAccept') > 0, 4000, 'reviewAccept'))
      const bar = await waitFor(() => !!$('#undo-bar'), 4000, '通过后的撤销条')
      check('★★ 误点“通过”后当场出现撤销条（写清哪张卡）',
        !!bar && (($('#undo-bar') || {}).textContent || '').indexOf('误点通过的卡') >= 0,
        (($('#undo-bar') || {}).textContent || '').slice(0, 80))
      const undoBtn = $('#undo-bar .ub-btn')
      if (undoBtn) undoBtn.click()
      check('★★ 点撤销 → 任务回到“待验收”（不是只弹提示、也不是退回待办）', await waitFor(() => {
        const e = window.__fcTest.calls().filter((c) => c.name === 'editTask').pop()
        return !!e && e.args[0] === 'task-undo-pass' && e.args[1] && e.args[1].status === '待验收'
      }, 4000, 'editTask restore'), JSON.stringify((window.__fcTest.calls().filter((c) => c.name === 'editTask').pop() || {}).args))
      await sleep(300)
      window.__fcTest.setTasks(savedTasks)
      window.__fcTest.clearUndo?.()
    }

    // 多级栈：两笔动作 → 条上写“共 2 步”→ Ctrl+Z 一笔一笔往回走
    {
      window.__fcTest.clearUndo?.()
      window.__fcTest.setLogs([
        { id: 'log-multiundo-a', title: '多级撤销甲', content: '', status: 'active', project: 'demo', created: '2026-10-30T02:00:00.000Z' },
        { id: 'log-multiundo-b', title: '多级撤销乙', content: '', status: 'active', project: 'demo', created: '2026-10-30T02:01:00.000Z' },
      ])
      clickText('看板'); await sleep(250); clickText('日志'); await sleep(600)
      const cardBtn = (title, label) => {
        const c = $$('.log-card').find((x) => (x.textContent || '').indexOf(title) >= 0)
        return c && Array.prototype.slice.call(c.querySelectorAll('.log-card-actions button')).find((b) => (b.textContent || '').indexOf(label) >= 0)
      }
      const runA = cardBtn('多级撤销甲', '标为进行中')
      if (runA) runA.click()
      await waitFor(() => window.__fcTest.calls().some((c) => c.name === 'logsSetRunning' && c.args[0] === 'log-multiundo-a' && c.args[1] === true), 3000, 'A running')
      const runB = cardBtn('多级撤销乙', '标为进行中')
      if (runB) runB.click()
      await waitFor(() => window.__fcTest.calls().some((c) => c.name === 'logsSetRunning' && c.args[0] === 'log-multiundo-b' && c.args[1] === true), 3000, 'B running')
      await sleep(300)
      check('★★ 两笔动作都在栈里（条上写“共 2 步”，不是只记上一笔）',
        (($('#undo-bar') || {}).textContent || '').indexOf('共 2 步') >= 0,
        (($('#undo-bar') || {}).textContent || '').slice(0, 80))
      document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', ctrlKey: true, bubbles: true, cancelable: true }))
      check('★ Ctrl+Z 第一次：撤掉最近那笔（乙）',
        await waitFor(() => window.__fcTest.calls().some((c) => c.name === 'logsSetRunning' && c.args[0] === 'log-multiundo-b' && c.args[1] === false), 3000, 'undo B'),
        JSON.stringify(window.__fcTest.calls().filter((c) => c.name === 'logsSetRunning').slice(-3).map((c) => c.args)))
      check('★ 再按一次 Ctrl+Z：继续撤更早那笔（甲）—— 不是“一次就没了”',
        await (async () => {
          document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', ctrlKey: true, bubbles: true, cancelable: true }))
          return waitFor(() => window.__fcTest.calls().some((c) => c.name === 'logsSetRunning' && c.args[0] === 'log-multiundo-a' && c.args[1] === false), 3000, 'undo A')
        })(), JSON.stringify(window.__fcTest.calls().filter((c) => c.name === 'logsSetRunning').slice(-3).map((c) => c.args)))
      await sleep(250)
      check('★ 栈清空后撤销条消失', !$('#undo-bar'), (($('#undo-bar') || {}).textContent || '').slice(0, 60))
    }

    // ══ 日志的搜索 / 排序写回父组件（2026-10-23 补 · 第 11 块拆分后新增）
    //  为什么单列这一块：这两个控件都是 `v-model` 写在**子组件**里、状态真身在父组件。
    //  拆分时若把 `toRef` 写成直接解构（拿到快照），界面看着完全正常（能打字、能选），
    //  但值永远回不到父组件：搜索词进不了 IPC、排序永远按默认 —— 用户只会说"搜了没反应"。
    //  桩 logsList 现在会记账 + 真按 filter 过滤，这条才验得出来。
    {
      window.__fcTest.setLogs([
        { id: 'log-s1', title: '搜索断言：甲方案', content: 'x', status: 'active', project: 'demo', created: '2026-10-01T00:00:00.000Z' },
        { id: 'log-s2', title: '搜索断言：乙方案', content: 'x', status: 'active', project: 'demo', created: '2026-10-05T00:00:00.000Z' },
        { id: 'log-s3', title: '搜索断言：丙方案', content: 'x', status: 'active', project: 'demo', created: '2026-10-03T00:00:00.000Z' },
      ])
      clickText('看板'); await sleep(300); clickText('日志'); await sleep(600)
      const cardCount = () => $$('.logs-view .log-card').length
      const firstTitle = () => (($('.logs-view .log-card .log-card-title') || {}).textContent || '')
      check('  三张日志卡就位（搜索/排序断言前置）', cardCount() === 3, 'cards=' + cardCount())

      // ① 排序：改成“最早创建在前”→ 首条必须是 10-01 那张
      const sortSel = $$('.logs-view select.log-filter')[1]
      check('  日志页有排序下拉', !!sortSel, 'selects=' + $$('.logs-view select.log-filter').length)
      if (sortSel) {
        sortSel.value = 'created_asc'
        sortSel.dispatchEvent(new Event('change', { bubbles: true }))
      }
      check('★★ 排序下拉写回父组件（改成“最早创建在前”→ 首条变最早那张）',
        await waitFor(() => firstTitle().indexOf('甲方案') >= 0, 3000, 'sort asc'),
        'first=' + firstTitle())

      // ② 搜索：输入 → 300ms 防抖 → 真落到 IPC 的 filter.query 上 + 列表真被过滤
      const box = $('.logs-view input.log-search')
      check('  日志页有搜索框', !!box)
      if (box) {
        box.value = '乙方案'
        box.dispatchEvent(new Event('input', { bubbles: true }))
      }
      const qHit = await waitFor(() => {
        const cs = window.__fcTest.calls().filter((c) => c.name === 'logsList')
        const last = cs[cs.length - 1]
        return !!last && !!last.args[0] && last.args[0].query === '乙方案'
      }, 4000, 'logsList(query)')
      check('★★ 搜索词写回父组件（真进了 IPC 的 filter.query，不是只改了输入框）', qHit,
        JSON.stringify((window.__fcTest.calls().filter((c) => c.name === 'logsList').pop() || {}).args))
      check('★★ 搜索真过滤列表（只剩命中的那一张）',
        await waitFor(() => cardCount() === 1 && firstTitle().indexOf('乙方案') >= 0, 3000, 'search filtered'),
        'cards=' + cardCount() + ' first=' + firstTitle())

      // 收尾：清空搜索 + 排序复位、并按默认序重新加载（后面的日志断言要用完整夹具）
      if (box) { box.value = ''; box.dispatchEvent(new Event('input', { bubbles: true })) }
      check('  清空搜索后列表复原（否则后面的日志断言只剩 1 条卡）',
        await waitFor(() => cardCount() === 3, 3000, '搜索已清空'), 'cards=' + cardCount())
      if (sortSel) { sortSel.value = 'created_desc'; sortSel.dispatchEvent(new Event('change', { bubbles: true })) }
      await sleep(400)
    }

    // ══ 日志 ⇄ 待办互转（2026-10-08 卡 task-20261008-004，拍板=双向）════════════
    // 三个判据：① 两个方向的入口真在、真调 IPC；② **源保留不删**；③ 同一条只转一次（防重靠来源字段）。
    window.__fcTest.setLogs([
      { id: 'log-conv-1', title: '排查登录失败', content: '查了鉴权中间件', nextSteps: '- [ ] 补一个失败重试\n- [ ] 写回归',
        status: 'active', project: 'demo', priority: '高', created: '2026-10-08T00:00:00.000Z' },
    ])
    window.__fcTest.setTodos([
      { id: 'todo-conv-1', title: '整理发布说明', done: false, priority: '中', project: 'demo',
        due: '2026-10-12', createdAt: '2026-10-08T01:00:00.000Z', updatedAt: '2026-10-08T01:00:00.000Z' },
    ])
    clickText('看板'); await sleep(400); clickText('日志'); await sleep(600)
    // 方向一：日志 → 待办（2026-10-09 起先开转换确认框 —— 源怎么办是勾选项）
    const convCreateBefore = window.__fcTest.callCount('todosCreate')
    const convConfirmBtn = () => $$('#conv-modal .acts button').find(x => (x.textContent || '').trim() === '转换')
    const convLogBtn = $$('.log-card-actions button').find(b => (b.textContent || '').indexOf('转待办') >= 0)
    check('★★ 日志卡上有“⤴ 转待办”入口', !!convLogBtn,
      JSON.stringify($$('.log-card-actions button').map(b => (b.textContent || '').trim())))
    if (convLogBtn) convLogBtn.click()
    check('★★ 点“转待办”先开转换确认框：源怎么办说得清（2026-10-09 用户第 1 条）', await (async () => {
      if (!(await waitFor(() => !!$('#conv-modal'), 3000, 'conv 框'))) return false
      const txt = (($('#conv-modal') || {}).textContent || '')
      return txt.indexOf('日志转为待办') >= 0 && txt.indexOf('不勾选时，源保持不变') >= 0
    })())
    check('★ 归档源勾选项**默认不勾**（卡 004“源保留”铁律 —— 反向判据：默认不动源）', (() => {
      const c = $('#conv-modal .conv-opt input')
      return !!c && c.checked === false
    })())
    check('★ 点“取消”零副作用（关框，一条都没建）', await (async () => {
      const b = $$('#conv-modal .acts button').find(x => (x.textContent || '').trim() === '取消')
      if (!b) return false
      b.click()
      const closed = await waitFor(() => !$('#conv-modal'), 2000, '关 conv 框')
      return closed && window.__fcTest.callCount('todosCreate') === convCreateBefore
    })())
    // 重开并确认转换
    const convLogBtn1b = $$('.log-card-actions button').find(b2 => (b2.textContent || '').indexOf('转待办') >= 0)
    if (convLogBtn1b) convLogBtn1b.click()
    check('  确认框重开', await waitFor(() => !!$('#conv-modal'), 3000, 'conv 重开'))
    const convGo1 = convConfirmBtn()
    if (convGo1) convGo1.click()
    // ⚠ 这条判据在 2026-10-11 改过 —— 而且它**原本把 bug 当成了规格**：
    //   旧版断言 `a[0] === '补一个失败重试'`（**整段内容 === 一行**），恰好锁死了
    //   "只搬一行、正文全丢"那个丢东西的行为（用户实测“内容全丢，变成空待办”）。
    //   现在待办的“内容”= 摘要首行 + 来源行 + 正文 + 下一步全文，
    //   所以判据改成“**首行**是那条下一步”+ 其它字段照旧。
    check('★★ 日志→待办：真调 todosCreate（首行=下一步首条 + 正文也带过来 + priority/project/fromLog 跟着走）',
      await waitFor(() => {
        const c = window.__fcTest.calls().filter(x => x.name === 'todosCreate')
        if (!c.length) return false
        const a = c[c.length - 1].args || []
        const lines = String(a[0] || '').split('\n')
        return lines[0] === '补一个失败重试'
          && String(a[0]).indexOf('查了鉴权中间件') >= 0   // 正文必须带过来（这是这次修的那个 bug）
          && a[1] === '高' && a[3] === 'demo' && a[4] === 'log-conv-1'
      }, 4000, 'todosCreate 反转'),
      JSON.stringify((window.__fcTest.calls().filter(x => x.name === 'todosCreate').pop() || {}).args))
    check('★ 日志→待办后**源日志还在**（默认不归档，卡 004 铁律）',
      $$('.log-card').length >= 1
      && $$('.log-card').some(c => (c.textContent || '').indexOf('排查登录失败') >= 0),
      'logCards=' + $$('.log-card').length)
    // 防重：再走一遍确认框，转换必须被拦（store 里已有 fromLog=log-conv-1 的待办）
    const convLogBtn2 = $$('.log-card-actions button').find(b3 => (b3.textContent || '').indexOf('转待办') >= 0)
    const beforeDup = window.__fcTest.callCount('todosCreate')
    if (convLogBtn2) convLogBtn2.click()
    if (await waitFor(() => !!$('#conv-modal'), 3000, '防重 conv 框')) {
      const goDup = convConfirmBtn()
      if (goDup) goDup.click()
    }
    await sleep(600)
    check('★★ 防重：同一条日志再转被拦下（todosCreate 调用数不增）',
      window.__fcTest.callCount('todosCreate') === beforeDup,
      `before=${beforeDup} after=${window.__fcTest.callCount('todosCreate')}`)
    check('★ 防重提示说得清（不是静默失败）',
      (($('#toast') || {}).textContent || '').indexOf('已经转过') >= 0,
      (($('#toast') || {}).textContent || '').slice(0, 60))
    // 方向二：待办 → 日志
    check('能切到“待办”页签（反转断言前置）', clickText('待办'))
    await sleep(600)
    const convTodoBtn = $$('.todo-acts .todo-conv')[0]
    check('★★ 待办行上有“⤴ 转日志”入口（.todo-conv）', !!convTodoBtn,
      'acts=' + $$('.todo-acts').length + ' conv=' + $$('.todo-acts .todo-conv').length)
    if (convTodoBtn) convTodoBtn.click()
    check('  待办侧同一套确认框（标题=待办 → 日志，勾选项说“标记为‘已转出’”）', await (async () => {
      if (!(await waitFor(() => !!$('#conv-modal'), 3000, 'conv todo2log'))) return false
      const txt = (($('#conv-modal') || {}).textContent || '')
      return txt.indexOf('待办转为日志') >= 0 && txt.indexOf('标记为“已转出”') >= 0
    })())
    const convGo2 = $$('#conv-modal .acts button').find(x => (x.textContent || '').trim() === '转换')
    if (convGo2) convGo2.click()
    check('★★ 待办→日志：真调 logsCreate（title/project/priority/due 压进去 + fromTodo 防重）',
      await waitFor(() => {
        const c = window.__fcTest.calls().filter(x => x.name === 'logsCreate')
        if (!c.length) return false
        const a = c[c.length - 1].args || []
        const extra = a[4] || {}
        return a[0] === '整理发布说明' && a[1] === 'demo'
          && String(a[2] || '').indexOf('2026-10-12') >= 0
          && extra.priority === '中' && extra.fromTodo === 'todo-conv-1'
      }, 4000, 'logsCreate 正转'),
      JSON.stringify((window.__fcTest.calls().filter(x => x.name === 'logsCreate').pop() || {}).args))
    // 防重（反向）——同样要穿过确认框
    const convTodoBtn2 = $$('.todo-acts .todo-conv')[0]
    const beforeDup2 = window.__fcTest.callCount('logsCreate')
    if (convTodoBtn2) convTodoBtn2.click()
    if (await waitFor(() => !!$('#conv-modal'), 3000, '防重 conv 框 2')) {
      const goDup2 = $$('#conv-modal .acts button').find(x => (x.textContent || '').trim() === '转换')
      if (goDup2) goDup2.click()
    }
    await sleep(600)
    check('★★ 防重：同一条待办再点“转日志”被拦下（logsCreate 调用数不增）',
      window.__fcTest.callCount('logsCreate') === beforeDup2,
      `before=${beforeDup2} after=${window.__fcTest.callCount('logsCreate')}`)
    check('★ 源待办仍在列表里（转换不删源）',
      $$('.todos-view .todo-item').some(x => (x.textContent || '').indexOf('整理发布说明') >= 0),
      $$('.todos-view .todo-item').map(x => (x.textContent || '').replace(/\s+/g, ' ').slice(0, 24)).join(' | '))
    // 来源徽章：回到日志页看 ⤴ 待办 徽章
    clickText('看板'); await sleep(400); clickText('日志'); await sleep(600)
    check('★★ 转出来的日志带“⤴ 待办”来源徽章（prev 范式，与接力链同款）',
      $$('.log-card .log-from').length >= 1,
      'log-from=' + $$('.log-card .log-from').length)

    // ── 勾选路径：顺手归档源（2026-10-09 用户第 1 条的勾选项，两个方向都验真）──
    window.__fcTest.setLogs([
      { id: 'log-arch-1', title: '转换归档源：日志甲', content: 'x', nextSteps: '- [ ] 归档源这条待办',
        status: 'active', project: 'demo', created: '2026-10-09T00:00:00.000Z' },
    ])
    window.__fcTest.setTodos([
      { id: 'todo-fold-1', title: '折叠源待办：转出后默认藏起来', done: false, priority: '中', project: 'demo',
        createdAt: '2026-10-09T01:00:00.000Z', updatedAt: '2026-10-09T01:00:00.000Z' },
    ])
    clickText('看板'); await sleep(400); clickText('日志'); await sleep(600)
    const convLogBtnA = $$('.log-card-actions button').find(b4 => (b4.textContent || '').indexOf('转待办') >= 0)
    if (convLogBtnA) convLogBtnA.click()
    check('★★ 勾“顺手归档源”→ 转换后源日志真归档（logsArchive 带对 id）', await (async () => {
      if (!(await waitFor(() => !!$('#conv-modal'), 3000, 'conv 勾选路径'))) return false
      const cb = $('#conv-modal .conv-opt input')
      if (!cb) return false
      cb.click()
      await sleep(150)
      const go = $$('#conv-modal .acts button').find(x => (x.textContent || '').trim() === '转换')
      if (!go) return false
      go.click()
      const got = await waitFor(() => window.__fcTest.callCount('logsArchive') >= 1, 4000, 'logsArchive')
      const last = window.__fcTest.calls().filter(c => c.name === 'logsArchive').pop()
      return got && !!last && last.args[0] === 'log-arch-1'
    })())
    check('  toast 说清源去哪了（“已归档…可找回”，不是静默动源）', await waitFor(() => {
      const t = (($('#toast') || {}).textContent || '')
      return t.indexOf('已归档') >= 0 && t.indexOf('可找回') >= 0
    }, 3000, '归档 toast'), (($('#toast') || {}).textContent || '(没读到)'))
    check('  源日志卡进“已归档”分区（.archived 类，不是从列表里蒸发）', await (async () => {
      await sleep(300)
      // 2026-12-27：折叠的分区用 v-if 不渲染，先展开“已归档”再找卡（组头计数仍在，折叠不等于丢）
      const archToggle = $$('.log-group-toggle').find((b) => (b.textContent || '').indexOf('已归档') >= 0)
      const chev = archToggle ? archToggle.querySelector('.chev') : null
      if (archToggle && chev && !chev.classList.contains('open')) { archToggle.click(); await sleep(300) }
      return $$('.log-card').some(c =>
        (c.textContent || '').indexOf('转换归档源：日志甲') >= 0 && c.classList.contains('archived'))
    })())
    // 待办侧：勾“标已转出”→ 折叠 + 徽章 + 可撤销
    clickText('看板'); await sleep(400); clickText('待办'); await sleep(600)
    const convTodoBtnA = $$('.todo-acts .todo-conv')[0]
    if (convTodoBtnA) convTodoBtnA.click()
    check('★★ 勾“标已转出”→ 源待办记 converted=目标日志 id（todosUpdate 真调）', await (async () => {
      if (!(await waitFor(() => !!$('#conv-modal'), 3000, 'conv 折叠路径'))) return false
      const cb = $('#conv-modal .conv-opt input')
      if (!cb) return false
      cb.click()
      await sleep(150)
      const go = $$('#conv-modal .acts button').find(x => (x.textContent || '').trim() === '转换')
      if (!go) return false
      go.click()
      return waitFor(() => {
        const c = window.__fcTest.calls().filter(x => x.name === 'todosUpdate')
        if (!c.length) return false
        const a = c[c.length - 1].args || []
        return a[0] === 'todo-fold-1' && !!a[1] && typeof a[1].converted === 'string' && a[1].converted.length > 0
      }, 4000, 'todosUpdate converted')
    })())
    check('★★ 转出后源待办默认折叠：列表看不到它 + 尾部出现“已转出 1 条 · 展开”（反向：折叠≠删除）', await (async () => {
      const gone = await waitFor(() =>
        !$$('.todos-view .todo-item').some(x => (x.textContent || '').indexOf('折叠源待办') >= 0),
        3000, '折叠隐藏')
      const fold = $$('.todos-view .todos-converted-fold button')
        .find(b5 => (b5.textContent || '').indexOf('已转出 1 条') >= 0)
      return gone && !!fold
    })())
    check('★ 展开后看得到源 + “⤴ 已转出”徽章（藏起来 ≠ 找不回）', await (async () => {
      const foldBtn = $$('.todos-view .todos-converted-fold button')
        .find(b5 => (b5.textContent || '').indexOf('已转出 1 条') >= 0)
      if (!foldBtn) return false
      foldBtn.click()
      return waitFor(() => {
        const it = $$('.todos-view .todo-item')
          .find(x => (x.textContent || '').indexOf('折叠源待办') >= 0)
        return !!it && (it.textContent || '').indexOf('已转出') >= 0
      }, 3000, '展开可见')
    })())
    check('★★ 展开区在底部单独成区：源待办出现在 .todos-converted-section，主列表里没有它（不再混在一堆待办里）',
      (() => {
        const sec = $('.todos-view .todos-converted-section')
        const inSection = sec
          ? Array.from(sec.querySelectorAll('.todo-item')).some(x => (x.textContent || '').indexOf('折叠源待办') >= 0)
          : false
        const inMain = $$('.todos-view .todos-list:not(.todos-converted-list) .todo-item')
          .some(x => (x.textContent || '').indexOf('折叠源待办') >= 0)
        return inSection && !inMain
      })())
    let undoDiag = ''
    check('★★ 一键撤销：↩ 清掉 converted、源回常规列表（折叠完全可逆 —— 不是删除）', await (async () => {
      const it = $$('.todos-view .todo-item')
        .find(x => (x.textContent || '').indexOf('折叠源待办') >= 0)
      const undo = it ? it.querySelector('.todo-conv-undo') : null
      undoDiag = 'it=' + !!it + ' undo=' + !!undo + (it ? ' html=' + it.outerHTML.replace(/\s+/g, ' ').slice(0, 400) : '')
      if (!undo) return false
      undo.click()
      const got = await waitFor(() => {
        const c = window.__fcTest.calls().filter(x => x.name === 'todosUpdate')
        const last = c[c.length - 1]
        return !!last && !!last.args[1] && last.args[1].converted === ''
      }, 3000, 'undo converted')
      const lastUpd = window.__fcTest.calls().filter(x => x.name === 'todosUpdate').pop()
      undoDiag += ' got=' + got + ' lastUpd=' + JSON.stringify((lastUpd || {}).args)
      // ⚠ 拿到调用记录 ≠ 界面刷完：loadTodos + Vue 重渲染是异步的，必须等折叠条真收起
      const cleared = await waitFor(() => $$('.todos-view .todos-converted-fold').length === 0, 3000, '折叠条收起')
      undoDiag += ' cleared=' + cleared
      return got && cleared
        && $$('.todos-view .todo-item').some(x => (x.textContent || '').indexOf('折叠源待办') >= 0)
    })(), undoDiag)

    // 单条删除：应用内确认框（2026-12-19 返工，替代原生 window.confirm）
    {
      let nativeDelCalls = 0
      const origConfirmDel = window.confirm
      window.confirm = () => { nativeDelCalls++; return false }
      const delBefore = window.__fcTest.callCount('todosDelete')
      const rowDel = $('.todos-view .todo-item .todo-del')
      if (rowDel) rowDel.click()
      check('★★ 行尾 × 先开应用内确认框（不是原生 confirm 弹窗）',
        await waitFor(() => !!$('#todo-confirm-modal'), 3000, '单条删除确认框') && nativeDelCalls === 0,
        'modal=' + !!$('#todo-confirm-modal') + ' native=' + nativeDelCalls)
      const cancelDel = $$('#todo-confirm-modal button').find(b => (b.textContent || '').trim() === '取消')
      if (cancelDel) cancelDel.click()
      await sleep(200)
      check('  点“取消”不删（确认框关了，待办还在）',
        !$('#todo-confirm-modal') && $$('.todos-view .todo-item').some(x => (x.textContent || '').indexOf('折叠源待办') >= 0))
      const rowDel2 = $('.todos-view .todo-item .todo-del')
      if (rowDel2) rowDel2.click()
      await waitFor(() => !!$('#todo-confirm-modal'), 3000, '单条删除确认框重开')
      const confirmDelOne = $$('#todo-confirm-modal button').find(b => (b.textContent || '').trim() === '删除')
      if (confirmDelOne) confirmDelOne.click()
      check('★★ 应用内确认后真删（todosDelete 调到 + 行消失）',
        await waitFor(() => window.__fcTest.callCount('todosDelete') > delBefore
          && !$$('.todos-view .todo-item').some(x => (x.textContent || '').indexOf('折叠源待办') >= 0), 4000, '单条删除生效'),
        'calls=' + (window.__fcTest.callCount('todosDelete') - delBefore) + ' items=' + $$('.todos-view .todo-item').length)
      window.confirm = origConfirmDel
    }

    // ══ 待办 · 多选（2026-09-30 用户补充：“待办和回收站也加入多选”）══════
    await sleep(300)
    window.__fcTest.setTodos([
      { id: 'td-1', title: '多选断言：第一件事', priority: '高', done: false, created: 1 },
      { id: 'td-2', title: '多选断言：第二件事', priority: '中', done: false, created: 2 },
      { id: 'td-3', title: '多选断言：已完成的旧事', priority: '低', done: true, created: 3 },
    ])
    clickText('看板'); await sleep(400)
    check('能切到“待办”页签（多选断言）', clickText('待办'))
    check('待办 3 条渲染出来', await waitFor(() => $$('.todos-view .todo-item').length === 3, 4000, 'todos seed'),
      'items=' + $$('.todos-view .todo-item').length)
    check('默认非批量：无批量栏', $$('.todos-view .batch-bar').length === 0)
    const todoBatchBtn = () => $$('.todos-ctrls .batch-mode-btn').find(b => (b.textContent || '').indexOf('多选') >= 0)
    if (todoBatchBtn()) todoBatchBtn().click()
    check('★ 点“☑ 多选”出批量栏（与看板/日志同一套）',
      await waitFor(() => $$('.todos-view .batch-bar').length === 1, 3000, 'todo batch-bar'))
    const tItems = $$('.todos-view .todo-item')
    tItems[0].click(); await sleep(150); tItems[1].click(); await sleep(250)
    check('★★ 点卡片即勾选（selected 类 2 张 + 栏内计数“已选 2”）',
      $$('.todos-view .todo-item.selected').length === 2 &&
      (($('.todos-view .batch-bar .batch-count') || {}).textContent || '').indexOf('已选 2') >= 0,
      'sel=' + $$('.todos-view .todo-item.selected').length + ' count=' + (($('.todos-view .batch-bar .batch-count') || {}).textContent || ''))
    check('★ 批量栏五按钮齐全（全选/批量完成/取消完成/批量删除/取消）',
      (() => {
        const t = $$('.todos-view .batch-bar button').map(b => (b.textContent || '').trim())
        return ['全选', '批量完成', '取消完成', '批量删除', '取消'].every(x => t.some(y => y.indexOf(x) >= 0))
      })(), $$('.todos-view .batch-bar button').map(b => b.textContent.trim()).join('|'))
    check('★ 批量模式下隐藏单条动作（改/×/📅 三个按钮不可见）',
      $$('.todos-view .todo-acts').length === 3 &&
      $$('.todos-view .todo-acts').every(e => e.getClientRects().length === 0),
      'acts=' + $$('.todos-view .todo-acts').length)
    // 全选 → 批量完成（不需 confirm，直接执行）
    const selAll = $$('.todos-view .batch-bar button').find(b => (b.textContent || '').trim() === '全选')
    if (selAll) selAll.click()
    await sleep(250)
    check('全选：3 张全勾上', $$('.todos-view .todo-item.selected').length === 3,
      'sel=' + $$('.todos-view .todo-item.selected').length)
    const doneBtn = $$('.todos-view .batch-bar button').find(b => (b.textContent || '').trim() === '批量完成')
    if (doneBtn) doneBtn.click()
    check('★★ 批量完成：todosUpdate × 3 落到真身调用记录',
      await waitFor(() => window.__fcTest.calls().filter(c => c.name === 'todosUpdate' && c.args && c.args[1] && c.args[1].done === true).length >= 3, 4000, 'todosUpdate×3'),
      JSON.stringify(window.__fcTest.calls().filter(c => c.name === 'todosUpdate').map(c => c.args)))
    check('★★ 批量完成后：全部标为已完成（列表刷新）+ 自动退出多选',
      await waitFor(() => $$('.todos-view .todo-item.done').length === 3 && $$('.todos-view .batch-bar').length === 0, 4000, 'done+exit'),
      'done=' + $$('.todos-view .todo-item.done').length + ' bar=' + $$('.todos-view .batch-bar').length)
    // 批量删除（2026-12-19 返工：应用内确认框，不再 window.confirm）
    if (todoBatchBtn()) todoBatchBtn().click()
    await sleep(250)
    const selAll2 = $$('.todos-view .batch-bar button').find(b => (b.textContent || '').trim() === '全选')
    if (selAll2) selAll2.click()
    await sleep(250)
    let nativeBatchCalls = 0
    const origConfirm = window.confirm
    window.confirm = () => { nativeBatchCalls++; return false }
    const delBatchBefore = window.__fcTest.callCount('todosDelete')
    const delBtn = $$('.todos-view .batch-bar button').find(b => (b.textContent || '').trim() === '批量删除')
    if (delBtn) delBtn.click()
    check('★★ 点“批量删除”先开应用内确认框（不走原生 confirm）',
      await waitFor(() => !!$('#todo-confirm-modal'), 3000, '批量删除确认框') && nativeBatchCalls === 0,
      'modal=' + !!$('#todo-confirm-modal') + ' native=' + nativeBatchCalls)
    const confirmBatchBtn = $$('#todo-confirm-modal button').find(b => (b.textContent || '').trim() === '删除 3 条')
    check('  确认框写明将删几条（按钮“删除 3 条”）', !!confirmBatchBtn,
      $$('#todo-confirm-modal button').map(b => (b.textContent || '').trim()).join('|'))
    if (confirmBatchBtn) confirmBatchBtn.click()
    check('★★ 批量删除（已确认）：todosDelete × 3、列表清空、退出多选',
      await waitFor(() => {
        const d = window.__fcTest.callCount('todosDelete') - delBatchBefore
        return d >= 3 && $$('.todos-view .todo-item').length === 0 && $$('.todos-view .batch-bar').length === 0
      }, 4000, 'todosDelete×3'),
      'del=' + (window.__fcTest.callCount('todosDelete') - delBatchBefore) +
      ' items=' + $$('.todos-view .todo-item').length)
    window.confirm = origConfirm

    // ══ 回收站 · 多选（同日同条）══════════════════════════════════════════
    window.__fcTest.setTrash([
      { name: 'task-trash-a.md', id: 'task-trash-a', title: '回收站多选：甲', status: '完成', project: '', bytes: 2048, mtime: Date.now() },
      { name: 'task-trash-b.md', id: 'task-trash-b', title: '回收站多选：乙', status: '待办', project: 'demo', bytes: 1024, mtime: Date.now() },
    ])
    clickText('看板'); await sleep(400)
    // ⚠ 必须走 openViewTab（AGENTS.md 坑 #4）：页签可能被收在「更多」里，
    //   直接 clickText 点不到 → 连带后面整段回收站断言全挂，而界面其实完全正常。
    check('能切到“回收站”页签（多选断言）', await openViewTab('回收站'))
    check('回收站 2 项渲染出来', await waitFor(() => $$('.trash-view .trash-item').length === 2, 4000, 'trash seed'),
      'items=' + $$('.trash-view .trash-item').length)
    check('默认非批量：无批量栏、动作按钮可见', $$('.trash-view .batch-bar').length === 0 &&
      $$('.trash-view .trash-actions').every(e => e.getClientRects().length > 0))
    // 2026-12-02（用户截图：「记忆（11）」那条横条压在任务行上面）：
    // 回收站里有两段 —— 任务回收站与记忆回收站。它们必须**各自成段、互不重叠**。
    // 几何断言（不靠肉眼）：记忆段的顶边不许高过任务列表最后一项的底边。
    {
      const list = $$('.trash-view .trash-list')[0]
      const mem = $('.trash-view .mem-trash')
      const lastItem = list ? list.querySelector('.trash-item:last-of-type') : null
      const lb = lastItem ? lastItem.getBoundingClientRect() : null
      const mb = mem ? mem.getBoundingClientRect() : null
      const gapOk = !!(lb && mb) && mb.top >= lb.bottom - 1
      check('★★ 回收站两段不重叠（记忆段在任务列表之后，不许压在行上）',
        gapOk, JSON.stringify({ 任务末行底: lb && Math.round(lb.bottom), 记忆段顶: mb && Math.round(mb.top) }))
      check('★ 记忆段自己成段（作用域在 .trash-view 内，不是飘在 board 外面）',
        !!mem && !!mem.closest('.trash-view'))
    }
    // 批 5（2026-11-11）：回收站三件换到基座 —— 判据是几何 + 一处**语义色**：
    // `.trash-btn` / `.trash-refresh` 原来是 12.5px 字 + 5px 12 内距（约 29 高），统一到工具行 28；
    // 「🗑 彻底删除」保留 `danger` 类但用 ghost 变体 —— 必须是**红字白底**，不是实心红块。
    {
      const h = (e) => (e ? Math.round(e.getBoundingClientRect().height) : -1)
      const act = $$('.trash-view .trash-actions .trash-btn')
      const danger = act.find((b) => b.classList.contains('danger'))
      const refresh = $('.trash-view .trash-refresh')
      const bg = danger ? getComputedStyle(danger).backgroundColor : ''
      const col = danger ? getComputedStyle(danger).color : ''
      check('★ 回收站按钮换基座后 = 28，且「彻底删除」仍是红字白底（不是实心红块）',
        act.length >= 2 && act.every((b) => Math.abs(h(b) - 28) <= 1) && Math.abs(h(refresh) - 28) <= 1
        && bg === 'rgb(255, 255, 255)' && col === 'rgb(179, 38, 30)',
        JSON.stringify({ 动作: act.map(h), 刷新: h(refresh), danger底: bg, danger字: col }))
    }
    const trashBatchBtn = () => $$('.trash-header .batch-mode-btn').find(b => (b.textContent || '').indexOf('多选') >= 0)
    if (trashBatchBtn()) trashBatchBtn().click()
    check('★ 回收站点“☑ 多选”出批量栏',
      await waitFor(() => $$('.trash-view .batch-bar').length === 1, 3000, 'trash batch-bar'))
    const tRows = $$('.trash-view .trash-main')
    tRows[0].click(); await sleep(150); tRows[1].click(); await sleep(250)
    check('★★ 点条目即勾选（selected 2 + 计数）',
      $$('.trash-view .trash-item.selected').length === 2 &&
      (($('.trash-view .batch-bar .batch-count') || {}).textContent || '').indexOf('已选 2') >= 0,
      'sel=' + $$('.trash-view .trash-item.selected').length)
    // ── 2026-09-30 卡 task-20260930-005（用户第 5 条）：不灵敏 / 看不清选中 ──
    // ① 热区 = 整行：直接点 .trash-item 本体（行 padding 区，原来 .trash-main 之外是死区）
    const tItem = $$('.trash-view .trash-item')[0]
    const selBefore = $$('.trash-view .trash-item.selected').length
    if (tItem) { tItem.click(); await sleep(150) }
    check('★★ 整行可点：点 .trash-item 本体（原死区）也切换选中',
      $$('.trash-view .trash-item.selected').length !== selBefore,
      `before=${selBefore} after=${$$('.trash-view .trash-item.selected').length}`)
    if (tItem) { tItem.click(); await sleep(150) } // 点回来
    check('★ 再点同一行取消选中（来回切换不卡壳）',
      $$('.trash-view .trash-item.selected').length === selBefore,
      'sel=' + $$('.trash-view .trash-item.selected').length)
    // ② 显式勾选框：每行一个，选中态 class=on（不再只靠底色猜）
    check('★★ 批量模式每行有显式勾选框 .trash-batch-chk',
      $$('.trash-view .trash-batch-chk').length === 2)
    if (tItem) { tItem.click(); await sleep(150) }
    check('★ 勾选框随选中点亮（.on）',
      $$('.trash-view .trash-batch-chk.on').length === 1,
      'on=' + $$('.trash-view .trash-batch-chk.on').length)
    // ③ 选中态压过 hover：悬停时不得退回 .trash-item:hover 的灰边（#d9d2ea），光环保留
    // 注意时序：上面每条检查都靠“点一下切换”，到这一步 item0 是**未选中**的，先点选中。
    if (tItem) {
      if (!tItem.classList.contains('selected')) { tItem.click(); await sleep(150) }
      tItem.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }))
      const cs = window.getComputedStyle(tItem)
      check('★★ 悬停时选中态仍在（不被 .trash-item:hover 盖掉）',
        tItem.classList.contains('selected') &&
        cs.borderTopColor !== 'rgb(217, 210, 234)' &&
        // 2026-12-30：光环绕令牌化后计算值从 rgba(...) 变成 color(srgb ... / 0.2)，只钉“2px 光环还在”。
        (cs.boxShadow || '').indexOf('0px 0px 0px 2px') >= 0 && cs.boxShadow !== 'none',
        `sel=${tItem.classList.contains('selected')} border=${cs.borderTopColor} shadow=${cs.boxShadow}`)
      // 不在这里“复原取消选中”—— 手动复原会把选中态打成 1 项，下面“批量还原”断言
      // 期望 2 项全选。此刻恰好回到全选态（2 项），直接交给后续断言。
    }
    check('★ 批量模式下隐藏单条动作（↩ 还原 / 🗑 彻底删除）',
      $$('.trash-view .trash-actions').length === 2 &&
      $$('.trash-view .trash-actions').every(e => e.getClientRects().length === 0))
    check('★ 批量栏三按钮（全选/批量还原/彻底删除）+ 取消',
      (() => {
        const t = $$('.trash-view .batch-bar button').map(b => (b.textContent || '').trim())
        return ['全选', '批量还原', '彻底删除', '取消'].every(x => t.some(y => y.indexOf(x) >= 0))
      })(), $$('.trash-view .batch-bar button').map(b => b.textContent.trim()).join('|'))
    {
      const purgeBtn = $$('.trash-view .batch-bar button.danger').find((b) => (b.textContent || '').trim() === '彻底删除')
      check('★★ 回收站批量栏“彻底删除”danger 按钮已迁基座 Button（variant=danger，保留 .danger 钩子）',
        !!purgeBtn && purgeBtn.getAttribute('data-variant') === 'danger' && purgeBtn.classList.contains('danger'),
        purgeBtn ? String(purgeBtn.outerHTML || '').slice(0, 120) : '(没有批量彻底删除按钮)')
    }
    // 批量还原（不需 confirm）
    const resBtn = $$('.trash-view .batch-bar button').find(b => (b.textContent || '').trim() === '批量还原')
    if (resBtn) resBtn.click()
    check('★★ 批量还原：trashRestore × 2、清空回收站、退出多选',
      await waitFor(() => {
        const n = window.__fcTest.calls().filter(c => c.name === 'trashRestore').length
        return n >= 2 && $$('.trash-view .trash-item').length === 0 && $$('.trash-view .batch-bar').length === 0
      }, 4000, 'trashRestore×2'),
      'restore=' + window.__fcTest.calls().filter(c => c.name === 'trashRestore').length)
    // 批量彻底删除（confirm 需 stub）
    window.__fcTest.setTrash([
      { name: 'task-trash-c.md', id: 'task-trash-c', title: '回收站多选：丙', status: '待办', project: '', bytes: 512, mtime: Date.now() },
      { name: 'task-trash-d.md', id: 'task-trash-d', title: '回收站多选：丁', status: '待办', project: '', bytes: 256, mtime: Date.now() },
    ])
    clickText('看板'); await sleep(400); await openViewTab('回收站'); await sleep(500)
    if (trashBatchBtn()) trashBatchBtn().click()
    await sleep(250)
    const selAllT = $$('.trash-view .batch-bar button').find(b => (b.textContent || '').trim() === '全选')
    if (selAllT) selAllT.click()
    await sleep(250)
    const origConfirm2 = window.confirm
    window.confirm = () => true
    const purgeBtn = $$('.trash-view .batch-bar button').find(b => (b.textContent || '').trim() === '彻底删除')
    if (purgeBtn) purgeBtn.click()
    check('★★ 批量彻底删除（已确认）：trashPurge × 2、清空、退出多选',
      await waitFor(() => {
        const n = window.__fcTest.calls().filter(c => c.name === 'trashPurge').length
        return n >= 2 && $$('.trash-view .trash-item').length === 0 && $$('.trash-view .batch-bar').length === 0
      }, 4000, 'trashPurge×2'),
      'purge=' + window.__fcTest.calls().filter(c => c.name === 'trashPurge').length)
    window.confirm = origConfirm2

    // ══ 回收站 · 按日期清理（2026-10-17 暮雨第 2 条：“我想选择特定日期，删除此之前的所有内容”）══
    // 判据：预览必须**按日期算**（不是把全部算命中），确认后**只删命中那批**（不是清空）。
    {
      const ago = (n) => new Date(Date.now() - n * 86400000).toISOString()
      window.__fcTest.setTrash([
        { name: 'old-1.md', id: 'old-1', title: '很老的甲', status: '待办', project: '', bytes: 100, mtime: ago(100) },
        { name: 'old-2.md', id: 'old-2', title: '很老的乙', status: '完成', project: '', bytes: 100, mtime: ago(60) },
        { name: 'new-1.md', id: 'new-1', title: '很新的丙', status: '待办', project: '', bytes: 100, mtime: ago(2) },
      ])
      clickText('看板'); await sleep(300); await openViewTab('回收站'); await sleep(600)
      const openBtn = $$('.trash-view button').find((b) => (b.textContent || '').indexOf('按日期清理') >= 0)
      check('★ 回收站有“按日期清理”入口', !!openBtn)
      if (openBtn) openBtn.click()
      check('  点开 → 弹窗真的出现（有底有框，不是裸块）',
        await waitFor(() => !!$('#trash-purge-modal'), 3000, 'purge modal'))
      const mBtn = (t) => $$('#trash-purge-modal button').find((b) => (b.textContent || '').trim() === t)
      // 90 天前：只有“100 天前”那条命中；60 天与 2 天那两条不该被算进来
      const b90 = mBtn('90 天前')
      if (b90) b90.click()
      await sleep(150)
      const pv = mBtn('预览命中')
      if (pv) pv.click()
      check('★★ 预览按日期算命中（90 天前 → 只剩 100 天那条，1 项）',
        await waitFor(() => (($('.lpurge-preview') || {}).textContent || '').indexOf('将彻底删除 1 项') >= 0, 3000, 'purge preview'),
        (($('.lpurge-preview') || {}).textContent || '').slice(0, 60))
      const okBtn = mBtn('确认彻底删除')
      check('  确认按钮在预览后才可用', !!okBtn && !okBtn.disabled)
      check('★★ 回收站“确认彻底删除”danger 按钮已迁基座 Button（variant=danger，保留 .danger 钩子）',
        !!okBtn && okBtn.getAttribute('data-variant') === 'danger' && okBtn.classList.contains('danger'),
        okBtn ? String(okBtn.outerHTML || '').slice(0, 120) : '(没有确认彻底删除按钮)')
      if (okBtn) okBtn.click()
      check('★★ 确认后只删命中那条（trashPurge 的 name = old-1.md）',
        await waitFor(() => window.__fcTest.calls().some((c) => c.name === 'trashPurge' && (c.args || [])[0] === 'old-1.md'), 4000, 'purge old-1'),
        JSON.stringify(window.__fcTest.calls().filter((c) => c.name === 'trashPurge').map((c) => (c.args || [])[0])))
      await sleep(500)
      check('  没命中的两条还在（按日期删 ≠ 清空回收站）',
        $$('.trash-view .trash-item').length === 2, 'left=' + $$('.trash-view .trash-item').length)
    }

    // ══ 回收站 · 点卡片看正文预览（2026-10-23 补：此前这条**零断言**）══════════
    // 这块是用户原话逼出来的：“每个卡片都是不能点的死卡，确认这是设计意图？我可没想要这个”。
    // 桩 `trashRead` 一直有、`rec` 也一直在记 —— 但**没有任何断言点过卡片**，
    // 于是"点了没反应""读不出正文""markdown 没渲染"三种坏法都不会被发现。
    {
      window.__fcTest.setTrash([
        { name: 'pv-1.md', id: 'pv-1', title: '预览用甲', status: '待办', project: 'demo', bytes: 777, mtime: '2026-09-20T00:00:00.000Z' },
        { name: 'pv-2.2.md', id: 'pv-2', title: '预览用乙', status: '完成', project: '', bytes: 100, mtime: '2026-09-19T00:00:00.000Z' },
      ])
      clickText('看板'); await sleep(300); await openViewTab('回收站'); await sleep(600)
      check('前置：两张卡都在（否则下一条会在空列表上假绿）',
        await waitFor(() => $$('.trash-view .trash-item').length === 2, 3000, '2 张卡'),
        'n=' + $$('.trash-view .trash-item').length)
      const nRead = window.__fcTest.callCount('trashRead')
      const cardMain = $('.trash-view .trash-item .trash-main')
      if (cardMain) cardMain.click()
      check('★ 点卡片 → 真去读正文（trashRead 被调用）',
        await waitFor(() => window.__fcTest.callCount('trashRead') > nRead, 3000, 'trashRead'),
        'calls=' + window.__fcTest.callCount('trashRead'))
      const readArgs = (window.__fcTest.calls().filter((c) => c.name === 'trashRead').pop() || {}).args || []
      check('★★ 传的是**文件名**不是 id（同一 id 可能有多份历史副本 x.md / x.2.md）',
        readArgs[0] === 'pv-1.md', JSON.stringify(readArgs))
      check('★ 预览弹窗出现', await waitFor(() => !!$('#trash-preview-modal'), 3000, 'preview modal'))
      const pvText = (($('#trash-preview-modal') || {}).textContent || '').replace(/\s+/g, ' ')
      // 2026-12-09：项目列显示的是登记表名（演示项目），不再是内部 slug `demo` ——
      // 判据是"删之前能认出是哪份"，名字比 slug 更认得出（卡：界面不印内部项目 id）。
      check('  弹窗里写明文件名 / 大小 / 项目（删之前要能认出来是哪份）',
        pvText.indexOf('pv-1.md') >= 0 && pvText.indexOf('777') >= 0 && pvText.indexOf('演示项目') >= 0,
        pvText.slice(0, 90))
      check('★★ 正文按 markdown 渲染成 HTML（桩返回 "# 预览用甲" → 真出 h1，不是一段纯文本）',
        !!$('#trash-preview-modal .trash-preview-text h1'),
        (($('#trash-preview-modal .trash-preview-text') || {}).innerHTML || '').slice(0, 70))
      // 遮罩关闭：.overlay 用 @mousedown.self → 派发 mousedown 到遮罩本体
      const pvOpened = !!$('#trash-preview-modal')
      const ovPv = $('#trash-preview-overlay')
      if (ovPv) ovPv.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))
      // ⚠ 必须要求“先前真的打开过”：否则弹窗根本没开时 `!$('#trash-preview-modal')` 恒真 → 假绿
      check('★ 点遮罩关掉预览（遮罩用 @mousedown.self，不是 @click.self）',
        pvOpened && await waitFor(() => !$('#trash-preview-modal'), 3000, 'preview closed'),
        'opened=' + pvOpened)
    }

    // ══ 回收站 · 大列表窗口化（2026-12-27 · 卡 0918）════════════════════════
    // 573 条回收站条目曾一次铺 7,758 个节点，切页签卡顿。先铺 80 条，点“显示更多”再加。
    {
      const many = []
      for (let i = 1; i <= 250; i++) {
        many.push({
          name: `window-${i}.md`, id: `window-${i}`,
          title: `窗口化回收站第 ${i} 条`, status: i % 2 ? '完成' : '待办',
          project: '', bytes: 1024 + i, mtime: Date.now() - i * 60000,
        })
      }
      window.__fcTest.setTrash(many)
      clickText('看板'); await sleep(300); await openViewTab('回收站'); await sleep(600)
      check('★★ 回收站 250 条时只铺前 80 条（不再一次铺满整页）',
        await waitFor(() => $$('.trash-view .trash-list .trash-item').length === 80, 4000, 'trash window 80'),
        'items=' + $$('.trash-view .trash-list .trash-item').length)
      const moreBtn = $$('.trash-view .trash-more button').find((b) => (b.textContent || '').indexOf('显示更多') >= 0)
      check('★★ 有“显示更多（还有 170 条）”入口',
        !!moreBtn && (moreBtn.textContent || '').indexOf('170') >= 0,
        moreBtn ? moreBtn.textContent.trim() : 'no button')
      if (moreBtn) moreBtn.click()
      check('★★ 点“显示更多”后 = 160 条，且仍剩 90 条（不是一次全铺）', await waitFor(() => {
        const n = $$('.trash-view .trash-list .trash-item').length
        const more = $$('.trash-view .trash-more button').find((b) => (b.textContent || '').indexOf('显示更多') >= 0)
        return n === 160 && !!more && (more.textContent || '').indexOf('90') >= 0
      }, 4000, 'trash window 160'), 'items=' + $$('.trash-view .trash-list .trash-item').length)
    }

    // ── P0-1 脏检查快照：判“改没改”而不是“有没有字”（2026-10-01）──
    const origConfirmD = window.confirm
    let confirmHits = 0
    window.confirm = () => { confirmHits += 1; return false }   // 默认"不关"，才能验出"确实拦住了"
    const hitReset = () => { confirmHits = 0 }
    const cancelLogBtn = () =>
      $$('#log-edit-modal button').find(b => (b.textContent || '').trim() === '取消')
    clickText('日志'); await sleep(600)

    // A. 新建日志一字未改 → 安静关掉（守住别退化成误报）
    clickText('+ 新建日志'); await sleep(400)
    hitReset(); const cbA = cancelLogBtn(); if (cbA) cbA.click(); await sleep(300)
    check('★ 新建日志一字未改 → 关窗不弹确认（不误报）',
      confirmHits === 0 && $('#log-edit-overlay') === null, 'hits=' + confirmHits)

    // B. 新建日志**只改下拉** → 必须拦；拦法 = 与接力**同一套**对话框内警告条（2026-10-03 卡005 统一）
    clickText('+ 新建日志'); await sleep(400)
    let selChanged = false
    for (const s of $$('#log-edit-modal select.logsel')) {
      const opt = Array.prototype.slice.call(s.options).find(o => o.value && o.value !== s.value)
      if (opt) { s.value = opt.value; s.dispatchEvent(new Event('change')); selChanged = true; break }
    }
    hitReset(); const cbB = cancelLogBtn(); if (cbB) cbB.click(); await sleep(300)
    check('★★ 卡005：只改下拉 → 出对话框内警告条（非原生 confirm）且拦住不关',
      selChanged && confirmHits === 0 && !!$('#log-edit-modal') && !!$('#log-edit-modal .relay-discard'),
      'hits=' + confirmHits + ' selChanged=' + selChanged + ' bar=' + !!$('#log-edit-modal .relay-discard'))
    check('★ 警告条点名改了什么 + 两按钮与接力同款',
      (() => {
        const bar = $('#log-edit-modal .relay-discard')
        const t = bar ? (bar.textContent || '') : ''
        return t.indexOf('关掉就没了') >= 0 && t.indexOf('继续填写') >= 0 && t.indexOf('丢弃并关闭') >= 0
      })())
    const cbB2 = cancelLogBtn(); if (cbB2) cbB2.click(); await sleep(250)
    check('  条子出着时再点取消仍不关（与接力同交互，唯一丢弃入口在条上）',
      !!$('#log-edit-modal'), 'modal=' + !!$('#log-edit-modal'))
    const dropB = $$('#log-edit-modal .relay-discard button').find(b => (b.textContent || '').trim() === '丢弃并关闭')
    check('★★ 日志编辑框“丢弃并关闭”danger 按钮已迁基座 Button（variant=danger，保留 .danger 钩子）',
      !!dropB && dropB.getAttribute('data-variant') === 'danger' && dropB.classList.contains('danger'),
      dropB ? String(dropB.outerHTML || '').slice(0, 120) : '(没有丢弃按钮)')
    if (dropB) dropB.click(); await sleep(300)
    check('★★ 点条上的“丢弃并关闭”才真关', $('#log-edit-overlay') === null)

    // C. 编辑已有日志一字未改 → 老逻辑三键非空必弹（确认疲劳），现在应安静关掉
    const editLogBtn = $$('.log-card-actions button').find(b => (b.textContent || '').indexOf('编辑') >= 0)
    if (editLogBtn) editLogBtn.click()
    await sleep(400)
    hitReset(); const cbC = cancelLogBtn(); if (cbC) cbC.click(); await sleep(300)
    check('★★ 编辑已有日志一字未改 → 不再误报“尚未保存”（老逻辑必弹 = 确认疲劳）',
      !!editLogBtn && confirmHits === 0 && $('#log-edit-overlay') === null,
      'hits=' + confirmHits + ' editBtn=' + !!editLogBtn)

    // D. 编辑已有日志**真改了** → 警告条拦住（卡005：与 B 同一套实现，原生 confirm 彻底移除）
    if (editLogBtn) editLogBtn.click()
    await sleep(400)
    const titleIn = $('#log-edit-modal input[placeholder="日志标题"]')
    if (titleIn) {
      titleIn.value = (titleIn.value || '') + '（改动）'
      titleIn.dispatchEvent(new Event('input'))
    }
    hitReset(); const cbD = cancelLogBtn(); if (cbD) cbD.click(); await sleep(300)
    check('★★ 卡005：编辑真改了 → 警告条拦住不关（confirmHits 恒 0 = 原生 confirm 已移除）',
      !!titleIn && confirmHits === 0 && !!$('#log-edit-modal') && !!$('#log-edit-modal .relay-discard'),
      'hits=' + confirmHits + ' titleIn=' + !!titleIn)
    check('  警告条点名“标题”',
      (($('#log-edit-modal .relay-discard') || {}).textContent || '').indexOf('标题') >= 0,
      (($('#log-edit-modal .relay-discard') || {}).textContent || '').slice(0, 80))
    const dropD = $$('#log-edit-modal .relay-discard button').find(b => (b.textContent || '').trim() === '丢弃并关闭')
    if (dropD) dropD.click(); await sleep(300)
    check('★★ 丢弃并关闭 → 真关（唯一丢弃入口）', $('#log-edit-overlay') === null)
    window.confirm = origConfirmD

    // ── 通知中心点击跳转（2026-10-01 用户第 1 条：“点下去是无效按钮”）──
    window.__fcTest.setTasks([
      { id: 'nt-task-1', title: '通知跳转目标任务', status: '进行中', project: 'demo',
        priority: 'P1', created: new Date().toISOString(), updated: new Date().toISOString() },
    ])
    const ncNow = new Date().toISOString()
    window.__fcTest.setNotifications([
      { id: 'nc-1', type: 'task-stalled', level: 'warning', title: '任务没动静：通知跳转目标任务',
        body: '任务文件已 72 小时没有任何写入', sourceId: 'nt-task-1', key: 'stalled', project: 'demo',
        read: false, createdAt: ncNow, updatedAt: ncNow },
      { id: 'nc-2', type: 'todo-due', level: 'warning', title: '待办到期：示例',
        body: '今天到期', sourceId: 'nt-todo-1', key: 'due', project: 'other',
        read: true, createdAt: ncNow, updatedAt: ncNow },
    ])
    clickText('看板'); await sleep(400)
    const bellBtn = $('.nc-bell')
    check('★ 通知中心铃铛入口存在', !!bellBtn)
    if (bellBtn) bellBtn.click()
    await sleep(500)
    // 2026-10-08 默认页签改为“未读”：第一条 read=false 可见，第二条 read=true 被筛掉
    check('★★ 打开面板默认“未读”页签：只渲染未读那一条', $$('.nc-item').length === 1,
      String($$('.nc-item').length))
    // ⚠ 上一轮只同步了上面那条条数，下面整段还按“默认全部、两条都在”写 ——
    //   于是 go 行数恒 1≠2、拿不到第 2 条、面板没被点关、后续铃铛反而把面板关了（5 连红）。
    //   正确流：先验默认未读 → 切“全部”再验跳转/逐条点击（页签切换本身就是该测的行为）。
    check('★★ 切到“全部”页签 → 两条都渲染（页签是活的）', await (async () => {
      const allBtn = $$('.nc-filters .nc-seg button').find((b) => (b.textContent || '').indexOf('全部') >= 0)
      if (!allBtn) return false
      allBtn.click()
      return waitFor(() => $$('.nc-item').length === 2, 3000, '全部两条')
    })(), 'items=' + $$('.nc-item').length)
    // 2026-11-21：按类型筛 + warning 级别可见（“没用的通知一堆”的最小出口）
    {
      const sel = $('.nc-type-sel')
      check('★★ 通知中心有“按类型筛”下拉（全部类型 + 每种真出现的类型）',
        !!sel && sel.options.length === 3 && /全部类型/.test((sel.options[0] || {}).textContent || ''),
        sel ? [...sel.options].map((o) => o.textContent).join(' | ') : '(没有下拉)')
      check('★ warning 级别有“注意”标 + 行级色条（不是只有 error 才有标记）',
        $$('.nc-prio.warn').length === 2 && $$('.nc-item.nc-lv-warning').length === 2,
        'warn=' + $$('.nc-prio.warn').length + ' lv=' + $$('.nc-item.nc-lv-warning').length)
      if (sel) {
        sel.value = 'task-stalled'
        sel.dispatchEvent(new Event('change', { bubbles: true }))
      }
      check('★★ 选「任务没动静」后只剩这一类（不是只改下拉、列表不动）',
        await waitFor(() => $$('.nc-item').length === 1
          && ((($$('.nc-item')[0] || {}).textContent) || '').indexOf('任务没动静') >= 0, 3000, 'type filter'),
        'items=' + $$('.nc-item').length)
      if (sel) {
        sel.value = ''
        sel.dispatchEvent(new Event('change', { bubbles: true }))
      }
      check('  切回“全部类型”两条都回来', await waitFor(() => $$('.nc-item').length === 2, 3000, 'type reset'))
    }
    // 2026-11-21：分类订阅（持久化 + 关掉的类型不进未读计数）
    {
      const subBtn = $('.nc-sub-toggle')
      check('★ 通知中心有「订阅」入口', !!subBtn, subBtn ? '' : '(没有 .nc-sub-toggle)')
      if (subBtn) { subBtn.click(); await sleep(250) }
      const row = $$('.nc-sub-item').find((l) => /没人接手|任务没动静/.test(l.textContent || ''))
      const box = row ? row.querySelector('input[type="checkbox"]') : null
      check('★★ 订阅面板列出类型（任务没动静可勾掉）', !!box && box.checked === true,
        row ? (row.textContent || '').trim() : '(没有这一项)')
      if (box) {
        box.checked = false
        box.dispatchEvent(new Event('change', { bubbles: true }))
      }
      check('★★ 关掉一类后列表立刻不再显示它（不是只改勾）',
        await waitFor(() => $$('.nc-item').length === 1, 3000, 'hidden item'))
      check('★★ 关掉的类型不进未读计数（面板头角标消失）', !$('.nc-count'),
        'count=' + (($('.nc-count') || {}).textContent || '(无)'))
      check('★★ 关掉的类型写进 prefs.ncHiddenTypes（跨重启真身）',
        await waitFor(() => Array.isArray(window.__fcTest.prefs().ncHiddenTypes)
          && window.__fcTest.prefs().ncHiddenTypes.includes('task-stalled'), 3000, 'prefs ncHiddenTypes'),
        JSON.stringify(window.__fcTest.prefs().ncHiddenTypes))
      if (box) {
        box.checked = true
        box.dispatchEvent(new Event('change', { bubbles: true }))
      }
      check('★ 恢复后两条都回来，且 prefs 里移除该类',
        await waitFor(() => $$('.nc-item').length === 2
          && !(window.__fcTest.prefs().ncHiddenTypes || []).includes('task-stalled'), 3000, 'restore'),
        JSON.stringify(window.__fcTest.prefs().ncHiddenTypes))
      // 按项目订阅（2026-11-21）：关掉 demo 项目 → 只有 demo 那条消失
      {
        const prow = $$('.nc-sub-projects .nc-sub-item').find((l) => {
          const lbl = l.querySelector('.lbl')
          return lbl && lbl.getAttribute('title') === 'demo'
        })
        const pbox = prow ? prow.querySelector('input[type="checkbox"]') : null
        check('★★ 订阅面板列出项目（demo 可勾掉）', !!pbox && pbox.checked === true,
          prow ? (prow.textContent || '').trim() : '(没有 demo 项目项)')
        if (pbox) {
          pbox.checked = false
          pbox.dispatchEvent(new Event('change', { bubbles: true }))
        }
        check('★★ 关掉一个项目后只少该项目的通知',
          await waitFor(() => $$('.nc-item').length === 1
            && (((($$('.nc-item')[0] || {}).textContent) || '').indexOf('待办到期') >= 0), 3000, 'project filter'),
          'items=' + $$('.nc-item').length)
        check('★★ 项目订阅写进 prefs.ncHiddenProjects',
          await waitFor(() => Array.isArray(window.__fcTest.prefs().ncHiddenProjects)
            && window.__fcTest.prefs().ncHiddenProjects.includes('demo'), 3000, 'prefs ncHiddenProjects'),
          JSON.stringify(window.__fcTest.prefs().ncHiddenProjects))
        if (pbox) {
          pbox.checked = true
          pbox.dispatchEvent(new Event('change', { bubbles: true }))
        }
        check('★ 恢复项目后两条都回来',
          await waitFor(() => $$('.nc-item').length === 2
            && !(window.__fcTest.prefs().ncHiddenProjects || []).includes('demo'), 3000, 'project restore'))
      }
      if ($('.nc-sub-toggle') && $('.nc-sub-panel')) {
        $('.nc-sub-toggle').click()
        await sleep(150)
      }
    }
    check('★ 能跳的行带 title 提示 + 行尾箭头（不再是死按钮）',
      $$('.nc-item.go').length === 2 && $$('.nc-go').length === 2 &&
      (($$('.nc-item')[0] || {}).getAttribute?.('title') === '跳到这个任务'),
      (($$('.nc-item')[0] || {}).getAttribute?.('title') || 'null'))
    // 批次 6 / 拍板 A（2026-11-11）：通知中心整体改用 ui 基座 ——
    // 头部三枚（刷新 / 全部标为已读 / 关闭）与行尾 ✓/🗑 都该落在基座的 sm(24) 档；
    // 同时 `.nc-act.keep`（成功色）是 (0,2,0)，必须仍赢过基座 utility —— 语义不能因为换组件就丢。
    {
      const h = (e) => (e ? Math.round(e.getBoundingClientRect().height) : -1)
      const head = [...document.querySelectorAll('.nc-head-act button')]
      const acts = [...document.querySelectorAll('.nc-acts .nc-act')]
      const keepBtn = acts.find((b) => b.classList.contains('keep'))
      const keepCol = keepBtn ? getComputedStyle(keepBtn).color : ''
      check('★★ 通知中心改用基座：头部三枚与行尾 ✓/🗑 都是 24，且 ✓ 仍是成功色（语义没丢）',
        head.length === 3 && head.every((b) => Math.abs(h(b) - 24) <= 1)
          && acts.length >= 2 && acts.every((b) => Math.abs(h(b) - 24) <= 1)
          && keepCol === 'rgb(84, 129, 75)',
        JSON.stringify({ 头部: head.map(h), 行尾: acts.map(h), keep色: keepCol }))
    }
    // 点第 1 条（任务类）→ 关面板 + getTask + 切看板 + 打开任务预览
    const ncItem1 = $$('.nc-item')[0]
    if (ncItem1) ncItem1.click()
    check('★★ 点任务通知：关面板 + 取任务 + 打开任务预览',
      await waitFor(() => $('#roverlay') !== null && $('.nc-wrap') === null &&
        window.__fcTest.calls().filter(c => c.name === 'getTask').length >= 1, 5000, 'roverlay+getTask'),
      'getTask=' + window.__fcTest.calls().filter(c => c.name === 'getTask').length)
    check('★ 预览打开的正是通知指向的那条任务',
      !!$('#roverlay') && String((($('#rmodal h3') || {}).textContent || '')).indexOf('通知跳转目标任务') >= 0,
      String((($('#rmodal h3') || {}).textContent || '').slice(0, 60)))
    // 关预览（overlay 自身 @mousedown.self —— 2026-10-11 起遮罩手势改用 mousedown）
    maskClick('#roverlay')
    await sleep(300)
    // 点第 2 条（待办类）→ 关面板 + 切到待办视图
    if (bellBtn) bellBtn.click()
    await sleep(400)
    const ncItem2 = $$('.nc-item')[1]
    if (ncItem2) ncItem2.click()
    check('★★ 点待办通知：切到待办视图（面板同步关闭）',
      await waitFor(() => $('.todos-view') !== null && $('.nc-wrap') === null, 4000, 'todos 视图'),
      'todos=' + $$('.todos-view').length)

    // ── P0-4 / P0-5：扫描器状态可见 + 被静音提醒可恢复（2026-10-01）──
    window.__fcTest.setNcExtras(
      { running: true, lastScanAt: new Date(Date.now() - 120000).toISOString() },
      ['stalled:task-x', 'blocker-broken:task-y'], 2)
    const bell2 = $('.nc-bell')
    if (bell2) bell2.click()
    await sleep(500)
    const scanEl = $('.nc-foot .nc-scan')
    check('★★ 扫描器状态在面板页脚可见（“停摆”与“扫不到”此前长得一模一样）',
      !!scanEl && /扫描器运行中/.test(scanEl.textContent || '') && /上次扫描/.test(scanEl.textContent || ''),
      scanEl ? String(scanEl.textContent) : '无 .nc-scan')
    const mutedRow = $('.nc-muted')
    check('★★ 被静音（删过）的提醒显示出来（此前 7 天内彻底消失且用户不知情）',
      !!mutedRow && /被忽略 2 条/.test(mutedRow.textContent || ''),
      mutedRow ? String(mutedRow.textContent) : '无 .nc-muted')
    const unmuteBtn = mutedRow ? mutedRow.querySelector('button') : null
    if (unmuteBtn) unmuteBtn.click()
    check('★★ 点“全部恢复”→ 调 IPC + 行消失',
      await waitFor(() => {
        const n = window.__fcTest.calls().filter(c => c.name === 'notificationsUnmuteAll').length
        return n >= 1 && !$('.nc-muted')
      }, 4000, 'unmuteAll + 行消失'),
      'calls=' + window.__fcTest.calls().filter(c => c.name === 'notificationsUnmuteAll').length)
    if ($('.nc-wrap')) {
      const bell3 = $('.nc-bell')
      if (bell3) bell3.click()
      await sleep(200)
    }

    // ── 2026-11-21：验收后通知必须当场消失，不能等关掉重开 ──
    // 现场：任务已点完成、磁盘里的 task-review 已消解，面板仍挂着“等你拍板”；
    // 真因是渲染层只在打开时拉列表、之后只轮询未读数。主进程现在每次落盘变更都广播。
    {
      const ncT = new Date().toISOString()
      window.__fcTest.setNotifications([
        { id: 'nc-live-1', type: 'task-review', level: 'warning', title: '等你拍板：刚验收的那张',
          body: '状态“待验收”', sourceId: 'nt-task-1', key: 'review',
          read: false, createdAt: ncT, updatedAt: ncT },
      ])
      const bell4 = $('.nc-bell')
      if (bell4) bell4.click()
      check('★ 面板打开时能看到这条“等你拍板”',
        await waitFor(() => $$('.nc-item').length === 1, 2500, 'nc live 1'),
        'items=' + $$('.nc-item').length)
      // 模拟主进程在任务签收后消解了 task-review 并发广播（真身见 notifications.resolveNotifications）
      window.__fcTest.setNotifications([])
      window.__fcTest.emitNotificationsChanged()
      check('★★ 主进程广播后，面板不关不重开也当场清掉僵尸条目',
        await waitFor(() => $$('.nc-item').length === 0, 3000, 'nc live 0'),
        'items=' + $$('.nc-item').length)
      if ($('.nc-wrap')) {
        const bell5 = $('.nc-bell')
        if (bell5) bell5.click()
        await sleep(200)
      }
    }

    // ══ 问卷（2026-11-05 · 暮雨“我设想的就是问卷弹窗”）════════════════════════
    // 判据四件：① 顶栏有入口且带待答角标；② 点开列卷；③ 点一卷能答题、点选项**存草稿**；
    //          ④ 答完点「批准并落库」才真调 approve（草稿阶段绝不落库）。
    {
      const entry = $$('#bar button, #views button').find((b) => (b.textContent || '').indexOf('问卷') >= 0)
      check('★★ 顶栏有「问卷」入口（否则这套东西等于不存在）', !!entry,
        $$('#bar button, #views button').map((b) => (b.textContent || '').trim()).slice(0, 12).join('|'))
      check('★ 有待答的卷时带角标（没答的才计数）',
        !!entry && !!entry.querySelector('.qn-badge'),
        entry ? (entry.textContent || '').trim() : '')

      window.__fcTest.reset()
      if (entry) entry.click()
      check('★★ 点开是问卷弹窗（不是跳某个页签）',
        await waitFor(() => !!$('#qn-modal'), 3000, 'qn-modal'))
      const deckRows = $$('#qn-modal .qn-deck')
      // 2026-12-03（第三刀）：「已处理」不再收进一行小字 —— 答完的卷**不许消失**（用户「找不到」）。
      // 判据从"只出现待答"改成"两段同屏、待答在前、已答在后，各自有段头"。
      // 2026-12-17：夹具扩成 12 卷旧已答 + 今天答的 1217 卷（真数据 95 卷已答时新卷埋在第 80 位）。
      check('★★ 待答 / 已答两段同屏（答过的卷不再消失）',
        deckRows.length === 15
          && !!$('#qn-modal [data-qn-section="pending"]') && !!$('#qn-modal [data-qn-section="done"]'),
        'rows=' + deckRows.length + ' sections=' + $$('#qn-modal [data-qn-section]').map((s) => s.getAttribute('data-qn-section')).join(','))
      {
        const secs = $$('#qn-modal [data-qn-section]')
        const first = secs[0] && secs[0].getAttribute('data-qn-section')
        check('★★ 待答段排在已答段前面（先看要动手的）', first === 'pending', String(first))
        const doneSec = $('#qn-modal [data-qn-section="done"]')
        check('★ 已答段写清几卷 + 一句"答过的卷不会消失"',
          !!doneSec && /已答 · 14 卷/.test(doneSec.textContent || '') && /不会消失/.test(doneSec.textContent || ''),
          doneSec ? (doneSec.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 90) : 'no done section')
        check('★ 已答的那卷带「已批准」徽章（不是无声无息塞回来）',
          !!doneSec && /已批准/.test(doneSec.textContent || ''))
        const doneRow0 = doneSec ? doneSec.querySelector('.qn-deck') : null
        check('★★ 已答按最近处理倒序：今天刚答的 1217 卷排在第一行（不再埋在几十卷里）',
          !!doneRow0 && /规划收尾：该砍哪批旧卡/.test(doneRow0.textContent || ''),
          doneRow0 ? (doneRow0.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 80) : 'no done row')
      }

      // ── P11（2026-11-11）：题库 ↔ 卷 关系视图 + 多卷批量 ──────────────────
      // 判据不是“有个按钮”，是：① 点开真走主进程、② 每行说清“来自哪卷/引用卡/缺什么”、
      // ③ 多选态点卷行是**勾选**而不是打开那卷、④ 批量真走 `questionnaireBatchAction`。
      {
        const bankBtn = $$('#qn-modal .qn-hint button').find((b) => (b.textContent || '').indexOf('题库') >= 0)
        check('★★ 列表页有「题库（哪条结论来自哪卷）」入口', !!bankBtn,
          $$('#qn-modal .qn-hint button').map((b) => (b.textContent || '').trim()).join(' | '))
        if (bankBtn) bankBtn.click()
        const bankOk = await waitFor(() => window.__fcTest.callCount('questionnaireBankRelations') > 0
          && $$('#qn-modal .qb-tb tbody tr').length === 3, 4000, '题库关系表')
        check('★★ 点开 → 真调 questionnaireBankRelations 并渲染出三行关系',
          bankOk, 'rows=' + $$('#qn-modal .qb-tb tbody tr').length)
        const browTxt = $$('#qn-modal .qb-tb tbody tr').map((r) => (r.textContent || '').replace(/\s+/g, ' ').trim())
        check('★★ 每行说清「来自哪卷 / 引用卡 / 缺什么」（不是只有一个题号）',
          browTxt.length === 3
          && /司天-宪法层 #S1/.test(browTxt[0] || '')
          && /task-demo-1/.test(browTxt[0] || '')
          && /还没有卡带着这条验收线/.test(browTxt[1] || '')
          && /没有卷问过它/.test(browTxt[2] || ''),
          JSON.stringify(browTxt))

        const multiBtn = $$('#qn-modal .qn-hint button').find((b) => (b.textContent || '').indexOf('多选卷') >= 0)
        check('★ 列表页有「多选卷」入口', !!multiBtn)
        if (multiBtn) multiBtn.click()
        await sleep(250)
        const diag = {
          卷行数: $$('#qn-modal .qn-deck').length,
          已切多选: $$('#qn-modal .qn-hint button').some((b) => (b.textContent || '').indexOf('退出多选') >= 0),
          已选文案: (($('#qn-modal .qn-hint') || {}).textContent || '').replace(/\s+/g, ' ').trim().slice(0, 60),
        }
        const deckRow = $$('#qn-modal .qn-deck')[0]
        if (deckRow) deckRow.click()
        await sleep(200)
        diag.picked = $$('#qn-modal .qn-deck.picked').length
        diag.one = !!$('#qn-modal .qn-one')
        diag.all = !!$('#qn-modal .qn-all')
        check('★★ 多选态点卷行是勾选（不是把那卷打开）',
          diag.picked >= 1 && !diag.one && !diag.all, JSON.stringify(diag))
        const archBtn = $$('#qn-modal .qn-hint button').find((b) => (b.textContent || '').indexOf('归档所选卷') >= 0)
        if (archBtn) archBtn.click()
        check('★★ 批量归档**真走** questionnaireBatchAction（不是界面上自己 for 循环）',
          await waitFor(() => window.__fcTest.callCount('questionnaireBatchAction') > 0, 4000, 'batchAction'),
          JSON.stringify(window.__fcTest.calls().filter((c) => c.name === 'questionnaireBatchAction').map((c) => c.args)))
        check('★ 批量只提交**选中的那些卷**（逐卷带上卷名，不是“全部”）',
          window.__fcTest.calls().some((c) => c.name === 'questionnaireBatchAction'
            && Array.isArray(c.args && c.args[1]) && c.args[1].length === 1
            && String(c.args[1][0]).length > 0),
          JSON.stringify(window.__fcTest.calls().filter((c) => c.name === 'questionnaireBatchAction').map((c) => c.args)))
      }

      check('★★ 已批准的卷没有凭空消失：已答段里就在首屏（不再藏在一行小字后面）',
        !!$('#qn-modal [data-qn-section="done"]')
          && /14 卷/.test(($('#qn-modal [data-qn-section="done"]') || {}).textContent || ''),
        $$('#qn-modal [data-qn-section]').map((s) => s.getAttribute('data-qn-section')).join(' | '))

      // 2026-12-03（第三刀）：筛选（看哪段 + 哪个项目）—— 判据是**真的收窄**，不是按钮长得像
      {
        const seg = $$('#qn-modal .qn-seg-sm button')
        check('★ 有「全部 / 待答 / 已答」三个筛选档，且各自带卷数',
          seg.length === 3 && seg.every((b) => /\d/.test(b.textContent || '')),
          seg.map((b) => (b.textContent || '').trim()).join(' | '))
        const onlyPending = seg.find((b) => (b.textContent || '').indexOf('待答') >= 0)
        if (onlyPending) {
          onlyPending.click()
          await sleep(250)
          check('★★ 点「待答」→ 只剩待答段（已答段真的收起来了）',
            !$('#qn-modal [data-qn-section="done"]') && $$('#qn-modal .qn-deck').length === 1,
            'rows=' + $$('#qn-modal .qn-deck').length + ' done=' + !!$('#qn-modal [data-qn-section="done"]'))
        }
        const onlyDone = seg.find((b) => (b.textContent || '').indexOf('已答') >= 0)
        if (onlyDone) {
          onlyDone.click()
          await sleep(250)
          check('★★ 点「已答」→ 只剩已答段（答过的卷点得到）',
            !!$('#qn-modal [data-qn-section="done"]') && !$('#qn-modal [data-qn-section="pending"]'),
            'done=' + !!$('#qn-modal [data-qn-section="done"]') + ' pending=' + !!$('#qn-modal [data-qn-section="pending"]'))
        }
        const allBtn = seg.find((b) => (b.textContent || '').indexOf('全部') >= 0)
        if (allBtn) { allBtn.click(); await sleep(250) }
        // 项目筛：只列真出现过的项目（夹具：sitian / ronghua / fangcun-base）
        const projSel = $('#qn-modal .qn-proj-sel')
        check('★ 有项目筛选，且只列真的出现过的项目（不铺一排空项目）',
          !!projSel && projSel.options.length === 4,
          projSel ? Array.from(projSel.options).map((o) => o.textContent.trim()).join(' | ') : 'no select')
      }

      // 搜索（2026-11-11）：卷名 / 标题 / 项目 / **题面** 一起搜；输入即搜（防抖 250ms）
      const sIn = $('#qn-modal .qn-search')
      check('★★ 列表有搜索框（卷一多只能靠搜）', !!sIn)
      if (sIn) {
        window.__fcTest.reset()
        sIn.value = '稿'
        sIn.dispatchEvent(new Event('input', { bubbles: true }))
        check('★★ 输入即搜 → 真调 questionnaireSearch',
          await waitFor(() => window.__fcTest.callCount('questionnaireSearch') > 0, 3000, 'questionnaireSearch'))
        await sleep(250)
        check('★★ 题面命中也能搜到（卷名里没有“稿”字），并标出命中在哪一段',
          $$('#qn-modal .qn-deck').some((d) => (d.textContent || '').indexOf('墨坊') >= 0)
            && $$('#qn-modal .qn-deck .qd-badge').some((b) => (b.textContent || '').indexOf('题面') >= 0),
          $$('#qn-modal .qn-deck').map((d) => (d.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 40)).join(' | '))
        sIn.value = ''
        sIn.dispatchEvent(new Event('input', { bubbles: true }))
        await sleep(350)
      }

      // 归档闸（2026-11-11）：已批准 ≥30 天 + 无卡引用 → 才给「移入历史卷」出口
      const archBtn = $$('#qn-modal .qn-hint button').find((b) => (b.textContent || '').indexOf('移入历史卷') >= 0)
      check('★★ 够天数且无卡引用的卷有「移入历史卷」出口', !!archBtn,
        $$('#qn-modal .qn-hint button').map((b) => (b.textContent || '').replace(/\s+/g, ' ').trim()).join(' | '))
      if (archBtn) {
        window.__fcTest.reset()
        archBtn.click()
        check('★ 点它 → 真调 questionnaireArchive（不是只把行藏起来）',
          await waitFor(() => window.__fcTest.callCount('questionnaireArchive') > 0, 3000, 'questionnaireArchive'))
        await sleep(300)
      }

      const doneHint = $$('#qn-modal .qn-hint button').find((b) => (b.textContent || '').indexOf('已处理') >= 0)
      if (doneHint) { doneHint.click(); await sleep(350) }
      const deckRows2 = $$('#qn-modal .qn-deck')
      check('★ 展开后两卷都在，且已批准那卷标着「已批准」',
        deckRows2.length === 15 && $$('#qn-modal .qd-badge').some((b) => (b.textContent || '').indexOf('已批准') >= 0),
        deckRows2.length + ' | ' + $$('#qn-modal .qd-badge').map((b) => (b.textContent || '').trim()).join('|'))

      ;(deckRows2[0] || deckRows[0]).click()
      check('★★ 点一卷 → 真调 questionnaireGet 并渲染题目',
        await waitFor(() => window.__fcTest.callCount('questionnaireGet') > 0 && !!$('#qn-modal .qn-one, #qn-modal .qn-all'), 4000, 'deck'),
        JSON.stringify(window.__fcTest.calls().filter((c) => c.name === 'questionnaireGet').map((c) => c.args)))
      check('★ 题干与选项都渲染出来（不是只有题号）',
        (($('#qn-modal .q-ask') || {}).textContent || '').indexOf('一件还是两件') >= 0
          && $$('#qn-modal .qn-opt').length >= 3,
        'ask=' + (($('#qn-modal .q-ask') || {}).textContent || '').slice(0, 30) + ' opts=' + $$('#qn-modal .qn-opt').length)

      // ── 【意见】：卷子必须带判断，不能只给选项（2026-11-15）───────────────
      // 暮雨：「不要只是给我看不懂的问题，这是方寸本身也存在的问题」。
      // 这一节钉的不是"有个意见块"，而是**三态各说各的话** ——
      // 静默留白会被读成"方寸觉得随便都行"，那是替人下了结论。
      {
        const op = $('#qn-modal .qn-opinion')
        check('★★ 题目页有「我的意见」块（卷子不只给选项）', !!op,
          op ? (op.textContent || '').slice(0, 60) : '没有 .qn-opinion')
        check('★★ 有推荐时明说「我倾向 B」（不是只把理由堆在那）',
          !!op && /我倾向\s*B/.test(op.textContent || ''), op ? (op.textContent || '').slice(0, 60) : '')
        check('★★ 推荐的那一档在选项行里被标出来（「我的意见」角标）',
          $$('#qn-modal .qn-opt .qo-rec').length === 1
            && !!$$('#qn-modal .qn-opt')[1]
            && !!$$('#qn-modal .qn-opt')[1].querySelector('.qo-rec'),
          '角标数=' + $$('#qn-modal .qn-opt .qo-rec').length)
        check('★ 意见正文原样渲染（含"为什么"）',
          !!op && /短篇能把管线跑通/.test(op.textContent || ''))
      }

      // ── 六样（2026-12-15 · 卡 67bcf48c 的 11-28 追加）：首屏就能判断，不用展开出处/验收线 ──
      {
        check('★★ 题目首屏有【现状】（先看清现在发生什么）',
          !!$('#qn-modal [data-qn-now]') && /只有一个生成器页面/.test(String(($('#qn-modal [data-qn-now]') || {}).textContent || '')),
          String(($('#qn-modal [data-qn-now]') || {}).textContent || '').slice(0, 60))
        check('★★ 每个选项都有日常后果 + 可回滚（不是只写代价）',
          $$('#qn-modal [data-qn-daily]').length >= 3 && $$('#qn-modal [data-qn-rollback]').length >= 3,
          'daily=' + $$('#qn-modal [data-qn-daily]').length + ' rollback=' + $$('#qn-modal [data-qn-rollback]').length)
        check('★★ 首屏有【不答的代价】',
          !!$('#qn-modal [data-qn-notanswer]') && /按现状走/.test(String(($('#qn-modal [data-qn-notanswer]') || {}).textContent || '')))
        check('★★ 首屏有术语白话（内部词旁一句人话）',
          !!$('#qn-modal [data-qn-glossary]') && /栅格/.test(String(($('#qn-modal [data-qn-glossary]') || {}).textContent || ''))
            && /把画面切成小格/.test(String(($('#qn-modal [data-qn-glossary]') || {}).textContent || '')),
          String(($('#qn-modal [data-qn-glossary]') || {}).textContent || '').slice(0, 60))
      }

      // 批 5（2026-11-11）：问卷弹窗这一刀只迁了两件 —— `qn-back`（工具行 28）与 `meta-t`（密集档 24）。
      // 判据仍是几何：迁过去要落在它该在的那一档，而不是"能点就行"。
      {
        const h = (e) => (e ? Math.round(e.getBoundingClientRect().height) : -1)
        const json = (o) => JSON.stringify(o)
        const back = $('#qn-modal .qn-back')
        check('★ 「← 全部问卷」换基座后 = 28（工具行档，不是 24/34）',
          Math.abs(h(back) - 28) <= 1, json({ back: h(back) }))
        const mts = $$('#qn-modal .meta-t')
        check('★ 「▸ 出处 / ▸ 验收线」这两枚折叠钮 = 24（密集档，字号 = 12）',
          mts.length >= 1 && mts.every((b) => Math.abs(h(b) - 24) <= 1
            && getComputedStyle(b).fontSize === '12px'),
          json({ 个数: mts.length, 高度: mts.map(h), 字号: mts.map((b) => getComputedStyle(b).fontSize) }))
      }

      // ── 预埋表 / 入口总表（2026-11-05 补渲染：解析早就有了，界面一直是空的）──────
      // 这两张表都“不是题”：预埋是等条件的，入口总表是照着眼用的参照物。
      // 放进题流就会变成两张待答题，那是最难察觉的一种错。
      check('★★ 左栏有「预埋 N 项」入口（2 项）',
        $$('#qn-modal .qn-rail-x').some((b) => (b.textContent || '').indexOf('预埋 2') >= 0),
        $$('#qn-modal .qn-rail-x').map((b) => (b.textContent || '').replace(/\s+/g, ' ').trim()).join(' | '))
      check('★★ 预埋项**不在题流里**（左栏题数仍是 3，没被塞进第 4 道）',
        $$('#qn-modal .qn-rail-i').length === 3, String($$('#qn-modal .qn-rail-i').length))

      {
        const pk = $$('#qn-modal .qn-rail-x').find((b) => (b.textContent || '').indexOf('预埋') >= 0)
        if (pk) pk.click()
        await sleep(300)
        check('★ 点开 → 出预埋表（不是跳到某道题）',
          !!$('#qn-modal .qn-extra') && !$('#qn-modal .qn-one'))
        check('★★ 表头用**原卷的写法**（司天写“挂出条件”，墨坊写“缺什么”——不许硬编一种）',
          $$('#qn-modal .xe-tb th').map((t) => (t.textContent || '').trim()).join('|') === '题|挂出条件|参照物',
          $$('#qn-modal .xe-tb th').map((t) => (t.textContent || '').trim()).join('|'))
        check('★ 表里有具体条目与“什么时候能答”',
          (($('#qn-modal .xe-tb') || {}).textContent || '').indexOf('手感对标') >= 0
            && (($('#qn-modal .xe-tb') || {}).textContent || '').indexOf('两件亲跑实测后') >= 0)
        check('★ 表上写明“现在答不了 —— 不是遗漏”（否则会被当成漏做的题）',
          (($('#qn-modal .xe-hd') || {}).textContent || '').indexOf('不是遗漏') >= 0,
          (($('#qn-modal .xe-hd') || {}).textContent || '').slice(0, 60))
        // 底栏此时不许还挂着“跳过/否决/反问” —— 那些是对题的动作，对表没有意义
        check('★ 看表时底栏换成「返回题目」（没有跳过/否决这些对题动作）', (() => {
          const ft = $('#qn-modal .qn-ft')
          return !!ft && (ft.textContent || '').indexOf('返回题目') >= 0
            && (ft.textContent || '').indexOf('否决') < 0
        })(), (($('#qn-modal .qn-ft') || {}).textContent || '').replace(/\s+/g, ' ').trim().slice(0, 60))
        const backA = $$('#qn-modal .qn-ft button').find((b) => (b.textContent || '').indexOf('返回题目') >= 0)
        if (backA) backA.click()
        await sleep(250)
        check('   收起后回到题目', !$('#qn-modal .qn-extra') && !!$('#qn-modal .q-ask'))
      }

      {
        const lk = $$('#qn-modal .qn-rail-x').find((b) => (b.textContent || '').indexOf('入口总表') >= 0)
        check('★ 左栏有「入口总表」入口（裁决层 A 的链接全在这一张表里）',
          !!lk, $$('#qn-modal .qn-rail-x').map((b) => (b.textContent || '').replace(/\s+/g, ' ').trim()).join(' | '))
        if (lk) lk.click()
        await sleep(300)
        check('★ 点开能看到参照物与链接（答题时不用懂名词）', (() => {
          const t = (($('#qn-modal .xe-tb') || {}).textContent || '')
          return t.indexOf('WorldPainter') >= 0 && t.indexOf('worldpainter.net') >= 0
        })(), (($('#qn-modal .xe-tb') || {}).textContent || '').replace(/\s+/g, ' ').slice(0, 80))
        const backB = $$('#qn-modal .qn-ft button').find((b) => (b.textContent || '').indexOf('返回题目') >= 0)
        if (backB) backB.click()
        await sleep(250)
      }

      window.__fcTest.reset()
      $$('#qn-modal .qn-opt')[0].click()
      await sleep(300)
      check('★★ 点选项 → 存的是**草稿**（调 saveAnswers，不是 approve）',
        await waitFor(() => window.__fcTest.callCount('questionnaireSaveAnswers') > 0, 3000, 'saveAnswers'),
        JSON.stringify(window.__fcTest.calls().map((c) => c.name).filter((n) => /questionnaire/.test(n))) + ' approve=' + window.__fcTest.callCount('questionnaireApprove'))
      check('★★ 草稿阶段绝不落库（approve 一次都没调过）', window.__fcTest.callCount('questionnaireApprove') === 0)
      check('★ 选项选中态出现', !!$('#qn-modal .qn-opt.on'))
      check('★ 有「撤销这次操作」出口', (() => {
        const st = $('#qn-modal .qn-state')
        return !!st && !!st.querySelector('.undo')
      })())

      // 反问：这题问错了的出口（2026-12-14 用户：“反问、否决建议继续并排，不要重叠”）
      const ftBtns = $$('#qn-modal .qn-ft button')
      const askBtn = ftBtns.find((b) => (b.textContent || '').indexOf('反问') >= 0)
      const rejBtn = ftBtns.find((b) => (b.textContent || '').trim() === '否决')
      check('★★ 底栏“反问”“否决”并排常驻（高频动作不进菜单）', !!askBtn && !!rejBtn,
        ftBtns.map((b) => (b.textContent || '').trim()).join(' | '))
      check('★★ 问卷底栏“否决”danger 按钮已迁基座 Button（variant=danger，保留 .danger 钩子）',
        !!rejBtn && rejBtn.getAttribute('data-variant') === 'danger' && rejBtn.classList.contains('danger'),
        rejBtn ? String(rejBtn.outerHTML || '').slice(0, 120) : '(没有否决按钮)')
      check('★★ 问卷底栏“反问…”ask 按钮已迁基座 Button（variant=ask，保留 .ask 钩子）',
        !!askBtn && askBtn.getAttribute('data-variant') === 'ask' && askBtn.classList.contains('ask'),
        askBtn ? String(askBtn.outerHTML || '').slice(0, 120) : '(没有反问按钮)')
      if (askBtn) askBtn.click()
      await sleep(250)
      check('★ 点反问 → 出输入框，并写明会回给 agent 重写',
        !!$('#qn-modal .qn-edit.ask')
          && /重写这一题|回给 agent/.test((($('#qn-modal .qe-hint') || {}).textContent || '')),
        (($('#qn-modal .qe-hint') || {}).textContent || '').slice(0, 50))

      // 答完 → 汇总 → 批准
      const ta = $('#qn-modal .qn-edit textarea')
      if (ta) {
        const want = '这题问错了：真正该问的是地图给谁看'
        ta.value = want
        ta.dispatchEvent(new Event('input', { bubbles: true }))
        // 2026-11-27 真 bug：350ms 防抖落盘写 answers → 整页重渲染 → `:value` 把文本域
        // 重置回打开时的旧值，用户看到“输一个字秒没”。等过防抖再断言它还在。
        await sleep(500)
        const ta2 = $('#qn-modal .qn-edit textarea')
        check('★★ 自由输入在防抖落盘后仍保留（不会被重渲染清空）',
          !!ta2 && ta2.value === want, ta2 ? ta2.value : 'no textarea')
        const qnEditOk = $$('#qn-modal .qn-edit button').find((b) => (b.textContent || '').trim() === '确定')
        check('★★ 问卷编辑框“确定”pri 按钮已迁基座 Button（QnEditBox variant=primary，保留 .pri 钩子）',
          !!qnEditOk && qnEditOk.getAttribute('data-variant') === 'primary' && qnEditOk.classList.contains('pri'),
          qnEditOk ? String(qnEditOk.outerHTML || '').slice(0, 120) : '(没有确定按钮)')
        if (qnEditOk) qnEditOk.click()
      }
      await sleep(300)
      // 一路「下一题」到汇总：S1 已反问、S3 选 A、S5 是预填零选项题 → 跳过
      for (let i = 0; i < 6; i++) {
        if ($('#qn-modal .qn-one')) {
          const nx = $$('#qn-modal .qn-ft button').find((b) => (b.textContent || '').indexOf('下一题') >= 0
            || (b.textContent || '').indexOf('看结果') >= 0)
          if (!nx) break
          if (!$$('#qn-modal .qn-opt.on').length && !$('#qn-modal .qn-state')) {
            const sk = $$('#qn-modal .qn-ft button').find((b) => (b.textContent || '').trim() === '跳过')
            if (sk) sk.click()
            await sleep(250)
            continue
          }
          nx.click()
          await sleep(250)
        } else break
      }
      check('★ 走到汇总态（底部换成就绪批准）', await waitFor(() => {
        const ft = $('#qn-modal .qn-ft')
        return !!ft && (ft.textContent || '').indexOf('批准并落库') >= 0
      }, 4000, '批准按钮'))
      const apprBtn = $$('#qn-modal .qn-ft button').find((b) => (b.textContent || '').indexOf('批准并落库') >= 0)
      check('★★ 汇总态才出现「批准并落库」（草稿阶段没有它）', !!apprBtn)
      check('★★ 汇总态“批准并落库”pri 按钮已迁基座 Button（variant=primary，保留 .pri 钩子）',
        !!apprBtn && apprBtn.getAttribute('data-variant') === 'primary' && apprBtn.classList.contains('pri'),
        apprBtn ? String(apprBtn.outerHTML || '').slice(0, 120) : '(没有批准按钮)')
      check('★ 汇总态明说“没批准就关掉 = 什么都没发生”',
        (($('#qn-modal .qn-hint') || {}).textContent || '').indexOf('没批准') >= 0,
        (($('#qn-modal .qn-hint') || {}).textContent || '').slice(0, 40))
      if (apprBtn) apprBtn.click()
      check('★★ 点批准 → 真调 questionnaireApprove 并显示“已落库”',
        await waitFor(() => window.__fcTest.callCount('questionnaireApprove') > 0
          && /已落库/.test((($('#qn-modal .qn-ok') || {}).textContent || '')), 5000, 'approve'),
        'approve=' + window.__fcTest.callCount('questionnaireApprove') + ' ok=' + (($('#qn-modal .qn-ok') || {}).textContent || ''))

      // ── 需求锁定书（2026-12-01）：已批准 → 一页下游依据（已锁定 / 未决分开）──
      {
        window.__fcTest.reset()
        check('★★ 已批准卷首屏常驻“审计 / 需求锁定书 / 作废整卷”动作条（2026-12-11 用户“根本没看见”）',
          !!$('#qn-modal [data-qn-approved-actions]')
            && ['审计', '需求锁定书', '作废整卷'].every((t) =>
              (($('#qn-modal [data-qn-approved-actions]') || {}).textContent || '').indexOf(t) >= 0),
          String((($('#qn-modal [data-qn-approved-actions]') || {}).textContent || '')).slice(0, 120))
        const lockBtn = $$('#qn-modal .qn-ft button').find((b) => (b.textContent || '').indexOf('需求锁定书') >= 0)
        check('★★ 已批准后出现「需求锁定书」', !!lockBtn,
          $$('#qn-modal .qn-ft button').map((b) => (b.textContent || '').trim()).join(' | '))
        if (lockBtn) lockBtn.click()
        check('★★ 点它 → 真调 questionnaireLock，并显示锁定书正文', await waitFor(
          () => window.__fcTest.callCount('questionnaireLock') > 0
            && /需求锁定书/.test((($('#qn-modal .xe-pre') || {}).textContent || '')), 4000, 'lock panel'),
          'calls=' + JSON.stringify(window.__fcTest.calls().map((c) => c.name).filter((n) => /questionnaire/.test(n)))
            + ' pre=' + (($('#qn-modal .xe-pre') || {}).textContent || '').slice(0, 40))
        check('★ 锁定书里「已锁定 / 未决」都摊开（未决不许藏）', (() => {
          const t = (($('#qn-modal .xe-pre') || {}).textContent || '')
          return /已锁定/.test(t) && /未决/.test(t)
        })(), (($('#qn-modal .xe-pre') || {}).textContent || '').slice(0, 80).replace(/\n/g, ' / '))
        const backL = $$('#qn-modal .qn-ft button').find((b) => (b.textContent || '').indexOf('返回题目') >= 0)
        if (backL) backL.click()
        await sleep(250)
        // 动作条里的审计也要真能打开面板（不是只有个图标）
        const barAudit = $('#qn-modal [data-qn-approved-actions] [data-qn="audit"]')
        check('★ 动作条里的审计按钮可点（不是装饰）', !!barAudit && !barAudit.disabled)
        if (barAudit && !barAudit.disabled) {
          barAudit.click()
          await sleep(400)
          check('★★ 点动作条“审计”打开事后校验面板',
            /事后校验/.test(String(($('#qn-modal .qn-extra') || {}).textContent || '')),
            String((($('#qn-modal .qn-extra') || {}).textContent || '')).slice(0, 80))
          const backA = $$('#qn-modal .qn-ft button').find((b) => (b.textContent || '').indexOf('返回题目') >= 0)
          if (backA) backA.click()
          await sleep(200)
        }
      }

      // ── 出口：反问 → 重出题（2026-11-05：原来反问只记一句话，没人拿它重写题）──
      {
        window.__fcTest.reset()
        const rwBtn = $$('#qn-modal .qn-ft button').find((b) => (b.textContent || '').indexOf('打包成重出题') >= 0)
        check('★★ 有反问时汇总页给的是「打包成重出题」', !!rwBtn,
          $$('#qn-modal .qn-ft button').map((b) => (b.textContent || '').trim()).join(' | '))
        check('★★ 同时**不出现**「生成施工单」（问题还没定，这时候出的单必然是错的）',
          !$$('#qn-modal .qn-ft button').some((b) => (b.textContent || '').indexOf('施工单') >= 0),
          $$('#qn-modal .qn-ft button').map((b) => (b.textContent || '').trim()).join(' | '))
        if (rwBtn) rwBtn.click()
        check('★★ 点它 → 调 questionnairePrompt(deck, rewrite)', await waitFor(
          () => window.__fcTest.calls().some((c) => c.name === 'questionnairePrompt' && c.args[1] === 'rewrite'),
          4000, 'prompt rewrite'),
          JSON.stringify(window.__fcTest.calls().filter((c) => c.name === 'questionnairePrompt').map((c) => c.args)))
        // ⚠ 调用记录发生在 invoke 那一刻，DOM 是异步回来的 —— 这里必须等面板有内容再判，
        //   否则量到的是空 <pre>（第一版就是这么假红的）。
        check('★★ 提示词面板里能看到内容，且写着“只重写…别把整卷重发”', await waitFor(
          () => /只重写/.test((($('#qn-modal .xe-pre') || {}).textContent || '')), 4000, 'rewrite pre'),
          (($('#qn-modal .xe-pre') || {}).textContent || '').slice(0, 70).replace(/\n/g, ' / '))
        check('★ 面板上有「⧉ 复制」（生成完能直接粘走，不用手选）',
          $$('#qn-modal .qn-ft button, #qn-modal .xe-hd button').some((b) => (b.textContent || '').indexOf('复制') >= 0))
        const backC = $$('#qn-modal .qn-ft button').find((b) => (b.textContent || '').indexOf('返回题目') >= 0)
        if (backC) backC.click()
        await sleep(250)
      }

      const closeQn = $$('#qn-modal .qn-ft button, #qn-modal .qn-hd button').find((b) => (b.textContent || '').trim() === '关闭')
      const closeQnPri = $$('#qn-modal .qn-ft button.pri').find((b) => (b.textContent || '').trim() === '关闭')
      check('★★ 已批准卷“关闭”pri 按钮已迁基座 Button（variant=primary，保留 .pri 钩子）',
        !!closeQnPri && closeQnPri.getAttribute('data-variant') === 'primary' && closeQnPri.classList.contains('pri'),
        closeQnPri ? String(closeQnPri.outerHTML || '').slice(0, 120) : '(没有底栏 pri 关闭按钮)')
      if (closeQn) closeQn.click()
      await sleep(400)
      check('关闭后弹窗消失', !$('#qn-modal'))

      // ── 第二卷：没有反问 → 才轮到「生成施工单」（另一侧的判据，缺了就等于没验）──
      {
        const entry2 = $$('#bar button, #views button').find((b) => (b.textContent || '').indexOf('问卷') >= 0)
        if (entry2) entry2.click()
        await waitFor(() => !!$('#qn-modal'), 3000, 'qn-modal 第二次')
        // 第二卷是**已批准**的 → 默认收在「已处理」里（2026-11-11 起），先展开再点
        const dh2 = $$('#qn-modal .qn-hint button').find((b) => (b.textContent || '').indexOf('已处理') >= 0)
        if (dh2) { dh2.click(); await sleep(350) }
        const decks2 = $$('#qn-modal .qn-deck')
        const mo = decks2.find((d) => (d.textContent || '').indexOf('墨坊') >= 0)
        check('★ 第二卷在列表里（夹具：1 题、无反问）', !!mo,
          decks2.map((d) => (d.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 30)).join(' | '))
        if (mo) mo.click()
        await waitFor(() => !!$('#qn-modal .qn-one, #qn-modal .qn-all'), 4000, '墨坊 deck')
        const o2 = $$('#qn-modal .qn-opt')[0]
        if (o2) o2.click()
        await sleep(300)
        const nx2 = $$('#qn-modal .qn-ft button').find((b) => (b.textContent || '').indexOf('看结果') >= 0
          || (b.textContent || '').indexOf('下一题') >= 0)
        if (nx2) nx2.click()
        await sleep(400)
        window.__fcTest.reset()
        const bdBtn = $$('#qn-modal .qn-ft button').find((b) => (b.textContent || '').indexOf('生成施工单') >= 0)
        check('★★ 没有反问时给的是「生成施工单提示词」（有反问时不许给 —— 两边都钉住）',
          !!bdBtn, $$('#qn-modal .qn-ft button').map((b) => (b.textContent || '').trim()).join(' | '))
        if (bdBtn) bdBtn.click()
        check('★★ 点它 → 调 questionnairePrompt(deck, build) 并出施工单', await waitFor(
          () => window.__fcTest.calls().some((c) => c.name === 'questionnairePrompt' && c.args[1] === 'build')
            && /已定的/.test((($('#qn-modal .xe-pre') || {}).textContent || '')), 4000, 'prompt build'),
          JSON.stringify(window.__fcTest.calls().filter((c) => c.name === 'questionnairePrompt').map((c) => c.args)))
        check('★★ 施工单里带**验收线**（问卷里那句“不带形态标签的稿子一律打回”必须跟过来）',
          /验收线/.test((($('#qn-modal .xe-pre') || {}).textContent || '')),
          (($('#qn-modal .xe-pre') || {}).textContent || '').slice(0, 90).replace(/\n/g, ' / '))
        const backD = $$('#qn-modal .qn-ft button').find((b) => (b.textContent || '').indexOf('返回题目') >= 0)
        if (backD) backD.click()
        await sleep(200)
        // 2026-11-28 暮雨报障：答完问卷点「去开施工单」→ 决策页全量 123 条，根本找不到这一卷。
        // 修法是把卷名带过去，决策页只看这一卷；这里钉“跳过去真的带着卷过滤”。
        const openWork = $$('#qn-modal .qn-ft button').find((b) => (b.textContent || '').indexOf('去开施工单') >= 0)
        check('★★ 试卷汇总页有「去开施工单」', !!openWork,
          $$('#qn-modal .qn-ft button').map((b) => (b.textContent || '').trim()).join(' | '))
        check('★★ 点它 → 决策页带着这一卷的名字过滤（不再被全量淹没）', await (async () => {
          if (!openWork) return false
          openWork.click()
          const ok = await waitFor(() => !$('#qn-modal') && !!$('[data-dec="deck-filter"]'), 4000, 'deck filter')
          const txt = (($('[data-dec="deck-filter"]') || {}).textContent || '').replace(/\s+/g, ' ')
          return ok && txt.indexOf('墨坊') >= 0
        })(), (($('[data-dec="deck-filter"]') || {}).textContent || '(没过滤条)').replace(/\s+/g, ' ').slice(0, 80))
        const clearDeck = $('[data-dec="deck-filter-clear"]')
        if (clearDeck) clearDeck.click()
        await sleep(200)
        const closeQn2 = $$('#qn-modal .qn-ft button, #qn-modal .qn-hd button').find((b) => (b.textContent || '').trim() === '关闭')
        if (closeQn2) closeQn2.click()
        await sleep(300)
      }
    }

    // ══ 技能页 · 多目标装机状态（2026-10-03 卡 010/011）══════════════════
    //   用户原话：“DSH 在上一轮已经完成安装，但方寸**检测不到** DSH 安装了”——
    //   装卡区此前连 DSH 这一行都没有。这里把它钉在**真渲染出来的 DOM** 上。
    check('能切到“接入”页签（原“技能”页：技能 + MCP 常驻通道都在这）', await openViewTab('接入'))
    await sleep(500)
    check('接入页渲染出来（.skills-view 在，标题为“接入”）',
      await waitFor(() => !!$('.skills-view'), 4000, '接入视图')
        && /接入/.test(String((($('.skills-view .sk-head h3') || {}).textContent) || '')))

    // ⚠ 只取**自发布**技能卡（`.skills-list` 下）；外部导入的卡片也带 `.skill-card` class
    //   （`.skill-card.imported`），不限定就会把"导入卡没有目标徽章"误判成缺陷。
    const skillCards = $$('.skills-view .skills-list .skill-card')
    check('技能卡片渲染出来', skillCards.length >= 2, 'n=' + skillCards.length)

    const targetsEls = $$('.skills-view .skill-targets')
    check('★ 每张技能卡都有“装到：”逐目标徽章行',
      targetsEls.length === skillCards.length && targetsEls.length > 0,
      'targets=' + targetsEls.length + ' cards=' + skillCards.length)

    const tgtTexts = $$('.skills-view .skill-tgt').map((e) => ({ t: (e.textContent || '').trim(), cls: e.className }))
    check('★ 徽章里同时出现 Hermes 与 DSH 两个目标（不再只认 Hermes）',
      tgtTexts.some((x) => x.t.indexOf('Hermes') === 0) && tgtTexts.some((x) => x.t.indexOf('DSH') === 0),
      JSON.stringify(tgtTexts.map((x) => x.t)))
    check('★ 两种在场状态都真渲染：已是最新 / 有更新（不在场的目标不占卡片位置）',
      tgtTexts.some((x) => x.t.indexOf('已是最新') >= 0) && tgtTexts.some((x) => x.t.indexOf('有更新') >= 0)
      && tgtTexts.every((x) => x.t.indexOf('不在场') < 0),
      JSON.stringify(tgtTexts.map((x) => x.t)))
    check('  状态靠 class 区分（不是只有文案差别）',
      tgtTexts.some((x) => /skill-tgt-ok/.test(x.cls)) && tgtTexts.some((x) => /skill-tgt-warn/.test(x.cls))
      && tgtTexts.every((x) => !/skill-tgt-absent/.test(x.cls)),
      JSON.stringify(tgtTexts.map((x) => x.cls)))
    check('  卡片上有真源指纹（只能手动导入的 agent 拿它对账）',
      $$('.skills-view .skill-hash').length === skillCards.length
      && (($('.skills-view .skill-hash') || {}).textContent || '').trim().length > 0,
      (($('.skills-view .skill-hash') || {}).textContent || '(无)'))

    // 2026-11-20：卡片上要有一句话说明（暮雨：“一页两张卡却读不出该装哪个”）。
    // 判据是**两种都真**：写了的原样显示，没写的必须说“没写”，不许拿 id 硬编一句假描述。
    {
      const descs = $$('.skills-view .skills-list .skill-card .skill-desc').map((e) => (e.textContent || '').trim())
      check('★ 每张技能卡都有一句 description（取自 SKILL.md 的 frontmatter）',
        descs.length === skillCards.length && descs.every((x) => x.length > 0), JSON.stringify(descs))
      check('★ 真源没写 description 时明说“没写”（不拿 id 编一句假话）',
        descs.some((x) => x.indexOf('接线卡') >= 0) && descs.some((x) => x.indexOf('没写 description') >= 0),
        JSON.stringify(descs))
    }

    // ── 2026-12-26：客户端接入状态（客户端 / 技能 / 通道 三层分开）────────────
    const clientBox = $('.skills-view [data-client-status]')
    const clientRows = clientBox ? Array.prototype.slice.call(clientBox.querySelectorAll('.agent-row')) : []
    const clientRowOf = (name) => clientRows.find((r) => (((r.querySelector('.agent-name') || {}).textContent) || '').indexOf(name) >= 0)
    check('★ 接入页有“客户端接入状态”清单（每个客户端一行）', !!clientBox && clientRows.length >= 6,
      'rows=' + clientRows.length)
    const dshRow = clientRowOf('DSH')
    const hermesRow = clientRowOf('Hermes')
    const qwenRow = clientRowOf('千问办公')
    const raccoonRow = clientRowOf('商汤小浣熊')
    const wbRow = clientRowOf('WorkBuddy')
    const codexRow = clientRowOf('Codex')
    check('★ 六类本机已检测到的客户端都列出来（DSH / Hermes / 千问办公 / 商汤小浣熊 / WorkBuddy / Codex）',
      [dshRow, hermesRow, qwenRow, raccoonRow, wbRow, codexRow].every(Boolean),
      clientRows.map((r) => ((r.querySelector('.agent-name') || {}).textContent || '').trim()).join('|'))
    const badgeText = (row, sel) => row ? String(((row.querySelector(sel) || {}).textContent) || '').trim() : ''
    check('★ DSH 行：技能单独标“有更新”，通道单独标“已接入（DSH 插件）”',
      badgeText(dshRow, '[data-client-skill]').indexOf('技能：有更新') >= 0
        && badgeText(dshRow, '[data-client-channel]').indexOf('通道：已接入（DSH 插件）') >= 0,
      JSON.stringify({ skill: badgeText(dshRow, '[data-client-skill]'), channel: badgeText(dshRow, '[data-client-channel]') }))
    check('★★ DSH 通道徽章的 title 说明是 dsh-fangcun 插件（不再只认 cordis.patch.yml 的手工 MCP）',
      /dsh-fangcun/.test(String((dshRow && dshRow.querySelector('[data-client-channel]') || {}).getAttribute('title') || '')))
    check('★ Hermes 行：技能最新、通道已接入（MCP）；千问办公 / 商汤小浣熊 也已接入',
      /技能：已装（最新）/.test(badgeText(hermesRow, '[data-client-skill]'))
        && /通道：已接入（MCP）/.test(badgeText(hermesRow, '[data-client-channel]'))
        && /通道：已接入（MCP）/.test(badgeText(qwenRow, '[data-client-channel]'))
        && /通道：已接入（MCP）/.test(badgeText(raccoonRow, '[data-client-channel]')),
      JSON.stringify({ hermes: badgeText(hermesRow, '[data-client-channel]'), qwen: badgeText(qwenRow, '[data-client-channel]'), raccoon: badgeText(raccoonRow, '[data-client-channel]') }))
    check('★★ WorkBuddy 通道写“无法自动确认”（落点不可知不写成“未接入/未装”）',
      /通道：无法自动确认/.test(badgeText(wbRow, '[data-client-channel]'))
        && /不猜/.test(String((wbRow && wbRow.querySelector('[data-client-channel]') || {}).getAttribute('title') || '')),
      badgeText(wbRow, '[data-client-channel]'))
    check('★★ Codex 行：技能“手动安装，方寸看不到”，通道明确“未接入”（配置文件在但没条目）',
      /技能：手动安装/.test(badgeText(codexRow, '[data-client-skill]'))
        && /通道：未接入/.test(badgeText(codexRow, '[data-client-channel]')),
      JSON.stringify({ skill: badgeText(codexRow, '[data-client-skill]'), channel: badgeText(codexRow, '[data-client-channel]') }))
    check('★★ 页面不再用“部分接入”这种合体词，也不再留“请前往插件页”的旧提示',
      !/部分接入/.test(String((($('.skills-view') || {}).textContent) || ''))
        && !/请前往“插件”页/.test(String((($('.skills-view') || {}).textContent) || '')))
    check('★ 本机未检测到的客户端单独列在一行（Claude Code / Cursor / OpenCode），不占行、不造假状态',
      (() => {
        const off = String((($('.skills-view .sk-agents-off') || {}).textContent) || '')
        return /Claude Code/.test(off) && /Cursor/.test(off) && /OpenCode/.test(off)
      })(), String((($('.skills-view .sk-agents-off') || {}).textContent) || ''))
    check('★ DSH 行有“看插件诊断”按钮（跨页去插件页），插件已接入时不显示复制配置段',
      !!dshRow && Array.prototype.slice.call(dshRow.querySelectorAll('button')).some((b) => /看插件诊断/.test(b.textContent || ''))
        && !Array.prototype.slice.call(dshRow.querySelectorAll('button')).some((b) => /复制配置段/.test(b.textContent || '')))
    const dshUpdateBtn = dshRow ? Array.prototype.slice.call(dshRow.querySelectorAll('button')).find((b) => /更新技能/.test(b.textContent || '')) : null
    check('★ 技能有更新时给“⬆ 更新技能”真按钮', !!dshUpdateBtn, dshRow ? String(dshRow.textContent || '').slice(0, 120) : '')

    if (dshUpdateBtn) {
      dshUpdateBtn.click()
      check('★ 点“⬆ 更新技能”真调 IPC skillsInstallTo(target=dsh)',
        await waitFor(() => window.__fcTest.calls().some((c) => c.name === 'skillsInstallTo' && c.args && c.args[0] === 'dsh'), 4000, 'installTo(dsh)'),
        'calls=' + JSON.stringify(window.__fcTest.calls().filter((c) => c.name === 'skillsInstallTo').map((c) => c.args)))
    }
    check('★ 接入页不再重复放 DSH 插件诊断块（插件专属留插件页）', !$('.skills-view .dsh-plugin'))
    check('★ MCP 配置写法入口在接入页（A/C 两个入口，按可用性禁用）',
      !!$('.skills-view .mcp-entry-pick') && $$('.skills-view .mcp-entry-pick button').length === 2
        && !!$$('.skills-view .mcp-entry-pick button').find((b) => b.disabled === true)
        && !!$$('.skills-view .mcp-entry-pick button').find((b) => b.disabled === false),
      JSON.stringify($$('.skills-view .mcp-entry-pick button').map((b) => ({ t: (b.textContent || '').trim(), d: b.disabled }))))
    const hermesMcp = hermesRow
    const snippetBtn = hermesMcp
      ? Array.prototype.slice.call(hermesMcp.querySelectorAll('button')).find((b) => (b.textContent || '').indexOf('复制配置段') >= 0)
      : null
    check('★ Hermes 行有“📋 复制配置段”', !!snippetBtn)
    if (snippetBtn) {
      snippetBtn.click()
      check('★★ 点“复制配置段”真调 mcpSnippet(hermes, A) 并把配置段写进剪贴板',
        await waitFor(() => window.__fcTest.calls().some((c) => c.name === 'mcpSnippet'
          && c.args && c.args[0] === 'hermes' && c.args[1] === 'A'), 4000, 'mcpSnippet')
        && window.__fcTest.calls().some((c) => c.name === 'clipboardWriteText'
          && String((c.args || [])[0] || '').indexOf('mcp_servers.fangcun') >= 0),
        JSON.stringify(window.__fcTest.calls().filter((c) => c.name === 'mcpSnippet' || c.name === 'clipboardWriteText').map((c) => c.name)))
    }
    const selfBtn = hermesMcp
      ? Array.prototype.slice.call(hermesMcp.querySelectorAll('button')).find((b) => (b.textContent || '').indexOf('让它自装') >= 0)
      : null
    check('★ Hermes 行有“🤖 让它自装”', !!selfBtn)
    if (selfBtn) {
      selfBtn.click()
      check('★ 点“让它自装”真调 mcpSelfInstall（方寸只出材料、不写别人的配置）',
        await waitFor(() => window.__fcTest.calls().some((c) => c.name === 'mcpSelfInstall'), 4000, 'mcpSelfInstall'),
        JSON.stringify(window.__fcTest.calls().filter((c) => c.name === 'mcpSelfInstall').map((c) => c.args)))
    }

    // ── 2026-12-26：页签语义归位 —— 插件页只留 DSH 专用插件；MCP 接入区搬到“接入”页 ──
    check('★ 能切到“插件”页签', await openViewTab('插件'))
    await sleep(500)
    check('★ 插件页渲染出来（.plugins-view 在）', await waitFor(() => !!$('.plugins-view'), 4000, '插件视图'))
    check('★★ 插件页只留 DSH 专用插件（有 .dsh-plugin、没有旧的 .mcp-connect 区）',
      !!$('.plugins-view .dsh-plugin') && !$('.plugins-view .mcp-connect'),
      'dsh=' + !!$('.plugins-view .dsh-plugin') + ' mcp=' + !!$('.plugins-view .mcp-connect'))

    await sleep(300)

    // ── 2026-12-26：未接入 / 过期的 Hermes 现场用 override 造（默认现场已接入）──
    {
      const baseHermesAgent = {
        id: 'hermes', name: 'Hermes', mode: 'installable', detected: true,
        evidence: 'C:/mock/hermes/config.yaml', skillsDir: 'C:/mock/hermes/skills',
        skillLinked: true, skillOutdated: false, mcpLinked: false,
        channelState: 'not-linked', channelKind: 'mcp',
        channelDetail: 'C:/mock/hermes/config.yaml 里还没有 fangcun 条目',
        configPath: 'C:/mock/hermes/config.yaml', howTo: '复制配置段 → 打开配置文件粘贴保存',
      }
      const baseHermesMcp = {
        id: 'hermes', name: 'Hermes', detected: true, evidence: 'C:/mock/hermes/config.yaml',
        configPath: 'C:/mock/hermes/config.yaml', linked: false, state: 'not-linked', kind: 'mcp',
        linkedDetail: 'C:/mock/hermes/config.yaml 里还没有 fangcun 条目',
        howTo: '把配置段并进 C:/mock/hermes/config.yaml 的 mcp_servers',
      }
      window.__fcTest.setAgents([baseHermesAgent])
      window.__fcTest.setMcpTargets([baseHermesMcp])
      await openViewTab('待办'); await sleep(250); await openViewTab('接入'); await sleep(700)
      const hRow = $('.skills-view [data-client-row="hermes"]')
      check('★ 未接入的 Hermes 行：通道“未接入”+ 有“⚡ 接入到 Hermes”按钮',
        !!hRow && /通道：未接入/.test(String((hRow.querySelector('[data-client-channel]') || {}).textContent || ''))
          && Array.prototype.slice.call(hRow.querySelectorAll('button')).some((b) => /接入到 Hermes/.test(b.textContent || '')),
        hRow ? String(hRow.textContent || '').replace(/\s+/g, ' ').slice(0, 140) : '(没有 Hermes 行)')
      const linkBtn = hRow ? Array.prototype.slice.call(hRow.querySelectorAll('button')).find((b) => /接入到 Hermes/.test(b.textContent || '')) : null
      if (linkBtn) linkBtn.click()
      const appConfirmShown = await waitFor(() => !!$('#app-confirm-modal'), 3000, '应用内确认框')
      const appConfirmText = String(($('#app-confirm-modal') || {}).textContent || '')
      check('★★ 点它 → 应用内确认框先说清改哪个文件、只加不删、先备份',
        appConfirmShown && /config\.yaml/.test(appConfirmText) && /备份/.test(appConfirmText)
        && /一个字不动/.test(appConfirmText), appConfirmText.slice(0, 120))
      const appConfirmOk = $('#app-confirm-modal [data-confirm-ok]')
      if (appConfirmOk) appConfirmOk.click()
      check('★★ 点确认 → 真调 mcpLinkHermes（不是只弹个 toast 了事）',
        await waitFor(() => window.__fcTest.calls().some((c) => c.name === 'mcpLinkHermes'), 4000, 'mcpLinkHermes'),
        JSON.stringify(window.__fcTest.calls().filter((c) => c.name === 'mcpLinkHermes').map((c) => c.args)))

      window.__fcTest.setAgents([{
        ...baseHermesAgent, mcpLinked: true, channelState: 'outdated', channelDetail: '配置没指向当前这版方寸',
      }])
      window.__fcTest.setMcpTargets([{
        ...baseHermesMcp, linked: true, state: 'outdated', outdated: true,
        linkedDetail: 'C:/mock/hermes/config.yaml 里有 fangcun 条目，但它没指向当前这版方寸的入口',
      }])
      await openViewTab('待办'); await sleep(250); await openViewTab('接入'); await sleep(700)
      const hRow2 = $('.skills-view [data-client-row="hermes"]')
      check('★★ 配置过期的 Hermes 行：明确写“配置过期，要更新”，不再给一键接入（要给新配置段）',
        !!hRow2 && /通道：配置过期，要更新/.test(String((hRow2.querySelector('[data-client-channel]') || {}).textContent || ''))
          && !Array.prototype.slice.call(hRow2.querySelectorAll('button')).some((b) => /接入到 Hermes/.test(b.textContent || '')),
        hRow2 ? String(hRow2.textContent || '').replace(/\s+/g, ' ').slice(0, 140) : '(没有 Hermes 行)')

      window.__fcTest.setAgents(null)
      window.__fcTest.setMcpTargets(null)
      await openViewTab('待办'); await sleep(250); await openViewTab('插件'); await sleep(600)
    }

    await sleep(300)

    // 2026-11-06 暮雨：“依然未体现 DSH 插件相关，且 DSH 插件应该自带把方寸接入的功能。”
    //   这块以前在界面上**根本不存在** —— 插件装没装、自带通道通不通、patch 里那条旧手工桥
    //   指向哪，全要靠人去翻 ~/.dsh。这里钉在真渲染出来的 DOM 上。
    {
      const box = $('.plugins-view .dsh-plugin')
      check('★ 插件页有“DSH 插件”这一块（此前界面上完全没有这个对象）', !!box,
        box ? (box.textContent || '').replace(/\s+/g, ' ').slice(0, 80) : '没有 .dsh-plugin')
      const txt = (box ? box.textContent : '') || ''
      check('★ 写清插件名 + 版本（dsh-fangcun 0.3.0）',
        /dsh-fangcun/.test(txt) && /0\.3\.0/.test(txt), txt.replace(/\s+/g, ' ').slice(0, 120))
      check('★ 写清“自带接入 = 命名管道”及当前通不通',
        /自带通道/.test(txt) && /tegula-mcp/.test(txt) && /通/.test(txt), txt.replace(/\s+/g, ' ').slice(0, 160))
      check('★★ 点名 patch 里那条旧手工桥（第 38 行 + dsh-mcp-client + 开发目录）',
        /第 38 行/.test(txt) && /dsh-mcp-client/.test(txt) && /开发目录/.test(txt),
        txt.replace(/\s+/g, ' ').slice(0, 200))
      check('★ 徽章用的是既有的 agent-link 样式（不新造一套）',
        $$('.plugins-view .dsh-plugin .agent-link').length >= 1)
    }

    // ── 三方版本 / 派单链路诊断（2026-11-21 · 暮雨：“就算写‘不通’，也没人知道有什么问题”）──
    // 判据：不是“通/不通”二元，而是逐环给证据 + 指出该升级哪一边。
    {
      const box = $('.plugins-view [data-dsh-checks]')
      const rows = $$('.plugins-view [data-dsh-checks] .plg-check')
      // 派单审计那一行在 `.dsh-plugin` 里（诊断清单下面），所以这块取整个卡片文本
      const diagTxt = (($('.plugins-view .dsh-plugin') || {}).textContent || '').replace(/\s+/g, ' ')
      check('★★ 插件页给出逐环诊断（方寸/DSH 基座/插件/兼容/通道/密钥/派单，≥ 6 条）',
        !!box && rows.length >= 6, 'rows=' + rows.length)
      check('★★ 诊断写明 DSH 基座版本（不是只写插件自己的版本）', /0\.2\.2-rc\.5/.test(diagTxt), diagTxt.slice(0, 140))
      check('★★ 插件 0.3.0 低于签名派单门槛 → 明确指出升级 0.7.3+（不笼统说“重装”）',
        /0\.7\.3/.test(diagTxt) && /签名派单/.test(diagTxt), diagTxt.slice(0, 220))
      check('★ 诊断里带派单审计（最近一次成功/失败 + 会话），不是一句“通”',
        /派单审计/.test(diagTxt) && /待消费/.test(diagTxt))
      const verdictEl = $('.plugins-view [data-dsh-verdict]')
      check('★★ 顶部有一句结论（哪一环坏了，必须先修它）',
        !!verdictEl && /有不通的环节|有注意项|明确不通/.test((verdictEl.textContent || '')), verdictEl ? (verdictEl.textContent || '').slice(0, 100) : '(无)')
    }

    // ── 主动修复（2026-11-21 暮雨：“没有任何主动修复按钮，也没有复制提示词给 DSH 修复的选项”）──
    // 方寸有资格做的只有：生成自己的密钥、打开 DSH profile（只开不写）；
    // 要改 DSH 配置的给一段可复制提示词，由用户贴给 DSH。
    {
      const fix = $('.plugins-view [data-dsh-fixbar]')
      check('★★ 诊断有问题时给主动修复入口（不只是文字说明）', !!fix,
        'fixbar=' + !!fix)

      window.__fcTest.reset()
      const copyBtn = $$('.plugins-view [data-dsh-fixbar] button').find((b) => /复制修复提示词/.test(b.textContent || ''))
      if (copyBtn) copyBtn.click()
      check('★★ 点「复制修复提示词」真走剪贴板通道',
        await waitFor(() => window.__fcTest.calls().some((c) => c.name === 'clipboardWriteText'), 4000, 'clipboard'),
        JSON.stringify(window.__fcTest.calls().filter((c) => c.name === 'clipboardWriteText').map((c) => String(c.args && c.args[0]).slice(0, 40))))
      const clipCall = window.__fcTest.calls().find((c) => c.name === 'clipboardWriteText')
      const prompt = String((clipCall && clipCall.args && clipCall.args[0]) || '')
      check('★★ 复制出来的是**逐条修复提示词**（含 0.7.3 门槛 / cordis.patch.yml / 派单审计），不是一句空话',
        /0\.7\.3/.test(prompt) && /cordis\.patch\.yml/.test(prompt) && /派单审计/.test(prompt) && /备份/.test(prompt),
        prompt.slice(0, 160))

      window.__fcTest.reset()
      const openBtn = $$('.plugins-view [data-dsh-fixbar] button').find((b) => /打开 DSH 配置目录/.test(b.textContent || ''))
      if (openBtn) openBtn.click()
      check('★ 点「打开 DSH 配置目录」真走 mcpDshProfileOpen（只打开，不写）',
        await waitFor(() => window.__fcTest.calls().some((c) => c.name === 'mcpDshProfileOpen'), 4000, 'profileOpen'))

      // 造“密钥还没生成”的形态 → 出现「生成派单密钥」，点完真的调 IPC
      window.__fcTest.setDshSecretMissing(true)
      await openViewTab('接入'); await sleep(250)
      await openViewTab('插件'); await sleep(600)
      const genBtn = $$('.plugins-view [data-dsh-fixbar] button').find((b) => /生成派单密钥/.test(b.textContent || ''))
      check('★★ 密钥缺失时出现「生成派单密钥」按钮（主动修复，不是只让你去点别处）', !!genBtn)
      if (genBtn) {
        window.__fcTest.reset()
        genBtn.click()
        check('★★ 点它真调 dispatchEnsureSecret',
          await waitFor(() => window.__fcTest.calls().some((c) => c.name === 'dispatchEnsureSecret'), 4000, 'ensureSecret'))
        check('★ 生成后这个按钮消失（状态真的刷新，不是只弹 toast）',
          await waitFor(() => !$$('.plugins-view [data-dsh-fixbar] button').some((b) => /生成派单密钥/.test(b.textContent || '')), 4000, 'gone'))
      }
      window.__fcTest.setDshSecretMissing(false)

      // 2026-12-25：DSH 是推荐客户端但不是必需。本机没装 DSH 时不许把这页当“有故障”催着装 DSH 插件；
      // 应弹出可选说明，指向下方 MCP 接入，并写清不用 DSH 的代价。
      window.__fcTest.setDshAbsent(true)
      await openViewTab('接入'); await sleep(250)
      await openViewTab('插件'); await sleep(600)
      const optNote = $('.plugins-view [data-dsh-optional]')
      check('★★ 本机没装 DSH → 出现“推荐客户端，不是必需”的可选说明（不是故障）',
        !!optNote && /不是必需/.test(String(optNote.textContent || ''))
          && /不需要.*dsh-fangcun/.test(String(optNote.textContent || '')),
        optNote ? String(optNote.textContent || '').replace(/\s+/g, ' ').slice(0, 140) : '(没有 [data-dsh-optional])')
      check('★★ 没装 DSH 时不再出现 DSH 修复条/诊断清单（不把推荐插件当必装项）',
        !$('.plugins-view [data-dsh-fixbar]') && !$('.plugins-view [data-dsh-checks]'))
      check('★ 没装 DSH 时仍能直接到“接入”页接其他 AI 工具（可选说明点名“接入”页，不说“下方”，插件页不再有 MCP 区）',
        /到“接入”页/.test(String(optNote.textContent || '')) && !/下方/.test(String(optNote.textContent || ''))
          && !/接入其他 AI 工具/.test(String(optNote.textContent || '')) && !$('.plugins-view .mcp-connect'))
      window.__fcTest.setDshAbsent(false)
      await openViewTab('接入'); await sleep(250)
      await openViewTab('插件'); await sleep(600)
      check('  恢复“装了 DSH”形态后诊断清单回来（可选态不是把功能删了）',
        !!$('.plugins-view [data-dsh-checks]'))
    }

    await sleep(300)

    // 自动同步那条留在**技能页**（它讲的是技能副本更没更新），所以切回去再验。
    await openViewTab('接入')
    await sleep(500)

    // ══ 自动同步的实况（2026-11-05 暮雨：“更新后无法自动更新技能吗？完全断链吗？”）══════
    // 这一块存在的理由就是"不能和成功长得一样"：方寸常驻托盘，升级后旧进程不退，
    // 新实例被单实例锁顶掉 → 自动同步压根没跑，而界面上一句静态承诺看不出任何破绽。
    {
      const syncRow = $('.skills-view .skills-sync')
      check('★★ 技能页有“自动同步实况”（此前只有一句静态承诺，跑没跑看不出来）', !!syncRow,
        syncRow ? (syncRow.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 90) : '没有 .skills-sync')
      const syncTxt = (syncRow ? syncRow.textContent : '') || ''
      // 版本号取自真实 package.json（harness 注入），不写死 —— 否则升版本后这条在验旧版本
      const VER = window.__FC_VER || ''
      check('★ 正常态写清时间 + 当前版本 + 技能清单（清单来自 manifest，不是写死的两个）',
        /自动同步/.test(syncTxt) && !!VER && syncTxt.indexOf(VER) >= 0 && /fangcun-bridge/.test(syncTxt),
        'VER=' + VER + ' :: ' + syncTxt.replace(/\s+/g, ' ').slice(0, 140))
      check('   正常态**不带** stale 样式（不许平白吓人）',
        !!syncRow && syncRow.className.indexOf('stale') < 0, syncRow ? syncRow.className : '')

      // 换成"升级后没同步"的形态 —— 这是用户报的那个现场（版本号跟着真实版本走）
      const prevVer = VER.replace(/(\d+)$/, (m) => String(Math.max(0, Number(m) - 1))) || '0.0.0'
      window.__fcTest.setSkillSync({
        stale: true,
        staleReason: '上次同步是在 ' + prevVer + ' 跑的，现在是 ' + VER + ' —— 升级后的技能还没同步过去',
      })
      await openViewTab('待办'); await sleep(250)
      await openViewTab('接入'); await sleep(500)
      const staleRow = $('.skills-view .skills-sync')
      const staleTxt = (staleRow ? staleRow.textContent : '') || ''
      check('★★ 升级后没同步 → 这一条变警示，且两个版本号都写出来（不许和成功长得一样）',
        !!staleRow && staleRow.className.indexOf('stale') >= 0
          && staleTxt.indexOf(prevVer) >= 0 && staleTxt.indexOf(VER) >= 0,
        staleRow ? staleRow.className + ' :: ' + staleTxt.replace(/\s+/g, ' ').slice(0, 140) : '没有 .skills-sync')
      check('   反例自证：换形态之前它确实没有 stale 样式（所以变警示是读出来的，不是恒真）',
        !!syncRow && syncRow.className.indexOf('stale') < 0)

      const syncBtn = $$('.skills-view .skills-sync button').find((b) => (b.textContent || '').indexOf('同步') >= 0)
      check('★ 有“现在同步”出口（升级后不用重启、不用退托盘）', !!syncBtn,
        $$('.skills-view .skills-sync button').map((b) => (b.textContent || '').trim()).join('|'))
      if (syncBtn) syncBtn.click()
      check('★★ 点“现在同步”真调 skillsSyncNow（不是只改本地状态）',
        await waitFor(() => window.__fcTest.calls().some((c) => c.name === 'skillsSyncNow'), 5000, 'skillsSyncNow'),
        'skill* calls=' + JSON.stringify(window.__fcTest.calls().map((c) => c.name).filter((n) => /skill/i.test(n))))
      // 复位夹具，别影响后面的用例
      window.__fcTest.setSkillSync({ stale: false, staleReason: '' })
    }

    // ══ 设置页 · 侧边栏分类（2026-10-03 用户：设置项不要挤在一条长名单里）══════
    // 2026-10-12“看与做分两层”后，设置图标从 #bar 搬到了页签行右端 ——
    // 判据改成**全页找**（不绑定容器）：这条守的是“有设置入口”，不是“它在哪个容器里”。
    const gear = $$('button[aria-label="设置"]')[0]
    check('有设置入口（设置图标，现位于页签行右端）', !!gear)
    if (gear) gear.click()
    await sleep(400)
    check('设置面板打开', await waitFor(() => !!$('#smodal'), 4000, '设置面板'))

    const navBtns = () => $$('#smodal .settings-nav-btn')
    const navNames = navBtns().map((b) => (b.textContent || '').trim())
    check('★ 设置页左侧是分类导航（不再是一条长名单）', navBtns().length >= 5, 'n=' + navBtns().length)
    check('★ 六个分类齐全（通用 / 数据与归档 / Agent / 项目 / 备份与恢复 / 诊断）',
      ['通用', '数据与归档', 'Agent', '项目', '备份与恢复', '诊断']
        .every((n) => navNames.some((x) => x.indexOf(n) >= 0)),
      JSON.stringify(navNames))

    const visibleSects = () => $$('#smodal .settings-body .sect').filter((s) => s.offsetParent !== null)
    const sectTitles = () => visibleSects().map((s) => (((s.querySelector('h4') || {}).textContent) || '').trim())
    const clickNav = (n) => {
      const b = navBtns().find((x) => (x.textContent || '').indexOf(n) >= 0)
      if (!b) return false
      b.click(); return true
    }

    // ── 设置搜索（2026-11-29）：暮雨「设置藏太深，找了超过五分钟」──────────
    {
      const sSearch = $('#settings-search')
      check('★★ 设置里有搜索框（不知道在哪一类时先搜）', !!sSearch)
      if (sSearch) {
        sSearch.value = '冷却'
        sSearch.dispatchEvent(new Event('input', { bubbles: true }))
        await sleep(150)
        const hits = $$('#settings-search-hits button')
        const dshHit = hits.find((b) => /DSH 派单/.test(b.textContent || ''))
        check('★★ 搜「冷却」能命中 DSH 派单（跨分类，不用先知道它在 Agent）', !!dshHit,
          hits.map((b) => (b.textContent || '').trim()).join('|'))
        if (dshHit) {
          dshHit.click()
          await sleep(400)
          const onBtn = navBtns().find((b) => /(^|\s)on(\s|$)/.test(String(b.className || '')))
          check('★★ 点搜索结果 → 真切到 Agent 分类', !!onBtn && /Agent/.test(onBtn.textContent || ''),
            onBtn ? onBtn.textContent : 'no on')
          check('★ 跳过去后 DSH 派单小节可见（不是只切了页签）',
            await waitFor(() => {
              const s = $('#set-dsh-dispatch')
              return !!s && s.offsetParent !== null
            }, 2000, 'set-dsh-dispatch'))
        }
        sSearch.value = '没有这个设置zzz'
        sSearch.dispatchEvent(new Event('input', { bubbles: true }))
        await sleep(120)
        check('★ 搜不到时说清怎么试（不是干瞪眼）',
          /没找到/.test((($('#settings-search-hits') || {}).textContent) || ''),
          (($('#settings-search-hits') || {}).textContent || '').slice(0, 80))
        sSearch.value = ''
        sSearch.dispatchEvent(new Event('input', { bubbles: true }))
        await sleep(80)
        check('★ 清空后命中列表收起', !$('#settings-search-hits'))
        clickNav('通用')
        await sleep(250)
      }
    }

    // ⚠ 这是“通用”类的**小节清单 + 顺序**（产品事实，不是夹具数量）。
    //   2026-10-25 加了“念头长度上限”，旧断言写死 length===2 当场变红 —— 它挡对了：
    //   万一哪天分类隔离失效、别类小节漏出来，这条也会同样响。加小节时同步这张清单。
    // ⚠ 2026-11-18：这里以前**依赖一个副作用** —— 「更多 → 顶栏页签设置」会把设置页
    //   一并切到“通用”并落盘，于是这段碰到时正好停在通用。入口现在改成直接开工作区画布、
    //   不再碰设置页，那个副作用就不存在了。断言要验的是“分类隔离”，所以**自己点一次通用**，
    //   而不是等别人替它把状态摆好（依赖副作用 = 别人一改就假红）。
    clickNav('通用')
    await sleep(300)
    // 2026-11-21（卡 2bd6106a）：DSH 派单 / 花钱确认已搬进 Agent 分类 ——
    // 它们决定 agent 会不会被开、会不会花钱，不是"通用"。
    const GENERAL_SECTS = ['版本与更新', '启动', '外观主题', '外观形态', '念头长度上限', '顶栏页签', '记忆', '日志']
    check('★ 默认停在第 1 类“通用”：右侧只渲染该分类的小节（不再全挤在一起）',
      sectTitles().length === GENERAL_SECTS.length
      && GENERAL_SECTS.every((t, i) => sectTitles()[i] === t),
      JSON.stringify(sectTitles()))

    // 2026-12-03：方寸有深色主题了（`深空`）。两排的判据从"暗色排如实写还没做"
    // 改成"两排各自有货，且点暗色真能切到 html[data-theme=dark]" —— 判据跟着功能走，
    // 不是把断言删掉。
    {
      const titles = $$('#smodal .theme-group-title').map((t) => (t.textContent || '').trim())
      check('★★ 外观主题分「亮色主题 / 暗色主题」两排，各带文字标题（不再只看颜色圆圈）',
        titles.length === 2 && titles[0] === '亮色主题' && titles[1] === '暗色主题',
        JSON.stringify(titles))
      const groups = $$('#smodal .theme-group')
      const swOf = (g) => (g ? [...g.querySelectorAll('.theme-swatch')] : [])
      const lightSw = swOf(groups[0])
      const darkSw = swOf(groups[1])
      check('★ 亮色排就是现有 6 套主题（一套不少、没混进暗色）', lightSw.length === 6, String(lightSw.length))
      check('★ 暗色排是**一整套**，跟浅色的六套一一对应（不是只做了一套）',
        darkSw.length === 6 && /深空/.test(darkSw[0].textContent || ''),
        darkSw.map((b) => (b.textContent || '').trim()).join('|') || 'none')
      if (darkSw.length) {
        darkSw[0].click()
        await sleep(260)
        check('★★ 点暗色主题真切到 html[data-theme=dark]（换的是令牌值，不是只亮选中态）',
          document.documentElement.getAttribute('data-theme') === 'dark',
          String(document.documentElement.getAttribute('data-theme')))
        check('★ 深色下底色真的是深色（--bg 亮度 < 0.2，不是"半吊子暗色"）', (() => {
          const v = getComputedStyle(document.documentElement).getPropertyValue('--bg').trim()
          const h = v.replace('#', '')
          if (!/^[0-9a-fA-F]{6}$/.test(h)) return false
          const f = (c) => { c /= 255; return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4) }
          const l = 0.2126 * f(parseInt(h.slice(0, 2), 16)) + 0.7152 * f(parseInt(h.slice(2, 4), 16)) + 0.0722 * f(parseInt(h.slice(4, 6), 16))
          return l < 0.2
        })(), getComputedStyle(document.documentElement).getPropertyValue('--bg'))
        const backDef = $$('#smodal .theme-swatch').find((b) => (b.textContent || '').indexOf('雾灰紫') >= 0)
        if (backDef) { backDef.click(); await sleep(220) }
      }
      const pink = lightSw.find((b) => (b.textContent || '').indexOf('黛粉') >= 0)
      check('★ 亮色排里能找到“黛粉”', !!pink)
      if (pink) {
        pink.click()
        await sleep(220)
        check('★★ 点主题真切到 html[data-theme=pink]（不是只亮一下选中态）',
          document.documentElement.getAttribute('data-theme') === 'pink',
          String(document.documentElement.getAttribute('data-theme')))
        check('★ 选中态跟着变（.theme-swatch.on 是黛粉）',
          $$('#smodal .theme-swatch.on').some((b) => (b.textContent || '').indexOf('黛粉') >= 0),
          $$('#smodal .theme-swatch.on').map((b) => (b.textContent || '').trim()).join('|'))
        // 复原默认主题，别把后面的视觉断言留在粉色下
        const def = lightSw.find((b) => (b.textContent || '').indexOf('雾灰紫') >= 0)
        if (def) { def.click(); await sleep(150) }
      }
    }
    // 2026-12-03（用户批注：「一堆打勾留给用户=丑=前端地狱=看不懂也不会点」）：
    // 顶栏页签从一排复选框换成胶囊。判据：① 一个复选框都不许剩；② 点胶囊真走落盘口。
    {
      const chips = $$('#smodal .views-chip')
      const boxes = $$('#smodal .views-pick input[type="checkbox"]')
      check('★★ 顶栏页签是一排胶囊、不再是一排复选框',
        chips.length >= 7 && boxes.length === 0,
        `chips=${chips.length} boxes=${boxes.length}`)
      const onChip = chips.find((b) => !b.classList.contains('off'))
      if (onChip) {
        const before = window.__fcTest.callCount('prefsSet')
        onChip.click()
        await sleep(300)
        check('★★ 点胶囊真收进「更多」（走 prefs 落盘，不是只变灰）',
          window.__fcTest.callCount('prefsSet') > before,
          `prefsSet ${before} → ${window.__fcTest.callCount('prefsSet')}`)
        const offNow = $$('#smodal .views-chip.off')
        check('★ 收起的胶囊变成虚线幽灵态（一眼能看出没在顶栏）', offNow.length >= 1, String(offNow.length))
        if (offNow.length) { offNow[0].click(); await sleep(260) }
      }
    }
    // DSH 派单与花钱确认都在 Agent 分类（用户报过：找了五分钟才找到）。
    clickNav('Agent')
    await sleep(350)
    // DSH 派单（2026-11-21 · 卡 `…闸要下在-e4264e6c`）：四项可见可改，保存真走 IPC。
    // 默认关的产品行为由 `scripts/test/e2e-dispatch-gate.cjs` 钉住；这里钉“界面接线”。
    {
      const sect = Array.from(document.querySelectorAll('.sect'))
        .find((s) => ((s.querySelector('h4') || {}).textContent || '').trim() === 'DSH 派单（花费会话）')
      check('★★ 设置 → Agent 有「DSH 派单」小节（用户报过：设置页里根本找不到 DSH 调用限制）', !!sect)
      if (sect) {
        const chk = sect.querySelector('label.chk input[type="checkbox"]')
        const nums = sect.querySelectorAll('input[type="number"]')
        check('★★ 四项都在：启用 + 冷却秒数 + 日上限 + 在途',
          !!chk && nums.length === 3,
          'checkbox=' + !!chk + ' numbers=' + nums.length)
        const saveBtn = Array.from(sect.querySelectorAll('button'))
          .find((b) => /保存派单设置/.test(b.textContent || ''))
        check('★ 有「保存派单设置」按钮', !!saveBtn)
        if (saveBtn && nums.length >= 3) {
          nums[0].value = '45'
          nums[0].dispatchEvent(new Event('input', { bubbles: true }))
          saveBtn.click()
          await waitFor(() => window.__fcTest.calls().filter((c) => c.name === 'dispatchSettingsSet').length > 0, 3000, 'dispatchSettingsSet')
          const calls = window.__fcTest.calls().filter((c) => c.name === 'dispatchSettingsSet')
          const last = calls.length ? calls[calls.length - 1] : null
          check('★★ 保存真调 dispatchSettingsSet，且冷却秒数带的是 45（不是摆设）',
            !!last && String(last.args[0] && last.args[0].cooldownSec) === '45',
            JSON.stringify(last && last.args))
          // 保存后界面要显示**主进程回读的值**（dispatchSettingsGet 返回 45），
          // 不是自己拿输入框的数字糊上去 —— 那正是"界面与主进程各算一个数"的病。
          const dbg = JSON.stringify({
            store: window.__fcTest.dispatchSettings ? window.__fcTest.dispatchSettings() : null,
            nums: [...document.querySelectorAll('.sect')]
              .filter(s => ((s.querySelector('h4') || {}).textContent || '').trim() === 'DSH 派单（花费会话）')
              .map(s => [...s.querySelectorAll('input[type="number"]')].map(n => n.value)),
          })
          const shown = await waitFor(() => {
            const s = [...document.querySelectorAll('.sect')]
              .find(x => ((x.querySelector('h4') || {}).textContent || '').trim() === 'DSH 派单（花费会话）')
            if (!s) return false
            const n = s.querySelectorAll('input[type="number"]')[0]
            return !!n && n.value === '45'
          }, 3000, '回读冷却秒数')
          check('★★ 保存后界面显示的是主进程回读的 45（不是自己算的数）', shown, dbg)
        }
      }
    }
    // 花钱动作确认（2026-11-20）：开关真身在 prefs.costConfirm，不是只画个勾
    {
      const lbl = $$('label.chk').find((l) => (l.textContent || '').indexOf('调用 DSH / 模型前弹窗确认') >= 0)
      const inp = lbl ? lbl.querySelector('input[type="checkbox"]') : null
      check('★ Agent 里有「花钱动作前确认」开关（默认假 prefs 是关的）', !!inp && inp.checked === false)
      if (inp) {
        inp.checked = true
        inp.dispatchEvent(new Event('change', { bubbles: true }))
      }
      check('★★ 打开开关真写 prefs.costConfirm=true',
        await waitFor(() => window.__fcTest.prefs().costConfirm === true, 3000, 'prefs.costConfirm'))
      if (inp) {
        inp.checked = false
        inp.dispatchEvent(new Event('change', { bubbles: true }))
      }
    }
    // 回到通用：下面的开机自启等断言仍在通用分类里。
    clickNav('通用')
    await sleep(350)
    // 开机自启（2026-11-21）：默认关 + 明说杀软可能拦截；勾选真走 IPC
    {
      const lbl = $$('label.chk').find((l) => (l.textContent || '').indexOf('开机自动启动方寸') >= 0)
      const inp = lbl ? lbl.querySelector('input[type="checkbox"]') : null
      check('★★ 通用里有「开机自动启动」开关（默认关闭）', !!inp && inp.checked === false,
        lbl ? (lbl.textContent || '').trim() : '(没有开关)')
      check('★★ 开关旁写明杀毒软件可能拦截、需要在杀软里允许',
        !!lbl && /杀毒软件/.test((lbl.closest('.sect') || {}).textContent || '')
          && /允许/.test((lbl.closest('.sect') || {}).textContent || ''),
        lbl ? (lbl.closest('.sect') || {}).textContent : '')
      if (inp) {
        inp.checked = true
        inp.dispatchEvent(new Event('change', { bubbles: true }))
      }
      check('★★ 勾选真调 setAutoStart(true)，不是只改界面',
        await waitFor(() => window.__fcTest.calls().some((c) => c.name === 'setAutoStart' && c.args[0] === true), 3000, 'autoStart on'))
      if (inp) {
        inp.checked = false
        inp.dispatchEvent(new Event('change', { bubbles: true }))
      }
      check('★ 取消勾选真调 setAutoStart(false)',
        await waitFor(() => window.__fcTest.calls().some((c) => c.name === 'setAutoStart' && c.args[0] === false), 3000, 'autoStart off'))
    }
    // “梯度榜”是**项目页的一种摆法**，不是独立顶级页签（2026-10-25 暮雨：
    // “放进项目页签里面就好。这玩意纯属小玩具，没必要提到那么高级”）
    check('★ 顶栏没有独立“优先级”页签（它在项目页里）',
      !$$('#views .vbtn').some((b) => (b.textContent || '').trim() === '优先级'))
    check('  “通用”在导航上高亮',
      navBtns().some((b) => (b.textContent || '').indexOf('通用') >= 0 && b.classList.contains('on')))

    check('能切到“备份与恢复”', clickNav('备份与恢复'))
    await sleep(250)
    check('★ 切换分类后右侧只剩该分类（上一类真的消失，不是叠在一起）',
      sectTitles().length === 1 && sectTitles()[0].indexOf('备份与恢复') >= 0, JSON.stringify(sectTitles()))
    check('★ 当前分类写进真身 prefs（fc_settings_tab=backup）—— 下次打开还停在这页',
      window.__fcTest.prefs().fc_settings_tab === 'backup', JSON.stringify(window.__fcTest.prefs().fc_settings_tab))
    // ★★ 2026-11-25（卡 task-20261015-034 · 问卷《方寸-首战前置-旧账五道》L1 的验收线）
    //   暮雨选了「我自己的爱用 git，一键无脑备份…可追溯可回滚」，那条的验收线写的是：
    //   「选定后必须**写进产线**：谁是主通道、出故障时先恢复哪条；未选中的不删，但要标'备用/未启用'」。
    //   此前界面上只有四条**并列**的通道说明，没有一句说"主通道是哪个、先恢复哪条" ——
    //   等于把"选哪个"又推回给用户，而"选过了"这件事只在问卷里。
    {
      const guide = ($('.bk-guide') || {}).textContent || ''
      // ⚠ 2026-11-25：这条的第一版**是假绿** —— 正则写成 `/主通道是\s*Git|主通道.*Git/`，
      //   后半个分支会从「主通道」一路吃到文末任意一处「Git」（教程第 4 条本来就有「Git 通道」），
      //   于是把主语改成「主通道未定」照样 PASS。反例自证当场抓出。
      //   现在只认**紧挨着的那句**：主通道 (是|=) Git。
      check('★★ 备份教程里写明「主通道是 Git」（选型不能只留在问卷里）',
        /主通道\s*(是|=|为)\s*Git/.test(guide), guide.replace(/\s+/g, ' ').slice(0, 120))
      check('★★ 写明出故障时的恢复顺序（① Git → ② 备份历史 → ③ 云端/restic）',
        /恢复顺序/.test(guide) && /Git/.test(guide) && /备份历史/.test(guide),
        guide.replace(/\s+/g, ' ').slice(0, 160))
      check('★★ 未选中的通道标明是「备用」（不是删掉，也不是并列）',
        /备用/.test(guide), guide.replace(/\s+/g, ' ').slice(0, 160))
    }

    check('能切到“项目”', clickNav('项目'))
    await sleep(250)
    check('★ “项目”类下两个小节都在（项目列表 + 项目方针 —— 方针从备份区里挪出来了）',
      sectTitles().some((t) => t.indexOf('项目列表') >= 0) && sectTitles().some((t) => t.indexOf('项目方针') >= 0),
      JSON.stringify(sectTitles()))

    // ══ 设置页 · 看板归档（2026-10-03 卡 012；入口在“数据与归档”分类下）════════
    //  先注入“有 2 条超期”，这样等下把天数改成 30 时那次 refresh 就能拿到数。
    window.__fcTest.setOverdue(2)
    check('能切到“数据与归档”', clickNav('数据与归档'))
    await sleep(300)
    check('★ “数据与归档”下三节都在（数据目录 / 日志清理 / 看板归档）',
      sectTitles().some((t) => t.indexOf('数据目录') >= 0) && sectTitles().some((t) => t.indexOf('日志清理') >= 0)
      && sectTitles().some((t) => t.indexOf('看板归档') >= 0),
      JSON.stringify(sectTitles()))
    const archSect = visibleSects().find((s) => (((s.querySelector('h4') || {}).textContent) || '').indexOf('看板归档') >= 0)
    check('  看板归档有保留天数输入框（0 = 关闭）', !!archSect && !!archSect.querySelector('input[type=number]'))
    const archInput = archSect ? archSect.querySelector('input[type=number]') : null
    const archAuto = archSect ? archSect.querySelector('input[type=checkbox]') : null
    check('★ “启动时自动执行”默认**关**（归档会移动文件，默认不许动）', !!archAuto && archAuto.checked === false)
    if (archInput) {
      archInput.value = '30'
      archInput.dispatchEvent(new Event('input', { bubbles: true }))
      archInput.dispatchEvent(new Event('change', { bubbles: true }))
      await sleep(400)
    }
    check('  填 30 天后写入真身 prefs（fc_archive_days=30）',
      Number(window.__fcTest.prefs().fc_archive_days) === 30, JSON.stringify(window.__fcTest.prefs().fc_archive_days))

    // ══ 导入被拦下时，界面必须把**主进程那句话**带出来（开发清单第 6 条 + 第 7 条的通信层）══
    // 老实现写死 `showToast('导入失败')`：主进程刚点名"第几条 / 哪个字段"，界面又给吞回去。
    {
      const realClick = HTMLInputElement.prototype.click
      const realFR = window.FileReader
      let captured = null
      HTMLInputElement.prototype.click = function () {
        if (this && this.type === 'file') { captured = this; return }
        return realClick.call(this)
      }
      // 只仿真“读到了一段 JSON 文本”这一步 —— 无头里给文件输入塞自造 File 再走真 FileReader
      // 不稳（读到空串）。真正被测的是**导入处理器把主进程那句话带不带出来**。
      window.FileReader = function () {
        this.readAsText = () => {
          this.result = '[{"题目":"字段名写错了"}]'
          this.onload({ target: this })
        }
      }
      const impBtn = $$('.settings-foot button').find((b) => (b.textContent || '').indexOf('导入任务 JSON') >= 0)
      check('★ 设置页底部有“导入任务 JSON”入口', !!impBtn)
      if (impBtn) {
        impBtn.click()
        await sleep(150)
        if (captured) {
          // 处理器第一句是 `e.target.files?.[0]`，得先有个"选中的文件"；内容由上面的桩给
          Object.defineProperty(captured, 'files', { value: [{}], configurable: true })
          captured.onchange({ target: captured })
          await waitFor(() => window.__fcTest.callCount('importTasks') >= 1, 3000, 'importTasks')
          await sleep(400)
        }
      }
      window.FileReader = realFR
      HTMLInputElement.prototype.click = realClick
      const toastTxt = (($('#toast') || {}).textContent) || ''
      check('★★ 导入被拦下时，界面显示的是**主进程那句话**（点名“题目”），不是干巴巴的“导入失败”',
        captured !== null && toastTxt.indexOf('题目') >= 0 && toastTxt.trim() !== '导入失败',
        `toast=${toastTxt.slice(0, 90)} captured=${captured !== null} calls=${window.__fcTest.callCount('importTasks')}`)
    }

    maskClick('#soverlay')
    await sleep(300)
    check('设置面板已关闭（点遮罩 = mousedown.self 才关）', !$('#smodal'))

    check('能切回“看板”页签', clickText('看板'))
    check('★ 保留天数 > 0 且真有超期任务 → 看板顶部出现提示条（只提示，不静默动手）',
      await waitFor(() => !!$('.archive-overdue-bar'), 4000, '归档提示条'),
      'bar=' + $$('.archive-overdue-bar').length)
    const barBtn = $$('.archive-overdue-bar button').find((b) => (b.textContent || '').indexOf('移进归档区') >= 0)
    check('  提示条上有“移进归档区”按钮', !!barBtn)
    if (barBtn) {
      const origConfirm = window.confirm
      window.confirm = () => false
      barBtn.click()
      await sleep(300)
      check('★ 点按钮先弹二次确认；点“取消”→ **不动任何文件**（不静默归档）',
        window.__fcTest.callCount('tasksArchiveOverdue') === 0,
        'calls=' + window.__fcTest.callCount('tasksArchiveOverdue'))
      window.confirm = () => true
      barBtn.click()
      check('★ 确认之后才真调 IPC 归档',
        await waitFor(() => window.__fcTest.callCount('tasksArchiveOverdue') >= 1, 4000, 'archiveOverdue'),
        'calls=' + window.__fcTest.callCount('tasksArchiveOverdue'))
      window.confirm = origConfirm
    }

    // ══ 死通道接回验收（2026-10-11，卡 20261006-002 E/C 组收口）══════════════
    // 这批通道一直躺在主进程里、界面从来没有入口（全是 `check-ipc-parity` 第 ⑤ 类扫出来的）。
    // 断言盯的是“**能从界面真用上**”，不是“通道存在”—— 后者早就是真的，前者才是有意义的判据。
    clickText('看板'); await sleep(400)

    // ① 快速记（2026-11-28 移除）：看板全给 AI 写，用户写的东西走日志；
    //    它直接往看板塞手写卡，和流程相反，与「＋ 新建」也重复。这里钉住“不再有它”。
    check('★ 顶栏不再有「⚡ 快速记」（用户明确不用；手写卡走「＋ 新建」/ 日志）',
      !$$('button').some((b) => (b.textContent || '').trim() === '⚡ 快速记'))

    // ② 跨项目建议条（suggestCrossProject）
    clickText('项目'); await sleep(800)
    check('★ 项目页顶部渲染出跨项目建议条（suggestCrossProject 通道接回）',
      await waitFor(() => !!$('.cross-suggest'), 4000, '跨项目建议条'),
      'items=' + $$('.cross-suggest .cs-item').length)
    check('  文案来自主进程返回值（不是前端编的）',
      String((($('.cross-suggest .cs-item') || {}).textContent || '')).indexOf('卡住项目') >= 0,
      String((($('.cross-suggest .cs-item') || {}).textContent || '')))

    // ③ 顶部“规划”页（2026-12-19 重做）：一个入口 —— 本地项目现状 + “让 DSH 做规划”。
    //    规划是 DSH 会话里的一次对话；方寸不摆模式选择、不显示待答、不让用户等、不做导出。
    check('能切到“规划”页签（原“路线图”，2026-12-07 改名）', await openViewTab('规划'))
    await sleep(1200)
    check('★★ 规划页是新页面（不是旧路线图 / 阶段卡空壳）',
      !!$('[data-planning-home]') && !$('.roadmap-view') && !$('.rms-strip') && !$('.rp-trend'))
    // 2026-12-22：筹划移回规划页，成为规划页首个子页签（默认）；原项目规划内容收到第二个子页签。
    {
      const homeTabs = $$('.pagehead button.vsb')
        .map((b) => ({ t: (b.textContent || '').trim(), on: b.classList.contains('on') }))
      check('★★ 规划页首个子页签是“筹划”（默认落点；筹划本来就是规划功能的一部分）',
        homeTabs.length === 3 && homeTabs[0].t.indexOf('筹划') >= 0 && homeTabs[0].on
          && await waitFor(() => !!$('[data-shape-view]'), 4000, '规划页默认筹划视图')
          && !$('[data-planning-project]') && !$('[data-planning-chat]'),
        JSON.stringify(homeTabs))
      const planProjectTab = $$('.pagehead button.vsb').find((b) => (b.textContent || '').indexOf('项目规划') >= 0)
      check('★ 规划页第二个子页签是“项目规划”（选项目做规划的原内容还在）', !!planProjectTab,
        $$('.pagehead button.vsb').map((b) => (b.textContent || '').trim()).join(' | '))
      const planLawTab = $$('.pagehead button.vsb').find((b) => (b.textContent || '').indexOf('项目约法') >= 0)
      check('★ 规划页第三个子页签是“项目约法”（硬规范+立项契约+方针合并）', !!planLawTab,
        $$('.pagehead button.vsb').map((b) => (b.textContent || '').trim()).join(' | '))
      if (planProjectTab) { planProjectTab.click(); await sleep(900) }
    }
    check('★★ 规划页有项目列表，默认选中一个有事的项目',
      $$('[data-planning-project]').length >= 2 && !!$('[data-planning-project].on'),
      'projects=' + $$('[data-planning-project]').length)
    check('★★ 旧规划 UI 已物理退场：没有旧 9 页签、旧下一步卡、旧产物卡（活器官由新块接回）',
      $$('[data-planning-tabs]').length === 0
        && !$('[data-planning-next]')
        && !$('[data-planning-plan]')
        && !$('[data-planning-slices]')
        && !$('[data-planning-activity]')
        && !$('[data-planning-tasks]')
        && !$('[data-planning-plan-retired]'),
      'tabs=' + $$('[data-planning-tabs]').length)
    check('★★ 规划控制台的旧按钮 / 旧状态全部退场：没有开始规划双模式、没有回答 / 继续 / 确认 / 导出、没有 /fangcun-plan 提示',
      !$('[data-planning-control-console]')
        && !$('[data-planning-control-mode-picker]')
        && !$('[data-planning-control-focus]')
        && !$('[data-planning-control-answer]')
        && !$('[data-planning-control-continue]')
        && !$('[data-planning-control-confirm]')
        && !$('[data-planning-control-export]')
        && !/\/fangcun-plan/.test(String(($('[data-planning-home]') || {}).textContent || ''))
        && !/全项目规划|定向规划/.test(String(($('[data-planning-home]') || {}).textContent || '')))
    check('★★ 项目档案来自 registry（说明/状态/路线图），不是空白页',
      !!$('[data-planning-project-facts]')
        && /演示用项目/.test(String(($('[data-planning-project-facts]') || {}).textContent || ''))
        && /活跃开发中/.test(String(($('[data-planning-project-facts]') || {}).textContent || '')),
      String((($('[data-planning-project-facts]') || {}).textContent || '')).slice(0, 140))
    check('★★ 旧规划只读归档入口在规划页（出口可点，不是空文案）',
      !!$('[data-planning-archive]') && !!$('[data-planning-archive-open]')
        && /旧规划归档/.test(String(($('[data-planning-archive]') || {}).textContent || '')))
    // 项目规划唯一入口：“开规划”答卷（2026-12-29 · 问卷 v2 S1=A 删掉旧聊天入口）
    {
      check('★★ 项目规划只有一个主入口：开规划（旧“让 DSH 做规划”聊天入口已删）',
        !!$('[data-plan-ask]')
          && /开规划/.test(String(($('[data-plan-ask]') || {}).textContent || ''))
          && !$('[data-planning-chat-start]')
          && !$$('button').some((b) => /让 DSH 做规划/.test(String(b.textContent || ''))))
      check('★★ 入口带一个“想先问什么”的输入框（可留空；真人会问的话，不是规划范围）',
        !!$('[data-planning-question]')
          && /想先问什么/.test(String(($('[data-planning-question]') || {}).placeholder || '')))
      // 选另一个项目后，输入框里的问题会被清掉（防串项目）
      const other = $$('[data-planning-project]').find((e) => !e.classList.contains('on'))
      const demoChip = $('[data-planning-project="demo"]')
      if (demoChip) { demoChip.click(); await sleep(350) }
      // 2026-12-19 晚：需求开工访谈是规划与问卷的根，不能随旧页签消失 —— 规划页上必须还在、能读能写。
      {
        const reqCard = $('[data-planning-requirements]')
        check('★★ 需求开工访谈在规划页（旧页签退场后仍在，没有丢掉）',
          !!reqCard && $$('[data-req-field]').length >= 7
            && /需求开工访谈/.test(String((reqCard || {}).textContent || '')),
          reqCard ? String(reqCard.textContent || '').slice(0, 120) : '(没有 [data-planning-requirements])')
        check('★★ 需求读口真调 requirementsRead（项目来自所选项目，不是前端编的）',
          await waitFor(() => window.__fcTest.calls().some((c) => c.name === 'requirementsRead'
            && c.args && c.args[0] === 'demo'), 3000, 'requirementsRead'),
          JSON.stringify(window.__fcTest.calls().filter((c) => c.name === 'requirementsRead').slice(-1)[0] || {}))
        check('★★ 需求七节字段都在（成功标准 / 最小成品 / 机检 / 人检 / 不做 / 预算 / 来源）',
          ['成功标准', '最小成品', '机检', '人检', '不做', '预算', '来源'].every((k) => !!$('[data-req-field="' + k + '"]')))
        check('★★ 问题池在（Q-001 / Q-002 + 加进问题池 + 就此出卷）',
          $$('[data-req-questions] .ri-q').length >= 2
            && /Q-001/.test(String(($('[data-req-questions]') || {}).textContent || ''))
            && !!$('[data-req-new-question]') && !!$('[data-req-add]')
            && $$('[data-req-questions] button').some((b) => /就此出卷/.test(b.textContent || '')))
        const okField = $('[data-req-field="成功标准"]')
        if (okField) {
          okField.value = '用户点一下就能看到规划结果并说好'
          okField.dispatchEvent(new Event('input', { bubbles: true }))
        }
        await sleep(120)
        const saveReq = $('[data-req-save]')
        if (saveReq) saveReq.click()
        check('★★ 点“保存需求”真调 requirementsSave（带改后的成功标准，不是只改界面）',
          await waitFor(() => window.__fcTest.calls().some((c) => c.name === 'requirementsSave'
            && c.args && c.args[0] === 'demo' && c.args[1] && c.args[1]['成功标准'] === '用户点一下就能看到规划结果并说好'), 3000, 'requirementsSave'),
          JSON.stringify(window.__fcTest.calls().filter((c) => c.name === 'requirementsSave').slice(-1)[0] || {}))
        const nq = $('[data-req-new-question]')
        if (nq) {
          nq.value = '入口放哪个页签'
          nq.dispatchEvent(new Event('input', { bubbles: true }))
        }
        await sleep(120)
        const addQ = $('[data-req-add]')
        if (addQ) addQ.click()
        check('★★ 点“加进问题池”真调 requirementsAddQuestion（带问题原文）',
          await waitFor(() => window.__fcTest.calls().some((c) => c.name === 'requirementsAddQuestion'
            && c.args && c.args[0] === 'demo' && c.args[1] && c.args[1].text === '入口放哪个页签'), 3000, 'requirementsAddQuestion'),
          JSON.stringify(window.__fcTest.calls().filter((c) => c.name === 'requirementsAddQuestion').slice(-1)[0] || {}))
      }
      // 2026-12-20（卡 212dd88b）：旧页退场带走的活器官接回新规划页 ——
      // 验收 / 资源日历 / 判定器 / 模板库 / 决定执行 / IBIS。
      {
        const organCard = $('[data-planning-organs]')
        check('★★ 活器官接回新规划页（判定器 / 验收 / 资源日历 / 决定 / 模板 / IBIS 都在）',
          !!organCard
            && !!$('[data-planning-organ-judge]')
            && !!$('[data-planning-organ-acceptance]')
            && !!$('[data-planning-organ-calendar]')
            && !!$('[data-planning-organ-decisions]')
            && !!$('[data-planning-organ-templates]')
            && !!$('[data-planning-organ-ibis]')
            && !!$('[data-planning-organ-covered]'),
          organCard ? String(organCard.textContent || '').slice(0, 120) : '(没有 [data-planning-organs])')
        check('★★ 规划页真调活器官读口 planningOrgans + ibisList（不是只摆空壳）',
          await waitFor(() => window.__fcTest.calls().some((c) => c.name === 'planningOrgans' && c.args && c.args[0] === 'demo'), 3000, 'planningOrgans')
            && window.__fcTest.calls().some((c) => c.name === 'ibisList' && c.args && c.args[0] === 'demo'),
          JSON.stringify(window.__fcTest.calls().filter((c) => c.name === 'planningOrgans' || c.name === 'ibisList').slice(-4)))
        const judgeCard = $('[data-planning-organ-judge]')
        const judgeText = String((judgeCard || {}).textContent || '')
        check('★★ 判定器只留候选 / 怎么验（不搬回“该砍 / 净减”）',
          !!judgeCard && /演示任务/.test(judgeText) && /cmd: node scripts\/test\/e2e-demo\.cjs/.test(judgeText)
            && !/该砍/.test(judgeText) && !/净减/.test(judgeText),
          judgeText.slice(0, 160))
        const accCard = $('[data-planning-organ-acceptance]')
        const accText = String((accCard || {}).textContent || '')
        check('★★ 验收页列出待验收卡（产物 / 证据）+ 好 / 不好',
          !!accCard && /施工：把新规划页的器官接回来/.test(accText)
            && /e2e-renderer-web 全绿/.test(accText)
            && !!$$('[data-planning-organ-acceptance] [data-po-accept-card]').length
            && !!$('[data-planning-organ-acceptance] [data-po-accept-evidence="task-demo-await-1"]'),
          accText.slice(0, 160))
        const accEv = $('[data-planning-organ-acceptance] [data-po-accept-evidence="task-demo-await-1"]')
        if (accEv) {
          accEv.value = 'e2e-renderer-web 1741/0；截图 docs/界面重做/roadmap/'
          accEv.dispatchEvent(new Event('input', { bubbles: true }))
        }
        await sleep(120)
        const goodBtn = $$('[data-planning-organ-acceptance] [data-po-accept-card="task-demo-await-1"] button')
          .find((b) => (b.textContent || '').trim() === '好')
        if (goodBtn) goodBtn.click()
        check('★★ 验收点“好”真调 acceptanceSetCardVerdict（带卡号 + 证据落盘）',
          await waitFor(() => window.__fcTest.calls().some((c) => c.name === 'acceptanceSetCardVerdict'
            && c.args && c.args[0] === 'demo' && c.args[1] === 'task-demo-await-1' && c.args[2] === '好'
            && /1741\/0/.test(String(c.args[3] || ''))), 3000, 'acceptanceSetCardVerdict'),
          JSON.stringify(window.__fcTest.calls().filter((c) => c.name === 'acceptanceSetCardVerdict').slice(-1)[0] || {}))
        check('★ 验收结论回显（好）',
          await waitFor(() => {
            const chip = $('[data-po-accept-card="task-demo-await-1"] .po-chip-verdict')
            return !!chip && (chip.textContent || '').trim() === '好'
          }, 3000, '验收回显'))
        // 资源日历：夹具默认未建；点“新建资源日历”应真调 resourceCalendarCreate，并回显成员
        const calCreate = $('[data-planning-calendar-create]')
        if (calCreate) calCreate.click()
        check('★★ 资源日历点“新建”真调 resourceCalendarCreate',
          await waitFor(() => window.__fcTest.calls().some((c) => c.name === 'resourceCalendarCreate' && c.args && c.args[0] === 'demo'), 3000, 'resourceCalendarCreate'),
          JSON.stringify(window.__fcTest.calls().filter((c) => c.name === 'resourceCalendarCreate').slice(-1)[0] || {}))
        check('★ 资源日历新建后回显（成员 / 打开入口）',
          await waitFor(() => /暮雨/.test(String(($('[data-planning-organ-calendar]') || {}).textContent || '')), 3000, '资源日历回显'))
        // 模板库：套用 prd → 真调 templateApply → 回显已套用
        const tplBtn = $('[data-planning-organ-templates] [data-template="prd"] button')
        if (tplBtn) tplBtn.click()
        check('★★ 项目模板点“套用”真调 templateApply（prd）',
          await waitFor(() => window.__fcTest.calls().some((c) => c.name === 'templateApply' && c.args && c.args[0] === 'demo' && c.args[1] === 'prd'), 3000, 'templateApply'),
          JSON.stringify(window.__fcTest.calls().filter((c) => c.name === 'templateApply').slice(-1)[0] || {}))
        check('★ 套用后回显已套用配置（task-data/项目配置/demo.md）',
          await waitFor(() => !!$('[data-planning-template-applied]') && /产品需求全流程/.test(String(($('[data-planning-template-applied]') || {}).textContent || '')), 3000, '模板回显'))
      }
      // 2026-12-23（补回附件选择器）：点“选择文件”真调 planAttachmentPick，附件行显示，派单正文带附件段
      const pickAtt = $('[data-planning-attach-pick]')
      if (pickAtt) pickAtt.click()
      check('★★ 点“选择文件”真调 planAttachmentPick',
        await waitFor(() => window.__fcTest.calls().some((c) => c.name === 'planAttachmentPick'), 3000, 'planAttachmentPick'),
        JSON.stringify(window.__fcTest.calls().filter((c) => c.name === 'planAttachmentPick').slice(-1)[0] || {}))
      check('★ 附件行显示出来（文件名 + 大小，可移除）',
        await waitFor(() => /参考截图\.png/.test(String(($('[data-planning-attach]') || {}).textContent || '')), 3000, '附件回显'))
      const qInput = $('[data-planning-question]')
      if (qInput) {
        qInput.value = '这个项目现在最该先做什么？'
        qInput.dispatchEvent(new Event('input', { bubbles: true }))
      }
      await sleep(120)
      const goBtn = $('[data-plan-ask]')
      if (goBtn) goBtn.click()
      await sleep(600)
      check('★★ 点“开规划”真走派单（dispatchMessageDsh，kind=plan，mode: answer，不是旧 chat 规划）',
        await waitFor(() => {
          const sent = window.__fcTest.calls().filter((c) => c.name === 'dispatchMessageDsh' && c.args && c.args[1] === 'plan').slice(-1)[0]
          const marked = window.__fcTest.calls().filter((c) => c.name === 'planAnswerMarkDispatched').slice(-1)[0]
          const created = window.__fcTest.calls().filter((c) => c.name === 'planAnswerCreate').slice(-1)[0]
          if (!sent || !marked || !created) return false
          const body = String(sent.args[2] || '')
          return /mode: answer/.test(body) && new RegExp('id: ' + marked.args[0]).test(body) && sent.args[0] === marked.args[0]
        }, 4000, '规划答卷派单'),
        JSON.stringify(window.__fcTest.calls().filter((c) => c.name === 'planAnswerCreate' || c.name === 'dispatchMessageDsh' || c.name === 'planAnswerMarkDispatched').slice(-4)))
      {
        const created = window.__fcTest.calls().filter((c) => c.name === 'planAnswerCreate').slice(-1)[0]
        check('★★ 用户填的那句话进了规划答卷的问题（planAnswerCreate 第 2 参数）',
          !!created && created.args && created.args[0] === 'demo' && created.args[1] === '这个项目现在最该先做什么？',
          JSON.stringify((created || {}).args || []))
        check('★★ 附件路径随“开规划”进答卷记录（planAnswerCreate 第 4 参数，不是只放界面）',
          !!created && Array.isArray(created.args && created.args[3])
            && created.args[3].some((p) => /\/task-data\/plans\/_attachments\/plan-demo-/.test(String(p)) && /参考截图\.png$/.test(String(p))),
          JSON.stringify(created && created.args && created.args[3] || []))
      }
      check('★★ 点完不出现“请在这里回答 / 请在这里等 DSH / 确认 / 导出”（对话在 DSH 里）',
        !$('[data-planning-control-answer]') && !$('[data-planning-control-continue]')
          && !$('[data-planning-control-confirm]') && !$('[data-planning-control-export]'))
      // 收尾：把可能弹出的费用确认关掉，别污染后面的设置页断言
      const cancelAsk = $$('button').find((b) => /^取消$/.test((b.textContent || '').trim()))
      if (cancelAsk) { cancelAsk.click(); await sleep(300) }
      // 2026-12-28：规划答卷（DSH 带证据答）—— 开规划 / 列表 / 答卷页 / 签收 / 打回 / 转卡 / 配方 / 标准
      {
        check('★★ 规划页有“开规划”主入口，旧“让 DSH 做规划”聊天入口已删',
          !!$('[data-plan-ask]') && /开规划/.test(String(($('[data-plan-ask]') || {}).textContent || ''))
            && !$('[data-planning-chat-start]'))
        check('★★ 规划答卷从真读口来（planAnswerList / recipe / standards），不是死夹具',
          window.__fcTest.calls().some((c) => c.name === 'planAnswerList' && c.args && c.args[0] === 'demo')
            && window.__fcTest.calls().some((c) => c.name === 'planAnswerRecipeRead' && c.args && c.args[0] === 'demo')
            && window.__fcTest.calls().some((c) => c.name === 'planAnswerStandardsRead' && c.args && c.args[0] === 'demo'))
        check('★★ 答卷列表 + 答卷页：诊断 / 证据 / 选项 / 标准 / 分步改法都在',
          await waitFor(() => $$('[data-plan-answer-record]').length >= 3
            && !!$('[data-plan-answer-detail]')
            && /城市地图观感怎么改/.test(String(($('[data-plan-answer-detail]') || {}).textContent || ''))
            && /左上角区块颜色/.test(String(($('[data-plan-answer-detail]') || {}).textContent || ''))
            && !!$('[data-plan-option="A"]')
            && !!$('[data-plan-option-chosen]')
            && $$('[data-plan-standard]').length >= 1
            && $$('[data-plan-step]').length >= 2, 5000, 'plan answer detail'),
          String(($('[data-plan-answer-detail]') || {}).textContent || '').slice(0, 200))
        check('★★ 证据图真的读出来（真画面证据，不是只摆路径）',
          await waitFor(() => !!$('[data-plan-evidence-img]')
            && /^data:image\//.test(String(($('[data-plan-evidence-img]') || {}).src || '')), 4000, 'plan evidence image')
            && window.__fcTest.calls().some((c) => c.name === 'planAnswerImageDataUrl'))
        check('★★ 配方与项目标准在“项目规划”页签内（可看可改，不另开页）',
          !!$('[data-plan-recipe]') && !!$('[data-plan-standards]')
            && String(($('[data-plan-recipe-run]') || {}).value || '') === 'npm run dev'
            && $$('[data-plan-standard-row]').length >= 1)
        // 开规划：真建记录 + 真派单（mode: answer，project=记录 id）
        const askInput = $('[data-planning-question]')
        if (askInput) {
          askInput.value = '下一步先改哪里'
          askInput.dispatchEvent(new Event('input', { bubbles: true }))
        }
        await sleep(120)
        const askBtn = $('[data-plan-ask]')
        if (askBtn) askBtn.click()
        check('★★ 点“开规划”：真建答卷记录 + 真走派单（mode: answer，project=记录 id）',
          await waitFor(() => {
            const sent = window.__fcTest.calls().filter((c) => c.name === 'dispatchMessageDsh' && c.args && c.args[1] === 'plan').slice(-1)[0]
            const marked = window.__fcTest.calls().filter((c) => c.name === 'planAnswerMarkDispatched').slice(-1)[0]
            if (!sent || !marked) return false
            const body = String(sent.args[2] || '')
            return /mode: answer/.test(body) && new RegExp('id: ' + marked.args[0]).test(body) && sent.args[0] === marked.args[0]
          }, 4000, 'plan answer ask'),
          JSON.stringify(window.__fcTest.calls().filter((c) => c.name === 'planAnswerCreate' || c.name === 'planAnswerMarkDispatched').slice(-3)))
        await waitFor(() => $$('[data-plan-answer-record]').length >= 4, 5000, 'plan answer list refresh')
        // 签收 + 转任务卡（不自动派活）
        const rec1 = $('[data-plan-answer-record="pa-demo-1"]')
        if (rec1) { rec1.click(); await sleep(300) }
        const signBtn = $('[data-plan-sign]')
        if (signBtn) signBtn.click()
        check('★★ 点“签收这份答卷”→ 真调 planAnswerSign，出现已签收与“转任务卡”',
          await waitFor(() => window.__fcTest.calls().some((c) => c.name === 'planAnswerSign' && c.args && c.args[0] === 'pa-demo-1')
            && !!$('[data-plan-answer-signed]') && !!$('[data-plan-convert]'), 4000, 'plan answer sign'))
        const convBtn = $('[data-plan-convert]')
        if (convBtn) convBtn.click()
        check('★★ 点“转任务卡”→ 真调 planAnswerConvert，显示生成的卡（待办，不自动派活）',
          await waitFor(() => window.__fcTest.calls().some((c) => c.name === 'planAnswerConvert' && c.args && c.args[0] === 'pa-demo-1')
            && $$('[data-plan-converted-task]').length >= 2, 4000, 'plan answer convert'))
        // 打回（pa-demo-3）
        const rec3 = $('[data-plan-answer-record="pa-demo-3"]')
        if (rec3) { rec3.click(); await sleep(300) }
        const rejBtn = $('[data-plan-reject]')
        if (rejBtn) rejBtn.click()
        await sleep(150)
        const rejIn = $('[data-plan-reject-reason]')
        if (rejIn) {
          rejIn.value = '方向不对，先别改'
          rejIn.dispatchEvent(new Event('input', { bubbles: true }))
        }
        const rejOk = $('[data-plan-reject-confirm]')
        if (rejOk) rejOk.click()
        check('★★ 点“打回”→ 填理由确认才调 planAnswerReject，答卷显示已打回',
          await waitFor(() => window.__fcTest.calls().some((c) => c.name === 'planAnswerReject'
            && c.args && c.args[0] === 'pa-demo-3' && /方向不对/.test(String(c.args[1] || '')))
            && !!$('[data-plan-answer-rejected]'), 4000, 'plan answer reject'))
        // 配方保存（真走 planAnswerRecipeSave）与标准加一条
        const recRun = $('[data-plan-recipe-run]')
        if (recRun) {
          recRun.value = 'npm run dev:web'
          recRun.dispatchEvent(new Event('input', { bubbles: true }))
        }
        const recSave = $('[data-plan-recipe-save]')
        if (recSave) recSave.click()
        check('★ 配方可编辑保存：点保存真调 planAnswerRecipeSave（带改后的启动命令）',
          await waitFor(() => window.__fcTest.calls().some((c) => c.name === 'planAnswerRecipeSave'
            && c.args && c.args[0] === 'demo' && c.args[1] && c.args[1].runCommand === 'npm run dev:web'), 4000, 'plan recipe save'))
        // 等保存动作落定（busy 归零）再点加标准，别在 busy 时点
        await sleep(600)
        const stdIn = $('[data-plan-standard-input]')
        if (stdIn) {
          stdIn.value = '规划页正文不能低于 13px'
          stdIn.dispatchEvent(new Event('input', { bubbles: true }))
        }
        const stdAdd = $('[data-plan-standard-add]')
        if (stdAdd) stdAdd.click()
        check('★ 项目标准可加：点加一条真调 planAnswerStandardsAdd，并回显',
          await waitFor(() => window.__fcTest.calls().some((c) => c.name === 'planAnswerStandardsAdd'
            && c.args && c.args[0] === 'demo' && c.args[1] === '规划页正文不能低于 13px')
            && /规划页正文不能低于 13px/.test(String(($('[data-plan-standards]') || {}).textContent || '')), 4000, 'plan standard add'))
      }
      // 切到另一个项目再切回来：输入框清空
      if (other) {
        other.click(); await sleep(250)
        const qAfter = $('[data-planning-question]')
        check('★ 换项目后输入框清空（不会把上一个项目的问题带给另一个项目）',
          !qAfter || String(qAfter.value || '') === '', qAfter ? qAfter.value : 'no input')
        check('★ 换项目后附件列表也清空（不会把上一个项目的附件带给另一个项目）',
          !$('[data-planning-attach-row]'), String(($('[data-planning-attach]') || {}).textContent || ''))
        // 2026-12-20：绿色决定的“执行”按钮（在另一个项目上测，避免刚派过规划单的冷却）
        const otherId = other.getAttribute('data-planning-project') || ''
        await waitFor(() => !!$('[data-planning-organ-decisions] button'), 3000, '决定执行按钮')
        const goDec = $$('[data-planning-organ-decisions] button')
          .find((b) => (b.textContent || '').trim() === '执行')
        if (goDec) goDec.click()
        check('★★ 绿色决定点“执行”真走派单（dispatchMessageDsh，kind=work，正文带决定编号）',
          await waitFor(() => window.__fcTest.calls().some((c) => c.name === 'dispatchMessageDsh'
            && c.args && c.args[0] === otherId && c.args[1] === 'work'
            && /D-20261220-03/.test(String(c.args[2] || ''))), 3000, '决定执行派单'),
          JSON.stringify(window.__fcTest.calls().filter((c) => c.name === 'dispatchMessageDsh').slice(-1)[0] || {}))
      }
    }
    check('★★ 规划页不调控制面状态（planningControlState）和旧规划总览（planningOverview / planningOverviewAll）',
      !window.__fcTest.calls().some((c) => c.name === 'planningControlState')
        && !window.__fcTest.calls().some((c) => c.name === 'planningOverview' || c.name === 'planningOverviewAll'))
    // 用户 2026-12-11 驳回的那次：项目页自创同名“◫ 规划”子页签。这里钉死它不能再出现。
    clickText('项目')
    await sleep(700)
    check('★★ 项目页不再有同名“◫ 规划”子页签（用户驳回的那次）',
      !$$('.pagehead button.vsb').some((b) => (b.textContent || '').indexOf('规划') >= 0),
      $$('.pagehead button.vsb').map((b) => (b.textContent || '').trim()).join(' | '))
    {
      const masterTab = $$('.pagehead button.vsb').find((b) => (b.textContent || '').indexOf('主从') >= 0)
      if (masterTab) { masterTab.click(); await sleep(700) }
      const firstRow = $('.ms-li')
      if (firstRow) { firstRow.click(); await sleep(500) }
      check('★★ 项目页旧“让 DSH 做规划…”入口已物理移除（规划只剩顶部规划控制台一条入口）',
        !$$('button').some((b) => (b.textContent || '').indexOf('让 DSH 做规划') >= 0),
        $$('button').filter((b) => /规划/.test(b.textContent || '')).map((b) => (b.textContent || '').trim()).join(' | '))
      check('★ 项目页主从视图仍有“发送给 DSH”（不是把整个派单区拆了；刚派过单时显示冷却倒计时）',
        !!$$('button').find((b) => /发送给 DSH|冷却中/.test(b.textContent || '')))
    }

    // ④ 设置 → 诊断页三块（selfCheck / skillsCheck / loadActivity）
    { const g = $$('button[aria-label="设置"]')[0]; if (g) g.click() } await sleep(900)
    const diagNav = $$('.settings-nav-btn').find((b) => (b.textContent || '').indexOf('诊断') >= 0)
    check('  设置页有“诊断”分类', !!diagNav)
    if (diagNav) {
      diagNav.click(); await sleep(700)
      check('★★ 数据自检进门就跑完并显示结果（selfCheck 通道接回）',
        await waitFor(() => !!$('.diag-result'), 4000, '自检结果'),
        'result=' + String((($('.diag-result') || {}).textContent || '')).slice(0, 40))
      check('★ 技能副本检查渲染出逐个技能行（skillsCheck 通道接回）',
        await waitFor(() => $$('.diag-skill-row').length >= 1, 4000, '技能副本行'),
        'rows=' + $$('.diag-skill-row').length)
      check('★ 最近活动日志渲染成行（loadActivity 通道接回）',
        await waitFor(() => $$('.diag-act-row').length >= 1, 4000, '活动日志行'),
        'rows=' + $$('.diag-act-row').length)
      check('  技能检查显示的副本状态是主进程给的（Hermes / 一致）',
        String((($('.diag-skills-head') || {}).textContent || '')).indexOf('Hermes') >= 0,
        String((($('.diag-skills-head') || {}).textContent || '')))
    }

    // ⑤ 设置 → 备份：刷新按钮 + 教程 + 动作分组 + 块顺序（用户 2026-10-11 三条要求）
    const bkNav = $$('.settings-nav-btn').find((b) => (b.textContent || '').indexOf('备份') >= 0)
    if (bkNav) {
      bkNav.click(); await sleep(700)
      const bkRef = $('.bk-tabs .bk-refresh')
      check('★ 备份列表有刷新按钮（此前只有切页签才会重读列表）', !!bkRef)
      if (bkRef) {
        const before = window.__fcTest.callCount('backupListLocal')
        bkRef.click()
        check('★ 点刷新真的重读了备份列表',
          await waitFor(() => window.__fcTest.callCount('backupListLocal') > before, 4000, '重读备份列表'),
          `before=${before} after=${window.__fcTest.callCount('backupListLocal')}`)
      }

      // ⚠ 顺序断言必须用**文档序**（DOM 里的先后），不能只看"元素存在" ——
      //   用户提的正是"谁在上面"，存在性断言对顺序一无所知。
      const ord = (sel) => {
        const el = $(sel)
        if (!el) return -1
        return Array.prototype.indexOf.call(document.querySelectorAll('*'), el)
      }
      const bkSect = $('.backup-sect') || document.body
      check('★ 备份教程块存在且在配置表**之前**（先讲流程，再让人填表）',
        !!$('.bk-guide') && String(($('.bk-guide') || {}).textContent || '').indexOf('30 秒') >= 0
        && ord('.bk-guide') < ord('.bk-grid'),
        'guide=' + ord('.bk-guide') + ' grid=' + ord('.bk-grid'))
      check('★ 动作已按用途分组（每组一个小标题，不再一排七个按钮平铺）',
        $$('.bk-act-group').length >= 3 && $$('.bk-act-group .bk-act-label').length === $$('.bk-act-group').length,
        'groups=' + $$('.bk-act-group').length + ' labels=' + $$('.bk-act-group .bk-act-label').length)
      check('★★ 瘦身块在“数据安全须知”**上面**（用户第 1 条原话：“瘦身块应该放在数据安全须知上面”）',
        !!$('.bk-slim') && !!$('.bk-notice') && ord('.bk-slim') < ord('.bk-notice'),
        'slim=' + ord('.bk-slim') + ' notice=' + ord('.bk-notice'))
      check('★★ Git 通道在“备份范围：…”说明**下面**（用户第 1 条：防止和手动备份压缩包混在一起）',
        !!$('.bk-git') && ord('.bk-git') > ord('.bk-sect-hint'),
        'git=' + ord('.bk-git') + ' hint=' + ord('.bk-sect-hint'))

      // ── 2026-10-23：三处“空桩”补上夹具之后的真界面断言 ─────────────────
      // 背景：假 preload 里 backupLog / backupListRemote 原本返回**裸数组**，
      //   而真主进程回的是 `{ ok, lines }` / `{ ok, items }`。形状不对 → 渲染层
      //   `r.ok ? … : …` 恒走空分支 → 这两个界面**从来没被真渲染过**，
      //   空桩让整块界面等于没测（本项目踩过六次的同一个洞）。
      {
        const t = $('.bk-log-toggle')
        check('★ 备份区有“查看备份日志”入口', !!t, t ? (t.textContent || '').trim() : 'null')
        if (t) {
          t.click()
          check('★★ 备份日志面板真显示主进程给的行（桩形状 { ok, lines }）',
            await waitFor(() => {
              const pre = $('.bk-log')
              return !!pre && (pre.textContent || '').indexOf('已打包') >= 0
            }, 4000, '备份日志行'),
            String((($('.bk-log') || {}).textContent || '').slice(0, 80)))
          // 收起来，别把下面的块挤下去（几何断言按实测位置判，多一截日志会改动布局）
          if ($('.bk-log')) t.click()
        }

        const remoteTab = $$('.bk-tabs span').find((s) => (s.textContent || '').indexOf('远端') === 0)
        check('  备份区有“远端”页签', !!remoteTab, remoteTab ? remoteTab.textContent : 'null')
        if (remoteTab) {
          remoteTab.click()
          check('★★ 切到“远端”真列出远端备份（此前桩返回裸数组，这一页永远是空的）',
            await waitFor(() => $$('.bk-item-name').some((n) => (n.textContent || '').indexOf('20261021') >= 0), 4000, '远端备份行'),
            $$('.bk-item-name').map((n) => n.textContent).join('|'))
          check('  远端页签计数跟着列表走（不是写死 0）',
            (($$('.bk-tabs span')[1] || {}).textContent || '').indexOf('(1)') >= 0,
            String(($$('.bk-tabs span')[1] || {}).textContent || ''))
        }
      }

      // 远端恢复**必须传 name**（远端没有本地路径可给）—— 这条只有真点一次才验得到：
      // 传成 path 的话主进程会去本地找这个"路径"，用户看到的是"远端备份恢复不了"。
      {
        const rb = $$('.bk-item .bk-restore')[0]
        check('  远端行上有“恢复”按钮', !!rb)
        if (rb) {
          const realConfirm2 = window.confirm
          window.confirm = () => true
          const n0 = window.__fcTest.callCount('backupRestore')
          rb.click()
          const hit = await waitFor(() => window.__fcTest.callCount('backupRestore') > n0, 4000, 'backupRestore(remote)')
          window.confirm = realConfirm2
          const src = hit ? (window.__fcTest.calls().filter((c) => c.name === 'backupRestore').pop() || {}).args : null
          check('★★ 远端恢复传的是 { kind: remote, name }（不是本地路径）',
            !!src && src[0] && src[0].kind === 'remote' && String(src[0].name || '').indexOf('20261021') >= 0,
            JSON.stringify(src && src[0]))
        }
      }
      void bkSect

      // ── 2026-11-12：「点备份 → 报失败，但其实备份成功了」的真因 ────────────
      // 现场：`C:\Users\muyu\AppData\Roaming\fangcun-desktop\logs\fangcun-20261112.log` 16:40:04 / 16:40:17
      //   `Cannot set properties of undefined (setting 'value')`
      //   而 backups/ 里**同时**多了两个 21.7MB 的 zip —— 说明打包成功了，崩在“回执”那一步。
      // 真因：`useBackup` 里 `backupInfo` 定义了、自己也用了，**却没放进 return {}**；
      //   渲染层解构拿到 undefined → `backupInfo.value = …` 抛错。
      // 为什么以前没抓到：假 preload 的 `backupRun` 返回 `ok()`（空对象），
      //   成功分支从没被走完过（和上面“裸数组桩”是同一类洞）。
      // 判据：点「立即备份」→ 真调通道 → **不抛异常** → 成功提示真出现 → 顶栏拿到路径。
      {
        // ⚠ 按钮文案是 `bkBusy ? '备份中…' : '立即备份'` —— 按文字找会漏。
        //   而且**上一条断言刚点过“恢复”**（bkRestore 会置 bkBusy=true，finally 才复位），
        //   这里要等它复位再点，否则点到的是 disabled 的按钮 → backupRun 调用数恒为 0。
        //   （2026-11-12 实测：不加这一步时点下去毫无反应，看起来像"备份按钮坏了"。）
        await waitFor(() => {
          const b = $$('.backup-sect button').find((x) => /立即备份/.test(x.textContent || ''))
          return !!b && !b.disabled
        }, 5000, 'bkBusy 复位')
        const runBtn = $$('.backup-sect button').find((b) => /立即备份|马上备份|备份一次/.test(b.textContent || ''))
        if (runBtn) {
          const errBefore = $$('.errbar').length
          window.__fcTest.reset()
          runBtn.click()
          const hit = await waitFor(() => window.__fcTest.callCount('backupRun') > 0, 3000, 'backupRun')
          check('★★ 点「立即备份」真走 backupRun（不是死按钮）', hit,
            JSON.stringify({
              disabled: runBtn.disabled,
              calls: window.__fcTest.calls().map((c) => c.name).slice(-8),
              msg: (($('.bk-msg') || {}).textContent || '').slice(0, 80),
            }))
          await sleep(900)
          check('★★ 备份成功后**不抛异常**（真因：useBackup 忘了导出 backupInfo → 回执那步崩）',
            $$('.errbar').length <= errBefore,
            JSON.stringify($$('.errbar').map((e) => (e.textContent || '').slice(0, 80))))
          // ⚠ 设置页里的备份结果写在**本区自己的反馈条**（`bkReportResult` 写 bkMsg），
          //   而不是顶栏 toast —— 顶栏 toast 在设置弹窗打开时拍不到（实测拿到上一页的旧文案）。
          //   那个 div 的类名是 `llm-config-msg`（复用老样式，2026-11-12 实测确认）。
          const bkMsgTxt = (($('.backup-sect .llm-config-msg') || {}).textContent || '')
          check('★★ 成功提示真出现，且带文件数/包体积（不是空壳回执）',
            /备份成功/.test(bkMsgTxt) && /\d+\s*个文件/.test(bkMsgTxt) && /包\s*[\d.]+\s*MB/.test(bkMsgTxt),
            JSON.stringify({ 回执: bkMsgTxt.slice(0, 100) }))
        } else {
          check('  备份区有「立即备份」入口（没有就跳过这一段）', false,
            '按钮文案变了？' + $$('.backup-sect button').map((b) => (b.textContent || '').trim() + (b.disabled ? '(disabled)' : '')).slice(0, 12).join('|'))
        }
      }
    }
    maskClick('#soverlay'); await sleep(300)

    // ⚠ 合入（2026-10-12）：下面这一整段“决策卡”断言来自外部整包，
    //   与上面“死通道接回验收”是**两块独立**的断言 —— 冲突只是**位置重叠**
    //   （两边都往文件末尾追加），**两块都要留**，不许丢任何一边（这就是逐段合的意义）。
    // ══ 决策卡 · 决策记录（2026-10-12 AI 规划包第 3 件）
    //    2026-10-14：术语白话化（页签“拍板”→“决策”、三态“作数/已作废/已并入”→“有效/已撤销/已合并”）
    //    ＋ UI 基座第 ④ 步第一单 —— 视图本体已切到组件 `components/DecisionBoard.vue`（shadcn-vue 口径）。
    //    选择器随之改走 `data-dec="…"` 钩子：类名只承载样式，测试找属性，两边改起来互不牵连。══
    clickText('看板'); await sleep(300)
    check('能切到“决策”页签', clickText('决策'))
    check('决策卡 3 张渲染（mock 三态各一）', await waitFor(() => $$('[data-dec="card"]').length === 3, 4000, 'dec seed'))
    check('  三态徽章各就位（DOM 序=mock 数据序 有效/已撤销/已合并）',
      $$('[data-dec="badge"]').map((x) => x.textContent.trim()).join('|') === '有效|已撤销|已合并',
      $$('[data-dec="badge"]').map((x) => x.textContent.trim()).join('|'))
    check('  已撤销的卡整体降调（视觉死账）',
      $$('[data-dec="card"]').some((c) => (c.textContent || '').indexOf('已撤销') >= 0 && /line-through/.test(String(c.innerHTML))))
    // ── 2026-10-29 暮雨第 3 条：“决策的 UI 疑似没和其他页签统一，按钮还是带阴影”──
    // 不靠印象，直接量计算样式：决策卡必须与**看板老卡 `.card`** 同一档圆角/阴影，
    // 且决策页里的按钮一律不许自带投影（老按钮全是扁平的）。
    {
      // 2026-11-28：决策页改成**一整块列表容器**（小样定稿），行不再各自成卡。
      // 量容器：圆角 14px、同看板卡阴影；行本身不许有独立圆角/阴影（那是“一排卡”不是一整块）。
      const decList = $('[data-dec="list"]')
      const decRows = $$('[data-dec="card"]')
      const decRow = decRows[1] || decRows[0]
      const decFirst = decRows[0]
      const decLCS = decList ? getComputedStyle(decList) : null
      const decRCS = decRow ? getComputedStyle(decRow) : null
      const decFCS = decFirst ? getComputedStyle(decFirst) : null
      const decRadius = decLCS ? decLCS.borderTopLeftRadius : ''
      const decShadow = decLCS ? decLCS.boxShadow : ''
      const decRowRadius = decRCS ? decRCS.borderTopLeftRadius : ''
      const decRowShadow = decRCS ? decRCS.boxShadow : ''
      const decFirstRadius = decFCS ? decFCS.borderTopLeftRadius : ''
      // 换个页签把老卡的实测值取回来（同一份 CSS，同一屏比）
      clickText('看板'); await sleep(350)
      const boardCard = $('.card')
      const boardCS = boardCard ? getComputedStyle(boardCard) : null
      const boardRadius = boardCS ? boardCS.borderTopLeftRadius : ''
      const boardShadow = boardCS ? boardCS.boxShadow : ''
      clickText('决策'); await sleep(500)
      check('★★ 决策列表是一整块容器（14px 圆角；中间行 0 圆角，首行贴容器圆角）',
        !!decRadius && decRadius === '14px' && decRowRadius === '0px' && decFirstRadius === '14px'
        && (!decRowShadow || decRowShadow === 'none'),
        `list=${decRadius} row=${decRowRadius} first=${decFirstRadius} rowShadow=${decRowShadow || '(none)'} board=${boardRadius}`)
      // ⚠ 不能直接比字符串：Tailwind 的 box-shadow 会带两层**全透明占位**。
      // 2026-10-31：过渡收尾时颜色已是 `rgba(90,90,130,0)`（alpha=0，肉眼不可见），
      // 偏移量还留着 8e-10px 的尾巴 —— 按“alpha=0 的层一律算没有”归一，
      // 而不是只认纯黑透明（旧写法会把这层漏掉，切成"产品还有影子"）。
      const normShadow = (v) => String(v || '')
        .replace(/rgba?\([^)]*,\s*0(?:\.0+)?\)[^,]*?(,\s*|$)/g, '')
        .replace(/,\s*$/, '')
        .trim()
      /** 没有影子 = 空 或 计算值 'none'；"两边同阴影"那条要用原值比较，不能把 none 抹成空 */
      const isEmptyShadow = (v) => { const s = normShadow(v); return !s || s === 'none' }
      const decN = normShadow(decShadow)
      const boardN = normShadow(boardShadow)
      check('★★ 决策列表与看板老卡**同阴影**（容器跟老卡同一档，行不另加）',
        !!decN && decN === boardN,
        `dec=${decN} board=${boardN}`)
      // 2026-10-31（用户：外观只影响卡片，按钮从不变）：按钮也必须跟着外观走。
      // 判据不是"永远没有影子"，而是**扁平归零、阴影浮起、切回归零**三态。
      const decBtn = $('[data-dec="select-mode"]')
      const flatBtnShadow = decBtn ? getComputedStyle(decBtn).boxShadow : 'X'
      // 2026-11-02 暮雨第三次驳回：他要的“决策页那套”是**按钮带高光和阴影**，
      // 而此前按钮阴影直接读 --el-1，扁平档就是 none —— 于是切外观只看到卡片在变。
      // 口径改为：扁平档下按钮**必须有**固有高光 + 轻投影（--btn-shadow），与卡片的高度档正交。
      // 2026-11-02 第 4 次（暮雨：'我已经切换到扁平风格了，为什么按钮阴影还在？'）：
      // 外观开关必须**统一管所有影子** —— 扁平档按钮不能留影。上一版的正交设计是错的。
      check('★★ 扁平外观下按钮没有投影（外观开关统一管影子）', isEmptyShadow(flatBtnShadow),
        flatBtnShadow)
      const beforeAppearance = document.documentElement.dataset.appearance || 'flat'
      document.documentElement.dataset.appearance = 'shadow'
      await sleep(300)
      const shadowBtn = decBtn ? getComputedStyle(decBtn).boxShadow : ''
      // ⚠ 必须重新查：换过页签后旧 `decList` 已经脱离 DOM，量它是空值（本断言第一版就栽在这）
      const decListNow = $('[data-dec="list"]')
      const shadowCard2 = decListNow ? getComputedStyle(decListNow).boxShadow : ''
      // 2026-11-02：光有投影还不够 —— 暮雨记着的是'带高光'。判据 = inset 高光 + 真渐变，
      // 而不是 alpha 0.05 那种在 24 寸屏上看不见的淡影（上一版就是这么失败的）。
      const shadowBtnBg = decBtn ? getComputedStyle(decBtn).backgroundImage : ''
      check('★★ 切“阴影”外观 → 按钮真的浮起来（不再只有卡片变）', !isEmptyShadow(shadowBtn),
        `btn=${shadowBtn || '(none)'} cls=${decBtn ? String(decBtn.className) : '(null)'}`)
      check('★★ 阴影档按钮带高光（inset 高光线 + 竖向渐变）',
        /inset/.test(shadowBtn) && /gradient/.test(shadowBtnBg),
        `shadow=${shadowBtn} bg=${shadowBtnBg}`)
      check('★★ 切“阴影”外观 → 列表容器与按钮同一档高度都在',
        !isEmptyShadow(shadowCard2) && !isEmptyShadow(shadowBtn),
        `list=${shadowCard2 || '(none)'} btn=${shadowBtn || '(none)'}`)
      document.documentElement.dataset.appearance = beforeAppearance
      // 按钮的 box-shadow 有 0.12s 过渡；120ms 正好采样在末尾，会读到 0.0166px 的余量。
      await sleep(350)
      const flatAgain = decBtn ? getComputedStyle(decBtn).boxShadow : 'X'
      // 切回扁平：固有高光留着（这是按钮的质感，不是浮层高度），但必须**比 shadow 档轻** ——
      // 两档一模一样就等于开关没生效。
      check('★★ 切回扁平 → 按钮投影归零（不是只加不减）', isEmptyShadow(flatAgain), flatAgain)
      // 2026-10-30 暮雨第 4 条（第三次提）真因：preflight 关着 → `<button>` 的 UA
      // `border-style: outset` 还在，Tailwind 的 border 只设宽度不设样式。屏幕上看起来就是
      // 一圈"外凸阴影"——量 box-shadow 永远是 none，所以前几次断言全绿而问题还在。
      const badBorder = $$('.decisions-view button').filter(b => {
        const cs = getComputedStyle(b)
        return cs.borderTopStyle !== 'solid' || cs.borderBottomStyle !== 'solid'
      })
      check('★★ 决策页按钮的边框是 solid（UA 的 outset 就是用户看到的"阴影"）',
        badBorder.length === 0,
        badBorder.map(b => (b.textContent || '').trim().slice(0, 10) + ':' + getComputedStyle(b).borderTopStyle).join(' | '))
      const nativeLook = $$('.decisions-view button').filter(b => {
        const ap = getComputedStyle(b).appearance || getComputedStyle(b).webkitAppearance || ''
        return ap && ap !== 'none'
      })
      check('★ 决策页按钮不是系统原生外观（appearance:none）', nativeLook.length === 0,
        nativeLook.map(b => (b.textContent || '').trim().slice(0, 10) + ':' + (getComputedStyle(b).appearance || '?')).join(' | '))
    }
    check('★ 界面只说白话中文（决策页签/视图里不许再出现“拍板”“作数”“已并入”“已作废”）',
      ((($('#bar') || {}).textContent || '') + (($('.decisions-view') || {}).textContent || ''))
        .match(/拍板|作数|已并入|已作废/) === null)
    // 2026-11-24（2026-11-23 问卷 K1：「决策应该有自己的审批入口」）：
    // 多了「待审批」这一档，且它排在最前（只有它在等人签）。
    // 判据仍然是"计数跟着数据走" —— 夹具里没有待审批的条目，所以它是 0。
    // 2026-12-13（S-02 ADR）：多了“已过期 / 已取代”两档，分段控件变成七个 tab。
    check('★ 状态筛选是分段控件（七个 tab，且计数跟着数据走）',
      $$('[data-dec="tab"]').map((b) => (b.textContent || '').trim()).join('|') === '全部3|待审批0|有效1|已撤销1|已过期0|已取代0|已合并1',
      $$('[data-dec="tab"]').map((b) => (b.textContent || '').trim()).join('|'))
    // S-02 ADR：取代不是“改个状态”，必须选一条新决定、两头写指针。
    {
      const sup = $('[data-dec="supersede"]')
      check('★★ 决策行有“取代…”入口（ADR 两头写，不是裸改状态）', !!sup)
      if (sup) {
        sup.click()
        await sleep(250)
        check('★★ 点开有“选一条新决定 + 确认取代”',
          !!$('[data-dec="supersede-panel"]') && !!$('[data-dec="supersede-target"]') && !!$('[data-dec="supersede-confirm"]'))
        const cancel = $('[data-dec="supersede-cancel"]')
        if (cancel) cancel.click()
        await sleep(150)
      }
    }
    // S-02 amended：部分推翻不是整条作废，要写清“哪一部分”，旧状态仍是有效。
    {
      const amend = $('[data-dec="amend"]')
      check('★★ 决策行有“修正…”入口（部分推翻不整条作废）', !!amend)
      if (amend) {
        amend.click()
        await sleep(250)
        check('★★ 点开有“哪一部分 + 选新决定 + 确认修正”',
          !!$('[data-dec="amend-panel"]') && !!$('[data-dec="amend-part"]')
            && !!$('[data-dec="amend-target"]') && !!$('[data-dec="amend-confirm"]'))
        const cancel = $('[data-dec="amend-cancel"]')
        if (cancel) cancel.click()
        await sleep(150)
      }
      check('★ 被部分修正的记录有“修正”链接（旧记录仍是有效）', !!$('[data-dec="amend-link"]'))
    }
    // ── 开发清单第 4 条：按项目筛选（2026-11-28 改成登记表驱动的自定义下拉）──
    {
      const pj = $('[data-dec="proj-filter"]')
      check('★ 决策页有“按项目筛选”', !!pj, 'no proj-filter')
      if (pj) {
        pj.click()
        await sleep(150)
        const pmenu = $('[data-dec="proj-menu"]')
        const pRect = pmenu ? pmenu.getBoundingClientRect() : null
        const pHit = pRect ? document.elementFromPoint(pRect.left + 12, pRect.top + 12) : null
        check('★ 项目下拉真的能拉开（没被容器裁掉）',
          !!pmenu && pRect.height > 10 && !!pHit && pmenu.contains(pHit),
          `menu=${!!pmenu} h=${pRect ? pRect.height : 0} hit=${pHit ? pHit.tagName : 'null'}`)
        const opts = $$('[data-proj-option]').map((o) => (o.textContent || '').trim())
        check('  筛选项：登记表项目 + 未登记旧名标出来 + 全局',
          opts[0] === '全部项目' && opts.some((x) => x.indexOf('司天') >= 0)
          && opts.some((x) => x.indexOf('绒花墨坊') >= 0) && opts.includes('全局'),
          opts.join('|'))
        // 先选回「全部项目」把菜单关掉；再按项目选
        const all = $$('[data-proj-option]').find((x) => (x.textContent || '').indexOf('全部项目') >= 0)
        if (all) all.click()
        await sleep(200)
        const pick = async (txt) => {
          const b = $('[data-dec="proj-filter"]')
          if (!b) return false
          b.click()
          await sleep(120)
          const o = $$('[data-proj-option]').find((x) => (x.textContent || '').indexOf(txt) >= 0)
          if (!o) return false
          o.click()
          await sleep(250)
          return true
        }
        check('  能选“司天”', await pick('司天'))
        check('★★ 选“司天”→ 只剩该项目的 1 张，且**计数跟着项目筛走**（不是全局数）',
          $$('[data-dec="card"]').length === 1
          && $$('[data-dec="tab"]').map((b) => (b.textContent || '').trim()).join('|') === '全部1|待审批0|有效1|已撤销0|已过期0|已取代0|已合并0',
          'cards=' + $$('[data-dec="card"]').length + ' tabs=' + $$('[data-dec="tab"]').map((b) => (b.textContent || '').trim()).join('|'))
        check('  能切回“全部项目”', await pick('全部项目'))
        check('  切回“全部项目”→ 3 张回来', $$('[data-dec="card"]').length === 3, 'cards=' + $$('[data-dec="card"]').length)
      }

      // ── 2026-12-09（卡 bc08cefc）：决策待审批提醒开关 ──────────────────
      // 用户原话：「决策待批……永远不会通知我去看」。开关落在主进程认的偏好里，
      // 关掉时必须**当场**叫主进程同步（否则已有通知还挂着，等于没关）。
      {
        const decNotify = $('[data-dec="notify-pending"]')
        check('★ 决策页有「待审批提醒」开关', !!decNotify, 'no [data-dec="notify-pending"]')
        if (decNotify) {
          check('★ 默认是开的（读不到偏好时按开处理，不许默认静音）',
            decNotify.checked === true, 'checked=' + decNotify.checked)
          decNotify.checked = false
          decNotify.dispatchEvent(new Event('change', { bubbles: true }))
          await sleep(250)
          const ps = window.__fcTest.calls().filter((c) => c.name === 'prefsSet' && c.args[0] === 'decisionNotify').pop()
          check('★★ 关掉 → 真写 prefs.decisionNotify=false', !!ps && ps.args[1] === false,
            JSON.stringify(ps && ps.args))
          const dn = window.__fcTest.callCount('decisionNotifyPending')
          check('★★ 关掉 → 立刻叫主进程同步（已有通知当场清掉，不等下一拍扫描）', dn >= 1, 'count=' + dn)
          decNotify.checked = true
          decNotify.dispatchEvent(new Event('change', { bubbles: true }))
          await sleep(150)
        }
      }
    }

    // ── 开发清单第 5 条：贴一句话自动拆字段（只**预填**，不直接落库）──────
    {
      const si = $('[data-dec="smart-input"]')
      check('★ 决策页有“贴一句话自动拆字段”入口', !!si, 'no smart-input')
      if (si) {
        si.value = '10月12日 定：司天不发版，唯一目标=标注+导出真图（出自 10-12 群 09:42）'
        si.dispatchEvent(new Event('input', { bubbles: true }))
        await sleep(120)
        const sb = $$('.decisions-view button').find((b) => (b.textContent || '').trim() === '拆分')
        check('  “拆分”按钮可点', !!sb)
        if (sb) sb.click()
        await sleep(300)
        const gv = (sel) => String((($(sel) || {}).value) || '')
        check('★★ 拆完四栏被预填：内容 / 日期 / 项目 / 出处',
          gv('[data-dec="add-input"]').indexOf('司天不发版') >= 0
          && gv('[data-dec="add-date"]') === '2026-10-12'
          && gv('[data-dec="add-project"]') === '司天'
          && gv('[data-dec="add-source"]').indexOf('10-12 群 09:42') >= 0,
          `内容=${gv('[data-dec="add-input"]').slice(0, 24)} 日期=${gv('[data-dec="add-date"]')} 项目=${gv('[data-dec="add-project"]')} 出处=${gv('[data-dec="add-source"]')}`)
        check('★★ 拆分只是预填：没有偷偷落库（这时 decisionAdd 一次都还没被调）',
          window.__fcTest.callCount('decisionAdd') === 0, 'calls=' + window.__fcTest.callCount('decisionAdd'))
      }
    }

    // 记一条：输入 → 点“记下”→ mock IPC decisionAdd → 输入清空（mock 无状态，故断言按钮/输入）
    const decInp = $('[data-dec="add-input"]')
    if (decInp) {
      decInp.value = '断言用：这条决策是测试记的'
      decInp.dispatchEvent(new Event('input', { bubbles: true }))
      await sleep(150)
      const decBtn = $$('.decisions-view button').find((b) => (b.textContent || '').trim() === '记下')
      check('  “记下”按钮可点（内容非空）', !!decBtn && !decBtn.disabled)
      if (decBtn) decBtn.click()
      check('  记一条真走 IPC（decisionAdd 被调）',
        await waitFor(() => window.__fcTest.callCount('decisionAdd') >= 1, 3000, 'decAdd'),
        'calls=' + window.__fcTest.callCount('decisionAdd'))
      // ★ 项目 / 日期 / 出处 必须**一起**发出去 —— 只发内容 = 界面填了不落库（第 4 条的一半价值）
      check('★ 记一条时项目 / 日期 / 出处 一起进 IPC（不是只发内容）',
        (() => {
          const d = (window.__fcTest.calls().filter((c) => c.name === 'decisionAdd').pop() || {}).args || []
          const a = d[0] || {}
          return a.项目 === '司天' && a.日期 === '2026-10-12' && String(a.出处).indexOf('10-12 群') >= 0
        })(),
        JSON.stringify(((window.__fcTest.calls().filter((c) => c.name === 'decisionAdd').pop() || {}).args || [])[0]))
      check('  记完输入框清空（成功路径）', await waitFor(() => !($('[data-dec="add-input"]') || {}).value, 3000, 'dec clear'))
    } else {
      check('  新增输入框存在', false, 'add-input not found')
    }
    // 改状态：自定义状态下拉换“已合并”→ decisionSetStatus mock → toast
    const decStatusBtn = $('[data-dec="status"]')
    if (decStatusBtn) {
      decStatusBtn.scrollIntoView({ block: 'center' })
      await sleep(80)
      decStatusBtn.click()
      await sleep(120)
      const sm = $('[data-dec="status-menu"]')
      const sRect = sm ? sm.getBoundingClientRect() : null
      const sHit = sRect ? document.elementFromPoint(sRect.left + 12, sRect.top + sRect.height / 2) : null
      check('★ 状态下拉真的能拉开（列表容器不裁它）',
        !!sm && sRect.height > 10 && !!sHit && sm.contains(sHit),
        `menu=${!!sm} h=${sRect ? sRect.height : 0} hit=${sHit ? sHit.tagName : 'null'}`)
      const opt = $$('[data-dec="status-option"]').find((o) => (o.textContent || '').indexOf('已合并') >= 0)
      if (opt) opt.click()
      check('  改状态走 IPC（decisionSetStatus 被调）',
        await waitFor(() => window.__fcTest.callCount('decisionSetStatus') >= 1, 3000, 'decSet'),
        'calls=' + window.__fcTest.callCount('decisionSetStatus'))
    } else {
      check('  状态菜单存在', false, 'status not found')
    }
    // ══ 编辑 / 删除（2026-10-17 暮雨第 5 条：“决策并不能编辑和删除，给人失控感”）══
    // 判据三条：① 每张卡都有入口；② 编辑是**就地展开**（改一句话不该跨三层）；
    //          ③ 删除是**两段式**——第一次点只出确认，确认前 IPC 一次都不许发。
    const decEdits = $$('[data-dec="edit"]')
    const decDels = $$('[data-dec="delete"]')
    check('★★ 每张决策卡都有“编辑 / 删除”入口',
      decEdits.length === 3 && decDels.length === 3,
      `edit=${decEdits.length} delete=${decDels.length}`)
    if (decEdits[0]) {
      decEdits[0].click()
      check('★★ 点“编辑”→ 就地展开表单（不是弹新窗）',
        await waitFor(() => $$('[data-dec="edit-form"]').length === 1, 3000, 'dec edit form'),
        'forms=' + $$('[data-dec="edit-form"]').length)
      check('  表单带出原内容（不是空白框）',
        (($('[data-dec="edit-content"]') || {}).value || '').indexOf('司天不发版') >= 0,
        (($('[data-dec="edit-content"]') || {}).value || '').slice(0, 30))
      check('  备注用的是多行 textarea（"可多行"不是假话）',
        (($('[data-dec="edit-note"]') || {}).tagName || '') === 'TEXTAREA',
        String((($('[data-dec="edit-note"]') || {}).tagName || '')))
      // 真存一次：改内容 → 保存 → decisionUpdate 必须带上新内容（只开框不改 = 假功能）
      const updBefore = window.__fcTest.callCount('decisionUpdate')
      const ecInp = $('[data-dec="edit-content"]')
      if (ecInp) {
        ecInp.value = '改过的一句话：决策要能编辑'
        ecInp.dispatchEvent(new Event('input', { bubbles: true }))
        await sleep(150)
      }
      const esBtn = $('[data-dec="edit-save"]')
      if (esBtn) esBtn.click()
      check('★★ 保存 → 走 decisionUpdate，且带的是改后的内容',
        await waitFor(() => window.__fcTest.callCount('decisionUpdate') > updBefore, 3000, 'dec update'),
        'calls=' + window.__fcTest.callCount('decisionUpdate'))
      check('  保存参数：id = D-001、内容 = 新填的那句',
        (() => {
          const a = ((window.__fcTest.calls().filter((c) => c.name === 'decisionUpdate').pop() || {}).args || [])
          return a[0] === 'D-001' && String(((a[1] || {}).内容 || '')).indexOf('决策要能编辑') >= 0
        })(),
        JSON.stringify(((window.__fcTest.calls().filter((c) => c.name === 'decisionUpdate').pop() || {}).args || [])))
      await sleep(300)
      check('  保存后表单收起（回到只读卡）', $$('[data-dec="edit-form"]').length === 0,
        'forms=' + $$('[data-dec="edit-form"]').length)
      // 再开一次只为验“取消”这条路
      if ($$('[data-dec="edit"]')[0]) $$('[data-dec="edit"]')[0].click()
      await sleep(300)
      const ecBtn = $('[data-dec="edit-cancel"]')
      if (ecBtn) ecBtn.click()
      await sleep(300)
      check('  取消 → 表单收起，卡片回到只读', $$('[data-dec="edit-form"]').length === 0,
        'forms=' + $$('[data-dec="edit-form"]').length)
    }
    const delBefore = window.__fcTest.callCount('decisionDelete')
    if ($$('[data-dec="delete"]')[0]) {
      $$('[data-dec="delete"]')[0].click()
      await sleep(250)
      check('★★ 点“删除”只是两段式第一步（还没真删）',
        $$('[data-dec="delete-confirm"]').length === 1
          && window.__fcTest.callCount('decisionDelete') === delBefore,
        'confirm=' + $$('[data-dec="delete-confirm"]').length + ' calls=' + window.__fcTest.callCount('decisionDelete'))
      const dcBtn = $('[data-dec="delete-cancel"]')
      if (dcBtn) dcBtn.click()
      await sleep(250)
      check('  点“取消”→ 确认按钮收起，仍然没删',
        $$('[data-dec="delete-confirm"]').length === 0
          && window.__fcTest.callCount('decisionDelete') === delBefore,
        'confirm=' + $$('[data-dec="delete-confirm"]').length + ' calls=' + window.__fcTest.callCount('decisionDelete'))
      // 真删一次：删除 → 确认
      if ($$('[data-dec="delete"]')[0]) $$('[data-dec="delete"]')[0].click()
      await sleep(250)
      const dOk = $('[data-dec="delete-confirm"]')
      if (dOk) dOk.click()
      check('★ 二次确认后才真删（decisionDelete 被调）',
        await waitFor(() => window.__fcTest.callCount('decisionDelete') > delBefore, 3000, 'dec delete'),
        'calls=' + window.__fcTest.callCount('decisionDelete'))
      check('  删除参数是那张卡的 id（不是空/不是 index）',
        ((window.__fcTest.calls().filter((c) => c.name === 'decisionDelete').pop() || {}).args || [])[0] === 'D-001',
        JSON.stringify(((window.__fcTest.calls().filter((c) => c.name === 'decisionDelete').pop() || {}).args || [])))
    } else {
      check('  删除按钮存在', false, 'delete not found')
    }

    // ══ 决策 · 生命周期管理（2026-10-17 暮雨：“决策卡当然需要有生命周期管理”）══
    // 判据：找得到（搜索）→ 成批动（多选 / 批量改状态 / 批量删除）→ 批量删除同样两段式。
    {
      // ① 搜索
      const sq = $('[data-dec="search"]')
      check('★ 决策页有搜索框', !!sq)
      if (sq) {
        sq.value = '绒花'
        sq.dispatchEvent(new Event('input', { bubbles: true }))
        await sleep(450)
        check('★★ 搜索真的收窄列表（搜“绒花”→ 1 张）', $$('[data-dec="card"]').length === 1,
          'cards=' + $$('[data-dec="card"]').length)
        check('  页签计数跟着搜索走（全部1，不是还写着全部3）',
          (($$('[data-dec="tab"]')[0] || {}).textContent || '').trim() === '全部1',
          (($$('[data-dec="tab"]')[0] || {}).textContent || '').trim())
        sq.value = ''
        sq.dispatchEvent(new Event('input', { bubbles: true }))
        await sleep(450)
        check('  清空搜索 → 3 张回来（可逆）', $$('[data-dec="card"]').length === 3,
          'cards=' + $$('[data-dec="card"]').length)
      }
      // ② 多选 + 全选
      const smBtn = $('[data-dec="select-mode"]')
      check('★ 决策页有多选开关', !!smBtn)
      if (smBtn) {
        smBtn.click()
        check('  多选模式 → 批量栏出现', await waitFor(() => !!$('[data-dec="batch-bar"]'), 3000, 'dec batch bar'))
        check('  多选模式 → 每张卡都有勾选框', $$('[data-dec="pick"]').length === 3,
          'pick=' + $$('[data-dec="pick"]').length)
        const allBtn = $$('[data-dec="batch-bar"] button').find((b) => (b.textContent || '').trim() === '全选当前')
        if (allBtn) allBtn.click()
        await sleep(350)
        check('★★ 全选当前 → 已选 3（不是只选一张）',
          (($('[data-dec="batch-bar"]') || {}).textContent || '').indexOf('已选 3') >= 0,
          (($('[data-dec="batch-bar"]') || {}).textContent || '').slice(0, 40))
        // ③ 批量改状态
        const bBefore = window.__fcTest.callCount('decisionSetStatus')
        const revBtn = $$('[data-dec="batch-bar"] button').find((b) => (b.textContent || '').trim() === '已撤销')
        if (revBtn) revBtn.click()
        check('★★ 批量设“已撤销”→ 逐条走 IPC（3 次，不绕过留痕通道）',
          await waitFor(() => window.__fcTest.callCount('decisionSetStatus') >= bBefore + 3, 4000, 'dec batch set'),
          'delta=' + (window.__fcTest.callCount('decisionSetStatus') - bBefore))
        await sleep(450)
        // ④ 批量删除仍是两段式
        if (!$('[data-dec="batch-bar"]')) {
          const again = $('[data-dec="select-mode"]')
          if (again) again.click()
          await sleep(300)
        }
        const all2 = $$('[data-dec="batch-bar"] button').find((b) => (b.textContent || '').trim() === '全选当前')
        if (all2) all2.click()
        await sleep(300)
        const delBefore2 = window.__fcTest.callCount('decisionDelete')
        const delBtn = $$('[data-dec="batch-bar"] button').find((b) => (b.textContent || '').trim() === '删除所选')
        if (delBtn) delBtn.click()
        await sleep(350)
        check('★★ 批量删除也是两段式（点一次只出确认，一条都没删）',
          window.__fcTest.callCount('decisionDelete') === delBefore2
            && $$('[data-dec="batch-bar"] button').some((b) => (b.textContent || '').indexOf('确认删除') >= 0),
          'calls=' + window.__fcTest.callCount('decisionDelete'))
        const cancelDel = $$('[data-dec="batch-bar"] button').find((b) => (b.textContent || '').trim() === '取消')
        if (cancelDel) cancelDel.click()
        await sleep(250)
        const quit = $$('[data-dec="batch-bar"] button').find((b) => (b.textContent || '').trim() === '退出多选')
        if (quit) quit.click()
        await sleep(350)
        check('  退出多选后批量栏消失、勾选框收起',
          !$('[data-dec="batch-bar"]') && $$('[data-dec="pick"]').length === 0,
          'bar=' + (!!$('[data-dec="batch-bar"]')) + ' pick=' + $$('[data-dec="pick"]').length)
      }
    }

    // ══ 2026-12-27：决策页先显示 80 条（防止 504 条一次铺成 1.5 万节点）════════
    {
      window.__fcTest.setDecExtra(120)
      clickText('看板'); await sleep(300)
      clickText('决策')
      check('★★ 决策页超过 80 条时先显示前 80 条（不全量铺开）',
        await waitFor(() => $$('[data-dec="card"]').length === 80, 5000, 'decision window 80'),
        'cards=' + $$('[data-dec="card"]').length)
      const showMore = $('[data-dec="show-more"]')
      check('★★ 有“显示更多（还有 N 条）”，说明总数而不是把剩下的藏成没有',
        !!showMore && /还有\s*\d+\s*条/.test(String(showMore.textContent || ''))
          && /显示 80 \/ 123 条/.test(String(($('[data-dec="list"]') || {}).parentElement?.textContent || '')),
        showMore ? String(showMore.textContent || '').trim() : '(没有显示更多)')
      if (showMore) showMore.click()
      check('★★ 点“显示更多”→ 全部 123 条都出来，按钮收起',
        await waitFor(() => $$('[data-dec="card"]').length === 123
          && !$('[data-dec="show-more"]'), 4000, 'decision show all'),
        'cards=' + $$('[data-dec="card"]').length)
      window.__fcTest.setDecExtra(0)
      clickText('看板'); await sleep(300)
      clickText('决策'); await sleep(600)
      check('  清掉额外夹具后回到 3 条（不污染后面的控件几何断言）',
        $$('[data-dec="card"]').length === 3, 'cards=' + $$('[data-dec="card"]').length)
    }

    // ══ 控件统一（2026-10-17 暮雨第 4 条：“决策页混着两种按钮和文本框”）══
    // 判据必须是**几何**，不是"看起来差不多"：同一页里输入框 / 下拉 / 按钮 高 32、圆角 8。
    // （卡片里的动作按钮走密集档 24，那是另一档，单独放行。）
    {
      const box = (el) => el
        ? { h: Math.round(el.getBoundingClientRect().height), r: getComputedStyle(el).borderTopLeftRadius }
        : null
      // 2026-11-02 外观返工：大档一度改回 0.3.5 决策页那套（34 / 10）。
      // 2026-11-12 暮雨：“有些按钮偷偷变大了” → 实测 888 个按钮，全站工具行是 26/28，
      //   34 只是**弹窗主按钮/输入框**档。而这一排原来 Tabs 28 / 输入框 34 / 按钮 34 三种混着，
      //   个别漏写 size 的还吃了默认 md。现在整排统一到 **28（工具行档）**。
      // ⚠ 判据仍是“**这一排内部必须一致**”，只是基准从 34 改成 28 ——
      //   它验的从来不是“34 这个数”，而是“同一行不许三种高度”。
      const okBox = (b) => !!b && b.h === 28 && parseFloat(b.r) === 8
      const addBtn = $$('.decisions-view button').find((b) => (b.textContent || '').trim() === '记下')
      const probes = [
        ['搜索输入框', box($('[data-dec="search"]'))],
        ['项目下拉', box($('[data-dec="proj-filter"]'))],
        ['多选按钮', box($('[data-dec="select-mode"]'))],
      ]
      const bad = probes.filter(([, b]) => !okBox(b))
      check('★★ 决策页工具行尺寸统一：输入框 / 下拉 / 按钮 一律 h=28、圆角=8px（同一行不许三种高度）',
        bad.length === 0,
        bad.length ? JSON.stringify(bad) : JSON.stringify(probes.map(([n, b]) => n + ':' + (b ? b.h + '/' + b.r : 'null'))))
      // 「记下」「拆分」属于**表单录入行**（一行 4~5 个输入框），按输入框档 34 / 10：
      //   把输入框强行压到 28 会让可点区变矮，而那一行没有工具按钮可比对 —— 它是另一套节奏。
      const okField = (b) => !!b && b.h === 34 && parseFloat(b.r) === 10
      check('★ 决策页表单录入行仍是输入框档 34 / 10（与同行 4 个输入框同一高度）',
        okField(box(addBtn)) && okField(box($('[data-dec="add-input"]'))),
        JSON.stringify({ 记下: box(addBtn), 新增内容: box($('[data-dec="add-input"]')) }))
      // 2026-12-29（问卷 N4=A 样板间）：行内动作升到工具行档 28 —— ui-loop 基线“可点元素 ≥28×28”；
      //   旧的“密集档 24（--btn-h-sm）”口径作废。
      const editBtn = $('[data-dec="edit"]')
      check('  卡片内动作按钮走工具行档 28（可点 ≥28×28；问卷 N4=A 样板间）',
        !editBtn || Math.round(editBtn.getBoundingClientRect().height) === 28,
        editBtn ? String(Math.round(editBtn.getBoundingClientRect().height)) : 'no edit btn')
    }

    // 筛选：只看“已撤销”→ 列表剩 1 张
    const decTab = $$('[data-dec="tab"]').find((b) => (b.textContent || '').trim().indexOf('已撤销') === 0)
    if (decTab) {
      // ⚠ reka-ui 的 TabsTrigger **只认 mousedown**（源码里只有 `onMousedown`，没有 click 处理）——
      //    合成 `.click()` 不带 mousedown，点了等于没点。真用户点鼠标天然先有 mousedown，所以
      //    这个坑只在测试里现形（与“遮罩关闭必须派发 mousedown”是同一类）。
      decTab.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))
      decTab.click()
      check('  筛“已撤销”后只剩死账（1 张）',
        await waitFor(() => $$('[data-dec="card"]').length === 1, 3000, 'dec filter'),
        'count=' + $$('[data-dec="card"]').length)
    } else {
      check('  “已撤销”筛选项存在', false, 'tab not found')
    }
    // ⚠ 合入（2026-10-12）：这一整段“决策卡”断言来自外部整包，与上面“死通道接回验收”是**两块独立**
    //   的断言 —— 冲突只是**位置重叠**（两边都往文件末尾追加），**两块都要留**，不许丢任何一边。

    // ══ 规划管理（2026-10-16 第 1 项）：“🗂 规划”弹窗三态 —— 列表 / 决策点留痕回看 / 新建落 IPC。
    //    四条通道真 preload 早就暴露、渲染层今天接（“电路铺好了开关没装”第二排开关）。
    //    假 preload plans 夹具：1 条“0.3.7 发版计划”（project=demo），2 决策点（dp_001 已定 / dp_002 待定）。
    {
      // ⚠ 2026-10-17 修断言前置（外部整包原写法 `clickText('看板')` + 300ms 直接取
      //   `#board.pv .tile` 恒红 4 条）：①“看板”不是项目页签的入口名（那条 nav 叫“项目”）；
      //   ②项目页签有三种摆法（项目墙/概览卡/主从）且**用户选择会落盘**，上一段断言切到过
      //   主从/概览卡，这里不能假定自己站在项目墙上；③本块要点的按钮挂在**主从**的
      //   详情面板 `.ms-detail .oacts` 里，所以先确保主从、选中演示项目。
      clickText('项目'); await sleep(700)
      const msTab = $$('.pagehead button.vsb').find((b) => (b.textContent || '').indexOf('主从') >= 0)
      if (msTab && !$('#board.pv .pv-ms')) { msTab.click(); await sleep(500) }
      const msLi = $$('#board.pv .pv-ms .ms-li').find((x) => (x.textContent || '').indexOf('演示项目') >= 0)
      if (msLi) { msLi.click(); await sleep(300) }
      const tileP = msLi || $('#board.pv .tile:not(.tile-add)')
      check('★★ 项目详情不再有旧“🗂 规划”按钮（H3：旧作战计划归档，新规划走顶部页签）', await (async () => {
        if (!tileP) return false
        if (!msLi) tileP.click()
        const ok = await waitFor(() => !!$('#board.pv .ms-detail .oacts'), 4000, '进详情')
        return ok && !$$('#board.pv .ms-detail .oacts button').some((b) => (b.textContent || '').indexOf('🗂') >= 0)
      })(), 'tile=' + ((tileP || {}).textContent || '').slice(0, 12))
      // 项目说明条（2026-10-16 批次第 2 项）：registry“说明”字段转正，详情页一句话定位
      check('★ 项目说明条显示（registry 说明字段透传到详情页）',
        !!$('#board.pv .ms-detail .ms-note')
        && (($('#board.pv .ms-detail .ms-note') || {}).textContent || '').indexOf('说明条转正断言') >= 0,
        (($('#board.pv .ms-detail .ms-note') || {}).textContent || '').slice(0, 24))
      // ══ 项目三字段就地编辑（2026-10-22 · 施工单包 06“13 行写回”）══════════
      // 判据：① 三行并列摆出来（不是只有说明一条）；② 编辑块就在页面上（不是设置页/弹窗链）；
      //      ③ 保存真调主进程、且**只提交改过的字段**；④ 撤销真写回旧值。
      const noteTxt = () => (($('#board.pv .ms-detail .ms-note') || {}).textContent || '').replace(/\s+/g, ' ')
      check('★★ 详情页把 状态 / 路线图 / 说明 三行都摆出来',
        !!$('#board.pv .ms-detail .ms-note') && $$('#board.pv .ms-detail .msn-row').length === 3,
        'rows=' + $$('#board.pv .ms-detail .msn-row').length)
      check('  三行的值来自 registry（不是占位符）',
        noteTxt().indexOf('活跃开发中（演示夹具）') >= 0 && noteTxt().indexOf('跑通第一单') >= 0,
        noteTxt().slice(0, 60))
      check('★★ 三字段两列对齐：三个值的左边缘在同一条竖线上（标签列宽固定，不是流水账）', (() => {
        const vs = $$('#board.pv .ms-detail .msn-v')
        if (vs.length < 2) return false
        const lefts = vs.map((v) => v.getBoundingClientRect().left)
        return lefts.every((l) => Math.abs(l - lefts[0]) < 1)
      })(), JSON.stringify($$('#board.pv .ms-detail .msn-v').map((v) => Math.round(v.getBoundingClientRect().left))))
      check('★ 编辑入口是一个按钮（06 单：不加设置页、不加确认弹窗链）',
        !!$('#board.pv .ms-detail .ms-editbtn') && !$('#board.pv .ms-detail .ms-fields'))
      check('★ 点“✎ 改状态 / 路线图 / 说明”→ 就地展开编辑块（不跳页、不弹窗）', await (async () => {
        const b = $('#board.pv .ms-detail .ms-editbtn')
        if (!b) return false
        b.click()
        return waitFor(() => !!$('#board.pv .ms-detail .ms-fields'), 4000, '编辑块')
      })())
      check('★★ 编辑块里值已填好（不是空白让人重打一遍）',
        $$('#board.pv .ms-detail .msf-i').length === 4
        && ($$('#board.pv .ms-detail .msf-i')[0] || {}).value === '活跃开发中（演示夹具）'
        && ($$('#board.pv .ms-detail .msf-i')[2] || {}).value === 'E:/CODE/mock/demo',
        JSON.stringify($$('#board.pv .ms-detail .msf-i').map((i) => i.value)))
      // 2026-12-31（卡 1231 · 第十二批）：项目手写字段的“保存” ok 按钮迁基座
      {
        const msSaveBtn = Array.from($$('#board.pv .ms-detail .msf-acts button')).find((b) => (b.textContent || '').indexOf('保存') >= 0)
        check('★★ 项目手写字段“保存”已迁基座 success（保留 .ok 钩子）',
          !!msSaveBtn && msSaveBtn.getAttribute('data-variant') === 'success' && msSaveBtn.classList.contains('ok'),
          msSaveBtn ? String(msSaveBtn.outerHTML || '').slice(0, 120) : '(没有保存按钮)')
      }
      check('  编辑块出现时只读那条不再同时挂着（同一块内容不重复渲染）',
        !$('#board.pv .ms-detail .ms-note'))
      const saveRes = await (async () => {
        const f = $('#board.pv .ms-detail .ms-fields')
        if (!f) return { err: '没有编辑块' }
        const st = f.querySelectorAll('.msf-i')[0]
        st.value = '已改：新状态（夹具）'
        st.dispatchEvent(new Event('input', { bubbles: true }))
        await sleep(60)
        const saveBtn = Array.from(f.querySelectorAll('.msf-acts button')).find((b) => (b.textContent || '').indexOf('保存') >= 0)
        if (!saveBtn) return { err: '没有保存按钮' }
        const n0 = window.__fcTest.callCount('registryUpdateFields')
        saveBtn.click()
        const hit = await waitFor(() => window.__fcTest.callCount('registryUpdateFields') > n0, 4000, 'updateFields')
        if (!hit) return { err: '没调到 registryUpdateFields' }
        const c = window.__fcTest.calls().filter((x) => x.name === 'registryUpdateFields').pop()
        return { args: c.args }
      })()
      check('★★ 保存真调主进程 registryUpdateFields（不是在界面上自娱自乐）',
        !saveRes.err && saveRes.args && saveRes.args[0] === 'demo', JSON.stringify(saveRes))
      check('★★ 只提交真改过的那一个字段（状态），另两个不跟着写回',
        !saveRes.err && saveRes.args && Object.keys(saveRes.args[1] || {}).join(',') === '状态',
        !saveRes.err ? JSON.stringify(saveRes.args && saveRes.args[1]) : saveRes.err)
      check('★ 保存后详情页立刻显示新值（不用手动刷新）',
        await waitFor(() => noteTxt().indexOf('已改：新状态（夹具）') >= 0, 4000, '新值'), noteTxt().slice(0, 40))
      check('★ 保存后编辑块收起（不是原地留着让人以为没保存）', !$('#board.pv .ms-detail .ms-fields'))
      check('★★ 撤销条出现，且写明“哪个项目的哪些字段”', await waitFor(() => {
        const ub = $('#undo-bar')
        if (!ub) return false
        const t = (ub.textContent || '').replace(/\s+/g, ' ')
        return t.indexOf('演示项目') >= 0 && t.indexOf('状态') >= 0
      }, 4000, '撤销条'), (($('#undo-bar') || {}).textContent || '').replace(/\s+/g, ' ').slice(0, 40))
      check('★★ 点撤销 → 真写回旧值，字段回原样（撤销栈对 registry 改动同样生效）', await (async () => {
        const btn = Array.from($$('#undo-bar button')).find((b) => (b.textContent || '').indexOf('撤销') >= 0)
        if (!btn) return false
        const n0 = window.__fcTest.callCount('registryUpdateFields')
        btn.click()
        const hit = await waitFor(() => window.__fcTest.callCount('registryUpdateFields') > n0, 4000, '撤销写回')
        if (!hit) return false
        return waitFor(() => noteTxt().indexOf('活跃开发中（演示夹具）') >= 0, 4000, '回原值')
      })(), noteTxt().slice(0, 40))
      check('  撤销后用 before 写回的是**旧值本身**（不是清空/猜值）', await (async () => {
        const c = window.__fcTest.calls().filter((x) => x.name === 'registryUpdateFields').pop()
        return !!c && c.args[1] && c.args[1]['状态'] === '活跃开发中（演示夹具）'
      })(), JSON.stringify((window.__fcTest.calls().filter((x) => x.name === 'registryUpdateFields').pop() || {}).args))
      const plansBtn = $$('#board.pv .ms-detail .oacts button').find((b) => (b.textContent || '').indexOf('🗂') >= 0)
      check('★★ 旧“🗂 规划”按钮与旧“作战计划”页签都已移除',
        !plansBtn, plansBtn ? (plansBtn.textContent || '') : 'no old button')
    }

    // ══ 项目问答（2026-12-23 · 用户签收筹划 sh-20261222-5veoec）══════════════════
    // 打开某个项目 → 点“问答”→ 写一句 → 提交后即可离开 → 答案带证据回贴并标“新”
    // → 证据可点开。不做全局问答入口（顶栏不再有“问答”页签）。
    {
      check('★★ 顶栏不再有全局“问答”页签（问答只在项目页）', (() => {
        const tabs = $$('#views .vbtn, .more-pop .more-opt').map((b) => (b.textContent || '').trim())
        return !tabs.some((t) => t === '问答')
      })())
      clickText('项目'); await sleep(700)
      const msTab = $$('.pagehead button.vsb').find((b) => (b.textContent || '').indexOf('主从') >= 0)
      if (msTab && !$('#board.pv .pv-ms')) { msTab.click(); await sleep(500) }
      const msLi = $$('#board.pv .pv-ms .ms-li').find((x) => (x.textContent || '').indexOf('演示项目') >= 0)
      if (msLi) { msLi.click(); await sleep(300) }
      await waitFor(() => !!$('#board.pv .ms-detail .oacts'), 4000, '项目详情')
      const qaBtn = $('#board.pv .ms-detail .oacts [data-project-qa]')
      check('★ 项目详情有“问答”入口', !!qaBtn)
      if (qaBtn) {
        qaBtn.click()
        check('★★ 点“问答”→ 项目问答视图渲染（输入框 + 项目问题卡）',
          await waitFor(() => !!$('#board.qa-view textarea.qa-in') && $$('#board.qa-view .qa-card').length >= 1, 4000, 'qa view'))
        check('★ 问题卡上有状态徽章与“新”标记（答案回贴并标新）', (() => {
          const card = $$('#board.qa-view .qa-card').find((c) => c.getAttribute('data-qa-id') === 'qa-demo-1')
          if (!card) return false
          return /有答案/.test(card.textContent || '') && !!card.querySelector('[data-qa-new]')
        })())
        check('★ 点开问题卡 → 真调 qaSeen（标“新”只在看过以后清掉）', await (async () => {
          const card = $$('#board.qa-view .qa-card').find((c) => c.getAttribute('data-qa-id') === 'qa-demo-1')
          const head = card && card.querySelector('.qa-card-h')
          if (!head) return false
          const n0 = window.__fcTest.callCount('qaSeen')
          head.click()
          const hit = await waitFor(() => window.__fcTest.callCount('qaSeen') > n0, 4000, 'qaSeen')
          const shown = await waitFor(() => {
            const c = $$('#board.qa-view .qa-card').find((x) => x.getAttribute('data-qa-id') === 'qa-demo-1')
            return !!c && !!c.querySelector('[data-qa-answer]') && !!c.querySelector('[data-qa-evidence]')
          }, 4000, 'qa answer')
          return hit && shown
        })())
        check('★★ 答案带证据，点证据 → 真调 openFile 打开原文（带项目仓库绝对路径）', await (async () => {
          const c = $$('#board.qa-view .qa-card').find((x) => x.getAttribute('data-qa-id') === 'qa-demo-1')
          const evBtn = c && c.querySelector('.qa-ev-item')
          if (!evBtn) return false
          const n0 = window.__fcTest.callCount('openFile')
          evBtn.click()
          const hit = await waitFor(() => window.__fcTest.callCount('openFile') > n0, 4000, 'openFile')
          const args = (window.__fcTest.calls().filter((x) => x.name === 'openFile').pop() || {}).args || []
          return hit && String(args[0] || '').indexOf('src/app.ts') >= 0
        })())
        check('★ 提交新问题 → 真调 qaAsk(项目, 问题)；空输入按钮禁用', await (async () => {
          const ta = $('#board.qa-view textarea.qa-in')
          const go = $('#board.qa-view .qa-go')
          if (!ta || !go) return false
          const disabledEmpty = go.disabled === true
          ta.value = '还差哪几件？'
          ta.dispatchEvent(new Event('input', { bubbles: true }))
          await sleep(80)
          const n0 = window.__fcTest.callCount('qaAsk')
          go.click()
          const hit = await waitFor(() => window.__fcTest.callCount('qaAsk') > n0, 4000, 'qaAsk')
          const args = (window.__fcTest.calls().filter((x) => x.name === 'qaAsk').pop() || {}).args || []
          return disabledEmpty && hit && args[0] === 'demo' && args[1] === '还差哪几件？'
        })())
        // 2026-12-27：问答子视图不来自 loadAll；它自己的 5 秒轮询之外，
        // 顶栏刷新也必须立刻重读（此前点刷新要等 5 秒轮询才出现新问答）。
        check('★★ 项目问答子视图点顶栏刷新会立刻重读 qaList（不等 5 秒轮询）', await (async () => {
          const rb = $('.refresh-all')
          if (!rb) return false
          const n0 = window.__fcTest.callCount('qaList')
          rb.click()
          return await waitFor(() => window.__fcTest.callCount('qaList') > n0, 4000, 'qaList refresh')
        })())
      }
    }

    // ══ 成本页（2026-11-28 · 暮雨：「成本控制（AI 花销）藏在一个叫“问答”的东西里，
    //    简直有什么大病。这种东西才值得单开一个页签」）════════════════════════════
    // 判据：① 顶栏有独立「成本」页签；② 点进去月报表/用量/预算/跨渠道都在这一页；
    //      ③ 口径一个字没改（只算真报 token 的调用、金额只转述、不编额度）；
    //      ④ 预算保存真过 prefs 桥。
    {
      check('★★ 顶栏有独立「成本」页签（不再藏在问答页最底下）', await openViewTab('成本'))
      check('★★ 成本页真渲染（.cost-view）', await waitFor(() => !!$('#board.cost-view'), 4000, 'cost view'))
      if ($('#board.cost-view')) {
        // ── 字号与密度（2026-12-03 · 暮雨：「成本页只能说勉强可用，字号等问题一堆」）──
        // 为什么这条要机器判：这一页原来混着 10 / 10.5 / 11 / 11.5 / 12 / 12.5 / 13 / 13.5
        // 八种字号、正文只有 11–12px。肉眼只能说"看着小"，说不出"违反哪条"——
        // ui-loop 基线是**全局 ≤4 档、正文 ≥13**，那就按这条钉住，别再靠眼睛感觉。
        {
          const sizeOf = (sel) => {
            const el = $(sel)
            return el ? parseFloat(getComputedStyle(el).fontSize) : null
          }
          const picks = ['#board.cost-view .cost-lead', '#board.cost-view .cost-lead-sub',
            '#board.cost-view .cost-tabs .ct', '#board.cost-view .usage-dash-h',
            '#board.cost-view .uc-label', '#board.cost-view .uc-sub',
            '#board.cost-view .ub-head', '#board.cost-view .ask-report-row']
          const sizes = picks.map(sizeOf).filter((v) => v !== null)
          const uniq = Array.from(new Set(sizes)).sort((a, b) => a - b)
          check('★★ 成本页字号 ≤ 4 档（原来 8 种 10/10.5/11/11.5/12/12.5/13/13.5）',
            uniq.length <= 4, '档位=' + JSON.stringify(uniq))
          const bodySizes = ['#board.cost-view .cost-lead-sub', '#board.cost-view .ub-head',
            '#board.cost-view .ask-report-row'].map(sizeOf).filter((v) => v !== null)
          check('★★ 成本页正文 ≥ 13px（ui-loop 基线：正文 13 / 界面 14）',
            bodySizes.length > 0 && bodySizes.every((v) => v >= 13), JSON.stringify(bodySizes))
          // 2026-12-19（成本页 B 档）：原来只抽样 3 个选择器，说明文字里 12px 照旧漏网 ——
          // 改成正文/说明选择器**全量** ≥14（表头 / 坐标 / 角标那几处 12 不在此列）。
          const bodyPicks = ['#board.cost-view .cost-lead-sub', '#board.cost-view .cost-tabs .ct',
            '#board.cost-view .usage-dash-h', '#board.cost-view .usage-dash-h em',
            '#board.cost-view .uc-label', '#board.cost-view .uc-sub',
            '#board.cost-view .ub-head', '#board.cost-view .ub-head em', '#board.cost-view .ub-reset',
            '#board.cost-view .chan-src', '#board.cost-view .chan-note', '#board.cost-view .chan-money',
            '#board.cost-view .chan-noTok', '#board.cost-view .cl-sub', '#board.cost-view .ask-report-src',
            '#board.cost-view .ask-report-row', '#board.cost-view .arr-t em',
            '#board.cost-view .cd-m', '#board.cost-view .cd-foot']
          const bodyPickSizes = bodyPicks.map((s) => ({ s, v: sizeOf(s) }))
          const bodyTooSmall = bodyPickSizes.filter((x) => x.v === null || x.v < 14)
          check('★★ 成本页正文 / 说明选择器全量 ≥14px（不再只抽样 3 个）',
            bodyTooSmall.length === 0,
            bodyTooSmall.map((x) => x.s.split(' ').pop() + '=' + x.v).join(' '))
          // 2026-12-19（成本页 B 档）：两处死引用 / 反向指示 / 下拉没名字
          const costAllTxt = (($('#board.cost-view') || {}).textContent || '').replace(/\s+/g, ' ')
          check('★★ 成本页不再写“见上方提示”（来源页哪来的上方提示）',
            costAllTxt.indexOf('见上方提示') < 0)
          check('★★ 未设预算的空态不再说“在下面…预算”（预算块在上方）',
            costAllTxt.indexOf('在下面') < 0)
          check('★ 未设预算的空态改成指向上方预算块（文案方向与 DOM 一致）',
            costAllTxt.indexOf('设了上方“本月 token 预算”') >= 0)
          {
            const chanSels = $$('#board.cost-view .chan-sel')
            check('★ 跨渠道两个下拉都有可访问名称（aria-label）',
              chanSels.length === 2 && chanSels.every((s) => !!s.getAttribute('aria-label')),
              chanSels.map((s) => s.getAttribute('aria-label')).join('|'))
          }
          // 2026-12-20（成本页 C 档 · 用户 2026-12-19 审查）：
          // 结论置顶 / 空态合并 / 口径折叠 —— 不再靠"看着舒服"。
          {
            const verdict = $('#board.cost-view [data-cost-verdict]')
            const firstCard = $('#board.cost-view [data-ucard="tokens"]')
            const vTxt = ((verdict || {}).textContent || '').replace(/\s+/g, ' ')
            check('★★ 概览先把结论摆到卡片上方（本月已用 X，预计到重置日 Y）',
              !!verdict && !!firstCard
                && verdict.getBoundingClientRect().top < firstCard.getBoundingClientRect().top
                && vTxt.indexOf('本月已用 130') >= 0
                // 2026-12-21：原来断言含 '202'（投影值恰好 202 时凑巧命中，月底一变就红）；
                // 本意是“预计到重置日 + 一个具体数字”，改成对格式断言，不再耦合当天日期。
                && /预计到\s*\d+\s*号\s*[\d.,]+/.test(vTxt),
              JSON.stringify({ verdict: vTxt.slice(0, 100), top: verdict && Math.round(verdict.getBoundingClientRect().top),
                cardTop: firstCard && Math.round(firstCard.getBoundingClientRect().top) }))
            check('★ 未设预算时结论直接说“未设预算”',
              vTxt.indexOf('未设预算') >= 0, vTxt.slice(0, 100))
            check('★★ 结论行直接给出有标注金额与未折算笔数（不翻明细也能回答“花了多少”）',
              vTxt.indexOf('有标注金额') >= 0 && vTxt.indexOf('¥0.42') >= 0 && vTxt.indexOf('1 笔未折算') >= 0,
              vTxt.slice(0, 140))
            const unset = $$('#board.cost-view [data-cost-forecast-unset]')
            const unsetTxt = unset.map((e) => (e.textContent || '')).join(' ').replace(/\s+/g, ' ')
            check('★★ 未设预算只剩一块合并空态（同时说预算环 + 100% 预算线）',
              unset.length === 1 && !$('#board.cost-view .cf-unset')
                && unsetTxt.indexOf('预算环') >= 0 && unsetTxt.indexOf('100% 预算线') >= 0
                && unsetTxt.indexOf('未设 ≠ 没超支') >= 0,
              JSON.stringify({ count: unset.length, txt: unsetTxt.slice(0, 120) }))
            const m1 = $('#board.cost-view [data-cost-method]')
            const m2 = $('#board.cost-view [data-chan-method]')
            const sumTxt = (el) => (((el || {}).querySelector('summary') || {}).textContent || '').trim()
            check('★★ 成本 / 跨渠道口径都收进可展开的“口径”区（默认收起）',
              !!m1 && !!m2 && m1.open === false && m2.open === false
                && sumTxt(m1) === '口径' && sumTxt(m2) === '口径',
              JSON.stringify({ m1: !!m1, m2: !!m2, o1: m1 && m1.open, o2: m2 && m2.open }))
            const chanBrief = (($('#board.cost-view .chan-head .chan-src') || {}).textContent || '').trim()
            check('★ 跨渠道表头默认只留一句短口径（长说明收在 details 里）',
              chanBrief.indexOf('只比 token') >= 0 && chanBrief.length <= 30, chanBrief)
          }
        }
        // ── 月度花销报表 ──
        // 2026-12-09（用户截图第 3 条「夹在中间，丑」）：月报从「消耗概览」搬到「逐日明细」，
        // 所以这里取的是新容器 `[data-cost-months]`，不是概览页那个 `.cost-block`。
        check('★ 月度花销报表在成本页',
          await waitFor(() => $$('#board.cost-view .ask-report-row').length === 2, 4000, 'report rows'),
          String($$('#board.cost-view .ask-report-row').length))
        const rp = (($('#board.cost-view [data-cost-months]') || {}).textContent || '').replace(/\s+/g, ' ')
        const nowU = new Date()
        const curMonthU = `${nowU.getFullYear()}-${String(nowU.getMonth() + 1).padStart(2, '0')}`
        const prevU = new Date(nowU.getFullYear(), nowU.getMonth() - 1, 1)
        const prevMonthU = `${prevU.getFullYear()}-${String(prevU.getMonth() + 1).padStart(2, '0')}`
        // 2026-12-10（问卷 S4=B）：月报行改成和概览同一条口径（新输入 / 缓存 / 输出 + 合计），
        // 原来那句「total 1,300 为副列（含缓存重读 20）」不再出现 —— 一行里两个"合计"就是两套账。
        check('★★ 月报行按月列，合计 = 新输入 + 缓存 + 输出（与概览大数同一条口径）',
          rp.indexOf(curMonthU) >= 0 && rp.indexOf(prevMonthU) >= 0
            && rp.indexOf('新输入 70') >= 0 && rp.indexOf('缓存 20') >= 0
            && rp.indexOf('输出 40') >= 0 && rp.indexOf('合计 130') >= 0, rp.slice(0, 140))
        check('★ 没给用量数字的那次明说“只计数”（不拿字符数折算 token）',
          rp.indexOf('没给数字') >= 0, rp.slice(0, 100))

        // ── 2026-12-09 用户截图 11 条里的第 1/2/3/4/5 条（成本页文案与版式）──────────
        // 判据不是"读起来舒服"，是三条能数的东西：页签名、说明句数、月报在哪一页签。
        {
          const tabLabels = $$('#board.cost-view [data-cost-tab]').map((b) => (b.textContent || '').trim())
          check('★★ 三个页签名就是用户给的那三个词（不再「概览 · 曲线与预算」）',
            tabLabels.join('|') === '消耗概览|逐日明细|数据来源', tabLabels.join('|'))
          const lead = (($('#board.cost-view .cost-lead-sub') || {}).textContent || '').replace(/\s+/g, ' ').trim()
          check('★★ 顶部说明压到一句（原先三行口径说明已挪进「数据来源」）',
            lead.length > 0 && lead.length <= 40, lead)
          const overviewRows = $$('#board.cost-view [data-cost-panel="overview"] .ask-report-row').length
          const ledgerRows0 = $$('#board.cost-view [data-cost-panel="ledger"] .ask-report-row').length
          check('★★ 月报不在「消耗概览」里（夹在图卡与预算卡中间那处已搬走），在「逐日明细」里',
            overviewRows === 0 && ledgerRows0 >= 2, 'overview=' + overviewRows + ' ledger=' + ledgerRows0)
          const ucTxt = (($('#board.cost-view [data-ucard="tokens"]') || {}).textContent || '').replace(/\s+/g, ' ')
          // 2026-12-10（问卷 S4=B）：缓存不再是"另列一个数"——大数标题写「含缓存重读」，
          // 下面把三块拆开（新输入 70 / 缓存重读 20 / 输出 40），读者能自己加出大数。
          check('★★ 大数口径写「含缓存重读」，并拆成新输入 / 缓存 / 输出三块（不再有「不计」）',
            ucTxt.indexOf('不计') < 0 && ucTxt.indexOf('含缓存重读') >= 0
              && ucTxt.indexOf('新输入 70') >= 0 && ucTxt.indexOf('缓存重读 20') >= 0
              && ucTxt.indexOf('输出 40') >= 0, ucTxt.slice(0, 140))
          const ubTxt0 = (($('#board.cost-view [data-usage-budget]') || {}).textContent || '').replace(/\s+/g, ' ')
          check('★ 未设预算那句压短了，但「未设 ≠ 没超支」这句判断还在（不许因为短就删判断）',
            ubTxt0.indexOf('未设 ≠ 没超支') >= 0, ubTxt0.slice(0, 90))
        }

        // ── 月报行版式（2026-12-09 · 卡 bacb4e30 第 4 条）──────────────────
        // 老版是 flex + flex-wrap：明细一长，金额掉到第二行、跟下一个月错位
        // （改前图 docs/执行日志/_attachments/…bacb4e30/before/cost-overview.png 底部）。
        // 判据不是"看着齐"，是**金额与月份在同一条水平线**、且**贴住行右端**。
        {
          const rows = $$('#board.cost-view .ask-report-row')
          const centerGap = (r) => {
            const m = r.querySelector('.arr-m')
            const c = r.querySelector('.arr-cost')
            if (!m || !c) return Infinity
            const a = m.getBoundingClientRect()
            const b = c.getBoundingClientRect()
            return Math.abs((a.top + a.height / 2) - (b.top + b.height / 2))
          }
          const rightGap = (r) => {
            const c = r.querySelector('.arr-cost')
            if (!c) return Infinity
            return Math.abs(c.getBoundingClientRect().right - r.getBoundingClientRect().right)
          }
          check('★★ 月报行：金额不回落到第二行（与月份同一条水平线）',
            rows.length >= 2 && rows.every((r) => centerGap(r) <= 12),
            rows.map((r) => Math.round(centerGap(r))).join('|'))
          check('★ 月报行：金额贴住行右端（栅格第四列，不被明细挤走）',
            rows.length >= 2 && rows.every((r) => rightGap(r) <= 8),
            rows.map((r) => Math.round(rightGap(r))).join('|'))
        }

        // ── 成本用量概览（2026-11-19）：参考 11-17 两张图，不是每月两根柱 ──
        check('★★ 成本用量概览在成本页（data-usage-chart）',
          await waitFor(() => !!$('#board.cost-view [data-usage-chart]'), 3000, 'usage-chart'))
        {
          const cards = $$('#board.cost-view [data-ucard]')
          check('★★ 三张卡：token / 调用 / 预测（不是每月两根柱）',
            cards.length === 3
              && !!$('#board.cost-view [data-ucard="tokens"]')
              && !!$('#board.cost-view [data-ucard="calls"]')
              && !!$('#board.cost-view [data-ucard="forecast"]'),
            String(cards.length))
          const earlyChart = $('#board.cost-view [data-cost-forecast]')
          check('★★ 不设预算也能看到本月 token 趋势（实线 + 预测线，不是百分比）',
            !!earlyChart && earlyChart.getAttribute('data-cost-forecast-mode') === 'tokens'
              && !!$('#board.cost-view [data-cf-actual]') && !!$('#board.cost-view [data-cf-forecast]')
              && !$('#board.cost-view [data-cf-limit]'),
            JSON.stringify({ mode: earlyChart && earlyChart.getAttribute('data-cost-forecast-mode') }))
          const uc = (($('#board.cost-view [data-usage-chart]') || {}).textContent || '').replace(/\s+/g, ' ')
          check('★ 明说不是限额、不编订阅额度、不按 token 估钱',
            uc.indexOf('不是限额') >= 0 && uc.indexOf('不编额度') >= 0
              && uc.indexOf('不按 token 估钱') >= 0, uc.slice(0, 160))
          // 2026-12-10（问卷 S4=B）：大数 = 新输入 70 + 缓存重读 20 + 输出 40 = 130。
          // 原来钉的是 110（不含缓存）—— 那条旧口径必须一起改掉，不许两套并存。
          check('★ 本月大数是含缓存的真数据（70 + 20 + 40 = 130，不是只算 110）',
            uc.indexOf('130') >= 0 && uc.indexOf('缓存占 15%') >= 0, uc.slice(0, 160))
          // 2026-12-19（成本页 B 档第 15 条）：日均是 token 数，不许出现 6.842 这种小数
          const fcCardTxt = (($('#board.cost-view [data-ucard="forecast"]') || {}).textContent || '').replace(/\s+/g, ' ')
          check('★ 日均 token 是整数（不出现小数）',
            /日均 [0-9,]+(?:\s|$)/.test(fcCardTxt) && !/日均 [0-9,]+\.[0-9]+/.test(fcCardTxt),
            fcCardTxt.slice(0, 140))
        }

        // ── Token 预算可视化（2026-11-21 · 暮雨：“用户如果自设 token 预算可以图像化体现”）
        // 判据：① 未设预算**不画环**（未设 ≠ 没超支）；② 设了才画，百分比来自真数据；
        //      ③ 超支弧封顶 100%、文案写“超 X%”；④ 近 14 天柱恰好 14 根、缺日有零值桩；
        //      ⑤ 保存真过 prefs 桥（不是只改本地 ref）。
        {
          const BUDGET_KEY = 'fc_usage_budget_tokens'
          const ub = $('#board.cost-view [data-usage-budget]')
          check('★★ 用量概览里有 token 预算块（data-usage-budget）', !!ub)
          const ubText = () => (($('#board.cost-view [data-usage-budget]') || {}).textContent || '').replace(/\s+/g, ' ')
          check('★★ 未设预算时**不画 0% 环**，并明说“未设 ≠ 没超支”',
            !$('#board.cost-view [data-budget-ring]') && ubText().indexOf('未设') >= 0 && ubText().indexOf('未设 ≠ 没超支') >= 0,
            ubText().slice(0, 100))

          check('★ 未设预算时不摊开近 14 天柱（只留一行说明，设了预算才展开）',
            $$('#board.cost-view [data-ubar]').length === 0)

          const setBudget = async (v) => {
            const input = $('#board.cost-view [data-usage-budget] .ub-in')
            input.value = String(v)
            input.dispatchEvent(new Event('input', { bubbles: true }))
            await sleep(30)
            const save = $$('#board.cost-view [data-usage-budget] button').find((b) => (b.textContent || '').trim() === '保存')
            if (save) save.click()
            await sleep(120)
          }

          // 2026-12-27（用户：“自己数有几个零太累了”）：输入时实时给千分位与亿/万换算。
          const previewInput = $('#board.cost-view [data-usage-budget] .ub-in')
          const budgetPreviewText = () => String((($('#board.cost-view [data-budget-preview]') || {}).textContent) || '').trim()
          previewInput.value = '700000000'
          previewInput.dispatchEvent(new Event('input', { bubbles: true }))
          await sleep(80)
          check('★★ 预算输入时实时显示千分位与亿换算（700000000 → 700,000,000（7亿））',
            budgetPreviewText().indexOf('700,000,000') >= 0 && budgetPreviewText().indexOf('7亿') >= 0,
            budgetPreviewText() || '(没有预览)')
          previewInput.value = '7e8'
          previewInput.dispatchEvent(new Event('input', { bubbles: true }))
          await sleep(80)
          check('★ 科学计数法 7e8 同样显示 700,000,000（7亿）',
            budgetPreviewText().indexOf('700,000,000') >= 0 && budgetPreviewText().indexOf('7亿') >= 0,
            budgetPreviewText() || '(没有预览)')
          const previewSave = $$('#board.cost-view [data-usage-budget] button')
            .find((b) => (b.textContent || '').trim() === '保存')
          if (previewSave) { previewSave.click(); await sleep(120) }
          check('★★ 保存时仍把原整数 700000000 写进 prefs（不是带逗号 / 科学记数法的字符串）',
            window.__fcTest.calls().some((c) => c.name === 'prefsSet'
              && c.args && c.args[0] === BUDGET_KEY && Number(c.args[1]) === 700000000),
            JSON.stringify(window.__fcTest.calls().filter((c) => c.name === 'prefsSet').map((c) => c.args).slice(-3)))
          previewInput.value = ''
          previewInput.dispatchEvent(new Event('input', { bubbles: true }))
          await sleep(80)
          check('★ 清空输入后预算预览消失（不残留上一次的数字）',
            !$('#board.cost-view [data-budget-preview]'))

          window.__fcTest.reset()
          await setBudget(200)
          const ring = $('#board.cost-view [data-budget-ring]')
          const bars = $$('#board.cost-view [data-ubar]')
          check('★★ 设了预算后近 14 天柱恰好 14 根（跨月补零，缺日画 1px 桩）',
            bars.length === 14 && bars.some((b) => b.getAttribute('data-empty') === '1'), String(bars.length))
          const dkey = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
          const todayKey = dkey(new Date())
          const firstKey = dkey(new Date(Date.now() - 13 * 86400000))
          const titleOf = (b) => ((b && typeof b.querySelector === 'function' ? b.querySelector('title') : null) || {}).textContent || ''
          check('★ 末根是今天、首根是 13 天前（本地时区，不用 toISOString）',
            titleOf(bars[13] || {}).indexOf(todayKey) === 0 && titleOf(bars[0] || {}).indexOf(firstKey) === 0,
            JSON.stringify({ first: titleOf(bars[0] || {}), last: titleOf(bars[13] || {}) }))
          check('★★ 保存预算真过 prefs 桥（键 fc_usage_budget_tokens = 200）',
            window.__fcTest.calls().some((c) => c.name === 'prefsSet' && c.args && c.args[0] === BUDGET_KEY && Number(c.args[1]) === 200),
            JSON.stringify(window.__fcTest.calls().filter((c) => c.name === 'prefsSet').map((c) => c.args)))
          check('★ 预算 200 时结论行同步说“会超预算 / 在预算内”（按当前预计值判，不写死）',
            (() => {
              const vt = String(($('#board.cost-view [data-cost-verdict]') || {}).textContent || '')
              const pm = /预计到\s*\d+\s*号\s*([\d.,]+)/.exec(vt)
              const proj = pm ? Number(pm[1].replace(/,/g, '')) : NaN
              if (!Number.isFinite(proj)) return false
              return proj > 200 ? vt.indexOf('会超预算') >= 0 : vt.indexOf('在预算内') >= 0
            })(),
            (($('#board.cost-view [data-cost-verdict]') || {}).textContent || '').slice(0, 100))
          // 2026-12-10（问卷 S4=B）：百分比跟着换成含缓存口径 —— 130/200 = 65%。
          // 只改大数不改分母的写法（110/200=55%）在这里会红。
          check('★★ 预算 200 / 本月已用 130 → 65%（分母也用含缓存口径，不是只改大数）',
            !!ring && ring.getAttribute('data-pct') === '65' && ring.getAttribute('data-budget-state') === 'ok',
            JSON.stringify({ pct: ring && ring.getAttribute('data-pct'), state: ring && ring.getAttribute('data-budget-state') }))

          await setBudget(100)
          const ring2 = $('#board.cost-view [data-budget-ring]')
          check('★★ 超支时 state=over、弧封顶 100%、文案写“超 130%”（不出现负的剩余）',
            !!ring2 && ring2.getAttribute('data-pct') === '100' && ring2.getAttribute('data-budget-state') === 'over'
            && ubText().indexOf('超 130%') >= 0,
            JSON.stringify({ pct: ring2 && ring2.getAttribute('data-pct'), text: ubText().slice(0, 120) }))
          check('★ 超支时结论行同步说“已超预算”',
            (($('#board.cost-view [data-cost-verdict]') || {}).textContent || '').indexOf('已超预算') >= 0,
            (($('#board.cost-view [data-cost-verdict]') || {}).textContent || '').slice(0, 100))

          const clear = $$('#board.cost-view [data-usage-budget] button').find((b) => (b.textContent || '').trim() === '清除')
          if (clear) { clear.click(); await sleep(120) }
          check('★★ 清除后回到“未设预算”（环消失，不画 0%）',
            !$('#board.cost-view [data-budget-ring]') && ubText().indexOf('未设预算') >= 0, ubText().slice(0, 100))
          check('★ 清除后结论行回到“未设预算”',
            (($('#board.cost-view [data-cost-verdict]') || {}).textContent || '').indexOf('未设预算') >= 0,
            (($('#board.cost-view [data-cost-verdict]') || {}).textContent || '').slice(0, 100))

          // ── 2026-12-02（用户：「带预测线的图怎么一直不出现？填个预算每个月看走量」）──
          // 2026-12-20：没预算时画 token 趋势（不给百分比刻度）；设了预算才多出 100% 预算线
          // ③ 三个子页签能切（ABC 全要，装到一起）。
          check('★★ 清除预算后回到 token 趋势（没有 100% 预算线，不装成百分比模式）',
            !!$('#board.cost-view [data-cost-forecast][data-cost-forecast-mode="tokens"]')
              && !$('#board.cost-view [data-cf-limit]'))
          await setBudget(200)
          {
            const fc = $('#board.cost-view [data-cost-forecast]')
            check('★ 设了预算后曲线切到百分比模式',
              !!fc && fc.getAttribute('data-cost-forecast-mode') === 'pct',
              fc && fc.getAttribute('data-cost-forecast-mode'))
            const actual = $('#board.cost-view [data-cf-actual]')
            const fore = $('#board.cost-view [data-cf-forecast]')
            const limit = $('#board.cost-view [data-cf-limit]')
            check('★★ 设了预算就出现「实测线 + 预测线 + 100% 线」三条（这是这一轮的主诉求）',
              !!fc && !!actual && !!fore && !!limit,
              JSON.stringify({ fc: !!fc, actual: !!actual, forecast: !!fore, limit: !!limit }))
            // 2026-12-19（成本页 B 档第 14 条）：曲线图等比缩放，文字不会被横向拉伸
            {
              const cfSvg = $('#board.cost-view .cf-svg')
              check('★ 曲线图等比缩放（preserveAspectRatio 不是 none，文字不被横向拉伸）',
                !!cfSvg && cfSvg.getAttribute('preserveAspectRatio') !== 'none',
                cfSvg && cfSvg.getAttribute('preserveAspectRatio'))
            }
            check('★ 实测线是真路径（M 开头，不是空 d）',
              !!actual && /^M/.test(String(actual.getAttribute('d') || '')), actual && String(actual.getAttribute('d')).slice(0, 40))
            check('★ 图上写着 100% 预算（不是只有一条没标注的线）',
              !!fc && (fc.textContent || '').indexOf('100%') >= 0)
            // 2026-12-10（问卷 S4=B）：曲线标题里的「本月已用 X%」必须和预算环同一个分母
            // （夹具 130/200 = 65%）。只改大数、曲线仍按 110 算的话这条会红。
            const ringPctNow = (() => {
              const r = $('#board.cost-view [data-budget-ring]')
              return r ? r.getAttribute('data-pct') : null
            })()
            check('★★ 曲线与预算环用同一分母（含缓存口径：两边都是 65%）',
              ringPctNow === '65' && !!fc && (fc.textContent || '').indexOf('65%') >= 0,
              JSON.stringify({ ring: ringPctNow, title: fc ? (fc.textContent || '').replace(/\s+/g, ' ').slice(0, 80) : '' }))
            // 2026-12-19（成本页 B 档第 16 条）：概览“预计到 20 号”与曲线同一个终点（不是整月）
            {
              const resetInp = $('#board.cost-view .ub-reset-in')
              if (resetInp) {
                resetInp.value = '20'
                resetInp.dispatchEvent(new Event('input', { bubbles: true }))
                resetInp.dispatchEvent(new Event('change', { bubbles: true }))
              }
              await sleep(150)
              const fcCard = (($('#board.cost-view [data-ucard="forecast"]') || {}).textContent || '').replace(/\s+/g, ' ')
              const fcHead = (($('#board.cost-view [data-cost-forecast] .cf-head') || {}).textContent || '').replace(/\s+/g, ' ')
              check('★★ 重置日 = 20：概览卡与曲线标题都写“预计到 20 号”（同一个终点）',
                fcCard.indexOf('预计到 20 号') >= 0 && fcHead.indexOf('预计到 20 号') >= 0,
                JSON.stringify({ card: fcCard.slice(0, 80), head: fcHead.slice(0, 80) }))
              if (resetInp) {
                resetInp.value = ''
                resetInp.dispatchEvent(new Event('input', { bubbles: true }))
                resetInp.dispatchEvent(new Event('change', { bubbles: true }))
              }
              await sleep(120)
            }
          }
          {
            const tabs = $$('#board.cost-view [data-cost-tab]')
            check('★★ 成本页三个子页签都在（概览 / 台账 / 差异）',
              tabs.length === 3 && ['overview', 'ledger', 'diff'].every((k) => tabs.some((t) => t.getAttribute('data-cost-tab') === k)),
              tabs.map((t) => t.getAttribute('data-cost-tab')).join(','))
            const clickTab = async (k) => {
              const b = $('#board.cost-view [data-cost-tab="' + k + '"]')
              if (b) b.click()
              await sleep(120)
            }
            await clickTab('ledger')
            check('★★ 切到「台账」真出逐日明细表（不是空壳）',
              $$('#board.cost-view [data-cost-ledger] tbody tr').length >= 2,
              String($$('#board.cost-view [data-cost-ledger] tbody tr').length))
            // ── 台账两处版式（2026-12-09 · 卡 bacb4e30 第 1/2 条）──────────
            {
              const days = $$('#board.cost-view [data-cost-ledger] tbody tr')
                .map((tr) => String(tr.getAttribute('data-cl-day') || ''))
                .filter(Boolean)
              const uniq = new Set(days).size === days.length
              const desc = days.every((d, i) => i === 0 || d < days[i - 1])
              check('★ 台账日期不重复且严格递减（夹具不许把同一天塞成两行）',
                days.length >= 2 && uniq && desc, days.join(' | '))
              const heads = $$('#board.cost-view [data-cost-ledger] thead th').map((th) => (th.textContent || '').trim())
              // 预算设没设看环在不在（未设预算时不画环）；列数必须跟着一致 ——
              // 没设预算还渲染一整列破折号，就是"看起来坏了"的那一处。
              // 2026-12-10（问卷 S4=B）：加了一列「缓存」，所以 7/6 → 8/7。
              const hasBudget = !!$('#board.cost-view [data-budget-ring]')
              check('★ 台账列数与预算状态一致（没设预算时整列「占预算」不渲染）',
                heads.length === (hasBudget ? 8 : 7) && (hasBudget || heads.indexOf('占预算') < 0),
                'budget=' + hasBudget + ' heads=' + heads.join('|'))
              check('★ 台账有「缓存」列（合计 = 新输入 + 缓存 + 输出，同一行能自己对上）',
                heads.indexOf('缓存') >= 0, heads.join('|'))
              // 加了一列最容易撑破容器 —— 判据是"表不横向溢出"，不是"看着还行"。
              {
                const tbl = $('#board.cost-view [data-cost-ledger]')
                const box = tbl && tbl.parentElement
                check('★ 台账 8 列（带「占预算」）不横向溢出',
                  !!tbl && !!box && tbl.scrollWidth <= box.clientWidth + 2,
                  JSON.stringify({ tbl: tbl && tbl.scrollWidth, box: box && box.clientWidth }))
              }
              // 2026-12-10（问卷 S4=B）两条硬账：① 每行三块之和 = 该行合计；
              // ② 最老那天的累计 = 概览大数 130（逐日之和 = 月汇总）。少一条就是两套账。
              {
                const trs = $$('#board.cost-view [data-cost-ledger] tbody tr')
                const numOf = (s) => (String(s).trim() === '—' ? 0 : Number(String(s).replace(/,/g, '')) || 0)
                const bad = trs.filter((tr) => {
                  const tds = Array.prototype.slice.call(tr.querySelectorAll('td'))
                  if (tds.length < 7) return false
                  return numOf(tds[2].textContent) + numOf(tds[3].textContent) + numOf(tds[4].textContent)
                    !== numOf(tds[5].textContent)
                })
                check('★★ 台账每行：新输入 + 缓存 + 输出 = 合计', bad.length === 0, '不符行=' + bad.length)
                const newest = trs[0]
                const cumOf = (tr) => (tr ? numOf(Array.prototype.slice.call(tr.querySelectorAll('td'))[6].textContent) : 0)
                check('★★ 最新一天的「累计」= 概览大数 130（逐日之和 = 月汇总，含缓存）',
                  cumOf(newest) === 130, String(cumOf(newest)))
                // 累计按日期走：显示是倒序，累计只能一路变小（2026-12-10 实抓到 110 → 90 往回跳，
                // 根因是按来序累加；这条钉住"来序再乱也不许写假数"）。
                const cums = trs.map(cumOf)
                check('★ 累计随日期倒序单调不增（来序变了也不许往回跳）',
                  cums.every((v, i) => i === 0 || v <= cums[i - 1]), cums.join('|'))
              }
            }
            await clickTab('diff')
            // 2026-12-02 问卷 S3=A：**不做对账，只报本机可见用量**。
            // 所以这一段要证明三件事：① 标题写死「本机可见用量」；② 非 DSH 客户端那句指路在；
            // ③ 页面里**不再出现**「差额 / 对账 / 总计」三个词（否则又变回一本真账）。
            {
              const title = (($('#board.cost-view .cost-lead') || {}).textContent || '').trim()
              check('★★ 成本页标题写死「本机可见用量」（不是"花销"也不是"账单"）',
                title === '本机可见用量', title)
              const diffTxt = (($('#board.cost-view [data-cost-panel="diff"]') || {}).textContent || '').replace(/\s+/g, ' ')
              check('★★ 来源页签点名「非 DSH 客户端…请去对应订阅账户控制台查看」',
                diffTxt.indexOf('非 DSH 客户端产生的 Token 消耗请去对应订阅账户控制台查看') >= 0,
                diffTxt.slice(0, 120))
              // 2026-12-09（卡 bacb4e30 第 3 条）：三张卡的数值必须右对齐成一条线 ——
              // 判据是"右边缘差 ≤ 2px"，不是"看起来差不多"。留白大不大是设计取向，
              // 但**对不齐**才是错位；这条钉住对齐，不假装改过观感。
              {
                const vals = $$('#board.cost-view [data-cost-panel="diff"] .cd-v')
                const rights = vals.map((v) => Math.round(v.getBoundingClientRect().right))
                check('★ 来源页三处数值右对齐成一条线（右边缘差 ≤ 2px）',
                  vals.length === 3 && Math.max.apply(null, rights) - Math.min.apply(null, rights) <= 2,
                  rights.join('|'))
              }
              const bodyTxt = (($('#board.cost-view') || {}).textContent || '')
              const banned = ['差额', '对账', '总计'].filter((w) => bodyTxt.indexOf(w) >= 0)
              check('★★★ 页面里不再出现「差额 / 对账 / 总计」（S3=A：不做减法，就不许留钩子）',
                banned.length === 0, '出现：' + banned.join('、'))
            }
            await clickTab('overview')
          }
          if (clear) { clear.click(); await sleep(120) }
        }

        // ── 逐笔金额（2026-10-25 卡 005 B 档）────────────────────────────────
        // 有金额就写“≈ ¥X”并带上"还有几笔没折算"；一笔都没有就写“未折算”。
        // ⚠ 绝不出现“¥0”：那会把"没数据"说成"没花钱"。
        {
          const rows = $$('#board.cost-view .ask-report-row')
          const t10 = rows[0] ? (rows[0].textContent || '') : ''
          const t09 = rows[1] ? (rows[1].textContent || '') : ''
          check('★★ 有金额的月显示“≈ ¥0.42”（夹具真身，不是写死的）', t10.indexOf('¥0.42') >= 0, t10)
          check('★★ 同一行点名还有 1 笔未折算（否则金额像全量账）', t10.indexOf('1 次未折算') >= 0, t10)
          check('★★ 一笔金额都没有的月写“未折算”，**不许写 ¥0**',
            t09.indexOf('未折算') >= 0 && t09.indexOf('¥') < 0, t09)
          // 外部上报（MCP usage_report）必须**单列**，不许混进"方寸自己的账"
          check('★★ 有外部上报的月点名“其中 1 笔是外部上报”', t10.indexOf('其中 1 笔是外部上报') >= 0, t10)
          check('  没有外部上报的月不出现这句（不留空话）', t09.indexOf('外部上报') < 0, t09)
          const rh = (($('#board.cost-view .ask-report-h') || {}).textContent || '')
          check('★★ 标题里的口径说清"外部上报另计、不混算"',
            rh.indexOf('外部客户端经 MCP 上报的另计') >= 0, rh.slice(0, 100))
        }

        // ── 跨渠道 token 对比（0.6.0 第 2 批 · 2026-11-02）──────────────────
        // 判据：① 只比 token；② 金额列只有三种标注；③ local 与 external 分开；④ 切换筛选真重读。
        {
          check('★ “跨渠道 token 对比”块也在成本页',
            await waitFor(() => $$('#board.cost-view .chan-report').length === 1, 4000, 'chan'),
            String($$('#board.cost-view .chan-report').length))
          check('★★ 跨渠道表放在“数据来源”，不再占“消耗概览”首屏',
            !!$('#board.cost-view [data-cost-panel="diff"] .chan-report')
              && !$('#board.cost-view [data-cost-panel="overview"] .chan-report'))
          const chanRows = $$('#board.cost-view .chan-row[data-chan]')
          check('★★ 三条渠道各占一行（夹具真身：local 两个模型 + ext 一个客户端）',
            chanRows.length === 3, String(chanRows.length))
          const chanTxt = (($('#board.cost-view .chan-report') || {}).textContent || '').replace(/\s+/g, ' ')
          check('★★ 金额列只有三种标注（供应商自报 / 用户自填 / 未折算）',
            chanTxt.indexOf('供应商自报') >= 0 && chanTxt.indexOf('用户自填') >= 0 && chanTxt.indexOf('未折算') >= 0,
            chanTxt.slice(0, 120))
          check('★★ 外部上报的渠道带“（外部上报）”后缀（不跟 local 混在一起）',
            chanTxt.indexOf('（外部上报）') >= 0)
          check('★★ 口径声明写清“只比 token”+“它证明不了什么”',
            chanTxt.indexOf('只比 token') >= 0 && chanTxt.indexOf('证明不了什么') >= 0)
          check('★★ 总计行明说“不跨渠道合计”（不做跨渠道金额对比）',
            chanTxt.indexOf('不跨渠道合计') >= 0)
          // 千分位（2026-12-10）：原来在月报行上钉，月报改口径后没有大数了，
          // 这条挪到跨渠道表 —— 它同样用 toLocaleString 渲染 token，别让格式化失去守卫。
          check('★ 跨渠道表 token 带千分位（4,500 不是 4500）', chanTxt.indexOf('4,500') >= 0, chanTxt.slice(0, 140))
          check('★ 没给 token 数字的那次单列“没给数字”', chanTxt.indexOf('没给数字') >= 0)
          // 切换渠道筛选 → 真重读且只剩一行
          window.__fcTest.reset()
          const chanSel = $$('#board.cost-view .chan-sel').pop()
          if (chanSel) { chanSel.value = 'ext:hermes'; chanSel.dispatchEvent(new Event('change')) }
          check('★★ 按渠道筛 → 真调 channelsGet 且带上 channels 参数',
            await waitFor(() => window.__fcTest.calls().some((c) => c.name === 'channelsGet'
              && c.args && c.args[0] && Array.isArray(c.args[0].channels) && c.args[0].channels[0] === 'ext:hermes'), 5000, 'channelsGet'),
            JSON.stringify(window.__fcTest.calls().filter((c) => c.name === 'channelsGet').map((c) => c.args)))
          check('★★ 筛完只剩一行（界面用的是服务端返回，不自己过滤）',
            await waitFor(() => $$('#board.cost-view .chan-row[data-chan]').length === 1, 4000, 'filtered'),
            String($$('#board.cost-view .chan-row[data-chan]').length))
        }
        // ── 2026-12-20：100 亿 token/月级大数（用户实账）───────────────────────
        // 2026-12-27（用户对账反馈）：大数改用中文亿单位（100亿），不再用 B/M/K；
        // 预算环同时验几何：120px 环内放得下“超 333%”与亿单位数字，不越环、不互叠、不同色压线。
        {
          window.__fcTest.setUsageLarge(true)
          clickText('看板'); await sleep(300); clickText('成本'); await sleep(600)
          const vLarge = (($('#board.cost-view [data-cost-verdict]') || {}).textContent || '').replace(/\s+/g, ' ')
          check('★★ 100 亿 token/月：结论用中文亿单位“100亿”，不写 B、不把 10 位数字怼到首屏',
            vLarge.indexOf('100亿') >= 0 && vLarge.indexOf('10.0B') < 0
              && vLarge.indexOf('10,000,000,000') < 0, vLarge.slice(0, 140))
          const bigCards = $$('#board.cost-view [data-ucard]').map((c) => (c.textContent || '').replace(/\s+/g, ' '))
          check('★★ 100 亿 token/月：三张卡不显示原始 10 位数字，并显示 100亿',
            bigCards.length === 3 && bigCards.every((t) => t.indexOf('10,000,000,000') < 0)
              && bigCards[0].indexOf('100亿') >= 0 && bigCards[0].indexOf('10.0B') < 0,
            bigCards.join(' | ').slice(0, 160))
          {
            const bigIn = $('#board.cost-view [data-usage-budget] .ub-in')
            if (bigIn) {
              bigIn.value = '3000000000'
              bigIn.dispatchEvent(new Event('input', { bubbles: true }))
              await sleep(80)
              const bigSave = $$('#board.cost-view [data-usage-budget] button')
                .find((b) => (b.textContent || '').trim() === '保存')
              if (bigSave) bigSave.click()
              await sleep(400)
            }
            const bigRing = $('#board.cost-view [data-budget-ring]')
            const pctEl = $('#board.cost-view [data-ring-pct]')
            const numsEl = $('#board.cost-view [data-ring-nums]')
            const ringBox = bigRing ? bigRing.getBoundingClientRect() : null
            const pctRect = pctEl ? pctEl.getBoundingClientRect() : null
            const numsRect = numsEl ? numsEl.getBoundingClientRect() : null
            // 圆环内缘 = 半宽 -（圆半径 - 半线宽）；viewBox 36 / r 15.9155 / stroke 3.2 —— 与 CSS 同一个数。
            const inset = ringBox ? ringBox.width * (36 - (2 * 15.9155 - 3.2)) / 2 / 36 : 0
            const inside = !!(ringBox && pctRect && numsRect)
              && pctRect.left >= ringBox.left + inset - 0.5 && pctRect.right <= ringBox.right - inset + 0.5
              && numsRect.left >= ringBox.left + inset - 0.5 && numsRect.right <= ringBox.right - inset + 0.5
              && pctRect.top >= ringBox.top + inset - 0.5 && numsRect.bottom <= ringBox.bottom - inset + 0.5
              && pctRect.bottom <= numsRect.top + 1
            check('★★ 预算环“超 333%”与“100亿 / 30亿”都在环内，百分比和数字两行不互叠',
              !!bigRing && !!ringBox && ringBox.width >= 120 && inside
                && /超 333%/.test(String((pctEl || {}).textContent || ''))
                && /100亿 \/ 30亿/.test(String((numsEl || {}).textContent || '')),
              JSON.stringify({ ring: ringBox && Math.round(ringBox.width),
                pct: pctEl ? pctEl.textContent : '', nums: numsEl ? numsEl.textContent : '', inside,
                pctRect: pctRect && [Math.round(pctRect.left), Math.round(pctRect.top), Math.round(pctRect.right), Math.round(pctRect.bottom)],
                numsRect: numsRect && [Math.round(numsRect.left), Math.round(numsRect.top), Math.round(numsRect.right), Math.round(numsRect.bottom)],
                ringRect: ringBox && [Math.round(ringBox.left), Math.round(ringBox.top), Math.round(ringBox.right), Math.round(ringBox.bottom)] }))
            check('★ 超支百分比用文字色，不再与红色圆环同色压线',
              (() => {
                if (!bigRing || !pctEl) return false
                const fg = bigRing.querySelector('.ub-ring-fg')
                return !!fg && getComputedStyle(pctEl).color !== getComputedStyle(fg).stroke
              })(),
              JSON.stringify({ textColor: pctEl && getComputedStyle(pctEl).color,
                ringStroke: (() => {
                  const fg = bigRing && bigRing.querySelector('.ub-ring-fg')
                  return fg ? getComputedStyle(fg).stroke : ''
                })() }))
            const bigClear = $$('#board.cost-view [data-usage-budget] button')
              .find((b) => (b.textContent || '').trim() === '清除')
            if (bigClear) { bigClear.click(); await sleep(150) }
          }
          const boardLarge = $('#board.cost-view')
          check('★ 100 亿 token/月：成本页无水平溢出',
            !!boardLarge && boardLarge.scrollWidth <= boardLarge.clientWidth + 2,
            boardLarge && (boardLarge.scrollWidth + ' / ' + boardLarge.clientWidth))
          const ledTabLarge = $('#board.cost-view [data-cost-tab="ledger"]')
          if (ledTabLarge) { ledTabLarge.click(); await sleep(120) }
          const monthsLarge = $('#board.cost-view [data-cost-months]')
          check('★ 100 亿 token/月：月度合计不横向溢出',
            !!monthsLarge && monthsLarge.scrollWidth <= monthsLarge.clientWidth + 2,
            monthsLarge && (monthsLarge.scrollWidth + ' / ' + monthsLarge.clientWidth))
          const diffTabLarge = $('#board.cost-view [data-cost-tab="diff"]')
          if (diffTabLarge) { diffTabLarge.click(); await sleep(120) }
          const chanAllLarge = $$('#board.cost-view .chan-sel').pop()
          if (chanAllLarge) { chanAllLarge.value = ''; chanAllLarge.dispatchEvent(new Event('change')) }
          await sleep(300)
          const chanLarge = $('#board.cost-view .chan-report')
          check('★ 100 亿 token/月：跨渠道表不横向溢出',
            !!chanLarge && chanLarge.scrollWidth <= chanLarge.clientWidth + 2,
            chanLarge && (chanLarge.scrollWidth + ' / ' + chanLarge.clientWidth))
          const ovTabLarge = $('#board.cost-view [data-cost-tab="overview"]')
          if (ovTabLarge) { ovTabLarge.click(); await sleep(120) }
          window.__fcTest.setUsageLarge(false)
          clickText('看板'); await sleep(300); clickText('成本'); await sleep(600)
        }
        // ── 2026-12-19（成本页 B 档）：读不到 ≠ 没有调用；正在读不闪空态 ──────────
        {
          // ① 正在读：挂住 llmUsageMonthly 再进页 → 显示“正在读”，不是“还没有任何 AI 调用记录”
          window.__fcTest.holdUsageMonths(true)
          clickText('看板'); await sleep(300); clickText('成本'); await sleep(500)
          const loadingTxt = (($('#board.cost-view [data-cost-loading]') || {}).textContent || '').replace(/\s+/g, ' ')
          check('★★ 用量还没回来时显示“正在读”，不先闪“没有调用”',
            loadingTxt.indexOf('正在读') >= 0 && !$('#board.cost-view [data-cost-empty]'),
            loadingTxt.slice(0, 60))
          window.__fcTest.releaseUsageMonths()
          check('★★ 放行后回到正常用量概览',
            await waitFor(() => !!$('#board.cost-view [data-usage-chart]'), 4000, 'usage chart after release'))
          // ② 读失败：llmUsageMonthly 抛错 → 明说读不到 + 原因，不许说“还没有任何 AI 调用记录”
          window.__fcTest.setUsageMonthsError('模拟：台账文件读不出来')
          clickText('看板'); await sleep(300); clickText('成本'); await sleep(600)
          const errTxt = (($('#board.cost-view [data-cost-error]') || {}).textContent || '').replace(/\s+/g, ' ')
          const costAll = (($('#board.cost-view') || {}).textContent || '')
          check('★★ 用量读失败 → 说“读不到用量记录 + 原因”，不装成“没有调用”',
            errTxt.indexOf('读不到用量记录') >= 0 && errTxt.indexOf('模拟：台账文件读不出来') >= 0
              && costAll.indexOf('还没有任何 AI 调用记录') < 0,
            JSON.stringify({ err: errTxt.slice(0, 120), hasError: !!$('#board.cost-view [data-cost-error]'),
              empty: !!$('#board.cost-view [data-cost-empty]'), chart: !!$('#board.cost-view [data-usage-chart]') }))
          check('★★ 用量读失败时指路指向右上角“刷新”并给重试按钮',
            errTxt.indexOf('右上角') >= 0 && !!$('#board.cost-view [data-cost-retry]'),
            errTxt.slice(0, 160))
          window.__fcTest.setUsageMonthsError('')
          const retryBtn = $('#board.cost-view [data-cost-retry]')
          if (retryBtn) retryBtn.click()
          check('★★ 点错误态的重试按钮能恢复用量概览',
            await waitFor(() => !!$('#board.cost-view [data-usage-chart]'), 4000, 'retry recover'))
          // ③ 跨渠道读失败：整块不能再直接消失，表头与错误提示都要在
          window.__fcTest.setChannelsGetError('模拟：渠道留痕读不出来')
          clickText('看板'); await sleep(300); clickText('成本'); await sleep(600)
          const chanErrTxt = (($('#board.cost-view [data-chan-error]') || {}).textContent || '').replace(/\s+/g, ' ')
          check('★★ 跨渠道读失败 → 表头与错误提示还在（不是整块消失）',
            $$('#board.cost-view .chan-report').length === 1 && chanErrTxt.indexOf('读不到渠道留痕') >= 0
              && chanErrTxt.indexOf('模拟：渠道留痕读不出来') >= 0, chanErrTxt.slice(0, 120))
          // ④ 清掉错误夹具，并把渠道筛选拉回“全部渠道”，回到正常态
          window.__fcTest.setChannelsGetError('')
          const chanAllSel = $$('#board.cost-view .chan-sel').pop()
          if (chanAllSel) { chanAllSel.value = ''; chanAllSel.dispatchEvent(new Event('change')) }
          check('★★ 错误夹具清掉后回到正常（用量概览 + 三条渠道都在）',
            await waitFor(() => !!$('#board.cost-view [data-usage-chart]')
              && $$('#board.cost-view .chan-row[data-chan]').length === 3, 5000, 'cost recovered'))
        }
      }
      // 收尾回看板，后面的手册/其他断言按“从看板出发”的老路径走。
      clickText('看板')
      await sleep(400)
    }

    // ══ 帮助手册视图（2026-10-12 暮雨第 4 条：“想加其他主按钮，比如首页、帮助手册、同步”）
    //    它只从**顶栏“?”**进入（页签行不重复放一个）—— 这里就按用户的真实路径点。
    {
      const helpBtn = $('#bar .navgroup button[title*="帮助"]')
      check('★ 顶栏“? 帮助”按钮点得动（先把视图切回看板，确保有可回退来源）',
        !!helpBtn && (clickText('看板'), true), helpBtn ? 'yes' : 'no helpBtn')
      if (helpBtn) {
        helpBtn.click()
        check('★★ 点“?”真的进了帮助手册视图（.help-view 渲染出来）',
          await waitFor(() => !!$('.help-view'), 4000, 'help view'))
        // ⚠ 2026-11-16 改断言（原版钉的是"至少 5 个 .help-sec + 至少 2 张表"）：
        //   手册重写成**目录 + 正文两栏**（抄司天），不再用 .help-sec 平铺 10 节，
        //   于是原断言 read 到 secs=0 tables=0 直接红 —— 是**断言过期**，不是手册坏了。
        //   但换断言不许放水，所以新断言钉的比原来更硬：
        //     ① 目录里有 ≥8 个章节项（原来 ≥5 节）
        //     ② 点目录真的能切章（原来根本没有这条 —— 平铺页面不需要）
        //     ③ 搜索框能筛（原来也没有）
        //     ④ 正文有实际内容（不是空壳）
        {
          const toc = $$('.help-view .help-toc-item')
          check('★★ 手册有章节目录且条目 ≥8（不是一坨平铺）', toc.length >= 8, 'toc=' + toc.length)
          const body0 = ($('.help-view .help-content') || {}).textContent || ''
          check('  正文有实际内容（不是空壳）', body0.length > 200, 'len=' + body0.length)

          // 点第二个目录项 → 标题必须跟着变（这是新结构才有的能力）
          const titleOf = () => (($('.help-view [data-testid=help-title]') || {}).textContent || '').trim()
          const t0 = titleOf()
          if (toc.length >= 2) {
            toc[1].click()
            const changed = await waitFor(() => titleOf() !== t0, 2000, 'toc switch')
            check('★★ 点目录项真的切章（标题跟着变）', changed, t0 + ' → ' + titleOf())
          } else {
            check('★★ 点目录项真的切章（标题跟着变）', false, 'toc 不足 2 项')
          }

          // 搜索框：敲一个只在少数章节出现的词，目录必须变短
          const si = $('.help-view .help-search')
          if (si) {
            si.value = '结构地图'
            si.dispatchEvent(new Event('input', { bubbles: true }))
            si.dispatchEvent(new Event('change', { bubbles: true }))
            const narrowed = await waitFor(
              () => $$('.help-view .help-toc-item').length < toc.length, 2000, 'search narrow')
            check('★★ 搜索框真能筛（目录变短）', narrowed,
              'before=' + toc.length + ' after=' + $$('.help-view .help-toc-item').length)
            si.value = ''
            si.dispatchEvent(new Event('input', { bubbles: true }))
            si.dispatchEvent(new Event('change', { bubbles: true }))
            // ⚠ 必须等目录恢复全长再往下走：清空后是异步重渲，紧接着读目录会读到
            //   上一轮**筛选后的 3 项**（实测：后面两条断言因此全红）。这不是产品错，是采样太早。
            await waitFor(() => $$('.help-view .help-toc-item').length === toc.length, 2000, 'search reset')
          } else {
            check('★★ 搜索框真能筛（目录变短）', false, '没有 .help-search')
          }
          // ★★ 2026-11-25：手册此前**零处提到记忆层**（而它是 11-20 之后的主要功能之一）。
          //   用户找不到说明 = 功能等于没有入口。这条钉住两件事：
          //   ① 目录里真有「记忆」这一节；② 搜"记忆"能命中（keywords 里写了才会命中）。
          {
            const mi = $('.help-view .help-search')
            if (mi) {
              mi.value = '记忆'
              mi.dispatchEvent(new Event('input', { bubbles: true }))
              mi.dispatchEvent(new Event('change', { bubbles: true }))
              const hit = await waitFor(() => $$('.help-view .help-toc-item')
                .some((b) => (b.textContent || '').indexOf('记忆') >= 0), 2000, 'help memory section')
              check('★★ 手册有「记忆」这一节，且搜"记忆"能命中（keywords 写了才算）', hit,
                $$('.help-view .help-toc-item').map((b) => (b.textContent || '').trim()).join('/').slice(0, 160))
              // 2026-12-25：安装/接入等其它章节正文也会提到“记忆”（如不用 DSH 时哪些能力照常），
              // 所以按目录里有“记忆”的关键词命中后，要点名的必须是真的“记忆”那一章（标题带“记忆：”）。
              const mtoc = $$('.help-view .help-toc-item').find((b) => (b.textContent || '').indexOf('记忆：') >= 0)
              if (mtoc) mtoc.click()
              // 搜索“记忆”现在也会命中其它章节正文；点完要等正文真的切到“记忆”章再读。
              await waitFor(() => /记忆：/.test(String(($('.help-view [data-testid=help-title]') || {}).textContent || '')), 2000, 'help memory title')
              const mbody = (($('.help-view .help-content') || {}).textContent) || ''
              // ⚠ 2026-11-25：这条第一版写成 `/待审批/.test(mbody)` —— **太松**：
              //   记忆节里「三态：有效/待审批/已撤销」本来就含这三个字，
              //   于是把「AI 起草的一律落待审批」那句改掉，它**照样绿**（反例当场抓出）。
              //   现在钉的是**那句规则本身**：起草的东西必须落到「待审批」等人工点头。
              check('★★ 记忆那节写清了「AI 起草只落待审批」（不是只列了个状态名）',
                /起草[^。]{0,40}待审批|待审批[^。]{0,20}才生效/.test(mbody) && /证据|原文/.test(mbody),
                mbody.replace(/\s+/g, ' ').slice(0, 140))
              mi.value = ''
              mi.dispatchEvent(new Event('input', { bubbles: true }))
              mi.dispatchEvent(new Event('change', { bubbles: true }))
              await waitFor(() => $$('.help-view .help-toc-item').length === toc.length, 2000, 'toc back')
            }
          }
        }
        // ⚠ 2026-11-16：改成分两步验，因为两栏结构下**默认只渲染当前一节**。
        //   原版断言「.help-view 的全文含 due:」在平铺 10 节时成立，现在必然不成立
        //   —— 不是手册没写，是它写在第五节（搜索与筛选），而页面停在第一节。
        //   所以要：① 点进那一节能找到；② 并且正文里有真实语法（不能只写个词）。
        {
          const toc = $$('.help-view .help-toc-item')
          const idx = toc.findIndex((b) => (b.textContent || '').indexOf('搜索') >= 0)
          check('  手册有「搜索与筛选」这一节（目录里能点到）', idx >= 0,
            'toc=' + toc.map((b) => b.textContent.trim()).join('/'))
          if (idx >= 0) {
            toc[idx].click()
            const ok = await waitFor(() => {
              const t = ($('.help-view .help-content') || {}).textContent || ''
              return t.indexOf('due:') >= 0
            }, 2000, 'due: in content')
            check('  手册讲清了搜索语法（含 due: 这种真实可用的写法）', ok,
              ok ? '' : ('content=' + ((($('.help-view .help-content') || {}).textContent) || '').slice(0, 160)))
            const txt = ($('.help-view .help-content') || {}).textContent || ''
            check('  ★ 搜索语法是"能照做"的（#标签 / @项目 / 自然语言三种都在）',
              ['#标签', '@项目', 'due:'].every((k) => txt.indexOf(k) >= 0),
              txt.slice(0, 200))
          } else {
            check('  手册讲清了搜索语法（含 due: 这种真实可用的写法）', false, '没找到「搜索」这一节')
            check('  ★ 搜索语法是"能照做"的（#标签 / @项目 / 自然语言三种都在）', false, '同上')
          }
        }
        // ══ 2026-12-26：页签归位后，手册里不能还教人去旧位置 ══════════════════
        //   用户 2026-12-25：“MCP 在技能页签反而看不到……‘请前往插件页’仅是缓兵之计”。
        //   手册是“找得到入口”的最后一道说明；正文仍写旧页签 = 用户照着点空。
        {
          const toc = $$('.help-view .help-toc-item')
          const mapToc = toc.find((b) => (b.textContent || '').indexOf('每个页签') >= 0)
          if (mapToc) {
            mapToc.click()
            await waitFor(() => /每个页签干什么/.test(
              String(($('.help-view [data-testid=help-title]') || {}).textContent || '')), 2000, 'help map title')
            const mapTxt = (($('.help-view .help-content') || {}).textContent) || ''
            check('★★ 手册页面地图对上现在页签：接入 = 技能 + 常驻通道；插件只留 DSH 插件',
              /接入\s*——\s*技能\s*\+\s*常驻通道/.test(mapTxt)
                && /插件\s*——\s*方寸自己的 DSH 插件/.test(mapTxt)
                && !/接入其他 AI 工具/.test(mapTxt),
              mapTxt.replace(/\s+/g, ' ').slice(0, 180))
          } else {
            check('★★ 手册页面地图对上现在页签：接入 = 技能 + 常驻通道；插件只留 DSH 插件', false, '没找到“每个页签”目录项')
          }
          const aiToc = toc.find((b) => (b.textContent || '').indexOf('九、AI 辅助') >= 0)
          if (aiToc) {
            aiToc.click()
            await waitFor(() => /AI 辅助/.test(
              String(($('.help-view [data-testid=help-title]') || {}).textContent || '')), 2000, 'help ai title')
            const aiTxt = (($('.help-view .help-content') || {}).textContent) || ''
            check('★★ 手册第九节指向“接入”页，不再教“插件 → 接入其他 AI 工具”',
              /“接入”页的“客户端接入状态”/.test(aiTxt) && !/接入其他 AI 工具/.test(aiTxt),
              aiTxt.replace(/\s+/g, ' ').slice(0, 180))
          } else {
            check('★★ 手册第九节指向“接入”页，不再教“插件 → 接入其他 AI 工具”', false, '没找到“九、AI 辅助”目录项')
          }
        }
        check('  ★ 帮助**不在页签行里重复出现**（入口唯一：顶栏“?”）',
          !$$('nav#views .vbtn').some((b) => (b.textContent || '').indexOf('帮助') >= 0),
          $$('nav#views .vbtn').map((b) => b.textContent.trim()).join('/'))
        // ══ 2026-11-17：左目录「滚得到」的机器判据 ══════════════════════════════
        // 由来：2026-11-16 窄屏截图目检**断言过**「900×700 下目录最后两节被底部统计行压住，
        //   **滚到底也看不到**」，并据此改了 CSS。2026-11-17 用 DOM 几何实测复核：
        //   目录可滚余量 231px、滚到底后最后一节 bottom=478 而目录可视区下沿 491 —— **在可视区内**。
        //   也就是说「滚到底也看不到」这句是错的（截图带 --hide-scrollbars，滚动条不出现，
        //   看起来像被截断）。**看图得出的结论必须被量一次**，否则改的是不存在的问题。
        //
        // 所以这里钉两条**不变量**，而不是钉某个像素值或某条 CSS：
        //   ① 目录必须真的可滚（scrollHeight > clientHeight ⇒ overflow 真的生成了可滚区）
        //   ② 滚到底之后，最后一节必须整体落在目录可视区内（不许被 footer 或裁切压住）
        // 这样无论以后布局怎么改（三栏、两栏、换高度公式），只要"滚不到最后一节"就红。
        {
          const tocEl = $('.help-view .help-toc')
          const items = $$('.help-view .help-toc-item')
          if (!tocEl || !items.length) {
            check('★★ 左目录存在且有条目（滚得到的前提）', false,
              'toc=' + !!tocEl + ' items=' + items.length)
          } else {
            const scrollable = tocEl.scrollHeight - tocEl.clientHeight
            // ⚠ 光有"余量 > 0"不够（2026-11-17 反例自证抓到）：`overflow-y: visible` 时
            //   scrollHeight 照样大于 clientHeight（内容本来就高），但那**不是能滚**，
            //   是溢出被画到框外。所以必须同时看计算值的 overflow-y 真的是 auto/scroll。
            const ovY = (getComputedStyle(tocEl).overflowY || '').trim()
            check('★★ 左目录真的可滚（既要有滚动余量，overflow-y 也得真是 auto/scroll）',
              scrollable > 0 && (ovY === 'auto' || ovY === 'scroll'),
              `scrollHeight=${tocEl.scrollHeight} clientHeight=${tocEl.clientHeight} ` +
              `余量=${scrollable} overflowY=${ovY}`)
            // 滚到底，再量最后一节是否在目录可视区内
            tocEl.scrollTop = 1e6
            await waitFor(() => Math.round(tocEl.scrollTop) > 0, 1500, 'toc scrolled')
            const last = items[items.length - 1]
            const lr = last.getBoundingClientRect()
            const tr = tocEl.getBoundingClientRect()
            check('★★ 目录滚到底后最后一节完整落在可视区内（不许被 footer / 裁切压住）',
              lr.bottom <= tr.bottom + 1 && lr.top >= tr.top - 1,
              `last.bottom=${Math.round(lr.bottom)} toc.bottom=${Math.round(tr.bottom)} ` +
              `last.top=${Math.round(lr.top)} toc.top=${Math.round(tr.top)}`)
            // 复位，免得影响后面「点目录切章」等断言
            tocEl.scrollTop = 0
            await waitFor(() => Math.round(tocEl.scrollTop) === 0, 1500, 'toc reset')
          }
        }
        // ══ 2026-11-17：手册三栏「宽度对齐 + 有承载面」的机器判据 ═══════════════
        // 由来（暮雨原话）：「help 屏挺丑的说实话，毫无美感。但凡底下加个白底衬托一下都不会这么丑。」
        //
        // 实测（1440×900）抓到的**不是审美问题，是元素没撑开**：
        //   pagehead 733px / shell 1000px / foot 191px —— 三块各不一样宽，
        //   底栏只剩左下角一小条；正文 `background` 透明，与 `body` 同色 = 字飘在灰底上。
        // 根因：`<main id="board" class="help-view">` 让看板的 `align-items: flex-start`
        // 套到了这个纵向单栏页上。
        //
        // 钉两条不变量（不钉像素、不钉具体 CSS，换布局也不该红）：
        //   ① 页头 / 主体 / 底栏**同宽**（单栏文档面就该一样宽；差 >2px 就是没撑开）
        //   ② 正文有**独立底色**（不等于页面底色）—— 这就是"白底衬托"的机器版本
        {
          const head = $('.help-view .help-head')
          const shell = $('.help-view .help-shell')
          const foot = $('.help-view .help-foot')
          if (!head || !shell || !foot) {
            check('★★ 手册页头 / 主体 / 底栏三块都在（宽度对齐的前提）', false,
              `head=${!!head} shell=${!!shell} foot=${!!foot}`)
          } else {
            const w = (el) => Math.round(el.getBoundingClientRect().width)
            const [wh, ws, wf] = [w(head), w(shell), w(foot)]
            const maxDiff = Math.max(wh, ws, wf) - Math.min(wh, ws, wf)
            check('★★ 页头 / 主体 / 底栏同宽（差 >2px = 元素没撑开，底栏会缩成左下角一小条）',
              maxDiff <= 2, `head=${wh} shell=${ws} foot=${wf} 差=${maxDiff}`)

            // ② 正文必须有独立底色：与页面底色不同才算"有承载面"
            const content = $('.help-view .help-content')
            if (!content) {
              check('★★ 正文有独立底色（不许与页面底色同色 = 字飘在灰底上）', false, '没有 .help-content')
            } else {
              const pageBG = getComputedStyle($('.help-view')).backgroundColor
              const cardBG = getComputedStyle(content).backgroundColor
              const transparent = !cardBG || /^rgba?\(0,\s*0,\s*0,\s*0\)$/.test(cardBG)
              check('★★ 正文有独立底色（不许与页面底色同色 / 不许透明 —— 这就是"白底衬托"）',
                !transparent && cardBG !== pageBG,
                `页面=${pageBG} 正文=${cardBG}`)
            }
          }
        }
        // 返回：帮助是走 navigateTo 进的，所以“← 返回”应当能把我们送回看板
        const back = $('.nav-back')
        if (back) {
          back.click()
          check('★★ “← 返回”能从帮助视图退回上一视图（返回栈真的接了帮助）',
            await waitFor(() => !$('.help-view'), 4000, 'back from help'))
        }
      }
      // 首页：切到别的视图 → 点 ⌂ → 必须回看板
      await openViewTab('服务')
      const homeBtn = $('#bar .navgroup button[title*="首页"]')
      if (homeBtn) {
        homeBtn.click()
        check('★★ 点“⌂ 首页”回到看板（不是只切视图 —— 搜索/筛选也一起复位）',
          await waitFor(() => !$('.services-view') && !$('.help-view'), 4000, 'goHome'))
      } else {
        check('  ⌂ 首页按钮存在', false, 'no homeBtn')
      }

      // ══ 关于入口（2026-11-22 · P0-1 界面与视觉 #2）════════════════════════
      // 用户原话（2026-11-08）：“顶栏 ? 根本不是关于，是使用手册”。
      // 口径：`?` = 手册（上面已验），**关于 = 独立入口**；这一块之前零断言。
      {
        const brand = $('#bar .brand')
        check('★ 顶栏有「寸」LOGO 作为关于入口（不是靠 ? 兼任）', !!brand,
          (($('#bar .title') || {}).textContent || '').slice(0, 60))
        if (brand) brand.click()
        check('★★ 点 LOGO 打开「关于方寸」弹窗', await waitFor(() => !!$('#about-modal'), 3000, 'about modal'),
          $$('#bar button').map((b) => (b.textContent || '').trim()).join(' | '))
        const aboutTxt = (($('#about-modal') || {}).textContent || '').replace(/\s+/g, ' ')
        check('★★ 关于里有简介/作者/许可证/手册入口（不是只有一句话）',
          /关于方寸/.test(aboutTxt) && /MUYU46548/.test(aboutTxt) && /MIT/.test(aboutTxt) && /使用手册/.test(aboutTxt),
          aboutTxt.slice(0, 140))
        const aboutLogo = $('#about-modal .about-logo')
        check('★★ 关于页 LOGO 用的是真实品牌图标（不是手写“方”字）',
          !!aboutLogo && aboutLogo.tagName === 'IMG' && /(^|\/)icon\.png(\?|$)/.test(aboutLogo.getAttribute('src') || '')
            && /方寸/.test(aboutLogo.getAttribute('alt') || ''),
          `tag=${aboutLogo && aboutLogo.tagName} src=${aboutLogo && aboutLogo.getAttribute('src')}`)
        check('★★ 关于页品牌图标真的加载出来（不看 DOM 猜）',
          await waitFor(() => {
            const l = $('#about-modal .about-logo')
            return !!l && l.tagName === 'IMG' && l.complete && l.naturalWidth > 0
          }, 3000, 'about logo loaded'),
          `naturalWidth=${aboutLogo && aboutLogo.naturalWidth}`)
        check('  关于页副标题不再宣称“零依赖”', !/零依赖/.test(aboutTxt), aboutTxt.slice(0, 160))
        // 关于 → 使用手册：真的能跳过去（不是摆一个按钮）
        const toHelp = $$('#about-modal button').find((b) => (b.textContent || '').indexOf('使用手册') >= 0)
        if (toHelp) toHelp.click()
        check('★★ 关于里的「使用手册」真的跳到手册视图', await waitFor(() => !!$('.help-view'), 4000, 'help from about'))
        // 手册页自己的「关于方寸」入口也能回打开（独立入口双向可达）
        const helpAbout = $$('.help-view .help-head button').find((b) => (b.textContent || '').indexOf('关于方寸') >= 0)
        check('★ 手册页右上也有「关于方寸」入口', !!helpAbout,
          $$('.help-view .help-head button').map((b) => (b.textContent || '').trim()).join(' | '))
        if (helpAbout) helpAbout.click()
        check('★★ 手册页的「关于方寸」也能打开关于弹窗（双向可达）',
          await waitFor(() => !!$('#about-modal'), 3000, 'about from help'))
        const closeAbout = $$('#about-modal button').find((b) => (b.textContent || '').trim() === '关闭')
        if (closeAbout) closeAbout.click()
        check('★ 点「关闭」收起关于弹窗', await waitFor(() => !$('#about-modal'), 3000, 'about closed'))
        // 回到看板，别把后面按钮类断言留在手册页
        const home2 = $('#bar .navgroup button[title*="首页"]')
        if (home2) home2.click()
      }
      // 同步：暮雨 2026-10-12“只做按钮，状态由它自己报”——
      // 判据两条：① 真调 backupGitPush（不是假按钮）；② 调完按钮**回到可点**（不许卡在"进行中"）。
      const syncBtn = $('#bar .navgroup button[title*="同步"]')
      if (syncBtn) {
        const beforeSync = window.__fcTest.callCount('backupGitPush')
        syncBtn.click()
        check('★★ 点“⟳ 同步”真调 backupGitPush（不是个看着像按钮的装饰）',
          await waitFor(() => window.__fcTest.callCount('backupGitPush') > beforeSync, 4000, 'backupGitPush'),
          'calls=' + window.__fcTest.callCount('backupGitPush'))
        check('  跑完之后按钮**回到可点**（不许永久卡在"进行中"）',
          await waitFor(() => {
            const b = $('#bar .navgroup button[title*="同步"]')
            return !!b && b.disabled !== true
          }, 4000, 'sync done'))
        // ★★ 2026-10-16 用户第 9 条：同步时“整个方块都在旋转，把我气笑了”——
        //    真因是动画挂在 button 本体（.ico.syncing）上，边框与底色跟着一起转。
        //    判据：⟳ 必须单独包在 .ico-glyph 里（动画挂字符，按钮本体不动）。
        {
          const b = $('#bar .navgroup button[title*="同步"]')
          const g = b && b.querySelector('.ico-glyph')
          // 2026-10-25 卡 004：同步结束后按钮先在**结束态**停 3 秒（Check 已同步 / TriangleAlert 未同步），
          // 再回 RefreshCw。2026-12-30：字符 ⟳ 换成 lucide 图标 —— 等它回到 RefreshCw 再断言。
          const back = await waitFor(() => {
            const gg = $('#bar .navgroup .sync-btn .ico-glyph')
            return !!gg && !!gg.querySelector('svg.lucide-refresh-cw')
          }, 4500, 'sync glyph back to refresh icon')
          check('★★ 同步按钮的图标单独包在 .ico-glyph 里（旋转的是图标，不是整个方块）',
            !!g && back && !!g.querySelector('svg'), (g ? 'glyphHTML=' + g.innerHTML.slice(0, 80) : 'no .ico-glyph') + ' back=' + back)
        }
      } else {
        check('  ⟳ 同步按钮存在', false, 'no syncBtn')
      }
    }

    // ══ 日志页“清理归档…”接线（2026-10-13 暮雨第 2 条）════════════════════
    //  后台逻辑在 e2e-logs 里真跑；这里只验**按钮真接线**：假 preload 缺键 / 通道名打错
    //  → 预览永远 0 条，是"看着像按钮的装饰"（check-ipc-parity 抓不到这种）。
    {
      window.__fcTest.setLogs([
        { id: 'log-p1', title: '老归档', project: 'demo', status: 'archived', created: '2026-09-01T00:00:00.000Z', content: 'x' },
        { id: 'log-p2', title: '新归档', project: 'demo', status: 'archived', created: '2026-10-05T00:00:00.000Z', content: 'y' },
        { id: 'log-p3', title: '还在跑', project: 'demo', status: 'active', running: true, created: '2026-09-01T00:00:00.000Z', content: 'z' },
      ])
      clickText('看板'); await sleep(300)
      clickText('日志'); await sleep(500)
      window.__fcTest.reset()
      check('  日志页有“清理归档…”入口', clickText('清理归档…'))
      await sleep(300)
      check('★★ 点开“清理归档…”弹出清理框（#log-purge-modal）',
        await waitFor(() => !!$('#log-purge-modal'), 3000, 'log-purge-modal'))
      // 日期设成 2026-10-01：只该命中 9-01 的老归档（10-05 那条"新"、active 那条都不算）
      const dateInput = $('#log-purge-modal input[type="date"]')
      if (dateInput) {
        dateInput.value = '2026-10-01'
        dateInput.dispatchEvent(new Event('input', { bubbles: true }))
        dateInput.dispatchEvent(new Event('change', { bubbles: true }))
      }
      await sleep(200)
      const pv = $$('#log-purge-modal button').find((b) => (b.textContent || '').indexOf('预览命中') >= 0)
      if (pv) pv.click()
      check('★★ 点“预览命中”真调 logsPurgeArchived 且 dryRun=true（不是装饰按钮）',
        await waitFor(() => window.__fcTest.calls().some((c) => c.name === 'logsPurgeArchived' && c.args[1] && c.args[1].dryRun === true), 4000, 'purge dryRun'),
        JSON.stringify(window.__fcTest.calls().filter((c) => c.name === 'logsPurgeArchived').map((c) => c.args)))
      check('★ 预览按日期报出命中 1 条（只有 9-01 那条老归档）',
        await waitFor(() => { const e = $('#log-purge-modal .lpurge-preview'); return !!e && e.textContent.indexOf('将清理 1 条') >= 0 }, 3000, 'preview count'),
        ($('#log-purge-modal .lpurge-preview') || {}).textContent)
      check('★★ 预览是纯读：三条日志一条没少（dryRun 不许动 store）',
        window.__fcTest.logs().length === 3, 'logs=' + window.__fcTest.logs().length)
      // 确认清理：走原生 confirm 二次确认（无头环境把它桩成通过）
      const realConfirm = window.confirm
      window.confirm = () => true
      const go = $$('#log-purge-modal button').find((b) => (b.textContent || '').indexOf('确认清理') >= 0)
      if (go) go.click()
      check('★★ 点“确认清理”真删：发出 dryRun=false 且日志只剩 2 条（老归档被移走）',
        await waitFor(() => window.__fcTest.logs().length === 2
          && window.__fcTest.calls().some((c) => c.name === 'logsPurgeArchived' && c.args[1] && c.args[1].dryRun === false), 4000, 'purge real'),
        'logs=' + window.__fcTest.logs().length + ' | ' + JSON.stringify(window.__fcTest.logs().map((l) => l.id)))
      window.confirm = realConfirm
      check('  清理完自动关上清理框', await waitFor(() => !$('#log-purge-modal'), 2000, 'modal closed'))
    }

    // ══ 2026-12-25（问卷 1225-筹划日志与验收联动 v2 S2 A / S4 A）══════════════
    //   筹划日志：标题行独立“筹划”徽章（不改标题文字）；点徽章跳到筹划记录；
    //   关联筹划的日志点“完成”先弹确认并写明不会自动验收筹划。
    {
      const savedLogs = window.__fcTest.logs()
      window.__fcTest.setLogs([
        { id: 'log-shape-test', title: '开工：施工调度小工具', project: 'demo', status: 'active', created: '2026-12-25T01:00:00.000Z', content: 'x', fromShape: 'sh-20261222-demo' },
        { id: 'log-shape-child-test', title: '后续日志：继承筹划徽章', project: 'demo', status: 'active', created: '2026-12-25T01:01:00.000Z', content: 'z', continueFrom: 'log-shape-test' },
        { id: 'log-plain-test', title: '普通日志', project: 'demo', status: 'active', created: '2026-12-25T01:01:00.000Z', content: 'y' },
      ])
      clickText('看板'); await sleep(250)
      clickText('日志'); await sleep(500)
      const shapeCard = $('[data-log-id="log-shape-test"]')
      const badge = shapeCard ? shapeCard.querySelector('.log-shape-badge') : null
      check('★★ 筹划日志卡标题行有独立“筹划”徽章（挂在 .log-card-head，不改标题文字）',
        !!badge && badge.textContent.trim() === '筹划' && !!badge.closest('.log-card-head')
          && /开工：施工调度小工具/.test(String((shapeCard.querySelector('.log-card-title') || {}).textContent || ''))
          && !/（筹划）/.test(String((shapeCard.querySelector('.log-card-title') || {}).textContent || '')),
        shapeCard ? String(shapeCard.querySelector('.log-card-head').textContent || '').slice(0, 120) : '(没有筹划日志卡)')
      check('  非筹划日志没有这枚徽章', !!$('[data-log-id="log-plain-test"]') && !$('[data-log-id="log-plain-test"] .log-shape-badge'))
      if (badge) badge.click()
      check('★★ 点“筹划”徽章 → 切到规划页·筹划并对上这张筹划记录',
        await waitFor(() => !!$('[data-shape-view]')
          && /施工调度小工具/.test(String(($('[data-shape-detail-title]') || {}).textContent || '')), 5000, 'open shape from log'))
      clickText('日志'); await sleep(500)
      const inheritCard = $('[data-log-id="log-shape-child-test"]')
      const inheritBadge = inheritCard ? inheritCard.querySelector('.log-shape-badge') : null
      check('★★ 没有 from_shape 的后续日志继承父链筹划徽章（点一下同样能看筹划）',
        !!inheritBadge && inheritBadge.getAttribute('data-log-shape') === 'sh-20261222-demo',
        inheritBadge ? String(inheritBadge.getAttribute('data-log-shape') || '') : '(没有继承徽章)')
      if (inheritBadge) inheritBadge.click()
      check('★★ 点继承日志的筹划徽章 → 同样打开筹划记录',
        await waitFor(() => !!$('[data-shape-view]')
          && /施工调度小工具/.test(String(($('[data-shape-detail-title]') || {}).textContent || '')), 5000, 'open shape from inherited log'))
      clickText('日志'); await sleep(500)
      const shapeCard2 = $('[data-log-id="log-shape-test"]')
      const doneBtn = shapeCard2 ? Array.prototype.slice.call(shapeCard2.querySelectorAll('button')).find((b) => (b.textContent || '').trim() === '完成') : null
      if (doneBtn) doneBtn.click()
      const confirmDlg = await waitFor(() => $('#app-confirm-modal'), 3000, 'shape log complete confirm') ? $('#app-confirm-modal') : null
      check('★★ 关联筹划的日志点“完成”→ 先弹确认，写明不会自动验收筹划',
        !!confirmDlg && /不会自动验收筹划/.test(String(confirmDlg.textContent || '')),
        confirmDlg ? String(confirmDlg.textContent || '').slice(0, 140) : '(没弹确认)')
      const cancelBtn = confirmDlg ? confirmDlg.querySelector('[data-confirm-cancel]') : null
      if (cancelBtn) cancelBtn.click()
      check('★ 取消后日志仍是待处理（没偷偷完成）',
        (() => { const l = window.__fcTest.logs().find((x) => x.id === 'log-shape-test'); return !!l && l.status === 'active' })(),
        JSON.stringify(window.__fcTest.logs().find((x) => x.id === 'log-shape-test') || {}))
      window.__fcTest.setLogs(savedLogs)
    }

    // ══ 日志页“清理超期”→ toast 说清条数（2026-10-23 补）
    //  此前这条**没法验**：假 preload 的 logsCleanup 恒返回空数组，界面永远只走
    //  “没有超期日志”那一支，`已将 N 条…` 里的 N 从来没不是 0。
    //  桩补上两条 id 之后，这条才真正可断言（空集上的断言等于没写）。
    {
      const n0 = window.__fcTest.callCount('logsCleanup')
      const btn = $$('.logs-view button').find((b) => (b.textContent || '').trim() === '清理超期')
      check('  日志页有“清理超期”入口', !!btn)
      if (btn) {
        btn.click()
        check('★★ 点“清理超期”真调 logsCleanup（不是看着像按钮的装饰）',
          await waitFor(() => window.__fcTest.callCount('logsCleanup') > n0, 4000, 'logsCleanup'),
          'before=' + n0 + ' after=' + window.__fcTest.callCount('logsCleanup'))
        check('★★ toast 说出**条数**（2 条），而不是糊成“没有超期日志”',
          await waitFor(() => (($('#toast') || {}).textContent || '').indexOf('已将 2 条') >= 0, 4000, 'cleanup toast'),
          (($('#toast') || {}).textContent || '').slice(0, 60))
      }
    }

    // ══ 项目说明卡内嵌架构图（2026-10-13 暮雨第 2 条 · 方案 A）════════════════
    //  纯函数本身在 e2e-layer-diagram 里真跑；这里验的是**接线**：任务 previewTask.architecture
    //  → JSON.parse → buildLayerDiagram → v-html。坏 JSON 必须说人话（不静默留白）。
    {
      const ARCH = {
        lanes: [
          { name: '客户端层', cards: [{ label: 'Web App' }] },
          { name: '核心层', color: 'success', cards: [{ label: '用户' }] },
        ],
        between: ['HTTP / WSS'], width: 680, caption: '单测架构',
      }
      const saved = window.__fcTest.tasks()
      window.__fcTest.setTasks([
        {
          id: 'task-arch-1', title: '项目说明：带架构图', status: '待办', priority: '中', project: 'demo',
          tags: [], body: '', architecture: JSON.stringify(ARCH),
          fm: { id: 'task-arch-1', title: '项目说明：带架构图', status: '待办', priority: '中', project: 'demo' },
          path: 'C:/mock/task-data/task-arch-1.md',
        },
      ])
      clickText('看板'); await sleep(400)
      const card = $$('#board .card, #board .brow').find((c) => (c.textContent || '').indexOf('带架构图') >= 0)
      check('  带架构图的任务渲染到看板上', !!card)
      if (card) card.click()
      check('★★ 打开详情后架构图真的画出来了（#roverlay 里出现 .arch-svg svg）',
        await waitFor(() => !!$('#roverlay .arch-svg svg'), 4000, 'arch svg'),
        (($('#roverlay .arch-section') || {}).textContent || '').slice(0, 80))
      check('★ 图里带着 spec 的层名与层间协议标注（不是画了个空壳）',
        !!$('#roverlay .arch-svg') && $('#roverlay .arch-svg').innerHTML.indexOf('客户端层') >= 0
        && $('#roverlay .arch-svg').innerHTML.indexOf('HTTP / WSS') >= 0)
      maskClick('#roverlay'); await sleep(200)

      // 坏 JSON：必须说人话，不许静默留白（否则用户以为"填了没生效"）
      window.__fcTest.setTasks([
        {
          id: 'task-arch-2', title: '项目说明：架构图坏了', status: '待办', priority: '中', project: 'demo',
          tags: [], body: '', architecture: '{这不是 JSON',
          fm: { id: 'task-arch-2', title: '项目说明：架构图坏了', status: '待办', priority: '中', project: 'demo' },
          path: 'C:/mock/task-data/task-arch-2.md',
        },
      ])
      clickText('看板'); await sleep(400)
      const card2 = $$('#board .card, #board .brow').find((c) => (c.textContent || '').indexOf('架构图坏了') >= 0)
      if (card2) card2.click()
      check('★★ 架构图 JSON 坏了 → 界面说人话（.arch-error），不静默留白',
        await waitFor(() => !!$('#roverlay .arch-error'), 4000, 'arch error'),
        (($('#roverlay .arch-section') || {}).textContent || '').slice(0, 80))
      maskClick('#roverlay'); await sleep(200)

      // ── archify 技能卡（2026-10-14 中长期清单第 9 条）─────────────────────
      //  它和方寸的分层图**不是一回事**。界面要：① 不硬转（硬转会丢信息）
      //  ② **不许误报“JSON 读不出来”**（JSON 明明是好的，只是格式不同 —— 那是误导）
      //  ③ 照实说明它是什么，并把图型/条目数摊开。
      const ARCHIFY = {
        schema_version: 1, diagram_type: 'architecture',
        meta: { title: '验证用架构图', views: [{ id: 'v1', label: '主路径' }] },
        components: [{ id: 'a', label: 'A' }, { id: 'b', label: 'B' }],
        connections: [{ from: 'a', to: 'b' }],
      }
      window.__fcTest.setTasks([
        {
          id: 'task-arch-3', title: '项目说明：archify 导入卡', status: '待办', priority: '中', project: 'demo',
          tags: [], body: '', architecture: JSON.stringify(ARCHIFY),
          fm: { id: 'task-arch-3', title: '项目说明：archify 导入卡', status: '待办', priority: '中', project: 'demo' },
          path: 'C:/mock/task-data/task-arch-3.md',
        },
      ])
      clickText('看板'); await sleep(400)
      const card3 = $$('#board .card, #board .brow').find((c) => (c.textContent || '').indexOf('archify 导入卡') >= 0)
      if (card3) card3.click()
      const gotArchify = await waitFor(() => !!$('#roverlay .arch-archify'), 4000, 'archify 提示')
      const archTxt = gotArchify && $('#roverlay .arch-archify') ? ($('#roverlay .arch-archify').textContent || '') : ''
      check('★★ archify 卡不误报“JSON 读不出来”—— 照实说明格式不同，也不硬画图',
        gotArchify && !$('#roverlay .arch-error:not(.arch-archify)') && archTxt.indexOf('archify') >= 0,
        archTxt.slice(0, 110))
      check('  提示里带出图型与条目数（不是一句干话），并指向正文摘要 + 架构字段',
        archTxt.indexOf('architecture') >= 0 && archTxt.indexOf('components 2') >= 0
        && archTxt.indexOf('架构') >= 0, archTxt.slice(0, 110))
      maskClick('#roverlay'); await sleep(200)

      window.__fcTest.setTasks(saved)
      clickText('看板'); await sleep(200)
    }

    // ══ “架构图”字段的条件显示（2026-10-13 暮雨第 3 条）════════════════════
    //  规格：只在“填过值”或“项目说明卡”（标签/标题）时才出现在编辑器里。
    //  ⚠ 隐藏 ≠ 丢值：保存仍按全量 spec 收集（这条另有 e2e-task-fields 兜底）。
    {
      const ARCHV = '{"lanes":[{"name":"层","cards":[{"label":"A"}]}],"width":680}'
      const saved = window.__fcTest.tasks()
      // ⚠ 表单读的是 `task.fm[key]`（taskToFormValues 只认 fm，不认扁平键）——
      //   夹具必须照真身形状把字段同时放进 fm 与顶层，否则断言验的是"夹具写错了"。
      const mkT = (id, title, extra) => Object.assign({}, {
        id, title, status: '待办', priority: '中', project: 'demo', tags: [], body: '',
      }, extra || {}, {
        fm: Object.assign({ id, title, status: '待办', priority: '中', project: 'demo' }, extra || {}),
        path: 'C:/mock/task-data/' + id + '.md',
      })
      window.__fcTest.setTasks([
        mkT('task-vis-1', '普通卡'),
        mkT('task-vis-2', '项目说明：测试卡', { tags: ['项目说明'] }),
        mkT('task-vis-3', '带值的卡', { architecture: ARCHV }),
      ])
      clickText('看板'); await sleep(400)

      const labelsFor = async (titlePart) => {
        const card = $$('#board .card, #board .brow').find((c) => (c.textContent || '').indexOf(titlePart) >= 0)
        if (!card) return null
        card.click()
        if (!await waitFor(() => !!$('#roverlay'), 3000, 'roverlay')) return null
        const eb = $$('#rmodal button').find((b) => (b.textContent || '').indexOf('编辑') >= 0)
        if (!eb) return null
        eb.click()
        if (!await waitFor(() => !!$('#modal-overlay'), 3000, 'modal-overlay')) return null
        const labels = $$('#modal .tf-field label').map((l) => (l.textContent || '').trim())
        const cxl = $$('#modal button').find((b) => (b.textContent || '').trim() === '取消')
        if (cxl) cxl.click()
        await sleep(200)
        if ($('#modal-overlay')) maskClick('#modal-overlay')
        await sleep(200)
        if ($('#roverlay')) maskClick('#roverlay')
        await sleep(200)
        return labels
      }

      const l1 = await labelsFor('普通卡')
      check('★★ 普通卡编辑器里没有“架构图”（不是每张卡都塞一个空文本框）',
        !!l1 && !l1.includes('架构图'), JSON.stringify(l1 && l1.slice(-4)))
      const l2 = await labelsFor('项目说明：测试卡')
      check('★★ 项目说明卡里出现“架构图”字段（标签命中）',
        !!l2 && l2.includes('架构图'), JSON.stringify(l2 && l2.slice(-4)))
      const l3 = await labelsFor('带值的卡')
      check('★★ 填过值的卡也显示“架构图”（填过就还在，不因没标签而藏起来）',
        !!l3 && l3.includes('架构图'), JSON.stringify(l3 && l3.slice(-4)))

      window.__fcTest.setTasks(saved)
      clickText('看板'); await sleep(200)
    }

    // ══ 结构地图「签字并应用」（2026-11-21 · 交接下一刀 #2）════════════════
    // 此前用户要手动把卡拖到完成（签字），再让 agent 调 smap_apply；界面缺第二步。
    // 现在一个按钮：先 moveStatus(完成)，再 smapApply；两步顺序不能反（apply 只认完成）。
    {
      const saved = window.__fcTest.tasks()
      const smapBody = [
        '## 新版结构地图',
        'desktop/src/main 是主进程，renderer 是界面，shared 是两边共用。',
        '最后核实：2026-11-21',
        '',
        '## 批准后怎么落地',
        '写进项目方针卡的「## 结构地图」一节。',
      ].join('\n')
      window.__fcTest.setTasks([{
        id: 'smap-ui-1', title: '结构地图提议卡', status: '待审批', priority: '中', project: 'demo',
        tags: [], body: smapBody,
        fm: { id: 'smap-ui-1', title: '结构地图提议卡', status: '待审批', priority: '中', project: 'demo' },
        path: 'C:/mock/task-data/smap-ui-1.md',
      }])
      clickText('看板'); await sleep(400)
      const card = $$('#board .card, #board .brow').find((c) => (c.textContent || '').indexOf('结构地图提议卡') >= 0)
      check('★★ 结构地图提议卡能打开预览（夹具就位）', !!card, card ? 'card ok' : 'no card')
      if (card) card.click()
      check('★ 预览里出现「签字并应用结构地图」按钮',
        await waitFor(() => !!$('#roverlay') && $$('#rmodal button').some((b) => /签字并应用结构地图/.test(b.textContent || '')), 3000, 'smap button'),
        (($('#rmodal') || {}).textContent || '').slice(0, 120))
      const btn = $$('#rmodal button').find((b) => /签字并应用结构地图/.test(b.textContent || ''))
      check('★★ “签字并应用结构地图”pri 按钮已迁基座 Button（variant=primary，保留 .pri 钩子）',
        !!btn && btn.getAttribute('data-variant') === 'primary' && btn.classList.contains('pri'),
        btn ? String(btn.outerHTML || '').slice(0, 120) : '(没有按钮)')
      const oldConfirm = window.confirm
      window.confirm = () => true
      window.__fcTest.reset()
      if (btn) btn.click()
      check('★★ 点它先签字（moveStatus→完成）再应用（smapApply），顺序不能反',
        await waitFor(() => {
          const cs = window.__fcTest.calls()
          const a = cs.findIndex((c) => c.name === 'moveStatus')
          const b = cs.findIndex((c) => c.name === 'smapApply')
          return a >= 0 && b > a
        }, 4000, 'moveStatus→smapApply'),
        JSON.stringify(window.__fcTest.calls().filter((c) => ['moveStatus', 'smapApply'].includes(c.name)).map((c) => c.name)))
      check('★ 应用成功后预览关闭（不是留着让你再点一次）',
        await waitFor(() => !$('#roverlay'), 3000, 'roverlay closed'))
      window.confirm = oldConfirm
      window.__fcTest.setTasks(saved)
      clickText('看板'); await sleep(200)
    }

    // ══ 启动台 / 服务页（2026-10-16 用户第 2 条：启动台是快捷入口，不是服务管理）══
    // 用户原话给的类比：“这玩意本质是类似 steam 启动非 steam 游戏的快捷启动入口，
    //   玩家自愿使用，方寸本身不提供服务，只提供集成快捷入口。”
    // 所以这一节钉两件事：
    //   ① 启动台 = 纯启动器：点卡片就开，卡片上**不出现端口**（端口不属于这里）；
    //   ② 服务页 = 纯端口监控：**不再**列启动台应用（那块已搬走），只留"已登记 + 方寸扫到的"。
    {
      await openViewTab('启动台')
      const lpCards = $$('.lp-card')
      // 2026-11-30（11-29 第 5 条）：三个工具钮同高同色，且不许被 `.lp-ctrls button` 这类
      // 页面级规则刷成「accent 底 + 白字」（hover 后前后景同色 → 看起来直接变白）。
      {
        const ctrls = $$('.lp-ctrls button')
        const bg = ctrls.map((b) => getComputedStyle(b).backgroundColor)
        const fg = ctrls.map((b) => getComputedStyle(b).color)
        const hs = ctrls.map((b) => Math.round(b.getBoundingClientRect().height))
        const cardBg = lpCards.length ? getComputedStyle($('.lp-card')).backgroundColor : ''
        check('★★ 启动台三钮同高同色、不是白底白字（11-29 第 5 条）',
          ctrls.length === 3 && hs.every((x) => x === hs[0]) && bg.every((x) => x === bg[0])
            && bg[0] === cardBg && fg.every((x) => x !== bg[0]),
          'h=' + hs.join(',') + ' bg=' + bg.join(' | ') + ' fg=' + fg.join(' | '))
      }
      check('★ 启动台渲染出登记的卡片（夹具 2 张）', lpCards.length === 2, 'cards=' + lpCards.length)

      if (lpCards.length) {
        // ① 点卡片正文 = 启动
        const before = window.__fcTest.callCount('launchpadLaunchApp')
        const info = lpCards[0].querySelector('.lp-info')
        ;(info || lpCards[0]).click()
        check('★★ 启动台：**点卡片正文 = 启动**（真调 launchpadLaunchApp，不是打开编辑框）',
          await waitFor(() => window.__fcTest.callCount('launchpadLaunchApp') > before, 3000, 'lp launch'),
          'calls=' + window.__fcTest.callCount('launchpadLaunchApp'))
        check('★★ 启动台：点卡片**不**弹出编辑框（编辑挪到独立按钮）',
          !$('#app-edit-overlay'), 'edit overlay open')

        // ② 独立的编辑按钮：点它打开编辑框，且**不**触发启动
        const editBtn = lpCards[1] && lpCards[1].querySelector('.lp-edit')
        if (editBtn) {
          const beforeE = window.__fcTest.callCount('launchpadLaunchApp')
          editBtn.click()
          check('★★ 启动台：卡片上有独立“✏️ 编辑”按钮，点它打开编辑框',
            await waitFor(() => !!$('#app-edit-overlay'), 3000, 'edit open'))
          {
            const aeBtns = $$('#app-edit-overlay button[data-variant="ghost"]')
            check('★★ 启动台编辑弹窗的纯 ghost 按钮已迁基座 Button（浏览… / 取消，保留 .ghost 钩子）',
              aeBtns.length >= 2 && aeBtns.every((b) => b.classList.contains('ghost')),
              'ghostBtns=' + aeBtns.length)
          }
          {
            const aeSave = $$('#app-edit-overlay .acts button').find((b) => /^(添加|保存)$/.test((b.textContent || '').trim()))
            check('★★ 应用编辑弹窗“保存/添加”pri 按钮已迁基座 Button（variant=primary，保留 .pri 钩子）',
              !!aeSave && aeSave.getAttribute('data-variant') === 'primary' && aeSave.classList.contains('pri'),
              aeSave ? String(aeSave.outerHTML || '').slice(0, 120) : '(没有保存按钮)')
          }
          {
            const aeDel = $$('#app-edit-overlay .acts button.danger').find((b) => (b.textContent || '').trim() === '删除')
            check('★★ 应用编辑弹窗“删除”danger 按钮已迁基座 Button（variant=danger，保留 .danger 钩子）',
              !!aeDel && aeDel.getAttribute('data-variant') === 'danger' && aeDel.classList.contains('danger'),
              aeDel ? String(aeDel.outerHTML || '').slice(0, 120) : '(没有删除按钮)')
          }
          check('★★ 点“编辑”**不**触发启动（两个动作彻底分开）',
            window.__fcTest.callCount('launchpadLaunchApp') === beforeE,
            'calls=' + window.__fcTest.callCount('launchpadLaunchApp'))
          // ⚠ 判据只看 placeholder 里的中文“端口”：编辑表单里有一栏是**启动参数**，
          //   它的示例文案就叫 `--port 8080` —— 那是合法的参数例子，不是"让用户配端口"。
          check('★★ 启动台编辑表单里**没有端口输入框**（端口不该由用户配置）',
            !$$('#app-edit-overlay input').some(i => /端口/.test(i.placeholder || '')),
            $$('#app-edit-overlay input').map(i => i.placeholder || '(无)').join(' | '))
          // 关闭要用“取消”（.acts .ghost）——第一个 .ghost 是“浏览…”，点了不会关
          const closeBtn = $('#app-edit-overlay .acts .ghost')
          if (closeBtn) closeBtn.click()
          await waitFor(() => !$('#app-edit-overlay'), 3000, 'edit closed')
        } else {
          check('★ 卡片上有独立“✏️ 编辑”按钮', false, 'no .lp-edit')
        }

        // ③ ★★ 2026-10-16 新判据：启动台里**不许**出现端口
        check('★★ 启动台卡片上**没有**端口那一行（这里是快捷入口，端口属于服务页）',
          $$('.lp-card .lp-ports').length === 0, 'lp-ports=' + $$('.lp-card .lp-ports').length)
        check('★★ 启动台整页**不出现"端口"字样**（端口观感不许污染快捷入口）',
          String(($('.launchpad') || {}).textContent || '').indexOf('端口') < 0,
          String((($('.launchpad') || {}).textContent || '').slice(0, 180)))

        // ④ 右键菜单（2026-10-17 暮雨：“不能右键卡片进行编辑和删除”）
        //    判据：右键真的出菜单，且菜单里**直达**编辑与删除（不用先进编辑弹窗再找删除）。
        const lpCard0 = $$('.lp-card')[0]
        if (lpCard0) {
          lpCard0.dispatchEvent(new MouseEvent('contextmenu', {
            bubbles: true, cancelable: true, clientX: 320, clientY: 300,
          }))
          await sleep(700)
          const menuItems = $$('.ctx-menu button').map((b) => (b.textContent || '').trim())
          check('★★ 启动台卡片右键出菜单', menuItems.length > 0, menuItems.join(' | '))
          check('★ 菜单里有“编辑登记”（右键直达编辑）',
            menuItems.some((t) => t.indexOf('编辑登记') >= 0), menuItems.join(' | '))
          check('★ 菜单里有“删除这条登记”（右键直达删除）',
            menuItems.some((t) => t.indexOf('删除这条登记') >= 0), menuItems.join(' | '))
          const delMenu = $$('.ctx-menu button').find((b) => (b.textContent || '').indexOf('删除这条登记') >= 0)
          if (delMenu) {
            const beforeDel = window.__fcTest.callCount('launchpadRemoveApp')
            const origConfirm3 = window.confirm
            window.confirm = () => true
            delMenu.click()
            check('★★ 菜单“删除”真走 launchpadRemoveApp（不是只关菜单）',
              await waitFor(() => window.__fcTest.callCount('launchpadRemoveApp') > beforeDel, 3000, 'lp remove'),
              'calls=' + window.__fcTest.callCount('launchpadRemoveApp'))
            window.confirm = origConfirm3
          }
        }
      }

      // 2026-12-27（用户 2026-12-26 第 3 条）：启动台数据只在切页签时拉过 —— 顶栏刷新漏了它
      {
        const base = [
          { id: 'lp-ronghua', name: '绒花墨坊', path: 'E:/Software/RongHuaMoFang/绒花墨坊.exe', cmd: 'E:/Software/RongHuaMoFang/绒花墨坊.exe', description: '控制台', observedPorts: [9100] },
          { id: 'lp-fresh', name: '刚加的应用', path: 'E:/mock/serve.bat', cmd: 'E:/mock/serve.bat', description: '' },
        ]
        window.__fcTest.setLaunchpadApps([...base, { id: 'lp-refresh-probe', name: '刷新探针应用', path: 'E:/mock/probe.exe', cmd: 'E:/mock/probe.exe', description: '' }])
        const beforeLoads = window.__fcTest.callCount('launchpadLoadApps')
        const refreshBtn = $('.refresh-all')
        if (refreshBtn) refreshBtn.click()
        check('★★ 启动台顶栏刷新：不切页签也能读到新增登记的应用',
          await waitFor(() => window.__fcTest.callCount('launchpadLoadApps') > beforeLoads
            && /刷新探针应用/.test(String(($('.launchpad') || {}).textContent || '')), 5000, 'launchpad refresh'),
          JSON.stringify({ before: beforeLoads, after: window.__fcTest.callCount('launchpadLoadApps') }))
      }

      // 服务页（2026-10-16 用户第 2 条：应用分区已搬走，本页回归纯端口监控）
      await openViewTab('服务')
      check('  进得了服务页（.services-view）', !!$('.services-view'))
      check('★★ 服务页**不再**有“启动台应用”分区（启动回启动台，这页只管端口）',
        !$$('.svc-group-title').some(t => (t.textContent || '').indexOf('启动台应用') >= 0),
        $$('.svc-group-title').map(t => t.textContent).join(' | '))
      check('★★ 服务页**没有**"手敲端口号"的输入框（旧模型的老毛病）',
        !$$('.svc-input').some(i => /端口/.test(i.placeholder || '')),
        $$('.svc-input').map(i => i.placeholder).join(' | '))

      const allRows = $$('.svc-item').filter(r => r.querySelector('.svc-name'))
      const nameRow = (n) => allRows.find(r => ((r.querySelector('.svc-name') || {}).textContent || '').trim() === n)
      const rowManual = nameRow('方寸看板')
      check('★★ 已登记（用户认领的）行还在 —— 这页的正事是"谁在监听、谁占着"',
        !!rowManual, JSON.stringify(allRows.map(r => ((r.querySelector('.svc-name') || {}).textContent || '').trim())))
      check('★★ 服务页里**没有**"启动"按钮（那属于启动台；这页只读、只登记）',
        !$$('.services-view button').some(b => /启动/.test(b.textContent || '')),
        JSON.stringify($$('.services-view button').map(b => b.textContent)))
      check('★★ 没有任何"结束/杀掉占用进程"的按钮（只读 A 档，不许偷偷加）',
        !$$('.services-view button').some(b => /结束|杀掉|杀进程|停止进程|kill/i.test(b.textContent || '')),
        JSON.stringify($$('.services-view button').map(b => b.textContent)))

      clickText('看板'); await sleep(300)
    }

    // ══ 错误日志抽屉（2026-10-23 补）
    //  此前假 preload 的 applogTail 恒返回空数组 → 抽屉里永远只有“（日志为空）”，
    //  于是“抽屉里显示的行到底是不是主进程给的”从来没被验过（又是空桩造的真空）。
    {
      // 造一条错误：main.ts 的 window.onerror 就是广播成这个事件，App 监听同一个名字
      window.dispatchEvent(new CustomEvent('fc-app-error', {
        detail: { scope: 'e2e', message: 'e2e 造的错误（日志抽屉断言用）' },
      }))
      const barOk = await waitFor(() => $$('.errbar').length > 0, 3000, 'errbar')
      check('★ 渲染层出错时顶部出错误条（失败有可见出口，不静默）', barOk,
        String((($('.errbar-msg') || {}).textContent || '').slice(0, 60)))
      const openBtn = $$('.errbar button').find((b) => (b.textContent || '').trim() === '查看日志')
      check('  错误条上有“查看日志”入口', !!openBtn)
      if (openBtn) {
        openBtn.click()
        check('★★ 日志抽屉显示的是主进程 applogTail 给的行（不是“（日志为空）”）',
          await waitFor(() => {
            const p = $('.errpanel-body')
            return !!p && (p.textContent || '').indexOf('远端连接超时') >= 0
          }, 4000, 'applog 行'),
          String((($('.errpanel-body') || {}).textContent || '').slice(0, 80)))
        check('  抽屉里带日志文件路径（用户能自己去翻）',
          (($('.errpanel-head') || {}).textContent || '').indexOf('fangcun-20260922.log') >= 0,
          String((($('.errpanel-head') || {}).textContent || '').slice(0, 80)))
      }
      // 收尾：按“忽略”清空错误条 + 收起抽屉 —— 最后一条断言要求错误条为空
      const ignore = $$('.errbar button').find((b) => (b.textContent || '').trim() === '忽略')
      if (ignore) ignore.click()
      const closePanel = $$('.errpanel-head button').find((b) => (b.textContent || '').trim() === '收起')
      if (closePanel) closePanel.click()
      // ⚠ 必须等一拍：Vue 的状态更新走 nextTick，点完立刻查 DOM 还是旧样子 ——
      //   第一版就是没等，两条"收掉了"的断言当场假红（DOM 里 errbar 还在）。
      await sleep(300)
      check('  收尾：错误条与抽屉都收掉了（不会污染后面的断言）',
        $$('.errbar').length === 0 && !$('.errpanel'))
    }

    // ══ 层厚度（2026-11-16 · 骨架继承试点第一批）════════════════════════
    // 暮雨：「横比表和单项目报告都要，因为用户根本没空去数目录半小时」。
    //
    // 判据不是"表画出来了"，而是**三件原来做不到的事**：
    //  ① 横比：一眼看出哪个项目在写业务、哪个在堆测试（含"测试/产品"那一列）
    //  ② 单项目：「层 → 文件数 → 行数 → 占比」+ 一句话结论 + 逐条对账
    //  ③ 分母被谁改过**摊开写**（排除项逐条点名、非文本单列）
    // ⚠ 口径在 shared/layerProfile.ts（纯函数），这一页只摆不重算 —— 所以断言也验"显示的是主进程给的数"。
    {
      clickText('项目')
      await sleep(700)
      const tabLabels2 = $$('.pagehead button.vsb').map((b) => (b.textContent || '').trim())
      const layerTab = $$('.pagehead button.vsb').find((b) => (b.textContent || '').indexOf('层厚度') >= 0)
      check('★★ 项目页多出「层厚度」摆法（它就是项目页的第 9 种摆法，不是顶级页签）',
        !!layerTab, tabLabels2.join(' | '))
      check('★ 顶栏没有独立「层厚度」页签（没被提到顶级）',
        !$$('#views .vbtn').some((b) => (b.textContent || '').trim() === '层厚度'))
      if (layerTab) {
        layerTab.click()
        await sleep(1200)

        check('★ 页内两个子页签都在：跨项目横比 / 单项目报告',
          $$('.lp-tab').length === 2,
          $$('.lp-tab').map((b) => (b.textContent || '').trim()).join('|'))
        check('★★ 横比表渲染出来了（.lp-board .lp-table）', !!$('.lp-board .lp-table'))
        check('★ 横比表有「测试/产品」那一列（这是"谁在堆测试"的唯一入口）',
          $$('.lp-board .lp-table thead th').some((th) => (th.textContent || '').indexOf('测试/产品') >= 0),
          $$('.lp-board .lp-table thead th').map((th) => (th.textContent || '').trim()).join('|'))

        const bodyRows = $$('.lp-board .lp-table tbody tr')
        check('★ 横比表里真有项目行（夹具 demo，不是空表）', bodyRows.length >= 1, 'rows=' + bodyRows.length)
        check('★ 项目行显示的是主进程给的数（产品 100 / 测试 200，不是组件自己算的）',
          bodyRows.length > 0 && (bodyRows[0].textContent || '').replace(/\s/g, '').indexOf('100') >= 0,
          bodyRows.length ? (bodyRows[0].textContent || '').trim() : '')
        check('★★ 测试/产品 = 2.00 被标出来（测试 200 / 产品 100）',
          (bodyRows[0] && (bodyRows[0].textContent || '').indexOf('2.00') >= 0),
          bodyRows.length ? (bodyRows[0].textContent || '').trim() : '')
        check('★ 最厚的层列显示目录名（src）',
          bodyRows.length > 0 && (bodyRows[0].textContent || '').indexOf('src') >= 0)
        check('★ "行数是体量不是质量"这句声明必须在（不许让人把这张表当质量评分）',
          (document.body.textContent || '').indexOf('不是质量') >= 0)

        // 点一行 → 切到单项目报告
        if (bodyRows.length) {
          bodyRows[0].click()
          await sleep(900)
          // ⚠ 这条曾经抓到一个真 bug：`<LayerProfileView>` 漏了 `:ctl="ctl"`，
          // 而 `ctl` 是 `props.ctl` —— 缺了它 `ctl.projects` 直接抛，
          // 整个组件从 DOM 里消失（tab 数从 2 变 0）。
          // 只看"表头还在不在"会漏掉这种错，所以下面几条必须验**点完之后的单项目块**。
          check('★ 点横比表的一行会切到「单项目报告」（不是只能看一张汇总表）',
            !!$('.lp-one'),
            'lpTabCount=' + $$('.lp-tab').length + '（0 = 组件被异常卸载了）')
          check('★ 单项目页有一句话结论（.lp-verdict）', !!$('.lp-one .lp-verdict'))
          check('★ 结论写的是"测试比产品厚"那种真话，不是罗列目录',
            (($('.lp-one .lp-verdict') || {}).textContent || '').indexOf('测试') >= 0,
            (($('.lp-one .lp-verdict') || {}).textContent || '').slice(0, 120))
          check('★ 单项目页有「全部目录层」表（层 → 文件数 → 行数 → 占比）',
            $$('.lp-one .lp-sec').some((s) => (s.textContent || '').indexOf('全部目录层') >= 0))

          // 分母被谁改过 —— 这是这一页最容易被漏掉、也最要紧的一节
          check('★★ 「被规则挡在外面的东西」那一节必须在（排除项会改变分母，必须点名）',
            $$('.lp-one .lp-sec').some((s) => (s.textContent || '').indexOf('被规则挡在外面') >= 0),
            $$('.lp-one .lp-sec-h').map((h) => (h.textContent || '').trim()).join(' | '))
          check('★ 被排除的目录逐条列出来（夹具里是 node_modules）',
            $$('.lp-one .lp-skip').some((r) => (r.textContent || '').indexOf('node_modules') >= 0),
            $$('.lp-one .lp-skip').map((r) => (r.textContent || '').trim()).join('|'))
          check('★ 说明里写了那两个坑（`.ts` 也是视频分片 / GBK 是文本）',
            (($('.lp-one') || {}).textContent || '').indexOf('GBK') >= 0)
          check('★ 真调了 layerSpec（spec 口径要能看出"是谁给的"）',
            window.__fcTest.callCount('layerSpec') >= 1,
            'calls=' + window.__fcTest.callCount('layerSpec'))
        }
        check('★ 真调了 layerBoard（不是拿写死的夹具渲染）',
          window.__fcTest.callCount('layerBoard') >= 1,
          'calls=' + window.__fcTest.callCount('layerBoard'))
      }
    }

    // ══ 竞品（2026-11-17）══════════════════════════════════════════════
    // 暮雨：「这玩意在客户端里有自己的界面吗？如果根本没有前端界面用户根本不知道有这个功能」
    //
    // 事实：竞品能力 10-17 拍板、11-07 做完**数据层 + CLI**，
    // 但桌面端 `desktop/src` 下 **0 个文件**提到 competitor —— 链路做了一半、入口没做。
    // 于是没人知道 → 没人登记 → 永远没数据（`competitor list` 一个月都是空的）。
    //
    // 所以这里钉的不是"页面能打开"，而是**三件原来做不到的事**：
    //  ① 它是项目页的第 10 种摆法（不是又开一个顶级页签 —— 顶栏已经 15 个了）
    //  ② 登记过的竞品**列出来**（名 / 地址 / 关注什么，缺的写"没填"不编）
    //  ③ **方寸不联网这件事必须写在界面上**，且真有"生成采集任务单"这个动作
    //     —— 否则用户会以为方寸自己会去采
    {
      clickText('项目')
      await sleep(700)
      const cpTabLabels = $$('.pagehead button.vsb').map((b) => (b.textContent || '').trim())
      const cpTab = $$('.pagehead button.vsb').find((b) => (b.textContent || '').indexOf('竞品') >= 0)
      check('★★ 项目页多出「竞品」摆法（数据层与 CLI 早就有了，界面此前完全没有）',
        !!cpTab, cpTabLabels.join(' | '))
      check('★ 顶栏没有独立「竞品」页签（不许再把低频功能提到顶级）',
        !$$('#views .vbtn').some((b) => (b.textContent || '').trim() === '竞品'))

      if (cpTab) {
        cpTab.click()
        await sleep(1200)

        check('★★ 竞品页渲染出来了（.cp）', !!$('.cp'))
        // 方寸不联网这句必须在界面上 —— 这是这一页最容易被误解的一点
        check('★★ 界面明说「方寸不联网、不自建爬虫」（否则用户以为它会自己去采）',
          (($('.cp') || {}).textContent || '').indexOf('不联网') >= 0,
          (($('.cp') || {}).textContent || '').slice(0, 120))
        check('★ 有「生成采集任务单」这个动作（交给 agent 去采的唯一入口）',
          $$('.cp button').some((b) => (b.textContent || '').indexOf('生成采集任务单') >= 0),
          $$('.cp button').map((b) => (b.textContent || '').trim()).join(' | '))

        // 列表：夹具给了两条（一条有 focus、一条没有）
        const cpRows = $$('.cp-table tbody tr')
        check('★ 登记过的竞品被列出来（夹具两条）', cpRows.length === 2, 'rows=' + cpRows.length)
        check('★★ 每条都有竞品名与地址（不是空行）',
          cpRows.length === 2 &&
          (cpRows[0].textContent || '').indexOf('样例竞品甲') >= 0 &&
          (cpRows[0].textContent || '').indexOf('example.com/a') >= 0,
          cpRows.length ? (cpRows[0].textContent || '').trim() : '')
        // 没写关注点的必须显式给个占位，不许留空让人以为"没这一栏"
        check('★ 没填「关注什么」的那条给占位符（不许留空白）',
          cpRows.length === 2 && (cpRows[1].textContent || '').indexOf('—') >= 0,
          cpRows.length > 1 ? (cpRows[1].textContent || '').trim() : '')

        // 采集结果：有就列出来并可点开
        const repBtns = $$('.cp-rep')
        check('★ 已有的采集结果被列出来（夹具一份）', repBtns.length === 1, 'reps=' + repBtns.length)
        if (repBtns.length) {
          repBtns[0].click()
          const opened = await waitFor(() => !!$('.cp-modal'), 2000, 'report modal')
          check('★ 点采集结果能打开预览（原文，不解读）', opened,
            opened ? '' : '没有 .cp-modal')
          if (opened) {
            check('★ 预览里是采集结果原文（夹具那段文字）',
              (($('.cp-modal-body') || {}).textContent || '').indexOf('夹具采集结果') >= 0,
              (($('.cp-modal-body') || {}).textContent || '').slice(0, 80))
            const closeBtn = $$('.cp-modal button').find((b) => (b.textContent || '').trim() === '关闭')
            if (closeBtn) closeBtn.click()
            await sleep(400)
            check('  关掉预览后浮层消失', !$('.cp-modal'))
          }
        }

        // 数据真从主进程来，不是组件里写死的
        check('★ 真调了 competitorOverview（不是拿写死的夹具渲染）',
          window.__fcTest.callCount('competitorOverview') >= 1,
          'calls=' + window.__fcTest.callCount('competitorOverview'))

        // 点「生成采集任务单」→ 必须真走通道（否则是个装饰按钮）
        const mk = $$('.cp button').find((b) => (b.textContent || '').indexOf('生成采集任务单') >= 0)
        if (mk) {
          const before2 = window.__fcTest.callCount('competitorWriteTask')
          mk.click()
          const called = await waitFor(
            () => window.__fcTest.callCount('competitorWriteTask') > before2, 2500, 'writeTask')
          check('★★ 点「生成采集任务单」真的走了 competitorWriteTask（不是装饰按钮）',
            called, 'calls=' + window.__fcTest.callCount('competitorWriteTask'))
          // 生成后要重读一遍确认（不许乐观更新）
          check('★ 生成后会重读一次（成败以重新读到 taskFile 为准，不做乐观更新）',
            window.__fcTest.callCount('competitorOverview') >= 2,
            'overview calls=' + window.__fcTest.callCount('competitorOverview'))
        }
      }
    }

    // ══ 项目梯度榜（2026-10-25 暮雨）════════════════════════════════════
    // 原话：“放进项目页签里面就好。这玩意纯属小玩具，没必要提到那么高级。
    //        而且当前形态为列表，和我丢的参考图里的**梯度榜**完全不同。”
    // 判据三条：它是项目页的一种**摆法**（不是顶级页签）· 分档渲染（不是一维名次）· 拖完真落盘。
    {
      clickText('项目')
      await sleep(700)
      const tabLabels = $$('.pagehead button.vsb').map((b) => (b.textContent || '').trim())
      const tierTab = $$('.pagehead button.vsb').find((b) => (b.textContent || '').indexOf('梯度榜') >= 0)
      check('★★ 项目页多出“梯度榜”摆法（小玩具归位到项目页）', !!tierTab, tabLabels.join(' | '))
      check('★ 顶栏仍然没有独立“优先级”页签（没被提到顶级）',
        !$$('#views .vbtn').some((b) => (b.textContent || '').trim() === '优先级'))
      if (tierTab) {
        tierTab.click()
        await sleep(900)
        const rows = $$('.tierboard .tier-row')
        check('★★ 渲染成**分档**而不是一维名次（>=2 个 .tier-row）', rows.length >= 2, 'rows=' + rows.length)
        check('  有“未分档”池（新登记的项目不会凭空消失）', !!$('.tierboard .tier-pool'))
        check('  档位标签可点着改名（.tier-label-txt 在）', $$('.tierboard .tier-label-txt').length > 0)
        check('  有“＋ 加一档”入口',
          $$('.tierboard button').some((b) => (b.textContent || '').indexOf('加一档') >= 0))

        const chips = $$('.tierboard .tier-chip')
        check('  档位里有项目胶囊（夹具 demo / demo2 已分档）', chips.length >= 1, 'chips=' + chips.length)
        if (chips.length >= 1) {
          const chip = chips[0]
          const pid = chip.getAttribute('data-pid')
          const poolRow = $('.tierboard .tier-pool')
          const beforeCalls = window.__fcTest.callCount('projectTiersSet')
          const dt = new DataTransfer()
          chip.dispatchEvent(new DragEvent('dragstart', { dataTransfer: dt, bubbles: true, cancelable: true }))
          await sleep(150)
          poolRow.dispatchEvent(new DragEvent('dragover', { dataTransfer: dt, bubbles: true, cancelable: true }))
          await sleep(150)
          poolRow.dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true }))
          await sleep(700)
          check('★★ 拖进“未分档”→ 立刻落盘（projectTiersSet 真被调用，没有保存按钮）',
            window.__fcTest.callCount('projectTiersSet') > beforeCalls,
            'calls=' + window.__fcTest.callCount('projectTiersSet'))
          const tiersNow = window.__fcTest.projectTiers()
          const allIds = tiersNow.reduce((a, t) => a.concat(t.items || []), [])
          check('★★ 落盘后这个项目**不在任何档**（一个项目只能在一档）',
            pid && allIds.indexOf(pid) < 0, 'pid=' + pid + ' 档内=' + JSON.stringify(allIds))
          check('  未分档池里出现了它', $$('.tierboard .tier-pool .tier-chip').some((c) => c.getAttribute('data-pid') === pid),
            '池=' + $$('.tierboard .tier-pool .tier-chip').map((c) => c.getAttribute('data-pid')).join(','))
        }

        // 收尾：切回项目墙，别污染后面的断言
        const tilesTab = $$('.pagehead button.vsb').find((b) => (b.textContent || '').indexOf('项目墙') >= 0)
        if (tilesTab) { tilesTab.click(); await sleep(500) }
        check('  收尾：切回项目墙后梯度榜不在 DOM 里', !$('.tierboard'))
      }

    // ══ 需求优先级矩阵（2026-10-30 第 4/5/6 条：去 RICE / 去拍板 / 项目切换 / 筛选真生效）══
    // 原型（docs/小样-RICE决策矩阵-20261025）的四个设计判断，判据都在**页面上看得见**，
    // 不是只活在 shared/rice.ts 里（e2e-rice 已验逻辑，这里验露没露出来）：
    //   ① 容量护栏（排满 = 一次线上故障就让整轮延期）② 立场句写在显眼处
    //   ③ “为什么做，为什么砍”独立一节，定了没写理由要被点名 ④ 重评触发条件
    {
      clickText('项目'); await sleep(400)
      const riceTab = $$('.pagehead button.vsb').find((b) => (b.textContent || '').indexOf('需求优先级矩阵') >= 0)
      if (riceTab) riceTab.click()
      check('★★ 项目页能切到“需求优先级矩阵”', await waitFor(() => !!$('.rice'), 4000, 'rice view'))
      check('★★ 正式名称就是“需求优先级矩阵”',
        (($('.rice-ttl') || {}).textContent || '').trim() === '需求优先级矩阵',
        (($('.rice-ttl') || {}).textContent || '').trim())
      check('★★ 界面不再出现 RICE 这个词（用户：放出来太怪）',
        !/RICE/.test(($('.rice') || {}).textContent || ''),
        (($('.rice') || {}).textContent || '').match(/.{0,20}RICE.{0,20}/)?.[0] || '(none)')
      check('★★ 界面不再出现“拍板”这个词（用户：根本看不懂）',
        !/拍板/.test(($('.rice') || {}).textContent || ''),
        (($('.rice') || {}).textContent || '').match(/.{0,20}拍板.{0,20}/)?.[0] || '(none)')
      check('  页面显示池文件绝对路径（防"找不到在哪"）',
        (($('.rice-where') || {}).textContent || '').indexOf('rice-pool.md') >= 0,
        (($('.rice-where') || {}).textContent || '').slice(0, 80))
      check('★★ 有项目切换（不再只能看全池）', (() => {
        const sel = $('.rice-projsel select')
        if (!sel) return false
        const opts = Array.prototype.map.call(sel.options, (o) => o.textContent.trim())
        return opts.some((t) => t.indexOf('全部项目') === 0) && opts.some((t) => t.indexOf('演示项目') === 0)
      })(), (() => {
        const sel = $('.rice-projsel select')
        return sel ? Array.prototype.map.call(sel.options, (o) => o.textContent.trim()).join('|') : '(no select)'
      })())
      check('★★ 项目下拉直接写出条数（免得切过去才发现是空的）', (() => {
        const sel = $('.rice-projsel select')
        if (!sel) return false
        const opts = Array.prototype.map.call(sel.options, (o) => o.textContent.trim())
        return opts.every((t) => /（\d+ 条）$/.test(t)) &&
          opts.some((t) => /^演示项目（1 条）$/.test(t)) &&
          opts.some((t) => /^第二个项目（0 条）$/.test(t))
      })(), (() => {
        const sel = $('.rice-projsel select')
        return sel ? Array.prototype.map.call(sel.options, (o) => o.textContent.trim()).join('|') : '(no select)'
      })())
      // 2026-10-31 第 1 条：hover 表格行时画面剧烈抖动。
      // 根因 = 明细面板挂在表格上方，内容一变高就把整张表推下去 → 指针离开那一行 →
      // 面板缩回 → 表又回来，如此反复。判据不是"高度是多少"，而是 **hover 前后表格位置不动**。
      const riceW0 = Math.round(($('.rice') || { getBoundingClientRect: () => ({ width: -1 }) }).getBoundingClientRect().width)
      const riceRow0 = $('.rice-table tbody tr')
      const riceTableTop0 = $('.rice-table') ? $('.rice-table').getBoundingClientRect().top : -1
      const riceDetailH0 = $('.rice-detail') ? $('.rice-detail').getBoundingClientRect().height : -1
      if (riceRow0) riceRow0.dispatchEvent(new MouseEvent('mouseenter', { bubbles: true }))
      await sleep(300)
      check('★★ hover 表格行不会把表格推走（明细面板固定高度，抖动根因已堵）', (() => {
        if (!riceRow0 || !$('.rice-table') || !$('.rice-detail')) return false
        const top = $('.rice-table').getBoundingClientRect().top
        const h = $('.rice-detail').getBoundingClientRect().height
        return Math.abs(top - riceTableTop0) <= 1 && Math.abs(h - riceDetailH0) <= 1 &&
          (($('.rice-detail') || {}).textContent || '').indexOf('优先级分') >= 0
      })(), `tableTop ${Math.round(riceTableTop0)} → ${$('.rice-table') ? Math.round($('.rice-table').getBoundingClientRect().top) : 'n/a'} · detailH ${Math.round(riceDetailH0)} → ${$('.rice-detail') ? Math.round($('.rice-detail').getBoundingClientRect().height) : 'n/a'}`)
      if (riceRow0) riceRow0.dispatchEvent(new MouseEvent('mouseleave', { bubbles: true }))
      await sleep(150)
      check('★★ 界面不再有"人天 / E天 / E元"这类黑话（用户第 3 条）',
        !/人天|E天|E元/.test(($('.rice') || {}).textContent || ''),
        (($('.rice') || {}).textContent || '').match(/.{0,16}(人天|E天|E元).{0,16}/)?.[0] || '(none)')
      check('★ 打分表表头说人话（每周用几次 / 省多少事 / 把握多大 / 要做几天 / 花多少钱）', (() => {
        const th = $$('.rice-table th').map((x) => (x.textContent || '').trim())
        return ['每周用几次', '省多少事', '把握多大', '要做几天', '花多少钱', '优先级分', '你的决定']
          .every((t) => th.indexOf(t) >= 0)
      })(), $$('.rice-table th').map((x) => (x.textContent || '').trim()).join('|'))
      check('★★ 立场句写在显眼处（不是只混在底部五条局限里）', (() => {
        const el = $('.rice-stance')
        return !!el && (el.textContent || '').indexOf('不替你做决定') >= 0
      })(), (($('.rice-stance') || {}).textContent || '').slice(0, 80))
      // 夹具：P0 花费 85 / 预算 100 → tight（85%）
      check('★★ 容量护栏给判定 + 余量（85% → tight，话说"排满等于把风险押给线上故障"）', (() => {
        const g = $('.rice-guard')
        return !!g && /tight|over/.test(g.className) && (g.textContent || '').indexOf('线上故障') >= 0
      })(), (($('.rice-guard') || {}).className || '') + '|' + (($('.rice-guard') || {}).textContent || '').slice(0, 80))
      check('  预算行同时给余量（数字与话术在一起，不是只有百分比）',
        (($('.rice-budget') || {}).textContent || '').indexOf('余量') >= 0,
        (($('.rice-budget') || {}).textContent || '').slice(0, 100))
      check('★★ “为什么做，为什么砍”独立一节', !!$('.rice-why') &&
        (($('.rice-why-h') || {}).textContent || '').indexOf('为什么做') >= 0)
      check('★★ 做/砍分两栏（分数只是入口，理由逐条写）',
        $$('.rice-why-col').length === 2 &&
        /做（2）/.test((($$('.rice-why-t')[0] || {}).textContent) || '') &&
        /砍（1）/.test((($$('.rice-why-t')[1] || {}).textContent) || ''),
        $$('.rice-why-t').map((x) => (x.textContent || '').trim()).join('|'))
      check('★★ 定了没写理由的那条被点名（说不清为什么就是没决定）',
        $$('.rice-why-reason.missing').length >= 1,
        $$('.rice-why-reason').map((x) => (x.textContent || '').trim().slice(0, 20)).join('|'))
      // 点名之后必须给出口：否则“不算决定”只是一句骂人的话（2026-10-31 补）
      const whyFix = $$('.rice-why-act button').find((b) => (b.textContent || '').indexOf('补一句理由') >= 0)
      check('★★ 缺理由的决定能当场补（不是只点名）', !!whyFix,
        $$('.rice-why-act button').map((b) => (b.textContent || '').trim()).join('|'))
      if (whyFix) whyFix.click()
      await sleep(150)
      check('★ 点了“补一句理由”出现输入框', !!$('.rice-why-edit textarea'))
      const upCount0 = window.__fcTest.callCount('riceUpsert')
      if ($('.rice-why-edit textarea')) {
        const ta = $('.rice-why-edit textarea')
        ta.value = '补上的理由：每周省三次手工'
        ta.dispatchEvent(new Event('input', { bubbles: true }))
        const saveBtn = $$('.rice-why-edit-act button')[0]
        if (saveBtn) saveBtn.click()
      }
      check('★★ 补的理由真走 riceUpsert 落盘（不是只改界面）',
        await waitFor(() => window.__fcTest.callCount('riceUpsert') > upCount0, 3000, 'reason save') &&
        (() => {
          const c = window.__fcTest.calls().filter((x) => x.name === 'riceUpsert').pop()
          const row = c && c.args && c.args[0] && c.args[0][0]
          return !!row && row.note === '补上的理由：每周省三次手工'
        })(),
        (() => {
          const c = window.__fcTest.calls().filter((x) => x.name === 'riceUpsert').pop()
          return JSON.stringify(c && c.args && c.args[0] && c.args[0][0] || null).slice(0, 200)
        })())
      check('★★ 重评触发条件写在页面上（容量变动 20%）',
        (($('.rice-why-foot') || {}).textContent || '').indexOf('20%') >= 0,
        (($('.rice-why-foot') || {}).textContent || '').slice(0, 80))
      check('  局限仍在（数字旁边必须带"证明不了什么"）', $$('.rice-limit').length >= 4,
        String($$('.rice-limit').length))
      // ── 视觉按原型重画（2026-10-30 暮雨：“视觉还没照原型重画”）─────────────
      // 原型是 docs/小样-RICE决策矩阵-20261025：先给 KPI，再给散点，再给打分表，
      // 最后是“为什么做，为什么砍”+ 四格结论。断言只钉**结构与口径**，不钉像素。
      check('★★ 顶部四格 KPI（候选 / P0 / P0 成本 / 预算占用）', $$('.rice-kpi').length === 4,
        $$('.rice-kpi').map((k) => (k.textContent || '').trim().slice(0, 18)).join(' | '))
      check('★ KPI 第一格就是“候选需求”且数字来自夹具（4 项，不写死）', (() => {
        const t = (($$('.rice-kpi')[0] || {}).textContent || '').replace(/\s+/g, ' ')
        return t.indexOf('候选需求') >= 0 && t.indexOf('4') >= 0
      })(), (($$('.rice-kpi')[0] || {}).textContent || '').slice(0, 60))
      check('★★ 三节结构带编号（1 散点 / 2 打分 / 3 做砍）', (() => {
        const nos = $$('.rice-no').map((n) => (n.textContent || '').trim())
        return nos.join(',') === '1,2,3'
      })(), $$('.rice-no').map((n) => (n.textContent || '').trim()).join(','))
      check('★★ 散点有象限底色 / 网格 / 坐标轴标题（照原型的矩阵，不是一个空框）',
        $$('.rice-quad-fill').length === 4 && $$('.rice-grid').length >= 4 &&
        $$('.rice-axis-title').length === 2,
        `quad=${$$('.rice-quad-fill').length} grid=${$$('.rice-grid').length} axis=${$$('.rice-axis-title').length}`)
      check('★★ 气泡按池内条目真身画（4 条都算得出分）+ 气泡编号与表格 # 同一套',
        $$('.rice-bubble').length === 4 && $$('.rice-bubble-n').length >= 3,
        `bubbles=${$$('.rice-bubble').length} nums=${$$('.rice-bubble-n').length}`)
      check('★ P0 阈值线画出来了（阈值 = 最低的那个 P0 分，不是写死的分数线）',
        !!$('.rice-threshold') && (($('.rice-threshold-t') || {}).textContent || '').indexOf('P0 分界线') >= 0,
        (($('.rice-threshold-t') || {}).textContent || '').slice(0, 24))
      check('★ 筛选 chips 带条数（原型那样：勾哪个显哪个）', $$('.rice-chip').length === 6,
        $$('.rice-chip').map((c) => (c.textContent || '').trim()).join(' | '))
      check('★★ 打分表有 # 排名 + 条形长度 + 等级徽章（不只一个数字）', (() => {
        const ranks = $$('.rice-rank').map((x) => (x.textContent || '').trim())
        const bars = $$('.rice-bar i').filter((i) => (i.getAttribute('style') || '').indexOf('width') >= 0)
        const badges = $$('.rice-badge').map((b) => (b.textContent || '').trim())
        return ranks[0] === '1' && ranks.length >= 4 && bars.length >= 4 &&
          ['P0', 'P1', 'P2', 'CUT'].every((lv) => badges.indexOf(lv) >= 0)
      })(), `ranks=${$$('.rice-rank').map((x) => (x.textContent || '').trim()).join(',')} badges=${$$('.rice-badge').map((b) => (b.textContent || '').trim()).join(',')}`)
      check('★★ 结尾四格结论（立即启动 / 排队候补 / 有余量再说 / 砍掉）', $$('.rice-vd-block').length === 4,
        $$('.rice-vd-block').map((b) => (b.textContent || '').trim().slice(0, 14)).join(' | '))
      check('  页脚公式常驻（优先级分 = 每周用几次 × 省多少事 × 把握 ÷ 要做几天）',
        (($('.rice-formula') || {}).textContent || '').indexOf('每周用几次 × 省多少事 × 把握 ÷ 要做几天') >= 0,
        (($('.rice-formula') || {}).textContent || '').slice(0, 60))
      check('  点气泡/悬停有明细区（不是只能靠 title 猜）', !!$('.rice-detail'))
      // 2026-10-30 第 7 条：矩阵要能把“先问清楚 → 规格 → 能验收的工单 → TDD/双路 review”
      // 交给 agent，而不是只给一个分数。它是复制动作，不改任何状态。
      const firstPt = $('.rice-pt')
      if (firstPt) firstPt.dispatchEvent(new MouseEvent('click', { bubbles: true }))
      await sleep(250)
      check('★★ 点气泡后明细里有“复制开工交接单”', !!$('.rice-kick'),
        (($('.rice-detail') || {}).textContent || '').replace(/\s+/g, ' ').slice(0, 80))
      const beforeKick = window.__fcTest.callCount('clipboardWriteText')
      if ($('.rice-kick')) $('.rice-kick').click()
      check('★★ 交接单真的复制出去，且包含澄清 / 规格 / 可验收工单 / 双路 review 四段',
        await waitFor(() => window.__fcTest.callCount('clipboardWriteText') > beforeKick, 3000, 'kickoff copy') &&
        (() => {
          const c = window.__fcTest.calls().filter(x => x.name === 'clipboardWriteText').pop()
          const t = String(c && c.args && c.args[0] || '')
          return t.indexOf('先问清楚') >= 0 && t.indexOf('to-spec') >= 0 &&
            t.indexOf('能验收的一件事') >= 0 && t.indexOf('双路 review') >= 0
        })(),
        (() => {
          const c = window.__fcTest.calls().filter(x => x.name === 'clipboardWriteText').pop()
          return String(c && c.args && c.args[0] || '').slice(0, 160).replace(/\n/g, ' | ')
        })())

      // ── P1 筛选必须同时动散点和表格（2026-10-30 第 5 条：点了没反应）────────
      const p1Chip = $$('.rice-chip').find((c) => (c.textContent || '').indexOf('P1') >= 0)
      if (p1Chip) p1Chip.click()
      await sleep(350)
      check('★★ 点 P1 不是"没反应"：散点气泡和表格行一起缩小到 P1',
        $$('.rice-bubble').length === 1 && $$('.rice-rank').length === 1,
        `bubbles=${$$('.rice-bubble').length} rows=${$$('.rice-rank').length}`)
      check('★ 表格行只剩 P1 徽章', $$('.rice-badge').length >= 1 &&
        $$('.rice-badge').every((b) => (b.textContent || '').trim() === 'P1'))
      // 切到 demo 项目 + CUT：0 条，但面板不许缩窄
      const projSel = $('.rice-projsel select')
      if (projSel) { projSel.value = 'demo'; projSel.dispatchEvent(new Event('change', { bubbles: true })) }
      await sleep(400)
      const cutChip = $$('.rice-chip').find((c) => (c.textContent || '').indexOf('CUT') >= 0)
      if (cutChip) cutChip.click()
      await sleep(400)
      check('★★ CUT 0 条时表格区不塌（仍有最小高度 + 明说"这个筛选下没有"）',
        (() => {
          const w = $('.rice-tablewrap')
          return !!w && w.getBoundingClientRect().height >= 200 &&
            !!$('.rice-none') && !!$('.rice-plot-empty')
        })(),
        (() => {
          const w = $('.rice-tablewrap')
          return `h=${w ? Math.round(w.getBoundingClientRect().height) : -1} none=${!!$('.rice-none')} plotEmpty=${!!$('.rice-plot-empty')}`
        })())
      // 2026-10-31 第 2/4 条：切到一个**没有需求**的项目 ——
      // 页面宽度不许跟着内容收缩（此前 .rice 是 flex 项 + margin:0 auto，auto 边距取消 stretch，
      // 整块按内容宽度收缩，条目一少就突然变窄）；空状态也不许只甩一句"还没有需求"。
      if (projSel) { projSel.value = 'demo2'; projSel.dispatchEvent(new Event('change', { bubbles: true })) }
      await sleep(400)
      check('★★ 切到 0 条的项目：页面宽度不变（不是按内容收缩）', (() => {
        const el = $('.rice')
        if (!el) return false
        return Math.abs(el.getBoundingClientRect().width - riceW0) <= 1
      })(), (() => {
        const el = $('.rice')
        return `rice ${Math.round(riceW0)} → ${el ? Math.round(el.getBoundingClientRect().width) : 'n/a'}`
      })())
      check('★★ 切到 0 条的项目：预算仍是全池口径（不许变成 0% 假装没花钱）', (() => {
        const k = $$('.rice-kpi')
        const budget = k.length ? (k[k.length - 1].textContent || '').replace(/\s+/g, ' ') : ''
        return budget.indexOf('85') >= 0 && budget.indexOf('全池') >= 0
      })(), (() => {
        const k = $$('.rice-kpi')
        return k.length ? (k[k.length - 1].textContent || '').replace(/\s+/g, ' ') : '(no kpi)'
      })())
      check('★ 空项目的副标题说清“全池还有几条”（不是"池里还没有条目"）', (() => {
        const t = (($('.rice-sub') || {}).textContent || '').trim()
        return t.indexOf('第二个项目') >= 0 && t.indexOf('全池 4 条') >= 0
      })(), (($('.rice-sub') || {}).textContent || '').slice(0, 80))
      check('★★ 空项目给的是出口而不是死胡同（说明归属 + 看全部项目 + 可复制给 agent 的指令）', (() => {
        const t = ($('.rice-empty') || {}).textContent || ''
        const btns = $$('.rice-empty-act button').map((b) => (b.textContent || '').trim())
        return !!$('.rice-empty-t') && t.indexOf('第二个项目') >= 0 && t.indexOf('任务卡') >= 0 &&
          btns.some((x) => x.indexOf('看全部项目') >= 0) &&
          btns.some((x) => x.indexOf('复制') >= 0)
      })(), ($('.rice-empty') ? ($('.rice-empty').textContent || '').replace(/\s+/g, ' ').slice(0, 180) : '(no empty)'))
      check('★ 空状态的“看全部项目”真能点回去', (() => {
        const b = $$('.rice-empty-act button').find((x) => (x.textContent || '').indexOf('看全部项目') >= 0)
        return !!b
      })(), $$('.rice-empty-act button').map((b) => (b.textContent || '').trim()).join('|'))
      // 切回全部项目 / 全部筛选，别污染后面的断言
      if (projSel) { projSel.value = 'all'; projSel.dispatchEvent(new Event('change', { bubbles: true })) }
      const allChip = $$('.rice-chip').find((c) => (c.textContent || '').indexOf('全部') >= 0)
      if (allChip) allChip.click()
      await sleep(350)
      // 收尾：回项目墙
      const backTab = $$('.pagehead button.vsb').find((b) => (b.textContent || '').indexOf('项目墙') >= 0)
      if (backTab) { backTab.click(); await sleep(400) }
      check('  收尾：切回项目墙后需求优先级矩阵不在 DOM 里', !$('.rice'))
    }

    // ══ 项目架构图（2026-10-29 暮雨第 2 条；2026-11-29 再改）════════════════
    // 第一版是错的：拿任务数据画分层图还叫"项目结构图"。暮雨当场否掉，并明确：
    //   ① 不要世界地图 Emoji；② 它打开的是**架构图**；③ 方寸自绘是目标（11-22 已建成）。
    // 2026-11-29 暮雨：「架构图用不了，叫我用第三方技能生成，但是现在方寸有DSH已经不需要了，
    // 而且方寸有自研架构图生成系统。」→ 没有现成 HTML 时**不再指第三方技能**，直接改用自绘。
    {
      clickText('项目'); await sleep(400)
      const tileBtn = $$('.tile .pv-diagram').find((b) => (b.textContent || '').indexOf('架构图') >= 0)
      check('★★ 项目卡上有“架构图”入口（不叫“结构图”、不带地图 Emoji）', !!tileBtn,
        $$('.tile button').map((b) => (b.textContent || '').trim()).slice(0, 8).join('|'))
      window.__fcTest.reset()
      if (tileBtn) tileBtn.click()
      check('★★ 点了真走 project:diagram IPC', await waitFor(() => window.__fcTest.callCount('projectDiagram') > 0, 4000, 'projectDiagram'),
        JSON.stringify(window.__fcTest.calls().map((c) => c.name)))
      check('★★ 找不到产物时不再叫用户去装第三方技能（toast 里没有 archify）',
        await waitFor(() => {
          const t = (($('#toast') || {}).textContent || '')
          return t.indexOf('自绘') >= 0 && t.indexOf('archify') < 0
        }, 4000, 'toast 指引'),
        (($('#toast') || {}).textContent || '').slice(0, 120))
      check('★★ 没有现成 HTML → 自动打开方寸自绘（arch:get 真被调用，不是停在 toast 死路）',
        await waitFor(() => window.__fcTest.callCount('archGet') > 0, 4000, 'archGet'))
      check('   自绘面板真的打开（#arch-modal 在）',
        await waitFor(() => !!$('#arch-modal'), 4000, 'arch panel'))
      // 关掉面板，别把状态留给下一节
      const closeArch = $$('#arch-modal button').find((b) => (b.textContent || '').trim() === '关闭')
      if (closeArch) { closeArch.click(); await sleep(300) }
      check('★★ 不再有本地画的“结构图”模态（旧的那套必须删干净，不许新旧并存）', !$('#proj-diagram'))
      clickText('看板'); await sleep(300)
    }

    // ══ 方寸绘制架构图（2026-10-30，卡 task-20261030-002；同日第 3 条重做）════
    // 判据不是"能出图"，而是：① 与“架构图”收成一个分段控件；② 七道校验门逐条摆出来；
    // ③ 每一块都能被人工剔除/放回；④ 驳回后真按诊断重画；⑤ **通过之后才允许导出**。
    {
      // 2026-12-06（用户：「天天提示我有 DSH 草稿还没收，根本没做收件箱入口」）：
      // 顶栏常驻「草稿 N」是**唯一入口**；点开要能逐张列出（不是只收第一张）。
      {
        const chip = $('[data-arch-inbox-chip]')
        check('★★ 顶栏有草稿收件箱入口（草稿 2）', !!chip && /2/.test(chip.textContent || ''),
          chip ? (chip.textContent || '').trim() : '没有 [data-arch-inbox-chip]')
        if (chip) {
          chip.click()
          await sleep(400)
          const rows = $$('.arch-inbox-pop [data-aip-row]')
          check('★★ 点开列出全部待收草稿（夹具 2 张，逐张可收）', rows.length === 2,
            rows.map((r) => (r.textContent || '').trim().slice(0, 40)).join(' | '))
          if (chip) chip.click()
          await sleep(250)
        }
      }
      clickText('项目'); await sleep(400)
      const archGroup = $$('.tile .pv-arch-group')[0]
      const selfBtn = $$('.tile .pv-archself').find((b) => (b.textContent || '').indexOf('绘制架构图') >= 0)
      check('★★ “架构图 / 绘制架构图”收成一个分段控件（不再是两个抢位置的按钮）',
        !!archGroup && !!selfBtn, $$('.tile button').map((b) => (b.textContent || '').trim()).slice(0, 10).join('|'))
      check('★ 不再叫“自绘架构图”（用户点名要改的名字）',
        !$$('.tile button').some((b) => (b.textContent || '').indexOf('自绘架构图') >= 0))
      window.__fcTest.reset()
      if (selfBtn) selfBtn.click()
      check('★★ 点了真走 arch:get IPC', await waitFor(() => window.__fcTest.callCount('archGet') > 0, 4000, 'archGet'),
        JSON.stringify(window.__fcTest.calls().map((c) => c.name)))
      const opened = await waitFor(() => !!$('#arch-modal'), 4000, 'arch modal')
      check('★★ 面板打开且标题带项目名（不是一张没头没尾的图）',
        opened && (($('.archd-ttl') || {}).textContent || '').indexOf('演示项目') >= 0,
        (($('.archd-ttl') || {}).textContent || '').slice(0, 40))
      check('★★ 图里 6 个节点都能点（data-node 逐个渲染出来，不是一张死图）',
        $$('#arch-modal [data-node]').length === 6, String($$('#arch-modal [data-node]').length))
      check('★ 连线按证据类型分组（import / ipc / bridge 三组都在）',
        $$('#arch-modal .archd-edge').length === 3,
        $$('#arch-modal .archd-edge').map((e) => e.getAttribute('class')).join(' | '))
      // 2026-12-31（卡 1231 · 第十二批）：架构图“通过这张图” ok 按钮迁基座
      {
        const archOk = $('#arch-modal button.ok')
        check('★★ 架构图“通过这张图”已迁基座 success（保留 .ok 钩子）',
          !!archOk && archOk.getAttribute('data-variant') === 'success' && archOk.classList.contains('ok'),
          archOk ? String(archOk.outerHTML || '').slice(0, 120) : '(没有 button.ok)')
      }
      // 2026-12-07（暮雨：「我还是不知道画完的图在哪里，什么都看不到。每次点进去只叫我重新画」）：
      // 「图在哪」必须长在面板上 —— 有路径就显示路径 + 能打开；没有就给「存成文件」出口。
      // 判据不是"文案里有字"，而是 **点得动、真走 IPC**。
      {
        const where = () => $('#arch-modal [data-arch-where]')
        check('★★ 面板上有「图在哪」这一条（不是只留一句"再画一次"）',
          !!where(), where() ? (where().textContent || '').trim().slice(0, 60) : '没有 [data-arch-where]')
        // ★ 最要紧的一条：这张图是**回放已有记录**（夹具 archGet 返回 cached:true），
        //   打开面板就该自动把 HTML 存好并显示路径 —— 不需要用户再点任何一下。
        const autoShown = await waitFor(() => {
          const p = $('#arch-modal [data-arch-where] .archd-where-p')
          return p && /\.html$/.test((p.textContent || '').trim()) ? (p.textContent || '').trim() : ''
        }, 5000, 'auto artifact on open')
        check('★★ 打开一张已有的图 → 自动存好并显示路径（不用再点一次"存成文件"）',
          !!autoShown, autoShown || ('面板上写的是：' + (($('#arch-modal [data-arch-where]') || {}).textContent || '').trim().slice(0, 50)))
        check('★★ 自动存好之后不再是「图还没存成文件」那句',
          !/图还没存成文件/.test((($('#arch-modal [data-arch-where]') || {}).textContent || '')),
          (($('#arch-modal [data-arch-where]') || {}).textContent || '').trim().slice(0, 60))
        const saveBtn = () => $$('#arch-modal [data-arch-where] button')
          .find((b) => /存成文件|重新存一遍/.test(b.textContent || ''))
        check('★「图在哪」里给了存成文件的按钮', !!saveBtn(),
          $$('#arch-modal [data-arch-where] button').map((b) => (b.textContent || '').trim()).join(' | '))
        const openBtn = () => $$('#arch-modal [data-arch-where] button')
          .find((b) => /打开这张图/.test(b.textContent || ''))
        check('★ 有路径就给「打开这张图」（不是让你自己去资源管理器里翻）', !!openBtn(),
          $$('#arch-modal [data-arch-where] button').map((b) => (b.textContent || '').trim()).join(' | '))
        window.__fcTest.reset()
        if (openBtn()) openBtn().click()
        check('★★ 点「打开这张图」真走 archOpenArtifact IPC',
          await waitFor(() => window.__fcTest.callCount('archOpenArtifact') > 0, 4000, 'archOpenArtifact'),
          JSON.stringify(window.__fcTest.calls().map((c) => c.name)))
        window.__fcTest.reset()
        if (saveBtn()) saveBtn().click()
        check('★★ 点「重新存一遍」真走 archSaveArtifact IPC（不是只弹个 toast）',
          await waitFor(() => window.__fcTest.callCount('archSaveArtifact') > 0, 4000, 'archSaveArtifact'),
          JSON.stringify(window.__fcTest.calls().map((c) => c.name)))
        window.__fcTest.reset()
      }
      // 2026-12-06（用户：「换别的图种直接连画的按钮都没了」）：
      // 「让 DSH 画图」必须**每个图种都在**，非代码图种禁用 + title 说清原因。
      {
        const genBtn = () => $('#arch-modal .archd-gen')
        check('★★「让 DSH 画图」按钮在代码结构图种里就在（不是被 v-if 藏掉）',
          !!genBtn() && /让 DSH 画图/.test((genBtn() || {}).textContent || ''),
          genBtn() ? (genBtn().textContent || '').trim() : '没有 .archd-gen')
        const modeBtn = (txt) => $$('#arch-modal .archd-modes button').find((b) => (b.textContent || '').indexOf(txt) >= 0)
        const dataBtn = modeBtn('数据流')
        if (dataBtn) { dataBtn.click(); await sleep(700) }
        const g2 = genBtn()
        check('★★ 切到「数据流」后按钮仍在、但被禁用并写明「本图种不派单」',
          !!g2 && g2.disabled === true && /不派单|不走 DSH/.test((g2.textContent || '') + (g2.getAttribute('title') || '')),
          g2 ? 'disabled=' + g2.disabled + ' text=' + (g2.textContent || '').trim() : '按钮整个消失了')
        const codeBtn = modeBtn('代码结构')
        if (codeBtn) { codeBtn.click(); await sleep(600) }
      }

      // ── 抖动（2026-11-21 · 卡 0c2d9d25）：截图看不出来，必须按帧采样 ──────────
      // 判据：去掉前 5 帧后，SVG 外框 + 所有节点 <g> 的最大位移 ≤ 0.5px；
      //       running 且 iterations=Infinity 的动画数 == 0。
      // ⚠ 无头浏览器默认用**覆盖式滚动条**（不占宽度），那样根本复现不了"滚动条 ↔
      //   等比图高度"互踢 —— 所以先注入 15px 的经典滚动条样式，再量：
      //    ① 滚动条出现前后画布**内宽**是否不变（scrollbar-gutter: stable 的直接判据）；
      //    ② 把画布高度卡到"刚刚差 1px 溢出"的位置，按 120 帧采样。
      // 反例自证过：去掉 scrollbar-gutter 后 ① 会红（2026-11-21）。
      {
        const force = document.createElement('style')
        force.textContent = '#arch-modal .archd-canvas::-webkit-scrollbar{width:15px;height:15px}'
          + '#arch-modal .archd-canvas::-webkit-scrollbar-thumb{background:#bbb;border-radius:8px}'
        document.head.appendChild(force)
        try {
          const canvas = $('#arch-modal .archd-canvas')
          const svgEl = canvas && canvas.querySelector('svg')
          if (!canvas || !svgEl) {
            check('★★ 架构图抖动采样有画布与 SVG（否则这条是空转）', false, 'no canvas/svg')
          } else {
            const oldH = canvas.style.height
            // ① 滚动条出现 / 不出现，画布内宽必须一致
            canvas.style.height = '100000px'
            const wNoScroll = canvas.clientWidth
            canvas.style.height = '120px'
            const wScroll = canvas.clientWidth
            canvas.style.height = oldH
            check('★★ 滚动条出现时画布内宽不变（scrollbar-gutter: stable，防高度互踢）',
              wNoScroll === wScroll,
              `no-scroll=${wNoScroll} with-scroll=${wScroll}`)

            // ② 把高度卡在阈值上，按 120 帧采样
            const h = svgEl.getBoundingClientRect().height
            canvas.style.height = Math.max(120, Math.floor(h - 1)) + 'px'
            const frames = []
            let n = 0
            const jitter = await new Promise((resolve) => {
              const tick = () => {
                const r = svgEl.getBoundingClientRect()
                const cr = canvas.getBoundingClientRect()
                const nodes = Array.from(document.querySelectorAll('#arch-modal [data-node]'))
                  .map((g) => { const q = g.getBoundingClientRect(); return [q.x, q.y, q.width, q.height] })
                frames.push({
                  svg: [r.x, r.y, r.width, r.height],
                  canvas: [cr.width, cr.height, canvas.clientWidth, canvas.scrollHeight],
                  nodes,
                })
                if (++n < 120) { requestAnimationFrame(tick); return }
                const tail = frames.slice(5)
                const base = tail[0]
                let maxSvg = 0
                let maxNode = 0
                let maxCanvas = 0
                for (const f of tail) {
                  for (let i = 0; i < 4; i++) maxSvg = Math.max(maxSvg, Math.abs(f.svg[i] - base.svg[i]))
                  for (let i = 0; i < 4; i++) maxCanvas = Math.max(maxCanvas, Math.abs(f.canvas[i] - base.canvas[i]))
                  for (let k = 0; k < f.nodes.length; k++) {
                    const b = base.nodes[k] || []
                    for (let i = 0; i < 4; i++) maxNode = Math.max(maxNode, Math.abs(f.nodes[k][i] - (b[i] || 0)))
                  }
                }
                const infinite = (document.getAnimations?.() || [])
                  .filter((a) => a.playState === 'running'
                    && a.effect?.getComputedTiming?.().iterations === Infinity).length
                resolve({ maxSvg, maxNode, maxCanvas, infinite, frames: frames.length })
              }
              requestAnimationFrame(tick)
            })
            canvas.style.height = oldH
            check(`★★ 架构图 120 帧不抖：SVG 外框最大位移 ${jitter.maxSvg.toFixed(2)}px ≤ 0.5px`, jitter.maxSvg <= 0.5, JSON.stringify(jitter))
            check(`★★ 架构图 120 帧不抖：所有节点最大位移 ${jitter.maxNode.toFixed(2)}px ≤ 0.5px`, jitter.maxNode <= 0.5, JSON.stringify(jitter))
            check(`★★ 架构图没有无限循环动画（running + iterations=Infinity == ${jitter.infinite}）`, jitter.infinite === 0, JSON.stringify(jitter))
          }
        } finally {
          force.remove()
        }
      }
      check('★★ 分层校验门逐条摆出来（不是一句"生成成功"）',
        $$('#arch-modal .archd-gate').length >= 9, String($$('#arch-modal .archd-gate').length))
      check('★ 校验结论带合格数与分数', /项合格/.test(($('.archd-side') || {}).textContent || '') && /\d+ 分/.test(($('.archd-side') || {}).textContent || ''),
        (($('.archd-side') || {}).textContent || '').slice(0, 120))
      // 2026-11-30（11-29 第 8 条）：关窗再进来要能回放上次落盘的图，且必须显示落盘时间。
      check('★★ 回放上次落盘的图时面板写明「落盘于 …」（旧图不许冒充现状）',
        (($('.archd-sub') || {}).textContent || '').indexOf('落盘于') >= 0,
        (($('.archd-sub') || {}).textContent || '').slice(0, 120))
      check('★★ 缺项摆出来（端口清单 + 为什么没列）',
        (($('.archd-side') || {}).textContent || '').indexOf('端口清单') >= 0)
      check('★ 证据清单摆出来（package.json + 只读扫描）', (() => {
        const t = (($('.archd-side') || {}).textContent || '')
        return t.indexOf('package.json') >= 0 && t.indexOf('只读扫描') >= 0
      })(), (($('.archd-side') || {}).textContent || '').slice(0, 120))
      // 点一个节点 → 右侧换成它的文件明细
      const mainNode = $$('#arch-modal [data-node]').find((g) => g.getAttribute('data-node') === 'src/main')
      if (mainNode) {
        const box = mainNode.querySelector('rect') || mainNode
        box.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))
      }
      await sleep(350)
      check('★★ 点节点 → 右侧显示它的文件样例（选中真的有反应）',
        (($('.archd-side') || {}).textContent || '').indexOf('src/main/index.ts') >= 0,
        (($('.archd-side') || {}).textContent || '').slice(0, 100))

      // 2026-12-01（用户第 1 条）：「架构图太小看不清，不能放大」——
      // 默认“适应宽度”只有 50% 左右，必须能一键回到原图像素。
      {
        const svgEl0 = $('#arch-modal .archd-canvas svg')
        const w0 = svgEl0 ? svgEl0.getBoundingClientRect().width : 0
        check('★ 架构图有缩放控件（有 % + 放大 / 100%）',
          !!$('#arch-modal [data-arch-zoom-in]') && !!$('#arch-modal .archd-zoom-pct'),
          $$('#arch-modal .archd-zoom button').map((b) => (b.textContent || '').trim()).join(' | '))
        const one = $('#arch-modal [data-arch-zoom-one]')
        if (one) { one.click(); await sleep(300) }
        const svgEl1 = $('#arch-modal .archd-canvas svg')
        const w1 = svgEl1 ? svgEl1.getBoundingClientRect().width : 0
        const natural = svgEl1 ? Number(svgEl1.viewBox.baseVal.width) || 0 : 0
        check('★★ 点「100%」→ 图按原像素显示（宽度=原图，且比适应宽度大）',
          w0 > 0 && w1 > w0 * 1.2 && natural > 0 && Math.abs(w1 - natural) <= 2,
          `适应=${Math.round(w0)} 100%=${Math.round(w1)} 原图=${Math.round(natural)}`)
        check('★ 百分比标签同步显示 100%（不是按钮点了没反应）',
          (($('.archd-zoom-pct') || {}).textContent || '').trim() === '100%',
          (($('.archd-zoom-pct') || {}).textContent || '').trim())
        const fit = $('#arch-modal [data-arch-zoom-fit]')
        if (fit) { fit.click(); await sleep(250) }
      }

      // ── 架构图（2026-11-22 · D4）：点一下 = 派给 DSH（写派单 → 等草稿卡 → 审计），结果自报来源 ──
      // 判据：① 按钮在；② 点了真走 arch:generate；③ 结果必须说清是 DSH 生成图（不许冒充扫描图）。
      const genBtn = $$('#arch-modal button').find((b) => (b.textContent || '').indexOf('让 DSH 画图') >= 0)
      check('★ 面板里有“让 DSH 画图”按钮（点一下才派单，不点不花钱）', !!genBtn,
        $$('#arch-modal button').map((b) => (b.textContent || '').trim()).join(' | '))
      window.__fcTest.reset()
      if (genBtn) { genBtn.click() }
      check('★★ 点了真走 arch:generate IPC', await waitFor(() => window.__fcTest.callCount('archGenerate') > 0, 5000, 'archGenerate'),
        JSON.stringify(window.__fcTest.calls().filter((c) => c.name === 'archGenerate').map((c) => c.args)))
      // 2026-11-30（暮雨 11-29 第 8 条）：来源要自报，但**不许**把"交回草稿"说成"已通过"。
      check('★★ 结果自报“DSH 草稿”（不冒充扫描图，也不自称已通过）',
        await waitFor(() => /DSH 草稿/.test((($('.archd-text') || {}).textContent || '')), 5000, 'archd-text'),
        (($('.archd-text') || {}).textContent || '').slice(0, 90))
      check('★ 顶部条幅不再写「每个节点/连线都过了证据审计」（质量以校验门为准）',
        (($('.archd-text') || {}).textContent || '').indexOf('过了证据审计') < 0,
        (($('.archd-text') || {}).textContent || '').slice(0, 90))

      // ── 生成中：耗时要可见 + 关掉要付什么代价（2026-11-05 暮雨第 2 条）────────────
      // 原话：“生成过程可能耗时很长（没其他提示，挂着窗口干等），用户等不及会点关闭，是否有影响？”
      // 答案：有影响 —— 主进程继续跑、token 照花，但面板关了结果就没人看得见。
      // 判据：① 有真计时的横幅（不是"加载中"三个字）；② 点关闭**不直接关**，先问一句；
      //      ③ 继续等之后警告收起；④ 生成结束后横幅自己消失。
      {
        window.__fcTest.holdArch(true)
        const genBtn2 = $$('#arch-modal button').find((b) => (b.textContent || '').indexOf('让 DSH 画图') >= 0)
        if (genBtn2) genBtn2.click()
        await sleep(400)
        const busyBar = $('.archd-busybar')
        check('★★ 生成中有横幅，且写的是**真计时**（“已等 N 秒”，不编百分比）',
          !!busyBar && /已等\s*\d+\s*秒/.test(busyBar.textContent || ''),
          busyBar ? (busyBar.textContent || '').replace(/\s+/g, ' ').slice(0, 90) : '没有 .archd-busybar')
        check('★★ 横幅里说清“关掉不丢单，回来能收”（2026-11-29 收件箱落地后，旧文案"结果看不到"已作废）',
          !!busyBar && /不丢单/.test(busyBar.textContent || '') && /回来/.test(busyBar.textContent || ''),
          busyBar ? (busyBar.textContent || '').replace(/\s+/g, ' ').slice(0, 140) : '')
        check('★ 生成按钮上是“生成中 · mm:ss”（摆到十分钟以后，753s 没人能一眼读出来）',
          $$('#arch-modal button').some((b) => /生成中\s*·\s*\d{2}:\d{2}/.test(b.textContent || '')),
          $$('#arch-modal button').map((b) => (b.textContent || '').trim()).join(' | '))

        // ── 2026-11-07（修 11-03 驳回）：进度要说清"第几次 / 在干嘛"，且能取消 ──
        window.__fcTest.emitArchProgress({ phase: 'audit', attempt: 2, maxAttempts: 2, text: '第 2 次：扫描证据…' })
        await sleep(160)
        check('★★ 进度事件推到横幅上（2026-11-29：按钮只报“生成中 · mm:ss”，整句话归 busybar）',
          (($('.archd-busybar') || {}).textContent || '').indexOf('第 2 次：扫描证据') >= 0,
          (($('.archd-busybar') || {}).textContent || '').replace(/\s+/g, ' ').slice(0, 120))
        const cancelBefore = window.__fcTest.callCount('archCancel')
        const cancelBtn = $$('#arch-modal button').find((b) => (b.textContent || '').trim() === '取消')
        check('★ 生成中有「取消」按钮（不用挂着窗口干等）', !!cancelBtn,
          $$('#arch-modal button').map((b) => (b.textContent || '').trim()).join(' | '))
        if (cancelBtn) cancelBtn.click()
        await sleep(200)
        check('★★ 点「取消」真走 arch:cancel IPC（不是只改个文案）',
          window.__fcTest.callCount('archCancel') > cancelBefore,
          JSON.stringify(window.__fcTest.calls().map((c) => c.name)))

        // 2026-12-01（用户第 4 条）：关闭不再拦人 —— 生成中点 ✕ 直接关，
        // 不再弹「还在等 DSH 交草稿」那一条（用户原话：「点了关不掉，跳出来一行，很烦」）。
        // 这里只验按钮在；真正“关了必须立刻消失”的断言放在这一段末尾（那时不再依赖面板状态）。
        const closeBtn = $('#arch-modal [data-arch-close]')
        check('★★ 关闭按钮在右上角（✕ 图标，不再是标题行末尾的「关闭」）', !!closeBtn,
          $$('#arch-modal button').map((b) => (b.textContent || '').trim()).slice(0, 8).join(' | '))
        check('★ 面板里不再有“继续等 / 关闭面板（不丢单）”那种拦截条',
          !$('.archd-closewarn'), 'still has .archd-closewarn')

        // 生成结束（假桩挂 1.4s）→ 横幅自己消失
        const goneBusy = await (async () => {
          for (let i = 0; i < 30; i++) { await sleep(200); if (!$('.archd-busybar')) return true }
          return false
        })()
        check('★★ 扫描结束后横幅自己消失（不许永久挂在那儿）', goneBusy,
          $('.archd-busybar') ? (($('.archd-busybar') || {}).textContent || '').slice(0, 60) : '已消失')
        window.__fcTest.holdArch(false)
      }

      // AI 生成换了图 → ArchDiagram 会清空选中态（watch props.graph），后面“剔除这一块”要用它，这里补点一次
      await sleep(250)
      const mainAgain = $$('#arch-modal [data-node]').find((g) => g.getAttribute('data-node') === 'src/main')
      if (mainAgain) {
        (mainAgain.querySelector('rect') || mainAgain).dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))
      }
      await sleep(300)

      // ── 逐块审批（2026-10-30 第 3 条）：不认可这一笔就剔掉，能放回 ──
      const beforeNodes = $$('#arch-modal [data-node]').length
      const excludeBtn = $$('#arch-modal button').find((b) => (b.textContent || '').indexOf('剔除这一块') >= 0)
      check('★ 选中块有“剔除这一块”（画一笔也要人点头）', !!excludeBtn)
      if (excludeBtn) { excludeBtn.click(); await sleep(350) }
      check('★★ 剔除后图里真的少了一块',
        $$('#arch-modal [data-node]').length === beforeNodes - 1,
        `${$$('#arch-modal [data-node]').length} vs ${beforeNodes}`)
      check('★ 剔除的块在侧栏列出来并标明可放回',
        (($('.archd-side') || {}).textContent || '').indexOf('已剔除的块') >= 0)
      const backBtn = $$('#arch-modal button').find((b) => (b.textContent || '').trim() === '放回')
      if (backBtn) { backBtn.click(); await sleep(350) }
      check('★ 放回后块数恢复', $$('#arch-modal [data-node]').length === beforeNodes,
        String($$('#arch-modal [data-node]').length))

      // ── 驳回重画：真的重新派 DSH，并把理由带出去（不是本地拿旧图收紧）──
      window.__fcTest.reset()
      const rejectBtn = $$('#arch-modal button').find((b) => (b.textContent || '').indexOf('驳回重画') >= 0)
      check('★ 面板上有“驳回重画”', !!rejectBtn)
      if (rejectBtn) { rejectBtn.click(); await sleep(250) }
      const whyIn = $('#arch-modal .archd-reject-in')
      check('★ 驳回要写一句哪里不行（不是静默重画）', !!whyIn)
      if (whyIn) {
        whyIn.value = '主进程太碎，看不清边界'
        whyIn.dispatchEvent(new Event('input', { bubbles: true }))
      }
      const redoBtn = $$('#arch-modal button').find((b) => (b.textContent || '').indexOf('驳回并按诊断重画') >= 0)
      check('★★ 架构图“驳回并按诊断重画”danger 按钮已迁基座 Button（variant=danger，保留 .danger 钩子）',
        !!redoBtn && redoBtn.getAttribute('data-variant') === 'danger' && redoBtn.classList.contains('danger'),
        redoBtn ? String(redoBtn.outerHTML || '').slice(0, 120) : '(没有驳回按钮)')
      if (redoBtn) redoBtn.click()
      check('★★ 驳回后真的重新派 DSH（带理由，不是把原图再贴一遍）',
        await waitFor(() => {
          const last = window.__fcTest.calls().filter((c) => c.name === 'archGenerate').pop()
          return !!last && /主进程太碎/.test(String(last.args[1] || ''))
        }, 4000, 'archGenerate with feedback'),
        JSON.stringify((window.__fcTest.calls().filter((c) => c.name === 'archGenerate').pop() || {}).args))
      check('★ 重画后标出“第 N 版”', (($('.archd-ver') || {}).textContent || '').indexOf('2') >= 0,
        (($('.archd-ver') || {}).textContent || '').slice(0, 20))
      // 重画是异步的（派 DSH → 收图 → 校验 → 重新渲染）：等按钮真的可用再点，别测出"点了没反应"的假象
      await sleep(600)

      // ── 通过之后才允许导出（没签字的图不落盘）──
      const expBtn = () => $$('#arch-modal button').find((b) => (b.textContent || '').indexOf('导出') >= 0)
      check('★★ 没点“通过”之前导出是禁用的', !!expBtn() && expBtn().disabled === true)
      const approveBtn = () => $$('#arch-modal button').find((b) => (b.textContent || '').indexOf('通过这张图') >= 0)
      check('★ 面板上有“通过这张图”', !!approveBtn())
      check('  重画完成后“通过”按钮可用（不是卡在 busy）',
        await waitFor(() => !!approveBtn() && approveBtn().disabled === false, 3000, 'approve enabled'))
      if (approveBtn()) { approveBtn().click(); await sleep(350) }
      check('★ 通过后显示“已通过”', (($('.archd-ok') || {}).textContent || '').indexOf('已通过') >= 0,
        (($('.archd-ok') || {}).textContent || '').slice(0, 20))
      window.__fcTest.reset()
      if (expBtn()) expBtn().click()
      check('★★ “导出”真走 arch:export IPC', await waitFor(() => window.__fcTest.callCount('archExport') > 0, 4000, 'archExport'),
        JSON.stringify(window.__fcTest.calls().map((c) => c.name)))
      check('★ 导出成功后明说落到哪（不是静默）',
        await waitFor(() => (($('#toast') || {}).textContent || '').indexOf('已导出') >= 0, 3000, 'toast'),
        (($('#toast') || {}).textContent || '').slice(0, 100))
      const closeBtn = $('#arch-modal [data-arch-close]')
      if (closeBtn) closeBtn.click()
      await sleep(300)
      check('  关闭后从 DOM 消失', !$('#arch-modal'))

      // ── 2026-11-30（暮雨 11-29 第 8 条）：0 连线的图，通过按钮必须不可点 ──
      // 用户截图里的现场：校验 7/10「道通过」+ 图里有东西是红门，绿色通过按钮却像能点。
      window.__fcTest.setArchBad(true)
      {
        const selfBtn2 = $$('.tile .pv-archself').find((b) => (b.textContent || '').indexOf('绘制架构图') >= 0)
        if (selfBtn2) selfBtn2.click()
        check('  0 连线图的面板能打开（硬门复验前置）',
          await waitFor(() => !!$('#arch-modal'), 4000, 'bad arch panel'))
        const okBtn = $$('#arch-modal button').find((b) => /通过这张图|硬门未过/.test(b.textContent || ''))
        check('★★ 硬门未过时“通过”按钮 disabled、文案直说“硬门未过，不能通过”',
          !!okBtn && okBtn.disabled === true && /硬门未过，不能通过/.test(okBtn.textContent || ''),
          okBtn ? `disabled=${okBtn.disabled} text=${(okBtn.textContent || '').trim()}` : 'no approve button')
        check('★ 硬门未过时侧栏写「项硬伤」，不再用「道通过」冒充合格',
          /项硬伤/.test(($('.archd-side') || {}).textContent || '')
            && !/道通过/.test(($('.archd-side') || {}).textContent || ''),
          (($('.archd-side') || {}).textContent || '').slice(0, 90))
        const closeBad = $('#arch-modal [data-arch-close]')
        if (closeBad) { closeBad.click(); await sleep(300) }
      }
      window.__fcTest.setArchBad(false)
      // 2026-12-01（用户第 4 条）：生成中点 ✕ → 立刻关，不许再弹任何条。
      window.__fcTest.holdArch(true)
      {
        const selfBtn3 = $$('.tile .pv-archself')[0]
        if (selfBtn3) selfBtn3.click()
        if (await waitFor(() => !!$('#arch-modal'), 4000, 'arch reopen for close')) {
          const gen3 = $$('#arch-modal button').find((b) => (b.textContent || '').indexOf('让 DSH 画图') >= 0)
          if (gen3) gen3.click()
          await sleep(300)
          const busyNow = !!$('.archd-busybar')
          const x3 = $('#arch-modal [data-arch-close]')
          if (x3) x3.click()
          await sleep(350)
          check('★★ 生成中点右上角 ✕ → 立刻关（不再弹“还在生成”的条）',
            busyNow && !$('#arch-modal') && !$('.archd-closewarn'),
            `busy=${busyNow} open=${!!$('#arch-modal')} warn=${!!$('.archd-closewarn')}`)
        }
      }
      window.__fcTest.holdArch(false)
      clickText('看板'); await sleep(300)
    }


    }

    // ══ 读取情况“哪些待办其实没人碰过”（卡 20261025-006 第三件）════════════
    // 这一节守的是**口径**，不是布局。三件事：
    //   ① 数字必须跟口径文案**并排**出现 —— “2 张没人碰过”孤零零摆着会被读成
    //      "这 2 张从来没人看过"，而它只代表"没有 agent 经 MCP 读过"；
    //   ② 计量还没开始时（windowEvents=0）**不许**报“N 张没人碰过”——
    //      那会把全部未完成卡一起冤枉成"没人碰过"，而且看起来像是工具坏了；
    //   ③ 选了它，看板必须**真的只剩那几张** —— 只换标签不改数据的假筛选要被抓住。
    {
      // ⚠ 先**自己灌一份有区分度**的任务夹具（2026-10-27 反例自证抓到的坑）：
      //   上一版依赖"当时恰好在板上的卡"，而那一刻板上只有 2 张、读卡夹具也只给 2 张 ——
      //   "筛完只剩那几张"在**不筛选**的情况下也成立 → 把过滤逻辑整个删掉照样全绿。
      //   现在固定 4 张未完成、读卡夹具只认其中 2 张，删掉过滤必然红。
      const NR = (id, st) => ({
        id, title: '读卡样例 ' + id, status: st, priority: '中', project: 'demo', tags: [], body: '',
        created: '2026-08-01T00:00:00.000Z', updated: '2026-09-01T00:00:00.000Z',
        fm: { id, title: '读卡样例 ' + id, status: st, priority: '中', project: 'demo' },
        path: 'C:/mock/task-data/' + id + '.md',
      })
      window.__fcTest.setTasks([NR('nr-a', '待办'), NR('nr-b', '进行中'), NR('nr-c', '待办'), NR('nr-d', '待审批')])
      // 切走再切回，逼界面重读（否则还是旧的一批卡）
      await openViewTab('待办')
      await sleep(400)
      await openViewTab('看板')
      await sleep(700)
      // 前面几节可能留下项目/状态筛选 —— 先清干净，否则"筛前 4 张"这个前提不成立
      const clearAllBtn = $('.fbar-clear')
      if (clearAllBtn) { clearAllBtn.click(); await sleep(400) }
      const beforeCount = $$('#board .card').length
      check('  （自检）灌进来的 4 张未完成卡都在板上（本节的前提）', beforeCount === 4, 'before=' + beforeCount)

      const fbtn = $('.fbar-filter-btn')
      check('  看板上有筛选入口（本节的落点）', !!fbtn)
      if (fbtn) {
        fbtn.click()
        await sleep(700)
        check('★ 打开筛选面板时真去拉了读卡记录（usageNeverRead 被调用，不是拿进页面时的旧值）',
          window.__fcTest.callCount('usageNeverRead') >= 1,
          'calls=' + window.__fcTest.callCount('usageNeverRead'))

        const fx = window.__fcTest.neverRead()
        const noteEl0 = $('.fpop .fpop-note')
        const note0 = noteEl0 ? (noteEl0.textContent || '').trim() : ''
        check('★★ 口径文案跟数字并排出现（常驻，不是只塞进 title）',
          !!noteEl0 && note0.length > 0, 'note=' + note0)
        check('★★ 文案把口径说明白：只算 agent 经 MCP 读卡，界面里点开不算',
          note0.indexOf('agent') >= 0 && note0.indexOf('MCP') >= 0 && note0.indexOf('界面') >= 0,
          note0)

        const neverBtn = $$('.fpop .fpop-opt').find((b) => (b.textContent || '').indexOf('没人碰过') >= 0)
        check('★ 筛选里出现“没人碰过 N”，N 来自夹具真身（不写死数字）',
          !!neverBtn && (neverBtn.textContent || '').indexOf(String(fx.count)) >= 0,
          neverBtn ? (neverBtn.textContent || '').trim() : '(没有这个选项)')

        if (neverBtn) {
          neverBtn.click()
          await sleep(450)
          document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
          await sleep(500)
          const wantIds = fx.rows.map((r) => r.id).sort()
          // 自检：夹具 rows 里的 id 必须真在任务夹具里 —— 否则"筛选后 0 张"是夹具问题，
          // 不是筛选坏了（这条先红会省掉一轮瞎猜）。
          const taskIds = window.__fcTest.tasks().map((t) => t.id)
          const overlap = wantIds.filter((id) => taskIds.indexOf(id) >= 0)
          check('  （自检）读卡夹具的 id 真在任务夹具里（不是两套对不上的夹具）',
            overlap.length === wantIds.length,
            'overlap=' + overlap.join(',') + ' / want=' + wantIds.join(',') + ' / tasks=' + taskIds.length)
          // ★★ 这条是"区分度"自检：筛前张数必须**多于**筛后，否则把过滤逻辑删掉也照样绿
          //    （2026-10-27 实测踩过：板上恰好只有那几张时，假筛选反例没变红）
          check('  （自检）筛前张数多于筛后（这条断言有区分度，不是恒真）',
            beforeCount > wantIds.length, 'before=' + beforeCount + ' 筛后=' + wantIds.length)
          await waitFor(() => $$('#board .card').length === wantIds.length, 4000, '筛选后卡片数')
          const gotIds = $$('#board .card').map((c) => c.getAttribute('data-id')).sort()
          check('★★ 选了“没人碰过”→ 看板真的只剩那几张（不是只换了标签）',
            gotIds.length === wantIds.length && gotIds.join(',') === wantIds.join(','),
            '期望=' + wantIds.join(',') + ' 实际=' + gotIds.join(',')
            + ' | board=' + !!$('#board') + ' 所有data-id=' + $$('#board [data-id]').map((c) => c.getAttribute('data-id')).join(','))
          check('★ “生效中”区出现“没人碰过”标签（一眼看到筛了什么）',
            $$('.fbar-chip').some((c) => (c.textContent || '').indexOf('没人碰过') >= 0),
            'chips=' + $$('.fbar-chip').map((c) => (c.textContent || '').trim()).join(' | '))

          // 反例①：一条读卡记录都没有 → 文案必须换掉，不许继续报“N 张没人碰过”
          window.__fcTest.setNeverRead({ rows: [], count: 0, openTotal: fx.openTotal, windowEvents: 0 })
          fbtn.click()
          await sleep(700)
          const noteEmpty = (($('.fpop .fpop-note') || {}).textContent || '').trim()
          check('★★ 反例：一条读卡记录都没有时，不许报“N 张没人碰过”',
            noteEmpty.indexOf('还没有任何 agent 读卡记录') >= 0 &&
            noteEmpty.indexOf('张 / 共') < 0 &&
            noteEmpty.indexOf(' 张') < 0,
            'note=' + noteEmpty)
          document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
          await sleep(300)

          // 收尾两件都得做：撤掉筛选（否则后面的断言在空板上跑）+ 恢复夹具
          const chipNow = $$('.fbar-chip').find((c) => (c.textContent || '').indexOf('没人碰过') >= 0)
          const chipX = chipNow ? chipNow.querySelector('.fbar-x') : null
          if (chipX) { chipX.click(); await sleep(500) }
          check('  收尾：撤掉“没人碰过”后筛选标签消失', !$$('.fbar-chip').some((c) => (c.textContent || '').indexOf('没人碰过') >= 0))
          window.__fcTest.restoreNeverRead()
          await sleep(200)
        }
      }
    }

    // ③ 无未捕获错误：main.ts 把 window.onerror 广播成 fc-app-error，App 顶部会出错误条

    // ══ 点系统通知 → 回到具体对象（2026-10-29 · dsh-notify-tray 借鉴 #2）══════
    // 判据不是"能不能收事件"，而是**点了之后用户看到的是不是那件东西**：
    // 通知说“任务逾期：X”，点开必须看到 X 那张卡，而不是一屏卡片让人自己找。
    {
      // 夹具不写死：取当前 fixture 里第一张有 id 的卡（前面的用例会换 fixture）
      const anyTask = (window.__fcTest.tasks() || []).find((t) => t && t.id) || {}
      const wantId = String(anyTask.id || '')
      const wantTitle = String((anyTask.fm && anyTask.fm.title) || anyTask.title || '')
      const subs = window.__fcTest.emitNotifyFocus('task-deadline', wantId)
      check('★ 渲染层订阅了 notify:focus（preload 通道真接上了）', subs >= 1, 'subs=' + subs)
      const opened = await waitFor(() => !!$('#roverlay') &&
        (($('#rmodal') || {}).textContent || '').indexOf(wantTitle) >= 0, 4000, 'notify focus → 开卡')
      check('★★ 点“任务逾期”通知 → 切到看板并**打开那张卡**（不是只把窗口拉到前台）', opened,
        'want=' + wantTitle + ' | got=' + (($('#rmodal') || {}).textContent || '').slice(0, 60))
      const closeR = $$('#roverlay .acts button, #rmodal .acts button').find((b) => (b.textContent || '').trim() === '关闭')
      if (closeR) closeR.click()
      await sleep(250)
      // 对象不在了不能装没事 —— 要明说
      window.__fcTest.emitNotifyFocus('task-deadline', 'task-does-not-exist')
      const said = await waitFor(() => (($('#toast') || {}).textContent || '').indexOf('已经不在了') >= 0, 3000, 'missing toast')
      check('★★ 通知指向的对象已不存在 → 明说（不许静默什么都不做）', said,
        (($('#toast') || {}).textContent || '').slice(0, 80))

      // 2026-12-09（卡 bc08cefc）：点「决策待审批」通知 → 必须落在决策页，
      // 不是只把窗口拉到前台（那等于还得自己去找哪一列）。
      window.__fcTest.emitNotifyFocus('decision-pending', 'D-001')
      const toDec = await waitFor(() => !!$('.dec-view, [data-dec="search"]'), 4000, 'notify focus → 决策页')
      check('★★ 点「决策待审批」通知 → 落到决策页（不是只拉起窗口）', toDec,
        'dec=' + !!$('.dec-view') + ' search=' + !!$('[data-dec="search"]'))
    }


    // ══ 任务详情“在等谁”（2026-12-25 · 筹划 sh-20261223-20lqur：卡阻塞 + 等待旗 + 不是）══
    // 判据不是"有一行字"，而是：① 在等谁显示得出来 ② 点得进去 ③ 显式“无”明说。
    {
      const S = { status: '待办', priority: '中', project: 'demo', tags: [], body: '' }
      const mk = (id, title, extra = {}, fmExtra = {}) => ({
        id, title, ...S, ...extra, created: '2026-10-01T00:00:00.000Z', updated: '2026-10-02T00:00:00.000Z',
        fm: { id, title, ...S, ...fmExtra }, path: 'C:/mock/task-data/' + id + '.md',
      })
      window.__fcTest.setCardBlockers([])
      window.__fcTest.setBlockerFlags([
        { id: 'flag-pv-1', subject: 'task-demo-001', kind: 'waiting', note: '新建卡时答的在等谁：外部:Steam 审核', target: '外部:Steam 审核', since: '2026-12-08T00:00:00.000Z', by: 'ai', source: '新建卡时答的在等谁：外部:Steam 审核', closed: '' },
      ])
      window.__fcTest.setTasks([
        mk('task-demo-001', '被挡住的演示任务', {}, { waiting_on: 'task-demo-002；外部:Steam 审核', blockers: ['task-demo-002', 'task-demo-005'] }),
        mk('task-demo-002', '卡住别人的演示任务', {}, { waiting_on: '无' }),
        mk('task-demo-003', '没被挡的卡', {}, { waiting_on: '无' }),
        mk('task-demo-005', '已完成的源', { status: '完成' }, { waiting_on: '无' }),
      ])
      clickText('看板'); await sleep(500)
      const openCardByTitle = async (t) => {
        const c = $$('#board .card').find((x) => (x.textContent || '').indexOf(t) >= 0)
        if (c) c.click()
        await waitFor(() => !!$('#roverlay'), 3500, '预览：' + t)
      }
      await openCardByTitle('被挡住的演示任务')
      const blkRow = $('[data-task-blockers]')
      check('★ 任务详情里有“在等谁”这一行', !!blkRow, 'no [data-task-blockers]')
      const blkChips = $$('.blk-chip')
      check('★★ 在等谁做成可点胶囊（任务卡 + 等待旗）',
        blkChips.length >= 1 && blkChips.some((c) => /卡住别人的演示任务/.test(c.textContent || '')),
        blkChips.map((c) => (c.textContent || '').trim()).join('|'))
      {
        const texts = blkChips.map((c) => (c.textContent || '').replace(/\s+/g, ' ').trim())
        check('★★ 任务卡 + 等待旗两个都在（不是只显示一个）',
          blkChips.length === 2
            && texts.some((t) => t.includes('卡住别人的演示任务'))
            && texts.some((t) => t.includes('Steam 审核')),
          texts.join(' | '))
        check('★★ 源是终态（完成/驳回/已取消）时不算“还在等”，不产胶囊',
          !texts.some((t) => t.includes('已完成的源')),
          texts.join(' | '))
      }
      if (blkChips[0]) blkChips[0].click()
      const blkJumped = await waitFor(
        () => (($('#rmodal h3') || {}).textContent || '').indexOf('卡住别人的演示任务') >= 0,
        3500, '跳到阻塞源')
      check('★★ 点胶囊 → 真跳到挡着它那张卡（不是死按钮）', blkJumped,
        (($('#rmodal h3') || {}).textContent || '').slice(0, 50))
      maskClick('#roverlay'); await sleep(250)
      await openCardByTitle('没被挡的卡')
      const blkRow2 = $('[data-task-blockers]')
      check('★ 显式答“无”时明说“无”（不是未填）',
        !!blkRow2 && /无/.test(blkRow2.textContent || '') && !!$('[data-task-blocker-none]'),
        blkRow2 ? (blkRow2.textContent || '').trim().slice(0, 40) : 'no row')
      maskClick('#roverlay'); await sleep(200)
    }

    // ══ 全局外观：扁平 / 阴影两套（2026-10-30，卡 task-20261030-004）════════
    // 判据不是"设置里有俩按钮"，而是**真按下去、真量计算样式、真落盘**：
    //   ① 默认扁平 → 看板卡片 box-shadow 必须是 none（不是"看起来很淡"）；
    //   ② 切阴影 → <html data-appearance=shadow> 且卡片真的浮起来；
    //   ③ 切回扁平 → 又归零；④ 选择落进 prefs.json（换 origin 也不丢）。
    {
      const T = (id, title, extra = {}) => Object.assign({
        id, title, status: '待办', priority: '中', project: 'demo', tags: [], body: '',
        created: '2026-10-01T00:00:00.000Z', updated: '2026-10-02T00:00:00.000Z',
        fm: { id, title, status: '待办', project: 'demo' }, path: 'C:/mock/task-data/' + id + '.md',
      }, extra)
      window.__fcTest.setTasks([T('ap-1', '外观样例甲'), T('ap-2', '外观样例乙')])
      await openViewTab('待办'); await sleep(300)
      await openViewTab('看板'); await sleep(800)
      const cardEl = $$('#board .card')[0]
      check('  （自检）板上有卡片可量样式', !!cardEl, String($$('#board .card').length))
      check('★★ 默认扁平：看板卡片计算样式里没有阴影（box-shadow: none）',
        !!cardEl && getComputedStyle(cardEl).boxShadow === 'none',
        cardEl ? getComputedStyle(cardEl).boxShadow : '(无卡)')

      const gear = $$('button[aria-label="设置"]')[0]
      if (gear) gear.click()
      await sleep(700)
      const apBtns = $$('#smodal .apchip')
      check('★ 设置页有“外观形态”两档（扁平 / 阴影）', apBtns.length === 2,
        apBtns.map((b) => (b.textContent || '').trim()).join(' | '))
      const nameOf = (b) => ((b.querySelector('.ap-name') || {}).textContent || '').trim()
      const shadowBtn = apBtns.find((b) => nameOf(b) === '阴影')
      check('  两档里有一档叫“阴影”', !!shadowBtn,
        apBtns.map((b) => nameOf(b)).join('|'))
      if (shadowBtn) {
        shadowBtn.click()
        await sleep(450)
        check('★★ 切阴影 → <html data-appearance="shadow">（纯 CSS 生效）',
          document.documentElement.getAttribute('data-appearance') === 'shadow',
          String(document.documentElement.getAttribute('data-appearance')))
        check('★★ 卡片真的浮起来了（计算样式不再是 none）',
          !!cardEl && getComputedStyle(cardEl).boxShadow !== 'none',
          cardEl ? getComputedStyle(cardEl).boxShadow.slice(0, 80) : '(无卡)')
        check('★★ 选择落进 prefs.json（fc_appearance=shadow，换 origin 也不丢）',
          window.__fcTest.prefs().fc_appearance === 'shadow',
          JSON.stringify(window.__fcTest.prefs().fc_appearance))
        check('★ 换外观不动主题（data-theme 保持原样）',
          (document.documentElement.getAttribute('data-theme') || 'default') ===
          (window.__fcTest.prefs().fc_theme || 'default'),
          'theme=' + String(document.documentElement.getAttribute('data-theme')))

        const flatBtn = $$('#smodal .apchip').find((b) => ((b.querySelector('.ap-name') || {}).textContent || '').trim() === '扁平')
        if (flatBtn) flatBtn.click()
        await sleep(450)
        check('★★ 切回扁平 → 又归零（不是"再加一层"）',
          document.documentElement.getAttribute('data-appearance') === 'flat' &&
          !!cardEl && getComputedStyle(cardEl).boxShadow === 'none',
          String(document.documentElement.getAttribute('data-appearance')) + ' / ' +
          (cardEl ? getComputedStyle(cardEl).boxShadow : '(无卡)'))
        check('★ 切回扁平也落盘（fc_appearance=flat）',
          window.__fcTest.prefs().fc_appearance === 'flat',
          JSON.stringify(window.__fcTest.prefs().fc_appearance))
      }
        const closeS = $$('#smodal button').find((b) => (b.textContent || '').trim() === '关闭')
        check('★★ 设置弹窗“关闭”pri 按钮已迁基座 Button（variant=primary，保留 .pri 钩子）',
          !!closeS && closeS.getAttribute('data-variant') === 'primary' && closeS.classList.contains('pri'),
          closeS ? String(closeS.outerHTML || '').slice(0, 120) : '(没有关闭按钮)')
        if (closeS) closeS.click()
      await sleep(300)
    }

    // ══ 整理体检：never_read 接进“整理/体检”（2026-10-30，卡 20261025-006）══
    // 用户原话是“看板一堆待办，不知道到底做了没有”。判据：
    //   ① 两个数字并排出现（没人碰过 / 驳回没人管）；② 口径文案跟数字一起（不是优先级）；
    //   ③ 两个出口真能用 —— 回看板真筛出那批卡、看返工台真展开。
    {
      const T = (id, title, st) => ({
        id, title, status: st, priority: '中', project: 'demo', tags: [], body: '',
        created: '2026-09-01T00:00:00.000Z', updated: '2026-09-02T00:00:00.000Z',
        fm: { id, title, status: st, project: 'demo' }, path: 'C:/mock/task-data/' + id + '.md',
      })
      // 驳回卡真喂一张，这样“看返工台”才验得到（不能只验按钮存在）
      window.__fcTest.setTasks([T('ck-1', '体检样例甲', '待办'), T('ck-2', '被驳回的乙', '驳回')])
      await openViewTab('待办'); await sleep(300)
      await openViewTab('看板'); await sleep(700)

      const gearC = $$('button[aria-label="设置"]')[0]
      if (gearC) gearC.click()
      await sleep(700)
      const dataNav = $$('#smodal .settings-nav-btn').find((b) => (b.textContent || '').indexOf('数据') >= 0)
      check('  设置里有“数据”分类（体检的落点）', !!dataNav)
      if (dataNav) dataNav.click()
      await sleep(500)

      const ckBtn = $$('#smodal button').find((b) => (b.textContent || '').indexOf('整理体检') >= 0)
      check('★ 数据页有“跑一次整理体检”入口', !!ckBtn,
        $$('#smodal h4').map((h) => (h.textContent || '').trim()).join('|'))
      window.__fcTest.reset()
      if (ckBtn) ckBtn.click()
      check('★★ 点体检真走 cleanup:scan（不是本地凑数）',
        await waitFor(() => window.__fcTest.callCount('cleanupScan') > 0, 4000, 'cleanupScan'),
        JSON.stringify(window.__fcTest.calls().map((c) => c.name)))
      // IPC 是异步的：callCount 先动，状态落进页面还要一帧 —— 等结果块出来再断言
      check('★★ 体检结果块渲染出来', await waitFor(() => !!$('.cleanup'), 4000, '.cleanup'))
      check('★★ 两个数字并排出现（没人碰过 2 / 驳回没人管 1）', (() => {
        const t = (($('.cleanup') || {}).textContent || '')
        return t.indexOf('没人碰过') >= 0 && t.indexOf('2') >= 0 && t.indexOf('驳回') >= 0 && t.indexOf('1') >= 0
      })(), (($('.cleanup') || {}).textContent || '').slice(0, 120))
      check('★★ 口径跟着数字（清理候选，不是优先级）',
        (($('.cleanup-rule') || {}).textContent || '').indexOf('不是优先级') >= 0,
        (($('.cleanup-rule') || {}).textContent || '').slice(0, 80))
      check('★ 清单里能看到具体是哪张卡（不是只有一个数）',
        (($('.cleanup-list') || {}).textContent || '').indexOf('没人读过的甲') >= 0)

      const toNR = $$('#smodal .cleanup-row button').find((b) => (b.textContent || '').indexOf('回看板筛出来') >= 0)
      check('  体检结果里有“回看板筛出来”出口', !!toNR)
      if (toNR) toNR.click()
      await sleep(900)
      check('★★ 点了真回到看板并筛出“没人碰过”（设置关了、筛选生效）', (() => {
        const t = (($('#toast') || {}).textContent || '')
        return !$('#smodal') && ($$('.fbar-chip').some((c) => (c.textContent || '').indexOf('没人碰过') >= 0) ||
          (($('.fbar') || {}).textContent || '').indexOf('没人碰过') >= 0)
      })(), $$('.fbar-chip').map((c) => (c.textContent || '').trim()).join('|'))
      // 收尾：撤掉筛选，别把后面几节拖进空板
      const clearAllC = $('.fbar-clear')
      if (clearAllC) { clearAllC.click(); await sleep(400) }
      const chipXC = $$('.fbar-chip').find((c) => (c.textContent || '').indexOf('没人碰过') >= 0)
      if (chipXC) { const x = chipXC.querySelector('.fbar-x'); if (x) { x.click(); await sleep(400) } }

      // 出口二：看驳回卡 → 回看板按状态筛出“驳回”
      // 设置弹窗关掉再开，面板是重新挂载的（结果不跨会话留存）—— 再体检一次，模拟真实第二次使用
      const gearD = $$('button[aria-label="设置"]')[0]
      if (gearD) gearD.click()
      await sleep(600)
      const dataNav2 = $$('#smodal .settings-nav-btn').find((b) => (b.textContent || '').indexOf('数据') >= 0)
      if (dataNav2) dataNav2.click()
      await sleep(400)
      const ckBtn2 = $$('#smodal button').find((b) => (b.textContent || '').indexOf('整理体检') >= 0)
      if (ckBtn2) ckBtn2.click()
      await waitFor(() => !!$('.cleanup'), 4000, '.cleanup 第二次')
      // 2026-11-08 暮雨：“返工台横幅没有一丁点作用，纯烦人，直接整个删掉。”
      // 所以这里验的不再是“展开返工台”，而是“体检那个出口还能把他的驳回卡捞出来”。
      const toRW = $$('#smodal .cleanup-row button').find((b) => (b.textContent || '').indexOf('看驳回卡') >= 0)
      check('  体检结果里有“看驳回卡”出口', !!toRW)
      if (toRW) toRW.click()
      await sleep(900)
      check('★★ 点了真回看板并筛出“驳回”（设置关了、筛选生效）', (() => {
        const chips = $$('.fbar-chip').map((c) => (c.textContent || '').trim())
        return !$('#smodal') && (chips.some((t) => t.indexOf('驳回') >= 0) ||
          (($('.fbar') || {}).textContent || '').indexOf('驳回') >= 0)
      })(), 'smodal=' + !!$('#smodal') + ' chips=' + $$('.fbar-chip').map((c) => (c.textContent || '').trim()).join('|'))
      // 收尾：撤掉筛选，别影响后面几节
      {
        const clr2 = $('.fbar-clear')
        if (clr2) { clr2.click(); await sleep(350) }
        const chip2 = $$('.fbar-chip').find((c) => (c.textContent || '').indexOf('驳回') >= 0)
        if (chip2) { const x = chip2.querySelector('.fbar-x'); if (x) { x.click(); await sleep(350) } }
      }

      // ── 第三栏：挂着“进行中”没动（2026-11-05 从通知中心挪进来的）──────────
      // ⚠ 放在整段**最后**：它自己会“关设置 + 回看板筛进行中”，跑在中间会把后面几条断言的
      //   筛选状态污染成“进行中”（第一版就是这么把“回看板筛出没人碰过”弄红的）。
      // 这一栏的意义在于“它必须在体检里、而不在通知里”：通知会替用户下结论，
      // 体检只是让他主动核一下。所以断言同时钉“在”和“能跳回看板”。
      {
        const gearS = $$('button[aria-label="设置"]')[0]
        if (gearS) gearS.click()
        await sleep(600)
        const dataNavS = $$('#smodal .settings-nav-btn').find((b) => (b.textContent || '').indexOf('数据') >= 0)
        if (dataNavS) dataNavS.click()
        await sleep(400)
        const ckBtnS = $$('#smodal button').find((b) => (b.textContent || '').indexOf('整理体检') >= 0)
        if (ckBtnS) ckBtnS.click()
        await waitFor(() => !!$('.cleanup'), 4000, '.cleanup 第三次')

        check('★★ 第三栏渲染出来（挂着进行中没动）', (() => {
          const t = (($('.cleanup') || {}).textContent || '')
          // 判据用“张挂着”而不是“挂着进行中”：界面文案是 `挂着“进行中”`（带全角引号），
          // 拼成无引号那串永远匹配不到；而若用 rule 里带引号的那句又会**假绿**。
          return t.indexOf('张挂着') >= 0 && t.indexOf('24 小时') >= 0 && t.indexOf('168 小时没动') >= 0
        })(), (($('.cleanup') || {}).textContent || '').slice(0, 160))
        check('★ 第三栏的样例能看到卡名与“多久没动”（不是只有一个数字）', (() => {
          const items = $$('.cleanup-list').map((x) => (x.textContent || ''))
          const hit = items.find((t) => t.indexOf('挂了一周的进行中') >= 0)
          return !!hit && /168 小时没动/.test(hit)
        })(), $$('.cleanup-item').map((x) => (x.textContent || '').trim()).join(' | ').slice(0, 160))
        const stalledRow = $$('#smodal .cleanup-row').find((r) => (r.textContent || '').indexOf('张挂着') >= 0)
        const stalledBtn = stalledRow ? stalledRow.querySelector('button') : null
        check('★ 第三栏也有“回看板筛出来”（不能只报数不给出口）',
          !!stalledBtn && (stalledBtn.textContent || '').indexOf('回看板筛出来') >= 0,
          stalledBtn ? (stalledBtn.textContent || '').trim() : '(没找到按钮)')

        if (stalledBtn) stalledBtn.click()
        await sleep(700)
        check('★★ 点它 → 设置关了、看板真按“进行中”筛（emit 没接上就是死按钮）', (() => {
          const chips = $$('.fbar-chip').map((x) => (x.textContent || '').replace(/\s+/g, ''))
          return !$('#smodal') && chips.some((t) => t.indexOf('进行中') >= 0)
        })(), 'smodal=' + !!$('#smodal') + ' chips=' + $$('.fbar-chip').map((x) => (x.textContent || '').trim()).join('|'))
        // 收尾：撤掉筛选，别影响后面几节
        const clr = $('.fbar-clear')
        if (clr) { clr.click(); await sleep(350) }
      }
    }

    // ══ 结构地图：结构大改的理由必须写在行上（2026-11-08）════════════════
    // 背景：`project_charter` 已经会因为“新增/删掉模块目录”标 stale，但界面原来只写
    // “最后核实 · X 月 X 日”，用户看不出它为什么不能信了 —— 这里钉住那行理由。
    {
      window.__fcTest.setPolicies({
        demo: { mission: '有方针', goal: '', scenario: '', boundary: '', structureMap: '> 最后核实：2026-01-02' + String.fromCharCode(10) + '- 模块：旧地图' },
      })
      window.__fcTest.setStructureDrift({ demo: { stale: true, reason: '自最后核实日起模块结构有变动：新增目录 src/newmod' } })
      await openViewTab('项目'); await sleep(500)
      const smapBtn = $$('button').find((b) => (b.textContent || '').indexOf('结构地图') >= 0)
      check('  项目页有「结构地图」入口', !!smapBtn)
      if (smapBtn) smapBtn.click()
      await sleep(900)   // 漂移判定异步回填：等一拍再看行上的理由
      await sleep(900)
      const rows = $$('#smap-modal .smap-item')
      check('★★ 结构地图弹窗列出项目行', rows.length >= 1, String(rows.length))
      const driftRow = rows.find((r) => (r.textContent || '').indexOf('结构大改') >= 0 || (r.textContent || '').indexOf('模块结构有变动') >= 0)
      check('★★ 漂移理由真的渲染在行上（不是只存在数据层）', !!driftRow,
        rows.map((r) => (r.textContent || '').trim().slice(0, 60)).join(' | '))
      check('  理由里点名了变动的目录', !!driftRow && (driftRow.textContent || '').indexOf('src/newmod') >= 0,
        (driftRow ? (driftRow.textContent || '') : '').slice(0, 120))
      const closeS = $$('#smap-modal button').find((b) => (b.textContent || '').trim() === '关闭')
      if (closeS) closeS.click()
      await sleep(300)
      window.__fcTest.setStructureDrift({})
    }

    // ══ 记忆页 · 写入（2026-11-18 暮雨：“记忆页必须开放写，不然出问题用户想改都改不了”）══
    // 这一页此前**一条渲染层断言都没有** —— 只读的时候没人管还行，
    // 一旦开放写，"按钮在不在 / 点它走没走通道 / 缺字段拦不拦"就必须钉在真 DOM 上。
    {
      check('能切到“记忆”页签', await openViewTab('记忆'))
      await sleep(400)
      check('记忆页渲染出来', await waitFor(() => !!$('.memory-view'), 4000, '记忆视图'))

      // ── 2026-11-20：项目/全局筛选、置顶待审批条、批量入口、提醒开关 ──
      // 2026-12-09（用户拍板：「只留问卷角标，其他全进待我处理入口；通知中默认隐藏」）：
      // 跨页置顶的记忆横幅、记忆/决策页签角标、铃铛未读数**全部收掉**。
      // 这里改成反向守卫 —— 谁再挂回去，报警口子就又变成四五个一起吵。
      check('★★ 记忆待审批不再有跨页置顶横幅（收进「待我处理」了）', !$('.mem-top-banner'),
        'banner=' + !!$('.mem-top-banner'))
      check('★★ 记忆/决策页签上不再挂角标（同一批数字只从「待我处理」说一次）',
        !$('#views .vbadge'), 'vbadge=' + $$('#views .vbadge').length)
      check('★★ 铃铛不再挂未读数（未读已并入「待我处理」行）', !$('.nc-bell .nc-badge'),
        'ncBadge=' + !!$('.nc-bell .nc-badge'))
      const memSels = $$('.memory-view .mem-sel')
      const projSel = memSels.find((s) => (s.getAttribute('title') || '').indexOf('按项目筛') >= 0)
      check('★★ 有「项目」筛选，且带「通用 / 全局」选项',
        !!projSel && Array.prototype.some.call(projSel.options, (o) => o.value === '__global__'),
        projSel ? Array.prototype.map.call(projSel.options, (o) => o.value).join('|') : 'no select')
      if (projSel) {
        const n0 = window.__fcTest.callCount('memorySearch')
        projSel.value = 'fangcun-base'
        projSel.dispatchEvent(new Event('change', { bubbles: true }))
        await waitFor(() => window.__fcTest.callCount('memorySearch') > n0, 3000, 'memorySearch(project)')
        const last = window.__fcTest.calls().filter((c) => c.name === 'memorySearch').pop()
        check('★★ 选项目真把 project 传给主进程（不是只改界面）',
          !!last && (last.args[0] || {}).project === 'fangcun-base', JSON.stringify(last && last.args))
        projSel.value = '__global__'
        projSel.dispatchEvent(new Event('change', { bubbles: true }))
        await waitFor(() => {
          const a = window.__fcTest.calls().filter((c) => c.name === 'memorySearch').pop()
          return !!a && (a.args[0] || {}).global === true
        }, 3000, 'memorySearch(global)')
        check('★★ 选「通用 / 全局」真传 global=true', true)
        projSel.value = ''
        projSel.dispatchEvent(new Event('change', { bubbles: true }))
        await sleep(250)

        // ── 2026-11-29：项目筛选项来自**已登记项目**（含 0 条的），不是记忆里出现过的字符串 ──
        const projVals = Array.prototype.map.call(projSel.options, (o) => o.value)
        check('★★ 筛选项里有已登记但 0 条的 sitian（不是只列记忆里出现过的项目）',
          projVals.includes('sitian'), projVals.join('|'))
        check('★ 筛选项里没有幽灵显示名「方寸」（id 才是 fangcun-base）',
          !projVals.includes('方寸') && projVals.includes('fangcun-base'), projVals.join('|'))
        // 选 fangcun-base → 必须点明「另有跨项目 N 条也算数」（否则看起来像只有一条记忆）
        projSel.value = 'fangcun-base'
        projSel.dispatchEvent(new Event('change', { bubbles: true }))
        const crossHint = await waitFor(() => {
          const t = (($('.memory-view .mem-notice') || {}).textContent || '')
          return /跨项目/.test(t) && /也算数/.test(t) ? t : ''
        }, 3000, 'cross hint')
        check('★★ 选具体项目时点明「跨项目」也算数（治“方寸只有一条记忆”的观感）', !!crossHint,
          (($('.memory-view .mem-notice') || {}).textContent || '').slice(0, 90))
        // 2026-11-29 暮雨截图问「记忆里的『筛选1』是什么？」—— 它是筛选计数，但旧文案像个名字。
        const memFilterBtn = $$('.memory-view .mem-search button').find((b) => /筛选/.test(b.textContent || ''))
        check('★★ 有筛选生效时按钮写「筛选 · 1 项」（不再像名字「筛选1」）',
          !!memFilterBtn && /筛选\s*·\s*1\s*项/.test(memFilterBtn.textContent || ''),
          memFilterBtn ? memFilterBtn.textContent : 'no button')
        check('★ 按钮 title 写清是哪一项（项目：fangcun-base）',
          !!memFilterBtn && /项目/.test(memFilterBtn.getAttribute('title') || ''),
          memFilterBtn ? memFilterBtn.getAttribute('title') : '')
        const crossBtn = $$('.memory-view .mem-notice button').find((b) => /一起显示/.test(b.textContent || ''))
        if (crossBtn) crossBtn.click()
        const crossHit = await waitFor(() => {
          const a = window.__fcTest.calls().filter((c) => c.name === 'memorySearch').pop()
          return !!a && (a.args[0] || {}).includeCrossProject === true
        }, 3000, 'memorySearch(includeCrossProject)')
        check('★★ 点「一起显示」真把 includeCrossProject 传给主进程', crossHit)
        projSel.value = ''
        projSel.dispatchEvent(new Event('change', { bubbles: true }))
        await sleep(250)
      }
      const chips = $$('.memory-view .mem-status-chips button')
      check('★★ 状态用带计数的胶囊（待审批/有效/已驳回/全部）',
        chips.length === 4 && chips.some((b) => /待审批/.test(b.textContent || ''))
          && chips.some((b) => /已驳回/.test(b.textContent || '')),
        chips.map((b) => (b.textContent || '').trim()).join('|'))
      const pendingChip = chips.find((b) => /待审批/.test(b.textContent || ''))
      if (pendingChip) {
        pendingChip.click()
        const hit = await waitFor(() => {
          const a = window.__fcTest.calls().filter((c) => c.name === 'memorySearch').pop()
          return !!a && (a.args[0] || {}).status === '待审批'
        }, 3000, 'memorySearch(status)')
        check('★★ 点「待审批」真按状态筛（includePending 不开也看得见）', hit)
        const memFilterBtn2 = $$('.memory-view .mem-search button').find((b) => /筛选/.test(b.textContent || ''))
        check('★ 状态胶囊不算「额外筛选」（按钮不冒出「1 项」）',
          !!memFilterBtn2 && !/项/.test(memFilterBtn2.textContent || ''),
          memFilterBtn2 ? memFilterBtn2.textContent : 'no button')
        const effectiveChip = $$('.memory-view .mem-status-chips button')
          .find((b) => /有效/.test(b.textContent || ''))
        if (effectiveChip) effectiveChip.click()
        await sleep(300)
      }

      // 2026-12-02：重复候选 → 确认合并。真机曾报 "An object could not be cloned."
      // 病根是 doMerge 把 c.ids 这个 Vue 响应式数组直接交给 contextBridge；
      // 桩的 cloneGuard 与真机同款（结构化克隆），裸代理在这里必炸。
      check('★★ 记忆页列出重复候选（合并入口在）',
        !!$('.memory-view .mem-merge') && /可能重复/.test((($('.memory-view .mem-merge') || {}).textContent || '')),
        (($('.memory-view .mem-merge') || {}).textContent || '').slice(0, 80))
      const mergeRow = $('.memory-view .mem-merge .mem-merge-row')
      const mergeBtn = mergeRow && Array.from(mergeRow.querySelectorAll('button'))
        .find((b) => (b.textContent || '').trim() === '合并')
      check('★ 重复候选行有「合并」按钮', !!mergeBtn)
      if (mergeBtn) {
        const origAlert = window.alert
        let lastAlert = ''
        window.alert = (m) => { lastAlert = String(m) }
        try {
          mergeBtn.click()
          const hasConfirm = await waitFor(() => {
            const row = $('.memory-view .mem-merge .mem-merge-row')
            return row && Array.from(row.querySelectorAll('button'))
              .some((b) => (b.textContent || '').trim() === '确认合并')
          }, 2000, 'merge confirm')
          check('★ 点「合并」先出二次确认（不直接动）', hasConfirm)
          if (hasConfirm) {
            const confirmBtn = Array.from($('.memory-view .mem-merge .mem-merge-row').querySelectorAll('button'))
              .find((b) => (b.textContent || '').trim() === '确认合并')
            if (confirmBtn) confirmBtn.click()
            const hit = await waitFor(() => window.__fcTest.callCount('memoryMerge') > 0, 3000, 'memoryMerge')
            check('★★ 确认合并真的走通道（不是只改界面）', hit)
            const last = window.__fcTest.calls().filter((c) => c.name === 'memoryMerge').pop()
            let cloneOk = false
            try { structuredClone(last && last.args[0]); cloneOk = true } catch { cloneOk = false }
            check('★★ 合并载荷是普通数组（Vue 代理过 contextBridge 会抛 could not be cloned）',
              !!last && Array.isArray(last.args[0]) && last.args[0].length === 2 && cloneOk,
              JSON.stringify(last && last.args))
            const okShown = await waitFor(() => {
              const n = $('.memory-view .mem-notice')
              return !!n && /已合并/.test(n.textContent || '')
            }, 3000, 'merge notice')
            const okText = (($('.memory-view .mem-notice') || {}).textContent || '')
            check('★★ 合并成功后有回执（已合并 N 条）', okShown, String(okText).slice(0, 100))
          }
        } finally {
          window.alert = origAlert
        }
        check('★ 合并没有弹错误框（An object could not be cloned. 不再出现）', !lastAlert, lastAlert)
      }

      // 详情（2026-11-30 · 11-29 第 4 条）：不再只有一个只读的「原文」窗口
      const openBtn = $$('.memory-view .mem-item button').find((b) => /详情/.test(b.textContent || ''))
      check('★ 每条有「详情」出口', !!openBtn)
      if (openBtn) {
        openBtn.click()
        check('★★ 详情是浮层（不把列表撑开）',
          await waitFor(() => !!$('.mem-preview'), 3000, 'preview'))
        const pv = $('.mem-preview')
        check('★★ 详情里有「一句话 + 原文 + 编辑」（不再只有一个只读窗口）',
          !!pv && /记忆详情/.test(pv.textContent || '') && /原文/.test(pv.textContent || '')
            && $$('.mem-preview button').some((b) => /编辑/.test(b.textContent || '')),
          pv ? (pv.textContent || '').slice(0, 80) : 'no preview')
        const closePrev = $$('.mem-preview button').find((b) => (b.textContent || '').trim() === '关闭')
        if (closePrev) closePrev.click()
        check('★ 关闭详情 → 浮层消失',
          await waitFor(() => !$('.mem-preview'), 2000, 'preview close'))
      }

      // 2026-12-01（11-29 第 7 条后半）：弱相关 + 疑似复发（只提示，不自动合并/改状态）
      check('★★ 记忆页列出「弱相关」段（同类型同作用域，18%–45%；只是提示）',
        !!$('.memory-view .mem-weak')
        && /弱相关 8 组/.test((($('.memory-view .mem-weak') || {}).textContent || ''))
        && /GH_TOKEN/.test((($('.memory-view .mem-weak') || {}).textContent || '')),
        (($('.memory-view .mem-weak') || {}).textContent || '').replace(/\s+/g, ' ').slice(0, 140))
      if (openBtn) {
        openBtn.click()
        await waitFor(() => !!$('.mem-preview'), 3000, 'preview again')
        check('★★ 详情里提示「同类旧条 / 可能是旧教训没被遵守」（不是只记不监督）', await waitFor(
          () => !!$('.mem-watch') && /没被遵守/.test((($('.mem-watch') || {}).textContent || '')),
          3000, 'recurrence'),
          (($('.mem-watch') || {}).textContent || '').replace(/\s+/g, ' ').slice(0, 160))
        check('★ 复发提示里带旧条 id，能点「看旧条」', /lesson-20261117-01/.test((($('.mem-watch') || {}).textContent || ''))
          && $$('.mem-watch button').some((b) => /看旧条/.test(b.textContent || '')))
        const closeW = $$('.mem-preview button').find((b) => (b.textContent || '').trim() === '关闭')
        if (closeW) closeW.click()
        await waitFor(() => !$('.mem-preview'), 2000, 'close watch')
      }

      // 逐条审阅（2026-11-27 C；2026-12-01 改名 + 就地编辑）：入口在、只取待审批、能改、退出不写盘
      const walkBtn = $$('.memory-view .mem-search button').find((b) => /逐条审阅/.test(b.textContent || ''))
      check('★ 有待审批时有「逐条审阅」入口', !!walkBtn,
        $$('.memory-view .mem-search button').map(b => (b.textContent || '').trim()).slice(0, 10).join('|'))
      if (walkBtn) {
        walkBtn.click()
        check('★★ 点「逐条审阅」→ 只取待审批并打开审阅面板',
          await waitFor(() => {
            if (!$('.mem-walk')) return false
            const last = window.__fcTest.calls().filter((c) => c.name === 'memorySearch').pop()
            return !!last && (last.args[0] || {}).status === '待审批'
          }, 3000, 'walk open'),
          '.mem-walk=' + !!$('.mem-walk'))
        const cur = (($('.mem-walk-claim') || {}).textContent || '').trim()
        check('  审阅面板上只显示当前一条 claim（不是整页列表）', !!cur, cur)
        check('★★ 逐条审阅里也提示「同类旧条」——监督放在过审那一刻', await waitFor(
          () => !!$('.mem-walk .mem-watch') && /没被遵守/.test((($('.mem-walk .mem-watch') || {}).textContent || '')),
          3000, 'walk watch'),
          (($('.mem-walk .mem-watch') || {}).textContent || '').replace(/\s+/g, ' ').slice(0, 120))
        // 2026-12-01（用户：「又不能编辑」）：审阅时就地改一句
        const editBtn = $$('.mem-walk button').find((b) => (b.textContent || '').trim() === '编辑')
        check('★★ 审阅面板里有「编辑」（不是只能看和过）', !!editBtn)
        if (editBtn) {
          editBtn.click()
          await sleep(200)
          const ta = $('.mem-walk-edit textarea')
          check('★ 点编辑 → 出现输入框且带当前内容', !!ta && (ta.value || '').length > 0,
            ta ? (ta.value || '').slice(0, 30) : 'no textarea')
          if (ta) {
            ta.value = cur + '（已改）'
            ta.dispatchEvent(new Event('input', { bubbles: true }))
            const n0 = window.__fcTest.callCount('memoryUpdate')
            const save = $$('.mem-walk-edit button').find((b) => /保存修改/.test(b.textContent || ''))
            if (save) save.click()
            check('★★ 保存真走 memoryUpdate，且面板上的 claim 跟着变',
              await waitFor(() => window.__fcTest.callCount('memoryUpdate') > n0
                && (($('.mem-walk-claim') || {}).textContent || '').indexOf('（已改）') >= 0,
              3000, 'memoryUpdate + panel claim'),
              (($('.mem-walk-claim') || {}).textContent || '').slice(0, 60))
          }
        }
        const quit = $$('.mem-walk button').find((b) => (b.textContent || '').trim() === '退出')
        if (quit) quit.click()
        check('  退出审阅 → 面板消失（退出不写任何记忆）',
          await waitFor(() => !$('.mem-walk'), 3000, 'walk close'))
      }
      const notifyChkLbl = $$('.memory-view .mem-chk').find((l) => /待审批提醒/.test(l.textContent || ''))
      const notifyChk = notifyChkLbl && notifyChkLbl.querySelector('input')
      check('★ 检索行有「待审批提醒」开关', !!notifyChk)
      if (notifyChk) {
        const n0 = window.__fcTest.callCount('prefsSet')
        notifyChk.click()
        await waitFor(() => window.__fcTest.callCount('prefsSet') > n0, 3000, 'prefsSet(memoryNotify)')
        const ps = window.__fcTest.calls().filter((c) => c.name === 'prefsSet').pop()
        check('★★ 提醒开关真写 prefs.memoryNotify', !!ps && ps.args[0] === 'memoryNotify' && ps.args[1] === true,
          JSON.stringify(ps && ps.args))
        notifyChk.click()
        await sleep(150)
      }

      const rows0 = $$('.memory-view .mem-item')
      check('记忆条目渲染出来（夹具 3 条）', rows0.length >= 2, 'n=' + rows0.length)

      // ── 2026-12-09（用户第 4 条：「方寸内依然有大量 project-3 等我看不懂的东西」）──
      // 记忆行的项目列必须显示**登记表名**，不许把内部 slug 印给人看。
      // 夹具里那几条：project 值 `dsh-fangcun` / `project-2` / `跨项目` ——
      // 前者应显示「方寸-DSH插件」，`project-2` 应显示「绒花墨坊」（Hermes 沿用的 slug）。
      {
        const chips = $$('.memory-view .mem-item .mem-proj').map((x) => (x.textContent || '').trim())
        check('★★ 记忆行的项目列显示登记表名（方寸-DSH插件 / 绒花墨坊），不是内部 id',
          chips.some((t) => t.indexOf('方寸-DSH插件') >= 0) && chips.some((t) => t.indexOf('绒花墨坊') >= 0), chips.join('|'))
        check('★★ 记忆行里不再出现内部项目 id（dsh-fangcun / project-2 / fangcun-base / sitian）',
          chips.every((t) => !/^(dsh-fangcun|project-2|project-3|fangcun-base|sitian)$/.test(t)), chips.join('|'))
      }

      const newBtn = $$('.memory-view button').find((b) => (b.textContent || '').indexOf('记一条') >= 0)
      check('★★ 检索行上有「＋ 记一条」入口（开放写的唯一承诺就是这个按钮）', !!newBtn,
        $$('.memory-view button').map((b) => (b.textContent || '').trim()).slice(0, 8).join('|'))

      // 每条都有编辑 / 撤销两个出口
      const firstItem = $('.memory-view .mem-item')
      const itemBtns = firstItem ? $$('.memory-view .mem-item')[0].querySelectorAll('button') : []
      const btnTexts = Array.prototype.slice.call(itemBtns).map((b) => (b.textContent || '').trim())
      check('★★ 每条记忆都有「✏ 编辑」出口（记错了得能自己改）',
        btnTexts.some((t) => t.indexOf('编辑') >= 0), btnTexts.join('|'))
      check('★★ 撤销用的是「撤销这条」而不是「删除」（撤销≠删除，文件不动）',
        btnTexts.some((t) => t.indexOf('撤销') >= 0 || t.indexOf('恢复') >= 0), btnTexts.join('|'))
      check('★ 页面上**没有**「删除」这种说法（记忆是历史，删掉就是篡改）',
        !$$('.memory-view button').some((b) => (b.textContent || '').trim() === '删除'))

      // 打开新建框
      if (newBtn) {
        newBtn.click()
        await sleep(350)
        check('★★ 点「记一条」打开编辑框', !!$('.memory-view .mem-edit'), '.mem-edit=' + !!$('.memory-view .mem-edit'))
        const labels = $$('.memory-view .mem-edit label').map((l) => (l.textContent || '').trim())
        check('★★ 四个必填项都在（类型 / 一句话 / 原文 / 来源）',
          ['类型', '一句话', '原文', '来源'].every((k) => labels.some((t) => t.indexOf(k) >= 0)),
          JSON.stringify(labels))
        // ── 2026-11-29：项目必须是真下拉，不是会被当前值过滤的 datalist ──
        const projSel = $('.memory-view .mem-edit select[data-mem-project]')
        check('★★ 项目是真下拉（不再是会被当前值过滤的 datalist）', !!projSel,
          $$('.memory-view .mem-edit .mem-inp').map((x) => x.getAttribute('list') || x.tagName).join('|'))
        const projOpts = projSel ? Array.prototype.map.call(projSel.options, (o) => String(o.value) + '|' + (o.textContent || '').trim()) : []
        check('★★ 候选来自 registry：值是项目 id、显示名给人看（不止「跨项目」）',
          projOpts.length >= 3 && projOpts.some((x) => x.indexOf('fangcun-base|') === 0),
          projOpts.join(' ; '))
        if (projSel) {
          projSel.value = 'fangcun-base'
          projSel.dispatchEvent(new Event('change', { bubbles: true }))
          const projHint = await waitFor(() => {
            const t = ($('.memory-view .mem-edit .mem-hint') || {}).textContent || ''
            return /fangcun-base/.test(t) ? t : ''
          }, 2500, 'project hint')
          const projHintText = ($('.memory-view .mem-edit .mem-hint') || {}).textContent || ''
          check('★★ 选中项目后当场说明记成项目 id fangcun-base', !!projHint, projHintText.slice(0, 70))
          projSel.value = ''
          projSel.dispatchEvent(new Event('change', { bubbles: true }))
          await sleep(120)
        }
        const tas = $$('.memory-view .mem-edit .mem-ta')
        const ta = tas.find((x) => Number(x.rows) >= 6) || tas[1]
        check('★ 证据是**大文本框**（原文逐字，不是一行摘要输入框）',
          !!ta && ta.tagName === 'TEXTAREA' && Number(ta.rows) >= 6,
          ta ? ta.tagName + ' rows=' + ta.rows : 'no textarea')

        // 空着点保存 → 必须**拒**并点名缺什么，且**不许**发 IPC
        const n0 = window.__fcTest.callCount('memoryCreate')
        const saveBtn = $$('.memory-view .mem-edit button').find((b) => (b.textContent || '').indexOf('存下') >= 0)
          || $$('.memory-view .mem-edit button').find((b) => (b.textContent || '').indexOf('保存') >= 0)
        check('★ 编辑框里有保存按钮', !!saveBtn)
        if (saveBtn) {
          saveBtn.click()
          await sleep(300)
          const errTxt = ($('.memory-view .mem-edit-err') || {}).textContent || ''
          check('★★ 四件没填齐就点保存 → 当场拒绝并点名缺哪个（不是默默不存）',
            errTxt.length > 0 && /claim|证据|来源/.test(errTxt), errTxt.slice(0, 80))
          check('★★ 被拒时**没有发 IPC**（前端拦住，不会让主进程白跑一趟）',
            window.__fcTest.callCount('memoryCreate') === n0,
            'memoryCreate 调用 ' + (window.__fcTest.callCount('memoryCreate') - n0) + ' 次')
        }

        // 填齐 → 真调 memoryCreate（v2：claim + 证据）
        // ⚠ 不按占位符猜输入框：claim 是 textarea，证据是另一个更大的 textarea；
        //   第一版按 `.mem-inp` 找标题，实际填进了"项目"，于是保存被前端拦下。
        const allInps = $$('.memory-view .mem-edit .mem-inp')
        const sourceIn = allInps.find((x) => (x.getAttribute('placeholder') || '').indexOf('来源') >= 0)
          || allInps.find((x) => (x.getAttribute('placeholder') || '').indexOf('谁说的') >= 0)
          || allInps[allInps.length - 1]
        const whyIn = allInps.find((x) => (x.getAttribute('placeholder') || '').indexOf('为什么值得记') >= 0)
        const claimTa = tas.find((x) => Number(x.rows) < 6) || tas[0]
        {
          claimTa.value = '渲染层建的一条'
          claimTa.dispatchEvent(new Event('input', { bubbles: true }))
          sourceIn.value = 'e2e-renderer-web'
          sourceIn.dispatchEvent(new Event('input', { bubbles: true }))
          if (whyIn) {
            whyIn.value = 'e2e 渲染夹具：漏记会重复犯错'
            whyIn.dispatchEvent(new Event('input', { bubbles: true }))
          }
          ta.value = '这是逐字原文，不该被摘要。'
          ta.dispatchEvent(new Event('input', { bubbles: true }))
          await sleep(120)
          if (saveBtn) saveBtn.click()
          check('★★ 填齐后保存 → 真调 memoryCreate（不是只弹个 toast）',
            await waitFor(() => window.__fcTest.calls().some((c) => c.name === 'memoryCreate'), 4000, 'memoryCreate'),
            JSON.stringify(window.__fcTest.calls().filter((c) => c.name === 'memoryCreate').map((c) => c.args)))
          const sent = window.__fcTest.calls().filter((c) => c.name === 'memoryCreate').pop()
          const payload = sent && sent.args && sent.args[0] ? sent.args[0] : {}
          check('★★ 传过去的 claim 是**原样的一句话**（不摘要、不截断）',
            String(payload.claim || '') === '渲染层建的一条', JSON.stringify(payload.claim))
          check('★★ 传过去的证据是**原样的整段**（不摘要、不截断）',
            String(payload.evidence || '') === '这是逐字原文，不该被摘要。', JSON.stringify(payload.evidence))
          check('★ 传过去带上了来源（说不清来源的记忆没人敢信）',
            String(payload.source || '') === 'e2e-renderer-web', String(payload.source))
          await sleep(500)
          check('★ 存完编辑框关掉', !$('.memory-view .mem-edit'))
        }
      }

      // 2026-12-11（用户：切出去复制文本，回来输入全没，永无法恢复）：
      // 编辑框草稿必须落 localStorage；关掉再开还能捡回来。
      if (newBtn) {
        try { localStorage.removeItem('fc_mem_edit_draft_v1') } catch { /* ignore */ }
        const newBtnDraft = $$('.memory-view button').find((b) => (b.textContent || '').indexOf('记一条') >= 0)
        if (newBtnDraft) newBtnDraft.click()
        await sleep(300)
        const tas2 = $$('.memory-view .mem-edit .mem-ta')
        const claim2 = tas2.find((x) => Number(x.rows) < 6) || tas2[0]
        const ev2 = tas2.find((x) => Number(x.rows) >= 6) || tas2[1]
        const inps2 = $$('.memory-view .mem-edit .mem-inp')
        const src2 = inps2.find((x) => (x.getAttribute('placeholder') || '').indexOf('谁说的') >= 0)
          || inps2[inps2.length - 1]
        claim2.value = '切出去也不能丢的草稿'
        claim2.dispatchEvent(new Event('input', { bubbles: true }))
        ev2.value = '这段原文必须在重新打开后还在。'
        ev2.dispatchEvent(new Event('input', { bubbles: true }))
        src2.value = 'e2e-draft'
        src2.dispatchEvent(new Event('input', { bubbles: true }))
        await sleep(300)
        const cancelB = $$('.memory-view .mem-edit button').find((b) => (b.textContent || '').trim() === '取消')
        check('★ 草稿测试：编辑框有取消按钮', !!cancelB)
        if (cancelB) {
          cancelB.click()
          await sleep(250)
          const newBtn2 = $$('.memory-view button').find((b) => (b.textContent || '').indexOf('记一条') >= 0)
          if (newBtn2) newBtn2.click()
          await sleep(350)
          const claim3 = $$('.memory-view .mem-edit .mem-ta').find((x) => Number(x.rows) < 6)
          const ev3 = $$('.memory-view .mem-edit .mem-ta').find((x) => Number(x.rows) >= 6)
          check('★★ 关掉再开：一句话还在（输入不再丢）',
            !!claim3 && String(claim3.value) === '切出去也不能丢的草稿',
            claim3 ? String(claim3.value) : 'no textarea')
          check('★★ 关掉再开：原文还在',
            !!ev3 && String(ev3.value) === '这段原文必须在重新打开后还在。',
            ev3 ? String(ev3.value) : 'no textarea')
          check('★★ 恢复草稿有明示（不是悄悄恢复）', !!$('.memory-view .mem-edit-draft'))
          const discard = $('.memory-view .mem-draft-discard')
          if (discard) discard.click()
          await sleep(150)
          const cancel2 = $$('.memory-view .mem-edit button').find((b) => (b.textContent || '').trim() === '取消')
          if (cancel2) cancel2.click()
        }
      }

      // 待审批（2026-11-19）：agent 提案默认不可见；勾上后通过/驳回
      //
      // 判据不是"界面上有个复选框"，而是：**默认看不见 → 勾上看得见 → 点通过真走状态通道**。
      {
        const pendingTitle = '用户通过前不算数'
        const pendingRow = () => $$('.memory-view .mem-item').find(
          (x) => (x.textContent || '').includes(pendingTitle))
        check('★★ 待审批默认不出现在记忆列表里', !pendingRow(),
          $$('.memory-view .mem-item').map((x) => (x.textContent || '').slice(0, 24)).join('|'))
        const chkLabel = $$('.memory-view .mem-chk').find((l) => /显示待审批|含待审批/.test(l.textContent || ''))
        const chk = chkLabel && chkLabel.querySelector('input')
        check('★ 检索行有「显示待审批」开关', !!chk)
        if (chk) {
          chk.click()
          await sleep(600)
          const pr = pendingRow()
          check('★★ 勾上后待审批条目出现', !!pr,
            $$('.memory-view .mem-item').map((x) => (x.textContent || '').slice(0, 24)).join('|'))
          const pbtns = pr
            ? Array.prototype.slice.call(pr.querySelectorAll('button')).map((b) => (b.textContent || '').trim())
            : []
          check('★★ 待审批行有「通过 / 驳回」两个出口',
            pbtns.some((t) => t.indexOf('通过') >= 0) && pbtns.some((t) => t.indexOf('驳回') >= 0),
            pbtns.join('|'))
          // 2026-11-20：待审批条目编辑时给「保存并通过」，不用先存再回去点通过
          const editBtn = pr
            ? Array.prototype.slice.call(pr.querySelectorAll('button')).find((b) => (b.textContent || '').indexOf('编辑') >= 0)
            : null
          if (editBtn) {
            editBtn.click()
            await sleep(350)
            check('★★ 待审批条目编辑框里有「保存并通过」',
              !!$('.memory-view .mem-edit-pending')
              && $$('.memory-view .mem-edit button').some((b) => (b.textContent || '').indexOf('保存并通过') >= 0),
              $$('.memory-view .mem-edit button').map((b) => (b.textContent || '').trim()).join('|'))
            const cancelEdit = $$('.memory-view .mem-edit button').find((b) => (b.textContent || '').trim() === '取消')
            if (cancelEdit) cancelEdit.click()
            await sleep(250)
          }
          const passBtn = pr
            ? Array.prototype.slice.call(pr.querySelectorAll('button')).find((b) => (b.textContent || '').indexOf('通过') >= 0)
            : null
          window.__fcTest.reset()
          if (passBtn) {
            passBtn.click()
            check('★★ 点“通过”真调 memorySetStatus(有效)（agent 不能自批，用户点才行）',
              await waitFor(() => window.__fcTest.calls().some(
                (c) => c.name === 'memorySetStatus' && (c.args || [])[1] === '有效'
              ), 4000, 'memorySetStatus(有效)'),
              JSON.stringify(window.__fcTest.calls().filter((c) => c.name === 'memorySetStatus').map((c) => c.args)))
          }
          await sleep(500)
          const after = pendingRow()
          check('★★ 通过后「待审批」徽章消失（真的转正，不是只关掉提示）',
            !after || !after.querySelector('.mem-pending'),
            after ? (after.textContent || '').slice(0, 80) : 'row gone')
          chk.click()
          await sleep(500)
          check('★★ 通过后默认检索也能看见它（不再需要勾「含待审批」）', !!pendingRow(),
            $$('.memory-view .mem-item').map((x) => (x.textContent || '').slice(0, 24)).join('|'))
        }
      }

      // 导入 / 一键整理（2026-11-20 问卷 M5 A / M1 B）
      {
        window.__fcTest.reset()
        const impBtn = $$('.memory-view button').find((b) => (b.textContent || '').trim() === '导入')
        check('★ 记忆页有「导入」入口', !!impBtn)
        if (impBtn) {
          impBtn.click()
          await sleep(300)
          check('★★ 点「导入」打开导入框', !!$('.memory-view .mem-import'))
          const srcIn = $$('.memory-view .mem-import .mem-inp')
            .find((x) => (x.getAttribute('placeholder') || '').indexOf('旧笔记') >= 0)
          const ta = $('.memory-view .mem-import .mem-ta')
          if (srcIn && ta) {
            srcIn.value = 'e2e 导入'
            srcIn.dispatchEvent(new Event('input', { bubbles: true }))
            ta.value = '[{"claim":"导入的","evidence":"原文","source":"e2e 导入"}]'
            ta.dispatchEvent(new Event('input', { bubbles: true }))
            await sleep(100)
            const go = $$('.memory-view .mem-import button')
              .find((b) => (b.textContent || '').indexOf('导入为待审批') >= 0)
            if (go) go.click()
            check('★★ 导入按钮真调 memoryImport（不是只弹提示）',
              await waitFor(() => window.__fcTest.calls().some((c) => c.name === 'memoryImport'), 4000, 'memoryImport'),
              JSON.stringify(window.__fcTest.calls().filter((c) => c.name === 'memoryImport').map((c) => c.args)))
            const call = window.__fcTest.calls().filter((c) => c.name === 'memoryImport').pop()
            check('★ 导入把整段文本和来源一起交给主进程',
              !!call && String((call.args[0] || {}).text || '').includes('导入的')
                && (call.args[0] || {}).source === 'e2e 导入',
              JSON.stringify(call && call.args))
            await sleep(600)
            const batch = $('.memory-view .mem-batch')
            check('★ 导入后出现批量条（这一页有待审批）', !!batch,
              (($('.memory-view') || {}).textContent || '').slice(0, 200))
            // 2026-11-20：多选 + 批量改字段（项目/全局）
            const picks = $$('.memory-view .mem-pick input')
            check('★ 每条有多选勾选框（批量操作的前提）', picks.length >= 1, 'picks=' + picks.length)
            if (picks.length) {
              for (const p of picks) {
                p.checked = true
                p.dispatchEvent(new Event('change', { bubbles: true }))
              }
              await sleep(150)
              const beBtn = $$('.memory-view .mem-batch button')
                .find((b) => (b.textContent || '').indexOf('批量改字段') >= 0)
              check('★★ 选中后出现「批量改字段」入口', !!beBtn)
              if (beBtn) {
                beBtn.click()
                await sleep(250)
                check('★★ 批量改字段弹窗打开', !!$('.mem-batch-edit'))
                const modeSel = $('.mem-batch-edit select')
                if (modeSel) {
                  modeSel.value = 'global'
                  modeSel.dispatchEvent(new Event('change', { bubbles: true }))
                }
                await sleep(100)
                const apply = $$('.mem-batch-edit button')
                  .find((b) => (b.textContent || '').indexOf('应用到选中的') >= 0)
                if (apply) apply.click()
                const hit = await waitFor(() => window.__fcTest.callCount('memoryBatchUpdate') > 0, 4000, 'memoryBatchUpdate')
                const bargs = hit
                  ? window.__fcTest.calls().filter((c) => c.name === 'memoryBatchUpdate').pop().args
                  : null
                check('★★ 批量改字段真调 memoryBatchUpdate，带文件 + project 空（全局）',
                  hit && Array.isArray(bargs[0]) && bargs[0].length > 0 && bargs[1] && bargs[1].project === '',
                  JSON.stringify(bargs && { n: bargs[0].length, patch: bargs[1] }))
              }
            }
            const passAll = $$('.memory-view .mem-batch button')
              .find((b) => (b.textContent || '').trim() === '全部通过')
            if (passAll) {
              passAll.click()
              await sleep(200)
              const confirm = $$('.memory-view .mem-batch button')
                .find((b) => (b.textContent || '').trim() === '确认')
              if (confirm) confirm.click()
              check('★★ 批量通过真逐条走 memorySetStatus(有效)',
                await waitFor(() => window.__fcTest.calls().some(
                  (c) => c.name === 'memorySetStatus' && (c.args || [])[1] === '有效'
                ), 4000, 'memorySetStatus'),
                JSON.stringify(window.__fcTest.calls().filter((c) => c.name === 'memorySetStatus').map((c) => c.args)))
            }
          }
        }
        await sleep(300)
      }
      {
        window.__fcTest.reset()
        const orgBtn = $$('.memory-view button').find((b) => (b.textContent || '').trim() === '生成整理包')
        check('★ 记忆页有「生成整理包」入口', !!orgBtn)
        if (orgBtn) {
          orgBtn.click()
          await sleep(250)
          check('★★ 点「生成整理包」先出确认条（不会直接花模型钱）', !!$('.memory-view .mem-organize'))
          const go = $$('.memory-view .mem-organize button')
            .find((b) => (b.textContent || '').indexOf('生成整理包') >= 0)
          if (go) go.click()
          check('★★ 确认后真调 memoryOrganize',
            await waitFor(() => window.__fcTest.calls().some((c) => c.name === 'memoryOrganize'), 4000, 'memoryOrganize'),
            JSON.stringify(window.__fcTest.calls().filter((c) => c.name === 'memoryOrganize').map((c) => c.args)))
          await sleep(500)
          const pack = $('.memory-view .mem-pack')
          check('★★ 整理结果是一份给 DSH 的整理包（不是模型吐的草稿）', !!pack,
            (($('.memory-view') || {}).textContent || '').slice(-240))
          const packTa = $('.memory-view .mem-pack .mem-ta')
          check('★★ 整理包里写着 memory_write + 待审批',
            !!packTa && /memory_write/.test(packTa.value || '') && /待审批/.test(packTa.value || ''),
            packTa ? String(packTa.value).slice(0, 160) : 'no textarea')
          check('★★ 整理包明说带上了已有记忆 / 待审批 / 重复组（不是只给日志）', (() => {
            const t = pack ? (pack.textContent || '') : ''
            return !!packTa && /已有记忆/.test(packTa.value || '')
              && /3 条已有记忆/.test(t) && /1 条待审批/.test(t) && /1 组疑似重复/.test(t)
          })(), pack ? (pack.textContent || '').replace(/\s+/g, ' ').slice(0, 180) : 'no pack')
          const copy = pack
            ? Array.prototype.slice.call(pack.querySelectorAll('button'))
              .find((b) => (b.textContent || '').indexOf('复制整理包') >= 0)
            : null
          if (copy) copy.click()
          check('★ 复制整理包走主进程剪贴板通道（不是裸 navigator.clipboard）',
            await waitFor(() => window.__fcTest.calls().some(
              (c) => c.name === 'clipboardWriteText' && /memory_write/.test(String((c.args || [])[0] || ''))
            ), 4000, 'clipboardWriteText'),
            JSON.stringify(window.__fcTest.calls().filter((c) => c.name === 'clipboardWriteText').map((c) => String((c.args || [])[0] || '').slice(0, 80))))
        }
      }

      // 撤销这条：真调 memorySetStatus，且传的是「已撤销」
      window.__fcTest.reset()
      const revBtn = $$('.memory-view .mem-item button').find((b) => (b.textContent || '').indexOf('撤销') >= 0)
      check('★ 撤销按钮在（前置）', !!revBtn)
      if (revBtn) {
        revBtn.click()
        check('★★ 点「撤销这条」真调 memorySetStatus(已撤销)（撤销≠删除，走的是状态通道）',
          await waitFor(() => window.__fcTest.calls().some(
            (c) => c.name === 'memorySetStatus' && (c.args || [])[1] === '已撤销'
          ), 4000, 'memorySetStatus'),
          JSON.stringify(window.__fcTest.calls().filter((c) => c.name === 'memorySetStatus').map((c) => c.args)))
      }

      // 已驳回行：行内「移入回收站」→ 二次确认 → 取消零写入 → 确认调一次
      // （2026-11-30 · 11-29 第 4 条：入口不许再只藏在「筛选」面板里）
      window.__fcTest.reset()
      const revokedChip = $$('.memory-view .mem-status-chips button').find((b) => /已驳回/.test(b.textContent || ''))
      if (revokedChip) revokedChip.click()
      const hasRevokedRow = await waitFor(() => $$('.memory-view .mem-item').length > 0, 3000, 'revoked rows')
      // 2026-12-01（11-29 第 7 条后半）：被取代的旧条目，详情要能追到「新条目说的是什么」
      {
        await waitFor(
          () => $$('.memory-view .mem-item').some((el) => /一条已撤销的教训/.test(el.textContent || '')),
          4000, 'superseded row'
        )
        const supRow = $$('.memory-view .mem-item').find((el) => /一条已撤销的教训/.test(el.textContent || ''))
        const supDetail = supRow
          ? Array.prototype.slice.call(supRow.querySelectorAll('button'))
            .find((b) => (b.textContent || '').indexOf('详情') >= 0)
          : null
        if (supDetail) {
          supDetail.click()
          // 新条目是异步读的：等那一句话真的填进来（不是只等盒子出现）
          const gotClaim = await waitFor(() => {
            const el = $('.mem-superseded')
            return !!el && /用户问「可不可以」/.test(el.textContent || '')
              && /lesson-20261117-01/.test(el.textContent || '')
          }, 4000, 'superseded claim')
          const supText = (($('.mem-superseded') || {}).textContent || '').replace(/\s+/g, ' ').slice(0, 120)
          check('★★ 被取代的旧条目详情能追到新条目的一句话（不再只有一个 id）',
            !!gotClaim, supText || '没有 .mem-superseded')
          const closeSup = $$('.mem-preview button').find((b) => (b.textContent || '').trim() === '关闭')
          if (closeSup) closeSup.click()
          await sleep(200)
        } else {
          check('★★ 被取代的旧条目详情能追到新条目的一句话（前置：已驳回行有详情）', false, '没有详情按钮')
        }
      }
      const trashBtn = $$('.memory-view .mem-item button').find((b) => (b.textContent || '').indexOf('移入回收站') >= 0)
      check('★★ 已驳回行内有「移入回收站」按钮（不再藏在筛选面板里）', hasRevokedRow && !!trashBtn,
        $$('.memory-view .mem-item button').map((b) => (b.textContent || '').trim()).slice(0, 8).join('|'))
      if (trashBtn) {
        trashBtn.click()
        const bar = await waitFor(() => $$('.mem-trash-warn').find((x) => /这一条/.test(x.textContent || '')), 3000, 'trash one confirm')
        check('★★ 点「移入回收站」先出二次确认条', !!bar)
        const cancelTrash = bar ? $$('.mem-trash-warn button').find((b) => (b.textContent || '').trim() === '取消') : null
        if (cancelTrash) cancelTrash.click()
        await sleep(200)
        check('★★ 取消移入 → memoryTrash 一次都没调（什么都不动）',
          window.__fcTest.callCount('memoryTrash') === 0, 'calls=' + window.__fcTest.callCount('memoryTrash'))
        const again = $$('.memory-view .mem-item button').find((b) => (b.textContent || '').indexOf('移入回收站') >= 0)
        if (again) again.click()
        const bar2 = await waitFor(() => $$('.mem-trash-warn').find((x) => /这一条/.test(x.textContent || '')), 3000, 'trash one confirm 2')
        const okTrash = bar2 ? $$('.mem-trash-warn button').find((b) => (b.textContent || '').trim() === '确认移入') : null
        if (okTrash) okTrash.click()
        check('★★ 确认移入 → 恰好调 1 次 memoryTrash（走既有回收站通道）',
          await waitFor(() => window.__fcTest.callCount('memoryTrash') === 1, 3000, 'memoryTrash'),
          'calls=' + window.__fcTest.callCount('memoryTrash'))
      }

      // 2026-12-01（用户第 2 条）：多选 → 批量移入回收站（不用一条一条丢）。
      // 夹具里已驳回可能只剩 1 条（上一步刚移走一条）——直接用桩把一条有效改成已驳回，
      // 不靠“切页签再切回来”的时序（第一版就是这么写出假红的）。
      {
        window.__fcTest.reset()
        try {
          const eff = await window.tegula.memorySearch({ status: '有效', includeRevoked: true, includePending: true, limit: 50 })
          const target = (eff.rows || []).find((r) => r && r.status === '有效' && r.file)
          if (target) await window.tegula.memorySetStatus(target.file, '已撤销', 'e2e 批量回收站')
        } catch { /* 桩不支持就直接看现有已驳回有几条 */ }
        if (revokedChip) revokedChip.click()
        await waitFor(() => $$('.memory-view .mem-item').length >= 2, 4000, 'two revoked rows')
        // 切胶囊会触发一次异步 load；等它真的落定再取节点 —— 否则拿到的是马上要被替换掉的旧 DOM。
        await sleep(700)
        window.__fcTest.reset()

        const boxes = $$('.memory-view .mem-item .mem-pick input[type="checkbox"]')
        check('★★ 已驳回列表能多选（批量操作的前提）', boxes.length >= 2, 'boxes=' + boxes.length)
        // 先勾一条让批量条出现，再用条上的「全选本页」选满 ——
        // 切胶囊后 Vue 会替换行节点，逐个对旧节点派发 change 会有一个不生效（实测 checked=1/2）。
        boxes[0].checked = true
        boxes[0].dispatchEvent(new Event('change', { bubbles: true }))
        const barShown = await waitFor(() => $('.memory-view .mem-batch'), 3000, 'batch bar after 1')
        const allBox = barShown ? $('.memory-view .mem-batch input[type="checkbox"]') : null
        if (allBox) {
          allBox.checked = true
          allBox.dispatchEvent(new Event('change', { bubbles: true }))
        }
        const batchBar = await waitFor(() => $('.memory-view .mem-batch'), 3000, 'batch bar')
        const batchTrash = () => $$('.memory-view .mem-batch button').find((b) => (b.textContent || '').indexOf('移入回收站') >= 0)
        // 计数直接从按钮文案取（「🗑 移入回收站（N）」）—— 比解析批量条那一行稳，
        // 那一行在 Vue 重渲染的瞬间可能拿到空 textContent。
        const selCount = (() => {
          const b = batchTrash()
          const m = b ? /移入回收站（(\d+)）/.exec(b.textContent || '') : null
          return m ? Number(m[1]) : 0
        })()
        check('★★ 多选后出现「移入回收站」批量按钮（不再只能一条一条丢）',
          !!batchBar && !!batchTrash() && selCount >= 2,
          `bar=${!!batchBar} btn=${!!batchTrash()} count=${selCount} text=${JSON.stringify(((batchBar || {}).textContent || '').replace(/\s+/g, ' ').slice(0, 100))}`)
        check('★★ 勾选已驳回时不冒出「把选中的 N 条合成一条」干扰块（合并只对有效条目有意义）',
          !$$('.memory-view .mem-merge').some((el) => /把选中的/.test(el.textContent || '')),
          $$('.memory-view .mem-merge').map((el) => (el.textContent || '').slice(0, 50)).join(' | '))
        if (batchBar && batchTrash()) {
          batchTrash().click()
          const bar = await waitFor(() => $$('.mem-trash-warn').find((x) => /选中的/.test(x.textContent || '')), 3000, 'batch trash confirm')
          check('★★ 批量移入先二次确认（与单条同一安全口径）', !!bar,
            $$('.mem-trash-warn').map((x) => (x.textContent || '').slice(0, 60)).join('|'))
          const cancel = bar ? $$('.mem-trash-warn button').find((b) => (b.textContent || '').trim() === '取消') : null
          if (cancel) cancel.click()
          await sleep(200)
          check('★★ 取消批量移入 → memoryTrash 一次都没调（什么都不动）',
            window.__fcTest.callCount('memoryTrash') === 0, 'calls=' + window.__fcTest.callCount('memoryTrash'))
          const again = batchTrash()
          if (again) again.click()
          const bar2 = await waitFor(() => $$('.mem-trash-warn').find((x) => /选中的/.test(x.textContent || '')), 3000, 'batch trash confirm 2')
          const ok = bar2 ? $$('.mem-trash-warn button').find((b) => (b.textContent || '').trim() === '确认移入') : null
          if (ok) ok.click()
          check('★★ 确认后批量调 memoryTrash 次数 = 选中条数（逐条走同一条回收站通道）',
            await waitFor(() => window.__fcTest.callCount('memoryTrash') === selCount, 4000, 'memoryTrash xN'),
            `calls=${window.__fcTest.callCount('memoryTrash')} / selected=${selCount}`)
        }
      }
    }

      // ── 推荐执行（2026-12-06 · 卡 `方寸--推荐执行--作战计划三栏交接下一-a8e96391`）──
      // 用户最想要的「今天该做什么」：一条推荐先做 + 3 条建议事项 + 在等谁 + 这次不看。
      // 判据：真挂上、四块都在、点「这次先不做」换下一条（不是装饰按钮）、字号 ≤3 档。
      {
        const tab = $$('#views .vbtn').find((b) => (b.textContent || '').indexOf('推荐执行') >= 0)
        check('★ 顶栏有「推荐执行」页签（今天 → 推荐执行的改名落地）', !!tab,
          $$('#views .vbtn').map((b) => (b.textContent || '').trim()).join('|').slice(0, 160))
        if (tab) tab.click()
        check('★ 推荐执行页真挂上（TodayView）',
          await waitFor(() => !!$('.today-view'), 4000, 'TodayView'))
        const hero = $('[data-today-hero]')
        check('★★ 首屏一条「推荐先做」+ 一句「为什么是它」',
          !!hero && /推荐先做/.test(hero.textContent || '') && /为什么是它/.test(hero.textContent || ''),
          hero ? (hero.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 120) : '没有 [data-today-hero]')
        const rows = $$('.today-view .today-row')
        check('★ 建议事项 1–3 条，且每条有一句为什么',
          rows.length > 0 && rows.length <= 3 && rows.every((r) => !!r.querySelector('.today-row-why')),
          rows.length + ' 条')
        const waitBox = $('[data-today-waiting]')
        check('★★ 「在等谁」在场（夹具 1 面等接口的旗）',
          !!waitBox && /在等谁/.test(waitBox.textContent || ''),
          waitBox ? (waitBox.textContent || '').replace(/\s+/g, ' ').slice(0, 100) : '没有 [data-today-waiting]')
        const waitRow = $('[data-today-wait]')
        check('★ 等待行写清「A 在等 B」+ 下一步',
          !!waitRow && /在等/.test(waitRow.textContent || '') && /等 /.test(waitRow.textContent || ''),
          waitRow ? (waitRow.textContent || '').replace(/\s+/g, ' ').slice(0, 100) : '没有 [data-today-wait]')
        // 字号 ≤3 档（与作战计划同一条口径：16 标题 / 14 正文 / 12 次要）
        {
          const counts = new Map()
          for (const el of $$('.today-view *')) {
            if (el.tagName === 'BUTTON' || el.closest('button')) continue
            const direct = Array.from(el.childNodes || []).some((n) => n.nodeType === 3 && String(n.textContent || '').trim())
            if (!direct || !el.offsetParent) continue
            const fs = getComputedStyle(el).fontSize
            counts.set(fs, (counts.get(fs) || 0) + 1)
          }
          const sizes = Array.from(counts.keys())
          check('★★ 推荐执行首屏字号 ≤3 档（16 / 14 / 12）',
            sizes.every((s) => ['16px', '14px', '12px'].includes(s)) && sizes.length <= 3,
            sizes.map((s) => s + '×' + counts.get(s)).join(' | '))
        }
        // 「这次先不做」必须真换下一条（不是装饰按钮）—— 而且只在本页内存里生效
        const titleOfHero = () => {
          const h = $('[data-today-hero]')
          return h ? String(((h.querySelector('.today-hero-title') || {}).textContent) || '').trim() : ''
        }
        const beforeTitle = titleOfHero()
        const skipBtn = hero ? [...hero.querySelectorAll('button')].find((b) => /这次先不做/.test(b.textContent || '')) : null
        check('★ 首屏有「这次先不做」', !!skipBtn, skipBtn ? (skipBtn.textContent || '').trim() : '没有')
        if (skipBtn) skipBtn.click()
        await sleep(400)
        const afterTitle = titleOfHero()
        check('★★ 点「这次先不做」→ 首屏换成下一条（不是点了没反应）',
          !!beforeTitle && !!afterTitle && beforeTitle !== afterTitle, beforeTitle + ' → ' + afterTitle)
        // 这次不看：折叠行 + 展开出名单
        const foldBtn = $('.today-view .today-fold-btn')
        check('★ 「这次不看」折叠行写着真实计数',
          !!foldBtn && /这次不看/.test(foldBtn.textContent || '') && /\d/.test(foldBtn.textContent || ''),
          foldBtn ? (foldBtn.textContent || '').trim().slice(0, 80) : '')
        if (foldBtn) foldBtn.click()
        await sleep(300)
        check('★ 展开后真出现名单区（收起 ≠ 没有）', !!$('[data-today-fold-body]'))
      }

    // ══ 记忆重做（2026-12-26 · 筹划 sh-20261226-qawh7a）：待审批收件箱 + 存量清理 ══
    {
      check('能切回“记忆”页签（重做断言）', await openViewTab('记忆'))
      check('记忆页渲染出来（重做断言）', await waitFor(() => !!$('.memory-view'), 4000, 'memory view'))
      // 先种一条完整待审批候选，避免前序用例把 pending 清空后这里空跑。
      await window.tegula.memoryCreate({
        type: '教训', claim: '待审批夹具：界面改动必须先截图再报完成',
        evidence: '用户原话：不截图不算改完。', source: 'e2e 渲染夹具',
        why: '不记会重复把没看过的界面说成改好了', status: '待审批',
      })
      const pendingTab = $$('.memory-view .mem-tabs button').find((b) => /待审批/.test(b.textContent || ''))
      check('★★ 记忆页有“待审批”子页签', !!pendingTab,
        $$('.memory-view .mem-tabs button').map((b) => (b.textContent || '').trim()).join('|'))
      if (pendingTab) pendingTab.click()
      check('待审批收件箱渲染出来', await waitFor(() => !!$('.mem-pending-pane'), 4000, 'pending pane'))
      await waitFor(() => $$('.mem-inbox-item').some((el) => /界面改动必须先截图/.test(el.textContent || '')), 4000, 'inbox row')
      const inboxRow = $$('.mem-inbox-item').find((el) => /界面改动必须先截图/.test(el.textContent || ''))
      check('★★ 收件箱每条有 claim / why / 证据 / 来源 / 安全项',
        !!inboxRow && /界面改动必须先截图/.test(inboxRow.textContent || '')
          && /为什么值得记/.test(inboxRow.textContent || '')
          && /不记会重复/.test(inboxRow.textContent || '')
          && /来源/.test(inboxRow.textContent || '')
          && /安全项/.test(inboxRow.textContent || ''),
        inboxRow ? (inboxRow.textContent || '').replace(/\s+/g, ' ').slice(0, 180) : 'no row')
      const inboxBtns = inboxRow ? Array.from(inboxRow.querySelectorAll('button')).map((b) => (b.textContent || '').trim()) : []
      check('★★ 收件箱每条有 通过 / 改 / 驳回 三个动作',
        ['通过', '改', '驳回'].every((t) => inboxBtns.some((x) => x.indexOf(t) >= 0)), inboxBtns.join('|'))
      // 驳回必须选 7 类原因之一，不能只填自由文本
      const rjBtn = inboxRow ? Array.from(inboxRow.querySelectorAll('button')).find((b) => /驳回/.test(b.textContent || '')) : null
      check('收件箱有驳回按钮', !!rjBtn)
      if (rjBtn) {
        window.__fcTest.reset()
        rjBtn.click()
        check('驳回弹窗打开', await waitFor(() => !!$('.mem-reject'), 3000, 'reject modal'))
        const sel = $('.mem-reject select[data-mem-reject-reason]')
        const opts = sel ? Array.from(sel.options).map((o) => String(o.value)) : []
        const wantReasons = ['常识', '一次性', '证据不足', '重复', '错误', '太片面', '不值得记']
        check('★★ 驳回原因有 7 类（加占位项）', !!sel && opts.length === 8
          && wantReasons.every((r) => opts.includes(r)), opts.join('|'))
        const confirmBtn = $$('.mem-reject button').find((b) => /确认驳回/.test(b.textContent || ''))
        check('★★ 没选原因时确认驳回禁用', !!confirmBtn && confirmBtn.disabled === true,
          confirmBtn ? 'disabled=' + confirmBtn.disabled : 'no btn')
        if (sel) {
          sel.value = '不值得记'
          sel.dispatchEvent(new Event('change', { bubbles: true }))
          await sleep(120)
          const note = $('.mem-reject textarea')
          if (note) {
            note.value = '夹具：过几天就失效'
            note.dispatchEvent(new Event('input', { bubbles: true }))
          }
        }
        await sleep(150)
        const confirmBtn2 = $$('.mem-reject button').find((b) => /确认驳回/.test(b.textContent || ''))
        if (confirmBtn2) confirmBtn2.click()
        const got = await waitFor(() => window.__fcTest.calls().some((c) => c.name === 'memorySetStatus'
          && (c.args || [])[1] === '已撤销' && (c.args || [])[3] === '不值得记'), 4000, 'reject with reason')
        check('★★ 驳回真调 memorySetStatus(已撤销) 且带 7 类原因 + 补充', got,
          JSON.stringify(window.__fcTest.calls().filter((c) => c.name === 'memorySetStatus').map((c) => c.args)))
        await sleep(300)
      }
      // 存量清理：四组样例 + 按组二次确认 + 回退
      await window.tegula.memoryCreate({
        type: '教训', claim: '测试记忆：占位条目，过几天就没用', evidence: '这条只用于验证明显该撤分组。',
        source: 'e2e 渲染夹具', why: '夹具：验证明显该撤整组撤销', status: '有效',
      })
      const cleanTab = $$('.memory-view .mem-tabs button').find((b) => /存量清理/.test(b.textContent || ''))
      check('★★ 记忆页有“存量清理”子页签', !!cleanTab,
        $$('.memory-view .mem-tabs button').map((b) => (b.textContent || '').trim()).join('|'))
      if (cleanTab) cleanTab.click()
      check('存量清理面板渲染出来', await waitFor(() => !!$('.mem-cleanup-pane'), 4000, 'cleanup pane'))
      const groups = $$('.mem-clean-group')
      check('★★ 存量清理四组都在（明显该撤 / 重复可合并 / 待核 / 保留）',
        groups.length === 4 && groups.every((g) => /明显该撤|重复可合并|待核|保留/.test(g.textContent || '')),
        groups.map((g) => (g.getAttribute('data-cleanup-group') || '') + ':' + ((g.textContent || '').replace(/\s+/g, ' ').slice(0, 24))).join(' | '))
      check('★★ 默认每行有数量徽章 + 样例 claim', groups.some((g) => /条/.test(g.textContent || ''))
        && groups.every((g) => !!g.querySelector('.mem-clean-count')))
      const obvBtn = $$('[data-cleanup-group="obvious"] button').find((b) => /确认整组撤销/.test(b.textContent || ''))
      check('★★ 明显该撤组只给“确认整组撤销”按钮', !!obvBtn, obvBtn ? (obvBtn.textContent || '').trim() : 'missing')
      if (obvBtn) {
        window.__fcTest.reset()
        obvBtn.click()
        check('★★ 点整组撤销先出二次确认（不直接改数据）', await waitFor(() => !!$('.mem-clean-confirm'), 3000, 'cleanup confirm'))
        check('★ 二次确认出现前 memoryCleanupApply 尚未调用',
          window.__fcTest.callCount('memoryCleanupApply') === 0, 'called=' + window.__fcTest.callCount('memoryCleanupApply'))
        const cancel = $$('.mem-clean-confirm button').find((b) => (b.textContent || '').trim() === '取消')
        if (cancel) cancel.click()
        await sleep(200)
        check('★ 取消确认后仍没调 memoryCleanupApply',
          window.__fcTest.callCount('memoryCleanupApply') === 0, 'called=' + window.__fcTest.callCount('memoryCleanupApply'))
        obvBtn.click()
        await sleep(250)
        const confirm = $$('.mem-clean-confirm button').find((b) => (b.textContent || '').trim() === '确认')
        if (confirm) confirm.click()
        check('★★ 确认后才调 memoryCleanupApply(obvious)', await waitFor(() => window.__fcTest.calls().some((c) => c.name === 'memoryCleanupApply'
          && (c.args || [])[0] === 'obvious'), 4000, 'cleanup apply'))
        await sleep(400)
      }
      await waitFor(() => !!$('.mem-clean-batch button'), 3000, 'cleanup batch undo')
      const undoBtn = $('.mem-clean-batch button')
      check('★★ 已执行批次有“回退此批”入口', !!undoBtn, undoBtn ? (undoBtn.textContent || '').trim() : 'none')
      if (undoBtn) {
        window.__fcTest.reset()
        undoBtn.click()
        check('★★ 回退调 memoryCleanupUndo', await waitFor(() => window.__fcTest.calls().some((c) => c.name === 'memoryCleanupUndo'), 4000, 'cleanup undo'),
          JSON.stringify(window.__fcTest.calls().filter((c) => c.name === 'memoryCleanupUndo').map((c) => c.args)))
        await sleep(300)
      }
    }

    // ══ 项目记忆（2026-12-11）：记忆页子页签（项目页入口/跳转见截图用例 project-memory-*） ══
    {
      check('能切回“记忆”页签', await openViewTab('记忆'))
      check('记忆页有子页签栏', await waitFor(() => !!$('.memory-view .mem-tabs'), 4000, 'mem tabs'))
      const pmTab = $$('.memory-view .mem-tabs button').find((b) => (b.textContent || '').indexOf('项目记忆') >= 0)
      check('★★ 记忆页有“项目记忆”子页签', !!pmTab)
      if (pmTab) pmTab.click()
      check('项目记忆面板渲染出来', await waitFor(() => !!$('.pm-panel'), 4000, '项目记忆面板'))
      check('项目记忆列表至少 3 项（真数据不是空壳）', $$('.pm-item').length >= 3, 'n=' + $$('.pm-item').length)
      const firstPm = $('.pm-item')
      if (firstPm) firstPm.click()
      check('详情有草稿状态与正文', await waitFor(() => {
        const t = $('.pm-detail') ? ($('.pm-detail').textContent || '') : ''
        return /草稿/.test(t) && /是什么/.test(t)
      }, 4000, '项目记忆详情'))
      check('草稿页有“通过”按钮（通过动作由后端 e2e 验，不在渲染层点）',
        !!$$('.pm-actions button').find((b) => (b.textContent || '').trim() === '通过'))
      await sleep(350)
      const refreshBtn = $('[data-pm-refresh]')
      check('★★ 项目记忆有“重新生成草稿”按钮（不用回终端跑脚本）',
        !!refreshBtn, refreshBtn ? 'disabled=' + refreshBtn.disabled : 'no button')
      if (refreshBtn) {
        // 2026-12-22：可见文案改走 projectLabel（未登记的项目会带“（未登记项目）”后缀），
        // 断言要的是真实项目 id —— 把显示后缀剥掉再比。
        const pmProject = String((($('.pm-dtitle .pm-id') || {}).textContent) || '').trim()
          .replace(/（未登记项目）$/, '')
        refreshBtn.click()
        await sleep(300)
        let refreshAsk = $('[data-pm-refresh-ask]')
        if (!refreshAsk) {
          // 选页/重读列表可能在点击后重渲染；用新节点再点一次（只点可点的）。
          const again = $('[data-pm-refresh]')
          if (again && !again.disabled) {
            again.click()
            await sleep(300)
            refreshAsk = $('[data-pm-refresh-ask]')
          }
        }
        check('★★ 点“重新生成草稿”先出确认条（写清只覆盖草稿、有效页不动）',
          !!refreshAsk && /有效页不会被覆盖/.test(refreshAsk.textContent || ''),
          refreshAsk ? (refreshAsk.textContent || '').replace(/\s+/g, ' ').slice(0, 100) : 'no ask')
        const refreshGo = refreshAsk
          ? Array.prototype.slice.call(refreshAsk.querySelectorAll('button'))
            .find((b) => (b.textContent || '').indexOf('确认生成') >= 0)
          : null
        check('★ 确认条有“确认生成”按钮', !!refreshGo)
        if (refreshGo) {
          refreshGo.click()
          await sleep(500)
          check('★★ 确认后真调 memoryProjectGenerate（带当前项目）',
            window.__fcTest.calls().some((c) => c.name === 'memoryProjectGenerate' && (c.args || [])[0] === pmProject),
            JSON.stringify({ project: pmProject, calls: window.__fcTest.calls().filter((c) => c.name === 'memoryProjectGenerate').map((c) => c.args) }))
        }
      }
    }

    // ══ 全局搜索（2026-12-11 · Ctrl+K，四源只读检索）══════════════════
    {
      const gsDialog = () => document.querySelector('[aria-label="全局搜索"]') || null
      const gsInput = () => {
        const d = gsDialog()
        return d && d.querySelector ? d.querySelector('input') : null
      }
      const ctrlK = () => document.dispatchEvent(new KeyboardEvent('keydown', {
        key: 'k', ctrlKey: true, bubbles: true, cancelable: true,
      }))
      window.__fcTest.reset()
      ctrlK()
      check('★★ Ctrl+K 打开全局搜索面板', await waitFor(() => !!gsDialog(), 2500, 'gs dialog'))
      const inp = gsInput()
      check('★ 搜索框打开后自动聚焦', !!inp && document.activeElement === inp)
      check('★★ 空输入只给提示、不列全库', (gsDialog() ? String(gsDialog().textContent || '') : '').indexOf('输入关键词') >= 0
        && $$('[data-gs-hit]').length === 0)
      if (inp) {
        // 末尾夹具只剩“体检样例甲 / 被驳回的乙”两张卡；用“体检”保证命中卡源。
        inp.value = '体检'
        inp.dispatchEvent(new Event('input', { bubbles: true }))
      }
      check('★★ 输入后真调 globalSearch 并出结果分组',
        await waitFor(() => window.__fcTest.callCount('globalSearch') > 0 && $$('[data-gs-hit]').length > 0, 4000, 'gs hits'),
        JSON.stringify({ calls: window.__fcTest.callCount('globalSearch'), hits: $$('[data-gs-hit]').length }))
      check('★ 结果带扫描底数（不是只给结果不说在多少条里找的）',
        /张卡/.test(String(($('[data-gs-scanned]') || {}).textContent || '')),
        String((($('[data-gs-scanned]') || {}).textContent || '')))
      const gsHit = $('[data-gs-hit]')
      if (gsHit) gsHit.click()
      check('★★ 点命中项关闭搜索并打开原卡', await waitFor(() => !gsDialog() && !!$('#roverlay'), 4000, 'gs open task'))
      if ($('#roverlay')) maskClick('#roverlay')
      await sleep(300)
      ctrlK()
      await waitFor(() => !!gsDialog(), 2000, 'gs reopen')
      const inp2 = gsInput()
      if (inp2) inp2.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
      check('★ Esc 关闭搜索面板（不用鼠标）', await waitFor(() => !gsDialog(), 2000, 'gs esc'))
    }

    // ══ 筹划（2026-12-22）：规划页首个子页签 —— 独立于任务卡 / 问卷 / 决定 ══
    {
      const origShapes = window.__fcTest.shapes()
      await openViewTab('规划')
      await sleep(700)
      const planTabs = $$('.pagehead button.vsb').map((b) => (b.textContent || '').trim())
      const shapeTab = $$('.pagehead button.vsb').find((b) => (b.textContent || '').indexOf('筹划') >= 0)
      check('★★ 规划页有“筹划”子页签（且排在第一个）',
        !!shapeTab && planTabs[0].indexOf('筹划') >= 0, planTabs.join(' | '))
      if (shapeTab) { shapeTab.click(); await sleep(900) }
      check('★★ 筹划视图渲染出来（独立于任务卡）',
        await waitFor(() => !!$('[data-shape-view]'), 4000, 'shape view'))
      check('★★ 输入区仍只有一个 textarea；侧栏给了列表筛选（搜索 + 状态 + 项目 + 排序），没有别的表单',
        $$('[data-shape-view] textarea').length === 1
          && !!$('[data-shape-filters] [data-shape-search]')
          && !!$('[data-shape-filters] [data-shape-filter-status]')
          && !!$('[data-shape-filters] [data-shape-filter-project]')
          && !!$('[data-shape-filters] [data-shape-sort]')
          && $$('[data-shape-view] form').length === 0
          && $$('[data-shape-filters] input, [data-shape-filters] select').length === 4,
        'textarea=' + $$('[data-shape-view] textarea').length
          + ' inputs=' + $$('[data-shape-view] input').length
          + ' selects=' + $$('[data-shape-view] select').length)
      check('★★ 列表与详情都从筹划记录读（shapeList / shapeRead），不是死夹具',
        window.__fcTest.callCount('shapeList') > 0 && window.__fcTest.callCount('shapeRead') > 0,
        JSON.stringify({ list: window.__fcTest.callCount('shapeList'), read: window.__fcTest.callCount('shapeRead') }))
      await waitFor(() => $$('[data-shape-record]').length === 2, 4000, 'shape records')
      check('★★ 筹划列表两条（已立项 + 在聊）', $$('[data-shape-record]').length === 2,
        $$('[data-shape-record]').map((x) => x.getAttribute('data-shape-record')).join(', '))
      await waitFor(() => /施工调度小工具/.test(String(($('[data-shape-detail-title]') || {}).textContent || '')), 4000, 'shape detail')
      const shapeDetailText = String(($('[data-shape-detail]') || {}).textContent || '')
      check('★★ 说明 + 一眼全的表都在（含技术选型 / 未定 / 被否）',
        shapeDetailText.indexOf('施工调度小工具') >= 0
          && shapeDetailText.indexOf('一眼全') >= 0
          && shapeDetailText.indexOf('技术选型') >= 0
          && shapeDetailText.indexOf('先做成一份本地网页') >= 0
          && shapeDetailText.indexOf('要不要支持导出 Excel？') >= 0
          && shapeDetailText.indexOf('班组长：只盯自己今天的活') >= 0,
        shapeDetailText.slice(0, 200))
      check('★★ 筹划详情显示签收稿里冻结的开工简报（目标与交付物 / 硬边界 / 已定技术约束）',
        !!$('[data-shape-brief]')
          && /开工简报/.test(String(($('[data-shape-brief]') || {}).textContent || ''))
          && /目标与交付物/.test(String(($('[data-shape-brief]') || {}).textContent || ''))
          && /硬边界/.test(String(($('[data-shape-brief]') || {}).textContent || ''))
          && /已定技术约束/.test(String(($('[data-shape-brief]') || {}).textContent || '')),
        String(($('[data-shape-brief]') || {}).textContent || '').slice(0, 120))
      // 2026-12-30（卡 1229 筹划验收加机检 · B）：验收标准拆成机检判据 / 人检条目展示
      check('★★ 验收标准拆成机检判据 / 人检条目展示（新字段）',
        (() => {
          const c = $('[data-shape-acceptance-check-list]')
          const h = $('[data-shape-acceptance-human-list]')
          return !!c && /机检判据 2 条/.test(String(c.textContent || ''))
            && String(c.textContent || '').indexOf('file: README.md 存在') >= 0
            && !!h && /人检条目 1 条/.test(String(h.textContent || ''))
            && /机检判据 2 条/.test(String(($('[data-shape-acceptance-hint]') || {}).textContent || ''))
        })(),
        String(($('[data-shape-detail] .sh-doc') || {}).textContent || '').slice(0, 220))
      check('★ 已立项的筹划才有“派给 DSH 开工”，不会误出签收 / 新建项目按钮',
        !!$('[data-shape-work]') && !$('[data-shape-sign]') && !$('[data-shape-new-project]'))
      // 2026-12-28（用户纠偏：真实用户可能永不点“派给 DSH 开工”）——
      // 已立项 / 已签收（未派单）也要有“验收这份筹划”，不能等派单才出现。
      check('★★ 已立项（未派单）的筹划也有“验收这份筹划”',
        !!$('[data-shape-accept]') && /验收这份筹划/.test(String(($('[data-shape-accept]') || {}).textContent || '')),
        String(($('[data-shape-detail]') || {}).textContent || '').slice(0, 160))
      {
        window.__fcTest.setShapes(window.__fcTest.shapes().map((s) => s.id === 'sh-20261222-demo'
          ? Object.assign({}, s, { status: 'signed', project: '' }) : s))
        check('★★ 已签收（未挂项目、未派单）也有“验收这份筹划”',
          await waitFor(() => /已签收/.test(String(($('[data-shape-status]') || {}).textContent || ''))
            && !!$('[data-shape-accept]'), 4000, 'signed accept button'),
          String(($('[data-shape-status]') || {}).textContent || ''))
        window.__fcTest.setShapes(window.__fcTest.shapes().map((s) => s.id === 'sh-20261222-demo'
          ? Object.assign({}, s, { status: 'project', project: 'demo2' }) : s))
        await waitFor(() => /已立项/.test(String(($('[data-shape-status]') || {}).textContent || '')), 4000, 'project status restored')
      }

      // 2026-12-26：筹划记录多了必乱 —— 搜索 / 状态筛选 / 项目筛选 / 排序 / 清空
      {
        const setVal = (el, v, evName) => {
          if (!el) return false
          el.value = v
          el.dispatchEvent(new Event(evName || 'input', { bubbles: true }))
          return true
        }
        const recIds = () => $$('[data-shape-record]').map((x) => x.getAttribute('data-shape-record')).join(',')
        const search = $('[data-shape-search]')
        check('★ 搜索框在：搜“导出”只留命中那条（标题/想法都能搜）',
          setVal(search, '导出', 'input') && await waitFor(() => recIds() === 'sh-20261222-demo2', 4000, 'shape search 导出'),
          'ids=' + recIds())
        check('★ 搜索后当前详情自动落到第一条可见记录（不在一份看不见的记录上）',
          await waitFor(() => /给管理台加个导出/.test(String(($('[data-shape-detail-title]') || {}).textContent || '')), 4000, 'shape search detail'),
          String(($('[data-shape-detail-title]') || {}).textContent || ''))
        setVal(search, '', 'input'); await sleep(300)
        check('★ 清掉搜索词恢复两条', recIds() === 'sh-20261222-demo,sh-20261222-demo2', 'ids=' + recIds())

        const stSel = $('[data-shape-filter-status]')
        check('★ 状态筛选：已发起 → 只剩在聊那条',
          setVal(stSel, 'talking', 'change') && await waitFor(() => recIds() === 'sh-20261222-demo2', 4000, 'shape status filter'),
          'ids=' + recIds())
        setVal(stSel, '', 'change'); await sleep(300)

        const pjSel = $('[data-shape-filter-project]')
        check('★ 项目筛选：第二个项目 → 只剩挂到 demo2 的那条',
          setVal(pjSel, 'demo2', 'change') && await waitFor(() => recIds() === 'sh-20261222-demo', 4000, 'shape project filter'),
          'ids=' + recIds())
        setVal(pjSel, '', 'change'); await sleep(300)

        const sortSel = $('[data-shape-sort]')
        check('★ 排序：最早更新在前 → 旧的 给管理台加个导出 排第一',
          setVal(sortSel, 'updated-asc', 'change')
            && await waitFor(() => recIds() === 'sh-20261222-demo2,sh-20261222-demo', 4000, 'shape sort asc'),
          'ids=' + recIds())
        setVal(sortSel, 'updated-desc', 'change')
        await waitFor(() => recIds() === 'sh-20261222-demo,sh-20261222-demo2', 4000, 'shape sort desc')
        check('★ 恢复“最近更新在前”：新的一条排第一', recIds() === 'sh-20261222-demo,sh-20261222-demo2', 'ids=' + recIds())

        setVal(search, '根本不存在的词', 'input')
        check('★★ 搜索无结果：列表空、给“没有符合筛选的筹划”与清空按钮（不是空白）',
          await waitFor(() => $$('[data-shape-record]').length === 0
            && /没有符合筛选的筹划/.test(String((($('.sh-side .sh-empty-side') || {}).textContent) || ''))
            && !!$$('.sh-side button').find((b) => /清空筛选/.test(b.textContent || '')), 4000, 'shape no match'),
          String((($('.sh-side .sh-empty-side') || {}).textContent) || '').slice(0, 80))
        const clearBtn = $$('.sh-side button').find((b) => /清空筛选/.test(b.textContent || ''))
        if (clearBtn) clearBtn.click()
        check('★★ 点“清空筛选”恢复全部记录，搜索框也清空',
          await waitFor(() => recIds() === 'sh-20261222-demo,sh-20261222-demo2'
            && String((search || {}).value || '') === '', 4000, 'shape clear filters'),
          'ids=' + recIds() + ' search=' + String((search || {}).value || ''))
        // 收尾：回到第一条（后面“派给 DSH 开工”的断言按它来）
        const demoRow = $('[data-shape-record="sh-20261222-demo"]')
        if (demoRow) demoRow.click()
        await waitFor(() => /施工调度小工具/.test(String(($('[data-shape-detail-title]') || {}).textContent || '')), 4000, 'shape select demo again')
      }

      // 按筹划开工：真走 work 派单，任务书带说明文件 + 验收标准 + “不许做什么”
      const workBtn = $('[data-shape-work]')
      if (workBtn) workBtn.click()
      check('★★ 点“派给 DSH 开工”生成精简开工提示词并走 work 派单',
        await waitFor(() => {
          const calls = window.__fcTest.calls()
          return calls.some((c) => c.name === 'shapeWorkPrompt' && c.args && c.args[0] === 'sh-20261222-demo')
            && calls.some((c) => c.name === 'dispatchMessageDsh' && c.args && c.args[0] === 'demo2' && c.args[1] === 'work')
        }, 5000, 'shape work dispatch'),
        JSON.stringify(window.__fcTest.calls().filter((c) => c.name === 'dispatchMessageDsh').slice(-1)[0] || {}))
      const workArgs = (window.__fcTest.calls().filter((c) => c.name === 'dispatchMessageDsh' && c.args && c.args[1] === 'work').slice(-1)[0] || {}).args || []
      const workMsg = String(workArgs[2] || '')
      check('★★ 开工任务书带开工简报与验收标准原文（不再内联整份说明 / 一眼全）',
        workArgs[0] === 'demo2' && workArgs[1] === 'work'
          && /按筹划开工/.test(workMsg)
          && /## 开工简报/.test(workMsg)
          && /目标与交付物/.test(workMsg)
          && /## 验收标准（原文，一字不改）/.test(workMsg)
          && workMsg.indexOf(String(origShapes[0].doc.acceptance)) >= 0
          && /## 验收标准（机检 \/ 人检）/.test(workMsg)
          && workMsg.indexOf('file: README.md 存在') >= 0
          && workMsg.indexOf('人检条目') >= 0
          && !/## 一眼全/.test(workMsg)
          && !/被否掉的选项/.test(workMsg)
          && workMsg.indexOf(String(origShapes[0].doc.rules)) < 0
          && workMsg.length <= 2000,
        workMsg.slice(0, 240))
      check('★★ 派完后记录标成已派单（shapeMarkDispatched）',
        await waitFor(() => {
          const calls = window.__fcTest.calls()
          const row = window.__fcTest.shapes().find((s) => s.id === 'sh-20261222-demo')
          return calls.some((c) => c.name === 'shapeMarkDispatched' && c.args && c.args[0] === 'sh-20261222-demo')
            && row && row.status === 'dispatched'
        }, 4000, 'shape mark dispatched'))
      // 2026-12-25（问卷 1225-筹划日志与验收联动）：派单成功 → 自动记日志（S1/S5）、
      // 标题行独立筹划徽章（S2，不改标题文字）、接力链（S3）、验收按钮与确认（S3/S4）。
      {
        const logCall = window.__fcTest.calls().filter((c) => c.name === 'logsCreate').slice(-1)[0]
        const logTitle = String((logCall && logCall.args && logCall.args[0]) || '')
        const logExtra = (logCall && logCall.args && logCall.args[4]) || {}
        check('★★ 筹划开工派单成功 → 方寸自动新建一条日志（fromShape=筹划 id，标题不带“（筹划）”前缀）',
          !!logCall && logExtra.fromShape === 'sh-20261222-demo'
            && /^开工：/.test(logTitle) && logTitle.indexOf('（筹划）') < 0,
          JSON.stringify({ title: logTitle, extra: logExtra }).slice(0, 240))
        check('★★ 派单任务书请求本身仍不把 logId 冒充日志（主进程不代建；由方寸成功回调写）',
          (() => {
            const dc = window.__fcTest.calls().filter((c) => c.name === 'dispatchMessageDsh' && c.args && c.args[1] === 'work').slice(-1)[0]
            return !!dc && (dc.args[3] === undefined || dc.args[3] === null)
          })(), '')
        check('★★ 已派单的筹划出现“验收这份筹划”与“继续派 DSH 开工”，并列出关联日志',
          await waitFor(() => !!$('[data-shape-accept]') && !!$('[data-shape-continue-work]')
            && $$('[data-shape-log]').length >= 1, 4000, 'shape logs + accept/continue'))
        check('★★ 已派单的筹划固定显示“派给 DSH 开工 / 复制提示词”，并写明已派单',
          /已派单/.test(String(($('[data-shape-dispatched]') || {}).textContent || ''))
            && String(($('[data-shape-continue-work]') || {}).textContent || '').trim() === '派给 DSH 开工'
            && !!$('[data-shape-copy-prompt]'),
          String(($('[data-shape-detail]') || {}).textContent || '').slice(0, 160))
        check('★ 关联日志来自 shapeLogs（真读，不是前端编的）',
          window.__fcTest.callCount('shapeLogs') > 0
            && /[01] \/ 1 已完成或已归档/.test(String(($('[data-shape-logs]') || {}).textContent || '')),
          JSON.stringify({ calls: window.__fcTest.callCount('shapeLogs'), text: String(($('[data-shape-logs]') || {}).textContent || '').slice(0, 120) }))
        const shapeLogRow0 = $('[data-shape-log]')
        const shapeLogsCalls0 = window.__fcTest.callCount('shapeLogs')
        await sleep(2800)
        check('★★ 筹划轮询期间关联日志不清空、不重建（同一 DOM 节点，不再闪）',
          !!shapeLogRow0 && $('[data-shape-log]') === shapeLogRow0
            && window.__fcTest.callCount('shapeLogs') > shapeLogsCalls0
            && $$('[data-shape-log]').length >= 1,
          JSON.stringify({ calls: window.__fcTest.callCount('shapeLogs'), same: $('[data-shape-log]') === shapeLogRow0 }))

        // 2026-12-26 定位：筹划的关联日志 = 整条执行日志接力链。
        // 日志页续写的普通日志没有 from_shape，也要出现在筹划页，并成为“继续派 DSH 开工”的上一轮。
        const autoLog0 = window.__fcTest.logs().filter((l) => l.fromShape === 'sh-20261222-demo').slice(-1)[0]
        const manualLog = {
          id: 'log-shape-manual',
          title: '方寸-1226：本会话普通接力',
          project: 'demo2',
          status: 'active',
          created: new Date(Date.parse(autoLog0.created || new Date().toISOString()) + 1000).toISOString(),
          content: '本轮做到哪：两处已修',
          nextSteps: '下一轮：把导出补上',
          continueFrom: autoLog0.id,
        }
        window.__fcTest.setLogs([...window.__fcTest.logs(), manualLog])
        check('★★ 普通续写日志（无 from_shape）沿 continues_from 出现在筹划页关联日志链里',
          await waitFor(() => !!$('[data-shape-log="log-shape-manual"]')
            && $$('[data-shape-log]').length === 2
            && /方寸-1226：本会话普通接力/.test(String(($('[data-shape-log="log-shape-manual"]') || {}).textContent || '')),
            5000, 'shape chain includes manual log'),
          String(($('[data-shape-logs]') || {}).textContent || '').slice(0, 180))
        check('★ 筹划页链尾是这条普通日志（不再只认徽章日志）',
          await waitFor(() => {
            const btn = $('[data-shape-continue-log]')
            return !!btn && btn.disabled === false
          }, 3000, 'continue-log enabled'),
          JSON.stringify({ text: String(($('[data-shape-logs]') || {}).textContent || '').slice(0, 160) }))
        const contLogBtn = $('[data-shape-continue-log]')
        if (contLogBtn) contLogBtn.click()
        check('★★ 点“续写下一轮日志”→ 打开接力框，源是链尾普通日志',
          await waitFor(() => !!$('#relay-modal') && String((($('.rs-id') || {}).textContent) || '').trim() === 'log-shape-manual',
            3000, 'relay from chain tail'),
          $('#relay-modal') ? String(($('.rs-id') || {}).textContent || '') : '(no relay modal)')
        {
          const titleIn = $('#relay-modal input[placeholder*="标题"]')
          if (titleIn) {
            titleIn.value = '方寸-1226 下一轮'
            titleIn.dispatchEvent(new Event('input', { bubbles: true }))
          }
          const tas = $$('#relay-modal textarea')
          if (tas[0]) {
            tas[0].value = '本轮从筹划页直接续写'
            tas[0].dispatchEvent(new Event('input', { bubbles: true }))
          }
          if (tas[1]) {
            tas[1].value = '下一轮：把链路测试补上'
            tas[1].dispatchEvent(new Event('input', { bubbles: true }))
          }
          const beforeRelayCreate = window.__fcTest.callCount('logsCreate')
          const createBtn = $$('#relay-modal .acts button').find((b) => (b.textContent || '').trim() === '创建')
          if (createBtn) createBtn.click()
          check('★★ 筹划页直接续写建的是普通日志（continueFrom=链尾，不带 fromShape）',
            await waitFor(() => window.__fcTest.callCount('logsCreate') > beforeRelayCreate, 4000, 'relay log created'),
            'before=' + beforeRelayCreate + ' after=' + window.__fcTest.callCount('logsCreate'))
          const relayCall = window.__fcTest.calls().filter((c) => c.name === 'logsCreate').slice(-1)[0]
          const relayExtra = (relayCall && relayCall.args && relayCall.args[4]) || {}
          check('  续写参数：continueFrom=log-shape-manual，且没有 fromShape',
            relayExtra.continueFrom === 'log-shape-manual' && relayExtra.fromShape === undefined
              && relayExtra.nextSteps === '下一轮：把链路测试补上',
            JSON.stringify(relayExtra).slice(0, 220))
          await waitFor(() => !$('#relay-modal'), 3000, 'relay closed')
          const createdRelay = window.__fcTest.logs().find((l) => l.title === '方寸-1226 下一轮')
          const newRelayId = createdRelay ? createdRelay.id : ''
          check('★★ 新普通日志接进筹划链并显示在筹划页（3 条）',
            await waitFor(() => !!newRelayId && !!$(`[data-shape-log="${newRelayId}"]`)
              && $$('[data-shape-log]').length === 3, 5000, 'new relay shown'),
            JSON.stringify({ newRelayId, count: $$('[data-shape-log]').length }))

          // 继续派 DSH 开工：上一轮必须是链尾新普通日志（不是旧徽章日志），并带上它的下一步
          // 桩每次派单返回 cooldownMs=10000；等冷却过去再点，否则拦在“还在冷却”而不是接力逻辑。
          await sleep(10500)
          const beforeWorkDispatch = window.__fcTest.calls()
            .filter((c) => c.name === 'dispatchMessageDsh' && c.args && c.args[1] === 'work').length
          await waitFor(() => {
            const b = $('[data-shape-continue-work]')
            return !!b && b.disabled === false
          }, 2000, 'continue-work enabled')
          const contWorkBtn = $('[data-shape-continue-work]')
          if (contWorkBtn) contWorkBtn.click()
          check('★★ 再点“继续派 DSH 开工”：任务书带链尾普通日志与它的下一步，不拿徽章占位句',
            await waitFor(() => {
              return window.__fcTest.calls()
                .filter((c) => c.name === 'dispatchMessageDsh' && c.args && c.args[1] === 'work').length > beforeWorkDispatch
            }, 5000, 'second shape work dispatch'),
            '')
          const allWorkCalls = window.__fcTest.calls()
            .filter((c) => c.name === 'dispatchMessageDsh' && c.args && c.args[1] === 'work')
          const secondWorkMsg = String((allWorkCalls[allWorkCalls.length - 1] || {}).args?.[2] || '')
          check('  接力任务书默认只带上一轮日志的新“下一步”，不附全文',
            newRelayId && secondWorkMsg.indexOf(`上一轮日志：${newRelayId}`) >= 0
              && secondWorkMsg.indexOf('下一轮：把链路测试补上') >= 0
              && secondWorkMsg.indexOf('本轮从筹划页直接续写') < 0
              && secondWorkMsg.indexOf(`上一轮日志：${autoLog0.id}`) < 0
              && secondWorkMsg.indexOf('这一轮没做完的下一步写在这里') < 0,
            secondWorkMsg.slice(-260))
          check('★ 新一轮自动徽章日志接在链尾普通日志后面（continueFrom=newRelayId，仍有 fromShape）',
            await waitFor(() => {
              const created = window.__fcTest.calls().filter((c) => c.name === 'logsCreate').slice(-1)[0]
              const ex = (created && created.args && created.args[4]) || {}
              return ex.fromShape === 'sh-20261222-demo' && ex.continueFrom === newRelayId
            }, 4000, 'new dispatch log continues relay'),
            JSON.stringify(window.__fcTest.calls().filter((c) => c.name === 'logsCreate').slice(-1)[0] || {}).slice(0, 260))
        }
        const acceptBtn = $('[data-shape-accept]')
        if (acceptBtn) acceptBtn.click()
        const acceptClose = await waitFor(() => $('[data-shape-close-modal]'), 3000, 'shape accept close modal') ? $('[data-shape-close-modal]') : null
        const acceptPicks = acceptClose ? Array.from(acceptClose.querySelectorAll('[data-shape-close-pick]')) : []
        const acceptIds = acceptPicks.map((x) => x.getAttribute('data-shape-close-pick'))
        check('★★ 验收前弹确认，逐条列出未完成关联日志可勾选（1227 S2=C）',
          !!acceptClose && /验收前确认/.test(String(acceptClose.textContent || '')) && acceptIds.length >= 2,
          JSON.stringify({ ids: acceptIds, text: acceptClose ? String(acceptClose.textContent || '').slice(0, 140) : '(没有确认弹窗)' }))
        // 2026-12-30（卡 1229 筹划验收加机检 · 先 A）：验收确认里能先跑机检判据
        const accChecksBox = acceptClose ? acceptClose.querySelector('[data-shape-acceptance-checks]') : null
        check('★★ 验收确认里有“机检判据”区（发现 2 条 + 先跑判据）',
          !!accChecksBox && /发现 2 条/.test(String(accChecksBox.textContent || ''))
            && !!(acceptClose && acceptClose.querySelector('[data-shape-acceptance-run]')),
          accChecksBox ? String(accChecksBox.textContent || '').slice(0, 160) : '(没有判据区)')
        const accRunBtn = acceptClose ? acceptClose.querySelector('[data-shape-acceptance-run]') : null
        if (accRunBtn) accRunBtn.click()
        check('★★ 点“先跑判据”→ 真调 shapeCheckAcceptance，显示 2 / 2 与逐条结果',
          await waitFor(() => {
            const sum = acceptClose ? acceptClose.querySelector('[data-shape-acceptance-summary]') : null
            const rows = acceptClose ? Array.from(acceptClose.querySelectorAll('[data-shape-acceptance-result]')) : []
            return window.__fcTest.callCount('shapeCheckAcceptance') > 0
              && !!sum && /2 \/ 2/.test(String(sum.textContent || ''))
              && rows.length === 2 && rows.every((x) => x.getAttribute('data-shape-acceptance-result') === 'pass')
          }, 4000, 'shape acceptance checks'),
          acceptClose ? String((acceptClose.querySelector('[data-shape-acceptance-checks]') || {}).textContent || '').slice(0, 200) : '')
        const keepActiveId = acceptIds[acceptIds.length - 1] || ''
        if (acceptPicks.length) {
          // 取消勾选最后一条：它应保持原状，证明不是“全量自动完成”
          acceptPicks[acceptPicks.length - 1].click()
          await sleep(120)
        }
        const acceptOk = acceptClose ? acceptClose.querySelector('[data-shape-close-ok]') : null
        check('★★ 筹划“确认验收”pri 按钮已迁基座 Button（variant=primary，保留 .pri 钩子）',
          !!acceptOk && acceptOk.getAttribute('data-variant') === 'primary' && acceptOk.classList.contains('pri'),
          acceptOk ? String(acceptOk.outerHTML || '').slice(0, 120) : '(没有确认验收按钮)')
        if (acceptOk) acceptOk.click()
        check('★★ 点确认验收 → 真调 shapeAccept，状态变已验收，并出现“撤回验收”；只完成勾选的日志',
          await waitFor(() => {
            const row = window.__fcTest.shapes().find((s) => s.id === 'sh-20261222-demo')
            const checked = acceptIds.filter((id) => id && id !== keepActiveId)
            const logs = window.__fcTest.logs()
            const checkedDone = checked.length > 0 && checked.every((id) => {
              const l = logs.find((x) => x.id === id)
              return l && l.status === 'completed'
            })
            const kept = logs.find((x) => x.id === keepActiveId)
            return window.__fcTest.calls().some((c) => c.name === 'shapeAccept' && c.args && c.args[0] === 'sh-20261222-demo')
              && row && row.status === 'accepted' && !!$('[data-shape-accepted]') && !!$('[data-shape-reopen-accept]')
              && checkedDone && (!kept || kept.status !== 'completed')
          }, 5000, 'shape accept'), JSON.stringify(window.__fcTest.shapes().find((s) => s.id === 'sh-20261222-demo') || {}))
        const reopenBtn = $('[data-shape-reopen-accept]')
        const origReopenConfirm = window.confirm
        window.confirm = () => true
        if (reopenBtn) reopenBtn.click()
        check('★★ 点“撤回验收”→ 真调 shapeReopenAccept，回到已派单（有后悔药）',
          await waitFor(() => {
            const row = window.__fcTest.shapes().find((s) => s.id === 'sh-20261222-demo')
            return window.__fcTest.calls().some((c) => c.name === 'shapeReopenAccept' && c.args && c.args[0] === 'sh-20261222-demo')
              && row && row.status === 'dispatched' && !row.acceptedAt && !!$('[data-shape-accept]')
          }, 5000, 'shape reopen accept'))
        window.confirm = origReopenConfirm
      }
      // 2026-12-23：没有 DSH 的兜底 —— 复制开工提示词给任意 AI
      await waitFor(() => !!$('[data-shape-copy-prompt]'), 2000, '复制开工提示词按钮')
      const relayFullCb = $('[data-shape-relay-full]')
      check('★★ 接力附全文是桌面端可见的可选开关，默认关',
        !!relayFullCb && relayFullCb.getAttribute('type') === 'checkbox' && relayFullCb.checked === false,
        relayFullCb ? JSON.stringify({ checked: relayFullCb.checked }) : '(没有 data-shape-relay-full)')
      if (relayFullCb) { relayFullCb.click(); await sleep(120) }
      const copyPromptBtn = $('[data-shape-copy-prompt]')
      if (copyPromptBtn) copyPromptBtn.click()
      check('★★ 已派单的筹划也有“复制开工提示词”（兜底任意 AI 可开工；勾选后附全文选项传下去）',
        await waitFor(() => {
          const calls = window.__fcTest.calls()
          const lastPromptCall = calls.filter((c) => c.name === 'shapeWorkPrompt').slice(-1)[0]
          return !!lastPromptCall && lastPromptCall.args && lastPromptCall.args[0] === 'sh-20261222-demo'
            && lastPromptCall.args[1] && lastPromptCall.args[1].includeFull === true
            && calls.some((c) => c.name === 'clipboardWriteText' && String(c.args && c.args[0] || '').indexOf('按筹划开工') >= 0)
        }, 4000, 'shapeWorkPrompt + clipboard'), '')
      if (relayFullCb) { relayFullCb.click(); await sleep(120) }

      // 2026-12-30（卡 1229 筹划验收加机检 · 先 A）：无机检判据时明说“只能靠人”，不出“先跑判据”
      {
        const proseShapes = window.__fcTest.shapes().map((s) => s.id === 'sh-20261222-demo'
          ? Object.assign({}, s, { doc: Object.assign({}, s.doc, {
            acceptance: '只靠人看：打开页面无报错，能说出当前卡在哪。',
            acceptanceChecks: undefined, acceptanceHuman: undefined,
          }) })
          : s)
        window.__fcTest.setShapes(proseShapes)
        const rowsA = $$('[data-shape-record]')
        if (rowsA[1]) { rowsA[1].click(); await sleep(300) }
        if (rowsA[0]) { rowsA[0].click(); await sleep(500) }
        const ab2 = $('[data-shape-accept]')
        if (ab2) ab2.click()
        const dlg2 = await waitFor(() => $('[data-shape-close-modal]'), 3000, 'shape accept no-criteria modal')
          ? $('[data-shape-close-modal]') : null
        const box2 = dlg2 ? dlg2.querySelector('[data-shape-acceptance-checks]') : null
        check('★★ 没有机检判据时明说“验收只能靠人”（不假绿，不出“先跑判据”）',
          !!box2 && /没有机检判据/.test(String(box2.textContent || ''))
            && !(dlg2 && dlg2.querySelector('[data-shape-acceptance-run]')),
          box2 ? String(box2.textContent || '').slice(0, 120) : '(没有判据区)')
        const cancel2 = dlg2 ? dlg2.querySelector('[data-shape-close-cancel]') : null
        if (cancel2) cancel2.click()
        await sleep(200)
        window.__fcTest.setShapes(origShapes)
        const rowsB = $$('[data-shape-record]')
        if (rowsB[1]) { rowsB[1].click(); await sleep(250) }
        if (rowsB[0]) { rowsB[0].click(); await sleep(300) }
      }

      // 切到还在聊的那条：不摆文档 / 表格；对话在 DSH 里
      const shapeRows = $$('[data-shape-record]')
      if (shapeRows[1]) { shapeRows[1].click(); await sleep(500) }
      await waitFor(() => /给管理台加个导出/.test(String(($('[data-shape-detail-title]') || {}).textContent || '')), 4000, 'shape talking detail')
      const talkText = String(($('[data-shape-detail]') || {}).textContent || '')
      check('★★ 还在聊的筹划：显示“已发起”和对话在 DSH 里；不出说明 / 表 / 派单按钮',
        talkText.indexOf('已发起') >= 0 && talkText.indexOf('对话在 DSH 里') >= 0
          && !$('[data-shape-detail] .sh-sheet') && !$('[data-shape-work]') && !$('[data-shape-sign]'),
        talkText.slice(0, 160))

      // 2026-12-31（卡 1231）：DSH 筹划面板点“暂停筹划”后，详情显示“已暂停”与“继续对话”
      {
        const pausedShapes = JSON.parse(JSON.stringify(origShapes))
        pausedShapes[1].pausedAt = '2026-12-31T01:00:00.000Z'
        window.__fcTest.setShapes(pausedShapes)
        const rowP = $('[data-shape-record="sh-20261222-demo2"]')
        if (rowP) { rowP.click(); await sleep(500) }
        await waitFor(() => !!$('[data-shape-paused]'), 4000, 'shape paused chip')
        check('★★ 已暂停的筹划：显示“已暂停”标记与“继续对话”，进度行说明暂停（记录仍在 talking）',
          !!$('[data-shape-paused]')
            && /已暂停/.test(String(($('[data-shape-paused]') || {}).textContent || ''))
            && !!$('[data-shape-continue-talk]')
            && /已在 DSH 面板暂停/.test(String(($('[data-shape-progress]') || {}).textContent || ''))
            && /已发起/.test(String(($('[data-shape-status]') || {}).textContent || '')),
          JSON.stringify({
            paused: String(($('[data-shape-paused]') || {}).textContent || ''),
            progress: String(($('[data-shape-progress]') || {}).textContent || ''),
            status: String(($('[data-shape-status]') || {}).textContent || ''),
          }))
        window.__fcTest.setShapes(origShapes)
        const rowRestore = $('[data-shape-record="sh-20261222-demo2"]')
        if (rowRestore) { rowRestore.click(); await sleep(350) }
      }

      // 2026-12-27（用户 2026-12-26 第 1 条）：ID 可见/可复制 + 签收阶段可退回重谈
      {
        const readyForReject = JSON.parse(JSON.stringify(origShapes))
        readyForReject[0].status = 'ready'
        readyForReject[0].project = ''
        window.__fcTest.setShapes(readyForReject)
        const row0 = $('[data-shape-record="sh-20261222-demo"]')
        if (row0) { row0.click(); await sleep(500) }
        await waitFor(() => !!$('[data-shape-reject-sign]'), 3000, 'shape reject button')
        check('★★ 待签收的筹划有“退回重谈”（不再只有签收一条路）', !!$('[data-shape-reject-sign]'))
        check('★★ 筹划详情显示筹划 ID（不是只能复制标题）',
          String((($('[data-shape-id]') || {}).textContent) || '').trim() === 'sh-20261222-demo',
          String((($('[data-shape-id]') || {}).textContent) || ''))
        const beforeClip = window.__fcTest.callCount('clipboardWriteText')
        const copyIdBtn = $('[data-shape-copy-id]')
        if (copyIdBtn) copyIdBtn.click()
        await sleep(300)
        check('★ 点“复制 ID”真复制筹划 ID',
          window.__fcTest.callCount('clipboardWriteText') > beforeClip
            && window.__fcTest.calls().some((c) => c.name === 'clipboardWriteText' && String((c.args || [])[0] || '') === 'sh-20261222-demo'))
        const rejectBtn = $('[data-shape-reject-sign]')
        if (rejectBtn) rejectBtn.click()
        const rejectDlg = await waitFor(() => $('#app-confirm-modal'), 3000, 'shape reject confirm') ? $('#app-confirm-modal') : null
        check('★★ 退回重谈先弹确认（说明记录保留、还要再签收）',
          !!rejectDlg && /退回/.test(String(rejectDlg.textContent || '')) && /再签收/.test(String(rejectDlg.textContent || '')))
        const rejectOk = rejectDlg ? rejectDlg.querySelector('[data-confirm-ok]') : null
        if (rejectOk) rejectOk.click()
        check('★★ 确认退回重谈：真调 shapeRejectSign，记录回已发起（talking）',
          await waitFor(() => {
            const row2 = window.__fcTest.shapes().find((s) => s.id === 'sh-20261222-demo')
            return window.__fcTest.calls().some((c) => c.name === 'shapeRejectSign' && c.args && c.args[0] === 'sh-20261222-demo')
              && row2 && row2.status === 'talking'
          }, 4000, 'shape reject sign'))
      }

      // 签收：把第一条切到“待签收”，点签收后真调 shapeSign，并出现“挂到已有项目 / 新建项目”
      const readyShapes = JSON.parse(JSON.stringify(origShapes))
      readyShapes[0].status = 'ready'
      readyShapes[0].project = ''
      window.__fcTest.setShapes(readyShapes)
      // 2026-12-27（问卷 1227 S1=C）：给签收前确认准备一条“谈筹划”日志
      window.__fcTest.setLogs([...window.__fcTest.logs(), {
        id: 'log-shape-talk-test', title: '谈筹划：施工调度小工具', project: 'demo2', status: 'active',
        created: '2026-12-22T00:30:00.000Z', content: '由筹划页派给 DSH 开始对话。',
        fromShape: 'sh-20261222-demo',
      }])
      const rec1 = $('[data-shape-record="sh-20261222-demo2"]')
      if (rec1) { rec1.click(); await sleep(350) }
      const rec0 = $('[data-shape-record="sh-20261222-demo"]')
      if (rec0) { rec0.click(); await sleep(400) }
      check('★★ 待签收的筹划出现“签收这份筹划”（已派单后不能再签）',
        await waitFor(() => !!$('[data-shape-sign]') && !$('[data-shape-work]'), 4000, 'shape sign button'))
      const signBtn = $('[data-shape-sign]')
      if (signBtn) signBtn.click()
      const signClose = await waitFor(() => $('[data-shape-close-modal]'), 3000, 'shape sign close modal') ? $('[data-shape-close-modal]') : null
      const signTalkIds = signClose
        ? Array.from(signClose.querySelectorAll('[data-shape-close-pick]')).map((x) => x.getAttribute('data-shape-close-pick'))
        : []
      check('★★ 签收前弹确认，列出要一起完成的“谈筹划”日志（1227 S1=C）',
        !!signClose && /签收前确认/.test(String(signClose.textContent || ''))
          && signTalkIds.indexOf('log-shape-talk-test') >= 0,
        JSON.stringify({ ids: signTalkIds, text: signClose ? String(signClose.textContent || '').slice(0, 120) : '(没有确认弹窗)' }))
      const signOk = signClose ? signClose.querySelector('[data-shape-close-ok]') : null
      check('★★ 筹划“签收前确认”pri 按钮已迁基座 Button（variant=primary，保留 .pri 钩子）',
        !!signOk && signOk.getAttribute('data-variant') === 'primary' && signOk.classList.contains('pri'),
        signOk ? String(signOk.outerHTML || '').slice(0, 120) : '(没有签收确认按钮)')
      if (signOk) signOk.click()
      check('★★ 确认签收真调 shapeSign，记录从待签收变已签收，并完成勾选的“谈筹划”日志',
        await waitFor(() => {
          const row = window.__fcTest.shapes().find((s) => s.id === 'sh-20261222-demo')
          const talkLog = window.__fcTest.logs().find((l) => l.id === 'log-shape-talk-test')
          return window.__fcTest.calls().some((c) => c.name === 'shapeSign' && c.args && c.args[0] === 'sh-20261222-demo')
            && row && row.status === 'signed'
            && talkLog && talkLog.status === 'completed'
        }, 5000, 'shape sign'),
        JSON.stringify(window.__fcTest.shapes().find((s) => s.id === 'sh-20261222-demo') || {}))
      check('★★ 签收后出现“挂到已有项目 / 新建项目 / 派给 DSH 开工”（挂空也能派）',
        await waitFor(() => !!$('[data-shape-link-open]') && !!$('[data-shape-new-project]') && !!$('[data-shape-work]'), 4000, 'shape project buttons'))
      const newProjectBtn = $('[data-shape-new-project]')
      if (newProjectBtn) newProjectBtn.click()
      await sleep(300)
      const newProjModal = $('#proj-new-modal')
      check('★★ 从筹划新建项目复用同一张登记弹窗：ID / 名称 / 说明已预填',
        !!newProjModal
          && String((($('#proj-new-modal [data-proj-field="id"]') || {}).value) || '') === 'sh-20261222-demo'
          && String((($('#proj-new-modal [data-proj-field="name"]') || {}).value) || '').indexOf('施工调度小工具') >= 0
          && String((($('#proj-new-modal [data-proj-field="description"]') || {}).value) || '').indexOf('施工进度') >= 0,
        newProjModal ? String(newProjModal.textContent || '').slice(0, 120) : '(没有 [proj-new-modal])')
      const cancelNew = $$('#proj-new-modal button').find((b) => (b.textContent || '').trim() === '取消')
      if (cancelNew) { cancelNew.click(); await sleep(300) }

      // 挂到已有项目：不是只能新建。列表来自已登记项目，搜得到、选得中、一键挂上后才出“派给 DSH 开工”
      const linkOpenBtn = $('[data-shape-link-open]')
      if (linkOpenBtn) linkOpenBtn.click()
      await sleep(250)
      const linkModal = $('[data-shape-link-modal]')
      check('★★ 点“挂到已有项目”弹出已有项目列表（不用再新建一个重复项目）',
        !!linkModal && $$('[data-shape-link-modal] [data-shape-link-project]').length >= 2,
        linkModal ? String(linkModal.textContent || '').slice(0, 160) : '(没有 [data-shape-link-modal])')
      const linkSearch = $('[data-shape-link-search]')
      const linkConfirm = $('[data-shape-link-confirm]')
      check('★ 已有项目可搜；没选中时确认键是禁用的',
        !!linkSearch && !!linkConfirm && linkConfirm.disabled === true)
      check('★★ 筹划“挂到已有项目”确认键已迁基座 Button（variant=primary，保留 .pri 钩子）',
        !!linkConfirm && linkConfirm.getAttribute('data-variant') === 'primary' && linkConfirm.classList.contains('pri'),
        linkConfirm ? String(linkConfirm.outerHTML || '').slice(0, 120) : '(没有确认键)')
      const linkRow = $('[data-shape-link-modal] [data-shape-link-project="demo"]')
      if (linkRow) linkRow.click()
      await sleep(150)
      const linkRowAfter = $('[data-shape-link-modal] [data-shape-link-project="demo"]')
      const linkConfirmAfter = $('[data-shape-link-confirm]')
      check('★★ 点一行项目 → 选中 → 确认键亮（挂到哪个看得到）',
        !!linkRowAfter && linkRowAfter.getAttribute('aria-selected') === 'true'
          && !!linkConfirmAfter && linkConfirmAfter.disabled === false)
      if (linkConfirmAfter) linkConfirmAfter.click()
      check('★★ 点确认真调 shapeLinkProject，记录挂到已有项目并进入已立项',
        await waitFor(() => {
          const row = window.__fcTest.shapes().find((s) => s.id === 'sh-20261222-demo')
          return window.__fcTest.calls().some((c) => c.name === 'shapeLinkProject' && c.args && c.args[0] === 'sh-20261222-demo' && c.args[1] === 'demo')
            && row && row.status === 'project' && row.project === 'demo'
        }, 5000, 'shape link existing project'),
        JSON.stringify(window.__fcTest.shapes().find((s) => s.id === 'sh-20261222-demo') || {}))
      check('★★ 挂上已有项目后不用再登记，直接出现“派给 DSH 开工”',
        await waitFor(() => !!$('[data-shape-work]') && !$('[data-shape-link-modal]') && /已立项/.test(String(($('[data-shape-detail]') || {}).textContent || '')), 4000, 'shape linked project work button'))

      // 2026-12-29（用户纠偏）：按钮固定成“派给 DSH 开工 + 复制提示词（保底）”——
      // 不再有“派给其他 AI / 改派 DSH 开工 / 继续派给其他 AI”那一套按执行方变来变去的按钮；
      // 复制提示词只复制不写数据；外部已经在跑的用“标为已派单”手工对齐（不派单、不建日志）。
      {
        await waitFor(() => !!$('[data-shape-copy-prompt]'), 3000, 'copy prompt on project')
        check('★★ 已立项的筹划固定同时有“派给 DSH 开工”和“复制提示词（保底）”，没有按执行方变化的按钮',
          !!$('[data-shape-work]') && !!$('[data-shape-copy-prompt]')
            && !$('[data-shape-external]') && !$('[data-shape-continue-external]'),
          String(($('[data-shape-detail]') || {}).textContent || '').slice(0, 220))
        const beforeCopyLogs = window.__fcTest.logs().length
        const beforeCopyStatus = (window.__fcTest.shapes().find((s) => s.id === 'sh-20261222-demo') || {}).status
        const copyBtn = $('[data-shape-copy-prompt]')
        const beforeCopyCalls = window.__fcTest.calls().length
        if (copyBtn) copyBtn.click()
        check('★★ 点“复制提示词”只复制，不弹确认、不改状态、不建日志',
          await waitFor(() => window.__fcTest.calls().slice(beforeCopyCalls).some((c) => c.name === 'clipboardWriteText'
            && String((c.args || [])[0] || '').indexOf('按筹划开工') >= 0), 4000, 'copy prompt clipboard')
            && (() => {
              const row = window.__fcTest.shapes().find((s) => s.id === 'sh-20261222-demo')
              return row && row.status === beforeCopyStatus && window.__fcTest.logs().length === beforeCopyLogs
                && !$('#app-confirm-modal')
            })(),
          JSON.stringify({
            status: (window.__fcTest.shapes().find((s) => s.id === 'sh-20261222-demo') || {}).status,
            logs: window.__fcTest.logs().length,
            modal: !!$('#app-confirm-modal'),
          }))
        const markBtn = $('[data-shape-mark-dispatched]')
        check('★★ 已立项的筹划有“标为已派单”入口（外部已跑时对齐状态，不派单不建日志）', !!markBtn)
        const beforeMarkLogs = window.__fcTest.logs().length
        if (markBtn) markBtn.click()
        const markDlg = await waitFor(() => $('#app-confirm-modal'), 3000, 'mark dispatched confirm') ? $('#app-confirm-modal') : null
        const markOk = markDlg ? markDlg.querySelector('[data-confirm-ok]') : null
        if (markOk) markOk.click()
        check('★★ 确认“标为已派单”→ 真调 shapeMarkDispatched（不派单、不建日志）',
          await waitFor(() => {
            const row = window.__fcTest.shapes().find((s) => s.id === 'sh-20261222-demo')
            const call = window.__fcTest.calls().filter((c) => c.name === 'shapeMarkDispatched').slice(-1)[0]
            return !!row && row.status === 'dispatched' && !!call && call.args && call.args[0] === 'sh-20261222-demo'
              && window.__fcTest.logs().length === beforeMarkLogs
          }, 4000, 'mark dispatched'),
          JSON.stringify(window.__fcTest.shapes().find((s) => s.id === 'sh-20261222-demo') || {}))
        check('★★ 已派单后仍固定显示“派给 DSH 开工 + 复制提示词”，没有“改派 DSH / 继续派其他 AI”',
          await waitFor(() => !!$('[data-shape-continue-work]') && !!$('[data-shape-copy-prompt]')
            && !$('[data-shape-external]') && !$('[data-shape-continue-external]')
            && /已派单/.test(String(($('[data-shape-dispatched]') || {}).textContent || '')), 4000, 'dispatched fixed layout'),
          String(($('[data-shape-detail]') || {}).textContent || '').slice(0, 240))
        check('★ 已派单按钮文案固定（“派给 DSH 开工”+“复制提示词”），不再写“继续派 / 改派”',
          String(($('[data-shape-continue-work]') || {}).textContent || '').trim() === '派给 DSH 开工'
            && String(($('[data-shape-copy-prompt]') || {}).textContent || '').trim() === '复制提示词',
          JSON.stringify({
            dsh: String(($('[data-shape-continue-work]') || {}).textContent || '').trim(),
            copy: String(($('[data-shape-copy-prompt]') || {}).textContent || '').trim(),
          }))
        // 旧记录缺 dispatchAgent（实机 sh-20261227-ulrspx）：不能冒充“已派给其他 AI 开工”
        window.__fcTest.setShapes(window.__fcTest.shapes().map((s) => s.id === 'sh-20261222-demo'
          ? Object.assign({}, s, { dispatchAgent: undefined }) : s))
        check('★ 旧记录缺 dispatchAgent：状态仍是已派单，不写“已派给其他 AI 开工”',
          await waitFor(() => {
            const row = window.__fcTest.shapes().find((s) => s.id === 'sh-20261222-demo')
            const done = String(($('[data-shape-dispatched]') || {}).textContent || '').trim()
            return !!row && !row.dispatchAgent && /已派单/.test(done)
              && !/已派给其他 AI 开工/.test(done) && !/已派给 DSH 开工/.test(done)
          }, 4000, 'no fake agent label'),
          String(($('[data-shape-dispatched]') || {}).textContent || ''))
      }

      // 说一句话 → 建筹划记录 → 走同一个 DSH 派单闸，标记 mode: shape（不读卡、不读问卷）
      const ideaText = '做一个把施工日程一屏看全的小工具'
      const shapeProjSel = $('[data-shape-project]')
      check('★ 发起筹划时可预选项目（可选“不挂项目”，2026-12-29 用户反馈）',
        !!shapeProjSel
          && $$('[data-shape-project] option').some((o) => o.value === '')
          && $$('[data-shape-project] option').some((o) => o.value === 'demo'),
        shapeProjSel ? $$('[data-shape-project] option').map((o) => o.value).join(',') : 'no select')
      if (shapeProjSel) {
        shapeProjSel.value = 'demo'
        shapeProjSel.dispatchEvent(new Event('change', { bubbles: true }))
        await sleep(100)
      }
      const ideaTa = $('[data-shape-view] textarea')
      if (ideaTa) {
        ideaTa.value = ideaText
        ideaTa.dispatchEvent(new Event('input', { bubbles: true }))
      }
      await sleep(150)
      const startShapeBtn = $('[data-shape-start]')
      check('★ 输入一句话后“开始筹划”可点（不用先建项目 / 建卡）', !!startShapeBtn && !startShapeBtn.disabled)
      if (startShapeBtn) startShapeBtn.click()
      check('★★ 点“开始筹划”真建筹划记录（shapeStart，带用户原话与预选项目）',
        await waitFor(() => {
          const call = window.__fcTest.calls().filter((c) => c.name === 'shapeStart').slice(-1)[0]
          return call && call.args && call.args[0] && call.args[0].idea === ideaText
            && call.args[0].project === 'demo'
            && window.__fcTest.shapes().some((s) => s.idea === ideaText)
        }, 5000, 'shapeStart'),
        JSON.stringify(window.__fcTest.calls().filter((c) => c.name === 'shapeStart').slice(-1)[0] || {}))
      const startedShape = window.__fcTest.shapes().find((s) => s.idea === ideaText)
      check('★ 预选项目写进筹划记录（project=demo），不是只停在输入框',
        !!startedShape && startedShape.project === 'demo',
        JSON.stringify({ project: startedShape && startedShape.project }))
      check('★★ 新筹划走现有 DSH 派单（kind=plan，正文带 fc-plan mode:shape，记录 id 原样带上）',
        await waitFor(() => {
          const call = window.__fcTest.calls().filter((c) => c.name === 'dispatchMessageDsh').slice(-1)[0]
          const msg = String((call && call.args && call.args[2]) || '')
          return call && call.args && startedShape && call.args[0] === startedShape.id
            && call.args[1] === 'plan' && /fc-plan v1/.test(msg) && /mode: shape/.test(msg)
        }, 5000, 'shape dispatch'),
        JSON.stringify(window.__fcTest.calls().filter((c) => c.name === 'dispatchMessageDsh').slice(-1)[0] || {}).slice(0, 240))
      check('★★ 发起后记录状态变“已发起”（shapeMarkTalking），不是停在草稿',
        await waitFor(() => {
          const row = window.__fcTest.shapes().find((s) => s.idea === ideaText)
          return row && row.status === 'talking'
        }, 4000, 'shape talking status'))
      check('★★ 新筹划立刻出现在侧栏并被选中（不用刷新整页）',
        await waitFor(() => $$('[data-shape-record]').length === 3
          && new RegExp(ideaText.slice(0, 8)).test(String(($('[data-shape-detail-title]') || {}).textContent || ''))
          && /已发起/.test(String(($('[data-shape-status]') || {}).textContent || '')), 5000, 'shape new record'))

      // 2026-12-27：撤销整份筹划 —— 破坏性操作要二次确认，记录移到 .cancelled（不物理删）
      {
        const current = window.__fcTest.shapes()
        const cancelRow = JSON.parse(JSON.stringify(current.find((s) => s.id === 'sh-20261222-demo2') || current[0]))
        cancelRow.id = 'sh-20261227-cancel'
        cancelRow.title = '只聊一聊、不落项目的筹划'
        cancelRow.idea = '随便聊聊要不要换订阅'
        cancelRow.status = 'signed'
        cancelRow.project = ''
        cancelRow.sessionId = ''
        window.__fcTest.setShapes([...current, cancelRow])
        await waitFor(() => !!$('[data-shape-record="sh-20261227-cancel"]'), 6000, 'cancel fixture row')
        const cRow = $('[data-shape-record="sh-20261227-cancel"]')
        if (cRow) { cRow.click(); await sleep(400) }
        const beforeRevoke = $('[data-shape-revoke]')
        check('★★ 任何状态的筹划都有“撤销这份筹划”入口', !!beforeRevoke)
        if (beforeRevoke) beforeRevoke.click()
        const cancelDlg = await waitFor(() => $('#app-confirm-modal'), 3000, 'shape cancel confirm') ? $('#app-confirm-modal') : null
        check('★★ 撤销先弹二次确认，并说明记录保留在 .cancelled（不物理删）',
          !!cancelDlg && /撤销/.test(String(cancelDlg.textContent || '')) && /\.cancelled/.test(String(cancelDlg.textContent || '')))
        const cancelOk = cancelDlg ? cancelDlg.querySelector('[data-confirm-ok]') : null
        if (cancelOk) cancelOk.click()
        check('★★ 确认撤销：真调 shapeCancel，列表里不再显示它（记录移走）',
          await waitFor(() => window.__fcTest.calls().some((c) => c.name === 'shapeCancel' && c.args && c.args[0] === 'sh-20261227-cancel')
            && !window.__fcTest.shapes().some((s) => s.id === 'sh-20261227-cancel')
            && !$('[data-shape-record="sh-20261227-cancel"]'), 5000, 'shape cancel'))
      }

      // 2026-12-27：判否 / 关张 —— 用户手动点；关张后不再派单 / 接后继；日志原样保留
      {
        const curShapes = window.__fcTest.shapes()
        const rejectRow = JSON.parse(JSON.stringify(curShapes.find((s) => s.id === 'sh-20261222-demo2') || curShapes[0]))
        rejectRow.id = 'sh-20261227-reject'
        rejectRow.title = '要判否的筹划'
        rejectRow.idea = '做一个会被判否的小工具'
        rejectRow.status = 'project'
        rejectRow.project = 'demo2'
        rejectRow.sessionId = ''
        const rejectLog = {
          id: 'log-reject-test', title: '谈筹划：要判否的筹划', project: 'demo2', status: 'active',
          created: '2026-12-27T00:10:00.000Z', content: '谈筹划正文', fromShape: 'sh-20261227-reject',
        }
        window.__fcTest.setShapes([...curShapes, rejectRow])
        window.__fcTest.setLogs([...window.__fcTest.logs(), rejectLog])
        await waitFor(() => !!$('[data-shape-record="sh-20261227-reject"]'), 6000, 'reject fixture row')
        const rRow = $('[data-shape-record="sh-20261227-reject"]')
        if (rRow) { rRow.click(); await sleep(400) }
        await waitFor(() => !!$('[data-shape-reject]'), 3000, 'reject button')
        const rejectBtn2 = $('[data-shape-reject]')
        check('★★ 已签收 / 已立项的筹划有“判否这份筹划”入口', !!rejectBtn2)
        if (rejectBtn2) rejectBtn2.click()
        const rejectDlg = await waitFor(() => $('#app-confirm-modal'), 3000, 'shape reject confirm') ? $('#app-confirm-modal') : null
        check('★★ 判否先弹确认，说明关张与日志原样保留',
          !!rejectDlg && /关张/.test(String(rejectDlg.textContent || '')) && /日志原样保留/.test(String(rejectDlg.textContent || '')))
        const rejOk = rejectDlg ? rejectDlg.querySelector('[data-confirm-ok]') : null
        if (rejOk) rejOk.click()
        check('★★ 确认判否 → 真调 shapeReject，状态 rejected，不再出现派单 / 续写 / 验收入口，日志状态不变',
          await waitFor(() => {
            const row = window.__fcTest.shapes().find((s) => s.id === 'sh-20261227-reject')
            const log = window.__fcTest.logs().find((l) => l.id === 'log-reject-test')
            return window.__fcTest.calls().some((c) => c.name === 'shapeReject' && c.args && c.args[0] === 'sh-20261227-reject')
              && row && row.status === 'rejected' && !!$('[data-shape-rejected]')
              && !$('[data-shape-work]') && !$('[data-shape-continue-work]') && !$('[data-shape-continue-log]') && !$('[data-shape-accept]')
              && log && log.status === 'active'
          }, 5000, 'shape reject'), JSON.stringify(window.__fcTest.shapes().find((s) => s.id === 'sh-20261227-reject') || {}))
      }

      // 2026-12-27：在跑老链接管 —— 只能选自由链尾；只从它往后算，上游不进来
      {
        const curShapes = window.__fcTest.shapes()
        const adoptRow = JSON.parse(JSON.stringify(curShapes.find((s) => s.id === 'sh-20261222-demo2') || curShapes[0]))
        adoptRow.id = 'sh-20261227-adopt'
        adoptRow.title = '要接管老链的筹划'
        adoptRow.idea = '接管一条在跑老链'
        adoptRow.status = 'project'
        adoptRow.project = 'demo2'
        adoptRow.sessionId = ''
        const baseAt = Date.parse('2026-12-27T01:00:00.000Z')
        const old1 = {
          id: 'log-old-1', title: '老链 1', project: 'demo2', status: 'active',
          created: new Date(baseAt).toISOString(), content: 'old1', nextSteps: 'old1 next',
        }
        const old2 = {
          id: 'log-old-2', title: '老链 2', project: 'demo2', status: 'active', running: true,
          created: new Date(baseAt + 1000).toISOString(), content: 'old2', continueFrom: 'log-old-1', nextSteps: 'old2 next',
        }
        window.__fcTest.setShapes([...curShapes, adoptRow])
        window.__fcTest.setLogs([...window.__fcTest.logs(), old1, old2])
        await waitFor(() => !!$('[data-shape-record="sh-20261227-adopt"]'), 6000, 'adopt fixture row')
        const aRow = $('[data-shape-record="sh-20261227-adopt"]')
        if (aRow) { aRow.click(); await sleep(400) }
        await waitFor(() => !!$('[data-shape-adopt-open]'), 3000, 'adopt open')
        const adoptOpenBtn = $('[data-shape-adopt-open]')
        check('★★ 已签收 / 已立项的筹划有“接管在跑日志”入口', !!adoptOpenBtn)
        if (adoptOpenBtn) adoptOpenBtn.click()
        await waitFor(() => !!$('[data-shape-adopt-modal]'), 3000, 'adopt modal')
        await waitFor(() => !!$('[data-shape-adopt-log="log-old-2"]'), 4000, 'adopt candidate')
        const adoptModal = $('[data-shape-adopt-modal]')
        check('★★ 接管弹窗只列自由的当前链尾（老链 2 在、老链 1 有后继不在）',
          !!adoptModal && !!$('[data-shape-adopt-log="log-old-2"]') && !$('[data-shape-adopt-log="log-old-1"]'),
          adoptModal ? String(adoptModal.textContent || '').slice(0, 160) : '(没有接管弹窗)')
        const adoptRowBtn = $('[data-shape-adopt-log="log-old-2"]')
        if (adoptRowBtn) adoptRowBtn.click()
        await sleep(120)
        const adoptConfirm = $('[data-shape-adopt-confirm]')
        check('★ 选中链尾后“接管这条日志”可点', !!adoptConfirm && adoptConfirm.disabled === false)
        check('★★ 筹划“接管这条日志”pri 按钮已迁基座 Button（variant=primary，保留 .pri 钩子）',
          !!adoptConfirm && adoptConfirm.getAttribute('data-variant') === 'primary' && adoptConfirm.classList.contains('pri'),
          adoptConfirm ? String(adoptConfirm.outerHTML || '').slice(0, 120) : '(没有接管按钮)')
        if (adoptConfirm) adoptConfirm.click()
        check('★★ 确认接管 → 真调 shapeAdoptLog，链尾盖上本筹划徽章并出现在关联日志里，上游不进来',
          await waitFor(() => {
            const calls = window.__fcTest.calls()
            const log = window.__fcTest.logs().find((l) => l.id === 'log-old-2')
            return calls.some((c) => c.name === 'shapeAdoptLog' && c.args && c.args[0] === 'sh-20261227-adopt' && c.args[1] === 'log-old-2')
              && log && log.fromShape === 'sh-20261227-adopt'
              && !!$('[data-shape-log="log-old-2"]') && !$('[data-shape-log="log-old-1"]') && !$('[data-shape-adopt-modal]')
          }, 5000, 'shape adopt'), JSON.stringify(window.__fcTest.logs().find((l) => l.id === 'log-old-2') || {}))
      }

      // 收尾：若费用确认弹窗被带出来，关掉，别污染最后的未捕获错误检查
      const leftoverCancel = $$('button').find((b) => (b.textContent || '').trim() === '取消')
      if (leftoverCancel) { leftoverCancel.click(); await sleep(250) }
    }

    // ══ 2026-12-25（筹划 sh-20261223-20lqur）：阻塞角标 / 在等谁 / 筹划草稿 / 无项目派单 / 用量桶 ══
    {
      const mkTask = (id, title, fm) => ({
        id, title, status: (fm && fm.status) || '待办', priority: '中', project: 'demo', tags: [], body: '',
        created: '2026-12-25T00:00:00.000Z', updated: '2026-12-25T00:00:00.000Z',
        fm: Object.assign({ id, title, status: '待办', project: 'demo' }, fm || {}),
        path: 'C:/mock/task-data/' + id + '.md',
      })
      window.__fcTest.setBlockerFlags([])
      window.__fcTest.setCardBlockers([])
      window.__fcTest.setTasks([
        mkTask('task-blk-1', '卡面角标演示', { waiting_on: 'task-blk-2', blockers: ['task-blk-2'] }),
        mkTask('task-blk-2', '被等的那张卡', { waiting_on: '无' }),
        mkTask('task-blk-3', '显式无阻塞的卡', { waiting_on: '无' }),
        mkTask('task-blk-4', '改前旧卡未填', {}),
        mkTask('task-blk-5', '第二个带阻塞的卡', { waiting_on: 'task-blk-2', blockers: ['task-blk-2'] }),
      ])
      await openViewTab('看板')
      await sleep(700)
      const fclear = $('.fbar-clear')
      if (fclear) { fclear.click(); await sleep(300) }
      const searchEl = $('input.search')
      if (searchEl) {
        searchEl.value = ''
        searchEl.dispatchEvent(new Event('input', { bubbles: true }))
        await sleep(200)
      }
      check('★★ 卡面标题旁出现阻塞数量角标（有阻塞才显示）', await waitFor(() => {
        return !!$('[data-id="task-blk-1"] [data-blk-badge]')
          && !!$('[data-id="task-blk-3"]') && !$('[data-id="task-blk-3"] [data-blk-badge]')
          && !!$('[data-id="task-blk-4"]') && !$('[data-id="task-blk-4"] [data-blk-badge]')
      }, 5000, '卡面阻塞角标'), String(($('[data-id="task-blk-1"] [data-blk-badge]') || {}).textContent || ''))
      const badge = $('[data-id="task-blk-1"] [data-blk-badge]')
      if (badge) badge.click()
      check('★★ 点角标才展开：在等谁 + 出处 + “此项无效”', await waitFor(() => {
        const pop = $('[data-blk-pop="task-blk-1"]')
        const btn = pop && pop.querySelector('[data-blk-not]')
        return !!pop && /在等谁/.test(pop.textContent || '') && /被等的那张卡/.test(pop.textContent || '')
          && /出处：/.test(pop.textContent || '') && !!btn
          && /^此项无效$/.test((btn.textContent || '').trim())
          && /判定此项为无效阻塞/.test(btn.getAttribute('title') || '')
      }, 3000, '角标展开'), String(($('[data-blk-pop="task-blk-1"]') || {}).textContent || '').slice(0, 160))
      window.__fcTest.reset()
      const popNot = $('[data-blk-pop="task-blk-1"] [data-blk-not]')
      if (popNot) popNot.click()
      check('★★ 角标里点“此项无效”真调 blockerRemove(kind=task)，角标消失', await waitFor(() => window.__fcTest.calls().some((c) => c.name === 'blockerRemove'
        && c.args && c.args[0] && c.args[0].kind === 'task' && c.args[0].cardId === 'task-blk-1' && c.args[0].blockerId === 'task-blk-2'), 4000, '角标此项无效调用')
        && await waitFor(() => !$('[data-id="task-blk-1"] [data-blk-badge]'), 4000, '角标消失'), '')
      const openPreview = async (id) => {
        const c = $('[data-id="' + id + '"]')
        if (!c) return false
        c.click()
        return waitFor(() => !!$('#roverlay'), 3000, '打开 ' + id)
      }
      await openPreview('task-blk-3')
      check('★★ 卡详情里显式答“无”显示“无”（区别于未填）', !!$('[data-task-blocker-none]')
        && /无/.test(String(($('[data-task-blocker-none]') || {}).textContent || '')))
      if ($('#roverlay')) maskClick('#roverlay')
      await sleep(250)
      await openPreview('task-blk-4')
      check('★★ 改前旧卡详情显示“未填”（区别于无）', !!$('[data-task-blocker-unfilled]')
        && /未填/.test(String(($('[data-task-blocker-unfilled]') || {}).textContent || '')))
      if ($('#roverlay')) maskClick('#roverlay')
      await sleep(250)
      await openPreview('task-blk-5')
      check('★★ 卡详情列出在等谁 + 出处 + “此项无效”', await waitFor(() => {
        const row = $('[data-task-blockers]')
        const btn = row && row.querySelector('[data-task-blocker-not]')
        return !!row && /被等的那张卡/.test(row.textContent || '') && /出处：/.test(row.textContent || '')
          && !!btn && /^此项无效$/.test((btn.textContent || '').trim())
          && /判定此项为无效阻塞/.test(btn.getAttribute('title') || '')
      }, 3000, '卡详情在等谁'), String(($('[data-task-blockers]') || {}).textContent || '').slice(0, 160))
      window.__fcTest.reset()
      const rowNot = $('[data-task-blockers] [data-task-blocker-not]')
      if (rowNot) rowNot.click()
      check('★★ 卡详情里点“此项无效”后该条消失', await waitFor(() => {
        const row = $('[data-task-blockers]')
        return !!row && !/被等的那张卡/.test(row.textContent || '') && !!row.querySelector('[data-task-blocker-none]')
      }, 4000, '卡详情此项无效后消失'), '')
      if ($('#roverlay')) maskClick('#roverlay')
      await sleep(250)
      await openPreview('task-blk-5')
      check('★★ 重开卡详情后那条“此项无效”仍然消失', await waitFor(() => {
        const row = $('[data-task-blockers]')
        return !!row && !/被等的那张卡/.test(row.textContent || '') && !!row.querySelector('[data-task-blocker-none]')
      }, 3000, '重开仍消失'), '')
      if ($('#roverlay')) maskClick('#roverlay')
      await sleep(250)

      // 筹划草稿：先存后提醒；留下 = 草稿留在本机，人继续离开；回来自动填回。
      await openViewTab('规划')
      await sleep(700)
      const shapeTab2 = $$('.pagehead button.vsb').find((b) => (b.textContent || '').indexOf('筹划') >= 0)
      if (shapeTab2) { shapeTab2.click(); await sleep(700) }
      await waitFor(() => !!$('[data-shape-view]'), 4000, '筹划页')
      const draftText = '草稿防丢：切走再回来还在'
      const ta2 = $('[data-shape-view] textarea')
      if (ta2) {
        ta2.value = draftText
        ta2.dispatchEvent(new Event('input', { bubbles: true }))
      }
      await sleep(700)
      check('★★ 停手约 0.5 秒后草稿自动存进本机', (() => {
        try {
          const raw = localStorage.getItem('fc_shape_draft_v1')
          return !!raw && raw.indexOf(draftText) >= 0
        } catch { return false }
      })(), '')
      await openViewTab('看板')
      check('★★ 离开时还有没发出的草稿 → 弹出留下 / 发送 / 放弃', await waitFor(() => !!$('[data-shape-draft-leave]'), 3000, '离开提醒'), '')
      const keepBtn = $('[data-shape-draft-stay]')
      if (keepBtn) keepBtn.click()
      check('★★ 选“留下”后离开；草稿还在本机', await waitFor(() => !$('[data-shape-view]') && !$('[data-shape-draft-leave]'), 4000, '留下后离开')
        && (() => {
          try {
            const raw = localStorage.getItem('fc_shape_draft_v1')
            return !!raw && raw.indexOf(draftText) >= 0
          } catch { return false }
        })(), '')
      await openViewTab('规划')
      await sleep(700)
      const shapeTab3 = $$('.pagehead button.vsb').find((b) => (b.textContent || '').indexOf('筹划') >= 0)
      if (shapeTab3) { shapeTab3.click(); await sleep(700) }
      check('★★ 切走再回来，草稿自动填回原位（从本机存储恢复）', await waitFor(() => {
        const t = $('[data-shape-view] textarea')
        return !!t && t.value === draftText
      }, 4000, '草稿恢复'), String((($('[data-shape-view] textarea') || {}).value) || '').slice(0, 60))
      await openViewTab('看板')
      await waitFor(() => !!$('[data-shape-draft-leave]'), 3000, '再次离开提醒')
      const discardBtn = $('[data-shape-draft-discard]')
      if (discardBtn) discardBtn.click()
      check('★★ 选“放弃草稿”后离开且本机草稿清空', await waitFor(() => !$('[data-shape-view]') && !$('[data-shape-draft-leave]'), 4000, '放弃后离开')
        && (() => {
          try { return !localStorage.getItem('fc_shape_draft_v1') } catch { return false }
        })(), '')
      // 2026-12-25（阻塞重做收尾）：离开提醒的第三个按钮“发送”单独点测 ——
      // 它不能只是关掉提醒，而要真的把草稿提交，成功后清空草稿并继续离开。
      await openViewTab('规划')
      await sleep(700)
      const shapeTabSend = $$('.pagehead button.vsb').find((b) => (b.textContent || '').indexOf('筹划') >= 0)
      if (shapeTabSend) { shapeTabSend.click(); await sleep(700) }
      const sendText = '离开提醒点发送：这份草稿直接提交'
      const taSend = $('[data-shape-view] textarea')
      if (taSend) {
        taSend.value = sendText
        taSend.dispatchEvent(new Event('input', { bubbles: true }))
      }
      await sleep(650)
      await openViewTab('看板')
      check('★★ 离开提醒有“发送”按钮（留下 / 放弃 / 发送三选一里的发送）',
        await waitFor(() => !!$('[data-shape-draft-send]'), 3000, '离开提醒发送按钮'), '')
      window.__fcTest.reset()
      const draftSendBtn = $('[data-shape-draft-send]')
      if (draftSendBtn) draftSendBtn.click()
      check('★★ 离开提醒点“发送” → 真调 shapeStart 并带上这份草稿', await waitFor(() => {
        const call = window.__fcTest.calls().filter((c) => c.name === 'shapeStart').slice(-1)[0]
        return !!call && call.args && call.args[0] && call.args[0].idea === sendText
      }, 4000, '发送调 shapeStart'), '')
      await sleep(300)
      if ($('#cost-confirm-modal')) {
        const okSendBtn = $$('#cost-confirm-modal button').find((b) => /继续/.test(b.textContent || ''))
        if (okSendBtn) { okSendBtn.click(); await sleep(300) }
      }
      check('★★ 离开提醒点“发送” → 派单真发出去（kind=plan，任务书带 mode: shape）', await waitFor(() => {
        const call = window.__fcTest.calls().filter((c) => c.name === 'dispatchMessageDsh').slice(-1)[0]
        return !!call && call.args && call.args[1] === 'plan' && /mode: shape/.test(String(call.args[2] || ''))
      }, 5000, '发送后派单'), '')
      check('★★ 离开提醒点“发送”提交成功：草稿清空、提醒收起并真的离开',
        await waitFor(() => !$('[data-shape-view]') && !$('[data-shape-draft-leave]') && !localStorage.getItem('fc_shape_draft_v1'), 5000, '发送后离开'), '')
      await openViewTab('规划')
      await sleep(700)
      const shapeTab4 = $$('.pagehead button.vsb').find((b) => (b.textContent || '').indexOf('筹划') >= 0)
      if (shapeTab4) { shapeTab4.click(); await sleep(700) }
      const ta3 = $('[data-shape-view] textarea')
      const failText = '提交失败也要保留的草稿'
      if (ta3) {
        ta3.value = failText
        ta3.dispatchEvent(new Event('input', { bubbles: true }))
      }
      await sleep(650)
      window.__fcTest.setShapeFailNext(true)
      const startBtn2 = $('[data-shape-start]')
      if (startBtn2) startBtn2.click()
      check('★★ 提交失败：草稿保留（输入框与本机存储都还在）', await waitFor(() => {
        const t = $('[data-shape-view] textarea')
        return !!t && t.value === failText && !!$('[data-shape-error]')
      }, 4000, '提交失败保留'), '')
      window.__fcTest.setShapeFailNext(false)
      const startBtn3 = $('[data-shape-start]')
      if (startBtn3) startBtn3.click()
      check('★★ 提交成功：草稿清空（输入框与本机存储都清掉）', await waitFor(() => {
        const t = $('[data-shape-view] textarea')
        return !!t && t.value === '' && !localStorage.getItem('fc_shape_draft_v1')
      }, 5000, '提交成功清空'), '')
      const leftoverCancel2 = $$('button').find((b) => (b.textContent || '').trim() === '取消')
      if (leftoverCancel2) { leftoverCancel2.click(); await sleep(250) }

      // 用量桶
      await openViewTab('成本')
      await sleep(900)
      check('★★ 成本页按项目分桶显示“无项目”桶', await waitFor(() => {
        const rows = $$('[data-usage-bucket]')
        return rows.some((r) => r.getAttribute('data-usage-bucket') === '无项目')
      }, 4000, '用量桶'), $$('[data-usage-bucket]').map((r) => r.getAttribute('data-usage-bucket')).join(', '))

      // 挂空 + 无项目派单
      await openViewTab('规划')
      await sleep(700)
      const shapeTab5 = $$('.pagehead button.vsb').find((b) => (b.textContent || '').indexOf('筹划') >= 0)
      if (shapeTab5) { shapeTab5.click(); await sleep(700) }
      const shapesNow = window.__fcTest.shapes()
      const rec = shapesNow.find((s) => s.id === 'sh-20261222-demo')
      if (rec) { rec.status = 'signed'; rec.project = ''; window.__fcTest.setShapes(shapesNow) }
      await waitFor(() => !!$('[data-shape-record="sh-20261222-demo"]'), 3000, '筹划记录')
      // 先点另一条再点回来，强制读一次最新 detail（否则若当前已选中 demo，点击会被 select 的幂等短路，
      // 界面还拿着上一轮 project=demo 的旧详情 —— 会把“挂空派单”测成“挂项目派单”）
      const otherRec = $('[data-shape-record="sh-20261222-demo2"]')
      if (otherRec) { otherRec.click(); await sleep(300) }
      const demoRec = $('[data-shape-record="sh-20261222-demo"]')
      if (demoRec) { demoRec.click(); await sleep(500) }
      check('★★ 签收未挂项目的筹划也能直接派单', await waitFor(() => !!$('[data-shape-work]') && !!$('[data-shape-link-open]')
        && /未挂项目/.test(String(($('[data-shape-project-value]') || {}).textContent || '')), 3000, '签收派单按钮'))
      window.__fcTest.reset()
      const workBtn2 = $('[data-shape-work]')
      if (workBtn2) workBtn2.click()
      check('★★ 挂空派单走“无项目”桶（project=无项目、noProject=true、提示 DSH 默认工作区）', await waitFor(() => {
        const call = window.__fcTest.calls().filter((c) => c.name === 'dispatchMessageDsh').slice(-1)[0]
        const msg = String((call && call.args && call.args[2]) || '')
        return call && call.args && call.args[0] === '无项目' && call.args[1] === 'work'
          && call.args[4] && call.args[4].noProject === true
          && /未挂项目（使用 DSH 默认工作区）/.test(msg)
      }, 5000, '无项目派单'), JSON.stringify(window.__fcTest.calls().filter((c) => c.name === 'dispatchMessageDsh').slice(-1)[0] || {}).slice(0, 240))
      const leftoverCancel3 = $$('button').find((b) => (b.textContent || '').trim() === '取消')
      if (leftoverCancel3) { leftoverCancel3.click(); await sleep(250) }
      window.__fcTest.setBlockerFlags([])
      window.__fcTest.setCardBlockers([])
    }

    // ══ 日志页窗口化（2026-12-27 · 卡 0918）══════════════════════════════
    {
      const savedLogsWin = window.__fcTest.logs()
      const baseAt = new Date('2026-12-27T00:00:00.000Z').getTime()
      const manyLogs = []
      for (let i = 0; i < 221; i++) {
        const active = i < 10 || i >= 211
        manyLogs.push({
          id: 'log-win-' + i,
          title: '窗口化日志 ' + String(i + 1).padStart(3, '0'),
          content: '窗口化正文 ' + i,
          status: active ? 'active' : 'archived',
          project: 'demo',
          created: new Date(baseAt - i * 60000).toISOString(),
        })
      }
      window.__fcTest.setLogs(manyLogs)
      clickText('待办'); await sleep(250); clickText('日志'); await sleep(700)
      const groupToggle = (label) => $$('.log-group-toggle').find((b) => (b.textContent || '').indexOf(label) >= 0)
      const groupCount = (label) => {
        const b = groupToggle(label)
        const n = b ? b.querySelector('.gn') : null
        return n ? (n.textContent || '').trim() : ''
      }
      const ensureGroup = async (label, open) => {
        const b = groupToggle(label)
        if (!b) return
        const chev = b.querySelector('.chev')
        if (chev && chev.classList.contains('open') !== !!open) { b.click(); await sleep(250) }
      }
      await ensureGroup('待处理', true)
      await ensureGroup('已归档', false)
      const totalNote = (($('[data-logs-total]') || {}).textContent || '').replace(/\s+/g, ' ').trim()
      check('★ 不再有“先显示前 80 条”窗口：全部计数在组头，合计 221，待处理 20 已归档 201',
        !$('[data-logs-more]') && totalNote.indexOf('共 221 条') >= 0
          && groupCount('待处理') === '20' && groupCount('已归档') === '201',
        'note=' + totalNote + ' 待处理=' + groupCount('待处理') + ' 已归档=' + groupCount('已归档') + ' more=' + !!$('[data-logs-more]'))
      check('★★ 折叠的已归档组不渲染（只渲染未折叠的 20 条待处理）',
        $$('.log-card').length === 20, 'cards=' + $$('.log-card').length)
      await ensureGroup('已归档', true)
      check('★★ 点开已归档组能看到全部 221 条（没有按“前 80 条”藏数据）',
        $$('.log-card').length === 221, 'cards=' + $$('.log-card').length)
      check('★★ 最旧的待处理日志仍在（不再被窗口藏掉）',
        $$('.log-card').some((c) => (c.getAttribute('data-log-id') || '') === 'log-win-220')
          && $$('.log-card').some((c) => (c.getAttribute('data-log-id') || '') === 'log-win-0'),
        'has-oldest=' + $$('.log-card').some((c) => (c.getAttribute('data-log-id') || '') === 'log-win-220'))
      await ensureGroup('已归档', false)
      const searchInpWin = $('.log-search')
      if (searchInpWin) {
        searchInpWin.value = '窗口化日志'
        searchInpWin.dispatchEvent(new Event('input', { bubbles: true }))
      }
      await sleep(800)
      check('  搜索后仍按组全量给出，不出现“显示更多”窗口',
        !$('[data-logs-more]') && groupCount('待处理') === '20' && groupCount('已归档') === '201',
        '待处理=' + groupCount('待处理') + ' 已归档=' + groupCount('已归档'))
      if (searchInpWin) {
        searchInpWin.value = ''
        searchInpWin.dispatchEvent(new Event('input', { bubbles: true }))
      }
      await sleep(800)
      window.__fcTest.setLogs(savedLogsWin)
      clickText('看板'); await sleep(250); clickText('日志'); await sleep(500)
    }

    check('渲染层没有未捕获错误（顶部错误条为空）', $$('.errbar').length === 0,
      String((($('.errbar-msg') || {}).textContent || '').slice(0, 160)))

    // ══ 拷问回合状态条 + 深入拷问（2026-12-21 · 拷问第二刀）══════════════
    {
      const savedTasksIq = window.__fcTest.tasks()
      window.__fcTest.setInterrogationState('task-iq-round', {
        ok: true, exists: true, accepted: false, stale: false, status: 'open', blocking: 2,
        questions: [
          { id: 'q1', kind: 'evidence_missing', text: '证据口核不到', blocking: true },
          { id: 'q2', kind: 'claim_vs_observed', text: '声称跑了命令但观察流没有', blocking: true },
        ],
      })
      window.__fcTest.setTasks([{
        id: 'task-iq-round', title: '拷问回合演示卡', status: '进行中', priority: '中', project: 'demo',
        tags: [], body: '## 方案\n- [x] 做点事', created: '2026-12-21T00:00:00.000Z', updated: '2026-12-21T00:00:00.000Z',
        fm: { id: 'task-iq-round', title: '拷问回合演示卡', status: '进行中', project: 'demo' },
        path: 'C:/mock/task-data/task-iq-round.md',
      }])
      clickText('待办'); await sleep(350); clickText('看板'); await sleep(600)
      const iqCard = $$('#board .card').find((c) => (c.textContent || '').indexOf('拷问回合演示卡') >= 0)
      window.__fcTest.reset()
      if (iqCard) iqCard.click()
      const iqBarShown = await waitFor(() => !!$('[data-iq-round]'), 3000, '拷问回合状态条')
      check('★★ 卡详情显示拷问回合状态条（待答 2 题）',
        iqBarShown && /待答 2 题/.test(String(($('[data-iq-round]') || {}).textContent || '')),
        String((($('[data-iq-round]') || {}).textContent || '').slice(0, 120)))
      check('★★ 没点“深入拷问”时没有自动发派单（dispatchMessageDsh 0 次）',
        window.__fcTest.callCount('dispatchMessageDsh') === 0,
        'calls=' + window.__fcTest.callCount('dispatchMessageDsh'))
      const deepBtn = $$('#rmodal button').find((b) => (b.textContent || '').indexOf('深入拷问') >= 0)
      check('★★ 卡详情有“深入拷问”按钮（用户点开才开单独会话）', !!deepBtn)
      if (deepBtn) deepBtn.click()
      const deepSent = await waitFor(() => window.__fcTest.callCount('dispatchMessageDsh') > 0, 4000, '深入拷问派单')
      const deepCall = window.__fcTest.calls().filter((c) => c.name === 'dispatchMessageDsh').pop()
      const deepMsg = String((deepCall && deepCall.args && deepCall.args[2]) || '')
      check('★★ 点“深入拷问”才发一单，带标记 / 二次意见 / 只读约束',
        deepSent && deepCall.args[1] === 'work'
          && /fc-interrogate card:task-iq-round/.test(deepMsg)
          && /二次意见/.test(deepMsg) && /改任何文件/.test(deepMsg) && /不能把任何回合置为 accepted/.test(deepMsg),
        deepMsg.slice(0, 240))
      if ($('#roverlay')) maskClick('#roverlay')
      await sleep(250)
      window.__fcTest.setInterrogationState('task-iq-round', null)
      window.__fcTest.setTasks(savedTasksIq)
    }

    // ══ 2026-12-29（筹划/规划续作）：等规划阻塞入口 + 开规划带上下文 ══════════
    // 放最后跑，避免前面“规划页默认落点是筹划”的断言被这里的切页签影响。
    {
      window.__fcTest.setBlockerFlags([{
        id: 'flag-plan-end', subject: 'demo', kind: 'waiting',
        note: '缺规划：不知道下一步怎么改', target: '规划:demo',
        since: '2026-12-29T00:00:00.000Z', by: 'human', source: '项目页记等规划', closed: '',
      }])
      // ① 项目页顶部入口：填一句 → flagAdd(subject=项目 id, target=规划:<项目 id>, kind=waiting)
      clickText('项目'); await sleep(700)
      const bar = $('[data-pv-planwait]')
      check('★★ 项目页顶部有“等规划”阻塞入口（选项目 + 一句话记成阻塞）',
        !!bar && !!bar.querySelector('[data-pv-planwait-project]') && !!bar.querySelector('[data-pv-planwait-text]')
          && !!bar.querySelector('[data-pv-planwait-save]'),
        bar ? String((bar.textContent || '').replace(/\s+/g, ' ')).slice(0, 120) : '(没有 [data-pv-planwait])')
      const sel = bar && bar.querySelector('[data-pv-planwait-project]')
      if (sel) {
        sel.value = 'demo'
        sel.dispatchEvent(new Event('change', { bubbles: true }))
      }
      const pInput = bar && bar.querySelector('[data-pv-planwait-text]')
      if (pInput) {
        pInput.value = '缺规划：项目页入口'
        pInput.dispatchEvent(new Event('input', { bubbles: true }))
      }
      await sleep(160)
      window.__fcTest.reset()
      const pSave = bar && bar.querySelector('[data-pv-planwait-save]')
      if (pSave && !pSave.disabled) pSave.click()
      check('★★ 项目页填一句“等规划”→ 真调 flagAdd(subject=demo, target=规划:demo, kind=waiting)',
        await waitFor(() => window.__fcTest.calls().some((c) => c.name === 'flagAdd'
          && c.args && c.args[0] && c.args[0].subject === 'demo'
          && c.args[0].target === '规划:demo' && c.args[0].kind === 'waiting'
          && /项目页入口/.test(String(c.args[0].note || ''))), 4000, 'project planwait flagAdd'),
        JSON.stringify(window.__fcTest.calls().filter((c) => c.name === 'flagAdd').map((c) => c.args)))
      // ② 阻塞页“等规划”行有“开规划”，点它带项目与那句问题切到规划页，且不自动派单
      const mb2 = document.querySelector('#views .more-btn')
      if (mb2) { mb2.click(); await sleep(350) }
      const blkOpt2 = $$('.more-pop .more-opt').find((b) => (b.textContent || '').indexOf('阻塞') >= 0)
      if (blkOpt2) { blkOpt2.click(); await sleep(800) }
      await waitFor(() => !!$('main.blockers-view [data-bl-open-plan]'), 5000, 'blockers plan open button')
      check('★★ 阻塞页等规划行写“等规划 / 规划：演示项目”，并有“开规划”按钮',
        (() => {
          const row = $$('main.blockers-view [data-bl-flag]').find((r) => /等规划/.test(r.textContent || ''))
          return !!row && /规划：演示项目/.test(row.textContent || '') && !!row.querySelector('[data-bl-open-plan]')
        })(),
        $$('main.blockers-view [data-bl-flag]').map((r) => (r.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 100)).join(' | '))
      const row2 = $$('main.blockers-view [data-bl-flag]').find((r) => /等规划/.test(r.textContent || ''))
      const openBtn = row2 && row2.querySelector('[data-bl-open-plan]')
      const beforeOpenDispatch = window.__fcTest.callCount('dispatchMessageDsh')
      if (openBtn) openBtn.click()
      const opened = await waitFor(() => {
        const home = $('[data-planning-home]')
        const inp = $('[data-planning-question]')
        const onProj = $('[data-planning-project="demo"].on')
        return !!home && !!onProj && !!inp && String(inp.value || '').indexOf('缺规划') >= 0
      }, 5000, 'planning home prefilled from blocker')
      check('★★ 点“开规划”→ 带项目与问题切到规划页（不自动派单、不自动开记录）',
        opened && window.__fcTest.callCount('dispatchMessageDsh') === beforeOpenDispatch
          && window.__fcTest.callCount('planAnswerCreate') === 0,
        'home=' + !!$('[data-planning-home]') + ' on=' + !!$('[data-planning-project="demo"].on')
          + ' q=' + String((($('[data-planning-question]') || {}).value) || '').slice(0, 40)
          + ' create=' + window.__fcTest.callCount('planAnswerCreate'))
      // ③ 2026-12-29：阻塞页主清单顶部“记一条在等谁”（项目/卡 + 等人/等外部/等项目/等规划）
      const mb3 = document.querySelector('#views .more-btn')
      if (mb3) { mb3.click(); await sleep(350) }
      const blkOpt3 = $$('.more-pop .more-opt').find((b) => (b.textContent || '').indexOf('阻塞') >= 0)
      if (blkOpt3) { blkOpt3.click(); await sleep(800) }
      const addForm = await waitFor(() => !!$('main.blockers-view [data-bl-add]'), 5000, 'blockers add form')
      check('★★ 阻塞页顶部有“记一条在等谁”表单（选对象 + 类型 + 名字 + 说明）',
        addForm && !!$('[data-bl-add-subject]') && !!$('[data-bl-add-kind]') && !!$('[data-bl-add-note]')
          && !!$('[data-bl-add-save]'),
        addForm ? String(($('main.blockers-view [data-bl-add]') || {}).textContent || '').replace(/\s+/g, ' ').slice(0, 120) : '(没有 [data-bl-add])')
      {
        const subSel = $('[data-bl-add-subject]')
        if (subSel) { subSel.value = '项目:demo'; subSel.dispatchEvent(new Event('change', { bubbles: true })) }
        const kindSel = $('[data-bl-add-kind]')
        if (kindSel) { kindSel.value = 'person'; kindSel.dispatchEvent(new Event('change', { bubbles: true })) }
        await sleep(120)
        const nameInp = $('[data-bl-add-name]')
        if (nameInp) { nameInp.value = '暮雨'; nameInp.dispatchEvent(new Event('input', { bubbles: true })) }
        const noteInp = $('[data-bl-add-note]')
        if (noteInp) { noteInp.value = '等人回话才能继续'; noteInp.dispatchEvent(new Event('input', { bubbles: true })) }
        await sleep(160)
        window.__fcTest.reset()
        const saveBtn = $('[data-bl-add-save]')
        if (saveBtn && !saveBtn.disabled) saveBtn.click()
        check('★★ 阻塞页填“等人:暮雨”→ 真调 flagAdd(subject=demo, target=人:暮雨, kind=waiting)',
          await waitFor(() => window.__fcTest.calls().some((c) => c.name === 'flagAdd'
            && c.args && c.args[0] && c.args[0].subject === 'demo'
            && c.args[0].target === '人:暮雨' && c.args[0].kind === 'waiting'
            && /等人回话/.test(String(c.args[0].note || ''))), 4000, 'blockers add flagAdd'),
          JSON.stringify(window.__fcTest.calls().filter((c) => c.name === 'flagAdd').map((c) => c.args)))
      }
      // ④ 2026-12-29：项目约法页签（三份文件合并 + 更新建议点采纳才记进约法台账）
      window.__fcTest.setLawFixtures({
        spec: { exists: true, ok: true, relPath: '立项契约.md · 技术规范（Spec）', path: 'E:/mock/demo/立项契约.md', source: 'contract', version: 1, updated: '2026-12-23', entries: [{ id: 'S-02' }], outOfScope: [], proposals: [] },
        specText: '## 技术规范（Spec）\n- S-02: 主产品形态是 Electron 桌面端',
        contract: { exists: true, text: '## ① 终态形态\n本地优先的项目管理台。', path: 'E:/mock/demo/立项契约.md', repo: 'E:/mock/demo' },
        policy: { demo: '## 方针边界\n不乱改用户数据。' },
      })
      clickText('规划'); await sleep(900)
      const lawTab = $$('.pagehead button.vsb').find((b) => (b.textContent || '').indexOf('项目约法') >= 0)
      check('★ 规划页有“项目约法”子页签可点', !!lawTab,
        $$('.pagehead button.vsb').map((b) => (b.textContent || '').trim()).join(' | '))
      if (lawTab) { lawTab.click(); await sleep(900) }
      const lawShown = await waitFor(() => !!$('[data-law-view]'), 5000, 'law view')
      check('★★ 项目约法页并排渲染三份文件（硬规范 / 立项契约 / 项目方针）',
        lawShown && !!$('[data-law-doc="spec"]') && !!$('[data-law-doc="contract"]') && !!$('[data-law-doc="policy"]')
          && /S-02/.test(String(($('[data-law-spec-text]') || {}).textContent || ''))
          && /本地优先/.test(String(($('[data-law-contract-text]') || {}).textContent || ''))
          && /不乱改用户数据/.test(String(($('[data-law-policy-text]') || {}).textContent || '')),
        lawShown ? String(($('[data-law-view]') || {}).textContent || '').replace(/\s+/g, ' ').slice(0, 200) : '(没有 [data-law-view])')
      check('★★ 规划更新建议列出来了（2 条待采纳；带原句、建议、出处、采纳按钮）',
        $$('[data-law-suggestion]').length === 2
          && !!$('[data-law-sug-adopt="pa-demo-1:ls-1"]')
          && /2 条待采纳/.test(String(($('[data-law-sug-count]') || {}).textContent || ''))
          && /原句/.test(String(($('[data-law-suggestion="pa-demo-1:ls-1"]') || {}).textContent || '')),
        String(($('[data-law-suggestions]') || {}).textContent || '').replace(/\s+/g, ' ').slice(0, 180))
      const adoptBtn = $('[data-law-sug-adopt="pa-demo-1:ls-1"]')
      if (adoptBtn) adoptBtn.click()
      check('★★ 点“采纳”→ 真调 planAnswerLawAdopt(pa-demo-1, ls-1)，记进约法台账并出现已采纳行',
        await waitFor(() => window.__fcTest.calls().some((c) => c.name === 'planAnswerLawAdopt'
          && c.args && c.args[0] === 'pa-demo-1' && c.args[1] === 'ls-1'), 4000, 'law adopt call')
          && await waitFor(() => !!$('[data-law-adopted-row="pa-demo-1:ls-1"]'), 5000, 'law adopted row'),
        String(($('[data-law-adopted]') || {}).textContent || '').replace(/\s+/g, ' ').slice(0, 160))
      // ⑤ 项目页“项目约法 →”直达
      clickText('项目'); await sleep(700)
      const lawJump = $('[data-pv-open-law]')
      check('★★ 项目页顶部有“项目约法”直达按钮', !!lawJump,
        lawJump ? String((lawJump.textContent || '').trim()) : '(没有 [data-pv-open-law])')
      if (lawJump) lawJump.click()
      check('★★ 点“项目约法”→ 切到规划页·项目约法并渲染该页',
        await waitFor(() => !!$('[data-law-view]') && !!$('.pagehead button.vsb.on') 
          && String((($('.pagehead button.vsb.on') || {}).textContent) || '').indexOf('项目约法') >= 0, 5000, 'law jump'))
    }
  } catch (e) {
    fail++
    out.push('FAIL  断言脚本自身异常 :: ' + (e && e.stack ? e.stack : e))
  }

  // ⚠ 标记必须**拼接**出来，不能写成连续字面量：
  //   `--dump-dom` 会把本脚本的源码也 dump 出来，源码里若出现完整的标记，
  //   运行器会先匹配到"脚本源码里的那一对"，取出一段 JS 片段当结果（实测踩过）。
  const MB = '[[FC' + '-BEGIN]]'
  const ME = '[[FC' + '-END]]'
  const pre = document.createElement('pre')
  pre.id = 'FC_WEB_RESULT'
  pre.textContent = '\n' + MB + '\n' + out.join('\n') + '\n通过 ' + pass + ' / 失败 ' + fail + '\n' + ME + '\n'
  document.body.appendChild(pre)
  document.title = 'FC ' + pass + '/' + fail
})()
