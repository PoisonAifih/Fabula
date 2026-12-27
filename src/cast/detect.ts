import { chapterPlainText } from '../db/chapters'
import type { Chapter, Character, Entity, ID } from '../db/schema'
import { matchAgainstExisting } from './match'
import { loadNameHints, offlineDetectNames } from './offline'
import type {
  DetectResult, DetectScope, MatchedCandidate,
} from './types'

export function isCastListNote(title: string): boolean {
  const t = title.trim().toLowerCase()
  return /^(names|cast|characters|dramatis\s+personae|who'?s\s+who|roster)\b/.test(t)
    || /\bnames\b/.test(t)
}

export type SourceBlock = {
  chapterId: ID
  chapterTitle: string
  text: string
  gdocMissing: boolean
}

export function gatherSourceBlocks(
  chapters: Chapter[],
  notes: Entity[],
  scope: DetectScope,
): { blocks: SourceBlock[]; gdocStale: Chapter[] } {
  let picked = chapters
  if (scope.kind === 'one') {
    picked = chapters.filter((c) => c.id === scope.chapterId)
  } else if (scope.kind === 'chapters') {
    const set = new Set(scope.chapterIds)
    picked = chapters.filter((c) => set.has(c.id))
  }

  const gdocStale: Chapter[] = []
  const blocks: SourceBlock[] = []

  for (const ch of picked) {
    const linked = !!(ch.googleDocId || ch.googleDocUrl)
    const text = chapterPlainText(ch)
    if (linked && !ch.gdocText?.trim()) {
      gdocStale.push(ch)
    }
    if (text.trim()) {
      blocks.push({
        chapterId: ch.id,
        chapterTitle: ch.title || 'Untitled',
        text,
        gdocMissing: linked && !ch.gdocText?.trim(),
      })
    }
  }

  for (const note of notes) {
    if (note.kind !== 'note' || !isCastListNote(note.name)) continue
    if (!note.body?.trim()) continue
    blocks.push({
      chapterId: note.id,
      chapterTitle: note.name,
      text: note.body,
      gdocMissing: false,
    })
  }

  return { blocks, gdocStale }
}

export function estimateChars(blocks: SourceBlock[]): number {
  return blocks.reduce((n, b) => n + b.text.length, 0)
}

const cache = new Map<ID, DetectResult>()

export function getCachedDetect(projectId: ID): DetectResult | undefined {
  return cache.get(projectId)
}

export function setCachedDetect(result: DetectResult) {
  cache.set(result.projectId, result)
}

export function clearCachedDetect(projectId: ID) {
  cache.delete(projectId)
}

export async function detectCharacters(opts: {
  projectId: ID
  chapters: Chapter[]
  notes: Entity[]
  existing: Character[]
  scope: DetectScope
  signal?: AbortSignal
  onProgress?: (label: string) => void
}): Promise<DetectResult> {
  const { blocks } = gatherSourceBlocks(opts.chapters, opts.notes, opts.scope)
  const charsSent = estimateChars(blocks)
  opts.onProgress?.('Scanning…')
  const merged = offlineDetectNames(blocks, opts.existing, await loadNameHints())
  const candidates = matchAgainstExisting(merged, opts.existing)
  const result: DetectResult = {
    projectId: opts.projectId,
    at: Date.now(),
    offline: true,
    charsSent,
    candidates,
    existing: opts.existing,
  }
  setCachedDetect(result)
  return result
}

export function toReviewDefaults(candidates: MatchedCandidate[]) {
  return candidates.map((c) => ({
    ...c,
    selected: c.matchKind === 'new' && (c.importance === 'major' || c.importance === 'minor'),
    asPlaceholder: c.importance === 'mention',
    action: (c.matchKind === 'exact'
      ? 'update'
      : c.matchKind === 'possible'
        ? 'skip'
        : 'create') as 'update' | 'create' | 'skip',
  }))
}
