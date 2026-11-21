import type { CampaignProfile } from '../shared/profiles'

// The screen tree from docs/UI_DESIGN.md §2. Labels use era terms (White Cell = Game Master, S-3 Shop = BLUFOR
// TOC, Aggressor = OPFOR Commander, and so on; the glossary is in UI_DESIGN.md §1). IDs keep the role names used in
// the code and docs. Screens marked devOnly show the true world or the enemy's plans and
// are locked in Player mode.

export type Mode = 'dev' | 'player'

export interface ScreenDef {
  id: string
  label: string
  group: string
  purpose: string
  devOnly?: boolean
  built?: boolean
  // A sub-section shown indented under another screen.
  parent?: string
  // Briefing officer sub-sections (decision D17): the label comes from the campaign profile, e.g. "NILO Leads".
  briefer?: 'reports' | 'missions'
}

export const SCREENS: ScreenDef[] = [
  { id: 'dashboard', group: 'HQ', label: 'Dashboard', purpose: 'Every step of the campaign in order: what is done, what is next, and a button to get there.', built: true },
  { id: 'gm', group: 'Command', label: 'White Cell', purpose: 'Requests in, world events, and the Mission Builder that writes rw_import.txt.', devOnly: true },
  { id: 'blufor', group: 'Command', label: 'S-3 Shop', purpose: 'The mission brief for the team. Later also friendly priorities, intel requirements and mission requests.', built: true },
  { id: 'blufor-briefer', group: 'Command', parent: 'blufor', briefer: 'missions', label: 'Briefer Missions', purpose: 'Leads or taskings from the briefing officer.', built: true },
  { id: 'opfor', group: 'Command', label: 'Aggressor', purpose: 'The true enemy picture: forces by area and sites. Later also patrols, logistics and reactions.', devOnly: true, built: true },
  { id: 'operations', group: 'Operations', label: 'Operations', purpose: 'One cycle, start to finish: build the mission, write rw_import.txt, paste the results, debrief and close.', devOnly: true, built: true },
  { id: 'approvals', group: 'Operations', label: 'Approvals', purpose: 'Changes the AI has proposed, waiting for you to approve or reject.', devOnly: true, built: true },
  { id: 'exchange', group: 'Operations', label: 'Mission Exchange', purpose: 'Write rw_import.txt to the mission folder; paste #rwexport text back.', built: true },
  { id: 'intel', group: 'World', label: 'S-2 Shop (Intelligence)', purpose: 'What each side believes, kept apart from the truth.', built: true },
  { id: 'intel-briefer', group: 'World', parent: 'intel', briefer: 'reports', label: 'Briefer Reports', purpose: 'Graded intel reports from the briefing officer.', built: true },
  { id: 'theaters', group: 'World', label: 'Theaters & Areas', purpose: 'Theaters (groups of maps) and the named areas inside them.', built: true },
  { id: 'forces', group: 'World', label: 'Task Org. & Roster', purpose: 'Teams, the people roster (add a name at any time), bases and assets.', built: true },
  { id: 'assets', group: 'World', label: 'Enemy Assets', purpose: 'The classnames, variants and RW_2 systems this campaign\'s enemy uses.', devOnly: true, built: true },
  { id: 'map', group: 'World', label: 'Sit Map', purpose: 'Zones, routes and known positions, drawn from RW_2 map data.' },
  { id: 'timeline', group: 'World', label: 'Duty Log', purpose: 'Every change to the campaign world, with who made it and why; corrections.', built: true },
  { id: 'aar', group: 'Records', label: 'After Action Review', purpose: 'Results, debrief (friendly casualties) and adjudication per cycle.' },
  { id: 'ailog', group: 'Records', label: 'AI Decision History', purpose: 'Every call to the model in full, what it cost, and the spending limit per cycle.', devOnly: true, built: true },
  { id: 'maps', group: 'System', label: 'Map Library', purpose: 'Terrain data imported from RW_2 Map Index exports, one file per map.', built: true },
  { id: 'rules', group: 'System', label: 'Rules of Play', purpose: 'Your rules for the Game Master, the BLUFOR TOC and the OPFOR Commander.', devOnly: true, built: true },
  { id: 'registry', group: 'System', label: 'Module Registry', purpose: 'RW_2 instruction types and their parameters, read from the mod.', built: true },
  { id: 'settings', group: 'System', label: 'Settings', purpose: 'AI connection now; later the mission folder, autonomy, time rules and Player-mode policy.', built: true }
]

// "NILO Reports" / "Ops Officer Taskings" and so on; other screens keep their fixed label.
export function screenLabel(screen: ScreenDef, profile: CampaignProfile): string {
  if (!screen.briefer) return screen.label
  const { title, itemPlural } = profile.briefer
  return screen.briefer === 'reports' ? `${title} Reports` : `${title} ${itemPlural[0]!.toUpperCase()}${itemPlural.slice(1)}`
}

export const GROUPS = [...new Set(SCREENS.map((s) => s.group))]
