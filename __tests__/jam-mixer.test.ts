/**
 * lib/jam-mixer.ts —— 「这一拍某个声部该不该出声」。
 *
 * 为什么值得单独钉：solo 与静音是两套语义，判定若散落在排程的四个分支里
 * （鼓 / 贝斯 / 和弦 / 节拍器），改一处必然漏三处，症状是「按了 solo 还有别的声部在响」。
 */
import { describe, it, expect } from 'vitest'
import { isJamPartAudible } from '@/lib/jam-mixer'

const allOn = { drums: true, bass: true, comp: true, click: true }

describe('isJamPartAudible', () => {
  it('没有 solo：按用户自己的开关', () => {
    expect(isJamPartAudible(allOn, null, 'drums')).toBe(true)
    expect(isJamPartAudible({ ...allOn, bass: false }, null, 'bass')).toBe(false)
  })

  it('solo 生效：只有该声部出声，其余全部让位', () => {
    expect(isJamPartAudible(allOn, 'bass', 'bass')).toBe(true)
    expect(isJamPartAudible(allOn, 'bass', 'drums')).toBe(false)
    expect(isJamPartAudible(allOn, 'bass', 'comp')).toBe(false)
  })

  it('solo 覆盖静音：被 solo 的声部即使原本静音也要出声', () => {
    expect(isJamPartAudible({ ...allOn, bass: false }, 'bass', 'bass')).toBe(true)
  })

  it('solo 节拍器时点击声恢复（否则「试听 click」等于没声音）', () => {
    expect(isJamPartAudible({ ...allOn, click: false }, 'click', 'click')).toBe(true)
    expect(isJamPartAudible({ ...allOn, click: false }, null, 'click')).toBe(false)
  })
})
