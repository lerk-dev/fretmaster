import { useCallback } from 'react'
import { toast } from 'sonner'
import {
  clampMetronomeBpm,
  clampMetronomeBeats,
  clampPracticeTime,
  clampFretCount,
  clampCooldownDuration,
  clampInputGain,
  clampConfidenceThreshold,
  clampSensitivity,
  PRACTICE_PLAYBACK_VOLUME_DEFAULT,
  ACCOMPANIMENT_VOLUME_DEFAULT,
  clampPracticeMinutes,
} from '@/lib/store'
import { isAccompanimentStyleId } from '@/lib/style-patterns'

/** 乐器 id 白名单：手改 JSON 写进未知乐器会让 resolveInstrumentConfig 落到无指板配置 */
const INSTRUMENT_IDS = [
  'six_string_guitar',
  'six_string_fourths',
  'seven_string_guitar',
  'seven_string_fourths',
  'four_string_bass',
  'five_string_bass',
  'b_flat_horn',
  'e_flat_horn',
  'concert_pitch',
  'concert_pitch_minus_one',
] as const
const FRETBOARD_STYLES = ['classic', 'guitarrun', 'trainer'] as const
const PIANO_KEYBOARD_STYLES = ['classic', 'musmath'] as const
const OCTAVE_SHIFT_MODES = ['up', 'down', 'random'] as const
import type {
  useAppStore,
  ChordSymbolSettings,
  IntervalPracticeSettings,
  ChordProgressionSettings,
  FocusModeSettings,
  ScalePracticeSettings,
} from '@/lib/store'
import { NOTES } from '@/lib/page-theory-data'
import { normalizeLanguage, type createTranslator } from '@/lib/i18n'

type AppStore = ReturnType<typeof useAppStore.getState>

/**
 * useSettingsIo —— 设置「导出 / 导入 / 重置」的唯一真相源。
 *
 * 单独成文件不只是为了减行数：这个域里出过两个**静默**缺陷（都不会报错，只是用户
 * 换台设备/重装后发现设置悄悄变样）：
 *
 * 1. **export 曾漏 `theme`** —— import 侧读 `settings.theme`，导出侧没写它
 *    ⇒ 换设备后主题永远被重置成 dark。改这里时先看 import 侧的读取清单。
 * 2. **import 曾用 `||` 取缺省值** —— 把合法的 `0` / `false` 吞掉
 *    （`inputGain` 滑块 `min={0}`，导出 0 再导回就变成 1；`cooldownEnabled: false` 同理）。
 *    现在用「只认正确类型」的三个取值器 `num` / `bool` / `str`：既不吃 0/false，
 *    也顺手挡掉手改 JSON 带来的 NaN / 错类型。
 *
 * ⚠️ 节拍器的拍号走 `clampMetronomeBeats` 白名单 —— 旧版导出的文件没有这个字段，
 *    手改过的文件也可能塞进 0 / NaN（会让可视化算出 NaN 拍号）。
 *
 * ⚠️ 装配顺序：调用点必须在 `useAudioInput` **之后** —— resetSettings 要调它返回的
 *    `clearNoiseFloor`（校准记录是 audio slice 的字段，会随重置回默认 ⇒ 运行中的
 *    收音链路也要回默认，否则会出现「设置已重置、门限却还按着之前那间屋子的底噪走」）。
 */

export interface UseSettingsIoOptions {
  t: ReturnType<typeof createTranslator>

  // ---- 导出要读的当前值 ----
  // 语言 / 主题等四项在 user slice（不在 store 顶层）⇒ 类型从对应 setter 的参数推导
  language: Parameters<AppStore['setLanguage']>[0]
  chordScaleDisplay: Parameters<AppStore['setChordScaleDisplay']>[0]
  noteAccidentalDisplay: Parameters<AppStore['setNoteAccidentalDisplay']>[0]
  theme: Parameters<AppStore['setTheme']>[0]
  practiceTime: number
  fretCount: number
  metronomeBpm: number
  metronomeBeats: number
  inputGain: number
  cooldownEnabled: boolean
  cooldownDuration: number
  confidenceThreshold: number
  sensitivity: number
  /** 练习回放（题目语境音）开关 */
  practicePlayback: boolean
  /** 练习回放音量（0..1） */
  practicePlaybackVolume: number
  /** 练习回放的输出设备 id（`''` = 系统默认） */
  practicePlaybackOutputId: string
  customChords: { root: string; type: string; bass?: string }[]
  /**
   * 其余「换设备后不该静默丢失」的设置（[[审计 2026-12-03 B5]]）。
   * 收在三个嵌套对象里而不是继续平铺，避免导出清单无限增长；
   * 导入侧仍逐字段做类型收敛 + 白名单。
   */
  practiceExtras: {
    referenceFrequency: number
    /** 找音练习时长（分钟，B6 起进 store） */
    pitchFindingTime: number
    fretZoneEnabled: boolean
    fretZoneStart: number
    fretZoneSize: number
    fretZoneRandom: boolean
    octaveShiftEnabled: boolean
    octaveShiftMode: 'up' | 'down' | 'random'
    weaknessWeightedEnabled: boolean
  }
  userExtras: {
    instrument: Parameters<AppStore['setInstrument']>[0]
    fretboardStyle: Parameters<AppStore['setFretboardStyle']>[0]
    pianoKeyboardStyle: Parameters<AppStore['setPianoKeyboardStyle']>[0]
    showAccuracy: boolean
    showTimer: boolean
    confirmTabSwitchWhilePlaying: boolean
  }
  accompanimentExtras: {
    enabled: boolean
    style: Parameters<AppStore['setAccompanimentStyle']>[0]
    volume: number
    halfSpeed: boolean
  }
  /**
   * 和弦符号 / 音程 / 和弦进行 / Focus / 音阶 五类「整块配置」。
   * 以整个对象导出（导入侧逐字段白名单收敛），避免再往平铺清单上堆几十个键。
   */
  chordSymbols: ChordSymbolSettings
  intervalPractice: IntervalPracticeSettings
  chordProgression: ChordProgressionSettings
  focusMode: FocusModeSettings
  scalePractice: ScalePracticeSettings

  // ---- 导入要写的 setter（类型直接取自 store） ----
  setLanguage: AppStore['setLanguage']
  setChordScaleDisplay: AppStore['setChordScaleDisplay']
  setNoteAccidentalDisplay: AppStore['setNoteAccidentalDisplay']
  setTheme: AppStore['setTheme']
  setPracticeTime: AppStore['setPracticeTime']
  setFretCount: AppStore['setFretCount']
  setMetronomeBpm: AppStore['setMetronomeBpm']
  setMetronomeBeatsPerMeasure: AppStore['setMetronomeBeatsPerMeasure']
  setInputGain: AppStore['setInputGain']
  setCooldownEnabled: AppStore['setCooldownEnabled']
  setCooldownDuration: AppStore['setCooldownDuration']
  setConfidenceThreshold: AppStore['setConfidenceThreshold']
  setSensitivity: AppStore['setSensitivity']
  setPracticePlayback: AppStore['setPracticePlayback']
  setPracticePlaybackVolume: AppStore['setPracticePlaybackVolume']
  setPracticePlaybackOutputId: AppStore['setPracticePlaybackOutputId']
  setCustomChords: (v: { root: string; type: string; bass?: string }[]) => void

  // ---- 扩展设置的 setter（与上面三个 extras 一一对应） ----
  setReferenceFrequency: AppStore['setReferenceFrequency']
  setPitchFindingTime: AppStore['setPitchFindingTime']
  setFretZoneEnabled: AppStore['setFretZoneEnabled']
  setFretZoneStart: AppStore['setFretZoneStart']
  setFretZoneSize: AppStore['setFretZoneSize']
  setFretZoneRandom: AppStore['setFretZoneRandom']
  setOctaveShiftEnabled: AppStore['setOctaveShiftEnabled']
  setOctaveShiftMode: AppStore['setOctaveShiftMode']
  setWeaknessWeightedEnabled: AppStore['setWeaknessWeightedEnabled']
  setInstrument: AppStore['setInstrument']
  setFretboardStyle: AppStore['setFretboardStyle']
  setPianoKeyboardStyle: AppStore['setPianoKeyboardStyle']
  setShowAccuracy: AppStore['setShowAccuracy']
  setShowTimer: AppStore['setShowTimer']
  setConfirmTabSwitchWhilePlaying: AppStore['setConfirmTabSwitchWhilePlaying']
  setAccompanimentEnabled: AppStore['setAccompanimentEnabled']
  setAccompanimentStyle: AppStore['setAccompanimentStyle']
  setAccompanimentVolume: AppStore['setAccompanimentVolume']
  setAccompanimentHalfSpeed: AppStore['setAccompanimentHalfSpeed']
  setChordSymbolSettings: AppStore['setChordSymbolSettings']
  setIntervalPracticeSettings: AppStore['setIntervalPracticeSettings']
  setChordProgressionSettings: AppStore['setChordProgressionSettings']
  setFocusModeSettings: AppStore['setFocusModeSettings']
  setScalePracticeSettings: AppStore['setScalePracticeSettings']

  // ---- 重置 ----
  resetSettingsAction: AppStore['resetSettings']
  /** 收音 hook 提供：清掉环境噪声校准结果（含运行中的检测链状态） */
  clearNoiseFloor: () => void
  /**
   * 单音全指板配置的归零（7 个页面本地 state，存 `fretmaster.single-note.v1` 而不在 store）。
   * 「恢复所有设置」必须把它一起恢复 —— 否则重置后单音模式配置原样保留（审计 B3）。
   */
  resetSingleNoteConfig?: () => void
}

export function useSettingsIo(options: UseSettingsIoOptions) {
  const {
    t,
    language,
    chordScaleDisplay,
    noteAccidentalDisplay,
    theme,
    practiceTime,
    fretCount,
    metronomeBpm,
    metronomeBeats,
    inputGain,
    cooldownEnabled,
    cooldownDuration,
    confidenceThreshold,
    sensitivity,
    practicePlayback,
    practicePlaybackVolume,
    practicePlaybackOutputId,
    customChords,
    setLanguage,
    setChordScaleDisplay,
    setNoteAccidentalDisplay,
    setTheme,
    setPracticeTime,
    setFretCount,
    setMetronomeBpm,
    setMetronomeBeatsPerMeasure,
    setInputGain,
    setCooldownEnabled,
    setCooldownDuration,
    setConfidenceThreshold,
    setSensitivity,
    setPracticePlayback,
    setPracticePlaybackVolume,
    setPracticePlaybackOutputId,
    setCustomChords,
    practiceExtras,
    userExtras,
    accompanimentExtras,
    chordSymbols,
    intervalPractice,
    chordProgression,
    focusMode,
    scalePractice,
    setReferenceFrequency,
    setPitchFindingTime,
    setFretZoneEnabled,
    setFretZoneStart,
    setFretZoneSize,
    setFretZoneRandom,
    setOctaveShiftEnabled,
    setOctaveShiftMode,
    setWeaknessWeightedEnabled,
    setInstrument,
    setFretboardStyle,
    setPianoKeyboardStyle,
    setShowAccuracy,
    setShowTimer,
    setConfirmTabSwitchWhilePlaying,
    setAccompanimentEnabled,
    setAccompanimentStyle,
    setAccompanimentVolume,
    setAccompanimentHalfSpeed,
    setChordSymbolSettings,
    setIntervalPracticeSettings,
    setChordProgressionSettings,
    setFocusModeSettings,
    setScalePracticeSettings,
    resetSettingsAction,
    clearNoiseFloor,
    resetSingleNoteConfig,
  } = options

  const saveSettings = useCallback(() => {
    toast.success(t('save_success'))
  }, [t])

  // 导出设置
  const exportSettings = useCallback(() => {
    const settings = {
      language,
      chordScaleDisplay,
      noteAccidentalDisplay,
      // 🚨 原先漏了 theme：import 侧读 `settings.theme`，而 export 侧没写它
      // ⇒ 换设备/重装后主题永远被重置成 dark（界面静默变样，且无从回溯）。
      theme,
      practiceTime,
      fretCount,
      metronomeBpm,
      metronomeBeats,
      inputGain,
      cooldownEnabled,
      cooldownDuration,
      confidenceThreshold,
      sensitivity,
      practicePlayback,
      practicePlaybackVolume,
      practicePlaybackOutputId,
      customChords,
      // 其余「用户意图」型设置（审计 B5）：换设备/重装后不应静默丢失
      practiceExtras,
      userExtras,
      accompanimentExtras,
      chordSymbols,
      intervalPractice,
      chordProgression,
      focusMode,
      scalePractice,
    }
    const blob = new Blob([JSON.stringify(settings, null, 2)], { type: 'application/json' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = 'fretmaster-settings.json'
    a.click()
    URL.revokeObjectURL(url)
    toast.success(t('export_settings'))
  }, [language, chordScaleDisplay, noteAccidentalDisplay, theme, practiceTime, fretCount, metronomeBpm, metronomeBeats, inputGain, cooldownEnabled, cooldownDuration, confidenceThreshold, sensitivity, practicePlayback, practicePlaybackVolume, practicePlaybackOutputId, customChords, practiceExtras, userExtras, accompanimentExtras, chordSymbols, intervalPractice, chordProgression, focusMode, scalePractice, t])

  // 导入设置
  const importSettings = useCallback((file: File) => {
    const reader = new FileReader()
    reader.onload = (e) => {
      try {
        const settings = JSON.parse(e.target?.result as string)
        // 🚨 这里原先一律用 `||` 取缺省值，会把**合法的 0 / false 吞掉**：
        // `inputGain` 滑块 `min={0}`，导出 0 再导回就变成 1（`sensitivity` /
        // `confidenceThreshold` / `cooldownDuration` 同理），而用户完全看不出
        // 「设置没被还原」。改用「只认正确类型」的取值器：既不吃 0/false，
        // 也顺手挡掉手改 JSON 带来的 NaN / 错类型。
        const num = (v: unknown, fallback: number) =>
          typeof v === 'number' && Number.isFinite(v) ? v : fallback
        const bool = (v: unknown, fallback: boolean) => (typeof v === 'boolean' ? v : fallback)
        // 泛型 `<T extends string>` 是为了保住字面量联合类型（ThemeMode / 语言码…），
        // 否则返回值退化成 `string`、setter 不收。
        const str = <T extends string>(v: unknown, fallback: T): T =>
          typeof v === 'string' && v.length > 0 ? (v as T) : fallback

        // 🚨 语言码必须走**白名单**（2026-10-31 审计第 7 项）：`str()` 只校验"非空字符串"，
        //    手改过的文件里写 `"language": "ja"` 会被原样收下 ⇒ 译文表查不到 ⇒ 全站显示键名，
        //    且写进 localStorage 跨会话保留（用户连"去哪改回语言"都找不到）。
        //    未知语言码一律按 zh-CN 处理（`lib/i18n.ts` 的 tableOf 也有同样的兜底）。
        const language = normalizeLanguage(settings.language)
        setLanguage(language)
        setChordScaleDisplay(str(settings.chordScaleDisplay, language === 'en' ? 'english' : 'chinese'))
        setNoteAccidentalDisplay(str(settings.noteAccidentalDisplay, 'sharp'))
        setTheme(str(settings.theme, 'dark'))
        setPracticeTime(clampPracticeTime(num(settings.practiceTime, 60)))
        setFretCount(clampFretCount(num(settings.fretCount, 15)))
        setMetronomeBpm(clampMetronomeBpm(num(settings.metronomeBpm, 80)))
        // 拍号（#14）：走 store 的白名单校验 —— 旧版导出的设置文件里没有这个字段，
        // 手改过的文件也可能塞进 0 / NaN（会让可视化算出 NaN 拍号），这里统一收敛。
        setMetronomeBeatsPerMeasure(clampMetronomeBeats(num(settings.metronomeBeats, 4)))
        setInputGain(clampInputGain(num(settings.inputGain, 1)))
        setCooldownEnabled(bool(settings.cooldownEnabled, false))
        setCooldownDuration(clampCooldownDuration(num(settings.cooldownDuration, 1000)))
        setConfidenceThreshold(clampConfidenceThreshold(num(settings.confidenceThreshold, 0.8)))
        setSensitivity(clampSensitivity(num(settings.sensitivity, 0.5)))
        // 练习回放：旧版导出的文件没有这三个字段 ⇒ 走默认（关闭 / 默认音量 / 系统默认设备）。
        setPracticePlayback(bool(settings.practicePlayback, false))
        setPracticePlaybackVolume(
          num(settings.practicePlaybackVolume, PRACTICE_PLAYBACK_VOLUME_DEFAULT)
        )
        // 设备 id 允许为空串（= 系统默认），所以不能用 `str()` 的「非空」判定。
        setPracticePlaybackOutputId(
          typeof settings.practicePlaybackOutputId === 'string' ? settings.practicePlaybackOutputId : ''
        )
        if (Array.isArray(settings.customChords)) setCustomChords(settings.customChords)

        // ==================== 其余「用户意图」型设置（审计 B5） ====================
        // 旧版导出的文件没有这三个对象 ⇒ 各自保持默认，不会把用户的现有设置改坏。
        const practiceExtrasIn =
          settings.practiceExtras && typeof settings.practiceExtras === 'object'
            ? (settings.practiceExtras as Record<string, unknown>)
            : {}
        setReferenceFrequency(Math.min(460, Math.max(400, num(practiceExtrasIn.referenceFrequency, 440))))
        setPitchFindingTime(clampPracticeMinutes(num(practiceExtrasIn.pitchFindingTime, 5)))
        setFretZoneEnabled(bool(practiceExtrasIn.fretZoneEnabled, false))
        setFretZoneStart(Math.min(24, Math.max(0, Math.round(num(practiceExtrasIn.fretZoneStart, 0)))))
        setFretZoneSize(Math.min(24, Math.max(1, Math.round(num(practiceExtrasIn.fretZoneSize, 5)))))
        setFretZoneRandom(bool(practiceExtrasIn.fretZoneRandom, false))
        setOctaveShiftEnabled(bool(practiceExtrasIn.octaveShiftEnabled, false))
        if (typeof practiceExtrasIn.octaveShiftMode === 'string'
          && (OCTAVE_SHIFT_MODES as readonly string[]).includes(practiceExtrasIn.octaveShiftMode)) {
          setOctaveShiftMode(practiceExtrasIn.octaveShiftMode as (typeof OCTAVE_SHIFT_MODES)[number])
        }
        setWeaknessWeightedEnabled(bool(practiceExtrasIn.weaknessWeightedEnabled, false))

        const userExtrasIn =
          settings.userExtras && typeof settings.userExtras === 'object'
            ? (settings.userExtras as Record<string, unknown>)
            : {}
        if (typeof userExtrasIn.instrument === 'string'
          && (INSTRUMENT_IDS as readonly string[]).includes(userExtrasIn.instrument)) {
          setInstrument(userExtrasIn.instrument as (typeof INSTRUMENT_IDS)[number])
        }
        if (typeof userExtrasIn.fretboardStyle === 'string'
          && (FRETBOARD_STYLES as readonly string[]).includes(userExtrasIn.fretboardStyle)) {
          setFretboardStyle(userExtrasIn.fretboardStyle as (typeof FRETBOARD_STYLES)[number])
        }
        if (typeof userExtrasIn.pianoKeyboardStyle === 'string'
          && (PIANO_KEYBOARD_STYLES as readonly string[]).includes(userExtrasIn.pianoKeyboardStyle)) {
          setPianoKeyboardStyle(userExtrasIn.pianoKeyboardStyle as (typeof PIANO_KEYBOARD_STYLES)[number])
        }
        setShowAccuracy(bool(userExtrasIn.showAccuracy, true))
        setShowTimer(bool(userExtrasIn.showTimer, true))
        setConfirmTabSwitchWhilePlaying(bool(userExtrasIn.confirmTabSwitchWhilePlaying, true))

        const accompanimentExtrasIn =
          settings.accompanimentExtras && typeof settings.accompanimentExtras === 'object'
            ? (settings.accompanimentExtras as Record<string, unknown>)
            : {}
        setAccompanimentEnabled(bool(accompanimentExtrasIn.enabled, true))
        if (isAccompanimentStyleId(accompanimentExtrasIn.style)) {
          setAccompanimentStyle(accompanimentExtrasIn.style)
        }
        setAccompanimentVolume(
          Math.min(100, Math.max(0, num(accompanimentExtrasIn.volume, ACCOMPANIMENT_VOLUME_DEFAULT)))
        )
        setAccompanimentHalfSpeed(bool(accompanimentExtrasIn.halfSpeed, true))

        // ==================== 五类「整块配置」（审计 B5 剩余） ====================
        // 只写**通过白名单/类型校验**的字段：旧版文件里没有这些键时整块跳过，
        // 不会把用户现有设置改坏。
        const obj = (v: unknown): Record<string, unknown> =>
          v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {}
        const oneOf = <T extends string>(v: unknown, allowed: readonly T[]): T | undefined =>
          typeof v === 'string' && (allowed as readonly string[]).includes(v) ? (v as T) : undefined

        const cs = obj(settings.chordSymbols)
        const chordSymbolsPartial: Partial<ChordSymbolSettings> = {}
        const minorSymbol = oneOf(cs.minorSymbol, ['m', '-', 'min'] as const)
        if (minorSymbol) chordSymbolsPartial.minorSymbol = minorSymbol
        const minor7flat5Symbol = oneOf(cs.minor7flat5Symbol, ['m7b5', 'ø7', 'half-dim'] as const)
        if (minor7flat5Symbol) chordSymbolsPartial.minor7flat5Symbol = minor7flat5Symbol
        const dominant7flat9Symbol = oneOf(cs.dominant7flat9Symbol, ['7b9', '7♭9', '7-9'] as const)
        if (dominant7flat9Symbol) chordSymbolsPartial.dominant7flat9Symbol = dominant7flat9Symbol
        if (typeof cs.useUnicode === 'boolean') chordSymbolsPartial.useUnicode = cs.useUnicode
        if (typeof cs.useJazzNotation === 'boolean') chordSymbolsPartial.useJazzNotation = cs.useJazzNotation
        const sevenFlatNineScaleChoice = oneOf(cs.sevenFlatNineScaleChoice, [
          'altered', 'diminishedWholeHalf', 'diminishedHalfWhole',
        ] as const)
        if (sevenFlatNineScaleChoice) chordSymbolsPartial.sevenFlatNineScaleChoice = sevenFlatNineScaleChoice
        const majorSeventhSymbol = oneOf(cs.majorSeventhSymbol, ['maj7', 'delta'] as const)
        if (majorSeventhSymbol) chordSymbolsPartial.majorSeventhSymbol = majorSeventhSymbol
        if (Object.keys(chordSymbolsPartial).length > 0) setChordSymbolSettings(chordSymbolsPartial)

        const ip = obj(settings.intervalPractice)
        const intervalPartial: Partial<IntervalPracticeSettings> = {}
        if (Array.isArray(ip.selectedIntervals)) {
          const onlyNumbers = ip.selectedIntervals.filter(
            (n): n is number => typeof n === 'number' && Number.isFinite(n)
          )
          if (onlyNumbers.length > 0) intervalPartial.selectedIntervals = onlyNumbers
        }
        const rootMode = oneOf(ip.rootMode, ['fixed', 'random'] as const)
        if (rootMode) intervalPartial.rootMode = rootMode
        if (typeof ip.rootNote === 'string' && NOTES.includes(ip.rootNote)) {
          intervalPartial.rootNote = ip.rootNote
        }
        if (typeof ip.findRootFirst === 'boolean') intervalPartial.findRootFirst = ip.findRootFirst
        if (typeof ip.addRootBack === 'boolean') intervalPartial.addRootBack = ip.addRootBack
        const direction = oneOf(ip.direction, ['up', 'down', 'random', 'either'] as const)
        if (direction) intervalPartial.direction = direction
        if (typeof ip.randomizeOrder === 'boolean') intervalPartial.randomizeOrder = ip.randomizeOrder
        if (typeof ip.autoAdvance === 'boolean') intervalPartial.autoAdvance = ip.autoAdvance
        if (typeof ip.practiceDuration === 'number' && Number.isFinite(ip.practiceDuration)) {
          intervalPartial.practiceDuration = Math.min(3600, Math.max(1, Math.round(ip.practiceDuration)))
        }
        if (typeof ip.fretboardDuration === 'number' && Number.isFinite(ip.fretboardDuration)) {
          intervalPartial.fretboardDuration = Math.min(3600, Math.max(1, Math.round(ip.fretboardDuration)))
        }
        if (Object.keys(intervalPartial).length > 0) setIntervalPracticeSettings(intervalPartial)

        const cp = obj(settings.chordProgression)
        const chordProgressionPartial: Partial<ChordProgressionSettings> = {}
        if (typeof cp.selectedSongId === 'string') chordProgressionPartial.selectedSongId = cp.selectedSongId
        if (typeof cp.selectedLevelId === 'string') chordProgressionPartial.selectedLevelId = cp.selectedLevelId
        if (typeof cp.progressionKey === 'string' && NOTES.includes(cp.progressionKey)) {
          chordProgressionPartial.progressionKey = cp.progressionKey
        }
        const playOrder = oneOf(cp.playOrder, ['asc', 'desc', 'random'] as const)
        if (playOrder) chordProgressionPartial.playOrder = playOrder
        if (typeof cp.shouldRepeat === 'boolean') chordProgressionPartial.shouldRepeat = cp.shouldRepeat
        if (typeof cp.shouldVoiceLead === 'boolean') chordProgressionPartial.shouldVoiceLead = cp.shouldVoiceLead
        if (typeof cp.randomizeKeyOnRepeat === 'boolean') {
          chordProgressionPartial.randomizeKeyOnRepeat = cp.randomizeKeyOnRepeat
        }
        const songSortOption = oneOf(cp.songSortOption, [
          'titleAsc', 'titleDesc', 'styleAsc', 'styleDesc',
        ] as const)
        if (songSortOption) chordProgressionPartial.songSortOption = songSortOption
        if (Object.keys(chordProgressionPartial).length > 0) {
          setChordProgressionSettings(chordProgressionPartial)
        }

        // 🚨 focusMode 的 `enabled` 属于「设备/会话意图」，**不导出也不导入** ——
        //    否则在 A 设备开着 Focus，换到 B 设备一导入就自动进全屏专注模式。
        const fm = obj(settings.focusMode)
        const focusModePartial: Partial<FocusModeSettings> = {}
        if (typeof fm.targetDuration === 'number' && Number.isFinite(fm.targetDuration)) {
          focusModePartial.targetDuration = Math.min(3600, Math.max(1, Math.round(fm.targetDuration)))
        }
        for (const key of [
          'enableWakeLock', 'enableFullscreen', 'showTimer', 'showProgress', 'dimBackground', 'hideDistractions',
        ] as const) {
          if (typeof fm[key] === 'boolean') focusModePartial[key] = fm[key]
        }
        if (Object.keys(focusModePartial).length > 0) setFocusModeSettings(focusModePartial)

        const sp = obj(settings.scalePractice)
        const scalePartial: Partial<ScalePracticeSettings> = {}
        if (typeof sp.scaleKey === 'string' && NOTES.includes(sp.scaleKey)) scalePartial.scaleKey = sp.scaleKey
        if (typeof sp.isScaleKeyRandom === 'boolean') scalePartial.isScaleKeyRandom = sp.isScaleKeyRandom
        if (typeof sp.selectedScaleCategory === 'string') {
          scalePartial.selectedScaleCategory = sp.selectedScaleCategory
        }
        if (Array.isArray(sp.selectedScales)) {
          const names = sp.selectedScales.filter((n): n is string => typeof n === 'string' && n.length > 0)
          if (names.length > 0) scalePartial.selectedScales = names
        }
        const scaleDirection = oneOf(sp.scaleDirection, ['up', 'down', 'up_down', 'random'] as const)
        if (scaleDirection) scalePartial.scaleDirection = scaleDirection
        const scaleRootMovement = oneOf(sp.scaleRootMovement, [
          'static', 'random', 'upSemiTone', 'downSemiTone', 'circleOfFifths', 'circleOfFourths',
        ] as const)
        if (scaleRootMovement) scalePartial.scaleRootMovement = scaleRootMovement
        if (typeof sp.scalePracticeSequence === 'string') {
          scalePartial.scalePracticeSequence = sp.scalePracticeSequence
        }
        const scalePickerMode = oneOf(sp.scalePickerMode, ['random', 'sequential'] as const)
        if (scalePickerMode) scalePartial.scalePickerMode = scalePickerMode
        if (Object.keys(scalePartial).length > 0) setScalePracticeSettings(scalePartial)

        toast.success(t('import_success'))
      } catch {
        toast.error(t('error_occurred'))
      }
    }
    reader.readAsText(file)
  }, [setChordScaleDisplay, setConfidenceThreshold, setCooldownDuration, setCooldownEnabled, setFretCount, setInputGain, setLanguage, setMetronomeBpm, setMetronomeBeatsPerMeasure, setNoteAccidentalDisplay, setPracticeTime, setSensitivity, setTheme, setCustomChords, setPracticePlayback, setPracticePlaybackVolume, setPracticePlaybackOutputId, setReferenceFrequency, setFretZoneEnabled, setFretZoneStart, setFretZoneSize, setFretZoneRandom, setOctaveShiftEnabled, setOctaveShiftMode, setWeaknessWeightedEnabled, setInstrument, setFretboardStyle, setPianoKeyboardStyle, setShowAccuracy, setShowTimer, setConfirmTabSwitchWhilePlaying, setAccompanimentEnabled, setAccompanimentStyle, setAccompanimentVolume, setAccompanimentHalfSpeed, setPitchFindingTime, setChordSymbolSettings, setIntervalPracticeSettings, setChordProgressionSettings, setFocusModeSettings, setScalePracticeSettings, t])

  // 重置设置 —— 摆在收音域之后，因为它要调用 hook 返回的 `clearNoiseFloor`。
  // （放在声明之前会让 deps 数组在渲染期读到未初始化的绑定 ⇒ TDZ。）
  const resetSettings = useCallback(() => {
    resetSettingsAction()
    // 校准记录是 audio slice 的字段，会跟着一起回默认 ⇒ 运行中的收音链路也要回默认，
    // 否则会出现「设置已重置，门限却还按着之前那间屋子的底噪走」。
    // 两条路径（worklet 传 null + TS 侧 resetPitchDetectionState）的细节见
    // hooks/use-audio-input.ts::clearNoiseFloor。
    clearNoiseFloor()
    // 单音全指板的配置不在 store 里（走 `fretmaster.single-note.v1`），
    // 但文案承诺「恢复所有设置」⇒ 必须一起恢复（审计 B3）。
    resetSingleNoteConfig?.()
    // P3-4：重置成功的提示必须用**结果**文案，不能复用按钮的前置说明
    //（`reset_settings_hint` 是「点击重置按钮将恢复…」，出现在成功 toast 里语义矛盾）。
    toast.success(t('settings_reset_done'))
  }, [resetSettingsAction, t, clearNoiseFloor, resetSingleNoteConfig])

  return { saveSettings, exportSettings, importSettings, resetSettings }
}
