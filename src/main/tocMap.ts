import { ipcMain } from 'electron'
import { getGuidance } from '../shared/guidance'
import { mapLabel } from '../shared/maps'
import { knownSize } from '../shared/mapSets'
import { getProfile } from '../shared/profiles'
import { tocMapApi, type TocMapRepo } from '../shared/tocMapService'
import type { AccessService } from './access'
import type { MissionService } from './missionService'
import { BriefingStore } from './storage/briefingStore'
import type { CampaignStore } from './storage/campaignStore'
import type { MapStore } from './storage/mapStore'
import { TocMapStore } from './storage/tocMapStore'
import { WorldStore } from './storage/worldStore'

// A terrain that is not in the map library yet has no known size; the official sheets are both this size.
const DEFAULT_WORLD_SIZE = 20480

// The Tactical Operations Map over the campaign file. The rules are in shared/tocMap.ts and the checks in
// shared/tocMapService.ts; this gathers the players' own records for them and stores what people pin and draw.
export function tocMapRepo(campaigns: CampaignStore, maps: Pick<MapStore, 'get'>, missions: Pick<MissionService, 'operations' | 'workingTeamOf' | 'leadCycle'>, isGm: (campaignId: string) => boolean): TocMapRepo {
  const world = new WorldStore(campaigns)
  const briefing = new BriefingStore(campaigns)
  const store = new TocMapStore(campaigns)
  return {
    sources(id) {
      const campaign = campaigns.get(id)
      const state = campaign && world.state(id)
      if (!campaign || !state) return undefined
      const { reports, missions: items } = briefing.get(id)
      return { campaign, profile: getProfile(campaign.profileId), guidance: getGuidance(campaign.profileId), state, reports, items, operations: missions.operations(id), workingTeam: missions.workingTeamOf(id), leadCycle: missions.leadCycle(id) }
    },
    maps: (id) => (campaigns.get(id)?.maps ?? []).map((worldName) => ({ worldName, label: mapLabel(worldName), worldSize: maps.get(worldName)?.worldSize ?? knownSize(worldName) ?? DEFAULT_WORLD_SIZE })),
    isGm,
    pins: (id) => store.pins(id),
    addPin: (id, pin) => store.addPin(id, pin),
    updatePin: (id, noteId, change, at) => store.updatePin(id, noteId, change, at),
    removePin: (id, noteId) => store.removePin(id, noteId),
    strokes: (id) => store.strokes(id),
    addStrokes: (id, strokes, at) => store.addStrokes(id, strokes, at),
    removeStrokes: (id, ids) => store.removeStrokes(id, ids),
    wipe: (id, map, sheet) => store.wipe(id, map, sheet),
    strings: (id) => store.strings(id),
    addString: (id, string, at) => store.addString(id, string, at),
    removeString: (id, stringId) => store.removeString(id, stringId),
    setDetail: (id, what, markId, detail) => store.setDetail(id, what, markId, detail),
    replies: (id) => store.replies(id),
    addReply: (id, reply) => store.addReply(id, reply),
    removeReply: (id, replyId) => store.removeReply(id, replyId),
    links: (id) => store.links(id),
    addLink: (id, link) => store.addLink(id, link),
    removeLink: (id, linkId) => store.removeLink(id, linkId),
    archivedDays: (id) => store.archivedDays(id),
    setArchivedDays: (id, days) => store.setArchivedDays(id, days),
    dayOne: (id, clock) => store.dayOne(id, clock)
  }
}

export function registerTocMapIpc(campaigns: CampaignStore, maps: MapStore, missions: MissionService, access: AccessService): void {
  // The game master is whoever has the campaign open in Dev mode. Every argument is checked in tocMapApi.
  const api = tocMapApi(tocMapRepo(campaigns, maps, missions, (id) => access.modeOf(id) !== 'player'))
  ipcMain.handle('tocmap:view', (_e, id) => api.tocMap(id))
  ipcMain.handle('tocmap:pin', (_e, id, note) => api.pinMapNote(id, note))
  ipcMain.handle('tocmap:changeNote', (_e, id, noteId, change) => api.changeMapNote(id, noteId, change))
  ipcMain.handle('tocmap:removeNote', (_e, id, noteId) => api.removeMapNote(id, noteId))
  ipcMain.handle('tocmap:draw', (_e, id, strokes) => api.drawOnMap(id, strokes))
  ipcMain.handle('tocmap:erase', (_e, id, ids) => api.eraseFromMap(id, ids))
  ipcMain.handle('tocmap:wipe', (_e, id, map, sheet) => api.wipeMapSheet(id, map, sheet))
  ipcMain.handle('tocmap:string', (_e, id, string) => api.stringOnMap(id, string))
  ipcMain.handle('tocmap:pullString', (_e, id, stringId) => api.pullMapString(id, stringId))
  ipcMain.handle('tocmap:reply', (_e, id, reply) => api.replyOnMap(id, reply))
  ipcMain.handle('tocmap:archiveDays', (_e, id, days) => api.archiveMapDays(id, days))
}
