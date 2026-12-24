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
  const top = Math.min(sourceY, targetY, ...blockers.map((b) => b.y)) - 36
  const bottom = Math.max(sourceY, targetY, ...blockers.map((b) => b.y + b.h)) + 36
  const above = `M ${sourceX} ${sourceY} L ${sourceX} ${top} L ${targetX} ${top} L ${targetX} ${targetY}`
  if (!hits(sourceX, sourceY, sourceX, top) && !hits(sourceX, top, targetX, top) && !hits(targetX, top, targetX, targetY)) {
    return above
  }
  return `M ${sourceX} ${sourceY} L ${sourceX} ${bottom} L ${targetX} ${bottom} L ${targetX} ${targetY}`
}
