// Types for the inbox Worker (index.js), for the tests that run it.
export interface InboxKv {
  put(key: string, value: string, options?: { expirationTtl?: number }): Promise<void>
  get(key: string): Promise<string | null>
  list(options: { prefix?: string; limit?: number }): Promise<{ keys: { name: string }[]; list_complete: boolean }>
  delete(key: string): Promise<void>
}

export interface InboxEnv {
  INBOX: InboxKv
  INBOX_KEY: string
  ALLOW_ORIGIN?: string
}

declare const worker: { fetch(request: Request, env: InboxEnv): Promise<Response> }
export default worker
