// Every record uses a UUID, updatedAt and soft-delete (deletedAt) so the local
// Dexie cache can later sync with the backend (VPS API -> Cloudflare D1).

export type ID = string

export interface Base {
  id: ID
  createdAt: number
  updatedAt: number
  deletedAt?: number
}

export interface Scoped extends Base {
  projectId: ID
}

export type CoverColor = 'oxblood' | 'forest' | 'midnight' | 'umber' | 'plum'

export interface Project extends Base {
  title: string
  subtitle?: string
  cover: CoverColor
  /** Label for storyTime 0, e.g. "The Fall". */
  anchorLabel: string
  /** The story's "now" on the storyTime scale; used for "N years ago". */
  presentTime: number
  /** Calendar year that storyTime 0 maps to. Undefined = "Year N" display. */
  calendarYear?: number
  /** Optional suffix after years, e.g. "AD", "CE", "AC". */
  eraLabel?: string
  /** Label for years <= 0 when set, e.g. "BC" → shown as (1 - y) BC. */
  eraBeforeLabel?: string
  /** When 'auto', eraLabel is omitted for years ≥ 1000 unless a range crosses eras. */
  eraLabelMode?: 'always' | 'auto'
  /** Continuity notes from older versions. Kept so saved stories lose nothing. */
  archivistNotes?: string
  /** Linked Google Doc + remembered tab roles. */
  googleDoc?: {
    id: string
    tabs: { tabId: string; title: string; role: 'chapter' | 'notes' | 'ignore' }[]
    syncedAt?: number
  }
  /** Google Drive folder for Save to Drive (.txt uploads). */
  driveFolderId?: string
  /** AO3-style work skin CSS (scoped under #workskin). */
  workSkinCss?: string
  workSkinName?: string
  /** Extra spelling words for this story (names, places, invented terms). */
  dictionary?: string[]
}

export interface Timeline extends Scoped {
  name: string
  color: string
  order: number
}

export interface StoryEvent extends Scoped {
  timelineId: ID
  title: string
  /** Years relative to the project anchor (can be fractional / negative). Start of the event. */
  storyTime: number
  /** End on the same scale. Undefined = a single point in time. Must be > storyTime. */
  endTime?: number
  /** Optional calendar precision for the start (1–12). Day requires month. */
  startMonth?: number
  startDay?: number
  /** Optional calendar precision for the end (1–12). Day requires month. */
  endMonth?: number
  endDay?: number
  /** Block this event lives inside. Undefined = top level. Only blocks can be parents. */
  parentId?: ID
  /** Preferred strip row within the lane (0 = top). Undefined = automatic packing. */
  row?: number
  approximate: boolean
  notes: string
  characterIds: ID[]
  locationIds: ID[]
  picture?: string
  fields?: Record<string, string>
  secret?: string
}

export interface Character extends Scoped {
  name: string
  aliases: string[]
  role?: string
  portrait?: string
  birthTime?: number
  deathTime?: number
  /** Manual child number (1 = first-born). Undefined = auto by birth year. */
  birthOrder?: number
  /** Unimportant / unknown cast member that still holds the tree together. */
  placeholder?: boolean
  bio: string
  fields: Record<string, string>
  secret?: string
}

export type RelationType =
  | 'parent' | 'spouse' | 'sibling' | 'adopted' | 'partner' | 'rival' | 'other'
  | 'descendant' | 'cousin'
  /** A reincarnation: fromId is the earlier life, toId the later one. */
  | 'incarnation'

export interface Relation extends Scoped {
  fromId: ID
  toId: ID
  type: RelationType
  label?: string
  startTime?: number
  endTime?: number
  /** Generations BETWEEN ancestor and descendant for type 'descendant'. */
  generations?: number
}

export interface FamilyTree extends Scoped {
  name: string
  rootIds: ID[]
  /** Cards moved by hand, by character id. Everyone else is placed automatically. */
  positions?: Record<ID, { x: number; y: number }>
}

export type TimetableSlot = {
  id: ID
  label: string
  start?: string
  end?: string
}

export type TimetableCell = {
  id: ID
  day: number
  slotId: ID
  /** Consecutive slots this entry covers (default 1). */
  span?: number
  title: string
  note?: string
  color?: string
  characterIds: ID[]
  locationIds: ID[]
}

export interface Timetable extends Scoped {
  name: string
  days: string[]
  slots: TimetableSlot[]
  cells: TimetableCell[]
  /** Optional link to a timeline event/block this schedule belongs to. */
  eventId?: ID
}

export type EntityKind = 'character' | 'event' | 'location' | 'faction' | 'item' | 'note' | 'reference'

export type WorldEntityKind = Exclude<EntityKind, 'character' | 'event' | 'reference'>

/** Generic world entity for things without a dedicated table (locations, factions, items, notes). */
export interface Entity extends Scoped {
  kind: WorldEntityKind
  name: string
  body: string
  /** What sort of place or item it is, in the writer's words. */
  type?: string
  aliases?: string[]
  picture?: string
  fields?: Record<string, string>
  secret?: string
}

export type BoardEdgeStyle = 'string' | 'dashed' | 'thread'

export type BoardNode = {
  id: ID
  kind: EntityKind
  refId: ID
  x: number
  y: number
  w?: number
  h?: number
  /** Slight tilt in degrees, typically -4..4. */
  rot?: number
  pinColor?: string
}

export type BoardEdge = {
  id: ID
  from: ID
  to: ID
  label?: string
  color?: string
  style?: BoardEdgeStyle
}

export interface Board extends Scoped {
  name: string
  nodes: BoardNode[]
  edges: BoardEdge[]
}

/** A note added on the Notes page. */
export interface Reference extends Scoped {
  /** Empty when the note has no link. */
  url: string
  title: string
  note: string
  tags: string[]
  linkedIds: ID[]
  /** Undefined = whole story. */
  chapterId?: ID
}

export type EditorIssueType =
  | 'grammar' | 'spelling' | 'punctuation' | 'style' | 'clarity' | 'mechanical'

export type EditorIssue = {
  id: string
  /** Paragraph index in the chapter. */
  p: number
  quote: string
  replacement: string
  type: EditorIssueType
  why: string
}

/** Engine output: live marks also use the character offset and every suggested fix. */
export type EngineIssue = EditorIssue & { start?: number; fixes?: string[] }

export type ChapterReview = {
  hash: string
  at: number
  issues: EditorIssue[]
  ignored: string[]
  /** Checker revision that produced these issues; older saved reviews are ignored. */
  version?: number
}

export interface Chapter extends Scoped {
  title: string
  order: number
  /** TipTap JSON stringified. */
  content: string
  googleDocUrl?: string
  googleDocId?: string
  googleDocTabId?: string
  /** Synced plain text from Google Docs. */
  gdocText?: string
  gdocSyncedAt?: number
  /** Tab no longer present in the linked Google Doc. */
  googleDocTabMissing?: boolean
  /** Drive file id for the last .txt upload of this chapter (not indexed). */
  driveFileId?: string
  /** Optional link to a timeline event for “story time”. */
  eventId?: ID
  /** Last grammar/style review (not indexed). */
  review?: ChapterReview
  /** Mistakes the writer chose to ignore, by rule and wording (not indexed). */
  ignoredMarks?: string[]
}

export interface ChapterComment extends Scoped {
  chapterId: ID
  text: string
  resolved: boolean
}

export interface StoryNote extends Base {
  projectId: ID
  chapterId?: ID
  text: string
  title?: string
  url?: string
  tags?: string[]
  linkedIds?: ID[]
}

/** Continuity warnings from older versions. Kept so backups and sync still carry them. */
export interface ArchivistAlert extends Scoped {
  severity: 'info' | 'warning' | 'critical'
  title: string
  detail: string
  sourceIds: ID[]
  status: 'open' | 'dismissed' | 'intentional' | 'fixed'
  /** Recommended fix. */
  fix?: string
  kind: 'rule' | 'ai'
  /** Stable hash of kind + title + sorted sourceIds for dedupe. */
  fingerprint: string
  /** User reply when marking intentional/dismissed. */
  note?: string
}
