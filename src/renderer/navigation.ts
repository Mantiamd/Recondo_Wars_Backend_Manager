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
}

export const SCREENS: ScreenDef[] = [
  { id: 'dashboard', group: 'HQ', label: 'Dashboard', purpose: 'Cycle state, action items, objectives, friendly and enemy picture.' },
  { id: 'gm', group: 'Command', label: 'White Cell', purpose: 'Requests in, world events, and the Mission Builder that writes rw_import.txt.', devOnly: true },
  { id: 'blufor', group: 'Command', label: 'S-3 Shop', purpose: 'Friendly priorities, intel requirements, operational planning and mission requests.' },
  { id: 'opfor', group: 'Command', label: 'Aggressor', purpose: 'Enemy deployments, patrols, logistics and reactions.', devOnly: true },
  { id: 'operations', group: 'Operations', label: 'Operations', purpose: 'Every mission from draft to closed.' },
  { id: 'approvals', group: 'Operations', label: 'Approvals', purpose: 'All Level 2 and 3 decisions from every agent in one queue.' },
  { id: 'exchange', group: 'Operations', label: 'Mission Exchange', purpose: 'Write rw_import.txt to the mission folder; paste #rwexport text back.', built: true },
  { id: 'intel', group: 'World', label: 'S-2 Shop (Intelligence)', purpose: 'Knowledge records for the current lens.' },
  { id: 'forces', group: 'World', label: 'Task Org. & Roster', purpose: 'Order of battle, assets and the people roster (add a name at any time).' },
  { id: 'map', group: 'World', label: 'Sit Map', purpose: 'Zones, routes and known positions, drawn from RW_2 map data.' },
  { id: 'timeline', group: 'World', label: 'Duty Log', purpose: 'Campaign clock, events and scheduled events.' },
  { id: 'aar', group: 'Records', label: 'After Action Review', purpose: 'Results, debrief (friendly casualties) and adjudication per cycle.' },
  { id: 'ailog', group: 'Records', label: 'AI Decision History', purpose: 'Every agent decision with reasoning, sources and approval.' },
  { id: 'registry', group: 'System', label: 'Module Registry', purpose: 'RW_2 instruction types and their parameters, read from the mod.' },
  { id: 'settings', group: 'System', label: 'Settings', purpose: 'AI connection now; later the mission folder, autonomy, time rules and Player-mode policy.', built: true }
]

export const GROUPS = [...new Set(SCREENS.map((s) => s.group))]
