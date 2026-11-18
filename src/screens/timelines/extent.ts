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

const NEST_GAP = 4

function intervalsOverlap(
  aL: number, aR: number, bL: number, bR: number, gap = NEST_GAP,
) {
  return aL < bR + gap - 1e-9 && bL < aR + gap - 1e-9
}

export type NestedPackItem = {
  left: number
  right: number
  parentIndex: number | null
  preferredRow?: number
  storyTime?: number
  endTime?: number | null
  createdAt?: number
}

/** Pack DFS: parent then children; first free row ≥ parent+1 with real interval fit.
 *  Manual `preferredRow` placed first; autos fill around them. Gaps allowed. */
export function packLaneRowsNested(
  items: NestedPackItem[],
): { rows: number; rowOf: number[] } {
  const n = items.length
  const rowOf = new Array<number>(n).fill(0)
  const placed = new Array<boolean>(n).fill(false)
  const rowOcc: { left: number; right: number }[][] = []
  const kids = new Map<number, number[]>()
  const roots: number[] = []

  for (let i = 0; i < n; i++) {
    const p = items[i].parentIndex
    if (p != null && p >= 0 && p < n) {
      const list = kids.get(p)
      if (list) list.push(i)
      else kids.set(p, [i])
    } else {
      roots.push(i)
    }
  }

  const tie = (a: number, b: number) => {
    const A = items[a]
    const B = items[b]
    const st = (A.storyTime ?? 0) - (B.storyTime ?? 0)
    if (Math.abs(st) > 1e-12) return st
    const aEnd = A.endTime ?? A.storyTime ?? 0
    const bEnd = B.endTime ?? B.storyTime ?? 0
    if (Math.abs(aEnd - bEnd) > 1e-12) return aEnd - bEnd
    return (A.createdAt ?? 0) - (B.createdAt ?? 0) || a - b
  }
  const byLeft = (a: number, b: number) =>
    items[a].left - items[b].left || tie(a, b)
  roots.sort(byLeft)
  for (const list of kids.values()) list.sort(byLeft)

  const rowFree = (row: number, L: number, R: number) => {
    const occ = rowOcc[row]
    if (!occ) return true
    for (const it of occ) {
      if (intervalsOverlap(L, R, it.left, it.right)) return false
    }
    return true
  }

  const claim = (row: number, L: number, R: number) => {
    while (rowOcc.length <= row) rowOcc.push([])
    rowOcc[row].push({ left: L, right: R })
  }

  const minRowOf = (i: number) => {
    const p = items[i].parentIndex
    if (p != null && p >= 0 && p < n && placed[p]) return rowOf[p] + 1
    return 0
  }

  const findFree = (minRow: number, L: number, R: number) => {
    let row = Math.max(0, minRow)
    while (!rowFree(row, L, R)) row++
    return row
  }

  const placeAt = (i: number, row: number) => {
    placed[i] = true
    const { left: L, right: R } = items[i]
    claim(row, L, R)
    rowOf[i] = row
  }

  // Pass 1: manuals (parents before children via DFS).
  const placeManual = (i: number) => {
    if (placed[i]) return
    const pref = items[i].preferredRow
    if (pref == null || !Number.isFinite(pref) || pref < 0) {
      const children = kids.get(i)
      if (children) for (const c of children) placeManual(c)
      return
    }
    const { left: L, right: R } = items[i]
    const minRow = minRowOf(i)
    const want = Math.max(minRow, Math.floor(pref))
    const row = rowFree(want, L, R) ? want : findFree(want + 1, L, R)
    placeAt(i, row)
    const children = kids.get(i)
    if (children) for (const c of children) placeManual(c)
  }
  for (const i of roots) placeManual(i)
  for (let i = 0; i < n; i++) {
    if (!placed[i] && items[i].preferredRow != null) placeManual(i)
  }

  // Pass 2: autos, DFS first-fit around manuals.
  const placeAuto = (i: number) => {
    if (placed[i]) {
      const children = kids.get(i)
      if (children) for (const c of children) placeAuto(c)
      return
    }
    const { left: L, right: R } = items[i]
    const row = findFree(minRowOf(i), L, R)
    placeAt(i, row)
    const children = kids.get(i)
    if (children) for (const c of children) placeAuto(c)
  }
  for (const i of roots) placeAuto(i)
  for (let i = 0; i < n; i++) {
    if (!placed[i]) placeAuto(i)
  }

  let maxRow = 0
  for (let i = 0; i < n; i++) maxRow = Math.max(maxRow, rowOf[i])
  return { rows: Math.max(maxRow + 1, 1), rowOf }
}

/** Row layout at a reference zoom (fit px/year). Independent of the live zoom. */
export function packLaneAtRefZoom(
  events: {
    storyTime: number
    endTime?: number | null
    title: string
    parentIndex: number | null
    preferredRow?: number
    createdAt?: number
  }[],
  refPxPerYear: number,
  extentMin: number,
): { rows: number; rowOf: number[] } {
  const px = Math.max(refPxPerYear, 1e-9)
  const items: NestedPackItem[] = events.map((e) => {
    const x0 = (e.storyTime - extentMin) * px
    const x1 = e.endTime != null && e.endTime > e.storyTime
      ? (e.endTime - extentMin) * px
      : undefined
    const slot = eventOccupancy(x0, x1, e.title)
    return {
      left: slot.left,
      right: slot.right,
      parentIndex: e.parentIndex,
      preferredRow: e.preferredRow,
      storyTime: e.storyTime,
      endTime: e.endTime ?? null,
      createdAt: e.createdAt,
    }
  })
  return packLaneRowsNested(items)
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
