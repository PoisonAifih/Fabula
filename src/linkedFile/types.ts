export type LinkedKind = 'docx' | 'txt'

export type LinkedScope = 'manuscript' | 'per-chapter'

export type LinkedFileConfig = {
  path: string
  kind: LinkedKind
  scope: LinkedScope
  /** Folder path when scope is per-chapter. */
  folder?: string
  doubleSpacing?: boolean
  crlf?: boolean
  bom?: boolean
  titlePage?: boolean
}

export type LinkedStatus =
  | { state: 'idle' }
  | { state: 'writing' }
  | { state: 'ok'; at: number; path: string }
  | { state: 'retrying'; at: number; message: string }
  | { state: 'error'; at: number; message: string }

export type FsAdapter = {
  writeBytes: (path: string, data: Uint8Array) => Promise<void>
  writeText: (path: string, text: string) => Promise<void>
  rename: (from: string, to: string) => Promise<void>
  exists: (path: string) => Promise<boolean>
  remove: (path: string) => Promise<void>
}

export type ImportChapterPreview = {
  title: string
  plain: string
  html?: string
}
