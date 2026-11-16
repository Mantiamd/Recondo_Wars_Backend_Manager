import type { ScreenDef } from '../navigation'

export function Placeholder({ screen }: { screen: ScreenDef }) {
  return (
    <div className="panel">
      <h1>{screen.label}</h1>
      <p>{screen.purpose}</p>
      <p className="muted">Not built yet. See docs/UI_DESIGN.md for the wireframe.</p>
    </div>
  )
}
