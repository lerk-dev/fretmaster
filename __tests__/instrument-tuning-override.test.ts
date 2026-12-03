/**
 * 自定义调弦（lib/practice-suggestions.ts）
 *
 * 为什么值得有测试：调弦直接决定「最低空弦」⇒ 检测下限、YIN 门限、分析窗长度全由它推导。
 * Drop D 若只改显示而没改 Hz，弹 D2 会检不出；只改 Hz 而没改 tuning，指板音名会错位。
 * `deriveTuningMidis` 则决定编辑器里「预设值」是否与真实乐器一致（每根弦的八度）。
 */
import { describe, it, expect } from 'vitest'
import {
  INSTRUMENT_CONFIG,
  deriveTuningMidis,
  frequencyToNearestMidi,
  midiToFrequency,
  midiToNoteName,
  midiToOctave,
  pitchClassOctaveToMidi,
  resolveInstrumentConfig,
} from '@/lib/practice-suggestions'

describe('MIDI 换算工具', () => {
  it('A4 = MIDI 69 = 440Hz', () => {
    expect(midiToFrequency(69)).toBeCloseTo(440, 6)
    expect(frequencyToNearestMidi(440)).toBe(69)
  })

  it('吉他最低弦 E2 = MIDI 40，五弦贝斯 B0 = MIDI 23', () => {
    expect(frequencyToNearestMidi(82.41)).toBe(40)
    expect(frequencyToNearestMidi(30.87)).toBe(23)
    expect(midiToNoteName(40)).toBe('E')
    expect(midiToOctave(40)).toBe(2)
    expect(midiToNoteName(23)).toBe('B')
    expect(midiToOctave(23)).toBe(0)
  })

  it('音名 + 八度拼回 MIDI', () => {
    expect(pitchClassOctaveToMidi(4, 2)).toBe(40)
    expect(pitchClassOctaveToMidi(11, 0)).toBe(23)
    expect(pitchClassOctaveToMidi(-1, 2)).toBe(47)
  })
})

describe('deriveTuningMidis：从预设还原每根弦的 MIDI', () => {
  it('标准六弦：E2 A2 D3 G3 B3 E4（高→低）', () => {
    expect(deriveTuningMidis(INSTRUMENT_CONFIG.six_string_guitar)).toEqual([64, 59, 55, 50, 45, 40])
  })

  it('四弦贝斯：G2 D2 A1 E1', () => {
    expect(deriveTuningMidis(INSTRUMENT_CONFIG.four_string_bass)).toEqual([43, 38, 33, 28])
  })

  it('七弦：最低 B1，最高 E4', () => {
    const midis = deriveTuningMidis(INSTRUMENT_CONFIG.seven_string_guitar)
    expect(midis.length).toBe(7)
    expect(midis[6]).toBe(35) // B1
    expect(midis[0]).toBe(64) // E4
  })

  it('每组都严格从高到低，且末位就是预设的最低弦', () => {
    for (const key of ['six_string_fourths', 'seven_string_guitar', 'five_string_bass'] as const) {
      const base = INSTRUMENT_CONFIG[key]
      const midis = deriveTuningMidis(base)
      expect(midis.length).toBe(base.stringCount)
      for (let i = 1; i < midis.length; i++) {
        expect(midis[i - 1]).toBeGreaterThan(midis[i])
      }
      expect(midis[midis.length - 1]).toBe(frequencyToNearestMidi(base.lowestStringHz))
    }
  })
})

describe('resolveInstrumentConfig 的自定义调弦', () => {
  it('没有覆盖时返回预设本身', () => {
    expect(resolveInstrumentConfig('six_string_guitar')).toEqual(INSTRUMENT_CONFIG.six_string_guitar)
  })

  it('Drop D（只把最低弦 40→38）：tuning 与 lowestStringHz 同时改，其它弦不动', () => {
    const midis = deriveTuningMidis(INSTRUMENT_CONFIG.six_string_guitar)
    midis[midis.length - 1] = 38
    const cfg = resolveInstrumentConfig('six_string_guitar', midis)
    expect(cfg.lowestStringHz).toBeCloseTo(73.42, 2)
    expect(cfg.tuning[cfg.tuning.length - 1]).toBe(2) // D
    expect(cfg.tuning.slice(0, -1)).toEqual(INSTRUMENT_CONFIG.six_string_guitar.tuning.slice(0, -1))
    expect(cfg.stringCount).toBe(6)
    // 预设本身不能被改动（覆盖必须返回新对象）
    expect(INSTRUMENT_CONFIG.six_string_guitar.lowestStringHz).toBeCloseTo(82.41, 2)
    expect(INSTRUMENT_CONFIG.six_string_guitar.tuning[5]).toBe(4)
  })

  it('Open G（D2 G2 D3 G3 B3 D4）：每一级的音级都跟着变', () => {
    const cfg = resolveInstrumentConfig('six_string_guitar', [62, 59, 55, 50, 43, 38])
    expect(cfg.tuning).toEqual([2, 11, 7, 2, 7, 2])
    expect(cfg.lowestStringHz).toBeCloseTo(73.42, 2)
  })

  it('降半音（全部 -1 半音）', () => {
    const midis = deriveTuningMidis(INSTRUMENT_CONFIG.six_string_guitar).map((m) => m - 1)
    const cfg = resolveInstrumentConfig('six_string_guitar', midis)
    expect(cfg.lowestStringHz).toBeCloseTo(77.78, 2)
    expect(cfg.tuning[cfg.tuning.length - 1]).toBe(3) // D♯/E♭
  })

  it('长度不符 / 越界 / 非数组 ⇒ 整组回退预设', () => {
    const preset = INSTRUMENT_CONFIG.six_string_guitar
    expect(resolveInstrumentConfig('six_string_guitar', [64, 59])).toEqual(preset)
    expect(resolveInstrumentConfig('six_string_guitar', [64, 59, 55, 50, 45, 0])).toEqual(preset)
    expect(resolveInstrumentConfig('six_string_guitar', [64, 59, 55, 50, 45, NaN])).toEqual(preset)
    expect(resolveInstrumentConfig('six_string_guitar', undefined)).toEqual(preset)
    expect(resolveInstrumentConfig('not_an_instrument')).toEqual(preset)
  })
})
