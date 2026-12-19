import { Mark, mergeAttributes } from '@tiptap/core'
import { Fragment, Slice, type Node as PmNode } from '@tiptap/pm/model'

export const CommentMark = Mark.create({
  name: 'comment',
  inclusive: false,
  excludes: '',
  addAttributes() {
    return {
      commentId: {
        default: null,
        parseHTML: (el: HTMLElement) => el.getAttribute('data-comment-id'),
        renderHTML: (attrs: { commentId?: string | null }) => {
          if (!attrs.commentId) return {}
          return { 'data-comment-id': attrs.commentId }
        },
      },
      resolved: {
        default: false,
        parseHTML: (el: HTMLElement) => el.getAttribute('data-resolved') === '1',
        renderHTML: (attrs: { resolved?: boolean }) => (
          attrs.resolved ? { 'data-resolved': '1' } : {}
        ),
      },
    }
  },
  parseHTML() {
    return [{ tag: 'span[data-comment-id]' }]
  },
  renderHTML({ HTMLAttributes }) {
    const resolved = HTMLAttributes['data-resolved'] === '1'
    return ['span', mergeAttributes(HTMLAttributes, {
      class: resolved ? 'ms-comment resolved' : 'ms-comment',
    }), 0]
  },
})

type JsonNode = {
  type?: string
  text?: string
  marks?: { type: string; attrs?: Record<string, unknown> }[]
  content?: JsonNode[]
  attrs?: Record<string, unknown>
}

export function stripCommentMarks<T>(node: T): T {
  const walk = (n: JsonNode): JsonNode => {
    const next: JsonNode = { ...n }
    if (Array.isArray(n.marks)) {
      next.marks = n.marks.filter((m) => m.type !== 'comment')
    }
    if (Array.isArray(n.content)) next.content = n.content.map(walk)
    return next
  }
  if (!node || typeof node !== 'object') return node
  return walk(node as JsonNode) as T
}

export function stripCommentJson(raw: string): string {
  try {
    return JSON.stringify(stripCommentMarks(JSON.parse(raw)))
  } catch {
    return raw
  }
}

export function collectCommentIds(raw: string): Set<string> {
  const ids = new Set<string>()
  try {
    const walk = (n: JsonNode) => {
      for (const m of n.marks ?? []) {
        if (m.type === 'comment' && typeof m.attrs?.commentId === 'string') {
          ids.add(m.attrs.commentId)
        }
      }
      for (const c of n.content ?? []) walk(c)
    }
    walk(JSON.parse(raw) as JsonNode)
  } catch { /* */ }
  return ids
}

export function quoteForComment(raw: string, commentId: string): string {
  const parts: string[] = []
  try {
    const walk = (n: JsonNode) => {
      if (typeof n.text === 'string' && n.marks?.some((m) => m.type === 'comment' && m.attrs?.commentId === commentId)) {
        parts.push(n.text)
      }
      for (const c of n.content ?? []) walk(c)
    }
    walk(JSON.parse(raw) as JsonNode)
  } catch { /* */ }
  return parts.join('')
}

function stripPmNode(node: PmNode): PmNode {
  if (node.isText) {
    return node.mark(node.marks.filter((m) => m.type.name !== 'comment'))
  }
  if (!node.content.size) return node
  const kids: PmNode[] = []
  node.content.forEach((child) => { kids.push(stripPmNode(child)) })
  return node.copy(Fragment.fromArray(kids))
}

export function stripCommentSlice(slice: Slice): Slice {
  const kids: PmNode[] = []
  slice.content.forEach((n) => { kids.push(stripPmNode(n)) })
  return new Slice(Fragment.fromArray(kids), slice.openStart, slice.openEnd)
}
