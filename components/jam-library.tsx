'use client'

import { useMemo, useState } from 'react'
import { Play, Search } from 'lucide-react'
import { Card, CardContent, CardHeader } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { JAM_CATEGORIES, type JamCategory, type JamTrack } from '@/lib/jam-tracks'
import { getStylePattern } from '@/lib/style-patterns'

export interface JamLibraryProps {
  t: (key: string) => string
  tracks: readonly JamTrack[]
  onSelect: (track: JamTrack) => void
}

/**
 * Jam 曲库（#6）：分类筛选 + 搜索 + 曲目行。
 *
 * 受控程度：只有「选中曲目」向外回调，筛选/搜索是本地 UI 状态 ——
 * 这两者不影响播放，没必要占用页面状态。
 */
export function JamLibrary({ t, tracks, onSelect }: JamLibraryProps) {
  const [category, setCategory] = useState<'all' | JamCategory>('all')
  /** 难度筛选（0 = 全部）。曲库条目自带 level，筛选只影响列表，不落盘。 */
  const [level, setLevel] = useState<0 | 1 | 2 | 3>(0)
  const [query, setQuery] = useState('')

  const counts = useMemo(() => {
    const map: Record<string, number> = { all: tracks.length }
    for (const track of tracks) map[track.category] = (map[track.category] ?? 0) + 1
    return map
  }, [tracks])

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    return tracks.filter((track) => {
      if (category !== 'all' && track.category !== category) return false
      if (level !== 0 && track.level !== level) return false
      if (!q) return true
      const styleName = t(getStylePattern(track.style).nameKey).toLowerCase()
      return (
        track.title.toLowerCase().includes(q) ||
        track.titleEn.toLowerCase().includes(q) ||
        track.focus.toLowerCase().includes(q) ||
        track.degrees.join(' ').toLowerCase().includes(q) ||
        styleName.includes(q)
      )
    })
  }, [tracks, category, level, query, t])

  return (
    <Card data-testid="jam-library">
      <CardHeader className="pb-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="section-title text-lg lg:text-xl font-semibold leading-none">
            {t('jam_library')}
          </h2>
          <div className="relative">
            <Search className="pointer-events-none absolute left-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
            <Input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={t('jam_search')}
              aria-label={t('jam_search')}
              className="h-8 w-40 pl-7 text-sm sm:w-56"
            />
          </div>
        </div>
      </CardHeader>
      <CardContent className="px-4 pb-4">
        <div className="flex gap-1.5 overflow-x-auto pb-2">
          {JAM_CATEGORIES.map((cat) => (
            <button
              key={cat.id}
              type="button"
              onClick={() => setCategory(cat.id)}
              aria-pressed={category === cat.id}
              className={`shrink-0 rounded-full px-3 py-1 text-xs transition-colors ${
                category === cat.id
                  ? 'bg-primary text-primary-foreground'
                  : 'bg-secondary/70 text-muted-foreground hover:text-foreground'
              }`}
            >
              {t(cat.nameKey)}
              <span className="ml-1 opacity-70">{counts[cat.id] ?? 0}</span>
            </button>
          ))}
        </div>

        {/* 难度筛选：与分类独立，可叠加 */}
        <div className="flex flex-wrap items-center gap-1.5 pb-2">
          {([0, 1, 2, 3] as const).map((lv) => (
            <button
              key={lv}
              type="button"
              onClick={() => setLevel(lv)}
              aria-pressed={level === lv}
              className={`rounded-full border px-2.5 py-0.5 text-2xs-plus transition-colors ${
                level === lv
                  ? 'border-primary/60 bg-primary/15 text-primary'
                  : 'border-border/50 text-muted-foreground hover:text-foreground'
              }`}
            >
              {t(lv === 0 ? 'jam_level_all' : `jam_level_${lv}`)}
            </button>
          ))}
        </div>

        <div className="divide-y divide-border/40">
          {filtered.map((track) => (
            <button
              key={track.id}
              type="button"
              onClick={() => onSelect(track)}
              className="flex w-full items-center justify-between gap-3 rounded px-1 py-2 text-left transition-colors hover:bg-secondary/50"
              data-testid={`jam-track-${track.id}`}
            >
              <span className="min-w-0">
                <span className="flex items-center gap-1.5">
                  <span className="truncate text-sm font-medium">{track.title}</span>
                  <span className="shrink-0 rounded bg-secondary px-1 py-0.5 text-3xs text-muted-foreground">
                    {t(`jam_level_${track.level}`)}
                  </span>
                </span>
                <span className="block truncate text-xs text-muted-foreground">
                  {track.degrees.join('–')} · {t(getStylePattern(track.style).nameKey)} · {track.bpm} BPM
                </span>
                <span className="block truncate text-2xs text-muted-foreground/80">
                  {track.focus}
                </span>
              </span>
              <Play className="h-4 w-4 shrink-0 text-muted-foreground" />
            </button>
          ))}
          {filtered.length === 0 && (
            <p className="py-6 text-center text-sm text-muted-foreground">{t('jam_no_results')}</p>
          )}
        </div>
      </CardContent>
    </Card>
  )
}
