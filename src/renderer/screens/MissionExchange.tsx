import { useState } from 'react'
import type { ExportCheckResult, ImportInspectResult } from '../../shared/api'
import type { CampaignSummary } from '../../shared/campaign'
import type { Issue } from '../../shared/rw2/issues'

// Ground-work version of wireframe W7. There are no campaigns yet, so the export is checked against values typed
// here instead of the cycle in play, and imports can only be inspected, not written.

function IssueList({ issues }: { issues: Issue[] }) {
  if (issues.length === 0) return <p className="ok">✓ No problems found</p>
  return (
    <ul className="issues">
      {issues.map((issue, i) => (
        <li key={i} className={issue.level}>
          {issue.level === 'error' ? '✗' : '⚠'} {issue.message}
        </li>
      ))}
    </ul>
  )
}

export function MissionExchange({ campaign }: { campaign: CampaignSummary }) {
  const [text, setText] = useState('')
  const [campaignId, setCampaignId] = useState(campaign.id)
  const [map, setMap] = useState('')
  const [cycle, setCycle] = useState('')
  const [exportResult, setExportResult] = useState<ExportCheckResult>()
  const [importResult, setImportResult] = useState<ImportInspectResult>()

  const check = async () => {
    const expect = campaignId && map && cycle !== '' ? { campaignId, map, cycle: Number(cycle) } : undefined
    setExportResult(await window.rwbm.checkExport(text, expect))
  }

  const inspect = async () => {
    const result = await window.rwbm.inspectImportFile()
    if (result.status !== 'cancelled') setImportResult(result)
  }

  return (
    <div className="columns">
      <section className="panel">
        <h1>Outbound → rw_import.txt</h1>
        <p className="muted">
          Writing imports to a mission folder comes with campaigns. For now, open any rw_import.txt to see whether RW_2
          would load it. The file is only read.
        </p>
        <button onClick={inspect}>Inspect an import file…</button>
        {importResult && (
          <div className="result">
            <h2>{importResult.fileName ?? 'Import'}</h2>
            {importResult.header && (
              <p>
                Campaign <code>{importResult.header.campaignId}</code> · map <code>{importResult.header.map}</code> · cycle{' '}
                {importResult.header.cycle}
              </p>
            )}
            <IssueList issues={importResult.issues} />
            {importResult.instructions.length > 0 && (
              <table>
                <thead>
                  <tr>
                    <th>Type</th>
                    <th>ID</th>
                  </tr>
                </thead>
                <tbody>
                  {importResult.instructions.map((ins, i) => (
                    <tr key={i}>
                      <td>{ins.type}</td>
                      <td>{ins.id}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
            {importResult.settingsSections.length > 0 && <p>Settings: {importResult.settingsSections.join(', ')}</p>}
          </div>
        )}
      </section>

      <section className="panel">
        <h1>Inbound ← #rwexport</h1>
        <p className="muted">In Arma, log in as admin, type #rwexport, copy the text and paste it here.</p>
        <textarea
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder='[["header",[["type","export"],...'
          rows={10}
          spellCheck={false}
        />
        <fieldset>
          <legend>Check against (optional until campaigns exist)</legend>
          <label>
            Campaign ID <input value={campaignId} onChange={(e) => setCampaignId(e.target.value)} />
          </label>
          <label>
            Map <input value={map} onChange={(e) => setMap(e.target.value)} />
          </label>
          <label>
            Cycle <input type="number" value={cycle} onChange={(e) => setCycle(e.target.value)} />
          </label>
        </fieldset>
        <button onClick={check} disabled={text.trim() === ''}>
          Check
        </button>
        {exportResult && (
          <div className="result">
            {exportResult.header && (
              <p>
                Campaign <code>{exportResult.header.campaignId}</code> · map <code>{exportResult.header.map}</code> · cycle{' '}
                {exportResult.header.cycle}
              </p>
            )}
            <IssueList issues={exportResult.issues} />
            {exportResult.results.length > 0 && (
              <table>
                <thead>
                  <tr>
                    <th>ID</th>
                    <th>Type</th>
                    <th>Status</th>
                    <th>Own losses</th>
                    <th>Players killed</th>
                  </tr>
                </thead>
                <tbody>
                  {exportResult.results.map((r) => (
                    <tr key={r.id}>
                      <td>{r.id}</td>
                      <td>{r.type}</td>
                      <td>{r.status ?? '—'}</td>
                      <td>{r.kia ?? '—'}</td>
                      <td>{r.enemyKilled ?? '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
            {exportResult.contentHash && <p className="muted">Fingerprint {exportResult.contentHash.slice(0, 12)}…</p>}
          </div>
        )}
      </section>
    </div>
  )
}
