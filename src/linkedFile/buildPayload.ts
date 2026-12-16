import { buildDocxBlob } from '../export/docxExport'
import { buildTxtExport } from '../export/txtExport'
import { sanitizeFilename } from '../export/select'
import type { Chapter, Project } from '../db/schema'
import type { LinkedFileConfig } from './types'

export async function buildLinkedPayload(opts: {
  project: Project
  chapters: Chapter[]
  cfg: LinkedFileConfig
  author?: string
}): Promise<{ filename: string; data: Uint8Array | string }> {
  const chapters = [...opts.chapters].sort((a, b) => a.order - b.order)
  if (opts.cfg.kind === 'txt') {
    const { filename, text } = buildTxtExport({
      project: opts.project,
      chapters,
      txt: { crlf: !!opts.cfg.crlf, bom: !!opts.cfg.bom },
      titlePage: opts.cfg.titlePage !== false,
      author: opts.author,
    })
    return { filename, data: text }
  }
  const { filename, bytes } = await buildDocxBlob({
    project: opts.project,
    chapters,
    docx: {
      doubleSpacing: !!opts.cfg.doubleSpacing,
      titlePage: opts.cfg.titlePage !== false,
    },
    author: opts.author,
  })
  return { filename, data: bytes }
}

export function chapterFileName(ch: Chapter, index: number, kind: 'docx' | 'txt'): string {
  const title = sanitizeFilename(ch.title || 'Untitled')
  const n = String(index + 1).padStart(2, '0')
  return `${n} - ${title}.${kind}`
}

export function joinPath(folder: string, name: string): string {
  if (!folder) return name
  const sep = folder.includes('\\') && !folder.includes('/') ? '\\' : '/'
  return folder.endsWith('/') || folder.endsWith('\\') ? `${folder}${name}` : `${folder}${sep}${name}`
}
