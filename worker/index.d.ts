// Types for the inbox Worker (index.js), for the tests that run it.
export interface InboxKv {
  put(key: string, value: string, options?: { expirationTtl?: number; metadata?: Record<string, string> }): Promise<void>
  get(key: string): Promise<string | null>
  list(options: { prefix?: string; limit?: number; cursor?: string }): Promise<{ keys: { name: string; metadata?: Record<string, string> }[]; list_complete: boolean; cursor?: string }>
  delete(key: string): Promise<void>
}

export interface InboxEnv {
  INBOX: InboxKv
  INBOX_KEY: string
  ALLOW_ORIGIN?: string
}

export type ReceiptPost = (url: string, init: { method: string; headers: Record<string, string>; body: string }) => Promise<unknown>

declare const worker: { fetch(request: Request, env: InboxEnv, ctx?: { waitUntil(p: Promise<unknown>): void }, post?: ReceiptPost): Promise<Response> }
export default worker
