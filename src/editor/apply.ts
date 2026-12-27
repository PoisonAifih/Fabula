type Mark = { type: string; attrs?: Record<string, unknown> }
type TextNode = { type: 'text'; text: string; marks?: Mark[] }
type Inline = TextNode | { type: string; content?: Inline[]; attrs?: Record<string, unknown> }

const BLOCKS = new Set(['paragraph', 'heading', 'blockquote', 'listItem', 'detailsSummary'])

function collectBlocks(doc: { content?: unknown[] }): { type: string; content?: Inline[] }[] {
  const out: { type: string; content?: Inline[] }[] = []
  const walk = (nodes: unknown[] | undefined) => {
    if (!nodes) return
    for (const node of nodes) {
      if (!node || typeof node !== 'object') continue
      const n = node as { type?: string; content?: unknown[] }
      if (n.type && BLOCKS.has(n.type) && n.type !== 'listItem') {
        out.push(n as { type: string; content?: Inline[] })
      } else if (n.type === 'listItem') {
        out.push(n as { type: string; content?: Inline[] })
      } else if (n.type === 'bulletList' || n.type === 'orderedList') {
        walk(n.content)
      } else if (n.content) {
        walk(n.content)
      }
    }
  }
  walk(doc.content)
  return out
}

function flattenText(content: Inline[] | undefined): string {
  if (!content) return ''
  let s = ''
  for (const n of content) {
    if (n.type === 'text' && 'text' in n) s += n.text
    else if (n.type === 'hardBreak') s += '\n'
    else if (n.type === 'mention') {
      const attrs = (n as { attrs?: { label?: string; id?: string } }).attrs
      s += `@${attrs?.label ?? attrs?.id ?? ''}`
    } else if ('content' in n && Array.isArray(n.content)) {
      s += flattenText(n.content)
    }
  }
  return s
}

/**
 * Replace the first exact occurrence of `quote` inside paragraph `pIndex`
 * with `replacement`, keeping marks on the host text node when the quote
 * sits inside a single text node.
 */
export function applyIssueToTipTapJson(
  raw: string,
  pIndex: number,
  quote: string,
  replacement: string,
): { ok: true; content: string } | { ok: false; reason: 'stale' | 'parse' } {
  if (!quote) return { ok: false, reason: 'stale' }
  let doc: { type?: string; content?: unknown[] }
  try {
    doc = JSON.parse(raw)
  } catch {
    return { ok: false, reason: 'parse' }
  }
  const blocks = collectBlocks(doc)
  const block = blocks[pIndex]
  if (!block) return { ok: false, reason: 'stale' }

  const plain = flattenText(block.content)
  const at = plain.indexOf(quote)
  if (at < 0) return { ok: false, reason: 'stale' }

  // Prefer in-node replace when quote is wholly inside one text node
  const content = block.content ?? []
  let cursor = 0
  for (let i = 0; i < content.length; i++) {
    const n = content[i]
    if (n.type === 'text' && 'text' in n) {
      const start = cursor
      const end = cursor + n.text.length
      if (at >= start && at + quote.length <= end) {
        const local = at - start
        n.text = n.text.slice(0, local) + replacement + n.text.slice(local + quote.length)
        return { ok: true, content: JSON.stringify(doc) }
      }
      cursor = end
    } else if (n.type === 'hardBreak') {
      cursor += 1
    } else if (n.type === 'mention') {
      const attrs = (n as { attrs?: { label?: string; id?: string } }).attrs
      cursor += (`@${attrs?.label ?? attrs?.id ?? ''}`).length
    } else if ('content' in n && Array.isArray(n.content)) {
      // nested — fall through to rebuild
      cursor += flattenText(n.content).length
    }
  }

  // Spanning nodes: rebuild as a single text node (marks lost across span)
  const next = plain.slice(0, at) + replacement + plain.slice(at + quote.length)
  block.content = [{ type: 'text', text: next }]
  return { ok: true, content: JSON.stringify(doc) }
}

export function quoteStillPresent(raw: string, pIndex: number, quote: string) {
  try {
    const doc = JSON.parse(raw) as { content?: unknown[] }
    const blocks = collectBlocks(doc)
    const block = blocks[pIndex]
    if (!block) return false
    return flattenText(block.content).includes(quote)
  } catch {
    return false
  }
}
