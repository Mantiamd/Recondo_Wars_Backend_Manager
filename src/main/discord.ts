// Posting to a Discord channel through its webhook (docs/PLAYER_ACCESS_PROPOSAL.md section 8). A webhook's address
// lets anyone who holds it post to that one channel, so it is kept in the campaign's settings and never shown in
// full again. Only discord.com is ever called. Mentions are switched off, so no headline can ping anybody.

const WEBHOOK = /^https:\/\/(?:(?:ptb|canary)\.)?discord(?:app)?\.com\/api\/webhooks\/(\d{5,25})\/([A-Za-z0-9_-]{20,200})\/?$/

export type DiscordFetch = (url: string, init: { method: string; headers: Record<string, string>; body?: string }) => Promise<{ status: number; json(): Promise<unknown> }>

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

// The channel and server a webhook posts to. Discord gives these to anyone holding the webhook's address.
export async function webhookPlace(url: string, fetchImpl: DiscordFetch = fetch as unknown as DiscordFetch): Promise<{ channel: string; guild: string } | undefined> {
  const clean = cleanWebhook(url)
  if (!clean) return undefined
  try {
    const response = await fetchImpl(clean, { method: 'GET', headers: {} })
    if (response.status !== 200) return undefined
    const data = (await response.json()) as { channel_id?: unknown; guild_id?: unknown }
    return typeof data.channel_id === 'string' && typeof data.guild_id === 'string' ? { channel: data.channel_id, guild: data.guild_id } : undefined
  } catch {
    return undefined
  }
}

// The slash commands the inbox answers (worker/index.js). Registered per server, where they appear at once.
export const SLASH_COMMANDS = [
  { name: 'board', description: "The address of your team's board", type: 1 },
  { name: 'status', description: "Reports waiting for the Game Master's app, and when the boards were last published", type: 1 },
  { name: 'spotrep', description: 'Where to send a spot report', type: 1 }
]

export const isAppId = (value: unknown): value is string => typeof value === 'string' && /^\d{15,25}$/.test(value)
export const isPublicKey = (value: unknown): value is string => typeof value === 'string' && /^[0-9a-f]{64}$/i.test(value)
export const isBotToken = (value: unknown): value is string => typeof value === 'string' && /^[A-Za-z0-9._-]{50,100}$/.test(value)

// The link that adds the application's commands to a server; the Game Master opens it once.
export const installUrl = (appId: string): string => `https://discord.com/oauth2/authorize?client_id=${appId}&scope=applications.commands`

export async function registerCommands(appId: string, guild: string, botToken: string, fetchImpl: DiscordFetch = fetch as unknown as DiscordFetch): Promise<{ ok: true } | { ok: false; message: string }> {
  try {
    const response = await fetchImpl(`https://discord.com/api/v10/applications/${appId}/guilds/${guild}/commands`, {
      method: 'PUT',
      headers: { Authorization: `Bot ${botToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(SLASH_COMMANDS)
    })
    if (response.status >= 200 && response.status < 300) return { ok: true }
    if (response.status === 401) return { ok: false, message: 'Discord did not accept the bot token. Reset it in the Developer Portal (Bot → Reset Token) and paste the new one.' }
    if (response.status === 403) return { ok: false, message: 'The application is not on that server yet. Open the install link, add it to the server, then try again.' }
    return { ok: false, message: `Discord answered ${response.status}.` }
  } catch (error) {
    return { ok: false, message: `Could not reach Discord: ${error instanceof Error ? error.message : String(error)}` }
  }
}

// Whether Discord still knows a webhook. Reads only: nothing is posted. undefined when Discord cannot be reached.
export async function webhookAlive(url: string, fetchImpl: DiscordFetch = fetch as unknown as DiscordFetch): Promise<{ ok: boolean; message: string } | undefined> {
  const clean = cleanWebhook(url)
  if (!clean) return { ok: false, message: 'not a webhook address' }
  try {
    const response = await fetchImpl(clean, { method: 'GET', headers: {} })
    if (response.status === 200) return { ok: true, message: 'known' }
    if (response.status === 401 || response.status === 404) return { ok: false, message: 'webhook deleted in Discord' }
    return undefined
  } catch {
    return undefined
  }
}

// Whether the slash commands still work: the application's Interactions Endpoint URL is this inbox's, and the
// commands are on each server. Reads only, with the bot token. undefined when Discord cannot be reached.
export async function commandsHealth(appId: string, guilds: string[], botToken: string, endpoint: string, fetchImpl: DiscordFetch = fetch as unknown as DiscordFetch): Promise<{ ok: boolean; message: string } | undefined> {
  const headers = { Authorization: `Bot ${botToken}` }
  try {
    const me = await fetchImpl('https://discord.com/api/v10/applications/@me', { method: 'GET', headers })
    if (me.status === 401) return { ok: false, message: 'Discord no longer accepts the bot token' }
    if (me.status !== 200) return undefined
    const app = (await me.json()) as { id?: string; interactions_endpoint_url?: string | null }
    if (app.id && app.id !== appId) return { ok: false, message: 'the bot token belongs to another application' }
    if (!app.interactions_endpoint_url) return { ok: false, message: 'the Interactions Endpoint URL is not saved in the Developer Portal' }
    if (app.interactions_endpoint_url.replace(/\/$/, '') !== endpoint) return { ok: false, message: 'the Interactions Endpoint URL points somewhere else' }
    for (const guild of guilds) {
      const listed = await fetchImpl(`https://discord.com/api/v10/applications/${appId}/guilds/${guild}/commands`, { method: 'GET', headers })
      if (listed.status === 403 || listed.status === 404) return { ok: false, message: 'the application is no longer on a team’s server' }
      if (listed.status !== 200) return undefined
      const names = ((await listed.json()) as { name?: string }[]).map((c) => c.name)
      if (!SLASH_COMMANDS.every((c) => names.includes(c.name))) return { ok: false, message: 'the commands are missing from a server: set them up again' }
    }
    return { ok: true, message: `on ${guilds.length === 1 ? 'the team’s server' : `${guilds.length} servers`}` }
  } catch {
    return undefined
  }
}
