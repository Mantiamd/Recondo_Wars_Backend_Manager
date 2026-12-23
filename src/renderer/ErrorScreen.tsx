import { Component, useEffect, useState, type ReactNode } from 'react'

// What is shown when a screen breaks, instead of an empty window, and when something fails behind one. Imports only React,
// since the players' page uses it too.

interface Props {
  // What broke, as the message begins: "This screen", "The page".
  what: string
  // Said under it: what is safe and what may be lost.
  safe: string
  // What Open It Again does; left out, the part that broke is drawn afresh.
  onAgain?: () => void
  // Another way out, where there is no menu beside it.
  other?: { label: string; onPress: () => void }
  children: ReactNode
}

export class ErrorBoundary extends Component<Props, { error?: Error }> {
  override state: { error?: Error } = {}

  static getDerivedStateFromError(thrown: unknown): { error: Error } {
    return { error: thrown instanceof Error ? thrown : new Error(String(thrown)) }
  }

  override render() {
    const { error } = this.state
    if (!error) return this.props.children
    const { what, safe, onAgain, other } = this.props
    return (
      <div className="panel" role="alert">
        <h1>Something Went Wrong</h1>
        <p>
          {what} stopped working. {safe}
        </p>
        <div className="button-row">
          <button onClick={onAgain ?? (() => this.setState({ error: undefined }))}>Open It Again</button>
          {other && (
            <button className="secondary" onClick={other.onPress}>
              {other.label}
            </button>
          )}
        </div>
        <details>
          <summary>What went wrong</summary>
          <pre className="mono error-details">{error.stack ?? error.message}</pre>
        </details>
      </div>
    )
  }
}

// The words of a failure: what Electron puts in front of one from the main process is left off.
export const failureText = (thrown: unknown): string => {
  const text = thrown instanceof Error ? thrown.message : String(thrown ?? '')
  return text.replace(/^Error invoking remote method '[^']*': (?:\w*Error: )?/, '').trim() || 'No reason was given.'
}

// Says so when something asked of the app failed and the screen that asked did not say it itself: without this a button
// stays grey, or a screen on "Loading…", with no word why.
export function FailureNotice({ onAgain }: { onAgain: () => void }) {
  const [text, setText] = useState<string>()
  useEffect(() => {
    const failed = (e: PromiseRejectionEvent) => setText(failureText(e.reason))
    window.addEventListener('unhandledrejection', failed)
    return () => window.removeEventListener('unhandledrejection', failed)
  }, [])
  if (text === undefined) return null
  return (
    <div className="failure-notice" role="alert">
      <span>
        <strong>That did not work:</strong> {text} If the screen seems stuck, open it again.
      </span>
      <button
        onClick={() => {
          setText(undefined)
          onAgain()
        }}
      >
        Open the Screen Again
      </button>
      <button className="secondary" onClick={() => setText(undefined)}>
        Dismiss
      </button>
    </div>
  )
}
