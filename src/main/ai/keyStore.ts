import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { keyHint } from '../../shared/ai'

// The API key, encrypted at rest. In the app the cipher is Electron's safeStorage, which on Windows uses DPAPI so
// only this Windows account can decrypt it. The key is never written in plain text, never sent to the renderer and
// never stored in a campaign, so copying or sharing a campaign never shares the key.

export interface Cipher {
  isAvailable(): boolean
  encrypt(plain: string): Buffer
  decrypt(encrypted: Buffer): string
}

export class KeyStore {
  constructor(
    private readonly file: string,
    private readonly cipher: Cipher
  ) {}

  encryptionAvailable(): boolean {
    return this.cipher.isAvailable()
  }

  has(): boolean {
    return existsSync(this.file)
  }

  // Refuses rather than falling back to plain text when encryption is unavailable.
  save(key: string): void {
    if (!this.cipher.isAvailable()) throw new Error('Windows could not provide encryption for the key, so it was not saved.')
    mkdirSync(dirname(this.file), { recursive: true })
    writeFileSync(this.file, this.cipher.encrypt(key))
  }

  // undefined when there is no key or it can no longer be decrypted (e.g. copied from another Windows account).
  load(): string | undefined {
    if (!this.has() || !this.cipher.isAvailable()) return undefined
    try {
      return this.cipher.decrypt(readFileSync(this.file))
    } catch {
      return undefined
    }
  }

  hint(): string | undefined {
    const key = this.load()
    return key ? keyHint(key) : undefined
  }

  remove(): void {
    rmSync(this.file, { force: true })
  }
}
