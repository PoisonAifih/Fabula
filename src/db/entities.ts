import { db, newId } from './db'
import { removeRefFromAllBoards } from './boards'
import type { Entity, ID, WorldEntityKind } from './schema'

const now = () => Date.now()

export async function createEntity(
  projectId: ID,
  kind: WorldEntityKind,
  name: string,
  body = '',
) {
  const t = now()
  const row: Entity = {
    id: newId(),
    projectId,
    kind,
    name: name.trim() || 'Untitled',
    body,
    createdAt: t,
    updatedAt: t,
  }
  await db.entities.add(row)
  return row
}

export function updateEntity(
  id: ID,
  changes: Partial<Omit<Entity, 'id' | 'projectId' | 'createdAt'>>,
) {
  return db.entities.update(id, { ...changes, updatedAt: now() })
}

export async function deleteEntity(id: ID) {
  const existing = await db.entities.get(id)
  if (!existing || existing.deletedAt) return 0
  const t = now()
  await removeRefFromAllBoards(existing.projectId, id)
  return db.entities.update(id, { deletedAt: t, updatedAt: t })
}

export function listEntities(projectId: ID) {
  return db.entities
    .where('projectId').equals(projectId)
    .filter((e) => !e.deletedAt)
    .sortBy('name')
}

export function listEntitiesByKind(projectId: ID, kind: WorldEntityKind) {
  return db.entities
    .where('projectId').equals(projectId)
    .filter((e) => !e.deletedAt && e.kind === kind)
    .sortBy('name')
}
