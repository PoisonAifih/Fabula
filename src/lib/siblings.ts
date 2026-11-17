import type { Character, ID, Relation, RelationType } from '../db/schema'

const HIERARCHY: RelationType[] = ['parent', 'adopted']

export function ordinalLabel(n: number): string {
  const v = n % 100
  if (v >= 11 && v <= 13) return `${n}th`
  switch (n % 10) {
    case 1: return `${n}st`
    case 2: return `${n}nd`
    case 3: return `${n}rd`
    default: return `${n}th`
  }
}

/**
 * Sort siblings oldest → youngest.
 * Key = birthOrder ?? autoRank (by birthTime asc, then createdAt).
 * On equal keys, manual birthOrder wins; then stable by id.
 */
export function sortSiblings<T extends Pick<Character, 'id' | 'birthOrder' | 'birthTime' | 'createdAt'>>(
  siblings: T[],
): T[] {
  const autoSorted = [...siblings].sort((a, b) => {
    const at = a.birthTime
    const bt = b.birthTime
    if (at != null && bt != null && at !== bt) return at - bt
    if (at != null && bt == null) return -1
    if (at == null && bt != null) return 1
    if (a.createdAt !== b.createdAt) return a.createdAt - b.createdAt
    return a.id.localeCompare(b.id)
  })
  const autoRank = new Map<ID, number>()
  autoSorted.forEach((c, i) => autoRank.set(c.id, i + 1))

  return [...siblings].sort((a, b) => {
    const ka = a.birthOrder ?? autoRank.get(a.id) ?? 0
    const kb = b.birthOrder ?? autoRank.get(b.id) ?? 0
    if (ka !== kb) return ka - kb
    const ma = a.birthOrder != null
    const mb = b.birthOrder != null
    if (ma !== mb) return ma ? -1 : 1
    return a.id.localeCompare(b.id)
  })
}

/** 1-based ordinal label per sibling in the sorted group. */
export function siblingOrdinals(
  siblings: Pick<Character, 'id' | 'birthOrder' | 'birthTime' | 'createdAt'>[],
): Map<ID, string> {
  const ordered = sortSiblings(siblings)
  const out = new Map<ID, string>()
  ordered.forEach((c, i) => out.set(c.id, ordinalLabel(i + 1)))
  return out
}

/** Characters who share a parent (or sibling link) with this one, including self. */
export function relatedSiblingGroup(
  characterId: ID,
  relations: Relation[],
  byId: Map<ID, Character>,
): Character[] {
  const parents = relations
    .filter((r) => HIERARCHY.includes(r.type) && r.toId === characterId)
    .map((r) => r.fromId)

  const ids = new Set<ID>([characterId])
  if (parents.length) {
    for (const r of relations) {
      if (HIERARCHY.includes(r.type) && parents.includes(r.fromId)) ids.add(r.toId)
    }
  } else {
    for (const r of relations) {
      if (r.type !== 'sibling') continue
      if (r.fromId === characterId) ids.add(r.toId)
      if (r.toId === characterId) ids.add(r.fromId)
    }
  }

  return [...ids].map((id) => byId.get(id)).filter((c): c is Character => !!c)
}
