import {
  DRIVE_APPDATA_SCOPE, ensureAppDataToken, getGoogleAccessToken, hasGoogleScope,
  isGoogleSessionKnown,
} from '../gdocs/auth'
import { MANIFEST_KEY } from './manifest'
import type { PutFileOpts, SyncProvider } from './provider'

const ROOT = 'fabula-sync'
const META_PREFIX = 'fabula.gdrive.'

type FileMeta = { id: string; etag?: string }

function sleep(ms: number) {
  return new Promise((r) => setTimeout(r, ms))
}

async function withBackoff<T>(fn: () => Promise<T>): Promise<T> {
  let attempt = 0
  while (true) {
    try {
      return await fn()
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e)
      const retryable = /429|403|500|502|503|rateLimitExceeded/i.test(msg)
      attempt++
      if (!retryable || attempt > 5) throw e
      const wait = Math.min(30_000, 500 * 2 ** attempt) + Math.floor(Math.random() * 400)
      await sleep(wait)
    }
  }
}

async function token(): Promise<string> {
  const existing = getGoogleAccessToken()
  if (existing && hasGoogleScope(DRIVE_APPDATA_SCOPE)) return existing
  try {
    return await ensureAppDataToken({ interactive: false })
  } catch {
    return ensureAppDataToken({ interactive: true })
  }
}

function relKey(key: string) {
  return key.replace(/^\/+/, '')
}

async function driveFetch(path: string, init?: RequestInit): Promise<Response> {
  const tok = await token()
  const headers = new Headers(init?.headers)
  headers.set('Authorization', `Bearer ${tok}`)
  const res = await fetch(`https://www.googleapis.com${path}`, { ...init, headers })
  if (res.status === 401) {
    await ensureAppDataToken({ interactive: false }).catch(() => ensureAppDataToken({ interactive: true }))
    const tok2 = await token()
    headers.set('Authorization', `Bearer ${tok2}`)
    return fetch(`https://www.googleapis.com${path}`, { ...init, headers })
  }
  return res
}

async function findByName(name: string, parentId: string): Promise<FileMeta | null> {
  const q = encodeURIComponent(
    `name='${name.replace(/'/g, "\\'")}' and '${parentId}' in parents and trashed=false`,
  )
  const res = await driveFetch(
    `/drive/v3/files?spaces=appDataFolder&q=${q}&fields=files(id,name,md5Checksum)`,
  )
  if (!res.ok) throw new Error(`Drive list failed (${res.status})`)
  const json = await res.json() as { files?: { id: string; md5Checksum?: string }[] }
  const f = json.files?.[0]
  if (!f) return null
  return { id: f.id, etag: f.md5Checksum }
}

async function ensureFolder(name: string, parentId: string): Promise<string> {
  const existing = await findByName(name, parentId)
  if (existing) return existing.id
  const res = await driveFetch('/drive/v3/files?spaces=appDataFolder&fields=id', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      name,
      mimeType: 'application/vnd.google-apps.folder',
      parents: [parentId],
    }),
  })
  if (!res.ok) throw new Error(`Drive mkdir failed (${res.status})`)
  const json = await res.json() as { id: string }
  return json.id
}

async function ensurePathFolders(key: string): Promise<{ parentId: string; fileName: string }> {
  const parts = relKey(key).split('/').filter(Boolean)
  const fileName = parts.pop()!
  let parent = await ensureFolder(ROOT, 'appDataFolder')
  for (const dir of parts) {
    parent = await ensureFolder(dir, parent)
  }
  return { parentId: parent, fileName }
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

export function createGoogleDriveProvider(): SyncProvider {
  const provider: SyncProvider = {
    id: 'gdrive',
    label: 'Google Drive',
    isConfigured: () => isGoogleSessionKnown() && hasGoogleScope(DRIVE_APPDATA_SCOPE),
    async connect() {
      await ensureAppDataToken({ interactive: true })
    },
    async disconnect() {
      // Token revoke is global; Storage UI may call disconnectGoogleDocs separately.
    },
    async listManifest() {
      const file = await provider.getFile(MANIFEST_KEY)
      return file?.body ?? null
    },
    async getFile(key: string) {
      return withBackoff(async () => {
        let meta = cacheGet(key)
        if (!meta) {
          const { parentId, fileName } = await ensurePathFolders(key)
          const found = await findByName(fileName, parentId)
          if (!found) return null
          meta = found
          cacheSet(key, meta)
        }
        const res = await driveFetch(`/drive/v3/files/${meta.id}?alt=media`)
        if (res.status === 404) {
          cacheDel(key)
          return null
        }
        if (!res.ok) throw new Error(`Drive get failed (${res.status})`)
        const body = await res.text()
        return { body, etag: meta.etag }
      })
    },
    async putFile(key: string, data: string | Uint8Array, opts?: PutFileOpts) {
      return withBackoff(async () => {
        const body = typeof data === 'string' ? data : new TextDecoder().decode(data)
        const { parentId, fileName } = await ensurePathFolders(key)
        const meta = cacheGet(key) ?? await findByName(fileName, parentId)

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
          if (!res.ok) throw new Error(`Drive put failed (${res.status})`)
          const json = await res.json() as { id: string; md5Checksum?: string }
          const next = { id: json.id, etag: json.md5Checksum }
          cacheSet(key, next)
          return { etag: next.etag }
        }

        const metaBody = JSON.stringify({
          name: fileName,
          parents: [parentId],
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
        if (!res.ok) throw new Error(`Drive create failed (${res.status})`)
        const json = await res.json() as { id: string; md5Checksum?: string }
        const next = { id: json.id, etag: json.md5Checksum }
        cacheSet(key, next)
        return { etag: next.etag }
      })
    },
    async deleteFile(key: string) {
      return withBackoff(async () => {
        const meta = cacheGet(key)
        if (!meta) return
        const res = await driveFetch(`/drive/v3/files/${meta.id}`, { method: 'DELETE' })
        if (res.status !== 404 && !res.ok) throw new Error(`Drive delete failed (${res.status})`)
        cacheDel(key)
      })
    },
  }
  return provider
}
