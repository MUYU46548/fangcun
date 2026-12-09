#!/usr/bin/env node
/**
 * README 版本闸（2026-12-07）
 *
 * 病根（暮雨原话）：「README 疑似严重过时，上面甚至写"当前版本 0.7.9"。
 * 天天叫你发版你都不检查 README 等要不要更新吗？」
 *
 * 实际情况：版本真源 `desktop/package.json` 已经是 **0.9.12**，
 * README 里还写着 **0.7.9**，`verify.py` 实测 **339 项**、`e2e-renderer-web`
 * 实测 **1478 项** —— 全都落后了两百多号报点和几百条断言。
 *
 * 为什么必须做成闸：发版时改 `package.json` 是**必做步骤**（pack.cjs 会核对），
 * 而改 README 是**可忘记步骤**。忘记不会报错，于是年年过时。
 * 这个闸让「版本真源」和「README 里的当前版本」分开时就红。
 *
 * 判据：
 *   ① README 下载节必须写明「当前版本 **X.Y.Z**」，且 X.Y.Z === desktop/package.json 的 version；
 *   ② README 里所有「（**N 项**，x.y.z 实测）」的版本号不许是化石版本（必须等于当前版本）——
 *      项数允许滞后一轮，但**版本号不许**，否则读的人会以为那是现在的结果。
 */
const fs = require('fs')
const path = require('path')

const repo = path.resolve(__dirname, '..', '..')
const readmePath = path.join(repo, 'README.md')
const pkgPath = path.join(repo, 'desktop', 'package.json')

const fails = []
const notes = []

if (!fs.existsSync(readmePath)) fails.push('找不到 README.md')
if (!fs.existsSync(pkgPath)) fails.push('找不到 desktop/package.json')
if (fails.length) {
  for (const f of fails) console.log('FAIL  ' + f)
  console.log('RESULT FAIL · README 版本闸')
  process.exit(1)
}

const readme = fs.readFileSync(readmePath, 'utf8')
const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'))
const version = String(pkg.version || '').trim()

if (!/^\d+\.\d+\.\d+$/.test(version)) {
  console.log('FAIL  desktop/package.json 的 version 不合法：' + JSON.stringify(version))
  console.log('RESULT FAIL · README 版本闸')
  process.exit(1)
}
notes.push(`版本真源 desktop/package.json = ${version}`)

// ① 「当前版本 **X.Y.Z**」必须存在且等于真源
const claim = readme.match(/当前版本\s*\*\*([\d.]+)\*\*/)
if (!claim) {
  fails.push('README 下载节没有「当前版本 **X.Y.Z**」这句 —— 读的人没法知道现在是什么版本')
} else if (claim[1] !== version) {
  fails.push(`README 写「当前版本 ${claim[1]}」，版本真源是 ${version} —— 差 ${claim[1] === version ? '' : '了，读的人会被误导'}`)
} else {
  notes.push(`README 当前版本 ${claim[1]} ✓`)
}

// ② 「**N 项**，x.y.z 实测」里的版本号必须是当前版本
//    两种写法都认：`（**339 项**，0.9.12 实测）` 与 `（多视图…，**1655 项**，0.9.12 实测）`
const measured = [...readme.matchAll(/\*\*\s*(\d+)\s*项\s*\*\*\s*，\s*([\d.]+)\s*实测/g)]
if (!measured.length) {
  notes.push('README 没写「N 项 / x.y.z 实测」的量数（不算错，只是没给复跑基准）')
} else {
  for (const m of measured) {
    const n = m[1]
    const v = m[2]
    if (v !== version) {
      fails.push(`README 写「${n} 项，${v} 实测」，但当前版本是 ${version} —— ` +
        '这个数字是化石版本跑出来的，读的人会以为现在还是那样')
    } else {
      notes.push(`${n} 项 @ ${v} ✓`)
    }
  }
}

for (const n of notes) console.log('  ' + n)

if (fails.length) {
  console.log('')
  for (const f of fails) console.log('FAIL  ' + f)
  console.log('')
  console.log('改法：把 README 里的版本号改成 desktop/package.json 的 version；')
  console.log('      项数如果没重跑，就把「x.y.z 实测」一起改掉或删掉 —— 不许留着旧数字冒充现在。')
  console.log('RESULT FAIL · README 版本闸')
  process.exit(1)
}

console.log('')
console.log('RESULT PASS · README 与版本真源一致（' + version + '）')
process.exit(0)
