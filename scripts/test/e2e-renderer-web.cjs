/**
 * 渲染层 DOM 断言（无头浏览器兜底）—— 2026-09-28
 *
 * 存在的理由（一句话）：**没跑过的断言等于没有。**
 * `e2e-renderer.cjs` 要有桌面会话（真 Electron + 真点击），本机/CI 只能 `RESULT SKIP`，
 * 于是每轮新增的渲染层断言都成了"写了但从没执行过"——2026-09-28 那个
 * `if (draggingId)`（ref 裸用当布尔，恒为真）就是这么漏到用户面前的。
 *
 * 本脚本换一条路：用系统自带的 Edge/Chrome **无头模式**，
 * 加载**同一份构建产物**（desktop/dist/renderer）与**同一个假 preload**
 * （desktop/test/renderer-preload.cjs，把 require('electron') 换成直接挂 window 的壳），
 * 把界面真渲染出来，跑 `desktop/test/renderer-web-assert.js` 里的 DOM 几何/样式断言。
 *
 * 覆盖范围刻意只放**纯前端呈现**（换个摆法、几何、计算样式）。
 * 真 IPC、真点击、真 bridge 序列化仍以 e2e-renderer / e2e-bridge-clone 为准。
 *
 * 用法：node scripts/test/e2e-renderer-web.cjs
 * 环境变量：FC_WEB_BROWSER=<浏览器 exe 路径>（不给就自动找 Edge / Chrome）
 * 退出码：断言失败 → 1；找不到浏览器 → 2（**显式失败**，不伪装成通过）。
 */
const fs = require('fs')
const os = require('os')
const path = require('path')
const { spawn } = require('child_process')

// 所有临时 profile 都登记在这张表里（2026-11-05）：watchdog 用 process.exit() 直接终止进程时，
// 下层函数的 finally 根本不会执行 —— 只有 'exit' 钩子能把它们带走，否则又是一份 482MB 漏在 Temp。
// 2026-11-22：profile 不再放 C 盘（%TEMP%），改放仓库同盘的 `.test-tmp/` ——
// 浏览器退出后句柄释放有延迟，exit 钩子删不掉时至少不撑 C 盘；下次跑测试由 sweep 清。
const TMP_BASE = path.join(path.resolve(__dirname, '..', '..'), '.test-tmp')
fs.mkdirSync(TMP_BASE, { recursive: true })
const PROFILES = new Set()
function mkProfile(prefix) {
  const d = fs.mkdtempSync(path.join(TMP_BASE, prefix))
  PROFILES.add(d)
  return d
}
process.on('exit', () => {
  for (const d of PROFILES) rmProfile(d)
})

const ROOT = path.resolve(__dirname, '..', '..')
const DESKTOP = path.join(ROOT, 'desktop')
const DIST = path.join(DESKTOP, 'dist', 'renderer')
const INDEX = path.join(DIST, 'index.html')
const PRELOAD = path.join(DESKTOP, 'test', 'renderer-preload.cjs')
// 2026-12-31（卡 1231 · 界面体检）：`--ui-health` 时换用逐视图几何体检脚本（同一套 harness / preload / 结果收口）。
const UI_HEALTH = process.argv.includes('--ui-health')
const ASSERT = path.join(DESKTOP, 'test', UI_HEALTH ? 'ui-health-assert.js' : 'renderer-web-assert.js')

const CANDIDATES = [
  process.env.FC_WEB_BROWSER,
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
  '/usr/bin/chromium-browser',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
].filter(Boolean)

function findBrowser() {
  for (const p of CANDIDATES) {
    try { if (fs.existsSync(p)) return p } catch { /* 忽略无权限路径 */ }
  }
  return null
}

/** 假 preload 的 require('electron') → 浏览器里直接挂 window 的壳（其余一字不改） */
function browserPreload() {
  const src = fs.readFileSync(PRELOAD, 'utf-8')
  const patched = src.replace(
    /const \{ contextBridge \} = require\('electron'\)/,
    'const contextBridge = { exposeInMainWorld: (k, v) => { window[k] = v } }'
  )
  if (patched === src) {
    console.error('FAIL  假 preload 的 contextBridge 引入方式变了，本脚本的替换规则已失效')
    process.exit(1)
  }
  // bundle 是 classic script 注入的，模块级 `const` 会污染全局 —— 整体包一层 IIFE
  return '(function () {\n' + patched + '\n})();\n'
}

/** 构建产物是**单块**（无顶层 import/export）→ 可以直接当 classic script 内联，
 *  绕开 file:// 下 ES module 的 CORS 限制（这条限制在无头浏览器里同样存在）。 */
/**
 * 常驻模式 + CDP：起一个**不退出**的实例，通过 DevTools 协议把页面 DOM 取回来。
 *
 * 为什么需要它：某些执行环境里，Chromium 的**一次性**模式（`--dump-dom` / `--screenshot`）
 * 进程启动后**立即退出、零产出**（exit 0、stderr 也空、连指定路径的截图文件都不生成），
 * 但**常驻**模式完全正常 —— 2026-10-10 本机实测：`--remote-debugging-port` 起的实例
 * 能正常渲染、`/json/version` 正常响应、`Runtime.evaluate` 能取到真实 DOM。
 * 所以这不是“无头浏览器不可用”，是“一次性模式的启动/退出通道被挡了”。
 * dump-dom 拿不到结果时改走这条路，而不是直接判失败。
 *
 * ⚠ 必须用独立 `--user-data-dir`：否则新实例的命令会被转发给用户正在用的浏览器，
 *   进程秒退、什么都拿不到（而 Chrome 进程数为 0 时也照样失败 → 与"实例冲突"无关）。
 */
/**
 * CDP 兜底的时间预算（2026-10-30）：断言已经涨到 950+ 条，**实跑**（CDP 路径不用虚拟时间）
 * 要几十秒到两分钟；环境一抖动 dump-dom 拿不到结果就只能走这条路，150s 开始不够。
 * 默认 600s（2026-12-27：断言已到 1892 条，300s 会在跑完前误报超时），可用 FC_CDP_BUDGET_MS 覆盖。
 */
/**
 * 删掉本次运行临时建的浏览器 profile（2026-11-05 补）。
 * 此前这三种前缀的目录从来没人删：单个 CDP profile 约 482MB，一个月攒出 259 个 / 53.8GB，
 * C 盘可用一路掉到 67GB；另外还有 1200+ 个 fc-shot-/fc-web- 小 profile 又占 9GB。
 * 删不掉不算错误（下次启动的清扫会带走）：正常跑完应当自己收拾干净。
 */
function rmProfile(dir) {
  if (!dir) return
  PROFILES.delete(dir)
  try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 120 }) } catch { scheduleLater(dir) }
}

/**
 * 浏览器进程结束后句柄还要几百毫秒才放开，exit 钩子里的 rmSync 常常整目录失败（2026-11-05 实测：
 * 实跑一次后仍留下 fc-cdp-/fc-web- 各一个，两三分钟后再删就成功）。失败就交一条脱离本进程的小尾巴，
 * 1.5 秒后重试；它不属于 e2e 判定链路，删不掉也只是多一份给每日清扫。
 */
function scheduleLater(dir) {
  try {
    const code = 'setTimeout(()=>{try{require("fs").rmSync(' + JSON.stringify(dir) +
      ',{recursive:true,force:true,maxRetries:20,retryDelay:250})}catch(e){}},1500)'
    spawn(process.execPath, ['-e', code], { detached: true, stdio: 'ignore', windowsHide: true }).unref()
  } catch { /* 实在删不掉就留给每日清扫任务 */ }
}

function cdpBudget() {
  const n = Number(process.env.FC_CDP_BUDGET_MS)
  return Number.isFinite(n) && n > 5000 ? Math.floor(n) : 600000
}

function viaCdp(browser, url, env, budgetMs = cdpBudget()) {
  const port = 9411 + (process.pid % 500)
  const prof = mkProfile('fc-cdp-')
  const child = spawn(browser, [
    '--headless=new',
    '--remote-debugging-port=' + port,
    '--user-data-dir=' + prof,
    '--no-first-run', '--no-default-browser-check',
    '--disable-gpu', '--no-sandbox', '--disable-extensions',
    '--allow-file-access-from-files',
    // ⚠ 这里**不要**加 --virtual-time-budget（一次性模式那边是另一回事，那边必须加）：
    //   常驻模式下它会页面钉在虚拟时间轴上，断言里的 sleep/waitFor 永远跑不完 →
    //   表现为“CDP 兜底超时”。2026-10-10 实测：加了必超时，去掉后一次就过。
    'about:blank',
  ], { stdio: 'ignore', env, windowsHide: true })

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
  const base = 'http://127.0.0.1:' + port

  return (async () => {
    try {
      let ready = false
      for (let i = 0; i < 120; i++) {
        try { const r = await fetch(base + '/json/version'); if (r.ok) { ready = true; break } } catch { /* 还没起来 */ }
        await sleep(250)
      }
      if (!ready) throw new Error('CDP 端口没起来（' + port + '）')

      const tab = await (await fetch(base + '/json/new?' + encodeURIComponent(url), { method: 'PUT' })).json()
      const ws = new WebSocket(tab.webSocketDebuggerUrl)
      await new Promise((res, rej) => {
        ws.addEventListener('open', res, { once: true })
        ws.addEventListener('error', () => rej(new Error('WebSocket 连不上')), { once: true })
      })
      const send = (method, params) => new Promise((res) => {
        const id = Math.floor(Math.random() * 1e9)
        const onMsg = (ev) => {
          let m
          try { m = JSON.parse(ev.data) } catch { return }
          if (m.id === id) { ws.removeEventListener('message', onMsg); res(m) }
        }
        ws.addEventListener('message', onMsg)
        ws.send(JSON.stringify({ id, method, params }))
      })

      const deadline = Date.now() + budgetMs
      let html = ''
      let ticks = 0
      while (Date.now() < deadline) {
        await sleep(1000)
        const r = await send('Runtime.evaluate', {
          expression: 'document.documentElement ? document.documentElement.outerHTML : ""',
          returnByValue: true,
        })
        html = (r && r.result && r.result.result && r.result.result.value) || ''
        if (html.indexOf('[[FC-END]]') >= 0) break
        // 每 10 秒报一次进度：页面在长、但断言没结束时，这条能区分"页面没渲染"和"断言还在跑"。
        // 2026-10-31 加 title：断言脚本卡在某个 await 上时，只报 dom 长度看不出卡在哪一段。
        if (++ticks % 10 === 0) {
          const tm = html.match(/<title>([^<]*)<\/title>/)
          console.log('      [cdp] 等待断言完成… dom=' + html.length + ' title=' + (tm ? tm[1] : '?'))
        }
      }
      try { ws.close() } catch { /* ignore */ }
      return html
    } finally {
      try { child.kill() } catch { /* ignore */ }
      // 等浏览器**进程**真的退出再删：只等固定毫秒数会撞上文件还没放开（不重试就漏一份 482MB）
      await new Promise((r) => {
        const t = setTimeout(r, 1500)
        child.once('exit', () => { clearTimeout(t); setTimeout(r, 250) })
      })
      rmProfile(prof)
    }
  })()
}

/** 从浏览器吐回来的 DOM 里取 [[FC-BEGIN]]…[[FC-END]] 之间的断言结果 */
function parseResult(raw) {
  // --dump-dom 会把 <pre> 的文本转义；CDP 返回的 outerHTML 也一样
  const flat = String(raw || '')
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&')
  const m = flat.match(/\[\[FC-BEGIN\]\]([\s\S]*?)\[\[FC-END\]\]/)
  if (!m) return null
  return { text: m[1].split('\n').filter((l) => l.trim()).join('\n'), sum: m[1].match(/通过 (\d+) \/ 失败 (\d+)/) }
}

function main() {
  if (!fs.existsSync(INDEX)) {
    console.error('FAIL  找不到渲染层构建产物:', INDEX, '—— 请先 cd desktop && npm run build')
    process.exit(1)
  }
  const browser = findBrowser()
  if (!browser) {
    console.error('FAIL  找不到可用的 Edge/Chrome。可用 FC_WEB_BROWSER=<exe 路径> 指定。')
    console.error('      本脚本**不**在找不到浏览器时假装通过。')
    process.exit(2)
  }

  const html = fs.readFileSync(INDEX, 'utf-8')
  const jsMatch = html.match(/src="\.\/(assets\/[^"]+\.js)"/)
  const cssMatch = html.match(/href="\.\/(assets\/[^"]+\.css)"/)
  if (!jsMatch) {
    console.error('FAIL  dist/renderer/index.html 里没有找到相对路径的入口 JS（构建配置变了吗？）')
    process.exit(1)
  }
  const bundlePath = path.join(DIST, jsMatch[1])
  const bundle = fs.readFileSync(bundlePath, 'utf-8')
  if (/^\s*(import|export)\s/m.test(bundle) || /^\s*export\s*\{/m.test(bundle)) {
    console.error('FAIL  构建产物不再是单块（有顶层 import/export），无法内联为 classic script。')
    console.error('      需要把 vite 的 rollupOptions.output.inlineDynamicImports 保持开启，或改用本地 HTTP 服务加载。')
    process.exit(1)
  }

  // ── 免责声明的"已同意"预置（2026-10-16 暮雨第 1 条）─────────────────────
  // 截图要拍**主界面**，不能被首启强制弹窗挡住 → 只给截图用这份 seed。
  // ⚠ 主断言流程**刻意不 seed**：那里要真跑一遍"首启必须强制弹"（见 renderer-web-assert.js
  //   开头那一节）。谁要往主流程加 seed，先想清楚是不是把那条断言废掉了。
  // ⚠ 版本号从 single source 现读、不在这里写死 —— 写死会随声明改版分叉，
  //   表现为"截图里突然又弹出免责框"而没人知道为什么。
  // 2026-11-18：版本号从 `renderer/disclaimer.ts` **挪到了** `shared/license.ts`
  //   （主进程那一侧的闸要读同一份常量）。所以两处都认。仍读不到才算坏 ——
  //   而且是**先在两处找，找不到再报错**，别让"挪了个位置"直接打挂整个 harness。
  const dmSrc = fs.readFileSync(path.join(DESKTOP, 'src', 'renderer', 'disclaimer.ts'), 'utf-8')
  let dmVer = (dmSrc.match(/DISCLAIMER_VERSION\s*=\s*'([^']+)'/) || [])[1]
  if (!dmVer) {
    try {
      const lsrc = fs.readFileSync(path.join(DESKTOP, 'src', 'shared', 'license.ts'), 'utf-8')
      dmVer = (lsrc.match(/LICENSE_VERSION\s*=\s*'([^']+)'/) || [])[1]
    } catch { /* 下面统一报错 */ }
  }
  if (!dmVer) {
    console.error('FAIL  从 disclaimer.ts 与 shared/license.ts 都读不到版本号 —— 截图的"已同意"预置会失效')
    process.exit(1)
  }
  const ACK_SEED = "try{localStorage.setItem('fc_disclaimer_ack',JSON.stringify({v:'" + dmVer + "',at:'2026-10-16T00:00:00.000Z'}))}catch(e){}\n"
  // 2026-11-20：截图里也要有**真实版本号**。`window.__FC_VER` 由本脚本从 desktop/package.json 读到再注入
  //（不写死）。否则技能页那句“自动同步 ✓ … v0.0.0”会被原样拍进交付截图 —— 那是假事实，
  // 而且越看越像“同步没跑过”。主断言流程稍后也会再注入一次，两处取的是同一个真源。
  const VER_SEED = 'window.__FC_VER=' + JSON.stringify((() => {
    try { return String(JSON.parse(fs.readFileSync(path.join(DESKTOP, 'package.json'), 'utf-8')).version || '') } catch { return '' }
  })()) + ';\n'

  // ⚠ seed 必须在 preload 之前执行：preload 那个 IIFE 是**立刻**创建 window.tegula 的，
  //   桩在创建时就要读 `window.__FC_VER`（放后面读到的就是 undefined → v0.0.0，2026-11-06 实测）。
  // 2026-12-14：花钱确认弹窗的截图要 `costConfirm=true`，而假 preload 读的是
  //   `process.env.FC_E2E_COST_CONFIRM` —— 浏览器里没有 process，所以默认恒为 false。
  //   只有带 FC_E2E_COST_CONFIRM=1 跑截图时才注入这个壳，其余用例（断言/普通截图）不受影响。
  const ENV_SEED = process.env.FC_E2E_COST_CONFIRM === '1'
    ? "window.process={env:{FC_E2E_COST_CONFIRM:'1'}};\n"
    : ''
  const headFor = (seed) => [
    '<!DOCTYPE html><html lang="zh-CN"><head><meta charset="utf-8"><title>FC harness</title>',
    cssMatch ? `<link rel="stylesheet" href="./${cssMatch[1]}">` : '',
    '<script>', (seed || ''), ENV_SEED, browserPreload(), '</script>',
    '</head><body><div id="app"></div>',
    '<script>', bundle, '</script>',
  ]
  const harness = (tail, seed) => headFor(seed).concat(['<script>', tail, '</script>', '</body></html>']).join('\n')
  const harnessPath = path.join(DIST, '__web-harness.html')
  const env = { ...process.env }
  delete env.ELECTRON_RUN_AS_NODE

  // ── 源码守卫：打分表 hover 不许改布局属性（2026-11-17 · 卡 p0-1 第 4 条）────────
  //
  // 暮雨原话：「打分与排序行 hover 时画面剧烈抖动 —— 截图只能截一帧所以无法体现，
  //           但不代表问题不存在」。
  //
  // 为什么在**这一侧**（Node 读源码）而不是在浏览器里量矩形：那两版都失败过，
  // 记在这里免得第三次重走：
  //   ① 派发 `new MouseEvent('mouseenter')` 再量矩形 → **永远绿**。CSS `:hover` 由真实
  //      指针位置驱动，派发事件只让 Vue 监听器跑了，`:hover` 没命中 → 注入了抖动也照样绿。
  //   ② 想从 `document.styleSheets` / 同步 XHR 读打包后的 CSS 来构造探针 → **永远红**。
  //      产物是 `file://` 外链 CSS，跨源读被安全策略挡住（SecurityError / 读不到原文）。
  //
  // 正解：**抖动的唯一来源是 `:hover` 改了参与布局的属性**（padding / border-width /
  //   margin / line-height / font-size / display / position / transform …）。
  //   只改 background / color / box-shadow / outline 不会动布局。
  //   所以直接判规则体。注入 `padding` 或 `border-top` 时**精确变红**。
  //
  // ⚠ 规则体里正常会出现的**非布局**属性必须放行（background / color / box-shadow / outline）。
  let window_guard = { ok: false, detail: '' }
  {
    const ricePath = path.join(DESKTOP, 'src', 'renderer', 'views', 'RiceMatrixView.vue')
    let src = ''
    try { src = fs.readFileSync(ricePath, 'utf-8') } catch { src = '' }
    // 只取 <style> 段（模板里的 class 名不算）
    const styleAt = src.indexOf('<style')
    const styleText = styleAt >= 0 ? src.slice(styleAt) : ''
    const bodies = []
    const re = /tbody\s+tr[^{}\n]*:hover[^{}]*\{([^}]*)\}/g
    let m
    while ((m = re.exec(styleText))) bodies.push(m[1].trim())
    const LAYOUT = /(^|[\s;{])(padding|margin|border-width|border-top|border-bottom|border-left|border-right|line-height|font-size|font-weight|width|height|min-height|min-width|display|position|top|left|right|bottom|transform|letter-spacing)\s*:/i
    const bad = bodies.filter((b) => LAYOUT.test(b))
    const guardOk = bodies.length > 0 && bad.length === 0
    window_guard = {
      ok: guardOk,
      detail: bodies.length === 0
        ? '一条 tbody tr:hover 规则都没找到（选择器写法变了？那就同步改这条断言，别让它恒真）'
        : (bad.length
          ? `${bodies.length} 条 hover 规则里有 ${bad.length} 条动了布局属性：` + bad.slice(0, 3).map((b) => b.slice(0, 70)).join(' | ')
          : `${bodies.length} 条 hover 规则只改颜色/阴影，不含任何布局属性`),
    }
  }

  // ⚠ 结果要传给断言（断言在浏览器里跑）。做法：把它拼进 seed —— seed 会在
  //   preload 与 bundle **之前**执行，所以断言里读得到。
  const HOVER_GUARD_SEED = `window.__fcHoverNoLayout = ${window_guard.ok ? 'true' : 'false'};`
    + `window.__fcHoverDetail = ${JSON.stringify(window_guard.detail)};\n`

  // 2026-11-21（卡 ae6b82cd「归档后卡片仍留在看板」）：loadAll 的并发序号守卫。
  // 这是“更早发起、更晚返回的加载把新结果覆盖掉”的唯一根因；源码里少一处 seq 检查，
  // 归档/删除就会重新出现“切个页签才消失”。用源码守卫钉住，防止被后续重构悄悄删掉。
  const loadRaceGuard = (() => {
    try {
      const src = fs.readFileSync(path.join(DESKTOP, 'src', 'renderer', 'App.vue'), 'utf-8')
      const seqDecl = /let\s+loadAllSeq\s*=\s*0/.test(src)
      const bumps = (src.match(/\+\+loadAllSeq/g) || []).length
      const checks = (src.match(/seq\s*!==\s*loadAllSeq/g) || []).length
      const optimistic = /async function archiveTask[\s\S]{0,1200}?tasks\.value\s*=\s*tasks\.value\.filter/.test(src)
      return {
        ok: seqDecl && bumps >= 1 && checks >= 2 && optimistic,
        detail: `decl=${seqDecl} bumps=${bumps} checks=${checks} optimistic=${optimistic}`,
      }
    } catch (e) {
      return { ok: false, detail: '读不到 App.vue：' + (e && e.message || e) }
    }
  })()
  const LOAD_RACE_GUARD_SEED = `window.__fcLoadRaceGuard = ${loadRaceGuard.ok ? 'true' : 'false'};`
    + `window.__fcLoadRaceDetail = ${JSON.stringify(loadRaceGuard.detail)};\n`


  //
  // 为什么要**在这一侧**再加一条（DOM 断言已经有一条了）：
  //   DOM 那条是"点了走哪条路"，它有效 —— 但注入回退实测时，`window.close()` 会把
  //   **无头浏览器的窗口一起关掉**，整个 harness 跟着挂（表现为 `CDP 兜底超时 300s`）。
  //   那是个**正确但不体面**的失败：判红判对了，却要说 300 秒才知道，还看不出原因。
  //   这条守卫在起浏览器**之前**、用几毫秒把话说明白。
  //
  // ⚠ 先剥注释再扫：这段代码的注释里大量讨论 `window.close()`（是解释，不是调用）。
  {
    const ddPath = path.join(DESKTOP, 'src', 'renderer', 'components', 'DisclaimerDialog.vue')
    let src = ''
    try { src = fs.readFileSync(ddPath, 'utf-8') } catch { src = '' }
    const code = src
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/<!--[\s\S]*?-->/g, '')
      .replace(/^\s*\/\/.*$/gm, '')
    // "onExit 这个函数体里不许调用 window.close()" —— 兜底分支允许（通道不可用时）
    const m = /function\s+onExit\s*\([^)]*\)[^{]*\{([\s\S]*?)\n\}/.exec(code)
    const body = m ? m[1] : ''
    const hasQuit = /quitForReal/.test(body)
    // 兜底里允许出现 window.close()，但**只能出现在 catch / 通道失败之后**
    const closeInFallback = /catch[\s\S]*window\.close\(\)/.test(body) || /ok === false[\s\S]*window\.close\(\)/.test(body)
    const bad = body && (!hasQuit || (!closeInFallback && /window\.close\(\)/.test(body)))
    if (bad || !body) {
      console.log('FAIL  源码守卫：「不同意并退出」必须走 quitForReal，不许直接 window.close()')
      console.log('      （window.close() 会被主进程 close 钩子防抖成 hide → 进程留在托盘 = 退不掉；')
      console.log('        这就是「不同意并退出」永远退不掉的原始 bug。兜底调用只许出现在 catch 里。）')
      console.log('      文件：desktop/src/renderer/components/DisclaimerDialog.vue')
      console.log('RESULT 0 / 1')
      process.exit(1)
    }
  }

  // ── --shots：给"没装桌面会话"的人留一份可看的真机截图（不是小样，是真产物）──
  //    用法 `node scripts/test/e2e-renderer-web.cjs --shots[=输出目录]`
  //    每个页签各拍两种摆法；顺便也是"两种摆法都能无错渲染"的冒烟。
  const shotArg = process.argv.find((a) => a === '--shots' || a.startsWith('--shots='))
  if (shotArg) {
    // ⚠ 必须 resolve 成绝对路径：`--screenshot=` 是交给 Edge 自己解析的，
    //   传相对路径时它会按**自己的**工作目录落盘 —— 2026-10-14 就这么踩了一次：
    //   传 `--shots=docs/views-web`，Edge 没写进仓库，而脚本只看"文件在不在" → 全绿假通过。
    const outDir = path.resolve(
      shotArg.includes('=') ? shotArg.split('=')[1] : path.join(ROOT, 'docs', 'views-web')
    )
    fs.mkdirSync(outDir, { recursive: true })
    const CASES_ALL = [
      ['看板', '列视图', 'board-cols'],
      // 2026-12-03（暮雨：「待审批 1 张备忘是什么？根本不知道在哪里」「决策待批…永远不会通知我去看」）：
      // 顶栏「待我处理」入口展开态 —— 四类待办一张脸，点一行直达。
      ['看板', '列视图', 'todo-entry', 'todoentry'],
      // 2026-12-26（卡 f92cc012）：签字聚合入口 —— 浮层里的“等你签字”分组（待验收 / 待审批 / 结构地图 / 阶段卡）。
      // 2026-12-27：看板卡面逐张重复的黄框已撤掉，这张图改用它对照“卡面去噪”；同数据同视口，前后对照用。
      ['看板', '列视图', 'sign-hints', 'signhints'],
      // 2026-12-27（用户反馈）：点“待验收卡 · 等你签字”不再自动筛待验收，不再出现筛选计数紫点。
      // 改前 / 改后同数据（待验收 2 + 待审批 2）对照看板顶部的筛选条与卡片数。
      ['看板', '列视图', 'sign-review-entry', 'signreview'],
      // 2026-12-27：筹划派给其他 AI 的详情 —— 看卡面是否仍错写“已派给 DSH 开工”
      ['规划', '筹划', 'shape-external', 'shapeexternal'],
      ['规划', '项目规划', 'plan-stage', 'planstage'],
      // 2026-12-31（卡 1231 · 付费入口统一）：已冻结阶段卡的“交给 DSH 做这一格”
      ['规划', '项目规划', 'plan-stage-dispatch', 'planstagedispatch'],
      // 2026-12-31（卡 1231 · 付费入口统一）：问题池“就此出卷”
      ['规划', '项目规划', 'plan-requirements-question', 'planreq'],
      ['看板', '列视图', 'card-sign-accept', 'cardsignaccept'],
      ['看板', '列视图', 'card-sign-approve', 'cardsignapprove'],
      ['看板', '列视图', 'card-sign-smap', 'cardsignsmap'],
      // 2026-11-18：顶部工具栏工作区（三套预设 + 拖拽画布）。暮雨这次的原话是
      // “依然很臃肿……做个可视化拖拽排序……单独弄个小画布” —— 新界面必须留图，
      // 否则就是"改了界面但没人看过"（施工纪律 R1，也是他反复说"你经常不知道界面长什么样就乱改"）。
      ['看板', '列视图', 'view-layout', 'vlayout'],
      // 2026-10-25：顶栏“更多”菜单展开态 —— 低频页签（启动台/技能/服务）收在这里
      ['看板', '列视图', 'top-more', 'moremenu'],
      // 2026-10-27 暮雨截图抓到的 bug：**日志页**上菜单被 sticky 栏压住只露半截。
      // 这张图放在日志页，就是为了让"层级"这种只在特定页面出现的错有机会被看见。
      ['日志', '', 'log-more', 'logmore'],
      // 2026-12-31（卡 1231 · 丑不自知/界面体检）：日志卡右键 → “改项目归属…” 打开的项目选择器（skills-btn 列表）
      ['日志', '', 'log-project-picker', 'logprojectpicker'],
      // 2026-12-31（卡 1231 · 第十七批）：日志卡右键菜单（.ctx-other，菜单行迁基座 Button）
      ['日志', '', 'ctx-other-log', 'ctxotherlog'],
      // 2026-12-14（用户：点错派单，同一条日志开了两个会话，浪费钱且无提示）：
      // 前 = 没派过的日志 → 通用费用确认（旧行为，用户就是这么点下去的）；
      // 后 = 已派出过一次 → 重复确认（上次时间 / 会话 id / 上次结论 / 没有“不再提示”）。
      ['日志', '', 'log-dup-before', 'logdupbefore'],
      ['日志', '', 'log-dup-after', 'logdupafter'],
      // 2026-10-25 卡 004：同步状态胶囊（进行中那一帧）—— 真的按住 push、真的喂阶段，
      // 截图里要看得出“⟳ 推送 2s”而不是光秃秃一个转圈图标。
      // 第 5 项 = 本张图的 virtual-time 预算（毫秒）。默认 20000，但这张不能给那么大：
      // virtual time 会把 `Date.now()` 一起快进，秒数会爬到 "18s" —— 拍出来像卡死了。
      // 给小一点，正好落在“推送 3s”这种真实可读的状态。
      ['看板', '列视图', 'sync-capsule', 'synccap', 4500],
      ['看板', '列表视图', 'board-list'],
      // 2026-10-31：看板第三摆法（信息卡墙）此前**没有任何截图证据** —— 拆分时最容易
      // "DOM 断言全绿、看起来却坏了"的恰恰是它（网格/色档/ID 芯片）。补一张，目检用。
      ['看板', '信息卡墙', 'board-cards'],
      ['待办', '清单', 'todo-list'],
      // 2026-11-17：记忆页（暮雨「界面和 MCP 工具必做」）。新界面必须在 CASES_ALL 里补用例 ——
      // 否则 --shots 拍不到它，等于"改了界面但没人看过"（施工纪律 R1）。
      // 2026-11-30（11-29 第 5 条）：启动台三个右上角按钮 —— 看过截图才知道旧样式被
      // `.lp-ctrls button` 刷成 accent 底白字、hover 看不清。这张图以后每次目检都拍。
      ['看板', '列视图', 'launchpad', 'lp'],
      // 2026-12-30（UI 全收尾 · 第十批）：启动台“添加应用”弹窗（AppEditModal 的 2 个纯 ghost 按钮）
      ['看板', '列视图', 'app-edit-modal', 'appedit'],
      ['记忆', '', 'memory-view'],
      // 2026-12-26（筹划 sh-20261226-qawh7a）：记忆页新增待审批收件箱与存量清理分组两个 tab。
      ['记忆', '', 'memory-pending', 'mempending'],
      ['记忆', '', 'memory-cleanup', 'memcleanup'],
      // 2026-12-01（用户第 2 条）：多选 → 批量移入回收站的确认态。
      // 要看见的是：勾选后批量条上的「🗑 移入回收站（N）」、以及二次确认条（说清只动已驳回）。
      ['记忆', '', 'memory-batch-trash', 'membatch'],
      // 2026-11-30（11-29 第 4 条）：详情浮层 —— 要看见 一句话 / 元数据 / 原文 / 编辑 / 移入回收站。
      ['记忆', '', 'memory-detail', 'memdetail'],
      // 2026-12-01：记忆整理包（已有记忆 / 待审批 / 重复组一并带上）
      ['记忆', '', 'memory-organize', 'memorganize'],
      // 2026-12-01：弱相关段 + 详情里的“疑似复发”提示
      ['记忆', '', 'memory-watch', 'memwatch'],
      ['记忆', '', 'memory-recurrence', 'memrec'],
      // 2026-12-01：逐条审阅（可就地编辑）+ 架构图 100% 放大（用户：太小、不能放大）
      ['记忆', '', 'memory-walk', 'memwalk'],
      // 2026-12-11：记忆编辑草稿恢复（切出去复制文本再回来，输入不丢）
      ['记忆', '', 'memory-draft', 'memdraft'],
      // 2026-12-11：项目记忆住记忆页子页签；项目页只留入口（下面两张连拍入口与跳转结果）
      ['记忆', '', 'memory-projects', 'memprojects'],
      ['项目', '项目墙', 'arch-zoom', 'archzoom'],
      // 2026-11-18：记忆页的写入框（暮雨“记忆页必须开放写”）。要看的是：
      // 四个必填项都在、正文是大文本框、底部保存/取消在视线内。
      ['记忆', '', 'memory-edit', 'memedit'],
      // 2026-11-20（暮雨：“技能页签又丑又乱，需要美化”/“插件完全可以从技能分立出去单干”）：
      // 技能页重排 + 插件页单开。这两页**默认都收在「更多」里**（18 个页签、顶栏默认放 10 个），
      // 所以动线是：开更多 → 点页签 —— 也顺带证明“收起来的东西点得到”。
      ['看板', '列视图', 'skills-page', 'skills'],
      // 2026-12-31（卡 1231 · 界面体检/丑不自知）：服务页（skills-btn 行内按钮高度统一后）
      ['看板', '列视图', 'services-page', 'svcpage'],
      // 2026-12-31（卡 1231 · 丑不自知 收尾）：补 11 个未覆盖可视块的真图用例
      ['看板', '已取消', 'cancelled-view'],
      ['设置', '', 'app-confirm-dialog', 'appconfirm'],
      ['日志', '', 'cost-confirm-dialog', 'costconfirm'],
      ['看板', '列视图', 'task-edit-modal', 'taskedit'],
      // 撤销条只展开 5 秒（UNDO_BAR_MS）—— 这条截图的虚拟时间预算收紧到 8s，别在截图前过期
      ['待办', '', 'undo-bar-shot', 'undobar', 8000],
      ['决策', '', 'work-order-modal', 'workorder'],
      ['决策', '', 'root-interrogation-modal', 'rootiq'],
      ['日志', '', 'log-group-confirm-dialog', 'loggroupconfirm'],
      ['项目', '竞品', 'competitor-view-page', 'competitor'],
      ['项目', '主从', 'ai-doc-modal', 'aidoc'],
      ['看板', '信息卡墙', 'card-wall-allhidden', 'pvwempty'],
      ['规划', '筹划', 'shape-draft-leave-dialog', 'shapedraftleave'],
      ['看板', '列视图', 'plugins-page', 'plugins'],
      // 2026-12-23：装到本机 agent 区（含千问办公行）与 MCP 接入区（A/C 入口 + 千问办公行）滚到该区再拍
      ['看板', '列视图', 'skills-agents', 'skillsagents'],
      ['待办', '卡片网格', 'todo-grid'],
      // 没有视图切换器的页签：view 传空，driver 只会切页签
      ['日历', '', 'calendar'],
      ['日历', '改法A展开', 'calendar-expanded', '2026-09-30'],
      // 2026-12-19（卡 40e612b6 续作）：规划页 = 本地项目现状 + 唯一入口“让 DSH 做规划”。
      // 规划对话、待答、确认、导出都在 DSH 会话里，方寸这边不摆那些状态。
      ['规划', '', 'planning-default', 'plandefault'],
      ['规划', '项目规划', 'planning-home', 'planhome'],
      ['规划', '项目规划', 'planning-question', 'planq'],
      // 2026-12-28：规划答卷 —— 开规划入口 + 答卷列表 / 答卷页（诊断/证据/选项/标准/步骤）+ 配方 / 标准
      ['规划', '项目规划', 'planning-plan-answers', 'plananswers'],
      // 2026-12-31（卡 1231 · 付费入口统一）：答卷打回后“再问一次”
      ['规划', '项目规划', 'planning-plan-answer-reask', 'plananswerreask'],
      // 2026-12-29：项目约法页签（三份文件合并 + 更新建议点采纳才落台账）
      ['规划', '项目约法', 'project-law', 'projectlaw'],
      // 2026-12-20（卡 212dd88b）：活器官接回新规划页 —— 目检图要看到判定器 / 验收 / 资源日历 / 模板 / IBIS / 决定。
      ['规划', '项目规划', 'planning-organs', 'planorgans'],
      ['规划', '项目规划', 'planning-bottom', 'planbottom'],
      // 2026-12-11：全局搜索（Ctrl+K）—— 四源结果面板首张视觉证据。
      ['看板', '列视图', 'global-search', 'gs'],
      ['项目', '项目墙', 'project-tiles'],
      // 2026-12-22：项目页默认落点恢复为项目墙（筹划已移到规划页）。
      ['项目', '', 'project-default'],
      // 2026-12-22：筹划移回规划页（语义上属于规划）—— 规划页首个子页签（默认）：
      // 一句话 → DSH 选项面板 → 说明 + 一眼全 → 签收 / 立项 / 派单。
      ['规划', '筹划', 'planning-shape'],
      ['规划', '筹划', 'planning-shape-talking', 'shapetalking'],
      // 2026-12-31（卡 1231）：DSH 面板点过“暂停筹划”的筹划 —— 详情显示已暂停标记与“继续对话”
      ['规划', '筹划', 'planning-shape-paused', 'shapepaused'],
      ['规划', '筹划', 'planning-shape-signed', 'shapesigned'],
      ['规划', '筹划', 'planning-shape-link', 'shapelink'],
      // 2026-12-30（卡 1229 筹划验收加机检 · 先 A）：验收确认里先跑四类判据的结果态
      ['规划', '筹划', 'accept-checks', 'shapeacceptchecks'],
      // 2026-12-30（卡 1229 筹划验收加机检 · B）：详情里的机检判据 / 人检条目列表
      ['规划', '筹划', 'accept-lists', 'shapeacceptlists'],
      // 2026-12-26（1225 日志续作）：筹划记录多了必乱 —— 侧栏筛选 / 查找 / 排序（搜索“导出”后的命中态）
      ['规划', '筹划', 'planning-shape-filter', 'shapefilter'],
      // 2026-12-25（问卷 1225-筹划日志与验收联动）：筹划已派单 —— 关联日志（接力链）+ 继续派 DSH 开工 + 验收这份筹划
      ['规划', '筹划', 'planning-shape-dispatched', 'shapedispatched'],
      // 2026-12-27（问卷 1227 S1=C）：签收前逐条勾选要一起收口的“谈筹划”日志
      ['规划', '筹划', 'planning-shape-sign-modal', 'shapesignmodal'],
      // 2026-12-15：新建项目弹窗不再接规划模板（用户：“怎么变成新建项目的一部分了？”）——
      // 这一张改为拍“登记表单本身”，证明它干净、模板没再混进去。
      ['项目', '项目墙', 'project-new-clean', 'projnewclean'],
      ['项目', '概览卡', 'project-overview'],
      // 2026-12-11：项目页只留“项目记忆 →”入口；第二张真的点进去，证明跳到记忆页子页签。
      ['项目', '概览卡', 'project-memory-entry', 'projmementry'],
      ['项目', '概览卡', 'project-memory-jump', 'projmemjump'],
      // 2026-11-14：方针弹窗**拆掉判词之后**要目检一遍 —— 拆东西最容易留下半块
      //（空 label、孤立的 input、错位的间距）。断言能验"没有 .pf-vpick"，
      // 但"看着别扭"只能靠这张图。
      ['项目', '项目墙', 'policy-modal-clean', 'pmclean'],
      ['项目', '主从', 'project-master'],
      // 2026-10-31：在途一屏此前**没有任何截图证据**（拆成 views/TripBoardView.vue 后补目检）——
      // 要看的是：表头 10 列、契约“未填”三按钮、健康度锁标、没进屏项目的点名原因都在画面里。
      ['项目', '在途一屏', 'project-trip', 'tripview'],
      // 2026-10-31：通知中心此前没有截图证据（拆成 components/NotificationCenter.vue 后补目检）——
      // 要看的是：未读计数 / 类型标签 / 可跳转箭头 / 静音条 / 页脚扫描状态都在。
      ['看板', '列视图', 'notifications', 'nc'],      // 2026-10-22 · 03 控制台：随问页的空态与"问出一屏答案"态各留一张（目检用）
      // 想法（2026-10-22 · 念头没有家）
      ['想法', '', 'ideas', 'ideas'],
      // 2026-12-23：想法重做 —— 点开有稿待签收的那条，看 说明+一眼表+签收
      ['想法', '', 'ideas-draft', 'ideasdraft'],
      ['想法', '', 'ideas-draft-bottom', 'ideasdraftbottom'],
      // 2026-12-23：项目问答（项目页子视图）—— 问项目现状，答案带证据贴回并标“新”
      ['项目', '主从', 'project-qa', 'projqa'],
      // 2026-11-21：token 预算环 + 近 14 天柱（暮雨“自设预算可以图像化”）。
      // 2026-12-23：问答页去掉后改从独立“成本”页进入（原 ask-budget 只是路过设预算）。
      ['成本', '', 'cost-budget', 'askbudget'],
      // 2026-12-27（用户：“自己数有几个零太累了”）：预算输入实时显示千分位与亿/万换算。
      ['成本', '', 'cost-budget-preview', 'budgetpreview'],
      // 2026-12-03（暮雨第 1 条：成本页「字号等问题一堆」）——
      // 成本页此前**一张截图都没有**（askbudget 只是路过它去设预算），
      // 也就是 0.9.1 改的两个页面里有一个从没被任何人看过一眼。三个子页签各补一张。
      ['待办', '', 'cost-overview', 'costov'],
      ['待办', '', 'cost-ledger', 'costled'],
      ['待办', '', 'cost-diff', 'costdiff'],
      // 2026-12-19（成本页 B 档）：设了预算后的“本月用量曲线 + 预测” —— 验 100% 线 / 预测线 / 等比不拉伸
      ['待办', '', 'cost-forecast', 'costforecast'],
      // 2026-12-20：用户实账 100 亿 token/月级大数 —— 验紧凑单位，不撑爆概览与逐日明细
      ['待办', '', 'cost-large', 'costlarge'],
      ['待办', '', 'cost-large-ledger', 'costlargeledger'],
      ['待办', '', 'cost-large-diff', 'costlargediff'],
      // 2026-12-27：100 亿用量 + 30 亿预算 → “超 333%”，看环内文字是否溢出 / 同色压线
      ['待办', '', 'cost-over-ring', 'costoverring'],
      // 2026-10-25 卡 005 B 档：设置 → Agent → 模型单价（可选）。截图要看得出
      // “元 / 百万 tokens”“不填就是未折算”与一行真实单价。
      ['看板', '列视图', 'settings-price', 'priceui'],
      // 2026-10-27：模型通道表单重排（暮雨“那输入框丑的要死，整个布局又难看又难用”）。
      // 这张**停在顶部**——状态条与预设按钮在区块最上面，priceui 那张滚到单价区就拍不到它们。
      ['看板', '列视图', 'settings-llm', 'llmui'],
      // 2026-09-29：日志（ID 芯片）与设置（主题色板 / 日志清理）各留一张证据
      ['日志', '', 'logs'],
      // 2026-12-27（用户纠正）：日志不再截“前 80 条”，改成按状态分组折叠（默认折叠已归档）。
      // 221 条里 20 条待处理分布在最新 10 条与最旧 10 条 —— 旧窗口会把最旧 10 条藏掉。
      ['日志', '', 'logs-groups-collapsed', 'logsgroupscollapsed'],
      ['日志', '', 'logs-groups-expanded', 'logsgroups'],
      // 2026-12-25（问卷 S2 A / S4 A）：日志卡标题行独立“筹划”徽章 + 关联筹划日志完成前确认
      ['日志', '', 'logs-shape-badge', 'logshape'],
      // 2026-12-27（用户反馈）：日志页不再挂作战计划日推；继承筹划的后续日志也能一键看筹划。
      ['日志', '', 'logs-plan-link', 'logshapeinherit'],
      // 2026-12-07（暮雨：「凡是涉及视觉的东西永远丑而且不自知」）：
      // 派单成功那条 toast 是**最长、信息最多**的一条 —— 但整套截图里从来没拍过它。
      // 没拍过 = 没人看过 = 丑了也没人知道。补一张，逼自己看清楚。
      ['日志', '', 'toast-dispatch', 'toastdispatch'],
      // 2026-12-03（暮雨：「不开 DSH 派单…日志本身也没有任何标记，鬼知道到底派出去没有？」）：
      // 队列里躺着一份没人取的派单时，页顶常驻条 + 卡面角标长什么样 —— 这张图必须留，
      // 否则下次又只能靠"我觉得应该能看见"。
      ['日志', '', 'log-dispatch-pending', 'logpending'],
      // 2026-10-31：日志清理归档框 / 日志只读预览此前没有截图证据（浮层刀搬出后补目检）
      ['日志', '', 'log-purge', 'logpurge'],
      ['日志', '', 'log-preview', 'logpreview'],
      // 2026-09-29 第 3 条（方案二）：日志接力 —— 按链视图 + 接力对话框各留一张真机证据
      ['日志', '', 'logs-chain', 'chain'],
      ['日志', '', 'logs-relay', 'relay'],
      // 2026-09-30 用户补充：待办 / 回收站 多选 —— 各留一张批量栏 + 选中态证据
      ['待办', '', 'todo-batch', 'todobatch'],
      // 2026-12-30（裸 button 第四批 · App.vue 批量栏 + CalAssignModal 纯 ghost 按钮迁移）：
      // 待办行尾 📅 打开“指派时间”弹窗 —— 记录弹窗内 5 枚纯 ghost 按钮迁基座后的样子。
      ['待办', '', 'cal-assign-modal', 'calassignmodal'],
      // 2026-12-19 返工：已转出不再是“混在列表里的假展开”，展开后底部单独成区；删除走应用内确认框
      ['待办', '', 'todo-converted', 'todoconv'],
      ['待办', '', 'todo-confirm', 'todoconfirm'],
      ['回收站', '', 'trash-batch', 'trashbatch'],
      // 2026-10-12 决策卡（AI 规划包第 3 件）：三态渲染 + 记一条/改状态交互
      ['决策', '', 'decisions'],
      // 2026-10-31：外观“阴影”档下，决策页的卡片与按钮都要浮起来（此前只有老 .card 会变）
      ['决策', '', 'decisions-shadow', 'decshadow'],
      ['决策', '', 'decisions-act', 'decact'],
      // 2026-12-13（S-02 ADR）：决策行的“取代…”入口与选择条 —— 取代是两头写，不是裸改状态。
      ['决策', '', 'decisions-supersede', 'decsup'],
      // 2026-12-13（S-02 amended）：部分推翻 —— 写清“哪一部分”，旧状态仍是有效。
      ['决策', '', 'decisions-amend', 'decamend'],
      // 2026-10-14 任务卡右键菜单（第 ④ 步第二单）：换 reka-ui ContextMenu 后的成品长相
      ['看板', '列视图', 'ctx-menu', 'ctxmenu'],
      // 2026-10-31：任务预览弹窗此前**没有截图证据**（拆分浮层刀时最容易只剩 DOM 断言）。
      // 拍一张详情弹窗：元信息 / 正文 / 关联日志 / 流转与操作两组按钮都要在画面里。
      ['看板', '列视图', 'task-preview', 'roverlay'],
      // 2026-12-31（卡 1231 · 第十二批）：任务详情的驳回理由就地编辑态（“保存理由” ok 按钮）
      ['看板', '列视图', 'task-preview-reject-edit', 'roverlayreject'],
      // 2026-12-31（卡 1231 · 第十二批）：批量改期面板（“确定改期” ok 按钮）
      ['看板', '列视图', 'batch-postpone-review', 'batchpostpone'],
      ['设置', '', 'settings'],
      // 2026-10-25：念头长度上限滑块（暮雨第 3 条跟进）—— 拍“拉到 15000”的成品态，
      // 目检就两件事：滑块位置对得上数值、数值与轨道在同一行不换行不溢出。
      ['设置', '', 'settings-idea-limit', 'idealimit'],
      // 2026-11-20：记忆开关（默认开）—— 拍「通用」底部的记忆小节，目检三件事：
      // 总开关在、两个子开关在、说明写清"只影响 agent 自动读写"。
      ['设置', '', 'settings-memory', 'memset'],
      // 2026-12-25（问卷 S1 A）：设置·通用·日志 —— 筹划派单自动生成日志（默认开，可关）
      ['设置', '', 'settings-shape-log', 'shapelogset'],
      // 2026-12-30（卡 1230 裸 button 首批）：设置内三个 tab 的迁移按钮要有真图可看 ——
      // 默认 settings 截图停在“通用”，拍不到 Agent / 诊断 / 备份里的按钮。
      ['设置', '', 'settings-usage', 'settingsusage'],
      ['设置', '', 'settings-diag', 'settingsdiag'],
      ['设置', '', 'settings-backup', 'settingsbackup'],
      // 2026-12-30（卡 011e32f7 · 第三批）：数据与归档里的数据整理面板。
      ['设置', '', 'settings-hygiene', 'settingshygiene'],
      // 2026-12-30（UI 全收尾 · 第十批）：设置弹窗的“项目”页（ProjectSettings 的“复制”纯 ghost 按钮）
      ['设置', '', 'settings-project', 'settingsproject'],
      // 2026-12-31（卡 1231 · 第十六批）：数据目录迁入确认弹窗（MigrateModal 的“取消”ghost 按钮）
      ['设置', '', 'settings-migrate-modal', 'migratemodal'],
      // 2026-10-25：新建日志弹窗的附件区（暮雨第 4 / 7 条）—— 要点：按钮不再置灰、
      // 有“Ctrl+V 粘图”提示、粘一张图后出现“待挂 1 个”的虚线胶囊。
      ['日志', '', 'log-new-attach', 'lognew'],
      // 2026-10-25：拖两个文件进新建弹窗 → 点“取消”→ 必须弹“改动还没保存”条（待挂也算脏）。
      // 这一张同时证明 drop 通了、二次确认在。
      ['日志', '', 'log-new-attach-guard', 'attachguard'],
      // 2026-10-25：多选模式下的“分区头整组勾选”（暮雨第 11 条）——
      // 拍“点了一个分区头的框、整组进选择”的成品态，别的组一个没动。
      ['看板', '列视图', 'board-group-select', 'grpselect'],
      // 2026-12-30（用户：批量多选时整条状态栏可点 = 整组选中，不用找小方框）——
      // 开多选 → 直接点那一栏的分区头（改前会把栏折叠，改后是整组进选择）。
      ['看板', '列视图', 'board-group-head-select', 'grphead'],
      // 2026-12-30（UI 全收尾 · 第十批）：筛选生效条（fbar-clear“清除全部”纯 ghost 按钮）
      ['看板', '列视图', 'board-filter-chips', 'boardfilterchips'],
      // 2026-12-30（UI 全收尾 · 第十批）：归档页（按状态快选 aq-btn + 归档页整体截图覆盖）
      ['归档', '', 'archive-view'],
      // 2026-10-25：项目梯度榜（Tier List）—— 它是项目页的第 5 种摆法，不是顶级页签。
      // 截图要看得出“一个项目被拖进了“搁置”档”（拖完立即落盘，没有保存按钮）。
      ['项目', '项目墙', 'project-tier', 'tierview'],
      // 2026-10-30：RICE 视觉照原型重画 —— 留三张目检（顶部 KPI / 散点 / 做砍 + 四格结论）。
      ['项目', '需求优先级矩阵', 'rice'],
      ['项目', '需求优先级矩阵', 'rice-plot', 'riceplot'],
      ['项目', '需求优先级矩阵', 'rice-table', 'ricetable'],
      ['项目', '需求优先级矩阵', 'rice-empty', 'riceempty'],
      ['项目', '需求优先级矩阵', 'rice-why', 'ricewhy'],
      // 2026-10-30：驳回返工台 —— 提示条 + 逐张面板（理由取最后一次驳回）。
      ['看板', '列视图', 'rework-bar', 'rework'],
      // 2026-10-30：方寸自绘架构图（面板打开态）+ 外观形态（两张小卡）
      ['项目', '项目墙', 'arch-self', 'archself'],
      // 2026-12-31（卡 1231 · 第十二批）：项目主从详情的手写字段编辑块（“保存” ok 按钮）
      ['项目', '主从', 'project-note-edit', 'projectnote'],
      ['看板', '列视图', 'settings-appearance', 'apui'],
      // 2026-10-30 二次返工：主日志 + 附属日志收进框里；绑定弹窗的六维筛选。
      ['日志', '', 'log-groups', 'loggroups'],
      ['日志', '', 'log-attach', 'logattach'],
      // 2026-11-08：使用手册整页重排（暮雨第 1 条：“? 打开的是手册，样式和其他页格格不入”）
      // 走顶栏那个 ? 按钮进（页签名可能被收进「更多」，按文字点不到）。
      ['看板', '列视图', 'help-manual', 'helptab'],
      // 2026-12-25：手册新增“安装、首次配置与 AI 接入（前置与依赖）”一节
      ['看板', '列视图', 'help-setup', 'helpsetup'],
      // 2026-12-26：手册“九、AI 辅助”与页面地图要跟着页签归位（接入页 / 插件页）
      ['看板', '列视图', 'help-ai', 'helpai'],
      ['看板', '列视图', 'help-map', 'helpmap'],
      // 2026-12-25：没装 DSH 时插件页给“可选、非必需”的说明，不把推荐插件当故障
      ['看板', '列视图', 'plugins-dsh-absent', 'pluginsabsent'],
      // 2026-12-25：首次启动向导第一屏补上“DSH 推荐但非必需；不用 DSH 不需插件”
      ['看板', '列视图', 'setup-wizard', 'wizard'],
      // 2026-12-18（用户：关于页 LOGO 一直错，没人真正看过它）：
      // 把“关于方寸”弹窗本身纳入截图清单；以后改品牌资产必须留下前后图。
      ['看板', '列视图', 'about-modal', 'aboutmodal'],
      // 2026-12-03（第三刀）：问卷**列表**第一次有截图 —— 此前后只有"答题中"那一帧，
      // 而用户抱怨的正是"找不到卷"。这张要看见：筛选行 + 待答段 + 已答段（答过的不消失）。
      ['看板', '列视图', 'qn-list', 'qnlist'],
      // 2026-12-31（卡 1231 · 付费入口统一）：已批准卷的“继续上次规划”
      ['看板', '列视图', 'qn-continue-plan', 'qncontinue'],
      // 2026-11-15：问卷弹窗**从来没有过任何截图** —— 而这一轮刚给它加了「我的意见」三态。
      // 没被拍过的界面 = 从没被看过的界面（作战计划页就是这么攒出"一坨"的）。
      ['看板', '列视图', 'questionnaire-opinion', 'qnopinion'],
      // 2026-12-14（拆组件第四刀）：输入框（改一句/反问/作废）抽成 QnEditBox 后的样子。
      ['看板', '列视图', 'questionnaire-edit', 'qnedit'],
      // 2026-12-14（拆组件第五刀）：整卷视图（一叠题卡）—— 两处题面已共用 QnQuestion。
      ['看板', '列视图', 'questionnaire-all', 'qnall'],
      // 2026-12-01：需求锁定书（已批准卷 → 已锁定 / 未决分开的下游依据）
      ['看板', '列视图', 'questionnaire-lock', 'qnlock'],
      // 2026-11-08：日志「关联任务」候选按项目分组（暮雨：“实战中就是不可用”那一条的成品）。
      ['日志', '', 'log-task-groups', 'logtask'],
      // 2026-11-13（卡 2b1e3d59）：**搜索态**的平铺列表 —— 与上面那张分组态是一对。
      // 为什么必须单独拍：这一版改的核心是"有词就切成定位态、按相关度排、行内标出命中字段"，
      // 而分组态那张图里**一条搜索词都没有**，肉眼根本看不出检索被改过。
      ['日志', '', 'log-task-search', 'logtasksearch'],
      // 2026-11-14（暮雨："旁边单独挂一个展开的面板，里面可以按项目按状态等筛选"）：
      // 独立面板的**成品态** —— 两栏并排 + 五层筛选 + 行内带项目/优先级。
      // ⚠ 这一刀上轮一张没拍过，所以当时只能靠断言自证；这次必须目检。
      ['日志', '', 'log-task-panel', 'logtaskpanel'],
      // 面板**筛出态**：按状态 + 标签收窄后只剩一张 —— 用来目检"筛选真的在收窄"与「N 层筛选」。
      ['日志', '', 'log-task-panel-filtered', 'logtaskpanelf'],
      // 2026-11-08：返工台横幅整个删掉之后，看板顶部不再出现任何条子（有驳回卡也不冒）。
      ['看板', '列表视图', 'board-no-rework-banner', 'norw'],
      // 2026-11-08：结构地图一览（行内会出「⏳ N 张提议等你签字」）
      ['项目', '项目墙', 'smap-list', 'smapview'],
      // 2026-12-11 H3：旧“作战计划”项目页签已移除，旧的 planview / plan-lanes / plan-drafts
      // 截图用例一并删除；新规划页的截图由 planning-home / planning-answer 两张接管。
      // 2026-12-06（卡 `方寸--推荐执行--作战计划三栏交接下一-a8e96391`）：推荐执行首屏 ——
      // 一条「推荐先做」+ 3 条建议事项 + 在等谁 + 这次不看。这张图是这一页唯一的证据。
      ['推荐执行', '', 'today-view', 'today'],
      // 2026-12-05（卡 阻塞 v8）：阻塞页三层（停摆 / 挂旗 / 项目本周）
      ['看板', '列视图', 'blockers', 'blockers'],
      // 2026-12-25（筹划 sh-20261223-20lqur）：卡面阻塞角标 + 点开后的在等谁/出处/此项无效。
      ['看板', '列视图', 'blocker-badge', 'blockerbadge'],
      // 2026-12-25：信息卡墙也带阻塞角标（同一份数据，三种摆法不重不漏）。
      ['看板', '信息卡墙', 'board-cards-blocker-badge', 'wallbadge'],
      // 2026-12-19（卡 40e612b6 续作）：项目页旧“让 DSH 做规划…”入口已物理移除，
      // 旧规划派单弹窗（plan-dialog / plan-artifact）不再从项目页进入，对应截图一并移除。
      // 2026-12-05：规划备忘卡详情里的「方案拷问」条（与列表同一判定，卡面只读标红）。
      ['看板', '列视图', 'plan-memo-card', 'planmemocard'],
      // 2026-12-21（拷问第二刀）：卡详情拷问回合状态条 + “深入拷问”入口（只读状态，不自动开付费会话）
      ['看板', '列视图', 'iq-round-card', 'iqroundcard'],
      // 2026-11-12：核心判词输入框 —— 已于 2026-11-14 **整块拆除**
      //（暮雨：「判词未通过，从来意义不大，根本看不懂」）。这条用例随之删掉，
      // 不要再加回来；拆除理由与守卫见 scripts/test/e2e-verdict-gap.cjs。
    ]
    // 2026-10-30：只重拍某几张（改完一处视觉，不必把 40 张全跑一遍）：
    //   FC_SHOT_ONLY="rice,rice-plot" node scripts/test/e2e-renderer-web.cjs --shots
    const ONLY = String(process.env.FC_SHOT_ONLY || '').split(',').map((s) => s.trim()).filter(Boolean)
    const CASES = (ONLY.length ? CASES_ALL.filter((c) => ONLY.includes(c[2])) : CASES_ALL)
    // 2026-10-31：`FC_SHOT_ONLY` 写错名字 / 没匹配到任何用例时，旧逻辑会**静默零产出并退出 0**
    // ——“一张没拍”被当成成功，正是"截图脚本坏了却没人知道"的那类假绿。这里显式失败。
    if (!CASES.length) {
      console.error('FAIL  没有任何截图用例被选中（FC_SHOT_ONLY=' + ONLY.join(',') + '）')
      process.exit(2)
    }
    const SEED_TODOS = [
      '多视图断言用：这是一条刻意写得很长的待办标题，用来验证卡片网格里标题最多三行不截断',
      '去便利店买咖啡豆',
      '把导出五件套的 README 补一版',
      '核对 029 结构地图的最后核实日期',
      '给看板列表视图补一条“空分区不画空框”的截图',
      '复盘上周的 EBUSY 环境问题',
    ]
    // FC_SHOT_THEME=<id>：整套截图换个主题拍（2026-09-29 用户第 4 条）——
    // 主题是纯 CSS 令牌，但"看着对不对"仍然只能靠真渲染截图目检。
const THEME_SHOT = process.env.FC_SHOT_THEME || ''
/**
 * 2026-12-14（用户：点错派单，同一条日志开了两个会话）：重复派单确认弹窗的夹具 ——
 * “这条日志已经派出过 2 次，最近一次被 DSH 接单”的真实形状（时间/会话 id/上次结论）。
 */
const SHOT_PRIOR = {
  ok: true,
  count: 2,
  last: {
    at: '2026-12-14T11:20:00.000Z', file: 'dispatch-demo-shot-20261214112000.md', project: 'demo-shot',
    kind: 'work', logId: 'log-shot-dup', sessionId: '', status: '在跑',
    reason: '还在队列里没人取走', conclusion: '', turns: 0, sessionFile: '',
  },
  lastAccepted: {
    at: '2026-12-14T11:17:55.000Z', file: 'dispatch-demo-shot-20261214111748.md', project: 'demo-shot',
    kind: 'work', logId: 'log-shot-dup', sessionId: 'fangcun-dispatch-mxn6i6jo-gpcqhlhp', status: '在跑',
    reason: '最后一轮没收口', conclusion: '上次写到一半：判据还没跑，先补了 2 个文件。',
    turns: 3, sessionFile: 'C:/Users/x/.dsh/sessions/--E-CODE-CangKu-fangcun--/fangcun-dispatch-mxn6i6jo-gpcqhlhp/session.v4.jsonl.zstd',
  },
}
    const driver = (page, view, extra) => `
;(async () => {
  // 截图基线可复现（2026-12-03）：把过渡 / 动画 / 光标闪烁全停掉。
  // 不这么做，同一份代码连跑两次也会拍到 active 态过渡到一半（before≠after 的假红）。
  const __freeze = document.createElement('style')
  __freeze.textContent = '*,*::before,*::after{transition:none!important;animation:none!important;caret-color:transparent!important}'
  document.head.appendChild(__freeze)
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
  const all = (s) => Array.prototype.slice.call(document.querySelectorAll(s))
  const clickText = (t) => {
    let b = all('button, .vbtn').find((e) => (e.textContent || '').trim() === t)
    // 2026-11-30：页签带角标时 textContent 是「记忆 1」—— 精确匹配会点不到，
    // 于是 memory-view 那张截图拍的其实是看板（本轮实测）。补一次前缀匹配。
    if (!b) b = all('button, .vbtn').find((e) => (e.textContent || '').trim().indexOf(t) === 0)
    if (b) b.click()
    return !!b
  }
  ${THEME_SHOT ? `document.documentElement.dataset.theme = ${JSON.stringify(THEME_SHOT)}; await sleep(250);` : ''}
  ${page === '设置' ? `(() => { const g = document.querySelector('button[aria-label="设置"]'); if (g) g.click() })()` : `clickText(${JSON.stringify(page)})`}; await sleep(${page === '设置' ? 1000 : 600})
  ${(extra === 'signhints' || extra === 'todoentry' || extra === 'signreview' || extra === 'cardsignapprove' || extra === 'cardsignsmap') ? `
  // 2026-12-26（卡 f92cc012）：签字样卡 —— 待审批 1 张 + 结构地图提案 1 张；
  // 默认夹具里已有待验收 2 张、阶段卡 P1“待裁决”1 张 → 四类签字都有数。
  {
    const orig = window.__fcTest.tasks()
    const mk = (id, title, st, tags, body) => ({
      id, title, status: st, priority: '中', project: 'demo', tags: tags || [], body: body || '',
      fm: { id, title, status: st, priority: '中', project: 'demo', tags: tags || [] },
      path: 'C:/mock/task-data/' + id + '.md',
    })
    window.__fcTest.setTasks(orig.concat([
      mk('sign-shot-approve', '等你签字的待审批样卡', '待审批'),
      mk('sign-shot-smap', '结构地图更新 · 演示项目', '待审批', ['结构地图'],
        '# 结构地图更新提议\\n\\n## 新版结构地图\\n\\n> 最后核实：2026-12-26\\n\\n- 模块清单：看板 / 日志 / 问卷\\n- 主数据流：读卡 → 裁决 → 写回\\n\\n## 批准后怎么落地\\n\\n把这张卡移到“完成”= 你签字。'),
    ]))
    clickText('待办'); await sleep(300); clickText(${JSON.stringify(page)}); await sleep(500)
  }
  ` : ''}
  ${page === '待办' ? `
  // 假后端的待办是空的 —— 先造几条，"方块卡片"才有东西可看（含一条超长标题）
  const seeds = ${JSON.stringify(SEED_TODOS)}
  // 2026-09-29 用户第 1 条：小框（+ 添加）已移除 —— 只能走唯一入口“＋ 新建待办”大框
  for (const t of seeds) {
    const nb = all('main.todos-view .todos-ctrls button').find((x) => x.textContent.indexOf('新建待办') >= 0)
    if (!nb) break
    nb.click()
    await sleep(200)
    const ta = all('#todo-edit-modal textarea')[0]
    if (!ta) break
    ta.value = t
    ta.dispatchEvent(new Event('input', { bubbles: true }))
    const sb = all('#todo-edit-modal button').find((x) => (x.textContent || '').trim() === '保存')
    if (sb) sb.click()
    await sleep(260)
  }
  await sleep(500)` : ''}
  const b = all('.pagehead button.vsb').find((x) => x.textContent.indexOf(${JSON.stringify(view)}) >= 0)
  if (b) b.click()
  await sleep(1000)
  ${extra === 'shapetalking' ? `
  // 点第二条筹划（还在聊）—— 目检 DSH 对话中的状态，不摆选项，只等出稿。
  const shRecs = all('[data-shape-record]')
  if (shRecs[1]) { shRecs[1].click(); await sleep(700) }
  ` : ''}
  ${extra === 'shapepaused' ? `
  // 2026-12-31（卡 1231）：给第二条筹划盖上暂停标记（DSH 面板点了“暂停筹划”），再点开看详情。
  {
    const cur = window.__fcTest.shapes()
    window.__fcTest.setShapes(cur.map((s) => s.id === 'sh-20261222-demo2'
      ? Object.assign({}, s, { pausedAt: '2026-12-31T01:00:00.000Z' }) : s))
    await sleep(3000)
    const recP = document.querySelector('[data-shape-record="sh-20261222-demo2"]')
    if (recP) { recP.click(); await sleep(700) }
    const headEl = document.querySelector('[data-shape-status]')
    if (headEl && headEl.scrollIntoView) headEl.scrollIntoView({ block: 'start' })
    await sleep(400)
  }
  ` : ''}
  ${extra === 'shapesigned' || extra === 'shapelink' ? `
  // 2026-12-22：签收后的入口 —— 挂到已有项目 / 新建项目；截图里要能看到“挂到已有项目”。
  const shFirst = window.__fcTest.shapes().find((s) => s.id === 'sh-20261222-demo')
  if (shFirst) {
    window.__fcTest.setShapes(window.__fcTest.shapes().map((s) => s.id === 'sh-20261222-demo'
      ? Object.assign({}, s, { status: 'signed', project: '' }) : s))
    await sleep(3000)
    const rec0 = document.querySelector('[data-shape-record="sh-20261222-demo"]')
    if (rec0) { rec0.click(); await sleep(500) }
  }
  ${extra === 'shapelink' ? `
  const linkOpen = document.querySelector('[data-shape-link-open]')
  if (linkOpen) { linkOpen.click(); await sleep(500) }
  const linkRow = document.querySelector('[data-shape-link-modal] [data-shape-link-project="demo"]')
  if (linkRow) { linkRow.click(); await sleep(250) }
  ` : ''}
  ` : ''}
  ${extra === 'shapedispatched' ? `
  // 2026-12-25（问卷 1225-筹划日志与验收联动）：已派单状态 —— 关联日志（对话 + 开工接力）+ 继续派 / 验收按钮
  const shD = window.__fcTest.shapes().find((s) => s.id === 'sh-20261222-demo')
  if (shD) {
    window.__fcTest.setShapes(window.__fcTest.shapes().map((s) => s.id === 'sh-20261222-demo'
      ? Object.assign({}, s, { status: 'dispatched', project: 'demo2', acceptedAt: undefined }) : s))
    window.__fcTest.setLogs([
      { id: 'log-shot-shape-talk', title: '谈筹划：施工调度小工具', project: 'demo2', status: 'completed', project: 'demo2',
        created: '2026-12-25T02:00:00.000Z', content: '由筹划页派给 DSH 开始对话。', fromShape: 'sh-20261222-demo' },
      { id: 'log-shot-shape-work', title: '开工接力：施工调度小工具', project: 'demo2', status: 'active', running: true,
        created: '2026-12-25T03:00:00.000Z', content: '由筹划页派给 DSH 开工（接力上一轮）。', fromShape: 'sh-20261222-demo',
        continueFrom: 'log-shot-shape-talk', nextSteps: '下一轮：把导出补上' },
    ])
    await sleep(3000)
    const recD = document.querySelector('[data-shape-record="sh-20261222-demo"]')
    if (recD) { recD.click(); await sleep(700) }
  }
  ` : ''}
  ${extra === 'shapeexternal' ? `
  // 2026-12-27：已通过“派给其他 AI（复制提示词）”派单的筹划。
  // 旧记录没有 dispatchAgent 字段，靠关联日志的 agentName 识别执行方。
  const shExt = window.__fcTest.shapes().find((s) => s.id === 'sh-20261222-demo')
  if (shExt) {
    window.__fcTest.setShapes(window.__fcTest.shapes().map((s) => s.id === 'sh-20261222-demo'
      ? Object.assign({}, s, { status: 'dispatched', project: 'demo2', acceptedAt: undefined, dispatchAgent: undefined }) : s))
    window.__fcTest.setLogs([
      { id: 'log-shot-shape-talk-ext', title: '谈筹划：施工调度小工具', project: 'demo2', status: 'completed',
        created: '2026-12-27T02:00:00.000Z', content: '由筹划页派给 DSH 开始对话。', fromShape: 'sh-20261222-demo' },
      { id: 'log-shot-shape-ext', title: '开工接力（其他 AI）：施工调度小工具', project: 'demo2', status: 'active', running: true,
        created: '2026-12-27T03:00:00.000Z', content: '由筹划页复制开工提示词，派给其他 AI（接力上一轮）。',
        fromShape: 'sh-20261222-demo', continueFrom: 'log-shot-shape-talk-ext', agentName: '其他 AI',
        nextSteps: '其他 AI 做完后，把结果和下一步写回本日志；回来在筹划页验收。' },
    ])
    await sleep(3000)
    const recExt = document.querySelector('[data-shape-record="sh-20261222-demo"]')
    if (recExt) { recExt.click(); await sleep(700) }
  }
  ` : ''}
  ${extra === 'shapesignmodal' ? `
  // 2026-12-27（问卷 1227 S1=C）：签收前确认 —— 列出要一起完成的“谈筹划”日志
  const shS = window.__fcTest.shapes().find((s) => s.id === 'sh-20261222-demo')
  if (shS) {
    window.__fcTest.setLogs([
      { id: 'log-shot-shape-talk2', title: '谈筹划：施工调度小工具', project: 'demo2', status: 'active',
        created: '2026-12-25T02:00:00.000Z', content: '由筹划页派给 DSH 开始对话。', fromShape: 'sh-20261222-demo' },
    ])
    window.__fcTest.setShapes(window.__fcTest.shapes().map((s) => s.id === 'sh-20261222-demo'
      ? Object.assign({}, s, { status: 'ready', project: '' }) : s))
    await sleep(3000)
    const recS = document.querySelector('[data-shape-record="sh-20261222-demo"]')
    if (recS) { recS.click(); await sleep(700) }
    const signS = document.querySelector('[data-shape-sign]')
    if (signS) { signS.click(); await sleep(500) }
  }
  ` : ''}
  ${extra === 'shapeacceptchecks' ? `
  // 2026-12-30（卡 1229 筹划验收加机检 · 先 A）：验收确认里“先跑判据”→ 2 条判据结果（桩返回通过）
  const recAcc = document.querySelector('[data-shape-record="sh-20261222-demo"]')
  if (recAcc) { recAcc.click(); await sleep(600) }
  const accBtn2 = document.querySelector('[data-shape-accept]')
  if (accBtn2) { accBtn2.click(); await sleep(500) }
  const runAcc2 = document.querySelector('[data-shape-acceptance-run]')
  if (runAcc2) { runAcc2.click(); await sleep(700) }
  ` : ''}
  ${extra === 'shapeacceptlists' ? `
  // 2026-12-30（卡 1229 筹划验收加机检 · B）：详情“验收标准”下的机检判据 / 人检条目列表
  const recL = document.querySelector('[data-shape-record="sh-20261222-demo"]')
  if (recL) { recL.click(); await sleep(700) }
  const listEl = document.querySelector('[data-shape-acceptance-check-list]')
  if (listEl && typeof listEl.scrollIntoView === 'function') { listEl.scrollIntoView({ block: 'center' }); await sleep(400) }
  ` : ''}
  ${extra === 'plananswer' ? `
  // 规划页页内答题完成态：先切到“问卷”页签（默认停在“计划”，不再整页像问卷）；
  // q1 选 B、q2 填字，下一步应变成“提交这一卷”。
  const pqTab = all('[data-planning-tabs] button').find((x) => (x.textContent || '').indexOf('问卷') >= 0)
  if (pqTab) { pqTab.click(); await sleep(400) }
  const pa1 = document.querySelector('[data-planning-questions] [data-q-id="q1"] [data-q-opt="B"]')
  if (pa1) pa1.click()
  await sleep(500)
  const pa2 = document.querySelector('[data-planning-questions] [data-q-id="q2"] [data-q-opt="A"]')
  if (pa2) pa2.click()
  await sleep(800)` : ''}
  ${extra === 'planq' ? `
  // 2026-12-19 规划页：在“想先问什么”输入框里填一句真人会问的话（不点派单，避免弹费用确认）。
  const pjDemo2 = document.querySelector('[data-planning-project="demo"]')
  if (pjDemo2) { pjDemo2.click(); await sleep(300) }
  const pq = document.querySelector('[data-planning-question]')
  if (pq) {
    pq.value = '这个项目现在最该先做什么？'
    pq.dispatchEvent(new Event('input', { bubbles: true }))
  }
  await sleep(500)` : ''}
  ${extra === 'plantasks' ? `
  // 2026-12-11：规划页“任务”页签 —— 项目卡表，不再只有问卷。
  const ptTab = all('[data-planning-tabs] button').find((x) => (x.textContent || '').indexOf('任务') >= 0)
  if (ptTab) { ptTab.click(); await sleep(500) }` : ''}
  ${extra === 'plannext' || extra === 'plannextcard' ? `
  // 2026-12-15（卡 7703adbd · 执行链）：造“规划已批准”的状态，再看计划页有没有施工入口。
  if (window.__fcTest?.setPlanningPlanApproved) {
    window.__fcTest.setPlanningPlanApproved(true)
    window.__fcTest.setPlanningCurrentTask(${extra === 'plannextcard'
      ? `{ exists: true, id: 'task-demo-build-001', title: '施工：先把规划页面板补到可读', status: '待办', updated: '2026-12-15T01:00:00.000Z' }`
      : 'null'})
  }
  // 切走再切回来 = 让规划总览按新状态重读（光改后端夹具，页面不会自己变）。
  clickText('看板'); await sleep(500)
  clickText('规划'); await sleep(1000)
  // 不额外滚动：改前/改后是同视口同滚动位置，比较才成立。
  ` : ''}
  ${extra === 'planedit' ? `
  // 2026-12-16：规划产物“编辑规划”面板 —— 真读全文后出现可改的 Markdown。
  const editBtn = all('[data-planning-plan] button').find((b) => (b.textContent || '').trim() === '编辑规划')
  if (editBtn) { editBtn.click(); await sleep(800) }` : ''}
  ${extra === 'planreject' ? `
  // 2026-12-16：规划产物“否决规划”面板 —— 必填理由（否决不是一键删除）。
  const rejBtn = all('[data-planning-plan] button').find((b) => (b.textContent || '').trim() === '否决规划')
  if (rejBtn) { rejBtn.click(); await sleep(500) }
  const rejTa = document.querySelector('[data-plan-reject-reason]')
  if (rejTa) {
    rejTa.value = '这不是我要的规划，切片不对'
    rejTa.dispatchEvent(new Event('input', { bubbles: true }))
  }
  await sleep(400)` : ''}
  ${extra === 'planread' || extra === 'planapproveconfirm' ? `
  // 2026-12-16（用户：批准无确认、看不到全文、批准后无撤回）：
  // 先把演示问卷答完并提交批准，免得“问卷闸”把批准按钮禁用；再打开规划全文阅读器。
  if (window.__fcTest && window.tegula) {
    try {
      await window.tegula.questionnaireSaveAnswers('1211-demo', { q1: { kind: 'pick', k: 'A' }, q2: { kind: 'pick', k: 'A' } })
      await window.tegula.questionnaireApprove('1211-demo')
    } catch {}
    clickText('看板'); await sleep(400); clickText('规划'); await sleep(1000)
  }
  const pr = all('[data-planning-plan] button').find((x) => /阅读并批准/.test(x.textContent || ''))
  if (pr) { pr.click(); await sleep(1000) }
  ${extra === 'planapproveconfirm' ? `
  const pa = document.querySelector('[data-plan-reader] [data-plan-reader-approve]')
  if (pa && !pa.disabled) { pa.click(); await sleep(500) }
  ` : ''}` : ''}
  ${extra === 'projectsearch' ? `
  // 2026-12-11：规划页“项目内搜索”—— 同一面板，作用域限定当前项目。
  const psBtn = all('[data-planning-quick] button').find((x) => (x.textContent || '').indexOf('项目内搜索') >= 0)
  if (psBtn) { psBtn.click(); await sleep(700) }
  const psInput = document.querySelector('[aria-label="全局搜索"] input')
  if (psInput) {
    psInput.value = '演示'
    psInput.dispatchEvent(new Event('input', { bubbles: true }))
  }
  await sleep(900)` : ''}
  ${extra === 'planactivity' || extra === 'planassets' ? `
  // 2026-12-11：项目工作台“动态 / 资料”页签。
  const wantTab = ${extra === 'planactivity' ? "'动态'" : "'资料'"}
  const waTab = all('[data-planning-tabs] button').find((x) => (x.textContent || '').indexOf(wantTab) >= 0)
  if (waTab) { waTab.click(); await sleep(600) }` : ''}
  ${extra === 'plantemplates' ? `
  // 2026-12-13（S-03）：切到“资料”，滚到项目模板卡再拍。
  const tplTab = all('[data-planning-tabs] button').find((x) => (x.textContent || '').indexOf('资料') >= 0)
  if (tplTab) { tplTab.click(); await sleep(600) }
  const tplCard = document.querySelector('[data-planning-templates]')
  if (tplCard) { tplCard.scrollIntoView({ block: 'center' }); await sleep(400) }
` : ''}
  ${extra === 'planreq' || extra === 'planaccept' ? `
  // 2026-12-15：需求页签 / 验收页签。
  const wantTab2 = ${extra === 'planreq' ? "'需求'" : "'验收'"}
  const tabBtn2 = all('[data-planning-tabs] button').find((x) => (x.textContent || '').trim().indexOf(wantTab2) >= 0)
  if (tabBtn2) { tabBtn2.click(); await sleep(600) }
` : ''}
  ${extra === 'planjudge' ? `
  // 2026-12-17：判定器在概览页签（默认停在计划）。
  const pjTab = all('[data-planning-tabs] button').find((x) => (x.textContent || '').trim() === '概览')
  if (pjTab) { pjTab.click(); await sleep(500) }
` : ''}
  ${extra === 'projnewclean' ? `
  // 2026-12-15（用户指正）：新建项目只登记项目本身；弹窗里不该再有五套规划模板。
  const npb2 = all('button').find((b) => (b.textContent || '').trim().indexOf('新建项目') >= 0)
  if (npb2) { npb2.click(); await sleep(400) }
` : ''}
  ${extra === 'gs' ? `
  // 2026-12-11：Ctrl+K 全局搜索 —— 输入“演示”，等四源结果面板出来。
  document.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', ctrlKey: true, bubbles: true, cancelable: true }))
  await sleep(500)
  const gsInput = document.querySelector('[aria-label="全局搜索"] input')
  if (gsInput) {
    gsInput.value = '演示'
    gsInput.dispatchEvent(new Event('input', { bubbles: true }))
  }
  await sleep(1000)` : ''}
  ${extra === 'memprojects' ? `
  // 记忆页 →“项目记忆”子页签；选第一项（夹具里是方寸草稿）
  const memTab = all('.mem-tabs button').find((x) => (x.textContent || '').indexOf('项目记忆') === 0)
  if (memTab) memTab.click()
  await sleep(600)
  const pmFirst = document.querySelector('.pm-item')
  if (pmFirst) pmFirst.click()
  await sleep(600)` : ''}
  ${extra === 'projmementry' || extra === 'projmemjump' ? `
  // 概览卡墙 → 点第一张项目卡，进入详情；“项目记忆 →”入口只在详情里
  const pcard = document.querySelector('.ocard')
  if (pcard) pcard.click()
  await sleep(700)` : ''}
  ${extra === 'projmemjump' ? `
  // 项目页“🧠 项目记忆 →”：点了必须真的到记忆页的项目记忆子页签
  const memEntry = all('button').find((x) => (x.textContent || '').indexOf('项目记忆') >= 0)
  if (memEntry) memEntry.click()
  await sleep(900)
  const pmFirst2 = document.querySelector('.pm-item')
  if (pmFirst2) pmFirst2.click()
  await sleep(600)` : ''}
  ${extra === 'nc' ? `
  // 通知中心（2026-10-31 拆成 components/NotificationCenter.vue 后补首张截图证据）
  // ⚠ 铃铛是 v-if="ncReady"，而且**不在 #bar 里**（在页签/操作那一行）—— 按全局 .nc-bell 找；
  //   刚挂载时它可能还没出现，点早了等于没点。所以“面板还没出现就再点一次”重试，
  //   且**只在没打开时**点，避免第二次把面板关掉。
  if (window.__fcTest && window.__fcTest.setNotifications) {
    const t = new Date().toISOString()
    window.__fcTest.setNotifications([
      { id: 'nc-shot-1', type: 'task-stalled', level: 'warning', title: '任务没动静：数据迁移脚本',
        body: '任务文件已 72 小时没有任何写入', sourceId: 'shot-task-1', key: 'stalled',
        read: false, createdAt: t, updatedAt: t },
      { id: 'nc-shot-2', type: 'todo-due', level: 'warning', title: '待办到期：整理 0.6.0 交付清单',
        body: '今天到期', sourceId: 'shot-todo-1', key: 'due',
        read: false, createdAt: t, updatedAt: t },
      { id: 'nc-shot-3', type: 'backup-failed', level: 'error', title: '备份失败：磁盘空间不足',
        body: '上次备份跳过 3 个文件', sourceId: '', key: 'backup',
        read: true, createdAt: t, updatedAt: t },
    ])
  }
  for (let i = 0; i < 20 && !document.querySelector('.nc-wrap'); i++) {
    const bell = document.querySelector('.nc-bell')
    if (bell) bell.click()
    await sleep(200)
  }
  await sleep(700)` : ''}
  ${extra === 'chain' || extra === 'relay' ? `
  // 日志接力（第 3 条方案二）：先灌一条真链 A(已完成) → B(进行中)，再重进日志页
  window.__fcTest.setLogs([
    { id: 'log-relay-a', title: '接力源·问题清单', content: '列出14条问题', status: 'completed', project: 'demo',
      created: '2026-09-27T00:00:00.000Z', nextSteps: '清单勾选状态回写、批注导出格式、跨文件引用跳转',
      taskIds: ['task-relay'], agentName: 'hermes' },
    { id: 'log-relay-b', title: '接力后·功能性调整', content: '改三处', status: 'active', running: true, project: 'demo',
      created: '2026-09-29T00:00:00.000Z', continueFrom: 'log-relay-a', agentName: 'hermes', prevAgentName: 'DSH' },
    { id: 'log-relay-c', title: '孤立日志', content: '与链无关', status: 'active', project: 'demo',
      created: '2026-09-28T00:00:00.000Z' },
  ])
  clickText('看板'); await sleep(450); clickText('日志'); await sleep(700)
  ${extra === 'chain' ? `clickText('按链'); await sleep(700)` : `const rb = all('.relay-btn')[0]; if (rb) rb.click(); await sleep(700)
  // 2026-12-06（暮雨：「日志接力不能改优先级……还在逼我先创建再改」）：
  // 接力框里必须能直接改优先级。这张图的判据是**下拉停在"高"**（源日志没标优先级，
  // 继承默认是不标）—— 证明改的是新日志，且不必先建完再点编辑。
  const rp = document.querySelector('[data-relay-prio]')
  if (rp) { rp.value = '高'; rp.dispatchEvent(new Event('change', { bubbles: true })) }
  await sleep(350)`}` : ''}
  ${extra === 'todobatch' || extra === 'trashbatch' ? `
  // 待办/回收站多选（2026-09-30 用户补充）：先灌数据，重进页签，开多选并点两张
  ${extra === 'todobatch'
    ? `window.__fcTest.setTodos([
    { id: 'td-1', title: '多选截图：第一件事', priority: '高', done: false, created: 1 },
    { id: 'td-2', title: '多选截图：第二件事', priority: '中', done: false, created: 2 },
    { id: 'td-3', title: '多选截图：已完成的旧事', priority: '低', done: true, created: 3 },
  ])`
    : `window.__fcTest.setTrash([
    { name: 'task-trash-a.md', id: 'task-trash-a', title: '回收站多选截图：甲', status: '完成', project: '', bytes: 2048, mtime: Date.now() },
    { name: 'task-trash-b.md', id: 'task-trash-b', title: '回收站多选截图：乙', status: '待办', project: 'demo', bytes: 1024, mtime: Date.now() },
  ])`}
  clickText('看板'); await sleep(450); clickText(${JSON.stringify(page)}); await sleep(700)
  const bb = all('.batch-mode-btn').find((x) => (x.textContent || '').indexOf('多选') >= 0)
  if (bb) bb.click()
  await sleep(500)
  ${extra === 'todobatch'
    ? `const its = all('.todos-view .todo-item'); if (its[0]) its[0].click(); await sleep(200); if (its[1]) its[1].click()`
    : `const its = all('.trash-view .trash-main'); if (its[0]) its[0].click(); await sleep(200); if (its[1]) its[1].click()`}
  await sleep(500)` : ''}
  ${extra === 'calassignmodal' ? `
  // 2026-12-30（裸 button 第四批）：灌一条带到期日的待办 → 待办行尾点 📅 → 拍“指派时间”弹窗。
  window.__fcTest.setTodos([
    { id: 'td-cal1', title: '指派时间弹窗样例：把交付日期定下来', priority: '高', done: false,
      due: '2026-12-31', createdAt: '2026-12-30T01:00:00.000Z', updatedAt: '2026-12-30T01:00:00.000Z' },
  ])
  clickText('看板'); await sleep(450); clickText('待办'); await sleep(700)
  const cab = document.querySelector('main.todos-view .todo-assign')
  if (cab) { cab.click(); await sleep(600) }
` : ''}
  ${extra === 'todoconv' ? `
  // 2026-12-19 返工：已转出源待办展开后在页面底部单独成区，不混进主列表
  window.__fcTest.setTodos([
    { id: 'tc-1', title: '已转出的源待办：折叠在下方单独区域', done: false, priority: '中', converted: 'log_demo_conv', createdAt: '2026-12-19T01:00:00.000Z', updatedAt: '2026-12-19T01:00:00.000Z' },
    { id: 'tc-2', title: '普通待办：主列表里保留这一条', done: false, priority: '高', createdAt: '2026-12-19T01:00:00.000Z', updatedAt: '2026-12-19T01:00:00.000Z' },
  ])
  clickText('看板'); await sleep(450); clickText('待办'); await sleep(700)
  const tfb = all('.todos-converted-fold button').find(x => (x.textContent || '').indexOf('已转出') >= 0)
  if (tfb) tfb.click()
  await sleep(500)` : ''}
  ${extra === 'todoconfirm' ? `
  // 2026-12-19 返工：删除先开应用内确认框（不是原生 window.confirm）
  window.__fcTest.setTodos([
    { id: 'tdc-1', title: '待删除的待办：应用内确认框', done: false, priority: '中', createdAt: '2026-12-19T01:00:00.000Z', updatedAt: '2026-12-19T01:00:00.000Z' },
  ])
  clickText('看板'); await sleep(450); clickText('待办'); await sleep(700)
  const tdb = document.querySelector('.todos-view .todo-del')
  if (tdb) tdb.click()
  await sleep(500)` : ''}
  ${extra === 'decshadow' ? `
  // 外观“阴影”档（2026-10-31）：决策页的 Card/Button 此前读 Tailwind shadow-[var(...)]，
  // 被当成"阴影颜色"解析 → 计算值永远 none；改成 .ui-elev-1 后这里必须真的浮起来。
  document.documentElement.dataset.appearance = 'shadow'
  await sleep(450)
` : ''}
  ${extra === 'decact' ? `
  // 决策卡交互（2026-10-12；2026-10-14 改走 data-dec 钩子 —— 视图已切到 components/DecisionBoard.vue）：
  // 记一条新决策 → 改 D-001 状态 → 筛“已撤销”——三步全真链路（mock IPC）
  const decMain = all('[data-dec="add-input"]')[0]
  if (decMain) {
    decMain.value = 'e2e 交互：这条决策是测试记的'
    decMain.dispatchEvent(new Event('input', { bubbles: true }))
    await sleep(150)
  }
  const decAddBtn = all('.decisions-view button').find((b) => (b.textContent || '').trim() === '记下')
  if (decAddBtn) decAddBtn.click()
  await sleep(500)
  const decSel = all('[data-dec="status"]')[0]
  if (decSel) {
    decSel.value = '已撤销'
    decSel.dispatchEvent(new Event('change', { bubbles: true }))
    await sleep(500)
  }
  const decF = all('[data-dec="tab"]').find((x) => (x.textContent || '').trim().indexOf('已撤销') === 0)
  // ⚠ reka-ui TabsTrigger 只认 mousedown（源码里没有 click 处理）—— 合成 .click() 点了等于没点
  if (decF) decF.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))
  if (decF) decF.click()
  await sleep(500)` : ''}
  ${extra === 'decsup' ? `
  // 2026-12-13：S-02 ADR —— 点第一行的“取代…”，把“选新决定 + 确认取代”那条拍下来。
  // 决策列表是异步加载的：等按钮真出现再点，别拍一张“什么都没发生”的图。
  let supBtn = null
  for (let i = 0; i < 16 && !supBtn; i++) {
    await sleep(250)
    supBtn = document.querySelector('[data-dec="supersede"]')
  }
  if (supBtn) {
    supBtn.scrollIntoView({ block: 'center' })
    supBtn.click()
    for (let i = 0; i < 12 && !document.querySelector('[data-dec="supersede-panel"]'); i++) await sleep(200)
  }
  await sleep(300)
` : ''}
  ${extra === 'decamend' ? `
  // 2026-12-13：S-02 amended —— 点“修正…”，填“哪一部分”，拍选择条。
  let amendBtn = null
  for (let i = 0; i < 16 && !amendBtn; i++) {
    await sleep(250)
    amendBtn = document.querySelector('[data-dec="amend"]')
  }
  if (amendBtn) {
    amendBtn.scrollIntoView({ block: 'center' })
    amendBtn.click()
    for (let i = 0; i < 12 && !document.querySelector('[data-dec="amend-panel"]'); i++) await sleep(200)
    const part = document.querySelector('[data-dec="amend-part"]')
    if (part) {
      part.value = '只推翻第 2 条'
      part.dispatchEvent(new Event('input', { bubbles: true }))
    }
  }
  await sleep(300)
` : ''}
  ${extra === 'askans' ? `
  // 随问（2026-10-22 · 03 任务一）：点一个常用问题，把"问出来的答案"拍下来
  const chip = all('.ask-view .ask-chip').find((x) => (x.textContent || '').trim() === '欠着什么')
  if (chip) chip.click()
  await sleep(1200)` : ''}
  ${extra === 'logpurge' ? `
  // 清理归档框（2026-10-31）：点“清理归档…”→ 点“预览命中”，把命中清单拍下来。
  // 目检点：说明文案、日期行、三个按钮、预览条数与标题列表都在。
  const lpb = all('button').find((b) => (b.textContent || '').indexOf('清理归档') >= 0)
  if (lpb) lpb.click()
  await sleep(500)
  const lpv = all('#log-purge-modal button').find((b) => (b.textContent || '').trim() === '预览命中')
  if (lpv) lpv.click()
  await sleep(500)` : ''}
  ${extra === 'pmclean' ? `
  // 2026-11-14：方针弹窗拆掉「核心判词」后目检 —— 拆东西最容易留半块。
  clickText('项目'); await sleep(700)
  const pvTileC = all('#board.pv .tile:not(.tile-add)')[0]
  const pvBtnC = pvTileC ? Array.from(pvTileC.querySelectorAll('button')).find((b) => /方针/.test(b.textContent || '')) : null
  if (pvBtnC) pvBtnC.click()
  await sleep(900)
  // 把使命腾空，好看到「从 README 取一句」（有内容时那个按钮正确地不显示）
  if (window.__fcTest.setPolicies) {
    window.__fcTest.setPolicies({ demo: { mission: '（未填写）', goal: '', scenario: '', boundary: '', structureMap: '' } })
  }
  const cancelB = Array.from(document.querySelectorAll('#policy-modal .acts button')).find((b) => /取消/.test(b.textContent || ''))
  if (cancelB) cancelB.click()
  await sleep(300)
  const t2 = all('#board.pv .tile:not(.tile-add)')[0]
  const b2 = t2 ? Array.from(t2.querySelectorAll('button')).find((b) => /方针/.test(b.textContent || '')) : null
  if (b2) b2.click()
  await sleep(700)
  const pm = document.querySelector('#policy-modal')
  if (pm) pm.scrollTo(0, 0)
  await sleep(300)
` : ''}
  ${extra === 'logpreview' ? `
  // 日志只读预览（2026-10-31）：点第一张日志卡，拍预览弹窗。
  // 目检点：状态徽章 / 标题 / ID / 正文 / 下一步 / 附件区 / 底部按钮。
  const lc = all('.logs-view .log-card')[0]
  if (lc) lc.click()
  await sleep(600)` : ''}
  ${extra === 'toastdispatch' ? `
  // 2026-12-07：把派单成功那条 toast 的真实样子拍下来。
  // 2026-12-08 改：**必须走真的 showToast**（经 __fcTest.showToast 暴露），
  // 不许再直接写死 className —— 那样永远拍不到「类型写错会长什么样」，
  // 而 12-08 的 bug 正是类型写成 'ok'（没有对应 CSS）导致**没有底色、字压在按钮上**。
  // 这张图要证明的是真实路径渲染出来的样子，不是「我能手写一个 class」。
  const show = window.__fcShowToast
  if (typeof show === 'function') {
    show('已发给 DSH → 日志「司天-1206」的下一步 · 日志已标「进行中」'
      + '\\n1804 字 · DSH 正在运行，几秒内会取走', 'success')
  } else {
    // 拿不到真实入口 = 这条用例没生效，**必须肉眼可见地失败**（不许静默拍一张没 toast 的图）。
    const tEl = document.getElementById('toast')
    if (tEl) {
      tEl.textContent = '⚠ 截图像例没生效：window.__fcShowToast 不可用（不是产品的问题）'
      tEl.setAttribute('style', 'position:fixed;right:16px;bottom:16px;z-index:99999;'
        + 'background:#ffe400;color:#000;padding:10px;font:14px sans-serif;opacity:1')
    }
  }
  await sleep(500)` : ''}
  ${extra === 'roverlay' ? `
  // 任务预览弹窗（2026-10-31）：点列视图第一张卡，把详情弹窗拍下来。
  // 目检点：标题状态、元信息行、正文、关联日志、底部“流转 / 操作”两组按钮都在。
  const pcard = all('#board .col > .card')[0]
  if (pcard) pcard.click()
  await sleep(800)` : ''}
  ${extra === 'roverlayreject' ? `
  // 2026-12-31：任务详情里带驳回理由 → 点“改理由” → 展开就地编辑（“保存理由” ok 按钮）
  {
    const curT = window.__fcTest.tasks()
    window.__fcTest.setTasks(curT.map((t) => t.id === 'task-demo-001'
      ? Object.assign({}, t, { status: '待办', reject_at: '2026-12-20T10:00:00.000Z', reject_reason: '验收驳回：保存按钮点不动' })
      : t))
    clickText('待办'); await sleep(400); clickText('看板'); await sleep(800)
    const rc = document.querySelector('#board .card[data-id="task-demo-001"]')
    if (rc) { rc.click(); await sleep(900) }
    const eb = all('#roverlay button').find((b) => (b.textContent || '').trim() === '改理由')
    if (eb) { eb.click(); await sleep(500) }
    const el = document.querySelector('#roverlay .reject-acts')
    if (el && el.scrollIntoView) el.scrollIntoView({ block: 'center' })
    await sleep(400)
  }
  ` : ''}
  ${extra === 'wallbadge' ? `
  // 2026-12-25（筹划 sh-20261223-20lqur）：卡片墙也带阻塞角标；先回列视图点开一张卡再切墙。
  const colBtn = all('.pagehead button.vsb').find((b) => (b.textContent || '').indexOf('列视图') >= 0)
  if (colBtn) { colBtn.click(); await sleep(700) }
  const nbCard = all('#board .col > .card')[0]
  if (nbCard) { nbCard.click(); await sleep(1000) }
  // 详情弹窗的关闭是「点遮罩自己」（@mousedown.self），没有文字按钮 —— 直接对 #roverlay 派发
  const nbOv = document.querySelector('#roverlay')
  if (nbOv) { nbOv.dispatchEvent(new MouseEvent('mousedown', { bubbles: true })); await sleep(500) }
  const cardsBtn = all('.pagehead button.vsb').find((b) => (b.textContent || '').indexOf('信息卡墙') >= 0)
  if (cardsBtn) { cardsBtn.click(); await sleep(900) }
` : ''}
  ${extra === 'blockerbadge' ? `
  // 2026-12-25：点开卡面阻塞角标，拍“在等谁 + 出处 + 此项无效”。
  const blkB = document.querySelector('[data-blk-badge="task-demo-011"]')
  if (blkB) { blkB.click(); await sleep(500) }
` : ''}
  ${extra === 'ctxotherlog' ? `
  // 2026-12-31（卡 1231 · 第十七批）：日志卡右键菜单（.ctx-other，菜单行迁基座 Button）
  // （先等日志列表出来，再在第一条日志卡上派发 contextmenu）
  {
    const lc0 = all('.log-card')[0]
    if (lc0) {
      const r = lc0.getBoundingClientRect()
      lc0.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: Math.round(r.left + 60), clientY: Math.round(r.top + 24) }))
      await sleep(700)
    }
  }
  ` : ''}
  ${extra === 'shapedraftleave' ? `
  // 2026-12-31（卡 1231）：筹划页输入框留一份没发出的草稿 → 切走看板 → 离开确认弹窗
  {
    const taD = document.querySelector('[data-shape-idea]')
    if (taD) {
      taD.value = '离开前还有一份没发出的筹划草稿'
      taD.dispatchEvent(new Event('input', { bubbles: true }))
      await sleep(700)
      clickText('看板')
      await sleep(900)
    }
  }
  ` : ''}
  ${extra === 'appconfirm' ? `
  // 2026-12-31（卡 1231）：设置 → 数据与归档 → 修改目录… → 应用内确认框（停在确认框上）
  {
    const navA = all('#smodal .settings-nav-btn').find((b) => (b.textContent || '').indexOf('数据与归档') >= 0)
    if (navA) { navA.click(); await sleep(450) }
    window.__fcTest.setMigratePick('E:/demo/migrate-target')
    const pickA = all('#smodal button').find((b) => (b.textContent || '').indexOf('修改目录') >= 0)
    if (pickA) pickA.click()
    await sleep(900)
  }
  ` : ''}
  ${extra === 'costconfirm' ? `
  // 2026-12-31（卡 1231）：日志页 “发送给 DSH” 为真花钱入口 → 付费确认弹窗（需 FC_E2E_COST_CONFIRM=1 才弹）
  {
    const cbtn = all('.log-dsh-btn')[0]
    if (cbtn) { cbtn.click(); await sleep(900) }
  }
  ` : ''}
  ${extra === 'taskedit' ? `
  // 2026-12-31（卡 1231）：看板第一张卡 → 详情 → “编辑” → TaskEditModal
  {
    const c0 = document.querySelector('#board .col > .card')
    if (c0) { c0.click(); await sleep(800) }
    const edB = all('#rmodal button').find((b) => (b.textContent || '').trim() === '编辑')
    if (edB) { edB.click(); await sleep(700) }
  }
  ` : ''}
  ${extra === 'undobar' ? `
  // 2026-12-31（卡 1231）：待办勾选 → 当场出现撤销条（点“完成”会开完成日志弹窗，不是直接改状态）
  {
    const chkU = all('.todo-chk').find((c) => !c.checked)
    if (chkU) { chkU.click(); await sleep(900) }
  }
  ` : ''}
  ${extra === 'workorder' ? `
  // 2026-12-31（卡 1231）：决策页“开施工单” → WorkOrderModal
  {
    const woB = all('button').find((b) => (b.textContent || '').trim() === '开施工单')
    if (woB) { woB.click(); await sleep(800) }
  }
  ` : ''}
  ${extra === 'rootiq' ? `
  // 2026-12-31（卡 1231）：决策页先按项目筛选（否则按钮置灰）→ “拷问项目” → RootInterrogationModal
  {
    const pf0 = document.querySelector('[data-dec="proj-filter"]')
    if (pf0) { pf0.click(); await sleep(350) }
    const po0 = document.querySelector('[data-proj-option][data-value="demo"]') || document.querySelector('[data-proj-option]')
    if (po0) { po0.click(); await sleep(350) }
    const iqB = document.querySelector('[data-dec="root-iq"]') || all('button').find((b) => (b.textContent || '').trim() === '拷问项目')
    if (iqB) { iqB.click(); await sleep(800) }
  }
  ` : ''}
  ${extra === 'loggroupconfirm' ? `
  // 2026-12-31（卡 1231）：灌一组主/附属日志 → 点主日志上的“全组完成” → LogGroupConfirmDialog
  window.__fcTest.setLogs([
    { id: 'log-grp-main', title: '主日志·0.5.2 六件事收口', content: '这一轮把日志组重做。', status: 'active', running: true,
      project: 'demo', created: '2026-10-30T03:00:00.000Z', attached: ['log-grp-a'] },
    { id: 'log-grp-a', title: '附属·白屏修复（安装包附件）', content: '渲染进程崩了自动重载一次。', status: 'active',
      project: 'demo', created: '2026-10-30T02:00:00.000Z', agentName: 'DSH' },
  ])
  clickText('看板'); await sleep(400); clickText('日志'); await sleep(750)
  const gdone = document.querySelector('.log-card[data-log-id="log-grp-main"] .lg-done')
  if (gdone) { gdone.click(); await sleep(800) }
  ` : ''}
  ${extra === 'aidoc' ? `
  // 2026-12-31（卡 1231）：项目主从 → “文档拆卡” → AiDocModal
  {
    const docB = all('button').find((b) => (b.textContent || '').indexOf('文档拆卡') >= 0)
    if (docB) { docB.click(); await sleep(800) }
  }
  ` : ''}
  ${extra === 'pvwempty' ? `
  // 2026-12-31（卡 1231）：所有任务设为完成 → 信息卡墙 → 勾“只看未完成” → 全被过滤提示
  {
    const curT0 = window.__fcTest.tasks()
    window.__fcTest.setTasks(curT0.map((t) => Object.assign({}, t, { status: '完成' })))
    clickText('待办'); await sleep(350); clickText('看板'); await sleep(750)
    const cardsV0 = all('.pagehead button.vsb').find((b) => (b.textContent || '').indexOf('信息卡墙') >= 0)
    if (cardsV0) { cardsV0.click(); await sleep(350) }
    const sw0 = document.querySelector('.pvw-switch-chk')
    if (sw0 && !sw0.checked) { sw0.click(); await sleep(900) }
  }
  ` : ''}
  ${extra === 'logprojectpicker' ? `
  // 2026-12-31（卡 1231）：日志卡右键 → “改项目归属…” → LogProjectPicker（skills-btn 列表，按钮高度统一后）
  {
    const lcP = all('.log-card')[0]
    if (lcP) {
      const rP = lcP.getBoundingClientRect()
      lcP.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: Math.round(rP.left + 60), clientY: Math.round(rP.top + 24) }))
      await sleep(650)
      const pick = all('.ctx-menu.ctx-other button').find((b) => (b.textContent || '').indexOf('改项目归属') >= 0)
      if (pick) { pick.click(); await sleep(700) }
    }
  }
  ` : ''}
  ${extra === 'svcpage' ? `
  // 2026-12-31（卡 1231）：服务页在“更多”里 —— 开更多 → 服务
  {
    const mbS = document.querySelector('#views .more-btn')
    if (mbS) { mbS.click(); await sleep(450) }
    const optS = all('.more-pop .more-opt').find((b) => (b.textContent || '').indexOf('服务') >= 0)
    if (optS) { optS.click(); await sleep(900) }
  }
  ` : ''}
  ${extra === 'ctxmenu' ? `
  // 任务卡右键菜单（2026-10-14 第 ④ 步第二单）：在列视图第一张卡上派发 contextmenu，
  // 把 reka-ui ContextMenu 的成品长相拍下来（位置由 floating-ui 给，不是 left/top 内联坐标）
  const cw = all('#board .col > .card')[0]
  if (cw) cw.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 300, clientY: 300 }))
  await sleep(800)` : ''}
  ${extra === 'idealimit' ? `
  // 念头长度上限滑块（2026-10-25）：拉到 15000 —— 截图要能同时看到
  // ① 滑块停在约 3/4 处 ② 右侧数值跟着变成 15,000 字 ③ 两者在同一行
  const sl = all('#smodal .slider')[0]
  if (sl) { sl.value = '15000'; sl.dispatchEvent(new Event('input', { bubbles: true })) }
  await sleep(400)` : ''}
  ${extra === 'lognew' ? `
  // 新建日志 → 在弹窗上派发一次真 paste（带一张 120x80 的 PNG）——
  // 走的是 onLogPaste 的新建态分支（只进内存，不碰 IPC），所以无头里也能看到"待挂 1 个"。
  const nb = all('button').find((b) => (b.textContent || '').indexOf('新建日志') >= 0)
  if (nb) nb.click()
  await sleep(600)
  const modal = document.querySelector('#log-edit-modal')
  if (modal) {
    const blob = await new Promise((res) => {
      const c = document.createElement('canvas')
      c.width = 120; c.height = 80
      const g = c.getContext('2d')
      g.fillStyle = '#7c5cbf'; g.fillRect(0, 0, 120, 80)
      g.fillStyle = '#ffffff'; g.font = '16px sans-serif'; g.fillText('PASTE DEMO', 8, 46)
      c.toBlob(res, 'image/png')
    })
    const dt = new DataTransfer()
    dt.items.add(new File([blob], 'paste-demo.png', { type: 'image/png' }))
    modal.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }))
    await sleep(500)
    // 附件区在弹窗底部（弹窗自己滚动），不滚到底截图里根本看不到
    modal.scrollTop = modal.scrollHeight
    await sleep(350)
  }
` : ''}
  ${extra === 'attachguard' ? `
  // 拖两个文件进新建弹窗（走真 DragEvent + DataTransfer），再点“取消”——
  // 待挂附件必须算"未保存的改动"，否则用户点 × 就一声不响丢了（暮雨第 4 条追加）。
  const nb2 = all('button').find((b) => (b.textContent || '').indexOf('新建日志') >= 0)
  if (nb2) nb2.click()
  await sleep(600)
  const m2 = document.querySelector('#log-edit-modal')
  if (m2) {
    const mkPng = (color) => new Promise((res) => {
      const c = document.createElement('canvas')
      c.width = 80; c.height = 60
      const g = c.getContext('2d')
      g.fillStyle = color; g.fillRect(0, 0, 80, 60)
      c.toBlob(res, 'image/png')
    })
    const p1 = await mkPng('#7c5cbf')
    const p2 = await mkPng('#3f8f5f')
    const dt2 = new DataTransfer()
    dt2.items.add(new File([p1], 'drag-a.png', { type: 'image/png' }))
    dt2.items.add(new File([p2], 'drag-b.png', { type: 'image/png' }))
    m2.dispatchEvent(new DragEvent('dragenter', { dataTransfer: dt2, bubbles: true, cancelable: true }))
    await sleep(250)
    m2.dispatchEvent(new DragEvent('drop', { dataTransfer: dt2, bubbles: true, cancelable: true }))
    await sleep(600)
    const cancelBtn = all('#log-edit-modal button').find((b) => (b.textContent || '').trim() === '取消')
    if (cancelBtn) cancelBtn.click()
    await sleep(500)
    m2.scrollTop = m2.scrollHeight
    await sleep(350)
  }
` : ''}
  ${extra === 'loggroups' || extra === 'logattach' ? `
  // 主日志 + 附属日志（2026-10-30 返工）：灌一组真关系，重进日志页。
  // 三种状态各一条，截图里要能同时看到“框 / 逐行 / 每行的单独动作”。
  window.__fcTest.setLogs([
    { id: 'log-grp-main', title: '主日志·0.5.2 六件事收口', content: '这一轮把日志组重做：框内嵌套、主日志级联、绑定弹窗六维筛选。', status: 'active', running: true,
      project: 'demo', created: '2026-10-30T03:00:00.000Z', attached: ['log-grp-a', 'log-grp-b'] },
    { id: 'log-grp-a', title: '附属·白屏修复（安装包附件）', content: 'exe 只定位不运行，渲染进程崩了自动重载一次。', status: 'active', running: true,
      project: 'demo', created: '2026-10-30T02:00:00.000Z', agentName: 'DSH' },
    { id: 'log-grp-b', title: '附属·日志组语义（已收口）', content: '日志只记过程；收口进任务“待验收”。', status: 'completed', completed: '2026-10-30T02:30:00.000Z',
      project: 'demo', created: '2026-10-30T01:00:00.000Z' },
    { id: 'log-grp-free', title: '可绑的独立日志', content: '还没绑进任何组。', status: 'active', project: 'demo',
      created: '2026-10-29T00:00:00.000Z' },
    { id: 'log-grp-other', title: '另一组的主日志', content: '用来展示“已被别的组占用”的不可选态。', status: 'active', project: 'demo',
      created: '2026-10-28T00:00:00.000Z', attached: ['log-grp-x'] },
    { id: 'log-grp-x', title: '已被占用的附属', content: 'x', status: 'active', project: 'demo',
      created: '2026-10-27T00:00:00.000Z' },
  ])
  clickText('看板'); await sleep(450); clickText('日志'); await sleep(800)
  ${extra === 'logattach' ? `
  const bind = all('.log-card[data-log-id="log-grp-main"] .lg-bind')[0]
  if (bind) bind.click()
  await sleep(900)
  const blocked = all('#log-attach-modal .la-toggle input')[0]
  if (blocked) { blocked.checked = true; blocked.dispatchEvent(new Event('change', { bubbles: true })) }
  await sleep(500)` : ''}
` : ''}
  ${extra === 'grpselect' ? `
  // 分区头整组勾选（2026-10-25 第 11 条）：开多选 → 点第一个“卡数 >1”分区的组选框
  const bb = all('#views .batch-mode-btn').find((b) => (b.textContent || '').indexOf('任务多选') >= 0)
  if (bb) bb.click()
  await sleep(500)
  const gcols = all('#board .col')
  const gc = gcols.find((c) => c.querySelectorAll('.card[data-id]').length > 1)
  if (gc) {
    const gbox = gc.querySelector('h3 .grp-chk input')
    if (gbox) gbox.click()
  }
  await sleep(600)
` : ''}
  ${extra === 'grphead' ? `
  // 2026-12-30：批量多选下点“整条状态栏”（列视图 h3 分区头）应是整组选中，不是折叠。
  const bb2 = all('#views .batch-mode-btn').find((b) => (b.textContent || '').indexOf('任务多选') >= 0)
  if (bb2) bb2.click()
  await sleep(500)
  const gcols2 = all('#board .col')
  const gc2 = gcols2.find((c) => c.querySelectorAll('.card[data-id]').length > 1)
  if (gc2) { const gh = gc2.querySelector('h3'); if (gh) gh.click() }
  await sleep(600)
` : ''}
  ${extra === 'batchpostpone' ? `
  // 2026-12-31：批量模式 → 勾一张卡 → 批量栏点“改期” → 改期面板张开（“确定改期” ok 按钮）
  {
    const bm3 = all('#views .batch-mode-btn').find((b) => (b.textContent || '').indexOf('任务多选') >= 0)
    if (bm3) { bm3.click(); await sleep(500) }
    const c3 = all('#board .col > .card[data-id]')[0]
    if (c3) { c3.click(); await sleep(350) }
    const bpa = all('.batch-bar button').find((b) => (b.textContent || '').trim() === '改期')
    if (bpa) { bpa.click(); await sleep(500) }
  }
  ` : ''}
  ${extra === 'riceplot' ? `
  // 散点整块进画面（原型里它是主角）：滚到图表顶
  const pw = document.querySelector('.rice .rice-plotwrap')
  if (pw) pw.scrollIntoView({ block: 'start' })
  await sleep(400)
` : ''}
  ${extra === 'ricetable' ? `
  // 打分与排序整表（2026-10-31：表头改成说人话后要能一眼目检，别再截在半个表上）
  const tw = document.querySelector('.rice .rice-tablewrap')
  if (tw) tw.scrollIntoView({ block: 'start' })
  await sleep(400)
` : ''}
  ${extra === 'riceempty' ? `
  // 空项目态（2026-10-31 第 2/4 条）：切到没有需求的“第二个项目”，拍出口与宽度
  const sel = document.querySelector('.rice .rice-projsel select')
  if (sel) { sel.value = 'demo2'; sel.dispatchEvent(new Event('change', { bubbles: true })) }
  await sleep(500)
` : ''}
  ${extra === 'ricewhy' ? `
  // “为什么做，为什么砍”+ 四格结论
  const why = document.querySelector('.rice .rice-why')
  if (why) why.scrollIntoView({ block: 'start' })
  await sleep(400)
` : ''}
  ${extra === 'rework' ? `
  // 驳回返工台：灌 2 张驳回卡（一张有理由、一张没写），重进看板 → 展开逐张面板
  const RW = (id, extra) => Object.assign({
    id, title: '返工样例：' + id, status: '驳回', priority: '中', project: 'demo', tags: [], body: '',
    created: '2026-10-01T00:00:00.000Z', updated: '2026-10-05T00:00:00.000Z',
    result_log: '[2026-10-05 10:00] 验收驳回：第一次：按钮点不动',
    fm: { id, title: '返工样例：' + id, status: '驳回', project: 'demo' },
    path: 'C:/mock/task-data/' + id + '.md',
  }, extra)
  window.__fcTest.setTasks([
    RW('rw-1', { result_log: '[2026-10-05 10:00] 验收驳回：第一次：按钮点不动\\n[2026-10-20 09:30] 验收驳回：第二次：驳回之后没人再管了' }),
    RW('rw-2', { updated: '2026-10-25T00:00:00.000Z', result_log: '[2026-10-25 09:30] 验收驳回' }),
    RW('rw-3', { status: '完成', title: '做完的不进返工台' }),
  ])
  clickText('待办'); await sleep(400); clickText('看板'); await sleep(800)
  // 展开入口（2026-11-08 文案改成“展开逐张看”，原“逐张过一遍”不再用作按钮文案）
  const ob = all('.rework-bar button').find((b) => /展开逐张看|逐张过一遍/.test(b.textContent || ''))
  if (ob) ob.click()
  await sleep(600)
` : ''}
  ${extra === 'archself' ? `
  // 方寸自绘架构图（2026-10-30）：项目卡 → 自绘架构图 → 拍面板（含证据 / 缺项）
  const ab = all('.tile .pv-archself')[0]
  if (ab) ab.click()
  await sleep(1200)
` : ''}
  ${extra === 'archzoom' ? `
  // 2026-12-01：架构图 100% 放大后（字看得清，可横向滚）
  const abz = all('.tile .pv-archself')[0]
  if (abz) abz.click()
  await sleep(1200)
  const one = document.querySelector('#arch-modal [data-arch-zoom-one]')
  if (one) one.click()
  await sleep(600)
` : ''}
  ${extra === 'projectnote' ? `
  // 2026-12-31：项目主从详情 → 点“改状态 / 路线图 / 说明 / 路径” → 就地编辑块（“保存” ok 按钮）
  {
    const msBtn = document.querySelector('#board.pv .ms-detail .ms-editbtn')
    if (msBtn) { msBtn.click(); await sleep(600) }
    const el = document.querySelector('#board.pv .ms-detail .msf-acts')
    if (el && el.scrollIntoView) el.scrollIntoView({ block: 'center' })
    await sleep(400)
  }
  ` : ''}
  ${extra === 'memwalk' ? `
  // 2026-12-01：逐条审阅面板（可就地改一句 / 改原文）
  const wb = all('.memory-view .mem-search button').find((b) => /逐条审阅/.test(b.textContent || ''))
  if (wb) wb.click()
  await sleep(600)
` : ''}
  ${extra === 'memdraft' ? `
  // 2026-12-11：记忆编辑草稿恢复（切出去复制文本再回来，输入不丢）
  const nb = all('.memory-view button').find((b) => /记一条/.test(b.textContent || ''))
  if (nb) nb.click()
  await sleep(350)
  const tas = all('.memory-view .mem-edit .mem-ta')
  const claim = tas.find((x) => Number(x.rows) < 6) || tas[0]
  const ev = tas.find((x) => Number(x.rows) >= 6) || tas[1]
  const inps = all('.memory-view .mem-edit .mem-inp')
  const src = inps.find((x) => (x.getAttribute('placeholder') || '').indexOf('谁说的') >= 0) || inps[inps.length - 1]
  if (claim) { claim.value = '切出去也不能丢的草稿'; claim.dispatchEvent(new Event('input', { bubbles: true })) }
  if (ev) { ev.value = '这段原文必须在重新打开后还在。'; ev.dispatchEvent(new Event('input', { bubbles: true })) }
  if (src) { src.value = 'e2e-draft'; src.dispatchEvent(new Event('input', { bubbles: true })) }
  await sleep(300)
  const cancel = all('.memory-view .mem-edit button').find((b) => (b.textContent || '').trim() === '取消')
  if (cancel) cancel.click()
  await sleep(250)
  const nb2 = all('.memory-view button').find((b) => /记一条/.test(b.textContent || ''))
  if (nb2) nb2.click()
  await sleep(400)
` : ''}
  ${extra === 'apui' ? `
  // 外观形态（2026-10-30 卡 004）：设置 → 通用 → 滚到“外观形态”
  const gearA = all('button[aria-label="设置"]')[0]
  if (gearA) gearA.click()
  await sleep(700)
  const apRow = document.querySelector('#smodal .appearance-row')
  if (apRow) apRow.scrollIntoView({ block: 'center' })
  await sleep(400)
` : ''}
  ${extra === 'tierview' ? `
  // 项目梯度榜（2026-10-25）：项目页 → “▥ 梯度榜”→ 把一个胶囊拖进最后一档（搁置）
  clickText('项目')
  await sleep(700)
  const tierTab = all('.pagehead button.vsb').find((b) => (b.textContent || '').indexOf('梯度榜') >= 0)
  if (tierTab) tierTab.click()
  await sleep(900)
  const tchips = all('.tierboard .tier-chip')
  const trows = all('.tierboard .tier-rows .tier-row')
  const lastTier = trows[trows.length - 1]
  if (tchips.length && lastTier) {
    const dt = new DataTransfer()
    tchips[0].dispatchEvent(new DragEvent('dragstart', { dataTransfer: dt, bubbles: true, cancelable: true }))
    await sleep(150)
    lastTier.dispatchEvent(new DragEvent('dragover', { dataTransfer: dt, bubbles: true, cancelable: true }))
    await sleep(150)
    lastTier.dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true }))
    await sleep(700)
  }
` : ''}
  ${extra === 'synccap' ? `
  if (window.__fcTest && window.__fcTest.holdSync) {
    window.__fcTest.holdSync()
    const sb = document.querySelector('#bar .navgroup .sync-btn')
    if (sb) sb.click()
    await sleep(300)
    window.__fcTest.emitSyncProgress('push')
    await sleep(2400)   // 让秒数爬到 2s，截图里看得出"真的在计时"
  }
` : ''}
  ${extra === 'logmore' ? `
  const mb = document.querySelector('#views .more-btn')
  if (mb) mb.click()
  await sleep(600)
` : ''}
  ${extra === 'logsgroups' || extra === 'logsgroupscollapsed' ? `
  // 2026-12-27（用户纠正）：日志不再按“前 80 条”截断；按状态分组折叠，组头显示真实条数。
  {
    const now = Date.now()
    const many = []
    for (let i = 0; i < 221; i++) {
      const active = i < 10 || i >= 211
      many.push({
        id: 'log-shot-win-' + i,
        title: '日志分组样卡 ' + String(i + 1).padStart(3, '0'),
        content: '分组夹具正文 ' + i,
        status: active ? 'active' : 'archived', project: 'demo',
        created: new Date(now - i * 60000).toISOString(),
      })
    }
    window.__fcTest.setLogs(many)
    clickText('看板'); await sleep(250); clickText('日志'); await sleep(900)
    if (${extra === 'logsgroups' ? 'true' : 'false'}) {
      const arch = [...document.querySelectorAll('.log-group-toggle')].find((b) => (b.textContent || '').indexOf('已归档') >= 0)
      if (arch) arch.click()
      await sleep(400)
    }
    const lv = document.querySelector('#board.logs-view')
    if (lv) lv.scrollTop = 0
    await sleep(250)
  }
  ` : ''}
  ${extra === 'priceui' ? `
  const gear2 = all('button[aria-label="设置"]')[0]
  if (gear2) gear2.click()
  await sleep(700)
  const navA = all('#smodal .settings-nav-btn').filter((b) => (b.textContent || '').indexOf('Agent') >= 0)[0]
  if (navA) navA.click()
  await sleep(600)
  const pr = document.querySelector('#smodal .price-row')
  if (pr) pr.scrollIntoView({ block: 'center' })
  await sleep(400)
` : ''}
  ${extra === 'llmui' ? `
  const gear3 = all('button[aria-label="设置"]')[0]
  if (gear3) gear3.click()
  await sleep(700)
  const navB = all('#smodal .settings-nav-btn').filter((b) => (b.textContent || '').indexOf('Agent') >= 0)[0]
  if (navB) navB.click()
  await sleep(600)
  const sect = document.querySelector('#smodal .llm-status')
  if (sect) sect.scrollIntoView({ block: 'start' })
  await sleep(300)
` : ''}
  ${extra === 'settingsusage' ? `
  // 2026-12-30：设置 → Agent → AI 用量（看近 30 天 / 看全部两个基座按钮）
  const navU = all('#smodal .settings-nav-btn').find((b) => (b.textContent || '').indexOf('Agent') >= 0)
  if (navU) navU.click()
  await sleep(600)
  const usageH = all('#smodal h4').find((h) => (h.textContent || '').indexOf('AI 用量') >= 0)
  if (usageH) usageH.scrollIntoView({ block: 'start' })
  await sleep(400)
` : ''}
  ${extra === 'settingsdiag' ? `
  // 2026-12-30：设置 → 诊断 → 诊断日志（打开日志目录 / 复制路径 / 查看最近 200 行 / 清理两枚）
  const navD = all('#smodal .settings-nav-btn').find((b) => (b.textContent || '').indexOf('诊断') >= 0)
  if (navD) navD.click()
  await sleep(600)
  const logH = all('#smodal h4').find((h) => (h.textContent || '').indexOf('诊断日志') >= 0)
  if (logH) logH.scrollIntoView({ block: 'start' })
  await sleep(400)
` : ''}
  ${extra === 'settingsbackup' ? `
  // 2026-12-30：设置 → 备份与恢复 → 存放目录（浏览… / 打开两个基座按钮）
  const navBk = all('#smodal .settings-nav-btn').find((b) => (b.textContent || '').indexOf('备份与恢复') >= 0)
  if (navBk) navBk.click()
  await sleep(600)
  const grid = document.querySelector('#smodal .bk-grid')
  if (grid) grid.scrollIntoView({ block: 'start' })
  await sleep(400)
` : ''}
  ${extra === 'settingshygiene' ? `
  // 2026-12-30：设置 → 数据与归档 → 数据整理面板（整理体检 / 大附件按钮）
  const navHyg = all('#smodal .settings-nav-btn').find((b) => (b.textContent || '').indexOf('数据与归档') >= 0)
  if (navHyg) navHyg.click()
  await sleep(600)
  const hyg = document.querySelector('#smodal .hygiene')
  if (hyg) hyg.scrollIntoView({ block: 'start' })
  await sleep(400)
` : ''}
  ${extra === 'askbudget' ? `
  // 2026-11-21：token 预算 —— 先补两根“今天/昨天”的用量让柱形有内容，再填 200 保存
  // 2026-11-28：预算块已搬去独立「成本」页（不再在问答页最底下）
  if (window.__fcTest && window.__fcTest.setUsageRecent) window.__fcTest.setUsageRecent(true)
  clickText('待办'); await sleep(250); clickText('成本'); await sleep(900)
  await sleep(300)
  const bi = document.querySelector('#board.cost-view [data-usage-budget] .ub-in')
  if (bi) {
    bi.value = '200'
    bi.dispatchEvent(new Event('input', { bubbles: true }))
    await sleep(80)
    const bsave = all('#board.cost-view [data-usage-budget] button').find((b) => (b.textContent || '').trim() === '保存')
    if (bsave) bsave.click()
    await sleep(400)
  }
  const ubel = document.querySelector('#board.cost-view [data-usage-budget]')
  if (ubel) ubel.scrollIntoView({ block: 'center' })
  await sleep(400)
` : ''}
  ${extra === 'budgetpreview' ? `
  // 2026-12-27（用户：“自己数有几个零太累了”）：不保存，只输入 700000000 看实时千分位预览。
  const bpi = document.querySelector('#board.cost-view [data-usage-budget] .ub-in')
  if (bpi) {
    bpi.value = '700000000'
    bpi.dispatchEvent(new Event('input', { bubbles: true }))
    await sleep(150)
  }
  const bpRow = document.querySelector('#board.cost-view [data-usage-budget]')
  if (bpRow) bpRow.scrollIntoView({ block: 'center' })
  await sleep(300)
` : ''}
  ${extra === 'qnlist' ? `
  // 2026-12-03：只打开问卷弹窗（列表态）—— 不点任何卷
  const qnEntry = Array.prototype.slice.call(document.querySelectorAll('#bar button, #views button'))
    .find((b) => (b.textContent || '').indexOf('问卷') >= 0)
  if (qnEntry) { qnEntry.click(); await sleep(900) }
` : ''}
  ${extra === 'todoentry' ? `
  // 2026-12-03：展开「待我处理」浮层（simulate 一次真点击）
  for (let i = 0; i < 20 && !document.querySelector('[data-todo-chip]'); i++) await sleep(250)
  const tchip = document.querySelector('[data-todo-chip]')
  if (tchip) { tchip.click(); await sleep(600) }
` : ''}
  ${extra === 'signreview' ? `
  // 2026-12-27（用户反馈）：点“待验收卡 · 等你签字”—— 改前会自动筛待验收并出现筛选计数紫点，改后不应再出现。
  for (let i = 0; i < 20 && !document.querySelector('[data-todo-chip]'); i++) await sleep(250)
  const tchipReview = document.querySelector('[data-todo-chip]')
  if (tchipReview) { tchipReview.click(); await sleep(600) }
  const rowReview = all('.todo-pop .todo-row').find((r) => r.getAttribute('data-todo-row') === 'signReview')
  if (rowReview) { rowReview.click(); await sleep(800) }
` : ''}
  ${extra === 'cardsignaccept' ? `
  // 2026-12-26（卡 f92cc012）：打开一张待验收卡的详情 —— 看“这是要你决定的事 + 签完写哪”
  await sleep(300)
  const accCard = all('#board .col .card').find((c) => (c.textContent || '').indexOf('日历密度样例三') >= 0)
  if (accCard) { accCard.click(); await sleep(900) }
  ` : ''}
  ${extra === 'cardsignapprove' ? `
  const apCard = all('#board .col .card').find((c) => (c.textContent || '').indexOf('等你签字的待审批样卡') >= 0)
  if (apCard) { apCard.click(); await sleep(900) }
  ` : ''}
  ${extra === 'cardsignsmap' ? `
  const smCard = all('#board .col .card').find((c) => (c.textContent || '').indexOf('结构地图更新 · 演示项目') >= 0)
  if (smCard) { smCard.click(); await sleep(900) }
  ` : ''}
  ${extra === 'planstage' ? `
  // 2026-12-26（卡 f92cc012）：规划页 →“旧规划归档 → 打开旧规划归档”→ 作战计划页（待裁决阶段卡）
  await sleep(400)
  const archOpen = document.querySelector('[data-planning-archive-open]')
  if (archOpen) { archOpen.click(); await sleep(1200) }
  await sleep(400)
  ` : ''}
  ${extra === 'planstagedispatch' ? `
  // 2026-12-31（卡 1231 · 付费入口统一）：打开旧规划归档，滚到已冻结阶段卡的“交给 DSH 做这一格”
  await sleep(300)
  const archOpenD = document.querySelector('[data-planning-archive-open]')
  if (archOpenD) { archOpenD.click(); await sleep(1200) }
  const openAllD = document.querySelector('.plan-later-more')
  if (openAllD) { openAllD.click(); await sleep(500) }
  const ds0 = document.querySelector('.plan-dispatch-stage')
  if (ds0 && ds0.scrollIntoView) ds0.scrollIntoView({ block: 'center' })
  await sleep(600)
  ` : ''}
  ${extra === 'planreq' ? `
  // 2026-12-31（卡 1231 · 付费入口统一）：规划页 → 问题池“就此出卷”
  const reqQ = document.querySelector('[data-req-questions]')
  if (reqQ && reqQ.scrollIntoView) reqQ.scrollIntoView({ block: 'center' })
  await sleep(500)
  ` : ''}
  ${extra === 'costov' || extra === 'costled' || extra === 'costdiff' ? `
  // 2026-12-03：成本页三个子页签各拍一张。先开 usageRecent 让"逐日明细"真有几天数据。
  if (window.__fcTest && window.__fcTest.setUsageRecent) window.__fcTest.setUsageRecent(true)
  clickText('待办'); await sleep(300); clickText('成本'); await sleep(1200)
  const tabKey = ${JSON.stringify(extra === 'costled' ? 'ledger' : extra === 'costdiff' ? 'diff' : 'overview')}
  const costTab = document.querySelector('#board.cost-view [data-cost-tab="' + tabKey + '"]')
  if (costTab) { costTab.click(); await sleep(600) }
  const sc = document.querySelector('#board.cost-view')
  if (sc) sc.scrollTo(0, 0)
  await sleep(400)
` : ''}
  ${extra === 'costforecast' ? `
  // 2026-12-19（成本页 B 档）：设预算 200 → 出现本月用量曲线 / 预测线 / 100% 线，滚到曲线块拍
  if (window.__fcTest && window.__fcTest.setUsageRecent) window.__fcTest.setUsageRecent(true)
  clickText('待办'); await sleep(300); clickText('成本'); await sleep(1200)
  const bi2 = document.querySelector('#board.cost-view [data-usage-budget] .ub-in')
  if (bi2) {
    bi2.value = '200'
    bi2.dispatchEvent(new Event('input', { bubbles: true }))
    await sleep(80)
    const bs2 = all('#board.cost-view [data-usage-budget] button').find((b) => (b.textContent || '').trim() === '保存')
    if (bs2) bs2.click()
    await sleep(500)
  }
  const fcel = document.querySelector('#board.cost-view [data-cost-forecast]')
  if (fcel) fcel.scrollIntoView({ block: 'center' })
  await sleep(300)
` : ''}
  ${extra === 'costlarge' || extra === 'costlargeledger' || extra === 'costlargediff' ? `
  // 2026-12-20：100 亿 token/月夹具 —— 概览与逐日明细的大数显示
  if (window.__fcTest && window.__fcTest.setUsageLarge) window.__fcTest.setUsageLarge(true)
  clickText('待办'); await sleep(300); clickText('成本'); await sleep(1200)
  const tabKeyLarge = ${JSON.stringify(extra === 'costlargeledger' ? 'ledger' : extra === 'costlargediff' ? 'diff' : 'overview')}
  const costTabLarge = document.querySelector('#board.cost-view [data-cost-tab="' + tabKeyLarge + '"]')
  if (costTabLarge) { costTabLarge.click(); await sleep(600) }
  if (${JSON.stringify(extra === 'costlargediff')}) {
    const chanLarge = document.querySelector('#board.cost-view [data-chan-report]')
    if (chanLarge) chanLarge.scrollIntoView({ block: 'start' })
  } else {
    const scLarge = document.querySelector('#board.cost-view')
    if (scLarge) scLarge.scrollTo(0, 0)
  }
  await sleep(400)
` : ''}
  ${extra === 'costoverring' ? `
  // 2026-12-27：100 亿用量 + 30 亿预算 → 环内显示“超 333%”与“100亿 / 30亿”
  if (window.__fcTest && window.__fcTest.setUsageLarge) window.__fcTest.setUsageLarge(true)
  clickText('待办'); await sleep(300); clickText('成本'); await sleep(1200)
  const biOver = document.querySelector('#board.cost-view [data-usage-budget] .ub-in')
  if (biOver) {
    biOver.value = '3000000000'
    biOver.dispatchEvent(new Event('input', { bubbles: true }))
    await sleep(80)
    const bsOver = all('#board.cost-view [data-usage-budget] button').find((b) => (b.textContent || '').trim() === '保存')
    if (bsOver) bsOver.click()
    await sleep(500)
  }
  const ubOver = document.querySelector('#board.cost-view [data-usage-budget]')
  if (ubOver) ubOver.scrollIntoView({ block: 'center' })
  await sleep(400)
` : ''}
  ${extra === 'logpending' ? `
  // 2026-12-03：造一份"躺在队列里没人取"的派单（默认夹具 log-demo-1 是 demo 项目的进行中日志）
  if (window.__fcTest && window.__fcTest.setPendingDispatches) {
    window.__fcTest.setPendingDispatches([{
      file: 'dispatch-demo-20261203100000.md', project: 'demo', logId: 'log-demo-1', kind: 'work',
      at: new Date(Date.now() - 25 * 60000).toISOString(), chars: 2048, ageMs: 25 * 60000,
    }])
  }
  clickText('看板'); await sleep(250); clickText('日志'); await sleep(1000)
` : ''}
  ${extra === 'askacc' ? `
  // 滚到页面底部：账户口径块在月报表下面
  const accEl = document.querySelector('#board.ask-view .ask-acc')
  if (accEl) accEl.scrollIntoView({ block: 'end' })
  await sleep(500)
` : ''}
  ${extra === 'planmemocard' ? `
  // 2026-12-05：规划备忘卡详情里的「方案拷问」条。桩的 getTask 只认 store.tasks，
  // 所以这里直接种一张带 fm.type 的备忘卡，再看详情弹窗里的只读标红。
  const MC = {
    id: 'memo-card-1',
    title: '[规划·定向] 方寸 · 只规划阻塞功能 · 2026-12-05',
    status: '待审批', priority: '中', project: 'demo', tags: ['规划', '定向', '规划备忘'],
    type: 'plan-memo',
    body: '## 现状\\n- 448 张卡没填过阻塞\\n\\n## 推荐\\n先补输入，再谈算法。',
    created: '2026-12-05T00:00:00.000Z', updated: '2026-12-05T00:00:00.000Z',
    fm: { id: 'memo-card-1', title: '[规划·定向] 方寸 · 只规划阻塞功能 · 2026-12-05', status: '待审批', type: 'plan-memo', project: 'demo' },
    path: 'C:/mock/task-data/memo-card-1.md',
  }
  window.__fcTest.setTasks([MC])
  clickText('待办'); await sleep(400); clickText('看板'); await sleep(800)
  const mcCard = all('#board .col > .card')[0]
  if (mcCard) mcCard.click()
  await sleep(800)
` : ''}
  ${extra === 'iqroundcard' ? `
  // 2026-12-21（拷问第二刀）：卡详情只读拷问回合状态条 + “深入拷问”按钮。
  window.__fcTest.setInterrogationState('iq-shot-card-1', {
    ok: true, exists: true, accepted: false, stale: false, status: 'open', blocking: 2,
    questions: [
      { id: 'q1', kind: 'evidence_missing', text: '证据口核不到', blocking: true },
      { id: 'q2', kind: 'claim_vs_observed', text: '声称跑了命令但观察流没有对应记录', blocking: true },
    ],
  })
  const IQC = {
    id: 'iq-shot-card-1',
    title: '拷问回合演示卡（待答 2 题）',
    status: '进行中', priority: '中', project: 'demo', tags: [],
    body: '## 方案\\n- [x] 做点事\\n\\n## 结果记录\\n- 改了什么：desktop/src/main/mcp/tools.ts\\n- 验证：cmd: node x.cjs → 9/0',
    created: '2026-12-21T00:00:00.000Z', updated: '2026-12-21T00:00:00.000Z',
    fm: { id: 'iq-shot-card-1', title: '拷问回合演示卡（待答 2 题）', status: '进行中', project: 'demo' },
    path: 'C:/mock/task-data/iq-shot-card-1.md',
  }
  window.__fcTest.setTasks([IQC])
  clickText('待办'); await sleep(350); clickText('看板'); await sleep(700)
  const iqcCard = all('#board .card').find((c) => (c.textContent || '').indexOf('拷问回合演示卡') >= 0)
  if (iqcCard) iqcCard.click()
  await sleep(900)
` : ''}
  ${extra === 'blockers' ? `
  // 2026-12-05 / 2026-12-06：阻塞页在「更多」里，先展开菜单。
  // v9 主清单 = 在等谁（A 在等 B → 下一张）；停摆 / 本周 / 谁挡谁收在「其它」折叠里。
  const moreBtn = all('#views .more-btn')[0]
  if (moreBtn) { moreBtn.click(); await sleep(450) }
  clickText('阻塞'); await sleep(900)
` : ''}
  ${extra === 'plandlg' ? `
  // 2026-12-05：规划弹窗（靶子两问）。项目页 → 「让 DSH 做规划…」→ 弹窗。
  const planBtn = all('button').find((b) => /让 DSH 做规划/.test(b.textContent || ''))
  if (planBtn) planBtn.click()
  await sleep(800)
  const dlg = document.querySelector('[data-plan-send]')
  if (dlg) dlg.scrollTo(0, 0)
  await sleep(300)
` : ''}
  ${extra === 'planart' ? `
  // 2026-12-13：同一个弹窗的第 4 个模式“生成规划文档”—— 看看它长什么样、还逼不逼填两问。
  const planBtn2 = all('button').find((b) => /让 DSH 做规划/.test(b.textContent || ''))
  if (planBtn2) planBtn2.click()
  await sleep(900)
  const artRadio = document.querySelector('[data-plan-send] input[value="artifact"]')
  if (artRadio) { artRadio.click(); await sleep(450) }
  const artDlg = document.querySelector('[data-plan-send]')
  if (artDlg) artDlg.scrollTo(0, 0)
  await sleep(300)
` : ''}
  ${extra === 'smapview' ? `
  // 造两条真数据：一条“结构大改已过期”（要看到橙字理由），一条“待签字的提议”
  if (window.__fcTest && window.__fcTest.setPolicies) {
    window.__fcTest.setPolicies({
      demo: { mission: '有方针', goal: '', scenario: '', boundary: '',
        structureMap: '> 最后核实：2026-01-02' + String.fromCharCode(10) + '- 模块：旧地图' },
      demo2: { mission: '', goal: '', scenario: '', boundary: '', structureMap: '' },
    })
    window.__fcTest.setStructureDrift({ demo: { stale: true, reason: '自最后核实日起模块结构有变动：新增目录 desktop/src/main/checks、main/usage 等 5 个（其间增 255 / 删 0 个文件）' } })
  }
  await sleep(500)
  const smapBtn = all('button').find((b) => (b.textContent || '').indexOf('结构地图') >= 0)
  if (smapBtn) smapBtn.click()
  await sleep(900)
` : ''}
  ${extra === 'logtask' ? `
  // 候选按项目分组：种两批卡（含一张“完成”，用来验“另有 N 张已完成”那条提示）
  const LT = (id, title, st, proj, upd) => ({
    id, title, status: st, priority: '中', project: proj, tags: [], body: '',
    created: '2026-09-01T00:00:00.000Z', updated: upd,
    fm: { id, title, status: st, project: proj }, path: 'C:/mock/task-data/' + id + '.md',
  })
  window.__fcTest.setTasks([
    LT('lt-1', '日志关联任务：候选按项目分组', '待办', 'demo', '2026-11-07T00:00:00.000Z'),
    LT('lt-2', '候选行以标题为主、id 退成灰色小字', '进行中', 'demo', '2026-11-06T00:00:00.000Z'),
    LT('lt-3', '刚做完的那张（默认档会被藏，必须有提示）', '完成', 'demo', '2026-11-05T00:00:00.000Z'),
    LT('lt-4', '第二个项目：一条刻意见写得很长的候选标题', '待办', 'demo2', '2026-11-04T00:00:00.000Z'),
    LT('lt-5', '第二个项目：另一个候选', '待验收', 'demo2', '2026-11-03T00:00:00.000Z'),
  ])
  await sleep(400)
  // ⚠ 种完必须重新进一次视图：渲染层的 tasks 是 loadAll 拉的，光改后端夹具不会自动刷新
  clickText('看板'); await sleep(500)
  clickText('日志'); await sleep(800)
  const nbLog = all('button').find((b) => (b.textContent || '').indexOf('新建日志') >= 0)
  if (nbLog) nbLog.click()
  await sleep(800)
  const addTask = all('#log-edit-modal button').find((b) => (b.textContent || '').indexOf('关联任务') >= 0)
  if (addTask) addTask.click()
  await sleep(500)
  const allProj = all('#log-edit-modal .log-task-seg button').find((b) => (b.textContent || '').indexOf('全部项目') >= 0)
  if (allProj) allProj.click()
  await sleep(500)
  // 候选列表在弹窗下半部：不滚下去，截图里只剩筛选栏（第一版就是这么拍到“列表没渲染”的）
  const grp = document.querySelector('.log-task-groups')
  if (grp) grp.scrollIntoView({ block: 'start' })
  await sleep(600)
` : ''}
  ${extra === 'logtasksearch' ? `
  // 2026-11-13（卡 2b1e3d59）：**搜索态**平铺列表的成品图。
  // 夹具刻意做成"关键词横跨标题与标签"：旧实现整串子串比 → 一条都搜不到（就是暮雨说的"约等于无"）。
  const LT2 = (id, title, st, proj, upd, tags) => ({
    id, title, status: st, priority: '中', project: proj, tags: tags || [], body: '',
    created: '2026-09-01T00:00:00.000Z', updated: upd,
    fm: { id, title, status: st, project: proj, tags: tags || [] }, path: 'C:/mock/task-data/' + id + '.md',
  })
  window.__fcTest.setTasks([
    // 标题命中：排第一（rank=title）
    LT2('lt-11', '日志关联任务：搜索要能多词命中', '待办', 'demo', '2026-11-07T00:00:00.000Z', ['日志', '检索']),
    // 标签命中：排在标题命中之后（rank=tags）—— 用来目检"相关度真的在排"
    LT2('lt-12', '这条标题里没有那两个字', '进行中', 'demo', '2026-11-06T00:00:00.000Z', ['日志']),
    // 项目名命中：更靠后（rank=project）
    LT2('lt-13', '绒花墨坊那边的一张卡', '待办', 'project-2', '2026-11-05T00:00:00.000Z', []),
    // 完全无关：不该出现在平铺里
    LT2('lt-14', '跟搜索词一点关系都没有的卡', '待办', 'demo', '2026-11-04T00:00:00.000Z', ['其它']),
    LT2('lt-15', '日志要能按标签找到', '待验收', 'demo', '2026-11-03T00:00:00.000Z', ['日志', '标签']),
  ])
  await sleep(400)
  clickText('看板'); await sleep(500)
  clickText('日志'); await sleep(800)
  const nbLog2 = all('button').find((b) => (b.textContent || '').indexOf('新建日志') >= 0)
  if (nbLog2) nbLog2.click()
  await sleep(800)
  const addTask2 = all('#log-edit-modal button').find((b) => (b.textContent || '').indexOf('关联任务') >= 0)
  if (addTask2) addTask2.click()
  await sleep(500)
  // 输入搜索词 → 切成平铺定位态
  const sbox = document.querySelector('#log-edit-modal .log-task-search')
  if (sbox) {
    sbox.value = '日志'
    sbox.dispatchEvent(new Event('input', { bubbles: true }))
  }
  await sleep(600)
  const flat = document.querySelector('.log-task-flat')
  if (flat) flat.scrollIntoView({ block: 'start' })
  await sleep(600)
` : ''}
  ${extra === 'logtaskpanel' ? `
  // 2026-11-14：关联任务**右侧独立面板**（暮雨："旁边单独挂一个展开的面板，里面可以按项目按状态等筛选"）。
  // 夹具要多项目 + 多状态 + 多优先级 + 多标签 —— 只有一样东西的面板看不出"筛选"。
  window.__fcTest.setTasks([
    { id: 'lp-1', title: '日志关联任务：面板要能按状态筛', status: '待办', priority: '高', project: 'demo', tags: ['日志', '筛选'], body: '',
      created: '2026-09-01T00:00:00.000Z', updated: '2026-11-13T00:00:00.000Z',
      fm: { id: 'lp-1', title: '日志关联任务：面板要能按状态筛', status: '待办', project: 'demo', priority: '高', tags: ['日志', '筛选'] }, path: 'C:/mock/task-data/lp-1.md' },
    { id: 'lp-2', title: '按项目收窄：这条属于第二个项目', status: '进行中', priority: '中', project: 'demo2', tags: ['日志'], body: '',
      created: '2026-09-01T00:00:00.000Z', updated: '2026-11-12T00:00:00.000Z',
      fm: { id: 'lp-2', title: '按项目收窄：这条属于第二个项目', status: '进行中', project: 'demo2', priority: '中', tags: ['日志'] }, path: 'C:/mock/task-data/lp-2.md' },
    { id: 'lp-3', title: '待验收的那张（要盯的就是它）', status: '待验收', priority: '高', project: 'demo', tags: ['日志', '验收'], body: '',
      created: '2026-09-01T00:00:00.000Z', updated: '2026-11-11T00:00:00.000Z',
      fm: { id: 'lp-3', title: '待验收的那张（要盯的就是它）', status: '待验收', project: 'demo', priority: '高', tags: ['日志', '验收'] }, path: 'C:/mock/task-data/lp-3.md' },
    { id: 'lp-4', title: '没标优先级的一张', status: '待办', priority: '', project: 'demo', tags: ['其它'], body: '',
      created: '2026-09-01T00:00:00.000Z', updated: '2026-11-10T00:00:00.000Z',
      fm: { id: 'lp-4', title: '没标优先级的一张', status: '待办', project: 'demo', tags: ['其它'] }, path: 'C:/mock/task-data/lp-4.md' },
    { id: 'lp-5', title: '低优先级、另一个项目的卡', status: '待验收', priority: '低', project: 'demo2', tags: ['管线'], body: '',
      created: '2026-09-01T00:00:00.000Z', updated: '2026-11-09T00:00:00.000Z',
      fm: { id: 'lp-5', title: '低优先级、另一个项目的卡', status: '待验收', project: 'demo2', priority: '低', tags: ['管线'] }, path: 'C:/mock/task-data/lp-5.md' },
    { id: 'lp-6', title: '已经做完的那张（默认档会藏）', status: '完成', priority: '中', project: 'demo', tags: ['日志'], body: '',
      created: '2026-09-01T00:00:00.000Z', updated: '2026-11-08T00:00:00.000Z',
      fm: { id: 'lp-6', title: '已经做完的那张（默认档会藏）', status: '完成', project: 'demo', priority: '中', tags: ['日志'] }, path: 'C:/mock/task-data/lp-6.md' },
  ])
  await sleep(400)
  clickText('看板'); await sleep(500)
  clickText('日志'); await sleep(800)
  const nbLog3 = all('button').find((b) => (b.textContent || '').indexOf('新建日志') >= 0)
  if (nbLog3) nbLog3.click()
  await sleep(800)
  const addTask3 = all('#log-edit-modal button').find((b) => (b.textContent || '').indexOf('关联任务') >= 0)
  if (addTask3) addTask3.click()
  await sleep(600)
  // 切「全部项目」，让面板里能看到两个项目的卡（否则"按项目"这一层看不出效果）
  const allSc3 = all('#log-task-panel .log-task-seg .lts').find((b) => (b.textContent || '').indexOf('全部项目') >= 0)
  if (allSc3) allSc3.click()
  await sleep(600)
` : ''}
  ${extra === 'logtaskpanelf' ? `
  // 筛出态：与上一张同一批夹具，然后点一枚状态片 + 一枚标签片 → 叠两层筛选。
  // 目检要点：① 候选真的变少 ② 面板头出现「2 层筛选」 ③ 被选中的片是亮的 ④ 行里项目/优先级都在
  window.__fcTest.setTasks([
    { id: 'lp-1', title: '日志关联任务：面板要能按状态筛', status: '待办', priority: '高', project: 'demo', tags: ['日志', '筛选'], body: '',
      created: '2026-09-01T00:00:00.000Z', updated: '2026-11-13T00:00:00.000Z',
      fm: { id: 'lp-1', title: '日志关联任务：面板要能按状态筛', status: '待办', project: 'demo', priority: '高', tags: ['日志', '筛选'] }, path: 'C:/mock/task-data/lp-1.md' },
    { id: 'lp-2', title: '按项目收窄：这条属于第二个项目', status: '进行中', priority: '中', project: 'demo2', tags: ['日志'], body: '',
      created: '2026-09-01T00:00:00.000Z', updated: '2026-11-12T00:00:00.000Z',
      fm: { id: 'lp-2', title: '按项目收窄：这条属于第二个项目', status: '进行中', project: 'demo2', priority: '中', tags: ['日志'] }, path: 'C:/mock/task-data/lp-2.md' },
    { id: 'lp-3', title: '待验收的那张（要盯的就是它）', status: '待验收', priority: '高', project: 'demo', tags: ['日志', '验收'], body: '',
      created: '2026-09-01T00:00:00.000Z', updated: '2026-11-11T00:00:00.000Z',
      fm: { id: 'lp-3', title: '待验收的那张（要盯的就是它）', status: '待验收', project: 'demo', priority: '高', tags: ['日志', '验收'] }, path: 'C:/mock/task-data/lp-3.md' },
    { id: 'lp-4', title: '没标优先级的一张', status: '待办', priority: '', project: 'demo', tags: ['其它'], body: '',
      created: '2026-09-01T00:00:00.000Z', updated: '2026-11-10T00:00:00.000Z',
      fm: { id: 'lp-4', title: '没标优先级的一张', status: '待办', project: 'demo', tags: ['其它'] }, path: 'C:/mock/task-data/lp-4.md' },
    { id: 'lp-5', title: '低优先级、另一个项目的卡', status: '待验收', priority: '低', project: 'demo2', tags: ['管线'], body: '',
      created: '2026-09-01T00:00:00.000Z', updated: '2026-11-09T00:00:00.000Z',
      fm: { id: 'lp-5', title: '低优先级、另一个项目的卡', status: '待验收', project: 'demo2', priority: '低', tags: ['管线'] }, path: 'C:/mock/task-data/lp-5.md' },
  ])
  await sleep(400)
  clickText('看板'); await sleep(500)
  clickText('日志'); await sleep(800)
  const nbLog4 = all('button').find((b) => (b.textContent || '').indexOf('新建日志') >= 0)
  if (nbLog4) nbLog4.click()
  await sleep(800)
  const addTask4 = all('#log-edit-modal button').find((b) => (b.textContent || '').indexOf('关联任务') >= 0)
  if (addTask4) addTask4.click()
  await sleep(600)
  const allSc4 = all('#log-task-panel .log-task-seg .lts').find((b) => (b.textContent || '').indexOf('全部项目') >= 0)
  if (allSc4) allSc4.click()
  await sleep(500)
  // ⚠ 只点**状态片那一行**里文字完全等于「待验收」的按钮，别按全局面板找
  //   （上一版按 all('.ltp-chip') 找，把标签区的同名片也点了 —— 目检当场发现）。
  const statusRow = document.querySelector('#log-task-panel .ltp-frow:nth-of-type(4)')
  const vChip = Array.prototype.slice.call(
    document.querySelectorAll('#log-task-panel .ltp-chip')
  ).find((b) => (b.textContent || '').trim() === '待验收')
  if (vChip) vChip.click()
  await sleep(600)
` : ''}
  ${extra === 'norw' ? `
  // 有驳回卡时顶部也不许出现返工台横幅（2026-11-08 已整个删除）
  const NT = (id, title, st, extra) => Object.assign({
    id, title, status: st, priority: '中', project: 'demo', tags: [], body: '',
    created: '2026-09-01T00:00:00.000Z', updated: '2026-10-28T00:00:00.000Z',
    fm: { id, title, status: st, project: 'demo' }, path: 'C:/mock/task-data/' + id + '.md',
  }, extra || {})
  window.__fcTest.setTasks([
    NT('nr-1', '被驳回的卡：横幅删了但它还在看板里', '驳回', { result_log: '[2026-10-28 09:30] 验收驳回：第二次：按钮点不动' }),
    NT('nr-2', '待办样例', '待办'),
    NT('nr-3', '进行中样例', '进行中'),
  ])
  await sleep(400)
  // 重新进一次看板：不重载的话画面上还是旧夹具（没有任何驳回卡，证明不了“横幅没了”）
  clickText('待办'); await sleep(500)
  clickText('看板'); await sleep(900)
` : ''}
  ${extra === 'qncontinue' ? `
  // 2026-12-31（卡 1231 · 付费入口统一）：预置上次规划靶子 → 打开已批准卷 → 页头“继续上次规划”
  try {
    await window.tegula.prefsSet('fc_plan_last_ronghua', {
      decision: '先把主页做顺', better: '参考城市地图那版', at: Date.now(),
    })
  } catch {}
  const qcb = all('#bar button, #views button').find((b) => (b.textContent || '').indexOf('问卷') >= 0)
  if (qcb) { qcb.click(); await sleep(700) }
  const doneC = all('#qn-modal .qn-hint button').find((b) => (b.textContent || '').indexOf('已处理') >= 0)
  if (doneC) { doneC.click(); await sleep(400) }
  const mdeckC = all('#qn-modal .qn-deck').find((d) => (d.textContent || '').indexOf('墨坊') >= 0)
  if (mdeckC) { mdeckC.click(); await sleep(900) }
  ` : ''}
  ${extra === 'qnlock' ? `
  // 2026-12-01：已批准卷 → 需求锁定书（已锁定 / 未决分开）
  const qlb = all('#bar button, #views button').find((b) => (b.textContent || '').indexOf('问卷') >= 0)
  if (qlb) qlb.click()
  await sleep(600)
  const doneBtn = all('#qn-modal .qn-hint button').find((b) => (b.textContent || '').indexOf('已处理') >= 0)
  if (doneBtn) { doneBtn.click(); await sleep(400) }
  const mdeck = all('#qn-modal .qn-deck').find((d) => (d.textContent || '').indexOf('墨坊') >= 0)
  if (mdeck) { mdeck.click(); await sleep(500) }
  const opt = all('#qn-modal .qn-opt')[1] || all('#qn-modal .qn-opt')[0]
  if (opt) { opt.click(); await sleep(250) }
  const qdone = all('#qn-modal .qn-ft button').find((b) => (b.textContent || '').indexOf('看结果') >= 0)
  if (qdone) { qdone.click(); await sleep(400) }
  const lk = all('#qn-modal .qn-ft button').find((b) => (b.textContent || '').indexOf('需求锁定书') >= 0)
  if (lk) { lk.click(); await sleep(500) }
` : ''}
  ${extra === 'qnopinion' ? `
  // 2026-11-15：开问卷 → 点第一卷 → 题目页（要拍到「我的意见」块与选项上的角标）
  const qbtn = all('#bar button, #views button').find((b) => (b.textContent || '').indexOf('问卷') >= 0)
  if (qbtn) qbtn.click()
  await sleep(900)
  const d1 = document.querySelector('#qn-modal .qn-deck')
  if (d1) d1.click()
  await sleep(1200)
` : ''}
  ${extra === 'qnedit' ? `
  // 2026-12-14（拆组件第四刀）：开问卷 → 点第一卷 → 点“改一句…”→ 拍输入框
  const qbtnE = all('#bar button, #views button').find((b) => (b.textContent || '').indexOf('问卷') >= 0)
  if (qbtnE) qbtnE.click()
  await sleep(900)
  const dE = document.querySelector('#qn-modal .qn-deck')
  if (dE) dE.click()
  await sleep(1200)
  const ed = all('#qn-modal .qn-ft button').find((b) => (b.textContent || '').indexOf('改一句') >= 0)
  if (ed) ed.click()
  await sleep(400)
` : ''}
  ${extra === 'qnall' ? `
  // 2026-12-14（拆组件第五刀）：开问卷 → 点第一卷 → 切“整卷”—— 拍题卡流。
  const qbtnA = all('#bar button, #views button').find((b) => (b.textContent || '').indexOf('问卷') >= 0)
  if (qbtnA) qbtnA.click()
  await sleep(900)
  const dA = document.querySelector('#qn-modal .qn-deck')
  if (dA) dA.click()
  await sleep(1200)
  const allSeg = all('#qn-modal .qn-seg button').find((b) => (b.textContent || '').trim() === '整卷')
  if (allSeg) allSeg.click()
  await sleep(500)
` : ''}
  ${extra === 'helptab' ? `
  // 顶栏 ? 按钮 → 使用手册（它不在页签里，按文字点 '?'）
  const qb = all('button').find((b) => (b.textContent || '').trim() === '?')
  if (qb) qb.click()
  await sleep(900)
` : ''}
  ${extra === 'helpsetup' ? `
  const qb2 = all('button').find((b) => (b.textContent || '').trim() === '?')
  if (qb2) qb2.click()
  await sleep(900)
  const setupToc = all('.help-view .help-toc-item').find((b) => (b.textContent || '').indexOf('十七、') >= 0)
  if (setupToc) { setupToc.click(); await sleep(600) }
` : ''}
  ${extra === 'helpai' ? `
  const qb3 = all('button').find((b) => (b.textContent || '').trim() === '?')
  if (qb3) qb3.click()
  await sleep(900)
  const aiToc = all('.help-view .help-toc-item').find((b) => (b.textContent || '').indexOf('九、') >= 0)
  if (aiToc) { aiToc.click(); await sleep(600) }
` : ''}
  ${extra === 'helpmap' ? `
  const qb4 = all('button').find((b) => (b.textContent || '').trim() === '?')
  if (qb4) qb4.click()
  await sleep(900)
  const mapToc = all('.help-view .help-toc-item').find((b) => (b.textContent || '').indexOf('四、每个页签') >= 0)
  if (mapToc) { mapToc.click(); await sleep(600) }
  const mapBody = document.querySelector('.help-view .help-content')
  if (mapBody) mapBody.scrollTop = mapBody.scrollHeight
  await sleep(300)
` : ''}
  ${extra === 'pluginsabsent' ? `
  window.__fcTest.setDshAbsent(true)
  {
    const mb = document.querySelector('#views .more-btn')
    if (mb) { mb.click(); await sleep(400) }
    const opt = all('.more-pop .more-opt').find((b) => (b.textContent || '').indexOf('插件') >= 0)
    if (opt) { opt.click(); await sleep(900) }
  }
` : ''}
  ${extra === 'moremenu' ? `
  const mBtn = document.querySelector('#views .more-btn')
  if (mBtn) mBtn.click()
  await sleep(600)
` : ''}
  ${extra === 'vlayout' ? `
  // 2026-11-18：顶部工具栏工作区画布 —— 从“更多”里点「顶栏工作区…」打开。
  const mBtn2 = document.querySelector('#views .more-btn')
  if (mBtn2) mBtn2.click()
  await sleep(500)
  const wsOpt = all('.more-pop .more-opt').find((b) => (b.textContent || '').indexOf('工作区') >= 0)
  if (wsOpt) wsOpt.click()
  await sleep(900)
` : ''}
  ${extra === 'lp' ? `
  // 2026-11-30：启动台收在「更多」里 —— 先开更多再点页签
  {
    const mb = document.querySelector('#views .more-btn')
    if (mb) { mb.click(); await sleep(400) }
    const opt = all('.more-pop .more-opt').find((b) => (b.textContent || '').indexOf('启动台') >= 0)
    if (opt) { opt.click(); await sleep(800) }
  }
` : ''}
  ${extra === 'appedit' ? `
  // 2026-12-30（UI 全收尾 · 第十批）：启动台 → “+ 添加应用”打开 AppEditModal
  {
    const mb = document.querySelector('#views .more-btn')
    if (mb) { mb.click(); await sleep(400) }
    const opt = all('.more-pop .more-opt').find((b) => (b.textContent || '').indexOf('启动台') >= 0)
    if (opt) { opt.click(); await sleep(800) }
    const add = all('#board.launchpad button').find((b) => (b.textContent || '').indexOf('添加应用') >= 0)
    if (add) { add.click(); await sleep(700) }
  }
` : ''}
  ${extra === 'settingsproject' ? `
  // 2026-12-30（UI 全收尾 · 第十批）：设置弹窗 → “项目”页（ProjectSettings）
  {
    const tab = all('#smodal .settings-nav-btn').find((b) => (b.textContent || '').trim() === '项目')
    if (tab) { tab.click(); await sleep(600) }
  }
` : ''}
  ${extra === 'migratemodal' ? `
  // 2026-12-31（卡 1231 · 第十六批）：设置 → 数据与归档 → 修改目录… → 确认框取消 → 迁入确认弹窗
  {
    const navM = all('#smodal .settings-nav-btn').find((b) => (b.textContent || '').indexOf('数据与归档') >= 0)
    if (navM) { navM.click(); await sleep(500) }
    window.__fcTest.setMigratePick('E:/demo/migrate-target')
    const pickBtn = all('#smodal button').find((b) => (b.textContent || '').indexOf('修改目录') >= 0)
    if (pickBtn) { pickBtn.click(); await sleep(800) }
    const dlgCancel = document.querySelector('[data-confirm-cancel]')
    if (dlgCancel) { dlgCancel.click(); await sleep(600) }
    // 2026-12-31（bug 卡 efdfb78a 修复）：迁入弹窗已抬到 z-index 80，直接盖在设置弹窗上可见可点。
  }
` : ''}
  ${extra === 'boardfilterchips' ? `
  // 2026-12-30（UI 全收尾 · 第十批）：看板筛选 → 选“进行中” → 生效条出现“清除全部”
  {
    const fb = document.querySelector('.fbar-filter-btn')
    if (fb) { fb.click(); await sleep(400) }
    const opt = all('.fpop .fpop-opt').find((b) => (b.textContent || '').trim() === '进行中')
    if (opt) { opt.click(); await sleep(450) }
    const cl = document.querySelector('.fpop-close')
    if (cl) { cl.click(); await sleep(400) }
  }
` : ''}
  ${extra === 'ideas' ? `
  // 2026-12-03：想法收进「更多」—— 先开更多再点页签（否则这张图会拍成看板）
  {
    const mb = document.querySelector('#views .more-btn')
    if (mb) { mb.click(); await sleep(400) }
    const opt = all('.more-pop .more-opt').find((b) => (b.textContent || '').indexOf('想法') >= 0)
    if (opt) { opt.click(); await sleep(800) }
  }
` : ''}
  ${extra === 'ideasdraft' ? `
  // 2026-12-23：想法重做 —— 点开有稿待签收的那条，拍 说明+一眼表+签收
  {
    const mb = document.querySelector('#views .more-btn')
    if (mb) { mb.click(); await sleep(400) }
    const opt = all('.more-pop .more-opt').find((b) => (b.textContent || '').indexOf('想法') >= 0)
    if (opt) { opt.click(); await sleep(800) }
    const row = all('#board.ideas-view .idea-row').find((r) => r.getAttribute('data-idea-id') === 'idea-d')
    const btn = row && Array.prototype.slice.call(row.querySelectorAll('button')).find((b) => (b.textContent || '').trim() === '看稿')
    if (btn) { btn.click(); await sleep(700) }
  }
` : ''}
  ${extra === 'ideasdraftbottom' ? `
  // 2026-12-23：想法重做 —— 滚到说明后半段 + 签收按钮
  {
    const mb = document.querySelector('#views .more-btn')
    if (mb) { mb.click(); await sleep(400) }
    const opt = all('.more-pop .more-opt').find((b) => (b.textContent || '').indexOf('想法') >= 0)
    if (opt) { opt.click(); await sleep(800) }
    const row = all('#board.ideas-view .idea-row').find((r) => r.getAttribute('data-idea-id') === 'idea-d')
    const btn = row && Array.prototype.slice.call(row.querySelectorAll('button')).find((b) => (b.textContent || '').trim() === '看稿')
    if (btn) { btn.click(); await sleep(700) }
    const signRow = document.querySelector('#board.ideas-view .idea-sign-row')
    if (signRow) signRow.scrollIntoView({ block: 'center' })
    await sleep(500)
  }
` : ''}
  ${extra === 'projqa' ? `
  // 2026-12-23：项目问答子视图 —— 选中演示项目后点“问答”
  {
    const li = all('#board.pv .pv-ms .ms-li').find((x) => (x.textContent || '').indexOf('演示项目') >= 0)
    if (li) { li.click(); await sleep(400) }
    const qb = document.querySelector('#board.pv .ms-detail .oacts [data-project-qa]')
    if (qb) { qb.click(); await sleep(800) }
  }
` : ''}
  ${extra === 'membatch' ? `
  // 2026-12-01（用户第 2 条）：批量回收站确认态。
  // 夹具默认只有 1 条已驳回 —— 先用桩再撤一条，保证能看见“已选 2 条 / 移入回收站（2）”。
  {
    try { await window.tegula.memorySetStatus('memory/lessons/b.md', '已撤销', '截图用') } catch {}
    const ch = all('.memory-view .mem-status-chips button').find((b) => /已驳回/.test(b.textContent || ''))
    if (ch) { ch.click(); await sleep(700) }
    // 逐条勾、每次重新取节点：第一次勾选会让批量条插入 DOM，旧 NodeList 里的第二个节点可能已被替换
    for (let i = 0; i < 2; i++) {
      const boxes = all('.memory-view .mem-item .mem-pick input[type="checkbox"]')
      if (!boxes[i]) continue
      boxes[i].checked = true
      boxes[i].dispatchEvent(new Event('change', { bubbles: true }))
      await sleep(250)
    }
    const btn = all('.memory-view .mem-batch button').find((b) => (b.textContent || '').indexOf('移入回收站') >= 0)
    if (btn) { btn.click(); await sleep(500) }
  }
` : ''}
  ${extra === 'memwatch' ? `
  // 2026-12-01：弱相关段（列表页）；2026-12-02：展开拍内部两栏对照
  await sleep(700)
  {
    const ws = all('.memory-view .mem-weak summary')[0]
    if (ws) { ws.click(); await sleep(300) }
  }
` : ''}
  ${extra === 'memrec' ? `
  // 2026-12-01：详情里的“同类旧条 / 疑似复发”
  {
    const db = all('.memory-view .mem-item button').find((b) => /详情/.test(b.textContent || ''))
    if (db) { db.click(); await sleep(700) }
  }
` : ''}
  ${extra === 'memorganize' ? `
  // 2026-12-01：记忆整理包 —— 确认 → 生成 → 拍 stats 与包内容
  {
    const ob = all('.memory-view button').find((b) => (b.textContent || '').trim() === '生成整理包')
    if (ob) { ob.click(); await sleep(300) }
    const go = all('.memory-view .mem-organize button').find((b) => (b.textContent || '').indexOf('生成整理包') >= 0)
    if (go) { go.click(); await sleep(900) }
  }
` : ''}
  ${extra === 'mempending' ? `
  // 2026-12-26：切到“待审批”收件箱，拍 claim / why / 证据 / 来源 / 安全项与通过/改/驳回。
  {
    const tb = all('.memory-view .mem-tabs button').find((b) => /待审批/.test(b.textContent || ''))
    if (tb) { tb.click(); await sleep(900) }
  }
` : ''}
  ${extra === 'memcleanup' ? `
  // 2026-12-26：切到“存量清理”分组，拍四组样例与按组确认按钮（未确认不改状态）。
  {
    const tb = all('.memory-view .mem-tabs button').find((b) => /存量清理/.test(b.textContent || ''))
    if (tb) { tb.click(); await sleep(900) }
  }
` : ''}
  ${extra === 'memdetail' ? `  // 2026-11-30（11-29 第 4 条）：已驳回行 → 详情 → 移入回收站（确认条不点，拍“能操作”的样子）
  {
    const ch = all('.memory-view .mem-status-chips button').find((b) => /已驳回/.test(b.textContent || ''))
    if (ch) { ch.click(); await sleep(600) }
    const rb = all('.memory-view .mem-item button').find((b) => (b.textContent || '').indexOf('详情') >= 0)
    if (rb) { rb.click(); await sleep(700) }
  }
` : ''}
  ${extra === 'memedit' ? `
  // 2026-11-18：记忆页的“记一条”编辑框
  const nb = all('.memory-view button').find((b) => (b.textContent || '').indexOf('记一条') >= 0)
  if (nb) nb.click()
  await sleep(700)
` : ''}
  ${extra === 'memset' ? `
  // 2026-11-20：滚到设置页「记忆」小节（总开关 + 两个子开关）
  const secs = Array.prototype.slice.call(document.querySelectorAll('#smodal .sect'))
  const ms = secs.find((s) => (s.textContent || '').indexOf('启用记忆') >= 0)
  if (ms) ms.scrollIntoView({ block: 'center' })
  await sleep(500)
` : ''}
  ${extra === 'shapelogset' ? `
  // 2026-12-25（问卷 S1 A）：滚到设置页“日志”小节 —— 筹划派单自动生成日志（默认开，可关）
  const logSec = document.getElementById('set-shape-log')
  if (logSec) logSec.scrollIntoView({ block: 'center' })
  await sleep(500)
` : ''}
  ${extra === 'logshape' ? `
  // 2026-12-25（问卷 S2 A）：日志卡标题行独立“筹划”徽章 —— 点一下打开筹划记录
  window.__fcTest.setLogs([
    { id: 'log-shot-shape-talk', title: '谈筹划：施工调度小工具', project: 'demo', status: 'completed',
      created: '2026-12-25T02:00:00.000Z', content: '由筹划页派给 DSH 开始对话。', fromShape: 'sh-20261222-demo' },
    { id: 'log-shot-shape-work', title: '开工接力：施工调度小工具', project: 'demo', status: 'active', running: true,
      created: '2026-12-25T03:00:00.000Z', content: '由筹划页派给 DSH 开工（接力上一轮）。', fromShape: 'sh-20261222-demo',
      continueFrom: 'log-shot-shape-talk', nextSteps: '下一轮：把导出补上' },
    { id: 'log-shot-plain', title: '普通日志：没有筹划徽章', project: 'demo', status: 'active',
      created: '2026-12-25T04:00:00.000Z', content: '普通内容。' },
  ])
  clickText('看板'); await sleep(450); clickText('日志'); await sleep(700)
` : ''}
  ${extra === 'logshapeinherit' ? `
  // 2026-12-27（用户反馈）：日志页不再挂作战计划日推；继承父链筹划徽章的后续日志也要能一键看筹划。
  window.__fcTest.setLogs([
    { id: 'log-shot-inherit-root', title: '开工接力：施工调度小工具', project: 'demo', status: 'completed',
      created: '2026-12-25T02:00:00.000Z', content: '由筹划页派给 DSH 开工（接力上一轮）。', fromShape: 'sh-20261222-demo' },
    { id: 'log-shot-inherit-child', title: '后续日志：继承筹划徽章', project: 'demo', status: 'active', running: true,
      created: '2026-12-25T03:00:00.000Z', content: '续写这一轮，自己没有 from_shape。', continueFrom: 'log-shot-inherit-root' },
    { id: 'log-shot-inherit-plain', title: '普通日志：没有筹划徽章', project: 'demo', status: 'active',
      created: '2026-12-25T04:00:00.000Z', content: '普通内容。' },
  ])
  clickText('看板'); await sleep(450); clickText('日志'); await sleep(700)
` : ''}
  ${extra === 'skills' || extra === 'plugins' || extra === 'skillsagents' ? `
  // 2026-11-20：技能页 / 插件页都在「更多」里 —— 先开更多再点页签（见 CASES_ALL 那段注释）。
  // 2026-11-21：插件页截图要同时看见“密钥缺失 → 生成密钥”这个主动修复入口。
  ${extra === 'plugins' ? `if (window.__fcTest && window.__fcTest.setDshSecretMissing) window.__fcTest.setDshSecretMissing(true)` : ''}
  {
    const mb0 = document.querySelector('#views .more-btn')
    if (mb0) { mb0.click(); await sleep(400) }
    const lab = ${JSON.stringify(extra === 'skills' || extra === 'skillsagents' ? '接入' : '插件')}
    const opt = all('.more-pop .more-opt').find((b) => (b.textContent || '').indexOf(lab) >= 0)
    if (opt) { opt.click(); await sleep(900) }
    ${extra === 'skillsagents' ? `const ae = document.querySelector('.skills-view .skills-agents'); if (ae) ae.scrollIntoView({ block: 'start' }); await sleep(500)` : ''}
  }
` : ''}
  ${extra === 'shapefilter' ? `
  // 2026-12-26：筹划侧栏搜索“导出” —— 列表只剩命中那条，计数变成 1 / 2
  {
    const sq = document.querySelector('[data-shape-search]')
    if (sq) {
      sq.value = '导出'
      sq.dispatchEvent(new Event('input', { bubbles: true }))
      await sleep(900)
    }
  }
` : ''}
  ${extra === 'aboutmodal' ? `
  // 2026-12-18：关于页 LOGO 的截图必须真的打开弹窗，不能只拍看板。
  {
    const aboutBrand = document.querySelector('#bar .brand')
    if (aboutBrand) aboutBrand.click()
    await sleep(600)
  }
` : ''}
  ${(extra === 'logdupbefore' || extra === 'logdupafter') ? `
  // 2026-12-14（用户：点错派单，同一条日志开了两个会话）：日志页“发送给 DSH”的确认弹窗。
  // 前 = 没有派单历史（通用费用确认）；后 = 已派出过一次（重复确认，带上次时间/会话 id/结论）。
  window.__fcTest.setLogs([
    { id: 'log-shot-dup', title: '把这条日志的下一步发给 DSH',
      content: '正文片段：服务起不来，先看现状再改。', nextSteps: '先做 A，再做 B。',
      status: 'active', project: 'demo-shot', agentName: 'DSH', created: '2026-12-14T03:00:00.000Z' },
  ])
  window.__fcTest.setDispatchPrior(${extra === 'logdupafter' ? JSON.stringify(SHOT_PRIOR) : 'null'})
  clickText('看板'); await sleep(300); clickText('日志'); await sleep(900)
  {
    const dbtn = document.querySelector('.log-card[data-log-id="log-shot-dup"] .log-dsh-btn')
    if (dbtn) { dbtn.click(); await sleep(800) }
  }
  ` : ''}
  ${extra === '2026-09-30' ? `
  // 日历“改法 A”的展开态：点开 9-30 那格的“+N 条”，截图里要能看到"铺满整格"的样子
  const cells = all('main.calendar-view .calcell').filter(c => (c.textContent || '').indexOf('日历密度样例一') >= 0)
  if (cells[0]) { const mb = cells[0].querySelector('.cal-cell-more'); if (mb) mb.click() }
  await sleep(600)` : ''}
  ${extra === 'planbottom' ? `
  // 2026-12-20（卡 212dd88b）：滚到规划页底 —— 改前/改后同视口同数据对照用
  {
    const el = document.querySelector('[data-planning-home]')
    if (el) el.scrollTop = el.scrollHeight
    else window.scrollTo(0, document.body.scrollHeight)
  }
  await sleep(600)` : ''}
  ${extra === 'planorgans' ? `
  // 2026-12-20（卡 212dd88b）：滚到活器官段（判定器 / 验收在最上面）
  {
    const el = document.querySelector('[data-planning-organ-judge]')
    if (el) el.scrollIntoView({ block: 'start' })
  }
  await sleep(600)` : ''}
  ${extra === 'plananswers' ? `
  // 2026-12-28：规划答卷段 —— 选演示项目（有答卷夹具），滚到答卷块
  {
    const chip = document.querySelector('[data-planning-project="demo"]')
    if (chip) { chip.click(); await sleep(700) }
    const el = document.querySelector('[data-plan-answers]')
    if (el) el.scrollIntoView({ block: 'start' })
  }
  await sleep(900)` : ''}
  ${extra === 'plananswerreask' ? `
  // 2026-12-31（卡 1231 · 付费入口统一）：答卷打回后出现“再问一次”
  {
    const chipR = document.querySelector('[data-planning-project="demo"]')
    if (chipR) { chipR.click(); await sleep(700) }
    const rejB = all('[data-plan-answer-detail] button').find((b) => (b.textContent || '').trim() === '打回')
    if (rejB) { rejB.click(); await sleep(400) }
    const rejC = document.querySelector('[data-plan-reject-confirm]')
    if (rejC) { rejC.click(); await sleep(700) }
    const rq = document.querySelector('[data-plan-reask]')
    if (rq && rq.scrollIntoView) rq.scrollIntoView({ block: 'center' })
  }
  await sleep(600)` : ''}
  ${extra === 'projectlaw' ? `
  // 2026-12-29：项目约法页 —— 三份文件夹具 + 待采纳的更新建议（来自规划答卷 pa-demo-1）
  {
    if (window.__fcTest && window.__fcTest.setLawFixtures) {
      window.__fcTest.setLawFixtures({
        spec: { exists: true, ok: true, relPath: '立项契约.md · 技术规范（Spec）', path: 'E:/CODE/CangKu/fangcun/立项契约.md', source: 'contract', version: 1, updated: '2026-12-23', entries: [], outOfScope: [], proposals: [] },
        specText: '## 技术规范（Spec）\\n### 硬规范\\n- S-01: 运行环境定死 Windows 11 桌面（x64）\\n- S-02: 主产品形态是 Electron 桌面端',
        contract: { exists: true, text: '## 终态形态\\n本地优先的项目全周期管理台。\\n\\n## 验收线\\n验收按 Spec 编号核对。', path: 'E:/CODE/CangKu/fangcun/立项契约.md', repo: 'E:/CODE/CangKu/fangcun' },
        policy: {
          demo: '## 方针边界\\n1. 不乱改乱删用户的数据。\\n2. 未经用户允许不提供风险项服务。',
          'fangcun-base': '## 方针边界\\n1. 不乱改乱删用户的数据。\\n2. 未经用户允许不提供风险项服务。',
        },
      })
    }
    // 夹具先设、再切项目触发重读（默认选中的就是 demo，直接点它不会重读）
    const demo2Chip = document.querySelector('[data-planning-project="demo2"]')
    if (demo2Chip) { demo2Chip.click(); await sleep(500) }
    const demoChip = document.querySelector('[data-planning-project="demo"]')
    if (demoChip) { demoChip.click(); await sleep(900) }
    await sleep(900)
  }` : ''}
})()`
    let n = 0
    const next = () => {
      if (n >= CASES.length) return done()
      const [page, view, name, extra, vtBudget] = CASES[n++]
    fs.writeFileSync(harnessPath, harness(driver(page, view, extra), ACK_SEED + VER_SEED + 'window.__FC_SHOT=true;\n'
      + (extra === 'wizard' ? 'window.__FC_FIRST_RUN=true;\n' : '')), 'utf-8')
      const shotProf = mkProfile('fc-shot-')
      const png = path.join(outDir, name + '.png')
      // ⚠ 先删旧图再拍：判据是“这张图是**这次**拍出来的”，不是“目录里有这么个文件”。
      //   2026-10-14 真事：上一轮留下的同名旧图让 Edge 没写也报 OK，截图"成功"了 17 张，
      //   实际一张都没更新（打开一看还是几天前的界面）。**存在 ≠ 本轮产出。**
      try { fs.rmSync(png, { force: true }) } catch { /* 忽略 */ }
      const c = spawn(browser, [
        // 2026-10-09：截图证据必须拍“动画的终态”而不是半透明的中间帧 ——
        // numIn 入场动画在 virtual-time 截图里会冻结在起始态（KPI 数字/阻塞按钮变幽灵字，
        // 目检两次误报"元素重叠/按钮不存在"）。关动画 = 每次拍出的都是确定的最终画面。
        '--headless=new', '--force-prefers-reduced-motion', '--disable-gpu', '--no-sandbox', '--allow-file-access-from-files',
        '--disable-extensions', '--window-size=' + (process.env.FC_SHOT_SIZE || '1440,900'), '--hide-scrollbars',
        // 独立 profile（同上）：截图 harness 里预置了"已同意免责声明"，但那只在**空 localStorage**
        // 上才意味着"干净的主界面"——用系统 profile 跑等于赌它没被写过。
        '--user-data-dir=' + shotProf,
        // 显式钉住 1:1。⚠ 本机**实测**：不加这条 Edge 也是 1440×900（headless 默认 1:1），
        //   所以它不是"修了什么 bug"，而是防止换到 DPI 不同的机器上悄悄变成 0.75/1.25 倍 ——
        //   截图是给人目检的，尺寸漂移会让前后两张根本没法对比。
        '--force-device-scale-factor=' + (process.env.FC_SHOT_SCALE || '1'),
        '--virtual-time-budget=' + (vtBudget || 20000), '--screenshot=' + png,
        'file:///' + harnessPath.replace(/\\/g, '/'),
      ], { stdio: ['ignore', 'pipe', 'pipe'], env, windowsHide: true })
      c.on('close', () => {
        rmProfile(shotProf)
        const okk = fs.existsSync(png) && fs.statSync(png).size > 5000
        console.log((okk ? 'OK   ' : 'FAIL ') + name + '.png  (' + (okk ? fs.statSync(png).size : 0) + ' bytes)')
        if (!okk) process.exitCode = 1
        next()
      })
    }
    var done = () => {
      // 2026-12-30：调试可选 FC_KEEP_HARNESS=1 留下 harness（默认仍删，不扰动正常跑）。
      if (process.env.FC_KEEP_HARNESS !== '1') {
        try { fs.unlinkSync(harnessPath) } catch { /* 忽略 */ }
      }
      console.log('截图目录：' + outDir)
      process.exit(process.exitCode || 0)
    }
    return next()
  }

  // 2026-11-06：把**真实的** package.json 版本注入页面（`window.__FC_VER`）。
  // 此前桩里写死 '0.6.3'、断言里也写死 '/0\.6\.3/' —— 一升版本，"技能页写清了当前版本"
  // 这条就变成在验一个不存在的版本（夹具写死 = 定时炸弹，绿得毫无意义）。
  const pkgVer = (() => {
    try { return String(JSON.parse(fs.readFileSync(path.join(DESKTOP, 'package.json'), 'utf-8')).version || '') } catch { return '' }
  })()
  const seedVer = 'window.__FC_VER=' + JSON.stringify(pkgVer) + ';\n'
    // 源码守卫结果（hover 抖动）：拼进 seed，断言里读 window.__fcHoverNoLayout
    + HOVER_GUARD_SEED
    + LOAD_RACE_GUARD_SEED
  /**
   * 2026-12-03：断言脚本先过一遍语法检查。
   *
   * 为什么加这一道：断言脚本里少一个 `}` 时，注入 HTML 后浏览器**一行都不执行**，
   * 于是 CDP 侧只看到「dom 不变、title 停在 FC harness」，傻等 300 秒才报「兜底超时」——
   * 报错完全指不到真正的原因（本机今天就这么烧了 10 分钟）。语法错误 1 秒就能判。
   */
  {
    const chk = require('child_process').spawnSync(process.execPath, ['--check', ASSERT], { encoding: 'utf-8' })
    if (chk.status !== 0) {
      console.error('FAIL  断言脚本有语法错误（浏览器里会一行都不跑，别去查渲染层）：')
      console.error(String(chk.stderr || '').split('\n').slice(0, 6).join('\n'))
      console.error('      文件：' + ASSERT)
      process.exit(1)
    }
  }
  // 2026-12-31（卡 1231 · 界面体检）：`--ui-health` 不验首启免责声明，用和截图同一份“已同意”seed 直接进主界面；
  // 普通断言流程仍刻意不 seed（那套要真跑一遍首启强制确认）。
  const runSeed = UI_HEALTH ? ACK_SEED + VER_SEED + 'window.__FC_HEALTH=true;\n' : seedVer
  fs.writeFileSync(harnessPath, harness(fs.readFileSync(ASSERT, 'utf-8'), runSeed), 'utf-8')
  console.log(UI_HEALTH ? '== 界面体检（逐视图几何，无头浏览器）==' : '== 渲染层 DOM 断言（无头浏览器）==')
  console.log('browser:', browser)
  console.log('harness:', harnessPath)

  const onceProf = mkProfile('fc-web-')
  const args = [
    '--headless=new',
    '--disable-gpu',
    '--no-sandbox',
    '--allow-file-access-from-files',
    '--disable-extensions',
    // 2026-09-30：回收站多选断言加了 6 次点击 + waitFor，20000 虚拟毫秒会在断言跑完前
    // 把页面掐掉（表现为“没拿到断言结果”）。抬到 30000，与手动 --dump-dom 复跑一致。
    // 2026-10-03：又加了技能页多目标（卡 010/011）+ 设置页折叠（013）+ 看板归档提示条（012）
    // 三节、含数次 sleep/waitFor → 30000 再次不够，抬到 45000。
        // 2026-10-11：又加了筛选栏改版（点触发按钮 → 面板 → 点选项 → 点 ✕ 撤销）与设置页顺序断言，
    // 睡眠总量再次逼近上限 → 抬到 90000。
    '--virtual-time-budget=180000',
    // ⚠ 窗口尺寸必须与 CDP 兜底路径（`--window-size=1440,900`）**一致**：
    //   不然同一份断言在"一次性模式"（默认约 800×600 → innerWidth≈756）与兜底模式下
    //   量出来的几何完全不同 —— 表现为**同一个断言时红时绿**（2026-10-11 实测：
    //   浮层越界那条在 vw=756 时红、在 vw=1440 时绿）。
    '--window-size=1440,900',
    // ⚠ 2026-10-16：必须给**独立 profile**。此前主流程没带 `--user-data-dir`，
    //   会落到系统默认 profile —— 而"免责声明确认"就存在 localStorage 里（file:// origin），
    //   于是"首启到底弹不弹"变成**不可知**：本机跑是全新、别的机器上可能继承着旧记录，
    //   断言时红时绿。与 viaCdp 兜底路径口径统一（那边一直是独立 profile）。
    '--user-data-dir=' + onceProf,
    '--dump-dom',
    'file:///' + harnessPath.replace(/\\/g, '/'),
  ]

  const child = spawn(browser, args, { stdio: ['ignore', 'pipe', 'pipe'], env, windowsHide: true })
  let out = ''
  let err = ''
  child.stdout.on('data', (d) => { out += d.toString() })
  child.stderr.on('data', (d) => { err += d.toString() })
  // 结果收口成一处：dump-dom 与 CDP 兜底共用
  const finish = (r) => {
    console.log(r.text)
    if (!r.sum) { console.log('FAIL  结果行缺失'); process.exit(1) }
    console.log('\nRESULT ' + r.sum[1] + ' / ' + r.sum[2])
    try { fs.unlinkSync(harnessPath) } catch { /* 留一份也无妨 */ }
    process.exit(Number(r.sum[2]) === 0 ? 0 : 1)
  }

  child.on('close', async () => {
    const r = parseResult(out)
    if (r) return finish(r)
    // 一次性模式没拿到 → 改走“常驻 + CDP”再试一次（原因见 viaCdp 顶部注释）
    console.log('INFO  --dump-dom 没拿到结果，改走“常驻 + CDP”重试…')
    clearTimeout(watchdog)
    watchdog = setTimeout(() => {
      console.log('FAIL  CDP 兜底超时（' + Math.round(cdpBudget() / 1000) + 's）')
      process.exit(1)
    }, cdpBudget())
    let html = ''
    try {
      html = await viaCdp(browser, 'file:///' + harnessPath.replace(/\\/g, '/'), env)
    } catch (e) {
      console.log('      CDP 也失败: ' + ((e && e.message) || e))
    }
    const r2 = parseResult(html)
    if (r2) return finish(r2)
    console.log('FAIL  没拿到断言结果（页面没跑完 / 浏览器参数失效）')
    console.log('      tail(stderr): ' + err.trim().split('\n').slice(-4).join(' ⏎ '))
    console.log('      tail(stdout): ' + out.trim().slice(-300))
    console.log('      cdp 取回的 DOM 长度: ' + String(html || '').length)
    console.log('RESULT 0 / 1')
    process.exit(1)
  })

  // 看门狗：正常一次跑完只要 1–3 秒（实测），所以它只在**浏览器真的卡住**时才响。
  // ⚠ 2026-10-11 改行为：原来这里直接 `process.exit(1)` —— 一次浏览器启动抽风就把整轮判红，
  //   而下面明明还有一条能救回来的 CDP 兜底路径。现在只杀子进程，把控制权交回 close 回调
  //   （它会自动走 CDP 重试）。**卡住 ≠ 断言失败**，别让环境抖动冒充回归。
  let watchdog = setTimeout(() => {
    console.log('INFO  --dump-dom 阶段超时（240s）→ 杀掉子进程，改走 CDP 兜底重试…')
    try { child.kill() } catch { /* ignore */ }
  }, 240000)
}

main()
