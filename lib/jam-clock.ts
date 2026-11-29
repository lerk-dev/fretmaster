/**
 * Jam 播放时钟 —— 播放状态与进度的**唯一广播源**（#6）。
 *
 * 与 `lib/metronome-clock.ts` 同构：只保存「播到哪」并广播，不含定时器。
 * 真正的排程在 `hooks/use-jam-player.ts` 的 lookahead 循环里，那里把拍点排进
 * 音频线程，再按「拍点 − 当前音频时刻」换算 `setTimeout` 通知本模块。
 *
 * 为什么不让页面每拍 `setState`：`app/page.tsx` 很大，每拍整树 reconcile 会反过来
 * 干扰音频排程（与 #14 节拍器同一个教训）。订阅方只有真正要画的 Jam 播放器。
 */
export interface JamClockState {
  /** 是否正在播放 */
  playing: boolean
  /** 当前小节（0 起，按曲目总小节数循环） */
  bar: number
  /** 小节内的第几拍（0 起） */
  beatInBar: number
  /** 当前和弦在级数序列里的下标 */
  chordIndex: number
  /** 本次循环已播放的秒数（暂停时是当前小节的起点） */
  elapsedSec: number
  /** 曲目总小节数（界面算进度条用） */
  totalBars: number
}

type JamClockListener = (state: JamClockState) => void

const listeners = new Set<JamClockListener>()

const IDLE: JamClockState = {
  playing: false,
  bar: 0,
  beatInBar: 0,
  chordIndex: 0,
  elapsedSec: 0,
  totalBars: 0,
}

let snapshot: JamClockState = IDLE

/** 订阅播放状态；返回退订函数（可直接喂给 `useSyncExternalStore`）。 */
export function subscribeJamClock(listener: JamClockListener): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

/** 最近一次广播的快照。同一拍内引用稳定。 */
export function getJamClock(): JamClockState {
  return snapshot
}

/** 广播新状态（仅 `use-jam-player` 可调用）。每次生成新对象，订阅方据此重渲染。 */
export function publishJamClock(state: JamClockState): void {
  snapshot = state
  for (const listener of [...listeners]) {
    // 单个订阅者抛错不许拖垮播放
    try {
      listener(snapshot)
    } catch {
      // 播放状态广播的订阅者（UI）出错不应影响音频
    }
  }
}

/** 归零（停止播放 / 测试用）。 */
export function resetJamClock(): void {
  publishJamClock(IDLE)
}
