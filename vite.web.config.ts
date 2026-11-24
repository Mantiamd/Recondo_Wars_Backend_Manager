import { resolve } from 'node:path'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// The players' page (src/web), published to GitHub Pages by Player Access. Relative paths, so it works at
// https://<owner>.github.io/<repository>/.
export default defineConfig({
  root: resolve(__dirname, 'src/web'),
  base: './',
  plugins: [react()],
  build: {
    outDir: resolve(__dirname, 'out/web'),
    emptyOutDir: true,
    // The map sheets are files of their own, never inlined.
    assetsInlineLimit: 0
  }
})
