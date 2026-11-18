import { db, newId } from './db'
import type { ID, Timetable, TimetableCell, TimetableSlot } from './schema'

const now = () => Date.now()

export const CELL_PALETTE = [
  '#9e3b2a',
  '#5a7048',
  '#3d5a73',
  '#8a6f3e',
  '#6b4a62',
  '#7a5238',
  '#4a6670',
  '#705848',
]

export const DEFAULT_DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri']

export function defaultSlots(): TimetableSlot[] {
  return [
    { id: newId(), label: 'Period 1', start: '09:00', end: '10:00' },
    { id: newId(), label: 'Period 2', start: '10:00', end: '11:00' },
    { id: newId(), label: 'Period 3', start: '11:00', end: '12:00' },
    { id: newId(), label: 'Period 4', start: '13:00', end: '14:00' },
  ]
}

export async function createTimetable(projectId: ID, name: string) {
  const t = now()
  const table: Timetable = {
    id: newId(),
    projectId,
    name: name.trim() || 'Timetable',
    days: [...DEFAULT_DAYS],
    slots: defaultSlots(),
    cells: [],
    createdAt: t,
    updatedAt: t,
  }
  await db.timetables.add(table)
  return table
}

export function updateTimetable(
  id: ID,
  changes: Partial<Omit<Timetable, 'id' | 'projectId' | 'createdAt'>>,
) {
  const t = now()
  const unset: (keyof Timetable)[] = []
  const patch: Partial<Timetable> = { updatedAt: t }
  for (const key of Object.keys(changes) as (keyof typeof changes)[]) {
    const v = changes[key]
    if (v === undefined) unset.push(key as keyof Timetable)
    else (patch as Record<string, unknown>)[key as string] = v
  }
  return db.transaction('rw', db.timetables, async () => {
    await db.timetables.update(id, patch)
    if (unset.length) {
      await db.timetables.where('id').equals(id).modify((row) => {
        for (const k of unset) delete (row as unknown as Record<string, unknown>)[k]
      })
    }
  })
}

export function deleteTimetable(id: ID) {
  const t = now()
  return db.timetables.update(id, { deletedAt: t, updatedAt: t })
}

export function listTimetables(projectId: ID) {
  return db.timetables
    .where('projectId').equals(projectId)
    .filter((t) => !t.deletedAt)
    .sortBy('name')
}

export type CharacterTimetableHit = {
  timetableId: ID
  timetableName: string
  day: string
  slotLabel: string
  title: string
  cellId: ID
}

export async function listTimetableEntriesForCharacter(
  projectId: ID,
  characterId: ID,
): Promise<CharacterTimetableHit[]> {
  const tables = await listTimetables(projectId)
  const out: CharacterTimetableHit[] = []
  for (const tt of tables) {
    const slotById = new Map(tt.slots.map((s) => [s.id, s]))
    for (const cell of tt.cells) {
      if (!cell.characterIds.includes(characterId)) continue
      const slot = slotById.get(cell.slotId)
      out.push({
        timetableId: tt.id,
        timetableName: tt.name,
        day: tt.days[cell.day] ?? `Day ${cell.day + 1}`,
        slotLabel: slot?.label ?? 'Slot',
        title: cell.title,
        cellId: cell.id,
      })
    }
  }
  return out
}

export function newCell(partial: Omit<TimetableCell, 'id' | 'characterIds' | 'locationIds'> & {
  characterIds?: ID[]
  locationIds?: ID[]
}): TimetableCell {
  return {
    id: newId(),
    characterIds: partial.characterIds ?? [],
    locationIds: partial.locationIds ?? [],
    span: partial.span ?? 1,
    day: partial.day,
    slotId: partial.slotId,
    title: partial.title,
    note: partial.note,
    color: partial.color,
  }
}
