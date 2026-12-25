import { useEffect, useRef, useState } from 'react'

/**
 * A form field that follows the stored value until typed in, and writes only when
 * its own text changed, so edits made elsewhere to the same note are kept.
 * With `delay` it also saves while typing.
 */
export function useDraft(stored: string, save: (value: string) => Promise<unknown>, delay?: number) {
  const [value, setValue] = useState(stored)
  const [error, setError] = useState<string | null>(null)
  const field = useRef({ value: stored, synced: stored, save })
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)
  const queue = useRef(Promise.resolve())
  field.current.save = save

  useEffect(() => {
    const f = field.current
    if (f.value !== f.synced) return
    f.value = f.synced = stored
    setValue(stored)
  }, [stored])

  // One save at a time, so a later value can never be overtaken by an earlier one.
  const commit = () => {
    clearTimeout(timer.current)
    queue.current = queue.current.then(async () => {
      const f = field.current
      const next = f.value
      if (next === f.synced) {
        setError(null)
        return
      }
      try {
        await f.save(next)
        f.synced = next
        setError(null)
      } catch (e) {
        setError(e instanceof Error ? e.message : 'Could not save')
      }
    })
    return queue.current
  }

  const change = (next: string) => {
    field.current.value = next
    setValue(next)
    clearTimeout(timer.current)
    if (delay) timer.current = setTimeout(() => { void commit() }, delay)
  }

  useEffect(() => () => { void commit() }, [])

  return { value, error, change, commit }
}
