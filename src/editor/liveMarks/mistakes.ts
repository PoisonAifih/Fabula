/** Which engine results are marked red while writing, and how an ignore is remembered. */
import type { Chapter, EditorIssue, EditorIssueType, EngineIssue } from '../../db/schema'
import { hashPlain, paragraphsFromTipTapJson } from '../paragraphs'

export type Mistake = {
  start: number
  end: number
  /** The marked wording. */
  quote: string
  type: EditorIssueType
  why: string
  fixes: string[]
  /** Ignoring stores these; they do not depend on the paragraph number. */
  keys: string[]
}

const MISTAKES = new Set<EditorIssueType>(['grammar', 'spelling', 'punctuation', 'mechanical'])

type Refined = Omit<Mistake, 'keys'> & { key: string }

const makeKey = (type: string, why: string, quote: string) => (
  `${type}|${type === 'spelling' ? '' : why}|${quote}`
)

/** The character that has no partner. */
function unmatchedAt(text: string, why: string): number {
  if (why.includes('quotes')) return text.lastIndexOf('"')
  const [open, close] = why.includes('parentheses') ? '()' : why.includes('brackets') ? '[]' : '{}'
  const stack: number[] = []
  for (let i = 0; i < text.length; i++) {
    if (text[i] === open) stack.push(i)
    else if (text[i] === close && stack.pop() === undefined) return i
  }
  return stack[0] ?? -1
}

/** Null when the rule is a known false alarm in ordinary story prose. */
function refine(issue: EngineIssue, text: string, start: number): Refined | null {
  const { type, why } = issue
  let quote = issue.quote
  let fixes = [...new Set([issue.replacement, ...(issue.fixes ?? [])])]
  let context = quote
  if (why.startsWith('Unbalanced')) {
    // Speech that runs on into the next paragraph has no closing quote.
    if (why.includes('quotes') && /^\s*"/.test(text)) return null
    const at = unmatchedAt(text, why)
    if (at < 0) return null
    start = at
    quote = text[at]!
    fixes = []
    context = hashPlain(text)
  } else if (why === 'Sentence should start with a capital') {
    const before = text.slice(0, start + 1)
    if (/\.\s?\.$/.test(before) || /\b(e\.g|i\.e|etc|vs|mr|mrs|ms|dr|st)\.$/i.test(before)) return null
    context = quote + (/^[\p{L}'’]*/u.exec(text.slice(start + quote.length))?.[0] ?? '')
  } else if (why === 'Space before punctuation') {
    // Spaced ellipses are a style choice.
    if (quote.endsWith('.')
      && (/^ ?\./.test(text.slice(start + quote.length)) || text.slice(0, start).endsWith('.'))) return null
    context = (/\S*$/.exec(text.slice(0, start))?.[0] ?? '') + quote
  } else if (why === 'Double space') {
    context = (/\S*$/.exec(text.slice(0, start))?.[0] ?? '') + quote
      + (/^\S*/.exec(text.slice(start + quote.length))?.[0] ?? '')
  }
  if (/^(had\s+had|that\s+that)(?![\p{L}])/iu.test(quote)) return null
  return {
    start,
    end: start + quote.length,
    quote,
    type,
    why: why.replace(/`([^`]*)`/g, '“$1”'),
    fixes: fixes.filter((f) => f !== quote).slice(0, 3),
    key: makeKey(type, why, context),
  }
}

/** Mistakes in one block of text. Overlapping results become a single mark. */
export function findMistakes(text: string, issues: EngineIssue[], ignored: ReadonlySet<string>): Mistake[] {
  const clusters: Mistake[] = []
  for (const issue of issues) {
    if (!MISTAKES.has(issue.type)) continue
    const start = issue.start ?? text.indexOf(issue.quote)
    if (start < 0 || !issue.quote) continue
    const found = refine(issue, text, start)
    if (!found || found.end <= found.start) continue
    const { key, ...mistake } = found
    const same = clusters.find((c) => c.start < mistake.end && mistake.start < c.end)
    if (same) same.keys.push(key)
    else clusters.push({ ...mistake, keys: [key] })
  }
  return clusters
    .filter((c) => !c.keys.some((k) => ignored.has(k)))
    .sort((a, b) => a.start - b.start)
}

/** The same key for a Check panel card, so an ignore counts in both places. */
export function ignoreKeyFor(issue: EditorIssue, paragraph: string): string {
  const start = paragraph.indexOf(issue.quote)
  const found = start < 0 ? null : refine(issue, paragraph, start)
  return found?.key ?? makeKey(issue.type, issue.why, issue.quote)
}

/** Everything ignored in this chapter, including cards ignored in the Check panel earlier. */
export function ignoredMarkKeys(chapter: Chapter | null | undefined): Set<string> {
  const keys = new Set(chapter?.ignoredMarks ?? [])
  const review = chapter?.review
  if (!chapter || !review?.ignored.length) return keys
  const paras = paragraphsFromTipTapJson(chapter.content)
  for (const issue of review.issues) {
    if (review.ignored.includes(issue.id)) keys.add(ignoreKeyFor(issue, paras[issue.p]?.text ?? ''))
  }
  return keys
}
