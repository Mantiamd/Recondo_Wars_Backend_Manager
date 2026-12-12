import { StrictMode, useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import type { TeamBoard } from '../shared/board'
import type { MapMark } from '../shared/mapMark'
import { openSite, type SignInKeys } from '../shared/boardCrypto'
import { BoardView } from '../renderer/BoardView'
import { DebriefSend } from './DebriefSend'
import { SpotReportForm } from './SpotReportForm'
import { sendToInbox } from './send'
import '../renderer/styles.css'

// The players' page (docs/PLAYER_ACCESS_PROPOSAL.md section 9), published to GitHub Pages beside the encrypted
// boards. A player types their code; the page opens their team's board in the browser. Nothing is sent anywhere.
//
// This file and everything it imports are published in the clear, so it may import only the board's types,
// boardCrypto, the spot report rules, BoardView and SpotReportForm. tests/webBundle.test.ts checks this.

const REMEMBER = 'rwbm-code'

const remembered = (): string => {
  try {
    return localStorage.getItem(REMEMBER) ?? ''
  } catch {
    return ''
  }
}
const remember = (code: string | undefined) => {
  try {
    if (code) localStorage.setItem(REMEMBER, code)
    else localStorage.removeItem(REMEMBER)
  } catch {
    // Private windows may refuse storage; signing in still works.
  }
}

// A published file, never from the browser's cache: board files are renamed at every Publish.
const read = async (path: string): Promise<string | undefined> => {
  try {
    const response = await fetch(path, { cache: 'no-store' })
    return response.ok ? await response.text() : undefined
  } catch {
    return undefined
  }
}

function Page() {
  const [code, setCode] = useState(remembered)
  const [keep, setKeep] = useState(remembered() !== '')
  const [board, setBoard] = useState<TeamBoard>()
  const [keys, setKeys] = useState<SignInKeys>()
  const [message, setMessage] = useState<string>()
  const [busy, setBusy] = useState(false)
  const supported = typeof globalThis.crypto?.subtle !== 'undefined'

  const signIn = async (typed: string) => {
    setBusy(true)
    setMessage(undefined)
    let result = await openSite(typed, read)
    // A Publish may have landed between reading the index and the board: read both again once.
    if (!result.ok && result.message.includes('missing')) result = await openSite(typed, read)
    setBusy(false)
    if (!result.ok) return setMessage(result.message)
    remember(keep ? typed : undefined)
    setBoard(result.board)
    setKeys(result.keys)
    // Once per sign-in on this browser: tells the Game Master's app a board was opened (the setup wizard's "see it
    // work"). It carries nothing but the signature.
    if (result.board.inbox) {
      const key = `rwbm-opened-${result.board.team.id}-${result.board.version}`
      let told = false
      try {
        told = sessionStorage.getItem(key) !== null
        sessionStorage.setItem(key, '1')
      } catch {
        // No storage: tell it anyway.
      }
      if (!told) void sendToInbox(result.board, result.keys, 'opened', {}).catch(() => undefined)
    }
  }

  // An address ending #order (the "Read the Order" link in Discord) opens the board at the order once it is signed
  // in: the order is on the page only after the board is opened, so the browser cannot jump there itself.
  useEffect(() => {
    if (board && window.location.hash === '#order') requestAnimationFrame(() => document.getElementById('order')?.scrollIntoView({ block: 'start' }))
  }, [board])

  useEffect(() => {
    if (supported && code !== '') void signIn(code)
    // Only on first load, with a remembered code.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  if (!supported) {
    return (
      <section className="panel">
        <h1>Team Board</h1>
        <p>This browser cannot open the board. Use a current version of Chrome, Edge, Firefox or Safari.</p>
      </section>
    )
  }
  if (board) {
    return (
      <main style={{ maxWidth: 1100, margin: '0 auto', padding: 16 }}>
        <div className="button-row">
          <button className="secondary" onClick={() => void signIn(code)} disabled={busy}>
            Check for a Newer Board
          </button>
          <button
            className="secondary"
            onClick={() => {
              remember(undefined)
              setBoard(undefined)
              setCode('')
            }}
          >
            Sign Out
          </button>
        </div>
        <BoardView
          board={board}
          {...(keys && board.inbox
            ? {
                onMark: async (mark: MapMark) => {
                  try {
                    await sendToInbox(board, keys, 'map', mark)
                    return { ok: true, message: 'Sent. It shows on the map once the Game Master’s app has taken it in and published.' }
                  } catch (error) {
                    return { ok: false, message: `Not sent: ${error instanceof Error ? error.message : String(error)}. Try again in a moment.` }
                  }
                }
              }
            : {})}
        />
        {keys && <SpotReportForm board={board} keys={keys} />}
        {keys && <DebriefSend board={board} keys={keys} />}
      </main>
    )
  }
  return (
    <main style={{ maxWidth: 520, margin: '10vh auto', padding: 16 }}>
      <section className="panel">
        <h1>Team Board</h1>
        <p className="muted">Enter the code your Game Master gave you.</p>
        <label className="field">
          Code
          <input value={code} autoComplete="off" placeholder="XXXX-XXXX-XXXX" onChange={(e) => setCode(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && !busy && void signIn(code)} />
        </label>
        <label>
          <input type="checkbox" checked={keep} onChange={(e) => setKeep(e.target.checked)} /> Remember me on this device
        </label>
        <div className="button-row">
          <button onClick={() => void signIn(code)} disabled={busy || code.trim() === ''}>
            {busy ? 'Opening…' : 'Open Board'}
          </button>
        </div>
        {message && <p className="issues error">✗ {message}</p>}
      </section>
    </main>
  )
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Page />
  </StrictMode>
)
