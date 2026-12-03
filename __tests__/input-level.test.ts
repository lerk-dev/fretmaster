/**
 * 输入电平条的显示映射（lib/input-level.ts）
 *
 * 数据源是收音链路的原始 RMS（worklet 的 `energy`）。这里钉住两件事：
 * 1. 百分比按 dBFS 线性映射（-60dB→0%，0dB→100%）—— 线性幅度映射在正常拨弦区间几乎不动；
 * 2. 「无信号」的门槛与检测链的噪声门绝对下限同源，避免出现「电平条说正常、检测却收不到」。
 */
import { describe, it, expect } from 'vitest'
import {
  AUTO_GAIN_MAX,
  AUTO_GAIN_MIN,
  AUTO_GAIN_TARGET_PEAK,
  classifyInputLevel,
  computeAutoGain,
  rmsToLevelPercent,
} from '@/lib/input-level'
import { ADAPTIVE_THRESHOLD_FLOOR } from '@/lib/pitch-detection'

describe('rmsToLevelPercent', () => {
  it('归零：0 / 负数 / NaN 都是 0%', () => {
    expect(rmsToLevelPercent(0)).toBe(0)
    expect(rmsToLevelPercent(-0.1)).toBe(0)
    expect(rmsToLevelPercent(NaN)).toBe(0)
  })

  it('−60dBFS 映射到 0%', () => {
    expect(rmsToLevelPercent(0.001)).toBeCloseTo(0, 5)
  })

  it('−40 / −20 / 0 dBFS 分别映射到 1/3、2/3、100%', () => {
    expect(rmsToLevelPercent(0.01)).toBeCloseTo(33.33, 1)
    expect(rmsToLevelPercent(0.1)).toBeCloseTo(66.67, 1)
    expect(rmsToLevelPercent(1)).toBeCloseTo(100, 5)
  })

  it('超过满刻度也不溢出', () => {
    expect(rmsToLevelPercent(4)).toBe(100)
  })
})

describe('classifyInputLevel', () => {
  it('低于检测链噪声门下限 ⇒ silent', () => {
    expect(classifyInputLevel(0)).toBe('silent')
    expect(classifyInputLevel(ADAPTIVE_THRESHOLD_FLOOR / 2)).toBe('silent')
    expect(classifyInputLevel(NaN)).toBe('silent')
  })

  it('刚过噪声门但还偏小 ⇒ low', () => {
    expect(classifyInputLevel(ADAPTIVE_THRESHOLD_FLOOR)).toBe('low')
    expect(classifyInputLevel(0.005)).toBe('low')
  })

  it('正常拨弦电平 ⇒ ok', () => {
    expect(classifyInputLevel(0.01)).toBe('ok')
    expect(classifyInputLevel(0.08)).toBe('ok')
  })
})

describe('computeAutoGain（一键自动增益）', () => {
  it('信号偏小 ⇒ 提高增益，使峰值落到目标', () => {
    const next = computeAutoGain(1, 0.05)
    expect(next).not.toBeNull()
    expect(next! * 0.05).toBeCloseTo(AUTO_GAIN_TARGET_PEAK, 3)
  })

  it('信号过响 ⇒ 降低增益', () => {
    const next = computeAutoGain(4, 0.8)
    expect(next).not.toBeNull()
    expect(next!).toBeLessThan(4)
    // 观测峰值 0.8 是经过 gain 4 之后的；回落后的峰值 = next × (0.8 / 4)
    expect(next! * (0.8 / 4)).toBeCloseTo(AUTO_GAIN_TARGET_PEAK, 3)
  })

  it('已经接近目标 ⇒ 基本不动', () => {
    // 经过 gain 5 后峰值正好是目标 0.25 ⇒ 最优增益就是 5
    const next = computeAutoGain(5, AUTO_GAIN_TARGET_PEAK)
    expect(next).toBeCloseTo(5, 2)
  })

  it('没信号 / 非法输入 ⇒ null（不猜，避免把底噪放大）', () => {
    expect(computeAutoGain(1, 0)).toBeNull()
    expect(computeAutoGain(1, 0.0005)).toBeNull()
    expect(computeAutoGain(1, NaN)).toBeNull()
    expect(computeAutoGain(0, 0.1)).toBeNull()
  })

  it('结果被夹在增益允许范围内', () => {
    expect(computeAutoGain(1, 0.001)).toBeLessThanOrEqual(AUTO_GAIN_MAX)
    expect(computeAutoGain(8, 0.9)).toBeGreaterThanOrEqual(AUTO_GAIN_MIN)
  })
})
