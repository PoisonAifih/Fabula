export function apiBaseUrl(): string | undefined {
  const raw = import.meta.env.VITE_API_URL
  if (typeof raw !== 'string') return undefined
  const trimmed = raw.trim().replace(/\/$/, '')
  return trimmed || undefined
}

export function apiEnabled() {
  return !!apiBaseUrl()
}
