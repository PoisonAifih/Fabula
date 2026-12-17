import type { ID } from '../db/schema'

type TipNode = {
  type?: string
  text?: string
  marks?: { type: string; attrs?: Record<string, unknown> }[]
  content?: TipNode[]
  attrs?: Record<string, unknown>
}

function esc(s: string) {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

/** http/https; links may also use mailto. */
export function safeUrl(raw: string | null | undefined, allowMailto = false): string | null {
  if (typeof raw !== 'string') return null
  const t = raw.trim()
  if (!t) return null
  try {
    const u = new URL(t)
    const p = u.protocol.toLowerCase()
    if (p === 'http:' || p === 'https:') return t
    if (allowMailto && p === 'mailto:') return t
    return null
  } catch {
    return null
  }
}

function classAttr(attrs?: Record<string, unknown>) {
  const c = attrs?.class
  if (typeof c !== 'string' || !c.trim()) return ''
  return ` class="${esc(c.trim())}"`
}

function alignAttr(attrs?: Record<string, unknown>) {
  const a = attrs?.textAlign
  if (a === 'center' || a === 'right' || a === 'justify') return ` align="${a}"`
  return ''
}

function blockAttrs(attrs?: Record<string, unknown>) {
  return `${classAttr(attrs)}${alignAttr(attrs)}`
}

function walkInline(nodes: TipNode[] | undefined, nameById: Map<ID, string>): string {
  if (!nodes) return ''
  return nodes.map((n) => {
    if (n.type === 'hardBreak') return '<br>'
    if (n.type === 'image') {
      const src = safeUrl(String(n.attrs?.src ?? ''), false)
      if (!src) return ''
      const alt = esc(String(n.attrs?.alt ?? ''))
      return `<img src="${esc(src)}" alt="${alt}">`
    }
    if (n.type === 'mention') {
      const id = String(n.attrs?.id ?? '')
      const label = nameById.get(id) ?? String(n.attrs?.label ?? id)
      return `<span class="mention">@${esc(label)}</span>`
    }
    if (typeof n.text === 'string') {
      let t = esc(n.text)
      for (const m of n.marks ?? []) {
        if (m.type === 'bold') t = `<strong>${t}</strong>`
        else if (m.type === 'italic') t = `<em>${t}</em>`
        else if (m.type === 'underline') t = `<u>${t}</u>`
        else if (m.type === 'strike') t = `<s>${t}</s>`
        else if (m.type === 'link') {
          const href = safeUrl(String(m.attrs?.href ?? ''), true)
          if (href) t = `<a href="${esc(href)}">${t}</a>`
        } else if (m.type === 'classSpan' && m.attrs?.class) {
          t = `<span class="${esc(String(m.attrs.class))}">${t}</span>`
        }
      }
      return t
    }
    if (n.type === 'styledDiv' || n.type === 'div') {
      return `<div${classAttr(n.attrs)}>${walkInline(n.content, nameById)}</div>`
    }
    if (Array.isArray(n.content)) return walkInline(n.content, nameById)
    return ''
  }).join('')
}

function walk(nodes: TipNode[] | undefined, nameById: Map<ID, string>, parts: string[]) {
  if (!nodes) return
  for (const n of nodes) {
    if (n.type === 'paragraph') {
      parts.push(`<p${blockAttrs(n.attrs)}>${walkInline(n.content, nameById) || '<br>'}</p>`)
    } else if (n.type === 'heading') {
      const lv = n.attrs?.level === 3 ? 3 : 2
      parts.push(`<h${lv}${blockAttrs(n.attrs)}>${walkInline(n.content, nameById)}</h${lv}>`)
    } else if (n.type === 'blockquote') {
      const inner: string[] = []
      walk(n.content, nameById, inner)
      parts.push(
        `<blockquote${blockAttrs(n.attrs)}>${inner.join('\n') || walkInline(n.content, nameById)}</blockquote>`,
      )
    } else if (n.type === 'bulletList') {
      parts.push(`<ul${blockAttrs(n.attrs)}>`)
      walk(n.content, nameById, parts)
      parts.push('</ul>')
    } else if (n.type === 'orderedList') {
      parts.push(`<ol${blockAttrs(n.attrs)}>`)
      walk(n.content, nameById, parts)
      parts.push('</ol>')
    } else if (n.type === 'listItem') {
      const inner: string[] = []
      walk(n.content, nameById, inner)
      parts.push(`<li${blockAttrs(n.attrs)}>${inner.join('') || walkInline(n.content, nameById)}</li>`)
    } else if (n.type === 'horizontalRule') {
      parts.push('<hr>')
    } else if (n.type === 'image') {
      const src = safeUrl(String(n.attrs?.src ?? ''), false)
      if (src) {
        const alt = esc(String(n.attrs?.alt ?? ''))
        parts.push(`<img src="${esc(src)}" alt="${alt}">`)
      }
    } else if (n.type === 'styledDiv') {
      parts.push(`<div${classAttr(n.attrs)}>`)
      walk(n.content, nameById, parts)
      parts.push('</div>')
    } else if (n.content) {
      walk(n.content, nameById, parts)
    }
  }
}

/** TipTap JSON → HTML, preserving class attrs on blocks and classSpan marks. */
export function tipTapToHtml(raw: string, nameById: Map<ID, string> = new Map()): string {
  try {
    const doc = JSON.parse(raw) as TipNode
    const parts: string[] = []
    walk(doc.content, nameById, parts)
    return parts.join('\n')
  } catch {
    return ''
  }
}

function parseAlign(el: Element): string | undefined {
  const a = (el.getAttribute('align') || '').toLowerCase()
  if (a === 'left' || a === 'center' || a === 'right' || a === 'justify') return a
  return undefined
}

function blockNodeAttrs(el: Element): Record<string, unknown> | undefined {
  const cls = el.getAttribute('class') || undefined
  const textAlign = parseAlign(el)
  if (!cls && !textAlign) return undefined
  return {
    ...(cls ? { class: cls } : {}),
    ...(textAlign ? { textAlign } : {}),
  }
}

/** Parse HTML fragment into TipTap JSON (paragraphs, headings, class on p/span/div). */
export function htmlToTipTapJson(html: string): string {
  if (typeof DOMParser === 'undefined') {
    return JSON.stringify({ type: 'doc', content: [{ type: 'paragraph' }] })
  }
  const doc = new DOMParser().parseFromString(`<div id="root">${html}</div>`, 'text/html')
  const root = doc.getElementById('root')
  if (!root) return JSON.stringify({ type: 'doc', content: [{ type: 'paragraph' }] })

  const inline = (el: Node): TipNode[] => {
    const out: TipNode[] = []
    el.childNodes.forEach((child) => {
      if (child.nodeType === 3) {
        const text = child.textContent ?? ''
        if (text) out.push({ type: 'text', text })
        return
      }
      if (child.nodeType !== 1) return
      const e = child as HTMLElement
      const tag = e.tagName.toLowerCase()
      if (tag === 'br') {
        out.push({ type: 'hardBreak' })
        return
      }
      if (tag === 'img') {
        const src = safeUrl(e.getAttribute('src'), false)
        if (src) {
          out.push({
            type: 'image',
            attrs: { src, alt: e.getAttribute('alt') || '' },
          })
        }
        return
      }
      if (tag === 'strong' || tag === 'b') {
        for (const n of inline(e)) {
          out.push({
            ...n,
            marks: [...(n.marks ?? []), { type: 'bold' }],
          })
        }
        return
      }
      if (tag === 'em' || tag === 'i') {
        for (const n of inline(e)) {
          out.push({
            ...n,
            marks: [...(n.marks ?? []), { type: 'italic' }],
          })
        }
        return
      }
      if (tag === 'u') {
        for (const n of inline(e)) {
          out.push({
            ...n,
            marks: [...(n.marks ?? []), { type: 'underline' }],
          })
        }
        return
      }
      if (tag === 's' || tag === 'strike' || tag === 'del') {
        for (const n of inline(e)) {
          out.push({
            ...n,
            marks: [...(n.marks ?? []), { type: 'strike' }],
          })
        }
        return
      }
      if (tag === 'a') {
        const href = safeUrl(e.getAttribute('href'), true)
        for (const n of inline(e)) {
          if (href) {
            out.push({
              ...n,
              marks: [...(n.marks ?? []), { type: 'link', attrs: { href } }],
            })
          } else {
            out.push(n)
          }
        }
        return
      }
      if (tag === 'span') {
        const cls = e.getAttribute('class')
        const inner = inline(e)
        if (cls && cls !== 'mention') {
          for (const n of inner) {
            out.push({
              ...n,
              marks: [...(n.marks ?? []), { type: 'classSpan', attrs: { class: cls } }],
            })
          }
        } else {
          out.push(...inner)
        }
        return
      }
      out.push(...inline(e))
    })
    return out
  }

  const pushParagraphish = (
    out: TipNode[],
    attrs: Record<string, unknown> | undefined,
    nodes: TipNode[],
  ) => {
    if (!nodes.length) {
      out.push({ type: 'paragraph', attrs, content: [] })
      return
    }
    let buf: TipNode[] = []
    const flush = () => {
      if (!buf.length) return
      out.push({ type: 'paragraph', attrs, content: buf })
      buf = []
    }
    for (const n of nodes) {
      if (n.type === 'image') {
        flush()
        out.push(n)
      } else {
        buf.push(n)
      }
    }
    flush()
  }

  const block = (el: Element): TipNode[] => {
    const out: TipNode[] = []
    Array.from(el.children).forEach((child) => {
      const tag = child.tagName.toLowerCase()
      const attrs = blockNodeAttrs(child)
      if (tag === 'p') {
        pushParagraphish(out, attrs, inline(child))
      } else if (tag === 'h2' || tag === 'h3') {
        out.push({
          type: 'heading',
          attrs: { level: tag === 'h3' ? 3 : 2, ...(attrs ?? {}) },
          content: inline(child).filter((n) => n.type !== 'image'),
        })
      } else if (tag === 'blockquote') {
        out.push({ type: 'blockquote', attrs, content: block(child) })
      } else if (tag === 'div') {
        out.push({
          type: 'styledDiv',
          attrs: attrs ?? {},
          content: child.children.length ? block(child) : inline(child),
        })
      } else if (tag === 'ul' || tag === 'ol') {
        const items: TipNode[] = []
        Array.from(child.children).forEach((li) => {
          if (li.tagName.toLowerCase() !== 'li') return
          const liAttrs = blockNodeAttrs(li)
          const hasBlock = Array.from(li.children).some((c) => {
            const t = c.tagName.toLowerCase()
            return t === 'p' || t === 'ul' || t === 'ol' || t === 'blockquote' || t === 'div'
          })
          const content = hasBlock
            ? block(li)
            : [{ type: 'paragraph', content: inline(li) } as TipNode]
          items.push({ type: 'listItem', attrs: liAttrs, content })
        })
        out.push({
          type: tag === 'ul' ? 'bulletList' : 'orderedList',
          attrs,
          content: items,
        })
      } else if (tag === 'img') {
        const src = safeUrl(child.getAttribute('src'), false)
        if (src) {
          out.push({
            type: 'image',
            attrs: { src, alt: child.getAttribute('alt') || '' },
          })
        }
      } else if (tag === 'hr') {
        out.push({ type: 'horizontalRule' })
      }
    })
    if (!out.length && (el.textContent ?? '').trim()) {
      out.push({ type: 'paragraph', content: inline(el) })
    }
    return out
  }

  const content = block(root)
  return JSON.stringify({
    type: 'doc',
    content: content.length ? content : [{ type: 'paragraph' }],
  })
}
