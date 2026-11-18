import type { Character, ID, Project, StoryEvent } from '../db/schema'
import { formatStoryTime } from './time'

export function isPlaceholder(c: Pick<Character, 'placeholder'> | null | undefined) {
  return !!c?.placeholder
}

type TimeProject = Pick<Project, 'presentTime' | 'calendarYear' | 'eraLabel' | 'eraBeforeLabel'>

/** Continuity warnings for a story event vs linked characters. */
export function checkEvent(
  event: Pick<StoryEvent, 'storyTime' | 'endTime' | 'approximate' | 'characterIds'>,
  charactersById: Map<ID, Character>,
  project: TimeProject = { presentTime: 0 },
): string[] {
  const tol = event.approximate ? 1 : 0
  const warnings: string[] = []
  const start = event.storyTime
  const end = event.endTime != null && event.endTime > start ? event.endTime : undefined

  for (const id of event.characterIds) {
    const c = charactersById.get(id)
    if (!c) continue
    // Skip placeholders unless they have the relevant years set.
    if (isPlaceholder(c) && c.birthTime == null && c.deathTime == null) continue

    if (c.birthTime != null && c.birthTime - tol > start) {
      warnings.push(
        `${c.name} isn't born yet (born ${formatStoryTime(c.birthTime, project, 'year')})`,
      )
    }
    if (c.deathTime != null && c.deathTime + tol < start) {
      warnings.push(
        `${c.name} has already died (died ${formatStoryTime(c.deathTime, project, 'year')})`,
      )
    } else if (
      end != null
      && c.deathTime != null
      && c.deathTime >= start - tol
      && c.deathTime <= end + tol
    ) {
      warnings.push(`${c.name} dies during this period`)
    }
  }

  return warnings
}

/** Soft warning when a nested event falls outside its parent block's period. */
export function checkChildInParent(
  child: Pick<StoryEvent, 'storyTime' | 'endTime'>,
  parent: Pick<StoryEvent, 'title' | 'storyTime' | 'endTime'> | null | undefined,
): string[] {
  if (!parent || parent.endTime == null || !(parent.endTime > parent.storyTime)) return []
  const cStart = child.storyTime
  const cEnd = child.endTime != null && child.endTime > cStart ? child.endTime : cStart
  if (cStart < parent.storyTime - 1e-9 || cEnd > parent.endTime + 1e-9) {
    return [`outside ${parent.title}'s period`]
  }
  return []
}

/** Manual child numbers that disagree with birth years. */
export function checkSiblingOrder(
  siblings: Pick<Character, 'name' | 'birthOrder' | 'birthTime' | 'placeholder'>[],
): string[] {
  const ranked = siblings.filter((c) => {
    if (c.birthOrder == null || c.birthTime == null) return false
    if (isPlaceholder(c)) return true // only if years are set (already required)
    return true
  })
  const warnings: string[] = []
  for (let i = 0; i < ranked.length; i++) {
    for (let j = i + 1; j < ranked.length; j++) {
      const a = ranked[i]
      const b = ranked[j]
      const orderEarlier = a.birthOrder! < b.birthOrder!
      const bornEarlier = a.birthTime! < b.birthTime!
      if (orderEarlier !== bornEarlier) {
        warnings.push('Child number conflicts with birth years')
        return warnings
      }
    }
  }
  return warnings
}

/** Soft warnings for distant-descendant gaps vs birth years. */
export function checkDescendantGap(
  ancestor: Pick<Character, 'name' | 'birthTime' | 'placeholder'>,
  descendant: Pick<Character, 'name' | 'birthTime' | 'placeholder'>,
  generations?: number,
): string[] {
  const warnings: string[] = []
  if (isPlaceholder(ancestor) && ancestor.birthTime == null) return warnings
  if (isPlaceholder(descendant) && descendant.birthTime == null) return warnings
  if (ancestor.birthTime == null || descendant.birthTime == null) return warnings
  if (descendant.birthTime <= ancestor.birthTime) {
    warnings.push(
      `${descendant.name}'s birth should be later than ${ancestor.name}'s`,
    )
    return warnings
  }
  if (generations == null || generations < 1) return warnings
  const span = descendant.birthTime - ancestor.birthTime
  const steps = generations + 1
  const per = span / steps
  if (per < 15) {
    warnings.push(
      `Gap looks tight: ~${Math.round(per)} years per generation (under 15)`,
    )
  } else if (per > 60) {
    warnings.push(
      `Gap looks sparse: ~${Math.round(per)} years per generation (over 60)`,
    )
  }
  return warnings
}
