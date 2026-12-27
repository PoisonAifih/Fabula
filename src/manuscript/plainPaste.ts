import { Extension } from '@tiptap/core'
import { closeHistory } from '@tiptap/pm/history'
import { Fragment, Slice } from '@tiptap/pm/model'
import { Plugin } from '@tiptap/pm/state'
import type { EditorView } from '@tiptap/pm/view'
import { tipTapToPlain } from '../db/chapters'
import { htmlToTipTapJson } from './html'

const lines = (text: string) => text.replace(/\u00a0/g, ' ').split(/(?:\r\n?|\n)+/)

/** What was last copied out of the story editor, so moving your own text keeps its formatting. */
let ownCopy: string | null = null

function isOwnCopy(data: DataTransfer) {
  return ownCopy !== null
    && data.getData('text/html').includes('data-pm-slice')
    && lines(data.getData('text/plain')).join('\n') === ownCopy
}

/** The words alone. Empty when there are none, such as a copied picture. */
function wordsOf(data: DataTransfer) {
  const plain = data.getData('text/plain')
  if (plain.trim()) return plain
  const html = data.getData('text/html')
  return html ? tipTapToPlain(htmlToTipTapJson(html.replace(/<img\b[^>]*>/gi, ''))) : ''
}

function insertWords(view: EditorView, text: string, at?: number) {
  const { state } = view
  const { schema } = state
  const $at = at === undefined ? state.selection.$from : state.doc.resolve(at)
  // Match the sentence being pasted into, not the page it came from.
  const marks = at === undefined ? (state.storedMarks ?? $at.marks()) : $at.marks()
  const blocks = lines(text).map((line) => (
    schema.nodes.paragraph.create(null, line ? schema.text(line, marks) : null)
  ))
  const slice = Slice.maxOpen(Fragment.from(blocks))
  const tr = at === undefined
    ? state.tr.replaceSelection(slice)
    : state.tr.replaceRange(at, at, slice)
  view.dispatch(closeHistory(tr).scrollIntoView())
}

/** Text pasted or dropped in from elsewhere arrives without its fonts, bold, links or layout. */
export const PlainPaste = Extension.create({
  name: 'plainPaste',
  // Ahead of extensions that read formatting out of what is pasted.
  priority: 1000,
  addProseMirrorPlugins() {
    return [new Plugin({
      view(view) {
        const doc = view.dom.ownerDocument
        // On the document, so the editor has already filled the clipboard.
        const remember = (e: ClipboardEvent) => {
          // The path, because a cut has already taken its target out of the page.
          if (!e.composedPath().includes(view.dom)) return
          const text = e.clipboardData?.getData('text/plain')
          ownCopy = text ? lines(text).join('\n') : null
        }
        doc.addEventListener('copy', remember)
        doc.addEventListener('cut', remember)
        return {
          destroy() {
            doc.removeEventListener('copy', remember)
            doc.removeEventListener('cut', remember)
          },
        }
      },
      props: {
        handlePaste(view, event) {
          const data = event.clipboardData
          if (!data || isOwnCopy(data)) return false
          const text = wordsOf(data)
          if (!text) return false
          insertWords(view, text)
          return true
        },
        handleDrop(view, event) {
          const data = event.dataTransfer
          if (!data || view.dragging) return false
          const text = wordsOf(data)
          const at = view.posAtCoords({ left: event.clientX, top: event.clientY })
          if (!text || !at) return false
          event.preventDefault()
          insertWords(view, text, at.pos)
          return true
        },
      },
    })]
  },
})
