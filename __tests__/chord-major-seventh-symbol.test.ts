/**
 * 大七和弦符号偏好（maj7 / Δ7）。
 *
 * 为什么只钉 `getChordDisplayName`：它是「和弦怎么显示」的唯一出口
 * （`formatChordShape`、课程/统计/全屏覆盖层都经它）。在这里改一处，
 * 全站显示才一致；若各调用点自己拼，会出现「主界面 Δ7、导出 Maj7」。
 *
 * 三条边界必须守住：
 *  ① 默认（不传选项 / 'maj7'）与改动前完全一致 —— 老存档不传该字段；
 *  ② 中文模式不受影响（中文是「大七和弦」术语，没有符号可换）；
 *  ③ 只改大七族，`mMaj7`（小大七）仍归小调分支，不能被写成 Δ。
 */
import { describe, it, expect } from 'vitest'
import { getChordDisplayName, formatChordShape } from '@/lib/page-theory-functions'

describe('getChordDisplayName：大七符号偏好', () => {
  it('默认 / 显式 maj7：与改动前一致', () => {
    expect(getChordDisplayName('Maj7', 'english')).toBe('Maj7')
    expect(getChordDisplayName('Maj7', 'jazz', { majorSeventhSymbol: 'maj7' })).toBe('Maj7')
    expect(getChordDisplayName('Maj7', 'english_short', { majorSeventhSymbol: 'maj7' })).toBe('Maj7')
  })

  it('delta：大七族改写为 Δ', () => {
    expect(getChordDisplayName('Maj7', 'english', { majorSeventhSymbol: 'delta' })).toBe('Δ7')
    expect(getChordDisplayName('Maj7', 'jazz', { majorSeventhSymbol: 'delta' })).toBe('Δ7')
    expect(getChordDisplayName('maj7#5', 'english', { majorSeventhSymbol: 'delta' })).toBe('Δ7♯5')
    expect(getChordDisplayName('maj7#11', 'jazz', { majorSeventhSymbol: 'delta' })).toBe('Δ7♯11')
    expect(getChordDisplayName('maj7b6', 'english_short', { majorSeventhSymbol: 'delta' })).toBe('Δ7♭6')
    expect(getChordDisplayName('maj7#9', 'english', { majorSeventhSymbol: 'delta' })).toBe('Δ7♯9')
  })

  it('中文模式不受 delta 影响（术语而非符号）', () => {
    expect(getChordDisplayName('Maj7', 'chinese', { majorSeventhSymbol: 'delta' })).toBe('大七和弦')
    expect(getChordDisplayName('maj7#11', 'chinese', { majorSeventhSymbol: 'delta' })).toBe('大七升十一和弦')
  })

  it('小大七（mMaj7）不被改写成 Δ', () => {
    const plain = getChordDisplayName('mMaj7', 'english')
    const delta = getChordDisplayName('mMaj7', 'english', { majorSeventhSymbol: 'delta' })
    expect(delta).toBe(plain)
    expect(delta).not.toContain('Δ')
  })

  it('非大七和弦完全不受影响', () => {
    expect(getChordDisplayName('Minor', 'english', { majorSeventhSymbol: 'delta' }))
      .toBe(getChordDisplayName('Minor', 'english'))
    expect(getChordDisplayName('7', 'jazz', { majorSeventhSymbol: 'delta' }))
      .toBe(getChordDisplayName('7', 'jazz'))
  })

  it('formatChordShape 走同一出口：CΔ7 而不是 CΔMaj7', () => {
    expect(formatChordShape({ root: 'C', type: 'Maj7' }, 'english', { majorSeventhSymbol: 'delta' }))
      .toBe('CΔ7')
    // 大三和弦仍然省略后缀（回归：不能被 Δ 分支误伤）
    expect(formatChordShape({ root: 'C', type: 'Major' }, 'english', { majorSeventhSymbol: 'delta' }))
      .toBe('C')
  })
})
