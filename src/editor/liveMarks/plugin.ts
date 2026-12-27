/** Red marks on mistakes. Decorations only: nothing is ever written into the chapter. */
import { Extension } from '@tiptap/core'
import { closeHistory } from '@tiptap/pm/history'
import type { Node as PmNode } from '@tiptap/pm/model'
import { Plugin, PluginKey, type EditorState, type Transaction } from '@tiptap/pm/state'
import { Decoration, DecorationSet, type EditorView } from '@tiptap/pm/view'
import { isKnownWord } from '../nlp/knownWords'
import { getGrammarSettings } from '../nlp/settings'
import { blocksFromDoc, checkBlocks, type Block, type Marked } from './checker'
import type { Mistake } from './mistakes'

export type LiveConfig = {
  enabled: boolean
  knownWords: string[]
  ignored: ReadonlySet<string>
}

export type OpenMistake = {
  from: number
  to: number
  mistake: Mistake
  /** Opened from the keyboard: focus moves into the popup. */
  focus: boolean
}

type Spec = { mistake: Mistake; text: string }
type State = { set: DecorationSet; typing: boolean }
type Meta =
  | { blocks: { block: Block; marks: Marked[] }[] }
  | { replace: Decoration[] }
  | { idle: true }

export const liveMarksKey = new PluginKey<State>('liveMarks')

const TYPING_DELAY = 1200
const WORD = /[\p{L}\p{N}'’]/u

const textIn = (doc: PmNode, from: number, to: number) => doc.textBetween(from, to, '\n', '\n')

function decoration(m: Marked, doc: PmNode) {
  return Decoration.inline(
    m.from, m.to, { class: 'ms-mistake' }, { mistake: m, text: textIn(doc, m.from, m.to) },
  )
}

/** False once the marked word has been edited or grown. */
function stillValid(d: Decoration, doc: PmNode) {
  const text = textIn(doc, d.from, d.to)
  if (text !== (d.spec as Spec).text) return false
  const size = doc.content.size
  if (WORD.test(text[0] ?? '') && WORD.test(textIn(doc, Math.max(0, d.from - 1), d.from))) return false
  return !(WORD.test(text.at(-1) ?? '') && WORD.test(textIn(doc, d.to, Math.min(size, d.to + 1))))
}

function nextState(tr: Transaction, prev: State): State {
  const meta = tr.getMeta(liveMarksKey) as Meta | undefined
  let { set, typing } = prev
  if (tr.docChanged) {
    set = set.map(tr.mapping, tr.doc)
    const gone = set.find().filter((d) => !stillValid(d, tr.doc))
    if (gone.length) set = set.remove(gone)
    // Undo, redo and paste put finished words back; only typing hides the word at the caret.
    typing = !meta && !tr.getMeta('history$') && !tr.getMeta('paste')
  } else if (tr.selectionSet) {
    typing = false
  }
  if (meta && 'blocks' in meta) {
    const old = meta.blocks.flatMap(({ block }) => set.find(block.from, block.to))
    if (old.length) set = set.remove(old)
    const add = meta.blocks.flatMap(({ marks }) => marks.map((m) => decoration(m, tr.doc)))
    if (add.length) set = set.add(tr.doc, add)
  }
  if (meta && 'replace' in meta) set = DecorationSet.create(tr.doc, meta.replace)
  if (meta && 'idle' in meta) typing = false
  return { set, typing }
}

/** What is drawn: not the word under a caret that is still typing it. */
function visible(state: EditorState): DecorationSet {
  const value = liveMarksKey.getState(state)!
  const { empty, head } = state.selection
  if (!value.typing || !empty) return value.set
  const at = value.set.find(head, head)
  return at.length ? value.set.remove(at) : value.set
}

function markAt(state: EditorState, pos: number): Omit<OpenMistake, 'focus'> | null {
  const d = liveMarksKey.getState(state)?.set.find(pos, pos)[0]
  return d ? { from: d.from, to: d.to, mistake: (d.spec as Spec).mistake } : null
}

/** Words, ignores or settings changed: drop marks that no longer apply and check again. */
export function refreshLiveMarks(view: EditorView) {
  const plugin = liveMarksKey.get(view.state) as (Plugin & { refresh?: (v: EditorView) => void }) | undefined
  plugin?.refresh?.(view)
}

/** One undo step that only touches the letters that differ, so formatting stays. */
export function fixTransaction(state: EditorState, range: { from: number; to: number }, fix: string): Transaction {
  const old = textIn(state.doc, range.from, range.to)
  let head = 0
  while (head < old.length && head < fix.length && old[head] === fix[head]) head++
  let tail = 0
  while (tail < old.length - head && tail < fix.length - head
    && old[old.length - 1 - tail] === fix[fix.length - 1 - tail]) tail++
  const from = range.from + head
  const to = range.to - tail
  const insert = fix.slice(head, fix.length - tail)
  const marks = to > from
    ? state.doc.resolve(from).nodeAfter?.marks
    : state.doc.resolve(from).marks()
  const tr = insert
    ? state.tr.replaceWith(from, to, state.schema.text(insert, marks))
    : state.tr.delete(from, to)
  return closeHistory(tr).setMeta(liveMarksKey, { idle: true })
}

export function applyMistakeFix(view: EditorView, open: OpenMistake, fix: string) {
  if (textIn(view.state.doc, open.from, open.to) !== open.mistake.quote) return
  view.dispatch(fixTransaction(view.state, open, fix))
}

export function liveMarksPlugin(options: {
  config: () => LiveConfig
  onOpen: (open: OpenMistake | null) => void
}) {
  let timer: ReturnType<typeof setTimeout> | undefined
  let run = 0
  let abort = new AbortController()

  const send = (view: EditorView, meta: Meta) => {
    view.dispatch(view.state.tr.setMeta(liveMarksKey, meta).setMeta('addToHistory', false))
  }

  const schedule = (view: EditorView, delay: number) => {
    clearTimeout(timer)
    const mine = ++run
    timer = setTimeout(() => { void start(view, mine) }, delay)
  }

  const start = async (view: EditorView, mine: number) => {
    if (mine !== run || view.isDestroyed) return
    const config = options.config()
    const settings = getGrammarSettings()
    if (!config.enabled || !settings.markWhileWriting) {
      if (liveMarksKey.getState(view.state)?.set.find().length) send(view, { replace: [] })
      return
    }
    // Redrawing during keyboard composition can swallow letters on phones.
    if (view.composing) {
      schedule(view, TYPING_DELAY)
      return
    }
    const doc = view.state.doc
    const stale = () => mine !== run || view.isDestroyed || view.state.doc !== doc
    try {
      await checkBlocks({
        blocks: blocksFromDoc(doc),
        knownWords: config.knownWords,
        settings,
        ignored: config.ignored,
        signal: abort.signal,
        stale,
        onBlocks: (blocks) => { if (!stale()) send(view, { blocks }) },
      })
    } catch {
      // Cancelled, or the checker could not load: the next edit tries again.
    }
  }

  const plugin: Plugin<State> & { refresh?: (view: EditorView) => void } = new Plugin<State>({
    key: liveMarksKey,
    state: {
      init: () => ({ set: DecorationSet.empty, typing: false }),
      apply: nextState,
    },
    props: {
      decorations: visible,
      handleKeyDown(view, event) {
        if (event.key !== 'Enter' || !event.altKey || event.ctrlKey || event.metaKey) return false
        const hit = markAt(view.state, view.state.selection.head)
        if (!hit) return false
        options.onOpen({ ...hit, focus: true })
        return true
      },
      handleDOMEvents: {
        blur(view) {
          if (liveMarksKey.getState(view.state)?.typing) send(view, { idle: true })
          return false
        },
      },
    },
    view(view) {
      abort = new AbortController()
      // Press and release, not click: selecting a comment redraws the word before a click lands.
      let down = { x: 0, y: 0 }
      const onDown = (event: MouseEvent) => { down = { x: event.clientX, y: event.clientY } }
      const onUp = (event: MouseEvent) => {
        const el = (event.target as HTMLElement | null)?.closest?.('.ms-mistake')
        // A drag or double click is selecting text.
        if (!el || event.button !== 0 || event.detail > 1) return
        if (Math.hypot(event.clientX - down.x, event.clientY - down.y) > 4) return
        const hit = markAt(view.state, view.posAtDOM(el, 0) + 1)
        if (hit) options.onOpen({ ...hit, focus: false })
      }
      view.dom.addEventListener('mousedown', onDown)
      view.dom.addEventListener('mouseup', onUp)
      schedule(view, 300)
      return {
        update(next, prev) {
          if (next.state.doc === prev.doc) return
          options.onOpen(null)
          schedule(next, TYPING_DELAY)
        },
        destroy() {
          run++
          clearTimeout(timer)
          abort.abort()
          view.dom.removeEventListener('mousedown', onDown)
          view.dom.removeEventListener('mouseup', onUp)
        },
      }
    },
  })

  plugin.refresh = (view) => {
    const config = options.config()
    const known = new Set(config.knownWords)
    const set = liveMarksKey.getState(view.state)!.set
    const gone = set.find().filter((d) => {
      const { mistake } = d.spec as Spec
      return mistake.keys.some((k) => config.ignored.has(k))
        || (mistake.type === 'spelling' && isKnownWord(mistake.quote, known))
    })
    if (gone.length) send(view, { replace: set.remove(gone).find() })
    schedule(view, 300)
  }

  return plugin
}

export const LiveMarks = Extension.create<{
  config: () => LiveConfig
  onOpen: (open: OpenMistake | null) => void
}>({
  name: 'liveMarks',
  addOptions() {
    return {
      config: () => ({ enabled: false, knownWords: [], ignored: new Set<string>() }),
      onOpen: () => {},
    }
  },
  addProseMirrorPlugins() {
    return [liveMarksPlugin(this.options)]
  },
})
