const CLIENT_KEY = 'fabula.googleClientId'
const API_KEY_STORAGE = 'fabula.googleApiKey'
const SESSION_KEY = 'fabula.google.session'
const REMEMBER_KEY = 'fabula.google.connected'

export const DOCS_SCOPE = 'https://www.googleapis.com/auth/documents.readonly'
export const DRIVE_FILE_SCOPE = 'https://www.googleapis.com/auth/drive.file'
export const DRIVE_APPDATA_SCOPE = 'https://www.googleapis.com/auth/drive.appdata'
/** @deprecated Removed for public apps — kept only so old imports compile until cleaned. */
export const DRIVE_FULL_SCOPE = 'https://www.googleapis.com/auth/drive'

export type GoogleRemembered = {
  scopes: string[]
  loginHint?: string
  at: number
}

type SessionBlob = {
  token: string
  expiry: number
  scopes: string[]
}

let accessToken: string | null = null
let tokenExpiry = 0
let grantedScopes = new Set<string>()
const listeners = new Set<() => void>()
let refreshTimer: ReturnType<typeof setTimeout> | null = null
let hintFetch: Promise<void> | null = null
let silentRefreshFailed = false
let silentRefreshInFlight: Promise<boolean> | null = null
const REFRESH_AHEAD_MS = 5 * 60_000

type GoogleTokenClient = {
  requestAccessToken: (override?: {
    prompt?: string
    scope?: string
    hint?: string
  }) => void
}

type Gis = {
  accounts: {
    oauth2: {
      initTokenClient: (cfg: {
        client_id: string
        scope: string
        include_granted_scopes?: boolean
        hint?: string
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

export function builtInGoogleClientId(): string {
  try {
    const env = import.meta?.env?.VITE_GOOGLE_CLIENT_ID
    if (typeof env === 'string' && env.trim()) return env.trim()
  } catch { /* */ }
  return ''
}

export function hasBuiltInGoogleClientId() {
  return !!builtInGoogleClientId()
}

export function getGoogleClientId(): string {
  const builtIn = builtInGoogleClientId()
  if (builtIn) return builtIn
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

export function builtInGoogleApiKey(): string {
  try {
    const env = import.meta?.env?.VITE_GOOGLE_API_KEY
    if (typeof env === 'string' && env.trim()) return env.trim()
  } catch { /* */ }
  return ''
}

export function hasBuiltInGoogleApiKey() {
  return !!builtInGoogleApiKey()
}

export function getGoogleApiKeyOverride(): string {
  try {
    return localStorage.getItem(API_KEY_STORAGE)?.trim() ?? ''
  } catch {
    return ''
  }
}

export function getGoogleApiKey(): string {
  return getGoogleApiKeyOverride() || builtInGoogleApiKey()
}

export function setGoogleApiKey(key: string) {
  try {
    if (!key.trim()) localStorage.removeItem(API_KEY_STORAGE)
    else localStorage.setItem(API_KEY_STORAGE, key.trim())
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

function readSession(): SessionBlob | null {
  try {
    const raw = sessionStorage.getItem(SESSION_KEY)
    if (!raw) return null
    const v = JSON.parse(raw) as SessionBlob
    if (!v?.token || typeof v.expiry !== 'number') return null
    return v
  } catch {
    return null
  }
}

function writeSession() {
  try {
    if (!accessToken || !tokenExpiry) {
      sessionStorage.removeItem(SESSION_KEY)
      return
    }
    const blob: SessionBlob = {
      token: accessToken,
      expiry: tokenExpiry,
      scopes: [...grantedScopes],
    }
    sessionStorage.setItem(SESSION_KEY, JSON.stringify(blob))
  } catch { /* */ }
}

function clearSessionStore() {
  try { sessionStorage.removeItem(SESSION_KEY) } catch { /* */ }
}

export function getGoogleRemembered(): GoogleRemembered | null {
  try {
    const raw = localStorage.getItem(REMEMBER_KEY)
    if (!raw) return null
    const v = JSON.parse(raw) as GoogleRemembered
    if (!v || !Array.isArray(v.scopes)) return null
    return {
      scopes: v.scopes.filter((s) => typeof s === 'string' && s),
      loginHint: typeof v.loginHint === 'string' && v.loginHint ? v.loginHint : undefined,
      at: typeof v.at === 'number' ? v.at : 0,
    }
  } catch {
    return null
  }
}

function writeRemembered(patch?: Partial<GoogleRemembered>) {
  try {
    const prev = getGoogleRemembered()
    const scopes = patch?.scopes ?? (prev?.scopes ?? [...grantedScopes])
    if (!scopes.length) {
      localStorage.removeItem(REMEMBER_KEY)
      return
    }
    const next: GoogleRemembered = {
      scopes: [...new Set(scopes)],
      loginHint: patch?.loginHint !== undefined ? patch.loginHint : prev?.loginHint,
      at: patch?.at ?? Date.now(),
    }
    localStorage.setItem(REMEMBER_KEY, JSON.stringify(next))
  } catch { /* */ }
}

function clearRemembered() {
  try { localStorage.removeItem(REMEMBER_KEY) } catch { /* */ }
}

function restoreSessionFromStore() {
  const v = readSession()
  if (!v) return
  if (Date.now() > v.expiry) {
    clearSessionStore()
    return
  }
  accessToken = v.token
  tokenExpiry = v.expiry
  grantedScopes = new Set(v.scopes ?? [])
}

export function getGoogleAccessToken(): string | null {
  if (!accessToken) return null
  if (Date.now() > tokenExpiry - 30_000) return null
  return accessToken
}

export function isGoogleConnected() {
  return !!getGoogleAccessToken()
}

/** Live token or a remembered prior connection (may need reconnect). */
export function isGoogleSessionKnown() {
  return isGoogleConnected() || !!getGoogleRemembered()
}

export function googleNeedsReconnect() {
  return !isGoogleConnected() && !!getGoogleRemembered()
}

export function googleSilentRefreshFailed() {
  return silentRefreshFailed && !!getGoogleRemembered()
}

export function googleNeedsSilentRefresh() {
  if (!getGoogleRemembered() && !grantedScopes.size && !accessToken) return false
  if (!accessToken) return !!getGoogleRemembered()
  return Date.now() > tokenExpiry - REFRESH_AHEAD_MS
}

export function googleTokenExpiry() {
  return tokenExpiry
}

export function hasGoogleScope(scope: string) {
  if (grantedScopes.has(scope)) return true
  const rem = getGoogleRemembered()
  return !!rem?.scopes.includes(scope)
}

/** Live token actually carries this scope (ignores remembered-only grants). */
export function hasLiveGoogleScope(scope: string) {
  return !!getGoogleAccessToken() && grantedScopes.has(scope)
}

export function grantedGoogleScopes(): string[] {
  if (grantedScopes.size) return [...grantedScopes]
  return getGoogleRemembered()?.scopes ?? []
}

export function subscribeGoogleAuth(cb: () => void) {
  listeners.add(cb)
  return () => { listeners.delete(cb) }
}

/** prompt: consent only when requesting scopes not already known. */
export function pickGooglePrompt(requested: string[], interactive: boolean): '' | 'consent' {
  if (!interactive) return ''
  const known = new Set<string>([...grantedScopes, ...(getGoogleRemembered()?.scopes ?? [])])
  const needsConsent = requested.some((s) => !known.has(s))
  return needsConsent ? 'consent' : ''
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

async function fetchLoginHint(token: string): Promise<string | undefined> {
  try {
    const about = await fetch('https://www.googleapis.com/drive/v3/about?fields=user(emailAddress,displayName)', {
      headers: { Authorization: `Bearer ${token}` },
    })
    if (about.ok) {
      const json = await about.json() as { user?: { emailAddress?: string; displayName?: string } }
      const email = json.user?.emailAddress?.trim()
      if (email) return email
    }
  } catch { /* */ }
  try {
    const info = await fetch(`https://oauth2.googleapis.com/tokeninfo?access_token=${encodeURIComponent(token)}`)
    if (info.ok) {
      const json = await info.json() as { email?: string }
      const email = json.email?.trim()
      if (email) return email
    }
  } catch { /* */ }
  return undefined
}

function scheduleHintFetch() {
  if (!accessToken || hintFetch) return
  const tok = accessToken
  hintFetch = fetchLoginHint(tok)
    .then((hint) => {
      if (hint) writeRemembered({ loginHint: hint, scopes: [...grantedScopes], at: Date.now() })
      emit()
    })
    .catch(() => { /* */ })
    .finally(() => { hintFetch = null })
}

function clearProactiveRefresh() {
  if (refreshTimer) {
    clearTimeout(refreshTimer)
    refreshTimer = null
  }
}

function scheduleProactiveRefresh() {
  clearProactiveRefresh()
  if (!accessToken || !tokenExpiry) return
  if (typeof window === 'undefined') return
  const ms = tokenExpiry - Date.now() - 5 * 60_000
  const delay = Math.max(5_000, ms)
  refreshTimer = setTimeout(() => {
    void silentRefreshKnownScopes()
  }, delay)
}

async function silentRefreshKnownScopes() {
  const scopes = grantedScopes.size
    ? [...grantedScopes]
    : (getGoogleRemembered()?.scopes ?? [])
  if (!scopes.length) return false
  try {
    await requestToken({ scopes, interactive: false })
    silentRefreshFailed = false
    emit()
    return true
  } catch {
    silentRefreshFailed = true
    emit()
    return false
  }
}

export async function trySilentGoogleRefresh(): Promise<boolean> {
  if (silentRefreshInFlight) return silentRefreshInFlight
  if (!googleNeedsSilentRefresh()) return !!getGoogleAccessToken()
  if (!getGoogleClientId()) return false
  silentRefreshInFlight = silentRefreshKnownScopes().finally(() => {
    silentRefreshInFlight = null
  })
  return silentRefreshInFlight
}

export async function reconnectGoogleOnce(): Promise<string> {
  const scopes = grantedScopes.size
    ? [...grantedScopes]
    : (getGoogleRemembered()?.scopes ?? [DOCS_SCOPE])
  const tok = await requestToken({ scopes, interactive: true })
  silentRefreshFailed = false
  emit()
  return tok
}

function applyToken(token: string, expiresIn: number | undefined, scopeStr: string | undefined, requested: string[]) {
  accessToken = token
  tokenExpiry = Date.now() + (expiresIn ?? 3600) * 1000
  rememberScopes(scopeStr, requested)
  writeSession()
  writeRemembered({ scopes: [...grantedScopes], at: Date.now() })
  silentRefreshFailed = false
  scheduleHintFetch()
  scheduleProactiveRefresh()
  emit()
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
  if (!clientId) throw new Error('Google sign-in is not available on this copy of Fabula yet.')
  if (!window.google?.accounts?.oauth2) throw new Error('Google Identity Services not loaded.')

  const scope = opts.scopes.join(' ')
  const prompt = pickGooglePrompt(opts.scopes, opts.interactive)
  const hint = getGoogleRemembered()?.loginHint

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
      hint,
      callback: (resp) => {
        if (resp.error || !resp.access_token) {
          const stillLive = !opts.interactive && !!accessToken && Date.now() < tokenExpiry
          if (!stillLive) {
            accessToken = null
            tokenExpiry = 0
            clearSessionStore()
            clearProactiveRefresh()
          }
          emit()
          finish(false, new Error(resp.error || 'Google sign-in failed.'))
          return
        }
        applyToken(resp.access_token, resp.expires_in, resp.scope, opts.scopes)
        finish(true)
      },
    })

    const timer = setTimeout(() => finish(false), opts.interactive ? 120_000 : 25_000)
    try {
      client.requestAccessToken({
        prompt,
        hint,
      })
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
  if (existing && hasLiveGoogleScope(DOCS_SCOPE)) return existing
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
  if (existing && hasLiveGoogleScope(DRIVE_FILE_SCOPE)) return existing
  const scopes = [DOCS_SCOPE, DRIVE_FILE_SCOPE]
  try {
    return await requestToken({ scopes, interactive: false })
  } catch {
    if (!interactive) throw new Error('Silent re-auth failed.')
    return requestToken({ scopes, interactive: true })
  }
}

/** drive.appdata for sync provider (hidden app folder). */
export async function ensureAppDataToken(opts?: { interactive?: boolean }): Promise<string> {
  const interactive = opts?.interactive !== false
  const existing = getGoogleAccessToken()
  if (existing && hasLiveGoogleScope(DRIVE_APPDATA_SCOPE)) return existing
  if (!interactive) {
    const refreshed = await trySilentGoogleRefresh()
    const live = getGoogleAccessToken()
    if (refreshed && live && hasLiveGoogleScope(DRIVE_APPDATA_SCOPE)) return live
  }
  const scopes = [DRIVE_APPDATA_SCOPE]
  try {
    return await requestToken({ scopes, interactive: false })
  } catch {
    if (!interactive) throw new Error('Silent re-auth failed.')
    return requestToken({ scopes, interactive: true })
  }
}

export function disconnectGoogleDocs() {
  const tok = accessToken
  accessToken = null
  tokenExpiry = 0
  grantedScopes = new Set()
  clearSessionStore()
  clearRemembered()
  clearProactiveRefresh()
  silentRefreshFailed = false
  emit()
  if (tok && window.google?.accounts?.oauth2) {
    try {
      window.google.accounts.oauth2.revoke(tok)
    } catch { /* */ }
  }
}

/** Test helpers — not for app UI. */
export const __googleAuthTest = {
  SESSION_KEY,
  REMEMBER_KEY,
  restoreSessionFromStore,
  readSession,
  writeSession,
  clearSessionStore,
  applyTokenForTest(token: string, expiry: number, scopes: string[]) {
    accessToken = token
    tokenExpiry = expiry
    grantedScopes = new Set(scopes)
    writeSession()
    writeRemembered({ scopes, at: Date.now() })
  },
  resetMemory() {
    accessToken = null
    tokenExpiry = 0
    grantedScopes = new Set()
    silentRefreshFailed = false
    clearProactiveRefresh()
  },
  googleNeedsSilentRefresh,
  trySilentGoogleRefresh,
  getMemory() {
    return { accessToken, tokenExpiry, scopes: [...grantedScopes] }
  },
}

if (typeof window !== 'undefined') {
  restoreSessionFromStore()
  queueMicrotask(() => {
    if (getGoogleAccessToken()) {
      scheduleProactiveRefresh()
      scheduleHintFetch()
    }
    void trySilentGoogleRefresh()
  })
  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') void trySilentGoogleRefresh()
    })
  }
}
