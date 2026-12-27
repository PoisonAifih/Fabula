/**
 * Picks between words that are easy to mix up, and between forms of a verb, with
 * a small model trained by scripts/grammar-train.ts. It only chooses among fixed
 * words; it cannot write text.
 */
import type { EngineIssue } from '../../../db/schema'
import { issueId } from '../../paragraphs'
import { dialogueRanges, offsetInRanges } from '../dialogue'
import type { GrammarSettings, RuleFamily } from '../settings'
import {
  BASE, bucket, features, GERUND, PARTICIPLE, PAST, SETS, THIRD, tokenize, verbFeatures, type Token,
} from './features'

type Head = { bits: number; classes: number; scale: number; weights: Int8Array }
type Model = { sets: Head[]; verbs: string[][]; surface: Map<string, { verb: number; form: number }> }

let loading: Promise<Model> | null = null

function parse(data: Uint8Array): Model {
  const size = new DataView(data.buffer, data.byteOffset).getUint32(0, true)
  const header = JSON.parse(new TextDecoder().decode(data.subarray(4, 4 + size))) as {
    sets: Omit<Head, 'weights'>[]
    verbs: string[][]
  }
  let at = data.byteOffset + 4 + size
  const sets = header.sets.map((h) => {
    const length = (1 << h.bits) * h.classes
    const weights = new Int8Array(data.buffer, at, length)
    at += length
    return { ...h, weights }
  })
  const claimed = new Map<string, number>()
  for (const forms of header.verbs) for (const f of new Set(forms)) claimed.set(f, (claimed.get(f) ?? 0) + 1)
  const surface: Model['surface'] = new Map()
  header.verbs.forEach((forms, verb) => {
    forms.forEach((f, form) => {
      if (claimed.get(f) === 1 && !surface.has(f)) surface.set(f, { verb, form })
    })
  })
  return { sets, verbs: header.verbs, surface }
}

async function load(): Promise<Model> {
  if (typeof process !== 'undefined' && !!process.versions?.node && typeof document === 'undefined') {
    const { loadNodeModel } = await import(/* @vite-ignore */ new URL('../dictLoaderNode.ts', import.meta.url).href)
    return parse(await loadNodeModel())
  }
  const { default: url } = await import('./weights.bin?url')
  const res = await fetch(url)
  if (!res.ok) throw new Error('Failed to load the word-choice model')
  return parse(new Uint8Array(await res.arrayBuffer()))
}

function chances(head: Head, names: string[]): number[] {
  const z = Array<number>(head.classes).fill(0)
  for (const name of names) {
    const row = bucket(name, head.bits) * head.classes
    for (let k = 0; k < head.classes; k++) z[k]! += head.weights[row + k]! * head.scale
  }
  const max = Math.max(...z)
  const exp = z.map((v) => Math.exp(v - max))
  const total = exp.reduce((a, b) => a + b, 0)
  return exp.map((v) => v / total)
}

/** How sure the model must be before it speaks, per set; chosen on the tune books. */
const SURE = [0.97, 0.97, 0.97, 0.97, 0.97, 0.98, 0.98, 0.98, 0.98, 0.99, 0.995]
const SURE_VERB = 0.9
/** A verb is only questioned when the written form is this unlikely. */
const RARE_VERB = 0.05

const RULE: RuleFamily[] = [
  'confusedWords', 'itsIts', 'yourYoure', 'thenThan', 'confusedWords', 'confusedWords',
  'confusedWords', 'confusedWords', 'confusedWords', 'simpleAgreement', 'simpleAgreement',
]

const MEANING: Record<string, string> = {
  their: '“Their” shows that something belongs to them.',
  there: '“There” points to a place, or says that something exists.',
  "they're": '“They’re” is short for “they are”.',
  its: '“Its” shows that something belongs to it.',
  "it's": '“It’s” is short for “it is” or “it has”.',
  your: '“Your” shows that something belongs to you.',
  "you're": '“You’re” is short for “you are”.',
  then: '“Then” is about time or what comes next.',
  than: '“Than” is for comparing.',
  to: '“To” goes before a place or a verb.',
  too: '“Too” means also, or more than enough.',
  lose: '“Lose” means to stop having something.',
  loose: '“Loose” means not tight.',
  passed: '“Passed” is something that was done.',
  past: '“Past” means gone by, or beyond.',
  affect: '“Affect” is usually the verb.',
  effect: '“Effect” is usually the result.',
  "who's": '“Who’s” is short for “who is” or “who has”.',
  whose: '“Whose” asks who something belongs to.',
}

const MODAL = new Set(['to', 'will', 'would', 'can', 'could', 'shall', 'should', 'may', 'might', 'must', 'do', 'does', 'did',
  "don't", "doesn't", "didn't", "can't", "couldn't", "won't", "wouldn't", "shouldn't", "i'll", "you'll", "he'll", "she'll", "we'll", "they'll"])
const HAVE = new Set(['has', 'have', 'had', "haven't", "hasn't", "hadn't", "i've", "you've", "we've", "they've"])
const BEFORE_ING = new Set(['about', 'without', 'of', 'for', 'by', 'before', 'after', 'from'])
const OBJECT = new Set(['a', 'an', 'the', 'another', 'some', 'any', 'my', 'your', 'his', 'her', 'our', 'their', 'its',
  'it', 'them', 'him', 'me', 'us', 'this', 'that', 'these', 'those',
  'anyone', 'anything', 'someone', 'something', 'anybody', 'somebody'])
const SKIPPED = new Set(['not', 'never', 'just', 'ever', 'always', 'also', 'really', 'only', 'even', 'still'])
/** After these, “she go” can be right: “does she go”, “if she go”, “let it go”. */
const PLAIN_AFTER = new Set([...MODAL, 'let', 'make', 'makes', 'made', 'help', 'helped', 'see', 'saw', 'hear', 'heard',
  'watch', 'watched', 'feel', 'felt', 'that', 'if', 'though', 'lest', 'whether', 'and', 'or', 'nor'])

/** Is a different form of the verb possible here at all? Tense is left to the writer. */
function allowed(tokens: Token[], i: number, from: number, to: number, forms: string[]): boolean {
  let j = i - 1
  while (j >= 0 && SKIPPED.has(tokens[j]!.low)) j--
  const prev = tokens[j]?.low ?? ''
  const before = tokens[j - 1]?.low ?? ''
  const next = tokens[i + 1]?.low ?? ''
  if (to === BASE) {
    // “A reaction to meeting someone” is right as it stands.
    if (from === GERUND && prev === 'to') return false
    if (MODAL.has(prev)) return from !== PAST || prev !== 'to'
    return from === THIRD && /^(i|you|we|they)$/.test(prev) && !/^(of|and|or|nor|than)$/.test(before)
  }
  if (to === THIRD) return from === BASE && /^(he|she|it)$/.test(prev) && !PLAIN_AFTER.has(before)
  if (to === GERUND) return BEFORE_ING.has(prev) && OBJECT.has(next)
  // After “have”, an -s form is usually a plural noun: “would have spies”.
  if (to === PARTICIPLE || (to === PAST && forms[PAST] === forms[PARTICIPLE])) {
    return HAVE.has(prev) && (from === BASE || from === PAST)
  }
  return to === PAST && from === PARTICIPLE && /^(i|he|she|we|they|you)$/.test(prev)
}

export async function modelChecks(p: number, text: string, settings: GrammarSettings): Promise<EngineIssue[]> {
  const { rules } = settings
  if (!rules.confusedWords && !rules.itsIts && !rules.yourYoure && !rules.thenThan && !rules.simpleAgreement) return []
  loading ??= load()
  const model = await loading
  const tokens = tokenize(text)
  const dialogue = settings.checkDialogue ? [] : dialogueRanges(text)
  const out: EngineIssue[] = []
  const add = (t: Token, word: string, why: string) => {
    // Keep the writer's own kind of apostrophe.
    let fix = text.includes('\u2019') ? word.replace(/'/g, '\u2019') : word
    if (t.text[0] !== t.text[0]!.toLowerCase()) fix = fix[0]!.toUpperCase() + fix.slice(1)
    out.push({
      id: issueId(p, 'grammar', t.text), p, quote: t.text, replacement: fix, type: 'grammar',
      why, start: t.start, fixes: [fix],
    })
  }

  tokens.forEach((t, i) => {
    if (offsetInRanges(t.start, dialogue)) return
    const set = SETS.findIndex((words) => words.includes(t.low))
    if (set >= 0) {
      if (!rules[RULE[set]!]) return
      // “It’s way past midnight” is “way” meaning “far”.
      if (t.low === "it's" && /^\S+\s+way\s+(past|too|more|less|beyond|over|off|better|worse|ahead|behind)\b/i.test(text.slice(t.start))) return
      // “If he were”, “as though it were”: right after a wish or a supposition.
      if (t.low === 'were' && /\b(if|though|wish\w*|as|unless|whether|suppose|supposing|lest|would rather)\b[^.!?;]{0,40}$/i.test(text.slice(0, t.start))) return
      // “Mr. Hurst and Mr. Bingley were”, “overtures of good will are”: the subject is further off.
      if (/^(is|are|was|were)$/.test(t.low)
        && tokens.slice(Math.max(0, i - 7), i).some((x) => x.low === 'and' || x.low === 'of' || x.low === 'or')) return
      const chance = chances(model.sets[set]!, features(tokens, i))
      const best = chance.indexOf(Math.max(...chance))
      const word = SETS[set]![best]!
      if (word === t.low || chance[best]! < SURE[set]!) return
      add(t, word, MEANING[word] ?? `The words around it call for “${word}”.`)
      return
    }
    const verb = rules.simpleAgreement ? model.surface.get(t.low) : undefined
    if (!verb) return
    const forms = model.verbs[verb.verb]!
    const chance = chances(model.sets[SETS.length]!, verbFeatures(tokens, i, forms[BASE]!))
    // Only forms the grammar around it leaves open are compared with what was written.
    const open = chance.map((_, k) => k).filter((k) => forms[k] !== t.low && allowed(tokens, i, verb.form, k, forms))
    if (!open.length) return
    const best = open.reduce((a, k) => (chance[k]! > chance[a]! ? k : a))
    const mine = chance[verb.form]!
    if (mine > RARE_VERB || chance[best]! / (chance[best]! + mine) < SURE_VERB) return
    const word = forms[best]!
    add(t, word, `The words around it call for “${word}”, a different form of the same verb.`)
  })
  return out
}
