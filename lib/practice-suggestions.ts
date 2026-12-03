export type InstrumentType =
  | 'six_string_guitar'
  | 'six_string_fourths'
  | 'seven_string_guitar'
  | 'seven_string_fourths'
  | 'four_string_bass'
  | 'five_string_bass'
  | 'b_flat_horn'
  | 'e_flat_horn'
  | 'concert_pitch'
  | 'concert_pitch_minus_one'

// 乐器指板配置：弦数、调弦（高音→低音，半音值）、开放音名、默认品数
// 半音值约定: C=0, C♯=1, D=2, D♯=3, E=4, F=5, F♯=6, G=7, G♯=8, A=9, A♯=10, B=11
export interface InstrumentConfig {
  stringCount: number
  // 高音弦 → 低音弦的开放音半音值，用于指板音名计算与渲染迭代
  tuning: number[]
  defaultFretCount: number
  // 最低空弦的**实际发声音高**（Hz）。必须显式给出：调弦数组里的半音值只有音级、
  // 没有八度，同一音级（如 E）在不同乐器上可能是 E1(贝斯 41.20)/E2(吉他 82.41)/E4(329.63)，
  // 靠启发式无法区分。音高检测的下限按它推导（见 detectFloorForLowestHz）。
  lowestStringHz: number
}

export const INSTRUMENT_CONFIG: Record<InstrumentType, InstrumentConfig> = {
  // 六弦吉他标准调弦 E B G D A E（高→低）
  six_string_guitar: {
    lowestStringHz: 82.41,
    stringCount: 6,
    tuning: [4, 11, 7, 2, 9, 4],
    defaultFretCount: 15,
  },
  // 六弦四度调弦 E A D G C F（高→低，全部纯四度）
  six_string_fourths: {
    lowestStringHz: 87.31,
    stringCount: 6,
    tuning: [4, 9, 2, 7, 0, 5],
    defaultFretCount: 15,
  },
  // 七弦吉他标准调弦 E B G D A E B（高→低，加低 B）
  seven_string_guitar: {
    lowestStringHz: 61.74,
    stringCount: 7,
    tuning: [4, 11, 7, 2, 9, 4, 11],
    defaultFretCount: 15,
  },
  // 七弦四度调弦 E A D G C F B（高→低，全部纯四度）
  seven_string_fourths: {
    lowestStringHz: 61.74,
    stringCount: 7,
    tuning: [4, 9, 2, 7, 0, 5, 11],
    defaultFretCount: 15,
  },
  // 四弦贝斯标准调弦 G D A E（高→低）
  four_string_bass: {
    lowestStringHz: 41.2,
    stringCount: 4,
    tuning: [7, 2, 9, 4],
    defaultFretCount: 15,
  },
  // 五弦贝斯标准调弦 G D A E B（高→低，加低 B）
  five_string_bass: {
    lowestStringHz: 30.87,
    stringCount: 5,
    tuning: [7, 2, 9, 4, 11],
    defaultFretCount: 15,
  },
  // 管乐器/音乐会音高乐器无真实指板，复用六弦吉他配置以保持 UI 可用
  b_flat_horn: {
    lowestStringHz: 82.41,
    stringCount: 6,
    tuning: [4, 11, 7, 2, 9, 4],
    defaultFretCount: 15,
  },
  e_flat_horn: {
    lowestStringHz: 82.41,
    stringCount: 6,
    tuning: [4, 11, 7, 2, 9, 4],
    defaultFretCount: 15,
  },
  concert_pitch: {
    lowestStringHz: 82.41,
    stringCount: 6,
    tuning: [4, 11, 7, 2, 9, 4],
    defaultFretCount: 15,
  },
  concert_pitch_minus_one: {
    lowestStringHz: 82.41,
    stringCount: 6,
    tuning: [4, 11, 7, 2, 9, 4],
    defaultFretCount: 15,
  },
}

/**
 * 取当前乐器的指板配置（未知乐器名一律回退到标准六弦）。
 *
 * 🚨 唯一入口：各处**不要**再各写一份 `INSTRUMENT_CONFIG[x] || INSTRUMENT_CONFIG.six_string_guitar`。
 * 指板渲染必须从这一个配置同时取「弦数」与「调弦」—— 曾因一处取 `stringCount`、
 * 另一处取模块级全局 `getStringTuning()`，单个组件挂载时会画出「分隔线数 ≠ 行数」的指板。
 *
 * `INSTRUMENT_CONFIG` 只覆盖 `InstrumentType`，但 `user.instrument` 来自持久化存储，
 * 可能是旧版本写入的、或用户手改的任意字符串 ⇒ 参数收 `string` 而非 `InstrumentType`。
 *
 * @param lowestMidiOverride 用户自定义的**最低空弦** MIDI 音高（Drop D = 38 = D2）。
 *   给了有效值就覆盖预设的最低弦：`tuning` 末位随之改（指板音名要对得上），
 *   `lowestStringHz` 按 MIDI 精确换算 —— 音高检测下限、YIN 门限、分析窗全长在它上面。
 */
/**
 * 由预设推出「每根弦的 MIDI 音高」（高音弦 → 低音弦）。
 *
 * 为什么要推：预设只存了 `lowestStringHz`（带八度的唯一一根）与 `tuning`（只有音级）。
 * 自定义调弦的编辑器需要每根弦的完整八度，这里从最低弦向上按音级递推
 * （每条弦取「比下一根更高的最小同音级」），与真实乐器的相邻弦关系一致。
 */
export function deriveTuningMidis(base: InstrumentConfig): number[] {
  const count = base.stringCount
  const midis = new Array<number>(count)
  let current = frequencyToNearestMidi(base.lowestStringHz)
  midis[count - 1] = current
  for (let i = count - 2; i >= 0; i--) {
    const pitchClass = ((base.tuning[i] % 12) + 12) % 12
    let next = current + 1
    // 相邻弦的音级差最多一个八度；上限 24 只是防御死循环（坏数据）
    while (((next % 12) + 12) % 12 !== pitchClass && next < current + 24) next++
    midis[i] = next
    current = next
  }
  return midis
}

export function resolveInstrumentConfig(instrument: string, stringMidis?: number[]): InstrumentConfig {
  const base = (INSTRUMENT_CONFIG as Record<string, InstrumentConfig | undefined>)[instrument]
    ?? INSTRUMENT_CONFIG.six_string_guitar
  if (!Array.isArray(stringMidis) || stringMidis.length !== base.stringCount) return base

  const midis = stringMidis.map((m) => Math.round(m))
  // 合理范围：C0(12) ~ C7(96)。任一弦越界视为坏数据（旧版本/手改 store），整组按预设处理
  if (midis.some((m) => !Number.isFinite(m) || m < 12 || m > 96)) return base

  // tuning 是「高音弦 → 低音弦」的音级；lowestStringHz 只取最低弦（tuning 末位）
  return {
    ...base,
    tuning: midis.map((m) => ((m % 12) + 12) % 12),
    lowestStringHz: midiToFrequency(midis[midis.length - 1]),
  }
}

/** MIDI 音高 → 频率（A4 = 69 = 440Hz） */
export function midiToFrequency(midi: number): number {
  return 440 * Math.pow(2, (midi - 69) / 12)
}

/** 频率 → 最近的 MIDI 音高（用于把预设的 lowestStringHz 反算成可编辑的音名/八度） */
export function frequencyToNearestMidi(freq: number): number {
  if (!Number.isFinite(freq) || freq <= 0) return 69
  return Math.round(69 + 12 * Math.log2(freq / 440))
}

/** MIDI 音高 → 音名（升号记法，与调音器/指板一致） */
export function midiToNoteName(midi: number): string {
  const names = ['C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'A♯', 'B']
  return names[((midi % 12) + 12) % 12]
}

/** MIDI 音高 → 八度（C4 = 60 所在八度为 4，与 MIDI 惯例一致） */
export function midiToOctave(midi: number): number {
  return Math.floor(midi / 12) - 1
}

/** 由音名（0=C..11=B）与八度拼回 MIDI 音高 */
export function pitchClassOctaveToMidi(pitchClass: number, octave: number): number {
  const pc = ((pitchClass % 12) + 12) % 12
  return (octave + 1) * 12 + pc
}

export interface PracticeSuggestion {
  id: string
  text: string
  textZh: string
  category: 'technique' | 'theory' | 'ear_training' | 'creativity'
}

export const PRACTICE_SUGGESTIONS: Record<InstrumentType, PracticeSuggestion[]> = {
  six_string_guitar: [
    { id: 'g1', text: 'Practice finding the root note on all 6 strings', textZh: '练习在所有6根弦上找到根音', category: 'technique' },
    { id: 'g2', text: 'Work on your interval recognition starting from the 6th string', textZh: '从第6弦开始练习音程识别', category: 'ear_training' },
    { id: 'g3', text: 'Practice arpeggios starting from different chord tones', textZh: '从不同的和弦音开始练习琶音', category: 'technique' },
    { id: 'g4', text: 'Try playing scales in different positions on the neck', textZh: '尝试在指板不同位置演奏音阶', category: 'technique' },
    { id: 'g5', text: 'Practice voice leading between chord changes', textZh: '练习和弦转换之间的声部连接', category: 'theory' },
    { id: 'g6', text: 'Work on finding chord tones by ear', textZh: '练习通过听力找到和弦音', category: 'ear_training' },
    { id: 'g7', text: 'Practice playing intervals in different octaves', textZh: '练习在不同八度演奏音程', category: 'technique' },
    { id: 'g8', text: 'Try improvising using only chord tones', textZh: '尝试只使用和弦音进行即兴', category: 'creativity' },
    { id: 'g9', text: 'Practice scales with different rhythmic patterns', textZh: '用不同的节奏模式练习音阶', category: 'technique' },
    { id: 'g10', text: 'Work on connecting scale positions across the fretboard', textZh: '练习连接指板上的音阶位置', category: 'technique' },
    { id: 'g11', text: 'Practice finding the 3rd and 7th of each chord', textZh: '练习找到每个和弦的三音和七音', category: 'theory' },
    { id: 'g12', text: 'Try playing melodies by ear and finding them on the fretboard', textZh: '尝试通过听力演奏旋律并在指板上找到它们', category: 'ear_training' },
    { id: 'g13', text: 'Practice the cycle of 5ths with chord tones', textZh: '用和弦音练习五度圈', category: 'theory' },
    { id: 'g14', text: 'Work on your pentatonic vocabulary in all keys', textZh: '练习所有调的五声音阶词汇', category: 'technique' },
    { id: 'g15', text: 'Practice hearing and playing chord progressions', textZh: '练习听辨和演奏和弦进行', category: 'ear_training' },
  ],
  six_string_fourths: [
    { id: 'f1', text: 'Explore the symmetrical patterns of fourths tuning', textZh: '探索四度调弦的对称模式', category: 'theory' },
    { id: 'f2', text: 'Practice scales using consistent finger patterns', textZh: '使用一致的指法模式练习音阶', category: 'technique' },
    { id: 'f3', text: 'Work on chord voicings that take advantage of fourths tuning', textZh: '练习利用四度调弦的和弦指法', category: 'technique' },
    { id: 'f4', text: 'Practice interval recognition across all strings', textZh: '练习所有弦上的音程识别', category: 'ear_training' },
    { id: 'f5', text: 'Try playing the same lick in different positions', textZh: '尝试在不同位置演奏相同的乐句', category: 'technique' },
    { id: 'f6', text: 'Work on visualizing the fretboard symmetrically', textZh: '练习对称地可视化指板', category: 'theory' },
    { id: 'f7', text: 'Practice arpeggios using the consistent string spacing', textZh: '利用一致的弦距练习琶音', category: 'technique' },
    { id: 'f8', text: 'Explore chord melody possibilities', textZh: '探索和弦旋律的可能性', category: 'creativity' },
  ],
  seven_string_guitar: [
    { id: 's1', text: 'Practice finding root notes on the low B string', textZh: '练习在低音B弦上找到根音', category: 'technique' },
    { id: 's2', text: 'Work on integrating the 7th string into your scales', textZh: '练习将第7弦融入音阶', category: 'technique' },
    { id: 's3', text: 'Practice chord voicings using the extended range', textZh: '利用扩展音域练习和弦指法', category: 'technique' },
    { id: 's4', text: 'Work on interval recognition including the low B', textZh: '练习包括低音B在内的音程识别', category: 'ear_training' },
    { id: 's5', text: 'Practice arpeggios starting from the 7th string', textZh: '从第7弦开始练习琶音', category: 'technique' },
    { id: 's6', text: 'Explore the extended range for chord melody', textZh: '探索扩展音域用于和弦旋律', category: 'creativity' },
    { id: 's7', text: 'Work on connecting positions across 7 strings', textZh: '练习连接7根弦的位置', category: 'technique' },
    { id: 's8', text: 'Practice finding chord tones on the extended range', textZh: '练习在扩展音域上找到和弦音', category: 'ear_training' },
  ],
  seven_string_fourths: [
    { id: 'sf1', text: 'Practice scales across all 7 strings with consistent patterns', textZh: '用一致的模式练习所有7根弦的音阶', category: 'technique' },
    { id: 'sf2', text: 'Work on chord voicings using fourths tuning extended range', textZh: '利用四度调弦扩展音域练习和弦指法', category: 'technique' },
    { id: 'sf3', text: 'Explore the symmetry of 7 strings in fourths', textZh: '探索7弦四度调弦的对称性', category: 'theory' },
    { id: 'sf4', text: 'Practice interval recognition across 7 strings', textZh: '练习7根弦上的音程识别', category: 'ear_training' },
    { id: 'sf5', text: 'Work on arpeggios using the extended range', textZh: '利用扩展音域练习琶音', category: 'technique' },
    { id: 'sf6', text: 'Practice voice leading with extended range chords', textZh: '用扩展音域和弦练习声部连接', category: 'theory' },
  ],
  four_string_bass: [
    { id: 'b1', text: 'Practice finding root notes in different positions', textZh: '练习在不同位置找到根音', category: 'technique' },
    { id: 'b2', text: 'Work on walking bass lines using chord tones', textZh: '用和弦音练习行走低音线', category: 'creativity' },
    { id: 'b3', text: 'Practice arpeggios starting from each string', textZh: '从每根弦开始练习琶音', category: 'technique' },
    { id: 'b4', text: 'Work on interval recognition on the bass', textZh: '练习贝斯上的音程识别', category: 'ear_training' },
    { id: 'b5', text: 'Practice scales in one position across all strings', textZh: '在一个位置练习所有弦的音阶', category: 'technique' },
    { id: 'b6', text: 'Work on connecting chord tones smoothly', textZh: '练习平滑连接和弦音', category: 'technique' },
    { id: 'b7', text: 'Practice playing the 3rd and 7th of each chord', textZh: '练习演奏每个和弦的三音和七音', category: 'theory' },
    { id: 'b8', text: 'Work on hearing and playing chord progressions', textZh: '练习听辨和演奏和弦进行', category: 'ear_training' },
    { id: 'b9', text: 'Practice creating bass lines from chord symbols', textZh: '练习从和弦符号创建低音线', category: 'creativity' },
    { id: 'b10', text: 'Work on your time feel with chord tone exercises', textZh: '用和弦音练习时间感', category: 'technique' },
  ],
  five_string_bass: [
    { id: 'b5_1', text: 'Practice finding root notes on the low B string', textZh: '练习在低音B弦上找到根音', category: 'technique' },
    { id: 'b5_2', text: 'Work on integrating the 5th string into your playing', textZh: '练习将第5弦融入演奏', category: 'technique' },
    { id: 'b5_3', text: 'Practice scales across all 5 strings', textZh: '练习所有5根弦的音阶', category: 'technique' },
    { id: 'b5_4', text: 'Work on chord voicings using the extended range', textZh: '利用扩展音域练习和弦指法', category: 'technique' },
    { id: 'b5_5', text: 'Practice arpeggios starting from the low B', textZh: '从低音B开始练习琶音', category: 'technique' },
    { id: 'b5_6', text: 'Work on walking bass lines in lower registers', textZh: '在低音区练习行走低音线', category: 'creativity' },
    { id: 'b5_7', text: 'Practice interval recognition including the low B', textZh: '练习包括低音B在内的音程识别', category: 'ear_training' },
    { id: 'b5_8', text: 'Work on connecting positions across 5 strings', textZh: '练习连接5根弦的位置', category: 'technique' },
  ],
  b_flat_horn: [
    { id: 'h1', text: 'Practice transposing exercises to concert pitch', textZh: '练习将练习转调到音乐会音高', category: 'theory' },
    { id: 'h2', text: 'Work on hearing intervals in Bb transposition', textZh: '练习Bb转调中的音程听辨', category: 'ear_training' },
    { id: 'h3', text: 'Practice scales in all keys with transposition', textZh: '用转调练习所有调的音阶', category: 'technique' },
    { id: 'h4', text: 'Work on chord tone recognition in transposed keys', textZh: '练习转调后的和弦音识别', category: 'ear_training' },
    { id: 'h5', text: 'Practice arpeggios with Bb transposition in mind', textZh: '练习琶音时考虑Bb转调', category: 'technique' },
    { id: 'h6', text: 'Work on sight-reading with transposition', textZh: '练习带转调的视奏', category: 'technique' },
  ],
  e_flat_horn: [
    { id: 'he1', text: 'Practice transposing exercises to concert pitch', textZh: '练习将练习转调到音乐会音高', category: 'theory' },
    { id: 'he2', text: 'Work on hearing intervals in Eb transposition', textZh: '练习Eb转调中的音程听辨', category: 'ear_training' },
    { id: 'he3', text: 'Practice scales in all keys with transposition', textZh: '用转调练习所有调的音阶', category: 'technique' },
    { id: 'he4', text: 'Work on chord tone recognition in transposed keys', textZh: '练习转调后的和弦音识别', category: 'ear_training' },
    { id: 'he5', text: 'Practice arpeggios with Eb transposition in mind', textZh: '练习琶音时考虑Eb转调', category: 'technique' },
    { id: 'he6', text: 'Work on sight-reading with transposition', textZh: '练习带转调的视奏', category: 'technique' },
  ],
  concert_pitch: [
    { id: 'c1', text: 'Practice finding notes across your instrument range', textZh: '练习在乐器音域范围内找到音符', category: 'technique' },
    { id: 'c2', text: 'Work on interval recognition in all registers', textZh: '练习所有音域的音程识别', category: 'ear_training' },
    { id: 'c3', text: 'Practice scales in all keys', textZh: '练习所有调的音阶', category: 'technique' },
    { id: 'c4', text: 'Work on chord tone recognition', textZh: '练习和弦音识别', category: 'ear_training' },
    { id: 'c5', text: 'Practice arpeggios in all keys', textZh: '练习所有调的琶音', category: 'technique' },
    { id: 'c6', text: 'Work on connecting chord tones melodically', textZh: '练习旋律性地连接和弦音', category: 'creativity' },
    { id: 'c7', text: 'Practice hearing and playing chord progressions', textZh: '练习听辨和演奏和弦进行', category: 'ear_training' },
    { id: 'c8', text: 'Work on improvisation using chord tones', textZh: '用和弦音练习即兴', category: 'creativity' },
  ],
  concert_pitch_minus_one: [
    { id: 'cm1', text: 'Practice transposing down one semitone', textZh: '练习向下移调一个半音', category: 'theory' },
    { id: 'cm2', text: 'Work on interval recognition with -1 transposition', textZh: '练习-1移调中的音程识别', category: 'ear_training' },
    { id: 'cm3', text: 'Practice scales with transposition in mind', textZh: '练习带移调的音阶', category: 'technique' },
    { id: 'cm4', text: 'Work on chord tone recognition in transposed keys', textZh: '练习移调后的和弦音识别', category: 'ear_training' },
    { id: 'cm5', text: 'Practice arpeggios with transposition', textZh: '练习带移调的琶音', category: 'technique' },
    { id: 'cm6', text: 'Work on sight-reading with transposition', textZh: '练习带移调的视奏', category: 'technique' },
  ],
}
