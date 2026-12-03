'use client'

// 练习总结对话框（从 app/page.tsx 抽出，内容未改动）

import { Button } from '@/components/ui/button'
import type { PositionStatRecord } from '@/lib/position-stats'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'

export interface PracticeSummaryData {
  correct: number
  total: number
  duration: number
  /**
   * 下阶段建议：掌握度最差的位置（仅找音练习会填）。
   * 省略 = 不渲染该区块（其它练习 tab 行为不变）。
   */
  weakPositions?: PositionStatRecord[]
}

/**
 * 秒 → 时长串：不足 1 小时 `m:ss`，≥1 小时 `h:mm:ss`。
 *
 * 🚨 旧实现直接 `Math.floor(d/60)}:{d%60}` ⇒ 3725 秒显示成 `62:05`，
 * 长会话（如 2 小时马拉松练习）读起来像 62 分钟。多一位小时位后无歧义。
 */
export function formatDuration(totalSeconds: number): string {
  const s = Math.max(0, Math.floor(totalSeconds))
  const hours = Math.floor(s / 3600)
  const minutes = Math.floor((s % 3600) / 60)
  const seconds = s % 60
  const mm = String(minutes).padStart(2, '0')
  const ss = String(seconds).padStart(2, '0')
  return hours > 0 ? `${hours}:${mm}:${ss}` : `${minutes}:${ss}`
}

/**
 * 答题速度（题/分钟）：只在有时长且有作答时给出，保留 1 位小数。
 * duration ≤ 0 时返回 null（不显示该行，避免除零/0 题误导）。
 */
export function answerSpeedPerMinute(total: number, durationSeconds: number): number | null {
  if (total <= 0 || durationSeconds <= 0) return null
  return Math.round((total / (durationSeconds / 60)) * 10) / 10
}

interface PracticeSummaryDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  data: PracticeSummaryData
  /**
   * 点击「关闭」按钮时回调；不传则回退到 `onOpenChange(false)`（遮罩/Esc 仍走 onOpenChange）。
   * 单列一个回调是为了让调用方能区分「关闭」与「再练一次」——
   * 例如全屏里做完练习时，只有「关闭」才应该退出全屏。
   */
  onClose?: () => void
  /** 点击「再练一次」时回调（调用方需自行关闭弹窗并重新开始，勿与「关闭」混用） */
  onPracticeAgain: () => void
  t: (key: string) => string
}

export function PracticeSummaryDialog({
  open,
  onOpenChange,
  data,
  onClose,
  onPracticeAgain,
  t,
}: PracticeSummaryDialogProps) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-sm">
        <DialogHeader>
          <DialogTitle className="text-center text-xl font-bold">
            {t('practice_summary_title')}
          </DialogTitle>
          <DialogDescription className="text-center text-sm text-muted-foreground sr-only">
            {t('practice_summary_title')}
          </DialogDescription>
        </DialogHeader>
        <div className="text-center mb-2">
          <div className="text-4xl mb-2" aria-hidden="true">
            {data.total > 0 && (data.correct / data.total) >= 0.8 ? '🎉' :
             data.total > 0 && (data.correct / data.total) >= 0.5 ? '👍' : '💪'}
          </div>
          <p className="text-sm text-muted-foreground">
            {data.total > 0 && (data.correct / data.total) >= 0.8 ? t('practice_summary_excellent') :
             data.total > 0 && (data.correct / data.total) >= 0.5 ? t('practice_summary_good') : t('practice_summary_keep')}
          </p>
        </div>
        <div className="grid grid-cols-2 gap-3 mb-2">
          <div className="bg-green-500/10 border border-green-500/20 rounded-xl p-3 text-center">
            <div className="text-2xl font-bold text-green-600 dark:text-green-500">{data.correct}</div>
            <div className="text-xs text-muted-foreground">{t('practice_summary_correct')}</div>
          </div>
          <div className="bg-red-500/10 border border-red-500/20 rounded-xl p-3 text-center">
            <div className="text-2xl font-bold text-red-600 dark:text-red-500">{data.total - data.correct}</div>
            <div className="text-xs text-muted-foreground">{t('practice_summary_wrong')}</div>
          </div>
          <div className="bg-primary/10 border border-primary/20 rounded-xl p-3 text-center">
            <div className="text-2xl font-bold text-primary">
              {data.total > 0 ? Math.round((data.correct / data.total) * 100) : 0}%
            </div>
            <div className="text-xs text-muted-foreground">{t('practice_summary_accuracy')}</div>
          </div>
          <div className="bg-accent/10 border border-accent/20 rounded-xl p-3 text-center">
            <div className="text-2xl font-bold text-accent">{formatDuration(data.duration)}</div>
            <div className="text-xs text-muted-foreground">{t('practice_summary_duration')}</div>
          </div>
        </div>
        {answerSpeedPerMinute(data.total, data.duration) !== null && (
          <div className="text-center text-sm text-muted-foreground mb-2" data-testid="practice-summary-speed">
            {t('practice_summary_speed')}: {answerSpeedPerMinute(data.total, data.duration)}
          </div>
        )}
        {data.weakPositions && data.weakPositions.length > 0 && (
          <div
            className="rounded-xl border border-amber-500/25 bg-amber-500/10 p-3 mb-2"
            data-testid="practice-summary-weak"
          >
            <div className="text-xs font-medium mb-1">{t('practice_summary_weak_title')}</div>
            <ul className="space-y-0.5">
              {data.weakPositions.map((p) => (
                <li key={`${p.stringIndex}-${p.fret}`} className="text-xs text-muted-foreground">
                  {t('practice_summary_weak_item')
                    .replace('{string}', String(p.stringIndex + 1))
                    .replace('{fret}', String(p.fret))
                    .replace('{accuracy}', String(Math.round((p.correct / p.total) * 100)))}
                </li>
              ))}
            </ul>
            <p className="text-2xs text-muted-foreground mt-1.5">{t('practice_summary_weak_hint')}</p>
          </div>
        )}
        <div className="flex gap-3">
          <Button
            variant="outline"
            className="flex-1"
            onClick={() => {
              if (onClose) onClose()
              else onOpenChange(false)
            }}
          >
            {t('practice_summary_close')}
          </Button>
          <Button
            className="flex-1"
            onClick={() => onPracticeAgain()}
          >
            {t('practice_summary_again')}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}
