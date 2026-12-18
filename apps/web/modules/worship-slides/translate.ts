import { blockIds, type LyricBlock } from './blocks'

const HAN = /\p{Script=Han}/u

/** A projection gloss is only for a line that is actually Chinese. English and blanks stay empty so they are not copied under themselves. */
export function lineNeedsGloss(line: string): boolean {
  const text = line.trim()
  return text.length > 0 && HAN.test(text)
}

function cleanGloss(raw: string): string {
  return raw.replace(/\s+/g, ' ').trim().replace(/^["“”]+|["“”]+$/g, '')
}

/**
 * One gloss per source line, in order. Lines that are blank or already English
 * are forced empty. A short or long model answer is padded or trimmed to the
 * source, so the editor can lay the result under the Chinese 1-to-1.
 */
export function alignGlosses(source: string[], glosses: string[]): string[] {
  return source.map((line, i) => (lineNeedsGloss(line) ? cleanGloss(glosses[i] ?? '') : ''))
}

export function pairSectionGlosses(
  requested: Array<{ id: string; lines: string[] }>,
  returned: Array<{ id: string; lines: string[] }>,
): Array<{ id: string; lines: string[] }> {
  const used = new Set<number>()
  const byId = requested.map((section) => {
    const at = returned.findIndex((s, idx) => !used.has(idx) && s.id.trim() === section.id)
    if (at >= 0) used.add(at)
    return at
  })
  return requested.map((section, i) => {
    let at = byId[i] ?? -1
    if (at < 0) {
      at = returned.findIndex((_, idx) => !used.has(idx))
      if (at >= 0) used.add(at)
    }
    return { id: section.id, lines: alignGlosses(section.lines, at >= 0 ? returned[at]!.lines : []) }
  })
}

export type GlossMode = 'fill' | 'replace'

/**
 * Write glosses back onto the blocks. `fill` leaves any English the user
 * already typed. `replace` overwrites those lines, but a blank gloss does not
 * erase a line that already has English.
 */
export function applyGlosses(
  blocks: LyricBlock[],
  glosses: Array<{ id: string; lines: string[] }>,
  mode: GlossMode,
): { blocks: LyricBlock[]; filled: number; kept: number } {
  const ids = blockIds(blocks)
  let filled = 0
  let kept = 0
  const next = blocks.map((block, index) => {
    const section = glosses.find((s) => s.id === ids[index])
    if (!section) return block
    const zhLines = block.text.split('\n')
    const have = (block.english ?? '').split('\n')
    const out: string[] = []
    let g = 0
    for (let i = 0; i < zhLines.length; i++) {
      const source = zhLines[i] ?? ''
      const prev = have[i] ?? ''
      if (!source.trim()) { out.push(''); continue }
      const incoming = cleanGloss(section.lines[g++] ?? '')
      if (prev.trim() && (mode === 'fill' || !incoming)) {
        if (mode === 'fill') kept += 1
        out.push(prev)
        continue
      }
      if (incoming) { filled += 1; out.push(incoming); continue }
      out.push(prev)
    }
    const english = out.join('\n').replace(/\n+$/, '')
    if (!english.trim()) {
      if (!block.english) return block
      const rest = { ...block }
      delete rest.english
      return rest
    }
    return { ...block, english }
  })
  return { blocks: next, filled, kept }
}
