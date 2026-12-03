'use client'

// 输入电平条（Web 设置页与桌面端 WindowsAudioSettings 共用）
//
// 数据源是 `store.inputLevel`：Web 由 worklet/ScriptProcessor 的原始 RMS 写入，
// 桌面端由 `get_audio_level` 的 rms 写入（两者同为线性幅度，尺度一致）。
// 组件自己订阅该字段：电平 10Hz 更新，若经 prop 逐层传会在每次变化时重渲染整个设置面板。

import { useAppStore } from '@/lib/store'
import { classifyInputLevel, rmsToLevelPercent, type InputLevelState } from '@/lib/input-level'

/** 三态 → i18n 键。写成字面量表（而不是拼字符串）是因为 i18n 死键检查只认源码里的字面量。 */
const INPUT_LEVEL_TEXT: Record<InputLevelState, string> = {
  silent: 'input_level_silent',
  low: 'input_level_low',
  ok: 'input_level_ok',
}

export function InputLevelMeter({
  t,
  micEnabled,
  className,
}: {
  t: (key: string) => string
  /** 音频输入是否开启；关闭时只显示提示，不显示会误导的「无信号」 */
  micEnabled: boolean
  className?: string
}) {
  const inputLevel = useAppStore((s) => s.inputLevel)
  const percent = rmsToLevelPercent(inputLevel)
  const state = classifyInputLevel(inputLevel)
  const barColor = state === 'ok'
    ? 'bg-emerald-500'
    : state === 'low'
      ? 'bg-amber-500'
      : 'bg-muted-foreground/40'
  const textColor = state === 'ok'
    ? 'text-emerald-600 dark:text-emerald-500'
    : state === 'low'
      ? 'text-amber-600 dark:text-amber-500'
      : 'text-muted-foreground'

  return (
    <div className={className} data-testid="input-level-meter" data-state={micEnabled ? state : 'off'}>
      <div className="flex items-center justify-between text-xs">
        <span className="text-muted-foreground">{t('input_level_title')}</span>
        <span className={micEnabled ? textColor : 'text-muted-foreground'}>
          {t(micEnabled ? INPUT_LEVEL_TEXT[state] : 'input_level_mic_off')}
        </span>
      </div>
      <div className="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-muted">
        <div
          className={`h-full ${micEnabled ? barColor : 'bg-muted-foreground/20'}`}
          style={{ width: `${micEnabled ? percent : 0}%` }}
        />
      </div>
    </div>
  )
}
