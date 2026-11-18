import { db, newId } from './db'
import type { ID, StoryEvent, Timeline } from './schema'

const now = () => Date.now()

const PALETTE = [
  '#9e3b2a',
  '#5a7048',
  '#3d5a73',
  '#8a6f3e',
  '#6b4a62',
  '#7a5238',
  '#4a6670',
  '#705848',
]

export function nextTimelineColor(existing: Timeline[]) {
  const used = new Set(existing.map((t) => t.color.toLowerCase()))
  return PALETTE.find((c) => !used.has(c.toLowerCase())) ?? PALETTE[existing.length % PALETTE.length]
}

export async function createTimeline(projectId: ID, name = 'Timeline') {
  const existing = await listTimelines(projectId)
  const t = now()
  const timeline: Timeline = {
    id: newId(),
    projectId,
    name: name.trim() || 'Timeline',
    color: nextTimelineColor(existing),
    order: existing.length === 0 ? 0 : Math.max(...existing.map((x) => x.order)) + 1,
    createdAt: t,
    updatedAt: t,
  }
  await db.timelines.add(timeline)
  return timeline
}

export function updateTimeline(
  id: ID,
  changes: Partial<Omit<Timeline, 'id' | 'projectId' | 'createdAt'>>,
) {
  return db.timelines.update(id, { ...changes, updatedAt: now() })
}

/** Soft-delete timeline and its events. */
export async function deleteTimeline(id: ID) {
  const t = now()
  await db.transaction('rw', db.timelines, db.events, async () => {
    await db.timelines.update(id, { deletedAt: t, updatedAt: t })
    await db.events.where('timelineId').equals(id).modify((e) => {
      if (!e.deletedAt) {
        e.deletedAt = t
        e.updatedAt = t
      }
    })
  })
}

export function listTimelines(projectId: ID) {
  return db.timelines
    .where('projectId').equals(projectId)
    .filter((t) => !t.deletedAt)
    .sortBy('order')
}

export async function createEvent(input: {
  projectId: ID
  timelineId: ID
  title?: string
  storyTime: number
  endTime?: number
  startMonth?: number
  startDay?: number
  endMonth?: number
  endDay?: number
  approximate?: boolean
  notes?: string
  characterIds?: ID[]
  locationIds?: ID[]
}) {
  const t = now()
  const event: StoryEvent = {
    id: newId(),
    projectId: input.projectId,
    timelineId: input.timelineId,
    title: (input.title ?? 'Untitled').trim() || 'Untitled',
    storyTime: input.storyTime,
    endTime: input.endTime,
    startMonth: input.startMonth,
    startDay: input.startDay,
    endMonth: input.endMonth,
    endDay: input.endDay,
    approximate: input.approximate ?? false,
    notes: input.notes ?? '',
    characterIds: input.characterIds ?? [],
    locationIds: input.locationIds ?? [],
    createdAt: t,
    updatedAt: t,
  }
  await db.events.add(event)
  return event
}

export async function updateEvent(
  id: ID,
  changes: Partial<Omit<StoryEvent, 'id' | 'projectId' | 'createdAt'>>,
) {
  const t = now()
  const unset: (keyof StoryEvent)[] = []
  const patch: Partial<StoryEvent> = { updatedAt: t }
  for (const key of Object.keys(changes) as (keyof typeof changes)[]) {
    const v = changes[key]
    if (v === undefined) unset.push(key as keyof StoryEvent)
    else (patch as Record<string, unknown>)[key as string] = v
  }
  await db.events.update(id, patch)
  if (unset.length) {
    await db.events.where('id').equals(id).modify((row) => {
      for (const k of unset) delete (row as unknown as Record<string, unknown>)[k]
    })
  }
}

export function deleteEvent(id: ID) {
  const t = now()
  return db.events.update(id, { deletedAt: t, updatedAt: t })
}

export function listEvents(projectId: ID) {
  return db.events
    .where('projectId').equals(projectId)
    .filter((e) => !e.deletedAt)
    .sortBy('storyTime')
}

export function listEventsForCharacter(characterId: ID) {
  return db.events
    .filter((e) => !e.deletedAt && e.characterIds.includes(characterId))
    .sortBy('storyTime')
}
