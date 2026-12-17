import { describe, it, expect } from 'vitest'
import { cellsFor, cellWidthPt, measureLatinPt, wrapLine, wrapEnglish, layoutSubtitle, layoutSlide, countRows, lineNeedsBreak, CONTENT_W_PT, CONTENT_TOP_PT, CONTENT_BOTTOM_PT, FOOTER, SLIDE_H_PT, DEFAULT_ROW_GAP, GAP_FLOOR, MAX_SCALE, MIN_SCALE, PY_LINE, ZH_LINE, rowHeightPt, bareRowHeightPt } from '../src/layout.js'
import { getTheme } from '../src/themes.js'
import { annotateLine } from '../src/pinyin.js'
import type { LyricLine } from '../src/types.js'

const L = (zh: string): LyricLine => ({ zh, pinyin: annotateLine(zh) })
const night = getTheme('night')

describe('cellsFor', () => {
  it('one cell per Chinese character and drops trailing punctuation', () => {
    const cells = cellsFor(L('我必不致缺乏，'))
    expect(cells.map((c) => c.zh)).toEqual(['我', '必', '不', '致', '缺', '乏'])
    expect(cells[5]!.py).toBe('fá')
    expect(cells[5]!.gapAfter).toBeFalsy()
  })
  it('groups consecutive non-Chinese into one cell and marks separator gaps', () => {
    const cells = cellsFor(L('哈利路亚 Amen 阿们'))
    expect(cells.map((c) => c.zh)).toEqual(['哈', '利', '路', '亚', 'Amen', '阿', '们'])
    expect(cells[3]!.gapAfter).toBe(true)
    expect(cells[4]!.gapAfter).toBe(true)
    expect(cells[4]!.py).toBe('')
  })
})

describe('measureLatinPt / cellWidthPt', () => {
  it('measures with the Arial table and ignores tone marks', () => {
    expect(measureLatinPt('ill', 100)).toBeCloseTo(66.6, 1)
    expect(measureLatinPt('shàng', 35)).toBeCloseTo(measureLatinPt('shang', 35), 5)
  })
  it('cell width follows the character, widening only for a syllable that clearly outgrows it', () => {
    expect(cellWidthPt({ zh: '一', py: 'yī' }, 45, 22.5)).toBeCloseTo(45 + 0.18 * 45, 5)
    expect(cellWidthPt({ zh: '是', py: 'shì' }, 45, 22.5)).toBeCloseTo(45 + 0.18 * 45, 5)
    const wide = cellWidthPt({ zh: '庄', py: 'zhuāng' }, 45, 35)
    expect(wide).toBeCloseTo(measureLatinPt('zhuang', 35) + 0.25 * 35, 5)
  })
})

describe('wrapLine', () => {
  it('keeps a short line on one row', () => {
    expect(wrapLine(L('我必不致缺乏'), 45, 35).length).toBe(1)
  })
  it('wraps a line that exceeds the content width', () => {
    const rows = wrapLine(L('他使我躺卧在青草地上领我在可安歇的水边'), 45, 35)
    expect(rows.length).toBeGreaterThanOrEqual(2)
    for (const r of rows) expect(r.widthPt).toBeLessThanOrEqual(CONTENT_W_PT)
    expect(rows.flatMap((r) => r.cells).map((c) => c.zh).join('')).toBe('他使我躺卧在青草地上领我在可安歇的水边')
  })
  it('prefers a punctuation gap when wrapping', () => {
    const rows = wrapLine(L('我虽然行过死荫的幽谷，也不怕遭害'), 45, 35, CONTENT_W_PT)
    expect(rows.length).toBeGreaterThan(1)
    expect(rows[0]!.cells.at(-1)!.zh).toBe('谷')
  })
  it('balances the rows instead of filling the first one', () => {
    const rows = wrapLine(L('每个伤心失望里你爱我爱到底'), 64, 32, 600)
    expect(rows.map((r) => r.cells.map((c) => c.zh).join(''))).toEqual(['每个伤心失望里', '你爱我爱到底'])
  })
  it('breaks at the space between phrases when there is one', () => {
    const rows = wrapLine(L('每个狂风暴雨里 你同在在那里'), 64, 32, 600)
    expect(rows.map((r) => r.cells.map((c) => c.zh).join(''))).toEqual(['每个狂风暴雨里', '你同在在那里'])
  })
  it('never extends a row past the fitting prefix to reach punctuation', () => {
    const rows = wrapLine(L('一二三四五六七八九十一二三四五六七八九十，然后'), 45, 35, 300)
    const expected = '一二三四五六七八九十一二三四五六七八九十然后'

    expect([...expected]).toHaveLength(22)
    for (const row of rows) expect(row.widthPt).toBeLessThanOrEqual(300)
    expect(rows.flatMap((row) => row.cells).map((cell) => cell.zh).join('')).toBe(expected)
  })
})

describe('layoutSlide', () => {
  it('enlarges a two-line slide above the minimum size', () => {
    const lay = layoutSlide([L('他使我的灵魂苏醒'), L('为自己的名引导我走义路')], night)
    expect(lay.scale).toBeGreaterThan(1)
    expect(lay.scale).toBeLessThanOrEqual(MAX_SCALE)
    expect(lay.zhPt).toBeCloseTo(45 * lay.scale, 5)
    expect(lay.pyPt).toBeCloseTo(Math.round(lay.zhPt * 0.5 * 2) / 2, 5)
    expect(lay.rows.length).toBe(2)
  })
  it('keeps four short rows and their gap, giving up a little size rather than the gap', () => {
    const lay = layoutSlide([L('一二三四五六七'), L('一二三四五六七'), L('一二三四五六七'), L('一二三四五六七')], night)
    expect(lay.rows.length).toBe(4)
    expect(lay.scale).toBeGreaterThanOrEqual(GAP_FLOOR)
    expect(lay.rowGapPt / lay.scale).toBeCloseTo(DEFAULT_ROW_GAP, 5)
    expect(lay.blockHeightPt).toBeLessThanOrEqual(393 - 64 + 0.001)
  })
  it('rowHeightPt is the two exact line heights the export sets', () => { expect(rowHeightPt(45, 35)).toBeCloseTo(45 * ZH_LINE + 35 * PY_LINE, 5) })
  it('sizes a line so a character never reaches into the pinyin above it', () => {
    // a CJK glyph's ink runs about 0.88 sizes above the baseline; a tone mark
    // over an x-height vowel reaches about 0.8 of the pinyin's size above its
    expect(ZH_LINE).toBeGreaterThanOrEqual(0.88 + 0.3)  // PingFang's descent is the deepest of the fonts in play
    expect(PY_LINE).toBeGreaterThanOrEqual(0.8 + 0.21)  // Arial's descent
  })
  it('countRows reports wrapped rows at scale 1', () => {
    expect(countRows(L('我必不致缺乏'), night)).toBe(1)
    expect(countRows(L('他使我躺卧在青草地上领我在可安歇的水边'), night)).toBeGreaterThanOrEqual(2)
  })
})

describe('a line too long to fit at all', () => {
  const long = L('一二三四五六七八九十'.repeat(8) + '一二')

  it('shrinks below scale 1, down to MIN_SCALE at worst, until the block fits', () => {
    expect([...long.zh]).toHaveLength(82)
    const lay = layoutSlide([long], night)
    expect(lay.scale).toBeLessThan(1)
    expect(lay.scale).toBeGreaterThanOrEqual(MIN_SCALE)
    expect(lay.blockHeightPt).toBeLessThanOrEqual(329)
  })

  it('lineNeedsBreak flags it and leaves a normal line alone', () => {
    expect(lineNeedsBreak(long, night)).toBe(true)
    expect(lineNeedsBreak(L('一二三四五六七八九十'), night)).toBe(false)
  })
})

describe('rows with no Chinese', () => {
  it('leave out the pinyin row, and the rows stack without overlapping', () => {
    const lay = layoutSlide([L('奇异恩典'), L('Amazing grace how sweet the sound'), L('That saved a wretch like me')], night)
    const [zh, en1, en2] = lay.rows
    expect(zh!.heightPt).toBeCloseTo(lay.rowHeightPt, 5)
    expect(en1!.heightPt).toBeCloseTo(bareRowHeightPt(lay.zhPt), 5)
    expect(en1!.heightPt).toBeLessThan(lay.rowHeightPt)
    expect(en1!.topPt).toBeCloseTo(zh!.topPt! + zh!.heightPt! + lay.rowGapPt, 5)
    expect(en2!.topPt).toBeCloseTo(en1!.topPt! + en1!.heightPt! + lay.rowGapPt, 5)
    const last = lay.rows.at(-1)!
    expect(last.topPt! + last.heightPt! - lay.rows[0]!.topPt!).toBeCloseTo(lay.blockHeightPt, 5)
  })
  it('an all-English slide is shorter than the same number of Chinese rows', () => {
    const en = layoutSlide([L('Amazing grace'), L('how sweet')], night)
    const zh = layoutSlide([L('奇异恩典'), L('何等甘甜')], night)
    expect(en.rows).toHaveLength(2)
    expect(en.blockHeightPt / en.scale).toBeLessThan(zh.blockHeightPt / zh.scale)
  })
})

describe('English subtitle at the bottom', () => {
  const footerTop = SLIDE_H_PT - FOOTER.bottomPt - FOOTER.heightPt
  const gloss = (zh: string, en: string) => ({ ...L(zh), en })
  const rowBottom = (lay: ReturnType<typeof layoutSlide>) => {
    const last = lay.rows.at(-1)!
    return last.topPt! + last.heightPt!
  }

  it('a blank translation changes nothing', () => {
    const plain = layoutSlide([L('耶和华是我的牧者'), L('我必不至缺乏')], night)
    const blank = layoutSlide([
      { ...L('耶和华是我的牧者'), en: '' },
      { ...L('我必不至缺乏'), en: '   ' },
    ], night)
    expect(blank).toEqual(plain)
    expect(plain.subtitle).toBeUndefined()
  })

  it('keeps pinyin on the characters and stacks every gloss in one block above the song title', () => {
    const zh = L('耶和华是我的牧者')
    const lay = layoutSlide([
      gloss('耶和华是我的牧者', 'The Lord is my shepherd'),
      gloss('我必不致缺乏', 'I lack nothing'),
    ], night)
    const [first, second] = lay.rows
    expect(first!.cells).toEqual(wrapLine(zh, lay.zhPt, lay.pyPt)[0]!.cells)
    expect(first!.cells.every((cell) => cell.py)).toBe(true)
    expect(second!.topPt!).toBeCloseTo(first!.topPt! + first!.heightPt! + lay.rowGapPt, 5)
    expect(lay.subtitle?.lines).toEqual(['The Lord is my shepherd', 'I lack nothing'])
    expect(lay.subtitle!.topPt).toBeGreaterThan(rowBottom(lay))
    expect(lay.subtitle!.topPt + lay.subtitle!.heightPt).toBeLessThanOrEqual(footerTop)
    expect(rowBottom(lay)).toBeLessThanOrEqual(CONTENT_BOTTOM_PT)
  })

  it('wraps a long gloss inside the content width without running into the Chinese', () => {
    const text = 'He makes me lie down in green pastures and he leads me beside quiet waters and he refreshes my soul'
    const lay = layoutSlide([gloss('他使我躺卧在青草地上', text)], night)
    const sub = lay.subtitle!
    expect(sub.lines.length).toBeGreaterThan(1)
    expect(sub.lines.join(' ')).toBe(text)
    for (const line of sub.lines) expect(measureLatinPt(line, sub.pt)).toBeLessThanOrEqual(CONTENT_W_PT)
    expect(sub.topPt).toBeGreaterThan(rowBottom(lay))
    expect(sub.topPt + sub.heightPt).toBeLessThanOrEqual(footerTop)
  })

  it('fits four glossed lines without the Chinese, the subtitle, or the corner title overlapping', () => {
    const lay = layoutSlide(['一', '二', '三', '四'].map((zh, i) => gloss(zh, `line ${i + 1} of the subtitle`)), night)
    const sub = lay.subtitle!
    expect(sub.lines).toHaveLength(4)
    expect(lay.rows).toHaveLength(4)
    expect(lay.rows.every((row) => !('en' in row))).toBe(true)
    expect(sub.topPt).toBeGreaterThanOrEqual(rowBottom(lay))
    expect(sub.topPt + sub.heightPt).toBeLessThanOrEqual(footerTop)
    expect(lay.rows[0]!.topPt!).toBeGreaterThanOrEqual(CONTENT_TOP_PT)
    expect(lay.scale).toBeGreaterThanOrEqual(MIN_SCALE)
  })

  it('wrapEnglish breaks on spaces', () => {
    const lines = wrapEnglish('He makes me lie down in green pastures', 28, 180)
    expect(lines.length).toBeGreaterThan(1)
    expect(lines.join(' ')).toBe('He makes me lie down in green pastures')
    expect(layoutSubtitle(['  ', ''])).toBeNull()
  })
})
