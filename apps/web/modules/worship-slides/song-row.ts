import { normalizeSong, type Song } from '@selah/slide-engine'
import type { SongRow } from '@/db/schema'

export function rowToSong(row: SongRow): Song {
  return normalizeSong({
    id: row.id, title: row.title, titleEn: row.titleEn ?? undefined, artist: row.artist ?? undefined, key: row.key ?? undefined,
    sections: row.sections, pinyinOverrides: row.pinyinOverrides, defaultFlow: row.defaultFlow,
  })
}

/** Existing songs may still hold Kangxi radicals; fold them when the row is read. */
export function normalizeSongRow(row: SongRow): SongRow {
  const song = rowToSong(row)
  if (song.title === row.title && song.sections === row.sections && song.pinyinOverrides === row.pinyinOverrides) return row
  return { ...row, title: song.title, sections: song.sections, pinyinOverrides: song.pinyinOverrides }
}
