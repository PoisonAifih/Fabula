import type { ID } from '../../db/schema'
import { TREE_NODE_H } from './layout'

export type Obstacle = { id: ID; x: number; y: number; w: number; h: number }

export function facingSideHandles(
  sx: number, sy: number, tx: number, ty: number,
): { sourceHandle: string; targetHandle: string } {
  if (Math.abs(sy - ty) >= TREE_NODE_H / 2) {
    if (sy < ty) return { sourceHandle: 'bottom', targetHandle: 'top' }
    return { sourceHandle: 'top-out', targetHandle: 'bottom-in' }
  }
  if (sx <= tx) return { sourceHandle: 'right', targetHandle: 'left' }
  return { sourceHandle: 'left-out', targetHandle: 'right-in' }
}

export function segmentHitsBox(
  x1: number, y1: number, x2: number, y2: number,
  box: Obstacle, pad = 8,
) {
  const left = box.x - pad
  const right = box.x + box.w + pad
  const top = box.y - pad
  const bottom = box.y + box.h + pad
  const dx = x2 - x1
  const dy = y2 - y1
  let t0 = 0
  let t1 = 1
  const clip = (p: number, q: number) => {
    if (p === 0) return q >= 0
    const r = q / p
    if (p < 0) {
      if (r > t1) return false
      if (r > t0) t0 = r
    } else {
      if (r < t0) return false
      if (r < t1) t1 = r
    }
    return true
  }
  return clip(-dx, x1 - left) && clip(dx, right - x1) && clip(-dy, y1 - top) && clip(dy, bottom - y1) && t0 < t1
}

export function curveHitsDrawn(
  sourceX: number, sourceY: number, cx: number, cy: number, targetX: number, targetY: number,
  blockers: Obstacle[],
) {
  let px = sourceX
  let py = sourceY
  for (let i = 1; i <= 32; i++) {
    const t = i / 32
    const u = 1 - t
    const x = u * u * sourceX + 2 * u * t * cx + t * t * targetX
    const y = u * u * sourceY + 2 * u * t * cy + t * t * targetY
    if (blockers.some((b) => segmentHitsBox(px, py, x, y, b))) return true
    px = x
    py = y
  }
  return false
}

export function parseQuadratic(d: string): {
  sx: number; sy: number; cx: number; cy: number; tx: number; ty: number
} | null {
  const m = d.match(/M\s*([-\d.]+)[ ,]+([-\d.]+)\s*Q\s*([-\d.]+)[ ,]+([-\d.]+)\s*([-\d.]+)[ ,]+([-\d.]+)/)
  if (!m) return null
  return { sx: +m[1], sy: +m[2], cx: +m[3], cy: +m[4], tx: +m[5], ty: +m[6] }
}

export function drawnPathHitsCards(d: string, blockers: Obstacle[]): boolean {
  const q = parseQuadratic(d)
  if (q) return curveHitsDrawn(q.sx, q.sy, q.cx, q.cy, q.tx, q.ty, blockers)
  const nums = [...d.matchAll(/-?\d*\.?\d+/g)].map((x) => +x[0])
  for (let i = 0; i + 3 < nums.length; i += 2) {
    const x1 = nums[i]
    const y1 = nums[i + 1]
    const x2 = nums[i + 2]
    const y2 = nums[i + 3]
    if (blockers.some((b) => segmentHitsBox(x1, y1, x2, y2, b))) return true
  }
  return false
}

export function avoidPath(
  sourceX: number, sourceY: number, targetX: number, targetY: number,
  obstacles: Obstacle[], sourceId?: ID, targetId?: ID,
) {
  const blockers = obstacles.filter((o) => o.id !== sourceId && o.id !== targetId)
  const hits = (x1: number, y1: number, x2: number, y2: number) =>
    blockers.some((b) => segmentHitsBox(x1, y1, x2, y2, b))
  if (!hits(sourceX, sourceY, targetX, targetY)) {
    return `M ${sourceX} ${sourceY} L ${targetX} ${targetY}`
  }
  const mx = (sourceX + targetX) / 2
  const my = (sourceY + targetY) / 2
  const dx = targetX - sourceX
  const dy = targetY - sourceY
  const len = Math.hypot(dx, dy) || 1
  const nx = -dy / len
  const ny = dx / len
  for (const dist of [48, 80, 120, 170, 230]) {
    for (const sign of [-1, 1]) {
      const cx = mx + nx * dist * sign
      const cy = my + ny * dist * sign
      if (!curveHitsDrawn(sourceX, sourceY, cx, cy, targetX, targetY, blockers)) {
        return `M ${sourceX} ${sourceY} Q ${cx} ${cy} ${targetX} ${targetY}`
      }
    }
  }
  // Only the cards between the two ends can be in the way.
  const between = blockers.filter((b) => b.x < Math.max(sourceX, targetX) && b.x + b.w > Math.min(sourceX, targetX))
  const top = Math.min(sourceY, targetY, ...between.map((b) => b.y)) - 18
  const bottom = Math.max(sourceY, targetY, ...between.map((b) => b.y + b.h)) + 18
  const above = `M ${sourceX} ${sourceY} L ${sourceX} ${top} L ${targetX} ${top} L ${targetX} ${targetY}`
  if (!hits(sourceX, sourceY, sourceX, top) && !hits(sourceX, top, targetX, top) && !hits(targetX, top, targetX, targetY)) {
    return above
  }
  return `M ${sourceX} ${sourceY} L ${sourceX} ${bottom} L ${targetX} ${bottom} L ${targetX} ${targetY}`
}

const BRACKET_RISE = 14
const BRACKET_LANE = 8
/** How far in from a card's middle the bracket starts, clear of the parent arrow. */
const BRACKET_INSET = 28
const CORNER = 6

export type LinePath = { d: string; labelX: number; labelY: number }

type Point = [number, number]

/** A path of straight runs with softened corners. */
function rounded(points: Point[]) {
  const toward = ([x, y]: Point, [px, py]: Point): Point => {
    const length = Math.hypot(px - x, py - y)
    const t = length ? Math.min(CORNER, length / 2) / length : 0
    return [x + (px - x) * t, y + (py - y) * t]
  }
  const d = [`M ${points[0].join(' ')}`]
  for (let i = 1; i < points.length - 1; i++) {
    d.push(`L ${toward(points[i], points[i - 1]).join(' ')}`)
    d.push(`Q ${points[i].join(' ')} ${toward(points[i], points[i + 1]).join(' ')}`)
  }
  d.push(`L ${points[points.length - 1].join(' ')}`)
  return d.join(' ')
}

/**
 * The corners of a sibling line: straight between neighbours, otherwise a low
 * bracket over the two cards that rises only as far as the cards between them
 * make it. Runs from the left card to the right one.
 */
function bracketPoints(a: Obstacle, b: Obstacle, others: Obstacle[], lane: number): Point[] {
  const [left, right] = a.x <= b.x ? [a, b] : [b, a]
  const blockers = others.filter((o) => o.id !== a.id && o.id !== b.id)

  const from = left.x + left.w
  const to = right.x
  const midY = left.y + left.h / 2
  if (Math.abs(left.y - right.y) < 4 && to > from
    && !blockers.some((o) => segmentHitsBox(from, midY, to, midY, o, 1))) {
    return [[from, midY], [to, right.y + right.h / 2]]
  }

  const x1 = left.x + left.w / 2 + BRACKET_INSET
  const x2 = right.x + right.w / 2 - BRACKET_INSET
  const rise = BRACKET_RISE + (lane % 3) * BRACKET_LANE

  /** `side` is -1 for a bracket above the cards and 1 for one below. */
  const route = (side: -1 | 1) => {
    const edge = (o: Obstacle) => (side < 0 ? o.y : o.y + o.h)
    const beyond = (p: number, q: number) => (side < 0 ? Math.min(p, q) : Math.max(p, q))
    let y = beyond(edge(left), edge(right)) + side * rise
    for (let i = 0; i <= blockers.length; i++) {
      const hit = blockers.find((o) => segmentHitsBox(x1, y, x2, y, o, 4))
      if (!hit) break
      y = edge(hit) + side * rise
    }
    const clear = !blockers.some((o) => segmentHitsBox(x1, edge(left), x1, y, o, 2)
      || segmentHitsBox(x2, edge(right), x2, y, o, 2))
    const points: Point[] = [[x1, edge(left)], [x1, y], [x2, y], [x2, edge(right)]]
    return { points, clear }
  }

  const above = route(-1)
  if (above.clear) return above.points
  const under = route(1)
  return under.clear ? under.points : above.points
}

/** The label goes on the middle of the line's middle run. */
function labelled(points: Point[]): LinePath {
  const i = Math.floor((points.length - 1) / 2)
  return {
    d: rounded(points),
    labelX: (points[i][0] + points[i + 1][0]) / 2,
    labelY: (points[i][1] + points[i + 1][1]) / 2,
  }
}

export function bracketPath(a: Obstacle, b: Obstacle, others: Obstacle[], lane = 0): LinePath {
  return labelled(bracketPoints(a, b, others, lane))
}

/** Attach this far from a card's middle, clear of the parent arrow. */
const ARROW_INSET = 44
/** How far a line leaves a row before turning. */
const ARROW_STUB = 18

/**
 * A line with a direction, from one card to another on any rows. Across rows it
 * travels down a column with no cards in it.
 */
export function arrowPath(from: Obstacle, to: Obstacle, others: Obstacle[]): LinePath {
  if (Math.abs(from.y - to.y) < from.h) {
    const points = bracketPoints(from, to, others, 2)
    return labelled(from.x <= to.x ? points : points.reverse())
  }
  const cards = [from, to, ...others.filter((o) => o.id !== from.id && o.id !== to.id)]
  const down = from.y < to.y ? 1 : -1
  const y1 = down > 0 ? from.y + from.h : from.y
  const y2 = down > 0 ? to.y : to.y + to.h
  const run1 = y1 + down * ARROW_STUB
  const run2 = y2 - down * ARROW_STUB
  const length = (points: Point[]) => points.slice(1)
    .reduce((sum, p, i) => sum + Math.abs(p[0] - points[i][0]) + Math.abs(p[1] - points[i][1]), 0)
  const clear = (points: Point[]) => points.slice(1).every((p, i) => !cards.some((o) => (
    !(i === 0 && o === from) && !(i === points.length - 2 && o === to)
      && segmentHitsBox(points[i][0], points[i][1], p[0], p[1], o, 2)
  )))

  const best = cards
    .flatMap((o) => [o.x - 20, o.x + o.w + 20])
    .map((column): Point[] => {
      const x1 = from.x + from.w / 2 + (column < from.x + from.w / 2 ? -ARROW_INSET : ARROW_INSET)
      const x2 = to.x + to.w / 2 + (column < to.x + to.w / 2 ? -ARROW_INSET : ARROW_INSET)
      return [[x1, y1], [x1, run1], [column, run1], [column, run2], [x2, run2], [x2, y2]]
    })
    .filter(clear)
    .sort((a, b) => length(a) - length(b) || a[2][0] - b[2][0])[0]
  if (best) return labelled(best)
  return labelled([[from.x + from.w / 2 + ARROW_INSET, y1], [to.x + to.w / 2 + ARROW_INSET, y2]])
}

/** Brackets whose spans overlap get different heights, so they never share a stroke. */
export function bracketLanes(spans: { id: ID; from: number; to: number; y: number }[]): Map<ID, number> {
  const out = new Map<ID, number>()
  const done: { from: number; to: number; y: number; lane: number }[] = []
  const sorted = [...spans].sort((a, b) => (a.to - a.from) - (b.to - b.from) || a.id.localeCompare(b.id))
  for (const s of sorted) {
    let lane = 0
    while (done.some((d) => d.lane === lane && d.y === s.y && d.from <= s.to && s.from <= d.to)) lane++
    done.push({ ...s, lane })
    out.set(s.id, lane)
  }
  return out
}
