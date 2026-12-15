export type ParsedGoogleDoc = {
  docId: string
  tabId?: string
}

/** Parse docs.google.com document URLs (edit, preview, hash, ?tab=). */
export function parseGoogleDocUrl(raw: string): ParsedGoogleDoc | null {
  const trimmed = raw.trim()
  if (!trimmed) return null
  let url: URL
  try {
    url = new URL(trimmed)
  } catch {
    return null
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return null
  if (!/(^|\.)docs\.google\.com$/i.test(url.hostname)) return null
  const m = url.pathname.match(/\/document\/d\/([a-zA-Z0-9_-]+)/)
  if (!m) return null
  const docId = m[1]
  let tabId: string | undefined
  const tabParam = url.searchParams.get('tab')
  if (tabParam) tabId = tabParam
  // #tab=… is uncommon; also ignore #heading=…
  const hash = url.hash.replace(/^#/, '')
  if (!tabId && hash.startsWith('tab=')) tabId = decodeURIComponent(hash.slice(4))
  return { docId, tabId }
}

export function extractGoogleDocId(url: string): string | null {
  return parseGoogleDocUrl(url)?.docId ?? null
}

export function googleDocEditUrl(docId: string, tabId?: string) {
  const base = `https://docs.google.com/document/d/${docId}/edit`
  return tabId ? `${base}?tab=${encodeURIComponent(tabId)}` : base
}

export function googleDocPreviewUrl(docId: string, tabId?: string) {
  const base = `https://docs.google.com/document/d/${docId}/preview`
  return tabId ? `${base}?tab=${encodeURIComponent(tabId)}` : base
}
