import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('ai', () => ({
  generateText: vi.fn(),
  Output: { object: (spec: unknown) => spec },
}))
vi.mock('@ai-sdk/openai', () => ({
  createOpenAI: () => () => 'mock-model',
}))

import { generateText } from 'ai'
import { POST } from './route'

const psalm = {
  title: '耶和华是我的牧者',
  sections: [{
    id: 'V',
    lines: ['耶和华是我的牧者', '我必不致缺乏', 'Amazing grace', ''],
  }],
}

function call(body: unknown) {
  return POST(new Request('http://localhost/api/worship/translate', {
    method: 'POST',
    body: typeof body === 'string' ? body : JSON.stringify(body),
  }))
}

describe('POST /api/worship/translate', () => {
  const prev = process.env.OPENAI_API_KEY
  afterEach(() => {
    if (prev === undefined) delete process.env.OPENAI_API_KEY
    else process.env.OPENAI_API_KEY = prev
    vi.mocked(generateText).mockReset()
  })

  it('says so when OPENAI_API_KEY is unset, and does not call the model', async () => {
    delete process.env.OPENAI_API_KEY
    const res = await call(psalm)
    expect(res.status).toBe(503)
    const body = await res.json()
    expect(body.ok).toBe(false)
    expect(body.message).toMatch(/OPENAI_API_KEY/)
    expect(generateText).not.toHaveBeenCalled()
  })

  it('rejects a body with no lyrics', async () => {
    process.env.OPENAI_API_KEY = 'test-key'
    const res = await call({ sections: [] })
    expect(res.status).toBe(400)
    expect(generateText).not.toHaveBeenCalled()
  })

  it('returns one gloss per line and blanks English or empty lines', async () => {
    process.env.OPENAI_API_KEY = 'test-key'
    vi.mocked(generateText).mockResolvedValue({
      output: {
        sections: [{
          id: 'V',
          lines: ['The Lord is my shepherd', 'I lack nothing', 'Amazing grace', 'ignored', 'surplus'],
        }],
      },
    } as never)
    const res = await call(psalm)
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.ok).toBe(true)
    expect(body.result.sections).toEqual([{
      id: 'V',
      lines: ['The Lord is my shepherd', 'I lack nothing', '', ''],
    }])
    const prompt = JSON.stringify(vi.mocked(generateText).mock.calls[0]?.[0])
    expect(prompt).toContain('耶和华是我的牧者')
    expect(prompt).toContain('Plain, modern')
    expect(prompt).toContain('thou')
  })

  it('turns a model failure into a short message', async () => {
    process.env.OPENAI_API_KEY = 'test-key'
    vi.mocked(generateText).mockRejectedValue(new Error('429 rate limit'))
    const res = await call(psalm)
    expect(res.status).toBe(502)
    const body = await res.json()
    expect(body.message).toMatch(/等一分钟/)
  })
})
