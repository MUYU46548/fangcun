/**
 * 界面体检（逐视图几何）—— 2026-12-31 · 卡 1231（界面体检重叠/溢出/无样式类名已修-16 处）
 *
 * 由 `scripts/test/e2e-renderer-web.cjs --ui-health` 注入无头浏览器，跑在真实渲染层上。
 * 只报“看起来像界面坏了”的三类，判据固定：
 *   ① 重叠：同一父容器里的可见按钮 / 卡片 / 行（都有文字）矩形相交 >2px；
 *   ② 溢出：单行文字被裁（overflow hidden/clip + scrollWidth > clientWidth+2，且没有用省略号）；
 *   ③ 错位：同一父容器同一行上的按钮高度差 >2px。
 * 允许清单（不尽量放过）：position:absolute/fixed/sticky 的浮层 / 角标 / toast、右键菜单、
 * 撤销条（它们叠在页面上是设计），以及 `data-ui-health-ignore` 的显式块。
 * 含反例自测：绝对定位浮层重叠 → 必须被允许清单放过；普通流内重叠按钮 → 必须被抓住。
 */
;(async () => {
  const out = []
  let pass = 0
  let fail = 0
  const check = (name, cond, detail) => {
    if (cond) { pass++; out.push('PASS  ' + name) }
    else { fail++; out.push('FAIL  ' + name + (detail ? '  → ' + detail : '')) }
    document.title = 'FC health ' + pass + '/' + fail + ' · ' + String(name).replace(/\s+/g, ' ').slice(0, 32)
  }
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
  const $ = (s) => document.querySelector(s)
  const $$ = (s) => Array.prototype.slice.call(document.querySelectorAll(s))
  const visible = (el) => {
    if (!el || !el.isConnected) return false
    const r = el.getBoundingClientRect()
    if (r.width <= 0 || r.height <= 0) return false
    const cs = getComputedStyle(el)
    if (cs.visibility === 'hidden' || cs.display === 'none') return false
    if (Number(cs.opacity) <= 0.05) return false
    return true
  }
  const hasText = (el) => String(el.textContent || '').replace(/\s+/g, '').length > 0
  const FLOAT = new Set(['absolute', 'fixed', 'sticky'])
  const IGNORE_SEL = '#undo-bar, #undo-hist, .ctx-other, .ctx-backdrop, [data-ui-health-ignore]'
  const isAllowedFloat = (el) => {
    if (FLOAT.has(getComputedStyle(el).position)) return true
    if (el.closest && el.closest(IGNORE_SEL)) return true
    return false
  }
  const ROW_SEL = 'button, a, [role="button"], [role="tab"], .card, .log-card, .todo-row, .pm-item, .tile, .brow, .qn-deck'
  const TEXT_SEL = '#bar *, #views *, .pagehead *, button, .card *, .log-card *, .brow *, .tile *, .todo-row *, .pm-item *'
  const intersect = (a, b) => {
    const w = Math.min(a.right, b.right) - Math.max(a.left, b.left)
    const h = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top)
    return w > 2 && h > 2
  }
  /** 体检一个 scope；返回 failures 数组（每条 { kind, detail }） */
  const auditScope = (scope) => {
    const fails = []
    const rows = Array.from(scope.querySelectorAll(ROW_SEL)).filter((el) => visible(el) && hasText(el))
    // ① 重叠（同父容器）
    const byParent = new Map()
    for (const el of rows) {
      if (isAllowedFloat(el)) continue
      const p = el.parentElement
      if (!p) continue
      if (!byParent.has(p)) byParent.set(p, [])
      byParent.get(p).push(el)
    }
    for (const [p, list] of byParent) {
      for (let i = 0; i < list.length; i += 1) {
        for (let j = i + 1; j < list.length; j += 1) {
          const a = list[i]; const b = list[j]
          const ra = a.getBoundingClientRect(); const rb = b.getBoundingClientRect()
          if (intersect(ra, rb)) {
            fails.push({ kind: '重叠', detail: (a.tagName + '.' + (a.className || '')).slice(0, 50) + ' × ' + (b.tagName + '.' + (b.className || '')).slice(0, 50) + ' @' + (p.className || p.tagName || '').slice(0, 40) })
          }
        }
      }
    }
    // ② 溢出（文字被裁且没有省略号）
    for (const el of Array.from(scope.querySelectorAll(TEXT_SEL))) {
      if (!visible(el) || !hasText(el) || isAllowedFloat(el)) continue
      const cs = getComputedStyle(el)
      if (cs.overflowX !== 'hidden' && cs.overflowX !== 'clip') continue
      if (cs.textOverflow === 'ellipsis') continue
      if (el.scrollWidth > el.clientWidth + 2 && el.clientWidth > 0) {
        fails.push({ kind: '溢出', detail: (el.tagName + '.' + (el.className || '')).slice(0, 60) + ' w=' + el.clientWidth + ' scroll=' + el.scrollWidth + ' “' + String(el.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 40) + '”' })
      }
    }
    // ③ 错位（同父同行按钮高度不一致）
    const btnsByParent = new Map()
    for (const el of Array.from(scope.querySelectorAll('button')).filter((b) => visible(b) && hasText(b) && !isAllowedFloat(b))) {
      const p = el.parentElement
      if (!p) continue
      if (!btnsByParent.has(p)) btnsByParent.set(p, [])
      btnsByParent.get(p).push(el)
    }
    for (const [p, list] of btnsByParent) {
      for (let i = 0; i < list.length; i += 1) {
        for (let j = i + 1; j < list.length; j += 1) {
          const a = list[i]; const b = list[j]
          const ra = a.getBoundingClientRect(); const rb = b.getBoundingClientRect()
          if (Math.abs(ra.top - rb.top) <= 2 && Math.abs(ra.height - rb.height) > 2) {
            const ta = String(a.textContent || '').trim().slice(0, 16)
            const tb = String(b.textContent || '').trim().slice(0, 16)
            fails.push({ kind: '错位', detail: `“${ta}”(${Math.round(ra.height)}) vs “${tb}”(${Math.round(rb.height)}) @${(p.className || p.tagName || '').slice(0, 36)}` })
          }
        }
      }
    }
    return fails
  }
  const openViewTab = async (label) => {
    const direct = $$('#views .vbtn').find((e) => (e.textContent || '').trim().replace(/\s+/g, ' ') === label)
    if (direct) { direct.click(); await sleep(550); return true }
    const more = $('#views .more-btn')
    if (!more) return false
    more.click()
    await sleep(420)
    const opt = $$('.more-pop .more-opt').find((e) => (e.textContent || '').trim().indexOf(label) >= 0)
    if (!opt) return false
    opt.click()
    await sleep(650)
    return true
  }
  const VIEWS = ['看板', '成本', '待办', '想法', '记忆', '日志', '项目', '推荐执行', '阻塞', '规划', '日历', '归档', '回收站', '启动台', '决策', '接入', '插件', '服务']

  try {
    const mounted = await (async () => { for (let i = 0; i < 100; i += 1) { if ($('#bar')) return true; await sleep(60) } return false })()
    check('渲染层挂载成功（#bar 出现）', mounted)
    await sleep(800)
    // 反例自测：绝对定位的浮层重叠 → 允许清单放过；普通流内重叠按钮 → 必须被抓住
    {
      const absBox = document.createElement('div')
      absBox.id = 'ui-health-selftest-abs'
      absBox.style.cssText = 'position:fixed;left:-3000px;top:-3000px;width:200px;height:60px'
      const mkBtn = (txt, css) => { const b = document.createElement('button'); b.textContent = txt; b.style.cssText = css; return b }
      absBox.appendChild(mkBtn('浮层甲', 'position:absolute;left:0;top:0;width:80px;height:30px'))
      absBox.appendChild(mkBtn('浮层乙', 'position:absolute;left:20px;top:0;width:80px;height:30px'))
      const flowBox = document.createElement('div')
      flowBox.id = 'ui-health-selftest-flow'
      flowBox.style.cssText = 'position:fixed;left:-3000px;top:-3100px;width:200px;height:60px'
      flowBox.appendChild(mkBtn('按钮甲', 'display:inline-block;width:80px;height:30px'))
      flowBox.appendChild(mkBtn('按钮乙', 'display:inline-block;width:80px;height:30px;margin-left:-30px'))
      document.body.appendChild(absBox)
      document.body.appendChild(flowBox)
      const absFails = auditScope(absBox)
      const flowFails = auditScope(flowBox).filter((x) => x.kind === '重叠')
      check('反例：绝对定位浮层重叠被允许清单放过（不是一律放过，是显式列出）', absFails.length === 0,
        JSON.stringify(absFails.slice(0, 2)))
      check('反例：普通流内重叠按钮必须被抓到（审计真的会红）', flowFails.length >= 1,
        JSON.stringify(flowFails.slice(0, 2)))
      absBox.remove()
      flowBox.remove()
    }
    let visited = 0
    for (const label of VIEWS) {
      const ok = await openViewTab(label)
      if (!ok) { out.push('    （视图“' + label + '”不在顶栏 / 更多里，跳过）'); continue }
      visited += 1
      await sleep(500)
      // 等异步内容稳定（若有 loading 文案会很快消失）
      const fails = auditScope(document.body)
      const uniq = []
      const seen = new Set()
      for (const f of fails) { const k = f.kind + '|' + f.detail; if (!seen.has(k)) { seen.add(k); uniq.push(f) } }
      check('★ 视图“' + label + '”：无重叠 / 溢出 / 错位（' + uniq.length + ' 处）', uniq.length === 0,
        uniq.slice(0, 8).map((f) => f.kind + ': ' + f.detail).join(' | '))
    }
    check('体检覆盖的顶栏视图数量', visited >= 15, 'visited=' + visited)
  } catch (e) {
    fail++
    out.push('FAIL  界面体检脚本自身异常 :: ' + (e && e.stack ? e.stack : e))
  }
  const MB = '[[FC' + '-BEGIN]]'
  const ME = '[[FC' + '-END]]'
  const pre = document.createElement('pre')
  pre.id = 'FC_WEB_RESULT'
  pre.textContent = '\n' + MB + '\n' + out.join('\n') + '\n通过 ' + pass + ' / 失败 ' + fail + '\n' + ME + '\n'
  document.body.appendChild(pre)
  document.title = 'FC ' + pass + '/' + fail
})()
