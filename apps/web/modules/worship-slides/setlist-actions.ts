'use server'

import { and, asc, desc, eq, gte, inArray, isNull, or, sql, type SQLWrapper } from 'drizzle-orm'
import { nanoid } from 'nanoid'
import { z } from 'zod'
import { cache } from 'react'
import { getDb } from '@/db/client'
import { orgModules, wsDecks, wsSongs, wsSetlists, wsSetlistItems, SETLIST_DEFAULTS, type SetlistKind, type SetlistSettings } from '@/db/schema'
import { getCurrentContext } from '@/core/context'
import { rowToSong } from './song-row'
import { setlistDeck } from './setlist-settings'
import { churchToday, nextSunday } from './service-date'
import { BUILTIN_THEMES, parseFlow, pruneFlow, type DeckEdits, type SlideDeck, type Song } from '@selah/slide-engine'
import type { ActionResult } from './actions'

const MODULE_ID = 'worship-slides'
const FALLBACK_THEME = BUILTIN_THEMES[0]!.id
const themeIds = new Set(BUILTIN_THEMES.map((t) => t.id))

/* ---------------------------------------------------------------- shapes */

export interface SetlistSongView {
  itemId: string
  song: Song
  /** The flow this setlist uses, as tokens. Empty falls back to the song's own. */
  flow: string[]
  themeId: string
}

export interface SetlistView {
  id: string
  kind: SetlistKind
  title: string
  serviceDate: string | null
  settings: SetlistSettings
  songs: SetlistSongView[]
}

/* --------------------------------------------------------------- helpers */

/** Server actions never throw at the caller — see the note in actions.ts. */
function failure(e: unknown): { ok: false; message: string } {
  if (e instanceof z.ZodError) return { ok: false, message: e.issues[0]?.message ?? '输入有误，请检查后再试' }
  console.error(e)
  return { ok: false, message: '保存失败，请稍后再试' }
}

const safeTheme = (id: string | null | undefined, fallback: string) => (id && themeIds.has(id) ? id : fallback)

/** The Sunday the dashboard counts down to when no setlist exists yet. */
export async function nextServiceDate(): Promise<string> {
  return nextSunday()
}

export async function defaultServiceTitle(date = nextSunday()): Promise<string> {
  const [, m, day] = date.split('-')
  return `${Number(m)} 月 ${Number(day)} 日 主日敬拜`
}

/* ------------------------------------------------------------ org settings */

// The shell layout and the page under it both ask for this on every request;
// `cache` makes that one query instead of two.
const loadDefaultThemeId = cache(async (): Promise<string> => {
  const { orgId } = await getCurrentContext()
  const db = await getDb()
  const rows = await db.select().from(orgModules).where(and(eq(orgModules.orgId, orgId), eq(orgModules.moduleId, MODULE_ID))).limit(1)
  return safeTheme(rows[0]?.settings?.defaultThemeId as string | undefined, FALLBACK_THEME)
})

export async function getDefaultThemeId(): Promise<string> {
  return loadDefaultThemeId()
}

export async function setDefaultThemeId(themeId: string): Promise<ActionResult> {
  try {
    if (!themeIds.has(themeId)) return { ok: false, message: '未知主题' }
    const { orgId } = await getCurrentContext()
    const db = await getDb()
    await db
      .update(orgModules)
      .set({ settings: sql`${orgModules.settings} || ${JSON.stringify({ defaultThemeId: themeId })}::jsonb` })
      .where(and(eq(orgModules.orgId, orgId), eq(orgModules.moduleId, MODULE_ID)))
    return { ok: true }
  } catch (e) { return failure(e) }
}

/* --------------------------------------------------------------- reading */

type SetlistRow = typeof wsSetlists.$inferSelect
type ItemWithSong = { item: typeof wsSetlistItems.$inferSelect; song: typeof wsSongs.$inferSelect | null }

/**
 * Each query is its own HTTPS round trip to Neon, so the reads below are
 * issued together rather than one after another: the setlist row, its items
 * joined to their songs, and the default theme all go out at once.
 */
async function itemsWithSongs(setlistIds: string[] | SQLWrapper): Promise<ItemWithSong[]> {
  const db = await getDb()
  return db
    .select({ item: wsSetlistItems, song: wsSongs })
    .from(wsSetlistItems)
    .leftJoin(wsSongs, eq(wsSongs.id, wsSetlistItems.songId))
    .where(inArray(wsSetlistItems.setlistId, setlistIds))
    .orderBy(asc(wsSetlistItems.position))
}

function toView(row: SetlistRow, items: ItemWithSong[], defaultThemeId: string): SetlistView {
  return {
    id: row.id,
    kind: row.kind,
    title: row.title,
    serviceDate: row.serviceDate,
    settings: { ...SETLIST_DEFAULTS, ...row.settings },
    // a song deleted out from under the setlist drops the item rather than the page
    songs: items.flatMap(({ item: i, song: s }) => {
      if (!s || i.setlistId !== row.id) return []
      const song = rowToSong(s)
      return [{
        itemId: i.id,
        song,
        flow: pruneFlow(song, parseFlow(i.flow || song.defaultFlow || song.sections.map((x) => x.id).join(' '))),
        themeId: safeTheme(i.themeId, defaultThemeId),
      }]
    }),
  }
}

export async function getSetlist(id: string): Promise<SetlistView | null> {
  const { orgId } = await getCurrentContext()
  const db = await getDb()
  const [rows, items, defaultThemeId] = await Promise.all([
    db.select().from(wsSetlists).where(and(eq(wsSetlists.id, id), eq(wsSetlists.orgId, orgId))).limit(1),
    itemsWithSongs([id]),
    loadDefaultThemeId(),
  ])
  return rows[0] ? toView(rows[0], items, defaultThemeId) : null
}

/**
 * The setlist the sidebar calls 本周 — the most recently touched service whose
 * Sunday has not passed yet. Drafts never count. From Monday on, last week's
 * service steps aside (its exported decks stay under 最近的敬拜) and 开始创建
 * starts one for the coming Sunday.
 */
const loadCurrentSetlist = cache(async (): Promise<SetlistView | null> => {
  const { orgId } = await getCurrentContext()
  const db = await getDb()
  const services = and(
    eq(wsSetlists.orgId, orgId),
    eq(wsSetlists.kind, 'service'),
    or(isNull(wsSetlists.serviceDate), gte(wsSetlists.serviceDate, churchToday())),
  )
  const latest = () =>
    db.select({ id: wsSetlists.id }).from(wsSetlists).where(services).orderBy(desc(wsSetlists.updatedAt)).limit(1)
  const [rows, items, defaultThemeId] = await Promise.all([
    db.select().from(wsSetlists).where(services).orderBy(desc(wsSetlists.updatedAt)).limit(1),
    itemsWithSongs(latest()),
    loadDefaultThemeId(),
  ])
  return rows[0] ? toView(rows[0], items, defaultThemeId) : null
})

export async function getCurrentSetlist(): Promise<SetlistView | null> {
  return loadCurrentSetlist()
}

export interface DraftSummary {
  id: string
  title: string
  count: number
}

/** 最近制作 in the sidebar: drafts, most recently touched first, with their song counts. */
const loadDrafts = cache(async (limit: number): Promise<DraftSummary[]> => {
  const { orgId } = await getCurrentContext()
  const db = await getDb()
  return db
    .select({
      id: wsSetlists.id,
      title: wsSetlists.title,
      count: sql<number>`count(${wsSetlistItems.id})::int`,
    })
    .from(wsSetlists)
    .leftJoin(wsSetlistItems, eq(wsSetlistItems.setlistId, wsSetlists.id))
    .where(and(eq(wsSetlists.orgId, orgId), eq(wsSetlists.kind, 'draft')))
    .groupBy(wsSetlists.id)
    .orderBy(desc(wsSetlists.updatedAt))
    .limit(limit)
})

export async function listDrafts(limit = 8): Promise<DraftSummary[]> {
  return loadDrafts(limit)
}

/* --------------------------------------------------------------- writing */

async function touch(setlistId: string) {
  const db = await getDb()
  await db.update(wsSetlists).set({ updatedAt: new Date() }).where(eq(wsSetlists.id, setlistId))
}

/** Returns the setlist to edit: the current one, or a fresh one for next Sunday. */
export async function startSetlist(): Promise<ActionResult<{ id: string }>> {
  try {
    const existing = await getCurrentSetlist()
    if (existing) return { ok: true, id: existing.id }
    const { orgId } = await getCurrentContext()
    const db = await getDb()
    const id = `set_${nanoid(10)}`
    const date = nextSunday()
    await db.insert(wsSetlists).values({ id, orgId, serviceDate: date, title: await defaultServiceTitle(date) })
    return { ok: true, id }
  } catch (e) { return failure(e) }
}

const DRAFT_TITLE = '未命名制作'

/** 新建制作 — a deck that has nothing to do with Sunday. */
export async function createDraft(): Promise<ActionResult<{ id: string }>> {
  try {
    const { orgId } = await getCurrentContext()
    const db = await getDb()
    const id = `set_${nanoid(10)}`
    await db.insert(wsSetlists).values({ id, orgId, kind: 'draft', title: DRAFT_TITLE })
    return { ok: true, id }
  } catch (e) { return failure(e) }
}

const titleSchema = z.string().trim().min(1, '名字不能为空').max(60, '名字太长了')

export async function renameSetlist(setlistId: string, title: string): Promise<ActionResult> {
  try {
    const name = titleSchema.parse(title)
    const { orgId } = await getCurrentContext()
    const db = await getDb()
    await db
      .update(wsSetlists)
      .set({ title: name, updatedAt: new Date() })
      .where(and(eq(wsSetlists.id, setlistId), eq(wsSetlists.orgId, orgId)))
    return { ok: true }
  } catch (e) { return failure(e) }
}

/**
 * 设为本周主日: a draft becomes the coming Sunday's service, songs, flows,
 * themes and 总览 edits included. An empty 本周 makes way for it; one that
 * already has songs is never hidden behind it.
 */
export async function promoteDraft(setlistId: string): Promise<ActionResult> {
  try {
    const { orgId } = await getCurrentContext()
    const db = await getDb()
    const rows = await db
      .select()
      .from(wsSetlists)
      .where(and(eq(wsSetlists.id, setlistId), eq(wsSetlists.orgId, orgId), eq(wsSetlists.kind, 'draft')))
      .limit(1)
    const draft = rows[0]
    if (!draft) return { ok: false, message: '只有制作可以设为本周主日' }

    const current = await getCurrentSetlist()
    if (current && current.songs.length > 0) {
      return { ok: false, message: `本周已经有「${current.title}」了，先打开它把歌删掉，或者把歌加到它里面` }
    }
    if (current) {
      await db.update(wsDecks).set({ setlistId: null }).where(eq(wsDecks.setlistId, current.id))
      await db.delete(wsSetlistItems).where(eq(wsSetlistItems.setlistId, current.id))
      await db.delete(wsSetlists).where(eq(wsSetlists.id, current.id))
    }

    const date = nextSunday()
    const title = draft.title === DRAFT_TITLE ? await defaultServiceTitle(date) : draft.title
    await db
      .update(wsSetlists)
      .set({ kind: 'service', serviceDate: date, title, updatedAt: new Date() })
      .where(eq(wsSetlists.id, setlistId))
    return { ok: true }
  } catch (e) { return failure(e) }
}

/** Only drafts can go. Decks it exported stay under 最近的敬拜, just unlinked. */
export async function deleteDraft(setlistId: string): Promise<ActionResult> {
  try {
    const { orgId } = await getCurrentContext()
    const db = await getDb()
    const owns = await db
      .select({ id: wsSetlists.id })
      .from(wsSetlists)
      .where(and(eq(wsSetlists.id, setlistId), eq(wsSetlists.orgId, orgId), eq(wsSetlists.kind, 'draft')))
      .limit(1)
    if (!owns[0]) return { ok: false, message: '只能删除自己新建的制作' }
    await db.update(wsDecks).set({ setlistId: null }).where(eq(wsDecks.setlistId, setlistId))
    await db.delete(wsSetlistItems).where(eq(wsSetlistItems.setlistId, setlistId))
    await db.delete(wsSetlists).where(eq(wsSetlists.id, setlistId))
    return { ok: true }
  } catch (e) { return failure(e) }
}

export async function addSongToSetlist(setlistId: string, songId: string): Promise<ActionResult<{ itemId: string }>> {
  try {
    const { orgId } = await getCurrentContext()
    const db = await getDb()
    const owns = await db.select({ id: wsSetlists.id }).from(wsSetlists).where(and(eq(wsSetlists.id, setlistId), eq(wsSetlists.orgId, orgId))).limit(1)
    if (!owns[0]) return { ok: false, message: '歌单不存在' }

    const already = await db.select({ id: wsSetlistItems.id }).from(wsSetlistItems).where(and(eq(wsSetlistItems.setlistId, setlistId), eq(wsSetlistItems.songId, songId))).limit(1)
    if (already[0]) return { ok: true, itemId: already[0].id }

    const songRows = await db.select().from(wsSongs).where(and(eq(wsSongs.id, songId), eq(wsSongs.orgId, orgId))).limit(1)
    const song = songRows[0]
    if (!song) return { ok: false, message: '歌曲不存在' }

    const count = await db.$count(wsSetlistItems, eq(wsSetlistItems.setlistId, setlistId))
    const itemId = `si_${nanoid(10)}`
    await db.insert(wsSetlistItems).values({
      id: itemId, setlistId, songId, position: count,
      flow: song.defaultFlow || song.sections.map((s) => s.id).join(' '),
      themeId: await getDefaultThemeId(),
    })
    await touch(setlistId)
    return { ok: true, itemId }
  } catch (e) { return failure(e) }
}

export async function removeSetlistItem(setlistId: string, itemId: string): Promise<ActionResult> {
  try {
    const { orgId } = await getCurrentContext()
    const db = await getDb()
    const owns = await db.select({ id: wsSetlists.id }).from(wsSetlists).where(and(eq(wsSetlists.id, setlistId), eq(wsSetlists.orgId, orgId))).limit(1)
    if (!owns[0]) return { ok: false, message: '歌单不存在' }
    await db.delete(wsSetlistItems).where(and(eq(wsSetlistItems.id, itemId), eq(wsSetlistItems.setlistId, setlistId)))
    const rest = await db.select({ id: wsSetlistItems.id }).from(wsSetlistItems).where(eq(wsSetlistItems.setlistId, setlistId)).orderBy(asc(wsSetlistItems.position))
    await Promise.all(rest.map((r, i) => db.update(wsSetlistItems).set({ position: i }).where(eq(wsSetlistItems.id, r.id))))
    await touch(setlistId)
    return { ok: true }
  } catch (e) { return failure(e) }
}

export async function reorderSetlist(setlistId: string, itemIds: string[]): Promise<ActionResult> {
  try {
    const { orgId } = await getCurrentContext()
    const db = await getDb()
    const owns = await db.select({ id: wsSetlists.id }).from(wsSetlists).where(and(eq(wsSetlists.id, setlistId), eq(wsSetlists.orgId, orgId))).limit(1)
    if (!owns[0]) return { ok: false, message: '歌单不存在' }
    await Promise.all(itemIds.map((id, i) =>
      db.update(wsSetlistItems).set({ position: i }).where(and(eq(wsSetlistItems.id, id), eq(wsSetlistItems.setlistId, setlistId))),
    ))
    await touch(setlistId)
    return { ok: true }
  } catch (e) { return failure(e) }
}

const itemPatch = z.object({
  flow: z.string().trim().max(400, 'flow 太长了').optional(),
  themeId: z.string().max(40).optional(),
})

export async function updateSetlistItem(setlistId: string, itemId: string, patch: z.input<typeof itemPatch>): Promise<ActionResult> {
  try {
    const data = itemPatch.parse(patch)
    if (data.themeId && !themeIds.has(data.themeId)) return { ok: false, message: '未知主题' }
    const { orgId } = await getCurrentContext()
    const db = await getDb()
    const owns = await db.select({ id: wsSetlists.id }).from(wsSetlists).where(and(eq(wsSetlists.id, setlistId), eq(wsSetlists.orgId, orgId))).limit(1)
    if (!owns[0]) return { ok: false, message: '歌单不存在' }
    await db.update(wsSetlistItems).set(data).where(and(eq(wsSetlistItems.id, itemId), eq(wsSetlistItems.setlistId, setlistId)))
    await touch(setlistId)
    return { ok: true }
  } catch (e) { return failure(e) }
}

/** 应用到所有歌 — one theme across the whole service. */
export async function setSetlistTheme(setlistId: string, themeId: string): Promise<ActionResult> {
  try {
    if (!themeIds.has(themeId)) return { ok: false, message: '未知主题' }
    const { orgId } = await getCurrentContext()
    const db = await getDb()
    const owns = await db.select({ id: wsSetlists.id }).from(wsSetlists).where(and(eq(wsSetlists.id, setlistId), eq(wsSetlists.orgId, orgId))).limit(1)
    if (!owns[0]) return { ok: false, message: '歌单不存在' }
    await db.update(wsSetlistItems).set({ themeId }).where(eq(wsSetlistItems.setlistId, setlistId))
    await touch(setlistId)
    return { ok: true }
  } catch (e) { return failure(e) }
}

const settingsPatch = z.object({
  linesPerSlide: z.union([z.literal(1), z.literal(2), z.literal(3), z.literal(4)]).optional(),
  bigText: z.boolean().optional(),
  pinyin: z.boolean().optional(),
  english: z.boolean().optional(),
  titleSlides: z.boolean().optional(),
  blankBetween: z.boolean().optional(),
  lineSpacing: z.enum(['tight', 'normal', 'loose']).optional(),
  outline: z.enum(['none', 'thin', 'thick']).optional(),
  anchor: z.enum(['top', 'center']).optional(),
})

export async function updateSetlistSettings(setlistId: string, patch: z.input<typeof settingsPatch>): Promise<ActionResult> {
  try {
    const data = settingsPatch.parse(patch)
    const { orgId } = await getCurrentContext()
    const db = await getDb()
    await db
      .update(wsSetlists)
      .set({ settings: sql`${wsSetlists.settings} || ${JSON.stringify(data)}::jsonb`, updatedAt: new Date() })
      .where(and(eq(wsSetlists.id, setlistId), eq(wsSetlists.orgId, orgId)))
    return { ok: true }
  } catch (e) { return failure(e) }
}

const editLines = z.array(z.string().trim().max(80, '一行太长了')).max(12, '一页最多 12 行').transform((lines) => lines.filter(Boolean))
const slideKey = z.string().max(120)
const editsSchema = z.object({
  removed: z.array(z.object({ key: slideKey, was: z.string().max(2000) })).max(500).optional(),
  rewritten: z.array(z.object({ key: slideKey, was: z.string().max(2000), lines: editLines })).max(500).optional(),
  added: z.array(z.object({ id: z.string().regex(/^[\w-]{1,24}$/), after: slideKey, lines: editLines })).max(100).optional(),
})

/** 总览's changes to this setlist's slides. Replaces whatever was saved before. */
export async function updateSetlistEdits(setlistId: string, edits: DeckEdits): Promise<ActionResult> {
  try {
    const data = editsSchema.parse(edits)
    const { orgId } = await getCurrentContext()
    const db = await getDb()
    await db
      .update(wsSetlists)
      .set({ settings: sql`${wsSetlists.settings} || ${JSON.stringify({ edits: data })}::jsonb`, updatedAt: new Date() })
      .where(and(eq(wsSetlists.id, setlistId), eq(wsSetlists.orgId, orgId)))
    return { ok: true }
  } catch (e) { return failure(e) }
}

/* --------------------------------------------------------------- export */

/**
 * Build the whole service into one deck and keep the record, so it shows up
 * under 最近的敬拜. The bytes are rendered in the browser from the returned
 * deck — the themes' background images never travel through the server.
 */
export async function saveSetlistDeck(setlistId: string): Promise<ActionResult<{ deckId: string; deck: SlideDeck; titles: string[] }>> {
  try {
    const { orgId } = await getCurrentContext()
    const view = await getSetlist(setlistId)
    if (!view) return { ok: false, message: '歌单不存在' }
    if (view.songs.length === 0) return { ok: false, message: '歌单里还没有歌' }

    const deck = setlistDeck(view.songs, view.settings)!

    const db = await getDb()
    const deckId = `deck_${nanoid(10)}`
    const titles = view.songs.map((x) => x.song.title)
    await db.insert(wsDecks).values({
      id: deckId, orgId, setlistId, songId: null, themeId: deck.themeId,
      deck, flows: deck.meta.flows, titles,
    })
    await touch(setlistId)
    return { ok: true, deckId, deck, titles }
  } catch (e) { return failure(e) }
}
