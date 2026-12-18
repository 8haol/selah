'use client'
import { useState } from 'react'
import { annotateLine, getTheme, lineNeedsBreak, type SectionType } from '@selah/slide-engine'
import { GhostChip, cx } from '@/core/ui'
import { BLOCK_TYPES, bilingualPaste, blockIds, blockLines, fillEnglish, newBlock, type LyricBlock } from '../blocks'
import { applyGlosses, lineNeedsGloss, pairSectionGlosses, type GlossMode } from '../translate'
import { typeName } from '../section-name'
import { Button } from './ui'

const THEME = getTheme('night')

/**
 * The song's lyrics as a stack of blocks — one card per Verse, Chorus, Bridge.
 * Each card picks its kind; the number (Verse 1, Verse 2) follows from order.
 * Adding and removing blocks goes through `onAdd` / `onRemove` so the caller
 * can keep its singing order in step.
 */
export function LyricBlocksEditor({
  blocks, onChange, onAdd, onRemove, title,
}: {
  blocks: LyricBlock[]
  onChange: (blocks: LyricBlock[]) => void
  onAdd: (block: LyricBlock) => void
  onRemove: (key: string) => void
  /** Song name, sent with the translation so scripture and titles read naturally. */
  title?: string
}) {
  const ids = blockIds(blocks)
  const [translating, setTranslating] = useState(false)
  const [translateError, setTranslateError] = useState<string | null>(null)
  const [translateNote, setTranslateNote] = useState<string | null>(null)
  const hasLyrics = blocks.some((b) => blockLines(b).some(lineNeedsGloss))
  const hasEnglish = blocks.some((b) => (b.english ?? '').trim())
  const patch = (key: string, p: Partial<LyricBlock>) => onChange(blocks.map((b) => (b.key === key ? { ...b, ...p } : b)))

  const translate = async (mode: GlossMode) => {
    const sections = blocks
      .map((b, i) => ({ id: ids[i]!, lines: blockLines(b) }))
      .filter((s) => s.lines.some(lineNeedsGloss))
    if (sections.length === 0) return
    setTranslating(true)
    setTranslateError(null)
    setTranslateNote(null)
    try {
      const res = await fetch('/api/worship/translate', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ title: title?.trim() || undefined, sections }),
      })
      const body = (await res.json().catch(() => null)) as { ok: true; result: { sections: Array<{ id: string; lines: string[] }> } } | { ok: false; message: string } | null
      if (!body || !body.ok) { setTranslateError(body?.message ?? '翻译失败，请稍后再试'); return }
      const applied = applyGlosses(blocks, pairSectionGlosses(sections, body.result.sections), mode)
      onChange(applied.blocks)
      if (applied.filled === 0 && applied.kept > 0) setTranslateNote('英文都在了。要覆盖的话用「重新翻译」，保存前仍可改。')
      else if (mode === 'fill' && applied.kept > 0) setTranslateNote('已补上还没有英文的句子，原来写好的没动。')
      else setTranslateNote('翻译好了，保存前可以再改。')
    } catch {
      setTranslateError('网络暂时不可用，请稍后再试')
    } finally {
      setTranslating(false)
    }
  }
  const move = (i: number, d: -1 | 1) => {
    const next = [...blocks]
    const [b] = next.splice(i, 1)
    next.splice(i + d, 0, b!)
    onChange(next)
  }

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <Button size="sm" loading={translating} disabled={!hasLyrics} onClick={() => void translate('fill')}>
          {translating ? '翻译中…' : 'AI 翻译'}
        </Button>
        {hasEnglish && (
          <button
            type="button"
            disabled={translating}
            onClick={() => { if (window.confirm('重新翻译会覆盖已有的英文，保存前仍可修改。继续？')) void translate('replace') }}
            className="text-[13px] text-ink-4 hover:text-ink disabled:opacity-40"
          >
            重新翻译
          </button>
        )}
        {translateNote && <span className="text-[12.5px] text-ink-5">{translateNote}</span>}
        {translateError && <span className="text-[12.5px] text-accent-deep">{translateError}</span>}
      </div>
      {blocks.map((b, i) => {
        const lines = blockLines(b)
        const long = lines.filter((zh) => lineNeedsBreak({ zh, pinyin: annotateLine(zh) }, THEME))
        const enN = (b.english ?? '').split('\n').filter((l) => l.trim()).length
        const mismatch = lines.length > 0 && enN > 0 && lines.length !== enN
        return (
          <div key={b.key} className="flex flex-col gap-2 rounded-xl bg-surface-3 px-4 pb-3 pt-3">
            <div className="flex items-center gap-2">
              <label className="relative">
                <span className="sr-only">段落类型</span>
                <select
                  value={b.type}
                  onChange={(e) => patch(b.key, { type: e.target.value as SectionType })}
                  className="appearance-none rounded-full bg-ink py-1 pl-3 pr-7 text-[13px] font-semibold text-white outline-0"
                >
                  {BLOCK_TYPES.map((t) => <option key={t.type} value={t.type}>{t.label}</option>)}
                </select>
                <span className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-[10px] text-white/80">▾</span>
              </label>
              {/* the number follows from order: a lone verse has none */}
              <span className="font-mono text-[13px] font-semibold text-ink-3">{ids[i]!.replace(/^\D+/, '')}</span>
              <span className="ml-auto whitespace-nowrap text-xs text-ink-5">{lines.length > 0 ? `${lines.length} 行` : '还没有歌词'}</span>
              <button type="button" aria-label="上移" disabled={i === 0} onClick={() => move(i, -1)} className="px-1 text-ink-5 hover:text-ink disabled:opacity-30">↑</button>
              <button type="button" aria-label="下移" disabled={i === blocks.length - 1} onClick={() => move(i, 1)} className="px-1 text-ink-5 hover:text-ink disabled:opacity-30">↓</button>
              <button
                type="button"
                aria-label={`删除 ${typeName(ids[i]!)}`}
                onClick={() => { if (lines.length === 0 || window.confirm(`删除 ${typeName(ids[i]!)}？这一段的歌词会一起删掉。`)) onRemove(b.key) }}
                className="px-1 text-base leading-none text-ink-6 hover:text-ink"
              >
                ×
              </button>
            </div>
            <textarea
              value={b.text}
              onChange={(e) => patch(b.key, { text: e.target.value })}
              onPaste={(e) => {
                const parsed = bilingualPaste(e.clipboardData.getData('text'))
                if (!parsed) return
                e.preventDefault()
                const el = e.currentTarget
                const all = (el.selectionStart === 0 && el.selectionEnd === el.value.length) || !el.value.trim()
                if (all) { patch(b.key, { text: parsed.zh, english: parsed.english }); return }
                const text = el.value.slice(0, el.selectionStart) + parsed.zh + el.value.slice(el.selectionEnd)
                patch(b.key, { text, english: fillEnglish(b.english, parsed.english) })
              }}
              rows={Math.max(2, b.text.split('\n').length)}
              placeholder="在这里输入歌词，一行一句"
              aria-label={`${typeName(ids[i]!)} 歌词`}
              className="resize-none border-0 bg-transparent p-0 text-[15px] leading-[1.85] text-ink-2 outline-0 placeholder:text-ink-6"
            />
            <div className="mt-0.5 border-t border-line pt-1.5">
              <div className="text-[11px] text-ink-5">英文 · 一行对应一句</div>
              <textarea
                value={b.english ?? ''}
                onChange={(e) => patch(b.key, { english: e.target.value })}
                rows={Math.max(1, (b.english ?? '').split('\n').length)}
                placeholder="英文翻译（可选），一行对应上面的一句中文"
                aria-label={`${typeName(ids[i]!)} 英文`}
                className="mt-0.5 w-full resize-none border-0 bg-transparent p-0 text-[13px] leading-[1.7] text-ink-4 outline-0 placeholder:text-ink-6"
              />
              {mismatch && (
                <p className="text-[11px] leading-5 text-ink-5">英文 {enN} 行，中文 {lines.length} 行。对得上的显示在同一句下面，多出来的先空着。</p>
              )}
            </div>
            {long.length > 0 && (
              <p className={cx('rounded-md bg-accent-soft px-2.5 py-1.5 text-xs leading-5 text-accent-deep')}>
                这行太长，投影时会缩小，建议断成两行：{long[0]!.slice(0, 14)}{long[0]!.length > 14 ? '…' : ''}
              </p>
            )}
          </div>
        )
      })}

      <div className="flex flex-wrap items-center gap-1.5 rounded-xl border border-dashed border-line-strong px-3.5 py-3 text-[13px]">
        <span className="mr-1 text-ink-5">新建段落</span>
        {BLOCK_TYPES.slice(0, 5).map((t) => (
          <GhostChip key={t.type} onClick={() => onAdd(newBlock(t.type))}>+ {t.label}</GhostChip>
        ))}
      </div>
    </div>
  )
}
