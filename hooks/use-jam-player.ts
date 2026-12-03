'use client'

import { useCallback, useEffect, useRef } from 'react'
import { getAudioContextClass } from '@/lib/utils'
import { logger } from '@/lib/logger'
import {
  getStylePattern,
  drumHitsAtBeat,
  bassHitsAtBeat,
  compHitsAtBeat,
  hitOffsetSeconds,
  bassMidiForChord,
  voiceLeadChordNotes,
} from '@/lib/style-patterns'
import { scheduleDrumHit, scheduleBassNote, scheduleChordComp, scheduleClickTone } from '@/lib/backing-audio'
import { ensureGuitarSamples } from '@/lib/guitar-sound'
import { createJamBus, type JamBus } from '@/lib/jam-bus'
import { applySelectedOutputDevice } from '@/lib/audio-output'
import { isJamPartAudible } from '@/lib/jam-mixer'
import { buildJamChords, jamTotalBars, jamChordIndexAtBar, jamBarDurationSeconds } from '@/lib/jam-progression'
import { publishJamClock } from '@/lib/jam-clock'
import type { JamTrack } from '@/lib/jam-tracks'

/** 排程提前量（秒）：与节拍器同一口径 */
export const JAM_SCHEDULE_AHEAD_SEC = 0.1
/** 轮询间隔（毫秒）：只排程，抖动不影响音准 */
export const JAM_POLL_MS = 25
/** 起拍预留（秒） */
const START_LEAD_SEC = 0.06

export interface JamPlayerOptions {
  /** 当前曲目；null = 未选择（不播、不出声） */
  track: JamTrack | null
  /** 当前主音（可升/降调）；只经 ref 读取，换调不重启时钟 */
  key: string
  bpm: number
  /** 是否正在播放（由页面控制） */
  playing: boolean
  /** 播完一遍是否循环 */
  loop: boolean
  /** 伴奏音量 0..100 */
  volume: number
  /** 各声部开关（借鉴 JammLab：想自己弹的那一轨可以静音） */
  parts: JamParts
  /** 单独试听的声部；null = 不 solo。见 lib/jam-mixer.ts 的判定规则 */
  soloPart?: JamPart | null
  /** 非循环模式播完时通知页面把 playing 置 false */
  onEnded?: () => void
}

/** Jam 的四个声部：鼓 / 贝斯 / 和弦铺底 / 节拍器 */
export type JamPart = 'drums' | 'bass' | 'comp' | 'click'

export interface JamParts {
  drums: boolean
  bass: boolean
  comp: boolean
  /** 节拍器 click（默认关，与练习节拍器独立） */
  click: boolean
}

/** 默认全开（节拍器除外）—— 和 JammLab 一样，先给完整伴奏，再按需静音 */
export const JAM_PARTS_DEFAULT: JamParts = { drums: true, bass: true, comp: true, click: false }

export interface JamPlayerControls {
  /** 跳到指定小节（0 起），播放中会从该小节重新起拍 */
  seek: (bar: number) => void
  /** 回到开头并停止（配合页面把 playing 置 false） */
  stop: () => void
  /**
   * 在**用户手势**里同步创建 / 恢复音频上下文。
   * 🚨 必须在点击「播放」的同一个事件里调用：AudioContext 若只在 effect 里创建，
   * 某些浏览器会因「不在用户手势内」而保持 suspended，表现就是「进度在走、没有声音」。
   */
  prime: () => void
}

/**
 * useJamPlayer —— Jam 的**单一**伴奏调度器（#6）。
 *
 * 结构与 `hooks/use-metronome-scheduler.ts` 完全一致：一个 25ms 的轮询只负责把
 * 未来 100ms 内的拍排进音频线程；拍点时刻由 `AudioContext.currentTime` 决定，
 * 所以 BPM 再快、主线程再卡也不会漂。
 *
 * 与节拍器不同的是：
 *  · 鼓/贝斯的音高来自**当前小节的和弦**（按 `barsPerChord` 换和弦）；
 *  · 进度通过 `lib/jam-clock.ts` 广播（播放器组件订阅它，页面本体不重渲染）；
 *  · 非循环模式播完一遍会调用 `onEnded`（页面据此把播放按钮切回暂停态）。
 */
export function useJamPlayer({
  track,
  key,
  bpm,
  playing,
  loop,
  volume,
  parts,
  soloPart = null,
  onEnded,
}: JamPlayerOptions): JamPlayerControls {
  // ── 实时值镜像（只经 ref 读取，避免拖动 BPM / 换调时重启时钟） ──────────────
  const trackRef = useRef<JamTrack | null>(track)
  const keyRef = useRef(key)
  const bpmRef = useRef(bpm)
  const playingRef = useRef(playing)
  const loopRef = useRef(loop)
  const volumeRef = useRef(volume)
  const partsRef = useRef(parts)
  const soloPartRef = useRef<JamPart | null>(soloPart)
  const onEndedRef = useRef(onEnded)
  useEffect(() => {
    trackRef.current = track
    keyRef.current = key
    bpmRef.current = Number.isFinite(bpm) && bpm > 0 ? bpm : 0
    playingRef.current = playing
    loopRef.current = loop
    volumeRef.current = Number.isFinite(volume) ? Math.min(100, Math.max(0, volume)) : 0
    partsRef.current = parts
    soloPartRef.current = soloPart
    onEndedRef.current = onEnded
  })

  // ── 传输状态（跨暂停保留，stop 才归零） ──────────────────────────────────
  const barRef = useRef(0)
  const beatRef = useRef(0)
  /** 下一拍的音频时钟时刻 */
  const nextBeatTimeRef = useRef(0)
  const audioCtxRef = useRef<AudioContext | null>(null)
  /**
   * 混音总线（压缩 + 混响）。所有乐器声部都接到它上面 —— 干声直接叠 destination
   * 就是用户说的「单薄」。创建失败为 null，此时退回直连。
   */
  const busRef = useRef<JamBus | null>(null)
  /**
   * Voice leading 缓存：`{ key: 'C|maj7', notes: [...] }`。
   * 同一和弦内复用同一组音（不能每拍重算，否则 voicing 会跳来跳去）。
   */
  const chordVoicingRef = useRef<{ key: string; notes: number[] } | null>(null)
  const chordNotesFor = useCallback((chord: { root: string; type: string }) => {
    const key = `${chord.root}|${chord.type}`
    if (chordVoicingRef.current?.key !== key) {
      const notes = voiceLeadChordNotes(chord, chordVoicingRef.current?.notes ?? null)
      chordVoicingRef.current = { key, notes }
    }
    return chordVoicingRef.current.notes
  }, [])
  const pollRef = useRef<ReturnType<typeof setInterval> | null>(null)
  const pendingTimersRef = useRef<Set<ReturnType<typeof setTimeout>>>(new Set())

  const clearPendingTimers = useCallback(() => {
    for (const id of pendingTimersRef.current) clearTimeout(id)
    pendingTimersRef.current.clear()
  }, [])

  /** 把「当前传输位置」发布成暂停快照（未播放时调用，保证界面与内部状态一致）。 */
  const publishIdleSnapshot = useCallback(() => {
    const current = trackRef.current
    if (!current) {
      publishJamClock({ playing: false, bar: 0, beatInBar: 0, chordIndex: 0, elapsedSec: 0, totalBars: 0 })
      return
    }
    const totalBars = jamTotalBars(current)
    const bar = Math.min(Math.max(0, barRef.current), Math.max(0, totalBars - 1))
    publishJamClock({
      playing: false,
      bar,
      beatInBar: 0,
      chordIndex: jamChordIndexAtBar(current, bar),
      elapsedSec: bar * jamBarDurationSeconds(current, bpmRef.current),
      totalBars,
    })
  }, [])

  const seek = useCallback(
    (bar: number) => {
      const current = trackRef.current
      if (!current) return
      const totalBars = jamTotalBars(current)
      if (totalBars <= 0) return
      const target = Math.max(0, Math.min(totalBars - 1, Math.floor(bar) || 0))
      barRef.current = target
      beatRef.current = 0
      // 旧位置还挂着若干「到点广播」的定时器，不清掉会让进度条先跳回去再跳过来
      clearPendingTimers()
      const ctx = audioCtxRef.current
      if (ctx) nextBeatTimeRef.current = ctx.currentTime + START_LEAD_SEC
      publishJamClock({
        playing: playingRef.current,
        bar: target,
        beatInBar: 0,
        chordIndex: jamChordIndexAtBar(current, target),
        elapsedSec: target * jamBarDurationSeconds(current, bpmRef.current),
        totalBars,
      })
    },
    [clearPendingTimers]
  )

  const stop = useCallback(() => {
    barRef.current = 0
    beatRef.current = 0
    // 换曲/停止后重新从「无上一个和弦」开始，避免拿上一首的 voicing 去连
    chordVoicingRef.current = null
    clearPendingTimers()
    const current = trackRef.current
    publishJamClock({
      playing: false,
      bar: 0,
      beatInBar: 0,
      chordIndex: 0,
      elapsedSec: 0,
      totalBars: current ? jamTotalBars(current) : 0,
    })
  }, [clearPendingTimers])

  /** 在用户手势里预启动音频上下文（见 `JamPlayerControls.prime` 的说明）。 */
  const prime = useCallback(() => {
    try {
      if (!audioCtxRef.current || audioCtxRef.current.state === 'closed') {
        const AudioCtx = getAudioContextClass()
        audioCtxRef.current = new AudioCtx()
        // 接上全局输出设备选择：伴奏从扬声器出来会被麦克风拾到（戴耳机练时尤其要改）
        void applySelectedOutputDevice(audioCtxRef.current)
        busRef.current = createJamBus(audioCtxRef.current)
      }
      const ctx = audioCtxRef.current
      if (ctx.state === 'suspended') ctx.resume().catch(() => {})
      // 预加载吉他采样（comping 音色）：可选增强，失败在内部吞掉、退回合成音
      void ensureGuitarSamples(ctx)
    } catch (error) {
      logger.debug('Jam 音频上下文预启动失败（将退回 effect 内创建）', error)
    }
  }, [])

  // 未播放时把内部位置同步到界面（含换曲 / 换调 / 改 BPM 后暂停态的重算）。
  useEffect(() => {
    if (playing) return
    publishIdleSnapshot()
  }, [playing, track, key, bpm, publishIdleSnapshot])

  const bpmValid = Number.isFinite(bpm) && bpm > 0

  useEffect(() => {
    if (!playing || !track || !bpmValid) return

    const currentTrack = track
    const beatsPerBar = Math.max(1, Math.floor(currentTrack.beatsPerMeasure) || 4)
    const totalBars = jamTotalBars(currentTrack)
    if (totalBars <= 0) return

    // 换曲后旧的小节号可能越界（例如从 12 小节蓝调切到 4 小节进行）
    if (barRef.current >= totalBars) barRef.current = 0
    if (beatRef.current >= beatsPerBar) beatRef.current = 0

    const now = () => (audioCtxRef.current ? audioCtxRef.current.currentTime : performance.now() / 1000)

    /** 把一拍的鼓 / 贝斯排进音频线程。`chord` 是该小节的和弦。 */
    const scheduleBeat = (ctx: AudioContext, when: number, beatInBar: number, chord: { root: string; type: string } | null) => {
      const style = getStylePattern(currentTrack.style)
      const beatDuration = 60 / (bpmRef.current || currentTrack.bpm)
      const master = volumeRef.current / 100
      const parts = partsRef.current
      // solo 生效时只有该声部出声（判定见 lib/jam-mixer.ts，四个分支共用同一判据）
      const solo = soloPartRef.current
      // 有总线就都进总线（压缩 + 混响 = 饱满）；没有就直连 destination
      const bus = busRef.current?.input ?? ctx.destination
      try {
        // 节拍器与和弦无关，放在最前面（没有和弦也要有 click）
        if (isJamPartAudible(parts, solo, 'click') && master > 0) {
          // click 不串混响：节拍器要「干、准」，糊了反而听不清拍点
          scheduleClickTone(ctx, when, beatInBar === 0, master)
        }
        if (isJamPartAudible(parts, solo, 'drums')) {
          for (const hit of drumHitsAtBeat(style, beatInBar)) {
            scheduleDrumHit(
              ctx,
              when + hitOffsetSeconds(hit.sub, beatDuration, style.swing),
              hit.instrument,
              hit.velocity,
              master,
              bus
            )
          }
        }
        if (!chord) return
        if (isJamPartAudible(parts, solo, 'bass')) {
          for (const hit of bassHitsAtBeat(style, beatInBar)) {
            const midi = bassMidiForChord(chord, hit.tone, hit.octave)
            if (midi === null) continue
            scheduleBassNote(
              ctx,
              when + hitOffsetSeconds(hit.sub, beatDuration, style.swing),
              midi,
              (beatDuration / 4) * hit.lengthSubs,
              hit.velocity,
              master,
              bus
            )
          }
        }
        // 和弦铺底：鼓 + 贝斯之外的和声层（没有它中频是空的，伴奏听起来「非常单薄」）
        if (!isJamPartAudible(parts, solo, 'comp')) return
        // chordNotes 由 voice leading 决定：同一和弦内不变，换和弦时与上一组就近连接
        const chordNotes = chordNotesFor(chord)
        if (chordNotes.length === 0) return
        for (const hit of compHitsAtBeat(style, beatInBar)) {
          scheduleChordComp(
            ctx,
            when + hitOffsetSeconds(hit.sub, beatDuration, style.swing),
            chordNotes,
            (beatDuration / 4) * hit.lengthSubs,
            hit.velocity,
            master,
            hit.direction ?? 'down',
            bus
          )
        }
      } catch (error) {
        logger.debug('Jam 伴奏排程失败（已忽略）', error)
      }
    }

    const poll = () => {
      const ctx = audioCtxRef.current
      if (!ctx) return
      if (ctx.state !== 'running') {
        if (ctx.state === 'suspended') ctx.resume().catch(() => {})
        return
      }
      const liveBpm = bpmRef.current
      if (!liveBpm) return
      const horizon = ctx.currentTime + JAM_SCHEDULE_AHEAD_SEC
      const beatDuration = 60 / liveBpm

      while (nextBeatTimeRef.current < horizon) {
        const when = nextBeatTimeRef.current
        const bar = barRef.current
        const beat = beatRef.current
        const chords = buildJamChords(currentTrack, keyRef.current || currentTrack.key)
        const chordIndex = jamChordIndexAtBar(currentTrack, bar)
        const chord = chords[chordIndex] ?? null
        scheduleBeat(ctx, when, beat, chord)

        // 视听一致：广播挂在**音频时刻**上，误差有界且不累积
        const delayMs = Math.max(0, (when - ctx.currentTime) * 1000)
        const barDuration = jamBarDurationSeconds(currentTrack, liveBpm)
        const snapshot = {
          playing: true,
          bar,
          beatInBar: beat,
          chordIndex,
          elapsedSec: bar * barDuration + beat * (barDuration / beatsPerBar),
          totalBars,
        }
        const timerId = setTimeout(() => {
          pendingTimersRef.current.delete(timerId)
          publishJamClock(snapshot)
        }, delayMs)
        pendingTimersRef.current.add(timerId)

        // 推进到下一拍；越过最后一个小节时决定「循环」还是「收尾」
        const isLastBeat = bar === totalBars - 1 && beat === beatsPerBar - 1
        if (isLastBeat) {
          if (!loopRef.current) {
            nextBeatTimeRef.current = Number.POSITIVE_INFINITY
            const endTimer = setTimeout(() => {
              pendingTimersRef.current.delete(endTimer)
              publishJamClock({
                playing: false,
                bar: totalBars - 1,
                beatInBar: beatsPerBar - 1,
                chordIndex: jamChordIndexAtBar(currentTrack, totalBars - 1),
                elapsedSec: totalBars * barDuration,
                totalBars,
              })
              // 收尾后内部位置回到开头（下次按下播放从头开始）
              barRef.current = 0
              beatRef.current = 0
              onEndedRef.current?.()
            }, Math.max(0, (when + beatDuration - ctx.currentTime) * 1000))
            pendingTimersRef.current.add(endTimer)
            break
          }
          barRef.current = 0
          beatRef.current = 0
        } else if (beat + 1 >= beatsPerBar) {
          barRef.current = bar + 1
          beatRef.current = 0
        } else {
          beatRef.current = beat + 1
        }
        nextBeatTimeRef.current = when + beatDuration
      }
    }

    try {
      if (!audioCtxRef.current || audioCtxRef.current.state === 'closed') {
        const AudioCtx = getAudioContextClass()
        audioCtxRef.current = new AudioCtx()
        // 接上全局输出设备选择：伴奏从扬声器出来会被麦克风拾到（戴耳机练时尤其要改）
        void applySelectedOutputDevice(audioCtxRef.current)
        busRef.current = createJamBus(audioCtxRef.current)
      }
      const ctx = audioCtxRef.current
      if (ctx.state === 'suspended') ctx.resume().catch(() => {})
      // 采样是 comping 的首选音色；这里提前拉起，避免开头几小节还在用合成垫音
      void ensureGuitarSamples(ctx)
    } catch (error) {
      logger.debug('创建 Jam 音频上下文失败（本次静音播放）', error)
    }

    // 起拍 / 恢复：总是从「当前音频时刻 + 一点余量」开始，避免窗口内的拍被丢弃
    nextBeatTimeRef.current = now() + START_LEAD_SEC
    poll()
    pollRef.current = setInterval(poll, JAM_POLL_MS)

    return () => {
      if (pollRef.current !== null) {
        clearInterval(pollRef.current)
        pollRef.current = null
      }
      clearPendingTimers()
      // 暂停/停止都释放音频上下文：恢复播放时会在用户手势里重建，符合 autoplay 策略
      if (audioCtxRef.current) {
        busRef.current?.dispose()
        busRef.current = null
        audioCtxRef.current.close().catch(() => {})
        audioCtxRef.current = null
      }
    }
    // 🚨 刻意不把 key / bpm / loop / volume 放进 deps：它们只经 ref 读取，
    // 放进 deps 会让每次调节都重启时钟（相位跳变）。
  }, [playing, track, bpmValid, clearPendingTimers, chordNotesFor])

  // 卸载时兜底释放（与「是否播放」无关）
  useEffect(() => {
    return () => {
      if (audioCtxRef.current) {
        busRef.current?.dispose()
        busRef.current = null
        audioCtxRef.current.close().catch(() => {})
        audioCtxRef.current = null
      }
    }
  }, [])

  return { seek, stop, prime }
}
