import Anthropic from '@anthropic-ai/sdk'
import type { AiEffort, AiProviderId, AiTestResult } from '../../shared/ai'
import type { AiRequest, AiUsage } from '../../shared/aiJobs'

// Every AI provider the app can use implements this, so the rest of the app never depends on one vendor.
export interface AiProvider {
  id: AiProviderId
  label: string
  // Checks the key and that the chosen model is available to the account. Must not run anything billable.
  testConnection(apiKey: string, model: string): Promise<AiTestResult>
  // Runs one job and returns the model's answer as text in the shape the request's schema describes. This is
  // billed. Throws when the call itself fails; a refusal or a cut-off answer is returned, not thrown.
  run(call: AiCall): Promise<AiReply>
}

export interface AiCall {
  apiKey: string
  model: string
  effort: AiEffort
  request: AiRequest
}

export interface AiReply {
  text: string
  // The model that answered. It differs from the one asked for when a fallback took over.
  model: string
  usage: AiUsage
  // Set when the answer cannot be used: the model declined, or ran out of room.
  problem?: string
  refused: boolean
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
  return `The test failed: ${(error as Error)?.message ?? String(error)}`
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
  async run({ apiKey, model, effort, request }) {
    const client = new Anthropic({ apiKey, maxRetries: 2 })
    // If a safety classifier declines the request, let Anthropic retry it on another model in the same call
    // rather than failing the job. Haiku has no server-side fallback.
    const fallback = model === 'claude-haiku-5-5' ? {} : { betas: ['server-side-fallback-2026-07-01' as const], fallbacks: 'default' as const }
    // Streamed so a long answer cannot hit an HTTP timeout. Thinking is left to the model (adaptive); effort
    // is the control.
    const message = await client.beta.messages
      .stream({
        model,
        max_tokens: 32_000,
        // No prompt caching: a job runs once per cycle, long after any cache has expired, so a cache write would
        // only add cost.
        system: request.system,
        messages: [{ role: 'user', content: request.user }],
        output_config: { effort, format: { type: 'json_schema', schema: request.schema } },
        ...fallback
      })
      .finalMessage()

    const usage: AiUsage = {
      inputTokens: message.usage.input_tokens,
      outputTokens: message.usage.output_tokens,
      cacheReadTokens: message.usage.cache_read_input_tokens ?? 0,
      cacheWriteTokens: message.usage.cache_creation_input_tokens ?? 0
    }
    const text = message.content.flatMap((block) => (block.type === 'text' ? [block.text] : [])).join('')
    if (message.stop_reason === 'refusal') {
      return { text, model: message.model, usage, refused: true, problem: `The model declined this request${message.stop_details?.explanation ? `: ${message.stop_details.explanation}` : '.'}` }
    }
    if (message.stop_reason === 'max_tokens') return { text, model: message.model, usage, refused: false, problem: 'The answer was cut off before it finished.' }
    return { text, model: message.model, usage, refused: false }
  }
}

export const PROVIDERS: Record<AiProviderId, AiProvider> = { anthropic: anthropicProvider }
