export type Theme = 'dark' | 'light' | 'obsidian'

export const THEMES: { id: Theme; label: string }[] = [
  { id: 'dark', label: 'Leather' },
  { id: 'light', label: 'Parchment' },
  { id: 'obsidian', label: 'Obsidian' },
]

export const DEFAULT_THEME: Theme = 'dark'
export const THEME_KEY = 'fabula.theme'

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

/** Name of the theme button: what is on now, and what a click gives. */
export function themeSwitchHint(theme: Theme): string {
  return `Theme: ${themeLabel(theme)}. Switch to ${themeLabel(nextTheme(theme))}`
}
