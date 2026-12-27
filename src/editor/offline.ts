import type { EngineIssue } from '../db/schema'
import { issueId, type Paragraph } from './paragraphs'

function push(
  out: EngineIssue[],
  p: number,
  quote: string,
  replacement: string,
  why: string,
  start = 0,
) {
  if (!quote) return
  out.push({
    id: issueId(p, 'mechanical', quote),
    p,
    quote: quote.slice(0, 120),
    replacement,
    type: 'mechanical',
    why,
    start,
  })
}

/** Deterministic mechanical copy checks. */
export function offlineChecks(paras: Paragraph[], spacing = true): EngineIssue[] {
  const out: EngineIssue[] = []
  for (const { index: p, text } of paras) {
    if (!text) continue

    // doubled words
    const dw = /\b([A-Za-z][A-Za-z'-]*)\s+\1\b/g
    let m: RegExpExecArray | null
    while ((m = dw.exec(text))) {
      push(out, p, m[0], m[1]!, 'The same word is written twice.', m.index)
    }

    // double spaces
    const ds = / {2,}/g
    while (spacing && (m = ds.exec(text))) {
      push(out, p, m[0], ' ', 'Double space', m.index)
    }

    // space before punctuation
    const sp = / +([.,;:!?])/g
    while ((m = sp.exec(text))) {
      push(out, p, m[0], m[1], 'Space before punctuation', m.index)
    }

    // unbalanced quotes / brackets
    const pairs: [string, string, string][] = [
      ['(', ')', 'parentheses'],
      ['[', ']', 'brackets'],
      ['{', '}', 'braces'],
    ]
    for (const [open, close, label] of pairs) {
      let depth = 0
      for (const ch of text) {
        if (ch === open) depth++
        if (ch === close) depth--
        if (depth < 0) break
      }
      if (depth !== 0) {
        push(out, p, text.slice(0, Math.min(40, text.length)), text, `Unbalanced ${label}`)
      }
    }
    const quotes = (text.match(/"/g) ?? []).length
    if (quotes % 2 !== 0) {
      push(out, p, text.slice(0, Math.min(40, text.length)), text, 'Unbalanced double quotes')
    }

    // lowercase after ". "
    const low = /\. ([a-z])/g
    while ((m = low.exec(text))) {
      const quote = m[0]
      const replacement = `. ${m[1].toUpperCase()}`
      // Initials and shortened forms are followed by small letters.
      if (/(^|[^\p{L}])(\p{L}|a\.m|p\.m|no|vol|p|pp|ch|fig|jr|sr)$/iu.test(text.slice(0, m.index))) continue
      push(out, p, quote, replacement, 'Sentence should start with a capital', m.index)
    }
  }
  return out
}
