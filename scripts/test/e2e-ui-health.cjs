#!/usr/bin/env node
/**
 * 界面体检入口（2026-12-31 · 卡 1231 界面体检重叠/溢出/无样式类名已修-16 处）
 *
 * 跑的是 `scripts/test/e2e-renderer-web.cjs --ui-health`：
 * 同一份构建产物 + 同一个假 preload，在无头浏览器里逐视图（18 个顶栏页签）检查
 * “重叠 / 溢出 / 错位”三类“看起来像界面坏了”的几何问题，外加两条反例自测
 * （绝对定位浮层重叠必须被允许清单放过；普通流内重叠按钮必须被抓住）。
 * 驱动脚本：`desktop/test/ui-health-assert.js`。
 *
 * 用法：node scripts/test/e2e-ui-health.cjs  → 退出码 0 / 1 / 2
 */
'use strict'
const path = require('path')
const { spawnSync } = require('child_process')

const ROOT = path.resolve(__dirname, '..', '..')
const runner = path.join(ROOT, 'scripts', 'test', 'e2e-renderer-web.cjs')
const r = spawnSync(process.execPath, [runner, '--ui-health'], {
  cwd: ROOT,
  stdio: 'inherit',
  windowsHide: true,
})
if (r.error) {
  console.error('FAIL  界面体检启动失败：' + r.error.message)
  process.exit(2)
}
process.exit(r.status === null ? 1 : r.status)
