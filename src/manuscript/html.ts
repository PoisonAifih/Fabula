import type { ID } from '../db/schema'
import { stripCommentMarks } from './commentMark'

type TipNode = {
  type?: string
  text?: string
  marks?: { type: string; attrs?: Record<string, unknown> }[]
  content?: TipNode[]
  attrs?: Record<string, unknown>
}

const PHRASING = new Set([
  'br', 'img', 'strong', 'b', 'em', 'i', 'u', 's', 'strike', 'del', 'a', 'span',
  'sup', 'sub', 'small', 'big', 'font', 'code', 'kbd', 'samp', 'var', 'mark',
  'abbr', 'cite', 'q', 'dfn', 'time', 'bdi', 'bdo', 'ruby', 'rt', 'rp', 'wbr',
  'nobr',
])

function esc(s: string) {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

/** http/https; images may use data:; links may also use mailto. */
export function safeUrl(raw: string | null | undefined, allowMailto = false): string | null {
  if (typeof raw !== 'string') return null
  const t = raw.trim()
  if (!t) return null
  if (/^data:image\//i.test(t)) return t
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
      return `<img src="${esc(src)}" alt="${alt}" referrerpolicy="no-referrer">`
    }
    if (n.type === 'mention') {
      const id = String(n.attrs?.id ?? '')
      const label = nameById.get(id) ?? String(n.attrs?.label ?? id)
      const idAttr = id ? ` data-id="${esc(id)}"` : ''
      return `<span class="mention"${idAttr}>@${esc(label)}</span>`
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
        parts.push(`<img src="${esc(src)}" alt="${alt}" referrerpolicy="no-referrer">`)
      }
    } else if (n.type === 'styledDiv') {
      parts.push(`<div${classAttr(n.attrs)}>`)
      walk(n.content, nameById, parts)
      parts.push('</div>')
    } else if (n.type === 'details') {
      parts.push(`<details${classAttr(n.attrs)}${n.attrs?.open ? ' open="open"' : ''}>`)
      walk(n.content, nameById, parts)
      parts.push('</details>')
    } else if (n.type === 'detailsSummary') {
      parts.push(`<summary${classAttr(n.attrs)}>${walkInline(n.content, nameById)}</summary>`)
    } else if (n.content) {
      walk(n.content, nameById, parts)
    }
  }
}

/** TipTap JSON → HTML, preserving class attrs on blocks and classSpan marks. */
export function tipTapToHtml(raw: string, nameById: Map<ID, string> = new Map()): string {
  try {
    const doc = stripCommentMarks(JSON.parse(raw) as TipNode)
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

function trimInlineNodes(nodes: TipNode[]): TipNode[] {
  const out = nodes.map((n) => (n.type === 'text' ? { ...n } : n))
  while (out.length && out[0].type === 'text' && !(out[0].text ?? '').trim()) out.shift()
  if (out.length && out[0].type === 'text' && typeof out[0].text === 'string') {
    out[0].text = out[0].text.replace(/^\s+/, '')
  }
  while (out.length && out[out.length - 1].type === 'text' && !(out[out.length - 1].text ?? '').trim()) {
    out.pop()
  }
  if (out.length && out[out.length - 1].type === 'text' && typeof out[out.length - 1].text === 'string') {
    out[out.length - 1].text = out[out.length - 1].text!.replace(/\s+$/, '')
  }
  return out.filter((n) => n.type !== 'text' || (n.text ?? '').length > 0)
}

function plainTextParagraphs(text: string): TipNode[] {
  const chunks = text
    .replace(/\r\n/g, '\n')
    .split(/\n\s*\n+/)
    .map((c) => c.replace(/^\s+|\s+$/g, '').replace(/\s*\n\s*/g, ' '))
    .filter((c) => c.length > 0)
  if (!chunks.length) return []
  return chunks.map((c) => ({
    type: 'paragraph',
    content: [{ type: 'text', text: c }],
  }))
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
      if (tag === 'script' || tag === 'style') return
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
        const cls = e.getAttribute('class') || ''
        const id = e.getAttribute('data-id') || ''
        if (cls.split(/\s+/).includes('mention')) {
          if (id) {
            const label = (e.textContent ?? '').replace(/^@/, '')
            out.push({ type: 'mention', attrs: { id, label } })
          } else {
            out.push(...inline(e))
          }
          return
        }
        const inner = inline(e)
        if (cls) {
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

  const pendingMeaningful = (pending: ChildNode[]) =>
    pending.some((n) => {
      if (n.nodeType === 3) return !!(n.textContent ?? '').trim()
      if (n.nodeType !== 1) return false
      const t = (n as Element).tagName.toLowerCase()
      if (t === 'br' || t === 'img') return true
      if (t === 'script' || t === 'style') return false
      return !!((n as Element).textContent ?? '').trim()
    })

  const block = (el: Element): TipNode[] => {
    const out: TipNode[] = []
    let pending: ChildNode[] = []

    const flushPending = () => {
      if (!pending.length) return
      if (!pendingMeaningful(pending)) {
        pending = []
        return
      }
      const onlyText = pending.every((n) => n.nodeType === 3)
      if (onlyText) {
        out.push(...plainTextParagraphs(pending.map((n) => n.textContent ?? '').join('')))
        pending = []
        return
      }
      const temp = el.ownerDocument!.createElement('div')
      for (const n of pending) temp.appendChild(n.cloneNode(true))
      pushParagraphish(out, undefined, trimInlineNodes(inline(temp)))
      pending = []
    }

    Array.from(el.childNodes).forEach((child) => {
      if (child.nodeType === 3) {
        pending.push(child)
        return
      }
      if (child.nodeType !== 1) return
      const e = child as HTMLElement
      const tag = e.tagName.toLowerCase()

      if (tag === 'script' || tag === 'style') return

      if (PHRASING.has(tag)) {
        pending.push(child)
        return
      }

      flushPending()
      const attrs = blockNodeAttrs(e)

      if (tag === 'p') {
        pushParagraphish(out, attrs, trimInlineNodes(inline(e)))
      } else if (tag === 'h2' || tag === 'h3') {
        out.push({
          type: 'heading',
          attrs: { level: tag === 'h3' ? 3 : 2, ...(attrs ?? {}) },
          content: trimInlineNodes(inline(e)).filter((n) => n.type !== 'image'),
        })
      } else if (tag === 'blockquote') {
        const inner = block(e)
        out.push({
          type: 'blockquote',
          attrs,
          content: inner.length ? inner : [{ type: 'paragraph', content: [] }],
        })
      } else if (tag === 'div') {
        const inner = block(e)
        out.push({
          type: 'styledDiv',
          attrs: attrs ?? {},
          content: inner,
        })
      } else if (tag === 'details') {
        const rest = e.cloneNode(true) as Element
        const summary = Array.from(rest.children).find((c) => c.tagName.toLowerCase() === 'summary')
        summary?.remove()
        const line = summary ? trimInlineNodes(inline(summary)).filter((n) => n.type !== 'image') : []
        const open = e.getAttribute('open') !== null
        out.push({
          type: 'details',
          attrs: { ...(attrs?.class ? { class: attrs.class } : {}), ...(open ? { open } : {}) },
          content: [
            {
              type: 'detailsSummary',
              attrs: summary ? blockNodeAttrs(summary) : undefined,
              // What browsers show when there is no summary.
              content: line.length ? line : [{ type: 'text', text: 'Details' }],
            },
            ...block(rest),
          ],
        })
      } else if (tag === 'ul' || tag === 'ol') {
        const items: TipNode[] = []
        Array.from(e.children).forEach((li) => {
          if (li.tagName.toLowerCase() !== 'li') return
          const liAttrs = blockNodeAttrs(li)
          const content = block(li)
          items.push({
            type: 'listItem',
            attrs: liAttrs,
            content: content.length ? content : [{ type: 'paragraph', content: [] }],
          })
        })
        out.push({
          type: tag === 'ul' ? 'bulletList' : 'orderedList',
          attrs,
          content: items,
        })
      } else if (tag === 'img') {
        const src = safeUrl(e.getAttribute('src'), false)
        if (src) {
          out.push({
            type: 'image',
            attrs: { src, alt: e.getAttribute('alt') || '' },
          })
        }
      } else if (tag === 'hr') {
        out.push({ type: 'horizontalRule' })
      } else {
        out.push(...block(e))
      }
    })

    flushPending()
    return out
  }

  const content = block(root)
  return JSON.stringify({
    type: 'doc',
    content: content.length ? content : [{ type: 'paragraph' }],
  })
}
