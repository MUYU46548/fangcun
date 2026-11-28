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
