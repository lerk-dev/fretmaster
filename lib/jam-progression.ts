// Jam 进行的乐理层（#6）：级数 → 和弦、转调、小节/时长换算。
//
// 全部是**纯函数**，不碰音频与 React —— 这样「换调换错音」这类问题可以在单测里锁死，
// 而不是等播放时靠耳朵发现。
import { CHORD_TYPES, NOTES, NOTES_FLAT } from '@/lib/page-theory-data'
import { getNoteIndex, normalizeNoteName } from '@/lib/page-theory-functions'
import type { JamTrack } from '@/lib/jam-tracks'

/** 罗马数字 → 相对主音的半音数（只到七级，不考虑复合级数）。 */
const ROMAN_SEMITONE: Readonly<Record<string, number>> = {
  I: 0,
  II: 2,
  III: 4,
  IV: 5,
  V: 7,
  VI: 9,
  VII: 11,
}

/** 罗马数字 → 级数序号（1..7）。自然大调的 IV 是半音 5，不能拿半音数反推。 */
const ROMAN_DEGREE_NUMBER: Readonly<Record<string, number>> = {
  I: 1,
  II: 2,
  III: 3,
  IV: 4,
  V: 5,
  VI: 6,
  VII: 7,
}

/**
 * 级数后缀 → 和弦类型。**先长后短**匹配（`m7b5` 必须排在 `m7` 前面），
 * 否则 `iim7b5` 会被切成 `iim7` + 剩下的 `b5`。
 */
const DEGREE_SUFFIXES = [
  'maj7',
  'm7b5',
  'dim7',
  'sus4',
  'sus2',
  'add9',
  'maj9',
  'min7',
  'm7',
  'm9',
  'M7',
  'Δ7',
  'm13',
  'min',
  'dim',
  'ø',
  '13',
  '9',
  '7',
  '6',
  'm',
] as const

/** 解析后的级数。`roman` / `arabic` 直接用于界面上的级数提示。 */
export interface ParsedJamDegree {
  /** 相对主音的半音数（0..11），已含 b/# 前缀 */
  semitone: number
  /** 字母级数 1..7（不含升降号），用于阿拉伯数字显示 */
  scaleDegree: number
  /** 前缀升降：-1 / 0 / +1 */
  accidental: number
  /** 罗马数字原文（保留大小写），如 `bVII` / `vi` */
  roman: string
  /** 带升降号的阿拉伯级数，如 `b7` / `4` */
  arabic: string
  /** 和弦类型名（与 `CHORD_TYPES[].name` 对齐） */
  quality: string
  /** 和弦符号后缀（`''` / `m` / `7` / `maj7` …） */
  symbol: string
}

/** 去掉升降号的变音写法统一：`♭` → `b`、`♯` → `#`（解析前归一，输出仍用 ♯/♭）。 */
function toAsciiAccidental(value: string): string {
  return value.replace(/♭/g, 'b').replace(/♯/g, '#')
}

/** 大小写决定三和弦性质：`vi` 是小三，`VI` 是大三。 */
function isLowerRoman(numeral: string): boolean {
  return numeral === numeral.toLowerCase()
}

/**
 * 解析一个级数（如 `I` / `vi` / `bVII` / `ii7` / `V7` / `iim7b5`）。
 * 解析失败返回 null —— 调用方（曲库数据）应当视作**数据错误**，而不是静默当成 I 级。
 */
export function parseJamDegree(raw: string): ParsedJamDegree | null {
  const ascii = toAsciiAccidental(raw.trim())
  if (!ascii) return null
  const match = /^([b#]?)([ivIV]{1,3})(.*)$/.exec(ascii)
  if (!match) return null
  const [, accidentalToken, numeral, suffixRaw] = match
  const semitoneBase = ROMAN_SEMITONE[numeral.toUpperCase()]
  if (semitoneBase === undefined) return null

  const accidental = accidentalToken === 'b' ? -1 : accidentalToken === '#' ? 1 : 0
  const semitone = (semitoneBase + accidental + 12) % 12

  // 后缀按「先长后短」匹配；剩余部分必须被完整消费，否则视为未知后缀（数据错误）
  const suffix = DEGREE_SUFFIXES.find((s) => suffixRaw === s)
  if (suffixRaw && !suffix) return null

  const type = resolveQuality(isLowerRoman(numeral), suffix ?? '')
  const def = CHORD_TYPES.find((t) => t.name === type)
  const degreeNumber = ROMAN_DEGREE_NUMBER[numeral.toUpperCase()]

  return {
    semitone,
    scaleDegree: degreeNumber,
    accidental,
    roman: `${accidentalToken}${numeral}`,
    arabic: `${accidental < 0 ? 'b' : accidental > 0 ? '#' : ''}${degreeNumber}`,
    quality: type,
    symbol: def?.symbol ?? '',
  }
}

function resolveQuality(minorNumeral: boolean, suffix: string): string {
  switch (suffix) {
    case 'm':
    case 'min':
      return 'Minor'
    case '7':
      // `ii7` 是 m7，`V7` 是属七 —— 大小写决定七和弦性质
      return minorNumeral ? 'm7' : '7'
    case 'maj7':
    case 'M7':
    case 'Δ7':
      return 'Maj7'
    case 'm7':
      return 'm7'
    case 'm7b5':
    case 'ø':
      return 'm7b5'
    case 'dim':
      return 'Dim'
    case 'dim7':
      return 'dim7'
    case 'sus4':
      return 'sus4'
    case 'sus2':
      return 'sus2'
    case 'add9':
      return 'add9'
    case 'maj9':
      return 'Maj9'
    case 'm9':
      return 'm9'
    case '6':
      return minorNumeral ? 'm6' : '6'
    case '9':
      return minorNumeral ? 'm9' : '9'
    case '13':
      return minorNumeral ? 'm13' : '13'
    default:
      return minorNumeral ? 'Minor' : 'Major'
  }
}

/**
 * 该调是否按降号记谱。
 *
 * 判据是**调号**而不是「根音里有没有 ♭」：小调要先换算到关系大调
 * （`D 小调 → F 大调` ⇒ 降号），否则 `bIII` 会写成 `E♯` 这种非法调内音。
 */
export function jamKeyPrefersFlats(key: string, mode: 'major' | 'minor' = 'major'): boolean {
  const pc = getNoteIndex(key)
  if (pc < 0) return false
  const majorPc = mode === 'minor' ? (pc + 3) % 12 : pc
  // F♯ / G♭ 是同一个键：跟着用户写的调名走
  if (majorPc === 6) return /[♭b]/.test(key)
  // 降号大调：F(5) B♭(10) E♭(3) A♭(8) D♭(1)
  return [1, 3, 5, 8, 10].includes(majorPc)
}

/** 一个已落到具体调上的和弦。 */
export interface JamChord {
  root: string
  type: string
  /** 对应的级数（界面显示 `V` / `bVII` 用） */
  degree: ParsedJamDegree
}

/**
 * 把曲目的级数序列落到指定调上。
 *
 * @param track 曲目
 * @param key   目标主音；省略则用曲目自带的主音
 */
export function buildJamChords(track: JamTrack, key: string = track.key): JamChord[] {
  const flats = jamKeyPrefersFlats(key, track.mode)
  const table = flats ? NOTES_FLAT : NOTES
  const tonic = getNoteIndex(key)
  if (tonic < 0) return []

  return track.degrees.flatMap((degree) => {
    const parsed = parseJamDegree(degree)
    if (!parsed) return []
    return [{ root: table[(tonic + parsed.semitone) % 12], type: parsed.quality, degree: parsed }]
  })
}

/** 总小节数 = 和弦数 × 每个和弦占的小节数。 */
export function jamTotalBars(track: JamTrack): number {
  const barsPerChord = Math.max(1, Math.floor(track.barsPerChord) || 1)
  return track.degrees.length * barsPerChord
}

/** 指定小节（0 起）用第几个和弦。循环播放时自动绕回。 */
export function jamChordIndexAtBar(track: JamTrack, bar: number): number {
  const totalBars = jamTotalBars(track)
  if (totalBars <= 0) return 0
  const barsPerChord = Math.max(1, Math.floor(track.barsPerChord) || 1)
  const safeBar = ((Math.floor(bar) % totalBars) + totalBars) % totalBars
  return Math.floor(safeBar / barsPerChord)
}

/** 一小节的时长（秒）。BPM 非法时返回 0，调用方据此跳过排程。 */
export function jamBarDurationSeconds(track: JamTrack, bpm: number): number {
  if (!Number.isFinite(bpm) || bpm <= 0) return 0
  return (60 / bpm) * Math.max(1, Math.floor(track.beatsPerMeasure) || 4)
}

/** 走完一遍的总时长（秒）。 */
export function jamTotalSeconds(track: JamTrack, bpm: number): number {
  return jamTotalBars(track) * jamBarDurationSeconds(track, bpm)
}

/** 升降调用：`delta` 为半音数（+1 升调 / -1 降调），返回常见写法的调名。 */
const KEY_SPELLING = ['C', 'D♭', 'D', 'E♭', 'E', 'F', 'F♯', 'G', 'A♭', 'A', 'B♭', 'B']

export function transposeJamKey(key: string, delta: number): string {
  const pc = getNoteIndex(key)
  if (pc < 0 || !Number.isFinite(delta)) return normalizeNoteName(key)
  const steps = Math.round(delta)
  return KEY_SPELLING[(((pc + steps) % 12) + 12) % 12]
}

/** 级数提示的三种显示档位（参考站：关 / 罗马 / 阿拉伯）。 */
export type JamDegreeDisplay = 'off' | 'roman' | 'arabic'

/** 按显示档位取级数文案；`off` / 解析失败返回空串。 */
export function jamDegreeLabel(degree: ParsedJamDegree | null | undefined, display: JamDegreeDisplay): string {
  if (!degree || display === 'off') return ''
  return display === 'roman' ? degree.roman : degree.arabic
}

/** 和弦的完整显示名（根音 + 和弦符号），如 `Dm7` / `B♭maj7`。 */
export function jamChordName(chord: { root: string; type: string }): string {
  const def = CHORD_TYPES.find((t) => t.name === chord.type)
  return `${chord.root}${def?.symbol ?? ''}`
}
