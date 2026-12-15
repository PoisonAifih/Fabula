import { Mark, mergeAttributes, Node } from '@tiptap/core'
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
