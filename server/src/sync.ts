import { d1Batch, d1Query } from './d1.js'
import { env } from './env.js'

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

const TABLE_SET = new Set<string>(SYNC_TABLES)
/** D1 row/value size limit (keep under ~2MB hard cap). */
export const SYNC_DATA_MAX_BYTES = Math.floor(1.5 * 1024 * 1024)

export function isSyncTable(name: string): name is SyncTable {
  return TABLE_SET.has(name)
}

export function syncLimits() {
  return {
    pushMax: env.syncPushMax,
    dataMaxBytes: SYNC_DATA_MAX_BYTES,
  }
}

export async function syncPush(records: PushRecord[]): Promise<{ rev: number }> {
  if (records.length === 0) {
    const cur = await d1Query(`SELECT value FROM meta WHERE key = 'rev'`)
    return { rev: Number(cur.results[0]?.value ?? 0) }
  }
  const pushMax = env.syncPushMax
  if (records.length > pushMax) {
    throw Object.assign(
      new Error(`max ${pushMax} records per push`),
      { status: 400, pushMax },
    )
  }

  const serialized: string[] = []
  for (const r of records) {
    if (!isSyncTable(r.table)) {
      throw Object.assign(new Error(`invalid table: ${r.table}`), { status: 400 })
    }
    if (typeof r.id !== 'string' || !r.id) {
      throw Object.assign(new Error('id required'), { status: 400 })
    }
    if (typeof r.projectId !== 'string') {
      throw Object.assign(new Error('projectId required'), { status: 400 })
    }
    if (typeof r.updatedAt !== 'number' || !Number.isFinite(r.updatedAt)) {
      throw Object.assign(new Error('updatedAt required'), { status: 400 })
    }
    const data =
      typeof r.data === 'string' ? r.data : JSON.stringify(r.data ?? {})
    const bytes = Buffer.byteLength(data, 'utf8')
    if (bytes > SYNC_DATA_MAX_BYTES) {
      throw Object.assign(
        new Error(
          `record ${r.table}/${r.id} data is ${bytes} bytes; max ${SYNC_DATA_MAX_BYTES} (D1 row limit)`,
        ),
        { status: 400 },
      )
    }
    serialized.push(data)
  }

  // One batch: bump rev then upsert per record (LWW in SQL). Gaps OK if conflict loses.
  const stmts: { sql: string; params: unknown[] }[] = []
  for (let i = 0; i < records.length; i++) {
    const r = records[i]
    const deletedAt =
      r.deletedAt === undefined || r.deletedAt === null ? null : r.deletedAt
    const data = serialized[i]
    stmts.push({
      sql: `UPDATE meta SET value = value + 1 WHERE key = 'rev'`,
      params: [],
    })
    stmts.push({
      sql: `INSERT INTO records (table_name, id, project_id, updated_at, deleted_at, rev, data)
            VALUES (?, ?, ?, ?, ?, (SELECT value FROM meta WHERE key = 'rev'), ?)
            ON CONFLICT(table_name, id) DO UPDATE SET
              project_id = excluded.project_id,
              updated_at = excluded.updated_at,
              deleted_at = excluded.deleted_at,
              rev = excluded.rev,
              data = excluded.data
            WHERE excluded.updated_at >= records.updated_at`,
      params: [r.table, r.id, r.projectId, r.updatedAt, deletedAt, data],
    })
  }
  stmts.push({
    sql: `SELECT value FROM meta WHERE key = 'rev'`,
    params: [],
  })

  const results = await d1Batch(stmts)
  const last = results[results.length - 1]
  const rev = Number(last?.results[0]?.value ?? 0)
  return { rev }
}

export async function syncPull(
  since: number,
  limit: number,
): Promise<{
  records: {
    table: string
    id: string
    projectId: string | null
    updatedAt: number
    deletedAt: number | null
    rev: number
    data: unknown
  }[]
  rev: number
  more: boolean
}> {
  const safeLimit = Math.min(Math.max(limit, 1), 1000)
  const safeSince = Number.isFinite(since) ? since : 0

  const rows = await d1Query(
    `SELECT table_name, id, project_id, updated_at, deleted_at, rev, data
     FROM records
     WHERE rev > ?
     ORDER BY rev ASC
     LIMIT ?`,
    [safeSince, safeLimit + 1],
  )

  const more = rows.results.length > safeLimit
  const slice = more ? rows.results.slice(0, safeLimit) : rows.results

  const records = slice.map((row) => {
    let data: unknown = row.data
    if (typeof data === 'string') {
      try {
        data = JSON.parse(data)
      } catch {
        /* keep string */
      }
    }
    return {
      table: String(row.table_name),
      id: String(row.id),
      projectId: (row.project_id as string | null) ?? null,
      updatedAt: Number(row.updated_at),
      deletedAt:
        row.deleted_at === null || row.deleted_at === undefined
          ? null
          : Number(row.deleted_at),
      rev: Number(row.rev),
      data,
    }
  })

  const rev =
    records.length > 0 ? records[records.length - 1].rev : safeSince

  return { records, rev, more }
}
