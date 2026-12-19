import { ENGLISH_MARK, expandFlow, isPinyinFor, normalizeLyricText, parseHeader, sectionIdFor, type SectionType, type Song, type SongSection } from '@selah/slide-engine'

/**
 * One block of lyrics as the import and edit screens show it: a kind
 * (Verse, Chorus…) and its lines. Blocks carry no id of their own — the id
 * comes from their kind and position, so a lone verse is V, two verses are
 * V1 and V2, and retyping or deleting a block renumbers the rest.
 */
export interface LyricBlock {
  key: string
  type: SectionType
  text: string
  /**
   * English translations, one line per Chinese line in `text`. Empty lines are
   * a Chinese line with no gloss. Absent when the section has none.
   */
  english?: string
}

/** The kinds a block can be. Intro is left out: it has no lyrics, and I is the flow's blank-slide token. */
export const BLOCK_TYPES: Array<{ type: SectionType; label: string }> = [
  { type: 'verse', label: 'Verse' },
  { type: 'prechorus', label: 'Pre-Chorus' },
  { type: 'chorus', label: 'Chorus' },
  { type: 'bridge', label: 'Bridge' },
  { type: 'ending', label: 'Ending' },
  { type: 'tag', label: 'Tag' },
]

const TYPE_OF_PREFIX: Record<string, SectionType> = { V: 'verse', C: 'chorus', PC: 'prechorus', B: 'bridge', E: 'ending', T: 'tag' }

let seq = 0
export const newKey = () => `b${Date.now().toString(36)}${(seq++).toString(36)}`

export function newBlock(type: SectionType, text = '', english?: string): LyricBlock {
  return { key: newKey(), type, text, ...(english?.trim() ? { english } : {}) }
}

export function typeOfTag(tag: string): SectionType {
  const m = tag.toUpperCase().match(/^([A-Z]+?)\d*$/)
  return (m && TYPE_OF_PREFIX[m[1]!]) || 'verse'
}

export function blockLines(block: LyricBlock): string[] {
  return block.text.split('\n').map((l) => normalizeLyricText(l.trim())).filter(Boolean)
}

/** The section id each block saves under, in block order. */
export function blockIds(blocks: LyricBlock[]): string[] {
  const total = new Map<SectionType, number>()
  for (const b of blocks) total.set(b.type, (total.get(b.type) ?? 0) + 1)
  const seen = new Map<SectionType, number>()
  return blocks.map((b) => {
    const n = (seen.get(b.type) ?? 0) + 1
    seen.set(b.type, n)
    if (total.get(b.type) === 1) return b.type === 'verse' ? 'V' : sectionIdFor(b.type, 1)
    return sectionIdFor(b.type, n)
  })
}

const HAN = /\p{Script=Han}/u

/** A line of Latin text under a Chinese line — a translation, not lyrics sung in English on their own. */
function isTranslationLine(line: string): boolean {
  return /[A-Za-z]/.test(line) && !HAN.test(line)
}

/** "中文（English）" or "中文 (English)" at the end of a lyric line. */
function splitParen(line: string): { zh: string; en: string } | null {
  const m = line.match(/^(.+?\p{Script=Han}.*?)\s*[（(]\s*([^()（）]*[A-Za-z][^()（）]*)\s*[）)]\s*$/u)
  if (!m) return null
  return { zh: m[1]!.trim(), en: m[2]!.trim() }
}

/**
 * Lines of a pasted section as Chinese with an optional English gloss.
 * An all-English section stays English lyrics (each line is `zh`). A Latin
 * line directly under Chinese becomes that line's translation; a second
 * Latin line continues it. Pinyin printed under a Chinese line is dropped.
 */
export function pairBilingualLines(raw: string[]): Array<{ zh: string; en?: string }> {
  const lines: string[] = []
  let prev = ''
  for (const rawLine of raw) {
    const line = normalizeLyricText(rawLine.trim())
    if (!line) continue
    if (prev && isPinyinFor(prev, line)) { prev = ''; continue }
    lines.push(line)
    prev = line
  }
  if (!lines.some((line) => HAN.test(line))) return lines.map((zh) => ({ zh }))
  const out: Array<{ zh: string; en?: string }> = []
  for (const line of lines) {
    const paren = splitParen(line)
    if (paren) { out.push(paren); continue }
    const prevLine = out.at(-1)
    if (isTranslationLine(line) && prevLine && HAN.test(prevLine.zh)) {
      prevLine.en = prevLine.en ? `${prevLine.en} ${line}` : line
      continue
    }
    out.push({ zh: line })
  }
  return out
}

/** One English string per Chinese line. Extra rows continue the last line, so a long gloss is not dropped. */
export function assignEnglish(count: number, english: string): (string | undefined)[] {
  const parts = english.split('\n')
  const out: (string | undefined)[] = []
  for (let i = 0; i < count; i++) {
    const raw = i === count - 1 ? parts.slice(i).join(' ') : (parts[i] ?? '')
    const en = raw.replace(/\s+/g, ' ').trim()
    out.push(en || undefined)
  }
  return out
}

/**
 * Keep each translation attached when the Chinese is edited. The same number
 * of lines stays by index, so fixing a character does not clear the English.
 * A line inserted or removed shifts the rest onto the lines whose words are unchanged.
 */
export function alignEnglish(prev: Array<{ zh: string; en?: string }>, zhLines: string[]): (string | undefined)[] {
  if (prev.length === zhLines.length) return zhLines.map((_, i) => prev[i]?.en)
  const ens: (string | undefined)[] = zhLines.map(() => undefined)
  let from = 0
  for (let i = 0; i < zhLines.length; i++) {
    const found = prev.findIndex((line, idx) => idx >= from && line.zh === zhLines[i])
    if (found >= 0) {
      ens[i] = prev[found]!.en
      from = found + 1
    }
  }
  return ens
}

/** Fill blank English lines from a paste, and leave lines the user already wrote. */
export function fillEnglish(existing: string | undefined, incoming: string): string {
  if (!existing?.trim()) return incoming
  const have = existing.split('\n')
  const next = incoming.split('\n')
  const n = Math.max(have.length, next.length)
  const out: string[] = []
  for (let i = 0; i < n; i++) out.push(have[i]?.trim() ? have[i]! : (next[i] ?? ''))
  return out.join('\n').replace(/\n+$/, '')
}

/** A pasted block that carries translations, or null when it is lyrics only. */
export function bilingualPaste(text: string): { zh: string; english: string } | null {
  const paired = pairBilingualLines(text.split(/\r?\n/))
  if (!paired.some((line) => line.en)) return null
  return {
    zh: paired.map((line) => line.zh).join('\n'),
    english: paired.map((line) => line.en ?? '').join('\n').replace(/\n+$/, ''),
  }
}

/** Chinese lines with the English that shares their index. Blank Chinese lines are skipped, and so is the English beside them. */
function pairedFromBlock(block: LyricBlock): Array<{ zh: string; en?: string }> {
  const zhLines = block.text.split('\n').map((line) => normalizeLyricText(line.trim()))
  const enLines = (block.english ?? '').split('\n')
  const out: Array<{ zh: string; en?: string }> = []
  for (let i = 0; i < zhLines.length; i++) {
    if (!zhLines[i]) continue
    const en = enLines[i]?.replace(/\s+/g, ' ').trim()
    out.push(en ? { zh: zhLines[i]!, en } : { zh: zhLines[i]! })
  }
  return out
}

function serializeLine(line: { zh: string; en?: string }): string {
  const en = line.en?.replace(/\s+/g, ' ').trim()
  return en ? `${line.zh}\n${ENGLISH_MARK}${en}` : line.zh
}

/** The blocks as sections, for the order list and the pinyin check. Empty blocks are left out. */
export function blocksToSections(blocks: LyricBlock[]): SongSection[] {
  const ids = blockIds(blocks)
  return blocks
    .map((b, i) => ({
      id: ids[i]!, type: b.type,
      lines: pairedFromBlock(b).map(({ zh, en }) => ({ zh, pinyin: [] as string[], ...(en ? { en } : {}) })),
    }))
    .filter((s) => s.lines.length > 0)
}

/** The tagged text the server's parser reads back into sections. */
export function blocksToLyricsText(blocks: LyricBlock[]): string {
  const ids = blockIds(blocks)
  return blocks
    .map((b, i) => ({ id: ids[i]!, lines: pairedFromBlock(b) }))
    .filter((s) => s.lines.length > 0)
    .map((s) => `[${s.id}]\n${s.lines.map(serializeLine).join('\n')}`)
    .join('\n\n')
}

/** Flow tokens for an order kept as block keys. Keys of empty or deleted blocks drop out. */
export function flowIds(blocks: LyricBlock[], flow: string[]): string[] {
  const ids = blockIds(blocks)
  const idOf = new Map(blocks.filter((b) => blockLines(b).length > 0).map((b) => [b.key, ids[blocks.indexOf(b)]!]))
  return flow.map((k) => idOf.get(k)).filter((id): id is string => !!id)
}

/** A saved song as blocks, with its default order as block keys. */
export function blocksFromSong(song: Song): { blocks: LyricBlock[]; flow: string[] } {
  const blocks = song.sections.map((s) => {
    const english = s.lines.some((l) => l.en?.trim())
      ? s.lines.map((l) => l.en ?? '').join('\n').replace(/\n+$/, '')
      : undefined
    return newBlock(s.type, s.lines.map((l) => normalizeLyricText(l.zh)).join('\n'), english)
  })
  const keyOf = new Map(song.sections.map((s, i) => [s.id, blocks[i]!.key]))
  let flow: string[]
  try {
    flow = expandFlow(song, song.defaultFlow || song.sections.map((s) => s.id).join(' '))
      .flatMap((step) => (step.kind === 'section' ? [keyOf.get(step.sectionId)!] : []))
  } catch {
    flow = blocks.map((b) => b.key)
  }
  return { blocks, flow }
}

/** Recognised sections (tag + lines) and the sheet's singing order. */
export function blocksFromTagged(sections: Array<{ tag: string; lines: string[] }>, tagFlow: string[]): { blocks: LyricBlock[]; flow: string[] } {
  const blocks = sections.map((s) => newBlock(typeOfTag(s.tag), s.lines.map(normalizeLyricText).join('\n')))
  const keyOf = new Map(sections.map((s, i) => [s.tag, blocks[i]!.key]))
  const flow = tagFlow.map((t) => keyOf.get(t)).filter((k): k is string => !!k)
  return { blocks, flow: flow.length ? flow : blocks.map((b) => b.key) }
}

/** Same words, ignoring spacing and punctuation. */
const norm = (text: string) => text.replace(/[\s，。！？、；：,.!?;:]/g, '')

/**
 * Pasted lyrics as blocks. A header line ("[副歌]", "Chorus:", "V2") starts a
 * block, and so does a blank line. A block that repeats an earlier one — the
 * same words, or just the header again — is that block sung again: it goes
 * into the order, not into a second copy. A pinyin line under a Chinese
 * line is dropped: the slides make their own. A Latin line under Chinese
 * becomes that line's English; an all-English paragraph stays lyrics.
 */
export function blocksFromText(raw: string): { blocks: LyricBlock[]; flow: string[] } {
  const chunks: Array<{ tag: string | null; lines: string[] }> = []
  let cur: { tag: string | null; lines: string[] } | null = null
  let prev = ''
  for (const rawLine of raw.replace(/\r\n?/g, '\n').split('\n')) {
    const line = normalizeLyricText(rawLine.trim())
    if (!line) { cur = null; prev = ''; continue }
    if (prev && isPinyinFor(prev, line)) { prev = ''; continue }
    const head = parseHeader(line)
    if (head) {
      cur = { tag: sectionIdFor(head.type, head.number ?? 1), lines: [] }
      prev = ''
      chunks.push(cur)
      continue
    }
    if (!cur) { cur = { tag: null, lines: [] }; chunks.push(cur) }
    cur.lines.push(line)
    prev = line
  }

  const blocks: LyricBlock[] = []
  const flow: string[] = []
  const byText = new Map<string, string>()
  const byTag = new Map<string, string>()
  for (const c of chunks) {
    const paired = pairBilingualLines(c.lines)
    const text = paired.map((line) => line.zh).join('\n')
    const english = paired.some((line) => line.en) ? paired.map((line) => line.en ?? '').join('\n').replace(/\n+$/, '') : undefined
    const again = text ? byText.get(norm(text)) : c.tag ? byTag.get(c.tag) : undefined
    if (again) { flow.push(again); continue }
    if (!text) continue
    const block = newBlock(c.tag ? typeOfTag(c.tag) : 'verse', text, english)
    blocks.push(block)
    flow.push(block.key)
    byText.set(norm(text), block.key)
    if (c.tag) byTag.set(c.tag, block.key)
  }
  return { blocks, flow }
}
