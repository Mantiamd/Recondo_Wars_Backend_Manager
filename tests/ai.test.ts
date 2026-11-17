import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import Anthropic from '@anthropic-ai/sdk'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { KeyStore, type Cipher } from '../src/main/ai/keyStore'
import { describeAnthropicError } from '../src/main/ai/provider'
import { AiSettingsStore } from '../src/main/ai/settingsStore'
import { cleanAiSettings, cleanApiKey, DEFAULT_AI_SETTINGS, keyHint } from '../src/shared/ai'

const GOOD_KEY = 'sk-ant-api03-abcdefghijklmnopqrstuvwxyz-1234'

// Stands in for Electron's safeStorage: reversible, but never the plain key on disk.
const fakeCipher = (available = true): Cipher => ({
  isAvailable: () => available,
  encrypt: (plain) => Buffer.from(plain.split('').reverse().join(''), 'utf8'),
  decrypt: (encrypted) => encrypted.toString('utf8').split('').reverse().join('')
})

describe('API key checks', () => {
  it('accepts a pasted key, trimming the ends', () => {
    expect(cleanApiKey(`  ${GOOD_KEY}\n`)).toEqual({ key: GOOD_KEY })
  })

  it.each([
    ['empty', '', /Paste/],
    ['not text', 42, /Paste/],
    ['spaces inside', 'sk-ant-abc def-ghijklmnopqrstuvwxyz', /spaces/],
    ['wrong prefix', 'sk-proj-abcdefghijklmnopqrstuvwxyz', /sk-ant-/],
    ['too short', 'sk-ant-abc', /complete/]
  ])('rejects a key that is %s', (_label, key, problem) => {
    const result = cleanApiKey(key)
    expect('problem' in result && result.problem).toMatch(problem)
  })

  it('shows only the last four characters', () => {
    expect(keyHint(GOOD_KEY)).toBe('…1234')
  })
})

describe('AI settings', () => {
  it('defaults to Claude Opus 5.5 at medium effort, switched off', () => {
    expect(DEFAULT_AI_SETTINGS).toEqual({ enabled: false, provider: 'anthropic', model: 'claude-opus-5-5', effort: 'medium' })
  })

  it('applies valid changes and ignores invalid ones', () => {
    const next = cleanAiSettings({ enabled: true, model: 'gpt-x', effort: 'xhigh', provider: 'other' })
    expect(next).toEqual({ ...DEFAULT_AI_SETTINGS, enabled: true, effort: 'xhigh' })
  })
})

describe('KeyStore and AiSettingsStore', () => {
  let dir: string
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'rwbm-ai-'))
  })
  afterEach(() => rmSync(dir, { recursive: true, force: true }))

  it('saves the key encrypted, reads it back, and removes it', () => {
    const file = join(dir, 'ai', 'api-key.bin')
    const store = new KeyStore(file, fakeCipher())
    expect(store.has()).toBe(false)
    store.save(GOOD_KEY)
    expect(store.has()).toBe(true)
    expect(readFileSync(file, 'utf8')).not.toContain(GOOD_KEY)
    expect(store.load()).toBe(GOOD_KEY)
    expect(store.hint()).toBe('…1234')
    store.remove()
    expect(existsSync(file)).toBe(false)
    expect(store.load()).toBeUndefined()
  })

  it('refuses to save without encryption rather than writing plain text', () => {
    const file = join(dir, 'api-key.bin')
    const store = new KeyStore(file, fakeCipher(false))
    expect(() => store.save(GOOD_KEY)).toThrow(/encryption/)
    expect(existsSync(file)).toBe(false)
  })

  it('reports an undecryptable key as unreadable', () => {
    const file = join(dir, 'api-key.bin')
    writeFileSync(file, 'garbage')
    const store = new KeyStore(file, { ...fakeCipher(), decrypt: () => { throw new Error('wrong account') } })
    expect(store.has()).toBe(true)
    expect(store.load()).toBeUndefined()
    expect(store.hint()).toBeUndefined()
  })

  it('persists AI settings and falls back to defaults on a damaged file', () => {
    const file = join(dir, 'ai', 'settings.json')
    const store = new AiSettingsStore(file)
    expect(store.load()).toEqual(DEFAULT_AI_SETTINGS)
    store.update({ enabled: true, effort: 'max' })
    expect(new AiSettingsStore(file).load()).toMatchObject({ enabled: true, effort: 'max' })
    writeFileSync(file, '{not json')
    expect(store.load()).toEqual(DEFAULT_AI_SETTINGS)
  })
})

describe('connection test messages', () => {
  const err = (status: number) => Anthropic.APIError.generate(status, { type: 'error', error: { type: 'x', message: 'm' } }, 'm', new Headers())

  it.each([
    [401, /rejected the key/],
    [403, /permission/],
    [404, /claude-opus-5-5 is not available/],
    [429, /rate limiting/],
    [402, /no credit/],
    [500, /error \(500\)/]
  ])('explains HTTP %i in plain words', (status, text) => {
    expect(describeAnthropicError(err(status), 'claude-opus-5-5')).toMatch(text)
  })

  it('explains a network failure', () => {
    expect(describeAnthropicError(new Anthropic.APIConnectionError({ message: 'down' }), 'claude-opus-5-5')).toMatch(/Could not reach/)
  })
})
