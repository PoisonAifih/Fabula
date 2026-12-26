import Dexie, { type EntityTable } from 'dexie'
import { fromStoryNote, isBlankNote } from './noteView'
import type {
  ArchivistAlert, Board, Chapter, ChapterComment, Character, CoverColor, Entity, FamilyTree,
  ID, Project, Reference, Relation, StoryEvent, StoryNote, Timeline, Timetable,
} from './schema'

export type SyncStateRow = { key: string; rev: number; payload?: string }
export type DirtyRow = { revision?: string; id: string; table: string; rowId: string }

export type FabulaDB = Dexie & {
  projects: EntityTable<Project, 'id'>
  timelines: EntityTable<Timeline, 'id'>
  events: EntityTable<StoryEvent, 'id'>
  characters: EntityTable<Character, 'id'>
  relations: EntityTable<Relation, 'id'>
  trees: EntityTable<FamilyTree, 'id'>
  timetables: EntityTable<Timetable, 'id'>
  entities: EntityTable<Entity, 'id'>
  boards: EntityTable<Board, 'id'>
  references: EntityTable<Reference, 'id'>
  chapters: EntityTable<Chapter, 'id'>
  comments: EntityTable<ChapterComment, 'id'>
  notes: EntityTable<StoryNote, 'id'>
  alerts: EntityTable<ArchivistAlert, 'id'>
  sync_state: EntityTable<SyncStateRow, 'key'>
  dirty: EntityTable<DirtyRow, 'id'>
}

const scoped = 'id, projectId, updatedAt'

export function createFabulaDb(name = 'fabula'): FabulaDB {
  const database = new Dexie(name) as FabulaDB

  database.version(1).stores({
    projects: 'id, updatedAt',
    timelines: scoped,
    events: `${scoped}, timelineId, storyTime`,
    characters: `${scoped}, name`,
    relations: `${scoped}, fromId, toId`,
    trees: scoped,
    entities: `${scoped}, kind`,
    boards: scoped,
    references: scoped,
    chapters: `${scoped}, order`,
    alerts: `${scoped}, status`,
  })

  database.version(2).stores({
    projects: 'id, updatedAt',
    timelines: scoped,
    events: `${scoped}, timelineId, storyTime`,
    characters: `${scoped}, name`,
    relations: `${scoped}, fromId, toId`,
    trees: scoped,
    timetables: scoped,
    entities: `${scoped}, kind`,
    boards: scoped,
    references: scoped,
    chapters: `${scoped}, order`,
    alerts: `${scoped}, status`,
  })

  database.version(3).stores({
    projects: 'id, updatedAt',
    timelines: scoped,
    events: `${scoped}, timelineId, storyTime`,
    characters: `${scoped}, name`,
    relations: `${scoped}, fromId, toId`,
    trees: scoped,
    timetables: scoped,
    entities: `${scoped}, kind`,
    boards: scoped,
    references: scoped,
    chapters: `${scoped}, order`,
    alerts: `${scoped}, status`,
    sync_state: 'key',
    dirty: 'id, table',
  })

  database.version(4).stores({
    projects: 'id, updatedAt',
    timelines: scoped,
    events: `${scoped}, timelineId, storyTime`,
    characters: `${scoped}, name`,
    relations: `${scoped}, fromId, toId`,
    trees: scoped,
    timetables: scoped,
    entities: `${scoped}, kind`,
    boards: scoped,
    references: scoped,
    chapters: `${scoped}, order`,
    comments: `${scoped}, chapterId`,
    alerts: `${scoped}, status`,
    sync_state: 'key',
    dirty: 'id, table',
  })

  database.version(5).stores({
    projects: 'id, updatedAt',
    timelines: scoped,
    events: `${scoped}, timelineId, storyTime`,
    characters: `${scoped}, name`,
    relations: `${scoped}, fromId, toId`,
    trees: scoped,
    timetables: scoped,
    entities: `${scoped}, kind`,
    boards: scoped,
    references: scoped,
    chapters: `${scoped}, order`,
    comments: `${scoped}, chapterId`,
    notes: `${scoped}, chapterId`,
    alerts: `${scoped}, status`,
    sync_state: 'key',
    dirty: 'id, table',
  })

  return database
}

export const db = createFabulaDb()

const now = () => Date.now()
export const newId = (): ID => crypto.randomUUID()

export async function createProject(input: { title: string; subtitle?: string; cover: CoverColor }) {
  const t = now()
  const project: Project = {
    id: newId(),
    title: input.title.trim(),
    subtitle: input.subtitle?.trim() || undefined,
    cover: input.cover,
    anchorLabel: 'Year 0',
    presentTime: 0,
    createdAt: t,
    updatedAt: t,
  }
  await db.projects.add(project)
  return project
}

export async function updateProject(id: ID, changes: Partial<Omit<Project, 'id' | 'createdAt'>>) {
  const t = now()
  const unset: (keyof Project)[] = []
  const patch: Partial<Project> = { updatedAt: t }
  for (const key of Object.keys(changes) as (keyof typeof changes)[]) {
    const v = changes[key]
    if (v === undefined) unset.push(key as keyof Project)
    else (patch as Record<string, unknown>)[key as string] = v
  }
  await db.projects.update(id, patch)
  if (unset.length) {
    await db.projects.where('id').equals(id).modify((row) => {
      for (const k of unset) delete (row as unknown as Record<string, unknown>)[k]
    })
  }
}

/** Soft delete so the deletion can sync later. */
export function deleteProject(id: ID) {
  const t = now()
  return db.projects.update(id, { deletedAt: t, updatedAt: t })
}

export async function projectCounts(projectId: ID) {
  const count = (table: Dexie.Table) =>
    table.where('projectId').equals(projectId).filter((r) => !r.deletedAt).count()
  const liveChars = await db.characters
    .where('projectId').equals(projectId)
    .filter((c) => !c.deletedAt)
    .toArray()
  const characters = liveChars.filter((c) => !c.placeholder).length
  const placeholders = liveChars.filter((c) => !!c.placeholder).length
  const liveEntities = await db.entities
    .where('projectId').equals(projectId)
    .filter((e) => !e.deletedAt)
    .toArray()
  const places = liveEntities.filter((e) => e.kind === 'location').length
  const factions = liveEntities.filter((e) => e.kind === 'faction').length
  const items = liveEntities.filter((e) => e.kind === 'item').length
  const panelNotes = db.notes
    .where('projectId').equals(projectId)
    .filter((n) => !n.deletedAt && !isBlankNote(fromStoryNote(n)))
    .count()
  const [timelines, events, trees, timetables, boards, references, quickNotes, chapters, alerts] = await Promise.all([
    count(db.timelines), count(db.events), count(db.trees), count(db.timetables),
    count(db.boards), count(db.references), panelNotes, count(db.chapters),
    db.alerts.where('projectId').equals(projectId).filter((a) => a.status === 'open' && !a.deletedAt).count(),
  ])
  return {
    timelines, events, characters, placeholders, trees, timetables,
    boards, places, factions, items, notes: references + quickNotes, chapters, alerts,
  }
}
