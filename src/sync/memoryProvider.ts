import { MANIFEST_KEY } from './manifest'
import type { PutFileOpts, SyncProvider } from './provider'

/** In-memory SyncProvider for tests (simulates a shared remote). */
export function createMemoryProvider(opts?: {
  id?: string
  label?: string
  store?: Map<string, { body: string; etag: string }>
}): SyncProvider & { store: Map<string, { body: string; etag: string }> } {
  const store = opts?.store ?? new Map<string, { body: string; etag: string }>()
  let configured = true
  let etagSeq = 1

  return {
    id: opts?.id ?? 'memory',
    label: opts?.label ?? 'Memory',
    store,
    isConfigured: () => configured,
    async connect() { configured = true },
    async disconnect() { configured = false },
    async listManifest() {
      return store.get(MANIFEST_KEY)?.body ?? null
    },
    async getFile(key: string) {
      const row = store.get(key)
      if (!row) return null
      return { body: row.body, etag: row.etag }
    },
    async putFile(key: string, data: string | Uint8Array, putOpts?: PutFileOpts) {
      const body = typeof data === 'string' ? data : new TextDecoder().decode(data)
      const existing = store.get(key)
      if (putOpts?.ifMatch && existing && existing.etag !== putOpts.ifMatch) {
        throw new Error('precondition failed')
      }
      const etag = `W/"${etagSeq++}"`
      store.set(key, { body, etag })
      return { etag }
    },
    async deleteFile(key: string) {
      store.delete(key)
    },
  }
}
