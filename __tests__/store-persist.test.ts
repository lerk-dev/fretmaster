/**
 * lib/store.ts 的**持久化链路**契约测试。
 *
 * 为什么单独一个文件：`debounceStorage` 是持久化的唯一落盘通道，而它此前
 * 在任何测试里都跑不到 —— 见 __tests__/setup.ts 里那段说明：全局 localStorage 桩
 * 少了 `key`，`storage.key.bind(storage)` 抛 TypeError，`createJSONStorage` 静默
 * 返回 undefined，zustand persist 于是打印 "given storage is currently unavailable"
 * 并**整条写入链路停用**。也就是说：以前所有 store 测试都运行在「持久化关闭」的环境里，
 * 「写得太频繁」与「写丢失」这两类问题不可能被发现。
 *
 * 本文件覆盖两层：
 *  A. `debounceStorage` 单元（自造 Storage，直接观察写入时机与合并语义）；
 *  B. 真实 localStorage 上的 persist 端到端（白名单 / version / migrate / rehydrate）。
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { useAppStore, debounceStorage, migratePersistedState, mergePersistedState } from '@/lib/store'

const KEY = 'fretmaster-store'
const ls = () => window.localStorage

// ------------------------------------------------------------ 自造 Storage

function makeFakeStorage() {
  const data = new Map<string, string>()
  const log: string[] = []
  const fake: Storage = {
    getItem: (k) => (data.has(k) ? data.get(k)! : null),
    setItem: (k, v) => { log.push(`set:${k}=${v}`); data.set(k, String(v)) },
    removeItem: (k) => { log.push(`rm:${k}`); data.delete(k) },
    clear: () => { log.push('clear'); data.clear() },
    key: (i) => Array.from(data.keys())[i] ?? null,
    get length() { return data.size },
  }
  return { fake, data, log }
}

// -------------------------------------------------------- A. debounceStorage

describe('debounceStorage：300ms 写入合并', () => {
  beforeEach(() => { vi.useFakeTimers() })
  afterEach(() => { vi.useRealTimers() })

  it('setItem 不立即落盘，300ms 后才落盘', () => {
    const { fake, data } = makeFakeStorage()
    const s = debounceStorage(fake)

    s.setItem('k', 'v')
    expect(data.has('k')).toBe(false)          // 防抖窗口内未写

    vi.advanceTimersByTime(299)
    expect(data.has('k')).toBe(false)

    vi.advanceTimersByTime(1)
    expect(data.get('k')).toBe('v')
  })

  it('窗口内的多次写入只落最后一次（前几次被丢弃）', () => {
    const { fake, data, log } = makeFakeStorage()
    const s = debounceStorage(fake)

    s.setItem('k', 'a')
    vi.advanceTimersByTime(100)
    s.setItem('k', 'b')
    vi.advanceTimersByTime(100)
    s.setItem('k', 'c')
    vi.advanceTimersByTime(300)

    expect(log).toEqual(['set:k=c'])            // 只有最后一次真正落盘
    expect(data.get('k')).toBe('c')
  })

  it('⚠️ 只有单槽：窗口内写不同 key 会互相顶掉（先写的丢失）', () => {
    const { fake, data } = makeFakeStorage()
    const s = debounceStorage(fake)

    s.setItem('k1', 'a')
    s.setItem('k2', 'b')
    vi.advanceTimersByTime(300)

    expect(data.has('k1')).toBe(false)          // ← 单槽合并的直接后果
    expect(data.get('k2')).toBe('b')
    // 目前整个应用只有一个持久化 key，所以现状无害；新增持久化 key 前必须先改这里
  })

  it('落盘后定时器归零，可继续正常写入', () => {
    const { fake, data } = makeFakeStorage()
    const s = debounceStorage(fake)

    s.setItem('k', 'a')
    vi.advanceTimersByTime(300)
    expect(data.get('k')).toBe('a')

    s.setItem('k', 'b')
    vi.advanceTimersByTime(300)
    expect(data.get('k')).toBe('b')
  })

  it('防抖窗口内 getItem 读到的是**旧值**（读不经过队列）', () => {
    const { fake, data } = makeFakeStorage()
    const s = debounceStorage(fake)
    data.set('k', 'old')

    s.setItem('k', 'new')
    expect(s.getItem('k')).toBe('old')          // ← 待写值不可见

    vi.advanceTimersByTime(300)
    expect(s.getItem('k')).toBe('new')
  })

  it('定时器不泄漏：每次 setItem 都清掉上一个句柄，窗口内只留 1 个存活定时器', () => {
    const setSpy = vi.spyOn(globalThis, 'setTimeout')
    const clearSpy = vi.spyOn(globalThis, 'clearTimeout')
    const { fake } = makeFakeStorage()
    const s = debounceStorage(fake)

    s.setItem('k', 'a')
    s.setItem('k', 'b')
    s.setItem('k', 'c')

    // 句柄核算：创建的定时器数 − 显式清掉的数 = 存活数
    expect(setSpy.mock.calls.length - clearSpy.mock.calls.length).toBe(1)
    setSpy.mockRestore()
    clearSpy.mockRestore()
  })

  it('getItem / removeItem / clear / key / length 直接透传给底层 Storage', () => {
    const { fake, data } = makeFakeStorage()
    const s = debounceStorage(fake)
    data.set('x', '1')
    data.set('y', '2')

    expect(s.getItem('x')).toBe('1')
    expect(s.getItem('missing')).toBeNull()
    expect(s.length).toBe(2)
    expect(s.key(0)).toBe('x')

    s.removeItem('x')
    expect(data.has('x')).toBe(false)

    s.clear()
    expect(data.size).toBe(0)
  })

  it('透传方法不依赖调用方的 this（已 bind 到原 Storage）', () => {
    const data = new Map<string, string>([['k', 'v']])
    // 故意用「方法里访问 this」的实现，验证转发时 this 指向正确
    class SelfDependentStorage {
      private d = data
      getItem(k: string) { return this.d.get(k) ?? null }
      setItem(k: string, v: string) { this.d.set(k, v) }
      removeItem(k: string) { this.d.delete(k) }
      clear() { this.d.clear() }
      key(i: number) { return Array.from(this.d.keys())[i] ?? null }
      get length() { return this.d.size }
    }
    const selfDep = new SelfDependentStorage() as unknown as Storage

    const s = debounceStorage(selfDep)
    expect(s.getItem('k')).toBe('v')
    expect(s.length).toBe(1)
    expect(s.key(0)).toBe('k')
    s.removeItem('k')
    expect(data.size).toBe(0)
  })
})

// ------------------------------------------------- B. persist 端到端

describe('persist：真实 localStorage 上的落盘 / 白名单 / 版本迁移', () => {
  beforeEach(() => {
    ls().clear()
    vi.useFakeTimers()
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  const rawBlob = (): { state: Record<string, unknown>; version: number } =>
    JSON.parse(ls().getItem(KEY)!)

  it('改一个可持久化 slice 后，300ms 落盘到 fretmaster-store（带 version:2）', () => {
    useAppStore.getState().setLanguage('en')
    expect(ls().getItem(KEY)).toBeNull()        // 还在防抖窗口内

    vi.advanceTimersByTime(300)

    const blob = rawBlob()
    expect(blob.version).toBe(2)
    expect((blob.state.user as { language: string }).language).toBe('en')
  })

  it('白名单：瞬时状态绝不落盘，可持久化 slice 才写', () => {
    useAppStore.getState().setActiveTab('stats')
    useAppStore.getState().setDetectedPitch('A4')
    useAppStore.getState().setMetronomeBpm(132)
    vi.advanceTimersByTime(300)

    const state = rawBlob().state
    expect(state).not.toHaveProperty('activeTab')
    expect(state).not.toHaveProperty('detectedPitch')
    expect(state).not.toHaveProperty('isPlaying')
    expect(state).not.toHaveProperty('score')
    expect((state.metronome as { bpm: number }).bpm).toBe(132)
  })

  it('环境噪声校准结果会落盘（audio slice 整块在白名单里）—— 否则每次刷新都要重量一次', () => {
    useAppStore.getState().setNoiseFloor(0.006)
    vi.advanceTimersByTime(300)

    const state = rawBlob().state
    expect((state.audio as { noiseFloor: number }).noiseFloor).toBe(0.006)

    // 清掉（null）时也必须落盘 —— 否则「重置后仍带着旧房间的底噪」
    useAppStore.getState().setNoiseFloor(null)
    vi.advanceTimersByTime(300)
    const cleared = (rawBlob().state.audio as { noiseFloor?: number }).noiseFloor
    expect(cleared === undefined || cleared === null).toBe(true)
  })

  it('rehydrate 能从已有 blob 恢复状态（写入 → 读回的闭环）', async () => {
    useAppStore.getState().setReferenceFrequency(442)
    vi.advanceTimersByTime(300)

    // 先把内存里的状态改掉，再从 blob 恢复
    useAppStore.getState().setReferenceFrequency(440)
    vi.advanceTimersByTime(300)
    expect(useAppStore.getState().practice.referenceFrequency).toBe(440)

    ls().setItem(KEY, JSON.stringify({
      state: { practice: { referenceFrequency: 442 } },
      version: 2,
    }))
    await useAppStore.persist.rehydrate()

    expect(useAppStore.getState().practice.referenceFrequency).toBe(442)
  })

  it('🚨 同版本老存档缺新字段：practice / user 必须逐字段补默认（不是整体替换）', async () => {
    // 这是最容易静默出错的场景：新字段是后来加的，但 version 没变 ⇒ 不走 migrate。
    // 以前 merge 只深合并 audio/metronome，practice/user 被整体替换 ⇒
    // agcEnabled 变 undefined（UI 显示「关」而后端默认开）、fretZoneStart 变 NaN（「点了开始没题」）。
    ls().setItem(KEY, JSON.stringify({
      state: {
        practice: { referenceFrequency: 442 },
        user: { language: 'en' },
      },
      version: 2,
    }))

    await useAppStore.persist.rehydrate()
    const s = useAppStore.getState()

    // 存档里有的值保留
    expect(s.practice.referenceFrequency).toBe(442)
    expect(s.user.language).toBe('en')
    // 存档里没有的字段补默认（且类型正确，不是 undefined）
    expect(typeof s.practice.practiceTime).toBe('number')
    expect(typeof s.practice.fretZoneStart).toBe('number')
    expect(typeof s.practice.fretZoneSize).toBe('number')
    expect(typeof s.practice.weaknessWeightedEnabled).toBe('boolean')
    expect(typeof s.user.agcEnabled).toBe('boolean')
    expect(typeof s.user.showAccuracy).toBe('boolean')
  })

  it('老版本 blob（version:1）在 rehydrate 时走 migrate：旧等级 id 被改写', async () => {
    ls().setItem(KEY, JSON.stringify({
      state: { chordProgression: { selectedLevelId: 'voice_led_voice_led_structure_1' } },
      version: 1,
    }))

    await useAppStore.persist.rehydrate()

    expect(useAppStore.getState().chordProgression.selectedLevelId).toBe('voice_led_structure_1')
  })

  it('已合并掉的旧等级在 rehydrate 时回退默认等级（不留下失效 id）', async () => {
    ls().setItem(KEY, JSON.stringify({
      state: { chordProgression: { selectedLevelId: 'four_chord_tones_3rd_5th_7th_root_3rd' } },
      version: 1,
    }))

    await useAppStore.persist.rehydrate()

    expect(useAppStore.getState().chordProgression.selectedLevelId).toBe('single_chord_tones_root')
  })

  it('blob 损坏时 rehydrate 不抛异常（走默认 state）', async () => {
    ls().setItem(KEY, '{not json')
    await expect(useAppStore.persist.rehydrate()).resolves.not.toThrow()
  })
})

// ============================================================ 老存档的新字段补齐

/**
 * `user` 是**嵌套** slice，zustand 的持久化只做顶层浅合并 ⇒ 新加的 user 字段
 * 在旧 blob 里永远是 undefined（源码注释里已经写过这条坑）。
 *
 * 对 `agcEnabled` 尤其要紧：undefined 会让 Switch 渲染成「关」，而 Rust 侧
 * `agc_enabled` 默认是 true ⇒ 用户看到「关」、后端实际开着，且他再也没法确认状态。
 */
describe('老存档的用户设置补齐', () => {
  it('老 blob 没有 agcEnabled ⇒ 迁移后补成 true（与 Rust 默认同源）', () => {
    const migrated = migratePersistedState({ user: { language: 'zh-CN' } }, 2)
    expect(migrated.user.agcEnabled).toBe(true)
  })

  it('用户显式关过（false）⇒ 迁移不得覆盖（否则每次重启又自己开了）', () => {
    const migrated = migratePersistedState({ user: { agcEnabled: false } }, 2)
    expect(migrated.user.agcEnabled).toBe(false)
  })

  it('连 user 都没有 ⇒ 整个默认对象（含 agcEnabled）', () => {
    const migrated = migratePersistedState({}, 2)
    expect(migrated.user.agcEnabled).toBe(true)
  })
})

/**
 * 伴奏（#5）同样是「后加字段」，而且风格字符串会被 Radix Select 直接消费 ——
 * 非法值不是「看起来怪」，而是**下拉显示空白、用户无法再选回来**。
 */
describe('老存档的伴奏设置补齐（#5）', () => {
  const oldMetronome = {
    enabled: true,
    bpm: 90,
    beatsPerMeasure: 4,
    sound: true,
    flash: false,
  }

  it('老 blob 没有伴奏字段 ⇒ 补新手默认：开启 / simple / 60（与 merge 同口径）', () => {
    const migrated = migratePersistedState({ metronome: oldMetronome }, 2)
    expect(migrated.metronome.accompanimentEnabled).toBe(true)
    expect(migrated.metronome.accompanimentStyle).toBe('simple')
    expect(migrated.metronome.accompanimentVolume).toBe(60)
  })

  it('非法风格收敛到 simple，越界音量钳到 0..100', () => {
    const migrated = migratePersistedState({
      metronome: { ...oldMetronome, accompanimentStyle: 'jazz', accompanimentVolume: 500 },
    }, 2)
    expect(migrated.metronome.accompanimentStyle).toBe('simple')
    expect(migrated.metronome.accompanimentVolume).toBe(100)
  })

  it('用户显式配置保留（不覆盖成默认）', () => {
    const migrated = migratePersistedState({
      metronome: {
        ...oldMetronome,
        accompanimentEnabled: true,
        accompanimentStyle: 'bossa',
        accompanimentVolume: 25,
      },
    }, 2)
    expect(migrated.metronome.accompanimentEnabled).toBe(true)
    expect(migrated.metronome.accompanimentStyle).toBe('bossa')
    expect(migrated.metronome.accompanimentVolume).toBe(25)
  })
})

/**
 * 🚨 真实用户路径：blob 的 version **已是最新**（2），但保存于伴奏字段出现之前。
 * zustand 只在 version 变化时调用 migrate ⇒ 上面那些迁移测试救不了这种存档。
 * 缺少 accompanimentVolume ⇒ undefined ⇒ 播放器按 0 处理 ⇒「进度在走、完全没声音」。
 * 必须在 merge（每次 rehydrate 都会调用）里补齐。
 */
describe('同版本老存档（version 2 但缺新字段）在 merge 时补齐', () => {
  const oldMetronome = { enabled: false, bpm: 100, beatsPerMeasure: 4, sound: true, flash: false }

  it('mergePersistedState：缺 accompanimentVolume ⇒ 补 60，风格补 simple', () => {
    const merged = mergePersistedState({ metronome: oldMetronome }, useAppStore.getState())
    expect(merged.metronome.accompanimentVolume).toBe(60)
    expect(merged.metronome.accompanimentEnabled).toBe(true)
    expect(merged.metronome.accompanimentStyle).toBe('simple')
    // 老存档里已有的值必须保留
    expect(merged.metronome.bpm).toBe(100)
  })

  it('显式音量 0 必须保留（用户主动静音，不许被「修」成 60）', () => {
    const merged = mergePersistedState(
      { metronome: { ...oldMetronome, accompanimentVolume: 0 } },
      useAppStore.getState()
    )
    expect(merged.metronome.accompanimentVolume).toBe(0)
  })

  it('端到端：version 2 的老 blob rehydrate 后伴奏音量可用', async () => {
    ls().setItem(KEY, JSON.stringify({ state: { metronome: oldMetronome }, version: 2 }))
    await useAppStore.persist.rehydrate()
    const metronome = useAppStore.getState().metronome
    expect(metronome.accompanimentVolume).toBe(60)
    expect(metronome.accompanimentStyle).toBe('simple')
    expect(metronome.bpm).toBe(100)
  })
})

describe('同版本老存档的音频（audio）字段补齐', () => {
  /**
   * 回归护栏：`audio` 之前完全没在 merge 里处理，默认的顶层浅合并会让老存档整体覆盖它，
   * 新加字段变成 `undefined`。`practicePlaybackVolume` 若是 undefined，
   * `setPracticePlaybackVolume` 会被 Number.isFinite 拦掉 ⇒ **回放静默无声**，
   * 而界面一切正常。这类「不报错、只是没声音」的缺陷必须钉住。
   */
  const oldAudio = { micEnabled: true, useAudioWorklet: true, practicePlayback: true }

  it('缺 practicePlaybackVolume ⇒ 补 0.5，缺输出设备 ⇒ 空串（系统默认）', () => {
    const merged = mergePersistedState({ audio: oldAudio }, useAppStore.getState())
    expect(merged.audio.practicePlaybackVolume).toBe(0.5)
    expect(merged.audio.practicePlaybackOutputId).toBe('')
    // 老存档里已有的值必须保留
    expect(merged.audio.practicePlayback).toBe(true)
    expect(merged.audio.micEnabled).toBe(true)
  })

  it('非法音量（NaN / 越界）被夹回 0..1', () => {
    const nan = mergePersistedState(
      { audio: { ...oldAudio, practicePlaybackVolume: Number.NaN } },
      useAppStore.getState()
    )
    expect(nan.audio.practicePlaybackVolume).toBe(0.5)

    const tooLoud = mergePersistedState(
      { audio: { ...oldAudio, practicePlaybackVolume: 9 } },
      useAppStore.getState()
    )
    expect(tooLoud.audio.practicePlaybackVolume).toBe(1)

    const negative = mergePersistedState(
      { audio: { ...oldAudio, practicePlaybackVolume: -3 } },
      useAppStore.getState()
    )
    expect(negative.audio.practicePlaybackVolume).toBe(0)
  })

  it('已选输出设备必须保留（用户插回同一副耳机后设置仍有效）', () => {
    const merged = mergePersistedState(
      { audio: { ...oldAudio, practicePlaybackOutputId: 'spk-42' } },
      useAppStore.getState()
    )
    expect(merged.audio.practicePlaybackOutputId).toBe('spk-42')
  })
})
