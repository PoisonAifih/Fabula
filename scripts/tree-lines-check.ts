import 'fake-indexeddb/auto'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { Character, ID, Relation, RelationType } from '../src/db/schema'
import { db } from '../src/db/db'
import { applyTreeLineDelete, isDuplicateRelation, restoreTreeLineDelete } from '../src/db/characters'
import {
  buildFamilyGraph, CONNECT_CHOICES, connectChoiceRelation, lineDeleteChoices, lineDeleteKeyAction,
  planDeleteLine, refuseConnect, TREE_NODE_H, TREE_NODE_W,
} from '../src/screens/trees/layout'
import {
  contrastRatio, RELATION_STYLE, RELATION_TYPES,
} from '../src/screens/trees/relationStyle'
import {
  avoidPath, curveHitsDrawn, drawnPathHitsCards, facingSideHandles,
} from '../src/screens/trees/treePaths'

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
const D = 'd'
const E = 'e'
const F = 'f'
const byId = new Map<ID, Character>([
  [A, char(A, 'Peverell')],
  [B, char(B, 'Antioch')],
  [D, char(D, 'Mother')],
  [E, char(E, 'Child')],
  [F, char(F, 'Adopted')],
])

{
  const relations = [rel('r-parent', A, B, 'parent')]
  const g = buildFamilyGraph([A], relations, byId)
  const line = g.links.find((l) => l.type === 'parent' && l.source === A && l.target === B)
  assert.ok(line, 'direct parent line')
  assert.deepEqual(line!.relationIds, ['r-parent'])
}

{
  const relations = [
    rel('r-sp', A, D, 'spouse'),
    rel('r-p1', A, E, 'parent'),
    rel('r-p2', D, E, 'parent'),
  ]
  const g = buildFamilyGraph([A], relations, byId)
  const halves = g.links.filter((l) => l.id.endsWith(':L') || l.id.endsWith(':R'))
  assert.equal(halves.length, 2)
  assert.deepEqual(halves[0].relationIds, ['r-sp'])
  assert.deepEqual(halves[1].relationIds, ['r-sp'])
  const kid = g.links.find((l) => l.id.includes('->') && l.target === E)
  assert.ok(kid, 'couple-child line')
  assert.deepEqual([...kid!.relationIds].sort(), ['r-p1', 'r-p2'])
  const choices = lineDeleteChoices(kid!, relations, byId)
  assert.deepEqual(choices.map((c) => c.label), [
    'Delete line from Peverell',
    'Delete line from Mother',
    'Delete both',
  ])
  assert.equal(lineDeleteKeyAction(choices.length), 'choose')
}

{
  const relations = [rel('r-parent', A, B, 'parent')]
  const g = buildFamilyGraph([A], relations, byId)
  const line = g.links.find((l) => l.type === 'parent' && l.source === A && l.target === B)
  assert.ok(line)
  const choices = lineDeleteChoices(line!, relations, byId)
  assert.equal(choices.length, 1)
  assert.equal(lineDeleteKeyAction(choices.length), 'delete')
}

{
  const relations = [rel('r-sp', A, D, 'spouse')]
  const g = buildFamilyGraph([A], relations, byId)
  const half = g.links.find((l) => l.id.endsWith(':L') || l.id.endsWith(':R'))
  assert.ok(half, 'couple line')
  const choices = lineDeleteChoices(half!, relations, byId)
  assert.equal(choices.length, 1)
  assert.equal(lineDeleteKeyAction(choices.length), 'delete')
}

{
  const relations = [
    rel('r-sp', A, D, 'spouse'),
    rel('r-a1', A, F, 'adopted'),
    rel('r-a2', D, F, 'adopted'),
  ]
  const g = buildFamilyGraph([A], relations, byId)
  const kid = g.links.find((l) => l.id.includes('->') && l.target === F)
  assert.ok(kid, 'adopted couple-child line')
  assert.equal(kid!.type, 'adopted')
  assert.deepEqual([...kid!.relationIds].sort(), ['r-a1', 'r-a2'])
}

{
  const relations = [rel('r-gap', A, B, 'descendant')]
  const g = buildFamilyGraph([A], relations, byId)
  const up = g.links.find((l) => l.id.endsWith(':up'))
  const down = g.links.find((l) => l.id.endsWith(':down'))
  assert.ok(up && down, 'gap lines')
  assert.deepEqual(up!.relationIds, ['r-gap'])
  assert.deepEqual(down!.relationIds, ['r-gap'])
}

{
  const relations = [rel('r-parent', A, B, 'parent')]
  const plan = planDeleteLine(['r-parent'], [A], relations, byId)
  const remaining = relations.filter((r) => r.id !== 'r-parent')
  const after = buildFamilyGraph(plan.nextRootIds, remaining, byId)
  const ids = after.members.map((m) => m.id).sort()
  assert.deepEqual(ids, [A, B].sort())
  assert.ok(plan.nextRootIds.includes(B) || after.members.some((m) => m.id === B))
}

{
  const relations = [
    rel('r-sp', A, D, 'spouse'),
    rel('r-p2', D, E, 'parent'),
  ]
  const before = buildFamilyGraph([A], relations, byId).members.map((m) => m.id).sort()
  const plan = planDeleteLine(['r-sp'], [A], relations, byId)
  const remaining = relations.filter((r) => r.id !== 'r-sp')
  const after = buildFamilyGraph(plan.nextRootIds, remaining, byId)
  assert.deepEqual(after.members.map((m) => m.id).sort(), before)
}

await db.trees.put({
  id: 't1', projectId: 'p1', name: 'Peverell', rootIds: [A],
  createdAt: 1, updatedAt: 1,
})
await db.relations.put(rel('r-parent', A, B, 'parent'))
{
  const relations = [rel('r-parent', A, B, 'parent')]
  const plan = planDeleteLine(['r-parent'], [A], relations, byId)
  await applyTreeLineDelete('t1', plan.relationIds, plan.nextRootIds)
  const gone = await db.relations.get('r-parent')
  assert.ok(gone?.deletedAt)
  assert.ok((gone?.updatedAt ?? 0) >= 1)
  const tree = await db.trees.get('t1')
  const live = (await db.relations.toArray()).filter((r) => !r.deletedAt)
  const after = buildFamilyGraph(tree!.rootIds, live, byId)
  assert.deepEqual(after.members.map((m) => m.id).sort(), [A, B].sort())
  await restoreTreeLineDelete('t1', plan.relationIds, [A])
  const back = await db.relations.get('r-parent')
  assert.equal(back?.deletedAt, undefined)
  const tree2 = await db.trees.get('t1')
  assert.deepEqual(tree2?.rootIds, [A])
  const live2 = (await db.relations.toArray()).filter((r) => !r.deletedAt)
  const restored = buildFamilyGraph(tree2!.rootIds, live2, byId)
  assert.deepEqual(restored.members.map((m) => m.id).sort(), [A, B].sort())
}

{
  const self = A
  const other = B
  const expect: Record<string, { fromId: ID; toId: ID; type: RelationType }> = {
    married: { fromId: self, toId: other, type: 'spouse' },
    partner: { fromId: self, toId: other, type: 'partner' },
    parent: { fromId: self, toId: other, type: 'parent' },
    child: { fromId: other, toId: self, type: 'parent' },
    adoptive_parent: { fromId: self, toId: other, type: 'adopted' },
    adopted_child: { fromId: other, toId: self, type: 'adopted' },
    sibling: { fromId: self, toId: other, type: 'sibling' },
    cousin: { fromId: self, toId: other, type: 'cousin' },
    ancestor: { fromId: self, toId: other, type: 'descendant' },
    descendant: { fromId: other, toId: self, type: 'descendant' },
    reincarnation_of: { fromId: other, toId: self, type: 'incarnation' },
    past_life_of: { fromId: self, toId: other, type: 'incarnation' },
    rival: { fromId: self, toId: other, type: 'rival' },
    other: { fromId: self, toId: other, type: 'other' },
  }
  assert.equal(CONNECT_CHOICES.length, 14)
  for (const choice of CONNECT_CHOICES) {
    assert.deepEqual(connectChoiceRelation(self, other, choice.id), expect[choice.id])
  }
  assert.equal(connectChoiceRelation(B, A, 'parent').fromId, B)
  assert.equal(connectChoiceRelation(B, A, 'child').fromId, A)
}

{
  const relations = [rel('r-parent', A, B, 'parent')]
  assert.equal(
    refuseConnect(A, A, 'parent', relations, isDuplicateRelation),
    'A person cannot be linked to themselves.',
  )
  assert.equal(
    refuseConnect(A, B, 'parent', relations, isDuplicateRelation),
    'That bond is already recorded.',
  )
  assert.equal(
    refuseConnect(B, A, 'parent', relations, isDuplicateRelation),
    'That would make a parent loop.',
  )
  assert.equal(
    refuseConnect(B, A, 'ancestor', relations, isDuplicateRelation),
    'That would make a parent loop.',
  )
  assert.equal(refuseConnect(A, D, 'married', relations, isDuplicateRelation), null)
}

{
  assert.equal(RELATION_TYPES.length, 10)
  const light = RELATION_TYPES.map((t) => RELATION_STYLE[t].light)
  const dark = RELATION_TYPES.map((t) => RELATION_STYLE[t].dark)
  const obsidian = RELATION_TYPES.map((t) => RELATION_STYLE[t].obsidian)
  assert.equal(new Set(light).size, light.length)
  assert.equal(new Set(dark).size, dark.length)
  assert.equal(new Set(obsidian).size, obsidian.length)
  for (const t of RELATION_TYPES) {
    assert.ok(contrastRatio(RELATION_STYLE[t].light, '#fbf5e6') >= 3, `${t} light contrast`)
    assert.ok(contrastRatio(RELATION_STYLE[t].dark, '#e9dcc0') >= 3, `${t} dark contrast`)
    assert.ok(contrastRatio(RELATION_STYLE[t].obsidian, '#000000') >= 4.5, `${t} obsidian contrast`)
  }
  assert.notEqual(RELATION_STYLE.spouse.light, RELATION_STYLE.rival.light)
  assert.notEqual(RELATION_STYLE.spouse.dark, RELATION_STYLE.rival.dark)
  assert.notEqual(RELATION_STYLE.spouse.obsidian, RELATION_STYLE.rival.obsidian)
  assert.ok(RELATION_STYLE.rival.dash, 'rival stays dashed against married')
  const css = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '../src/screens/trees/trees.css'), 'utf8')
  const block = (re: RegExp) => {
    const m = css.match(re)
    assert.ok(m, String(re))
    return m![1]
  }
  const darkBlock = block(/\.trees \{([\s\S]*?)display: grid;/)
  const lightBlock = block(/:root\[data-theme='light'\] \.trees \{([\s\S]*?)\}/)
  const obsBlock = block(/:root\[data-theme='obsidian'\] \.trees \{([\s\S]*?)\}/)
  for (const t of RELATION_TYPES) {
    const v = RELATION_STYLE[t].cssVar
    assert.match(darkBlock, new RegExp(`${v}:\\s*${RELATION_STYLE[t].dark}`))
    assert.match(lightBlock, new RegExp(`${v}:\\s*${RELATION_STYLE[t].light}`))
    assert.match(obsBlock, new RegExp(`${v}:\\s*${RELATION_STYLE[t].obsidian}`))
  }
}

{
  assert.deepEqual(facingSideHandles(0, 0, 300, 0), { sourceHandle: 'right', targetHandle: 'left' })
  assert.deepEqual(facingSideHandles(300, 0, 0, 0), { sourceHandle: 'left-out', targetHandle: 'right-in' })
  assert.deepEqual(facingSideHandles(0, 0, 0, 200), { sourceHandle: 'bottom', targetHandle: 'top' })
  assert.deepEqual(facingSideHandles(0, 200, 0, 0), { sourceHandle: 'top-out', targetHandle: 'bottom-in' })
}

{
  const source = { id: 's', x: 0, y: 0, w: TREE_NODE_W, h: TREE_NODE_H }
  const target = { id: 't', x: 400, y: 0, w: TREE_NODE_W, h: TREE_NODE_H }
  const clear = avoidPath(TREE_NODE_W, TREE_NODE_H / 2, 400, TREE_NODE_H / 2, [source, target], 's', 't')
  assert.match(clear, /^M .+ L /)
  assert.equal(clear.includes('Q'), false)

  const mid = { id: 'm', x: 190, y: 0, w: TREE_NODE_W, h: TREE_NODE_H }
  const routed = avoidPath(TREE_NODE_W, TREE_NODE_H / 2, 400, TREE_NODE_H / 2, [source, mid, target], 's', 't')
  assert.equal(drawnPathHitsCards(routed, [mid]), false, routed)
  const straight = `M ${TREE_NODE_W} ${TREE_NODE_H / 2} L 400 ${TREE_NODE_H / 2}`
  assert.equal(drawnPathHitsCards(straight, [mid]), true)

  const sx = 0, sy = 100, cx = 100, cy = 0, tx = 200, ty = 100
  const card = { id: 'c', x: 85, y: 42, w: 30, h: 20 }
  const tentHits = drawnPathHitsCards(`M ${sx} ${sy} L ${cx} ${cy} L ${tx} ${ty}`, [card])
  const curveHit = curveHitsDrawn(sx, sy, cx, cy, tx, ty, [card])
  assert.equal(tentHits, false, 'control-point segments miss the card')
  assert.equal(curveHit, true, 'drawn quadratic must be sampled')
  assert.equal(
    drawnPathHitsCards(`M ${sx} ${sy} Q ${cx} ${cy} ${tx} ${ty}`, [card]),
    curveHit,
  )
}

{
  const relations = [
    rel('r-parent', A, B, 'parent'),
    rel('r-sib', B, E, 'sibling'),
    rel('r-riv', B, E, 'rival'),
    rel('r-oth', A, E, 'other'),
  ]
  const base = [rel('r-parent', A, B, 'parent'), rel('r-sib', B, E, 'sibling')]
  const without = buildFamilyGraph([A], base, byId)
  const withExtra = buildFamilyGraph([A], relations, byId)
  assert.deepEqual(
    withExtra.members.map((m) => m.id).sort(),
    without.members.map((m) => m.id).sort(),
  )
  for (const id of without.members.map((m) => m.id)) {
    assert.deepEqual(withExtra.positions.get(id), without.positions.get(id))
  }
  assert.ok(withExtra.links.some((l) => l.type === 'rival' && l.relationIds.includes('r-riv')))
  assert.ok(withExtra.links.some((l) => l.type === 'other' && l.relationIds.includes('r-oth')))
  const outsider = buildFamilyGraph([A], [
    ...base,
    rel('r-out', B, D, 'rival'),
  ], byId)
  assert.ok(!outsider.members.some((m) => m.id === D))
  assert.ok(!outsider.links.some((l) => l.type === 'rival'))
}

console.log('tree-lines-check: ok')
