import { create } from 'zustand'
import { persist, createJSONStorage } from 'zustand/middleware'
import { VERSION } from './version'
import { InstrumentType } from './practice-suggestions'
import { CustomSong } from './custom-song-editor'
import { logger } from './logger'
import type { PianoKeyboardStyle } from './piano-keyboard-style'
import { isAccompanimentStyleId, type AccompanimentStyleId } from './style-patterns'
import type { PitchDiagnostics } from './pitch-diagnostics'

/**
 * 给底层 Storage 包一层 300ms 写入合并（debounce）。
 *
 * 导出仅为可测（零行为变化）：它是 `persist` 的实际落盘通道，
 * 「写太频」与「写丢失」两类问题都藏在这里，而通过 zustand 内部 `persist.getOptions()`
 * 去够 storage 在 vitest 下取不到，所以直接导出这个纯函数用假 Storage 单测。
 *
 * ⚠️ 已知语义（测试已钉住，改动前先想清楚）：
 *  - 单槽合并：只保留**最后一次**待写值，同一窗口内先写的会被丢弃（当前只有一个 key，无影响）；
 *  - 定时器句柄在闭包里，模块级单例 —— 因此整个应用共享一条 300ms 队列；
 *  - **没有 beforeunload / visibilitychange 兜底冲刷**：页面在写入后 300ms 内被关闭
 *    （或刷新）时，最后一次设置变更会丢。见 __tests__/store-persist.test.ts 的说明。
 */
export function debounceStorage(storage: Storage): Storage {
  let timer: ReturnType<typeof setTimeout> | null = null
  let pendingData: string | null = null
  let pendingKey: string | null = null

  return {
    getItem: storage.getItem.bind(storage),
    setItem: (key: string, value: string) => {
      pendingKey = key
      pendingData = value
      if (timer) clearTimeout(timer)
      timer = setTimeout(() => {
        if (pendingKey && pendingData) {
          storage.setItem(pendingKey, pendingData)
          pendingKey = null
          pendingData = null
        }
        timer = null
      }, 300)
    },
    removeItem: storage.removeItem.bind(storage),
    get length() { return storage.length },
    clear: storage.clear.bind(storage),
    key: storage.key.bind(storage),
  }
}

// 练习类型
export type PracticeType = 'pitch_finding' | 'interval' | 'scale' | 'chord' | 'chord_progression'

// 音频设置
export interface AudioSettings {
  micEnabled: boolean
  inputGain: number
  confidenceThreshold: number
  sensitivity: number
  useAudioWorklet: boolean
  selectedAudioDevice: string
  pitchAlgorithm: 'standard' | 'solo'  // 音高识别算法：standard=标准YIN, solo=SOLO FFT加速版
  // Windows 版本专用设置
  bufferSize?: number  // 缓冲区大小 (256, 512, 1024, 2048, 4096)
  sampleRate?: number  // 采样率 (44100, 48000, 96000, 192000)
  noiseSuppression?: number  // 噪音抑制级别 (0-100)
  enableHighPass?: boolean  // 高通滤波
  enableLowPass?: boolean  // 低通滤波
  enableNotch50?: boolean  // 50Hz 陷波
  enableNotch60?: boolean  // 60Hz 陷波
  // 桌面端音频后端（默认 wasapi_shared；独占/ASIO 不可用时会回退）
  audioBackend?: 'wasapi_shared' | 'wasapi_exclusive' | 'asio'
  /**
   * 练习回放（借鉴 Solo 3.0 Audio Playback）：出题时播一次语境音
   * —— 音程题播根音、和弦题播 voicing、音阶题播根音+五度。
   *
   * 默认 **关闭**：外放的声音会被麦克风拾到，开启后不戴耳机就会误判。
   * 存储为偏好（下次启动沿用），UI 需明确提示戴耳机。
   */
  practicePlayback: boolean
  /**
   * 回放音量（0~1，默认 0.5）。回放是「语境参考」，独立于节拍器/伴奏的音量。
   */
  practicePlaybackVolume: number
  /**
   * 回放输出设备 id（`''` = 系统默认）。
   * 只在支持 `AudioContext.setSinkId` 的环境生效（Chrome 110+ / 部分 WebView）。
   */
  practicePlaybackOutputId: string
  /**
   * 用户主动校准出的环境噪声底（RMS，见 lib/noise-calibration.ts）。
   * `undefined` = 从未校准过，worklet 用它内置的默认值 0.0005。
   *
   * 注意它是**测量值而不是偏好**：`resetSettings` 会随 audio slice 一起清掉
   * （与其余音频设置同语义）。清掉只是回到「自动跟踪」状态，不影响可用性。
   */
  noiseFloor?: number
  /**
   * 用户**主动**把「音频输入」关掉的标记（桌面端默认开的反例证据）。
   *
   * 为什么要单独一个字段：产品语义是「桌面端**默认开**，不需要每次开启；
   * 关闭才需要记住」（2026-10-02 用户确认「跨会话记住」）。但 `micEnabled`
   * 的默认值是 false —— 它无法区分「用户主动关了」和「从没碰过开关」。
   * 只看 micEnabled 的话，默认开没法实现（会把「没碰过」误判成「想关」）。
   *
   * 读写约定：只经 `setMicUserPreference(enabled)` 写入（`micEnabled=enabled`
   * 与 `micUserDisabled=!enabled` 同步落盘）；`setMicEnabled` 不动它（仅用于
   * 启动恢复时把 UI 对齐成默认开，语义上不是用户选择）。
   * Web 路径不读它（浏览器需要用户手势授权，不存在默认开）。
   */
  micUserDisabled?: boolean
}

export type FullscreenModeType = 'windowed' | 'fullscreen'

export interface AudioDeviceState {
  devices: MediaDeviceInfo[]
  initializing: boolean
  error: string | null
}

// Focus模式设置
export interface FocusModeSettings {
  enabled: boolean
  enableWakeLock: boolean
  enableFullscreen: boolean
  fullscreenMode: FullscreenModeType  // 全屏模式：窗口全屏 或 真全屏
  showTimer: boolean
  showProgress: boolean
  dimBackground: boolean
  hideDistractions: boolean
  targetDuration: number
}

export type ThemeMode =
  | 'dark'
  | 'light'
  | 'forest-dark'
  | 'forest-light'
  | 'ocean-dark'
  | 'ocean-light'
  | 'sunset-dark'
  | 'sunset-light'
  | 'monochrome-dark'
  | 'monochrome-light'
  | 'rose-dark'
  | 'rose-light'
  | 'midnight-dark'
  | 'midnight-light'
  | 'sand-dark'
  | 'sand-light'
  | 'celadon-dark'
  | 'celadon-light'
  | 'lavender-dark'
  | 'lavender-light'
  | 'carbon-dark'
  | 'carbon-light'
  | 'ecom-dark'
  | 'ecom-light'

// 主题风格（不含明暗）
export type ThemeStyle = 'classic' | 'forest' | 'ocean' | 'sunset' | 'monochrome' | 'rose' | 'midnight' | 'sand' | 'celadon' | 'lavender' | 'carbon' | 'ecom'
// 明暗模式
export type ThemeBrightness = 'dark' | 'light'

// 从 ThemeMode 拆解出风格与明暗
export const parseTheme = (theme: ThemeMode): { style: ThemeStyle; brightness: ThemeBrightness } => {
  const brightness: ThemeBrightness = theme === 'light' || theme.endsWith('-light') ? 'light' : 'dark'
  if (theme.startsWith('forest')) return { style: 'forest', brightness }
  if (theme.startsWith('ocean')) return { style: 'ocean', brightness }
  if (theme.startsWith('sunset')) return { style: 'sunset', brightness }
  if (theme.startsWith('monochrome')) return { style: 'monochrome', brightness }
  if (theme.startsWith('rose')) return { style: 'rose', brightness }
  if (theme.startsWith('midnight')) return { style: 'midnight', brightness }
  if (theme.startsWith('sand')) return { style: 'sand', brightness }
  if (theme.startsWith('celadon')) return { style: 'celadon', brightness }
  if (theme.startsWith('lavender')) return { style: 'lavender', brightness }
  if (theme.startsWith('carbon')) return { style: 'carbon', brightness }
  // 「墨绿工作台」：对齐 ECOM OS 经营工作台（深墨绿侧栏 + 薄荷主色 + 白卡发丝线）
  if (theme.startsWith('ecom')) return { style: 'ecom', brightness }
  return { style: 'classic', brightness }
}

// 由风格 + 明暗组合成 ThemeMode
export const composeTheme = (style: ThemeStyle, brightness: ThemeBrightness): ThemeMode => {
  if (style === 'classic') return brightness
  return `${style}-${brightness}` as ThemeMode
}

// 判断 ThemeMode 是否为浅色（用于 sonner 等组件主题适配）
export const isLightTheme = (theme: ThemeMode): boolean => {
  return theme === 'light' || theme.endsWith('-light')
}
export type ChordScaleDisplayMode = 'chinese' | 'english' | 'english_short' | 'jazz'
export type NoteAccidentalDisplay = 'sharp' | 'flat' | 'mixed'
/** 指板显示方案：classic = 经典实心色块；guitarrun = GuitarRun 风格圆点霓虹皮肤 */
export type FretboardStyle = 'classic' | 'guitarrun' | 'trainer'

export interface UserSettings {
  instrument: InstrumentType
  /**
   * 每把乐器的**自定义调弦**（每根弦的 MIDI 音高，顺序与 `tuning` 一致：高音弦 → 低音弦）。
   * 缺省 = 用预设。
   *
   * 调弦决定「最低空弦」⇒ 音高检测下限、YIN 门限、分析窗全由它推导
   * （见 `resolveInstrumentConfig` 与 `detectFloorForLowestHz`）。非标准调弦
   * （Drop D / Open G / 降半音 / 每根弦单独调）都走这里，否则检测参数会按预设算错。
   */
  stringMidiOverrides?: Record<string, number[]>
  language: 'zh-CN' | 'en'
  theme: ThemeMode
  chordScaleDisplay: ChordScaleDisplayMode
  noteAccidentalDisplay: NoteAccidentalDisplay
  showPracticeSuggestion: boolean
  fretboardStyle: FretboardStyle
  /** 钢琴键盘样式：classic = 整键底色高亮；musmath = 键面留白 + 音级色标 */
  pianoKeyboardStyle: PianoKeyboardStyle
  /**
   * AGC（自动增益控制）—— **仅桌面版**，Web 侧的检测链没有实现。
   *
   * 默认 true，与 Rust 侧 AudioPipeline::new() 的 agc_enabled: true 保持一致
   * （两处默认值必须同源，否则首次启动 UI 与后端就打架）。
   *
   * 为什么要有开关：detect_pitch 的注释写明「先 noise gate 再 AGC，避免 AGC 先把噪声
   * 放大到 0.15 RMS」—— 安静环境下 AGC 会持续抬底噪，有些用户宁可关掉换取更稳的起音判定。
   * 此前 Rust 默认开着、前端**没有任何入口**（set_agc_enabled 桥接函数零调用），
   * 用户既不知道也关不掉。
   */
  agcEnabled: boolean
  /**
   * 是否在练习中（普通模式与全屏模式）显示「正确率统计」徽章。
   *
   * 默认 false（不显示）。用户可在「设置 → 显示与外观」里打开。
   * 显示源：components/practice-status.tsx 的 PracticeScoreBadge，
   * 调用方（app-header / fullscreen-overlay）用本开关做门控。
   */
  showAccuracy: boolean
  /**
   * 是否在练习中（普通模式与全屏模式）显示「倒计时」徽章。
   *
   * 默认 false（不显示）。用户可在「设置 → 显示与外观」里打开。
   * 显示源：components/practice-status.tsx 的 PracticeTimerBadge，
   * 调用方（app-header / fullscreen-overlay）用本开关做门控。
   */
  showTimer: boolean
  /**
   * 练习进行中切换页面（侧栏 / 底部导航）前是否弹出确认。
   *
   * 默认 true：练习中切页面会先问一句 —— 切换会 `resetPractice()`，分数与本轮题目一起清零，
   * 而移动端底部导航很容易误触。判据见 `lib/tab-switch-guard.ts`。
   */
  confirmTabSwitchWhilePlaying: boolean
}

// Premium功能状态
export interface PremiumFeatures {
  customChordProgressions: boolean
  customTunings: boolean
  advancedLevels: boolean
}

// 收藏状态
export interface FavoritesState {
  levelFavorites: string[]
  songFavorites: string[]
}

// 练习设置
export interface PracticeSettings {
  practiceTime: number
  /** 找音练习时长（分钟）。以前只活在页面本地 state 里 ⇒ 刷新就回默认（审计 B6） */
  pitchFindingTime: number
  fretCount: number
  cooldownEnabled: boolean
  cooldownDuration: number
  referenceFrequency: number
  // 限制练习（Limitation Exercises）
  fretZoneEnabled: boolean  // 5品区限制开关
  fretZoneStart: number  // 5品区起点品数（0-based）
  fretZoneSize: number  // 5品区宽度（默认5）
  fretZoneRandom: boolean  // 每题随机把位：每道新题在允许范围内随机挑一个同宽度的把位窗口
  octaveShiftEnabled: boolean  // 八度切换开关
  octaveShiftMode: 'up' | 'down' | 'random'  // 八度方向
  weaknessWeightedEnabled: boolean  // 弱点加权出题开关
}

// 节拍器 BPM 合法区间。
// 🚨 这是**唯一真相源**：UI 滑块（components/settings-metronome-section.tsx）、
// store setter、设置导入、持久化迁移四处都必须引用它。
// 为什么必须是硬边界：声音路径是 `60000 / bpm` 直接喂 `setInterval`
//（app/page.tsx）。`bpm = 0` ⇒ Infinity、`bpm < 0` ⇒ 负间隔、`bpm = NaN` ⇒ NaN，
// 三者都会让 setInterval 退化成 **~1ms** 的高频循环（实测 0.93–1.10ms），
// 每毫秒 `createOscillator` ⇒ 音频线程过载/界面卡死/爆音，
// 而可视化组件自带 `bpm <= 0` 守卫不动 ⇒ 声音与画面行为互相矛盾。
export const METRONOME_BPM_MIN = 40
export const METRONOME_BPM_MAX = 240
const METRONOME_BPM_DEFAULT = 80

/**
 * 把任意输入夹到合法 BPM 区间。非有限值（NaN / Infinity / 非数字）回落默认值。
 * 见上方常量注释：这不是「防手滑」，而是防 `setInterval` 退化成 ~1ms 忙循环。
 */
export function clampMetronomeBpm(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return METRONOME_BPM_DEFAULT
  return Math.min(METRONOME_BPM_MAX, Math.max(METRONOME_BPM_MIN, value))
}

/**
 * 可选拍号（每小节拍数）。**唯一真相源**：设置面板的下拉项、store 的校验
 * （`clampMetronomeBeats`）、持久化迁移三处都引用它。
 *
 * 为什么是个白名单而不是区间：拍号是「离散的乐理选择」（2/4、3/4、4/4、6/8），
 * 不是可插值的量。用区间会让持久化里出现 5 这种没人选过的值，
 * 而 UI 下拉里没有对应项 ⇒ Radix Select 显示空白（scale-controls 踩过同一个坑）。
 */
export const METRONOME_BEATS_OPTIONS = [2, 3, 4, 6] as const
export const METRONOME_BEATS_DEFAULT = 4

/**
 * 把任意输入收敛到合法拍号。非白名单值（含 0 / 负数 / NaN / 小数）回落默认 4。
 * 🚨 这不是防手滑：`x % 0` 是 `NaN`，会让可视化的圆点计数变 NaN（渲染出 "NaN" 且永不命中）；
 * 负数拍号则会让小节位置算成负下标。见 `components/metronome-visualizer.tsx` 的 `safeBeats`。
 */
export function clampMetronomeBeats(value: unknown): number {
  return typeof value === 'number' && (METRONOME_BEATS_OPTIONS as readonly number[]).includes(value)
    ? value
    : METRONOME_BEATS_DEFAULT
}

// 节拍器音量（0..100，百分比）。**唯一真相源**：设置滑块与调度器增益都引用它。
export const METRONOME_VOLUME_MIN = 0
export const METRONOME_VOLUME_MAX = 100
const METRONOME_VOLUME_DEFAULT = 70

/** 把任意输入夹到 0..100；非有限值回落默认音量。 */
export function clampMetronomeVolume(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return METRONOME_VOLUME_DEFAULT
  return Math.min(METRONOME_VOLUME_MAX, Math.max(METRONOME_VOLUME_MIN, Math.round(value)))
}

// 伴奏音量（0..100，百分比）。与节拍器音量互相独立：鼓/贝斯很响时可以单独压低。
export const ACCOMPANIMENT_VOLUME_DEFAULT = 60
/**
 * 默认「简易」风格：新手一进和弦转换页就有能跟上的伴奏，而不是一上来被 swing 的
 * 密集 ride 淹没。老存档已有的合法风格不覆盖（见 migrate/merge）。
 */
export const ACCOMPANIMENT_STYLE_DEFAULT: AccompanimentStyleId = 'simple'

/** 把任意输入夹到 0..100；非有限值回落默认伴奏音量。 */
export function clampAccompanimentVolume(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return ACCOMPANIMENT_VOLUME_DEFAULT
  return Math.min(METRONOME_VOLUME_MAX, Math.max(METRONOME_VOLUME_MIN, Math.round(value)))
}

/** 回放音量的新手默认：回放是语境参考，不该盖过用户自己的琴声 */
export const PRACTICE_PLAYBACK_VOLUME_DEFAULT = 0.5

/** 把任意输入夹到 0..1；非有限值回落默认回放音量。 */
export function clampPracticePlaybackVolume(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return PRACTICE_PLAYBACK_VOLUME_DEFAULT
  return Math.min(1, Math.max(0, value))
}

/**
 * 练习/音频数值的**唯一**收敛入口（导入设置、持久化 merge、setter 共用）。
 *
 * 为什么需要：`hooks/use-settings-io.ts` 的导入只校验「有限数」，手改 JSON 可以写进
 * `fretCount: 0`（指板没品）、`practiceTime: -60`（永不倒计时）、`inputGain: 1000`，
 * 而且会随 persist 长期保留（审计 B4）。这里只挡「明显非法」，不收紧 UI 已有的合法范围。
 */
export function clampPracticeTime(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return 300
  // 0 = 不限时（app-header 的计时显示按这个约定隐藏），所以下限必须是 0。
  return Math.min(3600, Math.max(0, Math.round(value)))
}

/** 找音练习时长（分钟）：与 practice-mode-controls 的选项一致（1..60）。 */
export function clampPracticeMinutes(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return 5
  return Math.min(60, Math.max(1, Math.round(value)))
}

export function clampFretCount(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return 15
  return Math.min(24, Math.max(1, Math.round(value)))
}

export function clampCooldownDuration(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return 1000
  return Math.min(60000, Math.max(0, Math.round(value)))
}

export function clampInputGain(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return 1
  return Math.min(10, Math.max(0, value))
}

export function clampConfidenceThreshold(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return 0.8
  return Math.min(0.99, Math.max(0.05, value))
}

export function clampSensitivity(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return 0.5
  return Math.min(1, Math.max(0.01, value))
}

// 节拍器设置
export interface MetronomeSettings {
  enabled: boolean
  bpm: number
  /** 拍号：每小节几拍（决定重音位置与可视化圆点数） */
  beatsPerMeasure: number
  sound: boolean
  flash: boolean
  visualize?: boolean
  /** 节拍器**独立**音量（0..100），与其它反馈音互不影响 */
  volume: number
  /** 开始练习前先数一小节预备拍（拍号决定拍数） */
  countIn: boolean
  /**
   * 风格伴奏（#5）：鼓 + 贝斯。
   * 放在 metronome 切片里是因为它与节拍器**共用同一个音频时钟**
   * （`hooks/use-metronome-scheduler.ts` 的 lookahead），没有独立的调度器。
   */
  accompanimentEnabled: boolean
  accompanimentStyle: AccompanimentStyleId
  /** 伴奏独立音量（0..100），与节拍器音量互不影响 */
  accompanimentVolume: number
  /** 半速：伴奏拍长翻倍（= 2 个咔哒拍），咔哒/可视化不变。新手档默认开。 */
  accompanimentHalfSpeed: boolean
}

// 反馈音设置
export interface FeedbackSoundSettings {
  enabled: boolean
  correctSound: boolean
  wrongSound: boolean
}

// 和弦符号显示设置
export interface ChordSymbolSettings {
  minorSymbol: 'm' | '-' | 'min'  // 小调和弦符号
  minor7flat5Symbol: 'm7b5' | 'ø7' | 'half-dim'  // 半减七和弦符号
  dominant7flat9Symbol: '7b9' | '7♭9' | '7-9'  // 属七降九和弦符号
  useUnicode: boolean  // 使用 Unicode 符号 (♯, ♭, Δ, ø, °)
  useJazzNotation: boolean  // 使用爵士乐记谱法
  // 七降九音阶选择（SevenFlatNineScaleChoice）—— 7b9 和弦对应的音阶
  sevenFlatNineScaleChoice: 'altered' | 'diminishedWholeHalf' | 'diminishedHalfWhole'
  /**
   * 大七和弦的书写偏好：`maj7`（默认，如 Cmaj7）或 `delta`（如 CΔ7）。
   *
   * 只在非中文显示模式下生效 —— 中文模式是「大七和弦」这样的术语，没有符号可换。
   * 应用点是 `lib/page-theory-functions.ts` 的 `getChordDisplayName`（唯一出口）。
   * 老存档没有这个字段 ⇒ 运行时按 `'maj7'` 处理（见 getChordDisplayName 的默认分支）。
   */
  majorSeventhSymbol: 'maj7' | 'delta'
}

// 音程练习设置
export interface IntervalPracticeSettings {
  selectedIntervals: number[]
  rootMode: 'fixed' | 'random'
  rootNote: string
  findRootFirst: boolean
  addRootBack: boolean
  direction: 'up' | 'down' | 'random' | 'either'
  randomizeOrder: boolean
  practiceDuration: number
  /** ⚠️ 已弃用：辅助开关不再持久化（页面不再写回、hook 初值恒 false）。
   * 字段保留只为兼容 persist 的旧数据，**不要**再拿它当初值。 */
  showFretboard: boolean
  fretboardDuration: number
  autoAdvance: boolean
}

// 和弦进行练习设置
export interface ChordProgressionSettings {
  selectedSongId: string
  selectedLevelId: string
  progressionKey: string
  playOrder: 'asc' | 'desc' | 'random'
  shouldRepeat: boolean
  shouldVoiceLead: boolean
  randomizeKeyOnRepeat: boolean
  /** ⚠️ 已弃用（同 `IntervalPracticeSettings.showFretboard`）：
   * 三个辅助显隐开关都不再持久化，字段保留仅为兼容旧 persist 数据。 */
  showFretboard: boolean
  showKeyboard: boolean
  showStructure: boolean
  songSortOption: 'titleAsc' | 'titleDesc' | 'styleAsc' | 'styleDesc'
}

// 音阶练习设置
export interface ScalePracticeSettings {
  scaleKey: string
  isScaleKeyRandom: boolean
  selectedScaleCategory: string
  selectedScales: string[]
  scaleDirection: 'up' | 'down' | 'up_down' | 'random'
  scaleRootMovement: 'static' | 'random' | 'upSemiTone' | 'downSemiTone' | 'circleOfFifths' | 'circleOfFourths'
  scalePracticeSequence: string
  /** 多音阶池的抽取方式：random = 等概率；sequential = 按选择顺序轮换 */
  scalePickerMode: 'random' | 'sequential'
}

/**
 * 音阶练习配置的默认值（唯一真相源）。
 *
 * `use-scale-exercise` 从 store 的这个切片取初值并在改动时写回（审计 B6），
 * 所以测试若要隔离，`beforeEach` 里 `setState({ scalePractice: {...DEFAULT_SCALE_PRACTICE} })` 即可。
 */
export const DEFAULT_SCALE_PRACTICE: ScalePracticeSettings = {
  scaleKey: 'C',
  isScaleKeyRandom: false,
  selectedScaleCategory: 'pentatonic',
  selectedScales: ['minor_pentatonic'],
  scaleDirection: 'up',
  scaleRootMovement: 'static',
  scalePracticeSequence: '1to1',
  scalePickerMode: 'random',
}

// 应用状态
export interface AppState {
  // UI 状态
  activeTab: string
  sidebarCollapsed: boolean
  settingsOpen: boolean
  isFullscreen: boolean
  displayScale: number
  
  // 练习状态
  isPlaying: boolean
  score: { correct: number; total: number }
  
  // 音频状态
  audio: AudioSettings
  audioDevice: AudioDeviceState
  detectedPitch: string | null
  detectedCents: number | null
  /**
   * 当前输入电平（原始 RMS，0~1）。仅用于设置页的电平条，**不进持久化**
   * （storePartialize 不含它）—— 它是运行时读数，落盘只会在下次启动时误导用户。
   */
  inputLevel: number
  /**
   * 音高检测诊断读数（分析窗 / 门限 / CMND / 稳定度），由 worklet 的 debug 消息驱动
   * （约 2Hz）。null = 还没收到过（未开麦 / 桌面端 —— 桌面路径不发 debug 消息）。
   * 同样不进持久化。
   */
  pitchDiagnostics: PitchDiagnostics | null
  
  // 练习设置
  practice: PracticeSettings
  
  // 节拍器
  metronome: MetronomeSettings
  
  // 反馈音
  feedbackSound: FeedbackSoundSettings
  
  // 和弦符号显示
  chordSymbols: ChordSymbolSettings
  
  // 音阶练习设置
  scalePractice: ScalePracticeSettings
  
  // 音程练习设置
  intervalPractice: IntervalPracticeSettings
  
  // 和弦进行练习设置
  chordProgression: ChordProgressionSettings
  
  // Focus模式
  focusMode: FocusModeSettings
  
  // 用户设置
  user: UserSettings
  
  // Premium功能
  premium: PremiumFeatures
  
  // 自定义歌曲
  customSongs: CustomSong[]
  
  // 收藏
  favorites: FavoritesState
  
  // 当前练习建议
  currentPracticeSuggestion: string | null

  // 版本号
  version: string
}

// 操作
export interface AppActions {
  // UI 操作
  setActiveTab: (tab: string) => void
  toggleSidebar: () => void
  setSettingsOpen: (open: boolean) => void
  toggleFullscreen: () => void
  setFullscreen: (fullscreen: boolean) => void
  setDisplayScale: (scale: number) => void
  
  // 练习操作
  setIsPlaying: (playing: boolean) => void
  setScore: (score: { correct: number; total: number } | ((prev: { correct: number; total: number }) => { correct: number; total: number })) => void
  incrementScore: (correct: boolean) => void
  resetScore: () => void
  
  // 音频操作
  setMicEnabled: (enabled: boolean) => void
  /**
   * 用户**显式**开/关「音频输入」（设置页开关、M 快捷键）。与 `setMicEnabled` 的区别：
   * 本 action 同步落 `micUserDisabled=!enabled` —— 这是「用户偏好」，桌面端启动恢复
   * 靠它区分「主动关了」（记住关）与「从没碰过」（默认开）。
   */
  setMicUserPreference: (enabled: boolean) => void
  setInputGain: (gain: number) => void
  setConfidenceThreshold: (threshold: number) => void
  setSensitivity: (sensitivity: number) => void
  setUseAudioWorklet: (use: boolean) => void
  setSelectedAudioDevice: (deviceId: string) => void
  setPitchAlgorithm: (algorithm: 'standard' | 'solo') => void
  // Windows 版本音频设置操作
  setBufferSize: (size: number) => void
  setSampleRate: (rate: number) => void
  setNoiseSuppression: (level: number) => void
  setEnableHighPass: (enabled: boolean) => void
  setEnableLowPass: (enabled: boolean) => void
  setEnableNotch50: (enabled: boolean) => void
  setEnableNotch60: (enabled: boolean) => void
  setDetectedPitch: (pitch: string | null) => void
  setDetectedCents: (cents: number | null) => void
  /** 运行时输入电平（原始 RMS），供设置页电平条消费 */
  setInputLevel: (level: number) => void
  /** 写入音高检测诊断读数；传 null 清空 */
  setPitchDiagnostics: (diagnostics: PitchDiagnostics | null) => void
  
  // 音频设备操作
  setAudioDevices: (devices: MediaDeviceInfo[]) => void
  setAudioInitializing: (initializing: boolean) => void
  setAudioError: (error: string | null) => void
  setAudioBackend: (backend: 'wasapi_shared' | 'wasapi_exclusive' | 'asio') => void
  /** 写入校准出的环境噪声底；传 null 清除（回到 worklet 内置默认） */
  setNoiseFloor: (floor: number | null) => void
  
  // 练习设置操作
  setPracticeTime: (time: number) => void
  setFretCount: (count: number) => void
  /** 找音练习时长（分钟，1..60） */
  setPitchFindingTime: (minutes: number) => void
  setCooldownEnabled: (enabled: boolean) => void
  setCooldownDuration: (duration: number) => void
  setReferenceFrequency: (freq: number) => void
  // 限制练习操作
  setFretZoneEnabled: (enabled: boolean) => void
  setFretZoneStart: (start: number) => void
  setFretZoneSize: (size: number) => void
  setFretZoneRandom: (random: boolean) => void
  setOctaveShiftEnabled: (enabled: boolean) => void
  setOctaveShiftMode: (mode: 'up' | 'down' | 'random') => void
  setWeaknessWeightedEnabled: (enabled: boolean) => void
  
  // 节拍器操作
  setMetronomeEnabled: (enabled: boolean) => void
  setMetronomeBpm: (bpm: number) => void
  setMetronomeBeatsPerMeasure: (beatsPerMeasure: number) => void
  setMetronomeSound: (sound: boolean) => void
  setMetronomeFlash: (flash: boolean) => void
  setMetronomeVisualize: (visualize: boolean) => void
  setMetronomeVolume: (volume: number) => void
  setMetronomeCountIn: (countIn: boolean) => void
  // 伴奏（#5）：与节拍器共用时钟，设置也放在同一切片
  setAccompanimentEnabled: (enabled: boolean) => void
  setAccompanimentStyle: (style: AccompanimentStyleId) => void
  setAccompanimentVolume: (volume: number) => void
  setAccompanimentHalfSpeed: (halfSpeed: boolean) => void
  setMetronomeSettings: (settings: Partial<MetronomeSettings>) => void
  /** 练习回放开关（出题时播根音/voicing；开启前提醒用户戴耳机） */
  setPracticePlayback: (enabled: boolean) => void
  /** 回放音量（0~1） */
  setPracticePlaybackVolume: (volume: number) => void
  /** 回放输出设备（'' = 系统默认；不支持 setSinkId 的环境不生效） */
  setPracticePlaybackOutputId: (deviceId: string) => void
  
  // 反馈音操作
  setFeedbackSoundEnabled: (enabled: boolean) => void
  setCorrectSoundEnabled: (enabled: boolean) => void
  setWrongSoundEnabled: (enabled: boolean) => void
  
  // 和弦符号设置操作
  setChordSymbolSettings: (settings: Partial<ChordSymbolSettings>) => void
  
  // 音阶练习设置操作
  setScalePracticeSettings: (settings: Partial<ScalePracticeSettings>) => void
  
  // 音程练习设置操作
  setIntervalPracticeSettings: (settings: Partial<IntervalPracticeSettings>) => void
  
  // 和弦进行练习设置操作
  setChordProgressionSettings: (settings: Partial<ChordProgressionSettings>) => void
  
  // Focus模式操作
  setFocusModeEnabled: (enabled: boolean) => void
  setFocusModeSettings: (settings: Partial<FocusModeSettings>) => void
  setFullscreenMode: (mode: FullscreenModeType) => void
  
  // 用户设置操作
  setInstrument: (instrument: InstrumentType) => void
  /** 写入/清除某把乐器的自定义调弦（每根弦 MIDI，高→低）；传 null 表示恢复预设 */
  setTuningOverride: (instrument: string, stringMidis: number[] | null) => void
  setLanguage: (language: 'zh-CN' | 'en') => void
  setTheme: (theme: ThemeMode) => void
  setChordScaleDisplay: (display: ChordScaleDisplayMode) => void
  setNoteAccidentalDisplay: (display: NoteAccidentalDisplay) => void
  setFretboardStyle: (style: FretboardStyle) => void
  setPianoKeyboardStyle: (style: PianoKeyboardStyle) => void
  /** AGC 开关（仅桌面版生效；页面负责同步到 native-audio.setAgcEnabled） */
  setAgcEnabled: (enabled: boolean) => void
  setShowPracticeSuggestion: (show: boolean) => void
  setCurrentPracticeSuggestion: (suggestion: string | null) => void
  /** 显示/隐藏「正确率统计」徽章（设置 → 显示与外观） */
  setShowAccuracy: (show: boolean) => void
  /** 显示/隐藏「倒计时」徽章（设置 → 显示与外观） */
  setShowTimer: (show: boolean) => void
  /** 练习中切换页面前是否确认（默认 true） */
  setConfirmTabSwitchWhilePlaying: (confirm: boolean) => void
  
  // Premium操作
  setPremiumFeature: (feature: keyof PremiumFeatures, enabled: boolean) => void
  
  // 自定义歌曲操作
  addCustomSong: (song: CustomSong) => void
  updateCustomSong: (id: string, song: Partial<CustomSong>) => void
  deleteCustomSong: (id: string) => void
  loadCustomSongs: (songs: CustomSong[]) => void
  
  // 收藏操作
  toggleLevelFavorite: (id: string) => void
  toggleSongFavorite: (id: string) => void
  
  // 重置
  resetSettings: () => void

}

/**
 * 把旧命名方案的练习等级 id 映射到当前方案。
 * 背景：早期 page.tsx 自带一份等级数据，id 形如 `voice_led_voice_led_structure_1`；
 * 现已统一到 lib/practice-levels 的 `voice_led_structure_1` 命名。
 * 此函数用于把老用户已保存的「当前等级」与「等级收藏」迁到新 id，避免失效。
 * 返回 null 表示该等级已被合并掉（调用方应回退到默认值）。
 */
export function remapLegacyLevelId(id: string): string | null {
  const explicit: Record<string, string> = {
    'chord_scales_chord_scale': 'chord_scale',
    'chord_scales_chord_scale_3rd_to_3rd': 'chord_scale_3rd_to_3rd',
    'chord_scales_chord_scale_5th_to_5th': 'chord_scale_5th_to_5th',
    'chord_scales_chord_scale_7th_to_7th': 'chord_scale_7th_to_7th',
    'chord_scales_chord_scale_random_starting_chord_tone': 'chord_scale_random_chord_tone',
    'chord_scales_chord_scale_random_starting_scale_tone': 'chord_scale_random_scale_tone',
    'four_chord_tones_root_3rd_5th_7th_random_inversions': 'four_chord_tones_random_inversions',
    'melodic_5th_to_9th_melodic_structure_10_random_inversions': 'melodic_structure_10_random_inversions',
    'melodic_5th_to_9th_melodic_structure_6': 'melodic_structure_6',
    'melodic_5th_to_9th_melodic_structure_7': 'melodic_structure_7',
    'melodic_5th_to_9th_melodic_structure_8': 'melodic_structure_8',
    'melodic_5th_to_9th_melodic_structure_9': 'melodic_structure_9',
    'melodic_root_to_5th_melodic_structure_1': 'melodic_structure_1',
    'melodic_root_to_5th_melodic_structure_2': 'melodic_structure_2',
    'melodic_root_to_5th_melodic_structure_3': 'melodic_structure_3',
    'melodic_root_to_5th_melodic_structure_4': 'melodic_structure_4',
    'melodic_root_to_5th_melodic_structure_5_random_inversions': 'melodic_structure_5_random_inversions',
    'passing_note_scales_passing_note_scale': 'passing_note_scale',
    'passing_note_scales_passing_note_scale_3rd_to_3rd': 'passing_note_scale_3rd_to_3rd',
    'passing_note_scales_passing_note_scale_5th_to_5th': 'passing_note_scale_5th_to_5th',
    'passing_note_scales_passing_note_scale_6th7th_to_6th7th': 'passing_note_scale_6th_7th_to_6th_7th',
    'passing_note_scales_passing_note_scale_random_starting_chord_tone': 'passing_note_scale_random_chord_tone',
    'suspended_suspended_2_resolution': 'suspended_2_resolution',
    'suspended_suspended_4_resolution': 'suspended_4_resolution',
    'three_chord_tones_root_3rd_5th_random_inversions': 'three_chord_tones_random_inversions',
    'voice_led_voice_led_structure_1': 'voice_led_structure_1',
    'voice_led_voice_led_structure_2': 'voice_led_structure_2',
    'voice_led_voice_led_structure_3': 'voice_led_structure_3',
    'voice_led_voice_led_structure_4': 'voice_led_structure_4',
    'voice_led_voice_led_structure_5': 'voice_led_structure_5',
  }
  const hit = explicit[id]
  if (hit) return hit
  // 兜底：多数改名只是去掉了重复的分类前缀
  for (const prefix of [
    'voice_led_',
    'melodic_root_to_5th_',
    'melodic_5th_to_9th_',
    'suspended_',
    'chord_scales_',
    'passing_note_scales_',
  ]) {
    if (id.startsWith(prefix)) {
      const stripped = id.slice(prefix.length)
      if (stripped !== id) return stripped
    }
  }
  return null
}

/** 已被合并掉的旧等级（无法映射，回退默认等级） */
const REMOVED_LEGACY_LEVEL_IDS: string[] = [
  'four_chord_tones_3rd_5th_7th_root_3rd',
  'four_chord_tones_5th_7th_root_3rd_5th',
  'four_chord_tones_7th_root_3rd_5th_7th',
]

// 初始状态
const initialState: AppState = {
  activeTab: 'practice',
  sidebarCollapsed: false,
  settingsOpen: false,
  isFullscreen: false,
  displayScale: 1,
  
  isPlaying: false,
  score: { correct: 0, total: 0 },
  
  audio: {
    micEnabled: false,
    inputGain: 1,
    confidenceThreshold: 0.8,
    sensitivity: 0.5,
    useAudioWorklet: true,
    selectedAudioDevice: '',
    pitchAlgorithm: 'solo',  // 默认使用SOLO算法
    // Windows 版本默认值 - SOLO 默认参数
    bufferSize: 2048,        // SOLO 默认缓冲区大小
    sampleRate: 48000,       // SOLO 默认采样率
    noiseSuppression: 70,    // Windows 最佳实践：较高噪音抑制
    enableHighPass: true,    // Windows 最佳实践：启用高通滤波
    enableLowPass: true,     // Windows 最佳实践：启用低通滤波
    enableNotch50: true,     // Windows 最佳实践：启用50Hz陷波(亚洲/欧洲)
    enableNotch60: false,    // 北美用户可手动启用60Hz陷波
    audioBackend: 'wasapi_shared',
    // 外放会被麦克风拾到 → 默认关闭，由用户在设置里显式开启（并提示戴耳机）
    practicePlayback: false,
    practicePlaybackVolume: PRACTICE_PLAYBACK_VOLUME_DEFAULT,
    practicePlaybackOutputId: '',
    // 「音频输入默认开」的反例证据：用户从未主动关过 ⇒ false（Tauri 启动恢复用）
    micUserDisabled: false,
  },
  
  audioDevice: {
    devices: [],
    initializing: false,
    error: null,
  },
  
  detectedPitch: null,
  detectedCents: null,
  inputLevel: 0,
  pitchDiagnostics: null,
  
  practice: {
    practiceTime: 300,
    pitchFindingTime: 5,
    fretCount: 15,
    cooldownEnabled: false,
    cooldownDuration: 1000,
    referenceFrequency: 440,
    // 限制练习默认配置
    fretZoneEnabled: false,
    fretZoneStart: 0,
    fretZoneSize: 5,
    fretZoneRandom: false,
    octaveShiftEnabled: false,
    octaveShiftMode: 'random',
    weaknessWeightedEnabled: false,
  },
  
  metronome: {
    enabled: false,
    bpm: METRONOME_BPM_DEFAULT,
    beatsPerMeasure: METRONOME_BEATS_DEFAULT,
    sound: true,
    flash: false,
    volume: METRONOME_VOLUME_DEFAULT,
    countIn: false,
    // 默认开启 + 简易 + 半速：和弦转换页的新手一进来就有跟得上的伴奏。
    accompanimentEnabled: true,
    accompanimentStyle: ACCOMPANIMENT_STYLE_DEFAULT,
    accompanimentVolume: ACCOMPANIMENT_VOLUME_DEFAULT,
    accompanimentHalfSpeed: true,
  },
  
  feedbackSound: {
    enabled: true,
    correctSound: true,
    wrongSound: true,
  },
  
  chordSymbols: {
    minorSymbol: 'm',  // SOLO 默认使用 'm'
    minor7flat5Symbol: 'ø7',  // SOLO 默认使用爵士符号 ø7
    dominant7flat9Symbol: '7b9',  // SOLO 默认使用 7b9
    useUnicode: true,  // SOLO 默认使用 Unicode 符号
    useJazzNotation: true,  // SOLO 默认使用爵士乐记谱法
    sevenFlatNineScaleChoice: 'altered',  // SOLO 默认 7b9 用 Altered 音阶
    majorSeventhSymbol: 'maj7',  // 大七默认写 maj7（可切 Δ7）
  },
  
  scalePractice: { ...DEFAULT_SCALE_PRACTICE },
  
  intervalPractice: {
    selectedIntervals: [0, 7],
    rootMode: 'fixed',
    rootNote: 'C',
    findRootFirst: false,
    addRootBack: false,
    direction: 'up',
    randomizeOrder: true,
    practiceDuration: 5,
    showFretboard: false,
    fretboardDuration: 3,
    autoAdvance: false,
  },
  
  chordProgression: {
    selectedSongId: '',
    selectedLevelId: 'three_chord_tones_root_3rd_5th',
    progressionKey: 'C',
    playOrder: 'asc',
    shouldRepeat: false,
    shouldVoiceLead: false,
    randomizeKeyOnRepeat: false,
    showFretboard: false,
    showKeyboard: false,
    showStructure: false,
    songSortOption: 'titleAsc',
  },
  
  focusMode: {
    enabled: false,
    enableWakeLock: true,
    enableFullscreen: true,
    fullscreenMode: 'windowed',  // 默认使用窗口全屏
    showTimer: true,
    showProgress: true,
    dimBackground: true,
    hideDistractions: true,
    targetDuration: 0,
  },
  
  user: {
    instrument: 'six_string_guitar',
    stringMidiOverrides: {},
    language: 'zh-CN',
    theme: 'dark' as ThemeMode,
    chordScaleDisplay: 'chinese' as ChordScaleDisplayMode,
    noteAccidentalDisplay: 'sharp' as NoteAccidentalDisplay,
    showPracticeSuggestion: true,
    fretboardStyle: 'classic' as FretboardStyle,
    pianoKeyboardStyle: 'classic' as PianoKeyboardStyle,
    agcEnabled: true,
    showAccuracy: false,
    showTimer: false,
    confirmTabSwitchWhilePlaying: true,
  },
  
  premium: {
    customChordProgressions: true,  // Web版本默认开放
    customTunings: true,
    advancedLevels: true,
  },
  
  customSongs: [],
  
  favorites: {
    levelFavorites: [],
    songFavorites: [],
  },
  
  currentPracticeSuggestion: null,

  version: VERSION,
}

/**
 * 把持久化的 state 迁移到当前版本（zustand persist 的 migrate 回调）。
 * 抽为导出的纯函数以便测试 —— 迁移出错不会抛异常、只会让老用户静默失效。
 */
export function migratePersistedState(persistedState: any, version: number): any {
  try {
    if (!persistedState || typeof persistedState !== 'object') {
      return initialState
    }
    if (!persistedState.focusMode) {
      persistedState.focusMode = initialState.focusMode
    } else {
      if (persistedState.focusMode.fullscreenMode === undefined) {
        persistedState.focusMode.fullscreenMode = 'windowed'
      }
      if (persistedState.focusMode.enabled === undefined) {
        persistedState.focusMode.enabled = false
      }
      if (persistedState.focusMode.enableWakeLock === undefined) {
        persistedState.focusMode.enableWakeLock = true
      }
      if (persistedState.focusMode.enableFullscreen === undefined) {
        persistedState.focusMode.enableFullscreen = true
      }
    }
    if (!persistedState.user) {
      persistedState.user = initialState.user
    } else {
      if (persistedState.user.language === undefined || persistedState.user.language === 'zh') {
        persistedState.user.language = 'zh-CN'
      }
      if (persistedState.user.instrument === undefined) {
        persistedState.user.instrument = initialState.user.instrument
      }
      if (persistedState.user.theme === undefined) {
        persistedState.user.theme = 'dark'
      }
      if (persistedState.user.chordScaleDisplay === undefined) {
        persistedState.user.chordScaleDisplay = 'chinese'
      }
      if (persistedState.user.noteAccidentalDisplay === undefined) {
        persistedState.user.noteAccidentalDisplay = 'sharp'
      }
      if (persistedState.user.showPracticeSuggestion === undefined) {
        persistedState.user.showPracticeSuggestion = initialState.user.showPracticeSuggestion
      }
      // 嵌套字段不会随顶层浅合并补默认值 ⇒ 老 blob 必须在这里补齐，否则永久 undefined
      if (persistedState.user.fretboardStyle === undefined) {
        persistedState.user.fretboardStyle = 'classic'
      }
      if (persistedState.user.pianoKeyboardStyle === undefined) {
        persistedState.user.pianoKeyboardStyle = 'classic'
      }
      // 2026-10-18 新增：AGC 开关（仅桌面版）。老 blob 没有这个字段 ⇒ 必须补 true，
      // 与 Rust 的 agc_enabled 默认值同源；漏补的话 UI 会显示「关」而后端实际开着。
      if (persistedState.user.agcEnabled === undefined) {
        persistedState.user.agcEnabled = true
      }
      // 「正确率统计」与「倒计时」徽章开关：2026-10 新增，默认关（用户主动打开）。
      // 老 blob 没有这两个字段 ⇒ 补 false，避免 undefined 被当成 truthy 而意外显示。
      if (persistedState.user.showAccuracy === undefined) {
        persistedState.user.showAccuracy = false
      }
      if (persistedState.user.showTimer === undefined) {
        persistedState.user.showTimer = false
      }
      // 「练习中切页面先确认」：2026-12 新增，默认**开**。老 blob 没有该字段 ⇒ 补 true，
      // 否则 undefined 会被 `!== false` 之外的写法当成「用户主动关掉」而静默失去保护。
      if (persistedState.user.confirmTabSwitchWhilePlaying === undefined) {
        persistedState.user.confirmTabSwitchWhilePlaying = true
      }
    }
    // audio.micUserDisabled：2026-10-02 新增（「桌面端音频输入默认开」语义）。
    // 老 blob 的 audio 对象整体浅覆盖 initialState.audio ⇒ 嵌套新字段必须在这里补齐。
    // ⚠️ 老 blob 里 micEnabled=false 分不清「主动关」还是「从没开」，统一按
    // 「从未主动关」处理 ⇒ 升级后享受默认开 —— 与本次产品诉求方向一致。
    if (persistedState.audio && persistedState.audio.micUserDisabled === undefined) {
      persistedState.audio.micUserDisabled = false
    }
    // chordSymbols.majorSeventhSymbol：2026-12 新增（大七写 maj7 还是 Δ7）。
    // 同版本老存档没有该字段 ⇒ 补默认，否则设置面板两个按钮都不高亮。
    if (persistedState.chordSymbols && persistedState.chordSymbols.majorSeventhSymbol === undefined) {
      persistedState.chordSymbols.majorSeventhSymbol = 'maj7'
    }
    // metronome：与 user/audio 同理，嵌套对象不随顶层浅合并补默认值 ⇒ 老 blob 必须在这里补齐。
    // 另外 bpm 一律过钳制：持久化里的 0/负数/NaN（手改 localStorage、旧版导入校验只认「有限数」）
    // 会让声音路径的 `setInterval(60000/bpm)` 退化成 ~1ms 忙循环。见 METRONOME_BPM_MIN 注释。
    if (!persistedState.metronome || typeof persistedState.metronome !== 'object') {
      persistedState.metronome = initialState.metronome
    } else {
      persistedState.metronome.bpm = clampMetronomeBpm(persistedState.metronome.bpm)
      // 拍号是 #14 新增字段：老 blob 没有它 ⇒ 必须补默认值（嵌套对象不随顶层浅合并）。
      persistedState.metronome.beatsPerMeasure = clampMetronomeBeats(persistedState.metronome.beatsPerMeasure)
      if (typeof persistedState.metronome.enabled !== 'boolean') persistedState.metronome.enabled = false
      if (typeof persistedState.metronome.sound !== 'boolean') persistedState.metronome.sound = true
      if (typeof persistedState.metronome.flash !== 'boolean') persistedState.metronome.flash = false
      // 音量与预备拍同属「后加字段」：老 blob 没有 ⇒ 补默认（音量还要夹到 0..100）。
      persistedState.metronome.volume = clampMetronomeVolume(persistedState.metronome.volume)
      if (typeof persistedState.metronome.countIn !== 'boolean') persistedState.metronome.countIn = false
      // 伴奏（#5）：同样是后加字段。风格必须收敛到白名单，否则下拉会显示空白（Radix Select）。
      // 缺字段 = 伴奏功能出现之前的老用户，从没设置过 ⇒ 补新手默认（与 merge 同口径）。
      // 字段存在（哪怕 false）则是显式配置，保留不动。
      if (typeof persistedState.metronome.accompanimentEnabled !== 'boolean') {
        persistedState.metronome.accompanimentEnabled = initialState.metronome.accompanimentEnabled
      }
      if (!isAccompanimentStyleId(persistedState.metronome.accompanimentStyle)) {
        persistedState.metronome.accompanimentStyle = ACCOMPANIMENT_STYLE_DEFAULT
      }
      persistedState.metronome.accompanimentVolume =
        clampAccompanimentVolume(persistedState.metronome.accompanimentVolume)
      // 半速是新手档新增字段：老存档没有 ⇒ 补 true（新字段没有「显式关过」的意图可尊重）。
      // 伴奏开关本身保留老值 —— false 可能是用户显式关的，不能臆测覆盖。
      if (typeof persistedState.metronome.accompanimentHalfSpeed !== 'boolean') {
        persistedState.metronome.accompanimentHalfSpeed = initialState.metronome.accompanimentHalfSpeed
      }
    }
    if (persistedState.fullscreenMode !== undefined) {
      persistedState.isFullscreen = persistedState.fullscreenMode
      delete persistedState.fullscreenMode
    }

    // v1 -> v2：练习等级 id 统一到 lib/practice-levels 命名方案。
    // 把老用户已选等级与等级收藏从旧 id 迁到新 id（已被合并掉的等级回退默认）。
    if (version < 2) {
      const DEFAULT_LEVEL_ID = 'single_chord_tones_root'
      if (persistedState.chordProgression && typeof persistedState.chordProgression.selectedLevelId === 'string') {
        const oldId = persistedState.chordProgression.selectedLevelId
        if (REMOVED_LEGACY_LEVEL_IDS.includes(oldId)) {
          persistedState.chordProgression.selectedLevelId = DEFAULT_LEVEL_ID
        } else {
          const mapped = remapLegacyLevelId(oldId)
          if (mapped) persistedState.chordProgression.selectedLevelId = mapped
        }
      }
      if (persistedState.favorites && Array.isArray(persistedState.favorites.levelFavorites)) {
        persistedState.favorites.levelFavorites = persistedState.favorites.levelFavorites
          .map((id: string) => (REMOVED_LEGACY_LEVEL_IDS.includes(id) ? null : (remapLegacyLevelId(id) ?? id)))
          .filter((id: string | null): id is string => !!id)
      }
    }

    return persistedState
  } catch (error) {
    logger.error('Store migration failed, resetting to defaults:', error)
    return initialState
  }
}

/**
 * 持久化恢复时的合并（zustand persist 的 `merge`）。
 *
 * 🚨 默认的合并是**顶层浅合并**：blob 里的 `metronome` 会整体替换默认对象。
 * 老存档（version 已是最新、但保存于新字段出现之前）没有 `accompanimentVolume`，
 * 合并后它就是 `undefined` ⇒ 伴奏/ Jam 把非有限值按 0 处理 ⇒ **界面进度正常、完全没声音**。
 * `migrate` 只在 version 变化时调用，救不了「同版本老存档」，所以必须在这里补默认值。
 */
export function mergePersistedState<S extends { metronome: MetronomeSettings }>(
  persistedState: unknown,
  currentState: S
): S {
  if (!persistedState || typeof persistedState !== 'object') return currentState
  const persisted = persistedState as Partial<S>
  const metronome: MetronomeSettings = {
    ...currentState.metronome,
    ...(persisted.metronome as Partial<MetronomeSettings> | undefined),
  }
  metronome.bpm = clampMetronomeBpm(metronome.bpm)
  metronome.beatsPerMeasure = clampMetronomeBeats(metronome.beatsPerMeasure)
  metronome.volume = clampMetronomeVolume(metronome.volume)
  // 老存档没有该字段 ⇒ 补默认 60（而不是 undefined → 静音）
  metronome.accompanimentVolume = clampAccompanimentVolume(metronome.accompanimentVolume)
  if (!isAccompanimentStyleId(metronome.accompanimentStyle)) {
    metronome.accompanimentStyle = ACCOMPANIMENT_STYLE_DEFAULT
  }
  // 半速字段缺失（老存档）⇒ 用 initialState 的新手默认值，而不是 undefined。
  if (typeof metronome.accompanimentHalfSpeed !== 'boolean') {
    metronome.accompanimentHalfSpeed = currentState.metronome.accompanimentHalfSpeed
  }
  // audio：回放音量/输出设备是后加字段 —— 老存档没有就补默认（与 metronome 同口径），
  // 否则 `practicePlaybackVolume` 会是 undefined，回放会静默变成 0 增益。
  // 用局部断言而不是扩展泛型约束：这个 merge 也被简化对象调用（测试/迁移）。
  const currentAudio = (currentState as unknown as { audio?: Record<string, unknown> }).audio ?? {}
  const persistedAudio = (persistedState as { audio?: Record<string, unknown> }).audio ?? {}
  const audio: Record<string, unknown> = { ...currentAudio, ...persistedAudio }
  audio.practicePlaybackVolume = clampPracticePlaybackVolume(audio.practicePlaybackVolume)
  audio.practicePlaybackOutputId =
    typeof audio.practicePlaybackOutputId === 'string' ? audio.practicePlaybackOutputId : ''

  // ==================== 其余嵌套配置 slice 的逐字段补默认 ====================
  // 🚨 默认的持久化合并是**顶层浅合并**：老存档（同版本、保存于新字段出现之前）里
  //    某个 slice 会整体替换默认对象，后加的字段直接是 `undefined`（TS 却声明必填）。
  //    典型后果：`agcEnabled` 为 undefined ⇒ 设置页显示「关」、后端默认开（UI 与真实相反）；
  //    `fretZoneStart/Size` 为 undefined ⇒ 品区区间算出 NaN ⇒「点了开始却没题」。
  //    所以这里对所有**对象型**配置 slice 都做「默认 ← 存档」的逐字段合并（审计 2026-12-03 A1）。
  const deepMergedSlices: Record<string, unknown> = {}
  for (const key of [
    'practice',
    'user',
    'feedbackSound',
    'focusMode',
    'chordSymbols',
    'intervalPractice',
    'chordProgression',
    'scalePractice',
    'courseProgress',
  ]) {
    const current = (currentState as unknown as Record<string, unknown>)[key]
    const saved = (persistedState as Record<string, unknown>)[key]
    if (!current || typeof current !== 'object' || Array.isArray(current)) continue
    deepMergedSlices[key] = {
      ...(current as Record<string, unknown>),
      ...(saved && typeof saved === 'object' && !Array.isArray(saved)
        ? (saved as Record<string, unknown>)
        : {}),
    }
  }
  const mergedPractice = deepMergedSlices.practice as Record<string, unknown> | undefined
  if (mergedPractice) {
    mergedPractice.practiceTime = clampPracticeTime(mergedPractice.practiceTime)
    mergedPractice.pitchFindingTime = clampPracticeMinutes(mergedPractice.pitchFindingTime)
    mergedPractice.fretCount = clampFretCount(mergedPractice.fretCount)
    mergedPractice.cooldownDuration = clampCooldownDuration(mergedPractice.cooldownDuration)
    if (typeof mergedPractice.cooldownEnabled !== 'boolean') mergedPractice.cooldownEnabled = false
    if (typeof mergedPractice.fretZoneEnabled !== 'boolean') mergedPractice.fretZoneEnabled = false
    if (typeof mergedPractice.fretZoneStart !== 'number' || !Number.isFinite(mergedPractice.fretZoneStart)) {
      mergedPractice.fretZoneStart = 0
    }
    if (typeof mergedPractice.fretZoneSize !== 'number' || !Number.isFinite(mergedPractice.fretZoneSize)) {
      mergedPractice.fretZoneSize = 5
    }
    if (typeof mergedPractice.fretZoneRandom !== 'boolean') mergedPractice.fretZoneRandom = false
    if (typeof mergedPractice.weaknessWeightedEnabled !== 'boolean') {
      mergedPractice.weaknessWeightedEnabled = false
    }
    if (typeof mergedPractice.octaveShiftEnabled !== 'boolean') mergedPractice.octaveShiftEnabled = false
  }
  const mergedScalePractice = deepMergedSlices.scalePractice as Record<string, unknown> | undefined
  if (mergedScalePractice) {
    if (mergedScalePractice.scalePickerMode !== 'sequential') mergedScalePractice.scalePickerMode = 'random'
    if (!Array.isArray(mergedScalePractice.selectedScales) || mergedScalePractice.selectedScales.length === 0) {
      mergedScalePractice.selectedScales = ['minor_pentatonic']
    }
  }
  const mergedAudio = audio as Record<string, unknown>
  mergedAudio.inputGain = clampInputGain(mergedAudio.inputGain)
  mergedAudio.confidenceThreshold = clampConfidenceThreshold(mergedAudio.confidenceThreshold)
  mergedAudio.sensitivity = clampSensitivity(mergedAudio.sensitivity)

  return { ...currentState, ...persisted, ...deepMergedSlices, audio, metronome } as unknown as S
}

export const storePartialize = (state: AppState) => ({
  displayScale: state.displayScale,
  audio: state.audio,
  practice: state.practice,
  metronome: state.metronome,
  feedbackSound: state.feedbackSound,
  focusMode: state.focusMode,
  user: state.user,
  premium: state.premium,
  customSongs: state.customSongs,
  favorites: state.favorites,
  chordSymbols: state.chordSymbols,
  scalePractice: state.scalePractice,
  intervalPractice: state.intervalPractice,
  chordProgression: state.chordProgression,
})

// 创建 Store
export const useAppStore = create<AppState & AppActions>()(
  persist(
    (set, _get) => ({
      ...initialState,
      
      // UI 操作
      setActiveTab: (tab) => set({ activeTab: tab }),
      toggleSidebar: () => set((state) => ({ sidebarCollapsed: !state.sidebarCollapsed })),
      setSettingsOpen: (open) => set({ settingsOpen: open }),
      toggleFullscreen: () => set((state) => ({ isFullscreen: !state.isFullscreen })),
      setFullscreen: (fullscreen) => set({ isFullscreen: fullscreen }),
      setDisplayScale: (scale) => set({ displayScale: scale }),
      
      // 练习操作
      setIsPlaying: (playing) => set({ isPlaying: playing }),
      setScore: (scoreOrUpdater) => {
        if (typeof scoreOrUpdater === 'function') {
          set((state) => ({ score: scoreOrUpdater(state.score) }))
        } else {
          set({ score: scoreOrUpdater })
        }
      },
      incrementScore: (correct) => set((state) => ({
        score: {
          correct: state.score.correct + (correct ? 1 : 0),
          total: state.score.total + 1,
        },
      })),
      resetScore: () => set({ score: { correct: 0, total: 0 } }),
      
      // 音频操作
      setMicEnabled: (enabled) => set((state) => ({ audio: { ...state.audio, micEnabled: enabled } })),
      // 只写 micEnabled 的话，「主动关」与「从没碰过」无法区分 ⇒ 桌面端永远实现不了默认开
      setMicUserPreference: (enabled) =>
        set((state) => ({
          audio: { ...state.audio, micEnabled: enabled, micUserDisabled: !enabled },
        })),
      setInputGain: (gain) => set((state) => ({ audio: { ...state.audio, inputGain: clampInputGain(gain) } })),
      setConfidenceThreshold: (threshold) => set((state) => ({ audio: { ...state.audio, confidenceThreshold: clampConfidenceThreshold(threshold) } })),
      setSensitivity: (sensitivity) => set((state) => ({ audio: { ...state.audio, sensitivity: clampSensitivity(sensitivity) } })),
      setUseAudioWorklet: (use) => set((state) => ({ audio: { ...state.audio, useAudioWorklet: use } })),
      setSelectedAudioDevice: (deviceId) => set((state) => ({ audio: { ...state.audio, selectedAudioDevice: deviceId } })),
      setPitchAlgorithm: (algorithm) => set((state) => ({ audio: { ...state.audio, pitchAlgorithm: algorithm } })),
      // Windows 版本音频设置 - P1 Fix: Added input validation
      setBufferSize: (size) => set((state) => {
        const validSizes = [256, 512, 1024, 2048, 4096]
        const validSize = validSizes.includes(size) ? size : 2048
        return { audio: { ...state.audio, bufferSize: validSize } }
      }),
      setSampleRate: (rate) => set((state) => {
        const validRates = [44100, 48000, 96000, 192000]
        const validRate = validRates.includes(rate) ? rate : 48000
        return { audio: { ...state.audio, sampleRate: validRate } }
      }),
      setNoiseSuppression: (level) => set((state) => ({
        audio: { ...state.audio, noiseSuppression: Math.max(0, Math.min(100, level)) }
      })),
      setEnableHighPass: (enabled) => set((state) => ({ audio: { ...state.audio, enableHighPass: enabled } })),
      setEnableLowPass: (enabled) => set((state) => ({ audio: { ...state.audio, enableLowPass: enabled } })),
      setEnableNotch50: (enabled) => set((state) => ({ audio: { ...state.audio, enableNotch50: enabled } })),
      setEnableNotch60: (enabled) => set((state) => ({ audio: { ...state.audio, enableNotch60: enabled } })),
      setDetectedPitch: (pitch) => set({ detectedPitch: pitch }),
      setDetectedCents: (cents) => set({ detectedCents: cents }),
      setInputLevel: (level) => set({ inputLevel: level }),
      setPitchDiagnostics: (diagnostics) => set({ pitchDiagnostics: diagnostics }),
      
      setAudioDevices: (devices) => set((state) => ({ audioDevice: { ...state.audioDevice, devices } })),
      setAudioInitializing: (initializing) => set((state) => ({ audioDevice: { ...state.audioDevice, initializing } })),
      setAudioError: (error) => set((state) => ({ audioDevice: { ...state.audioDevice, error } })),
      setAudioBackend: (backend) => set((state) => ({ audio: { ...state.audio, audioBackend: backend } })),
      setNoiseFloor: (floor) => set((state) => ({ audio: { ...state.audio, noiseFloor: floor ?? undefined } })),
      
      // 练习设置操作
      setPracticeTime: (time) => set((state) => ({ practice: { ...state.practice, practiceTime: clampPracticeTime(time) } })),
      setFretCount: (count) => set((state) => ({ practice: { ...state.practice, fretCount: clampFretCount(count) } })),
      setPitchFindingTime: (minutes) => set((state) => ({ practice: { ...state.practice, pitchFindingTime: clampPracticeMinutes(minutes) } })),
      setCooldownEnabled: (enabled) => set((state) => ({ practice: { ...state.practice, cooldownEnabled: enabled } })),
      setCooldownDuration: (duration) => set((state) => ({ practice: { ...state.practice, cooldownDuration: clampCooldownDuration(duration) } })),
      setReferenceFrequency: (freq) => set((state) => ({ practice: { ...state.practice, referenceFrequency: freq } })),
      // 限制练习操作
      setFretZoneEnabled: (enabled) => set((state) => ({ practice: { ...state.practice, fretZoneEnabled: enabled } })),
      setFretZoneStart: (start) => set((state) => ({
        practice: { ...state.practice, fretZoneStart: Math.max(0, Math.min(state.practice.fretCount - state.practice.fretZoneSize, start)) }
      })),
      setFretZoneSize: (size) => set((state) => ({
        practice: { ...state.practice, fretZoneSize: Math.max(2, Math.min(state.practice.fretCount, size)) }
      })),
      setFretZoneRandom: (random) => set((state) => ({ practice: { ...state.practice, fretZoneRandom: random } })),
      setOctaveShiftEnabled: (enabled) => set((state) => ({ practice: { ...state.practice, octaveShiftEnabled: enabled } })),
      setOctaveShiftMode: (mode) => set((state) => ({ practice: { ...state.practice, octaveShiftMode: mode } })),
      setWeaknessWeightedEnabled: (enabled) => set((state) => ({ practice: { ...state.practice, weaknessWeightedEnabled: enabled } })),
      
      // 节拍器操作
      setMetronomeEnabled: (enabled) => set((state) => ({ metronome: { ...state.metronome, enabled } })),
      // 🚨 必须钳制：见 METRONOME_BPM_MIN 注释 —— bpm<=0/NaN 会让声音路径的
      // `setInterval(60000/bpm)` 退化成 ~1ms 忙循环。
      setMetronomeBpm: (bpm) => set((state) => ({ metronome: { ...state.metronome, bpm: clampMetronomeBpm(bpm) } })),
      // 🚨 同上必须收敛到白名单：`x % 0` = NaN 会让可视化的圆点计数变 NaN。
      setMetronomeBeatsPerMeasure: (beatsPerMeasure) => set((state) => ({
        metronome: { ...state.metronome, beatsPerMeasure: clampMetronomeBeats(beatsPerMeasure) }
      })),
      setMetronomeSound: (sound) => set((state) => ({ metronome: { ...state.metronome, sound } })),
      setMetronomeFlash: (flash) => set((state) => ({ metronome: { ...state.metronome, flash } })),
      setMetronomeVisualize: (visualize) => set((state) => ({ metronome: { ...state.metronome, visualize } })),
      setMetronomeVolume: (volume) => set((state) => ({ metronome: { ...state.metronome, volume: clampMetronomeVolume(volume) } })),
      setMetronomeCountIn: (countIn) => set((state) => ({ metronome: { ...state.metronome, countIn } })),
      // 伴奏（#5）
      setAccompanimentEnabled: (enabled) => set((state) => ({ metronome: { ...state.metronome, accompanimentEnabled: enabled } })),
      // 白名单收敛：非法风格会让下拉显示空白（Radix Select 找不到对应选项）
      setAccompanimentStyle: (style) => set((state) => ({
        metronome: { ...state.metronome, accompanimentStyle: isAccompanimentStyleId(style) ? style : ACCOMPANIMENT_STYLE_DEFAULT }
      })),
      setAccompanimentVolume: (volume) => set((state) => ({
        metronome: { ...state.metronome, accompanimentVolume: clampAccompanimentVolume(volume) }
      })),
      setAccompanimentHalfSpeed: (halfSpeed) => set((state) => ({
        metronome: { ...state.metronome, accompanimentHalfSpeed: !!halfSpeed }
      })),
      // 部分更新：只有显式带了 bpm / beatsPerMeasure / volume 才钳制（`undefined` 表示「本次不改」）。
      setMetronomeSettings: (settings) => set((state) => ({
        metronome: {
          ...state.metronome,
          ...settings,
          ...(settings.bpm !== undefined ? { bpm: clampMetronomeBpm(settings.bpm) } : {}),
          ...(settings.beatsPerMeasure !== undefined
            ? { beatsPerMeasure: clampMetronomeBeats(settings.beatsPerMeasure) }
            : {}),
          ...(settings.volume !== undefined ? { volume: clampMetronomeVolume(settings.volume) } : {}),
          ...(settings.accompanimentVolume !== undefined
            ? { accompanimentVolume: clampAccompanimentVolume(settings.accompanimentVolume) }
            : {}),
        }
      })),
      
      // 练习回放
      setPracticePlayback: (enabled) => set((state) => ({
        audio: { ...state.audio, practicePlayback: enabled },
      })),
      setPracticePlaybackVolume: (volume) => set((state) => ({
        audio: { ...state.audio, practicePlaybackVolume: clampPracticePlaybackVolume(volume) },
      })),
      setPracticePlaybackOutputId: (deviceId) => set((state) => ({
        audio: { ...state.audio, practicePlaybackOutputId: typeof deviceId === 'string' ? deviceId : '' },
      })),
      
      // 反馈音操作
      setFeedbackSoundEnabled: (enabled) => set((state) => ({ feedbackSound: { ...state.feedbackSound, enabled } })),
      setCorrectSoundEnabled: (enabled) => set((state) => ({ feedbackSound: { ...state.feedbackSound, correctSound: enabled } })),
      setWrongSoundEnabled: (enabled) => set((state) => ({ feedbackSound: { ...state.feedbackSound, wrongSound: enabled } })),
      
      // 和弦符号设置操作
      setChordSymbolSettings: (settings) => set((state) => ({ chordSymbols: { ...state.chordSymbols, ...settings } })),
      
      // 音阶练习设置操作
      setScalePracticeSettings: (settings) => set((state) => ({ scalePractice: { ...state.scalePractice, ...settings } })),
      
      // 音程练习设置操作
      setIntervalPracticeSettings: (settings) => set((state) => ({ intervalPractice: { ...state.intervalPractice, ...settings } })),
      
      // 和弦进行练习设置操作
      setChordProgressionSettings: (settings) => set((state) => ({ chordProgression: { ...state.chordProgression, ...settings } })),
      
      // Focus模式操作
      setFocusModeEnabled: (enabled) => set((state) => ({ focusMode: { ...state.focusMode, enabled } })),
      setFocusModeSettings: (settings) => set((state) => ({ focusMode: { ...state.focusMode, ...settings } })),
      setFullscreenMode: (mode) => set((state) => ({ focusMode: { ...state.focusMode, fullscreenMode: mode } })),
      
      // 用户设置操作
      setInstrument: (instrument) => set((state) => ({ user: { ...state.user, instrument } })),
      setTuningOverride: (instrument, stringMidis) => set((state) => {
        const next = { ...(state.user.stringMidiOverrides || {}) }
        if (stringMidis === null) delete next[instrument]
        else next[instrument] = [...stringMidis]
        return { user: { ...state.user, stringMidiOverrides: next } }
      }),
      setLanguage: (language) => set((state) => ({ user: { ...state.user, language } })),
      setTheme: (theme) => set((state) => ({ user: { ...state.user, theme } })),
      setChordScaleDisplay: (chordScaleDisplay) => set((state) => ({ user: { ...state.user, chordScaleDisplay } })),
      setNoteAccidentalDisplay: (noteAccidentalDisplay) => set((state) => ({ user: { ...state.user, noteAccidentalDisplay } })),
      setFretboardStyle: (fretboardStyle) => set((state) => ({ user: { ...state.user, fretboardStyle } })),
      setPianoKeyboardStyle: (pianoKeyboardStyle) => set((state) => ({ user: { ...state.user, pianoKeyboardStyle } })),
      setAgcEnabled: (agcEnabled) => set((state) => ({ user: { ...state.user, agcEnabled } })),
      setShowPracticeSuggestion: (show) => set((state) => ({ user: { ...state.user, showPracticeSuggestion: show } })),
      setCurrentPracticeSuggestion: (suggestion) => set({ currentPracticeSuggestion: suggestion }),
      setShowAccuracy: (show) => set((state) => ({ user: { ...state.user, showAccuracy: show } })),
      setShowTimer: (show) => set((state) => ({ user: { ...state.user, showTimer: show } })),
      setConfirmTabSwitchWhilePlaying: (confirm) => set((state) => ({ user: { ...state.user, confirmTabSwitchWhilePlaying: confirm } })),
      
      // Premium操作
      setPremiumFeature: (feature, enabled) => set((state) => ({ premium: { ...state.premium, [feature]: enabled } })),
      
      // 自定义歌曲操作
      addCustomSong: (song) => set((state) => ({ customSongs: [...state.customSongs, song] })),
      updateCustomSong: (id, songUpdate) => set((state) => ({
        customSongs: state.customSongs.map(s => s.id === id ? { ...s, ...songUpdate, updatedAt: Date.now() } : s)
      })),
      deleteCustomSong: (id) => set((state) => ({ customSongs: state.customSongs.filter(s => s.id !== id) })),
      loadCustomSongs: (songs) => set({ customSongs: songs }),
      
      // 收藏操作
      toggleLevelFavorite: (id) => set((state) => {
        const isFav = state.favorites.levelFavorites.includes(id)
        return {
          favorites: {
            ...state.favorites,
            levelFavorites: isFav
              ? state.favorites.levelFavorites.filter(fId => fId !== id)
              : [...state.favorites.levelFavorites, id]
          }
        }
      }),
      toggleSongFavorite: (id) => set((state) => {
        const isFav = state.favorites.songFavorites.includes(id)
        return {
          favorites: {
            ...state.favorites,
            songFavorites: isFav
              ? state.favorites.songFavorites.filter(fId => fId !== id)
              : [...state.favorites.songFavorites, id]
          }
        }
      }),
      
      // 重置
      //
      // 🚨 「恢复**所有**设置」是 UI 对用户的承诺（`reset_settings_hint` 文案），
      //    所以凡是「用户在设置弹窗里能改、且被持久化」的顶层字段都必须回默认。
      //    此前只回 6 个 slice，漏掉了两个同样是顶层、同样可改、同样会被存下来的：
      //      - `displayScale`（显示缩放滑杆）
      //      - `chordSymbols`（和弦符号 m / m7b5 / 7b9 / Unicode 的显示偏好）
      //    用户在设置里改过这两个之后点「重置」，它们**静默保留** —— 宣称与行为不符。
      //
      // 有意**不**重置的（避免「重置设置」顺手清掉用户数据 / 练习进度）：
      //      - `premium` / `customSongs` / `favorites`：用户资产，不是设置
      //      - `scalePractice` / `intervalPractice` / `chordProgression`：
      //        练习进度与配置的混合体，重置设置不应抹掉进度（如需请另给「清空进度」入口）
      resetSettings: () => set({
        audio: initialState.audio,
        practice: initialState.practice,
        metronome: initialState.metronome,
        feedbackSound: initialState.feedbackSound,
        focusMode: initialState.focusMode,
        user: initialState.user,
        displayScale: initialState.displayScale,
        chordSymbols: initialState.chordSymbols,
      }),

    }),
    {
      name: 'fretmaster-store',
      version: 2,
      storage: createJSONStorage(() => debounceStorage(localStorage)),
      partialize: (state) => storePartialize(state),
      migrate: migratePersistedState,
      merge: (persisted, current) => mergePersistedState(persisted, current),
    }
  )
)

// 选择器 Hooks（优化性能）
export const useAudioSettings = () => useAppStore((state) => state.audio)
export const usePracticeSettings = () => useAppStore((state) => state.practice)
export const useMetronomeSettings = () => useAppStore((state) => state.metronome)
export const useFeedbackSoundSettings = () => useAppStore((state) => state.feedbackSound)
export const useScore = () => useAppStore((state) => state.score)
export const useIsPlaying = () => useAppStore((state) => state.isPlaying)
export const useDisplayScale = () => useAppStore((state) => state.displayScale)
export const useUser = () => useAppStore((state) => state.user)
export const useFretboardStyle = () => useAppStore((state) => state.user.fretboardStyle)
export const usePianoKeyboardStyle = () => useAppStore((state) => state.user.pianoKeyboardStyle)
export const useChordSymbols = () => useAppStore((state) => state.chordSymbols)
