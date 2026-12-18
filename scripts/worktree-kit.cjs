#!/usr/bin/env node
/**
 * 方寸并行工作树套件（2026-12-19 · 卡 并行施工地基 4602a38b）
 *
 * 为什么要有它：方寸的 task-data / memory / docs / policies / registry.yaml 都不入 git，
 * 干净 worktree 里本来什么都没有；直接开三棵树做界面并行，会读不到项目记忆、清单、
 * 截图与守卫数据，或者把截图写进一棵树的 ignored 目录、删树就丢。
 *
 * 这一层只做三件事：
 *   · create：建分支 + worktree，把主工作区的运行时支持目录/文件接进新树（不复制大目录）；
 *   · list：列出本仓 worktree 与分支；
 *   · remove：安全移除 worktree（可选删分支）。
 * 不写项目数据、不跑页面、不改源码。
 *
 * 用法（仓库根）：
 *   node scripts/worktree-kit.cjs create <name> [--base <ref>] [--path <dir>] [--ci] [--no-node-modules] [--no-preflight]
 *   node scripts/worktree-kit.cjs list
 *   node scripts/worktree-kit.cjs remove <name> [--force] [--delete-branch]
 *
 * 支持目录默认只读共享（Windows junction；POSIX 目录 symlink）：
 *   task-data, memory, docs, policies, todos, ideas, notifications, backups
 * 支持文件默认硬链/复制：registry.yaml, data-dir.json
 * desktop/node_modules 默认 junction 到主树；传 --ci 改成在树内 npm ci（可改依赖时用）。
 */
const fs = require('fs')
const path = require('path')
const { spawnSync } = require('child_process')

const SUPPORT_DIRS = ['task-data', 'memory', 'docs', 'policies', 'todos', 'ideas', 'notifications', 'backups']
const SUPPORT_FILES = ['registry.yaml', 'data-dir.json']
const PREFLIGHT_TESTS = [
  'scripts/test/check-ui-redo-shots.cjs',
  'scripts/test/check-ui-base.cjs',
  'scripts/test/check-ui-freeze.cjs',
]

function fail(message) {
  const err = new Error(message)
  err.isKitError = true
  throw err
}

function run(cmd, args, opts = {}) {
  const r = spawnSync(cmd, args, { encoding: 'utf8', ...opts })
  if (r.error) throw r.error
  return r
}

function git(cwd, args, opts = {}) {
  const r = run('git', ['-C', cwd, ...args], opts)
  if (r.status !== 0) {
    const detail = String(r.stderr || r.stdout || '').trim()
    fail(`git ${args.join(' ')} 失败（exit ${r.status}）${detail ? '：' + detail : ''}`)
  }
  return String(r.stdout || '').trim()
}

function mainWorktree() {
  const cwd = process.cwd()
  const here = path.resolve(git(cwd, ['rev-parse', '--show-toplevel']))
  const porcelain = git(cwd, ['worktree', 'list', '--porcelain'])
  const first = porcelain.split(/\r?\n/).find((line) => line.startsWith('worktree '))
  return first ? path.resolve(first.slice('worktree '.length).trim()) : here
}

function validateName(name) {
  const n = String(name || '').trim()
  if (!n) fail('缺少 worktree 名称（例如 todos / board / projects）')
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,40}$/.test(n)) {
    fail('名称只能用字母、数字、点、下划线、连字符（最长 41 字符）')
  }
  return n
}

function parseArgs(argv) {
  const args = [...argv]
  const cmd = args.shift() || ''
  const positional = []
  const flags = { force: false, ci: false, noNodeModules: false, noPreflight: false, deleteBranch: false }
  let base = ''
  let target = ''
  while (args.length) {
    const a = args.shift()
    if (a === '--force' || a === '-f') flags.force = true
    else if (a === '--ci') flags.ci = true
    else if (a === '--no-node-modules') flags.noNodeModules = true
    else if (a === '--no-preflight') flags.noPreflight = true
    else if (a === '--delete-branch') flags.deleteBranch = true
    else if (a === '--base') { base = String(args.shift() || '').trim(); if (!base) fail('--base 需要 ref') }
    else if (a === '--path') { target = String(args.shift() || '').trim(); if (!target) fail('--path 需要目录') }
    else if (a === '--help' || a === '-h') flags.help = true
    else if (a.startsWith('--')) fail(`不认识的选项：${a}`)
    else positional.push(a)
  }
  return { cmd, positional, flags, base, target }
}

function junctionType() {
  return process.platform === 'win32' ? 'junction' : 'dir'
}

function linkFile(src, dst) {
  try {
    fs.linkSync(src, dst)
    return 'hardlink'
  } catch {
    fs.copyFileSync(src, dst)
    return 'copy'
  }
}

function linkSupportDir(src, dst) {
  if (!fs.existsSync(src)) return 'missing'
  if (!fs.existsSync(dst)) {
    fs.symlinkSync(src, dst, junctionType())
    return 'junction'
  }
  const st = fs.lstatSync(dst)
  if (!st.isDirectory()) return 'exists-not-dir'
  // 目标里已有 tracked 文件（如 memory/README.md）：把 source 里缺的子项逐个接进来。
  let linked = 0
  for (const name of fs.readdirSync(src)) {
    const s = path.join(src, name)
    const d = path.join(dst, name)
    if (fs.existsSync(d)) continue
    const sst = fs.lstatSync(s)
    if (sst.isDirectory()) {
      fs.symlinkSync(s, d, junctionType())
    } else if (sst.isFile()) {
      linkFile(s, d)
    } else {
      continue
    }
    linked++
  }
  return `merged(${linked})`
}

function linkSupportFile(src, dst) {
  if (!fs.existsSync(src)) return 'missing'
  if (fs.existsSync(dst)) return 'exists'
  fs.mkdirSync(path.dirname(dst), { recursive: true })
  return linkFile(src, dst)
}

function inside(parent, child) {
  const rel = path.relative(parent, child)
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel))
}

function worktreeList(main) {
  const porcelain = git(main, ['worktree', 'list', '--porcelain'])
  const blocks = porcelain.split(/\r?\n\r?\n/).filter(Boolean)
  return blocks.map((block) => {
    const out = {}
    for (const line of block.split(/\r?\n/)) {
      const i = line.indexOf(' ')
      if (i < 0) continue
      out[line.slice(0, i)] = line.slice(i + 1).trim()
    }
    return {
      path: out.worktree ? path.resolve(out.worktree) : '',
      head: out.HEAD || '',
      branch: out.branch ? out.branch.replace(/^refs\/heads\//, '') : '',
    }
  })
}

function preflight(wt) {
  const results = []
  for (const rel of PREFLIGHT_TESTS) {
    const file = path.join(wt, rel)
    if (!fs.existsSync(file)) {
      results.push({ rel, ok: false, summary: '脚本不存在' })
      continue
    }
    const r = run(process.execPath, [rel], { cwd: wt, timeout: 180000 })
    const out = `${r.stdout || ''}\n${r.stderr || ''}`.trim()
    const lines = out.split(/\r?\n/).filter(Boolean)
    const summary = lines.slice(-1)[0] || ''
    results.push({ rel, ok: r.status === 0, summary })
  }
  return results
}

function cmdCreate(opts) {
  const main = mainWorktree()
  const name = validateName(opts.positional[0])
  const branch = `w/${name}`
  const target = opts.target
    ? path.resolve(opts.target)
    : path.join(path.dirname(main), `${path.basename(main)}-w-${name}`)
  if (inside(main, target)) fail('worktree 目标目录不能在主仓库目录内部')
  if (fs.existsSync(target)) fail(`目标目录已存在：${target}`)

  const existingBranch = run('git', ['-C', main, 'show-ref', '--verify', '--quiet', `refs/heads/${branch}`]).status === 0
  if (existingBranch) fail(`分支 ${branch} 已存在；换一个名称或先删掉旧树/分支`)

  const base = opts.base || 'HEAD'
  run('git', ['-C', main, 'rev-parse', '--verify', `${base}^{commit}`], { encoding: 'utf8' })
  fs.mkdirSync(path.dirname(target), { recursive: true })
  const add = run('git', ['-C', main, 'worktree', 'add', '-b', branch, target, base])
  if (add.status !== 0) fail(`git worktree add 失败：${String(add.stderr || add.stdout || '').trim()}`)

  console.log(`worktree: ${target}`)
  console.log(`branch:   ${branch}`)
  console.log(`base:     ${git(main, ['rev-parse', '--short', 'HEAD'])} ${git(main, ['log', '-1', '--pretty=%s'])}`)

  for (const rel of SUPPORT_DIRS) {
    const how = linkSupportDir(path.join(main, rel), path.join(target, rel))
    if (how !== 'missing') console.log(`support:  ${rel} -> ${path.join(main, rel)} (${how})`)
  }
  for (const rel of SUPPORT_FILES) {
    const how = linkSupportFile(path.join(main, rel), path.join(target, rel))
    if (how !== 'missing') console.log(`support:  ${rel} (${how})`)
  }

  if (opts.flags.noNodeModules) {
    console.log('deps:     未接 desktop/node_modules（--no-node-modules）')
  } else if (opts.flags.ci) {
    console.log('deps:     在树内 npm ci（可能几分钟）...')
    const npm = run(process.platform === 'win32' ? 'npm.cmd' : 'npm', ['ci'], {
      cwd: path.join(target, 'desktop'),
      stdio: 'inherit',
      shell: process.platform === 'win32',
    })
    if (npm.status !== 0) fail('npm ci 失败；树已保留，修好后重跑或 remove')
    console.log('deps:     npm ci 完成')
  } else {
    const mainNm = path.join(main, 'desktop', 'node_modules')
    const wtNm = path.join(target, 'desktop', 'node_modules')
    if (fs.existsSync(mainNm)) {
      if (!fs.existsSync(wtNm)) fs.symlinkSync(mainNm, wtNm, junctionType())
      console.log(`deps:     desktop/node_modules -> ${mainNm} (junction；改依赖请用 --ci 新树)`)
    } else {
      console.log('deps:     主树没有 desktop/node_modules；先在主树 npm ci 或用 --ci')
    }
  }

  const status = run('git', ['-C', target, 'status', '--porcelain'])
  console.log(`status:   ${String(status.stdout || '').trim() ? '有改动（非预期）' : '干净（支持目录/文件均为 ignored）'}`)

  if (!opts.flags.noPreflight) {
    console.log('preflight:')
    const results = preflight(target)
    for (const r of results) console.log(`  ${r.ok ? 'OK ' : 'FAIL'} ${r.rel}  ${r.summary}`)
    if (results.some((r) => !r.ok)) {
      fail(`预检有红；树留在 ${target}，修好或 remove --force`)
    }
  }
  console.log('')
  console.log(`下一步（cd ${target}）：`)
  console.log('- 只改本卡允许的文件；共享文件（App.vue / main / shared / components/ui）不动')
  console.log('- 提交只加自己改的文件；不要 git add -A')
  console.log(`- 用完：node scripts/worktree-kit.cjs remove ${name}`)
}

function findByName(main, name) {
  const branch = `w/${name}`
  return worktreeList(main).find((w) => w.branch === branch)
}

function cmdList() {
  const main = mainWorktree()
  const list = worktreeList(main)
  const current = path.resolve(process.cwd())
  for (const w of list) {
    const mark = inside(w.path, current) && inside(current, w.path) ? '*' : ' '
    console.log(`${mark} ${w.path}`)
    console.log(`  ${w.branch || '(detached)'} @ ${w.head.slice(0, 10)}`)
  }
}

function cmdRemove(opts) {
  const main = mainWorktree()
  const name = validateName(opts.positional[0])
  const w = findByName(main, name)
  if (!w) fail(`找不到分支 w/${name} 对应的 worktree`)
  if (!opts.flags.force) {
    const st = run('git', ['-C', w.path, 'status', '--porcelain'])
    if (String(st.stdout || '').trim()) fail(`worktree 有未提交改动（${w.path}）；先提交/清理，或 --force`)
  }
  const rem = run('git', ['-C', main, 'worktree', 'remove', ...(opts.flags.force ? ['--force'] : []), w.path])
  if (rem.status !== 0) fail(`git worktree remove 失败：${String(rem.stderr || rem.stdout || '').trim()}`)
  if (fs.existsSync(w.path)) {
    // Windows 上 git worktree remove 会留下 junction 空壳目录（不伤主树）；清掉它。
    try {
      fs.rmSync(w.path, { recursive: true, force: true })
    } catch (e) {
      fail(`worktree 已从 git 移除，但残留目录删不掉（${w.path}）：${String(e && e.message || e)}`)
    }
  }
  console.log(`removed: ${w.path}`)
  if (opts.flags.deleteBranch) {
    const del = run('git', ['-C', main, 'branch', opts.flags.force ? '-D' : '-d', `w/${name}`])
    if (del.status !== 0) fail(`worktree 已移除，但分支删除失败（未合并？）：${String(del.stderr || del.stdout || '').trim()}`)
    console.log(`branch deleted: w/${name}`)
  } else if (w.branch) {
    console.log(`branch kept: ${w.branch}（要删加 --delete-branch）`)
  }
}

function usage() {
  console.log(`方寸并行工作树套件
用法：
  node scripts/worktree-kit.cjs create <name> [--base <ref>] [--path <dir>] [--ci] [--no-node-modules] [--no-preflight]
  node scripts/worktree-kit.cjs list
  node scripts/worktree-kit.cjs remove <name> [--force] [--delete-branch]

默认：新树在 ..\\${path.basename(process.cwd())}-w-<name>；分支 w/<name>；共享运行时支持目录（junction），
desktop/node_modules 默认 junction 到主树（不复制）；docs/截图写入主树 docs（junction），删树不丢证据。`)
}

try {
  const opts = parseArgs(process.argv.slice(2))
  if (opts.flags.help || !opts.cmd || opts.cmd === 'help') {
    usage()
    process.exit(0)
  }
  if (opts.cmd === 'create') cmdCreate(opts)
  else if (opts.cmd === 'list') cmdList()
  else if (opts.cmd === 'remove') cmdRemove(opts)
  else fail(`不认识的子命令：${opts.cmd}`)
} catch (error) {
  console.error(`ERROR: ${error && error.message ? error.message : error}`)
  process.exit(1)
}
