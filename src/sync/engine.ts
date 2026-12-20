import type { FabulaDB } from '../db/db'
import { db as defaultDb } from '../db/db'
import { apiBaseUrl } from '../api/config'
import { apiFetch, readOwnerToken } from '../api/auth'
import { syncViaFiles, remoteWrites } from './fileSync'
import { createGoogleDriveProvider } from './gdriveProvider'
import { createLocalProvider } from './localProvider'
import { createOwnerProvider } from './ownerProvider'
import type { SyncProvider } from './provider'
import { createS3Provider } from './s3Provider'
import { getStorageProviderId } from './settings'
import {
  SYNC_TABLES, type PullRecord, type PushRecord, type SyncTable,
} from './tables'

export type SyncStatus =
  | { kind: 'idle'; lastAt?: number; detail?: string }
  | { kind: 'syncing'; detail?: string }
  | { kind: 'offline' }
  | { kind: 'needs-sign-in' }
  | { kind: 'error'; message: string }

type Listener = () => void

type EngineOpts = {
  database: FabulaDB
  fetchFn?: typeof fetch
  getToken?: () => string | null
  apiBase?: () => string | undefined
  intervalMs?: number
  /** Override provider resolution (tests). */
  getProvider?: () => SyncProvider
}

function tableOf(database: FabulaDB, name: SyncTable) {
  return database.table(name)
}

const providerRegistry = new Map<string, SyncProvider>()

export function registerSyncProvider(provider: SyncProvider) {
  providerRegistry.set(provider.id, provider)
}

registerSyncProvider(createLocalProvider())
registerSyncProvider(createOwnerProvider())
registerSyncProvider(createGoogleDriveProvider())
registerSyncProvider(createS3Provider())

export function createSyncEngine(opts: EngineOpts) {
  const database = opts.database
  const getToken = opts.getToken ?? readOwnerToken
  const getBase = opts.apiBase ?? apiBaseUrl
  const intervalMs = opts.intervalMs ?? 30_000

  let applyingPull = false
  let hooksInstalled = false
  let running = false
  let pending = false
  let timer: ReturnType<typeof setTimeout> | null = null
  let debounce: ReturnType<typeof setTimeout> | null = null
  let backoffMs = 1000
  let started = false
  let status: SyncStatus = { kind: 'idle' }
  const listeners = new Set<Listener>()

  function setStatus(next: SyncStatus) {
    status = next
    listeners.forEach((l) => l())
  }

  function subscribe(listener: Listener) {
    listeners.add(listener)
    return () => { listeners.delete(listener) }
  }

  function getStatus() {
    return status
  }

  function resolveProvider(): SyncProvider {
    if (opts.getProvider) return opts.getProvider()
    const id = getStorageProviderId()
    return providerRegistry.get(id) ?? providerRegistry.get('local')!
  }

  async function markDirty(table: string, rowId: string) {
    if (applyingPull) return
    if (!SYNC_TABLES.includes(table as SyncTable)) return
    await database.dirty.put({ id: `${table}:${rowId}`, table, rowId, revision: crypto.randomUUID() })
    scheduleDebounced()
  }

  function installHooks() {
    if (hooksInstalled) return
    hooksInstalled = true
    for (const name of SYNC_TABLES) {
      const table = tableOf(database, name)
      table.hook('creating', function (_key, obj, tx) {
        if (remoteWrites.has(tx)) return
        const id = String((obj as { id?: string }).id ?? _key)
        this.onsuccess = () => { setTimeout(() => { void markDirty(name, id) }, 0) }
      })
      table.hook('updating', function (_mods, key, obj, tx) {
        if (remoteWrites.has(tx)) return
        const id = String((obj as { id?: string })?.id ?? key)
        this.onsuccess = () => { setTimeout(() => { void markDirty(name, id) }, 0) }
      })
    }
  }

  async function getCursor() {
    const row = await database.sync_state.get('cursor')
    return row?.rev ?? 0
  }

  async function setCursor(rev: number) {
    await database.sync_state.put({ key: 'cursor', rev })
  }

  async function markAllLocalDirty() {
    for (const name of SYNC_TABLES) {
      const rows = await tableOf(database, name).toArray() as { id: string }[]
      if (rows.length === 0) continue
      await database.dirty.bulkPut(
        rows.map((r) => ({ id: `${name}:${r.id}`, table: name, rowId: r.id })),
      )
    }
  }

  async function authFetch(path: string, init?: RequestInit) {
    if (opts.fetchFn) {
      const base = getBase()
      if (!base) throw new Error('API not configured')
      const headers = new Headers(init?.headers)
      const token = getToken()
      if (token) headers.set('Authorization', `Bearer ${token}`)
      if (init?.body && !headers.has('Content-Type')) {
        headers.set('Content-Type', 'application/json')
      }
      return opts.fetchFn(`${base}${path}`, { ...init, headers })
    }
    return apiFetch(path, init)
  }

  async function pullAll() {
    let since = await getCursor()
    let guard = 0
    while (guard++ < 500) {
      const res = await authFetch(`/sync/pull?since=${since}&limit=200`)
      if (!res.ok) throw new Error(`pull failed (${res.status})`)
      const body = await res.json() as {
        records: PullRecord[]
        rev: number
        more: boolean
      }
      applyingPull = true
      try {
        for (const rec of body.records) {
          if (!SYNC_TABLES.includes(rec.table as SyncTable)) continue
          const table = tableOf(database, rec.table as SyncTable)
          const data = (typeof rec.data === 'string'
            ? JSON.parse(rec.data)
            : rec.data) as Record<string, unknown>
          const row: Record<string, unknown> = {
            ...data,
            id: rec.id,
            updatedAt: rec.updatedAt,
          }
          if (rec.deletedAt != null) row.deletedAt = rec.deletedAt
          if (rec.table !== 'projects' && rec.projectId) {
            row.projectId = rec.projectId
          }
          const local = await table.get(rec.id) as { updatedAt?: number } | undefined
          if (!local || rec.updatedAt > (local.updatedAt ?? 0)) {
            await table.put(row as never)
          }
        }
        if (body.records.length) {
          since = body.rev
          await setCursor(body.rev)
        } else if (body.rev > since) {
          await setCursor(body.rev)
          since = body.rev
        }
      } finally {
        await new Promise<void>((r) => setTimeout(r, 0))
        applyingPull = false
      }
      if (!body.more) break
    }
  }

  async function pushDirty() {
    const limitsRes = await authFetch('/sync/limits')
    if (!limitsRes.ok) throw new Error(`limits failed (${limitsRes.status})`)
    const limits = await limitsRes.json() as { pushMax: number }
    const pushMax = Math.max(1, limits.pushMax || 24)

    while (true) {
      const batch = await database.dirty.limit(pushMax).toArray()
      if (batch.length === 0) break
      const records: PushRecord[] = []
      const sentKeys: string[] = []
      for (const d of batch) {
        if (!SYNC_TABLES.includes(d.table as SyncTable)) {
          sentKeys.push(d.id)
          continue
        }
        const row = await tableOf(database, d.table as SyncTable).get(d.rowId) as
          | { id: string; projectId?: string; updatedAt: number; deletedAt?: number }
          | undefined
        if (!row) {
          sentKeys.push(d.id)
          continue
        }
        const projectId = d.table === 'projects'
          ? row.id
          : ((row as { projectId?: string }).projectId ?? row.id)
        records.push({
          table: d.table,
          id: row.id,
          projectId,
          updatedAt: row.updatedAt,
          deletedAt: row.deletedAt ?? null,
          data: row,
        })
        sentKeys.push(d.id)
      }
      if (records.length === 0) {
        await database.dirty.bulkDelete(sentKeys)
        continue
      }
      const res = await authFetch('/sync/push', {
        method: 'POST',
        body: JSON.stringify({ records }),
      })
      if (!res.ok) throw new Error(`push failed (${res.status})`)
      await database.dirty.bulkDelete(sentKeys)
    }
  }

  async function syncOnce() {
    if (running) { pending = true; return }
    const provider = resolveProvider()

    if (provider.id === 'local') {
      setStatus({ kind: 'idle', lastAt: status.kind === 'idle' ? status.lastAt : undefined })
      return
    }

    if (provider.id === 'owner') {
      if (!getToken() || !getBase()) {
        setStatus({ kind: 'needs-sign-in' })
        return
      }
      running = true
      setStatus({ kind: 'syncing' })
      try {
        await pullAll()
        await pushDirty()
        backoffMs = 1000
        setStatus({ kind: 'idle', lastAt: Date.now() })
      } catch (err) {
        const offline = typeof navigator !== 'undefined' && navigator.onLine === false
        const message = err instanceof Error ? err.message : 'sync failed'
        setStatus(offline ? { kind: 'offline' } : { kind: 'error', message })
        backoffMs = Math.min(backoffMs * 2, 60_000)
        scheduleTimer(backoffMs)
      } finally {
        running = false
        if (pending) { pending = false; await syncOnce() }
      }
      return
    }

    if (!provider.isConfigured()) {
      setStatus({ kind: 'needs-sign-in' })
      return
    }

    running = true
    setStatus({ kind: 'syncing', detail: provider.id === 'gdrive' ? 'Reading Drive…' : 'Syncing…' })
    try {
      const result = await syncViaFiles({
        provider,
        database,
        onProgress: (detail) => setStatus({ kind: 'syncing', detail }),
      })
      backoffMs = 1000
      setStatus({ kind: 'idle', lastAt: Date.now(), detail: result.detail })
    } catch (err) {
      const offline = typeof navigator !== 'undefined' && navigator.onLine === false
      const message = err instanceof Error ? err.message : 'sync failed'
      const needsAuth = /401|sign-?in|auth|token|Silent re-auth/i.test(message)
      setStatus(
        offline ? { kind: 'offline' }
          : needsAuth ? { kind: 'needs-sign-in' }
            : { kind: 'error', message },
      )
      backoffMs = Math.min(backoffMs * 2, 60_000)
      scheduleTimer(backoffMs)
    } finally {
      running = false
      if (pending) { pending = false; await syncOnce() }
    }
  }

  function scheduleTimer(ms = intervalMs) {
    if (timer) clearTimeout(timer)
    timer = setTimeout(() => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') {
        scheduleTimer(ms)
        return
      }
      void syncOnce().then(() => scheduleTimer(intervalMs))
    }, ms)
  }

  function scheduleDebounced() {
    if (debounce) clearTimeout(debounce)
    debounce = setTimeout(() => { void syncOnce() }, 5000)
  }

  function onFocus() {
    void syncNow()
  }

  function onVisibility() {
    if (document.visibilityState === 'visible') void syncNow()
  }

  async function syncNow() {
    if (debounce) clearTimeout(debounce)
    debounce = null
    await syncOnce()
  }

  async function onSignedIn() {
    installHooks()
    if (resolveProvider().id === 'owner') await markAllLocalDirty()
    await syncOnce()
    if (!started) {
      started = true
      scheduleTimer(intervalMs)
      if (typeof window !== 'undefined') {
        window.addEventListener('focus', onFocus)
        document.addEventListener('visibilitychange', onVisibility)
      }
    }
  }

  function onSignedOut() {
    if (timer) clearTimeout(timer)
    timer = null
    if (debounce) clearTimeout(debounce)
    debounce = null
    started = false
    if (typeof window !== 'undefined') {
      window.removeEventListener('focus', onFocus)
      document.removeEventListener('visibilitychange', onVisibility)
    }
    setStatus({ kind: 'idle' })
  }

  function startIfSignedIn() {
    installHooks()
    const provider = resolveProvider()
    if (provider.id === 'owner' && getToken() && getBase()) {
      void onSignedIn()
      return
    }
    if (provider.id !== 'local' && provider.id !== 'owner' && provider.isConfigured()) {
      void onSignedIn()
    }
  }

  function startForProvider() {
    installHooks()
    const provider = resolveProvider()
    if (provider.id === 'local') {
      onSignedOut()
      setStatus({ kind: 'idle' })
      return
    }
    void onSignedIn()
  }

  function isApplyingPull() {
    return applyingPull
  }

  return {
    installHooks,
    startIfSignedIn,
    startForProvider,
    onSignedIn,
    onSignedOut,
    syncNow,
    markAllLocalDirty,
    subscribe,
    getStatus,
    isApplyingPull,
    resolveProvider,
    /** @internal */
    _pullAll: pullAll,
    _pushDirty: pushDirty,
    _setApplyingPull: (v: boolean) => { applyingPull = v },
  }
}

export const syncEngine = createSyncEngine({ database: defaultDb })
