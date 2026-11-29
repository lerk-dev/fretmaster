// Jam 混音总线：压缩 + 混响。所有伴奏声部都接到这里，再一起进 destination。
//
// 为什么需要它：干声逐件叠加听着「单薄」—— 没有空间感、也没有整体粘合。
//  · 压缩器（3:1）把鼓/贝斯/和弦压成一个整体，音量小的时候也更「实」；
//  · 1.4s 的噪声脉冲响应做出小房间混响，给和弦与军鼓尾巴一点空气感。
// 没有可用的 Web Audio 能力（或测试环境）时返回 null，调用方退回直连 destination。

import { logger } from '@/lib/logger'

export interface JamBus {
  /** 所有乐器接到这里 */
  input: GainNode
  /** 总线输出（已过压缩 + 混响） */
  output: AudioNode
  dispose(): void
}

/** 混响尾音长度（秒）：太长会糊、太短又回到干声 */
const REVERB_SECONDS = 1.4
/** 衰减指数：越大衰减越快（2.8 ≈ 小房间） */
const REVERB_DECAY = 2.8
/** 湿声比例：30% —— 再高和弦就糊了，再低又回到「干声单薄」 */
const WET_LEVEL = 0.3
/** 总线输入增益：给压缩器留一点余量，避免 4 个声部叠加削顶 */
const INPUT_GAIN = 0.9

/** 生成一段噪声脉冲响应（无外部音频素材，纯算法混响） */
function createNoiseImpulse(ctx: BaseAudioContext): AudioBuffer {
  const length = Math.max(1, Math.floor(ctx.sampleRate * REVERB_SECONDS))
  const ir = ctx.createBuffer(2, length, ctx.sampleRate)
  for (let ch = 0; ch < ir.numberOfChannels; ch += 1) {
    const data = ir.getChannelData(ch)
    for (let i = 0; i < length; i += 1) {
      const decay = Math.pow(1 - i / length, REVERB_DECAY)
      data[i] = (Math.random() * 2 - 1) * decay
    }
  }
  return ir
}

/**
 * 创建 Jam 总线。返回 null = 当前环境不支持（调用方直连 `ctx.destination`）。
 */
export function createJamBus(ctx: BaseAudioContext): JamBus | null {
  try {
    const input = ctx.createGain()
    input.gain.value = INPUT_GAIN
    const compressor = ctx.createDynamicsCompressor()
    compressor.threshold.value = -16
    compressor.knee.value = 12
    compressor.ratio.value = 3
    compressor.attack.value = 0.005
    compressor.release.value = 0.18

    input.connect(compressor)
    compressor.connect(ctx.destination)

    // 混响是「锦上添花」：连不出来也不该让整条总线失效
    let wet: GainNode | null = null
    let convolver: ConvolverNode | null = null
    try {
      convolver = ctx.createConvolver()
      convolver.buffer = createNoiseImpulse(ctx)
      wet = ctx.createGain()
      wet.gain.value = WET_LEVEL
      input.connect(convolver)
      convolver.connect(wet)
      wet.connect(compressor)
    } catch (error) {
      logger.debug('Jam 混响创建失败（保留干声 + 压缩）', error)
      wet = null
      convolver = null
    }

    return {
      input,
      output: compressor,
      dispose: () => {
        for (const node of [input, compressor, wet, convolver]) {
          try {
            node?.disconnect()
          } catch {
            // 已断开就忽略
          }
        }
      },
    }
  } catch (error) {
    logger.debug('Jam 总线创建失败（退回直连 destination）', error)
    return null
  }
}
