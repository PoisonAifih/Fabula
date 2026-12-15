import type { Character } from '../db/schema'
import { fuzzyNameEqual, normalizeName } from './names'
import type { MatchKind, MatchedCandidate, MergedCandidate } from './types'

function characterLabels(c: Character): string[] {
  return [c.name, ...c.aliases].filter(Boolean)
}

function exactAgainst(labels: string[], name: string, aliases: string[]): boolean {
  const pool = [name, ...aliases].map(normalizeName)
  const existing = labels.map(normalizeName)
  return pool.some((p) => existing.includes(p))
}

export function matchAgainstExisting(
  candidates: MergedCandidate[],
  existing: Character[],
): MatchedCandidate[] {
  return candidates.map((cand) => {
    let exact: Character | undefined
    let possible: Character | undefined

    for (const ch of existing) {
      const labels = characterLabels(ch)
      if (exactAgainst(labels, cand.name, cand.aliases)) {
        exact = ch
        break
      }
      if (!possible) {
        const pool = [cand.name, ...cand.aliases]
        outer: for (const lab of labels) {
          for (const p of pool) {
            if (fuzzyNameEqual(lab, p)) {
              possible = ch
              break outer
            }
          }
        }
      }
    }

    if (exact) {
      return {
        ...cand,
        matchKind: 'exact' as MatchKind,
        matchId: exact.id,
        matchName: exact.name,
      }
    }
    if (possible) {
      return {
        ...cand,
        matchKind: 'possible' as MatchKind,
        matchId: possible.id,
        matchName: possible.name,
      }
    }
    return { ...cand, matchKind: 'new' as MatchKind }
  })
}
