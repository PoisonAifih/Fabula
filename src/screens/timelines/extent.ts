export const CARD_MAX_W = 160
export const CARD_PAD_X = CARD_MAX_W + 16
export const CARD_H = 52
export const LANE_PAD_Y = 16
export const LANE_MIN_H = 90
export const LANE_GUTTER = 120
export const TRACK_INSET = 40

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

export function estimateCardWidth(title: string) {
  const approx = 24 + title.length * 7.2
  return Math.min(CARD_MAX_W, Math.max(64, approx))
}

/** Greedy row packing for overlapping cards (centered on x, variable widths). */
export function packLaneRows(
  items: { x: number; width: number }[],
): { rows: number; rowOf: number[] } {
  const rowEnds: number[] = []
  const rowOf = new Array<number>(items.length)
  const order = items
    .map((it, i) => ({ ...it, i }))
    .sort((a, b) => a.x - b.x || a.i - b.i)

  for (const { x, width, i } of order) {
    const half = width / 2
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

/** Min px/year so consecutive distinct times don't force a card-width overlap. */
export function minPxForSpacing(times: number[], cardWidth = CARD_MAX_W) {
  if (times.length < 2) return 0
  const sorted = [...times].sort((a, b) => a - b)
  let gap = Infinity
  for (let i = 1; i < sorted.length; i++) {
    const d = sorted[i] - sorted[i - 1]
    if (d > 1e-9) gap = Math.min(gap, d)
  }
  if (!Number.isFinite(gap) || gap <= 0) return 0
  return cardWidth / gap
}
