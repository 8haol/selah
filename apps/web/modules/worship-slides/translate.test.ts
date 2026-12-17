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
      ['The Lord is my shepherd', 'I lack nothing', 'He makes me lie down in green pastures', 'He leads me beside quiet waters', 'Amazing grace'],
    )
    expect(glosses).toEqual([
      'The Lord is my shepherd',
      'I lack nothing',
      'He makes me lie down in green pastures',
      'He leads me beside quiet waters',
      '',
    ])
    expect(lineNeedsGloss('')).toBe(false)
    expect(lineNeedsGloss('Amazing grace')).toBe(false)
    expect(lineNeedsGloss(verse[0]!)).toBe(true)
  })

  it('pads a short answer and drops a surplus line', () => {
    expect(alignGlosses(['耶和华是我的牧者', '我必不致缺乏'], ['The Lord is my shepherd'])).toEqual(['The Lord is my shepherd', ''])
    expect(alignGlosses(['耶和华是我的牧者'], ['The Lord is my shepherd', 'extra'])).toEqual(['The Lord is my shepherd'])
  })
})

describe('applyGlosses', () => {
  const block = () => newBlock('verse', '耶和华是我的牧者\n我必不致缺乏', 'The Lord is my shepherd')

  it('fills only the empty line and leaves English the user already typed', () => {
    const { blocks, filled, kept } = applyGlosses(
      [block()],
      [{ id: 'V', lines: ['A different line', 'I lack nothing'] }],
      'fill',
    )
    expect(blocks[0]!.english).toBe('The Lord is my shepherd\nI lack nothing')
    expect(filled).toBe(1)
    expect(kept).toBe(1)
  })

  it('replace overwrites, but a blank gloss does not erase an existing line', () => {
    const replaced = applyGlosses(
      [block()],
      [{ id: 'V', lines: ['He is my shepherd', 'I lack nothing'] }],
      'replace',
    )
    expect(replaced.blocks[0]!.english).toBe('He is my shepherd\nI lack nothing')
    const kept = applyGlosses(
      [block()],
      [{ id: 'V', lines: ['', ''] }],
      'replace',
    )
    expect(kept.blocks[0]!.english).toBe('The Lord is my shepherd')
  })

  it('pairs a returned section by id, then by position', () => {
    const requested = [{ id: 'V', lines: ['耶和华是我的牧者'] }, { id: 'C', lines: ['他使我的灵魂苏醒'] }]
    const paired = pairSectionGlosses(requested, [
      { id: 'C', lines: ['He refreshes my soul'] },
      { id: 'other', lines: ['The Lord is my shepherd'] },
    ])
    expect(paired[0]!.lines).toEqual(['The Lord is my shepherd'])
    expect(paired[1]!.lines).toEqual(['He refreshes my soul'])
  })
})
