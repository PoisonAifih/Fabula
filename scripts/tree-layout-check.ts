import 'fake-indexeddb/auto'
import assert from 'node:assert/strict'
import type { Character, ID, Relation, RelationType } from '../src/db/schema'
import { db } from '../src/db/db'
import { isDuplicateRelation } from '../src/db/characters'
import { exportProject, importBackup } from '../src/lib/backup'
import { buildFamilyGraph, gapPoint, lineMenuTitle, refuseConnect, TREE_NODE_H, TREE_NODE_W, type BuiltTree } from '../src/screens/trees/layout'
import { applyPositions, rebasePositions } from '../src/screens/trees/positions'
import { relationCss } from '../src/screens/trees/relationStyle'
import { arrowPath, bracketPath, drawnPathHitsCards, type Obstacle } from '../src/screens/trees/treePaths'

let clock = 0
const char = (id: ID): Character => ({
  id, projectId: 'p', name: id, aliases: [], bio: '', fields: {}, createdAt: ++clock, updatedAt: 1,
})
const rel = (fromId: ID, toId: ID, type: RelationType): Relation => ({
  id: `${type}:${fromId}:${toId}`, projectId: 'p', fromId, toId, type, createdAt: 1, updatedAt: 1,
})

const cards = (g: BuiltTree): Obstacle[] => g.members.map((m) => (
  { id: m.id, ...g.positions.get(m.id)!, w: TREE_NODE_W, h: TREE_NODE_H }
))

function assertNoOverlaps(g: BuiltTree, what: string) {
  const all = cards(g)
  for (let i = 0; i < all.length; i++) {
    for (let j = i + 1; j < all.length; j++) {
      const a = all[i]
      const b = all[j]
      assert.ok(
        a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y,
        `${what}: ${a.id} overlaps ${b.id} ${JSON.stringify([a, b])}`,
      )
    }
  }
}

// The family: Peverell line, unknown generations, the Potters and the Dursleys.
const names = [
  'Peverell', 'Antioch', 'Cadmus', 'Ignotus', 'Iphicles', 'Iolanthe', 'Hardwin',
  'Fleamont', 'Euphemia', 'Lily', 'James', 'Harry', 'Vernon', 'Petunia', 'Dudley',
]
const byId = new Map<ID, Character>(names.map((n) => [n, char(n)]))
const family = [
  rel('Peverell', 'Antioch', 'parent'),
  rel('Peverell', 'Cadmus', 'parent'),
  rel('Peverell', 'Ignotus', 'parent'),
  rel('Ignotus', 'Iphicles', 'parent'),
  rel('Iphicles', 'Iolanthe', 'parent'),
  rel('Hardwin', 'Iolanthe', 'spouse'),
  rel('Hardwin', 'Fleamont', 'descendant'),
  rel('Fleamont', 'Euphemia', 'spouse'),
  rel('Fleamont', 'James', 'parent'),
  rel('Euphemia', 'James', 'parent'),
  rel('Lily', 'James', 'spouse'),
  rel('Lily', 'Harry', 'parent'),
  rel('James', 'Harry', 'parent'),
  rel('Vernon', 'Petunia', 'spouse'),
  rel('Vernon', 'Dudley', 'parent'),
  rel('Petunia', 'Dudley', 'parent'),
  rel('Lily', 'Petunia', 'sibling'),
  rel('Harry', 'Dudley', 'cousin'),
]

{
  const g = buildFamilyGraph(['Peverell'], family, byId)
  const x = (id: ID) => g.positions.get(id)!.x + (id.startsWith('union:') ? 4 : id.startsWith('gap:') ? 65 : TREE_NODE_W / 2)
  const y = (id: ID) => g.positions.get(id)!.y
  const near = (a: number, b: number, what: string) => assert.ok(Math.abs(a - b) <= 3, `${what}: ${a} vs ${b}`)
  const union = (a: ID, b: ID) => x(g.unions.find((u) => u.a === a && u.b === b)!.id)

  if (process.argv.includes('--print')) {
    const rows = new Map<number, string[]>()
    for (const [id] of [...g.positions].sort((a, b) => a[1].x - b[1].x)) {
      if (id.startsWith('union:')) continue
      rows.set(y(id), [...(rows.get(y(id)) ?? []), `${id.slice(0, 8)}@${x(id)}`])
    }
    for (const [row, list] of [...rows].sort((a, b) => a[0] - b[0])) console.log(row, list.join('  '))
  }

  assert.equal(g.members.length, names.length)
  assertNoOverlaps(g, 'family')

  near(x('Harry'), union('Lily', 'James'), 'Harry under his parents')
  near(x('Dudley'), union('Vernon', 'Petunia'), 'Dudley under his parents')
  near(x('James'), union('Fleamont', 'Euphemia'), 'James under his parents')
  near((x('Antioch') + x('Ignotus')) / 2, x('Peverell'), 'brothers centred as a group')
  near(x('Iphicles'), x('Ignotus'), 'only child straight down')
  near(x('Fleamont'), x('Hardwin'), 'unknown generations run straight down')
  near(x('gap:descendant:Hardwin:Fleamont'), x('Hardwin'), 'the box sits on that line')

  // Petunia stands next to Lily, and Lily's own marriage faces away from her.
  const row = ['James', 'Lily', 'Petunia', 'Vernon'].map(x)
  const sorted = [...row].sort((a, b) => a - b)
  assert.ok(
    row.join() === sorted.join() || row.join() === [...sorted].reverse().join(),
    `in-law order: ${row}`,
  )
  assert.equal(Math.abs(x('Lily') - x('Petunia')), TREE_NODE_W + 40, 'sisters are neighbours')

  const all = cards(g)
  const card = (id: ID) => all.find((c) => c.id === id)!
  const sisters = bracketPath(card('Lily'), card('Petunia'), all)
  assert.match(sisters.d, /^M \S+ (\S+) L \S+ \1$/, `neighbours get a straight line: ${sisters.d}`)

  // A bracket clears the cards between its ends and goes no higher than it must.
  const over = bracketPath(card('James'), card('Vernon'), all)
  const between = all.filter((c) => c.id !== 'James' && c.id !== 'Vernon')
  assert.equal(drawnPathHitsCards(over.d.replace(/Q \S+ \S+/g, 'L'), between), false, over.d)
  assert.equal(over.labelY, y('James') - 14, 'just above the row')
  assert.ok(over.labelY > y('Fleamont') + TREE_NODE_H, 'below the row above')

  const cousins = g.links.filter((l) => l.type === 'cousin')
  assert.equal(cousins.length, 1, 'only the cousins somebody recorded')
  const line = bracketPath(card('Harry'), card('Dudley'), all)
  assert.equal(y('Harry'), y('Dudley'), 'cousins share a row')
  assert.equal(drawnPathHitsCards(line.d, all.filter((c) => c.id !== 'Harry' && c.id !== 'Dudley')), false)
  assert.equal(
    lineMenuTitle(cousins[0], family, byId), 'Harry is a cousin of Dudley',
  )
  assert.equal(isDuplicateRelation(family, 'Dudley', 'Harry', 'cousin'), true, 'cousins go both ways')
  assert.equal(
    relationCss('from-a-newer-version' as RelationType), relationCss('other'),
  )
  assert.doesNotThrow(() => buildFamilyGraph(
    ['Peverell'], [...family, rel('Harry', 'Lily', 'from-a-newer-version' as RelationType)], byId,
  ))

  // A past-life line finds a clear column, and ends on the later life.
  const life = arrowPath(card('Ignotus'), card('Harry'), all)
  const inside = all.filter((c) => c.id !== 'Ignotus' && c.id !== 'Harry')
  assert.equal(drawnPathHitsCards(life.d.replace(/Q \S+ \S+/g, 'L'), inside), false, life.d)
  assert.ok(life.d.endsWith(` ${y('Harry')}`), life.d)
  assert.ok(arrowPath(card('Vernon'), card('James'), all).d.startsWith(`M ${x('Vernon') + 28} `))
  assert.ok(arrowPath(card('James'), card('Vernon'), all).d.startsWith(`M ${x('James') - 28} `))

  const again = buildFamilyGraph(['Peverell'], [...family], byId)
  assert.deepEqual([...again.positions], [...g.positions], 'same input, same picture')
}

// Marrying twice keeps everyone apart and each dot clear of the cards.
{
  const ids = ['P', 'W1', 'W2', 'W3', 'K1', 'K2', 'K3']
  const who = new Map(ids.map((n) => [n, char(n)]))
  const relations = ['W1', 'W2', 'W3'].flatMap((w, i) => [
    rel('P', w, 'spouse'), rel('P', `K${i + 1}`, 'parent'), rel(w, `K${i + 1}`, 'parent'),
  ])
  const g = buildFamilyGraph(['P'], relations, who)
  assertNoOverlaps(g, 'three marriages')
  for (const u of g.unions) {
    const p = g.positions.get(u.id)!
    assert.ok(!cards(g).some((c) => p.x + 4 > c.x && p.x + 4 < c.x + c.w && p.y + 4 > c.y && p.y + 4 < c.y + c.h), u.id)
  }
}

// Big random families: nobody overlaps, and it stays quick.
let seed = 7
const random = () => (seed = (seed * 48271) % 2147483647) / 2147483647
for (let run = 0; run < 30; run++) {
  const size = run < 28 ? 20 + run * 4 : 500
  const ids = Array.from({ length: size }, (_, i) => `r${run}-${i}`)
  const who = new Map(ids.map((n) => [n, char(n)]))
  const relations: Relation[] = []
  const level = new Map<ID, number>([[ids[0], 0]])
  const married = new Map<ID, ID>()
  for (let i = 1; i < ids.length; i++) {
    const other = ids[Math.floor(random() * i)]
    const at = level.get(other)!
    const roll = random()
    if (roll < 0.55) {
      relations.push(rel(other, ids[i], random() < 0.1 ? 'adopted' : 'parent'))
      const mate = married.get(other)
      if (mate && random() < 0.8) relations.push(rel(mate, ids[i], 'parent'))
      level.set(ids[i], at + 1)
    } else if (roll < 0.85) {
      relations.push(rel(other, ids[i], 'spouse'))
      married.set(other, ids[i])
      married.set(ids[i], other)
      level.set(ids[i], at)
    } else if (roll < 0.95) {
      relations.push(rel(other, ids[i], 'sibling'))
      level.set(ids[i], at)
    } else {
      relations.push(rel(other, ids[i], 'descendant'))
      level.set(ids[i], at + 2)
    }
  }
  const started = performance.now()
  const g = buildFamilyGraph([ids[0]], relations, who)
  const took = performance.now() - started
  assert.ok(took < (size > 200 ? 2000 : 500), `${size} people took ${took.toFixed(0)}ms`)
  assert.equal(g.members.length, size)
  for (const p of g.positions.values()) assert.ok(Number.isFinite(p.x) && Number.isFinite(p.y))
  assertNoOverlaps(g, `random ${run}`)
}


// Cards moved by hand stay put; the rest step aside instead of hiding under them.
{
  const auto = buildFamilyGraph(['Peverell'], family, byId)
  const harry = auto.positions.get('Harry')!
  const moved = applyPositions(auto, { Lily: { x: harry.x + 20, y: harry.y }, Nobody: { x: 0, y: 0 } })
  assert.deepEqual(moved.positions.get('Lily'), { x: harry.x + 20, y: harry.y })
  assert.equal(moved.positions.has('Nobody'), false, 'someone who left the chart is ignored')
  assert.equal(moved.positions.get('Harry')!.y, harry.y, 'steps along its own row')
  assertNoOverlaps(moved, 'saved places')
  assert.deepEqual(moved.positions.get('James'), auto.positions.get('James'), 'no ripple')

  const down = applyPositions(auto, { Hardwin: { x: 2000, y: 0 } })
  assert.deepEqual(
    down.positions.get('gap:descendant:Hardwin:Fleamont'),
    gapPoint(down.positions.get('Hardwin')!, down.positions.get('Fleamont')!),
    'the gap box follows its ends',
  )
  assert.equal(down.links.find((l) => l.id === 'union:spouse:Hardwin:Iolanthe:L')!.source, 'Iolanthe')

  assert.equal(applyPositions(auto, undefined), auto)
  assert.equal(applyPositions(auto, {}), auto)
  const rebased = rebasePositions({ Lily: { x: 10, y: 10 } }, auto, ['Fleamont'])!
  const from = auto.positions.get('Fleamont')!
  assert.deepEqual(rebased.Lily, { x: 10 - from.x, y: 10 - from.y })
}

// A copied story keeps each card where it was put, under the new ids.
{
  const who = char('Lone')
  await db.projects.put({ id: 'p', title: 'T', cover: 'oxblood', anchorLabel: 'Now', presentTime: 0, createdAt: 1, updatedAt: 1 })
  await db.characters.put(who)
  await db.trees.put({ id: 't', projectId: 'p', name: 'T', rootIds: ['Lone'], positions: { Lone: { x: 5, y: 6 } }, createdAt: 1, updatedAt: 1 })
  const { idMap } = await importBackup(await exportProject('p'), 'copy')
  const copy = await db.trees.get(idMap!.get('t')!)
  assert.deepEqual(copy!.positions, { [idMap!.get('Lone')!]: { x: 5, y: 6 } })
}

// Past lives are drawn between people already on a chart and are not family.
{
  const who = new Map(['A', 'B', 'C', 'Kid'].map((n) => [n, char(n)]))
  const base = [rel('A', 'Kid', 'parent')]
  const lives = [rel('A', 'B', 'incarnation'), rel('B', 'C', 'incarnation')]
  const alone = buildFamilyGraph(['A'], [...base, ...lives], who)
  assert.deepEqual(alone.members.map((m) => m.id).sort(), ['A', 'Kid'], 'pulls nobody in')
  assert.equal(alone.links.some((l) => l.type === 'incarnation'), false)

  const family = [...base, rel('Kid', 'B', 'parent'), rel('B', 'C', 'parent')]
  const plain = buildFamilyGraph(['A'], family, who)
  const drawn = buildFamilyGraph(['A'], [...family, rel('Kid', 'A', 'incarnation'), ...lives], who)
  assert.deepEqual([...drawn.positions], [...plain.positions], 'changes no places')
  const line = drawn.links.find((l) => l.id === 'incarnation:A:B')!
  assert.deepEqual([line.source, line.target], ['A', 'B'], 'runs earlier to later')
  assert.equal(lineMenuTitle(line, lives, who), 'B is the reincarnation of A')

  const refuse = (self: ID, other: ID, choice: 'reincarnation_of' | 'past_life_of') => (
    refuseConnect(self, other, choice, lives, isDuplicateRelation)
  )
  const loop = 'That would make a loop of past lives.'
  assert.equal(refuse('A', 'B', 'reincarnation_of'), loop)
  assert.equal(refuse('C', 'A', 'past_life_of'), loop, 'loop along a chain')
  assert.equal(refuse('A', 'B', 'past_life_of'), 'That bond is already recorded.')
  assert.equal(refuse('B', 'A', 'reincarnation_of'), 'That bond is already recorded.')
  assert.equal(refuse('A', 'A', 'past_life_of'), 'A person cannot be linked to themselves.')
  assert.equal(refuse('Kid', 'C', 'reincarnation_of'), null, 'several earlier lives')
  assert.equal(refuse('A', 'Kid', 'past_life_of'), null, 'several later lives')

  // Not ancestry: a past life can still be recorded as that person's child.
  assert.equal(refuseConnect('C', 'A', 'parent', lives, isDuplicateRelation), null)

  await db.characters.bulkPut([...who.values()])
  await db.relations.bulkPut(lives)
  const { idMap } = await importBackup(await exportProject('p'), 'copy')
  const copy = await db.relations.get(idMap!.get('incarnation:A:B')!)
  assert.deepEqual(
    [copy!.type, copy!.fromId, copy!.toId],
    ['incarnation', idMap!.get('A'), idMap!.get('B')],
  )
}

console.log('tree-layout-check: ok')
