// 音频自检（借鉴 Solo 3.0 的 Setup Check）：确认麦克风在工作，且外放伴奏不会串进麦克风。
//
// 为什么需要：本应用一边用麦克风判音、一边用扬声器放 Jam 伴奏。外放的声音被麦克风拾到，
// 就会被当成「你弹对了」—— 静默误判，不报错。Solo 在 3.0 把旧的「校准页」换成了
// 播放-监听式自检（检测 bleeding / faint / muted output），这里按同样的思路做 Web 版。
//
// 本文件只放**纯函数**（计划 / 单频能量 / 判定 / 文案键），播放与取帧在
// hooks/use-audio-input.ts 里，便于单测。
//
// 判定语义：
//   · pass     麦克风有输入（环境有底噪），但播放的测试音**没有**串进来 → 可放心外放
//   · bleeding 麦克风明显拾到了测试音本身 → 建议戴耳机或降低伴奏音量
//   · silent   播放期间麦克风电平没有上升 → 麦克风被静音 / 设备不对
//   · faint    有上升但不稳定（只拾到一部分 / 电平太低）→ 检查输入增益与距离

/** 自检用的三个测试音：分布在两个八度，且都在吉他常用音域内（G3 / D4 / G4） */
export const SETUP_CHECK_TONES = [196.0, 293.66, 392.0] as const

/** 每个测试音的播放时长与聆听时长（秒） */
export const SETUP_CHECK_TONE_SEC = 0.5
/** 播放前采底噪的时长（秒） */
export const SETUP_CHECK_BASELINE_SEC = 0.4
/** 取帧间隔（秒）：够密才不会漏掉起音 */
export const SETUP_CHECK_FRAME_SEC = 0.03
/** 测试音音量：比伴奏略小，避免自检本身吵到人 */
export const SETUP_CHECK_GAIN = 0.12

export type SetupCheckOutcome = 'pass' | 'bleeding' | 'silent' | 'faint'

/** 一个测试音的观测结果 */
export interface SetupCheckSample {
  /** 本次播放的测试音频率 */
  toneHz: number
  /** 播放期间麦克风 RMS 的峰值 */
  peakDuringPlay: number
  /** 播放期间该频率的单频能量峰值（归一化） */
  tonePowerDuringPlay: number
  /** 播放前的环境底噪 RMS */
  baseline: number
  /** 播放前该频率的单频能量（用作对比基准） */
  tonePowerBaseline: number
}

export interface SetupCheckResult {
  outcome: SetupCheckOutcome
  /** 有几个测试音被「明显拾到」 */
  bleedingCount: number
  /** 是否有任何一声让麦克风电平明显上升 */
  anyRising: boolean
}

/** 两个频率相差多少半音 */
export function hzDistanceSemitones(a: number, b: number): number {
  if (!(a > 0) || !(b > 0)) return Number.POSITIVE_INFINITY
  return Math.abs(12 * Math.log2(a / b))
}

/**
 * Goertzel：单一频率的能量（归一化到「满幅正弦 ≈ 0.25」）。
 *
 * 用它而不是先跑 YIN 再比音名：我们只关心**已知的**三个测试音有没有被拾到，
 * 单频检测比整段音高估计更便宜，也更不容易被泛音带偏。
 */
export function goertzelPower(samples: Float32Array | readonly number[], sampleRate: number, freqHz: number): number {
  const n = samples.length
  if (n < 2 || !(sampleRate > 0) || !(freqHz > 0)) return 0
  const k = Math.round((n * freqHz) / sampleRate)
  if (k <= 0) return 0
  const omega = (2 * Math.PI * k) / n
  const coeff = 2 * Math.cos(omega)
  let s1 = 0
  let s2 = 0
  for (let i = 0; i < n; i += 1) {
    const s0 = samples[i] + coeff * s1 - s2
    s2 = s1
    s1 = s0
  }
  const power = s1 * s1 + s2 * s2 - coeff * s1 * s2
  return power / (n * n)
}

/** RMS（与 lib/noise-calibration 的口径一致：整帧均方根） */
export function rmsOf(samples: Float32Array | readonly number[]): number {
  const n = samples.length
  if (n === 0) return 0
  let sum = 0
  for (let i = 0; i < n; i += 1) sum += samples[i] * samples[i]
  return Math.sqrt(sum / n)
}

/** 单频能量要涨多少倍才算「拾到了这个音」 */
const TONE_POWER_RATIO = 6
/** 麦克风 RMS 要涨到「max(绝对下限, 底噪 × 倍数)」才算有输入 */
const RMS_RISE_RATIO = 1.8
const RMS_ABSOLUTE_FLOOR = 0.004

/**
 * 判定一次自检。
 *
 * 顺序很重要：
 * 1. 先看「测试音本身有没有被拾到」（bleeding）—— 哪怕麦克风完全正常，
 *    只要外放串进来，麦克风判音就是不可信的，这个结论优先级最高；
 * 2. 再看播放期间有没有任何电平上升（silent）；
 * 3. 上升但不稳定 → faint；
 * 4. 其余 → pass。
 */
export function judgeSetupCheck(samples: readonly SetupCheckSample[]): SetupCheckResult {
  if (samples.length === 0) return { outcome: 'silent', bleedingCount: 0, anyRising: false }

  const bleedingCount = samples.filter(
    (s) =>
      s.tonePowerDuringPlay > s.tonePowerBaseline * TONE_POWER_RATIO &&
      s.peakDuringPlay > Math.max(RMS_ABSOLUTE_FLOOR, s.baseline * RMS_RISE_RATIO)
  ).length

  const risingCount = samples.filter(
    (s) => s.peakDuringPlay > Math.max(RMS_ABSOLUTE_FLOOR, s.baseline * RMS_RISE_RATIO)
  ).length

  if (bleedingCount > 0 && bleedingCount * 2 >= samples.length) {
    return { outcome: 'bleeding', bleedingCount, anyRising: true }
  }
  if (risingCount === 0) return { outcome: 'silent', bleedingCount, anyRising: false }
  if (risingCount < samples.length) return { outcome: 'faint', bleedingCount, anyRising: true }
  return { outcome: 'pass', bleedingCount, anyRising: true }
}
