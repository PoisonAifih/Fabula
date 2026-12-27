import type { Character, ID } from '../db/schema'
import { normalizeName } from './names'
import type { MergedCandidate } from './types'

const STOP = new Set([
  'the', 'a', 'an', 'and', 'or', 'but', 'if', 'then', 'so', 'as', 'of', 'in', 'on', 'at', 'to',
  'for', 'from', 'with', 'by', 'about', 'into', 'over', 'after', 'before', 'between', 'under',
  'he', 'she', 'it', 'they', 'we', 'you', 'i', 'his', 'her', 'their', 'our', 'your', 'my',
  'this', 'that', 'these', 'those', 'there', 'here', 'when', 'where', 'what', 'who', 'whom',
  'which', 'while', 'though', 'although', 'because', 'since', 'until', 'unless', 'than',
  'yes', 'no', 'not', 'nor', 'also', 'just', 'only', 'even', 'still', 'already', 'yet',
  'said', 'says', 'asked', 'replied', 'thought', 'looked', 'went', 'came', 'one', 'two',
  'chapter', 'prologue', 'epilogue', 'part', 'book', 'page',
  'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday',
  'january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september',
  'october', 'november', 'december',
  'christmas', 'easter', 'halloween', 'english', 'latin', 'okay', 'god',
])

/** Capitalised in front of a name, but not one. */
const TITLES = new Set([
  'mr', 'mrs', 'ms', 'miss', 'mister', 'madam', 'madame', 'sir', 'dr', 'doctor', 'professor', 'prof',
  'lord', 'lady', 'king', 'queen', 'prince', 'princess', 'duke', 'duchess', 'captain', 'colonel',
  'major', 'sergeant', 'general', 'lieutenant', 'officer', 'detective', 'inspector', 'headmaster',
  'headmistress', 'master', 'mistress', 'father', 'mother', 'brother', 'sister', 'mum', 'mom', 'dad',
  'uncle', 'aunt', 'auntie', 'grandma', 'grandpa', 'granny', 'saint',
])

/** Words that people do: next to a name, they show it belongs to someone. */
const PEOPLE_VERB = /^(?:said|says|asked|asks|replied|whispered|shouted|muttered|murmured|answered|nodded|smiled|laughed|grinned|sighed|shrugged|frowned|thought|looked|turned|walked|stood|sat|ran|shook|felt|knew|wanted|glanced|stared|yelled|snapped|cried|added|agreed|continued|began)$/

const WORD = /\p{L}[\p{L}\p{M}'\u2019]*/gu
const CONTRACTION = /(?:n't|'(?:ve|ll|re|d|m))$/i

export type NameHints = {
  /** An everyday word in lower case, such as "within" or "witchcraft". */
  isWord?: (lower: string) => boolean
  /** What a word list already knows about it. */
  known?: (word: string) => 'person' | 'other' | undefined
}

type Seen = {
  display: string
  total: number
  /** Capitalised in the middle of a sentence, where a capital means something. */
  inside: number
  /** Of those, how many follow "the", "a", "in" or "at": more like a place or a thing. */
  thing: number
  /** Next to a title or a verb that people do. */
  person: number
  chapterId: ID
  chapterTitle: string
}

function isName(seen: Seen, lower: number, hints: NameHints): boolean {
  const word = seen.display
  if (seen.total < 2) return false
  if (seen.person >= 2 && seen.person * 4 >= seen.thing) return true
  const known = hints.known?.(word)
  if (known === 'other') return false
  if (seen.thing * 2 > seen.inside) return false
  // An everyday word, or one also written small, needs far more proof than an unusual one.
  const everyday = lower > 0 || (known !== 'person' && !!hints.isWord?.(word.toLowerCase()))
  if (everyday) return seen.inside >= 3 && seen.inside > lower
  return seen.inside >= 1 || seen.total >= 3
}

/** Capitalised words written side by side, such as "Gilderoy Lockhart". */
type Run = { words: string[]; display: string; total: number; first: number; chapterId: ID; chapterTitle: string }

const LONGEST_NAME = 4

/** "Harry Potter" within "Harry James Potter", but not "James Potter", who is someone else. */
function shortens(short: string[], long: string[]): boolean {
  if (short.length < 2 || short.length >= long.length || short[0] !== long[0]) return false
  return short[short.length - 1] === long[long.length - 1] || short.every((w, i) => w === long[i])
}

/** People's names, guessed from how capitalised words are used. */
export function offlineDetectNames(
  texts: { chapterId: ID; chapterTitle: string; text: string }[],
  existing: Character[],
  hints: NameHints = {},
): MergedCandidate[] {
  const existingNorm = new Set(
    existing.flatMap((c) => [c.name, ...c.aliases].map(normalizeName)).filter(Boolean),
  )
  const existingFull = [...existingNorm].map((n) => n.split(/[\s-]+/)).filter((w) => w.length > 1)
  const existingParts = new Set(existingFull.flat())
  const runs = new Map<string, Run>()
  let order = 0
  const names = new Map<string, Seen>()
  const small = new Map<string, number>()

  for (const block of texts) {
    let before = ''
    let beforeEnd = 0
    let run: { words: string[]; display: string } | null = null
    const endRun = () => {
      if (run && run.words.length <= LONGEST_NAME) {
        const key = run.words.join(' ')
        const seen = runs.get(key) ?? {
          ...run, total: 0, first: order++, chapterId: block.chapterId, chapterTitle: block.chapterTitle,
        }
        seen.total++
        runs.set(key, seen)
      }
      run = null
    }
    const words = [...block.text.matchAll(WORD)]
    words.forEach((m, i) => {
      const plain = m[0].replace(/\u2019/g, "'").replace(/'+$/, '')
      const previous = before
      const gap = block.text.slice(beforeEnd, m.index)
      before = plain.toLowerCase()
      beforeEnd = m.index + m[0].length
      const joined = /^(?:[ \t]+|-)$/.test(gap)
      if (!joined) endRun()
      if (CONTRACTION.test(plain)) {
        endRun()
        return
      }
      const raw = plain.replace(/'s$/i, '')
      if (/^\p{Ll}/u.test(raw)) {
        endRun()
        const key = raw.toLowerCase()
        small.set(key, (small.get(key) ?? 0) + 1)
        return
      }
      const low = raw.toLowerCase()
      if (!/^\p{Lu}(?:'\p{Lu})?\p{Ll}[\p{L}\p{M}]*$/u.test(raw) || STOP.has(low) || TITLES.has(low)) {
        endRun()
        return
      }
      const key = low
      if (run) {
        run.words.push(low)
        run.display += gap.replace(/[ \t]+/, ' ') + raw
      } else {
        run = { words: [low], display: raw }
      }
      // "Harry's Nimbus" is a thing he owns, not a name.
      if (raw !== plain) endRun()

      const seen = names.get(key) ?? {
        display: raw, total: 0, inside: 0, thing: 0, person: 0,
        chapterId: block.chapterId, chapterTitle: block.chapterTitle,
      }
      names.set(key, seen)
      seen.total++
      const titled = TITLES.has(previous) && /^\.?\s+$/.test(gap)
      const inside = !!previous && /^[,;:]?["\u201D\u2019')]*[ \t]+$/.test(gap)
      if (inside) seen.inside++
      if (inside && /^(?:the|a|an|in|at)$/.test(previous)) seen.thing++
      const next = words[i + 1]
      const follows = !!next && /^[ \t]+$/.test(block.text.slice(beforeEnd, next.index)) && PEOPLE_VERB.test(next[0])
      const precedes = inside && /^(?:said|asked|replied|whispered|shouted|muttered|murmured|answered|yelled|snapped|cried|added)$/.test(previous)
      if (titled || follows || precedes) seen.person++
    })
    endRun()
  }

  const everyday = (word: string) => small.has(word)
    || (hints.known?.(names.get(word)!.display) !== 'person' && !!hints.isWord?.(word))
  const alone = new Set(
    [...names].filter(([key, v]) => isName(v, small.get(key) ?? 0, hints)).map(([key]) => key),
  )
  const isPerson = (word: string) => {
    const seen = names.get(word)!
    return alone.has(word) && (seen.person > 0 || hints.known?.(seen.display) === 'person')
  }
  const isFullName = ({ words, total }: Run) => {
    if (words.length < 2 || !words.some((w) => alone.has(w))) return false
    return words.every((word, i) => {
      if (alone.has(word)) return true
      if (!everyday(word)) return hints.known?.(names.get(word)!.display) !== 'other'
      // "Sirius Black", "Lily Potter": an everyday word can be in a name, once it has been seen there twice.
      if (total < 2) return false
      if (i === words.length - 1) return isPerson(words[0])
      return i === 0 && !small.has(word) && alone.has(words[words.length - 1])
    })
  }

  // "Later Harry Potter": a sentence opener has a capital of its own, so it is let go.
  for (const run of [...runs.values()]) {
    let { words, display } = run
    while (words.length > 1 && !alone.has(words[0]) && !names.get(words[0])!.inside) {
      display = display.slice(words[0].length + 1)
      words = words.slice(1)
    }
    if (words === run.words) continue
    runs.delete(run.words.join(' '))
    const key = words.join(' ')
    const rest = runs.get(key)
    if (!rest) runs.set(key, { ...run, words, display })
    else {
      rest.total += run.total
      if (run.first < rest.first) {
        Object.assign(rest, { first: run.first, chapterId: run.chapterId, chapterTitle: run.chapterTitle })
      }
    }
  }

  // The longest form of each full name, with its shorter forms kept as other names for it.
  const people: { run: Run; forms: Run[] }[] = []
  const complete = [...runs.values()].filter(isFullName)
  // One stray "San Francisco Internet" must not swallow a well-known "San Francisco".
  const full = complete
    .filter((run) => run.total > 1 || !complete.some((x) => (
      x.total >= 3 && x.words.length < run.words.length && x.words.every((w, i) => w === run.words[i])
    )))
    .sort((a, b) => b.words.length - a.words.length || b.total - a.total)
  for (const run of full) {
    const longer = people.filter((p) => shortens(run.words, p.run.words))
    if (longer.length === 1) longer[0].forms.push(run)
    else if (!longer.length) people.push({ run, forms: [] })
  }
  const owners = new Map<string, Run[]>()
  for (const { run } of people) {
    for (const word of new Set(run.words)) owners.set(word, [...(owners.get(word) ?? []), run])
  }
  /** Who a name on its own means: its only owner, or the only one it is the first name of. */
  const ownerOf = (word: string) => {
    const all = owners.get(word) ?? []
    const named = all.filter((run) => run.words[0] === word)
    return all.length === 1 ? all[0] : named.length === 1 ? named[0] : undefined
  }

  const out: MergedCandidate[] = []
  const add = (found: Pick<Run, 'display' | 'chapterId' | 'chapterTitle'>, mentions: number, aliases: string[] = []) => {
    out.push({
      id: `off_${normalizeName(found.display)}`,
      name: found.display,
      aliases,
      role: '',
      importance: mentions >= 5 ? 'minor' : 'mention',
      evidence: [],
      facts: [],
      relations: [],
      firstChapterId: found.chapterId,
      firstChapterTitle: found.chapterTitle,
      mentions,
    })
  }

  for (const { run, forms } of people) {
    const words = run.words
    if (existingFull.some((w) => w.join(' ') === words.join(' ') || shortens(words, w) || shortens(w, words))) continue
    // A surname the family shares says nothing about which of them is meant.
    const own = words.flatMap((word) => {
      const single = ownerOf(word) === run && !existingParts.has(word) ? runs.get(word) : undefined
      return single ? [single] : []
    })
    const seen = [run, ...forms, ...own]
    const first = seen.reduce((x, y) => (y.first < x.first ? y : x))
    add(
      { display: run.display, chapterId: first.chapterId, chapterTitle: first.chapterTitle },
      seen.reduce((n, x) => n + x.total, 0),
      [...forms, ...own.filter((x) => alone.has(x.words[0]))].map((x) => x.display),
    )
  }
  for (const key of alone) {
    // Part of a fuller name, here or in the cast already.
    if (owners.has(key) || existingNorm.has(key) || existingParts.has(key)) continue
    const seen = names.get(key)!
    add(seen, seen.total)
  }
  out.sort((a, b) => b.mentions - a.mentions || a.name.localeCompare(b.name))
  return out
}

/** Word lists that tell names from everyday words. Without them the guess is rougher. */
export async function loadNameHints(): Promise<NameHints> {
  try {
    const [{ loadWordLookup }, { default: nlp }] = await Promise.all([
      import('../editor/nlp/spelling'),
      import('compromise'),
    ])
    const isWord = await loadWordLookup()
    return {
      isWord,
      known: (word) => {
        const doc = nlp(word)
        if (doc.has('(#Person|#FirstName)')) return 'person'
        return doc.has('(#Place|#Demonym|#Organization|#Date)') ? 'other' : undefined
      },
    }
  } catch {
    return {}
  }
}
