import { useEffect, useState } from 'react'
import { getAggressor } from '../../shared/aggressors'
import { startingCampaignAssets, type CampaignAssets } from '../../shared/assets/campaign'
import type { CampaignSummary } from '../../shared/campaign'
import { AssetEditor, badClassnames } from '../AssetEditor'
import { useUnsaved } from '../unsaved'

// Enemy Assets: this campaign's copy of its enemy's classnames, variants and unused systems, first set in the
// Campaign Creation Wizard. Changes apply to missions made after they are saved.

export function EnemyAssets({ campaign }: { campaign: CampaignSummary }) {
  const [saved, setSaved] = useState<CampaignAssets>()
  const [assets, setAssets] = useState<CampaignAssets>()
  const [message, setMessage] = useState<{ ok: boolean; text: string }>()

  useEffect(() => {
    void window.rwbm.campaignAssets(campaign.id).then((loaded) => {
      setSaved(loaded)
      setAssets(loaded)
    })
  }, [campaign.id])

  const changed = JSON.stringify(assets) !== JSON.stringify(saved)
  useUnsaved('the enemy assets', changed)
  if (!assets || !saved) return <div className="panel">Loading…</div>

  const save = async () => {
    const result = await window.rwbm.setCampaignAssets(campaign.id, assets)
    if (result.ok) {
      setSaved(result.assets)
      setAssets(result.assets)
      setMessage({ ok: true, text: 'Enemy assets saved.' })
    } else setMessage({ ok: false, text: result.message })
  }

  return (
    <section className="panel">
      <h1>Enemy Assets</h1>
      <p className="muted">
        What {getAggressor(campaign.aggressorId).label} field in this campaign. Missions are built only from the classnames and systems listed here.
      </p>
      <AssetEditor
        assets={assets}
        profileId={campaign.profileId}
        onChange={(next) => {
          setAssets(next)
          setMessage(undefined)
        }}
      />
      <div className="button-row">
        <button onClick={() => void save()} disabled={!changed || badClassnames(assets).length > 0}>
          Save
        </button>
        <button className="secondary" onClick={() => setAssets(saved)} disabled={!changed}>
          Undo Changes
        </button>
        <button
          className="secondary"
          onClick={() => {
            setAssets(startingCampaignAssets(campaign.aggressorId))
            setMessage(undefined)
          }}
        >
          Reset to the Faction Defaults
        </button>
      </div>
      {message && <p className={message.ok ? 'ok' : 'issues error'}>{message.ok ? '✓' : '✗'} {message.text}</p>}
    </section>
  )
}
