// 伴奏音色（#5）：鼓 + 贝斯的**合成**版本。
//
// 为什么不加载采样：
//  ① 离线/静态导出环境下要多带一堆音频文件，而这里只需要「有没有律动」，音色够用即可；
//  ② 合成器完全由参数控制，音量/力度/时值都统一走 `masterGain × velocity`，
//     不会出现「采样峰值不同导致某件鼓特别响」这类问题。
//
// 🚨 所有函数都接收**音频时钟时刻** `when`（`AudioContext.currentTime` 的时间轴），
// 由 `hooks/use-metronome-scheduler.ts` 的 lookahead 提前排程 —— 不要在内部用
// `ctx.currentTime` 立即发声，那会让鼓/贝斯与节拍器逐拍漂移。
import { logger } from '@/lib/logger'
import { scheduleGuitarChord, getGuitarSamples, pickGuitarSample } from '@/lib/guitar-sound'
import type { DrumInstrument } from '@/lib/style-patterns'

/** 噪声源长度（秒）：打一次军鼓/踩镲最多用几十毫秒，1 秒足够，且只需生成一次。 */
const NOISE_SECONDS = 1
const noiseByContext = new WeakMap<BaseAudioContext, AudioBuffer>()

/** 每个 ctx 只生成一次白噪声（军鼓 / 踩镲 / ride 共用）。 */
function getNoiseBuffer(ctx: BaseAudioContext): AudioBuffer {
  const cached = noiseByContext.get(ctx)
  if (cached) return cached
  const buffer = ctx.createBuffer(1, Math.floor(ctx.sampleRate * NOISE_SECONDS), ctx.sampleRate)
  const data = buffer.getChannelData(0)
  for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1
  noiseByContext.set(ctx, buffer)
  return buffer
}

const clamp01 = (v: number) => Math.min(1, Math.max(0, Number.isFinite(v) ? v : 0))

/**
 * 排一记鼓。
 * @param when        音频时钟时刻（秒）
 * @param velocity    hit 表里的力度（0..1）
 * @param masterGain  伴奏音量百分比换算出的总增益（0..1）
 */
export function scheduleDrumHit(
  ctx: BaseAudioContext,
  when: number,
  instrument: DrumInstrument,
  velocity: number,
  masterGain: number,
  /** 输出节点：Jam 传混音总线，练习/测试缺省直连 destination */
  destination: AudioNode = ctx.destination
): void {
  const level = clamp01(velocity) * clamp01(masterGain)
  if (level <= 0) return

  if (instrument === 'kick') {
    // 底鼓：正弦从 150Hz 掉到 45Hz（「咚」）+ 极短的高频 click（「击槌」）
    // 只有正弦会很「808」；那一下 click 才是「真鼓被敲到」的听感来源。
    const osc = ctx.createOscillator()
    const gain = ctx.createGain()
    osc.type = 'sine'
    osc.frequency.setValueAtTime(150, when)
    osc.frequency.exponentialRampToValueAtTime(45, when + 0.09)
    osc.connect(gain)
    gain.connect(destination)
    gain.gain.setValueAtTime(level * 0.8, when)
    gain.gain.exponentialRampToValueAtTime(0.0001, when + 0.18)
    osc.start(when)
    osc.stop(when + 0.2)

    const click = ctx.createBufferSource()
    click.buffer = getNoiseBuffer(ctx)
    const clickFilter = ctx.createBiquadFilter()
    const clickGain = ctx.createGain()
    clickFilter.type = 'highpass'
    clickFilter.frequency.setValueAtTime(2500, when)
    click.connect(clickFilter)
    clickFilter.connect(clickGain)
    clickGain.connect(destination)
    clickGain.gain.setValueAtTime(level * 0.18, when)
    clickGain.gain.exponentialRampToValueAtTime(0.0001, when + 0.012)
    click.start(when)
    click.stop(when + 0.02)
    return
  }

  if (instrument === 'snare') {
    // 军鼓 = 噪声（中高频「沙」）+ 180Hz 鼓腔 + 330Hz 泛音（两条 body 才像真鼓）
    const noise = ctx.createBufferSource()
    noise.buffer = getNoiseBuffer(ctx)
    const filter = ctx.createBiquadFilter()
    const gain = ctx.createGain()
    filter.type = 'bandpass'
    filter.frequency.setValueAtTime(1800, when)
    filter.Q.setValueAtTime(0.8, when)
    noise.connect(filter)
    filter.connect(gain)
    gain.connect(destination)
    gain.gain.setValueAtTime(level * 0.42, when)
    gain.gain.exponentialRampToValueAtTime(0.0001, when + 0.19)
    noise.start(when)
    noise.stop(when + 0.21)

    const body = ctx.createOscillator()
    const bodyGain = ctx.createGain()
    body.type = 'triangle'
    body.frequency.setValueAtTime(180, when)
    body.connect(bodyGain)
    bodyGain.connect(destination)
    bodyGain.gain.setValueAtTime(level * 0.15, when)
    bodyGain.gain.exponentialRampToValueAtTime(0.0001, when + 0.08)
    body.start(when)
    body.stop(when + 0.1)

    const overtone = ctx.createOscillator()
    const overtoneGain = ctx.createGain()
    overtone.type = 'triangle'
    overtone.frequency.setValueAtTime(330, when)
    overtone.connect(overtoneGain)
    overtoneGain.connect(destination)
    overtoneGain.gain.setValueAtTime(level * 0.08, when)
    overtoneGain.gain.exponentialRampToValueAtTime(0.0001, when + 0.05)
    overtone.start(when)
    overtone.stop(when + 0.06)
    return
  }

  if (instrument === 'hat') {
    // 踩镲：高通噪声，极短
    const noise = ctx.createBufferSource()
    noise.buffer = getNoiseBuffer(ctx)
    const filter = ctx.createBiquadFilter()
    const gain = ctx.createGain()
    filter.type = 'highpass'
    filter.frequency.setValueAtTime(7500, when)
    noise.connect(filter)
    filter.connect(gain)
    gain.connect(destination)
    gain.gain.setValueAtTime(level * 0.26, when)
    gain.gain.exponentialRampToValueAtTime(0.0001, when + 0.05)
    noise.start(when)
    noise.stop(when + 0.06)
    return
  }

  // ride：带通噪声 + 较长衰减，比踩镲「金属、绵长」
  const noise = ctx.createBufferSource()
  noise.buffer = getNoiseBuffer(ctx)
  const filter = ctx.createBiquadFilter()
  const gain = ctx.createGain()
  filter.type = 'bandpass'
  filter.frequency.setValueAtTime(6500, when)
  filter.Q.setValueAtTime(1.2, when)
  noise.connect(filter)
  filter.connect(gain)
  gain.connect(destination)
  gain.gain.setValueAtTime(level * 0.2, when)
  gain.gain.exponentialRampToValueAtTime(0.0001, when + 0.36)
  noise.start(when)
  noise.stop(when + 0.38)
}

/**
 * 排一个和弦铺底（comping）。
 *
 * 音色优先用**真实钢弦吉他采样**（`lib/guitar-sound.ts` 的 8 点采样 + 变调，
 * 按 10ms 逐音错开模拟扫弦）—— 合成锯齿听起来就是「MIDI 音源」，用户实测嫌假。
 * 采样未加载 / 加载失败时退回低通锯齿垫音，保证「一定有声音」。
 *
 * 🚨 合成路径的振荡器用 `sawtooth`，**不要用 `triangle`**：测试与调试都按波形区分声部
 *    （`triangle` = 贝斯），混用会让「贝斯音高」之类的断言拿到铺底音。
 *
 * @param midis       和弦音（MIDI，C4 = 60）
 * @param durationSec 时值（秒）
 */
export function scheduleChordComp(
  ctx: BaseAudioContext,
  when: number,
  midis: readonly number[],
  durationSec: number,
  velocity: number,
  masterGain: number,
  direction: 'down' | 'up' = 'down',
  destination: AudioNode = ctx.destination
): void {
  // 采样可用 ⇒ 真实吉他；不可用 ⇒ 落到下面的合成垫音
  if (
    scheduleGuitarChord(ctx, when, midis, durationSec, velocity, masterGain, { direction }, destination)
  ) {
    // 采样自然衰减约 0.7s，长音之间会露出「空气」→ 叠一层很轻的 pad 把和声铺住
    scheduleChordPad(ctx, when, midis, durationSec, velocity, masterGain, destination)
    return
  }

  const level = clamp01(velocity) * clamp01(masterGain)
  const notes = midis.filter((m) => Number.isFinite(m))
  if (level <= 0 || notes.length === 0) return
  try {
    const filter = ctx.createBiquadFilter()
    filter.type = 'lowpass'
    filter.frequency.setValueAtTime(1800, when)
    const gain = ctx.createGain()
    filter.connect(gain)
    gain.connect(destination)

    const sustain = Math.max(0.12, durationSec)
    // 每个音分摊音量：4 个音叠加不会比 1 个音响 4 倍
    const peak = (level * 0.62) / Math.sqrt(notes.length)
    gain.gain.setValueAtTime(0.0001, when)
    gain.gain.linearRampToValueAtTime(peak, when + Math.min(0.02, sustain / 4))
    gain.gain.setValueAtTime(peak, when + sustain * 0.6)
    gain.gain.exponentialRampToValueAtTime(0.0001, when + sustain)

    for (const midi of notes) {
      const osc = ctx.createOscillator()
      osc.type = 'sawtooth'
      osc.frequency.setValueAtTime(440 * Math.pow(2, (midi - 69) / 12), when)
      osc.connect(filter)
      osc.start(when)
      osc.stop(when + sustain + 0.02)
    }
  } catch (error) {
    logger.debug('伴奏和弦发声失败（已忽略）', error)
  }
}

/** Jam 节拍器 click 的频率（与 `hooks/use-metronome-scheduler.ts` 同一组参数，听感一致） */
export const CLICK_ACCENT_HZ = 1200
export const CLICK_WEAK_HZ = 800
const CLICK_ACCENT_GAIN = 0.5
const CLICK_WEAK_GAIN = 0.3
const CLICK_DURATION_SEC = 0.1

/**
 * 排一记节拍器 click（Jam 里可选开启，借鉴 JammLab 的 metronome 开关）。
 *
 * 与练习节拍器的音色/音量完全一致：重拍 1200Hz、弱拍 800Hz 正弦，0.1s 指数衰减。
 * 这里单独实现而不是复用 hook，是因为 Jam 的排程器在另一个 hook 里 —— 两者共用
 * `CLICK_*` 常量，改音色只需改这一处。
 */
export function scheduleClickTone(
  ctx: BaseAudioContext,
  when: number,
  accent: boolean,
  masterGain: number,
  destination: AudioNode = ctx.destination
): void {
  const level = clamp01(masterGain)
  if (level <= 0) return
  try {
    const osc = ctx.createOscillator()
    const gain = ctx.createGain()
    osc.connect(gain)
    gain.connect(destination)
    osc.type = 'sine'
    osc.frequency.setValueAtTime(accent ? CLICK_ACCENT_HZ : CLICK_WEAK_HZ, when)
    gain.gain.setValueAtTime((accent ? CLICK_ACCENT_GAIN : CLICK_WEAK_GAIN) * level, when)
    gain.gain.exponentialRampToValueAtTime(0.01, when + CLICK_DURATION_SEC)
    osc.start(when)
    osc.stop(when + CLICK_DURATION_SEC)
  } catch (error) {
    logger.debug('Jam 节拍器发声失败（已忽略）', error)
  }
}

/**
 * 贝斯（采样版）：取最近的吉他采样降调播放 + 低通。
 *
 * 🚨 采样最低点是 E2，贝斯根音常到 C2（降 4 个半音）—— 会稍慢、稍闷，
 *    但比三角波合成真实得多；低通 900Hz 再压掉降调后的「木吉他味」。
 * @returns 是否排程成功（false = 采样不可用，调用方走合成兜底）
 */
function scheduleBassSample(
  ctx: BaseAudioContext,
  when: number,
  midi: number,
  durationSec: number,
  level: number,
  destination: AudioNode
): boolean {
  const buffers = getGuitarSamples(ctx)
  if (!buffers) return false
  const { file, rate } = pickGuitarSample(midi)
  const buffer = buffers.get(file)
  if (!buffer) return false
  try {
    const natural = buffer.duration / Math.max(rate, 0.01)
    const release = Math.max(0.18, Math.min(Math.max(0.08, durationSec), natural))
    const source = ctx.createBufferSource()
    source.buffer = buffer
    source.playbackRate.value = rate
    const filter = ctx.createBiquadFilter()
    filter.type = 'lowpass'
    filter.frequency.setValueAtTime(900, when)
    const gain = ctx.createGain()
    gain.gain.setValueAtTime(0.0001, when)
    gain.gain.linearRampToValueAtTime(level * 0.95, when + 0.012)
    gain.gain.exponentialRampToValueAtTime(0.0001, when + release)
    source.connect(filter)
    filter.connect(gain)
    gain.connect(destination)
    source.start(when)
    source.stop(when + release + 0.02)
    return true
  } catch (error) {
    logger.debug('贝斯采样发声失败（退回合成）', error)
    return false
  }
}

/**
 * 排一个**合成 pad 铺底**：和 comp 的采样叠在一起，把采样衰减后的空隙「铺住」。
 *
 * 音量刻意很轻（0.12/√音数）、低通 1200Hz，只负责「厚度」不抢节奏。
 * 振荡器用 `square`：与贝斯（triangle）、comp 合成兜底（sawtooth）在测试里可区分。
 */
export function scheduleChordPad(
  ctx: BaseAudioContext,
  when: number,
  midis: readonly number[],
  durationSec: number,
  velocity: number,
  masterGain: number,
  destination: AudioNode = ctx.destination
): void {
  const level = clamp01(velocity) * clamp01(masterGain)
  const notes = midis.filter((m) => Number.isFinite(m))
  if (level <= 0 || notes.length === 0) return
  try {
    const filter = ctx.createBiquadFilter()
    filter.type = 'lowpass'
    filter.frequency.setValueAtTime(1200, when)
    const gain = ctx.createGain()
    const sustain = Math.max(0.25, durationSec)
    const peak = (level * 0.12) / Math.sqrt(notes.length)
    gain.gain.setValueAtTime(0.0001, when)
    gain.gain.linearRampToValueAtTime(peak, when + Math.min(0.12, sustain * 0.3))
    gain.gain.setValueAtTime(peak, when + sustain * 0.7)
    gain.gain.exponentialRampToValueAtTime(0.0001, when + sustain)
    filter.connect(gain)
    gain.connect(destination)
    for (const midi of notes) {
      const osc = ctx.createOscillator()
      osc.type = 'square'
      osc.frequency.setValueAtTime(440 * Math.pow(2, (midi - 69) / 12), when)
      osc.connect(filter)
      osc.start(when)
      osc.stop(when + sustain + 0.02)
    }
  } catch (error) {
    logger.debug('伴奏 pad 发声失败（已忽略）', error)
  }
}

/**
 * 排一个贝斯音。
 * @param midi        音高（C4 = 60）
 * @param durationSec 时值（秒），由 hit 的 lengthSubs 换算
 */
export function scheduleBassNote(
  ctx: BaseAudioContext,
  when: number,
  midi: number,
  durationSec: number,
  velocity: number,
  masterGain: number,
  destination: AudioNode = ctx.destination
): void {
  const level = clamp01(velocity) * clamp01(masterGain)
  if (level <= 0 || !Number.isFinite(midi)) return

  // 优先用**吉他采样降调**当贝斯：三角波合成太「电子」，降调的弦音至少有木头味。
  // 采样不可用时才走下面的合成兜底。
  if (scheduleBassSample(ctx, when, midi, durationSec, level, destination)) return

  try {
    const osc = ctx.createOscillator()
    const filter = ctx.createBiquadFilter()
    const gain = ctx.createGain()
    osc.type = 'triangle'
    osc.frequency.setValueAtTime(440 * Math.pow(2, (midi - 69) / 12), when)
    filter.type = 'lowpass'
    filter.frequency.setValueAtTime(700, when)
    osc.connect(filter)
    filter.connect(gain)
    gain.connect(destination)
    const sustain = Math.max(0.08, durationSec)
    gain.gain.setValueAtTime(0.0001, when)
    gain.gain.linearRampToValueAtTime(level * 0.58, when + 0.01)
    gain.gain.exponentialRampToValueAtTime(0.0001, when + sustain)
    osc.start(when)
    osc.stop(when + sustain + 0.02)
  } catch (error) {
    logger.debug('伴奏贝斯发声失败（已忽略）', error)
  }
}
