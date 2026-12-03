// 练习回放（借鉴 Solo 3.0 的 Audio Playback）
//
// 目的：只出题不出声时，音程/和弦/音阶练习缺「和声语境」——用户只能靠指板位置
// 死记，听不出音程色彩。这里在题目变化时播一次语境音：
//   - 音程题：播根音
//   - 和弦题：播该和弦的 voicing（复用 backing-audio 的采样/合成；**不做声部导进**——
//     声部导进只在 Jam 播放器里用 `voiceLeadChordNotes`，这里的 voicing 每和弦独立重构）
//   - 音阶题：播根音 + 五度（建立调性中心，而不是把整条音阶倒出来）
//
// 🚨 与采集链完全独立：独立 AudioContext、独立 master gain。不用输入链的 ctx ——
//    那会被 `use-audio-input` 的卸载清理一起拆掉，且增益/回声消除设置不该互相影响。
// 🚨 外放会被麦克风拾到 ⇒ 误判。设置里默认关闭并在 UI 写明「建议戴耳机」。

import { getAudioContextClass } from '@/lib/utils'
import { CHORD_TYPES } from '@/lib/page-theory-data'
import { scheduleChordComp } from '@/lib/backing-audio'
import { ensureGuitarSamples } from '@/lib/guitar-sound'
import { applySelectedOutputDevice } from '@/lib/audio-output'

/** 和弦 voicing 的基准八度：C3（MIDI 48）。太低会和吉他低音区打架，太高听不出声部 */
const VOICING_BASE_MIDI = 48
/** voicing 最多取几个音：9/11/13 和弦的音太多，堆叠会糊成一片 */
const MAX_VOICING_NOTES = 5

const NATURAL_PITCH_CLASS: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 }

/**
 * 音名 → 音级（0..11）。支持 `C♯` / `C#` / `D♭` / `Db`（项目内既有升号写法，也兼容降号）。
 * 无法识别时回退到 C —— 宁可播错音级，也不要因为一个脏字符串让回放静默失效。
 */
export function noteNameToPitchClass(note: string): number {
  const letter = (note?.[0] || 'C').toUpperCase()
  let pc = NATURAL_PITCH_CLASS[letter] ?? 0
  if (note.includes('♯') || note.includes('#')) pc += 1
  if (note.includes('♭') || note.includes('b')) pc -= 1
  return ((pc % 12) + 12) % 12
}

/**
 * 和弦类型 → voicing 的 MIDI 列表（升序、去重、限制在 5 个音内）。
 *
 * 用 `CHORD_TYPES`（练习同一张表，name 形如 "Major"）而不是 `chord-theory` 的
 * `CHORD_INTERVALS`（key 是 `majorTriad` 这类内部 id）—— 两套命名不同，
 * 查错表会让每个和弦都静默退化成大三和弦，回放听起来全一样。
 */
export function chordVoicingMidis(root: string, chordType: string): number[] {
  const intervals = CHORD_TYPES.find((c) => c.name === chordType)?.intervals
  const rootPc = noteNameToPitchClass(root)
  const base = VOICING_BASE_MIDI + rootPc
  const list = intervals && intervals.length > 0 ? intervals : [0, 4, 7]
  const seen = new Set<number>()
  const midis: number[] = []
  for (const interval of list) {
    const midi = base + interval
    if (!Number.isFinite(midi) || seen.has(midi)) continue
    seen.add(midi)
    midis.push(midi)
    if (midis.length >= MAX_VOICING_NOTES) break
  }
  return midis.sort((a, b) => a - b)
}

/** 音阶语境：根音 + 五度（两个音足以立住调性，又不会像整条音阶那样吵） */
export function scaleContextMidis(root: string): number[] {
  const base = VOICING_BASE_MIDI + noteNameToPitchClass(root)
  return [base, base + 7]
}

interface PlaybackOutput {
  ctx: AudioContext
  master: GainNode
}

let output: PlaybackOutput | null = null

/** 回放音量（0~1）。未创建输出链时也要记住，创建时一次性应用 */
let playbackVolume = 0.5

/** 懒创建输出链（首次回放时才创建，避免没开练习就占用一个 AudioContext） */
function ensureOutput(): PlaybackOutput | null {
  if (typeof window === 'undefined') return null
  if (output && output.ctx.state !== 'closed') {
    // 浏览器要求用户手势后才能 resume；题目变化通常发生在点击之后，这里补一次
    if (output.ctx.state === 'suspended') void output.ctx.resume()
    return output
  }
  try {
    const AudioCtx = getAudioContextClass()
    const ctx = new AudioCtx()
    const master = ctx.createGain()
    // 回放是「语境参考」，明显轻于用户自己的琴声
    master.gain.value = playbackVolume
    master.connect(ctx.destination)
    output = { ctx, master }
    // 登记到输出设备注册表：用户在设置里选的设备/之后改的设备都会作用到这条链
    void applySelectedOutputDevice(ctx)
    // 采样是异步加载的：第一声可能落到合成垫音，之后自动变真吉他
    void ensureGuitarSamples(ctx)
    return output
  } catch {
    return null
  }
}

/** 当前回放音量（0~1）。页面按设置调用；非法值忽略。 */
export function setPracticePlaybackVolume(volume: number): void {
  if (!Number.isFinite(volume)) return
  playbackVolume = Math.min(1, Math.max(0, volume))
  if (!output) return
  output.master.gain.value = playbackVolume
}

/** 播根音（单个音） */
export function playRootNote(note: string, seconds = 1.1): void {
  const out = ensureOutput()
  if (!out) return
  const midi = VOICING_BASE_MIDI + noteNameToPitchClass(note)
  try {
    scheduleChordComp(out.ctx, out.ctx.currentTime + 0.02, [midi], seconds, 0.9, 1, 'down', out.master)
  } catch {
    // 音频节点创建失败（设备拔出等）不应影响练习流程
  }
}

/** 播和弦 voicing */
export function playChordVoicing(root: string, chordType: string, seconds = 1.5): void {
  const out = ensureOutput()
  if (!out) return
  const midis = chordVoicingMidis(root, chordType)
  if (midis.length === 0) return
  try {
    scheduleChordComp(out.ctx, out.ctx.currentTime + 0.02, midis, seconds, 0.9, 1, 'down', out.master)
  } catch {
    // 同上
  }
}

/** 播音阶语境（根音 + 五度） */
export function playScaleContext(root: string, seconds = 1.4): void {
  const out = ensureOutput()
  if (!out) return
  try {
    scheduleChordComp(
      out.ctx, out.ctx.currentTime + 0.02, scaleContextMidis(root), seconds, 0.85, 1, 'down', out.master
    )
  } catch {
    // 同上
  }
}

/** 释放输出链（设置重置 / 卸载时调用）。下次回放会重新创建。 */
export function disposePracticePlayback(): void {
  if (!output) return
  try {
    output.master.disconnect()
    void output.ctx.close()
  } catch {
    // 已关闭时忽略
  }
  output = null
}
