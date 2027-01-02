import { isWorldChange, checkProposal, estimateCost, evaluateResultsRequest, readEvaluation, type AiRun, type AiView, type Proposal, type ProposedChange } from '../shared/aiJobs'
import { cleanPassword, MODE_LABEL, type AccessMode, type CampaignAccess } from '../shared/access'
import { startingGameTime } from '../shared/mission'
import { getProfile } from '../shared/profiles'
import { cleanCampaignAssets, startingCampaignAssets, type CampaignAssets } from '../shared/assets/campaign'
import { cleanAiSettings, cleanApiKey, DEFAULT_AI_SETTINGS, keyHint, type AiSettings, type AiStatus } from '../shared/ai'
import type { MissionResult, MissionView, RwbmApi, WorldResult, WorldView } from '../shared/api'
import { advanceGameTime, checkImport, cleanDebrief, cleanMission, emptyMission, formatGameTime, resultRows, type Mission, type MissionContext } from '../shared/mission'
import { checkExport, readExport } from '../shared/rw2/exportDocument'
import { hasErrors } from '../shared/rw2/issues'
import { addNote, annotate, applyChange, applyCorrection, defaultTheater, emptyWorldData, isPatrolTeam, type Applied, type WorldData } from '../shared/world'
import type { BriefingData } from '../shared/briefing'
import { briefingApi } from '../shared/briefingService'
import { cleanNewCampaign, deleteConfirmed, makeCampaignId, type CampaignSummary } from '../shared/campaign'
import { error } from '../shared/rw2/issues'
import { getGuidance } from '../shared/guidance'
import { mapLabel } from '../shared/maps'
import { knownSize } from '../shared/mapSets'
import { baseChangesFromResults, homeBasesIn, takeHomeBases } from '../shared/homeBases'
import { operationsOf, type MapLink, type MapReply, type MapString, type PinnedNote, type Stroke } from '../shared/tocMap'
import { tocMapApi } from '../shared/tocMapService'

// When the renderer is opened in a plain browser (the dev server URL) there is no Electron preload, so
// window.rwbm is missing. This stand-in lets the screens be previewed there: campaigns live in memory and vanish on
// reload, and anything that needs the main process says so instead of crashing.
export function installBrowserPreview(): void {
  if (window.rwbm) return
  const unavailable = error('Not available in a browser preview: start the app with npm run dev.')
  const campaigns: CampaignSummary[] = []
  let aiSettings: AiSettings = { ...DEFAULT_AI_SETTINGS }
  let aiKeyHint: string | undefined
  const aiStatus = (): AiStatus => ({ settings: aiSettings, hasKey: aiKeyHint !== undefined, keyHint: aiKeyHint, encryptionAvailable: true })

  // Briefing data per campaign, with one running ID per table as SQLite would give.
  const briefings = new Map<string, BriefingData>()
  let nextId = 1
  const briefingOf = (id: string): BriefingData => {
    if (!briefings.has(id)) briefings.set(id, { reports: [], missions: [] })
    return briefings.get(id)!
  }
  const snapshot = (id: string): BriefingData => {
    const b = briefingOf(id)
    return { reports: [...b.reports], missions: b.missions.map((m) => ({ ...m })) }
  }
  const briefing = briefingApi({
    campaign: (id) => campaigns.find((c) => c.id === id),
    get: snapshot,
    // The preview has no missions of its own to judge leads by.
    leadCycle: (id) => campaigns.find((c) => c.id === id)?.cycle ?? 0,
    addReport: (id, report) => {
      briefingOf(id).reports.unshift({ ...report, id: nextId++ })
      return snapshot(id)
    },
    addMission: (id, item) => {
      briefingOf(id).missions.unshift({ ...item, id: nextId++ })
      return snapshot(id)
    },
    updateMission: (id, itemId, change) => {
      const item = briefingOf(id).missions.find((m) => m.id === itemId)
      if (item) Object.assign(item, change)
      return snapshot(id)
    },
    remove: (id, kind, itemId) => {
      const b = briefingOf(id)
      if (kind === 'report') b.reports = b.reports.filter((r) => r.id !== itemId)
      else b.missions = b.missions.filter((m) => m.id !== itemId)
      return snapshot(id)
    }
  })

  const campaignAssets = new Map<string, CampaignAssets>()

  const passwords = new Map<string, Partial<Record<AccessMode, string>>>()
  const entered = new Map<string, AccessMode>()
  const accessOf = (id: string): CampaignAccess => ({ dev: passwords.get(id)?.dev !== undefined, player: passwords.get(id)?.player !== undefined })

  // The campaign world, kept in memory and run by the same rules as the app.
  const worlds = new Map<string, WorldData>()
  const view = (data: WorldData): WorldView => ({ state: data.state, events: annotate(data.events) })
  const worldOf = (campaign: CampaignSummary): WorldData => {
    let data = worlds.get(campaign.id) ?? emptyWorldData()
    data = defaultTheater(data, campaign, new Date())?.data ?? data
    worlds.set(campaign.id, data)
    return data
  }
  const changeWorldOf = (id: string, step: (data: WorldData, campaign: CampaignSummary) => Applied): WorldResult => {
    const campaign = campaigns.find((c) => c.id === id)
    if (!campaign) return { ok: false, message: 'Not found.' }
    try {
      const { data } = step(worldOf(campaign), campaign)
      worlds.set(id, data)
      return { ok: true, ...view(data) }
    } catch (e) {
      return { ok: false, message: (e as Error).message }
    }
  }

  // The manual loop, in memory and without the disk: no mission folder and no rw_import.txt.
  const missions = new Map<string, { mission: Mission; exports: { at: string; text: string }[] }>()
  const missionContext = (campaign: CampaignSummary): MissionContext => ({ campaign, assets: campaignAssets.get(campaign.id) ?? startingCampaignAssets(campaign.aggressorId), profileId: campaign.profileId })
  const note = (campaign: CampaignSummary, summary: string) => worlds.set(campaign.id, addNote(worldOf(campaign), campaign.cycle, summary, { actor: 'human' }, new Date()).data)
  const missionOf = (campaign: CampaignSummary) => {
    let held = missions.get(campaign.id)
    if (!held) missions.set(campaign.id, (held = { mission: emptyMission(campaign.cycle + 1, campaign.maps[0] ?? ''), exports: [] }))
    return held
  }
  const missionView = (id: string): MissionView | undefined => {
    const campaign = campaigns.find((c) => c.id === id)
    if (!campaign) return undefined
    const { mission, exports } = missionOf(campaign)
    const latest = exports[exports.length - 1]
    const doc = latest && readExport(latest.text).doc
    return {
      campaign: { ...campaign },
      mission,
      time: campaign.gameTime,
      teams: [],
      activeItems: 0,
      issues: mission.status === 'draft' ? checkImport(mission, missionContext(campaign)) : [],
      results: doc ? resultRows(mission, doc, worldOf(campaign).state) : [],
      afterAction: undefined,
      resultsPastedAt: latest?.at,
      pastes: exports.length
    }
  }
  const missionStep = (id: string, fn: (held: { mission: Mission; exports: { at: string; text: string }[] }, campaign: CampaignSummary) => string | void): MissionResult => {
    const campaign = campaigns.find((c) => c.id === id)
    if (!campaign) return { ok: false, message: 'Not found.' }
    try {
      const problem = fn(missionOf(campaign), campaign)
      return problem ? { ok: false, message: problem } : { ok: true, ...missionView(id)! }
    } catch (e) {
      return { ok: false, message: (e as Error).message }
    }
  }

  const ai = new Map<string, { runs: AiRun[]; proposals: Proposal[]; limit: number | null }>()
  const aiOf = (id: string) => {
    let held = ai.get(id)
    if (!held) ai.set(id, (held = { runs: [], proposals: [], limit: null }))
    return held
  }
  const aiViewOf = (id: string): AiView | undefined => {
    const campaign = campaigns.find((c) => c.id === id)
    if (!campaign) return undefined
    const held = aiOf(id)
    return {
      ready: true,
      worldDue: false,
      model: 'browser-preview',
      runs: held.runs,
      proposals: held.proposals,
      cycle: campaign.cycle,
      cycleCost: held.runs.filter((r) => r.billedCycle === campaign.cycle).reduce((sum, r) => sum + r.cost, 0),
      cycleLimit: held.limit
    }
  }

  // The operations map, in memory: the same rules, with the preview's own world, briefing and mission behind it.
  const pins = new Map<string, PinnedNote[]>()
  const strokes = new Map<string, Stroke[]>()
  const strings = new Map<string, MapString[]>()
  const replies = new Map<string, MapReply[]>()
  const links = new Map<string, MapLink[]>()
  const archived = new Map<string, number[]>()
  const dayOnes = new Map<string, string>()
  let nextMapId = 1
  const tocMap = tocMapApi({
    sources: (id) => {
      const campaign = campaigns.find((c) => c.id === id)
      if (!campaign) return undefined
      const held = missions.get(id)
      const b = snapshot(id)
      return { campaign, profile: getProfile(campaign.profileId), guidance: getGuidance(campaign.profileId), state: worldOf(campaign).state, reports: b.reports, items: b.missions, operations: operationsOf(held ? [held.mission] : []).map((mission) => ({ mission })) }
    },
    maps: (id) => (campaigns.find((c) => c.id === id)?.maps ?? []).map((worldName) => ({ worldName, label: mapLabel(worldName), worldSize: knownSize(worldName) ?? 20480 })),
    isGm: (id) => entered.get(id) !== 'player',
    pins: (id) => [...(pins.get(id) ?? [])],
    addPin: (id, pin) => void pins.set(id, [...(pins.get(id) ?? []), { ...pin, id: nextMapId++ }]),
    updatePin: (id, noteId, change, updatedAt) => void pins.set(id, (pins.get(id) ?? []).map((p) => (p.id === noteId ? { ...p, ...change, updatedAt } : p))),
    removePin: (id, noteId) => void pins.set(id, (pins.get(id) ?? []).filter((p) => p.id !== noteId)),
    strokes: (id) => [...(strokes.get(id) ?? [])],
    addStrokes: (id, added, createdAt) => void strokes.set(id, [...(strokes.get(id) ?? []), ...added.map((s) => ({ gameTime: '', detail: '', ...s, id: nextMapId++, createdAt }))]),
    removeStrokes: (id, ids) => void strokes.set(id, (strokes.get(id) ?? []).filter((s) => !ids.includes(s.id))),
    wipe: (id, map, sheet) => void strokes.set(id, (strokes.get(id) ?? []).filter((s) => !(s.map.toLowerCase() === map.toLowerCase() && s.sheet === sheet))),
    strings: (id) => [...(strings.get(id) ?? [])],
    addString: (id, added, createdAt) => void strings.set(id, [...(strings.get(id) ?? []), { gameTime: '', detail: '', ...added, id: nextMapId++, createdAt }]),
    removeString: (id, stringId) => void strings.set(id, (strings.get(id) ?? []).filter((s) => s.id !== stringId)),
    setDetail: (id, what, markId, detail) =>
      what === 'line'
        ? void strokes.set(id, (strokes.get(id) ?? []).map((s) => (s.id === markId ? { ...s, detail } : s)))
        : void strings.set(id, (strings.get(id) ?? []).map((s) => (s.id === markId ? { ...s, detail } : s))),
    replies: (id) => [...(replies.get(id) ?? [])],
    addReply: (id, reply) => void replies.set(id, [...(replies.get(id) ?? []), { ...reply, id: nextMapId++ }]),
    removeReply: (id, replyId) => void replies.set(id, (replies.get(id) ?? []).filter((r) => r.id !== replyId)),
    links: (id) => [...(links.get(id) ?? [])],
    addLink: (id, link) => void links.set(id, [...(links.get(id) ?? []), { ...link, id: nextMapId++ }]),
    removeLink: (id, linkId) => void links.set(id, (links.get(id) ?? []).filter((l) => l.id !== linkId)),
    archivedDays: (id) => archived.get(id) ?? [],
    setArchivedDays: (id, days) => void archived.set(id, days),
    dayOne: (id, clock) => {
      if (!dayOnes.has(id)) dayOnes.set(id, clock)
      return dayOnes.get(id)!
    }
  })

  const api: RwbmApi = {
    ...briefing,
    ...tocMap,
    appVersion: async () => 'browser preview',
    unreadableCampaigns: async () => [],
    listCampaigns: async () => [...campaigns].sort((a, b) => b.lastOpenedAt.localeCompare(a.lastOpenedAt)),
    createCampaign: async (input) => {
      const checked = cleanNewCampaign(input)
      if ('problem' in checked) return { ok: false, message: checked.problem }
      const now = new Date().toISOString()
      const { assets, ...rest } = checked.campaign
      const gameTime = rest.gameTime ?? startingGameTime(getProfile(rest.profileId).period.start)
      const campaign: CampaignSummary = { ...rest, id: makeCampaignId(rest.name), cycle: 0, gameTime, createdAt: now, lastOpenedAt: now }
      campaigns.push(campaign)
      campaignAssets.set(campaign.id, assets ?? startingCampaignAssets(campaign.aggressorId))
      return { ok: true, campaign }
    },
    world: async (id) => {
      const campaign = campaigns.find((c) => c.id === id)
      return campaign && view(worldOf(campaign))
    },
    changeWorld: async (id, change, reason) => changeWorldOf(id, (data, campaign) => applyChange(data, campaign, change, { actor: 'human', reason }, new Date())),
    takeHomeBases: async (id, text) => {
      const campaign = campaigns.find((c) => c.id === id)
      if (!campaign) return { ok: false, message: 'Not found.' }
      let data = worldOf(campaign)
      const taken = takeHomeBases(text, campaign.maps, data.state)
      if ('problem' in taken) return { ok: false, message: taken.problem }
      try {
        for (const change of taken.changes) data = applyChange(data, campaign, change, { actor: 'human', reason: 'Home Bases from the base mission.' }, new Date()).data
      } catch (e) {
        return { ok: false, message: (e as Error).message }
      }
      worlds.set(id, data)
      return { ok: true, map: taken.map, bases: taken.bases.length, changed: taken.changes.length, ...view(data) }
    },
    correctWorld: async (id, eventId, reason) => changeWorldOf(id, (data, campaign) => applyCorrection(data, campaign, eventId, { actor: 'human', reason }, new Date())),
    mission: async (id) => missionView(id),
    saveMission: async (id, mission) =>
      missionStep(id, (m) => {
        if (m.mission.status !== 'draft') return 'This mission has been issued. Take it back to a draft before changing it.'
        const cleaned = cleanMission(mission, m.mission.cycle)
        if (!cleaned) return 'The mission could not be read.'
        m.mission = cleaned
      }),
    chooseMissionFolder: async (id) => missionStep(id, () => 'Not available in a browser preview: start the app with npm run dev.'),
    // The preview writes no file; issuing only checks the draft and puts it in play.
    issueMission: async (id) =>
      missionStep(id, (m, campaign) => {
        const issues = checkImport(m.mission, missionContext(campaign))
        if (hasErrors(issues)) return `The mission has problems to fix first: ${issues.find((i) => i.level === 'error')!.message}`
        m.mission = { ...m.mission, status: 'issued', issuedAt: new Date().toISOString() }
        campaign.cycle = m.mission.cycle
        note(campaign, `Mission for cycle ${m.mission.cycle} issued (browser preview: no file written).`)
      }),
    saveImportCopy: async (id) => missionStep(id, () => 'Not available in a browser preview: start the app with npm run dev.'),
    singleDiscord: async () => ({}),
    setSingleDiscord: async () => ({ ok: false, message: 'Not available in a browser preview: start the app with npm run dev.' }),
    postSingleOrder: async () => ({ ok: false, message: 'Not available in a browser preview: start the app with npm run dev.' }),
    setMissionBrief: async (id, brief) =>
      missionStep(id, (m) => {
        const { brief: _old, ...rest } = m.mission
        m.mission = brief ? { ...rest, brief } : rest
      }),
    reopenMission: async (id) =>
      missionStep(id, (m) => {
        if (m.mission.status !== 'issued') return 'Only a mission that is in play with no results yet can go back to a draft.'
        m.mission = { ...m.mission, status: 'draft' }
      }),
    exportFromRpt: async (id) => missionStep(id, () => 'Not available in a browser preview: start the app with npm run dev.'),
    pasteExport: async (id, text) =>
      missionStep(id, (m, campaign) => {
        if (m.mission.status !== 'issued' && m.mission.status !== 'results') return 'There is no mission in play to take results for.'
        const { doc, issues } = readExport(text.trim())
        if (!doc) return issues[0]?.message ?? 'This is not #rwexport text.'
        const check = checkExport(doc, { campaignId: campaign.id, map: m.mission.map, cycle: m.mission.cycle, instructionIds: m.mission.instructions.map((i) => i.id) })
        const all = [...issues, ...check.issues]
        if (hasErrors(all)) return all.find((i) => i.level === 'error')!.message
        m.exports.push({ at: new Date().toISOString(), text: text.trim() })
        m.mission = { ...m.mission, status: 'results', resultsAt: new Date().toISOString() }
        let data = worldOf(campaign)
        for (const change of baseChangesFromResults(data.state, () => data.events, m.mission.map, homeBasesIn(doc), data.state.team.filter(isPatrolTeam).length > 1)) data = applyChange(data, campaign, change, { actor: 'app', reason: 'The Home Bases the results report.' }, new Date()).data
        worlds.set(id, data)
      }),
    closeMission: async (id, input) =>
      missionStep(id, (m, campaign) => {
        const debrief = cleanDebrief(input)
        if (!debrief) return 'The debrief could not be read.'
        if (m.mission.status !== 'results' && m.mission.status !== 'issued') return 'There is no mission in play to debrief.'
        const reason = `Debrief, cycle ${m.mission.cycle}.`
        for (const person of debrief.people) {
          worlds.set(id, applyChange(worldOf(campaign), campaign, { op: 'update', table: 'person', id: person.id, values: { status: person.status } }, { actor: 'human', reason }, new Date()).data)
        }
        for (const { id: entityId, ...values } of debrief.entities) {
          worlds.set(id, applyChange(worldOf(campaign), campaign, { op: 'update', table: 'entity', id: entityId, values }, { actor: 'human', reason }, new Date()).data)
        }
        campaign.gameTime = advanceGameTime(campaign.gameTime, debrief.hours)
        note(campaign, `Cycle ${m.mission.cycle} closed. ${debrief.hours} hours pass; it is now ${formatGameTime(campaign.gameTime)}.`)
        missions.delete(id)
      }),
    setWorkingTeam: async (id) => missionStep(id, () => {}),
    reportIn: async () => ({ ok: false, message: 'Not available in a browser preview: start the app with npm run dev.' }),
    launch: async () => undefined,
    setLaunchWay: async () => ({ ok: false, message: 'Not available in a browser preview: start the app with npm run dev.' }),
    chooseLaunchFolder: async () => ({ ok: false, message: 'Not available in a browser preview: start the app with npm run dev.' }),
    packMission: async () => ({ ok: false, message: 'Not available in a browser preview: start the app with npm run dev.' }),
    showPacked: async () => ({ ok: false, message: 'Not available in a browser preview: start the app with npm run dev.' }),
    setCampaignEnd: async (id) => missionStep(id, () => {}),
    endCampaign: async () => ({ ok: false, message: 'Not available in a browser preview: start the app with npm run dev.' }),
    playOn: async () => ({ ok: false, message: 'Not available in a browser preview: start the app with npm run dev.' }),
    reopenCampaign: async () => ({ ok: false, message: 'Not available in a browser preview: start the app with npm run dev.' }),
    outcome: async () => undefined,
    setVerdict: async () => ({ ok: false, message: 'Not available in a browser preview: start the app with npm run dev.' }),
    writeEnding: async () => ({ ok: false, message: 'Not available in a browser preview: start the app with npm run dev.' }),
    keepChapter: async () => ({ ok: false, message: 'Not available in a browser preview: start the app with npm run dev.' }),
    otherSide: async () => undefined,
    prepareOtherSide: async () => ({ ok: false, message: 'Not available in a browser preview: start the app with npm run dev.' }),
    writeOtherSideAccount: async () => ({ ok: false, message: 'Not available in a browser preview: start the app with npm run dev.' }),
    editOtherSide: async () => ({ ok: false, message: 'Not available in a browser preview: start the app with npm run dev.' }),
    leaveOutOfOtherSide: async () => ({ ok: false, message: 'Not available in a browser preview: start the app with npm run dev.' }),
    releaseOtherSide: async () => ({ ok: false, message: 'Not available in a browser preview: start the app with npm run dev.' }),
    takeBackOtherSide: async () => ({ ok: false, message: 'Not available in a browser preview: start the app with npm run dev.' }),
    campaignPlan: async () => undefined,
    setCampaignPlan: async () => ({ ok: false, message: 'Not available in a browser preview: start the app with npm run dev.' }),
    discardPlanDraft: async () => ({ ok: false, message: 'Not available in a browser preview: start the app with npm run dev.' }),
    campaignObjective: async () => undefined,
    setCampaignObjective: async () => ({ ok: false, message: 'Not available in a browser preview: start the app with npm run dev.' }),
    countChainStep: async () => ({ ok: false, message: 'Not available in a browser preview: start the app with npm run dev.' }),
    uncountChainStep: async () => ({ ok: false, message: 'Not available in a browser preview: start the app with npm run dev.' }),
    withdrawFromBefore: async () => ({ ok: false, message: 'Not available in a browser preview: start the app with npm run dev.' }),
    setMissionParty: async (id, team, people, support = []) =>
      missionStep(id, (m) => {
        const { support: _old, ...rest } = m.mission
        m.mission = { ...rest, team, party: people, ...(support.length > 0 ? { support } : {}) }
      }),
    ronMission: async () => ({ ok: false, message: 'Remaining overnight is not available in a browser preview: start the app with npm run dev.' }),
    takeCallOut: async () => ({ ok: false, message: 'Call-outs are not available in a browser preview: start the app with npm run dev.' }),
    giveFollowOn: async () => ({ ok: false, message: 'Follow-ons are not available in a browser preview: start the app with npm run dev.' }),
    notTonight: async () => ({ ok: false, message: 'Call-outs are not available in a browser preview: start the app with npm run dev.' }),
    voidMission: async (id) =>
      missionStep(id, (m, campaign) => {
        if (m.mission.status === 'draft') return 'A draft is not in play. Change it or clear its instructions instead.'
        note(campaign, `Mission for cycle ${m.mission.cycle} abandoned. The world is left as it was.`)
        missions.delete(id)
      }),
    aiView: async (id) => aiViewOf(id),
    aiRun: async (id, runId) => ai.get(id)?.runs.find((r) => r.id === runId),
    // The preview calls no model: it answers from a canned reply built from the pasted results, so the screens
    // can be tried without a key or any cost.
    aiEvaluateResults: async (id) => {
      const campaign = campaigns.find((c) => c.id === id)
      const view = missionView(id)
      if (!campaign || !view) return { ok: false, message: 'Not found.' }
      if (view.results.length === 0) return { ok: false, message: 'There are no pasted results to evaluate yet.' }
      const held = aiOf(id)
      const data = worldOf(campaign)
      const request = evaluateResultsRequest({
        campaign: { name: campaign.name, cycle: view.mission.cycle, gameTime: campaign.gameTime, blufor: getProfile(campaign.profileId).label, enemy: campaign.aggressorId },
        mission: view.mission,
        results: view.results,
        state: data.state
      })
      const blank = { entityId: null, name: null, kind: null, areaId: null, grid: null, description: null, status: null, strength: null, number: null, resultId: null, side: null, belief: null, beliefStatus: null, source: null }
      const changes: ProposedChange[] = view.results.flatMap((r) => [
        ...(r.entity !== null && (r.kia ?? 0) > 0 ? [{ ...blank, action: 'update_entity' as const, entityId: r.entity, status: 'damaged', reason: `${r.id} reported ${r.kia} of its own killed.` }] : []),
        ...(r.detected ? [{ ...blank, action: 'add_belief' as const, side: 'opfor' as const, belief: `Enemy troops were seen near where ${r.id} operated.`, beliefStatus: 'reported', source: 'patrol report', reason: `${r.id} reported that it spotted the players.` }] : [])
      ])
      const reply = JSON.stringify({ summary: 'Browser preview: a canned account. The patrol made contact and the results were recorded.', changes })
      const usage = { inputTokens: 2400, outputTokens: 600, cacheReadTokens: 0, cacheWriteTokens: 0 }
      const run: AiRun = { id: held.runs.length + 1, at: new Date().toISOString(), cycle: view.mission.cycle, billedCycle: view.campaign.cycle, job: 'evaluateResults', model: 'browser-preview', effort: 'medium', status: 'ok', usage, cost: estimateCost('claude-opus-5-5', usage), durationMs: 1200, prompt: `${request.system}\n\n---\n\n${request.user}`, reply, summary: readEvaluation(reply)!.summary, error: '' }
      held.runs.unshift(run)
      for (const proposed of changes) {
        const checked = checkProposal(proposed, data, campaign, view.mission.map)
        held.proposals.push({ id: held.proposals.length + 1, runId: run.id, cycle: run.cycle, at: run.at, job: run.job, change: checked.change, summary: checked.summary, reason: checked.reason, problem: checked.problem ?? '', status: 'pending', note: '' })
      }
      return { ok: true, ...aiViewOf(id)!, message: `The AI proposed ${changes.length} changes. They are waiting under Approvals.` }
    },
    aiDraftMission: async () => ({ ok: false, message: 'Drafting needs map data and the model, so it is not available in a browser preview: start the app with npm run dev.' }),
    aiAdvanceWorld: async () => ({ ok: false, message: 'Advancing the world needs map data and the model, so it is not available in a browser preview: start the app with npm run dev.' }),
    aiFindOpportunities: async () => ({ ok: false, message: 'Not available in a browser preview: start the app with npm run dev.' }),
    aiDraftPlan: async () => ({ ok: false, message: 'Drafting a plan needs the model, so it is not available in a browser preview: start the app with npm run dev.' }),
    aiWriteOpord: async () => ({ ok: false, message: 'Writing the brief needs the model, so it is not available in a browser preview: start the app with npm run dev.' }),
    aiSetupCampaign: async () => ({ ok: false, message: 'Setting up the world needs map data and the model, so it is not available in a browser preview: start the app with npm run dev.' }),
    aiWriteBackstory: async () => ({ ok: false, message: 'Writing the background needs the model, so it is not available in a browser preview: start the app with npm run dev.' }),
    aiWriteStory: async () => ({ ok: false, message: 'Writing up a mission needs the model, so it is not available in a browser preview: start the app with npm run dev.' }),
    aiCallOut: async () => ({ ok: false, message: 'Call-outs need the model, so they are not available in a browser preview: start the app with npm run dev.' }),
    aiFollowOn: async () => ({ ok: false, message: 'Follow-ons need the model, so they are not available in a browser preview: start the app with npm run dev.' }),
    aiWriteFrago: async () => ({ ok: false, message: 'The FRAGO needs the model, so it is not available in a browser preview: start the app with npm run dev.' }),
    journal: async (id) => (campaigns.some((c) => c.id === id) ? { entries: [] } : undefined),
    campaignRecord: async (id) => (campaigns.some((c) => c.id === id) ? { missions: [], endings: [], enemyTurns: [] } : undefined),
    editStoryEntry: async () => ({ ok: false, message: 'Not available in a browser preview: start the app with npm run dev.' }),
    setEnemyOrders: async () => ({ ok: false, message: 'Not available in a browser preview: start the app with npm run dev.' }),
    aiDecide: async (id, proposalId, approve, note) => {
      const campaign = campaigns.find((c) => c.id === id)
      const proposal = aiOf(id).proposals.find((x) => x.id === proposalId)
      if (!campaign || !proposal || proposal.status !== 'pending') return { ok: false, message: 'That proposal was not found.' }
      if (approve) {
        if (proposal.problem) return { ok: false, message: `This proposal cannot be applied: ${proposal.problem}` }
        try {
          if (!isWorldChange(proposal.change)) return { ok: false, message: 'Not available in a browser preview.' }
          const applied = applyChange(worldOf(campaign), campaign, proposal.change, { actor: 'llm', reason: proposal.reason }, new Date())
          worlds.set(id, applied.data)
          proposal.eventId = applied.event.id
        } catch (e) {
          return { ok: false, message: (e as Error).message }
        }
      }
      proposal.status = approve ? 'approved' : 'rejected'
      proposal.decidedAt = new Date().toISOString()
      proposal.note = note ?? ''
      return { ok: true, ...aiViewOf(id)! }
    },
    aiApproveAll: async (id) => {
      for (const proposal of aiOf(id).proposals.filter((x) => x.status === 'pending' && !x.problem)) {
        const result = await api.aiDecide(id, proposal.id, true)
        if (!result.ok) return result
      }
      return { ok: true, ...aiViewOf(id)! }
    },
    aiSettle: async (id) => {
      for (const proposal of aiOf(id).proposals.filter((x) => x.status === 'pending')) {
        const result = proposal.problem ? undefined : await api.aiDecide(id, proposal.id, true)
        if (!result?.ok) await api.aiDecide(id, proposal.id, false, 'Set aside without review.')
      }
      return { ok: true, ...aiViewOf(id)! }
    },
    aiSetAutonomy: async (id) => ({ ok: true, ...aiViewOf(id)! }),
    aiSetCycleLimit: async (id, limit) => {
      aiOf(id).limit = limit
      return { ok: true, ...aiViewOf(id)! }
    },
    campaignAssets: async (id) => campaignAssets.get(id),
    setCampaignAssets: async (id, assets) => {
      const campaign = campaigns.find((c) => c.id === id)
      if (!campaign) return { ok: false, message: 'Not found.' }
      const checked = cleanCampaignAssets(assets, campaign.aggressorId)
      if ('problem' in checked) return { ok: false, message: checked.problem }
      campaignAssets.set(id, checked.assets)
      return { ok: true, assets: checked.assets }
    },
    openCampaign: async (id) => {
      const campaign = campaigns.find((c) => c.id === id)
      if (!campaign) return { ok: false, message: 'Not found.' }
      campaign.lastOpenedAt = new Date().toISOString()
      return { ok: true, campaign: { ...campaign } }
    },
    deleteCampaign: async (id, confirmName) => {
      const index = campaigns.findIndex((c) => c.id === id)
      if (index === -1) return { ok: false, message: 'Not found.' }
      if (!deleteConfirmed(campaigns[index]!.name, confirmName)) return { ok: false, message: 'The name typed does not match the campaign.' }
      campaigns.splice(index, 1)
      return { ok: true }
    },
    // Passwords stand-in: kept in memory as typed, since the preview holds nothing real.
    campaignAccess: async (id) => (campaigns.some((c) => c.id === id) ? accessOf(id) : undefined),
    enterCampaign: async (id, mode, password) => {
      if (!campaigns.some((c) => c.id === id)) return { ok: false, message: 'Not found.' }
      const held = passwords.get(id) ?? {}
      const open = held[mode] === undefined || entered.get(id) === 'dev' || (!!password && (password === held[mode] || password === held.dev))
      if (!open) return { ok: false, needsPassword: true, message: password ? 'That password is not right.' : `${MODE_LABEL[mode]} has a password on this campaign. Enter it to go on.` }
      entered.set(id, mode)
      return { ok: true, mode, access: accessOf(id) }
    },
    leaveCampaign: async (id) => void entered.delete(id),
    setCampaignPassword: async (id, mode, password) => {
      if (entered.get(id) !== 'dev') return { ok: false, message: 'Passwords can only be changed in Dev mode.' }
      const held = { ...passwords.get(id) }
      if (password === null) delete held[mode]
      else {
        const checked = cleanPassword(password)
        if ('problem' in checked) return { ok: false, message: checked.problem }
        held[mode] = checked.password
      }
      passwords.set(id, held)
      return { ok: true, mode: 'dev', access: accessOf(id) }
    },
    exportCampaign: async () => ({ ok: false, message: 'Not available in a browser preview: start the app with npm run dev.' }),
    importCampaign: async () => ({ ok: false, message: 'Not available in a browser preview: start the app with npm run dev.' }),
    campaignSnapshots: async () => [],
    restoreSnapshot: async () => ({ ok: false, message: 'Not available in a browser preview: start the app with npm run dev.' }),
    // AI connection stand-in: remembers a key's hint in memory only, and the test never calls Anthropic.
    aiStatus: async () => aiStatus(),
    setAiKey: async (raw) => {
      const checked = cleanApiKey(raw)
      if ('problem' in checked) return { ok: false, message: checked.problem }
      aiKeyHint = keyHint(checked.key)
      return { ok: true, status: aiStatus() }
    },
    removeAiKey: async () => {
      aiKeyHint = undefined
      return { ok: true, status: aiStatus() }
    },
    updateAiSettings: async (change) => {
      aiSettings = cleanAiSettings(change, aiSettings)
      return { ok: true, status: aiStatus() }
    },
    testAiConnection: async () => ({ ok: false, message: 'Not available in a browser preview: start the app with npm run dev.' }),
    checkExport: async () => ({ ok: false, issues: [unavailable], results: [] }),
    inspectImportFile: async () => ({ status: 'error', issues: [unavailable], instructions: [], settingsSections: [] }),
    listMaps: async () => [],
    importMapIndex: async () => ({ status: 'error', fileName: 'Map import', issues: [unavailable] }),
    setMapNotes: async () => ({ ok: false, message: unavailable.message }),
    playerAccess: async () => undefined,
    issuePlayerCode: async () => ({ ok: false, message: unavailable.message }),
    revokePlayerCode: async () => ({ ok: false, message: unavailable.message }),
    githubStatus: async () => ({ hasToken: false, encryptionAvailable: false }),
    setGithubToken: async () => ({ ok: false, message: unavailable.message }),
    setPublishRepo: async () => ({ ok: false, message: unavailable.message }),
    checkPublishing: async () => ({ ok: false, message: unavailable.message }),
    publishBoards: async () => ({ ok: false, message: unavailable.message }),
    boardsStatus: async () => undefined,
    setAutoPublish: async () => ({ ok: false, message: unavailable.message }),
    cloudflareStatus: async () => ({ hasToken: false }),
    setCloudflareToken: async () => ({ ok: false, message: unavailable.message }),
    setupInbox: async () => ({ ok: false, message: unavailable.message }),
    collectInbox: async () => ({ ok: false, message: unavailable.message }),
    setWebhook: async () => ({ ok: false, message: unavailable.message }),
    testWebhook: async () => ({ ok: false, message: unavailable.message }),
    postOrder: async () => ({ ok: false, message: unavailable.message }),
    siteSetup: async () => undefined,
    copySiteSetup: async () => ({ ok: false, message: unavailable.message }),
    setShownOnSite: async () => ({ ok: false, message: unavailable.message }),
    setAnnounce: async () => ({ ok: false, message: unavailable.message }),
    playerDebriefs: async () => undefined,
    setupCommands: async () => ({ ok: false, message: unavailable.message }),
    schedule: async () => ({ available: false, on: false }),
    connections: async () => undefined,
    checkConnections: async () => undefined,
    roster: async () => ({ teams: [], members: [] }),
    saveRosterTeam: async () => ({ ok: false, message: unavailable.message }),
    saveRosterMember: async () => ({ ok: false, message: unavailable.message }),
    removeRosterTeam: async () => ({ ok: false, message: unavailable.message }),
    removeRosterMember: async () => ({ ok: false, message: unavailable.message }),
    rosterLinkPlan: async () => undefined,
    linkToRoster: async () => ({ ok: false, message: unavailable.message }),
    addFromRoster: async () => ({ ok: false, message: unavailable.message }),
    rosterDiscord: async () => ({ hasBot: false }),
    setRosterBot: async () => ({ ok: false, message: unavailable.message }),
    discordMembers: async () => ({ ok: false, message: unavailable.message }),
    matchDiscord: async () => ({ ok: false, message: unavailable.message }),
    setTeamPatch: async () => ({ ok: false, message: unavailable.message }),
    teamPatches: async () => ({}),
    setPlayerPicture: async () => ({ ok: false, message: unavailable.message }),
    careers: async () => ({}),
    personnel: async () => undefined,
    sendInvites: async () => ({ ok: false, message: unavailable.message }),
    playerSetup: async () => undefined,
    setSetupLevel: async () => ({ ok: false, message: unavailable.message }),
    confirmSeen: async () => ({ ok: false, message: unavailable.message }),
    sendInvite: async () => ({ ok: false, message: unavailable.message }),
    setSchedule: async () => ({ ok: false, message: unavailable.message }),
    mapLayers: async () => undefined,
    probeMap: async () => undefined,
    routeOnMap: async () => ({ ok: false, message: unavailable.message }),
    addMapPlace: async () => ({ ok: false, message: unavailable.message }),
    removeMapPlace: async () => ({ ok: false, message: unavailable.message })
  }
  window.rwbm = api
}
