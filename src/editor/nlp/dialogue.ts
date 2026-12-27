export type CharRange = { start: number; end: number }

/**
 * Ranges of quoted speech. Apostrophes never open or close it: a single quote
 * only counts where no apostrophe could stand. Speech with no closing mark runs
 * to the end of the paragraph, as when one speaker carries on into the next.
 */
export function dialogueRanges(text: string): CharRange[] {
  const out: CharRange[] = []
  const scan = (open: RegExp, close: RegExp) => {
    open.lastIndex = 0
    let m: RegExpExecArray | null
    while ((m = open.exec(text))) {
      close.lastIndex = m.index + m[0].length
      const end = close.exec(text)
      const stop = end ? end.index + end[0].length : text.length
      out.push({ start: m.index, end: stop })
      open.lastIndex = stop
    }
  }
  scan(/"/g, /"/g)
  scan(/\u201C/g, /\u201D/g)
  // ‘Single quoted’ speech: the closing mark is never followed by a letter, and follows punctuation.
  scan(/(?<![\p{L}\p{N}])\u2018(?=\p{L})(?!(?:em|tis|twas|til|cause|round|bout)(?!\p{L}))/gu, /(?<=[.,!?;:\u2014\u2026-])\u2019(?!\p{L})/gu)
  // The same with straight marks, only when both ends are unmistakable.
  scan(/(?<![^\s([\u2014-])'(?=\p{Lu})(?=[^']*[.,!?;\u2014-]'(?!\p{L}))/gu, /(?<=[.,!?;\u2014-])'(?!\p{L})/gu)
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
