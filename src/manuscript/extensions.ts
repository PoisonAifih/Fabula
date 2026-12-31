import { Extension, Mark, mergeAttributes, Node, textInputRule } from '@tiptap/core'
import Heading from '@tiptap/extension-heading'
import Paragraph from '@tiptap/extension-paragraph'
import Blockquote from '@tiptap/extension-blockquote'

function classAttribute() {
  return {
    class: {
      default: null as string | null,
      parseHTML: (el: HTMLElement) => el.getAttribute('class'),
      renderHTML: (attrs: { class?: string | null }) => {
        if (!attrs.class) return {}
        return { class: attrs.class }
      },
    },
  }
}

export const ClassedParagraph = Paragraph.extend({
  addAttributes() {
    return { ...this.parent?.(), ...classAttribute() }
  },
})

export const ClassedHeading = Heading.extend({
  addAttributes() {
    return { ...this.parent?.(), ...classAttribute() }
  },
})

export const ClassedBlockquote = Blockquote.extend({
  addAttributes() {
    return { ...this.parent?.(), ...classAttribute() }
  },
})

export const ClassSpan = Mark.create({
  name: 'classSpan',
  excludes: '',
  parseHTML() {
    return [{
      tag: 'span[class]',
      getAttrs: (el) => {
        const cls = (el as HTMLElement).getAttribute('class')
        if (!cls || cls === 'mention') return false
        return { class: cls }
      },
    }]
  },
  addAttributes() {
    return classAttribute()
  },
  renderHTML({ HTMLAttributes }) {
    return ['span', mergeAttributes(HTMLAttributes), 0]
  },
})

export const StyledDiv = Node.create({
  name: 'styledDiv',
  group: 'block',
  content: 'block*',
  defining: true,
  parseHTML() {
    return [{ tag: 'div[class]' }]
  },
  addAttributes() {
    return classAttribute()
  },
  renderHTML({ HTMLAttributes }) {
    return ['div', mergeAttributes(HTMLAttributes), 0]
  },
})

declare module '@tiptap/core' {
  interface Commands<ReturnType> {
    details: {
      /** Fold the selected blocks under their first line, or unfold the section at the cursor. */
      toggleDetails: () => ReturnType
    }
  }
}

/** Turns three typed hyphens (`---`) into an em dash (`—`). */
export const EmDash = Extension.create({
  name: 'emDash',
  priority: 1000,
  addInputRules() {
    return [
      textInputRule({
        find: /---$/,
        replace: '—',
      }),
    ]
  },
})

/** The always-visible line of a click-to-open section. */
export const DetailsSummary = Node.create({
  name: 'detailsSummary',
  content: 'inline*',
  defining: true,
  selectable: false,
  parseHTML() {
    return [{ tag: 'summary' }]
  },
  addAttributes() {
    return classAttribute()
  },
  renderHTML({ HTMLAttributes }) {
    return ['summary', mergeAttributes(HTMLAttributes), 0]
  },
})

/** A click-to-open section. Always shown open while writing. */
export const Details = Node.create({
  name: 'details',
  group: 'block',
  content: 'detailsSummary block*',
  defining: true,
  parseHTML() {
    return [{ tag: 'details' }]
  },
  addAttributes() {
    return {
      ...classAttribute(),
      open: {
        default: false,
        parseHTML: (el: HTMLElement) => el.hasAttribute('open'),
        renderHTML: (attrs: { open?: boolean }) => (attrs.open ? { open: 'open' } : {}),
      },
    }
  },
  renderHTML({ HTMLAttributes }) {
    return ['details', mergeAttributes(HTMLAttributes), 0]
  },
  addNodeView() {
    return ({ node }) => {
      // A real <details> would fold away the text being written.
      const dom = document.createElement('div')
      dom.className = ['ms-fold', node.attrs.class].filter(Boolean).join(' ')
      return { dom, contentDOM: dom }
    }
  },
  addCommands() {
    return {
      toggleDetails: () => ({ state, tr, dispatch }) => {
        const { schema } = state
        const { $from, $to } = tr.selection
        const { paragraph, detailsSummary } = schema.nodes
        for (let d = $from.depth; d > 0; d--) {
          const node = $from.node(d)
          if (node.type !== this.type) continue
          if (dispatch) {
            const [summary, ...rest] = node.children
            const line = paragraph.create({ class: summary.attrs.class }, summary.content)
            tr.replaceWith($from.before(d), $from.after(d), [line, ...rest])
          }
          return true
        }

        const range = $from.blockRange($to)
        if (!range) return false
        const blocks = range.parent.children.slice(range.startIndex, range.endIndex)
        const [first, ...rest] = blocks
        const titled = rest.length > 0 && first.type === paragraph && first.content.size > 0
        const summary = titled
          ? detailsSummary.create({ class: first.attrs.class }, first.content)
          : detailsSummary.create(null, schema.text('Click to show'))
        const node = this.type.createChecked(null, [summary, ...(titled ? rest : blocks)])
        if (!range.parent.canReplaceWith(range.startIndex, range.endIndex, this.type)) return false
        if (dispatch) tr.replaceWith(range.start, range.end, node)
        return true
      },
    }
  },
})
