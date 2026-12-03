'use client'

import { useSyncExternalStore } from 'react'
import { ChevronLeft, Pause, Play, Repeat, Square } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Slider } from '@/components/ui/slider'
import {
  getJamClock,
  subscribeJamClock,
} from '@/lib/jam-clock'
import {
  jamChordName,
  jamDegreeLabel,
  jamTotalBars,
  jamTotalSeconds,
  type JamChord,
  type JamDegreeDisplay,
} from '@/lib/jam-progression'
import { getStylePattern } from '@/lib/style-patterns'
import type { JamTrack } from '@/lib/jam-tracks'
import type { JamPart, JamParts } from '@/hooks/use-jam-player'

export interface JamPlayerProps {
  t: (key: string) => string
  track: JamTrack
  /** 已按当前调落好的和弦序列 */
  chords: JamChord[]
  /** 当前主音（可能已升降调） */
  keyName: string
  bpm: number
  playing: boolean
  loop: boolean
  degreeDisplay: JamDegreeDisplay
  /** 伴奏音量 0..100 */
  volume: number
  /** 各声部开关 */
  parts: JamParts
  onTogglePart: (part: JamPart) => void
  /** 正在单独试听的声部（null = 不 solo） */
  soloPart: JamPart | null
  onToggleSoloPart: (part: JamPart) => void
  onVolumeChange: (volume: number) => void
  onTogglePlay: () => void
  onStop: () => void
  onToggleLoop: () => void
  onBpmChange: (bpm: number) => void
  /** +1 升调 / -1 降调 */
  onTranspose: (delta: number) => void
  onDegreeDisplayChange: (mode: JamDegreeDisplay) => void
  /** 跳到第 bar 小节（0 起） */
  onSeek: (bar: number) => void
  onBack: () => void
}

const DEGREE_MODES: JamDegreeDisplay[] = ['off', 'roman', 'arabic']
/** 混音条顺序：节奏声部在前，节拍器最后 */
const PART_ORDER: JamPart[] = ['drums', 'bass', 'comp', 'click']
const PART_LABEL_KEY: Record<JamPart, string> = {
  drums: 'jam_part_drums',
  bass: 'jam_part_bass',
  comp: 'jam_part_comp',
  click: 'jam_part_click',
}

function formatTime(seconds: number): string {
  const safe = Math.max(0, Math.floor(seconds))
  const m = Math.floor(safe / 60)
  const s = safe % 60
  return `${m}:${String(s).padStart(2, '0')}`
}

/**
 * Jam 播放器（#6）：头部信息 + 传输控件 + 和弦卡片条。
 *
 * 播放进度/当前和弦来自 `lib/jam-clock.ts`（订阅制）—— 每拍只让这个小树重渲染，
 * 页面本体（5500+ 行）不参与，避免每拍整树 reconcile 砸到音频排程上。
 * 其余状态全部受控（props + 回调），便于做组件契约测试。
 */
export function JamPlayer({
  t,
  track,
  chords,
  keyName,
  bpm,
  playing,
  loop,
  degreeDisplay,
  volume,
  parts,
  onTogglePart,
  soloPart,
  onToggleSoloPart,
  onVolumeChange,
  onTogglePlay,
  onStop,
  onToggleLoop,
  onBpmChange,
  onTranspose,
  onDegreeDisplayChange,
  onSeek,
  onBack,
}: JamPlayerProps) {
  const clock = useSyncExternalStore(subscribeJamClock, getJamClock, getJamClock)

  const beatsPerMeasure = Math.max(1, Math.floor(track.beatsPerMeasure) || 4)
  const barsPerChord = Math.max(1, Math.floor(track.barsPerChord) || 1)
  const totalBars = jamTotalBars(track)
  const totalSeconds = jamTotalSeconds(track, bpm)
  const sameTrack = clock.totalBars === totalBars
  const elapsed = sameTrack ? Math.min(clock.elapsedSec, totalSeconds) : 0
  const progress = totalSeconds > 0 ? Math.max(0, Math.min(1, elapsed / totalSeconds)) : 0
  const currentIndex = sameTrack
    ? Math.max(0, Math.min(clock.chordIndex, Math.max(0, chords.length - 1)))
    : 0
  const currentChord = chords[currentIndex]
  const degreeText = jamDegreeLabel(currentChord?.degree, degreeDisplay)
  const styleName = t(getStylePattern(track.style).nameKey)

  return (
    <div className="space-y-2" data-testid="jam-player">
      <div className="rounded-xl border border-border/60 bg-card/80 p-3 shadow-sm">
        {/* 头部：返回 / 曲名 / 进行 / 风格 */}
        <div className="flex items-start gap-2">
          <Button
            variant="ghost"
            size="sm"
            className="h-8 gap-1 px-2 text-xs"
            onClick={onBack}
            aria-label={t('jam_back_to_library')}
          >
            <ChevronLeft className="h-4 w-4" />
            {t('jam_library')}
          </Button>
          <div className="min-w-0 flex-1 text-center">
            <div className="flex items-center justify-center gap-2">
              <span className="rounded bg-primary/15 px-1.5 py-0.5 text-2xs font-bold uppercase tracking-wider text-primary">
                {t('jam')}
              </span>
              <span className="truncate text-sm font-semibold">{track.title}</span>
            </div>
            <div className="mt-0.5 truncate text-xs text-muted-foreground">
              {track.degrees.join('–')} · {styleName} · {t(`jam_level_${track.level}`)}
            </div>
            <div className="mt-0.5 truncate text-2xs text-muted-foreground/80" data-testid="jam-focus">
              {t('jam_focus')}：{track.focus}
            </div>
          </div>
          <div className="w-20 shrink-0 text-right font-mono text-xs text-muted-foreground">
            {formatTime(elapsed)} / {formatTime(totalSeconds)}
          </div>
        </div>

        {/* 进度条 */}
        <div className="mt-2 h-1 w-full overflow-hidden rounded-full bg-secondary">
          <div
            className="h-full rounded-full bg-primary transition-[width] duration-150"
            style={{ width: `${progress * 100}%` }}
            data-testid="jam-progress-fill"
          />
        </div>

        {/* 传输控件 */}
        <div className="mt-3 flex flex-wrap items-center justify-center gap-2">
          <Button
            variant={playing ? 'outline' : 'default'}
            size="sm"
            className="h-10 w-10 rounded-full p-0"
            onClick={onTogglePlay}
            aria-label={playing ? t('jam_pause') : t('jam_play')}
            data-testid="jam-play-toggle"
          >
            {playing ? <Pause className="h-4 w-4" /> : <Play className="h-4 w-4" />}
          </Button>
          <Button
            variant="outline"
            size="sm"
            className="h-10 w-10 rounded-full p-0"
            onClick={onStop}
            aria-label={t('jam_stop')}
            data-testid="jam-stop"
          >
            <Square className="h-3.5 w-3.5" />
          </Button>
          <Button
            variant={loop ? 'default' : 'outline'}
            size="sm"
            className="h-10 w-10 rounded-full p-0"
            onClick={onToggleLoop}
            aria-label={t('jam_loop')}
            aria-pressed={loop}
            data-testid="jam-loop"
          >
            <Repeat className="h-4 w-4" />
          </Button>

          <label className="flex items-center gap-1 text-xs text-muted-foreground">
            {t('jam_tempo')}
            <Input
              key={bpm}
              type="number"
              min={40}
              max={240}
              defaultValue={bpm}
              aria-label={t('jam_tempo')}
              className="h-8 w-16 text-center text-sm"
              onBlur={(e) => onBpmChange(Number(e.target.value))}
              onKeyDown={(e) => {
                if (e.key === 'Enter') (e.target as HTMLInputElement).blur()
              }}
            />
          </label>

          <div className="flex items-center gap-1 rounded-full border border-border/60 px-1">
            <Button
              variant="ghost"
              size="sm"
              className="h-7 w-7 p-0 text-sm"
              onClick={() => onTranspose(-1)}
              aria-label={`${t('jam_key')} -1`}
            >
              −
            </Button>
            <span className="min-w-8 text-center text-sm font-semibold" data-testid="jam-key">
              {keyName}
            </span>
            <Button
              variant="ghost"
              size="sm"
              className="h-7 w-7 p-0 text-sm"
              onClick={() => onTranspose(1)}
              aria-label={`${t('jam_key')} +1`}
            >
              +
            </Button>
          </div>
        </div>

        {/* 混音：想自己弹的那一轨静音掉（借鉴 JammLab 的 mute bass / drums） */}
        <div className="mt-2 flex flex-wrap items-center justify-center gap-1.5" data-testid="jam-mixer">
          {PART_ORDER.map((part) => (
            <button
              key={part}
              type="button"
              onClick={() => onTogglePart(part)}
              aria-pressed={parts[part]}
              data-testid={`jam-part-${part}`}
              className={`rounded-full border px-2.5 py-1 text-2xs-plus font-medium transition-colors ${
                parts[part]
                  ? 'border-primary/60 bg-primary/15 text-primary'
                  : 'border-border/50 bg-secondary/30 text-muted-foreground/70 line-through'
              }`}
            >
              {t(PART_LABEL_KEY[part])}
            </button>
          ))}
        </div>

        {/* 单独试听（solo）：只听某一个声部，用来核对自己在练的那条线 */}
        <div className="mt-1.5 flex flex-wrap items-center justify-center gap-1.5" data-testid="jam-solo">
          <span className="text-2xs text-muted-foreground">{t('jam_part_solo')}</span>
          {PART_ORDER.map((part) => (
            <button
              key={part}
              type="button"
              onClick={() => onToggleSoloPart(part)}
              aria-pressed={soloPart === part}
              aria-label={`${t('jam_part_solo')} ${t(PART_LABEL_KEY[part])}`}
              data-testid={`jam-solo-${part}`}
              className={`rounded-full border px-2 py-0.5 text-2xs transition-colors ${
                soloPart === part
                  ? 'border-primary bg-primary/20 text-primary font-semibold'
                  : 'border-border/50 bg-secondary/20 text-muted-foreground/70'
              }`}
            >
              {t(PART_LABEL_KEY[part])}
            </button>
          ))}
        </div>

        {/* 伴奏音量（与设置里的「伴奏音量」同源）：给出可见入口，避免「静音了却不知道」 */}
        <div className="mt-2 flex items-center gap-2 text-xs text-muted-foreground">
          <span className="shrink-0">{t('jam_volume')}</span>
          <Slider
            className="flex-1"
            value={[volume]}
            min={0}
            max={100}
            step={1}
            onValueChange={(v) => onVolumeChange(v[0])}
            aria-label={t('jam_volume')}
          />
          <span
            className={`w-9 shrink-0 text-right tabular-nums ${volume <= 0 ? 'font-semibold text-destructive' : ''}`}
            data-testid="jam-volume-value"
          >
            {volume}%
          </span>
        </div>

        {/* 级数提示：大字 + 三档显示 */}
        <div className="mt-3 flex items-center justify-between gap-2">
          <div className="flex min-h-10 items-center" data-testid="jam-degree">
            <span className="text-2xl font-bold leading-none text-primary">{degreeText}</span>
          </div>
          <div className="flex items-center gap-1 rounded-full bg-secondary/60 p-0.5">
            {DEGREE_MODES.map((mode) => (
              <button
                key={mode}
                type="button"
                onClick={() => onDegreeDisplayChange(mode)}
                aria-pressed={degreeDisplay === mode}
                className={`rounded-full px-2 py-0.5 text-2xs-plus transition-colors ${
                  degreeDisplay === mode
                    ? 'bg-primary text-primary-foreground'
                    : 'text-muted-foreground hover:text-foreground'
                }`}
              >
                {t(
                  mode === 'off'
                    ? 'jam_degrees_off'
                    : mode === 'roman'
                      ? 'jam_degrees_roman'
                      : 'jam_degrees_arabic',
                )}
              </button>
            ))}
          </div>
        </div>

        {/* 和弦卡片条 */}
        <div className="mt-2 flex gap-1.5 overflow-x-auto pb-1">
          {chords.map((chord, index) => {
            const active = index === currentIndex
            const within = active && clock.playing
              ? Math.max(0, Math.min(1,
                  ((clock.bar % barsPerChord) + clock.beatInBar / beatsPerMeasure) / barsPerChord))
              : 0
            return (
              <button
                key={`${chord.root}-${chord.type}-${index}`}
                type="button"
                onClick={() => onSeek(index * barsPerChord)}
                aria-pressed={active}
                data-testid={`jam-chord-${index}`}
                className={`relative min-w-14 shrink-0 overflow-hidden rounded-lg border px-2 py-1 text-center transition-colors ${
                  active
                    ? 'border-primary bg-primary/15 text-foreground'
                    : 'border-border/50 bg-secondary/40 text-muted-foreground hover:text-foreground'
                }`}
              >
                <span className="block text-2xs leading-tight opacity-80">{chord.degree.roman}</span>
                <span className="block text-sm font-semibold leading-tight">{jamChordName(chord)}</span>
                {active && (
                  <span
                    className="absolute bottom-0 left-0 h-0.5 bg-primary"
                    style={{ width: `${within * 100}%` }}
                  />
                )}
              </button>
            )
          })}
        </div>

        {/* 四色图例 */}
        <div className="mt-2 flex flex-wrap items-center justify-center gap-3 text-2xs-plus text-muted-foreground">
          <LegendDot className="bg-red-500" label={t('jam_legend_root')} />
          <LegendDot className="bg-orange-400" label={t('jam_legend_tone')} />
          <LegendDot className="bg-sky-400" label={t('jam_legend_color')} />
          <LegendDot className="bg-muted-foreground/40" label={t('jam_legend_passing')} />
        </div>
      </div>
    </div>
  )
}

function LegendDot({ className, label }: { className: string; label: string }) {
  return (
    <span className="inline-flex items-center gap-1">
      <span className={`h-2 w-2 rounded-full ${className}`} />
      {label}
    </span>
  )
}
