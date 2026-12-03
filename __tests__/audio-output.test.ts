/**
 * 输出设备选择（lib/audio-output.ts）
 *
 * 核心是**注册表语义**：回放 / 节拍器 / 伴奏 / Jam 各自建 AudioContext，
 * 设置里换设备时每一处都要跟着换 —— 漏掉任意一处，那一路声音就仍从扬声器出来，
 * 继续串进麦克风。这类缺陷不会报错，只会让用户觉得「戴耳机也没用」。
 */
import { describe, it, expect, beforeEach, vi } from 'vitest'
import {
  applySelectedOutputDevice,
  getSelectedOutputDeviceId,
  isOutputSelectionSupported,
  listAudioOutputDevices,
  resetAudioOutputForTests,
  setOutputDevice,
} from '@/lib/audio-output'

/** 最小 ctx：只需要 state 与 setSinkId */
function fakeCtx(state: AudioContextState = 'running') {
  const calls: string[] = []
  const ctx = {
    state,
    setSinkId: async (id: string) => {
      calls.push(id)
    },
  } as unknown as AudioContext
  return { ctx, calls }
}

describe('audio-output 注册表', () => {
  beforeEach(() => {
    resetAudioOutputForTests()
  })

  it('未选设备时登记 ctx 不调用 setSinkId（维持系统默认）', async () => {
    const { ctx, calls } = fakeCtx()
    await expect(applySelectedOutputDevice(ctx)).resolves.toBe(true)
    expect(calls).toEqual([])
  })

  it('切换设备后所有登记过的 ctx 一起跟随（节拍器/伴奏/回放不许漏）', async () => {
    const a = fakeCtx()
    const b = fakeCtx()
    await applySelectedOutputDevice(a.ctx)
    await applySelectedOutputDevice(b.ctx)

    await setOutputDevice('spk1')
    expect(a.calls).toEqual(['spk1'])
    expect(b.calls).toEqual(['spk1'])

    // 切回系统默认 ⇒ setSinkId('')
    await setOutputDevice(null)
    expect(a.calls).toEqual(['spk1', ''])
    expect(getSelectedOutputDeviceId()).toBe('')
  })

  it('登记晚于设置（先选了设备，后建的 ctx）也能拿到当前设备', async () => {
    await setOutputDevice('spk1')
    const { ctx, calls } = fakeCtx()
    await applySelectedOutputDevice(ctx)
    expect(calls).toEqual(['spk1'])
  })

  it('已关闭的 ctx 被剔除，不再跟随设置', async () => {
    const { ctx, calls } = fakeCtx('closed')
    await applySelectedOutputDevice(ctx)
    await setOutputDevice('spk1')
    expect(calls).toEqual([])
  })

  it('setSinkId 抛异常时返回 false，但不打断后续 ctx', async () => {
    const broken = {
      state: 'running',
      setSinkId: async () => {
        throw new Error('device gone')
      },
    } as unknown as AudioContext
    const ok = fakeCtx()
    await applySelectedOutputDevice(broken)
    await applySelectedOutputDevice(ok.ctx)

    await expect(setOutputDevice('spk1')).resolves.toBe(false)
    // 失败不影响另一个 ctx 正常切换
    expect(ok.calls).toEqual(['spk1'])
  })
})

describe('设备枚举', () => {
  beforeEach(() => {
    resetAudioOutputForTests()
  })

  it('只保留真实输出设备（排掉 default 与空 id，它们等价于「系统默认」）', async () => {
    // jsdom 的 navigator.mediaDevices 是只读 getter，只能 mock 方法本身
    const spy = vi.spyOn(navigator.mediaDevices, 'enumerateDevices').mockResolvedValue([
      { kind: 'audioinput', deviceId: 'mic1', label: 'Mic' },
      { kind: 'audiooutput', deviceId: 'default', label: 'Default' },
      { kind: 'audiooutput', deviceId: '', label: '' },
      { kind: 'audiooutput', deviceId: 'spk1', label: 'Speakers' },
    ] as MediaDeviceInfo[])
    try {
      const list = await listAudioOutputDevices()
      expect(list.map((d) => d.deviceId)).toEqual(['spk1'])
    } finally {
      spy.mockRestore()
    }
  })

  it('枚举抛异常时返回空数组（不阻断设置面板渲染）', async () => {
    const spy = vi.spyOn(navigator.mediaDevices, 'enumerateDevices').mockRejectedValue(new Error('denied'))
    try {
      await expect(listAudioOutputDevices()).resolves.toEqual([])
    } finally {
      spy.mockRestore()
    }
  })

  it('isOutputSelectionSupported 返回布尔值且不抛异常', () => {
    expect(typeof isOutputSelectionSupported()).toBe('boolean')
  })
})
