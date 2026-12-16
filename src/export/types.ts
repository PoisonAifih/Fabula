import type { Chapter, Project } from '../db/schema'

export type ExportFormat = 'docx' | 'txt' | 'html' | 'md'

export type ExportScope = 'chapter' | 'selected' | 'manuscript'

export type TxtOptions = {
  crlf: boolean
  bom: boolean
}

export type DocxOptions = {
  doubleSpacing: boolean
  titlePage: boolean
  /** Inches; default 1. */
  marginInches?: number
  pageSize?: 'letter' | 'a4'
}

export type ExportRequest = {
  project: Project
  chapters: Chapter[]
  /** Current chapter when scope is chapter. */
  chapter?: Chapter | null
  selectedIds?: string[]
  scope: ExportScope
  format: ExportFormat
  txt?: TxtOptions
  docx?: DocxOptions
  includeWorkSkin?: boolean
  author?: string
  nameById?: Map<string, string>
}

export type ExportResult = {
  filename: string
  mime: string
  blob: Blob
}
