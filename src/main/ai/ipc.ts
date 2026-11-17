import { ipcMain } from 'electron'
import { cleanApiKey, type AiActionResult, type AiStatus, type AiTestResult } from '../../shared/ai'
import type { KeyStore } from './keyStore'
import { PROVIDERS } from './provider'
import type { AiSettingsStore } from './settingsStore'

// AI connection handlers. The key arrives from the renderer once, when pasted, and is never sent back.
export function registerAiIpc(keys: KeyStore, settings: AiSettingsStore): void {
  const status = (): AiStatus => ({
    settings: settings.load(),
    hasKey: keys.has(),
    keyHint: keys.hint(),
    encryptionAvailable: keys.encryptionAvailable()
  })

  ipcMain.handle('ai:status', (): AiStatus => status())

  ipcMain.handle('ai:setKey', (_event, raw: unknown): AiActionResult => {
    const checked = cleanApiKey(raw)
    if ('problem' in checked) return { ok: false, message: checked.problem }
    try {
      keys.save(checked.key)
      return { ok: true, status: status() }
    } catch (e) {
      return { ok: false, message: (e as Error).message }
    }
  })

  ipcMain.handle('ai:removeKey', (): AiActionResult => {
    keys.remove()
    return { ok: true, status: status() }
  })

  ipcMain.handle('ai:updateSettings', (_event, change: unknown): AiActionResult => {
    settings.update(change)
    return { ok: true, status: status() }
  })

  ipcMain.handle('ai:testConnection', async (): Promise<AiTestResult> => {
    const key = keys.load()
    if (!key) {
      return { ok: false, message: keys.has() ? 'The saved key could not be decrypted on this Windows account. Remove it and paste it again.' : 'Paste and save an API key first.' }
    }
    const { provider, model } = settings.load()
    return PROVIDERS[provider].testConnection(key, model)
  })
}
