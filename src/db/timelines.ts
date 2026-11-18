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

export function isBlockEvent(e: Pick<StoryEvent, 'storyTime' | 'endTime'>) {
  return e.endTime != null && e.endTime > e.storyTime
}

/** Direct + nested descendant ids (not including `id`). */
export function descendantIdsOf(id: ID, events: StoryEvent[]): Set<ID> {
  const byParent = new Map<ID, ID[]>()
  for (const e of events) {
    if (e.deletedAt || !e.parentId) continue
    const list = byParent.get(e.parentId)
    if (list) list.push(e.id)
    else byParent.set(e.parentId, [e.id])
  }
  const out = new Set<ID>()
  const stack = [...(byParent.get(id) ?? [])]
  while (stack.length) {
    const cur = stack.pop()!
    if (out.has(cur)) continue
    out.add(cur)
    const kids = byParent.get(cur)
    if (kids) for (const k of kids) stack.push(k)
  }
  return out
}

export function directChildrenOf(parentId: ID, events: StoryEvent[]) {
  return events.filter((e) => e.parentId === parentId)
}

/** Top-level strip: no parent, or parent missing/deleted. */
export function topLevelEvents(events: StoryEvent[]) {
  const byId = new Map(events.map((e) => [e.id, e]))
  return events.filter((e) => {
    if (!e.parentId) return true
    const p = byId.get(e.parentId)
    return !p
  })
}

export function wouldCreateCycle(
  eventId: ID,
  newParentId: ID | undefined,
  events: StoryEvent[],
) {
  if (!newParentId) return false
  if (newParentId === eventId) return true
  return descendantIdsOf(eventId, events).has(newParentId)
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
  parentId?: ID
  approximate?: boolean
  notes?: string
  characterIds?: ID[]
  locationIds?: ID[]
}) {
  let timelineId = input.timelineId
  let parentId = input.parentId
  if (parentId) {
    const parent = await db.events.get(parentId)
    if (!parent || parent.deletedAt || !isBlockEvent(parent)) {
      parentId = undefined
    } else {
      timelineId = parent.timelineId
    }
  }
  const t = now()
  const event: StoryEvent = {
    id: newId(),
    projectId: input.projectId,
    timelineId,
    title: (input.title ?? 'Untitled').trim() || 'Untitled',
    storyTime: input.storyTime,
    endTime: input.endTime,
    startMonth: input.startMonth,
    startDay: input.startDay,
    endMonth: input.endMonth,
    endDay: input.endDay,
    parentId,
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
  const existing = await db.events.get(id)
  if (!existing || existing.deletedAt) return 0

  const live = await db.events.filter((e) => !e.deletedAt).toArray()
  const nextParent = Object.prototype.hasOwnProperty.call(changes, 'parentId')
    ? changes.parentId
    : existing.parentId

  if (nextParent) {
    if (wouldCreateCycle(id, nextParent, live)) {
      throw new Error('Cannot nest an event inside its own descendant')
    }
    const parent = live.find((e) => e.id === nextParent)
    if (!parent || !isBlockEvent(parent)) {
      throw new Error('Parent must be a block event')
    }
  }

  const t = now()
  const unset: (keyof StoryEvent)[] = []
  const patch: Partial<StoryEvent> = { updatedAt: t }
  for (const key of Object.keys(changes) as (keyof typeof changes)[]) {
    const v = changes[key]
    if (v === undefined) unset.push(key as keyof StoryEvent)
    else (patch as Record<string, unknown>)[key as string] = v
  }

  // Inherit timeline from new parent.
  if (nextParent && nextParent !== existing.parentId) {
    const parent = live.find((e) => e.id === nextParent)
    if (parent) patch.timelineId = parent.timelineId
  }

  await db.events.update(id, patch)
  if (unset.length) {
    await db.events.where('id').equals(id).modify((row) => {
      for (const k of unset) delete (row as unknown as Record<string, unknown>)[k]
    })
  }

  const timelineId = patch.timelineId ?? existing.timelineId
  if (timelineId !== existing.timelineId) {
    const desc = descendantIdsOf(id, live)
    if (desc.size) {
      await db.events.filter((e) => desc.has(e.id) && !e.deletedAt).modify((e) => {
        e.timelineId = timelineId
        e.updatedAt = t
      })
    }
  }
  return 1
}

export function deleteEvent(id: ID) {
  const t = now()
  return db.events.update(id, { deletedAt: t, updatedAt: t })
}

/** Soft-delete a block and its whole subtree. */
export async function deleteEventSubtree(id: ID) {
  const live = await db.events.filter((e) => !e.deletedAt).toArray()
  const desc = descendantIdsOf(id, live)
  const t = now()
  await db.transaction('rw', db.events, async () => {
    await db.events.update(id, { deletedAt: t, updatedAt: t })
    if (desc.size) {
      await db.events.filter((e) => desc.has(e.id)).modify((e) => {
        e.deletedAt = t
        e.updatedAt = t
      })
    }
  })
}

/** Soft-delete a block; reparent its direct children to the block's parent. */
export async function deleteEventKeepChildren(id: ID) {
  const ev = await db.events.get(id)
  if (!ev || ev.deletedAt) return
  const t = now()
  const up = ev.parentId
  await db.transaction('rw', db.events, async () => {
    await db.events.filter((e) => !e.deletedAt && e.parentId === id).modify((e) => {
      if (up) e.parentId = up
      else delete (e as { parentId?: ID }).parentId
      e.updatedAt = t
    })
    await db.events.update(id, { deletedAt: t, updatedAt: t })
  })
}

export function listChildren(parentId: ID) {
  return db.events
    .filter((e) => !e.deletedAt && e.parentId === parentId)
    .sortBy('storyTime')
}

export async function descendantIds(id: ID) {
  const live = await db.events.filter((e) => !e.deletedAt).toArray()
  return descendantIdsOf(id, live)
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

export function eventAncestorPath(ev: StoryEvent, byId: Map<ID, StoryEvent>) {
  const titles = [ev.title]
  let pid = ev.parentId
  const seen = new Set<ID>([ev.id])
  while (pid && !seen.has(pid)) {
    seen.add(pid)
    const p = byId.get(pid)
    if (!p) break
    titles.unshift(p.title)
    pid = p.parentId
  }
  return titles
}
