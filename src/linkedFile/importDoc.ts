import type { ImportChapterPreview } from './types'

function stripBom(s: string) {
  return s.charCodeAt(0) === 0xfeff ? s.slice(1) : s
}

function splitTxtChapters(text: string): ImportChapterPreview[] {
  const raw = stripBom(text).replace(/\r\n/g, '\n').replace(/\r/g, '\n').trim()
  if (!raw) return []
  const lines = raw.split('\n')
  const chapters: ImportChapterPreview[] = []
  let title = 'Chapter 1'
  let buf: string[] = []
  const flush = () => {
    const plain = buf.join('\n').trim()
    if (!title.trim() && !plain) return
    chapters.push({ title: title.trim() || `Chapter ${chapters.length + 1}`, plain })
    buf = []
  }
  let i = 0
  while (i < lines.length) {
    const line = lines[i] ?? ''
    const next = lines[i + 1] ?? ''
    const underline = /^=+$/.test(next.trim()) && line.trim().length > 0
    const heading = /^#{1,2}\s+/.test(line) || /^Chapter\s+\d+/i.test(line.trim())
    if (underline || (heading && buf.length > 0 && chapters.length + (buf.length ? 1 : 0) >= 0 && i > 0 && buf.some((l) => l.trim()))) {
      if (underline) {
        if (buf.length || chapters.length) flush()
        title = line.trim().replace(/^\d+\.\s*/, '')
        i += 2
        continue
      }
      if (heading && (buf.length > 0 || chapters.length > 0)) {
        flush()
        title = line.replace(/^#+\s*/, '').replace(/^\d+\.\s*/, '').trim()
        i += 1
        continue
      }
    }
    if (i === 0 && (underline || heading)) {
      title = underline
        ? line.trim().replace(/^\d+\.\s*/, '')
        : line.replace(/^#+\s*/, '').replace(/^\d+\.\s*/, '').trim()
      i += underline ? 2 : 1
      continue
    }
    buf.push(line)
    i += 1
  }
  flush()
  if (!chapters.length && raw) {
    return [{ title: 'Imported', plain: raw }]
  }
  return chapters
}

function htmlToPlain(html: string): string {
  return html
    .replace(/<\/(p|div|h[1-6]|li|tr)>/gi, '\n')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

function splitHtmlByH1(html: string): ImportChapterPreview[] {
  const parts = html.split(/<h1\b[^>]*>/i)
  if (parts.length <= 1) {
    const plain = htmlToPlain(html)
    return plain ? [{ title: 'Imported', plain, html }] : []
  }
  const out: ImportChapterPreview[] = []
  for (let i = 1; i < parts.length; i++) {
    const chunk = parts[i] ?? ''
    const end = chunk.search(/<\/h1>/i)
    const title = end >= 0
      ? htmlToPlain(chunk.slice(0, end)) || `Chapter ${i}`
      : `Chapter ${i}`
    const bodyHtml = end >= 0 ? chunk.slice(end).replace(/^<\/h1>/i, '') : chunk
    const plain = htmlToPlain(bodyHtml)
    out.push({ title, plain, html: bodyHtml })
  }
  return out
}

export async function previewImportFromDocx(bytes: ArrayBuffer | Uint8Array): Promise<ImportChapterPreview[]> {
  const mammoth = await import('mammoth')
  const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes)
  const input = typeof Buffer !== 'undefined'
    ? { buffer: Buffer.from(u8) }
    : { arrayBuffer: u8.buffer.slice(u8.byteOffset, u8.byteOffset + u8.byteLength) as ArrayBuffer }
  const result = await mammoth.convertToHtml(input as { buffer: Buffer })
  return splitHtmlByH1(result.value)
}

export async function previewImportFromTxt(text: string): Promise<ImportChapterPreview[]> {
  return splitTxtChapters(text)
}

export function tipTapFromPlain(plain: string): string {
  const paras = plain.split(/\n\s*\n/).map((p) => p.replace(/\n/g, ' ').trim()).filter(Boolean)
  const content = paras.length
    ? paras.map((p) => ({
      type: 'paragraph',
      content: [{ type: 'text', text: p }],
    }))
    : [{ type: 'paragraph' }]
  return JSON.stringify({ type: 'doc', content })
}
