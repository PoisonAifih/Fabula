import { chapterPlainText } from '../db/chapters'
import type { Chapter } from '../db/schema'

/** Sanitize a chapter/project title for use as a .txt filename. */
export function sanitizeFilename(title: string, fallback = 'chapter'): string {
  const base = title
    .trim()
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, '')
    .replace(/\s+/g, ' ')
    .replace(/[. ]+$/g, '')
    .slice(0, 120)
  return base || fallback
}

export function chapterTxtFilename(ch: Pick<Chapter, 'title'>, index?: number): string {
  const title = sanitizeFilename(ch.title || 'Untitled')
  if (index == null) return `${title}.txt`
  const n = String(index + 1).padStart(2, '0')
  return `${n} - ${title}.txt`
}

export function chapterToPlainTxt(ch: Pick<Chapter, 'content' | 'gdocText'>): string {
  return chapterPlainText(ch)
}

export function chaptersToCombinedTxt(
  projectTitle: string,
  chapters: Pick<Chapter, 'title' | 'content' | 'gdocText'>[],
): string {
  const head = projectTitle.trim() || 'Manuscript'
  const parts = chapters.map((c, i) => {
    const title = c.title.trim() || `Chapter ${i + 1}`
    const body = chapterToPlainTxt(c)
    return `${i + 1}. ${title}\n${'='.repeat(Math.min(40, title.length + 3))}\n\n${body}`
  })
  return `${head}\n\n${parts.join('\n\n\n')}\n`
}

export function downloadTextFile(filename: string, text: string) {
  const blob = new Blob([text], { type: 'text/plain;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  a.click()
  URL.revokeObjectURL(url)
}

const BOUNDARY = 'fabula_boundary_7MA4YWxkTrZu0gW'

/** Build multipart/related body for Drive uploadType=multipart. */
export function buildDriveMultipart(
  meta: { name: string; mimeType: string; parents?: string[] },
  text: string,
): { body: string; contentType: string } {
  const metaJson = JSON.stringify(meta)
  const body = [
    `--${BOUNDARY}`,
    'Content-Type: application/json; charset=UTF-8',
    '',
    metaJson,
    `--${BOUNDARY}`,
    'Content-Type: text/plain; charset=UTF-8',
    '',
    text,
    `--${BOUNDARY}--`,
    '',
  ].join('\r\n')
  return {
    body,
    contentType: `multipart/related; boundary=${BOUNDARY}`,
  }
}
