import type { SyncTable } from './tables'
import { SYNC_TABLES } from './tables'

export const MANIFEST_SCHEMA = 1
export const MANIFEST_KEY = 'manifest.json'

export type ManifestEntry = {
  id: string
  table: SyncTable
  updatedAt: number
  deleted?: boolean
  hash: string
  /** File key relative to sync root. */
  key: string
}

export type SyncManifest = {
  schemaVersion: number
  records: Record<string, ManifestEntry>
}

export type TableGroup =
  | 'projects'
  | 'chapters'
  | 'timeline'
  | 'cast'
  | 'world'
  | 'boards'
  | 'refs'
  | 'notes'
  | 'alerts'

export const TABLE_GROUP: Record<SyncTable, TableGroup> = {
  projects: 'projects',
  chapters: 'chapters',
  comments: 'notes',
  notes: 'notes',
  timelines: 'timeline',
  events: 'timeline',
  characters: 'cast',
  relations: 'cast',
  trees: 'cast',
  entities: 'world',
  timetables: 'world',
  boards: 'boards',
  references: 'refs',
  alerts: 'alerts',
}

export function groupFileKey(group: TableGroup): string {
  if (group === 'chapters') return 'chapters/'
  return `groups/${group}.json`
}

export function chapterFileKey(id: string): string {
  return `chapters/${id}.json`
}

export function recordFileKey(table: SyncTable, id: string): string {
  if (table === 'chapters') return chapterFileKey(id)
  return groupFileKey(TABLE_GROUP[table])
}

export async function hashPayload(data: unknown): Promise<string> {
  const json = JSON.stringify(data)
  if (typeof crypto !== 'undefined' && crypto.subtle) {
    const buf = new TextEncoder().encode(json)
    const dig = await crypto.subtle.digest('SHA-256', buf)
    return [...new Uint8Array(dig)].map((b) => b.toString(16).padStart(2, '0')).join('').slice(0, 32)
  }
  // Node fallback
  let h = 0
  for (let i = 0; i < json.length; i++) h = (Math.imul(31, h) + json.charCodeAt(i)) | 0
  return `h${(h >>> 0).toString(16)}`
}

export function emptyManifest(): SyncManifest {
  return { schemaVersion: MANIFEST_SCHEMA, records: {} }
}

export function parseManifest(raw: string | null): SyncManifest {
  if (!raw) return emptyManifest()
  try {
    const j = JSON.parse(raw) as SyncManifest
    if (!j || typeof j !== 'object' || !j.records) return emptyManifest()
    return {
      schemaVersion: j.schemaVersion ?? MANIFEST_SCHEMA,
      records: j.records,
    }
  } catch {
    return emptyManifest()
  }
}

/** Like parseManifest, but a present unreadable body is a failure, not empty. */
export function parseManifestStrict(raw: string | null): SyncManifest {
  if (raw == null) return emptyManifest()
  try {
    const j = JSON.parse(raw) as SyncManifest
    if (!j || typeof j !== 'object' || !j.records) {
      throw new Error('Drive manifest is unreadable')
    }
    return {
      schemaVersion: j.schemaVersion ?? MANIFEST_SCHEMA,
      records: j.records,
    }
  } catch (e) {
    if (e instanceof Error && e.message === 'Drive manifest is unreadable') throw e
    throw new Error('Drive manifest is unreadable')
  }
}

export function isSyncTable(name: string): name is SyncTable {
  return (SYNC_TABLES as readonly string[]).includes(name)
}
