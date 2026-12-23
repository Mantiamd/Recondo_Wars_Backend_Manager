import { defineConfig } from 'vitest/config'

// The tests that run whole campaigns take seconds each, and longer when the PC is busy: the default limits (5 and 10
// seconds) fail them for being slow, not for being wrong.
export default defineConfig({
  test: {
    include: ['tests/**/*.test.{ts,tsx}'],
    globalSetup: ['tests/seedMaps.setup.ts'],
    testTimeout: 60_000,
    hookTimeout: 60_000
  }
})
