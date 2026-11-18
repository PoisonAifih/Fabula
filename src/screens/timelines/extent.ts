export const LABEL_MAX_W = 140
export const CARD_MAX_W = LABEL_MAX_W
export const CARD_PAD_X = LABEL_MAX_W + 24
export const CARD_H = 44
export const BLOCK_H = 40
export const BLOCK_MIN_W = 6
export const MARKER_HIT = 6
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
  opts: {
    forceNow?: boolean
    forceAnchor?: boolean
    anchor?: number
    /** When false, no year padding (focused block view). Default true. */
    pad?: boolean
  } = {},
): TimeExtent {
  const anchor = opts.anchor ?? 0
  const doPad = opts.pad !== false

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
    if (doPad) {
      min = rawMin - 5
      max = rawMax + 5
    } else {
      max = rawMin + 1e-6
    }
  }

  const nearNow = isNear(presentTime, rawMin, rawMax, rawSpan)
  const nearAnchor = isNear(anchor, rawMin, rawMax, rawSpan)
  const includeNow = !doPad ? false : (nearNow || !!opts.forceNow)
  const includeAnchor = !doPad ? false : (nearAnchor || !!opts.forceAnchor)

  if (includeNow) {
    min = Math.min(min, presentTime)
    max = Math.max(max, presentTime)
  }
  if (includeAnchor) {
    min = Math.min(min, anchor)
    max = Math.max(max, anchor)
  }

  if (doPad) {
    const span = Math.max(max - min, 1e-9)
    const pad = Math.max(span * 0.05, 1)
    min -= pad
    max += pad
  }

  return {
    min,
    max,
    includesNow: presentTime >= min && presentTime <= max,
    includesAnchor: anchor >= min && anchor <= max,
  }
}

export function estimateLabelWidth(title: string) {
  const approx = 8 + title.length * 7.2
  return Math.min(LABEL_MAX_W, Math.max(40, approx))
}

export function estimateCardWidth(title: string) {
  return estimateLabelWidth(title)
}

/** Occupied [left, right] for packing: marker pin+label or block bar (+ outside label). */
export function eventOccupancy(
  xStart: number,
  xEnd: number | undefined,
  title: string,
): { left: number; right: number; kind: 'marker' | 'block'; titleOutside: boolean } {
  const labelW = estimateLabelWidth(title)
  if (xEnd == null || xEnd <= xStart) {
    return {
      left: xStart - MARKER_HIT,
      right: xStart + labelW,
      kind: 'marker',
      titleOutside: true,
    }
  }
  const xRight = Math.max(xEnd, xStart + BLOCK_MIN_W)
  const barW = xRight - xStart
  const titleOutside = barW < labelW
  return {
    left: xStart,
    right: titleOutside ? Math.max(xRight, xStart + labelW) : xRight,
    kind: 'block',
    titleOutside,
  }
}

/** Greedy row packing for non-overlapping intervals. */
export function packLaneRows(
  items: { left: number; right: number }[],
): { rows: number; rowOf: number[] } {
  const rowEnds: number[] = []
  const rowOf = new Array<number>(items.length)
  const order = items
    .map((it, i) => ({ ...it, i }))
    .sort((a, b) => a.left - b.left || a.i - b.i)

  for (const { left, right, i } of order) {
    let row = 0
    while (row < rowEnds.length && left < rowEnds[row] - 1e-9) row++
    if (row === rowEnds.length) rowEnds.push(right)
    else rowEnds[row] = Math.max(rowEnds[row], right)
    rowOf[i] = row
  }

  return { rows: Math.max(rowEnds.length, 1), rowOf }
}

/** Pack parents before children; each child sits on a row below its parent. */
export function packLaneRowsNested(
  items: { left: number; right: number; parentIndex: number | null }[],
): { rows: number; rowOf: number[] } {
  const n = items.length
  const rowOf = new Array<number>(n).fill(0)
  const placed = new Array<boolean>(n).fill(false)
  const rowEnds: number[] = []
  let left = n

  while (left > 0) {
    const ready: number[] = []
    for (let i = 0; i < n; i++) {
      if (placed[i]) continue
      const p = items[i].parentIndex
      if (p != null && p >= 0 && p < n && !placed[p]) continue
      ready.push(i)
    }
    if (ready.length === 0) {
      for (let i = 0; i < n; i++) if (!placed[i]) ready.push(i)
    }
    ready.sort((a, b) => items[a].left - items[b].left || a - b)
    for (const i of ready) {
      const { left: L, right: R, parentIndex } = items[i]
      let minRow = 0
      if (parentIndex != null && parentIndex >= 0 && parentIndex < n && placed[parentIndex]) {
        minRow = rowOf[parentIndex] + 1
      }
      let row = minRow
      while (row < rowEnds.length && L < rowEnds[row] - 1e-9) row++
      while (rowEnds.length < row) rowEnds.push(Number.NEGATIVE_INFINITY)
      if (row === rowEnds.length) rowEnds.push(R)
      else rowEnds[row] = Math.max(rowEnds[row], R)
      rowOf[i] = row
      placed[i] = true
      left--
    }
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
