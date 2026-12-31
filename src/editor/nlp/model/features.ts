/**
 * What the word-choice model looks at: the words around one position. Shared by
 * the checker and by scripts/grammar-train.ts, so both see text the same way.
 */

export type Token = { text: string; low: string; start: number }

export function tokenize(text: string): Token[] {
  const out: Token[] = []
  let opening = true
  for (const m of text.matchAll(/\p{L}[\p{L}\p{M}]*(?:['\u2019\u2018\u02bc\u2032]\p{L}+)*|\p{N}+|[^\s\p{L}\p{N}]/gu)) {
    const word = m[0]
    let low = word.toLowerCase().replace(/[\u2019\u2018\u02bc\u2032]/g, "'")
    if (/^\p{N}/u.test(word)) low = '<num>'
    else if (!opening && /^\p{Lu}/u.test(word) && !/^I\b/.test(word)) low = '<name>'
    else if (/^["\u201C\u201D\u2018\u2019']$/.test(word)) low = '"'
    out.push({ text: word, low, start: m.index })
    opening = /^[.!?"\u201C\u201D\u2018]$/.test(word)
  }
  return out
}

/** Sets of words that are written for each other. */
export const SETS: string[][] = [
  ['their', 'there', "they're"],
  ['its', "it's"],
  ['your', "you're"],
  ['then', 'than'],
  ['to', 'too'],
  ['lose', 'loose'],
  ['passed', 'past'],
  ['affect', 'effect'],
  ["who's", 'whose'],
  ['is', 'are'],
  ['was', 'were'],
]

/** Verb forms, in the order they are stored. */
export const BASE = 0
export const THIRD = 1
export const PAST = 2
export const PARTICIPLE = 3
export const GERUND = 4

const at = (tokens: Token[], i: number) => tokens[i]?.low ?? '<s>'
const end = (w: string) => w.slice(-3)

const PRONOUNS = new Set(['i', 'you', 'he', 'she', 'it', 'we', 'they', 'who', 'that', 'this', 'there', 'what'])
const HELPERS = new Set(['to', 'will', 'would', 'can', 'could', 'shall', 'should', 'may', 'might', 'must', 'do', 'does', 'did',
  "don't", "doesn't", "didn't", "can't", "couldn't", "won't", "wouldn't", "shouldn't", 'has', 'have', 'had', 'having',
  'is', 'are', 'was', 'were', 'be', 'been', 'am', "i'm", "he's", "she's", "it's", "i've", "i'll", "i'd", 'about', 'without', 'of', 'for', 'by', 'before', 'after'])

export function features(tokens: Token[], i: number): string[] {
  const l1 = at(tokens, i - 1)
  const l2 = at(tokens, i - 2)
  const r1 = at(tokens, i + 1)
  const r2 = at(tokens, i + 2)
  return [
    'b', `a${l1}`, `c${r1}`, `d${l2}`, `e${r2}`, `f${l2} ${l1}`, `g${r1} ${r2}`, `h${l1} ${r1}`,
    `j${end(l1)}`, `k${end(r1)}`, `m${end(r2)}`,
  ]
}

/** For verbs: also the nearest pronoun and helping word to the left. */
export function verbFeatures(tokens: Token[], i: number, base: string): string[] {
  let pronoun = '-'
  let helper = '-'
  for (let j = i - 1; j >= Math.max(0, i - 4); j--) {
    const w = tokens[j]!.low
    if (/^[.,;:!?"]$/.test(w)) break
    if (pronoun === '-' && PRONOUNS.has(w)) pronoun = w
    if (helper === '-' && HELPERS.has(w)) helper = w
  }
  return [...features(tokens, i), `p${pronoun}`, `q${helper}`, `r${pronoun} ${helper}`, `v${base}`, `w${at(tokens, i - 1)} ${base}`]
}

export function bucket(feature: string, bits: number): number {
  let h = 2166136261
  for (let i = 0; i < feature.length; i++) h = Math.imul(h ^ feature.charCodeAt(i), 16777619)
  return (h >>> (32 - bits)) ^ (h & ((1 << bits) - 1))
}
