import { db, newId } from './db'
import type { FamilyTree, ID } from './schema'

const now = () => Date.now()

export async function createTree(projectId: ID, name: string) {
  const t = now()
  const tree: FamilyTree = {
    id: newId(),
    projectId,
    name: name.trim(),
    rootIds: [],
    createdAt: t,
    updatedAt: t,
  }
  await db.trees.add(tree)
  return tree
}

export function updateTree(id: ID, changes: Partial<Omit<FamilyTree, 'id' | 'projectId' | 'createdAt'>>) {
  return db.trees.update(id, { ...changes, updatedAt: now() })
}

export function deleteTree(id: ID) {
  const t = now()
  return db.trees.update(id, { deletedAt: t, updatedAt: t })
}

export function listTrees(projectId: ID) {
  return db.trees.where('projectId').equals(projectId).filter((t) => !t.deletedAt).sortBy('name')
}
