import { chapterPlainText, countChapterWords } from '../db/chapters'
import type { Chapter, Project } from '../db/schema'
import { sanitizeFilename } from './select'
import type { TxtOptions } from './types'

function applyTxtOptions(text: string, opts: TxtOptions): string {
  let out = text.replace(/\r\n/g, '\n').replace(/\r/g, '\n')
  if (opts.crlf) out = out.replace(/\n/g, '\r\n')
  if (opts.bom) out = `\uFEFF${out}`
  return out
}

export function buildTxtExport(opts: {
  project: Project
  chapters: Chapter[]
  txt?: TxtOptions
  titlePage?: boolean
  author?: string
}): { filename: string; text: string } {
  const txt = opts.txt ?? { crlf: false, bom: false }
  const chapters = opts.chapters
  const multi = chapters.length > 1
  const parts: string[] = []

  if (opts.titlePage !== false && multi) {
    const words = chapters.reduce((n, c) => n + countChapterWords(c), 0)
    parts.push(opts.project.title.trim() || 'Manuscript')
    if (opts.author?.trim()) parts.push(opts.author.trim())
    parts.push(`${words} words`)
    parts.push('')
  }

  chapters.forEach((c, i) => {
    const title = c.title.trim() || `Chapter ${i + 1}`
    if (multi) {
      parts.push(title)
      parts.push('='.repeat(Math.min(40, title.length)))
      parts.push('')
    }
    parts.push(chapterPlainText(c))
    if (i < chapters.length - 1) parts.push('', '')
  })

  const text = applyTxtOptions(parts.join('\n').trimEnd() + '\n', txt)
  const base = multi
    ? sanitizeFilename(opts.project.title, 'manuscript')
    : sanitizeFilename(chapters[0]?.title || 'chapter', 'chapter')
  return { filename: `${base}.txt`, text }
}
