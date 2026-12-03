/**
 * 自适应分析窗：`resolveAnalysisWindowSize`
 *
 * 背景：Web 端分析窗此前写死 4096（≈85ms @48kHz）。YIN 的最长可解析周期是窗口的一半，
 * 吉他最低音 E2 82.41Hz（周期 654 采样）用 2048 已装下 3.1 个周期 —— 多出来的 2048
 * 只是让「窗口装满才算一帧」的延迟翻倍。贝斯 E1 41.2 / 五弦 B0 30.87 才真的需要 4096。
 */
import { describe, it, expect } from 'vitest'
import {
  ANALYSIS_WINDOW_MAX,
  ANALYSIS_WINDOW_MIN,
  detectFloorForLowestHz,
  resolveAnalysisWindowSize,
} from '@/lib/pitch-detection'

const SR = 48000

/** 三条不变式：2 的幂、落在 [MIN, MAX]、窗口一半足以装下检测下限的完整周期 */
function expectWindowInvariants(lowestHz: number, size: number, sampleRate = SR) {
  expect(size & (size - 1), `窗口必须是 2 的幂（实际 ${size}）`).toBe(0)
  expect(size).toBeGreaterThanOrEqual(ANALYSIS_WINDOW_MIN)
  expect(size).toBeLessThanOrEqual(ANALYSIS_WINDOW_MAX)
  const floor = detectFloorForLowestHz(lowestHz)
  expect(size / 2).toBeGreaterThanOrEqual(sampleRate / floor)
}

describe('resolveAnalysisWindowSize', () => {
  it('六弦吉他（E2 82.41）只需 2048 —— 延迟从 ≈85ms 降到 ≈43ms', () => {
    const size = resolveAnalysisWindowSize(82.41, SR)
    expect(size).toBe(2048)
    expectWindowInvariants(82.41, size)
  })

  it('七弦低 B（61.74）仍是 2048', () => {
    const size = resolveAnalysisWindowSize(61.74, SR)
    expect(size).toBe(2048)
    expectWindowInvariants(61.74, size)
  })

  it('四弦贝斯（E1 41.20）必须 4096', () => {
    const size = resolveAnalysisWindowSize(41.2, SR)
    expect(size).toBe(4096)
    expectWindowInvariants(41.2, size)
  })

  it('五弦贝斯（B0 30.87）必须 4096', () => {
    const size = resolveAnalysisWindowSize(30.87, SR)
    expect(size).toBe(4096)
    expectWindowInvariants(30.87, size)
  })

  it('高音乐器（最低 196Hz）用最小窗 1024', () => {
    const size = resolveAnalysisWindowSize(196, SR)
    expect(size).toBe(ANALYSIS_WINDOW_MIN)
    expectWindowInvariants(196, size)
  })

  it('采样率升高时窗口跟着变大（96kHz 下的吉他要 4096）', () => {
    expect(resolveAnalysisWindowSize(82.41, 44100)).toBe(2048)
    expect(resolveAnalysisWindowSize(82.41, 96000)).toBe(4096)
    expectWindowInvariants(82.41, resolveAnalysisWindowSize(82.41, 96000), 96000)
  })

  it('采样率或最低音非法时回落到最大窗（宁可多延迟，也不漏低音）', () => {
    expect(resolveAnalysisWindowSize(82.41, 0)).toBe(ANALYSIS_WINDOW_MAX)
    expect(resolveAnalysisWindowSize(82.41, NaN)).toBe(ANALYSIS_WINDOW_MAX)
    expect(resolveAnalysisWindowSize(0, SR)).toBe(ANALYSIS_WINDOW_MAX)
    expect(resolveAnalysisWindowSize(NaN, SR)).toBe(ANALYSIS_WINDOW_MAX)
  })
})
