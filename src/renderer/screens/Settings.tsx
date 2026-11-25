import { useEffect, useState } from 'react'
import { AI_EFFORTS, AI_MODELS, AI_PROVIDERS, type AiEffort, type AiModelId, type AiSettings, type AiStatus, type AiTestResult } from '../../shared/ai'
import { MIN_PASSWORD, MODE_LABEL, type AccessMode, type CampaignAccess } from '../../shared/access'
import type { CampaignSummary } from '../../shared/campaign'
import { BUTTONS } from '../../shared/guide'
import { Busy } from '../Hourglass'

// The AI connection (step A): store a key, test it, choose the default model and effort, and switch AI on or off.
// It belongs to the app, not to a campaign, so it is on the main menu (Settings); Campaign Setup and the single
// mission show the same panel where they need the AI. Nothing here makes a billable AI call.
//
// Campaign passwords belong to one campaign and travel with its file, so they are on Campaign Setup (Dev mode).

// One row of the Campaign passwords panel: set, change or remove the password for one mode.
function PasswordRow({ campaign, which, isSet, onAccess }: { campaign: CampaignSummary; which: AccessMode; isSet: boolean; onAccess: (access: CampaignAccess) => void }) {
  const [first, setFirst] = useState('')
  const [second, setSecond] = useState('')
  const [message, setMessage] = useState<{ ok: boolean; text: string }>()

  const save = async (password: string | null) => {
    const result = await window.rwbm.setCampaignPassword(campaign.id, which, password)
    if (!result.ok) {
      setMessage({ ok: false, text: result.message })
      return
    }
    setFirst('')
    setSecond('')
    setMessage({ ok: true, text: password === null ? 'Password removed.' : 'Password set.' })
    onAccess(result.access)
  }

  const problem = first === '' ? undefined : first.length < MIN_PASSWORD ? `At least ${MIN_PASSWORD} characters.` : first !== second ? 'Type the same password twice.' : undefined
  const ready = first !== '' && problem === undefined

  return (
    <div className="result">
      <h2>
        {MODE_LABEL[which]} password: {isSet ? 'set' : 'not set'}
      </h2>
      <div className="field-row">
        <label className="field">
          {isSet ? 'New password' : 'Password'}
          <input type="password" autoComplete="new-password" value={first} onChange={(e) => setFirst(e.target.value)} />
        </label>
        <label className="field">
          Again
          <input type="password" autoComplete="new-password" value={second} onChange={(e) => setSecond(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && ready && void save(first)} />
        </label>
      </div>
      <div className="button-row">
        <button onClick={() => void save(first)} disabled={!ready}>
          {isSet ? 'Change password' : 'Set password'}
        </button>
        {isSet && (
          <button className="danger" onClick={() => window.confirm(`Remove the ${MODE_LABEL[which]} password from this campaign?`) && void save(null)}>
            Remove
          </button>
        )}
        {problem && second !== '' && <span className="issues error">✗ {problem}</span>}
        {message && !problem && <span className={message.ok ? 'ok' : 'issues error'}>{message.ok ? '✓' : '✗'} {message.text}</span>}
      </div>
    </div>
  )
}

export function CampaignPasswords({ campaign, mode }: { campaign: CampaignSummary; mode: AccessMode }) {
  const [access, setAccess] = useState<CampaignAccess>()

  useEffect(() => {
    void window.rwbm.campaignAccess(campaign.id).then(setAccess)
  }, [campaign.id])

  return (
    <section className="panel">
      <h1>Campaign passwords</h1>
      <p className="muted">
        For handing {campaign.name} to someone else. With a Dev mode password set, nobody opens the Game Master&apos;s screens
        without it, so a player you give the campaign to sees only their own side. A Player password, if you set one, is
        asked for before the campaign opens at all; the Dev mode password opens Player mode too. The passwords belong to
        this campaign and travel with its save file.
      </p>
      {mode !== 'dev' ? (
        <p>
          Dev mode password: {access?.dev ? 'set' : 'not set'}. Player password: {access?.player ? 'set' : 'not set'}. Passwords can
          only be changed in Dev mode.
        </p>
      ) : !access ? (
        <p className="muted">Loading…</p>
      ) : (
        <>
          <PasswordRow campaign={campaign} which="dev" isSet={access.dev} onAccess={setAccess} />
          <PasswordRow campaign={campaign} which="player" isSet={access.player} onAccess={setAccess} />
          {access.player && !access.dev && (
            <p className="warning-text">⚠ Without a Dev mode password, anyone who can open the campaign can switch to Dev mode.</p>
          )}
          <p className="muted">
            A forgotten password cannot be recovered, so keep a note of both. This locks the app&apos;s screens; the save file
            itself is not encrypted, so it will not stop someone who opens the file with other tools.
          </p>
        </>
      )}
    </section>
  )
}

// onChanged: told whenever the key or the settings change, so a screen showing whether the AI is ready can look again.
export function AiSettings({ onChanged }: { onChanged?: () => void }) {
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
      onChanged?.()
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
      onChanged?.()
      setTest(undefined)
      setMessage({ ok: true, text: 'Key removed.' })
    }
  }

  const update = async (change: Partial<AiSettings>) => {
    const result = await window.rwbm.updateAiSettings(change)
    if (result.ok) {
      setStatus(result.status)
      onChanged?.()
    }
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
            {BUTTONS.saveKey}
          </button>
          <button className="secondary" onClick={() => void runTest()} disabled={busy || !status.hasKey}>
            {busy && !keyInput ? <Busy>Testing…</Busy> : 'Test connection'}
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
