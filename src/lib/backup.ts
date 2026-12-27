import { db, newId } from '../db/db'
import type {
  ArchivistAlert, Board, Chapter, ChapterComment, Character, Entity, FamilyTree,
  ID, Project, Reference, Relation, StoryEvent, StoryNote, Timeline, Timetable,
} from '../db/schema'

export const BACKUP_TABLES = [
  'timelines', 'events', 'characters', 'relations', 'trees', 'timetables',
  'entities', 'boards', 'references', 'chapters', 'comments', 'notes', 'alerts',
] as const

export type BackupTable = (typeof BACKUP_TABLES)[number]

export type BackupFile = {
  fabula: 1
  exportedAt: number
  project?: Project
  projects?: Project[]
  tables: Partial<Record<BackupTable, unknown[]>>
}

export type ImportMode = 'merge' | 'copy'

export class BackupError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'BackupError'
  }
}

const MAX_BYTES = 50 * 1024 * 1024
const TABLE_SET = new Set<string>(BACKUP_TABLES)

function liveOnly<T extends { deletedAt?: number }>(rows: T[]) {
  return rows.filter((r) => !r.deletedAt)
}

async function scopedLive<T extends { projectId: ID; deletedAt?: number }>(
  table: {
    where: (k: 'projectId') => { equals: (v: ID) => { toArray: () => Promise<T[]> } }
    toArray: () => Promise<T[]>
  },
  projectId?: ID,
) {
  const rows = projectId
    ? await table.where('projectId').equals(projectId).toArray()
    : await table.toArray()
  return liveOnly(rows)
}

async function collectTables(projectId?: ID) {
  const [
    timelines, events, characters, relations, trees, timetables,
    entities, boards, references, chapters, comments, notes, alerts,
  ] = await Promise.all([
    scopedLive(db.timelines, projectId),
    scopedLive(db.events, projectId),
    scopedLive(db.characters, projectId),
    scopedLive(db.relations, projectId),
    scopedLive(db.trees, projectId),
    scopedLive(db.timetables, projectId),
    scopedLive(db.entities, projectId),
    scopedLive(db.boards, projectId),
    scopedLive(db.references, projectId),
    scopedLive(db.chapters, projectId),
    scopedLive(db.comments, projectId),
    scopedLive(db.notes, projectId),
    scopedLive(db.alerts, projectId),
  ])
  return {
    timelines, events, characters, relations, trees, timetables,
    entities, boards, references, chapters, comments, notes, alerts,
  } satisfies Record<BackupTable, unknown[]>
}

export async function exportProject(projectId: ID): Promise<BackupFile> {
  const project = await db.projects.get(projectId)
  if (!project || project.deletedAt) throw new BackupError('Story not found.')
  return {
    fabula: 1,
    exportedAt: Date.now(),
    project: { ...project },
    tables: await collectTables(projectId),
  }
}

export async function exportAll(): Promise<BackupFile> {
  return {
    fabula: 1,
    exportedAt: Date.now(),
    projects: liveOnly(await db.projects.toArray()),
    tables: await collectTables(),
  }
}

export function backupFilename(title: string, at = Date.now()) {
  const safe = (title || 'fabula').replace(/[^\w\-]+/g, '_').replace(/^_|_$/g, '') || 'fabula'
  const d = new Date(at)
  const yyyy = d.getFullYear()
  const mm = String(d.getMonth() + 1).padStart(2, '0')
  const dd = String(d.getDate()).padStart(2, '0')
  return `${safe}-${yyyy}-${mm}-${dd}.fabula.json`
}

export function downloadBackup(data: BackupFile, filename: string) {
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json;charset=utf-8' })
  if (blob.size > MAX_BYTES) throw new BackupError('Backup is larger than 50MB.')
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  a.click()
  URL.revokeObjectURL(url)
}

function isObj(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === 'object' && !Array.isArray(v)
}

function reqString(row: Record<string, unknown>, key: string, ctx: string) {
  if (typeof row[key] !== 'string' || !(row[key] as string)) {
    throw new BackupError(`Invalid ${ctx}: missing ${key}.`)
  }
}

function reqNumber(row: Record<string, unknown>, key: string, ctx: string) {
  if (typeof row[key] !== 'number' || !Number.isFinite(row[key] as number)) {
    throw new BackupError(`Invalid ${ctx}: missing ${key}.`)
  }
}

function validateBase(row: Record<string, unknown>, ctx: string) {
  reqString(row, 'id', ctx)
  reqNumber(row, 'createdAt', ctx)
  reqNumber(row, 'updatedAt', ctx)
}

function validateScoped(row: Record<string, unknown>, ctx: string) {
  validateBase(row, ctx)
  reqString(row, 'projectId', ctx)
}

function validateProject(row: unknown, i: number) {
  if (!isObj(row)) throw new BackupError(`Invalid project at ${i}.`)
  validateBase(row, `project[${i}]`)
  reqString(row, 'title', `project[${i}]`)
  reqString(row, 'cover', `project[${i}]`)
  reqString(row, 'anchorLabel', `project[${i}]`)
  reqNumber(row, 'presentTime', `project[${i}]`)
}

function validateTables(tables: unknown) {
  if (!isObj(tables)) throw new BackupError('Backup tables missing.')
  for (const key of Object.keys(tables)) {
    if (!TABLE_SET.has(key)) throw new BackupError(`Unknown table "${key}".`)
    if (!Array.isArray(tables[key])) throw new BackupError(`Table "${key}" must be an array.`)
  }
  for (const name of BACKUP_TABLES) {
    const rows = (tables[name] as unknown[] | undefined) ?? []
    rows.forEach((row, i) => {
      if (!isObj(row)) throw new BackupError(`Invalid ${name}[${i}].`)
      validateScoped(row, `${name}[${i}]`)
      if (name === 'events') {
        reqString(row, 'timelineId', `events[${i}]`)
        reqString(row, 'title', `events[${i}]`)
        reqNumber(row, 'storyTime', `events[${i}]`)
        if (!Array.isArray(row.characterIds) || !Array.isArray(row.locationIds)) {
          throw new BackupError(`Invalid events[${i}] links.`)
        }
      }
      if (name === 'relations') {
        reqString(row, 'fromId', `relations[${i}]`)
        reqString(row, 'toId', `relations[${i}]`)
        reqString(row, 'type', `relations[${i}]`)
      }
      if (name === 'trees') {
        if (!Array.isArray(row.rootIds)) throw new BackupError(`Invalid trees[${i}].rootIds.`)
      }
      if (name === 'boards') {
        if (!Array.isArray(row.nodes) || !Array.isArray(row.edges)) {
          throw new BackupError(`Invalid boards[${i}] nodes/edges.`)
        }
      }
      if (name === 'timetables') {
        if (!Array.isArray(row.days) || !Array.isArray(row.slots) || !Array.isArray(row.cells)) {
          throw new BackupError(`Invalid timetables[${i}].`)
        }
      }
      if (name === 'references') {
        if (!Array.isArray(row.linkedIds) || !Array.isArray(row.tags)
          || (row.chapterId !== undefined && typeof row.chapterId !== 'string')) {
          throw new BackupError(`Invalid references[${i}].`)
        }
      }
      if (name === 'chapters') {
        reqString(row, 'title', `chapters[${i}]`)
        reqNumber(row, 'order', `chapters[${i}]`)
        reqString(row, 'content', `chapters[${i}]`)
      }
      if (name === 'comments') {
        reqString(row, 'chapterId', `comments[${i}]`)
        reqString(row, 'text', `comments[${i}]`)
        if (typeof row.resolved !== 'boolean') {
          throw new BackupError(`Invalid comments[${i}].resolved.`)
        }
      }
      if (name === 'notes') {
        if (typeof row.text !== 'string') throw new BackupError(`Invalid notes[${i}].text.`)
        if (row.chapterId !== undefined && typeof row.chapterId !== 'string') {
          throw new BackupError(`Invalid notes[${i}].chapterId.`)
        }
        if ([row.title, row.url].some((v) => v !== undefined && typeof v !== 'string')
          || [row.tags, row.linkedIds].some((v) => v !== undefined && !Array.isArray(v))) {
          throw new BackupError(`Invalid notes[${i}].`)
        }
      }
      if (name === 'alerts') {
        if (!Array.isArray(row.sourceIds)) throw new BackupError(`Invalid alerts[${i}].sourceIds.`)
      }
      if (name === 'characters' && typeof row.name !== 'string') {
        throw new BackupError(`Invalid characters[${i}].name.`)
      }
      if (name === 'timelines') reqString(row, 'name', `timelines[${i}]`)
      if (name === 'entities') {
        reqString(row, 'kind', `entities[${i}]`)
        if (typeof row.name !== 'string') throw new BackupError(`Invalid entities[${i}].name.`)
      }
    })
  }
}

export function parseBackupJson(raw: string, byteLength?: number): BackupFile {
  if ((byteLength ?? new TextEncoder().encode(raw).length) > MAX_BYTES) {
    throw new BackupError('File is larger than 50MB.')
  }
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    throw new BackupError('Not valid JSON.')
  }
  if (!isObj(parsed)) throw new BackupError('Backup must be an object.')
  if (parsed.fabula !== 1) throw new BackupError('Unsupported backup version (expected fabula: 1).')
  if (typeof parsed.exportedAt !== 'number') throw new BackupError('Missing exportedAt.')
  validateTables(parsed.tables)

  const hasProject = parsed.project != null
  const hasProjects = Array.isArray(parsed.projects)
  if (!hasProject && !hasProjects) throw new BackupError('Backup needs project or projects.')
  if (hasProject && hasProjects) throw new BackupError('Backup cannot have both project and projects.')
  if (hasProject) validateProject(parsed.project, 0)
  if (hasProjects) (parsed.projects as unknown[]).forEach(validateProject)

  return parsed as BackupFile
}

function mapId(map: Map<ID, ID>, id: ID): ID {
  const hit = map.get(id)
  if (hit) return hit
  const fresh = newId()
  map.set(id, fresh)
  return fresh
}

function mapIds(map: Map<ID, ID>, ids: ID[]): ID[] {
  return ids.map((id) => mapId(map, id))
}

function remapMentions(content: string, map: Map<ID, ID>): string {
  try {
    const doc = JSON.parse(content) as unknown
    const walk = (node: unknown) => {
      if (!node || typeof node !== 'object') return
      const n = node as {
        type?: string
        attrs?: { id?: string }
        marks?: { type?: string; attrs?: { commentId?: string } }[]
        content?: unknown[]
      }
      if (n.type === 'mention' && n.attrs?.id) {
        n.attrs.id = mapId(map, n.attrs.id)
      }
      for (const m of n.marks ?? []) {
        if (m.type === 'comment' && m.attrs?.commentId) {
          m.attrs.commentId = mapId(map, m.attrs.commentId)
        }
      }
      if (Array.isArray(n.content)) for (const c of n.content) walk(c)
    }
    walk(doc)
    return JSON.stringify(doc)
  } catch {
    return content
  }
}

function remapRow(table: BackupTable, row: Record<string, unknown>, map: Map<ID, ID>) {
  const next: Record<string, unknown> = { ...row }
  next.id = mapId(map, row.id as ID)
  next.projectId = mapId(map, row.projectId as ID)

  if (table === 'events') {
    next.timelineId = mapId(map, row.timelineId as ID)
    if (typeof row.parentId === 'string') next.parentId = mapId(map, row.parentId)
    next.characterIds = mapIds(map, (row.characterIds as ID[]) ?? [])
    next.locationIds = mapIds(map, (row.locationIds as ID[]) ?? [])
  }
  if (table === 'relations') {
    next.fromId = mapId(map, row.fromId as ID)
    next.toId = mapId(map, row.toId as ID)
  }
  if (table === 'trees') {
    next.rootIds = mapIds(map, (row.rootIds as ID[]) ?? [])
    if (isObj(row.positions)) {
      next.positions = Object.fromEntries(
        Object.entries(row.positions).map(([id, spot]) => [mapId(map, id), spot]),
      )
    }
  }
  if (table === 'timetables') {
    if (typeof row.eventId === 'string') next.eventId = mapId(map, row.eventId)
    const oldSlots = (row.slots as { id: ID }[]) ?? []
    const slots = oldSlots.map((s) => ({ ...s, id: mapId(map, s.id) }))
    next.slots = slots
    next.cells = ((row.cells as {
      id: ID; slotId: ID; characterIds?: ID[]; locationIds?: ID[]
    }[]) ?? []).map((c) => ({
      ...c,
      id: mapId(map, c.id),
      slotId: mapId(map, c.slotId),
      characterIds: mapIds(map, c.characterIds ?? []),
      locationIds: mapIds(map, c.locationIds ?? []),
    }))
  }
  if (table === 'boards') {
    const oldNodes = (row.nodes as { id: ID; refId: ID }[]) ?? []
    next.nodes = oldNodes.map((n) => ({
      ...n,
      id: mapId(map, n.id),
      refId: mapId(map, n.refId),
    }))
    next.edges = ((row.edges as { id: ID; from: ID; to: ID }[]) ?? []).map((e) => ({
      ...e,
      id: mapId(map, e.id),
      from: mapId(map, e.from),
      to: mapId(map, e.to),
    }))
  }
  if (table === 'references') {
    next.linkedIds = mapIds(map, (row.linkedIds as ID[]) ?? [])
    if (typeof row.chapterId === 'string') next.chapterId = mapId(map, row.chapterId)
  }
  if (table === 'chapters') {
    if (typeof row.eventId === 'string') next.eventId = mapId(map, row.eventId)
    next.content = remapMentions(row.content as string, map)
  }
  if (table === 'comments') {
    next.chapterId = mapId(map, row.chapterId as ID)
  }
  if (table === 'notes') {
    if (Array.isArray(row.linkedIds)) next.linkedIds = mapIds(map, row.linkedIds as ID[])
    if (typeof row.chapterId === 'string') {
      next.chapterId = mapId(map, row.chapterId)
      next.id = next.chapterId
    } else if (typeof row.id === 'string' && row.id.startsWith('project:')) {
      next.id = `project:${next.projectId}`
    }
  }
  if (table === 'alerts') {
    next.sourceIds = mapIds(map, (row.sourceIds as ID[]) ?? [])
  }
  return next
}

function projectsFromBackup(data: BackupFile): Project[] {
  if (data.project) return [data.project]
  return data.projects ?? []
}

function txTables() {
  return [
    db.projects, db.timelines, db.events, db.characters, db.relations, db.trees,
    db.timetables, db.entities, db.boards, db.references, db.chapters, db.comments, db.notes, db.alerts,
  ]
}

function asRows<T>(rows: Record<string, unknown>[] | undefined): T[] {
  return (rows ?? []) as unknown as T[]
}

export async function importBackup(json: BackupFile | string, mode: ImportMode) {
  const data = typeof json === 'string'
    ? parseBackupJson(json)
    : parseBackupJson(JSON.stringify(json))

  const projects = projectsFromBackup(data)
  let rows = 0

  if (mode === 'copy') {
    const map = new Map<ID, ID>()
    for (const p of projects) mapId(map, p.id)
    for (const name of BACKUP_TABLES) {
      for (const row of (data.tables[name] as Record<string, unknown>[] | undefined) ?? []) {
        mapId(map, row.id as ID)
        if (name === 'boards') {
          for (const n of (row.nodes as { id: ID }[]) ?? []) mapId(map, n.id)
          for (const e of (row.edges as { id: ID }[]) ?? []) mapId(map, e.id)
          for (const n of (row.nodes as { refId: ID }[]) ?? []) mapId(map, n.refId)
        }
        if (name === 'timetables') {
          for (const s of (row.slots as { id: ID }[]) ?? []) mapId(map, s.id)
          for (const c of (row.cells as { id: ID }[]) ?? []) mapId(map, c.id)
          if (typeof row.eventId === 'string') mapId(map, row.eventId)
          for (const c of ((row.cells as { characterIds?: ID[]; locationIds?: ID[] }[]) ?? [])) {
            for (const id of c.characterIds ?? []) mapId(map, id)
            for (const id of c.locationIds ?? []) mapId(map, id)
          }
        }
        if (name === 'events') {
          if (typeof row.parentId === 'string') mapId(map, row.parentId)
          for (const id of (row.characterIds as ID[]) ?? []) mapId(map, id)
          for (const id of (row.locationIds as ID[]) ?? []) mapId(map, id)
          mapId(map, row.timelineId as ID)
        }
        if (name === 'relations') {
          mapId(map, row.fromId as ID)
          mapId(map, row.toId as ID)
        }
        if (name === 'trees') {
          for (const id of (row.rootIds as ID[]) ?? []) mapId(map, id)
        }
        if (name === 'references') {
          for (const id of (row.linkedIds as ID[]) ?? []) mapId(map, id)
        }
        if (name === 'chapters' && typeof row.eventId === 'string') mapId(map, row.eventId)
        if (name === 'comments' && typeof row.chapterId === 'string') mapId(map, row.chapterId)
        if (name === 'notes' && typeof row.chapterId === 'string') mapId(map, row.chapterId)
        if (name === 'alerts') {
          for (const id of (row.sourceIds as ID[]) ?? []) mapId(map, id)
        }
      }
    }
    for (const row of (data.tables.chapters as { content: string }[] | undefined) ?? []) {
      try {
        const doc = JSON.parse(row.content) as unknown
        const walk = (node: unknown) => {
          if (!node || typeof node !== 'object') return
          const n = node as {
            type?: string
            attrs?: { id?: string }
            marks?: { type?: string; attrs?: { commentId?: string } }[]
            content?: unknown[]
          }
          if (n.type === 'mention' && n.attrs?.id) mapId(map, n.attrs.id)
          for (const m of n.marks ?? []) {
            if (m.type === 'comment' && m.attrs?.commentId) mapId(map, m.attrs.commentId)
          }
          if (Array.isArray(n.content)) for (const c of n.content) walk(c)
        }
        walk(doc)
      } catch { /* ignore */ }
    }

    const remappedProjects = projects.map((p) => ({ ...p, id: mapId(map, p.id) }))
    const remapped: Partial<Record<BackupTable, Record<string, unknown>[]>> = {}
    for (const name of BACKUP_TABLES) {
      const list = ((data.tables[name] as Record<string, unknown>[] | undefined) ?? [])
        .map((row) => remapRow(name, row, map))
      remapped[name] = list
      rows += list.length
    }

    await db.transaction('rw', txTables(), async () => {
      await db.projects.bulkPut(remappedProjects)
      await db.timelines.bulkPut(asRows<Timeline>(remapped.timelines))
      await db.events.bulkPut(asRows<StoryEvent>(remapped.events))
      await db.characters.bulkPut(asRows<Character>(remapped.characters))
      await db.relations.bulkPut(asRows<Relation>(remapped.relations))
      await db.trees.bulkPut(asRows<FamilyTree>(remapped.trees))
      await db.timetables.bulkPut(asRows<Timetable>(remapped.timetables))
      await db.entities.bulkPut(asRows<Entity>(remapped.entities))
      await db.boards.bulkPut(asRows<Board>(remapped.boards))
      await db.references.bulkPut(asRows<Reference>(remapped.references))
      await db.chapters.bulkPut(asRows<Chapter>(remapped.chapters))
      await db.comments.bulkPut(asRows<ChapterComment>(remapped.comments))
      await db.notes.bulkPut(asRows<StoryNote>(remapped.notes))
      await db.alerts.bulkPut(asRows<ArchivistAlert>(remapped.alerts))
    })
    return { projects: remappedProjects.length, rows, idMap: map }
  }

  await db.transaction('rw', txTables(), async () => {
    for (const p of projects) {
      const existing = await db.projects.get(p.id)
      if (!existing || p.updatedAt >= existing.updatedAt) await db.projects.put(p)
    }
    const writers: [BackupTable, typeof db.timelines][] = [
      ['timelines', db.timelines],
      ['events', db.events as never],
      ['characters', db.characters as never],
      ['relations', db.relations as never],
      ['trees', db.trees as never],
      ['timetables', db.timetables as never],
      ['entities', db.entities as never],
      ['boards', db.boards as never],
      ['references', db.references as never],
      ['chapters', db.chapters as never],
      ['comments', db.comments as never],
      ['notes', db.notes as never],
      ['alerts', db.alerts as never],
    ]
    for (const [name, table] of writers) {
      for (const row of (data.tables[name] as { id: ID; updatedAt: number }[] | undefined) ?? []) {
        const existing = await table.get(row.id)
        if (!existing || row.updatedAt >= existing.updatedAt) {
          await table.put(row as never)
        }
        rows += 1
      }
    }
  })
  return { projects: projects.length, rows }
}
