// The inbox for the players' team boards (docs/PLAYER_ACCESS_PROPOSAL.md section 10.3): a Cloudflare Worker on the
// free plan, deployed by the Recondo Wars Backend Manager. It does these things only:
//   POST /submit  takes a report from a team board and keeps it (Workers KV) until the app collects it, then posts a
//                 receipt ("Spot report received from Team 2") to the team's Discord channel, if the app gave it one.
//   GET  /inbox   hands the waiting reports to the app, which shows the inbox key.
//   POST /ack     deletes the reports the app has taken.
//   POST /config  the app's list of where receipts go: per sign-in lookup, the team's name and Discord webhook.
// A receipt names the kind and the team, never what the report says. The Worker cannot check a signature, so a
// receipt says only that something arrived; the app still checks every one before taking it in.
// It never reads or checks a report: the app checks each one's signature, because only the app knows the codes.
// It holds no campaign, no code, no board key and nothing of the enemy. Lost, it loses only reports not yet
// collected; each is kept for 30 days at most.
//
// Bindings (set by the app when it deploys): INBOX (KV namespace), INBOX_KEY (secret), ALLOW_ORIGIN (the boards'
// site, for the browser's cross-origin check).

const LIMIT = 16000
const KEEP_SECONDS = 60 * 60 * 24 * 30
const BATCH = 100
const CONFIG = 'config:receipts'
const WEBHOOK = /^https:\/\/discord\.com\/api\/webhooks\/\d+\/[A-Za-z0-9_-]+$/
const KINDS = { spot: 'Spot report', map: 'Map update', debrief: 'Debrief' }
// At most one receipt per sign-in every RECEIPT_GAP ms, in this copy of the Worker: a guard against someone posting
// junk under a lookup copied from the public keys.json to flood a channel.
const RECEIPT_GAP = 20000
const lastReceipt = new Map()

// The receipt for a stored report, or nothing when the app gave no channel for that sign-in.
async function receipt(env, message, now, post) {
  const text = await env.INBOX.get(CONFIG)
  if (!text) return
  let config
  try {
    config = JSON.parse(text)
  } catch {
    return
  }
  const to = config && config.receipts && typeof message.lookup === 'string' ? config.receipts[message.lookup] : undefined
  if (!to || typeof to.hook !== 'string' || !WEBHOOK.test(to.hook)) return
  if (now - (lastReceipt.get(message.lookup) || 0) < RECEIPT_GAP) return
  lastReceipt.set(message.lookup, now)
  const kind = KINDS[message.kind] || 'Report'
  const team = typeof to.team === 'string' ? to.team.slice(0, 80) : 'the team'
  const content = `${kind} received from ${team}. The Game Master's app takes it in when it next checks.`
  await post(to.hook, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ content, allowed_mentions: { parse: [] } }) }).catch(() => undefined)
}

const json = (body, status, headers) => new Response(JSON.stringify(body), { status, headers: { ...headers, 'Content-Type': 'application/json' } })

// Compares two strings in time that does not depend on where they differ.
function same(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false
  let diff = 0
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i)
  return diff === 0
}

export default {
  // ctx.waitUntil lets the receipt go out after the page has its answer. `post` is fetch, or a stand-in in tests.
  async fetch(request, env, ctx, post = fetch) {
    const url = new URL(request.url)
    const cors = {
      'Access-Control-Allow-Origin': env.ALLOW_ORIGIN || '*',
      'Access-Control-Allow-Methods': 'POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type',
      'Access-Control-Max-Age': '86400'
    }
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors })

    if (url.pathname === '/submit' && request.method === 'POST') {
      const text = await request.text()
      if (text.length > LIMIT) return json({ ok: false, message: 'That report is too long.' }, 413, cors)
      let m
      try {
        m = JSON.parse(text)
        if (typeof m !== 'object' || m === null || typeof m.id !== 'string' || typeof m.sig !== 'string') throw new Error('shape')
      } catch {
        return json({ ok: false, message: 'That is not a report.' }, 400, cors)
      }
      const key = `msg:${String(Date.now()).padStart(15, '0')}:${crypto.randomUUID()}`
      await env.INBOX.put(key, text, { expirationTtl: KEEP_SECONDS })
      const sent = receipt(env, m, Date.now(), post)
      if (ctx && typeof ctx.waitUntil === 'function') ctx.waitUntil(sent)
      else await sent
      return json({ ok: true }, 200, cors)
    }

    const authorized = same(request.headers.get('Authorization') || '', `Bearer ${env.INBOX_KEY}`)

    if (url.pathname === '/inbox' && request.method === 'GET') {
      if (!authorized) return json({ ok: false }, 401, {})
      const listed = await env.INBOX.list({ prefix: 'msg:', limit: BATCH })
      const messages = []
      for (const { name } of listed.keys) {
        const text = await env.INBOX.get(name)
        if (text !== null) messages.push({ key: name, text })
      }
      return json({ ok: true, messages, more: !listed.list_complete }, 200, {})
    }

    if (url.pathname === '/ack' && request.method === 'POST') {
      if (!authorized) return json({ ok: false }, 401, {})
      let keys = []
      try {
        keys = (await request.json()).keys
      } catch {
        return json({ ok: false }, 400, {})
      }
      if (!Array.isArray(keys)) return json({ ok: false }, 400, {})
      let deleted = 0
      for (const key of keys.slice(0, BATCH)) {
        if (typeof key === 'string' && key.startsWith('msg:')) {
          await env.INBOX.delete(key)
          deleted++
        }
      }
      return json({ ok: true, deleted }, 200, {})
    }

    if (url.pathname === '/config' && request.method === 'POST') {
      if (!authorized) return json({ ok: false }, 401, {})
      let body
      try {
        body = await request.json()
      } catch {
        return json({ ok: false }, 400, {})
      }
      const receipts = {}
      const given = body && typeof body.receipts === 'object' && body.receipts !== null ? body.receipts : {}
      for (const [lookup, to] of Object.entries(given).slice(0, 500)) {
        if (to && typeof to.hook === 'string' && WEBHOOK.test(to.hook) && typeof to.team === 'string') receipts[lookup] = { team: to.team.slice(0, 80), hook: to.hook }
      }
      await env.INBOX.put(CONFIG, JSON.stringify({ receipts }))
      return json({ ok: true, receipts: Object.keys(receipts).length }, 200, {})
    }

    if (url.pathname === '/' && request.method === 'GET') return json({ ok: true }, 200, cors)
    return json({ ok: false }, 404, cors)
  }
}
