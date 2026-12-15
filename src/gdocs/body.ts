type Structural = {
  paragraph?: {
    elements?: {
      textRun?: { content?: string }
    }[]
  }
  table?: {
    tableRows?: {
      tableCells?: {
        content?: Structural[]
      }[]
    }[]
  }
  sectionBreak?: unknown
  tableOfContents?: { content?: Structural[] }
}

function paraText(elements: { textRun?: { content?: string } }[] | undefined) {
  if (!elements) return ''
  let s = ''
  for (const el of elements) {
    if (el.textRun?.content) s += el.textRun.content
  }
  return s.replace(/\r/g, '')
}

function walk(content: Structural[] | undefined, paras: string[]) {
  if (!content) return
  for (const block of content) {
    if (block.paragraph) {
      const t = paraText(block.paragraph.elements).replace(/\n$/, '')
      paras.push(t)
    } else if (block.table?.tableRows) {
      for (const row of block.table.tableRows) {
        for (const cell of row.tableCells ?? []) {
          walk(cell.content, paras)
        }
      }
    } else if (block.tableOfContents?.content) {
      walk(block.tableOfContents.content, paras)
    }
  }
}

/** Docs API body.content → plain paragraphs (joined later with \\n\\n). */
export function bodyToParagraphs(content: unknown[] | undefined): string[] {
  const paras: string[] = []
  walk(content as Structural[] | undefined, paras)
  return paras
}

export function paragraphsToGdocText(paras: string[]) {
  return paras.join('\n\n').replace(/\n{3,}/g, '\n\n').trim()
}

export function documentTabToText(documentTab: { body?: { content?: unknown[] } } | undefined) {
  return paragraphsToGdocText(bodyToParagraphs(documentTab?.body?.content))
}
