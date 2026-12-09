// A small Model Context Protocol server over stdio (docs/CAMPAIGN_PLAN_PROPOSAL.md, Part 2): JSON-RPC 2.0, one message a
// line. Only what an agent needs to list and call tools: initialize, ping, tools/list, tools/call. It holds no campaign
// logic; the tools it is given do the work. Pure apart from the `send` it is handed, so tests drive it line by line.

export interface AgentTool {
  name: string
  description: string
  inputSchema: Record<string, unknown>
  // Returns the text the agent reads. A thrown error, or `{ error }`, is reported to the agent as a failed call.
  run: (args: Record<string, unknown>) => Promise<string | { error: string }>
}

export const PROTOCOL_VERSION = '2025-06-18'

interface Message {
  jsonrpc?: string
  id?: number | string | null
  method?: string
  params?: Record<string, unknown>
}

export class McpServer {
  private readonly byName: Map<string, AgentTool>

  constructor(
    private readonly tools: AgentTool[],
    private readonly info: { name: string; version: string; instructions: string },
    private readonly send: (line: string) => void
  ) {
    this.byName = new Map(tools.map((t) => [t.name, t]))
  }

  // One line from the client. Notifications get no answer; a request always gets one.
  async receive(line: string): Promise<void> {
    if (line.trim() === '') return
    let message: Message
    try {
      message = JSON.parse(line) as Message
    } catch {
      return this.reply(null, undefined, { code: -32700, message: 'Parse error' })
    }
    const isRequest = message.id !== undefined && message.id !== null
    if (typeof message.method !== 'string') {
      if (isRequest) this.reply(message.id!, undefined, { code: -32600, message: 'Invalid request' })
      return
    }
    if (!isRequest) return
    try {
      this.reply(message.id!, await this.handle(message.method, message.params ?? {}))
    } catch (e) {
      this.reply(message.id!, undefined, e instanceof RpcError ? { code: e.code, message: e.message } : { code: -32603, message: (e as Error).message })
    }
  }

  private async handle(method: string, params: Record<string, unknown>): Promise<unknown> {
    switch (method) {
      case 'initialize':
        return {
          protocolVersion: typeof params.protocolVersion === 'string' ? params.protocolVersion : PROTOCOL_VERSION,
          capabilities: { tools: {} },
          serverInfo: { name: this.info.name, version: this.info.version },
          instructions: this.info.instructions
        }
      case 'ping':
        return {}
      case 'tools/list':
        return { tools: this.tools.map(({ name, description, inputSchema }) => ({ name, description, inputSchema })) }
      case 'tools/call': {
        const tool = typeof params.name === 'string' ? this.byName.get(params.name) : undefined
        if (!tool) throw new RpcError(-32602, `Unknown tool: ${String(params.name)}`)
        const args = typeof params.arguments === 'object' && params.arguments !== null ? (params.arguments as Record<string, unknown>) : {}
        try {
          const out = await tool.run(args)
          return typeof out === 'string' ? { content: [{ type: 'text', text: out }] } : { content: [{ type: 'text', text: out.error }], isError: true }
        } catch (e) {
          return { content: [{ type: 'text', text: (e as Error).message }], isError: true }
        }
      }
      default:
        throw new RpcError(-32601, `Method not found: ${method}`)
    }
  }

  private reply(id: number | string | null, result: unknown, error?: { code: number; message: string }): void {
    this.send(JSON.stringify(error ? { jsonrpc: '2.0', id, error } : { jsonrpc: '2.0', id, result }))
  }
}

class RpcError extends Error {
  constructor(
    readonly code: number,
    message: string
  ) {
    super(message)
  }
}
