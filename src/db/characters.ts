import { db, newId } from './db'
import type { Character, ID, Relation, RelationType } from './schema'

const now = () => Date.now()

export async function createCharacter(
  projectId: ID,
  name: string,
  opts?: { placeholder?: boolean },
) {
  const t = now()
  const placeholder = !!opts?.placeholder
  const trimmed = name.trim()
  const character: Character = {
    id: newId(),
    projectId,
    name: trimmed || (placeholder ? 'Unknown' : ''),
    aliases: [],
    bio: '',
    fields: {},
    placeholder: placeholder || undefined,
    createdAt: t,
    updatedAt: t,
  }
  await db.characters.add(character)
  return character
}

export async function updateCharacter(
  id: ID,
  changes: Partial<Omit<Character, 'id' | 'projectId' | 'createdAt'>>,
) {
  const t = now()
  const unset: (keyof Character)[] = []
  const patch: Partial<Character> = { updatedAt: t }
  for (const key of Object.keys(changes) as (keyof typeof changes)[]) {
    const v = changes[key]
    if (v === undefined) unset.push(key as keyof Character)
    else (patch as Record<string, unknown>)[key as string] = v
  }
  await db.characters.update(id, patch)
  if (unset.length) {
    await db.characters.where('id').equals(id).modify((row) => {
      for (const k of unset) delete (row as unknown as Record<string, unknown>)[k]
    })
  }
}

/** Soft-delete character and all of its relations. */
export async function deleteCharacter(id: ID) {
  const t = now()
  await db.transaction('rw', db.characters, db.relations, async () => {
    await db.characters.update(id, { deletedAt: t, updatedAt: t })
    await db.relations
      .where('fromId').equals(id)
      .or('toId').equals(id)
      .modify((r) => {
        if (!r.deletedAt) {
          r.deletedAt = t
          r.updatedAt = t
        }
      })
  })
}

export function listCharacters(projectId: ID) {
  return db.characters.where('projectId').equals(projectId).filter((c) => !c.deletedAt).sortBy('name')
}

const SYMMETRIC: RelationType[] = ['spouse', 'partner', 'sibling', 'cousin', 'rival']

export function isDuplicateRelation(
  existing: Relation[],
  fromId: ID,
  toId: ID,
  type: RelationType,
) {
  return existing.some((r) => {
    if (r.type !== type) return false
    if (r.fromId === fromId && r.toId === toId) return true
    if (SYMMETRIC.includes(type) && r.fromId === toId && r.toId === fromId) return true
    return false
  })
}

/** True if `laterId` already comes after `earlierId` along recorded past lives. */
export function hasIncarnationPath(earlierId: ID, laterId: ID, relations: Relation[]) {
  const seen = new Set<ID>([earlierId])
  for (const id of seen) {
    for (const r of relations) {
      if (r.type === 'incarnation' && r.fromId === id) seen.add(r.toId)
    }
  }
  return seen.has(laterId)
}

export const INCARNATION_LOOP = 'That would make a loop of past lives.'

export async function addRelation(input: {
  projectId: ID
  fromId: ID
  toId: ID
  type: RelationType
  label?: string
  generations?: number
}) {
  const t = now()
  const relation: Relation = {
    id: newId(),
    projectId: input.projectId,
    fromId: input.fromId,
    toId: input.toId,
    type: input.type,
    label: input.label?.trim() || undefined,
    generations: input.generations,
    createdAt: t,
    updatedAt: t,
  }
  await db.relations.add(relation)
  return relation
}

export async function updateRelation(
  id: ID,
  changes: Partial<Omit<Relation, 'id' | 'projectId' | 'createdAt'>>,
) {
  const t = now()
  const unset: (keyof Relation)[] = []
  const patch: Partial<Relation> = { updatedAt: t }
  for (const key of Object.keys(changes) as (keyof typeof changes)[]) {
    const v = changes[key]
    if (v === undefined) unset.push(key as keyof Relation)
    else (patch as Record<string, unknown>)[key as string] = v
  }
  await db.relations.update(id, patch)
  if (unset.length) {
    await db.relations.where('id').equals(id).modify((row) => {
      for (const k of unset) delete (row as unknown as Record<string, unknown>)[k]
    })
  }
}

export function removeRelation(id: ID) {
  const t = now()
  return db.relations.update(id, { deletedAt: t, updatedAt: t })
}

export async function applyTreeLineDelete(
  treeId: ID,
  relationIds: ID[],
  nextRootIds: ID[],
) {
  const t = now()
  await db.transaction('rw', db.relations, db.trees, async () => {
    for (const id of relationIds) {
      await db.relations.update(id, { deletedAt: t, updatedAt: t })
    }
    await db.trees.update(treeId, { rootIds: nextRootIds, updatedAt: t })
  })
}

export async function restoreTreeLineDelete(
  treeId: ID,
  relationIds: ID[],
  rootIds: ID[],
) {
  const t = now()
  await db.transaction('rw', db.relations, db.trees, async () => {
    for (const id of relationIds) {
      const row = await db.relations.get(id)
      if (!row) continue
      const next = { ...row, updatedAt: t }
      delete next.deletedAt
      await db.relations.put(next)
    }
    await db.trees.update(treeId, { rootIds, updatedAt: t })
  })
}

export function listRelationsFor(characterId: ID) {
  return db.relations
    .where('fromId').equals(characterId)
    .or('toId').equals(characterId)
    .filter((r) => !r.deletedAt)
    .toArray()
}

export function listRelations(projectId: ID) {
  return db.relations.where('projectId').equals(projectId).filter((r) => !r.deletedAt).toArray()
}
