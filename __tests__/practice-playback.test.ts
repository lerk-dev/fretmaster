/**
 * 练习回放（lib/practice-playback.ts）
 *
 * 只测纯计算部分（音名解析 / voicing 组装）——这里的错误不会抛异常，只会「听起来不对」：
 * 全是三和弦、八度错、或者干脆没声。所以必须有断言钉住。
 */
import { describe, it, expect } from 'vitest'
import {
  chordVoicingMidis,
  noteNameToPitchClass,
  scaleContextMidis,
} from '@/lib/practice-playback'
import { CHORD_TYPES } from '@/lib/page-theory-data'

describe('noteNameToPitchClass', () => {
  it('自然音', () => {
    expect(noteNameToPitchClass('C')).toBe(0)
    expect(noteNameToPitchClass('E')).toBe(4)
    expect(noteNameToPitchClass('B')).toBe(11)
  })

  it('升号（项目内 ♯ 与 # 两种写法都要认）', () => {
    expect(noteNameToPitchClass('C♯')).toBe(1)
    expect(noteNameToPitchClass('C#')).toBe(1)
    expect(noteNameToPitchClass('F♯')).toBe(6)
  })

  it('降号', () => {
    expect(noteNameToPitchClass('D♭')).toBe(1)
    expect(noteNameToPitchClass('B♭')).toBe(10)
  })

  it('空/未知字符串回退 C（宁可音级错，也不要回放静默失效）', () => {
    expect(noteNameToPitchClass('')).toBe(0)
    expect(noteNameToPitchClass('H')).toBe(0)
  })
})

describe('chordVoicingMidis', () => {
  it('大三和弦：C3 起（MIDI 48/52/55）', () => {
    expect(chordVoicingMidis('C', 'Major')).toEqual([48, 52, 55])
  })

  it('小三和弦：根音跟着音级走（A → 57，而不是写死 C）', () => {
    expect(chordVoicingMidis('A', 'Minor')).toEqual([57, 60, 64])
  })

  it('用练习同一张 CHORD_TYPES 表：已知类型都能组出非空 voicing', () => {
    for (const type of CHORD_TYPES.slice(0, 12)) {
      const midis = chordVoicingMidis('C', type.name)
      expect(midis.length, `${type.name} 组不出音`).toBeGreaterThan(0)
      // 升序 + 去重
      expect([...midis].sort((a, b) => a - b)).toEqual(midis)
      expect(new Set(midis).size).toBe(midis.length)
    }
  })

  it('音数上限 5（9/11/13 和弦不堆成一团）', () => {
    const widest = CHORD_TYPES.reduce((acc, c) => (c.intervals.length > acc.intervals.length ? c : acc))
    expect(chordVoicingMidis('C', widest.name).length).toBeLessThanOrEqual(5)
  })

  it('未知和弦类型退化为大三和弦（而不是静默无声）', () => {
    expect(chordVoicingMidis('C', 'NoSuchChord')).toEqual([48, 52, 55])
  })
})

describe('scaleContextMidis', () => {
  it('根音 + 纯五度', () => {
    expect(scaleContextMidis('C')).toEqual([48, 55])
    expect(scaleContextMidis('A')).toEqual([57, 64])
  })
})
