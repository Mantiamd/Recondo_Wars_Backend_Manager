import { useEffect, useState } from 'react'
import { AI_EFFORTS, AI_MODELS, AI_PROVIDERS, type AiEffort, type AiModelId, type AiSettings, type AiStatus, type AiTestResult } from '../../shared/ai'

// Settings screen. For now it holds the AI connection (step A): store a key, test it, choose the default model
// and effort, and switch AI on or off. Nothing here makes a billable AI call.

export function Settings() {
  const [status, setStatus] = useState<AiStatus>()
  const [keyInput, setKeyInput] = useState('')
  const [message, setMessage] = useState<{ ok: boolean; text: string }>()
  const [test, setTest] = useState<AiTestResult>()
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    void window.rwbm.aiStatus().then(setStatus)
  }, [])

  const saveKey = async () => {
    setBusy(true)
    setTest(undefined)
    const result = await window.rwbm.setAiKey(keyInput)
    setBusy(false)
    if (result.ok) {
      setStatus(result.status)
      setKeyInput('')
      setMessage({ ok: true, text: 'Key saved, encrypted for this Windows account. Use Test connection to check it.' })
    } else {
      setMessage({ ok: false, text: result.message })
    }
  }

  const removeKey = async () => {
    if (!window.confirm('Remove the saved API key from this computer?')) return
    const result = await window.rwbm.removeAiKey()
    if (result.ok) {
      setStatus(result.status)
      setTest(undefined)
      setMessage({ ok: true, text: 'Key removed.' })
    }
  }

  const update = async (change: Partial<AiSettings>) => {
    const result = await window.rwbm.updateAiSettings(change)
    if (result.ok) setStatus(result.status)
  }

  const runTest = async () => {
    setBusy(true)
    setTest(undefined)
    setTest(await window.rwbm.testAiConnection())
    setBusy(false)
  }

  if (!status) return <div className="panel">Loading…</div>
  const { settings } = status

  return (
    <div className="columns">
      <section className="panel">
        <h1>AI connection</h1>
        <p className="muted">
          The White Cell, S-3 Shop and Aggressor can use Claude to plan and write orders. That needs an Anthropic API key,
          created at platform.claude.com and billed by Anthropic per use. A Claude.ai chat subscription is separate and
          cannot be used here.
        </p>

        <table>
          <tbody>
            <tr>
              <th>Provider</th>
              <td>
                <select value={settings.provider} onChange={(e) => void update({ provider: e.target.value as AiSettings['provider'] })}>
                  {AI_PROVIDERS.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.label}
                    </option>
                  ))}
                </select>
              </td>
            </tr>
            <tr>
              <th>API key</th>
              <td>{status.hasKey ? <>Saved <code>{status.keyHint ?? '(cannot be read on this account)'}</code></> : 'Not set'}</td>
            </tr>
          </tbody>
        </table>

        {!status.encryptionAvailable && (
          <p className="issues error">✗ Windows cannot encrypt data for this account right now, so a key cannot be saved.</p>
        )}

        <label className="field">
          {status.hasKey ? 'Replace key' : 'Paste key'}
          <input
            type="password"
            autoComplete="off"
            spellCheck={false}
            value={keyInput}
            onChange={(e) => setKeyInput(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && keyInput.trim() !== '' && void saveKey()}
            placeholder="sk-ant-…"
          />
        </label>
        <div className="button-row">
          <button onClick={() => void saveKey()} disabled={busy || keyInput.trim() === '' || !status.encryptionAvailable}>
            Save key
          </button>
          <button className="secondary" onClick={() => void runTest()} disabled={busy || !status.hasKey}>
            {busy && !keyInput ? 'Testing…' : 'Test connection'}
          </button>
          {status.hasKey && (
            <button className="danger" onClick={() => void removeKey()} disabled={busy}>
              Remove key
            </button>
          )}
        </div>

        {message && <p className={message.ok ? 'ok' : 'issues error'}>{message.ok ? '✓' : '✗'} {message.text}</p>}
        {test && <p className={test.ok ? 'ok' : 'issues error'}>{test.ok ? '✓' : '✗'} {test.message}</p>}

        <p className="muted">
          The key is stored only on this computer, encrypted with your Windows account. It is never put in a campaign file,
          an rw_import.txt or a log, so sharing a campaign never shares the key. The connection test looks up the model and
          is not billed.
        </p>
      </section>

      <section className="panel">
        <h1>AI use</h1>
        <label className="field-inline">
          <input type="checkbox" checked={settings.enabled} onChange={(e) => void update({ enabled: e.target.checked })} />
          Use AI in campaigns
        </label>
        <p className="muted">With AI off, every part of the app works by hand and no AI calls are made.</p>

        <label className="field">
          Model
          <select value={settings.model} onChange={(e) => void update({ model: e.target.value as AiModelId })}>
            {AI_MODELS.map((m) => (
              <option key={m.id} value={m.id}>
                {m.label}
              </option>
            ))}
          </select>
        </label>

        <label className="field">
          Effort (how hard the model thinks; higher costs more)
          <select value={settings.effort} onChange={(e) => void update({ effort: e.target.value as AiEffort })}>
            {AI_EFFORTS.map((effort) => (
              <option key={effort} value={effort}>
                {effort}
              </option>
            ))}
          </select>
        </label>

        <p className="muted">
          When AI is used, the campaign details in each request are sent to Anthropic to be processed. Spending limits and a
          model choice per role come in a later step.
        </p>
      </section>
    </div>
  )
}
