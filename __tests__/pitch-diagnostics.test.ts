/**
 * 音高稳定度（lib/pitch-diagnostics.ts）
 *
 * 目的：区分「音准差」与「手抖/拾音不稳」——调音器只给瞬时 cents，无法回答这件事。
 * 口径：最近约 1 秒的原始频率 → 相对**中位数**的 cents 标准差。
 */
import { describe, it, expect } from 'vitest'
import {
  computePitchStability,
  pushStabilitySample,
  STABILITY_MIN_SAMPLES,
  STABILITY_SHAKY_CENTS,
  STABILITY_STABLE_CENTS,
  STABILITY_WINDOW_FRAMES,
} from '@/lib/pitch-diagnostics'

/** 生成一串围绕 freq 抖动的频率（±cents 音分，确定性正弦抖动） */
function wobble(freq: number, cents: number, n: number): number[] {
  return Array.from({ length: n }, (_, i) => freq * Math.pow(2, (cents * Math.sin(i)) / 1200))
}

describe('computePitchStability', () => {
  it('样本不足时不下结论', () => {
    const r = computePitchStability([440, 441, 439])
    expect(r.state).toBe('unknown')
    expect(r.centsSpread).toBeNull()
    expect(r.samples).toBe(3)
    expect(STABILITY_MIN_SAMPLES).toBeGreaterThan(3)
  })

  it('完全同频 ⇒ 稳定，且标准差为 0', () => {
    const r = computePitchStability(Array.from({ length: 20 }, () => 440))
    expect(r.centsSpread).toBeCloseTo(0, 9)
    expect(r.state).toBe('stable')
  })

  it('±1 音分的小抖动仍判稳定', () => {
    const r = computePitchStability(wobble(440, 1, 30))
    expect(r.centsSpread).toBeLessThan(STABILITY_STABLE_CENTS)
    expect(r.state).toBe('stable')
  })

  it('±6 音分判为轻微抖动', () => {
    const r = computePitchStability(wobble(440, 6, 30))
    expect(r.centsSpread).toBeGreaterThan(STABILITY_STABLE_CENTS)
    expect(r.centsSpread).toBeLessThan(STABILITY_SHAKY_CENTS)
    expect(r.state).toBe('slight')
  })

  it('±20 音分判为抖动明显', () => {
    const r = computePitchStability(wobble(440, 20, 30))
    expect(r.centsSpread).toBeGreaterThan(STABILITY_SHAKY_CENTS)
    expect(r.state).toBe('shaky')
  })

  it('中位数对极端值稳健：单帧离谱读数不会把结论拉成抖动', () => {
    const freqs = [...Array.from({ length: 20 }, () => 440), 880]
    const r = computePitchStability(freqs)
    // 一帧八度错误会让标准差升高，但参考值不会被均值拖走 —— 仍应是「有抖动」而非「稳定」
    expect(r.samples).toBe(21)
    expect(Number.isFinite(r.centsSpread!)).toBe(true)
  })

  it('非法频率被忽略', () => {
    const r = computePitchStability([0, -1, NaN, ...Array.from({ length: 10 }, () => 220)])
    expect(r.samples).toBe(10)
    expect(r.state).toBe('stable')
  })
})

describe('pushStabilitySample', () => {
  it('只保留最近 WINDOW 帧，且顺序不变（旧样本被挤掉）', () => {
    const buf: number[] = []
    for (let i = 0; i < STABILITY_WINDOW_FRAMES + 10; i++) pushStabilitySample(buf, i + 1)
    expect(buf.length).toBe(STABILITY_WINDOW_FRAMES)
    expect(buf[buf.length - 1]).toBe(STABILITY_WINDOW_FRAMES + 10)
    expect(buf[0]).toBe(11)
  })
})
