const BLOCK = new Set([
  'p', 'div', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6',
  'ul', 'ol', 'li', 'blockquote', 'hr', 'section', 'article', 'pre',
])

/** Indent block-level HTML; leave inline runs alone. */
export function prettyPrintHtml(html: string): string {
  const raw = (html ?? '').trim()
  if (!raw) return ''
  const tokens = raw
    .replace(/>\s+</g, '><')
    .split(/(<[^>]+>)/g)
    .filter((t) => t.length)

  const lines: string[] = []
  let depth = 0
  for (const tok of tokens) {
    if (!tok.startsWith('<')) {
      const text = tok.trim()
      if (text) lines.push(`${'  '.repeat(depth)}${text}`)
      continue
    }
    const close = /^<\//.test(tok)
    const self = /\/>$/.test(tok) || /^<hr\b/i.test(tok) || /^<br\b/i.test(tok)
    const openMatch = tok.match(/^<([a-zA-Z0-9]+)/)
    const tag = openMatch?.[1]?.toLowerCase() ?? ''
    const isBlock = BLOCK.has(tag) || tag === ''

    if (close && isBlock) depth = Math.max(0, depth - 1)
    if (isBlock) lines.push(`${'  '.repeat(depth)}${tok}`)
    else {
      // attach inline tags to previous line when possible
      if (lines.length && !lines[lines.length - 1].endsWith('>')) {
        lines[lines.length - 1] += tok
      } else {
        lines.push(`${'  '.repeat(depth)}${tok}`)
      }
    }
    if (!close && !self && isBlock && !/^<(hr|br)\b/i.test(tok)) depth++
  }
  return lines.join('\n')
}
