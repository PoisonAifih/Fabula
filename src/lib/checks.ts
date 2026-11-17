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
