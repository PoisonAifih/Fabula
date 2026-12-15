import { mergeAliasLists, namesReferToSame, normalizeName, pickFullestName } from './names'
import type { ChunkCharacter, Importance, MergedCandidate } from './types'

const RANK: Record<Importance, number> = { mention: 0, minor: 1, major: 2 }

function higherImportance(a: Importance, b: Importance): Importance {
  return RANK[a] >= RANK[b] ? a : b
}

function newId() {
  return `c_${Math.random().toString(36).slice(2, 10)}${Date.now().toString(36)}`
}

export function mergeChunkCharacters(rows: ChunkCharacter[]): MergedCandidate[] {
  const groups: MergedCandidate[] = []

  for (const row of rows) {
    const hit = groups.find((g) => namesReferToSame(g.name, row.name, g.aliases, row.aliases))
    if (!hit) {
      groups.push({
        id: newId(),
        name: row.name.trim(),
        aliases: [...new Set(row.aliases.map((a) => a.trim()).filter(Boolean))],
        role: row.role.trim(),
        importance: row.importance,
        evidence: row.evidence
          ? [{ quote: row.evidence, chapterId: row.chapterId, chapterTitle: row.chapterTitle }]
          : [],
        facts: [...row.facts],
        relations: [...row.relations],
        firstChapterId: row.chapterId,
        firstChapterTitle: row.chapterTitle,
        mentions: 1,
      })
      continue
    }

    const priorName = hit.name
    hit.name = pickFullestName([hit.name, row.name])
    hit.aliases = mergeAliasLists(hit.name, [hit.aliases, row.aliases, [row.name, priorName]])
      .filter((a) => normalizeName(a) !== normalizeName(hit.name))
    if (row.role && (!hit.role || row.role.length > hit.role.length)) hit.role = row.role
    hit.importance = higherImportance(hit.importance, row.importance)
    hit.mentions += 1
    if (row.evidence) {
      const q = row.evidence
      if (!hit.evidence.some((e) => e.quote === q) && hit.evidence.length < 3) {
        hit.evidence.push({
          quote: q,
          chapterId: row.chapterId,
          chapterTitle: row.chapterTitle,
        })
      }
    }
    for (const f of row.facts) {
      if (f && !hit.facts.includes(f)) hit.facts.push(f)
    }
    for (const r of row.relations) {
      if (!hit.relations.some((x) =>
        normalizeName(x.to) === normalizeName(r.to) && x.type === r.type
      )) {
        hit.relations.push(r)
      }
    }
  }

  return groups
}
