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

/** People's names, guessed from how capitalised words are used. */
export function offlineDetectNames(
  texts: { chapterId: ID; chapterTitle: string; text: string }[],
  existing: Character[],
  hints: NameHints = {},
): MergedCandidate[] {
  const existingNorm = new Set(
    existing.flatMap((c) => [c.name, ...c.aliases].map(normalizeName)).filter(Boolean),
  )
  const names = new Map<string, Seen>()
  const small = new Map<string, number>()

  for (const block of texts) {
    let before = ''
    let beforeEnd = 0
    const words = [...block.text.matchAll(WORD)]
    words.forEach((m, i) => {
      const plain = m[0].replace(/\u2019/g, "'").replace(/'+$/, '')
      const previous = before
      const gap = block.text.slice(beforeEnd, m.index)
      before = plain.toLowerCase()
      beforeEnd = m.index + m[0].length
      if (CONTRACTION.test(plain)) return
      const raw = plain.replace(/'s$/i, '')
      if (/^\p{Ll}/u.test(raw)) {
        const key = raw.toLowerCase()
        small.set(key, (small.get(key) ?? 0) + 1)
        return
      }
      const low = raw.toLowerCase()
      if (!/^\p{Lu}(?:'\p{Lu})?\p{Ll}[\p{L}\p{M}]*$/u.test(raw) || STOP.has(low) || TITLES.has(low)) return
      const key = normalizeName(raw)
      if (!key || existingNorm.has(key)) return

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
  }

  const out: MergedCandidate[] = []
  for (const [key, v] of names) {
    if (!isName(v, small.get(v.display.toLowerCase()) ?? 0, hints)) continue
    out.push({
      id: `off_${key}`,
      name: v.display,
      aliases: [],
      role: '',
      importance: v.total >= 5 ? 'minor' : 'mention',
      evidence: [],
      facts: [],
      relations: [],
      firstChapterId: v.chapterId,
      firstChapterTitle: v.chapterTitle,
      mentions: v.total,
    })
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
