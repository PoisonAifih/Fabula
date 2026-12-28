import { fixMissingRuleAlerts, upsertAlert, alertFingerprint } from '../db/alerts'
import type { Character, ID, Project, Relation, StoryEvent } from '../db/schema'
import {
  checkChildInParent, checkDescendantGap, checkEvent, checkSiblingOrder,
} from '../lib/checks'
import { relatedSiblingGroup } from '../lib/siblings'
import { formatStoryTime } from '../lib/time'

const MIN_PARENT_AGE = 12

export async function runRuleChecks(input: {
  project: Project
  characters: Character[]
  relations: Relation[]
  events: StoryEvent[]
}) {
  const { project, characters, relations, events } = input
  const byId = new Map(characters.map((c) => [c.id, c]))
  const eventsById = new Map(events.map((e) => [e.id, e]))
  const active = new Set<string>()

  const emit = async (
    severity: 'info' | 'warning' | 'critical',
    title: string,
    detail: string,
    sourceIds: ID[],
    fix?: string,
  ) => {
    const fp = alertFingerprint('rule', title, sourceIds)
    active.add(fp)
    await upsertAlert({
      projectId: project.id,
      severity,
      title,
      detail,
      sourceIds,
      kind: 'rule',
      fix,
    })
  }

  // Event vs character continuity
  for (const ev of events) {
    const warns = checkEvent(ev, byId, project)
    for (const w of warns) {
      await emit(
        'warning',
        w,
        `Event “${ev.title}” (${formatStoryTime(ev.storyTime, project, 'year', ev.approximate)}): ${w}`,
        [ev.id, ...ev.characterIds.filter((id) => byId.has(id))],
        'Adjust the event date or the character’s birth/death years.',
      )
    }
    if (ev.parentId) {
      const parent = eventsById.get(ev.parentId)
      for (const w of checkChildInParent(ev, parent)) {
        await emit(
          'warning',
          `${ev.title}: ${w}`,
          `Nested event “${ev.title}” falls ${w}.`,
          parent ? [ev.id, parent.id] : [ev.id],
          'Move the event inside the parent’s date range, or change the parent block.',
        )
      }
    }
  }

  // Sibling order
  const seenGroups = new Set<string>()
  for (const c of characters) {
    const group = relatedSiblingGroup(c.id, relations, byId)
    if (group.length < 2) continue
    const key = group.map((x) => x.id).sort().join('|')
    if (seenGroups.has(key)) continue
    seenGroups.add(key)
    for (const w of checkSiblingOrder(group)) {
      await emit(
        'warning',
        w,
        `Among ${group.map((x) => x.name).join(', ')}: ${w}`,
        group.map((x) => x.id),
        'Align birthOrder with birth years, or clear manual numbers.',
      )
    }
  }

  // Descendant gaps + parent age
  for (const r of relations) {
    if (r.type === 'descendant') {
      const anc = byId.get(r.fromId)
      const des = byId.get(r.toId)
      if (!anc || !des) continue
      for (const w of checkDescendantGap(anc, des, r.generations)) {
        await emit(
          'info',
          w,
          `Descendant link ${anc.name} → ${des.name}: ${w}`,
          [anc.id, des.id],
          'Check generation count or birth years.',
        )
      }
    }
    if (r.type === 'parent' || r.type === 'adopted') {
      const parent = byId.get(r.fromId)
      const child = byId.get(r.toId)
      if (parent?.birthTime == null || child?.birthTime == null) continue
      const age = child.birthTime - parent.birthTime
      if (age < MIN_PARENT_AGE) {
        const bornAfter = age < 0
        const title = bornAfter
          ? `${parent.name} is born after their child ${child.name}`
          : `${parent.name} is only ~${Math.round(age)} at ${child.name}'s birth`
        await emit(
          'critical',
          title,
          bornAfter
            ? `${parent.name}'s birth year is later than ${child.name}'s.`
            : `${parent.name} would be about ${age.toFixed(1)} years old when ${child.name} is born (under ${MIN_PARENT_AGE}).`,
          [parent.id, child.id],
          'Correct birth years or the parent link.',
        )
      }
    }
  }

  const fixed = await fixMissingRuleAlerts(project.id, active)
  return { active: active.size, fixed }
}
