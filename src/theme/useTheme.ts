import { useSyncExternalStore } from 'react'
import {
  DEFAULT_THEME, nextTheme, parseTheme, THEME_KEY, themeLabel, themeSwitchHint, type Theme,
} from './theme'

export { THEMES, nextTheme, parseTheme, themeLabel, type Theme } from './theme'

function readTheme(): Theme {
  try {
    return parseTheme(localStorage.getItem(THEME_KEY))
  } catch {
    return DEFAULT_THEME
  }
}

let current: Theme = readTheme()
const listeners = new Set<() => void>()
document.documentElement.dataset.theme = current

export function setTheme(next: Theme) {
  current = parseTheme(next)
  document.documentElement.dataset.theme = current
  try { localStorage.setItem(THEME_KEY, current) } catch { /* */ }
  listeners.forEach((l) => l())
}

function subscribe(l: () => void) {
  listeners.add(l)
  return () => { listeners.delete(l) }
}

export function useTheme() {
  const theme = useSyncExternalStore(subscribe, () => current)
  return {
    theme,
    setTheme,
    cycle: () => setTheme(nextTheme(theme)),
    label: themeLabel(theme),
    switchHint: themeSwitchHint(theme),
  }
}
