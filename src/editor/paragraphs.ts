/** Top-level TipTap blocks treated as paragraphs for the editor. */
const BLOCKS = new Set(['paragraph', 'heading', 'blockquote'])

function inlinePlain(nodes: unknown[] | undefined): string {
  if (!nodes) return ''
  let out = ''
  for (const node of nodes) {
    if (!node || typeof node !== 'object') continue
    const n = node as {
      type?: string; text?: string; content?: unknown[]
      attrs?: { label?: string; id?: string }
    }
    if (n.type === 'hardBreak') { out += '\n'; continue }
    if (n.type === 'mention') {
      out += `@${n.attrs?.label ?? n.attrs?.id ?? ''}`
      continue
    }
    if (typeof n.text === 'string') out += n.text
    if (Array.isArray(n.content)) out += inlinePlain(n.content)
  }
  return out
}

export type Paragraph = { index: number; text: string }

export function paragraphsFromTipTapJson(raw: string): Paragraph[] {
  try {
    const doc = JSON.parse(raw) as { content?: unknown[] }
    const out: Paragraph[] = []
    const walk = (nodes: unknown[] | undefined) => {
      if (!nodes) return
      for (const node of nodes) {
        if (!node || typeof node !== 'object') continue
        const n = node as { type?: string; content?: unknown[] }
        if (n.type && BLOCKS.has(n.type)) {
          out.push({ index: out.length, text: inlinePlain(n.content) })
        } else if (n.type === 'bulletList' || n.type === 'orderedList') {
          walk(n.content)
        } else if (n.type === 'listItem') {
          out.push({ index: out.length, text: inlinePlain(n.content) })
        } else if (n.content) {
          walk(n.content)
        }
      }
    }
    walk(doc.content)
    return out
  } catch {
    return []
  }
}

export function plainFromParagraphs(paras: Paragraph[]) {
  return paras.map((p) => p.text).join('\n\n')
}

export function hashPlain(text: string) {
  let h = 2166136261
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i)
    h = Math.imul(h, 16777619)
  }
  return (h >>> 0).toString(16)
}

export const CHUNK_CAP = 6000

/** Pack paragraphs into chunks ≤ CHUNK_CAP, never splitting a paragraph. */
export function chunkParagraphs(paras: Paragraph[], cap = CHUNK_CAP) {
  const chunks: { paragraphs: Paragraph[]; text: string; startIndex: number }[] = []
  let cur: Paragraph[] = []
  let curLen = 0
  let start = 0
  const flush = () => {
    if (!cur.length) return
    chunks.push({
      paragraphs: cur,
      text: cur.map((p) => p.text).join('\n\n'),
      startIndex: start,
    })
    cur = []
    curLen = 0
  }
  for (const p of paras) {
    const add = p.text.length + (cur.length ? 2 : 0)
    if (cur.length && curLen + add > cap) {
      flush()
      start = p.index
    }
    if (!cur.length) start = p.index
    cur.push(p)
    curLen += add
    // Single oversized paragraph still goes alone
    if (cur.length === 1 && curLen > cap) flush()
  }
  flush()
  return chunks
}

export function issueId(p: number, type: string, quote: string) {
  return `${p}|${type}|${quote.slice(0, 80)}`
}
