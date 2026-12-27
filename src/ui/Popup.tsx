import { useEffect, useLayoutEffect, useRef, type ComponentProps, type ReactNode, type RefObject } from 'react'
import { createPortal } from 'react-dom'
import './ui.css'

/**
 * A modal box on the native <dialog>, which keeps focus inside, closes on Escape and
 * gives focus back. A press on the backdrop closes it too.
 * Mark the control that should get focus first with data-autofocus.
 */
export function Dialog({ onClose, label, className = 'veil', children }: {
  onClose: () => void
  label: string
  /** "veil" centres a card on a dimmed backdrop. */
  className?: string
  children: ReactNode
}) {
  const ref = useRef<HTMLDialogElement>(null)
  const pressed = useRef<EventTarget | null>(null)

  useLayoutEffect(() => {
    const dialog = ref.current!
    dialog.showModal()
    dialog.querySelector<HTMLElement>('[data-autofocus]')?.focus()
    return () => dialog.close()
  }, [])

  return (
    <dialog
      ref={ref}
      className={`ui-dialog ${className}`}
      aria-label={label}
      onCancel={(e) => {
        if (e.target !== e.currentTarget || !e.nativeEvent.cancelable) return
        e.preventDefault()
        onClose()
      }}
      // The browser may close it anyway after a second Escape. Reopen it if onClose chose to stay.
      onClose={(e) => {
        if (e.currentTarget.open) return
        onClose()
        requestAnimationFrame(() => { if (ref.current && !ref.current.open) ref.current.showModal() })
      }}
      onPointerDown={(e) => { pressed.current = e.target }}
      onClick={(e) => {
        // A drag that started inside the box and ended outside is not a press outside.
        const from = pressed.current ?? e.target
        pressed.current = null
        if (e.target === e.currentTarget && from === e.currentTarget) onClose()
      }}
    >
      {children}
    </dialog>
  )
}

/** A panel under its button, kept on screen. A press outside both dismisses it. */
export function Popover({ anchor, panel, align = 'start', onDismiss, ...rest }: ComponentProps<'div'> & {
  anchor: RefObject<HTMLElement | null>
  panel: RefObject<HTMLDivElement | null>
  align?: 'start' | 'center'
  onDismiss: () => void
}) {
  const dismiss = useRef(onDismiss)
  useEffect(() => { dismiss.current = onDismiss })

  useLayoutEffect(() => {
    const box = panel.current
    const button = anchor.current
    if (!box || !button) return
    function position() {
      if (!box || !button) return
      const rect = button.getBoundingClientRect()
      const width = box.offsetWidth
      const wanted = align === 'center' ? rect.left + (rect.width - width) / 2 : rect.left
      box.style.left = Math.max(8, Math.min(wanted, document.documentElement.clientWidth - width - 8)) + 'px'
      const top = Math.max(8, rect.bottom + 6)
      box.style.top = top + 'px'
      box.style.maxHeight = Math.max(0, innerHeight - top - 8) + 'px'
    }
    function outside(e: PointerEvent) {
      if (!box?.contains(e.target as Node) && !button?.contains(e.target as Node)) dismiss.current()
    }
    position()
    document.addEventListener('pointerdown', outside)
    window.addEventListener('resize', position)
    window.addEventListener('scroll', position, true)
    return () => {
      document.removeEventListener('pointerdown', outside)
      window.removeEventListener('resize', position)
      window.removeEventListener('scroll', position, true)
    }
  }, [anchor, panel, align])

  return createPortal(<div ref={panel} {...rest} />, document.body)
}
