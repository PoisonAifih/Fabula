import { db, newId } from '../db/db'
import { isDuplicateRelation } from '../db/characters'
import type { Character, ID, Project, Relation } from '../db/schema'
import { fromDisplayYear } from '../lib/time'
import { mergeAliasLists, normalizeName } from './names'
import type { ApplySummary, ReviewRow, SuggestedRelation } from './types'

const BORN = /\bborn\s+(?:in\s+)?(\d{1,4})\b/i
const DIED = /\b(?:died|death)\s+(?:in\s+)?(\d{1,4})\b/i

export function parseVitalYears(
  facts: string[],
  project: Pick<Project, 'calendarYear'>,
): { birthTime?: number; deathTime?: number; leftover: string[] } {
  let birthTime: number | undefined
  let deathTime: number | undefined
  const leftover: string[] = []
  for (const f of facts) {
    const b = f.match(BORN)
    const d = f.match(DIED)
    if (b && birthTime == null) {
      birthTime = fromDisplayYear(Number(b[1]), project)
      continue
    }
    if (d && deathTime == null) {
      deathTime = fromDisplayYear(Number(d[1]), project)
      continue
    }
    leftover.push(f)
  }
  return { birthTime, deathTime, leftover }
}

function buildBio(
  facts: string[],
  chapterTitle: string,
  existingBio: string,
  mode: 'create' | 'update',
): string {
  const bullets = facts.map((f) => `• ${f}`).join('\n')
  if (mode === 'create') {
    const first = `First appears in ${chapterTitle}`
    return [bullets, first].filter(Boolean).join('\n')
  }
  const block = ['From the story:', bullets].filter(Boolean).join('\n')
  if (!existingBio.trim()) return block
  if (existingBio.includes('From the story:')) {
    return bullets ? `${existingBio.trim()}\n${bullets}` : existingBio.trim()
  }
  return `${existingBio.trim()}\n\n${block}`
}

export async function applyDetectResults(opts: {
  project: Project
  rows: ReviewRow[]
  relations: SuggestedRelation[]
  existing: Character[]
}): Promise<ApplySummary> {
  const { project, rows, relations, existing } = opts
  const selected = rows.filter((r) => r.selected && r.action !== 'skip' && !r.mergeIntoId)
  const nameToId = new Map<string, ID>()
  for (const c of existing) {
    nameToId.set(normalizeName(c.name), c.id)
    for (const a of c.aliases) nameToId.set(normalizeName(a), c.id)
  }

  let added = 0
  let updated = 0
  let relCount = 0

  await db.transaction('rw', db.characters, db.relations, async () => {
    const t = Date.now()

    for (const row of selected) {
      const doUpdate = row.action === 'update' && !!row.matchId
      if (doUpdate) {
        const ch = await db.characters.get(row.matchId!)
        if (!ch || ch.deletedAt) continue
        const aliases = mergeAliasLists(ch.name, [ch.aliases, row.aliases, [row.name]])
          .filter((a) => normalizeName(a) !== normalizeName(ch.name))
        const { birthTime, deathTime, leftover } = parseVitalYears(row.facts, project)
        const patch: Partial<Character> = {
          aliases,
          bio: buildBio(leftover, row.firstChapterTitle, ch.bio, 'update'),
          updatedAt: t,
        }
        if (row.role && !ch.role) patch.role = row.role
        if (birthTime != null && ch.birthTime == null) patch.birthTime = birthTime
        if (deathTime != null && ch.deathTime == null) patch.deathTime = deathTime
        await db.characters.update(ch.id, patch)
        nameToId.set(normalizeName(row.name), ch.id)
        nameToId.set(normalizeName(ch.name), ch.id)
        for (const a of aliases) nameToId.set(normalizeName(a), ch.id)
        updated++
        continue
      }

      const { birthTime, deathTime, leftover } = parseVitalYears(row.facts, project)
      const id = newId()
      const character: Character = {
        id,
        projectId: project.id,
        name: row.name.trim() || 'Unknown',
        aliases: row.aliases.filter((a) => normalizeName(a) !== normalizeName(row.name)),
        role: row.role || undefined,
        bio: buildBio(leftover, row.firstChapterTitle, '', 'create'),
        fields: {},
        placeholder: row.asPlaceholder || undefined,
        birthTime,
        deathTime,
        createdAt: t,
        updatedAt: t,
      }
      await db.characters.add(character)
      nameToId.set(normalizeName(character.name), id)
      for (const a of character.aliases) nameToId.set(normalizeName(a), id)
      added++
    }

    const allRels = await db.relations
      .where('projectId').equals(project.id)
      .filter((r) => !r.deletedAt)
      .toArray() as Relation[]

    for (const rel of relations) {
      if (!rel.selected || rel.duplicate) continue
      const fromId = nameToId.get(rel.fromKey)
      const toId = nameToId.get(rel.toKey)
      if (!fromId || !toId || fromId === toId) continue
      if (isDuplicateRelation(allRels, fromId, toId, rel.type)) continue
      const relation: Relation = {
        id: newId(),
        projectId: project.id,
        fromId,
        toId,
        type: rel.type,
        label: rel.label,
        createdAt: t,
        updatedAt: t,
      }
      await db.relations.add(relation)
      allRels.push(relation)
      relCount++
    }
  })

  return { added, updated, relations: relCount }
}
