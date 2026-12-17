import { describe, expect, it } from 'vitest'
import { parseLyrics } from '@selah/slide-engine'
import { newBlock } from './blocks'
import { alignGlosses, applyGlosses, lineNeedsGloss, pairSectionGlosses } from './translate'

/** The seeded 耶和华是我的牧者 verse, public-domain 和合本, as scripts/seed.ts stores it. */
const SEEDED_PSALM = `[V1]\n耶和华是我的牧者\n我必不致缺乏\n他使我躺卧在青草地上\n领我在可安歇的水边\n\n[C]\n他使我的灵魂苏醒\n为自己的名引导我走义路`

describe('alignGlosses', () => {
  it('keeps one gloss per seeded line, and blanks a line that is already English', () => {
    const sections = parseLyrics(SEEDED_PSALM)
    expect(sections.map((s) => s.lines.length)).toEqual([4, 2])
    const verse = sections[0]!.lines.map((l) => l.zh)
    const glosses = alignGlosses(
      [...verse, 'Amazing grace'],
      ['The LORD is my shepherd', 'I shall not want', 'He maketh me to lie down in green pastures', 'He leadeth me beside the still waters', 'Amazing grace'],
    )
    expect(glosses).toEqual([
      'The LORD is my shepherd',
      'I shall not want',
      'He maketh me to lie down in green pastures',
      'He leadeth me beside the still waters',
      '',
    ])
    expect(lineNeedsGloss('')).toBe(false)
    expect(lineNeedsGloss('Amazing grace')).toBe(false)
    expect(lineNeedsGloss(verse[0]!)).toBe(true)
  })

  it('pads a short answer and drops a surplus line', () => {
    expect(alignGlosses(['耶和华是我的牧者', '我必不致缺乏'], ['The LORD is my shepherd'])).toEqual(['The LORD is my shepherd', ''])
    expect(alignGlosses(['耶和华是我的牧者'], ['The LORD is my shepherd', 'extra'])).toEqual(['The LORD is my shepherd'])
  })
})

describe('applyGlosses', () => {
  const block = () => newBlock('verse', '耶和华是我的牧者\n我必不致缺乏', 'The LORD is my shepherd')

  it('fills only the empty line and leaves English the user already typed', () => {
    const { blocks, filled, kept } = applyGlosses(
      [block()],
      [{ id: 'V', lines: ['A different line', 'I shall not want'] }],
      'fill',
    )
    expect(blocks[0]!.english).toBe('The LORD is my shepherd\nI shall not want')
    expect(filled).toBe(1)
    expect(kept).toBe(1)
  })

  it('replace overwrites, but a blank gloss does not erase an existing line', () => {
    const replaced = applyGlosses(
      [block()],
      [{ id: 'V', lines: ['He is my shepherd', 'I shall not want'] }],
      'replace',
    )
    expect(replaced.blocks[0]!.english).toBe('He is my shepherd\nI shall not want')
    const kept = applyGlosses(
      [block()],
      [{ id: 'V', lines: ['', ''] }],
      'replace',
    )
    expect(kept.blocks[0]!.english).toBe('The LORD is my shepherd')
  })

  it('pairs a returned section by id, then by position', () => {
    const requested = [{ id: 'V', lines: ['耶和华是我的牧者'] }, { id: 'C', lines: ['他使我的灵魂苏醒'] }]
    const paired = pairSectionGlosses(requested, [
      { id: 'C', lines: ['He restoreth my soul'] },
      { id: 'other', lines: ['The LORD is my shepherd'] },
    ])
    expect(paired[0]!.lines).toEqual(['The LORD is my shepherd'])
    expect(paired[1]!.lines).toEqual(['He restoreth my soul'])
  })
})
