import type { Character, Entity } from '../../db/schema'

/** Build the spelling allow-list from cast, places, and the project dictionary. */
export function buildKnownWords(opts: {
  characters?: Character[]
  entities?: Entity[]
  dictionary?: string[]
}): string[] {
  const set = new Set<string>()
  const add = (w: string | undefined | null) => {
    const t = (w ?? '').trim()
    if (!t) return
    set.add(t)
    set.add(t.toLowerCase())
    for (const part of t.split(/[\s-]+/)) {
      if (part.length >= 2) {
        set.add(part)
        set.add(part.toLowerCase())
      }
    }
  }
  for (const c of opts.characters ?? []) {
    add(c.name)
    for (const a of c.aliases) add(a)
  }
  for (const e of opts.entities ?? []) {
    add(e.name)
  }
  for (const w of opts.dictionary ?? []) add(w)
  return [...set]
}

export function isKnownWord(word: string, known: Set<string> | string[]): boolean {
  const set = known instanceof Set ? known : new Set(known)
  if (set.has(word) || set.has(word.toLowerCase())) return true
  return false
}
