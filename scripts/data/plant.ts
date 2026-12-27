/**
 * Puts one known mistake into a correct human-written paragraph, by fixed rules
 * and a seeded generator. No wording is invented: words are swapped, cut or doubled.
 */
import type { Para } from './corpus'
import { random } from './corpus'

export type Planted = {
  text: string
  italic: [number, number][]
  /** The changed span in the new text, and what stood there before. */
  start: number
  end: number
  original: string
  family: Family
}

export type Family = 'spelling' | 'confused' | 'apostrophe' | 'verb' | 'article' | 'repeated' | 'other'

type Change = { start: number; end: number; with: string }

const CONFUSED: Record<string, string[]> = {
  their: ['there', 'they’re'], there: ['their'], 'they’re': ['their', 'there'],
  its: ['it’s'], 'it’s': ['its'], your: ['you’re'], 'you’re': ['your'],
  then: ['than'], than: ['then'], to: ['too'], too: ['to'], lose: ['loose'], loose: ['lose'],
  passed: ['past'], past: ['passed'], affect: ['effect'], effect: ['affect'],
  'who’s': ['whose'], whose: ['who’s'],
}

const AGREE: Record<string, string> = {
  is: 'are', are: 'is', was: 'were', were: 'was', has: 'have', have: 'has', does: 'do', do: 'does',
  'doesn’t': 'don’t', 'don’t': 'doesn’t', 'wasn’t': 'weren’t', 'weren’t': 'wasn’t',
}

const sameCase = (from: string, to: string) => (
  from[0] === from[0]!.toUpperCase() ? to[0]!.toUpperCase() + to.slice(1) : to
)

/** Every place where one kind of mistake could go. */
function places(text: string, family: Family, rand: () => number): Change[] {
  const out: Change[] = []
  const each = (re: RegExp, make: (m: RegExpExecArray) => Change | null) => {
    let m: RegExpExecArray | null
    while ((m = re.exec(text))) {
      const change = make(m)
      if (change) out.push(change)
    }
  }
  const word = (m: RegExpExecArray, group: number, value: string): Change => {
    const start = m.index + m[0].lastIndexOf(m[group]!)
    return { start, end: start + m[group]!.length, with: value }
  }
  const curly = (s: string) => s.replace(/'/g, '’')
  if (family === 'confused') {
    each(/(?<![\p{L}’'-])[\p{L}]+([’'][\p{L}]+)?(?![\p{L}’'-])/gu, (m) => {
      const list = CONFUSED[curly(m[0]).toLowerCase()]
      if (!list) return null
      let to = list[Math.floor(rand() * list.length)]!
      if (m[0].includes("'") || !text.includes('’')) to = to.replace('’', "'")
      return { start: m.index, end: m.index + m[0].length, with: sameCase(m[0], to) }
    })
  } else if (family === 'apostrophe') {
    each(/(?<![\p{L}])(\p{L}+n[’']t|I[’']m|I[’']ve|\p{L}+[’']re|\p{L}+[’']ll)(?![\p{L}])/gu, (m) => {
      const bare = m[0].replace(/[’']/, '')
      // “we’ll” without its mark is another real word; leave those out.
      return /^(well|ill|shell|hell|were|wont|cant|Ill|Well|Were)$/i.test(bare) ? null
        : { start: m.index, end: m.index + m[0].length, with: bare }
    })
  } else if (family === 'verb') {
    each(/\b(?:[Hh]e|[Ss]he|[Ii]t|[Tt]hey|[Ww]e) ([\p{L}’']+)(?![\p{L}’'])/gu, (m) => {
      const subject = m[0].split(' ')[0]!.toLowerCase()
      const singular = /^(he|she|it)$/.test(subject)
      const verb = curly(m[1]!).toLowerCase()
      const swap = AGREE[verb]
      const isSingular = /^(is|was|has|does|doesn’t|wasn’t)$/.test(verb)
      if (swap && isSingular === singular) return word(m, 1, m[1]!.includes("'") ? swap.replace('’', "'") : swap)
      if (singular && /^[a-z]{3,}[bdgkmnprtw]s$/.test(m[1]!)) return word(m, 1, m[1]!.slice(0, -1))
      return null
    })
    each(/\b(?:could|would|should|must|might|will|can) ([a-z]{3,}[bdgkmnprtw])(?![\p{L}’'])/gu, (m) => word(m, 1, `${m[1]}s`))
    // A verb after “about”, “without” and the like takes -ing; cut it back.
    each(/\b(?:about|without|before|after|of) ([a-z]{3,}(?:[lkntw]|rd))ing(?![\p{L}’'])/gu, (m) => {
      const start = m.index + m[0].lastIndexOf(m[1]!)
      return { start, end: start + m[1]!.length + 3, with: m[1]! }
    })
  } else if (family === 'article') {
    each(/\b([Aa]n?)(?= \p{L})/gu, (m) => word(m, 1, m[1]!.length === 1 ? `${m[1]}n` : m[1]![0]!))
  } else if (family === 'repeated') {
    each(/(?<=[a-z,] )(the|a|to|of|and|in|was|he|she|it|on|for)(?= [a-z])/g, (m) => ({
      start: m.index, end: m.index + m[0].length, with: `${m[0]} ${m[0]}`,
    }))
  } else if (family === 'spelling') {
    each(/(?<![\p{L}’'-])[a-z]{5,}(?![\p{L}’'-])/gu, (m) => {
      const w = m[0]
      const i = 1 + Math.floor(rand() * (w.length - 3))
      const kind = Math.floor(rand() * 3)
      const bad = kind === 0 ? w.slice(0, i) + w[i + 1] + w[i] + w.slice(i + 2)
        : kind === 1 ? w.slice(0, i) + w.slice(i + 1)
          : w.slice(0, i) + w[i] + w.slice(i)
      return bad === w ? null : { start: m.index, end: m.index + w.length, with: bad }
    })
  }
  return out
}

const FAMILIES: Family[] = ['spelling', 'confused', 'apostrophe', 'verb', 'article', 'repeated']

/** `count` paragraphs with one mistake each, spread evenly over the families. */
export function plant(paras: Para[], count: number, seed: number): Planted[] {
  const rand = random(seed)
  const pool = paras.filter((p) => p.text.length > 40 && p.text.length < 900)
  for (let i = pool.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1))
    ;[pool[i], pool[j]] = [pool[j]!, pool[i]!]
  }
  const out: Planted[] = []
  const want = FAMILIES.map(() => 0)
  for (const para of pool) {
    if (out.length >= count) break
    // Try the family that is furthest behind first.
    const order = FAMILIES.map((_, i) => i).sort((a, b) => want[a]! - want[b]!)
    for (const f of order) {
      const found = places(para.text, FAMILIES[f]!, rand)
      if (!found.length) continue
      const c = found[Math.floor(rand() * found.length)]!
      const delta = c.with.length - (c.end - c.start)
      out.push({
        text: para.text.slice(0, c.start) + c.with + para.text.slice(c.end),
        italic: para.italic.map(([a, b]) => (a >= c.end ? [a + delta, b + delta] : [a, b])),
        start: c.start,
        end: c.start + c.with.length,
        original: para.text.slice(c.start, c.end),
        family: FAMILIES[f]!,
      })
      want[f]!++
      break
    }
  }
  return out
}
