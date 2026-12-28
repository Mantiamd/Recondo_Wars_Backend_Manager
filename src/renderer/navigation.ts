import type { EndingView } from '../shared/ending'
import type { CampaignProfile } from '../shared/profiles'

// The screens of a campaign, in three groups (decision B19):
// - Campaign: the loop, in order. The user plays in the missions, so these show nothing of the enemy.
// - Team Room: what a soldier of the unit would have access to.
// - Game Master: the true world, the enemy and the AI's work. Marked devOnly, so locked in Player mode.
// What belongs to the app rather than one campaign (Settings, Map Library, Module Registry) is on the main menu.
// IDs keep the role names used in the code and docs.

export type Mode = 'dev' | 'player'

export interface ScreenDef {
  id: string
  label: string
  group: string
  purpose: string
  devOnly?: boolean
  // Listed only once the campaign has ended.
  onceEnded?: boolean
  // Listed in Player mode only while the enemy's side is released (otherSide.ts).
  onceReleased?: boolean
  // A sub-section shown indented under another screen.
  parent?: string
  // Briefing officer sub-sections (decision D17): the label comes from the campaign profile, e.g. "NILO Leads".
  briefer?: 'reports' | 'missions'
}

export const SCREENS: ScreenDef[] = [
  { id: 'dashboard', group: 'Campaign', label: 'Dashboard', purpose: 'Every step of the campaign in order: what is done, what is next, and a button to get there.' },
  { id: 'setup', group: 'Campaign', label: 'Campaign Setup', purpose: 'Done once: the AI connection, your team, the campaign world and your Arma mission folder.' },
  { id: 'after', group: 'Campaign', label: 'After Action', purpose: 'After a mission: paste the results, debrief and close the cycle.' },
  { id: 'ending', group: 'Campaign', label: 'Ending', purpose: 'How the campaign came out, once the game master has ended it.', onceEnded: true },
  { id: 'otherside', group: 'Campaign', label: 'The Other Side', purpose: 'What the enemy really had and thought, mission by mission, once the game master has released it.', onceEnded: true, onceReleased: true },

  { id: 'tocmap', group: 'Team Room', label: 'Operations Map', purpose: 'The map on the TOC wall: every grid you have been given, your own notes and grease pencil.' },
  { id: 'blufor', group: 'Team Room', label: 'S-3 Shop', purpose: 'Get the next mission, read the order and send the mission to the game.' },
  { id: 'blufor-briefer', group: 'Team Room', parent: 'blufor', briefer: 'missions', label: 'Briefer Missions', purpose: 'Leads or taskings from the briefing officer.' },
  { id: 'intel', group: 'Team Room', label: 'S-2 Shop', purpose: 'The enemy situation as your side holds it; submit spot reports.' },
  { id: 'intel-briefer', group: 'Team Room', parent: 'intel', briefer: 'reports', label: 'Briefer Reports', purpose: 'Graded intel reports from the briefing officer.' },
  { id: 'journal', group: 'Team Room', label: 'Unit Journal', purpose: 'The unit’s own record: the background you were briefed on, an entry for each mission and, once the campaign has ended, its final chapter.' },
  { id: 'personnel', group: 'Team Room', label: 'Personnel', purpose: 'Every player’s page: picture, roles, notes and service record, and The Wall.' },
  { id: 'forces', group: 'Team Room', label: 'Task Organization', purpose: 'Teams and the people in them (add or remove a name at any time), bases and assets.' },

  { id: 'approvals', group: 'Game Master', label: 'Approvals', purpose: 'What the AI proposed and what became of it; run a step by hand.', devOnly: true },
  { id: 'operations', group: 'Game Master', label: 'Mission Builder', purpose: 'The mission in full, with the enemy\'s placements: build or change it by hand, check it, debrief by hand.', devOnly: true },
  { id: 'opfor', group: 'Game Master', label: 'Aggressor', purpose: 'The true enemy picture: forces by area and sites.', devOnly: true },
  { id: 'assets', group: 'Game Master', label: 'Enemy Assets', purpose: 'The classnames, variants and RW_2 systems this campaign\'s enemy uses.', devOnly: true },
  { id: 'compositions', group: 'Game Master', label: 'Composition Library', purpose: 'The sites the Game Master may put on the map: what each is, what it may be used for and how it is laid out.', devOnly: true },
  { id: 'theaters', group: 'Game Master', label: 'Theaters & Areas', purpose: 'Theaters (groups of maps) and the named areas inside them.', devOnly: true },
  { id: 'plan', group: 'Game Master', label: 'Campaign Plan', purpose: 'Optional: the taskings the campaign should give in order, with directions and settings for this campaign alone.', devOnly: true },
  { id: 'record', group: 'Game Master', label: 'Campaign Record', purpose: 'The game master’s own account of the campaign: its background, the story so far and each mission as it really went.', devOnly: true },
  { id: 'timeline', group: 'Game Master', label: 'Duty Log', purpose: 'Every change to the campaign world, with who made it and why; corrections.', devOnly: true },
  { id: 'ailog', group: 'Game Master', label: 'AI Decision History', purpose: 'Every call to the model in full, what it cost, and the spending limit per cycle.', devOnly: true },
  { id: 'rules', group: 'Game Master', label: 'Rules of Play', purpose: 'Your rules for the Game Master, the BLUFOR TOC and the OPFOR Commander, and the ideas they may draw on.', devOnly: true },
  { id: 'players', group: 'Game Master', label: 'Player Access', purpose: 'The open web site your players read, the codes they need to write to it, and Discord.', devOnly: true },
  { id: 'exchange', group: 'Game Master', label: 'Mission Exchange', purpose: 'Check an rw_import.txt or #rwexport text by hand.', devOnly: true }
]

// "NILO Reports" / "Ops Officer Taskings", the intelligence shop and an ended campaign's two pages by the profile's
// own names, and so on; other screens keep their fixed label.
export function screenLabel(screen: ScreenDef, profile: CampaignProfile): string {
  if (screen.id === 'intel') return profile.terms.intelShop
  if (screen.id === 'ending') return profile.summaries.ended
  if (screen.id === 'otherside') return profile.summaries.otherSide
  if (!screen.briefer) return screen.label
  const { title, itemPlural } = profile.briefer
  return screen.briefer === 'reports' ? `${title} Reports` : `${title} ${itemPlural[0]!.toUpperCase()}${itemPlural.slice(1)}`
}

// Whether the sidebar lists a screen.
export const isListed = (screen: ScreenDef, mode: Mode, ending: EndingView | undefined): boolean =>
  (!screen.onceEnded || ending?.ended !== undefined) && (!screen.onceReleased || mode === 'dev' || ending?.released === true)

export const GROUPS = [...new Set(SCREENS.map((s) => s.group))]
