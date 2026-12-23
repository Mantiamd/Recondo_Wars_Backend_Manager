import { describe, expect, it, vi } from 'vitest'

// The reply the stand-in SDK hands back, set per test.
let reply: unknown
vi.mock('@anthropic-ai/sdk', () => {
  class Anthropic {
    beta = { messages: { stream: () => ({ finalMessage: async () => reply }) } }
    messages = { stream: () => ({ finalMessage: async () => reply }) }
  }
  return { default: Anthropic }
})

const { anthropicProvider, lastFallback } = await import('../src/main/ai/provider')

const usage = { input_tokens: 10, output_tokens: 5, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 }
const call = { apiKey: 'k', model: 'claude-opus-5-5', effort: 'medium' as const, request: { job: 'writeOpord', system: 's', user: 'u', schema: {} } }

describe('a server-side fallback in a reply (2026-11-26: two orders glued from two models)', () => {
  it('finds the last switch point', () => {
    expect(lastFallback([{ type: 'text' }, { type: 'fallback' }, { type: 'text' }])).toBe(1)
    expect(lastFallback([{ type: 'text' }])).toBe(-1)
  })

  it('refuses a switch partway through an answer instead of joining the two', async () => {
    reply = {
      model: 'claude-opus-4-8',
      stop_reason: 'end_turn',
      usage,
      content: [
        { type: 'text', text: '{"title":"PATROL LEADER\'S ORDER","situation":"a. Enemy' },
        { type: 'fallback', from: { model: 'claude-opus-5-5' }, to: { model: 'claude-opus-4-8' } },
        { type: 'text', text: '{"title":"","situation":""}' }
      ]
    }
    const answer = await anthropicProvider.run(call as never)
    expect(answer.problem).toMatch(/declined partway/)
    expect(answer.text).toBe('{"title":"","situation":""}')
  })

  it('takes a fallback that ran before any output as the answer', async () => {
    reply = {
      model: 'claude-opus-4-8',
      stop_reason: 'end_turn',
      usage,
      content: [{ type: 'fallback', from: { model: 'claude-opus-5-5' }, to: { model: 'claude-opus-4-8' } }, { type: 'text', text: '{"title":"Order"}' }]
    }
    const answer = await anthropicProvider.run(call as never)
    expect(answer.problem).toBeUndefined()
    expect(answer.text).toBe('{"title":"Order"}')
  })

  it('takes nothing from an answer that never fitted its form, or was cut off', async () => {
    const stopped = (stop_reason: string) => ({ model: 'claude-opus-5-6', stop_reason, usage, content: [{ type: 'text', text: '{"title":"Ord' }] })
    const withTools = { ...call, request: { ...call.request, tools: [{ name: 'look', description: 'd', schema: {} }] } }
    for (const asked of [call, withTools]) {
      reply = stopped('schema_enforcement_failed')
      expect((await anthropicProvider.run(asked as never)).problem).toMatch(/did not fit the form/)
      reply = stopped('model_context_window_exceeded')
      expect((await anthropicProvider.run(asked as never)).problem).toMatch(/cut off/)
    }
  })

  it('leaves a reply with no switch as it was', async () => {
    reply = { model: 'claude-opus-5-5', stop_reason: 'end_turn', usage, content: [{ type: 'text', text: '{"a":' }, { type: 'text', text: '1}' }] }
    expect((await anthropicProvider.run(call as never)).text).toBe('{"a":1}')
  })
})
