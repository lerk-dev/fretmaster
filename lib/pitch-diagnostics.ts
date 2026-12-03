// 音高检测诊断数据（设置页「诊断」面板 + 音高稳定度）
//
// 目的：用户报「弹了没反应 / 音准显示在跳」时，不用看 dev console 也能拿到判断依据。
// 数据来源是 worklet 已有的 `debug` 消息（每 50 帧 ≈ 0.53s 一条）与 `pitchDetected`
// 的原始频率；这里只做纯计算，便于单测。

/** 稳定度采样窗口（帧）。worklet 约 93 帧/秒 ⇒ 90 帧 ≈ 1 秒 */
export const STABILITY_WINDOW_FRAMES = 90
/** 少于这么多帧不下结论（起音瞬间会必然抖动） */
export const STABILITY_MIN_SAMPLES = 8
/** cents 标准差低于此值 ⇒ 稳定 */
export const STABILITY_STABLE_CENTS = 3
/** cents 标准差高于此值 ⇒ 抖动明显 */
export const STABILITY_SHAKY_CENTS = 8

export type StabilityState = 'stable' | 'slight' | 'shaky' | 'unknown'

export interface PitchStability {
  /** 相对中位频率的 cents 标准差；样本不足时为 null */
  centsSpread: number | null
  samples: number
  state: StabilityState
}

export interface PitchDiagnostics {
  /** 分析窗长度（采样点） */
  windowSize: number
  /** 分析窗时长（ms）——窗口装满才算一帧，它本身就是反馈延迟的主项 */
  windowMs: number
  hopSize: number
  /** 理论出帧间隔（ms） */
  hopMs: number
  /** 噪声底与门限（RMS） */
  noiseFloor: number
  gate: number
  /** 最近一帧 YIN 的最小 CMND 与对应 tau（越小越好；为 null 表示该帧未进入 YIN） */
  minDiff: number | null
  tau: number | null
  yinThreshold: number
  /** 音高稳定度（最近约 1 秒的 cents 标准差） */
  stability: PitchStability
}

/**
 * 由一串原始频率算音高稳定度。
 *
 * 参考值取**中位数**而不是均值：起音/松音的那一两帧会出现极端值，均值会被它拖走。
 * 单位用 cents（1200·log2(f/ref)），与调音器的偏差口径一致。
 */
export function computePitchStability(freqs: number[]): PitchStability {
  const clean = freqs.filter((f) => Number.isFinite(f) && f > 0)
  if (clean.length < STABILITY_MIN_SAMPLES) {
    return { centsSpread: null, samples: clean.length, state: 'unknown' }
  }

  const sorted = [...clean].sort((a, b) => a - b)
  const median = sorted[Math.floor(sorted.length / 2)]
  const cents = clean.map((f) => 1200 * Math.log2(f / median))
  const mean = cents.reduce((sum, c) => sum + c, 0) / cents.length
  const variance = cents.reduce((sum, c) => sum + (c - mean) * (c - mean), 0) / cents.length
  const centsSpread = Math.sqrt(variance)

  return {
    centsSpread,
    samples: clean.length,
    state: centsSpread < STABILITY_STABLE_CENTS
      ? 'stable'
      : centsSpread < STABILITY_SHAKY_CENTS
        ? 'slight'
        : 'shaky',
  }
}

/** 只保留最近 `STABILITY_WINDOW_FRAMES` 帧（原地修改，避免每帧分配新数组） */
export function pushStabilitySample(freqs: number[], next: number): void {
  freqs.push(next)
  if (freqs.length > STABILITY_WINDOW_FRAMES) freqs.splice(0, freqs.length - STABILITY_WINDOW_FRAMES)
}
