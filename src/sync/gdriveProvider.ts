import {
  DRIVE_APPDATA_SCOPE, ensureAppDataToken, getGoogleAccessToken, getGoogleRemembered,
  grantedGoogleScopes, hasLiveGoogleScope, isGoogleSessionKnown,
} from '../gdocs/auth'
import { MANIFEST_KEY, parseManifest } from './manifest'
import type { PutFileOpts, SyncProvider } from './provider'

const FLAT_PREFIX = 'fabula-sync__'
const META_PREFIX = 'fabula.gdrive.'
const FETCH_MS = 25_000

type FileMeta = { id: string; etag?: string; modifiedTime?: string }
type DriveFile = {
  id: string
  name: string
  md5Checksum?: string
  modifiedTime?: string
}

type DriveTestHooks = {
  fetch?: typeof fetch
  token?: () => Promise<string>
  timeoutMs?: number
}

let testHooks: DriveTestHooks = {}
let lastDriveError: string | null = null
let nameIndex: Map<string, DriveFile[]> | null = null

export function setDriveTestHooks(hooks: DriveTestHooks) {
  testHooks = hooks
  nameIndex = null
}

export function getLastDriveError() {
  return lastDriveError
}

export function driveFlatName(key: string): string {
  const k = key.replace(/^\/+/, '')
  if (k === MANIFEST_KEY || k === 'manifest.json') return `${FLAT_PREFIX}manifest.json`
  if (k.startsWith('chapters/')) return `${FLAT_PREFIX}chapters__${k.slice('chapters/'.length)}`
  if (k.startsWith('groups/')) return `${FLAT_PREFIX}groups__${k.slice('groups/'.length)}`
  return `${FLAT_PREFIX}${k.replace(/\//g, '__')}`
}

function sleep(ms: number) {
  return new Promise((r) => setTimeout(r, ms))
}

function rememberError(e: unknown) {
  lastDriveError = e instanceof Error ? e.message : String(e)
}

async function withBackoff<T>(fn: () => Promise<T>): Promise<T> {
  let attempt = 0
  while (true) {
    try {
      return await fn()
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e)
      const retryable = /429|500|502|503|rateLimitExceeded|userRateLimitExceeded|timed out/i.test(msg)
        && !/accessNotConfigured|insufficientPermissions|Drive API not enabled|missing permission/i.test(msg)
      attempt++
      if (!retryable || attempt > 5) throw e
      const wait = Math.min(30_000, 500 * 2 ** attempt) + Math.floor(Math.random() * 400)
      await sleep(wait)
    }
  }
}

/** Background Drive token: silent only. Never opens a popup. */
export async function driveSyncToken(): Promise<string> {
  if (testHooks.token) return testHooks.token()
  const existing = getGoogleAccessToken()
  if (existing && hasLiveGoogleScope(DRIVE_APPDATA_SCOPE)) return existing
  try {
    return await ensureAppDataToken({ interactive: false })
  } catch {
    throw new Error('Google Drive sign-in required')
  }
}

async function driveError(res: Response, action: string): Promise<Error> {
  let reason = ''
  let message = ''
  try {
    const j = await res.json() as {
      error?: { message?: string; status?: string; errors?: { reason?: string }[] }
    }
    reason = j.error?.errors?.[0]?.reason || j.error?.status || ''
    message = j.error?.message || ''
  } catch { /* */ }
  if (reason === 'accessNotConfigured' || /accessNotConfigured/i.test(message)) {
    return new Error('Drive API not enabled')
  }
  if (
    reason === 'insufficientPermissions'
    || (res.status === 403 && /insufficient|permission/i.test(`${reason} ${message}`))
  ) {
    return new Error('missing permission')
  }
  if (res.status === 401) return new Error('Google Drive sign-in required (401)')
  const extra = reason || message
  return new Error(extra ? `${action} (${res.status}: ${extra})` : `${action} (${res.status})`)
}

async function rawFetch(path: string, init?: RequestInit): Promise<Response> {
  const fetchFn = testHooks.fetch ?? fetch
  const timeoutMs = testHooks.timeoutMs ?? FETCH_MS
  const ac = new AbortController()
  const timer = setTimeout(() => ac.abort(), timeoutMs)
  try {
    return await fetchFn(`https://www.googleapis.com${path}`, { ...init, signal: ac.signal })
  } catch (e) {
    if (e instanceof Error && (e.name === 'AbortError' || /aborted/i.test(e.message))) {
      throw new Error('Drive request timed out')
    }
    throw e
  } finally {
    clearTimeout(timer)
  }
}

async function driveFetch(path: string, init?: RequestInit): Promise<Response> {
  const tok = await driveSyncToken()
  const headers = new Headers(init?.headers)
  headers.set('Authorization', `Bearer ${tok}`)
  let res = await rawFetch(path, { ...init, headers })
  if (res.status === 401) {
    try {
      await ensureAppDataToken({ interactive: false })
    } catch {
      throw new Error('Google Drive sign-in required (401)')
    }
    const tok2 = await driveSyncToken()
    headers.set('Authorization', `Bearer ${tok2}`)
    res = await rawFetch(path, { ...init, headers })
    if (res.status === 401) throw new Error('Google Drive sign-in required (401)')
  }
  return res
}

function cacheGet(key: string): FileMeta | null {
  try {
    const raw = localStorage.getItem(META_PREFIX + key)
    if (!raw) return null
    return JSON.parse(raw) as FileMeta
  } catch {
    return null
  }
}

function cacheSet(key: string, meta: FileMeta) {
  try {
    localStorage.setItem(META_PREFIX + key, JSON.stringify(meta))
  } catch { /* */ }
}

function cacheDel(key: string) {
  try {
    localStorage.removeItem(META_PREFIX + key)
  } catch { /* */ }
}

function pickNewest(files: DriveFile[]): DriveFile {
  return [...files].sort((a, b) => {
    const ta = a.modifiedTime ? Date.parse(a.modifiedTime) : 0
    const tb = b.modifiedTime ? Date.parse(b.modifiedTime) : 0
    return tb - ta
  })[0]
}

async function listAppDataFiles(): Promise<DriveFile[]> {
  const out: DriveFile[] = []
  let pageToken = ''
  do {
    const q = encodeURIComponent('trashed=false')
    const page = pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : ''
    const res = await driveFetch(
      `/drive/v3/files?spaces=appDataFolder&q=${q}&pageSize=1000${page}`
      + '&fields=nextPageToken,files(id,name,md5Checksum,modifiedTime)',
    )
    if (!res.ok) throw await driveError(res, 'Drive list failed')
    const json = await res.json() as { files?: DriveFile[]; nextPageToken?: string }
    for (const f of json.files ?? []) {
      if (f?.id && f?.name) out.push(f)
    }
    pageToken = json.nextPageToken ?? ''
  } while (pageToken)
  return out
}

async function deleteById(id: string) {
  const res = await driveFetch(`/drive/v3/files/${id}`, { method: 'DELETE' })
  if (res.status !== 404 && !res.ok) throw await driveError(res, 'Drive delete failed')
}

async function refreshIndex(opts?: { dedupe?: boolean }): Promise<Map<string, DriveFile[]>> {
  const files = await listAppDataFiles()
  const map = new Map<string, DriveFile[]>()
  for (const f of files) {
    if (!f.name.startsWith(FLAT_PREFIX)) continue
    const list = map.get(f.name) ?? []
    list.push(f)
    map.set(f.name, list)
  }
  if (opts?.dedupe !== false) {
    for (const [name, list] of map) {
      if (list.length < 2) continue
      const keep = pickNewest(list)
      for (const extra of list) {
        if (extra.id === keep.id) continue
        await deleteById(extra.id).catch(() => { /* */ })
      }
      map.set(name, [keep])
    }
  }
  nameIndex = map
  return map
}

async function lookupName(driveName: string, force = false): Promise<DriveFile | null> {
  if (force || !nameIndex) await refreshIndex()
  const list = nameIndex?.get(driveName)
  if (list?.length) return pickNewest(list)
  if (!force) {
    await refreshIndex()
    const again = nameIndex?.get(driveName)
    if (again?.length) return pickNewest(again)
  }
  return null
}

export type DriveInspectReport = {
  account: string | null
  scopes: string[]
  fileCount: number
  duplicates: number
  manifestAbsent: boolean
  recordsByTable: Record<string, number>
  lastError: string | null
  text: string
}

export async function inspectGoogleDriveSync(): Promise<DriveInspectReport> {
  const account = getGoogleRemembered()?.loginHint ?? null
  const scopes = grantedGoogleScopes()
  try {
    const map = await refreshIndex({ dedupe: false })
    let duplicates = 0
    let fileCount = 0
    for (const list of map.values()) {
      fileCount += list.length
      if (list.length > 1) duplicates += list.length - 1
    }
    const manFiles = map.get(driveFlatName(MANIFEST_KEY)) ?? []
    let manifestAbsent = manFiles.length === 0
    const recordsByTable: Record<string, number> = {}
    if (!manifestAbsent) {
      const keep = pickNewest(manFiles)
      const res = await driveFetch(`/drive/v3/files/${keep.id}?alt=media`)
      if (res.status === 404) manifestAbsent = true
      else if (!res.ok) throw await driveError(res, 'Drive get failed')
      else {
        const man = parseManifest(await res.text())
        for (const e of Object.values(man.records)) {
          recordsByTable[e.table] = (recordsByTable[e.table] ?? 0) + 1
        }
      }
    }
    const lines = [
      `Account: ${account ?? '(unknown)'}`,
      `Scopes: ${scopes.join(' ') || '(none)'}`,
      `Files: ${fileCount}`,
      `Duplicates: ${duplicates}`,
      manifestAbsent ? 'Manifest: not found' : 'Manifest records:',
      ...Object.entries(recordsByTable).sort().map(([t, n]) => `  ${t}: ${n}`),
      `Last error: ${lastDriveError ?? '(none)'}`,
    ]
    return {
      account, scopes, fileCount, duplicates, manifestAbsent, recordsByTable,
      lastError: lastDriveError,
      text: lines.join('\n'),
    }
  } catch (e) {
    rememberError(e)
    const msg = e instanceof Error ? e.message : String(e)
    const text = [
      `Account: ${account ?? '(unknown)'}`,
      `Scopes: ${scopes.join(' ') || '(none)'}`,
      `Last error: ${msg}`,
    ].join('\n')
    return {
      account, scopes, fileCount: 0, duplicates: 0, manifestAbsent: true,
      recordsByTable: {}, lastError: msg, text,
    }
  }
}

export function createGoogleDriveProvider(): SyncProvider {
  const provider: SyncProvider = {
    id: 'gdrive',
    label: 'Google Drive',
    isConfigured: () => isGoogleSessionKnown() && grantedGoogleScopes().includes(DRIVE_APPDATA_SCOPE),
    async connect() {
      await ensureAppDataToken({ interactive: true })
    },
    async disconnect() {
      // Token revoke is global; Storage UI may call disconnectGoogleDocs separately.
    },
    async listManifest() {
      try {
        await refreshIndex()
        const file = await provider.getFile(MANIFEST_KEY)
        return file?.body ?? null
      } catch (e) {
        rememberError(e)
        throw e
      }
    },
    async getFile(key: string) {
      return withBackoff(async () => {
        const driveName = driveFlatName(key)
        let meta = cacheGet(key)
        const read = async (id: string) => {
          const res = await driveFetch(`/drive/v3/files/${id}?alt=media`)
          if (res.status === 404) return { missing: true as const, res }
          if (!res.ok) throw await driveError(res, 'Drive get failed')
          const body = await res.text()
          return { missing: false as const, body, res }
        }

        if (meta) {
          const got = await read(meta.id)
          if (!got.missing) return { body: got.body, etag: meta.etag }
          cacheDel(key)
          meta = null
        }

        const found = await lookupName(driveName, true)
        if (!found) return null
        meta = { id: found.id, etag: found.md5Checksum, modifiedTime: found.modifiedTime }
        cacheSet(key, meta)
        const got = await read(meta.id)
        if (got.missing) {
          cacheDel(key)
          return null
        }
        return { body: got.body, etag: meta.etag }
      })
    },
    async putFile(key: string, data: string | Uint8Array, opts?: PutFileOpts) {
      return withBackoff(async () => {
        const body = typeof data === 'string' ? data : new TextDecoder().decode(data)
        const driveName = driveFlatName(key)
        let meta = cacheGet(key)
        if (meta) {
          const probe = await driveFetch(`/drive/v3/files/${meta.id}?fields=id,md5Checksum`)
          if (probe.status === 404) {
            cacheDel(key)
            meta = null
          } else if (!probe.ok) {
            throw await driveError(probe, 'Drive get failed')
          }
        }
        if (!meta) {
          const found = await lookupName(driveName, true)
          if (found) {
            meta = { id: found.id, etag: found.md5Checksum, modifiedTime: found.modifiedTime }
            cacheSet(key, meta)
          }
        }

        if (meta && opts?.ifMatch && meta.etag && meta.etag !== opts.ifMatch) {
          throw new Error('precondition failed')
        }

        if (meta) {
          const res = await driveFetch(
            `/upload/drive/v3/files/${meta.id}?uploadType=media&fields=id,md5Checksum`,
            {
              method: 'PATCH',
              headers: { 'Content-Type': 'application/json' },
              body,
            },
          )
          if (res.status === 404) {
            cacheDel(key)
            nameIndex = null
          } else {
            if (!res.ok) throw await driveError(res, 'Drive put failed')
            const json = await res.json() as { id: string; md5Checksum?: string }
            const next = { id: json.id, etag: json.md5Checksum }
            cacheSet(key, next)
            return { etag: next.etag }
          }
        }

        const metaBody = JSON.stringify({
          name: driveName,
          parents: ['appDataFolder'],
        })
        const boundary = 'fabula_' + Math.random().toString(36).slice(2)
        const multipart =
          `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${metaBody}\r\n` +
          `--${boundary}\r\nContent-Type: application/json\r\n\r\n${body}\r\n` +
          `--${boundary}--`
        const res = await driveFetch(
          '/upload/drive/v3/files?uploadType=multipart&spaces=appDataFolder&fields=id,md5Checksum',
          {
            method: 'POST',
            headers: { 'Content-Type': `multipart/related; boundary=${boundary}` },
            body: multipart,
          },
        )
        if (!res.ok) throw await driveError(res, 'Drive create failed')
        const json = await res.json() as { id: string; md5Checksum?: string }
        const next = { id: json.id, etag: json.md5Checksum }
        cacheSet(key, next)
        nameIndex = null
        return { etag: next.etag }
      })
    },
    async deleteFile(key: string) {
      return withBackoff(async () => {
        let meta = cacheGet(key)
        if (!meta) {
          const found = await lookupName(driveFlatName(key), true)
          if (!found) return
          meta = { id: found.id, etag: found.md5Checksum }
        }
        const res = await driveFetch(`/drive/v3/files/${meta.id}`, { method: 'DELETE' })
        if (res.status !== 404 && !res.ok) throw await driveError(res, 'Drive delete failed')
        cacheDel(key)
        nameIndex = null
      })
    },
  }
  return provider
}
