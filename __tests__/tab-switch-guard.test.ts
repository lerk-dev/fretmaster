/**
 * lib/tab-switch-guard.ts —— 「练习中切页面要不要先确认」的判据。
 *
 * 背景：练习中切 tab 会 `resetPractice()`，本轮分数与题目清零，而移动端底部导航很容易误触。
 * 这条判据只有三个条件，任一条件写错都会出现两类坏结果：
 *   - 漏问：练习中切走直接清零（用户丢分且无法撤销）；
 *   - 滥问：没在练习、或只是重复点当前 tab 也弹窗（每次点「课程」回总览都要确认）。
 */
import { describe, it, expect } from 'vitest'
import { shouldConfirmTabSwitch } from '@/lib/tab-switch-guard'

const base = { isPlaying: true, confirmEnabled: true, fromTab: 'practice', toTab: 'chord' }

describe('shouldConfirmTabSwitch', () => {
  it('练习中 + 开关打开 + 真的换页面 ⇒ 需要确认', () => {
    expect(shouldConfirmTabSwitch(base)).toBe(true)
  })

  it('没在练习 ⇒ 不确认（普通浏览页面不该被打断）', () => {
    expect(shouldConfirmTabSwitch({ ...base, isPlaying: false })).toBe(false)
  })

  it('用户关掉确认开关 ⇒ 不确认（但仍会按原逻辑重置练习）', () => {
    expect(shouldConfirmTabSwitch({ ...base, confirmEnabled: false })).toBe(false)
  })

  it('点当前 tab ⇒ 不确认（重复点击不是切换，如「课程」二次点击回总览）', () => {
    expect(shouldConfirmTabSwitch({ ...base, toTab: 'practice' })).toBe(false)
  })

  it('三个条件同时不满足 ⇒ 不确认（判据不是 or 拼接）', () => {
    expect(
      shouldConfirmTabSwitch({
        isPlaying: false,
        confirmEnabled: false,
        fromTab: 'practice',
        toTab: 'practice',
      })
    ).toBe(false)
  })
})
