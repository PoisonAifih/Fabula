const TILTS = [-1.8, -1.2, -0.6, 0.6, 1.2, 1.8]
const TONES = 4

/** The same note always gets the same paper colour and tilt. */
export function postItStyleFor(id: string): { tilt: number; tone: number } {
  let h = 2166136261
  for (let i = 0; i < id.length; i++) {
    h ^= id.charCodeAt(i)
    h = Math.imul(h, 16777619)
  }
  h = (h ^ (h >>> 15)) >>> 0
  return { tilt: TILTS[h % TILTS.length], tone: (h >>> 8) % TONES }
}
