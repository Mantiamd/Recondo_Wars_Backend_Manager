import react from '@vitejs/plugin-react'
import { defineConfig } from 'electron-vite'

export default defineConfig({
  main: {
    build: {
      rollupOptions: {
        // e2e: the end-to-end campaign test driver (npm run e2e), never started by the app.
        // agent: the game master tools for a Claude agent (npm run agent, .mcp.json), never started by the app.
        input: { index: 'src/main/index.ts', e2e: 'src/main/e2e/index.ts', agent: 'src/main/agent/index.ts' }
      }
    }
  },
  preload: {},
  renderer: {
    plugins: [react()]
  }
})
