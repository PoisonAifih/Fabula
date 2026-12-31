import type { EngineIssue } from '../../db/schema'
import { issueId } from '../paragraphs'
import { isKnownWord } from './knownWords'
import type { EnglishVariant } from './settings'

type Spell = {
  correct: (word: string) => boolean
  suggest: (word: string) => string[]
}

let spellUs: Spell | null = null
let spellGb: Spell | null = null
let loading: Promise<void> | null = null

/** nspell calls .toString() as UTF-8/latin1; Uint8Array.toString() is wrong. */
function toSpellBuf(bytes: Uint8Array): Uint8Array & { toString: (enc?: string) => string } {
  const view = bytes
  return Object.assign(view, {
    toString: () => new TextDecoder('latin1').decode(view),
  })
}

async function loadDict(affUrl: string, dicUrl: string) {
  const [affRes, dicRes] = await Promise.all([fetch(affUrl), fetch(dicUrl)])
  if (!affRes.ok || !dicRes.ok) throw new Error('Failed to load spelling dictionary')
  const [aff, dic] = await Promise.all([
    affRes.arrayBuffer().then((b) => toSpellBuf(new Uint8Array(b))),
    dicRes.arrayBuffer().then((b) => toSpellBuf(new Uint8Array(b))),
  ])
  return { aff, dic }
}

function isNodeRuntime() {
  return typeof process !== 'undefined'
    && !!process.versions?.node
    && typeof document === 'undefined'
}

async function ensureSpellers() {
  if (spellUs && spellGb) return
  if (loading) return loading
  loading = (async () => {
    const { default: nspell } = await import('nspell')
    const make = (dict: { aff: Uint8Array | Buffer; dic: Uint8Array | Buffer }) => {
      const s = nspell(dict)
      return {
        correct: (w: string) => s.correct(w),
        suggest: (w: string) => s.suggest(w),
      }
    }

    if (isNodeRuntime()) {
      const { loadNodeDicts } = await import(
        /* @vite-ignore */ new URL('./dictLoaderNode.ts', import.meta.url).href
      )
      const { en, gb } = await loadNodeDicts()
      spellUs = make(en)
      spellGb = make(gb)
    } else {
      const [enAff, enDic, gbAff, gbDic] = await Promise.all([
        import('./dicts/en/index.aff?url'),
        import('./dicts/en/index.dic?url'),
        import('./dicts/en-gb/index.aff?url'),
        import('./dicts/en-gb/index.dic?url'),
      ])
      const [en, gb] = await Promise.all([
        loadDict(enAff.default, enDic.default),
        loadDict(gbAff.default, gbDic.default),
      ])
      spellUs = make(en)
      spellGb = make(gb)
    }
  })()
  await loading
}

/** Whether a word is in the American or British dictionary exactly as written. */
export async function loadWordLookup(): Promise<(word: string) => boolean> {
  await ensureSpellers()
  return (word) => !!spellUs?.correct(word) || !!spellGb?.correct(word)
}

/** Apostrophe variants that appear inside words (straight, curly, left quote, modifier, prime). */
const APOS_RE = /['\u2019\u2018\u02bc\u2032]/g

/** One word: letters and accents, with apostrophes and single hyphens inside it. */
const WORD_RE = /\p{L}[\p{L}\p{M}'\u2019\u2018\u02bc\u2032]*(?:-[\p{L}\p{M}'\u2019\u2018\u02bc\u2032]+)*/gu

/** Clipped speech written with the apostrophe in front: ’em, ’cause, ’twas. */
const CLIPPED = new Set(['em', 'im', 'er', 'cause', 'cos', 'til', 'till', 'tis', 'twas', 'twere', 'twill', 'twould', 'round', 'bout', 'fore', 'gainst', 'neath', 'mongst', 'un', 'ere', 'ave', 'ad', 'ome', 'alf', 'ouse', 'ead', 'im', 'e'])

/** Second halves that join a word to make a compound, as in “harbourmaster”. */
const HEADS = /^(master|mistress|man|men|woman|women|folk|boy|girl|member|members|house|side|yard|light|less|like|work|room|boat|wood|stone|land|ward|wards|mate|fish|bird|fire|place|keeper|maker|smith|board|shore|water|field|time|weed|lamp|hand|post|yards|houses|boats|masters|keepers)$/

const bare = (w: string) => w.normalize('NFD').replace(/\p{M}/gu, '')

function accepts(spell: Spell, word: string): boolean {
  if (spell.correct(word) || spell.correct(bare(word))) return true
  // Hyphenated words are fine when every part is.
  return word.includes('-') && word.split('-').every((part) => part.length < 2 || spell.correct(part))
}

/** Spellings that are meant: clipped speech, compounds, shortened forms. */
function written(spell: Spell, gb: Spell, word: string, before: string, after: string): boolean {
  const lower = word.toLowerCase()
  const any = (w: string) => accepts(spell, w) || accepts(gb, w)
  if (/^['\u2019\u2018\u02bc\u2032]$/.test(before) && (CLIPPED.has(lower) || any(`h${lower}`))) return true
  // goin’, th’, o’ and the like.
  if (/^['\u2019\u2018\u02bc\u2032]$/.test(after) && (lower.length <= 2 || (lower.endsWith('in') && any(`${word}g`)))) return true
  const parts = lower.split("'")
  if (parts.length > 2) return true // fo'c'sle, bo's'n
  if (parts.length === 2) {
    const [head, tail] = parts as [string, string]
    // there’d, that’ll, who’ve
    if (/^(there|that|who|what|it|where|how|when|why)$/.test(head) && /^(d|ll|ve|re|s)$/.test(tail)) return true
    // y'know, d'you, t'other, o'er, ma'am, e'en
    if (head.length <= 1 && tail.length >= 2 && any(tail)) return true
    if (/^(daren't|usedn't|ma'am|o'er|e'er|e'en|ne'er|y'all|ha'penny|cap'n|s'pose|c'mon)$/.test(lower)) return true
  }
  for (let i = 4; i <= lower.length - 3; i++) {
    if (HEADS.test(lower.slice(i)) && any(lower.slice(0, i))) return true
  }
  return false
}

/** Edits between two words, counting a swap of neighbours as one. */
function distance(a: string, b: string): number {
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array<number>(b.length).fill(0)])
  for (let j = 0; j <= b.length; j++) d[0]![j] = j
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1
      let best = Math.min(d[i - 1]![j]! + 1, d[i]![j - 1]! + 1, d[i - 1]![j - 1]! + cost)
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) best = Math.min(best, d[i - 2]![j - 2]! + 1)
      d[i]![j] = best
    }
  }
  return d[a.length]![b.length]!
}

const suggested = new Map<string, string[]>()

/** Only words that are close; nothing is better than a silly guess. */
function suggestions(word: string, variant: EnglishVariant, spell: Spell): string[] {
  const key = `${variant}|${word}`
  const hit = suggested.get(key)
  if (hit) return hit
  const lower = word.toLowerCase()
  const match = (s: string) => (
    word[0] === lower[0] ? s : s[0]!.toUpperCase() + s.slice(1)
  )
  // Two swapped letters (“teh”) are the likeliest typo; the dictionary often misses them.
  const swapped: string[] = []
  for (let i = 0; i + 1 < lower.length; i++) {
    const next = lower.slice(0, i) + lower[i + 1] + lower[i] + lower.slice(i + 2)
    if (next !== lower && spell.correct(next)) swapped.push(match(next))
  }
  // A contraction typed without its apostrophe (“dont”, “Ive”) is the meant word.
  const contracted: string[] = []
  for (let i = 1; i < lower.length; i++) {
    const next = `${word.slice(0, i)}'${word.slice(i)}`
    if (/(n't|'ve|'re|'ll|'m|'d)$/i.test(next) && spell.correct(next)) contracted.push(next)
  }
  const limit = lower.length <= 5 ? 1 : 2
  const out = [...new Set([...contracted, ...swapped, ...spell.suggest(word)])]
    .filter((s) => distance(lower, s.toLowerCase()) <= limit)
    .slice(0, 3)
  if (suggested.size > 4000) suggested.clear()
  suggested.set(key, out)
  return out
}

/** How British spellings differ from American ones. */
const AMERICAN: [RegExp, string][] = [
  [/our/, 'or'], [/re(s|d)?$/, 'er$1'], [/is(e|es|ed|ing|ation|ations)$/, 'iz$1'], [/ys(e|es|ed|ing)$/, 'yz$1'],
  [/ll(ed|ing|er|ers)$/, 'l$1'], [/ogue(s)?$/, 'og$1'], [/ence(s)?$/, 'ense$1'], [/^grey/, 'gray'], [/mme(s)?$/, 'm$1'],
  [/ae|oe/, 'e'], [/^plough/, 'plow'], [/^tyre/, 'tire'], [/^pyjama/, 'pajama'], [/^mould/, 'mold'], [/wards$/, 'ward'],
]

/** The American spelling of a British word, when there is a plain one. */
function american(word: string, us: Spell): string | undefined {
  for (const [from, to] of AMERICAN) {
    const other = word.replace(from, to)
    if (other !== word && us.correct(other)) return other
  }
}

type Token = { word: string; start: number; unknown: boolean; hint?: boolean }

/**
 * Words that sit among other unknown words are another language or an invented
 * one, not typing slips: three close together, or italics that are mostly unknown.
 */
function foreign(tokens: Token[], text: string, italic: [number, number][]): Set<number> {
  const skip = new Set<number>()
  for (const [from, to] of italic) {
    const inside = tokens.filter((t) => t.start >= from && t.start < to)
    const unknown = inside.filter((t) => t.unknown)
    if (inside.length > 1 && unknown.length * 2 >= inside.length) for (const t of unknown) skip.add(t.start)
  }
  let run: Token[] = []
  let gap = 0
  const close = () => {
    if (run.length >= 3) for (const t of run) skip.add(t.start)
    run = []
    gap = 0
  }
  tokens.forEach((t, i) => {
    const prev = tokens[i - 1]
    const broken = prev && /[.!?"\u201C\u201D]/.test(text.slice(prev.start + prev.word.length, t.start))
    if (broken) close()
    if (t.unknown) { run.push(t); gap = 0 } else if (run.length && ++gap > 1) close()
  })
  close()
  return skip
}

export async function spellingChecks(
  p: number,
  text: string,
  knownWords: string[] | Set<string>,
  variant: EnglishVariant,
  italic: [number, number][] = [],
  names: ReadonlySet<string> = new Set(),
): Promise<EngineIssue[]> {
  await ensureSpellers()
  const british = variant === 'en-GB'
  const spell = (british ? spellGb : spellUs)!
  const known = knownWords instanceof Set ? knownWords : new Set(knownWords)
  const tokens: Token[] = []
  for (const m of text.matchAll(WORD_RE)) {
    // Closing quotes and cut-off dashes are not part of the word.
    const word = m[0].replace(/['\u2019\u2018\u02bc\u2032-]+$/, '')
    const start = m.index
    const token: Token = { word, start, unknown: false }
    tokens.push(token)
    if (word.length < 2) continue
    if (/\d/.test(text[start - 1] ?? '') || /\d/.test(text[start + word.length] ?? '')) continue
    if (/^https?:/i.test(text.slice(Math.max(0, start - 8), start + word.length))) continue
    if (text[start - 1] === '@') continue
    const plain = word.replace(APOS_RE, "'")
    const stem = plain.replace(/'s$/i, '')
    if (isKnownWord(word, known) || isKnownWord(plain, known) || isKnownWord(stem, known)) continue
    if (names.has(stem) || names.has(word)) continue
    if (accepts(spell, plain) || accepts(spell, stem)) continue
    if (/^\p{Lu}/u.test(word) && start > 0) {
      const before = text.slice(0, start).trimEnd()
      if (before && !/[.!?]["\u201D\u2019']?$/.test(before) && !/["\u201C\u2018]$/.test(before)) continue
    }
    if (written(spell, spellGb!, stem, text[start - 1] ?? '', text[start + word.length] ?? '')) continue
    // British spelling in American English is a choice, not a mistake.
    if (!british && accepts(spellGb!, stem)) { token.hint = true; continue }
    token.unknown = true
  }
  const skip = foreign(tokens, text, italic)
  const out: EngineIssue[] = []
  for (const { word, start, unknown, hint } of tokens) {
    if (hint) {
      // Accepted either way; the panel only mentions it when the American form is certain.
      const fix = american(word, spell)
      if (!fix) continue
      out.push({
        id: issueId(p, 'style', word), p, quote: word, replacement: fix, type: 'style',
        why: `British spelling. American English usually writes “${fix}”.`, start, fixes: [fix],
      })
    }
    if (!unknown || skip.has(start)) continue
    const plain = word.replace(APOS_RE, "'")
    const curly = word.includes('\u2019') || (!word.includes("'") && text.includes('\u2019'))
    // Keep the writer's own kind of apostrophe.
    const fixes = suggestions(plain, variant, spell).map((s) => (curly ? s.replace(/'/g, '\u2019') : s))
    out.push({
      id: issueId(p, 'spelling', word),
      p,
      quote: word,
      replacement: fixes[0] ?? word,
      type: 'spelling',
      why: fixes[0] ? `Did you mean “${fixes[0]}”?` : 'This word is not in the dictionary.',
      start,
      fixes,
    })
  }
  return out
}
