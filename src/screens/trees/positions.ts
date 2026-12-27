/** Places chosen by hand, laid over the automatic chart. */
import type { ID } from '../../db/schema'
import {
  gapPoint, placeUnions, TREE_COL_GAP, TREE_NODE_H, TREE_NODE_W, TREE_ROW_GAP,
  TREE_GAP_W, TREE_UNION_SIZE, type BuiltTree,
} from './layout'

export type Spot = { x: number; y: number }
export type SavedSpots = Record<ID, Spot>

/** Room kept around a hand-placed card when others have to step aside. */
const CLEAR = 12
const SNAP_ROW = 14
const SNAP_COLUMN = 8

function collides(a: Spot, b: Spot) {
  return Math.abs(a.x - b.x) < TREE_NODE_W + CLEAR && Math.abs(a.y - b.y) < TREE_NODE_H + CLEAR
}

/** Re-derive the dots, the gap boxes and which half of a couple line is which. */
function follow(graph: BuiltTree, positions: Map<ID, Spot>, moved: Set<ID>): BuiltTree {
  const people = new Set(graph.members.map((m) => m.id))
  placeUnions(positions, graph.unions, people)
  for (const gap of graph.gaps) {
    if (!moved.has(gap.ancestorId) && !moved.has(gap.descendantId)) continue
    positions.set(gap.id, gapPoint(positions.get(gap.ancestorId)!, positions.get(gap.descendantId)!))
  }
  const couples = new Map(graph.unions.map((u) => [u.id, u]))
  const links = graph.links.map((link) => {
    const half = link.id.slice(-2)
    const u = half === ':L' || half === ':R' ? couples.get(link.id.slice(0, -2)) : undefined
    if (!u) return link
    const [left, right] = positions.get(u.a)!.x <= positions.get(u.b)!.x ? [u.a, u.b] : [u.b, u.a]
    return half === ':L' ? { ...link, source: left } : { ...link, target: right }
  })
  return { ...graph, positions, links }
}

/**
 * Saved people go where they were put. Everyone else keeps the automatic place,
 * unless a saved card now sits there, in which case they step along the row.
 */
export function applyPositions(graph: BuiltTree, saved: SavedSpots | undefined): BuiltTree {
  const moved = new Set(graph.members
    .map((m) => m.id)
    .filter((id) => Number.isFinite(saved?.[id]?.x) && Number.isFinite(saved?.[id]?.y)))
  if (!moved.size) return graph

  const positions = new Map(graph.positions)
  for (const id of moved) positions.set(id, { x: saved![id].x, y: saved![id].y })

  const taken: Spot[] = [...moved].map((id) => positions.get(id)!)
  const waiting: ID[] = []
  for (const { id } of graph.members) {
    if (moved.has(id)) continue
    const at = positions.get(id)!
    if (taken.some((t) => collides(at, t))) waiting.push(id)
  }
  for (const { id } of graph.members) {
    if (!moved.has(id) && !waiting.includes(id)) taken.push(positions.get(id)!)
  }
  for (const id of waiting) {
    const at = positions.get(id)!
    const step = TREE_NODE_W + TREE_COL_GAP
    const free = taken
      .flatMap((t) => [t.x - step, t.x + step])
      .filter((x) => !taken.some((t) => collides({ x, y: at.y }, t)))
      .sort((a, b) => Math.abs(a - at.x) - Math.abs(b - at.x) || a - b)
    const next = { x: free[0] ?? at.x, y: at.y }
    positions.set(id, next)
    taken.push(next)
    moved.add(id)
  }
  return follow(graph, positions, moved)
}

/** One card moved, nothing else rearranged: what is shown while dragging. */
export function moveCard(graph: BuiltTree, id: ID, to: Spot): BuiltTree {
  const positions = new Map(graph.positions)
  positions.set(id, to)
  return follow(graph, positions, new Set([id]))
}

/** Settle lightly on a generation row and in line with a nearby centre. */
export function snapSpot(graph: BuiltTree, id: ID, at: Spot): Spot {
  const step = TREE_NODE_H + TREE_ROW_GAP
  const row = Math.round(at.y / step) * step
  const centre = at.x + TREE_NODE_W / 2
  const widths = new Map<ID, number>([
    ...graph.members.map((m) => [m.id, TREE_NODE_W] as const),
    ...graph.unions.map((u) => [u.id, TREE_UNION_SIZE] as const),
    ...graph.gaps.map((g) => [g.id, TREE_GAP_W] as const),
  ])
  let x = at.x
  let y = Math.abs(at.y - row) <= SNAP_ROW ? row : at.y
  let bestX = SNAP_COLUMN + 1
  let bestY = SNAP_COLUMN + 1
  for (const [other, width] of widths) {
    if (other === id) continue
    const p = graph.positions.get(other)
    if (!p) continue
    const dx = p.x + width / 2 - centre
    if (Math.abs(dx) < bestX) {
      bestX = Math.abs(dx)
      x = at.x + dx
    }
    if (width === TREE_NODE_W && y === at.y && Math.abs(p.y - at.y) < bestY) {
      bestY = Math.abs(p.y - at.y)
      y = p.y
    }
  }
  return { x: Math.round(x), y: Math.round(y) }
}

/**
 * The automatic chart is measured from its first root. When that changes, shift
 * the saved places by the same amount so they stay among their relatives.
 */
export function rebasePositions(
  saved: SavedSpots | undefined,
  auto: BuiltTree,
  nextRootIds: ID[],
): SavedSpots | undefined {
  const origin = nextRootIds.map((id) => auto.positions.get(id)).find((p) => p)
  if (!saved || !origin) return saved
  return Object.fromEntries(Object.entries(saved)
    .map(([id, p]) => [id, { x: p.x - origin.x, y: p.y - origin.y }]))
}
