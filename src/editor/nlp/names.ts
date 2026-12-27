/** A capitalised word used again and again, and never in lower case, is a name. */
export function findNames(texts: string[]): Set<string> {
  const upper = new Map<string, { count: number; inside: boolean }>()
  const lower = new Set<string>()
  for (const text of texts) {
    for (const m of text.matchAll(/\p{L}[\p{L}\p{M}]*(?:-\p{L}[\p{L}\p{M}]*)*/gu)) {
      const word = m[0]
      if (!/^\p{Lu}/u.test(word)) { lower.add(word.toLowerCase()); continue }
      const before = text.slice(Math.max(0, m.index - 3), m.index)
      // Inside a sentence a capital means something; at its start it does not.
      const inside = /[\p{L}\p{N},;:]["\u201D\u2019')]?\s+$/u.test(before)
      const seen = upper.get(word) ?? { count: 0, inside: false }
      seen.count++
      seen.inside ||= inside
      upper.set(word, seen)
    }
  }
  const names = new Set<string>()
  for (const [word, seen] of upper) {
    if (word.length > 1 && !lower.has(word.toLowerCase()) && (seen.count >= 3 || (seen.count >= 2 && seen.inside))) {
      names.add(word)
    }
  }
  return names
}
