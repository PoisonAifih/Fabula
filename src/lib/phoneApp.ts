import { useEffect, useRef } from 'react'

/** True only in the build that ships inside the phone app (vite --mode mobile). */
export const inPhoneApp = import.meta.env?.MODE === 'mobile'

export const PHONE_LATER = 'Coming to the phone app later.'

/** Sent by the phone app when it goes to the background. */
export const FLUSH_EVENT = 'fabula:flush'

/** Saves pending edits right away: the phone may close the app before a save timer fires. */
export function useFlushOnHide(flush: () => void) {
  const latest = useRef(flush)
  latest.current = flush
  useEffect(() => {
    if (!inPhoneApp) return
    const run = () => latest.current()
    const onVisibility = () => { if (document.visibilityState === 'hidden') run() }
    window.addEventListener(FLUSH_EVENT, run)
    window.addEventListener('pagehide', run)
    document.addEventListener('visibilitychange', onVisibility)
    return () => {
      window.removeEventListener(FLUSH_EVENT, run)
      window.removeEventListener('pagehide', run)
      document.removeEventListener('visibilitychange', onVisibility)
    }
  }, [])
}
