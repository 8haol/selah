import { pinyin } from 'pinyin-pro'
import { normalizeLyricText } from '@selah/slide-engine'

const squash = (s: string) => s.toLowerCase().replace(/\s+/g, '')

export function buildSearchKey(parts: { title: string; titleEn?: string | null; artist?: string | null }): string {
  const title = normalizeLyricText(parts.title)
  const full = pinyin(title, { toneType: 'none', type: 'array', nonZh: 'removed' }).join('')
  const initials = pinyin(title, { pattern: 'first', toneType: 'none', type: 'array', nonZh: 'removed' }).join('')
  return [full, initials, title, parts.titleEn ?? '', parts.artist ?? ''].filter(Boolean).map(squash).join('|')
}
