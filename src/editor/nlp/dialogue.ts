export type CharRange = { start: number; end: number }

/** Ranges of quoted dialogue (straight and curly). */
export function dialogueRanges(text: string): CharRange[] {
  const out: CharRange[] = []
  const pairs: [string, string][] = [
    ['"', '"'],
    ['\u201C', '\u201D'],
    ['\u2018', '\u2019'],
    ["'", "'"],
  ]
  for (const [open, close] of pairs) {
    let i = 0
    while (i < text.length) {
      const start = text.indexOf(open, i)
      if (start < 0) break
      const end = text.indexOf(close, start + open.length)
      if (end < 0) break
      out.push({ start, end: end + close.length })
      i = end + close.length
    }
  }
  out.sort((a, b) => a.start - b.start)
  const merged: CharRange[] = []
  for (const r of out) {
    const last = merged[merged.length - 1]
    if (last && r.start <= last.end) last.end = Math.max(last.end, r.end)
    else merged.push({ ...r })
  }
  return merged
}

export function offsetInRanges(offset: number, ranges: CharRange[]): boolean {
  for (const r of ranges) {
    if (offset >= r.start && offset < r.end) return true
  }
  return false
}

/** Replace dialogue with spaces so offsets stay aligned. */
export function maskDialogue(text: string, ranges: CharRange[]): string {
  if (!ranges.length) return text
  const chars = text.split('')
  for (const r of ranges) {
    for (let i = r.start; i < r.end && i < chars.length; i++) {
      if (chars[i] !== '\n') chars[i] = ' '
    }
  }
  return chars.join('')
}
