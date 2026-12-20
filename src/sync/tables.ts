export const SYNC_TABLES = [
  'projects',
  'timelines',
  'events',
  'characters',
  'relations',
  'trees',
  'timetables',
  'entities',
  'boards',
  'references',
  'chapters',
  'comments',
  'notes',
  'alerts',
] as const

export type SyncTable = (typeof SYNC_TABLES)[number]

export type PushRecord = {
  table: string
  id: string
  projectId: string
  updatedAt: number
  deletedAt?: number | null
  data: unknown
}

export type PullRecord = {
  table: string
  id: string
  projectId: string | null
  updatedAt: number
  deletedAt: number | null
  rev: number
  data: unknown
}
