// 输入电平条的显示映射（设置页「音频与输入」用）
//
// 数据源是三条收音路径各自的**原始 RMS**（worklet / ScriptProcessor 的 `energy`），
// 由 `hooks/use-audio-input.ts` 节流到 10Hz 后写进 store 的 `inputLevel`。
// 这里只做「RMS → 百分比 / 三态」的纯换算，不碰任何音频节点，便于单测。
//
// 为什么按 dB 映射而不是直接 `rms × 100`：人耳对响度是对数感知，线性条在
// 正常拨弦（RMS 0.01~0.1）区间几乎不动，起不到「信号偏小」的提示作用。

import { ADAPTIVE_THRESHOLD_FLOOR } from '@/lib/pitch-detection'

/** 电平条下限（dBFS）：低于这个就当作 0%，与常见的 −60dB 噪声门口径一致 */
export const INPUT_LEVEL_FLOOR_DB = -60
/** 高于此 RMS 视为「正常」（≈ −40dBFS，正常拨弦的典型值之上） */
export const INPUT_LEVEL_LOW_RMS = 0.01

export type InputLevelState = 'silent' | 'low' | 'ok'

/** 原始 RMS → 电平条百分比（0~100）。非法值、0、过小值一律 0。 */
export function rmsToLevelPercent(rms: number): number {
  if (!Number.isFinite(rms) || rms <= 0) return 0
  const db = 20 * Math.log10(rms)
  const percent = ((db - INPUT_LEVEL_FLOOR_DB) / -INPUT_LEVEL_FLOOR_DB) * 100
  return Math.min(100, Math.max(0, percent))
}

/**
 * 三态判定：无信号 / 信号偏小 / 正常。
 * 「无信号」的门槛直接复用检测链的噪声门绝对下限（`ADAPTIVE_THRESHOLD_FLOOR`）：
 * 低于它连起音门都过不去，用户弹了也不会被识别 —— 这正是电平条要提示的事。
 */
export function classifyInputLevel(rms: number): InputLevelState {
  if (!Number.isFinite(rms) || rms < ADAPTIVE_THRESHOLD_FLOOR) return 'silent'
  if (rms < INPUT_LEVEL_LOW_RMS) return 'low'
  return 'ok'
}

// ==================== 自动增益（Web「一键自动增益」） ====================
// 桌面端有 Rust 的 AGC；Web 端此前只能手拖增益滑块，用户根本不知道该拖到哪。
/** 目标峰值（0.25 ≈ −12dBFS：留足余量，又不至于让 YIN 看到过小的信号） */
export const AUTO_GAIN_TARGET_PEAK = 0.25
/** 增益下限（与设置滑块一致） */
export const AUTO_GAIN_MIN = 0.25
/** 增益上限（与设置滑块一致） */
export const AUTO_GAIN_MAX = 8

/**
 * 由「当前增益下观测到的峰值」推算新增益，使峰值落到 `AUTO_GAIN_TARGET_PEAK`。
 *
 * 峰值太小（没弹 / 麦克风没接到信号）返回 null —— **不猜**。否则会在安静环境里把
 * 增益拉满，把底噪一起放大，用户随后会觉得「到处都在误检」。
 *
 * @param currentGain 当前生效的增益（观测峰值是经过它之后的电平）
 * @param peakObserved 采样期间观察到的最大 RMS
 */
export function computeAutoGain(currentGain: number, peakObserved: number): number | null {
  if (!Number.isFinite(currentGain) || currentGain <= 0) return null
  if (!Number.isFinite(peakObserved) || peakObserved < 0.001) return null
  const target = currentGain * (AUTO_GAIN_TARGET_PEAK / peakObserved)
  return Math.min(AUTO_GAIN_MAX, Math.max(AUTO_GAIN_MIN, Math.round(target * 100) / 100))
}
