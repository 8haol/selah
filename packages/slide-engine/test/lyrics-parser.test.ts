import { describe, it, expect } from 'vitest'
import { parseHeader, parseLyrics, sectionLabel } from '../src/lyrics-parser.js'

describe('parseLyrics', () => {
  it('splits by bracket headers and numbers verses', () => {
    const text = `[V1]\n耶和华是我的牧者\n我必不致缺乏\n\n[C]\n他使我的灵魂苏醒\n\n[V2]\n我虽然行过死荫的幽谷\n[B]\n因为你与我同在`
    const s = parseLyrics(text)
    expect(s.map((x) => x.id)).toEqual(['V1', 'C', 'V2', 'B'])
    expect(s[0]!.type).toBe('verse')
    expect(s[0]!.lines.map((l) => l.zh)).toEqual(['耶和华是我的牧者', '我必不致缺乏'])
    expect(s[1]!.type).toBe('chorus')
    expect(s[3]!.type).toBe('bridge')
  })
  it('accepts English and Chinese header words, with or without brackets', () => {
    const text = `Verse 1:\n一\n【副歌】\n二\n主歌 2\n三\nPre-Chorus\n四\n结尾\n五`
    expect(parseLyrics(text).map((x) => x.id)).toEqual(['V1', 'C', 'V2', 'PC', 'E'])
  })
  it('auto-numbers unnumbered verses and repeated choruses', () => {
    const text = `[Verse]\n一\n[Chorus]\n二\n[Verse]\n三\n[Chorus]\n四`
    expect(parseLyrics(text).map((x) => x.id)).toEqual(['V1', 'C', 'V2', 'C2'])
  })
  it('appends to the existing section when an explicit header repeats', () => {
    const s = parseLyrics(`[V1]\n\u4e00\n[C]\n\u4e8c\n[V1]\n\u4e09`)
    expect(s.map((x) => x.id)).toEqual(['V', 'C'])
    expect(s[0]!.lines.map((l) => l.zh)).toEqual(['\u4e00', '\u4e09'])
    expect(s[1]!.lines.map((l) => l.zh)).toEqual(['\u4e8c'])
  })
  it('falls back to blank-line blocks as verses when there are no headers', () => {
    const text = `一\n二\n\n三\n四\n\n\n五`
    const s = parseLyrics(text)
    expect(s.map((x) => x.id)).toEqual(['V1', 'V2', 'V3'])
    expect(s[2]!.lines[0]!.zh).toBe('五')
  })
  it('trims whitespace and drops empty lines, lines start with empty pinyin', () => {
    const s = parseLyrics(`[C]\n  他使我的灵魂苏醒  \n\n   \n为自己的名引导我走义路`)
    expect(s[0]!.lines.length).toBe(2)
    expect(s[0]!.lines[0]!.pinyin).toEqual([])
  })
  it('returns [] for empty input', () => {
    expect(parseLyrics('   \n ')).toEqual([])
  })
  it('folds Kangxi radicals on parse and keeps full-width punctuation', () => {
    const s = parseLyrics('[V]\n在⿊暗中我们等待，哈利路亚。')
    expect(s[0]!.lines[0]!.zh).toBe('在黑暗中我们等待，哈利路亚。')
  })
  it('attaches an @@en line to the Chinese above it and leaves other lines alone', () => {
    const s = parseLyrics('[V]\n耶和华是我的牧者\n@@en The LORD is my shepherd\n我必不至缺乏\n@@en I shall not want')
    expect(s[0]!.lines.map((l) => [l.zh, l.en])).toEqual([
      ['耶和华是我的牧者', 'The LORD is my shepherd'],
      ['我必不至缺乏', 'I shall not want'],
    ])
    expect(parseLyrics('[V]\n一\n二')[0]!.lines[0]!.en).toBeUndefined()
  })
  it('keeps a bare single-letter lyric inside its section', () => {
    const sections = parseLyrics('[V1]\nI\nam here\n[C]\nx')

    expect(sections[0]!.id).toBe('V')
    expect(sections[0]!.lines.map((line) => line.zh)).toEqual(['I', 'am here'])
  })
  it('requires brackets, a number, or a colon for single-letter headers', () => {
    expect(parseHeader('V')).toBeNull()
    expect(parseHeader('[V]')).toEqual({ type: 'verse', number: null })
    expect(parseHeader('V1')).toEqual({ type: 'verse', number: 1 })
    expect(parseHeader('V:')).toEqual({ type: 'verse', number: null })
  })
})

describe('sectionLabel', () => {
  it('formats ids', () => {
    expect(sectionLabel('V1')).toBe('VERSE 1')
    expect(sectionLabel('C')).toBe('CHORUS')
    expect(sectionLabel('C2')).toBe('CHORUS 2')
    expect(sectionLabel('PC')).toBe('PRE-CHORUS')
    expect(sectionLabel('B')).toBe('BRIDGE')
    expect(sectionLabel('E')).toBe('ENDING')
    expect(sectionLabel('T')).toBe('TAG')
  })
})

describe('a song with one verse', () => {
  it('names it V, and keeps V1/V2 once there are two', () => {
    expect(parseLyrics('[Verse]\n一\n[C]\n二').map((x) => x.id)).toEqual(['V', 'C'])
    expect(parseLyrics('[V1]\n一\n[V2]\n二').map((x) => x.id)).toEqual(['V1', 'V2'])
  })
})
