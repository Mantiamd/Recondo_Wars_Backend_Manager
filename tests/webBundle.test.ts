import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

// The players' page (src/web) is published in the clear on a public site. Only what it imports ends up there, so
// it may import nothing of the app's rules, guidance, catalogues or Game Master screens: only the board's types,
// the encryption, the board view and the map sheets (docs/PLAYER_ACCESS_PROPOSAL.md section 9).

const ROOT = resolve(__dirname, '..')
const ALLOWED = new Set(['src/web/main.tsx', 'src/web/SpotReportForm.tsx', 'src/web/send.ts', 'src/web/DebriefSend.tsx', 'src/renderer/DebriefForm.tsx', 'src/shared/debriefForm.ts', 'src/shared/mapMark.ts', 'src/shared/spotReport.ts', 'src/shared/boardCrypto.ts', 'src/renderer/BoardView.tsx', 'src/renderer/PersonnelView.tsx', 'src/renderer/MapSymbol.tsx', 'src/renderer/EndingView.tsx', 'src/renderer/OtherSideView.tsx', 'src/renderer/sheetCut.tsx', 'src/shared/otherSidePage.ts', 'src/shared/gameTime.ts', 'src/renderer/BoardMapLog.tsx', 'src/renderer/kept.ts', 'src/renderer/ErrorScreen.tsx', 'src/renderer/Protractor.tsx', 'src/renderer/mapImages.ts', 'src/shared/mapSets.ts', 'src/shared/mapSets.json', 'src/renderer/styles.css'])
const PACKAGES = new Set(['react', 'react-dom/client', 'react/jsx-runtime'])

// The modules a file imports at run time: `import type` is left out, since it is gone from the built page.
function runtimeImports(file: string): string[] {
  const text = readFileSync(file, 'utf8')
  const found: string[] = []
  for (const m of text.matchAll(/^\s*import\s+(?!type\s)(?:[^'";]*?\sfrom\s+)?['"]([^'"]+)['"]/gm)) found.push(m[1]!)
  for (const m of text.matchAll(/import\(\s*['"]([^'"]+)['"]\s*\)/g)) found.push(m[1]!)
  return found
}

function resolveLocal(from: string, spec: string): string {
  const base = resolve(dirname(from), spec)
  for (const candidate of [base, `${base}.ts`, `${base}.tsx`, join(base, 'index.ts')]) if (existsSync(candidate) && !candidate.endsWith(dirname(candidate))) return candidate
  return base
}

describe('the players’ page', () => {
  it('imports only the board view, the encryption and the map sheets', () => {
    const seen = new Set<string>()
    const outside: string[] = []
    const visit = (file: string) => {
      const rel = relative(ROOT, file).split('\\').join('/')
      if (seen.has(rel)) return
      seen.add(rel)
      if (/\.(jpg|png|css)$/.test(rel)) {
        if (!rel.startsWith('src/renderer/assets/maps/') && !ALLOWED.has(rel)) outside.push(rel)
        return
      }
      if (!ALLOWED.has(rel)) outside.push(rel)
      for (const spec of runtimeImports(file)) {
        if (spec.startsWith('.')) visit(resolveLocal(file, spec))
        else if (!PACKAGES.has(spec)) outside.push(`${rel} → ${spec}`)
      }
    }
    visit(join(ROOT, 'src/web/main.tsx'))
    expect(outside).toEqual([])
    expect([...seen]).toEqual(expect.arrayContaining(['src/shared/boardCrypto.ts', 'src/renderer/BoardView.tsx']))
  })

  it('once built, carries none of the app’s own words', () => {
    const assets = join(ROOT, 'out/web/assets')
    if (!existsSync(assets)) return
    const code = readdirSync(assets)
      .filter((f) => f.endsWith('.js'))
      .map((f) => readFileSync(join(assets, f), 'utf8'))
      .join('\n')
    // A rule id, a guidance key, a prompt word and the app's bridge: each would mean app code was published.
    for (const word of ['trucks-off-road', 'enemyKnows', 'rulesFromTheCampaignAuthor', 'window.rwbm', 'directorNotes', 'opforCommander']) expect(code, word).not.toContain(word)
  })
})
