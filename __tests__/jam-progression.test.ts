/**
 * lib/jam-progression.ts 的契约测试（#6 Jam 的乐理层）。
 *
 * 这一层的错误**不会报错，只会弹错和弦**，所以用具体调下的具体和弦名钉住：
 *  ① 级数解析（大小写 → 三和弦性质、七和弦后缀、b/# 前缀）；
 *  ② 落调：大调 / 小调的升降号选择（D 小调的 bIII 必须是 F 而不是 E♯）；
 *  ③ 小节 → 和弦的折算与循环绕回；
 *  ④ 时长 / 转调 / 级数提示文案。
 */
import { describe, it, expect } from 'vitest'
import {
  parseJamDegree,
  buildJamChords,
  jamKeyPrefersFlats,
  jamTotalBars,
  jamChordIndexAtBar,
  jamBarDurationSeconds,
  jamTotalSeconds,
  transposeJamKey,
  jamDegreeLabel,
  jamChordName,
} from '@/lib/jam-progression'
import type { JamTrack } from '@/lib/jam-tracks'

const track = (overrides: Partial<JamTrack> = {}): JamTrack => ({
  id: 'test',
  title: 'Test',
  titleEn: 'Test',
  focus: '测试进行',
  level: 1,
  category: 'pop',
  degrees: ['I', 'V', 'vi', 'IV'],
  style: 'rock',
  bpm: 120,
  key: 'C',
  mode: 'major',
  beatsPerMeasure: 4,
  barsPerChord: 1,
  ...overrides,
})

describe('parseJamDegree', () => {
  it('大小写决定三和弦性质', () => {
    expect(parseJamDegree('I')).toMatchObject({ semitone: 0, quality: 'Major', roman: 'I', arabic: '1' })
    expect(parseJamDegree('vi')).toMatchObject({ semitone: 9, quality: 'Minor', roman: 'vi', arabic: '6' })
  })

  it('七和弦后缀：大写是属七，小写是小七', () => {
    expect(parseJamDegree('V7')?.quality).toBe('7')
    expect(parseJamDegree('ii7')?.quality).toBe('m7')
    expect(parseJamDegree('Imaj7')?.quality).toBe('Maj7')
    expect(parseJamDegree('iim7b5')?.quality).toBe('m7b5')
  })

  it('b / # 前缀改变根音半音', () => {
    expect(parseJamDegree('bVII')).toMatchObject({ semitone: 10, arabic: 'b7' })
    expect(parseJamDegree('#iv')).toMatchObject({ semitone: 6, arabic: '#4' })
    expect(parseJamDegree('bVII')?.roman).toBe('bVII')
  })

  it('sus / dim 等后缀', () => {
    expect(parseJamDegree('Isus4')?.quality).toBe('sus4')
    expect(parseJamDegree('viidim')?.quality).toBe('Dim')
    expect(parseJamDegree('viidim7')?.quality).toBe('dim7')
  })

  it('非法级数返回 null（曲库数据错误不应静默变成 I 级）', () => {
    expect(parseJamDegree('')).toBeNull()
    expect(parseJamDegree('H')).toBeNull()
    expect(parseJamDegree('VIII')).toBeNull()
  })
})

describe('buildJamChords：把级数落到具体调', () => {
  it('C 大调 I–V–vi–IV', () => {
    const chords = buildJamChords(track())
    expect(chords.map((c) => jamChordName(c))).toEqual(['C', 'G', 'Am', 'F'])
  })

  it('B♭ 大调按降号记谱（IV = E♭ 而不是 D♯）', () => {
    const chords = buildJamChords(track(), 'B♭')
    expect(chords.map((c) => jamChordName(c))).toEqual(['B♭', 'F', 'Gm', 'E♭'])
  })

  it('D 小调：bIII 必须是 F，bVI 必须是 B♭', () => {
    const chords = buildJamChords(
      track({ degrees: ['i', 'bIII', 'bVI', 'bVII'], mode: 'minor', key: 'D' })
    )
    expect(chords.map((c) => jamChordName(c))).toEqual(['Dm', 'F', 'B♭', 'C'])
  })

  it('A 小调用升号记谱（关系大调 C）', () => {
    expect(jamKeyPrefersFlats('A', 'minor')).toBe(false)
    expect(jamKeyPrefersFlats('D', 'minor')).toBe(true)
    expect(jamKeyPrefersFlats('B♭', 'major')).toBe(true)
    expect(jamKeyPrefersFlats('E', 'major')).toBe(false)
  })

  it('七和弦类型正确落到和弦对象上', () => {
    const chords = buildJamChords(track({ degrees: ['ii7', 'V7', 'Imaj7'] }))
    expect(chords.map((c) => c.type)).toEqual(['m7', '7', 'Maj7'])
    expect(chords.map((c) => jamChordName(c))).toEqual(['Dm7', 'G7', 'Cmaj7'])
  })

  it('非法主音返回空数组（调用方据此不渲染和弦条）', () => {
    expect(buildJamChords(track(), 'H')).toEqual([])
  })
})

describe('小节 / 时长折算', () => {
  const four = track()

  it('总小节数 = 和弦数 × 每和弦小节数', () => {
    expect(jamTotalBars(four)).toBe(4)
    expect(jamTotalBars(track({ barsPerChord: 2 }))).toBe(8)
  })

  it('小节 → 和弦下标，循环时绕回', () => {
    expect(jamChordIndexAtBar(four, 0)).toBe(0)
    expect(jamChordIndexAtBar(four, 3)).toBe(3)
    expect(jamChordIndexAtBar(four, 4)).toBe(0)
    expect(jamChordIndexAtBar(four, -1)).toBe(3)
    const twoBar = track({ degrees: ['i7', 'IV7'], barsPerChord: 2 })
    expect([0, 1, 2, 3, 4].map((bar) => jamChordIndexAtBar(twoBar, bar))).toEqual([0, 0, 1, 1, 0])
  })

  it('12 小节蓝调：每小节换一个和弦', () => {
    const blues = track({ degrees: ['I7', 'I7', 'IV7', 'V7'], barsPerChord: 1 })
    expect([0, 1, 2, 3].map((bar) => jamChordIndexAtBar(blues, bar))).toEqual([0, 1, 2, 3])
  })

  it('时长随 BPM 与拍号缩放', () => {
    expect(jamBarDurationSeconds(four, 120)).toBe(2)
    expect(jamTotalSeconds(four, 120)).toBe(8)
    expect(jamBarDurationSeconds(track({ beatsPerMeasure: 3 }), 60)).toBe(3)
    expect(jamBarDurationSeconds(four, 0)).toBe(0)
    expect(jamTotalSeconds(four, -10)).toBe(0)
  })
})

describe('转调与显示', () => {
  it('transposeJamKey 升降半音', () => {
    expect(transposeJamKey('C', 1)).toBe('D♭')
    expect(transposeJamKey('C', -2)).toBe('B♭')
    expect(transposeJamKey('B', 1)).toBe('C')
    expect(transposeJamKey('A', -1)).toBe('A♭')
    expect(transposeJamKey('G', 0)).toBe('G')
    // 越界也能归一（+13 = +1）
    expect(transposeJamKey('C', 13)).toBe('D♭')
  })

  it('级数提示三种档位', () => {
    const degree = parseJamDegree('bVII')
    expect(jamDegreeLabel(degree, 'off')).toBe('')
    expect(jamDegreeLabel(degree, 'roman')).toBe('bVII')
    expect(jamDegreeLabel(degree, 'arabic')).toBe('b7')
    expect(jamDegreeLabel(null, 'roman')).toBe('')
  })
})
