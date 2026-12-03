/**
 * components/jam-player.tsx 的契约测试（#6）。
 *
 * JamPlayer 是受控组件：除了「播放进度」从 `lib/jam-clock.ts` 订阅之外，
 * 其余状态全靠 props + 回调。这里断言两件事：
 *  ① 每个控件都能把意图正确地抛给页面（播放/停止/循环/调/级数/跳小节）；
 *  ② 时钟广播能正确驱动「当前和弦高亮 + 大字级数 + 进度条」。
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { JamPlayer, type JamPlayerProps } from '@/components/jam-player'
import { buildJamChords, jamTotalSeconds } from '@/lib/jam-progression'
import { getJamTrack } from '@/lib/jam-tracks'
import { publishJamClock, resetJamClock } from '@/lib/jam-clock'
import { TRANSLATIONS } from '@/lib/i18n'

;(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true
// Radix Slider（伴奏音量）在 layout effect 里用 ResizeObserver 量轨道尺寸
;(globalThis as Record<string, unknown>).ResizeObserver ||= class {
  observe() { /* noop */ }
  unobserve() { /* noop */ }
  disconnect() { /* noop */ }
}

const t = (key: string) => (TRANSLATIONS['zh-CN'] as Record<string, string>)[key] ?? key

let root: Root | null = null
let container: HTMLDivElement | null = null

const track = getJamTrack('pop-four-chords')!
const chords = buildJamChords(track, 'C')

function baseProps(overrides: Partial<JamPlayerProps> = {}): JamPlayerProps {
  return {
    t,
    track,
    chords,
    keyName: 'C',
    bpm: 84,
    playing: false,
    loop: true,
    degreeDisplay: 'roman',
    volume: 60,
    parts: { drums: true, bass: true, comp: true, click: false },
    onTogglePart: vi.fn(),
    soloPart: null,
    onToggleSoloPart: vi.fn(),
    onVolumeChange: vi.fn(),
    onTogglePlay: vi.fn(),
    onStop: vi.fn(),
    onToggleLoop: vi.fn(),
    onBpmChange: vi.fn(),
    onTranspose: vi.fn(),
    onDegreeDisplayChange: vi.fn(),
    onSeek: vi.fn(),
    onBack: vi.fn(),
    ...overrides,
  }
}

function mount(props: JamPlayerProps) {
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
  act(() => {
    root!.render(createElement(JamPlayer as never, props as never))
  })
  const q = (selector: string) => container!.querySelector(selector) as HTMLElement | null
  const byTestId = (id: string) => q(`[data-testid="${id}"]`) as HTMLElement | null
  const buttonByText = (text: string) =>
    [...container!.querySelectorAll('button')].find((b) => b.textContent?.includes(text)) as HTMLButtonElement | null
  const click = (el: Element | null) => {
    expect(el, '要点击的元素不存在').toBeTruthy()
    act(() => {
      el!.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    })
  }
  return { q, byTestId, buttonByText, click }
}

beforeEach(() => {
  act(() => resetJamClock())
})
afterEach(() => {
  act(() => root?.unmount())
  container?.remove()
  root = null
  container = null
  act(() => resetJamClock())
  document.body.innerHTML = ''
})

describe('JamPlayer：渲染', () => {
  it('渲染标题、进行、风格、速度与和弦卡片', () => {
    const p = mount(baseProps())
    expect(container!.textContent).toContain('四和弦循环')
    expect(container!.textContent).toContain('I–V–vi–IV')
    expect(p.byTestId('jam-key')?.textContent).toBe('C')
    for (let i = 0; i < chords.length; i++) {
      expect(p.byTestId(`jam-chord-${i}`), `缺少第 ${i} 张和弦卡`).toBeTruthy()
    }
    // 卡片上同时有级数与和弦名
    expect(p.byTestId('jam-chord-0')?.textContent).toContain('C')
    expect(p.byTestId('jam-chord-0')?.textContent).toContain('I')
  })

  it('播放中显示暂停图标语义（aria-label 切换）', () => {
    const p = mount(baseProps({ playing: true }))
    expect(p.byTestId('jam-play-toggle')?.getAttribute('aria-label')).toBe('暂停')
    act(() => root!.render(createElement(JamPlayer as never, baseProps({ playing: false }) as never)))
    expect(p.byTestId('jam-play-toggle')?.getAttribute('aria-label')).toBe('播放')
  })
})

/**
 * 混音条（借鉴 JammLab）：想自己弹的那一轨可以静音。
 * 关键在于「默认全开 + 状态一眼可辨（aria-pressed）+ 点击按声部回传」。
 */
describe('JamPlayer：声部混音', () => {
  it('四个声部按钮都在，默认鼓/贝斯/和弦开、节拍器关', () => {
    const p = mount(baseProps())
    for (const part of ['drums', 'bass', 'comp', 'click']) {
      expect(p.byTestId(`jam-part-${part}`), `缺少 ${part} 按钮`).toBeTruthy()
    }
    expect(p.byTestId('jam-part-drums')?.getAttribute('aria-pressed')).toBe('true')
    expect(p.byTestId('jam-part-bass')?.getAttribute('aria-pressed')).toBe('true')
    expect(p.byTestId('jam-part-comp')?.getAttribute('aria-pressed')).toBe('true')
    expect(p.byTestId('jam-part-click')?.getAttribute('aria-pressed')).toBe('false')
  })

  it('点击按声部回传（页面负责取反）', () => {
    const onTogglePart = vi.fn()
    const p = mount(baseProps({ onTogglePart }))
    p.click(p.byTestId('jam-part-bass'))
    expect(onTogglePart).toHaveBeenCalledWith('bass')
    p.click(p.byTestId('jam-part-click'))
    expect(onTogglePart).toHaveBeenCalledWith('click')
  })

  it('静音的声部视觉上被划掉（aria-pressed=false 且带删除线）', () => {
    const p = mount(baseProps({ parts: { drums: false, bass: true, comp: true, click: false } }))
    expect(p.byTestId('jam-part-drums')?.getAttribute('aria-pressed')).toBe('false')
    expect(p.byTestId('jam-part-drums')?.className).toContain('line-through')
  })
})

/**
 * 单独试听（solo）：只听一个声部，用来核对自己正在练的那条线。
 * 与静音是两套语义（solo 优先于 mute，判定在 lib/jam-mixer.ts），
 * 组件侧只负责「把意图抛给页面」与「当前 solo 状态可见」。
 */
describe('JamPlayer：单独试听（solo）', () => {
  it('四个 solo 按钮都在，默认全部未按下', () => {
    const p = mount(baseProps())
    for (const part of ['drums', 'bass', 'comp', 'click']) {
      const btn = p.byTestId(`jam-solo-${part}`)
      expect(btn, `缺少 ${part} 的 solo 按钮`).toBeTruthy()
      expect(btn?.getAttribute('aria-pressed')).toBe('false')
    }
  })

  it('点击按声部回传（页面负责「再点一次取消」）', () => {
    const onToggleSoloPart = vi.fn()
    const p = mount(baseProps({ onToggleSoloPart }))
    p.click(p.byTestId('jam-solo-bass'))
    expect(onToggleSoloPart).toHaveBeenCalledWith('bass')
  })

  it('当前 solo 的声部 aria-pressed=true，其余保持 false', () => {
    const p = mount(baseProps({ soloPart: 'comp' }))
    expect(p.byTestId('jam-solo-comp')?.getAttribute('aria-pressed')).toBe('true')
    expect(p.byTestId('jam-solo-drums')?.getAttribute('aria-pressed')).toBe('false')
  })
})

describe('JamPlayer：控件回调', () => {
  it('播放 / 停止 / 循环 / 返回', () => {
    const props = baseProps()
    const p = mount(props)
    p.click(p.byTestId('jam-play-toggle'))
    expect(props.onTogglePlay).toHaveBeenCalledTimes(1)
    p.click(p.byTestId('jam-stop'))
    expect(props.onStop).toHaveBeenCalledTimes(1)
    p.click(p.byTestId('jam-loop'))
    expect(props.onToggleLoop).toHaveBeenCalledTimes(1)
    p.click(p.q('[aria-label="返回曲库"]'))
    expect(props.onBack).toHaveBeenCalledTimes(1)
  })

  it('升降调按钮分别抛 +1 / -1', () => {
    const props = baseProps()
    const p = mount(props)
    p.click(p.q('[aria-label="调 +1"]'))
    expect(props.onTranspose).toHaveBeenLastCalledWith(1)
    p.click(p.q('[aria-label="调 -1"]'))
    expect(props.onTranspose).toHaveBeenLastCalledWith(-1)
  })

  it('级数显示三档', () => {
    const props = baseProps()
    const p = mount(props)
    p.click(p.buttonByText('数字'))
    expect(props.onDegreeDisplayChange).toHaveBeenCalledWith('arabic')
    p.click(p.buttonByText('关'))
    expect(props.onDegreeDisplayChange).toHaveBeenCalledWith('off')
  })

  it('点击和弦卡跳到对应小节（barsPerChord=1 ⇒ 第 3 张卡 = 第 3 小节）', () => {
    const props = baseProps()
    const p = mount(props)
    p.click(p.byTestId('jam-chord-2'))
    expect(props.onSeek).toHaveBeenCalledWith(2)
  })

  it('显示伴奏音量百分比（0% 时高亮提示，避免「没声音不知道为什么」）', () => {
    const p = mount(baseProps({ volume: 0 }))
    const value = p.byTestId('jam-volume-value')
    expect(value?.textContent).toBe('0%')
    expect(value?.className).toContain('text-destructive')
    act(() =>
      root!.render(createElement(JamPlayer as never, baseProps({ volume: 65 }) as never))
    )
    expect(p.byTestId('jam-volume-value')?.textContent).toBe('65%')
  })

  it('BPM 输入在失焦时上报数值', () => {
    const props = baseProps()
    mount(props)
    const input = container!.querySelector('input[type="number"]') as HTMLInputElement
    act(() => {
      input.value = '120'
      input.dispatchEvent(new FocusEvent('focusout', { bubbles: true }))
    })
    expect(props.onBpmChange).toHaveBeenCalledWith(120)
  })
})

describe('JamPlayer：时钟驱动', () => {
  it('当前和弦高亮 + 大字级数 + 进度条跟着时钟走', () => {
    const p = mount(baseProps())
    expect(p.byTestId('jam-chord-0')?.getAttribute('aria-pressed')).toBe('true')

    const totalSeconds = jamTotalSeconds(track, 84)
    act(() =>
      publishJamClock({
        playing: true,
        bar: 2,
        beatInBar: 1,
        chordIndex: 2,
        elapsedSec: totalSeconds / 2,
        totalBars: 4,
      })
    )
    expect(p.byTestId('jam-chord-2')?.getAttribute('aria-pressed')).toBe('true')
    expect(p.byTestId('jam-chord-0')?.getAttribute('aria-pressed')).toBe('false')
    // 第 3 个和弦是 vi（A 小三）⇒ 大字级数显示 vi
    expect(p.byTestId('jam-degree')?.textContent).toBe('vi')
    const fill = p.byTestId('jam-progress-fill')
    expect(fill?.style.width).toBe('50%')
  })

  it('级数显示为「关」时大字为空', () => {
    const p = mount(baseProps({ degreeDisplay: 'off' }))
    act(() =>
      publishJamClock({ playing: true, bar: 0, beatInBar: 0, chordIndex: 0, elapsedSec: 0, totalBars: 4 })
    )
    expect(p.byTestId('jam-degree')?.textContent).toBe('')
  })
})
