import {
  DRIVE_APPDATA_SCOPE, ensureAppDataToken, getGoogleAccessToken, getGoogleRemembered,
  grantedGoogleScopes, hasLiveGoogleScope, isGoogleSessionKnown,
} from '../gdocs/auth'
import { emptyManifest, MANIFEST_KEY, parseManifestStrict, type ManifestEntry } from './manifest'
import type { PutFileOpts, SyncProvider } from './provider'

const FLAT_PREFIX = 'fabula-sync__'
const FETCH_MS = 25_000

type FileMeta = { id: string; etag?: string; modifiedTime?: string }
type DriveFile = {
  id: string
  name: string
  parents?: string[]
  mimeType?: string
  size?: string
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
      + '&fields=nextPageToken,files(id,name,parents,mimeType,size,md5Checksum,modifiedTime)',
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

async function refreshIndex(opts?: { dedupe?: boolean }) {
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
  return { map, files }
}

async function indexedMeta(key: string): Promise<FileMeta | null> {
  const index = nameIndex ?? (await refreshIndex()).map
  const files = index.get(driveFlatName(key))
  if (!files?.length) return null
  const file = pickNewest(files)
  return { id: file.id, etag: file.md5Checksum, modifiedTime: file.modifiedTime }
}

// Old libraries have one or more roots with separate chapters and groups folders.
// Keep these IDs out of the writable flat index, even during migration.
function legacyFolders(files: DriveFile[]) {
  const children = new Map<string, DriveFile[]>()
  for (const file of files) {
    for (const parent of file.parents ?? []) {
      const list = children.get(parent) ?? []
      list.push(file)
      children.set(parent, list)
    }
  }
  const folder = (f: DriveFile) => !f.mimeType || f.mimeType === 'application/vnd.google-apps.folder'
  return files.filter(f => f.name === 'fabula-sync' && folder(f)).map(root => {
    const paths = new Map<string, DriveFile[]>()
    for (const child of children.get(root.id) ?? []) {
      if (child.name === MANIFEST_KEY) {
        paths.set(child.name, [...(paths.get(child.name) ?? []), child])
      } else if (folder(child) && ['chapters', 'groups'].includes(child.name)) {
        for (const file of children.get(child.id) ?? []) {
          const key = child.name + '/' + file.name
          paths.set(key, [...(paths.get(key) ?? []), file])
        }
      }
    }
    return paths
  })
}

function download(file: DriveFile) {
  return withBackoff(async () => {
    const res = await driveFetch('/drive/v3/files/' + file.id + '?alt=media')
    if (!res.ok) throw await driveError(res, 'Drive get failed')
    return res.text()
  })
}

async function legacySnapshot(folders: ReturnType<typeof legacyFolders>) {
  const candidates = folders.flatMap(paths =>
    (paths.get(MANIFEST_KEY) ?? []).map(file => ({ paths, file })))
  if (!candidates.length) {
    if (folders.some(paths => paths.size > 0)) throw new Error('Older Drive files found without a manifest')
    return null
  }
  candidates.sort((a, b) =>
    (b.file.modifiedTime ?? '').localeCompare(a.file.modifiedTime ?? '') ||
    Number(b.file.size ?? 0) - Number(a.file.size ?? 0))

  const merged = emptyManifest()
  const sources = new Map<string, Map<string, DriveFile[]>>()
  for (const { paths, file } of candidates) {
    const manifest = parseManifestStrict(await download(file))
    for (const [id, entry] of Object.entries(manifest.records)) {
      if (merged.records[id]?.updatedAt >= entry.updatedAt) continue
      merged.records[id] = entry
      sources.set(id, paths)
    }
  }

  // A single logical group may contain winning rows from several roots.
  const reads = new Map<string, Map<DriveFile, ManifestEntry[]>>()
  for (const [id, entry] of Object.entries(merged.records)) {
    // Some old clients created the data directory in a second root.
    const files = sources.get(id)?.get(entry.key) ?? folders.flatMap(paths => paths.get(entry.key) ?? [])
    if (!files.length) throw new Error('Missing older Drive file: ' + entry.key)
    const file = pickNewest(files)
    const parts = reads.get(entry.key) ?? new Map<DriveFile, ManifestEntry[]>()
    const rows = parts.get(file) ?? []
    rows.push(entry)
    parts.set(file, rows)
    reads.set(entry.key, parts)
  }
  const body = JSON.stringify(merged)
  return {
    body,
    async read(key: string) {
      if (key === MANIFEST_KEY) return { body }
      const parts = reads.get(key)
      if (!parts) return null
      const group: Record<string, unknown[]> = {}
      for (const [file, entries] of parts) {
        const raw = await download(file)
        const data = JSON.parse(raw)
        if (key.startsWith('chapters/')) {
          if (data.id !== entries[0].id) throw new Error('Unexpected chapter in ' + key)
          return { body: raw }
        }
        const wanted = new Set(entries.map(e => e.table + ':' + e.id))
        for (const table of new Set(entries.map(e => e.table))) {
          for (const row of data[table] ?? []) {
            if (wanted.delete(table + ':' + row.id)) (group[table] ??= []).push(row)
          }
        }
        if (wanted.size) throw new Error('Missing records in ' + key)
      }
      return { body: JSON.stringify(group) }
    },
  }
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
    const { map, files } = await refreshIndex({ dedupe: false })
    const folders = legacyFolders(files)
    const oldFiles = folders.flatMap(paths => [...paths.entries()].flatMap(([key, list]) =>
      list.map(() => '  fabula-sync/' + key)))
    let duplicates = Math.max(0, folders.length - 1)
    let fileCount = oldFiles.length
    for (const list of map.values()) {
      fileCount += list.length
      if (list.length > 1) duplicates += list.length - 1
    }
    const manFiles = map.get(driveFlatName(MANIFEST_KEY)) ?? []
    const manifestBody = manFiles.length
      ? await download(pickNewest(manFiles))
      : (await legacySnapshot(folders))?.body
    const manifestAbsent = !manifestBody
    const recordsByTable: Record<string, number> = {}
    if (manifestBody) {
      for (const entry of Object.values(parseManifestStrict(manifestBody).records)) {
        recordsByTable[entry.table] = (recordsByTable[entry.table] ?? 0) + 1
      }
    }
    const lines = [
      `Account: ${account ?? '(unknown)'}`,
      `Scopes: ${scopes.join(' ') || '(none)'}`,
      `Files: ${fileCount}`,
      'Older Drive folders: ' + folders.length, ...oldFiles,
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
  let legacy: Awaited<ReturnType<typeof legacySnapshot>> = null
  let manifest: { etag: string; body: string } | undefined
  function finishManifest(body: string, etag?: string) {
    legacy = null
    manifest = etag ? { etag, body } : undefined
  }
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
    needsFullUpload: () => !!legacy,
    async listManifest() {
      try {
        legacy = null
        const { files } = await refreshIndex()
        const meta = await indexedMeta(MANIFEST_KEY)
        if (!meta) {
          legacy = await legacySnapshot(legacyFolders(files))
          return legacy?.body ?? null
        }
        if (meta.etag && manifest?.etag === meta.etag) return manifest.body
        const file = await provider.getFile(MANIFEST_KEY)
        if (file?.etag) manifest = { etag: file.etag, body: file.body }
        return file?.body ?? null
      } catch (e) {
        rememberError(e)
        throw e
      }
    },
    async getFile(key: string) {
      if (legacy) return legacy.read(key)
      return withBackoff(async () => {
        const meta = await indexedMeta(key)
        if (!meta) return null
        const res = await driveFetch('/drive/v3/files/' + meta.id + '?alt=media')
        if (!res.ok) throw await driveError(res, 'Drive get failed')
        return { body: await res.text(), etag: meta.etag }
      })
    },
    async putFile(key: string, data: string | Uint8Array, opts?: PutFileOpts) {
      return withBackoff(async () => {
        const body = typeof data === 'string' ? data : new TextDecoder().decode(data)
        const driveName = driveFlatName(key)
        const meta = await indexedMeta(key)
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
            nameIndex = null
          } else {
            if (!res.ok) throw await driveError(res, 'Drive put failed')
            const json = await res.json() as { id: string; md5Checksum?: string }
            const next = { id: json.id, etag: json.md5Checksum }
            nameIndex?.set(driveName, [{ id: next.id, name: driveName, md5Checksum: next.etag }])
            if (key === MANIFEST_KEY) finishManifest(body, next.etag)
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
        nameIndex?.set(driveName, [{ id: next.id, name: driveName, md5Checksum: next.etag }])
        if (key === MANIFEST_KEY) finishManifest(body, next.etag)
        return { etag: next.etag }
      })
    },
    async deleteFile(key: string) {
      return withBackoff(async () => {
        const meta = await indexedMeta(key)
        if (!meta) return
        const res = await driveFetch(`/drive/v3/files/${meta.id}`, { method: 'DELETE' })
        if (res.status !== 404 && !res.ok) throw await driveError(res, 'Drive delete failed')
        nameIndex?.delete(driveFlatName(key))
      })
    },
  }
  return provider
}
