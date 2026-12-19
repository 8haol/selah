const HAN = /\p{Script=Han}/u

/**
 * Kangxi radicals and CJK compatibility ideographs look like ordinary
 * characters, and `\p{Script=Han}` treats them as Han, but they are distinct
 * code points. macOS PDF copy is a common source of the Kangxi forms
 * (`⿊` U+2FCA instead of `黑` U+9ED1). pinyin-pro does not read them.
 *
 * Map one character at a time. NFKC on the whole string would also fold
 * full-width punctuation (`，` `。` `？` `！` `：` `（）`) and the ideographic
 * space, which lyrics must keep.
 *
 * CJK Radicals Supplement is left alone except ⺟ and ⻳: the rest are
 * component glyphs with no compatibility decomposition onto a full character.
 */
export function normalizeHanChar(char: string): string {
  if (!HAN.test(char)) return char
  const mapped = char.normalize('NFKC')
  if (mapped === char) return char
  const chars = [...mapped]
  if (chars.length !== 1 || !HAN.test(mapped)) return char
  return mapped
}

/** The same text with look-alike Han characters replaced by the standard ones. */
export function normalizeLyricText(text: string): string {
  let changed = false
  let out = ''
  for (const char of text) {
    const next = normalizeHanChar(char)
    if (next !== char) changed = true
    out += next
  }
  return changed ? out : text
}
