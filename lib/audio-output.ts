// 输出设备选择（Web Audio 的 `AudioContext.setSinkId`）
//
// 为什么需要：戴耳机练习时，凡是**从扬声器出来**的声音都会被麦克风拾到，
// 变成「自己给自己判对」。回放、节拍器、伴奏、Jam 各自建 AudioContext
// （见 lib/practice-playback.ts / hooks/use-metronome-scheduler.ts / hooks/use-jam-player.ts），
// 所以设备选择必须做成全局注册表：谁建 ctx 就登记一次，设置一变统一重应用。
//
// 🚨 只对 `AudioContext`（而非 `BaseAudioContext`）生效 —— setSinkId 是前者的方法。
// 🚨 设备拔掉/无权限时**不抛异常**：保持原设备继续出声，由调用方决定是否提示。

import { getAudioContextClass } from '@/lib/utils'

type SinkCapableContext = AudioContext & { setSinkId?: (id: string) => Promise<void> }

/** 当前选择的输出设备（`null` = 系统默认） */
let outputDeviceId: string | null = null

/** 已登记的 ctx：设置变更时逐个重应用。ctx 关闭后会被顺带剔除 */
const sinkTargets = new Set<AudioContext>()

/**
 * 当前环境能否选输出设备。
 *
 * `AudioContext.setSinkId` 是 Chrome 110+ 的接口；Safari/Firefox 与部分 WebView 没有。
 * 不支持时设置里不显示下拉 —— 显示一个点了没反应的控件比不显示更糟。
 */
export function isOutputSelectionSupported(): boolean {
  if (typeof window === 'undefined') return false
  try {
    const Ctor = getAudioContextClass() as unknown as { prototype?: Record<string, unknown> }
    return typeof Ctor?.prototype?.setSinkId === 'function'
  } catch {
    return false
  }
}

/** 把设备应用到某个 ctx；返回是否真的设置成功 */
async function applySinkId(ctx: AudioContext, deviceId: string | null): Promise<boolean> {
  const sinkCtx = ctx as SinkCapableContext
  if (typeof sinkCtx.setSinkId !== 'function') return false
  try {
    // setSinkId('') = 恢复系统默认设备
    await sinkCtx.setSinkId(deviceId ?? '')
    return true
  } catch {
    return false
  }
}

/** 列出可用的音频输出设备（未授权时 label 为空，由 UI 兜底显示「输出设备 N」） */
export async function listAudioOutputDevices(): Promise<{ deviceId: string; label: string }[]> {
  if (typeof navigator === 'undefined' || !navigator.mediaDevices?.enumerateDevices) return []
  try {
    const devices = await navigator.mediaDevices.enumerateDevices()
    return devices
      .filter((d) => d.kind === 'audiooutput')
      // '' 与 'default' 都代表系统默认，由下拉自己提供「系统默认」这一项，这里排掉避免重复
      .filter((d) => d.deviceId !== '' && d.deviceId !== 'default')
      .map((d) => ({ deviceId: d.deviceId, label: d.label }))
  } catch {
    return []
  }
}

/** 当前选择的设备 id（`''` = 系统默认）。供 UI 回显与调试 */
export function getSelectedOutputDeviceId(): string {
  return outputDeviceId ?? ''
}

/**
 * 登记一个 ctx 并立刻应用当前设备。
 *
 * 每个创建 AudioContext 的模块在 `new AudioCtx()` 之后调用一次即可；
 * 之后用户在设置里改设备，会通过注册表统一重应用（见 setOutputDevice）。
 */
export async function applySelectedOutputDevice(ctx: AudioContext): Promise<boolean> {
  sinkTargets.add(ctx)
  if (!outputDeviceId) return true
  return applySinkId(ctx, outputDeviceId)
}

/**
 * 切换输出设备。`null` = 系统默认。
 *
 * 返回 false 表示至少有一个 ctx 应用失败（设备被拔掉/无权限）。
 * 失败时**不重置**已选值：用户重新插回设备后设置仍然有效。
 */
export async function setOutputDevice(deviceId: string | null): Promise<boolean> {
  outputDeviceId = deviceId && deviceId.length > 0 ? deviceId : null
  let ok = true
  for (const ctx of sinkTargets) {
    if (ctx.state === 'closed') {
      // 关掉的 ctx 不再需要跟随设置，顺手清理（Set 会持有引用，不清会漏）
      sinkTargets.delete(ctx)
      continue
    }
    const applied = await applySinkId(ctx, outputDeviceId)
    if (!applied) ok = false
  }
  return ok
}

/** 测试用：清空注册表与选择（生产代码不需要） */
export function resetAudioOutputForTests(): void {
  outputDeviceId = null
  sinkTargets.clear()
}
