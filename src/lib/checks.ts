import type { Character, ID, StoryEvent } from '../db/schema'
import { formatStoryTime } from './time'

/** Continuity warnings for a story event vs linked characters. */
export function checkEvent(
  event: Pick<StoryEvent, 'storyTime' | 'approximate' | 'characterIds'>,
  charactersById: Map<ID, Character>,
): string[] {
  const tol = event.approximate ? 1 : 0
  const warnings: string[] = []

  for (const id of event.characterIds) {
    const c = charactersById.get(id)
    if (!c) continue

    if (c.birthTime != null && c.birthTime - tol > event.storyTime) {
      warnings.push(
        `${c.name} isn't born yet (born ${formatStoryTime(c.birthTime, { presentTime: 0 }, 'year')})`,
      )
    }
    if (c.deathTime != null && c.deathTime + tol < event.storyTime) {
      warnings.push(
        `${c.name} has already died (died ${formatStoryTime(c.deathTime, { presentTime: 0 }, 'year')})`,
      )
    }
  }

  return warnings
}

/** Manual child numbers that disagree with birth years. */
export function checkSiblingOrder(
  siblings: Pick<Character, 'name' | 'birthOrder' | 'birthTime'>[],
): string[] {
  const ranked = siblings.filter((c) => c.birthOrder != null && c.birthTime != null)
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
  ancestor: Pick<Character, 'name' | 'birthTime'>,
  descendant: Pick<Character, 'name' | 'birthTime'>,
  generations?: number,
): string[] {
  const warnings: string[] = []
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
