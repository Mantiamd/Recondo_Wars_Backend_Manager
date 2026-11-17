// AI connection settings shared by the main process and the Settings screen. The API key itself never appears
// here: it stays in the main process, encrypted at rest (src/main/ai/keyStore.ts). The renderer only ever learns
// whether a key is set and its last four characters.

export const AI_PROVIDERS = [{ id: 'anthropic', label: 'Anthropic (Claude)' }] as const
export type AiProviderId = (typeof AI_PROVIDERS)[number]['id']

// Claude models offered in Settings. Opus 5.5 is the default; the others are there for the user to choose.
export const AI_MODELS = [
  { id: 'claude-opus-5-5', label: 'Claude Opus 5.5 (default)' },
  { id: 'claude-fable-5-2', label: 'Claude Fable 5.2 (most capable, higher cost)' },
  { id: 'claude-sonnet-5-5', label: 'Claude Sonnet 5.5' },
  { id: 'claude-haiku-5-5', label: 'Claude Haiku 5.5' }
] as const
export type AiModelId = (typeof AI_MODELS)[number]['id']

// How hard the model thinks; higher costs more. The app defaults to medium (as Opus 5.5 itself does).
export const AI_EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'] as const
export type AiEffort = (typeof AI_EFFORTS)[number]

export interface AiSettings {
  // Master switch. With AI off the app works fully by hand and makes no AI calls.
  enabled: boolean
  provider: AiProviderId
  model: AiModelId
  effort: AiEffort
}

export const DEFAULT_AI_SETTINGS: AiSettings = { enabled: false, provider: 'anthropic', model: 'claude-opus-5-5', effort: 'medium' }

export interface AiStatus {
  settings: AiSettings
  hasKey: boolean
  // e.g. "…a1B2"; never more of the key than this.
  keyHint?: string
  // Windows can encrypt the key for this user. Without it the app refuses to store a key.
  encryptionAvailable: boolean
}

export type AiTestResult = { ok: true; message: string } | { ok: false; message: string }
export type AiActionResult = { ok: true; status: AiStatus } | { ok: false; message: string }

const isOneOf = <T extends string>(list: readonly T[], value: unknown): value is T =>
  typeof value === 'string' && (list as readonly string[]).includes(value)

// Merges a partial update into current settings, ignoring anything invalid.
export function cleanAiSettings(update: unknown, current: AiSettings = DEFAULT_AI_SETTINGS): AiSettings {
  const u = (typeof update === 'object' && update !== null ? update : {}) as Record<string, unknown>
  return {
    enabled: typeof u.enabled === 'boolean' ? u.enabled : current.enabled,
    provider: isOneOf(AI_PROVIDERS.map((p) => p.id), u.provider) ? u.provider : current.provider,
    model: isOneOf(AI_MODELS.map((m) => m.id), u.model) ? u.model : current.model,
    effort: isOneOf(AI_EFFORTS, u.effort) ? u.effort : current.effort
  }
}

// Light checks only, to catch paste mistakes; the real check is the connection test.
export function cleanApiKey(value: unknown): { key: string } | { problem: string } {
  if (typeof value !== 'string') return { problem: 'Paste an API key.' }
  const key = value.trim()
  if (key === '') return { problem: 'Paste an API key.' }
  if (/\s/.test(key)) return { problem: 'The key has spaces or line breaks in it; paste it again.' }
  if (!key.startsWith('sk-ant-')) return { problem: 'Anthropic API keys start with "sk-ant-". Create one at platform.claude.com.' }
  if (key.length < 20 || key.length > 400) return { problem: 'That does not look like a complete API key.' }
  return { key }
}

export function keyHint(key: string): string {
  return `…${key.slice(-4)}`
}
