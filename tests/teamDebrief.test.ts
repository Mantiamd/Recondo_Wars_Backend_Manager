import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { SignInKeys } from '../src/shared/boardCrypto'
import { questionsFor, type DebriefQuestion } from '../src/shared/debrief'
import { mergeDebriefs } from '../src/shared/debriefMerge'
import { newInstruction } from '../src/shared/mission'
import { inboxRig, MILLER, rosterMember, RUIZ, ALPHA, type InboxRig } from './siteHarness'

const Q = (id: string, kind: DebriefQuestion['kind']): DebriefQuestion => ({ id, section: 's', question: `Q ${id}`, kind })

describe('debrief answers from several players', () => {
  const questions = [Q('notes', 'text'), Q('contact', 'choice'), Q('killed', 'counts'), Q('seen', 'sightings'), Q('alone', 'places')]
  const player = (person: number, name: string, answers: object) => ({ person, member: `m${person}`, name, at: '2026-11-24T10:00:00Z', answers: answers as never })

  it('takes what one player answered, or all agree on, and leaves the rest to choose', () => {
    const merge = mergeDebriefs(questions, [
      player(1, 'Miller', { notes: { text: 'Quiet night' }, contact: { choice: 'yes' }, killed: { counts: { enemy: 2 } }, seen: { rows: [{ size: '6', grid: '04520873' }] }, alone: { rows: [{ what: 'well' }] } }),
      player(2, 'Jones', { notes: { text: 'quiet night ' }, contact: { choice: 'yes' }, killed: { counts: { enemy: 3 } }, seen: { rows: [{ grid: '04520873', size: '6' }] } }),
      player(3, 'Ortiz', { notes: { text: 'Heard boats' }, contact: { choice: 'no' } })
    ])
    // Free text is kept, each with its name, unless all said the same.
    expect(merge.agreed.notes).toEqual({ text: 'Miller: Quiet night\nJones: quiet night \nOrtiz: Heard boats' })
    // The same sighting from two players is one sighting, not two.
    expect(merge.agreed.seen).toEqual({ rows: [{ size: '6', grid: '04520873' }] })
    expect(merge.agreed.alone).toEqual({ rows: [{ what: 'well' }] })
    // Counts that differ are never added up; a choice that differs is not taken.
    expect(merge.agreed.killed).toBeUndefined()
    expect(merge.agreed.contact).toBeUndefined()
    expect(merge.differ.map((d) => [d.question, d.answers.map((a) => a.name)])).toEqual([
      ['contact', ['Miller', 'Jones', 'Ortiz']],
      ['killed', ['Miller', 'Jones']]
    ])
    expect(mergeDebriefs(questions, [player(1, 'A', { notes: { text: 'Same' } }), player(2, 'B', { notes: { text: 'same' } })]).agreed.notes).toEqual({ text: 'Same' })
  })
})

describe('a debrief sent from the team boards', () => {
  const MAP = 'rtbf_tien_giang'
  const JONES = '4000000000000004'
  let rig: InboxRig
  let id: string

  const at = (minute: number) => new Date(Date.UTC(2026, 10, 20, 12, minute))

  beforeEach(() => {
    rig = inboxRig()
    const h = rig.h
    // Jones is in Alpha with Miller, on the roster and in the campaign.
    h.roster.members.push(rosterMember(JONES, 'Jones', ALPHA))
    id = h.campaign()
    h.world.apply(id, { op: 'create', table: 'person', values: { name: 'Jones', rank: 'PO3', team: 1, status: 'active', member: JONES } }, { actor: 'app' })
  })
  afterEach(() => rig.h.done())

  // Alpha's mission goes out, and its players sign in to write.
  async function ready(): Promise<{ cycle: number; keys: Record<string, SignInKeys>; questions: DebriefQuestion[] }> {
    const { missions, campaigns, dir } = rig.h
    expect(missions.setWorkingTeam(id, 1, at(0))).toMatchObject({ ok: true })
    // Miller is person 1, Jones person 3.
    expect(missions.setParty(id, 1, [1, 3], at(0))).toMatchObject({ ok: true })
    const folder = join(dir, `alpha.${MAP}`)
    mkdirSync(folder)
    writeFileSync(join(folder, 'mission.sqm'), '')
    missions.setFolder(id, MAP, folder)
    const mission = missions.view(id)!.mission
    mission.instructions.push({ ...newInstruction('destroy', mission, campaigns.assets(id)!, 'vc', 'localForce')!, label: 'Cache', grid: '0460 0880' })
    expect(missions.saveDraft(id, mission, at(1))).toMatchObject({ ok: true })
    expect(missions.issue(id, at(2))).toMatchObject({ ok: true })
    const { keys } = await rig.ready([MILLER, JONES, RUIZ])
    const boards = rig.boards(id)
    const alpha = boards.find((b) => b.team.id === 1)!
    expect(alpha.debrief).toMatchObject({ mission: mission.cycle, things: expect.arrayContaining([expect.objectContaining({ id: expect.any(String) })]), hows: expect.any(Array) })
    // Bravo has no mission out, so nothing to debrief.
    expect(boards.find((b) => b.team.id === 2)!.debrief).toBeUndefined()
    return { cycle: mission.cycle, keys, questions: alpha.debrief!.questions }
  }
  let sent = 0
  const send = (keys: SignInKeys, payload: unknown, team = 1, sentAt = new Date(Date.UTC(2026, 10, 24, 10, sent++)).toISOString()) => rig.send(keys, 'debrief', payload, { team, sentAt })

  it('waits on the debrief for the mission the board has open, one set of answers per player', async () => {
    const { cycle, keys, questions } = await ready()
    const text = questions.find((q) => q.kind === 'text')!
    const choice = questions.find((q) => q.kind === 'choice' && q.choices && q.choices.length > 1)!
    // The game master's own questions are not on the board, so they cannot be answered from it.
    const gmOnly = questionsFor('seal').find((q) => q.gameMasterOnly)
    if (gmOnly) expect(questions.some((q) => q.id === gmOnly.id)).toBe(false)

    await send(keys[MILLER]!, { mission: cycle, answers: { [text.id]: { text: 'First go' }, [choice.id]: { choice: choice.choices![0] }, ...(gmOnly ? { [gmOnly.id]: { text: 'not mine to say' } } : {}) } })
    await send(keys[MILLER]!, { mission: cycle, answers: { [text.id]: { text: 'Second go' }, [choice.id]: { choice: choice.choices![0] } } })
    await send(keys[JONES]!, { mission: cycle, answers: { [choice.id]: { choice: choice.choices![1] } } })
    // Another mission, nothing answered, and a board with no debrief open.
    await send(keys[JONES]!, { mission: cycle + 50, answers: { [text.id]: { text: 'x' } } })
    await send(keys[JONES]!, { mission: cycle, answers: { nonsense: { text: 'x' } } })
    await send(keys[RUIZ]!, { mission: cycle, answers: { [text.id]: { text: 'From Bravo' } } }, 2)
    expect(await rig.h.service.collect()).toMatchObject({
      ok: true,
      taken: 3,
      dropped: 3,
      message: '3 debriefs for the mission’s debrief, 3 dropped (unsigned, repeated, for a campaign not shown, or not readable). From PO2 Miller (2 debriefs), PO3 Jones (1 debrief).'
    })

    const view = rig.h.service.playerDebriefs(id, cycle)!
    expect(view.players.map((p) => [p.name, p.member, p.person, Object.keys(p.answers).sort()]).sort(([a], [b]) => String(a).localeCompare(String(b)))).toEqual([
      ['PO2 Miller', MILLER, 1, [choice.id, text.id].sort()],
      ['PO3 Jones', JONES, 3, [choice.id]]
    ])
    const miller = view.players.find((p) => p.member === MILLER)!
    expect(miller.answers[text.id]).toEqual({ text: 'Second go' })
    if (gmOnly) expect(miller.answers[gmOnly.id]).toBeUndefined()
    expect(view.merge.agreed[text.id]).toEqual({ text: 'Second go' })
    expect(view.merge.differ.map((d) => d.question)).toEqual([choice.id])
    expect(rig.h.service.playerDebriefs(id, cycle + 1)).toMatchObject({ players: [] })
    // Kept in the campaign's own file.
    const stored = rig.h.campaigns.withDb(id, (db) => (db.prepare("SELECT value FROM setting WHERE key = 'players:debriefs'").get() as { value: string }).value)
    expect(JSON.parse(stored)[String(cycle)]).toHaveLength(2)
  })

  it('keeps the later of two sets from one player, whatever order they arrive in', async () => {
    const { cycle, keys, questions } = await ready()
    const text = questions.find((q) => q.kind === 'text')!
    await send(keys[MILLER]!, { mission: cycle, answers: { [text.id]: { text: 'Written later' } } }, 1, '2026-11-24T11:00:00.000Z')
    await send(keys[MILLER]!, { mission: cycle, answers: { [text.id]: { text: 'Written first' } } }, 1, '2026-11-24T10:00:00.000Z')
    await rig.h.service.collect()
    const players = rig.h.service.playerDebriefs(id, cycle)!.players
    expect(players).toHaveLength(1)
    expect(players[0]).toMatchObject({ member: MILLER, sentAt: '2026-11-24T11:00:00.000Z', answers: { [text.id]: { text: 'Written later' } } })
    // And a later one sent afterwards replaces it.
    await send(keys[MILLER]!, { mission: cycle, answers: { [text.id]: { text: 'Written last' } } }, 1, '2026-11-24T12:00:00.000Z')
    await rig.h.service.collect()
    expect(rig.h.service.playerDebriefs(id, cycle)!.players.map((p) => p.answers[text.id])).toEqual([{ text: 'Written last' }])
  })

  it('is kept, marked late, when the mission was closed before the app took it in', async () => {
    const { cycle, keys, questions } = await ready()
    const text = questions.find((q) => q.kind === 'text')!
    const answers = (words: string) => ({ mission: cycle, answers: { [text.id]: { text: words } } })
    await send(keys[MILLER]!, answers('In time'))
    // What the debrief asks when it opens and before it closes: the inbox is looked in first.
    expect(await rig.h.service.freshDebriefs(id, cycle)).toMatchObject({ inbox: true, late: [], players: [{ name: 'PO2 Miller' }] })
    await send(keys[MILLER]!, answers('An afterthought'))
    await send(keys[JONES]!, answers('Sent before it closed'))
    const closed = rig.h.missions.close(id, { notes: '', hours: 24, people: [], entities: [] }, at(3))
    expect(closed).toMatchObject({ ok: true })
    expect(rig.h.missions.view(id)!.lastClosed).toBe(cycle)
    // Another team's mission is still not theirs to debrief.
    await send(keys[RUIZ]!, answers('From Bravo'), 2)
    expect(await rig.h.service.collect()).toMatchObject({ ok: true, taken: 2, dropped: 1 })
    const view = rig.h.service.playerDebriefs(id, cycle)!
    expect(view.players.map((p) => p.answers[text.id])).toEqual([{ text: 'In time' }])
    expect(view.late.map((p) => [p.name, p.answers])).toEqual([
      ['PO2 Miller', [{ question: text.question, answer: 'An afterthought' }]],
      ['PO3 Jones', [{ question: text.question, answer: 'Sent before it closed' }]]
    ])
  })

  it('drops a debrief for a campaign not shown, or signed for another campaign', async () => {
    const { cycle, keys, questions } = await ready()
    const text = questions.find((q) => q.kind === 'text')!
    const signed = await send(keys[MILLER]!, { mission: cycle, answers: { [text.id]: { text: 'Ours' } } })
    // The same message claimed for another campaign no longer verifies.
    expect((await rig.submit({ ...signed.signed, campaign: 'othercampaign' })).status).toBe(200)
    rig.h.site.setShown(id, false)
    expect(await rig.h.service.collect()).toMatchObject({ ok: true, taken: 0, dropped: 2 })
    expect(rig.h.service.playerDebriefs(id, cycle)).toMatchObject({ players: [] })
  })
})
