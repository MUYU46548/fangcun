/**
 * 启动自动检查更新（2026-11-28 · 暮雨：「启动时自动检查更新要做，而且必须可以在设置里关闭
 * （默认开启）」）
 *
 * 为什么把这一行判断抽出来：它有三条语义，写在一个 `if` 里没人能验：
 *   ① **默认开** —— prefs 里没有这个键（老用户、第一次跑）= 开；
 *   ② **能关** —— 明确写 `false` 才关；写 `'false'` / `0` 这类坏值不当成关（宁可多查一次，
 *      也不能因为一条脏偏好让用户以为自己在收更新、其实早就不查了）；
 *   ③ **开发态不查** —— electron-updater 只在打包态可用；dev 态查会报错，
 *      每次启动都往日志里丢一条假故障，最后就没人看日志了。
 *
 * 判据只有一份实现，`e2e-update-autocheck` 直接对编译产物断言三条。
 */
export type AutoCheckDecision = 'check' | 'off' | 'dev'

/**
 * @param prefValue   prefs.json 里的 `autoCheckUpdate`
 * @param packaged    `app.isPackaged`
 */
export function autoCheckDecision(prefValue: unknown, packaged: boolean): AutoCheckDecision {
  if (!packaged) return 'dev'
  if (prefValue === false) return 'off'
  return 'check'
}

/**
 * 版本比较（2026-12-06 修「本地比远程新却提示去更新」）。
 *
 * 为什么要有它：electron-updater 自己会判 `update-available`，但**通知中心是持久化的** ——
 * 用户装上更新版之后，旧版本那条提醒还留在面板里，看起来就是“方寸叫我去装一个更旧的版本”。
 * 清理这条僵尸通知必须按版本比大小，而且**绝不能按字符串比**（"0.9.10" < "0.9.7" 是字符串陷阱）。
 *
 * 解析不了（空 / 非数字）返回 0 = 不比大小：调用方按“不更新”处理。宁可少提示一条，
 * 也不许劝用户装一个更旧的版本。
 */
function parseVersion(v: unknown): number[] {
  const core = String(v ?? '').trim().replace(/^v/i, '').split(/[-+]/)[0]
  const parts = core.split('.').map((s) => Number(s))
  return parts.length && parts.every((n) => Number.isFinite(n) && n >= 0) ? parts : []
}

/** a>b → 1；a<b → -1；相等或任一方解析不了 → 0 */
export function compareVersions(a: unknown, b: unknown): number {
  const pa = parseVersion(a)
  const pb = parseVersion(b)
  if (!pa.length || !pb.length) return 0
  const n = Math.max(pa.length, pb.length)
  for (let i = 0; i < n; i++) {
    const x = pa[i] ?? 0
    const y = pb[i] ?? 0
    if (x !== y) return x > y ? 1 : -1
  }
  return 0
}

/** 候选版本是否严格比当前版本新（解析不了一律 false，不提示安装旧版） */
export function isNewerVersion(candidate: unknown, current: unknown): boolean {
  return compareVersions(candidate, current) > 0
}
