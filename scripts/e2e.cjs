// Starts the end-to-end campaign test (docs/E2E_TESTS.md) in Electron. Terminals inside VS Code set
// ELECTRON_RUN_AS_NODE, which would run the driver as plain Node with no Electron app; it is cleared here.
const { spawn } = require('node:child_process')
const { join } = require('node:path')
const electron = require('electron')

const env = { ...process.env }
delete env.ELECTRON_RUN_AS_NODE
const child = spawn(electron, [join(__dirname, '..', 'out', 'main', 'e2e.js'), ...process.argv.slice(2)], { stdio: 'inherit', env, cwd: join(__dirname, '..') })
child.on('close', (code) => process.exit(code ?? 1))
