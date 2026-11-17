// The colour theme is a per-machine preference, so it lives in the renderer's local storage rather than in any
// campaign. Storage can be unavailable; the app then simply starts on the default, Field TOC (dark). index.html
// and styles.css use Field TOC too, so the window is dark from its first paint.

export type Theme = 'field' | 'manila' | 'system'

export const THEMES: { id: Theme; label: string }[] = [
  { id: 'field', label: 'Field TOC (dark)' },
  { id: 'manila', label: 'Manila File (light)' },
  { id: 'system', label: 'Match system' }
]

const KEY = 'rwbm.theme'

export function loadTheme(): Theme {
  try {
    const saved = localStorage.getItem(KEY)
    if (THEMES.some((t) => t.id === saved)) return saved as Theme
  } catch {
    // Fall through to the default.
  }
  return 'field'
}

export function saveTheme(theme: Theme): void {
  try {
    localStorage.setItem(KEY, theme)
  } catch {
    // Not saved; the choice still applies for this session.
  }
}
