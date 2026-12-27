import { chapterPlainText, countChapterWords } from '../db/chapters'
import type { Chapter, Project } from '../db/schema'
import { sanitizeFilename } from './select'
import type { DocxOptions } from './types'
import { stripCommentMarks } from '../manuscript/commentMark'

type TipTapMark = { type: string; attrs?: { href?: string } }
type TipTapNode = {
  type?: string
  text?: string
  marks?: TipTapMark[]
  content?: TipTapNode[]
  attrs?: {
    level?: number
    id?: string
    label?: string
    textAlign?: string
    src?: string
    alt?: string
  }
}

function paraAlign(
  textAlign: string | undefined,
  AlignmentType: typeof import('docx').AlignmentType,
): (typeof import('docx').AlignmentType)[keyof typeof import('docx').AlignmentType] | undefined {
  if (textAlign === 'center') return AlignmentType.CENTER
  if (textAlign === 'right') return AlignmentType.RIGHT
  if (textAlign === 'justify') return AlignmentType.BOTH
  if (textAlign === 'left') return AlignmentType.LEFT
  return undefined
}

function safeDocxHref(href: string | undefined) {
  if (!href) return null
  try {
    const u = new URL(href.trim())
    const p = u.protocol.toLowerCase()
    if (p === 'http:' || p === 'https:' || p === 'mailto:') return href.trim()
    return null
  } catch {
    return null
  }
}

export async function buildDocxBlob(opts: {
  project: Project
  chapters: Chapter[]
  docx?: DocxOptions
  author?: string
}): Promise<{ filename: string; blob: Blob; bytes: Uint8Array }> {
  const {
    Document, Packer, Paragraph, TextRun, HeadingLevel, AlignmentType,
    Footer, PageNumber, PageBreak, convertInchesToTwip, ExternalHyperlink,
  } = await import('docx')

  type ParaChild = InstanceType<typeof TextRun> | InstanceType<typeof ExternalHyperlink>

  const double = !!opts.docx?.doubleSpacing
  const line = double ? 480 : 276
  const marginIn = opts.docx?.marginInches ?? 1
  const pageSize = opts.docx?.pageSize === 'a4' ? 'A4' : 'LETTER'
  const children: InstanceType<typeof Paragraph>[] = []
  const words = opts.chapters.reduce((n, c) => n + countChapterWords(c), 0)

  const run = (text: string, extra?: Record<string, unknown>) =>
    new TextRun({ text, font: 'Times New Roman', size: 24, ...(extra ?? {}) })

  const inlineRuns = (nodes: TipTapNode[] | undefined): ParaChild[] => {
    const runs: ParaChild[] = []
    for (const n of nodes ?? []) {
      if (n.type === 'hardBreak') {
        runs.push(new TextRun({ break: 1 }))
        continue
      }
      if (n.type === 'mention') {
        runs.push(run(`@${n.attrs?.label ?? n.attrs?.id ?? ''}`))
        continue
      }
      if (n.type === 'image') {
        const alt = n.attrs?.alt?.trim()
        if (alt) runs.push(run(alt))
        continue
      }
      if (typeof n.text === 'string') {
        const set = new Set((n.marks ?? []).map((m) => m.type))
        const href = safeDocxHref(
          (n.marks ?? []).find((m) => m.type === 'link')?.attrs?.href,
        )
        const textRun = run(n.text, {
          bold: set.has('bold') || undefined,
          italics: set.has('italic') || undefined,
          underline: set.has('underline') ? {} : undefined,
          strike: set.has('strike') || undefined,
        })
        if (href) {
          runs.push(new ExternalHyperlink({ children: [textRun], link: href }))
        } else {
          runs.push(textRun)
        }
        continue
      }
      if (n.content) runs.push(...inlineRuns(n.content))
    }
    return runs
  }

  const tipTapBlocks = (raw: string): InstanceType<typeof Paragraph>[] => {
    let doc: TipTapNode
    try { doc = stripCommentMarks(JSON.parse(raw) as TipTapNode) } catch {
      return [new Paragraph({ spacing: { line, after: 120 }, children: [run('')] })]
    }
    const out: InstanceType<typeof Paragraph>[] = []
    const walk = (node: TipTapNode) => {
      if (!node?.type) return
      const alignment = paraAlign(node.attrs?.textAlign, AlignmentType)
      if (node.type === 'paragraph' || node.type === 'detailsSummary') {
        const kids = inlineRuns(node.content)
        out.push(new Paragraph({
          style: 'Normal',
          spacing: { line, after: 120 },
          alignment,
          children: kids.length ? kids : [run('')],
        }))
        return
      }
      if (node.type === 'heading') {
        const heading = node.attrs?.level === 3 ? HeadingLevel.HEADING_3 : HeadingLevel.HEADING_2
        out.push(new Paragraph({
          heading,
          spacing: { line, before: 200, after: 120 },
          alignment,
          children: inlineRuns(node.content),
        }))
        return
      }
      if (node.type === 'blockquote') {
        out.push(new Paragraph({
          style: 'Quote',
          spacing: { line, after: 120 },
          indent: { left: 720 },
          alignment,
          children: inlineRuns(node.content),
        }))
        return
      }
      if (node.type === 'bulletList' || node.type === 'orderedList') {
        const ordered = node.type === 'orderedList'
        ;(node.content ?? []).forEach((item, i) => {
          out.push(new Paragraph({
            style: 'Normal',
            spacing: { line, after: 80 },
            indent: { left: 720 },
            alignment: paraAlign(item.attrs?.textAlign, AlignmentType),
            children: [
              run(ordered ? `${i + 1}. ` : '• '),
              ...inlineRuns(item.content),
            ],
          }))
        })
        return
      }
      if (node.type === 'image') {
        const alt = node.attrs?.alt?.trim() || '[image]'
        out.push(new Paragraph({
          style: 'Normal',
          spacing: { line, after: 120 },
          children: [run(alt)],
        }))
        return
      }
      if (node.type === 'horizontalRule') {
        out.push(new Paragraph({
          alignment: AlignmentType.CENTER,
          spacing: { line, before: 200, after: 200 },
          children: [run('* * *')],
        }))
        return
      }
      if (node.content) for (const c of node.content) walk(c)
    }
    for (const c of doc.content ?? []) walk(c)
    if (!out.length) out.push(new Paragraph({ spacing: { line, after: 120 }, children: [run('')] }))
    return out
  }

  if (opts.docx?.titlePage !== false && opts.chapters.length > 1) {
    children.push(new Paragraph({
      alignment: AlignmentType.CENTER,
      spacing: { before: 2400, after: 200 },
      children: [run(opts.project.title.trim() || 'Story', { bold: true, size: 36 })],
    }))
    if (opts.author?.trim()) {
      children.push(new Paragraph({
        alignment: AlignmentType.CENTER,
        spacing: { after: 200 },
        children: [run(opts.author.trim())],
      }))
    }
    children.push(new Paragraph({
      alignment: AlignmentType.CENTER,
      spacing: { after: 400 },
      children: [run(`${words} words`, { size: 22 })],
    }))
    children.push(new Paragraph({ children: [new PageBreak()] }))
  }

  opts.chapters.forEach((ch, i) => {
    if (i > 0) {
      children.push(new Paragraph({ children: [new PageBreak()] }))
    }
    children.push(new Paragraph({
      heading: HeadingLevel.HEADING_1,
      spacing: { after: 240 },
      children: [run(ch.title.trim() || `Chapter ${i + 1}`, { bold: true, size: 28 })],
    }))
    if (ch.gdocText?.trim()) {
      for (const para of ch.gdocText.split(/\n\s*\n/)) {
        children.push(new Paragraph({
          style: 'Normal',
          spacing: { line, after: 120 },
          children: [run(para.replace(/\n/g, ' '))],
        }))
      }
    } else {
      children.push(...tipTapBlocks(ch.content))
    }
  })

  const doc = new Document({
    styles: {
      default: {
        document: {
          run: { font: 'Times New Roman', size: 24 },
          paragraph: { spacing: { line, after: 120 } },
        },
      },
      paragraphStyles: [
        {
          id: 'Heading1',
          name: 'Heading 1',
          basedOn: 'Normal',
          next: 'Normal',
          run: { font: 'Times New Roman', size: 28, bold: true },
          paragraph: { spacing: { before: 240, after: 200 } },
        },
        {
          id: 'Quote',
          name: 'Quote',
          basedOn: 'Normal',
          run: { font: 'Times New Roman', size: 24, italics: true },
          paragraph: { indent: { left: 720 }, spacing: { line, after: 120 } },
        },
      ],
    },
    sections: [{
      properties: {
        page: {
          size: pageSize === 'A4'
            ? { width: convertInchesToTwip(8.27), height: convertInchesToTwip(11.69) }
            : { width: convertInchesToTwip(8.5), height: convertInchesToTwip(11) },
          margin: {
            top: convertInchesToTwip(marginIn),
            bottom: convertInchesToTwip(marginIn),
            left: convertInchesToTwip(marginIn),
            right: convertInchesToTwip(marginIn),
          },
        },
      },
      footers: {
        default: new Footer({
          children: [new Paragraph({
            alignment: AlignmentType.CENTER,
            children: [
              new TextRun({ children: [PageNumber.CURRENT], font: 'Times New Roman', size: 20 }),
            ],
          })],
        }),
      },
      children,
    }],
  })

  // toBuffer only works in Node.
  const bytes = await Packer.toArrayBuffer(doc)
  const u8 = new Uint8Array(bytes)
  const blob = new Blob([bytes], {
    type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  })
  const base = opts.chapters.length > 1
    ? sanitizeFilename(opts.project.title, 'story')
    : sanitizeFilename(opts.chapters[0]?.title || 'chapter', 'chapter')
  return { filename: `${base}.docx`, blob, bytes: u8 }
}

export function chaptersPlainMirror(project: Project, chapters: Chapter[]): string {
  void project
  return chapters.map((c, i) => {
    const title = c.title.trim() || `Chapter ${i + 1}`
    return `${title}\n${'='.repeat(Math.min(40, title.length))}\n\n${chapterPlainText(c)}`
  }).join('\n\n\n') + '\n'
}
