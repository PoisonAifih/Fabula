import type { Character, ID, RelationType } from '../db/schema'

export type Importance = 'major' | 'minor' | 'mention'

export type DetectedRelationType =
  | 'parent' | 'child' | 'spouse' | 'sibling' | 'cousin' | 'partner' | 'rival' | 'other'

export type ChunkCharacter = {
  name: string
  aliases: string[]
  role: string
  importance: Importance
  evidence: string
  facts: string[]
  relations: { to: string; type: DetectedRelationType; label?: string }[]
  chapterId: ID
  chapterTitle: string
  chunkText: string
}

export type EvidenceQuote = {
  quote: string
  chapterId: ID
  chapterTitle: string
}

export type MergedCandidate = {
  id: string
  name: string
  aliases: string[]
  role: string
  importance: Importance
  evidence: EvidenceQuote[]
  facts: string[]
  relations: { to: string; type: DetectedRelationType; label?: string }[]
  firstChapterId: ID
  firstChapterTitle: string
  mentions: number
}

export type MatchKind = 'new' | 'exact' | 'possible'

export type MatchedCandidate = MergedCandidate & {
  matchKind: MatchKind
  matchId?: ID
  matchName?: string
}

export type MatchAction = 'update' | 'create' | 'skip'

export type ReviewRow = MatchedCandidate & {
  selected: boolean
  asPlaceholder: boolean
  action: MatchAction
  mergeIntoId?: string
}

export type SuggestedRelation = {
  id: string
  fromKey: string
  toKey: string
  fromName: string
  toName: string
  type: RelationType
  label?: string
  selected: boolean
  duplicate: boolean
}

export type DetectScope =
  | { kind: 'all' }
  | { kind: 'chapters'; chapterIds: ID[] }
  | { kind: 'one'; chapterId: ID }

export type DetectResult = {
  projectId: ID
  at: number
  offline: boolean
  charsSent: number
  candidates: MatchedCandidate[]
  existing: Character[]
}

export type ApplySummary = {
  added: number
  updated: number
  relations: number
}
