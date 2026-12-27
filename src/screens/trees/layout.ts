import type { Character, ID, Relation, RelationType } from '../../db/schema'
import { siblingOrdinals, sortSiblings } from '../../lib/siblings'
import { layoutFamily, type LayoutFamily } from './familyLayout'

const NODE_W = 150
const NODE_H = 72
const UNION_SIZE = 8
const GAP_W = 130
const GAP_H = 44
const ROW_GAP = 70
const COL_GAP = 40
const COUPLE_GAP = 60
const HIERARCHY: RelationType[] = ['parent', 'adopted']
const SAME_GEN: RelationType[] = ['spouse', 'partner', 'sibling', 'cousin']
const COUPLE: RelationType[] = ['spouse', 'partner']
const MAX_EMPTY_ROWS = 3

export type TreeMember = {
  id: ID
  character: Character
}

export type TreeUnion = {
  id: ID
  relationId: ID
  a: ID
  b: ID
  type: 'spouse' | 'partner'
  label?: string
}

export type TreeGap = {
  id: ID
  relationId: ID
  ancestorId: ID
  descendantId: ID
  generations?: number
}

export type TreeLink = {
  id: ID
  source: ID
  target: ID
  type: RelationType
  label?: string
  generations?: number
  relationIds: ID[]
}

export type BuiltTree = {
  members: TreeMember[]
  unions: TreeUnion[]
  gaps: TreeGap[]
  links: TreeLink[]
  positions: Map<ID, { x: number; y: number }>
  hasCycle: boolean
  siblingGroups: ID[][]
  ordinals: Map<ID, string>
  /** Roots + descendants + their spouses — the tree's own family for framing. */
  homeIds: Set<ID>
}

/** True if a parent/adopted path already runs from ancestor to descendant. */
export function hasParentPath(fromId: ID, toId: ID, relations: Relation[]): boolean {
  const kids = new Map<ID, ID[]>()
  for (const r of relations) {
    if (r.type !== 'parent' && r.type !== 'adopted') continue
    if (!kids.has(r.fromId)) kids.set(r.fromId, [])
    kids.get(r.fromId)!.push(r.toId)
  }
  const seen = new Set<ID>()
  const q = [fromId]
  while (q.length) {
    const id = q.shift()!
    if (id === toId) return true
    if (seen.has(id)) continue
    seen.add(id)
    for (const k of kids.get(id) ?? []) q.push(k)
  }
  return false
}

export function emptyRowsForGap(generations?: number) {
  if (generations == null || !Number.isFinite(generations) || generations < 1) return 1
  return Math.min(Math.floor(generations), MAX_EMPTY_ROWS)
}

/** Bonds that bring someone onto a chart and take part in placing them. */
const FAMILY_TYPES: RelationType[] = [
  'parent', 'adopted', 'spouse', 'partner', 'sibling', 'cousin', 'descendant',
]

export type RemoveFromTreePlan = {
  relationIdsToRemove: ID[]
  nextRootIds: ID[]
  linksRemoved: number
  otherTreeCount: number
  peopleLeaving: number
  collateralLeaving: number
  promotedRootId: ID | null
}

/** Plan unlinking a character from one chart without deleting them. */
export function planRemoveFromTree(
  characterId: ID,
  rootIds: ID[],
  relations: Relation[],
  byId: Map<ID, Character>,
  otherTrees: { id: ID; rootIds: ID[] }[],
): RemoveFromTreePlan {
  const before = new Set(
    buildFamilyGraph(rootIds, relations, byId).members.map((m) => m.id),
  )
  if (!before.has(characterId)) {
    return {
      relationIdsToRemove: [],
      nextRootIds: [...rootIds],
      linksRemoved: 0,
      otherTreeCount: 0,
      peopleLeaving: 0,
      collateralLeaving: 0,
      promotedRootId: null,
    }
  }

  const incident: Relation[] = []
  for (const r of relations) {
    if (!FAMILY_TYPES.includes(r.type)) continue
    const other = r.fromId === characterId ? r.toId
      : r.toId === characterId ? r.fromId
        : null
    if (!other || !before.has(other)) continue
    incident.push(r)
  }
  const relationIdsToRemove = incident.map((r) => r.id)
  const removeSet = new Set(relationIdsToRemove)

  const neighbors: ID[] = []
  const seenN = new Set<ID>()
  const spouses: ID[] = []
  const children: ID[] = []
  for (const r of incident) {
    const other = r.fromId === characterId ? r.toId : r.fromId
    if (!seenN.has(other)) {
      seenN.add(other)
      neighbors.push(other)
    }
    if (r.type === 'spouse' || r.type === 'partner') {
      if (!spouses.includes(other)) spouses.push(other)
    } else if (
      (r.type === 'parent' || r.type === 'adopted') && r.fromId === characterId
    ) {
      if (!children.includes(other)) children.push(other)
    }
  }

  let nextRootIds = rootIds.filter((id) => id !== characterId)
  let promotedRootId: ID | null = null
  if (nextRootIds.length === 0 && neighbors.length > 0) {
    promotedRootId = spouses[0] ?? children[0] ?? neighbors[0]
    nextRootIds = [promotedRootId]
  }

  const remaining = relations.filter((r) => !removeSet.has(r.id))
  const after = new Set(
    buildFamilyGraph(nextRootIds, remaining, byId).members.map((m) => m.id),
  )
  let peopleLeaving = 0
  for (const id of before) {
    if (!after.has(id)) peopleLeaving++
  }
  const collateralLeaving = peopleLeaving - (after.has(characterId) ? 0 : 1)

  let otherTreeCount = 0
  for (const t of otherTrees) {
    const members = new Set(
      buildFamilyGraph(t.rootIds, relations, byId).members.map((m) => m.id),
    )
    const shares = incident.some(
      (r) => members.has(r.fromId) && members.has(r.toId),
    )
    if (shares) otherTreeCount++
  }

  return {
    relationIdsToRemove,
    nextRootIds,
    linksRemoved: relationIdsToRemove.length,
    otherTreeCount,
    peopleLeaving,
    collateralLeaving: Math.max(0, collateralLeaving),
    promotedRootId,
  }
}

/**
 * The tree's own family for framing: roots, everyone reachable DOWNWARD via
 * parent/adopted/descendant, then spouses/partners of that set. Never walks up.
 */
export function homeMemberIds(
  rootIds: ID[],
  relations: Relation[],
  byId: Map<ID, Character>,
): Set<ID> {
  const down = new Map<ID, ID[]>()
  const couples: { a: ID; b: ID }[] = []
  for (const r of relations) {
    if (!byId.has(r.fromId) || !byId.has(r.toId)) continue
    if (r.type === 'parent' || r.type === 'adopted' || r.type === 'descendant') {
      if (!down.has(r.fromId)) down.set(r.fromId, [])
      down.get(r.fromId)!.push(r.toId)
    } else if (r.type === 'spouse' || r.type === 'partner') {
      couples.push({ a: r.fromId, b: r.toId })
    }
  }

  const home = new Set<ID>()
  const q = [...rootIds.filter((id) => byId.has(id))]
  while (q.length) {
    const id = q.shift()!
    if (home.has(id)) continue
    home.add(id)
    for (const kid of down.get(id) ?? []) {
      if (!home.has(kid)) q.push(kid)
    }
  }

  for (const { a, b } of couples) {
    if (home.has(a) && byId.has(b)) home.add(b)
    if (home.has(b) && byId.has(a)) home.add(a)
  }
  return home
}

/** Collect members reachable from roots via family relations and place them. */
export function buildFamilyGraph(
  rootIds: ID[],
  relations: Relation[],
  byId: Map<ID, Character>,
): BuiltTree {
  const relevant = relations.filter(
    (r) => FAMILY_TYPES.includes(r.type) && byId.has(r.fromId) && byId.has(r.toId),
  )
  const homeIds = homeMemberIds(rootIds, relations, byId)

  const adj = new Map<ID, ID[]>()
  const link = (a: ID, b: ID) => {
    if (!adj.has(a)) adj.set(a, [])
    if (!adj.has(b)) adj.set(b, [])
    adj.get(a)!.push(b)
    adj.get(b)!.push(a)
  }
  for (const r of relevant) link(r.fromId, r.toId)

  const keep = new Set<ID>()
  const queue = [...rootIds.filter((id) => byId.has(id))]
  while (queue.length) {
    const id = queue.shift()!
    if (keep.has(id)) continue
    keep.add(id)
    for (const n of adj.get(id) ?? []) {
      if (!keep.has(n)) queue.push(n)
    }
  }

  const members: TreeMember[] = [...keep].map((id) => ({ id, character: byId.get(id)! }))
  const rawLinks: TreeLink[] = relevant
    .filter((r) => keep.has(r.fromId) && keep.has(r.toId))
    .map((r) => ({
      id: r.id,
      source: r.fromId,
      target: r.toId,
      type: r.type,
      label: r.label,
      generations: r.generations,
      relationIds: [r.id],
    }))

  const parentEdges = rawLinks.filter((l) => HIERARCHY.includes(l.type))
  const descendantRels = rawLinks.filter((l) => l.type === 'descendant')
  const activeDescendants = descendantRels.filter(
    (l) => !hasParentPath(l.source, l.target, relations),
  )
  const hierarchyForCycle = [
    ...parentEdges,
    ...activeDescendants.map((l) => ({ ...l, type: 'parent' as RelationType })),
  ]
  const hasCycle = detectCycle(hierarchyForCycle)
  const positions = new Map<ID, { x: number; y: number }>()
  const empty: BuiltTree = {
    members, unions: [], gaps: [], links: [], positions, hasCycle,
    siblingGroups: [], ordinals: new Map(), homeIds,
  }
  if (!members.length) return empty

  const gapSpans = activeDescendants.map((l) => ({
    source: l.source,
    target: l.target,
    emptyRows: emptyRowsForGap(l.generations),
    relationId: l.id,
    generations: l.generations,
  }))

  const gens = computeGenerations(
    [...keep],
    parentEdges,
    // A sibling line across a parent line cannot share a row; ignore it here.
    rawLinks.filter((l) => SAME_GEN.includes(l.type)
      && !hasLineagePath(l.source, l.target, relations)
      && !hasLineagePath(l.target, l.source, relations)),
    rootIds.filter((id) => keep.has(id)),
    gapSpans,
  )

  const coupleRels = rawLinks.filter((l) => COUPLE.includes(l.type))
  const unions: TreeUnion[] = coupleRels.map((l) => ({
    id: `union:${l.id}`,
    relationId: l.id,
    a: l.source,
    b: l.target,
    type: l.type as 'spouse' | 'partner',
    label: l.label,
  }))

  const ranked = hasCycle ? acyclicParentEdges(parentEdges) : parentEdges
  placePeople(positions, {
    ids: [...members]
      .sort((a, b) => a.character.createdAt - b.character.createdAt || a.id.localeCompare(b.id))
      .map((m) => m.id),
    gens,
    byId,
    unions,
    parentEdges: ranked,
    gapSpans,
    // Siblings first, so they end up closer than cousins.
    beside: ['sibling', 'cousin'].flatMap((type) => rawLinks
      .filter((l) => l.type === type)
      .map((l): [ID, ID] => [l.source, l.target])),
    anchorId: rootIds.find((id) => keep.has(id)),
  })
  placeUnions(positions, unions, keep)

  const parentsOf = new Map<ID, { parentId: ID; edge: TreeLink }[]>()
  for (const e of parentEdges) {
    if (!parentsOf.has(e.target)) parentsOf.set(e.target, [])
    parentsOf.get(e.target)!.push({ parentId: e.source, edge: e })
  }

  const covered = new Set<ID>()
  const coupleKids = new Map<ID, ID[]>()
  const coupleKidSet = new Set<ID>()
  for (const u of unions) {
    const pair = new Set([u.a, u.b])
    const kids: ID[] = []
    for (const [childId, plist] of parentsOf) {
      const hits = plist.filter((p) => pair.has(p.parentId))
      if (hits.length < 2) continue
      kids.push(childId)
      coupleKidSet.add(childId)
      for (const h of hits) covered.add(h.edge.id)
    }
    coupleKids.set(u.id, sortKidIds(kids, byId))
  }

  const siblingGroups: ID[][] = []
  for (const u of unions) {
    const kids = coupleKids.get(u.id) ?? []
    if (kids.length >= 2) siblingGroups.push(kids)
  }

  const singleParentKids = new Map<ID, ID[]>()
  for (const e of parentEdges) {
    if (coupleKidSet.has(e.target)) continue
    if (!singleParentKids.has(e.source)) singleParentKids.set(e.source, [])
    const arr = singleParentKids.get(e.source)!
    if (!arr.includes(e.target)) arr.push(e.target)
  }
  for (const kids of singleParentKids.values()) {
    if (kids.length >= 2) siblingGroups.push(sortKidIds(kids, byId))
  }

  const gaps: TreeGap[] = gapSpans.map((g) => ({
    id: `gap:${g.relationId}`,
    relationId: g.relationId,
    ancestorId: g.source,
    descendantId: g.target,
    generations: g.generations,
  }))

  const ordinals = new Map<ID, string>()
  for (const group of siblingGroups) {
    const chars = group.map((id) => byId.get(id)!).filter(Boolean)
    for (const [id, label] of siblingOrdinals(chars)) ordinals.set(id, label)
  }

  const links: TreeLink[] = []

  for (const u of unions) {
    const pa = positions.get(u.a)!
    const pb = positions.get(u.b)!
    const left = pa.x <= pb.x ? u.a : u.b
    const right = left === u.a ? u.b : u.a
    links.push({
      id: `${u.id}:L`,
      source: left,
      target: u.id,
      type: u.type,
      label: u.label,
      relationIds: [u.relationId],
    })
    links.push({
      id: `${u.id}:R`,
      source: u.id,
      target: right,
      type: u.type,
      label: u.label,
      relationIds: [u.relationId],
    })

    const kids = coupleKids.get(u.id) ?? []
    for (const childId of kids) {
      const plist = parentsOf.get(childId) ?? []
      const hits = plist.filter((p) => p.parentId === u.a || p.parentId === u.b)
      const hitTypes = hits.map((p) => p.edge.type)
      const type: RelationType = hitTypes.includes('parent') ? 'parent' : 'adopted'
      links.push({
        id: `${u.id}->${childId}`,
        source: u.id,
        target: childId,
        type,
        relationIds: hits.map((h) => h.edge.id),
      })
    }
  }

  for (const e of parentEdges) {
    if (covered.has(e.id)) continue
    links.push(e)
  }

  for (const gap of gaps) {
    links.push({
      id: `${gap.id}:up`,
      source: gap.ancestorId,
      target: gap.id,
      type: 'descendant',
      generations: gap.generations,
      relationIds: [gap.relationId],
    })
    links.push({
      id: `${gap.id}:down`,
      source: gap.id,
      target: gap.descendantId,
      type: 'descendant',
      generations: gap.generations,
      relationIds: [gap.relationId],
    })
  }

  for (const e of rawLinks) {
    if (e.type === 'sibling' || e.type === 'cousin') links.push(e)
  }

  for (const r of relations) {
    if (r.type !== 'rival' && r.type !== 'other' && r.type !== 'incarnation') continue
    if (!keep.has(r.fromId) || !keep.has(r.toId)) continue
    if (!byId.has(r.fromId) || !byId.has(r.toId)) continue
    links.push({
      id: r.id,
      source: r.fromId,
      target: r.toId,
      type: r.type,
      label: r.label,
      relationIds: [r.id],
    })
  }

  return { members, unions, gaps, links, positions, hasCycle, siblingGroups, ordinals, homeIds }
}

function sortKidIds(ids: ID[], byId: Map<ID, Character>) {
  const chars = ids.map((id) => byId.get(id)!).filter(Boolean)
  return sortSiblings(chars).map((c) => c.id)
}

export const TREE_NODE_W = NODE_W
export const TREE_NODE_H = NODE_H
export const TREE_UNION_SIZE = UNION_SIZE
export const TREE_GAP_W = GAP_W
export const TREE_GAP_H = GAP_H
export const TREE_ROW_GAP = ROW_GAP
export const TREE_COL_GAP = COL_GAP

type Spot = { x: number; y: number }

/**
 * The dot between two partners. Normally half way; when another card sits there
 * it slides along the line, or into the gap beside the far partner of someone
 * married twice or more.
 */
export function unionPoint(a: Spot, b: Spot, others: Spot[], bIsOuter = true): Spot {
  const [left, right] = a.x <= b.x ? [a, b] : [b, a]
  const from = { x: left.x + NODE_W, y: left.y + NODE_H / 2 }
  const to = { x: right.x, y: right.y + NODE_H / 2 }
  const along = (t: number) => ({ x: from.x + (to.x - from.x) * t, y: from.y + (to.y - from.y) * t })
  const covered = (p: Spot) => others.some((o) => (
    p.x > o.x - UNION_SIZE && p.x < o.x + NODE_W + UNION_SIZE
      && p.y > o.y - UNION_SIZE && p.y < o.y + NODE_H + UNION_SIZE
  ))
  let at = along(0.5)
  if (covered(at)) {
    const outer = bIsOuter ? b : a
    const beside = {
      x: outer === right ? right.x - COUPLE_GAP / 2 : left.x + NODE_W + COUPLE_GAP / 2,
      y: outer.y + NODE_H / 2,
    }
    at = [beside, ...[0.3, 0.7, 0.15, 0.85].map(along)].find((p) => !covered(p)) ?? at
  }
  return { x: at.x - UNION_SIZE / 2, y: at.y - UNION_SIZE / 2 }
}

export function placeUnions(positions: Map<ID, Spot>, unions: TreeUnion[], people: Set<ID>) {
  const count = new Map<ID, number>()
  for (const u of unions) {
    count.set(u.a, (count.get(u.a) ?? 0) + 1)
    count.set(u.b, (count.get(u.b) ?? 0) + 1)
  }
  const cards = [...people].map((id) => [id, positions.get(id)!] as const)
  for (const u of unions) {
    const others = cards.filter(([id]) => id !== u.a && id !== u.b).map(([, p]) => p)
    positions.set(u.id, unionPoint(
      positions.get(u.a)!,
      positions.get(u.b)!,
      others,
      (count.get(u.b) ?? 0) <= (count.get(u.a) ?? 0),
    ))
  }
}

/** Half way along an unknown-generations link. */
export function gapPoint(ancestor: Spot, descendant: Spot): Spot {
  return {
    x: (ancestor.x + descendant.x) / 2 + NODE_W / 2 - GAP_W / 2,
    y: (ancestor.y + NODE_H + descendant.y) / 2 - GAP_H / 2,
  }
}

function placePeople(positions: Map<ID, Spot>, input: {
  ids: ID[]
  gens: Map<ID, number>
  byId: Map<ID, Character>
  unions: TreeUnion[]
  parentEdges: TreeLink[]
  gapSpans: { source: ID; target: ID; relationId: ID }[]
  beside: [ID, ID][]
  anchorId?: ID
}) {
  const { byId, unions, gapSpans, anchorId } = input
  const parentsOf = new Map<ID, ID[]>()
  for (const e of input.parentEdges) {
    const list = parentsOf.get(e.target) ?? []
    if (!list.includes(e.source)) list.push(e.source)
    parentsOf.set(e.target, list)
  }

  const families = new Map<string, LayoutFamily>()
  const placedKids = new Set<ID>()
  for (const [kid, parents] of parentsOf) {
    const union = unions.find((u) => u.a !== u.b && parents.includes(u.a) && parents.includes(u.b))
    const pair = union ? [union.a, union.b] : [parents[0]]
    const key = [...pair].sort().join('|')
    if (!families.has(key)) families.set(key, { parents: pair, kids: [] })
    families.get(key)!.kids.push(kid)
    placedKids.add(kid)
  }
  for (const f of families.values()) f.kids = sortKidIds(f.kids, byId)

  // An unknown-generations link holds a column open through the rows it spans.
  const gens = new Map(input.gens)
  const ids = [...input.ids]
  const widths = new Map<ID, number>()
  const waypoints: LayoutFamily[] = []
  for (const g of gapSpans) {
    const top = gens.get(g.source)!
    const between = gens.get(g.target)! - top - 1
    let prev = g.source
    for (let i = 0; i < between; i++) {
      const id = i === Math.floor((between - 1) / 2) ? `gap:${g.relationId}` : `gap:${g.relationId}:${i}`
      ids.push(id)
      gens.set(id, top + 1 + i)
      widths.set(id, id === `gap:${g.relationId}` ? GAP_W : 1)
      waypoints.push({ parents: [prev], kids: [id] })
      prev = id
    }
    if (prev !== g.source && !placedKids.has(g.target)) {
      placedKids.add(g.target)
      waypoints.push({ parents: [prev], kids: [g.target] })
    }
  }

  const centres = layoutFamily({
    ids,
    gen: gens,
    widthOf: (id) => widths.get(id) ?? NODE_W,
    couples: unions.map((u) => [u.a, u.b]),
    families: [...families.values(), ...waypoints],
    beside: input.beside,
    gap: COL_GAP,
    coupleGap: COUPLE_GAP,
  })

  // Measure from the first root, so the chart does not slide when people are added.
  const anchor = anchorId ?? input.ids[0]
  const zeroX = Math.round(centres.get(anchor)! - NODE_W / 2)
  const zeroRow = gens.get(anchor) ?? 0
  const step = NODE_H + ROW_GAP
  for (const id of input.ids) {
    positions.set(id, {
      x: Math.round(centres.get(id)! - NODE_W / 2) - zeroX,
      y: ((gens.get(id) ?? 0) - zeroRow) * step,
    })
  }
  for (const g of gapSpans) {
    const id = `gap:${g.relationId}`
    const at = gapPoint(positions.get(g.source)!, positions.get(g.target)!)
    const held = centres.get(id)
    if (held != null) at.x = Math.round(held - GAP_W / 2) - zeroX
    positions.set(id, at)
  }
}

/** Exported for the verification script. */
export function computeGenerations(
  memberIds: ID[],
  parentEdges: TreeLink[],
  sameGenEdges: TreeLink[],
  seedIds: ID[],
  gapSpans: { source: ID; target: ID; emptyRows: number }[] = [],
) {
  const gen = new Map<ID, number>()
  for (const id of seedIds) gen.set(id, 0)

  const cap = Math.max(16, memberIds.length * 6)
  for (let i = 0; i < cap; i++) {
    let changed = false

    for (const e of parentEdges) {
      const gp = gen.get(e.source)
      const gc = gen.get(e.target)
      if (gp != null) {
        const want = gp + 1
        if (gc == null || gc < want) {
          gen.set(e.target, want)
          changed = true
        }
      }
      if (gc != null) {
        const want = gc - 1
        if (gp == null) {
          gen.set(e.source, want)
          changed = true
        }
      }
    }

    for (const e of gapSpans) {
      const gp = gen.get(e.source)
      const gc = gen.get(e.target)
      if (gp != null) {
        const want = gp + e.emptyRows + 1
        if (gc == null || gc < want) {
          gen.set(e.target, want)
          changed = true
        }
      }
      if (gc != null) {
        const want = gc - e.emptyRows - 1
        if (gp == null) {
          gen.set(e.source, want)
          changed = true
        }
      }
    }

    for (const e of sameGenEdges) {
      const ga = gen.get(e.source)
      const gb = gen.get(e.target)
      if (ga != null && gb == null) {
        gen.set(e.target, ga)
        changed = true
      } else if (gb != null && ga == null) {
        gen.set(e.source, gb)
        changed = true
      } else if (ga != null && gb != null && ga !== gb) {
        const m = Math.max(ga, gb)
        if (ga !== m) { gen.set(e.source, m); changed = true }
        if (gb !== m) { gen.set(e.target, m); changed = true }
      }
    }

    if (!changed) break
  }

  for (const id of memberIds) {
    if (!gen.has(id)) gen.set(id, 0)
  }

  let min = Infinity
  for (const v of gen.values()) min = Math.min(min, v)
  if (Number.isFinite(min) && min !== 0) {
    for (const [id, v] of gen) gen.set(id, v - min)
  }
  return gen
}

function detectCycle(edges: TreeLink[]) {
  const kids = new Map<ID, ID[]>()
  for (const e of edges) {
    if (!kids.has(e.source)) kids.set(e.source, [])
    kids.get(e.source)!.push(e.target)
  }
  const state = new Map<ID, 0 | 1 | 2>()
  const visit = (id: ID): boolean => {
    const s = state.get(id) ?? 0
    if (s === 1) return true
    if (s === 2) return false
    state.set(id, 1)
    for (const k of kids.get(id) ?? []) {
      if (visit(k)) return true
    }
    state.set(id, 2)
    return false
  }
  for (const e of edges) {
    if (visit(e.source)) return true
    if (visit(e.target)) return true
  }
  return false
}

function acyclicParentEdges(edges: TreeLink[]) {
  const kept: TreeLink[] = []
  const kids = new Map<ID, ID[]>()
  const reaches = (from: ID, to: ID, seen = new Set<ID>()): boolean => {
    if (from === to) return true
    if (seen.has(from)) return false
    seen.add(from)
    for (const k of kids.get(from) ?? []) {
      if (reaches(k, to, seen)) return true
    }
    return false
  }
  for (const e of edges) {
    if (reaches(e.target, e.source)) continue
    kept.push(e)
    if (!kids.has(e.source)) kids.set(e.source, [])
    kids.get(e.source)!.push(e.target)
  }
  return kept
}

export type DeleteLinePlan = {
  relationIds: ID[]
  nextRootIds: ID[]
  leavingIds: ID[]
}

export type LineDeleteChoice = {
  relationIds: ID[]
  label: string
}

function nameOf(id: ID, byId: Map<ID, Character>) {
  return byId.get(id)?.name ?? 'Unknown'
}

export function treeLinkById(graph: BuiltTree, linkId: ID): TreeLink | undefined {
  return graph.links.find((l) => l.id === linkId)
}

export function coupleHalves(graph: BuiltTree, link: TreeLink): TreeLink[] {
  if (link.type !== 'spouse' && link.type !== 'partner') return [link]
  const ids = new Set(link.relationIds)
  return graph.links.filter(
    (l) => (l.type === 'spouse' || l.type === 'partner')
      && l.relationIds.some((id) => ids.has(id)),
  )
}

export function lineMenuTitle(
  link: TreeLink,
  relations: Relation[],
  byId: Map<ID, Character>,
): string {
  const rels = relations.filter((r) => link.relationIds.includes(r.id))
  if (link.type === 'spouse' || link.type === 'partner') {
    const r = rels[0]
    if (!r) return 'Couple line'
    const a = nameOf(r.fromId, byId)
    const b = nameOf(r.toId, byId)
    return link.type === 'spouse' ? `${a} is married to ${b}` : `${a} is a partner of ${b}`
  }
  if (link.id.includes('->')) {
    const child = nameOf(link.target, byId)
    const parents = rels.map((r) => nameOf(r.fromId, byId))
    const adopted = rels.length > 0 && rels.every((r) => r.type === 'adopted')
    if (parents.length >= 2) {
      return adopted
        ? `${parents[0]} and ${parents[1]} are the adoptive parents of ${child}`
        : `${parents[0]} and ${parents[1]} are the parents of ${child}`
    }
    if (parents.length === 1) {
      return adopted
        ? `${parents[0]} is the adoptive parent of ${child}`
        : `${parents[0]} is the parent of ${child}`
    }
  }
  const r = rels[0]
  if (!r) return 'Family line'
  const from = nameOf(r.fromId, byId)
  const to = nameOf(r.toId, byId)
  if (r.type === 'parent') return `${from} is the parent of ${to}`
  if (r.type === 'adopted') return `${from} is the adoptive parent of ${to}`
  if (r.type === 'sibling') return `${from} is a sibling of ${to}`
  if (r.type === 'cousin') return `${from} is a cousin of ${to}`
  if (r.type === 'descendant') return `${from} is an ancestor of ${to}`
  if (r.type === 'rival') return `${from} is a rival of ${to}`
  if (r.type === 'incarnation') return `${to} is the reincarnation of ${from}`
  return `${from} is linked to ${to}`
}

export function lineDeleteChoices(
  link: TreeLink,
  relations: Relation[],
  byId: Map<ID, Character>,
): LineDeleteChoice[] {
  if (link.id.includes('->') && link.relationIds.length >= 2) {
    const rels = link.relationIds
      .map((id) => relations.find((r) => r.id === id))
      .filter((r): r is Relation => !!r)
    const choices: LineDeleteChoice[] = rels.map((r) => ({
      relationIds: [r.id],
      label: `Delete line from ${nameOf(r.fromId, byId)}`,
    }))
    choices.push({ relationIds: [...link.relationIds], label: 'Delete both' })
    return choices
  }
  return [{ relationIds: [...link.relationIds], label: 'Delete line' }]
}

export function lineDeleteKeyAction(choiceCount: number): 'delete' | 'choose' {
  return choiceCount > 1 ? 'choose' : 'delete'
}

export function otherChartsShowingRelations(
  relationIds: ID[],
  relations: Relation[],
  byId: Map<ID, Character>,
  otherTrees: { id: ID; rootIds: ID[] }[],
): number {
  const rels = relations.filter((r) => relationIds.includes(r.id))
  if (rels.length === 0) return 0
  let n = 0
  for (const t of otherTrees) {
    const members = new Set(
      buildFamilyGraph(t.rootIds, relations, byId).members.map((m) => m.id),
    )
    if (rels.some((r) => members.has(r.fromId) && members.has(r.toId))) n++
  }
  return n
}

function connectedParts(ids: ID[], relations: Relation[]): ID[][] {
  const set = new Set(ids)
  const adj = new Map<ID, ID[]>()
  const add = (a: ID, b: ID) => {
    if (!adj.has(a)) adj.set(a, [])
    adj.get(a)!.push(b)
  }
  for (const r of relations) {
    if (!FAMILY_TYPES.includes(r.type)) continue
    if (!set.has(r.fromId) || !set.has(r.toId)) continue
    add(r.fromId, r.toId)
    add(r.toId, r.fromId)
  }
  const seen = new Set<ID>()
  const parts: ID[][] = []
  for (const id of ids) {
    if (seen.has(id)) continue
    const part: ID[] = []
    const q = [id]
    seen.add(id)
    while (q.length) {
      const cur = q.shift()!
      part.push(cur)
      for (const n of adj.get(cur) ?? []) {
        if (seen.has(n)) continue
        seen.add(n)
        q.push(n)
      }
    }
    parts.push(part)
  }
  return parts
}

function topmostOfPart(part: ID[], relations: Relation[], previousRootIds: ID[]): ID {
  const set = new Set(part)
  const hasParent = new Set<ID>()
  for (const r of relations) {
    if (r.type !== 'parent' && r.type !== 'adopted' && r.type !== 'descendant') continue
    if (set.has(r.fromId) && set.has(r.toId)) hasParent.add(r.toId)
  }
  const tops = part.filter((id) => !hasParent.has(id))
  const pool = tops.length ? tops : part
  const prev = pool.find((id) => previousRootIds.includes(id))
  if (prev) return prev
  return [...pool].sort()[0]
}

export function planDeleteLine(
  relationIds: ID[],
  rootIds: ID[],
  relations: Relation[],
  byId: Map<ID, Character>,
): DeleteLinePlan {
  const before = buildFamilyGraph(rootIds, relations, byId).members.map((m) => m.id)
  const remove = new Set(relationIds)
  const remaining = relations.filter((r) => !remove.has(r.id))
  const after = new Set(
    buildFamilyGraph(rootIds, remaining, byId).members.map((m) => m.id),
  )
  const leavingIds = before.filter((id) => !after.has(id))
  const nextRootIds = [...rootIds]
  if (leavingIds.length > 0) {
    for (const part of connectedParts(leavingIds, remaining)) {
      const root = topmostOfPart(part, remaining, rootIds)
      if (!nextRootIds.includes(root)) nextRootIds.push(root)
    }
  }
  return { relationIds: [...relationIds], nextRootIds, leavingIds }
}

export type ConnectChoice =
  | 'married' | 'partner' | 'parent' | 'child'
  | 'adoptive_parent' | 'adopted_child' | 'sibling' | 'cousin'
  | 'ancestor' | 'descendant' | 'reincarnation_of' | 'past_life_of' | 'rival' | 'other'

export const CONNECT_CHOICES: { id: ConnectChoice; label: string }[] = [
  { id: 'married', label: 'Married to' },
  { id: 'partner', label: 'Partner of' },
  { id: 'parent', label: 'Parent of' },
  { id: 'child', label: 'Child of' },
  { id: 'adoptive_parent', label: 'Adoptive parent of' },
  { id: 'adopted_child', label: 'Adopted child of' },
  { id: 'sibling', label: 'Sibling of' },
  { id: 'cousin', label: 'Cousin of' },
  { id: 'ancestor', label: 'Ancestor of' },
  { id: 'descendant', label: 'Descendant of' },
  { id: 'reincarnation_of', label: 'Reincarnation of' },
  { id: 'past_life_of', label: 'Past life of' },
  { id: 'rival', label: 'Rival of' },
  { id: 'other', label: 'Other' },
]

export function connectChoiceRelation(
  selfId: ID,
  otherId: ID,
  choice: ConnectChoice,
): { fromId: ID; toId: ID; type: RelationType } {
  switch (choice) {
    case 'married': return { fromId: selfId, toId: otherId, type: 'spouse' }
    case 'partner': return { fromId: selfId, toId: otherId, type: 'partner' }
    case 'parent': return { fromId: selfId, toId: otherId, type: 'parent' }
    case 'child': return { fromId: otherId, toId: selfId, type: 'parent' }
    case 'adoptive_parent': return { fromId: selfId, toId: otherId, type: 'adopted' }
    case 'adopted_child': return { fromId: otherId, toId: selfId, type: 'adopted' }
    case 'sibling': return { fromId: selfId, toId: otherId, type: 'sibling' }
    case 'cousin': return { fromId: selfId, toId: otherId, type: 'cousin' }
    case 'ancestor': return { fromId: selfId, toId: otherId, type: 'descendant' }
    case 'descendant': return { fromId: otherId, toId: selfId, type: 'descendant' }
    case 'reincarnation_of': return { fromId: otherId, toId: selfId, type: 'incarnation' }
    case 'past_life_of': return { fromId: selfId, toId: otherId, type: 'incarnation' }
    case 'rival': return { fromId: selfId, toId: otherId, type: 'rival' }
    case 'other': return { fromId: selfId, toId: otherId, type: 'other' }
  }
}

export function connectBannerText(name: string, choice: ConnectChoice): string {
  switch (choice) {
    case 'married': return `Click who ${name} is married to. Esc to cancel.`
    case 'partner': return `Click who ${name} is a partner of. Esc to cancel.`
    case 'parent': return `Click who ${name} is the parent of. Esc to cancel.`
    case 'child': return `Click who ${name} is a child of. Esc to cancel.`
    case 'adoptive_parent': return `Click who ${name} is the adoptive parent of. Esc to cancel.`
    case 'adopted_child': return `Click who ${name} is an adopted child of. Esc to cancel.`
    case 'sibling': return `Click who ${name} is a sibling of. Esc to cancel.`
    case 'cousin': return `Click who ${name} is a cousin of. Esc to cancel.`
    case 'ancestor': return `Click who ${name} is an ancestor of. Esc to cancel.`
    case 'descendant': return `Click who ${name} is a descendant of. Esc to cancel.`
    case 'reincarnation_of': return `Click who ${name} is the reincarnation of. Esc to cancel.`
    case 'past_life_of': return `Click who ${name} is a past life of. Esc to cancel.`
    case 'rival': return `Click who ${name} is a rival of. Esc to cancel.`
    case 'other': return `Click who ${name} is linked to. Esc to cancel.`
  }
}

export function hasLineagePath(fromId: ID, toId: ID, relations: Relation[]): boolean {
  const kids = new Map<ID, ID[]>()
  for (const r of relations) {
    if (r.type !== 'parent' && r.type !== 'adopted' && r.type !== 'descendant') continue
    if (!kids.has(r.fromId)) kids.set(r.fromId, [])
    kids.get(r.fromId)!.push(r.toId)
  }
  const seen = new Set<ID>()
  const q = [fromId]
  while (q.length) {
    const id = q.shift()!
    if (id === toId) return true
    if (seen.has(id)) continue
    seen.add(id)
    for (const k of kids.get(id) ?? []) q.push(k)
  }
  return false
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

export function refuseConnect(
  selfId: ID,
  otherId: ID,
  choice: ConnectChoice,
  relations: Relation[],
  isDuplicate: (existing: Relation[], fromId: ID, toId: ID, type: RelationType) => boolean,
): string | null {
  if (selfId === otherId) return 'A person cannot be linked to themselves.'
  const mapped = connectChoiceRelation(selfId, otherId, choice)
  if (isDuplicate(relations, mapped.fromId, mapped.toId, mapped.type)) {
    return 'That bond is already recorded.'
  }
  if (
    (mapped.type === 'parent' || mapped.type === 'adopted' || mapped.type === 'descendant')
    && hasLineagePath(mapped.toId, mapped.fromId, relations)
  ) {
    return 'That would make a parent loop.'
  }
  if (mapped.type === 'incarnation' && hasIncarnationPath(mapped.toId, mapped.fromId, relations)) {
    return INCARNATION_LOOP
  }
  return null
}
