import dagre from 'dagre'
import type { Character, ID, Relation, RelationType } from '../../db/schema'

const NODE_W = 150
const NODE_H = 72
const ROW_GAP = 70
const COL_GAP = 40
const HIERARCHY: RelationType[] = ['parent', 'adopted']
const SAME_GEN: RelationType[] = ['spouse', 'partner', 'sibling']
const BESIDE: RelationType[] = ['spouse', 'partner']

export type TreeMember = {
  id: ID
  character: Character
}

export type TreeLink = {
  id: ID
  source: ID
  target: ID
  type: RelationType
  label?: string
}

export type BuiltTree = {
  members: TreeMember[]
  links: TreeLink[]
  positions: Map<ID, { x: number; y: number }>
  hasCycle: boolean
}

/** Collect members reachable from roots via family relations; layout with dagre. */
export function buildFamilyGraph(
  rootIds: ID[],
  relations: Relation[],
  byId: Map<ID, Character>,
): BuiltTree {
  const familyTypes: RelationType[] = ['parent', 'adopted', 'spouse', 'partner', 'sibling']
  const relevant = relations.filter(
    (r) => familyTypes.includes(r.type) && byId.has(r.fromId) && byId.has(r.toId),
  )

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
  const links: TreeLink[] = relevant
    .filter((r) => keep.has(r.fromId) && keep.has(r.toId))
    .map((r) => ({
      id: r.id,
      source: r.fromId,
      target: r.toId,
      type: r.type,
      label: r.label,
    }))

  const parentEdges = links.filter((l) => HIERARCHY.includes(l.type))
  const hasCycle = detectCycle(parentEdges)
  const positions = new Map<ID, { x: number; y: number }>()
  if (!members.length) return { members, links, positions, hasCycle }

  const gens = computeGenerations(
    [...keep],
    parentEdges,
    links.filter((l) => SAME_GEN.includes(l.type)),
    rootIds.filter((id) => keep.has(id)),
  )

  const ranked = hasCycle ? acyclicParentEdges(parentEdges) : parentEdges
  const xById = dagreXOrder([...keep], ranked)

  // y from generation; x from dagre
  for (const id of keep) {
    const gen = gens.get(id) ?? 0
    const x = xById.get(id) ?? 0
    positions.set(id, { x, y: gen * (NODE_H + ROW_GAP) })
  }

  // spouses/partners beside each other
  for (const e of links) {
    if (!BESIDE.includes(e.type)) continue
    const a = positions.get(e.source)
    const b = positions.get(e.target)
    if (!a || !b) continue
    // keep left-er as anchor; place the other to the right
    if (a.x <= b.x) b.x = a.x + NODE_W + COL_GAP
    else a.x = b.x + NODE_W + COL_GAP
  }

  separateOverlaps(positions, gens)
  return { members, links, positions, hasCycle }
}

export const TREE_NODE_W = NODE_W
export const TREE_NODE_H = NODE_H

/** Exported for the verification script. */
export function computeGenerations(
  memberIds: ID[],
  parentEdges: TreeLink[],
  sameGenEdges: TreeLink[],
  seedIds: ID[],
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
        if (gp == null || gp > want) {
          // only raise parent constraint softly when unset or too low relative to child
          if (gp == null) {
            gen.set(e.source, want)
            changed = true
          } else if (gp > want) {
            // cycle / conflict: leave; child rule already pushed
          }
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

function dagreXOrder(ids: ID[], parentEdges: TreeLink[]) {
  const g = new dagre.graphlib.Graph({ multigraph: true })
  g.setGraph({ rankdir: 'TB', nodesep: COL_GAP, ranksep: ROW_GAP, marginx: 20, marginy: 20 })
  g.setDefaultEdgeLabel(() => ({}))
  for (const id of ids) g.setNode(id, { width: NODE_W, height: NODE_H })
  for (const e of parentEdges) {
    if (g.node(e.source) && g.node(e.target)) g.setEdge(e.source, e.target, {}, e.id)
  }

  const xById = new Map<ID, number>()
  try {
    dagre.layout(g)
    for (const id of ids) {
      const n = g.node(id)
      if (n) xById.set(id, n.x - NODE_W / 2)
    }
  } catch {
    ids.forEach((id, i) => xById.set(id, i * (NODE_W + COL_GAP)))
  }
  return xById
}

function separateOverlaps(positions: Map<ID, { x: number; y: number }>, gens: Map<ID, number>) {
  const byRow = new Map<number, ID[]>()
  for (const id of positions.keys()) {
    const row = gens.get(id) ?? 0
    if (!byRow.has(row)) byRow.set(row, [])
    byRow.get(row)!.push(id)
  }
  for (const ids of byRow.values()) {
    ids.sort((a, b) => (positions.get(a)!.x - positions.get(b)!.x) || a.localeCompare(b))
    for (let i = 1; i < ids.length; i++) {
      const prev = positions.get(ids[i - 1])!
      const cur = positions.get(ids[i])!
      const minX = prev.x + NODE_W + COL_GAP
      if (cur.x < minX) cur.x = minX
    }
  }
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
