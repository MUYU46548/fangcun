/**
 * 拷问闸 · CLI 桥（2026-12-21 · 第二刀 CLI 入口）
 *
 * 为什么要有它：`tegula done` 在 Python 里，而权威拷问闸/证据核验在桌面主进程 TS。
 * 不能为了 CLI 再写第二套判据执行器；所以这里把 CLI 的“最终正文 + 项目数据根”
 * 送进同一套 `closureInterrogationGate`，把结果以 JSON 回给 Python。
 *
 * 调用（由 tegula/cli.py 的 cmd_done）：
 *   stdin: { dataRoot, cardId, nextBody, field }
 *   stdout: closureInterrogationGate 的 JSON（含 ok / code / error / questions）
 */
import * as fs from 'fs'
import * as path from 'path'

function emit(v: unknown): void {
  process.stdout.write(JSON.stringify(v))
}

function main(): void {
  const raw = fs.readFileSync(0, 'utf8')
  const payload = JSON.parse(String(raw || '{}') || '{}')
  const dataRoot = String(payload.dataRoot || process.cwd())
  const data = require(path.join(__dirname, '..', 'main', 'data', 'index.js'))
  data.setDataDir(dataRoot)
  const rounds = require(path.join(__dirname, '..', 'main', 'data', 'interrogationRounds.js'))
  const out = rounds.closureInterrogationGate(
    String(payload.cardId || ''),
    String(payload.nextBody || ''),
    String(payload.field || ''),
  )
  emit(out)
}

try {
  main()
} catch (e: any) {
  emit({ ok: false, code: 'interrogation-cli-error', error: '拷问闸执行器异常：' + String((e && e.message) || e) })
}
