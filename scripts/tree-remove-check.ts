import assert from 'node:assert/strict'
import type { Character, ID, Relation, RelationType } from '../src/db/schema'
import { buildFamilyGraph, planRemoveFromTree } from '../src/screens/trees/layout'

function char(id: ID, name: string): Character {
  return {
    id,
    projectId: 'p1',
    name,
    aliases: [],
    bio: '',
    fields: {},
    createdAt: 1,
    updatedAt: 1,
  }
}

function rel(
  id: ID,
  fromId: ID,
  toId: ID,
  type: RelationType,
): Relation {
  return {
    id,
    projectId: 'p1',
    fromId,
    toId,
    type,
    createdAt: 1,
    updatedAt: 1,
  }
}

const A = 'a'
const B = 'b'
const C = 'c'
const D = 'd'
const byId = new Map<ID, Character>([
  [A, char(A, 'Ada')],
  [B, char(B, 'Ben')],
  [C, char(C, 'Cara')],
  [D, char(D, 'Dan')],
])

// Lone root, no relations
{
  const plan = planRemoveFromTree(A, [A], [], byId, [])
  assert.equal(plan.linksRemoved, 0)
  assert.deepEqual(plan.nextRootIds, [])
  assert.equal(plan.peopleLeaving, 1)
  assert.equal(plan.collateralLeaving, 0)
  assert.equal(plan.promotedRootId, null)
}

// Sole root → child: promote child, only root leaves
{
  const relations = [rel('r1', A, B, 'parent')]
  const plan = planRemoveFromTree(A, [A], relations, byId, [])
  assert.deepEqual(plan.relationIdsToRemove, ['r1'])
  assert.equal(plan.linksRemoved, 1)
  assert.deepEqual(plan.nextRootIds, [B])
  assert.equal(plan.promotedRootId, B)
  assert.equal(plan.peopleLeaving, 1)
  assert.equal(plan.collateralLeaving, 0)
  const after = buildFamilyGraph(plan.nextRootIds, [], byId)
  assert.deepEqual(after.members.map((m) => m.id).sort(), [B])
}

// Sole root + spouse + shared kid: prefer promote spouse; kid stays
{
  const relations = [
    rel('r1', A, B, 'spouse'),
    rel('r2', A, C, 'parent'),
    rel('r3', B, C, 'parent'),
  ]
  const plan = planRemoveFromTree(A, [A], relations, byId, [])
  assert.equal(plan.promotedRootId, B)
  assert.deepEqual(plan.nextRootIds, [B])
  assert.ok(plan.relationIdsToRemove.includes('r1'))
  assert.ok(plan.relationIdsToRemove.includes('r2'))
  assert.ok(!plan.relationIdsToRemove.includes('r3'))
  assert.equal(plan.peopleLeaving, 1)
  assert.equal(plan.collateralLeaving, 0)
}

// Non-root bridge: removing middle parent detaches descendants
{
  const relations = [
    rel('r1', A, B, 'parent'),
    rel('r2', B, C, 'parent'),
  ]
  const plan = planRemoveFromTree(B, [A], relations, byId, [])
  assert.deepEqual(plan.nextRootIds, [A])
  assert.equal(plan.promotedRootId, null)
  assert.equal(plan.linksRemoved, 2)
  assert.equal(plan.peopleLeaving, 2) // B and C
  assert.equal(plan.collateralLeaving, 1)
}

// Multi-root: drop that root id + incident edges
{
  const relations = [rel('r1', A, C, 'parent'), rel('r2', B, C, 'parent')]
  const plan = planRemoveFromTree(A, [A, B], relations, byId, [])
  assert.deepEqual(plan.nextRootIds, [B])
  assert.deepEqual(plan.relationIdsToRemove, ['r1'])
  assert.equal(plan.peopleLeaving, 1)
}

// Shared link with another tree
{
  const relations = [rel('r1', A, B, 'parent')]
  const plan = planRemoveFromTree(B, [A], relations, byId, [
    { id: 't2', rootIds: [A] },
  ])
  assert.equal(plan.otherTreeCount, 1)
  assert.equal(plan.linksRemoved, 1)
}

// Sibling-only edge into tree is dropped
{
  const relations = [rel('r1', A, B, 'sibling')]
  const plan = planRemoveFromTree(B, [A], relations, byId, [])
  assert.deepEqual(plan.relationIdsToRemove, ['r1'])
  assert.equal(plan.peopleLeaving, 1)
}

console.log('tree-remove-check: ok')
