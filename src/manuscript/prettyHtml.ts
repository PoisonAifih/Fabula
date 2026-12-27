const LEAF = new Set(['p', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'summary'])
const CONTAINER = new Set(['div', 'ul', 'ol', 'li', 'blockquote', 'section', 'article', 'pre', 'details'])
const SELF_BLOCK = new Set(['hr', 'img'])

/** Indent between block tags only; keep leaf content byte-for-byte. */
export function prettyPrintHtml(html: string): string {
  const raw = html ?? ''
  if (!raw.trim()) return ''
  const tokens = raw.split(/(<[^>]+>)/g).filter((t) => t.length)

  const lines: string[] = []
  let depth = 0
  let leafDepth = 0
  let buf = ''

  const flushLeaf = () => {
    if (!buf) return
    lines.push(`${'  '.repeat(depth)}${buf}`)
    buf = ''
  }

  for (const tok of tokens) {
    if (!tok.startsWith('<')) {
      if (leafDepth > 0) {
        buf += tok
        continue
      }
      if (/^\s*$/.test(tok)) continue
      lines.push(`${'  '.repeat(depth)}${tok}`)
      continue
    }

    const close = /^<\//.test(tok)
    const openMatch = tok.match(/^<\/?([a-zA-Z0-9]+)/)
    const tag = openMatch?.[1]?.toLowerCase() ?? ''

    if (leafDepth > 0) {
      buf += tok
      if (!close && LEAF.has(tag)) leafDepth++
      else if (close && LEAF.has(tag)) {
        leafDepth--
        if (leafDepth === 0) flushLeaf()
      }
      continue
    }

    if (SELF_BLOCK.has(tag)) {
      lines.push(`${'  '.repeat(depth)}${tok}`)
      continue
    }

    if (LEAF.has(tag)) {
      if (close) continue
      buf = tok
      leafDepth = 1
      continue
    }

    if (CONTAINER.has(tag)) {
      if (close) {
        depth = Math.max(0, depth - 1)
        lines.push(`${'  '.repeat(depth)}${tok}`)
      } else {
        lines.push(`${'  '.repeat(depth)}${tok}`)
        depth++
      }
      continue
    }

    // inline / br outside leaf
    lines.push(`${'  '.repeat(depth)}${tok}`)
  }
  flushLeaf()
  return lines.join('\n')
}
