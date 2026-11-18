import Dexie, { type EntityTable } from 'dexie'
import type {
  ArchivistAlert, Board, Chapter, Character, CoverColor, Entity, FamilyTree,
  ID, Project, Reference, Relation, StoryEvent, Timeline, Timetable,
} from './schema'

export const db = new Dexie('fabula') as Dexie & {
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
  alerts: EntityTable<ArchivistAlert, 'id'>
}

const scoped = 'id, projectId, updatedAt'

db.version(1).stores({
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

db.version(2).stores({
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
  const [timelines, events, trees, timetables, boards, references, chapters, alerts] = await Promise.all([
    count(db.timelines), count(db.events), count(db.trees), count(db.timetables),
    count(db.boards), count(db.references), count(db.chapters),
    db.alerts.where('projectId').equals(projectId).filter((a) => a.status === 'open' && !a.deletedAt).count(),
  ])
  return {
    timelines, events, characters, placeholders, trees, timetables,
    boards, references, chapters, alerts,
  }
}
