import { JOB_LABELS } from '../../shared/aiJobs'
import type { CampaignSummary } from '../../shared/campaign'
import { ideasFor } from '../../shared/ideas'
import { getProfile } from '../../shared/profiles'
import { countryLabel, countryOf, mapLabel } from '../../shared/maps'
import { inForceWords, ROLE_LABELS, RULE_ROLES, RULES, ruleContext, rulesFor, SCOPE_LABELS, type Rule } from '../../shared/rules'
import { systemFor } from '../../shared/rw2/registry'

// Rules of Play: the campaign author's rules for the three AI roles, and below them the ideas each role may draw
// on. This screen only shows them; they are kept as data in src/shared/rules.json and src/shared/ideas.json.

const ROLE_NOTES = {
  gameMaster: 'The game master: drafts missions, sets up and advances the world, and evaluates results.',
  bluforToc: 'Your own staff: intel reports, leads and taskings, and the mission brief.',
  opforCommander: 'The enemy commander: decides what the enemy does between missions.'
} as const

function enforced(rule: Rule): string | undefined {
  const parts: string[] = []
  const forbid = rule.enforce?.forbidSystems
  if (forbid?.length) parts.push(`the app never offers ${forbid.map((id) => systemFor('instruction', id)?.label ?? id).join(', ')} to the AI and flags it in a mission`)
  const label = (ids: string[], joiner: string) => ids.map((id) => systemFor('instruction', id)?.label ?? id).join(joiner)
  const near = rule.enforce?.near
  if (near) {
    const limits = [near.minMetres !== undefined ? `closer than ${near.minMetres} m` : '', near.withinMetres !== undefined ? `beyond ${near.withinMetres} m` : ''].filter(Boolean).join(' or ')
    const when = near.when ? ` set to ${Object.entries(near.when).map(([k, v]) => `${k} ${String(v)}`).join(', ')}` : ''
    parts.push(`the app measures ${label(near.systems, ' and ')}${when} against the nearest objective and flags any ${limits}`)
  }
  const cover = rule.enforce?.cover
  if (cover) parts.push(`the app flags an objective with no ${label(cover.systems, ' or ')} within ${cover.withinMetres} m`)
  const count = rule.enforce?.maxCount
  if (count) parts.push(`the app flags a mission with more than ${count.max} ${label(count.systems, ' or ')}`)
  if (rule.enforce?.alone?.length) parts.push(`the app flags ${label(rule.enforce.alone, ' or ')} in a mission with any other objective`)
  if (rule.enforce?.needsTask) parts.push('the app flags a mission that gives the team no task of its own')
  if (rule.enforce?.onlyAfterDetected?.length) parts.push(`the app holds ${label(rule.enforce.onlyAfterDetected, ', ')} back from the AI until a team has been detected, and flags it before then`)
  return parts.length > 0 ? parts.join('; ') : undefined
}

export function Rules({ campaign }: { campaign: CampaignSummary }) {
  const profile = getProfile(campaign.profileId)
  // At the campaign's date and on its maps. A rule that holds only at other dates or in another country is listed
  // apart.
  const when = ruleContext(campaign.gameTime, campaign.maps)
  const inForce = rulesFor(campaign.profileId, undefined, when)
  const notNow = RULES.filter((r) => !inForce.includes(r) && (r.scope === 'overall' || r.scope === campaign.profileId))
  const elsewhere = RULES.filter((r) => !inForce.includes(r) && !notNow.includes(r))
  const ideas = ideasFor(campaign.profileId, undefined, { when })
  const countries = campaign.maps.map((m) => `${mapLabel(m)}: ${countryOf(m) ? countryLabel(countryOf(m)!) : 'no country (rules for one country do not apply)'}`)
  return (
    <>
      <section className="panel">
        <h1>Rules of Play</h1>
        <p className="muted">
          Your rules for the three AI roles. Each rule is given to the AI playing that role, word for word (a rule for one country is marked with its country). Rules marked as checked are also measured by the
          app, so they show under Check and send when a mission breaks one, whether the AI drafted it or you built it. A broken rule is a warning: you can
          overrule your own rules.
        </p>
        <p className="muted">
          This campaign is {profile.label}, so it follows the Overall rules and the {profile.label} rules. To add or change a rule, say it in plain words to
          Claude in the workspace; it is kept in <code>src/shared/rules.json</code>.
        </p>
        <p className="muted">
          A rule or idea may hold only between two dates on the campaign's clock, or only in one country, and is given to the AI only then and there (a
          country's rule is marked with its country and maps). The campaign's date is {campaign.gameTime.slice(0, 10)}. Its maps: {countries.join('; ')}.
        </p>
      </section>

      {RULE_ROLES.map((role) => {
        const rules = inForce.filter((r) => r.role === role)
        return (
          <section key={role} className="panel">
            <h1>{ROLE_LABELS[role]}</h1>
            <p className="muted">{ROLE_NOTES[role]}</p>
            {rules.length === 0 ? (
              <p className="muted">No rules yet.</p>
            ) : (
              <table>
                <thead>
                  <tr>
                    <th>Applies to</th>
                    <th>Rule</th>
                  </tr>
                </thead>
                <tbody>
                  {rules.map((rule) => (
                    <tr key={rule.id}>
                      <td>{SCOPE_LABELS[rule.scope]}</td>
                      <td>
                        {rule.text}
                        {inForceWords(rule) && <div className="muted">Holds {inForceWords(rule)}.</div>}
                        {enforced(rule) && <div className="muted">Checked: {enforced(rule)}.</div>}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </section>
        )
      })}

      <section className="panel">
        <h1>Ideas to draw on</h1>
        <p className="muted">
          Inspiration, not rules. Each AI role is given its ideas apart from your rules and told it may use one where it fits, change it, or leave it. The app
          never checks a mission against them. They are kept in <code>src/shared/ideas.json</code>.
        </p>
        {RULE_ROLES.map((role) => {
          const mine = ideas.filter((i) => i.role === role)
          return mine.length === 0 ? null : (
            <div key={role}>
              <h2>{ROLE_LABELS[role]}</h2>
              <table>
                <thead>
                  <tr>
                    <th>Applies to</th>
                    <th>Idea</th>
                  </tr>
                </thead>
                <tbody>
                  {mine.map((idea) => (
                    <tr key={idea.id}>
                      <td>{SCOPE_LABELS[idea.scope]}</td>
                      <td>
                        {idea.text}
                        <div className="muted">
                          From: {idea.from}.{inForceWords(idea) && ` Holds ${inForceWords(idea)}.`}{idea.jobs && ` Given only to: ${idea.jobs.map((j) => JOB_LABELS[j]).join(', ')}.`}
                          {idea.campaignOnly && ' Not given for a single mission.'}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )
        })}
      </section>

      {notNow.length > 0 && (
        <section className="panel">
          <h1>Not in force now</h1>
          <p className="muted">These hold at other dates or in another country, and are given to the AI once the campaign is there.</p>
          <table>
            <tbody>
              {notNow.map((rule) => (
                <tr key={rule.id}>
                  <td>
                    {SCOPE_LABELS[rule.scope]} · {ROLE_LABELS[rule.role]}
                  </td>
                  <td>
                    {rule.text}
                    <div className="muted">Holds {inForceWords(rule)}.</div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}

      {elsewhere.length > 0 && (
        <section className="panel">
          <h1>Rules for other campaigns</h1>
          <p className="muted">These do not apply to a {profile.label} campaign.</p>
          <table>
            <tbody>
              {elsewhere.map((rule) => (
                <tr key={rule.id}>
                  <td>
                    {SCOPE_LABELS[rule.scope]} · {ROLE_LABELS[rule.role]}
                  </td>
                  <td>{rule.text}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}
    </>
  )
}
