import { describe, expect, it } from 'vitest'
import { McpServer, type AgentTool } from '../src/main/agent/mcp'
import { agentTools } from '../src/main/agent/tools'
import type { RwbmApi } from '../src/shared/api'
import { EMPLACED_RESULT_ID, RON_RESULT_ID } from '../src/shared/mission'
import { SENSOR_RESULT_ID } from '../src/shared/sensors'

// The agent entry (docs/CAMPAIGN_PLAN_PROPOSAL.md, Part 2): a game master's tools for a Claude agent. Game master only
// (the user, 8 December 2026): the team's calls are not offered at all, and no tool reaches one.

async function exchange(tools: AgentTool[], messages: unknown[]): Promise<Record<string, unknown>[]> {
  const out: string[] = []
  const server = new McpServer(tools, { name: 'rwbm', version: '1', instructions: 'Game master only.' }, (line) => out.push(line))
  for (const m of messages) await server.receive(typeof m === 'string' ? m : JSON.stringify(m))
  return out.map((l) => JSON.parse(l) as Record<string, unknown>)
}

const echo: AgentTool = { name: 'echo', description: 'Echoes.', inputSchema: { type: 'object' }, run: async (a) => (a.fail ? { error: 'no' } : `said ${String(a.text)}`) }
const boom: AgentTool = { name: 'boom', description: 'Throws.', inputSchema: { type: 'object' }, run: async () => { throw new Error('it broke') } }

describe('the agent’s MCP server', () => {
  it('answers initialize, ping and tools/list, and nothing for a notification', async () => {
    const replies = await exchange([echo], [
      { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-03-26' } },
      { jsonrpc: '2.0', method: 'notifications/initialized' },
      { jsonrpc: '2.0', id: 2, method: 'ping' },
      { jsonrpc: '2.0', id: 3, method: 'tools/list' }
    ])
    expect(replies).toHaveLength(3)
    expect(replies[0]).toMatchObject({ id: 1, result: { protocolVersion: '2025-03-26', capabilities: { tools: {} }, serverInfo: { name: 'rwbm' }, instructions: 'Game master only.' } })
    expect(replies[1]).toEqual({ jsonrpc: '2.0', id: 2, result: {} })
    expect(replies[2]).toMatchObject({ id: 3, result: { tools: [{ name: 'echo', description: 'Echoes.', inputSchema: { type: 'object' } }] } })
  })

  it('runs a tool, and reports a refusal or a throw as a failed call, not a protocol error', async () => {
    const replies = await exchange([echo, boom], [
      { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'echo', arguments: { text: 'hi' } } },
      { jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'echo', arguments: { fail: true } } },
      { jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'boom' } }
    ])
    expect(replies[0]).toMatchObject({ result: { content: [{ type: 'text', text: 'said hi' }] } })
    expect(replies[0]!.result).not.toHaveProperty('isError')
    expect(replies[1]).toMatchObject({ result: { content: [{ text: 'no' }], isError: true } })
    expect(replies[2]).toMatchObject({ result: { content: [{ text: 'it broke' }], isError: true } })
  })

  it('refuses an unknown tool or method and a line that is not JSON', async () => {
    const replies = await exchange([echo], [{ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'issue_mission' } }, { jsonrpc: '2.0', id: 2, method: 'resources/list' }, '{not json'])
    expect(replies[0]).toMatchObject({ id: 1, error: { code: -32602 } })
    expect(replies[1]).toMatchObject({ id: 2, error: { code: -32601 } })
    expect(replies[2]).toMatchObject({ id: null, error: { code: -32700 } })
  })
})

// The team's calls, and the ones outside the campaign. No tool may reach any of them.
const NEVER: (keyof RwbmApi)[] = [
  'issueMission', 'saveImportCopy', 'chooseMissionFolder', 'pasteExport', 'exportFromRpt', 'closeMission', 'setMissionParty', 'reportIn', 'setLaunchWay', 'chooseLaunchFolder', 'packMission', 'showPacked', 'ronMission', 'voidMission', 'reopenMission',
  'takeCallOut', 'notTonight', 'respondToMission', 'setMissionBrief', 'takeHomeBases',
  'deleteCampaign', 'exportCampaign', 'importCampaign', 'campaignSnapshots', 'restoreSnapshot', 'openCampaign', 'enterCampaign', 'leaveCampaign', 'setCampaignPassword',
  'setAiKey', 'removeAiKey', 'updateAiSettings', 'aiApproveAll'
]

describe('the agent’s tools', () => {
  it('are the game master’s calls and none of the team’s', () => {
    const names = agentTools({} as RwbmApi).map((t) => t.name)
    expect(names).toEqual([
      'list_campaigns', 'create_campaign', 'campaign_status', 'get_mission', 'save_mission_draft', 'give_follow_on', 'set_working_team', 'get_world', 'change_world', 'correct_world', 'get_briefing',
      'get_assets', 'set_assets', 'get_plan', 'draft_plan', 'set_plan', 'discard_plan_draft', 'get_objective', 'set_objective', 'count_chain_step', 'build_world', 'prepare_mission', 'run_ai_job', 'get_proposals', 'decide_proposal',
      'settle_proposals', 'set_autonomy', 'set_cycle_limit', 'set_campaign_end', 'set_enemy_orders', 'get_campaign_record', 'get_journal'
    ])
    for (const word of ['issue', 'export', 'debrief', 'party', 'lead', 'patrol', 'call_out', 'ron', 'close', 'publish', 'password', 'delete', 'key']) expect(names.join(' ')).not.toMatch(new RegExp(`(^|_| )${word}`))
  })

  it('reach no call of the team’s, whatever they are asked', async () => {
    const called = new Set<string>()
    const campaign = { id: 'C1', name: 'C', profileId: 'sog', aggressorId: 'nva', maps: ['rtbf_oscar_eight'], cycle: 1, gameTime: '1968-01-01T06:00' }
    const mission = { cycle: 1, status: 'draft', map: 'rtbf_oscar_eight', title: '', instructions: [], sections: {}, guidance: '', notes: '' }
    const answers: Record<string, unknown> = {
      listCampaigns: [campaign],
      mission: { mission, time: campaign.gameTime, campaign, results: [], issues: [] },
      aiView: { ready: false, notReady: 'Not connected.', worldDue: false, model: 'm', runs: [], proposals: [], cycle: 1, cycleCost: 0, cycleLimit: null }
    }
    const api = new Proxy({} as RwbmApi, {
      get: (_t, name: string) => async () => {
        called.add(name)
        return answers[name] ?? { ok: true, message: 'ok', campaign, plan: { steps: [], rules: [], settings: {}, world: '' }, state: {}, events: [], briefing: {}, single: false }
      }
    })
    const args = { campaignId: 'C1', job: 'advanceWorld', map: 'rtbf_oscar_eight', words: 'x', plan: {}, change: {}, reason: 'r', eventId: 1, proposalId: 1, approve: true, teamId: 1, mission, assets: [], autonomy: {}, limit: 5, date: '', orders: '', name: 'N', profileId: 'sog', aggressorId: 'nva', maps: ['rtbf_oscar_eight'] }
    for (const tool of agentTools(api)) await tool.run(args).catch(() => undefined)
    for (const job of ['findOpportunities', 'draftMission', 'writeOpord', 'evaluateResults', 'callOut', 'followOn', 'writeFrago', 'writeStory', 'writeBackstory', 'setupCampaign']) await agentTools(api).find((t) => t.name === 'run_ai_job')!.run({ ...args, job })
    expect([...called].filter((n) => NEVER.includes(n as keyof RwbmApi))).toEqual([])
    // A job the agent may not start is refused.
    expect(await agentTools(api).find((t) => t.name === 'run_ai_job')!.run({ ...args, job: 'opforTurn' })).toEqual({ error: 'Not a job the agent may start: opforTurn.' })
  })

  it('saves a mission draft only while it is a draft', async () => {
    const api = { mission: async () => ({ mission: { status: 'issued' } }), saveMission: async () => ({ ok: true }) } as unknown as RwbmApi
    expect(await agentTools(api).find((t) => t.name === 'save_mission_draft')!.run({ campaignId: 'C1', mission: {} })).toEqual({ error: 'The mission is no longer a draft: it has gone to the game.' })
  })
})

describe('what the agent reads and writes of a mission and the world', () => {
  const tool = (api: unknown, name: string) => agentTools(api as RwbmApi).find((t) => t.name === name)!

  it('reads the mission without the players’ own rows (Steam UIDs) or the photos', async () => {
    const view = {
      mission: { status: 'results', sensors: ['S1 76561198000000001'], ronSaves: [['76561198000000002']], emplaced: [['mine', '76561198000000003']], title: 'T' },
      results: [
        { id: SENSOR_RESULT_ID, fields: [['S1', '76561198000000001']] },
        { id: RON_RESULT_ID, fields: [['76561198000000002']] },
        { id: EMPLACED_RESULT_ID, fields: [['76561198000000003']] },
        { id: 'objective1', fields: [['destroyed', true]] }
      ],
      photos: [{ image: 'data:image/jpeg;base64,xx' }]
    }
    const out = String(await tool({ mission: async () => view }, 'get_mission').run({ campaignId: 'C1' }))
    expect(out).not.toMatch(/7656119800000000/)
    expect(out).not.toMatch(/base64/)
    expect(out).toMatch(/kept by the app/)
    expect(out).toMatch(/destroyed/)
  })

  it('saves only the game master’s parts of a draft', async () => {
    let saved: Record<string, unknown> = {}
    const stored = { status: 'draft', team: 3, party: [4, 5], map: 'rtbf_oscar_eight', missionType: 'patrol', title: 'Old', notes: '' }
    const api = { mission: async () => ({ mission: stored }), saveMission: async (_id: string, m: Record<string, unknown>) => ((saved = m), { ok: true }) }
    await tool(api, 'save_mission_draft').run({ campaignId: 'C1', mission: { title: 'New', notes: 'n', team: 9, party: [1], map: 'rtbf_tien_giang', missionType: 'raid', status: 'issued' } })
    expect(saved).toEqual({ ...stored, title: 'New', notes: 'n' })
  })

  it('leaves a roster-linked name or team to the Roster screen', async () => {
    const calls: unknown[] = []
    const state = { person: [{ id: 7, values: { name: 'A', member: 'm1' } }, { id: 8, values: { name: 'B' } }], team: [] }
    const api = { world: async () => ({ state, events: [] }), changeWorld: async (...a: unknown[]) => (calls.push(a), { ok: true, events: [{ id: 1 }] }) }
    expect(await tool(api, 'change_world').run({ campaignId: 'C1', change: { op: 'update', table: 'person', id: 7, values: { name: 'Z' } }, reason: 'r' })).toMatchObject({ error: expect.stringMatching(/Roster/) })
    expect(calls).toHaveLength(0)
    await tool(api, 'change_world').run({ campaignId: 'C1', change: { op: 'update', table: 'person', id: 7, values: { status: 'wounded' } }, reason: 'r' })
    await tool(api, 'change_world').run({ campaignId: 'C1', change: { op: 'update', table: 'person', id: 8, values: { name: 'Z' } }, reason: 'r' })
    expect(calls).toHaveLength(2)
  })

  it('may lower the spending limit but never raise it', async () => {
    const set: unknown[] = []
    const api = (limit: number | null) => ({ aiView: async () => ({ cycleLimit: limit }), aiSetCycleLimit: async (_c: string, l: unknown) => (set.push(l), { ok: true }) })
    expect(await tool(api(5), 'set_cycle_limit').run({ campaignId: 'C1', limit: 10 })).toMatchObject({ error: expect.stringMatching(/only the user/) })
    expect(await tool(api(5), 'set_cycle_limit').run({ campaignId: 'C1', limit: null })).toMatchObject({ error: expect.any(String) })
    await tool(api(5), 'set_cycle_limit').run({ campaignId: 'C1', limit: 2 })
    await tool(api(null), 'set_cycle_limit').run({ campaignId: 'C1', limit: 3 })
    expect(set).toEqual([2, 3])
  })
})
