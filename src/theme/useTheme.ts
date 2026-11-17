import { useSyncExternalStore } from 'react'

type Theme = 'dark' | 'light'
const KEY = 'fabula.theme'

function readTheme(): Theme {
  try {
    return localStorage.getItem(KEY) === 'light' ? 'light' : 'dark'
  } catch {
    return 'dark'
  }
}

// One shared store so every toggle on screen stays in sync.
let current: Theme = readTheme()
const listeners = new Set<() => void>()
document.documentElement.dataset.theme = current

function setTheme(next: Theme) {
  current = next
  document.documentElement.dataset.theme = next
  try { localStorage.setItem(KEY, next) } catch { /* storage unavailable */ }
  listeners.forEach((l) => l())
}

function subscribe(l: () => void) {
  listeners.add(l)
  return () => { listeners.delete(l) }
}

export function useTheme() {
  const theme = useSyncExternalStore(subscribe, () => current)
  return { theme, toggle: () => setTheme(theme === 'dark' ? 'light' : 'dark') }
}
