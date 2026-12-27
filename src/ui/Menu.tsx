import { useEffect, useId, useRef, useState, type ComponentProps, type KeyboardEvent, type ReactNode, type RefObject } from 'react'
import { Popover } from './Popup'

export type MenuTrigger = {
  ref: RefObject<HTMLButtonElement | null>
  'aria-haspopup': 'menu'
  'aria-expanded': boolean
  'aria-controls': string | undefined
  onClick: () => void
  onKeyDown: (e: KeyboardEvent) => void
}

const ITEMS = '[role=menuitem]:not(:disabled)'

/**
 * A button that opens a list of actions. Arrows, Home and End move; Escape, Tab,
 * a choice or a press outside close it. Children are MenuItem, links with
 * role="menuitem" and className="ui-menu-item", or plain text.
 */
export default function Menu({ label, align, trigger, children }: {
  label: string
  align?: 'start' | 'center'
  trigger: (props: MenuTrigger) => ReactNode
  children: ReactNode
}) {
  const [open, setOpen] = useState(false)
  const button = useRef<HTMLButtonElement>(null)
  const panel = useRef<HTMLDivElement>(null)
  const id = useId()

  useEffect(() => {
    if (open) panel.current?.querySelector<HTMLElement>(ITEMS)?.focus()
  }, [open])

  function close() {
    setOpen(false)
    button.current?.focus()
  }

  function onKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    if (e.key === 'Escape' || e.key === 'Tab') {
      e.preventDefault()
      close()
      return
    }
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) return
    e.preventDefault()
    const items = Array.from(e.currentTarget.querySelectorAll<HTMLElement>(ITEMS))
    const index = items.indexOf(e.target as HTMLElement)
    const next = e.key === 'Home' ? 0 : e.key === 'End' ? items.length - 1
      : (index + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length
    items[next]?.focus()
  }

  return (
    <>
      {trigger({
        ref: button,
        'aria-haspopup': 'menu',
        'aria-expanded': open,
        'aria-controls': open ? id : undefined,
        onClick: () => setOpen((v) => !v),
        onKeyDown: (e) => {
          if (e.key === 'ArrowDown') { e.preventDefault(); setOpen(true) }
          if (e.key === 'Escape') setOpen(false)
        },
      })}
      {open && (
        <Popover
          anchor={button}
          panel={panel}
          align={align}
          onDismiss={() => setOpen(false)}
          className="ui-menu"
          id={id}
          role="menu"
          aria-label={label}
          onKeyDown={onKeyDown}
          onClick={(e) => { if ((e.target as Element).closest('[role=menuitem]')) close() }}
        >
          {children}
        </Popover>
      )}
    </>
  )
}

export function MenuItem(props: ComponentProps<'button'>) {
  return <button type="button" role="menuitem" className="ui-menu-item" {...props} />
}
