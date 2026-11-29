import { describe, it, expect, vi } from 'vitest'
import { createJamBus } from '@/lib/jam-bus'

/**
 * Jam 混音总线：压缩 + 混响。
 *
 * 为什么测：它是「伴奏单薄」的根治手段（干声直连 destination 没有空间感、也没有
 * 整体粘合）。这里只钉住接线与降级行为 —— 音色好不好听没法在 jsdom 里断言。
 */

type FakeNode = {
  connect: ReturnType<typeof vi.fn>
  disconnect: ReturnType<typeof vi.fn>
  [key: string]: unknown
}

function makeNode(extra: Record<string, unknown> = {}): FakeNode {
  return { connect: vi.fn(), disconnect: vi.fn(), ...extra }
}

/** 记录创建顺序：input(Gain) → compressor → convolver → wet(Gain) */
function makeCtx(options: { noCompressor?: boolean; noConvolver?: boolean } = {}) {
  const created: FakeNode[] = []
  const ctx = {
    sampleRate: 48000,
    destination: makeNode(),
    createGain: () => {
      const node = makeNode({ gain: { value: 1 } })
      created.push(node)
      return node
    },
    createDynamicsCompressor: () => {
      if (options.noCompressor) throw new Error('unsupported')
      const node = makeNode({
        threshold: { value: 0 },
        knee: { value: 0 },
        ratio: { value: 1 },
        attack: { value: 0 },
        release: { value: 0 },
      })
      created.push(node)
      return node
    },
    createConvolver: () => {
      if (options.noConvolver) throw new Error('unsupported')
      const node = makeNode({ buffer: null })
      created.push(node)
      return node
    },
    createBuffer: (channels: number, length: number) => ({
      numberOfChannels: channels,
      length,
      getChannelData: () => new Float32Array(length),
    }),
  }
  return { ctx, created }
}

describe('createJamBus', () => {
  it('接线：input → 压缩 → destination，且 input → 混响 → wet → 压缩', () => {
    const { ctx, created } = makeCtx()
    const bus = createJamBus(ctx as unknown as BaseAudioContext)
    expect(bus).not.toBeNull()
    const [input, compressor, convolver, wet] = created

    expect(input.connect).toHaveBeenCalledWith(compressor)
    expect(compressor.connect).toHaveBeenCalledWith(ctx.destination)
    expect(input.connect).toHaveBeenCalledWith(convolver)
    expect(convolver.connect).toHaveBeenCalledWith(wet)
    expect(wet.connect).toHaveBeenCalledWith(compressor)
    expect(bus!.input).toBe(input)
    expect(bus!.output).toBe(compressor)
  })

  it('混响不可用时仍返回总线（保留压缩，不让整条链路失效）', () => {
    const { ctx, created } = makeCtx({ noConvolver: true })
    const bus = createJamBus(ctx as unknown as BaseAudioContext)
    expect(bus).not.toBeNull()
    expect(created[0].connect).toHaveBeenCalledTimes(1)
  })

  it('压缩器不可用 ⇒ 返回 null（调用方直连 destination）', () => {
    const { ctx } = makeCtx({ noCompressor: true })
    expect(createJamBus(ctx as unknown as BaseAudioContext)).toBeNull()
  })

  it('dispose 断开所有已连接节点', () => {
    const { ctx, created } = makeCtx()
    const bus = createJamBus(ctx as unknown as BaseAudioContext)!
    bus.dispose()
    for (const node of created) {
      expect(node.disconnect).toHaveBeenCalled()
    }
  })
})
