import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { cleanAiSettings, DEFAULT_AI_SETTINGS, type AiSettings } from '../../shared/ai'

// App-wide AI preferences (not per campaign), as JSON beside the app's other data. Holds no secrets.
export class AiSettingsStore {
  constructor(private readonly file: string) {}

  load(): AiSettings {
    if (!existsSync(this.file)) return { ...DEFAULT_AI_SETTINGS }
    try {
      return cleanAiSettings(JSON.parse(readFileSync(this.file, 'utf8')))
    } catch {
      return { ...DEFAULT_AI_SETTINGS }
    }
  }

  update(change: unknown): AiSettings {
    const next = cleanAiSettings(change, this.load())
    mkdirSync(dirname(this.file), { recursive: true })
    writeFileSync(this.file, JSON.stringify(next, null, 2))
    return next
  }
}
