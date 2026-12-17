#!/usr/bin/env node
/**
 * 判定器 / 收敛账的稳定调度入口（2026-12-17 · 卡 5657e326 / 25c2efd4 / 1217 收尾）
 *
 * 唯一实现是 `desktop/src/shared/planJudge.ts`（编译到 `desktop/dist/main/checks/plan-judge-cli.js`）。
 * `scripts/plan.py` 与 `scripts/converge.py` 只把参数带到这里，不再自己解析 frontmatter / 自己算。
 *
 * 为什么不让 Python 直接 require：Python 只读脚本要能在仓库根直接跑；这个薄壳负责
 * “缺编译产物时说清楚先 build”，免得报一个 Node 的 MODULE_NOT_FOUND。
 */
const fs = require('fs')
const path = require('path')

const ROOT = path.resolve(__dirname, '..')
const CLI = path.join(ROOT, 'desktop', 'dist', 'main', 'checks', 'plan-judge-cli.js')

if (!fs.existsSync(CLI)) {
  console.error('缺编译产物：' + CLI)
  console.error('先运行：cd desktop && npm run build')
  process.exit(2)
}

let mod
try {
  mod = require(CLI)
} catch (e) {
  console.error('加载判定器 CLI 失败：' + ((e && e.stack) || e))
  process.exit(1)
}
if (typeof mod.main !== 'function') {
  console.error('判定器 CLI 没有导出 main()：' + CLI)
  process.exit(2)
}
mod.main(process.argv.slice(2)).then((code) => process.exit(Number(code) || 0)).catch((e) => {
  console.error('判定器 CLI 失败：' + ((e && e.stack) || e))
  process.exit(1)
})
