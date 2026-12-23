import Anthropic from '@anthropic-ai/sdk'
import type { AiEffort, AiProviderId, AiTestResult } from '../../shared/ai'
import type { AiRequest, AiToolCall, AiUsage } from '../../shared/aiJobs'

// Every AI provider the app can use implements this, so the rest of the app never depends on one vendor.
export interface AiProvider {
  id: AiProviderId
  label: string
  // Checks the key and that the chosen model is available to the account. Must not run anything billable.
  testConnection(apiKey: string, model: string): Promise<AiTestResult>
  // Runs one job and returns the model's answer as text in the shape the request's schema describes. This is
  // billed. Throws when the call fails before anything was used; a refusal, a cut-off answer or a call that broke off
  // partway is returned with what it used, not thrown.
  run(call: AiCall): Promise<AiReply>
}

export interface AiCall {
  apiKey: string
  model: string
  effort: AiEffort
  request: AiRequest
  // Runs one of the request's tools and returns what the model reads back. Needed when the request has tools.
  runTool?: (name: string, input: unknown) => string
}

// The most tool rounds one job may take before it is stopped, so a model that keeps looking cannot run up a bill.
export const MAX_TOOL_ROUNDS = 16

// The ways a reply can stop with nothing in it that may be used, and what the user is told.
const UNUSABLE: Partial<Record<string, string>> = {
  max_tokens: 'The answer was cut off before it finished.',
  model_context_window_exceeded: 'The answer was cut off before it finished.',
  schema_enforcement_failed: 'The model\'s answer did not fit the form it was asked for, so nothing was taken from it. Asking again usually works.'
}

export interface AiReply {
  text: string
  // The model that answered. It differs from the one asked for when a fallback took over.
  model: string
  usage: AiUsage
  // Set when the answer cannot be used: the model declined, or ran out of room.
  problem?: string
  refused: boolean
  // The tool calls it made on the way, in order.
  toolCalls: AiToolCall[]
}

// Turns SDK errors into plain advice. Checked most specific first; billing (402) has no class of its own.
export function describeAnthropicError(error: unknown, model: string): string {
  if (error instanceof Anthropic.AuthenticationError) return 'Anthropic rejected the key. Check it was copied in full, or create a new one at platform.claude.com.'
  if (error instanceof Anthropic.PermissionDeniedError) return 'The key is valid but does not have permission for this. Check the key\'s workspace settings at platform.claude.com.'
  if (error instanceof Anthropic.NotFoundError) return `The key works, but the model ${model} is not available to this account. Choose another model or check your plan.`
  if (error instanceof Anthropic.RateLimitError) return 'The key works, but Anthropic is rate limiting this account right now. Try again in a minute.'
  if (error instanceof Anthropic.APIConnectionError) return 'Could not reach Anthropic. Check the internet connection and any firewall, then try again.'
  if (error instanceof Anthropic.APIError) {
    if (error.status === 402) return 'The key works, but the account has no credit. Add credit at platform.claude.com.'
    return `Anthropic returned an error (${error.status ?? 'no status'}): ${error.message}`
  }
  return `The call to Anthropic failed: ${(error as Error)?.message ?? String(error)}`
}

const noUsage = (): AiUsage => ({ inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 })

// Adds what one message used to a call's running total.
function addUsage(total: AiUsage, used: { input_tokens: number; output_tokens: number; cache_read_input_tokens?: number | null; cache_creation_input_tokens?: number | null }): void {
  total.inputTokens += used.input_tokens
  total.outputTokens += used.output_tokens
  total.cacheReadTokens += used.cache_read_input_tokens ?? 0
  total.cacheWriteTokens += used.cache_creation_input_tokens ?? 0
}

// A call that broke off after Anthropic had begun answering is billed for what it had used, so it comes back as a
// failed reply with that usage rather than as an error, and counts against the spending limit. `cut` is the message
// that was coming in: it holds what was read; of what was written only what Anthropic had counted by then, so the
// real bill can be a little higher. Nothing used, nothing to count: the error is thrown on.
function brokenOff(error: unknown, model: string, usage: AiUsage, cut: { usage: Parameters<typeof addUsage>[1] } | undefined, toolCalls: AiToolCall[]): AiReply {
  if (cut) addUsage(usage, cut.usage)
  if (Object.values(usage).every((n) => n === 0)) throw error
  return { text: '', model, usage, refused: false, toolCalls, problem: describeAnthropicError(error, model) }
}

// A job whose model looks things up as it works. Each round the model either answers or asks for tool results;
// the app runs the tools and sends the results back, until it answers. Every tool is read-only.
async function runWithTools({ apiKey, model, effort, request, runTool }: AiCall): Promise<AiReply> {
  const client = new Anthropic({ apiKey, maxRetries: 2 })
  const tools: Anthropic.Tool[] = request.tools!.map((t) => ({ name: t.name, description: t.description, input_schema: t.schema as Anthropic.Tool.InputSchema, strict: t.strict !== false }))
  const messages: Anthropic.MessageParam[] = [{ role: 'user', content: request.user }]
  const usage = noUsage()
  const toolCalls: AiToolCall[] = []
  let answeredBy = model

  for (let round = 0; ; round++) {
    const stream = client.messages.stream({
      model,
      max_tokens: 32_000,
      // Each round resends everything before it. Caching the conversation so far means the rounds that follow
      // read it back at a tenth of the price instead of paying for it again.
      cache_control: { type: 'ephemeral' },
      system: request.system,
      tools,
      messages,
      output_config: { effort, format: { type: 'json_schema', schema: request.schema } }
    })
    let message: Anthropic.Message
    try {
      message = await stream.finalMessage()
    } catch (error) {
      return brokenOff(error, answeredBy, usage, stream.currentMessage, toolCalls)
    }
    answeredBy = message.model
    addUsage(usage, message.usage)

    const text = message.content.flatMap((block) => (block.type === 'text' ? [block.text] : [])).join('')
    const done = (problem?: string, refused = false): AiReply => ({ text, model: answeredBy, usage, refused, toolCalls, ...(problem ? { problem } : {}) })
    if (message.stop_reason === 'refusal') return done(`The model declined this request${message.stop_details?.explanation ? `: ${message.stop_details.explanation}` : '.'}`, true)
    if (message.stop_reason && UNUSABLE[message.stop_reason]) return done(UNUSABLE[message.stop_reason])
    if (message.stop_reason !== 'tool_use') return done()
    if (round >= MAX_TOOL_ROUNDS) return done(`The model was still looking things up after ${MAX_TOOL_ROUNDS} rounds, so it was stopped.`)

    // The whole reply goes back unchanged, thinking included, followed by every tool result in one message.
    messages.push({ role: 'assistant', content: message.content })
    const results: Anthropic.ToolResultBlockParam[] = []
    for (const block of message.content) {
      if (block.type !== 'tool_use') continue
      let output: string
      try {
        output = runTool ? runTool(block.name, block.input) : 'This tool is not available.'
      } catch (e) {
        output = `The tool failed: ${(e as Error).message}`
      }
      toolCalls.push({ name: block.name, input: block.input, output })
      results.push({ type: 'tool_result', tool_use_id: block.id, content: output })
    }
    messages.push({ role: 'user', content: results })
  }
}

export const anthropicProvider: AiProvider = {
  id: 'anthropic',
  label: 'Anthropic (Claude)',
  async testConnection(apiKey, model) {
    // Looking up the model checks the key, the account's access to that model, and the network, and is not billed.
    const client = new Anthropic({ apiKey, timeout: 15_000, maxRetries: 1 })
    try {
      const info = await client.models.retrieve(model)
      return { ok: true, message: `Connected. ${info.display_name} is available to this key.` }
    } catch (error) {
      return { ok: false, message: describeAnthropicError(error, model) }
    }
  },
  async run(call) {
    if (call.request.tools && call.request.tools.length > 0) return runWithTools(call)
    const { apiKey, model, effort, request } = call
    const client = new Anthropic({ apiKey, maxRetries: 2 })
    // If a safety classifier declines the request, let Anthropic retry it on another model in the same call
    // rather than failing the job. Haiku has no server-side fallback.
    const fallback = model === 'claude-haiku-5-5' ? {} : { betas: ['server-side-fallback-2026-07-01' as const], fallbacks: 'default' as const }
    // Streamed so a long answer cannot hit an HTTP timeout. Thinking is left to the model (adaptive); effort
    // is the control.
    const stream = client.beta.messages.stream({
      model,
      max_tokens: 32_000,
      // No prompt caching: a job runs once per cycle, long after any cache has expired, so a cache write would
      // only add cost.
      system: request.system,
      messages: [{ role: 'user', content: request.user }],
      output_config: { effort, format: { type: 'json_schema', schema: request.schema } },
      ...fallback
    })
    const usage = noUsage()
    let message: Awaited<ReturnType<typeof stream.finalMessage>>
    try {
      message = await stream.finalMessage()
    } catch (error) {
      return brokenOff(error, model, usage, stream.currentMessage, [])
    }
    addUsage(usage, message.usage)
    // A server-side fallback marks each switch with a `fallback` block. Only what follows the last one is the answer
    // that finished; text before it is the declined model's partial (a stream keeps it). Joining both gives broken
    // JSON. A switch partway through an answer is refused outright: the fallback model starts the structured answer
    // again with only the partial text as context, and has twice returned an empty placeholder (2026-11-26).
    const switchAt = lastFallback(message.content)
    const text = message.content.slice(switchAt + 1).flatMap((block) => (block.type === 'text' ? [block.text] : [])).join('')
    const partialBefore = switchAt > 0 && message.content.slice(0, switchAt).some((block) => block.type === 'text' && block.text.trim() !== '')
    if (partialBefore && message.stop_reason !== 'refusal') {
      return { text, model: message.model, usage, refused: false, toolCalls: [], problem: 'The model declined partway through its answer and another model took over, so nothing was taken from it. Asking again usually works.' }
    }
    if (message.stop_reason === 'refusal') {
      const why = message.stop_details?.type === 'refusal' ? message.stop_details.explanation : undefined
      return { text, model: message.model, usage, refused: true, toolCalls: [], problem: `The model declined this request${why ? `: ${why}` : '.'}` }
    }
    if (message.stop_reason && UNUSABLE[message.stop_reason]) return { text, model: message.model, usage, refused: false, toolCalls: [], problem: UNUSABLE[message.stop_reason] }
    return { text, model: message.model, usage, refused: false, toolCalls: [] }
  }
}

// The index of the last server-side fallback switch point in a reply's content, or -1 when none.
export function lastFallback(content: readonly { type: string }[]): number {
  for (let i = content.length - 1; i >= 0; i--) if (content[i]!.type === 'fallback') return i
  return -1
}

export const PROVIDERS: Record<AiProviderId, AiProvider> = { anthropic: anthropicProvider }
