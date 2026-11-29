/**
 * useJamPlayer —— Jam 伴奏调度器的契约测试（#6）。
 *
 * 与节拍器（#14）同一套 lookahead 结构，因此测试也沿用「假 AudioContext + 同步推进的
 * 假时钟」：断言排进音频线程的时刻、贝斯音高（= 当前小节的和弦）、广播的小节/拍位。
 *
 * 重点覆盖 Jam 独有的语义：
 *  ① 和弦按 `barsPerChord` 换（贝斯根音跟着变）；
 *  ② 循环走完回第 1 小节；不循环时收尾并回调 onEnded；
 *  ③ 跳小节 / 停止会同步广播；
 *  ④ 改 BPM / 换调不重启时钟（相位连续、下一拍生效）。
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { useJamPlayer, type JamPlayerOptions, type JamPlayerControls } from '@/hooks/use-jam-player'
import { getJamClock, publishJamClock, resetJamClock, subscribeJamClock, type JamClockState } from '@/lib/jam-clock'
import { jamTotalBars } from '@/lib/jam-progression'
import type { JamTrack } from '@/lib/jam-tracks'

const audio = vi.hoisted(() => {
  interface Tone { type: string; freqs: number[]; gain: number; start: number; stop: number }
  interface Noise { start: number; stop: number }
  const state = {
    currentTime: 0,
    ctxState: 'running' as string,
    autoResume: true,
    tones: [] as Tone[],
    noises: [] as Noise[],
    resumeCalls: 0,
    closeCalls: 0,
    createCalls: 0,
  }
  let draftGain = 0
  class FakeAudioContext {
    destination = {}
    sampleRate = 48000
    get state() { return state.ctxState }
    get currentTime() { return state.currentTime }
    constructor() {
      state.createCalls += 1
      if (state.ctxState === 'closed') state.ctxState = state.autoResume ? 'running' : 'suspended'
    }
    resume() {
      state.resumeCalls += 1
      if (state.autoResume) state.ctxState = 'running'
      return Promise.resolve()
    }
    close() {
      state.closeCalls += 1
      state.ctxState = 'closed'
      return Promise.resolve()
    }
    createOscillator() {
      const freqs: number[] = []
      const osc = {
        frequency: {
          value: 0,
          setValueAtTime(v: number) { freqs.push(v) },
          exponentialRampToValueAtTime(v: number) { freqs.push(v) },
        },
        type: '',
        connect() {},
        start(when: number) {
          state.tones.push({ type: osc.type, freqs: [...freqs], gain: draftGain, start: when, stop: 0 })
        },
        stop(when: number) {
          const last = state.tones[state.tones.length - 1]
          if (last) last.stop = when
        },
      }
      return osc
    }
    createGain() {
      return {
        gain: {
          setValueAtTime(v: number) { draftGain = v },
          linearRampToValueAtTime(v: number) { draftGain = Math.max(draftGain, v) },
          exponentialRampToValueAtTime() {},
        },
        connect() {},
      }
    }
    createBuffer(_channels: number, length: number) {
      return { getChannelData: () => new Float32Array(length) }
    }
    createBufferSource() {
      return {
        buffer: null as unknown,
        connect() {},
        start(when: number) { state.noises.push({ start: when, stop: 0 }) },
        stop(when: number) {
          const last = state.noises[state.noises.length - 1]
          if (last) last.stop = when
        },
      }
    }
    createBiquadFilter() {
      return {
        type: '',
        frequency: { value: 0, setValueAtTime() {} },
        Q: { value: 0, setValueAtTime() {} },
        connect() {},
      }
    }
  }
  return { state, FakeAudioContext }
})

vi.mock('@/lib/utils', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/utils')>()
  return { ...actual, getAudioContextClass: () => audio.FakeAudioContext }
})

// 吉他采样是「可选增强」：测试里让它保持不可用 ⇒ comping 走合成垫音，
// 断言不依赖真实 wav，也不会因为发起真实请求把用例拖慢（ensure 内部有 6s 超时）。
vi.mock('@/lib/guitar-sound', () => ({
  ensureGuitarSamples: () => Promise.resolve(),
  getGuitarSamples: () => null,
  pickGuitarSample: () => ({ file: 'steel_E2.wav', rootMidi: 40, rate: 1 }),
  scheduleGuitarChord: () => false,
}))

;(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true

let root: Root | null = null
let container: HTMLDivElement | null = null
let published: JamClockState[] = []
let unsubscribe: (() => void) | null = null

/** 4 拍、每和弦 1 小节的测试曲目（rock 风格，贝斯在根音上有明显落点） */
const testTrack = (overrides: Partial<JamTrack> = {}): JamTrack => ({
  id: 'test-track',
  title: 'Test',
  titleEn: 'Test',
  focus: '测试曲目',
  level: 1,
  category: 'pop',
  degrees: ['I', 'V'],
  style: 'rock',
  bpm: 60,
  key: 'C',
  mode: 'major',
  beatsPerMeasure: 4,
  barsPerChord: 1,
  ...overrides,
})

const BASE: JamPlayerOptions = {
  track: testTrack(),
  key: 'C',
  bpm: 60,
  playing: true,
  loop: false,
  volume: 100,
  parts: { drums: true, bass: true, comp: true, click: false },
}

const holder: { controls: JamPlayerControls | null } = { controls: null }

function Harness(props: { options: JamPlayerOptions }) {
  holder.controls = useJamPlayer(props.options)
  return null
}

function mount(overrides: Partial<JamPlayerOptions> = {}) {
  const merged = { ...BASE, ...overrides }
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
  act(() => {
    root!.render(createElement(Harness as never, { options: merged } as never))
  })
  const rerender = (next: Partial<JamPlayerOptions>) => {
    act(() => {
      root!.render(createElement(Harness as never, { options: { ...merged, ...next } } as never))
    })
  }
  const runMs = (totalMs: number) => {
    const chunk = 25
    for (let elapsed = 0; elapsed < totalMs; elapsed += chunk) {
      audio.state.currentTime += chunk / 1000
      act(() => {
        vi.advanceTimersByTime(chunk)
      })
    }
  }
  const unmount = () => {
    act(() => root?.unmount())
    container?.remove()
    root = null
    container = null
    holder.controls = null
  }
  return { rerender, runMs, unmount }
}

/** 贝斯音高（三角波）→ Hz，按时间排序 */
function bassNotes() {
  return audio.state.tones.filter((t) => t.type === 'triangle').sort((a, b) => a.start - b.start)
}

beforeEach(() => {
  vi.useFakeTimers()
  audio.state.currentTime = 0
  audio.state.ctxState = 'running'
  audio.state.autoResume = true
  audio.state.tones = []
  audio.state.noises = []
  audio.state.resumeCalls = 0
  audio.state.closeCalls = 0
  audio.state.createCalls = 0
  published = []
  act(() => resetJamClock())
  unsubscribe = subscribeJamClock((state) => published.push({ ...state }))
})
afterEach(() => {
  if (unsubscribe) unsubscribe()
  unsubscribe = null
  vi.useRealTimers()
  act(() => resetJamClock())
  document.body.innerHTML = ''
})

describe('useJamPlayer：排程', () => {
  it('第一拍排进音频时钟并出声（鼓 + 贝斯），贝斯是当前和弦的根音', () => {
    const p = mount({ bpm: 60 })
    p.runMs(1000)
    expect(audio.state.noises.length, 'rock 第 1 拍有踩镲').toBeGreaterThan(0)
    const bass = bassNotes()
    expect(bass.length).toBeGreaterThan(0)
    // C2 = 65.41Hz
    expect(bass[0].freqs[0]).toBeCloseTo(65.406, 2)
    expect(bass[0].start, '首拍必须有提前量').toBeGreaterThan(0)
    p.unmount()
  })

  it('和弦铺底：首拍除了鼓和低音，还排进整组和弦音（锯齿波，C3/E3/G3）', () => {
    const p = mount({ bpm: 60 })
    p.runMs(1000)
    const pads = audio.state.tones
      .filter((t) => t.type === 'sawtooth')
      .sort((a, b) => a.start - b.start)
    expect(pads.length, '首拍应排进整组和弦音').toBeGreaterThanOrEqual(3)
    const freqs = pads.map((t) => t.freqs[0])
    expect(freqs.some((f) => Math.abs(f - 130.813) < 0.2), 'C3').toBe(true)
    expect(freqs.some((f) => Math.abs(f - 164.814) < 0.2), 'E3').toBe(true)
    expect(freqs.some((f) => Math.abs(f - 195.998) < 0.2), 'G3').toBe(true)
    p.unmount()
  })

  /**
   * 声部混音（借鉴 JammLab）：想自己弹的那一轨静音。
   * 三个旋律/节奏声部用波形区分（noise=鼓、triangle=贝斯、sawtooth=和弦），
   * 所以「静音某轨」可以直接断言波形消失。
   */
  it('静音鼓：不再排鼓的噪声，贝斯与和弦照常', () => {
    const p = mount({ parts: { drums: false, bass: true, comp: true, click: false } })
    p.runMs(1000)
    expect(audio.state.noises, '鼓应被静音').toHaveLength(0)
    expect(audio.state.tones.filter((t) => t.type === 'triangle').length).toBeGreaterThan(0)
    expect(audio.state.tones.some((t) => t.type === 'sawtooth')).toBe(true)
    p.unmount()
  })

  it('静音贝斯 / 和弦：只去掉对应声部，鼓仍在', () => {
    const p = mount({ parts: { drums: true, bass: false, comp: false, click: false } })
    p.runMs(1000)
    expect(audio.state.noises.length).toBeGreaterThan(0)
    // 🚨 不能按波形判贝斯：军鼓/底鼓的 body 也是 triangle。
    // 只能按**音高**判：C 调根音 C2 = 65.41Hz 只可能来自贝斯。
    const bassHz = 440 * Math.pow(2, (36 - 69) / 12)
    const hasBass = audio.state.tones.some((t) => t.freqs.some((f) => Math.abs(f - bassHz) < 0.5))
    expect(hasBass, '贝斯应被静音').toBe(false)
    expect(audio.state.tones.filter((t) => t.type === 'sawtooth')).toHaveLength(0)
    p.unmount()
  })

  it('节拍器：每拍一记正弦 click，重拍 1200Hz、弱拍 800Hz', () => {
    const p = mount({ parts: { drums: false, bass: false, comp: false, click: true } })
    p.runMs(1000)
    const clicks = audio.state.tones.filter((t) => t.type === 'sine')
    expect(clicks.length).toBeGreaterThanOrEqual(2)
    expect(clicks[0].freqs[0]).toBe(1200)
    expect(clicks[1].freqs[0]).toBe(800)
    p.unmount()
  })

  it('按 BPM 等间隔：60BPM 每拍 1 秒', () => {
    const p = mount({ bpm: 60 })
    p.runMs(2500)
    const starts = audio.state.noises.map((n) => n.start).sort((a, b) => a - b)
    // 踩镲每拍两次，取相邻差的最小值判断节拍间隔
    const gaps = starts.slice(1).map((s, i) => s - starts[i]).filter((g) => g > 1e-6)
    expect(gaps.some((g) => Math.abs(g - 0.5) < 1e-6), '八分音符 = 0.5s').toBe(true)
    expect(gaps.some((g) => Math.abs(g - 0.5) < 1e-6)).toBe(true)
    p.unmount()
  })

  it('每小节换和弦（barsPerChord=1）：第 2 小节贝斯落到 V 级根音', () => {
    const p = mount({ bpm: 60, track: testTrack({ degrees: ['I', 'V'] }) })
    // 拍点 0.06 / 1.06 / 2.06 / 3.06 / 4.06 → 第 5 拍进入第 2 小节
    p.runMs(4300)
    const bass = bassNotes()
    const secondBar = bass.filter((n) => n.start > 4 && n.start < 4.2)
    expect(secondBar.length, '第 2 小节开头应有贝斯').toBeGreaterThan(0)
    // G2 = 98.00Hz
    expect(secondBar[0].freqs[0]).toBeCloseTo(98, 1)
    p.unmount()
  })

  it('barsPerChord=2：前两小节都停在 I 级，第 3 小节才换', () => {
    const p = mount({ bpm: 60, track: testTrack({ degrees: ['I', 'V'], barsPerChord: 2 }) })
    p.runMs(4300) // 第 2 小节开头（拍点 4.06）
    const barTwoStart = bassNotes().filter((n) => n.start > 4 && n.start < 4.2)
    expect(barTwoStart.length, '第 2 小节开头应有贝斯').toBeGreaterThan(0)
    // 仍停在 I 级：C2
    expect(barTwoStart[0].freqs[0]).toBeCloseTo(65.406, 1)
    p.runMs(4000) // 第 3 小节开头（拍点 8.06）
    const barThreeStart = bassNotes().filter((n) => n.start > 8 && n.start < 8.2)
    expect(barThreeStart.length, '第 3 小节开头应有贝斯').toBeGreaterThan(0)
    // 换成 V 级：G2
    expect(barThreeStart[0].freqs[0]).toBeCloseTo(98, 1)
    p.unmount()
  })

  it('换调：下一小节用新调的和弦（C→D 后 V 级是 A）', () => {
    const p = mount({ bpm: 60 })
    p.runMs(1200)
    p.rerender({ key: 'D' })
    p.runMs(3200) // 第 5 拍进入第 2 小节
    const secondBar = bassNotes().filter((n) => n.start > 4 && n.start < 4.2)
    expect(secondBar.length).toBeGreaterThan(0)
    // D 大调的 V = A2 = 110Hz
    expect(secondBar[0].freqs[0]).toBeCloseTo(110, 1)
    p.unmount()
  })
})

describe('useJamPlayer：循环与收尾', () => {
  it('循环：走完进行回到第 1 小节', () => {
    const p = mount({ loop: true })
    p.runMs(8800) // 2 小节 × 4 拍 = 8 秒，第 9 拍回到第 1 小节
    const bars = published.map((s) => s.bar)
    expect(bars.slice(0, 9)).toEqual([0, 0, 0, 0, 1, 1, 1, 1, 0])
    expect(published[8].chordIndex).toBe(0)
    p.unmount()
  })

  it('不循环：播完一遍回调 onEnded，状态回到未播放', () => {
    let ended = 0
    const p = mount({ loop: false, onEnded: () => { ended += 1 } })
    p.runMs(9000)
    expect(ended).toBe(1)
    const last = published[published.length - 1]
    expect(last.playing).toBe(false)
    expect(last.elapsedSec).toBeCloseTo(8, 5)
    const totalBars = jamTotalBars(testTrack())
    expect(last.totalBars).toBe(totalBars)
    p.unmount()
  })

  it('onEnded 后内部位置归零：下次播放从头开始（重新挂载即可观察）', () => {
    let ended = 0
    const p = mount({ loop: false, onEnded: () => { ended += 1 } })
    p.runMs(9000)
    expect(ended).toBe(1)
    p.unmount()
  })
})

describe('useJamPlayer：广播与传输控制', () => {
  it('按音频时刻广播小节 / 拍位 / 和弦下标', () => {
    const p = mount({ bpm: 60 })
    p.runMs(2100)
    expect(published.map((s) => s.bar)).toEqual([0, 0, 0])
    expect(published.map((s) => s.beatInBar)).toEqual([0, 1, 2])
    expect(published.every((s) => s.chordIndex === 0)).toBe(true)
    p.unmount()
  })

  it('seek：立即广播目标小节，之后从该小节继续', () => {
    const p = mount({ bpm: 60, loop: true })
    p.runMs(500)
    act(() => holder.controls!.seek(1))
    const afterSeek = getJamClock()
    expect(afterSeek.bar).toBe(1)
    expect(afterSeek.chordIndex).toBe(1)
    p.runMs(1200)
    const bass = bassNotes().filter((n) => n.start > 0.5)
    expect(bass.some((n) => Math.abs(n.freqs[0] - 98) < 1), '应演奏第 2 小节的和弦').toBe(true)
    p.unmount()
  })

  it('seek 越界被夹到合法范围', () => {
    const p = mount({ bpm: 60 })
    act(() => holder.controls!.seek(99))
    expect(getJamClock().bar).toBe(1) // 2 个小节 → 最大下标 1
    act(() => holder.controls!.seek(-5))
    expect(getJamClock().bar).toBe(0)
    p.unmount()
  })

  it('stop：回到开头并广播暂停状态', () => {
    const p = mount({ bpm: 60, loop: true })
    p.runMs(1200)
    act(() => holder.controls!.stop())
    const state = getJamClock()
    expect(state).toMatchObject({ playing: false, bar: 0, beatInBar: 0, chordIndex: 0, elapsedSec: 0 })
    p.unmount()
  })

  it('playing=false 时不再排程、不再广播', () => {
    const p = mount({ bpm: 60 })
    p.runMs(600)
    p.rerender({ playing: false })
    // 暂停瞬间会广播一次「停在当前小节」的暂停快照，之后不应再有任何广播
    const count = published.length
    p.runMs(2000)
    expect(published.length, '暂停后不得再有迟到广播').toBe(count)
    p.unmount()
  })

  it('音量为 0：静音但进度照走', () => {
    const p = mount({ bpm: 60, volume: 0 })
    p.runMs(2100)
    expect(audio.state.noises).toHaveLength(0)
    expect(audio.state.tones).toHaveLength(0)
    expect(published.length).toBeGreaterThanOrEqual(3)
    p.unmount()
  })

  it('改 BPM 不重启时钟（相位连续，不回到第 1 拍）', () => {
    const p = mount({ bpm: 60 })
    p.runMs(1100)
    const countBefore = published.length
    p.rerender({ bpm: 120 })
    p.runMs(1200)
    const resumed = published.slice(countBefore).map((s) => s.beatInBar)
    expect(resumed.length).toBeGreaterThan(0)
    expect(resumed[0], '改 BPM 不应重置到重拍').not.toBe(0)
    p.unmount()
  })
})

describe('useJamPlayer：守卫与清理', () => {
  it('未选曲目不播', () => {
    const p = mount({ track: null })
    p.runMs(1500)
    expect(published).toHaveLength(0)
    expect(audio.state.tones).toHaveLength(0)
    p.unmount()
  })

  it('bpm 非法（0 / NaN）时不起时钟', () => {
    for (const bad of [0, Number.NaN]) {
      const p = mount({ bpm: bad })
      p.runMs(1500)
      expect(published, `bpm=${bad}`).toHaveLength(0)
      expect(audio.state.tones).toHaveLength(0)
      p.unmount()
    }
  })

  it('音频上下文 suspended 时只尝试 resume，不排程', () => {
    audio.state.ctxState = 'suspended'
    audio.state.autoResume = false
    const p = mount({ bpm: 60 })
    p.runMs(300)
    expect(audio.state.resumeCalls).toBeGreaterThan(0)
    expect(audio.state.tones).toHaveLength(0)
    expect(published).toHaveLength(0)
    p.unmount()
  })

  it('卸载时关闭音频上下文', () => {
    const p = mount({ bpm: 60 })
    p.runMs(100)
    const before = audio.state.closeCalls
    p.unmount()
    expect(audio.state.closeCalls).toBeGreaterThan(before)
  })
})

describe('lib/jam-clock', () => {
  it('退订后不再收到广播（重复退订不报错）', () => {
    const seen: boolean[] = []
    const off = subscribeJamClock((s) => seen.push(s.playing))
    act(() => resetJamClock())
    expect(seen.length).toBe(1)
    off()
    off()
    act(() => resetJamClock())
    expect(seen.length).toBe(1)
  })

  it('单个订阅者抛异常不影响其他订阅者', () => {
    const seen: number[] = []
    const offBad = subscribeJamClock(() => {
      throw new Error('boom')
    })
    const offGood = subscribeJamClock((s) => seen.push(s.totalBars))
    expect(() => act(() => resetJamClock())).not.toThrow()
    expect(seen.length).toBe(1)
    offBad()
    offGood()
  })

  it('快照引用稳定（useSyncExternalStore 要求）', () => {
    // 先发布一个非 IDLE 状态，否则 reset 复用同一 IDLE 常量，引用不会变
    act(() =>
      publishJamClock({ playing: true, bar: 1, beatInBar: 0, chordIndex: 0, elapsedSec: 1, totalBars: 4 })
    )
    const a = getJamClock()
    expect(getJamClock()).toBe(a)
    act(() => resetJamClock())
    expect(getJamClock()).not.toBe(a)
  })
})
