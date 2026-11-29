// Jam 曲库（#6）：内置的**原创和弦进行**。
//
// 设计口径：
//  ① 只存「级数」不存具体和弦 —— 换调、升降调都不需要改数据；
//  ② 风格沿用 #5 的鼓 + 贝斯 pattern 引擎（swing / bossa / rock），不做真实录音；
//  ③ 曲名与进行均为原创通用乐理写法，不复制参考站的曲名/音频。
//
// 🚨 `degrees` 的写法约定（解析在 `lib/jam-progression.ts`）：
//    · 大写 = 大三和弦，小写 = 小三和弦；
//    · 后缀：`7` / `maj7` / `m7` / `m7b5` / `dim` / `sus4` / `6` / `9` 等；
//    · 前缀：`b` 降半音（`bVII`），`#` 升半音（`#iv`）。
//  例如 `ii7–V7–Imaj7` 会被解析成 m7 → 7 → Maj7。
import type { AccompanimentStyleId } from '@/lib/style-patterns'

/** 曲库分类。`all` 只用于筛选侧栏，不是曲目自身的分类。 */
export type JamCategory = 'pop' | 'minor' | 'rockBlues' | 'seventh' | 'modal' | 'jazz' | 'latin'

export interface JamTrack {
  id: string
  title: string
  /** 英文别名（只用于搜索；中文界面显示 title） */
  titleEn: string
  /** 练习要点：告诉用户这一首该练什么 */
  focus: string
  /** 难度 1=入门 / 2=进阶 / 3=高手 */
  level: 1 | 2 | 3
  category: JamCategory
  /** 级数序列，见文件头的写法约定 */
  degrees: string[]
  style: AccompanimentStyleId
  bpm: number
  /** 默认主音（不带调式后缀），如 'C' / 'A' / 'B♭' */
  key: string
  /**
   * 调式：只影响**记谱升降号**（`D 小调` 的 bIII 要写 F 不写 E♯），
   * 不参与和弦性质判定（性质看级数大小写与后缀）。
   */
  mode: 'major' | 'minor'
  /** 每小节几拍（4 = 4/4，3 = 3/4） */
  beatsPerMeasure: number
  /** 每个和弦占几小节 */
  barsPerChord: number
}

export const JAM_CATEGORIES: readonly { id: 'all' | JamCategory; nameKey: string }[] = [
  { id: 'all', nameKey: 'jam_category_all' },
  { id: 'pop', nameKey: 'jam_category_pop' },
  { id: 'minor', nameKey: 'jam_category_minor' },
  { id: 'rockBlues', nameKey: 'jam_category_rock_blues' },
  { id: 'seventh', nameKey: 'jam_category_seventh' },
  { id: 'modal', nameKey: 'jam_category_modal' },
  { id: 'jazz', nameKey: 'jam_category_jazz' },
  { id: 'latin', nameKey: 'jam_category_latin' },
]

export const JAM_TRACKS: readonly JamTrack[] = [
  // ── 常用循环 ─────────────────────────────────────────────────────────────
  {
    id: 'beginner-first-loop',
    title: '新手第一首',
    titleEn: 'First Loop',
    focus: '最慢的入门循环：正拍轻鼓 + 根音铺底，先跟住拍子换和弦',
    level: 1,
    category: 'pop',
    degrees: ['I', 'IV', 'I', 'V'],
    style: 'simple',
    bpm: 72,
    key: 'C',
    mode: 'major',
    beatsPerMeasure: 4,
    barsPerChord: 1,
  },
  {
    id: 'pop-four-chords',
    title: '四和弦循环',
    titleEn: 'Four Chord Loop',
    focus: '最经典的 I–V–vi–IV，先把和弦切换练顺',
    level: 1,
    category: 'pop',
    degrees: ['I', 'V', 'vi', 'IV'],
    style: 'rock',
    bpm: 84,
    key: 'C',
    mode: 'major',
    beatsPerMeasure: 4,
    barsPerChord: 1,
  },
  {
    id: 'pop-anthem',
    title: '励志循环',
    titleEn: 'Anthem Loop',
    focus: 'vi 起手的情绪推进，练扫弦力度层次',
    level: 1,
    category: 'pop',
    degrees: ['vi', 'IV', 'I', 'V'],
    style: 'rock',
    bpm: 76,
    key: 'G',
    mode: 'major',
    beatsPerMeasure: 4,
    barsPerChord: 1,
  },
  {
    id: 'pop-fifties',
    title: '五十年代走向',
    titleEn: 'Fifties Changes',
    focus: 'I–vi–IV–V 复古循环，练快速转换',
    level: 2,
    category: 'pop',
    degrees: ['I', 'vi', 'IV', 'V'],
    style: 'rock',
    bpm: 132,
    key: 'F',
    mode: 'major',
    beatsPerMeasure: 4,
    barsPerChord: 1,
  },
  {
    id: 'pop-waltz',
    title: '慢华尔兹',
    titleEn: 'Slow Waltz',
    focus: '3/4 拍圆舞曲，练三拍子的重音',
    level: 2,
    category: 'pop',
    degrees: ['I', 'IV', 'V', 'I'],
    style: 'bossa',
    bpm: 96,
    key: 'D',
    mode: 'major',
    beatsPerMeasure: 3,
    barsPerChord: 1,
  },

  // ── 小调走向 ─────────────────────────────────────────────────────────────
  {
    id: 'minor-epic',
    title: '小调史诗',
    titleEn: 'Minor Epic',
    focus: 'i–VI–III–VII，熟悉小调色彩',
    level: 1,
    category: 'minor',
    degrees: ['i', 'VI', 'III', 'VII'],
    style: 'rock',
    bpm: 88,
    key: 'A',
    mode: 'minor',
    beatsPerMeasure: 4,
    barsPerChord: 1,
  },
  {
    id: 'minor-andalusian',
    title: '安达卢西亚下行',
    titleEn: 'Andalusian Walk',
    focus: 'i–VII–VI–V 下行，弗拉门戈味道',
    level: 2,
    category: 'minor',
    degrees: ['i', 'VII', 'VI', 'V'],
    style: 'rock',
    bpm: 100,
    key: 'E',
    mode: 'minor',
    beatsPerMeasure: 4,
    barsPerChord: 1,
  },
  {
    id: 'minor-ballad',
    title: '小调抒情',
    titleEn: 'Minor Ballad',
    focus: 'i–VI–iv–V，练柔和扫弦与延音',
    level: 1,
    category: 'minor',
    degrees: ['i', 'VI', 'iv', 'V'],
    style: 'bossa',
    bpm: 72,
    key: 'D',
    mode: 'minor',
    beatsPerMeasure: 4,
    barsPerChord: 1,
  },

  // ── 摇滚与蓝调 ───────────────────────────────────────────────────────────
  {
    id: 'rock-and-roll',
    title: '摇滚走向',
    titleEn: 'Rock and Roll',
    focus: 'I–IV–I–V，摇滚骨架',
    level: 1,
    category: 'rockBlues',
    degrees: ['I', 'IV', 'I', 'V'],
    style: 'rock',
    bpm: 140,
    key: 'A',
    mode: 'major',
    beatsPerMeasure: 4,
    barsPerChord: 1,
  },
  {
    id: 'blues-twelve-bar',
    title: '十二小节布鲁斯',
    titleEn: 'Twelve Bar Blues',
    focus: '标准 12 小节，练 blues 和弦与 shuffle 律动',
    level: 2,
    category: 'rockBlues',
    // 12 小节：I I I I | IV IV I I | V IV I I
    degrees: ['I7', 'I7', 'I7', 'I7', 'IV7', 'IV7', 'I7', 'I7', 'V7', 'IV7', 'I7', 'I7'],
    style: 'swing',
    bpm: 120,
    key: 'A',
    mode: 'major',
    beatsPerMeasure: 4,
    barsPerChord: 1,
  },
  {
    id: 'blues-minor',
    title: '小调布鲁斯',
    titleEn: 'Minor Blues',
    focus: 'i7–iv7–i7–V7，练小调 blues 的紧张感',
    level: 3,
    category: 'rockBlues',
    degrees: ['i7', 'iv7', 'i7', 'V7'],
    style: 'swing',
    bpm: 108,
    key: 'C',
    mode: 'minor',
    beatsPerMeasure: 4,
    barsPerChord: 1,
  },

  // ── 七和弦与加音 ─────────────────────────────────────────────────────────
  {
    id: 'seventh-jazz-cadence',
    title: '二五一',
    titleEn: 'Two Five One',
    focus: 'ii7–V7–Imaj7，爵士最核心的终止式',
    level: 3,
    category: 'seventh',
    degrees: ['ii7', 'V7', 'Imaj7'],
    style: 'swing',
    bpm: 120,
    key: 'C',
    mode: 'major',
    beatsPerMeasure: 4,
    barsPerChord: 1,
  },
  {
    id: 'seventh-turnaround',
    title: '长回旋',
    titleEn: 'Long Turnaround',
    focus: 'Imaj7–vi7–ii7–V7，练七和弦的连贯',
    level: 3,
    category: 'seventh',
    degrees: ['Imaj7', 'vi7', 'ii7', 'V7'],
    style: 'swing',
    bpm: 116,
    key: 'F',
    mode: 'major',
    beatsPerMeasure: 4,
    barsPerChord: 1,
  },
  {
    id: 'seventh-groove',
    title: '七和弦律动',
    titleEn: 'Seventh Groove',
    focus: 'I7–IV7 循环，练属七和弦的张力',
    level: 2,
    category: 'seventh',
    degrees: ['I7', 'IV7', 'I7', 'IV7'],
    style: 'bossa',
    bpm: 104,
    key: 'E',
    mode: 'major',
    beatsPerMeasure: 4,
    barsPerChord: 1,
  },

  // ── 调式与借用 ───────────────────────────────────────────────────────────
  {
    id: 'modal-mixolydian',
    title: '混合利底亚摇滚',
    titleEn: 'Mixolydian Rock',
    focus: 'I–bVII–IV，练降七级的大调色彩',
    level: 2,
    category: 'modal',
    degrees: ['I', 'bVII', 'IV', 'I'],
    style: 'rock',
    bpm: 112,
    key: 'C',
    mode: 'major',
    beatsPerMeasure: 4,
    barsPerChord: 1,
  },
  {
    id: 'modal-dorian',
    title: '多利亚持续',
    titleEn: 'Dorian Vamp',
    focus: 'i7–IV7，两小节换一次，留出即兴空间',
    level: 2,
    category: 'modal',
    degrees: ['i7', 'IV7'],
    style: 'bossa',
    bpm: 98,
    key: 'A',
    mode: 'minor',
    beatsPerMeasure: 4,
    barsPerChord: 2,
  },

  // ── 爵士连接 ─────────────────────────────────────────────────────────────
  {
    id: 'jazz-rhythm-changes',
    title: '节奏变化尾段',
    titleEn: 'Rhythm Changes Tail',
    focus: 'iii7–VI7–ii7–V7，快速爵士连接',
    level: 3,
    category: 'jazz',
    degrees: ['iii7', 'VI7', 'ii7', 'V7'],
    style: 'swing',
    bpm: 132,
    key: 'B♭',
    mode: 'major',
    beatsPerMeasure: 4,
    barsPerChord: 1,
  },
  {
    id: 'jazz-minor-two-five',
    title: '小调二五',
    titleEn: 'Minor Two Five',
    focus: 'iim7b5–V7–im7，练半减和弦',
    level: 3,
    category: 'jazz',
    degrees: ['iim7b5', 'V7', 'im7'],
    style: 'swing',
    bpm: 124,
    key: 'C',
    mode: 'minor',
    beatsPerMeasure: 4,
    barsPerChord: 1,
  },
  {
    // 3/4 的 ii–V–I（爵士华尔兹）：最后一个 Imaj7 拖两小节，留出即兴空间
    id: 'jazz-waltz-two-five',
    title: '爵士华尔兹二五',
    titleEn: 'Waltz Two Five',
    focus: '3/4 拍 ii–V–I，最后一小节留白',
    level: 3,
    category: 'jazz',
    degrees: ['iim7', 'V7', 'Imaj7', 'Imaj7'],
    style: 'jazz_waltz',
    bpm: 132,
    key: 'C',
    mode: 'major',
    beatsPerMeasure: 3,
    barsPerChord: 1,
  },

  // ── 布鲁斯 shuffle ───────────────────────────────────────────────────────
  {
    // 8 小节 shuffle（12 小节的压缩版，练 shuffle 律动比背 12 小节更省心）
    id: 'blues-shuffle-eight',
    title: '八小节 Shuffle',
    titleEn: 'Shuffle Eight',
    focus: '12 小节压缩版，练 shuffle 三连音感',
    level: 2,
    category: 'rockBlues',
    degrees: ['I7', 'IV7', 'I7', 'I7', 'IV7', 'IV7', 'I7', 'V7'],
    style: 'blues',
    bpm: 108,
    key: 'G',
    mode: 'major',
    beatsPerMeasure: 4,
    barsPerChord: 1,
  },

  // ── 拉丁 ─────────────────────────────────────────────────────────────────
  {
    id: 'latin-minor-vamp',
    title: '拉丁小调持续',
    titleEn: 'Latin Minor Vamp',
    focus: 'i7–IV7–i7–V7，练拉丁律动',
    level: 2,
    category: 'latin',
    degrees: ['i7', 'IV7', 'i7', 'V7'],
    style: 'latin',
    bpm: 100,
    key: 'A',
    mode: 'minor',
    beatsPerMeasure: 4,
    barsPerChord: 1,
  },

  // ── 放克 / 雷鬼（#6 新增伴奏风格）─────────────────────────────────────────
  {
    id: 'funk-groove',
    title: '放克律动',
    titleEn: 'Funk Groove',
    focus: 'I7–IV7 短循环，练 16 分切分与右手制音',
    level: 2,
    category: 'rockBlues',
    degrees: ['I7', 'IV7', 'I7', 'IV7'],
    style: 'funk',
    bpm: 104,
    key: 'E',
    mode: 'major',
    beatsPerMeasure: 4,
    barsPerChord: 1,
  },
  {
    id: 'reggae-one-drop',
    title: '雷鬼 One Drop',
    titleEn: 'Reggae One Drop',
    focus: 'i–VII–III 小调循环，练反拍 skank 与 2、4 拍重音',
    level: 2,
    category: 'latin',
    degrees: ['i', 'VII', 'III', 'VII'],
    style: 'reggae',
    bpm: 84,
    key: 'A',
    mode: 'minor',
    beatsPerMeasure: 4,
    barsPerChord: 1,
  },
]

/** 按 id 取曲目；手改 localStorage / 老数据找不到时返回 null（调用方决定兜底）。 */
export function getJamTrack(id: string | null | undefined): JamTrack | null {
  return JAM_TRACKS.find((track) => track.id === id) ?? null
}
