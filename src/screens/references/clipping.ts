export type FastenerKind =
  | 'tape-top'
  | 'tape-corner-l'
  | 'tape-corner-r'
  | 'pin-brass'
  | 'pin-crimson'

export type PaperTone = 0 | 1 | 2

export type ClippingStyle = {
  clipPath: string
  tilt: number
  fastener: FastenerKind
  fastenerAngle: number
  tone: PaperTone
}

function hashId(id: string): number {
  let h = 2166136261
  for (let i = 0; i < id.length; i++) {
    h ^= id.charCodeAt(i)
    h = Math.imul(h, 16777619)
  }
  return h >>> 0
}

function mulberry32(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const fmt = (n: number) => `${Math.round(n * 10) / 10}px`
const pct = (n: number) => `${Math.round(n * 10) / 10}%`
const fromEnd = (px: number) => (px <= 0.05 ? '100%' : `calc(100% - ${fmt(px)})`)

function walkEdge(rand: () => number, count: number, maxInset: number, rough: boolean): number[] {
  const out: number[] = []
  let cur = rand() * maxInset * 0.65
  for (let i = 0; i < count; i++) {
    const step = (rand() - 0.5) * maxInset * (rough ? 1.15 : 0.6)
    cur = Math.max(0, Math.min(maxInset, cur + step))
    out.push(cur)
  }
  return out
}

function buildPolygon(rand: () => number, cutMode: 0 | 1 | 2): string {
  const pts: string[] = []

  if (cutMode === 1) {
    // Scissor-cut: slightly skewed straight strokes with subtle snip bends.
    const tlX = rand() * 3.5
    const tlY = rand() * 4
    const trX = rand() * 3.5
    const trY = rand() * 4
    const brX = rand() * 3.5
    const brY = rand() * 4.5
    const blX = rand() * 3.5
    const blY = rand() * 4.5

    const topMidPct = 34 + rand() * 32
    const topMidY = rand() * 3.5
    const rightMidPct = 36 + rand() * 28
    const rightMidX = rand() * 3.5
    const botMidPct = 34 + rand() * 32
    const botMidY = rand() * 4
    const leftMidPct = 36 + rand() * 28
    const leftMidX = rand() * 3.5

    pts.push(
      `${fmt(tlX)} ${fmt(tlY)}`,
      `${pct(topMidPct)} ${fmt(topMidY)}`,
      `${fromEnd(trX)} ${fmt(trY)}`,
      `${fromEnd(rightMidX)} ${pct(rightMidPct)}`,
      `${fromEnd(brX)} ${fromEnd(brY)}`,
      `${pct(botMidPct)} ${fromEnd(botMidY)}`,
      `${fmt(blX)} ${fromEnd(blY)}`,
      `${fmt(leftMidX)} ${pct(leftMidPct)}`,
    )
    return `polygon(${pts.join(', ')})`
  }

  const tornAll = cutMode === 0
  const topSteps = tornAll ? 11 : 4
  const sideSteps = tornAll ? 7 : 3
  const botSteps = 12

  const topIns = walkEdge(rand, topSteps, tornAll ? 4.8 : 2.6, tornAll)
  const rightIns = walkEdge(rand, sideSteps, tornAll ? 4.4 : 2.6, tornAll)
  const botIns = walkEdge(rand, botSteps, 5.8, true)
  const leftIns = walkEdge(rand, sideSteps, tornAll ? 4.4 : 2.6, tornAll)

  // Top edge (left -> right)
  for (let i = 0; i < topSteps; i++) {
    const t = i / (topSteps - 1)
    const x = i === 0 ? fmt(leftIns[0]) : i === topSteps - 1
      ? fromEnd(rightIns[0])
      : pct(3 + t * 94 + (rand() - 0.5) * 2.5)
    pts.push(`${x} ${fmt(topIns[i])}`)
  }

  // Right edge (top -> bottom)
  for (let i = 1; i < sideSteps - 1; i++) {
    const t = i / (sideSteps - 1)
    pts.push(`${fromEnd(rightIns[i])} ${pct(5 + t * 90 + (rand() - 0.5) * 3)}`)
  }

  // Bottom edge (right -> left)
  for (let i = 0; i < botSteps; i++) {
    const t = i / (botSteps - 1)
    const x = i === 0 ? fromEnd(rightIns[sideSteps - 1]) : i === botSteps - 1
      ? fmt(leftIns[sideSteps - 1])
      : pct(97 - t * 94 + (rand() - 0.5) * 2.5)
    pts.push(`${x} ${fromEnd(botIns[i])}`)
  }

  // Left edge (bottom -> top)
  for (let i = sideSteps - 2; i >= 1; i--) {
    const t = i / (sideSteps - 1)
    pts.push(`${fmt(leftIns[i])} ${pct(5 + t * 90 + (rand() - 0.5) * 3)}`)
  }

  return `polygon(${pts.join(', ')})`
}

const TILTS = [-2.1, -1.6, -1.1, -0.7, 0.7, 1.1, 1.6, 2.1]
const FASTENERS: FastenerKind[] = [
  'tape-top',
  'pin-brass',
  'tape-corner-r',
  'pin-crimson',
  'tape-corner-l',
]

export function clippingStyleFor(id: string): ClippingStyle {
  const seed = hashId(id)
  const rand = mulberry32(seed)
  const cutMode = (Math.floor(rand() * 3) as 0 | 1 | 2)
  const clipPath = buildPolygon(rand, cutMode)
  const tilt = TILTS[Math.floor(rand() * TILTS.length)]
  const fastener = FASTENERS[Math.floor(rand() * FASTENERS.length)]
  const fastenerAngle = Math.round(((rand() - 0.5) * 6) * 10) / 10
  const tone = (Math.floor(rand() * 3) as PaperTone)
  return { clipPath, tilt, fastener, fastenerAngle, tone }
}
