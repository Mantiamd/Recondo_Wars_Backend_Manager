import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterEach, describe, expect, it } from 'vitest'
import { PROVIDERS, type AiCall } from '../src/main/ai/provider'
import { estimateCost } from '../src/shared/aiJobs'
import { aiHarness } from './aiHarness'

// A call that breaks off partway has been billed for what it used, so it counts against the spending limit. A server on
// this computer stands in for Anthropic: nothing here reaches the service.

const event = (type: string, data: object) => `event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`
const starts = (input: number) =>
  event('message_start', { message: { id: 'msg_1', type: 'message', role: 'assistant', model: 'claude-opus-5-5', content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: input, output_tokens: 1, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 } } })
const asksForTool = (input: number, output: number) =>
  starts(input) +
  event('content_block_start', { index: 0, content_block: { type: 'tool_use', id: 'toolu_1', name: 'look', input: {} } }) +
  event('content_block_delta', { index: 0, delta: { type: 'input_json_delta', partial_json: '{}' } }) +
  event('content_block_stop', { index: 0 }) +
  event('message_delta', { delta: { stop_reason: 'tool_use', stop_sequence: null }, usage: { output_tokens: output } }) +
  event('message_stop', {})

let server: Server | undefined
const before = process.env.ANTHROPIC_BASE_URL
afterEach(() => {
  server?.close()
  server = undefined
  if (before === undefined) delete process.env.ANTHROPIC_BASE_URL
  else process.env.ANTHROPIC_BASE_URL = before
})

// Answers each call in turn: `cut` drops the line once the words are out, `status` refuses the call.
async function answers(replies: { text?: string; cut?: boolean; status?: number }[]): Promise<void> {
  let n = 0
  server = createServer((request, response) => {
    request.resume()
    request.on('end', () => {
      const reply = replies[Math.min(n++, replies.length - 1)]!
      if (reply.status) {
        response.writeHead(reply.status, { 'content-type': 'application/json' })
        return response.end(JSON.stringify({ type: 'error', error: { type: 'invalid_request_error', message: 'no' } }))
      }
      response.writeHead(200, { 'content-type': 'text/event-stream' })
      response.write(reply.text!, () => (reply.cut ? setTimeout(() => response.destroy(), 50) : response.end()))
    })
  })
  await new Promise<void>((done) => server!.listen(0, '127.0.0.1', done))
  process.env.ANTHROPIC_BASE_URL = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
}

const call = (tools: boolean): AiCall => ({
  apiKey: 'sk-ant-test-0000000000000000',
  model: 'claude-opus-5-5',
  effort: 'low',
  request: { job: 'draftMission', system: 's', user: 'u', schema: { type: 'object' }, ...(tools ? { tools: [{ name: 'look', description: 'd', schema: { type: 'object' } }] } : {}) } as AiCall['request'],
  runTool: () => 'a hill'
})
const run = (tools = true) => PROVIDERS.anthropic.run(call(tools))

describe('an AI call that breaks off', () => {
  it('counts every round it had finished, and what the last had read', async () => {
    await answers([{ text: asksForTool(1000, 200) }, { text: starts(3000), cut: true }])
    const reply = await run()
    expect(reply.problem).toBeTruthy()
    expect(reply.usage).toEqual({ inputTokens: 4000, outputTokens: 201, cacheReadTokens: 0, cacheWriteTokens: 0 })
    expect(reply.toolCalls).toHaveLength(1)
  })

  it('counts the finished rounds when the next is refused', async () => {
    await answers([{ text: asksForTool(1000, 200) }, { status: 400 }])
    expect(await run()).toMatchObject({ problem: expect.stringContaining('400'), usage: { inputTokens: 1000, outputTokens: 200 } })
  })

  it('counts what a job with no lookups had read', async () => {
    await answers([{ text: starts(5000), cut: true }])
    expect(await run(false)).toMatchObject({ problem: expect.any(String), usage: { inputTokens: 5000 } })
  })

  it('is an error, with nothing to count, when it never began', async () => {
    await answers([{ status: 400 }])
    await expect(run()).rejects.toThrow()
    await expect(run(false)).rejects.toThrow()
  })

  it('goes against the spending limit', async () => {
    const h = await aiHarness()
    try {
      const c = h.campaign({})
      const usage = { inputTokens: 200_000, outputTokens: 10_000, cacheReadTokens: 0, cacheWriteTokens: 0 }
      c.provider.run = async () => ({ text: '', model: 'claude-opus-5-5', usage, refused: false, toolCalls: [], problem: 'Could not reach Anthropic.' })
      expect(await c.service.draftMission(c.id)).toMatchObject({ ok: false, message: expect.stringContaining('It cost about $1.00') })
      const { runs } = c.service.view(c.id)!
      expect(runs[0]).toMatchObject({ status: 'failed', cost: estimateCost('claude-opus-5-5', usage) })
    } finally {
      // The files are let go of once the work under way has ended.
      await Promise.resolve()
      h.dispose()
    }
  })
})
