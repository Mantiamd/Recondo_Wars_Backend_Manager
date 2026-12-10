// Posting to a Discord channel through its webhook (docs/PLAYER_ACCESS_PROPOSAL.md section 8). A webhook's address
// lets anyone who holds it post to that one channel, so it is kept in the campaign's settings and never shown in
// full again. Only discord.com is ever called. Mentions are switched off, so no headline can ping anybody.

import { randomBytes } from 'node:crypto'

const WEBHOOK = /^https:\/\/(?:(?:ptb|canary)\.)?discord(?:app)?\.com\/api\/webhooks\/(\d{5,25})\/([A-Za-z0-9_-]{20,200})\/?$/

export type DiscordFetch = (url: string, init: { method: string; headers: Record<string, string>; body?: string | Uint8Array }) => Promise<{ status: number; json(): Promise<unknown> }>

// A webhook address in the one form the app keeps, or undefined when it is not a Discord webhook.
export function cleanWebhook(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined
  const m = WEBHOOK.exec(value.trim())
  return m ? `https://discord.com/api/webhooks/${m[1]}/${m[2]}` : undefined
}

// What the window may see of a webhook: the end of its id, enough to tell two apart.
export const webhookHint = (url: string): string => `…${url.split('/')[5]?.slice(-4) ?? ''}`

export async function postWebhook(url: string, content: string, fetchImpl: DiscordFetch = fetch as unknown as DiscordFetch): Promise<{ ok: true } | { ok: false; message: string }> {
  const body = JSON.stringify({ content: content.slice(0, 2000), allowed_mentions: { parse: [] } })
  return sendToWebhook(url, { 'Content-Type': 'application/json' }, body, fetchImpl)
}

export interface WebhookFile {
  name: string
  type: string
  data: Uint8Array
}

// A post with files attached (at most ten, Discord's limit), mentions off like every other post.
export async function postWebhookFiles(url: string, content: string, files: readonly WebhookFile[], fetchImpl: DiscordFetch = fetch as unknown as DiscordFetch): Promise<{ ok: true } | { ok: false; message: string }> {
  if (files.length === 0 || files.length > 10) return { ok: false, message: 'A post carries one to ten files.' }
  const boundary = `rwbm${randomBytes(12).toString('hex')}`
  const payload = { content: content.slice(0, 2000), allowed_mentions: { parse: [] }, attachments: files.map((f, id) => ({ id, filename: f.name })) }
  const quoted = (name: string) => name.replace(/["\r\n\\]/g, '_')
  const body = Buffer.concat([
    Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="payload_json"\r\nContent-Type: application/json\r\n\r\n${JSON.stringify(payload)}\r\n`),
    ...files.flatMap((f, i) => [Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="files[${i}]"; filename="${quoted(f.name)}"\r\nContent-Type: ${f.type}\r\n\r\n`), Buffer.from(f.data), Buffer.from('\r\n')]),
    Buffer.from(`--${boundary}--\r\n`)
  ])
  return sendToWebhook(url, { 'Content-Type': `multipart/form-data; boundary=${boundary}` }, body, fetchImpl)
}

// One post to a webhook, waiting once when Discord asks to.
async function sendToWebhook(url: string, headers: Record<string, string>, body: string | Uint8Array, fetchImpl: DiscordFetch): Promise<{ ok: true } | { ok: false; message: string }> {
  const clean = cleanWebhook(url)
  if (!clean) return { ok: false, message: 'That is not a Discord webhook address.' }
  try {
    for (let attempt = 0; attempt < 2; attempt++) {
      const response = await fetchImpl(`${clean}?wait=true`, { method: 'POST', headers, body })
      if (response.status >= 200 && response.status < 300) return { ok: true }
      if (response.status === 429 && attempt === 0) {
        const after = Number(((await response.json().catch(() => ({}))) as { retry_after?: unknown }).retry_after)
        await new Promise((r) => setTimeout(r, Math.min(Number.isFinite(after) ? after * 1000 : 1000, 5000)))
        continue
      }
      if (response.status === 401 || response.status === 404) return { ok: false, message: 'Discord no longer knows that webhook. It may have been deleted: make a new one and paste it in.' }
      if (response.status === 413) return { ok: false, message: 'Discord refused the files as too large.' }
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
  { name: 'spotrep', description: 'Where to send a spot report', type: 1 },
  { name: 'me', description: 'Your own page: your roles and your record', type: 1 }
]

export const isAppId = (value: unknown): value is string => typeof value === 'string' && /^\d{15,25}$/.test(value)
export const isPublicKey = (value: unknown): value is string => typeof value === 'string' && /^[0-9a-f]{64}$/i.test(value)
export const isBotToken = (value: unknown): value is string => typeof value === 'string' && /^[A-Za-z0-9._-]{50,100}$/.test(value)

// The link that adds the application to a server, once: its slash commands, and its bot as a member with no
// permissions in any channel (docs/ROSTER_PROPOSAL.md section 5.1: a bot may only DM people it shares a server with).
export const installUrl = (appId: string): string => `https://discord.com/oauth2/authorize?client_id=${appId}&scope=bot%20applications.commands&permissions=0`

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

// --- The bot: who it is, its servers, their members, and direct messages (docs/ROSTER_PROPOSAL.md section 5) ---------

const API = 'https://discord.com/api/v10'

export interface DiscordMember {
  id: string
  // The account's username, and the names it goes by: its nickname on that server, its display name, its username.
  username: string
  names: string[]
}

type Outcome<T> = { ok: true; value: T } | { ok: false; message: string }

async function botCall<T>(bot: string, path: string, fetchImpl: DiscordFetch, init: { method?: string; body?: unknown } = {}): Promise<{ status: number; data: T }> {
  const response = await fetchImpl(`${API}${path}`, {
    method: init.method ?? 'GET',
    headers: { Authorization: `Bot ${bot}`, ...(init.body !== undefined ? { 'Content-Type': 'application/json' } : {}) },
    ...(init.body !== undefined ? { body: JSON.stringify(init.body) } : {})
  })
  return { status: response.status, data: (await response.json().catch(() => ({}))) as T }
}

// A message with one PNG attached (as patch.png), sent as multipart form data.
async function withPicture<T>(bot: string, path: string, fetchImpl: DiscordFetch, payload: unknown, dataUrl: string): Promise<{ status: number; data: T }> {
  const boundary = `rwbm${randomBytes(12).toString('hex')}`
  const png = Buffer.from(dataUrl.slice(dataUrl.indexOf(',') + 1), 'base64')
  const body = Buffer.concat([
    Buffer.from(`--${boundary}
Content-Disposition: form-data; name="payload_json"
Content-Type: application/json

${JSON.stringify(payload)}
`),
    Buffer.from(`--${boundary}
Content-Disposition: form-data; name="files[0]"; filename="patch.png"
Content-Type: image/png

`),
    png,
    Buffer.from(`
--${boundary}--
`)
  ])
  const response = await fetchImpl(`${API}${path}`, { method: 'POST', headers: { Authorization: `Bot ${bot}`, 'Content-Type': `multipart/form-data; boundary=${boundary}` }, body })
  return { status: response.status, data: (await response.json().catch(() => ({}))) as T }
}

const unreachable = (error: unknown) => ({ ok: false as const, message: `Could not reach Discord: ${error instanceof Error ? error.message : String(error)}` })

// The application the bot token belongs to: its id (for the install link) and name.
export async function botApplication(bot: string, fetchImpl: DiscordFetch = fetch as unknown as DiscordFetch): Promise<Outcome<{ id: string; name: string }>> {
  try {
    const { status, data } = await botCall<{ id?: string; name?: string }>(bot, '/applications/@me', fetchImpl)
    if (status === 401) return { ok: false, message: 'Discord does not accept the bot token. Reset it in the Developer Portal (Bot → Reset Token) and paste the new one.' }
    if (status !== 200 || !data.id) return { ok: false, message: `Discord answered ${status}.` }
    return { ok: true, value: { id: data.id, name: data.name ?? '' } }
  } catch (error) {
    return unreachable(error)
  }
}

// The servers the bot is a member of.
export async function botServers(bot: string, fetchImpl: DiscordFetch = fetch as unknown as DiscordFetch): Promise<Outcome<{ id: string; name: string }[]>> {
  try {
    const { status, data } = await botCall<{ id: string; name: string }[]>(bot, '/users/@me/guilds', fetchImpl)
    if (status !== 200 || !Array.isArray(data)) return { ok: false, message: status === 401 ? 'Discord does not accept the bot token.' : `Discord answered ${status}.` }
    return { ok: true, value: data.map((g) => ({ id: g.id, name: g.name })) }
  } catch (error) {
    return unreachable(error)
  }
}

// A server's members, people only (no bots). Needs Server Members Intent switched on for the application.
export async function serverMembers(bot: string, server: string, fetchImpl: DiscordFetch = fetch as unknown as DiscordFetch): Promise<Outcome<DiscordMember[]>> {
  try {
    const members: DiscordMember[] = []
    let after = '0'
    for (let page = 0; page < 10; page++) {
      const { status, data } = await botCall<{ nick?: string | null; user?: { id: string; username: string; global_name?: string | null; bot?: boolean } }[] & { message?: string; code?: number }>(bot, `/guilds/${server}/members?limit=1000&after=${after}`, fetchImpl)
      if (status === 403) {
        const said = typeof data.message === 'string' ? ` (Discord said: ${data.message}${data.code ? `, code ${data.code}` : ''})` : ''
        return { ok: false, message: `Discord will not list the server’s members. In the Developer Portal, open Bot, switch on Server Members Intent and press Save Changes, then try again.${said}` }
      }
      if (status !== 200 || !Array.isArray(data)) return { ok: false, message: `Discord answered ${status}.` }
      for (const m of data) {
        if (!m.user || m.user.bot) continue
        members.push({ id: m.user.id, username: m.user.username, names: [m.nick, m.user.global_name, m.user.username].filter((n): n is string => typeof n === 'string' && n !== '') })
      }
      if (data.length < 1000) break
      after = data[data.length - 1]!.user?.id ?? after
    }
    return { ok: true, value: members }
  } catch (error) {
    return unreachable(error)
  }
}

// A direct message from the bot to one person. Discord refuses it when they share no server with the bot or have
// switched off direct messages from server members; the reason is said in plain words.
// `patch`: the team's patch (a PNG data URL) and name, sent with the message as a small picture beside the team's name.
export async function sendDirect(
  bot: string,
  userId: string,
  content: string,
  fetchImpl: DiscordFetch = fetch as unknown as DiscordFetch,
  patch?: { team: string; png: string }
): Promise<{ ok: true } | { ok: false; message: string; gateway?: true }> {
  try {
    const opened = await botCall<{ id?: string }>(bot, '/users/@me/channels', fetchImpl, { method: 'POST', body: { recipient_id: userId } })
    if (opened.status !== 200 || !opened.data.id) return { ok: false, message: opened.status === 401 ? 'Discord does not accept the bot token' : 'Discord would not open a direct message to them' }
    const payload = { content: content.slice(0, 2000), allowed_mentions: { parse: [] } }
    const path = `/channels/${opened.data.id}/messages`
    const sent = patch
      ? await withPicture<{ code?: number; message?: string }>(bot, path, fetchImpl, { ...payload, embeds: [{ title: patch.team.slice(0, 256), thumbnail: { url: 'attachment://patch.png' } }], attachments: [{ id: 0, filename: 'patch.png' }] }, patch.png)
      : await botCall<{ code?: number; message?: string }>(bot, path, fetchImpl, { method: 'POST', body: payload })
    if (sent.status >= 200 && sent.status < 300) return { ok: true }
    if (sent.data.code === 50007) return { ok: false, message: 'they do not take direct messages from server members, or share no server with the bot' }
    if (sent.data.code === 40001 || /gateway/i.test(sent.data.message ?? '')) return { ok: false, message: 'Discord wants the bot to connect once first', gateway: true }
    return { ok: false, message: `Discord answered ${sent.status}${sent.data.message ? `: ${sent.data.message}` : ''}` }
  } catch (error) {
    return unreachable(error)
  }
}

// A WebSocket as the app uses it: Node's own (the global WebSocket) in the app, a stand-in in tests.
export interface GatewaySocket {
  send(data: string): void
  close(): void
  onmessage: ((event: { data: unknown }) => void) | null
  onerror: ((event: unknown) => void) | null
  onclose: ((event: unknown) => void) | null
}
export type OpenSocket = (url: string) => GatewaySocket

// Connects the bot to Discord's live gateway once and leaves again: Discord asks this of a bot before it may send
// messages. Hello, identify with no intents, wait for Ready, close. A few seconds; nothing is listened to.
export function identifyOnce(bot: string, open: OpenSocket = (url) => new WebSocket(url) as unknown as GatewaySocket, timeoutMs = 15_000): Promise<{ ok: true } | { ok: false; message: string }> {
  return new Promise((resolve) => {
    let socket: GatewaySocket | undefined
    let done = false
    const finish = (result: { ok: true } | { ok: false; message: string }) => {
      if (done) return
      done = true
      clearTimeout(timer)
      try {
        socket?.close()
      } catch {
        // Already closed.
      }
      resolve(result)
    }
    const timer = setTimeout(() => finish({ ok: false, message: 'Discord’s gateway did not answer in time.' }), timeoutMs)
    try {
      socket = open('wss://gateway.discord.gg/?v=10&encoding=json')
    } catch (error) {
      finish({ ok: false, message: `Could not reach Discord’s gateway: ${error instanceof Error ? error.message : String(error)}` })
      return
    }
    const s = socket
    s.onmessage = (event) => {
      let payload: { op?: number; t?: string | null }
      try {
        payload = JSON.parse(String(event.data)) as { op?: number; t?: string | null }
      } catch {
        return
      }
      if (payload.op === 10) s.send(JSON.stringify({ op: 2, d: { token: bot, intents: 0, properties: { os: 'windows', browser: 'recondo-wars-backend-manager', device: 'recondo-wars-backend-manager' } } }))
      else if (payload.op === 0 && payload.t === 'READY') finish({ ok: true })
      else if (payload.op === 9) finish({ ok: false, message: 'Discord refused the bot’s connection. Check the bot token.' })
    }
    s.onerror = () => finish({ ok: false, message: 'The connection to Discord’s gateway failed.' })
    s.onclose = () => finish({ ok: false, message: 'Discord closed the connection. Check the bot token.' })
  })
}

// Sets the picture a webhook posts with (a team's patch, as a PNG data URL), or takes it off with null. Anyone holding
// the webhook's address may do this; nothing is posted.
export async function setWebhookAvatar(url: string, avatar: string | null, fetchImpl: DiscordFetch = fetch as unknown as DiscordFetch): Promise<{ ok: true } | { ok: false; message: string }> {
  const clean = cleanWebhook(url)
  if (!clean) return { ok: false, message: 'That is not a Discord webhook address.' }
  try {
    const response = await fetchImpl(clean, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ avatar }) })
    if (response.status >= 200 && response.status < 300) return { ok: true }
    if (response.status === 401 || response.status === 404) return { ok: false, message: 'Discord no longer knows that webhook.' }
    return { ok: false, message: `Discord answered ${response.status}.` }
  } catch (error) {
    return { ok: false, message: `Could not reach Discord: ${error instanceof Error ? error.message : String(error)}` }
  }
}
