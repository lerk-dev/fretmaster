import { describe, it, expect } from 'vitest'
import {
  SETUP_CHECK_TONES,
  goertzelPower,
  hzDistanceSemitones,
  judgeSetupCheck,
  rmsOf,
  type SetupCheckSample,
} from '@/lib/audio-setup-check'

/**
 * 音频自检（借鉴 Solo 3.0 SetupCheck）：判定逻辑必须能区分四种真实情况。
 * 这里用合成信号验证「单频检测」本身，再用构造样本验证判定顺序。
 */

const SR = 48000
const N = 4096

/** 生成一个正弦帧（含可选噪声） */
function sine(freq: number, amplitude: number, noise = 0): Float32Array {
  const buf = new Float32Array(N)
  for (let i = 0; i < N; i += 1) {
    buf[i] = amplitude * Math.sin((2 * Math.PI * freq * i) / SR) + (noise ? (Math.random() * 2 - 1) * noise : 0)
  }
  return buf
}

const sample = (over: Partial<SetupCheckSample> = {}): SetupCheckSample => ({
  toneHz: 196,
  peakDuringPlay: 0.02,
  tonePowerDuringPlay: 0.0004,
  baseline: 0.002,
  tonePowerBaseline: 0.00001,
  ...over,
})

describe('goertzelPower / rmsOf', () => {
  it('目标频率的正弦能量显著高于其它频率', () => {
    const frame = sine(196, 0.5)
    const at196 = goertzelPower(frame, SR, 196)
    const at400 = goertzelPower(frame, SR, 400)
    expect(at196).toBeGreaterThan(at400 * 20)
  })

  it('满幅正弦归一化到 ≈ 0.25（量纲自检，防止把功率当幅度用）', () => {
    const frame = sine(196, 1)
    expect(goertzelPower(frame, SR, 196)).toBeGreaterThan(0.15)
    expect(goertzelPower(frame, SR, 196)).toBeLessThan(0.35)
  })

  it('rmsOf 与正弦幅度对应（A/√2）', () => {
    expect(rmsOf(sine(100, 0.4))).toBeCloseTo(0.4 / Math.SQRT2, 2)
  })

  it('非法输入返回 0（不抛错）', () => {
    expect(goertzelPower(new Float32Array(0), SR, 196)).toBe(0)
    expect(goertzelPower(sine(196, 0.5), 0, 196)).toBe(0)
    expect(rmsOf(new Float32Array(0))).toBe(0)
  })

  it('半音距离：同音 0、八度 12、增四度 6', () => {
    expect(hzDistanceSemitones(440, 440)).toBe(0)
    expect(hzDistanceSemitones(880, 440)).toBeCloseTo(12, 6)
    expect(hzDistanceSemitones(311.13, 440)).toBeCloseTo(6, 1)
  })
})

describe('judgeSetupCheck：四种结论', () => {
  it('pass：麦克风有输入，但没拾到测试音本身（外放不串音）', () => {
    const samples = SETUP_CHECK_TONES.map((toneHz) =>
      sample({ toneHz, peakDuringPlay: 0.02, tonePowerDuringPlay: 0.00002 })
    )
    expect(judgeSetupCheck(samples).outcome).toBe('pass')
  })

  it('bleeding：三个音里有两个明显拾到了测试音 → 先报串音', () => {
    const samples = SETUP_CHECK_TONES.map((toneHz, i) =>
      sample({
        toneHz,
        peakDuringPlay: 0.05,
        tonePowerDuringPlay: i < 2 ? 0.02 : 0.00002,
      })
    )
    const result = judgeSetupCheck(samples)
    expect(result.outcome).toBe('bleeding')
    expect(result.bleedingCount).toBe(2)
  })

  it('silent：播放期间电平完全没上升（麦克风被静音 / 设备不对）', () => {
    const samples = SETUP_CHECK_TONES.map((toneHz) =>
      sample({ toneHz, peakDuringPlay: 0.002, tonePowerDuringPlay: 0.00001 })
    )
    expect(judgeSetupCheck(samples).outcome).toBe('silent')
  })

  it('faint：只有一部分音让电平上升（拾音不稳定）', () => {
    const samples = SETUP_CHECK_TONES.map((toneHz, i) =>
      sample({ toneHz, peakDuringPlay: i === 0 ? 0.03 : 0.001, tonePowerDuringPlay: 0.00001 })
    )
    expect(judgeSetupCheck(samples).outcome).toBe('faint')
  })

  it('空样本按 silent 处理（没有麦克风也能安全降级）', () => {
    expect(judgeSetupCheck([]).outcome).toBe('silent')
  })
})
