export const CARD_MAX_W = 140
export const CARD_PAD_X = CARD_MAX_W + 16
export const CARD_H = 52
export const LANE_PAD_Y = 16
export const LANE_MIN_H = 90

export type TimeExtent = {
  min: number
  max: number
  includesNow: boolean
  includesAnchor: boolean
}

function isNear(marker: number, evMin: number, evMax: number, rawSpan: number) {
  const edge = marker < evMin ? evMin : marker > evMax ? evMax : marker
  const dist = Math.abs(marker - edge)
  const limit = rawSpan < 1e-9 ? 10 : rawSpan * 0.5
  return dist <= limit + 1e-9
}

/** Visible strip range from event times (storyTime). */
export function computeTimeExtent(
  times: number[],
  presentTime: number,
  opts: { forceNow?: boolean; forceAnchor?: boolean; anchor?: number } = {},
): TimeExtent {
  const anchor = opts.anchor ?? 0

  if (times.length === 0) {
    return {
      min: presentTime - 5,
      max: presentTime + 5,
      includesNow: true,
      includesAnchor: anchor >= presentTime - 5 && anchor <= presentTime + 5,
    }
  }

  const rawMin = Math.min(...times)
  const rawMax = Math.max(...times)
  const rawSpan = rawMax - rawMin

  let min = rawMin
  let max = rawMax
  if (rawSpan < 1e-9) {
    min = rawMin - 5
    max = rawMax + 5
  }

  const nearNow = isNear(presentTime, rawMin, rawMax, rawSpan)
  const nearAnchor = isNear(anchor, rawMin, rawMax, rawSpan)
  const includeNow = nearNow || !!opts.forceNow
  const includeAnchor = nearAnchor || !!opts.forceAnchor

  if (includeNow) {
    min = Math.min(min, presentTime)
    max = Math.max(max, presentTime)
  }
  if (includeAnchor) {
    min = Math.min(min, anchor)
    max = Math.max(max, anchor)
  }

  const span = Math.max(max - min, 1e-9)
  const pad = Math.max(span * 0.05, 1)
  min -= pad
  max += pad

  return {
    min,
    max,
    includesNow: presentTime >= min && presentTime <= max,
    includesAnchor: anchor >= min && anchor <= max,
  }
}

/** Greedy row packing for overlapping cards (centered on x). */
export function packLaneRows(
  xs: number[],
  cardWidth = CARD_MAX_W,
): { rows: number; rowOf: number[] } {
  const half = cardWidth / 2
  const rowEnds: number[] = []
  const rowOf = new Array<number>(xs.length)
  const order = xs.map((x, i) => ({ x, i })).sort((a, b) => a.x - b.x || a.i - b.i)

  for (const { x, i } of order) {
    const left = x - half
    const right = x + half
    let row = 0
    while (row < rowEnds.length && left < rowEnds[row] - 1e-9) row++
    if (row === rowEnds.length) rowEnds.push(right)
    else rowEnds[row] = Math.max(rowEnds[row], right)
    rowOf[i] = row
  }

  return { rows: Math.max(rowEnds.length, 1), rowOf }
}

export function laneHeight(rows: number) {
  return Math.max(LANE_MIN_H, rows * CARD_H + LANE_PAD_Y)
}
