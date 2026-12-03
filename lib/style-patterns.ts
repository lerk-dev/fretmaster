// 风格 pattern 引擎（#5）：鼓 + 贝斯的「一小节 hit 表」。
//
// 设计要点：
//  ① 这里只有**数据 + 纯函数**，不碰 AudioContext —— 排程由
//     `hooks/use-metronome-scheduler.ts` 的 lookahead 循环完成（与节拍器同一个时钟，
//     所以鼓/贝斯/咔哒天然对齐，不需要第二套定时器）；
//  ② 网格是「拍 + 拍内 16 分位置」，不是绝对秒数 —— BPM 变化时整张表自动跟着缩放；
//  ③ 贝斯只记「取和弦的哪个音」（根/三/五/七），音高在排程时按当前和弦算，
//     换调、换和弦都不需要改表；
//  ④ 摇摆（swing）只影响每拍的**后半拍**：从 1/2 推迟到 2/3，即三连音感。
//     所以写摇摆风格时鼓和贝斯只用 sub 0 / sub 2，不要用 sub 1 / 3。
//
// ⚠️ 表按 4/4 写。拍号大于 4 时（6/8），第 5、6 拍没有 hit（留白），不做自动循环压缩——
//    把 4 拍 groove 硬塞进 6 拍会变成另一种律动，不如留白。
import { CHORD_TYPES } from '@/lib/page-theory-data'
import { getNoteIndex, normalizeChordType } from '@/lib/page-theory-functions'

/** 可选风格。新增风格 = 在 `STYLE_PATTERNS` 里加一项 + 补 i18n，不需要改排程代码。 */
export const ACCOMPANIMENT_STYLE_IDS = [
  // 新手简易档排第一：非法 id 的兜底也落到它，而不是把新手丢进密集的 swing。
  'simple',
  'swing',
  'bossa',
  'rock',
  'jazz_waltz',
  'blues',
  'latin',
  'funk',
  'reggae',
] as const
export type AccompanimentStyleId = (typeof ACCOMPANIMENT_STYLE_IDS)[number]

export function isAccompanimentStyleId(value: unknown): value is AccompanimentStyleId {
  return typeof value === 'string' && (ACCOMPANIMENT_STYLE_IDS as readonly string[]).includes(value)
}

export type DrumInstrument = 'kick' | 'snare' | 'hat' | 'ride'

/** 鼓点：`beat` 是小节内第几拍（0 起），`sub` 是该拍内的第几个 16 分（0..3） */
export interface DrumHit {
  beat: number
  sub: number
  instrument: DrumInstrument
  /** 0..1，最终音量 = velocity × 伴奏音量百分比 */
  velocity: number
}

/** 贝斯音：取和弦的第几个音（根 / 三 / 五 / 七） */
export type BassTone = 'root' | 'third' | 'fifth' | 'seventh'

export interface BassHit {
  beat: number
  sub: number
  tone: BassTone
  /** 八度偏移（0 = 低音区 C2..B2，1 = 高八度） */
  octave: number
  velocity: number
  /** 时值（以 16 分为单位） */
  lengthSubs: number
}

/** 扫弦方向：吉他 comping 的 up-stroke 更轻、更快、音色更暗 */
export type CompDirection = 'down' | 'up'

/** 和弦铺底（comping）的一个 hit：只描述**节奏**，具体音高由当前和弦算（`chordMidiNotes`）。 */
export interface CompHit {
  beat: number
  sub: number
  velocity: number
  /** 时值（以 16 分为单位） */
  lengthSubs: number
  /** 扫弦方向，缺省 = down（下扫） */
  direction?: CompDirection
}

export interface StylePattern {
  id: AccompanimentStyleId
  /** i18n key（风格名） */
  nameKey: string
  /** 八分摇摆：每拍的后半拍推迟到 2/3 处 */
  swing: boolean
  drum: DrumHit[]
  bass: BassHit[]
  /**
   * 和弦铺底。缺了它伴奏只剩鼓 + 低音单音，听感「非常单薄」（用户实际反馈）。
   * 每小节 1–3 个长音即可，和声由整组和弦音一起响出来。
   */
  comp: CompHit[]
}

/**
 * 风格表。
 *
 * - swing：ride 打 1、2&、3、4&（爵士 ride pattern），踩镲踏板 2、4，底鼓轻踩 1、3；
 *          贝斯走四分音符的根-五-三-五，最后一拍后半拍提前（push）。
 * - bossa：底鼓 1、3，军鼓边击 2&、4&，踩镲八分音符；贝斯根-五-根-八度，
 *          第 4 拍后半拍是提前音（bossa 的标志性 anticipation）。
 * - rock：底鼓 1、3、3&，军鼓 2、4（标准 backbeat），踩镲八分音符；贝斯根音铺底 + 五度。
 * - simple（新手档）：只有正拍，每拍一个轻踩镲给拍点，底鼓 1、3；贝斯只在第 1 拍落一个
 *   根音长音（整小节）。没有切分、没有反拍、没有贝斯跑动 —— 新手先跟住拍子换和弦，
 *   再谈律动。半速开关再把整张表拉长一倍。
 */
export const STYLE_PATTERNS: readonly StylePattern[] = [
  {
    id: 'simple',
    nameKey: 'style_simple',
    swing: false,
    drum: [
      { beat: 0, sub: 0, instrument: 'kick', velocity: 0.5 },
      { beat: 0, sub: 0, instrument: 'hat', velocity: 0.22 },
      { beat: 1, sub: 0, instrument: 'hat', velocity: 0.2 },
      { beat: 2, sub: 0, instrument: 'kick', velocity: 0.42 },
      { beat: 2, sub: 0, instrument: 'hat', velocity: 0.22 },
      { beat: 3, sub: 0, instrument: 'hat', velocity: 0.2 },
    ],
    bass: [
      // 整小节一个根音长音（16 个 16 分 = 4 拍），铺底不跑动
      { beat: 0, sub: 0, tone: 'root', octave: 0, velocity: 0.72, lengthSubs: 16 },
    ],
    comp: [
      // 和弦铺底同样只落一次，时值拉满整小节
      { beat: 0, sub: 0, velocity: 0.5, lengthSubs: 16 },
    ],
  },
  {
    id: 'swing',
    nameKey: 'style_swing',
    swing: true,
    drum: [
      { beat: 0, sub: 0, instrument: 'ride', velocity: 0.85 },
      { beat: 1, sub: 2, instrument: 'ride', velocity: 0.5 },
      { beat: 2, sub: 0, instrument: 'ride', velocity: 0.75 },
      { beat: 3, sub: 2, instrument: 'ride', velocity: 0.55 },
      { beat: 1, sub: 0, instrument: 'hat', velocity: 0.3 },
      { beat: 3, sub: 0, instrument: 'hat', velocity: 0.3 },
      { beat: 0, sub: 0, instrument: 'kick', velocity: 0.22 },
      { beat: 2, sub: 0, instrument: 'kick', velocity: 0.18 },
    ],
    bass: [
      { beat: 0, sub: 0, tone: 'root', octave: 0, velocity: 0.85, lengthSubs: 4 },
      { beat: 1, sub: 0, tone: 'fifth', octave: 0, velocity: 0.7, lengthSubs: 4 },
      { beat: 2, sub: 0, tone: 'third', octave: 0, velocity: 0.75, lengthSubs: 4 },
      { beat: 3, sub: 2, tone: 'fifth', octave: 0, velocity: 0.6, lengthSubs: 2 },
    ],
    // 爵士 comp：1 拍长音 + 2& 与 3& 的短促切分
    comp: [
      { beat: 0, sub: 0, velocity: 0.62, lengthSubs: 5 },
      { beat: 1, sub: 2, velocity: 0.5, lengthSubs: 3, direction: 'up' },
      { beat: 2, sub: 2, velocity: 0.55, lengthSubs: 3, direction: 'up' },
      { beat: 3, sub: 2, velocity: 0.45, lengthSubs: 2, direction: 'up' },
    ],
  },
  {
    id: 'bossa',
    nameKey: 'style_bossa',
    swing: false,
    drum: [
      { beat: 0, sub: 0, instrument: 'kick', velocity: 0.6 },
      { beat: 2, sub: 0, instrument: 'kick', velocity: 0.5 },
      { beat: 1, sub: 2, instrument: 'snare', velocity: 0.35 },
      { beat: 3, sub: 2, instrument: 'snare', velocity: 0.35 },
      { beat: 0, sub: 0, instrument: 'hat', velocity: 0.26 },
      { beat: 0, sub: 2, instrument: 'hat', velocity: 0.16 },
      { beat: 1, sub: 0, instrument: 'hat', velocity: 0.24 },
      { beat: 1, sub: 2, instrument: 'hat', velocity: 0.16 },
      { beat: 2, sub: 0, instrument: 'hat', velocity: 0.26 },
      { beat: 2, sub: 2, instrument: 'hat', velocity: 0.16 },
      { beat: 3, sub: 0, instrument: 'hat', velocity: 0.24 },
      { beat: 3, sub: 2, instrument: 'hat', velocity: 0.16 },
    ],
    bass: [
      { beat: 0, sub: 0, tone: 'root', octave: 0, velocity: 0.8, lengthSubs: 4 },
      { beat: 1, sub: 2, tone: 'fifth', octave: 0, velocity: 0.65, lengthSubs: 2 },
      { beat: 2, sub: 0, tone: 'root', octave: 0, velocity: 0.75, lengthSubs: 4 },
      { beat: 3, sub: 2, tone: 'root', octave: 1, velocity: 0.6, lengthSubs: 2 },
    ],
    // bossa comp：每拍切一刀，2& / 4& 是弱切（尼龙弦扫弦那种「恰、恰」）
    comp: [
      { beat: 0, sub: 0, velocity: 0.55, lengthSubs: 4 },
      { beat: 1, sub: 2, velocity: 0.4, lengthSubs: 2, direction: 'up' },
      { beat: 2, sub: 0, velocity: 0.5, lengthSubs: 4 },
      { beat: 3, sub: 2, velocity: 0.4, lengthSubs: 2, direction: 'up' },
    ],
  },
  {
    id: 'rock',
    nameKey: 'style_rock',
    swing: false,
    drum: [
      { beat: 0, sub: 0, instrument: 'kick', velocity: 0.8 },
      { beat: 2, sub: 0, instrument: 'kick', velocity: 0.7 },
      { beat: 2, sub: 2, instrument: 'kick', velocity: 0.55 },
      { beat: 1, sub: 0, instrument: 'snare', velocity: 0.7 },
      { beat: 3, sub: 0, instrument: 'snare', velocity: 0.7 },
      { beat: 0, sub: 0, instrument: 'hat', velocity: 0.3 },
      { beat: 0, sub: 2, instrument: 'hat', velocity: 0.2 },
      { beat: 1, sub: 0, instrument: 'hat', velocity: 0.28 },
      { beat: 1, sub: 2, instrument: 'hat', velocity: 0.2 },
      { beat: 2, sub: 0, instrument: 'hat', velocity: 0.3 },
      { beat: 2, sub: 2, instrument: 'hat', velocity: 0.2 },
      { beat: 3, sub: 0, instrument: 'hat', velocity: 0.28 },
      { beat: 3, sub: 2, instrument: 'hat', velocity: 0.2 },
    ],
    bass: [
      { beat: 0, sub: 0, tone: 'root', octave: 0, velocity: 0.85, lengthSubs: 4 },
      { beat: 1, sub: 2, tone: 'root', octave: 0, velocity: 0.65, lengthSubs: 2 },
      { beat: 2, sub: 0, tone: 'fifth', octave: 0, velocity: 0.8, lengthSubs: 4 },
      { beat: 3, sub: 2, tone: 'fifth', octave: 0, velocity: 0.6, lengthSubs: 2 },
    ],
    // rock comp：1、3 拍各一个长音（像失真和弦被闷住后放开），2& / 4& 加一拍后半的推
    comp: [
      { beat: 0, sub: 0, velocity: 0.6, lengthSubs: 5 },
      { beat: 1, sub: 2, velocity: 0.42, lengthSubs: 2, direction: 'up' },
      { beat: 2, sub: 0, velocity: 0.58, lengthSubs: 5 },
      { beat: 3, sub: 2, velocity: 0.42, lengthSubs: 2, direction: 'up' },
    ],
  },
  {
    id: 'jazz_waltz',
    nameKey: 'style_jazz_waltz',
    // 3/4：只用到 beat 0..2；保留三连音感（sub 2 推迟到 2/3）
    swing: true,
    drum: [
      { beat: 0, sub: 0, instrument: 'ride', velocity: 0.78 },
      { beat: 1, sub: 2, instrument: 'ride', velocity: 0.42 },
      { beat: 2, sub: 0, instrument: 'ride', velocity: 0.66 },
      { beat: 1, sub: 0, instrument: 'hat', velocity: 0.24 },
      { beat: 2, sub: 0, instrument: 'hat', velocity: 0.24 },
      { beat: 0, sub: 0, instrument: 'kick', velocity: 0.2 },
    ],
    bass: [
      { beat: 0, sub: 0, tone: 'root', octave: 0, velocity: 0.82, lengthSubs: 4 },
      { beat: 1, sub: 0, tone: 'fifth', octave: 0, velocity: 0.68, lengthSubs: 4 },
      { beat: 2, sub: 0, tone: 'third', octave: 0, velocity: 0.72, lengthSubs: 4 },
    ],
    // 华尔兹 comp：1、3 拍（「嘭-恰-恰」里的两个「恰」）
    comp: [
      { beat: 0, sub: 0, velocity: 0.55, lengthSubs: 4 },
      { beat: 2, sub: 0, velocity: 0.45, lengthSubs: 4 },
    ],
  },
  {
    id: 'blues',
    nameKey: 'style_blues',
    // shuffle：摇摆位移把「直八分」变成三连音感，这就是 blues shuffle 的全部秘密
    swing: true,
    drum: [
      { beat: 0, sub: 0, instrument: 'kick', velocity: 0.72 },
      { beat: 2, sub: 0, instrument: 'kick', velocity: 0.62 },
      { beat: 1, sub: 0, instrument: 'snare', velocity: 0.62 },
      { beat: 3, sub: 0, instrument: 'snare', velocity: 0.62 },
      { beat: 0, sub: 0, instrument: 'hat', velocity: 0.3 },
      { beat: 0, sub: 2, instrument: 'hat', velocity: 0.18 },
      { beat: 1, sub: 0, instrument: 'hat', velocity: 0.26 },
      { beat: 1, sub: 2, instrument: 'hat', velocity: 0.16 },
      { beat: 2, sub: 0, instrument: 'hat', velocity: 0.3 },
      { beat: 2, sub: 2, instrument: 'hat', velocity: 0.18 },
      { beat: 3, sub: 0, instrument: 'hat', velocity: 0.26 },
      { beat: 3, sub: 2, instrument: 'hat', velocity: 0.16 },
    ],
    bass: [
      { beat: 0, sub: 0, tone: 'root', octave: 0, velocity: 0.85, lengthSubs: 4 },
      { beat: 1, sub: 0, tone: 'fifth', octave: 0, velocity: 0.7, lengthSubs: 4 },
      { beat: 2, sub: 0, tone: 'root', octave: 0, velocity: 0.8, lengthSubs: 4 },
      { beat: 3, sub: 2, tone: 'fifth', octave: 0, velocity: 0.62, lengthSubs: 2 },
    ],
    // shuffle comp：正拍切 + 后半拍轻推（后者是 up-stroke）
    comp: [
      { beat: 0, sub: 0, velocity: 0.55, lengthSubs: 3 },
      { beat: 1, sub: 2, velocity: 0.42, lengthSubs: 2, direction: 'up' },
      { beat: 2, sub: 0, velocity: 0.52, lengthSubs: 3 },
      { beat: 3, sub: 2, velocity: 0.4, lengthSubs: 2, direction: 'up' },
    ],
  },
  {
    id: 'latin',
    nameKey: 'style_latin',
    swing: false,
    drum: [
      // 3-2 son clave 的近似（只有 kick/snare/hat/ride 四种音色，用边击 + ride 拼）
      { beat: 0, sub: 2, instrument: 'snare', velocity: 0.3 },
      { beat: 1, sub: 0, instrument: 'snare', velocity: 0.34 },
      { beat: 2, sub: 0, instrument: 'ride', velocity: 0.3 },
      { beat: 3, sub: 0, instrument: 'snare', velocity: 0.28 },
      { beat: 0, sub: 0, instrument: 'kick', velocity: 0.55 },
      { beat: 2, sub: 2, instrument: 'kick', velocity: 0.5 },
      { beat: 0, sub: 0, instrument: 'hat', velocity: 0.2 },
      { beat: 0, sub: 2, instrument: 'hat', velocity: 0.14 },
      { beat: 1, sub: 0, instrument: 'hat', velocity: 0.18 },
      { beat: 1, sub: 2, instrument: 'hat', velocity: 0.14 },
      { beat: 2, sub: 0, instrument: 'hat', velocity: 0.2 },
      { beat: 2, sub: 2, instrument: 'hat', velocity: 0.14 },
      { beat: 3, sub: 0, instrument: 'hat', velocity: 0.18 },
      { beat: 3, sub: 2, instrument: 'hat', velocity: 0.14 },
    ],
    bass: [
      { beat: 0, sub: 0, tone: 'root', octave: 0, velocity: 0.8, lengthSubs: 3 },
      { beat: 1, sub: 2, tone: 'fifth', octave: 0, velocity: 0.62, lengthSubs: 2 },
      { beat: 2, sub: 0, tone: 'root', octave: 0, velocity: 0.75, lengthSubs: 3 },
      { beat: 3, sub: 2, tone: 'root', octave: 1, velocity: 0.55, lengthSubs: 2 },
    ],
    // 拉丁 comp：切分 + 反拍（后半拍一律 up-stroke）
    comp: [
      { beat: 0, sub: 0, velocity: 0.5, lengthSubs: 3 },
      { beat: 1, sub: 2, velocity: 0.42, lengthSubs: 2, direction: 'up' },
      { beat: 2, sub: 2, velocity: 0.45, lengthSubs: 2, direction: 'up' },
      { beat: 3, sub: 0, velocity: 0.42, lengthSubs: 3 },
    ],
  },
  {
    // Funk（#6 即兴练习新增）：16 分切分，底鼓避开正拍，扫弦短促。
    id: 'funk',
    nameKey: 'style_funk',
    swing: false,
    drum: [
      { beat: 0, sub: 0, instrument: 'kick', velocity: 0.78 },
      { beat: 1, sub: 2, instrument: 'kick', velocity: 0.62 },
      { beat: 2, sub: 0, instrument: 'kick', velocity: 0.74 },
      { beat: 3, sub: 2, instrument: 'kick', velocity: 0.6 },
      { beat: 1, sub: 0, instrument: 'snare', velocity: 0.82 },
      { beat: 3, sub: 0, instrument: 'snare', velocity: 0.85 },
      { beat: 0, sub: 2, instrument: 'hat', velocity: 0.22 },
      { beat: 1, sub: 2, instrument: 'hat', velocity: 0.18 },
      { beat: 2, sub: 2, instrument: 'hat', velocity: 0.22 },
      { beat: 3, sub: 2, instrument: 'hat', velocity: 0.18 },
    ],
    bass: [
      { beat: 0, sub: 0, tone: 'root', octave: 0, velocity: 0.85, lengthSubs: 2 },
      { beat: 0, sub: 2, tone: 'root', octave: 0, velocity: 0.6, lengthSubs: 1 },
      { beat: 1, sub: 2, tone: 'fifth', octave: 0, velocity: 0.7, lengthSubs: 2 },
      { beat: 2, sub: 0, tone: 'root', octave: 0, velocity: 0.8, lengthSubs: 2 },
      { beat: 3, sub: 0, tone: 'seventh', octave: 0, velocity: 0.65, lengthSubs: 2 },
    ],
    // 短促切分：正拍轻、后半拍重，正是 funk 吉他「chank」的骨架
    comp: [
      { beat: 0, sub: 2, velocity: 0.58, lengthSubs: 1, direction: 'up' },
      { beat: 1, sub: 0, velocity: 0.46, lengthSubs: 1 },
      { beat: 2, sub: 2, velocity: 0.58, lengthSubs: 1, direction: 'up' },
      { beat: 3, sub: 0, velocity: 0.46, lengthSubs: 1 },
    ],
  },
  {
    // Reggae（#6 即兴练习新增）：one-drop —— 重音落在 2、4 拍，comp 全走反拍。
    id: 'reggae',
    nameKey: 'style_reggae',
    swing: false,
    drum: [
      { beat: 1, sub: 0, instrument: 'kick', velocity: 0.8 },
      { beat: 3, sub: 0, instrument: 'kick', velocity: 0.8 },
      { beat: 1, sub: 0, instrument: 'snare', velocity: 0.6 },
      { beat: 3, sub: 0, instrument: 'snare', velocity: 0.62 },
      { beat: 0, sub: 2, instrument: 'hat', velocity: 0.2 },
      { beat: 1, sub: 2, instrument: 'hat', velocity: 0.18 },
      { beat: 2, sub: 2, instrument: 'hat', velocity: 0.2 },
      { beat: 3, sub: 2, instrument: 'hat', velocity: 0.18 },
    ],
    bass: [
      { beat: 0, sub: 0, tone: 'root', octave: 0, velocity: 0.82, lengthSubs: 4 },
      { beat: 2, sub: 0, tone: 'fifth', octave: 0, velocity: 0.74, lengthSubs: 4 },
    ],
    // 反拍（skank）：每个后半拍一次上扫，是 reggae 最标志性的吉他声部
    comp: [
      { beat: 0, sub: 2, velocity: 0.48, lengthSubs: 1, direction: 'up' },
      { beat: 1, sub: 2, velocity: 0.48, lengthSubs: 1, direction: 'up' },
      { beat: 2, sub: 2, velocity: 0.48, lengthSubs: 1, direction: 'up' },
      { beat: 3, sub: 2, velocity: 0.48, lengthSubs: 1, direction: 'up' },
    ],
  },
]

/** 找不到（老数据 / 手改 localStorage）时回退到第一项，而不是让伴奏静音。 */
export function getStylePattern(id: string | null | undefined): StylePattern {
  return STYLE_PATTERNS.find((p) => p.id === id) ?? STYLE_PATTERNS[0]
}

/** 该拍上的鼓点（拍号 > 4 时多出来的拍自然返回空） */
export function drumHitsAtBeat(style: StylePattern, beat: number): DrumHit[] {
  return style.drum.filter((h) => h.beat === beat)
}

/** 该拍上的贝斯音 */
export function bassHitsAtBeat(style: StylePattern, beat: number): BassHit[] {
  return style.bass.filter((h) => h.beat === beat)
}

/** 该拍上的和弦铺底 */
export function compHitsAtBeat(style: StylePattern, beat: number): CompHit[] {
  return style.comp.filter((h) => h.beat === beat)
}

/**
 * 一小节内某个 16 分位置相对拍点的时刻偏移（秒）。
 *
 * 摇摆风格里每拍的**后半拍**（sub 2）从 1/2 推迟到 2/3 —— 这就是「三连音感」的
 * 全部秘密，不需要改 hit 表。sub 1 / 3 在摇摆风格里不推荐使用（这里按直音处理）。
 */
export function hitOffsetSeconds(sub: number, beatDurationSec: number, swing: boolean): number {
  const s = Math.max(0, Math.min(3, Math.round(sub)))
  if (swing && s === 2) return beatDurationSec * (2 / 3)
  return beatDurationSec * (s / 4)
}

/**
 * 半速（half-time）伴奏的拍长倍率。
 *
 * 只缩放**伴奏内部**的拍时长（16 分偏移 + 贝斯音长），不动咔哒时钟与拍号循环：
 * 于是「伴奏 1 拍 = 节拍器 2 拍」，新手有两倍时间去换和弦，而可视化/咔哒仍按原 BPM 走。
 * 和弦推进本来就是答题驱动（不走节拍器），所以半速不会让伴奏与换和弦错拍。
 *
 * 🚨 必须是纯函数并集中在一处：调度器里若各自写 `bpm / 2`，改倍率时就会漏改
 * （音高偏移 / 音长 / 扫弦时值三处），出现「鼓慢了但贝斯还在原速」这类错拍。
 */
export function accompanimentBeatDuration(bpm: number, halfSpeed: boolean): number {
  const safeBpm = Number.isFinite(bpm) && bpm > 0 ? bpm : 80
  return (60 / safeBpm) * (halfSpeed ? 2 : 1)
}

/** 低音区基准：C2。贝斯音在此之上按根音 / 和弦音 / 八度叠加。 */
export const BASS_BASE_MIDI = 36

/**
 * 当前和弦 + hit 的 tone → MIDI 音高。
 * 三和弦没有七音时 `seventh` 回落成最后一个音（五度），避免整拍静音。
 */
export function bassMidiForChord(
  chord: { root: string; type: string },
  tone: BassTone,
  octave = 0,
  baseMidi = BASS_BASE_MIDI
): number | null {
  const rootPc = getNoteIndex(chord.root)
  if (rootPc < 0) return null
  const def = CHORD_TYPES.find((t) => t.name === normalizeChordType(chord.type))
  const intervals = def?.intervals ?? [0, 4, 7]
  const index = tone === 'root' ? 0 : tone === 'third' ? 1 : tone === 'fifth' ? 2 : 3
  const semitone = (intervals[index] ?? intervals[intervals.length - 1] ?? 0) % 12
  return baseMidi + rootPc + semitone + octave * 12
}

/** 和弦铺底的基准音区：C3。比贝斯高一个八度，两件乐器不会挤在同一个频段。 */
export const COMP_BASE_MIDI = 48

/**
 * 当前和弦 → 铺底用的 MIDI 音组。
 *
 * 三和弦补一个**高八度根音**（C3 E3 G3 C4）：只有 3 个音挤在同一八度时，
 * 听感就是「薄」。七和弦本来就 4 个音，直接用。
 *
 * 与 `bassMidiForChord` 同一套音程来源（`CHORD_TYPES.intervals`），所以换调 / 换和弦
 * / 手改和弦类型都不会出现「贝斯是 C、铺底却是 F」这种分叉。
 */
export function chordMidiNotes(
  chord: { root: string; type: string },
  baseMidi = COMP_BASE_MIDI,
  maxNotes = 4
): number[] {
  const rootPc = getNoteIndex(chord.root)
  if (rootPc < 0) return []
  const def = CHORD_TYPES.find((t) => t.name === normalizeChordType(chord.type))
  const intervals = def?.intervals ?? [0, 4, 7]
  const tones = intervals.slice(0, Math.max(1, maxNotes))
  if (tones.length < 2) return tones.map((semitone) => baseMidi + rootPc + semitone)
  // 音数不足时补高八度根音（三和弦 3 → 4），让和声有厚度
  const voiced = tones.length < maxNotes ? [...tones, 12] : tones
  return voiced.map((semitone) => baseMidi + rootPc + semitone)
}

/** 铺底可用的音高范围（MIDI）：低于 E2 会越过采样下限，高于 E6 太尖 */
const VOICING_LOW = 40
const VOICING_HIGH = 88

/** 一个和弦在三个八度内的全部候选音高（升序），供 voice leading 就近取用 */
function chordPitchCandidates(
  chord: { root: string; type: string },
  baseMidi: number,
  maxNotes: number
): number[] {
  const rootPc = getNoteIndex(chord.root)
  if (rootPc < 0) return []
  const def = CHORD_TYPES.find((t) => t.name === normalizeChordType(chord.type))
  const intervals = (def?.intervals ?? [0, 4, 7]).slice(0, Math.max(1, maxNotes))
  if (intervals.length < maxNotes) intervals.push(12)
  const out: number[] = []
  for (let octave = -1; octave <= 2; octave += 1) {
    for (const semitone of intervals) {
      const midi = baseMidi + rootPc + semitone + octave * 12
      if (midi >= VOICING_LOW && midi <= VOICING_HIGH) out.push(midi)
    }
  }
  return out.sort((a, b) => a - b)
}

/**
 * Voice leading（借鉴 Solo 3.0 的 `PlaybackVoicings` / `VoicingLeader`）：
 * 在当前和弦里选一组音，让每个声部都**尽量少移动**。
 *
 * 直接切和弦（如 C→F）时，四个音会整体跳 5 个半音，听感是「换了一块东西」；
 * 就近连接后每个声部通常只动 1–2 个半音，和声是「流过去」的 —— 这是编曲感的关键。
 *
 * 规则（够用且可预测）：
 * 1. 以 `prev` 的每个音为声部，在目标和弦的候选音高里找最近的、尚未被占用的音；
 * 2. 结果升序返回（低音在前）；
 * 3. 没有上一个和弦、或和弦非法时，退回 `chordMidiNotes`（首小节不受影响）。
 */
export function voiceLeadChordNotes(
  chord: { root: string; type: string },
  prev: readonly number[] | null | undefined,
  baseMidi = COMP_BASE_MIDI,
  maxNotes = 4
): number[] {
  const fallback = chordMidiNotes(chord, baseMidi, maxNotes)
  if (!prev || prev.length === 0) return fallback
  const candidates = chordPitchCandidates(chord, baseMidi, maxNotes)
  if (candidates.length === 0) return fallback

  const picked: number[] = []
  for (const voice of prev) {
    let best: number | null = null
    for (const candidate of candidates) {
      if (picked.includes(candidate)) continue
      if (best === null || Math.abs(candidate - voice) < Math.abs(best - voice)) best = candidate
    }
    if (best !== null) picked.push(best)
    if (picked.length >= maxNotes) break
  }
  // 声部数不足（理论上不会）时补齐，避免和弦少音
  for (const note of fallback) {
    if (picked.length >= maxNotes) break
    if (!picked.includes(note)) picked.push(note)
  }
  return picked.sort((a, b) => a - b)
}
