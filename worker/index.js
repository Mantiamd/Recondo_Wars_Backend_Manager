// The inbox for the players' team boards (docs/PLAYER_ACCESS_PROPOSAL.md section 10.3): a Cloudflare Worker on the
// free plan, deployed by the Recondo Wars Backend Manager. It does three things only:
//   POST /submit  takes a report from a team board and keeps it (Workers KV) until the app collects it.
//   GET  /inbox   hands the waiting reports to the app, which shows the inbox key.
//   POST /ack     deletes the reports the app has taken.
// It never reads or checks a report: the app checks each one's signature, because only the app knows the codes.
// It holds no campaign, no code, no board key and nothing of the enemy. Lost, it loses only reports not yet
// collected; each is kept for 30 days at most.
//
// Bindings (set by the app when it deploys): INBOX (KV namespace), INBOX_KEY (secret), ALLOW_ORIGIN (the boards'
// site, for the browser's cross-origin check).

const LIMIT = 16000
const KEEP_SECONDS = 60 * 60 * 24 * 30
const BATCH = 100

const json = (body, status, headers) => new Response(JSON.stringify(body), { status, headers: { ...headers, 'Content-Type': 'application/json' } })

// Compares two strings in time that does not depend on where they differ.
function same(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false
  let diff = 0
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i)
  return diff === 0
}

export default {
  async fetch(request, env) {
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
      try {
        const m = JSON.parse(text)
        if (typeof m !== 'object' || m === null || typeof m.id !== 'string' || typeof m.sig !== 'string') throw new Error('shape')
      } catch {
        return json({ ok: false, message: 'That is not a report.' }, 400, cors)
      }
      const key = `msg:${String(Date.now()).padStart(15, '0')}:${crypto.randomUUID()}`
      await env.INBOX.put(key, text, { expirationTtl: KEEP_SECONDS })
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

    if (url.pathname === '/' && request.method === 'GET') return json({ ok: true }, 200, cors)
    return json({ ok: false }, 404, cors)
  }
}
