import Anthropic from '@anthropic-ai/sdk'
import type { AiProviderId, AiTestResult } from '../../shared/ai'

// Every AI provider the app can use implements this, so the rest of the app never depends on one vendor.
// Step A only tests the connection; AI jobs (OPORDs, mission proposals) are added to this interface later.
export interface AiProvider {
  id: AiProviderId
  label: string
  // Checks the key and that the chosen model is available to the account. Must not run anything billable.
  testConnection(apiKey: string, model: string): Promise<AiTestResult>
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
  }
}

export const PROVIDERS: Record<AiProviderId, AiProvider> = { anthropic: anthropicProvider }
