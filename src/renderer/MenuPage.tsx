import type { ReactNode } from 'react'

// A page of the main menu for one of the app's own screens (Settings, Map Library, Module Registry): its title, a
// line on what it is, and the way back. These belong to the app, not to a campaign.
export function MenuPage({ title, intro, onBack, children }: { title: string; intro: string; onBack: () => void; children: ReactNode }) {
  return (
    <div className="start">
      <header className="start-title">
        <div>
          <h1>{title}</h1>
          <p className="muted">{intro}</p>
        </div>
        <button className="secondary" onClick={onBack}>
          ◀ Back
        </button>
      </header>
      {children}
    </div>
  )
}
