import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { App } from './App'
import './styles.css'

async function start(): Promise<void> {
  // Opened in a plain browser from the dev server there is no preload; the stand-in is left out of the built app.
  if (import.meta.env.DEV && !window.rwbm) (await import('./browserPreview')).installBrowserPreview()
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <App />
    </StrictMode>
  )
}

void start()
