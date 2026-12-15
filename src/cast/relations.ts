import type { Character, ID, Relation, RelationType } from '../db/schema'
import { isDuplicateRelation } from '../db/characters'
import { normalizeName } from './names'
import type {
  DetectedRelationType, MatchedCandidate, ReviewRow, SuggestedRelation,
} from './types'

const ALLOWED = new Set<DetectedRelationType>([
  'parent', 'child', 'spouse', 'sibling', 'partner', 'rival', 'other',
])

export function mapDetectedRelation(
  fromKey: string,
  toKey: string,
  type: DetectedRelationType,
  label?: string,
): { fromKey: string; toKey: string; type: RelationType; label?: string } {
  if (type === 'child') {
    return { fromKey: toKey, toKey: fromKey, type: 'parent', label }
  }
  const t: RelationType = type === 'parent' || type === 'spouse' || type === 'sibling'
    || type === 'partner' || type === 'rival' || type === 'other'
    ? type
    : 'other'
  return { fromKey, toKey, type: t, label }
}

export function buildSuggestedRelations(
  rows: ReviewRow[],
  existing: Character[],
  existingRelations: Relation[],
): SuggestedRelation[] {
  const selected = rows.filter((r) => r.selected && r.action !== 'skip')
  const keyToName = new Map<string, string>()
  const keyToCharId = new Map<string, ID | 'pending'>()

  for (const r of selected) {
    keyToName.set(normalizeName(r.name), r.name)
    for (const a of r.aliases) keyToName.set(normalizeName(a), r.name)
    if (r.action === 'update' && r.matchId) {
      keyToCharId.set(normalizeName(r.name), r.matchId)
      for (const a of r.aliases) keyToCharId.set(normalizeName(a), r.matchId)
    } else {
      keyToCharId.set(normalizeName(r.name), 'pending')
      for (const a of r.aliases) keyToCharId.set(normalizeName(a), 'pending')
    }
  }
  for (const c of existing) {
    keyToName.set(normalizeName(c.name), c.name)
    keyToCharId.set(normalizeName(c.name), c.id)
    for (const a of c.aliases) {
      keyToName.set(normalizeName(a), c.name)
      keyToCharId.set(normalizeName(a), c.id)
    }
  }

  const out: SuggestedRelation[] = []
  const seen = new Set<string>()

  const sources: MatchedCandidate[] = selected
  for (const row of sources) {
    for (const rel of row.relations) {
      if (!ALLOWED.has(rel.type)) continue
      const mapped = mapDetectedRelation(
        normalizeName(row.name),
        normalizeName(rel.to),
        rel.type,
        rel.label,
      )
      const fromId = keyToCharId.get(mapped.fromKey)
      const toId = keyToCharId.get(mapped.toKey)
      if (!fromId || !toId) continue
      // both ends must be selected-or-existing
      const fromOk = fromId === 'pending' || existing.some((c) => c.id === fromId)
        || selected.some((r) => r.matchId === fromId || normalizeName(r.name) === mapped.fromKey)
      const toOk = toId === 'pending' || existing.some((c) => c.id === toId)
        || selected.some((r) => r.matchId === toId || normalizeName(r.name) === mapped.toKey)
      if (!fromOk || !toOk) continue

      const dedupeKey = `${mapped.fromKey}|${mapped.toKey}|${mapped.type}`
      if (seen.has(dedupeKey)) continue
      seen.add(dedupeKey)

      let duplicate = false
      if (fromId !== 'pending' && toId !== 'pending') {
        duplicate = isDuplicateRelation(existingRelations, fromId, toId, mapped.type)
      }

      out.push({
        id: dedupeKey,
        fromKey: mapped.fromKey,
        toKey: mapped.toKey,
        fromName: keyToName.get(mapped.fromKey) ?? mapped.fromKey,
        toName: keyToName.get(mapped.toKey) ?? mapped.toKey,
        type: mapped.type,
        label: mapped.label,
        selected: !duplicate,
        duplicate,
      })
    }
  }

  return out
}
