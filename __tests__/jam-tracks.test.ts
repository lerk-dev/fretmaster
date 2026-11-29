/**
 * lib/jam-tracks.ts 的契约测试（#6 曲库数据）。
 *
 * 曲库是**手写数据**，最容易出的错是：id 重名、级数写错、分类指向不存在的分类、
 * 每和弦小节数为 0（播放器会算不出小节）。这里把不变量一次性钉住，并顺手校验
 * 分类名的中英文案存在（漏 key 会让界面显示 `jam_category_xxx`）。
 */
import { describe, it, expect } from 'vitest'
import { JAM_TRACKS, JAM_CATEGORIES, getJamTrack } from '@/lib/jam-tracks'
import { parseJamDegree, jamTotalBars } from '@/lib/jam-progression'
import { isAccompanimentStyleId } from '@/lib/style-patterns'
import { TRANSLATIONS } from '@/lib/i18n'

describe('曲库不变量', () => {
  it('id 唯一', () => {
    const ids = JAM_TRACKS.map((t) => t.id)
    expect(new Set(ids).size).toBe(ids.length)
  })

  it('每条曲目的级数都能解析', () => {
    for (const track of JAM_TRACKS) {
      expect(track.degrees.length, `${track.id} 没有级数`).toBeGreaterThan(0)
      for (const degree of track.degrees) {
        expect(parseJamDegree(degree), `${track.id} 的级数 ${degree} 解析失败`).not.toBeNull()
      }
      // 解析后必须全部有和弦类型与音级文案
      for (const degree of track.degrees) {
        const parsed = parseJamDegree(degree)!
        expect(parsed.quality, `${track.id} / ${degree} 缺少和弦类型`).toBeTruthy()
        expect(parsed.roman).toBeTruthy()
        expect(parsed.arabic).toBeTruthy()
      }
    }
  })

  it('风格 / BPM / 拍号 / 每和弦小节数合法', () => {
    for (const track of JAM_TRACKS) {
      expect(isAccompanimentStyleId(track.style), `${track.id} 风格非法`).toBe(true)
      expect(track.bpm).toBeGreaterThan(0)
      expect([3, 4]).toContain(track.beatsPerMeasure)
      expect(track.barsPerChord).toBeGreaterThanOrEqual(1)
      expect(jamTotalBars(track)).toBe(track.degrees.length * track.barsPerChord)
    }
  })

  it('分类都存在于筛选表，且 6 个分类都有曲目', () => {
    const categoryIds = new Set(JAM_CATEGORIES.map((c) => c.id))
    for (const track of JAM_TRACKS) {
      expect(categoryIds.has(track.category), `${track.id} 分类不存在`).toBe(true)
    }
    for (const category of JAM_CATEGORIES) {
      if (category.id === 'all') continue
      expect(
        JAM_TRACKS.filter((t) => t.category === category.id).length,
        `分类 ${category.id} 没有曲目`
      ).toBeGreaterThan(0)
    }
  })

  it('分类名的中英文案都存在', () => {
    for (const category of JAM_CATEGORIES) {
      expect((TRANSLATIONS['zh-CN'] as Record<string, string>)[category.nameKey]).toBeTruthy()
      expect((TRANSLATIONS['en'] as Record<string, string>)[category.nameKey]).toBeTruthy()
    }
  })

  it('每首曲目都有中文曲名、英文别名、练习要点与难度', () => {
    for (const track of JAM_TRACKS) {
      expect(track.title, `${track.id} 缺中文曲名`).toBeTruthy()
      expect(track.titleEn, `${track.id} 缺英文别名（搜索用）`).toBeTruthy()
      expect(/[\u4e00-\u9fa5]/.test(track.title), `${track.id} 曲名不是中文`).toBe(true)
      expect(track.focus, `${track.id} 缺练习要点`).toBeTruthy()
      expect([1, 2, 3]).toContain(track.level)
    }
  })

  it('新增的放克 / 雷鬼风格都有可练曲目（风格表与曲库不能分叉）', () => {
    for (const style of ['funk', 'reggae'] as const) {
      expect(
        JAM_TRACKS.filter((t) => t.style === style).length,
        `风格 ${style} 没有曲目，用户选了却 nothing to play`
      ).toBeGreaterThan(0)
    }
  })

  it('getJamTrack：命中 / 未知返回 null', () => {
    expect(getJamTrack(JAM_TRACKS[0].id)?.id).toBe(JAM_TRACKS[0].id)
    expect(getJamTrack('nope')).toBeNull()
    expect(getJamTrack(null)).toBeNull()
    expect(getJamTrack(undefined)).toBeNull()
  })
})
