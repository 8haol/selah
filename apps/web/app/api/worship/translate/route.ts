import { generateText, Output } from 'ai'
import { createOpenAI } from '@ai-sdk/openai'
import { z } from 'zod'
import { pairSectionGlosses } from '@/modules/worship-slides/translate'

// A whole song is one short call. Reasoning stays low: this is wording, not sight-reading.
export const maxDuration = 60

const MODEL = process.env.SELAH_TRANSLATE_MODEL || 'gpt-5.6-sol'
const EFFORT = (process.env.SELAH_TRANSLATE_EFFORT || 'low') as 'low' | 'medium' | 'high'

const requestSchema = z.object({
  title: z.string().trim().max(120).optional(),
  sections: z.array(z.object({
    id: z.string().trim().min(1).max(8),
    lines: z.array(z.string().max(400)).max(60),
  })).min(1).max(40),
})

const resultSchema = z.object({
  sections: z.array(z.object({
    id: z.string().describe('The section id, unchanged'),
    lines: z.array(z.string()).describe('One English gloss per input line, same length and order. Empty string when that line is blank or already English.'),
  })),
})

const PROMPT = `Translate these Chinese Christian worship lyrics into English for a church projection slide.

The English is a small subtitle at the bottom of the slide, so each gloss must be short enough to read at a glance: one breath, not a paragraph.

Voice:
- Plain, modern, natural contemporary English. A child or an international visitor should understand it immediately.
- Use today's words. Do not use archaic King James English.
- Forbidden words and verb forms, even for scripture: thou, thee, thy, thine, ye, yea, hath, doth, maketh, leadeth, restoreth, walketh, and any -eth or -est ending. Write "you", "your", "makes", "leads", "refreshes", "walk".
- 耶和华 is "the Lord". 主 is Lord. 耶稣 is Jesus. 祢 or 你 addressed to God is "you" or "your".
- When the line is scripture, follow a modern translation's wording (NIV is the right register), not the KJV.
- Keep the line's meaning. Do not add words the Chinese does not say, and do not explain the line.

Shape:
- Return every section id unchanged.
- lines[i] translates that section's lines[i]. Same count, same order. Never merge two lines or split one.
- A blank line, or a line with no Chinese characters (it is already English), must be an empty string. Do not copy it.
- No pinyin, no Chinese characters, no quotation marks around the line, no line numbers.`

function friendly(e: unknown): string {
  const text = e instanceof Error ? `${e.message} ${String((e as { responseBody?: unknown }).responseBody ?? '')}` : String(e)
  if (/insufficient_quota|exceeded your current quota|billing/i.test(text)) return 'AI 额度用完了，暂时不能翻译。可以先自己填英文。'
  if (/invalid_api_key|incorrect api key|401/i.test(text)) return 'AI 翻译的密钥无效，请管理员检查 OPENAI_API_KEY。'
  if (/rate.?limit|429/i.test(text)) return '翻译请求太多了，等一分钟再试。'
  return '没能翻译这段歌词，请稍后再试，或先自己填写。'
}

export async function POST(req: Request) {
  const raw = await req.text()
  if (raw.length > 100_000) return Response.json({ ok: false, message: '歌词太长了。' }, { status: 413 })

  let body: unknown = null
  try { body = JSON.parse(raw) } catch { /* reported below */ }
  const parsed = requestSchema.safeParse(body)
  if (!parsed.success) return Response.json({ ok: false, message: '请先写好要翻译的歌词。' }, { status: 400 })

  const sections = parsed.data.sections
    .map((s) => ({ id: s.id, lines: s.lines.map((l) => l.trim()) }))
    .filter((s) => s.lines.some((l) => l.length > 0))
  if (sections.length === 0) return Response.json({ ok: false, message: '没有需要翻译的歌词。' }, { status: 400 })

  const apiKey = process.env.OPENAI_API_KEY
  if (!apiKey) return Response.json({ ok: false, message: 'AI 翻译还没配置好，请管理员设置 OPENAI_API_KEY。' }, { status: 503 })

  try {
    const { output } = await generateText({
      model: createOpenAI({ apiKey })(MODEL),
      output: Output.object({ schema: resultSchema }),
      providerOptions: { openai: { reasoningEffort: EFFORT } },
      messages: [{
        role: 'user',
        content: `${PROMPT}\n\n${JSON.stringify({ title: parsed.data.title?.trim() || undefined, sections })}`,
      }],
    })
    return Response.json({ ok: true, result: { sections: pairSectionGlosses(sections, output.sections) } })
  } catch (e) {
    console.error('translate failed', e)
    return Response.json({ ok: false, message: friendly(e) }, { status: 502 })
  }
}
