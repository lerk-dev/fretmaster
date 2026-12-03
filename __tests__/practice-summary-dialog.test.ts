/**
 * PracticeSummaryDialog —— 练习总结弹窗契约测试
 *
 * 受控 Dialog（open / data / 回调来自 props，内容 portal 到 document.body）。
 * 两块契约最容易写错：
 *  ① **分档是「含下界」比较**：`>= 0.8` 才 🎉/「优秀」，`>= 0.5` 才 👍/「不错」，否则 💪/「继续加油」
 *  ② **「再练一次」先关弹窗、再触发回调**（顺序反了会导致回调在弹窗仍打开时执行）
 */
import { describe, it, expect, afterEach, vi } from 'vitest'
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { PracticeSummaryDialog, type PracticeSummaryData, answerSpeedPerMinute, formatDuration } from '@/components/practice-summary-dialog'
import { TRANSLATIONS } from '@/lib/i18n'

class ResizeObserverStub {
  observe() {}
  unobserve() {}
  disconnect() {}
}
;(globalThis as unknown as Record<string, unknown>).ResizeObserver = ResizeObserverStub
;(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true

const tZh = (k: string) => (TRANSLATIONS['zh-CN'] as Record<string, string>)[k] ?? k
const tEn = (k: string) => (TRANSLATIONS['en'] as Record<string, string>)[k] ?? k

type Props = Record<string, unknown>
let root: Root | null = null
let container: HTMLDivElement | null = null

function mount(props: Props = {}) {
  const seq: string[] = []
  const data: PracticeSummaryData = { correct: 8, total: 10, duration: 125 }
  const base: Props = {
    open: true,
    onOpenChange: () => seq.push('close'),
    data,
    onPracticeAgain: () => seq.push('again'),
    t: tZh,
    ...props,
  }
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
  act(() => {
    root!.render(createElement(PracticeSummaryDialog as never, base as never))
  })
  const text = () => document.body.textContent ?? ''
  /**
   * 统计卡片所在网格：**不能用 `div.grid`** —— radix 的 DialogContent 自身也带 `grid` 类，
   * 会一起命中（实测 `div.grid > div` 返回 8 个）。用 `grid-cols-2` 唯一定位。
   * 每个卡片内部恰好 2 个 div：[0] 数值、[1] 标签。
   */
  const statCells = () =>
    [...(document.body.querySelector('div.grid-cols-2')?.children ?? [])] as HTMLElement[]
  const statValues = () => statCells().map((cell) => cell.children[0].textContent)
  const statLabels = () => statCells().map((cell) => cell.children[1].textContent)
  /** 表情：`[aria-hidden]` 会命中 radix 给外部内容加的一堆，改按内容匹配 */
  const emoji = () =>
    [...document.body.querySelectorAll('div')]
      .map((d) => d.textContent ?? '')
      .find((v) => /^(🎉|👍|💪)$/.test(v))
  const buttons = () => [...document.body.querySelectorAll('button')] as HTMLButtonElement[]
  const btn = (label: string) => buttons().find((b) => b.textContent?.trim() === label)
  const click = (el: HTMLElement | undefined) => {
    expect(el, '待点击元素应存在').toBeTruthy()
    act(() => {
      el!.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))
    })
  }
  const unmount = () => {
    act(() => root?.unmount())
    container?.remove()
    root = null
    container = null
  }
  return { seq, text, statValues, statLabels, emoji, buttons, btn, click, unmount }
}

afterEach(() => {
  vi.restoreAllMocks()
  document.body.innerHTML = ''
})

describe('PracticeSummaryDialog', () => {
  describe('显隐与文案', () => {
    it('open=false 时不渲染内容', () => {
      const p = mount({ open: false })
      expect(p.text()).not.toContain(tZh('practice_summary_title'))
      p.unmount()
    })

    it('标题走 t()，中英各验', () => {
      const zh = mount()
      expect(zh.text()).toContain(tZh('practice_summary_title'))
      zh.unmount()
      const en = mount({ t: tEn })
      expect(en.text()).toContain(tEn('practice_summary_title'))
      en.unmount()
    })

    it('四个统计卡片标签齐全且顺序固定（正确/错误/正确率/时长）', () => {
      const p = mount()
      expect(p.statLabels()).toEqual([
        tZh('practice_summary_correct'),
        tZh('practice_summary_wrong'),
        tZh('practice_summary_accuracy'),
        tZh('practice_summary_duration'),
      ])
      p.unmount()
    })
  })

  describe('分档（含下界比较）', () => {
    const tier = (correct: number, total: number) => {
      const p = mount({ data: { correct, total, duration: 0 } })
      const out = { emoji: p.emoji(), text: p.text() }
      p.unmount()
      return out
    }

    it('≥80% → 🎉 + 优秀（边界 0.8 含）', () => {
      expect(tier(8, 10).emoji).toBe('🎉')
      expect(tier(8, 10).text).toContain(tZh('practice_summary_excellent'))
      expect(tier(10, 10).emoji).toBe('🎉')
      // 79% 落入下一档
      expect(tier(79, 100).emoji).toBe('👍')
    })

    it('≥50% 且 <80% → 👍 + 不错（边界 0.5 含）', () => {
      expect(tier(5, 10).emoji).toBe('👍')
      expect(tier(5, 10).text).toContain(tZh('practice_summary_good'))
      expect(tier(79, 100).text).toContain(tZh('practice_summary_good'))
      // 49% 落入最后一档
      expect(tier(49, 100).emoji).toBe('💪')
    })

    it('<50% → 💪 + 继续加油', () => {
      expect(tier(4, 10).emoji).toBe('💪')
      expect(tier(4, 10).text).toContain(tZh('practice_summary_keep'))
      expect(tier(0, 10).emoji).toBe('💪')
    })

    it('total=0 → 💪 + 继续加油（不出现除零）', () => {
      const p = mount({ data: { correct: 0, total: 0, duration: 0 } })
      expect(p.emoji()).toBe('💪')
      expect(p.text()).toContain(tZh('practice_summary_keep'))
      p.unmount()
    })
  })

  describe('四项数值', () => {
    it('正确数 / 错误数 = total - correct', () => {
      const p = mount({ data: { correct: 7, total: 10, duration: 0 } })
      const [correct, wrong] = p.statValues()
      expect(correct).toBe('7')
      expect(wrong).toBe('3')
      p.unmount()
    })

    it('正确率取整（四舍五入），total=0 时为 0%', () => {
      const p1 = mount({ data: { correct: 1, total: 3, duration: 0 } })
      expect(p1.statValues()[2]).toBe('33%')
      p1.unmount()
      const p2 = mount({ data: { correct: 2, total: 3, duration: 0 } })
      expect(p2.statValues()[2]).toBe('67%')
      p2.unmount()
      const p3 = mount({ data: { correct: 0, total: 0, duration: 0 } })
      expect(p3.statValues()[2]).toBe('0%')
      p3.unmount()
    })

    it('时长格式化：<1 小时 M:SS（秒位补零），≥1 小时 H:MM:SS（增强后行为）', () => {
      // 🚨 增强（2026-11-03）：≥1 小时的会话从 '61:01' 改为 '1:01:01'。
      // 旧写法把 3725 秒显示成 '62:05'，长会话读起来像 62 分钟；此处是**有意**的行为变更。
      const cases: [number, string][] = [
        [0, '0:00'],
        [59, '0:59'],
        [60, '1:00'],
        [125, '2:05'],
        [3599, '59:59'],
        [3600, '1:00:00'],
        [3661, '1:01:01'],
        [3725, '1:02:05'],
        [7325, '2:02:05'],
      ]
      for (const [duration, expected] of cases) {
        const p = mount({ data: { correct: 1, total: 1, duration } })
        expect(p.statValues()[3], `duration=${duration}`).toBe(expected)
        p.unmount()
      }
    })
  })

  describe('答题速度（增强）', () => {
    const speedText = (total: number, duration: number) => {
      const p = mount({ data: { correct: 1, total, duration } })
      const node = document.body.querySelector('[data-testid="practice-summary-speed"]')
      const out = node?.textContent ?? null
      p.unmount()
      return out
    }

    it('显示「题/分钟」，保留 1 位小数：10 题 / 125 秒 = 4.8', () => {
      expect(speedText(10, 125)).toContain('4.8')
      // 标签走 i18n
      expect(speedText(10, 125)).toContain(tZh('practice_summary_speed'))
    })

    it('total=0 或 duration=0 时整行不渲染（不显示 0 或 Infinity）', () => {
      expect(speedText(0, 125)).toBeNull()
      expect(speedText(10, 0)).toBeNull()
      expect(speedText(0, 0)).toBeNull()
    })

    it('纯函数口径：answerSpeedPerMinute / formatDuration', () => {
      expect(answerSpeedPerMinute(10, 125)).toBe(4.8)
      expect(answerSpeedPerMinute(3, 60)).toBe(3)
      expect(answerSpeedPerMinute(0, 60)).toBeNull()
      expect(answerSpeedPerMinute(5, 0)).toBeNull()
      expect(formatDuration(3725)).toBe('1:02:05')
      expect(formatDuration(125)).toBe('2:05')
      expect(formatDuration(-5)).toBe('0:00') // 负数兜底
    })
  })

  describe('下阶段建议（增强）', () => {
    const weakNode = () => document.body.querySelector('[data-testid="practice-summary-weak"]')

    it('有弱项时渲染列表：弦号 1 起、正确率取整', () => {
      const p = mount({
        data: {
          correct: 3,
          total: 10,
          duration: 60,
          weakPositions: [
            { stringIndex: 0, fret: 3, total: 5, correct: 1 },
            { stringIndex: 2, fret: 5, total: 4, correct: 3 },
          ],
        },
      })
      const block = weakNode()
      expect(block).toBeTruthy()
      // stringIndex 0 → 「1 弦」；1/5 = 20%
      expect(block!.textContent).toContain('1 弦 3 品')
      expect(block!.textContent).toContain('20%')
      expect(block!.textContent).toContain('3 弦 5 品')
      expect(block!.textContent).toContain('75%')
      p.unmount()
    })

    it('没有弱项（省略 / 空数组）时不渲染该区块', () => {
      const p = mount()
      expect(weakNode()).toBeNull()
      p.unmount()
      const q = mount({ data: { correct: 1, total: 1, duration: 10, weakPositions: [] } })
      expect(weakNode()).toBeNull()
      q.unmount()
    })
  })

  describe('两个按钮', () => {
    it('「关闭」走 onClose（未传时回退 onOpenChange(false)）', () => {
      const p = mount()
      p.click(p.btn(tZh('practice_summary_close')))
      expect(p.seq).toEqual(['close'])
      p.unmount()

      // 传了 onClose ⇒ 不再回传 onOpenChange：调用方靠这个区分「关闭」与「再练一次」
      let closeCalls = 0
      const q = mount({ onClose: () => { closeCalls++ } })
      q.click(q.btn(tZh('practice_summary_close')))
      expect(closeCalls).toBe(1)
      expect(q.seq).toEqual([])
      q.unmount()
    })

    it('「再练一次」只触发回调，不自作主张关弹窗（关弹窗由调用方负责）', () => {
      const p = mount()
      p.click(p.btn(tZh('practice_summary_again')))
      expect(p.seq).toEqual(['again'])
      p.unmount()
    })

    it('英文模式下两个按钮文案取英文', () => {
      const p = mount({ t: tEn })
      expect(p.btn(tEn('practice_summary_close'))).toBeTruthy()
      expect(p.btn(tEn('practice_summary_again'))).toBeTruthy()
      p.unmount()
    })
  })
})
