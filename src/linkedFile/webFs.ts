import type { FsAdapter } from './types'

const DB_NAME = 'fabula-linked-handles'
const STORE = 'handles'

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1)
    req.onupgradeneeded = () => {
      const db = req.result
      if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE)
    }
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error ?? new Error('IndexedDB open failed'))
  })
}

async function idbGet(key: string): Promise<FileSystemFileHandle | FileSystemDirectoryHandle | undefined> {
  const db = await openDb()
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, 'readonly')
    const req = tx.objectStore(STORE).get(key)
    req.onsuccess = () => resolve(req.result as FileSystemFileHandle | FileSystemDirectoryHandle | undefined)
    req.onerror = () => reject(req.error ?? new Error('IndexedDB get failed'))
  })
}

async function idbSet(key: string, value: FileSystemFileHandle | FileSystemDirectoryHandle) {
  const db = await openDb()
  return new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE, 'readwrite')
    tx.objectStore(STORE).put(value, key)
    tx.oncomplete = () => resolve()
    tx.onerror = () => reject(tx.error ?? new Error('IndexedDB put failed'))
  })
}

async function idbDel(key: string) {
  const db = await openDb()
  return new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE, 'readwrite')
    tx.objectStore(STORE).delete(key)
    tx.oncomplete = () => resolve()
    tx.onerror = () => reject(tx.error ?? new Error('IndexedDB delete failed'))
  })
}

export function supportsFileSystemAccess(): boolean {
  return typeof window !== 'undefined'
    && typeof (window as unknown as { showSaveFilePicker?: unknown }).showSaveFilePicker === 'function'
}

export function handleKey(projectId: string) {
  return `linked:${projectId}`
}

export async function saveWebHandle(projectId: string, handle: FileSystemFileHandle) {
  await idbSet(handleKey(projectId), handle)
}

export async function loadWebHandle(projectId: string): Promise<FileSystemFileHandle | null> {
  const h = await idbGet(handleKey(projectId))
  if (!h || h.kind !== 'file') return null
  return h as FileSystemFileHandle
}

export async function clearWebHandle(projectId: string) {
  await idbDel(handleKey(projectId))
}

type PermHandle = FileSystemFileHandle & {
  queryPermission?: (o: { mode: 'readwrite' }) => Promise<PermissionState>
  requestPermission?: (o: { mode: 'readwrite' }) => Promise<PermissionState>
}

export async function ensureWritePermission(handle: FileSystemFileHandle): Promise<boolean> {
  const h = handle as PermHandle
  const opts = { mode: 'readwrite' as const }
  const q = await h.queryPermission?.(opts)
  if (q === 'granted') return true
  const r = await h.requestPermission?.(opts)
  return r === 'granted'
}

function toWriteChunk(data: Uint8Array | string): Blob {
  if (typeof data === 'string') return new Blob([data], { type: 'text/plain' })
  const copy = new Uint8Array(data.byteLength)
  copy.set(data)
  return new Blob([copy])
}

export async function pickSaveHandle(opts: {
  suggestedName: string
  extensions: string[]
}): Promise<FileSystemFileHandle | null> {
  const w = window as unknown as {
    showSaveFilePicker: (o: unknown) => Promise<FileSystemFileHandle>
  }
  try {
    return await w.showSaveFilePicker({
      suggestedName: opts.suggestedName,
      types: [{
        description: 'Linked output',
        accept: {
          'application/vnd.openxmlformats-officedocument.wordprocessingml.document': ['.docx'],
          'text/plain': ['.txt'],
        },
      }],
    })
  } catch {
    return null
  }
}

export function createWebHandleFs(handle: FileSystemFileHandle): FsAdapter {
  return {
    async writeBytes(_path, data) {
      const writable = await handle.createWritable()
      await writable.write(toWriteChunk(data))
      await writable.close()
    },
    async writeText(_path, text) {
      const writable = await handle.createWritable()
      await writable.write(toWriteChunk(text))
      await writable.close()
    },
    async rename() { /* */ },
    async exists() {
      return true
    },
    async remove() { /* */ },
  }
}

export async function writeWebHandle(handle: FileSystemFileHandle, data: Uint8Array | string) {
  if (!(await ensureWritePermission(handle))) {
    throw new Error('Permission needed to write the linked file. Click Re-authorize.')
  }
  const writable = await handle.createWritable()
  try {
    await writable.write(toWriteChunk(data))
    await writable.close()
  } catch (e) {
    try { await writable.abort() } catch { /* */ }
    throw e
  }
}
