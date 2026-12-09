// Starts the agent entry (src/main/agent): the app with no window, serving the game master's tools to a Claude agent.
// Claude Code starts it through .mcp.json and talks Model Context Protocol on this script's stdin and stdout; build
// first with `npm run build`. Electron's main process on Windows cannot read stdin, so this script relays the protocol
// to it over a named pipe on this computer only (a socket file elsewhere), taken by the one app it starts and then
// closed to any other. Electron's own stdout goes to stderr, so the protocol stream carries nothing else.
// Terminals inside VS Code set ELECTRON_RUN_AS_NODE, which would run the app as plain Node; it is cleared here.
const { spawn } = require('node:child_process')
const { randomBytes } = require('node:crypto')
const { existsSync, rmSync } = require('node:fs')
const net = require('node:net')
const { tmpdir } = require('node:os')
const { join } = require('node:path')
const electron = require('electron')

const entry = join(__dirname, '..', 'out', 'main', 'agent.js')
if (!existsSync(entry)) {
  process.stderr.write('The agent is not built yet: run npm run build in the Recondo Wars Backend Manager folder first.\n')
  process.exit(1)
}

const name = `rwbm-agent-${process.pid}-${randomBytes(8).toString('hex')}`
const pipe = process.platform === 'win32' ? `\\\\.\\pipe\\${name}` : join(tmpdir(), `${name}.sock`)
let child
const server = net.createServer((socket) => {
  // One app, one connection: no one else may join.
  server.close()
  process.stdin.pipe(socket)
  socket.pipe(process.stdout)
  socket.on('error', () => {})
})
server.listen(pipe, () => {
  const env = { ...process.env, RWBM_AGENT_PIPE: pipe }
  delete env.ELECTRON_RUN_AS_NODE
  child = spawn(electron, [entry, '--agent'], { stdio: ['ignore', 'pipe', 'inherit'], env, cwd: join(__dirname, '..') })
  child.stdout.pipe(process.stderr)
  child.on('close', (code) => {
    if (process.platform !== 'win32') rmSync(pipe, { force: true })
    process.exit(code ?? 1)
  })
})
process.on('SIGTERM', () => child?.kill())
