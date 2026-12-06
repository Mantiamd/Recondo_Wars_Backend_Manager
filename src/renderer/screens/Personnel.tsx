import { useEffect, useState } from 'react'
import type { CampaignSummary } from '../../shared/campaign'
import type { Personnel } from '../../shared/personnel'
import { pagesFromPersonnel, PersonnelPages, TheWall } from '../PersonnelView'

// Personnel (Team Room, docs/PLAYER_PAGES_PROPOSAL.md): every player's page and The Wall. A page's picture, roles
// and notes are the roster's, edited on the main menu's Roster screen; the record is worked out from the campaigns.
export function PersonnelScreen({ campaign }: { campaign: CampaignSummary }) {
  const [personnel, setPersonnel] = useState<Personnel>()
  const [loaded, setLoaded] = useState(false)

  useEffect(() => {
    setLoaded(false)
    void window.rwbm.personnel(campaign.id).then((p) => {
      setPersonnel(p)
      setLoaded(true)
    })
  }, [campaign.id])

  if (!loaded) return <section className="panel">Loading…</section>
  return (
    <>
      <section className="panel">
        <h2>Personnel</h2>
        <p className="muted">
          Everyone in this campaign. Pictures, roles and the notes on a page are kept on the Roster (main menu) and follow the player into every campaign;
          the record counts this campaign and all the others. Every team&apos;s board shows these pages, with the missions by name only on the player&apos;s
          own team&apos;s board.
        </p>
        {personnel ? <PersonnelPages pages={pagesFromPersonnel(personnel)} /> : <p className="muted">This campaign could not be read.</p>}
      </section>
      <section className="panel">
        <h2>The Wall</h2>
        <p className="muted">Every player in the group, and the times each has been killed across all campaigns.</p>
        <TheWall wall={personnel?.wall ?? []} />
      </section>
    </>
  )
}
