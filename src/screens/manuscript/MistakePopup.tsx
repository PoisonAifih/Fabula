import { useEffect, useLayoutEffect, useRef } from 'react'
import { createPortal } from 'react-dom'
import { autoUpdate, computePosition, flip, offset, shift, size } from '@floating-ui/dom'
import type { Editor } from '@tiptap/react'
import type { OpenMistake } from '../../editor/liveMarks/plugin'

function fixLabel(quote: string, fix: string) {
  if (quote.replace(/ +/g, ' ') === fix) return 'Remove extra space'
  return `Change to “${fix}”`
}

export default function MistakePopup({
  editor, open, onClose, onFix, onIgnore, onAddToDictionary,
}: {
  editor: Editor
  open: OpenMistake
  onClose: (refocus: boolean) => void
  onFix: (fix: string) => void
  onIgnore: () => void
  onAddToDictionary: () => void
}) {
  const ref = useRef<HTMLDivElement>(null)
  const closeRef = useRef(onClose)
  closeRef.current = onClose
  const { mistake } = open

  useLayoutEffect(() => {
    const el = ref.current
    if (!el || editor.isDestroyed) return
    const view = editor.view
    const word = {
      contextElement: view.dom,
      getBoundingClientRect: () => {
        const a = view.coordsAtPos(Math.min(open.from, view.state.doc.content.size))
        const b = view.coordsAtPos(Math.min(open.to, view.state.doc.content.size), -1)
        const width = Math.max(1, b.left - a.left)
        return {
          x: a.left, y: a.top, left: a.left, top: a.top, width,
          right: a.left + width, bottom: b.bottom, height: b.bottom - a.top,
        }
      },
    }
    return autoUpdate(word, el, () => {
      void computePosition(word, el, {
        strategy: 'fixed',
        placement: 'bottom-start',
        middleware: [
          offset(6),
          flip({ padding: 8 }),
          shift({ padding: 8 }),
          size({
            padding: 8,
            apply: ({ availableHeight }) => { el.style.maxHeight = `${Math.max(80, availableHeight)}px` },
          }),
        ],
      }).then(({ x, y }) => {
        el.style.left = `${x}px`
        el.style.top = `${y}px`
      })
    })
  }, [editor, open])

  useEffect(() => {
    if (open.focus) ref.current?.querySelector('button')?.focus({ preventScroll: true })
  }, [open])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      e.preventDefault()
      e.stopPropagation()
      closeRef.current(true)
    }
    const onDown = (e: PointerEvent) => {
      if (!ref.current?.contains(e.target as Node)) closeRef.current(false)
    }
    window.addEventListener('keydown', onKey, true)
    document.addEventListener('pointerdown', onDown, true)
    return () => {
      window.removeEventListener('keydown', onKey, true)
      document.removeEventListener('pointerdown', onDown, true)
    }
  }, [])

  return createPortal(
    <div
      ref={ref}
      className="ms-mistake-popup"
      role="dialog"
      aria-label="Mistake"
      onKeyDown={(e) => {
        if (e.key !== 'Tab') return
        const buttons = [...e.currentTarget.querySelectorAll('button')]
        const edge = e.shiftKey ? buttons[0] : buttons.at(-1)
        if (document.activeElement !== edge) return
        e.preventDefault()
        ;(e.shiftKey ? buttons.at(-1) : buttons[0])?.focus()
      }}
    >
      <p>
        <strong>Mistake</strong>
        {' · '}
        {mistake.why}
      </p>
      <div>
        {mistake.fixes.map((fix) => (
          <button key={fix} type="button" className="btn ms-mistake-fix" onClick={() => onFix(fix)}>
            {fixLabel(mistake.quote, fix)}
          </button>
        ))}
        <button type="button" className="btn" onClick={onIgnore}>Ignore</button>
        {mistake.type === 'spelling' && (
          <button type="button" className="btn" onClick={onAddToDictionary}>Add to dictionary</button>
        )}
      </div>
    </div>,
    document.body,
  )
}
