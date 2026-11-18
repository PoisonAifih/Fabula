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
  | 'descendant'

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

/** Generic world entity for things without a dedicated table (locations, factions, items, notes). */
export interface Entity extends Scoped {
  kind: Exclude<EntityKind, 'character' | 'event' | 'reference'>
  name: string
  body: string
}

export interface Board extends Scoped {
  name: string
  nodes: { id: ID; kind: EntityKind; refId: ID; x: number; y: number }[]
  edges: { id: ID; from: ID; to: ID; label?: string; color?: string }[]
}

export interface Reference extends Scoped {
  url: string
  title: string
  note: string
  tags: string[]
  linkedIds: ID[]
}

export interface Chapter extends Scoped {
  title: string
  order: number
  content: string
  googleDocUrl?: string
}

export interface ArchivistAlert extends Scoped {
  severity: 'info' | 'warning' | 'critical'
  title: string
  detail: string
  sourceIds: ID[]
  status: 'open' | 'dismissed' | 'intentional' | 'fixed'
}
