// Posting to a Discord channel through its webhook (docs/PLAYER_ACCESS_PROPOSAL.md section 8). A webhook's address
// lets anyone who holds it post to that one channel, so it is kept in the campaign's settings and never shown in
// full again. Only discord.com is ever called. Mentions are switched off, so no headline can ping anybody.

const WEBHOOK = /^https:\/\/(?:(?:ptb|canary)\.)?discord(?:app)?\.com\/api\/webhooks\/(\d{5,25})\/([A-Za-z0-9_-]{20,200})\/?$/

export type DiscordFetch = (url: string, init: { method: string; headers: Record<string, string>; body: string }) => Promise<{ status: number; json(): Promise<unknown> }>

// A webhook address in the one form the app keeps, or undefined when it is not a Discord webhook.
export function cleanWebhook(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined
  const m = WEBHOOK.exec(value.trim())
  return m ? `https://discord.com/api/webhooks/${m[1]}/${m[2]}` : undefined
}

// What the window may see of a webhook: the end of its id, enough to tell two apart.
export const webhookHint = (url: string): string => `…${url.split('/')[5]?.slice(-4) ?? ''}`

export async function postWebhook(url: string, content: string, fetchImpl: DiscordFetch = fetch as unknown as DiscordFetch): Promise<{ ok: true } | { ok: false; message: string }> {
  const clean = cleanWebhook(url)
  if (!clean) return { ok: false, message: 'That is not a Discord webhook address.' }
  const body = JSON.stringify({ content: content.slice(0, 2000), allowed_mentions: { parse: [] } })
  try {
    for (let attempt = 0; attempt < 2; attempt++) {
      const response = await fetchImpl(`${clean}?wait=true`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body })
      if (response.status >= 200 && response.status < 300) return { ok: true }
      if (response.status === 429 && attempt === 0) {
        const after = Number(((await response.json().catch(() => ({}))) as { retry_after?: unknown }).retry_after)
        await new Promise((r) => setTimeout(r, Math.min(Number.isFinite(after) ? after * 1000 : 1000, 5000)))
        continue
      }
      if (response.status === 401 || response.status === 404) return { ok: false, message: 'Discord no longer knows that webhook. It may have been deleted: make a new one and paste it in.' }
      return { ok: false, message: `Discord answered ${response.status}.` }
    }
    return { ok: false, message: 'Discord asked to wait. Try again in a minute.' }
  } catch (error) {
    return { ok: false, message: `Could not reach Discord: ${error instanceof Error ? error.message : String(error)}` }
  }
}
