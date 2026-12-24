import { useSyncExternalStore } from 'react'

export type Theme = 'dark' | 'light' | 'obsidian'

export const THEMES: { id: Theme; label: string }[] = [
  { id: 'dark', label: 'Leather' },
  { id: 'light', label: 'Parchment' },
  { id: 'obsidian', label: 'Obsidian' },
]

const KEY = 'fabula.theme'
const DEFAULT_THEME: Theme = 'dark'

export function parseTheme(value: string | null | undefined): Theme {
  if (value === 'dark' || value === 'light' || value === 'obsidian') return value
  return DEFAULT_THEME
}

export function nextTheme(theme: Theme): Theme {
  const i = THEMES.findIndex((t) => t.id === theme)
  return THEMES[(i + 1) % THEMES.length].id
}

export function themeLabel(theme: Theme): string {
  return THEMES.find((t) => t.id === theme)?.label ?? THEMES[0].label
}

function readTheme(): Theme {
  try {
    return parseTheme(localStorage.getItem(KEY))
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
  try { localStorage.setItem(KEY, current) } catch { /* */ }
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
    nextLabel: themeLabel(nextTheme(theme)),
  }
}
