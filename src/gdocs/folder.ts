/** Parse a Google Drive folder link or bare id. */
export function parseDriveFolderId(raw: string): string | null {
  const trimmed = raw.trim()
  if (!trimmed) return null

  // Bare id (Drive folder ids are typically alphanumeric + _ -)
  if (/^[a-zA-Z0-9_-]{10,}$/.test(trimmed) && !trimmed.includes('/') && !trimmed.includes('?')) {
    return trimmed
  }

  let url: URL
  try {
    url = new URL(trimmed)
  } catch {
    return null
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return null
  if (!/(^|\.)drive\.google\.com$/i.test(url.hostname)) return null

  // /drive/folders/<id> or /drive/u/0/folders/<id>
  const m = url.pathname.match(/\/folders\/([a-zA-Z0-9_-]+)/)
  if (m) return m[1]

  const idParam = url.searchParams.get('id')
  if (idParam && /^[a-zA-Z0-9_-]{10,}$/.test(idParam)) return idParam

  return null
}

export function driveFolderWebLink(folderId: string) {
  return `https://drive.google.com/drive/folders/${encodeURIComponent(folderId)}`
}
