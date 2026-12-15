const CLIENT_KEY = 'fabula.googleClientId'

export const DOCS_SCOPE = 'https://www.googleapis.com/auth/documents.readonly'
export const DRIVE_FILE_SCOPE = 'https://www.googleapis.com/auth/drive.file'
export const DRIVE_APPDATA_SCOPE = 'https://www.googleapis.com/auth/drive.appdata'
/** @deprecated Removed for public apps — kept only so old imports compile until cleaned. */
export const DRIVE_FULL_SCOPE = 'https://www.googleapis.com/auth/drive'

let accessToken: string | null = null
let tokenExpiry = 0
let grantedScopes = new Set<string>()
const listeners = new Set<() => void>()

type GoogleTokenClient = {
  requestAccessToken: (override?: { prompt?: string; scope?: string }) => void
}

type Gis = {
  accounts: {
    oauth2: {
      initTokenClient: (cfg: {
        client_id: string
        scope: string
        include_granted_scopes?: boolean
        callback: (resp: {
          access_token?: string
          expires_in?: number
          scope?: string
          error?: string
        }) => void
      }) => GoogleTokenClient
      revoke: (token: string, done?: () => void) => void
    }
  }
}

declare global {
  interface Window {
    google?: Gis
    __TAURI__?: unknown
  }
}

function emit() {
  listeners.forEach((l) => l())
}

export function isTauriShell() {
  return typeof window !== 'undefined' && !!window.__TAURI__
}

export function getGoogleClientId(): string {
  const env = import.meta.env.VITE_GOOGLE_CLIENT_ID
  if (typeof env === 'string' && env.trim()) return env.trim()
  try {
    return localStorage.getItem(CLIENT_KEY)?.trim() ?? ''
  } catch {
    return ''
  }
}

export function setGoogleClientId(id: string) {
  try {
    if (!id.trim()) localStorage.removeItem(CLIENT_KEY)
    else localStorage.setItem(CLIENT_KEY, id.trim())
  } catch { /* */ }
  emit()
}

/** Full Drive access is no longer offered. */
export function getAllowFullDrive(): boolean {
  return false
}

export function setAllowFullDrive(_on: boolean) {
  try {
    localStorage.removeItem('fabula.googleFullDrive')
  } catch { /* */ }
  emit()
}

export function getGoogleAccessToken(): string | null {
  if (!accessToken) return null
  if (Date.now() > tokenExpiry - 30_000) return null
  return accessToken
}

export function isGoogleConnected() {
  return !!getGoogleAccessToken()
}

export function hasGoogleScope(scope: string) {
  return grantedScopes.has(scope)
}

export function grantedGoogleScopes(): string[] {
  return [...grantedScopes]
}

export function subscribeGoogleAuth(cb: () => void) {
  listeners.add(cb)
  return () => { listeners.delete(cb) }
}

function loadGisScript(): Promise<void> {
  if (typeof window === 'undefined') return Promise.reject(new Error('no window'))
  if (window.google?.accounts?.oauth2) return Promise.resolve()
  return new Promise((resolve, reject) => {
    const existing = document.querySelector('script[data-fabula-gsi]')
    if (existing) {
      existing.addEventListener('load', () => resolve())
      existing.addEventListener('error', () => reject(new Error('GIS load failed')))
      return
    }
    const s = document.createElement('script')
    s.src = 'https://accounts.google.com/gsi/client'
    s.async = true
    s.dataset.fabulaGsi = '1'
    s.onload = () => resolve()
    s.onerror = () => reject(new Error('GIS load failed'))
    document.head.appendChild(s)
  })
}

function rememberScopes(scopeStr: string | undefined, requested: string[]) {
  if (scopeStr) {
    for (const s of scopeStr.split(/\s+/).filter(Boolean)) grantedScopes.add(s)
  }
  for (const s of requested) grantedScopes.add(s)
}

async function requestToken(opts: {
  scopes: string[]
  interactive: boolean
}): Promise<string> {
  if (isTauriShell()) {
    throw new Error('Connect from the web version, or download .txt instead.')
  }
  await loadGisScript()
  const clientId = getGoogleClientId()
  if (!clientId) throw new Error('Google OAuth client ID is not configured.')
  if (!window.google?.accounts?.oauth2) throw new Error('Google Identity Services not loaded.')

  const scope = opts.scopes.join(' ')
  return new Promise((resolve, reject) => {
    let settled = false
    const finish = (ok: boolean, err?: Error) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      if (ok) {
        const tok = getGoogleAccessToken()
        if (tok) resolve(tok)
        else reject(err ?? new Error('No token'))
      } else {
        reject(err ?? new Error(opts.interactive
          ? 'Google sign-in was cancelled or failed.'
          : 'Silent re-auth failed.'))
      }
    }

    const client = window.google!.accounts.oauth2.initTokenClient({
      client_id: clientId,
      scope,
      include_granted_scopes: true,
      callback: (resp) => {
        if (resp.error || !resp.access_token) {
          accessToken = null
          tokenExpiry = 0
          emit()
          finish(false, new Error(resp.error || 'Google sign-in failed.'))
          return
        }
        accessToken = resp.access_token
        tokenExpiry = Date.now() + (resp.expires_in ?? 3600) * 1000
        rememberScopes(resp.scope, opts.scopes)
        emit()
        finish(true)
      },
    })

    const timer = setTimeout(() => finish(false), 120_000)
    try {
      client.requestAccessToken({ prompt: opts.interactive ? 'consent' : '' })
    } catch (e) {
      finish(false, e instanceof Error ? e : new Error('Google popup failed'))
    }
  })
}

export async function connectGoogleDocs(opts?: { interactive?: boolean }): Promise<string> {
  const interactive = opts?.interactive !== false
  return requestToken({ scopes: [DOCS_SCOPE], interactive })
}

export async function ensureGoogleToken(): Promise<string> {
  const existing = getGoogleAccessToken()
  if (existing && hasGoogleScope(DOCS_SCOPE)) return existing
  try {
    return await requestToken({ scopes: [DOCS_SCOPE], interactive: false })
  } catch {
    return requestToken({ scopes: [DOCS_SCOPE], interactive: true })
  }
}

/** drive.file for Save-to-Drive / Create Fabula folder exports. */
export async function ensureDriveToken(opts?: { interactive?: boolean }): Promise<string> {
  const interactive = opts?.interactive !== false
  const existing = getGoogleAccessToken()
  if (existing && hasGoogleScope(DRIVE_FILE_SCOPE)) return existing
  const scopes = [DOCS_SCOPE, DRIVE_FILE_SCOPE]
  try {
    if (!interactive) return await requestToken({ scopes, interactive: false })
  } catch { /* */ }
  return requestToken({ scopes, interactive: true })
}

/** drive.appdata for sync provider (hidden app folder). */
export async function ensureAppDataToken(opts?: { interactive?: boolean }): Promise<string> {
  const interactive = opts?.interactive !== false
  const existing = getGoogleAccessToken()
  if (existing && hasGoogleScope(DRIVE_APPDATA_SCOPE)) return existing
  const scopes = [DRIVE_APPDATA_SCOPE]
  try {
    if (!interactive) return await requestToken({ scopes, interactive: false })
  } catch { /* */ }
  return requestToken({ scopes, interactive: true })
}

export function disconnectGoogleDocs() {
  const tok = accessToken
  accessToken = null
  tokenExpiry = 0
  grantedScopes = new Set()
  emit()
  if (tok && window.google?.accounts?.oauth2) {
    try {
      window.google.accounts.oauth2.revoke(tok)
    } catch { /* */ }
  }
}
