import { describe, expect, it } from 'vitest'
import { emptyMission, type Mission, type MissionInstruction } from '../src/shared/mission'
import { orderPhotos, photoViews } from '../src/shared/photos'

const brief = { title: 'Order', sections: [], directorNotes: '', writtenAt: '' }
const at = (type: string, rest: Partial<MissionInstruction>): MissionInstruction => ({ type, id: type, label: type, entity: null, faction: 'vc', tier: '', grid: '01000100', overrides: {}, extra: {}, ...rest })
const mission = (instructions: MissionInstruction[], withBrief = true): Mission => ({ ...emptyMission(2, 'rtbf_tien_giang'), instructions, ...(withBrief ? { brief } : {}) })

const pow = at('pow', {
  extra: { prisoners: '[[["class", "vn_b_men_aircrew_01"], ["name", "Thomas Reed Malloy"], ["face", "rtbf_cc_us_advisors_05"]], [["class", "vn_i_men_army_01"], ["name", "Lê Đức Hoài"], ["face", "rtbf_cc_ldnn_03"], ["speaker", "Male02CHI"]]]' },
  people: [
    { face: 'rtbf_cc_us_advisors_05', name: 'Thomas Reed Malloy', role: 'Sergeant, US Army', as: 'prisoner' },
    { face: 'rtbf_cc_ldnn_03', name: 'Lê Đức Hoài', role: 'ARVN lieutenant', as: 'prisoner' }
  ]
})
const hvt = at('hvt', { overrides: { hvtName: 'Võ Quốc Dư', hvtFace: 'rtbf_cc_vn_older_05' }, people: [{ face: 'rtbf_cc_vn_older_05', name: 'Võ Quốc Dư', role: 'District party secretary', as: 'hvt' }] })
const informant = at('kitCarson', { overrides: { name: 'Trần Đức Thiện', face: 'rtbf_cc_vn_older_02' }, people: [{ face: 'rtbf_cc_vn_older_02', name: 'Trần Đức Thiện', role: 'Hamlet chief', as: 'informant' }] })
// A Bright Light airman whose face RW_2 does not take yet: his name only.
const airman = at('brightlight', { overrides: { pilotName: 'Peter Kalani Kealoha' }, people: [{ face: 'rtbf_cc_us_advisors_09', name: 'Peter Kalani Kealoha', role: '1LT, USAF', as: 'pilot' }] })

describe('the order’s photographs', () => {
  it('one for each man the team is sent for whose face the game is sent, captioned by where it came from', () => {
    expect(orderPhotos(mission([pow, hvt, informant, airman]))).toEqual([
      { face: 'rtbf_cc_us_advisors_05', portraits: ['rtbf_cc_us_advisors_05'], name: 'Thomas Reed Malloy', role: 'Sergeant, US Army', caption: 'From his personnel file' },
      { face: 'rtbf_cc_ldnn_03', portraits: ['rtbf_cc_ldnn_03'], name: 'Lê Đức Hoài', role: 'ARVN lieutenant', caption: 'From his identity card' },
      { face: 'rtbf_cc_vn_older_05', portraits: ['rtbf_cc_vn_older_05_uniform', 'rtbf_cc_vn_older_05'], name: 'Võ Quốc Dư', role: 'District party secretary', caption: 'Copied from a captured document' }
    ])
  })

  it('none before the order is written, and none for scenery', () => {
    expect(orderPhotos(mission([pow], false))).toEqual([])
    expect(orderPhotos(mission([{ ...hvt, scenery: true }]))).toEqual([])
  })

  it('the screens get the image and never the face; a photo with no image yet is left out', () => {
    const views = photoViews(orderPhotos(mission([pow, hvt])), (face) => (face === 'rtbf_cc_vn_older_05' ? 'data:image/jpeg;base64,AAAA' : undefined))
    expect(views).toEqual([{ name: 'Võ Quốc Dư', role: 'District party secretary', caption: 'Copied from a captured document', image: 'data:image/jpeg;base64,AAAA' }])
    expect(JSON.stringify(views)).not.toContain('rtbf_cc_')
  })

  it('an HVT in uniform where that photo exists, else in the plain one; a prisoner always plain', () => {
    const images: Record<string, string> = { rtbf_cc_vn_older_05: 'plain', rtbf_cc_vn_older_05_uniform: 'uniform', rtbf_cc_ldnn_03: 'plain', rtbf_cc_ldnn_03_uniform: 'uniform' }
    const photos = orderPhotos(mission([pow, hvt]))
    expect(photoViews(photos, (p) => images[p]).map((v) => [v.name, v.image])).toEqual([['Lê Đức Hoài', 'plain'], ['Võ Quốc Dư', 'uniform']])
    delete images.rtbf_cc_vn_older_05_uniform
    expect(photoViews(photos, (p) => images[p]).find((v) => v.name === 'Võ Quốc Dư')?.image).toBe('plain')
  })
})
