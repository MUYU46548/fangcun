/**
 * 「派单到底有没有人接」的口径（2026-11-24 · 暮雨第 8 条）
 *
 * 原话：「如果 DSH 未启动，方寸的 DSH 联动功能（各种派单类）是否会有智能的处理方式？
 * 还是卡着骗用户已成功？」
 *
 * ## 改之前是什么样（诚实的答案：会骗）
 *
 * 方寸这一侧只做一件事：把任务书写进 `<数据根>/.dispatch-dsh/`。
 * 真正开会话的是 **DSH 里的插件**（8 秒一拍去取）。所以：
 *
 *   DSH 没开 → 没人来取 → 文件一直躺着；
 *   而界面弹的是**绿色**的「已发送给 DSH：「X」的上下文包（12345 字）—— DSH 那边会冒出一个新会话」。
 *
 * 用户看到的每个字都在说"成了"，实际什么都不会发生 —— 这就是"卡着骗用户已成功"。
 *
 * ## 现在怎么分（**只认能核实的东西**）
 *
 * | 观察到 | delivery | 话怎么说 |
 * |---|---|---|
 * | 探测到消费方（DSH 在跑 + 插件装着） | `will-consume` | 已排队，约 8 秒内会被取走 |
 * | 只是文件落了盘 | `queued` | **已排队，等 DSH 打开后才会开工** |
 * | 宿主回报真的开了会话 | `sent` | 已发送 |
 *
 * ⚠ 三条硬规矩：
 *   ① 探测**失败**不等于探到了"没人"：读不到就说读不到，但结论仍归到 `queued`
 *      （宁可说得保守，也不能说成成功）；
 *   ② `queued` 的文案**不许**出现"已发送 / 已开工 / 会冒出一个新会话"这类既成事实的说法；
 *   ③ 判定只在这一个函数里，界面不许自己再编一套 —— 两份口径迟早说成两件事。
 */

/** 消费方是否在场（由主进程探测后传入，**不是**界面猜的） */
export interface DispatchConsumerProbe {
  /** 探测跑了没有（没跑 = unknown，不许当成"没有"） */
  checked: boolean
  /** DSH 进程在不在跑 */
  running: boolean
  /** 方寸插件装没装进那个 profile */
  pluginInstalled: boolean
  /** 探测怎么得出结论的（一句话，给 title 用） */
  evidence?: string
}

export type DispatchDelivery = 'queued' | 'will-consume' | 'sent'

export interface DispatchDeliveryVerdict {
  delivery: DispatchDelivery
  /** 界面可直接显示的一句话 */
  hint: string
  /** 用户此刻**该不该**去 DSH 看（queued 且没人接 = 去了也看不到） */
  consumerPresent: boolean
}

/**
 * 消费方在场吗。`checked:false`（探测没跑）**不算在场** ——
 * "不知道"永远不能当"在"用。
 */
export function consumerPresent(probe: DispatchConsumerProbe | undefined | null): boolean {
  if (!probe || !probe.checked) return false
  return !!probe.running && !!probe.pluginInstalled
}

/**
 * 派单落盘之后，这句话该怎么说。
 *
 * @param probe 消费方探测结果（可缺：缺了按"没核实到"处理）
 * @param chars 派单正文长度（只用于把话说具体）
 */
export function describeDispatchDelivery(
  probe: DispatchConsumerProbe | undefined | null,
  chars = 0,
): DispatchDeliveryVerdict {
  if (consumerPresent(probe)) {
    return {
      delivery: 'will-consume',
      consumerPresent: true,
      // 2026-12-05（卡 `派单反馈两处收口…9193a800`）：字数在界面那一段已经说了，
      // 这里不再重复「已排队（N 字）」—— 一句话只有一个意思。
      hint: 'DSH 正在运行，几秒内会取走',
    }
  }
  // ⚠ 这里是本文件存在的理由：没有证据表明有人来接，就**不能说已经发出去了**。
  // 2026-12-05：toast 瘦身 —— 一句话说清「谁不在 / 现在没人取 / 接下来怎么办」，
  // 不写 `.dispatch-dsh/`、不写「每 8 秒」，那些是开发者的信息，用户看的是"要不要开 DSH"。
  const sizePart = chars > 0 ? `（${chars} 字）` : ''
  if (!probe || !probe.checked) {
    return {
      delivery: 'queued',
      consumerPresent: false,
      hint: `没核实到 DSH 在不在运行，现在不会有人来取${sizePart} —— 打开 DSH 后约 10 秒自动开工`,
    }
  }
  if (!probe.running) {
    return {
      delivery: 'queued',
      consumerPresent: false,
      hint: `DSH 没在运行，现在不会有人来取${sizePart} —— 打开 DSH 后约 10 秒自动开工`,
    }
  }
  return {
    delivery: 'queued',
    consumerPresent: false,
    // 插件没装时**不许**叫他「打开 DSH」—— DSH 明明在跑，那句是错的指路。
    hint: `DSH 在跑，但没检测到方寸插件，现在不会有人来取${sizePart} —— 在 DSH 里装好插件后自动开工`,
  }
}

/**
 * 这次派单算不算“开工了”（2026-12-03 · 暮雨：「没开 DSH 居然也给我把日志标进行中，
 * 如果再过一个月 DSH 还没开呢？」）。
 *
 * 只有**会被消费**（`will-consume`）或已送达（`sent`）才允许把执行日志标「进行中」。
 * `queued` 的意思是“文件只是排进队里，没人去取”——这时候标「进行中」是拿状态撒谎：
 * 用户一个月后打开方寸，会看到一条“进行中”的日志，实际上一个字都没动。
 *
 * 这条规则单独抽出来，是为了能被机器判（`e2e-dispatch-delivery.cjs`），
 * 而不是散在主进程的一行 `if` 里靠人记。
 */
export function shouldMarkLogRunning(delivery: DispatchDelivery | undefined | null): boolean {
  return delivery === 'will-consume' || delivery === 'sent'
}
